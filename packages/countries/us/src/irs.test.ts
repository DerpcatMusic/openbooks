import { describe, expect, it } from "vite-plus/test";
import ref from "../fixtures/irs-old-js.json";
import {
  blankFor,
  buildForm7004Extension,
  ccorpObligations,
  corpTax,
  DE_5472_FAX,
  defaultEquity5472Treatment,
  form7004,
  ownerFlows,
  transactions5472,
  defaultReferenceId,
  form1120,
  form1120ProForma,
  form5472,
  form5472Set,
  irsPeriod,
  isValidReferenceId,
  partIV,
  partV,
  partVI,
  pdfFor,
  PRO_FORMA_STAMP,
  REFERENCE_ID_RE,
  renderPartVIStatement,
  renderPartVStatement,
  us,
  validate5472,
  type IrsInput,
  type PartVIIAnswers,
} from "./index.ts";

const ALL_NO: PartVIIAnswers = { q37: false, q39: false, q40a: false, q41a: false, q42a: false, q42b: false };

// fixtures/irs-old-js.json: web/src/lib/irs.js fill5472/fill1120 baseline. Two intentional compliance corrections vs old JS:
// (1) pro forma 1120 omits item D (f1_13, total assets) per IRS Form 5472 instructions (only name, address, items B and E);
// (2) Part VII is filled only from explicit answers (never silently hardcoded No).
describe("IRS field maps compatible with old irs.js (with i5472 compliance fixes)", () => {
  for (const [i, c] of ref.cases.entries()) {
    const d = c.input as unknown as IrsInput;
    it(`case ${i}: 5472 with explicit Part VII answers matches baseline`, () => expect(form5472({ ...d, partVII: ALL_NO })).toEqual(c.f5472));
    it(`case ${i}: pro forma 1120 matches baseline without item D (total assets)`, () => {
      const expected = { ...c.f1120 } as Record<string, string>;
      delete expected["Page1[0].f1_13[0]"];
      expect(form1120ProForma(d)).toEqual(expected);
    });
  }
});

