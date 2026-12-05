import { expect, test } from "vite-plus/test";
import { bankFees, burn, cashAt, cashDelta, cashFlow, margins, pctLabel, spendVsNormal, type InsightRow } from "./insights.ts";

const tx = (date: string, amount: number, category = "expense:software", account = "Checking") => ({ date, amount, category, account });

test("cash flow: counts real inflows and outflows across bank and card accounts once, excluding internal transfers and owner movements", () => {
  const ts = [
    tx("2026-01-05", 1000, "revenue:sales"),
    tx("2026-01-06", -300),
    tx("2026-01-07", -50, "expense:meals", "Visa Credit Card"),
    tx("2026-01-20", -200, "transfer:internal"),
    tx("2026-01-20", 200, "transfer:internal", "Visa Credit Card"),
    tx("2026-01-21", 5000, "equity:owner"),
    tx("2026-01-22", -400, "own:transfer"),
    tx("2026-01-23", 900, "personal:family"),
    tx("2026-01-24", 2000, "loan:bank"),
  ];
  expect(cashFlow(ts)).toEqual({ in: 1000, out: 350, net: 650 });
  expect(cashAt(ts, "2026-01-06")).toBe(700);
  expect(cashAt(ts, "2026-12-31")).toBe(8000);
});

test("delta: percent of the prior, the plain difference when the prior is 0", () => {
  expect(cashDelta(150, 100)).toEqual({ kind: "pct", value: 50 });
  expect(cashDelta(-50, -100)).toEqual({ kind: "pct", value: 50 }); // lost less: up 50%
  expect(cashDelta(80, 0)).toEqual({ kind: "abs", value: 80 });
  expect(cashDelta(0, 0)).toBeNull();
});

// 10k cash on 2025-12-31, then Jan..Apr 2026
const base = [tx("2025-12-31", 10000, "equity:owner")];
const month = (ym: string, net: number) => [tx(`${ym}-10`, net)];

test("burn: average of the last 3 complete months, runway = floor(cash at month end / burn)", () => {
  const ts = [...base, ...month("2026-01", -3000), ...month("2026-02", -1000), ...month("2026-03", -2000), ...month("2026-04", -9999)]; // April is in progress
  const b = burn(ts, "2026-04-15")!;
  expect(b).toMatchObject({ kind: "burn", avg: -2000, cash: 4000, runway: 2, coverage: null, months: ["2026-01", "2026-03"] });
  // floor, not round
  expect(burn([...base, ...month("2026-01", -3000), ...month("2026-02", -3000), ...month("2026-03", -3000)], "2026-04-02")!.runway).toBe(0); // cash 1000, burn 3000
  expect(burn([...base, ...month("2026-01", -1000), ...month("2026-02", -1000), ...month("2026-03", -1000)], "2026-04-02")!.runway).toBe(7); // 7000 / 1000
  expect(burn([...base, ...month("2026-01", -1000), ...month("2026-02", -1000), ...month("2026-03", -1500)], "2026-04-02")!.runway).toBe(5); // 6500 / 1166.67 = 5.57: floor, not round
});

test("burn: needs three months of history, a non-zero average, and treats negative cash as no runway", () => {
  const three = [...month("2026-01", -3000), ...month("2026-02", -1000), ...month("2026-03", -2000)];
  expect(burn(three, "2026-04-15")).toBeNull(); // first transaction is Jan 10, after the window opens on Jan 1
  expect(burn([tx("2026-01-01", 0), ...three], "2026-04-15")).not.toBeNull(); // history reaches the first day of the window
  expect(burn([tx("2025-12-01", 5), ...month("2026-01", 0), ...month("2026-02", 0), ...month("2026-03", 0)], "2026-04-15")).toBeNull(); // average exactly 0
  expect(burn([], "2026-04-15")).toBeNull();
  expect(burn([tx("2025-12-01", 1), ...three], "2026-04-15")!.cash).toBe(-5999); // overdrawn
  expect(burn([tx("2025-12-01", 1), ...three], "2026-04-15")!.runway).toBe(0);
  // January: the window is Oct-Dec of the year before
  expect(burn([tx("2025-09-01", 100), ...month("2025-10", -300), ...month("2025-11", -300), ...month("2025-12", -300)], "2026-01-05")).toMatchObject({
    avg: -300,
    months: ["2025-10", "2025-12"],
  });
});

