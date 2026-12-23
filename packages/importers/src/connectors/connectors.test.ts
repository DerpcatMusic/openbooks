// Port of test_connectors.py's connector cases (the reader/CSV cases belong to the readers' tests), plus Mercury API,
// One Zero OTP and bridge coverage. No real credentials or network: fetch and the scraper are faked.
import fs from "node:fs";
import { createServer, type Server } from "node:http";
import os from "node:os";
import path from "node:path";
import { Effect, Layer } from "effect";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { read } from "../read.ts";
import {
  ConnectionStore,
  ConnectionVault,
  Scraper,
  classifyNeedsYou,
  connect,
  disconnect,
  handle,
  mercurySync,
  onezeroSync,
  scrape,
  scraperSync,
  status,
  sync,
} from "./index.ts";
import type { Conn, ScrapeCmd, ScrapeResult } from "./index.ts";
import { friendlyError, isRetryableWafError, isWafOrCaptchaError, run } from "./scrape.ts";

let dir: string;
beforeEach(() => void (dir = fs.mkdtempSync(path.join(os.tmpdir(), "openbooks-conn-"))));
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
  vi.unstubAllGlobals();
});

/** In-memory ConnectionStore + a fake vault with storage's shape (reveal/conceal, VaultLocked). "unlocked" seals secret/pending into `sealed`. */
function memStore(mode: "plaintext" | "unlocked" | "locked" = "plaintext") {
  let rows: Record<string, Conn> = {};
  const locked = { _tag: "VaultLocked" as const };
  const store = Layer.succeed(ConnectionStore)({
    dir: () => dir,
    rows: () => Effect.sync(() => structuredClone(rows)),
    putRows: (_e, r) => Effect.sync(() => void (rows = structuredClone(r))),
    moveRow: () => Effect.succeed("ok" as const),
  });
  const vault = Layer.succeed(ConnectionVault)({
    reveal: (_e, _p, row) => {
      if (row.sealed === undefined) return Effect.succeed(row);
      if (mode === "locked") return Effect.fail(locked);
      const { sealed, ...rest } = row;
      return Effect.succeed({ ...rest, ...JSON.parse(sealed as string) });
    },
    conceal: (_e, _p, row) => {
      if (mode === "plaintext") return Effect.succeed(row);
      if (mode === "locked") return Effect.fail(locked);
      const { secret, pending, ...rest } = row;
      return Effect.succeed({ ...rest, sealed: JSON.stringify({ secret, pending }) });
    },
  });
  const set = (r: Record<string, Conn>) => void (rows = r);
  return { layer: Layer.mergeAll(store, vault), rows: () => rows, set };
}
const fakeScraper = (f: (cmd: ScrapeCmd) => ScrapeResult) => {
  const calls: ScrapeCmd[] = [];
  return { calls, layer: Layer.succeed(Scraper)({ run: (cmd) => Effect.sync(() => (calls.push(cmd), f(cmd))) }) };
};
type R = ConnectionStore | ConnectionVault | Scraper;
const go = <A, E>(eff: Effect.Effect<A, E, R>, store: Layer.Layer<ConnectionStore | ConnectionVault>, scraper: Layer.Layer<Scraper>) =>
  Effect.runPromise(eff.pipe(Effect.provide(Layer.mergeAll(store, scraper))));
const inbox = (f: string) => JSON.parse(fs.readFileSync(path.join(dir, "inbox", f), "utf8"));
const put = (f: string, o: unknown) => {
  fs.mkdirSync(path.join(dir, "inbox"), { recursive: true });
  fs.writeFileSync(path.join(dir, "inbox", f), JSON.stringify(o));
};
const T = (k: Record<string, unknown>) => ({ type: "normal", status: "completed", originalCurrency: "ILS", ...k });
const day = (n: number) => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10) + "T00:00:00.000Z";

describe("scrape command checks (scrape.mjs)", () => {
  it("rejects bad commands before touching the network, never echoing credentials", async () => {
    expect((await run({ action: "scrape", companyId: "nope", credentials: {} })).errorMessage).toContain("unknown companyId");
    const r = await run({ action: "scrape", companyId: "discount", credentials: { id: "000000018", password: "hunter2pw" } });
    expect(r.errorType).toBe("INVALID_INPUT");
    expect(r.errorMessage).toBe("missing login fields: num");
    expect(JSON.stringify(r)).not.toContain("hunter2pw");
    expect((await run({ action: "trigger", companyId: "leumi", phoneNumber: "+972500000000" })).errorMessage).toBe("trigger is only for One Zero");
    expect((await run({ action: "scrape", companyId: "oneZero", credentials: { email: "a@b.c", password: "x" } })).errorMessage).toContain("otpLongTermToken");
    expect((await run("nope")).errorMessage).toBe("stdin is not one JSON command");
  });

  it("the subprocess bridge gives the same answers as the in-process scraper", async () => {
    const cmd: ScrapeCmd = { action: "scrape", companyId: "discount", credentials: { id: "000000018", password: "hunter2pw" } };
    const viaBridge = await Effect.runPromise(
      Effect.gen(function* () {
        return yield* (yield* Scraper).run(cmd);
      }).pipe(Effect.provide(Scraper.bridge)),
    );
    const viaDirect = await Effect.runPromise(
      Effect.gen(function* () {
        return yield* (yield* Scraper).run(cmd);
      }).pipe(Effect.provide(Scraper.direct)),
    );
    expect(viaBridge).toEqual(viaDirect);
    expect(viaBridge.errorMessage).toBe("missing login fields: num");
  }, 30_000);

  it("explains One Zero HTML/Cloudflare 403 responses instead of surfacing raw JSON parse errors", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () => new Response("<!DOCTYPE html><title>Attention Required! | Cloudflare</title>", { status: 403, headers: { "content-type": "text/html" } }),
      ),
    );
    const r = await run({ action: "trigger", companyId: "oneZero", phoneNumber: "+972501234567" });
    expect(r.success).toBe(false);
    expect(r.name).toBe("One Zero");
    expect(r.errorMessage).toContain("Cloudflare");
    expect(r.errorMessage).toContain("Inbox");
  });

  it("classifies Isracard/Max Cloudflare 403/429 and Radware CAPTCHA errors as WAF blocks with actionable guidance", () => {
    const cf = { success: false, errorType: "GENERIC", errorMessage: "Request failed with status code 429 Automation detected and blocked by server" };
    expect(isWafOrCaptchaError(cf)).toBe(true);
    const nice = friendlyError("isracard", cf);
    expect(nice.name).toBe("Isracard");
    expect(nice.errorMessage).toContain("Cloudflare/CAPTCHA");
    expect(nice.errorMessage).toContain("Inbox");
    expect(classifyNeedsYou(nice.errorMessage!, "isracard")).toEqual({ reason: "blocked", action: "reconnect" });

    // Bad passwords, 2FA, and bare numbers must NEVER be misclassified; 429 must NOT auto-retry
    expect(isWafOrCaptchaError({ success: false, errorType: "INVALID_PASSWORD", errorMessage: "status code 403" })).toBe(false);
    expect(isWafOrCaptchaError({ success: false, errorType: "GENERIC", errorMessage: "error ref 40312 or id 403" })).toBe(false);
    expect(isRetryableWafError(cf)).toBe(false);
    expect(isRetryableWafError({ success: false, errorType: "GENERIC", errorMessage: "Automation detected and blocked by server. Status: 429, URL: x" })).toBe(
      false,
    );
    expect(isRetryableWafError({ success: false, errorType: "GENERIC", errorMessage: "Cloudflare challenge blocked" })).toBe(true);
  });
});

