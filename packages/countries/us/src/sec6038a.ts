// IRS `26 CFR § 1.6038A-3(c)` Recordkeeping Safe-Harbor Compiler (`@openbooks/country-us`):
//  - Solves the hidden $25,000 Disregarded-Entity Carve-Out Trap (`26 CFR § 1.6038A-1(h)–(i)` & T.D. 9796):
//    foreign-owned U.S. disregarded entities are EXPRESSLY EXCLUDED from both the <$10M small-corporation exception
//    AND the ≤$5M de minimis safe harbor!
//  - Compiles all 6 statutory Safe-Harbor record categories (`26 CFR § 1.6038A-3(c)(2)(i)–(vi)`)
//  - Encodes non-U.S. record maintenance compliance (`26 CFR § 1.6038A-3(f)(2)` — maintained in Israel with zero prior IRS
//    election required, pre-compiled for 60-day / 120-day material P&L / 30-day English translation production).

import { group, plOf, type FxFn } from "@openbooks/core";
import type { Txn } from "@openbooks/schema";
import { round2 } from "./compliance.ts";
import type { IpLicenseArrangement5472, NonmonetaryTxn5472, UsProfile } from "./forms.ts";
import {
  defaultEquity5472Treatment,
  defaultReferenceId,
  isValidReferenceId,
  PART_IV_MAP,
  PART_IV_TREATMENTS,
  treatmentOf,
  type IrsTxn,
  type Part5472Treatment,
  type RelatedParty5472,
} from "./irs.ts";

export const SEC_6038A_CARVEOUT_CITATION =
  "26 CFR § 1.6038A-1(h) & (i) (as amended by T.D. 9796, 81 FR 89849); 26 CFR § 301.7701-2(c)(2)(vi); IRC § 6038A(a), (d)";
export const SEC_6038A_SAFE_HARBOR_CITATION = "26 CFR § 1.6038A-3(c)(1)–(2)(i)–(vi)";
export const SEC_6038A_NON_US_MAINTENANCE_CITATION = "26 CFR § 1.6038A-3(f)(2) & § 1.6038A-3(b)(3)";
export const SEC_6038A_PENALTY_USD = 25_000;

export interface Sec6038ACarveOutEvaluation {
  readonly entityClassification: "foreign_owned_us_disregarded_entity" | "foreign_owned_c_corp" | "domestic_owned";
  readonly usGrossReceiptsUsd: number;
  readonly aggregateRelatedPartyPaymentsUsd: number;
  /** False for foreign-owned U.S. DEs regardless of how small gross receipts are (`26 CFR § 1.6038A-1(h)`). */
  readonly smallCorpUnder10MExempt: boolean;
  /** False for foreign-owned U.S. DEs regardless of how small related-party payments are (`26 CFR § 1.6038A-1(i)`). */
  readonly deMinimisUnder5MExempt: boolean;
  /** True whenever full `26 CFR § 1.6038A-3` recordkeeping is statutorily mandatory. */
  readonly fullSec6038A3RecordkeepingRequired: boolean;
  readonly statutoryBasePenaltyUsd: number;
  readonly continuationPenaltyPer30DaysUsd: number;
  readonly citation: string;
  readonly explanation: string;
}

/**
 * Evaluates the `26 CFR § 1.6038A-1(h)–(i)` Small-Corporation (`<$10M`) and De Minimis (`≤$5M`) exceptions,
 * surfacing the Disregarded-Entity Carve-Out Trap: foreign-owned U.S. DEs NEVER qualify for either exception!
 */
export function evaluateSec6038ACarveOutTrap(input: {
  readonly isForeignOwnedDisregardedEntity: boolean;
  readonly is25PctForeignOwnedCorp?: boolean;
  readonly usGrossReceiptsUsd: number;
  readonly aggregateRelatedPartyPaymentsUsd: number;
}): Sec6038ACarveOutEvaluation {
  const gross = round2(Math.max(0, input.usGrossReceiptsUsd));
  const rel = round2(Math.max(0, input.aggregateRelatedPartyPaymentsUsd));

  if (input.isForeignOwnedDisregardedEntity) {
    return {
      entityClassification: "foreign_owned_us_disregarded_entity",
      usGrossReceiptsUsd: gross,
      aggregateRelatedPartyPaymentsUsd: rel,
      smallCorpUnder10MExempt: false,
      deMinimisUnder5MExempt: false,
      fullSec6038A3RecordkeepingRequired: true,
      statutoryBasePenaltyUsd: SEC_6038A_PENALTY_USD,
      continuationPenaltyPer30DaysUsd: SEC_6038A_PENALTY_USD,
      citation: SEC_6038A_CARVEOUT_CITATION,
      explanation:
        "CARVE-OUT TRAP ACTIVE: Under 26 CFR § 1.6038A-1(h) & (i) (T.D. 9796), a foreign-owned U.S. disregarded entity treated as a corporation under § 301.7701-2(c)(2)(vi) is EXPRESSLY EXCLUDED from both the <$10,000,000 small-corporation exception and the ≤$5,000,000 / <10% de minimis safe harbor. Full 26 CFR § 1.6038A-3(c) books and records are mandatory even on $1 of formation or distribution activity, backed by an independent $25,000 penalty under IRC § 6038A(d).",
    };
  }

  if (!input.is25PctForeignOwnedCorp) {
    return {
      entityClassification: "domestic_owned",
      usGrossReceiptsUsd: gross,
      aggregateRelatedPartyPaymentsUsd: rel,
      smallCorpUnder10MExempt: true,
      deMinimisUnder5MExempt: true,
      fullSec6038A3RecordkeepingRequired: false,
      statutoryBasePenaltyUsd: 0,
      continuationPenaltyPer30DaysUsd: 0,
      citation: SEC_6038A_CARVEOUT_CITATION,
      explanation: "Not a 25%-foreign-owned reporting corporation or foreign-owned U.S. disregarded entity.",
    };
  }

  const smallExempt = gross < 10_000_000;
  const deMinimisExempt = rel <= 5_000_000 && (gross > 0 ? rel < gross * 0.1 : rel === 0);
  const required = !smallExempt && !deMinimisExempt;
  return {
    entityClassification: "foreign_owned_c_corp",
    usGrossReceiptsUsd: gross,
    aggregateRelatedPartyPaymentsUsd: rel,
    smallCorpUnder10MExempt: smallExempt,
    deMinimisUnder5MExempt: deMinimisExempt,
    fullSec6038A3RecordkeepingRequired: required,
    statutoryBasePenaltyUsd: SEC_6038A_PENALTY_USD,
    continuationPenaltyPer30DaysUsd: SEC_6038A_PENALTY_USD,
    citation: SEC_6038A_CARVEOUT_CITATION,
    explanation: required
      ? "Foreign-owned C-corporation exceeds both § 1.6038A-1(h) ($10M gross receipts) and § 1.6038A-1(i) ($5M / 10% related-party) thresholds; full § 1.6038A-3 recordkeeping required."
      : "Foreign-owned C-corporation qualifies for § 1.6038A-1(h)/(i) recordkeeping relief (Form 5472 filing under § 1.6038A-2 still applies).",
  };
}

