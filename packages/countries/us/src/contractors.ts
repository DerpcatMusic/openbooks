// Form 1099-NEC & Foreign Contractor Compliance:
// - Non-corporate US payees: Form W-9 required; Form 1099-NEC due at >= $600 (up to 2025) or >= $2,000 (after 2025: OBBBA §70433)
//   for cash, check, ACH or wire payments. Card / third-party PSE payments (PayPal, Venmo, Stripe, Square) are excluded (reported on 1099-K).
//   Corporations are exempt except legal services; missing TIN triggers 24% backup withholding (IRC §3406).
// - Foreign contractors performing 100% of services outside the US (IRC §862(a)(3), e.g., Israeli subcontractors):
//   0% US withholding, NO Form 1099-NEC, NO Form 1042-S; payer must retain signed Form W-8BEN / W-8BEN-E + foreign-performance statement on file.
// - Free IRS IRIS Taxpayer Portal CSV upload generator (`exportIris1099NecCsv`).
import { ascii } from "./irs.ts";

export type TinType = "ssn" | "ein";
export interface Vendor1099 {
  id: string;
  name: string;
  address?: string;
  city?: string;
  state?: string;
  zip?: string;
  country?: string;
  tin?: string;
  tinType?: TinType;
  /** Form W-9 on file (true, or the date received) — for U.S. payees. */
  w9?: boolean | string;
  /** Form W-8BEN / W-8BEN-E on file (true, or ISO date signed) — for foreign contractors. */
  w8ben?: boolean | string;
  /** Written attestation / invoice statement that 100% of services were performed outside the United States (IRC §862(a)(3)). */
  foreignPerformanceCert?: boolean | string;
  /** Whether services were performed 100% outside the U.S. (default true for foreign contractors; false = U.S.-source IRC §861(a)(3)). */
  servicesPerformedOutsideUs?: boolean;
  /** individual (default: sole proprietor / LLC owned by a person), corporation (incl. LLC taxed as one), foreign (W-8BEN: no 1099). */
  payee?: "individual" | "corporation" | "foreign";
  /** Never issue a 1099 to this vendor (a reason the user knows, e.g. a government agency). */
  exempt?: boolean;
  email?: string;
  /** Default ledger account of the vendor, used for bill lines without one. */
  account?: string;
}
export interface BillLike {
  id: string;
  vendor: string | null;
  status: string;
  lines: readonly { amount: number | string; account: string }[];
  payments: readonly { id: string; txn: string | null; amount: number; date: string }[];
}
export interface TxnLike {
  id: string;
  date: string;
  amount: number;
  desc: string;
  memo?: string;
  account: string;
  source?: string;
  kind?: string;
  category: string;
}
export interface Payer {
  name?: string;
  tin?: string;
  /** The payer's TIN is an EIN (default for a business) or the owner's SSN. */
  tinType?: TinType;
  address?: string;
  city?: string;
  state?: string;
  zip?: string;
  phone?: string;
}

/** Statutory Form 1099-NEC reporting threshold ($600 through 2025; $2,000 for 2026+ under OBBBA §70433, IRC §6041(a)). */
export const nec1099Threshold = (year: number): number => (year >= 2026 ? 2000 : 600);

const US_COUNTRY_RE = /^\s*(u\.?s\.?a?\.?|united states( of america)?)\s*$/i;
export const isForeignVendor = (v: Pick<Vendor1099, "payee" | "country"> | null | undefined): boolean => {
  if (!v) return false;
  if (v.payee === "foreign") return true;
  if (v.payee === "individual" || v.payee === "corporation") return false;
  return !!(v.country && v.country.trim() && !US_COUNTRY_RE.test(v.country));
};

export interface ContractorComplianceAssessment {
  classification: "us_1099_nec" | "us_below_threshold" | "us_corporation_exempt" | "foreign_outside_us_exempt" | "foreign_in_us_1042s" | "exempt";
  thresholdUsd: number;
  withholdingRate: number;
  file1099Nec: boolean;
  file1042S: boolean;
  requiredDocsOnFile: ("W-9" | "W-8BEN" | "ForeignPerformanceCertificate")[];
  missingDocs: ("noW9" | "noTin" | "noAddress" | "noW8Ben" | "noForeignPerfCert")[];
  citation: string;
}

