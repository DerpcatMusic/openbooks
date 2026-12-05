// IAS 21 / ASC 830 / Bank of Israel Multi-Currency FX Lot Tracking, Period-End Revaluation & Intercompany Elimination Engine.
// Supports both FIFO and Weighted Average Cost (WAC) foreign-currency cash pools and worldwide intercompany elimination.

import { daysBetween } from "./accrual.ts";
import { group, plOf } from "./reports.ts";

const r2 = (n: number) => Math.round(n * 100) / 100 + 0;
const r6 = (n: number) => Math.round(n * 1e6) / 1e6 + 0;
const EPS = 1e-9;

export type FxLotMethod = "FIFO" | "WAC";

export interface FxCashMovement {
  id: string;
  date: string; // YYYY-MM-DD
  /** Foreign currency ISO code (e.g. "USD", "EUR"). Movements in `baseCurrency` are ignored (0 FX impact). */
  currency: string;
  /** Signed foreign-currency amount: > 0 inflow into cash pool, < 0 conversion/outflow from cash pool. */
  amount: number;
  /** Functional/base currency units per 1 unit of `currency` on `date` (e.g. BoI representative ILS/USD rate `S(t)` or actual bank FX rate). */
  rate: number;
  /** Optional account name (e.g. "Mercury USD", "Wise USD") when tracking separate per-account pools. */
  account?: string | undefined;
  desc?: string | undefined;
}

export interface FxOpenLot {
  lotId: string;
  date: string;
  currency: string;
  account?: string | undefined;
  originalAmountFx: number;
  remainingAmountFx: number;
  /** Functional/base currency per 1 unit of foreign currency at lot acquisition `S(t_0)`. */
  basisRate: number;
  /** Remaining functional/base book value (`remainingAmountFx * basisRate`). */
  bookValueBase: number;
}

export interface FxConsumedSlice {
  lotId: string;
  lotDate: string;
  amountFx: number;
  basisRate: number;
  actualRate: number;
  costBasisBase: number;
  proceedsBase: number;
  realizedGainLoss: number;
}

export interface FxSettlementRecord {
  txnId: string;
  date: string;
  currency: string;
  account?: string | undefined;
  /** Positive foreign-currency magnitude settled (`A_fx`). */
  amountFx: number;
  /** Actual conversion / transaction-date rate `S_actual(t_1)`. */
  actualRate: number;
  /** Effective basis rate `S_basis` across consumed FIFO lots or WAC pool. */
  basisRate: number;
  proceedsBase: number;
  costBasisBase: number;
  /** Exact Realized FX Gain/Loss = `A_fx * (S_actual(t_1) - S_basis)`. */
  realizedGainLoss: number;
  slices: FxConsumedSlice[];
  /** Portion of outflow that exceeded open positive pool balance (settled at `actualRate` with 0 realized FX). */
  uncoveredShortAmountFx: number;
}

export interface FxPoolSummary {
  poolKey: string;
  currency: string;
  account?: string | undefined;
  balanceFx: number;
  bookValueBase: number;
  /** Weighted book basis rate `S_book = bookValueBase / balanceFx` (0 when empty). */
  bookRate: number;
  realizedGainLoss: number;
  openLots: FxOpenLot[];
}

export interface FxLotEngineOptions {
  method?: FxLotMethod | undefined;
  /** Functional/reporting currency (default `"ILS"`). */
  baseCurrency?: string | undefined;
  /** Partition pools by `(account, currency)` rather than pooling all accounts of the same `currency` together (default `false`). */
  byAccount?: boolean | undefined;
}

export interface FxLotLedgerResult {
  method: FxLotMethod;
  baseCurrency: string;
  pools: FxPoolSummary[];
  openLots: FxOpenLot[];
  settlements: FxSettlementRecord[];
  totalRealizedGainLoss: number;
}

interface InternalLot {
  lotId: string;
  date: string;
  currency: string;
  account?: string | undefined;
  originalAmountFx: number;
  remainingAmountFx: number;
  basisRate: number;
}

/**
 * Tracks foreign-currency cash inflows and conversions/outflows under either **FIFO** or **Weighted Average Cost (WAC)**.
 * Computes exact realized FX gain/loss `A_fx * (S_actual(t_1) - S_basis)` on every conversion or foreign-currency expenditure.
 */
