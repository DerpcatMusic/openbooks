// Exhaustive statutory unit tests for all 6 Israeli tax, VAT, Bituach Leumi, cross-border, Form 150, PCN874, and Form 856 compliance upgrades.
import { describe, expect, it } from "vite-plus/test";
import type { Trip } from "@openbooks/core";
import type { Txn } from "@openbooks/schema";
import {
  allocationThreshold,
  blAdvanceDriftCheck,
  blBaseAnalytical,
  blBaseOf,
  buildForm150,
  checkContractorWithholding,
  checkForeignEntityIsraeliB2CVatRisk,
  checkOsekPaturCeiling,
  computeForeignLlcBituachLeumi,
  foreignTaxCreditByBasket,
  form1301,
  form1301Auto,
  form1301FromBooks,
  formatPcn874Alloc,
  formatPcn874Ref,
  il,
  ilCrossBorder,
  ilDeadlines,
  ilPlan,
  isZairLockout,
  MOVES,
  parsePcn874,
  pcn874,
  pcn874Record,
  recharacterizeForeignExpenses,
  runMove,
  soldierPoints,
  toForm150Json,
  validAllocationNumber,
  validateAllocationNumbers,
  vatReport,
  zairExclusion,
  type IlRates,
  type VatLine,
} from "./index.ts";

const T25 = il.table(2025) as IlRates;
const T26 = il.table(2026) as IlRates;

const mkTxn = (id: string, date: string, amount: number, category: string, desc = id, tags?: string[]): Txn =>
  ({
    id,
    date,
    amount,
    category,
    desc,
    source: "bank",
    ...(tags ? { tags } : {}),
  }) as unknown as Txn;

// ============================================================================
// 1. OSEK ZAIR STRICT STATUTORY DISQUALIFICATION (ITO §§87B–87E)
// ============================================================================
describe("Spec 1: Osek Zair strict statutory disqualification (ITO §§87B–87E)", () => {
  const homeZair = [
    {
      entity: "il-sole",
      country: "il",
      type: "osek-zair",
      treatment: "sole-proprietor" as const,
      year: 2026,
      currency: "ILS",
      revenue: 100_000,
      expenses: 10_000,
      foreignTaxPaid: 0,
      lines: [],
    },
  ];

  it("blocks controlling shareholder (≥10% under ITO §32(9)) in an UNRESOLVED foreign LLC, company, or domestic Ltd", () => {
    const unresolvedLlc = {
      entity: "dolmen-llc",
      country: "us",
      type: "llc-disregarded",
      treatment: "transparent" as const,
      ilTreatment: "unresolved" as const,
      ownershipPct: 100,
    };
    const exUnresolved = zairExclusion(homeZair, [unresolvedLlc]);
    expect(exUnresolved.map((x) => x.key)).toEqual(["zairCompany"]);

    // Exact 10% threshold triggers §32(9) controlling shareholder exclusion
    expect(zairExclusion(homeZair, [{ ...unresolvedLlc, ownershipPct: 10 }]).map((x) => x.key)).toEqual(["zairCompany"]);
    // Passive <10% minority share in an opaque/unresolved corporation does NOT trigger §32(9)
    expect(zairExclusion(homeZair, [{ ...unresolvedLlc, ownershipPct: 9.9 }])).toEqual([]);

    // Domestic Ltd at ≥10% blocks Osek Zair
    expect(zairExclusion([{ entity: "il-ltd", type: "ltd", treatment: "company", ownershipPct: 15 }], []).map((x) => x.key)).toEqual(["zairCompany"]);
  });

  it("blocks Osek Zair when business income is attributed from a transparent entity or partnership (even <10% share)", () => {
    const transparentPartnership = {
      entity: "us-lp",
      type: "llc-partnership",
      treatment: "partnership" as const,
      ilTreatment: "transparent" as const,
      ownershipPct: 5,
    };
    expect(zairExclusion(homeZair, [transparentPartnership]).map((x) => x.key)).toEqual(["zair"]);
  });

  it("enforces turnover ceiling (₪120,000 in 2025; ₪122,833 in 2026)", () => {
    expect(zairExclusion(homeZair, [], { turnover: 120_000, zairCeiling: T25.zairCeiling })).toEqual([]);
    expect(zairExclusion(homeZair, [], { turnover: 120_001, zairCeiling: T25.zairCeiling }).map((x) => x.key)).toEqual(["zairCeiling"]);

    expect(zairExclusion(homeZair, [], { turnover: 122_833, zairCeiling: T26.zairCeiling })).toEqual([]);
    expect(zairExclusion(homeZair, [], { turnover: 122_834, zairCeiling: T26.zairCeiling }).map((x) => x.key)).toEqual(["zairCeiling"]);

    // form1301 automatically revokes zair box and falls back to actual expenses when turnover > zairCeiling
    const over = form1301({
      y: 2026,
      type: "osek-zair",
      T: T26,
      txns: [mkTxn("r1", "2026-03-01", 130_000, "business:sales"), mkTxn("e1", "2026-04-01", -20_000, "expense:software")],
    });
    expect(over.fields.zair).toBe("");
    expect(over.fields["150"]).toBe("110000"); // actual expenses (130k - 20k), NOT 70% of 130k (91k)
  });

  it("enforces employee, disqualified-books, and >25% relative/former-employer disqualifications", () => {
    expect(zairExclusion(homeZair, [], { hasEmployees: true }).map((x) => x.key)).toEqual(["zairEmployees"]);
    expect(zairExclusion(homeZair, [], { disqualifiedBooks: true }).map((x) => x.key)).toEqual(["zairBooks"]);
    expect(zairExclusion(homeZair, [], { relatedRevenuePct: 25 })).toEqual([]); // exact 25% is still eligible
    expect(zairExclusion(homeZair, [], { relatedRevenuePct: 25.01 }).map((x) => x.key)).toEqual(["zairRelatedRevenue"]);
    expect(zairExclusion(homeZair, [], { relatedOrFormerEmployerOver25Pct: true }).map((x) => x.key)).toEqual(["zairRelatedRevenue"]);

    // form1301 honors facts/profile flags directly
    const withWorker = form1301({
      y: 2026,
      type: "osek-zair",
      T: T26,
      txns: [mkTxn("r1", "2026-03-01", 90_000, "business:sales"), mkTxn("e1", "2026-03-10", -10_000, "expense:software")],
      facts: { employsWorkers: true },
    });
    expect(withWorker.fields.zair).toBe("");
    expect(withWorker.fields["150"]).toBe("80000");
  });

  it("tracks the exact 3-year Osek Zair re-entry lockout (ITO §87E: exitYear, exitYear+1, exitYear+2 locked; exitYear+3 eligible)", () => {
    expect(isZairLockout(2024, 2025)).toBe(false);
    expect(isZairLockout(2025, 2025)).toBe(true); // year 1 (exit year)
    expect(isZairLockout(2026, 2025)).toBe(true); // year 2 (subsequent year 1)
    expect(isZairLockout(2027, 2025)).toBe(true); // year 3 (subsequent year 2)
    expect(isZairLockout(2028, 2025)).toBe(false); // eligible to re-enter in 2028!

    expect(zairExclusion(homeZair, [], { year: 2027, zairExitYear: 2025 }).map((x) => x.key)).toEqual(["zairLockout"]);
    expect(zairExclusion(homeZair, [], { year: 2028, zairExitYear: 2025 })).toEqual([]);

    const locked1301 = form1301Auto({
      y: 2026,
      type: "osek-zair",
      T: T26,
      txns: [mkTxn("r1", "2026-02-01", 80_000, "business:sales"), mkTxn("e1", "2026-02-15", -5_000, "expense:software")],
      profile: { zairExitYear: 2025 },
    });
    expect(locked1301.zair).toBe("");
    expect(locked1301["150"]).toBe("75000");
  });
});

