import { describe, expect, test } from "vite-plus/test";
import { eliminateIntercompany, revalueOpenMonetaryBalances, trackFxLots, type FxCashMovement, type WorldwideLedgerRow } from "./fx-lots.ts";

describe("IAS 21 / BoI FX Lot Engine (FIFO & WAC)", () => {
  const movements: FxCashMovement[] = [
    // t0: +$1,000 Stripe payout into Mercury USD when BoI rate = 3.60 ILS/USD (basis = 3,600 ILS)
    { id: "in-1", date: "2026-01-10", currency: "USD", amount: 1000, rate: 3.6, account: "Mercury USD" },
    // t1: +$2,000 Polar payout into Mercury USD when BoI rate = 3.75 ILS/USD (basis = 7,500 ILS)
    { id: "in-2", date: "2026-02-05", currency: "USD", amount: 2000, rate: 3.75, account: "Mercury USD" },
    // t2: Convert $1,500 USD -> ILS via Wise at 3.80 ILS/USD
    { id: "out-1", date: "2026-03-01", currency: "USD", amount: -1500, rate: 3.8, account: "Mercury USD" },
  ];

  test("FIFO lot tracking: consumes $1,000 @ 3.60 + $500 @ 3.75, leaving $1,500 @ 3.75", () => {
    const res = trackFxLots(movements, { method: "FIFO", baseCurrency: "ILS" });
    expect(res.settlements).toHaveLength(1);
    const s = res.settlements[0]!;
    // Realized gain = 1000*(3.80 - 3.60) + 500*(3.80 - 3.75) = 200 + 25 = +225 ILS
    expect(s.realizedGainLoss).toBe(225);
    expect(s.costBasisBase).toBe(5475); // 3600 + 1875
    expect(s.proceedsBase).toBe(5700); // 1500 * 3.80
    expect(s.slices).toHaveLength(2);

    // Remaining open lot: $1,500 @ 3.75 = 5,625 ILS
    expect(res.openLots).toHaveLength(1);
    expect(res.openLots[0]).toMatchObject({
      lotId: "in-2",
      remainingAmountFx: 1500,
      basisRate: 3.75,
      bookValueBase: 5625,
    });

    // Period-end IAS 21 revaluation at closing BoI rate 3.65 ILS/USD:
    // Unrealized loss = 1500 * (3.65 - 3.75) = -150 ILS
    const rev = revalueOpenMonetaryBalances(res, { USD: 3.65 }, "2026-03-31", "ILS");
    expect(rev.totalUnrealizedGainLoss).toBe(-150);
    expect(rev.totalRevaluedClosingBase).toBe(5475);

    // Total economic FX = realized (+225) + unrealized (-150) = +75 ILS
    // Verify invariance: total economic FX must equal WAC total economic FX!
    const wacRes = trackFxLots(movements, { method: "WAC", baseCurrency: "ILS" });
    const wacRev = revalueOpenMonetaryBalances(wacRes, { USD: 3.65 }, "2026-03-31", "ILS");
    expect(res.totalRealizedGainLoss + rev.totalUnrealizedGainLoss).toBeCloseTo(wacRes.totalRealizedGainLoss + wacRev.totalUnrealizedGainLoss, 6);
  });

  test("WAC pool tracking: averages $3,000 pool @ 3.70 ILS/USD and settles $1,500 @ +150 ILS gain", () => {
    const res = trackFxLots(movements, { method: "WAC", baseCurrency: "ILS" });
    // Pool before settlement: (3600 + 7500) / 3000 = 11100 / 3000 = 3.70 ILS/USD
    const s = res.settlements[0]!;
    expect(s.basisRate).toBe(3.7);
    // Realized gain = 1500 * (3.80 - 3.70) = +150 ILS
    expect(s.realizedGainLoss).toBe(150);
    expect(res.pools[0]!.balanceFx).toBe(1500);
    expect(res.pools[0]!.bookRate).toBe(3.7);
    expect(res.pools[0]!.bookValueBase).toBe(5550);

    // Period-end revaluation at 3.65: 1500 * (3.65 - 3.70) = -75 ILS (150 - 75 = +75 ILS total economic FX!)
    const rev = revalueOpenMonetaryBalances(res, { USD: 3.65 }, "2026-03-31", "ILS");
    expect(rev.totalUnrealizedGainLoss).toBe(-75);
  });

  test("revalues monetary liabilities (negative foreign balances) with exact IAS 21 sign", () => {
    // $2,000 USD payable booked at 3.60; USD strengthens to 3.75 -> you owe 300 ILS more -> -300 ILS unrealized loss
    const rev = revalueOpenMonetaryBalances(
      [{ id: "ap-usd", currency: "USD", balanceFx: -2000, bookRate: 3.6, account: "Accounts Payable USD" }],
      (cur) => (cur === "USD" ? 3.75 : null),
      "2026-12-31",
      "ILS",
    );
    expect(rev.totalUnrealizedGainLoss).toBe(-300);
    expect(rev.positions[0]!.revaluedClosingBase).toBe(-7500);
  });
});

