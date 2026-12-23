import { describe, expect, it } from "vite-plus/test";
import {
  auditWyomingLlcGovernance,
  checkLlcFbarExposure,
  checkWayfairNexus,
  classifyContractorCompliance,
  evaluateFincenBoiStatus,
  exportIris1099NecCsv,
  nec1099Threshold,
  prepare1099s,
  usDeadlines,
  wyomingAnnualLicenseFee,
  wyomingAnnualReportSchedule,
} from "./index.ts";

describe("Foreign vs U.S. Contractors & IRS IRIS 1099-NEC CSV Export", () => {
  it("enforces $600 (2025) vs $2,000 (2026 OBBBA §70433) thresholds for U.S. contractors and exempts foreign contractors outside the U.S. (IRC §862(a)(3))", () => {
    expect(nec1099Threshold(2025)).toBe(600);
    expect(nec1099Threshold(2026)).toBe(2000);

    // Yuval in Israel performing 100% of services outside the US -> 0% withholding, NO 1099-NEC, NO 1042-S
    const yuval = classifyContractorCompliance(
      {
        id: "v-yuval",
        name: "Yuval Cohen",
        country: "Israel",
        payee: "foreign",
        w8ben: "2026-04-01",
        foreignPerformanceCert: true,
        servicesPerformedOutsideUs: true,
      },
      15_000,
      2026,
    );
    expect(yuval.classification).toBe("foreign_outside_us_exempt");
    expect(yuval.withholdingRate).toBe(0);
    expect(yuval.file1099Nec).toBe(false);
    expect(yuval.file1042S).toBe(false);
    expect(yuval.missingDocs).toEqual([]);

    // Foreign contractor missing W-8BEN and foreign-performance statement is flagged for audit retention
    const missingDocs = classifyContractorCompliance({ id: "v-f2", name: "Noam Dev", country: "IL" }, 5000, 2026);
    expect(missingDocs.file1099Nec).toBe(false);
    expect(missingDocs.missingDocs).toEqual(["noW8Ben", "noForeignPerfCert"]);

    // US contractor paid $1,500: reportable in 2025 (>= $600), below threshold in 2026 (< $2,000)
    const usVendor = {
      id: "v-us",
      name: "Alex Mastering",
      address: "100 Music Row",
      city: "Nashville",
      state: "TN",
      zip: "37203",
      country: "US",
      tin: "123-45-6789",
      tinType: "ssn" as const,
      w9: true,
      payee: "individual" as const,
    };
    expect(classifyContractorCompliance(usVendor, 1500, 2025).file1099Nec).toBe(true);
    expect(classifyContractorCompliance(usVendor, 1500, 2026).file1099Nec).toBe(false);
    expect(classifyContractorCompliance(usVendor, 2500, 2026).file1099Nec).toBe(true);
  });

  it("exports clean IRS IRIS Taxpayer Portal CSV excluding foreign contractors, cards, and below-threshold payees", () => {
    const vendors = [
      {
        id: "v1",
        name: "Alex Mastering",
        address: "100 Music Row",
        city: "Nashville",
        state: "TN",
        zip: "37203",
        tin: "123456789",
        tinType: "ssn" as const,
        w9: true,
      },
      {
        id: "v2",
        name: "Yuval Cohen",
        country: "Israel",
        payee: "foreign" as const,
        w8ben: true,
        foreignPerformanceCert: true,
      },
      {
        id: "v3",
        name: "Small US Freelancer",
        address: "5 Oak St",
        city: "Austin",
        state: "TX",
        zip: "78701",
        tin: "987654321",
        w9: true,
      },
    ];
    const rows = prepare1099s({
      year: 2026,
      vendors,
      bills: [],
      txns: [
        { id: "t1", date: "2026-05-10", amount: -3200, desc: "Alex Mastering mix", account: "Mercury Checking", category: "expense:contractors" },
        { id: "t2", date: "2026-06-15", amount: -8000, desc: "Yuval Cohen dev", account: "Mercury Checking", category: "expense:contractors" },
        { id: "t3", date: "2026-07-01", amount: -1200, desc: "Small US Freelancer", account: "Mercury Checking", category: "expense:contractors" },
      ],
    });
    const csv = exportIris1099NecCsv(
      rows,
      {
        name: "Example Studio Media LLC",
        tin: "33-1234567",
        tinType: "ein",
        address: "30 N Gould St Ste R",
        city: "Sheridan",
        state: "WY",
        zip: "82801",
        phone: "(307) 555-0199",
      },
      2026,
    );
    const lines = csv.trim().split("\n");
    expect(lines).toHaveLength(2); // Header + Alex Mastering ONLY (Yuval foreign excluded, Small US < $2,000 excluded)
    expect(lines[0]).toContain("Box 1 Nonemployee Compensation");
    expect(lines[1]).toContain("Example Studio Media LLC,EIN,33-1234567");
    expect(lines[1]).toContain("Alex Mastering,SSN,123-45-6789");
    expect(lines[1]).toContain("3200.00");
    expect(csv).not.toContain("Yuval");
    expect(csv).not.toContain("Small US");
  });
});

