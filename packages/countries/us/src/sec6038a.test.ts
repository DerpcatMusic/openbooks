import { describe, expect, test } from "vite-plus/test";
import type { Txn } from "@openbooks/schema";
import { buildSec6038ASafeHarborPack, evaluateSec6038ACarveOutTrap, SEC_6038A_PENALTY_USD } from "./index.ts";

describe("IRS 26 CFR § 1.6038A-3(c) Recordkeeping Safe-Harbor Compiler (sec6038a.ts)", () => {
  test("evaluateSec6038ACarveOutTrap blocks <$10M small-corp and <=$5M de minimis exceptions for foreign-owned US Disregarded Entities", () => {
    // Even with $0 revenue and a single $100 Wyoming formation payment, a foreign-owned US DE is carved out of §1.6038A-1(h)/(i)!
    const deEval = evaluateSec6038ACarveOutTrap({
      isForeignOwnedDisregardedEntity: true,
      usGrossReceiptsUsd: 0,
      aggregateRelatedPartyPaymentsUsd: 100,
    });
    expect(deEval.smallCorpUnder10MExempt).toBe(false);
    expect(deEval.deMinimisUnder5MExempt).toBe(false);
    expect(deEval.fullSec6038A3RecordkeepingRequired).toBe(true);
    expect(deEval.statutoryBasePenaltyUsd).toBe(SEC_6038A_PENALTY_USD);
    expect(deEval.citation).toContain("1.6038A-1(h)");

    // By contrast, a regular foreign-owned C-corp with $500k gross receipts qualifies for the <$10M small-corporation recordkeeping exception
    const cCorpSmall = evaluateSec6038ACarveOutTrap({
      isForeignOwnedDisregardedEntity: false,
      is25PctForeignOwnedCorp: true,
      usGrossReceiptsUsd: 500_000,
      aggregateRelatedPartyPaymentsUsd: 20_000,
    });
    expect(cCorpSmall.smallCorpUnder10MExempt).toBe(true);
    expect(cCorpSmall.fullSec6038A3RecordkeepingRequired).toBe(false);
  });

  test("buildSec6038ASafeHarborPack compiles all 6 statutory safe-harbor categories (c)(2)(i)-(vi), reconciles US->IL P&L, and validates §1.6038A-3(f)(2)", () => {
    const txns: Txn[] = [
      {
        id: "tx-polar-1",
        date: "2026-09-15",
        amount: 10_000,
        currency: "USD",
        desc: "Polar.sh BUFFR 1.0 Payout",
        account: "Mercury Checking ••3295",
        category: "revenue:plugin-sales",
        why: "rule",
        source: "polar",
        file: "polar-2026-09.csv",
        page: 1,
      },
      {
        id: "tx-ascap-1",
        date: "2026-04-20",
        amount: 2_500,
        currency: "USD",
        desc: "ASCAP Royalties",
        account: "Mercury Checking ••3295",
        category: "revenue:music-royalties",
        why: "rule",
        source: "mercury",
        file: "mercury-2026.csv",
        page: 1,
      },
      {
        id: "tx-host-1",
        date: "2026-06-10",
        amount: -500,
        currency: "USD",
        desc: "Cloudflare & Build Servers",
        account: "Mercury Checking ••3295",
        category: "cogs:hosting",
        why: "rule",
        source: "mercury",
        file: "mercury-2026.csv",
        page: 1,
      },
      {
        id: "tx-saas-1",
        date: "2026-07-01",
        amount: -1_000,
        currency: "USD",
        desc: "Meals & SaaS Subscriptions",
        account: "Mercury Checking ••3295",
        category: "expense:software",
        why: "rule",
        source: "mercury",
        file: "mercury-2026.csv",
        page: 1,
      },
      {
        id: "tx-contrib-1",
        date: "2026-03-18",
        amount: 500,
        currency: "USD",
        desc: "Initial Owner Capital Contribution",
        account: "Mercury Checking ••3295",
        category: "equity:owner",
        why: "manual",
        source: "mercury",
        file: "mercury-2026.csv",
        page: 1,
      },
      {
        id: "tx-dist-1",
        date: "2026-11-05",
        amount: -4_000,
        currency: "USD",
        desc: "Wire Distribution to Owner Leumi ILS",
        account: "Mercury Checking ••3295",
        category: "equity:owner",
        why: "manual",
        source: "mercury",
        file: "mercury-2026.csv",
        page: 1,
      },
    ];

    const fxRates: Record<string, number> = {
      "2026-03-12": 3.65,
      "2026-03-18": 3.64,
      "2026-04-20": 3.62,
      "2026-06-10": 3.6,
      "2026-07-01": 3.58,
      "2026-09-15": 3.55,
      "2026-11-05": 3.52,
      "2026-12-31": 3.5,
    };

    const pack = buildSec6038ASafeHarborPack({
      taxYear: 2026,
      accountingBasis: "cash",
      profile: {
        legalName: "Example Studio Media LLC",
        ein: "98-1234567",
        state: "WY",
        stateFilingId: "2026-000000001",
        formed: "2026-03-12",
        address: "30 N Gould St Ste R",
        cityStateZip: "Sheridan, WY 82801",
        ownerLegalName: "Dana Levi",
        ownerCountry: "IL",
        ownerCitizenship: "IL",
        ownerResidence: "IL",
        ownerTin: "322554411",
        hasArticlesOfOrganization: true,
        hasSignedOperatingAgreement: true,
        operatingAgreementDate: "2026-03-12",
      },
      ledgerTxns: txns,
      relatedPartyTxns: [
        {
          id: "form-doola-1",
          date: "2026-03-12",
          desc: "Doola + Wyoming SOS Formation Fee Paid Personally by Founder",
          amount: 297,
          treatment: "formation",
          evidence: "Doola Invoice #2026-WY",
        },
      ],
      nonmonetaryTxns: [
        {
          id: "ip-buffr",
          date: "2026-09-09",
          description: "Royalty-free license of founder-authored BUFFR DSP source code & Example Studio master catalog",
          nature: "software-ip",
          consideration: "0% cash royalty (100% single-member economic unity)",
          estimatedValueUsd: 0,
        },
      ],
      fxUsdToIls: (_cur, dt) => fxRates[dt] ?? null,
      foreignTaxCrossRef: {
        israeliDisallowedExpensesIls: 716, // e.g., $200 personal meals disallowed under Israeli ITO §32
        domesticIsraeliNetProfitIls: 35_000,
      },
    });

    expect(pack.safeHarborCompliant).toBe(true);
    expect(pack.issues).toEqual([]);
    expect(pack.categories.map((c) => c.categoryCode)).toEqual(["(c)(2)(i)", "(c)(2)(ii)", "(c)(2)(iii)", "(c)(2)(iv)", "(c)(2)(v)", "(c)(2)(vi)"]);
    expect(pack.categories.every((c) => c.complete)).toBe(true);

    // Non-US maintenance rules (§ 1.6038A-3(f)(2))
    expect(pack.nonUsMaintenance).toMatchObject({
      maintainedInCountry: "Israel",
      priorIrsElectionRequired: false,
      recordsProductionDeadlineDays: 60,
      materialPnlProductionDeadlineDays: 120,
      englishTranslationDeadlineDays: 30,
      preCompiledInEnglish: true,
    });

    // Material P&L reconciliation math:
    // US Revenue = 10,000 + 2,500 = 12,500; COGS = 500; OpEx = 1,000 -> Net Profit = $11,000
    expect(pack.materialPnlReconciliation.usGaapGrossRevenueUsd).toBe(12_500);
    expect(pack.materialPnlReconciliation.usGaapCogsUsd).toBe(500);
    expect(pack.materialPnlReconciliation.usGaapOperatingExpensesUsd).toBe(1_000);
    expect(pack.materialPnlReconciliation.usGaapNetProfitUsd).toBe(11_000);

    // Daily BoI FX translation: 10000*3.55 + 2500*3.62 - 500*3.60 - 1000*3.58 = 35500 + 9050 - 1800 - 3580 = 39,170 ILS
    // Plus ₪716 Israeli disallowed expense addback = ₪39,886 Israeli Form 1301 / 150 attributed profit!
    expect(pack.materialPnlReconciliation.translatedNetProfitAtBoiDailyRatesIls).toBe(39_170);
    expect(pack.materialPnlReconciliation.reconciledIsraeliAttributedProfitIls).toBe(39_886);

    // Ownership & persistent Reference ID
    expect(pack.ownershipRegistry.referenceIdValid).toBe(true);
    expect(pack.ownershipRegistry.ownerPersistentReferenceId).toMatch(/^[A-Za-z0-9]{1,50}$/);

    // Related-party ledger (c)(2)(vi): $500 contribution + $4,000 distribution + $297 formation + 1 nonmonetary IP row = 4 rows
    expect(pack.relatedPartyTotals).toMatchObject({
      rowCount: 4,
      totalContributionsUsd: 500,
      totalDistributionsUsd: 4_000,
      totalFormationAndReimbursementsUsd: 297,
      nonmonetaryCount: 1,
    });
    expect(Object.keys(pack.files)).toHaveLength(11);
    expect(pack.files["06-related-party-and-fx-ledger.csv"]).toContain("Doola + Wyoming SOS Formation Fee");
  });

  test("buildSec6038ASafeHarborPack flags unsigned Operating Agreement, missing EIN, and uncategorized ledger rows", () => {
    const pack = buildSec6038ASafeHarborPack({
      taxYear: 2026,
      profile: {
        legalName: "Example Studio Media LLC",
        state: "WY",
        formed: "2026-03-12",
        hasSignedOperatingAgreement: false,
      },
      ledgerTxns: [
        {
          id: "u1",
          date: "2026-05-01",
          amount: -49,
          desc: "Mystery Charge",
          account: "Mercury",
          category: "ask",
          why: "",
          source: "mercury",
          file: "m.csv",
          page: 1,
        },
      ],
    });

    expect(pack.safeHarborCompliant).toBe(false);
    expect(pack.issues.some((i) => i.includes("Operating Agreement"))).toBe(true);
    expect(pack.issues.some((i) => i.includes("EIN"))).toBe(true);
    expect(pack.issues.some((i) => i.includes("uncategorized"))).toBe(true);
  });

  test("wires filingReceipts into index JSON and enriches 06-related-party-and-fx-ledger.csv with multi-hop provenance", () => {
    const input: Parameters<typeof buildSec6038ASafeHarborPack>[0] = {
      taxYear: 2026,
      profile: {
        legalName: "Example Studio Media LLC",
        ein: "98-1234567",
        state: "WY",
        formed: "2026-03-12",
        ownerLegalName: "Dana Levi",
        ownerTin: "322554411",
        hasSignedOperatingAgreement: true,
      },
      ledgerTxns: [
        {
          id: "us-dist-1",
          date: "2026-10-01",
          amount: -1000,
          currency: "USD",
          desc: "Wire to Wise OB-2026-77 TRANSFER-999",
          memo: "rate=3.65",
          account: "Mercury Checking",
          category: "equity:owner",
          why: "manual",
          source: "mercury",
          file: "mercury.json",
          page: 1,
          link: { traceId: "TRACE1234567890", partnerRef: "OB-2026-77", fee: 5.5, to: { amount: 3630, currency: "ILS" } },
        },
      ],
      ilLedgerTxns: [
        {
          id: "il-in-1",
          date: "2026-10-03",
          amount: 3630,
          currency: "ILS",
          desc: "Wise OB-2026-77",
          account: "One Zero",
          category: "equity:llc",
          why: "manual",
          source: "bank",
          file: "oz.json",
          page: 1,
        },
      ],
      filingReceipts: [
        { year: 2026, form: "7004", status: "completed", pdfSha256: "wrong-7004-sha" },
        { year: 2026, form: "5472+1120", status: "completed", pdfSha256: "real-5472-sha", providerFaxId: "fax-42" },
      ],
      fxUsdToIls: () => 3.65,
    };
    const pack = buildSec6038ASafeHarborPack(input);
    const idx = JSON.parse(pack.files["00-sec6038a-safe-harbor-index.json"]!);
    expect(idx.filingReceipts).toMatchObject({ totalForYear: 2, form5472Completed: true, form5472FaxSha256: "real-5472-sha", form5472FaxId: "fax-42" });
    const csv = pack.files["06-related-party-and-fx-ledger.csv"]!;
    expect(csv).toContain("ob_token,mercury_trace_id,wise_transfer_id,wise_fx_rate,wise_fee_usd,il_txn_id,il_landed_ils,receipt_sha256,receipt_status");
    expect(csv).toContain('"OB-2026-77","TRACE1234567890","TRANSFER-999","3.65","5.50","il-in-1","3630.00","real-5472-sha","completed"');
    const extensionOnly = buildSec6038ASafeHarborPack({ ...input, filingReceipts: input.filingReceipts!.filter((r) => r.form === "7004") });
    expect(extensionOnly.files["06-related-party-and-fx-ledger.csv"]).not.toContain('"completed"');
  });

  test("nets personal credit card refunds against distributions by default and honors explicit treatment overrides", () => {
    const ledgerTxns: Txn[] = [
      {
        id: "isr-1",
        date: "2026-10-02",
        amount: -500.64,
        currency: "USD",
        desc: "Israir Flight and Tour",
        account: "Mercury Credit",
        kind: "creditCardTransaction",
        category: "equity:owner",
        why: "manual",
        source: "mercury",
        file: "m.json",
        page: 1,
      },
      {
        id: "isr-refund",
        date: "2026-10-13",
        amount: 219.81,
        currency: "USD",
        desc: "Israir Flight and Tour",
        account: "Mercury Credit",
        kind: "creditCardCredit",
        category: "equity:owner",
        why: "manual",
        source: "mercury",
        file: "m.json",
        page: 2,
      },
      {
        id: "isr-2",
        date: "2026-10-15",
        amount: -191.62,
        currency: "USD",
        desc: "Israir Flight and Tour",
        account: "Mercury Credit",
        kind: "creditCardTransaction",
        category: "equity:owner",
        why: "manual",
        source: "mercury",
        file: "m.json",
        page: 3,
      },
      {
        id: "cap-1",
        date: "2026-03-05",
        amount: 188.84,
        currency: "USD",
        desc: "Owner capital deposit",
        account: "Mercury Checking ••3295",
        category: "equity:owner",
        why: "manual",
        source: "mercury",
        file: "m.json",
        page: 4,
      },
    ];
    const pack = buildSec6038ASafeHarborPack({
      taxYear: 2026,
      profile: {
        legalName: "Example Studio Media LLC",
        ein: "98-1234567",
        state: "WY",
        formed: "2026-03-12",
        ownerTin: "322554411",
        hasSignedOperatingAgreement: true,
      },
      ledgerTxns,
    });
    expect(pack.relatedPartyTotals.totalContributionsUsd).toBe(188.84);
    expect(pack.relatedPartyTotals.totalDistributionsUsd).toBe(472.45);
    expect(pack.carveOutTrap.aggregateRelatedPartyPaymentsUsd).toBe(661.29);

    // Explicit override to "contribution" wins over the card-refund default
    const overridden = buildSec6038ASafeHarborPack({
      taxYear: 2026,
      profile: {
        legalName: "Example Studio Media LLC",
        ein: "98-1234567",
        state: "WY",
        formed: "2026-03-12",
        ownerTin: "322554411",
        hasSignedOperatingAgreement: true,
      },
      ledgerTxns,
      treatments: { "isr-refund": "contribution" },
    });
    expect(overridden.relatedPartyTotals.totalContributionsUsd).toBe(408.65);
    expect(overridden.relatedPartyTotals.totalDistributionsUsd).toBe(692.26);
  });
});
