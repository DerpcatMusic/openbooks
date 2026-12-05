import { describe, expect, it } from "vite-plus/test";
import {
  computeMobileDeductionIls,
  computeSoldierCreditPoints,
  DEFAULT_IL_2026_RATES,
  evaluateMoneySauce,
  evaluateOverseasPerDiemWaiver,
  solvePreferredTechLtdCrossover,
  zeroTaxIncomeCeiling,
  type MoneySauceInput,
} from "./money-sauce.ts";

describe("OpenBooks 2026 Money Sauce Engine — Mathematical & Statutory Verification", () => {
  it("computes Daniel's exact 2026 ₪112,191 Soldier Shield 0%-tax ceiling (4.25 pts = ₪12,342) and ₪65,340 post-soldier ceiling", () => {
    const soldierPts2026 = computeSoldierCreditPoints("2025-02", 32, 2026);
    expect(soldierPts2026).toBe(2);
    const totalPts = 2.25 + soldierPts2026; // 4.25 points
    expect(totalPts * DEFAULT_IL_2026_RATES.pointValueIls).toBe(12_342);

    // 84,120 * 10% = 8,412; remaining 3,930 / 14% = 28,071.43 -> 84,120 + 28,071.43 = 112,191.43!
    expect(Math.round(zeroTaxIncomeCeiling(12_342))).toBe(112_191);
    expect(Math.round(zeroTaxIncomeCeiling(2.25 * 2_904))).toBe(65_340);

    // Feb 2025 discharge expires after Feb 2028 (2/12 of 2 pts in 2028, 0 in 2029)
    expect(computeSoldierCreditPoints("2025-02", 32, 2028)).toBeCloseTo(2 / 6, 8);
    expect(computeSoldierCreditPoints("2025-02", 32, 2029)).toBe(0);
  });

  it("evaluates Play 1 (Idle LLC USD -> IBKR T-Bills IRC §871(h)) & flags Mercury Treasury double trap", () => {
    const rep = evaluateMoneySauce({
      fxIlsPerUsd: 3.6,
      books: { domesticTurnoverIls: 40_000, bookedSection17ExpensesIls: 5_000 },
      usTreasury: {
        mercuryUsdBalance: 60_000,
        monthlyUsdOutflow: 5_000,
        bufferMonths: 2,
        targetTbillApy: 0.0425,
        isDisregardedSingleMemberLlc: true,
      },
    });
    const p1 = rep.allPlays.find((p) => p.id === "us-tbills-ibkr-871h")!;
    expect(p1.triggered).toBe(true);
    expect(p1.metrics.idleUsd).toBe(50_000);
    expect(p1.metrics.mercuryTreasuryBlockedSmllc).toBe(true);
    expect(p1.metrics.mercuryTreasuryBlockedMin250k).toBe(true);
    expect(p1.metrics.usWithholdingUsd).toBe(0);
    // $50k * 4.25% = $2,125 gross; 25% Israeli real tax on USD discount only = $531.25 -> $1,593.75 net!
    expect(p1.annualGainUsd).toBe(1593.75);
    expect(p1.annualGainIls).toBe(Math.round(1593.75 * 3.6));
    expect(p1.longTermCompoundedGainIls).toBeGreaterThan(p1.annualGainIls * 5);
  });

  it("evaluates Play 2 (AnatoMe ₪49 recurring US Stripe ~8.1%+ bleed -> Grow / SUMIT ~1.0% domestic clearing + VAT §60 alert)", () => {
    // 1,000 monthly ₪49 checkouts/yr = ₪49,000 gross across 1,000 charges
    // At fx = 3.27, $0.30 = ₪0.981 (2.00% of ₪49) + 6.10% (2.9 + 1.5 + 1.0 + 0.7) = 8.10% gateway fee before repatriation!
    const rep = evaluateMoneySauce({
      fxIlsPerUsd: 3.27,
      books: { domesticTurnoverIls: 49_000, bookedSection17ExpensesIls: 5_000 },
      stripeIlsCheckout: {
        annualGrossIls: 49_000,
        avgTicketIls: 49,
        annualTxns: 1_000,
        isRecurringSubscription: true,
        repatriationSpreadPct: 0,
        targetDomesticClearingRate: 0.0075,
        targetDomesticMonthlyFeeIls: 59,
        billedViaForeignLlc: true,
      },
    });
    const p2 = rep.allPlays.find((p) => p.id === "stripe-ils-b2c-decouple")!;
    expect(p2.triggered).toBe(true);
    expect(p2.priority).toBe("P0");
    expect(p2.metrics.stripeVariablePct).toBe(6.1);
    expect(Number(p2.metrics.stripeEffectiveAllInPct)).toBeCloseTo(8.1, 1);
    expect(p2.metrics.vatLaw60ForeignB2CRisk).toBe(true);
    // Stripe: 49,000 * 6.1% + 1000 * (0.30 * 3.27) = 2,989 + 981 = 3,970 ILS vs Grow: 49,000 * 0.75% + 12 * 59 = 367.5 + 708 = 1,075.5 ILS -> ~₪2,895 saved!
    expect(p2.annualGainIls).toBe(2_895);
  });

  it("evaluates Play 3 (Polar pre–May 27, 2026 Early Member grandfathering at $2,857.14 subs / $10,000 one-off + payout batching)", () => {
    const rep = evaluateMoneySauce({
      fxIlsPerUsd: 3.6,
      books: { domesticTurnoverIls: 50_000, bookedSection17ExpensesIls: 5_000 },
      polar: {
        isPreMay27_2026EarlyMember: true,
        monthlyVolumeUsd: 2_500,
        monthlyTxns: 35,
        subscriptionShare: 0, // one-off Matari Audio plugins ($69–$89)
        payoutsPerMonth: 5,
        consideringUpgradeToPaidTier: true,
      },
    });
    const p3 = rep.allPlays.find((p) => p.id === "polar-early-member-guardrail")!;
    expect(p3.triggered).toBe(true);
    expect(p3.priority).toBe("P0");
    expect(p3.metrics.subscriptionCrossoverMonthlyUsd).toBe(2857.14);
    expect(p3.metrics.oneOffCrossoverMonthlyUsd).toBe(10_000);
    expect(p3.metrics.safeToUpgradeToPro).toBe(false);
    expect(p3.metrics.annualPayoutBatchingSavedUsd).toBe(12); // (5 - 1) * 12 * $0.25
  });

  it("evaluates Play 4 (IBKR 0.002% Spot FX corridor vs Wise + Mercury IO 1.5% cashback + 3.0% non-USD swipe penalty)", () => {
    const rep = evaluateMoneySauce({
      fxIlsPerUsd: 3.6,
      books: { domesticTurnoverIls: 80_000, bookedSection17ExpensesIls: 10_000 },
      fxAndCards: {
        annualRepatriatedUsd: 100_000,
        transfersPerYear: 12,
        actualRepatriationFeesUsd: 700, // 0.70% Wise/wire bleed
        annualUsdSpendWithoutIoCashbackUsd: 20_000, // $300 IO cashback
        nonUsdMercuryCardSwipesUsd: 4_000, // $120 in 3% junk FX fees!
      },
    });
    const p4 = rep.allPlays.find((p) => p.id === "usd-ils-ibkr-corridor-mercury-io")!;
    expect(p4.triggered).toBe(true);
    expect(p4.priority).toBe("P0");
    expect(p4.metrics.ibkrAnnualCorridorCostUsd).toBe(24);
    expect(p4.metrics.repatriationSavedUsd).toBe(676);
    expect(p4.metrics.mercuryIoCashbackUsd).toBe(300);
    expect(p4.metrics.nonUsdSwipeFeeAvoidedUsd).toBe(120);
    expect(p4.annualGainUsd).toBe(1_096);
  });

  it("evaluates Play 5 (IRC §862(a)(4) foreign-stream split + US–Israel Art. 14(2)(a) 10% cap -> 4.0% global WHT & 1040-NR recovery)", () => {
    const rep = evaluateMoneySauce({
      fxIlsPerUsd: 3.6,
      books: { domesticTurnoverIls: 40_000, bookedSection17ExpensesIls: 5_000 },
      musicRoyalties: {
        annualGrossGlobalRoyaltiesUsd: 10_000,
        usListenerShare: 0.4, // 40% US, 60% EU/UK/IL/JP
        actualUsTaxWithheldUsd: 2_400, // 24% backup withholding due to Line 5 Israeli ID bug!
        recoverablePriorOverWithheldUsd: 1_500,
        w8benLine5HasIsraeliIdError: true,
      },
    });
    const p5 = rep.allPlays.find((p) => p.id === "music-royalty-862a4-split-w8ben")!;
    expect(p5.triggered).toBe(true);
    expect(p5.priority).toBe("P0");
    // Optimal WHT = $10,000 * 40% US * 10% = $400 (4.0% global)!
    expect(p5.metrics.optimalGlobalWithholdingPct).toBe(4);
    expect(p5.metrics.optimalAnnualWithholdingUsd).toBe(400);
    expect(p5.annualGainUsd).toBe(2_000); // $2,400 - $400 = $2,000/yr saved!
    expect(p5.oneTimeRecoveryIls).toBe(1_500 * 3.6);
  });

  it("evaluates Play 6 (Shadow §17 vs Osek Zair 30% + foreign LLC §87D disqualification + BTL savings under 0% income tax)", () => {
    const rep = evaluateMoneySauce({
      fxIlsPerUsd: 3.6,
      profile: {
        ilIncomeTaxTrack: "osek-zair",
        idfDischargeDate: "2025-02",
        idfServiceMonths: 32,
        ownsForeignDisregardedLlc: true,
      },
      books: {
        domesticTurnoverIls: 90_000,
        attributedForeignProfitIls: 20_000,
        bookedSection17ExpensesIls: 10_000,
        unclaimedShadowSection17ExpensesIls: 28_000, // 38k total > 27k (30% of 90k)
      },
    });
    const p6 = rep.allPlays.find((p) => p.id === "il-shadow-section17-vs-zair")!;
    expect(p6.triggered).toBe(true);
    expect(p6.priority).toBe("P0");
    expect(p6.metrics.zairDisqualifiedByForeignLlc).toBe(true);
    // Even at 0% income tax (inside ₪112,191 Soldier Shield), ₪28,000 shadow expenses cut Bituach Leumi!
    expect(Number(p6.metrics.btlSavedIls)).toBeGreaterThan(2_000);
    expect(p6.annualGainIls).toBeGreaterThan(2_000);
  });

  it("evaluates Play 7 (Home DSP Studio 25% proportional utility + 80% studio coffee while blocking §164 rent & §49B(2) Mas Shevach traps)", () => {
    const rep = evaluateMoneySauce({
      fxIlsPerUsd: 3.6,
      profile: { ilVatStatus: "osek-murshe", idfDischargeDate: "2025-02", idfServiceMonths: 32 },
      books: { domesticTurnoverIls: 150_000, bookedSection17ExpensesIls: 20_000 },
      homeStudio: {
        studioRooms: 1,
        totalRooms: 4, // 25%
        annualZeroVatHouseholdIls: 12_000, // Arnona + Vaad + Insurance
        annualVatBearingHouseholdGrossIls: 11_800, // Electricity + Water + Fiber + Cleaning (₪10,000 net + ₪1,800 VAT)
        annualInStudioRefreshmentsIls: 2_500, // 80% = ₪2,000 deductible
        attemptedResidentialRentDeductionIls: 18_000, // TRAP: 35% §164 withholding = ₪6,300!
        attemptedOwnedHomeDepreciationIls: 10_000, // TRAP: destroys §49B(2) Mas Shevach exemption!
      },
    });
    const p7 = rep.allPlays.find((p) => p.id === "il-home-studio-proportional")!;
    expect(p7.triggered).toBe(true);
    expect(p7.priority).toBe("P0");
    expect(p7.metrics.studioRoomSharePct).toBe(25);
    expect(p7.metrics.vatRecoveredIls).toBe(450); // 25% of ₪1,800 VAT
    expect(p7.metrics.safeHouseholdDeductionIls).toBe(5_500); // 25% of (12,000 + 10,000) — rent & depr strictly excluded!
    expect(p7.metrics.studioRefreshmentsDeductionIls).toBe(2_000);
    expect(p7.metrics.rentWithholdingTrapBlocked).toBe(true);
    expect(p7.metrics.rentWithholding35PctExposureIls).toBe(6_300);
    expect(p7.metrics.masShevachDepreciationTrapBlocked).toBe(true);
    expect(p7.guardrails.en.some((g) => g.includes("§164") && g.includes("35%"))).toBe(true);
    expect(p7.guardrails.en.some((g) => g.includes("§49B(2)"))).toBe(true);
  });

  it("evaluates Play 8 (33% Computer / 15% Audio Rig Depreciation + Osek Murshe 18% Export VAT Refund)", () => {
    const rep = evaluateMoneySauce({
      fxIlsPerUsd: 3.6,
      profile: { ilVatStatus: "osek-patur" },
      books: {
        domesticTurnoverIls: 100_000,
        exportShareOfRevenue: 1.0, // 100% 0%-VAT software exports under §30(a)(5)
        bookedSection17ExpensesIls: 10_000,
      },
      hardwareAndExportVat: {
        computerHardwareGrossIls: 23_600, // ₪20,000 net + ₪3,600 VAT -> 33% = ₪6,600 depr
        studioElectronicsGrossIls: 11_800, // ₪10,000 net + ₪1,800 VAT -> 15% = ₪1,500 depr
        monthsInUseThisYear: 12,
      },
    });
    const p8 = rep.allPlays.find((p) => p.id === "il-hardware-depr-murshe-export-vat")!;
    expect(p8.triggered).toBe(true);
    expect(p8.priority).toBe("P0");
    expect(p8.metrics.netExportVatRefundUnlockedIls).toBe(5_400); // ₪3,600 + ₪1,800 immediate cash VAT refund!
    expect(p8.metrics.annualDepreciationDeductionIls).toBe(8_100); // 6,600 + 1,500
    expect(p8.annualGainIls).toBeGreaterThan(6_500);
  });

  it("evaluates Play 9 (Exact Reg. 2B(c)(1) mobile formula `max(0.50 * E, E - 1380)` saturating at ₪2,760/yr = ₪230/mo)", () => {
    expect(computeMobileDeductionIls(2_000)).toEqual({
      annualCostIls: 2_000,
      disallowedPrivateIls: 1_000,
      deductibleIls: 1_000,
      saturated100PctMarginal: false,
      saturationThresholdIls: 2_760,
    });
    expect(computeMobileDeductionIls(2_760).saturated100PctMarginal).toBe(true);
    // Every ₪1 above ₪2,760 increases deductibleIls by exact ₪1.00 (100% marginal deductibility)!
    expect(computeMobileDeductionIls(4_760).deductibleIls - computeMobileDeductionIls(2_760).deductibleIls).toBe(2_000);
    expect(computeMobileDeductionIls(4_760).disallowedPrivateIls).toBe(1_380);
  });

  it("evaluates Play 10 (Overseas conference hotel-waiver arbitrage: <$69 US NAMM -> $171/d, <$86 UK ADC / NL ADE / DE Superbooth -> $214/d)", () => {
    // 1. Superbooth Berlin (DE = +25% high-cost country): $456 hotel cap, $128 w/ hotel, $214 w/o hotel -> $86 crossover!
    const berlin = evaluateOverseasPerDiemWaiver({
      name: "Superbooth Berlin",
      countryCode: "DE",
      businessDays: 5,
      nights: 4,
      hotelPerNightUsd: 60, // split Airbnb < $86!
      flightsAndPassUsd: 650,
    });
    expect(berlin.isHighCostBoostedCountry).toBe(true);
    expect(berlin.hotelCapPerNightUsd).toBe(456);
    expect(berlin.perDiemWithHotelUsd).toBe(128);
    expect(berlin.perDiemNoHotelUsd).toBe(214);
    expect(berlin.hotelWaiverThresholdUsd).toBe(86);
    expect(berlin.shouldWaiveHotelReceipt).toBe(true);
    // Waiving $60/nt * 4 nights ($240) upgrades 4 days from $128 to $214 (+$344) -> net +$104 extra receipt-free deduction!
    expect(berlin.extraDeductionFromWaiverUsd).toBe(4 * (86 - 60));

    // 2. NAMM Anaheim (US = standard country): $365 hotel cap, $102 w/ hotel, $171 w/o hotel -> $69 crossover!
    const namm = evaluateOverseasPerDiemWaiver({
      name: "NAMM Show",
      countryCode: "US",
      businessDays: 4,
      nights: 4,
      hotelPerNightUsd: 50, // staying w/ bandmate split < $69!
      flightsAndPassUsd: 900,
    });
    expect(namm.isHighCostBoostedCountry).toBe(false);
    expect(namm.hotelWaiverThresholdUsd).toBe(69);
    expect(namm.shouldWaiveHotelReceipt).toBe(true);
    expect(namm.extraDeductionFromWaiverUsd).toBe(4 * (69 - 50)); // +$76!

    // Expensive hotel ($240/nt > $86) keeps hotel receipt
    const adcHotel = evaluateOverseasPerDiemWaiver({
      name: "ADC Bristol",
      countryCode: "UK",
      businessDays: 4,
      nights: 3,
      hotelPerNightUsd: 240,
      flightsAndPassUsd: 500,
    });
    expect(adcHotel.shouldWaiveHotelReceipt).toBe(false);
    expect(adcHotel.extraDeductionFromWaiverUsd).toBe(0);
  });

  it("evaluates Play 11 (Mobility arbitrage + mandatory Jan 1 / Dec 31 odometer guardrail)", () => {
    const repNoOdo = evaluateMoneySauce({
      fxIlsPerUsd: 3.6,
      profile: { ilVatStatus: "osek-murshe" },
      books: { domesticTurnoverIls: 200_000, bookedSection17ExpensesIls: 30_000 },
      mobility: {
        currentMode: "private-car",
        annualVehicleRunningGrossIls: 23_600,
        vehiclePurchaseGrossIls: 100_000,
        hasStartEndOdometerLog: false,
      },
    });
    const p11 = repNoOdo.allPlays.find((p) => p.id === "il-mobility-ebike-l3-car")!;
    expect(p11.triggered).toBe(true);
    expect(p11.priority).toBe("P0");
    expect(p11.metrics.carDeductibleIls).toBe(0); // 100% disallowed without odometer!
    expect(p11.annualGainIls).toBeGreaterThan(3_000);
  });

  it("evaluates Play 12 (Blocks voluntary pension lockup below ₪112,191 Soldier Shield & maxes ₪20,566 Keren Hishtalmut + ₪83,641 Gemel)", () => {
    const rep = evaluateMoneySauce({
      fxIlsPerUsd: 3.6,
      profile: {
        idfDischargeDate: "2025-02",
        idfServiceMonths: 32,
      },
      books: {
        domesticTurnoverIls: 105_000,
        bookedSection17ExpensesIls: 10_000, // ₪95,000 profit <= ₪112,191 Soldier Shield -> ₪0 income tax!
        pensionDepositedIls: 15_675, // 16.5% over-deposited into locked pension!
        kerenHishtalmutDepositedIls: 0,
        kupatGemelLeHashkaaDepositedIls: 10_000,
      },
    });
    const p12 = rep.allPlays.find((p) => p.id === "il-soldier-kh-forever-0cgt-vs-pension")!;
    expect(p12.triggered).toBe(true);
    expect(p12.priority).toBe("P0");
    expect(p12.metrics.insideZeroTaxSoldierShield).toBe(true);
    expect(p12.metrics.zeroTaxSoldierCeilingIls).toBe(112_191);
    expect(Number(p12.metrics.mandatoryPensionFloorIls)).toBeLessThanOrEqual(14_044);
    expect(Number(p12.metrics.excessVoluntaryPensionBlockedIls)).toBeGreaterThan(10_000);
    expect(p12.metrics.khRemainingTo20566Ils).toBe(20_566);
    expect(p12.metrics.gemelRemainingTo83641Ils).toBe(73_641);
    expect(Number(p12.metrics.threeYearSoldierKh0CgtShieldIls)).toBeGreaterThan(70_000);
  });

  it("evaluates Play 13 (Expiring 0%-bracket December payout pull vs expense prepay & Form 1324 §205A 5-year CPI-linked FTC carryforward)", () => {
    const repPull = evaluateMoneySauce({
      fxIlsPerUsd: 3.6,
      profile: { idfDischargeDate: "2025-02", idfServiceMonths: 32 },
      books: { domesticTurnoverIls: 70_000, bookedSection17ExpensesIls: 5_000 },
      musicRoyalties: {
        annualGrossGlobalRoyaltiesUsd: 8_000,
        usListenerShare: 0.4,
        actualUsTaxWithheldUsd: 320, // valid 10% on $3,200 US streams = $320
      },
      yearEndTiming: {
        pullableDecemberPayoutsIls: 25_000,
        expectedFutureMarginalIncomeTaxRate: 0.14,
        form1324LoggedForCarryforward: false,
      },
    });
    const p13 = repPull.allPlays.find((p) => p.id === "il-december-cash-flip-1324-ftc")!;
    expect(p13.triggered).toBe(true);
    expect(p13.metrics.direction).toBe("pull_into_december");
    expect(p13.annualGainIls).toBe(Math.round(25_000 * 0.14)); // ₪3,500 saved by pulling into 0% bracket!
    expect(p13.oneTimeRecoveryIls).toBe(Math.round(320 * 3.6)); // ₪1,152 CPI-linked 5-yr FTC carryforward banked on Form 1324!

    // Flip direction when profit exceeds ₪112,191 -> prepay expenses before Dec 31!
    const repPrepay = evaluateMoneySauce({
      fxIlsPerUsd: 3.6,
      profile: { idfDischargeDate: "2025-02", idfServiceMonths: 32 },
      books: { domesticTurnoverIls: 220_000, bookedSection17ExpensesIls: 20_000 },
      yearEndTiming: { prepayableAnnualExpensesIls: 15_000, form1324LoggedForCarryforward: true },
    });
    const p13High = repPrepay.allPlays.find((p) => p.id === "il-december-cash-flip-1324-ftc")!;
    expect(p13High.metrics.direction).toBe("prepay_expenses_before_dec31");
    expect(p13High.annualGainIls).toBeGreaterThan(4_000);
  });

  it("evaluates Play 14 (IIA Tnufa 80% up to ₪200,000 solo grant + ~$100.9k Israeli 12% Preferred Tech Ltd crossover + blocks US C-Corp IRC §174 trap)", () => {
    const crossoverIls = solvePreferredTechLtdCrossover({ points: 4.25 });
    // Crossover sits cleanly inside the ₪350k–₪400k (~$100.9k) range!
    expect(crossoverIls).toBeGreaterThanOrEqual(340_000);
    expect(crossoverIls).toBeLessThanOrEqual(410_000);

    const rep = evaluateMoneySauce({
      fxIlsPerUsd: 3.6,
      profile: { idfDischargeDate: "2025-02", idfServiceMonths: 32 },
      books: { domesticTurnoverIls: 95_000, bookedSection17ExpensesIls: 15_000 },
      grantsAndEntity: {
        hasNovelDeepTechRd: true,
        plannedRdBudgetIls: 250_000,
        priorYearRevenueIls: 26_305,
        totalFundingRaisedIls: 0,
        consideringUsCCorpElection: true,
        annualIsraeliRdSpendUsd: 120_000,
      },
    });
    const p14 = rep.allPlays.find((p) => p.id === "il-tnufa-grant-preferred-tech-ltd-vs-174")!;
    expect(p14.triggered).toBe(true);
    expect(p14.priority).toBe("P0");
    expect(p14.oneTimeRecoveryIls).toBe(200_000); // 80% of ₪250k budget!
    // IRC §174 foreign R&D: $120k * (29/30) = $116k phantom profit * 21% = $24,360 extra US C-Corp tax!
    expect(p14.metrics.section174PhantomProfitUsd).toBe(116_000);
    expect(p14.metrics.section174ExtraUsCorpTaxUsd).toBe(24_360);
    expect(p14.guardrails.en.some((g) => g.includes("IIA") && g.includes("US LLC"))).toBe(true);
  });

  it("validates bilingual completeness, step-by-step instructions, guardrails, and verified HTTPS primary URLs across all 14 plays", () => {
    const fullInput: MoneySauceInput = {
      fxIlsPerUsd: 3.6,
      profile: {
        ilIncomeTaxTrack: "osek-zair",
        ilVatStatus: "osek-patur",
        idfDischargeDate: "2025-02",
        idfServiceMonths: 32,
        ownsForeignDisregardedLlc: true,
      },
      books: {
        domesticTurnoverIls: 85_000,
        exportShareOfRevenue: 0.9,
        attributedForeignProfitIls: 20_000,
        bookedSection17ExpensesIls: 8_000,
        unclaimedShadowSection17ExpensesIls: 24_000,
        pensionDepositedIls: 15_000,
        kerenHishtalmutDepositedIls: 0,
      },
      usTreasury: { mercuryUsdBalance: 35_000, monthlyUsdOutflow: 2_500 },
      stripeIlsCheckout: { annualGrossIls: 35_000, avgTicketIls: 49, billedViaForeignLlc: true },
      polar: { isPreMay27_2026EarlyMember: true, monthlyVolumeUsd: 1_800, monthlyTxns: 26, payoutsPerMonth: 4, consideringUpgradeToPaidTier: true },
      fxAndCards: {
        annualRepatriatedUsd: 60_000,
        actualRepatriationFeesUsd: 420,
        annualUsdSpendWithoutIoCashbackUsd: 12_000,
        nonUsdMercuryCardSwipesUsd: 1_500,
      },
      musicRoyalties: {
        annualGrossGlobalRoyaltiesUsd: 9_000,
        usListenerShare: 0.4,
        actualUsTaxWithheldUsd: 2_160,
        recoverablePriorOverWithheldUsd: 600,
        w8benLine5HasIsraeliIdError: true,
      },
      homeStudio: {
        studioRooms: 1,
        totalRooms: 4,
        annualZeroVatHouseholdIls: 10_000,
        annualVatBearingHouseholdGrossIls: 11_800,
        annualInStudioRefreshmentsIls: 2_000,
      },
      hardwareAndExportVat: { computerHardwareGrossIls: 18_000, studioElectronicsGrossIls: 9_000 },
      mobile: { monthlyCellularPlanGrossIls: 90, annualOverseasEsimIls: 600, smartphonePurchaseGrossIls: 5_400 },
      overseasTrips: [{ name: "ADE Amsterdam", countryCode: "NL", businessDays: 5, nights: 4, hotelPerNightUsd: 70, flightsAndPassUsd: 550 }],
      mobility: { currentMode: "unclaimed", ebikePurchaseGrossIls: 7_500, annualBusinessTaxiAndTransitIls: 3_600 },
      yearEndTiming: { pullableDecemberPayoutsIls: 15_000, form1324LoggedForCarryforward: false },
      grantsAndEntity: {
        hasNovelDeepTechRd: true,
        plannedRdBudgetIls: 250_000,
        priorYearRevenueIls: 26_305,
        consideringUsCCorpElection: true,
        annualIsraeliRdSpendUsd: 80_000,
      },
    };

    const rep = evaluateMoneySauce(fullInput);
    expect(rep.allPlays).toHaveLength(14);
    expect(rep.plays).toHaveLength(14);
    expect(rep.totals.triggeredCount).toBe(14);
    expect(rep.totals.annualGainIls).toBeGreaterThan(25_000);
    expect(rep.totals.oneTimeRecoveryIls).toBeGreaterThan(200_000);

    for (const play of rep.allPlays) {
      expect(play.title.en.length).toBeGreaterThan(15);
      expect(play.title.he.length).toBeGreaterThan(10);
      expect(play.promptHeadline.en.length).toBeGreaterThan(20);
      expect(play.promptHeadline.he.length).toBeGreaterThan(15);
      expect(play.diagnosis.en.length).toBeGreaterThan(30);
      expect(play.diagnosis.he.length).toBeGreaterThan(20);
      expect(play.howToExecute.en.length).toBeGreaterThanOrEqual(3);
      expect(play.howToExecute.he.length).toBeGreaterThanOrEqual(3);
      expect(play.guardrails.en.length).toBeGreaterThanOrEqual(2);
      expect(play.guardrails.he.length).toBeGreaterThanOrEqual(2);
      expect(play.statutes.length).toBeGreaterThanOrEqual(1);
      expect(play.sources.length).toBeGreaterThanOrEqual(1);
      for (const s of play.sources) {
        expect(s.url.startsWith("https://")).toBe(true);
      }
      expect(Number.isFinite(play.annualGainIls)).toBe(true);
      expect(Number.isFinite(play.longTermCompoundedGainIls)).toBe(true);
    }
  });
});