// ============================================================================
// 2. ISRAELI EXPENSE DISALLOWANCE RE-CHARACTERIZATION ON FOREIGN LLC EXPENSES
// ============================================================================
describe("Spec 2: Foreign LLC expense re-characterization under Israeli ITO §§17 & 32", () => {
  const fxFixed = (c: string) => (c === "USD" ? 3.6 : null);

  it("applies 45% private car cap, ₪0 unverified car disallowance, mobile phone floor, 0%/80%/100% meals, and gift cap", () => {
    const txns: Txn[] = [
      mkTxn("car", "2026-02-10", -1000, "expense:vehicle", "Gas & maintenance"), // $1,000 * 3.6 = ₪3,600 -> 45% = ₪1,620 ded, ₪1,980 disallowed
      mkTxn("mob", "2026-03-10", -1000, "expense:phone", "Verizon wireless"), // $1,000 * 3.6 = ₪3,600 -> nonDed = min(50% = 1800, 1380) = ₪1,380 disallowed, ₪2,220 ded
      mkTxn("meal-us", "2026-04-10", -500, "expense:meals", "Lunch", ["us.meals"]), // $500 * 3.6 = ₪1,800 -> 0% in IL = ₪1,800 disallowed
      mkTxn("ref", "2026-05-10", -250, "expense:refreshments", "Office coffee"), // $250 * 3.6 = ₪900 -> 80% = ₪720 ded, ₪180 disallowed
      mkTxn("fguest", "2026-06-10", -300, "expense:hosting-foreign", "Dinner with US label exec"), // $300 * 3.6 = ₪1,080 -> 100% ded
      mkTxn("soft", "2026-07-10", -1000, "expense:software", "AWS Cloud"), // $1,000 * 3.6 = ₪3,600 -> 100% ded
    ];

    const r = recharacterizeForeignExpenses(txns, il.deductions!, fxFixed, { currency: "USD", year: 2026 });
    expect(r.rawExpensesIls).toBe(14_580);
    expect(r.deductibleExpensesIls).toBe(1620 + 2220 + 0 + 720 + 1080 + 3600); // 9,240
    expect(r.disallowedExpensesIls).toBe(1980 + 1380 + 1800 + 180); // 5,340
    expect(r.missingFx).toEqual([]);

    // Unverified vehicle log -> ₪0 deductible on car (all ₪3,600 car cost disallowed!)
    const unverified = recharacterizeForeignExpenses(txns, il.deductions!, fxFixed, {
      currency: "USD",
      year: 2026,
      unverifiedCar: true,
    });
    expect(unverified.deductibleExpensesIls).toBe(9240 - 1620); // 7,620
    expect(unverified.disallowedExpensesIls).toBe(5340 + 1620); // 6,960
  });

  it("enforces Israeli foreign-travel USD lodging ($365/night) and per-diem ($102/day) limits on Trip and standalone rows", () => {
    const trip: Trip = {
      id: "namm-2026",
      name: "NAMM Show",
      start: "2026-01-20",
      end: "2026-01-23",
      country: "US",
      nights: 3,
      businessDays: 4,
      purpose: "Trade show",
      txns: ["hotel", "perdiem"],
      roles: { hotel: "lodging", perdiem: "meals" },
    };
    const tripTxns: Txn[] = [
      mkTxn("hotel", "2026-01-23", -1500, "expense:travel", "Anaheim Marriott 3 nights ($500/nt)"), // cap: 3 * $365 = $1,095 -> $405 disallowed
      mkTxn("perdiem", "2026-01-23", -600, "expense:travel", "Meals 4 days"), // cap: 3 nights w/ lodging * $102 + 1 day w/o * $171 = $477 -> $123 disallowed
    ];
    const rTrip = recharacterizeForeignExpenses(tripTxns, il.deductions!, fxFixed, {
      currency: "USD",
      year: 2026,
      trips: [trip],
    });
    expect(rTrip.rawExpensesIls).toBe(2100 * 3.6); // 7,560
    expect(rTrip.deductibleExpensesIls).toBeCloseTo((1095 + 477) * 3.6, 2); // 5,659.20
    expect(rTrip.disallowedExpensesIls).toBeCloseTo((405 + 123) * 3.6, 2); // 1,900.80

    // Standalone lodging row without Trip doc also enforces $365/night cap
    const standalone = recharacterizeForeignExpenses(
      [mkTxn("h2", "2026-04-01", -1000, "expense:travel-lodging", "2 nights NY hotel")],
      il.deductions!,
      fxFixed,
      { currency: "USD", year: 2026, travelDaysByTxn: { h2: { nights: 2 } } },
    );
    expect(standalone.deductibleExpensesIls).toBe(2 * 365 * 3.6); // 2,628
    expect(standalone.disallowedExpensesIls).toBe((1000 - 730) * 3.6); // 972
  });

  it("adds disallowed foreign LLC expenses back to attributedIncome in ilCrossBorder", () => {
    const me = { residence: "il", facts: {} };
    const home = [
      {
        entity: "il-murshe",
        country: "il",
        type: "osek-murshe",
        treatment: "sole-proprietor" as const,
        year: 2026,
        currency: "ILS",
        revenue: 150_000,
        expenses: 20_000,
        foreignTaxPaid: 0,
        lines: [],
      },
    ];
    const llcTxns: Txn[] = [
      mkTxn("car", "2026-06-01", -2000, "expense:vehicle", "Car lease"), // $2,000 * 3.5 = ₪7,000; 55% disallowed = ₪3,850
      mkTxn("meal", "2026-06-01", -1000, "expense:meals", "Personal/client meals"), // $1,000 * 3.5 = ₪3,500; 100% disallowed = ₪3,500
      mkTxn("soft", "2026-06-01", -7000, "expense:software", "Servers"), // $7,000 * 3.5 = ₪24,500; 100% deductible
    ];
    const fx = (c: string, d: string) => (c === "USD" ? (d < "2026-05-01" ? 3.7 : 3.5) : null);
    const cb = ilCrossBorder(
      T26,
      me,
      2026,
      home,
      [
        {
          entity: "us-llc",
          country: "us",
          type: "llc-disregarded",
          treatment: "transparent",
          ilTreatment: "transparent",
          year: 2026,
          currency: "USD",
          revenue: 30_000,
          expenses: 10_000,
          foreignTaxPaid: 0,
          lines: [
            { date: "2026-03-01", amount: 30_000 },
            { date: "2026-06-01", amount: -10_000 },
          ],
          txns: llcTxns,
        },
      ],
      fx,
    );
    const rawAttributed = 30_000 * 3.7 - 10_000 * 3.5; // 111,000 - 35,000 = 76,000
    expect(cb.disallowedForeignExpensesIls).toBe(3850 + 3500); // 7,350
    expect(cb.attributedIncome).toBe(rawAttributed + 7350); // 83,350
  });
});

