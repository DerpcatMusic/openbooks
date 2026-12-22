import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Database } from "bun:sqlite";
import { afterAll, describe, expect, test } from "vite-plus/test";
import {
  assertValidIsoDate,
  canonicalFingerprint,
  descMatchesForHandoff,
  ensureV2Schema,
  finishSyncRun,
  migrateV1ToV2,
  normalizeCurrency,
  normalizeDesc,
  openDb,
  postJournalEntry,
  reverseJournalEntry,
  SCHEMA,
  startSyncRun,
  upsertSourceRecord,
  v2CurrencyScale,
  v2ToMinor,
  v2Ulid,
  verifyV1VsV2Oracle,
  voidMissingPending,
} from "./index.ts";

const BACKUP_PATH = process.env.OPENBOOKS_TEST_BACKUP_DB ?? "";
const tmps: string[] = [];
afterAll(() => {
  for (const d of tmps) rmSync(d, { recursive: true, force: true });
});

function makeMemDb(): Database {
  const db = new Database(":memory:");
  ensureV2Schema(db);
  return db;
}

function hashSecretRows(db: Database): string {
  const rows = db.query<{ entity: string; provider: string; value: string }, []>("select entity, provider, value from secret order by entity, provider").all();
  return createHash("sha256").update(JSON.stringify(rows)).digest("hex");
}

describe("v2 helpers & pragmas", () => {
  test("openDb and ensureV2Schema enable foreign_keys and recursive_triggers", () => {
    const dir = mkdtempSync(join(tmpdir(), "openbooks-v2-pragma-"));
    tmps.push(dir);
    const db = openDb(dir);
    expect(db.query<{ foreign_keys: number }, []>("pragma foreign_keys").get()!.foreign_keys).toBe(1);
    expect(db.query<{ recursive_triggers: number }, []>("pragma recursive_triggers").get()!.recursive_triggers).toBe(1);
    db.close();

    const mem = makeMemDb();
    expect(mem.query<{ foreign_keys: number }, []>("pragma foreign_keys").get()!.foreign_keys).toBe(1);
    expect(mem.query<{ recursive_triggers: number }, []>("pragma recursive_triggers").get()!.recursive_triggers).toBe(1);
  });

  test("v2CurrencyScale, normalizeCurrency, assertValidIsoDate, and v2ToMinor", () => {
    expect(normalizeCurrency(" ils ")).toBe("ILS");
    expect(v2CurrencyScale("USD")).toBe(2);
    expect(v2CurrencyScale("ils")).toBe(2);
    expect(v2CurrencyScale("JPY")).toBe(0);
    expect(v2CurrencyScale("KWD")).toBe(3);
    expect(v2CurrencyScale("BTC")).toBe(8);
    expect(v2ToMinor(19.99, "usd")).toBe(1999);
    expect(v2ToMinor(-0.0, "USD")).toBe(0);
    expect(Object.is(v2ToMinor(-0.0, "USD"), -0)).toBe(false);
    expect(v2ToMinor(1234, "JPY")).toBe(1234);
    expect(v2ToMinor(1.234, "KWD")).toBe(1234);
    expect(v2ToMinor(0.00000001, "BTC")).toBe(1);
    expect(() => v2ToMinor(Number.NaN, "USD")).toThrow();

    expect(() => assertValidIsoDate("2026-02-28")).not.toThrow();
    expect(() => assertValidIsoDate("2025/01/01")).toThrow();
    expect(() => assertValidIsoDate("2026-02-30")).toThrow();
    expect(() => assertValidIsoDate("2026-13-01")).toThrow();
  });

  test("v2Ulid produces 26-char Crockford base32 unique ids", () => {
    const a = v2Ulid(1700000000000);
    const b = v2Ulid(1700000000000);
    expect(a).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/);
    expect(b).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/);
    expect(a).not.toBe(b);
  });

  test("normalizeDesc handles multiple consecutive \\u202d Hebrew runs and strips bidi/nikud", () => {
    expect(normalizeDesc("\u202dםולש\u202c  WORLD\u200f")).toBe("שלום world");
    // Unclosed consecutive \u202d runs must reverse independently without merging.
    expect(normalizeDesc("\u202dאבג\u202dדהו")).toBe("גבאוהד");
    expect(normalizeDesc("שָׁלוֹם   עוֹלָם")).toBe("שלום עולם");
    expect(descMatchesForHandoff("supermarket tlv", "supermarket tel aviv")).toBe(true);
    expect(descMatchesForHandoff("coffee shop", "parking lot")).toBe(false);
    expect(
      canonicalFingerprint({
        provider: "csv",
        externalAccountId: "acct-1",
        localDate: "2026-01-15",
        amountMinor: -4200,
        normDesc: normalizeDesc("Coffee  Shop"),
        occurrence: 2,
      }),
    ).toMatch(/^[0-9a-f]{64}#2$/);
  });
});

