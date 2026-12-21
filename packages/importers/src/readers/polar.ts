// Polar.sh Merchant-of-Record (MoR) reader (live API JSON sync `source: "polar"` + Polar CSV exports).
// Polar is the legal seller and collects/remits consumer VAT/GST/sales tax, so OpenBooks books revenue strictly
// EX-TAX (net reseller subtotal), records platform/payout fees explicitly (`mcat: "Fees"`), books ex-tax refunds,
// captures product name and customer ISO country, and attaches `TransferLink` on payouts for automatic bank matching.
import type { StatementCheck, StatementRow, TransferLink } from "@openbooks/schema";
import { money, squash } from "./csv.ts";
import {
  firstCsvCols,
  fmtUnit,
  normCurrency,
  numOrNull,
  parseProcessorDay,
  readJsonPayload,
  readProcessorTable,
  roundUnit,
  sortAndNumberRows,
  type Json,
  type ProcessorReaderFile,
} from "./processor-common.ts";
import { stripeDivisor } from "./stripe.ts";

export type PolarReaderFile = ProcessorReaderFile;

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

const normCountry = (v: unknown): string => {
  const s = typeof v === "string" ? v.trim().toUpperCase() : "";
  return /^[A-Z]{2}$/.test(s) ? s : "";
};
const parseDay = (v: unknown): string | null => parseProcessorDay(v, { dmy: true });
const asObj = (v: unknown): Json | null => (v && typeof v === "object" ? (v as Json) : null);
const strId = (v: unknown): string => (typeof v === "string" ? v.trim() : "");

/** Compute Polar ex-tax reseller subtotal (minor units in JSON API): never includes `tax_amount`. */
function resolveOrderExTaxMinor(o: Json): { exTaxMinor: number; morTaxMinor: number } {
  const taxMinor = Math.max(0, numOrNull(o.tax_amount) ?? 0);
  const netMinor = numOrNull(o.net_amount);
  if (netMinor !== null) return { exTaxMinor: netMinor, morTaxMinor: taxMinor };
  const subtotalMinor = numOrNull(o.subtotal_amount);
  if (subtotalMinor !== null) return { exTaxMinor: subtotalMinor - Math.max(0, numOrNull(o.discount_amount) ?? 0), morTaxMinor: taxMinor };
  const totalMinor = numOrNull(o.total_amount);
  if (totalMinor !== null) return { exTaxMinor: totalMinor - taxMinor, morTaxMinor: taxMinor };
  return { exTaxMinor: numOrNull(o.amount) ?? 0, morTaxMinor: taxMinor };
}

function resolveProductName(o: Json): string {
  const first = Array.isArray(o.items) ? asObj(o.items[0]) : null;
  for (const cand of [asObj(o.product)?.name, o.product_name, first?.label, asObj(first?.product)?.name, o.description]) {
    if (typeof cand === "string" && cand.trim()) return squash(cand);
  }
  return "Order";
}

function resolveCustomerCountry(o: Json): string {
  const bill = asObj(o.billing_address),
    cust = asObj(o.customer),
    custBill = asObj(cust?.billing_address),
    user = asObj(o.user);
  for (const c of [bill?.country, custBill?.country, cust?.country, o.customer_country, o.billing_country, o.country, user?.country]) {
    const code = normCountry(c);
    if (code) return code;
  }
  return "";
}

const firstFeeMinor = (o: Json): number | null =>
  numOrNull(o.platform_fee_amount) ?? numOrNull(o.platform_fee) ?? numOrNull(o.fee_amount) ?? numOrNull(o.processor_fee_amount) ?? numOrNull(o.fee);

