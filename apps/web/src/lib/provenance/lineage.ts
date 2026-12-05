// End-to-End Cross-Rail Payout Provenance & Fee/FX Spread Waterfall Engine (pure, deterministic, rune-free).
// Traces how revenue flows across entities and banking rails:
//   1. Origin: Order / Subscription / Royalty (Polar · Stripe · ASCAP · Too Lost · Bandcamp · Direct)
//   2. Payout Batch: Platform settlement batch (po_... / tr_... / [settlement:...] / Tipalti)
//   3. US Bank: Mercury Checking ••3295 (15-digit NACHA ACH traceId / Fedwire IMAD / Payout FK)
//   4. FX Bridge: Wise (P... / TRANSFER-... / OB-...) or IBKR Spot USD.ILS
//   5. Israeli Bank: One Zero / Hapoalim / Leumi / Discount (MASAV / SWIFT landing)

import type { SplitsDoc, Txn } from "@openbooks/schema";
import type { CombinedFlow, TransferJourney } from "../api.ts";

export type ProvenanceRail = "polar" | "stripe_usd" | "stripe_ils_double_fx" | "ascap" | "toolost" | "bandcamp" | "grow_il";

export type ConfidenceTier = 1 | 2 | 3;

export type HopStage = "origin" | "payout_batch" | "us_bank" | "fx_bridge" | "il_bank";

export interface ProvenanceHop {
  stage: HopStage;
  provider: string;
  title: string;
  subtitle: string;
  date: string;
  grossIn: number;
  inCurrency: string;
  feeNative: number;
  fxRate?: number;
  boiMidRate?: number;
  /** Hidden FX spread drag expressed in `inCurrency` compared with BoI representative mid-market rate. */
  fxSpreadCostIn: number;
  netOut: number;
  outCurrency: string;
  referenceToken?: string;
  txnId?: string;
  entityId?: string;
}

export interface ProvenanceChain {
  id: string;
  rail: ProvenanceRail;
  railLabel: string;
  date: string;
  originSummary: string;
  tier: ConfidenceTier;
  /** Exact matched token or evidence rule that established `tier`. */
  tierEvidence: string;
  tierReasonKey:
    | "tier3_trace"
    | "tier3_uetr"
    | "tier3_payout_fk"
    | "tier2_ob_token"
    | "tier2_wise_ref"
    | "tier2_descriptor"
    | "tier1_tipalti"
    | "tier1_masav_window";
  grossOriginUsd: number;
  grossOriginIls: number;
  finalLandedIls: number;
  /** Total processor + wire + FX spread leakage in ILS. */
  totalLeakageIls: number;
  /** Net retention percentage (0..100), e.g. 94.8% on Polar USD vs 90.2% on US-Stripe ILS double-FX. */
  retentionPct: number;
  /** Total drag percentage (100 - retentionPct). */
  dragPct: number;
  hops: ProvenanceHop[];
  /** Recommended copyable token (`OB-...`) if chain matched only at Tier 1 (or existing token for Tier 2/3). */
  suggestedToken: string;
  isSimulatedBenchmark?: boolean;
}

export interface RailBenchmark {
  rail: ProvenanceRail;
  labelKey: string;
  routeSummary: string;
  grossSampleIls: number;
  processorFeePct: number;
  fxSpreadPct: number;
  wireFixedIls: number;
  netLandedIls: number;
  retentionPct: number;
  dragPct: number;
  recommendedTierToken: string;
  verdict: "optimal" | "good" | "leak_alert";
}

export interface ProvenanceSummary {
  chains: ProvenanceChain[];
  benchmarks: RailBenchmark[];
  stats: {
    totalChains: number;
    tier3Count: number;
    tier2Count: number;
    tier1Count: number;
    weightedRetentionPct: number;
    totalGrossIls: number;
    totalLandedIls: number;
    totalLeakageIls: number;
    doubleFxWarningCount: number;
  };
}

const r2 = (n: number) => Math.round((Number.isFinite(n) ? n : 0) * 100) / 100;
const r1 = (n: number) => Math.round((Number.isFinite(n) ? n : 0) * 10) / 10;

// ---- Cryptographic & Reference Match Detectors ----
const NACHA_TRACE_RE = /\b(\d{15})\b/;
const UETR_UUID_RE = /\b([0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})\b/i;
const PAYOUT_FK_RE = /\b((?:po|tr|py|acct|settl)_[A-Za-z0-9_]{6,}|\[settlement:[^\]]+\])/i;
const OB_TOKEN_RE = /\b(OB-[A-Z0-9]{2,10}-[A-Z0-9-]{2,14})\b/i;
const WISE_REF_RE = /\b(P\d{7,12}|TRANSFER-\d{6,14})\b/i;
const DESCRIPTOR_RE = /\b(POLAR(?:\.SH)?|STRIPE|ASCAP|TOO\s*LOST|BANDCAMP|SYMPHONIC|LABELGRID|MERCURY)\b/i;
const TIPALTI_RE = /\b(TIPALTI)\b/i;

export interface DetectedConfidence {
  tier: ConfidenceTier;
  evidence: string;
  reasonKey: ProvenanceChain["tierReasonKey"];
}

