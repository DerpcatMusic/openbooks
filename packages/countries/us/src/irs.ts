// IRS Form 5472 (Rev. 12-2023), Form 1120 (2025 + 2026 DE pro-forma), and Form 7004 extension helpers. Each hook returns
// { pdf field name (without IRS_PREFIX) → value }: text as printed (WinAnsi-safe), checkboxes "X" when checked (absent = unchecked).
// The web app writes these onto the blank PDFs with pdf-lib; fixtures/irs-old-js.json holds the old JS output for the same inputs.
//
// Form 5472
//   Page1[0].Pg1Header[0].f1_1/f1_2   tax year beginning (month day / year)
//   Page1[0].Pg1Header[0].f1_3/f1_4   tax year ending (month day / year)
//   Page1[0].Line1a[0].f1_5/6/7       1a name / street / city-state-zip
//   Page1[0].f1_8                     1b EIN
//   Page1[0].f1_9                     1c total assets
//   Page1[0].f1_10 / f1_11            1d principal business activity / 1e code
//   Page1[0].Line1f_ReadOrder[0].f1_12  1f gross payments on this form
//   Page1[0].f1_13 / f1_14            1g number of 5472s / 1h gross payments all forms
//   Page1[0].Line1i_ReadOrder[0].c1_1 1i consolidated  (not used)
//   Page1[0].Line1j_ReadOrder[0].c1_2 1j initial year filing 5472
//   Page1[0].f1_15 / f1_16            1k # Parts VIII (blank) / 1l country of incorporation
//   Page1[0].f1_17 / f1_18 / f1_19    1m date of incorporation / 1n tax-resident country / 1o country of business
//   Page1[0].c1_3 / c1_4              line 2 (>=50% foreign owned) / line 3 (foreign-owned U.S. DE)
//   Page1[0].f1_20                    4a name and address of direct 25% foreign shareholder
//   Page1[0].f1_21 / f1_22 / f1_23    4b(1) US id no. / 4b(2) reference ID / 4b(3) FTIN
//   Page1[0].f1_24 / f1_25 / f1_26    4c country of business / 4d citizenship / 4e tax residence
//   Page2[0].c2_1[0] / c2_1[1]        Part III related party is foreign person / U.S. person
//   Page2[0].f2_1                     8a name and address of related party
//   Page2[0].f2_2 / f2_3 / f2_4       8b(1) US id no. / 8b(2) reference ID / 8b(3) FTIN
//   Page2[0].f2_5 / f2_6              8c principal business activity / 8d code
//   Page2[0].c2_2 / c2_3 / c2_4       8e related to reporting corp / related to 25% FS / is 25% FS
//   Page2[0].f2_7 / f2_8              8f country of business / 8g tax residence
//   Page2[0].f2_9..f2_40              Part IV lines 9-36 (monetary categories)
//   Page2[0].PartV[0].c2_6            Part V checkbox (statement attached)
//   Page2[0].PartVI[0].c2_7           Part VI checkbox (nonmonetary / less-than-full consideration statement attached)
//   Page3[0].c3_N[0]=Yes / c3_N[1]=No Part VII: c3_1=37, c3_2=38a, c3_3=38c, c3_4=39,
//                                      c3_5=40a, c3_6=41a, c3_7=42a, c3_8=42b, c3_9=43a
//
// Form 1120 page 1
//   Page1[0].PgHeader[0].f1_1/f1_2/f1_3  tax year beginning / ending / ending yy (only if not a full calendar year, or pro-forma prior-year blank)
//   Page1[0].NameFieldsReadOrder[0].f1_4  name
//     f1_5 street, f1_6 room/suite, f1_7 city, f1_8 state, f1_9 country, f1_10 ZIP
//   Page1[0].f1_11  B EIN      Page1[0].f1_12  C date incorporated     Page1[0].f1_13  D total assets
//   Page1[0].c1_6..c1_9  E (1) initial (2) final (3) name change (4) address change
//   Page1[0].f1_14 1a gross receipts, f1_16 1c, f1_17 2 COGS, f1_18 3 gross profit, f1_19..f1_25 lines 4-10, f1_26 11 total income,
//   f1_27..f1_41 lines 12-26 (f1_37 22 advertising, f1_41 26 other deductions), f1_42 27 total deductions,
//   f1_43 28 taxable income before NOL, f1_47 30 taxable income, f1_48 31 total tax
import { splitCityStateZip } from "./contractors.ts";
import { group, isCard, type FormHook, type Obligation } from "@openbooks/core";
import { dueOn } from "./dates.ts";
import type { IpLicenseArrangement5472, NonmonetaryTxn5472, PartVIIAnswers, UsProfile } from "./forms.ts";
import type { UsTable } from "./schema.ts";

/** Every field name in the IRS PDFs starts with this. */
export const IRS_PREFIX = "topmostSubform[0].";

/**
 * IRS Form 5472 Reference ID rule (Instructions for Form 5472, Lines 4b(2) and 8b(2)):
 * Strictly 1–50 ASCII alphanumeric characters; NO spaces, hyphens, or punctuation permitted.
 */
export const REFERENCE_ID_RE = /^[A-Za-z0-9]{1,50}$/;
export const FTIN_ALPHANUM_RE = /^[A-Za-z0-9]{1,50}$/;
export const US_TIN_RE = /^(?:\d{2}-?\d{7}|\d{3}-?\d{2}-?\d{4})$/;

export const isValidReferenceId = (value: string | null | undefined): boolean => typeof value === "string" && REFERENCE_ID_RE.test(value);

/**
 * Deterministic Form 5472 Reference ID generator for a foreign related party without a U.S. SSN/ITIN/EIN.
 * Output is guaranteed to match `REFERENCE_ID_RE` (`^[A-Za-z0-9]{1,50}$`, uppercase alphanumeric, no punctuation/spaces)
 * and remain identical across tax years for the same `(entityName, partyName, index)` tuple, satisfying
 * the IRS consistency mandate in Instructions for Form 5472 ("Reference ID number").
 */
export function defaultReferenceId(entityName?: string, partyName?: string, index = 1): string {
  const cleanToken = (raw: string | undefined, fallback: string, maxLen: number) => {
    const alnum = ascii(raw ?? "")
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, "");
    if (alnum) return alnum.slice(0, maxLen);
    // Deterministic fallback hash when raw string is non-ASCII (e.g. Hebrew) so distinct parties never collide
    const str = (raw ?? "").trim();
    if (!str) return fallback;
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return `${fallback}${(h >>> 0).toString(36).toUpperCase()}`.replace(/[^A-Z0-9]/g, "").slice(0, maxLen);
  };
  const entToken = cleanToken(entityName, "LLC", 18);
  const partyToken = cleanToken(partyName, "OWNER", 18);
  const seq = String(Math.max(1, Math.trunc(index)))
    .padStart(2, "0")
    .slice(0, 6);
  return `REF${entToken}${partyToken}${seq}`.slice(0, 50);
}

/**
 * Form 5472 Part IV vs Part V classification for a reportable transaction (i5472 instructions).
 * Part IV covers monetary transactions with a foreign related party in specified categories (lines 9–36).
 * Part V covers other reportable transactions of a foreign-owned U.S. DE not already entered in Part IV
 * (contributions, distributions, formation/dissolution, reimbursements, and other Reg. §1.482-1(i)(7) events).
 */