test("build rate: positive average gives coverage = cash / average monthly expenses, no runway", () => {
  const ts = [
    tx("2025-12-01", 600, "equity:owner"),
    ...["2026-01", "2026-02", "2026-03"].flatMap((m) => [tx(`${m}-02`, 3000, "revenue:sales"), tx(`${m}-12`, -1000)]), // +2000 net, 1000 expenses a month
  ];
  const b = burn(ts, "2026-04-10")!;
  expect(b).toMatchObject({ kind: "build", avg: 2000, cash: 6600, runway: null, coverage: 6 });
  expect(burn([tx("2025-12-01", 1), ...["2026-01", "2026-02", "2026-03"].map((m) => tx(`${m}-02`, 500, "revenue:sales"))], "2026-04-10")!.coverage).toBeNull(); // no expenses
});

test("margins: only with revenue; net margin + expense ratio = 100; labels round, <1% for tiny", () => {
  expect(margins(0, 50)).toBeNull();
  expect(margins(-10, 0)).toBeNull();
  const m = margins(2000, 500)!;
  expect(m).toEqual({ net: 75, expenseRatio: 25 });
  expect(margins(1000, 1500)).toEqual({ net: -50, expenseRatio: 150 }); // loss
  expect(margins(1000, 0)).toEqual({ net: 100, expenseRatio: 0 });
  expect([pctLabel(75), pctLabel(0.4), pctLabel(0), pctLabel(-50), pctLabel(99.6), pctLabel(-0.2)]).toEqual(["75%", "<1%", "0%", "-50%", "100%", "0%"]);
});

test("spending against its own normal: average of the prior periods the books reach, null change without history", () => {
  const r = (date: string, amount: number, category = "expense:software") => ({ date, amount, category, account: "Bank" });
  const ts = [
    r("2026-01-10", -100),
    r("2026-02-10", -100),
    r("2026-03-10", -160),
    r("2026-03-11", -40, "expense:travel"),
    r("2026-03-12", -5, "transfer:x"),
    r("2026-03-13", 900, "revenue:x"),
  ];
  expect(spendVsNormal(ts, { from: "2026-03", to: "2026-03" }, 3)).toEqual([
    { key: "expense:software", value: 160, avg: 100, change: 0.6 },
    { key: "expense:travel", value: 40, avg: 0, change: null },
  ]);
  expect(bankFees([r("2026-03-01", -12, "expense:bank-fees"), r("2026-03-02", -3, "cogs:platform-fees"), r("2026-03-02", -50)])).toBe(15);
});

