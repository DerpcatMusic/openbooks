// Cross-Rail Payout Provenance Graph & Hamilton Integer Minor-Unit Attribution Engine.
// Deterministically links every revenue dollar/shekel across:
//   Origin (Polar.sh MoR · Stripe Direct · ASCAP · Too Lost · Symphonic · Bandcamp)
//   -> Payout Batch (po_... / transaction_id / Tipalti / PayPal)
//   -> US Bank (Mercury Checking ••3295 via 15-digit NACHA traceId / Fedwire IMAD / "POLAR" descriptor)
//   -> FX Bridge (Wise P.../TRANSFER-... or IBKR Spot USD.ILS)
//   -> Israeli Bank (One Zero / Hapoalim / Leumi / Mizrahi / Discount via MASAV / OB-... token)
import type { TransferMatch, TransferRow } from "./transfers.ts";
import { detectMergedTransfers, evidence, refOf, transferGap, transferJourneys, type TransfersDoc } from "./transfers.ts";

const CURRENCY_DECIMALS: Readonly<Record<string, number>> = {
  JPY: 0,
  KRW: 0,
  VND: 0,
  CLP: 0,
  ISK: 0,
  KWD: 3,
  BHD: 3,
  OMR: 3,
  JOD: 3,
  TND: 3,
};
export const currencyScale = (currency: string): number => 10 ** (CURRENCY_DECIMALS[currency.toUpperCase()] ?? 2);

export type ProvenanceConfidenceTier = 1 | 2 | 3;

export interface HamiltonItemInput {
  id: string;
  label: string;
  grossMinor: number;
  feeMinor?: number;
}

export interface HamiltonAllocatedItem {
  id: string;
  label: string;
  grossMinor: number;
  originFeeMinor: number;
  netBeforeBridgeMinor: number;
  bridgeFeeAllocatedMinor: number;
  landedMinor: number;
  shareBps: number;
}

export interface ProvenanceLegSummary {
  outRef: string;
  inRef: string;
  outAccount: string;
  inAccount: string;
  outDate: string;
  inDate: string;
  outAmount: number;
  outCurrency: string;
  inAmount: number;
  inCurrency: string;
  impliedFeeInTarget: number;
  tier: ProvenanceConfidenceTier;
  matchedBy: string;
}

export interface ProvenanceJourneySummary {
  id: string;
  originAccount: string;
  destinationAccount: string;
  startDate: string;
  endDate: string;
  originCurrency: string;
  destinationCurrency: string;
  originAmount: number;
  landedAmount: number;
  totalImpliedLeakageInDest: number;
  retentionPct: number;
  /** True when the FX rate for a cross-currency journey was unavailable, so leakage/retention could not be computed. */
  missingFx?: boolean;
  minTier: ProvenanceConfidenceTier;
  maxTier: ProvenanceConfidenceTier;
  suggestedMemoToken: string;
  legs: ProvenanceLegSummary[];
  allocations?: HamiltonAllocatedItem[];
}

/**
 * Hamilton (Largest-Remainder) integer minor-unit pro-rata allocator.
 * Guarantees `sum(landedMinor) === totalLandedMinor` and `sum(bridgeFeeAllocatedMinor) === totalBridgeFeeMinor`
 * with zero floating-point penny/agora drift across batched orders (e.g. 50 BUFFR orders inside 1 Polar -> Mercury -> Wise -> ILS sweep).
 */
