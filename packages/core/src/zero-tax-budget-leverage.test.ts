import { describe, expect, it } from "vite-plus/test";
import { computeZeroTaxBudget, evaluateBrokerageLeverage } from "./zero-tax-budget-leverage.ts";

describe("2026 Zero-Tax Budget & Crash-Proof Leverage Engine", () => {
  it("computes the exact ₪166,108 gross sweet spot at ₪45k §17 ops with ₪0 Income Tax", () => {
    const b = computeZeroTaxBudget({ annualGrossRevenueIls: 166_108, annualSection17DeductionsIls: 45_000 });
    expect(b.netBusinessProfitIls).toBe(121_108);
    expect(b.estimatedIncomeTaxIls).toBe(0);
    expect(b.maxZeroTaxGrossRevenueIls).toBe(166_108);
    expect(b.envelopes).toHaveLength(4);
  });

  it("enforces crash-proof LTV math and detects the ITO §101A(b) margin trap vs §92 SPX Box Spread", () => {
    const safe = evaluateBrokerageLeverage({ portfolioUsd: 100_000, borrowUsd: 28_000, maintenanceMargin: 0.3, realizedGainUsd: 20_000 });
    expect(safe.safeFor40PctCrash).toBe(true);
    expect(safe.marginCallDrawdownPct).toBe(60);
    expect(safe.ibkrMarginBeatsNoDeduct).toBe(false); // $1,509 < $3,333 (16.67% of $20k gain)
    expect(safe.boxSpreadAfterTaxRatePct).toBeCloseTo(3.79, 1);
  });
});
