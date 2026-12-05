import { describe, expect, test } from "vite-plus/test";
import {
  arr,
  breakEvenRevenue,
  breakEvenUnits,
  burnAndRunway,
  cac,
  cacPaybackMonths,
  cashConversionCycle,
  cohortNdr,
  contributionMargin,
  dio,
  discountedPaybackPeriod,
  dpo,
  dso,
  grossMargin,
  grossRevenueChurnRate,
  irr,
  logoChurnRate,
  ltv,
  ltvToCac,
  mrrWaterfall,
  netMargin,
  netWorkingCapital,
  npv,
  operatingMargin,
  paybackPeriod,
  roe,
  roi,
  roic,
  roiFromProfit,
} from "./metrics.ts";

describe("Return Metrics (ROI, ROIC, ROE)", () => {
  test("roi and roiFromProfit compute exact returns and guard zero/negative cost", () => {
    expect(roi(1500, 1000)).toBeCloseTo(0.5, 10);
    expect(roi(800, 1000)).toBeCloseTo(-0.2, 10);
    expect(roi(1000, 1000)).toBe(0);
    expect(roiFromProfit(500, 1000)).toBeCloseTo(0.5, 10);
    expect(roi(1500, 0)).toBeNull();
    expect(roi(1500, -100)).toBeNull();
    expect(roi(Number.NaN, 100)).toBeNull();
  });

  test("roic computes NOPAT / InvestedCapital subtracting excess cash", () => {
    // EBIT = 50k, tax = 20% -> NOPAT = 40k; Debt = 50k + Equity = 170k - ExcessCash = 20k -> InvestedCapital = 200k -> ROIC = 0.20
    expect(roic(50000, 0.2, 50000, 170000, 20000)).toBeCloseTo(0.2, 10);
    expect(roic(50000, 0.2, 10000, 10000, 25000)).toBeNull(); // excess cash >= total capital -> invested capital <= 0
    expect(roic(50000, 1.5, 50000, 100000)).toBeNull();
  });

  test("roe computes netIncome / avgEquity", () => {
    expect(roe(30000, 150000)).toBeCloseTo(0.2, 10);
    expect(roe(-15000, 150000)).toBeCloseTo(-0.1, 10);
    expect(roe(30000, 0)).toBeNull();
  });
});

describe("Margins & Break-Even Math", () => {
  test("grossMargin, contributionMargin, operatingMargin, netMargin", () => {
    expect(grossMargin(10000, 2500)).toBeCloseTo(0.75, 10);
    expect(contributionMargin(10000, 3500)).toBeCloseTo(0.65, 10);
    expect(operatingMargin(2200, 10000)).toBeCloseTo(0.22, 10);
    expect(netMargin(-500, 10000)).toBeCloseTo(-0.05, 10);
    expect(grossMargin(0, 100)).toBeNull();
    expect(contributionMargin(-10, 5)).toBeNull();
    expect(operatingMargin(100, 0)).toBeNull();
    expect(netMargin(100, 0)).toBeNull();
  });

  test("breakEvenUnits and breakEvenRevenue", () => {
    // Fixed costs $9,000, price $60, variable cost $15 -> unit contribution $45 -> 200 units -> $12,000 revenue (CM% = 0.75)
    expect(breakEvenUnits(9000, 60, 15)).toBe(200);
    expect(breakEvenRevenue(9000, 0.75)).toBe(12000);
    expect(breakEvenUnits(0, 60, 15)).toBe(0);
    expect(breakEvenRevenue(0, 0.75)).toBe(0);
    // Underwater unit economics (price <= variable cost) cannot break even
    expect(breakEvenUnits(9000, 15, 15)).toBeNull();
    expect(breakEvenUnits(9000, 10, 15)).toBeNull();
    expect(breakEvenRevenue(9000, 0)).toBeNull();
    expect(breakEvenRevenue(9000, 1.2)).toBeNull();
  });
});

describe("Burn, Unencumbered Runway & Working Capital", () => {
  test("burnAndRunway separates raw runway from unencumbered runway (ring-fencing tax reserves)", () => {
    // 100,000 ILS cash, 40,000 ILS owed to ITA/VAT/BTL -> only 60,000 ILS spendable!
    // Inflows 10,000, Outflows 20,000 -> Net Burn = 10,000/mo -> Raw = 10 mo, Unencumbered = 6 mo!
    const br = burnAndRunway(100000, 40000, 10000, 20000);
    expect(br.grossBurn).toBe(20000);
    expect(br.netBurn).toBe(10000);
    expect(br.unencumberedCash).toBe(60000);
    expect(br.rawRunwayMonths).toBe(10);
    expect(br.unencumberedRunwayMonths).toBe(6);

    // Tax reserve exceeds cash balance -> unencumbered runway is 0 immediately!
    const underReserved = burnAndRunway(30000, 45000, 5000, 15000);
    expect(underReserved.rawRunwayMonths).toBe(3);
    expect(underReserved.unencumberedCash).toBe(0);
    expect(underReserved.unencumberedRunwayMonths).toBe(0);

    // Cash-flow positive -> Infinite runway
    const profitable = burnAndRunway(80000, 20000, 25000, 15000);
    expect(profitable.isBurning).toBe(false);
    expect(profitable.netBurn).toBe(-10000);
    expect(profitable.rawRunwayMonths).toBe(Infinity);
    expect(profitable.unencumberedRunwayMonths).toBe(Infinity);
  });

  test("netWorkingCapital and Cash Conversion Cycle (DIO, DSO, DPO)", () => {
    expect(netWorkingCapital(25000, 15000)).toBe(10000);
    expect(
      netWorkingCapital({
        accountsReceivable: 12000,
        prepaids: 3000,
        pendingProcessorBalances: 5000,
        accountsPayable: 4000,
        deferredRevenue: 6000,
        taxAndVatPayable: 2000,
      }),
    ).toBe(8000);

    const dsoDays = dso(36500, 365000)!; // 36.5 days
    const dioDays = dio(10000, 182500)!; // 20 days
    const dpoDays = dpo(15000, 182500)!; // 30 days
    expect(dsoDays).toBeCloseTo(36.5, 8);
    expect(dioDays).toBeCloseTo(20, 8);
    expect(dpoDays).toBeCloseTo(30, 8);
    expect(cashConversionCycle(dioDays, dsoDays, dpoDays)).toBeCloseTo(26.5, 8);
    expect(dso(100, 0)).toBeNull();
    expect(dio(100, 0)).toBeNull();
    expect(dpo(100, 0)).toBeNull();
  });
});

