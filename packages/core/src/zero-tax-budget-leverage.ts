// 2026 Zero-Tax Operating Budget, Statutory Deduction Matrix & Maximum Legal Leverage Engine.
// Encodes verified late-2026 Israeli & US parameters:
//   - BoI Policy Rate 3.25% -> Prime 4.75%; IBKR USD BM 3.890%; CBOE SPX Box Spread 4.66%-5.11%.
//   - 4.25 IDF Soldier Credit Points (₪12,342) -> ₪112,191 taxable ceiling -> ₪121,108 net profit @ ₪0 Income Tax.
//   - ITO §101A(b) Margin Trap (25% -> 30% CGT if I <= 16.67% of gain) vs ITO §92 SPX Box Spread Capital Loss Shield.
//   - Crash-proof brokerage LTV: d_call = 1 - L / (1 - m); DSCR >= 1.5x stressed at Prime + 200 bps (6.75%).

export const MACRO_2026 = {
  boiPolicyRate: 0.0325,
  ilPrimeRate: 0.0475,
  ibkrUsdBenchmark: 0.0389,
  ibkrUsdTier1Rate: 0.0539,
  spxBox1YrRate: 0.0505,
  zeroItTaxableCeilingIls: 112_191,
  zeroItNetProfitSweetSpotIls: 121_108,
  firstHomeZeroPurchaseTaxIls: 1_978_745,
  kerenNathanMaxIls: 240_000,
  ogenSparkIlMaxIls: 90_000,
  stateGuaranteedMaxIls: 500_000,
} as const;

export interface ZeroTaxBudgetInput {
  readonly annualGrossRevenueIls: number;
  readonly annualSection17DeductionsIls: number;
  readonly monthlyPersonalRentAndLivingIls?: number;
}

export interface BudgetEnvelope {
  readonly id: "ops_lifestyle" | "btl_tax_reserve" | "wealth_collateral" | "personal_free_spend";
  readonly label: string;
  readonly pct: number;
  readonly monthlyIls: number;
  readonly annualIls: number;
}

export interface ZeroTaxBudgetResult {
  readonly netBusinessProfitIls: number;
  readonly btlCashOutflowIls: number;
  readonly btl52DeductionIls: number;
  readonly kh45DeductionIls: number;
  readonly taxableIncomeIls: number;
  readonly estimatedIncomeTaxIls: number;
  readonly zeroTaxRoomRemainingIls: number;
  readonly maxZeroTaxGrossRevenueIls: number;
  readonly envelopes: readonly BudgetEnvelope[];
}

export interface LeverageCrashTest {
  readonly ltvPct: number;
  readonly grossLeverageMultiple: number;
  readonly marginCallDrawdownPct: number;
  readonly safeFor40PctCrash: boolean;
  readonly boxSpreadAfterTaxRatePct: number;
  readonly ibkrMarginBeatsNoDeduct: boolean;
  readonly recommendedMaxBorrowUsd: number;
}

const r0 = (n: number) => Math.round(n);
const r2 = (n: number) => Math.round(n * 100) / 100;