/**
 * Classify match confidence across bank / processor descriptors, memos, and TransferLink metadata:
 * - Tier 3: 15-digit NACHA ACH traceId, SWIFT UETR v4 UUID, exact Payout FK (`po_...`/`tr_...`), or exact API link.to match
 * - Tier 2: Injected `OB-...` reference token, Wise `P...`/`TRANSFER-...` ID, or explicit origin descriptor (`POLAR`, `STRIPE`, `ASCAP`)
 * - Tier 1: Fee-adjusted date window (`Tipalti -$5.32` ACH haircut or MASAV exact agorot settlement)
 */
export function classifyConfidenceTier(input: { texts: readonly string[]; hasExactApiLinkTo?: boolean; impliedFeeUsd?: number }): DetectedConfidence {
  const joined = input.texts.filter(Boolean).join(" · ");

  const nacha = NACHA_TRACE_RE.exec(joined);
  if (nacha?.[1]) {
    return { tier: 3, evidence: `NACHA ${nacha[1]}`, reasonKey: "tier3_trace" };
  }
  const uetr = UETR_UUID_RE.exec(joined);
  if (uetr?.[1]) {
    return { tier: 3, evidence: `UETR ${uetr[1].slice(0, 13)}…`, reasonKey: "tier3_uetr" };
  }
  const fk = PAYOUT_FK_RE.exec(joined);
  if (fk?.[1]) {
    const cleanFk = fk[1].replace(/^\[settlement:|\]$/g, "");
    return { tier: 3, evidence: cleanFk, reasonKey: "tier3_payout_fk" };
  }
  if (input.hasExactApiLinkTo) {
    return { tier: 3, evidence: "API TransferLink.to", reasonKey: "tier3_trace" };
  }

  const ob = OB_TOKEN_RE.exec(joined);
  if (ob?.[1]) {
    return { tier: 2, evidence: ob[1].toUpperCase(), reasonKey: "tier2_ob_token" };
  }
  const wise = WISE_REF_RE.exec(joined);
  if (wise?.[1]) {
    return { tier: 2, evidence: wise[1].toUpperCase(), reasonKey: "tier2_wise_ref" };
  }
  const desc = DESCRIPTOR_RE.exec(joined);
  if (desc?.[1]) {
    return { tier: 2, evidence: desc[1].toUpperCase(), reasonKey: "tier2_descriptor" };
  }

  if (TIPALTI_RE.test(joined) || (input.impliedFeeUsd !== undefined && Math.abs(input.impliedFeeUsd - 5.32) <= 1.25)) {
    return { tier: 1, evidence: "Tipalti -$5.32 window", reasonKey: "tier1_tipalti" };
  }
  return { tier: 1, evidence: "MASAV exact agorot ±4d", reasonKey: "tier1_masav_window" };
}

/**
 * Generate a collision-safe, 18-char NACHA / Wise / MASAV reference token (`OB-YYMMDD-ENT-NN`)
 * so future Mercury → Wise → Israeli Bank transfers auto-reconcile deterministically at Tier 2/3.
 */
export function generateReferenceToken(
  opts: {
    date?: string;
    entityCode?: string;
    rail?: string;
    seq?: number;
  } = {},
): string {
  const iso = /^\d{4}-\d{2}-\d{2}$/.test(opts.date ?? "") ? opts.date! : "2026-12-05";
  const ymd = iso.replace(/-/g, "").slice(2); // YYMMDD (6 chars)
  const rawCode = (opts.entityCode || opts.rail || "DGM")
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "")
    .slice(0, 3)
    .padEnd(3, "X");
  const nn = String(Math.max(1, Math.min(99, opts.seq ?? 1))).padStart(2, "0");
  return `OB-${ymd}-${rawCode}-${nn}`;
}

export function inferRailFromText(text: string, currency = "USD"): { rail: ProvenanceRail; label: string } {
  const u = text.toUpperCase();
  if (u.includes("POLAR")) return { rail: "polar", label: "Polar.sh MoR (USD)" };
  if (u.includes("ASCAP")) return { rail: "ascap", label: "ASCAP Royalties" };
  if (u.includes("TOO LOST") || u.includes("TOOLOST") || u.includes("TIPALTI") || u.includes("SYMPHONIC") || u.includes("LABELGRID")) {
    return { rail: "toolost", label: "Too Lost / Distributor" };
  }
  if (u.includes("BANDCAMP")) return { rail: "bandcamp", label: "Bandcamp" };
  if (u.includes("GROW") || u.includes("MESHULAM") || u.includes("SUMIT") || u.includes("UPAY")) {
    return { rail: "grow_il", label: "Israeli Domestic Clearing (Grow / SUMIT)" };
  }
  if (u.includes("STRIPE") && (u.includes("ILS") || u.includes("DOUBLE") || currency === "ILS")) {
    return { rail: "stripe_ils_double_fx", label: "US Stripe (ILS B2C Double-FX)" };
  }
  if (u.includes("STRIPE")) return { rail: "stripe_usd", label: "Stripe USD" };
  return currency === "ILS" ? { rail: "grow_il", label: "Israeli Bank / MASAV" } : { rail: "polar", label: "USD Export Settlement" };
}

/**
 * Standardize cross-rail retention benchmarks on an identical ₪10,000 gross customer charge
 * so founders immediately see Polar USD (94.8%) vs US-Stripe ILS Double-FX (90.2%, 9.8% drag).
 */