export function allocateHamiltonMinorUnits(items: readonly HamiltonItemInput[], totalLandedMinor: number, totalBridgeFeeMinor = 0): HamiltonAllocatedItem[] {
  if (!items.length) return [];
  const nets = items.map((it) => Math.max(0, Math.round(it.grossMinor) - Math.round(it.feeMinor ?? 0)));
  const totalNet = nets.reduce((s, n) => s + n, 0);
  if (totalNet <= 0) {
    return items.map((it) => ({
      id: it.id,
      label: it.label,
      grossMinor: Math.round(it.grossMinor),
      originFeeMinor: Math.round(it.feeMinor ?? 0),
      netBeforeBridgeMinor: 0,
      bridgeFeeAllocatedMinor: 0,
      landedMinor: 0,
      shareBps: 0,
    }));
  }

  const splitExact = (poolMinor: number): number[] => {
    const sign = poolMinor < 0 ? -1 : 1;
    const absPool = Math.abs(Math.round(poolMinor));
    const quotas = nets.map((n, idx) => {
      const num = n * absPool;
      const floor = Math.floor(num / totalNet);
      const rem = num - floor * totalNet;
      return { idx, floor, rem, id: items[idx]!.id };
    });
    let remUnits = absPool - quotas.reduce((s, q) => s + q.floor, 0);
    const ranked = [...quotas].sort((a, b) => b.rem - a.rem || a.id.localeCompare(b.id));
    for (let k = 0; k < remUnits && k < ranked.length; k++) {
      ranked[k]!.floor += 1;
    }
    const byIdx = new Array<number>(items.length).fill(0);
    for (const q of quotas) byIdx[q.idx] = q.floor * sign;
    return byIdx;
  };

  const landed = splitExact(totalLandedMinor);
  const bridgeFees = splitExact(totalBridgeFeeMinor);

  return items.map((it, idx) => ({
    id: it.id,
    label: it.label,
    grossMinor: Math.round(it.grossMinor),
    originFeeMinor: Math.round(it.feeMinor ?? 0),
    netBeforeBridgeMinor: nets[idx]!,
    bridgeFeeAllocatedMinor: bridgeFees[idx]!,
    landedMinor: landed[idx]!,
    shareBps: Math.round((nets[idx]! * 10_000) / totalNet),
  }));
}

function describeTierMatch(m: TransferMatch): { tier: ProvenanceConfidenceTier; matchedBy: string } {
  const oL = m.out.link;
  const iL = m.in.link;
  if (m.evidence >= 3) {
    if (oL?.traceId || iL?.traceId) return { tier: 3, matchedBy: `traceId:${oL?.traceId ?? iL?.traceId}` };
    if (oL?.uetr || iL?.uetr) return { tier: 3, matchedBy: `uetr:${oL?.uetr ?? iL?.uetr}` };
    if (oL?.payoutId || iL?.payoutId) return { tier: 3, matchedBy: `payoutId:${oL?.payoutId ?? iL?.payoutId}` };
    if (oL?.transferId || iL?.transferId) return { tier: 3, matchedBy: `transferId:${oL?.transferId ?? iL?.transferId}` };
    return { tier: 3, matchedBy: "clearinghouse_id" };
  }
  if (m.evidence === 2) {
    if (oL?.partnerRef || iL?.partnerRef) return { tier: 2, matchedBy: `partnerRef:${oL?.partnerRef ?? iL?.partnerRef}` };
    if (oL?.ref || iL?.ref) return { tier: 2, matchedBy: `ref:${oL?.ref ?? iL?.ref}` };
    if (oL?.to) return { tier: 2, matchedBy: `exact_converted:${oL.to.amount}_${oL.to.currency}` };
    return { tier: 2, matchedBy: "reference_match" };
  }
  if (m.evidence === 1 && (oL?.descriptor || iL?.descriptor)) return { tier: 1, matchedBy: `descriptor:${oL?.descriptor ?? iL?.descriptor}` };
  return { tier: 1, matchedBy: m.evidence === 1 ? "counterparty_window" : "amount_date_window" };
}

