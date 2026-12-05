// Israeli VAT periodic report (דוח תקופתי / PCN874 summary) and statutory VAT compliance gates:
//  - Periodic VAT report & PCN874 line generation (VAT Law 1975 s.67; Israel Invoice allocation thresholds under s.38 & s.47(a2))
//  - VAT Law §60 B2C Nexus Gate for foreign entities selling services consumed in Israel (e.g., US LLC -> Israeli consumers)
//  - Osek Patur turnover ceiling proximity gates (80% warning, 95% critical, 100% breach, including §30(a)(5) zero-rated exports)
import { reportDue, type Period } from "./calendar.ts";

const r2 = (n: number) => Math.round(n * 100) / 100;
/** Round to a whole shekel, half away from zero. */
export const shekel = (n: number) => Math.sign(n) * Math.round(Math.abs(n));

/** Israeli ID / company / licensed-dealer number check digit (9 digits, weights 1,2,1,2..., digit sums, total divisible by 10). */
export function validVatId(id: string): boolean {
  if (!/^\d{5,9}$/.test(id)) return false;
  const s = id.padStart(9, "0");
  let sum = 0;
  for (let i = 0; i < 9; i++) {
    const p = +s[i]! * (i % 2 === 0 ? 1 : 2);
    sum += p > 9 ? p - 9 : p;
  }
  return sum % 10 === 0;
}

/** A customer must be identified on a sale above this amount before VAT (PCN874 spec Appendix C note A; the spec says the amount can change). */
export const IDENTIFY_ABOVE = 5000;
/** The allocation number (מספר הקצאה) is required above this net amount, by invoice date (2025: >₪20k; Jan–May 2026: >₪10k; Jun 2026+: >₪5k). */
export const allocationThreshold = (date: string) => (date < "2026-01-01" ? 20000 : date < "2026-06-01" ? 10000 : 5000);

export interface VatSaleDoc {
  id: string;
  kind: string;
  number: string | null;
  status: string;
  issued: string;
  items: readonly { qty?: unknown; price?: unknown }[];
  /** VAT rate frozen on the document (0.18); missing or 0 = no VAT charged. */
  vat?: number;
  /** Zero-rated (e.g. a service exported abroad). */
  noVat?: boolean;
  /** Number and kind of the document this one refers to (a receipt for a bill or a tax invoice). */
  ref?: string | null;
  refKind?: string;
  currency?: string;
  customer?: string | null;
  customerName?: string;
  /** The customer's licensed-dealer / company number. */
  customerVatId?: string | null;
  /** The Tax Authority allocation number, when the invoice needed one. */
  alloc?: string | null;
}
export interface VatInputRow {
  id: string;
  date: string;
  desc: string;
  /** What was paid, VAT included. */
  gross: number;
  /** Input VAT that may be reclaimed (the deduction engine's vatReclaimable). */
  vatReclaimable: number;
  rule?: string;
  /** Whom it was paid to (the transaction's payer), the key of `supplierIds`. */
  supplier?: string;
  /** Optional supplier invoice reference number (for PCN874 `T` records). */
  ref?: string | null;
  /** Optional 9-digit ITA Israel Invoice allocation number (`מספר הקצאה`) on the supplier's tax invoice. */
  alloc?: string | null;
}
export interface VatReportInput {
  period: Pick<Period, "key" | "from" | "to" | "months">;
  docs: readonly VatSaleDoc[];
  inputs: readonly VatInputRow[];
  /** Standard VAT rate of the period (0.18): turns a gross payment into its net. */
  rate: number;
  /** Rules whose inputs are fixed assets (VAT on equipment). */
  fixedAssetRules?: ReadonlySet<string>;
  /** Supplier name (as on the transaction) → licensed-dealer number. Inputs without one are reported as petty cash. */
  supplierIds?: Readonly<Record<string, string>>;
  /** The books' currency (documents in another currency need `fx`). */
  baseCurrency?: string;
  /** Units of the base currency per unit of `currency` on `date`; null = unknown. */
  fx?: (currency: string, date: string) => number | null;
}

