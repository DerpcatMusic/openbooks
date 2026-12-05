import { describe, expect, it } from "vite-plus/test";
import { classifyForeignOwnerStream, evaluate1040NrTrigger, isValidIsraeliId, reconcile1042S, US_ISRAEL_TREATY_ARTICLES, validateW8Ben } from "./index.ts";

describe("U.S.–Israel Income Tax Treaty canonical article numbering & revenue classifier", () => {
  it("pins exact U.S.–Israel Treaty articles (Art. 5 PE, Art. 7 Real Property, Art. 8 Business Profits, Art. 14 Royalties, Art. 26 FTC)", () => {
    expect(US_ISRAEL_TREATY_ARTICLES.permanentEstablishment.article).toBe("Article 5");
    expect(US_ISRAEL_TREATY_ARTICLES.realProperty).toEqual({ article: "Article 7", topic: "Income from Real Property" });
    expect(US_ISRAEL_TREATY_ARTICLES.businessProfits).toEqual({ article: "Article 8", topic: "Business Profits" });
    expect(US_ISRAEL_TREATY_ARTICLES.royalties.copyrightRate).toBe(0.1);
    expect(US_ISRAEL_TREATY_ARTICLES.royalties.industrialRate).toBe(0.15);
    expect(US_ISRAEL_TREATY_ARTICLES.doubleTaxationRelief.article).toBe("Article 26");
  });

  it("classifies music/copyright royalties as FDAP at 10% on U.S. plays (15% industrial, 30% without W-8BEN), Not ETBUS", () => {
    const music = classifyForeignOwnerStream({
      kind: "music-copyright-royalty",
      grossUsd: 10_000,
      usSourceShare: 0.45,
      hasValidW8Ben: true,
    });
    expect(music.character).toBe("FDAP");
    expect(music.etbus).toBe(false);
    expect(music.source).toBe("Mixed");
    expect(music.usTaxableBaseUsd).toBe(4500);
    expect(music.foreignSourceExcludedUsd).toBe(5500);
    expect(music.effectiveWithholdingRate).toBe(0.1);
    expect(music.expectedUsTaxUsd).toBe(450);
    expect(music.citations).toContain("U.S.–Israel Income Tax Treaty Article 14(2)(a)");

    const industrial = classifyForeignOwnerStream({
      kind: "industrial-patent-royalty",
      grossUsd: 2000,
      hasValidW8Ben: true,
    });
    expect(industrial.effectiveWithholdingRate).toBe(0.15);
    expect(industrial.expectedUsTaxUsd).toBe(300);

    const noW8 = classifyForeignOwnerStream({
      kind: "music-copyright-royalty",
      grossUsd: 2000,
      hasValidW8Ben: false,
    });
    expect(noW8.effectiveWithholdingRate).toBe(0.3);
    expect(noW8.expectedUsTaxUsd).toBe(600);
  });

  it("classifies downloadable digital software / audio plugins via Polar MoR as 0% U.S. federal tax under 26 CFR §1.861-18 & Treaty Art. 5 & 8", () => {
    const plugins = classifyForeignOwnerStream({
      kind: "digital-software-mor",
      grossUsd: 85_000,
      merchantOfRecord: "Polar",
    });
    expect(plugins.character).toBe("BusinessProfits_CopyrightedArticle");
    expect(plugins.etbus).toBe(false);
    expect(plugins.hasUsPe).toBe(false);
    expect(plugins.effectiveWithholdingRate).toBe(0);
    expect(plugins.expectedUsTaxUsd).toBe(0);
    expect(plugins.stateSalesTaxExposure).toBe("exempt_mor");
    expect(plugins.treatyArticles).toEqual(["Article 5", "Article 8"]);
    expect(plugins.citations.some((c) => c.includes("1.861-18"))).toBe(true);
    expect(plugins.citations.some((c) => c.includes("Article 7"))).toBe(false);
  });

  it("classifies AnatoMe cloud/online services performed in Israel via U.S. Stripe as 0% U.S. tax under 26 CFR §1.861-19 + generates 1099-K memo", () => {
    const anatome = classifyForeignOwnerStream({
      kind: "cloud-service-outside-us",
      grossUsd: 42_000,
      processorIsUsEntity: true,
      llcEinOn1099K: true,
      nonUsBuyerShare: 1.0,
      llcLegalName: "Dolmen Gate Media LLC",
      llcEin: "33-1234567",
      ownerName: "Daniel Elmaliah",
      taxYear: 2026,
    });
    expect(anatome.character).toBe("CloudOrForeignService");
    expect(anatome.source).toBe("Foreign");
    expect(anatome.etbus).toBe(false);
    expect(anatome.expectedUsTaxUsd).toBe(0);
    expect(anatome.stateSalesTaxExposure).toBe("none_foreign_buyers");
    expect(anatome.citations).toContain("26 CFR §1.861-19 (T.D. 10022)");
    expect(anatome.citations).toContain("IRC §862(a)(3)");
    expect(anatome.reconciliation1099KMemo).toContain("FORM 1099-K STATUTORY RECONCILIATION MEMORANDUM");
    expect(anatome.reconciliation1099KMemo).toContain("301.7701-2(c)(2)(i)");
    expect(anatome.reconciliation1099KMemo).toContain("$42,000.00");
  });
});

