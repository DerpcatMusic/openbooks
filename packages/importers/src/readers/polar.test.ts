import { suggestTransfers, type TransferRow } from "@openbooks/core";
import { Schema, StatementRow } from "@openbooks/schema";
import { describe, expect, it } from "vite-plus/test";
import { read, type ReadContext } from "../read.ts";
import { uid } from "../uid.ts";
import { extractPolarSummary, polarJson } from "./polar.ts";

const ctx: ReadContext = {
  meta: { name: "Matari Audio LLC", kind: "us-llc", currency: "USD" },
  profile: {},
  csvProfiles: [],
  siblingPdfPeriods: () => [],
};

const enc = (s: string) => new TextEncoder().encode(s);

describe("Polar.sh Merchant-of-Record reader (JSON + CSV)", () => {
  it("books Polar orders strictly ex-tax (never booking Polar-remitted VAT/GST), splits platform/payout fees & ex-tax refunds, and links payouts", () => {
    const syncPayload = {
      source: "polar",
      syncedAt: "2026-11-25T10:00:00+00:00",
      organizations: [{ id: "org_matari", name: "Matari Audio", slug: "matari-audio" }],
      orders: [
        {
          id: "ord_buffr_de",
          created_at: "2026-11-05T14:10:00Z",
          status: "paid",
          currency: "usd",
          subtotal_amount: 4900,
          discount_amount: 0,
          net_amount: 4900, // Ex-tax reseller revenue = $49.00
          tax_amount: 931, // 19% German VAT collected & remitted by Polar as MoR ($9.31)
          total_amount: 5831, // Consumer paid $58.31 -> MUST NEVER be booked as our turnover!
          platform_fee_amount: 236, // 4% + $0.40 = $2.36
          product: { id: "prod_1", name: "BUFFR" },
          billing_address: { country: "DE" },
        },
        {
          id: "ord_kontra_gb",
          created_at: "2026-11-08T19:00:00Z",
          status: "partially_refunded",
          currency: "usd",
          subtotal_amount: 9900,
          discount_amount: 1000, // $10 promo discount -> ex-tax net = $89.00
          tax_amount: 1780, // 20% UK VAT = $17.80 remitted by Polar
          total_amount: 10680,
          platform_fee_amount: 396, // $3.96
          product: { id: "prod_2", name: "KONTRA" },
          customer: { billing_address: { country: "GB" } },
          refunds: [
            {
              id: "ref_kontra_1",
              created_at: "2026-11-10T12:00:00Z",
              status: "succeeded",
              amount: 2000, // $20.00 ex-tax partial refund
              tax_amount: 400, // $4.00 UK VAT refunded by Polar -> ignored in reseller revenue!
            },
          ],
        },
        {
          id: "ord_pending_ignored",
          created_at: "2026-11-09T00:00:00Z",
          status: "pending",
          currency: "usd",
          net_amount: 4900,
          tax_amount: 0,
        },
      ],
      payouts: [
        {
          id: "po_polar_nov",
          created_at: "2026-11-20T09:00:00Z",
          paid_at: "2026-11-20T09:00:00Z",
          arrival_date: "2026-11-22",
          status: "succeeded",
          currency: "usd",
          // Balance earned = (49.00 - 2.36) + (89.00 - 3.96 - 20.00) = 46.64 + 65.04 = $111.68
          // Polar deducts $2.18 payout fee -> $109.50 arrives in Mercury!
          gross_amount: 11168,
          fees_amount: 218,
          amount: 10950,
          transfer_id: "tr_polar_merc_1",
        },
      ],
    };

    const rawBytes = enc(JSON.stringify(syncPayload));
    const { rows } = read({ name: "polar-sync.json", bytes: rawBytes }, ctx);

    for (const r of rows) expect(Schema.is(StatementRow)(r)).toBe(true);

    expect(rows.map((r) => [r.date, r.amount, r.kind, r.mcat, r.desc])).toEqual([
      ["2026-11-05", 49, "order", "Sales", "Polar · BUFFR"],
      ["2026-11-05", -2.36, "polar_fee", "Fees", "Polar Platform Fee"],
      ["2026-11-08", 89, "order", "Sales", "Polar · KONTRA"],
      ["2026-11-08", -3.96, "polar_fee", "Fees", "Polar Platform Fee"],
      ["2026-11-10", -20, "refund", "Refund", "Polar Refund · KONTRA"],
      ["2026-11-20", -2.18, "polar_fee", "Fees", "Polar Payout Fee"],
      ["2026-11-20", -109.5, "payout", "Transfer", "Polar Payout"],
    ]);

    // Total balance across Polar clearing account after full payout is 0.00 to the exact cent!
    const clearingSum = Math.round(rows.reduce((s, r) => s + r.amount, 0) * 100) / 100 || 0;
    expect(clearingSum).toBe(0);

    // Verify MoR structured summary
    const summary = extractPolarSummary({ name: "polar-sync.json", bytes: rawBytes });
    expect(summary).toEqual({
      currency: "USD",
      orderCount: 2,
      exTaxGrossRevenue: 138, // 49 + 89 (NOT 58.31 + 106.80!)
      morTaxRemittedByPolar: 27.11, // 9.31 + 17.80 tracked solely as informational MoR tax
      grossConsumerTotal: 165.11,
      platformFees: 6.32,
      payoutFees: 2.18,
      exTaxRefunds: 20,
      netResellerEarnings: 109.5,
      totalPayouts: 109.5,
      byProduct: {
        BUFFR: { orders: 1, exTaxRevenue: 49, morTax: 9.31, refunds: 0 },
        KONTRA: { orders: 1, exTaxRevenue: 89, morTax: 17.8, refunds: 20 },
      },
      byCountry: {
        DE: { orders: 1, exTaxRevenue: 49, morTax: 9.31 },
        GB: { orders: 1, exTaxRevenue: 89, morTax: 17.8 },
      },
    });

    // Verify TransferLink matches Mercury deposit in transfers.ts
    const payoutRow = rows.find((r) => r.kind === "payout")!;
    expect(payoutRow.link).toEqual({
      to: { amount: 109.5, currency: "USD" },
      eta: "2026-11-22",
      ref: "tr_polar_merc_1",
      payoutId: "po_polar_nov",
      transferId: "tr_polar_merc_1",
      descriptor: "POLAR",
      party: "Polar Payout",
      fee: 2.18,
    });

    const matches = suggestTransfers(
      [
        {
          entity: "llc",
          id: uid(payoutRow),
          date: payoutRow.date,
          amount: payoutRow.amount,
          currency: "USD",
          account: payoutRow.account,
          desc: payoutRow.desc,
          category: "ask",
          link: payoutRow.link,
        },
        {
          entity: "llc",
          id: "merc_polar_in",
          date: "2026-11-22",
          amount: 109.5,
          currency: "USD",
          account: "Mercury Checking ••3210",
          desc: "POLAR.SH",
          memo: "COLUMN NA MERCURY",
          category: "ask",
        },
      ] satisfies TransferRow[],
      [],
    );
    expect(matches).toHaveLength(1);
    expect(matches[0]).toMatchObject({ evidence: 2, gap: 0, diff: 0 });
  });

  it("auto-detects and ingests Polar CSV exports identically via read()", () => {
    const csv = [
      "order_id,created_at,status,product_name,currency,subtotal_amount,discount_amount,net_amount,tax_amount,total_amount,platform_fee,refunded_amount,refunded_tax_amount,customer_country,type,arrival_date",
      "ord_csv_1,2026-11-02,paid,BUFFR,USD,49.00,0.00,49.00,8.33,57.33,2.36,0.00,0.00,IL,order,",
      "po_csv_1,2026-11-15,paid,Payout,USD,0.00,0.00,46.64,0.00,46.64,0.00,0.00,0.00,,payout,2026-11-17",
    ].join("\n");

    const { rows } = read({ name: "polar-orders-2026-11.csv", bytes: enc(csv) }, ctx);
    expect(rows.map((r) => [r.date, r.amount, r.kind, r.desc])).toEqual([
      ["2026-11-02", 49, "order", "Polar · BUFFR"],
      ["2026-11-02", -2.36, "polar_fee", "Polar Platform Fee"],
      ["2026-11-15", -46.64, "payout", "Polar Payout"],
    ]);
    expect(rows[0]!.memo).toContain("country=IL");
    expect(rows[0]!.memo).toContain("mor_tax=8.33");
    expect(rows[2]!.link).toEqual({
      to: { amount: 46.64, currency: "USD" },
      eta: "2026-11-17",
      ref: "po_csv_1",
      party: "Polar Payout",
    });

    // Also verify fees sourced from `/v1/transactions` when `orders` omits inline fee field
    const fromTxFee = polarJson({
      name: "polar-sync.json",
      bytes: enc(
        JSON.stringify({
          source: "polar",
          orders: [
            {
              id: "ord_tx_1",
              created_at: "2026-11-03T10:00:00Z",
              status: "paid",
              currency: "usd",
              total_amount: 5880,
              tax_amount: 980,
              product: { name: "KURV" },
              country: "FR",
            },
          ],
          transactions: [{ id: "tx_fee_1", type: "processor_fee", order_id: "ord_tx_1", amount: -236, currency: "usd", created_at: "2026-11-03T10:00:01Z" }],
        }),
      ),
    });
    expect(fromTxFee.rows.map((r) => [r.amount, r.desc])).toEqual([
      [49, "Polar · KURV"],
      [-2.36, "Polar Platform Fee"],
    ]);
  });
});
