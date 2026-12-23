import { expect, test } from "vite-plus/test";
import { evaluateMoveGain, il, ilPlan, MOVES, runMove, strategyPlays, usEstateTaxNra, zeroTaxIncomeCeilingIl, type IlRates, type MoveCtx } from "./index.ts";

const T = il.table(2026) as IlRates;
const base = { turnover: 300_000, expenses: 60_000, zair: false, points: 2.25, pension: 0, donations: 0, selfEmployed: true };
const c: MoveCtx = { base, T, fx: 3.7 };
const move = (id: string) => MOVES.find((m) => m.id === id)!;

test("every move runs on its defaults, gives a sane finite number, and carries bilingual text + verified HTTPS sources", () => {
  expect(MOVES.length).toBeGreaterThanOrEqual(30); // 16 legacy + 14 Money Sauce plays
  for (const m of MOVES) {
    const r = runMove(m, {}, c);
    expect(r, m.id).not.toBeNull();
    expect(Number.isFinite(r!.now), m.id).toBe(true);
    expect(m.title.en.length, m.id).toBeGreaterThan(5);
    expect(m.title.he.length, m.id).toBeGreaterThan(4);
    expect(m.how.en.length, m.id).toBeGreaterThan(20);
    expect(m.how.he.length, m.id).toBeGreaterThan(15);
    expect(m.risk.en.length, m.id).toBeGreaterThan(15);
    expect(m.risk.he.length, m.id).toBeGreaterThan(10);
    expect(m.src.length, m.id).toBeGreaterThanOrEqual(1);
    for (const u of m.src) {
      expect(u.startsWith("https://"), `${m.id}: ${u}`).toBe(true);
    }

    const g = evaluateMoveGain(m, {}, c);
    expect(g, m.id).not.toBeNull();
    expect(g!.annualGainIls).toBe(r!.now);
    expect(Number.isFinite(g!.longTermCompoundedGainIls)).toBe(true);
  }
  expect(new Set(MOVES.map((m) => m.id)).size).toBe(MOVES.length);
});

test("expense moves equal the plan's own difference, and are zero on the zair track", () => {
  const gear = runMove(move("gear"), { cost: 12_000, rate: 100, months: 12 }, c)!;
  expect(gear.now).toBe(Math.round(ilPlan(base, T).total - ilPlan({ ...base, expenses: 72_000 }, T).total));
  expect(runMove(move("trip"), {}, { ...c, base: { ...base, zair: true } })!.now).toBe(0);
  expect(runMove(move("trip"), {}, { ...c, fx: null })).toBeNull(); // no dollar rate, no dollar maths
});

test("borrow vs sell, treaty, and the US estate table", () => {
  expect(runMove(move("borrow"), { amount: 100_000, gain: 40, rate: 0, years: 1, ret: 10 }, c)).toEqual({ now: 10_000, later: 1000, deferred: true });
  expect(runMove(move("treaty"), { royalties: 10_000, withheld: 30 }, c)!.now).toBe(7400); // 20% of $10k at 3.7
  expect(usEstateTaxNra(60_000)).toBe(0); // the exemption
  expect(usEstateTaxNra(100_000)).toBe(23_800 - 13_000);
});

test("rent: below the exemption ceiling the exempt track wins; nothing is saved when there is no rent", () => {
  expect(runMove(move("rent"), { rent: 0, costs: 0 }, c)!.now).toBe(0);
  expect(runMove(move("rent"), { rent: 5000, costs: 0 }, c)!.now).toBeGreaterThan(0);
});

