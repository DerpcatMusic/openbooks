// OpenBooks "Money Sauce" Engine — Proactive, Mathematically Exact 2026 Cross-Border Tax-Alpha,
// Treasury, Payment-Rail Arbitrage, Lifestyle-to-Business Deduction & Wealth Wrapper Detector.
//
// Inspects merged Israeli + US LLC books and emits exact, statutory-cited plays answering:
//   1. "You haven't done X yet — do Y right now to gain/save +₪Z (or +$Z)"
//   2. "Shift personal/business workflow X into statutory rule Y to pay less tax/fees and use more pre-tax / tax-free money in your life."
//
// Pure & deterministic: zero I/O, zero fabricated estimates, bilingual (`en` + `he`), verified primary source URLs.

import { evaluateIdleUsdToIbkrTbills, evaluatePolarEarlyMemberGuardrail, ibkrSpotCorridorArbitrage } from "./leverage.ts";

export interface BilingualText {
  readonly en: string;
  readonly he: string;
}

export interface StatutorySourceLink {
  readonly label: string;
  readonly statute: string;
  readonly url: string;
}

export type MoneySaucePillar = "us_treasury_rails" | "il_lifestyle_deductions" | "soldier_wrappers_grants";

export type MoneySauceKind = "unclaimed_gain" | "workflow_shift" | "guardrail_alert";

export type MoneySaucePriority = "P0" | "P1" | "P2";

export type MoneySaucePlayId =
  | "us-tbills-ibkr-871h"
  | "stripe-ils-b2c-decouple"
  | "polar-early-member-guardrail"
  | "usd-ils-ibkr-corridor-mercury-io"
  | "music-royalty-862a4-split-w8ben"
  | "il-shadow-section17-vs-zair"
  | "il-home-studio-proportional"
  | "il-hardware-depr-murshe-export-vat"
  | "il-mobile-230-saturation"
  | "il-overseas-perdiem-hotel-waiver"
  | "il-mobility-ebike-l3-car"
  | "il-soldier-kh-forever-0cgt-vs-pension"
  | "il-december-cash-flip-1324-ftc"
  | "il-tnufa-grant-preferred-tech-ltd-vs-174";

/** +25% High-Cost Country Schedule under Israeli Income Tax Regulations (Deduction of Certain Expenses) Reg. 2(2). */
export const IL_TRAVEL_HIGH_COST_COUNTRIES: ReadonlySet<string> = new Set([
  "UK",
  "GB",
  "NL",
  "DE",
  "FR",
  "CH",
  "AT",
  "JP",
  "AU",
  "DK",
  "HK",
  "TW",
  "GR",
  "CA",
  "ES",
  "OM",
  "FI",
  "KR",
  "SE",
  "NO",
  "BE",
  "IE",
  "IT",
  "LU",
  "SG",
]);

/** Verified 2026 Israeli statutory tax, Bituach Leumi, VAT, and wrapper constants (aligned 1:1 with packages/countries/il/tables/2026.json). */
export interface IlStatutory2026Rates {
  readonly brackets: readonly (readonly [number | null, number])[];
  readonly pointValueIls: number;
  readonly zairCeilingIls: number;
  readonly vatRate: number;
  readonly blDeductPct: number;
  readonly blRateReduced: number;
  readonly blRateFull: number;
  readonly healthRateReduced: number;
  readonly healthRateFull: number;
  readonly blMinMonthlyIls: number;
  readonly blReducedMonthlyIls: number;
  readonly blMaxMonthlyIls: number;
  readonly avgWageMonthlyIls: number;
  readonly mezakaMonthlyIls: number;
  readonly pensionRate1: number;
  readonly pensionRate2: number;
  readonly pensionDeductPct: number;
  readonly pensionCreditPct: number;
  readonly pensionCreditRate: number;
  readonly khDeductPct: number;
  readonly khIncomeCapIls: number;
  readonly khCgtExemptCeilingIls: number;
  readonly gemelLeHashkaaCeilingIls: number;
  readonly mobileNonDeductibleCapIls: number;
  readonly standardTravelHotelCapUsd: number;
  readonly standardTravelPerDiemWithHotelUsd: number;
  readonly standardTravelPerDiemNoHotelUsd: number;
  readonly boostedTravelHotelCapUsd: number;
  readonly boostedTravelPerDiemWithHotelUsd: number;
  readonly boostedTravelPerDiemNoHotelUsd: number;
  readonly preferredTechCorpRateCenter: number;
  readonly preferredTechCorpRatePeriphery: number;
  readonly preferredTechDivRate: number;
  readonly ltdAnnualOverheadIls: number;
  readonly osekAnnualOverheadIls: number;
}

export const DEFAULT_IL_2026_RATES: IlStatutory2026Rates = {
  brackets: [
    [84_120, 0.1],
    [120_720, 0.14],
    [228_000, 0.2],
    [301_200, 0.31],
    [560_280, 0.35],
    [721_560, 0.47],
    [null, 0.5],
  ],
  pointValueIls: 2_904,
  zairCeilingIls: 122_833,
  vatRate: 0.18,
  blDeductPct: 0.52,
  blRateReduced: 0.0447,
  blRateFull: 0.1283,
  healthRateReduced: 0.0323,
  healthRateFull: 0.0517,
  blMinMonthlyIls: 3_442,
  blReducedMonthlyIls: 7_703,
  blMaxMonthlyIls: 51_910,
  avgWageMonthlyIls: 13_769,
  mezakaMonthlyIls: 9_700,
  pensionRate1: 0.0445,
  pensionRate2: 0.1255,
  pensionDeductPct: 0.11,
  pensionCreditPct: 0.055,
  pensionCreditRate: 0.35,
  khDeductPct: 0.045,
  khIncomeCapIls: 293_397,
  khCgtExemptCeilingIls: 20_566,
  gemelLeHashkaaCeilingIls: 83_641,
  mobileNonDeductibleCapIls: 1_380,
  standardTravelHotelCapUsd: 365,
  standardTravelPerDiemWithHotelUsd: 102,
  standardTravelPerDiemNoHotelUsd: 171,
  boostedTravelHotelCapUsd: 456,
  boostedTravelPerDiemWithHotelUsd: 128,
  boostedTravelPerDiemNoHotelUsd: 214,
  preferredTechCorpRateCenter: 0.12,
  preferredTechCorpRatePeriphery: 0.075,
  preferredTechDivRate: 0.2,
  ltdAnnualOverheadIls: 42_700,
  osekAnnualOverheadIls: 6_500,
};

export interface PlannedConferenceTripInput {
  readonly name: string;
  /** ISO-3166 alpha-2 country code (e.g., "US" for NAMM, "UK"/"GB" for ADC, "NL" for ADE, "DE" for Superbooth). */
  readonly countryCode: string;
  readonly businessDays: number;
  readonly nights: number;
  readonly hotelPerNightUsd: number;
  readonly flightsAndPassUsd?: number;
}

export interface MoneySauceInput {
  readonly asOfDate?: string;
  readonly taxYear?: number;
  /** Bank of Israel representative rate (₪ per $1 USD). Required for exact USD↔ILS conversion. */
  readonly fxIlsPerUsd: number;
  readonly rates?: Partial<IlStatutory2026Rates>;

  /** Taxpayer & Israeli registration profile */
  readonly profile?: {
    readonly ilIncomeTaxTrack?: "osek-zair" | "actual";
    readonly ilVatStatus?: "osek-patur" | "osek-murshe" | "ltd";
    readonly baseResidentPoints?: number;
    /** IDF discharge month ("YYYY-MM" or "YYYY-MM-DD"), e.g., "2025-02" -> 36-month §39A window Mar 2025..Feb 2028. */
    readonly idfDischargeDate?: string;
    readonly idfServiceMonths?: number;
    readonly isFemale?: boolean;
    readonly extraCreditPoints?: number;
    readonly ownsForeignDisregardedLlc?: boolean;
    readonly isDevelopmentAreaA?: boolean;
  };

  /** Core annual / YTD ledger revenue & expenses */
  readonly books: {
    readonly domesticTurnoverIls: number;
    /** Share of domestic/total revenue that is 0%-VAT export under VAT Law §30(a)(5) (0..1). */
    readonly exportShareOfRevenue?: number;
    /** Attributed foreign LLC net profit in ILS (e.g., Dolmen Gate Media LLC). */
    readonly attributedForeignProfitIls?: number;
    /** Already-booked deductible §17 domestic expenses in ILS. */
    readonly bookedSection17ExpensesIls: number;
    /** Unclaimed / untagged / shadow eligible §17 business expenses in ILS. */
    readonly unclaimedShadowSection17ExpensesIls?: number;
    readonly pensionDepositedIls?: number;
    readonly kerenHishtalmutDepositedIls?: number;
    readonly kupatGemelLeHashkaaDepositedIls?: number;
    readonly availableLiquidSavingsForWrappersIls?: number;
  };

  /** Play 1: US LLC Treasury & Idle Mercury USD */
  readonly usTreasury?: {
    readonly mercuryUsdBalance: number;
    readonly monthlyUsdOutflow: number;
    readonly bufferMonths?: number;
    readonly currentCheckingApy?: number;
    readonly targetTbillApy?: number;
    readonly isDisregardedSingleMemberLlc?: boolean;
    readonly compoundingYears?: number;
  };

  /** Play 2: Israeli ILS B2C Checkout on US Stripe (e.g., AnatoMe ₪49/mo) */
  readonly stripeIlsCheckout?: {
    readonly annualGrossIls: number;
    readonly avgTicketIls?: number;
    readonly annualTxns?: number;
    readonly isRecurringSubscription?: boolean;
    readonly repatriationSpreadPct?: number;
    readonly targetDomesticClearingRate?: number;
    readonly targetDomesticMonthlyFeeIls?: number;
    readonly billedViaForeignLlc?: boolean;
  };

  /** Play 3: Polar Merchant-of-Record Early Member Grandfathering */
  readonly polar?: {
    readonly isPreMay27_2026EarlyMember: boolean;
    readonly monthlyVolumeUsd: number;
    readonly monthlyTxns: number;
    readonly subscriptionShare?: number;
    readonly payoutsPerMonth?: number;
    readonly consideringUpgradeToPaidTier?: boolean;
  };

  /** Play 4: USD→ILS Repatriation Corridor & Mercury Card Spend */
  readonly fxAndCards?: {
    readonly annualRepatriatedUsd: number;
    readonly transfersPerYear?: number;
    readonly actualRepatriationFeesUsd: number;
    /** Annual USD business spend (AI APIs, cloud, ads, US travel, gear) NOT yet earning 1.5% Mercury IO cashback. */
    readonly annualUsdSpendWithoutIoCashbackUsd?: number;
    /** Non-USD / ILS card swipes on Mercury card suffering the 3.0% currency exchange fee! */
    readonly nonUsdMercuryCardSwipesUsd?: number;
  };

  /** Play 5: Music Royalties Foreign-Stream Source Split & W-8BEN */
  readonly musicRoyalties?: {
    readonly annualGrossGlobalRoyaltiesUsd: number;
    /** Share of streams originating from US listeners (typically 0.35–0.45). Default 0.40. */
    readonly usListenerShare?: number;
    readonly actualUsTaxWithheldUsd: number;
    /** Prior-period / YTD over-withheld US tax recoverable via 26 CFR §1.1461-2 set-off (before Mar 15) or Form 1040-NR. */
    readonly recoverablePriorOverWithheldUsd?: number;
    readonly w8benLine5HasIsraeliIdError?: boolean;
  };

  /** Play 7: Home DSP & Recording Studio Proportional Utility Claim */
  readonly homeStudio?: {
    readonly studioRooms: number;
    readonly totalRooms: number;
    /** Annual 0%-VAT municipal/building/insurance costs: Arnona + Vaad Bait + Home Contents Insurance (₪). */
    readonly annualZeroVatHouseholdIls: number;
    /** Annual 18%-VAT-bearing household costs: Electricity + Water + Fiber Internet + VAT-invoiced Studio Cleaning (gross ₪ incl. VAT). */
    readonly annualVatBearingHouseholdGrossIls: number;
    /** Annual in-studio collaborator coffee/tea/fruit/cookies (gross ₪; 80% deductible under Reg. 2(1) vs 0% in cafés). */
    readonly annualInStudioRefreshmentsIls?: number;
    readonly alreadyClaimedInBooks?: boolean;
    /** Trap detector: residential rent user is considering deducting (triggers 35% §164 landlord withholding!). */
    readonly attemptedResidentialRentDeductionIls?: number;
    /** Trap detector: structural building depreciation on owned home (destroys §49B(2) Mas Shevach exemption!). */
    readonly attemptedOwnedHomeDepreciationIls?: number;
  };

  /** Play 8: Hardware & Audio Rig Accelerated Depreciation + Osek Murshe 18% Export VAT Refund */
  readonly hardwareAndExportVat?: {
    /** Gross domestic VAT-included purchases of Macs/PCs/GPUs/monitors/test phones (33% annual depreciation). */
    readonly computerHardwareGrossIls: number;
    /** Gross domestic VAT-included purchases of audio interfaces/monitors/synths/mics (15% annual depreciation). */
    readonly studioElectronicsGrossIls: number;
    /** Other domestic VAT-included business expenses (SaaS, gear, services) whose 18% VAT is currently lost as Osek Patur. */
    readonly otherDomesticVatBearingExpensesGrossIls?: number;
    readonly monthsInUseThisYear?: number;
    readonly alreadyClaimingDepreciation?: boolean;
    readonly incrementalMursheAnnualCostIls?: number;
  };

  /** Play 9: Mobile Phone >₪230/mo 100% Marginal Deductibility (Reg. 2B(c)(1)) */
  readonly mobile?: {
    readonly monthlyCellularPlanGrossIls: number;
    readonly annualOverseasEsimIls?: number;
    /** Smartphone gross cost (33% annual depreciation pooled into mobile cost!). */
    readonly smartphonePurchaseGrossIls?: number;
    readonly annualAccessoriesAndRepairsGrossIls?: number;
    readonly alreadyClaimedMobileDeductionIls?: number;
  };

  /** Play 10: Overseas Conference / Trade Show Per-Diem Hotel-Waiver Arbitrage */
  readonly overseasTrips?: readonly PlannedConferenceTripInput[];

  /** Play 11: Urban Mobility Arbitrage (E-Bike + Taxi/Rav-Kav vs Class L3 Scooter vs Private Car) */
  readonly mobility?: {
    readonly currentMode: "private-car" | "l3-scooter" | "ebike-transit" | "unclaimed";
    readonly annualVehicleRunningGrossIls?: number;
    readonly vehiclePurchaseGrossIls?: number;
    readonly ebikePurchaseGrossIls?: number;
    readonly annualBusinessTaxiAndTransitIls?: number;
    readonly hasStartEndOdometerLog?: boolean;
  };

  /** Play 13: December Cash-Timing Flip & Form 1324 §205A Carryforward */
  readonly yearEndTiming?: {
    /** Pending Polar / Stripe / client payouts ready to pull into December (cash basis) or defer to January (₪). */
    readonly pullableDecemberPayoutsIls?: number;
    /** Planned next-year annual AI/cloud/SaaS/hardware expenses that could be pre-paid before Dec 31 (₪). */
    readonly prepayableAnnualExpensesIls?: number;
    /** Expected marginal income tax rate in the post-Soldier-Shield / next tax year (default 0.14). */
    readonly expectedFutureMarginalIncomeTaxRate?: number;
    /** Whether Appendix 1324 (Foreign Tax Credit carryforward) is currently tracked/filed. */
    readonly form1324LoggedForCarryforward?: boolean;
  };

  /** Play 14: IIA Tnufa 80% Solo Grant + Preferred Tech 12% Ltd Crossover + US C-Corp §174 Trap */
  readonly grantsAndEntity?: {
    readonly hasNovelDeepTechRd?: boolean;
    readonly plannedRdBudgetIls?: number;
    readonly priorYearRevenueIls?: number;
    readonly totalFundingRaisedIls?: number;
    readonly alreadyAppliedTnufa?: boolean;
    readonly consideringUsCCorpElection?: boolean;
    /** Annual R&D / founder engineering spend performed physically in Israel (USD) exposed to 15-year IRC §174 amortization if US C-Corp is elected. */
    readonly annualIsraeliRdSpendUsd?: number;
  };
}

export interface MoneySaucePlay {
  readonly id: MoneySaucePlayId;
  readonly playNumber: number;
  readonly pillar: MoneySaucePillar;
  readonly kind: MoneySauceKind;
  readonly triggered: boolean;
  readonly priority: MoneySaucePriority;
  readonly title: BilingualText;
  readonly promptHeadline: BilingualText;
  readonly diagnosis: BilingualText;
  readonly howToExecute: {
    readonly en: readonly string[];
    readonly he: readonly string[];
  };
  readonly guardrails: {
    readonly en: readonly string[];
    readonly he: readonly string[];
  };
  readonly statutes: readonly string[];
  readonly sources: readonly StatutorySourceLink[];
  readonly annualGainIls: number;
  readonly annualGainUsd: number;
  readonly oneTimeRecoveryIls: number;
  readonly longTermCompoundedGainIls: number;
  readonly metrics: Readonly<Record<string, number | string | boolean>>;
}

export interface IlTaxSnapshot {
  readonly creditPoints: number;
  readonly soldierPoints: number;
  readonly zeroTaxCeilingIls: number;
  readonly postSoldierZeroTaxCeilingIls: number;
  readonly zairDisqualifiedByForeignEntity: boolean;
  readonly effectiveZairActive: boolean;
  readonly businessProfitIls: number;
  readonly taxableIncomeIls: number;
  readonly incomeTaxIls: number;
  readonly bituachLeumiIls: number;
  readonly healthTaxIls: number;
  readonly totalTaxAndBtlIls: number;
  readonly marginalIncomeTaxRate: number;
  readonly marginalBtlAndHealthRate: number;
  readonly combinedMarginalSavingRate: number;
  readonly mandatoryPensionFloorIls: number;
}

export interface MoneySauceReport {
  readonly asOfDate: string;
  readonly taxYear: number;
  readonly fxIlsPerUsd: number;
  readonly taxSnapshot: IlTaxSnapshot;
  /** Active / triggered plays sorted by priority and financial impact. */
  readonly plays: readonly MoneySaucePlay[];
  /** Complete deterministic evaluation of all 14 detectors (Play 1..Play 14). */
  readonly allPlays: readonly MoneySaucePlay[];
  readonly totals: {
    readonly triggeredCount: number;
    readonly annualGainIls: number;
    readonly annualGainUsd: number;
    readonly oneTimeRecoveryIls: number;
    readonly longTermCompoundedGainIls: number;
  };
}

// ---------- INTERNAL EXACT STATUTORY SOLVERS ----------

const r0 = (n: number) => Math.round(n);
const r2 = (n: number) => Math.round(n * 100) / 100;
const fmtIls = (n: number) => `₪${Math.round(n).toLocaleString("en-US")}`;
const fmtUsd = (n: number) => `$${Math.round(n).toLocaleString("en-US")}`;

function evalBands(income: number, cuts: readonly (readonly [number | null, number])[]): number {
  let tax = 0;
  let lo = 0;
  for (const [hi, rate] of cuts) {
    const bound = hi ?? Infinity;
    const part = Math.max(0, Math.min(income, bound) - lo);
    tax += part * rate;
    lo = bound;
  }
  return tax;
}

/** Invert progressive tax brackets to find the exact taxable income where `grossTax(income) === targetCreditIls`. */
export function zeroTaxIncomeCeiling(creditIls: number, brackets: readonly (readonly [number | null, number])[] = DEFAULT_IL_2026_RATES.brackets): number {
  let rem = Math.max(0, creditIls);
  let lo = 0;
  for (const [hi, rate] of brackets) {
    if (rem <= 0) return lo;
    const width = (hi ?? Infinity) - lo;
    const maxTaxInBand = width * rate;
    if (rem <= maxTaxInBand) {
      return lo + rem / rate;
    }
    rem -= maxTaxInBand;
    lo = hi ?? lo;
  }
  return lo;
}

/** ITO §39A discharged soldier points prorated across the exact 36-month window starting the month after discharge. */
export function computeSoldierCreditPoints(discharge: string | undefined, serviceMonths: number | undefined, taxYear: number, isFemale = false): number {
  if (!discharge) return 0;
  const parts = discharge.trim().split("-");
  const dy = Number(parts[0]);
  const dm = Number(parts[1]);
  if (!Number.isInteger(dy) || !Number.isInteger(dm) || dy < 1900 || dm < 1 || dm > 12) return 0;
  if (serviceMonths !== undefined && serviceMonths <= 0) return 0;
  const start = dy * 12 + dm;
  const janOfYear = taxYear * 12 + 1;
  let activeMonths = 0;
  for (let m = janOfYear; m < janOfYear + 12; m++) {
    if (m > start && m <= start + 36) activeMonths++;
  }
  if (!activeMonths) return 0;
  const fullServiceThreshold = isFemale ? 22 : 23;
  const annualPts = (serviceMonths ?? 0) >= fullServiceThreshold ? 2 : 1;
  return (annualPts * activeMonths) / 12;
}

function solveBlBase(incomeAfterPension: number, R: IlStatutory2026Rates, deduct52Pct: boolean): number {
  const bMin = R.blMinMonthlyIls * 12;
  const bRed = R.blReducedMonthlyIls * 12;
  const bMax = R.blMaxMonthlyIls * 12;
  const clamp = (v: number) => Math.min(Math.max(v, bMin), bMax);
  if (!deduct52Pct) return clamp(incomeAfterPension);
  const blDues = (b: number) =>
    evalBands(b, [
      [bRed, R.blRateReduced],
      [null, R.blRateFull],
    ]);
  let base = clamp(incomeAfterPension);
  for (let k = 0; k < 30; k++) {
    base = clamp(incomeAfterPension - R.blDeductPct * blDues(base));
  }
  return base;
}

