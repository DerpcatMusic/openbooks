// Dynamic Real-Time Tax-Reserve Auto-Sweep Engine (ILS + USD).
// Computes cumulative YTD required tax ring-fencing and exact incremental reserve sweeps on every incoming payout `P_t`:
//   IncrementalReserve_t = max(0, ProjectedAnnualLiability(YTD + P_t) - YTD_Paid - YTD_Reserved) + OutputVAT_t - CreditableWithholding_t
// Breaks liability down across ilIncomeTax, bituachLeumi, ilVat, mandatoryPension, usWithholdingCredit, and stateAnnualFees.

const r2 = (n: number) => Math.round(n * 100) / 100 + 0;

export interface TaxReserveBuckets {
  /** Israeli progressive Income Tax + surtax after credit points (before foreign tax credit). */
  ilIncomeTax: number;
  /** Israeli Bituach Leumi + Health Insurance self-employed contributions. */
  bituachLeumi: number;
  /** Net Israeli Output VAT less reclaimable Input VAT. */
  ilVat: number;
  /** Mandatory self-employed pension deposit obligation (החוק לפנסיה חובה לעצמאים). */
  mandatoryPension: number;
  /** Creditable US / foreign tax withheld at source (reduces net Israeli cash reserve required; stored as positive credit magnitude). */
  usWithholdingCredit: number;
  /** Fixed annual US state franchise / registered-agent obligations (e.g. Delaware LLC $400 + agent) in ILS. */
  stateAnnualFees: number;
}

export interface IlTaxScheduleConfig {
  /** Progressive annual `[upperBoundIls | null, marginalRate]` brackets (2026 statutory default). */
  brackets?: readonly (readonly [number | null, number])[] | undefined;
  /** Value of 1 annual credit point in ILS (default 2,904). */
  creditPointValueIls?: number | undefined;
  /** Personal credit points count (default 2.25 resident; e.g. 3.9167 with discharged soldier s.39א). */
  creditPoints?: number | undefined;
  /** Surtax rate above `surtaxThresholdIls` (default 0.03 above 721,560 ILS). */
  surtaxRate?: number | undefined;
  surtaxThresholdIls?: number | undefined;
  /** Bituach Leumi + Health reduced combined rate up to `blReducedAnnualCeilingIls` (default 0.0447 + 0.0323 = 0.077). */
  blReducedCombinedRate?: number | undefined;
  /** Bituach Leumi reduced insurance-only rate for §47א 52% deduction (default 0.0447). */
  blReducedInsuranceOnlyRate?: number | undefined;
  /** Annual ceiling for reduced BL tier (default 7,703 * 12 = 92,436 ILS). */
  blReducedAnnualCeilingIls?: number | undefined;
  /** Bituach Leumi + Health full combined rate up to `blMaxAnnualCeilingIls` (default 0.1283 + 0.0517 = 0.18). */
  blFullCombinedRate?: number | undefined;
  /** Bituach Leumi full insurance-only rate for §47א 52% deduction (default 0.1283). */
  blFullInsuranceOnlyRate?: number | undefined;
  /** Annual maximum insurable earnings ceiling for BL (default 51,910 * 12 = 622,920 ILS). */
  blMaxAnnualCeilingIls?: number | undefined;
  /** Deductible share of BL insurance dues under Ordinance §47א (default 0.52). */
  blDeductibleShare?: number | undefined;
  /** Whether to include mandatory self-employed pension in required reserve (default true). */
  includeMandatoryPension?: boolean | undefined;
  /** Average monthly economy wage for mandatory pension tiers (default 13,769 ILS -> 165,228/yr). */
  avgWageMonthlyIls?: number | undefined;
  pensionTier1Rate?: number | undefined; // default 0.0445 up to 0.5x avg wage
  pensionTier2Rate?: number | undefined; // default 0.1255 from 0.5x to 1.0x avg wage
  /** Israeli VAT standard rate (default 0.18). */
  vatRate?: number | undefined;
  /** Osek Patur / Osek Zair annual turnover ceiling in ILS (default 122,833). */
  osekPaturCeilingIls?: number | undefined;
}

export type IlVatTrack = "osek-patur" | "osek-zair" | "osek-murshe" | "ltd";

