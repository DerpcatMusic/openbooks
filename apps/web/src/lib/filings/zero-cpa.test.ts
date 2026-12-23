import { describe, expect, it } from "vite-plus/test";
import {
  IRS_6038A_SAFE_HARBOR_FOLDERS,
  build1301PortalBoxes,
  buildBtl672Schedule,
  buildClientZeroCpaBundleZip,
  buildOnlineForm150Payload,
} from "./zero-cpa.ts";

describe("Zero-CPA Self-Filing & Audit Bundle engine", () => {
  it("guards against simultaneous Osek Zair 30% election and Form 1301 Box 030 BTL deduction", () => {
    const zairCase = build1301PortalBoxes({
      year: 2026,
      zair: true,
      zairExcluded: false,
      turnoverIls: 100_000,
      netProfitIls: 70_000,
      foreignIncomeIls: 0,
      foreignTaxCreditIls: 0,
      btlPaidAnnualIls: 8_000,
      box030Override: "4160",
      pension135Ils: 4_500,
      kh136Ils: 9_000,
      donations037Ils: 500,
      serviceMonths: 36,
    });

    expect(zairCase.zairBox030Conflict).toBe(true);
    const box030 = zairCase.boxes.find((b) => b.box === "030")!;
    expect(box030.numericValue).toBe(0);
    expect(box030.blocked).toBe(true);

    const fullCase = build1301PortalBoxes({
      year: 2026,
      zair: false,
      zairExcluded: true,
      turnoverIls: 180_000,
      netProfitIls: 135_000,
      foreignIncomeIls: 45_000,
      foreignTaxCreditIls: 0,
      btlPaidAnnualIls: 10_000,
      pension135Ils: 8_000,
      kh136Ils: 20_566,
      donations037Ils: 1_000,
      serviceMonths: 36,
    });
    expect(fullCase.zairBox030Conflict).toBe(false);
    expect(fullCase.boxes.find((b) => b.box === "030")!.numericValue).toBe(5200);
  });

  it("computes Bituach Leumi Form 672 4x/year quarterly slots (Mar 20, Jun 20, Sep 20, Dec 10) and >=10% rule", () => {
    const sched = buildBtl672Schedule({
      year: 2026,
      todayIso: "2026-12-05",
      usedSlots: [1, 2],
      declaredMonthlyIls: 7_000,
      actualMonthlyIls: 10_500,
      btlPaidYtdIls: 9_200,
    });

    expect(sched.slots.map((s) => s.label)).toEqual(["Mar 20", "Jun 20", "Sep 20", "Dec 10"]);
    expect(sched.slots.map((s) => s.status)).toEqual(["used", "used", "closed", "open_now"]);
    expect(sched.slots[3]!.isDecCashCutoff).toBe(true);
    expect(sched.slots[3]!.daysLeft).toBe(5);
    expect(sched.meets10PctThreshold).toBe(true);
    expect(sched.remainingAmendments).toBe(2);
    expect(sched.estimatedBox030DeductionIls).toBe(Math.round(9_200 * 0.52));
  });

  it("serializes ITA Circular 04/2026 Online Form 150 JSON and Year-1 Operating Agreement flag", () => {
    const out = buildOnlineForm150Payload({
      year: 2026,
      ownerId: "315889900",
      ownerName: "Daniel Elmaliah",
      usdIls: 3.65,
      holding: {
        entity: "dolmen-gate",
        entityName: "Dolmen Gate Media LLC",
        ein: "98-7654321",
        country: "US",
        type: "llc-disregarded",
        formationDate: "2026-02-14",
        ilTreatment: "transparent",
        revenue: 42_000,
        expenses: 8_000,
      },
    });

    expect(out.filename).toBe("עדכון סכמה טופס 150.json");
    expect(out.isYearOneIncorporation).toBe(true);
    expect(out.report.israeliTaxClassification.circular5_2004Elected).toBe(true);
    expect(JSON.parse(out.json).form).toBe("150");
  });

  it("compiles a valid non-empty Zero-CPA Bundle ZIP containing all 6 IRS §1.6038A-3(c) folders + Form 150 + Dossiers", () => {
    const bytes = buildClientZeroCpaBundleZip({
      year: 2026,
      entityId: "dolmen-gate",
      entityName: "Dolmen Gate Media LLC",
      ownerName: "Daniel Elmaliah",
      ownerId: "315889900",
      ein: "98-7654321",
      vatId: "315889900",
      usdIls: 3.65,
      currency: "ILS",
      txns: [
        {
          id: "a",
          date: "2026-03-02",
          amount: 370,
          native: { amount: 100, currency: "USD", rate: 3.7 },
          desc: "Payout",
          source: "bank",
          account: "Wise USD",
          file: "w",
          page: 1,
          category: "business:music",
          why: "",
        },
      ],
      boxes1301: [],
      form150Json: '{"form":"150"}',
    });

    // PK\x03\x04 ZIP magic header
    expect(bytes[0]).toBe(0x50);
    expect(bytes[1]).toBe(0x4b);
    expect(bytes.byteLength).toBeGreaterThan(500);
    const text = new TextDecoder().decode(bytes);
    for (const folder of IRS_6038A_SAFE_HARBOR_FOLDERS) {
      expect(text).toContain(folder);
    }
    // the converted amount, then what the bank moved with its own currency
    expect(text).toContain('"370.00","100.00","USD","Payout"');
    expect(text).toContain("MANIFEST.json");
    expect(text).toContain("04-bank-aml-and-landlord-dossier");
    expect(text).toContain("05-mortgage-1-pager");
  });
});
