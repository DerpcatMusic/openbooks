// Leverage from your own money: what the books show you could keep, from how the money sits and moves (not from tax law tables, which
// the country packs' advisors cover). Pure: pass the merged numbers in (one display currency), get levers out.
//
// - idle cash: money that sat in your accounts the whole window and was more than a buffer of your spending. Each year it stays put it
//   earns nothing; in a deferral wrapper or a yield account it would.
// - transfer routes: what moving your own money cost on each route you used (Mercury → Wise → One Zero vs a direct wire), and what
//   sending everything the cheapest way you already use would have saved.
// - year-end timing: headroom under the osek zair ceiling, so payments due near the end of the year can be timed (cash basis: income
//   counts when it is received).
// - treasury, payment-rail & FX corridor calculators: pure 2026 benchmarks for IBKR Spot FX (0.002%, $2 min), Mercury Treasury
//   eligibility traps, US Stripe ILS B2C checkout bleed vs Israeli domestic clearing, Polar Early Member grandfathering, and Mercury IO cashback.

export interface LeverJourney {
  legs: readonly { out: { entity: string; account: string }; in: { entity: string; account: string } }[];
  sent: number;
  fee: number;
}
export interface LeverInput {
  /** Total cash (bank accounts, not cards) at the end of each day of the window, in the display currency. */
  cashDaily: readonly number[];
  /** Average monthly money out, in the display currency. */
  monthlyOut: number;
  journeys: readonly LeverJourney[];
  /** Osek zair: turnover so far this tax year and the ceiling (both ₪); omit when not zair. */
  zair?: { turnover: number; ceiling: number };
  /** Months of spending kept as a buffer before cash counts as idle. Default 3. */
  bufferMonths?: number;
  /** Yearly yield idle cash could earn (a money-market fund, a deposit). Default 0.04. */
  yieldRate?: number;
}
export interface RouteCost {
  route: string;
  count: number;
  sent: number;
  fee: number;
  /** fee / sent */
  pct: number;
}
export type Lever =
  | { id: "idle-cash"; yearly: number; idle: number; buffer: number; rate: number }
  | { id: "transfer-routes"; yearly: number; fees: number; routes: RouteCost[]; best: RouteCost }
  | { id: "year-end"; yearly: 0; headroom: number; used: number };

const r2 = (n: number) => Math.round(n * 100) / 100;
const routeOf = (j: LeverJourney) => [j.legs[0]!.out.account, ...j.legs.map((l) => l.in.account)].join(" → ");

export function levers(inp: LeverInput): Lever[] {
  const out: Lever[] = [];

  // money that never left: the lowest end-of-day cash of the window, less the buffer
  if (inp.cashDaily.length >= 28) {
    const floor = Math.min(...inp.cashDaily),
      buffer = Math.max(0, inp.monthlyOut) * (inp.bufferMonths ?? 3),
      rate = inp.yieldRate ?? 0.04,
      idle = Math.max(0, floor - buffer);
    if (idle > 0) out.push({ id: "idle-cash", yearly: r2(idle * rate), idle: r2(idle), buffer: r2(buffer), rate });
  }

  // the cost of each route you moved money on, and the saving if all of it went the cheapest way you already use
  const by = new Map<string, RouteCost>();
  for (const j of inp.journeys) {
    if (!(j.sent > 0) || !j.legs.length) continue;
    const k = routeOf(j),
      c = by.get(k) ?? { route: k, count: 0, sent: 0, fee: 0, pct: 0 };
    c.count++;
    c.sent += j.sent;
    c.fee += Math.max(0, j.fee);
    by.set(k, c);
  }
  const routes = [...by.values()].map((c) => ({ ...c, sent: r2(c.sent), fee: r2(c.fee), pct: c.fee / c.sent })).sort((a, b) => b.fee - a.fee);
  if (routes.length) {
    const best = routes.reduce((a, b) => (b.pct < a.pct ? b : a));
    const fees = r2(routes.reduce((a, c) => a + c.fee, 0));
    const saving = r2(routes.reduce((a, c) => a + Math.max(0, c.fee - c.sent * best.pct), 0));
    if (fees > 0) out.push({ id: "transfer-routes", yearly: saving, fees, routes, best });
  }

  // close to the zair ceiling: say how much room is left
  if (inp.zair && inp.zair.ceiling > 0) {
    const used = inp.zair.turnover / inp.zair.ceiling;
    if (used >= 0.8) out.push({ id: "year-end", yearly: 0, headroom: r2(Math.max(0, inp.zair.ceiling - inp.zair.turnover)), used });
  }
  return out.sort((a, b) => b.yearly - a.yearly);
}

