import { describe, expect, it } from "vite-plus/test";
import { brokenSplits, reconcileSettlements, type SettlementPayerConfig, type SettlementRow } from "./index.ts";

describe("settlement-to-payout gross-to-net reconciliation", () => {
  const cfg: SettlementPayerConfig = {
    payer: "ASCAP",
    seller: "Example Studio LLC",
    effectiveDate: "2026-03-01",
    accounts: {
      gross: "revenue:music-royalties",
      fees: "cogs:platform-fees",
      withholding: "expense:foreign-withholding",
    },
    bankMatch: "ascap",
  };

  const royalty: SettlementRow = {
    externalId: "ASCAP-2026-Q2-01",
    payer: "ASCAP",
    date: "2026-06-15",
    rightsPeriod: "2026-Q1",
    territory: "US",
    currency: "USD",
    gross: 1000,
    fees: 30,
    refunds: 0,
    withholding: 100,
    net: 870,
  };

  const bank = [{ id: "tx-mercury-1", date: "2026-06-17", amount: 870, desc: "ASCAP Distribution", memo: "Royalty payout" }];

  it("matches net deposit to gross/fees/withholding split without double counting and is idempotent on re-import", () => {
    const first = reconcileSettlements([royalty], bank, {}, cfg);
    expect(first.summary).toMatchObject({
      matched: 1,
      alreadyMatched: 0,
      unmatched: 0,
      mathMismatch: 0,
      totalGross: 1000,
      totalFees: 30,
      totalWithholding: 100,
      totalNet: 870,
    });
    const split = first.splitsPatch["tx-mercury-1"]!;
    expect(split).toHaveLength(3);
    expect(split.map((l) => [l.account, l.amount])).toEqual([
      ["revenue:music-royalties", 1000],
      ["cogs:platform-fees", -30],
      ["expense:foreign-withholding", -100],
    ]);

    // Re-importing the exact same settlement changes nothing
    const second = reconcileSettlements([royalty], bank, first.splitsPatch, cfg);
    expect(second.summary).toMatchObject({ matched: 0, alreadyMatched: 1, unmatched: 0 });
    expect(second.splitsPatch).toEqual({});
  });

  it("flags unmatched settlements, math mismatches, pre-effective-date payouts, and broken splits after bank re-import", () => {
    const preTransition: SettlementRow = { ...royalty, externalId: "ASCAP-2026-Q1", date: "2026-02-10", net: 870 };
    const badMath: SettlementRow = { ...royalty, externalId: "ASCAP-BAD", net: 850 };
    const res = reconcileSettlements([preTransition, badMath], [], {}, cfg);
    expect(res.items[0]).toMatchObject({ status: "unmatched", beforeEffectiveDate: true });
    expect(res.items[1]).toMatchObject({ status: "math_mismatch", variance: 20 });

    // If bank deposit changes from $870 to $865 on re-import, brokenSplits catches the dropped split explicitly
    const first = reconcileSettlements([royalty], bank, {}, cfg);
    const broken = brokenSplits([{ id: "tx-mercury-1", date: "2026-06-17", desc: "ASCAP Distribution", amount: 865 }], first.splitsPatch);
    expect(broken).toHaveLength(1);
    expect(broken[0]).toMatchObject({ id: "tx-mercury-1", txnAmount: 865, splitTotal: 870, diff: -5, problem: "sum" });
  });

  it("preserves existing settlement matches and never overwrites another settlement's deposit on partial re-import", () => {
    const sA = {
      externalId: "pay-A",
      payer: "Polar",
      date: "2026-04-01",
      currency: "USD",
      gross: 100,
      fees: 10,
      refunds: 0,
      withholding: 0,
      net: 90,
    };
    const sB = {
      externalId: "pay-B",
      payer: "Polar",
      date: "2026-04-02",
      currency: "USD",
      gross: 100,
      fees: 10,
      refunds: 0,
      withholding: 0,
      net: 90,
    };
    const deposits = [
      { id: "dep-1", date: "2026-04-02", amount: 90, desc: "Polar Payout" },
      { id: "dep-2", date: "2026-04-04", amount: 90, desc: "Polar Payout" },
    ];
    const cfg = {
      payer: "Polar",
      seller: "LLC",
      accounts: { gross: "revenue:plugin-sales", fees: "cogs:platform-fees" },
    };
    const first = reconcileSettlements([sA, sB], deposits, {}, cfg);
    expect(first.items.map((i) => [i.settlement.externalId, i.bankTxnId, i.status])).toEqual([
      ["pay-A", "dep-1", "matched"],
      ["pay-B", "dep-2", "matched"],
    ]);
    // Re-importing only sB (whose date is closer to dep-1!) must keep dep-2 and NEVER touch dep-1.
    const subset = reconcileSettlements([sB], deposits, first.splitsPatch, cfg);
    expect(subset.items[0]).toMatchObject({ bankTxnId: "dep-2", status: "already_matched" });
    expect(subset.splitsPatch).toEqual({});
    // Importing a brand new sC of $90 when both dep-1 and dep-2 are owned by pay-A/pay-B must NOT overwrite either.
    const sC = { ...sB, externalId: "pay-C", date: "2026-04-03" };
    const third = reconcileSettlements([sC], deposits, first.splitsPatch, cfg);
    expect(third.items[0]?.status).toBe("unmatched");
    expect(third.splitsPatch).toEqual({});
  });

  it("enforces currency compatibility, directional lag window [s.date - 1, s.date + window], and rightsPeriod vs effectiveDate", () => {
    const ilsDeposit = { id: "tx-ils", date: "2026-06-16", amount: 870, currency: "ILS", desc: "ASCAP Distribution" };
    const usdDeposit = { id: "tx-usd", date: "2026-06-16", amount: 870, currency: "USD", desc: "ASCAP Distribution" };
    const earlyDeposit = { id: "tx-early", date: "2026-06-12", amount: 870, currency: "USD", desc: "ASCAP Distribution" };
    const skewDeposit = { id: "tx-skew", date: "2026-06-14", amount: 870, currency: "USD", desc: "ASCAP Distribution" };

    // Currency mismatch never matches
    expect(reconcileSettlements([royalty], [ilsDeposit], {}, cfg).items[0]?.status).toBe("unmatched");
    // 3 days before settlement date is outside directional lag window [-1, +10]
    expect(reconcileSettlements([royalty], [earlyDeposit], {}, cfg).items[0]?.status).toBe("unmatched");
    // 1 day before settlement date is allowed (timezone skew)
    expect(reconcileSettlements([royalty], [skewDeposit], {}, cfg).items[0]).toMatchObject({ status: "matched", bankTxnId: "tx-skew" });
    // Exact currency match works; rightsPeriod "2026-Q1" predates effectiveDate "2026-03-01"
    const q1Res = reconcileSettlements([royalty], [usdDeposit], {}, cfg);
    expect(q1Res.items[0]).toMatchObject({ status: "matched", bankTxnId: "tx-usd", beforeEffectiveDate: true });
    // rightsPeriod "2026-Q2" starts after effectiveDate "2026-03-01"
    const q2Res = reconcileSettlements([{ ...royalty, externalId: "ASCAP-Q2", rightsPeriod: "2026-Q2" }], [usdDeposit], {}, cfg);
    expect(q2Res.items[0]).toMatchObject({ status: "matched", beforeEffectiveDate: false });
  });
});