/** Generate a deterministic 12-char alphanumeric MASAV/ACH-safe correlation token (`OB-YYMMDD-XXXX`). */
export function buildProvenanceMemoToken(dateIso: string, seedId: string): string {
  const compactDate = dateIso.replace(/-/g, "").slice(2, 8) || "260101";
  let h = 2166136261;
  for (let i = 0; i < seedId.length; i++) {
    h ^= seedId.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  const suffix = (h >>> 0).toString(36).toUpperCase().padStart(4, "0").slice(0, 4);
  return `OB-${compactDate}-${suffix}`;
}

/**
 * Trace end-to-end cross-rail journeys across all entities' `TransferRow`s (confirmed pairs + auto-detected open legs).
 */
export function traceCrossRailProvenance(
  rows: readonly TransferRow[],
  decided: readonly TransfersDoc[],
  opt: {
    convert?: (amount: number, from: string, to: string, date: string) => number | null;
    batchItemsByPayoutRowRef?: ReadonlyMap<string, readonly HamiltonItemInput[]>;
  } = {},
): ProvenanceJourneySummary[] {
  const byRef = new Map(rows.map((r) => [refOf(r), r]));
  const confirmedMatches: TransferMatch[] = [];
  const seenPairs = new Set<string>();

  for (const doc of decided) {
    for (const p of doc.confirmed ?? []) {
      const k = `${p.out}|${p.in}`;
      if (seenPairs.has(k)) continue;
      const o = byRef.get(p.out);
      const i = byRef.get(p.in);
      if (!o || !i) continue;
      seenPairs.add(k);
      const conv = o.currency === i.currency ? Math.abs(o.amount) : (opt.convert?.(Math.abs(o.amount), o.currency, i.currency, o.date) ?? null);
      const scale = currencyScale(i.currency);
      const fee = conv !== null && conv > i.amount + 1 / scale ? Math.round((conv - i.amount) * scale) / scale : 0;
      const diff = conv !== null && i.amount > 0 ? Math.abs(conv - i.amount) / i.amount : 0;
      const gap = transferGap(o, i);
      confirmedMatches.push({ out: o, in: i, gap, diff, fee, evidence: evidence(o, i) });
    }
  }

  const auto = detectMergedTransfers(rows, decided, { convert: opt.convert }).matches;
  const allMatches = [...confirmedMatches, ...auto];
  const journeys = transferJourneys(allMatches, 7, 0.03);

  return journeys.map((legs, idx) => {
    const first = legs[0]!.out;
    const last = legs.at(-1)!.in;
    const originAmt = Math.abs(first.amount);
    const landedAmt = last.amount;
    const expectedInDest = first.currency === last.currency ? originAmt : (opt.convert?.(originAmt, first.currency, last.currency, first.date) ?? null);
    const missingFx = expectedInDest === null;
    const destScale = currencyScale(last.currency);
    const totalLeak = missingFx ? 0 : Math.max(0, Math.round((expectedInDest - landedAmt) * destScale) / destScale);
    const retentionPct = missingFx ? 0 : expectedInDest > 0 ? Math.min(100, Math.round((landedAmt / expectedInDest) * 10_000) / 100) : 100;

    const legSummaries: ProvenanceLegSummary[] = legs.map((m) => {
      const { tier, matchedBy } = describeTierMatch(m);
      return {
        outRef: refOf(m.out),
        inRef: refOf(m.in),
        outAccount: m.out.account,
        inAccount: m.in.account,
        outDate: m.out.date,
        inDate: m.in.date,
        outAmount: Math.abs(m.out.amount),
        outCurrency: m.out.currency,
        inAmount: m.in.amount,
        inCurrency: m.in.currency,
        impliedFeeInTarget: m.fee,
        tier,
        matchedBy,
      };
    });

    const tiers = legSummaries.map((l) => l.tier);
    const minTier = Math.min(...tiers) as ProvenanceConfidenceTier;
    const maxTier = Math.max(...tiers) as ProvenanceConfidenceTier;
    const existingToken =
      legs.map((l) => l.out.link?.partnerRef ?? l.in.link?.partnerRef ?? l.out.link?.traceId ?? l.in.link?.traceId).find(Boolean) ??
      buildProvenanceMemoToken(first.date, `${refOf(first)}->${refOf(last)}`);

    const batchItems = opt.batchItemsByPayoutRowRef?.get(refOf(first));
    const allocations = batchItems?.length
      ? allocateHamiltonMinorUnits(batchItems, Math.round(landedAmt * destScale), Math.round(totalLeak * destScale))
      : undefined;

    return {
      id: `journey-${idx + 1}-${first.id}`,
      originAccount: first.account,
      destinationAccount: last.account,
      startDate: first.date,
      endDate: last.date,
      originCurrency: first.currency,
      destinationCurrency: last.currency,
      originAmount: originAmt,
      landedAmount: landedAmt,
      totalImpliedLeakageInDest: totalLeak,
      retentionPct,
      ...(missingFx ? { missingFx: true } : {}),
      minTier,
      maxTier,
      suggestedMemoToken: existingToken,
      legs: legSummaries,
      ...(allocations ? { allocations } : {}),
    };
  });
}