export type VatLineType = "S" | "L" | "Y" | "T" | "K";
export interface VatLine {
  side: "sale" | "input";
  type: VatLineType;
  /** 9 digits (zeros when the type has none). */
  party: string;
  date: string;
  /** Series (4 chars), usually blank/zeros. */
  group: string;
  /** Document number (digits), or for aggregates the number of documents. */
  ref: string;
  /** Whole shekels, signed: negative = credit/cancellation. */
  vat: number;
  net: number;
  /** Allocation number or "". */
  alloc: string;
  /** A sale charged VAT at the standard rate (false = zero-rated or exempt). */
  taxable: boolean;
  /** An input that is a fixed asset. */
  equipment: boolean;
  label: string;
  /** The sale document's number (or id), and whether it is a receipt: what the UI needs to write the label in its language (`label` is English). */
  doc?: string;
  receipt?: boolean;
  /** Ids of the documents / transactions behind the line. */
  src: string[];
}
export interface VatIssue {
  level: "error" | "warn";
  /** Translatable key vat.issue.<code>. */
  code: string;
  /** The document's number (or id), the supplier's name: a value, never a sentence. */
  ref?: string;
  /** `ref` is a receipt's number: the UI writes "receipt N" in its own language. */
  receipt?: boolean;
  v?: number;
}
export interface VatTotals {
  /** Sales taxed at the standard rate, before VAT. */
  taxableSales: number;
  /** VAT on those sales. */
  outputVat: number;
  /** Zero-rated and exempt sales. */
  zeroExempt: number;
  salesRecords: number;
  /** VAT on inputs other than equipment, VAT on equipment inputs. */
  otherInputsVat: number;
  equipmentVat: number;
  inputRecords: number;
  /** Positive: payable; negative: refund. */
  payable: number;
}
export interface VatReport {
  period: Pick<Period, "key" | "from" | "to" | "months">;
  lines: VatLine[];
  totals: VatTotals;
  issues: VatIssue[];
  /** Report and payment dates (statutory 15th, online practice 19th, detailed filers 23rd), rest days applied. */
  due: { statutory: string; online: string; detailed: string };
}

const digits = (s: string | null | undefined) => (s ?? "").replace(/\D/g, "");
const refOf = (s: string | null | undefined) => digits(s).slice(-9) || "0";
const monthEnd = (d: string) => {
  const y = +d.slice(0, 4),
    m = +d.slice(5, 7);
  return `${d.slice(0, 8)}${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, "0")}`;
};

