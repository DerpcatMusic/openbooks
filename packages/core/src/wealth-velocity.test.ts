import { describe, expect, it } from "vite-plus/test";
import { estimateUsNraEstateTaxUsd, evaluateWealthVelocity } from "./wealth-velocity.ts";

describe("Wealth Velocity & Tax-Free Compounding Engine", () => {
  it("flags US Non-Resident Alien $60k Estate Tax cliff accurately", () => {
    expect(estimateUsNraEstateTaxUsd(59_999)).toBe(0);
    expect(estimateUsNraEstateTaxUsd(60_000)).toBe(0);
    expect(estimateUsNraEstateTaxUsd(500_000)).toBeGreaterThan(140_000);
  });

  it("proves IRA Keren Hishtalmut & Synthetic Swap Irish UCITS (SPXS) beat VOO & CSPX with $0 US Estate Tax", () => {
    const rep = evaluateWealthVelocity({
      fxIlsPerUsd: 3.65,
      annualInvestableSurplusIls: 80_000,
      existingLiquidPortfolioIls: 50_000,
      usSitusEquitiesUsd: 75_000,
      years: 20,
      realizedCapitalLossIls: 10_000,
      sameYearCapitalGainsIls: 4_000,
      sameYearDividendsAndInterestIls: 8_000,
    });
    expect(rep.usEstateTaxCliff.alertTriggered).toBe(true);
    const byId = Object.fromEntries(rep.projections.map((p) => [p.id, p]));
    expect(byId.ira_kh!.finalAfterTaxIls).toBeGreaterThan(byId.irish_swap_spxs!.finalAfterTaxIls);
    expect(byId.irish_swap_spxs!.finalAfterTaxIls).toBeGreaterThan(byId.us_etf_voo!.finalAfterTaxIls);
    expect(byId.irish_swap_spxs!.finalAfterTaxIls).toBeGreaterThan(byId.irish_phys_cspx!.finalAfterTaxIls);
    expect(byId.irish_swap_spxs!.usEstateTaxExposureUsd).toBe(0);
    expect(byId.irish_phys_cspx!.usEstateTaxExposureUsd).toBe(0);
    expect(byId.us_etf_voo!.usEstateTaxExposureUsd).toBeGreaterThan(100_000);
    expect(rep.lossHarvesting).toEqual({
      offsetAgainstGainsIls: 4_000,
      offsetAgainstYieldIls: 6_000,
      carryforwardLossIls: 0,
      immediateTaxRefundIls: 2_500,
    });
  });
});
