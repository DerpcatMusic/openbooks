// Israeli Form 150 (הצהרה על החזקה בחבר בני אדם תושב חוץ) — ITO §131(a)(5B) & ITA Circular 04/2026.
// Deterministic generator and compliance analyzer covering:
//  1. Foreign entity identification, EIN/TIN, country of incorporation, formation date, and means-of-control %
//  2. ITA Circular 5/2004 look-through transparency election & foreign loss ring-fencing rules
//  3. Management & Control (שליטה וניהול — ITO §1 & ITA Circular 4/2002) corporate tax residency assessment
//  4. Controlled Foreign Corporation (חנ"ז / CFC — ITO §75B): >50% passive income & ≤15% effective foreign tax
//  5. Foreign Professional Corporation (חמ"ז / FPC — ITO §75B1): ≥75% IL control & ≥50% special-profession income
import type { EntityYear, FxFn, Person, ResidenceTreatment } from "@openbooks/core";

export const FORM_150_CIRCULAR = "ITA Circular 04/2026";
export const FORM_150_SOURCE_URL = "https://www.gov.il/he/service/itc-150";
export const CIRCULAR_4_2002_STATUTE = "ITO §1 (definition of resident of Israel — שליטה וניהול), ITA Circular 4/2002";
export const CFC_75B_STATUTE = "ITO §75B (חברה נשלטת זרה — CFC)";
export const FPC_75B1_STATUTE = "ITO §75B1 (חברת משלח יד זרה — FPC)";

/** Special professions enumerated under the Income Tax Order (Foreign Professional Company — משלח יד מיוחד) for ITO §75B1. */
export const SPECIAL_PROFESSIONS = new Set([
  "software",
  "engineering",
  "it",
  "consulting",
  "management",
  "medicine",
  "medical",
  "dentistry",
  "law",
  "legal",
  "accounting",
  "audit",
  "tax",
  "architecture",
  "economics",
  "valuation",
  "appraiser",
  "arts",
  "music",
  "entertainment",
  "media",
  "sports",
  "athletics",
  "fitness",
  "pilates",
  "teaching",
  "lecturing",
  "brokering",
  "insurance-agent",
]);

export type ForeignTaxClassification = "disregarded" | "partnership" | "c-corp" | "s-corp" | "foreign-corp";

export interface Form150HoldingInput extends Partial<
  Pick<EntityYear, "treatment" | "ilTreatment" | "currency" | "revenue" | "expenses" | "foreignTaxPaid" | "foreignTaxDate" | "lines">
