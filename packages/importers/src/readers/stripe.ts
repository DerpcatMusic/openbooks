// Stripe Balance Transactions reader (live API JSON sync `source: "stripe"` + Stripe Dashboard CSV exports).
// Books strictly from `/v1/balance_transactions` (never from Charges alone) with exact Gross - Fee = Net accounting:
//   1. Each charge/payment emits a gross revenue row (+amount) AND an explicit Stripe fee row (-fee, mcat "Fees")
//      carrying itemized `fee_details` (`stripe_fee`, `fx_fee`, `application_fee`, `tax`) + `exchange_rate` metadata.
//   2. Refunds, adjustments, and disputes/chargebacks emit exact dated rows (+ fee reversals/dispute fees when non-zero)
//      so `gross + (-fee) === net` holds to the exact minor unit across every single balance transaction.
//   3. Payouts carry `TransferLink` (`to`, `eta: arrival_date`, `ref: payout_id`, `party: "Stripe Payout"`) so
//      `@openbooks/core` transfers.ts matches and deduplicates payouts landing in Mercury or an Israeli bank.
//   4. Stripe Balance Transaction CSV exports produce identical `StatementRow` keys/descriptions/amounts so dropped CSVs
//      and live API syncs deduplicate bit-identically via `uid`.
import type { StatementCheck, StatementRow, TransferLink } from "@openbooks/schema";
import { csvDate, csvDecode, csvTable, money, pyFloat, squash } from "./csv.ts";

export interface StripeReaderFile {
  name: string;
  bytes: Uint8Array;
  text?: string;
}

export interface StripeFeeBreakdown {
  stripeFee: number;
  fxFee: number;
  applicationFee: number;
  taxFee: number;
  otherFee: number;
  totalFee: number;
}

type Json = Record<string, unknown>;

const ZERO_DECIMAL_CURRENCIES = new Set(["BIF", "CLP", "DJF", "GNF", "JPY", "KMF", "KRW", "MGA", "PYG", "RWF", "UGX", "VND", "VUV", "XAF", "XOF", "XPF"]);
const THREE_DECIMAL_CURRENCIES = new Set(["BHD", "JOD", "KWD", "OMR", "TND"]);

export function stripeDivisor(currency: string): number {
  const c = currency.toUpperCase();
  if (ZERO_DECIMAL_CURRENCIES.has(c)) return 1;
  if (THREE_DECIMAL_CURRENCIES.has(c)) return 1000;
  return 100;
}

const roundUnit = (n: number, div: number): number => {
  if (!Number.isFinite(n)) return 0;
  const v = Math.round(n * div) / div;
  return Object.is(v, -0) ? 0 : v;
};

const normCurrency = (v: unknown, fallback = "USD"): string => {
  const s = typeof v === "string" ? v.trim().toUpperCase() : "";
  return /^[A-Z]{3}$/.test(s) ? s : fallback;
};

const fmtUnit = (n: number, div: number): string => {
  const decimals = div === 1 ? 0 : div === 1000 ? 3 : 2;
  return n.toFixed(decimals);
};

const unixOrIsoToDay = (v: unknown): string | null => {
  if (typeof v === "number" && Number.isFinite(v) && v > 0) {
    // Seconds vs ms
    const ms = v > 1e11 ? v : v * 1000;
    return new Date(ms).toISOString().slice(0, 10);
  }
  if (typeof v === "string") {
    const s = v.trim();
    if (!s) return null;
    if (/^\d{9,13}$/.test(s)) {
      const n = Number(s);
      return new Date(n > 1e11 ? n : n * 1000).toISOString().slice(0, 10);
    }
    if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
    const parsedIso = csvDate(s, "YYYY-MM-DD") ?? csvDate(s, "MM/DD/YYYY");
    if (parsedIso) return parsedIso;
    const ms = Date.parse(s);
    if (Number.isFinite(ms)) return new Date(ms).toISOString().slice(0, 10);
  }
  return null;
};