describe("SQLite v2 double-entry triggers (P0/P1 hardened)", () => {
  test("rejects direct insert with status='posted' and INSERT OR REPLACE on posted entry/posting", () => {
    const db = makeMemDb();
    expect(() =>
      db
        .query(
          "insert into journal_entry (id, entity, entry_date, kind, status, memo, created_at) values ('je1', 'us', '2026-01-10', 'manual', 'posted', '', '2026-01-10T00:00:00Z')",
        )
        .run(),
    ).toThrow(/draft/);

    const posted = postJournalEntry(db, {
      entity: "us",
      entryDate: "2026-01-10",
      kind: "manual",
      memo: "Original",
      postings: [
        { accountId: "Mercury", amountMinor: -5000, currency: "usd" },
        { accountId: "expense:software", amountMinor: 5000, currency: "USD" },
      ],
    });
    // Currency normalized to uppercase.
    const ccys = db
      .query<{ currency: string }, [string]>("select currency from posting where entry_id = ?")
      .all(posted.entryId)
      .map((r) => r.currency);
    expect(ccys).toEqual(["USD", "USD"]);

    // Create a draft entry and attempt INSERT OR REPLACE attacks targeting posted rows.
    db.query(
      "insert into journal_entry (id, entity, entry_date, kind, status, memo, created_at) values ('draft1', 'us', '2026-01-10', 'manual', 'draft', '', '2026-01-10T00:00:00Z')",
    ).run();

    expect(() =>
      db
        .query("insert or replace into posting (id, entry_id, entity, account_id, amount_minor, currency) values (?, 'draft1', 'us', 'Mercury', -1, 'USD')")
        .run(posted.postingIds[0]!),
    ).toThrow(/draft|replace|immutable/);

    expect(() =>
      db
        .query(
          "insert or replace into journal_entry (id, entity, entry_date, kind, status, memo, created_at) values (?, 'us', '2026-01-10', 'manual', 'draft', 'hijack', '2026-01-10T00:00:00Z')",
        )
        .run(posted.entryId),
    ).toThrow(/replace|posted|immutable|delete/);
  });

  test("blocks direct draft → reversed transition", () => {
    const db = makeMemDb();
    db.query(
      "insert into journal_entry (id, entity, entry_date, kind, status, memo, created_at) values ('d1', 'us', '2026-01-10', 'manual', 'draft', '', '2026-01-10T00:00:00Z')",
    ).run();
    expect(() => db.query("update journal_entry set status = 'reversed' where id = 'd1'").run()).toThrow(/only transition to posted/);
  });

  test("blocks cross-entity posting smuggling (both trigger and repo helper)", () => {
    const db = makeMemDb();
    db.query(
      "insert into journal_entry (id, entity, entry_date, kind, status, memo, created_at) values ('d1', 'us', '2026-01-10', 'manual', 'draft', '', '2026-01-10T00:00:00Z')",
    ).run();
    expect(() => db.query("insert into posting (entry_id, entity, account_id, amount_minor, currency) values ('d1', 'il', 'bank', 100, 'USD')").run()).toThrow(
      /entity must match/,
    );

    expect(() =>
      postJournalEntry(db, {
        entity: "us",
        entryDate: "2026-01-10",
        kind: "manual",
        postings: [
          { entity: "il", accountId: "Mercury", amountMinor: -100, currency: "USD" },
          { accountId: "expense:fees", amountMinor: 100, currency: "USD" },
        ],
      }),
    ).toThrow(/does not match/);
  });

  test("enforces ISO dates on journal_entry/period_lock and prevents cross-entity or duplicate reverses_id", () => {
    const db = makeMemDb();
    expect(() =>
      db
        .query(
          "insert into journal_entry (id, entity, entry_date, kind, status, memo, created_at) values ('bad1', 'us', '2025/01/01', 'manual', 'draft', '', '2026-01-10T00:00:00Z')",
        )
        .run(),
    ).toThrow();
    expect(() =>
      db.query("insert into period_lock (entity, closed_through, locked_at, actor) values ('us', '2025/12/31', '2026-01-05T00:00:00Z', 'test')").run(),
    ).toThrow();
    expect(() =>
      postJournalEntry(db, {
        entity: "us",
        entryDate: "2026-02-30",
        kind: "manual",
        postings: [
          { accountId: "Mercury", amountMinor: -100, currency: "USD" },
          { accountId: "expense:fees", amountMinor: 100, currency: "USD" },
        ],
      }),
    ).toThrow(/calendar/);

    const ilOrig = postJournalEntry(db, {
      entity: "il",
      entryDate: "2026-01-10",
      kind: "manual",
      postings: [
        { accountId: "One Zero", amountMinor: -100, currency: "ILS" },
        { accountId: "expense:fees", amountMinor: 100, currency: "ILS" },
      ],
    });
    // Cross-entity reverses_id must abort.
    expect(() =>
      postJournalEntry(db, {
        entity: "us",
        entryDate: "2026-01-11",
        kind: "reversal",
        reversesId: ilOrig.entryId,
        postings: [
          { accountId: "Mercury", amountMinor: 100, currency: "ILS" },
          { accountId: "expense:fees", amountMinor: -100, currency: "ILS" },
        ],
      }),
    ).toThrow(/same entity/);

    // Duplicate reverses_id must abort via unique index.
    const usOrig = postJournalEntry(db, {
      entity: "us",
      entryDate: "2026-01-10",
      kind: "manual",
      postings: [
        { accountId: "Mercury", amountMinor: -100, currency: "USD" },
        { accountId: "expense:fees", amountMinor: 100, currency: "USD" },
      ],
    });
    reverseJournalEntry(db, usOrig.entryId, "2026-01-12");
    expect(() =>
      postJournalEntry(db, {
        entity: "us",
        entryDate: "2026-01-13",
        kind: "reversal",
        reversesId: usOrig.entryId,
        postings: [
          { accountId: "Mercury", amountMinor: 100, currency: "USD" },
          { accountId: "expense:fees", amountMinor: -100, currency: "USD" },
        ],
      }),
    ).toThrow();
  });

  test("rejects posting with fewer than 2 lines or unbalanced by 1 minor unit", () => {
    const db = makeMemDb();
    db.query(
      "insert into journal_entry (id, entity, entry_date, kind, status, memo, created_at) values ('je1', 'us', '2026-01-10', 'manual', 'draft', '', '2026-01-10T00:00:00Z')",
    ).run();
    db.query("insert into posting (entry_id, entity, account_id, amount_minor, currency) values ('je1', 'us', 'bank', 1000, 'USD')").run();
    expect(() => db.query("update journal_entry set status = 'posted' where id = 'je1'").run()).toThrow(/at least 2 postings/);

    expect(() =>
      postJournalEntry(db, {
        entity: "us",
        entryDate: "2026-01-10",
        kind: "manual",
        postings: [
          { accountId: "Mercury", amountMinor: -1000, currency: "USD" },
          { accountId: "expense:software", amountMinor: 999, currency: "USD" },
        ],
      }),
    ).toThrow(/sum to 0 per currency/);
  });

  test("rejects mutating memo, created_at, or any immutable column on posted journal_entry & postings", () => {
    const db = makeMemDb();
    const { entryId, postingIds } = postJournalEntry(db, {
      entity: "us",
      entryDate: "2026-01-10",
      kind: "manual",
      memo: "Fixed",
      createdAt: "2026-01-10T00:00:00Z",
      postings: [
        { accountId: "Mercury", amountMinor: -5000, currency: "USD" },
        { accountId: "expense:software", amountMinor: 5000, currency: "USD" },
      ],
    });

    expect(() =>
      db.query("insert into posting (entry_id, entity, account_id, amount_minor, currency) values (?, 'us', 'expense:other', 100, 'USD')").run(entryId),
    ).toThrow(/requires draft/);
    expect(() => db.query("update posting set amount_minor = 4999 where id = ?").run(postingIds[1]!)).toThrow(/requires draft/);
    expect(() => db.query("delete from posting where id = ?").run(postingIds[1]!)).toThrow(/requires draft/);

    expect(() => db.query("update journal_entry set entry_date = '2026-01-11' where id = ?").run(entryId)).toThrow(/immutable/);
    expect(() => db.query("update journal_entry set memo = 'tampered' where id = ?").run(entryId)).toThrow(/immutable/);
    expect(() => db.query("update journal_entry set created_at = '2026-01-11T00:00:00Z' where id = ?").run(entryId)).toThrow(/immutable/);
    expect(() => db.query("update journal_entry set entity = 'il' where id = ?").run(entryId)).toThrow(/immutable/);
    expect(() => db.query("update journal_entry set kind = 'other' where id = ?").run(entryId)).toThrow(/immutable/);
    expect(() => db.query("update journal_entry set intercompany_ref = 'ic-1' where id = ?").run(entryId)).toThrow(/immutable/);
    expect(() => db.query("update journal_entry set status = 'draft' where id = ?").run(entryId)).toThrow(/immutable/);
    expect(() => db.query("delete from journal_entry where id = ?").run(entryId)).toThrow(/cannot delete/);
  });

  test("rejects posting into locked period and supports Selinger multi-currency USD+ILS & reversals", () => {
    const db = makeMemDb();
    db.query("insert into period_lock (entity, closed_through, locked_at, actor) values ('us', '2025-12-31', '2026-01-05T00:00:00Z', 'test')").run();
    expect(() =>
      postJournalEntry(db, {
        entity: "us",
        entryDate: "2025-12-31",
        kind: "manual",
        postings: [
          { accountId: "Mercury", amountMinor: -100, currency: "USD" },
          { accountId: "expense:fees", amountMinor: 100, currency: "USD" },
        ],
      }),
    ).toThrow(/locked period/);

    const fx = postJournalEntry(db, {
      entity: "il",
      entryDate: "2026-03-03",
      kind: "fx_conversion",
      postings: [
        { accountId: "expense:bank-fees:fx", amountMinor: 500, currency: "USD" },
        { accountId: "equity:trading:USD", amountMinor: 98000, currency: "USD" },
        { accountId: "bank:wise:USD", amountMinor: -98500, currency: "USD" },
        { accountId: "clearing:in-transit:ILS", amountMinor: 358000, currency: "ILS" },
        { accountId: "equity:trading:ILS", amountMinor: -358000, currency: "ILS" },
      ],
    });
    const cols = db
      .query<{ name: string }, []>("pragma table_info(posting)")
      .all()
      .map((c) => c.name);
    expect(cols).not.toContain("base_minor");

    const rev = reverseJournalEntry(db, fx.entryId, "2026-03-04");
    expect(rev.postingIds).toHaveLength(5);
    const net = db
      .query<{ account_id: string; currency: string; s: number }, []>(
        "select account_id, currency, sum(amount_minor) as s from posting group by account_id, currency",
      )
      .all();
    expect(net.every((r) => r.s === 0)).toBe(true);
  });
});