describe("SaaS & Digital Product Unit Economics", () => {
  test("mrrWaterfall, arr, cohortNdr, churn rates, CAC, LTV, LTV:CAC, and CAC payback", () => {
    const wf = mrrWaterfall(10000, 2500, 800, 300, 500);
    expect(wf).toEqual({
      prevMrr: 10000,
      newMrr: 2500,
      expansionMrr: 800,
      contractionMrr: 300,
      churnedMrr: 500,
      netNewMrr: 2500,
      endingMrr: 12500,
      endingArr: 150000,
      growthRate: 0.25,
      quickRatio: 3300 / 800,
    });
    expect(arr(12500)).toBe(150000);

    // NDR = (10000 + 1200 - 300 - 400) / 10000 = 1.05 (105% net dollar retention)
    expect(cohortNdr(10000, 1200, 300, 400)).toBeCloseTo(1.05, 10);
    expect(logoChurnRate(6, 120)).toBeCloseTo(0.05, 10);
    expect(grossRevenueChurnRate(300, 500, 10000)).toBeCloseTo(0.08, 10);

    const cacVal = cac(12000, 40)!; // $300 CAC
    const ltvVal = ltv(150, 0.8, 0.05)!; // ($150 * 0.8) / 0.05 = $2,400 LTV
    expect(cacVal).toBe(300);
    expect(ltvVal).toBe(2400);
    expect(ltvToCac(ltvVal, cacVal)).toBe(8);
    expect(cacPaybackMonths(cacVal, 150, 0.8)).toBe(2.5); // $300 / $120 monthly gross profit = 2.5 months

    expect(cac(1000, 0)).toBeNull();
    expect(ltv(150, 0.8, 0)).toBeNull();
    expect(ltvToCac(ltvVal, 0)).toBeNull();
    expect(cacPaybackMonths(300, 0, 0.8)).toBeNull();
  });
});

describe("Capital Budgeting (NPV, IRR, Payback, Discounted Payback)", () => {
  test("npv and irr cross-validate to machine precision across normal, delayed, negative, and non-monotonic flows", () => {
    const cfs = [-10000, 3000, 4200, 6800];
    const r = irr(cfs)!;
    expect(r).toBeGreaterThan(0.16);
    expect(r).toBeLessThan(0.17);
    expect(npv(r, cfs)!).toBeCloseTo(0, 8);

    // Exact analytic check: [-1000, 0, 0, 1331] -> (1+r)^3 = 1.331 -> r = 0.10
    expect(irr([-1000, 0, 0, 1331])!).toBeCloseTo(0.1, 9);

    // Negative return: [-1000, 600] -> r = -0.40
    expect(irr([-1000, 600])!).toBeCloseTo(-0.4, 9);

    // Non-monotonic cash flows (two sign changes: [-1000, 2300, -1320] has roots at r = 0.10 and r = 0.20)
    const nonMono = [-1000, 2300, -1320];
    const rNonMono = irr(nonMono)!;
    expect(npv(rNonMono, nonMono)!).toBeCloseTo(0, 8);
    // Closest to r = 0 is r = 0.10
    expect(rNonMono).toBeCloseTo(0.1, 6);

    // Edge cases with no sign change -> null
    expect(irr([-500, -200, -100])).toBeNull();
    expect(irr([500, 200, 100])).toBeNull();
    expect(npv(-1, cfs)).toBeNull();
  });

  test("paybackPeriod and discountedPaybackPeriod compute exact fractional recovery periods", () => {
    const cfs = [-1000, 400, 400, 500];
    // After yr 1: -600; after yr 2: -200; in yr 3 recovers 200 / 500 = 0.4 -> 2.4 years
    expect(paybackPeriod(cfs)).toBeCloseTo(2.4, 10);

    // At 10% discount: yr0=-1000, yr1=363.636, yr2=330.579 (cum=-305.785), yr3=375.657 -> 2 + 305.785/375.657 = 2.8140 years
    const dpb = discountedPaybackPeriod(0.1, cfs)!;
    expect(dpb).toBeGreaterThan(2.81);
    expect(dpb).toBeLessThan(2.82);

    // Never pays back under high discount rate
    expect(discountedPaybackPeriod(0.5, cfs)).toBeNull();
    expect(paybackPeriod([-1000, 200, 300])).toBeNull();
  });
});
