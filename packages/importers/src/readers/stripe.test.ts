import { suggestTransfers, type TransferRow } from "@openbooks/core";
import { Schema, StatementRow } from "@openbooks/schema";
import { describe, expect, it } from "vite-plus/test";
import { read, type ReadContext } from "../read.ts";
import { uid } from "../uid.ts";
import { parseStripeFeeDetails, stripeCsv, stripeJson } from "./stripe.ts";

const ctx: ReadContext = {
  meta: { name: "Matari Audio LLC", kind: "us-llc", currency: "USD" },
  profile: {},
  csvProfiles: [],
  siblingPdfPeriods: () => [],
};

const enc = (s: string) => new TextEncoder().encode(s);

describe("Stripe Balance Transactions reader (JSON + CSV)", () => {
  it("books charge gross + itemized fees, refunds, disputes, and payouts so net reconciles to the exact cent against /v1/balance", () => {
    const syncDoc = {
      source: "stripe",
      syncedAt: "2026-11-20T12:00:00+00:00",
      balance: {
        // Remaining balance after payout of $96.80:
        // Charge 1 net (+$96.80) - Payout 1 (-$96.80) + Charge 2 FX net (+$191.20) + Refund (-$25.00 + $0.30 = -$24.70) + Dispute (-$50.00 - $15.00 = -$65.00)
        // = 96.80 - 96.80 + 191.20 - 24.70 - 65.00 = 101.50 ($50.00 available + $51.50 pending)
        available: [{ amount: 5000, currency: "usd" }],
        pending: [{ amount: 5150, currency: "usd" }],
      },
      payouts: [
        {
          id: "po_1Qabc123",
          object: "payout",
          amount: 9680,
          currency: "usd",
          arrival_date: Date.UTC(2026, 10, 14) / 1000, // 2026-11-14
        },
      ],
      transactions: [
        {
          id: "txn_charge_1",
          object: "balance_transaction",
          amount: 10000,
          fee: 320,
          net: 9680,
          currency: "usd",
          created: Date.UTC(2026, 10, 10, 10, 0, 0) / 1000, // 2026-11-10
          available_on: Date.UTC(2026, 10, 12) / 1000,
          type: "charge",
          reporting_category: "charge",
          source: "ch_1Q001",
          description: "KONTRA license",
          fee_details: [{ amount: 320, currency: "usd", type: "stripe_fee", description: "Stripe processing fees" }],
        },
        {
          id: "txn_payout_1",
          object: "balance_transaction",
          amount: -9680,
          fee: 0,
          net: -9680,
          currency: "usd",
          created: Date.UTC(2026, 10, 12, 8, 0, 0) / 1000, // 2026-11-12
          available_on: Date.UTC(2026, 10, 14) / 1000,
          type: "payout",
          reporting_category: "payout",
          source: "po_1Qabc123",
          description: "STRIPE PAYOUT",
          fee_details: [],
        },
        {
          id: "txn_charge_fx",
          object: "balance_transaction",
          amount: 20000,
          fee: 880,
          net: 19120,
          currency: "usd",
          created: Date.UTC(2026, 10, 15, 14, 0, 0) / 1000, // 2026-11-15
          available_on: Date.UTC(2026, 10, 18) / 1000,
          type: "payment",
          reporting_category: "charge",
          source: "py_1Q002",
          description: "BUFFR EU bundle",
          exchange_rate: 1.0845,
          fee_details: [
            { amount: 610, currency: "usd", type: "stripe_fee", description: "Stripe processing fees" },
            { amount: 200, currency: "usd", type: "stripe_fee", description: "Currency conversion fee (FX)" },
            { amount: 70, currency: "usd", type: "application_fee", description: "Connect application fee" },
          ],
        },
        {
          id: "txn_refund_1",
          object: "balance_transaction",
          amount: -2500,
          fee: -30, // Stripe refunded $0.30 of fee -> net = -25.00 - (-0.30) = -24.70
          net: -2470,
          currency: "usd",
          created: Date.UTC(2026, 10, 16, 9, 0, 0) / 1000, // 2026-11-16
          available_on: Date.UTC(2026, 10, 16) / 1000,
          type: "refund",
          reporting_category: "refund",
          source: "re_1Q003",
          description: "Partial refund for ch_1Q001",
          fee_details: [{ amount: -30, currency: "usd", type: "stripe_fee", description: "Stripe fee refund" }],
        },
        {
          id: "txn_dispute_1",
          object: "balance_transaction",
          amount: -5000,
          fee: 1500, // $15.00 dispute fee -> net = -50.00 - 15.00 = -65.00
          net: -6500,
          currency: "usd",
          created: Date.UTC(2026, 10, 18, 11, 0, 0) / 1000, // 2026-11-18
          available_on: Date.UTC(2026, 10, 18) / 1000,
          type: "adjustment",
          reporting_category: "dispute",
          source: "dp_1Q004",
          description: "Chargeback withdrawal for ch_999",
          fee_details: [{ amount: 1500, currency: "usd", type: "stripe_fee", description: "Dispute fee" }],
        },
      ],
    };

    const text = JSON.stringify(syncDoc);
    const out = read({ name: "stripe-sync.json", bytes: enc(text) }, ctx);

    // Every emitted row conforms to @openbooks/schema StatementRow
    for (const r of out.rows) expect(Schema.is(StatementRow)(r)).toBe(true);

    // Check exact row breakdown
    expect(out.rows.map((r) => [r.date, r.amount, r.kind, r.mcat, r.desc])).toEqual([
      ["2026-11-10", 100, "charge", "Sales", "KONTRA license"],
      ["2026-11-10", -3.2, "stripe_fee", "Fees", "Stripe Fee"],
      ["2026-11-12", -96.8, "payout", "Transfer", "STRIPE PAYOUT"],
      ["2026-11-15", 200, "payment", "Sales", "BUFFR EU bundle"],
      ["2026-11-15", -8.8, "stripe_fee", "Fees", "Stripe Fee"],
      ["2026-11-16", -25, "refund", "Refund", "Partial refund for ch_1Q001"],
      ["2026-11-16", 0.3, "stripe_fee", "Fees", "Stripe Fee"],
      ["2026-11-18", -50, "dispute", "Dispute", "Chargeback withdrawal for ch_999"],
      ["2026-11-18", -15, "stripe_fee", "Fees", "Stripe Fee"],
    ]);

    // Check FX & fee_details breakdown metadata
    const fxFeeRow = out.rows.find((r) => r.key === "txn_charge_fx:fee")!;
    expect(fxFeeRow.memo).toContain("stripe_fee=6.10");
    expect(fxFeeRow.memo).toContain("fx_fee=2.00");
    expect(fxFeeRow.memo).toContain("application_fee=0.70");
    expect(fxFeeRow.memo).toContain("exchange_rate=1.0845");

    // Check refund & dispute metadata
    expect(out.rows.find((r) => r.key === "txn_refund_1")!.memo).toContain("[refund]");
    expect(out.rows.find((r) => r.key === "txn_dispute_1")!.memo).toContain("[dispute]");

    // Check TransferLink on payout
    const payoutRow = out.rows.find((r) => r.key === "txn_payout_1")!;
    expect(payoutRow.link).toEqual({
      to: { amount: 96.8, currency: "USD" },
      eta: "2026-11-14",
      ref: "po_1Qabc123",
      payoutId: "po_1Qabc123",
      party: "Stripe Payout",
    });

    // Exact cent reconciliation against /v1/balance (available + pending = 101.50)
    expect(out.checks).toEqual([
      {
        file: "stripe-sync.json",
        label: "Stripe USD",
        period: ["2026-11-10", "2026-11-20"],
        parsed: 101.5,
        total: 101.5,
        balance: true,
      },
    ]);
  });

  it("matches Stripe payouts against Mercury (COLUMN NA MERCURY) and Israeli bank deposits via @openbooks/core transfers.ts", () => {
    const syncDoc = {
      source: "stripe",
      transactions: [
        {
          id: "txn_po_usd",
          amount: -48525,
          fee: 0,
          net: -48525,
          currency: "usd",
          created: Date.UTC(2026, 10, 10) / 1000, // 2026-11-10
          available_on: Date.UTC(2026, 10, 13) / 1000, // 2026-11-13
          type: "payout",
          source: "po_mercury_99",
          description: "STRIPE PAYOUT",
        },
        {
          id: "txn_po_ils",
          amount: -182050,
          fee: 0,
          net: -182050,
          currency: "ils",
          created: Date.UTC(2026, 10, 10) / 1000,
          available_on: Date.UTC(2026, 10, 15) / 1000, // 5 days after created, 0 days from eta!
          type: "payout",
          source: "po_il_77",
          description: "STRIPE ILS PAYOUT",
        },
      ],
    };

    const { rows } = stripeJson({ name: "stripe-sync.json", bytes: enc(JSON.stringify(syncDoc)) });

    const transferPool: TransferRow[] = [
      ...rows.map((r, i) => ({
        entity: i === 0 ? "llc" : "il",
        id: uid(r),
        date: r.date,
        amount: r.amount,
        currency: r.currency ?? "USD",
        account: r.account,
        desc: r.desc,
        category: "ask",
        memo: r.memo,
        link: r.link,
      })),
      {
        entity: "llc",
        id: "merc_dep_1",
        date: "2026-11-13",
        amount: 485.25,
        currency: "USD",
        account: "Mercury Checking ••3210",
        desc: "STRIPE",
        memo: "COLUMN NA MERCURY ACH CREDIT",
        category: "ask",
      },
      {
        entity: "il",
        id: "oz_dep_1",
        date: "2026-11-15",
        amount: 1820.5,
        currency: "ILS",
        account: "One Zero ••4567",
        desc: "STRIPE ISRAEL",
        memo: "העברה בנקאית",
        category: "ask",
      },
    ];

    const matches = suggestTransfers(transferPool, []);
    expect(matches).toHaveLength(2);
    // Without a shared traceId/payoutId on the Mercury deposit, exact `link.to` (485.25 USD) scores Tier 2 (not fake self-matched Tier 3).
    const mercMatch = matches.find((m) => m.in.id === "merc_dep_1");
    expect(mercMatch).toMatchObject({
      in: { id: "merc_dep_1", amount: 485.25 },
      evidence: 2,
      diff: 0,
      fee: 0,
    });
    // Because `eta: "2026-11-15"` and exact `link.to` (1820.50 ILS) were populated on TransferLink, the 5-day settlement lag has gap === 0 and Tier 2!
    const ozMatch = matches.find((m) => m.in.id === "oz_dep_1");
    expect(ozMatch).toMatchObject({
      in: { id: "oz_dep_1", amount: 1820.5 },
      evidence: 2,
      gap: 0,
      diff: 0,
    });
    // When the bank deposit DOES carry Stripe's payout ID, cross-leg matching genuinely promotes to Tier 3.
    const withPayoutId = transferPool.map((x) => (x.id === "merc_dep_1" ? { ...x, memo: "COLUMN NA STRIPE PAYOUT po_mercury_99" } : x));
    const traceMatches = suggestTransfers(withPayoutId, []);
    expect(traceMatches.find((m) => m.in.id === "merc_dep_1")).toMatchObject({ evidence: 3, diff: 0, fee: 0 });
  });

  it("ingests Stripe Dashboard Balance Transaction CSV exports with identical UIDs to live API sync", () => {
    const csv = [
      "id,Type,Source,Amount,Fee,Net,Currency,Created (UTC),Available On (UTC),Description,Customer Facing Amount,Customer Facing Currency,Transfer,Transfer Date (UTC)",
      "txn_payout_csv,payout,po_csv_1,-96.80,0.00,-96.80,usd,2026-11-12 08:00,2026-11-14 00:00,STRIPE PAYOUT,,,po_csv_1,2026-11-14 00:00",
      "txn_ch_csv,charge,ch_csv_1,100.00,3.20,96.80,usd,2026-11-10 10:00,2026-11-12 00:00,KURV plugin,100.00,usd,po_csv_1,2026-11-14 00:00",
    ].join("\n");

    const fromCsv = read({ name: "balance_history.csv", bytes: enc(csv) }, ctx);
    expect(fromCsv.rows).toHaveLength(3);

    const apiEquivalent = stripeJson({
      name: "stripe-sync.json",
      bytes: enc(
        JSON.stringify({
          source: "stripe",
          transactions: [
            {
              id: "txn_ch_csv",
              type: "charge",
              source: "ch_csv_1",
              amount: 10000,
              fee: 320,
              net: 9680,
              currency: "usd",
              created: Date.UTC(2026, 10, 10, 10, 0) / 1000,
              available_on: Date.UTC(2026, 10, 12, 0, 0) / 1000,
              description: "KURV plugin",
            },
            {
              id: "txn_payout_csv",
              type: "payout",
              source: "po_csv_1",
              amount: -9680,
              fee: 0,
              net: -9680,
              currency: "usd",
              created: Date.UTC(2026, 10, 12, 8, 0) / 1000,
              available_on: Date.UTC(2026, 10, 14, 0, 0) / 1000,
              description: "STRIPE PAYOUT",
            },
          ],
        }),
      ),
    });

    // Exact UID parity ensures dropping a CSV then connecting the live Stripe API never double-counts a single row
    expect(fromCsv.rows.map((r) => uid(r))).toEqual(apiEquivalent.rows.map((r) => uid(r)));
    expect(fromCsv.rows[2]!.link).toEqual({
      to: { amount: 96.8, currency: "USD" },
      eta: "2026-11-14",
      ref: "po_csv_1",
      payoutId: "po_csv_1",
      party: "Stripe Payout",
    });
  });

  it("handles zero-decimal currencies (JPY) and parseStripeFeeDetails accurately", () => {
    const jpyOut = stripeCsv({
      name: "stripe-jpy.csv",
      bytes: enc(
        [
          "balance_transaction_id,created_utc,available_on_utc,currency,gross,fee,net,reporting_category,source_id,description,exchange_rate",
          "txn_jpy_1,2026-11-01 09:00:00,2026-11-05 00:00:00,jpy,15000,540,14460,charge,ch_jpy_1,KONTRA JP,152.4",
        ].join("\n"),
      ),
    });
    expect(jpyOut.rows.map((r) => [r.amount, r.currency, r.account])).toEqual([
      [15000, "JPY", "Stripe JPY"],
      [-540, "JPY", "Stripe JPY"],
    ]);

    const fd = parseStripeFeeDetails(
      [
        { amount: 290, type: "stripe_fee", description: "Stripe processing" },
        { amount: 100, type: "stripe_fee", description: "International card cross-border FX fee" },
        { amount: 50, type: "tax", description: "VAT on fee" },
      ],
      100,
    );
    expect(fd).toEqual({
      stripeFee: 2.9,
      fxFee: 1,
      applicationFee: 0,
      taxFee: 0.5,
      otherFee: 0,
      totalFee: 4.4,
    });
  });
});