/** Unified row emitter shared by `polarJson` and `polarCsv` so every MoR row shape is defined once. */
function makePolarEmitter(rows: StatementRow[], fileName: string) {
  const push = (
    date: string,
    currency: string,
    amount: number,
    desc: string,
    memo: string,
    mcat: string,
    kind: StatementRow["kind"],
    key: string,
    link?: TransferLink,
  ) =>
    rows.push({
      date,
      amount,
      desc,
      memo,
      mcat,
      kind,
      currency,
      source: "polar",
      account: `Polar ${currency}`,
      file: fileName,
      page: rows.length + 1,
      key,
      ...(link ? { link } : {}),
    });

  return {
    order(p: {
      id: string;
      date: string;
      currency: string;
      div: number;
      product: string;
      country: string;
      exTax: number;
      morTax: number;
      fee: number;
      reason?: string;
    }) {
      const memo = [`order=${p.id}`, `product=${p.product}`];
      if (p.country) memo.push(`country=${p.country}`);
      memo.push(`mor_tax=${fmtUnit(p.morTax, p.div)}`);
      if (p.reason) memo.push(`reason=${p.reason}`);
      if (p.exTax !== 0 || p.fee === 0) push(p.date, p.currency, p.exTax, `Polar · ${p.product}`, memo.join(" "), "Sales", "order", p.id);
      if (p.fee > 0)
        push(
          p.date,
          p.currency,
          roundUnit(-p.fee, p.div),
          "Polar Platform Fee",
          `order=${p.id} product=${p.product} platform_fee=${fmtUnit(p.fee, p.div)}`,
          "Fees",
          "polar_fee",
          `${p.id}:fee`,
        );
    },
    fee: (id: string, date: string, currency: string, div: number, fee: number, desc: string, memo: string, key = id) =>
      fee > 0 && push(date, currency, roundUnit(-fee, div), desc, memo, "Fees", "polar_fee", key),
    refund(p: {
      orderId: string;
      key: string;
      refundId?: string;
      date: string;
      currency: string;
      div: number;
      product: string;
      country: string;
      exTax: number;
      morTax: number;
    }) {
      if (p.exTax <= 0) return;
      const memo = `[refund] order=${p.orderId}${p.refundId ? ` refund=${p.refundId}` : ""}${p.country ? ` country=${p.country}` : ""} mor_tax_refunded=${fmtUnit(p.morTax, p.div)}`;
      push(p.date, p.currency, roundUnit(-p.exTax, p.div), `Polar Refund · ${p.product}`, memo, "Refund", "refund", p.key);
    },
    payout(p: {
      id: string;
      refId: string;
      date: string;
      currency: string;
      div: number;
      netToBank: number;
      payoutFee: number;
      link: TransferLink;
    }) {
      if (p.payoutFee > 0)
        push(
          p.date,
          p.currency,
          roundUnit(-p.payoutFee, p.div),
          "Polar Payout Fee",
          `payout=${p.id} payout_fee=${fmtUnit(p.payoutFee, p.div)}`,
          "Fees",
          "polar_fee",
          `${p.id}:fee`,
        );
      if (p.netToBank > 0)
        push(
          p.date,
          p.currency,
          roundUnit(-p.netToBank, p.div),
          "Polar Payout",
          `payout=${p.id}${p.refId !== p.id ? ` ref=${p.refId}` : ""}`,
          "Transfer",
          "payout",
          p.id,
          p.link,
        );
    },
  };
}

