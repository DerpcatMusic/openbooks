import { describe, expect, it } from "vite-plus/test";
import { buildCanonicalBlueprints, buildProvenanceSummary, buildRailBenchmarks, classifyConfidenceTier, generateReferenceToken } from "./lineage.ts";
import type { Txn } from "@openbooks/schema";

const mkTxn = (id: string, date: string, amount: number, desc: string, extra: Partial<Txn> = {}): Txn => ({
  id,
  date,
  amount,
  desc,
  source: "mercury",
  account: "Mercury Checking ••3295",
  file: "mercury.json",
  page: 1,
  category: "revenue:plugin-sales",
  why: "POLAR",
  ...extra,
});

describe("provenance / lineage engine", () => {
  it("classifies Tier 3, Tier 2, and Tier 1 confidence accurately", () => {
    expect(
      classifyConfidenceTier({
        texts: ["MERCURY ACH CREDIT POLAR.SH TRACE 091000019482731"],
      }),
    ).toMatchObject({ tier: 3, reasonKey: "tier3_trace", evidence: "NACHA 091000019482731" });

    expect(
      classifyConfidenceTier({
        texts: ["STRIPE PAYOUT po_1QPolar92KAbCd"],
      }),
    ).toMatchObject({ tier: 3, reasonKey: "tier3_payout_fk", evidence: "po_1QPolar92KAbCd" });

    expect(
      classifyConfidenceTier({
        texts: ["WISE TRANSFER OB-261205-DGM-01 TO ONE ZERO"],
      }),
    ).toMatchObject({ tier: 2, reasonKey: "tier2_ob_token", evidence: "OB-261205-DGM-01" });

    expect(
      classifyConfidenceTier({
        texts: ["WISE REF P284910384"],
      }),
    ).toMatchObject({ tier: 2, reasonKey: "tier2_wise_ref", evidence: "P284910384" });

    expect(
      classifyConfidenceTier({
        texts: ["TIPALTI INC ACH DISBURSEMENT"],
        impliedFeeUsd: 5.32,
      }),
    ).toMatchObject({ tier: 1, reasonKey: "tier1_tipalti" });

    expect(
      classifyConfidenceTier({
        texts: ["זיכוי מס״ב העברה בנקאית"],
      }),
    ).toMatchObject({ tier: 1, reasonKey: "tier1_masav_window" });
  });

  it("generates compact 16-18 char NACHA/Wise/MASAV-safe OB reference tokens", () => {
    const tok = generateReferenceToken({ date: "2026-12-05", entityCode: "dolmen-gate", seq: 7 });
    expect(tok).toBe("OB-261205-DOL-07");
    expect(tok.length).toBeLessThanOrEqual(18);
  });

  it("contrasts Polar USD 93%+ retention against US-Stripe ILS double-FX ~9.8% drag", () => {
    const benchmarks = buildRailBenchmarks(3.65, "2026-12-05");
    const polar = benchmarks.find((b) => b.rail === "polar")!;
    const doubleFx = benchmarks.find((b) => b.rail === "stripe_ils_double_fx")!;
    const grow = benchmarks.find((b) => b.rail === "grow_il")!;

    expect(polar.retentionPct).toBeGreaterThanOrEqual(93);
    expect(doubleFx.dragPct).toBeGreaterThanOrEqual(9.5);
    expect(doubleFx.verdict).toBe("leak_alert");
    expect(grow.retentionPct).toBeGreaterThan(98);

    const blueprints = buildCanonicalBlueprints(3.65);
    expect(blueprints).toHaveLength(3);
    expect(blueprints.map((b) => b.tier)).toEqual([3, 2, 1]);
    expect(blueprints[0]!.hops.map((h) => h.stage)).toEqual(["origin", "payout_batch", "us_bank", "fx_bridge", "il_bank"]);
    expect(blueprints[0]!.retentionPct).toBeGreaterThanOrEqual(93);
    expect(blueprints[1]!.dragPct).toBeGreaterThanOrEqual(9.5);
  });

  it("reconstructs live chains from multi-entity transfer journeys and settlement splits", () => {
    const txns: Txn[] = [
      mkTxn("dep1", "2026-11-20", 955, "POLAR.SH PAYOUT po_1Q999888777", {
        memo: "NACHA 091000018887776",
      }),
    ];
    const splits = {
      dep1: [
        { account: "revenue:plugin-sales", amount: 1000, memo: "polar gross [settlement:po_1Q999888777]" },
        { account: "cogs:platform-fees", amount: -45, memo: "polar fees [settlement:po_1Q999888777]" },
      ],
    };
    const summary = buildProvenanceSummary({
      txns,
      splits,
      usdIls: 3.65,
      flow: {
        currency: "ILS",
        from: "2026-01-01",
        to: "2026-12-31",
        entities: [],
        txns: [],
        missing: [],
        transfers: {
          moved: 3450,
          fees: 35.75,
          pending: 0,
          journeys: [
            {
              sent: 955,
              received: 3450,
              fee: 35.75,
              legs: [
                {
                  confirmed: true,
                  fee: 10,
                  out: {
                    ref: "llc/t1",
                    entity: "llc",
                    account: "Mercury Checking ••3295",
                    date: "2026-11-21",
                    desc: "WISE US INC OB-261121-LLC-01",
                    native: -955,
                    currency: "USD",
                    amount: -3485.75,
                  },
                  in: {
                    ref: "llc/w1",
                    entity: "llc",
                    account: "Wise USD",
                    date: "2026-11-21",
                    desc: "Transfer from Mercury",
                    native: 945,
                    currency: "USD",
                    amount: 3449.25,
                  },
                },
                {
                  confirmed: true,
                  fee: 25.75,
                  out: {
                    ref: "llc/w2",
                    entity: "llc",
                    account: "Wise USD",
                    date: "2026-11-22",
                    desc: "Wise P99887766 to One Zero",
                    native: -945,
                    currency: "USD",
                    amount: -3449.25,
                  },
                  in: {
                    ref: "il/oz1",
                    entity: "il",
                    account: "One Zero ••1042",
                    date: "2026-11-22",
                    desc: "MASAV WISE OB-261121-LLC-01",
                    native: 3450,
                    currency: "ILS",
                    amount: 3450,
                  },
                },
              ],
            },
          ],
        },
      },
    });

    expect(summary.chains).toHaveLength(1);
    const chain = summary.chains[0]!;
    expect(chain.tier).toBe(3);
    expect(chain.rail).toBe("polar");
    expect(chain.hops).toHaveLength(5);
    expect(chain.grossOriginUsd).toBe(1000);
    expect(chain.finalLandedIls).toBe(3450);
    expect(chain.retentionPct).toBeGreaterThan(94);
  });
});
