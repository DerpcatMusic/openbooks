// Home-dashboard numbers (docs/mercury-books-spec.md section 11): net cash flow, monthly burn, runway, coverage, margins. Pure.
// "Cash" is every bank account that is not a credit card (the same as the Cash card); a card purchase is not cash out until the card is paid.
import type { Txn } from "@openbooks/schema";
import { inPeriod, inSide, isCard, isFlow, pl, plOf, priorPeriod, type Period } from "./reports.ts";

/** Converter returning units of target base currency per 1 unit of `currency` on `date` (YYYY-MM-DD). */
export type InsightFx = (date: string, currency: string) => number;

export interface InsightCurrencyOptions {
  /** Convert 1 unit of `currency` on `date` into the target base currency. */
  fx?: InsightFx | undefined;
  /** Optional target base currency ISO code (e.g. "ILS" or "USD"). Rows matching `baseCurrency` use multiplier 1. */
  baseCurrency?: string | undefined;
}

export type InsightRow = Pick<Txn, "date" | "amount" | "category" | "account"> & {
  currency?: string | undefined;
  baseAmount?: number | undefined;
};

const r2 = (n: number) => Math.round(n * 100) / 100 + 0;
const cash = (ts: readonly InsightRow[]) => ts.filter((t) => !isCard(t.account));

function resolveFxOptions(fxOrOpts?: InsightFx | InsightCurrencyOptions): { fx?: InsightFx; baseCurrency?: string } {
  if (!fxOrOpts) return {};
  if (typeof fxOrOpts === "function") return { fx: fxOrOpts };
  return {
    ...(fxOrOpts.fx ? { fx: fxOrOpts.fx } : {}),
    ...(fxOrOpts.baseCurrency ? { baseCurrency: fxOrOpts.baseCurrency } : {}),
  };
}

/**
 * Resolve a transaction row's signed value in the target base currency:
 * 1. If an explicit `fx` converter is provided and the row specifies `currency`, convert via `fx(date, currency)`
 *    (unless `baseCurrency` is set and already equals `row.currency`).
 * 2. Otherwise fall back to `row.baseAmount` when finite, or `row.amount`.
 */
export function resolvedBaseAmount(t: InsightRow, fxOrOpts?: InsightFx | InsightCurrencyOptions): number {
  const { fx, baseCurrency } = resolveFxOptions(fxOrOpts);
  if (fx && t.currency) {
    if (baseCurrency && t.currency === baseCurrency) return t.amount;
    const rate = fx(t.date, t.currency);
    if (Number.isFinite(rate) && rate > 0) return t.amount * rate;
  }
  if (t.baseAmount !== undefined && Number.isFinite(t.baseAmount)) {
    if (!baseCurrency || !t.currency || t.currency !== baseCurrency) return t.baseAmount;
  }
  return t.amount;
}

/**
 * Operating money in, money out and net flow over the given transactions (already period-filtered).
 * Includes both bank and credit-card spending/income while excluding internal transfers (including card payoff transfers),
 * owner/personal movements, and loan principal (reports.ts `isFlow`) — so card spending is counted exactly once and never lost.
 * Multi-currency safe when `fx` (or `baseAmount`) is provided.
 */
export function cashFlow(ts: readonly InsightRow[], fx?: InsightFx | InsightCurrencyOptions) {
  let inn = 0,
    out = 0;
  for (const t of ts) {
    if (!isFlow(t.category)) continue;
    const val = resolvedBaseAmount(t, fx);
    if (inSide(t)) inn += val;
    else out -= val;
  }
  return { in: r2(inn), out: r2(out), net: r2(inn - out) };
}

/** Cash on hand at the end of day `iso`, converted to base currency when `fx` or `baseAmount` is present. */
export const cashAt = (ts: readonly InsightRow[], iso: string, fx?: InsightFx | InsightCurrencyOptions) =>
  r2(cash(ts).reduce((a, t) => (t.date <= iso ? a + resolvedBaseAmount(t, fx) : a), 0));

/** This period against the prior one: a percentage, or the plain difference when the prior was 0 (no basis for a percentage). */
export function cashDelta(cur: number, prior: number): { kind: "pct"; value: number } | { kind: "abs"; value: number } | null {
  if (prior === 0) return cur === 0 ? null : { kind: "abs", value: r2(cur - prior) };
  return { kind: "pct", value: ((cur - prior) / Math.abs(prior)) * 100 };
}

const ymAdd = (ym: string, n: number) => {
  const i = +ym.slice(0, 4) * 12 + +ym.slice(5, 7) - 1 + n;
  return `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}`;
};
const lastDay = (ym: string) => `${ym}-${String(new Date(+ym.slice(0, 4), +ym.slice(5, 7), 0).getDate()).padStart(2, "0")}`;

export interface Burn {
  /** burn: the last 3 full months lost cash on average; build: they added cash. */
  kind: "burn" | "build";
  /** Average net cash flow per month over the 3 full calendar months before `now` (negative when burning). */
  avg: number;
  /** Cash at the end of the last full month. */
  cash: number;
  /** Whole months the cash lasts at this burn: floor(cash / |avg|); 0 when cash is negative. Burn only. */
  runway: number | null;
  /** Whole months of expenses the cash covers (cash / average monthly expenses of the same 3 months). Build only; null without expenses. */
  coverage: number | null;
  /** The three months, "YYYY-MM". */
  months: [string, string];
}
/** Monthly burn: the average net cash flow of the last three COMPLETE calendar months, only when the books reach back to the first of them
 *  and the average isn't 0. `now` is today's date (YYYY-MM-DD). Coverage is the spec's inferred formula (cash over average expenses).
 *  Multi-currency safe when `fx` or `baseAmount` is supplied. */
