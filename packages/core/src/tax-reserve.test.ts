import { describe, expect, test } from "vite-plus/test";
import { computeTaxReserveSweep, projectStatutoryTaxBuckets } from "./tax-reserve.ts";

describe("Dynamic Real-Time Tax-Reserve Auto-Sweep Engine", () => {
  test("breaks down Israeli Income Tax, Bituach Leumi (with §47א 52% deduction), Mandatory Pension, VAT, US FTC, and State Fees", () => {
    const buckets = projectStatutoryTaxBuckets({
      domesticTaxableProfitIls: 150000,
      foreignTaxableProfitIls: 100000,
      foreignWithholdingIls: 8000,
      netVatIls: 27000,
      ytdPensionContributedIls: 3000,
      stateAnnualFeesIls: 1460, // $400 Delaware @ 3.65
      schedule: { creditPoints: 2.25 },
    });

    expect(buckets.ilIncomeTax).toBeGreaterThan(25000);
    expect(buckets.bituachLeumi).toBeGreaterThan(25000);
    expect(buckets.ilVat).toBe(27000);
    expect(buckets.mandatoryPension).toBeGreaterThan(10000);
    // Foreign withholding ($8,000 ILS) is fully creditable since marginal IL tax on 100k foreign profit exceeds 8,000 ILS
    expect(buckets.usWithholdingCredit).toBe(8000);
    expect(buckets.stateAnnualFees).toBe(1460);
  });

  test("computes exact incremental sweep on incoming payout P_t with Output VAT and Creditable US Withholding", () => {
    // Baseline before payout P_t
    const before = computeTaxReserveSweep({
      usdIlsRate: 3.65,
      vatTrack: "osek-murshe",
      ytdDomesticTurnoverIls: 180000,
      ytdForeignTaxableProfitIls: 40000,
      ytdDeductibleExpensesIls: 30000,
      ytdNetVatAccruedIls: 9000,
      ytdForeignWithholdingIls: 2000,
      ytdTaxesAndBtlPaidIls: 15000,
      ytdAlreadyReservedIls: 35000,
      unpaidStateAnnualFeesUsd: 400,
      cashBalances: {
        operatingIls: 40000,
        operatingUsd: 10000,
        earmarkedReserveIls: 35000,
      },
    });

    // Now receive a domestic VAT-liable payout of 20,000 ILS + 18% VAT (3,600 ILS)
    const afterDom = computeTaxReserveSweep({
      usdIlsRate: 3.65,
      vatTrack: "osek-murshe",
      ytdDomesticTurnoverIls: 180000,
      ytdForeignTaxableProfitIls: 40000,
      ytdDeductibleExpensesIls: 30000,
      ytdNetVatAccruedIls: 9000,
      ytdForeignWithholdingIls: 2000,
      ytdTaxesAndBtlPaidIls: 15000,
      ytdAlreadyReservedIls: before.requiredReserveIls, // 100% caught up prior to P_t!
      unpaidStateAnnualFeesUsd: 400,
      cashBalances: {
        operatingIls: 63600,
        operatingUsd: 10000,
        earmarkedReserveIls: before.requiredReserveIls,
      },
      incomingPayout: {
        amount: 20000,
        currency: "ILS",
        isDomesticVatable: true, // +3,600 ILS Output VAT
      },
    });

    // Since prior liability was 100% reserved, incremental sweep equals exact increase in annual liability + 3,600 ILS Output VAT!
    expect(afterDom.incrementalSweepIls).toBeCloseTo(afterDom.requiredReserveIls - before.requiredReserveIls, 1);
    expect(afterDom.incrementalSweepIls).toBeGreaterThan(3600 + 20000 * 0.25); // Output VAT + marginal IL tax + BL
    expect(afterDom.incrementalSweepUsd).toBeCloseTo(afterDom.incrementalSweepIls / 3.65, 2);

    // Foreign royalty payout ($5,000 USD = 18,250 ILS) with 10% US treaty withholding ($500 USD = 1,825 ILS) reduces sweep by exact creditable withholding!
    const afterForeignNoWh = computeTaxReserveSweep({
      usdIlsRate: 3.65,
      vatTrack: "osek-murshe",
      ytdDomesticTurnoverIls: 180000,
      ytdForeignTaxableProfitIls: 40000,
      ytdDeductibleExpensesIls: 30000,
      ytdNetVatAccruedIls: 9000,
      ytdForeignWithholdingIls: 2000,
      ytdTaxesAndBtlPaidIls: 15000,
      ytdAlreadyReservedIls: before.requiredReserveIls,
      unpaidStateAnnualFeesUsd: 400,
      cashBalances: { operatingUsd: 15000, earmarkedReserveIls: before.requiredReserveIls },
      incomingPayout: { amount: 5000, currency: "USD", foreignTaxWithheld: 0 },
    });
    const afterForeignWithWh = computeTaxReserveSweep({
      usdIlsRate: 3.65,
      vatTrack: "osek-murshe",
      ytdDomesticTurnoverIls: 180000,
      ytdForeignTaxableProfitIls: 40000,
      ytdDeductibleExpensesIls: 30000,
      ytdNetVatAccruedIls: 9000,
      ytdForeignWithholdingIls: 2000,
      ytdTaxesAndBtlPaidIls: 15000,
      ytdAlreadyReservedIls: before.requiredReserveIls,
      unpaidStateAnnualFeesUsd: 400,
      cashBalances: { operatingUsd: 14500, earmarkedReserveIls: before.requiredReserveIls },
      incomingPayout: { amount: 5000, currency: "USD", foreignTaxWithheld: 500 },
    });

    expect(afterForeignNoWh.incrementalSweepIls).toBeGreaterThan(4000);
    expect(afterForeignNoWh.incrementalSweepIls - afterForeignWithWh.incrementalSweepIls).toBeCloseTo(500 * 3.65, 1);
  });

  test("alerts immediately on underfunded earmarked reserve, cash below tax liability, and Osek Patur ceiling breach", () => {
    const underfunded = computeTaxReserveSweep({
      usdIlsRate: 3.65,
      vatTrack: "osek-zair",
      ytdDomesticTurnoverIls: 125000, // Breaches 122,833 ILS ceiling!
      ytdForeignTaxableProfitIls: 80000, // Transparent foreign income also blocks zair 30%!
      ytdDeductibleExpensesIls: 15000,
      cashBalances: {
        operatingIls: 20000,
        earmarkedReserveIls: 5000, // Total cash 25,000 ILS < required tax reserve!
      },
    });

    expect(underfunded.isReserveFullyFunded).toBe(false);
    expect(underfunded.spendableCashIls).toBeLessThan(0);
    expect(underfunded.unencumberedCashIls).toBe(0);
    expect(underfunded.alerts.map((a) => a.code)).toContain("CASH_BELOW_REQUIRED_RESERVE");
    expect(underfunded.alerts.map((a) => a.code)).toContain("OSEK_PATUR_CEILING_EXCEEDED");
  });
});
