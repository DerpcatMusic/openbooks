import { describe, expect, it } from "vite-plus/test";
import {
  assertBalancedPerCurrency,
  assertPeriodOpen,
  benchmarkFxSpreadMinor,
  buildBankTransferLegIn,
  buildBankTransferLegOut,
  buildIntercompanyTransferPair,
  buildOpeningBalanceEntry,
  buildReversalEntry,
  buildSelingerFxEntry,
  cardLiabilityAccount,
  eliminateIntercompany,
  inTransitAccount,
  processorClearingAccount,
  reconcileAccountMinor,
  tradingAccount,
  trialBalancePerCurrency,
  type AccountKind,
  type JournalEntry,
} from "./double-entry.ts";

const kindOf = (accountId: string): AccountKind => {
  if (accountId.startsWith("asset:") || accountId.startsWith("clearing:")) return "asset";
  if (accountId.startsWith("liability:")) return "liability";
  if (accountId.startsWith("equity:")) return "equity";
  if (accountId.startsWith("revenue:")) return "revenue";
  if (accountId.startsWith("expense:")) return "expense";
  throw new Error(`Unknown account prefix: ${accountId}`);
};

describe("account namespaces & guards", () => {
  it("formats canonical trading, clearing, and card liability account ids", () => {
    expect(tradingAccount("usd")).toBe("equity:trading:USD");
    expect(inTransitAccount("ils")).toBe("clearing:in-transit:ILS");
    expect(processorClearingAccount("Stripe Direct!")).toBe("clearing:processor:stripe-direct");
    expect(cardLiabilityAccount("Amex Gold ••1234")).toBe("liability:card:amex-gold-1234");
    expect(() => processorClearingAccount("!!!")).toThrow();
    expect(() => tradingAccount("   ")).toThrow();
  });

  it("enforces per-currency balance and non-zero safe-integer postings", () => {
    expect(() => assertBalancedPerCurrency([])).toThrow();
    expect(() => assertBalancedPerCurrency([{ accountId: "asset:a", currency: "USD", amountMinor: 100 }])).toThrow();
    expect(() =>
      assertBalancedPerCurrency([
        { accountId: "asset:a", currency: "USD", amountMinor: 100 },
        { accountId: "asset:b", currency: "USD", amountMinor: -99 },
      ]),
    ).toThrow(/USD=1/);
    expect(() =>
      assertBalancedPerCurrency([
        { accountId: "asset:a", currency: "USD", amountMinor: 0 },
        { accountId: "asset:b", currency: "USD", amountMinor: 0 },
      ]),
    ).toThrow(/non-zero/);
    expect(() =>
      assertBalancedPerCurrency([
        { accountId: "asset:a", currency: "USD", amountMinor: 10.5 },
        { accountId: "asset:b", currency: "USD", amountMinor: -10.5 },
      ]),
    ).toThrow(/non-zero safe integer/);
    expect(() =>
      assertBalancedPerCurrency([
        { accountId: "asset:a", currency: "USD", amountMinor: 100 },
        { accountId: "asset:b", currency: "ILS", amountMinor: -100 },
      ]),
    ).toThrow(/USD=100.*ILS=-100/);
  });

  it("rejects writes into closed periods, malformed dates, and invalid calendar dates", () => {
    expect(() => assertPeriodOpen("2026-03-01", null)).not.toThrow();
    expect(() => assertPeriodOpen("2026-03-01", "2026-02-28")).not.toThrow();
    expect(() => assertPeriodOpen("2026-02-28", "2026-02-28")).toThrow(/closed through 2026-02-28/);
    expect(() => assertPeriodOpen("2026-01-15", "2026-02-28")).toThrow(/closed through 2026-02-28/);
    expect(() => assertPeriodOpen("2026/03/01")).toThrow(/Invalid entry date/);
    expect(() => assertPeriodOpen("2026-02-31")).toThrow(/not a valid calendar date/);
    expect(() => assertPeriodOpen("2026-03-01", "2026-02-30")).toThrow(/Invalid closedThrough date/);
    expect(() => assertPeriodOpen("2026-03-01", "not-a-date")).toThrow(/Invalid closedThrough date/);
  });
});