// ============================================================================
// 3. PER-BASKET FTC (ITO §§199–210), 5-YEAR CARRYFORWARD & FORM 150 (CIRCULAR 04/2026)
// ============================================================================
describe("Spec 3: Per-basket Foreign Tax Credit (ITO §§199–210) & Form 150 generator (ITA Circular 04/2026)", () => {
  it("enforces ITO §4A physical-performance source rule (services performed in Israel = ₪0 FTC)", () => {
    const res = foreignTaxCreditByBasket({
      currentYear: 2026,
      netOrdinaryTax: 30_000,
      ordinaryIncome: 200_000,
      baskets: [
        {
          basket: "business",
          foreignIncome: 80_000,
          foreignTaxPaid: 8_000,
          country: "US",
          performedInIsrael: true, // software / Pilates performed physically from Israel
        },
      ],
    });
    expect(res.totalCredit).toBe(0);
    expect(res.totalNewExcessCarryforward).toBe(0);
    expect(res.baskets[0]?.disallowedIsraeliSourceTax).toBe(8_000);
  });

  it("caps US copyright royalty FTC at 10% under US–Israel Treaty Art. 14 and isolates baskets without cross-crediting", () => {
    // Total ordinary income = ₪200,000; net Israeli ordinary tax = ₪30,000 (effective rate 15%).
    // Basket 1 ("business" performed abroad): ₪50,000 income, ₪12,500 foreign tax (25% > 15% IL ceiling of ₪7,500) -> ₪7,500 credit, ₪5,000 carryforward.
    // Basket 2 ("royalty" US streams): ₪40,000 gross/net income, ₪12,000 withheld (30% without W-8BEN):
    //   - Treaty Art. 14 caps creditable tax at 10% = ₪4,000 (₪8,000 excess withholding disallowed, NOT carried forward!)
    //   - Israeli ceiling on royalty basket = 15% * 40,000 = ₪6,000
    //   - Crucially, the ₪5,000 excess tax from "business" CANNOT spill into the unused ₪2,000 headroom of "royalty"!
    const res = foreignTaxCreditByBasket({
      currentYear: 2026,
      netOrdinaryTax: 30_000,
      ordinaryIncome: 200_000,
      baskets: [
        { basket: "business", foreignIncome: 50_000, foreignTaxPaid: 12_500, country: "US" },
        { basket: "royalty", foreignIncome: 40_000, grossForeignIncome: 40_000, foreignTaxPaid: 12_000, country: "US" },
        { basket: "dividend", foreignIncome: 20_000, foreignTaxPaid: 5_000, country: "US" }, // 25% of 20k = 5,000 passive ceiling
      ],
    });

    const biz = res.baskets.find((b) => b.basket === "business")!;
    const roy = res.baskets.find((b) => b.basket === "royalty")!;
    const div = res.baskets.find((b) => b.basket === "dividend")!;

    expect(biz.israeliTaxCeiling).toBe(7_500);
    expect(biz.totalCredit).toBe(7_500);
    expect(biz.newExcessCarryforward).toBe(5_000);

    expect(roy.creditableForeignTax).toBe(4_000);
    expect(roy.disallowedExcessWithholding).toBe(8_000);
    expect(roy.israeliTaxCeiling).toBe(6_000);
    expect(roy.totalCredit).toBe(4_000);
    expect(roy.newExcessCarryforward).toBe(0);

    expect(div.israeliTaxCeiling).toBe(5_000);
    expect(div.totalCredit).toBe(5_000);
    expect(res.totalOrdinaryCredit).toBe(11_500);
    expect(res.totalPassiveSpecialCredit).toBe(5_000);
    expect(res.totalCredit).toBe(16_500);
  });

  it("tracks 5-year FIFO FTC carryforward per basket and expires credits older than 5 tax years (ITO §204A)", () => {
    const res = foreignTaxCreditByBasket({
      currentYear: 2026,
      netOrdinaryTax: 40_000,
      ordinaryIncome: 200_000, // 20% effective IL tax
      baskets: [
        // Current year business foreign income ₪50,000 -> IL ceiling ₪10,000; current foreign tax paid = ₪6,000 -> ₪4,000 headroom!
        { basket: "business", foreignIncome: 50_000, foreignTaxPaid: 6_000, country: "DE" },
      ],
      priorExcessFtc: [
        { year: 2020, basket: "business", amount: 3_000 }, // 6 years ago -> EXPIRED in 2026!
        { year: 2021, basket: "business", amount: 2_500 }, // 5 years ago -> valid, used first (FIFO)!
        { year: 2024, basket: "business", amount: 3_000 }, // 2 years ago -> valid, 1,500 used, 1,500 remains!
        { year: 2023, basket: "royalty", amount: 2_000 }, // wrong basket -> untouched in pool!
      ],
    });

    expect(res.expiredCarryforward).toBe(3_000);
    expect(res.totalCarryforwardUsed).toBe(4_000); // 2,500 from 2021 + 1,500 from 2024
    expect(res.totalCredit).toBe(10_000); // 6,000 current + 4,000 carryforward = full 10,000 ceiling
    expect(res.remainingCarryforwardPool).toEqual([
      { year: 2023, basket: "royalty", amount: 2_000 },
      { year: 2024, basket: "business", amount: 1_500 },
    ]);

    // Also verify form1301 wires baskets + priorExcessFtc cleanly
    const r1301 = form1301({
      y: 2026,
      type: "osek-murshe",
      T: T26,
      txns: [],
      form: { "150": "300000" },
      foreign: {
        income: 50_000,
        taxPaid: 6_000,
        baskets: [{ basket: "business", foreignIncome: 50_000, foreignTaxPaid: 6_000, country: "DE" }],
        priorExcessFtc: [{ year: 2021, basket: "business", amount: 2_500 }],
      },
    });
    expect(r1301.f1324.breakdown?.totalCarryforwardUsed).toBe(2_500);
    expect(r1301.f1324.credit).toBe(r1301.f1324.breakdown!.totalCredit);
  });

  it("builds deterministic Form 150 report covering Circular 5/2004, Management & Control (§1), CFC (§75B), and FPC (§75B1)", () => {
    const fx = (c: string) => (c === "USD" ? 3.6 : null);

    // Case A: Transparent US LLC under Circular 5/2004 with a foreign loss -> ring-fence warning, M&C mitigated
    const f150Transparent = buildForm150(
      {
        entity: "dolmen-llc",
        entityName: "Dolmen Gate Media LLC",
        ein: "98-7654321",
        country: "US",
        type: "llc-disregarded",
        formationDate: "2026-01-15",
        ownershipPct: 100,
        ilTreatment: "transparent",
        currency: "USD",
        revenue: 10_000,
        expenses: 14_000,
        foreignTaxPaid: 0,
      },
      { id: "123456782", name: "Daniel Elmaliah", residence: "il" },
      2026,
      fx,
    );
    expect(f150Transparent.form).toBe("150");
    expect(f150Transparent.israeliTaxClassification.circular5_2004Elected).toBe(true);
    expect(f150Transparent.israeliTaxClassification.lossCarryforwardRingFenced).toBe(true);
    expect(f150Transparent.managementAndControl.risk).toBe("mitigated_by_transparency");
    expect(f150Transparent.cfc75B.isCfc).toBe(false);
    expect(f150Transparent.fpc75B1.isFpc).toBe(false);
    expect(f150Transparent.warnings.some((w) => w.includes("loss ring-fence"))).toBe(true);

    // Case B: Opaque low-tax passive holding company -> HIGH M&C risk + CFC (§75B) triggered!
    const f150Cfc = buildForm150(
      {
        entity: "cy-holdco",
        entityName: "Limassol IP Ltd",
        foreignTaxId: "CY10020030L",
        country: "CY",
        type: "foreign-corp",
        formationDate: "2024-05-01",
        ownershipPct: 80,
        totalIsraeliResidentOwnershipPct: 80,
        ilTreatment: "company",
        currency: "USD",
        revenue: 100_000,
        expenses: 10_000,
        passiveGrossIncome: 85_000, // 85% > 50%
        passiveNetProfit: 80_000,
        foreignTaxPaid: 8_000, // 10% <= 15%
      },
      { id: "123456782", name: "Owner", residence: "il" },
      2026,
      fx,
    );
    expect(f150Cfc.managementAndControl.risk).toBe("high");
    expect(f150Cfc.managementAndControl.deemedIsraeliCorporateResidentRisk).toBe(true);
    expect(f150Cfc.cfc75B.isCfc).toBe(true);
    expect(f150Cfc.cfc75B.deemedDividendNative).toBe((80_000 - 8_000) * 0.8); // $57,600
    expect(f150Cfc.cfc75B.deemedDividendIls).toBe(57_600 * 3.6);

    // Case C: Opaque foreign software/music consulting company with ≥75% IL control -> FPC (§75B1) triggered!
    const f150Fpc = buildForm150(
      {
        entity: "us-ccorp",
        entityName: "Synth Dev Inc",
        ein: "12-3456789",
        country: "US",
        type: "llc-ccorp",
        formationDate: "2025-02-01",
        ownershipPct: 100,
        ilTreatment: "company",
        currency: "USD",
        revenue: 200_000,
        expenses: 50_000,
        foreignTaxPaid: 31_500,
        profession: "software",
        hasAutonomousForeignManagement: true,
        strategicDecisionsIn: "foreign",
        bankControlledFromIsrael: false,
      },
      { id: "123456782", name: "Owner", residence: "il" },
      2026,
      fx,
    );
    expect(f150Fpc.managementAndControl.risk).toBe("low");
    expect(f150Fpc.fpc75B1.isFpc).toBe(true);
    expect(f150Fpc.fpc75B1.attributableProfitNative).toBe(150_000 - 31_500);
    expect(JSON.parse(toForm150Json(f150Fpc)).entity.entityIdOrEin).toBe("12-3456789");
  });
});

