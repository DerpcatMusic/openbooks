// Capital Declaration (הצהרת הון / ITA Form 1219, Income Tax Ordinance §135(1)) Net-Worth Reconciliation Engine.
// Anchors to a baseline Form 1219 declaration (at historical cost, NEVER market value unrealized appreciation)
// and bridges exact sources & uses of capital to any target date `t_2`, computing `unexplainedDifference` (הפרש הון לא מוסבר)
// and flagging unlinked cross-border transfers, historical-cost violations, or missing living-expense categories.

import { daysBetween } from "./accrual.ts";

const r2 = (n: number) => Math.round(n * 100) / 100 + 0;

export type Form1219AssetCategory =
  | "personal-bank-ils"
  | "foreign-bank-or-llc"
  | "processor-balance"
  | "pension-gemel-hishtalmut"
  | "securities-or-crypto"
  | "equipment-or-ip"
  | "real-estate-or-vehicle"
  | "receivable-or-loan-given"
  | "other-asset";

export interface Form1219AssetLine {
  id: string;
  name: string;
  category: Form1219AssetCategory;
  currency?: string | undefined;
  /** Original foreign-currency cost when acquired in USD/EUR (optional, for audit trail). */
  originalCostForeign?: number | undefined;
  /** Acquisition-date BoI rate when acquired in foreign currency. */
  historicalFxRate?: number | undefined;
  /** Statutory Form 1219 carrying value: historical cost in ILS on acquisition date (`עלות היסטורית`, NOT market value!). */
  historicalCostIls?: number | undefined;
  /** Optional current market value in ILS — explicitly EXCLUDED from Form 1219 net worth; used only to report unrealized appreciation stripped out. */
  marketValueIls?: number | undefined;
  /** Supporting statement / certificate attached? */
  documented?: boolean | undefined;
}

export interface Form1219LiabilityLine {
  id: string;
  name: string;
  /** Principal balance owed in ILS at historical/contractual carrying amount. */
  balanceIls: number;
  documented?: boolean | undefined;
}

export interface Form1219GiftOrExemptReceipt {
  id: string;
  date: string;
  description: string;
  amountIls: number;
  kind: "family-gift" | "inheritance" | "soldier-deposit-or-grant" | "tax-refund" | "miluim-or-nii-exempt" | "other-exempt";
  /** Family gifts on Form 1219 MUST carry bank wire + donor ID proof or ITA rejects them as unexplained income! */
  hasSupportingProof?: boolean | undefined;
}

export interface LivingExpenseBreakdown {
  housingAndUtilitiesIls?: number | undefined;
  foodAndGroceriesIls?: number | undefined;
  transportAndTravelIls?: number | undefined;
  healthcareAndInsuranceIls?: number | undefined;
  clothingAndPersonalIls?: number | undefined;
  educationAndLeisureIls?: number | undefined;
  otherLivingIls?: number | undefined;
}

export interface CrossBorderTransferLeg {
  id: string;
  date: string;
  direction: "outbound-from-foreign" | "inbound-to-il";
  amountIls: number;
  account: string;
  /** Paired transfer ID if reconciled across US LLC / Wise / Israeli bank; null/undefined if unlinked! */
  linkedTransferId?: string | null | undefined;
}

export interface CapitalDeclarationBridgeInput {
  /** Baseline Form 1219 declaration date `t_1` (e.g. "2025-03-21"). */
  baselineDate: string;
  /** Target reconciliation date `t_2` (e.g. "2026-12-31"). */
  targetDate: string;
  /** Net worth declared on baseline Form 1219 at historical cost in ILS (either scalar or asset/liability lines). */
  baselineNetWorthIls?: number | undefined;
  baselineAssets?: readonly Form1219AssetLine[] | undefined;
  baselineLiabilities?: readonly Form1219LiabilityLine[] | undefined;

  // Additions (מקורות הון) over (t_1, t_2]
  /** Cumulative taxable business + salary net income reported on Form 1301 / 106 over `(t_1, t_2]`, in ILS. */
  cumulativeTaxableNetIncomeIls: number;
  /**
   * Statutory cash-vs-deemed adjustment (e.g. when Osek Zair deducted 30% deemed expenses on Form 1301
   * while actual cash business expenses were lower, or non-cash depreciation was deducted on Form 1301).
   * Adding `(deemedExpenses - actualCashExpenses)` reconciles tax return net income to true cash retained!
   */
  nonCashOrDeemedExpenseAddBackIls?: number | undefined;
  /** Tax-exempt receipts, family gifts, soldier grants, and tax refunds (array of items or scalar). */
  taxExemptReceipts?: number | readonly Form1219GiftOrExemptReceipt[] | undefined;
  /** Net realized capital gains and realized FX conversion gains over `(t_1, t_2]`, in ILS. */
  realizedCapitalAndFxGainsIls?: number | undefined;

