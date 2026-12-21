// Stripe Balance Transactions reader (live API JSON sync `source: "stripe"` + Stripe Dashboard CSV exports).
// Books strictly from `/v1/balance_transactions` with exact Gross - Fee = Net accounting, itemized fee_details,
// payout TransferLink metadata for bank matching, and bit-identical keys across JSON and CSV imports.
import type { StatementCheck, StatementRow, TransferLink } from "@openbooks/schema";
import { money, pyFloat, squash } from "./csv.ts";
import {
  firstCsvCols,
  fmtUnit,
  normCurrency,
  parseProcessorDay,
  readJsonPayload,
  readProcessorTable,
  roundUnit,
  type Json,
  type ProcessorReaderFile,
} from "./processor-common.ts";

export type StripeReaderFile = ProcessorReaderFile;

export interface StripeFeeBreakdown {
  stripeFee: number;
  fxFee: number;
  applicationFee: number;
  taxFee: number;
  otherFee: number;
  totalFee: number;
}

const ZERO_DECIMAL_CURRENCIES = new Set(["BIF", "CLP", "DJF", "GNF", "JPY", "KMF", "KRW", "MGA", "PYG", "RWF", "UGX", "VND", "VUV", "XAF", "XOF", "XPF"]);
const THREE_DECIMAL_CURRENCIES = new Set(["BHD", "JOD", "KWD", "OMR", "TND"]);

export function stripeDivisor(currency: string): number {
  const c = currency.toUpperCase();
  return ZERO_DECIMAL_CURRENCIES.has(c) ? 1 : THREE_DECIMAL_CURRENCIES.has(c) ? 1000 : 100;
}

const unixOrIsoToDay = (v: unknown): string | null => parseProcessorDay(v, { unixString: true });

/** Parse Stripe `fee_details` array into Processing, Cross-border/FX, Application, Tax, and Other components. */
export function parseStripeFeeDetails(feeDetails: unknown, div: number): StripeFeeBreakdown {
  const out: StripeFeeBreakdown = { stripeFee: 0, fxFee: 0, applicationFee: 0, taxFee: 0, otherFee: 0, totalFee: 0 };
  if (!Array.isArray(feeDetails)) return out;
  for (const raw of feeDetails) {
    if (!raw || typeof raw !== "object") continue;
    const item = raw as Json;
    const amt = typeof item.amount === "number" && Number.isFinite(item.amount) ? roundUnit(item.amount / div, div) : 0;
    if (amt === 0) continue;
    const t = String(item.type ?? "").toLowerCase();
    const desc = String(item.description ?? "").toLowerCase();
    out.totalFee = roundUnit(out.totalFee + amt, div);
    if (t === "application_fee") out.applicationFee = roundUnit(out.applicationFee + amt, div);
    else if (t === "tax") out.taxFee = roundUnit(out.taxFee + amt, div);
    else if (t === "fx_fee" || t === "cross_border_fee" || /currency conversion|fx\b|cross[- ]border|international card|exchange/.test(desc))
      out.fxFee = roundUnit(out.fxFee + amt, div);
    else if (t === "stripe_fee" || !t) out.stripeFee = roundUnit(out.stripeFee + amt, div);
    else out.otherFee = roundUnit(out.otherFee + amt, div);
  }
  return out;
}

type NormalizedStripeKind =
  | "charge"
  | "payment"
  | "refund"
  | "dispute"
  | "dispute_reversal"
  | "adjustment"
  | "payout"
  | "payout_reversal"
  | "stripe_fee"
  | "transfer";

const STRIPE_DESC: Record<NormalizedStripeKind, string> = {
  charge: "Stripe Charge",
  payment: "Stripe Charge",
  refund: "Stripe Refund",
  dispute: "Stripe Dispute",
  dispute_reversal: "Stripe Dispute Reversal",
  adjustment: "Stripe Adjustment",
  payout: "Stripe Payout",
  payout_reversal: "Stripe Payout Reversal",
  stripe_fee: "Stripe Fee",
  transfer: "Stripe Transfer",
};