/** Read live Polar API sync file (`inbox/polar-sync.json`, `source: "polar"`). */
export function polarJson(file: PolarReaderFile): { rows: StatementRow[]; checks: StatementCheck[] } {
  const d = readJsonPayload(file);
  const orders = Array.isArray(d.orders) ? (d.orders as Json[]) : [];
  const txns = Array.isArray(d.transactions) ? (d.transactions as Json[]) : [];
  const payouts = Array.isArray(d.payouts) ? (d.payouts as Json[]) : [];

  const feeByOrderId = new Map<string, number>();
  const refundTxnsByOrderId = new Map<string, Json[]>();
  const standalonePayoutTxns: Json[] = [];
  const standaloneFeeTxns: Json[] = [];

  for (const t of txns) {
    if (!asObj(t)) continue;
    const txType = String(t.type ?? "").toLowerCase();
    const orderId = strId(t.order_id) || strId(asObj(t.order)?.id);
    if (txType === "processor_fee" || txType === "fee" || txType === "platform_fee") {
      const amt = Math.abs(numOrNull(t.amount) ?? 0);
      if (orderId) feeByOrderId.set(orderId, (feeByOrderId.get(orderId) ?? 0) + amt);
      else if (!t.payout_id) standaloneFeeTxns.push(t);
    } else if (txType === "payment" && orderId) {
      const pf = firstFeeMinor(t);
      if (pf !== null && Math.abs(pf) > 0 && !feeByOrderId.has(orderId)) feeByOrderId.set(orderId, Math.abs(pf));
    } else if (txType === "refund" && orderId) {
      const list = refundTxnsByOrderId.get(orderId) ?? [];
      list.push(t);
      refundTxnsByOrderId.set(orderId, list);
    } else if (txType === "payout") {
      standalonePayoutTxns.push(t);
    }
  }

  const rows: StatementRow[] = [];
  const emit = makePolarEmitter(rows, file.name);

  const sortedOrders = [...orders].sort(
    (a, b) => String(a.created_at ?? "").localeCompare(String(b.created_at ?? "")) || String(a.id ?? "").localeCompare(String(b.id ?? "")),
  );
  for (const o of sortedOrders) {
    if (!asObj(o)) continue;
    const id = strId(o.id);
    if (!id || ["pending", "draft", "void", "unpaid"].includes(String(o.status ?? "paid").toLowerCase())) continue;
    const date = parseDay(o.created_at);
    if (!date) continue;

    const currency = normCurrency(o.currency, "USD");
    const div = stripeDivisor(currency);
    const product = resolveProductName(o);
    const country = resolveCustomerCountry(o);
    const { exTaxMinor, morTaxMinor } = resolveOrderExTaxMinor(o);
    const directFee = firstFeeMinor(o);
    const feeMinor = directFee !== null ? Math.abs(directFee) : Math.abs(feeByOrderId.get(id) ?? 0);

    emit.order({
      id,
      date,
      currency,
      div,
      product,
      country,
      exTax: roundUnit(exTaxMinor / div, div),
      morTax: roundUnit(morTaxMinor / div, div),
      fee: roundUnit(feeMinor / div, div),
      ...(o.billing_reason ? { reason: String(o.billing_reason) } : {}),
    });

    const embeddedRefunds = Array.isArray(o.refunds) ? (o.refunds as Json[]) : [];
    const refundList = embeddedRefunds.length ? embeddedRefunds : (refundTxnsByOrderId.get(id) ?? []);
    if (refundList.length) {
      const fromEmbedded = embeddedRefunds.length > 0;
      for (const rf of refundList) {
        if (!asObj(rf)) continue;
        if (fromEmbedded && ["failed", "canceled", "pending"].includes(String(rf.status ?? "succeeded").toLowerCase())) continue;
        const rfId = strId(rf.id) || `${id}:refund`;
        const rfAmtMinor = Math.abs((fromEmbedded ? numOrNull(rf.amount) : (numOrNull(rf.net_amount) ?? numOrNull(rf.amount))) ?? 0);
        emit.refund({
          orderId: id,
          key: rfId,
          refundId: rfId,
          date: parseDay(rf.created_at) ?? date,
          currency,
          div,
          product,
          country,
          exTax: roundUnit(rfAmtMinor / div, div),
          morTax: roundUnit(Math.abs(numOrNull(rf.tax_amount) ?? 0) / div, div),
        });
      }
    } else {
      const refundedMinor = Math.abs(numOrNull(o.refunded_amount) ?? 0);
      emit.refund({
        orderId: id,
        key: `${id}:refund`,
        date: parseDay(o.refunded_at ?? o.modified_at ?? o.updated_at) ?? date,
        currency,
        div,
        product,
        country,
        exTax: roundUnit(refundedMinor / div, div),
        morTax: roundUnit(Math.abs(numOrNull(o.refunded_tax_amount) ?? 0) / div, div),
      });
    }
  }

  for (const tf of standaloneFeeTxns) {
    const fid = strId(tf.id),
      date = parseDay(tf.created_at);
    if (!fid || !date) continue;
    const currency = normCurrency(tf.currency, "USD"),
      div = stripeDivisor(currency);
    emit.fee(fid, date, currency, div, roundUnit(Math.abs(numOrNull(tf.amount) ?? 0) / div, div), "Polar Platform Fee", `tx=${fid}`);
  }

  const seenPayouts = new Set<string>();
  const allPayouts = [...payouts, ...standalonePayoutTxns].sort((a, b) => String(a.created_at ?? "").localeCompare(String(b.created_at ?? "")));
  for (const p of allPayouts) {
    if (!asObj(p)) continue;
    const pid = strId(p.id);
    if (!pid || seenPayouts.has(pid) || ["canceled", "failed", "pending"].includes(String(p.status ?? "succeeded").toLowerCase())) continue;
    seenPayouts.add(pid);
    const date = parseDay(p.paid_at ?? p.created_at);
    if (!date) continue;

    const currency = normCurrency(p.currency, "USD"),
      div = stripeDivisor(currency);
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
    const refId = strId(p.transfer_id) || pid;
    const pTxId = strId(p.transaction_id) || pid;
    const attempts = Array.isArray(p.attempts) ? (p.attempts as Json[]) : [];
    const procId = attempts.map((a) => strId(a?.processor_id)).find(Boolean) ?? "";
    const batchItemIds = txns
      .filter((t) => t && String(t.type ?? "").toLowerCase() === "payment" && (t.payout_transaction_id === pTxId || t.payout_id === pid))
      .map((t) => strId(t.order_id) || strId(t.id))
      .filter(Boolean);

    emit.payout({
      id: pid,
      refId,
      date,
      currency,
      div,
      netToBank,
      payoutFee,
      link: {
        to: { amount: targetAmount, currency: targetCurrency },
        ...(eta ? { eta } : {}),
        ref: refId,
        party: "Polar Payout",
        ...(payoutFee > 0 ? { fee: payoutFee } : {}),
        payoutId: procId || pTxId,
        ...(refId.startsWith("tr_") ? { transferId: refId } : {}),
        descriptor: "POLAR",
        ...(batchItemIds.length ? { batchItemIds } : {}),
      },
    });
  }

  return { rows: sortAndNumberRows(rows), checks: [] };
}