  // Subtractions (שימושים והסברים) over (t_1, t_2]
  /** Actual cash paid for Income Tax, Bituach Leumi, Health Tax, Capital Gains Tax, and foreign withholding over `(t_1, t_2]`, in ILS. */
  incomeTaxesAndBtlPaidIls: number;
  /** Personal living expenses (`הוצאות מחיה`) over `(t_1, t_2]`, as total number or category breakdown. */
  personalLivingExpenses: number | LivingExpenseBreakdown;
  /** Non-deductible / unrecognized private outflows (disallowed mixed-expense shares, gifts given, fines, state fees not in P&L), in ILS. */
  unrecognizedNonBusinessOutflowsIls?: number | undefined;

  // Target Ending Net Worth at t_2 (historical cost!)
  endingAssets: readonly Form1219AssetLine[];
  endingLiabilities?: readonly Form1219LiabilityLine[] | undefined;

  // Cross-border & living plausibility audit inputs
  crossBorderTransfers?: readonly CrossBorderTransferLeg[] | undefined;
  /** Minimum plausible monthly living expense benchmark in ILS (default 3,200 ILS/mo; set lower e.g. 1,500 if living at parents' home). */
  minMonthlyLivingBenchmarkIls?: number | undefined;
  /** Materiality threshold in ILS above which `|unexplainedDifference|` triggers high-risk ITA audit alert (default 5,000 ILS). */
  auditVarianceToleranceIls?: number | undefined;
}

export type Form1219FlagCode =
  | "UNEXPLAINED_CAPITAL_INCREASE"
  | "UNEXPLAINED_CAPITAL_DEFICIT"
  | "UNLINKED_CROSS_BORDER_TRANSFERS"
  | "MISSING_LIVING_EXPENSES"
  | "IMPLAUSIBLY_LOW_LIVING_EXPENSES"
  | "MISSING_LIVING_EXPENSE_CATEGORIES"
  | "MARKET_VALUE_USED_WITHOUT_HISTORICAL_COST"
  | "UNDOCUMENTED_EXEMPT_GIFT"
  | "UNDOCUMENTED_ENDING_ASSET";

export interface Form1219AuditFlag {
  code: Form1219FlagCode;
  severity: "HIGH" | "MEDIUM" | "LOW";
  amountIls?: number | undefined;
  message: string;
}

export interface CapitalDeclarationBridgeResult {
  baselineDate: string;
  targetDate: string;
  monthsElapsed: number;

  // Bridge figures (all in ILS at historical cost)
  baselineNetWorthIls: number;
  additions: {
    cumulativeTaxableNetIncomeIls: number;
    nonCashOrDeemedExpenseAddBackIls: number;
    taxExemptReceiptsIls: number;
    realizedCapitalAndFxGainsIls: number;
    totalAdditionsIls: number;
  };
  subtractions: {
    incomeTaxesAndBtlPaidIls: number;
    personalLivingExpensesIls: number;
    unrecognizedNonBusinessOutflowsIls: number;
    totalSubtractionsIls: number;
  };
  expectedEndingNetWorthIls: number;

  endingNetWorthBreakdown: {
    personalIlsAccounts: number;
    foreignBankAndLlcEquityAtCostIls: number;
    processorBalancesAtCostIls: number;
    pensionAndStudyFundsAtCostIls: number;
    securitiesAndCryptoAtCostIls: number;
    equipmentAndAssetsAtCostIls: number;
    otherAssetsAtCostIls: number;
    totalAssetsAtCostIls: number;
    totalLiabilitiesIls: number;
    actualEndingNetWorthIls: number;
    /** Unrealized appreciation (`marketValue - historicalCost`) explicitly excluded per Form 1219 rules! */
    excludedUnrealizedAppreciationIls: number;
  };

  /** `ActualEndingNetWorth - ExpectedEndingNetWorth` (`הפרש הון לא מוסבר`).
   *  `> 0` = unexplained capital increase (presumed unreported taxable income);
   *  `< 0` = unexplained capital deficit (suggests understated living expenses or omitted assets). */
  unexplainedDifferenceIls: number;
  unexplainedPctOfExpected: number | null;
  isReconciled: boolean;
  unlinkedCrossBorderTransfers: CrossBorderTransferLeg[];
  missingLivingCategories: string[];
  flags: Form1219AuditFlag[];
}