describe("connect, sync, disconnect", () => {
  it("validates the provider key", async () => {
    const s = memStore();
    expect(await go(connect("t", { provider: "../etc" }), s.layer, Scraper.direct)).toEqual({ error: "Unknown provider" });
    expect(await go(handle("t", "/api/sync", { provider: "a b" }), s.layer, Scraper.direct)).toEqual({ error: "Unknown provider" });
    expect(await go(handle("t", "/api/state", {}), s.layer, Scraper.direct)).toBeNull();
    expect(await go(connect("t", {}), s.layer, Scraper.direct)).toEqual({ error: "Pick a bank" });
  });

  it("a failed login saves nothing and never echoes credentials (real scraper, rejected before the network)", async () => {
    const s = memStore();
    const r = await go(connect("t", { provider: "yahav", credentials: { username: "someuser", password: "s3cretpass" } }), s.layer, Scraper.direct);
    expect("error" in r && r.error).toContain("nationalID");
    expect(JSON.stringify(r)).not.toMatch(/s3cretpass|someuser/);
    const r2 = await go(connect("t", { provider: "nosuchbank", credentials: { x: "y" } }), s.layer, Scraper.direct);
    expect("error" in r2 && r2.error).toContain("unknown companyId");
    expect(s.rows()).toEqual({});
  });

  it("scraper errors never echo credentials", async () => {
    const f = fakeScraper(() => ({ success: false, errorType: "GENERIC", errorMessage: "login as someuser with s3cretpass failed" }));
    const exit = await Effect.runPromise(
      Effect.flip(scrape({ action: "scrape", companyId: "leumi", credentials: { username: "someuser", password: "s3cretpass" } })).pipe(
        Effect.provide(f.layer),
      ),
    );
    expect(exit.message).toBe("leumi: login as ••• with ••• failed");
    const known = fakeScraper(() => ({ success: false, errorType: "INVALID_PASSWORD", name: "Leumi" }));
    const x = await Effect.runPromise(Effect.flip(scrape({ action: "scrape", companyId: "leumi" })).pipe(Effect.provide(known.layer)));
    expect(x.message).toBe("Leumi: the bank rejected the login details");
  });

  it("keeps history the bank no longer shows; a second login at the same bank gets its own key and file", async () => {
    const s = memStore();
    put("leumi-sync.json", {
      source: "scraper",
      companyId: "leumi",
      accounts: [
        {
          accountNumber: "777",
          txns: [
            T({ identifier: 1, date: day(500), processedDate: day(500), chargedAmount: -1, description: "old" }),
            T({ identifier: 3, date: day(450), chargedAmount: -9, description: "old pending", status: "pending" }),
          ],
        },
        { accountNumber: "888", txns: [T({ identifier: 4, date: day(400), chargedAmount: 2, description: "closed account" })] },
      ],
    });
    const f = fakeScraper(() => ({
      success: true,
      name: "Leumi",
      accounts: [{ accountNumber: "777", txns: [T({ identifier: 2, date: day(5), processedDate: day(5), chargedAmount: 5, description: "new" })] }],
    }));
    const L = [s.layer, f.layer] as const;
    expect(await go(connect("t", { provider: "leumi", credentials: { username: "user-one", password: "pass-one-xyz", junk: "  " } }), ...L)).toEqual({});
    expect(f.calls[0]!.credentials).toEqual({ username: "user-one", password: "pass-one-xyz" });
    const written = inbox("leumi-sync.json");
    expect(written.accounts[0].txns.map((t: { description: string }) => t.description)).toEqual(["old", "new"]); // pending never kept
    expect(written.accounts[1].accountNumber).toBe("888");
    expect(fs.readdirSync(path.join(dir, "inbox")).filter((n) => n.endsWith(".tmp"))).toEqual([]); // atomic write leaves no temp file

    expect(await go(connect("t", { provider: "leumi", credentials: { username: "user-two", password: "pass-two-xyz" } }), ...L)).toEqual({});
    expect(Object.keys(s.rows()).sort()).toEqual(["leumi", "leumi:2"]);
    expect(fs.existsSync(path.join(dir, "inbox", "leumi-2-sync.json"))).toBe(true);
    const st = await go(status("t"), ...L);
    expect(st.map((x) => [x.provider, x.type, x.connected, x.accounts])).toEqual([
      ["leumi", "leumi", true, ["Leumi ••777", "Leumi ••888"]],
      ["leumi:2", "leumi", true, ["Leumi ••777"]],
    ]);
    expect(st[1]!.file).toBe("leumi-2-sync.json");
    expect(JSON.stringify(st)).not.toMatch(/pass-one-xyz|user-one|pass-two-xyz|user-two/);

    expect(await go(handle("t", "/api/sync", {}), ...L)).toEqual({});
    expect(f.calls.length).toBe(4);
    expect(await go(handle("t", "/api/disconnect", { provider: "leumi:2" }), ...L)).toEqual({});
    expect(Object.keys(s.rows())).toEqual(["leumi"]);
    expect(await go(disconnect("t", "leumi:2"), ...L)).toEqual({ error: "leumi:2 isn't connected" });
    expect(await go(sync("t", "max"), ...L)).toEqual({ error: "max isn't connected" });
  });

  it("a failed sync records lastError and joins errors", async () => {
    const s = memStore();
    let ok = true;
    const f = fakeScraper(() => (ok ? { success: true, name: "Max", accounts: [] } : { success: false, errorType: "TIMEOUT", name: "Max" }));
    await go(connect("t", { provider: "max", credentials: { username: "u1", password: "p1" } }), s.layer, f.layer);
    await go(connect("t", { provider: "max", credentials: { username: "u2", password: "p2" } }), s.layer, f.layer);
    ok = false;
    const msg = "Max: the bank's website timed out (try again; it may be down or have changed)";
    expect(await go(sync("t"), s.layer, f.layer)).toEqual({ error: `${msg}; ${msg}` });
    expect(s.rows()["max:2"]!.lastError).toBe(msg);
    expect(s.rows()["max"]!.secret).toEqual({ username: "u1", password: "p1" });
  });

  it("secrets go through the vault: sealed when saved, opened to sync, VaultLocked when locked; status works either way", async () => {
    const s = memStore("unlocked");
    const f = fakeScraper(() => ({ success: true, name: "Max", accounts: [{ accountNumber: "5678" }] }));
    expect(await go(connect("t", { provider: "max", credentials: { username: "u1", password: "p1" } }), s.layer, f.layer)).toEqual({});
    const row = s.rows().max!;
    expect(row.secret).toBeUndefined();
    expect(row.sealed).toBeTruthy();
    expect(row.accounts).toEqual(["Max ••5678"]); // status fields stay plaintext
    expect(await go(sync("t", "max"), s.layer, f.layer)).toEqual({});
    expect(f.calls[1]!.credentials).toEqual({ username: "u1", password: "p1" });

    const locked = memStore("locked");
    locked.set(structuredClone(s.rows()));
    const e = await Effect.runPromise(Effect.flip(sync("t")).pipe(Effect.provide(Layer.mergeAll(locked.layer, f.layer))));
    expect(e._tag).toBe("VaultLocked");
    const e2 = await Effect.runPromise(
      Effect.flip(connect("t", { provider: "max", credentials: { username: "u2", password: "p2" } })).pipe(
        Effect.provide(Layer.mergeAll(locked.layer, f.layer)),
      ),
    );
    expect(e2._tag).toBe("VaultLocked");
    expect((await go(status("t"), locked.layer, f.layer))[0]).toMatchObject({ provider: "max", connected: true, pending: false, accounts: ["Max ••5678"] });
  });
});