/**
 * Classifies a contractor's U.S. tax reporting & withholding rules for tax year `year`:
 * - Foreign contractor performing 100% of services outside the U.S. (e.g., Yuval in Israel):
 *   IRC §862(a)(3) foreign-source -> 0% U.S. withholding, NO Form 1099-NEC, NO Form 1042-S; requires signed Form W-8BEN + foreign-performance certificate on file.
 * - Foreign contractor performing services physically inside the U.S.:
 *   IRC §861(a)(3) & §1441 -> 30% Chapter 3 withholding (unless Form 8233 treaty exemption) + Form 1042 / 1042-S (never 1099-NEC).
 * - U.S. non-corporate contractor (or legal services corporation):
 *   Form W-9 required; Form 1099-NEC required at >= $600 (2025) or >= $2,000 (2026, OBBBA §70433); 24% backup withholding if TIN missing.
 */
export function classifyContractorCompliance(
  vendor: Vendor1099,
  reportablePaidUsd: number,
  year: number,
  opts?: { isLegalServices?: boolean },
): ContractorComplianceAssessment {
  const thresholdUsd = nec1099Threshold(year);
  if (vendor.exempt) {
    return {
      classification: "exempt",
      thresholdUsd,
      withholdingRate: 0,
      file1099Nec: false,
      file1042S: false,
      requiredDocsOnFile: [],
      missingDocs: [],
      citation: "IRC §6041",
    };
  }

  if (isForeignVendor(vendor)) {
    const outsideUs = vendor.servicesPerformedOutsideUs !== false;
    const missingDocs: ContractorComplianceAssessment["missingDocs"] = [];
    if (!vendor.w8ben) missingDocs.push("noW8Ben");
    if (outsideUs && !vendor.foreignPerformanceCert) missingDocs.push("noForeignPerfCert");

    if (outsideUs) {
      return {
        classification: "foreign_outside_us_exempt",
        thresholdUsd,
        withholdingRate: 0,
        file1099Nec: false,
        file1042S: false,
        requiredDocsOnFile: ["W-8BEN", "ForeignPerformanceCertificate"],
        missingDocs,
        citation: "IRC §862(a)(3) & 26 CFR §1.6041-4(a) (foreign-source services: 0% withholding, no 1099-NEC, no 1042-S)",
      };
    }
    return {
      classification: "foreign_in_us_1042s",
      thresholdUsd,
      withholdingRate: 0.3,
      file1099Nec: false,
      file1042S: reportablePaidUsd > 0,
      requiredDocsOnFile: ["W-8BEN"],
      missingDocs,
      citation: "IRC §861(a)(3) & IRC §1441 (U.S.-source personal services by NRA: 30% withholding & Form 1042-S)",
    };
  }

  if (vendor.payee === "corporation" && !opts?.isLegalServices) {
    return {
      classification: "us_corporation_exempt",
      thresholdUsd,
      withholdingRate: 0,
      file1099Nec: false,
      file1042S: false,
      requiredDocsOnFile: ["W-9"],
      missingDocs: vendor.w9 ? [] : ["noW9"],
      citation: "26 CFR §1.6041-3(p)(1) (corporate payee exemption; W-9 establishes corporate status)",
    };
  }

  const missingDocs: ContractorComplianceAssessment["missingDocs"] = [];
  if (!vendor.w9) missingDocs.push("noW9");
  if (!vendor.tin) missingDocs.push("noTin");
  if (!vendor.address || !(vendor.city || /\d{5}/.test(vendor.address))) missingDocs.push("noAddress");

  const due = reportablePaidUsd >= thresholdUsd;
  return {
    classification: due ? "us_1099_nec" : "us_below_threshold",
    thresholdUsd,
    withholdingRate: due && !vendor.tin ? 0.24 : 0,
    file1099Nec: due,
    file1042S: false,
    requiredDocsOnFile: ["W-9"],
    missingDocs: due ? missingDocs : [],
    citation: year >= 2026 ? "IRC §6041A & OBBBA §70433 ($2,000 threshold)" : "IRC §6041A ($600 threshold)",
  };
}