function resolveAssetCostIls(a: Form1219AssetLine): { costIls: number; usedMarketFallback: boolean; unrealizedExcluded: number } {
  if (a.historicalCostIls !== undefined && Number.isFinite(a.historicalCostIls)) {
    const unrealized = a.marketValueIls !== undefined && Number.isFinite(a.marketValueIls) ? a.marketValueIls - a.historicalCostIls : 0;
    return { costIls: a.historicalCostIls, usedMarketFallback: false, unrealizedExcluded: unrealized };
  }
  if (
    a.originalCostForeign !== undefined &&
    a.historicalFxRate !== undefined &&
    Number.isFinite(a.originalCostForeign) &&
    Number.isFinite(a.historicalFxRate)
  ) {
    const costIls = a.originalCostForeign * a.historicalFxRate;
    const unrealized = a.marketValueIls !== undefined && Number.isFinite(a.marketValueIls) ? a.marketValueIls - costIls : 0;
    return { costIls, usedMarketFallback: false, unrealizedExcluded: unrealized };
  }
  // Fallback only when caller omitted historicalCostIls — immediately flagged as a Form 1219 compliance defect!
  return { costIls: a.marketValueIls ?? 0, usedMarketFallback: a.marketValueIls !== undefined, unrealizedExcluded: 0 };
}

/**
 * Computes the statutory Israeli Form 1219 (`הצהרת הון`) Net-Worth Reconciliation Bridge from `baselineDate` to `targetDate`,
 * enforcing historical-cost valuation, calculating `unexplainedDifference` (`הפרש הון לא מוסבר`), and flagging audit triggers.
 */