export function vatReport(inp: VatReportInput): VatReport {
  const { period, rate } = inp,
    base = inp.baseCurrency ?? "ILS",
    fixed = inp.fixedAssetRules ?? new Set(["il.depreciation"]),
    issues: VatIssue[] = [],
    lines: VatLine[] = [],
    inPeriod = (d: string) => d >= period.from && d <= period.to;

  // ---- sales ----
  const agg = new Map<string, VatLine>(); // unidentified small sales, one line per month-end and taxable flag
  for (const d of inp.docs) {
    if (d.status === "draft" || !inPeriod(d.issued)) continue;
    // a credit cancelling a tax invoice (חשבונית מס זיכוי) carries its items negated: it takes the VAT back in its own period
    const counts = d.kind === "tax" || (d.kind === "receipt" && d.refKind !== "tax") || (d.kind === "credit" && d.refKind === "tax");
    if (!counts) continue;
    const doc = d.number ?? d.id,
      receipt = d.kind !== "tax",
      label = `${receipt ? "receipt " : ""}${doc}`;
    let net = (d.items ?? []).reduce((a, i) => a + (+(i.qty as number) || 0) * (+(i.price as number) || 0), 0);
    if (d.currency && d.currency !== base) {
      const f = inp.fx?.(d.currency, d.issued);
      if (!f) {
        issues.push({ level: "error", code: "noRate", ref: doc, receipt });
        continue;
      }
      net *= f;
    }
    const taxable = !d.noVat && (d.vat ?? 0) > 0,
      vatExact = taxable ? net * d.vat! : 0,
      nShekel = shekel(net),
      vShekel = shekel(vatExact),
      id = digits(d.customerVatId),
      absNet = Math.abs(net);
    if (!d.number) issues.push({ level: "error", code: "noNumber", ref: d.id });
    if (id && !validVatId(id)) issues.push({ level: "warn", code: "badCustomerId", ref: doc, receipt });
    if (!id && absNet > IDENTIFY_ABOVE && !d.noVat) issues.push({ level: "error", code: "customerIdNeeded", ref: doc, receipt, v: IDENTIFY_ABOVE });
    // VAT Law §47(א2) ("Israel Invoices"): a tax invoice to a dealer whose amount before VAT *exceeds* the threshold needs an ITA-issued
    // 9-digit allocation number (above ₪5,000 from 2026-06-01).
    const rawAlloc = (d.alloc ?? "").trim(),
      allocDigits = digits(rawAlloc),
      allocValid = /^\d{9}$/.test(allocDigits) && !/^0+$/.test(allocDigits) && !/[A-Za-z]/.test(rawAlloc);
    if (taxable && net > allocationThreshold(d.issued) && id && validVatId(id)) {
      if (!rawAlloc) issues.push({ level: "warn", code: "allocationNeeded", ref: doc, receipt, v: allocationThreshold(d.issued) });
      else if (!allocValid) issues.push({ level: "warn", code: "allocationInvalid", ref: doc, receipt });
    }
    const common = {
      side: "sale" as const,
      group: "0000",
      alloc: allocValid ? allocDigits : "",
      taxable,
      equipment: false,
      label,
      doc,
      receipt,
      src: [d.id],
    };
    if (d.noVat && !id) {
      // Export of services / goods: counterparty 999999999 (spec note D), no VAT
      lines.push({ ...common, type: "Y", party: "999999999", date: d.issued, ref: refOf(d.number), vat: 0, net: nShekel });
    } else if (!id && absNet <= IDENTIFY_ABOVE) {
      const date = monthEnd(d.issued),
        key = `${date}|${taxable}`,
        l = agg.get(key) ?? { ...common, type: "L" as const, party: "000000000", date, ref: "0", vat: 0, net: 0, label: "", src: [], alloc: "" };
      l.net += nShekel;
      l.vat += vShekel;
      l.ref = String(+l.ref + 1);
      l.src.push(d.id);
      l.label = `${l.src.length} unidentified`;
      agg.set(key, l);
    } else {
      lines.push({ ...common, type: "S", party: (id || "0").padStart(9, "0"), date: d.issued, ref: refOf(d.number), vat: vShekel, net: nShekel });
    }
  }
  lines.push(...agg.values());

  // ---- inputs ----
  for (const r of inp.inputs) {
    if (!inPeriod(r.date) || !(r.vatReclaimable > 0)) continue;
    const full = r2((r.gross * rate) / (1 + rate)),
      id = digits(inp.supplierIds?.[r.supplier ?? ""]),
      known = id.length > 0,
      netShekel = shekel(r.gross - full),
      vatShekel = shekel(r.vatReclaimable);
    if (known && !validVatId(id)) issues.push({ level: "warn", code: "badSupplierId", ref: r.supplier });
    const rawInAlloc = (r.alloc ?? "").trim(),
      inAllocDigits = digits(rawInAlloc),
      inAllocValid = /^\d{9}$/.test(inAllocDigits) && !/^0+$/.test(inAllocDigits) && !/[A-Za-z]/.test(rawInAlloc);
    if (known && r.alloc !== undefined && netShekel > allocationThreshold(r.date)) {
      if (!rawInAlloc) issues.push({ level: "warn", code: "allocationNeeded", ref: r.ref ?? r.supplier ?? r.id, v: allocationThreshold(r.date) });
      else if (!inAllocValid) issues.push({ level: "warn", code: "allocationInvalid", ref: r.ref ?? r.supplier ?? r.id });
    }
    lines.push({
      side: "input",
      type: known ? "T" : "K",
      party: known ? id.padStart(9, "0") : "000000000",
      date: r.date,
      group: "0000",
      ref: known ? refOf(r.ref) : "1",
      vat: vatShekel,
      net: netShekel,
      alloc: inAllocValid ? inAllocDigits : "",
      taxable: true,
      equipment: !!r.rule && fixed.has(r.rule),
      label: r.desc,
      src: [r.id],
    });
  }
  lines.sort((a, b) => (a.side === b.side ? a.date.localeCompare(b.date) || a.ref.localeCompare(b.ref) : a.side === "sale" ? -1 : 1));

  // ---- totals ----
  const sum = (xs: VatLine[], f: (l: VatLine) => number) => xs.reduce((a, l) => a + f(l), 0);
  const sales = lines.filter((l) => l.side === "sale"),
    inputs = lines.filter((l) => l.side === "input");
  const totals: VatTotals = {
    taxableSales: sum(
      sales.filter((l) => l.taxable),
      (l) => l.net,
    ),
    outputVat: sum(sales, (l) => l.vat),
    zeroExempt: sum(
      sales.filter((l) => !l.taxable),
      (l) => l.net,
    ),
    salesRecords: sales.length,
    otherInputsVat: sum(
      inputs.filter((l) => !l.equipment),
      (l) => l.vat,
    ),
    equipmentVat: sum(
      inputs.filter((l) => l.equipment),
      (l) => l.vat,
    ),
    inputRecords: inputs.length,
    payable: 0,
  };
  totals.payable = totals.outputVat - totals.otherInputsVat - totals.equipmentVat;

  // petty cash (K): the total VAT of the entries must stay under 2% of the file's VAT or 2,000, whichever is larger (spec note E; the limits can change)
  const petty = sum(
      inputs.filter((l) => l.type === "K"),
      (l) => l.vat,
    ),
    fileVat = sum(lines, (l) => Math.abs(l.vat)),
    pettyMax = Math.max(0.02 * fileVat, 2000);
  if (petty > pettyMax) issues.push({ level: "error", code: "pettyCashOver", v: Math.round(pettyMax) });
  else if (petty > 0 && inputs.some((l) => l.type === "K" && l.vat > 0 && Math.abs(l.net) > IDENTIFY_ABOVE))
    issues.push({ level: "warn", code: "pettyCashBig" });

  const due = (day: 15 | 19 | 23) => reportDue(period, day);
  return { period, lines, totals, issues, due: { statutory: due(15), online: due(19), detailed: due(23) } };
}