/** Ledger accounts (the part after "type:") whose outflows are payments for services. */
export const NEC_ACCOUNTS: ReadonlySet<string> = new Set(["contractors", "contract-labor", "professional", "legal", "accounting", "consulting", "freelance"]);
const LEGAL = new Set(["legal"]);
const nameOf = (a: string) => a.slice(a.indexOf(":") + 1);
const reportable = (account: string) => (account.startsWith("expense:") || account.startsWith("cogs:")) && NEC_ACCOUNTS.has(nameOf(account));
const NETWORK = /\b(paypal|venmo|cash ?app|stripe|square|zelle pay?)\b/i;
const CARD_KIND = /card/i;
const norm = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
const r2 = (n: number) => Math.round(n * 100) / 100;

export type Via = "bank" | "card" | "network" | "unknown";
/** How a payment left the account: a card or a payment network means Form 1099-K reports it, not you. */
export function viaOf(t: Pick<TxnLike, "account" | "desc" | "memo" | "kind"> | undefined): Via {
  if (!t) return "unknown";
  if (/credit|card/i.test(t.account) || (t.kind && CARD_KIND.test(t.kind))) return "card";
  if (NETWORK.test(`${t.account} ${t.desc} ${t.memo ?? ""}`)) return "network";
  return "bank";
}

export interface Payment1099 {
  date: string;
  amount: number;
  txn: string | null;
  via: Via;
  from: "bill" | "ledger";
  desc: string;
  /** For legal services: even a corporation gets a 1099-NEC. */
  legal: boolean;
}
export type Status1099 = "ready" | "below" | "missing" | "corporation" | "foreign" | "exempt" | "none";
export interface Row1099 {
  vendor: Vendor1099 | null;
  name: string;
  /** Reportable payments of the year (bank / check / unknown): Box 1a. */
  total: number;
  /** Paid by card or through a payment network: on the payee's 1099-K, not here. */
  excluded: number;
  payments: Payment1099[];
  status: Status1099;
  /** Codes the UI translates: noTin, noAddress, noW9, noW8Ben, noForeignPerfCert, usSourceForeignServices1042S, unknownMethod, notVendor, backupWithholding. */
  issues: string[];
  /** A 1099-NEC is due for this payee (reportable total at or over the threshold, not exempt). */
  file: boolean;
}

/** The kind of a payee's tax ID: what the vendor says, else by the way it is written (12-3456789 is an EIN, 123-45-6789 an SSN). */
export const tinKind = (v: Pick<Vendor1099, "tin" | "tinType">): TinType => v.tinType ?? (/^\s*\d{2}-\d{7}\s*$/.test(v.tin ?? "") ? "ein" : "ssn");

export function splitCityStateZip(s: string | undefined) {
  const m = /^\s*(.+?),?\s+([A-Za-z]{2})\s+(\d{5}(?:-\d{4})?)\s*$/.exec(s ?? "");
  return m ? { city: m[1]!, state: m[2]!.toUpperCase(), zip: m[3]! } : { city: (s ?? "").trim(), state: "", zip: "" };
}

