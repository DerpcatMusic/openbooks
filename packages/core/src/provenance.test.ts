import { describe, expect, it } from "vite-plus/test";
import { allocateHamiltonMinorUnits, buildProvenanceMemoToken, currencyScale, traceCrossRailProvenance } from "./provenance.ts";
import { suggestTransfers, type TransferRow } from "./transfers.ts";

describe("Cross-Rail Transaction Provenance & Hamilton Minor-Unit Attribution", () => {
  it("matches Stripe -> Mercury at Tier 3 (evidence=3) via 15-digit NACHA ACH traceId over decoy same-amount payouts", () => {
    const stripeOut: TransferRow = {
      entity: "llc",
      id: "bt_po_1",
      date: "2026-05-10",
      amount: -842.15,
      currency: "USD",
      account: "Stripe USD",
      desc: "Stripe Payout",
      category: "ask",
      link: { to: { amount: 842.15, currency: "USD" }, payoutId: "po_1Rabc", traceId: "091000019482716", descriptor: "STRIPE" },
    };
    const mercuryDecoy: TransferRow = {
      entity: "llc",
      id: "m_decoy",
      date: "2026-05-10",
      amount: 842.15,
      currency: "USD",
      account: "Mercury Checking ••3295",
      desc: "STRIPE TRANSFER",
      category: "ask",
      link: { traceId: "091000010000001", descriptor: "STRIPE" },
    };
    const mercuryReal: TransferRow = {
      entity: "llc",
      id: "m_real",
      date: "2026-05-12",
      amount: 842.15,
      currency: "USD",
      account: "Mercury Checking ••3295",
      desc: "STRIPE TRANSFER",
      category: "ask",
      link: { traceId: "091000019482716", descriptor: "STRIPE" },
    };

    const matches = suggestTransfers([stripeOut, mercuryDecoy, mercuryReal], []);
    expect(matches[0]).toMatchObject({ out: { id: "bt_po_1" }, in: { id: "m_real" }, evidence: 3 });
  });

  it("chains Polar -> Mercury -> Wise -> One Zero ILS and apportions landed agorot across child orders with zero drift", () => {
    const rows: TransferRow[] = [
      {
        entity: "llc",
        id: "pol_po_1",
        date: "2026-06-01",
        amount: -195.8,
        currency: "USD",
        account: "Polar USD",
        desc: "Polar Payout",
        category: "ask",
        link: { to: { amount: 195.8, currency: "USD" }, payoutId: "po_polar_1", descriptor: "POLAR" },
      },
      {
        entity: "llc",
        id: "merc_in_1",
        date: "2026-06-02",
        amount: 195.8,
        currency: "USD",
        account: "Mercury Checking ••3295",
        desc: "POLAR",
        memo: "POLAR PAYOUT",
        category: "ask",
        link: { descriptor: "POLAR" },
      },
      {
        entity: "llc",
        id: "merc_out_1",
        date: "2026-06-03",
        amount: -195.8,
        currency: "USD",
        account: "Mercury Checking ••3295",
        desc: "Wise US Inc",
        memo: "P98127364 OB-260603-A1B2",
        category: "ask",
        link: { ref: "P98127364", partnerRef: "P98127364" },
      },
      {
        entity: "llc",
        id: "wise_in_1",
        date: "2026-06-03",
        amount: 195.8,
        currency: "USD",
        account: "Wise USD",
        desc: "Received money from Dolmen Gate Media LLC",
        category: "ask",
        link: { partnerRef: "P98127364" },
      },
      {
        entity: "llc",
        id: "wise_out_1",
        date: "2026-06-03",
        amount: -195.8,
        currency: "USD",
        account: "Wise USD",
        desc: "Sent money to Daniel Elmaliah",
        category: "ask",
        link: { to: { amount: 706.42, currency: "ILS" }, transferId: "TRANSFER-9918273", partnerRef: "OB-260603-A1B2" },
      },
      {
        entity: "il",
        id: "oz_in_1",
        date: "2026-06-04",
        amount: 706.42,
        currency: "ILS",
        account: "One Zero ••8821",
        desc: "CITIBANK MASAV OB-260603-A1B2",
        category: "ask",
        link: { partnerRef: "OB-260603-A1B2" },
      },
    ];

    const batchItems = new Map([
      [
        "llc/pol_po_1",
        [
          { id: "ord_1", label: "BUFFR 1.0 #1", grossMinor: 6900, feeMinor: 316 },
          { id: "ord_2", label: "BUFFR 1.0 #2", grossMinor: 6900, feeMinor: 316 },
          { id: "ord_3", label: "BUFFR 1.0 #3", grossMinor: 6900, feeMinor: 488 },
        ],
      ],
    ]);

    const journeys = traceCrossRailProvenance(rows, [], {
      convert: (amt, from, to) => (from === "USD" && to === "ILS" ? Math.round(amt * 3.65 * 100) / 100 : null),
      batchItemsByPayoutRowRef: batchItems,
    });

    expect(journeys).toHaveLength(1);
    const j = journeys[0]!;
    expect(j.legs).toHaveLength(3);
    expect(j.originAccount).toBe("Polar USD");
    expect(j.destinationAccount).toBe("One Zero ••8821");
    expect(j.landedAmount).toBe(706.42);
    expect(j.minTier).toBeGreaterThanOrEqual(2);
    expect(j.allocations).toHaveLength(3);
    const sumLandedAgorot = j.allocations!.reduce((s, a) => s + a.landedMinor, 0);
    expect(sumLandedAgorot).toBe(70642);
  });

  it("allocates odd remainders deterministically via Hamilton Largest-Remainder", () => {
    const items = [
      { id: "a", label: "Order A", grossMinor: 3333, feeMinor: 0 },
      { id: "b", label: "Order B", grossMinor: 3333, feeMinor: 0 },
      { id: "c", label: "Order C", grossMinor: 3334, feeMinor: 0 },
    ];
    const out = allocateHamiltonMinorUnits(items, 10001, 250);
    expect(out.reduce((s, x) => s + x.landedMinor, 0)).toBe(10001);
    expect(out.reduce((s, x) => s + x.bridgeFeeAllocatedMinor, 0)).toBe(250);
    expect(buildProvenanceMemoToken("2026-06-04", "pol_po_1")).toMatch(/^OB-260604-[A-Z0-9]{4}$/);
  });

  it("flags missing FX explicitly instead of pretending 100% retention and scales ISO 4217 minor units", () => {
    expect(currencyScale("JPY")).toBe(1);
    expect(currencyScale("KRW")).toBe(1);
    expect(currencyScale("KWD")).toBe(1000);
    expect(currencyScale("USD")).toBe(100);

    const rows: TransferRow[] = [
      { entity: "llc", id: "o1", date: "2026-06-01", amount: -100, currency: "USD", account: "Mercury", desc: "Wire", category: "ask" },
      { entity: "jp", id: "i1", date: "2026-06-02", amount: 15000, currency: "JPY", account: "JP Bank", desc: "Wire in", category: "ask" },
    ];
    // Confirmed pair with no FX rate available must NOT claim retentionPct: 100.
    const noFx = traceCrossRailProvenance(rows, [{ confirmed: [{ out: "llc/o1", in: "jp/i1" }] }]);
    expect(noFx).toHaveLength(1);
    expect(noFx[0]).toMatchObject({ missingFx: true, retentionPct: 0, totalImpliedLeakageInDest: 0 });

    // With FX rate present, JPY uses 0-decimal scaling (scale=1) for landedMinor allocation.
    const batchItems = new Map([["llc/o1", [{ id: "ord1", label: "Order", grossMinor: 10000, feeMinor: 0 }]]]);
    const withFx = traceCrossRailProvenance(rows, [{ confirmed: [{ out: "llc/o1", in: "jp/i1" }] }], {
      convert: (amt, from, to) => (from === "USD" && to === "JPY" ? amt * 152 : null),
      batchItemsByPayoutRowRef: batchItems,
    });
    expect(withFx[0]?.missingFx).toBeUndefined();
    expect(withFx[0]?.totalImpliedLeakageInDest).toBe(200);
    expect(withFx[0]?.allocations?.[0]?.landedMinor).toBe(15000);
    expect(withFx[0]?.allocations?.[0]?.bridgeFeeAllocatedMinor).toBe(200);
  });
});