describe("3-hop Mercury -> Wise -> One Zero Selinger proof", () => {
  it("conserves USD and ILS independently with zero guessed FX rate and exact clearing zero-out", () => {
    const opening = buildOpeningBalanceEntry({
      id: "open-1",
      entity: "us-llc",
      entryDate: "2026-03-01",
      lines: [{ accountId: "asset:bank:mercury:USD", currency: "USD", amountMinor: 100_000 }],
    });

    // Hop 1a: Mercury sends $1,000.00 ($15.00 wire fee) -> $985.00 in transit
    const hop1a = buildBankTransferLegOut({
      id: "hop-1a",
      entity: "us-llc",
      entryDate: "2026-03-02",
      bankAccount: "asset:bank:mercury:USD",
      currency: "USD",
      grossOutMinor: 100_000,
      feeMinor: 1_500,
    });
    expect(hop1a.postings).toHaveLength(3);

    // Hop 1b: Wise receives $985.00
    const hop1b = buildBankTransferLegIn({
      id: "hop-1b",
      entity: "us-llc",
      entryDate: "2026-03-03",
      bankAccount: "asset:bank:wise:USD",
      currency: "USD",
      amountMinor: 98_500,
    });

    // Hop 2: Wise FX ($5.00 fee, $980.00 -> ₪3,580.00) into ILS in-transit
    const hop2 = buildSelingerFxEntry({
      id: "hop-2",
      entity: "us-llc",
      entryDate: "2026-03-03",
      sourceAccount: "asset:bank:wise:USD",
      destAccount: inTransitAccount("ILS"),
      sentGrossMinor: 98_500,
      sentCurrency: "USD",
      feeMinor: 500,
      receivedMinor: 358_000,
      receivedCurrency: "ILS",
    });

    // Hop 3: One Zero lands ₪3,580.00
    const hop3 = buildBankTransferLegIn({
      id: "hop-3",
      entity: "il-osek",
      entryDate: "2026-03-04",
      bankAccount: "asset:bank:onezero:ILS",
      currency: "ILS",
      amountMinor: 358_000,
    });

    const tb = trialBalancePerCurrency([opening, hop1a, hop1b, hop2, hop3], kindOf);
    expect(tb.allBalanced).toBe(true);

    const usd = tb.byCurrency.USD!;
    expect(usd.sumAll).toBe(0);
    expect(usd.equationDelta).toBe(0);
    expect(usd.accounts["asset:bank:mercury:USD"]).toBe(0);
    expect(usd.accounts["asset:bank:wise:USD"]).toBe(0);
    expect(usd.accounts["clearing:in-transit:USD"]).toBe(0);
    expect(usd.expenses).toBe(2_000); // $15 wire + $5 FX fee
    expect(usd.equity).toBe(100_000); // opening balance
    expect(usd.trading).toBe(-98_000); // debit $980 in equity:trading:USD

    const ils = tb.byCurrency.ILS!;
    expect(ils.sumAll).toBe(0);
    expect(ils.equationDelta).toBe(0);
    expect(ils.accounts["asset:bank:onezero:ILS"]).toBe(358_000);
    expect(ils.accounts["clearing:in-transit:ILS"]).toBe(0);
    expect(ils.trading).toBe(358_000); // credit ₪3,580 in equity:trading:ILS
  });

  it("omits expense:bank-fees posting when feeMinor is 0", () => {
    const leg = buildBankTransferLegOut({
      entity: "us-llc",
      entryDate: "2026-03-02",
      bankAccount: "asset:bank:mercury:USD",
      currency: "USD",
      grossOutMinor: 50_000,
      feeMinor: 0,
    });
    expect(leg.postings).toHaveLength(2);
    expect(leg.postings.some((p) => p.accountId.startsWith("expense:"))).toBe(false);
    expect(() =>
      buildBankTransferLegOut({
        entity: "us-llc",
        entryDate: "2026-03-02",
        bankAccount: "asset:bank:mercury:USD",
        currency: "USD",
        grossOutMinor: 1_000,
        feeMinor: 1_000,
      }),
    ).toThrow(RangeError);
  });

  it("computes signed benchmark FX spread without clamping negative gains to 0", () => {
    // Expected at 3.67: 980 * 3.67 = 3596.60 (359660 agorot); received 358000 -> +1660 cost
    expect(
      benchmarkFxSpreadMinor({
        sentNetMinor: 98_000,
        sentCurrency: "USD",
        receivedMinor: 358_000,
        receivedCurrency: "ILS",
        benchmarkRate: 3.67,
      }),
    ).toBe(1_660);

    // Expected at 3.60: 980 * 3.60 = 3528.00 (352800 agorot); received 358000 -> -5200 gain
    expect(
      benchmarkFxSpreadMinor({
        sentNetMinor: 98_000,
        sentCurrency: "USD",
        receivedMinor: 358_000,
        receivedCurrency: "ILS",
        benchmarkRate: 3.6,
      }),
    ).toBe(-5_200);

    // Exact decimal half-away-from-zero (avoids 1.005 * 100 = 100.49999999999999 -> 100)
    expect(
      benchmarkFxSpreadMinor({
        sentNetMinor: 100,
        sentCurrency: "USD",
        receivedMinor: 100,
        receivedCurrency: "USD",
        benchmarkRate: 1.005,
      }),
    ).toBe(1);
    expect(
      benchmarkFxSpreadMinor({
        sentNetMinor: 300,
        sentCurrency: "USD",
        receivedMinor: 300,
        receivedCurrency: "USD",
        benchmarkRate: 1.005,
      }),
    ).toBe(2);
  });
});

