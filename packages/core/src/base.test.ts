// One rule: a ledger row's `amount` is in the books' currency; the bank's own figure is `native`.
import { expect, test } from "vite-plus/test";
import type { Txn } from "@openbooks/schema";
import { accountCurrencies, balances, balancesInBase, byAccount, dailyBalances, nativeOf, pl, rowInBase } from "./index.ts";

const table = { USD: { "2026-02-17": 3.7, "2026-04-13": 3.6 } };
const row = (o: Partial<Txn>): Txn => ({
  id: "x",
  date: "2026-02-17",
  amount: 0,
  desc: "",
  source: "bank",
  account: "One Zero",
  file: "f",
  page: 1,
  category: "ask",
  why: "",
  ...o,
});
const rows = [
  row({ id: "a", amount: 500, category: "business:youtube" }),
  row({ id: "b", amount: 10, currency: "USD", account: "Wise ••USD", category: "business:music" }),
  row({ id: "c", amount: -10, currency: "USD", account: "Wise ••USD", date: "2026-04-13", category: "own:transfer" }),
].map((t) => rowInBase(t, "ILS", table));

test("a dollar row counts in shekels everywhere, and the lines add up to the total", () => {
  expect(rows[1]).toMatchObject({ amount: 37, native: { amount: 10, currency: "USD" } });
  expect(rows[1]!.currency).toBeUndefined();
  const p = pl(rows);
  expect(p.revenue).toBeCloseTo(537, 2);
  expect(p.lines.revenue.reduce((s, l) => s + l.value, 0)).toBeCloseTo(p.revenue, 6);
  expect(byAccount(rows).find((a) => a.key === "business:music")!.value).toBe(37);
});
test("a bank balance stays in the account's own currency", () => {
  expect(balances(rows, [], "2026-04-30")).toEqual({ "One Zero": 500, "Wise ••USD": 0 });
  expect(dailyBalances(rows, {}, "2026-02-17", "2026-02-17").balances["Wise ••USD"]).toEqual([10]);
  expect(accountCurrencies(rows, "ILS")).toEqual({ "One Zero": "ILS", "Wise ••USD": "USD" });
});
test("no rate is 0 and flagged, never one to one; converting twice changes nothing", () => {
  const t = rowInBase(row({ amount: 100, currency: "USD", date: "2026-08-01" }), "ILS", table);
  expect(t).toMatchObject({ amount: 0, noRate: true });
  expect(nativeOf(t)).toBe(100);
  expect(rowInBase(rows[1]!, "ILS", table)).toBe(rows[1]);
});
test("an account's balance uses the official rate, not one worked back from a rounded cent, and no rate is never 1:1", () => {
  const big = [
    row({ id: "d", amount: 10000, currency: "USD", account: "Wise ••USD" }),
    row({ id: "e", amount: 0.01, currency: "USD", account: "Wise ••USD", date: "2026-02-18" }),
    row({ id: "f", amount: 50, currency: "USD", account: "One Zero" }), // one foreign charge in a shekel account
    row({ id: "g", amount: 300 }),
    row({ id: "h", amount: 300 }),
  ];
  const at = (t: typeof table | {}) =>
    balancesInBase(
      big.map((x) => rowInBase(x, "ILS", t)),
      [],
      {},
      "ILS",
      "2026-02-18",
    );
  expect(at(table)).toEqual({ "Wise ••USD": 37000.04, "One Zero": 650 });
  expect(at({})["Wise ••USD"]).toBe(0);
});