const STRIPE_MCAT: Partial<Record<NormalizedStripeKind, string>> = {
  stripe_fee: "Fees",
  payout: "Transfer",
  payout_reversal: "Transfer",
  transfer: "Transfer",
  refund: "Refund",
  dispute: "Dispute",
  dispute_reversal: "Dispute",
  adjustment: "Adjustment",
};

function classifyStripeType(rawType: string, reportingCategory: string, sourceId: string, description: string): NormalizedStripeKind {
  const t = rawType.toLowerCase().trim(),
    rc = reportingCategory.toLowerCase().trim(),
    desc = description.toLowerCase();
  if (t === "payout") return "payout";
  if (t === "payout_cancel" || t === "payout_failure" || rc === "payout_reversal") return "payout_reversal";
  if (rc === "dispute_reversal" || /chargeback reversal|dispute reversal/.test(desc)) return "dispute_reversal";
  if (t === "dispute" || rc === "dispute" || sourceId.startsWith("dp_") || sourceId.startsWith("du_") || /chargeback|dispute withdrawal|disputed/.test(desc))
    return "dispute";
  if (t === "refund" || t === "payment_refund" || t === "payment_failure_refund" || rc === "refund" || sourceId.startsWith("re_")) return "refund";
  if (t === "stripe_fee" || t === "application_fee" || rc === "fee" || rc === "network_cost") return "stripe_fee";
  if (t === "adjustment" || rc === "adjustment") return "adjustment";
  if (t === "transfer" || t === "transfer_refund") return "transfer";
  return t === "payment" ? "payment" : "charge";
}

interface EmitInput {
  id: string;
  date: string;
  currency: string;
  gross: number;
  fee: number;
  net: number;
  rawType: string;
  reportingCategory: string;
  sourceId: string;
  payoutId: string;
  arrivalDate: string | null;
  traceId?: string;
  statementDescriptor?: string;
  batchItemIds?: string[];
  description: string;
  exchangeRate: number | null;
  feeDetails?: StripeFeeBreakdown;
  customerFacing?: string;
  fileName: string;
}

const TAGGED_KINDS = new Set<NormalizedStripeKind>(["refund", "dispute", "dispute_reversal", "adjustment"]);