export function trackFxLots(movements: readonly FxCashMovement[], opts: FxLotEngineOptions = {}): FxLotLedgerResult {
  const method: FxLotMethod = opts.method ?? "FIFO";
  const baseCurrency = opts.baseCurrency ?? "ILS";
  const byAccount = opts.byAccount ?? false;

  // Stable chronological order
  const sorted = movements
    .map((m, idx) => ({ m, idx }))
    .sort((a, b) => a.m.date.localeCompare(b.m.date) || a.idx - b.idx)
    .map((x) => x.m);

  const settlements: FxSettlementRecord[] = [];
  const fifoQueues = new Map<string, InternalLot[]>();
  const wacPools = new Map<
    string,
    { currency: string; account?: string | undefined; balanceFx: number; bookValueBase: number; lastDate: string; realized: number }
  >();
  const fifoMeta = new Map<string, { currency: string; account?: string | undefined; realized: number }>();

  for (const mov of sorted) {
    if (!mov.currency || mov.currency === baseCurrency || Math.abs(mov.amount) <= EPS) continue;
    if (!Number.isFinite(mov.rate) || mov.rate <= 0) {
      throw new RangeError(`Invalid FX rate ${mov.rate} on movement ${mov.id} (${mov.currency} on ${mov.date})`);
    }
    const key = byAccount ? `${mov.account ?? ""}|${mov.currency}` : mov.currency;

    if (method === "FIFO") {
      let queue = fifoQueues.get(key);
      if (!queue) {
        queue = [];
        fifoQueues.set(key, queue);
      }
      let meta = fifoMeta.get(key);
      if (!meta) {
        meta = { currency: mov.currency, ...(byAccount ? { account: mov.account } : {}), realized: 0 };
        fifoMeta.set(key, meta);
      }

      if (mov.amount > 0) {
        queue.push({
          lotId: mov.id,
          date: mov.date,
          currency: mov.currency,
          ...(byAccount ? { account: mov.account } : {}),
          originalAmountFx: mov.amount,
          remainingAmountFx: mov.amount,
          basisRate: mov.rate,
        });
      } else {
        let toConsume = -mov.amount;
        const totalOutFx = toConsume;
        const slices: FxConsumedSlice[] = [];
        let costBasisBase = 0;
        let proceedsBase = 0;
        let realizedSum = 0;

        while (toConsume > EPS && queue.length > 0) {
          const head = queue[0]!;
          const take = Math.min(head.remainingAmountFx, toConsume);
          const sliceCost = take * head.basisRate;
          const sliceProceeds = take * mov.rate;
          const sliceGain = take * (mov.rate - head.basisRate);

          slices.push({
            lotId: head.lotId,
            lotDate: head.date,
            amountFx: r2(take),
            basisRate: r6(head.basisRate),
            actualRate: r6(mov.rate),
            costBasisBase: r2(sliceCost),
            proceedsBase: r2(sliceProceeds),
            realizedGainLoss: r2(sliceGain),
          });

          costBasisBase += sliceCost;
          proceedsBase += sliceProceeds;
          realizedSum += sliceGain;
          head.remainingAmountFx -= take;
          toConsume -= take;

          if (head.remainingAmountFx <= EPS) queue.shift();
        }

        const uncovered = toConsume > EPS ? toConsume : 0;
        if (uncovered > 0) {
          costBasisBase += uncovered * mov.rate;
          proceedsBase += uncovered * mov.rate;
        }

        const effectiveBasis = totalOutFx > 0 ? costBasisBase / totalOutFx : mov.rate;
        meta.realized += realizedSum;

        settlements.push({
          txnId: mov.id,
          date: mov.date,
          currency: mov.currency,
          ...(byAccount ? { account: mov.account } : {}),
          amountFx: r2(totalOutFx),
          actualRate: r6(mov.rate),
          basisRate: r6(effectiveBasis),
          proceedsBase: r2(proceedsBase),
          costBasisBase: r2(costBasisBase),
          realizedGainLoss: r2(realizedSum),
          slices,
          uncoveredShortAmountFx: r2(uncovered),
        });
      }
    } else {
      // Weighted Average Cost (WAC)
      let pool = wacPools.get(key);
      if (!pool) {
        pool = {
          currency: mov.currency,
          ...(byAccount ? { account: mov.account } : {}),
          balanceFx: 0,
          bookValueBase: 0,
          lastDate: mov.date,
          realized: 0,
        };
        wacPools.set(key, pool);
      }

      if (mov.amount > 0) {
        pool.balanceFx += mov.amount;
        pool.bookValueBase += mov.amount * mov.rate;
        pool.lastDate = mov.date;
      } else {
        const totalOutFx = -mov.amount;
        const covered = Math.min(pool.balanceFx, totalOutFx);
        const uncovered = Math.max(0, totalOutFx - covered);
        const avgRate = pool.balanceFx > EPS ? pool.bookValueBase / pool.balanceFx : mov.rate;

        const coveredCost = covered * avgRate;
        const coveredProceeds = covered * mov.rate;
        const gain = covered * (mov.rate - avgRate);

        pool.balanceFx = Math.max(0, pool.balanceFx - covered);
        pool.bookValueBase = pool.balanceFx <= EPS ? 0 : Math.max(0, pool.bookValueBase - coveredCost);
        pool.realized += gain;

        const totalCost = coveredCost + uncovered * mov.rate;
        const totalProceeds = coveredProceeds + uncovered * mov.rate;
        const effectiveBasis = totalOutFx > 0 ? totalCost / totalOutFx : mov.rate;

        const slices: FxConsumedSlice[] =
          covered > EPS
            ? [
                {
                  lotId: `wac:${key}`,
                  lotDate: pool.lastDate,
                  amountFx: r2(covered),
                  basisRate: r6(avgRate),
                  actualRate: r6(mov.rate),
                  costBasisBase: r2(coveredCost),
                  proceedsBase: r2(coveredProceeds),
                  realizedGainLoss: r2(gain),
                },
              ]
            : [];

        settlements.push({
          txnId: mov.id,
          date: mov.date,
          currency: mov.currency,
          ...(byAccount ? { account: mov.account } : {}),
          amountFx: r2(totalOutFx),
          actualRate: r6(mov.rate),
          basisRate: r6(effectiveBasis),
          proceedsBase: r2(totalProceeds),
          costBasisBase: r2(totalCost),
          realizedGainLoss: r2(gain),
          slices,
          uncoveredShortAmountFx: r2(uncovered),
        });
      }
    }
  }

  const pools: FxPoolSummary[] = [];
  const allOpenLots: FxOpenLot[] = [];

  if (method === "FIFO") {
    for (const [poolKey, queue] of fifoQueues) {
      const meta = fifoMeta.get(poolKey)!;
      const openLots: FxOpenLot[] = queue
        .filter((l) => l.remainingAmountFx > EPS)
        .map((l) => ({
          lotId: l.lotId,
          date: l.date,
          currency: l.currency,
          ...(l.account !== undefined ? { account: l.account } : {}),
          originalAmountFx: r2(l.originalAmountFx),
          remainingAmountFx: r2(l.remainingAmountFx),
          basisRate: r6(l.basisRate),
          bookValueBase: r2(l.remainingAmountFx * l.basisRate),
        }));
      allOpenLots.push(...openLots);
      const balanceFx = queue.reduce((s, l) => s + l.remainingAmountFx, 0);
      const bookValueBase = queue.reduce((s, l) => s + l.remainingAmountFx * l.basisRate, 0);
      pools.push({
        poolKey,
        currency: meta.currency,
        ...(meta.account !== undefined ? { account: meta.account } : {}),
        balanceFx: r2(balanceFx),
        bookValueBase: r2(bookValueBase),
        bookRate: balanceFx > EPS ? r6(bookValueBase / balanceFx) : 0,
        realizedGainLoss: r2(meta.realized),
        openLots,
      });
    }
  } else {
    for (const [poolKey, p] of wacPools) {
      const avgRate = p.balanceFx > EPS ? p.bookValueBase / p.balanceFx : 0;
      const openLots: FxOpenLot[] =
        p.balanceFx > EPS
          ? [
              {
                lotId: `wac:${poolKey}`,
                date: p.lastDate,
                currency: p.currency,
                ...(p.account !== undefined ? { account: p.account } : {}),
                originalAmountFx: r2(p.balanceFx),
                remainingAmountFx: r2(p.balanceFx),
                basisRate: r6(avgRate),
                bookValueBase: r2(p.bookValueBase),
              },
            ]
          : [];
      allOpenLots.push(...openLots);
      pools.push({
        poolKey,
        currency: p.currency,
        ...(p.account !== undefined ? { account: p.account } : {}),
        balanceFx: r2(p.balanceFx),
        bookValueBase: r2(p.bookValueBase),
        bookRate: r6(avgRate),
        realizedGainLoss: r2(p.realized),
        openLots,
      });
    }
  }

  const totalRealizedGainLoss = r2(pools.reduce((s, p) => s + p.realizedGainLoss, 0));

  return {
    method,
    baseCurrency,
    pools,
    openLots: allOpenLots,
    settlements,
    totalRealizedGainLoss,
  };
}

