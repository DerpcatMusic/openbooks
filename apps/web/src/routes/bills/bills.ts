// Bills payable (accounts payable): pure helpers over the books docs "bills" and "vendors". The mirror of invoices/invoices.ts:
// money you owe, settled by the outgoing payments applied to it. Old docs are migrated on read by core's migrateBill.
import { daysBetween, displayStatus, group, migrateBill, outstanding, paidOf, type Display, type Payment } from "@openbooks/core";
import type { Txn } from "@openbooks/schema";
import { addDays, applyPayment, GRACE, matchUnmatched, r2, rankCandidates, remaining, today, uid } from "#lib/ap-ar.ts";

export { addDays, GRACE, remaining, today, uid };
export type { Payment };

export type BillStatus = "draft" | "open" | "cancelled";
export type Status = Display;
export interface Line {
  desc: string;
  amount: number | string;
  /** Expense ledger account, e.g. "expense:software". */
  account: string;
}
export interface Bill {
  id: string;
  number: string;
  vendor: string | null;
  date: string;
  due: string | null;
  lines: Line[];
  status: BillStatus;
  payments: Payment[];
  memo: string;
  created?: string;
}
export interface Vendor {
  id: string;
  name: string;
  email?: string;
  address?: string;
  account?: string;
  terms?: number;
  /** US 1099-NEC details (see @openbooks/country-us Vendor1099): `address` is the street. */
  city?: string;
  state?: string;
  zip?: string;
  tin?: string;
  tinType?: "ssn" | "ein";
  w9?: boolean | string;
  payee?: "individual" | "corporation" | "foreign";
  exempt?: boolean;
}

export const lineAmount = (l: Line) => +l.amount || 0;
export const total = (b: Pick<Bill, "lines">) => r2((b.lines ?? []).reduce((a, l) => a + lineAmount(l), 0));
export const readBills = (raw: readonly unknown[]): Bill[] => raw.map((b) => migrateBill(b as Parameters<typeof migrateBill>[0]) as unknown as Bill);
export const paid = (b: Pick<Bill, "payments">) => paidOf(b.payments);
/** draft | open | partial | paid | overdue | cancelled. Partly paid wins over overdue; see isOverdue for the past-due test alone. */
export const status = (b: Pick<Bill, "status" | "due" | "lines" | "payments">, now = today()): Status =>
  displayStatus(b.status, total(b), paid(b), b.due, now);
/** Open, still owing, and past its due date (a partly paid bill counts). */
export const isOverdue = (b: Bill, now = today()) => b.status === "open" && !!b.due && b.due < now && amountDue(b) > 0;
/** Still owed to the vendor: total less payments applied, for an open bill (0 for draft or cancelled). */
export const amountDue = (b: Bill) => (b.status === "open" ? Math.max(0, outstanding(total(b), b.payments)) : 0);

/** Next number in the BILL- series (max+1). */
export function nextNumber(bills: readonly Bill[]) {
  const max = Math.max(0, ...bills.map((b) => +String(b.number).replace(/\D/g, "") || 0));
  return "BILL-" + String(max + 1).padStart(4, "0");
}
/** Due date on a vendor's terms (days; 30 when missing). */
export const dueOf = (date: string, vendor?: Pick<Vendor, "terms">) => addDays(date, vendor?.terms ?? 30);

/** Per transaction id: how much of it the bills have taken. */
export function applied(bills: readonly Bill[]) {
  const m = new Map<string, number>();
  for (const b of bills) for (const p of b.payments) if (p.txn) m.set(p.txn, r2((m.get(p.txn) ?? 0) + p.amount));
  return m;
}
/** Apply `amount` of a transaction (or money paid outside the books: txn null) to a bill, capped at owed and remaining. */
export const apply = (
  b: Bill,
  txn: Pick<Txn, "id" | "amount" | "date"> | null,
  amount: number,
  date: string,
  taken: ReadonlyMap<string, number>,
  id: string,
): Payment[] => applyPayment(b.payments, total(b) - paid(b), txn, amount, date, taken, id);
export const unapply = (b: Bill, paymentId: string): Payment[] => b.payments.filter((p) => p.id !== paymentId);

const NOT_BILL = new Set(["transfer", "own", "equity", "capital", "personal"]);
export const outgoing = (t: Txn) => t.amount < 0 && !NOT_BILL.has(group(t.category));
export const inWindow = (b: Pick<Bill, "date" | "due">, date: string) => date >= b.date && date <= addDays(b.due ?? b.date, GRACE);

/** Outgoing transactions with money left that could pay b, best first. */
export const candidates = (b: Bill, txns: readonly Txn[], taken: ReadonlyMap<string, number> = new Map(), vendorName = "") =>
  rankCandidates(txns, { from: b.date, until: addDays(b.due ?? b.date, GRACE), owed: amountDue(b), taken, partyName: vendorName, allow: outgoing });

/** Bills one outgoing payment fits exactly, closest to due date first, then overdue, then earliest bill date, then id. */
export function suggestBills(t: Txn, bills: readonly Bill[], taken: ReadonlyMap<string, number>, now = today()): Bill[] {
  const left = remaining(t, taken);
  if (!outgoing(t) || left <= 0) return [];
  const gap = (b: Bill) => Math.abs(daysBetween(b.due ?? b.date, t.date));
  return bills
    .filter((b) => amountDue(b) === left && inWindow(b, t.date))
    .sort((a, b) => gap(a) - gap(b) || +isOverdue(b, now) - +isOverdue(a, now) || a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
}

const COST = new Set(["expense", "cogs"]);
/** Business spending no bill points at (or only partly), vendor look-alikes first. */
export const unmatched = (txns: readonly Txn[], bills: readonly Bill[], vendors: readonly Vendor[]) =>
  matchUnmatched(txns, applied(bills), vendors, (t) => t.amount < 0 && COST.has(group(t.category))).map(({ t, party }) => ({ t, vendor: party }));

/** Per vendor id: still owed, and paid to date. Takes the doc in either shape. */
export function byVendor(raw: readonly unknown[]) {
  const m = new Map<string, { owed: number; paid: number }>();
  for (const b of readBills(raw)) {
    if (!b.vendor) continue;
    const r = m.get(b.vendor) ?? { owed: 0, paid: 0 };
    r.owed = r2(r.owed + amountDue(b));
    r.paid = r2(r.paid + paid(b));
    m.set(b.vendor, r);
  }
  return m;
}