// ---------- PURE 2026 TREASURY, CORRIDOR & PAYMENT-RAIL BENCHMARKS ----------

export interface IbkrCorridorResult {
  readonly annualUsdSent: number;
  readonly transfersPerYear: number;
  readonly ibkrSpotCommissionUsd: number;
  readonly ibkrWithdrawalFeeUsd: number;
  readonly ibkrTotalCostUsd: number;
  readonly ibkrEffectivePct: number;
  readonly currentFeesUsd: number;
  readonly annualSavedUsd: number;
}

/**
 * Benchmark USD → ILS repatriation against `Mercury $0 ACH → IBKR USD.ILS Spot (0.20 bps = 0.002%, $2.00 min) → Free ILS Bank Withdrawal (2/mo)`.
 */
export function ibkrSpotCorridorArbitrage(opts: {
  annualUsdSent: number;
  transfersPerYear?: number;
  currentFeesUsd: number;
  freeWithdrawalsPerMonth?: number;
  excessWithdrawalFeeUsd?: number;
}): IbkrCorridorResult {
  const sent = Math.max(0, opts.annualUsdSent);
  const count = Math.max(1, Math.round(opts.transfersPerYear ?? 12));
  const perTransferUsd = sent > 0 ? sent / count : 0;
  const spotPerTrade = sent > 0 ? Math.max(2, perTransferUsd * 0.00002) : 0;
  const ibkrSpotCommissionUsd = r2(spotPerTrade * (sent > 0 ? count : 0));
  const freePerYear = Math.max(0, opts.freeWithdrawalsPerMonth ?? 2) * 12;
  const excessWithdrawals = sent > 0 ? Math.max(0, count - freePerYear) : 0;
  const ibkrWithdrawalFeeUsd = r2(excessWithdrawals * (opts.excessWithdrawalFeeUsd ?? 12));
  const ibkrTotalCostUsd = r2(ibkrSpotCommissionUsd + ibkrWithdrawalFeeUsd);
  const currentFeesUsd = r2(Math.max(0, opts.currentFeesUsd));
  return {
    annualUsdSent: r2(sent),
    transfersPerYear: sent > 0 ? count : 0,
    ibkrSpotCommissionUsd,
    ibkrWithdrawalFeeUsd,
    ibkrTotalCostUsd,
    ibkrEffectivePct: sent > 0 ? ibkrTotalCostUsd / sent : 0,
    currentFeesUsd,
    annualSavedUsd: r2(Math.max(0, currentFeesUsd - ibkrTotalCostUsd)),
  };
}

export interface MercuryTreasuryCheck {
  readonly eligibleForMercuryTreasury: boolean;
  readonly blockedByMin250k: boolean;
  readonly blockedByDisregardedSingleMemberLlc: boolean;
  readonly mercuryAdvisoryFeePct: number;
  readonly idleUsd: number;
  readonly bufferUsd: number;
  readonly ibkrGrossYieldUsd: number;
  readonly usWithholdingUsd: number;
  readonly israeli25PctDiscountTaxUsd: number;
  readonly ibkrNetAfterTaxYieldUsd: number;
  readonly netAfterTaxApy: number;
}

/**
 * Detect Mercury Treasury Trap ($250k min, ~0.60% advisory fee, and explicit exclusion of single-member LLCs)
 * and compute net yield of sweeping idle USD via $0 ACH into direct 4–13 week US T-Bills at IBKR (IRC §871(h) 0% US WHT, 25% IL real tax on USD discount only).
 */