export interface IncomingPayoutInput {
  /** Gross/net taxable income portion of incoming payout `P_t` in `currency` (excluding output VAT). */
  amount: number;
  currency?: "ILS" | "USD" | undefined;
  /** Explicit output VAT collected on `P_t` in `currency` (if omitted and `isDomesticVatable` on `osek-murshe`/`ltd`, computed at `vatRate`). */
  outputVat?: number | undefined;
  /** Whether this payout is a domestic Israeli VAT-liable sale (foreign exports are 0% VAT under §30(a)(5)). */
  isDomesticVatable?: boolean | undefined;
  /** Foreign (US) tax already withheld at source on `P_t` in `currency` (e.g. 10% treaty royalty withholding). */
  foreignTaxWithheld?: number | undefined;
  /** Deductible direct fees/expenses attached to `P_t` in `currency` (if `amount` was passed gross). */
  directDeductibleExpense?: number | undefined;
}

export interface TaxReserveSweepInput {
  /** Exchange rate ILS per 1 USD on sweep date (default 3.65). */
  usdIlsRate?: number | undefined;
  vatTrack?: IlVatTrack | undefined;
  /** Whether Osek Zair 30% deemed-expense deduction applies to Israeli sole-prop income (false if blocked by transparent US LLC!). */
  applyOsekZairDeemed30Pct?: boolean | undefined;
  /** YTD domestic Israeli business gross turnover before `P_t`, in ILS (excluding VAT). */
  ytdDomesticTurnoverIls: number;
  /** YTD attributed foreign / US LLC taxable profit before `P_t`, in ILS (never eligible for Osek Zair 30% deemed deduction). */
  ytdForeignTaxableProfitIls?: number | undefined;
  /** YTD deductible business expenses in ILS (ignored on domestic side when `applyOsekZairDeemed30Pct` is true). */
  ytdDeductibleExpensesIls?: number | undefined;
  /** YTD net unpaid Output VAT less Input VAT already accrued before `P_t`, in ILS. */
  ytdNetVatAccruedIls?: number | undefined;
  /** YTD foreign tax already withheld before `P_t`, in ILS. */
  ytdForeignWithholdingIls?: number | undefined;
  /** YTD tax + Bituach Leumi advances + VAT already remitted to authorities (`YTD_Paid`), in ILS. */
  ytdTaxesAndBtlPaidIls?: number | undefined;
  /** YTD mandatory pension deposits already contributed into a pension fund, in ILS. */
  ytdPensionContributedIls?: number | undefined;
  /** Amount already swept / earmarked for taxes prior to `P_t` (`YTD_Reserved`), in ILS. */
  ytdAlreadyReservedIls?: number | undefined;
  /** Unpaid US state annual fees (e.g. Delaware $400 franchise tax + registered agent) in USD. */
  unpaidStateAnnualFeesUsd?: number | undefined;
  /** Total liquid cash across all accounts (operating + reserve), in ILS and USD. */
  cashBalances: {
    operatingIls?: number | undefined;
    operatingUsd?: number | undefined;
    earmarkedReserveIls?: number | undefined;
    earmarkedReserveUsd?: number | undefined;
  };
  /** Optional new incoming payout `P_t` to compute incremental auto-sweep on. */
  incomingPayout?: IncomingPayoutInput | undefined;
  /** Optional annualization factor >= 1 when projecting full-year marginal bracket rate mid-year (default 1 = cumulative YTD deterministic mode). */
  annualizationFactor?: number | undefined;
  schedule?: IlTaxScheduleConfig | undefined;
}

export type TaxReserveAlertSeverity = "CRITICAL" | "WARNING" | "INFO";

export interface TaxReserveAlert {
  code: "CASH_BELOW_REQUIRED_RESERVE" | "RESERVE_ACCOUNT_SHORTFALL" | "OSEK_PATUR_CEILING_EXCEEDED" | "OSEK_PATUR_CEILING_WARNING";
  severity: TaxReserveAlertSeverity;
  message: string;
  shortfallIls?: number | undefined;
}