describe("One Zero OTP", () => {
  it("step 1 sends the SMS and keeps a pending login; step 2 saves the long-term token and syncs", async () => {
    const s = memStore();
    const f = fakeScraper((cmd) =>
      cmd.action === "trigger"
        ? { success: true, otpContext: "ctx-123" }
        : cmd.action === "verify"
          ? { success: true, otpLongTermToken: "long-token" }
          : { success: true, name: "One Zero", accounts: [{ accountNumber: "1234567", txns: [] }] },
    );
    const L = [s.layer, f.layer] as const;
    expect(await go(connect("t", { provider: "onezero", credentials: { email: "a@b.c", password: "pw" } }), ...L)).toEqual({
      error: "Email, password and phone number are all required",
    });
    expect(await go(connect("t", { provider: "onezero", otpCode: "1" }), ...L)).toEqual({ error: "Start again: enter email, password and phone first" });
    expect(await go(connect("t", { provider: "onezero", credentials: { email: "a@b.c", password: "pw", phoneNumber: "123" } }), ...L)).toEqual({
      error: "Enter a valid phone number with country code (e.g. +972 50 123 4567 or 050-123-4567)",
    });
    expect(await go(connect("t", { provider: "onezero", credentials: { email: "a@b.c", password: "pw", phoneNumber: "+972 50-123 4567" } }), ...L)).toEqual({});
    expect(f.calls[0]).toEqual({ action: "trigger", companyId: "oneZero", phoneNumber: "+972501234567" });
    expect(s.rows().onezero).toEqual({ pending: { email: "a@b.c", password: "pw", otpContext: "ctx-123" } });
    expect((await go(status("t"), ...L))[0]).toMatchObject({ provider: "onezero", connected: false, pending: true });

    expect(await go(connect("t", { provider: "onezero", otpCode: " 654321 " }), ...L)).toEqual({});
    expect(f.calls[1]).toEqual({ action: "verify", companyId: "oneZero", otpContext: "ctx-123", otpCode: "654321" });
    expect(f.calls[2]).toEqual({ action: "scrape", companyId: "oneZero", credentials: { email: "a@b.c", password: "pw", otpLongTermToken: "long-token" } });
    const c = s.rows().onezero!;
    expect(c.pending).toBeUndefined();
    expect(c.secret).toEqual({ email: "a@b.c", password: "pw", otpLongTermToken: "long-token" });
    expect(c.accounts).toEqual(["One Zero ••4567"]);
    expect(inbox("onezero-sync.json")).toMatchObject({ source: "onezero", accounts: [{ accountNumber: "1234567" }] });
  });

  it("a wrong code is masked and keeps the pending login", async () => {
    const s = memStore();
    const f = fakeScraper((cmd) =>
      cmd.action === "trigger"
        ? { success: true, otpContext: "ctx-abc" }
        : { success: false, errorType: "GENERIC", errorMessage: "code 999111 for ctx-abc rejected" },
    );
    await go(connect("t", { provider: "onezero", email: "a@b.c", password: "pw", phoneNumber: "+972500000000" }), s.layer, f.layer); // top-level fields still accepted
    expect(await go(connect("t", { provider: "onezero", otpCode: "999111" }), s.layer, f.layer)).toEqual({ error: "oneZero: code ••• for ••• rejected" });
    expect(s.rows().onezero!.pending?.otpContext).toBe("ctx-abc");
  });
});