describe("IRS helpers", () => {
  it("period and Part V totals", () => {
    expect(irsPeriod({ year: 2025, formed: "2025-03-07" })).toEqual({ begin: "2025-03-07", end: "2025-12-31", initial: true });
    expect(irsPeriod({ year: 2026, formed: "2025-03-07" })).toEqual({ begin: "2026-01-01", end: "2026-12-31", initial: false });
    const v = partV({
      transactions: [
        { date: "2025-05-01", desc: "b", amount: -200 },
        { date: "2025-01-01", desc: "a", amount: 500 },
      ],
    });
    expect(v.rows.map((r) => [r.desc, r.kind])).toEqual([
      ["a", "Contribution"],
      ["b", "Distribution"],
    ]);
    expect([v.contributions, v.distributions, v.total]).toEqual([500, 200, 700]);
  });

  it("Part V nets contra-distribution merchant refunds against distributions without netting contributions vs distributions", () => {
    // Israir personal travel charge, partial refund, and rebooking
    const israir = [
      { date: "2026-10-02", desc: "Israir Flight and Tour", amount: -500.64, treatment: "distribution" as const },
      { date: "2026-10-13", desc: "Israir Flight and Tour refund", amount: 219.81, treatment: "distribution" as const },
      { date: "2026-10-15", desc: "Israir Flight and Tour", amount: -191.62, treatment: "distribution" as const },
    ];
    const vIsrair = partV({ transactions: israir });
    expect(vIsrair.distributions).toBe(472.45);
    expect(vIsrair.contributions).toBe(0);
    expect(vIsrair.total).toBe(472.45);
    expect(vIsrair.rows[1]!.kind).toBe("Distribution (refund)");

    const stmt = renderPartVStatement({ year: 2026, legalName: "Example Studio Media LLC", transactions: israir });
    expect(stmt.markdown).toContain("Distribution (refund)");
    expect(stmt.markdown).toContain("-$219.81");
    expect(stmt.totals.distributions).toBe(472.45);
    expect(stmt.totals.total).toBe(472.45);

    expect(defaultEquity5472Treatment({ amount: 219.81, kind: "creditCardCredit", account: "Mercury Checking" })).toBe("distribution");
    expect(defaultEquity5472Treatment({ amount: 219.81, account: "Mercury Credit" })).toBe("distribution");
    expect(defaultEquity5472Treatment({ amount: 187.84, account: "Mercury Checking ••3295" })).toBeUndefined();
    expect(defaultEquity5472Treatment({ amount: -500.64, account: "Mercury Credit" })).toBeUndefined();

    // Combined scenario: Contributions never net against Distributions, while refunds DO net against Distributions
    const combined = partV({
      transactions: [
        { date: "2026-03-01", desc: "Verification deposit", amount: 1.0, treatment: "contribution" },
        { date: "2026-03-05", desc: "Owner capital", amount: 187.84, treatment: "contribution" },
        { date: "2026-04-01", desc: "Wise owner draw", amount: -2812.0, treatment: "distribution" },
        ...israir,
        { date: "2026-10-02", desc: "FX fees", amount: -21.16, treatment: "distribution" },
        { date: "2026-05-03", desc: "Steam", amount: -68.87, treatment: "distribution" },
        { date: "2026-06-04", desc: "AliExpress", amount: -214.88, treatment: "distribution" },
      ],
    });
    expect(combined.contributions).toBe(188.84);
    expect(combined.distributions).toBe(3589.36);
    expect(combined.total).toBe(3778.2);
    expect(form5472({ year: 2026, legalName: "Example Studio Media LLC", transactions: combined.rows })["Page1[0].Line1f_ReadOrder[0].f1_12[0]"]).toBe("3,778");
  });

  it("Part IV vs Part V: owner service payment lands on Part IV line 29 (not Part V), while contribution stays in Part V", () => {
    const txns = [
      { date: "2026-02-01", desc: "Initial capital", amount: 500, treatment: "contribution" as const },
      { date: "2026-04-15", desc: "April services agreement", amount: -1200, treatment: "services" as const },
    ];
    const p4 = partIV({ transactions: txns });
    const p5 = partV({ transactions: txns });
    expect(p4.byLine).toEqual({ "29": 1200 });
    expect(p4.totalPaid).toBe(1200);
    expect(p5.contributions).toBe(500);
    expect(p5.total).toBe(500);
    const f = form5472({ year: 2026, legalName: "Example Studio LLC", transactions: txns, partVII: ALL_NO });
    expect(f["Page2[0].f2_32[0]"]).toBe("1,200"); // Part IV line 29
    expect(f["Page2[0].f2_40[0]"]).toBe("1,200"); // Part IV line 36 total paid
    expect(f["Page2[0].PartV[0].c2_6[0]"]).toBe("X"); // Part V checked because of the $500 contribution
    expect(f["Page1[0].Line1f_ReadOrder[0].f1_12[0]"]).toBe("1,700"); // 1f = 1,200 + 500
    // Only Part IV transactions -> Part V checkbox stays OFF
    const onlyServices = form5472({ year: 2026, legalName: "Example Studio LLC", transactions: [txns[1]!], partVII: ALL_NO });
    expect(onlyServices["Page2[0].f2_32[0]"]).toBe("1,200");
    expect(onlyServices["Page2[0].PartV[0].c2_6[0]"]).toBeUndefined();
    expect(onlyServices["Page1[0].Line1f_ReadOrder[0].f1_12[0]"]).toBe("1,200");
  });

  it("Reference ID numbers (4b(2) f1_22 & 8b(2) f2_3), U.S. TINs (4b(1) f1_21 & 8b(1) f2_2), deterministic generator, and strict validation", () => {
    const gen1 = defaultReferenceId("Example Studio Media LLC", "Dana Levi", 1);
    const gen2 = defaultReferenceId("Example Studio Media LLC", "Dana Levi", 1);
    expect(gen1).toBe(gen2);
    expect(REFERENCE_ID_RE.test(gen1)).toBe(true);
    expect(isValidReferenceId(gen1)).toBe(true);
    expect(isValidReferenceId("REF-IL-OWNER-01")).toBe(false); // hyphens forbidden by IRS Form 5472 instructions
    expect(isValidReferenceId("A".repeat(51))).toBe(false); // > 50 chars forbidden

    // Hebrew party names produce deterministic non-colliding ASCII alphanumeric Reference IDs
    const hebA = defaultReferenceId("Example LLC", "דנה לוי", 1);
    const hebB = defaultReferenceId("Example LLC", "יוסי כהן", 1);
    expect(REFERENCE_ID_RE.test(hebA)).toBe(true);
    expect(hebA).not.toBe(hebB);

    // Explicit ownerReferenceId + rp.referenceId + usTin map to exact PDF fields
    const mapped = form5472({
      year: 2026,
      legalName: "Example Studio Media LLC",
      owner: "Dana Levi",
      ownerTin: "123456782",
      ownerReferenceId: gen1,
      partIII: {
        id: "rp-us",
        name: "US Sister Corp",
        foreign: false,
        usTin: "98-7654321",
        referenceId: "REFUSSISTER02",
        businessCountry: "United States",
        residenceCountry: "United States",
      },
      partVII: ALL_NO,
    });
    expect(mapped["Page1[0].f1_21[0]"]).toBeUndefined();
    expect(mapped["Page1[0].f1_22[0]"]).toBe(gen1);
    expect(mapped["Page1[0].f1_23[0]"]).toBe("123456782");
    expect(mapped["Page2[0].f2_2[0]"]).toBe("98-7654321");
    expect(mapped["Page2[0].f2_3[0]"]).toBe("REFUSSISTER02");
    expect(mapped["Page2[0].c2_1[1]"]).toBe("X");

    // autoReferenceId populates 4b(2) and 8b(2) automatically when no U.S. TIN is present
    const auto = form5472({
      year: 2026,
      legalName: "Example Studio Media LLC",
      owner: "Dana Levi",
      ownerTin: "123456782",
      autoReferenceId: true,
    });
    expect(auto["Page1[0].f1_22[0]"]).toBe(gen1);
    expect(auto["Page2[0].f2_3[0]"]).toBe(gen1);

    // validate5472 accepts Reference ID even if ownerTin is absent, and rejects hyphenated Reference IDs
    const baseValid: IrsInput = {
      year: 2026,
      legalName: "Example Studio Media LLC",
      ein: "12-3456789",
      state: "WY",
      formed: "2026-03-12",
      address: "30 N Gould St Ste R",
      cityStateZip: "Sheridan, WY 82801",
      naics: "512230",
      business: "Audio software & music",
      businessCountries: "Israel, United States",
      owner: "Dana Levi",
      ownerAddress: "10 Herzl St, Rishon LeZion",
      ownerCountry: "Israel",
      partVII: ALL_NO,
    };
    expect(validate5472({ ...baseValid, ownerReferenceId: gen1 })).toEqual([]);
    expect(validate5472({ ...baseValid, ownerTin: "123456782", ownerReferenceId: "BAD-HYPHEN-ID" })).toEqual([
      expect.objectContaining({ field: "ownerReferenceId", code: "invalidReferenceId" }),
    ]);
  });

  it("Part V statement & Part VI nonmonetary / IP licensing statement + c2_7 checkbox", () => {
    const d: IrsInput = {
      year: 2026,
      legalName: "Example Studio Media LLC",
      ein: "33-1234567",
      formed: "2026-03-12",
      owner: "Dana Levi",
      ownerTin: "123456782",
      ownerReferenceId: "REFEXAMPLESTUDIODANA01",
      transactions: [
        {
          date: "2026-03-12",
          desc: "Wyoming SOS & RA formation fee paid personally",
          amount: 199,
          treatment: "formation",
          currency: "ILS",
          originalAmount: 720,
          fxRateToUsd: 0.2764,
        },
        { date: "2026-04-01", desc: "Initial Mercury deposit", amount: 1500, treatment: "contribution" },
        { date: "2026-09-15", desc: "Owner draw", amount: -600, treatment: "distribution" },
      ],
      ipLicenseArrangement: {
        enabled: true,
        scope: "MORF / KONTRA / KURV audio plugins and music master/publishing catalog",
        territory: "Worldwide",
        royaltyRatePct: 0,
        effectiveDate: "2026-03-12",
      },
      partVII: ALL_NO,
    };

    const f = form5472(d);
    expect(f["Page2[0].PartV[0].c2_6[0]"]).toBe("X");
    expect(f["Page2[0].PartVI[0].c2_7[0]"]).toBe("X");

    const s5 = renderPartVStatement(d);
    expect(s5.hasFxConversion).toBe(true);
    expect(s5.totals).toEqual({
      contributions: 1500,
      distributions: 600,
      formation: 199,
      reimbursements: 0,
      other: 0,
      total: 2299,
    });
    expect(s5.markdown).toContain("Bank of Israel");
    expect(s5.markdown).toContain("REFEXAMPLESTUDIODANA01");

    const p6 = partVI(d);
    expect(p6.active).toBe(true);
    const s6 = renderPartVIStatement(d);
    expect(s6.active).toBe(true);
    expect(s6.markdown).toContain("PART VI STATEMENT");
    expect(s6.markdown).toContain("KONTRA");
    expect(s6.markdown).toContain("Royalty-free");
  });

  it("2026 pro-forma 1120 blank resolution & Form 7004 extension packet", () => {
    expect(pdfFor("1120", 2026)).toBeUndefined();
    expect(blankFor("1120", 2026, { allowPriorProForma: false })).toBeUndefined();
    const res2026 = blankFor("1120", 2026, { allowPriorProForma: true });
    expect(res2026?.proFormaPriorYear).toBe(true);
    expect(res2026?.pdf.taxYear).toBe(2025);
    expect(res2026?.revisionBanner).toContain("Tax Year 2026 Pro Forma");
    expect(blankFor("1120", 2024, { allowPriorProForma: true })).toBeUndefined();

    const ext = buildForm7004Extension({
      year: 2026,
      legalName: "Example Studio Media LLC",
      ein: "33-1234567",
      address: "30 N Gould St Ste R",
      cityStateZip: "Sheridan, WY 82801",
      formed: "2026-03-12",
    });
    expect(ext.formCode).toBe("12");
    expect(ext.headerAnnotation).toBe(PRO_FORMA_STAMP);
    expect(ext.faxNumberDomestic).toBe(DE_5472_FAX);
    expect(ext.mailingAddress).toContain("M/S 6112");
    expect(ext.mailingAddress).toContain("Ogden, UT 84201");
    expect(ext.originalDueDate).toBe("2027-04-15");
    expect(ext.extendedDueDate).toBe("2027-10-15");
    expect(ext.line8BalanceDueUsd).toBe(0);
  });

  it("multiple related parties produce separate Form 5472s with accurate line 1g count and line 1h combined total", () => {
    const forms = form5472Set({
      year: 2026,
      legalName: "Example Studio LLC",
      owner: "Alex Cohen",
      ownerCountry: "Israel",
      partVII: ALL_NO,
      relatedParties: [
        {
          id: "rp-2",
          name: "Partner Studio Ltd",
          address: "5 Rothchild Blvd, Tel Aviv",
          tin: "515000001",
          businessCountry: "Israel",
          residenceCountry: "Israel",
          relatedToReportingCorp: true,
          relatedTo25Shareholder: true,
        },
      ],
      transactions: [
        { date: "2026-01-10", desc: "Owner contribution", amount: 500, treatment: "contribution" },
        { date: "2026-04-15", desc: "Owner services", amount: -1200, treatment: "services" },
        { date: "2026-05-01", desc: "Related studio royalty", amount: -800, treatment: "royalty", partyId: "rp-2" },
      ],
    });
    expect(forms).toHaveLength(2);
    expect(forms[0]!.fields["Page1[0].f1_13[0]"]).toBe("2"); // 1g = 2 forms
    expect(forms[0]!.fields["Page1[0].Line1f_ReadOrder[0].f1_12[0]"]).toBe("1,700");
    expect(forms[0]!.fields["Page1[0].f1_14[0]"]).toBe("2,500"); // 1h = 1,700 + 800
    expect(forms[1]!.fields["Page1[0].f1_13[0]"]).toBe("2");
    expect(forms[1]!.fields["Page1[0].Line1f_ReadOrder[0].f1_12[0]"]).toBe("800");
    expect(forms[1]!.fields["Page1[0].f1_14[0]"]).toBe("2,500");
    expect(forms[1]!.fields["Page2[0].f2_1[0]"]).toBe("Partner Studio Ltd, 5 Rothchild Blvd, Tel Aviv");
    expect(forms[1]!.fields["Page2[0].f2_30[0]"]).toBe("800"); // Part IV line 27b royalties paid
    expect(forms[1]!.fields["Page2[0].c2_3[0]"]).toBe("X");
    expect(forms[1]!.fields["Page2[0].c2_4[0]"]).toBeUndefined();
  });

  it("validate5472 catches Hebrew-only owner name, missing fields, and unanswered Part VII questions", () => {
    const issues = validate5472({
      year: 2026,
      legalName: "Example Studio LLC",
      ein: "12-3456789",
      state: "DE",
      formed: "2026-01-15",
      address: "8 The Green",
      cityStateZip: "Dover, DE 19901",
      naics: "512230",
      business: "Music & Software",
      businessCountries: "United States, Israel",
      owner: "דנה לוי",
      ownerAddress: "12 Herzl St, Tel Aviv",
      ownerCountry: "Israel",
      ownerTin: "123456782",
    });
    expect(issues.find((i) => i.field === "owner")).toEqual({ field: "owner", code: "nonAscii", detail: "דנה לוי" });
    expect(issues.filter((i) => i.code === "unansweredPartVII").length).toBe(6);

    // Supplying English legal spelling + explicit Part VII answers clears all issues
    const ok = validate5472({
      year: 2026,
      legalName: "Example Studio LLC",
      ein: "12-3456789",
      state: "DE",
      formed: "2026-01-15",
      address: "8 The Green",
      cityStateZip: "Dover, DE 19901",
      naics: "512230",
      business: "Music & Software",
      businessCountries: "United States, Israel",
      owner: "דנה לוי",
      ownerLegalName: "Dana Levi",
      ownerAddress: "12 Herzl St, Tel Aviv",
      ownerCountry: "Israel",
      ownerTin: "123456782",
      partVII: ALL_NO,
    });
    expect(ok).toEqual([]);
  });

  it("Part II distinct business, citizenship, and residence countries", () => {
    const f = form5472({
      year: 2026,
      ownerCountry: "Israel",
      ownerBusinessCountry: "United States",
      ownerCitizenship: "Israel",
      ownerResidence: "Israel",
    });
    expect(f["Page1[0].f1_24[0]"]).toBe("United States");
    expect(f["Page1[0].f1_25[0]"]).toBe("Israel");
    expect(f["Page1[0].f1_26[0]"]).toBe("Israel");
  });

  it("5472 line 1n/1o from the profile, never a hard-coded country (i5472: 1o = principal country(ies) where business is conducted)", () => {
    const f = form5472({ year: 2025, legalName: "X", businessCountries: "Israel" });
    expect(f["Page1[0].f1_19[0]"]).toBe("Israel");
    expect(f["Page1[0].f1_18[0]"]).toBeUndefined();
    expect(form5472({ year: 2025, taxReturnCountry: "Israel" })["Page1[0].f1_18[0]"]).toBe("Israel");
  });
  it("Part VII is never silently hardcoded No; 43a/43b left blank for a DE even if answered", () => {
    expect(form5472({ year: 2025 })["Page3[0].c3_1[1]"]).toBeUndefined();
    expect(form5472({ year: 2025, partVII: { ...ALL_NO, q43a: false } })["Page3[0].c3_9[1]"]).toBeUndefined();
    expect(form5472({ year: 2025, de: false, partVII: { ...ALL_NO, q43a: false } })["Page3[0].c3_9[1]"]).toBe("X");
  });
  it("Part V includes related-party transactions with the owner besides contributions and distributions (Reg. 1.482-1(i)(7))", () => {
    const v = partV({
      transactions: [
        { date: "2025-01-01", desc: "capital", amount: 1000 },
        { date: "2025-02-01", desc: "hosting the owner paid", amount: 120, related: true },
        { date: "2025-03-01", desc: "rent to owner", amount: -300, related: true },
      ],
    });
    expect(v.rows.map((r) => r.kind)).toEqual(["Contribution", "Received from owner", "Paid to owner"]);
    expect([v.contributions, v.distributions, v.other, v.total]).toEqual([1000, 0, 420, 1420]);
    const f = form5472({ year: 2025, transactions: v.rows });
    expect(f["Page1[0].Line1f_ReadOrder[0].f1_12[0]"]).toBe("1,420");
  });
  it("C-corp 5472: line 3 and Part V off; Part IV still populated when Part IV transactions exist", () => {
    const f = form5472({ year: 2025, legalName: "X", transactions: [{ date: "2025-01-01", desc: "a", amount: 1 }], de: false });
    expect(f["Page1[0].c1_4[0]"]).toBeUndefined();
    expect(f["Page2[0].PartV[0].c2_6[0]"]).toBeUndefined();
    expect(f["Page1[0].Line1f_ReadOrder[0].f1_12[0]"]).toBeUndefined();
    expect(f["Page1[0].c1_3[0]"]).toBe("X");
  });
  it("pro forma 1120 omits item D (total assets) while C-corp 1120 includes it", () => {
    expect(form1120ProForma({ year: 2025, legalName: "DE LLC", ein: "12-3456789", totalAssets: 500 })["Page1[0].f1_13[0]"]).toBeUndefined();
    const d = {
      year: 2026,
      legalName: "Corp LLC",
      totalAssets: 500,
      revenue: 100000,
      cogs: 10000,
      advertising: 5000,
      otherDeductions: 25000,
      otherIncome: 100,
      corpRate: 0.21,
    };
    expect(form1120(d)["Page1[0].f1_13[0]"]).toBe("500");
  });
  it("C-corp 1120: income, deductions, 21% tax", () => {
    const d = { year: 2026, legalName: "Corp LLC", revenue: 100000, cogs: 10000, advertising: 5000, otherDeductions: 25000, otherIncome: 100, corpRate: 0.21 };
    expect(corpTax(d)).toEqual({ gross: 90000, income: 90100, deductions: 30000, taxable: 60100, tax: 12621 });
    const f = form1120(d);
    expect(f["Page1[0].f1_14[0]"]).toBe("100,000");
    expect(f["Page1[0].f1_18[0]"]).toBe("90,000");
    expect(f["Page1[0].f1_26[0]"]).toBe("90,100");
    expect(f["Page1[0].f1_42[0]"]).toBe("30,000");
    expect(f["Page1[0].f1_47[0]"]).toBe("60,100");
    expect(f["Page1[0].f1_48[0]"]).toBe("12,621");
    expect(form1120({ ...d, revenue: 0, cogs: 0, advertising: 0, otherDeductions: 500, otherIncome: 0 })["Page1[0].f1_48[0]"]).toBe("0");
  });
  it("C-corp obligations", () => {
    expect(ccorpObligations(2025, us.table(2025)).map((o) => [o.form, o.due])).toEqual([
      ["1120", "2026-04-15"],
      ["5472", "2026-04-15"],
      ["1042 / 1042-S", "2026-03-15"],
      ["State annual report", undefined],
    ]);
  });
});