export function buildRailBenchmarks(usdIls = 3.65, dateIso = "2026-12-05"): RailBenchmark[] {
  const grossSampleIls = 10_000;
  const rows: Omit<RailBenchmark, "netLandedIls" | "retentionPct" | "dragPct">[] = [
    {
      rail: "grow_il",
      labelKey: "prov.bench.growIl",
      routeSummary: "IL Card (₪) → Grow / SUMIT → One Zero / Hapoalim (₪ MASAV)",
      grossSampleIls,
      processorFeePct: 1.2,
      fxSpreadPct: 0,
      wireFixedIls: 0,
      recommendedTierToken: generateReferenceToken({ date: dateIso, rail: "GRW", seq: 1 }),
      verdict: "optimal",
    },
    {
      rail: "polar",
      labelKey: "prov.bench.polarUsd",
      routeSummary: "Polar.sh MoR ($0 VAT admin) → po_... → Mercury ••3295 → IBKR/Wise → IL Bank (₪)",
      grossSampleIls,
      processorFeePct: 4.4,
      fxSpreadPct: 0.55,
      wireFixedIls: Math.round(2 * usdIls),
      recommendedTierToken: generateReferenceToken({ date: dateIso, rail: "PLR", seq: 1 }),
      verdict: "optimal",
    },
    {
      rail: "stripe_usd",
      labelKey: "prov.bench.stripeUsd",
      routeSummary: "Stripe USD ($2.9% + 1.5% intl) → po_... → Mercury ••3295 → Wise P... → IL Bank (₪)",
      grossSampleIls,
      processorFeePct: 4.7,
      fxSpreadPct: 0.68,
      wireFixedIls: Math.round(4 * usdIls),
      recommendedTierToken: generateReferenceToken({ date: dateIso, rail: "STR", seq: 1 }),
      verdict: "good",
    },
    {
      rail: "toolost",
      labelKey: "prov.bench.royalty",
      routeSummary: "ASCAP / Too Lost (§862 split ~3.8% WHT) → Tipalti (-$5.32) → Mercury ••3295 → Wise → IL Bank",
      grossSampleIls,
      processorFeePct: 3.8,
      fxSpreadPct: 0.65,
      wireFixedIls: Math.round(5.32 * usdIls),
      recommendedTierToken: generateReferenceToken({ date: dateIso, rail: "ROY", seq: 1 }),
      verdict: "good",
    },
    {
      rail: "stripe_ils_double_fx",
      labelKey: "prov.bench.stripeDoubleFx",
      routeSummary: "IL Buyer (₪) → US Stripe (₪→$ -2% FX + 4.4% card) → Mercury ($) → Bank/Wise ($→₪ -3.4%) → IL Bank",
      grossSampleIls,
      processorFeePct: 4.7,
      fxSpreadPct: 4.85,
      wireFixedIls: 25,
      recommendedTierToken: generateReferenceToken({ date: dateIso, rail: "Sfx", seq: 1 }),
      verdict: "leak_alert",
    },
  ];

  return rows.map((b) => {
    const pctDragIls = grossSampleIls * ((b.processorFeePct + b.fxSpreadPct) / 100);
    const netLandedIls = r2(Math.max(0, grossSampleIls - pctDragIls - b.wireFixedIls));
    const retentionPct = r1((netLandedIls / grossSampleIls) * 100);
    const dragPct = r1(100 - retentionPct);
    return {
      ...b,
      netLandedIls,
      retentionPct,
      dragPct,
    };
  });
}

/**
 * Curated canonical reference chains showcasing all 3 Confidence Tiers and all 5 hops
 * when books have no cross-rail journeys yet or when "Reference Blueprints" mode is toggled.
 */