// ---------- IAS 21 / ASC 830 Period-End Monetary Revaluation ----------

export interface OpenMonetaryPosition {
  id: string;
  currency: string;
  /** Signed foreign-currency monetary balance (> 0 asset such as USD cash/AR; < 0 monetary liability such as USD AP/debt). */
  balanceFx: number;
  /** Carrying functional/base rate `S_book`. */
  bookRate: number;
  account?: string | undefined;
}

export interface RevaluedMonetaryPosition {
  id: string;
  currency: string;
  account?: string | undefined;
  balanceFx: number;
  bookRate: number;
  closingRate: number;
  carryingBookBase: number;
  revaluedClosingBase: number;
  /** IAS 21 Unrealized FX Gain/Loss = `Balance_fx * (S_BoI(t_end) - S_book)`. */
  unrealizedGainLoss: number;
}

export interface FxRevaluationResult {
  asOfDate: string;
  baseCurrency: string;
  positions: RevaluedMonetaryPosition[];
  missingCurrencies: string[];
  totalCarryingBookBase: number;
  totalRevaluedClosingBase: number;
  totalUnrealizedGainLoss: number;
}

export type ClosingRateSource = Readonly<Record<string, number>> | ((currency: string, asOfDate: string) => number | null);

/**
 * Computes period-end IAS 21 / ASC 830 Unrealized FX Gain/Loss on open foreign-currency monetary balances
 * (either directly from `FxLotLedgerResult` or explicit `OpenMonetaryPosition[]`):
 * `UnrealizedFX = Balance_fx * (S_BoI(t_end) - S_book)`.
 * Automatically handles both monetary assets (`Balance_fx > 0`) and monetary liabilities (`Balance_fx < 0`).
 */
