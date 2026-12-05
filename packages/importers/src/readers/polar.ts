// Polar.sh Merchant-of-Record (MoR) reader (live API JSON sync `source: "polar"` + Polar CSV exports).
// Crucial MoR Accounting Rule:
//   Polar is the legal seller to end consumers and collects/remits global VAT, GST, and US sales tax under Polar's own
//   tax registrations. Therefore, OpenBooks books Polar revenue strictly on the EX-TAX / NET RESELLER SUBTOTAL basis
//   (never inflating turnover or VAT payable with consumer VAT/sales tax remitted by Polar!), records Polar platform
//   and payout fees explicitly (`mcat: "Fees"`), books ex-tax refunds accurately, captures product name (e.g. `BUFFR`)
//   and customer ISO country code for source-of-income analytics, and attaches `TransferLink` on Polar payouts so
//   Mercury (`COLUMN NA MERCURY`) or Israeli bank deposits match and deduplicate automatically.
import type { StatementCheck, StatementRow, TransferLink } from "@openbooks/schema";
import { csvDate, csvDecode, csvTable, money, squash } from "./csv.ts";
import { stripeDivisor } from "./stripe.ts";

export interface PolarReaderFile {
  name: string;
  bytes: Uint8Array;
  text?: string;
}

export interface PolarMoRSummary {
  currency: string;
  orderCount: number;
  exTaxGrossRevenue: number;
  morTaxRemittedByPolar: number;
  grossConsumerTotal: number;
  platformFees: number;
  payoutFees: number;
  exTaxRefunds: number;
  netResellerEarnings: number;
  totalPayouts: number;
  byProduct: Record<string, { orders: number; exTaxRevenue: number; morTax: number; refunds: number }>;
  byCountry: Record<string, { orders: number; exTaxRevenue: number; morTax: number }>;
}

type Json = Record<string, unknown>;

const roundUnit = (n: number, div: number): number => {
  if (!Number.isFinite(n)) return 0;
  const v = Math.round(n * div) / div;
  return Object.is(v, -0) ? 0 : v;
};

const fmtUnit = (n: number, div: number): string => {
  const decimals = div === 1 ? 0 : div === 1000 ? 3 : 2;
  return n.toFixed(decimals);
};

const normCurrency = (v: unknown, fallback = "USD"): string => {
  const s = typeof v === "string" ? v.trim().toUpperCase() : "";
  return /^[A-Z]{3}$/.test(s) ? s : fallback;
};

const normCountry = (v: unknown): string => {
  const s = typeof v === "string" ? v.trim().toUpperCase() : "";
  return /^[A-Z]{2}$/.test(s) ? s : "";
};

const parseDay = (v: unknown): string | null => {
  if (typeof v === "number" && Number.isFinite(v) && v > 0) {
    return new Date(v > 1e11 ? v : v * 1000).toISOString().slice(0, 10);
  }
  if (typeof v === "string") {
    const s = v.trim();
    if (!s) return null;
    if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
    const d = csvDate(s, "YYYY-MM-DD") ?? csvDate(s, "MM/DD/YYYY") ?? csvDate(s, "DD/MM/YYYY");
    if (d) return d;
    const ms = Date.parse(s);
    if (Number.isFinite(ms)) return new Date(ms).toISOString().slice(0, 10);
  }
  return null;
};

const numOrNull = (v: unknown): number | null => {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && v.trim() !== "") {
    const n = Number(v);
    if (Number.isFinite(n)) return n;
  }
  return null;
};

/**
 * Compute Polar ex-tax reseller subtotal (minor units in JSON API):
 * Polar orders carry `net_amount` (subtotal after discount, before MoR tax), or `subtotal_amount` - `discount_amount`,
 * or `total_amount` - `tax_amount`, or legacy `amount` (which in Polar API v1 before `net_amount` was already ex-tax!).
 * Never includes `tax_amount`!
 */
