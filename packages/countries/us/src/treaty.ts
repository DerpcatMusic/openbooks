// U.S.–Israel Income Tax Treaty (1975 Convention as amended by 1980 & 1993 Protocols),
// Nonresident Alien Revenue Stream Classifier (ETBUS/ECI vs FDAP vs Reg. §1.861-18 / §1.861-19),
// Form 1099-K Mismatch Reconciliation Memo, Form 1040-NR + ITIN (W-7) Trigger Evaluator,
// Form W-8BEN Validator & 30-Day Change-in-Circumstances Generator, and Form 1042-S Reconciliation Ledger.

const r2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Canonical article map of the U.S.–Israel Income Tax Convention (effective Jan 1, 1995).
 * CRITICAL STATUTORY NOTE: Unlike the OECD Model (where Art. 7 = Business Profits), in the U.S.–Israel Treaty:
 *   - Article 5  = Permanent Establishment (PE)
 *   - Article 7  = Income from Real Property
 *   - Article 8  = Business Profits
 *   - Article 14 = Royalties (10% copyright/film; 15% industrial/patent)
 *   - Article 26 = Relief from Double Taxation (Foreign Tax Credit)
 */
export const US_ISRAEL_TREATY_ARTICLES = {
  fiscalResidence: { article: "Article 3", topic: "Fiscal Residence" },
  sourceOfIncome: { article: "Article 4", topic: "Source of Income" },
  permanentEstablishment: { article: "Article 5", topic: "Permanent Establishment" },
  realProperty: { article: "Article 7", topic: "Income from Real Property" },
  businessProfits: { article: "Article 8", topic: "Business Profits" },
  dividends: { article: "Article 12", topic: "Dividends", generalRate: 0.25, subsidiaryRate: 0.125 },
  interest: { article: "Article 13", topic: "Interest", generalRate: 0.175, bankRate: 0.1 },
  royalties: {
    article: "Article 14",
    topic: "Royalties",
    copyrightParagraph: "Article 14(2)(a)",
    copyrightRate: 0.1,
    industrialParagraph: "Article 14(2)(b)",
    industrialRate: 0.15,
    statutoryDefaultRate: 0.3,
  },
  personalServices: { article: "Article 17", topic: "Independent Personal Services" },
  doubleTaxationRelief: { article: "Article 26", topic: "Relief from Double Taxation (Foreign Tax Credit)" },
} as const;

export type ForeignRevenueStreamKind =
  | "music-copyright-royalty"
  | "industrial-patent-royalty"
  | "digital-software-mor"
  | "digital-software-direct"
  | "cloud-service-outside-us"
  | "personal-services-outside-us"
  | "personal-services-in-us";

export interface ForeignStreamInput {
  kind: ForeignRevenueStreamKind;
  grossUsd: number;
  /** Share (0..1) of royalty plays/streams/usage occurring inside the United States (IRC §861(a)(4)); defaults to 1.0. */
  usSourceShare?: number;
  /** Whether a valid personal Form W-8BEN claiming U.S.–Israel Treaty benefits is on file with the withholding agent (default true). */
  hasValidW8Ben?: boolean;
  /** Physical office, fixed place of business, or W-2 employees inside the United States (Treaty Art. 5 PE). */
  hasUsOfficeOrEmployees?: boolean;
  /** Dependent agent in the United States habitually exercising authority to conclude contracts (Treaty Art. 5(5)). */
  hasUsDependentAgent?: boolean;
  /** Days the foreign owner physically performed services inside the United States during the tax year. */
  servicesPerformedInUsDays?: number;
  /** Merchant of Record name (e.g. "Polar", "Paddle") when software/plugins are sold through an MoR. */
  merchantOfRecord?: string;
  /** Whether payments are processed via a U.S. payment processor (e.g. U.S. Stripe under the LLC's EIN). */
  processorIsUsEntity?: boolean;
  /** Share (0..1) of customers located outside the United States (e.g. 1.0 for Israeli B2C SaaS like AnatoMe). */
  nonUsBuyerShare?: number;
  /** Whether a U.S. processor (e.g. Stripe) issued or may issue Form 1099-K under the disregarded LLC's EIN. */
  llcEinOn1099K?: boolean;
  /** Optional entity & owner labels for generated Form 1099-K reconciliation memo. */
  llcLegalName?: string;
  llcEin?: string;
  ownerName?: string;
  taxYear?: number;
}

export interface StreamClassification {
  kind: ForeignRevenueStreamKind;
  character: "FDAP" | "BusinessProfits_CopyrightedArticle" | "CloudOrForeignService" | "ECI";
  source: "US" | "Foreign" | "Mixed";
  etbus: boolean;
  hasUsPe: boolean;
  usTaxableBaseUsd: number;
  foreignSourceExcludedUsd: number;
  statutoryRate: number;
  effectiveWithholdingRate: number;
  expectedUsTaxUsd: number;
  stateSalesTaxExposure: "exempt_mor" | "none_foreign_buyers" | "evaluate_wayfair_nexus" | "none_royalty";
  treatyArticles: string[];
  citations: string[];
  summary: string;
  reconciliation1099KMemo?: string;
}

export interface Memo1099KInput {
  taxYear: number;
  llcLegalName: string;
  llcEin: string;
  ownerName: string;
  ownerCountry?: string;
  processorName?: string;
  gross1099KUsd: number;
  streamDescription?: string;
  regulatoryBasis?: "cloud-service-1.861-19" | "copyrighted-article-1.861-18";
}

/**
 * Generates an audit-ready Form 1099-K Mismatch Reconciliation Memo for a foreign-owned U.S. disregarded LLC
 * when a U.S. Payment Settlement Entity (e.g., U.S. Stripe) issues Form 1099-K under the LLC's EIN for
 * non-ECI foreign-source cloud/SaaS services (26 CFR §1.861-19 / IRC §862(a)(3)) or non-PE software sales (26 CFR §1.861-18).
 */