export function burn(ts: readonly InsightRow[], now: string, fx?: InsightFx | InsightCurrencyOptions): Burn | null {
  const last = ymAdd(now.slice(0, 7), -1),
    first = ymAdd(last, -2);
  if (!ts.length || ts.reduce((m, t) => (t.date < m ? t.date : m), ts[0]!.date) > `${first}-01`) return null;
  const win = ts.filter((t) => t.date.slice(0, 7) >= first && t.date.slice(0, 7) <= last);
  const avg = r2(cash(win).reduce((a, t) => a + resolvedBaseAmount(t, fx), 0) / 3); // runway is about the cash itself: owner draws and loans move it too
  if (avg === 0) return null;
  const c = cashAt(ts, lastDay(last), fx);
  const normalizedWin = win.map((t) => ({ ...t, baseAmount: resolvedBaseAmount(t, fx) }));
  const exp = pl(normalizedWin);
  const monthlyExpenses = (exp.cogs + exp.opex) / 3;
  return {
    kind: avg < 0 ? "burn" : "build",
    avg,
    cash: c,
    runway: avg < 0 ? (c >= 0 ? Math.floor(c / -avg) : 0) : null,
    coverage: avg > 0 && monthlyExpenses > 0 ? (c > 0 ? Math.floor(c / monthlyExpenses) : 0) : null,
    months: [first, last],
  };
}

/** Net margin and expense ratio in percent, only when there is revenue. Net margin = 100 - expense ratio.
 *  Also accepts transaction rows directly with an optional `fx` converter for multi-currency P&L margin calculation. */
export function margins(revenue: number, expenses: number): { net: number; expenseRatio: number } | null;
export function margins(ts: readonly InsightRow[], fx?: InsightFx | InsightCurrencyOptions): { net: number; expenseRatio: number } | null;
export function margins(
  revOrTs: number | readonly InsightRow[],
  expOrFx?: number | InsightFx | InsightCurrencyOptions,
): { net: number; expenseRatio: number } | null {
  if (typeof revOrTs !== "number") {
    const fx = typeof expOrFx === "number" ? undefined : expOrFx;
    const normalized = revOrTs.map((t) => ({ ...t, baseAmount: resolvedBaseAmount(t, fx) }));
    const p = pl(normalized);
    const totalRev = p.revenue + p.other;
    const totalExp = p.cogs + p.opex;
    return margins(totalRev, totalExp);
  }
  const revenue = revOrTs;
  const expenses = typeof expOrFx === "number" ? expOrFx : 0;
  if (!Number.isFinite(revenue) || !Number.isFinite(expenses) || !(revenue > 0)) return null;
  const expenseRatio = (expenses / revenue) * 100;
  return { net: 100 - expenseRatio, expenseRatio };
}

/** "42%" (whole percent); a value that rounds below 1 but isn't 0 reads "<1%". */
export const pctLabel = (v: number) => {
  const r = Math.round(v);
  return v > 0 && r < 1 ? "<1%" : `${r === 0 ? 0 : r}%`;
};

// ---------- spending against normal (Reports treemap, the anomaly insight) ----------
export interface SpendNormal {
  /** Ledger account (expense or cost of sales). */
  key: string;
  /** Spent in the period (positive). */
  value: number;
  /** Average spend in the `n` same-length periods before it (0 = none). */
  avg: number;
  /** (value - avg) / avg; null without history. */
  change: number | null;
}
/** Spending per expense / cost-of-sales account in `p`, against that account's own average over the n periods before.
 *  Multi-currency safe when `fx` or `baseAmount` is supplied. */
export function spendVsNormal(
  ts: readonly InsightRow[],
  p: Period,
  nOrFx: number | InsightFx | InsightCurrencyOptions = 3,
  fxArg?: InsightFx | InsightCurrencyOptions,
): SpendNormal[] {
  const n = typeof nOrFx === "number" ? nOrFx : 3;
  const fx = typeof nOrFx === "number" ? fxArg : nOrFx;
  const spend = (q: Period) => {
    const m = new Map<string, number>();
    for (const t of ts) {
      if (inPeriod(t, q) && (plOf(t.category) === "expense" || plOf(t.category) === "cogs")) {
        m.set(t.category, (m.get(t.category) ?? 0) - resolvedBaseAmount(t, fx));
      }
    }
    return m;
  };
  // only periods the books reach back to count toward the average
  const first = ts.reduce((m, t) => (t.date < m ? t.date : m), "9999");
  const now = spend(p),
    past: Map<string, number>[] = [];
  for (let q = priorPeriod(p), i = 0; i < n && `${q.to}-31` >= first; i++, q = priorPeriod(q)) past.push(spend(q));
  const k = past.length;
  return [...now]
    .filter(([, v]) => v > 0)
    .map(([key, value]) => {
      const avg = k ? r2(past.reduce((a, m) => a + (m.get(key) ?? 0), 0) / k) : 0;
      return { key, value: r2(value), avg, change: avg > 0 ? (value - avg) / avg : null };
    })
    .sort((a, b) => b.value - a.value);
}

/** Bank and card fees in these transactions (positive): the bank-fees account and payment-platform fees.
 *  Multi-currency safe when `fx` or `baseAmount` is supplied. */
export const bankFees = (ts: readonly InsightRow[], fx?: InsightFx | InsightCurrencyOptions) =>
  r2(-ts.filter((t) => /^(expense:bank-fees|cogs:platform-fees)$/.test(t.category)).reduce((a, t) => a + resolvedBaseAmount(t, fx), 0));
