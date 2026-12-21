// Shared pure helpers for accounts payable (bills) and accounts receivable (invoices).
import { payerOf, similarity, type Payment } from "@openbooks/core";
import type { Txn } from "@openbooks/schema";

export { similarity };

/** Days a payment may land after the due date and still count as an exact fit. */
export const GRACE = 14;
export const r2 = (n: number) => Math.round(n * 100) / 100;
export const today = () => new Date().toLocaleDateString("sv"); // local YYYY-MM-DD
export const addDays = (iso: string, n: number) => {
  const d = new Date(iso + "T12:00");
  d.setDate(d.getDate() + n);
  return d.toLocaleDateString("sv");
};
export const uid = () => Math.random().toString(36).slice(2, 10);

/** What is left of a transaction's money to apply (0 when fully applied). */
export const remaining = (t: Pick<Txn, "id" | "amount">, taken: ReadonlyMap<string, number>) =>
  Math.max(0, r2(Math.abs(t.amount) - (taken.get(t.id) ?? 0)));

/** Append a payment capped at both `maxOwed` and what remains of `txn` (when linked). Returns `have` unchanged if nothing can be applied. */
export function applyPayment(
  have: Payment[],
  maxOwed: number,
  txn: Pick<Txn, "id" | "amount" | "date"> | null,
  amount: number,
  date: string,
  taken: ReadonlyMap<string, number>,
  id: string,
): Payment[] {
  const a = r2(Math.min(amount, Math.max(0, maxOwed), txn ? remaining(txn, taken) : Infinity));
  return a > 0 ? [...have, { id, txn: txn?.id ?? null, amount: a, date: txn?.date ?? date }] : have;
}

/** Rank candidate transactions for settling an open bill or invoice: exact fit, then amount within 1%, then party similarity, then earliest date. */
export function rankCandidates(
  txns: readonly Txn[],
  opts: { from: string; until: string; owed: number; taken: ReadonlyMap<string, number>; partyName: string; allow: (t: Txn) => boolean },
) {
  return txns
    .filter((t) => opts.allow(t) && t.date >= opts.from && remaining(t, opts.taken) > 0)
    .map((t) => {
      const left = remaining(t, opts.taken);
      return {
        t,
        left,
        exact: opts.owed > 0 && left === opts.owed && t.date <= opts.until,
        amountMatch: opts.owed > 0 && Math.abs(left - opts.owed) <= opts.owed * 0.01,
        sim: similarity(opts.partyName, `${payerOf(t)} ${t.memo ?? ""}`),
      };
    })
    .sort((x, y) => +y.exact - +x.exact || +y.amountMatch - +x.amountMatch || y.sim - x.sim || x.t.date.localeCompare(y.t.date));
}

/** Find unapplied transactions matching `allow`, pairing each with its closest party (vendor/customer) at similarity >= 0.5. */
export function matchUnmatched<P extends { name: string }>(
  txns: readonly Txn[],
  taken: ReadonlyMap<string, number>,
  parties: readonly P[],
  allow: (t: Txn) => boolean,
): { t: Txn; party: P | null }[] {
  return txns
    .filter((t) => allow(t) && remaining(t, taken) > 0)
    .map((t) => {
      const best = parties.map((p) => ({ p, s: similarity(p.name, payerOf(t)) })).sort((a, b) => b.s - a.s)[0];
      return { t, party: best && best.s >= 0.5 ? best.p : null };
    })
    .sort((a, b) => +!!b.party - +!!a.party || b.t.date.localeCompare(a.t.date));
}
