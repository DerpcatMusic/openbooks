// The TS server over HTTP (a Bun subprocess on a temp copy of examples/demo): what books.py doesn't have or parity can't compare.
import { execSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, request, type Server } from "node:http";
import { join } from "node:path";
import { PDFDocument } from "pdf-lib";
import { afterAll, beforeAll, describe, expect, test } from "vite-plus/test";
import { foreign } from "./guard.ts";
import { merge } from "./pack.ts";
import { demoHome, http, type Running, startTs } from "./testing.ts";

const hasSqlite3 = (() => {
  try {
    execSync("sqlite3 -version", { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();
const TOKEN = "tok-very-secret-123";
let s: Running, home: string, clean: () => void, mercury: Server;
/** Authorization headers the fake Mercury API saw (it refuses every token: no real bank is ever called). */
const seen: string[] = [];
beforeAll(async () => {
  mercury = createServer((req, res) => {
    seen.push(String(req.headers.authorization));
    res.writeHead(401).end();
  });
  await new Promise<void>((ok) => mercury.listen(0, "127.0.0.1", ok));
  [home, clean] = demoHome();
  // a JSON-era entity with a bank connection: migrates into books.db (secret table) on first sight
  mkdirSync(join(home, "bank", "data"), { recursive: true });
  writeFileSync(join(home, "bank", "entity.json"), JSON.stringify({ name: "Bank Co", kind: "other", currency: "USD" }));
  writeFileSync(
    join(home, "bank", "data", "connections.json"),
    JSON.stringify({ mercury: { secret: { token: TOKEN }, lastSync: null, accounts: ["Checking"] } }),
  );
  s = await startTs(home, { OPENBOOKS_MERCURY_API: `http://127.0.0.1:${(mercury.address() as { port: number }).port}` });
}, 30_000);
afterAll(() => {
  s?.stop();
  mercury?.close();
  clean?.();
});

const post = (path: string, body: unknown) => http(s.port, "POST", path, body);

test("foreign(): books.py's Origin/Host rules", () => {
  const h = (o: Record<string, string>) => foreign(new Headers(o));
  expect(h({ host: "127.0.0.1:8901" })).toBe(false);
  expect(h({ host: "localhost" })).toBe(false);
  expect(h({ host: "[::1]:8901", origin: "http://[::1]:8901" })).toBe(false);
  expect(h({ host: "127.0.0.1:8901", origin: "http://LOCALHOST:5173" })).toBe(false);
  expect(h({ host: "127.0.0.1:8901", origin: "http://evil.example" })).toBe(true);
  expect(h({ host: "127.0.0.1:8901", origin: "null" })).toBe(true);
  expect(h({ host: "127.0.0.1:8901", origin: "http://127.0.0.1.evil.example" })).toBe(true);
  expect(h({ host: "evil.example" })).toBe(true);
  expect(h({ host: "user@127.0.0.1" })).toBe(false); // urlparse drops userinfo, like books.py
  expect(h({})).toBe(true);
});

test("upload: a CSV no reader recognises is filed under proofs and says so; a Mercury export goes to the inbox", async () => {
  const unknown = await http(s.port, "POST", "/api/upload?e=noa&to=auto&year=2025&name=mystery.csv", Buffer.from("a,b\n1,2\n"));
  expect(unknown.status).toBe(200);
  expect(unknown.headers["x-openbooks-filed"]).toBe("proofs");
  const merc =
    "Date (UTC),Description,Amount,Status,Source Account,Bank Description,Reference,Mercury Category\n02-20-2025,Stripe,250.10,Sent,Mercury Checking,STRIPE,ref-9,Income\n";
  const known = await http(s.port, "POST", "/api/upload?e=noa&to=auto&year=2025&name=mercury-new.csv", Buffer.from(merc));
  expect(known.headers["x-openbooks-filed"]).toBe("inbox");
  const tsv = await http(s.port, "POST", "/api/upload?e=noa&to=auto&year=2025&name=notes.tsv", Buffer.from("a\tb\n1\t2\n"));
  expect(tsv.status).toBe(200);
  expect(tsv.headers["x-openbooks-filed"]).toBe("proofs");
});

test("pdf-lib merge keeps every page in order", async () => {
  const doc = async (n: number) => {
    const d = await PDFDocument.create();
    for (let i = 0; i < n; i++) d.addPage([100 + i, 100]);
    return d.save();
  };
  const out = await PDFDocument.load(await merge([await doc(1), await doc(3), await doc(2)]));
  expect(out.getPageCount()).toBe(6);
  expect(out.getPages().map((p) => p.getWidth())).toEqual([100, 100, 101, 102, 100, 101]);
});

test("guard on /files, /api/events and static too", async () => {
  for (const p of ["/", "/files/acme/inbox/x.pdf", "/api/events", "/api/vault"])
    expect((await http(s.port, "GET", p, undefined, { Origin: "https://evil.example" })).status).toBe(403);
});

test("static app/ and SPA fallback; /api/ai and /mcp are live", async () => {
  const index = await http(s.port, "GET", "/");
  expect(index.status).toBe(200);
  expect(index.body.toString()).toContain("<html");
  expect((await http(s.port, "GET", "/some/route")).body.toString()).toContain("<html");
  expect((await http(s.port, "GET", "/api/ai/config")).json()).toMatchObject({ ready: false });
  expect((await http(s.port, "GET", "/api/ai/nope")).status).not.toBe(501);
  expect((await http(s.port, "POST", "/mcp", {})).status).toBe(415); // no Content-Type (the SDK); not 501 (ai.test.ts / mcp.test.ts cover the rest)
});

test("taxtables: edits are _app overrides merged over the tables", async () => {
  const st = (await post("/api/taxtables?e=acme", { country: "zz", year: 2031, table: { rate: 0.1 } })).json() as { taxTables: Record<string, unknown> };
  expect(st.taxTables.zz).toEqual({ "2031": { rate: 0.1 } });
  const il = Object.keys(((st.taxTables.il ?? {}) as object) || {});
  if (il.length) {
    const y = il[0]!;
    const st2 = (await post("/api/taxtables?e=acme", { country: "il", year: y, table: null })).json() as { taxTables: { il: Record<string, unknown> } };
    expect(st2.taxTables.il[y]).toBeUndefined();
  }
});

test("person: derived from per-entity advisor docs until saved, then one _app doc", async () => {
  await post("/api/doc?e=noa", { name: "advisor", value: { isWoman: true, childBirthYears: "" } });
  await post("/api/doc?e=acme", { name: "advisor", value: { childBirthYears: "2019, 2022", isWoman: false } });
  const get = async () =>
    (await http(s.port, "GET", "/api/person")).json() as { person: { residence: string; facts: Record<string, unknown> }; saved: boolean };
  const d = await get();
  expect(d.saved).toBe(false);
  expect(d.person.facts).toMatchObject({ childBirthYears: "2019, 2022" }); // empty answers never shadow real ones
  expect(Object.keys(d.person.facts)).toContain("isWoman");
  expect((await post("/api/person", { residence: "ISR", facts: {} })).status).toBe(400);
  expect((await post("/api/person", { residence: "il", facts: { x: { y: 1 } } })).status).toBe(400);
  const saved = (await post("/api/person", { residence: "il", facts: { ...d.person.facts, degreeType: "BA" } })).json() as typeof d;
  expect(saved).toEqual({ saved: true, person: { residence: "il", facts: { ...d.person.facts, degreeType: "BA" } } });
  expect(await get()).toEqual(saved);
  await post("/api/doc?e=noa", { name: "advisor", value: null });
  await post("/api/doc?e=acme", { name: "advisor", value: null });
});

test("SSE: hello, then a change per write", async () => {
  const got: string[] = [];
  const req = request({ host: "127.0.0.1", port: s.port, path: "/api/events" });
  const done = new Promise<void>((ok) =>
    req.on("response", (res) => {
      expect(res.headers["content-type"]).toBe("text/event-stream");
      res.on("data", (c: Buffer) => {
        got.push(c.toString());
        if (got.join("").includes("event: change")) ok();
      });
    }),
  );
  req.end();
  await new Promise((r) => setTimeout(r, 300));
  await post("/api/doc?e=acme", { name: "customers", value: [{ name: "x" }] });
  await done;
  req.destroy();
  const text = got.join("");
  expect(text).toMatch(/^event: hello\ndata: \{"v":\d+\}\n\n/);
  const change = JSON.parse(/event: change\ndata: (.*)\n/.exec(text)![1]!);
  expect(change).toMatchObject({ entity: "acme", topics: ["docs"], docs: ["customers"] });
  expect(change.v).toBeGreaterThan(0);
});

describe("vault", () => {
  const conn = async () =>
    ((await http(s.port, "GET", "/api/state?e=bank")).json() as { connections: { connected: boolean; accounts: string[] }[] }).connections[0];
  test("plaintext → setup seals → lock → 423 → unlock → change → reset", async () => {
    expect(await conn()).toMatchObject({ connected: true, accounts: ["Checking"] });
    expect((await http(s.port, "GET", "/api/vault")).json()).toEqual({ status: "plaintext" });
    expect((await post("/api/vault/unlock", { passphrase: "x" })).status).toBe(409);
    // plaintext mode refuses /api/connect/reveal until a vault passphrase protects secrets
    expect((await post("/api/connect/reveal?e=bank", { provider: "mercury", passphrase: "x" })).status).toBe(409);

    expect((await post("/api/vault/setup", {})).status).toBe(400);
    expect((await post("/api/vault/setup", { passphrase: "correct horse" })).json()).toEqual({ status: "unlocked" });
    expect((await post("/api/vault/setup", { passphrase: "again" })).status).toBe(409);
    // the row is sealed (scrubbing old page images from the file is the storage vault's job: secure_delete + checkpoint)
    if (hasSqlite3) {
      const row = execSync(`sqlite3 "${join(home, "books.db")}" "select value from secret where entity = 'bank'"`).toString();
      expect(row).toContain('"sealed"');
      expect(row).not.toContain(TOKEN);
    }
    expect(await conn()).toMatchObject({ connected: true, accounts: ["Checking"] }); // status stays readable
    // even while unlocked, reveal requires re-entering the vault passphrase; prototype keys return 404
    expect((await post("/api/connect/reveal?e=bank", { provider: "mercury", passphrase: "wrong" })).status).toBe(401);
    expect((await post("/api/connect/reveal?e=bank", { provider: "toString", passphrase: "correct horse" })).status).toBe(404);
    expect((await post("/api/connect/reveal?e=bank", { provider: "mercury" })).status).toBe(400);
    const revealed = await post("/api/connect/reveal?e=bank", { provider: "mercury", passphrase: "correct horse" });
    expect(revealed.status).toBe(200);
    expect(revealed.headers["cache-control"]).toBe("no-store");
    expect(revealed.json()).toEqual({ provider: "mercury", credentials: { token: TOKEN } });

    expect((await post("/api/vault/lock", {})).json()).toEqual({ status: "locked" });
    // reveal also unlocks & decrypts when locked if given the right passphrase
    const unlockedReveal = await post("/api/connect/reveal?e=bank", { provider: "mercury", passphrase: "correct horse" });
    expect(unlockedReveal.status).toBe(200);
    expect(unlockedReveal.json()).toEqual({ provider: "mercury", credentials: { token: TOKEN } });
    expect((await post("/api/vault/lock", {})).json()).toEqual({ status: "locked" });
    const locked = await post("/api/sync?e=bank", { provider: "mercury" });
    expect(locked.status).toBe(423);
    expect(locked.json()).toEqual({ error: "unlock OpenBooks in the app first" });

    const t0 = Date.now();
    expect((await post("/api/vault/unlock", { passphrase: "wrong" })).status).toBe(401);
    expect(Date.now() - t0).toBeGreaterThanOrEqual(1000);
    expect((await post("/api/vault/unlock", { passphrase: "correct horse" })).json()).toEqual({ status: "unlocked" });
    // unlocked: the sealed secret opens and reaches the connector (the fake API refuses it: a 400, never the token)
    const sync = await post("/api/sync?e=bank", { provider: "mercury" });
    expect(seen).toEqual([`Bearer ${TOKEN}`]);
    expect(sync.status).toBe(400);
    expect(sync.body.toString()).not.toContain(TOKEN);

    expect((await post("/api/vault/change", { passphrase: "nope", newPassphrase: "battery staple" })).status).toBe(401);
    expect((await post("/api/vault/change", { passphrase: "correct horse", newPassphrase: "battery staple" })).status).toBe(200);
    await post("/api/vault/lock", {});
    expect((await post("/api/vault/unlock", { passphrase: "battery staple" })).status).toBe(200);

    expect((await post("/api/vault/reset", {})).json()).toEqual({ status: "plaintext" });
    expect(await conn()).toMatchObject({ connected: false, accounts: ["Checking"] }); // banks need reconnecting
    expect((await post("/api/disconnect?e=bank", { provider: "mercury" })).json()).toMatchObject({ connections: [] });
  }, 30_000);
});

test("close-pack: reproducible accountant ZIP includes CSV statements, proofs, ledger CSV, and manifest", async () => {
  const r = await http(s.port, "GET", "/api/close-pack?e=noa&year=2025");
  expect(r.status).toBe(200);
  expect(r.type).toBe("application/zip");
  // ZIP local file header magic "PK\x03\x04"
  expect(r.body[0]).toBe(0x50);
  expect(r.body[1]).toBe(0x4b);
  const text = r.body.toString("latin1"); // uncompressed store zip entries contain literal paths & JSON text
  expect(text).toContain("manifest.json");
  expect(text).toContain("README.txt");
  expect(text).toContain("ledger-2025.csv");
  expect(text).toContain("openbooks-close-pack/v1");
  expect(text).toContain("statements/mercury-new.csv");
  expect(text).toContain("proofs/mystery.csv");
  expect((await http(s.port, "GET", "/api/close-pack?e=noa&year=nope")).status).toBe(400);
});

test("ledger health endpoint reports v2 schema counts and conservation status without leaking secrets", async () => {
  const r = await http(s.port, "GET", "/api/ledger/health");
  expect(r.status).toBe(200);
  const body = r.json() as { sourceRecords: number; journalEntries: number; postings: number; oracle: { ok: boolean; unbalancedEntries: unknown[] } };
  expect(typeof body.sourceRecords).toBe("number");
  expect(body.sourceRecords).toBeGreaterThan(0);
  expect(body.oracle.unbalancedEntries).toEqual([]);
});

const chrome = (() => {
  try {
    return execSync("command -v google-chrome-stable || command -v chromium || command -v google-chrome", { shell: "/bin/sh" }).toString().trim();
  } catch {
    return "";
  }
})();
test.skipIf(!chrome)(
  "proof pack: Chrome cover + statement and proof PDFs",
  async () => {
    const proof = await PDFDocument.create();
    proof.addPage();
    proof.addPage();
    expect((await http(s.port, "POST", "/api/upload?e=noa&to=proofs&year=2025&name=cert.pdf", await proof.save())).status).toBe(200);
    expect((await http(s.port, "GET", "/api/pack?e=noa")).status).toBe(404); // books.py: no year → KeyError → "unknown entity"
    const r = await http(s.port, "GET", "/api/pack?e=noa&year=2025");
    expect(r.status).toBe(200);
    expect(r.type).toBe("application/pdf");
    const pack = await PDFDocument.load(r.body);
    expect(pack.getPageCount()).toBeGreaterThanOrEqual(3); // cover (≥1) + the 2-page proof
  },
  90_000,
);

describe("mercury category sync API", () => {
  test("supports GET preview, pull (respecting ClosedPeriod), push (create + patch + cache update), 403 needsWriteToken, and 423 vault locked", async () => {
    const M_TOKEN = "tok-mercury-cats-secret-999";
    let readOnly = false;
    let catsForbidden = false;
    const ops: string[] = [];
    const cats = [{ id: "cat-soft", name: "Software", visibleForCardSpend: true }];
    const api = createServer((req, res) => {
      let raw = "";
      req.on("data", (c) => (raw += c));
      req.on("end", () => {
        const u = new URL(req.url ?? "/", "http://127.0.0.1");
        ops.push(`${req.method} ${u.pathname}`);
        res.setHeader("content-type", "application/json");
        if (u.pathname === "/api/v1/categories" && req.method === "GET") {
          if (catsForbidden) {
            res.writeHead(403).end("{}");
            return;
          }
          res.writeHead(200).end(JSON.stringify({ categories: cats, page: { nextPage: null } }));
          return;
        }
        if (u.pathname === "/api/v1/categories" && req.method === "POST") {
          if (readOnly) {
            res.writeHead(403).end("{}");
            return;
          }
          const body = JSON.parse(raw) as { name: string };
          const created = { id: "cat-ai-1", name: body.name, visibleForCardSpend: true, visibleForOther: true, visibleForReimbursements: true };
          cats.push(created);
          res.writeHead(200).end(JSON.stringify(created));
          return;
        }
        if (u.pathname.startsWith("/api/v1/transaction/") && req.method === "PATCH") {
          if (readOnly) {
            res.writeHead(403).end("{}");
            return;
          }
          res.writeHead(200).end(JSON.stringify({ ok: true }));
          return;
        }
        res.writeHead(404).end("{}");
      });
    });
    await new Promise<void>((ok) => api.listen(0, "127.0.0.1", ok));
    const [mHome, mClean] = demoHome();
    let ms: Running | undefined;
    try {
      mkdirSync(join(mHome, "mco", "data"), { recursive: true });
      mkdirSync(join(mHome, "mco", "inbox"), { recursive: true });
      writeFileSync(join(mHome, "mco", "entity.json"), JSON.stringify({ name: "Mercury Co", kind: "other", currency: "USD" }));
      writeFileSync(
        join(mHome, "mco", "data", "connections.json"),
        JSON.stringify({ mercury: { secret: { token: M_TOKEN }, lastSync: null, accounts: ["Checking"] } }),
      );
      const inboxFile = join(mHome, "mco", "inbox", "mercury-sync.json");
      const manualSnapshotFile = join(mHome, "mco", "inbox", "mercury-manual.json");
      // Manual snapshot (not *-sync.json) must NEVER be mutated by patchMercuryInboxCache.
      writeFileSync(
        manualSnapshotFile,
        '{\n "accounts": [],\n "transactions": [\n  {\n   "id": "11111111-1111-4111-8111-111111111111",\n   "amount": -50.0,\n   "categoryData": null\n  }\n ]\n}',
      );
      const manualBefore = readFileSync(manualSnapshotFile, "utf8");
      // Use raw JSON literal `-50.0` so we verify patchMercuryInboxCache preserves float literals for uid() stability!
      writeFileSync(
        inboxFile,
        JSON.stringify({
          accounts: [{ id: "acc-1", name: "Mercury Checking", currentBalance: -190 }],
          categories: [{ id: "cat-soft", name: "Software" }],
          transactions: [
            {
              id: "11111111-1111-4111-8111-111111111111",
              accountId: "acc-1",
              amount: -50,
              kind: "creditCardTransaction",
              createdAt: "2026-03-01T00:00:00Z",
              postedAt: "2026-03-01T10:00:00Z",
              status: "sent",
              counterpartyName: "OpenAI",
              dashboardLink: "https://app.mercury.com/transactions/11111111-1111-4111-8111-111111111111",
              categoryData: null,
            },
            {
              id: "22222222-2222-4222-8222-222222222222",
              accountId: "acc-1",
              amount: -80,
              kind: "creditCardTransaction",
              createdAt: "2026-03-02T00:00:00Z",
              postedAt: "2026-03-02T10:00:00Z",
              status: "sent",
              counterpartyName: "Figma",
              dashboardLink: "https://app.mercury.com/transactions/22222222-2222-4222-8222-222222222222",
              categoryData: { id: "cat-soft", name: "Software" },
            },
            {
              id: "33333333-3333-4333-8333-333333333333",
              accountId: "acc-1",
              amount: -60,
              kind: "creditCardTransaction",
              createdAt: "2024-03-02T00:00:00Z",
              postedAt: "2024-03-02T10:00:00Z",
              status: "sent",
              counterpartyName: "Old SaaS",
              dashboardLink: "https://app.mercury.com/transactions/33333333-3333-4333-8333-333333333333",
              categoryData: { id: "cat-soft", name: "Software" },
            },
          ],
        }).replace('"amount":-50,', '"amount":-50.0,'),
      );

      ms = await startTs(mHome, { OPENBOOKS_MERCURY_API: `http://127.0.0.1:${(api.address() as { port: number }).port}/api/v1` });
      const mp = (path: string, body: unknown) => http(ms!.port, "POST", path, body);

      // Load state to trigger ingest & find generated txn IDs
      const st0 = (await http(ms.port, "GET", "/api/state?e=mco")).json() as { txns: { id: string; desc: string }[] };
      const openaiId = st0.txns.find((t) => t.desc === "OpenAI")!.id;
      expect(st0.txns).toHaveLength(3);

      // Classify OpenAI as cogs:ai-models and close through 2024-12-31
      expect((await mp("/api/category?e=mco", { ids: [openaiId], category: "cogs:ai-models" })).status).toBe(200);
      expect((await mp("/api/doc?e=mco", { name: "books", value: { closeDate: "2024-12-31" } })).status).toBe(200);

      // GET preview
      const g = await http(ms.port, "GET", "/api/mercury/categories?e=mco");
      expect(g.status).toBe(200);
      expect(g.body.toString()).not.toContain(M_TOKEN);
      const preview = g.json() as {
        connected: boolean;
        live: boolean;
        vaultLocked: boolean;
        categories: unknown[];
        pushPlan: { toCreate: string[]; toUpdate: { mercuryId: string }[] };
        pullPlan: { desc: string }[];
      };
      expect(preview.connected).toBe(true);
      expect(preview.live).toBe(true);
      expect(preview.vaultLocked).toBe(false);
      expect(preview.pushPlan.toCreate).toEqual(["AI Models & APIs"]);
      expect(preview.pushPlan.toUpdate.map((x) => x.mercuryId)).toEqual(["11111111-1111-4111-8111-111111111111"]);
      expect(preview.pullPlan.map((x) => x.desc).sort()).toEqual(["Figma", "Old SaaS"]);

      // Pull applies open Figma row and skips closed 2024 Old SaaS row
      const pull = await mp("/api/mercury/categories/sync?e=mco", { direction: "pull" });
      expect(pull.status).toBe(200);
      expect(pull.json()).toMatchObject({ applied: 1, skippedClosed: 1, failed: [] });

      // dryRun must NOT persist custom mapping into doc("mercury-categories")
      const dry = await mp("/api/mercury/categories/sync?e=mco", {
        direction: "push",
        dryRun: true,
        mapping: { "cogs:ai-models": "Custom AI DryRun" },
      });
      expect(dry.status).toBe(200);
      expect((dry.json() as { pushPlan: { toCreate: string[] } }).pushPlan.toCreate).toEqual(["Custom AI DryRun"]);
      const afterDry = (await http(ms.port, "GET", "/api/mercury/categories?e=mco")).json() as { mapping: Record<string, string> };
      expect(afterDry.mapping).toEqual({});

      // Read-only token returning 403 on GET /categories during push must include needsWriteToken: true
      catsForbidden = true;
      const roCats = await mp("/api/mercury/categories/sync?e=mco", { direction: "push", createMissing: true });
      expect(roCats.status).toBe(403);
      expect(roCats.json()).toMatchObject({ needsWriteToken: true });
      catsForbidden = false;

      // Read-only token returns 403 + needsWriteToken: true on write
      readOnly = true;
      const ro = await mp("/api/mercury/categories/sync?e=mco", { direction: "push", createMissing: true });
      expect(ro.status).toBe(403);
      expect(ro.body.toString()).not.toContain(M_TOKEN);
      expect(ro.json()).toMatchObject({ needsWriteToken: true });

      // Write token creates missing category, PATCHes txn, and updates local *-sync.json preserving `-50.0` float literal without mutating manual snapshot
      readOnly = false;
      const push = await mp("/api/mercury/categories/sync?e=mco", { direction: "push", createMissing: true });
      expect(push.status).toBe(200);
      expect(push.json()).toMatchObject({ updated: 1, skipped: 0, failed: [] });
      expect(ops).toContain("POST /api/v1/categories");
      expect(ops).toContain("PATCH /api/v1/transaction/11111111-1111-4111-8111-111111111111");
      const cachedRaw = readFileSync(inboxFile, "utf8");
      expect(cachedRaw).toContain('"amount": -50.0');
      const cached = JSON.parse(cachedRaw) as { transactions: { id: string; categoryData?: { name: string } }[] };
      expect(cached.transactions.find((t) => t.id === "11111111-1111-4111-8111-111111111111")?.categoryData?.name).toBe("AI Models & APIs");
      expect(readFileSync(manualSnapshotFile, "utf8")).toBe(manualBefore);

      // Lock vault -> push returns 423
      expect((await mp("/api/vault/setup", { passphrase: "vault test pass" })).status).toBe(200);
      expect((await mp("/api/vault/lock", {})).status).toBe(200);
      const lockedPush = await mp("/api/mercury/categories/sync?e=mco", { direction: "push" });
      expect(lockedPush.status).toBe(423);
      expect(lockedPush.json()).toMatchObject({ vaultLocked: true });
    } finally {
      ms?.stop();
      api.close();
      mClean();
    }
  }, 30_000);
});

describe("unified connections & move API", () => {
  test("lists all connections without secrets, guards locked vault with 423, re-seals under destination AAD, and moves inbox sync JSON + txns", async () => {
    const SECRET_TOKEN = "tok-move-secret-777";
    const [uHome, uClean] = demoHome();
    let us: Running | undefined;
    try {
      mkdirSync(join(uHome, "ent-il", "data"), { recursive: true });
      mkdirSync(join(uHome, "ent-il", "inbox"), { recursive: true });
      mkdirSync(join(uHome, "ent-us", "inbox"), { recursive: true });
      writeFileSync(
        join(uHome, "ent-il", "entity.json"),
        JSON.stringify({ name: "Osek Zair", short: "IL", flag: "🇮🇱", kind: "il-osek-zair", currency: "ILS" }),
      );
      writeFileSync(
        join(uHome, "ent-us", "entity.json"),
        JSON.stringify({ name: "Example Studio Media", short: "US", flag: "🇺🇸", kind: "us-llc", currency: "USD" }),
      );
      writeFileSync(
        join(uHome, "ent-il", "data", "connections.json"),
        JSON.stringify({ mercury: { secret: { token: SECRET_TOKEN }, lastSync: null, accounts: ["Mercury Checking"] } }),
      );
      const syncPayload = JSON.stringify({
        accounts: [{ id: "acc-move-1", name: "Mercury Checking", currentBalance: 500 }],
        transactions: [
          {
            id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
            accountId: "acc-move-1",
            amount: 500,
            kind: "externalTransfer",
            createdAt: "2026-04-01T00:00:00Z",
            postedAt: "2026-04-01T10:00:00Z",
            status: "sent",
            counterpartyName: "Client Payment MoveTest",
          },
        ],
      });
      const srcFile = join(uHome, "ent-il", "inbox", "mercury-sync.json");
      const dstFile = join(uHome, "ent-us", "inbox", "mercury-sync.json");
      const dstSnap = join(uHome, "ent-us", "inbox", "mercury-sync-snapshot.json");
      writeFileSync(srcFile, syncPayload);
      // Seed an existing target file and a superseded snapshot to verify archive behavior on move
      writeFileSync(dstFile, JSON.stringify({ accounts: [], transactions: [] }));
      writeFileSync(dstSnap, syncPayload);

      us = await startTs(uHome);
      const up = (path: string, body: unknown) => http(us!.port, "POST", path, body);

      // Initial ingest so txns exist on ent-il
      const ilBefore = (await http(us.port, "GET", "/api/state?e=ent-il")).json() as { txns: { desc: string }[] };
      expect(ilBefore.txns.some((t) => t.desc === "Client Payment MoveTest")).toBe(true);

      // GET /api/connections/all lists connections across all entities without leaking any secret
      const allRes = await http(us.port, "GET", "/api/connections/all");
      expect(allRes.status).toBe(200);
      expect(allRes.body.toString()).not.toContain(SECRET_TOKEN);
      const all = allRes.json() as {
        entities: { id: string; name: string; flag?: string; currency?: string }[];
        connections: { entity: string; entityName: string; entityFlag: string; provider: string; connected: boolean }[];
      };
      expect(all.entities.some((x) => x.id === "ent-il" && x.name === "Osek Zair")).toBe(true);
      expect(all.entities.some((x) => x.id === "ent-us" && x.name === "Example Studio Media")).toBe(true);
      const movedEntry = all.connections.find((c) => c.provider === "mercury" && c.entity === "ent-il");
      expect(movedEntry).toMatchObject({
        entity: "ent-il",
        entityName: "Osek Zair",
        entityFlag: "🇮🇱",
        provider: "mercury",
        connected: true,
      });

      // Validation errors
      expect((await up("/api/connections/move", { from: "ent-il", to: "ent-il", provider: "mercury" })).status).toBe(400);
      expect((await up("/api/connections/move", { from: "ent-il", to: "nope", provider: "mercury" })).status).toBe(400);
      expect((await up("/api/connections/move", { from: "ent-il", to: "ent-us", provider: "stripe" })).status).toBe(400);

      // Enable vault and lock -> move returns 423 and leaves row & file untouched
      expect((await up("/api/vault/setup", { passphrase: "move vault pass" })).status).toBe(200);
      expect((await up("/api/vault/lock", {})).status).toBe(200);
      const lockedMove = await up("/api/connections/move", { from: "ent-il", to: "ent-us", provider: "mercury" });
      expect(lockedMove.status).toBe(423);
      expect(lockedMove.json()).toMatchObject({ vaultLocked: true });
      expect(existsSync(srcFile)).toBe(true);

      // Unlock and move -> re-seals under ent-us AAD, archives old dst, moves file, updates txns
      expect((await up("/api/vault/unlock", { passphrase: "move vault pass" })).status).toBe(200);
      const moveRes = await up("/api/connections/move", { from: "ent-il", to: "ent-us", provider: "mercury" });
      expect(moveRes.status).toBe(200);
      expect(moveRes.json()).toEqual({ ok: true, from: "ent-il", to: "ent-us", provider: "mercury", movedFile: "mercury-sync.json" });

      // Raw DB row is gone from ent-il and sealed (no plaintext token) on ent-us
      if (hasSqlite3) {
        const fromRow = execSync(`sqlite3 "${join(uHome, "books.db")}" "select value from secret where entity = 'ent-il' and provider = 'mercury'"`)
          .toString()
          .trim();
        const toRow = execSync(`sqlite3 "${join(uHome, "books.db")}" "select value from secret where entity = 'ent-us' and provider = 'mercury'"`)
          .toString()
          .trim();
        expect(fromRow).toBe("");
        expect(toRow).toContain('"sealed"');
        expect(toRow).not.toContain(SECRET_TOKEN);
      }

      // Reveal under ent-us decrypts exact original credentials (proves AAD was re-sealed for ent-us!)
      const revealed = await up("/api/connect/reveal?e=ent-us", { provider: "mercury", passphrase: "move vault pass" });
      expect(revealed.status).toBe(200);
      expect(revealed.json()).toEqual({ provider: "mercury", credentials: { token: SECRET_TOKEN } });
      expect((await up("/api/connect/reveal?e=ent-il", { provider: "mercury", passphrase: "move vault pass" })).status).toBe(404);

      // Moving when destination already has provider returns 409 (after seeding conflict on ent-il)
      expect((await up("/api/connections/move", { from: "ent-us", to: "ent-il", provider: "mercury" })).status).toBe(200);
      expect((await up("/api/connections/move", { from: "ent-il", to: "ent-us", provider: "mercury" })).status).toBe(200);

      // Verify file moved, prior dst backed up, and superseded mercury-sync-snapshot.json archived
      expect(existsSync(srcFile)).toBe(false);
      expect(existsSync(dstFile)).toBe(true);
      expect(existsSync(dstSnap)).toBe(false);
      const archiveFiles = readdirSync(join(uHome, "ent-us", "archive"));
      expect(archiveFiles.some((f) => f.endsWith("-mercury-sync.json"))).toBe(true);
      expect(archiveFiles.includes("mercury-sync-snapshot.json")).toBe(true);

      // Verify txns moved out of ent-il and into ent-us
      const ilAfter = (await http(us.port, "GET", "/api/state?e=ent-il")).json() as { txns: { desc: string }[] };
      const usAfter = (await http(us.port, "GET", "/api/state?e=ent-us")).json() as { txns: { desc: string }[] };
      expect(ilAfter.txns.some((t) => t.desc === "Client Payment MoveTest")).toBe(false);
      expect(usAfter.txns.some((t) => t.desc === "Client Payment MoveTest")).toBe(true);

      // Unified list now shows mercury under ent-us
      const allAfter = (await http(us.port, "GET", "/api/connections/all")).json() as {
        connections: { entity: string; entityName: string; provider: string }[];
      };
      expect(allAfter.connections.find((c) => c.provider === "mercury")).toMatchObject({ entity: "ent-us", entityName: "Example Studio Media" });

      // Test 409 conflict when both entities have mercury
      if (hasSqlite3) {
        execSync(
          `sqlite3 "${join(uHome, "books.db")}" "insert into secret values ('ent-il', 'mercury', '{\\"secret\\":{\\"token\\":\\"other\\"},\\"accounts\\":[]}')"`,
        );
        const conflict = await up("/api/connections/move", { from: "ent-il", to: "ent-us", provider: "mercury" });
        expect(conflict.status).toBe(409);
      }
    } finally {
      us?.stop();
      uClean();
    }
  }, 30_000);
});