// ---------- VAT LAW §60 B2C NEXUS GATE FOR FOREIGN ENTITIES ----------

export interface ForeignEntityIsraeliB2CVatInput {
  /** ISO country of incorporation of the billing entity (e.g. "US" for a Delaware/Wyoming LLC). */
  readonly entityCountry: string;
  /** Entity type (e.g. "llc-disregarded", "llc-ccorp", "foreign-corp", "sole-prop"). */
  readonly entityType?: string;
  /** Gross turnover from Israeli private consumers (B2C) in ₪ (or converted to ₪). */
  readonly israeliB2CTurnoverIls: number;
  /** Billing currency presented/charged to Israeli consumers (e.g. "ILS"). */
  readonly billingCurrency?: string;
  /** True when the service is consumed in Israel or delivered to Israeli residents in Israel (e.g. AnatoMe Pilates). Default true when B2C turnover > 0. */
  readonly servicesConsumedInIsrael?: boolean;
  /** True if the foreign entity has already registered an Israeli VAT fiscal representative (נציג פיסקלי) under VAT Law §60 and remits 18% VAT. */
  readonly registeredUnderSection60?: boolean;
  /** Israeli standard VAT rate (default 0.18). */
  readonly vatRate?: number;
}

export interface ForeignEntityIsraeliB2CVatResult {
  readonly triggered: boolean;
  readonly severity: "P0" | "ok";
  readonly statute: string;
  readonly vatRate: number;
  /** VAT Law §30(a)(5) 0% export rate NEVER applies when services are provided to or consumed by Israeli residents in Israel. */
  readonly zeroRateExportApplies: boolean;
  /** Private B2C consumers cannot self-assess reverse charge; the supplier conducting activity in Israel owes the VAT. */
  readonly reverseChargeApplies: boolean;
  /** Corporate entities (including foreign LLCs) are legally barred from registering as Osek Patur (individuals only). */
  readonly osekPaturEligible: boolean;
  readonly registrationRequired: boolean;
  readonly fiscalRepresentativeRequiredSection60: boolean;
  /** Embedded 18% VAT exposure (`turnover * 0.18 / 1.18`) when consumer prices are VAT-inclusive under Israeli Consumer Protection Law. */
  readonly embeddedVatExposureIls: number;
  readonly warning: string;
  readonly remediation: readonly string[];
}