function resolveOrderExTaxMinor(o: Json): { exTaxMinor: number; morTaxMinor: number } {
  const taxMinor = Math.max(0, numOrNull(o.tax_amount) ?? 0);
  const netMinor = numOrNull(o.net_amount);
  if (netMinor !== null) return { exTaxMinor: netMinor, morTaxMinor: taxMinor };

  const subtotalMinor = numOrNull(o.subtotal_amount);
  const discountMinor = Math.max(0, numOrNull(o.discount_amount) ?? 0);
  if (subtotalMinor !== null) return { exTaxMinor: subtotalMinor - discountMinor, morTaxMinor: taxMinor };

  const totalMinor = numOrNull(o.total_amount);
  if (totalMinor !== null) return { exTaxMinor: totalMinor - taxMinor, morTaxMinor: taxMinor };

  const legacyAmount = numOrNull(o.amount) ?? 0;
  return { exTaxMinor: legacyAmount, morTaxMinor: taxMinor };
}

function resolveProductName(o: Json): string {
  const prod = o.product && typeof o.product === "object" ? (o.product as Json) : null;
  if (typeof prod?.name === "string" && prod.name.trim()) return squash(prod.name);
  if (typeof o.product_name === "string" && o.product_name.trim()) return squash(o.product_name);
  if (Array.isArray(o.items) && o.items.length > 0) {
    const first = o.items[0] as Json | undefined;
    const label = first?.label ?? (first?.product as Json | undefined)?.name;
    if (typeof label === "string" && label.trim()) return squash(label);
  }
  if (typeof o.description === "string" && o.description.trim()) return squash(o.description);
  return "Order";
}

function resolveCustomerCountry(o: Json): string {
  const bill = o.billing_address && typeof o.billing_address === "object" ? (o.billing_address as Json) : null;
  const cust = o.customer && typeof o.customer === "object" ? (o.customer as Json) : null;
  const custBill = cust?.billing_address && typeof cust.billing_address === "object" ? (cust.billing_address as Json) : null;
  const user = o.user && typeof o.user === "object" ? (o.user as Json) : null;
  return (
    normCountry(bill?.country) ||
    normCountry(custBill?.country) ||
    normCountry(cust?.country) ||
    normCountry(o.customer_country) ||
    normCountry(o.billing_country) ||
    normCountry(o.country) ||
    normCountry(user?.country)
  );
}

function resolveOrderFeeMinor(o: Json, feeByOrderId: ReadonlyMap<string, number>): number {
  const direct =
    numOrNull(o.platform_fee_amount) ?? numOrNull(o.platform_fee) ?? numOrNull(o.fee_amount) ?? numOrNull(o.processor_fee_amount) ?? numOrNull(o.fee);
  if (direct !== null) return Math.abs(direct);
  const id = typeof o.id === "string" ? o.id : "";
  return id ? Math.abs(feeByOrderId.get(id) ?? 0) : 0;
}