test("2026 Money Sauce Moves (Plays 1–14): exact statutory arithmetic & null FX guard", () => {
  // USD-denominated Money Sauce moves return null when fx is missing
  for (const id of [
    "us-tbills-ibkr",
    "stripe-ils-b2c",
    "polar-early-member",
    "ibkr-fx-mercury-io",
    "royalty-862a4-split",
    "trip-hotel-waiver",
    "tnufa-preferred-tech-ltd",
  ]) {
    expect(runMove(move(id), {}, { ...c, fx: null }), id).toBeNull();
  }

  // Play 1: $40,000 idle USD at 4.25% * 75% (after 25% IL discount tax, 0% US WHT) * 3.7 = ₪4,717.5 -> ₪4,718
  const tb = runMove(move("us-tbills-ibkr"), { idleUsd: 40_000, apy: 4.25, years: 5 }, c)!;
  expect(tb.now).toBe(Math.round(40_000 * 0.0425 * 0.75 * 3.7));
  expect(tb.later).toBeGreaterThan(tb.now * 5);

  // Play 5: $10,000 global royalties, 40% US share -> 4.0% optimal WHT vs 24% backup WHT = 20% saved = $2,000 * 3.7 = ₪7,400!
  const roy = runMove(move("royalty-862a4-split"), { globalUsd: 10_000, usShare: 40, withheldPct: 24 }, c)!;
  expect(roy.now).toBe(7_400);

  // Play 7: Home Studio guardrails explicitly warn against §164 35% rent withholding & §49B(2) Mas Shevach traps
  const hs = move("home-studio-safe");
  expect(hs.risk.en).toContain("§164");
  expect(hs.risk.en).toContain("§49B(2)");
  expect(runMove(hs, { studioRooms: 1, totalRooms: 4, utilitiesIls: 24_000, coffeeIls: 2_500 }, c)!.now).toBeGreaterThan(2_000);

  // Play 9: Mobile >₪230/mo (₪2,760/yr) 100% marginal deductibility
  const mLow = runMove(move("mobile-230-cap"), { planAnnual: 2_760, phoneCost: 0 }, c)!;
  const mHigh = runMove(move("mobile-230-cap"), { planAnnual: 4_760, phoneCost: 0 }, c)!;
  const direct2kDiff = Math.round(
    ilPlan({ ...base, expenses: base.expenses + 1_380 }, T).total - ilPlan({ ...base, expenses: base.expenses + 3_380 }, T).total,
  );
  expect(mHigh.now - mLow.now).toBeCloseTo(direct2kDiff, 0);

  // Play 10: Superbooth Berlin (+25% country, boosted=1) with $55/night (< $86 threshold) waives hotel & claims $214/day!
  const berlinWaive = runMove(move("trip-hotel-waiver"), { days: 5, nights: 4, hotelUsd: 55, boosted: 1 }, c)!;
  const expected5DaysAt214 = Math.round(ilPlan(base, T).total - ilPlan({ ...base, expenses: base.expenses + 5 * 214 * 3.7 }, T).total);
  expect(berlinWaive.now).toBe(expected5DaysAt214);

  // Play 12 & 13: Soldier Shield ₪112,191 ceiling
  expect(Math.round(zeroTaxIncomeCeilingIl(4.25 * T.point, T.brackets))).toBe(112_191);
  const soldierCtx: MoveCtx = {
    base: { turnover: 95_000, expenses: 10_000, zair: false, points: 4.25, pension: 0, donations: 0, selfEmployed: true },
    T,
    fx: 3.6,
  };
  const khShield = runMove(move("soldier-kh-shield"), { khDeposit: 20_566, ret: 9, years: 20 }, soldierCtx)!;
  expect(khShield.later).toBeGreaterThan(23_000); // single cohort 20yr 0%-CGT shield (>₪70k across 3 soldier years!)

  // Play 14: IIA Tnufa 80% of ₪250,000 = ₪200,000 + avoided IRC §174 phantom tax
  const tnufa = runMove(move("tnufa-preferred-tech-ltd"), { rdBudget: 250_000, ilRdUsd: 60_000 }, soldierCtx)!;
  expect(tnufa.now).toBe(Math.round(60_000 * (29 / 30) * 0.21 * 3.6));
  expect(tnufa.later).toBe(200_000 + tnufa.now);
});

test("strategyPlays: Soldier Shield blocks voluntary 16.5% pension lockup below ₪112,191 & triggers Money Sauce cross-border plays", () => {
  const plays = strategyPlays(
    {
      year: 2026,
      types: ["osek-patur", "llc-disregarded"],
      currentType: "osek-patur",
      holdings: [
        {
          entity: "example",
          name: "Example Studio Media LLC",
          country: "us",
          type: "llc-disregarded",
          ilTreatment: "transparent",
          revenueIls: 30_000,
          expensesIls: 10_000,
        },
      ],
      revenueIls: 75_000,
      expensesIls: 10_000, // total profit = 65k + 20k = 85k <= ₪112,191 Soldier Shield!
      clients: "foreign",
      points: 4.25, // 2.25 resident + 2.00 IDF discharged soldier
      pensionDeposited: 10_000, // already above mandatory pension (~₪3,906 on 85k) -> NO voluntary pension push!
      khDeposited: 0,
      fx: 3.6,
      mercuryIdleUsd: 35_000,
      stripeIlsB2CGrossIls: 30_000,
      polarEarlyMember: true,
      polarMonthlyVolumeUsd: 2_000,
      polarPayoutsPerMonth: 4,
      annualRepatriatedUsd: 50_000,
      repatriationFeesUsd: 380,
      usdSpendWithoutIoCashbackUsd: 10_000,
      usRoyaltiesUsd: 8_000,
      usRoyaltyListenerShare: 0.4,
      usWithheldPct: 24,
      homeStudioRooms: 1,
      homeTotalRooms: 4,
      homeUtilitiesAnnualIls: 20_000,
      domesticVatHardwareGrossIls: 23_600,
      mobileAnnualSpendIls: 4_500,
      overseasConferenceDays: 5,
      overseasConferenceNights: 4,
      overseasConferenceHotelNightUsd: 60,
      overseasConferenceBoostedCountry: true,
      pullableDecemberPayoutsIls: 15_000,
      tnufaRdBudgetIls: 250_000,
      consideringUsCCorp: true,
      israeliRdSpendUsd: 80_000,
    },
    T,
  );

  const ids = plays.map((p) => p.id);
  // Voluntary pension top-up is NOT pushed when inside the ₪112,191 0%-tax Soldier Shield and mandatory floor is met!
  expect(ids).not.toContain("strategy.pension");
  // Forever-0%-CGT Keren Hishtalmut IS urged!
  expect(ids).toContain("strategy.soldier-kh-0cgt");
  expect(ids).toContain("strategy.us-tbills-ibkr");
  expect(ids).toContain("strategy.stripe-ils-decouple");
  expect(ids).toContain("strategy.polar-early-member");
  expect(ids).toContain("strategy.ibkr-fx-mercury-io");
  expect(ids).toContain("strategy.treaty-w8ben");
  expect(ids).toContain("strategy.home-studio-safe");
  expect(ids).toContain("strategy.export-vat-hardware");
  expect(ids).toContain("strategy.mobile-230-saturation");
  expect(ids).toContain("strategy.overseas-perdiem-waiver");
  expect(ids).toContain("strategy.december-cash-flip-1324");
  expect(ids).toContain("strategy.tnufa-preferred-tech-174");

  for (const p of plays) {
    expect(p.sourceUrl.startsWith("https://")).toBe(true);
    expect(p.statute.length).toBeGreaterThan(3);
  }
});