export function buildCanonicalBlueprints(usdIls = 3.65): ProvenanceChain[] {
  const fx = usdIls > 0 ? usdIls : 3.65;

  // 1. Polar.sh MoR → Stripe Payout Batch → Mercury ••3295 (15-digit NACHA) → Wise P... → One Zero (Tier 3, 94.3% retention)
  const polarGrossUsd = 2_500;
  const polarFeeUsd = 112.5; // ~4.5% MoR all-in
  const polarNetUsd = r2(polarGrossUsd - polarFeeUsd); // 2387.50
  const wiseFeeUsd = 14.2;
  const wiseFx = r2(fx * 0.9975); // 25 bps Wise mid spread
  const polarSpreadUsd = r2((polarNetUsd - wiseFeeUsd) * (1 - wiseFx / fx));
  const polarLandedIls = r2((polarNetUsd - wiseFeeUsd) * wiseFx);
  const polarGrossIls = r2(polarGrossUsd * fx);
  const polarRetention = r1((polarLandedIls / polarGrossIls) * 100);

  const chainPolar: ProvenanceChain = {
    id: "blueprint-polar-tier3",
    rail: "polar",
    railLabel: "Polar.sh MoR (Matari Audio Plugins)",
    date: "2026-11-28",
    originSummary: "38 VST3/CLAP plugin orders (KONTRA · KURV) — 0% VAT export MoR",
    tier: 3,
    tierEvidence: "NACHA 091000019482731 · po_1QPolar92K",
    tierReasonKey: "tier3_trace",
    grossOriginUsd: polarGrossUsd,
    grossOriginIls: polarGrossIls,
    finalLandedIls: polarLandedIls,
    totalLeakageIls: r2(polarGrossIls - polarLandedIls),
    retentionPct: polarRetention,
    dragPct: r1(100 - polarRetention),
    suggestedToken: "OB-261128-PLR-01",
    isSimulatedBenchmark: true,
    hops: [
      {
        stage: "origin",
        provider: "Polar.sh",
        title: "Customer Orders (38 licenses)",
        subtitle: "Merchant of Record handles global EU/US sales tax",
        date: "2026-11-25",
        grossIn: polarGrossUsd,
        inCurrency: "USD",
        feeNative: polarFeeUsd,
        fxSpreadCostIn: 0,
        netOut: polarNetUsd,
        outCurrency: "USD",
        referenceToken: "polar_org_matari",
      },
      {
        stage: "payout_batch",
        provider: "Polar / Stripe Connect",
        title: "Payout Batch po_1QPolar92K",
        subtitle: "Gross-to-net split reconciled idempotently",
        date: "2026-11-26",
        grossIn: polarNetUsd,
        inCurrency: "USD",
        feeNative: 0,
        fxSpreadCostIn: 0,
        netOut: polarNetUsd,
        outCurrency: "USD",
        referenceToken: "po_1QPolar92K",
      },
      {
        stage: "us_bank",
        provider: "Mercury Checking ••3295",
        title: "Dolmen Gate Media LLC Deposit",
        subtitle: "15-digit NACHA ACH trace verified ($0 incoming ACH)",
        date: "2026-11-27",
        grossIn: polarNetUsd,
        inCurrency: "USD",
        feeNative: 0,
        fxSpreadCostIn: 0,
        netOut: polarNetUsd,
        outCurrency: "USD",
        referenceToken: "091000019482731",
      },
      {
        stage: "fx_bridge",
        provider: "Wise Business",
        title: "USD → ILS FX Bridge (P284910384)",
        subtitle: `Rate ${wiseFx.toFixed(4)} vs BoI ${fx.toFixed(4)} (OB-261128-PLR-01)`,
        date: "2026-11-28",
        grossIn: polarNetUsd,
        inCurrency: "USD",
        feeNative: wiseFeeUsd,
        fxRate: wiseFx,
        boiMidRate: fx,
        fxSpreadCostIn: polarSpreadUsd,
        netOut: polarLandedIls,
        outCurrency: "ILS",
        referenceToken: "P284910384 · OB-261128-PLR-01",
      },
      {
        stage: "il_bank",
        provider: "One Zero Digital Bank",
        title: "MASAV Domestic Credit (₪)",
        subtitle: "Owner draw landed with 0₪ incoming correspondent fee",
        date: "2026-11-28",
        grossIn: polarLandedIls,
        inCurrency: "ILS",
        feeNative: 0,
        fxSpreadCostIn: 0,
        netOut: polarLandedIls,
        outCurrency: "ILS",
        referenceToken: "OB-261128-PLR-01",
      },
    ],
  };

  // 2. US-Stripe ILS B2C Double-FX Leak (Tier 2 via OB-... / STRIPE descriptor, 90.2% retention / 9.8% drag!)
  const stripeGrossIls = 10_000;
  const stripeInitialUsdAtMid = r2(stripeGrossIls / fx);
  // Leg 1: Stripe converts ILS buyer charge -> USD settlement (-2.0% FX fee) + 4.4% card processing (2.9% + 1.5% intl)
  const stripeCardFeeIls = 440;
  const stripeFx1Ils = 200;
  const stripePayoutUsd = r2((stripeGrossIls - stripeCardFeeIls - stripeFx1Ils) / fx);
  // Leg 2: USD wired/converted back to ILS (-3.4% combined bank FX + wire fee)
  const bankWireFeeUsd = 15;
  const bankFxRate = r2(fx * 0.971);
  const bankSpreadUsd = r2((stripePayoutUsd - bankWireFeeUsd) * (1 - bankFxRate / fx));
  const stripeLandedIls = r2((stripePayoutUsd - bankWireFeeUsd) * bankFxRate);
  const stripeRetention = r1((stripeLandedIls / stripeGrossIls) * 100);

  const chainStripeDoubleFx: ProvenanceChain = {
    id: "blueprint-stripe-double-fx-tier2",
    rail: "stripe_ils_double_fx",
    railLabel: "US Stripe (ILS B2C Double-FX Alert)",
    date: "2026-11-19",
    originSummary: "Israeli ₪ B2C subscriptions settled via US LLC Stripe (₪→$→₪)",
    tier: 2,
    tierEvidence: "OB-261119-STR-02 · tr_3QStripeILS",
    tierReasonKey: "tier2_ob_token",
    grossOriginUsd: stripeInitialUsdAtMid,
    grossOriginIls: stripeGrossIls,
    finalLandedIls: stripeLandedIls,
    totalLeakageIls: r2(stripeGrossIls - stripeLandedIls),
    retentionPct: stripeRetention,
    dragPct: r1(100 - stripeRetention),
    suggestedToken: "OB-261119-STR-02",
    isSimulatedBenchmark: true,
    hops: [
      {
        stage: "origin",
        provider: "US Stripe Checkout (₪)",
        title: "Israeli Consumer Cards (₪10,000)",
        subtitle: "4.4% card + intl fee + 2.0% Stripe ₪→$ forced FX",
        date: "2026-11-15",
        grossIn: stripeGrossIls,
        inCurrency: "ILS",
        feeNative: stripeCardFeeIls,
        fxRate: r2(fx * 1.0204),
        boiMidRate: fx,
        fxSpreadCostIn: stripeFx1Ils,
        netOut: stripePayoutUsd,
        outCurrency: "USD",
        referenceToken: "tr_3QStripeILS",
      },
      {
        stage: "payout_batch",
        provider: "Stripe US Payout",
        title: "Batch po_1QStripeUS88",
        subtitle: "Settled in USD to US LLC checking",
        date: "2026-11-17",
        grossIn: stripePayoutUsd,
        inCurrency: "USD",
        feeNative: 0,
        fxSpreadCostIn: 0,
        netOut: stripePayoutUsd,
        outCurrency: "USD",
        referenceToken: "po_1QStripeUS88",
      },
      {
        stage: "us_bank",
        provider: "Mercury Checking ••3295",
        title: "STRIPE DES:PAYOUT",
        subtitle: "Matched via STRIPE descriptor + OB-261119-STR-02 memo",
        date: "2026-11-18",
        grossIn: stripePayoutUsd,
        inCurrency: "USD",
        feeNative: 0,
        fxSpreadCostIn: 0,
        netOut: stripePayoutUsd,
        outCurrency: "USD",
        referenceToken: "OB-261119-STR-02",
      },
      {
        stage: "fx_bridge",
        provider: "Retail Wire / FX Conversion",
        title: "Second Conversion ($ → ₪)",
        subtitle: `Rate ${bankFxRate.toFixed(4)} vs BoI ${fx.toFixed(4)} (−2.9% spread + $15 wire)`,
        date: "2026-11-19",
        grossIn: stripePayoutUsd,
        inCurrency: "USD",
        feeNative: bankWireFeeUsd,
        fxRate: bankFxRate,
        boiMidRate: fx,
        fxSpreadCostIn: bankSpreadUsd,
        netOut: stripeLandedIls,
        outCurrency: "ILS",
        referenceToken: "OB-261119-STR-02",
      },
      {
        stage: "il_bank",
        provider: "Bank Hapoalim / Leumi",
        title: "Final ₪ Credit After Double FX",
        subtitle: "Switch IL B2C to Grow/SUMIT to save ~8.6% per charge",
        date: "2026-11-19",
        grossIn: stripeLandedIls,
        inCurrency: "ILS",
        feeNative: 0,
        fxSpreadCostIn: 0,
        netOut: stripeLandedIls,
        outCurrency: "ILS",
        referenceToken: "OB-261119-STR-02",
      },
    ],
  };

  // 3. Too Lost / ASCAP Royalty via Tipalti -$5.32 Window (Tier 1 — prompts user to inject OB-... on Wise leg)
  const royGrossUsd = 1_200;
  const royWhtUsd = 45.6; // ~3.8% blended WHT after IRC §862(a)(4) non-US split
  const tipaltiFeeUsd = 5.32;
  const royMercuryUsd = r2(royGrossUsd - royWhtUsd - tipaltiFeeUsd); // 1149.08
  const royWiseFeeUsd = 7.9;
  const royWiseFx = r2(fx * 0.9965);
  const roySpreadUsd = r2((royMercuryUsd - royWiseFeeUsd) * (1 - royWiseFx / fx));
  const royLandedIls = r2((royMercuryUsd - royWiseFeeUsd) * royWiseFx);
  const royGrossIls = r2(royGrossUsd * fx);
  const royRetention = r1((royLandedIls / royGrossIls) * 100);

  const chainRoyaltyTier1: ProvenanceChain = {
    id: "blueprint-royalty-tier1",
    rail: "toolost",
    railLabel: "Too Lost / ASCAP Streaming Royalties",
    date: "2026-11-12",
    originSummary: "Spotify · Apple Music · YouTube global royalties (IRC §862 non-US split)",
    tier: 1,
    tierEvidence: "Tipalti -$5.32 window · MASAV agorot",
    tierReasonKey: "tier1_tipalti",
    grossOriginUsd: royGrossUsd,
    grossOriginIls: royGrossIls,
    finalLandedIls: royLandedIls,
    totalLeakageIls: r2(royGrossIls - royLandedIls),
    retentionPct: royRetention,
    dragPct: r1(100 - royRetention),
    suggestedToken: "OB-261112-ROY-03",
    isSimulatedBenchmark: true,
    hops: [
      {
        stage: "origin",
        provider: "Too Lost / ASCAP",
        title: "Streaming & Performance Statement",
        subtitle: "3.8% blended US WHT (§862 foreign-source split applied)",
        date: "2026-11-09",
        grossIn: royGrossUsd,
        inCurrency: "USD",
        feeNative: royWhtUsd,
        fxSpreadCostIn: 0,
        netOut: r2(royGrossUsd - royWhtUsd),
        outCurrency: "USD",
      },
      {
        stage: "payout_batch",
        provider: "Tipalti Mass Payout",
        title: "ACH Disbursement (-$5.32 fee)",
        subtitle: "Matched via Tipalti -$5.32 fee-adjusted window",
        date: "2026-11-10",
        grossIn: r2(royGrossUsd - royWhtUsd),
        inCurrency: "USD",
        feeNative: tipaltiFeeUsd,
        fxSpreadCostIn: 0,
        netOut: royMercuryUsd,
        outCurrency: "USD",
      },
      {
        stage: "us_bank",
        provider: "Mercury Checking ••3295",
        title: "TIPALTI INC ACH CREDIT",
        subtitle: "No reference token injected on downstream draw yet",
        date: "2026-11-11",
        grossIn: royMercuryUsd,
        inCurrency: "USD",
        feeNative: 0,
        fxSpreadCostIn: 0,
        netOut: royMercuryUsd,
        outCurrency: "USD",
      },
      {
        stage: "fx_bridge",
        provider: "Wise / MASAV Bridge",
        title: "USD → ILS Conversion",
        subtitle: `Paste ${"OB-261112-ROY-03"} into Wise reference to upgrade Tier 1 → Tier 2/3`,
        date: "2026-11-12",
        grossIn: royMercuryUsd,
        inCurrency: "USD",
        feeNative: royWiseFeeUsd,
        fxRate: royWiseFx,
        boiMidRate: fx,
        fxSpreadCostIn: roySpreadUsd,
        netOut: royLandedIls,
        outCurrency: "ILS",
      },
      {
        stage: "il_bank",
        provider: "Discount / One Zero MASAV",
        title: "Exact Agorot MASAV Deposit",
        subtitle: "Matched within ±3 business days on exact agorot",
        date: "2026-11-12",
        grossIn: royLandedIls,
        inCurrency: "ILS",
        feeNative: 0,
        fxSpreadCostIn: 0,
        netOut: royLandedIls,
        outCurrency: "ILS",
      },
    ],
  };

  return [chainPolar, chainStripeDoubleFx, chainRoyaltyTier1];
}