export function buildCapitalDeclarationBridge(input: CapitalDeclarationBridgeInput): CapitalDeclarationBridgeResult {
  const days = Math.max(0, daysBetween(input.baselineDate, input.targetDate));
  const monthsElapsed = r2(days / 30.4375);

  // 1. Baseline Net Worth (at historical cost)
  let baselineNetWorthIls = input.baselineNetWorthIls ?? 0;
  if (input.baselineNetWorthIls === undefined && (input.baselineAssets || input.baselineLiabilities)) {
    const bAssets = (input.baselineAssets ?? []).reduce((s, a) => s + resolveAssetCostIls(a).costIls, 0);
    const bLiabs = (input.baselineLiabilities ?? []).reduce((s, l) => s + l.balanceIls, 0);
    baselineNetWorthIls = bAssets - bLiabs;
  }

  // 2. Additions (מקורות הון)
  const taxableIncome = input.cumulativeTaxableNetIncomeIls;
  const deemedAddBack = input.nonCashOrDeemedExpenseAddBackIls ?? 0;
  const realizedGains = input.realizedCapitalAndFxGainsIls ?? 0;

  let exemptTotal = 0;
  const undocumentedGifts: Form1219GiftOrExemptReceipt[] = [];
  if (typeof input.taxExemptReceipts === "number") {
    exemptTotal = input.taxExemptReceipts;
  } else if (Array.isArray(input.taxExemptReceipts)) {
    for (const item of input.taxExemptReceipts) {
      exemptTotal += item.amountIls;
      if ((item.kind === "family-gift" || item.kind === "inheritance") && item.hasSupportingProof === false) {
        undocumentedGifts.push(item);
      }
    }
  }

  const totalAdditions = taxableIncome + deemedAddBack + exemptTotal + realizedGains;

  // 3. Subtractions (שימושים והסברים)
  const taxesPaid = Math.max(0, input.incomeTaxesAndBtlPaidIls);
  const nonBizOut = Math.max(0, input.unrecognizedNonBusinessOutflowsIls ?? 0);

  let livingTotal = 0;
  const missingLivingCategories: string[] = [];
  if (typeof input.personalLivingExpenses === "number") {
    livingTotal = Math.max(0, input.personalLivingExpenses);
  } else {
    const lv = input.personalLivingExpenses;
    const coreChecks: [string, number | undefined][] = [
      ["foodAndGroceriesIls", lv.foodAndGroceriesIls],
      ["housingAndUtilitiesIls", lv.housingAndUtilitiesIls],
      ["transportAndTravelIls", lv.transportAndTravelIls],
      ["clothingAndPersonalIls", lv.clothingAndPersonalIls],
    ];
    for (const [key, val] of coreChecks) {
      if (!val || val <= 0) missingLivingCategories.push(key);
    }
    livingTotal =
      Math.max(0, lv.housingAndUtilitiesIls ?? 0) +
      Math.max(0, lv.foodAndGroceriesIls ?? 0) +
      Math.max(0, lv.transportAndTravelIls ?? 0) +
      Math.max(0, lv.healthcareAndInsuranceIls ?? 0) +
      Math.max(0, lv.clothingAndPersonalIls ?? 0) +
      Math.max(0, lv.educationAndLeisureIls ?? 0) +
      Math.max(0, lv.otherLivingIls ?? 0);
  }

  const totalSubtractions = taxesPaid + livingTotal + nonBizOut;
  const expectedEndingNetWorth = baselineNetWorthIls + totalAdditions - totalSubtractions;

  // 4. Ending Net Worth at Historical Cost (NOT market value!)
  let personalIls = 0;
  let foreignAndLlc = 0;
  let processors = 0;
  let pensions = 0;
  let securitiesCrypto = 0;
  let equipmentAssets = 0;
  let otherAssets = 0;
  let excludedUnrealized = 0;

  const marketFallbackAssets: Form1219AssetLine[] = [];
  const undocumentedAssets: Form1219AssetLine[] = [];

  for (const a of input.endingAssets) {
    const { costIls, usedMarketFallback, unrealizedExcluded } = resolveAssetCostIls(a);
    excludedUnrealized += unrealizedExcluded;
    if (usedMarketFallback) marketFallbackAssets.push(a);
    if (a.documented === false) undocumentedAssets.push(a);

    switch (a.category) {
      case "personal-bank-ils":
        personalIls += costIls;
        break;
      case "foreign-bank-or-llc":
        foreignAndLlc += costIls;
        break;
      case "processor-balance":
        processors += costIls;
        break;
      case "pension-gemel-hishtalmut":
        pensions += costIls;
        break;
      case "securities-or-crypto":
        securitiesCrypto += costIls;
        break;
      case "equipment-or-ip":
      case "real-estate-or-vehicle":
        equipmentAssets += costIls;
        break;
      case "receivable-or-loan-given":
      case "other-asset":
        otherAssets += costIls;
        break;
    }
  }

  const totalAssetsAtCost = personalIls + foreignAndLlc + processors + pensions + securitiesCrypto + equipmentAssets + otherAssets;
  const totalLiabilities = (input.endingLiabilities ?? []).reduce((s, l) => s + l.balanceIls, 0);
  const actualEndingNetWorth = totalAssetsAtCost - totalLiabilities;

  const unexplainedDifference = r2(actualEndingNetWorth - expectedEndingNetWorth);
  const tolerance = input.auditVarianceToleranceIls ?? 5000;
  const isReconciled = Math.abs(unexplainedDifference) <= tolerance;

  // 5. Audit-Trigger Flags
  const flags: Form1219AuditFlag[] = [];

  if (unexplainedDifference > tolerance) {
    flags.push({
      code: "UNEXPLAINED_CAPITAL_INCREASE",
      severity: "HIGH",
      amountIls: unexplainedDifference,
      message: `Unexplained capital increase (גידול הון בלתי מוסבר) of ${unexplainedDifference.toFixed(2)} ILS: actual historical-cost net worth exceeds explained sources. #1 ITA audit assessment trigger — check for omitted exempt receipts, Osek Zair 30% deemed-expense cash retention, or unrecorded FX gains.`,
    });
  } else if (unexplainedDifference < -tolerance) {
    flags.push({
      code: "UNEXPLAINED_CAPITAL_DEFICIT",
      severity: "HIGH",
      amountIls: Math.abs(unexplainedDifference),
      message: `Unexplained capital deficit of ${Math.abs(unexplainedDifference).toFixed(2)} ILS: explained capital exceeds ending assets. Check for omitted ending accounts, unlinked USD processor balances, or overstated outflows.`,
    });
  }

  const unlinkedCrossBorderTransfers = (input.crossBorderTransfers ?? []).filter((t) => !t.linkedTransferId);
  if (unlinkedCrossBorderTransfers.length > 0) {
    const totalUnlinked = r2(unlinkedCrossBorderTransfers.reduce((s, t) => s + Math.abs(t.amountIls), 0));
    flags.push({
      code: "UNLINKED_CROSS_BORDER_TRANSFERS",
      severity: "HIGH",
      amountIls: totalUnlinked,
      message: `${unlinkedCrossBorderTransfers.length} cross-border transfer leg(s) totaling ${totalUnlinked.toFixed(2)} ILS have no matched counterpart between US LLC / foreign accounts and Israeli personal accounts.`,
    });
  }

  const minBenchmarkMonthly = input.minMonthlyLivingBenchmarkIls ?? 3200;
  const minExpectedLiving = monthsElapsed * minBenchmarkMonthly;
  if (monthsElapsed >= 1 && livingTotal <= 0) {
    flags.push({
      code: "MISSING_LIVING_EXPENSES",
      severity: "HIGH",
      message: `Personal living expenses (הוצאות מחיה) are 0 ILS over ${monthsElapsed.toFixed(1)} months — ITA living-expense tables (טבלאות מחיה) will impute living expenses and create an unexplained capital assessment.`,
    });
  } else if (monthsElapsed >= 1 && livingTotal < minExpectedLiving) {
    flags.push({
      code: "IMPLAUSIBLY_LOW_LIVING_EXPENSES",
      severity: "MEDIUM",
      amountIls: r2(minExpectedLiving - livingTotal),
      message: `Personal living expenses (${livingTotal.toFixed(2)} ILS over ${monthsElapsed.toFixed(1)} months = ${(livingTotal / monthsElapsed).toFixed(0)} ILS/mo) are below the ${minBenchmarkMonthly} ILS/mo plausibility benchmark.`,
    });
  }

  if (missingLivingCategories.length > 0) {
    flags.push({
      code: "MISSING_LIVING_EXPENSE_CATEGORIES",
      severity: "MEDIUM",
      message: `Living-expense schedule is missing core household categories: ${missingLivingCategories.join(", ")}.`,
    });
  }

  if (marketFallbackAssets.length > 0) {
    flags.push({
      code: "MARKET_VALUE_USED_WITHOUT_HISTORICAL_COST",
      severity: "HIGH",
      message: `${marketFallbackAssets.length} asset(s) (${marketFallbackAssets.map((a) => a.name).join(", ")}) supplied marketValueIls without historicalCostIls. Form 1219 requires strict historical acquisition cost!`,
    });
  }

  if (undocumentedGifts.length > 0) {
    const giftSum = r2(undocumentedGifts.reduce((s, g) => s + g.amountIls, 0));
    flags.push({
      code: "UNDOCUMENTED_EXEMPT_GIFT",
      severity: "HIGH",
      amountIls: giftSum,
      message: `${undocumentedGifts.length} family gift / inheritance receipt(s) totaling ${giftSum.toFixed(2)} ILS lack bank-wire / donor proof required under ITA Form 1219 audit standards.`,
    });
  }

  if (undocumentedAssets.length > 0) {
    flags.push({
      code: "UNDOCUMENTED_ENDING_ASSET",
      severity: "MEDIUM",
      message: `${undocumentedAssets.length} ending asset(s) (${undocumentedAssets.map((a) => a.name).join(", ")}) are missing year-end / target-date bank or custodian balance certificates (אישורי יתרה).`,
    });
  }

  return {
    baselineDate: input.baselineDate,
    targetDate: input.targetDate,
    monthsElapsed,
    baselineNetWorthIls: r2(baselineNetWorthIls),
    additions: {
      cumulativeTaxableNetIncomeIls: r2(taxableIncome),
      nonCashOrDeemedExpenseAddBackIls: r2(deemedAddBack),
      taxExemptReceiptsIls: r2(exemptTotal),
      realizedCapitalAndFxGainsIls: r2(realizedGains),
      totalAdditionsIls: r2(totalAdditions),
    },
    subtractions: {
      incomeTaxesAndBtlPaidIls: r2(taxesPaid),
      personalLivingExpensesIls: r2(livingTotal),
      unrecognizedNonBusinessOutflowsIls: r2(nonBizOut),
      totalSubtractionsIls: r2(totalSubtractions),
    },
    expectedEndingNetWorthIls: r2(expectedEndingNetWorth),
    endingNetWorthBreakdown: {
      personalIlsAccounts: r2(personalIls),
      foreignBankAndLlcEquityAtCostIls: r2(foreignAndLlc),
      processorBalancesAtCostIls: r2(processors),
      pensionAndStudyFundsAtCostIls: r2(pensions),
      securitiesAndCryptoAtCostIls: r2(securitiesCrypto),
      equipmentAndAssetsAtCostIls: r2(equipmentAssets),
      otherAssetsAtCostIls: r2(otherAssets),
      totalAssetsAtCostIls: r2(totalAssetsAtCost),
      totalLiabilitiesIls: r2(totalLiabilities),
      actualEndingNetWorthIls: r2(actualEndingNetWorth),
      excludedUnrealizedAppreciationIls: r2(excludedUnrealized),
    },
    unexplainedDifferenceIls: unexplainedDifference,
    unexplainedPctOfExpected:
      Math.abs(expectedEndingNetWorth) > 0.01 ? r2((Math.abs(unexplainedDifference) / Math.abs(expectedEndingNetWorth)) * 10000) / 10000 : null,
    isReconciled,
    unlinkedCrossBorderTransfers,
    missingLivingCategories,
    flags,
  };
}