> {
  readonly entity: string;
  readonly entityName?: string;
  /** Foreign tax ID / US EIN (e.g. "98-1234567"). */
  readonly ein?: string;
  readonly foreignTaxId?: string;
  /** ISO 3166-1 alpha-2 country code (e.g. "US", "GB", "CY"). */
  readonly country: string;
  /** Entity type key in OpenBooks (e.g. "llc-disregarded", "llc-ccorp", "llc-partnership"). */
  readonly type: string;
  /** Date of incorporation / formation (YYYY-MM-DD). */
  readonly formationDate?: string;
  /** Direct + indirect ownership / profit-rights percentage held by the taxpayer (0–100, default 100). */
  readonly ownershipPct?: number;
  /** Voting rights percentage held by the taxpayer (defaults to ownershipPct). */
  readonly votingRightsPct?: number;
  /** Capital / liquidation rights percentage held by the taxpayer (defaults to ownershipPct). */
  readonly capitalRightsPct?: number;
  /** Aggregate means-of-control (%) held by ALL Israeli residents (defaults to ownershipPct). */
  readonly totalIsraeliResidentOwnershipPct?: number;
  /** Aggregate means-of-control (%) held by Israeli residents + foreign relatives (for §75B >40% test). */
  readonly israeliPlusRelativesOwnershipPct?: number;
  /** Whether the entity's shares are publicly traded on an exchange (exempts CFC/FPC if public float criteria met). */
  readonly isPubliclyTraded?: boolean;
  /** Whether 5 or fewer individuals control >50% ("חברת מעטים" under ITO §76, required for §75B1 FPC). Default true for closely held entities. */
  readonly isCloseCorporation?: boolean;
  /** Explicit ITA Circular 5/2004 look-through election flag (inferred true if ilTreatment === "transparent" on a US LLC). */
  readonly circular5_2004Elected?: boolean;
  /** Foreign tax classification in country of formation. */
  readonly foreignTaxClassification?: ForeignTaxClassification;

  // ---- Management & Control (שליטה וניהול — ITO §1 / Circular 4/2002) inputs ----
  /** Where strategic business, banking, pricing, and contract decisions are made ("il" | "foreign" | "mixed"). */
  readonly strategicDecisionsIn?: "il" | "foreign" | "mixed";
  /** Whether the entity maintains an autonomous physical office and local decision-making directors outside Israel. */
  readonly hasAutonomousForeignManagement?: boolean;
  /** Whether key bank accounts / signatory authority are exercised from Israel. */
  readonly bankControlledFromIsrael?: boolean;

  // ---- CFC (§75B) & FPC (§75B1) inputs (in the entity's native currency) ----
  /** Gross passive income (interest, dividends, royalties, passive rent, capital gains) in native currency. */
  readonly passiveGrossIncome?: number;
  /** Net passive profits before tax in native currency. */
  readonly passiveNetProfit?: number;
  /** Foreign corporate income tax paid specifically on passive profits (defaults to foreignTaxPaid when mostly passive). */
  readonly foreignTaxOnPassiveProfit?: number;
  /** Dividend actually distributed during the tax year (reduces §75B deemed dividend). */
  readonly distributedDividends?: number;
  /** Gross income derived from a "special profession" (משלח יד מיוחד) performed by ≥10% controlling shareholders. */
  readonly specialProfessionGrossIncome?: number;
  /** Net profit derived from the special profession in native currency. */
  readonly specialProfessionNetProfit?: number;
  /** Profession key (e.g. "software", "music", "consulting", "pilates") or custom string. */
  readonly profession?: string;
  /** Explicit flag indicating whether the activity constitutes a §75B1 special profession. */
  readonly isSpecialProfession?: boolean;
}

export interface Form150OwnerInput {
  readonly id?: string;
  readonly name?: string;
  readonly residence?: string;
  readonly person?: Person;
}

export type ManagementControlRisk = "high" | "medium" | "low" | "mitigated_by_transparency";

export interface Form150ManagementControlAssessment {
  readonly statute: string;
  readonly risk: ManagementControlRisk;
  /** True if Israel can assert the foreign entity is itself an Israeli tax resident under ITO §1 ("שליטה וניהול מישראל"). */
  readonly deemedIsraeliCorporateResidentRisk: boolean;
  readonly factors: readonly string[];
  readonly explanation: string;
}

export interface Form150CfcAssessment {
  readonly statute: string;
  readonly isIsraeliControlled: boolean;
  readonly passiveIncomeRatio: number;
  readonly passiveProfitRatio: number;
  readonly majorityPassive: boolean;
  readonly effectiveForeignTaxRate: number;
  readonly lowTaxed: boolean;
  /** True when all cumulative ITO §75B conditions hold (and entity is opaque rather than transparent under Circular 5/2004). */
  readonly isCfc: boolean;
  readonly unpaidPassiveProfitNative: number;
  readonly deemedDividendNative: number;
  readonly deemedDividendIls: number;
  readonly explanation: string;
}