// ============================================================================
// 4. BITUACH LEUMI ALGEBRA, US LLC ACTIVE/PASSIVE TOGGLE, 15% DRIFT, SOLDIER & KH
// ============================================================================
describe("Spec 4: Bituach Leumi algebra, US LLC active/passive toggle, 15% drift, soldier & Keren Hishtalmut", () => {
  it("matches exact closed-form circular §47A 52% National Insurance formula across all 3 statutory regions", () => {
    // 2026 constants: min = 41,304 (3,442*12), reduced = 92,436 (7,703*12), max = 622,920 (51,910*12)
    // Region 0: minimum floor when self-employed
    expect(blBaseOf(10_000, T26, true, true)).toBe(41_304);
    expect(blBaseAnalytical(10_000, T26, true, true)).toBe(41_304);

    // Region 1: below reduced ceiling (₪92,436) -> B = I / (1 + 0.52 * 0.0447) — health 3.23% EXCLUDED!
    const b1 = blBaseOf(70_000, T26, true, true);
    const a1 = blBaseAnalytical(70_000, T26, true, true);
    expect(b1).toBeCloseTo(70_000 / (1 + 0.52 * 0.0447), 9);
    expect(Math.abs(b1 - a1)).toBeLessThan(1e-10);

    // Region 2: between ₪92,436 and ₪622,920 -> B = (I + 0.52 * (0.1283 - 0.0447) * 92436) / (1 + 0.52 * 0.1283)
    const b2 = blBaseOf(250_000, T26, true, true);
    const a2 = blBaseAnalytical(250_000, T26, true, true);
    const expectedRegion2 = (250_000 + 0.52 * (0.1283 - 0.0447) * 92_436) / (1 + 0.52 * 0.1283);
    expect(b2).toBeCloseTo(expectedRegion2, 9);
    expect(Math.abs(b2 - a2)).toBeLessThan(1e-9);

    // Region 3: above cap (₪622,920)
    const b3 = blBaseOf(800_000, T26, true, true);
    const a3 = blBaseAnalytical(800_000, T26, true, true);
    expect(b3).toBe(622_920);
    expect(a3).toBe(622_920);
  });

  it("supports transparent US LLC active vs contested passive (§§350/373A) vs exempt Bituach Leumi modes", () => {
    const cmp = computeForeignLlcBituachLeumi({ domesticActiveNetAfterPension: 100_000, foreignLlcIncome: 120_000, selfEmployed: true }, T26);
    // Active pools all ₪220k at 18% marginal (12.83% BL + 5.17% health); passive exempts first ₪41,304 and taxes excess at 12% (7% BL + 5% health)
    expect(cmp.passive.passiveExemption).toBe(41_304);
    expect(cmp.passive.totalDues).toBeLessThan(cmp.active.totalDues);
    expect(cmp.annualDuesDelta).toBeGreaterThan(0);

    const planActive = ilPlan(
      { turnover: 100_000, expenses: 0, foreign: 120_000, foreignBlMode: "active", zair: false, points: 2.25, pension: 0, donations: 0, selfEmployed: true },
      T26,
    );
    const planPassive = ilPlan(
      { turnover: 100_000, expenses: 0, foreign: 120_000, foreignBlMode: "passive", zair: false, points: 2.25, pension: 0, donations: 0, selfEmployed: true },
      T26,
    );
    const planExempt = ilPlan(
      { turnover: 100_000, expenses: 0, foreign: 120_000, foreignBlMode: "exempt", zair: false, points: 2.25, pension: 0, donations: 0, selfEmployed: true },
      T26,
    );
    expect(planPassive.bl + planPassive.health).toBeCloseTo(cmp.passive.totalDues, 5);
    expect(planExempt.bl + planExempt.health).toBeLessThan(planPassive.bl + planPassive.health);
  });

  it("alerts when projected profit drifts >15% from declared BTL base and quantifies §47A 52% cash-basis deduction at risk", () => {
    // Declared annual base ₪80,000 vs projected profit ₪160,000 (>15% underpaying before Dec 31)
    const under = blAdvanceDriftCheck(80_000, 160_000, T26, { asOfDate: "2026-11-15", taxYear: 2026 });
    expect(under.alert).toBe(true);
    expect(under.direction).toBe("underpaying");
    expect(under.amendBeforeDec31Urgent).toBe(true);
    expect(under.blockingBenefitsRisk).toBe(true);
    expect(under.section47ADeductionAtRisk).toBeCloseTo(0.52 * (under.expectedBlDues - under.declaredBlDues), 1);

    // Minor 5% drift does NOT trigger alert
    const aligned = blAdvanceDriftCheck(100_000, 108_000, T26, { asOfDate: "2026-11-15", taxYear: 2026 });
    expect(aligned.alert).toBe(false);

    // Overpaying >15% alerts direction === "overpaying" with ₪0 §47A deduction loss
    const over = blAdvanceDriftCheck(200_000, 100_000, T26, { asOfDate: "2026-11-15", taxYear: 2026 });
    expect(over.alert).toBe(true);
    expect(over.direction).toBe("overpaying");
    expect(over.section47ADeductionAtRisk).toBe(0);
  });

  it("prorates discharged soldier points (ITO §39A) across the exact 36-month window and handles female 22-month full service", () => {
    // Feb 2025 discharge -> Mar 2025..Feb 2028 = 10/12 in 2025, 12/12 in 2026, 12/12 in 2027, 2/12 in 2028, 0 in 2029
    expect(soldierPoints("2025-02", 32, 2025)).toBeCloseTo((2 * 10) / 12, 9);
    expect(soldierPoints("2025-02-18", 32, 2025)).toBeCloseTo((2 * 10) / 12, 9);
    expect(soldierPoints("2025-02", 32, 2026)).toBe(2);
    expect(soldierPoints("2025-02", 32, 2027)).toBe(2);
    expect(soldierPoints("2025-02", 32, 2028)).toBeCloseTo((2 * 2) / 12, 9);
    expect(soldierPoints("2025-02", 32, 2029)).toBe(0);
    // Total across 2025..2028 === 6.0 points
    const sumPts = [2025, 2026, 2027, 2028].reduce((s, y) => s + soldierPoints("2025-02", 32, y), 0);
    expect(sumPts).toBeCloseTo(6, 9);

    // Female full service threshold is 22 months vs male 23 months
    expect(soldierPoints("2025-12", 22, 2026, false)).toBe(1); // male with 22m -> partial (1 pt)
    expect(soldierPoints("2025-12", 22, 2026, true)).toBe(2); // female with 22m -> full (2 pts)

    // Malformed strings return 0 safely
    expect(soldierPoints("", 32, 2026)).toBe(0);
    expect(soldierPoints("not-a-date", 32, 2026)).toBe(0);
    expect(soldierPoints("2025-13", 32, 2026)).toBe(0);
    expect(soldierPoints("2025-02", 0, 2026)).toBe(0);
  });

  it("prevents Keren Hishtalmut (136) double-subtraction or sign bugs across Osek Murshe/Patur and Osek Zair", () => {
    // 1. Osek Murshe/Patur where ₪20,000 KH was booked as an expense alongside ₪10,000 software on ₪100,000 revenue:
    //    core deductions() caps KH at 13,202 (nonDeductible = 6,798). Box 150 must equal 90,000 (100k - 10k software),
    //    and box 136 deducts min(13,202, 4.5% * 90,000) = 4,050 -> taxable = 85,950!
    const txns = [
      mkTxn("rev", "2026-01-15", 100_000, "business:sales"),
      mkTxn("soft", "2026-02-15", -10_000, "expense:software"),
      mkTxn("kh", "2026-12-15", -20_000, "expense:professional"),
    ];
    const bookBoxes = form1301FromBooks([{ rule: "il.keren-hishtalmut", gross: 20_000, deductible: 13_202 }]);
    const rMurshe = form1301({
      y: 2026,
      type: "osek-patur",
      T: T26,
      txns,
      disallowed: 6_798,
      bookBoxes,
    });
    expect(rMurshe.fields["150"]).toBe("90000");
    expect(rMurshe.deductions["136"]).toBe(4_050);
    expect(rMurshe.taxable).toBe(85_950);

    // 2. Osek Zair with ₪100,000 turnover and ₪10,000 KH deposit: box 150 = 70,000, deduction 136 = 4.5% * 70,000 = 3,150 -> taxable = 66,850
    const rZair = form1301({
      y: 2026,
      type: "osek-zair",
      T: T26,
      txns: [mkTxn("rev", "2026-03-01", 100_000, "business:sales")],
      form: { "136": "10000" },
    });
    expect(rZair.fields.zair).toBe("X");
    expect(rZair.fields["150"]).toBe("70000");
    expect(rZair.deductions["136"]).toBe(3_150);
    expect(rZair.taxable).toBe(66_850);

    // Move "kh" in moves.ts also grants §17(5A) deduction on Osek Zair when income exceeds personal credit points
    const khMove = MOVES.find((m) => m.id === "kh")!;
    const moveRes = runMove(
      khMove,
      { deposit: 10_000, ret: 6, years: 6 },
      { base: { turnover: 120_000, expenses: 5_000, zair: true, points: 2.25, pension: 0, donations: 0, selfEmployed: true }, T: T26, fx: 3.6 },
    );
    expect(moveRes!.now).toBeGreaterThan(0);

    // 3. Negative input in box 136 is clamped to 0 (never inflates taxable income)
    const rNeg = form1301({
      y: 2026,
      type: "osek-patur",
      T: T26,
      txns: [mkTxn("rev", "2026-03-01", 100_000, "business:sales")],
      form: { "136": "-5000" },
    });
    expect(rNeg.deductions["136"]).toBe(0);
    expect(rNeg.taxable).toBe(100_000);
  });
});

