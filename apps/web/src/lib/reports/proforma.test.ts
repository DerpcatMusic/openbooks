import { describe, expect, test } from "vite-plus/test";
import { applyScenarioPreset, computeForm1219Bridge, computeIrr, computeNpv, computeUnitEconomics, projectProForma, type Form1219Input } from "./proforma.ts";

describe("proforma: 12-month projection & presets", () => {
  test("projects compounding net growth, processor fees, OpEx, tax reserves, and spendable cash", () => {
    const res = projectProForma(
      {
        startingCash: 20_000,
        baseMonthlyRevenue: 10_000,
        monthlyGrowthPct: 6,
        monthlyChurnPct: 1, // +5% net monthly growth
        processorFeePct: 5, // 95% gross margin
        fixedMonthlyOpex: 4_000,
        usdIlsFx: 3.6,
        effectiveTaxReservePct: 25,
      },
      "2026-01",
      "USD",
    );

    expect(res.months).toHaveLength(12);
    expect(res.months[0]).toMatchObject({
      ym: "2026-01",
      revenue: 10_000,
      cogs: 500,
      grossProfit: 9_500,
      operatingProfit: 5_500,
      taxReserve: 1_375,
      netAfterTax: 4_125,
      endingGrossCash: 25_500,
      endingSpendableCash: 24_125,
      convertedSpendableCash: 86_850,
    });
    expect(res.totals.cashZeroMonth).toBeNull();
    expect(res.totals.arrMonth12).toBeGreaterThan(190_000);
  });

  test("detects exact cash-zero month under Bear burn scenario", () => {
    const bear = applyScenarioPreset(
      {
        startingCash: 9_000,
        baseMonthlyRevenue: 2_000,
        monthlyGrowthPct: 5,
        monthlyChurnPct: 2,
        processorFeePct: 5,
        fixedMonthlyOpex: 5_000,
        usdIlsFx: 3.65,
        effectiveTaxReservePct: 25,
      },
      "bear",
    );
    const res = projectProForma(bear, "2026-01", "USD");
    expect(res.totals.cashZeroMonth).toBe(3);
    expect(res.totals.endingSpendableCash).toBeLessThan(0);
  });
});

describe("proforma: unit economics, ROI, ROIC, NPV & IRR", () => {
  test("computes LTV, CAC, LTV:CAC, Payback, Break-Even, ROI, ROIC, NPV & IRR from first principles", () => {
    const u = computeUnitEconomics({
      mrr: 10_000,
      arpu: 50,
      grossMarginPct: 92,
      variableCostPct: 2,
      monthlyChurnPct: 3,
      cac: 180,
      fixedMonthlyOpex: 3_600,
      investedCapital: 12_000,
      annualNetProfit: 24_000,
      annualDiscountRatePct: 10,
      monthlyCashFlows: Array.from({ length: 12 }, () => 2_000),
    });

    expect(u.arr).toBe(120_000);
    expect(u.contributionMarginPct).toBe(90);
    expect(u.contributionPerCustomer).toBe(45);
    expect(u.breakEvenRevenue).toBe(4_000);
    expect(u.breakEvenCustomers).toBe(80);
    expect(u.ltv).toBe(1_500);
    expect(u.ltvToCac).toBeCloseTo(8.33, 2);
    expect(u.cacPaybackMonths).toBe(4);
    expect(u.roiPct).toBe(100);
    expect(u.roicPct).toBe(200);
    expect(u.npv).toBeGreaterThan(10_500);
    expect(u.irrAnnualPct).toBeGreaterThan(250);
  });

  test("computeNpv and computeIrr agree at NPV(IRR) = 0", () => {
    const stream = [-10_000, 1_200, 1_200, 1_200, 1_200, 1_200, 1_200, 1_200, 1_200, 1_200, 1_200, 1_200, 1_200];
    const annualIrrPct = computeIrr(stream, 12);
    expect(annualIrrPct).not.toBeNull();
    const monthlyRate = Math.pow(1 + annualIrrPct! / 100, 1 / 12) - 1;
    expect(Math.abs(computeNpv(monthlyRate, stream))).toBeLessThan(0.05);
  });

  test("computeIrr returns null when all cash flows have the same sign", () => {
    expect(computeIrr([100, 200, 300], 12)).toBeNull();
    expect(computeIrr([-100, -200], 12)).toBeNull();
  });
});

describe("proforma: Form 1219 (הצהרת הון) Net-Worth Bridge", () => {
  test("flags positive unexplained capital variance (audit risk) vs reconciled net worth", () => {
    const baseInput: Form1219Input = {
      todayIso: "2026-03-21",
      config: {
        baselineDate: "2025-03-21",
        baselineNetWorthIls: 250_000,
        monthlyLivingExpensesIls: 7_000,
        unrealizedGainsAdjustmentIls: 10_000,
      },
      cumulativeTaxableProfitIls: 180_000,
      booksTaxesPaidIls: 26_000,
      booksExemptInflowsIls: 12_000,
      booksPersonalSpendIls: 60_000,
      currentRecordedNetWorthIls: 410_000,
    };

    const risky = computeForm1219Bridge(baseInput);
    expect(risky.status).toBe("unexplained_gain");
    expect(risky.unexplainedVarianceIls).toBeGreaterThan(60_000);

    const clean = computeForm1219Bridge({
      ...baseInput,
      currentRecordedNetWorthIls: 342_000,
    });
    expect(clean.status).toBe("reconciled");
    expect(Math.abs(clean.unexplainedVarianceIls)).toBeLessThan(1_000);
  });
});