/** Read live Polar API sync file (`inbox/polar-sync.json`, `source: "polar"`). */
export function polarJson(file: PolarReaderFile): { rows: StatementRow[]; checks: StatementCheck[] } {
  const text = file.text ?? new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(file.bytes);
  const d = JSON.parse(text) as Json;
  const orders = Array.isArray(d.orders) ? (d.orders as Json[]) : [];
  const txns = Array.isArray(d.transactions) ? (d.transactions as Json[]) : [];
  const payouts = Array.isArray(d.payouts) ? (d.payouts as Json[]) : [];

  // Index platform/processor fees and standalone refunds/payouts from `/v1/transactions` when present
  const feeByOrderId = new Map<string, number>();
  const refundTxnsByOrderId = new Map<string, Json[]>();
  const standalonePayoutTxns: Json[] = [];
  const standaloneFeeTxns: Json[] = [];

  for (const t of txns) {
    if (!t || typeof t !== "object") continue;
    const txType = String(t.type ?? "").toLowerCase();
    const orderId = typeof t.order_id === "string" ? t.order_id : typeof (t.order as Json | undefined)?.id === "string" ? String((t.order as Json).id) : "";
    if (txType === "processor_fee" || txType === "fee" || txType === "platform_fee") {
      const amt = Math.abs(numOrNull(t.amount) ?? 0);
      if (orderId) {
        feeByOrderId.set(orderId, (feeByOrderId.get(orderId) ?? 0) + amt);
      } else if (!t.payout_id) {
        standaloneFeeTxns.push(t);
      }
    } else if (txType === "payment" && orderId) {
      const pf = numOrNull(t.platform_fee_amount) ?? numOrNull(t.platform_fee) ?? numOrNull(t.fee_amount) ?? numOrNull(t.processor_fee_amount);
      if (pf !== null && Math.abs(pf) > 0 && !feeByOrderId.has(orderId)) {
        feeByOrderId.set(orderId, Math.abs(pf));
      }
    } else if (txType === "refund" && orderId) {
      const list = refundTxnsByOrderId.get(orderId) ?? [];
      list.push(t);
      refundTxnsByOrderId.set(orderId, list);
    } else if (txType === "payout") {
      standalonePayoutTxns.push(t);
    }
  }

  const rows: StatementRow[] = [];

  // Sort orders chronologically
  const sortedOrders = [...orders].sort((a, b) => {
    const da = String(a.created_at ?? "");
    const db = String(b.created_at ?? "");
    return da.localeCompare(db) || String(a.id ?? "").localeCompare(String(b.id ?? ""));
  });

  for (const o of sortedOrders) {
    if (!o || typeof o !== "object") continue;
    const id = typeof o.id === "string" ? o.id.trim() : "";
    if (!id) continue;
    const status = String(o.status ?? "paid").toLowerCase();
    if (status === "pending" || status === "draft" || status === "void" || status === "unpaid") continue;

    const date = parseDay(o.created_at);
    if (!date) continue;
    const currency = normCurrency(o.currency, "USD");
    const div = stripeDivisor(currency);
    const acct = `Polar ${currency}`;
    const product = resolveProductName(o);
    const country = resolveCustomerCountry(o);

    const { exTaxMinor, morTaxMinor } = resolveOrderExTaxMinor(o);
    const exTax = roundUnit(exTaxMinor / div, div);
    const morTax = roundUnit(morTaxMinor / div, div);
    const feeMinor = resolveOrderFeeMinor(o, feeByOrderId);
    const fee = roundUnit(feeMinor / div, div);

    const memoParts = [`order=${id}`, `product=${product}`];
    if (country) memoParts.push(`country=${country}`);
    memoParts.push(`mor_tax=${fmtUnit(morTax, div)}`);
    if (o.billing_reason) memoParts.push(`reason=${String(o.billing_reason)}`);

    // 1. Ex-tax reseller revenue row (NEVER includes Polar MoR VAT/GST/sales tax!)
    if (exTax !== 0 || fee === 0) {
      rows.push({
        date,
        amount: exTax,
        desc: `Polar · ${product}`,
        memo: memoParts.join(" "),
        mcat: "Sales",
        kind: "order",
        currency,
        source: "polar",
        account: acct,
        file: file.name,
        page: rows.length + 1,
        key: id,
      });
    }

    // 2. Explicit Polar platform / processor fee row
    if (fee > 0) {
      rows.push({
        date,
        amount: roundUnit(-fee, div),
        desc: "Polar Platform Fee",
        memo: `order=${id} product=${product} platform_fee=${fmtUnit(fee, div)}`,
        mcat: "Fees",
        kind: "polar_fee",
        currency,
        source: "polar",
        account: acct,
        file: file.name,
        page: rows.length + 1,
        key: `${id}:fee`,
      });
    }

    // 3. Ex-tax refunds (either itemized `o.refunds`, `/v1/transactions` refund rows, or `o.refunded_amount`)
    const embeddedRefunds = Array.isArray(o.refunds) ? (o.refunds as Json[]) : [];
    const txRefunds = refundTxnsByOrderId.get(id) ?? [];
    if (embeddedRefunds.length > 0) {
      for (const rf of embeddedRefunds) {
        if (!rf || typeof rf !== "object") continue;
        const rfStatus = String(rf.status ?? "succeeded").toLowerCase();
        if (rfStatus === "failed" || rfStatus === "canceled" || rfStatus === "pending") continue;
        const rfId = typeof rf.id === "string" && rf.id ? rf.id : `${id}:refund`;
        const rfDate = parseDay(rf.created_at) ?? date;
        // In Polar API, refund.amount is ex-tax and refund.tax_amount is MoR tax refunded by Polar
        const rfExTaxMinor = Math.abs(numOrNull(rf.amount) ?? 0);
        const rfTaxMinor = Math.abs(numOrNull(rf.tax_amount) ?? 0);
        const rfExTax = roundUnit(rfExTaxMinor / div, div);
        const rfMorTax = roundUnit(rfTaxMinor / div, div);
        if (rfExTax > 0) {
          rows.push({
            date: rfDate,
            amount: roundUnit(-rfExTax, div),
            desc: `Polar Refund · ${product}`,
            memo: `[refund] order=${id} refund=${rfId}${country ? ` country=${country}` : ""} mor_tax_refunded=${fmtUnit(rfMorTax, div)}`,
            mcat: "Refund",
            kind: "refund",
            currency,
            source: "polar",
            account: acct,
            file: file.name,
            page: rows.length + 1,
            key: rfId,
          });
        }
      }
    } else if (txRefunds.length > 0) {
      for (const rf of txRefunds) {
        const rfId = typeof rf.id === "string" && rf.id ? rf.id : `${id}:refund`;
        const rfDate = parseDay(rf.created_at) ?? date;
        const rfTaxMinor = Math.abs(numOrNull(rf.tax_amount) ?? 0);
        const rawRfAmt = Math.abs(numOrNull(rf.net_amount) ?? numOrNull(rf.amount) ?? 0);
        // If `total_amount` was passed instead of ex-tax `amount`, strip tax
        const rfExTax = roundUnit(rawRfAmt / div, div);
        const rfMorTax = roundUnit(rfTaxMinor / div, div);
        if (rfExTax > 0) {
          rows.push({
            date: rfDate,
            amount: roundUnit(-rfExTax, div),
            desc: `Polar Refund · ${product}`,
            memo: `[refund] order=${id} refund=${rfId}${country ? ` country=${country}` : ""} mor_tax_refunded=${fmtUnit(rfMorTax, div)}`,
            mcat: "Refund",
            kind: "refund",
            currency,
            source: "polar",
            account: acct,
            file: file.name,
            page: rows.length + 1,
            key: rfId,
          });
        }
      }
    } else {
      const refundedMinor = Math.abs(numOrNull(o.refunded_amount) ?? 0);
      const refundedTaxMinor = Math.abs(numOrNull(o.refunded_tax_amount) ?? 0);
      if (refundedMinor > 0) {
        const rfDate = parseDay(o.refunded_at ?? o.modified_at ?? o.updated_at) ?? date;
        const rfExTax = roundUnit(refundedMinor / div, div);
        const rfMorTax = roundUnit(refundedTaxMinor / div, div);
        rows.push({
          date: rfDate,
          amount: roundUnit(-rfExTax, div),
          desc: `Polar Refund · ${product}`,
          memo: `[refund] order=${id}${country ? ` country=${country}` : ""} mor_tax_refunded=${fmtUnit(rfMorTax, div)}`,
          mcat: "Refund",
          kind: "refund",
          currency,
          source: "polar",
          account: acct,
          file: file.name,
          page: rows.length + 1,
          key: `${id}:refund`,
        });
      }
    }
  }

  // Standalone fees (not tied to an order or payout)
  for (const tf of standaloneFeeTxns) {
    const fid = typeof tf.id === "string" && tf.id ? tf.id : "";
    const date = parseDay(tf.created_at);
    if (!fid || !date) continue;
    const currency = normCurrency(tf.currency, "USD");
    const div = stripeDivisor(currency);
    const fee = roundUnit(Math.abs(numOrNull(tf.amount) ?? 0) / div, div);
    if (fee <= 0) continue;
    rows.push({
      date,
      amount: roundUnit(-fee, div),
      desc: "Polar Platform Fee",
      memo: `tx=${fid}`,
      mcat: "Fees",
      kind: "polar_fee",
      currency,
      source: "polar",
      account: `Polar ${currency}`,
      file: file.name,
      page: rows.length + 1,
      key: fid,
    });
  }

  // 4. Polar Payouts (`payouts` list + standalone `type === "payout"` transactions, deduplicated by id)
  const seenPayouts = new Set<string>();
  const allPayouts = [...payouts, ...standalonePayoutTxns].sort((a, b) => String(a.created_at ?? "").localeCompare(String(b.created_at ?? "")));
  for (const p of allPayouts) {
    if (!p || typeof p !== "object") continue;
    const pid = typeof p.id === "string" ? p.id.trim() : "";
    if (!pid || seenPayouts.has(pid)) continue;
    const pStatus = String(p.status ?? "succeeded").toLowerCase();
    if (pStatus === "canceled" || pStatus === "failed" || pStatus === "pending") continue;
    seenPayouts.add(pid);

    const date = parseDay(p.paid_at ?? p.created_at);
    if (!date) continue;
    const currency = normCurrency(p.currency, "USD");
    const div = stripeDivisor(currency);
    const acct = `Polar ${currency}`;

    // Polar payout object: `gross_amount` (total withdrawn from Polar balance), `fees_amount` (payout fee), `amount` (net sent to bank)
    // OR transaction object: `amount` = -4664 (or +4664), `fee_amount` / `fees_amount` = 200, `account_currency`, `account_amount`
    const feesMinor = Math.abs(numOrNull(p.fees_amount) ?? numOrNull(p.fee_amount) ?? numOrNull(p.fee) ?? 0);
    const grossMinorRaw = numOrNull(p.gross_amount);
    const amtMinorRaw = Math.abs(numOrNull(p.net_amount) ?? numOrNull(p.amount) ?? 0);
    const netToBankMinor =
      grossMinorRaw !== null && amtMinorRaw === Math.abs(grossMinorRaw) && feesMinor > 0 ? Math.abs(grossMinorRaw) - feesMinor : amtMinorRaw;

    const payoutFee = roundUnit(feesMinor / div, div);
    const netToBank = roundUnit(netToBankMinor / div, div);

    const targetCurrency = normCurrency(p.account_currency ?? p.destination_currency ?? currency, currency);
    const targetDiv = stripeDivisor(targetCurrency);
    const targetAmtMinor = numOrNull(p.account_amount ?? p.destination_amount);
    const targetAmount = targetAmtMinor !== null ? roundUnit(Math.abs(targetAmtMinor) / targetDiv, targetDiv) : netToBank;
    const eta = parseDay(p.arrival_date ?? p.paid_at ?? p.estimated_arrival) ?? date;
    const refId = typeof p.transfer_id === "string" && p.transfer_id ? p.transfer_id : pid;

    if (payoutFee > 0) {
      rows.push({
        date,
        amount: roundUnit(-payoutFee, div),
        desc: "Polar Payout Fee",
        memo: `payout=${pid} payout_fee=${fmtUnit(payoutFee, div)}`,
        mcat: "Fees",
        kind: "polar_fee",
        currency,
        source: "polar",
        account: acct,
        file: file.name,
        page: rows.length + 1,
        key: `${pid}:fee`,
      });
    }

    if (netToBank > 0) {
      const pTxId = typeof p.transaction_id === "string" && p.transaction_id ? p.transaction_id : pid;
      const attempts = Array.isArray(p.attempts) ? (p.attempts as Json[]) : [];
      const procId = attempts.map((a) => (typeof a?.processor_id === "string" ? a.processor_id.trim() : "")).find(Boolean) ?? "";
      const batchItemIds = txns
        .filter((t) => t && String(t.type ?? "").toLowerCase() === "payment" && (t.payout_transaction_id === pTxId || t.payout_id === pid))
        .map((t) => (typeof t.order_id === "string" && t.order_id ? t.order_id : typeof t.id === "string" ? t.id : ""))
        .filter(Boolean);
      const link: TransferLink = {
        to: { amount: targetAmount, currency: targetCurrency },
        ...(eta ? { eta } : {}),
        ref: refId,
        party: "Polar Payout",
        ...(payoutFee > 0 ? { fee: payoutFee } : {}),
        payoutId: procId || pTxId,
        ...(refId.startsWith("tr_") ? { transferId: refId } : {}),
        descriptor: "POLAR",
        ...(batchItemIds.length ? { batchItemIds } : {}),
      };
      rows.push({
        date,
        amount: roundUnit(-netToBank, div),
        desc: "Polar Payout",
        memo: `payout=${pid}${refId !== pid ? ` ref=${refId}` : ""}`,
        mcat: "Transfer",
        kind: "payout",
        currency,
        source: "polar",
        account: acct,
        file: file.name,
        page: rows.length + 1,
        key: pid,
        link,
      });
    }
  }

  rows.sort((a, b) => a.date.localeCompare(b.date) || a.page - b.page);
  return { rows: rows.map((r, idx) => ({ ...r, page: idx + 1 })), checks: [] };
}

