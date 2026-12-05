// Wealth Velocity, Tax-Free Compounding & UHNW Liquidity Engine (2026 Israeli + US Statutory Rules).
// Built for maximum legal after-tax net-worth velocity for an Israeli tax resident with a US SMLLC:
//   - Capital Allocation Waterfall: 0%-CGT IRA Keren Hishtalmut (₪20,566) -> Direct US T-Bills (0% WHT / 0% Estate) ->
//     Synthetic Swap Irish UCITS (SPXS / 1183441: 0% internal US WHT under IRC §871(m), 0% US Estate Tax) ->
//     Kupat Gemel LeHashka'a (₪83,641/yr, 0%-tax annuity at age 60).
//   - US Non-Resident Alien Estate Tax Cliff Detector ($60,000 IRC §2101-2102(b)(1) -> up to 40% Form 706-NA tax).
//   - Buy-Borrow-Die Israeli Liquidity Engine (up to 80% liquid Keren Hishtalmut / Gemel loans at Prime - 0.5% vs selling at 25% CGT).
//   - ITO §92(a)(4)(b) Year-End Tax-Loss Harvesting against 25% dividends & security interest (ITA Circular 10/2025).

export interface WealthVelocityInput {
  readonly fxIlsPerUsd: number;
  readonly annualInvestableSurplusIls: number;
  readonly existingKerenHishtalmutIls?: number;
  readonly existingLiquidPortfolioIls?: number;
  readonly usSitusEquitiesUsd?: number;
  readonly annualExpectedReturn?: number;
  readonly annualDividendYield?: number;
  readonly years?: number;
  readonly realizedCapitalLossIls?: number;
  readonly sameYearDividendsAndInterestIls?: number;
  readonly sameYearCapitalGainsIls?: number;
  readonly primeRate?: number;
  readonly liquidityNeededIls?: number;
}

export interface VehicleProjection {
  readonly id: "ira_kh" | "irish_swap_spxs" | "irish_phys_cspx" | "us_etf_voo";
  readonly label: string;
  readonly annualTaxDragPct: number;
  readonly usEstateTaxExposureUsd: number;
  readonly finalGrossIls: number;
  readonly finalAfterTaxIls: number;
  readonly taxSavedVsVooIls: number;
}

export interface AllocationStep {
  readonly rank: number;
  readonly vehicle: string;
  readonly allocatedIls: number;
  readonly annualCapIls: number | null;
  readonly taxAdvantage: string;
  readonly statute: string;
}

export interface WealthVelocityReport {
  readonly years: number;
  readonly usEstateTaxCliff: {
    readonly usSitusUsd: number;
    readonly exemptCapUsd: number;
    readonly exposedUsd: number;
    readonly estimatedEstateTaxUsd: number;
    readonly alertTriggered: boolean;
  };
  readonly waterfall: readonly AllocationStep[];
  readonly projections: readonly VehicleProjection[];
  readonly buyBorrowDie: {
    readonly maxKerenLoanIls: number;
    readonly loanRatePct: number;
    readonly cgtAvoidedOnBorrowIls: number;
    readonly annualNetSpreadGainIls: number;
  };
  readonly lossHarvesting: {
    readonly offsetAgainstGainsIls: number;
    readonly offsetAgainstYieldIls: number;
    readonly carryforwardLossIls: number;
    readonly immediateTaxRefundIls: number;
  };
}

export const WEALTH_2026_CAPS = {
  kerenHishtalmutCgtExemptIls: 20_566,
  kupatGemelLeHashkaaIls: 83_641,
  usNraEstateExemptionUsd: 60_000,
  usNraEstateCreditUsd: 13_000,
  residentialRentExemptMonthlyIls: 5_654,
  singleApartmentMasShevachCapIls: 5_008_000,
  amendment277OwnerLoanCapIls: 100_000,
  amendment277TrappedProfitBufferIls: 750_000,
} as const;

const r0 = (n: number) => Math.round(n);
const r2 = (n: number) => Math.round(n * 100) / 100;

/** Approximate US NRA Estate Tax (IRC §2101) above $60,000 exemption (18%–40% progressive minus $13,000 unified credit). */
export function estimateUsNraEstateTaxUsd(usSitusUsd: number): number {
  if (usSitusUsd <= WEALTH_2026_CAPS.usNraEstateExemptionUsd) return 0;
  const bands: readonly [number, number][] = [
    [10_000, 0.18],
    [20_000, 0.2],
    [40_000, 0.22],
    [60_000, 0.24],
    [80_000, 0.26],
    [100_000, 0.28],
    [150_000, 0.3],
    [250_000, 0.32],
    [500_000, 0.34],
    [750_000, 0.37],
    [1_000_000, 0.39],
    [Infinity, 0.4],
  ];
  let tax = 0;
  let prev = 0;
  for (const [cap, rate] of bands) {
    if (usSitusUsd <= prev) break;
    tax += (Math.min(usSitusUsd, cap) - prev) * rate;
    prev = cap;
  }
  return Math.max(0, r0(tax - WEALTH_2026_CAPS.usNraEstateCreditUsd));
}