export interface TaxReserveSweepResult {
  usdIlsRate: number;
  /** Projected annual statutory gross buckets (in ILS) after including `P_t`. */
  annualLiabilityBucketsIls: TaxReserveBuckets;
  /** Gross projected annual statutory liability before subtracting `ytdPaid` (net of creditable US withholding), in ILS. */
  projectedAnnualNetLiabilityIls: number;
  /** Cumulative net unpaid reserve required right now across all buckets (`max(0, totalStatutory - ytdPaid)`), in ILS and USD. */
  requiredReserveIls: number;
  requiredReserveUsd: number;
  /** Breakdown of unpaid `requiredReserveIls` across buckets (proportionally net of `ytdPaid`). */
  unpaidBucketsIls: TaxReserveBuckets;
  /** Exact incremental reserve to sweep out of incoming payout `P_t`:
   *  `max(0, ProjectedAnnualIncomeBtlPensionState(YTD + P_t) - YTD_Paid - YTD_Reserved) + OutputVAT_t - CreditableWithholding_t` (clamped >= 0). */
  incrementalSweepIls: number;
  incrementalSweepUsd: number;
  /** Unclamped raw formula value before `Math.max(0, ...)` floor, for audit transparency. */
  rawFormulaIncrementalIls: number;
  /** Effective sweep share of `P_t` (`incrementalSweepIls / payoutGrossIls`), or 0 when no payout. */
  effectiveSweepRateOnPayout: number;
  // Cash & Runway Safety
  totalCashIls: number;
  totalCashUsd: number;
  earmarkedReserveCashIls: number;
  earmarkedReserveCashUsd: number;
  /** Net spendable cash (`totalCash - requiredReserve`, can be negative if cash < tax owed!). */
  spendableCashIls: number;
  spendableCashUsd: number;
  /** Non-negative spendable cash (`Math.max(0, spendableCash)`). */
  unencumberedCashIls: number;
  unencumberedCashUsd: number;
  /** Shortfall in earmarked tax-reserve accounts (`Math.max(0, requiredReserveIls - earmarkedReserveCashIls)`). */
  reserveShortfallIls: number;
  reserveShortfallUsd: number;
  isReserveFullyFunded: boolean;
  alerts: TaxReserveAlert[];
}

const DEFAULT_BRACKETS_2026: readonly (readonly [number | null, number])[] = [
  [84120, 0.1],
  [120720, 0.14],
  [228000, 0.2],
  [301200, 0.31],
  [560280, 0.35],
  [721560, 0.47],
  [null, 0.5],
];

function computeProgressiveBracketTax(
  taxableIncome: number,
  brackets: readonly (readonly [number | null, number])[],
  surtaxThreshold: number,
  surtaxRate: number,
): number {
  if (taxableIncome <= 0) return 0;
  let tax = 0;
  let prevCap = 0;
  for (const [cap, rate] of brackets) {
    if (taxableIncome <= prevCap) break;
    const upper = cap === null ? taxableIncome : Math.min(taxableIncome, cap);
    if (upper > prevCap) {
      tax += (upper - prevCap) * rate;
      prevCap = upper;
    }
    if (cap === null) break;
  }
  if (taxableIncome > surtaxThreshold && surtaxRate > 0) {
    tax += (taxableIncome - surtaxThreshold) * surtaxRate;
  }
  return tax;
}

/**
 * Computes Israeli self-employed Bituach Leumi + Health Insurance AND the §47א 52% deductible BL insurance portion.
 * Per BTL rules, self-employed income is assessed after the 52% BL insurance deduction (`base = income / (1 + 0.52 * marginalInsRate)` approximation
 * refined by 4 fixed-point iterations to machine precision).
 */