function emitStripeRows(tx: EmitInput, rows: StatementRow[]): void {
  const div = stripeDivisor(tx.currency);
  const account = `Stripe ${tx.currency}`;
  const kind = classifyStripeType(tx.rawType, tx.reportingCategory, tx.sourceId, tx.description);
  const expectedNet = roundUnit(tx.gross - tx.fee, div);
  const gross =
    Number.isFinite(tx.net) && Math.abs(expectedNet - tx.net) > 0 && Math.abs(expectedNet - tx.net) <= 2 / div ? roundUnit(tx.net + tx.fee, div) : tx.gross;

  const memoParts: string[] = [];
  if (TAGGED_KINDS.has(kind)) memoParts.push(`[${kind}]`);
  if (tx.sourceId) memoParts.push(`source=${tx.sourceId}`);
  if (tx.payoutId && tx.payoutId !== tx.sourceId) memoParts.push(`payout=${tx.payoutId}`);
  if (tx.exchangeRate !== null && Number.isFinite(tx.exchangeRate) && tx.exchangeRate > 0) memoParts.push(`exchange_rate=${tx.exchangeRate}`);
  if (tx.customerFacing) memoParts.push(tx.customerFacing);

  let link: TransferLink | undefined;
  if (kind === "payout" && gross < 0) {
    const payoutRef = tx.payoutId || tx.sourceId || tx.id;
    link = {
      to: { amount: Math.abs(gross), currency: tx.currency },
      ...(tx.arrivalDate && /^\d{4}-\d{2}-\d{2}$/.test(tx.arrivalDate) ? { eta: tx.arrivalDate } : {}),
      ...(payoutRef ? { ref: payoutRef, payoutId: payoutRef } : {}),
      party: "Stripe Payout",
      ...(tx.fee > 0 ? { fee: Math.abs(tx.fee) } : {}),
      ...(tx.traceId ? { traceId: tx.traceId } : {}),
      ...(tx.statementDescriptor ? { descriptor: tx.statementDescriptor } : {}),
      ...(tx.batchItemIds?.length ? { batchItemIds: tx.batchItemIds } : {}),
    };
  }

  if (gross !== 0 || tx.fee === 0) {
    rows.push({
      date: tx.date,
      amount: gross,
      desc: squash(tx.description) || STRIPE_DESC[kind],
      memo: memoParts.join(" "),
      mcat: STRIPE_MCAT[kind] ?? (gross >= 0 ? "Sales" : "Refund"),
      kind,
      currency: tx.currency,
      source: "stripe",
      account,
      file: tx.fileName,
      page: rows.length + 1,
      key: tx.id,
      ...(link ? { link } : {}),
    });
  }

  if (tx.fee !== 0) {
    const feeMemo = [`for=${tx.id}`];
    if (tx.sourceId) feeMemo.push(`source=${tx.sourceId}`);
    const fd = tx.feeDetails;
    if (fd && fd.totalFee !== 0) {
      for (const [k, v] of [
        ["stripe_fee", fd.stripeFee],
        ["fx_fee", fd.fxFee],
        ["application_fee", fd.applicationFee],
        ["tax", fd.taxFee],
        ["other_fee", fd.otherFee],
      ] as const)
        if (v !== 0) feeMemo.push(`${k}=${fmtUnit(v, div)}`);
    } else feeMemo.push(`stripe_fee=${fmtUnit(tx.fee, div)}`);
    if (tx.exchangeRate !== null && Number.isFinite(tx.exchangeRate) && tx.exchangeRate > 0) feeMemo.push(`exchange_rate=${tx.exchangeRate}`);
    if (kind === "dispute") feeMemo.push("[dispute_fee]");
    else if (tx.fee < 0) feeMemo.push("[fee_refund]");

    rows.push({
      date: tx.date,
      amount: roundUnit(-tx.fee, div),
      desc: "Stripe Fee",
      memo: feeMemo.join(" "),
      mcat: "Fees",
      kind: "stripe_fee",
      currency: tx.currency,
      source: "stripe",
      account,
      file: tx.fileName,
      page: rows.length + 1,
      key: `${tx.id}:fee`,
    });
  }
}