/** Detect Polar.sh CSV export headers. */
export function isPolarCsvHeader(text: string): boolean {
  const firstLine = text.replace(/^\ufeff+/, "").split(/\r?\n/, 1)[0] ?? "";
  if (!firstLine) return false;
  const cols = new Set(firstLine.split(",").map((c) => c.replace(/^"|"$/g, "").trim().toLowerCase()));
  if ([...cols].some((c) => c.includes("polar"))) return true;
  const hasOrderId = cols.has("order_id") || cols.has("order id");
  const hasTax = cols.has("tax_amount") || cols.has("tax amount") || cols.has("mor_tax");
  const hasPolarFields =
    cols.has("platform_fee") ||
    cols.has("platform_fee_amount") ||
    cols.has("platform fee") ||
    cols.has("product_name") ||
    cols.has("product") ||
    cols.has("billing_reason") ||
    cols.has("customer_country") ||
    cols.has("billing_country");
  return hasOrderId && hasTax && hasPolarFields;
}

/** Read a Polar.sh Orders / Payouts CSV export using the exact same MoR ex-tax rules as `polarJson`. */
export function polarCsv(file: PolarReaderFile): { rows: StatementRow[]; checks: StatementCheck[] } {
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

  const idCol = idx("order_id", "order id", "id", "transaction_id");
  const typeCol = idx("type", "row_type");
  const statusCol = idx("status");
  const dateCol = idx("created_at", "date", "created", "paid_at");
  const prodCol = idx("product_name", "product", "item", "description");
  const curCol = idx("currency");
  const subCol = idx("subtotal_amount", "subtotal", "amount");
  const discCol = idx("discount_amount", "discount");
  const netCol = idx("net_amount", "ex_tax_amount", "net_subtotal");
  const taxCol = idx("tax_amount", "tax", "mor_tax", "vat_amount");
  const totCol = idx("total_amount", "total", "gross_total");
  const feeCol = idx("platform_fee", "platform_fee_amount", "platform fee", "fee", "processor_fee");
  const refAmtCol = idx("refunded_amount", "refund_amount", "refund");
  const refTaxCol = idx("refunded_tax_amount", "refund_tax");
  const refDateCol = idx("refunded_at", "refund_date");
  const countryCol = idx("customer_country", "billing_country", "country", "country_code");
  const payoutIdCol = idx("payout_id", "transfer_id", "payout_ref");
  const etaCol = idx("arrival_date", "estimated_arrival", "eta");
  const targetAmtCol = idx("account_amount", "destination_amount", "payout_amount");
  const targetCurCol = idx("account_currency", "destination_currency");

  if (idCol < 0 || dateCol < 0) {
    throw new Error("Polar CSV missing required columns (order_id/id, created_at/date)");
  }

  const rows: StatementRow[] = [];

  for (let i = 1; i < table.length; i++) {
    const r = table[i]!;
    if (!r.length || r.every((c) => !c)) continue;
    const cell = (c: number) => (c >= 0 && c < r.length ? r[c]!.trim() : "");

    const id = cell(idCol) || `row-${i}`;
    const rowType = cell(typeCol).toLowerCase();
    const status = cell(statusCol).toLowerCase();
    if (status === "pending" || status === "draft" || status === "void" || status === "unpaid" || status === "canceled") continue;

    const date = parseDay(cell(dateCol));
    if (!date) continue;

    const currency = normCurrency(cell(curCol), "USD");
    const div = stripeDivisor(currency);
    const acct = `Polar ${currency}`;

    // Handle explicit payout row in CSV
    if (rowType === "payout" || status === "payout" || cell(prodCol).toLowerCase() === "payout") {
      const feeVal = Math.abs(money(cell(feeCol)) ?? 0);
      const rawAmt = Math.abs(money(cell(netCol)) ?? money(cell(subCol)) ?? money(cell(totCol)) ?? 0);
      const netToBank = roundUnit(rawAmt, div);
      const payoutFee = roundUnit(feeVal, div);
      const targetCurrency = normCurrency(cell(targetCurCol), currency);
      const targetDiv = stripeDivisor(targetCurrency);
      const targetAmount = roundUnit(Math.abs(money(cell(targetAmtCol)) ?? netToBank), targetDiv);
      const eta = parseDay(cell(etaCol)) ?? date;
      const refId = cell(payoutIdCol) || id;

      if (payoutFee > 0) {
        rows.push({
          date,
          amount: roundUnit(-payoutFee, div),
          desc: "Polar Payout Fee",
          memo: `payout=${id} payout_fee=${fmtUnit(payoutFee, div)}`,
          mcat: "Fees",
          kind: "polar_fee",
          currency,
          source: "polar",
          account: acct,
          file: file.name,
          page: rows.length + 1,
          key: `${id}:fee`,
        });
      }
      if (netToBank > 0) {
        rows.push({
          date,
          amount: roundUnit(-netToBank, div),
          desc: "Polar Payout",
          memo: `payout=${id}${refId !== id ? ` ref=${refId}` : ""}`,
          mcat: "Transfer",
          kind: "payout",
          currency,
          source: "polar",
          account: acct,
          file: file.name,
          page: rows.length + 1,
          key: id,
          link: {
            to: { amount: targetAmount, currency: targetCurrency },
            ...(eta ? { eta } : {}),
            ref: refId,
            party: "Polar Payout",
            ...(payoutFee > 0 ? { fee: payoutFee } : {}),
          },
        });
      }
      continue;
    }

    const product = squash(cell(prodCol)) || "Order";
    const country = normCountry(cell(countryCol));
    const morTax = roundUnit(Math.max(0, money(cell(taxCol)) ?? 0), div);

    let exTax: number | null = netCol >= 0 ? money(cell(netCol)) : null;
    if (exTax === null && subCol >= 0) {
      const sub = money(cell(subCol));
      const disc = Math.max(0, money(cell(discCol)) ?? 0);
      if (sub !== null) exTax = sub - disc;
    }
    if (exTax === null && totCol >= 0) {
      const tot = money(cell(totCol));
      if (tot !== null) exTax = tot - morTax;
    }
    if (exTax === null) continue;
    exTax = roundUnit(exTax, div);

    const fee = roundUnit(Math.abs(money(cell(feeCol)) ?? 0), div);
    const refundedExTax = roundUnit(Math.abs(money(cell(refAmtCol)) ?? 0), div);
    const refundedMorTax = roundUnit(Math.abs(money(cell(refTaxCol)) ?? 0), div);

    const memoParts = [`order=${id}`, `product=${product}`];
    if (country) memoParts.push(`country=${country}`);
    memoParts.push(`mor_tax=${fmtUnit(morTax, div)}`);

    if (exTax !== 0 || fee === 0) {
      rows.push({
        date,
        amount: exTax,
        desc: `Polar · ${product}`,
        memo: memoParts.join(" "),
        mcat: "Sales",
        kind: "order",
        currency,
        source: "polar",
        account: acct,
        file: file.name,
        page: rows.length + 1,
        key: id,
      });
    }

    if (fee > 0) {
      rows.push({
        date,
        amount: roundUnit(-fee, div),
        desc: "Polar Platform Fee",
        memo: `order=${id} product=${product} platform_fee=${fmtUnit(fee, div)}`,
        mcat: "Fees",
        kind: "polar_fee",
        currency,
        source: "polar",
        account: acct,
        file: file.name,
        page: rows.length + 1,
        key: `${id}:fee`,
      });
    }

    if (refundedExTax > 0) {
      const rfDate = parseDay(cell(refDateCol)) ?? date;
      rows.push({
        date: rfDate,
        amount: roundUnit(-refundedExTax, div),
        desc: `Polar Refund · ${product}`,
        memo: `[refund] order=${id}${country ? ` country=${country}` : ""} mor_tax_refunded=${fmtUnit(refundedMorTax, div)}`,
        mcat: "Refund",
        kind: "refund",
        currency,
        source: "polar",
        account: acct,
        file: file.name,
        page: rows.length + 1,
        key: `${id}:refund`,
      });
    }
  }

  rows.sort((a, b) => a.date.localeCompare(b.date) || a.page - b.page);
  return { rows: rows.map((r, idx) => ({ ...r, page: idx + 1 })), checks: [] };
}