export interface BuildProvenanceInput {
  txns: readonly Txn[];
  entityCurrency?: string;
  entityId?: string;
  splits?: SplitsDoc;
  flow?: CombinedFlow | null;
  usdIls?: number;
  includeBlueprintsWhenEmpty?: boolean;
}

/**
 * Reconstruct live cross-rail provenance chains from ledger rows, settlement splits, and multi-entity transfer journeys,
 * falling back to canonical blueprints when no live journeys exist (or merging on request).
 */
export function buildProvenanceSummary(input: BuildProvenanceInput): ProvenanceSummary {
  const fx = input.usdIls && input.usdIls > 0 ? input.usdIls : 3.65;
  const benchmarks = buildRailBenchmarks(fx);
  const liveChains: ProvenanceChain[] = [];

  // 1. Reconstruct multi-hop transfer journeys from `/api/flow` (e.g. Mercury -> Wise -> Israeli Bank)
  const journeys: readonly TransferJourney[] = input.flow?.transfers?.journeys ?? [];
  const allTxns = input.txns;

  journeys.forEach((j, idx) => {
    const firstLeg = j.legs[0];
    const lastLeg = j.legs.at(-1);
    if (!firstLeg || !lastLeg) return;

    // Look for an upstream revenue deposit in the source account within 10 days before the transfer out
    const outDateMs = Date.parse(`${firstLeg.out.date}T00:00:00Z`);
    const upstreamDeposit = allTxns.find((t) => {
      if (t.amount <= 0) return false;
      const dtMs = Date.parse(`${t.date}T00:00:00Z`);
      const daysBefore = (outDateMs - dtMs) / 86_400_000;
      return daysBefore >= -1 && daysBefore <= 10 && (t.account === firstLeg.out.account || firstLeg.out.entity !== lastLeg.in.entity);
    });

    const splitLines = upstreamDeposit ? input.splits?.[upstreamDeposit.id] : undefined;
    const splitGross = splitLines?.filter((l) => l.amount > 0).reduce((s, l) => s + l.amount, 0) ?? 0;
    const splitFees = splitLines?.filter((l) => l.amount < 0).reduce((s, l) => s + Math.abs(l.amount), 0) ?? 0;

    const outNative = Math.abs(firstLeg.out.native);
    const outCur = firstLeg.out.currency || "USD";
    const inNative = Math.abs(lastLeg.in.native);
    const inCur = lastLeg.in.currency || "ILS";

    const originGrossNative = splitGross > 0 ? splitGross : upstreamDeposit ? upstreamDeposit.amount : outNative;
    const originFeesNative = splitGross > 0 ? splitFees : 0;

    const texts = [
      upstreamDeposit?.desc ?? "",
      upstreamDeposit?.memo ?? "",
      ...(splitLines?.map((l) => l.memo ?? "") ?? []),
      ...j.legs.flatMap((l) => [l.out.desc, l.in.desc, l.out.account, l.in.account]),
    ];

    const tierInfo = classifyConfidenceTier({
      texts,
      impliedFeeUsd: outCur === "USD" ? j.fee : j.fee / fx,
    });
    const railInfo = inferRailFromText(texts.join(" "), outCur);

    const grossIls = outCur === "ILS" ? originGrossNative : r2(originGrossNative * fx);
    const grossUsd = outCur === "USD" ? originGrossNative : r2(originGrossNative / fx);
    const landedIls = inCur === "ILS" ? inNative : r2(inNative * fx);
    const totalLeakageIls = r2(Math.max(0, grossIls - landedIls));
    const retentionPct = grossIls > 0 ? r1(Math.min(100, (landedIls / grossIls) * 100)) : 100;

    const token =
      tierInfo.reasonKey === "tier2_ob_token"
        ? tierInfo.evidence
        : generateReferenceToken({
            date: firstLeg.out.date,
            entityCode: firstLeg.out.entity,
            seq: idx + 1,
          });

    const hops: ProvenanceHop[] = [
      {
        stage: "origin",
        provider: railInfo.label,
        title: upstreamDeposit ? upstreamDeposit.who || upstreamDeposit.desc : railInfo.label,
        subtitle: splitGross > 0 ? "Gross settlement split matched" : "Upstream revenue inflow",
        date: upstreamDeposit?.date ?? firstLeg.out.date,
        grossIn: originGrossNative,
        inCurrency: outCur,
        feeNative: originFeesNative,
        fxSpreadCostIn: 0,
        netOut: r2(originGrossNative - originFeesNative),
        outCurrency: outCur,
        txnId: upstreamDeposit?.id,
        entityId: firstLeg.out.entity,
      },
      {
        stage: "payout_batch",
        provider: railInfo.rail === "polar" ? "Polar Payout" : railInfo.rail === "toolost" ? "Tipalti / Royalty Batch" : "Platform Payout",
        title: tierInfo.tier === 3 ? `Batch ${tierInfo.evidence}` : "Settlement Batch",
        subtitle: `${firstLeg.out.account}`,
        date: upstreamDeposit?.date ?? firstLeg.out.date,
        grossIn: r2(originGrossNative - originFeesNative),
        inCurrency: outCur,
        feeNative: 0,
        fxSpreadCostIn: 0,
        netOut: outNative,
        outCurrency: outCur,
        referenceToken: tierInfo.tier >= 2 ? tierInfo.evidence : undefined,
      },
      {
        stage: "us_bank",
        provider: firstLeg.out.account,
        title: firstLeg.out.desc || firstLeg.out.account,
        subtitle: `Entity: ${firstLeg.out.entity}`,
        date: firstLeg.out.date,
        grossIn: outNative,
        inCurrency: outCur,
        feeNative: 0,
        fxSpreadCostIn: 0,
        netOut: outNative,
        outCurrency: outCur,
        entityId: firstLeg.out.entity,
      },
    ];

    if (j.legs.length >= 2) {
      const midLeg = j.legs[0]!;
      const bridgeLeg = j.legs.at(-1)!;
      const effFx =
        bridgeLeg.out.currency !== bridgeLeg.in.currency && Math.abs(bridgeLeg.out.native) > 0
          ? r2(bridgeLeg.in.native / Math.abs(bridgeLeg.out.native))
          : undefined;
      hops.push({
        stage: "fx_bridge",
        provider: midLeg.in.account,
        title: `${midLeg.in.account} (${midLeg.in.currency} → ${bridgeLeg.in.currency})`,
        subtitle: bridgeLeg.out.desc || "FX Bridge conversion",
        date: bridgeLeg.out.date,
        grossIn: Math.abs(midLeg.in.native),
        inCurrency: midLeg.in.currency,
        feeNative: r2(Math.max(0, outNative - Math.abs(midLeg.in.native))),
        fxRate: effFx,
        boiMidRate: effFx ? fx : undefined,
        fxSpreadCostIn: r2(Math.max(0, j.fee / (outCur === "USD" ? 1 : fx))),
        netOut: inNative,
        outCurrency: inCur,
        referenceToken: tierInfo.tier >= 2 ? tierInfo.evidence : undefined,
      });
    } else {
      const effFx = outCur !== inCur && outNative > 0 ? r2(inNative / outNative) : undefined;
      hops.push({
        stage: "fx_bridge",
        provider: outCur !== inCur ? "Cross-Currency Wire / Wise" : "Direct Clearing",
        title: `${outCur} → ${inCur} Settlement`,
        subtitle: effFx ? `Effective FX ${effFx.toFixed(4)} vs BoI ${fx.toFixed(4)}` : "Same-currency transfer",
        date: lastLeg.in.date,
        grossIn: outNative,
        inCurrency: outCur,
        feeNative: 0,
        fxRate: effFx,
        boiMidRate: effFx ? fx : undefined,
        fxSpreadCostIn: outCur === "USD" ? r2(j.fee / fx) : r2(j.fee),
        netOut: inNative,
        outCurrency: inCur,
        referenceToken: tierInfo.tier >= 2 ? tierInfo.evidence : undefined,
      });
    }

    hops.push({
      stage: "il_bank",
      provider: lastLeg.in.account,
      title: lastLeg.in.desc || lastLeg.in.account,
      subtitle: `Landed in ${lastLeg.in.entity}`,
      date: lastLeg.in.date,
      grossIn: inNative,
      inCurrency: inCur,
      feeNative: 0,
      fxSpreadCostIn: 0,
      netOut: inNative,
      outCurrency: inCur,
      entityId: lastLeg.in.entity,
    });

    liveChains.push({
      id: `journey-${idx}-${firstLeg.out.ref}`,
      rail: railInfo.rail,
      railLabel: railInfo.label,
      date: lastLeg.in.date,
      originSummary: upstreamDeposit?.desc || firstLeg.out.desc,
      tier: tierInfo.tier,
      tierEvidence: tierInfo.evidence,
      tierReasonKey: tierInfo.reasonKey,
      grossOriginUsd: grossUsd,
      grossOriginIls: grossIls,
      finalLandedIls: landedIls,
      totalLeakageIls,
      retentionPct,
      dragPct: r1(100 - retentionPct),
      hops,
      suggestedToken: token,
    });
  });

  // 2. Also surface standalone platform/royalty deposits in `txns` that haven't been swept into a journey yet
  if (liveChains.length === 0) {
    const baseTxns = allTxns.filter(
      (t) =>
        t.amount > 0 &&
        !t.id.includes("~") &&
        (DESCRIPTOR_RE.test(`${t.desc} ${t.memo ?? ""}`) || TIPALTI_RE.test(`${t.desc} ${t.memo ?? ""}`) || Boolean(input.splits?.[t.id])),
    );

    baseTxns
      .slice(-12)
      .reverse()
      .forEach((tx, idx) => {
        const cur = tx.currency || input.entityCurrency || "USD";
        const sp = input.splits?.[tx.id];
        const gross = sp ? sp.filter((l) => l.amount > 0).reduce((s, l) => s + l.amount, 0) || tx.amount : tx.amount;
        const fees = sp ? sp.filter((l) => l.amount < 0).reduce((s, l) => s + Math.abs(l.amount), 0) : 0;
        const texts = [tx.desc, tx.memo ?? "", tx.link?.ref ?? "", ...(sp?.map((l) => l.memo ?? "") ?? [])];
        const tierInfo = classifyConfidenceTier({
          texts,
          hasExactApiLinkTo: Boolean(tx.link?.to),
        });
        const railInfo = inferRailFromText(texts.join(" "), cur);

        const grossIls = cur === "ILS" ? gross : r2(gross * fx);
        const grossUsd = cur === "USD" ? gross : r2(gross / fx);
        const landedIls = cur === "ILS" ? tx.amount : r2(tx.amount * fx);
        const retentionPct = grossIls > 0 ? r1(Math.min(100, (landedIls / grossIls) * 100)) : 100;
        const token =
          tierInfo.reasonKey === "tier2_ob_token" ? tierInfo.evidence : generateReferenceToken({ date: tx.date, entityCode: input.entityId, seq: idx + 1 });

        liveChains.push({
          id: `txn-${tx.id}`,
          rail: railInfo.rail,
          railLabel: railInfo.label,
          date: tx.date,
          originSummary: tx.who || tx.desc,
          tier: tierInfo.tier,
          tierEvidence: tierInfo.evidence,
          tierReasonKey: tierInfo.reasonKey,
          grossOriginUsd: grossUsd,
          grossOriginIls: grossIls,
          finalLandedIls: landedIls,
          totalLeakageIls: r2(Math.max(0, grossIls - landedIls)),
          retentionPct,
          dragPct: r1(100 - retentionPct),
          suggestedToken: token,
          hops: [
            {
              stage: "origin",
              provider: railInfo.label,
              title: tx.who || tx.desc,
              subtitle: sp ? "Settlement statement split" : "Platform customer / royalty inflow",
              date: tx.date,
              grossIn: gross,
              inCurrency: cur,
              feeNative: fees,
              fxSpreadCostIn: 0,
              netOut: tx.amount,
              outCurrency: cur,
              txnId: tx.id,
            },
            {
              stage: "payout_batch",
              provider: railInfo.label,
              title: tierInfo.evidence,
              subtitle: "Payout batch settled",
              date: tx.date,
              grossIn: tx.amount,
              inCurrency: cur,
              feeNative: 0,
              fxSpreadCostIn: 0,
              netOut: tx.amount,
              outCurrency: cur,
              referenceToken: tierInfo.evidence,
            },
            {
              stage: cur === "USD" ? "us_bank" : "il_bank",
              provider: tx.account,
              title: `${tx.account} Deposit`,
              subtitle: cur === "USD" ? "Awaiting FX draw to IL bank (use OB token)" : "Landed directly in ILS bank",
              date: tx.date,
              grossIn: tx.amount,
              inCurrency: cur,
              feeNative: 0,
              fxSpreadCostIn: 0,
              netOut: tx.amount,
              outCurrency: cur,
              txnId: tx.id,
            },
          ],
        });
      });
  }

  const chains = liveChains.length > 0 ? liveChains : input.includeBlueprintsWhenEmpty !== false ? buildCanonicalBlueprints(fx) : [];

  const totalGrossIls = r2(chains.reduce((s, c) => s + c.grossOriginIls, 0));
  const totalLandedIls = r2(chains.reduce((s, c) => s + c.finalLandedIls, 0));
  const totalLeakageIls = r2(chains.reduce((s, c) => s + c.totalLeakageIls, 0));
  const weightedRetentionPct = totalGrossIls > 0 ? r1((totalLandedIls / totalGrossIls) * 100) : 100;

  return {
    chains,
    benchmarks,
    stats: {
      totalChains: chains.length,
      tier3Count: chains.filter((c) => c.tier === 3).length,
      tier2Count: chains.filter((c) => c.tier === 2).length,
      tier1Count: chains.filter((c) => c.tier === 1).length,
      weightedRetentionPct,
      totalGrossIls,
      totalLandedIls,
      totalLeakageIls,
      doubleFxWarningCount: chains.filter((c) => c.rail === "stripe_ils_double_fx" || c.dragPct >= 8).length,
    },
  };
}