describe("Mercury", () => {
  type Route = (u: URL) => unknown;
  function mockFetch(route: Route) {
    const seen: URL[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init: RequestInit) => {
        const u = new URL(input);
        seen.push(u);
        expect((init.headers as Record<string, string>).Authorization).toBe("Bearer tok-secret");
        const r = route(u);
        return typeof r === "number" ? new Response("{}", { status: r }) : new Response(typeof r === "string" ? r : JSON.stringify(r), { status: 200 });
      }),
    );
    return seen;
  }
  const dep = (i: number) => ({ id: `d${i}`, amount: -1, postedAt: `2025-01-${String((i % 28) + 1).padStart(2, "0")}` });

  it("syncs deposit (offset pages) and credit (cursor pages) accounts, keeps float literals, archives covered exports", async () => {
    const seen = mockFetch((u) => {
      const p = u.pathname.replace("/api/v1", "");
      if (p === "/accounts")
        return {
          accounts: [
            { id: "A", accountNumber: "9876543210", kind: "checking", currentBalance: 10.5 },
            { id: "B", nickname: "Ops" },
            { id: "DEL", nickname: "Deleted", status: "deleted" },
            { id: "ARC", nickname: "Archived", status: "archived" },
          ],
        };
      if (p === "/account/A/transactions") {
        const off = Number(u.searchParams.get("offset"));
        return { transactions: off === 0 ? Array.from({ length: 500 }, (_, i) => dep(i)) : [dep(500)] };
      }
      if (p === "/account/B/transactions") return '{"transactions":[{"id":"b1","amount":-20.0,"createdAt":"2024-12-31"}]}';
      if (p === "/credit") return '{"accounts":[{"id":"C","status":"active","currentBalance":120.0},{"id":"X","status":"deleted"}]}';
      if (p === "/transactions") {
        const after = u.searchParams.get("start_after");
        return after
          ? { transactions: [{ id: "c2", amount: -3, postedAt: "2025-02-02" }], page: { nextPage: "c2" } }
          : { transactions: [{ id: "c1", amount: -2 }], page: { nextPage: "c1" } };
      }
      return 404;
    });
    put("mercury-old.json", { transactions: [{ id: "d1" }, { id: "b1" }] });
    put("mercury-partly.json", { transactions: [{ id: "d1" }, { id: "zz" }] });
    put("mercury-2-sync.json", { transactions: [{ id: "d1" }] });

    const names = await Effect.runPromise(mercurySync(dir, "tok-secret", "mercury-sync.json"));
    expect(names).toEqual(["Mercury Checking ••3210", "Ops", "Mercury Credit"]);
    const raw = fs.readFileSync(path.join(dir, "inbox", "mercury-sync.json"), "utf8");
    expect(raw).toContain('"amount": -20.0'); // Python's json round trip keeps it a float: str(-20.0) feeds the uid
    expect(raw).toContain('"currentBalance": -120.0');
    const out = JSON.parse(raw);
    expect(out.transactions.length).toBe(504);
    expect(out.transactions[0]).toEqual({ accountId: "C", id: "c1", amount: -2 }); // no date sorts first
    expect(out.transactions[1]).toMatchObject({ id: "b1", accountId: "B" });
    expect(out.accounts.map((a: { kind: string | null }) => a.kind)).toEqual(["checking", null, "credit"]);
    expect(seen.filter((u) => u.pathname.endsWith("/account/A/transactions")).map((u) => u.searchParams.get("offset"))).toEqual(["0", "500"]);
    expect(fs.readdirSync(path.join(dir, "archive"))).toEqual(["mercury-old.json"]);
    expect(fs.readdirSync(path.join(dir, "inbox")).sort()).toEqual(["mercury-2-sync.json", "mercury-partly.json", "mercury-sync.json"]);
  });

  it("validates the token before saving; a refused token saves nothing and isn't echoed", async () => {
    const s = memStore();
    mockFetch(() => 401);
    const r = await go(connect("t", { provider: "mercury", credentials: { token: "tok-secret" } }), s.layer, Scraper.direct);
    expect(r).toEqual({ error: "Mercury refused the token (401). Check it's an active read-only API token." });
    expect(s.rows()).toEqual({});
    expect(await go(connect("t", { provider: "mercury" }), s.layer, Scraper.direct)).toEqual({ error: "Paste the API token" });
  });

  it("connects and syncs right away; a credit endpoint error is skipped, a later API error lands in lastError", async () => {
    const s = memStore();
    let down = false;
    mockFetch((u) => {
      const p = u.pathname.replace("/api/v1", "");
      if (down) return 500;
      if (p === "/accounts") return { accounts: [{ id: "A", accountNumber: "1111" }] };
      if (p === "/credit") return 403;
      return { transactions: [] };
    });
    expect(await go(connect("t", { provider: "mercury", token: "tok-secret" }), s.layer, Scraper.direct)).toEqual({});
    expect(s.rows().mercury).toMatchObject({ secret: { token: "tok-secret" }, accounts: ["Mercury Account ••1111"], lastError: null });
    down = true;
    expect(await go(sync("t", "mercury"), s.layer, Scraper.direct)).toEqual({ error: "Mercury API 500 on /accounts" });
    expect(s.rows().mercury!.lastError).toBe("Mercury API 500 on /accounts");
  });

  it("sets redirect:'error' on Mercury fetch and fails sync on transient /credit 500", async () => {
    const s = memStore();
    let seenRedirect: RequestRedirect | undefined;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init: RequestInit) => {
        seenRedirect = init.redirect;
        const p = new URL(input).pathname.replace("/api/v1", "");
        if (p === "/accounts") return new Response(JSON.stringify({ accounts: [{ id: "A", accountNumber: "1111" }] }), { status: 200 });
        if (p === "/credit") return new Response("{}", { status: 500 });
        return new Response(JSON.stringify({ transactions: [] }), { status: 200 });
      }),
    );
    expect(await go(connect("t", { provider: "mercury", token: "tok-secret" }), s.layer, Scraper.direct)).toEqual({
      error: "Mercury API 500 on /credit",
    });
    expect(seenRedirect).toBe("error");
  });
});