/** Parse Stripe `fee_details` array into Processing, Cross-border/FX, Application, Tax, and Other components. */
export function parseStripeFeeDetails(feeDetails: unknown, div: number): StripeFeeBreakdown {
  const out: StripeFeeBreakdown = {
    stripeFee: 0,
    fxFee: 0,
    applicationFee: 0,
    taxFee: 0,
    otherFee: 0,
    totalFee: 0,
  };
  if (!Array.isArray(feeDetails)) return out;
  for (const raw of feeDetails) {
    if (!raw || typeof raw !== "object") continue;
    const item = raw as Json;
    const amt = typeof item.amount === "number" && Number.isFinite(item.amount) ? roundUnit(item.amount / div, div) : 0;
    if (amt === 0) continue;
    const t = String(item.type ?? "").toLowerCase();
    const desc = String(item.description ?? "").toLowerCase();
    out.totalFee = roundUnit(out.totalFee + amt, div);
    if (t === "application_fee") {
      out.applicationFee = roundUnit(out.applicationFee + amt, div);
    } else if (t === "tax") {
      out.taxFee = roundUnit(out.taxFee + amt, div);
    } else if (t === "fx_fee" || t === "cross_border_fee" || /currency conversion|fx\b|cross[- ]border|international card|exchange/.test(desc)) {
      out.fxFee = roundUnit(out.fxFee + amt, div);
    } else if (t === "stripe_fee" || !t) {
      out.stripeFee = roundUnit(out.stripeFee + amt, div);
    } else {
      out.otherFee = roundUnit(out.otherFee + amt, div);
    }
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

function classifyStripeType(rawType: string, reportingCategory: string, sourceId: string, description: string): NormalizedStripeKind {
  const t = rawType.toLowerCase().trim();
  const rc = reportingCategory.toLowerCase().trim();
  const desc = description.toLowerCase();

  if (t === "payout") return "payout";
  if (t === "payout_cancel" || t === "payout_failure" || rc === "payout_reversal") return "payout_reversal";
  if (rc === "dispute_reversal" || /chargeback reversal|dispute reversal/.test(desc)) return "dispute_reversal";
  if (t === "dispute" || rc === "dispute" || sourceId.startsWith("dp_") || sourceId.startsWith("du_") || /chargeback|dispute withdrawal|disputed/.test(desc)) {
    return "dispute";
  }
  if (t === "refund" || t === "payment_refund" || t === "payment_failure_refund" || rc === "refund" || sourceId.startsWith("re_")) {
    return "refund";
  }
  if (t === "stripe_fee" || t === "application_fee" || rc === "fee" || rc === "network_cost") return "stripe_fee";
  if (t === "adjustment" || rc === "adjustment") return "adjustment";
  if (t === "transfer" || t === "transfer_refund") return "transfer";
  if (t === "payment") return "payment";
  return "charge";
}

function defaultStripeDesc(kind: NormalizedStripeKind): string {
  switch (kind) {
    case "charge":
    case "payment":
      return "Stripe Charge";
    case "refund":
      return "Stripe Refund";
    case "dispute":
      return "Stripe Dispute";
    case "dispute_reversal":
      return "Stripe Dispute Reversal";
    case "adjustment":
      return "Stripe Adjustment";
    case "payout":
      return "Stripe Payout";
    case "payout_reversal":
      return "Stripe Payout Reversal";
    case "stripe_fee":
      return "Stripe Fee";
    case "transfer":
      return "Stripe Transfer";
  }
}

function defaultStripeMcat(kind: NormalizedStripeKind, amount: number): string {
  switch (kind) {
    case "stripe_fee":
      return "Fees";
    case "payout":
    case "payout_reversal":
    case "transfer":
      return "Transfer";
    case "refund":
      return "Refund";
    case "dispute":
    case "dispute_reversal":
      return "Dispute";
    case "adjustment":
      return "Adjustment";
    case "charge":
    case "payment":
      return amount >= 0 ? "Sales" : "Refund";
  }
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

function emitStripeRows(tx: EmitInput, rows: StatementRow[]): void {
  const div = stripeDivisor(tx.currency);
  const acct = `Stripe ${tx.currency}`;
  const kind = classifyStripeType(tx.rawType, tx.reportingCategory, tx.sourceId, tx.description);

  // Enforce exact minor-unit reconciliation: if CSV/JSON has net and gross - fee differs by rounding, trust net + fee -> gross = net + fee
  const expectedNet = roundUnit(tx.gross - tx.fee, div);
  const gross =
    Number.isFinite(tx.net) && Math.abs(expectedNet - tx.net) > 0 && Math.abs(expectedNet - tx.net) <= 2 / div ? roundUnit(tx.net + tx.fee, div) : tx.gross;

  const memoParts: string[] = [];
  if (kind === "refund") memoParts.push("[refund]");
  else if (kind === "dispute") memoParts.push("[dispute]");
  else if (kind === "dispute_reversal") memoParts.push("[dispute_reversal]");
  else if (kind === "adjustment") memoParts.push("[adjustment]");

  if (tx.sourceId) memoParts.push(`source=${tx.sourceId}`);
  if (tx.payoutId && tx.payoutId !== tx.sourceId) memoParts.push(`payout=${tx.payoutId}`);
  if (tx.exchangeRate !== null && Number.isFinite(tx.exchangeRate) && tx.exchangeRate > 0) {
    memoParts.push(`exchange_rate=${tx.exchangeRate}`);
  }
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

  // 1. Principal row (gross charge, refund, dispute, adjustment, payout, or standalone fee)
  if (gross !== 0 || tx.fee === 0) {
    const cleanDesc = squash(tx.description) || defaultStripeDesc(kind);
    rows.push({
      date: tx.date,
      amount: gross,
      desc: cleanDesc,
      memo: memoParts.join(" "),
      mcat: defaultStripeMcat(kind, gross),
      kind,
      currency: tx.currency,
      source: "stripe",
      account: acct,
      file: tx.fileName,
      page: rows.length + 1,
      key: tx.id,
      ...(link ? { link } : {}),
    });
  }

  // 2. Explicit fee row (-fee: negative for fees charged, positive when Stripe refunds processing fees on a refund/reversal)
  if (tx.fee !== 0) {
    const feeMemo: string[] = [`for=${tx.id}`];
    if (tx.sourceId) feeMemo.push(`source=${tx.sourceId}`);
    const fd = tx.feeDetails;
    if (fd && fd.totalFee !== 0) {
      if (fd.stripeFee !== 0) feeMemo.push(`stripe_fee=${fmtUnit(fd.stripeFee, div)}`);
      if (fd.fxFee !== 0) feeMemo.push(`fx_fee=${fmtUnit(fd.fxFee, div)}`);
      if (fd.applicationFee !== 0) feeMemo.push(`application_fee=${fmtUnit(fd.applicationFee, div)}`);
      if (fd.taxFee !== 0) feeMemo.push(`tax=${fmtUnit(fd.taxFee, div)}`);
      if (fd.otherFee !== 0) feeMemo.push(`other_fee=${fmtUnit(fd.otherFee, div)}`);
    } else {
      feeMemo.push(`stripe_fee=${fmtUnit(tx.fee, div)}`);
    }
    if (tx.exchangeRate !== null && Number.isFinite(tx.exchangeRate) && tx.exchangeRate > 0) {
      feeMemo.push(`exchange_rate=${tx.exchangeRate}`);
    }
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
      account: acct,
      file: tx.fileName,
      page: rows.length + 1,
      key: `${tx.id}:fee`,
    });
  }
}

/** Read live Stripe API sync file (`inbox/stripe-sync.json`, `source: "stripe"`). */
export function stripeJson(file: StripeReaderFile): { rows: StatementRow[]; checks: StatementCheck[] } {
  const text = file.text ?? new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(file.bytes);
  const d = JSON.parse(text) as Json;
  if (!Array.isArray(d.transactions)) throw new Error("KeyError: 'transactions'");

  // Build payout metadata lookup from optional `payouts` list
  const payoutById = new Map<string, Json>();
  if (Array.isArray(d.payouts)) {
    for (const p of d.payouts) {
      if (p && typeof p === "object" && typeof (p as Json).id === "string") {
        payoutById.set((p as Json).id as string, p as Json);
      }
    }
  }

  const rawTxns = [...(d.transactions as Json[])].sort((a, b) => {
    const ca = Number(a.created ?? 0);
    const cb = Number(b.created ?? 0);
    if (ca !== cb) return ca - cb;
    return String(a.id ?? "").localeCompare(String(b.id ?? ""));
  });

  const rows: StatementRow[] = [];
  for (const bt of rawTxns) {
    if (!bt || typeof bt !== "object") continue;
    const id = typeof bt.id === "string" ? bt.id.trim() : "";
    if (!id) continue;
    if (bt.status === "void" || bt.status === "canceled") continue;

    const currency = normCurrency(bt.currency, "USD");
    const div = stripeDivisor(currency);
    const date = unixOrIsoToDay(bt.created);
    if (!date) throw new Error(`Stripe balance_transaction '${id}' missing valid 'created' date`);

    const rawAmt = Number(bt.amount ?? 0);
    const rawFee = Number(bt.fee ?? 0);
    const rawNet = "net" in bt && bt.net !== null && bt.net !== undefined ? Number(bt.net) : rawAmt - rawFee;
    const gross = roundUnit(rawAmt / div, div);
    const fee = roundUnit(rawFee / div, div);
    const net = roundUnit(rawNet / div, div);

    const srcObj = bt.source && typeof bt.source === "object" ? (bt.source as Json) : null;
    const sourceId = typeof bt.source === "string" ? bt.source : typeof srcObj?.id === "string" ? srcObj.id : "";
    const payoutObj = (sourceId ? payoutById.get(sourceId) : undefined) ?? (srcObj?.object === "payout" ? srcObj : undefined);
    const payoutId = String(bt.payout ?? "") || (String(bt.type) === "payout" ? sourceId : "");
    const arrivalDate = unixOrIsoToDay(payoutObj?.arrival_date ?? srcObj?.arrival_date ?? bt.available_on);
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
    const exRate = typeof bt.exchange_rate === "number" && Number.isFinite(bt.exchange_rate) ? bt.exchange_rate : null;
    const feeDetails = parseStripeFeeDetails(bt.fee_details, div);

    emitStripeRows(
      {
        id,
        date,
        currency,
        gross,
        fee,
        net,
        rawType: String(bt.type ?? "charge"),
        reportingCategory: String(bt.reporting_category ?? ""),
        sourceId,
        payoutId,
        arrivalDate,
        ...(traceId ? { traceId } : {}),
        ...(statementDescriptor ? { statementDescriptor } : {}),
        ...(batchItemIds.length ? { batchItemIds } : {}),
        description: typeof bt.description === "string" ? bt.description : "",
        exchangeRate: exRate,
        feeDetails,
        fileName: file.name,
      },
      rows,
    );
  }

  // Reconcile against `/v1/balance` (available + pending per currency) when present
  const checks: StatementCheck[] = [];
  const bal = d.balance && typeof d.balance === "object" ? (d.balance as Json) : null;
  if (bal) {
    const totalsMinor = new Map<string, number>();
    for (const bucket of ["available", "pending"] as const) {
      const arr = bal[bucket];
      if (!Array.isArray(arr)) continue;
      for (const entry of arr) {
        if (!entry || typeof entry !== "object") continue;
        const e = entry as Json;
        const c = normCurrency(e.currency, "");
        const a = Number(e.amount ?? 0);
        if (c && Number.isFinite(a)) totalsMinor.set(c, (totalsMinor.get(c) ?? 0) + a);
      }
    }
    const syncedDay = unixOrIsoToDay(d.syncedAt) ?? "";
    for (const [cur, minorTotal] of totalsMinor.entries()) {
      const div = stripeDivisor(cur);
      const acct = `Stripe ${cur}`;
      const mine = rows.filter((r) => r.account === acct);
      if (!mine.length && minorTotal === 0) continue;
      const dates = mine.map((r) => r.date).sort();
      const first = dates[0] ?? syncedDay;
      const last = dates.at(-1) ?? syncedDay;
      checks.push({
        file: file.name,
        label: acct,
        period: [first, syncedDay > last ? syncedDay : last],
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
  const firstLine = text.replace(/^\ufeff+/, "").split(/\r?\n/, 1)[0] ?? "";
  if (!firstLine) return false;
  const cols = new Set(firstLine.split(",").map((c) => c.replace(/^"|"$/g, "").trim().toLowerCase()));
  if (cols.has("balance_transaction_id") && cols.has("fee") && cols.has("net") && (cols.has("gross") || cols.has("amount"))) {
    return true;
  }
  const hasId = cols.has("id");
  const hasFeeAndNet = cols.has("fee") && cols.has("net") && (cols.has("amount") || cols.has("gross"));
  const hasStripeDates =
    cols.has("created (utc)") || cols.has("available on (utc)") || cols.has("created_utc") || (cols.has("created") && cols.has("available_on"));
  const hasStripeType = cols.has("type") || cols.has("reporting_category") || cols.has("source");
  return hasId && hasFeeAndNet && hasStripeDates && hasStripeType;
}

/** Read a Stripe Balance Transaction CSV export identically to `stripeJson`. */
export function stripeCsv(file: StripeReaderFile): { rows: StatementRow[]; checks: StatementCheck[] } {
  const text = file.text ?? csvDecode(file.bytes);
  const [table] = csvTable(text);
  if (!table.length) return { rows: [], checks: [] };

  const header = table[0]!.map((h) => h.trim().toLowerCase());
  const idx = (...names: string[]): number => {
    for (const n of names) {
      const i = header.indexOf(n);
      if (i >= 0) return i;
    }
    return -1;
  };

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

  if (idCol < 0 || amtCol < 0 || createdCol < 0) {
    throw new Error("Stripe CSV missing required columns (id, amount/gross, created)");
  }

  // Sort chronologically if Stripe exported newest-first (Stripe Dashboard exports newest-first by default)
  const parsedItems: (EmitInput & { order: number })[] = [];
  for (let i = 1; i < table.length; i++) {
    const r = table[i]!;
    if (!r.length || r.every((c) => !c)) continue;
    const cell = (c: number) => (c >= 0 && c < r.length ? r[c]!.trim() : "");
    const id = cell(idCol);
    if (!id) continue;
    const date = unixOrIsoToDay(cell(createdCol));
    if (!date) continue;

    const currency = normCurrency(cell(curCol), "USD");
    const div = stripeDivisor(currency);
    const grossVal = money(cell(amtCol));
    if (grossVal === null) continue;
    const feeVal = feeCol >= 0 ? (money(cell(feeCol)) ?? 0) : 0;
    const netVal = netCol >= 0 ? (money(cell(netCol)) ?? roundUnit(grossVal - feeVal, div)) : roundUnit(grossVal - feeVal, div);

    const rawType = cell(typeCol) || "charge";
    const reportingCategory = cell(rcCol);
    const sourceId = cell(srcCol);
    const transferId = cell(transferCol);
    const payoutId = rawType.toLowerCase() === "payout" ? transferId || sourceId || id : transferId;
    const arrivalDate = unixOrIsoToDay(cell(transferDateCol)) ?? unixOrIsoToDay(cell(availCol));
    const exRate = fxCol >= 0 ? pyFloat(cell(fxCol)) : null;

    const cfAmt = cell(cfAmtCol);
    const cfCur = cell(cfCurCol).toUpperCase();
    const customerFacing = cfAmt && cfCur && cfCur !== currency ? `presentment=${cfAmt}_${cfCur}` : undefined;

    parsedItems.push({
      id,
      date,
      currency,
      gross: roundUnit(grossVal, div),
      fee: roundUnit(feeVal, div),
      net: roundUnit(netVal, div),
      rawType,
      reportingCategory,
      sourceId,
      payoutId,
      arrivalDate,
      description: cell(descCol),
      exchangeRate: exRate,
      customerFacing,
      fileName: file.name,
      order: i,
    });
  }

  parsedItems.sort((a, b) => a.date.localeCompare(b.date) || a.order - b.order);

  const rows: StatementRow[] = [];
  for (const item of parsedItems) emitStripeRows(item, rows);
  return { rows, checks: [] };
}
