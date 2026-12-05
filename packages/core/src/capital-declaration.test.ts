import { describe, expect, test } from "vite-plus/test";
import { buildCapitalDeclarationBridge } from "./capital-declaration.ts";

describe("Form 1219 (הצהרת הון) Net-Worth Reconciliation Bridge", () => {
  test("reconciles March 21, 2025 baseline to Dec 31, 2026 at historical cost (stripping unrealized market appreciation)", () => {
    // Baseline 2025-03-21: 85,000 ILS
    // Additions: +140,000 taxable net income + 18,000 Osek Zair deemed-vs-actual cash retained + 15,000 soldier grant + 4,200 realized FX gain = +177,200
    // Subtractions: -24,000 income tax & BTL paid - 72,000 personal living expenses - 3,200 disallowed meals/gifts = -99,200
    // Expected Ending Net Worth at historical cost = 85,000 + 177,200 - 99,200 = 163,000 ILS
    const res = buildCapitalDeclarationBridge({
      baselineDate: "2025-03-21",
      targetDate: "2026-12-31",
      baselineNetWorthIls: 85000,
      cumulativeTaxableNetIncomeIls: 140000,
      nonCashOrDeemedExpenseAddBackIls: 18000,
      taxExemptReceipts: [
        {
          id: "pikadon-1",
          date: "2025-05-10",
          description: "Discharged Soldier Grant",
          amountIls: 15000,
          kind: "soldier-deposit-or-grant",
          hasSupportingProof: true,
        },
      ],
      realizedCapitalAndFxGainsIls: 4200,
      incomeTaxesAndBtlPaidIls: 24000,
      personalLivingExpenses: {
        housingAndUtilitiesIls: 28000,
        foodAndGroceriesIls: 24000,
        transportAndTravelIls: 9000,
        healthcareAndInsuranceIls: 3000,
        clothingAndPersonalIls: 4000,
        educationAndLeisureIls: 4000,
      },
      unrecognizedNonBusinessOutflowsIls: 3200,
      endingAssets: [
        { id: "oz-ils", name: "One Zero Checking", category: "personal-bank-ils", historicalCostIls: 58000, documented: true },
        {
          id: "merc-usd",
          name: "Dolmen Gate LLC Mercury USD",
          category: "foreign-bank-or-llc",
          originalCostForeign: 10000,
          historicalFxRate: 3.65, // 36,500 ILS historical cost
          marketValueIls: 38000, // +1,500 unrealized FX excluded!
          documented: true,
        },
        { id: "stripe-pend", name: "Stripe + Polar Pending", category: "processor-balance", historicalCostIls: 6500, documented: true },
        {
          id: "sp500",
          name: "IBKR S&P 500 ETF",
          category: "securities-or-crypto",
          historicalCostIls: 40000, // Form 1219 uses 40,000 historical cost, NOT 59,000 market value!
          marketValueIls: 59000,
          documented: true,
        },
        { id: "pension", name: "Meitav Pension", category: "pension-gemel-hishtalmut", historicalCostIls: 16000, marketValueIls: 18500, documented: true },
        { id: "workstation", name: "DSP Workstation & MOTU M2", category: "equipment-or-ip", historicalCostIls: 10000, documented: true },
      ],
      endingLiabilities: [{ id: "cc-1", name: "Max Credit Card Open Balance", balanceIls: 4000, documented: true }],
    });

    // Total assets at cost = 58,000 + 36,500 + 6,500 + 40,000 + 16,000 + 10,000 = 167,000; less 4,000 card = 163,000 ILS!
    expect(res.expectedEndingNetWorthIls).toBe(163000);
    expect(res.endingNetWorthBreakdown.actualEndingNetWorthIls).toBe(163000);
    expect(res.unexplainedDifferenceIls).toBe(0);
    expect(res.isReconciled).toBe(true);
    // Excluded unrealized appreciation = (38,000 - 36,500) + (59,000 - 40,000) + (18,500 - 16,000) = 1,500 + 19,000 + 2,500 = 23,000 ILS!
    expect(res.endingNetWorthBreakdown.excludedUnrealizedAppreciationIls).toBe(23000);
    expect(res.flags).toHaveLength(0);
  });

  test("flags unexplained capital jump, unlinked cross-border wires, missing living categories, undocumented gifts, and market-value-only assets", () => {
    const res = buildCapitalDeclarationBridge({
      baselineDate: "2025-03-21",
      targetDate: "2026-12-31",
      baselineNetWorthIls: 50000,
      cumulativeTaxableNetIncomeIls: 60000,
      taxExemptReceipts: [
        {
          id: "gift-cash",
          date: "2026-02-01",
          description: "Cash family gift without wire proof",
          amountIls: 25000,
          kind: "family-gift",
          hasSupportingProof: false,
        },
      ],
      incomeTaxesAndBtlPaidIls: 8000,
      personalLivingExpenses: {
        housingAndUtilitiesIls: 0, // missing!
        foodAndGroceriesIls: 5000, // implausibly low over 21 months!
      },
      endingAssets: [
        { id: "bank", name: "Bank ILS", category: "personal-bank-ils", historicalCostIls: 150000, documented: true },
        { id: "btc", name: "BTC Wallet", category: "securities-or-crypto", marketValueIls: 45000, documented: false }, // missing historicalCostIls!
      ],
      crossBorderTransfers: [
        { id: "wire-1", date: "2026-06-15", direction: "outbound-from-foreign", amountIls: 36500, account: "Mercury USD", linkedTransferId: null },
      ],
    });

    expect(res.isReconciled).toBe(false);
    expect(res.unexplainedDifferenceIls).toBeGreaterThan(50000);
    const codes = res.flags.map((f) => f.code);
    expect(codes).toContain("UNEXPLAINED_CAPITAL_INCREASE");
    expect(codes).toContain("UNLINKED_CROSS_BORDER_TRANSFERS");
    expect(codes).toContain("IMPLAUSIBLY_LOW_LIVING_EXPENSES");
    expect(codes).toContain("MISSING_LIVING_EXPENSE_CATEGORIES");
    expect(codes).toContain("MARKET_VALUE_USED_WITHOUT_HISTORICAL_COST");
    expect(codes).toContain("UNDOCUMENTED_EXEMPT_GIFT");
    expect(codes).toContain("UNDOCUMENTED_ENDING_ASSET");
  });
});