/** Read live Stripe API sync file (`inbox/stripe-sync.json`, `source: "stripe"`). */
export function stripeJson(file: StripeReaderFile): { rows: StatementRow[]; checks: StatementCheck[] } {
  const d = readJsonPayload(file);
  if (!Array.isArray(d.transactions)) throw new Error("KeyError: 'transactions'");

  const payoutById = new Map<string, Json>();
  for (const p of Array.isArray(d.payouts) ? d.payouts : []) {
    if (p && typeof p === "object" && typeof (p as Json).id === "string") payoutById.set((p as Json).id as string, p as Json);
  }

  const rawTxns = [...(d.transactions as Json[])].sort(
    (a, b) => Number(a.created ?? 0) - Number(b.created ?? 0) || String(a.id ?? "").localeCompare(String(b.id ?? "")),
  );

  const rows: StatementRow[] = [];
  for (const bt of rawTxns) {
    if (!bt || typeof bt !== "object") continue;
    const id = typeof bt.id === "string" ? bt.id.trim() : "";
    if (!id || bt.status === "void" || bt.status === "canceled") continue;

    const currency = normCurrency(bt.currency, "USD"),
      div = stripeDivisor(currency);
    const date = unixOrIsoToDay(bt.created);
    if (!date) throw new Error(`Stripe balance_transaction '${id}' missing valid 'created' date`);

    const rawAmt = Number(bt.amount ?? 0),
      rawFee = Number(bt.fee ?? 0);
    const rawNet = "net" in bt && bt.net !== null && bt.net !== undefined ? Number(bt.net) : rawAmt - rawFee;
    const srcObj = bt.source && typeof bt.source === "object" ? (bt.source as Json) : null;
    const sourceId = typeof bt.source === "string" ? bt.source : typeof srcObj?.id === "string" ? srcObj.id : "";
    const payoutObj = (sourceId ? payoutById.get(sourceId) : undefined) ?? (srcObj?.object === "payout" ? srcObj : undefined);
    const payoutId = String(bt.payout ?? "") || (String(bt.type) === "payout" ? sourceId : "");
    const traceObj = (payoutObj?.trace_id ?? srcObj?.trace_id ?? null) as Json | null;
    const traceId =
      typeof traceObj?.value === "string" && traceObj.value.trim()
        ? traceObj.value.trim()
        : typeof payoutObj?.trace_number === "string"
          ? payoutObj.trace_number.trim()
          : "";
    const statementDescriptor =
      typeof payoutObj?.statement_descriptor === "string" && payoutObj.statement_descriptor.trim() ? payoutObj.statement_descriptor.trim().toUpperCase() : "";
    const batchItemIds =
      String(bt.type) === "payout" && payoutId
        ? rawTxns
            .filter(
              (x) =>
                x &&
                String(x.type) !== "payout" &&
                (String(x.payout ?? "") === payoutId || (Array.isArray(payoutObj?.batch_items) && (payoutObj!.batch_items as unknown[]).includes(x.id))),
            )
            .map((x) => String(x.id))
            .filter(Boolean)
        : [];

    emitStripeRows(
      {
        id,
        date,
        currency,
        gross: roundUnit(rawAmt / div, div),
        fee: roundUnit(rawFee / div, div),
        net: roundUnit(rawNet / div, div),
        rawType: String(bt.type ?? "charge"),
        reportingCategory: String(bt.reporting_category ?? ""),
        sourceId,
        payoutId,
        arrivalDate: unixOrIsoToDay(payoutObj?.arrival_date ?? srcObj?.arrival_date ?? bt.available_on),
        ...(traceId ? { traceId } : {}),
        ...(statementDescriptor ? { statementDescriptor } : {}),
        ...(batchItemIds.length ? { batchItemIds } : {}),
        description: typeof bt.description === "string" ? bt.description : "",
        exchangeRate: typeof bt.exchange_rate === "number" && Number.isFinite(bt.exchange_rate) ? bt.exchange_rate : null,
        feeDetails: parseStripeFeeDetails(bt.fee_details, div),
        fileName: file.name,
      },
      rows,
    );
  }

  const checks: StatementCheck[] = [];
  const bal = d.balance && typeof d.balance === "object" ? (d.balance as Json) : null;
  if (bal) {
    const totalsMinor = new Map<string, number>();
    for (const bucket of ["available", "pending"] as const) {
      for (const entry of Array.isArray(bal[bucket]) ? bal[bucket] : []) {
        if (!entry || typeof entry !== "object") continue;
        const c = normCurrency((entry as Json).currency, ""),
          a = Number((entry as Json).amount ?? 0);
        if (c && Number.isFinite(a)) totalsMinor.set(c, (totalsMinor.get(c) ?? 0) + a);
      }
    }
    const syncedDay = unixOrIsoToDay(d.syncedAt) ?? "";
    for (const [cur, minorTotal] of totalsMinor) {
      const div = stripeDivisor(cur),
        label = `Stripe ${cur}`,
        mine = rows.filter((r) => r.account === label);
      if (!mine.length && minorTotal === 0) continue;
      const dates = mine.map((r) => r.date).sort(),
        last = dates.at(-1) ?? syncedDay;
      checks.push({
        file: file.name,
        label,
        period: [dates[0] ?? syncedDay, syncedDay > last ? syncedDay : last],
        parsed: roundUnit(
          mine.reduce((s, r) => s + r.amount, 0),
          div,
        ),
        total: roundUnit(minorTotal / div, div),
        balance: true,
      });
    }
  }

  return { rows, checks };
}