// ============================================================================
// 5. ISRAELI VAT LAW §60 B2C NEXUS, ALLOCATION NUMBERS & PCN874 FIXES
// ============================================================================
describe("Spec 5: VAT Law §60 B2C nexus, Israel Invoice allocation numbers & PCN874 fixes", () => {
  const validDealerId = "515036697"; // valid 9-digit Luhn-like Israeli check digit: 5+2+5+0+3+3+6+9+7 = 40 % 10 == 0

  it("preserves digits from alphanumeric invoice refs and strictly validates 9-digit allocation numbers in PCN874", () => {
    expect(formatPcn874Ref("INV-2026-01")).toBe("000202601");
    expect(formatPcn874Ref("SI-998877665544")).toBe("877665544");
    expect(formatPcn874Ref("")).toBe("000000000");

    expect(validAllocationNumber("123456789")).toBe(true);
    expect(validAllocationNumber("000000000")).toBe(false);
    expect(validAllocationNumber("ALLOC-123")).toBe(false);
    expect(validAllocationNumber("12345")).toBe(false);

    expect(formatPcn874Alloc("")).toBe("000000000");
    expect(formatPcn874Alloc("987654321")).toBe("987654321");
    expect(() => formatPcn874Alloc("ALLOC-999")).toThrow(/9 non-zero digits/);
    expect(() => formatPcn874Alloc("12345")).toThrow(/9 non-zero digits/);

    const line: VatLine = {
      side: "sale",
      type: "S",
      party: validDealerId,
      date: "2026-06-15",
      group: "0000",
      ref: "INV-2026-01",
      vat: 1800,
      net: 10000,
      alloc: "987654321",
      taxable: true,
      equipment: false,
      label: "INV-2026-01",
      src: ["d1"],
    };
    const rec = pcn874Record(line);
    expect(rec).toHaveLength(60);
    const file = pcn874({
      vatId: validDealerId,
      created: "2026-07-01",
      report: {
        period: { key: "2026-06", from: "2026-06-01", to: "2026-06-30", months: 1 },
        lines: [line],
        totals: {
          taxableSales: 10000,
          outputVat: 1800,
          zeroExempt: 0,
          salesRecords: 1,
          otherInputsVat: 0,
          equipmentVat: 0,
          inputRecords: 0,
          payable: 1800,
        },
      },
    });
    const parsed = parsePcn874(file);
    expect(parsed.records[0]?.ref).toBe("000202601");
    expect(parsed.records[0]?.alloc).toBe("987654321");
  });

  it("enforces statutory Israel Invoice allocation thresholds (>₪20k in 2025, >₪10k Jan–May 2026, >₪5k Jun 2026+) on BOTH S sales and T inputs", () => {
    expect(allocationThreshold("2025-12-31")).toBe(20_000);
    expect(allocationThreshold("2026-01-01")).toBe(10_000);
    expect(allocationThreshold("2026-05-31")).toBe(10_000);
    expect(allocationThreshold("2026-06-01")).toBe(5_000);

    const mkLine = (type: "S" | "T" | "Y", date: string, net: number, vat: number, alloc = ""): VatLine => ({
      side: type === "T" ? "input" : "sale",
      type,
      party: type === "Y" ? "999999999" : validDealerId,
      date,
      group: "0000",
      ref: "000000001",
      vat,
      net,
      alloc,
      taxable: vat > 0,
      equipment: false,
      label: "row",
      src: ["1"],
    });

    const lines: VatLine[] = [
      mkLine("S", "2025-11-10", 20_000, 3600, ""), // exact 20k in 2025 -> OK
      mkLine("S", "2025-11-10", 20_001, 3600, ""), // >20k in 2025 -> MISSING
      mkLine("S", "2026-05-31", 10_000, 1800, ""), // exact 10k in May 2026 -> OK
      mkLine("T", "2026-05-31", 10_001, 1800, ""), // >10k T input in May 2026 -> MISSING
      mkLine("S", "2026-06-01", 5_000, 900, ""), // exact 5k on Jun 1, 2026 -> OK
      mkLine("S", "2026-06-01", 5_001, 900, ""), // >5k S sale on Jun 1, 2026 -> MISSING
      mkLine("T", "2026-06-15", 6_000, 1080, "BAD-ALLOC"), // >5k T input with invalid alloc -> INVALID
      mkLine("T", "2026-06-15", 6_000, 1080, "123456789"), // >5k T input with valid 9-digit alloc -> OK
      mkLine("Y", "2026-06-15", 50_000, 0, ""), // export Y -> OK
    ];

    const issues = validateAllocationNumbers(lines);
    expect(issues.map((x) => ({ index: x.index, type: x.type, threshold: x.threshold, code: x.code }))).toEqual([
      { index: 1, type: "S", threshold: 20_000, code: "allocationMissing" },
      { index: 3, type: "T", threshold: 10_000, code: "allocationMissing" },
      { index: 5, type: "S", threshold: 5_000, code: "allocationMissing" },
      { index: 6, type: "T", threshold: 5_000, code: "allocationInvalid" },
    ]);

    // Also verify vatReport passes input `ref` and `alloc` into generated T lines
    const rep = vatReport({
      period: { key: "2026-06", from: "2026-06-01", to: "2026-06-30", months: 1 },
      rate: 0.18,
      docs: [],
      supplierIds: { Bezeq: validDealerId },
      inputs: [
        {
          id: "in1",
          date: "2026-06-10",
          desc: "Fiber cluster",
          gross: 11_800,
          vatReclaimable: 1_800,
          supplier: "Bezeq",
          ref: "BZQ-2026-77",
          alloc: "918273645",
        },
      ],
    });
    expect(rep.lines[0]?.ref).toBe("202677");
    expect(rep.lines[0]?.alloc).toBe("918273645");
  });

  it("flags P0 VAT Law §60 compliance warning when a foreign entity sells services consumed in Israel to B2C customers", () => {
    const risk = checkForeignEntityIsraeliB2CVatRisk({
      entityCountry: "US",
      entityType: "llc-disregarded",
      israeliB2CTurnoverIls: 118_000,
      billingCurrency: "ILS",
      servicesConsumedInIsrael: true,
    });
    expect(risk.triggered).toBe(true);
    expect(risk.severity).toBe("P0");
    expect(risk.zeroRateExportApplies).toBe(false);
    expect(risk.reverseChargeApplies).toBe(false);
    expect(risk.osekPaturEligible).toBe(false);
    expect(risk.registrationRequired).toBe(true);
    expect(risk.fiscalRepresentativeRequiredSection60).toBe(true);
    expect(risk.embeddedVatExposureIls).toBe(18_000);

    // Registered under §60 clears the unmitigated alert
    expect(
      checkForeignEntityIsraeliB2CVatRisk({
        entityCountry: "US",
        entityType: "llc-disregarded",
        israeliB2CTurnoverIls: 118_000,
        registeredUnderSection60: true,
      }).triggered,
    ).toBe(false);
  });

  it("enforces Osek Patur ceiling gates (80% at ₪98,266, 95% at ₪116,691, 100% at ₪122,833) and counts §30(a)(5) 0% exports", () => {
    expect(checkOsekPaturCeiling({ domesticTurnover: 98_265 }).status).toBe("ok");

    const g80 = checkOsekPaturCeiling({ domesticTurnover: 98_266 });
    expect(g80.warningThreshold).toBe(98_266);
    expect(g80.criticalThreshold).toBe(116_691);
    expect(g80.breachThreshold).toBe(122_833);
    expect(g80.status).toBe("warning");

    expect(checkOsekPaturCeiling({ domesticTurnover: 116_690 }).status).toBe("warning");
    expect(checkOsekPaturCeiling({ domesticTurnover: 116_691 }).status).toBe("critical");

    const g100 = checkOsekPaturCeiling({ domesticTurnover: 122_833 });
    expect(g100.status).toBe("breach");
    expect(g100.exceededStatutoryLimit).toBe(false); // exact limit: 0 headroom, 0 excess VAT yet

    // Zero-rated exports under §30(a)(5) still push countable turnover past the ₪122,833 ceiling!
    const mixedExportBreach = checkOsekPaturCeiling({
      domesticTurnover: 80_000,
      zeroRatedExportTurnover: 50_000, // combined = 130,000 > 122,833 (excess = 7,167)
    });
    expect(mixedExportBreach.exportsIncludedInCeiling).toBe(true);
    expect(mixedExportBreach.countableTurnover).toBe(130_000);
    expect(mixedExportBreach.status).toBe("breach");
    expect(mixedExportBreach.exceededStatutoryLimit).toBe(true);
    expect(mixedExportBreach.excessTurnover).toBe(7_167);
    expect(mixedExportBreach.vatOnDomesticExcess).toBe(Math.round(7_167 * 0.18));
  });
});

