// SimpleFIN, Wise and Enable Banking connectors against a fake fetch (never the real APIs), and the rows the scraper reader makes of their files.
import { createPublicKey, createVerify, generateKeyPairSync } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Effect, Layer } from "effect";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { read } from "../read.ts";
import { ebJwt } from "./banks.ts";
import { ConnectionStore, ConnectionVault, Scraper, connect, enableBankingCallback, status, sync } from "./index.ts";
import type { Conn } from "./index.ts";

let dir: string;
beforeEach(() => void (dir = fs.mkdtempSync(path.join(os.tmpdir(), "openbooks-banks-"))));
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
  vi.unstubAllGlobals();
});

/** In-memory store with a vault that seals secret/pending into `sealed`, like the real one. */
function memStore() {
  let rows: Record<string, Conn> = {};
  const store = Layer.succeed(ConnectionStore)({
    dir: () => dir,
    rows: () => Effect.sync(() => structuredClone(rows)),
    putRows: (_e, r) => Effect.sync(() => void (rows = structuredClone(r))),
    moveRow: () => Effect.succeed("ok" as const),
  });
  const vault = Layer.succeed(ConnectionVault)({
    reveal: (_e, _p, row) => {
      if (row.sealed === undefined) return Effect.succeed(row);
      const { sealed, ...rest } = row;
      return Effect.succeed({ ...rest, ...JSON.parse(sealed as string) });
    },
    conceal: (_e, _p, row) => {
      const { secret, pending, ...rest } = row;
      return Effect.succeed({ ...rest, sealed: JSON.stringify({ secret, pending }) });
    },
  });
  return { layer: Layer.mergeAll(store, vault, Scraper.direct), rows: () => rows };
}
const go = <A, E>(eff: Effect.Effect<A, E, ConnectionStore | ConnectionVault | Scraper>, l: Layer.Layer<ConnectionStore | ConnectionVault | Scraper>) =>
  Effect.runPromise(eff.pipe(Effect.provide(l)));
const inbox = (f: string) => JSON.parse(fs.readFileSync(path.join(dir, "inbox", f), "utf8"));
const rowsOf = (f: string) =>
  read({ name: f, bytes: fs.readFileSync(path.join(dir, "inbox", f)) }, { meta: { name: "t" }, profile: {}, csvProfiles: [], siblingPdfPeriods: () => [] });

type Call = { method: string; url: URL; headers: Record<string, string>; body: unknown };
/** route returns a JSON body, a number (status), or {status, body, headers, text}. */
function fakeFetch(route: (c: Call) => unknown) {
  const calls: Call[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string, init: RequestInit = {}) => {
      const c: Call = {
        method: init.method ?? "GET",
        url: new URL(input),
        headers: Object.fromEntries(Object.entries((init.headers as Record<string, string>) ?? {}).map(([k, v]) => [k.toLowerCase(), v])),
        body: init.body ? JSON.parse(init.body as string) : undefined,
      };
      calls.push(c);
      const r = route(c) as { status?: number; text?: string; body?: unknown; headers?: Record<string, string> } | number | string;
      if (typeof r === "number") return new Response("{}", { status: r });
      if (r && typeof r === "object" && "status" in r) return new Response(r.text ?? JSON.stringify(r.body ?? {}), { status: r.status, headers: r.headers });
      return new Response(JSON.stringify(r), { status: 200 });
    }),
  );
  return calls;
}

describe("SimpleFIN / Lunch Flow", () => {
  const ACCESS = "https://user1:pa%24s@bridge.fake/simplefin";
  const token = Buffer.from("https://bridge.fake/simplefin/claim/ONCE").toString("base64");
  const unix = (d: string) => Date.parse(d + "T12:00:00Z") / 1000;
  const acct = (extra: Record<string, unknown> = {}) => ({
    errlist: [],
    connections: [],
    accounts: [
      {
        id: "ACT-0001",
        name: "Checking",
        conn_id: "c1",
        currency: "USD",
        balance: "100.50",
        "balance-date": 1,
        transactions: [
          { id: "t1", posted: unix("2026-10-01"), amount: "-20.25", description: "COFFEE" },
          { id: "t2", posted: unix("2026-10-02"), amount: "120.75", description: "PAYROLL" },
          { id: "t3", posted: 0, amount: "-5", description: "HOLD", pending: true },
        ],
      },
    ],
    ...extra,
  });

  it("claims the setup token once, authenticates with the embedded credentials, and the reader reconciles the balance", async () => {
    const s = memStore();
    const calls = fakeFetch((c) => (c.method === "POST" ? { status: 200, text: ACCESS } : acct()));
    expect(await go(connect("t", { provider: "simplefin", credentials: { setupToken: token } }), s.layer)).toEqual({});
    expect(calls[0]).toMatchObject({ method: "POST" });
    expect(calls[0]!.url.href).toBe("https://bridge.fake/simplefin/claim/ONCE");
    const get = calls[1]!;
    expect(get.url.pathname).toBe("/simplefin/accounts");
    expect(get.url.searchParams.has("start-date")).toBe(true);
    expect(get.headers.authorization).toBe("Basic " + Buffer.from("user1:pa$s").toString("base64"));
    expect(get.url.username).toBe(""); // credentials travel in the header, not the URL
    expect(s.rows().simplefin!.sealed).toBeTruthy();
    expect(JSON.stringify(await go(status("t"), s.layer))).not.toContain("pa%24s");
    const { rows, checks } = rowsOf("simplefin-sync.json");
    expect(rows.map((r) => [r.date, r.amount, r.desc])).toEqual([
      ["2026-10-01", -20.25, "COFFEE"],
      ["2026-10-02", 120.75, "PAYROLL"],
    ]); // the pending hold is left for the sync after it posts
    expect(checks).toMatchObject([{ total: 100.5, parsed: 100.5, balance: true }]);
    expect(inbox("simplefin-sync.json").accounts[0]).toMatchObject({ currency: "USD", balance: 100.5 });
  });

  it("a claimed or unknown token (403) and a malformed one are refused without saving", async () => {
    const s = memStore();
    fakeFetch(() => 403);
    expect((await go(connect("t", { provider: "simplefin", credentials: { setupToken: token } }), s.layer)) as { error: string }).toMatchObject({
      error: expect.stringContaining("already claimed"),
    });
    expect(await go(connect("t", { provider: "simplefin", credentials: { setupToken: "%%%" } }), s.layer)).toEqual({
      error: "That isn't a SimpleFIN setup token",
    });
    expect(s.rows().simplefin).toBeUndefined();
  });

  it("an errors array is shown, the data that did arrive is kept, and 90-day windows cover the first year", async () => {
    const s = memStore();
    let get = 0;
    const calls = fakeFetch((c) => {
      if (c.method === "POST") return { status: 200, text: ACCESS };
      return ++get === 1 ? acct({ errlist: [{ code: "con.auth", msg: "Log in to your bank again" }] }) : { errlist: [], connections: [], accounts: [] };
    });
    const r = await go(connect("t", { provider: "simplefin", credentials: { setupToken: token } }), s.layer);
    expect(r).toEqual({ error: "SimpleFIN: Log in to your bank again" });
    expect(inbox("simplefin-sync.json").accounts[0].txns).toHaveLength(2);
    const gets = calls.filter((c) => c.method === "GET");
    expect(gets.length).toBe(5); // 365 days in windows of at most 90
    for (const g of gets) expect(Number(g.url.searchParams.get("end-date")) - Number(g.url.searchParams.get("start-date"))).toBeLessThanOrEqual(90 * 86400);
    // the next sync asks only for the time since this one
    calls.length = 0;
    await go(sync("t", "simplefin"), s.layer);
    expect(calls).toHaveLength(1);
    expect(inbox("simplefin-sync.json").accounts[0].txns).toHaveLength(2); // history from before the window is kept
  });

  it("a revoked access URL says so", async () => {
    const s = memStore();
    fakeFetch((c) => (c.method === "POST" ? { status: 200, text: ACCESS } : acct()));
    await go(connect("t", { provider: "simplefin", credentials: { setupToken: token } }), s.layer);
    fakeFetch(() => 403);
    expect(await go(sync("t", "simplefin"), s.layer)).toMatchObject({ error: expect.stringContaining("refused the access URL") });
    expect(s.rows().simplefin!.lastError).not.toMatch(/pa%24s|user1/); // the secret stays inside the sealed part
  });
});