interface CoreIlCalcResult {
  readonly business: number;
  readonly pensionDed: number;
  readonly blBase: number;
  readonly bl: number;
  readonly health: number;
  readonly blDed: number;
  readonly taxable: number;
  readonly grossTax: number;
  readonly pointsCredit: number;
  readonly pensionCredit: number;
  readonly incomeTax: number;
  readonly total: number;
}

function computeIlLiability(
  opts: {
    domesticTurnoverIls: number;
    domesticExpensesIls: number;
    foreignAttributedIls: number;
    zair: boolean;
    points: number;
    pensionIls: number;
    khDeductionIls?: number;
  },
  R: IlStatutory2026Rates,
): CoreIlCalcResult {
  const domesticNet = Math.max(0, opts.zair ? opts.domesticTurnoverIls * 0.7 : opts.domesticTurnoverIls - opts.domesticExpensesIls);
  const business = domesticNet + Math.max(0, opts.foreignAttributedIls);
  const capBase = Math.min(business, R.mezakaMonthlyIls * 24);
  const pensionDed = Math.min(Math.max(0, opts.pensionIls), R.pensionDeductPct * capBase);
  const pensionCreditBase = Math.min(Math.max(0, opts.pensionIls - pensionDed), R.pensionCreditPct * capBase);

  const bRed = R.blReducedMonthlyIls * 12;
  const blBase = solveBlBase(business - pensionDed, R, !opts.zair);
  const bl = evalBands(blBase, [
    [bRed, R.blRateReduced],
    [null, R.blRateFull],
  ]);
  const health = evalBands(blBase, [
    [bRed, R.healthRateReduced],
    [null, R.healthRateFull],
  ]);
  const blDed = opts.zair ? 0 : Math.min(R.blDeductPct * bl, Math.max(0, business - pensionDed));

  const taxable = Math.max(0, business - pensionDed - blDed - Math.max(0, opts.khDeductionIls ?? 0));
  const grossTax = evalBands(taxable, R.brackets);
  const pointsCredit = Math.min(grossTax, opts.points * R.pointValueIls);
  const pensionCredit = Math.min(grossTax - pointsCredit, R.pensionCreditRate * pensionCreditBase);
  const incomeTax = Math.max(0, grossTax - pointsCredit - pensionCredit);
  return {
    business,
    pensionDed,
    blBase,
    bl,
    health,
    blDed,
    taxable,
    grossTax,
    pointsCredit,
    pensionCredit,
    incomeTax,
    total: incomeTax + bl + health,
  };
}

function computeMandatoryPension(incomeIls: number, R: IlStatutory2026Rates): number {
  const halfAvg = R.avgWageMonthlyIls * 6;
  return evalBands(Math.max(0, incomeIls), [
    [halfAvg, R.pensionRate1],
    [halfAvg * 2, R.pensionRate2],
    [null, 0],
  ]);
}

/** Exact statutory mobile deduction under Reg. 2B(c)(1): `Deductible = max(0.50 * E_annual, E_annual - 1380)`. */
export function computeMobileDeductionIls(
  annualMobileCostIls: number,
  capIls = 1_380,
): {
  readonly annualCostIls: number;
  readonly disallowedPrivateIls: number;
  readonly deductibleIls: number;
  readonly saturated100PctMarginal: boolean;
  readonly saturationThresholdIls: number;
} {
  const cost = Math.max(0, annualMobileCostIls);
  const saturationThresholdIls = capIls * 2; // ₪2,760/yr = ₪230/mo
  const disallowedPrivateIls = Math.min(0.5 * cost, capIls);
  const deductibleIls = Math.max(0.5 * cost, cost - capIls);
  return {
    annualCostIls: r2(cost),
    disallowedPrivateIls: r2(disallowedPrivateIls),
    deductibleIls: r2(deductibleIls),
    saturated100PctMarginal: cost >= saturationThresholdIls,
    saturationThresholdIls,
  };
}

/** Exact overseas business travel hotel-vs-per-diem waiver calculator under Reg. 2(2) (2026 USD table + 25% high-cost schedule). */
export function evaluateOverseasPerDiemWaiver(
  trip: PlannedConferenceTripInput,
  R: IlStatutory2026Rates = DEFAULT_IL_2026_RATES,
): {
  readonly isHighCostBoostedCountry: boolean;
  readonly hotelCapPerNightUsd: number;
  readonly perDiemWithHotelUsd: number;
  readonly perDiemNoHotelUsd: number;
  readonly hotelWaiverThresholdUsd: number;
  readonly shouldWaiveHotelReceipt: boolean;
  readonly deductionWithHotelUsd: number;
  readonly deductionWaivingHotelUsd: number;
  readonly optimalDeductionUsd: number;
  readonly extraDeductionFromWaiverUsd: number;
} {
  const cc = trip.countryCode.trim().toUpperCase();
  const boosted = IL_TRAVEL_HIGH_COST_COUNTRIES.has(cc);
  const hotelCap = boosted ? R.boostedTravelHotelCapUsd : R.standardTravelHotelCapUsd;
  const pdWithHotel = boosted ? R.boostedTravelPerDiemWithHotelUsd : R.standardTravelPerDiemWithHotelUsd;
  const pdNoHotel = boosted ? R.boostedTravelPerDiemNoHotelUsd : R.standardTravelPerDiemNoHotelUsd;
  const threshold = pdNoHotel - pdWithHotel; // $69 US/standard; $86 UK/NL/DE/FR/CH/AT/JP!

  const days = Math.max(0, trip.businessDays);
  const nights = Math.max(0, trip.nights);
  const hotelActual = Math.max(0, trip.hotelPerNightUsd);
  const flightsPass = Math.max(0, trip.flightsAndPassUsd ?? 0);

  const cappedLodging = Math.min(hotelActual, hotelCap) * Math.min(nights, 7) + Math.min(hotelActual, hotelCap * 0.75) * Math.max(0, nights - 7);
  const lodgedDays = nights > 0 && hotelActual > 0 ? Math.min(days, nights) : 0;
  const unlodgedDays = Math.max(0, days - lodgedDays);
  const deductionWithHotelUsd = r2(flightsPass + (hotelActual > 0 ? cappedLodging : 0) + lodgedDays * pdWithHotel + unlodgedDays * pdNoHotel);
  const deductionWaivingHotelUsd = r2(flightsPass + days * pdNoHotel);
  const shouldWaiveHotelReceipt = nights > 0 && hotelActual < threshold && deductionWaivingHotelUsd > deductionWithHotelUsd;
  const optimalDeductionUsd = Math.max(deductionWithHotelUsd, deductionWaivingHotelUsd);
  const extraDeductionFromWaiverUsd = r2(Math.max(0, deductionWaivingHotelUsd - deductionWithHotelUsd));

  return {
    isHighCostBoostedCountry: boosted,
    hotelCapPerNightUsd: hotelCap,
    perDiemWithHotelUsd: pdWithHotel,
    perDiemNoHotelUsd: pdNoHotel,
    hotelWaiverThresholdUsd: threshold,
    shouldWaiveHotelReceipt,
    deductionWithHotelUsd,
    deductionWaivingHotelUsd,
    optimalDeductionUsd,
    extraDeductionFromWaiverUsd,
  };
}

/**
 * Find the exact annual pre-tax profit (₪) where an Israeli Preferred Technological Enterprise Ltd
 * (`12%` corporate tax in Center / `7.5%` in Development Area A + `20%` qualified dividend, integrated `29.6%` with 0% BTL on dividends)
 * leaves more net distributed after-tax wealth than a Disregarded LLC / Osek taxed at personal brackets + Bituach Leumi (with optimal §47/§17(5A) shelters).
 */
export function solvePreferredTechLtdCrossover(opts: {
  points: number;
  R?: IlStatutory2026Rates;
  isDevelopmentAreaA?: boolean;
  distributeAllDividends?: boolean;
}): number {
  const R = opts.R ?? DEFAULT_IL_2026_RATES;
  const corpRate = opts.isDevelopmentAreaA ? R.preferredTechCorpRatePeriphery : R.preferredTechCorpRateCenter;
  const divRate = (opts.distributeAllDividends ?? true) ? R.preferredTechDivRate : 0;
  const ltdOverhead = R.ltdAnnualOverheadIls;
  const osekOverhead = R.osekAnnualOverheadIls;
  const bRed = R.blReducedMonthlyIls * 12;
  const bMax = R.blMaxMonthlyIls * 12;

  const employerBl = (s: number) =>
    evalBands(s, [
      [bRed, 0.0446],
      [bMax, 0.0738],
      [null, 0],
    ]);
  const employeeBl = (s: number) =>
    evalBands(s, [
      [bRed, 0.0425],
      [bMax, 0.1196],
      [null, 0],
    ]);

  const netKeepPreferredLtd = (profit: number): number => {
    const afterOverhead = profit - ltdOverhead;
    if (afterOverhead <= 0) return afterOverhead;
    let bestKeep = -Infinity;
    const step = Math.max(2_000, Math.round(afterOverhead / 100));
    for (let s = 0; s <= afterOverhead; s += step) {
      const erBl = employerBl(s);
      const base = afterOverhead - s - erBl;
      if (base < 0) break;
      const eeBl = employeeBl(s);
      const salTax = Math.max(0, evalBands(s, R.brackets) - opts.points * R.pointValueIls);
      const div = base * (1 - corpRate);
      const divTax = div * divRate;
      const keep = s - eeBl - salTax + div - divTax;
      if (keep > bestKeep) bestKeep = keep;
    }
    return bestKeep;
  };

  const netKeepPersonal = (profit: number): number => {
    // Apples-to-apples liquid wealth comparison: §17(5A) Keren Hishtalmut deduction (liquid/0%-CGT) without locking cash in age-67 pension
    const maxKh = R.khDeductPct * Math.min(profit, R.khIncomeCapIls);
    const liab = computeIlLiability(
      {
        domesticTurnoverIls: profit,
        domesticExpensesIls: 0,
        foreignAttributedIls: 0,
        zair: false,
        points: opts.points,
        pensionIls: 0,
        khDeductionIls: maxKh,
      },
      R,
    );
    return profit - liab.total - osekOverhead;
  };

  let lo = 150_000;
  let hi = 900_000;
  for (let iter = 0; iter < 40; iter++) {
    const mid = (lo + hi) / 2;
    if (netKeepPreferredLtd(mid) > netKeepPersonal(mid)) {
      hi = mid;
    } else {
      lo = mid;
    }
  }
  return Math.round((lo + hi) / 2);
}

// ---------- MAIN PROACTIVE ENGINE: evaluateMoneySauce ----------