export interface Form150FpcAssessment {
  readonly statute: string;
  readonly isCloseCorporation: boolean;
  readonly israeliControlAtLeast75Pct: boolean;
  readonly hasSpecialProfession: boolean;
  readonly specialProfessionRatio: number;
  readonly majoritySpecialProfession: boolean;
  /** True when all cumulative ITO §75B1 conditions hold on an opaque foreign corporation. */
  readonly isFpc: boolean;
  readonly attributableProfitNative: number;
  readonly attributableProfitIls: number;
  readonly explanation: string;
}

export interface Form150Report {
  readonly form: "150";
  readonly circular: string;
  readonly sourceUrl: string;
  readonly taxYear: number;
  readonly owner: {
    readonly taxpayerId: string;
    readonly name: string;
    readonly residence: string;
  };
  readonly entity: {
    readonly code: string;
    readonly name: string;
    readonly entityIdOrEin: string;
    readonly country: string;
    readonly formationDate: string | null;
    readonly type: string;
    readonly foreignTaxClassification: ForeignTaxClassification;
    readonly isPubliclyTraded: boolean;
    readonly isCloseCorporation: boolean;
  };
  readonly meansOfControl: {
    readonly ownershipPct: number;
    readonly votingRightsPct: number;
    readonly capitalRightsPct: number;
    readonly isControllingShareholder: boolean; // ≥10% under ITO §32(9) / §131(a)(5B)
    readonly totalIsraeliResidentOwnershipPct: number;
  };
  readonly israeliTaxClassification: {
    readonly ilTreatment: ResidenceTreatment;
    readonly circular5_2004Elected: boolean;
    readonly lossCarryforwardRingFenced: boolean;
    readonly notes: readonly string[];
  };
  readonly financials: {
    readonly currency: string;
    readonly grossRevenueNative: number;
    readonly expensesNative: number;
    readonly netProfitNative: number;
    readonly foreignTaxPaidNative: number;
    readonly netProfitIls: number;
    readonly foreignTaxPaidIls: number;
    readonly yearEndFxRate: number | null;
    readonly missingFx: readonly { readonly currency: string; readonly date: string }[];
  };
  readonly managementAndControl: Form150ManagementControlAssessment;
  readonly cfc75B: Form150CfcAssessment;
  readonly fpc75B1: Form150FpcAssessment;
  readonly filingRequired: boolean;
  readonly warnings: readonly string[];
}

const r2 = (n: number) => Math.round(n * 100) / 100;
const clampPct = (n: number | undefined, def: number) => Math.min(100, Math.max(0, n ?? def));

function inferForeignClassification(type: string): ForeignTaxClassification {
  if (type === "llc-disregarded") return "disregarded";
  if (type === "llc-partnership" || type === "partnership") return "partnership";
  if (type === "s-corp") return "s-corp";
  if (type === "llc-ccorp" || type === "c-corp") return "c-corp";
  return "foreign-corp";
}

/**
 * Build a deterministic, fully validated Form 150 (Declaration of Holding in a Foreign Corporation — ITA Circular 04/2026)
 * structured report for a foreign entity held by an Israeli resident.
 */
