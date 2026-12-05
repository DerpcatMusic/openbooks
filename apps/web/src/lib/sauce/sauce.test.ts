import { describe, expect, it } from "vite-plus/test";
import {
  GEMEL_INVESTMENT_CAP_ILS,
  IDF_36M_ZERO_IT_CEILING_ILS,
  IIA_TNUFA_MAX_GRANT_ILS,
  KH_SELF_EMPLOYED_CAP_ILS,
  buildMoneySauceCards,
  computeHomeStudioSauce,
  computeIdfWrapperOptimizer,
} from "./sauce.ts";

describe("Money Sauce simulator & arbitrage cards", () => {
  it("computes Home Studio 25%–33.3% utilities, 33% Mac/GPU, 15% audio gear, mobile >₪230 marginal rule, $214/$171 per-diem, and red guardrails", () => {
    const res = computeHomeStudioSauce({
      totalRooms: 3,
      arnonaMonthlyIls: 600,
      electricityMonthlyIls: 500,
      waterMonthlyIls: 120,
      vaadBaitMonthlyIls: 300,
      fiberInternetMonthlyIls: 140,
      computerGpuCapexIls: 15_000,
      audioGearCapexIls: 10_000,
      mobileMonthlyIls: 280,
      overseasDays: 5,
      claimSeparateHotelReceipts: false,
      marginalTaxAndBlRate: 0.3,
      isVatRegistered: true,
      vatRate: 0.18,
      usdIls: 3.65,
    });

    expect(res.studioSharePct).toBe(33.3);
    expect(res.overseasPerDiemRateUsd).toBe(214);
    expect(res.overseasPerDiemAnnualIls).toBe(Math.round(5 * 214 * 3.65));
    // Computer 33% on net-of-VAT 15,000 / 1.18 = 12,711.86 -> ~4,195
    expect(res.computerDepreciationAnnualIls).toBe(4195);
    // Audio 15% on net-of-VAT 10,000 / 1.18 = 8,474.58 -> ~1,271
    expect(res.audioDepreciationAnnualIls).toBe(1271);
    // Mobile >₪230/mo marginal rule: (280 - 230) * 12 / 1.18 = 508
    expect(res.mobileDeductibleAnnualIls).toBe(508);
    expect(res.inputVatRecoveredIls).toBeGreaterThan(3800);
    expect(res.guardrails.map((g) => g.id)).toEqual(["residential_rent_35_wht", "mas_shevach_building_dep"]);
    expect(res.guardrails.every((g) => g.blocked)).toBe(true);

    // Hotel-receipt toggle switches per-diem to $171/day
    const withHotel = computeHomeStudioSauce({
      totalRooms: 4,
      arnonaMonthlyIls: 0,
      electricityMonthlyIls: 0,
      waterMonthlyIls: 0,
      vaadBaitMonthlyIls: 0,
      fiberInternetMonthlyIls: 0,
      computerGpuCapexIls: 0,
      audioGearCapexIls: 0,
      mobileMonthlyIls: 200,
      overseasDays: 5,
      claimSeparateHotelReceipts: true,
      marginalTaxAndBlRate: 0.25,
      isVatRegistered: false,
      usdIls: 3.65,
    });
    expect(withHotel.studioSharePct).toBe(25);
    expect(withHotel.mobileDeductibleAnnualIls).toBe(0);
    expect(withHotel.overseasPerDiemRateUsd).toBe(171);
  });

  it("models 36-month IDF soldier shield (₪112,191 0% IT) and KH (₪20,566) + Gemel LeHashka'a (₪83,641) stack", () => {
    const opt = computeIdfWrapperOptimizer({
      taxableProfitIls: 85_000,
      serviceMonths: 36,
      dischargeIso: "2025-03-10",
      khDepositedIls: 5_000,
      gemelInvDepositedIls: 10_000,
    });

    expect(opt.totalCreditPoints).toBe(5.25);
    expect(opt.zeroItCeilingIls).toBe(IDF_36M_ZERO_IT_CEILING_ILS);
    expect(opt.inZeroItZone).toBe(true);
    expect(opt.voluntaryPensionTaxSavedBelowShieldIls).toBe(0);
    expect(opt.unusedZeroItHeadroomIls).toBe(112_191 - 85_000);
    expect(opt.khAnnualCapIls).toBe(KH_SELF_EMPLOYED_CAP_ILS);
    expect(opt.khRemainingRoomIls).toBe(20_566 - 5_000);
    expect(opt.gemelInvAnnualCapIls).toBe(GEMEL_INVESTMENT_CAP_ILS);
    expect(opt.gemelInvRemainingRoomIls).toBe(83_641 - 10_000);
    expect(opt.shieldExpiresYm).toBe("2028-03");
    expect(opt.decemberPullForwardTaxSavedIls).toBeGreaterThan(5000);
  });

  it("ranks all 9 arbitrage & grant cards by gainIls and moves completed items to the end", () => {
    const cards = buildMoneySauceCards({
      year: 2026,
      usdIls: 3.65,
      bizType: "osek-patur",
      vatRegistered: false,
      annualRevenueIls: 110_000,
      annualExpensesIls: 20_000,
      idleUsdCash: 40_000,
      usStripeIlsVolumeIls: 150_000,
      annualFxWireVolumeUsd: 50_000,
      annualUsdCardSpend: 15_000,
      annualRoyaltyGrossUsd: 8_000,
      annualHardwareAndVatSpendIls: 35_000,
    });

    expect(cards).toHaveLength(9);
    expect(cards[0]!.id).toBe("iia-tnufa-grant");
    expect(cards[0]!.gainIls).toBe(IIA_TNUFA_MAX_GRANT_ILS);

    // Verify descending order among unexecuted plays
    const gains = cards.filter((c) => !c.done).map((c) => c.gainIls);
    expect(gains).toEqual([...gains].sort((a, b) => b - a));

    // Marking top card done promotes the next play into Top 3 for /home
    const afterDone = buildMoneySauceCards({
      year: 2026,
      usdIls: 3.65,
      bizType: "osek-patur",
      vatRegistered: false,
      annualRevenueIls: 110_000,
      annualExpensesIls: 20_000,
      idleUsdCash: 40_000,
      usStripeIlsVolumeIls: 150_000,
      annualFxWireVolumeUsd: 50_000,
      annualUsdCardSpend: 15_000,
      annualRoyaltyGrossUsd: 8_000,
      annualHardwareAndVatSpendIls: 35_000,
      doneIds: ["iia-tnufa-grant"],
    });
    expect(afterDone.at(-1)!.id).toBe("iia-tnufa-grant");
    expect(afterDone.slice(0, 3).every((c) => !c.done)).toBe(true);
  });
});