export function revalueOpenMonetaryBalances(
  source: FxLotLedgerResult | readonly OpenMonetaryPosition[],
  closingRates: ClosingRateSource,
  asOfDate: string,
  baseCurrency = "ILS",
): FxRevaluationResult {
  const rawPositions: OpenMonetaryPosition[] = Array.isArray(source)
    ? source
    : (source as FxLotLedgerResult).pools
        .filter((p) => Math.abs(p.balanceFx) > EPS)
        .map((p) => ({
          id: p.poolKey,
          currency: p.currency,
          balanceFx: p.balanceFx,
          bookRate: p.bookRate,
          ...(p.account !== undefined ? { account: p.account } : {}),
        }));

  const resolveRate = (currency: string): number | null => {
    if (currency === baseCurrency) return 1;
    if (typeof closingRates === "function") return closingRates(currency, asOfDate);
    const r = closingRates[currency];
    return typeof r === "number" && Number.isFinite(r) && r > 0 ? r : null;
  };

  const positions: RevaluedMonetaryPosition[] = [];
  const missing = new Set<string>();

  for (const pos of rawPositions) {
    if (Math.abs(pos.balanceFx) <= EPS || pos.currency === baseCurrency) continue;
    const closeRate = resolveRate(pos.currency);
    if (closeRate === null || !Number.isFinite(closeRate) || closeRate <= 0) {
      missing.add(pos.currency);
      continue;
    }
    const bookBase = pos.balanceFx * pos.bookRate;
    const closeBase = pos.balanceFx * closeRate;
    const unrealized = pos.balanceFx * (closeRate - pos.bookRate);
    positions.push({
      id: pos.id,
      currency: pos.currency,
      ...(pos.account !== undefined ? { account: pos.account } : {}),
      balanceFx: r2(pos.balanceFx),
      bookRate: r6(pos.bookRate),
      closingRate: r6(closeRate),
      carryingBookBase: r2(bookBase),
      revaluedClosingBase: r2(closeBase),
      unrealizedGainLoss: r2(unrealized),
    });
  }

  return {
    asOfDate,
    baseCurrency,
    positions,
    missingCurrencies: [...missing].sort(),
    totalCarryingBookBase: r2(positions.reduce((s, p) => s + p.carryingBookBase, 0)),
    totalRevaluedClosingBase: r2(positions.reduce((s, p) => s + p.revaluedClosingBase, 0)),
    totalUnrealizedGainLoss: r2(positions.reduce((s, p) => s + p.unrealizedGainLoss, 0)),
  };
}