export type Part5472Treatment =
  | "contribution"
  | "distribution"
  | "formation"
  | "reimbursement"
  | "other-part5"
  | "services"
  | "rent"
  | "royalty"
  | "intangible"
  | "commission"
  | "loan"
  | "interest"
  | "other-part4";

export const PART_IV_TREATMENTS = new Set<Part5472Treatment>(["services", "rent", "royalty", "intangible", "commission", "loan", "interest", "other-part4"]);

/** A foreign or U.S. related party for Form 5472 Part III (one Form 5472 is filed per reportable related party). */
export interface RelatedParty5472 {
  id: string;
  name: string;
  address?: string;
  /** Line 8b(1): U.S. identifying number (SSN/ITIN/EIN), if any. */
  usTin?: string;
  /** Line 8b(2): Reference ID number (strictly [A-Za-z0-9]{1,50}, used when `usTin` is absent). */
  referenceId?: string;
  /** Line 8b(3): Foreign TIN (FTIN), if any. */
  tin?: string;
  /** Default true (Part III foreign person checkbox c2_1[0]); false checks U.S. person c2_1[1]. */
  foreign?: boolean;
  businessCountry?: string;
  residenceCountry?: string;
  businessActivity?: string;
  naics?: string;
  /** Line 8e relationship flags. */
  relatedToReportingCorp?: boolean;
  relatedTo25Shareholder?: boolean;
  is25Shareholder?: boolean;
}

export interface IrsTxn {
  id?: string;
  date: string;
  desc: string;
  /** > 0 money from the related party to the LLC, < 0 money from the LLC to the related party. */
  amount: number;
  /** Another reportable transaction (legacy flag for non-equity tagged rows). */
  related?: boolean;
  /** Explicit Form 5472 Part IV / Part V treatment (e.g. "services" → Part IV line 29/15; "contribution" → Part V). */
  treatment?: Part5472Treatment;
  /** Counterparty id from `relatedParties`; omitted = primary foreign owner (Part II). */
  partyId?: string;
  /** Optional link to an earlier event (e.g., a reimbursement linking back to a personal formation-cost payment). */
  linkedEventId?: string;
  /** Original currency if non-USD, and supporting document reference for the preparer schedule. */
  currency?: string;
  /** Optional FX rate used to translate original currency into USD (e.g. Bank of Israel / spot rate on transaction date). */
  fxRateToUsd?: number;
  /** Optional original foreign-currency amount before conversion to USD. */
  originalAmount?: number;
  evidence?: string;
}