/** Detect Stripe Balance Transaction CSV export headers (Dashboard & Financial Reports). */
export function isStripeCsvHeader(text: string): boolean {
  const cols = firstCsvCols(text);
  if (!cols.size) return false;
  const hasFeeAndNet = cols.has("fee") && cols.has("net") && (cols.has("amount") || cols.has("gross"));
  if (cols.has("balance_transaction_id") && hasFeeAndNet) return true;
  const hasStripeDates =
    cols.has("created (utc)") || cols.has("available on (utc)") || cols.has("created_utc") || (cols.has("created") && cols.has("available_on"));
  return cols.has("id") && hasFeeAndNet && hasStripeDates && (cols.has("type") || cols.has("reporting_category") || cols.has("source"));
}

/** Read a Stripe Balance Transaction CSV export identically to `stripeJson`. */
export function stripeCsv(file: StripeReaderFile): { rows: StatementRow[]; checks: StatementCheck[] } {
  const { table, idx } = readProcessorTable(file);
  if (!table.length) return { rows: [], checks: [] };

  const idCol = idx("id", "balance_transaction_id");
  const typeCol = idx("type", "reporting_category");
  const rcCol = idx("reporting_category");
  const srcCol = idx("source", "source_id");
  const amtCol = idx("amount", "gross");
  const feeCol = idx("fee");
  const netCol = idx("net");
  const curCol = idx("currency");
  const createdCol = idx("created (utc)", "created_utc", "created");
  const availCol = idx("available on (utc)", "available_on_utc", "available_on");
  const transferCol = idx("transfer", "payout", "payout_id");
  const transferDateCol = idx("transfer date (utc)", "transfer_date_utc", "transfer_date", "arrival_date");
  const descCol = idx("description");
  const fxCol = idx("exchange_rate", "exchange rate");
  const cfAmtCol = idx("customer facing amount", "customer_facing_amount");
  const cfCurCol = idx("customer facing currency", "customer_facing_currency");

  if (idCol < 0 || amtCol < 0 || createdCol < 0) throw new Error("Stripe CSV missing required columns (id, amount/gross, created)");

  const parsedItems: (EmitInput & { order: number })[] = [];
  for (let i = 1; i < table.length; i++) {
    const r = table[i]!;
    if (!r.length || r.every((c) => !c)) continue;
    const cell = (c: number) => (c >= 0 && c < r.length ? r[c]!.trim() : "");
    const id = cell(idCol),
      date = unixOrIsoToDay(cell(createdCol));
    if (!id || !date) continue;

    const currency = normCurrency(cell(curCol), "USD"),
      div = stripeDivisor(currency);
    const grossVal = money(cell(amtCol));
    if (grossVal === null) continue;
    const feeVal = feeCol >= 0 ? (money(cell(feeCol)) ?? 0) : 0;
    const netVal = netCol >= 0 ? (money(cell(netCol)) ?? roundUnit(grossVal - feeVal, div)) : roundUnit(grossVal - feeVal, div);
    const rawType = cell(typeCol) || "charge",
      sourceId = cell(srcCol),
      transferId = cell(transferCol);
    const cfAmt = cell(cfAmtCol),
      cfCur = cell(cfCurCol).toUpperCase();

    parsedItems.push({
      id,
      date,
      currency,
      gross: roundUnit(grossVal, div),
      fee: roundUnit(feeVal, div),
      net: roundUnit(netVal, div),
      rawType,
      reportingCategory: cell(rcCol),
      sourceId,
      payoutId: rawType.toLowerCase() === "payout" ? transferId || sourceId || id : transferId,
      arrivalDate: unixOrIsoToDay(cell(transferDateCol)) ?? unixOrIsoToDay(cell(availCol)),
      description: cell(descCol),
      exchangeRate: fxCol >= 0 ? pyFloat(cell(fxCol)) : null,
      customerFacing: cfAmt && cfCur && cfCur !== currency ? `presentment=${cfAmt}_${cfCur}` : undefined,
      fileName: file.name,
      order: i,
    });
  }

  parsedItems.sort((a, b) => a.date.localeCompare(b.date) || a.order - b.order);
  const rows: StatementRow[] = [];
  for (const item of parsedItems) emitStripeRows(item, rows);
  return { rows, checks: [] };
}