function computeBituachLeumiAndDeduction(businessIncomeIls: number, sched: IlTaxScheduleConfig): { totalBtlAndHealth: number; deductibleBl52Pct: number } {
  if (businessIncomeIls <= 0) return { totalBtlAndHealth: 0, deductibleBl52Pct: 0 };

  const redCeil = sched.blReducedAnnualCeilingIls ?? 7703 * 12; // 92,436
  const maxCeil = sched.blMaxAnnualCeilingIls ?? 51910 * 12; // 622,920
  const redComb = sched.blReducedCombinedRate ?? 0.0447 + 0.0323; // 0.0770
  const fullComb = sched.blFullCombinedRate ?? 0.1283 + 0.0517; // 0.1800
  const redIns = sched.blReducedInsuranceOnlyRate ?? 0.0447;
  const fullIns = sched.blFullInsuranceOnlyRate ?? 0.1283;
  const deductShare = sched.blDeductibleShare ?? 0.52;

  let deduct = 0;
  let total = 0;
  for (let iter = 0; iter < 6; iter++) {
    const base = Math.min(maxCeil, Math.max(0, businessIncomeIls - deduct));
    const tier1 = Math.min(base, redCeil);
    const tier2 = Math.max(0, base - redCeil);
    total = tier1 * redComb + tier2 * fullComb;
    const insOnly = tier1 * redIns + tier2 * fullIns;
    deduct = insOnly * deductShare;
  }
  return { totalBtlAndHealth: total, deductibleBl52Pct: deduct };
}

function computeMandatoryPensionIls(businessIncomeIls: number, sched: IlTaxScheduleConfig): number {
  if ((sched.includeMandatoryPension ?? true) === false || businessIncomeIls <= 0) return 0;
  const avgAnnual = (sched.avgWageMonthlyIls ?? 13769) * 12; // 165,228
  const halfAvg = avgAnnual * 0.5; // 82,614
  const r1 = sched.pensionTier1Rate ?? 0.0445;
  const r2Rate = sched.pensionTier2Rate ?? 0.1255;

  const tier1 = Math.min(businessIncomeIls, halfAvg);
  const tier2 = Math.max(0, Math.min(businessIncomeIls, avgAnnual) - halfAvg);
  return tier1 * r1 + tier2 * r2Rate;
}

/**
 * Projects annual statutory liability across all buckets for a given domestic + foreign taxable profit profile.
 */
export function projectStatutoryTaxBuckets(params: {
  domesticTaxableProfitIls: number;
  foreignTaxableProfitIls: number;
  foreignWithholdingIls: number;
  netVatIls: number;
  ytdPensionContributedIls: number;
  stateAnnualFeesIls: number;
  annualizationFactor?: number | undefined;
  schedule?: IlTaxScheduleConfig | undefined;
}): TaxReserveBuckets {
  const sched = params.schedule ?? {};
  const factor = Math.max(1, params.annualizationFactor ?? 1);
  const brackets = sched.brackets ?? DEFAULT_BRACKETS_2026;
  const pointVal = sched.creditPointValueIls ?? 2904;
  const points = sched.creditPoints ?? 2.25;
  const surtaxRate = sched.surtaxRate ?? 0.03;
  const surtaxThresh = sched.surtaxThresholdIls ?? 721560;

  const domAnnual = Math.max(0, params.domesticTaxableProfitIls) * factor;
  const forAnnual = Math.max(0, params.foreignTaxableProfitIls) * factor;
  const totalBizAnnual = domAnnual + forAnnual;

  // 1. Bituach Leumi + §47א 52% income-tax deduction
  const blAnnual = computeBituachLeumiAndDeduction(totalBizAnnual, sched);
  const blYtd = blAnnual.totalBtlAndHealth / factor;

  // 2. Israeli Income Tax (domestic only vs domestic + foreign, to cap Foreign Tax Credit per Ordinance §204)
  const domBlAnnual = computeBituachLeumiAndDeduction(domAnnual, sched);
  const creditsAnnual = points * pointVal;

  const domNetTaxableAnnual = Math.max(0, domAnnual - domBlAnnual.deductibleBl52Pct);
  const totalNetTaxableAnnual = Math.max(0, totalBizAnnual - blAnnual.deductibleBl52Pct);

  const domIncomeTaxAnnual = Math.max(0, computeProgressiveBracketTax(domNetTaxableAnnual, brackets, surtaxThresh, surtaxRate) - creditsAnnual);
  const totalIncomeTaxAnnual = Math.max(0, computeProgressiveBracketTax(totalNetTaxableAnnual, brackets, surtaxThresh, surtaxRate) - creditsAnnual);

  const ilIncomeTaxYtd = totalIncomeTaxAnnual / factor;
  const extraTaxCausedByForeignYtd = Math.max(0, (totalIncomeTaxAnnual - domIncomeTaxAnnual) / factor);
  const creditableUsWithholding = Math.min(Math.max(0, params.foreignWithholdingIls), extraTaxCausedByForeignYtd);

  // 3. Mandatory Self-Employed Pension (remaining unpaid obligation)
  const fullPensionAnnual = computeMandatoryPensionIls(totalBizAnnual, sched);
  const mandatoryPensionYtd = Math.max(0, fullPensionAnnual / factor - Math.max(0, params.ytdPensionContributedIls));

  return {
    ilIncomeTax: r2(ilIncomeTaxYtd),
    bituachLeumi: r2(blYtd),
    ilVat: r2(Math.max(0, params.netVatIls)),
    mandatoryPension: r2(mandatoryPensionYtd),
    usWithholdingCredit: r2(creditableUsWithholding),
    stateAnnualFees: r2(Math.max(0, params.stateAnnualFeesIls)),
  };
}