describe("transactions5472", () => {
  const row = (id: string, amount: number, category = "equity:owner") => ({ id, date: "2026-05-01", desc: id, amount, category });
  it("keeps the user's treatment, marks non-owner rows as related and adds only this year's off-bank events", () => {
    const got = transactions5472(
      [row("a", 100), row("b", -40), row("c", -30, "expense:software")],
      {
        treatments: { b: "reimbursement" },
        events: {
          "2026": [
            { id: "e1", date: "2026-01-02", desc: "fee", amount: 500, treatment: "formation" },
            { id: "e2", date: "2025-01-02", desc: "misfiled", amount: 9 },
          ],
          "2025": [{ id: "e3", date: "2025-03-02", desc: "last year", amount: 7 }],
        },
      },
      2026,
    );
    expect(got.map((t) => [t.id, t.treatment, !!t.related])).toEqual([
      ["a", undefined, false],
      ["b", "reimbursement", false],
      ["c", undefined, true],
      ["e1", "formation", false],
    ]);
    // the setup cost the owner paid counts as money put in; the row they called a reimbursement as money taken out
    expect(ownerFlows({ transactions: got })).toEqual({ paidIn: 600, tookOut: 70 });
  });
});

describe("form7004", () => {
  const d = { year: 2026, legalName: "Acme LLC", ein: "12-3456789", address: "1 Main St", cityStateZip: "Cheyenne, WY 82001" };
  const at = (m: Record<string, string>, n: number) => m[`Page1[0].f1_${n}[0]`];
  it("asks for form code 12 and marks a first short year", () => {
    const m = form7004({ ...d, formed: "2026-03-12" });
    expect([9, 10, 12, 13, 14, 15].map((n) => at(m, n))).toEqual(["1", "2", "March 12", "26", "December 31", "26"]);
    expect(m["Page1[0].c1_4[0]"]).toBe("X");
    expect([5, 6, 8].map((n) => at(m, n))).toEqual(["Cheyenne", "WY", "82001"]);
    expect([16, 17, 18].map((n) => at(m, n))).toEqual(["0", "0", "0"]);
  });
  it("a corporation's tentative tax is its 1120's, and payments the books don't know stay blank", () => {
    const corp = { ...d, de: false, revenue: 100000, cogs: 10000, advertising: 5000, otherDeductions: 25000, otherIncome: 0, corpRate: 0.21 };
    expect([16, 17, 18].map((n) => at(form7004(corp), n))).toEqual(["12600", undefined, undefined]);
    expect([16, 17, 18].map((n) => at(form7004({ ...corp, paymentsUsd: 2600 }), n))).toEqual(["12600", "2600", "10000"]);
  });
  it("a full year is a calendar year", () => {
    const m = form7004({ ...d, year: 2027, formed: "2026-03-12" });
    expect(at(m, 11)).toBe("27");
    expect(at(m, 12)).toBeUndefined();
  });
});