/**
 * Evaluate Israeli VAT Law §60 nexus risk when a foreign entity (such as a US LLC) sells services consumed in Israel
 * by Israeli B2C customers (e.g. an Israeli consumer subscription platform billed in ILS).
 */
export function checkForeignEntityIsraeliB2CVatRisk(input: ForeignEntityIsraeliB2CVatInput): ForeignEntityIsraeliB2CVatResult {
  const isForeign = input.entityCountry.trim().toLowerCase() !== "il";
  const b2cTurnover = Math.max(0, input.israeliB2CTurnoverIls);
  const consumedInIl = input.servicesConsumedInIsrael ?? b2cTurnover > 0;
  const vatRate = input.vatRate ?? 0.18;
  const isCorporateBody = !input.entityType || (!input.entityType.startsWith("osek-") && input.entityType !== "sole-prop" && input.entityType !== "individual");

  const nexusActive = isForeign && b2cTurnover > 0 && consumedInIl;
  const triggered = nexusActive && !input.registeredUnderSection60;
  const embeddedVatExposureIls = triggered ? Math.round((b2cTurnover * vatRate) / (1 + vatRate)) : 0;

  return {
    triggered,
    severity: triggered ? "P0" : "ok",
    statute: "Israeli VAT Law, 5736-1975 §§1, 15, 30(a)(5), 60",
    vatRate,
    zeroRateExportApplies: !consumedInIl,
    reverseChargeApplies: false,
    osekPaturEligible: !isCorporateBody,
    registrationRequired: nexusActive,
    fiscalRepresentativeRequiredSection60: isForeign && nexusActive,
    embeddedVatExposureIls,
    warning: triggered
      ? `P0 VAT COMPLIANCE BLOCK (VAT Law §60): Foreign entity (${input.entityCountry.toUpperCase()}) is selling services consumed in Israel to Israeli B2C customers${input.billingCurrency === "ILS" ? " in ILS" : ""}. Zero-rated export (§30(a)(5)) and B2B reverse charge do NOT apply, corporate/LLC entities CANNOT be Osek Patur, and 18% Israeli VAT registration (via a §60 fiscal representative or domestic Israeli entity) is mandatory from the first shekel.`
      : "No unmitigated VAT Law §60 foreign B2C nexus breach detected.",
    remediation: triggered
      ? [
          "Route Israeli B2C consumer subscriptions through a registered Israeli entity (Osek Murshe / Israeli Ltd) issuing Israeli tax invoices, OR",
          "Register the foreign entity for Israeli VAT via an Israeli resident fiscal representative (נציג פיסקלי) under VAT Law §60 within 30 days of commencing Israeli activity and collect 18% VAT.",
        ]
      : [],
  };
}

// ---------- OSEK PATUR CEILING PROXIMITY GATES (₪122,833 IN 2026 / ₪120,000 IN 2025) ----------

export type OsekPaturGateStatus = "ok" | "warning" | "critical" | "breach";

export interface OsekPaturCeilingInput {
  /** Domestic exempt turnover (₪). */
  readonly domesticTurnover: number;
  /** Zero-rated export turnover under VAT Law §30(a)(5) (₪) — counts in full toward the Osek Patur turnover ceiling! */
  readonly zeroRatedExportTurnover?: number;
  /** Capital fixed-asset sale proceeds excluded from `מחזור עסקאות` under VAT Law §1 (₪). */
  readonly excludedCapitalAssetSales?: number;
  /** Annual statutory ceiling (default ₪122,833 for 2026; pass ₪120,000 for 2025). */
  readonly ceiling?: number;
  /** Standard VAT rate owed on domestic excess above the ceiling (default 0.18). */
  readonly vatRate?: number;
}

