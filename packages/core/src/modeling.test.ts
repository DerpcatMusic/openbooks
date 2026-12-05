import { describe, expect, test } from "vite-plus/test";
import { buildThreeStatements, forecastProForma, type PeriodActivityInput } from "./modeling.ts";

describe("buildThreeStatements: double-entry 3-statement invariants", () => {
  const samplePeriods: PeriodActivityInput[] = [
    {
      period: "2026-01",
      revenue: { product: 12000, subscription: 8000, royalty: 2000 }, // 22,000
      cogs: { processingFees: 1100, morSplits: 480, contractorPayouts: 2400, hosting: 320 }, // 4,300
      opexCash: 6500,
      depreciationAndAmortization: 400,
      netInterest: 50,
      realizedFxGainLoss: -120,
      unrealizedFxGainLoss: 180,
      taxProvision: 2800,
      deltaPendingProcessor: 1500,
      deltaAccountsReceivable: 2000,
      deltaPrepaids: 600,
      deltaAccountsPayable: 900,
      deltaCreditCards: 450,
      deltaDeferredRevenue: 1200,
      deltaTaxAndVatPayable: 1800, // paid 1000 cash tax, accrued 1800
      capex: 3600,
      ownerContributions: 5000,
      ownerDistributions: 2000,
      deltaDebt: -500,
      deltaCta: 90,
    },
    {
      period: "2026-02",
      revenue: { product: 15000, subscription: 9500, royalty: 2200 }, // 26,700
      cogs: { processingFees: 1350, morSplits: 600, contractorPayouts: 2700, hosting: 350 }, // 5,000
      opexCash: 6800,
      depreciationAndAmortization: 500,
      netInterest: 40,
      realizedFxGainLoss: 95,
      unrealizedFxGainLoss: -210,
      taxProvision: 3600,
      deltaPendingProcessor: -800,
      deltaAccountsReceivable: -500,
      deltaPrepaids: -200,
      deltaAccountsPayable: -300,
      deltaCreditCards: -150,
      deltaDeferredRevenue: 400,
      deltaTaxAndVatPayable: -400, // quarterly advance remitted
      capex: 0,
      assetDisposals: 300,
      ownerContributions: 0,
      ownerDistributions: 3000,
      deltaDebt: -500,
      deltaCta: -45,
    },
  ];

  test("accrual basis: Income Statement, Balance Sheet rollforward, and Indirect Cash Flow tie to the cent", () => {
    const model = buildThreeStatements(samplePeriods, {
      basis: "accrual",
      currency: "ILS",
      opening: {
        cashAndEquivalents: 50000,
        pendingProcessorBalances: 1000,
        accountsReceivable: 3000,
        prepaids: 1200,
        netFixedAssets: 14400,
        accountsPayable: 2000,
        creditCards: 800,
        deferredRevenue: 1500,
        taxAndVatPayable: 4000,
        debt: 10000,
        contributedCapital: 30000,
        retainedEarnings: 21300,
        cta: 0,
      },
    });

    expect(model.openingBalanceSheet.isBalanced).toBe(true);
    expect(model.openingBalanceSheet.balanceSheetDiscrepancy).toBe(0);
    expect(model.totals.allBalanced).toBe(true);
    expect(model.totals.maxBalanceSheetDiscrepancy).toBeLessThanOrEqual(0.01);

    const p1 = model.periods[0]!;
    expect(p1.incomeStatement.revenue).toBe(22000);
    expect(p1.incomeStatement.cogs).toBe(4300);
    expect(p1.incomeStatement.grossProfit).toBe(17700);
    expect(p1.incomeStatement.ebitda).toBe(11200);
    expect(p1.incomeStatement.ebit).toBe(10800);
    // netInterestAndFx = 50 - 120 + 180 = +110 -> EBT = 10,910 -> Net Income = 8,110
    expect(p1.incomeStatement.ebt).toBe(10910);
    expect(p1.incomeStatement.netIncome).toBe(8110);

    // Retained Earnings_1 = 21,300 + 8,110 - 2,000 = 27,410
    expect(p1.balanceSheet.equity.retainedEarnings).toBe(27410);
    expect(p1.balanceSheet.balanceSheetDiscrepancy).toBe(0);
    expect(p1.cashFlowStatement.endingCash).toBe(p1.balanceSheet.assets.cashAndEquivalents);
    expect(p1.cashFlowStatement.cashReconciliationDiscrepancy).toBe(0);

    const p2 = model.periods[1]!;
    expect(p2.balanceSheet.balanceSheetDiscrepancy).toBe(0);
    expect(p2.cashFlowStatement.endingCash).toBe(p2.balanceSheet.assets.cashAndEquivalents);
    // Retained Earnings_2 = 27,410 + p2.netIncome - 3,000
    expect(p2.balanceSheet.equity.retainedEarnings).toBe(27410 + p2.incomeStatement.netIncome - 3000);
  });

  test("cash basis: folds working-capital timing into cash P&L while matching exact cash balance", () => {
    const accrualModel = buildThreeStatements(samplePeriods, {
      basis: "accrual",
      opening: { cashAndEquivalents: 50000, netFixedAssets: 14400, debt: 10000, contributedCapital: 54400 },
    });
    const cashModel = buildThreeStatements(samplePeriods, {
      basis: "cash",
      opening: { cashAndEquivalents: 50000, netFixedAssets: 14400, debt: 10000, contributedCapital: 54400 },
    });

    expect(cashModel.totals.allBalanced).toBe(true);
    // Cash ending balance is identical regardless of reporting basis!
    expect(cashModel.totals.endingCash).toBe(accrualModel.totals.endingCash);
    // Under cash basis, AR/AP/Prepaids/DeferredRev/TaxPayable are 0 on BS
    const lastBs = cashModel.periods.at(-1)!.balanceSheet;
    expect(lastBs.assets.accountsReceivable).toBe(0);
    expect(lastBs.liabilities.accountsPayable).toBe(0);
    expect(lastBs.liabilities.deferredRevenue).toBe(0);
  });
});