describe("intercompany 5472 pair & consolidation elimination", () => {
  it("eliminates matched cross-currency equity pairs while preserving cash & in-transit balances", () => {
    const pair = buildIntercompanyTransferPair({
      intercompanyRef: "ic-2026-03-01",
      entryDate: "2026-03-01",
      usCashAccount: inTransitAccount("USD"),
      ilCashAccount: inTransitAccount("ILS"),
      usAmountMinor: 98_000,
      ilAmountMinor: 358_000,
    });
    expect(pair.usEntry.postings[0]).toMatchObject({ accountId: "equity:owner-draw:5472", amountMinor: 98_000, currency: "USD" });
    expect(pair.ilEntry.postings[1]).toMatchObject({ accountId: "equity:owner-contribution:from-us-llc", amountMinor: -358_000, currency: "ILS" });

    const out = eliminateIntercompany([pair.usEntry, pair.ilEntry]);
    expect(out.eliminatedRefs).toEqual(["ic-2026-03-01"]);
    expect(out.unmatchedRefs).toEqual([]);

    const tb = trialBalancePerCurrency(out.consolidatedEntries, kindOf);
    expect(tb.allBalanced).toBe(true);
    expect(tb.byCurrency.USD!.accounts["equity:owner-draw:5472"]).toBeUndefined();
    expect(tb.byCurrency.ILS!.accounts["equity:owner-contribution:from-us-llc"]).toBeUndefined();
    expect(tb.byCurrency.USD!.accounts["clearing:in-transit:USD"]).toBe(-98_000);
    expect(tb.byCurrency.ILS!.accounts["clearing:in-transit:ILS"]).toBe(358_000);
  });

  it("eliminates same-currency pairs strictly and rejects mismatched same-currency pairs", () => {
    const ok = buildIntercompanyTransferPair({
      intercompanyRef: "ic-same",
      entryDate: "2026-03-10",
      usCashAccount: "asset:bank:mercury:USD",
      ilCashAccount: "asset:bank:wise:USD",
      usAmountMinor: 50_000,
      ilAmountMinor: 50_000,
      ilCurrency: "USD",
    });
    const out = eliminateIntercompany([ok.usEntry, ok.ilEntry]);
    expect(out.eliminatedRefs).toEqual(["ic-same"]);
    expect(out.consolidatedEntries[0]!.postings.some((p) => p.accountId.startsWith("equity:"))).toBe(false);

    const bad = buildIntercompanyTransferPair({
      intercompanyRef: "ic-bad",
      entryDate: "2026-03-10",
      usCashAccount: "asset:bank:mercury:USD",
      ilCashAccount: "asset:bank:wise:USD",
      usAmountMinor: 50_000,
      ilAmountMinor: 48_500,
      ilCurrency: "USD",
    });
    expect(() => eliminateIntercompany([bad.usEntry, bad.ilEntry])).toThrow(/does not cancel to zero/);
  });

  it("preserves unmatched Dec-31 cash-in-transit leg across period boundary", () => {
    const pair = buildIntercompanyTransferPair({
      intercompanyRef: "ic-dec31",
      entryDate: "2026-12-31",
      usCashAccount: inTransitAccount("USD"),
      ilCashAccount: inTransitAccount("ILS"),
      usAmountMinor: 100_000,
      ilAmountMinor: 365_000,
      ilEntryDate: "2027-01-02",
    });
    const out = eliminateIntercompany([pair.usEntry]);
    expect(out.eliminatedRefs).toEqual([]);
    expect(out.unmatchedRefs).toEqual(["ic-dec31"]);
    expect(out.consolidatedEntries).toEqual([pair.usEntry]);
  });

  it("does not eliminate a pair when one entity side is reversed to zero net equity", () => {
    const pair = buildIntercompanyTransferPair({
      intercompanyRef: "ic-partial-rev",
      entryDate: "2026-04-01",
      usCashAccount: "asset:bank:mercury:USD",
      ilCashAccount: "asset:bank:onezero:ILS",
      usAmountMinor: 100_000,
      ilAmountMinor: 365_000,
    });
    const usRev = buildReversalEntry(pair.usEntry, "2026-04-02", "US wire recalled");
    const out = eliminateIntercompany([{ ...pair.usEntry, status: "reversed" }, usRev, pair.ilEntry]);
    expect(out.eliminatedRefs).toEqual([]);
    expect(out.unmatchedRefs).toEqual(["ic-partial-rev"]);
    expect(out.consolidatedEntries).toHaveLength(3);
    const tb = trialBalancePerCurrency(out.consolidatedEntries, kindOf);
    expect(tb.allBalanced).toBe(true);
    expect(tb.byCurrency.ILS!.trading).toBe(0);
    expect(tb.byCurrency.ILS!.accounts["equity:owner-contribution:from-us-llc"]).toBe(-365_000);
  });

  it("preserves non-intercompany equity accounts and skips zero-net equity-only entries cleanly", () => {
    const usPure: JournalEntry = {
      id: "ic-eq-us",
      entity: "us-llc",
      entryDate: "2026-05-01",
      kind: "intercompany-draw",
      status: "posted",
      memo: "Self-canceling equity reclass",
      intercompanyRef: "ic-eq-only",
      postings: [
        { accountId: "equity:owner-draw:5472", currency: "USD", amountMinor: 10_000 },
        { accountId: "equity:owner-contribution:reclass", currency: "USD", amountMinor: -10_000 },
      ],
    };
    const ilPure: JournalEntry = {
      id: "ic-eq-il",
      entity: "il-osek",
      entryDate: "2026-05-01",
      kind: "intercompany-contribution",
      status: "posted",
      memo: "Self-canceling equity reclass",
      intercompanyRef: "ic-eq-only",
      postings: [
        { accountId: "equity:owner-draw:reclass", currency: "USD", amountMinor: 10_000 },
        { accountId: "equity:owner-contribution:from-us-llc", currency: "USD", amountMinor: -10_000 },
      ],
    };
    // Each entity nets to 0 IC equity, so nothing is silently stripped as a matched cross-entity transfer.
    const outPure = eliminateIntercompany([usPure, ilPure]);
    expect(outPure.eliminatedRefs).toEqual([]);
    expect(outPure.unmatchedRefs).toEqual(["ic-eq-only"]);
    expect(outPure.consolidatedEntries).toHaveLength(2);

    const pairWithRetained: JournalEntry[] = [
      {
        id: "ic-ret-us",
        entity: "us-llc",
        entryDate: "2026-05-02",
        kind: "intercompany-draw",
        status: "posted",
        memo: "Draw against retained earnings",
        intercompanyRef: "ic-ret",
        postings: [
          { accountId: "equity:owner-draw:5472", currency: "USD", amountMinor: 20_000 },
          { accountId: "equity:retained-earnings", currency: "USD", amountMinor: -20_000 },
        ],
      },
      {
        id: "ic-ret-il",
        entity: "il-osek",
        entryDate: "2026-05-02",
        kind: "intercompany-contribution",
        status: "posted",
        memo: "Contribution",
        intercompanyRef: "ic-ret",
        postings: [
          { accountId: "asset:bank:onezero:USD", currency: "USD", amountMinor: 20_000 },
          { accountId: "equity:owner-contribution:from-us-llc", currency: "USD", amountMinor: -20_000 },
        ],
      },
    ];
    const outRet = eliminateIntercompany(pairWithRetained);
    expect(outRet.eliminatedRefs).toEqual(["ic-ret"]);
    const tb = trialBalancePerCurrency(outRet.consolidatedEntries, kindOf);
    expect(tb.allBalanced).toBe(true);
    expect(tb.byCurrency.USD!.accounts["equity:retained-earnings"]).toBe(-20_000);
    expect(tb.byCurrency.USD!.accounts["equity:owner-draw:5472"]).toBeUndefined();
    expect(tb.byCurrency.USD!.accounts["equity:owner-contribution:from-us-llc"]).toBeUndefined();
  });
});