describe("Wise", () => {
  const stmt = (txs: unknown[], end: number) => ({ transactions: txs, endOfStatementBalance: { value: end, currency: "EUR" } });
  const tx = (ref: string, v: number, description: string, type = v < 0 ? "DEBIT" : "CREDIT") => ({
    date: "2026-10-05T10:00:00.000Z",
    amount: { value: v, currency: "EUR" },
    type,
    details: { description },
    referenceNumber: ref,
  });
  const route =
    (statement: (c: Call) => unknown) =>
    (c: Call): unknown => {
      const p = c.url.pathname;
      if (p === "/v2/profiles") return [{ id: 7, type: "PERSONAL" }];
      if (p === "/v4/profiles/7/balances")
        return [
          { id: 1, currency: "EUR", type: "STANDARD", amount: { value: 90 } },
          { id: 2, currency: "USD", type: "STANDARD", amount: { value: 50 } },
        ];
      if (p.endsWith("/statement.json")) return statement(c);
      return 404;
    };

  it("keeps what Wise says about the other side: the amount the recipient got, the sender and reference, the fee", async () => {
    const s = memStore();
    const seen: Record<string, number> = {};
    fakeFetch((c) => {
      if (c.url.pathname === "/v1/transfers/55") return { targetValue: 3610, targetCurrency: "ILS", details: { reference: "Oct payout" } };
      return route((c2) => {
        if (seen[c2.url.pathname] || !c2.url.pathname.includes("/balance-statements/1/")) return stmt([], 0);
        seen[c2.url.pathname] = 1;
        return stmt(
          [
            { ...tx("TRANSFER-55", -1004, "Sent money to Example One Zero"), totalFees: { value: 4, currency: "EUR" } },
            {
              ...tx("DEPOSIT-8", 990, "Received money from Example Studio Media LLC"),
              details: { description: "x", senderName: "EXAMPLE STUDIO MEDIA LLC", paymentReference: "DGM 1025" },
            },
          ],
          90,
        );
      })(c);
    });
    expect(await go(connect("t", { provider: "wise", credentials: { wiseToken: "tok-secret-1" } }), s.layer)).toEqual({});
    const parsed = rowsOf("wise-sync.json").rows;
    expect(parsed.map((r) => r.link)).toEqual([
      { ref: "DGM 1025", party: "EXAMPLE STUDIO MEDIA LLC" },
      { to: { amount: 3610, currency: "ILS" }, ref: "Oct payout", party: "Example One Zero", fee: 4, transferId: "TRANSFER-55" },
    ]);
    expect(parsed.map((r) => r.memo)).toEqual(["DGM 1025", "Oct payout"]);
  });

  it("one account per currency balance; a conversion is out of one balance and into the other; balances reconcile", async () => {
    const s = memStore();
    const seen: Record<string, number> = {};
    const usd = (v: number) => ({ amount: { value: v, currency: "USD" } });
    const calls = fakeFetch(
      route((c) => {
        if (seen[c.url.pathname]) return stmt([], 0); // older windows are empty: the walk back stops
        seen[c.url.pathname] = 1;
        return c.url.pathname.includes("/balance-statements/1/")
          ? stmt([tx("CONVERSION-9", -100, "Converted 100 EUR to 108 USD"), tx("TRANSFER-1", 190, "Salary")], 90)
          : {
              transactions: [
                { ...tx("CONVERSION-9", 108, "Converted 100 EUR to 108 USD"), ...usd(108) },
                { ...tx("CARD-1", -58, "Hotel"), ...usd(-58) },
              ],
              endOfStatementBalance: { value: 50, currency: "USD" },
            };
      }),
    );
    expect(await go(connect("t", { provider: "wise", credentials: { wiseToken: "tok-secret-1" } }), s.layer)).toEqual({});
    expect(calls[0]!.headers.authorization).toBe("Bearer tok-secret-1");
    expect((await go(status("t"), s.layer))[0]!.accounts).toEqual(["Wise ••EUR", "Wise ••USD"]);
    const { rows, checks } = rowsOf("wise-sync.json");
    expect(rows.map((r) => [r.account, r.amount, r.desc])).toEqual([
      ["Wise ••EUR", 190, "Salary"],
      ["Wise ••EUR", -100, "Converted 100 EUR to 108 USD"],
      ["Wise ••USD", 108, "Converted 100 EUR to 108 USD"],
      ["Wise ••USD", -58, "Hotel"],
    ]);
    expect(checks.map((k) => [k.label, k.parsed, k.total])).toEqual([
      ["Wise ••EUR", 90, 90],
      ["Wise ••USD", 50, 50],
    ]);
    expect(inbox("wise-sync.json").accounts.map((a: { currency: string }) => a.currency)).toEqual(["EUR", "USD"]);
  });

  it("a 403 on statements AND activities (strong customer authentication) is a clear message that suggests CSV, not a crash", async () => {
    const s = memStore();
    fakeFetch(route(() => ({ status: 403, body: { error: "forbidden" }, headers: { "x-2fa-approval": "abc" } })));
    const r = (await go(connect("t", { provider: "wise", credentials: { wiseToken: "tok-secret-1" } }), s.layer)) as { error: string };
    expect(r.error).toContain("strong customer authentication");
    expect(r.error).toContain("CSV");
    expect(s.rows().wise).toMatchObject({ lastError: r.error }); // saved, with the reason shown on the connection
  });

  it("falls back to Activities + Transfers APIs when balance-statements returns 403 (e.g. Israel profile) and preserves transfer messages", async () => {
    const s = memStore();
    fakeFetch((c) => {
      const p = c.url.pathname;
      if (p === "/v2/profiles") return [{ id: 7, type: "PERSONAL" }];
      if (p === "/v4/profiles/7/balances")
        return [
          { id: 1, currency: "USD", type: "STANDARD", amount: { value: 400 } },
          { id: 2, currency: "ILS", type: "STANDARD", amount: { value: 3720 } },
        ];
      if (p.includes("/balance-statements/")) return { status: 403, body: { error: "sca" }, headers: { "x-2fa-approval": "ott-1" } };
      if (p === "/v1/profiles/7/activities") {
        if (c.url.searchParams.get("nextCursor")) return { cursor: null, activities: [] };
        return {
          cursor: "page-2",
          activities: [
            {
              id: "act-dep-1",
              type: "BALANCE_DEPOSIT",
              title: "<positive>Example Studio Media LLC</positive>",
              description: "Owner draw",
              primaryAmount: "+ 1,400.00 USD",
              secondaryAmount: "",
              status: "COMPLETED",
              createdOn: "2026-10-01T10:00:00Z",
            },
            {
              id: "act-tr-1",
              type: "TRANSFER",
              resource: { type: "TRANSFER", id: "505" },
              title: "<strong>One Zero Bank</strong>",
              description: "Sent",
              primaryAmount: "1,000.00 USD",
              secondaryAmount: "3,720.00 ILS",
              status: "COMPLETED",
              createdOn: "2026-10-02T12:00:00Z",
            },
          ],
        };
      }
      if (p === "/v1/transfers") {
        return [
          {
            id: 505,
            sourceCurrency: "USD",
            sourceValue: 1000,
            targetCurrency: "ILS",
            targetValue: 3720,
            rate: 3.72,
            details: { reference: "October IL transfer" },
          },
        ];
      }
      return 404;
    });
    expect(await go(connect("t", { provider: "wise", credentials: { wiseToken: "tok-il-1" } }), s.layer)).toEqual({});
    const { rows } = rowsOf("wise-sync.json");
    expect(rows.map((r) => [r.account, r.amount, r.desc, r.memo])).toEqual([
      ["Wise ••USD", 1400, "Example Studio Media LLC", "Owner draw"],
      ["Wise ••USD", -1000, "One Zero Bank", "October IL transfer · Sent · fx=1000_USD->3720_ILS rate=3.72"],
    ]);
    expect(rows[1]!.link).toMatchObject({
      to: { amount: 3720, currency: "ILS" },
      ref: "October IL transfer",
      transferId: "TRANSFER-505",
    });
  });

  it("requests type=FLAT statements, splits Wise FLAT fee rows without false TransferLinks, and preserves exchangeDetails", async () => {
    const s = memStore();
    const seen: Record<string, number> = {};
    const calls = fakeFetch((c) => {
      if (c.url.pathname === "/v1/transfers/88") return { targetValue: 3720, targetCurrency: "ILS", details: { reference: "Wise FLAT wire" } };
      if (c.url.pathname === "/v1/delivery-estimates/88") return { estimatedDeliveryDate: "2026-10-08T12:00:00Z" };
      return route((c2) => {
        if (seen[c2.url.pathname] || !c2.url.pathname.includes("/balance-statements/1/")) return stmt([], 0);
        seen[c2.url.pathname] = 1;
        return stmt(
          [
            {
              ...tx("TRANSFER-88", -1000, "Sent money to One Zero"),
              totalFees: { value: 0, currency: "EUR" },
              exchangeDetails: { fromAmount: { value: 1000, currency: "EUR" }, toAmount: { value: 3720, currency: "ILS" }, rate: 3.72 },
            },
            {
              ...tx("TRANSFER-88", -4.5, "Wise Charges for: TRANSFER-88", "DEBIT"),
              details: { type: "FEE", description: "Wise Charges for: TRANSFER-88" },
            },
            {
              ...tx("CONVERSION-12", -200, "Converted 200 EUR to 216 USD"),
              exchangeDetails: { fromAmount: { value: 200, currency: "EUR" }, toAmount: { value: 216, currency: "USD" }, rate: 1.08 },
            },
          ],
          -1204.5,
        );
      })(c);
    });

    expect(await go(connect("t", { provider: "wise", credentials: { wiseToken: "tok-flat-1" } }), s.layer)).toEqual({});
    const stmtCalls = calls.filter((c) => c.url.pathname.endsWith("/statement.json"));
    expect(stmtCalls.length).toBeGreaterThan(0);
    for (const sc of stmtCalls) expect(sc.url.searchParams.get("type")).toBe("FLAT");

    // Transfer lookup called only ONCE for the principal row, NEVER for the FLAT fee row
    expect(calls.filter((c) => c.url.pathname === "/v1/transfers/88")).toHaveLength(1);

    const { rows, checks } = rowsOf("wise-sync.json");
    // Sibling `type=FLAT` fee row (-4.5 for TRANSFER-88) is folded into parent `link.fee` AND retained as an unlinked fee row
    // so bank fees stay on P&L and the account balance reconciles cleanly (-1000 + -4.5 + -200 = -1204.5).
    expect(rows.map((r) => [r.amount, r.desc, r.link ?? null])).toEqual([
      [
        -1000,
        "Sent money to One Zero",
        {
          to: { amount: 3720, currency: "ILS" },
          ref: "Wise FLAT wire",
          party: "One Zero",
          fee: 4.5,
          eta: "2026-10-08",
          transferId: "TRANSFER-88",
          descriptor: "WISE",
        },
      ],
      [-200, "Converted 200 EUR to 216 USD", { to: { amount: 216, currency: "USD" }, transferId: "CONVERSION-12" }],
      [-4.5, "Wise Charges for: TRANSFER-88", null],
    ]);
    const eurCheck = checks.find((c) => c.total === -1204.5);
    expect(eurCheck).toBeDefined();
    expect(eurCheck!.parsed).toBe(-1204.5);
    expect(eurCheck!.balance).toBe(true);
    expect(inbox("wise-sync.json").accounts[0].txns[0].exchangeRate).toBe(3.72);
    expect(inbox("wise-sync.json").accounts[0].txns[1].exchangeRate).toBe(1.08);
    expect(rows[0]!.memo).toContain("Wise FLAT wire · fx=1000_EUR->3720_ILS");
    expect(rows[0]!.memo).toContain("rate=3.72");
    expect(rows[1]!.memo).toContain("rate=1.08");
  });

  it("ignores isolated 404 delivery estimates, preserves standalone un-folded fee rows, and trips breaker after 3 consecutive 5xx errors", async () => {
    const s = memStore();
    const seen: Record<string, number> = {};
    const calls = fakeFetch((c) => {
      if (c.url.pathname === "/v1/transfers/101") return { targetValue: 100, targetCurrency: "ILS", details: { reference: "R1" } };
      if (c.url.pathname === "/v1/delivery-estimates/101") return 404; // isolated 404 must NOT stop later estimates
      if (c.url.pathname === "/v1/transfers/102") return { targetValue: 200, targetCurrency: "ILS", details: { reference: "R2" } };
      if (c.url.pathname === "/v1/delivery-estimates/102") return { estimatedDeliveryDate: "2026-10-09T00:00:00Z" };
      if (/^\/v1\/transfers\/(201|202|203|204)$/.test(c.url.pathname)) return 500;
      return route((c2) => {
        if (seen[c2.url.pathname] || !c2.url.pathname.includes("/balance-statements/1/")) return stmt([], 0);
        seen[c2.url.pathname] = 1;
        return stmt(
          [
            tx("TRANSFER-101", -10, "Sent money to A"),
            tx("TRANSFER-102", -20, "Sent money to B"),
            tx("TRANSFER-201", -1, "Sent money to C"),
            tx("TRANSFER-202", -2, "Sent money to D"),
            tx("TRANSFER-203", -3, "Sent money to E"),
            tx("TRANSFER-204", -4, "Sent money to F"),
            { ...tx("FEE-ORPHAN", -1.5, "Monthly Fee", "DEBIT"), details: { type: "FEE", description: "Monthly Fee" } },
          ],
          -41.5,
        );
      })(c);
    });
    expect(await go(connect("t", { provider: "wise", credentials: { wiseToken: "tok-breaker" } }), s.layer)).toEqual({});
    expect(calls.filter((c) => c.url.pathname === "/v1/delivery-estimates/102")).toHaveLength(1);
    expect(calls.filter((c) => c.url.pathname === "/v1/transfers/201")).toHaveLength(0); // sorted -20, -10, -4, -3, -2, -1: tripped after 204, 203, 202
    const { rows } = rowsOf("wise-sync.json");
    expect(rows.find((r) => r.desc === "Sent money to B")?.link?.eta).toBe("2026-10-09");
    expect(rows.find((r) => r.desc === "Monthly Fee")?.amount).toBe(-1.5); // un-folded standalone fee preserved
  });

  it("a refused token is rejected before anything is saved", async () => {
    const s = memStore();
    fakeFetch(() => 401);
    expect(await go(connect("t", { provider: "wise", credentials: { wiseToken: "bad" } }), s.layer)).toEqual({
      error: "Wise refused the API token. Check it's an active personal token.",
    });
    expect(s.rows().wise).toBeUndefined();
  });

  it("activities fallback handles on-demand transfer lookup, inbound cross-currency credits, single-leg card debits, signed conversions, and non-colliding refunds", async () => {
    const s = memStore();
    const calls = fakeFetch((c) => {
      const p = c.url.pathname;
      if (p === "/v2/profiles") return [{ id: 7, type: "PERSONAL" }];
      if (p === "/v4/profiles/7/balances")
        return [
          { id: 1, currency: "USD", type: "STANDARD", amount: { value: 100 } },
          { id: 2, currency: "EUR", type: "STANDARD", amount: { value: 200 } },
        ];
      if (p.includes("/balance-statements/")) return 403;
      if (p === "/v1/profiles/7/activities") {
        if (c.url.searchParams.get("nextCursor")) return { cursor: null, activities: [] };
        return {
          activities: [
            // 1. Incoming cross-currency transfer NOT in batch /v1/transfers -> fetched on demand; must book +tgtVal in tgtCur (EUR)
            {
              id: "act-in-1",
              type: "TRANSFER",
              resource: { type: "TRANSFER", id: "900" },
              title: "<positive>Client Wire</positive>",
              primaryAmount: "+ 100.00 EUR",
              secondaryAmount: "108.00 USD",
              status: "COMPLETED",
              createdOn: "2026-10-01T10:00:00Z",
            },
            // 2. Card purchase in EUR funded from USD -> must book -sAmt (-11.00 USD), NO link.to
            {
              id: "act-card-1",
              type: "CARD_PAYMENT",
              title: "Coffee Shop",
              primaryAmount: "10.00 EUR",
              secondaryAmount: "11.00 USD",
              status: "COMPLETED",
              createdOn: "2026-10-02T10:00:00Z",
            },
            // 3. Conversion with explicit negative primaryAmount -> out of EUR, into USD
            {
              id: "act-conv-1",
              type: "INTERBALANCE",
              title: "<negative>Converted EUR to USD</negative>",
              primaryAmount: "- 50.00 EUR",
              secondaryAmount: "+ 54.00 USD",
              status: "COMPLETED",
              createdOn: "2026-10-03T10:00:00Z",
            },
            // 4. Outbound transfer + refund referencing the same resId 777 -> distinct IDs, refund keeps its actual amount
            {
              id: "act-tr-777",
              type: "TRANSFER",
              resource: { type: "TRANSFER", id: "777" },
              title: "Sent money to Vendor",
              primaryAmount: "80.00 USD",
              status: "COMPLETED",
              createdOn: "2026-10-04T10:00:00Z",
            },
            {
              id: "act-ref-777",
              type: "FEE_REFUND",
              resource: { type: "TRANSFER", id: "777" },
              title: "<positive>Fee refund</positive>",
              primaryAmount: "+ 3.50 USD",
              status: "COMPLETED",
              createdOn: "2026-10-05T10:00:00Z",
            },
            // 5. Outbound FX transfer with quoteUuid -> exact quote fee via /v3/profiles/7/quotes/q-778
            {
              id: "act-tr-778",
              type: "TRANSFER",
              resource: { type: "TRANSFER", id: "778" },
              title: "Sent money to One Zero Quote",
              primaryAmount: "1000.00 USD",
              secondaryAmount: "3550.00 ILS",
              status: "COMPLETED",
              createdOn: "2026-10-06T10:00:00Z",
            },
            // 6. Outbound FX transfer without quoteUuid -> algebraic fee fallback (1000 - 3580 / 3.60 = 5.56)
            {
              id: "act-tr-779",
              type: "TRANSFER",
              resource: { type: "TRANSFER", id: "779" },
              title: "Sent money to One Zero Alg",
              primaryAmount: "1000.00 USD",
              secondaryAmount: "3580.00 ILS",
              status: "COMPLETED",
              createdOn: "2026-10-07T10:00:00Z",
            },
            // 7. Inbound ACH balance deposit (no '+' sign or <positive> tag on title) -> must book POSITIVE +412 USD
            {
              id: "act-dep-780",
              type: "BALANCE_DEPOSIT",
              resource: { type: "TRANSFER", id: "780" },
              title: "EXAMPLE STUDIO MEDI",
              description: "Added",
              primaryAmount: "412.00 USD",
              status: "COMPLETED",
              createdOn: "2026-10-08T10:00:00Z",
            },
          ],
        };
      }
      if (p === "/v1/transfers") {
        return [
          { id: 777, sourceCurrency: "USD", sourceValue: 80, targetCurrency: "USD", targetValue: 80, details: { reference: "INV-7" } },
          {
            id: 778,
            quoteUuid: "q-778",
            sourceCurrency: "USD",
            sourceValue: 1000,
            targetCurrency: "ILS",
            targetValue: 3550,
            rate: 3.573,
            details: { reference: "WISE-IL-778" },
          },
          {
            id: 779,
            sourceCurrency: "USD",
            sourceValue: 1000,
            targetCurrency: "ILS",
            targetValue: 3580,
            rate: 3.6,
            details: { reference: "WISE-IL-779" },
          },
          { id: 780, sourceCurrency: "USD", sourceValue: 412, targetCurrency: "USD", targetValue: 412, rate: 1, details: { reference: "PAYMENT" } },
        ];
      }
      if (p === "/v3/profiles/7/quotes/q-778") {
        return {
          paymentOptions: [
            { payIn: "BANK_TRANSFER", disabled: false, fee: { total: 9.99 } },
            { payIn: "BALANCE", disabled: false, fee: { total: 6.45 } },
          ],
        };
      }
      if (p === "/v1/transfers/900") {
        return { id: 900, sourceCurrency: "USD", sourceValue: 108, targetCurrency: "EUR", targetValue: 100, rate: 0.9259, details: { reference: "IN-900" } };
      }
      return 404;
    });
    expect(await go(connect("t", { provider: "wise", credentials: { wiseToken: "tok-act" } }), s.layer)).toEqual({});
    const batchCall = calls.find((c) => c.url.pathname === "/v1/transfers")!;
    expect(batchCall.url.searchParams.get("createdDateStart")).toMatch(/^2026-09-24/);
    expect(calls.filter((c) => c.url.pathname === "/v1/transfers/900")).toHaveLength(1);
    expect(calls.filter((c) => c.url.pathname === "/v3/profiles/7/quotes/q-778")).toHaveLength(1);
    const { rows } = rowsOf("wise-sync.json");
    const wireIn = rows.find((r) => r.desc === "Client Wire")!;
    expect([wireIn.account, wireIn.amount]).toEqual(["Wise ••EUR", 100]);
    const card = rows.find((r) => r.desc === "Coffee Shop")!;
    expect([card.account, card.amount, card.link?.to]).toEqual(["Wise ••USD", -11, undefined]);
    const convRows = rows.filter((r) => r.desc === "Converted EUR to USD");
    expect(convRows.map((r) => [r.account, r.amount]).sort()).toEqual([
      ["Wise ••EUR", -50],
      ["Wise ••USD", 54],
    ]);
    const refundRow = rows.find((r) => r.desc === "Fee refund")!;
    expect(refundRow.link?.transferId).toBeUndefined();
    const quoteRow = rows.find((r) => r.desc === "Sent money to One Zero Quote")!;
    expect(quoteRow.link?.fee).toBe(6.45);
    expect(quoteRow.link?.transferId).toBe("TRANSFER-778");
    expect(quoteRow.memo).toContain("fee=6.45_USD");
    const algRow = rows.find((r) => r.desc === "Sent money to One Zero Alg")!;
    expect(algRow.link?.fee).toBe(5.56);
    expect(algRow.memo).toContain("fee=5.56_USD");
    const depRow = rows.find((r) => r.desc === "EXAMPLE STUDIO MEDI")!;
    expect([depRow.account, depRow.amount]).toEqual(["Wise ••USD", 412]);
    const out777 = inbox("wise-sync.json")
      .accounts.flatMap((a: { txns: { identifier: string; chargedAmount: number }[] }) => a.txns)
      .filter((t: { description?: string }) => t.description === "Sent money to Vendor" || t.description === "Fee refund");
    expect(out777.map((t: { identifier: string; chargedAmount: number }) => [t.identifier, t.chargedAmount])).toEqual([
      ["TRANSFER-777", -80],
      ["TRANSFER-777#fee_refund-act-ref-777", 3.5],
    ]);
  });

  it("emits sibling unlinked Wise transfer fee rows for balance-funded net transfers so account balance reconciles to 0.00", async () => {
    const s = memStore();
    fakeFetch((c) => {
      const p = c.url.pathname;
      if (p === "/v2/profiles") return [{ id: 7, type: "personal" }];
      if (p === "/v4/profiles/7/balances") {
        return [
          { id: 10, currency: "ILS", amount: { value: 0, currency: "ILS" } },
          { id: 11, currency: "USD", amount: { value: 0, currency: "USD" } },
        ];
      }
      if (p.includes("/statement.json")) return { status: 403, body: { error: "SCA" } };
      if (p === "/v1/profiles/7/activities") {
        return {
          activities: [
            {
              id: "a-in-ils",
              type: "BALANCE_DEPOSIT",
              resource: { type: "TRANSFER", id: "901" },
              title: "To ILS",
              description: "Added",
              primaryAmount: "+85.00 ILS",
              status: "COMPLETED",
              createdOn: "2026-10-01T10:00:00Z",
            },
            {
              id: "a-out-ils",
              type: "TRANSFER",
              resource: { type: "TRANSFER", id: "902" },
              title: "Sent money to Daniel",
              description: "Sent",
              primaryAmount: "76.14 ILS",
              status: "COMPLETED",
              createdOn: "2026-10-02T10:00:00Z",
            },
            {
              id: "a-in-usd",
              type: "BALANCE_DEPOSIT",
              resource: { type: "TRANSFER", id: "903" },
              title: "EXAMPLE STUDIO MEDI",
              description: "Added",
              primaryAmount: "100.00 USD",
              status: "COMPLETED",
              createdOn: "2026-10-03T10:00:00Z",
            },
            {
              id: "a-out-usd",
              type: "TRANSFER",
              resource: { type: "TRANSFER", id: "904" },
              title: "Sent money to Daniel",
              description: "Sent",
              primaryAmount: "96.69 USD",
              secondaryAmount: "291.29 ILS",
              status: "COMPLETED",
              createdOn: "2026-10-04T10:00:00Z",
            },
          ],
        };
      }
      if (p === "/v1/transfers") {
        return [
          { id: 901, sourceCurrency: "ILS", sourceValue: 85, targetCurrency: "ILS", targetValue: 85, rate: 1, details: { reference: "ADD" } },
          {
            id: 902,
            quoteUuid: "q-902",
            sourceCurrency: "ILS",
            sourceValue: 76.14,
            targetCurrency: "ILS",
            targetValue: 76.14,
            rate: 1,
            details: { reference: "SEND-ILS" },
          },
          { id: 903, sourceCurrency: "USD", sourceValue: 100, targetCurrency: "USD", targetValue: 100, rate: 1, details: { reference: "ACH" } },
          {
            id: 904,
            quoteUuid: "q-904",
            sourceCurrency: "USD",
            sourceValue: 96.69,
            targetCurrency: "ILS",
            targetValue: 291.29,
            rate: 3.0126,
            details: { reference: "SEND-USD" },
          },
        ];
      }
      if (p === "/v3/profiles/7/quotes/q-902") return { paymentOptions: [{ payIn: "BALANCE", disabled: false, fee: { total: 8.86 } }] };
      if (p === "/v3/profiles/7/quotes/q-904") return { paymentOptions: [{ payIn: "BALANCE", disabled: false, fee: { total: 3.31 } }] };
      return 404;
    });
    expect(await go(connect("t", { provider: "wise", credentials: { wiseToken: "tok-fee" } }), s.layer)).toEqual({});
    const { rows, checks } = rowsOf("wise-sync.json");
    const feeRows = rows.filter((r) => r.desc === "Wise transfer fee");
    expect(feeRows.map((r) => [r.account, r.amount, r.link ?? null])).toEqual([
      ["Wise ••ILS", -8.86, null],
      ["Wise ••USD", -3.31, null],
    ]);
    // Both Wise accounts reconcile to exact 0.00!
    for (const ch of checks) {
      expect(ch.parsed).toBe(0);
      expect(ch.total).toBe(0);
    }
  });

  it("wiseSync signs x-2fa-approval with RSA-SHA256 when privateKey is supplied, retries 429, and keeps history older than the sync window", async () => {
    const { privateKey, publicKey } = generateKeyPairSync("rsa", {
      modulusLength: 2048,
      privateKeyEncoding: { type: "pkcs8", format: "pem" },
      publicKeyEncoding: { type: "spki", format: "pem" },
    });
    fs.mkdirSync(path.join(dir, "inbox"), { recursive: true });
    fs.writeFileSync(
      path.join(dir, "inbox", "wise-sync.json"),
      JSON.stringify({
        source: "scraper",
        companyId: "wise",
        accounts: [
          {
            accountNumber: "EUR",
            currency: "EUR",
            balance: 0,
            txns: [{ date: "2018-01-01", chargedAmount: 42, chargedCurrency: "EUR", description: "Ancient", identifier: "OLD-1", status: "completed" }],
          },
        ],
      }),
    );
    const s = memStore();
    let retried429 = false;
    let verifiedSig = false;
    fakeFetch((c) => {
      if (c.url.pathname === "/v2/profiles") {
        if (!retried429) {
          retried429 = true;
          return { status: 429, body: {}, headers: { "retry-after": "0" } };
        }
        return [{ id: 7, type: "PERSONAL" }];
      }
      if (c.url.pathname === "/v4/profiles/7/balances") return [{ id: 1, currency: "EUR", type: "STANDARD", amount: { value: 52 } }];
      if (c.url.pathname.endsWith("/statement.json")) {
        const sig = c.headers["x-signature"];
        const ott = c.headers["x-2fa-approval"];
        if (!sig || !ott) return { status: 403, body: {}, headers: { "x-2fa-approval": "challenge-42" } };
        verifiedSig = createVerify("RSA-SHA256").update(ott).verify(createPublicKey(publicKey), Buffer.from(sig, "base64"));
        return stmt([tx("NEW-1", 10, "Recent")], 52);
      }
      return 404;
    });
    expect(await go(connect("t", { provider: "wise", credentials: { wiseToken: "tok-sca", privateKey } }), s.layer)).toEqual({});
    expect(retried429).toBe(true);
    expect(verifiedSig).toBe(true);
    const txns = inbox("wise-sync.json").accounts[0].txns as { identifier: string }[];
    expect(txns.map((t) => t.identifier)).toContain("OLD-1");
    expect(txns.map((t) => t.identifier)).toContain("NEW-1");
  });
});

