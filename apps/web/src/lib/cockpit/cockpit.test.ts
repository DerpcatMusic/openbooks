import { describe, expect, test } from "vite-plus/test";
import { buildCockpit, diffDays, evaluatePaturGauge, wyomingAnniversaryDue } from "./cockpit.ts";

describe("cockpit: tax-reserve ring-fence & spendable cash", () => {
  test("subtracts income tax, BTL, mandatory pension, VAT, and Wyoming state fee from total cash", () => {
    const m = buildCockpit({
      todayIso: "2026-12-04",
      year: 2026,
      currency: "ILS",
      totalCash: 150_000,
      monthlyBurn: 10_000,
      il: {
        bizType: "osek-patur",
        turnover: 112_000,
        paturCeiling: 122_833,
        incomeTaxBalance: 8_500,
        annualBlAndHealth: 11_200,
        blAdvancesPaid: 4_200, // 7,000 unpaid
        blAdvancesEnabled: true,
        declaredBlMonthly: 5_000,
        actualMonthlyProfit: 8_200,
        mandatoryPensionRequired: 6_500,
        pensionDeposited: 1_500, // 5,000 unpaid
        khMaxDeductible: 4_500,
        khDeposited: 0,
        vatNetUnpaid: 0,
        hasForeignLlc: true,
        zairExcluded: true,
        unresolvedForeignCount: 0,
        form150Done: false,
      },
      us: {
        bizType: "llc-disregarded",
        state: "WY",
        formed: "2025-05-14",
        requires5472: true,
        filingYear5472: 2025,
        form5472Done: false,
        form5472IssuesCount: 0,
        wyAnnualDone: false,
        wyMinFeeUsd: 60,
        toDisplayFx: 3.6, // $60 * 3.6 = ₪216
      },
      hygiene: {
        unreviewedCount: 3,
        pendingTransfersCount: 1,
        missingReceiptsCount: 2,
      },
    });

    // Reserve = 8,500 + 7,000 + 5,000 + 0 + 216 = 20,716
    expect(m.cash.reserve).toEqual({
      incomeTax: 8_500,
      bituachLeumi: 7_000,
      mandatoryPension: 5_000,
      vatNet: 0,
      stateFees: 216,
      total: 20_716,
    });
    expect(m.cash.spendableCash).toBe(129_284);
    expect(m.cash.grossRunwayMonths).toBe(15);
    expect(m.cash.unencumberedRunwayMonths).toBe(12.9);
  });

  test("handles zero burn and over-encumbered cash cleanly", () => {
    const m = buildCockpit({
      todayIso: "2026-06-01",
      year: 2026,
      currency: "USD",
      totalCash: 1_000,
      monthlyBurn: 0,
      us: {
        bizType: "llc-ccorp",
        state: "DE",
        formed: "2024-02-10",
        requires5472: true,
        filingYear5472: 2025,
        form5472Done: true,
        form5472IssuesCount: 0,
        wyAnnualDone: true,
        deAnnualDone: false,
        deTaxFeeUsd: 300,
        usTaxDueUsd: 1_500,
      },
      hygiene: {
        unreviewedCount: 0,
        pendingTransfersCount: 0,
        missingReceiptsCount: 0,
      },
    });

    expect(m.cash.reserve.total).toBe(1_800);
    expect(m.cash.spendableCash).toBe(-800);
    expect(m.cash.reserveSharePct).toBe(100);
    expect(m.cash.grossRunwayMonths).toBeNull();
    expect(m.cash.unencumberedRunwayMonths).toBeNull();
  });
});