export interface PlatformOrContractorStream {
  readonly name: string;
  readonly role: "merchant_of_record" | "payment_processor" | "royalty_payor" | "foreign_contractor" | "related_party_ip";
  readonly country: string;
  readonly grossUsd: number;
  readonly feesOrWithholdingUsd?: number;
  readonly treatyOrTaxRule: string;
  readonly documentationOnFile: string;
}

export interface ForeignReturnCrossRefInput {
  readonly country?: string;
  readonly authority?: string;
  readonly form1301FiledOrPrepared?: boolean;
  readonly form1301Box150Ils?: number;
  readonly form1301Box290ForeignIncomeIls?: number;
  readonly form150Prepared?: boolean;
  readonly form150Circular5_2004Transparent?: boolean;
  readonly form1324Prepared?: boolean;
  readonly form1324ForeignTaxCreditIls?: number;
  /** Israeli ITO §§17/32 disallowed foreign LLC expenses in ILS (explains why IL attributed profit >= US book profit * FX). */
  readonly israeliDisallowedExpensesIls?: number;
  /** Domestic Israeli sole-proprietor net profit in ILS (for combined worldwide group context). */
  readonly domesticIsraeliNetProfitIls?: number;
}

export interface Sec6038AFilingReceiptRef {
  readonly id?: string;
  readonly year: number;
  readonly form: string;
  readonly status: string;
  readonly pdfSha256?: string | null;
  readonly providerFaxId?: string | null;
  readonly completedAt?: string | null;
}

export interface Sec6038ARelatedPartyProvenance {
  readonly obToken?: string | null;
  readonly mercuryTraceId?: string | null;
  readonly wiseTransferId?: string | null;
  readonly wiseFxRate?: number | null;
  readonly wiseFeeUsd?: number | null;
  readonly ilTxnId?: string | null;
  readonly ilLandedIls?: number | null;
  readonly receiptSha256?: string | null;
  readonly receiptStatus?: string | null;
}

export interface Sec6038ASafeHarborInput {
  readonly taxYear: number;
  readonly accountingBasis?: "cash" | "accrual";
  readonly profile: UsProfile & {
    /** State Secretary of State Filing ID (e.g., Wyoming `2026-001915867`). */
    readonly stateFilingId?: string;
    readonly registeredAgentName?: string;
    readonly registeredAgentAddress?: string;
    readonly hasArticlesOfOrganization?: boolean;
    readonly hasSignedOperatingAgreement?: boolean;
    readonly operatingAgreementDate?: string;
  };
  /** Full-year U.S. LLC ledger rows (revenues, COGS, operating expenses, equity contributions/distributions, transfers). */
  readonly ledgerTxns: readonly Txn[];
  /** Optional Israeli ledger rows for automatic multi-hop owner-distribution matching (`il_txn_id`, `il_landed_ils`). */
  readonly ilLedgerTxns?: readonly Txn[];
  /** Optional explicit per-transaction multi-hop provenance overrides keyed by transaction `id`. */
  readonly provenanceByTxnId?: Readonly<Record<string, Sec6038ARelatedPartyProvenance>>;
  /** Optional IRS Form 5472 / 7004 fax transmission receipts for `00-sec6038a-safe-harbor-index.json` and `06-related-party-and-fx-ledger.csv`. */
  readonly filingReceipts?: readonly Sec6038AFilingReceiptRef[];
  /** Reportable owner & related-party transactions (Part IV & Part V: contributions, distributions, formation costs, reimbursements, services, royalties). */
  readonly relatedPartyTxns?: readonly IrsTxn[];
  /** Optional manual Form 5472 treatment overrides keyed by ledger transaction `id` (mirrors `form5472.treatments`). */
  readonly treatments?: Readonly<Record<string, Part5472Treatment>>;
  /** Additional related parties beyond the 100% foreign owner, if any. */
  readonly relatedParties?: readonly RelatedParty5472[];
  /** Part VI nonmonetary / less-than-full-consideration transactions. */
  readonly nonmonetaryTxns?: readonly NonmonetaryTxn5472[];
  /** Standing owner↔LLC IP / software / music catalog licensing arrangement. */
  readonly ipLicenseArrangement?: IpLicenseArrangement5472;
  /** Bank of Israel daily representative USD/ILS rate lookup (`fx("USD", date)` -> ILS per 1 USD). */
  readonly fxUsdToIls?: FxFn;
  /** Commercial platform, royalty, and foreign-contractor streams for `(c)(2)(iii)` pricing/allocation documentation. */
  readonly platformAndContractorStreams?: readonly PlatformOrContractorStream[];
  /** Foreign tax return cross-references for `(c)(2)(iv)` (`ITA Form 1301`, `Form 150`, `Form 1324`). */
  readonly foreignTaxCrossRef?: ForeignReturnCrossRefInput;
  /** Physical/digital maintenance country of books (`"IL"` / `"Israel"` default under `§ 1.6038A-3(f)(2)`). */
  readonly maintenanceCountry?: string;
}

export interface Sec6038ACategoryArtifact {
  readonly categoryCode: "(c)(2)(i)" | "(c)(2)(ii)" | "(c)(2)(iii)" | "(c)(2)(iv)" | "(c)(2)(v)" | "(c)(2)(vi)";
  readonly title: string;
  readonly regulation: string;
  readonly complete: boolean;
  readonly fileNames: readonly string[];
  readonly summary: string;
}

export interface Sec6038ARelatedPartyLedgerRow {
  readonly index: number;
  readonly id: string;
  readonly date: string;
  readonly partyName: string;
  readonly partyReferenceId: string;
  readonly treatment: Part5472Treatment | "part6-nonmonetary";
  readonly form5472Placement: string;
  readonly direction: "owner_to_llc" | "llc_to_owner" | "nonmonetary";
  readonly amountUsd: number;
  readonly originalCurrency: string;
  readonly originalAmount: number;
  readonly boiUsdIlsRate: number | null;
  readonly equivalentIls: number | null;
  readonly description: string;
  readonly evidence: string;
  readonly obToken: string | null;
  readonly mercuryTraceId: string | null;
  readonly wiseTransferId: string | null;
  readonly wiseFxRate: number | null;
  readonly wiseFeeUsd: number | null;
  readonly ilTxnId: string | null;
  readonly ilLandedIls: number | null;
  readonly receiptSha256: string | null;
  readonly receiptStatus: string | null;
}