describe("Stripe rolling lookback", () => {
  afterEach(() => {
    delete process.env.OPENBOOKS_STRIPE_API;
  });
  it("re-reads 30-day rolling balance transactions and non-final payouts so bt.payout and payout.status converge", async () => {
    const nowS = Math.floor(Date.now() / 1000);
    const recentCreated = nowS - 2 * 86400;
    const oldCreated = nowS - 90 * 86400;
    fs.mkdirSync(path.join(dir, "inbox"), { recursive: true });
    fs.writeFileSync(
      path.join(dir, "inbox", "stripe-sync.json"),
      JSON.stringify({
        source: "stripe",
        transactions: [
          { id: "txn_recent", amount: 5000, fee: 0, net: 5000, currency: "usd", created: recentCreated, type: "charge" },
          { id: "txn_old", amount: 1000, fee: 0, net: 1000, currency: "usd", created: oldCreated, type: "charge" },
        ],
        payouts: [
          { id: "po_pend", object: "payout", amount: 5000, currency: "usd", created: oldCreated, arrival_date: oldCreated + 86400, status: "in_transit" },
        ],
      }),
    );
    const s = memStore();
    process.env.OPENBOOKS_STRIPE_API = "https://stripe.fake/v1";
    const calls = fakeFetch((c) => {
      if (c.url.pathname === "/v1/balance") return { available: [], pending: [] };
      if (c.url.pathname === "/v1/balance_transactions") {
        if (!c.url.searchParams.get("starting_after")) {
          return {
            has_more: true,
            data: [{ id: "txn_recent", amount: 5000, fee: 0, net: 5000, currency: "usd", created: recentCreated, type: "charge", payout: "po_pend" }],
          };
        }
        return {
          has_more: false,
          data: [{ id: "txn_old", amount: 1000, fee: 0, net: 1000, currency: "usd", created: oldCreated, type: "charge" }],
        };
      }
      if (c.url.pathname === "/v1/payouts") {
        return {
          has_more: false,
          data: [{ id: "po_pend", object: "payout", amount: 5000, currency: "usd", created: oldCreated, arrival_date: oldCreated + 86400, status: "paid" }],
        };
      }
      return 404;
    });
    expect(await go(connect("t", { provider: "stripe", credentials: { stripeKey: "rk_live_test" } }), s.layer)).toEqual({});
    expect(calls.filter((c) => c.url.pathname === "/v1/balance_transactions").length).toBeGreaterThanOrEqual(2);
    const saved = inbox("stripe-sync.json");
    expect(saved.transactions.find((t: { id: string }) => t.id === "txn_recent").payout).toBe("po_pend");
    expect(saved.payouts.find((p: { id: string }) => p.id === "po_pend").status).toBe("paid");
  });
});