test("multi-currency safety: converts USD + ILS accurately via fx callback and baseAmount across cashFlow, burn, margins, spendVsNormal, and bankFees", () => {
  // Date-sensitive FX converter: Jan = 3.60 ILS/USD, Feb = 3.65 ILS/USD, Mar = 3.70 ILS/USD
  const fxToIls = (date: string, currency: string): number => {
    if (currency === "ILS") return 1;
    if (currency === "USD") {
      if (date.startsWith("2025-12")) return 3.55;
      if (date.startsWith("2026-01")) return 3.6;
      if (date.startsWith("2026-02")) return 3.65;
      if (date.startsWith("2026-03")) return 3.7;
    }
    return 1;
  };

  const multiRows: InsightRow[] = [
    // Opening ILS equity: 30,000 ILS
    { date: "2025-12-31", amount: 30000, currency: "ILS", category: "equity:owner", account: "One Zero ILS" },
    // Jan: +$1,000 USD (3,600 ILS) revenue, -$500 USD (-1,800 ILS) software, -5,400 ILS rent => net -3,600 ILS
    { date: "2026-01-10", amount: 1000, currency: "USD", category: "revenue:plugins", account: "Mercury USD" },
    { date: "2026-01-12", amount: -500, currency: "USD", category: "expense:software", account: "Mercury USD" },
    { date: "2026-01-15", amount: -5400, currency: "ILS", category: "expense:rent", account: "One Zero ILS" },
    // Feb: +$1,000 USD (3,650 ILS) revenue, -$500 USD (-1,825 ILS) software, -5,425 ILS rent => net -3,600 ILS
    { date: "2026-02-10", amount: 1000, currency: "USD", category: "revenue:plugins", account: "Mercury USD" },
    { date: "2026-02-12", amount: -500, currency: "USD", category: "expense:software", account: "Mercury USD" },
    { date: "2026-02-15", amount: -5425, currency: "ILS", category: "expense:rent", account: "One Zero ILS" },
    // Mar: +$1,000 USD (3,700 ILS) revenue, -$800 USD (-2,960 ILS) software, -4,340 ILS rent, -$10 USD (-37 ILS) Stripe fee => net -3,637 ILS
    { date: "2026-03-10", amount: 1000, currency: "USD", category: "revenue:plugins", account: "Mercury USD" },
    { date: "2026-03-12", amount: -800, currency: "USD", category: "expense:software", account: "Mercury USD" },
    { date: "2026-03-15", amount: -4340, currency: "ILS", category: "expense:rent", account: "One Zero ILS" },
    { date: "2026-03-18", amount: -10, currency: "USD", category: "cogs:platform-fees", account: "Mercury USD" },
    { date: "2026-03-19", amount: -23, currency: "ILS", category: "expense:bank-fees", account: "One Zero ILS" },
  ];

  // 1. cashFlow in ILS (never blindly adds 3000 USD + ILS!)
  const cf = cashFlow(multiRows.slice(1), fxToIls);
  // Inflows: 3600 + 3650 + 3700 = 10,950 ILS
  // Outflows: (1800 + 5400) + (1825 + 5425) + (2960 + 4340 + 37 + 23) = 7200 + 7250 + 7360 = 21,810 ILS
  expect(cf).toEqual({ in: 10950, out: 21810, net: -10860 });

  // 2. burn in ILS across Jan-Mar 2026
  const b = burn(multiRows, "2026-04-05", fxToIls)!;
  // Avg monthly net change = -10,860 / 3 = -3,620 ILS; ending cash = 30,000 - 10,860 = 19,140 ILS; runway = floor(19140 / 3620) = 5
  expect(b).toEqual({
    kind: "burn",
    avg: -3620,
    cash: 19140,
    runway: 5,
    coverage: null,
    months: ["2026-01", "2026-03"],
  });

  // 3. margins over multi-currency rows directly
  const m = margins(multiRows.slice(1), fxToIls)!;
  // Revenue = 10,950; Expenses = 21,810 -> expenseRatio = (21810 / 10950) * 100
  expect(m.expenseRatio).toBeCloseTo((21810 / 10950) * 100, 6);
  expect(m.net).toBeCloseTo(100 - (21810 / 10950) * 100, 6);

  // 4. spendVsNormal for March 2026 vs Jan-Feb 2026 in ILS
  const sp = spendVsNormal(multiRows, { from: "2026-03", to: "2026-03" }, 2, fxToIls);
  const sw = sp.find((x) => x.key === "expense:software")!;
  // Jan software = 1800, Feb software = 1825 -> avg = 1812.5; Mar software = 2960
  expect(sw.value).toBe(2960);
  expect(sw.avg).toBe(1812.5);
  expect(sw.change).toBeCloseTo((2960 - 1812.5) / 1812.5, 6);

  // 5. bankFees in ILS: $10 * 3.70 + 23 ILS = 60 ILS
  expect(bankFees(multiRows, fxToIls)).toBe(60);

  // 6. Pre-populated baseAmount works seamlessly across burn, spendVsNormal, and bankFees even when fx is omitted
  const hydratedRows: InsightRow[] = multiRows.map((r) => ({
    ...r,
    baseAmount: r.amount * fxToIls(r.date, r.currency ?? "ILS"),
  }));
  expect(cashFlow(hydratedRows.slice(1))).toEqual({ in: 10950, out: 21810, net: -10860 });
  expect(burn(hydratedRows, "2026-04-05")).toEqual(b);
  expect(bankFees(hydratedRows)).toBe(60);
  expect(spendVsNormal(hydratedRows, { from: "2026-03", to: "2026-03" }, 2)[0]).toEqual(sp[0]);
});