/** Extract structured Merchant-of-Record ex-tax revenue, Polar-remitted VAT/GST, fees, refunds, and country/product breakdown. */
export function extractPolarSummary(file: PolarReaderFile): PolarMoRSummary {
  const isJson = file.name.toLowerCase().endsWith(".json");
  const { rows } = isJson ? polarJson(file) : polarCsv(file);
  const currency = rows[0]?.currency ?? "USD";
  const div = stripeDivisor(currency);
  const rU = (n: number) => roundUnit(n, div);

  let orderCount = 0;
  let exTaxGrossRevenue = 0;
  let morTaxRemittedByPolar = 0;
  let platformFees = 0;
  let payoutFees = 0;
  let exTaxRefunds = 0;
  let totalPayouts = 0;
  const byProduct: PolarMoRSummary["byProduct"] = {};
  const byCountry: PolarMoRSummary["byCountry"] = {};

  for (const r of rows) {
    const prodMatch = /\bproduct=([^\s]+(?:\s+(?![a-z_]+=)[^\s]+)*)/.exec(r.memo ?? "");
    const countryMatch = /\bcountry=([A-Z]{2})\b/.exec(r.memo ?? "");
    const morTaxMatch = /\bmor_tax=([0-9.]+)\b/.exec(r.memo ?? "");
    const product = prodMatch?.[1] ?? r.desc.replace(/^Polar(?:\s+Refund)?\s*·\s*/, "");
    const country = countryMatch?.[1] ?? "UNKNOWN";
    const morTax = morTaxMatch?.[1] ? Number(morTaxMatch[1]) : 0;

    if (r.kind === "order") {
      orderCount++;
      exTaxGrossRevenue = rU(exTaxGrossRevenue + r.amount);
      morTaxRemittedByPolar = rU(morTaxRemittedByPolar + morTax);
      const bp = (byProduct[product] ??= { orders: 0, exTaxRevenue: 0, morTax: 0, refunds: 0 });
      bp.orders++;
      bp.exTaxRevenue = rU(bp.exTaxRevenue + r.amount);
      bp.morTax = rU(bp.morTax + morTax);

      const bc = (byCountry[country] ??= { orders: 0, exTaxRevenue: 0, morTax: 0 });
      bc.orders++;
      bc.exTaxRevenue = rU(bc.exTaxRevenue + r.amount);
      bc.morTax = rU(bc.morTax + morTax);
    } else if (r.kind === "polar_fee") {
      if (r.desc.includes("Payout")) payoutFees = rU(payoutFees + Math.abs(r.amount));
      else platformFees = rU(platformFees + Math.abs(r.amount));
    } else if (r.kind === "refund") {
      const rfAmt = Math.abs(r.amount);
      exTaxRefunds = rU(exTaxRefunds + rfAmt);
      if (byProduct[product]) byProduct[product]!.refunds = rU(byProduct[product]!.refunds + rfAmt);
    } else if (r.kind === "payout") {
      totalPayouts = rU(totalPayouts + Math.abs(r.amount));
    }
  }

  const grossConsumerTotal = rU(exTaxGrossRevenue + morTaxRemittedByPolar);
  const netResellerEarnings = rU(exTaxGrossRevenue - exTaxRefunds - platformFees - payoutFees);

  return {
    currency,
    orderCount,
    exTaxGrossRevenue,
    morTaxRemittedByPolar,
    grossConsumerTotal,
    platformFees,
    payoutFees,
    exTaxRefunds,
    netResellerEarnings,
    totalPayouts,
    byProduct,
    byCountry,
  };
}