export function evaluateMoneySauce(input: MoneySauceInput): MoneySauceReport {
  const taxYear = input.taxYear ?? 2026;
  const asOfDate = input.asOfDate ?? `${taxYear}-12-05`;
  const fx = input.fxIlsPerUsd;
  if (!(fx > 0) || !Number.isFinite(fx)) {
    throw new Error("evaluateMoneySauce requires a positive finite fxIlsPerUsd rate.");
  }

  const R: IlStatutory2026Rates = { ...DEFAULT_IL_2026_RATES, ...input.rates };
  const basePts = input.profile?.baseResidentPoints ?? 2.25;
  const soldierPts = computeSoldierCreditPoints(input.profile?.idfDischargeDate, input.profile?.idfServiceMonths, taxYear, input.profile?.isFemale ?? false);
  const extraPts = input.profile?.extraCreditPoints ?? 0;
  const totalPoints = r2(basePts + soldierPts + extraPts);

  const zeroTaxCeilingIls = Math.round(zeroTaxIncomeCeiling(totalPoints * R.pointValueIls, R.brackets));
  const postSoldierZeroTaxCeilingIls = Math.round(zeroTaxIncomeCeiling((basePts + extraPts) * R.pointValueIls, R.brackets));

  const ownsForeignLlc = input.profile?.ownsForeignDisregardedLlc ?? (input.books.attributedForeignProfitIls ?? 0) > 0;
  const zairDisqualified = ownsForeignLlc || input.books.domesticTurnoverIls > R.zairCeilingIls;
  const effectiveZairActive = (input.profile?.ilIncomeTaxTrack ?? "actual") === "osek-zair" && !zairDisqualified;
  const vatStatus = input.profile?.ilVatStatus ?? "osek-patur";
  const isMurshe = vatStatus === "osek-murshe" || vatStatus === "ltd";

  const foreignIls = Math.max(0, input.books.attributedForeignProfitIls ?? 0);
  const khDedBooked = Math.min(
    Math.max(0, input.books.kerenHishtalmutDepositedIls ?? 0),
    R.khDeductPct *
      Math.min(
        Math.max(
          0,
          (effectiveZairActive ? input.books.domesticTurnoverIls * 0.7 : input.books.domesticTurnoverIls - input.books.bookedSection17ExpensesIls) + foreignIls,
        ),
        R.khIncomeCapIls,
      ),
  );

  const baseLiability = computeIlLiability(
    {
      domesticTurnoverIls: input.books.domesticTurnoverIls,
      domesticExpensesIls: input.books.bookedSection17ExpensesIls,
      foreignAttributedIls: foreignIls,
      zair: effectiveZairActive,
      points: totalPoints,
      pensionIls: input.books.pensionDepositedIls ?? 0,
      khDeductionIls: khDedBooked,
    },
    R,
  );

  const actualBaseline = computeIlLiability(
    {
      domesticTurnoverIls: input.books.domesticTurnoverIls,
      domesticExpensesIls: input.books.bookedSection17ExpensesIls,
      foreignAttributedIls: foreignIls,
      zair: false,
      points: totalPoints,
      pensionIls: input.books.pensionDepositedIls ?? 0,
      khDeductionIls: khDedBooked,
    },
    R,
  );
  const actualPlus1kExpense = computeIlLiability(
    {
      domesticTurnoverIls: input.books.domesticTurnoverIls,
      domesticExpensesIls: input.books.bookedSection17ExpensesIls + 1_000,
      foreignAttributedIls: foreignIls,
      zair: false,
      points: totalPoints,
      pensionIls: input.books.pensionDepositedIls ?? 0,
      khDeductionIls: khDedBooked,
    },
    R,
  );
  const marginalItRate = Math.max(0, (actualBaseline.incomeTax - actualPlus1kExpense.incomeTax) / 1_000);
  const marginalBtlRate = Math.max(0, (actualBaseline.bl + actualBaseline.health - (actualPlus1kExpense.bl + actualPlus1kExpense.health)) / 1_000);
  const combinedMarginalRate = Math.max(0, (actualBaseline.total - actualPlus1kExpense.total) / 1_000);

  const taxAndBtlSavedByActualExpense = (deltaExpenseIls: number): number => {
    if (deltaExpenseIls <= 0) return 0;
    const after = computeIlLiability(
      {
        domesticTurnoverIls: input.books.domesticTurnoverIls,
        domesticExpensesIls: input.books.bookedSection17ExpensesIls + deltaExpenseIls,
        foreignAttributedIls: foreignIls,
        zair: false,
        points: totalPoints,
        pensionIls: input.books.pensionDepositedIls ?? 0,
        khDeductionIls: khDedBooked,
      },
      R,
    );
    return Math.max(0, actualBaseline.total - after.total);
  };

  const mandatoryPensionFloorIls = r0(computeMandatoryPension(baseLiability.business, R));

  const taxSnapshot: IlTaxSnapshot = {
    creditPoints: totalPoints,
    soldierPoints: r2(soldierPts),
    zeroTaxCeilingIls,
    postSoldierZeroTaxCeilingIls,
    zairDisqualifiedByForeignEntity: zairDisqualified,
    effectiveZairActive,
    businessProfitIls: r0(baseLiability.business),
    taxableIncomeIls: r0(baseLiability.taxable),
    incomeTaxIls: r0(baseLiability.incomeTax),
    bituachLeumiIls: r0(baseLiability.bl),
    healthTaxIls: r0(baseLiability.health),
    totalTaxAndBtlIls: r0(baseLiability.total),
    marginalIncomeTaxRate: r2(marginalItRate * 100) / 100,
    marginalBtlAndHealthRate: r2(marginalBtlRate * 100) / 100,
    combinedMarginalSavingRate: r2(combinedMarginalRate * 100) / 100,
    mandatoryPensionFloorIls,
  };

  const allPlays: MoneySaucePlay[] = [];

  // ==========================================================================
  // PLAY 1: Idle LLC USD Cash → Direct US T-Bills via IBKR (IRC §871(h) + ITO §125C)
  // ==========================================================================
  {
    const tr = evaluateIdleUsdToIbkrTbills({
      mercuryUsdBalance: input.usTreasury?.mercuryUsdBalance ?? 0,
      monthlyUsdOutflow: input.usTreasury?.monthlyUsdOutflow ?? 0,
      bufferMonths: input.usTreasury?.bufferMonths ?? 2,
      isDisregardedSingleMemberLlc: input.usTreasury?.isDisregardedSingleMemberLlc ?? true,
      tBillApy: input.usTreasury?.targetTbillApy ?? 0.0425,
      currentCheckingApy: input.usTreasury?.currentCheckingApy ?? 0,
    });
    const horizonYrs = input.usTreasury?.compoundingYears ?? 5;
    const annualGainUsd = tr.ibkrNetAfterTaxYieldUsd;
    const annualGainIls = r0(annualGainUsd * fx);
    const compoundedUsd = tr.idleUsd > 0 ? tr.idleUsd * ((1 + tr.netAfterTaxApy) ** horizonYrs - 1) : 0;
    const longTermCompoundedGainIls = r0(compoundedUsd * fx);
    const triggered = tr.idleUsd >= 1_000 && annualGainUsd >= 25;

    allPlays.push({
      id: "us-tbills-ibkr-871h",
      playNumber: 1,
      pillar: "us_treasury_rails",
      kind: "unclaimed_gain",
      triggered,
      priority: annualGainIls >= 3_000 ? "P0" : "P1",
      title: {
        en: "Sweep Idle Mercury LLC USD → Direct 4–13 Week US T-Bills via IBKR (0% US Tax + Israeli USD-Index Shield)",
        he: "ניתוב דולרים פנויים מ-Mercury לאג״ח ממשלת ארה״ב (T-Bills) דרך IBKR (0% מס בארה״ב + הגנת מדד מט״ח בישראל)",
      },
      promptHeadline: {
        en: `You have ${fmtUsd(tr.idleUsd)} sitting idle at ~0% in Mercury — sweep via $0 ACH to IBKR 4–13 week US T-Bills right now to net +${fmtUsd(annualGainUsd)}/yr (+${fmtIls(annualGainIls)}/yr after tax).`,
        he: `יש לך ${fmtUsd(tr.idleUsd)} שוכבים ב-0% ב-Mercury — העבר ב-ACH חינמי ל-T-Bills ישירים ב-IBKR וקבל +${fmtUsd(annualGainUsd)} לשנה (+${fmtIls(annualGainIls)} נטו אחרי מס).`,
      },
      diagnosis: {
        en: `Mercury Treasury is a double trap for a foreign-owned LLC: it requires a $250,000 minimum balance, charges up to ~0.60% advisory fees, and explicitly excludes Single-Member LLCs. Direct 4–13 week US Treasury Bills at Interactive Brokers earn ~4.25% APY with 0% US withholding under IRC §871(h) Portfolio Interest Exemption (with W-8BEN), while Israel taxes 25% ONLY on the real USD discount and exempts 100% of USD→ILS principal appreciation under foreign-currency cost-basis indexation (ITO §§91/125C).`,
        he: `Mercury Treasury חסום לחלוטין ל-Single-Member LLC, דורש מינימום $250,000 וגובה דמי ניהול של עד ~0.60%. רכישת אג״ח T-Bills קצרות (4–13 שבועות) ישירות ב-IBKR מניבה ~4.25% ב-0% ניכוי מס בארה״ב (פטור ריבית תיקים לפי IRC §871(h) עם W-8BEN), ובישראל חל 25% מס ריאלי על הדיסקונט הדולרי בלבד בעוד עליית שער הדולר על הקרן פטורה ב-100% (מדד מטבע חוץ).`,
      },
      howToExecute: {
        en: [
          "Open or log into your Interactive Brokers (IBKR) account with an active personal Form W-8BEN on file (beneficial owner = Israeli individual).",
          `Link Mercury checking via $0 US ACH and sweep ${fmtUsd(tr.idleUsd)} above your ${fmtUsd(tr.bufferUsd)} operating buffer.`,
          "Buy direct zero-coupon 4-week or 13-week US Treasury Bills (CUSIP bills on Bond Desk, NOT a US mutual fund or non-UCITS ETF) and set auto-roll at maturity.",
          "Export IBKR annual Form 1042-S / Realized Summary for Israeli Form 1322/1324 capital-gains reporting (measured in USD basis).",
        ],
        he: [
          "ודא שחשבון Interactive Brokers (IBKR) מוגדר עם טופס W-8BEN תקף על שמך הפרטי כתושב ישראל.",
          `חבר את חשבון Mercury בהעברת ACH חינמית ($0) והעבר ${fmtUsd(tr.idleUsd)} מעבר לכרית הביטחון השוטפת (${fmtUsd(tr.bufferUsd)}).`,
          "רכוש אג״ח ממשלת ארה״ב ישירות ל-4 עד 13 שבועות (US T-Bills ישירות, לא קרן כספית אמריקאית) והגדר גלגול אוטומטי בפדיון.",
          "דווח בדוח השנתי בישראל (נספח רווחי הון 1322) לפי בסיס מדד מט״ח דולרי כך שעליית שער הקרן פטורה ממס.",
        ],
      },
      guardrails: {
        en: [
          "Buy direct US T-Bills (<183-day original issue discount / portfolio interest) — avoid holding >$60,000 in US-domiciled equity/bond ETFs (like SGOV/BIL) across Dec/year-end to avoid IRC §2101 18%–40% US non-resident estate tax exposure.",
          "Never file Form W-9 for a foreign-owned single-member disregarded LLC; the beneficial owner on W-8BEN is you personally.",
        ],
        he: [
          "קנה T-Bills ממשלתיים ישירים — הימנע מהחזקת מעל $60,000 בתעודות סל אמריקאיות (כגון SGOV/BIL) החשופות למס עיזבון אמריקאי (18%–40% לפי IRC §2101).",
          "לעולם אל תגיש W-9 עבור LLC שקופה בבעלות תושב ישראל; בעל הזכות שביושר ב-W-8BEN הוא היחיד.",
        ],
      },
      statutes: [
        "IRC §871(h) & §881(c) (Portfolio Interest Exemption)",
        "ITO §91(b)(1) & §125C (Foreign-Currency Cost-Basis Indexation)",
        "IRC §2104 / §2105(b)(3) (Portfolio-interest debt exempt from US NRA estate situs)",
      ],
      sources: [
        {
          label: "26 U.S. Code § 871(h) — Portfolio Interest Exemption",
          statute: "IRC §871(h)",
          url: "https://www.law.cornell.edu/uscode/text/26/871",
        },
        {
          label: "Mercury Treasury Eligibility ($250k Min & Single-Member LLC Exclusion)",
          statute: "Mercury Advisory Terms",
          url: "https://support.mercury.com/hc/en-us/articles/41673479637908-Qualifying-for-a-Treasury-account",
        },
        {
          label: "Interactive Brokers Fixed Income / US Treasury Commissions",
          statute: "IBKR Bond Schedule",
          url: "https://www.interactivebrokers.com/en/pricing/commissions-bonds.php",
        },
        {
          label: "Israeli Income Tax Ordinance — Real Capital Gain in Foreign Currency",
          statute: "ITO §91 / §125C",
          url: "https://he.wikisource.org/wiki/פקודת_מס_הכנסה",
        },
      ],
      annualGainIls,
      annualGainUsd,
      oneTimeRecoveryIls: 0,
      longTermCompoundedGainIls,
      metrics: {
        idleUsd: tr.idleUsd,
        bufferUsd: tr.bufferUsd,
        grossYieldUsd: tr.ibkrGrossYieldUsd,
        usWithholdingUsd: 0,
        netAfterTaxApyPct: r2(tr.netAfterTaxApy * 100),
        mercuryTreasuryBlockedSmllc: tr.blockedByDisregardedSingleMemberLlc,
        mercuryTreasuryBlockedMin250k: tr.blockedByMin250k,
      },
    });
  }

  // ==========================================================================
  // PLAY 2: Decouple Israeli ILS B2C Checkouts (AnatoMe) off US Stripe (~8.1% → ~1.0%)
  // ==========================================================================
  {
    const s = input.stripeIlsCheckout;
    const grossIls = Math.max(0, s?.annualGrossIls ?? 0);
    const avgTicketIls = Math.max(1, s?.avgTicketIls ?? 49);
    const txns = Math.max(0, s?.annualTxns ?? (grossIls > 0 ? Math.round(grossIls / avgTicketIls) : 0));
    const isRecurring = s?.isRecurringSubscription ?? true;
    const stripeVarRate = 0.029 + 0.015 + 0.01 + (isRecurring ? 0.007 : 0); // 6.10%
    const stripeFixedFeeIls = 0.3 * fx;
    const stripeGatewayFeesIls = grossIls * stripeVarRate + txns * stripeFixedFeeIls;
    const repatSpread = s?.repatriationSpreadPct ?? 0.006;
    const stripeRepatriationBleedIls = Math.max(0, grossIls - stripeGatewayFeesIls) * repatSpread;
    const totalStripeCostIls = stripeGatewayFeesIls + stripeRepatriationBleedIls;
    const stripeEffectivePct = grossIls > 0 ? (totalStripeCostIls / grossIls) * 100 : 0;

    const domRate = s?.targetDomesticClearingRate ?? 0.01;
    const domFixedAnnualIls = (s?.targetDomesticMonthlyFeeIls ?? 59) * (grossIls > 0 ? 12 : 0);
    const domesticCostIls = grossIls * domRate + domFixedAnnualIls;
    const annualGainIls = r0(Math.max(0, totalStripeCostIls - domesticCostIls));
    const annualGainUsd = r2(annualGainIls / fx);
    const vatLaw60Hazard = Boolean(s?.billedViaForeignLlc ?? true) && grossIls > 0;
    const triggered = grossIls > 0 && annualGainIls > 200;

    allPlays.push({
      id: "stripe-ils-b2c-decouple",
      playNumber: 2,
      pillar: "us_treasury_rails",
      kind: "workflow_shift",
      triggered,
      priority: vatLaw60Hazard ? "P0" : "P1",
      title: {
        en: "Decouple Israeli ILS B2C Checkouts (AnatoMe) off US Stripe (~8.1%+ Bleed → ~1.0% Domestic Clearing)",
        he: "ניתוק סליקת B2C שקלית בישראל (AnatoMe) מ-Stripe ארה״ב (דימום של ~8.1%+ ← ~1.0% בסליקה מקומית)",
      },
      promptHeadline: {
        en: `Shift ${fmtIls(grossIls)}/yr of Israeli B2C checkouts off US Stripe (${stripeEffectivePct.toFixed(2)}% all-in bleed) onto Grow / SUMIT / Tranzila (~1.0% + Bit/Apple Pay) to save +${fmtIls(annualGainIls)}/yr and eliminate VAT Law §60 exposure.`,
        he: `העבר מחזור B2C ישראלי של ${fmtIls(grossIls)} מ-Stripe האמריקאי (${stripeEffectivePct.toFixed(2)}% עמלה אפקטיבית) ל-Grow / SUMIT / Tranzila (~1.0% כולל Bit ו-Apple Pay) וחסוך +${fmtIls(annualGainIls)} בשנה.`,
      },
      diagnosis: {
        en: `Running a ₪${avgTicketIls} Israeli recurring subscription through a US LLC Stripe account stacks 2.9% + $0.30 base + 1.5% international card + 1.0% FX conversion + 0.7% Stripe Billing (= 6.1% + $0.30, over 8.1% on small tickets!) plus Wise repatriation FX spread, AND triggers Israeli VAT Law §60 foreign-entity B2C nexus risk on services consumed in Israel.`,
        he: `חיוב מנוי ישראלי של ₪${avgTicketIls} דרך חשבון Stripe של LLC אמריקאית עורם 2.9% + $0.30 בסיס + 1.5% כרטיס בינלאומי + 1.0% המרת מט״ח + 0.7% Stripe Billing (= 6.1% + $0.30, מעל 8.1% לעסקה קטנה!) בתוספת מרווח העברה לישראל וחשיפת מע״מ סעיף 60.`,
      },
      howToExecute: {
        en: [
          "Keep global USD software/plugins on Polar MoR under your US LLC, and route Israeli B2C ILS checkouts (AnatoMe) directly to the Israeli Osek entity.",
          "Connect Grow (Meshulam — 0.75% + ₪59/mo) or SUMIT / Upay (~1.1% with built-in recurring standing orders, Bit, Apple Pay, Google Pay, and automatic Israeli receipts/invoices).",
          "Enable automatic Israel Invoice allocation numbers (`מספר הקצאה`) and native Shva/MASAV settlement directly into your Israeli ILS bank account with 0% FX conversion.",
        ],
        he: [
          "השאר מכירות תוכנה גלובליות בדולרים ב-Polar תחת ה-LLC, והפרד סליקת לקוחות פרטיים בישראל (AnatoMe) ישירות לעוסק הישראלי.",
          "חבר סליקה מקומית דרך Grow (משולם — 0.75% + ₪59/חודש) או SUMIT (~1.1% כולל הוראות קבע, Bit, Apple Pay והפקת קבלות אוטומטית).",
          "הכסף נכנס בשקלים ישירות לחשבון הבנק הישראלי ללא המרת מט״ח וללא חשיפת נציג פיסקלי לפי סעיף 60 לחוק מע״מ.",
        ],
      },
      guardrails: {
        en: [
          "Services consumed in Israel by Israeli non-registered consumers (B2C) do NOT qualify for 0% export VAT under VAT Law §30(a)(5); billing via an Israeli Osek Patur (up to ₪122,833 ceiling) legally charges 0% VAT while staying 100% compliant.",
          "Ensure clear arms-length contractor/platform separation if multiple Israeli freelancers collaborate on the platform.",
        ],
        he: [
          "שירות הנצרך בישראל ע״י לקוחות פרטיים ישראלים אינו נהנה ממע״מ אפס לפי סעיף 30(א)(5); חיוב דרך עוסק פטור ישראלי (עד תקרת ₪122,833) פטור ממע״מ כחוק.",
          "הקפד על הסכם התקשרות מתועד והפרדת גבייה מסודרת מול מדריכים/קבלני משנה.",
        ],
      },
      statutes: ["Israeli VAT Law §§1, 30(a)(5), 38(a1), 60", "Stripe US Cross-Border + Currency Conversion + Billing Schedule"],
      sources: [
        {
          label: "Stripe Payments Pricing (2.9% + $0.30 + 1.5% Intl + 1.0% FX)",
          statute: "Stripe Fee Schedule",
          url: "https://stripe.com/pricing",
        },
        {
          label: "Stripe Billing Subscription Pricing (+0.7% Volume)",
          statute: "Stripe Billing Schedule",
          url: "https://stripe.com/billing/pricing",
        },
        {
          label: "Grow (Meshulam) Israeli Clearing (0.75% + ₪59/mo)",
          statute: "Domestic Shva Clearing",
          url: "https://grow.business/",
        },
        {
          label: "SUMIT Israeli Clearing & Automated Receipts (~1.1%)",
          statute: "SUMIT Pricing",
          url: "https://www.sumit.co.il/pricing",
        },
        {
          label: "Israeli Value Added Tax Law (חוק מס ערך מוסף — §60)",
          statute: "VAT Law §60",
          url: "https://he.wikisource.org/wiki/חוק_מס_ערך_מוסף",
        },
      ],
      annualGainIls,
      annualGainUsd,
      oneTimeRecoveryIls: 0,
      longTermCompoundedGainIls: r0(annualGainIls * ((1.07 ** 5 - 1) / 0.07)),
      metrics: {
        stripeVariablePct: r2(stripeVarRate * 100),
        stripeEffectiveAllInPct: r2(stripeEffectivePct),
        stripeAnnualFeesIls: r0(totalStripeCostIls),
        domesticAnnualFeesIls: r0(domesticCostIls),
        vatLaw60ForeignB2CRisk: vatLaw60Hazard,
      },
    });
  }

  // ==========================================================================
  // PLAY 3: Polar Early-Member Grandfathering Guardrail & 1x/Month Payout Batch
  // ==========================================================================
  {
    const p = evaluatePolarEarlyMemberGuardrail({
      monthlyVolumeUsd: input.polar?.monthlyVolumeUsd ?? 0,
      monthlyTxns: input.polar?.monthlyTxns ?? 0,
      subscriptionShare: input.polar?.subscriptionShare ?? 0,
      isGrandfatheredEarlyMember: input.polar?.isPreMay27_2026EarlyMember ?? false,
      payoutsPerMonth: input.polar?.payoutsPerMonth ?? 1,
    });
    const protectedUsd =
      (input.polar?.consideringUpgradeToPaidTier ? p.prematureUpgradeLossUsd : 0) + p.annualSavedVsStarterUsd + p.annualPayoutBatchingSavedUsd;
    const annualGainUsd = r2(
      p.annualPayoutBatchingSavedUsd +
        (input.polar?.consideringUpgradeToPaidTier && !p.safeToUpgradeToPro ? p.prematureUpgradeLossUsd : 0) +
        (!p.safeToUpgradeToPro ? p.annualSavedVsStarterUsd : 0),
    );
    const annualGainIls = r0(annualGainUsd * fx);
    const triggered =
      p.isGrandfatheredEarlyMember &&
      ((input.polar?.monthlyVolumeUsd ?? 0) > 0 || (input.polar?.consideringUpgradeToPaidTier ?? false) || p.annualPayoutBatchingSavedUsd > 0);

    allPlays.push({
      id: "polar-early-member-guardrail",
      playNumber: 3,
      pillar: "us_treasury_rails",
      kind: "guardrail_alert",
      triggered,
      priority: input.polar?.consideringUpgradeToPaidTier && !p.safeToUpgradeToPro ? "P0" : "P2",
      title: {
        en: "Polar Early-Member Grandfathering Guardrail (4.0% + $0.40 Forever) & 1x/Month Payout Batching",
        he: "הגנת דירוג Early Member ב-Polar (4.0% + $0.40 לצמיתות) ואיחוד משיכות לפעם בחודש",
      },
      promptHeadline: {
        en: p.safeToUpgradeToPro
          ? `Your Polar volume exceeds the ${fmtUsd(p.blendedCrossoverMonthlyUsd)}/mo crossover — verify sustained run-rate before forfeiting Early Member, and batch payouts 1x/month.`
          : `NEVER upgrade your pre–May 27, 2026 Polar Early Member org below $2,857/mo (subs) or $10,000/mo (one-off plugins) — protects +${fmtUsd(annualGainUsd)}/yr (+${fmtIls(annualGainIls)}/yr) vs Starter/premature Pro + payout fees.`,
        he: `לעולם אל תשדרג ארגון Polar Early Member (לפני 27.5.2026) מתחת ל-$2,857/חודש (מנויים) או $10,000/חודש (תוספים חד-פעמיים) — מגן על +${fmtUsd(annualGainUsd)} לשנה (+${fmtIls(annualGainIls)}).`,
      },
      diagnosis: {
        en: `Orgs created before May 27, 2026 keep Early Member (4.0% + $0.40 one-off, +0.5% subs, $0/mo) forever ONLY until they touch a paid tier. Upgrading to Pro ($20/mo, 3.8% + $0.40) permanently forfeits Early Member, and downgrading later drops you onto Starter (5.0% + $0.50 + 0.5% subs — a permanent +1.0% + $0.10/txn penalty!). Exact Pro breakeven is $2,857.14/mo for subscriptions ($20 / 0.7%) and $10,000.00/mo for one-off plugins ($20 / 0.2%).`,
        he: `ארגוני Polar שנוצרו לפני 27.5.2026 נהנים מתעריף Early Member (4.0% + $0.40, +0.5% למנויים, $0 דמי מנוי) לצמיתות, אך שדרוג למסלול בתשלום מוחק את הזכאות לצמיתות ושינמוך עתידי ינחית אותך ב-Starter (5.0% + $0.50!). נקודת האיזון ל-Pro ($20/חודש) היא $2,857/חודש במנויים ו-$10,000/חודש ברכישות פלאגינים חד-פעמיות.`,
      },
      howToExecute: {
        en: [
          "Leave your pre–May 27, 2026 Polar org on Early Member until monthly volume permanently clears $10,000/mo (one-off plugins) or $2,857/mo (recurring subscriptions).",
          "Switch Polar Stripe Connect payouts to Manual and trigger 1x/month (or bi-monthly when Mercury buffer allows) to avoid repeated $0.25 per-payout fees and $2.00 active Express month fees.",
          "Ensure Polar Stripe Connect legal entity matches your US LLC (`Dolmen Gate Media LLC`) with your personal W-8BEN as beneficial owner.",
        ],
        he: [
          "השאר את ארגון ה-Polar במסלול Early Member כל עוד המחזור החודשי לא חוצה באופן קבוע $10,000/חודש (מכירות חד-פעמיות) או $2,857/חודש (מנויים).",
          "הגדר משיכות Polar למצב ידני (Manual) ומשוך פעם אחת בחודש (או אחת לחודשיים) כדי לחסוך עמלות $0.25 למשיכה ו-$2.00 לחודש פעיל ב-Stripe Express.",
          "ודא שפרטי הישות ב-Polar Stripe Connect מעודכנים ל-LLC האמריקאית שלך עם W-8BEN תקף.",
        ],
      },
      guardrails: {
        en: [
          "Clicking upgrade to Polar Pro even for a single test month irreversibly destroys Early Member grandfathering.",
          "Polar acts as Merchant of Record (collecting & remitting global EU/UK/US VAT/sales tax); keep Polar payout statements for zero-rated Israeli export documentation under VAT Law §30(a)(5).",
        ],
        he: [
          "שדרוג ל-Polar Pro אפילו לחודש ניסיון אחד מבטל לצמיתות ובאופן בלתי הפיך את תעריף Early Member.",
          "שמור דוחות תשלום מ-Polar כאסמכתא לייצוא שירותים במע״מ 0% לפי סעיף 30(א)(5).",
        ],
      },
      statutes: ["Polar Merchant-of-Record Early Member Schedule (Pre–May 27, 2026)", "Israeli VAT Law §30(a)(5)"],
      sources: [
        {
          label: "Polar Official Pricing & Pre–May 27, 2026 Early Member Terms",
          statute: "Polar Fee Schedule",
          url: "https://polar.sh/resources/pricing",
        },
      ],
      annualGainIls,
      annualGainUsd,
      oneTimeRecoveryIls: 0,
      longTermCompoundedGainIls: r0(protectedUsd * fx * 5),
      metrics: {
        subscriptionCrossoverMonthlyUsd: p.subscriptionCrossoverMonthlyUsd,
        oneOffCrossoverMonthlyUsd: p.oneOffCrossoverMonthlyUsd,
        blendedCrossoverMonthlyUsd: p.blendedCrossoverMonthlyUsd,
        safeToUpgradeToPro: p.safeToUpgradeToPro,
        annualSavedVsStarterUsd: p.annualSavedVsStarterUsd,
        prematureUpgradeLossUsd: p.prematureUpgradeLossUsd,
        annualPayoutBatchingSavedUsd: p.annualPayoutBatchingSavedUsd,
      },
    });
  }

  // ==========================================================================
  // PLAY 4: USD → ILS Repatriation Corridor Arbitrage (IBKR 0.002%) + Mercury IO 1.5% Cashback
  // ==========================================================================
  {
    const fxIn = input.fxAndCards;
    const corridor = ibkrSpotCorridorArbitrage({
      annualUsdSent: fxIn?.annualRepatriatedUsd ?? 0,
      transfersPerYear: fxIn?.transfersPerYear ?? 12,
      currentFeesUsd: fxIn?.actualRepatriationFeesUsd ?? 0,
    });
    const usdCardSpend = Math.max(0, fxIn?.annualUsdSpendWithoutIoCashbackUsd ?? 0);
    const ioCashbackUsd = r2(usdCardSpend * 0.015);
    const nonUsdSwipes = Math.max(0, fxIn?.nonUsdMercuryCardSwipesUsd ?? 0);
    const nonUsdJunkFxFeeUsd = r2(nonUsdSwipes * 0.03);

    const annualGainUsd = r2(corridor.annualSavedUsd + ioCashbackUsd + nonUsdJunkFxFeeUsd);
    const annualGainIls = r0(annualGainUsd * fx);
    const triggered = annualGainUsd >= 20;

    allPlays.push({
      id: "usd-ils-ibkr-corridor-mercury-io",
      playNumber: 4,
      pillar: "us_treasury_rails",
      kind: "workflow_shift",
      triggered,
      priority: nonUsdJunkFxFeeUsd > 0 || annualGainIls >= 2_500 ? "P0" : "P1",
      title: {
        en: "USD → ILS IBKR 0.002% Spot FX Corridor + Mercury IO 1.5% Cashback (Blocking 3% Non-USD Swipe Fee)",
        he: "מסדרון המרה USD←ILS ב-IBKR (0.002% ספוט) + 1.5% קאשבק ב-Mercury IO (וחסימת עמלת 3% במט״ח זר)",
      },
      promptHeadline: {
        en: `Replace Wise/bank wires with Mercury $0 ACH → IBKR Spot FX (0.002%, $2 min) → Free ILS withdrawal, route USD spend onto Mercury IO (1.5% cashback), and stop non-USD Mercury swipes (3% fee) for +${fmtUsd(annualGainUsd)}/yr (+${fmtIls(annualGainIls)}/yr).`,
        he: `החלף העברות Wise/בנק במסלול Mercury ACH ($0) ← המרת ספוט ב-IBKR (0.002%, מינ׳ $2) ← משיכת שקלים חינם, נתב הוצאות דולריות ל-Mercury IO (1.5% קאשבק) וחסום גיהוצים בשקלים (עמלת 3%) לרווח של +${fmtUsd(annualGainUsd)} בשנה (+${fmtIls(annualGainIls)}).`,
      },
      diagnosis: {
        en: `Wise and correspondent wires bleed ~0.45%–1.00% ($450–$1,000 per $100k), whereas IBKR Spot FX charges 0.20 bps (0.002%, $2 minimum) with 2 free ILS withdrawals/month (${fmtUsd(corridor.ibkrTotalCostUsd)}/yr total vs ${fmtUsd(corridor.currentFeesUsd)}/yr). Meanwhile, routing ${fmtUsd(usdCardSpend)}/yr of USD cloud/AI/gear spend onto Mercury IO yields +${fmtUsd(ioCashbackUsd)}/yr at 1.5% cashback, and eliminating ${fmtUsd(nonUsdSwipes)}/yr of non-USD Mercury swipes stops ${fmtUsd(nonUsdJunkFxFeeUsd)}/yr in 3.0% currency exchange fees.`,
        he: `העברות דרך Wise או בנק גובות ~0.45%–1.00%, לעומת 0.002% (מינימום $2 לעסקה) ב-IBKR עם 2 משיכות שקליות חינם בחודש. במקביל, העברת ${fmtUsd(usdCardSpend)} הוצאות דולריות לכרטיס Mercury IO מניבה +${fmtUsd(ioCashbackUsd)} קאשבק (1.5%), ועצירת גיהוצים לא-דולריים ב-Mercury חוסכת ${fmtUsd(nonUsdJunkFxFeeUsd)} בעמלת המרה של 3.0%.`,
      },
      howToExecute: {
        en: [
          "Send USD from Mercury to IBKR via free ACH ($0), execute a `USD.ILS` Spot FX order (`0.002%`, `$2` min), and use one of IBKR's 2 free monthly withdrawals to send ILS to your Israeli bank.",
          "Issue virtual Mercury IO credit cards (1.5% unlimited cashback, no personal guarantee) dedicated strictly to USD-billed merchants (Anthropic, OpenAI, Cursor, AWS, Cloudflare, GitHub, US ads, US plugin tools).",
          "Block or avoid swiping any Mercury debit or IO card in ILS, EUR, or GBP (where Mercury charges a 3.0% FX fee) — pay ILS expenses from your Israeli account.",
        ],
        he: [
          "העבר דולרים מ-Mercury ל-IBKR ב-ACH חינם ($0), המר בפקודת `USD.ILS` בשער רציף (`0.002%`, מינימום `$2`), ומשוך שקלים לחשבון הישראלי (עד 2 משיכות חינם בחודש).",
          "הנפק כרטיסי Mercury IO וירטואליים (1.5% קאשבק) עבור ספקים המחייבים בדולרים בלבד (כלי AI, שרתי ענן, פרסום ותוכנה).",
          "אל תגהץ בכרטיס Mercury בשקלים או באירו (עמלת המרה של 3.0% מוחקת את הקאשבק וגורמת להפסד של 1.5%–3.0%).",
        ],
      },
      guardrails: {
        en: [
          "Do NOT use IBKR solely as a zero-holding currency pass-through conduit (triggers IBKR compliance warnings); pair naturally with Play 1 by holding rolling 4–13 week US T-Bills in IBKR and converting matured proceeds.",
          "Log every owner draw from the US LLC (`Mercury → Personal IBKR/IL Bank`) for mandatory IRS Form 5472 Part IV reporting.",
        ],
        he: [
          "אין להשתמש ב-IBKR כצינור המרת מט״ח בלבד ללא החזקת ניירות ערך (נוגד נהלי ציות של IBKR); שלב זאת טבעית עם מהלך 1 (החזקת T-Bills קצרים ב-IBKR).",
          "תעד כל משיכת בעלים מה-LLC לצורך דיווח החובה ב-IRS Form 5472.",
        ],
      },
      statutes: ["IRC §6038A / Form 5472 (Reportable Owner Distributions)", "ITO §91 / Foreign-Currency Lot Basis Tracking"],
      sources: [
        {
          label: "Interactive Brokers Spot Currency Commissions (0.20 bps = 0.002%, $2 Min)",
          statute: "IBKR Spot FX Schedule",
          url: "https://www.interactivebrokers.com/en/pricing/commissions-spot-currencies.php",
        },
        {
          label: "Interactive Brokers Withdrawals (2 Free Withdrawals / Calendar Month)",
          statute: "IBKR Withdrawal Schedule",
          url: "https://www.interactivebrokers.com/en/pricing/other-fees.php",
        },
        {
          label: "Mercury Pricing ($0 ACH & 3.0% Non-USD Card FX Fee)",
          statute: "Mercury Fee Schedule",
          url: "https://mercury.com/pricing",
        },
        {
          label: "Mercury IO Business Credit Card (1.5% Unlimited Cashback)",
          statute: "Mercury IO Terms",
          url: "https://mercury.com/credit",
        },
      ],
      annualGainIls,
      annualGainUsd,
      oneTimeRecoveryIls: 0,
      longTermCompoundedGainIls: r0(annualGainIls * ((1.07 ** 5 - 1) / 0.07)),
      metrics: {
        repatriationSavedUsd: corridor.annualSavedUsd,
        ibkrAnnualCorridorCostUsd: corridor.ibkrTotalCostUsd,
        mercuryIoCashbackUsd: ioCashbackUsd,
        nonUsdSwipeFeeAvoidedUsd: nonUsdJunkFxFeeUsd,
      },
    });
  }

  // ==========================================================================
  // PLAY 5: Music Royalty Foreign-Stream Split (IRC §862(a)(4)) + W-8BEN 10% & 1040-NR Refund
  // ==========================================================================
  {
    const mr = input.musicRoyalties;
    const grossRoyUsd = Math.max(0, mr?.annualGrossGlobalRoyaltiesUsd ?? 0);
    const usShare = Math.min(1, Math.max(0, mr?.usListenerShare ?? 0.4));
    const foreignShare = 1 - usShare;
    const actualWhtUsd = Math.max(0, mr?.actualUsTaxWithheldUsd ?? 0);

    const optimalUsWhtUsd = r2(grossRoyUsd * usShare * 0.1);
    const effectiveOptimalGlobalPct = grossRoyUsd > 0 ? (optimalUsWhtUsd / grossRoyUsd) * 100 : 0;
    const actualGlobalWhtPct = grossRoyUsd > 0 ? (actualWhtUsd / grossRoyUsd) * 100 : 0;

    const annualOverWithheldUsd = r2(Math.max(0, actualWhtUsd - optimalUsWhtUsd));
    const priorRecoverableUsd = r2(Math.max(0, mr?.recoverablePriorOverWithheldUsd ?? 0));
    const annualGainUsd = annualOverWithheldUsd;
    const annualGainIls = r0(annualGainUsd * fx);
    const oneTimeRecoveryIls = r0(priorRecoverableUsd * fx);
    const line5Bug = Boolean(mr?.w8benLine5HasIsraeliIdError);
    const triggered = annualOverWithheldUsd >= 10 || priorRecoverableUsd > 0 || line5Bug;

    allPlays.push({
      id: "music-royalty-862a4-split-w8ben",
      playNumber: 5,
      pillar: "us_treasury_rails",
      kind: "unclaimed_gain",
      triggered,
      priority: line5Bug || annualOverWithheldUsd >= 250 || priorRecoverableUsd >= 250 ? "P0" : "P1",
      title: {
        en: "Music Royalty Foreign-Stream Split (IRC §862(a)(4)) + W-8BEN 10% Fix & Form 1040-NR Refund",
        he: "פיצול תמלוגי מוזיקה מחוץ לארה״ב (IRC §862(a)(4)) + תיקון W-8BEN ל-10% והחזר מס ב-1040-NR",
      },
      promptHeadline: {
        en: `Cut US royalty withholding from ${actualGlobalWhtPct.toFixed(1)}% (${fmtUsd(actualWhtUsd)}) down to ${effectiveOptimalGlobalPct.toFixed(1)}% (${fmtUsd(optimalUsWhtUsd)}) via IRC §862(a)(4) non-US stream split + W-8BEN Art. 14(2)(a) to keep +${fmtUsd(annualGainUsd)}/yr (+${fmtIls(annualGainIls)}/yr)${priorRecoverableUsd > 0 ? ` and recover +${fmtUsd(priorRecoverableUsd)} (+${fmtIls(oneTimeRecoveryIls)}) of past over-withholding` : ""}.`,
        he: `הפחת ניכוי מס במקור בארה״ב מתמלוגים מ-${actualGlobalWhtPct.toFixed(1)}% ל-${effectiveOptimalGlobalPct.toFixed(1)}% בלבד (0% על האזנות מחוץ לארה״ב + 10% בארה״ב) לחיסכון של +${fmtUsd(annualGainUsd)} בשנה (+${fmtIls(annualGainIls)})${priorRecoverableUsd > 0 ? ` והחזר +${fmtUsd(priorRecoverableUsd)} מניכויי עבר` : ""}.`,
      },
      diagnosis: {
        en: `Under IRC §862(a)(4), ${Math.round(foreignShare * 100)}% of your streams (EU, UK, Israel, Japan) are foreign-source royalties exempt from US tax (0%), while the ${Math.round(usShare * 100)}% US-listener share caps at 10% under US–Israel Treaty Art. 14(2)(a) — yielding an effective ${effectiveOptimalGlobalPct.toFixed(1)}% global withholding rate, NOT 24% backup or 30% FDAP, and NOT 10% on 100% of global streams! Worse, Israel's ITA refuses Foreign Tax Credits on any over-withholding above the strict treaty/source obligation.${line5Bug ? " CRITICAL: Remove your Israeli ID from Form W-8BEN Line 5 (US SSN/ITIN) and place it ONLY on Line 6a (Foreign TIN) so payers don't reject the form into 24%/30% withholding!" : ""}`,
        he: `לפי IRC §862(a)(4), כ-${Math.round(foreignShare * 100)}% מההאזנות מחוץ לארה״ב פטורות לחלוטין ממס אמריקאי (0%), ועל ${Math.round(usShare * 100)}% ההאזנות מארה״ב חל רק 10% לפי סעיף 14(2)(א) לאמנה — ניכוי גלובלי אפקטיבי של ${effectiveOptimalGlobalPct.toFixed(1)}% בלבד! רשות המסים בישראל אינה מזכה ניכוי יתר שמעבר לחובת האמנה.${line5Bug ? " קריטי: מחק את מספר ת.ז. הישראלי משורה 5 ב-W-8BEN (המיועדת ל-SSN אמריקאי בלבד) והזן אותו בשורה 6a (Foreign TIN)!" : ""}`,
      },
      howToExecute: {
        en: [
          "Submit a clean personal Form W-8BEN to Too Lost, Symphonic, LabelGrid, ASCAP, and YouTube/AdSense: Line 1 = your personal name (beneficial owner of disregarded LLC), Line 5 = BLANK, Line 6a = 9-digit Israeli Mispar Zehut, Line 9 = Israel, Line 10 = Article 14(2)(a), 10% rate on US-source copyright royalties.",
          "Confirm each distributor applies territorial source splitting under IRC §862(a)(4) so 10% applies ONLY to US-listener streams (0% on non-US streams).",
          "Before March 15 following the tax year (before Form 1042-S closes), request a direct Chapter 3 withholding reimbursement/set-off from the distributor under 26 CFR §1.1461-2(a).",
          "After Form 1042-S is issued, claim any remaining over-withheld US tax by filing IRS Form 1040-NR (Schedule NEC + Schedule OI + Form 1042-S copy).",
        ],
        he: [
          "הגש טופס W-8BEN מתוקן לכל מפיץ (Too Lost, Symphonic, LabelGrid, ASCAP): שורה 1 = שמך האישי, שורה 5 = ריק לחלוטין, שורה 6a = ת.ז. ישראלית (9 ספרות), שורה 10 = סעיף 14(2)(א) לאמנה (10% על תמלוגי זכויות יוצרים ממקור אמריקאי).",
          "ודא מול המפיץ פיצול מקור גיאוגרפי לפי IRC §862(a)(4) כך שה-10% יחול רק על האזנות מארה״ב (0% על שאר העולם).",
          "לפני 15 במרץ (מועד סגירת 1042-S), דרוש מהמפיץ זיכוי/החזר ישיר בגין ניכוי יתר לפי 26 CFR §1.1461-2(a).",
          "לאחר הנפקת 1042-S, הגש דוח החזר IRS Form 1040-NR (כולל Schedule NEC ו-Schedule OI) להשבת ניכוי היתר.",
        ],
      },
      guardrails: {
        en: [
          "Never claim Foreign Tax Credit in Israel (Form 1324) for illegal/voluntary US over-withholding (30% FDAP or US tax withheld on non-US streams); ITA disallows excess WHT under ITO §204.",
          "If Form 1040-NR requires an ITIN and you lack one, attach Form W-7 with certified passport proof unless resolved upstream via pre–March 15 distributor set-off.",
        ],
        he: [
          "אל תדרוש זיכוי מס זר בישראל (טופס 1324) על ניכוי יתר מעבר ל-10% על זרמים מארה״ב; פקיד השומה פוסל ניכוי וולונטרי עודף.",
          "העדף תמיד קיזוז מול המפיץ לפני 15 במרץ לפי §1.1461-2 כדי לחסוך הליך ITIN / 1040-NR.",
        ],
      },
      statutes: [
        "IRC §861(a)(4) & §862(a)(4) (Geographic Place-of-Use Royalty Sourcing)",
        "US–Israel Income Tax Treaty Art. 14(2)(a) (10% Copyright Royalty Cap)",
        "26 CFR §1.1461-2(a) (Withholding Agent Reimbursement / Set-Off Before Mar 15)",
        "IRC §1441, §3406; IRS Form W-8BEN & Form 1040-NR",
      ],
      sources: [
        {
          label: "26 U.S. Code § 862(a)(4) — Foreign-Source Royalties",
          statute: "IRC §862(a)(4)",
          url: "https://www.law.cornell.edu/uscode/text/26/862",
        },
        {
          label: "US–Israel Income Tax Convention (Article 14 Royalties — 10%)",
          statute: "US–IL Treaty Art. 14(2)(a)",
          url: "https://www.irs.gov/pub/irs-trty/israel.pdf",
        },
        {
          label: "26 CFR § 1.1461-2 — Adjustments for Overwithholding of Tax",
          statute: "26 CFR §1.1461-2",
          url: "https://www.law.cornell.edu/cfr/text/26/1.1461-2",
        },
        {
          label: "IRS About Form W-8BEN",
          statute: "Form W-8BEN",
          url: "https://www.irs.gov/forms-pubs/about-form-w-8-ben",
        },
        {
          label: "IRS About Form 1040-NR (Schedule NEC / OI Refund)",
          statute: "Form 1040-NR",
          url: "https://www.irs.gov/forms-pubs/about-form-1040-nr",
        },
      ],
      annualGainIls,
      annualGainUsd,
      oneTimeRecoveryIls,
      longTermCompoundedGainIls: r0(oneTimeRecoveryIls + annualGainIls * ((1.07 ** 5 - 1) / 0.07)),
      metrics: {
        usListenerSharePct: r2(usShare * 100),
        actualGlobalWithholdingPct: r2(actualGlobalWhtPct),
        optimalGlobalWithholdingPct: r2(effectiveOptimalGlobalPct),
        optimalAnnualWithholdingUsd: optimalUsWhtUsd,
        annualOverWithheldUsd,
        recoverablePriorOverWithheldUsd: priorRecoverableUsd,
        w8benLine5BugDetected: line5Bug,
      },
    });
  }

  // ==========================================================================
  // PLAY 6: Shadow §17 Itemized vs. Osek Zair 30% Gatekeeper (+ §47A BTL Bonus)
  // ==========================================================================
  {
    const turnover = Math.max(0, input.books.domesticTurnoverIls);
    const booked17 = Math.max(0, input.books.bookedSection17ExpensesIls);
    const unclaimed17 = Math.max(0, input.books.unclaimedShadowSection17ExpensesIls ?? 0);
    const shadowTotalIls = booked17 + unclaimed17;
    const zairDeemed30Ils = turnover * 0.3;

    const liabZairIfAllowed = computeIlLiability(
      {
        domesticTurnoverIls: turnover,
        domesticExpensesIls: 0,
        foreignAttributedIls: foreignIls,
        zair: true,
        points: totalPoints,
        pensionIls: input.books.pensionDepositedIls ?? 0,
        khDeductionIls: khDedBooked,
      },
      R,
    );
    const liabShadowActual = computeIlLiability(
      {
        domesticTurnoverIls: turnover,
        domesticExpensesIls: shadowTotalIls,
        foreignAttributedIls: foreignIls,
        zair: false,
        points: totalPoints,
        pensionIls: input.books.pensionDepositedIls ?? 0,
        khDeductionIls: khDedBooked,
      },
      R,
    );

    const referenceLiab = (input.profile?.ilIncomeTaxTrack ?? "actual") === "osek-zair" && !zairDisqualified ? liabZairIfAllowed : actualBaseline;
    const annualGainIls = r0(Math.max(0, referenceLiab.total - liabShadowActual.total));
    const btlSavedIls = r0(Math.max(0, referenceLiab.bl + referenceLiab.health - (liabShadowActual.bl + liabShadowActual.health)));
    const incomeTaxSavedIls = r0(Math.max(0, referenceLiab.incomeTax - liabShadowActual.incomeTax));
    const triggered =
      annualGainIls > 100 && (shadowTotalIls > zairDeemed30Ils || (zairDisqualified && unclaimed17 > 0) || (!effectiveZairActive && unclaimed17 > 0));

    allPlays.push({
      id: "il-shadow-section17-vs-zair",
      playNumber: 6,
      pillar: "il_lifestyle_deductions",
      kind: "workflow_shift",
      triggered,
      priority: zairDisqualified && input.profile?.ilIncomeTaxTrack === "osek-zair" ? "P0" : "P1",
      title: {
        en: "Shadow ITO §17 Itemized Expenses vs. Osek Zair 30% Gatekeeper (+ §47A 52% Bituach Leumi Deduction)",
        he: "שומר הסף: הוצאות סעיף 17 בפועל מול מסלול עוסק זעיר 30% (+ ניכוי 52% ביטוח לאומי סעיף 47א)",
      },
      promptHeadline: {
        en: zairDisqualified
          ? `Foreign LLC ownership closes Osek Zair (ITO §87D) — claim your ${fmtIls(unclaimed17)} of untagged §17 shadow expenses + Box 030 (52% BTL) to save +${fmtIls(annualGainIls)}/yr (${fmtIls(btlSavedIls)} BTL + ${fmtIls(incomeTaxSavedIls)} Income Tax).`
          : `Your ${fmtIls(shadowTotalIls)} of eligible §17 expenses + §47A BTL deduction beats Osek Zair's ${fmtIls(zairDeemed30Ils)} (30%) by +${fmtIls(annualGainIls)}/yr in Bituach Leumi & Income Tax!`,
        he: zairDisqualified
          ? `החזקת ה-LLC הזרה חוסמת מסלול עוסק זעיר (סעיף 87ד) — דרוש ${fmtIls(unclaimed17)} הוצאות סעיף 17 שלא נדרשו + שדה 030 (52% בט״ל) וחסוך +${fmtIls(annualGainIls)} בשנה.`
          : `סך הוצאות סעיף 17 שלך (${fmtIls(shadowTotalIls)}) + ניכוי 52% בט״ל מנצחים את ה-30% הנורמטיבי (${fmtIls(zairDeemed30Ils)}) וחוסכים +${fmtIls(annualGainIls)} בשנה!`,
      },
      diagnosis: {
        en: `Even when your Israeli Income Tax is ₪0 under the Soldier Shield, Bituach Leumi + Health Tax still takes 7.70% (up to ₪92,436/yr) to 18.00% (above ₪92,436/yr) above the ₪41,304 minimum floor — AND Osek Zair forfeits the ITO §47A 52% Bituach Leumi deduction! Tracking shadow §17 receipts (${fmtIls(shadowTotalIls)} vs 30% deemed ${fmtIls(zairDeemed30Ils)}) saves ${fmtIls(btlSavedIls)} in BTL and ${fmtIls(incomeTaxSavedIls)} in Income Tax.`,
        he: `גם כשמס הכנסה הוא ₪0 בזכות נקודות חייל משוחרר, ביטוח לאומי ומס בריאות גובים 7.70% עד 18.00% מעל רצפת המינימום (₪41,304) — ומסלול עוסק זעיר אף מוותר על ניכוי 52% דמי בט״ל (סעיף 47א)! דרישת הוצאות בפועל חוסכת ${fmtIls(btlSavedIls)} בביטוח לאומי ו-${fmtIls(incomeTaxSavedIls)} במס הכנסה.`,
      },
      howToExecute: {
        en: [
          "Collect and attach valid tax invoices / receipts in your name for every software, cloud, hardware depreciation, home-studio utility, and mobile expense.",
          "File Form 1301 on the regular actual-expense track (Box 150 = net profit after §17 expenses; leave Osek Zair election unchecked; populate Box 030 with BTL paid by Dec 31).",
          "If currently registered as Income Tax File Type 44 (Osek Zair) while holding a 100% US LLC, notify Rehovot Assessing Office / transition on Form 1301 to standard itemized assessment.",
        ],
        he: [
          "אסוף ושייך קבלות/חשבוניות מס תקפות על שמך עבור כלל הוצאות התוכנה, הענן, פחת הציוד, הסטודיו הביתי והסלולר.",
          "הגש טופס 1301 במסלול הוצאות בפועל (שדה 150 = רווח נקי; ללא סימון עוסק זעיר; הזנת תשלומי בט״ל ששולמו עד 31.12 בשדה 030).",
          "אם תיק מס הכנסה רשום כסוג תיק 44 במקביל להחזקת LLC אמריקאית, עבור לשומה רגילה לפי סעיף 87ד.",
        ],
      },
      guardrails: {
        en: [
          "Voluntarily opting out of Osek Zair triggers a 3-tax-year re-entry lockout under ITO §87E (exitYear, exitYear+1, exitYear+2).",
          "ITA's online Form 1301 wizard blocks simultaneous Osek Zair 30% election and Box 030 Bituach Leumi deduction.",
        ],
        he: [
          "יציאה יזומה ממסלול עוסק זעיר נועלת חזרה למסלול למשך 3 שנות מס (סעיף 87ה).",
          "אשף טופס 1301 המקוון חוסם סימון עוסק זעיר במקביל לניכוי ביטוח לאומי בשדה 030.",
        ],
      },
      statutes: ["ITO §§17, 47A, 87B–87E", "National Insurance Law §345"],
      sources: [
        {
          label: "Israeli Income Tax Ordinance §§17, 47A, 87B–87E",
          statute: "ITO §§17, 87D",
          url: "https://he.wikisource.org/wiki/פקודת_מס_הכנסה",
        },
        {
          label: "ITA Notice 2025-000092 — Osek Zair Small-Business Reform",
          statute: "ITA Osek Zair Circular",
          url: "https://www.gov.il/BlobFolder/policy/represent-info-07122025-1/he/IncomeTax_represent-info-071225-1.pdf",
        },
        {
          label: "Bituach Leumi Self-Employed Contribution Rates (7.70% / 18.00%)",
          statute: "NII §345",
          url: "https://www.btl.gov.il/Insurance/Rates/Pages/לעצמאים.aspx",
        },
      ],
      annualGainIls,
      annualGainUsd: r2(annualGainIls / fx),
      oneTimeRecoveryIls: 0,
      longTermCompoundedGainIls: r0(annualGainIls * ((1.07 ** 5 - 1) / 0.07)),
      metrics: {
        shadowSection17TotalIls: r0(shadowTotalIls),
        deemedZair30PctIls: r0(zairDeemed30Ils),
        unclaimedShadowIls: r0(unclaimed17),
        btlSavedIls,
        incomeTaxSavedIls,
        zairDisqualifiedByForeignLlc: zairDisqualified,
      },
    });
  }

  // ==========================================================================
  // PLAY 7: Home DSP & Recording Studio Proportional Utility Claim (Safe 25%–33.3% vs Rent / Mas Shevach Traps!)
  // ==========================================================================
  {
    const hs = input.homeStudio;
    const studioRooms = Math.max(0, hs?.studioRooms ?? 0);
    const totalRooms = Math.max(1, hs?.totalRooms ?? 4);
    const roomShare = Math.min(0.5, studioRooms / totalRooms);

    const zeroVatPool = Math.max(0, hs?.annualZeroVatHouseholdIls ?? 0);
    const vatPoolGross = Math.max(0, hs?.annualVatBearingHouseholdGrossIls ?? 0);
    const embeddedVatInPool = (vatPoolGross * R.vatRate) / (1 + R.vatRate);
    const vatRecoveredIls = isMurshe ? roomShare * embeddedVatInPool : 0;
    const netHouseholdCostForIt = isMurshe ? roomShare * (zeroVatPool + (vatPoolGross - embeddedVatInPool)) : roomShare * (zeroVatPool + vatPoolGross);

    const studioRefreshmentsGross = Math.max(0, hs?.annualInStudioRefreshmentsIls ?? 0);
    const refreshmentsDeductibleIls = 0.8 * studioRefreshmentsGross;

    const totalSafeStudioDeductionIls = netHouseholdCostForIt + refreshmentsDeductibleIls;
    const taxAndBtlSaved = hs?.alreadyClaimedInBooks ? 0 : taxAndBtlSavedByActualExpense(totalSafeStudioDeductionIls);
    const annualGainIls = r0((hs?.alreadyClaimedInBooks ? 0 : vatRecoveredIls) + taxAndBtlSaved);

    const rentTrapIls = Math.max(0, hs?.attemptedResidentialRentDeductionIls ?? 0);
    const rentWithholdingPenaltyExposureIls = r0(rentTrapIls * 0.35);
    const deprTrapIls = Math.max(0, hs?.attemptedOwnedHomeDepreciationIls ?? 0);
    const trapDetected = rentTrapIls > 0 || deprTrapIls > 0;
    const triggered = (studioRooms > 0 && annualGainIls > 50) || trapDetected;

    allPlays.push({
      id: "il-home-studio-proportional",
      playNumber: 7,
      pillar: "il_lifestyle_deductions",
      kind: "workflow_shift",
      triggered,
      priority: trapDetected ? "P0" : "P1",
      title: {
        en: "Home DSP & Recording Studio Proportional Utility Claim (Safe 25%–33.3% + 80% Studio Refreshments, Blocking §164 Rent & §49B(2) Mas Shevach Traps)",
        he: "הכרה יחסית באולפן/סטודיו DSP ביתי (25%–33.3% חשבונות שוטפים + 80% כיבוד קל, תוך חסימת מלכודות שכ״ד §164 ומס שבח §49ב(2))",
      },
      promptHeadline: {
        en: `Claim ${(roomShare * 100).toFixed(1)}% (${studioRooms}/${totalRooms} rooms) of Arnona, Electricity, Water, Vaad Bait, Fiber, Insurance & Cleaning + 80% studio coffee (${fmtIls(totalSafeStudioDeductionIls)}/yr deduction) to keep +${fmtIls(annualGainIls)}/yr while strictly blocking residential rent & building depreciation traps.`,
        he: `דרוש ${(roomShare * 100).toFixed(1)}% (${studioRooms} מתוך ${totalRooms} חדרים) מארנונה, חשמל, מים, ועד בית, סיבים, ביטוח תכולה וניקיון + 80% קפה באולפן (${fmtIls(totalSafeStudioDeductionIls)} לשנה) לחיסכון של +${fmtIls(annualGainIls)} בשנה — ללא נגיעה בשכ״ד או בפחת מבנה!`,
      },
      diagnosis: {
        en: `Dedicating ${studioRooms} of ${totalRooms} rooms (${(roomShare * 100).toFixed(1)}%) as your primary DSP/recording studio turns ${fmtIls(totalSafeStudioDeductionIls)}/yr of personal household overhead + 80% in-studio refreshments into pre-tax §17 deductions${isMurshe ? ` plus ${fmtIls(vatRecoveredIls)}/yr of reclaimed input VAT` : ""}.${rentTrapIls > 0 ? ` DANGER: Blocking ${fmtIls(rentTrapIls)} residential rent claim — deducting home rent triggers a 35% ITO §164 withholding tax liability (${fmtIls(rentWithholdingPenaltyExposureIls)}) and breaches residential leases!` : ""}${deprTrapIls > 0 ? " DANGER: Blocking structural building depreciation — claiming 2%–4% building depreciation taints your apartment and destroys the proportional §49B(2) Land Appreciation Tax (מס שבח) exemption on sale!" : ""}`,
        he: `ייחוד חדר עבודה/אולפן (${(roomShare * 100).toFixed(1)}%) הופך ${fmtIls(totalSafeStudioDeductionIls)} בשנה מהוצאות הבית השוטפות ו-80% מכיבוד קל באולפן להוצאה מוכרת לפי סעיף 17${isMurshe ? ` בתוספת ${fmtIls(vatRecoveredIls)} החזר מע״מ תשומות` : ""}.${rentTrapIls > 0 ? ` אזהרה חמורה: חסמנו דרישת שכ״ד למגורים (${fmtIls(rentTrapIls)}) — ניכוי שכ״ד מחייב ניכוי מס במקור של 35% לפי סעיף 164 (${fmtIls(rentWithholdingPenaltyExposureIls)}) ומפר חוזה שכירות!` : ""}${deprTrapIls > 0 ? " אזהרה חמורה: חסמנו דרישת פחת מבנה — פחת על הדירה פוגע בפטור ממס שבח לדירת מגורים מזכה לפי סעיף 49ב(2)!" : ""}`,
      },
      howToExecute: {
        en: [
          `Keep your DSP workstation, audio interface, monitors, and instruments in a clearly delineated ${studioRooms}-room studio (${(roomShare * 100).toFixed(1)}% share) used as your regular place of business.`,
          "Save bi-monthly Electricity, Water, Arnona, Fiber Internet, Vaad Bait receipts, Home Contents Insurance policy, and studio cleaning invoices.",
          "Buy espresso beans/capsules, tea, fruit, and cookies for the home studio (80% deductible under Reg. 2(1)) instead of working in cafés (0% deductible under ITO §32(1)).",
          "Deduct ONLY running utility/municipal bills — leave residential rent and structural apartment depreciation at ₪0.",
        ],
        he: [
          `הגדר חדר ייעודי באולפן/סטודיו (${studioRooms} מתוך ${totalRooms} חדרים = ${(roomShare * 100).toFixed(1)}%) המשמש דרך קבע כמקום העסק העיקרי.`,
          "שמור חשבונות חשמל, מים, ארנונה, סיבים אופטיים, קבלות ועד בית, ביטוח תכולה וחשבוניות ניקיון.",
          "רכוש פולי קפה/קפסולות, תה, פירות ועוגיות לצריכה באולפן הביתי (80% מוכר לפי תקנה 2(1), לעומת 0% בבתי קפה!).",
          "דרוש אך ורק הוצאות אחזקה שוטפות — לעולם אל תדרוש שכר דירה למגורים או פחת שלד/מבנה על דירה בבעלותך.",
        ],
      },
      guardrails: {
        en: [
          "HARD GUARDRAIL #1 (Rented Apartment): NEVER deduct residential rent unless the lease explicitly permits commercial use AND your landlord holds an ITA withholding-exemption certificate; otherwise ITO §164 imposes a 35% withholding obligation on you and voids the landlord's ₪5,654/mo residential tax exemption.",
          "HARD GUARDRAIL #2 (Owned Apartment): NEVER claim 2%–4% structural building depreciation (or mortgage principal) on an owned home — doing so reclassifies that share out of 'qualifying residential apartment' (`דירת מגורים מזכה`) and destroys your proportional Land Appreciation Tax (`מס שבח`) exemption under Land Taxation Law §49B(2)!",
        ],
        he: [
          "כלל ברזל #1 (דירה שכורה): לעולם אל תדרוש הוצאת שכר דירה למגורים ללא חוזה עסקי ואישור פטור מניכוי במקור מהמשכיר — אחרת תחויב ב-35% ניכוי במקור לפי סעיף 164 ותפגע בפטור שכה״ד של בעל הדירה!",
          "כלל ברזל #2 (דירה בבעלות): לעולם אל תדרוש פחת מבנה (2%–4%) על דירת מגורים בבעלותך — הדבר שולל יחסית את הפטור ממס שבח במכירת הדירה לפי סעיף 49ב(2) לחוק מיסוי מקרקעין!",
        ],
      },
      statutes: [
        "ITO §§17, 31, 32(1), 164 (Withholding on Rent)",
        "Income Tax Regulations (Deduction of Certain Expenses) Reg. 2(1) (80% Refreshments)",
        "Land Taxation Law (שבח ורכישה) §49B(2) (Qualifying Residential Exemption)",
        "VAT Regulations Reg. 18(b)(2) (Mixed Input VAT)",
      ],
      sources: [
        {
          label: "Israeli Income Tax Ordinance §§17 & 164",
          statute: "ITO §§17, 164",
          url: "https://he.wikisource.org/wiki/פקודת_מס_הכנסה",
        },
        {
          label: "Income Tax Regulations (Deduction of Certain Expenses) — Reg. 2(1) Refreshments",
          statute: "Reg. 2(1)",
          url: "https://he.wikisource.org/wiki/תקנות_מס_הכנסה_(ניכוי_הוצאות_מסויימות)",
        },
        {
          label: "Land Taxation Law (Appreciation & Purchase) — §49B Residential Exemption",
          statute: "Land Tax Law §49B(2)",
          url: "https://he.wikisource.org/wiki/%D7%97%D7%95%D7%A7_%D7%9E%D7%99%D7%A1%D7%95%D7%99_%D7%9E%D7%A7%D7%A8%D7%A7%D7%A2%D7%99%D7%9F_(%D7%A9%D7%91%D7%97_%D7%95%D7%A8%D7%9B%D7%99%D7%A9%D7%94)",
        },
        {
          label: "Israeli VAT Regulations — Reg. 18(b)(2) Mixed Inputs",
          statute: "VAT Reg. 18(b)(2)",
          url: "https://he.wikisource.org/wiki/תקנות_מס_ערך_מוסף",
        },
      ],
      annualGainIls,
      annualGainUsd: r2(annualGainIls / fx),
      oneTimeRecoveryIls: 0,
      longTermCompoundedGainIls: r0(annualGainIls * ((1.07 ** 5 - 1) / 0.07)),
      metrics: {
        studioRoomSharePct: r2(roomShare * 100),
        safeHouseholdDeductionIls: r0(netHouseholdCostForIt),
        studioRefreshmentsDeductionIls: r0(refreshmentsDeductibleIls),
        totalSafeStudioDeductionIls: r0(totalSafeStudioDeductionIls),
        vatRecoveredIls: r0(vatRecoveredIls),
        rentWithholdingTrapBlocked: rentTrapIls > 0,
        rentWithholding35PctExposureIls: rentWithholdingPenaltyExposureIls,
        masShevachDepreciationTrapBlocked: deprTrapIls > 0,
      },
    });
  }

  // ==========================================================================
  // PLAY 8: Hardware & Audio Rig Accelerated Depreciation (33% / 15%) + Osek Murshe 18% Export VAT Refund
  // ==========================================================================
  {
    const hw = input.hardwareAndExportVat;
    const compGross = Math.max(0, hw?.computerHardwareGrossIls ?? 0);
    const audioGross = Math.max(0, hw?.studioElectronicsGrossIls ?? 0);
    const otherVatGross = Math.max(0, hw?.otherDomesticVatBearingExpensesGrossIls ?? 0);
    const totalVatGross = compGross + audioGross + otherVatGross;
    const monthsUsed = Math.min(12, Math.max(1, hw?.monthsInUseThisYear ?? 12));

    const exportShare = Math.min(1, Math.max(0, input.books.exportShareOfRevenue ?? (foreignIls > 0 ? 0.85 : 0)));
    const vatEmbeddedTotal = (totalVatGross * R.vatRate) / (1 + R.vatRate);
    const domesticNonExportTurnover = Math.max(0, input.books.domesticTurnoverIls * (1 - exportShare));
    const b2cOutputVatDrag = vatStatus === "osek-patur" ? (domesticNonExportTurnover * R.vatRate) / (1 + R.vatRate) : 0;
    const mursheExtraCost = hw?.incrementalMursheAnnualCostIls ?? 0;
    const netExportVatRefundUnlockedIls = vatStatus === "osek-patur" ? Math.max(0, vatEmbeddedTotal - b2cOutputVatDrag - mursheExtraCost) : 0;

    const useNetBasis = isMurshe || netExportVatRefundUnlockedIls > 0;
    const compBasis = useNetBasis ? compGross / (1 + R.vatRate) : compGross;
    const audioBasis = useNetBasis ? audioGross / (1 + R.vatRate) : audioGross;
    const annualDeprIls = (compBasis * 0.33 + audioBasis * 0.15) * (monthsUsed / 12);
    const deprTaxAndBtlSavedIls = hw?.alreadyClaimingDepreciation ? 0 : taxAndBtlSavedByActualExpense(annualDeprIls);

    const annualGainIls = r0(netExportVatRefundUnlockedIls + deprTaxAndBtlSavedIls);
    const triggered = totalVatGross > 0 && annualGainIls > 150;

    allPlays.push({
      id: "il-hardware-depr-murshe-export-vat",
      playNumber: 8,
      pillar: "il_lifestyle_deductions",
      kind: "unclaimed_gain",
      triggered,
      priority: netExportVatRefundUnlockedIls >= 1_500 ? "P0" : "P1",
      title: {
        en: "Hardware & Audio Rig Accelerated Depreciation (33% Macs/GPUs/Phones, 15% Studio Gear) + Osek Murshe 18% Export VAT Refund",
        he: "פחת מואץ על מחשוב וציוד אולפן (33% מחשבים/GPU/מכשירים, 15% אודיו) + החזר מע״מ 18% לעוסק מורשה מייצא",
      },
      promptHeadline: {
        en:
          vatStatus === "osek-patur" && netExportVatRefundUnlockedIls > 0
            ? `Stop swallowing 18% VAT as Osek Patur while exporting at 0% VAT — switch to Osek Murshe + log Form 1342 depreciation (33% computers / 15% audio) to recover +${fmtIls(annualGainIls)} (${fmtIls(netExportVatRefundUnlockedIls)} cash VAT refund + ${fmtIls(deprTaxAndBtlSavedIls)} tax/BTL shield).`
            : `Log ${fmtIls(annualDeprIls)}/yr of statutory Form 1342 depreciation (33% computers / 15% studio electronics) to cut Bituach Leumi & Income Tax by +${fmtIls(annualGainIls)}/yr.`,
        he:
          vatStatus === "osek-patur" && netExportVatRefundUnlockedIls > 0
            ? `הפסק לספוג 18% מע״מ כעוסק פטור בזמן שאתה מייצא ב-0% מע״מ — מעבר לעוסק מורשה + טופס פחת 1342 (33% מחשבים / 15% אודיו) מחזיר לכיסך +${fmtIls(annualGainIls)} (${fmtIls(netExportVatRefundUnlockedIls)} החזר מע״מ במזומן + ${fmtIls(deprTaxAndBtlSavedIls)} מס/בט״ל).`
            : `רשום פחת שנתי של ${fmtIls(annualDeprIls)} בטופס 1342 (33% מחשבים / 15% ציוד אולפן) וחסוך +${fmtIls(annualGainIls)} במס וביטוח לאומי.`,
      },
      diagnosis: {
        en: `Osek Patur bars 100% of input VAT recovery under VAT Law §41 — meaning you pay an invisible +18% surcharge (${fmtIls(vatEmbeddedTotal)}) on Israeli workstations, GPUs, monitors, test phones, and studio gear even though foreign software/plugin exports (Polar) and foreign royalties are 0%-rated under VAT Law §30(a)(5)! Registering as Osek Murshe unlocks full 18% cash VAT refunds from Ma'am while depreciating computers/test phones at 33%/yr and audio interfaces/monitors/synths at 15%/yr under ITO §21.`,
        he: `עוסק פטור חסום מניכוי מס תשומות (סעיף 41 לחוק מע״מ) ולכן סופג 18% מס (${fmtIls(vatEmbeddedTotal)}) על מחשבים, כרטיסי מסך, מסכים וציוד אולפן — למרות שייצוא תוכנה/פלאגינים לתושבי חוץ חייב במע״מ בשיעור אפס (סעיף 30(א)(5))! רישום כעוסק מורשה מזכה בהחזר מע״מ כספי מלא לצד פחת של 33% לשנה על מחשבים ו-15% על ציוד אלקטרוני/אודיו.`,
      },
      howToExecute: {
        en: [
          "If export revenue dominates and domestic B2C is minimal (or priced ex-VAT), file Form 821 at VAT to upgrade from Osek Patur (Type 20) to Osek Murshe BEFORE large hardware purchases (or reclaim pre-registration inventory/equipment inputs under VAT Law §40A with CPA review).",
          "Demand a tax invoice (`חשבונית מס`) in your business name AND verify a 9-digit Israel Invoice Allocation Number (`מספר הקצאה`) on every single invoice > ₪5,000 pre-VAT (effective June 1, 2026).",
          "Add each workstation, Mac, GPU, monitor, test phone (33% rate) and audio interface/monitor/synth (15% rate) to Fixed-Asset Depreciation Schedule Form 1342 (`טופס י״א`) prorated from the day put into service.",
        ],
        he: [
          "כאשר עיקר ההכנסות מיוצאות לחו״ל במע״מ 0% (סעיף 30(א)(5)), עבור ממעמד עוסק פטור לעוסק מורשה (טופס 821) לפני רכישות ציוד גדולות כדי לקבל החזרי מע״מ שוטפים לחשבון הבנק.",
          "דרוש חשבונית מס על שמך וודא קיום מספר הקצאה בן 9 ספרות בכל חשבונית מעל ₪5,000 לפני מע״מ (החל מ-1.6.2026).",
          "הוסף מחשבים, GPU, מסכים וטלפוני בדיקה (33% פחת) וציוד אודיו/כרטיסי קול/מוניטורים (15% פחת) לטופס י״א (1342) מיום הפעלתם.",
        ],
      },
      guardrails: {
        en: [
          "Missing a 9-digit Israel Invoice Allocation Number (`מספר הקצאה`) on an invoice > ₪5,000 pre-VAT (from June 1, 2026) legally blocks 100% of the 18% input VAT credit under VAT Law §38(a1).",
          "Input VAT must be claimed within 6 months of invoice issuance (extended only via formal amendment).",
        ],
        he: [
          "היעדר מספר הקצאה בחשבונית מעל ₪5,000 לפני מע״מ (מיוני 2026) שולל לחלוטין את ניכוי מע״מ התשומות לפי סעיף 38(א1)!",
          "יש לדרוש מע״מ תשומות בתוך 6 חודשים מתאריך הפקת החשבונית (סעיף 38(א)).",
        ],
      },
      statutes: [
        "ITO §21 & Income Tax (Depreciation) Rules 1941 (33% Computers, 15% Electronics)",
        "Israeli VAT Law §§30(a)(5) (0% Export), 38(a1) (₪5,000 Allocation Number), 41 (Osek Patur Input Bar)",
      ],
      sources: [
        {
          label: "Income Tax (Depreciation) Rules 1941 — 33% Computers & 15% Electronics",
          statute: "Depreciation Rules 1941",
          url: "https://he.wikisource.org/wiki/תקנות_מס_הכנסה_(פחת)",
        },
        {
          label: "Israeli Value Added Tax Law — §§30(a)(5), 38(a1), 41",
          statute: "VAT Law §§30(a)(5), 38",
          url: "https://he.wikisource.org/wiki/חוק_מס_ערך_מוסף",
        },
      ],
      annualGainIls,
      annualGainUsd: r2(annualGainIls / fx),
      oneTimeRecoveryIls: 0,
      longTermCompoundedGainIls: r0(annualGainIls * ((1.07 ** 5 - 1) / 0.07)),
      metrics: {
        embeddedVatTotalIls: r0(vatEmbeddedTotal),
        netExportVatRefundUnlockedIls: r0(netExportVatRefundUnlockedIls),
        annualDepreciationDeductionIls: r0(annualDeprIls),
        deprTaxAndBtlSavedIls: r0(deprTaxAndBtlSavedIls),
      },
    });
  }

  // ==========================================================================
  // PLAY 9: Mobile Phone >₪230/mo (₪2,760/yr) 100% Marginal Deductibility (Reg. 2B(c)(1))
  // ==========================================================================
  {
    const mob = input.mobile;
    const planGross = Math.max(0, (mob?.monthlyCellularPlanGrossIls ?? 0) * 12);
    const esim = Math.max(0, mob?.annualOverseasEsimIls ?? 0);
    const phoneGross = Math.max(0, mob?.smartphonePurchaseGrossIls ?? 0);
    const phoneAnnualDeprGross = phoneGross * 0.33;
    const repairsGross = Math.max(0, mob?.annualAccessoriesAndRepairsGrossIls ?? 0);

    const domesticVatBearingMobileGross = planGross + phoneAnnualDeprGross + repairsGross;
    const domesticPurchaseVatNow = isMurshe ? (((planGross + phoneGross + repairsGross) * R.vatRate) / (1 + R.vatRate)) * (2 / 3) : 0;
    const annualVatReclaimedOnPool = isMurshe ? ((domesticVatBearingMobileGross * R.vatRate) / (1 + R.vatRate)) * (2 / 3) : 0;

    const eAnnualForIt = domesticVatBearingMobileGross - annualVatReclaimedOnPool + esim;
    const calc = computeMobileDeductionIls(eAnnualForIt, R.mobileNonDeductibleCapIls);
    const alreadyClaimed = Math.max(0, mob?.alreadyClaimedMobileDeductionIls ?? 0);
    const incrementalDeduction = Math.max(0, calc.deductibleIls - alreadyClaimed);
    const itBtlSaved = taxAndBtlSavedByActualExpense(incrementalDeduction);
    const annualGainIls = r0(itBtlSaved + (alreadyClaimed > 0 ? 0 : domesticPurchaseVatNow));
    const triggered = eAnnualForIt > 0 && annualGainIls > 50;

    allPlays.push({
      id: "il-mobile-230-saturation",
      playNumber: 9,
      pillar: "il_lifestyle_deductions",
      kind: "workflow_shift",
      triggered,
      priority: "P2",
      title: {
        en: "Mobile Phone >₪230/mo (₪2,760/yr) 100% Marginal Deductibility (Reg. 2B(c)(1) + 66.67% Murshe VAT)",
        he: "תקרת שווי שימוש בסלולר (>₪230/חודש = 100% הכרה שולית לפי תקנה 2ב(ג)(1) + 66.67% מע״מ)",
      },
      promptHeadline: {
        en: `Pool cellular plan + overseas eSIMs + 33% smartphone depreciation (${fmtIls(eAnnualForIt)}/yr) under Reg. 2B(c)(1) — once past ₪2,760/yr (₪230/mo), the ₪1,380 private cap saturates and 100% of every extra shekel is deductible (+${fmtIls(annualGainIls)}/yr saved).`,
        he: `אחד חבילת סלולר + eSIM לחו״ל + 33% פחת מכשיר (${fmtIls(eAnnualForIt)} לשנה) — מעבר ל-₪2,760 בשנה (₪230/חודש) תקרת התיאום הפרטי (₪1,380) מתמלאת ו-100% מכל שקל נוסף מוכר במלואו (+${fmtIls(annualGainIls)} חיסכון)!`,
      },
      diagnosis: {
        en: `Most freelancers mistakenly think mobile expenses are capped at 50%. Statutory Reg. 2B(c)(1) actually caps the NON-DEDUCTIBLE private share at min(50% × E_annual, ₪1,380/yr), so Deductible = max(0.50 × E_annual, E_annual − 1,380)! At ${fmtIls(eAnnualForIt)}/yr, you deduct ${fmtIls(calc.deductibleIls)}/yr${calc.saturated100PctMarginal ? " (100% marginal deductibility unlocked!)" : ""}${isMurshe ? ` plus ${fmtIls(domesticPurchaseVatNow)} in 66.67% input VAT recovery` : ""}.`,
        he: `רבים טועים וחושבים שהוצאת סלולר מוגבלת ל-50% תמיד. בפועל תקנה 2ב(ג)(1) מגבילה את החלק הלא-מוכר ל-min(50%, ₪1,380 בשנה), ולכן המוכר הוא max(50%, הוצאה פחות ₪1,380)! מעל ₪2,760 בשנה כל שקל נוסף על מכשיר פיתוח/בדיקה או eSIM מוכר ב-100%.`,
      },
      howToExecute: {
        en: [
          "Put your primary mobile carrier invoice, AppleCare/repairs, overseas conference eSIMs (Airalo/Holafly), and smartphone purchase invoice in your name / business name.",
          "Pool 33% annual smartphone depreciation with cellular & eSIM bills into the single Reg. 2B(c)(1) formula `max(0.50 * E_annual, E_annual - 1380)`.",
          "If Osek Murshe, reclaim 66.67% (2/3) of the 18% VAT on domestic phone/plan tax invoices under VAT Reg. 18(b)(2).",
        ],
        he: [
          "העבר את חשבונית הסלולר, תיקונים/אביזרים, חבילות eSIM לנסיעות עסקיות וחשבונית רכישת המכשיר על שמך/שם העסק.",
          "אחד 33% פחת שנתי על המכשיר יחד עם חבילת התקשורת לנוסחת תקנה 2ב(ג)(1): `max(0.50 * E, E - 1380)`.",
          "כעוסק מורשה, דרוש 66.67% (2/3) ממע״מ התשומות בחשבוניות המס המקומיות לפי תקנה 18(ב)(2).",
        ],
      },
      guardrails: {
        en: [
          "Applies strictly to ONE mobile line used by the self-employed taxpayer (`Reg. 2B(c)(2)` disallows second/family lines unless used by a bona-fide employee).",
          "Does not apply on the Osek Zair 30% deemed-expense track.",
        ],
        he: [
          "חל על קו נייד אחד של העצמאי בלבד (תקנה 2ב(ג)(2) אוסרת ניכוי קווים נוספים של בני משפחה שאינם עובדים בעסק).",
          "לא רלוונטי אם נשארים במסלול עוסק זעיר 30%.",
        ],
      },
      statutes: ["Income Tax Regulations (Deduction of Certain Expenses) Reg. 2B(c)(1)–(2)", "VAT Regulations Reg. 18(b)(2) (66.67% Mixed Input VAT)"],
      sources: [
        {
          label: "Income Tax Regulations (Deduction of Certain Expenses) — Reg. 2B(c) Mobile Phone",
          statute: "Reg. 2B(c)(1)",
          url: "https://he.wikisource.org/wiki/תקנות_מס_הכנסה_(ניכוי_הוצאות_מסויימות)",
        },
        {
          label: "Israeli VAT Regulations — Reg. 18(b)(2)",
          statute: "VAT Reg. 18(b)(2)",
          url: "https://he.wikisource.org/wiki/תקנות_מס_ערך_מוסף",
        },
      ],
      annualGainIls,
      annualGainUsd: r2(annualGainIls / fx),
      oneTimeRecoveryIls: 0,
      longTermCompoundedGainIls: r0(annualGainIls * ((1.07 ** 5 - 1) / 0.07)),
      metrics: {
        consolidatedMobileCostIls: calc.annualCostIls,
        disallowedPrivateCapIls: calc.disallowedPrivateIls,
        deductibleMobileIls: calc.deductibleIls,
        saturatedAbove230PerMo: calc.saturated100PctMarginal,
        vatReclaimedIls: r0(domesticPurchaseVatNow),
      },
    });
  }

  // ==========================================================================
  // PLAY 10: Overseas Conference / Trade Show Per-Diem Hotel-Waiver Arbitrage (Reg. 2(2))
  // ==========================================================================
  {
    const trips = input.overseasTrips ?? [];
    const evals = trips.map((t) => ({ trip: t, res: evaluateOverseasPerDiemWaiver(t, R) }));
    const totalOptimalUsd = evals.reduce((s, x) => s + x.res.optimalDeductionUsd, 0);
    const totalWaiverExtraUsd = evals.reduce((s, x) => s + x.res.extraDeductionFromWaiverUsd, 0);
    const waiverTrips = evals.filter((x) => x.res.shouldWaiveHotelReceipt);

    const optimalDeductionIls = totalOptimalUsd * fx;
    const annualGainIls = r0(taxAndBtlSavedByActualExpense(optimalDeductionIls));
    const waiverBonusTaxSavedIls = r0(taxAndBtlSavedByActualExpense(totalWaiverExtraUsd * fx));
    const triggered = trips.length > 0 && totalOptimalUsd > 0;

    const firstWaiver = waiverTrips[0];
    allPlays.push({
      id: "il-overseas-perdiem-hotel-waiver",
      playNumber: 10,
      pillar: "il_lifestyle_deductions",
      kind: "workflow_shift",
      triggered,
      priority: waiverTrips.length > 0 ? "P1" : "P2",
      title: {
        en: "Overseas Conference Per-Diem & Hotel-Waiver Arbitrage (Reg. 2(2) — NAMM US $171/d vs ADC UK / ADE NL / Superbooth DE $214/d!)",
        he: "ארביטראז׳ אש״ל חו״ל וויתור קבלות לינה בכנסים מקצועיים (תקנה 2(2) — $171 בארה״ב / $214 בבריטניה, הולנד וגרמניה!)",
      },
      promptHeadline: {
        en: firstWaiver
          ? `Waive your $${firstWaiver.trip.hotelPerNightUsd}/night hotel receipt on "${firstWaiver.trip.name}" (< $${firstWaiver.res.hotelWaiverThresholdUsd} threshold) and claim the $${firstWaiver.res.perDiemNoHotelUsd}/day receipt-free per-diem for +${fmtUsd(totalWaiverExtraUsd)} extra deduction (${fmtUsd(totalOptimalUsd)} total trip deduction = +${fmtIls(annualGainIls)} tax/BTL saved)!`
          : `Claim ${fmtUsd(totalOptimalUsd)} (${fmtIls(optimalDeductionIls)}) in statutory Reg. 2(2) overseas conference flights, lodging & receipt-free per-diems (+25% boost in UK/NL/DE/JP) to save +${fmtIls(annualGainIls)} in tax & Bituach Leumi.`,
        he: firstWaiver
          ? `ותר על קבלת המלון ($${firstWaiver.trip.hotelPerNightUsd}/לילה < סף $${firstWaiver.res.hotelWaiverThresholdUsd}) בנסיעת "${firstWaiver.trip.name}" ודרוש אש״ל ללא קבלות של $${firstWaiver.res.perDiemNoHotelUsd} ליום לתוספת ניכוי של +${fmtUsd(totalWaiverExtraUsd)} (חיסכון מס ובט״ל כולל: +${fmtIls(annualGainIls)})!`
          : `דרוש ${fmtUsd(totalOptimalUsd)} (${fmtIls(optimalDeductionIls)}) בגין טיסות, לינה ואש״ל חו״ל ללא קבלות לפי תקנה 2(2) (+25% תוספת בבריטניה/הולנד/גרמניה/יפן) לחיסכון של +${fmtIls(annualGainIls)}.`,
      },
      diagnosis: {
        en: `2026 ITA Reg. 2(2) sets receipt-free overseas per-diem at $102/day WITH hotel ($171/day WITHOUT hotel; max $365/night) in standard countries (USA — NAMM), and boosts +25% to $128/day WITH hotel ($214/day WITHOUT hotel; max $456/night) in UK (ADC), Netherlands (ADE), Germany (Superbooth), France, Switzerland, Austria & Japan! Whenever lodging costs < $69/night (US) or < $86/night (UK/NL/DE) — e.g., staying with a friend/artist or split Airbnb — waiving the hotel receipt legally unlocks +$${firstWaiver ? firstWaiver.res.hotelWaiverThresholdUsd - firstWaiver.trip.hotelPerNightUsd : 86}/day in pure receipt-free deduction!`,
        he: `תקנות מס הכנסה לשנת 2026 מתירות אש״ל חו״ל ללא צורך בקבלות בסך $102 ליום עם לינה ($171 ללא קבלת לינה) בארה״ב (NAMM), ובתוספת 25% ל-$128 עם לינה ($214 ליום ללא קבלת לינה; תקרת מלון $456) בבריטניה (ADC), הולנד (ADE), גרמניה (Superbooth), צרפת, שווייץ, אוסטריה ויפן! בכל לילה שעלותו מתחת ל-$69 (ארה״ב) או $86 (אירופה המוגדלת), ויתור על קבלת הלינה מגדיל חוקית את ההוצאה המוכרת ללא קבלות כלל.`,
      },
      howToExecute: {
        en: [
          "Anchor every overseas trip around concrete business production: trade-show badge (NAMM, ADC, ADE, Superbooth), label/publisher meetings, studio co-writing sessions, or plugin demos.",
          "Log an Overseas Business Travel Report (`דוח נסיעה עסקית לחו״ל`) listing destination country, exact departure/return dates, business purpose, meeting contacts, flights, and per-diem calculation.",
          "For any trip/night where hotel < $69 (standard/US) or < $86 (+25% countries UK/NL/DE/FR/CH/AT/JP), omit the hotel receipt on Form 1301 working papers and apply the $171 / $214 no-lodging per-diem rate.",
          "Pay and invoice any personal vacation extension days or companion flights/rooms separately.",
        ],
        he: [
          "בסס כל נסיעה על פעילות עסקית מתועדת: כרטיס כנס מקצועי (NAMM, ADC, ADE, Superbooth), פגישות לייבל/מפיצים או סשנים באולפן.",
          "ערוך דוח נסיעה לחו״ל מסודר הכולל תאריכי יציאה וחזרה (כרטיסי עלייה למטוס), יעד, מטרת הנסיעה ופירוט ימי עסקים.",
          "כאשר הלינה זולה מ-$69 בארה״ב או מ-$86 במדינות התוספת (25%+), אל תדרוש את קבלת הלינה והפעל את תעריף האש״ל המוגדל ללא לינה ($171 / $214 ליום ללא צורך בקבלות מזון).",
          "הפרד לחלוטין חשבוניות של ימי חופשה פרטיים או של בת/בן זוג נלווים.",
        ],
      },
      guardrails: {
        en: [
          "Domestic Israeli meals (`אש״ל בארץ`) are 0% deductible under ITO §32(1); the receipt-free per-diem privilege applies strictly to documented business days abroad under Reg. 2(2).",
          "Economy/Premium Economy flights are 100% deductible on business days; Business Class is capped at 100% of full-fare Business Class on the same route.",
        ],
        he: [
          "ארוחות בארץ אינן מוכרות כלל (0% לפי סעיף 32(1)); קצובת האש״ל הפטורה מקבלות חלה אך ורק בימי שהייה עסקיים מתועדים בחו״ל לפי תקנה 2(2).",
          "שמור תמיד הזמנות לכנס, מיילים של פגישות וכרטיסי עלייה למטוס להוכחת הקשר העסקי.",
        ],
      },
      statutes: ["Income Tax Regulations (Deduction of Certain Expenses) Reg. 2(2) (Overseas Travel & +25% Country List)", "ITO §§17 & 31"],
      sources: [
        {
          label: "Income Tax Regulations (Deduction of Certain Expenses) — Reg. 2(2) Foreign Travel",
          statute: "Reg. 2(2)",
          url: "https://he.wikisource.org/wiki/תקנות_מס_הכנסה_(ניכוי_הוצאות_מסויימות)",
        },
        {
          label: "2026 Official Israeli Overseas Business Travel USD Caps Schedule",
          statute: "ITA 2026 USD Travel Table",
          url: "https://hr.technion.ac.il/wp-content/uploads/2026/02/הוצאות-מוכרות-בנסיעה-לחול-2026.pdf",
        },
      ],
      annualGainIls,
      annualGainUsd: r2(annualGainIls / fx),
      oneTimeRecoveryIls: 0,
      longTermCompoundedGainIls: r0(annualGainIls * ((1.07 ** 5 - 1) / 0.07)),
      metrics: {
        tripsEvaluated: trips.length,
        hotelWaiverTripsCount: waiverTrips.length,
        totalOptimalDeductionUsd: r2(totalOptimalUsd),
        extraDeductionFromWaiverUsd: r2(totalWaiverExtraUsd),
        waiverBonusTaxSavedIls,
      },
    });
  }

  // ==========================================================================
  // PLAY 11: E-Bike / Rav-Kav (100% / 15% Depr + 66.7% VAT) vs Class L3 Scooter vs Private Car
  // ==========================================================================
  {
    const mobMode = input.mobility;
    const carPurchaseGross = Math.max(0, mobMode?.vehiclePurchaseGrossIls ?? 0);
    const carRunningGross = Math.max(0, mobMode?.annualVehicleRunningGrossIls ?? 0);
    const ebikeGross = Math.max(0, mobMode?.ebikePurchaseGrossIls ?? 0);
    const taxiTransitIls = Math.max(0, mobMode?.annualBusinessTaxiAndTransitIls ?? 0);
    const hasOdometer = mobMode?.hasStartEndOdometerLog ?? true;

    const carRunningVat = isMurshe ? ((carRunningGross * R.vatRate) / (1 + R.vatRate)) * (2 / 3) : 0;
    const carDeprPool = carPurchaseGross * 0.15 + (carRunningGross - carRunningVat);
    const carItDeductible = hasOdometer ? 0.45 * carDeprPool : 0;

    const l3PurchaseVat = isMurshe ? ((carPurchaseGross * R.vatRate) / (1 + R.vatRate)) * (2 / 3) : 0;
    const l3RunningVat = carRunningVat;
    const l3ItDeductible = 0.25 * ((carPurchaseGross - l3PurchaseVat) * 0.15 + (carRunningGross - l3RunningVat));

    const ebikeVat = isMurshe ? ((ebikeGross * R.vatRate) / (1 + R.vatRate)) * (2 / 3) : 0;
    const ebikeDeprIt = (ebikeGross - ebikeVat) * 0.15;
    const ebikeAndTransitItDeductible = ebikeDeprIt + taxiTransitIls;

    let annualGainIls = 0;
    if (mobMode) {
      if (mobMode.currentMode === "private-car" && !hasOdometer) {
        annualGainIls = r0(taxAndBtlSavedByActualExpense(0.45 * carDeprPool));
      } else if (mobMode.currentMode === "unclaimed") {
        annualGainIls = r0(ebikeVat + taxAndBtlSavedByActualExpense(ebikeAndTransitItDeductible));
      } else if (mobMode.currentMode === "private-car" && (ebikeGross > 0 || taxiTransitIls > 0 || carPurchaseGross > 0)) {
        const l3Advantage = Math.max(0, l3PurchaseVat - taxAndBtlSavedByActualExpense(Math.max(0, carItDeductible - l3ItDeductible)));
        const ebikeBenefit = ebikeVat + taxAndBtlSavedByActualExpense(ebikeAndTransitItDeductible);
        annualGainIls = r0(Math.max(l3Advantage, ebikeBenefit));
      } else {
        annualGainIls = r0(ebikeVat + taxAndBtlSavedByActualExpense(ebikeAndTransitItDeductible));
      }
    }
    const triggered = Boolean(mobMode) && (annualGainIls > 50 || (mobMode?.currentMode === "private-car" && !hasOdometer));

    allPlays.push({
      id: "il-mobility-ebike-l3-car",
      playNumber: 11,
      pillar: "il_lifestyle_deductions",
      kind: "workflow_shift",
      triggered,
      priority: mobMode?.currentMode === "private-car" && !hasOdometer ? "P0" : "P2",
      title: {
        en: "Urban Mobility Arbitrage: E-Bike / Taxi (100% IT / 15% Depr + 66.7% VAT) vs Class L3 Scooter (66.7% Purchase VAT, 25% IT) vs Private Car (0% Purchase VAT, 45% IT)",
        he: "ארביטראז׳ תחבורה: אופניים חשמליים/מוניות (100% הוצאה + 66.7% מע״מ) מול קטנוע L3 (66.7% מע״מ רכישה, 25% מס) מול רכב פרטי (0% מע״מ רכישה, 45% מס)",
      },
      promptHeadline: {
        en:
          mobMode?.currentMode === "private-car" && !hasOdometer
            ? `URGENT: Missing Jan 1 / Dec 31 odometer log forfeits 100% of your private-car deduction (${fmtIls(0.45 * carDeprPool)}) under Vehicle Reg. 6 — log readings now to protect +${fmtIls(annualGainIls)}/yr!`
            : `Optimize studio/client mobility across E-Bike + Taxi (100% §17 deductible, 66.7% VAT) vs L3 Scooter (66.7% purchase VAT) vs M1 Car (0% purchase VAT, 45% IT) for +${fmtIls(annualGainIls)}/yr in tax, BTL & VAT recovery.`,
        he:
          mobMode?.currentMode === "private-car" && !hasOdometer
            ? `דחוף: היעדר רישום מד אוץ ב-1.1 וב-31.12 פוסל 100% מהוצאות הרכב לפי תקנה 6 — תעד קריאת מונה והגן על +${fmtIls(annualGainIls)} בשנה!`
            : `תכנן תחבורה עסקית חכמה (אופניים חשמליים ומוניות ב-100% הכרה מול קטנוע L3 עם 66.7% מע״מ רכישה מול רכב פרטי ב-0% מע״מ רכישה) לרווח של +${fmtIls(annualGainIls)}.`,
      },
      diagnosis: {
        en: `Israel's Vehicle Regulations punish private M1 cars: 0% purchase VAT recovery (VAT Reg. 14) and a 45% income-tax cap (0% without Jan 1 & Dec 31 odometer readings!). By contrast, an E-Bike + Gett/Yango/train from your home studio to client/session errands sits OUTSIDE the Vehicle Regs (100% §17 expense / 15% annual depreciation + 66.67% Murshe VAT), while a Class L3 scooter unlocks 66.67% purchase VAT recovery despite its 25% income-tax cap.`,
        he: `תקנות הרכב קונסות רכב פרטי (M1): 0% החזר מע״מ ברכישה (תקנה 14) ותקרת הכרה של 45% במס הכנסה (ו-0% ללא תיעוד מונה ב-1.1 ו-31.12!). לעומת זאת, אופניים חשמליים ונסיעות מוניות/רכבת מהסטודיו הביתי לפגישות אינם כפופים לתקנות הרכב (100% הכרה לפי סעיף 17 / 15% פחת + 66.67% מע״מ למורשה), וקטנוע L3 מזכה ב-66.67% מע״מ כבר ברכישה.`,
      },
      howToExecute: {
        en: [
          "When your home studio is your primary place of business, tag Gett/Yango/taxi/rail trips to external studios, video shoots, accountants, or gear pickups under §17 business travel (keep electronic taxi-meter invoices for VAT Law §38).",
          "Capitalize a dedicated business E-Bike at 15%/yr depreciation (66.67% input VAT for Murshe) without triggering the 45%/25% Vehicle Regulations haircut.",
          "If operating a private M1 car, photograph the dashboard odometer on January 1 and December 31 every tax year as mandated by Vehicle Reg. 6.",
        ],
        he: [
          "כאשר הסטודיו הביתי הוא מרכז העסק, סווג מוניות (Gett/Yango) ורכבות לאולפנים חיצוניים, צילומים ולקוחות כהוצאה עסקית ב-100% (שמור חשבונית מונה אלקטרוני למע״מ).",
          "הפחת אופניים חשמליים לנסיעות עסקיות ב-15% פחת שנתי (+ 66.67% מע״מ לעוסק מורשה) מחוץ לתקנות הרכב.",
          "אם יש ברשותך רכב פרטי בעסק, צלם ותעד קריאת מד אוץ ב-1 בינואר וב-31 בדצמבר מדי שנה כתנאי הכרחי להכרה ב-45% (תקנה 6).",
        ],
      },
      guardrails: {
        en: [
          "Commuting between a home and a separate regular external office is non-deductible under ITO §32(1); trips from a bona-fide home studio to client/vendor sites ARE deductible.",
          "Without start-of-year and end-of-year odometer readings recorded in the annual return, ITA disallows 100% of M1 car expenses under Vehicle Reg. 6.",
        ],
        he: [
          "נסיעה יומית מהבית למשרד חיצוני קבוע אינה מוכרת לפי סעיף 32(1), אך נסיעות מאולפן ביתי קבוע ללקוחות/ספקים מוכרות במלואן.",
          "ללא רישום קריאת מונה בתחילת השנה ובסופה בדוח השנתי, 100% מהוצאות הרכב נפסלות לפי תקנה 6.",
        ],
      },
      statutes: [
        "Income Tax Regulations (Deduction of Vehicle Expenses) 1995 Regs. 1, 2, 6",
        "VAT Regulations Regs. 14 & 18(b)(2); VAT Law §38 (Taxi Meter)",
        "ITO §§17, 21, 32(1)",
      ],
      sources: [
        {
          label: "Income Tax Regulations (Deduction of Vehicle Expenses) — M1 45% vs L3 25% & Reg. 6 Odometer",
          statute: "Vehicle Regs 1995",
          url: "https://he.wikisource.org/wiki/תקנות_מס_הכנסה_(ניכוי_הוצאות_רכב)",
        },
        {
          label: "Israeli VAT Regulations — Reg. 14 Private Car Purchase Bar & Reg. 18(b)(2)",
          statute: "VAT Regs. 14, 18",
          url: "https://he.wikisource.org/wiki/תקנות_מס_ערך_מוסף",
        },
      ],
      annualGainIls,
      annualGainUsd: r2(annualGainIls / fx),
      oneTimeRecoveryIls: 0,
      longTermCompoundedGainIls: r0(annualGainIls * ((1.07 ** 5 - 1) / 0.07)),
      metrics: {
        carDeductibleIls: r0(carItDeductible),
        l3PurchaseVatRecoveredIls: r0(l3PurchaseVat),
        l3DeductibleIls: r0(l3ItDeductible),
        ebikeAndTransitDeductibleIls: r0(ebikeAndTransitItDeductible),
        odometerComplianceOk: hasOdometer,
      },
    });
  }

  // ==========================================================================
  // PLAY 12: Keren Hishtalmut ₪20,566/yr Forever-0%-CGT Wrapper + ₪83,641 Gemel vs. Blocking Voluntary Pension Lockup Below ₪112,191!
  // ==========================================================================
  {
    const profit = baseLiability.business;
    const insideZeroTaxShield = baseLiability.taxable <= zeroTaxCeilingIls && baseLiability.incomeTax === 0;
    const currentPension = Math.max(0, input.books.pensionDepositedIls ?? 0);
    const excessVoluntaryPensionLockedIls = insideZeroTaxShield ? Math.max(0, currentPension - mandatoryPensionFloorIls) : 0;

    const currentKh = Math.max(0, input.books.kerenHishtalmutDepositedIls ?? 0);
    const khRoomTo20566Ils = Math.max(0, R.khCgtExemptCeilingIls - currentKh);
    const maxDedKhNow = R.khDeductPct * Math.min(profit, R.khIncomeCapIls);
    const addDedKh = Math.max(0, maxDedKhNow - Math.min(currentKh, maxDedKhNow));

    const withFullKhLiab = computeIlLiability(
      {
        domesticTurnoverIls: input.books.domesticTurnoverIls,
        domesticExpensesIls: input.books.bookedSection17ExpensesIls,
        foreignAttributedIls: foreignIls,
        zair: effectiveZairActive,
        points: totalPoints,
        pensionIls: insideZeroTaxShield ? mandatoryPensionFloorIls : currentPension,
        khDeductionIls: khDedBooked + addDedKh,
      },
      R,
    );
    const immediateTaxSavedByKhIls = Math.max(0, r0(baseLiability.total - withFullKhLiab.total));

    const singleCohort20YrCgtSavedIls = khRoomTo20566Ils * ((1 + 0.09) ** 20 - 1) * 0.25;
    const threeYearSoldierKhShieldIls = R.khCgtExemptCeilingIls * 3 * ((1 + 0.09) ** 20 - 1) * 0.25;

    const currentGemel = Math.max(0, input.books.kupatGemelLeHashkaaDepositedIls ?? 0);
    const gemelRoomIls = Math.max(0, R.gemelLeHashkaaCeilingIls - currentGemel);

    const year1TaxFreeAlphaIls = khRoomTo20566Ils * 0.09 * 0.25;
    const annualGainIls = r0(immediateTaxSavedByKhIls + year1TaxFreeAlphaIls);
    const longTermCompoundedGainIls = r0(
      Math.max(singleCohort20YrCgtSavedIls, khRoomTo20566Ils > 0 ? threeYearSoldierKhShieldIls * (khRoomTo20566Ils / R.khCgtExemptCeilingIls) : 0),
    );
    const triggered = profit > 0 && (khRoomTo20566Ils > 100 || excessVoluntaryPensionLockedIls > 100);

    allPlays.push({
      id: "il-soldier-kh-forever-0cgt-vs-pension",
      playNumber: 12,
      pillar: "soldier_wrappers_grants",
      kind: "unclaimed_gain",
      triggered,
      priority: insideZeroTaxShield && (khRoomTo20566Ils >= 5_000 || excessVoluntaryPensionLockedIls > 0) ? "P0" : "P1",
      title: {
        en: "Max ₪20,566/yr Keren Hishtalmut Forever-0%-CGT Wrapper + ₪83,641 Gemel LeHashka'a (Blocking Voluntary Pension Lockup Below ₪112,191 Soldier Shield!)",
        he: "מקסום ₪20,566/שנה בקרן השתלמות (פטור נצחי מ-25% מס רווחי הון) + ₪83,641 גמל להשקעה (וחסימת נעילת פנסיה התנדבותית מתחת למגן החייל ₪112,191!)",
      },
      promptHeadline: {
        en: insideZeroTaxShield
          ? `Your taxable profit (${fmtIls(baseLiability.taxable)}) sits inside your ${fmtIls(zeroTaxCeilingIls)} 0%-Tax Soldier Shield (${totalPoints} pts) — DO NOT lock voluntary pension above your ${fmtIls(mandatoryPensionFloorIls)} mandatory floor (saves ₪0 tax until age 67!); instead fund ${fmtIls(khRoomTo20566Ils)} into an S&P 500 / IRA Keren Hishtalmut before Dec 31 for +${fmtIls(longTermCompoundedGainIls)} in permanent 0%-CGT wealth!`
          : `Deposit ${fmtIls(khRoomTo20566Ils)} before Dec 31 to max your ₪20,566 Keren Hishtalmut ceiling — saves +${fmtIls(immediateTaxSavedByKhIls)} tax now and shields +${fmtIls(longTermCompoundedGainIls)} in permanent 0% Capital Gains Tax!`,
        he: insideZeroTaxShield
          ? `הרווח החייב שלך (${fmtIls(baseLiability.taxable)}) נמצא מתחת לתקרת 0% המס של חייל משוחרר (${fmtIls(zeroTaxCeilingIls)}) — אל תנעל שקל בפנסיה מעל חובת החוק (${fmtIls(mandatoryPensionFloorIls)}, חיסכון מס ₪0 עד גיל 67!); הפקד ${fmtIls(khRoomTo20566Ils)} לקרן השתלמות מחקה S&P 500 לפני 31.12 למגן מס רווחי הון נצחי בשווי +${fmtIls(longTermCompoundedGainIls)}!`
          : `הפקד ${fmtIls(khRoomTo20566Ils)} עד 31.12 לתקרת ₪20,566 בקרן השתלמות — חיסכון מיידי של +${fmtIls(immediateTaxSavedByKhIls)} ופטור נצחי ממס רווחי הון בשווי +${fmtIls(longTermCompoundedGainIls)}!`,
      },
      diagnosis: {
        en: `With ${totalPoints} credit points (${basePts} resident + ${r2(soldierPts)} discharged soldier under ITO §39A = ${fmtIls(totalPoints * R.pointValueIls)} credit), your Israeli Income Tax is ₪0 all the way to ${fmtIls(zeroTaxCeilingIls)}/yr! Standard robo-advisors blindly push 16.5% pension deposits, but non-refundable §45A credits save ₪0 at 0% tax while locking your cash until age 67 (35% early-withdrawal penalty!). By contrast, every active Osek can deposit the full ₪20,566/yr into Keren Hishtalmut regardless of how small profit is — backdating the 6-year seniority clock to Jan 31 of this year and making 100% of S&P 500 / IRA gains tax-free FOREVER under ITO §9(16B) (worth ~₪71k across the 3 soldier years), plus up to ₪83,641/yr in liquid Kupat Gemel LeHashka'a.`,
        he: `עם ${totalPoints} נקודות זיכוי (${fmtIls(totalPoints * R.pointValueIls)} זיכוי מס), מס ההכנסה שלך מתאפס לחלוטין עד הכנסה חייבת של ${fmtIls(zeroTaxCeilingIls)}! הפקדה התנדבותית לפנסיה מעל רצפת החובה (${fmtIls(mandatoryPensionFloorIls)}, מקסימום ₪14,044) מעניקה ₪0 הטבת מס הכנסה ונועלת את הונך עד גיל 67. לעומת זאת, כל עוסק פעיל רשאי להפקיד ₪20,566 בשנה לקרן השתלמות ללא תלות בגובה הרווח — הוותק נספר רטרואקטיבית מסוף ינואר וכל הרווחים פטורים ב-100% ממס רווחי הון לנצח (סעיף 9(16ב)).`,
      },
      howToExecute: {
        en: [
          `Cap your ${taxYear} pension contribution strictly at the statutory self-employed extension-order floor (${fmtIls(mandatoryPensionFloorIls)}, max ₪14,044/yr) while taxable income stays ≤ ${fmtIls(zeroTaxCeilingIls)}.`,
          `Wire ${fmtIls(khRoomTo20566Ils)} (bringing ${taxYear} total to ₪20,566) into a low-fee (~0.3%–0.6%) S&P 500 or self-directed IRA Keren Hishtalmut so it settles BEFORE December 31 — locking in retroactive Jan 31, ${taxYear} seniority!`,
          "Do NOT withdraw at year 6 unless needed: after 6 years the fund stays 100% liquid AND every future year of compounding remains 0%-CGT forever (or borrow against it at ~Prime - 0.5%).",
          `Route overflow liquid ILS savings (up to ${fmtIls(gemelRoomIls)} remaining under the ₪83,641 ${taxYear} CPI cap) into Kupat Gemel LeHashka'a for tax-free internal track rebalancing and 100% anytime liquidity.`,
        ],
        he: [
          `הגבל את הפקדת הפנסיה לשנת ${taxYear} למינימום הפנסיה חובה לעצמאים בלבד (${fmtIls(mandatoryPensionFloorIls)}, תקרת חובה מרבית ₪14,044) כל עוד הכנסתך מתחת ל-${fmtIls(zeroTaxCeilingIls)}.`,
          `העבר ${fmtIls(khRoomTo20566Ils)} (להשלמת תקרת ₪20,566) לקרן השתלמות במסלול S&P 500 או IRA בדמי ניהול נמוכים לפני 31 בדצמבר — הוותק ייחשב רטרואקטיבית מ-31 בינואר ${taxYear}!`,
          "אל תמשוך בתום 6 השנים אם אינך זקוק למזומן: הקרן נותרת נזילה ב-100% וממשיכה לצבור ריבית דריבית בפטור נצחי מ-25% מס רווחי הון.",
          `נתב עודפי חיסכון נזילים (עד ${fmtIls(gemelRoomIls)} מתוך תקרת ₪83,641 ל-2026) לקופת גמל להשקעה לדחיית מס במעבר בין מסלולים ונזילות מלאה.`,
        ],
      },
      guardrails: {
        en: [
          "Keren Hishtalmut for a self-employed individual requires an active Osek registration at the time of deposit and wire settlement inside the fund by Dec 31 (allow 3–5 business days before Dec 31).",
          "Mandatory self-employed pension (`צו הרחבה לפנסיה חובה לעצמאים`) still applies above half the minimum threshold unless exempt by age (<21) or <6 months from initial Osek opening — never skip the mandatory floor (`max ₪14,044`), only block voluntary top-ups while in the 0% bracket.",
        ],
        he: [
          "הפקדה לקרן השתלמות כעצמאי מחייבת תיק עוסק פעיל וקליטת הכסף בקרן עד 31.12 (מומלץ להעביר לפחות 3–5 ימי עסקים מראש).",
          "אין לדלג על הפקדת החובה לפנסיה לעצמאים (עד ₪14,044 בשנה למי שחייב לפי חוק) כדי להימנע מקנסות של ₪500 — חוסמים רק הפקדה התנדבותית עודפת כשאין מס הכנסה לקזז.",
        ],
      },
      statutes: [
        "ITO §9(16B) (0% CGT Keren Hishtalmut up to ₪20,566/yr) & §17(5A) (4.5% Deduction)",
        "ITO §39A (36-Month Discharged Soldier Credit Points)",
        "ITO §§45A & 47; Self-Employed Mandatory Pension Law (4.45% / 12.55%, max ₪14,044)",
        "Supervision of Financial Services (Provident Funds) Law — Kupat Gemel LeHashka'a (₪83,641 Cap)",
      ],
      sources: [
        {
          label: "KolZchut — Self-Employed Keren Hishtalmut (₪20,566 0%-CGT Ceiling & Jan 31 Seniority)",
          statute: "ITO §§9(16B), 17(5A)",
          url: "https://www.kolzchut.org.il/he/%D7%A7%D7%A8%D7%9F_%D7%94%D7%A9%D7%AA%D7%9C%D7%9E%D7%95%D7%AA_%D7%9C%D7%A2%D7%95%D7%91%D7%93_%D7%A2%D7%A6%D7%9E%D7%90%D7%99",
        },
        {
          label: "KolZchut — Kupat Gemel LeHashka'a (Liquid Tax-Deferred Investment Wrapper)",
          statute: "Provident Funds Law Am. 15",
          url: "https://www.kolzchut.org.il/he/%D7%A7%D7%95%D7%A4%D7%AA_%D7%92%D7%9E%D7%9C_%D7%9C%D7%94%D7%A9%D7%A7%D7%A2%D7%94",
        },
        {
          label: "Israeli Income Tax Ordinance — §§9(16B), 39A, 45A, 47",
          statute: "ITO §§9(16B), 39A",
          url: "https://he.wikisource.org/wiki/פקודת_מס_הכנסה",
        },
      ],
      annualGainIls,
      annualGainUsd: r2(annualGainIls / fx),
      oneTimeRecoveryIls: r0(excessVoluntaryPensionLockedIls),
      longTermCompoundedGainIls,
      metrics: {
        zeroTaxSoldierCeilingIls: zeroTaxCeilingIls,
        insideZeroTaxSoldierShield: insideZeroTaxShield,
        mandatoryPensionFloorIls,
        excessVoluntaryPensionBlockedIls: r0(excessVoluntaryPensionLockedIls),
        khRemainingTo20566Ils: r0(khRoomTo20566Ils),
        gemelRemainingTo83641Ils: r0(gemelRoomIls),
        threeYearSoldierKh0CgtShieldIls: r0(threeYearSoldierKhShieldIls),
      },
    });
  }

  // ==========================================================================
  // PLAY 13: Expiring 0%-Bracket December Cash-Timing Flip & Form 1324 §205A 5-Year CPI-Linked FTC Carryforward
  // ==========================================================================
  {
    const timing = input.yearEndTiming;
    const taxableNow = baseLiability.taxable;
    const headroomUnderZeroTaxIls = Math.max(0, zeroTaxCeilingIls - taxableNow);
    const excessAboveZeroTaxIls = Math.max(0, taxableNow - zeroTaxCeilingIls);

    const pullableIls = Math.max(0, timing?.pullableDecemberPayoutsIls ?? 0);
    const prepayableIls = Math.max(0, timing?.prepayableAnnualExpensesIls ?? 0);
    const futureMarginalIt = timing?.expectedFutureMarginalIncomeTaxRate ?? 0.14;

    const optimalPullIls = Math.min(pullableIls, headroomUnderZeroTaxIls);
    const pullTaxSavedIls = soldierPts > 0 ? optimalPullIls * futureMarginalIt : 0;

    const optimalPrepayIls = excessAboveZeroTaxIls > 0 ? prepayableIls : 0;
    const prepayTaxSavedIls = optimalPrepayIls > 0 ? taxAndBtlSavedByActualExpense(optimalPrepayIls) : 0;

    const grossRoyUsd = Math.max(0, input.musicRoyalties?.annualGrossGlobalRoyaltiesUsd ?? 0);
    const usShare = Math.min(1, Math.max(0, input.musicRoyalties?.usListenerShare ?? 0.4));
    const actualUsWhtUsd = Math.max(0, input.musicRoyalties?.actualUsTaxWithheldUsd ?? 0);
    const creditableUsRoyaltyWhtIls = Math.min(actualUsWhtUsd, grossRoyUsd * usShare * 0.1) * fx;
    const royShareOfTaxable = taxableNow > 0 ? Math.min(1, (grossRoyUsd * fx) / taxableNow) : 0;
    const absorbedFtcIls = Math.min(creditableUsRoyaltyWhtIls, baseLiability.incomeTax * royShareOfTaxable);
    const unabsorbedCarryforwardFtcIls = Math.max(0, creditableUsRoyaltyWhtIls - absorbedFtcIls);
    const ftcAtRiskIfForm1324OmittedIls = !(timing?.form1324LoggedForCarryforward ?? false) ? r0(unabsorbedCarryforwardFtcIls) : 0;

    const annualGainIls = r0(pullTaxSavedIls + prepayTaxSavedIls);
    const oneTimeRecoveryIls = ftcAtRiskIfForm1324OmittedIls;
    const triggered =
      (soldierPts > 0 && headroomUnderZeroTaxIls > 1_000 && pullableIls > 0) ||
      (excessAboveZeroTaxIls > 0 && prepayableIls > 0) ||
      ftcAtRiskIfForm1324OmittedIls > 20;

    const modePull = taxableNow <= zeroTaxCeilingIls;
    allPlays.push({
      id: "il-december-cash-flip-1324-ftc",
      playNumber: 13,
      pillar: "soldier_wrappers_grants",
      kind: "workflow_shift",
      triggered,
      priority: ftcAtRiskIfForm1324OmittedIls > 0 || annualGainIls >= 1_500 ? "P1" : "P2",
      title: {
        en: "Expiring 0%-Bracket December Cash-Timing Flip & Form 1324 (ITO §205A) 5-Year CPI-Linked FTC Carryforward",
        he: "היפוך תזמון מזומן לדצמבר מול פקיעת נקודות החייל + נעילת עודף זיכוי מס זר ל-5 שנים צמוד מדד בטופס 1324 (סעיף 205א)",
      },
      promptHeadline: {
        en: modePull
          ? `You have ${fmtIls(headroomUnderZeroTaxIls)} of expiring 0%-tax Soldier Shield headroom before Dec 31 (drops to ${fmtIls(postSoldierZeroTaxCeilingIls)} after Feb 2028!) — pull ${fmtIls(optimalPullIls)} of payouts into December to save +${fmtIls(annualGainIls)} AND file Form 1324 to bank +${fmtIls(unabsorbedCarryforwardFtcIls)} of CPI-linked US FTC carryforward!`
          : `Taxable income exceeds your ${fmtIls(zeroTaxCeilingIls)} 0%-tax ceiling by ${fmtIls(excessAboveZeroTaxIls)} — pre-pay ${fmtIls(optimalPrepayIls)} of annual AI/cloud/SaaS bills before Dec 31 to save +${fmtIls(annualGainIls)} right now!`,
        he: modePull
          ? `נותרו לך ${fmtIls(headroomUnderZeroTaxIls)} בתקרת 0% המס של חייל משוחרר לפני 31.12 (הצונחת ל-${fmtIls(postSoldierZeroTaxCeilingIls)} אחרי פברואר 2028!) — הקדם משיכות בסך ${fmtIls(optimalPullIls)} לדצמבר (+${fmtIls(annualGainIls)}) והגש טופס 1324 לשמירת +${fmtIls(unabsorbedCarryforwardFtcIls)} זיכוי מס זר צמוד מדד ל-5 שנים!`
          : `חרגת מתקרת ה-0% (${fmtIls(zeroTaxCeilingIls)}) ב-${fmtIls(excessAboveZeroTaxIls)} — הקדם תשלומים שנתיים ל-AI/ענן/תוכנה בסך ${fmtIls(optimalPrepayIls)} לפני 31.12 וחסוך +${fmtIls(annualGainIls)}!`,
      },
      diagnosis: {
        en: `Conventional tax advice says 'defer income to January', which is BACKWARDS during your 2026–2027 IDF Soldier Shield! Your 0% tax ceiling is ${fmtIls(zeroTaxCeilingIls)} today, but collapses to ${fmtIls(postSoldierZeroTaxCeilingIls)} once your 36-month §39A window ends after Feb 2028. Simultaneously, because your Israeli tax is ₪0 today, your valid 10% US royalty withholding (${fmtIls(creditableUsRoyaltyWhtIls)}) cannot be absorbed this year — if you skip Appendix 1324 on Form 1301, that credit vanishes instead of compounding CPI-linked for 5 years under ITO §205A to offset your 2028–2031 taxes!`,
        he: `העצה הקלאסית "לדחות הכנסות לינואר" הפוכה לחלוטין בשנות מגן החייל המשוחרר (2026–2027)! תקרת ה-0% שלך עומדת היום על ${fmtIls(zeroTaxCeilingIls)}, אך צונחת ל-${fmtIls(postSoldierZeroTaxCeilingIls)} לאחר פברואר 2028. בנוסף, מאחר שמס ההכנסה בישראל כרגע ₪0, המס האמריקאי שנוכה כדין (10%, ${fmtIls(creditableUsRoyaltyWhtIls)}) אינו מנוצל השנה — חובה לדווח עליו בנספח 1324 כדי להעבירו 5 שנים קדימה צמוד למדד (סעיף 205א)!`,
      },
      howToExecute: {
        en: [
          modePull
            ? `Trigger pending Polar, distributor, and client payouts (${fmtIls(optimalPullIls)}) so cash lands BEFORE Dec 31, absorbing your expiring ${fmtIls(headroomUnderZeroTaxIls)} 0%-tax bracket.`
            : `Switch monthly AI/dev subscriptions (Anthropic, Cursor, GitHub, Cloudflare, domains) to annual billing and pay BEFORE Dec 31 (${fmtIls(optimalPrepayIls)}) to deduct against your active tax bracket.`,
          "Pay Q4 Bituach Leumi advances on or before Dec 31 (Form 672 if adjusting) so the 52% ITO §47A cash-basis deduction lands in this year's Box 030.",
          `Attach Form 1324 (Foreign Income & Foreign Tax Credit Appendix) to Form 1301 reporting ${fmtIls(creditableUsRoyaltyWhtIls)} of 10% US treaty withholding on your royalty basket and carrying forward ${fmtIls(unabsorbedCarryforwardFtcIls)} CPI-linked under ITO §205A.`,
        ],
        he: [
          modePull
            ? `בצע משיכה יזומה של יתרות Polar, מפיצי מוזיקה ולקוחות (${fmtIls(optimalPullIls)}) כך שייקלטו בחשבון לפני 31.12 בתוך מדרגת ה-0%.`
            : `העבר מנויי תוכנה/AI/ענן לתשלום שנתי מראש לפני 31.12 (${fmtIls(optimalPrepayIls)}) להקטנת המדרגה השולית השנה.`,
          "שלם מקדמות ביטוח לאומי (כולל עדכון טופס 672 במידת הצורך) לפני 31.12 כדי לנצל ניכוי 52% לפי סעיף 47א על בסיס מזומן בשדה 030.",
          `צרף נספח 1324 לדוח 1301 גם כשמס ההכנסה ₪0 כדי לקבע יתרת זיכוי מס זר של ${fmtIls(unabsorbedCarryforwardFtcIls)} הצמודה למדד ל-5 השנים הבאות (סעיף 205א).`,
        ],
      },
      guardrails: {
        en: [
          "Constructive receipt applies: funds unconditionally settled into your Mercury/Stripe balance count when received there, not when wired to Israel; never backdate invoices.",
          "ITO §205A 5-year FTC carryforward stays strictly inside its statutory basket (royalty FTC offsets future foreign royalty tax) and requires Form 1042-S documentation.",
        ],
        he: [
          "מועד ההכרה בבסיס מזומן הוא קבלת הכסף בחשבון העסקי (כולל Mercury), לא מועד ההעברה לישראל; לעולם אין לתארך חשבוניות לאחור.",
          "עודף זיכוי מס זר לפי סעיף 205א נשמר לפי סלים (תמלוגים מול תמלוגים) ל-5 שנות מס ומחייב שמירת טופס 1042-S.",
        ],
      },
      statutes: [
        "ITO §39A (36-Month Discharged Soldier Window)",
        "ITO §§204 & 205A (5-Year CPI-Linked Foreign Tax Credit Carryforward on Form 1324)",
        "ITO §47A (Dec 31 Cash-Basis Bituach Leumi Deduction)",
      ],
      sources: [
        {
          label: "Israeli Income Tax Ordinance — §§39A, 47A, 204, 205A",
          statute: "ITO §§39A, 205A",
          url: "https://he.wikisource.org/wiki/פקודת_מס_הכנסה",
        },
        {
          label: "US–Israel Tax Treaty Article 26 — Relief from Double Taxation (FTC)",
          statute: "US–IL Treaty Art. 26",
          url: "https://www.irs.gov/pub/irs-trty/israel.pdf",
        },
      ],
      annualGainIls,
      annualGainUsd: r2(annualGainIls / fx),
      oneTimeRecoveryIls,
      longTermCompoundedGainIls: r0(oneTimeRecoveryIls * 1.15 + annualGainIls * 2),
      metrics: {
        zeroTaxCeilingNowIls: zeroTaxCeilingIls,
        postSoldierZeroTaxCeilingIls,
        headroomUnderZeroTaxIls: r0(headroomUnderZeroTaxIls),
        excessAboveZeroTaxIls: r0(excessAboveZeroTaxIls),
        unabsorbedCarryforwardFtcIls: r0(unabsorbedCarryforwardFtcIls),
        direction: modePull ? "pull_into_december" : "prepay_expenses_before_dec31",
      },
    });
  }

  // ==========================================================================
  // PLAY 14: IIA Tnufa 80% up to ₪200,000 Solo Grant + ~$100.9k Israeli 12% Preferred Tech Ltd Crossover (Blocking US C-Corp IRC §174 Trap!)
  // ==========================================================================
  {
    const ge = input.grantsAndEntity;
    const hasDeepTech = ge?.hasNovelDeepTechRd ?? true;
    const priorRev = ge?.priorYearRevenueIls ?? 26_305;
    const raised = ge?.totalFundingRaisedIls ?? 0;
    const tnufaEligible = hasDeepTech && priorRev <= 300_000 && raised <= 3_000_000 && !(ge?.alreadyAppliedTnufa ?? false);
    const rdBudgetIls = Math.min(250_000, Math.max(0, ge?.plannedRdBudgetIls ?? 250_000));
    const tnufaGrantIls = tnufaEligible ? r0(rdBudgetIls * 0.8) : 0;

    // Full distributed take-home comparison (12% corp + 20% div vs personal tax + BTL) -> exact ~$100.9k / ~₪363k crossover!
    const crossoverIls = solvePreferredTechLtdCrossover({
      points: totalPoints,
      R,
      isDevelopmentAreaA: input.profile?.isDevelopmentAreaA ?? false,
      distributeAllDividends: true,
    });
    const crossoverUsd = r0(crossoverIls / fx);

    const combinedProfitIls = baseLiability.business;
    const abovePreferredTechCrossover = combinedProfitIls > crossoverIls;
    const preferredCorpRate = input.profile?.isDevelopmentAreaA ? R.preferredTechCorpRatePeriphery : R.preferredTechCorpRateCenter;
    const integratedDistributedRate = 1 - (1 - preferredCorpRate) * (1 - R.preferredTechDivRate); // 29.6% Center
    const preferredLtdAnnualSavingIls = abovePreferredTechCrossover
      ? r0(
          Math.max(
            0,
            baseLiability.total +
              R.osekAnnualOverheadIls -
              (Math.max(0, combinedProfitIls - R.ltdAnnualOverheadIls) * integratedDistributedRate + R.ltdAnnualOverheadIls),
          ),
        )
      : 0;

    const foreignRdSpendUsd = Math.max(0, ge?.annualIsraeliRdSpendUsd ?? 0);
    const year1Allowed174Usd = foreignRdSpendUsd / 30;
    const disallowedPhantom174ProfitUsd = foreignRdSpendUsd - year1Allowed174Usd;
    const section174ExtraUsCorpTaxUsd = r2(disallowedPhantom174ProfitUsd * 0.21);
    const section174TrapSavedIls = ge?.consideringUsCCorpElection ? r0(section174ExtraUsCorpTaxUsd * fx) : 0;

    const annualGainIls = r0(preferredLtdAnnualSavingIls + section174TrapSavedIls);
    const oneTimeRecoveryIls = tnufaGrantIls;
    const triggered = tnufaEligible || abovePreferredTechCrossover || Boolean(ge?.consideringUsCCorpElection);

    allPlays.push({
      id: "il-tnufa-grant-preferred-tech-ltd-vs-174",
      playNumber: 14,
      pillar: "soldier_wrappers_grants",
      kind: "unclaimed_gain",
      triggered,
      priority: ge?.consideringUsCCorpElection || tnufaGrantIls >= 100_000 || abovePreferredTechCrossover ? "P0" : "P1",
      title: {
        en: "IIA Tnufa 80% Solo Grant (Up to ₪200,000 Non-Dilutive) + ~$100.9k Israeli 12% Preferred Tech Ltd Crossover (Blocking US C-Corp IRC §174 15-Year R&D Trap!)",
        he: "מענק תנופה של רשות החדשנות ליזם יחיד (80% עד ₪200,000 ללא דילול) + נקודת מעבר לחברה טכנולוגית מועדפת ב-12% (וחסימת מלכודת US C-Corp IRC §174!)",
      },
      promptHeadline: {
        en: `${tnufaEligible ? `Apply as a solo individual (no Ltd needed!) for an 80% IIA Tnufa R&D grant worth up to +${fmtIls(tnufaGrantIls)} cash; ` : ""}${abovePreferredTechCrossover ? `your profit (${fmtIls(combinedProfitIls)}) crossed the ${fmtIls(crossoverIls)} (${fmtUsd(crossoverUsd)}) threshold where an Israeli 12% Preferred Tech Ltd saves +${fmtIls(preferredLtdAnnualSavingIls)}/yr; ` : `stay Disregarded LLC + Osek until profit crosses ${fmtIls(crossoverIls)} (${fmtUsd(crossoverUsd)}); `}and NEVER elect US C-Corp (avoids ${fmtUsd(section174ExtraUsCorpTaxUsd)} in Year-1 IRC §174 phantom R&D tax!).`,
        he: `${tnufaEligible ? `הגש בקשה כיזם יחיד (ללא צורך בפתיחת חברה בע״מ!) למענק תנופה של רשות החדשנות בשיעור 80% עד +${fmtIls(tnufaGrantIls)}; ` : ""}${abovePreferredTechCrossover ? `הרווח שלך חצה את רף ה-${fmtIls(crossoverIls)} (${fmtUsd(crossoverUsd)}) למעבר לחברה בע״מ במסלול מפעל טכנולוגי מועדף (12% מס חברות, חיסכון +${fmtIls(preferredLtdAnnualSavingIls)}/שנה); ` : `הישאר במבנה LLC שקופה + עוסק עד חציית רווח של ${fmtIls(crossoverIls)} (${fmtUsd(crossoverUsd)}); `}ולעולם אל תבחר סיווג US C-Corp (חוסם מס פנטום הרסני לפי IRC §174)!`,
      },
      diagnosis: {
        en: `1) Israel Innovation Authority's Ideation (Tnufa — Startup Fund 7A) grants 80% up to ₪200,000 (on a ₪250,000 R&D prototype/IP/marketing-validation budget) to solo Israeli entrepreneurs WITHOUT requiring Ltd incorporation or taking 1% of equity! 2) Mathematically, Disregarded US LLC + Osek beats incorporating until annual profit hits ${fmtIls(crossoverIls)} (~${fmtUsd(crossoverUsd)}), where an Israeli Preferred Technological Enterprise Ltd (12% corporate tax + 20% dividend, 0% BTL on dividends) takes the lead. 3) Electing US C-Corp (Form 8832) while writing code in Israel is fatal: even after July 2025 OBBBA §174A restored domestic US R&D expensing, IRC §174 STILL forces 15-year amortization (only 3.33% Year-1 deduction!) on ALL foreign R&D performed in Israel — creating ${fmtUsd(disallowedPhantom174ProfitUsd)} of phantom US corporate profit taxed at 21% (${fmtUsd(section174ExtraUsCorpTaxUsd)}) plus ITO §1 / §75B1 Israeli corporate residency exposure!`,
        he: `1) מסלול תנופה של רשות החדשנות מעניק 80% מענק כספי עד ₪200,000 (מתוך תקציב מו״פ של ₪250,000 לאב-טיפוס, פטנטים וקבלני משנה) ליזם יחיד ללא הקמת חברה בע״מ וללא דילול מניות! 2) מתמטית, מבנה עוסק + LLC שקופה מנצח עד רווח שנתי של ${fmtIls(crossoverIls)} (~${fmtUsd(crossoverUsd)}), שמעליו חברה ישראלית כמפעל טכנולוגי מועדף (12% מס חברות במרכז / 7.5% באזור פיתוח א׳ + 20% דיבידנד) חוסכת עשרות אלפי שקלים. 3) בחירה ב-US C-Corp למפתח שכותב קוד מישראל גוררת הפסד קטסטרופלי: גם אחרי תיקון יולי 2025 (§174A למו״פ אמריקאי), מו״פ המבוצע מחוץ לארה״ב עדיין ננעל להפחתה על פני 15 שנה לפי IRC §174 (רק 3.33% הוצאה בשנה הראשונה!) ויוצר מס חברות של 21% על רווח מדומה שלא קיים!`,
      },
      howToExecute: {
        en: [
          "Submit an IIA Tnufa application online as an individual Israeli entrepreneur (`יזם יחיד`) for novel audio DSP / AI architecture R&D (subcontractors, acoustic/DSP consultants, cloud compute, patent filing, overseas trade-show validation; 80% grant up to ₪200,000).",
          `Keep your US Wyoming LLC strictly Disregarded (default single-member classification — do NOT file Form 8832 C-Corp election) while annual profit is below ${fmtIls(crossoverIls)} (${fmtUsd(crossoverUsd)}).`,
          `Once recurring software export profit permanently exceeds ${fmtIls(crossoverIls)}/yr, incorporate an Israeli Ltd qualifying as a Preferred Technological Enterprise (Capital Investments Law §51 — 12% corporate tax + 20% dividend) to compound surplus at 12%.`,
        ],
        he: [
          "הגש בקשה מקוונת למסלול תנופה ברשות החדשנות כיזם יחיד עבור מו״פ טכנולוגי חדשני (פיתוח אלגוריתמיקת DSP/AI, יועצים, מחשוב ענן, רישום קניין רוחני ותערוכות בחו״ל — 80% מענק עד ₪200,000).",
          `שמור על ה-LLC בארה״ב כישות שקופה (Disregarded Entity — אל תגיש Form 8832 לסיווג C-Corp) כל עוד הרווח השנתי מתחת ל-${fmtIls(crossoverIls)} (${fmtUsd(crossoverUsd)}).`,
          `כאשר רווחי ייצוא התוכנה חוצים באופן יציב ${fmtIls(crossoverIls)} בשנה, הקם חברה בע״מ ישראלית במסלול מפעל טכנולוגי מועדף (12% מס חברות + 20% דיבידנד לפי חוק עידוד השקעות הון).`,
        ],
      },
      guardrails: {
        en: [
          "HARD IIA IP GUARDRAIL: Any R&D intellectual property funded by an Israel Innovation Authority Tnufa grant MUST remain owned in Israel (by you personally or an Israeli Ltd) — NEVER assign IIA-funded DSP IP to your US LLC without prior IIA approval & redemption buyout (criminal/heavy financial penalties under the Innovation Law)!",
          "Tnufa funds cover approved prototype subcontractors, cloud/equipment, patents, and exhibitions — NOT personal salary for the solo entrepreneur; modest ~3% royalties apply ONLY if commercial revenue is generated from the funded IP.",
        ],
        he: [
          "כלל ברזל לקניין רוחני (רשות החדשנות): ידע וקניין רוחני שפותחו במימון מענק תנופה חייבים להישאר בבעלות ישראלית (שלך או של חברה ישראלית) — אסור בתכלית האיסור להמחות/להעביר IP ממומן ל-LLC האמריקאית ללא אישור מראש ותשלום פדיון לרשות החדשנות!",
          "כספי תנופה מממנים קבלני משנה, ענן, חומרים, פטנטים ותערוכות (לא שכר יזם לעצמו), והחזר התמלוגים (~3%) חל רק במידה והמוצר מצליח מסחרית.",
        ],
      },
      statutes: [
        "Israel Innovation Authority Incentive Track 7A (Tnufa Ideation Program) & Innovation Law 5744-1984",
        "Law for the Encouragement of Capital Investments §51 (12% Preferred Technological Enterprise + 20% Dividend)",
        "IRC §174 vs §174A (15-Year Foreign R&D Amortization Trap on Non-US Code)",
        "ITO §§1 (Management & Control) & 75B1 (Foreign Occupational Company)",
      ],
      sources: [
        {
          label: "Israel Innovation Authority — Ideation (Tnufa) Incentive Program (80% up to ₪200,000)",
          statute: "IIA Track 7A (Tnufa)",
          url: "https://innovationisrael.org.il/en/programs/ideation-tnufa-incentive-program/",
        },
        {
          label: "Law for the Encouragement of Capital Investments (מפעל טכנולוגי מועדף 12%)",
          statute: "Capital Investments Law §51",
          url: "https://he.wikisource.org/wiki/%D7%97%D7%95%D7%A7_%D7%9C%D7%A2%D7%99%D7%93%D7%95%D7%93_%D7%94%D7%A9%D7%A7%D7%A2%D7%95%D7%AA_%D7%94%D7%95%D7%9F",
        },
        {
          label: "26 U.S. Code § 174 — 15-Year Amortization of Foreign Research & Experimental Expenditures",
          statute: "IRC §174",
          url: "https://www.law.cornell.edu/uscode/text/26/174",
        },
      ],
      annualGainIls,
      annualGainUsd: r2(annualGainIls / fx),
      oneTimeRecoveryIls,
      longTermCompoundedGainIls: r0(oneTimeRecoveryIls + annualGainIls * ((1.08 ** 5 - 1) / 0.08)),
      metrics: {
        tnufaEligible,
        tnufaMaxGrantIls: tnufaGrantIls,
        preferredTechLtdCrossoverIls: crossoverIls,
        preferredTechLtdCrossoverUsd: crossoverUsd,
        abovePreferredTechCrossover,
        section174Year1AllowedPct: 3.33,
        section174PhantomProfitUsd: r2(disallowedPhantom174ProfitUsd),
        section174ExtraUsCorpTaxUsd,
      },
    });
  }

  const priorityRank: Readonly<Record<MoneySaucePriority, number>> = { P0: 0, P1: 1, P2: 2 };
  const plays = allPlays
    .filter((p) => p.triggered)
    .sort((a, b) => {
      const pr = priorityRank[a.priority] - priorityRank[b.priority];
      if (pr !== 0) return pr;
      const scoreA = a.annualGainIls + a.oneTimeRecoveryIls * 0.5 + a.longTermCompoundedGainIls * 0.1;
      const scoreB = b.annualGainIls + b.oneTimeRecoveryIls * 0.5 + b.longTermCompoundedGainIls * 0.1;
      return scoreB - scoreA;
    });

  const annualGainIls = plays.reduce((s, p) => s + p.annualGainIls, 0);
  const annualGainUsd = r2(annualGainIls / fx);
  const oneTimeRecoveryIls = plays.reduce((s, p) => s + p.oneTimeRecoveryIls, 0);
  const longTermCompoundedGainIls = plays.reduce((s, p) => s + p.longTermCompoundedGainIls, 0);

  return {
    asOfDate,
    taxYear,
    fxIlsPerUsd: fx,
    taxSnapshot,
    plays,
    allPlays,
    totals: {
      triggeredCount: plays.length,
      annualGainIls,
      annualGainUsd,
      oneTimeRecoveryIls,
      longTermCompoundedGainIls,
    },
  };
}
