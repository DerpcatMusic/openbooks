import { describe, expect, test } from "vite-plus/test";
import { buildComplianceCockpit } from "./compliance-cockpit.ts";

describe("Active Compliance Cockpit Engine", () => {
  test("prioritizes P0_BLOCKER -> P1_URGENT -> P2_UPCOMING -> COMPLETE deterministically and computes $25k 5472 + VAT + W-8BEN penalty exposure", () => {
    const cockpit = buildComplianceCockpit({
      today: "2026-12-04",
      usdIlsRate: 3.65,
      deadlines: [
        { id: "il-vat-2026-11", date: "2026-12-15", title: { en: "Bi-Monthly VAT Report", he: "דיווח מע״מ" }, form: "VAT-874" },
        { id: "de-franchise-2026", date: "2026-06-01", title: { en: "Delaware Annual LLC Tax", he: "אגרת דלאוור" } }, // overdue!
        { id: "il-1301-2025", date: "2026-05-31", title: { en: "Israeli Annual Return 2025", he: "דוח שנתי 1301" }, form: "1301" }, // filed!
      ],
      filingsDoc: {
        done: { "il-1301-2025": { on: "2026-05-20", confirmation: "ITA-99812" } },
        settings: {},
      },
      obligations: [{ id: "ob-form-150", country: "il", form: "150", why: "Holding in foreign US LLC", due: "2027-04-30" }],
      osekPaturGate: {
        active: true,
        ytdTurnoverIls: 130000, // > 122,833 -> 105.8% P0_BLOCKER!
        ceilingIls: 122833,
      },
      btlAdvanceGate: {
        declaredAnnualIncomeIls: 100000,
        projectedAnnualIncomeIls: 125000, // 20% drift -> P2_UPCOMING
      },
      form5472: {
        applicable: true,
        taxYear: 2026,
        dueDate: "2027-04-15",
        hasEin: true,
        ownerAddressAndTinComplete: true,
        relatedPartyTransactionsTagged: false, // Missing Part V tagging -> P0_BLOCKER + $25,000 penalty!
        reportableTransactionsCount: 8,
      },
      w8benStatuses: [
        {
          payer: "ASCAP",
          signedDate: "2025-04-01",
          signedByDisregardedEntityMistake: true, // Signed as LLC instead of individual owner -> P0_BLOCKER!
          appliedWithholdingRate: 0.3,
          expectedTreatyRate: 0.1,
          annualGrossUsd: 4000, // $800 treaty leakage
        },
      ],
      contractors: [
        { vendorName: "Studio Instructor A", country: "IL", paidYtdIls: 14000, hasValidTaxCertificate: false }, // P0_BLOCKER (>10k ILS)
      ],
      bookkeeping: {
        unreviewedTransactionsCount: 4, // P2_UPCOMING
        unreconciledMonthsCount: 2, // P1_URGENT
        missingReceiptsCount: 6, // P1_URGENT
        missingReceiptsAmountIls: 3000,
      },
      taxReserve: {
        requiredReserveIls: 45000,
        earmarkedReserveCashIls: 30000, // 15k underfunded -> P1_URGENT
        totalLiquidCashIls: 90000,
      },
      capitalDeclaration: {
        unexplainedDifferenceIls: 22000, // > 10k -> P0_BLOCKER
        unlinkedCrossBorderCount: 1,
        toleranceIls: 5000,
      },
    });

    // Verify strict priority ordering in queue
    const ranks = { P0_BLOCKER: 0, P1_URGENT: 1, P2_UPCOMING: 2, COMPLETE: 3 };
    for (let i = 1; i < cockpit.queue.length; i++) {
      expect(ranks[cockpit.queue[i]!.priority]).toBeGreaterThanOrEqual(ranks[cockpit.queue[i - 1]!.priority]);
    }

    expect(cockpit.counts.P0_BLOCKER).toBeGreaterThanOrEqual(5);
    expect(cockpit.counts.P1_URGENT).toBeGreaterThanOrEqual(3);
    expect(cockpit.counts.P2_UPCOMING).toBeGreaterThanOrEqual(2);
    expect(cockpit.counts.COMPLETE).toBe(1);

    expect(cockpit.mustDoNow.length).toBe(cockpit.counts.P0_BLOCKER + cockpit.counts.P1_URGENT);
    expect(cockpit.missingItems.length).toBe(cockpit.queue.length - cockpit.counts.COMPLETE);
    expect(cockpit.completedItems).toHaveLength(1);

    // Penalty exposure includes $25,000 Form 5472 + $800 W-8BEN leakage + VAT ceiling excess + backup withholding + 1219 exposure
    expect(cockpit.penaltyExposure.totalUsd).toBeGreaterThan(25800);
    expect(cockpit.penaltyExposure.totalIls).toBeCloseTo(cockpit.penaltyExposure.totalUsd * 3.65, 0);
    expect(cockpit.readinessScore).toBe(0);
  });

  test("scores 100 readiness when all gates, reserves, certificates, Form 5472, and Form 1219 bridge are clean", () => {
    const clean = buildComplianceCockpit({
      today: "2026-12-04",
      usdIlsRate: 3.65,
      osekPaturGate: { active: true, ytdTurnoverIls: 70000, ceilingIls: 122833 }, // 57% < 80% -> COMPLETE
      btlAdvanceGate: { declaredAnnualIncomeIls: 180000, projectedAnnualIncomeIls: 185000 }, // 2.7% < 15% -> COMPLETE
      form5472: {
        applicable: true,
        taxYear: 2025,
        dueDate: "2026-04-15",
        hasEin: true,
        ownerAddressAndTinComplete: true,
        relatedPartyTransactionsTagged: true,
        reportableTransactionsCount: 5,
        filedOrConfirmedDone: true,
      },
      w8benStatuses: [{ payer: "ASCAP", signedDate: "2025-03-15", appliedWithholdingRate: 0.1, expectedTreatyRate: 0.1 }],
      contractors: [{ vendorName: "Instructor B", country: "IL", paidYtdIls: 12000, hasValidTaxCertificate: true }],
      bookkeeping: { unreviewedTransactionsCount: 0, unreconciledMonthsCount: 0, missingReceiptsCount: 0 },
      taxReserve: { requiredReserveIls: 32000, earmarkedReserveCashIls: 35000, totalLiquidCashIls: 110000 },
      capitalDeclaration: { unexplainedDifferenceIls: 420, unlinkedCrossBorderCount: 0, toleranceIls: 5000 },
    });

    expect(clean.readinessScore).toBe(100);
    expect(clean.mustDoNow).toHaveLength(0);
    expect(clean.missingItems).toHaveLength(0);
    expect(clean.completedItems.length).toBe(clean.queue.length);
    expect(clean.penaltyExposure.totalIls).toBe(0);
  });

  test("Osek Patur threshold transitions cleanly across 80% (P2_UPCOMING), 95% (P1_URGENT), and 100% (P0_BLOCKER)", () => {
    const p82 = buildComplianceCockpit({ today: "2026-10-01", osekPaturGate: { active: true, ytdTurnoverIls: 101000, ceilingIls: 122833 } });
    const p96 = buildComplianceCockpit({ today: "2026-10-01", osekPaturGate: { active: true, ytdTurnoverIls: 118000, ceilingIls: 122833 } });
    const p102 = buildComplianceCockpit({ today: "2026-10-01", osekPaturGate: { active: true, ytdTurnoverIls: 125000, ceilingIls: 122833 } });

    expect(p82.queue[0]!.priority).toBe("P2_UPCOMING");
    expect(p96.queue[0]!.priority).toBe("P1_URGENT");
    expect(p102.queue[0]!.priority).toBe("P0_BLOCKER");
  });
});