describe("Wyoming Annual Report Formula (W.S. §17-29-209), Anniversary Deadline & Governance", () => {
  it("computes exact W.S. §17-29-209 license fee with $60 minimum and $300,000 breakpoint", () => {
    expect(wyomingAnnualLicenseFee(0)).toBe(60);
    expect(wyomingAnnualLicenseFee(150_000)).toBe(60);
    expect(wyomingAnnualLicenseFee(300_000)).toBe(60);
    expect(wyomingAnnualLicenseFee(300_050)).toBe(60.01);
    expect(wyomingAnnualLicenseFee(500_000)).toBe(100);
    expect(wyomingAnnualLicenseFee(1_250_000)).toBe(250);
  });

  it("computes exact 1st-of-anniversary-month due date and +60-day administrative dissolution warning", () => {
    // 2026-03-12 formation -> not required in 2026, first due 2027-03-01, delinquent dissolution after +60 days (2027-04-30)
    const y2026 = wyomingAnnualReportSchedule("2026-03-12", 2026);
    expect(y2026.reportRequiredForYear).toBe(false);
    expect(y2026.dueDate).toBe("2027-03-01");

    const y2027 = wyomingAnnualReportSchedule("2026-03-12", 2027, { wyAssetsUsd: 0, asOfDate: "2027-03-15" });
    expect(y2027.reportRequiredForYear).toBe(true);
    expect(y2027.dueDate).toBe("2027-03-01");
    expect(y2027.delinquentDissolutionDate).toBe("2027-04-30");
    expect(y2027.licenseFeeUsd).toBe(60);
    expect(y2027.status).toBe("delinquent_60d_window");

    const dissolved = wyomingAnnualReportSchedule("2026-03-12", 2027, { asOfDate: "2027-05-02" });
    expect(dissolved.status).toBe("dissolution_risk");

    // usDeadlines integration: 2026 formation emits NO 2024/2025 returns or 2026 WY report; emits 2026 Form 5472 + 2027 WY report in 2027
    expect(usDeadlines(2025, { businessType: "llc-disregarded", state: "WY", formed: "2026-03-12" })).toEqual([]);
    expect(usDeadlines(2026, { businessType: "llc-disregarded", state: "WY", formed: "2026-03-12" })).toEqual([]);
    const dl2027 = usDeadlines(2027, { businessType: "llc-disregarded", state: "WY", formed: "2026-03-12", wyomingAssetsUsd: 500_000 });
    expect(dl2027.map((d) => d.id)).toContain("us.5472.2026");
    const wyDl = dl2027.find((d) => d.id === "us.wy.annual");
    expect(wyDl?.date).toBe("2027-03-01");
    expect(wyDl?.title.en).toContain("$100.00");
  });

  it("audits Registered Agent renewal, SMLLC Operating Agreement, and W.S. §17-29-304 commingling veil-piercing", () => {
    const bad = auditWyomingLlcGovernance({
      formedDate: "2026-03-12",
      asOfDate: "2027-04-01",
      hasActiveRegisteredAgent: true,
      registeredAgentRenewalDate: "2027-03-11",
      hasSignedSingleMemberOperatingAgreement: false,
      unbookedPersonalExpensesInLlcAccount: 2,
    });
    expect(bad.compliant).toBe(false);
    expect(bad.issues.map((i) => i.code)).toEqual(["registered_agent_renewal_past_due", "unsigned_operating_agreement", "veil_piercing_commingling"]);
  });
});