export interface IrsInput extends UsProfile {
  year: number;
  /** Bank balances at year end (Form 5472 line 1c; C-corp 1120 item D). Never written to pro forma 1120 item D. */
  totalAssets?: number | string | null;
  /** Owner & related-party transactions of the year (Part IV / Part V, lines 1f / 1h). */
  transactions?: readonly IrsTxn[];
  /** Additional reportable related parties besides the direct 25% foreign owner (each gets its own Form 5472). */
  relatedParties?: readonly RelatedParty5472[];
  /** Override for line 1g (number of 5472s attached) and line 1h (gross payments across all 5472s), used by form5472Set. */
  formCount?: number;
  allFormsTotal?: number;
  /** Specific Part III related party for this single Form 5472 (defaults to the Part II foreign owner). */
  partIII?: RelatedParty5472;
  /** When true, automatically fills 4b(2)/8b(2) via `defaultReferenceId` whenever no U.S. TIN is provided. */
  autoReferenceId?: boolean;
}
/** The C-corp's year from the P&L (positive amounts; `other` is net other income). */
export interface CorpInput extends IrsInput {
  revenue: number;
  cogs: number;
  advertising: number;
  /** All other deductions (line 26, statement attached). */
  otherDeductions: number;
  otherIncome: number;
  corpRate: number;
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
/** PDF standard fonts are WinAnsi-only; strip anything else so the writer never throws. */
export const ascii = (s: string | number | null | undefined) =>
  String(s ?? "")
    .normalize("NFKD")
    .replace(/[‐-―]/g, "-")
    .replace(/[^\x20-\x7E]/g, "");
export const usd = (n: number) => Math.round(n).toLocaleString("en-US");
const centsFmt = (n: number) => (n < 0 ? "-$" : "$") + Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const monthDay = (iso: string) => `${MONTHS[+iso.slice(5, 7) - 1]} ${+iso.slice(8, 10)}`;
const mdy = (iso: string) => `${iso.slice(5, 7)}/${iso.slice(8, 10)}/${iso.slice(0, 4)}`;
const has = (v: unknown) => v != null && v !== "";

/** First tax year starts at formation; a DE uses its owner's year, else calendar year. */
export function irsPeriod(d: Pick<IrsInput, "year" | "formed">) {
  const y = String(d.year);
  const begin = d.formed?.startsWith(y) ? d.formed : `${y}-01-01`;
  return { begin, end: `${y}-12-31`, initial: !!d.formed && d.formed.slice(0, 4) === y };
}

/**
 * Default Form 5472 Part V treatment for an equity-account row when no manual override is saved.
 * Positive credit-card refunds (e.g. merchant travel refund `+$219.81` on a personal card) default to
 * `"distribution"` so they net against distributions instead of falsely inflating contributions.
 */
export function defaultEquity5472Treatment(t: { amount: number; kind?: string; account?: string }): Part5472Treatment | undefined {
  if (t.amount > 0 && (t.kind === "creditCardCredit" || isCard(t.account ?? ""))) return "distribution";
  return undefined;
}

/** What the books keep for Form 5472 (doc "form5472"): treatment and party per transaction, off-bank events per tax year, more related parties. */
export interface Form5472Doc {
  treatments?: Readonly<Record<string, Part5472Treatment>>;
  parties?: Readonly<Record<string, string>>;
  relatedParties?: readonly RelatedParty5472[];
  events?: Readonly<Record<string, readonly IrsTxn[]>>;
}
/** The off-bank events saved under tax year `y`; one dated in another year isn't this return's. */
export const events5472 = (doc: Form5472Doc, y: number): IrsTxn[] => (doc.events?.[String(y)] ?? []).filter((ev) => !ev.date || ev.date.startsWith(`${y}-`));
/** The year's reportable transactions: the owner and related-party ledger rows as the user treated them, then the off-bank events. */
export const transactions5472 = (
  rows: readonly { id: string; date: string; desc: string; memo?: string; amount: number; category: string; kind?: string; account?: string }[],
  doc: Form5472Doc,
  y: number,
): IrsTxn[] => [
  ...rows.map((t) => {
    const equity = group(t.category) === "equity",
      treatment = doc.treatments?.[t.id] ?? (equity ? defaultEquity5472Treatment(t) : undefined),
      partyId = doc.parties?.[t.id];
    return {
      id: t.id,
      date: t.date,
      desc: t.memo ? `${t.desc} · ${t.memo}` : t.desc,
      amount: t.amount,
      ...(equity ? {} : { related: true }),
      ...(treatment ? { treatment } : {}),
      ...(partyId ? { partyId } : {}),
    };
  }),
  ...events5472(doc, y),
];

/** Resolve the effective treatment of an IrsTxn (respects explicit `treatment`, falls back to legacy equity / related flag). */
export function treatmentOf(t: IrsTxn): Part5472Treatment {
  if (t.treatment) return t.treatment;
  const a = +t.amount || 0;
  if (t.related) return "other-part5";
  return a >= 0 ? "contribution" : "distribution";
}

const sortByDate = <T extends { date: string }>(txns: readonly T[]) => [...txns].sort((a, b) => (a.date < b.date ? -1 : 1));
const iv = (recvField: string, paidField: string, recvLine: string, paidLine: string) => ({ recvField, paidField, recvLine, paidLine });

/** Part IV PDF field map: [receivedField, paidField, receivedLine, paidLine] (f5472.pdf Rev. 12-2023). */
export const PART_IV_MAP: Readonly<
  Record<
    Exclude<Part5472Treatment, "contribution" | "distribution" | "formation" | "reimbursement" | "other-part5">,
    { recvField: string; paidField: string; recvLine: string; paidLine: string }
  >
> = {
  rent: iv("Page2[0].f2_13[0]", "Page2[0].f2_29[0]", "13a", "27a"),
  royalty: iv("Page2[0].f2_14[0]", "Page2[0].f2_30[0]", "13b", "27b"),
  intangible: iv("Page2[0].f2_15[0]", "Page2[0].f2_31[0]", "14", "28"),
  services: iv("Page2[0].f2_16[0]", "Page2[0].f2_32[0]", "15", "29"),
  commission: iv("Page2[0].f2_17[0]", "Page2[0].f2_33[0]", "16", "30"),
  loan: iv("Page2[0].f2_19[0]", "Page2[0].f2_35[0]", "17b", "31b"),
  interest: iv("Page2[0].f2_20[0]", "Page2[0].f2_36[0]", "18", "32"),
  "other-part4": iv("Page2[0].f2_23[0]", "Page2[0].f2_39[0]", "21", "35"),
};

/** What the owner put in and took out, whatever the form calls it: contributions and costs they paid for the company, distributions net of refunds. */
export function ownerFlows(d: Pick<IrsInput, "transactions">) {
  let paidIn = 0,
    tookOut = 0;
  for (const t of d.transactions ?? []) {
    const a = +t.amount || 0;
    if (treatmentOf(t) === "distribution" || a < 0) tookOut -= a;
    else paidIn += a;
  }
  return { paidIn: Math.round(paidIn * 100) / 100, tookOut: Math.round(tookOut * 100) / 100 };
}

/** Part IV monetary transactions summary (lines 9–22 received, lines 23–36 paid). */
export function partIV(d: Pick<IrsInput, "transactions">) {
  const byField: Record<string, number> = {};
  const byLine: Record<string, number> = {};
  const rows: (IrsTxn & { amount: number; treatment: Part5472Treatment; line: string; direction: "received" | "paid" })[] = [];
  let totalReceived = 0,
    totalPaid = 0;
  for (const t of sortByDate(d.transactions ?? [])) {
    const tr = treatmentOf(t);
    if (!PART_IV_TREATMENTS.has(tr)) continue;
    const amount = +t.amount || 0;
    if (!amount) continue;
    const spec = PART_IV_MAP[tr as keyof typeof PART_IV_MAP];
    const received = amount > 0;
    const abs = Math.abs(amount);
    const field = received ? spec.recvField : spec.paidField;
    const line = received ? spec.recvLine : spec.paidLine;
    byField[field] = (byField[field] ?? 0) + abs;
    byLine[line] = (byLine[line] ?? 0) + abs;
    if (received) totalReceived += abs;
    else totalPaid += abs;
    rows.push({ ...t, amount, treatment: tr, line, direction: received ? "received" : "paid" });
  }
  return { rows, byField, byLine, totalReceived, totalPaid, total: totalReceived + totalPaid };
}

const PART_V_KIND: Partial<Record<Part5472Treatment, "Contribution" | "Distribution" | "Formation / org cost" | "Reimbursement">> = {
  contribution: "Contribution",
  distribution: "Distribution",
  formation: "Formation / org cost",
  reimbursement: "Reimbursement",
};

const round2 = (n: number) => Math.round(n * 100) / 100 || 0;

/** Part V statement: DE reportable transactions NOT already entered in Part IV (contributions, distributions, formation, reimbursements, other). */
export function partV(d: Pick<IrsInput, "transactions">) {
  const rows = sortByDate((d.transactions ?? []).filter((t) => !PART_IV_TREATMENTS.has(treatmentOf(t)))).map((t) => {
    const amount = +t.amount || 0;
    const treatment = treatmentOf(t);
    const kind =
      treatment === "distribution" && amount > 0
        ? ("Distribution (refund)" as const)
        : treatment === "contribution" && amount < 0
          ? ("Contribution (reversal)" as const)
          : (PART_V_KIND[treatment] ?? (amount >= 0 ? ("Received from owner" as const) : ("Paid to owner" as const)));
    return { ...t, amount, treatment, kind };
  });
  // Net contra-distribution refunds (e.g. +$219.81 personal card refund tagged distribution) against distributions,
  // and contra-contribution reversals against contributions — without ever netting contributions against distributions.
  const contributions = Math.max(0, round2(rows.reduce((s, t) => s + (t.treatment === "contribution" ? t.amount : 0), 0))),
    distributions = Math.max(0, round2(rows.reduce((s, t) => s + (t.treatment === "distribution" ? -t.amount : 0), 0))),
    other = round2(rows.reduce((s, t) => s + (t.treatment !== "contribution" && t.treatment !== "distribution" ? Math.abs(t.amount) : 0), 0));
  return { rows, contributions, distributions, other, total: round2(contributions + distributions + other) };
}

/** Part VI summary: nonmonetary and less-than-full consideration transactions (including royalty-free / intercompany IP licensing). */
export function partVI(d: Pick<IrsInput, "nonmonetaryTransactions" | "ipLicenseArrangement" | "legalName" | "owner" | "ownerLegalName">, partyId?: string) {
  const txns = (d.nonmonetaryTransactions ?? []).filter((t) => (partyId ? t.partyId === partyId : !t.partyId));
  const includeIp = !partyId && d.ipLicenseArrangement?.enabled === true;
  const items: NonmonetaryTxn5472[] = [...txns];
  if (includeIp) {
    const ip = d.ipLicenseArrangement!;
    const ownerName = d.ownerLegalName?.trim() || d.owner || "Foreign Owner";
    const entityName = d.legalName || "U.S. LLC";
    const rateNote =
      ip.royaltyRatePct != null && ip.royaltyRatePct > 0
        ? `Intercompany royalty rate ${ip.royaltyRatePct}%`
        : "Royalty-free / less-than-full monetary consideration intercompany license";
    items.unshift({
      id: "ip-arrangement",
      date: ip.effectiveDate,
      nature: "ip-license",
      description:
        ip.termsSummary?.trim() ||
        `${ip.licensor || ownerName} grants ${ip.licensee || entityName} right to distribute/commercialize ${ip.scope || "software plugins, DSP code, and music catalog IP"}${ip.territory ? ` (${ip.territory})` : ""}`,
      consideration: rateNote,
    });
  }
  return { active: items.length > 0, items, ipLicenseArrangement: includeIp ? d.ipLicenseArrangement : undefined };
}

const resolveAttachmentParty = (d: IrsInput & { partyName?: string }) => {
  const ownerName = d.partyName?.trim() || d.ownerLegalName?.trim() || d.owner || "Foreign Related Party";
  const refId = d.partIII
    ? d.partIII.referenceId?.trim() || (!d.partIII.usTin?.trim() ? defaultReferenceId(d.legalName, d.partIII.name, 2) : "")
    : d.ownerReferenceId?.trim() || (!d.ownerUsTin?.trim() ? defaultReferenceId(d.legalName, ownerName, 1) : "");
  const ftin = (d.partIII ? d.partIII.tin : d.ownerTin)?.trim() || "N/A";
  return { ownerName, refId, ftin };
};

/**
 * Formatted Form 5472 Part V attached statement (Treas. Reg. §1.6038A-2(b)(3) & §1.482-1(i)(7))
 * for a foreign-owned U.S. disregarded entity. Includes line items, USD totals, Reference ID / FTIN,
 * and Bank of Israel / spot FX conversion disclosures when foreign-currency payments were made.
 */
export function renderPartVStatement(d: IrsInput & { partyName?: string }): {
  markdown: string;
  lines: string[];
  totals: { contributions: number; distributions: number; formation: number; reimbursements: number; other: number; total: number };
  hasFxConversion: boolean;
} {
  const v = partV(d);
  const { ownerName, refId, ftin } = resolveAttachmentParty(d);
  const sumTr = (pred: (tr: Part5472Treatment) => boolean) => v.rows.reduce((s, r) => s + (pred(r.treatment) ? Math.abs(r.amount) : 0), 0);
  const formation = round2(sumTr((tr) => tr === "formation"));
  const reimbursements = round2(sumTr((tr) => tr === "reimbursement"));
  const miscOther = round2(sumTr((tr) => tr !== "contribution" && tr !== "distribution" && tr !== "formation" && tr !== "reimbursement"));
  const fxRows = v.rows.filter((r) => (r.currency && r.currency.toUpperCase() !== "USD") || r.fxRateToUsd != null);

  const lines: string[] = [
    `ATTACHMENT TO IRS FORM 5472 - PART V STATEMENT`,
    `Foreign-owned U.S. Disregarded Entity Reportable Transactions (Treas. Reg. 1.6038A-2 & 1.482-1(i)(7))`,
    `Reporting Entity: ${ascii(d.legalName || "Unspecified LLC")} | EIN: ${ascii(d.ein || "Pending")} | Tax Year: ${d.year}`,
    `Related Party: ${ascii(ownerName)} | FTIN: ${ascii(ftin)}${refId ? ` | Reference ID: ${ascii(refId)}` : ""}`,
    ``,
    `| Date | Category | Description | FX / Original | Amount (USD) |`,
    `| :--- | :--- | :--- | :--- | ---: |`,
  ];

  if (!v.rows.length) {
    lines.push(`| - | None | No Part V reportable transactions during tax year ${d.year} | USD | $0.00 |`);
  } else {
    for (const r of v.rows) {
      const fxCol =
        r.currency && r.currency.toUpperCase() !== "USD"
          ? `${r.originalAmount != null ? `${r.originalAmount.toFixed(2)} ` : ""}${ascii(r.currency.toUpperCase())}${r.fxRateToUsd ? ` @ ${r.fxRateToUsd}` : " (BoI/spot FX)"}`
          : "USD";
      const isContra = (r.treatment === "distribution" && r.amount > 0) || (r.treatment === "contribution" && r.amount < 0);
      const amtCell = isContra ? `-${centsFmt(Math.abs(r.amount))}` : centsFmt(Math.abs(r.amount));
      lines.push(`| ${ascii(r.date)} | ${r.kind} | ${ascii(r.desc).replace(/\|/g, "/")} | ${fxCol} | ${amtCell} |`);
    }
  }

  lines.push(
    ``,
    `Summary of Part V Reportable Transactions (U.S. Dollars):`,
    `- Capital Contributions from Foreign Owner to LLC: ${centsFmt(v.contributions)}`,
    `- Distributions / Draws Paid from LLC to Foreign Owner: ${centsFmt(v.distributions)}`,
    ...(formation > 0 ? [`- Formation & Organizational Costs Paid on Behalf of LLC: ${centsFmt(formation)}`] : []),
    ...(reimbursements > 0 ? [`- Expense Reimbursements Between LLC and Foreign Owner: ${centsFmt(reimbursements)}`] : []),
    ...(miscOther > 0 ? [`- Other Reg. 1.482-1(i)(7) Transactions: ${centsFmt(miscOther)}`] : []),
    `- Total Part V Reportable Transactions: ${centsFmt(v.total)}`,
    ``,
    fxRows.length > 0
      ? `FX Conversion Note: Non-USD amounts (e.g., ILS formation/reimbursement outlays) were translated into U.S. dollars using the Bank of Israel representative / spot exchange rate on each transaction date per IRC Sec. 988 & Treas. Reg. 1.6038A-2(b)(9).`
      : `Currency Note: All reportable amounts are stated in U.S. dollars (USD) per Form 5472 instructions; any foreign-currency outlays are translated at transaction-date spot / Bank of Israel representative rates.`,
  );

  return {
    markdown: lines.join("\n"),
    lines,
    totals: { contributions: v.contributions, distributions: v.distributions, formation, reimbursements, other: miscOther, total: v.total },
    hasFxConversion: fxRows.length > 0,
  };
}

/**
 * Formatted Form 5472 Part VI attached statement (Treas. Reg. §1.6038A-2(b)(4))
 * describing nonmonetary and less-than-full consideration transactions (such as royalty-free
 * or intercompany IP, DSP plugin software, or music catalog licensing between the foreign owner and the LLC).
 */
export function renderPartVIStatement(d: IrsInput & { partyName?: string; partyId?: string }): {
  active: boolean;
  markdown: string;
  lines: string[];
  items: NonmonetaryTxn5472[];
} {
  const p6 = partVI(d, d.partyId);
  const { ownerName, refId, ftin } = resolveAttachmentParty(d);

  const lines: string[] = [
    `ATTACHMENT TO IRS FORM 5472 - PART VI STATEMENT`,
    `Nonmonetary and Less-Than-Full Consideration Transactions (Treas. Reg. 1.6038A-2(b)(4))`,
    `Reporting Entity: ${ascii(d.legalName || "Unspecified LLC")} | EIN: ${ascii(d.ein || "Pending")} | Tax Year: ${d.year}`,
    `Foreign Related Party: ${ascii(ownerName)} | FTIN: ${ascii(ftin)}${refId ? ` | Reference ID: ${ascii(refId)}` : ""}`,
    ``,
  ];

  if (!p6.active) {
    lines.push(`No Part VI nonmonetary or less-than-full consideration transactions occurred during tax year ${d.year}.`);
  } else {
    lines.push(`Description of Nonmonetary / IP Licensing Arrangements & Less-Than-Full Consideration Transfers:`);
    for (const [idx, item] of p6.items.entries()) {
      const datePrefix = item.date ? `[${ascii(item.date)}] ` : "";
      const natureLabel = item.nature ? `(${item.nature}) ` : "";
      const valNote =
        item.estimatedValueUsd != null
          ? `Estimated FMV: ${centsFmt(item.estimatedValueUsd)}.`
          : `Estimated FMV: Disregarded for U.S. income tax purposes under 26 CFR 301.7701-2(c)(2)(i); disclosed per 26 CFR 1.6038A-2(b)(4) information-reporting rules.`;
      lines.push(
        `${idx + 1}. ${datePrefix}${natureLabel}${ascii(item.description)}`,
        `   Consideration: ${ascii(item.consideration || "Less-than-full monetary consideration / royalty-free intercompany license")}. ${valNote}`,
      );
    }
    lines.push(
      ``,
      `Tax Classification Note: Because ${ascii(d.legalName || "the LLC")} is a single-member domestic LLC disregarded as an entity separate from its nonresident alien sole owner (${ascii(ownerName)}), intercompany IP/catalog permissions create no U.S. taxable event under Rev. Rul. 99-5 / 26 CFR 301.7701-2, and all underlying R&D and creative authoring is performed outside the United States.`,
    );
  }

  return { active: p6.active, markdown: lines.join("\n"), lines, items: p6.items };
}

/** Validation issue for Form 5472 / pro forma 1120 readiness (checks actual rendered WinAnsi/ASCII values and explicit Part VII answers). */
export interface Validation5472Issue {
  field: string;
  code: "missing" | "nonAscii" | "invalidReferenceId" | "invalidIdentifier" | "unansweredPartVII" | "relatedPartyIncomplete";
  detail?: string;
}

/** Required Part VII questions (43a applies only to corporations, never to a foreign-owned U.S. DE). */
export function requiredPartVII(de: boolean, answers?: PartVIIAnswers): (keyof PartVIIAnswers)[] {
  const qs: (keyof PartVIIAnswers)[] = ["q37", "q39", "q40a", "q41a", "q42a", "q42b"];
  if (answers?.q37 === true) qs.splice(1, 0, "q38a", "q38c");
  if (!de) qs.push("q43a");
  return qs;
}

/** Validate Form 5472 inputs against what actually renders onto the WinAnsi IRS PDFs and strict IRS identifier rules. */
export function validate5472(d: IrsInput & { de?: boolean }): Validation5472Issue[] {
  const issues: Validation5472Issue[] = [];
  const de = d.de ?? true;
  const checkAsciiField = (field: string, raw: string | undefined) => {
    const trimmed = (raw ?? "").trim();
    if (!trimmed) {
      issues.push({ field, code: "missing" });
      return;
    }
    if (!ascii(trimmed).trim()) issues.push({ field, code: "nonAscii", detail: trimmed });
  };
  const requiredFields: [string, string | undefined][] = [
    ["legalName", d.legalName],
    ["ein", d.ein],
    ["state", d.state],
    ["formed", d.formed],
    ["address", d.address],
    ["cityStateZip", d.cityStateZip],
    ["naics", d.naics],
    ["business", d.business],
    ["businessCountries", d.businessCountries],
    ["owner", d.ownerLegalName?.trim() ? d.ownerLegalName : d.owner],
    ["ownerAddress", d.ownerAddress],
    ["ownerBusinessCountry", d.ownerBusinessCountry || d.ownerCountry],
    ["ownerCitizenship", d.ownerCitizenship || d.ownerCountry],
    ["ownerResidence", d.ownerResidence || d.ownerCountry],
  ];
  for (const [field, raw] of requiredFields) checkAsciiField(field, raw);

  const checkId = (field: string, val: string, re: RegExp, code: "invalidReferenceId" | "invalidIdentifier", detail: string, asciiCheck = false) => {
    if (!val) return;
    if (asciiCheck && !ascii(val).trim()) issues.push({ field, code: "nonAscii", detail: val });
    else if (!re.test(val)) issues.push({ field, code, detail });
  };

  // Strict Part II line 4b identifier checks: at least one of FTIN (4b(3)), Reference ID (4b(2)), or U.S. TIN (4b(1)) must be populated & valid.
  const ftin = (d.ownerTin ?? "").trim();
  const refId = (d.ownerReferenceId ?? "").trim();
  const usTin = (d.ownerUsTin ?? "").trim();
  if (!ftin && !refId && !usTin) {
    issues.push({ field: "ownerTin", code: "missing" });
  } else {
    checkId("ownerTin", ftin, FTIN_ALPHANUM_RE, "invalidIdentifier", "FTIN must be 1-50 ASCII alphanumeric characters without spaces or punctuation", true);
    checkId(
      "ownerReferenceId",
      refId,
      REFERENCE_ID_RE,
      "invalidReferenceId",
      "Reference ID (Line 4b(2)) must match ^[A-Za-z0-9]{1,50}$ (alphanumeric only, no hyphens or spaces)",
    );
    checkId("ownerUsTin", usTin, US_TIN_RE, "invalidIdentifier", "U.S. TIN (Line 4b(1)) must be a 9-digit SSN/ITIN or EIN");
  }

  for (const q of requiredPartVII(de, d.partVII)) {
    if (typeof d.partVII?.[q] !== "boolean") issues.push({ field: `partVII.${q}`, code: "unansweredPartVII" });
  }
  const usedParties = new Set([
    ...(d.transactions ?? []).map((t) => t.partyId).filter((x): x is string => !!x),
    ...(d.nonmonetaryTransactions ?? []).map((t) => t.partyId).filter((x): x is string => !!x),
  ]);
  for (const pid of usedParties) {
    const rp = (d.relatedParties ?? []).find((p) => p.id === pid);
    const rpRef = rp?.referenceId?.trim() ?? "";
    const rpTin = rp?.tin?.trim() ?? "";
    const rpUsTin = rp?.usTin?.trim() ?? "";
    if (!rp || !ascii(rp.name).trim() || !ascii(rp.residenceCountry || rp.businessCountry).trim() || !(rpTin || rpRef || rpUsTin)) {
      issues.push({ field: `relatedParty.${pid}`, code: "relatedPartyIncomplete", detail: rp?.name || pid });
      continue;
    }
    checkId(`relatedParty.${pid}.referenceId`, rpRef, REFERENCE_ID_RE, "invalidReferenceId", "Part III Line 8b(2) Reference ID must match ^[A-Za-z0-9]{1,50}$");
    checkId(`relatedParty.${pid}.tin`, rpTin, FTIN_ALPHANUM_RE, "invalidIdentifier", "Part III Line 8b(3) FTIN must be 1-50 ASCII alphanumeric characters");
    checkId(`relatedParty.${pid}.usTin`, rpUsTin, US_TIN_RE, "invalidIdentifier", "Part III Line 8b(1) U.S. TIN must be a 9-digit SSN/ITIN or EIN");
  }
  return issues;
}
const FIELDS_7004 = new Set(["legalName", "ein", "formed", "address", "cityStateZip"]);
/** What an extension needs: who is asking and for which year, none of the return's own questions. */
export const validate7004 = (d: Parameters<typeof validate5472>[0]) => validate5472(d).filter((i) => FIELDS_7004.has(i.field));

/** Collects fields like the old setter: blanks skipped, text made WinAnsi-safe, checkboxes "X". */
export function fields() {
  const out: Record<string, string> = {};
  return {
    out,
    /** `lines`: keep line breaks (a multi-line field; the writer turns multiline on for values that contain one). */
    text: (name: string, v: string | number | null | undefined, lines = false) => {
      if (has(v)) {
        const rendered = lines ? String(v).split("\n").map(ascii).join("\n") : ascii(v);
        if (rendered.trim() || rendered === "0" || rendered === "-0") out[name] = rendered;
      }
    },
    check: (name: string, on = true) => {
      if (on) out[name] = "X";
    },
  };
}

/** Map Part VII question keys to their PDF checkbox index (c3_N[0] = Yes, c3_N[1] = No). */
export const PART_VII_BOX: Readonly<Record<keyof PartVIIAnswers, number>> = {
  q37: 1,
  q38a: 2,
  q38c: 3,
  q39: 4,
  q40a: 5,
  q41a: 6,
  q42a: 7,
  q42b: 8,
  q43a: 9,
};

/**
 * Form 5472 for a foreign-owned US company (one related party). `de` (default true): a disregarded entity (line 3 checked;
 * Part IV populated for monetary Part IV categories like services/rent/royalties/loans, Part V checked only for non-Part-IV DE events,
 * Part VI checked when nonmonetary / less-than-full consideration or IP licensing arrangements exist).
 * Part VII checkboxes are set strictly from explicit answers in `partVII` (never silently hardcoded "No").
 */
export const form5472: FormHook<IrsInput & { de?: boolean }> = (d) => {
  const { out, text, check } = fields();
  const { begin, end, initial } = irsPeriod(d);
  const de = d.de ?? true;
  const rp = d.partIII;
  const rpForeign = rp ? (rp.foreign ?? true) : true;
  const p4 = partIV(d);
  const p5 = partV(d);
  const p6 = partVI(d, rp?.id);
  const formTotal = (rpForeign ? p4.total : 0) + (de ? p5.total : 0);
  const formCount = d.formCount ?? 1;
  const allTotal = d.allFormsTotal ?? formTotal;

  const ownerName = d.ownerLegalName?.trim() || d.owner;
  const owner = [ownerName, d.ownerAddress].filter(Boolean).join(", ");
  const ownerBizCountry = d.ownerBusinessCountry?.trim() || d.ownerCountry;
  const ownerCit = d.ownerCitizenship?.trim() || d.ownerCountry;
  const ownerRes = d.ownerResidence?.trim() || d.ownerCountry;

  const ownerUsTin = d.ownerUsTin?.trim() || undefined;
  const ownerRefId = d.ownerReferenceId?.trim() || (!ownerUsTin && d.autoReferenceId ? defaultReferenceId(d.legalName, ownerName, 1) : undefined);

  const rpNameAddr = rp ? [rp.name, rp.address].filter(Boolean).join(", ") : owner;
  const rpUsTin = rp ? rp.usTin?.trim() || undefined : ownerUsTin;
  const rpRefId = rp ? rp.referenceId?.trim() || (!rpUsTin && d.autoReferenceId ? defaultReferenceId(d.legalName, rp.name, 2) : undefined) : ownerRefId;
  const rpTin = rp ? rp.tin : d.ownerTin;
  const rpBizCountry = rp ? rp.businessCountry || rp.residenceCountry : ownerBizCountry;
  const rpResCountry = rp ? rp.residenceCountry || rp.businessCountry : ownerRes;

  text("Page1[0].Pg1Header[0].f1_1[0]", monthDay(begin));
  text("Page1[0].Pg1Header[0].f1_2[0]", begin.slice(0, 4));
  text("Page1[0].Pg1Header[0].f1_3[0]", monthDay(end));
  text("Page1[0].Pg1Header[0].f1_4[0]", end.slice(0, 4));
  // Part I
  text("Page1[0].Line1a[0].f1_5[0]", d.legalName);
  text("Page1[0].Line1a[0].f1_6[0]", d.address);
  text("Page1[0].Line1a[0].f1_7[0]", d.cityStateZip);
  text("Page1[0].f1_8[0]", d.ein);
  if (has(d.totalAssets)) text("Page1[0].f1_9[0]", usd(+d.totalAssets!));
  text("Page1[0].f1_10[0]", d.business);
  text("Page1[0].f1_11[0]", d.naics);
  if (formTotal > 0) text("Page1[0].Line1f_ReadOrder[0].f1_12[0]", usd(formTotal));
  text("Page1[0].f1_13[0]", String(formCount));
  if (allTotal > 0) text("Page1[0].f1_14[0]", usd(allTotal));
  check("Page1[0].Line1j_ReadOrder[0].c1_2[0]", initial);
  text("Page1[0].f1_16[0]", "United States");
  if (d.formed) text("Page1[0].f1_17[0]", mdy(d.formed));
  text("Page1[0].f1_18[0]", d.taxReturnCountry); // 1n: blank unless the profile names one
  text("Page1[0].f1_19[0]", d.businessCountries); // 1o: principal country(ies) where business is conducted
  check("Page1[0].c1_3[0]"); // line 2: foreign person owns >= 50%
  check("Page1[0].c1_4[0]", de); // line 3: foreign-owned U.S. DE
  // Part II: the direct 25% foreign shareholder / owner (lines 4a–4e)
  text("Page1[0].f1_20[0]", owner);
  text("Page1[0].f1_21[0]", ownerUsTin); // 4b(1) U.S. identifying number
  text("Page1[0].f1_22[0]", ownerRefId); // 4b(2) Reference ID number
  text("Page1[0].f1_23[0]", d.ownerTin); // 4b(3) FTIN
  text("Page1[0].f1_24[0]", ownerBizCountry);
  text("Page1[0].f1_25[0]", ownerCit);
  text("Page1[0].f1_26[0]", ownerRes);
  // Part III: related party for this Form 5472 (lines 8a–8g)
  check(rpForeign ? "Page2[0].c2_1[0]" : "Page2[0].c2_1[1]");
  text("Page2[0].f2_1[0]", rpNameAddr);
  text("Page2[0].f2_2[0]", rpUsTin); // 8b(1) U.S. identifying number
  text("Page2[0].f2_3[0]", rpRefId); // 8b(2) Reference ID number
  text("Page2[0].f2_4[0]", rpTin); // 8b(3) FTIN
  if (rp?.businessActivity) text("Page2[0].f2_5[0]", rp.businessActivity);
  if (rp?.naics) text("Page2[0].f2_6[0]", rp.naics);
  check("Page2[0].c2_2[0]", rp ? (rp.relatedToReportingCorp ?? true) : true);
  check("Page2[0].c2_3[0]", rp ? !!rp.relatedTo25Shareholder : false);
  check("Page2[0].c2_4[0]", rp ? !!rp.is25Shareholder : true);
  text("Page2[0].f2_7[0]", rpBizCountry);
  text("Page2[0].f2_8[0]", rpResCountry);
  // Part IV: monetary transactions with a foreign related party (lines 9–36)
  if (rpForeign && p4.rows.length) {
    for (const [field, amount] of Object.entries(p4.byField)) text(field, usd(amount));
    if (p4.totalReceived > 0) text("Page2[0].f2_24[0]", usd(p4.totalReceived)); // line 22
    if (p4.totalPaid > 0) text("Page2[0].f2_40[0]", usd(p4.totalPaid)); // line 36
  }
  // Part V: ONLY for foreign-owned U.S. DE reportable transactions not already reported in Part IV
  check("Page2[0].PartV[0].c2_6[0]", de && p5.rows.length > 0);
  // Part VI: Nonmonetary and less-than-full consideration transactions with a foreign related party (statement attached)
  check("Page2[0].PartVI[0].c2_7[0]", rpForeign && p6.active);
  // Part VII: written strictly from explicit answers (never silently hardcoded "No"). 43a/43b left blank for a DE.
  if (d.partVII) {
    for (const [k, n] of Object.entries(PART_VII_BOX) as [keyof PartVIIAnswers, number][]) {
      if (k === "q43a" && de) continue;
      if ((k === "q38a" || k === "q38c") && d.partVII.q37 !== true) continue;
      const ans = d.partVII[k];
      if (typeof ans === "boolean") check(`Page3[0].c3_${n}[${ans ? 0 : 1}]`);
    }
  }
  return out;
};

/**
 * Build one Form 5472 per reportable related party (owner + any additional related parties with transactions).
 * Sets line 1g to the total form count and line 1h to the combined gross payments across all forms.
 */
export function form5472Set(d: IrsInput & { de?: boolean }) {
  const de = d.de ?? true;
  const txns = d.transactions ?? [];
  const nonmon = d.nonmonetaryTransactions ?? [];
  const byParty = new Map<string, IrsTxn[]>();
  byParty.set("__owner__", []);
  for (const t of txns) {
    const key = t.partyId && (d.relatedParties ?? []).some((p) => p.id === t.partyId) ? t.partyId : "__owner__";
    const list = byParty.get(key) ?? [];
    list.push(t);
    byParty.set(key, list);
  }
  for (const nm of nonmon) {
    if (nm.partyId && (d.relatedParties ?? []).some((p) => p.id === nm.partyId) && !byParty.has(nm.partyId)) {
      byParty.set(nm.partyId, []);
    }
  }
  // Keep owner form always (even with 0 txns) + every extra related party that has at least one monetary or nonmonetary transaction
  const entries = [...byParty.entries()].filter(([k, list]) => k === "__owner__" || list.length > 0 || nonmon.some((nm) => nm.partyId === k));
  const stats = entries.map(([key, list], idx) => {
    const party = key === "__owner__" ? undefined : (d.relatedParties ?? []).find((p) => p.id === key);
    const p4 = partIV({ transactions: list });
    const p5 = partV({ transactions: list });
    const p6 = partVI(d, party?.id);
    const total = p4.total + (de ? p5.total : 0);
    return { key, idx, party, list, p4, p5, p6, total };
  });
  const formCount = stats.length;
  const allFormsTotal = stats.reduce((s, x) => s + x.total, 0);
  return stats.map((x) => {
    const resolvedParty =
      x.party && d.autoReferenceId && !x.party.usTin?.trim() && !x.party.referenceId?.trim()
        ? { ...x.party, referenceId: defaultReferenceId(d.legalName, x.party.name, x.idx + 1) }
        : x.party;
    return {
      partyId: x.key,
      partyName: x.party?.name ?? (d.ownerLegalName?.trim() || d.owner || "Owner"),
      party: resolvedParty,
      partIV: x.p4,
      partV: x.p5,
      partVI: x.p6,
      total: x.total,
      fields: form5472({
        ...d,
        de,
        transactions: x.list,
        partIII: resolvedParty,
        formCount,
        allFormsTotal,
      }),
    };
  });
}

/** Header, name/address, B (EIN), optional D (total assets), E(1) initial. */
function head1120(d: IrsInput, includeAssets: boolean, forcePeriodHeader = false) {
  const f = fields();
  const { begin, end, initial } = irsPeriod(d);
  if (!begin.endsWith("-01-01") || forcePeriodHeader) {
    f.text("Page1[0].PgHeader[0].f1_1[0]", monthDay(begin));
    f.text("Page1[0].PgHeader[0].f1_2[0]", monthDay(end));
    f.text("Page1[0].PgHeader[0].f1_3[0]", end.slice(2, 4));
  }
  f.text("Page1[0].NameFieldsReadOrder[0].f1_4[0]", d.legalName);
  f.text("Page1[0].NameFieldsReadOrder[0].f1_5[0]", d.address);
  // "City, ST 12345" -> city / state / ZIP; anything else goes whole into city.
  const m = /^\s*(.+?),\s*([A-Za-z]{2})\s+(\d{5}(?:-\d{4})?)\s*$/.exec(d.cityStateZip || "");
  f.text("Page1[0].NameFieldsReadOrder[0].f1_7[0]", m ? m[1] : d.cityStateZip);
  if (m) {
    f.text("Page1[0].NameFieldsReadOrder[0].f1_8[0]", m[2]!.toUpperCase());
    f.text("Page1[0].NameFieldsReadOrder[0].f1_10[0]", m[3]);
  }
  f.text("Page1[0].f1_11[0]", d.ein);
  if (includeAssets && has(d.totalAssets)) f.text("Page1[0].f1_13[0]", usd(+d.totalAssets!));
  f.check("Page1[0].c1_6[0]", initial);
  return f;
}

/**
 * Pro forma 1120 of a foreign-owned U.S. DE: per IRS Form 5472 instructions, enter ONLY Name, Address,
 * item B (EIN), and item E (initial/final/name/address change). Do NOT enter item D (total assets goes on 5472 line 1c).
 * The writer also stamps "Foreign-owned U.S. DE" across the top.
 */
export const form1120ProForma: FormHook<IrsInput & { forcePeriodHeader?: boolean }> = (d) => head1120(d, false, !!d.forcePeriodHeader).out;
export const PRO_FORMA_STAMP = "Foreign-owned U.S. DE";

/** Dedicated IRS filing endpoints for Foreign-Owned U.S. Disregarded Entity Form 5472 + Pro-Forma 1120 / Form 7004 (Instructions for Form 5472). */
export const DE_5472_FAX = "855-887-7737";
export const DE_5472_FAX_INTL = "+1-855-887-7737";
export const DE_5472_MAIL_ADDRESS = "Internal Revenue Service, 1973 Rulon White Blvd, M/S 6112, Attn: PIN Unit, Ogden, UT 84201, USA";

export interface Form7004ExtensionPacket {
  taxYear: number;
  formCode: "12";
  headerAnnotation: string;
  legalName: string;
  ein: string;
  address: string;
  cityStateZip: string;
  periodBegin: string;
  periodEnd: string;
  initialShortYear: boolean;
  originalDueDate: string;
  extendedDueDate: string;
  line6TentativeTaxUsd: number;
  line7TotalPaymentsUsd: number;
  line8BalanceDueUsd: number;
  faxNumberDomestic: string;
  faxNumberInternational: string;
  mailingAddress: string;
  instructions: string[];
  worksheetText: string;
}

/**
 * Build Form 7004 (Application for Automatic Extension of Time To File Certain Business Income Tax, Information, and Other Returns)
 * packet data and filing instructions for a Foreign-Owned U.S. Disregarded Entity (or C-Corp) extending Form 1120 + Form 5472 by 6 months.
 * Per Instructions for Form 5472 ("When and Where To File"), a foreign-owned U.S. DE enters Form 1120 code `12` on Form 7004 Line 1b,
 * writes `"Foreign-owned U.S. DE"` across the top of Form 7004, and faxes to `855-887-7737` or mails to Ogden M/S 6112 on or before April 15.
 */
export function buildForm7004Extension(
  d: Pick<IrsInput, "year" | "legalName" | "ein" | "address" | "cityStateZip" | "formed"> & {
    de?: boolean;
    tentativeTaxUsd?: number;
    paymentsUsd?: number;
  },
): Form7004ExtensionPacket {
  const de = d.de ?? true;
  const { begin, end, initial } = irsPeriod(d);
  const originalDueDate = dueOn(d.year + 1, 4, 15);
  const extendedDueDate = dueOn(d.year + 1, 10, 15);
  const headerAnnotation = de ? PRO_FORMA_STAMP : "";
  const tentative = de ? 0 : Math.max(0, Math.round(d.tentativeTaxUsd ?? 0));
  const payments = de ? 0 : Math.max(0, Math.round(d.paymentsUsd ?? 0));
  const balanceDue = Math.max(0, tentative - payments);
  const legalName = ascii(d.legalName || "");
  const ein = ascii(d.ein || "");
  const address = ascii(d.address || "");
  const cityStateZip = ascii(d.cityStateZip || "");

  const instructions = de
    ? [
        `Write "${PRO_FORMA_STAMP}" legibly across the top margin of Form 7004.`,
        `Enter Form Code "12" (Form 1120) on Part I, Line 1b.`,
        `Complete Line 5a tax year (${begin} through ${end})${initial ? " and check Initial return / short tax year" : ""}.`,
        `Enter $0 on Lines 6, 7, and 8 (a non-ETBUS disregarded entity owes $0 corporate income tax).`,
        `Transmit on or before ${originalDueDate} via dedicated IRS Form 5472 DE Fax ${DE_5472_FAX} (${DE_5472_FAX_INTL} from outside the U.S.) OR certified mail to: ${DE_5472_MAIL_ADDRESS}.`,
        `Retain the fax transmission confirmation page (showing date, time, pages sent, and "OK" status) permanently to defeat any $25,000 IRC §6038A(d) late-filing penalty.`,
      ]
    : [
        `Enter Form Code "12" (Form 1120) on Part I, Line 1b.`,
        `E-file Form 7004 via Modernized e-File (MeF) or mail to the applicable IRS Ogden service center on or before ${originalDueDate}.`,
        `Deposit any Line 8 tentative tax balance (${centsFmt(balanceDue)}) via EFTPS by ${originalDueDate} (Form 7004 extends time to file to ${extendedDueDate}, NOT time to pay).`,
      ];

  const worksheetText = [
    de ? `*** TOP MARGIN ANNOTATION: ${PRO_FORMA_STAMP} ***` : `FORM 7004 EXTENSION WORKSHEET`,
    `Form 7004 (Rev. December 2025) - Automatic 6-Month Extension`,
    `Name: ${legalName || "[Missing Legal Name]"} | EIN: ${ein || "[Missing EIN]"}`,
    `Address: ${[address, cityStateZip].filter(Boolean).join(", ") || "[Missing Address]"}`,
    `Part I, Line 1b Form Code: 12 (Form 1120${de ? " pro forma + attached Form 5472" : ""})`,
    `Line 5a Tax Year: Beginning ${begin}, Ending ${end}`,
    `Original Due Date: ${originalDueDate} -> Extended Due Date: ${extendedDueDate}`,
    `Line 6 Tentative Total Tax: $${tentative}`,
    `Line 7 Total Payments & Credits: $${payments}`,
    `Line 8 Balance Due: $${balanceDue}`,
    ...(de ? [`Dedicated IRS DE Fax: ${DE_5472_FAX} (Intl: ${DE_5472_FAX_INTL})`, `Dedicated IRS DE Mail: ${DE_5472_MAIL_ADDRESS}`] : []),
  ].join("\n");

  return {
    taxYear: d.year,
    formCode: "12",
    headerAnnotation,
    legalName,
    ein,
    address,
    cityStateZip,
    periodBegin: begin,
    periodEnd: end,
    initialShortYear: initial,
    originalDueDate,
    extendedDueDate,
    line6TentativeTaxUsd: tentative,
    line7TotalPaymentsUsd: payments,
    line8BalanceDueUsd: balanceDue,
    faxNumberDomestic: DE_5472_FAX,
    faxNumberInternational: DE_5472_FAX_INTL,
    mailingAddress: DE_5472_MAIL_ADDRESS,
    instructions,
    worksheetText,
  };
}

/**
 * Form 7004 (Rev. 12-2025): the extension above, box by box. A corporation's tentative tax is its 1120's; what it already paid is not in
 * the books, so lines 7 and 8 stay blank for the filer unless `paymentsUsd` is given.
 */
export function form7004(d: Parameters<typeof buildForm7004Extension>[0] & Partial<CorpInput>): Record<string, string> {
  const corp = d.de === false,
    tentativeTaxUsd = d.tentativeTaxUsd ?? (corp && d.revenue !== undefined ? corpTax(d as CorpInput).tax : undefined);
  const x = buildForm7004Extension({ ...d, tentativeTaxUsd }),
    { out, text, check } = fields(),
    at = (n: number, v: string | number) => text(`Page1[0].f1_${n}[0]`, v),
    place = splitCityStateZip(x.cityStateZip),
    yy = (iso: string) => iso.slice(2, 4);
  at(1, x.legalName);
  at(2, x.ein);
  at(3, x.address);
  at(5, place.city);
  at(6, place.state);
  at(7, "USA");
  at(8, place.zip);
  at(9, "1");
  at(10, "2");
  if (x.periodBegin.endsWith("-01-01")) at(11, yy(x.periodBegin));
  else {
    at(12, monthDay(x.periodBegin));
    at(13, yy(x.periodBegin));
    at(14, monthDay(x.periodEnd));
    at(15, yy(x.periodEnd));
    if (x.initialShortYear) check("Page1[0].c1_4[0]");
  }
  at(16, String(x.line6TentativeTaxUsd));
  if (!corp || d.paymentsUsd !== undefined) {
    at(17, String(x.line7TotalPaymentsUsd));
    at(18, String(x.line8BalanceDueUsd));
  }
  return out;
}

/** The C-corp's 1120 page 1 from its P&L: income lines 1–11, deductions 22/26/27, taxable income 28/30, tax 31 (flat rate, no NOL). */
export function corpTax(d: Pick<CorpInput, "revenue" | "cogs" | "advertising" | "otherDeductions" | "otherIncome" | "corpRate">) {
  const gross = d.revenue - d.cogs,
    income = gross + d.otherIncome,
    deductions = d.advertising + d.otherDeductions,
    taxable = income - deductions;
  return { gross, income, deductions, taxable, tax: Math.max(0, taxable) * d.corpRate };
}
export const form1120: FormHook<CorpInput> = (d) => {
  const { out, text } = head1120(d, true);
  const c = corpTax(d);
  const n = (name: string, v: number) => {
    if (v) text(name, usd(v));
  };
  n("Page1[0].f1_14[0]", d.revenue);
  n("Page1[0].f1_16[0]", d.revenue);
  n("Page1[0].f1_17[0]", d.cogs);
  n("Page1[0].f1_18[0]", c.gross);
  n("Page1[0].f1_25[0]", d.otherIncome);
  text("Page1[0].f1_26[0]", usd(c.income));
  n("Page1[0].f1_37[0]", d.advertising);
  n("Page1[0].f1_41[0]", d.otherDeductions);
  text("Page1[0].f1_42[0]", usd(c.deductions));
  text("Page1[0].f1_43[0]", usd(c.taxable));
  text("Page1[0].f1_47[0]", usd(c.taxable));
  text("Page1[0].f1_48[0]", usd(c.tax));
  return out;
};

/** An LLC taxed as a C-corp, tax year y: its own 1120 (+ 5472 for the foreign owner), extension, dividend withholding. */
export function ccorpObligations(y: number, T: UsTable, p: UsProfile = {}): (Obligation & { extendedDue?: string })[] {
  const due = `${y + 1}-${T.dueMonthDay}`,
    extendedDue = `${y + 1}-${T.extendedMonthDay}`;
  return [
    { form: "1120", country: "us", why: `corporate income tax at ${Math.round(T.corpRate * 100)}% on taxable income`, due, extendedDue },
    { form: "5472", country: "us", why: "attached to the 1120: the foreign owner and reportable transactions with them", due, extendedDue },
    {
      form: "1042 / 1042-S",
      country: "us",
      why: `dividends to the foreign owner: ${Math.round(T.treatyDividend * 100)}% treaty withholding`,
      due: `${y + 1}-03-15`,
    },
    { form: "State annual report", country: "us", why: `depends on the state of formation (${p.state || "not set"})` },
  ];
}