export interface OsekPaturCeilingResult {
  readonly status: OsekPaturGateStatus;
  readonly ceiling: number;
  /** 80% proximity warning gate (`Math.floor(ceiling * 0.8)` = ₪98,266 in 2026). */
  readonly warningThreshold: number;
  /** 95% proximity critical gate (`Math.floor(ceiling * 0.95)` = ₪116,691 in 2026). */
  readonly criticalThreshold: number;
  /** 100% ceiling gate (₪122,833 in 2026). */
  readonly breachThreshold: number;
  readonly domesticTurnover: number;
  readonly zeroRatedExportTurnover: number;
  /** Combined countable turnover (`domesticTurnover + zeroRatedExportTurnover`). */
  readonly countableTurnover: number;
  readonly utilizationRatio: number;
  readonly utilizationPct: number;
  readonly remainingHeadroom: number;
  /** True strictly when `countableTurnover > ceiling` (statutory breach requiring transition to Osek Murshe). */
  readonly exceededStatutoryLimit: boolean;
  /** Turnover exceeding the statutory ceiling (`Math.max(0, countableTurnover - ceiling)`). */
  readonly excessTurnover: number;
  /** Estimated 18% output VAT triggered on domestic non-export excess above the ceiling. */
  readonly vatOnDomesticExcess: number;
  readonly exportsIncludedInCeiling: true;
  readonly exportInclusionReminder: string;
  readonly statute: string;
}

/**
 * Evaluate Osek Patur (`עוסק פטור`) annual turnover proximity gates:
 *  - 80% warning gate (`₪98,266` in 2026)
 *  - 95% critical gate (`₪116,691` in 2026)
 *  - 100% breach gate (`₪122,833` in 2026)
 * Explicitly includes 0%-rated exports under VAT Law §30(a)(5) inside countable turnover (`מחזור עסקאות` under VAT Law §1).
 */
export function checkOsekPaturCeiling(input: OsekPaturCeilingInput): OsekPaturCeilingResult {
  const ceiling = input.ceiling ?? 122833;
  const vatRate = input.vatRate ?? 0.18;
  const warningThreshold = Math.floor(ceiling * 0.8); // 98,266 for 122,833
  const criticalThreshold = Math.floor(ceiling * 0.95); // 116,691 for 122,833
  const breachThreshold = ceiling; // 122,833

  const domesticTurnover = r2(Math.max(0, input.domesticTurnover));
  const zeroRatedExportTurnover = r2(Math.max(0, input.zeroRatedExportTurnover ?? 0));
  const countableTurnover = r2(domesticTurnover + zeroRatedExportTurnover);
  const utilizationRatio = ceiling > 0 ? countableTurnover / ceiling : 0;
  const remainingHeadroom = r2(Math.max(0, ceiling - countableTurnover));
  const exceededStatutoryLimit = countableTurnover > ceiling;
  const excessTurnover = r2(Math.max(0, countableTurnover - ceiling));
  // Zero-rated exports stay 0% VAT even after transition to Osek Murshe; domestic excess bears standard VAT
  const domesticPortionOfExcess = Math.min(domesticTurnover, excessTurnover);
  const vatOnDomesticExcess = Math.round(domesticPortionOfExcess * vatRate);

  let status: OsekPaturGateStatus = "ok";
  if (countableTurnover >= breachThreshold) status = "breach";
  else if (countableTurnover >= criticalThreshold) status = "critical";
  else if (countableTurnover >= warningThreshold) status = "warning";

  return {
    status,
    ceiling,
    warningThreshold,
    criticalThreshold,
    breachThreshold,
    domesticTurnover,
    zeroRatedExportTurnover,
    countableTurnover,
    utilizationRatio: Math.round(utilizationRatio * 10000) / 10000,
    utilizationPct: r2(utilizationRatio * 100),
    remainingHeadroom,
    exceededStatutoryLimit,
    excessTurnover,
    vatOnDomesticExcess,
    exportsIncludedInCeiling: true,
    exportInclusionReminder:
      "Under Israeli VAT Law §1 ('מחזור עסקאות של עוסק'), 0%-rated export services under §30(a)(5) count in full toward the ₪122,833 Osek Patur ceiling even though they carry 0% VAT.",
    statute: "Israeli VAT Law §§1, 31(3); VAT Registration Regulations",
  };
}