describe("forecastProForma: 12–36 month multi-stream scenario engine", () => {
  test("models Matari Audio (plugins) + AnatoMe (subscriptions) + Derpcat (royalties) across 36 months in <10ms", () => {
    const t0 = performance.now();
    const res = forecastProForma({
      startMonth: "2027-01",
      months: 36,
      reportingCurrency: "ILS",
      usdIls: (m) => 3.62 + m * 0.005,
      opening: {
        cashAndEquivalents: 80000,
        netFixedAssets: 18000,
        taxAndVatPayable: 12000,
        contributedCapital: 50000,
      },
      initialTaxReserve: 12000,
      productStreams: [
        {
          id: "matari-plugins",
          name: "Matari Audio Plugins (KONTRA / KURV)",
          currency: "USD",
          monthlyTraffic: 12000,
          monthlyTrafficGrowthRate: 0.03,
          conversionRate: 0.022,
          asp: 69,
          refundRate: 0.03,
          promoMultipliers: { "2027-11": 2.4, "2028-11": 2.5, "2029-11": 2.5 },
          morSplitRate: 0.05,
        },
      ],
      subscriptionStreams: [
        {
          id: "anatome-vod",
          name: "AnatoMe Pilates VOD",
          currency: "ILS",
          initialSubscribers: 40,
          monthlyNewSubscribers: 25,
          newSubscriberGrowthRate: 0.02,
          monthlyChurnRate: 0.06,
          arpu: 149,
          instructorSessionsPerMonth: 8,
          instructorPayoutPerSession: 450,
        },
      ],
      royaltyStreams: [
        {
          id: "derpcat-catalog",
          name: "Derpcat Music Catalog",
          currency: "USD",
          baselineMonthlyGross: 1400,
          monthlyCatalogRate: -0.01,
          scheduledReleases: [
            { month: "2027-04", initialMonthlyGross: 900, monthlyRateAfterRelease: -0.05 },
            { month: "2028-02", initialMonthlyGross: 1100, monthlyRateAfterRelease: -0.04 },
          ],
          usWithholdingRate: 0.1,
          distributorFeeRate: 0.08,
        },
      ],
      costs: {
        processorFeePct: 0.061,
        processorFixedFeePerTxn: 0.3,
        processorFixedFeeCurrency: "USD",
        contractorRevSharePct: 0.04,
        hostingVariablePct: 0.02,
        fixedMonthlyBurn: 9500,
        fixedBurnCurrency: "ILS",
        fixedBurnMonthlyGrowthRate: 0.003,
        capexSchedule: { "2027-06": 12000 },
        depreciationUsefulLifeMonths: 36,
        effectiveTaxAndBtlRate: 0.28,
        payTaxesQuarterly: false,
      },
    });
    const wallMs = performance.now() - t0;

    expect(wallMs).toBeLessThan(25);
    expect(res.comparison.elapsedMs).toBeLessThan(10);
    expect(res.horizonMonths).toBe(36);
    expect(res.endMonth).toBe("2029-12");

    // Verify all 36 months across all 3 scenarios maintain exact 3-statement balance!
    for (const sc of ["BASE", "BULL", "BEAR"] as const) {
      const f = res.scenarios[sc];
      expect(f.months).toHaveLength(36);
      expect(f.statements.totals.allBalanced).toBe(true);
      expect(f.statements.totals.maxBalanceSheetDiscrepancy).toBeLessThanOrEqual(0.01);
      for (const m of f.months) {
        expect(m.unencumberedCash).toBeCloseTo(m.cumulativeCash - m.taxReserveBalance, 2);
      }
    }

    // BULL strictly outperforms BASE which strictly outperforms BEAR
    expect(res.scenarios.BULL.summary.totalRevenue).toBeGreaterThan(res.scenarios.BASE.summary.totalRevenue);
    expect(res.scenarios.BASE.summary.totalRevenue).toBeGreaterThan(res.scenarios.BEAR.summary.totalRevenue);
    expect(res.scenarios.BULL.summary.endingUnencumberedCash).toBeGreaterThan(res.scenarios.BEAR.summary.endingUnencumberedCash);

    // Promo multiplier on Black Friday (Nov 2027 = index 10) spikes product revenue over Oct 2027 (index 9)
    const oct27 = res.scenarios.BASE.months[9]!;
    const nov27 = res.scenarios.BASE.months[10]!;
    expect(nov27.period).toBe("2027-11");
    expect(nov27.productRevenue).toBeGreaterThan(oct27.productRevenue * 2);

    // Subscription rollforward exact formula check for Month 1 (index 0): Subs_0 = 40*(1 - 0.06) + 25 = 62.6 -> MRR = 62.6 * 149 = 9327.4
    const m0 = res.scenarios.BASE.months[0]!;
    expect(m0.activeSubscribers).toBe(62.6);
    expect(m0.mrr).toBe(9327.4);
  });

  test("identifies exact break-even month when scaling from initial burn into profitability", () => {
    const res = forecastProForma({
      startMonth: "2027-01",
      months: 18,
      reportingCurrency: "USD",
      opening: { cashAndEquivalents: 50000, contributedCapital: 50000 },
      subscriptionStreams: [
        {
          id: "saas",
          name: "Core SaaS",
          currency: "USD",
          initialSubscribers: 10,
          monthlyNewSubscribers: 30,
          monthlyChurnRate: 0.02,
          arpu: 50,
        },
      ],
      costs: {
        processorFeePct: 0.029,
        processorFixedFeePerTxn: 0.3,
        fixedMonthlyBurn: 4500,
        fixedBurnCurrency: "USD",
        effectiveTaxAndBtlRate: 0.2,
      },
    });

    // Month 1 (Jan): Subs=39.8, MRR=$1,990 (< $4,500 burn -> negative EBITDA)
    // Month 2 (Feb): Subs=69.004, MRR=$3,450.20 (< $4,500 burn -> negative EBITDA)
    // Month 3 (Mar, index 3): Subs=97.624, MRR=$4,881.20 -> Gross Profit $4,710.36 > $4,500 burn -> crosses break-even!
    expect(res.scenarios.BASE.months[0]!.ebitda).toBeLessThan(0);
    expect(res.scenarios.BASE.months[1]!.ebitda).toBeLessThan(0);
    expect(res.scenarios.BASE.months[2]!.ebitda).toBeGreaterThan(0);
    expect(res.scenarios.BASE.breakEvenMonth).toBe("2027-03");
    expect(res.scenarios.BASE.breakEvenMonthIndex).toBe(3);
    expect(res.scenarios.BULL.breakEvenMonthIndex!).toBeLessThanOrEqual(res.scenarios.BASE.breakEvenMonthIndex!);
    expect(res.scenarios.BEAR.breakEvenMonthIndex!).toBeGreaterThan(res.scenarios.BASE.breakEvenMonthIndex!);
  });
});
