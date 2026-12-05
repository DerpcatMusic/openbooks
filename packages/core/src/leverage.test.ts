import { expect, test } from "vite-plus/test";
import { evaluateIdleUsdToIbkrTbills, evaluatePolarEarlyMemberGuardrail, ibkrSpotCorridorArbitrage, levers } from "./leverage.ts";

const leg = (a: string, b: string) => ({ out: { entity: "x", account: a }, in: { entity: "y", account: b } });

test("idle cash: the lowest balance of the window above 3 months of spending, at the yield rate", () => {
  const cashDaily = Array.from({ length: 90 }, (_, i) => 100_000 + (i % 7) * 1000); // never below 100k
  const [l] = levers({ cashDaily, monthlyOut: 10_000, journeys: [] });
  expect(l).toEqual({ id: "idle-cash", yearly: 2800, idle: 70_000, buffer: 30_000, rate: 0.04 });
  expect(levers({ cashDaily: cashDaily.slice(0, 10), monthlyOut: 10_000, journeys: [] })).toEqual([]); // too short to tell
});

test("transfer routes: each route's cost, and what sending all of it the cheapest way you use would save", () => {
  const ls = levers({
    cashDaily: [],
    monthlyOut: 0,
    journeys: [
      { legs: [leg("Mercury", "Hapoalim")], sent: 10_000, fee: 300 }, // 3%
      { legs: [leg("Mercury", "Wise USD"), leg("Wise USD", "One Zero")], sent: 10_000, fee: 80 }, // 0.8%
    ],
  });
  expect(ls).toHaveLength(1);
  const l = ls[0]!;
  if (l.id !== "transfer-routes") throw new Error(l.id);
  expect(l.fees).toBe(380);
  expect(l.best.route).toBe("Mercury → Wise USD → One Zero");
  expect(l.yearly).toBe(220); // the direct wire would have cost 80 the cheap way
});

test("year-end: headroom shows only from 80% of the zair ceiling", () => {
  expect(levers({ cashDaily: [], monthlyOut: 0, journeys: [], zair: { turnover: 50_000, ceiling: 122_833 } })).toEqual([]);
  expect(levers({ cashDaily: [], monthlyOut: 0, journeys: [], zair: { turnover: 110_000, ceiling: 122_833 } })[0]).toMatchObject({
    id: "year-end",
    headroom: 12_833,
  });
});

test("2026 treasury, IBKR 0.002% spot corridor, and Polar Early-Member grandfathering math", () => {
  const tb = evaluateIdleUsdToIbkrTbills({
    mercuryUsdBalance: 50_000,
    monthlyUsdOutflow: 5_000,
    bufferMonths: 2,
    isDisregardedSingleMemberLlc: true,
    tBillApy: 0.0425,
  });
  expect(tb.eligibleForMercuryTreasury).toBe(false);
  expect(tb.blockedByMin250k).toBe(true);
  expect(tb.blockedByDisregardedSingleMemberLlc).toBe(true);
  expect(tb.idleUsd).toBe(40_000);
  expect(tb.ibkrGrossYieldUsd).toBe(1700);
  expect(tb.usWithholdingUsd).toBe(0);
  expect(tb.ibkrNetAfterTaxYieldUsd).toBe(1275); // 4.25% * 75% * $40k

  const fx = ibkrSpotCorridorArbitrage({ annualUsdSent: 100_000, transfersPerYear: 12, currentFeesUsd: 650 });
  expect(fx.ibkrTotalCostUsd).toBe(24); // 12 trades * $2 min, <= 2 free withdrawals/mo
  expect(fx.annualSavedUsd).toBe(626);

  const polarSub = evaluatePolarEarlyMemberGuardrail({ monthlyVolumeUsd: 2000, monthlyTxns: 40, subscriptionShare: 1, payoutsPerMonth: 4 });
  expect(polarSub.subscriptionCrossoverMonthlyUsd).toBe(2857.14);
  expect(polarSub.oneOffCrossoverMonthlyUsd).toBe(10_000);
  expect(polarSub.safeToUpgradeToPro).toBe(false);
  expect(polarSub.annualPayoutBatchingSavedUsd).toBe(9);
});