describe("Enable Banking", () => {
  const { privateKey, publicKey } = generateKeyPairSync("rsa", {
    modulusLength: 2048,
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
    publicKeyEncoding: { type: "spki", format: "pem" },
  });
  const ORIGIN = "http://127.0.0.1:8787";
  const creds = { appId: "app-1", privateKey, country: "FI", bank: "Nordea" };
  const btx = (id: string, amount: string, ind: "DBIT" | "CRDT", extra: Record<string, unknown> = {}) => ({
    entry_reference: id,
    transaction_amount: { amount, currency: "EUR" },
    credit_debit_indicator: ind,
    booking_date: "2026-10-03",
    remittance_information: ["Invoice 7"],
    ...extra,
  });
  const route = (c: Call): unknown => {
    const p = c.url.pathname;
    if (p === "/aspsps") return { aspsps: [{ name: "Nordea", country: "FI", maximum_consent_validity: 15552000 }] };
    if (p === "/auth") return { url: "https://nordea.fake/login?x=1", authorization_id: "a1" };
    if (p === "/sessions")
      return {
        session_id: "sess-1",
        accounts: [{ uid: "uid-1", account_id: { iban: "FI2112345600000785" }, currency: "EUR" }],
        access: { valid_until: "2027-04-01T00:00:00Z" },
      };
    if (p === "/accounts/uid-1/balances")
      return {
        balances: [
          { balance_type: "ITAV", balance_amount: { amount: "999", currency: "EUR" } },
          { balance_type: "CLBD", balance_amount: { amount: "70.00", currency: "EUR" } },
        ],
      };
    if (p === "/accounts/uid-1/transactions")
      return c.url.searchParams.get("continuation_key") === "k1"
        ? { transactions: [btx("e3", "100.00", "CRDT", { debtor: { name: "ACME OY" } })], continuation_key: null }
        : {
            transactions: [btx("e1", "20.00", "DBIT", { creditor: { name: "Cafe" } }), btx("e2", "10.00", "DBIT", { remittance_information: [] })],
            continuation_key: "k1",
          };
    return 404;
  };

  it("signs RS256 JWTs with kid = app id that verify against the public key", () => {
    const jwt = ebJwt("app-1", privateKey, 1_700_000_000);
    const [h, p, sig] = jwt.split(".") as [string, string, string];
    expect(JSON.parse(Buffer.from(h, "base64url").toString())).toEqual({ typ: "JWT", alg: "RS256", kid: "app-1" });
    expect(JSON.parse(Buffer.from(p, "base64url").toString())).toEqual({
      iss: "enablebanking.com",
      aud: "api.enablebanking.com",
      iat: 1_700_000_000,
      exp: 1_700_003_600,
    });
    expect(createVerify("RSA-SHA256").update(`${h}.${p}`).verify(createPublicKey(publicKey), Buffer.from(sig, "base64url"))).toBe(true);
    expect(() => ebJwt("app-1", "not a key")).toThrow();
  });

  it("authorizes at the bank, finishes at the callback, and pages transactions by continuation key", async () => {
    const s = memStore();
    const calls = fakeFetch(route);
    expect(await go(connect("t", { provider: "enablebanking", credentials: creds }), s.layer)).toMatchObject({ error: expect.stringContaining("127.0.0.1") });
    expect(await go(connect("t", { provider: "enablebanking", credentials: { ...creds, bank: "Nope" }, origin: ORIGIN }), s.layer)).toMatchObject({
      error: expect.stringContaining("No bank called"),
    });
    expect(await go(connect("t", { provider: "enablebanking", credentials: creds, origin: ORIGIN }), s.layer)).toEqual({});
    const auth = calls.find((c) => c.url.pathname === "/auth")!;
    expect(auth.body).toMatchObject({
      aspsp: { name: "Nordea", country: "FI" },
      redirect_url: ORIGIN + "/api/enablebanking/callback",
      psu_type: "personal",
    });
    expect(auth.headers.authorization).toMatch(/^Bearer [\w-]+\.[\w-]+\.[\w-]+$/);
    const until = Date.parse((auth.body as { access: { valid_until: string } }).access.valid_until);
    expect(until - Date.now()).toBeLessThanOrEqual(15552000 * 1000); // never past the bank's own limit
    const st = (await go(status("t"), s.layer))[0]!;
    expect(st).toMatchObject({ connected: false, pending: true, authUrl: "https://nordea.fake/login?x=1" });
    expect(JSON.stringify(st)).not.toContain("PRIVATE KEY");

    const state = (auth.body as { state: string }).state;
    expect(await go(enableBankingCallback("t", { state: state + "x", code: "c" }), s.layer)).toMatchObject({
      error: expect.stringContaining("isn't one OpenBooks started"),
    });
    expect(await go(enableBankingCallback("t", { state, code: "the-code" }), s.layer)).toEqual({});
    expect(calls.find((c) => c.url.pathname === "/sessions")!.body).toEqual({ code: "the-code" });
    expect(await go(enableBankingCallback("t", { state, code: "again" }), s.layer)).toMatchObject({ error: expect.stringContaining("already used") });

    const after = (await go(status("t"), s.layer))[0]!;
    expect(after).toMatchObject({ connected: true, pending: false, expiresAt: "2027-04-01T00:00:00Z", accounts: ["Enable Banking ••0785"] });
    expect(after.authUrl).toBeUndefined();
    const txCalls = calls.filter((c) => c.url.pathname.endsWith("/transactions"));
    expect(txCalls.map((c) => c.url.searchParams.get("continuation_key"))).toEqual([null, "k1"]);
    expect(txCalls[0]!.url.searchParams.get("transaction_status")).toBe("BOOK");
    const { rows, checks } = rowsOf("enablebanking-sync.json");
    expect(rows.map((r) => [r.amount, r.desc, r.memo])).toEqual([
      [-20, "Cafe", "Invoice 7"],
      [-10, "Bank transaction", ""], // no counterparty and no remittance text
      [100, "ACME OY", "Invoice 7"],
    ]);
    expect(checks).toMatchObject([{ total: 70, parsed: 70, balance: true }]); // the closing booked balance, not the available one
  });

  it("an expired consent says to reconnect, and reconnecting starts a new authorization with the saved app", async () => {
    const s = memStore();
    const calls = fakeFetch(route);
    await go(connect("t", { provider: "enablebanking", credentials: creds, origin: ORIGIN }), s.layer);
    const state = (calls.find((c) => c.url.pathname === "/auth")!.body as { state: string }).state;
    await go(enableBankingCallback("t", { state, code: "c" }), s.layer);
    const row = structuredClone(s.rows());
    const sealed = JSON.parse(row.enablebanking!.sealed as string);
    sealed.secret.validUntil = "2020-01-01T00:00:00Z";
    row.enablebanking!.sealed = JSON.stringify(sealed);
    s.rows()["enablebanking"] = row.enablebanking!;
    expect(await go(sync("t", "enablebanking"), s.layer)).toEqual({ error: "The bank consent has expired. Reconnect to keep syncing." });
    calls.length = 0;
    expect(await go(connect("t", { provider: "enablebanking", reconnect: true, origin: ORIGIN }), s.layer)).toEqual({});
    expect(Object.keys(s.rows())).toEqual(["enablebanking"]); // same connection, not an "enablebanking:2"
    expect(calls.find((c) => c.url.pathname === "/auth")).toBeTruthy();
  });
});