describe("Form 1040-NR + ITIN (Form W-7) Trigger Evaluator", () => {
  it("returns required=false in the clean non-ETBUS + exact 10% withholding scenario", () => {
    const clean = evaluate1040NrTrigger({
      etbus: false,
      usSourceFdapGrossUsd: 5000,
      usTaxWithheldUsd: 500,
      applicableFdapRate: 0.1,
    });
    expect(clean.required).toBe(false);
    expect(clean.mandatoryByStatute).toBe(false);
    expect(clean.needsW7Itin).toBe(false);
    expect(clean.reasonCode).toBe("satisfied_at_source");
  });

  it("flags mandatory 1040-NR + W-7 when ETBUS or when FDAP is under-withheld below 10%", () => {
    const etbus = evaluate1040NrTrigger({ etbus: true, usSourceFdapGrossUsd: 0, usTaxWithheldUsd: 0 });
    expect(etbus.required).toBe(true);
    expect(etbus.mandatoryByStatute).toBe(true);
    expect(etbus.needsW7Itin).toBe(true);
    expect(etbus.reasonCode).toBe("etbus");

    const under = evaluate1040NrTrigger({
      etbus: false,
      usSourceFdapGrossUsd: 5000,
      usTaxWithheldUsd: 200,
      applicableFdapRate: 0.1,
    });
    expect(under.required).toBe(true);
    expect(under.mandatoryByStatute).toBe(true);
    expect(under.underWithheldUsd).toBe(300);
    expect(under.reasonCode).toBe("fdap_underwithheld");
  });

  it("flags 1040-NR + W-7 to reclaim 30% over-withholding (not creditable in Israel under Art. 26)", () => {
    const over = evaluate1040NrTrigger({
      etbus: false,
      usSourceFdapGrossUsd: 5000,
      usTaxWithheldUsd: 1500,
      applicableFdapRate: 0.1,
    });
    expect(over.required).toBe(true);
    expect(over.mandatoryByStatute).toBe(false);
    expect(over.needsW7Itin).toBe(true);
    expect(over.overWithheldUsd).toBe(1000);
    expect(over.reasonCode).toBe("refund_overwithholding");
  });
});