// ============================================================================
// 6. CONTRACTOR WITHHOLDING TAX & FORM 856 (ITO §§164, 166, 32A)
// ============================================================================
describe("Spec 6: Domestic contractor withholding certificates & Form 856 compliance", () => {
  const validId = "515036697";

  it("validates exemption/bookkeeping certificate expiration dates, 20%/30% statutory fallback rates, §32A disallowance risk, and Form 856", () => {
    const payments = [
      // 1. Valid exemption cert on payment date -> 0% required
      { id: "p1", vendorId: "yuval", vendorName: "Yuval Studio", date: "2026-03-15", grossAmount: 11_800, vatAmount: 1_800, taxWithheld: 0 },
      // 2. Same vendor AFTER exemption cert expired on 2026-03-31, while bookkeeping cert is still valid -> 20% required on gross (₪11,800 * 20% = ₪2,360)
      { id: "p2", vendorId: "yuval", vendorName: "Yuval Studio", date: "2026-04-10", grossAmount: 11_800, vatAmount: 1_800, taxWithheld: 0 },
      // 3. Uncertified freelancer (missing both certs) -> 30% required on gross (₪5,000 * 30% = ₪1,500), ₪500 withheld -> ₪1,000 shortfall
      { id: "p3", vendorId: "freelancer-x", date: "2026-05-01", grossAmount: 5_000, taxWithheld: 500 },
      // 4. Vendor with valid 5% reduced certificate and full 5% withheld -> OK
      { id: "p4", vendorId: "video-ed", date: "2026-06-01", grossAmount: 10_000, taxWithheld: 500 },
    ];

    const certs = [
      {
        vendorId: "yuval",
        vatId: validId,
        withholdingExempt: true,
        withholdingValidUntil: "2026-03-31",
        bookkeepingValid: true,
        bookkeepingValidUntil: "2026-12-31",
      },
      {
        vendorId: "video-ed",
        vatId: validId,
        withholdingRatePct: 5,
        withholdingValidUntil: "2026-12-31",
        bookkeepingValid: true,
        bookkeepingValidUntil: "2026-12-31",
      },
    ];

    const rep = checkContractorWithholding(payments, certs);

    expect(rep.payments[0]?.withholdingCertStatus).toBe("valid_exempt");
    expect(rep.payments[0]?.requiredWithholding).toBe(0);
    expect(rep.payments[0]?.shortfall).toBe(0);

    expect(rep.payments[1]?.withholdingCertStatus).toBe("expired_withholding_cert");
    expect(rep.payments[1]?.bookkeepingCertStatus).toBe("valid");
    expect(rep.payments[1]?.applicableRatePct).toBe(20);
    expect(rep.payments[1]?.requiredWithholding).toBe(2_360);
    expect(rep.payments[1]?.expenseDisallowanceRisk32A).toBe(true);

    expect(rep.payments[2]?.withholdingCertStatus).toBe("missing_withholding_cert");
    expect(rep.payments[2]?.bookkeepingCertStatus).toBe("missing");
    expect(rep.payments[2]?.applicableRatePct).toBe(30);
    expect(rep.payments[2]?.requiredWithholding).toBe(1_500);
    expect(rep.payments[2]?.shortfall).toBe(1_000);

    expect(rep.payments[3]?.withholdingCertStatus).toBe("valid_reduced");
    expect(rep.payments[3]?.requiredWithholding).toBe(500);
    expect(rep.payments[3]?.shortfall).toBe(0);

    expect(rep.totalRequiredWithholding).toBe(2_360 + 1_500 + 500);
    expect(rep.totalActualWithheld).toBe(1_000);
    expect(rep.totalShortfall).toBe(3_360);
    expect(rep.form856Required).toBe(true);
    expect(rep.hasSection32ADisallowanceRisk).toBe(true);
    expect(rep.vendorsMissingOrExpiredCerts).toEqual(["yuval", "freelancer-x"]);

    // Verify deadlines.ts includes Form 856 when withholding856 fact is set
    const dls = ilDeadlines(2026, { businessType: "osek-murshe", withholding856: true });
    expect(dls.some((d) => d.form === "856")).toBe(true);
  });
});