/**
 * Computes both cumulative YTD required tax reserves and the exact real-time incremental auto-sweep on an incoming payout `P_t`,
 * plus spendable cash and reserve shortfall alerts across ILS and USD accounts.
 */
export function computeTaxReserveSweep(input: TaxReserveSweepInput): TaxReserveSweepResult {
  const usdIls = input.usdIlsRate && input.usdIlsRate > 0 ? input.usdIlsRate : 3.65;
  const sched = input.schedule ?? {};
  const vatRate = sched.vatRate ?? 0.18;
  const paturCeiling = sched.osekPaturCeilingIls ?? 122833;
  const vatTrack = input.vatTrack ?? "osek-zair";
  const factor = Math.max(1, input.annualizationFactor ?? 1);

  const payout = input.incomingPayout;
  const payoutCur = payout?.currency ?? "ILS";
  const toIls = (v: number) => (payoutCur === "USD" ? v * usdIls : v);

  const payoutTaxableGrossIls = payout ? Math.max(0, toIls(payout.amount - (payout.directDeductibleExpense ?? 0))) : 0;
  const payoutWithholdingIls = payout ? Math.max(0, toIls(payout.foreignTaxWithheld ?? 0)) : 0;

  let payoutOutputVatIls = 0;
  if (payout) {
    if (payout.outputVat !== undefined) {
      payoutOutputVatIls = Math.max(0, toIls(payout.outputVat));
    } else if (payout.isDomesticVatable && (vatTrack === "osek-murshe" || vatTrack === "ltd")) {
      payoutOutputVatIls = payoutTaxableGrossIls * vatRate;
    }
  }

  // Classify payout as domestic vs foreign based on currency/withholding
  const isForeignPayout = payout ? payoutCur !== "ILS" || (payout.foreignTaxWithheld ?? 0) > 0 : false;
  const preDomTurnover = Math.max(0, input.ytdDomesticTurnoverIls);
  const postDomTurnover = preDomTurnover + (isForeignPayout ? 0 : payoutTaxableGrossIls);

  const preForeignProfit = Math.max(0, input.ytdForeignTaxableProfitIls ?? 0);
  const postForeignProfit = preForeignProfit + (isForeignPayout ? payoutTaxableGrossIls : 0);

  // Domestic taxable profit: if Osek Zair 30% deemed-expense applies (and not blocked by transparent foreign entity), deduct 30%; else actual expenses
  const zair30Allowed = (input.applyOsekZairDeemed30Pct ?? (vatTrack === "osek-zair" && postForeignProfit === 0)) && postForeignProfit === 0;
  const preDomTaxable = zair30Allowed ? preDomTurnover * 0.7 : Math.max(0, preDomTurnover - Math.max(0, input.ytdDeductibleExpensesIls ?? 0));
  const postDomTaxable = zair30Allowed ? postDomTurnover * 0.7 : Math.max(0, postDomTurnover - Math.max(0, input.ytdDeductibleExpensesIls ?? 0));

  const stateFeesIls = Math.max(0, input.unpaidStateAnnualFeesUsd ?? 0) * usdIls;
  const ytdPaid = Math.max(0, input.ytdTaxesAndBtlPaidIls ?? 0);
  const ytdReserved = Math.max(0, input.ytdAlreadyReservedIls ?? 0);
  const preVat = Math.max(0, input.ytdNetVatAccruedIls ?? 0);
  const postVat = preVat + payoutOutputVatIls;
  const preWh = Math.max(0, input.ytdForeignWithholdingIls ?? 0);
  const postWh = preWh + payoutWithholdingIls;

  // Project buckets BEFORE and AFTER P_t so CreditableWithholding_t on P_t is exact
  const preBuckets = projectStatutoryTaxBuckets({
    domesticTaxableProfitIls: preDomTaxable,
    foreignTaxableProfitIls: preForeignProfit,
    foreignWithholdingIls: preWh,
    netVatIls: preVat,
    ytdPensionContributedIls: input.ytdPensionContributedIls ?? 0,
    stateAnnualFeesIls: stateFeesIls,
    annualizationFactor: factor,
    schedule: sched,
  });

  const postBuckets = projectStatutoryTaxBuckets({
    domesticTaxableProfitIls: postDomTaxable,
    foreignTaxableProfitIls: postForeignProfit,
    foreignWithholdingIls: postWh,
    netVatIls: postVat,
    ytdPensionContributedIls: input.ytdPensionContributedIls ?? 0,
    stateAnnualFeesIls: stateFeesIls,
    annualizationFactor: factor,
    schedule: sched,
  });

  // ProjectedAnnualLiability(YTD + P_t) excluding OutputVAT_t and incremental CreditableWithholding_t, which enter explicitly per formula:
  // IncrementalReserve_t = max(0, ProjectedAnnualLiability(YTD + P_t) - YTD_Paid - YTD_Reserved) + OutputVAT_t - CreditableWithholding_t
  const grossLiabilityExNewVatAndNewWh =
    postBuckets.ilIncomeTax + postBuckets.bituachLeumi + postBuckets.mandatoryPension + postBuckets.stateAnnualFees + preVat - preBuckets.usWithholdingCredit;

  const incrementalCreditableWithholding = Math.max(0, postBuckets.usWithholdingCredit - preBuckets.usWithholdingCredit);

  const coreDelta = Math.max(0, grossLiabilityExNewVatAndNewWh - ytdPaid - ytdReserved);
  const rawFormulaIncrementalIls = coreDelta + payoutOutputVatIls - incrementalCreditableWithholding;
  const incrementalSweepIls = payout ? r2(Math.max(0, rawFormulaIncrementalIls)) : 0;
  const incrementalSweepUsd = r2(incrementalSweepIls / usdIls);

  const projectedAnnualNetLiabilityIls = r2(
    postBuckets.ilIncomeTax +
      postBuckets.bituachLeumi +
      postBuckets.ilVat +
      postBuckets.mandatoryPension +
      postBuckets.stateAnnualFees -
      postBuckets.usWithholdingCredit,
  );

  const requiredReserveIls = r2(Math.max(0, projectedAnnualNetLiabilityIls - ytdPaid));
  const requiredReserveUsd = r2(requiredReserveIls / usdIls);

  // Allocate `ytdPaid` against income tax + BTL first to report remaining unpaid buckets transparently
  let paidLeft = ytdPaid;
  const netIlTaxAfterFtc = Math.max(0, postBuckets.ilIncomeTax - postBuckets.usWithholdingCredit);
  const unpaidIlTax = Math.max(0, netIlTaxAfterFtc - paidLeft);
  paidLeft = Math.max(0, paidLeft - netIlTaxAfterFtc);
  const unpaidBtl = Math.max(0, postBuckets.bituachLeumi - paidLeft);
  paidLeft = Math.max(0, paidLeft - postBuckets.bituachLeumi);
  const unpaidVat = Math.max(0, postBuckets.ilVat - paidLeft);
  paidLeft = Math.max(0, paidLeft - postBuckets.ilVat);
  const unpaidState = Math.max(0, postBuckets.stateAnnualFees - paidLeft);

  const unpaidBucketsIls: TaxReserveBuckets = {
    ilIncomeTax: r2(unpaidIlTax),
    bituachLeumi: r2(unpaidBtl),
    ilVat: r2(unpaidVat),
    mandatoryPension: postBuckets.mandatoryPension,
    usWithholdingCredit: postBuckets.usWithholdingCredit,
    stateAnnualFees: r2(unpaidState),
  };

  const opIls = input.cashBalances.operatingIls ?? 0;
  const opUsd = input.cashBalances.operatingUsd ?? 0;
  const resIls = input.cashBalances.earmarkedReserveIls ?? 0;
  const resUsd = input.cashBalances.earmarkedReserveUsd ?? 0;

  const earmarkedReserveCashIls = r2(resIls + resUsd * usdIls);
  const earmarkedReserveCashUsd = r2(earmarkedReserveCashIls / usdIls);
  const totalCashIls = r2(opIls + opUsd * usdIls + earmarkedReserveCashIls);
  const totalCashUsd = r2(totalCashIls / usdIls);

  const spendableCashIls = r2(totalCashIls - requiredReserveIls);
  const spendableCashUsd = r2(spendableCashIls / usdIls);
  const unencumberedCashIls = r2(Math.max(0, spendableCashIls));
  const unencumberedCashUsd = r2(unencumberedCashIls / usdIls);

  const reserveShortfallIls = r2(Math.max(0, requiredReserveIls - earmarkedReserveCashIls));
  const reserveShortfallUsd = r2(reserveShortfallIls / usdIls);
  const isReserveFullyFunded = reserveShortfallIls <= 0.01;

  const alerts: TaxReserveAlert[] = [];
  if (totalCashIls + 0.01 < requiredReserveIls) {
    alerts.push({
      code: "CASH_BELOW_REQUIRED_RESERVE",
      severity: "CRITICAL",
      shortfallIls: r2(requiredReserveIls - totalCashIls),
      message: `Total liquid cash (${totalCashIls.toFixed(2)} ILS) is below accrued tax & social-insurance obligations (${requiredReserveIls.toFixed(2)} ILS). Halt discretionary spending immediately.`,
    });
  } else if (!isReserveFullyFunded) {
    alerts.push({
      code: "RESERVE_ACCOUNT_SHORTFALL",
      severity: "WARNING",
      shortfallIls: reserveShortfallIls,
      message: `Earmarked tax-reserve accounts hold ${earmarkedReserveCashIls.toFixed(2)} ILS against ${requiredReserveIls.toFixed(2)} ILS required — sweep ${reserveShortfallIls.toFixed(2)} ILS (${reserveShortfallUsd.toFixed(2)} USD) from operating accounts.`,
    });
  }

  if (vatTrack === "osek-patur" || vatTrack === "osek-zair") {
    if (postDomTurnover > paturCeiling) {
      alerts.push({
        code: "OSEK_PATUR_CEILING_EXCEEDED",
        severity: "CRITICAL",
        message: `Domestic turnover (${postDomTurnover.toFixed(2)} ILS) exceeded the ${paturCeiling.toLocaleString("en-US")} ILS Osek Patur ceiling — mandatory VAT transition to Osek Murshe required.`,
      });
    } else if (postDomTurnover >= paturCeiling * 0.8) {
      alerts.push({
        code: "OSEK_PATUR_CEILING_WARNING",
        severity: "WARNING",
        message: `Domestic turnover reached ${((postDomTurnover / paturCeiling) * 100).toFixed(1)}% of the ${paturCeiling.toLocaleString("en-US")} ILS Osek Patur ceiling.`,
      });
    }
  }

  const payoutGrossIls = payout ? Math.max(0, toIls(payout.amount) + payoutOutputVatIls) : 0;
  const effectiveSweepRateOnPayout = payoutGrossIls > 0 ? r2((incrementalSweepIls / payoutGrossIls) * 10000) / 10000 : 0;

  return {
    usdIlsRate: r2(usdIls),
    annualLiabilityBucketsIls: postBuckets,
    projectedAnnualNetLiabilityIls,
    requiredReserveIls,
    requiredReserveUsd,
    unpaidBucketsIls,
    incrementalSweepIls,
    incrementalSweepUsd,
    rawFormulaIncrementalIls: r2(rawFormulaIncrementalIls),
    effectiveSweepRateOnPayout,
    totalCashIls,
    totalCashUsd,
    earmarkedReserveCashIls,
    earmarkedReserveCashUsd,
    spendableCashIls,
    spendableCashUsd,
    unencumberedCashIls,
    unencumberedCashUsd,
    reserveShortfallIls,
    reserveShortfallUsd,
    isReserveFullyFunded,
    alerts,
  };
}