describe("FinCEN BOI Exemption, Domestic-LLC FBAR Trap & State Wayfair Nexus", () => {
  it("confirms domestic US-formed LLCs (100% foreign-owned) are exempt from FinCEN BOI under 31 CFR §1010.380", () => {
    const wy = evaluateFincenBoiStatus({ formationJurisdiction: "WY", foreignOwnershipPct: 100 });
    expect(wy.required).toBe(false);
    expect(wy.classification).toBe("exempt_domestic_entity");
    expect(wy.citation).toContain("31 CFR §1010.380");

    // Both "Israel" and { formationJurisdiction: "IL", formationCountry: "IL" } are detected as foreign reporting companies when registered in a US state
    const foreignReg = evaluateFincenBoiStatus({
      formationJurisdiction: "IL",
      formationCountry: "IL",
      registeredToDoBusinessInUsState: true,
      foreignOwnershipPct: 100,
    });
    expect(foreignReg.required).toBe(true);
    expect(foreignReg.classification).toBe("foreign_reporting_company");

    const israelByName = evaluateFincenBoiStatus({
      formationJurisdiction: "Israel",
      registeredToDoBusinessInUsState: true,
      foreignOwnershipPct: 100,
    });
    expect(israelByName.required).toBe(true);
    expect(israelByName.classification).toBe("foreign_reporting_company");
  });

  it("flags P0 FinCEN Form 114 (FBAR) when a US LLC holds non-US accounts > $10,000 while excluding US Mercury accounts and personal owner accounts", () => {
    // Clean setup: LLC holds only US Mercury Checking ($85,000) + owner holds personal Bank Hapoalim ($50,000) -> NO LLC FBAR!
    const clean = checkLlcFbarExposure(
      [
        { institutionName: "Mercury (Column N.A.)", country: "US", peakBalanceUsd: 85_000, holder: "llc" },
        { institutionName: "Bank Hapoalim Personal", country: "IL", peakBalanceUsd: 50_000, holder: "owner_personal" },
      ],
      2026,
    );
    expect(clean.fbarRequired).toBe(false);
    expect(clean.severity).toBe("OK");
    expect(clean.aggregateForeignPeakUsd).toBe(0);
    expect(clean.domesticUsPeakUsd).toBe(85_000);

    // Trap setup: LLC itself opens Wise Europe (BE) + Israeli corporate account totaling $12,500 peak -> P0 FBAR!
    const trap = checkLlcFbarExposure(
      [
        { institutionName: "Mercury Checking", country: "US", peakBalanceUsd: 40_000, holder: "llc" },
        { institutionName: "Wise Europe SA", country: "BE", peakBalanceUsd: 6_500, holder: "llc" },
        { institutionName: "Bank Leumi LLC Account", country: "IL", peakBalanceUsd: 6_000, holder: "llc" },
      ],
      2026,
    );
    expect(trap.fbarRequired).toBe(true);
    expect(trap.severity).toBe("P0");
    expect(trap.aggregateForeignPeakUsd).toBe(12_500);
    expect(trap.dueDate).toBe("2027-04-15");
    expect(trap.autoExtendedDueDate).toBe("2027-10-15");
  });

  it("monitors Wayfair state economic nexus ($100k standard, $500k CA/TX/NY, $0 AK/DE/MT/NH/OR) and exempts Polar MoR sales", () => {
    const sales = {
      CA: 420_000, // approaching $500k (84%), not exceeded
      TX: 510_000, // exceeded $500k
      FL: 105_000, // exceeded $100k
      WA: 85_000, // approaching $100k (85%)
      OR: 250_000, // NOMAD non-sales-tax state -> $0
      DE: 300_000, // NOMAD non-sales-tax state -> $0
      IL_FOREIGN: 900_000, // non-US -> exempt
    };
    const mor = checkWayfairNexus(sales, true);
    expect(mor.exemptViaMoR).toBe(true);
    expect(mor.exceededStates).toEqual([]);

    const direct = checkWayfairNexus(sales, false);
    expect(direct.exceededStates).toEqual(["TX", "FL"]);
    expect(direct.approachingStates).toEqual(["CA", "WA"]);
    expect(direct.states.find((s) => s.state === "OR")?.status).toBe("no_sales_tax_state");
    expect(direct.states.find((s) => s.state === "DE")?.thresholdUsd).toBe(0);
    expect(direct.states.find((s) => s.state === "IL_FOREIGN")?.status).toBe("non_us_exempt");
  });
});