export function generate1099KReconciliationMemo(i: Memo1099KInput): string {
  const processor = i.processorName?.trim() || "Stripe, Inc. (U.S. Payment Settlement Entity)";
  const ownerCountry = i.ownerCountry?.trim() || "Israel";
  const basis =
    i.regulatoryBasis === "copyrighted-article-1.861-18"
      ? "26 CFR §1.861-18 (T.D. 10022) transfer of copyrighted articles and U.S.–Israel Income Tax Treaty Articles 5 & 8 (no U.S. Permanent Establishment)"
      : "26 CFR §1.861-19 (T.D. 10022) cloud/service transactions sourced strictly to place of performance outside the United States under IRC §862(a)(3), with no U.S. trade or business (IRC §864(b)) and no U.S. Permanent Establishment under U.S.–Israel Income Tax Treaty Articles 5 & 8";

  return [
    `FORM 1099-K STATUTORY RECONCILIATION MEMORANDUM (TAX YEAR ${i.taxYear})`,
    `Entity: ${i.llcLegalName} (Disregarded Single-Member LLC) | EIN: ${i.llcEin}`,
    `Beneficial Owner: ${i.ownerName} (Nonresident Alien, Tax Resident of ${ownerCountry})`,
    `Payment Settlement Entity (PSE): ${processor}`,
    `Gross Form 1099-K Volume Reconciled: $${i.gross1099KUsd.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
    ``,
    `1. Disregarded Entity Status: Under 26 CFR §301.7701-2(c)(2)(i), ${i.llcLegalName} is disregarded as an entity separate from its sole foreign owner (${i.ownerName}) for U.S. federal income tax purposes (treated as a corporation solely for IRC §6038A Form 5472 information reporting under 26 CFR §1.6038A-1(c)(1)).`,
    `2. Non-Taxable Foreign-Source / Non-ECI Character: Gross receipts processed via ${processor}${i.streamDescription ? ` (${i.streamDescription})` : ""} are governed by ${basis}. All development, hosting management, executive control, and service performance occur in ${ownerCountry} with zero U.S. employees, offices, or dependent agents.`,
    `3. Why Form 1099-K Does Not Create U.S. Tax Liability: Form 1099-K is an information return issued automatically under IRC §6050W based on use of a U.S. payment processor/EIN. It does not determine source of income or Effectively Connected Income (ECI) status under IRC §871(b). Accordingly, U.S. federal income tax due is $0.00.`,
    `4. Compliance Action & File Retention: Do NOT file a dummy Schedule C (Form 1040). Timely file Form 5472 + pro-forma Form 1120 stamped "Foreign-owned U.S. DE", maintain beneficial owner's Form W-8BEN on file, report 100% of worldwide income on the owner's ${ownerCountry} income tax return, and retain this reconciliation memo in the permanent audit file to resolve any IRS CP2000 / BMF inquiry.`,
  ].join("\n");
}

/**
 * Deterministic Nonresident Alien Revenue Stream Classifier for an Israeli-resident sole owner of a U.S. disregarded LLC.
 */
export function classifyForeignOwnerStream(input: ForeignStreamInput): StreamClassification {
  const gross = Math.max(0, r2(input.grossUsd));
  const hasUsPe = !!(input.hasUsOfficeOrEmployees || input.hasUsDependentAgent);
  const w8Valid = input.hasValidW8Ben !== false;

  if (input.kind === "music-copyright-royalty" || input.kind === "industrial-patent-royalty") {
    const share = Math.min(1, Math.max(0, input.usSourceShare ?? 1));
    const usBase = r2(gross * share);
    const foreignBase = r2(gross - usBase);
    const treatyRate =
      input.kind === "music-copyright-royalty" ? US_ISRAEL_TREATY_ARTICLES.royalties.copyrightRate : US_ISRAEL_TREATY_ARTICLES.royalties.industrialRate;
    const paragraph =
      input.kind === "music-copyright-royalty"
        ? US_ISRAEL_TREATY_ARTICLES.royalties.copyrightParagraph
        : US_ISRAEL_TREATY_ARTICLES.royalties.industrialParagraph;
    const effectiveRate = usBase === 0 ? 0 : w8Valid ? treatyRate : US_ISRAEL_TREATY_ARTICLES.royalties.statutoryDefaultRate;
    const expectedTax = r2(usBase * effectiveRate);
    const source = share === 1 ? "US" : share === 0 ? "Foreign" : "Mixed";

    return {
      kind: input.kind,
      character: "FDAP",
      source,
      etbus: hasUsPe,
      hasUsPe,
      usTaxableBaseUsd: usBase,
      foreignSourceExcludedUsd: foreignBase,
      statutoryRate: 0.3,
      effectiveWithholdingRate: effectiveRate,
      expectedUsTaxUsd: expectedTax,
      stateSalesTaxExposure: "none_royalty",
      treatyArticles: [paragraph, US_ISRAEL_TREATY_ARTICLES.doubleTaxationRelief.article],
      citations: [
        "IRC §871(a)(1)(A)",
        "IRC §861(a)(4)",
        "IRC §862(a)(4)",
        "IRC §1441",
        `U.S.–Israel Income Tax Treaty ${paragraph}`,
        "U.S.–Israel Income Tax Treaty Article 26",
      ],
      summary: w8Valid
        ? `FDAP royalty income: U.S.-source plays/streams ($${usBase.toFixed(2)}) subject to ${Math.round(treatyRate * 100)}% gross withholding under U.S.–Israel Treaty ${paragraph} (creditable in Israel on Form 1324 under Article 26); non-U.S. plays ($${foreignBase.toFixed(2)}) are 0% foreign-source under IRC §862(a)(4). Not ETBUS.`
        : `FDAP royalty income WITHOUT valid Form W-8BEN: U.S.-source portion ($${usBase.toFixed(2)}) suffers 30% statutory withholding ($${expectedTax.toFixed(2)}) under IRC §1441. Submit personal W-8BEN immediately; Israel refuses to credit excess above ${Math.round(treatyRate * 100)}%.`,
    };
  }

  if (input.kind === "digital-software-mor" || input.kind === "digital-software-direct") {
    const isMor = input.kind === "digital-software-mor" || !!input.merchantOfRecord;
    if (hasUsPe) {
      return {
        kind: input.kind,
        character: "ECI",
        source: "US",
        etbus: true,
        hasUsPe: true,
        usTaxableBaseUsd: gross,
        foreignSourceExcludedUsd: 0,
        statutoryRate: 0,
        effectiveWithholdingRate: 0,
        expectedUsTaxUsd: 0,
        stateSalesTaxExposure: isMor ? "exempt_mor" : "evaluate_wayfair_nexus",
        treatyArticles: [US_ISRAEL_TREATY_ARTICLES.permanentEstablishment.article, US_ISRAEL_TREATY_ARTICLES.businessProfits.article],
        citations: ["26 CFR §1.861-18 (T.D. 10022)", "IRC §864(c)", "IRC §871(b)", "U.S.–Israel Income Tax Treaty Articles 5 & 8"],
        summary: `U.S. Permanent Establishment detected: copyrighted software article profits attributable to U.S. PE are taxable on a net ECI basis (Form 1040-NR required) under Treaty Articles 5 & 8.`,
      };
    }

    const memo =
      input.llcEinOn1099K || input.processorIsUsEntity
        ? generate1099KReconciliationMemo({
            taxYear: input.taxYear ?? new Date().getFullYear(),
            llcLegalName: input.llcLegalName || "Foreign-Owned U.S. SMLLC",
            llcEin: input.llcEin || "XX-XXXXXXX",
            ownerName: input.ownerName || "Israeli Beneficial Owner",
            gross1099KUsd: gross,
            streamDescription: `Downloadable software/audio plugins${input.merchantOfRecord ? ` via ${input.merchantOfRecord}` : ""}`,
            regulatoryBasis: "copyrighted-article-1.861-18",
          })
        : undefined;

    return {
      kind: input.kind,
      character: "BusinessProfits_CopyrightedArticle",
      source: "Foreign",
      etbus: false,
      hasUsPe: false,
      usTaxableBaseUsd: 0,
      foreignSourceExcludedUsd: gross,
      statutoryRate: 0,
      effectiveWithholdingRate: 0,
      expectedUsTaxUsd: 0,
      stateSalesTaxExposure: isMor ? "exempt_mor" : "evaluate_wayfair_nexus",
      treatyArticles: [US_ISRAEL_TREATY_ARTICLES.permanentEstablishment.article, US_ISRAEL_TREATY_ARTICLES.businessProfits.article],
      citations: [
        "26 CFR §1.861-18(c)(1)(ii) & (f)(2) (T.D. 10022)",
        "IRC §863(b) / §865",
        "U.S.–Israel Income Tax Treaty Article 5 (Permanent Establishment)",
        "U.S.–Israel Income Tax Treaty Article 8 (Business Profits)",
      ],
      summary: `Sale of downloadable copyrighted software/plugins${input.merchantOfRecord ? ` via Merchant of Record (${input.merchantOfRecord})` : ""} under 26 CFR §1.861-18 (T.D. 10022): classified as business profits, NOT copyright royalties. With no U.S. PE under U.S.–Israel Treaty Article 5, profits are exempt from U.S. federal tax (0%) under Treaty Article 8.${isMor ? " MoR handles all state sales tax / VAT." : ""}`,
      ...(memo ? { reconciliation1099KMemo: memo } : {}),
    };
  }

  if (input.kind === "personal-services-in-us" || (input.servicesPerformedInUsDays ?? 0) > 0) {
    return {
      kind: input.kind,
      character: "ECI",
      source: "US",
      etbus: true,
      hasUsPe,
      usTaxableBaseUsd: gross,
      foreignSourceExcludedUsd: 0,
      statutoryRate: 0.3,
      effectiveWithholdingRate: 0,
      expectedUsTaxUsd: 0,
      stateSalesTaxExposure: "none_foreign_buyers",
      treatyArticles: [US_ISRAEL_TREATY_ARTICLES.personalServices.article],
      citations: ["IRC §861(a)(3)", "IRC §864(b)", "IRC §871(b)", "U.S.–Israel Income Tax Treaty Article 17"],
      summary: `Personal services physically performed inside the United States (${input.servicesPerformedInUsDays || 1}+ days) constitute U.S.-source ECI under IRC §861(a)(3) & §864(b) unless exempted under Treaty Article 17 (<183 days, non-U.S.-borne); Form 1040-NR evaluation required.`,
    };
  }

  // cloud-service-outside-us | personal-services-outside-us (e.g., AnatoMe SaaS operated from Israel via U.S. Stripe)
  const allForeignBuyers = (input.nonUsBuyerShare ?? 1) >= 1;
  const memo =
    input.llcEinOn1099K || input.processorIsUsEntity || input.kind === "cloud-service-outside-us"
      ? generate1099KReconciliationMemo({
          taxYear: input.taxYear ?? new Date().getFullYear(),
          llcLegalName: input.llcLegalName || "Foreign-Owned U.S. SMLLC",
          llcEin: input.llcEin || "XX-XXXXXXX",
          ownerName: input.ownerName || "Israeli Beneficial Owner",
          gross1099KUsd: gross,
          streamDescription:
            input.kind === "cloud-service-outside-us"
              ? "Cloud / online SaaS platform operated outside the U.S. (26 CFR §1.861-19)"
              : "Personal/professional services performed 100% outside the U.S. (IRC §862(a)(3))",
          regulatoryBasis: "cloud-service-1.861-19",
        })
      : undefined;

  return {
    kind: input.kind,
    character: "CloudOrForeignService",
    source: "Foreign",
    etbus: false,
    hasUsPe: false,
    usTaxableBaseUsd: 0,
    foreignSourceExcludedUsd: gross,
    statutoryRate: 0,
    effectiveWithholdingRate: 0,
    expectedUsTaxUsd: 0,
    stateSalesTaxExposure: allForeignBuyers ? "none_foreign_buyers" : "evaluate_wayfair_nexus",
    treatyArticles: [US_ISRAEL_TREATY_ARTICLES.permanentEstablishment.article, US_ISRAEL_TREATY_ARTICLES.businessProfits.article],
    citations: [
      "26 CFR §1.861-19 (T.D. 10022)",
      "IRC §862(a)(3)",
      "IRC §864(b)",
      "U.S.–Israel Income Tax Treaty Article 5 (Permanent Establishment)",
      "U.S.–Israel Income Tax Treaty Article 8 (Business Profits)",
    ],
    summary: `Cloud/online service transaction under 26 CFR §1.861-19 & IRC §862(a)(3) performed 100% outside the United States (Israel): foreign-source income, not ETBUS, no U.S. PE under Treaty Articles 5 & 8 -> 0% U.S. federal income tax${allForeignBuyers ? " and $0 U.S. state sales tax nexus on non-U.S. buyers" : ""}.`,
    ...(memo ? { reconciliation1099KMemo: memo } : {}),
  };
}

// ---------- Form 1040-NR + Form W-7 (ITIN) Trigger Evaluator ----------

export interface Eval1040NrInput {
  /** Engaged in a trade or business in the United States (ETBUS) at any time during the tax year. */
  etbus: boolean;
  /** Taking a treaty-based return position overriding the Internal Revenue Code on ECI (IRC §6114 / Form 8833). */
  treatyOverride8833?: boolean;
  /** Gross U.S.-source FDAP income (e.g., U.S.-play music royalties on Form 1042-S Box 2). */
  usSourceFdapGrossUsd: number;
  /** Total U.S. federal tax actually withheld at source (Form 1042-S Box 7a / Box 10). */
  usTaxWithheldUsd: number;
  /** Applicable treaty or statutory rate on U.S.-source FDAP (defaults to 10% under U.S.–Israel Treaty Art. 14(2)(a)). */
  applicableFdapRate?: number;
  /** Whether to file Form 1040-NR to recover excess 30% withholding (default true, because Israel denies FTC above 10%). */
  claimOverwithholdingRefund?: boolean;
  /** Whether the foreign owner already holds an active ITIN or SSN. */
  hasExistingItinOrSsn?: boolean;
}

export interface Eval1040NrResult {
  required: boolean;
  mandatoryByStatute: boolean;
  needsW7Itin: boolean;
  reasonCode: "etbus" | "fdap_underwithheld" | "refund_overwithholding" | "satisfied_at_source";
  expectedFdapTaxUsd: number;
  underWithheldUsd: number;
  overWithheldUsd: number;
  legalReason: string;
  citations: string[];
}

/**
 * Evaluates whether a nonresident alien owner must (or should, for an over-withholding refund) file
 * Form 1040-NR and apply for an ITIN on Form W-7 under 26 CFR §1.6012-1(b).
 */
export function evaluate1040NrTrigger(input: Eval1040NrInput): Eval1040NrResult {
  const rate = input.applicableFdapRate ?? 0.1;
  const gross = Math.max(0, r2(input.usSourceFdapGrossUsd));
  const withheld = Math.max(0, r2(input.usTaxWithheldUsd));
  const expected = r2(gross * rate);
  const under = Math.max(0, r2(expected - withheld));
  const over = Math.max(0, r2(withheld - expected));
  const claimRefund = input.claimOverwithholdingRefund ?? true;

  if (input.etbus || input.treatyOverride8833) {
    return {
      required: true,
      mandatoryByStatute: true,
      needsW7Itin: !input.hasExistingItinOrSsn,
      reasonCode: "etbus",
      expectedFdapTaxUsd: expected,
      underWithheldUsd: under,
      overWithheldUsd: over,
      legalReason:
        "Form 1040-NR (+ Form W-7 ITIN if none) is statutorily required under 26 CFR §1.6012-1(b)(1)(i) because the taxpayer was engaged in a U.S. trade or business (ETBUS) or claims an IRC §6114 Form 8833 treaty override.",
      citations: ["IRC §871(b)", "26 CFR §1.6012-1(b)(1)(i)", "IRC §6109"],
    };
  }

  if (under > 0.01) {
    return {
      required: true,
      mandatoryByStatute: true,
      needsW7Itin: !input.hasExistingItinOrSsn,
      reasonCode: "fdap_underwithheld",
      expectedFdapTaxUsd: expected,
      underWithheldUsd: under,
      overWithheldUsd: 0,
      legalReason: `Form 1040-NR (+ Form W-7 ITIN if none) is statutorily required under 26 CFR §1.6012-1(b)(2)(i) because U.S.-source FDAP tax liability ($${expected.toFixed(2)} at ${Math.round(rate * 100)}%) was under-withheld at source ($${withheld.toFixed(2)} withheld; $${under.toFixed(2)} balance due).`,
      citations: ["IRC §871(a)", "26 CFR §1.6012-1(b)(2)(i)"],
    };
  }

  if (over > 0.01 && claimRefund) {
    return {
      required: true,
      mandatoryByStatute: false,
      needsW7Itin: !input.hasExistingItinOrSsn,
      reasonCode: "refund_overwithholding",
      expectedFdapTaxUsd: expected,
      underWithheldUsd: 0,
      overWithheldUsd: over,
      legalReason: `Form 1040-NR (+ Form W-7 ITIN attaching Form 1042-S) is required to reclaim $${over.toFixed(2)} of excess U.S. withholding ($${withheld.toFixed(2)} withheld vs $${expected.toFixed(2)} treaty liability at ${Math.round(rate * 100)}%). Under Israeli ITO §200 & U.S.–Israel Treaty Article 26, Israel refuses to credit excess withholding above ${Math.round(rate * 100)}%.`,
      citations: ["26 CFR §301.6402-3(e)", "IRC §6511", "U.S.–Israel Income Tax Treaty Article 26"],
    };
  }

  return {
    required: false,
    mandatoryByStatute: false,
    needsW7Itin: false,
    reasonCode: "satisfied_at_source",
    expectedFdapTaxUsd: expected,
    underWithheldUsd: 0,
    overWithheldUsd: over,
    legalReason: `Form 1040-NR and ITIN (Form W-7) are NOT required under 26 CFR §1.6012-1(b)(2)(i): taxpayer has no U.S. trade or business (non-ETBUS) and U.S.-source FDAP tax ($${expected.toFixed(2)} at ${Math.round(rate * 100)}%) was fully satisfied by withholding at source.`,
    citations: ["26 CFR §1.6012-1(b)(2)(i)", "U.S.–Israel Income Tax Treaty Article 14(2)(a)"],
  };
}

// ---------- Form W-8BEN Validator & Corrected Template Generator ----------

/** Validates a 9-digit Israeli Teudat Zehut (check digit via standard mod-10 Luhn-style weighting). */
export function isValidIsraeliId(raw: string | undefined | null): boolean {
  const digits = String(raw ?? "").replace(/\D/g, "");
  if (
    digits.length < 5 ||
    digits.length > 9 ||
    digits !==
      String(raw ?? "")
        .trim()
        .replace(/^0+/, (m) => m)
  ) {
    if (!/^\d{5,9}$/.test(String(raw ?? "").trim())) return false;
  }
  const padded = digits.padStart(9, "0");
  if (/^0+$/.test(padded)) return false;
  let sum = 0;
  for (let i = 0; i < 9; i++) {
    let step = Number(padded[i]) * ((i % 2) + 1);
    if (step > 9) step -= 9;
    sum += step;
  }
  return sum % 10 === 0;
}

export interface W8BenInput {
  /** Form furnished or requested by payer ("W-8BEN" expected for an NRA individual or foreign-owned disregarded SMLLC). */
  submittedForm?: "W-8BEN" | "W-9" | "W-8BEN-E";
  /** True when the account/payout is held in the name of a U.S. single-member disregarded LLC. */
  viaDisregardedLlc?: boolean;
  llcLegalName?: string;
  llcEin?: string;
  /** Foreign individual beneficial owner details. */
  ownerFullName: string;
  ownerResidenceAddress?: string;
  ownerCountry?: string;
  /** 9-digit Israeli Teudat Zehut (FTIN). */
  ownerForeignTin?: string;
  /** Whether the individual owner personally holds a U.S.-issued SSN or ITIN (default false). */
  ownerHasUsSsnOrItin?: boolean;
  ownerUsSsnOrItin?: string;
  /** Actual values currently entered on the W-8BEN on file (for auditing). */
  line1BeneficialOwnerName?: string;
  line2Citizenship?: string;
  line3PermanentAddress?: string;
  line5UsTin?: string;
  line6aForeignTin?: string;
  line6bFtinNotRequired?: boolean;
  line7ReferenceNumber?: string;
  line9TreatyCountry?: string;
  line10ArticleAndParagraph?: string;
  line10RatePct?: number;
  line10IncomeType?: string;
  royaltyKind?: "copyright" | "industrial" | "services";
  accountOrPlatformRef?: string;
}

export interface W8BenIssue {
  severity: "P0" | "P1" | "P2";
  code:
    | "w9_false_certification"
    | "w8bene_wrong_entity_form"
    | "llc_named_on_line1"
    | "foreign_id_on_line5"
    | "missing_line6a_ftin"
    | "missing_treaty_claim_part_ii"
    | "wrong_treaty_rate"
    | "missing_line7_llc_reference";
  line: string;
  message: string;
  remediation: string;
}

export interface CorrectedW8BenTemplate {
  form: "Form W-8BEN (Rev. October 2021)";
  line1BeneficialOwnerName: string;
  line2CountryOfCitizenship: string;
  line3PermanentResidenceAddress: string;
  line5UsSsnOrItin: string;
  line6aForeignTin: string;
  line6bCheckFtinNotLegallyRequired: false;
  line7ReferenceNumbers: string;
  partIILine9TreatyCountry: string;
  partIILine10ArticleAndParagraph: string;
  partIILine10RatePct: number;
  partIILine10IncomeType: string;
  partIILine10AdditionalConditions: string;
}

export interface W8BenValidationResult {
  valid: boolean;
  hasP0Error: boolean;
  requires30DayChangeNotice: boolean;
  issues: W8BenIssue[];
  correctedTemplate: CorrectedW8BenTemplate;
  changeInCircumstancesNotice: string;
}

const ENTITY_SUFFIX_RE = /\b(llc|l\.l\.c\.|inc\.?|corp\.?|corporation|ltd\.?|limited)\b/i;

/**
 * Audits Form W-8BEN / W-9 compliance for a foreign individual or foreign-owned U.S. disregarded SMLLC,
 * specifically catching:
 *  - P0 false U.S.-person certification (signing Form W-9 for a foreign-owned SMLLC)
 *  - P0 naming the disregarded LLC on Line 1 instead of the foreign individual beneficial owner
 *  - P0 entering a 9-digit Israeli ID (FTIN) on Line 5 (U.S. SSN/ITIN) instead of Line 6a (FTIN)
 * and generating a corrected W-8BEN template + 30-day Change-in-Circumstances notice (26 CFR §1.1441-1(e)(4)(ii)(D)).
 */
export function validateW8Ben(input: W8BenInput): W8BenValidationResult {
  const issues: W8BenIssue[] = [];
  const country = input.ownerCountry?.trim() || "Israel";
  const viaLlc = input.viaDisregardedLlc ?? !!input.llcLegalName;
  const ftinDigits = (input.ownerForeignTin ?? "").replace(/\D/g, "");
  const cleanFtin = ftinDigits ? ftinDigits.padStart(country.toLowerCase() === "israel" ? 9 : ftinDigits.length, "0") : (input.ownerForeignTin ?? "").trim();
  const royaltyKind = input.royaltyKind ?? "copyright";
  const expectedRate = royaltyKind === "industrial" ? 15 : royaltyKind === "services" ? 0 : 10;
  const expectedArticle =
    royaltyKind === "industrial"
      ? "Article 14, Paragraph 2(b)"
      : royaltyKind === "services"
        ? "Article 8 (IRC §862(a)(3) foreign-source)"
        : "Article 14, Paragraph 2(a)";

  if (input.submittedForm === "W-9") {
    issues.push({
      severity: "P0",
      code: "w9_false_certification",
      line: "Form Selection (W-9 vs W-8BEN)",
      message:
        "P0 False U.S.-Person Certification: A disregarded U.S. single-member LLC owned by a nonresident alien MUST NEVER sign Form W-9 (26 CFR §1.1441-1(b)(2)(vii) & W-9 Instructions). Signing W-9 certifies U.S. person status under penalties of perjury.",
      remediation:
        "Immediately withdraw Form W-9 and furnish Form W-8BEN in the foreign individual owner's personal name on Line 1, referencing the LLC on Line 7.",
    });
  } else if (input.submittedForm === "W-8BEN-E") {
    issues.push({
      severity: "P0",
      code: "w8bene_wrong_entity_form",
      line: "Form Selection (W-8BEN-E vs W-8BEN)",
      message:
        "Wrong W-8 Form: Form W-8BEN-E applies only to foreign entities. A disregarded LLC owned by a foreign individual uses individual Form W-8BEN signed by the individual beneficial owner.",
      remediation: "Replace Form W-8BEN-E with individual Form W-8BEN naming the individual owner on Line 1.",
    });
  }

  const line1 = (input.line1BeneficialOwnerName ?? input.ownerFullName).trim();
  if (!line1 || ENTITY_SUFFIX_RE.test(line1) || (input.llcLegalName && line1.toLowerCase() === input.llcLegalName.trim().toLowerCase())) {
    issues.push({
      severity: "P0",
      code: "llc_named_on_line1",
      line: "Part I, Line 1",
      message: `Disregarded entity ("${line1 || input.llcLegalName}") entered on Line 1 instead of the foreign individual beneficial owner (${input.ownerFullName}). Per IRS Form W-8BEN Instructions ("Disregarded entities"), a disregarded LLC is NEVER the beneficial owner on Line 1.`,
      remediation: `Enter "${input.ownerFullName}" on Line 1 and list "${input.llcLegalName || "the LLC"}" on Line 7 (Reference numbers).`,
    });
  }

  const line5 = (input.line5UsTin ?? "").trim();
  const line5Digits = line5.replace(/\D/g, "");
  const line6a = (input.line6aForeignTin ?? "").trim();

  if (line5) {
    const matchesOwnerFtin = !!ftinDigits && line5Digits === ftinDigits.padStart(line5Digits.length, "0");
    const looksLikeIsraeliIdOnLine5 =
      !input.ownerHasUsSsnOrItin ||
      matchesOwnerFtin ||
      (country.toLowerCase() === "israel" && isValidIsraeliId(line5Digits) && !/^9\d{2}[5-9]\d{5}$/.test(line5Digits));
    if (looksLikeIsraeliIdOnLine5) {
      issues.push({
        severity: "P0",
        code: "foreign_id_on_line5",
        line: "Part I, Line 5 vs Line 6a",
        message: `Foreign TIN ("${line5}", 9-digit Israeli Teudat Zehut) was entered on Line 5 (U.S. SSN or ITIN) instead of Line 6a (Foreign tax identifying number). Line 5 is strictly reserved for IRS-issued SSNs or ITINs.`,
        remediation:
          "Issue a 30-day 'Change in Circumstances / Corrected Certificate' replacement Form W-8BEN under 26 CFR §1.1441-1(e)(4)(ii)(D) with Line 5 left BLANK and the 9-digit Israeli ID entered on Line 6a.",
      });
    }
  }

  const hasAuditedFields =
    input.line5UsTin !== undefined ||
    input.line6aForeignTin !== undefined ||
    input.line9TreatyCountry !== undefined ||
    input.line10RatePct !== undefined ||
    input.line1BeneficialOwnerName !== undefined;

  if (hasAuditedFields && !line6a) {
    issues.push({
      severity: "P1",
      code: "missing_line6a_ftin",
      line: "Part I, Line 6a",
      message:
        "Line 6a (Foreign tax identifying number) is blank. An FTIN (9-digit Israeli ID) is required on Line 6a to claim reduced treaty withholding under 26 CFR §1.1441-6(b)(1).",
      remediation: `Enter "${cleanFtin || "[9-digit Israeli ID]"}" on Line 6a and leave Line 6b unchecked.`,
    });
  }

  if (hasAuditedFields && royaltyKind !== "services") {
    if (!(input.line9TreatyCountry ?? "").trim() || !(input.line10ArticleAndParagraph ?? "").trim()) {
      issues.push({
        severity: "P1",
        code: "missing_treaty_claim_part_ii",
        line: "Part II, Lines 9–10",
        message: `Part II treaty claim incomplete: without Line 9 ("${country}") and Line 10 ("${expectedArticle}", ${expectedRate}%), the payer must withhold 30% statutory tax.`,
        remediation: `Complete Line 9 = "${country}" and Line 10 = "${expectedArticle}" at ${expectedRate}%.`,
      });
    } else if (input.line10RatePct !== undefined && Math.abs(input.line10RatePct - expectedRate) > 0.01) {
      issues.push({
        severity: "P1",
        code: "wrong_treaty_rate",
        line: "Part II, Line 10",
        message: `Line 10 claims ${input.line10RatePct}% instead of the statutory ${expectedRate}% rate under U.S.–Israel Treaty ${expectedArticle}.`,
        remediation: `Set Line 10 withholding rate to ${expectedRate}%.`,
      });
    }
  }

  if (viaLlc && input.llcLegalName && hasAuditedFields && !(input.line7ReferenceNumber ?? "").trim()) {
    issues.push({
      severity: "P2",
      code: "missing_line7_llc_reference",
      line: "Part I, Line 7",
      message: `Line 7 (Reference number(s)) is blank; when payouts flow to a disregarded LLC (${input.llcLegalName}), listing the LLC name/EIN on Line 7 prevents payer account-matching holds.`,
      remediation: `Enter "${input.llcLegalName}${input.llcEin ? ` (Disregarded SMLLC, EIN ${input.llcEin})` : ""}" on Line 7.`,
    });
  }

  const line7Value = [
    input.llcLegalName ? `${input.llcLegalName}${input.llcEin ? ` (Disregarded U.S. SMLLC, EIN ${input.llcEin})` : ""}` : "",
    input.accountOrPlatformRef?.trim() || "",
  ]
    .filter(Boolean)
    .join(" / ");

  const correctedTemplate: CorrectedW8BenTemplate = {
    form: "Form W-8BEN (Rev. October 2021)",
    line1BeneficialOwnerName: input.ownerFullName.trim(),
    line2CountryOfCitizenship: country,
    line3PermanentResidenceAddress: (input.ownerResidenceAddress ?? "").trim(),
    line5UsSsnOrItin: input.ownerHasUsSsnOrItin ? (input.ownerUsSsnOrItin ?? "").trim() : "",
    line6aForeignTin: cleanFtin,
    line6bCheckFtinNotLegallyRequired: false,
    line7ReferenceNumbers: line7Value,
    partIILine9TreatyCountry: country,
    partIILine10ArticleAndParagraph: expectedArticle,
    partIILine10RatePct: expectedRate,
    partIILine10IncomeType:
      royaltyKind === "industrial"
        ? "Industrial / patent royalties"
        : royaltyKind === "services"
          ? "Foreign-source services performed outside the United States"
          : "Copyright royalties (music, literary, artistic, motion picture works)",
    partIILine10AdditionalConditions: `Beneficial owner is a resident of ${country} within the meaning of Article 3 of the U.S.–${country} Income Tax Convention, beneficially owns the income${viaLlc ? ` received via disregarded single-member LLC ${input.llcLegalName || ""}`.trimEnd() : ""}, and carries on no business through a U.S. permanent establishment under Article 5.`,
  };

  const hasP0Error = issues.some((x) => x.severity === "P0");
  const requires30DayChangeNotice = issues.some(
    (x) => x.code === "foreign_id_on_line5" || x.code === "w9_false_certification" || x.code === "llc_named_on_line1" || x.code === "w8bene_wrong_entity_form",
  );

  const changeInCircumstancesNotice = [
    `NOTICE OF CORRECTED FORM W-8BEN (30-DAY NOTIFICATION UNDER 26 CFR §1.1441-1(e)(4)(ii)(D))`,
    `Beneficial Owner (Line 1): ${correctedTemplate.line1BeneficialOwnerName}`,
    ...(line7Value ? [`Account / Disregarded Entity Reference (Line 7): ${line7Value}`] : []),
    `Line 5 (U.S. SSN or ITIN): [LEAVE BLANK - Beneficial owner has no U.S. SSN/ITIN]`,
    `Line 6a (Foreign TIN - ${country}): ${correctedTemplate.line6aForeignTin || "[Enter 9-digit Israeli ID]"}`,
    `Part II Treaty Claim (Lines 9–10): ${correctedTemplate.partIILine9TreatyCountry} — ${correctedTemplate.partIILine10ArticleAndParagraph} — ${correctedTemplate.partIILine10RatePct}% (${correctedTemplate.partIILine10IncomeType})`,
    ``,
    `Statement to Withholding Agent: Please replace the prior withholding certificate on file within 30 days pursuant to Treas. Reg. §1.1441-1(e)(4)(ii)(D). An Israeli Foreign TIN is now properly reported on Line 6a (with Line 5 blank), and beneficial ownership resides in ${correctedTemplate.line1BeneficialOwnerName} as sole foreign owner of the disregarded LLC referenced on Line 7.`,
  ].join("\n");

  return {
    valid: issues.length === 0,
    hasP0Error,
    requires30DayChangeNotice,
    issues,
    correctedTemplate,
    changeInCircumstancesNotice,
  };
}

// ---------- Per-Payer Form 1042-S Reconciliation Ledger ----------

export interface Form1042SEntry {
  id?: string;
  taxYear: number;
  /** Box 12d Withholding agent's name (e.g., "DistroKid", "Google LLC", "Apple Inc.", "ASCAP"). */
  withholdingAgentName: string;
  /** Box 12a Withholding agent's EIN. */
  withholdingAgentEin?: string;
  /** Box 1 Income code ("12" = Copyright royalties, "10" = Industrial royalties, "06" = Dividends, "01" = Interest). */
  incomeCode: string;
  /** Box 2 Gross income (U.S.-source FDAP in USD). */
  grossIncomeUsd: number;
  /** Box 3b Tax rate (%) printed on Form 1042-S (e.g., 10 or 30). */
  taxRatePct?: number;
  /** Box 7a / Box 10 Federal tax withheld in USD. */
  federalTaxWithheldUsd: number;
  /** Box 13a Recipient's name on Form 1042-S (checked to ensure individual owner, not LLC, is listed). */
  recipientNameOnForm?: string;
  /** Optional Bank of Israel exchange rate (ILS per USD) for Israeli Form 1324 Foreign Tax Credit conversion. */
  fxIlsPerUsd?: number;
}

export interface Reconciled1042SRow extends Form1042SEntry {
  applicableTreatyRate: number;
  expectedTreatyTaxUsd: number;
  /** Maximum US tax creditable on Israeli Form 1324 / נספח ד (strictly capped at the treaty rate under Art. 26 & ITO §200). */
  creditableOnIsraeli1324Usd: number;
  creditableOnIsraeli1324Ils?: number;
  /** Excess withholding above treaty rate — NOT creditable in Israel; reclaim via Form 1040-NR + Form W-7. */
  overWithheldRefundableUsd: number;
  /** Shortfall below treaty rate — requires Form 1040-NR filing and payment under 26 CFR §1.6012-1(b)(2)(i). */
  underWithheldDueUsd: number;
  effectiveWithheldRate: number;
  flags: string[];
}

export interface Reconciliation1042SResult {
  rows: Reconciled1042SRow[];
  totalGrossUsd: number;
  totalWithheldUsd: number;
  expectedTreatyTaxUsd: number;
  creditableOnIsraeli1324Usd: number;
  creditableOnIsraeli1324Ils: number | null;
  overWithheldRefundableUsd: number;
  underWithheldDueUsd: number;
  status: "exact_treaty" | "overwithheld_1040nr_refund" | "underwithheld_1040nr_due" | "mixed";
  requires1040NrForUnderpayment: boolean;
  eligibleFor1040NrRefund: boolean;
}

/**
 * Reconciles per-payer IRS Forms 1042-S for an Israeli resident beneficial owner, computing:
 *  - Creditable U.S. tax for Israeli Form 1324 / Treaty Article 26 FTC (strictly capped at treaty rate, default 10% for code `12` copyright royalties)
 *  - Over-withholding (e.g., 30% statutory withholding before W-8BEN took effect) eligible for Form 1040-NR refund
 *  - Under-withholding requiring mandatory Form 1040-NR payment
 */
export function reconcile1042S(forms1042S: readonly Form1042SEntry[], treatyRate = 0.1): Reconciliation1042SResult {
  const rows: Reconciled1042SRow[] = forms1042S.map((f) => {
    const gross = Math.max(0, r2(f.grossIncomeUsd));
    const withheld = Math.max(0, r2(f.federalTaxWithheldUsd));
    const rate = f.incomeCode === "10" && treatyRate === 0.1 ? US_ISRAEL_TREATY_ARTICLES.royalties.industrialRate : treatyRate;
    const expected = r2(gross * rate);
    const creditableUsd = r2(Math.min(withheld, expected));
    const over = Math.max(0, r2(withheld - expected));
    const under = Math.max(0, r2(expected - withheld));
    const effRate = gross > 0 ? r2((withheld / gross) * 10000) / 10000 : 0;
    const flags: string[] = [];

    if (f.incomeCode !== "12" && f.incomeCode !== "10") {
      flags.push(`non_royalty_income_code_${f.incomeCode}`);
    }
    if (over > 0.01) {
      flags.push(Math.abs(effRate - 0.3) < 0.015 ? "statutory_30pct_overwithheld" : "overwithheld_above_treaty");
    }
    if (under > 0.01) {
      flags.push("underwithheld_below_treaty");
    }
    if (f.recipientNameOnForm && ENTITY_SUFFIX_RE.test(f.recipientNameOnForm)) {
      flags.push("llc_named_as_recipient_box13a");
    }

    return {
      ...f,
      grossIncomeUsd: gross,
      federalTaxWithheldUsd: withheld,
      applicableTreatyRate: rate,
      expectedTreatyTaxUsd: expected,
      creditableOnIsraeli1324Usd: creditableUsd,
      ...(f.fxIlsPerUsd ? { creditableOnIsraeli1324Ils: r2(creditableUsd * f.fxIlsPerUsd) } : {}),
      overWithheldRefundableUsd: over,
      underWithheldDueUsd: under,
      effectiveWithheldRate: effRate,
      flags,
    };
  });

  const totalGrossUsd = r2(rows.reduce((s, r) => s + r.grossIncomeUsd, 0));
  const totalWithheldUsd = r2(rows.reduce((s, r) => s + r.federalTaxWithheldUsd, 0));
  const expectedTreatyTaxUsd = r2(rows.reduce((s, r) => s + r.expectedTreatyTaxUsd, 0));
  const creditableOnIsraeli1324Usd = r2(rows.reduce((s, r) => s + r.creditableOnIsraeli1324Usd, 0));
  const allHaveFx = rows.length > 0 && rows.every((r) => typeof r.creditableOnIsraeli1324Ils === "number");
  const creditableOnIsraeli1324Ils = allHaveFx ? r2(rows.reduce((s, r) => s + (r.creditableOnIsraeli1324Ils ?? 0), 0)) : null;
  const overWithheldRefundableUsd = r2(rows.reduce((s, r) => s + r.overWithheldRefundableUsd, 0));
  const underWithheldDueUsd = r2(rows.reduce((s, r) => s + r.underWithheldDueUsd, 0));

  const hasOver = overWithheldRefundableUsd > 0.01;
  const hasUnder = underWithheldDueUsd > 0.01;
  const status = hasOver && hasUnder ? "mixed" : hasUnder ? "underwithheld_1040nr_due" : hasOver ? "overwithheld_1040nr_refund" : "exact_treaty";

  return {
    rows,
    totalGrossUsd,
    totalWithheldUsd,
    expectedTreatyTaxUsd,
    creditableOnIsraeli1324Usd,
    creditableOnIsraeli1324Ils,
    overWithheldRefundableUsd,
    underWithheldDueUsd,
    status,
    requires1040NrForUnderpayment: hasUnder,
    eligibleFor1040NrRefund: hasOver,
  };
}
