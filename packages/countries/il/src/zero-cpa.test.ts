import { describe, expect, test } from "vite-plus/test";
import {
  BTL_672_TIKUN_URL,
  buildForm1301PortalGuide,
  buildForm150,
  buildIncomeVerificationDossier,
  buildItaSelfServiceActions,
  evaluateBtl672Schedule,
  foreignTaxCreditByBasket,
  form1301,
  il,
  ITA_1301_FULL_ONLINE_OPTION_HE,
  ITA_1301_LEGACY_PAPER_OPTION_HE,
  ONLINE_FORM_150_SCHEMA_NAME,
  serializeOnlineForm150,
} from "./index.ts";

describe("Israeli Zero-CPA Portal Autopilot (zero-cpa.ts)", () => {
  const T2026 = il.table(2026);

  test("buildForm1301PortalGuide enforces 'הזנת דו\"ח שנתי מלא ליחיד', integer ₪ boxes, 52% anti-double-haircut, <₪300k Form 6111 exemption & merged 1042-S", () => {
    const ftc = foreignTaxCreditByBasket({
      currentYear: 2026,
      netOrdinaryTax: 18_000,
      ordinaryIncome: 180_000,
      baskets: [
        { basket: "business", foreignIncome: 80_000, foreignTaxPaid: 0, performedInIsrael: true },
        { basket: "royalty", foreignIncome: 20_000, grossForeignIncome: 20_000, foreignTaxPaid: 2_000, country: "US" },
      ],
    });

    const guide = buildForm1301PortalGuide({
      taxYear: 2026,
      rates: T2026,
      netBusinessProfitIls: 142_500.4,
      grossTurnoverExclVatIls: 185_000.2,
      grossTurnoverInclVatIls: 218_300, // < ₪300,000 -> Form 6111 exempt!
      osekZairElected: false,
      zairStatutorilyBlocked: true,
      btlPureNiPrincipalPaidCashIls: 6_400,
      btlHealthTaxPaidIls: 4_100,
      pensionDepositsIls: 16_000,
      kerenHishtalmutDepositsIls: 10_000,
      capitalAndInterest: {
        interest15PctBox060Ils: 1_250,
        interest20PctBox067Ils: 0,
        interest25PctBox157Ils: 3_420,
        tradedSecuritiesTurnoverBox256Ils: 95_000,
        unoffsetCapitalLossesBox166Ils: 1_800,
        taxWithheldAtSourceIls: 855,
      },
      annexD1324: {
        totalForeignIncomeIls: 100_000,
        totalForeignTaxPaidIls: 2_000,
        totalFtcAllowedIls: ftc.totalCredit,
        ftcBreakdown: ftc,
        us1042SSlipsCount: 3,
        us1042SMergedSinglePdf: true,
      },
      attachmentsStatus: {
        hasPensionHishtalmutAnnualCert: true,
        hasBtlAnnualIncomeTaxCert: true,
        idfEligibleForSoldierPoints: true,
        hasIdfDischargeCert: true,
        hasForm867Cert: true,
        hasForeignHoldingsForm150: true,
        form150Ready: true,
        refundBankAccountVerified: true,
      },
    });

    expect(guide.mandatoryPortalOptionHe).toBe(ITA_1301_FULL_ONLINE_OPTION_HE);
    expect(guide.forbiddenPortalOptionHe).toBe(ITA_1301_LEGACY_PAPER_OPTION_HE);
    expect(guide.onlineDueDate).toBe("2027-06-30");
    expect(guide.portalEntryWarning).toContain(ITA_1301_FULL_ONLINE_OPTION_HE);
    expect(guide.portalEntryWarning).toContain(ITA_1301_LEGACY_PAPER_OPTION_HE);
    expect(guide.readyToTransmit).toBe(true);

    // Every box is an exact integer ₪
    for (const b of guide.boxes) {
      expect(Number.isInteger(b.valueIls)).toBe(true);
    }

    const byBox = Object.fromEntries(guide.boxes.map((b) => [b.box, b]));
    expect(byBox["150 / 170"]?.valueIls).toBe(142_500);
    expect(byBox["238"]?.valueIls).toBe(185_000);
    // Box 030 holds 100% pure NI (6,400), NEVER pre-multiplied by 52%, while ITA auto-computes 52% = 3,328
    expect(byBox["030"]?.valueIls).toBe(6_400);
    expect(byBox["030"]?.itaAutoComputedEffectIls).toBe(3_328);
    expect(byBox["030"]?.warning).toContain("NEVER pre-multiply Box 030 by 52%");

    expect(byBox["135 / 268"]?.valueIls).toBe(16_000);
    expect(byBox["136"]?.valueIls).toBe(10_000);
    // 4.5% of 142,500 = 6,412.5 -> 6,413 deductible
    expect(byBox["136"]?.itaAutoComputedEffectIls).toBe(6_413);
    expect(byBox["060"]?.valueIls).toBe(1_250);
    expect(byBox["067"]?.valueIls).toBe(0);
    expect(byBox["157"]?.valueIls).toBe(3_420);
    expect(byBox["256"]?.valueIls).toBe(95_000);
    expect(byBox["166"]?.valueIls).toBe(1_800);
    expect(byBox["290"]?.valueIls).toBe(100_000);

    // Form 6111 coded annex is exempt below ₪300,000 incl. VAT
    expect(guide.annexA1320.form6111Exempt).toBe(true);
    expect(guide.annexD1324.baskets.length).toBe(2);
    expect(guide.attachments.map((a) => a.id)).toEqual(
      expect.arrayContaining([
        "pension_kh_annual_cert",
        "btl_annual_income_tax_cert",
        "idf_discharge_certificate",
        "form_867_bank_broker",
        "merged_us_1042s",
        "online_form_150_and_charter",
      ]),
    );
  });

  test("buildForm1301PortalGuide blocks simultaneous Osek Zair + Box 030, pre-multiplied 52% Box 030, unmerged 1042-S, and integrates form1301()", () => {
    const r = form1301({
      y: 2026,
      txns: [
        {
          id: "1",
          date: "2026-04-01",
          amount: 90_000,
          desc: "Client",
          account: "Leumi",
          category: "business:client",
          why: "manual",
          source: "csv",
          file: "a.csv",
          page: 1,
        },
      ],
      type: "osek-zair",
      T: T2026,
      profile: { id: "322554411", discharge: "2025-02-15", serviceMonths: 32 },
    });

    const blocked = buildForm1301PortalGuide({
      taxYear: 2026,
      form1301Result: r,
      rates: T2026,
      osekZairElected: true,
      zairStatutorilyBlocked: true,
      btlPureNiPrincipalPaidCashIls: 4_000,
      btlEnteredWasPreMultiplied52Pct: true,
      grossTurnoverInclVatIls: 350_000, // >= ₪300,000 -> Form 6111 NOT exempt
      annexD1324: {
        totalForeignIncomeIls: 15_000,
        totalForeignTaxPaidIls: 1_500,
        us1042SSlipsCount: 2,
        us1042SMergedSinglePdf: false,
      },
      attachmentsStatus: {
        refundBankAccountVerified: false,
      },
    });

    expect(blocked.readyToTransmit).toBe(false);
    expect(blocked.annexA1320.form6111Exempt).toBe(false);
    const failedCodes = blocked.validations.filter((v) => !v.passed).map((v) => v.code);
    expect(failedCodes).toEqual(
      expect.arrayContaining([
        "osek_zair_statutorily_disqualified",
        "simultaneous_osek_zair_and_box_030",
        "box_030_pre_multiplied_52pct",
        "annex_1324_merged_1042s",
        "refund_bank_account_verified",
      ]),
    );
  });

  test("serializeOnlineForm150 builds 5-step Circular 04/2026 wizard, marks 'כן שקוף', and enforces Instruction Item 4 Year-1 Articles + Signed OA", () => {
    const f150Report = buildForm150(
      {
        entity: "dolmen-gate",
        entityName: "Dolmen Gate Media LLC",
        ein: "98-7654321",
        country: "US",
        type: "llc-disregarded",
        formationDate: "2026-03-11",
        ilTreatment: "transparent",
        currency: "USD",
        revenue: 42_000,
        expenses: 7_000,
        profession: "software",
      },
      { id: "322554411", name: "Daniel Refael Elmaliah", residence: "il" },
      2026,
      (_cur, _dt) => 3.6,
    );

    // Year 1 with unsigned Operating Agreement -> P0 blocker under Form 150 Instruction Item 4!
    const blockedYear1 = serializeOnlineForm150({
      report: f150Report,
      stateRegistryFilingId: "2026-001915867",
      hasArticlesOfOrganizationPdf: true,
      hasSignedOperatingAgreementPdf: false,
    });

    expect(blockedYear1.isFirstYearReporting).toBe(true);
    expect(blockedYear1.usTaxStatusLabelHe).toBe("כן שקוף");
    expect(blockedYear1.wizardSteps).toHaveLength(5);
    expect(blockedYear1.instructionItem4Compliant).toBe(false);
    expect(blockedYear1.readyToTransmit).toBe(false);
    expect(blockedYear1.blockers.map((b) => b.code)).toEqual(["form150.year1_unsigned_or_missing_operating_agreement"]);

    // Year 1 once both Articles of Organization AND signed Operating Agreement PDFs are attached -> readyToTransmit!
    const readyYear1 = serializeOnlineForm150({
      report: f150Report,
      stateRegistryFilingId: "2026-001915867",
      hasArticlesOfOrganizationPdf: true,
      hasSignedOperatingAgreementPdf: true,
    });

    expect(readyYear1.readyToTransmit).toBe(true);
    expect(readyYear1.instructionItem4Compliant).toBe(true);
    expect(readyYear1.schemaFileName).toBe(ONLINE_FORM_150_SCHEMA_NAME);
    const parsed = JSON.parse(readyYear1.schemaJson);
    expect(parsed.emtzaeiShlitaVeShkifut.statusMasMedinatChutzHe).toBe("כן שקוף");
    expect(parsed.emtzaeiShlitaVeShkifut.bchiratChozar5_2004ShkifutYisrael).toBe(true);
    expect(parsed.hatzharotChanazChamiz.chanaz75B).toBe(false);
    expect(parsed.hatzharotChanazChamiz.chamiz75B1).toBe(false);
    expect(parsed.tzrufotShanaRishona).toEqual({
      shanaRishonaShelDivuach: true,
      teudatHitagdutArticlesPdf: true,
      heskemHafaalaChatumOperatingAgreementPdf: true,
    });
  });

  test("evaluateBtl672Schedule enforces 1x/quarter (4x/yr) throttle, ≥10% change, retroactive Jan 1 recalc, Dec 10/31 Box 030 alert & ps.btl.gov.il guide", () => {
    // Case A: Only 5% projected drift -> below 10% threshold, cannot submit Form 672
    const smallDrift = evaluateBtl672Schedule({
      taxYear: 2026,
      asOfDate: "2026-03-20",
      declaredAnnualBaseIls: 100_000,
      projectedAnnualProfitIls: 106_000,
      rates: T2026,
    });
    expect(smallDrift.meets10PctThreshold).toBe(false);
    expect(smallDrift.canSubmitForm672Now).toBe(false);
    expect(smallDrift.sourceUrl).toBe(BTL_672_TIKUN_URL);
    expect(smallDrift.quarterlySchedule.map((q) => q.alertDate)).toEqual(["2026-03-20", "2026-06-20", "2026-09-20", "2026-12-10"]);

    // Case B: Already submitted Form 672 once in Q2 ("2026-04-12") -> throttled for rest of Q2 until Q3 ("2026-07-01")!
    const throttledQ2 = evaluateBtl672Schedule({
      taxYear: 2026,
      asOfDate: "2026-06-20",
      declaredAnnualBaseIls: 60_000,
      projectedAnnualProfitIls: 180_000,
      rates: T2026,
      amendmentsSubmittedDates: ["2026-04-12"],
      pureNiCashPaidYtdIls: 1_500,
      healthCashPaidYtdIls: 1_000,
    });
    expect(throttledQ2.meets10PctThreshold).toBe(true);
    expect(throttledQ2.throttledThisQuarter).toBe(true);
    expect(throttledQ2.canSubmitForm672Now).toBe(false);
    expect(throttledQ2.nextEligibleSubmissionDate).toBe("2026-07-01");

    // Case C: Dec 10 Q4 pre-cutoff alert with unamended surge -> urgent Dec 31 cash cutoff & Box 030 52% deduction at risk!
    const dec10Urgent = evaluateBtl672Schedule({
      taxYear: 2026,
      asOfDate: "2026-12-12",
      declaredAnnualBaseIls: 48_000,
      projectedAnnualProfitIls: 200_000,
      rates: T2026,
      amendmentsSubmittedDates: ["2026-03-22", "2026-09-21"],
      pureNiCashPaidYtdIls: 2_200,
      healthCashPaidYtdIls: 1_550,
    });
    expect(dec10Urgent.canSubmitForm672Now).toBe(true);
    expect(dec10Urgent.preCutoffAlertFired).toBe(true);
    expect(dec10Urgent.activeAlertCheckpoint?.alertDate).toBe("2026-12-10");
    expect(dec10Urgent.dec31CashCutoffUrgent).toBe(true);
    expect(dec10Urgent.retroactiveRecalculation.retroactiveFromDate).toBe("2026-01-01");
    expect(dec10Urgent.retroactiveRecalculation.mustPayCashByDate).toBe("2026-12-31");
    expect(dec10Urgent.retroactiveRecalculation.box030DeductionAtRiskIls).toBeGreaterThan(3_000);
    expect(dec10Urgent.annualCertificateExtractionGuide.portalUrl).toBe("https://ps.btl.gov.il");
    expect(dec10Urgent.annualCertificateExtractionGuide.navigationPathHe).toContain("אישור שנתי למס הכנסה");
  });

  test("buildItaSelfServiceActions covers Type 44 exit, Directive 01/2025 Mar 5 check, Form 2216A safety & Oct 25 2026 PCN874 deferral to 2028", () => {
    // 1. Osek Patur on File Type 44 with US LLC on March 6, 2026
    const paturActions = buildItaSelfServiceActions({
      taxYear: 2026,
      asOfDate: "2026-03-06",
      incomeTaxFileType: 44,
      hasForeignLlc: true,
      vatStatus: "osek-patur",
      annualTurnoverExclVatIls: 95_000,
      currentMekadmotRatePct: 5,
      projectedFinalAnnualTaxIls: 0, // Fully covered by resident + IDF soldier credit points
      withholdingCertRenewedPastMarch31: false,
    });

    expect(paturActions.type44ExitGuide.actionRequired).toBe(true);
    expect(paturActions.type44ExitGuide.portalSystemHe).toBe("מערכת פניות הציבור המתקדמת");
    expect(paturActions.type44ExitGuide.retiredLegacySystemHe).toBe('מפ"ל');
    expect(paturActions.type44ExitGuide.targetAssessingOffice).toContain("26 רחובות");
    expect(paturActions.march5WithholdingRenewalCheck.alertActive).toBe(true);
    expect(paturActions.march5WithholdingRenewalCheck.fallbackForm).toBe("2542");
    expect(paturActions.form2216AMekadmotSafety.safeToReduce).toBe(true);
    expect(paturActions.form2216AMekadmotSafety.recommendedSafeRatePct).toBe(0);
    expect(paturActions.vatAndPcn874Playbook.paturDeclarationDueDate).toBe("2027-01-31");

    // 2. Osek Murshe in 2027 with ₪680,000 turnover and 94% small inputs (≤₪5,000) -> EXEMPT from mandatory PCN874 until Jan 1, 2028!
    const murshe2027Deferred = buildItaSelfServiceActions({
      taxYear: 2027,
      asOfDate: "2027-05-10",
      incomeTaxFileType: 52,
      vatStatus: "osek-murshe",
      annualTurnoverExclVatIls: 680_000,
      pctInputsUpTo5000Ils: 94,
      currentMekadmotRatePct: 8,
      projectedFinalAnnualTaxIls: 40_000,
    });
    expect(murshe2027Deferred.vatAndPcn874Playbook.filingCadence).toBe("bimonthly_19th");
    expect(murshe2027Deferred.vatAndPcn874Playbook.pcn874Deferral.qualifiesForOct2026Deferral).toBe(true);
    expect(murshe2027Deferred.vatAndPcn874Playbook.pcn874Deferral.pcn874MandatoryNow).toBe(false);
    expect(murshe2027Deferred.vatAndPcn874Playbook.pcn874Deferral.postponedUntil).toBe("2028-01-01");

    // 3. Same Osek Murshe in 2028 (or with <90% small inputs) -> PCN874 mandatory!
    const murshe2028Mandatory = buildItaSelfServiceActions({
      taxYear: 2028,
      asOfDate: "2028-02-01",
      incomeTaxFileType: 52,
      vatStatus: "osek-murshe",
      annualTurnoverExclVatIls: 680_000,
      pctInputsUpTo5000Ils: 95,
    });
    expect(murshe2028Mandatory.vatAndPcn874Playbook.pcn874Deferral.pcn874MandatoryNow).toBe(true);
  });

  test("buildIncomeVerificationDossier builds bilingual AML/landlord dossier & BoI Directive 451 1-page mortgage worksheet", () => {
    const res = buildIncomeVerificationDossier({
      taxpayerNameEn: "Daniel Refael Elmaliah",
      taxpayerNameHe: "דניאל רפאל אלמליח",
      israeliId: "322554411",
      vatFileNumber: "322554411",
      vatStatus: "osek-patur",
      usLlc: {
        legalName: "Dolmen Gate Media LLC",
        wyomingFilingId: "2026-001915867",
        ein: "98-7654321",
        formedDate: "2026-03-11",
        hasArticlesOfOrganization: true,
        hasSignedOperatingAgreement: true,
        irs5472FaxSha256: "a1b2c3d4e5f6",
        itaForm150Confirmation: "ITA-150-2026-OK",
      },
      priorAssessmentSection00: {
        taxYear: 2025,
        taxableIncomeIls: 21_428,
        finalTaxIls: 0,
      },
      hasBtlStatusAndAnnualCert: true,
      hasVatAnnualReceiptOrReturns: true,
      interimPeriod: {
        fromDate: "2026-01-01",
        toDate: "2026-09-30",
        monthsCovered: 9,
        domesticGrossTurnoverExclVatIls: 45_000,
        foreignTransparentGrossRevenueIls: 135_000,
        deductibleOperatingExpensesIls: 27_000,
        estimatedBtlAndHealthIls: 11_700,
        estimatedIncomeTaxAfterCreditsIls: 6_300,
      },
    });

    expect(res.dossierReadyForBankAmlAndLandlords).toBe(true);
    expect(res.proofs).toHaveLength(6);
    expect(res.proofs.every((p) => p.ready)).toBe(true);
    expect(res.amlSourceOfFundsNarrativeEn).toContain("Mercury");
    expect(res.amlSourceOfFundsNarrativeHe).toContain("טופס 150");

    // Mortgage worksheet math: 45k + 135k = 180k gross - 27k exp = 153k pre-tax (17k/mo) - 11.7k BTL - 6.3k tax = 135k net disposable (15k/mo)
    expect(res.mortgageWorksheet.totalGrossRevenueIls).toBe(180_000);
    expect(res.mortgageWorksheet.preTaxOperatingNetProfitIls).toBe(153_000);
    expect(res.mortgageWorksheet.netDisposablePeriodIncomeIls).toBe(135_000);
    expect(res.mortgageWorksheet.monthlyAverageNetDisposableIncomeIls).toBe(15_000);
    expect(res.mortgageWorksheet.spotSignOffFeeEstimateIls).toEqual([300, 500]);
    expect(res.mortgageWorksheet.spotSignOffMinutesEstimate).toBe(15);
  });
});