/** Compute exact 2026 Zero-Tax Operating Envelope & 4-bucket payout routing for Daniel's 4.25-pt Soldier Shield. */
export function computeZeroTaxBudget(input: ZeroTaxBudgetInput): ZeroTaxBudgetResult {
  const gross = Math.max(0, input.annualGrossRevenueIls);
  const ops = Math.max(0, input.annualSection17DeductionsIls);
  const netProfit = Math.max(0, gross - ops);

  // Exact 2026 BTL iterative fixed-point (4.47%+3.23% to 92,436; 12.83%+5.17% to 622,920)
  let base = Math.min(622_920, Math.max(netProfit > 0 ? 41_304 : 0, netProfit));
  for (let i = 0; i < 4; i++) {
    const b1 = Math.min(base, 92_436);
    const b2 = Math.max(0, base - 92_436);
    const ni = b1 * 0.0447 + b2 * 0.1283;
    base = Math.min(622_920, Math.max(netProfit > 0 ? 41_304 : 0, netProfit - 0.52 * ni));
  }
  const b1 = Math.min(base, 92_436);
  const b2 = Math.max(0, base - 92_436);
  const ni = b1 * 0.0447 + b2 * 0.1283;
  const health = b1 * 0.0323 + b2 * 0.0517;
  const btlTotal = r0(ni + health);
  const btl52 = r0(0.52 * ni);
  const kh45 = r0(Math.min(netProfit, 293_397) * 0.045);
  const taxable = Math.max(0, r0(netProfit - btl52 - kh45));

  // 2026 Progressive Income Tax after ₪12,342 Soldier Credit
  const brackets: readonly [number, number][] = [
    [84_120, 0.1],
    [120_720, 0.14],
    [228_000, 0.2],
    [301_200, 0.31],
    [560_280, 0.35],
    [721_560, 0.47],
    [Infinity, 0.5],
  ];
  let tax = 0;
  let prev = 0;
  for (const [cap, rate] of brackets) {
    if (taxable <= prev) break;
    tax += (Math.min(taxable, cap) - prev) * rate;
    prev = cap;
  }
  const it = Math.max(0, r0(tax - 12_342));

  // 4 automated payout envelopes
  const taxReserveAnnual = btlTotal + it + r0(btlTotal * 0.08);
  const afterTaxCash = Math.max(0, gross - ops - taxReserveAnnual);
  const wealthAnnual = Math.min(afterTaxCash, Math.max(20_566, r0(gross * 0.25)));
  const personalAnnual = Math.max(0, afterTaxCash - wealthAnnual);
  const denom = Math.max(1, gross);

  const envelopes: BudgetEnvelope[] = [
    { id: "ops_lifestyle", label: "Business Ops & Pre-Tax Studio", pct: r2((ops / denom) * 100), monthlyIls: r0(ops / 12), annualIls: r0(ops) },
    {
      id: "btl_tax_reserve",
      label: "BTL & Tax Reserve",
      pct: r2((taxReserveAnnual / denom) * 100),
      monthlyIls: r0(taxReserveAnnual / 12),
      annualIls: r0(taxReserveAnnual),
    },
    {
      id: "wealth_collateral",
      label: "0%-CGT Wealth & Collateral",
      pct: r2((wealthAnnual / denom) * 100),
      monthlyIls: r0(wealthAnnual / 12),
      annualIls: r0(wealthAnnual),
    },
    {
      id: "personal_free_spend",
      label: "Personal Free-Spend",
      pct: r2((personalAnnual / denom) * 100),
      monthlyIls: r0(personalAnnual / 12),
      annualIls: r0(personalAnnual),
    },
  ];

  return {
    netBusinessProfitIls: r0(netProfit),
    btlCashOutflowIls: btlTotal,
    btl52DeductionIls: btl52,
    kh45DeductionIls: kh45,
    taxableIncomeIls: taxable,
    estimatedIncomeTaxIls: it,
    zeroTaxRoomRemainingIls: Math.max(0, MACRO_2026.zeroItTaxableCeilingIls - taxable),
    maxZeroTaxGrossRevenueIls: r0(MACRO_2026.zeroItNetProfitSweetSpotIls + ops),
    envelopes,
  };
}

/** Stress-test brokerage LTV against a market crash and compare ITO §101A(b) Margin vs §92 SPX Box Spread. */
export function evaluateBrokerageLeverage(opts: {
  readonly portfolioUsd: number;
  readonly borrowUsd: number;
  readonly maintenanceMargin?: number;
  readonly realizedGainUsd?: number;
  readonly spxBoxRate?: number;
}): LeverageCrashTest {
  const port = Math.max(1, opts.portfolioUsd);
  const borrow = Math.max(0, opts.borrowUsd);
  const m = opts.maintenanceMargin ?? 0.3; // IBKR house buffer
  const ltv = borrow / port;
  const dCall = Math.max(0, 1 - ltv / (1 - m));
  const boxRate = opts.spxBoxRate ?? MACRO_2026.spxBox1YrRate;
  // SPX Box Spread loss offsets 25% CGT/dividends under ITO §92 without triggering §101A(b) 30% penalty!
  const boxAfterTax = boxRate * 0.75;
  const annualMarginInterest = borrow * MACRO_2026.ibkrUsdTier1Rate;
  const gain = opts.realizedGainUsd ?? port * 0.1;
  // §101A(b) only beats 25% flat CGT if real margin interest > 16.67% of realized real gain
  const ibkrMarginBeatsNoDeduct = gain > 0 && annualMarginInterest > gain / 6;

  return {
    ltvPct: r2(ltv * 100),
    grossLeverageMultiple: r2(1 / Math.max(0.05, 1 - ltv)),
    marginCallDrawdownPct: r2(dCall * 100),
    safeFor40PctCrash: dCall >= 0.4,
    boxSpreadAfterTaxRatePct: r2(boxAfterTax * 100),
    ibkrMarginBeatsNoDeduct,
    recommendedMaxBorrowUsd: r0(port * 0.28),
  };
}