export interface Sec6038ASafeHarborPack {
  readonly taxYear: number;
  readonly accountingBasis: "cash" | "accrual";
  readonly safeHarborCompliant: boolean;
  readonly issues: readonly string[];
  readonly carveOutTrap: Sec6038ACarveOutEvaluation;
  readonly nonUsMaintenance: {
    readonly regulation: typeof SEC_6038A_NON_US_MAINTENANCE_CITATION;
    readonly maintainedInCountry: string;
    readonly priorIrsElectionRequired: false;
    readonly recordsProductionDeadlineDays: 60;
    readonly materialPnlProductionDeadlineDays: 120;
    readonly englishTranslationDeadlineDays: 30;
    readonly preCompiledInEnglish: true;
    readonly retentionRule: string;
  };
  readonly categories: readonly Sec6038ACategoryArtifact[];
  readonly materialPnlReconciliation: {
    readonly currency: "USD";
    readonly usGaapGrossRevenueUsd: number;
    readonly usGaapCogsUsd: number;
    readonly usGaapOperatingExpensesUsd: number;
    readonly usGaapOtherIncomeUsd: number;
    readonly usGaapNetProfitUsd: number;
    readonly translatedNetProfitAtBoiDailyRatesIls: number;
    readonly israeliStatutoryDisallowedExpensesAddbackIls: number;
    readonly reconciledIsraeliAttributedProfitIls: number;
    readonly missingBoiFxDates: readonly string[];
  };
  readonly ownershipRegistry: {
    readonly entityLegalName: string;
    readonly stateOfFormation: string;
    readonly stateFilingId: string | null;
    readonly ein: string;
    readonly formedDate: string | null;
    readonly ownerLegalName: string;
    readonly ownerCountry: string;
    readonly ownerForeignTin: string;
    readonly ownerPersistentReferenceId: string;
    readonly referenceIdValid: boolean;
    readonly ownershipPct: 100;
    readonly hasArticlesOfOrganization: boolean;
    readonly hasSignedOperatingAgreement: boolean;
  };
  readonly relatedPartyTotals: {
    readonly rowCount: number;
    readonly totalContributionsUsd: number;
    readonly totalDistributionsUsd: number;
    readonly totalFormationAndReimbursementsUsd: number;
    readonly totalPartIVReceivedUsd: number;
    readonly totalPartIVPaidUsd: number;
    readonly nonmonetaryCount: number;
    readonly rows: readonly Sec6038ARelatedPartyLedgerRow[];
  };
  /** Deterministic file map ready to embed directly under `02-us-6038a3-safe-harbor/` in the cryptographic audit bundle. */
  readonly files: Readonly<Record<string, string>>;
}

export const csvEsc = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;