describe("cockpit: compliance radar rules", () => {
  test("Osek Patur ₪122,833 turnover gauge classifies ok, 80% warn, 95% critical, and 100% breach", () => {
    expect(evaluatePaturGauge(80_000, 122_833).level).toBe("ok");
    expect(evaluatePaturGauge(100_000, 122_833).level).toBe("warn"); // 81.4%
    expect(evaluatePaturGauge(118_000, 122_833).level).toBe("critical"); // 96.1%
    expect(evaluatePaturGauge(123_000, 122_833).level).toBe("breach"); // 100.1%
  });

  test("flags Foreign LLC + Osek Zair conflict as blocked, and Form 5472 validation blockers with $25,000 badge", () => {
    const m = buildCockpit({
      todayIso: "2026-03-20",
      year: 2026,
      currency: "ILS",
      totalCash: 90_000,
      monthlyBurn: 6_000,
      il: {
        bizType: "osek-zair",
        vatStatus: "patur",
        turnover: 117_500, // 95.7% critical
        paturCeiling: 122_833,
        incomeTaxBalance: 0,
        annualBlAndHealth: 6_000,
        blAdvancesPaid: 6_000,
        blAdvancesEnabled: true,
        declaredBlMonthly: 7_000,
        actualMonthlyProfit: 7_100, // < 15% drift -> done
        mandatoryPensionRequired: 4_000,
        pensionDeposited: 4_000,
        khMaxDeductible: 3_000,
        khDeposited: 3_000,
        vatNetUnpaid: 0,
        hasForeignLlc: true,
        zairExcluded: true,
        unresolvedForeignCount: 1,
        form150Done: false,
      },
      us: {
        bizType: "llc-disregarded",
        state: "Wyoming",
        formed: "2025-04-18",
        requires5472: true,
        filingYear5472: 2025,
        form5472Done: false,
        form5472IssuesCount: 4, // missing EIN / Part VII
        wyAnnualDone: false,
      },
      hygiene: {
        unreviewedCount: 0,
        pendingTransfersCount: 0,
        missingReceiptsCount: 0,
      },
    });

    const zairConflict = m.items.find((x) => x.id === "il-foreign-zair-conflict");
    expect(zairConflict?.status).toBe("blocked");
    expect(zairConflict?.severity).toBe("critical");

    const f5472 = m.items.find((x) => x.id === "us-5472-readiness");
    expect(f5472?.status).toBe("blocked");
    expect(f5472?.badge).toBe("$25,000");

    const patur = m.items.find((x) => x.id === "il-patur-ceiling");
    expect(patur?.status).toBe("must_do");
    expect(patur?.severity).toBe("critical");

    const wy = m.items.find((x) => x.id === "us-wy-annual");
    expect(wy?.status).toBe("must_do");
    expect(wy?.titleParams?.due).toBe("2026-04-01");

    const btl = m.items.find((x) => x.id === "il-btl-drift");
    expect(btl?.status).toBe("done");
  });

  test("computes Wyoming anniversary 1st-of-month date and day diffs accurately", () => {
    expect(wyomingAnniversaryDue("2025-08-23", 2026)).toBe("2026-08-01");
    expect(wyomingAnniversaryDue("", 2026)).toBeNull();
    expect(diffDays("2026-12-04", "2026-12-31")).toBe(27);
  });
});

test("a Wyoming LLC owes its first annual report the year after it was formed", () => {
  const due = (formed: string, year: number) =>
    buildCockpit({
      todayIso: "2026-12-23",
      year,
      currency: "USD",
      totalCash: 0,
      monthlyBurn: 0,
      il: null,
      us: {
        bizType: "llc-disregarded",
        state: "WY",
        formed,
        requires5472: false,
        filingYear5472: year,
        form5472Done: false,
        form5472IssuesCount: 0,
        wyAnnualDone: false,
      },
      hygiene: { unreviewedCount: 0, pendingTransfersCount: 0, missingReceiptsCount: 0 },
    }).items.find((x) => x.id === "us-wy-annual");
  expect(due("2026-05-20", 2026)).toMatchObject({ titleKey: "cockpit.wy.dueTitle", titleParams: { due: "2027-05-01" } });
  expect(due("2025-05-20", 2026)?.titleParams?.due).toBe("2026-05-01");
});