// ---------- Worldwide Intercompany & Owner Transfer Elimination ----------

export interface WorldwideLedgerRow {
  entity: string;
  id: string;
  date: string;
  amount: number;
  currency: string;
  category: string;
  account: string;
  desc?: string | undefined;
  tags?: readonly string[] | undefined;
  /** Optional counterparty entity id when explicitly linked as an intercompany invoice/service/draw. */
  counterpartyEntity?: string | undefined;
}

export interface IntercompanyEliminationOptions {
  /** Target consolidated reporting currency (default `"ILS"`). */
  baseCurrency?: string | undefined;
  /** FX converter returning units of `baseCurrency` per 1 unit of `currency` on `date`. */
  fx: (date: string, currency: string) => number;
  /** Confirmed transfer pairs (`out: "${entity}/${id}"`, `in: "${entity}/${id}"`) from `transfers.ts`. */
  confirmedPairs?: readonly { out: string; in: string }[] | undefined;
  /** Tag IDs marking related-party / intercompany transactions (e.g. Form 5472 Part V tags). */
  intercompanyTagIds?: readonly string[] | undefined;
  /** Auto-match unlinked cross-entity opposite-sign movements (`equity:*`, `own:*`, `transfer:*`) within `windowDays` (default `true`). */
  autoMatchOwnerDraws?: boolean | undefined;
  windowDays?: number | undefined;
  fxTolerance?: number | undefined;
}

export interface EliminatedIntercompanyPair {
  outRef: string;
  inRef: string;
  outDate: string;
  inDate: string;
  outBaseAmount: number; // positive magnitude leaving sender in baseCurrency
  inBaseAmount: number; // positive magnitude arriving at receiver in baseCurrency
  /** Wire / FX spread lost in transit (`Math.max(0, outBaseAmount - inBaseAmount)`), preserved as consolidated bank/FX fee. */
  transitFeeOrFxSpreadBase: number;
  reason: "confirmed-pair" | "intercompany-category" | "related-party-tag" | "auto-matched-draw";
}

export interface IntercompanyEliminationResult {
  baseCurrency: string;
  retainedRows: (WorldwideLedgerRow & { baseAmount: number })[];
  eliminatedRows: (WorldwideLedgerRow & { baseAmount: number; eliminationReason: string })[];
  matchedPairs: EliminatedIntercompanyPair[];
  /** Standalone owner contributions/distributions with only one leg in the supplied entity set (still excluded from P&L). */
  unpairedIntercompanyOrEquityRows: (WorldwideLedgerRow & { baseAmount: number })[];
  consolidated: {
    revenue: number;
    cogs: number;
    opex: number;
    otherIncome: number;
    /** Explicit wire / FX spread incurred across intercompany transfers (`outBase - inBase`). */
    intercompanyTransferFees: number;
    netIncome: number;
    eliminatedGrossVolumeBase: number;
  };
}

const INTERCOMPANY_CAT_RE = /^(intercompany:|transfer:intercompany|revenue:intercompany|expense:intercompany|cogs:intercompany)/i;
const OWNER_MOVEMENT_GROUPS = new Set(["equity", "own", "transfer"]);