/** Detect Polar.sh CSV export headers. */
export function isPolarCsvHeader(text: string): boolean {
  const cols = firstCsvCols(text);
  if (!cols.size) return false;
  if ([...cols].some((c) => c.includes("polar"))) return true;
  const hasOrderId = cols.has("order_id") || cols.has("order id");
  const hasTax = cols.has("tax_amount") || cols.has("tax amount") || cols.has("mor_tax");
  const hasPolarFields = [
    "platform_fee",
    "platform_fee_amount",
    "platform fee",
    "product_name",
    "product",
    "billing_reason",
    "customer_country",
    "billing_country",
  ].some((k) => cols.has(k));
  return hasOrderId && hasTax && hasPolarFields;
}

/** Read a Polar.sh Orders / Payouts CSV export using the exact same MoR ex-tax rules as `polarJson`. */
export function polarCsv(file: PolarReaderFile): { rows: StatementRow[]; checks: StatementCheck[] } {
  const { table, idx } = readProcessorTable(file);
  if (!table.length) return { rows: [], checks: [] };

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

  if (idCol < 0 || dateCol < 0) throw new Error("Polar CSV missing required columns (order_id/id, created_at/date)");

  const rows: StatementRow[] = [];
  const emit = makePolarEmitter(rows, file.name);

  for (let i = 1; i < table.length; i++) {
    const r = table[i]!;
    if (!r.length || r.every((c) => !c)) continue;
    const cell = (c: number) => (c >= 0 && c < r.length ? r[c]!.trim() : "");
    const id = cell(idCol) || `row-${i}`;
    const rowType = cell(typeCol).toLowerCase();
    const status = cell(statusCol).toLowerCase();
    if (["pending", "draft", "void", "unpaid", "canceled"].includes(status)) continue;
    const date = parseDay(cell(dateCol));
    if (!date) continue;

    const currency = normCurrency(cell(curCol), "USD"),
      div = stripeDivisor(currency);
    if (rowType === "payout" || status === "payout" || cell(prodCol).toLowerCase() === "payout") {
      const payoutFee = roundUnit(Math.abs(money(cell(feeCol)) ?? 0), div);
      const netToBank = roundUnit(Math.abs(money(cell(netCol)) ?? money(cell(subCol)) ?? money(cell(totCol)) ?? 0), div);
      const targetCurrency = normCurrency(cell(targetCurCol), currency);
      const targetAmount = roundUnit(Math.abs(money(cell(targetAmtCol)) ?? netToBank), stripeDivisor(targetCurrency));
      const eta = parseDay(cell(etaCol)) ?? date;
      const refId = cell(payoutIdCol) || id;
      emit.payout({
        id,
        refId,
        date,
        currency,
        div,
        netToBank,
        payoutFee,
        link: {
          to: { amount: targetAmount, currency: targetCurrency },
          ...(eta ? { eta } : {}),
          ref: refId,
          party: "Polar Payout",
          ...(payoutFee > 0 ? { fee: payoutFee } : {}),
        },
      });
      continue;
    }

    const product = squash(cell(prodCol)) || "Order";
    const country = normCountry(cell(countryCol));
    const morTax = roundUnit(Math.max(0, money(cell(taxCol)) ?? 0), div);
    let exTax: number | null = netCol >= 0 ? money(cell(netCol)) : null;
    if (exTax === null && subCol >= 0) {
      const sub = money(cell(subCol));
      if (sub !== null) exTax = sub - Math.max(0, money(cell(discCol)) ?? 0);
    }
    if (exTax === null && totCol >= 0) {
      const tot = money(cell(totCol));
      if (tot !== null) exTax = tot - morTax;
    }
    if (exTax === null) continue;

    emit.order({
      id,
      date,
      currency,
      div,
      product,
      country,
      exTax: roundUnit(exTax, div),
      morTax,
      fee: roundUnit(Math.abs(money(cell(feeCol)) ?? 0), div),
    });
    emit.refund({
      orderId: id,
      key: `${id}:refund`,
      date: parseDay(cell(refDateCol)) ?? date,
      currency,
      div,
      product,
      country,
      exTax: roundUnit(Math.abs(money(cell(refAmtCol)) ?? 0), div),
      morTax: roundUnit(Math.abs(money(cell(refTaxCol)) ?? 0), div),
    });
  }

  return { rows: sortAndNumberRows(rows), checks: [] };
}