describe("Form W-8BEN Validator & 30-Day Change-in-Circumstances Generator", () => {
  it("validates Israeli ID checksums", () => {
    expect(isValidIsraeliId("123456782")).toBe(true);
    expect(isValidIsraeliId("123456789")).toBe(false);
  });

  it("flags signing Form W-9 or naming the LLC on Line 1 as P0 errors", () => {
    const w9Err = validateW8Ben({
      submittedForm: "W-9",
      viaDisregardedLlc: true,
      llcLegalName: "Dolmen Gate Media LLC",
      ownerFullName: "Daniel Elmaliah",
      line1BeneficialOwnerName: "Dolmen Gate Media LLC",
      ownerForeignTin: "123456782",
    });
    expect(w9Err.valid).toBe(false);
    expect(w9Err.hasP0Error).toBe(true);
    expect(w9Err.issues.map((i) => i.code)).toContain("w9_false_certification");
    expect(w9Err.issues.map((i) => i.code)).toContain("llc_named_on_line1");
  });

  it("catches the exact bug where a 9-digit Israeli ID was entered on Line 5 instead of Line 6a and emits a corrected 30-day template", () => {
    const res = validateW8Ben({
      submittedForm: "W-8BEN",
      viaDisregardedLlc: true,
      llcLegalName: "Dolmen Gate Media LLC",
      llcEin: "33-1234567",
      ownerFullName: "Daniel Elmaliah",
      ownerResidenceAddress: "10 Herzl St, Rishon LeZion, Israel",
      ownerCountry: "Israel",
      ownerForeignTin: "123456782",
      ownerHasUsSsnOrItin: false,
      line1BeneficialOwnerName: "Daniel Elmaliah",
      line5UsTin: "123456782", // BUG: Israeli ID placed on Line 5!
      line6aForeignTin: "",
      line9TreatyCountry: "Israel",
      line10ArticleAndParagraph: "Article 14",
      line10RatePct: 10,
    });
    expect(res.valid).toBe(false);
    expect(res.hasP0Error).toBe(true);
    expect(res.requires30DayChangeNotice).toBe(true);
    expect(res.issues.map((i) => i.code)).toContain("foreign_id_on_line5");
    expect(res.issues.map((i) => i.code)).toContain("missing_line6a_ftin");

    // Corrected template verification
    expect(res.correctedTemplate.line1BeneficialOwnerName).toBe("Daniel Elmaliah");
    expect(res.correctedTemplate.line5UsSsnOrItin).toBe("");
    expect(res.correctedTemplate.line6aForeignTin).toBe("123456782");
    expect(res.correctedTemplate.line7ReferenceNumbers).toContain("Dolmen Gate Media LLC");
    expect(res.correctedTemplate.partIILine9TreatyCountry).toBe("Israel");
    expect(res.correctedTemplate.partIILine10ArticleAndParagraph).toContain("Article 14");
    expect(res.correctedTemplate.partIILine10RatePct).toBe(10);
    expect(res.changeInCircumstancesNotice).toContain("30-DAY NOTIFICATION UNDER 26 CFR §1.1441-1(e)(4)(ii)(D)");
  });
});

describe("Per-Payer Form 1042-S Reconciliation Ledger", () => {
  it("caps Israeli Form 1324 FTC at the 10% treaty rate and isolates 30% excess for Form 1040-NR refund", () => {
    const ledger = reconcile1042S([
      {
        taxYear: 2026,
        withholdingAgentName: "DistroKid",
        withholdingAgentEin: "46-1234567",
        incomeCode: "12",
        grossIncomeUsd: 3000,
        federalTaxWithheldUsd: 300, // exact 10%
        fxIlsPerUsd: 3.65,
      },
      {
        taxYear: 2026,
        withholdingAgentName: "YouTube / Google LLC",
        withholdingAgentEin: "77-0493581",
        incomeCode: "12",
        grossIncomeUsd: 2000,
        federalTaxWithheldUsd: 600, // 30% withheld prior to W-8BEN
        recipientNameOnForm: "Dolmen Gate Media LLC",
        fxIlsPerUsd: 3.65,
      },
    ]);

    expect(ledger.totalGrossUsd).toBe(5000);
    expect(ledger.totalWithheldUsd).toBe(900);
    expect(ledger.expectedTreatyTaxUsd).toBe(500);
    expect(ledger.creditableOnIsraeli1324Usd).toBe(500); // $300 + $200 capped at 10%!
    expect(ledger.creditableOnIsraeli1324Ils).toBe(1825); // 500 * 3.65
    expect(ledger.overWithheldRefundableUsd).toBe(400); // $600 - $200 = $400 refund via 1040-NR
    expect(ledger.underWithheldDueUsd).toBe(0);
    expect(ledger.status).toBe("overwithheld_1040nr_refund");
    expect(ledger.eligibleFor1040NrRefund).toBe(true);
    expect(ledger.rows[1]!.flags).toContain("statutory_30pct_overwithheld");
    expect(ledger.rows[1]!.flags).toContain("llc_named_as_recipient_box13a");
  });
});
