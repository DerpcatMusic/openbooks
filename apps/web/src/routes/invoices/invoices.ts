// Invoices, bills and receipts: pure helpers over the books docs "invoices" and "customers" (+ VAT).
// US books issue "invoice". Israeli exempt books (osek patur / zair) issue "bill" and "receipt".
// VAT-registered Israeli books (osek murshe, ltd) also issue "tax" (חשבונית מס) and freeze the rate on save.
import { isBiz, paidOf, type Payment } from "@openbooks/core";
import type { Txn } from "@openbooks/schema";
import { addDays, applyPayment, GRACE, matchUnmatched, r2, rankCandidates, remaining, similarity, today, uid } from "#lib/ap-ar.ts";

export { addDays, GRACE, remaining, similarity, today, uid };

export type Kind = "invoice" | "bill" | "receipt" | "tax" | "credit";
export interface Line {
  desc: string;
  qty: number | string;
  price: number | string;
}
export interface Invoice {
  id: string;
  kind: Kind;
  number: string | null;
  customer: string | null;
  items: Line[];
  issued: string;
  due: string | null;
  currency?: string;
  notes?: string;
  method?: string;
  status: "draft" | "open" | "paid" | "cancelled";
  paidTxn: string | null;
  paidDate: string | null;
  payments?: Payment[];
  ref: string | null;
  refKind?: Kind;
  created?: string;
  vat?: number;
  noVat?: boolean;
  alloc?: string;
  prints?: number;
  cancels?: string;
  cancelledBy?: string;
}
export interface Customer {
  id: string;
  name: string;
  email?: string;
  address?: string;
  vatId?: string;
}
export type Status = "draft" | "unpaid" | "partial" | "overdue" | "paid" | "cancelled" | "credit";

/** Document kinds the books can issue: US invoice; IL exempt bill/receipt; IL VAT-registered tax invoice too. */
export const kindsFor = (us: boolean, registered: boolean): Kind[] => (us ? ["invoice"] : registered ? ["tax", "bill", "receipt"] : ["bill", "receipt"]);
export const lineTotal = (i: Line) => (+i.qty || 0) * (+i.price || 0);
export const net = (inv: Pick<Invoice, "items">) => r2((inv.items ?? []).reduce((a, i) => a + lineTotal(i), 0));
export const vatOf = (inv: Pick<Invoice, "items" | "vat">) => r2(net(inv) * (inv.vat ?? 0));
export const total = (inv: Pick<Invoice, "items" | "vat">) => r2(net(inv) + vatOf(inv));

export const paidAmount = (inv: Invoice) =>
  inv.kind === "credit" ? 0 : inv.kind === "receipt" ? total(inv) : inv.payments?.length ? paidOf(inv.payments) : inv.status === "paid" ? total(inv) : 0;
const settled = (inv: Invoice) => inv.status === "draft" || inv.status === "cancelled" || inv.kind === "receipt" || inv.kind === "credit";
export const owedOf = (inv: Invoice) => (settled(inv) ? 0 : Math.max(0, r2(total(inv) - paidAmount(inv))));
export const isLate = (inv: Invoice, now = today()) => !!inv.due && inv.due < now && owedOf(inv) > 0;

export function status(inv: Invoice, now = today()): Status {
  if (inv.status === "draft") return "draft";
  if (inv.status === "cancelled") return "cancelled";
  if (inv.kind === "credit") return "credit";
  if (inv.status === "paid" || inv.kind === "receipt") return "paid";
  const t = total(inv),
    p = paidAmount(inv);
  if (t > 0 && p >= t) return "paid";
  if (t > 0 && p > 0) return "partial";
  return inv.due && inv.due < now ? "overdue" : "unpaid";
}

/** Per transaction id: how much the documents have taken of it. */
export function applied(invoices: readonly Invoice[], skip: (i: Invoice) => boolean = () => false) {
  const m = new Map<string, number>();
  for (const i of invoices) {
    if (skip(i)) continue;
    if (i.payments?.length) for (const p of i.payments) p.txn && m.set(p.txn, r2((m.get(p.txn) ?? 0) + p.amount));
    else if (i.paidTxn) m.set(i.paidTxn, Infinity);
  }
  return m;
}
/** Append a payment capped at `owed` and what remains of `txn`. */
export const apply = (
  inv: Invoice,
  owed: number,
  txn: Pick<Txn, "id" | "amount" | "date"> | null,
  amount: number,
  date: string,
  taken: ReadonlyMap<string, number>,
  id: string,
): Payment[] => applyPayment(inv.payments ?? [], owed, txn, amount, date, taken, id);

/** The credit that cancels `src`, as the client sends it. */
export const creditFor = (src: Invoice, id: string, issued: string): Invoice => ({
  id,
  kind: "credit",
  number: null,
  customer: src.customer,
  items: [],
  issued,
  due: null,
  currency: src.currency,
  status: "open",
  paidTxn: null,
  paidDate: null,
  ref: src.number,
  refKind: src.kind,
  cancels: src.id,
  created: new Date().toISOString(),
});
export const cancellable = (inv: Invoice) => inv.status !== "draft" && inv.status !== "cancelled" && inv.kind !== "credit";

const NOT_PAYMENT = new Set(["transfer", "own", "equity", "other-income", "capital", "exempt"]);
export const incoming = (t: Txn) => t.amount > 0 && !NOT_PAYMENT.has((t.category || "ask").split(":")[0]!);

/** Incoming transactions with money left that could pay inv, best first. */
export const candidates = (inv: Invoice, owed: number, txns: readonly Txn[], taken: ReadonlyMap<string, number> = new Map(), customerName = "") =>
  rankCandidates(txns, { from: inv.issued ?? "", until: addDays(inv.due ?? inv.issued ?? "", GRACE), owed, taken, partyName: customerName, allow: incoming });

/** Business income no document points at (or only in part), customer look-alikes first. */
export const unmatched = (txns: readonly Txn[], invoices: readonly Invoice[], customers: readonly Customer[]) =>
  matchUnmatched(txns, applied(invoices), customers, (t) => t.amount > 0 && isBiz(t.category)).map(({ t, party }) => ({ t, customer: party }));