describe("One Zero retention & Cloudflare classification", () => {
  it("keeps float literals, scopes cut per account, and differentiates installments in retention sig", async () => {
    fs.mkdirSync(path.join(dir, "inbox"), { recursive: true });
    fs.writeFileSync(
      path.join(dir, "inbox", "onezero-sync.json"),
      '{"source":"onezero","accounts":[{"accountNumber":"A","txns":[{"identifier":"old-f","date":"2024-01-01T00:00:00Z","chargedAmount":-20.0,"description":"Float"},{"identifier":"inst-1","date":"2024-02-01T00:00:00Z","chargedAmount":-10,"description":"Laptop","installments":{"number":1,"total":3}}]},{"accountNumber":"B","txns":[{"identifier":"b-old","date":"2025-05-01T00:00:00Z","chargedAmount":5,"description":"B old"}]}]}',
    );
    const f = fakeScraper(() => ({
      success: true,
      name: "One Zero",
      accounts: [
        {
          accountNumber: "A",
          txns: [
            { identifier: "inst-1", date: "2024-02-01T00:00:00Z", chargedAmount: -10, description: "Laptop", installments: { number: 2, total: 3 } },
            { identifier: "a-new", date: "2025-06-01T00:00:00Z", chargedAmount: 100, description: "A new" },
          ],
        },
        {
          accountNumber: "B",
          txns: [{ identifier: "b-new", date: "2025-06-01T00:00:00Z", chargedAmount: 20, description: "B new" }],
        },
      ],
    }));
    await Effect.runPromise(onezeroSync(dir, { email: "a@b.c", password: "pw", otpLongTermToken: "tok" }).pipe(Effect.provide(f.layer)));
    const raw = fs.readFileSync(path.join(dir, "inbox", "onezero-sync.json"), "utf8");
    expect(raw).toContain('"chargedAmount": -20.0');
    const parsed = JSON.parse(raw) as { accounts: { accountNumber: string; txns: { identifier: string; installments?: { number: number } }[] }[] };
    const acctA = parsed.accounts.find((a) => a.accountNumber === "A")!;
    expect(acctA.txns.map((t) => t.identifier)).toEqual(["old-f", "inst-1", "a-new"]);
    const acctB = parsed.accounts.find((a) => a.accountNumber === "B")!;
    expect(acctB.txns.map((t) => t.identifier)).toEqual(["b-old", "b-new"]);

    // Verify scraperSync retention sig distinguishes installment numbers sharing the same purchase date/id/amount/description
    put("max-sync.json", {
      source: "scraper",
      companyId: "max",
      accounts: [
        {
          accountNumber: "55",
          txns: [T({ identifier: "i9", date: day(400), chargedAmount: -100, description: "Laptop", installments: { number: 1, total: 6 } })],
        },
      ],
    });
    const mf = fakeScraper(() => ({
      success: true,
      name: "Max",
      accounts: [
        {
          accountNumber: "55",
          txns: [T({ identifier: "i9", date: day(400), chargedAmount: -100, description: "Laptop", installments: { number: 2, total: 6 } })],
        },
      ],
    }));
    await Effect.runPromise(scraperSync(dir, "max", { username: "u", password: "p" }, "max-sync.json").pipe(Effect.provide(mf.layer)));
    const maxTxns = inbox("max-sync.json").accounts[0].txns as { installments: { number: number } }[];
    expect(maxTxns.map((t) => t.installments.number)).toEqual([1, 2]);
  });

  it("classifies One Zero Cloudflare HTML blocks as blocked so autosync stops retrying", () => {
    expect(classifyNeedsYou("One Zero's mobile API returned an HTML/Cloudflare block instead of JSON", "onezero")).toEqual({
      reason: "blocked",
      action: "reconnect",
    });
  });

  it("serializes concurrent sync and disconnect for the same entity so disconnected banks are never resurrected", async () => {
    const s = memStore();
    s.set({ leumi: { secret: { username: "u", password: "p" }, accounts: [] } });
    const f = {
      layer: Layer.succeed(Scraper)({
        run: () => Effect.promise(() => new Promise<ScrapeResult>((resolve) => setTimeout(() => resolve({ success: true, name: "Leumi", accounts: [] }), 40))),
      }),
    };
    const [syncRes, discRes] = await Promise.all([
      go(sync("t", "leumi"), s.layer, f.layer),
      new Promise((resolve) =>
        setTimeout(() => {
          void go(disconnect("t", "leumi"), s.layer, f.layer).then(resolve);
        }, 5),
      ),
    ]);
    expect(syncRes).toEqual({});
    expect(discRes).toEqual({});
    expect(s.rows().leumi).toBeUndefined();
  });
});