describe("3-layer identity, txn_aliases handoff, and sync_runs.complete guard", () => {
  test("CSV → API fuzzy handoff keeps ULID, keeps lifecycle='posted' on cleaner desc, and rejects unrelated desc", () => {
    const db = makeMemDb();
    const csv = upsertSourceRecord(db, {
      entity: "il",
      provider: "csv",
      sourceKind: "csv:onezero",
      externalAccountId: "onezero-1",
      lifecycle: "posted",
      txnDate: "2026-02-10",
      amountMinor: -15000,
      currency: "ils",
      desc: "SUPERMARKET TLV",
      rawJson: "{}",
    });
    expect(csv.action).toBe("inserted");

    // Unrelated description with same amount within ±3 days must NOT hijack the CSV row.
    const unrelated = upsertSourceRecord(db, {
      entity: "il",
      provider: "scraper:onezero",
      sourceKind: "api:onezero",
      externalAccountId: "onezero-1",
      externalId: "oz-unrelated",
      lifecycle: "posted",
      txnDate: "2026-02-10",
      amountMinor: -15000,
      currency: "ILS",
      desc: "Parking Garage Downtown",
      rawJson: '{"id":"oz-unrelated"}',
      fuzzyHandoff: true,
    });
    expect(unrelated.id).not.toBe(csv.id);
    expect(unrelated.matchedBy).toBe("new");

    // Compatible description hands off cleanly, stays 'posted' (not 'amended'), promotes provider & attaches external_id.
    const api = upsertSourceRecord(db, {
      entity: "il",
      provider: "scraper:onezero",
      sourceKind: "api:onezero",
      externalAccountId: "onezero-1",
      externalId: "oz-999",
      lifecycle: "posted",
      txnDate: "2026-02-11",
      postedDate: "2026-02-11",
      amountMinor: -15000,
      currency: "ILS",
      desc: "Supermarket Tel Aviv",
      rawJson: '{"id":"oz-999"}',
      fuzzyHandoff: true,
    });
    expect(api.id).toBe(csv.id);
    expect(api.matchedBy).toBe("fuzzy_handoff");
    expect(api.lifecycle).toBe("posted");

    const apiRepeat = upsertSourceRecord(db, {
      entity: "il",
      provider: "scraper:onezero",
      sourceKind: "api:onezero",
      externalAccountId: "onezero-1",
      externalId: "oz-999",
      lifecycle: "posted",
      txnDate: "2026-02-11",
      postedDate: "2026-02-11",
      amountMinor: -15000,
      currency: "ILS",
      desc: "Supermarket Tel Aviv",
      rawJson: '{"id":"oz-999"}',
      fuzzyHandoff: true,
    });
    expect(apiRepeat.id).toBe(csv.id);
    expect(apiRepeat.matchedBy).toBe("external_id");
    expect(apiRepeat.action).toBe("unchanged");
  });

  test("lifecycle transitions: pending→posted→amended→amended→reversed, and stale pending / reconciled return 'unchanged'", () => {
    const db = makeMemDb();
    const p = upsertSourceRecord(db, {
      entity: "us",
      provider: "mercury",
      sourceKind: "api:mercury",
      externalAccountId: "acct-3295",
      externalId: "merc-1",
      lifecycle: "pending",
      txnDate: "2026-03-01",
      amountMinor: -4900,
      currency: "USD",
      desc: "Acme SaaS",
      rawJson: '{"status":"pending"}',
    });
    const settled = upsertSourceRecord(db, {
      entity: "us",
      provider: "mercury",
      sourceKind: "api:mercury",
      externalAccountId: "acct-3295",
      externalId: "merc-1",
      lifecycle: "posted",
      txnDate: "2026-03-02",
      amountMinor: -4900,
      currency: "USD",
      desc: "Acme SaaS",
      rawJson: '{"status":"sent"}',
    });
    expect(settled.lifecycle).toBe("posted");

    // Stale pending against posted must return unchanged.
    const stale = upsertSourceRecord(db, {
      entity: "us",
      provider: "mercury",
      sourceKind: "api:mercury",
      externalAccountId: "acct-3295",
      externalId: "merc-1",
      lifecycle: "pending",
      txnDate: "2026-03-01",
      amountMinor: -4900,
      currency: "USD",
      desc: "Acme SaaS",
      rawJson: '{"status":"pending"}',
    });
    expect(stale.action).toBe("unchanged");
    expect(stale.lifecycle).toBe("posted");

    // Posted → amended → amended (second provider change returns 'amended').
    const amend1 = upsertSourceRecord(db, {
      entity: "us",
      provider: "mercury",
      sourceKind: "api:mercury",
      externalAccountId: "acct-3295",
      externalId: "merc-1",
      lifecycle: "posted",
      txnDate: "2026-03-02",
      amountMinor: -5100,
      currency: "USD",
      desc: "Acme SaaS",
      rawJson: '{"v":1}',
    });
    expect(amend1.action).toBe("amended");
    expect(amend1.lifecycle).toBe("amended");

    const amend2 = upsertSourceRecord(db, {
      entity: "us",
      provider: "mercury",
      sourceKind: "api:mercury",
      externalAccountId: "acct-3295",
      externalId: "merc-1",
      lifecycle: "posted",
      txnDate: "2026-03-02",
      amountMinor: -5200,
      currency: "USD",
      desc: "Acme SaaS",
      rawJson: '{"v":2}',
    });
    expect(amend2.action).toBe("amended");
    expect(amend2.lifecycle).toBe("amended");

    // Amended → reversed supported per Spec §4.2.
    const rev = upsertSourceRecord(db, {
      entity: "us",
      provider: "mercury",
      sourceKind: "api:mercury",
      externalAccountId: "acct-3295",
      externalId: "merc-1",
      lifecycle: "reversed",
      txnDate: "2026-03-02",
      amountMinor: -5200,
      currency: "USD",
      desc: "Acme SaaS",
      rawJson: '{"v":3,"status":"reversed"}',
    });
    expect(rev.lifecycle).toBe("reversed");

    // Reconciled row returns 'unchanged' on incoming updates when external_id is already present.
    db.query("update source_record set lifecycle = 'reconciled' where id = ?").run(p.id);
    const rec = upsertSourceRecord(db, {
      entity: "us",
      provider: "mercury",
      sourceKind: "api:mercury",
      externalAccountId: "acct-3295",
      externalId: "merc-1",
      lifecycle: "pending",
      txnDate: "2026-03-01",
      amountMinor: -9999,
      currency: "USD",
      desc: "Changed",
      rawJson: '{"stale":true}',
    });
    expect(rec.lifecycle).toBe("reconciled");
    expect(rec.action).toBe("unchanged");
  });

  test("Layer 2 resolves legacy_v1_uid aliases and strictIdChecking blocks same-source merges", () => {
    const db = new Database(":memory:");
    db.run(SCHEMA);
    db.query("insert into entity values ('us', ?)").run(JSON.stringify({ name: "US", currency: "USD" }));
    db.query("insert into txn values ('us', 'leg123', '2026-04-01', -20, 'Mercury Checking', 'Acme', 'mercury', ?)").run(
      JSON.stringify({ id: "leg123", date: "2026-04-01", amount: -20, account: "Mercury Checking", desc: "Acme", source: "mercury", file: "", page: 0 }),
    );
    migrateV1ToV2(db);

    const matched = upsertSourceRecord(db, {
      entity: "us",
      provider: "mercury",
      sourceKind: "api:mercury",
      externalAccountId: "Mercury Checking",
      externalId: "merc-real-123",
      aliases: ["leg123"],
      lifecycle: "posted",
      txnDate: "2026-04-01",
      amountMinor: -2000,
      currency: "USD",
      desc: "Acme",
      rawJson: "{}",
    });
    expect(matched.matchedBy).toBe("alias");

    const first = upsertSourceRecord(db, {
      entity: "us",
      provider: "csv",
      sourceKind: "csv:bank",
      externalAccountId: "checking",
      lifecycle: "posted",
      txnDate: "2026-04-01",
      amountMinor: -2000,
      currency: "USD",
      desc: "Coffee Shop A",
      rawJson: '{"row":1}',
      fuzzyHandoff: true,
    });
    const second = upsertSourceRecord(db, {
      entity: "us",
      provider: "csv",
      sourceKind: "csv:bank",
      externalAccountId: "checking",
      lifecycle: "posted",
      txnDate: "2026-04-02",
      amountMinor: -2000,
      currency: "USD",
      desc: "Coffee Shop B",
      rawJson: '{"row":2}',
      fuzzyHandoff: true,
    });
    expect(second.id).not.toBe(first.id);
    expect(second.matchedBy).toBe("new");
  });

  test("voidMissingPending refuses when complete=0 and voids missing pending when complete=1", () => {
    const db = makeMemDb();
    const kept = upsertSourceRecord(db, {
      entity: "us",
      provider: "mercury",
      sourceKind: "api:mercury",
      externalAccountId: "acct-1",
      externalId: "p-kept",
      lifecycle: "pending",
      txnDate: "2026-04-01",
      amountMinor: -100,
      currency: "USD",
      desc: "Kept",
      rawJson: "{}",
    });
    const gone = upsertSourceRecord(db, {
      entity: "us",
      provider: "mercury",
      sourceKind: "api:mercury",
      externalAccountId: "acct-1",
      externalId: "p-gone",
      lifecycle: "pending",
      txnDate: "2026-04-01",
      amountMinor: -200,
      currency: "USD",
      desc: "Gone",
      rawJson: "{}",
    });

    const partialRun = startSyncRun(db, "us", "mercury");
    finishSyncRun(db, partialRun, { complete: false, rowsSeen: 1, error: "429" });
    expect(() =>
      voidMissingPending(db, {
        entity: "us",
        provider: "mercury",
        externalAccountId: "acct-1",
        seenRecordIds: [kept.id],
        runId: partialRun,
      }),
    ).toThrow(/incomplete/);

    const okRun = startSyncRun(db, "us", "mercury");
    finishSyncRun(db, okRun, { complete: true, rowsSeen: 1 });
    const voided = voidMissingPending(db, {
      entity: "us",
      provider: "mercury",
      externalAccountId: "acct-1",
      seenRecordIds: [kept.id],
      runId: okRun,
    });
    expect(voided.voidedIds).toEqual([gone.id]);
  });

  test("upsertSourceRecord works cleanly both standalone and inside an outer db.transaction() with savepoint rollback", () => {
    const db = makeMemDb();
    const standalone = upsertSourceRecord(db, {
      entity: "us",
      provider: "mercury",
      sourceKind: "api:mercury",
      externalAccountId: "acct-1",
      externalId: "ext-standalone",
      lifecycle: "posted",
      txnDate: "2026-04-01",
      amountMinor: -1000,
      currency: "USD",
      desc: "Standalone",
      rawJson: "{}",
    });
    expect(standalone.action).toBe("inserted");

    db.transaction(() => {
      const inner = upsertSourceRecord(db, {
        entity: "us",
        provider: "mercury",
        sourceKind: "api:mercury",
        externalAccountId: "acct-1",
        externalId: "ext-inner",
        lifecycle: "posted",
        txnDate: "2026-04-02",
        amountMinor: -2000,
        currency: "USD",
        desc: "Inner tx",
        rawJson: "{}",
      });
      expect(inner.action).toBe("inserted");

      // Failing nested upsert rolls back only its savepoint, leaving outer transaction intact.
      expect(() =>
        upsertSourceRecord(db, {
          entity: "us",
          provider: "mercury",
          sourceKind: "api:mercury",
          externalAccountId: "acct-1",
          externalId: "ext-bad",
          lifecycle: "posted",
          txnDate: "2026-04-03",
          amountMinor: Number.NaN,
          currency: "USD",
          desc: "Bad",
          rawJson: "{}",
        }),
      ).toThrow();
    }).immediate();

    const extIds = db
      .query<{ external_id: string }, []>("select external_id from source_record where entity = 'us' order by external_id")
      .all()
      .map((r) => r.external_id);
    expect(extIds).toEqual(["ext-inner", "ext-standalone"]);
  });
});