function projectSeries(
  initialIls: number,
  annualContribIls: number,
  years: number,
  nominalReturn: number,
  dividendYield: number,
  internalDivWht: number,
  annualTaxOnDiv: boolean,
  exitCgtRate: number,
): { gross: number; afterTax: number } {
  let bal = initialIls;
  let basis = initialIls;
  const priceReturn = nominalReturn - dividendYield;
  for (let y = 0; y < years; y++) {
    bal += annualContribIls;
    basis += annualContribIls;
    const netDiv = dividendYield * (1 - internalDivWht);
    const totalGrowth = priceReturn + netDiv;
    if (annualTaxOnDiv) {
      // VOO: 25% WHT is paid each year and reinvested dividends step up cost basis
      const divCash = bal * netDiv;
      bal = bal * (1 + priceReturn) + divCash;
      basis += divCash;
    } else {
      bal = bal * (1 + totalGrowth);
    }
  }
  const gain = Math.max(0, bal - basis);
  const afterTax = bal - gain * exitCgtRate;
  return { gross: r0(bal), afterTax: r0(afterTax) };
}

export function evaluateWealthVelocity(input: WealthVelocityInput): WealthVelocityReport {
  const years = Math.max(1, Math.min(40, input.years ?? 20));
  const nominalReturn = input.annualExpectedReturn ?? 0.095;
  const divYield = input.annualDividendYield ?? 0.015;
  const surplus = Math.max(0, input.annualInvestableSurplusIls);
  const initialPort = Math.max(0, input.existingLiquidPortfolioIls ?? 0);
  const usSitusUsd = Math.max(0, input.usSitusEquitiesUsd ?? 0);

  // 1. Capital Allocation Waterfall
  let rem = surplus;
  const khAlloc = Math.min(rem, WEALTH_2026_CAPS.kerenHishtalmutCgtExemptIls);
  rem -= khAlloc;
  const tbillTarget = Math.min(rem, Math.round(surplus * 0.15));
  rem -= tbillTarget;
  const spxsAlloc = Math.min(rem, Math.round(surplus * 0.55));
  rem -= spxsAlloc;
  const gemelAlloc = Math.min(rem, WEALTH_2026_CAPS.kupatGemelLeHashkaaIls);
  rem -= gemelAlloc;

  const waterfall: AllocationStep[] = [
    {
      rank: 1,
      vehicle: "Self-Directed IRA Keren Hishtalmut (S&P 500 / World)",
      allocatedIls: r0(khAlloc),
      annualCapIls: WEALTH_2026_CAPS.kerenHishtalmutCgtExemptIls,
      taxAdvantage: "Permanent 0% Israeli CGT forever + liquid after 6 yrs + up to 80% loan collateral",
      statute: "ITO §9(16B) · 2026 cap ₪20,566",
    },
    {
      rank: 2,
      vehicle: "Direct US Treasury Bills at IBKR (4–13 Week Ladder)",
      allocatedIls: r0(tbillTarget),
      annualCapIls: null,
      taxAdvantage: "0% US withholding (Portfolio Interest) + 0% US Estate Tax + 0% IL tax on USD/ILS principal FX",
      statute: "IRC §871(h) & 26 U.S.C. §2105(b)(3)",
    },
    {
      rank: 3,
      vehicle: "Synthetic Swap Irish Accumulating UCITS (Invesco SPXS / TASE 1183441)",
      allocatedIls: r0(spxsAlloc + rem),
      annualCapIls: null,
      taxAdvantage: "0% internal US dividend WHT (IRC §871(m) Qualified Index) + 0% annual ITA tax + $0 US Estate Tax",
      statute: "IRC §871(m) & 26 CFR §20.2105-1(f)",
    },
    {
      rank: 4,
      vehicle: "Kupat Gemel LeHashka'a (Tax-Deferred Track Switching)",
      allocatedIls: r0(gemelAlloc),
      annualCapIls: WEALTH_2026_CAPS.kupatGemelLeHashkaaIls,
      taxAdvantage: "0% tax on track switches + 0% CGT & 0% IT if converted to age-60 annuity + 80% loan option",
      statute: "ITO §9A · 2026 cap ₪83,641",
    },
  ];

  // 2. 4-Vehicle Compounding Comparison
  const pKh = projectSeries(initialPort, surplus, years, nominalReturn, divYield, 0.0, false, 0.0);
  const pSpxs = projectSeries(initialPort, surplus, years, nominalReturn, divYield, 0.0, false, 0.25);
  const pCspx = projectSeries(initialPort, surplus, years, nominalReturn, divYield, 0.15, false, 0.25);
  const pVoo = projectSeries(initialPort, surplus, years, nominalReturn, divYield, 0.25, true, 0.25);

  const estEstateTax = estimateUsNraEstateTaxUsd(usSitusUsd);
  const vooFinalUsd = pVoo.gross / Math.max(1, input.fxIlsPerUsd);
  const vooTerminalEstateUsd = estimateUsNraEstateTaxUsd(vooFinalUsd);

  const projections: VehicleProjection[] = [
    {
      id: "ira_kh",
      label: "IRA Keren Hishtalmut (0% CGT Forever)",
      annualTaxDragPct: 0,
      usEstateTaxExposureUsd: 0,
      finalGrossIls: pKh.gross,
      finalAfterTaxIls: pKh.afterTax,
      taxSavedVsVooIls: r0(pKh.afterTax - pVoo.afterTax),
    },
    {
      id: "irish_swap_spxs",
      label: "Irish Swap UCITS (SPXS / 1183441 · 0% WHT)",
      annualTaxDragPct: 0,
      usEstateTaxExposureUsd: 0,
      finalGrossIls: pSpxs.gross,
      finalAfterTaxIls: pSpxs.afterTax,
      taxSavedVsVooIls: r0(pSpxs.afterTax - pVoo.afterTax),
    },
    {
      id: "irish_phys_cspx",
      label: "Irish Physical UCITS (CSPX / 1159250 · 15% WHT)",
      annualTaxDragPct: r2(divYield * 0.15 * 100),
      usEstateTaxExposureUsd: 0,
      finalGrossIls: pCspx.gross,
      finalAfterTaxIls: pCspx.afterTax,
      taxSavedVsVooIls: r0(pCspx.afterTax - pVoo.afterTax),
    },
    {
      id: "us_etf_voo",
      label: "US-Domiciled ETF (VOO / QQQ · 25% WHT + Estate Cliff)",
      annualTaxDragPct: r2(divYield * 0.25 * 100),
      usEstateTaxExposureUsd: vooTerminalEstateUsd,
      finalGrossIls: pVoo.gross,
      finalAfterTaxIls: pVoo.afterTax,
      taxSavedVsVooIls: 0,
    },
  ];

  // 3. Buy-Borrow-Die Israeli Liquidity Math
  const khBal = Math.max(0, input.existingKerenHishtalmutIls ?? 60_000);
  const maxLoan = r0(khBal * 0.8);
  const borrowAmt = Math.min(maxLoan, Math.max(0, input.liquidityNeededIls ?? maxLoan * 0.5));
  const prime = input.primeRate ?? 0.0575;
  const loanRate = Math.max(0.01, prime - 0.005);
  // Selling an equivalent appreciated taxable position (assuming 50% embedded gain) costs 12.5% of sale in immediate CGT
  const cgtAvoided = r0(borrowAmt * 0.5 * 0.25);
  const annualSpread = r0(borrowAmt * (nominalReturn - loanRate));

  // 4. ITO §92(a)(4)(b) Tax-Loss Harvesting vs Dividends & Interest
  const loss = Math.max(0, input.realizedCapitalLossIls ?? 0);
  const gains = Math.max(0, input.sameYearCapitalGainsIls ?? 0);
  const yieldInc = Math.max(0, input.sameYearDividendsAndInterestIls ?? 0);
  const offsetGains = Math.min(loss, gains);
  const remLossAfterGains = loss - offsetGains;
  const offsetYield = Math.min(remLossAfterGains, yieldInc);
  const carryforward = remLossAfterGains - offsetYield;
  const immediateTaxRefundIls = r0((offsetGains + offsetYield) * 0.25);

  return {
    years,
    usEstateTaxCliff: {
      usSitusUsd: r0(usSitusUsd),
      exemptCapUsd: WEALTH_2026_CAPS.usNraEstateExemptionUsd,
      exposedUsd: Math.max(0, r0(usSitusUsd - WEALTH_2026_CAPS.usNraEstateExemptionUsd)),
      estimatedEstateTaxUsd: estEstateTax,
      alertTriggered: usSitusUsd > WEALTH_2026_CAPS.usNraEstateExemptionUsd,
    },
    waterfall,
    projections,
    buyBorrowDie: {
      maxKerenLoanIls: maxLoan,
      loanRatePct: r2(loanRate * 100),
      cgtAvoidedOnBorrowIls: cgtAvoided,
      annualNetSpreadGainIls: annualSpread,
    },
    lossHarvesting: {
      offsetAgainstGainsIls: r0(offsetGains),
      offsetAgainstYieldIls: r0(offsetYield),
      carryforwardLossIls: r0(carryforward),
      immediateTaxRefundIls,
    },
  };
}