export function prepare1099s(i: {
  year: number;
  threshold?: number;
  vendors: readonly Vendor1099[];
  bills: readonly BillLike[];
  txns: readonly TxnLike[];
}): Row1099[] {
  const threshold = i.threshold ?? nec1099Threshold(i.year);
  const byTxn = new Map(i.txns.map((t) => [t.id, t])),
    rows = new Map<string, Row1099>(),
    taken = new Map<string, number>(); // txn id → amount applied to bills
  const row = (v: Vendor1099 | null, name: string) => {
    const key = v ? `v:${v.id}` : `n:${norm(name)}`;
    let r = rows.get(key);
    if (!r) rows.set(key, (r = { vendor: v, name: v?.name ?? name, total: 0, excluded: 0, payments: [], status: "none", issues: [], file: false }));
    return r;
  };
  const book = (r: Row1099, p: Payment1099) => {
    r.payments.push(p);
    if (p.via === "card" || p.via === "network") r.excluded = r2(r.excluded + p.amount);
    else r.total = r2(r.total + p.amount);
  };
  const vendorById = new Map(i.vendors.map((v) => [v.id, v]));
  const year = String(i.year);

  // 1. bills: payments applied to a bill, the share of its lines that are payments for services
  for (const b of i.bills) {
    for (const p of b.payments) if (p.txn) taken.set(p.txn, r2((taken.get(p.txn) ?? 0) + p.amount));
    const v = b.vendor ? vendorById.get(b.vendor) : undefined;
    if (!v || b.status === "cancelled" || b.status === "draft") continue;
    const tot = b.lines.reduce((s, l) => s + (+l.amount || 0), 0);
    if (!tot) continue;
    const share = b.lines.filter((l) => reportable(l.account || v.account || "")).reduce((s, l) => s + (+l.amount || 0), 0) / tot;
    if (!share) continue;
    const legal = b.lines.some((l) => LEGAL.has(nameOf(l.account || v.account || "")));
    for (const p of b.payments) {
      if (!p.date.startsWith(year)) continue;
      const t = p.txn ? byTxn.get(p.txn) : undefined;
      book(row(v, v.name), { date: p.date, amount: r2(p.amount * share), txn: p.txn, via: viaOf(t), from: "bill", desc: t?.desc ?? "", legal });
    }
  }
  // 2. ledger: contractor-type outflows not applied to a bill, matched to a vendor by name
  const named = i.vendors.map((v) => ({ v, n: norm(v.name) })).filter((x) => x.n.length >= 3);
  for (const t of i.txns) {
    if (t.amount >= 0 || !t.date.startsWith(year) || !reportable(t.category)) continue;
    const left = r2(-t.amount - (taken.get(t.id) ?? 0));
    if (left <= 0.004) continue;
    const hay = norm(`${t.desc} ${t.memo ?? ""}`),
      hit = named.filter((x) => hay.includes(x.n)).sort((a, b) => b.n.length - a.n.length)[0];
    const r = hit ? row(hit.v, hit.v.name) : row(null, t.desc);
    book(r, { date: t.date, amount: left, txn: t.id, via: viaOf(t), from: "ledger", desc: t.desc, legal: LEGAL.has(nameOf(t.category)) });
  }

  for (const r of rows.values()) {
    const v = r.vendor,
      iss = r.issues;
    r.payments.sort((a, b) => (a.date < b.date ? -1 : 1));
    if (!v) iss.push("notVendor");
    if (v?.exempt) r.status = "exempt";
    else if (isForeignVendor(v)) {
      r.status = "foreign";
      r.file = false;
      if (v!.servicesPerformedOutsideUs === false) {
        iss.push("usSourceForeignServices1042S");
      } else {
        if (!v!.w8ben) iss.push("noW8Ben");
        if (v!.foreignPerformanceCert === false) iss.push("noForeignPerfCert");
      }
    } else if (v?.payee === "corporation" && !r.payments.some((p) => p.legal)) r.status = "corporation";
    else if (r.total >= threshold) r.status = "ready";
    else r.status = "below";
    if (r.status === "ready") {
      r.file = true;
      if (!v?.tin) iss.push("noTin", "backupWithholding");
      if (!v?.address || !(v.city || /\d{5}/.test(v.address))) iss.push("noAddress");
      if (!v?.w9) iss.push("noW9");
      if (r.payments.some((p) => p.via === "unknown")) iss.push("unknownMethod");
      if (!v?.tin || !v?.address) r.status = "missing"; // still to file: the details are what is missing
    }
  }
  return [...rows.values()].filter((r) => r.total > 0 || r.excluded > 0).sort((a, b) => b.total - a.total);
}