describe("migrateV1ToV2 (v1 ledger parity, frozen rules, cross-entity transfers, tags & coa)", () => {
  test("preserves rule/override/split/auto-transfer classifications, ignores frozen rule table when doc('rules') exists, deduplicates cross-entity transfers", () => {
    const db = new Database(":memory:");
    db.run(SCHEMA);

    db.query("insert into entity values ('il', ?)").run(JSON.stringify({ name: "IL Osek", currency: "ILS", kind: "il-osek-zair" }));
    db.query("insert into entity values ('us', ?)").run(JSON.stringify({ name: "US LLC", currency: "USD", kind: "us-llc" }));

    db.query("insert into secret values ('_vault', 'master', ?)").run(JSON.stringify({ sealed: "dummy-vault" }));

    // Frozen legacy `rule` table has a DELETED rule ("DELETED" -> "expense:resurrected").
    // Because doc("rules") exists for `us`, legacy `rule` rows MUST NOT be merged in!
    db.query("insert into rule values ('us', 0, 'DELETED', 'expense:resurrected')").run();
    db.query("insert into doc values ('us', 'rules', ?)").run(JSON.stringify([["Notion", "expense:software"]]));
    // For `il`, NO doc("rules") exists, so legacy `rule` table IS used.
    db.query("insert into rule values ('il', 0, 'Cloud', 'expense:hosting')").run();

    db.query("insert into doc values ('us', 'books', ?)").run(JSON.stringify({ closeDate: "2025-12-31" }));
    db.query("insert into doc values ('us', 'overrides', ?)").run(JSON.stringify({ t1: "expense:saas" }));
    db.query("insert into doc values ('us', 'splits', ?)").run(
      JSON.stringify({
        t2: [
          { account: "expense:software", amount: -60, tags: ["deductible"] },
          { account: "expense:office", amount: -40 },
        ],
      }),
    );
    db.query("insert into doc values ('us', 'journal', ?)").run(
      JSON.stringify([
        {
          id: "j-ok",
          date: "2025-12-20",
          memo: "Opening balance",
          lines: [
            { account: "Mercury Checking", debit: 500 },
            { account: "equity:opening", credit: 500 },
          ],
        },
        {
          id: "j-bad",
          date: "2025-12-21",
          memo: "Broken legacy entry",
          lines: [
            { account: "Mercury Checking", debit: 100 },
            { account: "equity:opening", credit: 90 },
          ],
        },
      ]),
    );
    db.query("insert into doc values ('us', 'tags', ?)").run(
      JSON.stringify({
        groups: [{ id: "g-tax", name: "Tax" }],
        tags: [
          { id: "software", name: "Software", group: "g-tax", tax: { rule: "us.software" } },
          { id: "deductible", name: "Deductible", relatedParty: true },
        ],
        on: {
          t1: ["software", "ghost-deleted-tag"],
          "t2~1": ["software"],
        },
      }),
    );
    // Both entities mirror the same cross-entity transfer pair — must yield 1 match_link with ULIDs.
    db.query("insert into doc values ('il', 'transfers', ?)").run(JSON.stringify({ confirmed: [{ out: "us/t3", in: "il/t4" }], rejected: [] }));
    db.query("insert into doc values ('us', 'transfers', ?)").run(JSON.stringify({ confirmed: [{ out: "us/t3", in: "il/t4" }], rejected: [] }));
    db.query("insert into doc values ('us', 'coa', ?)").run(
      JSON.stringify({ "expense:saas": { name: "SaaS", code: 6010, taxRule: "us.software", archived: false } }),
    );

    const insTxn = db.query("insert into txn values (?, ?, ?, ?, ?, ?, ?, ?)");
    const rowJson = (id: string, date: string, amount: number, account: string, desc: string, source: string) =>
      JSON.stringify({ id, date, amount, account, desc, source, file: "", page: 0 });
    insTxn.run(
      "us",
      "t1",
      "2025-11-01",
      -25.5,
      "Mercury Checking",
      "Notion",
      "mercury",
      rowJson("t1", "2025-11-01", -25.5, "Mercury Checking", "Notion", "mercury"),
    );
    insTxn.run("us", "t2", "2025-11-05", -100, "Mercury Credit", "Bundle", "mercury", rowJson("t2", "2025-11-05", -100, "Mercury Credit", "Bundle", "mercury"));
    insTxn.run(
      "us",
      "t3",
      "2025-11-10",
      -500,
      "Mercury Checking",
      "DELETED rule desc",
      "mercury",
      rowJson("t3", "2025-11-10", -500, "Mercury Checking", "DELETED rule desc", "mercury"),
    );
    insTxn.run(
      "us",
      "t5",
      "2025-11-13",
      -30,
      "Mercury Checking",
      "Notion Team",
      "mercury",
      rowJson("t5", "2025-11-13", -30, "Mercury Checking", "Notion Team", "mercury"),
    );
    insTxn.run(
      "il",
      "t4",
      "2025-11-12",
      1800,
      "One Zero",
      "Cloud host",
      "scraper:onezero",
      rowJson("t4", "2025-11-12", 1800, "One Zero", "Cloud host", "scraper:onezero"),
    );

    const secretHashBefore = hashSecretRows(db);
    const r1 = migrateV1ToV2(db);
    const r2 = migrateV1ToV2(db);

    expect(hashSecretRows(db)).toBe(secretHashBefore);
    // 1 rule from us doc("rules") + 1 rule from il legacy `rule` = 2 (frozen deleted rule NOT resurrected!).
    expect(r1.rules).toBe(2);
    const usRules = db
      .query<{ rule_json: string }, []>("select rule_json from v2_rule where entity = 'us'")
      .all()
      .map((r) => r.rule_json);
    expect(usRules.join(" ")).not.toContain("expense:resurrected");

    // Rule-classified row (t5 -> expense:software) and override row (t1 -> expense:saas) preserved.
    const t5Cat = db
      .query<{ account_id: string }, []>("select account_id from posting where entry_id = 'v1-txn:us:t5' and account_id != 'Mercury Checking'")
      .get()!.account_id;
    expect(t5Cat).toBe("expense:software");

    const ilT4Cat = db
      .query<{ account_id: string }, []>("select account_id from posting where entry_id = 'v1-txn:il:t4' and account_id != 'One Zero'")
      .get()!.account_id;
    expect(ilT4Cat).toBe("expense:hosting");

    // Mirrored cross-entity transfer deduplicated to 1 match_link using ULIDs (not raw 't3'/'t4').
    expect(r1.matchLinks).toBe(1);
    const ml = db
      .query<{ left_entity: string; left_ref: string; right_entity: string; right_ref: string }, []>(
        "select left_entity, left_ref, right_entity, right_ref from match_link",
      )
      .get()!;
    expect(ml.left_entity).toBe("us");
    expect(ml.right_entity).toBe("il");
    expect(ml.left_ref).not.toBe("t3");
    expect(ml.right_ref).not.toBe("t4");

    // Tags definitions migrated & ghost tag filtered out.
    expect(r1.tags).toBe(2);
    expect(r1.postingTags).toBe(3); // software on t1, deductible on t2~0, software on t2~1.

    // COA metadata preserved on v2_account.
    const saasAcct = db
      .query<{ code: string | null; tax_rule: string | null }, []>("select code, tax_rule from v2_account where entity = 'us' and id = 'expense:saas'")
      .get()!;
    expect(saasAcct).toEqual({ code: "6010", tax_rule: "us.software" });

    // Non-tautological full-ledger oracle verifies ALL accounts (bank + P&L + equity).
    const oracle = verifyV1VsV2Oracle(db);
    expect(oracle.ok).toBe(true);
    expect(oracle.accountDiffs).toEqual([]);
    expect(r1.skippedManualJournals).toHaveLength(1);
    expect(r1.skippedManualJournals[0]?.id).toBe("j-bad");

    // Idempotency.
    expect(r2).toEqual(r1);
  });
});