describe("Plaid", () => {
  beforeEach(() => void (process.env.OPENBOOKS_PLAID_API = "https://plaid.fake")); // tests only: plaid() posts to this origin
  afterEach(() => void delete process.env.OPENBOOKS_PLAID_API);
  type Call = { path: string; body: Record<string, unknown> };
  /** Fake Plaid: records each POST (path and body) and answers route(path, body); a number is an HTTP status. */
  function mockPlaid(route: (p: string, body: Record<string, unknown>) => unknown) {
    const calls: Call[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init: RequestInit) => {
        const body = JSON.parse(init.body as string) as Record<string, unknown>;
        const p = new URL(input).pathname;
        calls.push({ path: p, body });
        const r = route(p, body);
        return typeof r === "number" ? new Response("{}", { status: r }) : new Response(JSON.stringify(r), { status: 200 });
      }),
    );
    return calls;
  }
  const acct = (id: string, name: string, mask: string) => ({ account_id: id, name, mask, balances: { current: 100 } });
  const ptx = (id: string, account_id: string, amount: number, extra: Record<string, unknown> = {}) => ({
    transaction_id: id,
    account_id,
    amount,
    iso_currency_code: "USD",
    date: "2026-10-20",
    name: id,
    merchant_name: null,
    pending: false,
    ...extra,
  });
  const [CHK, SAV] = [acct("acc1", "Checking", "0001"), acct("acc2", "Savings", "0002")];
  // /transactions/sync answers by the cursor it is sent: two pages in the first sync, one in the second.
  const pages: Record<string, unknown> = {
    "": {
      accounts: [CHK, SAV],
      added: [
        ptx("t1", "acc1", 25.5, { merchant_name: "Blue Bottle" }),
        ptx("t2", "acc1", -1000, { name: "ACME PAYROLL" }),
        ptx("t3", "acc1", 9, { pending: true }),
      ],
      modified: [],
      removed: [],
      next_cursor: "c1",
      has_more: true,
    },
    c1: {
      accounts: [CHK, SAV],
      added: [ptx("t4", "acc2", 12, { name: "Transit" }), ptx("t7", "acc2", 40, { pending: true, name: "Hotel hold" })],
      modified: [ptx("t1", "acc1", 30, { merchant_name: "Blue Bottle" })],
      removed: [{ transaction_id: "t3" }], // the pending row Plaid replaces once it posts
      next_cursor: "c2",
      has_more: false,
    },
    c2: { accounts: [CHK, SAV], added: [], modified: [], removed: [{ transaction_id: "t2" }], next_cursor: "c3", has_more: false },
  };
  const plaidRoute = (p: string, body: Record<string, unknown>) =>
    p === "/link/token/create"
      ? { link_token: "link-1" }
      : p === "/item/public_token/exchange"
        ? { access_token: "access-xyz" }
        : p === "/transactions/sync"
          ? pages[(body.cursor as string | undefined) ?? ""]
          : 404;
  /** What the ingest reader makes of the synced inbox file. */
  const readRows = () =>
    read(
      { name: "plaid-sync.json", bytes: fs.readFileSync(path.join(dir, "inbox", "plaid-sync.json")) },
      { meta: { name: "t" }, profile: {}, csvProfiles: [], siblingPdfPeriods: () => [] },
    ).rows.map((r) => [r.desc, r.amount, r.source]);

  it("step 1 checks the keys and env, asks Plaid for a link token, and keeps the keys pending (sealed with the row)", async () => {
    const s = memStore("unlocked");
    const L = [s.layer, Scraper.direct] as const;
    const calls = mockPlaid(plaidRoute);
    expect(await go(connect("t", { provider: "plaid", credentials: { clientId: "cid", secret: "plaid-secret-xyz", env: "staging" } }), ...L)).toEqual({
      error: "Environment must be sandbox or production",
    });
    expect(await go(connect("t", { provider: "plaid", credentials: { clientId: "cid", env: "sandbox" } }), ...L)).toEqual({
      error: "Client ID and secret are required",
    });
    expect(calls).toEqual([]); // nothing reaches Plaid until the input is valid
    expect(await go(connect("t", { provider: "plaid", credentials: { clientId: "cid", secret: "plaid-secret-xyz", env: "sandbox" } }), ...L)).toEqual({});
    expect(calls).toEqual([
      {
        path: "/link/token/create",
        body: {
          client_id: "cid",
          secret: "plaid-secret-xyz",
          user: { client_user_id: "openbooks" },
          client_name: "OpenBooks",
          products: ["transactions"],
          country_codes: ["US", "CA", "GB", "IE", "FR", "ES", "NL", "DE"],
          language: "en",
          transactions: { days_requested: 730 },
        },
      },
    ]);
    const row = s.rows().plaid!;
    expect(row.linkToken).toBe("link-1"); // not secret-grade: stays readable beside the sealed keys
    expect(row.pending).toBeUndefined();
    expect(row.sealed).toBeTruthy();
    const st = await go(status("t"), ...L);
    expect(st[0]).toMatchObject({ provider: "plaid", type: "plaid", connected: false, pending: true, linkToken: "link-1" });
    expect(JSON.stringify(st)).not.toContain("plaid-secret-xyz");
    const locked = memStore("locked"); // a locked vault hides pending too; the unsealed linkToken still says the row waits for Link
    locked.set(structuredClone(s.rows()));
    expect((await go(status("t"), locked.layer, Scraper.direct))[0]).toMatchObject({ connected: false, pending: true, linkToken: "link-1" });
  });

  it("step 2 exchanges the public token and syncs added, modified and removed rows across pages; the next sync resumes from the cursor", async () => {
    const s = memStore("unlocked");
    const L = [s.layer, Scraper.direct] as const;
    const calls = mockPlaid(plaidRoute);
    await go(connect("t", { provider: "plaid", credentials: { clientId: "cid", secret: "plaid-secret-xyz", env: "sandbox" } }), ...L);
    expect(await go(connect("t", { provider: "plaid", publicToken: "public-abc" }), ...L)).toEqual({});
    expect(calls.find((c) => c.path === "/item/public_token/exchange")?.body).toEqual({
      client_id: "cid",
      secret: "plaid-secret-xyz",
      public_token: "public-abc",
    });
    const row = s.rows().plaid!;
    expect([row.linkToken, row.pending]).toEqual([undefined, undefined]);
    const st = await go(status("t"), ...L);
    expect(st[0]).toMatchObject({ provider: "plaid", connected: true, pending: false, accounts: ["Checking ••0001", "Savings ••0002"] });
    expect(st[0]!.linkToken).toBeUndefined();
    expect(JSON.stringify(st)).not.toMatch(/plaid-secret-xyz|access-xyz/);

    const file = inbox("plaid-sync.json");
    expect(file).toMatchObject({ source: "scraper", companyId: "plaid", cursor: "c2" });
    expect(file.plaidTxns.map((x: { transaction_id: string }) => x.transaction_id)).toEqual(["t1", "t2", "t4", "t7"]); // t3 removed, t1 modified in place
    expect(file.accounts.map((a: { txns: { identifier: string; chargedAmount: number }[] }) => a.txns.map((x) => [x.identifier, x.chargedAmount]))).toEqual([
      [
        ["t1", -30],
        ["t2", 1000],
      ],
      [["t4", -12]], // the pending hold t7 is kept in plaidTxns only
    ]);
    // Plaid positive = money out: charges read negative, the payroll credit positive, pending never
    expect(readRows()).toEqual([
      ["Blue Bottle", -30, "scraper:plaid"],
      ["ACME PAYROLL", 1000, "scraper:plaid"],
      ["Transit", -12, "scraper:plaid"],
    ]);

    expect(await go(sync("t", "plaid"), ...L)).toEqual({});
    const syncs = calls.filter((c) => c.path === "/transactions/sync");
    expect(syncs.map((c) => c.body.cursor)).toEqual([undefined, "c1", "c2"]);
    expect(syncs.map((c) => c.body.access_token)).toEqual(["access-xyz", "access-xyz", "access-xyz"]);
    expect(inbox("plaid-sync.json")).toMatchObject({ cursor: "c3" });
    expect(readRows()).toEqual([
      ["Blue Bottle", -30, "scraper:plaid"],
      ["Transit", -12, "scraper:plaid"],
    ]); // t2 removed
  });

  it("a refused public token saves nothing: the keys stay pending for another try", async () => {
    const s = memStore();
    const L = [s.layer, Scraper.direct] as const;
    mockPlaid((p) => (p === "/link/token/create" ? { link_token: "link-1" } : 400));
    await go(connect("t", { provider: "plaid", credentials: { clientId: "cid", secret: "plaid-secret-xyz", env: "sandbox" } }), ...L);
    expect(await go(connect("t", { provider: "plaid", publicToken: "expired" }), ...L)).toEqual({ error: "Plaid 400 on /item/public_token/exchange" });
    expect(s.rows().plaid).toMatchObject({ pending: { clientId: "cid", secret: "plaid-secret-xyz", env: "sandbox" }, linkToken: "link-1" });
    expect(s.rows().plaid!.secret).toBeUndefined();
    expect(await go(connect("t", { provider: "plaid", publicToken: "x" }), memStore().layer, Scraper.direct)).toEqual({
      error: "Start again: enter the Plaid keys first",
    });
  });
});