const csv = (v: unknown) => {
  const s = String(v ?? "");
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
/** One line per payee to file: the data a 1099-NEC needs, in the order of the form's boxes. For an e-file provider or for typing into IRIS. */
export function csv1099(rows: readonly Row1099[], payer: Payer, year: number): string {
  const head = [
    "Tax year",
    "Form",
    "Payer name",
    "Payer TIN",
    "Payer address",
    "Payer city",
    "Payer state",
    "Payer ZIP",
    "Payer phone",
    "Recipient name",
    "Recipient TIN type",
    "Recipient TIN",
    "Recipient address",
    "Recipient city",
    "Recipient state",
    "Recipient ZIP",
    "Recipient country",
    "Account number",
    "Box 1a Nonemployee compensation",
    "Box 4 Federal income tax withheld",
    "Box 5 State tax withheld",
    "Box 6 State/Payer's state no.",
    "Box 7 State income",
  ];
  const out = [head.map(csv).join(",")];
  for (const r of rows.filter((x) => x.file)) {
    const v = r.vendor,
      a = v?.city
        ? { city: v.city, state: v.state ?? "", zip: v.zip ?? "" }
        : splitCityStateZip(v?.address?.includes(",") ? v.address.slice(v.address.indexOf(",") + 1) : "");
    out.push(
      [
        year,
        "1099-NEC",
        payer.name,
        payer.tin,
        payer.address,
        payer.city,
        payer.state,
        payer.zip,
        payer.phone,
        r.name,
        v?.tin ? tinKind(v) : "",
        v?.tin ?? "",
        v?.address?.split(",")[0] ?? "",
        a.city,
        a.state,
        a.zip,
        v?.country ?? "US",
        "",
        r.total.toFixed(2),
        "",
        "",
        "",
        "",
      ]
        .map(csv)
        .join(","),
    );
  }
  return out.join("\n") + "\n";
}

export interface DirectContractor1099Input extends Vendor1099 {
  /** Reportable non-card / non-PSE service payments in USD for the calendar year. */
  amount: number;
  isLegalServices?: boolean;
  federalWithheld?: number;
  stateWithheld?: number;
  statePayerNo?: string;
  stateIncome?: number;
  accountNumber?: string;
}

const formatTinDigits = (tin: string | undefined, kind: TinType): string => {
  const d = (tin ?? "").replace(/\D/g, "");
  if (d.length !== 9) return ascii(tin ?? "").trim();
  return kind === "ein" ? `${d.slice(0, 2)}-${d.slice(2)}` : `${d.slice(0, 3)}-${d.slice(3, 5)}-${d.slice(5)}`;
};

/**
 * Generates an IRS IRIS Taxpayer Portal (Information Returns Intake System) upload-ready CSV for Form 1099-NEC.
 * Automatically filters out foreign contractors performing services outside the U.S. (IRC §862(a)(3)),
 * non-legal corporate payees, exempt vendors, and payees below `nec1099Threshold(year)` ($600 for 2025, $2,000 for 2026+).
 * Accepts either `Row1099[]` (from `prepare1099s`) or `DirectContractor1099Input[]`.
 */
export function exportIris1099NecCsv(contractors: readonly (Row1099 | DirectContractor1099Input)[], payer: Payer, year: number): string {
  const head = [
    "Tax Year",
    "Form Type",
    "Payer Name",
    "Payer TIN Type",
    "Payer TIN",
    "Payer Street Address",
    "Payer City",
    "Payer State",
    "Payer ZIP",
    "Payer Country",
    "Payer Phone",
    "Recipient Name",
    "Recipient TIN Type",
    "Recipient TIN",
    "Recipient Street Address",
    "Recipient City",
    "Recipient State",
    "Recipient ZIP",
    "Recipient Country",
    "Account Number",
    "Box 1 Nonemployee Compensation",
    "Box 2 Direct Sales 5000 Plus",
    "Box 4 Federal Tax Withheld",
    "Box 5 State Tax Withheld",
    "Box 6 State Payer Number",
    "Box 7 State Income",
  ];
  const payerKind: TinType = payer.tinType ?? (/^\s*\d{2}-?\d{7}\s*$/.test(payer.tin ?? "") ? "ein" : "ssn");
  const payerTin = formatTinDigits(payer.tin, payerKind);
  const payerPhone = (payer.phone ?? "").replace(/\D/g, "");
  const threshold = nec1099Threshold(year);
  const out = [head.map(csv).join(",")];

  for (const item of contractors) {
    let v: Vendor1099 | null;
    let recName: string;
    let box1: number;
    let fedWh = 0;
    let stateWh = 0;
    let stateNo = "";
    let stateInc = 0;
    let acctNo = "";

    if ("payments" in item && "file" in item) {
      if (!item.file || item.status === "foreign" || item.status === "corporation" || item.status === "exempt") continue;
      v = item.vendor;
      recName = item.name;
      box1 = item.total;
    } else {
      const assess = classifyContractorCompliance(item, item.amount, year, { isLegalServices: item.isLegalServices });
      if (!assess.file1099Nec || item.amount < threshold) continue;
      v = item;
      recName = item.name;
      box1 = item.amount;
      fedWh = item.federalWithheld ?? 0;
      stateWh = item.stateWithheld ?? 0;
      stateNo = item.statePayerNo ?? "";
      stateInc = item.stateIncome ?? 0;
      acctNo = item.accountNumber ?? "";
    }

    const recKind: TinType = v?.tin ? tinKind(v) : "ssn";
    const recTin = v?.tin ? formatTinDigits(v.tin, recKind) : "";
    const addr = v?.city
      ? { city: v.city, state: (v.state ?? "").toUpperCase(), zip: v.zip ?? "" }
      : splitCityStateZip(v?.address?.includes(",") ? v.address.slice(v.address.indexOf(",") + 1) : "");

    out.push(
      [
        year,
        "1099-NEC",
        ascii(payer.name ?? "").trim(),
        payerKind.toUpperCase(),
        payerTin,
        ascii(payer.address ?? "").trim(),
        ascii(payer.city ?? "").trim(),
        ascii(payer.state ?? "")
          .toUpperCase()
          .trim(),
        ascii(payer.zip ?? "").trim(),
        "US",
        payerPhone,
        ascii(recName).trim(),
        v?.tin ? recKind.toUpperCase() : "",
        recTin,
        ascii(v?.address?.split(",")[0] ?? "").trim(),
        ascii(addr.city).trim(),
        ascii(addr.state).trim(),
        ascii(addr.zip).trim(),
        ascii(v?.country || "US")
          .toUpperCase()
          .trim() || "US",
        ascii(acctNo || v?.id || "").trim(),
        box1.toFixed(2),
        "N",
        fedWh > 0 ? fedWh.toFixed(2) : "0.00",
        stateWh > 0 ? stateWh.toFixed(2) : "",
        ascii(stateNo).trim(),
        stateInc > 0 ? stateInc.toFixed(2) : "",
      ]
        .map(csv)
        .join(","),
    );
  }
  return out.join("\n") + "\n";
}

/** Box values for one recipient's 1099-NEC (a plain data object for the PDF field map). */
export function nec1099(r: Row1099, payer: Payer, year: number) {
  const v = r.vendor!,
    a = v.city
      ? { city: v.city, state: v.state ?? "", zip: v.zip ?? "" }
      : splitCityStateZip(v.address?.includes(",") ? v.address.slice(v.address.indexOf(",") + 1) : "");
  return {
    year,
    payer: { ...payer, name: ascii(payer.name) },
    recipient: {
      name: v.name,
      tin: v.tin ?? "",
      tinType: tinKind(v),
      street: (v.address ?? "").split(",")[0]!.trim(),
      city: a.city,
      state: a.state,
      zip: a.zip,
      country: v.country ?? "",
    },
    box1a: Math.round(r.total * 100) / 100,
  };
}
export type Nec = ReturnType<typeof nec1099>;