describe("Real Backup Golden Oracle (via OPENBOOKS_TEST_BACKUP_DB)", () => {
  const testFn = BACKUP_PATH && existsSync(BACKUP_PATH) ? test : test.skip;

  testFn("migrates real backup copy twice with full P&L+bank oracle = 0 diffs and preserves v1 categorizations", () => {
    const dir = mkdtempSync(join(tmpdir(), "openbooks-v2-oracle-"));
    tmps.push(dir);
    const dbPath = join(dir, "books.db");
    cpSync(BACKUP_PATH, dbPath);

    const db = new Database(dbPath);
    const secretHashBefore = hashSecretRows(db);
    const v1TxnCount = db.query<{ n: number }, []>("select count(*) as n from txn").get()!.n;
    const expectedRules = db
      .query<{ id: string }, []>("select id from entity")
      .all()
      .reduce((acc, e) => {
        const hasDoc = db.query<{ n: number }, [string]>("select count(*) as n from doc where entity = ? and name = 'rules'").get(e.id)!.n > 0;
        if (hasDoc) {
          const val = db.query<{ value: string }, [string]>("select value from doc where entity = ? and name = 'rules'").get(e.id)!.value;
          return acc + (JSON.parse(val) as unknown[]).length;
        }
        return acc + db.query<{ n: number }, [string]>("select count(*) as n from rule where entity = ?").get(e.id)!.n;
      }, 0);

    const r1 = migrateV1ToV2(db);
    const r2 = migrateV1ToV2(db);
    const oracle = verifyV1VsV2Oracle(db);

    expect(hashSecretRows(db)).toBe(secretHashBefore);
    expect(r1.sourceRecords).toBe(v1TxnCount);
    expect(r1.aliases).toBe(v1TxnCount);
    expect(r1.rules).toBe(expectedRules);
    expect(r1.perAccountDiffs).toEqual([]);
    expect(r2).toEqual(r1);

    expect(oracle.ok).toBe(true);
    expect(oracle.accountDiffs).toEqual([]);
    expect(oracle.unbalancedEntries).toEqual([]);
    expect(oracle.underPostedEntries).toEqual([]);
    expect(oracle.v1TxnCount).toBe(v1TxnCount);
    expect(oracle.v2SourceRecordCount).toBe(v1TxnCount);
    expect(oracle.v2AliasCount).toBe(v1TxnCount);
    expect(oracle.v2RuleCount).toBe(expectedRules);

    // Non-ask categorizations from v1 rules/auto-payoffs/auto-pairs MUST be preserved!
    const totalCategorized = oracle.categorizationStats.reduce((s, x) => s + x.categorized, 0);
    expect(totalCategorized).toBeGreaterThan(0);

    console.info("REAL BACKUP ORACLE:", JSON.stringify({ r1, oracle }));
    db.close();
  });
});