describe("Stripe & Polar.sh live HTTP connectors (real node:http fake servers)", () => {
  let stripeSrv: Server | undefined;
  let polarSrv: Server | undefined;

  afterEach(() => {
    delete process.env.OPENBOOKS_STRIPE_API;
    delete process.env.OPENBOOKS_POLAR_API;
    stripeSrv?.close();
    polarSrv?.close();
    stripeSrv = undefined;
    polarSrv = undefined;
  });

  it("Stripe connector authenticates via rk_live_ Bearer key, cursor-paginates /v1/balance_transactions (starting_after + limit=100), fetches /v1/balance, and reconciles via read()", async () => {
    const reqUrls: string[] = [];
    const authHeaders: string[] = [];
    stripeSrv = createServer((req, res) => {
      const auth = String(req.headers.authorization ?? "");
      authHeaders.push(auth);
      reqUrls.push(req.url!);
      if (auth !== "Bearer rk_live_test_secret_999") {
        res.writeHead(401, { "Content-Type": "application/json" }).end(JSON.stringify({ error: { message: "Invalid API Key rk_live_bad" } }));
        return;
      }
      const u = new URL(req.url!, "http://127.0.0.1");
      if (u.pathname === "/v1/balance") {
        res.writeHead(200, { "Content-Type": "application/json" }).end(
          JSON.stringify({
            available: [{ amount: 4680, currency: "usd" }],
            pending: [{ amount: 5000, currency: "usd" }],
          }),
        );
        return;
      }
      if (u.pathname === "/v1/balance_transactions") {
        const after = u.searchParams.get("starting_after");
        if (!after) {
          res.writeHead(200, { "Content-Type": "application/json" }).end(
            JSON.stringify({
              object: "list",
              has_more: true,
              data: [
                {
                  id: "txn_p1",
                  amount: 10000,
                  fee: 320,
                  net: 9680,
                  currency: "usd",
                  created: 1763000000,
                  available_on: 1763172800,
                  type: "charge",
                  source: "ch_live_1",
                  description: "BUFFR Pro",
                  fee_details: [{ amount: 320, currency: "usd", type: "stripe_fee", description: "Stripe processing" }],
                },
              ],
            }),
          );
        } else if (after === "txn_p1") {
          res.writeHead(200, { "Content-Type": "application/json" }).end(
            JSON.stringify({
              object: "list",
              has_more: false,
              data: [
                {
                  id: "txn_p2",
                  amount: -5000,
                  fee: 0,
                  net: -5000,
                  currency: "usd",
                  created: 1763086400,
                  available_on: 1763259200,
                  type: "payout",
                  source: "po_live_1",
                  description: "STRIPE PAYOUT",
                  fee_details: [],
                },
              ],
            }),
          );
        }
        return;
      }
      if (u.pathname === "/v1/payouts") {
        const after = u.searchParams.get("starting_after");
        const body = !after
          ? {
              object: "list",
              has_more: true,
              data: [{ id: "po_live_1", object: "payout", amount: 5000, currency: "usd", arrival_date: 1763259200 }],
            }
          : {
              object: "list",
              has_more: false,
              data: [{ id: "po_live_2", object: "payout", amount: 2000, currency: "usd", arrival_date: 1763345600 }],
            };
        res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify(body));
        return;
      }
      res.writeHead(404).end("{}");
    });

    await new Promise<void>((ok) => stripeSrv!.listen(0, "127.0.0.1", ok));
    const port = (stripeSrv.address() as { port: number }).port;
    process.env.OPENBOOKS_STRIPE_API = `http://127.0.0.1:${port}/v1`;

    const s = memStore("unlocked");
    const L = [s.layer, Scraper.direct] as const;

    // Bad key refused without saving or leaking key
    const bad = await go(connect("t", { provider: "stripe", credentials: { stripeKey: "rk_live_bad" } }), ...L);
    expect(bad).toEqual({ error: "Stripe refused the API key (401). Check it's an active read-only restricted key (rk_live_…)." });
    expect(JSON.stringify(bad)).not.toContain("rk_live_bad");
    expect(s.rows()).toEqual({});

    // Good key connects, paginates both pages, writes stripe-sync.json, and reconciles to the exact cent
    put("stripe-manual-old.json", { transactions: [{ id: "txn_p1" }] });
    expect(await go(connect("t", { provider: "stripe", credentials: { stripeKey: "rk_live_test_secret_999" } }), ...L)).toEqual({});
    expect(reqUrls.filter((u) => u.startsWith("/v1/balance_transactions"))).toEqual([
      "/v1/balance_transactions?limit=100",
      "/v1/balance_transactions?limit=100&starting_after=txn_p1",
    ]);
    expect(reqUrls.filter((u) => u.startsWith("/v1/payouts"))).toEqual(["/v1/payouts?limit=100", "/v1/payouts?limit=100&starting_after=po_live_1"]);
    expect(inbox("stripe-sync.json").payouts.map((p: { id: string }) => p.id)).toEqual(["po_live_1", "po_live_2"]);
    expect(fs.readdirSync(path.join(dir, "archive"))).toEqual(["stripe-manual-old.json"]);

    const st = await go(status("t"), ...L);
    expect(st[0]).toMatchObject({ provider: "stripe", type: "stripe", connected: true, accounts: ["Stripe USD"] });
    expect(JSON.stringify(st)).not.toContain("rk_live_test_secret_999");

    const parsed = read(
      { name: "stripe-sync.json", bytes: fs.readFileSync(path.join(dir, "inbox", "stripe-sync.json")) },
      { meta: { name: "t", currency: "USD" }, profile: {}, csvProfiles: [], siblingPdfPeriods: () => [] },
    );
    expect(parsed.rows.map((r) => [r.amount, r.kind, r.desc])).toEqual([
      [100, "charge", "BUFFR Pro"],
      [-3.2, "stripe_fee", "Stripe Fee"],
      [-50, "payout", "STRIPE PAYOUT"],
    ]);
    // 100 - 3.20 - 50.00 = 46.80 === (4680 - 0?) Wait: available 4680 + pending 5000 = 96.80; wait: let's check parsed = 46.80!
    expect(parsed.checks[0]).toMatchObject({ label: "Stripe USD", parsed: 46.8, total: 96.8, balance: true });
  });

  it("Polar.sh connector validates polar_oat_ token, paginates /v1/orders across pages, and ingests on strict MoR ex-tax basis", async () => {
    const reqUrls: string[] = [];
    polarSrv = createServer((req, res) => {
      const auth = String(req.headers.authorization ?? "");
      reqUrls.push(req.url!);
      if (auth !== "Bearer polar_oat_live_secret_777") {
        res.writeHead(401, { "Content-Type": "application/json" }).end(JSON.stringify({ detail: "Unauthorized polar_oat_bad" }));
        return;
      }
      const u = new URL(req.url!, "http://127.0.0.1");
      if (u.pathname === "/v1/organizations") {
        res
          .writeHead(200, { "Content-Type": "application/json" })
          .end(JSON.stringify({ items: [{ id: "org_1", name: "Matari Audio" }], pagination: { total_count: 1, max_page: 1 } }));
        return;
      }
      if (u.pathname === "/v1/orders") {
        const page = Number(u.searchParams.get("page") ?? "1");
        const items =
          page === 1
            ? [
                {
                  id: "ord_p1",
                  created_at: "2026-11-01T10:00:00Z",
                  status: "paid",
                  currency: "usd",
                  net_amount: 4900,
                  tax_amount: 980, // 20% VAT remitted by Polar MoR
                  total_amount: 5880,
                  platform_fee_amount: 236,
                  product: { name: "BUFFR" },
                  billing_address: { country: "FR" },
                },
              ]
            : [
                {
                  id: "ord_p2",
                  created_at: "2026-11-02T12:00:00Z",
                  status: "paid",
                  currency: "usd",
                  net_amount: 7900,
                  tax_amount: 0,
                  total_amount: 7900,
                  platform_fee_amount: 356,
                  product: { name: "KONTRA" },
                  billing_address: { country: "US" },
                },
              ];
        res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ items, pagination: { total_count: 2, max_page: 2 } }));
        return;
      }
      if (u.pathname === "/v1/payouts") {
        res.writeHead(200, { "Content-Type": "application/json" }).end(
          JSON.stringify({
            items: [
              {
                id: "po_polar_1",
                created_at: "2026-11-10T08:00:00Z",
                arrival_date: "2026-11-12",
                status: "succeeded",
                currency: "usd",
                amount: 12208, // (49 - 2.36) + (79 - 3.56) = 122.08
                fees_amount: 0,
              },
            ],
            pagination: { total_count: 1, max_page: 1 },
          }),
        );
        return;
      }
      res.writeHead(404).end("{}");
    });

    await new Promise<void>((ok) => polarSrv!.listen(0, "127.0.0.1", ok));
    const port = (polarSrv.address() as { port: number }).port;
    // Also test root origin override without trailing /v1 (apiVersionBase appends /v1 automatically!)
    process.env.OPENBOOKS_POLAR_API = `http://127.0.0.1:${port}`;

    const s = memStore("unlocked");
    const L = [s.layer, Scraper.direct] as const;

    const bad = await go(connect("t", { provider: "polar", credentials: { polarToken: "polar_oat_bad" } }), ...L);
    expect(bad).toEqual({ error: "Polar refused the API token (401). Check it's an active Polar token (polar_oat_… or polar_pat_…)." });
    expect(JSON.stringify(bad)).not.toContain("polar_oat_bad");

    expect(await go(connect("t", { provider: "polar", credentials: { polarToken: "polar_oat_live_secret_777" } }), ...L)).toEqual({});
    expect(reqUrls.filter((u) => u.startsWith("/v1/orders"))).toEqual(["/v1/orders?page=1&limit=100", "/v1/orders?page=2&limit=100"]);

    const st = await go(status("t"), ...L);
    expect(st[0]).toMatchObject({ provider: "polar", type: "polar", connected: true, accounts: ["Polar USD"] });
    expect(JSON.stringify(st)).not.toContain("polar_oat_live_secret_777");

    const parsed = read(
      { name: "polar-sync.json", bytes: fs.readFileSync(path.join(dir, "inbox", "polar-sync.json")) },
      { meta: { name: "t", currency: "USD" }, profile: {}, csvProfiles: [], siblingPdfPeriods: () => [] },
    );
    expect(parsed.rows.map((r) => [r.amount, r.kind, r.desc])).toEqual([
      [49, "order", "Polar · BUFFR"],
      [-2.36, "polar_fee", "Polar Platform Fee"],
      [79, "order", "Polar · KONTRA"],
      [-3.56, "polar_fee", "Polar Platform Fee"],
      [-122.08, "payout", "Polar Payout"],
    ]);
    expect(Math.round(parsed.rows.reduce((sum, r) => sum + r.amount, 0) * 100) / 100).toBe(0);
  });
});