describe("immutable reversals, opening balances, reconciliation & trial balance", () => {
  it("reverses posted entries immutably, enforces period locks, and refuses draft/already-reversed entries", () => {
    const original: JournalEntry = {
      id: "je-1",
      entity: "us-llc",
      entryDate: "2026-02-15",
      kind: "revenue",
      status: "posted",
      memo: "Customer invoice",
      postings: [
        { accountId: "asset:bank:mercury:USD", currency: "USD", amountMinor: 25_000 },
        { accountId: "revenue:sales", currency: "USD", amountMinor: -25_000 },
      ],
    };

    const rev = buildReversalEntry(original, "2026-03-05", "Refund", { id: "je-1-rev", closedThrough: "2026-02-28" });
    expect(rev.reversesId).toBe("je-1");
    expect(rev.status).toBe("posted");
    expect(rev.postings.map((p) => p.amountMinor)).toEqual([-25_000, 25_000]);

    expect(() => buildReversalEntry(original, "2026-02-20", undefined, { closedThrough: "2026-02-28" })).toThrow(/closed through/);
    expect(() => buildReversalEntry({ ...original, status: "draft" }, "2026-03-05")).toThrow(/draft/);
    expect(() => buildReversalEntry({ ...original, status: "reversed" }, "2026-03-05")).toThrow(/already reversed/);

    const tb = trialBalancePerCurrency([{ ...original, status: "reversed" }, rev], kindOf);
    expect(tb.allBalanced).toBe(true);
    expect(tb.byCurrency.USD!.accounts["asset:bank:mercury:USD"]).toBe(0);
    expect(tb.byCurrency.USD!.revenue).toBe(0);
  });

  it("balances mid-life assets and card liabilities and reconciles statements exactly", () => {
    const open = buildOpeningBalanceEntry({
      entity: "us-llc",
      entryDate: "2026-01-01",
      lines: [
        { accountId: "asset:bank:mercury:USD", currency: "USD", amountMinor: 500_000 },
        { accountId: cardLiabilityAccount("amex"), currency: "USD", amountMinor: -75_000 },
      ],
    });
    const tb = trialBalancePerCurrency([open], kindOf);
    expect(tb.allBalanced).toBe(true);
    expect(tb.byCurrency.USD!.assets).toBe(500_000);
    expect(tb.byCurrency.USD!.liabilities).toBe(75_000);
    expect(tb.byCurrency.USD!.equity).toBe(425_000);

    expect(reconcileAccountMinor(500_000, [25_000, -10_000, -1_500], 513_500)).toEqual({
      expectedClosingMinor: 513_500,
      statementClosingMinor: 513_500,
      deltaMinor: 0,
      reconciled: true,
    });
    expect(reconcileAccountMinor(500_000, [-10_000], 489_900)).toEqual({
      expectedClosingMinor: 490_000,
      statementClosingMinor: 489_900,
      deltaMinor: -100,
      reconciled: false,
    });
  });

  it("excludes draft entries from trial balance and verifies full accounting equation", () => {
    const open = buildOpeningBalanceEntry({
      entity: "us-llc",
      entryDate: "2026-01-01",
      lines: [{ accountId: "asset:bank:mercury:USD", currency: "USD", amountMinor: 100_000 }],
    });
    const sale: JournalEntry = {
      id: "sale-1",
      entity: "us-llc",
      entryDate: "2026-01-10",
      kind: "revenue",
      status: "posted",
      memo: "Sale",
      postings: [
        { accountId: "asset:bank:mercury:USD", currency: "USD", amountMinor: 40_000 },
        { accountId: "revenue:saas", currency: "USD", amountMinor: -40_000 },
      ],
    };
    const expense: JournalEntry = {
      id: "exp-1",
      entity: "us-llc",
      entryDate: "2026-01-11",
      kind: "expense",
      status: "posted",
      memo: "Hosting",
      postings: [
        { accountId: "expense:hosting", currency: "USD", amountMinor: 12_000 },
        { accountId: cardLiabilityAccount("amex"), currency: "USD", amountMinor: -12_000 },
      ],
    };
    const draft: JournalEntry = {
      id: "draft-1",
      entity: "us-llc",
      entryDate: "2026-01-12",
      kind: "revenue",
      status: "draft",
      memo: "Ignored draft",
      postings: [
        { accountId: "asset:bank:mercury:USD", currency: "USD", amountMinor: 999_999 },
        { accountId: "revenue:saas", currency: "USD", amountMinor: -999_999 },
      ],
    };

    const tb = trialBalancePerCurrency([open, sale, expense, draft], kindOf);
    expect(tb.allBalanced).toBe(true);
    expect(tb.byCurrency.USD).toMatchObject({
      assets: 140_000,
      liabilities: 12_000,
      equity: 100_000,
      trading: 0,
      revenue: 40_000,
      expenses: 12_000,
      sumAll: 0,
      equationDelta: 0,
      balanced: true,
    });
  });
});
