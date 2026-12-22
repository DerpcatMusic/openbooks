import { cpSync, mkdirSync, mkdtempSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { Database } from "bun:sqlite";
import { Effect, Layer } from "effect";
import { afterAll, describe, expect, test } from "vite-plus/test";
import { pyRound, pyStr } from "@openbooks/core";
import type { StatementCheck, StatementRow } from "@openbooks/schema";
import { Books, booksLayer, ChangesLive, ingest, openDb, RESERVED, RESERVED_DOC_WRITES, type Read } from "./index.ts";
import { parseStatements } from "./parse.ts";

const ROOT = resolve(import.meta.dirname, "../../..");
const tmps: string[] = [];
afterAll(() => tmps.forEach((d) => rmSync(d, { recursive: true, force: true })));

// ---------- a mini reader: books.py mercury_json + bit, enough to prove storage parity until @openbooks/importers lands ----------
const miniRead: Read = (file) => {
  const text = new TextDecoder().decode(file.bytes).replace(/^﻿/, "");
  if (file.name.toLowerCase().endsWith(".json")) {
    const ints: boolean[] = []; // per transaction, in order: was the JSON amount an integer literal (Python int)?
    const d = JSON.parse(text, (k, v, ctx?: { source?: string }) => {
      if (k === "amount") ints.push(/^-?\d+$/.test(ctx?.source ?? ""));
      return v;
    }) as { accounts: { id: string; name: string; currentBalance: number }[]; transactions: Record<string, any>[] };
    const names = new Map(d.accounts.map((a) => [a.id, a.name]));
    const isInt = new Map<StatementRow, boolean>();
    const rows: StatementRow[] = [];
    d.transactions.forEach((t, i) => {
      if (["cancelled", "failed", "reversed", "blocked"].includes(t.status)) return;
      const r = {
        date: (t.postedAt || t.createdAt).slice(0, 10),
        amount: t.amount,
        desc: t.counterpartyName || t.bankDescription || "",
        memo: [t.bankDescription, t.note, t.externalMemo].filter(Boolean).join(" "),
        mcat: t.mercuryCategory || "",
        kind: t.kind,
        source: "mercury",
        account: names.get(t.accountId) ?? "Mercury",
        file: file.name,
        page: i + 1,
        key: t.id,
      };
      isInt.set(r, ints[i]!);
      rows.push(r);
    });
    const dates = rows.map((r) => r.date).sort();
    const checks: StatementCheck[] = d.accounts.map((a) => ({
      file: file.name,
      label: a.name,
      period: dates.length ? [dates[0]!, dates.at(-1)!] : ["", ""],
      parsed: pyRound(rows.filter((r) => r.account === a.name).reduce((s, r) => s + r.amount, 0)),
      total: a.currentBalance,
      balance: true,
    }));
    return { rows, checks, uidAmount: (r) => pyStr(r.amount, isInt.get(r)) };
  }
  if (file.name.toLowerCase().endsWith(".csv")) {
    const rows: StatementRow[] = [];
    text.split("\n").forEach((line, i) => {
      const r = line.split(",").map((x) => x.trim());
      if (r.length >= 8 && r[0] === "Done" && r[5] === "Credit" && r[3] && r[6] !== "") {
        const [d, m, y] = r[7]!.split(".");
        rows.push({
          date: `20${y}-${m}-${d}`,
          amount: Number(r[3]),
          desc: `bit: ${r[6]} ${r[1]}`,
          source: "bit",
          account: "bit",
          who: r[6]!,
          file: file.name,
          page: i + 1,
          key: r[1]!,
        });
      }
    });
    if (!rows.length) throw new Error("not a bit export");
    return { rows, checks: [], uidAmount: (r) => pyStr(r.amount) };
  }
  throw new Error("unsupported");
};

// ---------- synthetic books: examples/demo (JSON era) + statements ----------
const mercury = (txns: string[]) =>
  `{"accounts": [{"id": "a1", "name": "Mercury Checking ••1234", "currentBalance": 1112.5}], "transactions": [${txns.join(", ")}]}`;
const T = {
  stripe: `{"id": "t1", "amount": 1200, "postedAt": "2025-03-01T10:00:00Z", "counterpartyName": "Stripe", "kind": "externalTransfer", "accountId": "a1"}`,
  openai: `{"id": "t2", "amount": -20.5, "createdAt": "2025-03-02T10:00:00Z", "counterpartyName": "OpenAI", "kind": "debitCardTransaction", "accountId": "a1", "mercuryCategory": "Software"}`,
  distro: `{"id": "t3", "amount": 33.0, "postedAt": "2025-01-15T10:00:00Z", "bankDescription": "DistroKid payout", "note": "royalties", "kind": "externalTransfer", "accountId": "a1"}`,
  failed: `{"id": "t4", "amount": -99, "postedAt": "2025-03-03T10:00:00Z", "counterpartyName": "Nope", "kind": "x", "status": "failed", "accountId": "a1"}`,
  ads: `{"id": "t5", "amount": -100, "postedAt": "2024-12-30T10:00:00Z", "counterpartyName": "Meta Ads", "kind": "x", "accountId": "a1"}`,
};
const BIT =
  "﻿Status,Ref,x,Amount,y,Type,Name,Date\nDone,r1,,150.00,,Credit,דנה לוי,05.02.25\nDone,r2,,80,,Debit,Someone,06.02.25\nDone,r3,,42.5,,Credit,Avi,07.02.25\n";

function books(): string {
  const home = mkdtempSync(join(tmpdir(), "ob-storage-"));
  tmps.push(home);
  cpSync(join(ROOT, "examples/demo"), home, { recursive: true });
  const acme = join(home, "acme");
  rmSync(join(acme, "inbox"), { recursive: true, force: true });
  mkdirSync(join(acme, "inbox"), { recursive: true });
  mkdirSync(join(acme, "data"), { recursive: true });
  writeFileSync(
    join(acme, "data/journal.json"),
    JSON.stringify([
      {
        id: "je1",
        date: "2025-06-30",
        memo: "Owner draw",
        lines: [
          { account: "equity:owner", debit: 500 },
          { account: "asset:cash", credit: 500 },
        ],
      },
    ]),
  );
  writeFileSync(join(acme, "data/invoices.json"), JSON.stringify([{ n: 1, to: "Ünïcode Ltd" }]));
  writeFileSync(
    join(acme, "data/connections.json"),
    JSON.stringify({ mercury: { secret: "tok", lastSync: "2025-03-04T00:00:00+00:00", accounts: ["Checking"] } }),
  );
  writeFileSync(join(acme, "inbox/mercury-2025.json"), mercury([T.stripe, T.openai, T.distro, T.failed]));
  writeFileSync(join(acme, "inbox/mercury-old.JSON"), mercury([T.ads, T.stripe])); // overlaps t1: counted once
  writeFileSync(join(acme, "inbox/junk.csv"), "hello,world\n"); // unreadable
  writeFileSync(join(acme, "inbox/notes.txt"), "not a statement");
  mkdirSync(join(acme, "proofs/2023"), { recursive: true });
  writeFileSync(join(acme, "proofs/2023/cert.pdf"), "");
  mkdirSync(join(acme, "attachments/abc"), { recursive: true });
  writeFileSync(join(acme, "attachments/abc/receipt.pdf"), "");
  rmSync(join(home, "noa/inbox"), { recursive: true, force: true });
  mkdirSync(join(home, "noa/inbox"), { recursive: true });
  writeFileSync(join(home, "noa/inbox/bit.csv"), BIT);
  return home;
}

const run = <A, E>(home: string, eff: Effect.Effect<A, E, Books>) =>
  Effect.runPromise(Effect.provide(eff, booksLayer({ home, read: miniRead }).pipe(Layer.provide(ChangesLive))));

const MARK = "update txn set data = json_set(data, '$._marker', 1) where rowid in (select min(rowid) from txn group by entity)";
const MARKED = "select count(*) from txn where json_extract(data, '$._marker') = 1";
const sql = (home: string, q: string) => {
  const db = new Database(join(home, "books.db"));
  try {
    return db.query(q).values();
  } finally {
    db.close();
  }
};
describe("books.db", () => {
  test("created 0600, WAL, books.py schema", () => {
    const home = mkdtempSync(join(tmpdir(), "ob-db-"));
    tmps.push(home);
    const db = openDb(home);
    expect(statSync(join(home, "books.db")).mode & 0o777).toBe(0o600);
    expect(db.query("pragma journal_mode").get()).toEqual({ journal_mode: "wal" });
    expect(db.query("pragma busy_timeout").values()).toEqual([[10000]]);
    const names = db
      .query<{ name: string }, []>("select name from sqlite_master order by name")
      .all()
      .map((r) => r.name);
    expect(names).toEqual(expect.arrayContaining(["doc", "entity", "rule", "secret", "statement", "txn", "txn_date"]));
    expect(names).toEqual(expect.arrayContaining(["source_record", "txn_aliases", "journal_entry", "posting", "sync_runs", "period_lock", "v2_rule"]));
    expect(db.query<{ foreign_keys: number }, []>("pragma foreign_keys").get()!.foreign_keys).toBe(1);
    expect(db.query<{ recursive_triggers: number }, []>("pragma recursive_triggers").get()!.recursive_triggers).toBe(1);
    db.close();
  });

  test("RESERVED keeps state.docs exclusions while RESERVED_DOC_WRITES also blocks filing receipts", () => {
    expect([...RESERVED]).toEqual(["form", "profile", "overrides", "rules"]);
    for (const k of RESERVED) expect(RESERVED_DOC_WRITES.has(k)).toBe(true);
    expect(RESERVED_DOC_WRITES.has("filing_receipts")).toBe(true);
    expect(RESERVED_DOC_WRITES.has("filing-receipts")).toBe(true);
  });

  test("parseStatements parses each PDF at most once even when siblingPdfPeriods is invoked (success and failure)", () => {
    const readCalls = new Map<string, number>();
    const getCalls = new Map<string, number>();
    const files = ["a.json", "b.pdf", "bad.pdf"].map((name) => ({
      name,
      get: () => {
        getCalls.set(name, (getCalls.get(name) ?? 0) + 1);
        return { name, bytes: new Uint8Array() };
      },
    }));
    const spyRead: Read = (file, ctx) => {
      readCalls.set(file.name, (readCalls.get(file.name) ?? 0) + 1);
      if (file.name === "a.json") {
        const periods = ctx.siblingPdfPeriods();
        expect(periods).toEqual([["2025-01-01", "2025-01-31"]]);
        return { rows: [], checks: [], uidAmount: () => "" };
      }
      if (file.name === "bad.pdf") throw new Error("unreadable pdf");
      return {
        rows: [
          {
            date: "2025-01-10",
            amount: -42.5,
            desc: "PDF coffee",
            source: "bank",
            account: "Checking",
            file: file.name,
            page: 1,
            key: "p1",
          },
        ],
        checks: [{ file: file.name, label: "Checking", period: ["2025-01-01", "2025-01-31"], parsed: -42.5, total: -42.5, balance: true }],
        uidAmount: (r) => String(r.amount),
      };
    };
    const res = parseStatements(files, (n) => `sig:${n}`, "acme", spyRead, { meta: { name: "Acme", currency: "USD" }, profile: {}, csvProfiles: [] });
    expect(res.txns).toHaveLength(1);
    expect(res.stmts.map((s) => [s[1], s[4]])).toEqual([
      ["a.json", 1],
      ["b.pdf", 1],
      ["bad.pdf", 0],
    ]);
    expect(readCalls.get("b.pdf")).toBe(1);
    expect(getCalls.get("b.pdf")).toBe(1);
    expect(readCalls.get("bad.pdf")).toBe(1);
    expect(getCalls.get("bad.pdf")).toBe(1);
  });

  test("ingest updates txn incrementally (preserving unchanged rowids), syncs v2 source_record/txn_aliases/sync_runs, and locks closed rows", () => {
    const home = mkdtempSync(join(tmpdir(), "ob-inc-ingest-"));
    tmps.push(home);
    const inbox = join(home, "co/inbox");
    mkdirSync(inbox, { recursive: true });
    const db = openDb(home);
    db.query("insert into entity values ('co', ?)").run(JSON.stringify({ name: "Co", currency: "USD" }));

    const rowRead: Read = (file) => {
      const items = JSON.parse(new TextDecoder().decode(file.bytes)) as {
        id: string;
        date: string;
        amount: number;
        desc: string;
        currency?: string;
        externalId?: string;
      }[];
      const rows = items.map((x) => ({
        date: x.date,
        amount: x.amount,
        desc: x.desc,
        source: "bank",
        account: "Checking",
        file: file.name,
        page: 1,
        key: x.id,
        ...(x.currency ? { currency: x.currency } : {}),
        ...(x.externalId ? { externalId: x.externalId } : {}),
      })) as unknown as StatementRow[];
      return { rows, checks: [], uidAmount: () => "" };
    };
    const ctx = { meta: { name: "Co", currency: "USD" }, profile: {}, csvProfiles: [] };

    writeFileSync(
      join(inbox, "a.json"),
      JSON.stringify([
        { id: "r1", date: "2025-01-10", amount: -50, desc: "Closed row", externalId: "ext-r1" },
        { id: "r2", date: "2025-02-10", amount: -25, desc: "Keep me" },
        { id: "r3", date: "2025-02-11", amount: -10, desc: "Remove me" },
      ]),
    );
    expect(ingest(db, inbox, "co", rowRead, ctx)).toBe(true);

    const rowidsBefore = new Map(
      db
        .query<{ rowid: number; desc: string }, []>("select rowid, desc from txn where entity = 'co'")
        .all()
        .map((r) => [r.desc, r.rowid]),
    );
    expect(db.query<{ n: number }, []>("select count(*) as n from source_record where entity = 'co'").get()!.n).toBe(3);
    // Each record binds both its legacy_v1_uid and its canonical fingerprint under source_kind='legacy_v1_uid'.
    expect(
      db
        .query<{ n: number }, []>(
          "select count(*) as n from txn_aliases a join txn t on t.entity = a.entity and t.id = a.alias_key where a.entity = 'co' and a.source_kind = 'legacy_v1_uid'",
        )
        .get()!.n,
    ).toBe(3);
    expect(
      db.query<{ n: number }, []>("select count(distinct source_record_id) as n from txn_aliases where entity = 'co' and source_kind = 'legacy_v1_uid'").get()!
        .n,
    ).toBe(3);
    expect(
      db.query<{ provider: string; complete: number; rows_seen: number }, []>("select provider, complete, rows_seen from sync_runs where entity = 'co'").all(),
    ).toEqual([{ provider: "inbox", complete: 1, rows_seen: 3 }]);
    const r1Sr = db
      .query<{ external_id: string | null; amount_minor: number; lifecycle: string }, []>(
        "select external_id, amount_minor, lifecycle from source_record where desc = 'Closed row'",
      )
      .get()!;
    expect(r1Sr).toEqual({ external_id: "ext-r1", amount_minor: -5000, lifecycle: "posted" });

    // Re-ingest with closeDate covering r1 (bank attempts to change r1), r2 unchanged, r3 removed, r4 added.
    writeFileSync(
      join(inbox, "a.json"),
      JSON.stringify([
        { id: "r1", date: "2025-01-10", amount: -99, desc: "Closed row", externalId: "ext-r1" },
        { id: "r2", date: "2025-02-10", amount: -25, desc: "Keep me" },
        { id: "r4", date: "2025-02-12", amount: 120.5, desc: "Added row", currency: "ils" as string },
      ]),
    );
    expect(ingest(db, inbox, "co", rowRead, ctx, { close: "2025-01-31" })).toBe(true);

    const rowidsAfter = new Map(
      db
        .query<{ rowid: number; desc: string }, []>("select rowid, desc from txn where entity = 'co'")
        .all()
        .map((r) => [r.desc, r.rowid]),
    );
    expect([...rowidsAfter.keys()].sort()).toEqual(["Added row", "Closed row", "Keep me"]);
    expect(rowidsAfter.get("Closed row")).toBe(rowidsBefore.get("Closed row"));
    expect(rowidsAfter.get("Keep me")).toBe(rowidsBefore.get("Keep me"));

    const r1After = db
      .query<{ amount_minor: number; lifecycle: string; currency: string }, []>(
        "select amount_minor, lifecycle, currency from source_record where desc = 'Closed row'",
      )
      .get()!;
    expect(r1After).toEqual({ amount_minor: -5000, lifecycle: "closed", currency: "USD" });
    const r3After = db.query<{ lifecycle: string }, []>("select lifecycle from source_record where desc = 'Remove me'").get()!;
    expect(r3After.lifecycle).toBe("void");
    const r4After = db
      .query<{ amount_minor: number; lifecycle: string; currency: string }, []>(
        "select amount_minor, lifecycle, currency from source_record where desc = 'Added row'",
      )
      .get()!;
    expect(r4After).toEqual({ amount_minor: 12050, lifecycle: "posted", currency: "ILS" });
    expect(
      db
        .query<{ provider: string; complete: number; rows_seen: number }, []>(
          "select provider, complete, rows_seen from sync_runs where entity = 'co' order by rowid",
        )
        .all(),
    ).toEqual([
      { provider: "inbox", complete: 1, rows_seen: 3 },
      { provider: "inbox", complete: 1, rows_seen: 3 },
    ]);
    db.close();
  });

  test("ingest preserves same-day duplicate transactions as distinct source_records and passes v2 oracle", async () => {
    const home = mkdtempSync(join(tmpdir(), "ob-same-day-dup-"));
    tmps.push(home);
    const db = openDb(home);
    const meta = { name: "Dup Co", currency: "USD" };
    db.query("insert into entity values (?, ?)").run("dup", JSON.stringify(meta));
    const inbox = join(home, "dup", "inbox");
    mkdirSync(inbox, { recursive: true });
    writeFileSync(
      join(inbox, "feed.json"),
      JSON.stringify([
        { key: "k1", date: "2025-03-01", amount: -5, desc: "Coffee Shop" },
        { key: "k2", date: "2025-03-01", amount: -5, desc: "Coffee Shop" },
      ]),
    );
    const dupRead: Read = (file) => {
      const items = JSON.parse(Buffer.from(file.bytes).toString("utf8")) as { key: string; date: string; amount: number; desc: string }[];
      return {
        rows: items.map((it) => ({
          date: it.date,
          amount: it.amount,
          account: "Checking",
          desc: it.desc,
          source: "bank",
          file: file.name,
          page: 1,
          key: it.key,
        })),
        checks: [],
        uidAmount: (r) => pyStr(r.amount),
      };
    };
    expect(ingest(db, inbox, "dup", dupRead, { meta, profile: {}, csvProfiles: [] })).toBe(true);
    expect(db.query<{ n: number }, []>("select count(*) as n from txn where entity = 'dup'").get()!.n).toBe(2);
    expect(db.query<{ n: number }, []>("select count(*) as n from source_record where entity = 'dup'").get()!.n).toBe(2);
    const { migrateV1ToV2, verifyV1VsV2Oracle } = await import("./migrate-v1-to-v2.ts");
    const mig = migrateV1ToV2(db);
    expect(mig.journalEntries).toBe(2);
    const oracle = verifyV1VsV2Oracle(db);
    expect(oracle.ok).toBe(true);
    expect(oracle.accountDiffs).toEqual([]);
    db.close();
  });

  test("Books.migrateV2 and Books.v2Health return accurate counts and oracle.ok === true", async () => {
    const home = books();
    const res = await run(
      home,
      Effect.gen(function* () {
        const b = yield* Books;
        yield* b.ledger("acme");
        yield* b.ledger("noa");
        const report = yield* b.migrateV2();
        const health = yield* b.v2Health();
        return { report, health };
      }),
    );
    expect(res.health.oracle.ok).toBe(true);
    expect(res.health.oracle.accountDiffs).toEqual([]);
    expect(res.health.sourceRecords).toBe(res.report.sourceRecords);
    expect(res.health.sourceRecords).toBeGreaterThan(0);
    expect(res.health.journalEntries).toBe(res.report.journalEntries);
    expect(res.health.postings).toBe(res.report.postings);
  });
});

describe("Books", () => {
  test("migrates the JSON era, ingests, dedupes, categorizes, and re-ingests only on change", async () => {
    const home = books();
    const r = await run(
      home,
      Effect.gen(function* () {
        const b = yield* Books;
        const es = yield* b.entities;
        const led = yield* b.ledger("acme");
        const st = yield* b.state("acme");
        return { es, led, st, rules: yield* b.rules("noa"), journal: yield* b.doc("acme", "journal", []) };
      }),
    );
    expect(r.es.map((e) => e.id)).toEqual(["acme", "noa"]);
    expect(r.es[1]).toMatchObject({ name: "נועה כהן · עוסק זעיר", kind: "il-osek-zair" });
    expect(r.rules).toEqual([["bit:", "business:clients"]]);
    expect(r.journal).toHaveLength(1);
    expect(r.led.map((t) => [t.date, t.desc, t.category, t.why])).toEqual([
      ["2024-12-30", "Meta Ads", "expense:advertising", "Meta Ads"],
      ["2025-01-15", "DistroKid payout", "revenue:music-royalties", "DistroKid"],
      ["2025-03-01", "Stripe", "revenue:plugin-sales", "Stripe"],
      ["2025-03-02", "OpenAI", "cogs:ai-models", "OpenAI"],
      ["2025-06-30", "Owner draw", "equity:owner", "journal"],
      ["2025-06-30", "Owner draw", "asset:cash", "journal"],
    ]);
    expect(r.st.inbox).toEqual(["junk.csv", "mercury-2025.json", "mercury-old.JSON"]);
    expect(r.st.unreadable).toEqual(["junk.csv"]);
    expect(r.st.checks.map((c) => [c.file, c.period])).toEqual([
      ["mercury-old.JSON", ["2024-12-30", "2025-03-01"]],
      ["mercury-2025.json", ["2025-01-15", "2025-03-02"]],
    ]);
    expect(r.st.years).toEqual([2023, 2024, 2025]);
    expect(r.st.proofs).toEqual({ 2023: ["cert.pdf"], 2024: [], 2025: [] });
    expect(r.st.attachments).toEqual({ abc: ["receipt.pdf"] });
    expect(Object.keys(r.st.docs)).toEqual(["invoices", "journal"]);
    expect(r.st.connections).toEqual([
      {
        provider: "mercury",
        type: "mercury",
        connected: true,
        pending: false,
        lastSync: "2025-03-04T00:00:00+00:00",
        lastError: null,
        accounts: ["Checking"],
        file: "mercury-sync.json",
      },
    ]);
    expect(Object.keys(r.st.taxTables)).toEqual(["il", "us"]);

    await run(
      home,
      Effect.flatMap(Books, (b) => b.ingest("noa")),
    );
    sql(home, MARK);
    await run(
      home,
      Effect.flatMap(Books, (b) => b.ledger("acme")),
    );
    expect(sql(home, MARKED)).toEqual([[2]]); // unchanged inbox: no re-ingest

    const f = join(home, "acme/inbox/junk.csv");
    utimesSync(f, new Date(), new Date(Date.now() + 5000));
    await run(
      home,
      Effect.flatMap(Books, (b) => b.ingest("acme")),
    );
    expect(sql(home, MARKED)).toEqual([[1]]); // touched: acme re-read (noa kept its tag)
  });

  test("writes: rules, docs, csv-profiles, meta, entities", async () => {
    const home = books();
    const r = await run(
      home,
      Effect.gen(function* () {
        const b = yield* Books;
        yield* b.ingest("acme");
        yield* b.setRules("acme", [
          ["  Stripe, Inc ", " revenue:sales "],
          ["", "x"],
          ["y", " "],
        ]);
        yield* b.putDoc("acme", "planner", { a: 1 });
        yield* b.putDoc("acme", "invoices", null);
        yield* b.putDoc("_app", "taxtables", { il: { 2099: { note: "override" } } });
        yield* b.putDoc("acme", "csv-profiles", []);
        const stmtsAfterProfiles = (yield* b.checks("acme")).inbox; // csv-profiles cleared the statement rows → ingest again
        yield* b.setMeta("acme", { short: "Acme" });
        const bad = yield* Effect.flip(b.createEntity("Bad Id", { name: "x" }));
        const dup = yield* Effect.flip(b.createEntity("acme", { name: "x" }));
        yield* b.createEntity("new-co", { name: "New", kind: "us-llc" });
        const unknown = yield* Effect.flip(b.ledger("nope"));
        const st = yield* b.state("acme");
        return { st, bad, dup, unknown, stmtsAfterProfiles, es: yield* b.entities };
      }),
    );
    expect(r.st.rules).toEqual([["Stripe  Inc", "revenue:sales"]]);
    expect(r.st.docs).toMatchObject({ planner: { a: 1 } });
    expect(r.st.docs).not.toHaveProperty("invoices");
    expect(r.st.taxTables.il).toHaveProperty("2099", { note: "override" });
    expect(r.st.taxTables.il).toHaveProperty("2025");
    expect(r.stmtsAfterProfiles).toHaveLength(3);
    expect(r.st.entity).toMatchObject({ id: "acme", short: "Acme", name: "Acme Audio LLC" });
    expect(r.bad._tag).toBe("BadInput");
    expect(r.dup).toMatchObject({ _tag: "BadInput", message: "that id exists" });
    expect(r.unknown._tag).toBe("UnknownEntity");
    expect(r.es.map((e) => e.id)).toEqual(["acme", "new-co", "noa"]);
    expect(statSync(join(home, "new-co/inbox")).isDirectory()).toBe(true);
  });

  test('rules v2: the legacy rule table is read until rules are saved, then doc "rules" (table untouched); rule and hand tags reach the ledger', async () => {
    const home = books();
    const r = await run(
      home,
      Effect.gen(function* () {
        const b = yield* Books;
        const legacy = yield* b.rules("acme");
        const openai = (yield* b.ledger("acme")).find((t) => t.desc === "OpenAI")!;
        yield* b.putDoc("acme", "tags", {
          groups: [],
          tags: [
            { id: "ads", name: "Ads" },
            { id: "big", name: "Big" },
          ],
          on: { [openai.id]: ["big", "deleted"] },
        });
        const mine = {
          when: [
            { field: "description", op: "contains", value: "meta" },
            { field: "direction", op: "out" },
          ],
          then: { account: "expense:advertising", tags: ["ads"] },
        } as const;
        yield* b.setRules("acme", [mine, ...legacy]);
        return { legacy, after: yield* b.rules("acme"), led: yield* b.ledger("acme"), st: yield* b.state("acme") };
      }),
    );
    expect(r.legacy).toContainEqual(["Stripe", "revenue:plugin-sales"]);
    expect(r.after).toHaveLength(r.legacy.length + 1);
    expect(r.after.slice(1)).toEqual(r.legacy); // legacy tuples stay tuples
    expect(sql(home, "select count(*) from rule where entity = 'acme'")).toEqual([[r.legacy.length]]); // the books.py table is never rewritten
    expect(r.st.rules).toEqual(r.after);
    expect(Object.keys(r.st.docs)).toEqual(["invoices", "journal", "tags"]); // "rules" has its own field, like form/profile/overrides
    const by = (d: string) => r.led.find((t) => t.desc === d);
    expect(by("Meta Ads")).toMatchObject({ category: "expense:advertising", why: "description contains meta · direction out", tags: ["ads"] });
    expect(by("OpenAI")).toMatchObject({ category: "cogs:ai-models", why: "OpenAI", tags: ["big"] }); // "deleted" is not a tag any more
    expect(by("Stripe")).not.toHaveProperty("tags");
  });

  test('doc "trips": a trip with impossible dates or counts is refused, a good one is kept; unchanged old trips never block a save', async () => {
    const home = books();
    const trip = { id: "t1", name: "Berlin", start: "2026-03-01", end: "2026-03-10", country: "DE", nights: 9, businessDays: 10, purpose: "Conference" };
    const r = await run(
      home,
      Effect.gen(function* () {
        const b = yield* Books;
        const bad = yield* Effect.flip(b.putDoc("acme", "trips", [{ ...trip, end: "2026-02-01" }]));
        const nights = yield* Effect.flip(b.putDoc("acme", "trips", [{ ...trip, nights: 11 }]));
        yield* b.putDoc("acme", "trips", [trip]);
        yield* b.putDoc("acme", "trips", [trip, { ...trip, id: "t2", name: "Paris", country: "FR" }]);
        return { bad, nights, saved: (yield* b.state("acme")).docs.trips };
      }),
    );
    expect(r.bad).toMatchObject({ _tag: "BadInput", message: expect.stringContaining("real dates") });
    expect(r.nights).toMatchObject({ _tag: "BadInput", message: expect.stringContaining("more nights than days") });
    expect(r.saved).toHaveLength(2);
  });

  test('doc "payroll": figures that do not tie are refused, a good run is kept; unchanged old runs never block a save', async () => {
    const home = books();
    const pay = {
      id: "r1",
      period: "2026-03",
      payDate: "2026-03-31",
      gross: 10000,
      employerTaxes: 900,
      employeeWithholding: 2000,
      benefits: 500,
      net: 7500,
      provider: "Gusto",
      payments: [],
    };
    const r = await run(
      home,
      Effect.gen(function* () {
        const b = yield* Books;
        const net = yield* Effect.flip(b.putDoc("acme", "payroll", [{ ...pay, net: 7000 }]));
        const date = yield* Effect.flip(b.putDoc("acme", "payroll", [{ ...pay, payDate: "2026-02-30" }]));
        const over = yield* Effect.flip(b.putDoc("acme", "payroll", [{ ...pay, payments: [{ id: "p", txn: null, amount: 20000, date: "2026-04-01" }] }]));
        yield* b.putDoc("acme", "payroll", [pay]);
        yield* b.putDoc("acme", "payroll", [pay, { ...pay, id: "r2", period: "2026-04", payDate: "2026-04-30" }]);
        return { net, date, over, saved: (yield* b.state("acme")).docs.payroll };
      }),
    );
    expect(r.net).toMatchObject({ _tag: "BadInput", message: expect.stringContaining("not gross pay less withholding") });
    expect(r.date).toMatchObject({ _tag: "BadInput", message: expect.stringContaining("real pay date") });
    expect(r.over).toMatchObject({ _tag: "BadInput", message: expect.stringContaining("above what the run costs") });
    expect(r.saved).toHaveLength(2);
  });
});