export function buildForm150(holding: Form150HoldingInput, owner: Form150OwnerInput, year: number, fx: FxFn): Form150Report {
  const residence = (owner.residence ?? owner.person?.residence ?? "il").toLowerCase();
  const country = holding.country.toUpperCase();
  const currency = (holding.currency ?? (country === "US" ? "USD" : "ILS")).toUpperCase();
  const ownershipPct = clampPct(holding.ownershipPct, 100);
  const votingRightsPct = clampPct(holding.votingRightsPct, ownershipPct);
  const capitalRightsPct = clampPct(holding.capitalRightsPct, ownershipPct);
  const maxControlPct = Math.max(ownershipPct, votingRightsPct, capitalRightsPct);
  const isControllingShareholder = maxControlPct >= 10;
  const totalIlPct = clampPct(holding.totalIsraeliResidentOwnershipPct, residence === "il" ? maxControlPct : 0);
  const ilPlusRelativesPct = clampPct(holding.israeliPlusRelativesOwnershipPct, totalIlPct);
  const isPubliclyTraded = Boolean(holding.isPubliclyTraded);
  const isCloseCorporation = holding.isCloseCorporation ?? !isPubliclyTraded;

  const foreignClass = holding.foreignTaxClassification ?? inferForeignClassification(holding.type);
  const rawTreatment: ResidenceTreatment =
    holding.ilTreatment ?? (holding.treatment === "transparent" || holding.treatment === "partnership" ? "transparent" : "company");
  const circular5_2004Elected =
    holding.circular5_2004Elected ?? (rawTreatment === "transparent" && (foreignClass === "disregarded" || foreignClass === "partnership"));

  // Convert financials using transaction-date lines if available, else year-end FX rate (never inventing fallback rates)
  const missingFx: { currency: string; date: string }[] = [];
  const yearEndDate = `${year}-12-31`;
  const yearEndFxRate = currency === "ILS" ? 1 : fx(currency, yearEndDate);

  const grossRevenueNative = r2(holding.revenue ?? 0);
  const expensesNative = r2(holding.expenses ?? 0);
  const netProfitNative = r2(holding.lines?.length ? holding.lines.reduce((s, l) => s + l.amount, 0) : grossRevenueNative - expensesNative);
  const foreignTaxPaidNative = r2(holding.foreignTaxPaid ?? 0);

  let netProfitIls = 0;
  if (holding.lines?.length) {
    for (const l of holding.lines) {
      if (!l.amount) continue;
      const rate = currency === "ILS" ? 1 : fx(currency, l.date);
      if (rate == null || !Number.isFinite(rate)) missingFx.push({ currency, date: l.date });
      else netProfitIls += l.amount * rate;
    }
    netProfitIls = r2(netProfitIls);
  } else if (netProfitNative !== 0) {
    if (yearEndFxRate == null || !Number.isFinite(yearEndFxRate)) missingFx.push({ currency, date: yearEndDate });
    else netProfitIls = r2(netProfitNative * yearEndFxRate);
  }

  let foreignTaxPaidIls = 0;
  if (foreignTaxPaidNative > 0) {
    const taxDate = holding.foreignTaxDate || yearEndDate;
    const taxRate = currency === "ILS" ? 1 : fx(currency, taxDate);
    if (taxRate == null || !Number.isFinite(taxRate)) missingFx.push({ currency, date: taxDate });
    else foreignTaxPaidIls = r2(foreignTaxPaidNative * taxRate);
  }

  const toIlsAtYearEnd = (nativeAmount: number): number => {
    if (!nativeAmount) return 0;
    if (currency === "ILS") return r2(nativeAmount);
    if (yearEndFxRate == null || !Number.isFinite(yearEndFxRate)) return 0;
    return r2(nativeAmount * yearEndFxRate);
  };

  // 1. Classification & Circular 5/2004 notes
  const classNotes: string[] = [];
  if (rawTreatment === "unresolved") {
    classNotes.push(
      "Israeli tax classification is UNRESOLVED: under Israeli domestic law, a foreign LLC is a body of persons (corporation) by default unless the member affirmatively elects transparent look-through under ITA Circular 5/2004.",
    );
  }
  if (circular5_2004Elected) {
    classNotes.push(
      "ITA Circular 5/2004 elected: foreign LLC income and foreign taxes flow through to the Israeli member for ITO §204 FTC purposes; however, net losses of the LLC are ring-fenced and CANNOT offset Israeli domestic income.",
    );
  } else if (rawTreatment === "company") {
    classNotes.push(
      "Opaque foreign corporation treatment: profits are not attributed on a look-through basis unless triggered by Management & Control (ITO §1), CFC (§75B), or FPC (§75B1); actual distributions are taxed as dividends (§125B).",
    );
  }

  // 2. Management & Control (שליטה וניהול — ITO §1 & Circular 4/2002)
  const strategicPlace = holding.strategicDecisionsIn ?? (residence === "il" && !holding.hasAutonomousForeignManagement ? "il" : "foreign");
  const hasForeignMgmt = Boolean(holding.hasAutonomousForeignManagement);
  const bankFromIl = holding.bankControlledFromIsrael ?? (residence === "il" && !hasForeignMgmt);
  const mcFactors: string[] = [];
  if (residence === "il" && maxControlPct >= 50) mcFactors.push(`Controlling owner (${maxControlPct}%) resides in Israel`);
  if (strategicPlace === "il") mcFactors.push("Strategic & day-to-day management decisions are exercised from Israel");
  else if (strategicPlace === "mixed") mcFactors.push("Strategic decisions are split between Israel and abroad");
  if (!hasForeignMgmt) mcFactors.push("No autonomous foreign board/executive office outside Israel");
  if (bankFromIl) mcFactors.push("Corporate bank/payment signatory control exercised from Israel");

  let mcRisk: ManagementControlRisk;
  let deemedIlCorpRisk = false;
  let mcExplanation: string;
  if (residence !== "il" || (hasForeignMgmt && strategicPlace === "foreign" && !bankFromIl)) {
    mcRisk = "low";
    mcExplanation = "Strategic management and autonomous governance are exercised outside Israel; low ITO §1 corporate residency exposure.";
  } else if (circular5_2004Elected && rawTreatment === "transparent") {
    mcRisk = "mitigated_by_transparency";
    mcExplanation =
      "Strategic management is exercised from Israel, creating prima facie ITO §1 presence, but Circular 5/2004 transparency already subjects 100% of current LLC profit to Israeli individual tax in the year earned.";
  } else if (strategicPlace === "il" && !hasForeignMgmt) {
    mcRisk = "high";
    deemedIlCorpRisk = true;
    mcExplanation =
      "HIGH RISK (ITO §1 / Circular 4/2002): An opaque/unresolved foreign entity managed from Israel without autonomous foreign directors is deemed an Israeli-resident company, exposing its worldwide profits to 23% Israeli corporate tax (§126) plus 30% dividend tax (§125B) on distribution.";
  } else {
    mcRisk = "medium";
    deemedIlCorpRisk = true;
    mcExplanation =
      "MEDIUM RISK (ITO §1 / Circular 4/2002): Partial Israeli decision-making or signatory control requires board minutes and substance documentation abroad to defend non-resident corporate status.";
  }

  // 3. ITO §75B — Controlled Foreign Corporation (חנ"ז / CFC)
  const isIsraeliControlledCfc = !isPubliclyTraded && (totalIlPct > 50 || ilPlusRelativesPct > 40) && maxControlPct >= 10;
  const passiveGross = Math.max(0, holding.passiveGrossIncome ?? 0);
  const passiveIncomeRatio = grossRevenueNative > 0 ? r2((passiveGross / grossRevenueNative) * 100) / 100 : 0;
  const totalPositiveProfit = Math.max(0, netProfitNative);
  const passiveProfit = Math.max(0, holding.passiveNetProfit ?? (passiveIncomeRatio > 0 ? totalPositiveProfit * passiveIncomeRatio : 0));
  const passiveProfitRatio = totalPositiveProfit > 0 ? r2((passiveProfit / totalPositiveProfit) * 100) / 100 : 0;
  const majorityPassive = passiveIncomeRatio > 0.5 || passiveProfitRatio > 0.5;
  const taxOnPassive = Math.max(0, holding.foreignTaxOnPassiveProfit ?? (majorityPassive ? foreignTaxPaidNative : 0));
  const effectiveForeignTaxRate = passiveProfit > 0 ? Math.min(1, taxOnPassive / passiveProfit) : 0;
  const lowTaxed = passiveProfit > 0 ? effectiveForeignTaxRate <= 0.15 + 1e-9 : (holding.foreignTaxOnPassiveProfit ?? 0) === 0;
  const opaqueOrUnresolved = rawTreatment !== "transparent";
  const isCfc = opaqueOrUnresolved && isIsraeliControlledCfc && majorityPassive && lowTaxed;
  const unpaidPassiveProfitNative = isCfc ? Math.max(0, r2(passiveProfit - taxOnPassive - Math.max(0, holding.distributedDividends ?? 0))) : 0;
  const deemedDividendNative = isCfc ? r2((unpaidPassiveProfitNative * ownershipPct) / 100) : 0;
  const deemedDividendIls = toIlsAtYearEnd(deemedDividendNative);

  const cfcExplanation = !opaqueOrUnresolved
    ? "Not applicable as CFC because current income is already attributed directly under Circular 5/2004 transparency."
    : isCfc
      ? `TRIGGERED (ITO §75B): Foreign unlisted entity controlled by Israeli residents (${totalIlPct}%), passive share ${(Math.max(passiveIncomeRatio, passiveProfitRatio) * 100).toFixed(1)}% (>50%), effective foreign tax ${(effectiveForeignTaxRate * 100).toFixed(1)}% (≤15%). Unpaid passive profit is taxed as a deemed dividend.`
      : "ITO §75B CFC cumulative thresholds (>50% passive income/profit AND ≤15% foreign tax with >50% Israeli control) are not met.";

  // 4. ITO §75B1 — Foreign Professional Corporation (חמ"ז / FPC)
  const israeliControlAtLeast75Pct = !isPubliclyTraded && isCloseCorporation && totalIlPct >= 75 && isControllingShareholder;
  const profKey = (holding.profession ?? "").trim().toLowerCase();
  const hasSpecialProfession = holding.isSpecialProfession ?? (profKey.length > 0 && SPECIAL_PROFESSIONS.has(profKey));
  const specGross = Math.max(0, holding.specialProfessionGrossIncome ?? (hasSpecialProfession ? grossRevenueNative : 0));
  const specProfit = Math.max(
    0,
    holding.specialProfessionNetProfit ?? (hasSpecialProfession && grossRevenueNative > 0 ? (totalPositiveProfit * specGross) / grossRevenueNative : 0),
  );
  const specialProfessionRatio =
    grossRevenueNative > 0
      ? r2((specGross / grossRevenueNative) * 100) / 100
      : totalPositiveProfit > 0
        ? r2((specProfit / totalPositiveProfit) * 100) / 100
        : 0;
  const majoritySpecialProfession = hasSpecialProfession && specialProfessionRatio >= 0.5;
  const isFpc = opaqueOrUnresolved && israeliControlAtLeast75Pct && majoritySpecialProfession;
  const attributableProfitNative = isFpc ? r2((Math.max(0, specProfit - foreignTaxPaidNative) * ownershipPct) / 100) : 0;
  const attributableProfitIls = toIlsAtYearEnd(attributableProfitNative);

  const fpcExplanation = !opaqueOrUnresolved
    ? "Not applicable as §75B1 FPC because 100% of profit is already taxed personally via Circular 5/2004 look-through."
    : isFpc
      ? `TRIGGERED (ITO §75B1): Close foreign corporation with ${totalIlPct}% Israeli control (≥75%) deriving ${(specialProfessionRatio * 100).toFixed(1)}% (≥50%) from a special profession (${holding.profession || "designated profession"}).`
      : "ITO §75B1 FPC cumulative conditions (close foreign corp, ≥75% Israeli control, ≥50% special-profession income) are not met.";

  // Filing obligation under ITO §131(a)(5B): Israeli resident holding ≥10% in an unlisted foreign corporation (or above statutory value threshold in listed)
  const filingRequired = residence === "il" && (!isPubliclyTraded ? maxControlPct > 0 : maxControlPct >= 10);

  const warnings: string[] = [];
  if (!holding.ein && !holding.foreignTaxId) warnings.push("Missing foreign entity tax ID / EIN (mandatory field on ITA Form 150 per Circular 04/2026).");
  if (!holding.formationDate) warnings.push("Missing foreign entity formation/incorporation date.");
  if (rawTreatment === "unresolved")
    warnings.push("Foreign entity Israeli tax treatment (Circular 5/2004 transparent vs opaque company) must be resolved before filing Form 1301 + Form 150.");
  if (deemedIlCorpRisk)
    warnings.push(
      "Management & Control (שליטה וניהול) exercised from Israel exposes an opaque foreign corporation to Israeli corporate tax residency (ITO §1).",
    );
  if (isCfc) warnings.push(`ITO §75B CFC triggered: deemed dividend of ${deemedDividendNative} ${currency} must be reported on Form 1301 / Appendix D.`);
  if (isFpc) warnings.push(`ITO §75B1 FPC triggered: special-profession profit of ${attributableProfitNative} ${currency} is subject to attribution.`);
  if (circular5_2004Elected && netProfitNative < 0) {
    warnings.push(
      "Circular 5/2004 loss ring-fence: the foreign LLC's net loss cannot offset domestic Israeli income and may only carry forward against future profits of the same entity.",
    );
  }

  return {
    form: "150",
    circular: FORM_150_CIRCULAR,
    sourceUrl: FORM_150_SOURCE_URL,
    taxYear: year,
    owner: {
      taxpayerId: owner.id ?? String(owner.person?.facts?.id ?? ""),
      name: owner.name ?? "",
      residence,
    },
    entity: {
      code: holding.entity,
      name: holding.entityName ?? holding.entity,
      entityIdOrEin: holding.ein ?? holding.foreignTaxId ?? "",
      country,
      formationDate: holding.formationDate ?? null,
      type: holding.type,
      foreignTaxClassification: foreignClass,
      isPubliclyTraded,
      isCloseCorporation,
    },
    meansOfControl: {
      ownershipPct,
      votingRightsPct,
      capitalRightsPct,
      isControllingShareholder,
      totalIsraeliResidentOwnershipPct: totalIlPct,
    },
    israeliTaxClassification: {
      ilTreatment: rawTreatment,
      circular5_2004Elected,
      lossCarryforwardRingFenced: circular5_2004Elected,
      notes: classNotes,
    },
    financials: {
      currency,
      grossRevenueNative,
      expensesNative,
      netProfitNative,
      foreignTaxPaidNative,
      netProfitIls,
      foreignTaxPaidIls,
      yearEndFxRate: yearEndFxRate ?? null,
      missingFx,
    },
    managementAndControl: {
      statute: CIRCULAR_4_2002_STATUTE,
      risk: mcRisk,
      deemedIsraeliCorporateResidentRisk: deemedIlCorpRisk,
      factors: mcFactors,
      explanation: mcExplanation,
    },
    cfc75B: {
      statute: CFC_75B_STATUTE,
      isIsraeliControlled: isIsraeliControlledCfc,
      passiveIncomeRatio,
      passiveProfitRatio,
      majorityPassive,
      effectiveForeignTaxRate: r2(effectiveForeignTaxRate * 10000) / 10000,
      lowTaxed,
      isCfc,
      unpaidPassiveProfitNative,
      deemedDividendNative,
      deemedDividendIls,
      explanation: cfcExplanation,
    },
    fpc75B1: {
      statute: FPC_75B1_STATUTE,
      isCloseCorporation,
      israeliControlAtLeast75Pct,
      hasSpecialProfession,
      specialProfessionRatio,
      majoritySpecialProfession,
      isFpc,
      attributableProfitNative,
      attributableProfitIls,
      explanation: fpcExplanation,
    },
    filingRequired,
    warnings,
  };
}

/** Deterministic JSON serialization of a Form 150 report for export / archival alongside Form 1301. */
export function toForm150Json(report: Form150Report): string {
  return JSON.stringify(report, null, 2);
}