/**
 * Eliminates intercompany transactions, cross-border owner draws/contributions (e.g. US LLC -> Israeli personal/osek bank),
 * and intercompany billings so worldwide consolidated views never double-count revenue, expense, or cash movements.
 * Any wire/FX spread between a paired outflow and inflow (`outBase - inBase > 0`) is surfaced transparently as `intercompanyTransferFees`.
 */
export function eliminateIntercompany(rows: readonly WorldwideLedgerRow[], opts: IntercompanyEliminationOptions): IntercompanyEliminationResult {
  const baseCurrency = opts.baseCurrency ?? "ILS";
  const tagSet = new Set(opts.intercompanyTagIds ?? []);
  const windowDays = opts.windowDays ?? 5;
  const fxTolerance = opts.fxTolerance ?? 0.04;

  const converted = rows.map((r) => {
    const rate = r.currency === baseCurrency ? 1 : opts.fx(r.date, r.currency);
    const safeRate = Number.isFinite(rate) && rate > 0 ? rate : 1;
    return { ...r, ref: `${r.entity}/${r.id}`, baseAmount: r2(r.amount * safeRate) };
  });

  const byRef = new Map(converted.map((r) => [r.ref, r]));
  const eliminatedReason = new Map<string, string>();
  const matchedPairs: EliminatedIntercompanyPair[] = [];

  // 1. Explicit confirmed pairs from `transfers.ts`
  for (const pair of opts.confirmedPairs ?? []) {
    const outRow = byRef.get(pair.out);
    const inRow = byRef.get(pair.in);
    if (outRow && inRow && !eliminatedReason.has(outRow.ref) && !eliminatedReason.has(inRow.ref)) {
      eliminatedReason.set(outRow.ref, "confirmed-pair");
      eliminatedReason.set(inRow.ref, "confirmed-pair");
      const outMag = Math.abs(outRow.baseAmount);
      const inMag = Math.abs(inRow.baseAmount);
      matchedPairs.push({
        outRef: outRow.ref,
        inRef: inRow.ref,
        outDate: outRow.date,
        inDate: inRow.date,
        outBaseAmount: r2(outMag),
        inBaseAmount: r2(inMag),
        transitFeeOrFxSpreadBase: r2(Math.max(0, outMag - inMag)),
        reason: "confirmed-pair",
      });
    }
  }

  // 2. Explicit intercompany P&L / transfer categories or counterpartyEntity links or relatedParty tags between entities in the set
  const entitiesInScope = new Set(converted.map((r) => r.entity));
  const icCandidates = converted.filter(
    (r) =>
      !eliminatedReason.has(r.ref) &&
      (INTERCOMPANY_CAT_RE.test(r.category) ||
        (r.counterpartyEntity !== undefined && entitiesInScope.has(r.counterpartyEntity)) ||
        (r.tags ?? []).some((t) => tagSet.has(t))),
  );

  // Pair opposite-sign intercompany candidates across distinct entities first
  const icOuts = icCandidates.filter((r) => r.baseAmount < 0);
  const icIns = icCandidates.filter((r) => r.baseAmount > 0);
  for (const out of icOuts) {
    if (eliminatedReason.has(out.ref)) continue;
    const match = icIns.find(
      (inn) =>
        !eliminatedReason.has(inn.ref) &&
        inn.entity !== out.entity &&
        Math.abs(daysBetween(out.date, inn.date)) <= Math.max(windowDays, 10) &&
        Math.abs(Math.abs(out.baseAmount) - Math.abs(inn.baseAmount)) / Math.max(1, Math.abs(out.baseAmount)) <= fxTolerance,
    );
    const reason = (out.tags ?? []).some((t) => tagSet.has(t)) ? "related-party-tag" : "intercompany-category";
    eliminatedReason.set(out.ref, reason);
    if (match) {
      eliminatedReason.set(match.ref, reason);
      const outMag = Math.abs(out.baseAmount);
      const inMag = Math.abs(match.baseAmount);
      matchedPairs.push({
        outRef: out.ref,
        inRef: match.ref,
        outDate: out.date,
        inDate: match.date,
        outBaseAmount: r2(outMag),
        inBaseAmount: r2(inMag),
        transitFeeOrFxSpreadBase: r2(Math.max(0, outMag - inMag)),
        reason,
      });
    }
  }
  for (const rem of icCandidates) {
    if (!eliminatedReason.has(rem.ref)) {
      const reason = (rem.tags ?? []).some((t) => tagSet.has(t)) ? "related-party-tag" : "intercompany-category";
      eliminatedReason.set(rem.ref, reason);
    }
  }

  // 3. Auto-match cross-entity owner draws/contributions (`equity:*`, `own:*`, `transfer:*`) within window
  if (opts.autoMatchOwnerDraws ?? true) {
    const drawOuts = converted.filter((r) => !eliminatedReason.has(r.ref) && r.baseAmount < 0 && OWNER_MOVEMENT_GROUPS.has(group(r.category)));
    const drawIns = converted.filter((r) => !eliminatedReason.has(r.ref) && r.baseAmount > 0 && OWNER_MOVEMENT_GROUPS.has(group(r.category)));

    for (const out of drawOuts) {
      if (eliminatedReason.has(out.ref)) continue;
      let best: (typeof drawIns)[number] | null = null;
      let bestScore = Infinity;
      for (const inn of drawIns) {
        if (eliminatedReason.has(inn.ref) || inn.entity === out.entity) continue;
        const gap = Math.abs(daysBetween(out.date, inn.date));
        if (gap > windowDays) continue;
        const outMag = Math.abs(out.baseAmount);
        const inMag = Math.abs(inn.baseAmount);
        const diff = Math.abs(outMag - inMag) / Math.max(1, outMag);
        if (diff <= fxTolerance) {
          const score = diff * 100 + gap;
          if (score < bestScore) {
            bestScore = score;
            best = inn;
          }
        }
      }
      if (best) {
        eliminatedReason.set(out.ref, "auto-matched-draw");
        eliminatedReason.set(best.ref, "auto-matched-draw");
        const outMag = Math.abs(out.baseAmount);
        const inMag = Math.abs(best.baseAmount);
        matchedPairs.push({
          outRef: out.ref,
          inRef: best.ref,
          outDate: out.date,
          inDate: best.date,
          outBaseAmount: r2(outMag),
          inBaseAmount: r2(inMag),
          transitFeeOrFxSpreadBase: r2(Math.max(0, outMag - inMag)),
          reason: "auto-matched-draw",
        });
      }
    }
  }

  const retainedRows: (WorldwideLedgerRow & { baseAmount: number })[] = [];
  const eliminatedRows: (WorldwideLedgerRow & { baseAmount: number; eliminationReason: string })[] = [];
  const unpairedIntercompanyOrEquityRows: (WorldwideLedgerRow & { baseAmount: number })[] = [];

  let revenue = 0;
  let cogs = 0;
  let opex = 0;
  let otherIncome = 0;

  for (const r of converted) {
    const { ref: _ref, ...clean } = r;
    const reason = eliminatedReason.get(r.ref);
    if (reason) {
      eliminatedRows.push({ ...clean, eliminationReason: reason });
      continue;
    }
    if (OWNER_MOVEMENT_GROUPS.has(group(r.category))) {
      unpairedIntercompanyOrEquityRows.push(clean);
      retainedRows.push(clean);
      continue;
    }
    retainedRows.push(clean);
    const line = plOf(r.category);
    if (line === "revenue") revenue += r.baseAmount;
    else if (line === "cogs") cogs -= r.baseAmount;
    else if (line === "expense") opex -= r.baseAmount;
    else if (line === "other") otherIncome += r.baseAmount;
  }

  const intercompanyTransferFees = r2(matchedPairs.reduce((s, p) => s + p.transitFeeOrFxSpreadBase, 0));
  const eliminatedGrossVolumeBase = r2(eliminatedRows.reduce((s, r) => s + Math.abs(r.baseAmount), 0));
  const netIncome = r2(revenue + otherIncome - cogs - opex - intercompanyTransferFees);

  return {
    baseCurrency,
    retainedRows,
    eliminatedRows,
    matchedPairs,
    unpairedIntercompanyOrEquityRows,
    consolidated: {
      revenue: r2(revenue),
      cogs: r2(cogs),
      opex: r2(opex),
      otherIncome: r2(otherIncome),
      intercompanyTransferFees,
      netIncome,
      eliminatedGrossVolumeBase,
    },
  };
}