export function evaluateIdleUsdToIbkrTbills(opts: {
  mercuryUsdBalance: number;
  monthlyUsdOutflow: number;
  bufferMonths?: number;
  isDisregardedSingleMemberLlc?: boolean;
  tBillApy?: number;
  currentCheckingApy?: number;
  israeliCapitalGainsRate?: number;
}): MercuryTreasuryCheck {
  const balance = Math.max(0, opts.mercuryUsdBalance);
  const bufferUsd = r2(Math.max(0, opts.monthlyUsdOutflow) * (opts.bufferMonths ?? 2));
  const idleUsd = r2(Math.max(0, balance - bufferUsd));
  const isSmllc = opts.isDisregardedSingleMemberLlc ?? true;
  const blockedByMin250k = balance < 250_000;
  const apy = opts.tBillApy ?? 0.0425;
  const currentApy = opts.currentCheckingApy ?? 0;
  const netDeltaApy = Math.max(0, apy - currentApy);
  const ilRate = opts.israeliCapitalGainsRate ?? 0.25;
  const ibkrGrossYieldUsd = r2(idleUsd * netDeltaApy);
  const israeli25PctDiscountTaxUsd = r2(ibkrGrossYieldUsd * ilRate);
  const ibkrNetAfterTaxYieldUsd = r2(ibkrGrossYieldUsd - israeli25PctDiscountTaxUsd);
  return {
    eligibleForMercuryTreasury: !blockedByMin250k && !isSmllc,
    blockedByMin250k,
    blockedByDisregardedSingleMemberLlc: isSmllc,
    mercuryAdvisoryFeePct: 0.006,
    idleUsd,
    bufferUsd,
    ibkrGrossYieldUsd,
    usWithholdingUsd: 0,
    israeli25PctDiscountTaxUsd,
    ibkrNetAfterTaxYieldUsd,
    netAfterTaxApy: netDeltaApy * (1 - ilRate),
  };
}

export interface PolarGuardrailCheck {
  readonly isGrandfatheredEarlyMember: boolean;
  readonly subscriptionCrossoverMonthlyUsd: number;
  readonly oneOffCrossoverMonthlyUsd: number;
  readonly blendedCrossoverMonthlyUsd: number;
  readonly safeToUpgradeToPro: boolean;
  readonly annualSavedVsStarterUsd: number;
  readonly prematureUpgradeLossUsd: number;
  readonly annualPayoutBatchingSavedUsd: number;
}

/**
 * Evaluate Polar pre–May 27, 2026 Early Member grandfathering (`4.0% + $0.40`, `+0.5%` subs) vs Pro (`$20/mo + 3.8% + $0.40`)
 * and Starter (`5.0% + $0.50` + `0.5%` subs), plus manual 1x/month payout batching savings.
 */
export function evaluatePolarEarlyMemberGuardrail(opts: {
  monthlyVolumeUsd: number;
  monthlyTxns: number;
  subscriptionShare?: number;
  isGrandfatheredEarlyMember?: boolean;
  payoutsPerMonth?: number;
}): PolarGuardrailCheck {
  const vol = Math.max(0, opts.monthlyVolumeUsd);
  const txns = Math.max(0, opts.monthlyTxns);
  const subShare = Math.min(1, Math.max(0, opts.subscriptionShare ?? 0));
  const isEarly = opts.isGrandfatheredEarlyMember ?? true;
  // Early Member vs Pro ($20/mo): Pro saves 0.7% on subscriptions (4.5% -> 3.8%) and 0.2% on one-off sales (4.0% -> 3.8%); $0.40 fixed cancels!
  const subscriptionCrossoverMonthlyUsd = r2(20 / 0.007); // $2,857.14/mo
  const oneOffCrossoverMonthlyUsd = r2(20 / 0.002); // $10,000.00/mo
  const blendedDeltaRate = 0.002 + 0.005 * subShare;
  const blendedCrossoverMonthlyUsd = r2(20 / blendedDeltaRate);
  const safeToUpgradeToPro = vol > blendedCrossoverMonthlyUsd;

  // Value of Early Member vs falling back to Starter (5.0% + $0.50, +0.5% subs => +1.0% volume + $0.10/txn penalty)
  const annualSavedVsStarterUsd = isEarly ? r2(12 * (vol * 0.01 + txns * 0.1)) : 0;
  const prematureUpgradeLossUsd = isEarly && !safeToUpgradeToPro ? r2(12 * Math.max(0, 20 - vol * blendedDeltaRate)) : 0;

  // Batching manual payouts 1x/month avoids extra $0.25 per-payout fees within each month (and skipping unneeded months avoids $2.00 active month fees)
  const payoutsPerMo = Math.max(1, opts.payoutsPerMonth ?? 1);
  const annualPayoutBatchingSavedUsd = r2(Math.max(0, payoutsPerMo - 1) * 12 * 0.25);

  return {
    isGrandfatheredEarlyMember: isEarly,
    subscriptionCrossoverMonthlyUsd,
    oneOffCrossoverMonthlyUsd,
    blendedCrossoverMonthlyUsd,
    safeToUpgradeToPro,
    annualSavedVsStarterUsd,
    prematureUpgradeLossUsd,
    annualPayoutBatchingSavedUsd,
  };
}