describe("eliminateIntercompany: worldwide US LLC + Israeli books consolidation", () => {
  test("eliminates owner draws, confirmed transfers, and intercompany billings without double-counting while capturing FX transit fees", () => {
    const fx = (_d: string, cur: string) => (cur === "USD" ? 3.65 : 1);

    const rows: WorldwideLedgerRow[] = [
      // Real external revenue in US LLC: $5,000 = 18,250 ILS
      { entity: "us-llc", id: "t1", date: "2026-05-02", amount: 5000, currency: "USD", category: "revenue:plugins", account: "Mercury USD" },
      // Real external software expense in US LLC: -$200 = -730 ILS
      { entity: "us-llc", id: "t2", date: "2026-05-04", amount: -200, currency: "USD", category: "expense:software", account: "Mercury USD" },
      // Owner distribution wire from US LLC ($3,000 = 10,950 ILS) -> lands in Israeli bank as 10,890 ILS (60 ILS wire/FX spread)
      { entity: "us-llc", id: "t3", date: "2026-05-10", amount: -3000, currency: "USD", category: "equity:owner-draw", account: "Mercury USD" },
      { entity: "il-osek", id: "t4", date: "2026-05-12", amount: 10890, currency: "ILS", category: "own:transfer", account: "One Zero ILS" },
      // Intercompany service billing between entities (must never inflate consolidated revenue or expenses!)
      {
        entity: "us-llc",
        id: "t5",
        date: "2026-05-20",
        amount: -1000,
        currency: "USD",
        category: "expense:intercompany-dev",
        account: "Mercury USD",
        counterpartyEntity: "il-osek",
      },
      {
        entity: "il-osek",
        id: "t6",
        date: "2026-05-21",
        amount: 3650,
        currency: "ILS",
        category: "revenue:intercompany-dev",
        account: "One Zero ILS",
        counterpartyEntity: "us-llc",
      },
      // Real domestic Israeli VOD revenue: 4,000 ILS
      { entity: "il-osek", id: "t7", date: "2026-05-25", amount: 4000, currency: "ILS", category: "revenue:subscriptions", account: "One Zero ILS" },
    ];

    const res = eliminateIntercompany(rows, { baseCurrency: "ILS", fx });

    // Consolidated external revenue = 18,250 + 4,000 = 22,250 ILS (t4 and t6 eliminated!)
    expect(res.consolidated.revenue).toBe(22250);
    // Consolidated external opex = 730 ILS (t5 eliminated!)
    expect(res.consolidated.opex).toBe(730);
    // Transit wire/FX fee on $3,000 draw = 10,950 - 10,890 = 60 ILS
    expect(res.consolidated.intercompanyTransferFees).toBe(60);
    // Consolidated net income = 22,250 - 730 - 60 = 21,460 ILS
    expect(res.consolidated.netIncome).toBe(21460);
    expect(res.matchedPairs).toHaveLength(2);
    expect(res.eliminatedRows).toHaveLength(4);
  });
});