/** Extract structured Merchant-of-Record ex-tax revenue, Polar-remitted VAT/GST, fees, refunds, and country/product breakdown. */
export function extractPolarSummary(file: PolarReaderFile): PolarMoRSummary {
  const { rows } = file.name.toLowerCase().endsWith(".json") ? polarJson(file) : polarCsv(file);
  const currency = rows[0]?.currency ?? "USD";
  const rU = (n: number) => roundUnit(n, stripeDivisor(currency));

  let orderCount = 0,
    exTaxGrossRevenue = 0,
    morTaxRemittedByPolar = 0,
    platformFees = 0,
    payoutFees = 0,
    exTaxRefunds = 0,
    totalPayouts = 0;
  const byProduct: PolarMoRSummary["byProduct"] = {};
  const byCountry: PolarMoRSummary["byCountry"] = {};

  for (const r of rows) {
    const memo = r.memo ?? "";
    const product = /\bproduct=([^\s]+(?:\s+(?![a-z_]+=)[^\s]+)*)/.exec(memo)?.[1] ?? r.desc.replace(/^Polar(?:\s+Refund)?\s*·\s*/, "");
    const country = /\bcountry=([A-Z]{2})\b/.exec(memo)?.[1] ?? "UNKNOWN";
    const morTax = Number(/\bmor_tax=([0-9.]+)\b/.exec(memo)?.[1] ?? 0);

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

  return {
    currency,
    orderCount,
    exTaxGrossRevenue,
    morTaxRemittedByPolar,
    grossConsumerTotal: rU(exTaxGrossRevenue + morTaxRemittedByPolar),
    platformFees,
    payoutFees,
    exTaxRefunds,
    netResellerEarnings: rU(exTaxGrossRevenue - exTaxRefunds - platformFees - payoutFees),
    totalPayouts,
    byProduct,
    byCountry,
  };
}