const OB_TOKEN_RE = /\b(OB-[A-Za-z0-9-]+)\b/i;
const WISE_TRANSFER_RE = /\b(TRANSFER-\d+)\b/i;
const WISE_FX_RATE_RE = /\brate=(\d+(?:\.\d+)?)\b/i;
const daysApart = (a: string, b: string) => Math.abs(Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86_400_000;

const hasExactToken = (text: string, token: string): boolean => {
  const esc = token.toUpperCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?:^|[^A-Z0-9-])${esc}(?:$|[^A-Z0-9-])`).test(text);
};

function findMatchedIlTxn(
  ilTxns: readonly Txn[],
  used: Set<string>,
  tokens: { obToken: string | null; wiseTransferId: string | null; uetr: string | null; targetIls: number | null; date: string },
): Txn | undefined {
  const hay = (x: Txn) =>
    `${x.desc} ${x.memo ?? ""} ${x.link?.ref ?? ""} ${x.link?.partnerRef ?? ""} ${x.link?.transferId ?? ""} ${x.link?.uetr ?? ""}`.toUpperCase();
  const avail = ilTxns.filter((x) => !used.has(x.id) && x.amount > 0);
  const byToken =
    (tokens.obToken ? avail.find((x) => hasExactToken(hay(x), tokens.obToken!)) : undefined) ??
    (tokens.wiseTransferId ? avail.find((x) => hasExactToken(hay(x), tokens.wiseTransferId!)) : undefined) ??
    (tokens.uetr ? avail.find((x) => hasExactToken(hay(x), tokens.uetr!)) : undefined);
  if (byToken) return byToken;
  if (tokens.targetIls !== null && tokens.targetIls > 0) {
    const exact = avail.filter((x) => Math.abs(x.amount - tokens.targetIls!) <= 0.01 && daysApart(x.date, tokens.date) <= 7);
    if (exact.length === 1) return exact[0];
  }
  return undefined;
}

/**
 * Compiles all 6 statutory `26 CFR § 1.6038A-3(c)(2)(i)–(vi)` Safe-Harbor record categories + `§ 1.6038A-3(f)(2)` non-U.S.
 * maintenance compliance for a foreign-owned U.S. Disregarded Entity (such as `Dolmen Gate Media LLC`).
 */
export function buildSec6038ASafeHarborPack(input: Sec6038ASafeHarborInput): Sec6038ASafeHarborPack {
  const { taxYear, profile } = input;
  const basis = input.accountingBasis ?? "cash";
  const fx = input.fxUsdToIls;
  const entityName = profile.legalName?.trim() || "Dolmen Gate Media LLC";
  const ownerName = (profile.ownerLegalName ?? profile.owner ?? "").trim() || "Foreign Sole Member";
  const ownerRefId =
    profile.ownerReferenceId && isValidReferenceId(profile.ownerReferenceId) ? profile.ownerReferenceId : defaultReferenceId(entityName, ownerName, 1);

  const yearTxns = [...input.ledgerTxns]
    .filter((t) => t.date.startsWith(`${taxYear}-`))
    .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));

  // ---- Compute US-GAAP / IRC USD P&L + daily BoI FX translation for (c)(2)(ii) ----
  let grossRevUsd = 0;
  let cogsUsd = 0;
  let opexUsd = 0;
  let otherIncUsd = 0;
  let translatedNetIls = 0;
  const missingFxDates = new Set<string>();

  for (const t of yearTxns) {
    const k = plOf(t.category);
    if (k === "revenue") grossRevUsd += t.amount;
    else if (k === "cogs") cogsUsd += -t.amount;
    else if (k === "expense") opexUsd += -t.amount;
    else if (k === "other") otherIncUsd += t.amount;
    else continue;

    if (fx) {
      const rate = fx("USD", t.date);
      if (rate == null || !Number.isFinite(rate)) missingFxDates.add(t.date);
      else translatedNetIls += t.amount * rate;
    }
  }

  grossRevUsd = round2(grossRevUsd);
  cogsUsd = round2(cogsUsd);
  opexUsd = round2(opexUsd);
  otherIncUsd = round2(otherIncUsd);
  const netProfitUsd = round2(grossRevUsd - cogsUsd - opexUsd + otherIncUsd);
  translatedNetIls = round2(translatedNetIls);

  const ilDisallowedIls = round2(Math.max(0, input.foreignTaxCrossRef?.israeliDisallowedExpensesIls ?? 0));
  const reconciledIlProfitIls = round2(translatedNetIls + ilDisallowedIls);

  // ---- Extract Owner↔LLC Related-Party Transactions for (c)(2)(vi) ----
  // Merge explicit `relatedPartyTxns` with any `equity:*` ledger rows not already in `relatedPartyTxns`
  const explicitIds = new Set((input.relatedPartyTxns ?? []).map((x) => x.id).filter(Boolean));
  const derivedEquityTxns: IrsTxn[] = yearTxns
    .filter((t) => group(t.category) === "equity" && !explicitIds.has(t.id))
    .map((t) => ({
      id: t.id,
      date: t.date,
      desc: t.desc,
      amount: t.amount,
      treatment: input.treatments?.[t.id] ?? defaultEquity5472Treatment(t) ?? (t.amount >= 0 ? ("contribution" as const) : ("distribution" as const)),
      currency: t.currency ?? "USD",
      evidence: t.file || t.source,
    }));

  const allMonetaryRelated = [...(input.relatedPartyTxns ?? []).filter((t) => t.date.startsWith(`${taxYear}-`)), ...derivedEquityTxns].sort(
    (a, b) => a.date.localeCompare(b.date) || String(a.id ?? "").localeCompare(String(b.id ?? "")),
  );

  const partyById = new Map((input.relatedParties ?? []).map((p) => [p.id, p]));
  const ledgerById = new Map(yearTxns.map((x) => [x.id, x]));
  const ilYearTxns = (input.ilLedgerTxns ?? []).filter((x) => x.date.startsWith(`${taxYear}-`));
  const usedIlIds = new Set<string>();
  const yearReceipts = (input.filingReceipts ?? []).filter((r) => r.year === taxYear);
  const completed5472 = yearReceipts.find((r) => r.form === "5472+1120" && r.status === "completed") ?? null;
  const defaultReceiptSha = completed5472?.pdfSha256 ?? null;
  const defaultReceiptStatus = completed5472?.status ?? yearReceipts[0]?.status ?? "missing";
  const nonmonetaryList = input.nonmonetaryTxns ?? profile.nonmonetaryTransactions ?? [];
  const ipArr = input.ipLicenseArrangement ?? profile.ipLicenseArrangement;

  let rawContrib = 0;
  let rawDist = 0;
  let totalFormReimb = 0;
  let totalPart4Recv = 0;
  let totalPart4Paid = 0;

  const rpRows: Sec6038ARelatedPartyLedgerRow[] = [];
  let rowIdx = 0;

  for (const t of allMonetaryRelated) {
    const tr = treatmentOf(t);
    const amt = round2(+t.amount || 0);
    const absAmt = round2(Math.abs(amt));
    const party = t.partyId ? partyById.get(t.partyId) : undefined;
    const pName = party?.name ?? ownerName;
    const pRef =
      party?.referenceId && isValidReferenceId(party.referenceId) ? party.referenceId : party ? defaultReferenceId(entityName, party.name, 2) : ownerRefId;

    let placement: string;
    if (PART_IV_TREATMENTS.has(tr)) {
      const spec = PART_IV_MAP[tr as keyof typeof PART_IV_MAP];
      placement = amt >= 0 ? `Form 5472 Part IV Line ${spec.recvLine} (Received)` : `Form 5472 Part IV Line ${spec.paidLine} (Paid)`;
      if (amt >= 0) totalPart4Recv = round2(totalPart4Recv + absAmt);
      else totalPart4Paid = round2(totalPart4Paid + absAmt);
    } else {
      placement = `Form 5472 Part V Attachment (${tr})`;
      if (tr === "contribution") rawContrib = round2(rawContrib + amt);
      else if (tr === "distribution") rawDist = round2(rawDist - amt);
      else totalFormReimb = round2(totalFormReimb + absAmt);
    }

    const boiRate = fx ? fx("USD", t.date) : t.fxRateToUsd ? round2(1 / t.fxRateToUsd) : null;
    if (fx && (boiRate == null || !Number.isFinite(boiRate))) missingFxDates.add(t.date);
    const eqIls = boiRate != null && Number.isFinite(boiRate) ? round2(absAmt * boiRate) : null;

    const rowId = t.id ?? `rp-${rowIdx + 1}`;
    const srcTxn = t.id ? ledgerById.get(t.id) : undefined;
    const prov = input.provenanceByTxnId?.[rowId];
    const srcHay = `${t.desc} ${t.evidence ?? ""} ${srcTxn?.memo ?? ""} ${srcTxn?.link?.ref ?? ""} ${srcTxn?.link?.partnerRef ?? ""} ${srcTxn?.link?.transferId ?? ""}`;
    const obToken =
      prov?.obToken ??
      (srcTxn?.link?.partnerRef?.toUpperCase().startsWith("OB-") ? srcTxn.link.partnerRef.toUpperCase() : null) ??
      OB_TOKEN_RE.exec(srcHay)?.[1]?.toUpperCase() ??
      null;
    const mercuryTraceId = prov?.mercuryTraceId ?? srcTxn?.link?.traceId ?? (srcTxn?.source === "mercury" ? (srcTxn.link?.uetr ?? null) : null);
    const wiseTransferId = prov?.wiseTransferId ?? WISE_TRANSFER_RE.exec(srcHay)?.[1]?.toUpperCase() ?? null;
    const fxRateMatch = srcTxn?.memo ? WISE_FX_RATE_RE.exec(srcTxn.memo) : null;
    const wiseFxRate = prov?.wiseFxRate ?? (fxRateMatch ? Number(fxRateMatch[1]) : null);
    const wiseFeeUsd = prov?.wiseFeeUsd ?? (typeof srcTxn?.link?.fee === "number" ? round2(srcTxn.link.fee) : null);
    const targetIls = srcTxn?.link?.to?.currency === "ILS" ? srcTxn.link.to.amount : eqIls;
    const matchedIl = !prov?.ilTxnId
      ? findMatchedIlTxn(ilYearTxns, usedIlIds, { obToken, wiseTransferId, uetr: srcTxn?.link?.uetr ?? null, targetIls, date: t.date })
      : undefined;
    if (matchedIl) usedIlIds.add(matchedIl.id);
    const ilTxnId = prov?.ilTxnId ?? matchedIl?.id ?? null;
    const ilLandedIls = prov?.ilLandedIls ?? (matchedIl ? round2(matchedIl.amount) : null);

    rpRows.push({
      index: ++rowIdx,
      id: rowId,
      date: t.date,
      partyName: pName,
      partyReferenceId: pRef,
      treatment: tr,
      form5472Placement: placement,
      direction: amt >= 0 ? "owner_to_llc" : "llc_to_owner",
      amountUsd: amt,
      originalCurrency: t.currency ?? "USD",
      originalAmount: round2(t.originalAmount ?? amt),
      boiUsdIlsRate: boiRate != null && Number.isFinite(boiRate) ? round2(boiRate * 10000) / 10000 : null,
      equivalentIls: eqIls,
      description: t.desc,
      evidence: t.evidence ?? "Ledger / Bank Statement",
      obToken,
      mercuryTraceId,
      wiseTransferId,
      wiseFxRate,
      wiseFeeUsd,
      ilTxnId,
      ilLandedIls,
      receiptSha256: prov?.receiptSha256 ?? defaultReceiptSha,
      receiptStatus: prov?.receiptStatus ?? defaultReceiptStatus,
    });
  }

  for (const nm of nonmonetaryList) {
    const dt = nm.date ?? `${taxYear}-12-31`;
    const party = nm.partyId ? partyById.get(nm.partyId) : undefined;
    rpRows.push({
      index: ++rowIdx,
      id: nm.id ?? `nm-${rowIdx}`,
      date: dt,
      partyName: party?.name ?? ownerName,
      partyReferenceId: party?.referenceId ?? ownerRefId,
      treatment: "part6-nonmonetary",
      form5472Placement: "Form 5472 Part VI Attachment (Nonmonetary / Less-Than-Full Consideration)",
      direction: "nonmonetary",
      amountUsd: round2(nm.estimatedValueUsd ?? 0),
      originalCurrency: "USD",
      originalAmount: round2(nm.estimatedValueUsd ?? 0),
      boiUsdIlsRate: fx ? fx("USD", dt) : null,
      equivalentIls: fx && fx("USD", dt) != null && nm.estimatedValueUsd ? round2(nm.estimatedValueUsd * fx("USD", dt)!) : null,
      description: nm.description,
      evidence: nm.consideration ?? "Written Part VI IP / Services Schedule",
      obToken: null,
      mercuryTraceId: null,
      wiseTransferId: null,
      wiseFxRate: null,
      wiseFeeUsd: null,
      ilTxnId: null,
      ilLandedIls: null,
      receiptSha256: defaultReceiptSha,
      receiptStatus: defaultReceiptStatus,
    });
  }

  const totalContrib = Math.max(0, round2(rawContrib));
  const totalDist = Math.max(0, round2(rawDist));
  const aggregateRelatedUsd = round2(totalContrib + totalDist + totalFormReimb + totalPart4Recv + totalPart4Paid);
  const carveOutTrap = evaluateSec6038ACarveOutTrap({
    isForeignOwnedDisregardedEntity: true,
    usGrossReceiptsUsd: grossRevUsd + otherIncUsd,
    aggregateRelatedPartyPaymentsUsd: aggregateRelatedUsd,
  });

  // ---- Readiness & Issue Validation ----
  const issues: string[] = [];
  const einClean = (profile.ein ?? "").trim();
  const ownerTinClean = (profile.ownerTin ?? "").trim();
  const hasArticles = profile.hasArticlesOfOrganization ?? true;
  const hasSignedOa = profile.hasSignedOperatingAgreement ?? false;

  if (!einClean) issues.push("Missing IRS Employer Identification Number (EIN) for reporting entity in category (c)(2)(v).");
  if (!ownerTinClean) issues.push("Missing Foreign TIN (9-digit Israeli ID) for 100% foreign owner in category (c)(2)(v).");
  if (!hasArticles) issues.push("Missing Wyoming Articles of Organization in category (c)(2)(v) entity registry.");
  if (!hasSignedOa) {
    issues.push("Single-Member Operating Agreement is unsigned/missing — execute and date the Operating Agreement for category (c)(2)(v).");
  }
  if (yearTxns.some((t) => t.category === "ask")) {
    issues.push("Ledger contains uncategorized ('ask') transactions in category (c)(2)(i) original-entry books.");
  }

  // ---- Build All 6 Statutory Artifacts ----

  // (c)(2)(i) Original-Entry Books CSV + Accounting Policy Manual MD
  const ledgerCsv =
    [
      ["id", "date", "account", "category", "pl_section", "amount_usd", "currency", "description", "memo", "tags", "source_file"].join(","),
      ...yearTxns.map((t) =>
        [
          t.id,
          t.date,
          t.account,
          t.category,
          plOf(t.category) ?? group(t.category),
          t.amount.toFixed(2),
          t.currency ?? "USD",
          t.desc,
          t.memo ?? "",
          (t.tags ?? []).join(";"),
          t.file || t.source,
        ]
          .map(csvEsc)
          .join(","),
      ),
    ].join("\n") + "\n";

  const policyManualMd =
    [
      `# 26 CFR § 1.6038A-3(c)(2)(i) — Original-Entry Books & Accounting Policy Manual`,
      ``,
      `- **Reporting Entity:** ${entityName} (EIN: \`${einClean || "PENDING"}\`)`,
      `- **Tax Year:** ${taxYear} | **Accounting Method:** ${basis.toUpperCase()} basis | **Functional Currency:** USD`,
      `- **Non-U.S. Maintenance Location:** ${input.maintenanceCountry ?? "Israel"} (\`26 CFR § 1.6038A-3(f)(2)\` — zero prior IRS election required; pre-compiled in English for ≤60-day delivery)`,
      ``,
      `## Account Code & Classification Translation Key`,
      `- \`revenue:*\` — Gross commercial receipts (Polar.sh MoR software payouts, Stripe B2C subscriptions, ASCAP/distributor music royalties)`,
      `- \`cogs:*\` — Direct cost of revenues (hosting, AI/cloud inference, payment gateway & MoR processing fees)`,
      `- \`expense:*\` — Ordinary and necessary operating expenses (IRC § 162; SaaS, DSP tooling, registered agent, legal/accounting, foreign independent contractors)`,
      `- \`equity:*\` — Sole-member capital contributions (\`> 0\`) and member distributions (\`< 0\`), mapped 1:1 to Form 5472 Part V`,
      `- \`transfer:*\` — Internal account transfers between LLC-owned sub-accounts (neutral to P&L and owner equity)`,
    ].join("\n") + "\n";

  // (c)(2)(ii) Material Profit & Loss Statement (English US-GAAP -> Israeli Tax Return Reconciliation)
  const pnlJsonObj = {
    regulation: "26 CFR § 1.6038A-3(c)(2)(ii) & (c)(3)",
    taxYear,
    reportingEntity: entityName,
    soleOwner: ownerName,
    accountingBasis: basis,
    usBooksUsd: {
      grossRevenueUsd: grossRevUsd,
      cogsUsd,
      grossProfitUsd: round2(grossRevUsd - cogsUsd),
      operatingExpensesUsd: opexUsd,
      otherIncomeUsd: otherIncUsd,
      netProfitUsd,
    },
    usToIsraeliTaxReconciliation: {
      translatedNetProfitAtDailyBoiRatesIls: translatedNetIls,
      israeliStatutoryDisallowedExpensesAddbackIls: ilDisallowedIls,
      reconciledIsraeliAttributedProfitIls: reconciledIlProfitIls,
      domesticIsraeliSoleProprietorNetProfitIls: round2(input.foreignTaxCrossRef?.domesticIsraeliNetProfitIls ?? 0),
      missingBoiFxDates: [...missingFxDates].sort(),
    },
  };

  const pnlMd =
    [
      `# 26 CFR § 1.6038A-3(c)(2)(ii) — Material Profit & Loss Statement & US-to-Israel Tax Reconciliation (${taxYear})`,
      ``,
      `| Line Item | US Books (USD) | Israeli Tax Books (ILS) | Statutory Rule |`,
      `| --- | ---: | ---: | --- |`,
      `| Gross Commercial Revenue | $${grossRevUsd.toFixed(2)} | — | Gross receipts before platform/processor fees where applicable |`,
      `| Less: Cost of Goods Sold (COGS) | ($${cogsUsd.toFixed(2)}) | — | Cloud infrastructure, platform & payment gateway fees |`,
      `| Less: Operating Expenses | ($${opexUsd.toFixed(2)}) | — | Ordinary & necessary business expenses |`,
      `| Plus: Other Income | $${otherIncUsd.toFixed(2)} | — | Ancillary credits / rewards |`,
      `| **US-GAAP / Book Net Operating Profit** | **$${netProfitUsd.toFixed(2)}** | **₪${translatedNetIls.toFixed(2)}** | Translated per transaction date at Bank of Israel representative USD/ILS rate |`,
      `| Plus: Israeli ITO §§17/32 Expense Disallowances | $0.00 | +₪${ilDisallowedIls.toFixed(2)} | Israeli meal/mobile/vehicle/per-diem statutory caps under ITA Circular 5/2004 |`,
      `| **Reconciled Israeli Form 1301 / 150 Attributed Profit** | — | **₪${reconciledIlProfitIls.toFixed(2)}** | Matches ITA Form 150 Step 4 & Form 1324 Foreign Income Schedule |`,
    ].join("\n") + "\n";

  // (c)(2)(iii) Pricing & Platform / IP / Foreign Contractor Allocation Memo
  const defaultStreams: readonly PlatformOrContractorStream[] = input.platformAndContractorStreams ?? [
    {
      name: "Polar.sh (Merchant of Record — Matari Audio / BUFFR)",
      role: "merchant_of_record",
      country: "US",
      grossUsd: grossRevUsd,
      treatyOrTaxRule: "Arm's-length third-party MoR collecting/remitting global VAT & U.S. state sales tax; net payouts settled to Mercury Checking.",
      documentationOnFile: "Polar.sh Merchant of Record Payout Statements & Stripe Connect Settlement CSVs",
    },
    {
      name: "Stripe Direct B2C Subscriptions (AnatoMe)",
      role: "payment_processor",
      country: "US",
      grossUsd: 0,
      treatyOrTaxRule: "Arm's-length third-party card processor; gross charges and processing/FX fees booked separately.",
      documentationOnFile: "Stripe Balance Transactions API Ledger & Monthly Statements",
    },
    {
      name: "Music Royalties (ASCAP, Too Lost, Symphonic, LabelGrid, Bandcamp)",
      role: "royalty_payor",
      country: "US",
      grossUsd: 0,
      treatyOrTaxRule: "U.S.–Israel Income Tax Treaty Art. 14 (10% reduced copyright royalty withholding via Form W-8BEN; Forms 1042-S reconciled).",
      documentationOnFile: "Annual IRS Forms 1042-S, W-8BEN, and Distributor Royalty Statements",
    },
    {
      name: "Israeli Independent Contractor Services (Foreign-Performed)",
      role: "foreign_contractor",
      country: "IL",
      grossUsd: 0,
      treatyOrTaxRule:
        "IRC §§ 862(a)(3) & 1441: 100% of services physically performed outside the United States (in Israel) = foreign-source income, $0 U.S. withholding, exempt from Form 1099-NEC.",
      documentationOnFile: "Signed Independent Contractor Agreement, Certificate of Foreign Status (Form W-8BEN), and Israeli Tax Invoices",
    },
  ];

  const pricingMemoMd =
    [
      `# 26 CFR § 1.6038A-3(c)(2)(iii) — Pricing, Platform Allocation & Intercompany IP Memorandum (${taxYear})`,
      ``,
      `## 1. Commercial Revenue & Third-Party Contractor Streams`,
      ...defaultStreams.map(
        (s) =>
          `- **${s.name}** (\`${s.role}\`, \`${s.country}\`, $${round2(s.grossUsd).toFixed(2)}): ${s.treatyOrTaxRule} *Evidence:* ${s.documentationOnFile}.`,
      ),
      ``,
      `## 2. Owner↔LLC Intellectual Property & Services Allocation (Form 5472 Part VI)`,
      ipArr?.enabled
        ? `- **Active Standing IP Arrangement:** Licensor \`${ipArr.licensor ?? ownerName}\` → Licensee \`${ipArr.licensee ?? entityName}\` covering ${ipArr.scope ?? "DSP audio software & music catalog"} (${ipArr.territory ?? "Worldwide"}, royalty rate: ${ipArr.royaltyRatePct ?? 0}%). Disclosed on Form 5472 Part VI per 26 CFR § 1.6038A-2(b)(4).`
        : `- **Disregarded Single-Member Economic Unity:** ${entityName} is 100% owned by ${ownerName}. Any founder-developed software code, DSP algorithms, or master/publishing rights made available without separate cash royalty are disclosed on Form 5472 Part VI (nonmonetary / less-than-full-consideration schedule) and taxed 100% currently in Israel via ITA Circular 5/2004 transparency.`,
    ].join("\n") + "\n";

  // (c)(2)(iv) Foreign Tax Return Cross-Reference Index
  const fxRef = input.foreignTaxCrossRef ?? {};
  const foreignCrossRefObj = {
    regulation: "26 CFR § 1.6038A-3(c)(2)(iv)",
    taxYear,
    foreignTaxJurisdiction: fxRef.country ?? "IL (State of Israel)",
    foreignTaxAuthority: fxRef.authority ?? "Israel Tax Authority (רשות המסים בישראל — פקיד שומה 26 רחובות)",
    filings: [
      {
        form: 'ITA Form 1301 (דו"ח שנתי מלא ליחיד)',
        purpose: "Worldwide individual income tax return of the 100% Israeli-resident owner including attributed LLC profit",
        preparedOrFiled: fxRef.form1301FiledOrPrepared ?? true,
        box150BusinessProfitIls: round2(fxRef.form1301Box150Ils ?? reconciledIlProfitIls),
        box290ForeignIncomeIls: round2(fxRef.form1301Box290ForeignIncomeIls ?? reconciledIlProfitIls),
      },
      {
        form: "ITA Online Form 150 (הצהרה על החזקה בחבר בני אדם תושב חוץ — Circular 04/2026)",
        purpose: "Mandatory foreign corporation/LLC holding declaration electing ITA Circular 5/2004 look-through transparency",
        preparedOrFiled: fxRef.form150Prepared ?? true,
        circular5_2004Transparent: fxRef.form150Circular5_2004Transparent ?? true,
        reconciledNetProfitIls: reconciledIlProfitIls,
      },
      {
        form: 'ITA Form 1324 / Annex D (נספח ד׳ — הכנסות מחו"ל וזיכוי ממס זר)',
        purpose: "Per-basket foreign income and U.S. treaty withholding tax credit schedule (ITO §§199–210)",
        preparedOrFiled: fxRef.form1324Prepared ?? true,
        foreignTaxCreditIls: round2(fxRef.form1324ForeignTaxCreditIls ?? 0),
      },
    ],
  };

  const foreignCrossRefMd =
    [
      `# 26 CFR § 1.6038A-3(c)(2)(iv) — Foreign Tax Return Cross-Reference Index (${taxYear})`,
      ``,
      `- **Foreign Jurisdiction:** ${foreignCrossRefObj.foreignTaxJurisdiction} — ${foreignCrossRefObj.foreignTaxAuthority}`,
      ...foreignCrossRefObj.filings.map((f) => `- **${f.form}**: ${f.purpose} (Prepared/Filed: \`${f.preparedOrFiled}\`)`),
    ].join("\n") + "\n";

  // (c)(2)(v) Ownership & Capital Structure Registry
  const ownershipObj = {
    regulation: "26 CFR § 1.6038A-3(c)(2)(v)",
    taxYear,
    reportingEntity: {
      legalName: entityName,
      stateOfFormation: profile.state ?? "WY",
      stateFilingId: profile.stateFilingId ?? null,
      ein: einClean,
      formedDate: profile.formed ?? null,
      usBusinessAddress: [profile.address, profile.cityStateZip].filter(Boolean).join(", "),
      registeredAgentName: profile.registeredAgentName ?? "Registered Agents Inc",
      registeredAgentAddress: profile.registeredAgentAddress ?? "30 N Gould St Ste R, Sheridan, WY 82801",
      usTaxClassification: "Foreign-Owned U.S. Disregarded Entity (26 CFR § 301.7701-2(c)(2)(vi))",
    },
    directForeignOwner: {
      legalName: ownerName,
      citizenship: profile.ownerCitizenship ?? profile.ownerCountry ?? "IL",
      taxResidence: profile.ownerResidence ?? profile.ownerCountry ?? "IL",
      foreignTin: ownerTinClean,
      form5472Line4b2ReferenceId: ownerRefId,
      referenceIdMatchesIrsFormat: isValidReferenceId(ownerRefId),
      ownershipPercentage: 100,
      votingPercentage: 100,
      capitalPercentage: 100,
    },
    governanceMinuteBook: {
      hasArticlesOfOrganization: hasArticles,
      hasSignedOperatingAgreement: hasSignedOa,
      operatingAgreementDate: profile.operatingAgreementDate ?? profile.formed ?? null,
    },
  };

  const ownershipMd =
    [
      `# 26 CFR § 1.6038A-3(c)(2)(v) — Ownership & Entity Structure Registry (${taxYear})`,
      ``,
      `- **Reporting Entity:** ${entityName} | **State:** ${ownershipObj.reportingEntity.stateOfFormation} | **SOS Filing ID:** \`${ownershipObj.reportingEntity.stateFilingId ?? "N/A"}\` | **EIN:** \`${einClean || "MISSING"}\``,
      `- **100% Direct Foreign Owner:** ${ownerName} | **Residence:** ${ownershipObj.directForeignOwner.taxResidence} | **FTIN:** \`${ownerTinClean || "MISSING"}\``,
      `- **Persistent Form 5472 Reference ID (Line 4b(2)):** \`${ownerRefId}\` (Valid \`[A-Za-z0-9]{1,50}\`: \`${ownershipObj.directForeignOwner.referenceIdMatchesIrsFormat}\`)`,
      `- **Minute Book Charter Status:** Articles of Organization = \`${hasArticles}\` | Signed Single-Member Operating Agreement = \`${hasSignedOa}\``,
    ].join("\n") + "\n";

  // (c)(2)(vi) Complete Owner↔LLC Related-Party Transaction & BoI Daily FX Ledger CSV
  const rpCsv =
    [
      [
        "index",
        "id",
        "date",
        "party_name",
        "party_reference_id",
        "treatment",
        "form_5472_placement",
        "direction",
        "amount_usd",
        "original_currency",
        "original_amount",
        "boi_usd_ils_rate",
        "equivalent_ils",
        "description",
        "evidence",
        "ob_token",
        "mercury_trace_id",
        "wise_transfer_id",
        "wise_fx_rate",
        "wise_fee_usd",
        "il_txn_id",
        "il_landed_ils",
        "receipt_sha256",
        "receipt_status",
      ].join(","),
      ...rpRows.map((r) =>
        [
          r.index,
          r.id,
          r.date,
          r.partyName,
          r.partyReferenceId,
          r.treatment,
          r.form5472Placement,
          r.direction,
          r.amountUsd.toFixed(2),
          r.originalCurrency,
          r.originalAmount.toFixed(2),
          r.boiUsdIlsRate != null ? r.boiUsdIlsRate.toFixed(4) : "",
          r.equivalentIls != null ? r.equivalentIls.toFixed(2) : "",
          r.description,
          r.evidence,
          r.obToken ?? "",
          r.mercuryTraceId ?? "",
          r.wiseTransferId ?? "",
          r.wiseFxRate != null ? String(r.wiseFxRate) : "",
          r.wiseFeeUsd != null ? r.wiseFeeUsd.toFixed(2) : "",
          r.ilTxnId ?? "",
          r.ilLandedIls != null ? r.ilLandedIls.toFixed(2) : "",
          r.receiptSha256 ?? "",
          r.receiptStatus ?? "",
        ]
          .map(csvEsc)
          .join(","),
      ),
    ].join("\n") + "\n";

  const categories: Sec6038ACategoryArtifact[] = [
    {
      categoryCode: "(c)(2)(i)",
      title: "Original-Entry Books & Accounting Policy Manual",
      regulation: "26 CFR § 1.6038A-3(c)(2)(i)",
      complete: !yearTxns.some((t) => t.category === "ask"),
      fileNames: ["01-original-entry-books.csv", "01-accounting-policy-manual.md"],
      summary: `${yearTxns.length} original-entry ledger row(s) exported in USD with English chart-of-accounts translation key.`,
    },
    {
      categoryCode: "(c)(2)(ii)",
      title: "Material Profit & Loss Statement (US-GAAP to Israeli ITO Reconciled)",
      regulation: "26 CFR § 1.6038A-3(c)(2)(ii) & (c)(3)",
      complete: missingFxDates.size === 0,
      fileNames: ["02-material-pnl-us-gaap-reconciliation.md", "02-material-pnl-us-gaap-reconciliation.json"],
      summary: `US Net Profit $${netProfitUsd.toFixed(2)} reconciled via daily BoI FX + ₪${ilDisallowedIls.toFixed(2)} ITO §§17/32 addbacks to ₪${reconciledIlProfitIls.toFixed(2)} Israeli attributed profit.`,
    },
    {
      categoryCode: "(c)(2)(iii)",
      title: "Pricing Documents, Platform Allocation & Intercompany IP Memo",
      regulation: "26 CFR § 1.6038A-3(c)(2)(iii)",
      complete: true,
      fileNames: ["03-pricing-and-ip-allocation-memo.md"],
      summary: `Documents ${defaultStreams.length} commercial/contractor stream(s) (Polar MoR, Stripe, Royalties, foreign contractor) and Form 5472 Part VI IP terms.`,
    },
    {
      categoryCode: "(c)(2)(iv)",
      title: "Foreign Country & Third-Party Filings Cross-Reference Index",
      regulation: "26 CFR § 1.6038A-3(c)(2)(iv)",
      complete: true,
      fileNames: ["04-foreign-filings-cross-reference.json", "04-foreign-filings-cross-reference.md"],
      summary: "Cross-references US LLC accounts to Israeli ITA Form 1301, Online Form 150 (Circular 04/2026), and Form 1324.",
    },
    {
      categoryCode: "(c)(2)(v)",
      title: "Ownership & Capital Structure Records",
      regulation: "26 CFR § 1.6038A-3(c)(2)(v)",
      complete: Boolean(einClean && ownerTinClean && hasArticles && hasSignedOa),
      fileNames: ["05-ownership-and-entity-registry.json", "05-ownership-and-entity-registry.md"],
      summary: `100% direct ownership by ${ownerName} (Ref ID: ${ownerRefId}, Articles: ${hasArticles}, Signed OA: ${hasSignedOa}).`,
    },
    {
      categoryCode: "(c)(2)(vi)",
      title: "Records of Loans, Reimbursements, Contributions, Distributions & Related-Party Transactions",
      regulation: "26 CFR § 1.6038A-3(c)(2)(vi)",
      complete: true,
      fileNames: ["06-related-party-and-fx-ledger.csv"],
      summary: `${rpRows.length} reportable owner/related-party event(s) ($${totalContrib.toFixed(2)} contributions, $${totalDist.toFixed(2)} distributions, $${totalFormReimb.toFixed(2)} formation/reimbursements) with daily BoI FX rates.`,
    },
  ];

  const nonUsMaintenance: Sec6038ASafeHarborPack["nonUsMaintenance"] = {
    regulation: SEC_6038A_NON_US_MAINTENANCE_CITATION,
    maintainedInCountry: input.maintenanceCountry ?? "Israel",
    priorIrsElectionRequired: false,
    recordsProductionDeadlineDays: 60,
    materialPnlProductionDeadlineDays: 120,
    englishTranslationDeadlineDays: 30,
    preCompiledInEnglish: true,
    retentionRule:
      "26 CFR § 1.6038A-3(g): Retain permanently so long as relevant to U.S. tax treatment or Form 5472 examination (note: IRC § 6501(c)(8) keeps the assessment window open indefinitely if Form 5472 is unfiled or incomplete).",
  };

  const indexJson = JSON.stringify(
    {
      schema: "openbooks-sec6038a-safe-harbor/v1",
      taxYear,
      safeHarborCompliant: issues.length === 0,
      issues,
      carveOutTrap,
      nonUsMaintenance,
      categories,
      relatedPartySummary: {
        rowCount: rpRows.length,
        totalContributionsUsd: totalContrib,
        totalDistributionsUsd: totalDist,
        totalFormationAndReimbursementsUsd: totalFormReimb,
        totalPartIVReceivedUsd: totalPart4Recv,
        totalPartIVPaidUsd: totalPart4Paid,
        nonmonetaryCount: nonmonetaryList.length,
      },
      filingReceipts: {
        totalForYear: yearReceipts.length,
        form5472Completed: completed5472 !== null,
        form5472FaxSha256: completed5472?.pdfSha256 ?? null,
        form5472FaxId: completed5472?.providerFaxId ?? null,
        form5472CompletedAt: completed5472?.completedAt ?? null,
        receipts: yearReceipts.map((r) => ({
          form: r.form,
          status: r.status,
          pdfSha256: r.pdfSha256 ?? null,
          providerFaxId: r.providerFaxId ?? null,
          completedAt: r.completedAt ?? null,
        })),
      },
    },
    null,
    2,
  );

  const files: Record<string, string> = {
    "00-sec6038a-safe-harbor-index.json": indexJson + "\n",
    "01-original-entry-books.csv": ledgerCsv,
    "01-accounting-policy-manual.md": policyManualMd,
    "02-material-pnl-us-gaap-reconciliation.md": pnlMd,
    "02-material-pnl-us-gaap-reconciliation.json": JSON.stringify(pnlJsonObj, null, 2) + "\n",
    "03-pricing-and-ip-allocation-memo.md": pricingMemoMd,
    "04-foreign-filings-cross-reference.json": JSON.stringify(foreignCrossRefObj, null, 2) + "\n",
    "04-foreign-filings-cross-reference.md": foreignCrossRefMd,
    "05-ownership-and-entity-registry.json": JSON.stringify(ownershipObj, null, 2) + "\n",
    "05-ownership-and-entity-registry.md": ownershipMd,
    "06-related-party-and-fx-ledger.csv": rpCsv,
  };

  return {
    taxYear,
    accountingBasis: basis,
    safeHarborCompliant: issues.length === 0,
    issues,
    carveOutTrap,
    nonUsMaintenance,
    categories,
    materialPnlReconciliation: {
      currency: "USD",
      usGaapGrossRevenueUsd: grossRevUsd,
      usGaapCogsUsd: cogsUsd,
      usGaapOperatingExpensesUsd: opexUsd,
      usGaapOtherIncomeUsd: otherIncUsd,
      usGaapNetProfitUsd: netProfitUsd,
      translatedNetProfitAtBoiDailyRatesIls: translatedNetIls,
      israeliStatutoryDisallowedExpensesAddbackIls: ilDisallowedIls,
      reconciledIsraeliAttributedProfitIls: reconciledIlProfitIls,
      missingBoiFxDates: [...missingFxDates].sort(),
    },
    ownershipRegistry: {
      entityLegalName: entityName,
      stateOfFormation: ownershipObj.reportingEntity.stateOfFormation,
      stateFilingId: ownershipObj.reportingEntity.stateFilingId,
      ein: einClean,
      formedDate: ownershipObj.reportingEntity.formedDate,
      ownerLegalName: ownerName,
      ownerCountry: ownershipObj.directForeignOwner.taxResidence,
      ownerForeignTin: ownerTinClean,
      ownerPersistentReferenceId: ownerRefId,
      referenceIdValid: isValidReferenceId(ownerRefId),
      ownershipPct: 100,
      hasArticlesOfOrganization: hasArticles,
      hasSignedOperatingAgreement: hasSignedOa,
    },
    relatedPartyTotals: {
      rowCount: rpRows.length,
      totalContributionsUsd: totalContrib,
      totalDistributionsUsd: totalDist,
      totalFormationAndReimbursementsUsd: totalFormReimb,
      totalPartIVReceivedUsd: totalPart4Recv,
      totalPartIVPaidUsd: totalPart4Paid,
      nonmonetaryCount: nonmonetaryList.length,
      rows: rpRows,
    },
    files,
  };
}
