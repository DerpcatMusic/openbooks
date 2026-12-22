// Israeli Zero-CPA Portal Autopilot & Year-Round Self-Filing Autonomy Engine (`@openbooks/country-il`):
//  1. ITA Form 1301 Full-Online (`הזנת דו"ח שנתי מלא ליחיד`) Box-by-Box Playbook (`buildForm1301PortalGuide`)
//  2. Official Online Form 150 5-Step Wizard & JSON Schema Serializer (`serializeOnlineForm150` — July 2025 / Circular 04/2026)
//  3. Bituach Leumi Form 672 Quarterly Watchdog (`evaluateBtl672Schedule` — `btl.gov.il/tikun.aspx` 4x/yr ≥10% rule & Dec 31 Box 030 cutoff)
//  4. Year-Round ITA Self-Service Guides (`buildItaSelfServiceActions` — Type 44 exit, Directive 01/2025 Mar 5 check, Form 2216A, Oct 25 2026 PCN874 deferral)
//  5. Third-Party "Bring a CPA Letter" Substitution & BoI Directive 451 Mortgage One-Pager (`buildIncomeVerificationDossier`)

import { round2 as r2, type FxFn } from "@openbooks/core";
import { bands, blBaseOf } from "./calc.ts";
import type { BasketCreditBreakdown, FtcCalculationResult } from "./crossborder.ts";
import { buildForm150, FORM_150_CIRCULAR, FORM_150_SOURCE_URL, type Form150HoldingInput, type Form150OwnerInput, type Form150Report } from "./form150.ts";
import type { form1301 } from "./forms.ts";
import type { IlRates, IlTable } from "./schema.ts";

const intIls = (n: number) => Math.round(Number.isFinite(n) ? n : 0);
const fmt = (n: number) => intIls(n).toLocaleString("en-US");
const ils = (n: number) => `₪${fmt(n)}`;
const mdTable = (headers: readonly string[], align: readonly string[], rows: readonly (readonly string[])[]): string[] => [
  `| ${headers.join(" | ")} |`,
  `| ${align.join(" | ")} |`,
  ...rows.map((r) => `| ${r.join(" | ")} |`),
];

// ============================================================================
// 1. ITA FORM 1301 FULL-ONLINE (`הזנת דו"ח שנתי מלא ליחיד`) BOX-BY-BOX PLAYBOOK
// ============================================================================

export const ITA_1301_FULL_ONLINE_OPTION_HE = 'הזנת דו"ח שנתי מלא ליחיד';
export const ITA_1301_LEGACY_PAPER_OPTION_HE = 'הזנת דו"ח שנתי ליחיד';
export const ITA_1301_PORTAL_URL = "https://www.gov.il/he/service/annual-income-tax-report";
export const FORM_6111_TURNOVER_EXEMPTION_INCL_VAT_ILS = 300_000;

export interface Form1301PortalValidationCheck {
  readonly code:
    | "portal_full_online_mode"
    | "simultaneous_osek_zair_and_box_030"
    | "osek_zair_statutorily_disqualified"
    | "box_030_pre_multiplied_52pct"
    | "box_030_pure_ni_verified"
    | "form_6111_exemption_status"
    | "annex_1324_merged_1042s"
    | "refund_bank_account_verified";
  readonly severity: "P0" | "P1" | "OK";
  readonly passed: boolean;
  readonly message: string;
  readonly remediation?: string;
}

export interface Form1301PortalBoxEntry {
  readonly box: string;
  readonly spouseBox?: string;
  readonly screen: string;
  readonly labelHe: string;
  readonly labelEn: string;
  /** Exact whole-shekel integer to type into the ITA online screen. */
  readonly valueIls: number;
  /** What the ITA mainframe automatically computes from this box (e.g., 52% of Box 030, or 4.5% cap on Box 136). */
  readonly itaAutoComputedEffectIls?: number;
  readonly instruction: string;
  readonly warning?: string;
}

export interface Form1301AttachmentItem {
  readonly id: string;
  readonly titleHe: string;
  readonly titleEn: string;
  readonly sourcePortal: string;
  readonly required: boolean;
  readonly ready: boolean;
  readonly boxesBacked: readonly string[];
  readonly notes: string;
}

export interface Form1301PortalGuideInput {
  readonly taxYear: number;
  /** Optional pre-computed `form1301()` result from `@openbooks/country-il`. */
  readonly form1301Result?: ReturnType<typeof form1301>;
  readonly rates?: Partial<IlTable>;
  readonly spouseColumn?: "registered" | "spouse";
  readonly netBusinessProfitIls?: number;
  readonly grossTurnoverExclVatIls?: number;
  readonly grossTurnoverInclVatIls?: number;
  readonly osekZairElected?: boolean;
  readonly zairStatutorilyBlocked?: boolean;
  /** 100% of pure Bituach Leumi National Insurance principal paid in cash Jan 1–Dec 31 (excl. Health Tax). */
  readonly btlPureNiPrincipalPaidCashIls?: number;
  readonly btlHealthTaxPaidIls?: number;
  /** Guardrail detector: true if caller/user mistakenly pre-multiplied `Box 030` by 52% before entering. */
  readonly btlEnteredWasPreMultiplied52Pct?: boolean;
  readonly pensionDepositsIls?: number;
  readonly kerenHishtalmutDepositsIls?: number;
  readonly capitalAndInterest?: {
    readonly interest15PctBox060Ils?: number;
    readonly interest20PctBox067Ils?: number;
    readonly interest25PctBox157Ils?: number;
    readonly tradedSecuritiesTurnoverBox256Ils?: number;
    readonly unoffsetCapitalLossesBox166Ils?: number;
    readonly taxWithheldAtSourceIls?: number;
  };
  readonly annexA1320?: {
    readonly grossRevenueIls?: number;
    readonly cogsIls?: number;
    readonly deductibleOperatingExpensesIls?: number;
    readonly disallowedExpensesIls?: number;
  };
  readonly annexD1324?: {
    readonly totalForeignIncomeIls?: number;
    readonly totalForeignTaxPaidIls?: number;
    readonly totalFtcAllowedIls?: number;
    readonly baskets?: readonly BasketCreditBreakdown[];
    readonly ftcBreakdown?: FtcCalculationResult;
    readonly us1042SSlipsCount?: number;
    readonly us1042SMergedSinglePdf?: boolean;
  };
  readonly attachmentsStatus?: {
    readonly hasPensionHishtalmutAnnualCert?: boolean;
    readonly hasBtlAnnualIncomeTaxCert?: boolean;
    readonly hasIdfDischargeCert?: boolean;
    readonly idfEligibleForSoldierPoints?: boolean;
    readonly hasForm867Cert?: boolean;
    readonly hasForeignHoldingsForm150?: boolean;
    readonly form150Ready?: boolean;
    readonly refundBankAccountVerified?: boolean;
  };
}

export interface Form1301PortalGuide {
  readonly taxYear: number;
  readonly onlineDueDate: string;
  readonly portalUrl: string;
  readonly mandatoryPortalOptionHe: typeof ITA_1301_FULL_ONLINE_OPTION_HE;
  readonly forbiddenPortalOptionHe: typeof ITA_1301_LEGACY_PAPER_OPTION_HE;
  readonly portalEntryWarning: string;
  readonly readyToTransmit: boolean;
  readonly boxes: readonly Form1301PortalBoxEntry[];
  readonly annexA1320: {
    readonly form: "1320";
    readonly grossRevenueIls: number;
    readonly cogsIls: number;
    readonly deductibleOperatingExpensesIls: number;
    readonly disallowedExpensesIls: number;
    readonly netProfitIls: number;
    readonly grossTurnoverInclVatIls: number;
    readonly form6111Exempt: boolean;
    readonly form6111ThresholdInclVatIls: number;
    readonly form6111Note: string;
  };
  readonly annexC1322And867: {
    readonly required: boolean;
    readonly box060Interest15PctIls: number;
    readonly box067Interest20PctIls: number;
    readonly box157Interest25PctIls: number;
    readonly box256SalesTurnoverIls: number;
    readonly box166UnoffsetLossesIls: number;
    readonly withheldTaxIls: number;
  };
  readonly annexD1324: {
    readonly required: boolean;
    readonly box290TotalForeignIncomeIls: number;
    readonly totalForeignTaxPaidIls: number;
    readonly totalFtcAllowedIls: number;
    readonly baskets: readonly BasketCreditBreakdown[];
    readonly us1042SSlipsCount: number;
    readonly mergedSinglePdfReady: boolean;
    readonly note: string;
  };
  readonly validations: readonly Form1301PortalValidationCheck[];
  readonly attachments: readonly Form1301AttachmentItem[];
  readonly markdown: string;
}

const mkCheck = (
  code: Form1301PortalValidationCheck["code"],
  passed: boolean,
  message: string,
  remediation?: string,
  failSeverity: "P0" | "P1" = "P0",
): Form1301PortalValidationCheck => ({
  code,
  severity: passed ? "OK" : failSeverity,
  passed,
  message,
  ...(!passed && remediation ? { remediation } : {}),
});

const mkBox = (
  box: string,
  screen: string,
  labelHe: string,
  labelEn: string,
  valueIls: number,
  instruction: string,
  extra?: { spouseBox?: string; auto?: number; warning?: string },
): Form1301PortalBoxEntry => ({
  box,
  ...(extra?.spouseBox ? { spouseBox: extra.spouseBox } : {}),
  screen,
  labelHe,
  labelEn,
  valueIls,
  ...(extra?.auto !== undefined ? { itaAutoComputedEffectIls: extra.auto } : {}),
  instruction,
  ...(extra?.warning ? { warning: extra.warning } : {}),
});

const mkAtt = (
  id: string,
  titleHe: string,
  titleEn: string,
  sourcePortal: string,
  required: boolean,
  readyFlag: unknown,
  boxesBacked: readonly string[],
  notes: string,
): Form1301AttachmentItem => ({
  id,
  titleHe,
  titleEn,
  sourcePortal,
  required,
  ready: required ? Boolean(readyFlag) : true,
  boxesBacked,
  notes,
});

/**
 * Generates a deterministic, box-by-box ITA Online Form 1301 (`הזנת דו"ח שנתי מלא ליחיד`) portal autopilot playbook
 * with integer ₪ amounts, anti-double-haircut `Box 030` validation, Osek Zair + Box 030 mutual-exclusion blocking,
 * `Form 6111` <₪300k exemption verification, Annex D (`Form 1324`) basket mapping, and attachment readiness checks.
 */
export function buildForm1301PortalGuide(input: Form1301PortalGuideInput): Form1301PortalGuide {
  const { taxYear, form1301Result: r } = input;
  const f = r?.fields ?? {};
  const numField = (k: string) => intIls(+(f[k] ?? 0) || 0);
  const cap = input.capitalAndInterest;

  const osekZairElected = input.osekZairElected ?? f.zair === "X";
  const zairBlocked = Boolean(input.zairStatutorilyBlocked);
  const grossTurnoverExclVatIls = intIls(input.grossTurnoverExclVatIls ?? r?.turnover ?? numField("238"));
  const grossTurnoverInclVatIls = intIls(input.grossTurnoverInclVatIls ?? grossTurnoverExclVatIls);
  const netBusinessProfitIls = intIls(input.netBusinessProfitIls ?? numField("150"));

  const rawBtlCashIls = intIls(input.btlPureNiPrincipalPaidCashIls ?? numField("030"));
  const box030ValueIls = osekZairElected && input.btlPureNiPrincipalPaidCashIls === undefined ? 0 : rawBtlCashIls;
  const itaComputedBox030DeductionIls = osekZairElected ? 0 : intIls(box030ValueIls * (input.rates?.blDeductPct ?? 0.52));

  const pensionTotalIls = intIls(input.pensionDepositsIls ?? numField("135") + numField("268"));
  const qualifyingIncome = Math.min(Math.max(0, netBusinessProfitIls), (input.rates?.mezakaMonthly ?? 9700) * 24);
  const pensionDed135Ils = r ? intIls(r.deductions["135"]) : intIls(Math.min(pensionTotalIls, (input.rates?.depositPct ?? 0.11) * qualifyingIncome));
  const pensionCreditBase268Ils = Math.max(0, pensionTotalIls - pensionDed135Ils);
  const pensionCreditEffect268Ils = r
    ? intIls(r.paymentCredits["268"])
    : intIls((input.rates?.creditRate ?? 0.35) * Math.min(pensionCreditBase268Ils, (input.rates?.creditPct ?? 0.055) * qualifyingIncome));

  const khDepositsIls = intIls(input.kerenHishtalmutDepositsIls ?? numField("136"));
  const khDeductibleEffectIls = r
    ? intIls(r.deductions["136"])
    : intIls(Math.min(khDepositsIls, (input.rates?.khPct ?? 0.045) * Math.min(Math.max(0, netBusinessProfitIls), input.rates?.khIncomeCap ?? 293_397)));

  const box060Ils = intIls(cap?.interest15PctBox060Ils ?? numField("060"));
  const box067Ils = intIls(cap?.interest20PctBox067Ils ?? numField("067"));
  const box157Ils = intIls(cap?.interest25PctBox157Ils ?? numField("157"));
  const box256Ils = intIls(cap?.tradedSecuritiesTurnoverBox256Ils ?? numField("256"));
  const box166Ils = intIls(cap?.unoffsetCapitalLossesBox166Ils ?? numField("166"));
  const withheldCapitalIls = intIls(cap?.taxWithheldAtSourceIls ?? (r ? r.withheld : numField("040") + numField("043")));

  const foreignIncomeIls = intIls(input.annexD1324?.totalForeignIncomeIls ?? r?.f1324.income ?? numField("290"));
  const foreignTaxPaidIls = intIls(input.annexD1324?.totalForeignTaxPaidIls ?? r?.f1324.taxPaid ?? 0);
  const foreignFtcAllowedIls = intIls(input.annexD1324?.totalFtcAllowedIls ?? r?.f1324.credit ?? 0);
  const ftcBaskets: readonly BasketCreditBreakdown[] =
    input.annexD1324?.baskets ?? input.annexD1324?.ftcBreakdown?.baskets ?? r?.f1324.breakdown?.baskets ?? [];
  const us1042SCount = input.annexD1324?.us1042SSlipsCount ?? 0;
  const merged1042SReady = us1042SCount <= 1 ? true : Boolean(input.annexD1324?.us1042SMergedSinglePdf);

  const annexGrossRev = intIls(input.annexA1320?.grossRevenueIls ?? grossTurnoverExclVatIls);
  const annexCogs = intIls(input.annexA1320?.cogsIls ?? 0);
  const annexOpex = intIls(input.annexA1320?.deductibleOperatingExpensesIls ?? Math.max(0, annexGrossRev - annexCogs - netBusinessProfitIls));
  const annexDisallowed = intIls(input.annexA1320?.disallowedExpensesIls ?? 0);
  const form6111Exempt = grossTurnoverInclVatIls < FORM_6111_TURNOVER_EXEMPTION_INCL_VAT_ILS;

  const simultaneousZairAnd030 = osekZairElected && box030ValueIls > 0;
  const preMultiplied = Boolean(input.btlEnteredWasPreMultiplied52Pct);
  const bankVerified = input.attachmentsStatus?.refundBankAccountVerified ?? true;

  const validations: Form1301PortalValidationCheck[] = [
    mkCheck(
      "portal_full_online_mode",
      true,
      `Select "${ITA_1301_FULL_ONLINE_OPTION_HE}" (100% paperless online upload, due ${taxYear + 1}-06-30) — NEVER select "${ITA_1301_LEGACY_PAPER_OPTION_HE}" (which forces printing and wet-signed paper queues at Assessing Office 26 Rehovot).`,
    ),
    ...(osekZairElected && zairBlocked
      ? [
          mkCheck(
            "osek_zair_statutorily_disqualified",
            false,
            "BLOCKER (ITO §87D(a)(2)): Osek Zair 30% normative deduction is statutorily CLOSED when holding ≥10% of a foreign LLC (even if unresolved) or exceeding the Osek Zair turnover ceiling.",
            "Uncheck Osek Zair in Part א of Form 1301, switch File Type 44 to regular self-employed, and report actual expenses on Annex A (Form 1320).",
          ),
        ]
      : []),
    mkCheck(
      "simultaneous_osek_zair_and_box_030",
      !simultaneousZairAnd030,
      simultaneousZairAnd030
        ? `BLOCKER (ITO §§87B–87E): Cannot claim Osek Zair 30% deemed expenses AND enter ${ils(box030ValueIls)} in Box 030 simultaneously — Osek Zair's 30% deduction replaces both business expenses and the §47A 52% BTL deduction.`
        : "No simultaneous Osek Zair + Box 030 conflict detected.",
      "Either file on the regular actual-expense track (unchecking Osek Zair) to claim Box 030, or set Box 030 to 0 if eligible for Osek Zair.",
    ),
    mkCheck(
      "box_030_pre_multiplied_52pct",
      !preMultiplied,
      preMultiplied
        ? "BLOCKER (Double-Haircut Trap): Box 030 value was pre-multiplied by 52%! ITA's system automatically multiplies Box 030 by 52%, which would slash your deduction to 27.04%."
        : `Box 030 holds 100% of pure cash National Insurance paid (${ils(box030ValueIls)}${input.btlHealthTaxPaidIls ? `, excluding ${ils(input.btlHealthTaxPaidIls)} non-deductible Health Tax` : ""}); ITA will automatically deduct 52% (${ils(itaComputedBox030DeductionIls)}).`,
      "Enter 100% of pure National Insurance principal from BTL's 'אישור שנתי למס הכנסה' into Box 030 — never multiply by 0.52 yourself.",
    ),
    mkCheck(
      "form_6111_exemption_status",
      true,
      form6111Exempt
        ? `Form 6111 Coded Annex EXEMPT: annual turnover incl. VAT is ${ils(grossTurnoverInclVatIls)} (< ₪300,000 threshold). Mark "לא חייב בטופס 6111" and fill simple Form 1320 P&L only.`
        : `Form 6111 Coded Annex REQUIRED: annual turnover incl. VAT is ${ils(grossTurnoverInclVatIls)} (≥ ₪300,000 threshold). Transmit coded Form 6111 before finalizing Form 1301.`,
    ),
    us1042SCount > 1 && !merged1042SReady
      ? mkCheck(
          "annex_1324_merged_1042s",
          false,
          `${us1042SCount} separate US Form 1042-S withholding slips detected, but ITA's online attachment slot per category accepts a single consolidated PDF.`,
          "Merge all US Form 1042-S PDFs (ASCAP, Too Lost, Symphonic, etc.) into one combined PDF before uploading to Annex D (Form 1324).",
          "P1",
        )
      : mkCheck(
          "annex_1324_merged_1042s",
          true,
          us1042SCount > 0
            ? `US Form 1042-S foreign withholding proof (${us1042SCount} slip(s)) consolidated and ready for Annex D (Form 1324).`
            : "No multi-file US Form 1042-S attachment collision.",
        ),
    mkCheck(
      "refund_bank_account_verified",
      bankVerified,
      bankVerified
        ? "Israeli refund bank account (Boxes 277 / 278 — חשבונות הבנק שלי) verified."
        : "Israeli bank account in ITA Personal Area ('חשבונות הבנק שלי' / Boxes 277–278) is unverified — tax refunds cannot be wired until confirmed.",
      "Confirm bank code, branch, and account number in ITA Personal Area -> 'חשבונות הבנק שלי'.",
      "P1",
    ),
  ];

  const primaryBizBox = input.spouseColumn === "spouse" ? "170" : "150";
  const boxes: Form1301PortalBoxEntry[] = [
    mkBox(
      "150 / 170",
      "חלק ג׳ — הכנסות מיגיעה אישית (סעיף 1)",
      `הכנסה מעסק או ממשלח יד (שדה ${primaryBizBox})`,
      `Net Business / Profession Profit (Active Box ${primaryBizBox}; 150 = Registered, 170 = Spouse)`,
      netBusinessProfitIls,
      "Enter exact integer ₪ net profit from Annex A (Form 1320) after ITO §§17/32 expense caps, BEFORE personal deductions (Boxes 030, 135, 136, 112).",
      { spouseBox: "170" },
    ),
    mkBox(
      "238",
      "חלק ז׳ — נתונים נוספים (סעיף 36)",
      'סך מחזור מעסק או משלח יד (ללא מע"מ)',
      "Gross Business Turnover (excl. VAT)",
      grossTurnoverExclVatIls,
      "Enter exact integer ₪ gross business sales excluding VAT (excludes capital-gain proceeds and salary).",
      { spouseBox: "239" },
    ),
    mkBox(
      "030",
      "חלק י״ב — ניכויים אישיים (סעיף 54)",
      "דמי ביטוח לאומי ששולמו בגין הכנסה שאינה הכנסת עבודה",
      "Bituach Leumi Pure National Insurance Paid in Cash (100% Principal)",
      box030ValueIls,
      "Enter 100% of pure National Insurance principal paid in cash between Jan 1 and Dec 31 per BTL 'אישור שנתי למס הכנסה' (excluding Health Tax, fines, and linkage).",
      {
        spouseBox: "089",
        auto: itaComputedBox030DeductionIls,
        warning:
          "CRITICAL: NEVER pre-multiply Box 030 by 52%! ITA multiplies Box 030 by 52% automatically under ITO §47A, and NEVER combine Box 030 with the Osek Zair flag!",
      },
    ),
    mkBox(
      "135 / 268",
      "חלק י״ב (סעיף 53) + חלק י״ד (סעיף 76)",
      'הפקדות לקופת גמל לקצבה "כעמית עצמאי" (ניכוי סעיף 47 + זיכוי סעיף 45א)',
      "Self-Employed Pension Deposits (Box 135 Deduction + Box 268 35% Credit)",
      pensionTotalIls,
      `Enter total integer ₪ deposited per annual pension tax certificate (${ils(pensionDed135Ils)} allocated to §47 deduction + ${ils(pensionCreditBase268Ils)} to §45A 35% credit worth ${ils(pensionCreditEffect268Ils)}).`,
      { spouseBox: "180 / 269", auto: pensionDed135Ils + pensionCreditEffect268Ils },
    ),
    mkBox(
      "136",
      "חלק י״ב — ניכויים אישיים (סעיף 51)",
      "הפקדות לקרן השתלמות לעצמאים",
      "Self-Employed Keren Hishtalmut Deposits (ITO §17(5A))",
      khDepositsIls,
      `Enter full integer ₪ deposited during the calendar year; ITA automatically caps the deduction at 4.5% of determining income up to ₪293,397 (${ils(khDeductibleEffectIls)} deducted). Do NOT also include in Form 1320 expenses.`,
      { spouseBox: "137", auto: khDeductibleEffectIls },
    ),
    mkBox(
      "060",
      "חלק ה׳ — הכנסות בשיעורי מס מיוחדים (סעיף 13 / טופס 867)",
      "ריבית ורווחים מני״ע ופקדונות לא צמודים — 15%",
      "Nominal Unlinked Securities / Deposit Interest — 15% (Form 867)",
      box060Ils,
      "Copy integer ₪ 15%-rate interest from Israeli bank/broker Form 867.",
      { spouseBox: "311" },
    ),
    mkBox(
      "067",
      "חלק ה׳ — הכנסות בשיעורי מס מיוחדים (סעיף 14 / טופס 867)",
      "ריבית על ני״ע צמודים (צבירה עד 2011) — עד 20%",
      "Pre-2012 Linked Securities Interest — Cap 20% (Form 867)",
      box067Ils,
      "Copy integer ₪ 20%-capped interest from Form 867 (0 if none).",
      { spouseBox: "328" },
    ),
    mkBox(
      "157",
      "חלק ה׳ — הכנסות בשיעורי מס מיוחדים (סעיף 15 / טופס 867 / ריבית חו״ל)",
      "ריבית ריאלית על ני״ע, ריבית בנק זר / אג״ח ארה״ב (T-Bills) — עד 25%",
      "Real Securities Interest & Foreign Bank / US T-Bill Interest — 25% (ITO §125C)",
      box157Ils,
      "Enter integer ₪ 25%-rate securities interest from Form 867 plus foreign bank / US Treasury interest converted at BoI rates.",
      { spouseBox: "357" },
    ),
    mkBox(
      "256",
      "חלק ח׳ — רווח הון מני״ע סחירים (סעיף 39 / נספח ג׳ טופס 1322)",
      "סה״כ מחזור מכירות מרווח הון מני״ע סחירים (מנספח ג׳ — טופס 1322)",
      "Gross Sales Turnover of Traded Securities (from Annex C / Form 1322)",
      box256Ils,
      "Enter gross integer ₪ sale proceeds of all traded securities / T-Bills per Form 867א+ב and Annex C (Form 1322).",
    ),
    mkBox(
      "166",
      "חלק י״א — יתרות להעברה (סעיף 48ג)",
      "הפסדי הון שלא קוזזו להעברה לשנה הבאה",
      "Unoffset Capital Losses Carried Forward",
      box166Ils,
      "Enter unoffset capital losses carried forward to future tax years (attach Form 1344 / Form 867 loss certificate).",
    ),
    mkBox(
      "290",
      "חלק ט׳ — הכנסות חו״ל (סעיף 40 / נספח ד׳ טופס 1324)",
      "סה״כ הכנסות חו״ל (מצורף נספח ד׳ — טופס 1324)",
      "Total Attributed Foreign Income (Annex D / Form 1324)",
      foreignIncomeIls,
      "Sum of foreign income across all Annex D (Form 1324) baskets in integer ₪ (note: each stream is also included in its corresponding income box such as 150 or 157; foreign tax paid goes ONLY on Form 1324, never directly on Form 1301).",
      { auto: foreignFtcAllowedIls },
    ),
  ];

  const st = input.attachmentsStatus ?? {};
  const need867 = box060Ils > 0 || box067Ils > 0 || box157Ils > 0 || box256Ils > 0 || box166Ils > 0 || withheldCapitalIls > 0;
  const attachments: Form1301AttachmentItem[] = [
    mkAtt(
      "pension_kh_annual_cert",
      "אישור מס שנתי מקופת גמל לקצבה / קרן השתלמות",
      "Annual Provident / Pension & Keren Hishtalmut Tax Certificate",
      "Pension / Study Fund Institution Personal Area (הר הכסף / קופת הגמל)",
      pensionTotalIls > 0 || khDepositsIls > 0,
      st.hasPensionHishtalmutAnnualCert,
      ["135", "268", "136"],
      "Must be the official annual tax certificate ('אישור להצהרה למס הכנסה'), not a monthly deposit screenshot.",
    ),
    mkAtt(
      "btl_annual_income_tax_cert",
      "אישור שנתי למס הכנסה מהמוסד לביטוח לאומי",
      "Bituach Leumi Annual Payment Confirmation for Income Tax",
      "https://ps.btl.gov.il → אישורים → אישור שנתי למס הכנסה",
      box030ValueIls > 0,
      st.hasBtlAnnualIncomeTaxCert,
      ["030"],
      "Download PDF directly inside ps.btl.gov.il in 30 seconds; use ONLY pure National Insurance paid (excluding Health Tax).",
    ),
    mkAtt(
      "idf_discharge_certificate",
      'תעודת שחרור מצה"ל / שירות לאומי-אזרחי',
      "IDF Discharge Certificate (ITO §39A Discharged Soldier Credit Points)",
      "https://ishurim.prat.idf.il (אישורי צה״ל)",
      Boolean(st.idfEligibleForSoldierPoints ?? (f["224"] !== undefined && f["224"] !== "")),
      st.hasIdfDischargeCert,
      ["224", "024"],
      "Required in the first return claiming §39A discharged-soldier credit points (36 months post-discharge).",
    ),
    mkAtt(
      "form_867_bank_broker",
      "טופס 867 (א׳+ב׳+ג׳) מהבנק / חבר הבורסה",
      "Form 867 Annual Capital Gains, Interest & Withholding Certificate",
      "Israeli Commercial Bank / TASE Broker Tax Certificates Area",
      need867,
      st.hasForm867Cert,
      ["060", "067", "157", "256", "166", "040", "043"],
      "Backs Boxes 060/067/157/256/166 and Annex C (Form 1322).",
    ),
    mkAtt(
      "merged_us_1042s",
      "קובץ PDF מאוחד של טופסי 1042-S מארה״ב (ניכוי מס במקור על תמלוגים)",
      "Consolidated Single-PDF US Form 1042-S Foreign Withholding Proofs",
      "ASCAP / Too Lost / Symphonic / US Withholding Agents",
      foreignTaxPaidIls > 0 || us1042SCount > 0,
      merged1042SReady,
      ["290", "Form 1324"],
      "Merge all 1042-S slips into 1 PDF for Annex D (Form 1324); US–Israel Treaty Art. 14 caps creditable copyright royalty tax at 10%.",
    ),
    mkAtt(
      "online_form_150_and_charter",
      "טופס 150 מקוון + (בשנה א׳) תעודת התאגדות והסכם הפעלה חתום של ה-LLC",
      "Online Form 150 Transmission + (Year 1) Wyoming Articles & Signed Operating Agreement",
      "ITA Personal Area → מילוי טפסים → טופס 150",
      Boolean(st.hasForeignHoldingsForm150),
      st.form150Ready,
      ["Form 150", "150", "290"],
      "Transmit Online Form 150 under Circular 04/2026 and attach confirmation + Year-1 LLC charter docs per Instruction Item 4.",
    ),
  ];

  const readyToTransmit = !validations.some((v) => !v.passed && v.severity === "P0") && !attachments.some((a) => a.required && !a.ready);
  const portalEntryWarning =
    `CRITICAL PORTAL SELECTION: Choose "${ITA_1301_FULL_ONLINE_OPTION_HE}" (100% paperless online upload with digital attachments, due ${taxYear + 1}-06-30). ` +
    `NEVER choose "${ITA_1301_LEGACY_PAPER_OPTION_HE}" — that legacy route forces printing and queueing wet-signed paper at Assessing Office 26 Rehovot!`;

  const markdown =
    [
      `# ITA Form 1301 Full-Online Portal Playbook (${taxYear})`,
      "",
      `> **${portalEntryWarning}**`,
      "",
      `- **Portal URL:** ${ITA_1301_PORTAL_URL}`,
      `- **Mandatory Mode:** \`${ITA_1301_FULL_ONLINE_OPTION_HE}\``,
      `- **Forbidden Mode:** \`${ITA_1301_LEGACY_PAPER_OPTION_HE}\``,
      `- **Paperless Online Due Date:** \`${taxYear + 1}-06-30\``,
      `- **Ready to Transmit:** \`${readyToTransmit ? "YES" : "NO — resolve blockers/attachments"}\``,
      "",
      "## Exact Integer ₪ Box Entries",
      ...mdTable(
        ["Box", "Screen", "Field", "Integer ₪", "Notes"],
        ["---", "---", "---", "---:", "---"],
        boxes.map((b) => [`\`${b.box}\``, b.screen, b.labelEn, ils(b.valueIls), b.warning ?? b.instruction]),
      ),
      "",
      "## Annex A (`Form 1320`) & `Form 6111` Status",
      `- Gross Revenue: ${ils(annexGrossRev)} | COGS: ${ils(annexCogs)} | Deductible OpEx: ${ils(annexOpex)} | Net Profit: ${ils(netBusinessProfitIls)}`,
      `- **Form 6111 Coded Annex:** ${form6111Exempt ? "EXEMPT (< ₪300,000 turnover incl. VAT)" : "REQUIRED (≥ ₪300,000 turnover incl. VAT)"}`,
      "",
      "## Validation Checks",
      ...validations.map((v) => `- **[${v.severity}] \`${v.code}\`**: ${v.message}`),
      "",
      "## Mandatory Attachment Checklist",
      ...attachments.filter((a) => a.required).map((a) => `- [${a.ready ? "x" : " "}] **${a.titleHe}** (${a.titleEn}) — *${a.sourcePortal}*`),
    ].join("\n") + "\n";

  return {
    taxYear,
    onlineDueDate: `${taxYear + 1}-06-30`,
    portalUrl: ITA_1301_PORTAL_URL,
    mandatoryPortalOptionHe: ITA_1301_FULL_ONLINE_OPTION_HE,
    forbiddenPortalOptionHe: ITA_1301_LEGACY_PAPER_OPTION_HE,
    portalEntryWarning,
    readyToTransmit,
    boxes,
    annexA1320: {
      form: "1320",
      grossRevenueIls: annexGrossRev,
      cogsIls: annexCogs,
      deductibleOperatingExpensesIls: annexOpex,
      disallowedExpensesIls: annexDisallowed,
      netProfitIls: netBusinessProfitIls,
      grossTurnoverInclVatIls,
      form6111Exempt,
      form6111ThresholdInclVatIls: FORM_6111_TURNOVER_EXEMPTION_INCL_VAT_ILS,
      form6111Note: form6111Exempt
        ? "Exempt from Form 6111 coded financial statements annex because annual turnover including VAT is below ₪300,000."
        : "Turnover including VAT reached/exceeded ₪300,000; transmit Form 6111 coded annex.",
    },
    annexC1322And867: {
      required: need867,
      box060Interest15PctIls: box060Ils,
      box067Interest20PctIls: box067Ils,
      box157Interest25PctIls: box157Ils,
      box256SalesTurnoverIls: box256Ils,
      box166UnoffsetLossesIls: box166Ils,
      withheldTaxIls: withheldCapitalIls,
    },
    annexD1324: {
      required: foreignIncomeIls > 0 || foreignTaxPaidIls > 0,
      box290TotalForeignIncomeIls: foreignIncomeIls,
      totalForeignTaxPaidIls: foreignTaxPaidIls,
      totalFtcAllowedIls: foreignFtcAllowedIls,
      baskets: ftcBaskets,
      us1042SSlipsCount: us1042SCount,
      mergedSinglePdfReady: merged1042SReady,
      note: "Report foreign income and foreign tax per statutory basket (ITO §§199–210); Israeli-performed services carry ₪0 FTC under ITO §4A; merge all US 1042-S slips into one PDF.",
    },
    validations,
    attachments,
    markdown,
  };
}

// ============================================================================
// 2. OFFICIAL ONLINE FORM 150 5-STEP WIZARD & JSON SCHEMA SERIALIZER
// ============================================================================

export const ONLINE_FORM_150_WIZARD_PATH_HE = "אזור אישי רשות המסים → מילוי טפסים → טופס 150";
export const ONLINE_FORM_150_SCHEMA_NAME = "עדכון סכמה טופס 150.json";

export interface OnlineForm150Input {
  readonly report?: Form150Report;
  readonly holding?: Form150HoldingInput;
  readonly owner?: Form150OwnerInput;
  readonly taxYear?: number;
  readonly fx?: FxFn;
  readonly stateRegistryFilingId?: string;
  readonly isFirstYearReporting?: boolean;
  readonly hasArticlesOfOrganizationPdf?: boolean;
  readonly hasSignedOperatingAgreementPdf?: boolean;
}

export interface OnlineForm150Blocker {
  readonly code:
    | "form150.missing_ein"
    | "form150.unresolved_il_treatment"
    | "form150.year1_missing_articles_of_organization"
    | "form150.year1_unsigned_or_missing_operating_agreement";
  readonly severity: "P0";
  readonly instructionRef: string;
  readonly message: string;
}

export interface OnlineForm150WizardStep {
  readonly step: 1 | 2 | 3 | 4 | 5;
  readonly titleHe: string;
  readonly titleEn: string;
  readonly fields: Readonly<Record<string, string | number | boolean | null>>;
}

export interface OnlineForm150SchemaPayload {
  readonly schemaName: typeof ONLINE_FORM_150_SCHEMA_NAME;
  readonly schemaVersion: "2025.07-circular-04-2026";
  readonly circular: string;
  readonly portalPathHe: typeof ONLINE_FORM_150_WIZARD_PATH_HE;
  readonly shnatMas: number;
  readonly pirteiNishom: { readonly misparZehut: string; readonly shemMale: string; readonly toshavYisrael: boolean };
  readonly pirteiCheverBneiAdamZar: {
    readonly shemTaagid: string;
    readonly medinatHitagdut: string;
    readonly misparZihuyZarEin: string;
    readonly misparRishumMedina: string | null;
    readonly taarichHitagdut: string | null;
    readonly sugTaagid: string;
    readonly nascharBaBursa: boolean;
  };
  readonly emtzaeiShlitaVeShkifut: {
    readonly shiurHachzakaHonPct: number;
    readonly shiurZchuyotHatzbaaPct: number;
    readonly shiurZchuyotRevachPct: number;
    readonly shiurHachzakaToshveiYisraelPct: number;
    readonly statusMasMedinatChutzHe: "כן שקוף" | "לא שקוף";
    readonly shakufBeMedinatChutz: boolean;
    readonly bchiratChozar5_2004ShkifutYisrael: boolean;
    readonly sivugMasYisrael: "שקוף (חוזר 5/2004)" | "אטום (חברה)" | "טרם הוכרע";
  };
  readonly hatzharotChanazChamiz: {
    readonly chanaz75B: boolean;
    readonly shiurHachnasaPasivitPct: number;
    readonly shiurMasZarEfektiviPct: number;
    readonly dividendRaayoniChanazIls: number;
    readonly chamiz75B1: boolean;
    readonly shiurMishlachYadMeyuchadPct: number;
    readonly revachMeyuchasChamizIls: number;
    readonly shlitaVeNihulStatus: string;
    readonly revachNakiMatbeaZar: number;
    readonly matbeaZar: string;
    readonly revachNakiIls: number;
  };
  readonly tzrufotShanaRishona: {
    readonly shanaRishonaShelDivuach: boolean;
    readonly teudatHitagdutArticlesPdf: boolean;
    readonly heskemHafaalaChatumOperatingAgreementPdf: boolean;
  };
}

export interface OnlineForm150Package {
  readonly form: "150";
  readonly circular: string;
  readonly sourceUrl: string;
  readonly portalPathHe: typeof ONLINE_FORM_150_WIZARD_PATH_HE;
  readonly schemaFileName: typeof ONLINE_FORM_150_SCHEMA_NAME;
  readonly taxYear: number;
  readonly usTaxStatusLabelHe: "כן שקוף" | "לא שקוף";
  readonly isFirstYearReporting: boolean;
  readonly instructionItem4Compliant: boolean;
  readonly readyToTransmit: boolean;
  readonly blockers: readonly OnlineForm150Blocker[];
  readonly wizardSteps: readonly OnlineForm150WizardStep[];
  readonly schemaPayload: OnlineForm150SchemaPayload;
  readonly schemaJson: string;
  readonly report: Form150Report;
  readonly markdown: string;
}

const ITEM4_REF = "Form 150 Instruction Item 4 (סעיף 4 לדברי ההסבר לטופס 150)";

/**
 * Serializes a foreign holding into the ITA's July 2025 / Circular 04/2026 5-Step Online Form 150 Wizard
 * (`מילוי טפסים → טופס 150`), marking US disregarded/partnership entities `"כן שקוף"`, validating `חנ"ז` (§75B) & `חמי"ז` (§75B1),
 * and strictly enforcing Form 150 Instruction Item 4 (Year-1 Wyoming Articles of Organization + signed Operating Agreement PDFs).
 */
export function serializeOnlineForm150(input: OnlineForm150Input): OnlineForm150Package {
  const report =
    input.report ??
    (() => {
      if (!input.holding) throw new Error("serializeOnlineForm150 requires either `report` or `holding`");
      return buildForm150(input.holding, input.owner ?? { residence: "il" }, input.taxYear ?? new Date().getUTCFullYear(), input.fx ?? (() => null));
    })();

  const isTransparentAbroad = report.entity.foreignTaxClassification === "disregarded" || report.entity.foreignTaxClassification === "partnership";
  const usTaxStatusLabelHe: "כן שקוף" | "לא שקוף" = isTransparentAbroad ? "כן שקוף" : "לא שקוף";
  const isFirstYearReporting = input.isFirstYearReporting ?? Boolean(report.entity.formationDate?.startsWith(`${report.taxYear}-`));
  const hasArticles = Boolean(input.hasArticlesOfOrganizationPdf);
  const hasSignedOa = Boolean(input.hasSignedOperatingAgreementPdf);

  const blockers: OnlineForm150Blocker[] = [];
  const block = (cond: boolean, code: OnlineForm150Blocker["code"], instructionRef: string, message: string) => {
    if (cond) blockers.push({ code, severity: "P0", instructionRef, message });
  };
  block(
    !report.entity.entityIdOrEin.trim(),
    "form150.missing_ein",
    "ITA Circular 04/2026 & Online Form 150 Step 2",
    `Foreign tax identification number (US EIN) is missing for "${report.entity.name}" — mandatory field in the online Form 150 wizard.`,
  );
  block(
    report.israeliTaxClassification.ilTreatment === "unresolved",
    "form150.unresolved_il_treatment",
    "ITA Circular 5/2004 & Online Form 150 Step 3",
    `Israeli tax classification for "${report.entity.name}" is UNRESOLVED — affirmatively elect Circular 5/2004 look-through transparency or opaque company status before transmitting Form 150.`,
  );
  block(
    isFirstYearReporting && !hasArticles,
    "form150.year1_missing_articles_of_organization",
    ITEM4_REF,
    `Year-1 Form 150 Attachment Missing: Wyoming Articles of Organization (תעודת התאגדות) PDF for "${report.entity.name}" MUST be attached in the first year of reporting.`,
  );
  block(
    isFirstYearReporting && !hasSignedOa,
    "form150.year1_unsigned_or_missing_operating_agreement",
    ITEM4_REF,
    `Year-1 Form 150 Attachment Missing/Unsigned: Signed Single-Member Operating Agreement (תקנון / הסכם הפעלה חתום) PDF for "${report.entity.name}" MUST be executed and attached in Year 1!`,
  );

  const instructionItem4Compliant = !isFirstYearReporting || (hasArticles && hasSignedOa);
  const sivugMasYisrael: OnlineForm150SchemaPayload["emtzaeiShlitaVeShkifut"]["sivugMasYisrael"] =
    report.israeliTaxClassification.ilTreatment === "transparent"
      ? "שקוף (חוזר 5/2004)"
      : report.israeliTaxClassification.ilTreatment === "company"
        ? "אטום (חברה)"
        : "טרם הוכרע";

  const { owner, entity, meansOfControl: mc, cfc75B, fpc75B1, financials: fin } = report;
  const wizardSteps: OnlineForm150WizardStep[] = [
    {
      step: 1,
      titleHe: "שלב 1: פרטי הנישום ושנת המס",
      titleEn: "Step 1: Taxpayer Details & Tax Year",
      fields: {
        portalPath: ONLINE_FORM_150_WIZARD_PATH_HE,
        taxYear: report.taxYear,
        taxpayerId: owner.taxpayerId,
        taxpayerName: owner.name,
        isIsraeliResident: owner.residence === "il",
      },
    },
    {
      step: 2,
      titleHe: "שלב 2: פרטי חבר בני האדם תושב החוץ",
      titleEn: "Step 2: Foreign Entity Identification",
      fields: {
        entityLegalName: entity.name,
        countryOfIncorporation: entity.country,
        foreignTaxIdEin: entity.entityIdOrEin,
        stateRegistryFilingId: input.stateRegistryFilingId ?? null,
        formationDate: entity.formationDate,
        legalForm: "LLC",
        isPubliclyTraded: entity.isPubliclyTraded,
      },
    },
    {
      step: 3,
      titleHe: "שלב 3: שיעורי החזקה באמצעי שליטה ושקיפות מיסויית",
      titleEn: "Step 3: Means of Control & Tax Transparency Status",
      fields: {
        ownershipPct: mc.ownershipPct,
        votingRightsPct: mc.votingRightsPct,
        capitalRightsPct: mc.capitalRightsPct,
        totalIsraeliResidentOwnershipPct: mc.totalIsraeliResidentOwnershipPct,
        foreignJurisdictionTaxStatusHe: usTaxStatusLabelHe,
        circular5_2004LookThroughElected: report.israeliTaxClassification.circular5_2004Elected,
        israeliTaxClassificationHe: sivugMasYisrael,
      },
    },
    {
      step: 4,
      titleHe: 'שלב 4: הצהרות חנ"ז (75ב), חמי"ז (75ב1), שליטה וניהול ונתונים כספיים',
      titleEn: "Step 4: CFC (§75B), FPC (§75B1), Management & Control, and Financials",
      fields: {
        isCfcChanaz75B: cfc75B.isCfc,
        passiveIncomeRatioPct: r2(cfc75B.passiveIncomeRatio * 100),
        isFpcChamiz75B1: fpc75B1.isFpc,
        specialProfessionRatioPct: r2(fpc75B1.specialProfessionRatio * 100),
        managementAndControlRisk: report.managementAndControl.risk,
        currency: fin.currency,
        grossRevenueNative: fin.grossRevenueNative,
        expensesNative: fin.expensesNative,
        netProfitNative: fin.netProfitNative,
        netProfitIls: intIls(fin.netProfitIls),
      },
    },
    {
      step: 5,
      titleHe: "שלב 5: צרופות חובה (סעיף 4 לדברי ההסבר) ושידור מקוון",
      titleEn: "Step 5: Mandatory Charter Attachments (Instruction Item 4) & Submission",
      fields: {
        isFirstYearReporting,
        articlesOfOrganizationAttached: hasArticles,
        signedOperatingAgreementAttached: hasSignedOa,
        instructionItem4Compliant,
        readyToTransmit: blockers.length === 0,
      },
    },
  ];

  const schemaPayload: OnlineForm150SchemaPayload = {
    schemaName: ONLINE_FORM_150_SCHEMA_NAME,
    schemaVersion: "2025.07-circular-04-2026",
    circular: FORM_150_CIRCULAR,
    portalPathHe: ONLINE_FORM_150_WIZARD_PATH_HE,
    shnatMas: report.taxYear,
    pirteiNishom: { misparZehut: owner.taxpayerId, shemMale: owner.name, toshavYisrael: owner.residence === "il" },
    pirteiCheverBneiAdamZar: {
      shemTaagid: entity.name,
      medinatHitagdut: entity.country,
      misparZihuyZarEin: entity.entityIdOrEin,
      misparRishumMedina: input.stateRegistryFilingId ?? null,
      taarichHitagdut: entity.formationDate,
      sugTaagid: "LLC",
      nascharBaBursa: entity.isPubliclyTraded,
    },
    emtzaeiShlitaVeShkifut: {
      shiurHachzakaHonPct: mc.capitalRightsPct,
      shiurZchuyotHatzbaaPct: mc.votingRightsPct,
      shiurZchuyotRevachPct: mc.ownershipPct,
      shiurHachzakaToshveiYisraelPct: mc.totalIsraeliResidentOwnershipPct,
      statusMasMedinatChutzHe: usTaxStatusLabelHe,
      shakufBeMedinatChutz: isTransparentAbroad,
      bchiratChozar5_2004ShkifutYisrael: report.israeliTaxClassification.circular5_2004Elected,
      sivugMasYisrael,
    },
    hatzharotChanazChamiz: {
      chanaz75B: cfc75B.isCfc,
      shiurHachnasaPasivitPct: r2(cfc75B.passiveIncomeRatio * 100),
      shiurMasZarEfektiviPct: r2(cfc75B.effectiveForeignTaxRate * 100),
      dividendRaayoniChanazIls: intIls(cfc75B.deemedDividendIls),
      chamiz75B1: fpc75B1.isFpc,
      shiurMishlachYadMeyuchadPct: r2(fpc75B1.specialProfessionRatio * 100),
      revachMeyuchasChamizIls: intIls(fpc75B1.attributableProfitIls),
      shlitaVeNihulStatus: report.managementAndControl.risk,
      revachNakiMatbeaZar: fin.netProfitNative,
      matbeaZar: fin.currency,
      revachNakiIls: intIls(fin.netProfitIls),
    },
    tzrufotShanaRishona: {
      shanaRishonaShelDivuach: isFirstYearReporting,
      teudatHitagdutArticlesPdf: hasArticles,
      heskemHafaalaChatumOperatingAgreementPdf: hasSignedOa,
    },
  };

  const markdown =
    [
      `# ITA Online Form 150 5-Step Wizard Guide (${report.taxYear})`,
      "",
      `- **Navigation:** \`${ONLINE_FORM_150_WIZARD_PATH_HE}\` (${FORM_150_CIRCULAR})`,
      `- **Entity:** ${entity.name} (${entity.country}, EIN: \`${entity.entityIdOrEin || "MISSING"}\`)`,
      `- **Foreign Tax Status:** \`${usTaxStatusLabelHe}\` | **Israeli Status:** \`${sivugMasYisrael}\``,
      `- **CFC (חנ"ז §75B):** \`${cfc75B.isCfc ? "כן" : "לא"}\` | **FPC (חמי"ז §75B1):** \`${fpc75B1.isFpc ? "כן" : "לא"}\``,
      `- **Year-1 Instruction Item 4 Charter Docs:** Articles PDF = \`${hasArticles}\`, Signed Operating Agreement PDF = \`${hasSignedOa}\``,
      `- **Ready to Transmit:** \`${blockers.length === 0 ? "YES" : "NO"}\``,
      ...(blockers.length ? ["", "## Blockers", ...blockers.map((b) => `- **[${b.severity}] \`${b.code}\`** (${b.instructionRef}): ${b.message}`)] : []),
    ].join("\n") + "\n";

  return {
    form: "150",
    circular: FORM_150_CIRCULAR,
    sourceUrl: FORM_150_SOURCE_URL,
    portalPathHe: ONLINE_FORM_150_WIZARD_PATH_HE,
    schemaFileName: ONLINE_FORM_150_SCHEMA_NAME,
    taxYear: report.taxYear,
    usTaxStatusLabelHe,
    isFirstYearReporting,
    instructionItem4Compliant,
    readyToTransmit: blockers.length === 0,
    blockers,
    wizardSteps,
    schemaPayload,
    schemaJson: JSON.stringify(schemaPayload, null, 2),
    report,
    markdown,
  };
}

// ============================================================================
// 3. BITUACH LEUMI FORM 672 QUARTERLY WATCHDOG (`btl.gov.il/tikun.aspx`)
// ============================================================================

export const BTL_672_TIKUN_URL = "https://www.btl.gov.il/Insurance/National%20Insurance/type_list/Self_Employed/Pages/tikun.aspx";
export const BTL_PERSONAL_AREA_URL = "https://ps.btl.gov.il";
export const BTL_MIN_INCOME_CHANGE_RATIO = 0.1;
export const BTL_MAX_AMENDMENTS_PER_QUARTER = 1;
export const BTL_MAX_AMENDMENTS_PER_YEAR = 4;

export type BtlQuarter = 1 | 2 | 3 | 4;

export interface BtlQuarterlyCutoffCheckpoint {
  readonly quarter: BtlQuarter;
  readonly label: "Q1" | "Q2" | "Q3" | "Q4";
  readonly windowStart: string;
  readonly windowEnd: string;
  readonly alertDate: string;
  readonly amendmentUsedInQuarter: boolean;
  readonly amendedOnDate: string | null;
  readonly isCurrentQuarter: boolean;
  readonly alertActive: boolean;
  readonly purpose: string;
}

export interface Btl672ScheduleInput {
  readonly taxYear: number;
  readonly asOfDate: string;
  readonly declaredAnnualBaseIls: number;
  readonly projectedAnnualProfitIls: number;
  readonly rates: IlRates | IlTable;
  readonly amendmentsSubmittedDates?: readonly string[];
  readonly pureNiCashPaidYtdIls?: number;
  readonly healthCashPaidYtdIls?: number;
  readonly osekZair?: boolean;
  readonly selfEmployed?: boolean;
}

export interface Btl672ScheduleResult {
  readonly form: "672";
  readonly sourceUrl: string;
  readonly taxYear: number;
  readonly asOfDate: string;
  readonly currentQuarter: BtlQuarter;
  readonly amendmentsUsedCount: number;
  readonly maxAmendmentsPerYear: 4;
  readonly maxAmendmentsPerQuarter: 1;
  readonly throttledThisQuarter: boolean;
  readonly minRequiredChangeRatio: 0.1;
  readonly declaredAnnualBaseIls: number;
  readonly recalculatedAnnualBaseFromJan1Ils: number;
  readonly recommendedMonthlyBaseIls: number;
  readonly incomeChangeRatio: number;
  readonly incomeChangePct: number;
  readonly meets10PctThreshold: boolean;
  readonly canSubmitForm672Now: boolean;
  readonly nextEligibleSubmissionDate: string | null;
  readonly retroactiveRecalculation: {
    readonly retroactiveFromDate: string;
    readonly expectedAnnualPureNiIls: number;
    readonly expectedAnnualHealthIls: number;
    readonly expectedAnnualTotalDuesIls: number;
    readonly pureNiCashPaidYtdIls: number;
    readonly totalCashPaidYtdIls: number;
    readonly catchUpPureNiBeforeDec31Ils: number;
    readonly catchUpTotalBeforeDec31Ils: number;
    readonly box030DeductionAt52PctIfPaidByDec31Ils: number;
    readonly box030DeductionAtRiskIls: number;
    readonly mustPayCashByDate: string;
  };
  readonly preCutoffAlertFired: boolean;
  readonly activeAlertCheckpoint: BtlQuarterlyCutoffCheckpoint | null;
  readonly dec31CashCutoffUrgent: boolean;
  readonly quarterlySchedule: readonly BtlQuarterlyCutoffCheckpoint[];
  readonly annualCertificateExtractionGuide: {
    readonly portalUrl: string;
    readonly navigationPathHe: string;
    readonly estimatedSeconds: 30;
    readonly steps: readonly string[];
    readonly antiPostalTrapWarning: string;
  };
}

const quarterOfMonth = (month1Based: number): BtlQuarter => Math.min(4, Math.max(1, Math.ceil(month1Based / 3))) as BtlQuarter;

const QUARTER_SPECS: readonly [BtlQuarter, "Q1" | "Q2" | "Q3" | "Q4", string, string, string, string][] = [
  [1, "Q1", "01-01", "03-31", "03-20", "Pre-Q1 cutoff check (Mar 20): align Q1 BTL base if YTD run-rate shifted ≥10% before Q1 slot expires Mar 31."],
  [2, "Q2", "04-01", "06-30", "06-20", "Pre-Q2 cutoff check (Jun 20): mid-year retroactive Jan 1 recalibration before Q2 slot expires Jun 30."],
  [3, "Q3", "07-01", "09-30", "09-20", "Pre-Q3 cutoff check (Sep 20): Q3 launch/royalty surge recalibration before Q3 slot expires Sep 30."],
  [
    4,
    "Q4",
    "10-01",
    "12-31",
    "12-10",
    "CRITICAL Year-End Cash Cutoff (Dec 10): file final Q4 Form 672 and pay difference in cash BEFORE Dec 31 to lock in ITO §47A 52% Box 030 deduction!",
  ],
];

/**
 * Evaluates Bituach Leumi `Form 672` (`בקשה לתיקון מקדמות`) eligibility and quarterly watchdog schedule under `btl.gov.il/tikun.aspx`:
 *  - Strictly throttled to at most 1 amendment per calendar quarter (4x/year: Q1, Q2, Q3, Q4)
 *  - Requires ≥10% projected income change
 *  - Recalculates advances retroactively back to Jan 1
 *  - Fires pre-cutoff alerts on `Mar 20`, `Jun 20`, `Sep 20`, and `Dec 10` so cash payment clears before Dec 31 for `Box 030` (52% deduction)!
 */
export function evaluateBtl672Schedule(input: Btl672ScheduleInput): Btl672ScheduleResult {
  const { taxYear, asOfDate, rates: T } = input;
  const selfEmployed = input.selfEmployed ?? true;
  const osekZair = Boolean(input.osekZair);
  const month = Math.min(12, Math.max(1, +asOfDate.slice(5, 7) || 1));
  const currentQuarter = quarterOfMonth(month);

  const yearAmendments = [...(input.amendmentsSubmittedDates ?? [])].filter((d) => d.startsWith(`${taxYear}-`)).sort();
  const byQuarter = new Map<BtlQuarter, string[]>();
  for (const d of yearAmendments) {
    const q = quarterOfMonth(+d.slice(5, 7) || 1);
    (byQuarter.get(q) ?? byQuarter.set(q, []).get(q)!).push(d);
  }

  const fullRates = {
    ...T,
    blMinMonthly: T.blMinMonthly ?? 3442,
    blMaxMonthly: T.blMaxMonthly ?? 51910,
    blReducedMonthly: T.blReducedMonthly ?? 7703,
    blRateReduced: T.blRateReduced ?? 0.0447,
    blRateFull: T.blRateFull ?? 0.1283,
    healthRateReduced: T.healthRateReduced ?? 0.0323,
    healthRateFull: T.healthRateFull ?? 0.0517,
    blDeductPct: T.blDeductPct ?? 0.52,
  } as IlRates;

  const redAnnual = fullRates.blReducedMonthly * 12;
  const clampedDeclared = Math.min(
    Math.max(Math.max(0, input.declaredAnnualBaseIls), selfEmployed ? fullRates.blMinMonthly * 12 : 0),
    fullRates.blMaxMonthly * 12,
  );
  const expectedAnnualBase = blBaseOf(Math.max(0, input.projectedAnnualProfitIls), fullRates, selfEmployed, !osekZair);
  const refBase = input.declaredAnnualBaseIls > 0 ? input.declaredAnnualBaseIls : clampedDeclared;

  const incomeChangeRatio = refBase > 0 ? Math.abs(expectedAnnualBase - refBase) / refBase : expectedAnnualBase > 0 ? 1 : 0;
  const meets10PctThreshold = incomeChangeRatio >= BTL_MIN_INCOME_CHANGE_RATIO - 1e-9;

  const pureNiOn = (base: number) =>
    bands(base, [
      [redAnnual, fullRates.blRateReduced],
      [null, fullRates.blRateFull],
    ]);
  const healthOn = (base: number) =>
    bands(base, [
      [redAnnual, fullRates.healthRateReduced],
      [null, fullRates.healthRateFull],
    ]);

  const expectedPureNi = r2(pureNiOn(expectedAnnualBase));
  const expectedHealth = r2(healthOn(expectedAnnualBase));
  const expectedTotalDues = intIls(expectedPureNi + expectedHealth);

  const frac = Math.max(0, month - 1) / 12;
  const pureNiPaidYtd = r2(input.pureNiCashPaidYtdIls ?? r2(pureNiOn(clampedDeclared)) * frac);
  const totalPaidYtd = r2(pureNiPaidYtd + r2(input.healthCashPaidYtdIls ?? r2(healthOn(clampedDeclared)) * frac));
  const catchUpPureNi = r2(Math.max(0, expectedPureNi - pureNiPaidYtd));

  const withinYear = asOfDate >= `${taxYear}-01-01` && asOfDate <= `${taxYear}-12-31`;
  const quarterlySchedule: BtlQuarterlyCutoffCheckpoint[] = QUARTER_SPECS.map(([q, label, start, end, alert, purpose]) => {
    const usedDates = byQuarter.get(q) ?? [];
    const used = usedDates.length >= BTL_MAX_AMENDMENTS_PER_QUARTER;
    const windowStart = `${taxYear}-${start}`;
    const windowEnd = `${taxYear}-${end}`;
    const alertDate = `${taxYear}-${alert}`;
    return {
      quarter: q,
      label,
      windowStart,
      windowEnd,
      alertDate,
      amendmentUsedInQuarter: used,
      amendedOnDate: usedDates[0] ?? null,
      isCurrentQuarter: withinYear && currentQuarter === q,
      alertActive: withinYear && asOfDate >= alertDate && asOfDate <= windowEnd && !used && meets10PctThreshold,
      purpose,
    };
  });

  const throttledThisQuarter = withinYear && (byQuarter.get(currentQuarter)?.length ?? 0) >= BTL_MAX_AMENDMENTS_PER_QUARTER;
  const totalUsed = yearAmendments.length;
  const canSubmitForm672Now = withinYear && !throttledThisQuarter && totalUsed < BTL_MAX_AMENDMENTS_PER_YEAR && meets10PctThreshold;
  const nextEligibleSubmissionDate =
    withinYear && meets10PctThreshold
      ? canSubmitForm672Now
        ? asOfDate
        : throttledThisQuarter && currentQuarter < 4 && totalUsed < BTL_MAX_AMENDMENTS_PER_YEAR
          ? `${taxYear}-${QUARTER_SPECS[currentQuarter]![2]}`
          : null
      : null;

  const activeAlertCheckpoint = quarterlySchedule.find((c) => c.alertActive) ?? null;

  return {
    form: "672",
    sourceUrl: BTL_672_TIKUN_URL,
    taxYear,
    asOfDate,
    currentQuarter,
    amendmentsUsedCount: totalUsed,
    maxAmendmentsPerYear: BTL_MAX_AMENDMENTS_PER_YEAR,
    maxAmendmentsPerQuarter: BTL_MAX_AMENDMENTS_PER_QUARTER,
    throttledThisQuarter,
    minRequiredChangeRatio: BTL_MIN_INCOME_CHANGE_RATIO,
    declaredAnnualBaseIls: r2(Math.max(0, input.declaredAnnualBaseIls)),
    recalculatedAnnualBaseFromJan1Ils: r2(expectedAnnualBase),
    recommendedMonthlyBaseIls: intIls(expectedAnnualBase / 12),
    incomeChangeRatio: Math.round(incomeChangeRatio * 10000) / 10000,
    incomeChangePct: r2(incomeChangeRatio * 100),
    meets10PctThreshold,
    canSubmitForm672Now,
    nextEligibleSubmissionDate,
    retroactiveRecalculation: {
      retroactiveFromDate: `${taxYear}-01-01`,
      expectedAnnualPureNiIls: intIls(expectedPureNi),
      expectedAnnualHealthIls: intIls(expectedHealth),
      expectedAnnualTotalDuesIls: expectedTotalDues,
      pureNiCashPaidYtdIls: intIls(pureNiPaidYtd),
      totalCashPaidYtdIls: intIls(totalPaidYtd),
      catchUpPureNiBeforeDec31Ils: intIls(catchUpPureNi),
      catchUpTotalBeforeDec31Ils: intIls(Math.max(0, expectedTotalDues - totalPaidYtd)),
      box030DeductionAt52PctIfPaidByDec31Ils: osekZair ? 0 : intIls(expectedPureNi * fullRates.blDeductPct),
      box030DeductionAtRiskIls: osekZair ? 0 : intIls(catchUpPureNi * fullRates.blDeductPct),
      mustPayCashByDate: `${taxYear}-12-31`,
    },
    preCutoffAlertFired: activeAlertCheckpoint !== null,
    activeAlertCheckpoint,
    dec31CashCutoffUrgent: withinYear && currentQuarter === 4 && catchUpPureNi > 0 && meets10PctThreshold,
    quarterlySchedule,
    annualCertificateExtractionGuide: {
      portalUrl: BTL_PERSONAL_AREA_URL,
      navigationPathHe: "ps.btl.gov.il → הזדהות ממשלתית → אישורים → אישור שנתי למס הכנסה",
      estimatedSeconds: 30,
      steps: [
        "1. Open https://ps.btl.gov.il and sign in via Gov.il / OTP (אזור אישי ביטוח לאומי).",
        "2. Click 'אישורים' (Certificates) in the top/side menu -> select 'אישור שנתי למס הכנסה' (Annual Certificate for Income Tax).",
        "3. Select the tax year and download the instant signed PDF (takes ~30 seconds) — enter ONLY pure National Insurance paid into Form 1301 Box 030.",
      ],
      antiPostalTrapWarning:
        "NEVER use BTL's legacy unauthenticated public certificate request page — it triggers physical postal mail to your street address weeks later instead of an instant PDF!",
    },
  };
}

// ============================================================================
// 4. YEAR-ROUND ITA SELF-SERVICE GUIDES (`buildItaSelfServiceActions`)
// ============================================================================

export const ITA_ADVANCED_INQUIRIES_URL = "https://secapp.taxes.gov.il/srpniot/";
export const ITA_GMISHURIM_URL = "https://www.gov.il/he/service/itc-gmishurim";
export const PCN874_INDIVIDUAL_DEFERRAL_EFFECTIVE_DATE = "2028-01-01";
export const PCN874_INDIVIDUAL_DEFERRAL_ANNOUNCEMENT_DATE = "2026-10-25";

export interface ItaSelfServiceInput {
  readonly taxYear: number;
  readonly asOfDate?: string;
  readonly incomeTaxFileType?: number | string;
  readonly assessingOffice?: string;
  readonly hasForeignLlc?: boolean;
  readonly vatStatus: "osek-patur" | "osek-murshe";
  readonly osekPaturCeilingIls?: number;
  readonly annualTurnoverExclVatIls: number;
  readonly annualTurnoverInclVatIls?: number;
  readonly pctInputsUpTo5000Ils?: number;
  readonly currentMekadmotRatePct?: number;
  readonly projectedFinalAnnualTaxIls?: number;
  readonly withholdingCertRenewedPastMarch31?: boolean;
}

export interface ItaSelfServicePlaybook {
  readonly taxYear: number;
  readonly asOfDate: string;
  readonly type44ExitGuide: {
    readonly actionRequired: boolean;
    readonly currentFileType: string;
    readonly targetAssessingOffice: string;
    readonly portalSystemHe: "מערכת פניות הציבור המתקדמת";
    readonly retiredLegacySystemHe: 'מפ"ל';
    readonly portalUrl: string;
    readonly reason: string;
    readonly requestSubjectHe: string;
    readonly requestBodyHe: string;
  };
  readonly march5WithholdingRenewalCheck: {
    readonly directive: "ITA Execution Directive 01/2025 (הוראת ביצוע 01/2025)";
    readonly preCheckDate: string;
    readonly statutoryExpiryDate: string;
    readonly verificationUrl: string;
    readonly fallbackForm: "2542";
    readonly alertActive: boolean;
    readonly instructions: readonly string[];
  };
  readonly form2216AMekadmotSafety: {
    readonly form: "2216A";
    readonly currentRatePct: number;
    readonly currentProjectedAdvancesIls: number;
    readonly projectedFinalTaxIls: number;
    readonly safeFloorAdvancesIls: number;
    readonly recommendedSafeRatePct: number;
    readonly safeToReduce: boolean;
    readonly interestAndLinkagePenaltyRule: string;
    readonly recommendation: string;
  };
  readonly vatAndPcn874Playbook: {
    readonly vatStatus: "osek-patur" | "osek-murshe";
    readonly filingCadence: "annual_jan_31" | "bimonthly_19th" | "monthly_19th";
    readonly nextPrimaryRule: string;
    readonly paturDeclarationDueDate: string | null;
    readonly paturCeilingIls: number;
    readonly paturCeilingExceeded: boolean;
    readonly pcn874Deferral: {
      readonly announcementDate: typeof PCN874_INDIVIDUAL_DEFERRAL_ANNOUNCEMENT_DATE;
      readonly postponedUntil: typeof PCN874_INDIVIDUAL_DEFERRAL_EFFECTIVE_DATE;
      readonly turnoverThresholdIls: 500_000;
      readonly maxSmallInputInvoiceIls: 5_000;
      readonly minSmallInputsSharePct: 90;
      readonly actualSmallInputsSharePct: number;
      readonly qualifiesForOct2026Deferral: boolean;
      readonly pcn874MandatoryNow: boolean;
      readonly explanation: string;
    };
  };
}

/**
 * Generates year-round ITA self-service operational playbooks:
 *  (a) Exiting File Type 44 via `מערכת פניות הציבור המתקדמת` (which replaced `מפ"ל`) to Assessing Office 26 Rehovot
 *  (b) March 5 check for automatic March 31 renewal of `אישור ניהול ספרים` & `פטור מניכוי מס במקור` (`Directive 01/2025`, `itc-gmishurim` / `Form 2542`)
 *  (c) `Form 2216A` Mekadmot reduction safety check (preventing 4% real interest + CPI linkage)
 *  (d) Osek Patur Jan 31 declaration vs Osek Murshe bi-monthly 19th filing + Oct 25, 2026 `PCN874` deferral to Jan 1, 2028!
 */
export function buildItaSelfServiceActions(input: ItaSelfServiceInput): ItaSelfServicePlaybook {
  const { taxYear, vatStatus } = input;
  const asOf = input.asOfDate ?? `${taxYear}-03-05`;
  const fileTypeStr = String(input.incomeTaxFileType ?? "44");
  const office = input.assessingOffice ?? "פקיד שומה 26 רחובות (חוליה 01)";
  const paturCeiling = input.osekPaturCeilingIls ?? 122_833;
  const turnoverExcl = Math.max(0, input.annualTurnoverExclVatIls);
  const mustExitType44 = fileTypeStr === "44" && ((input.hasForeignLlc ?? true) || turnoverExcl > paturCeiling);

  const preCheckDate = `${taxYear}-03-05`;
  const expiryDate = `${taxYear}-03-31`;
  const curRate = Math.max(0, input.currentMekadmotRatePct ?? 0);
  const curProjectedAdvances = intIls((turnoverExcl * curRate) / 100);
  const projectedFinalTax = intIls(Math.max(0, input.projectedFinalAnnualTaxIls ?? 0));
  const safeFloorAdvances = projectedFinalTax === 0 ? 0 : intIls(Math.ceil(projectedFinalTax * 1.1));
  const recommendedSafeRate = projectedFinalTax === 0 ? 0 : turnoverExcl > 0 ? r2((safeFloorAdvances / turnoverExcl) * 100) : curRate;
  const safeToReduce = curProjectedAdvances > safeFloorAdvances;

  const smallInputsPct = Math.min(100, Math.max(0, input.pctInputsUpTo5000Ils ?? 100));
  const before2028 = taxYear < 2028 && asOf < PCN874_INDIVIDUAL_DEFERRAL_EFFECTIVE_DATE;
  const isMurshe = vatStatus === "osek-murshe";
  const qualifiesForOct2026Deferral = isMurshe && before2028 && turnoverExcl > 500_000 && turnoverExcl <= 2_500_000 && smallInputsPct >= 90;
  const pcn874MandatoryNow = isMurshe && (turnoverExcl > 2_500_000 || (turnoverExcl > 500_000 && (!before2028 || smallInputsPct < 90)));

  return {
    taxYear,
    asOfDate: asOf,
    type44ExitGuide: {
      actionRequired: mustExitType44,
      currentFileType: fileTypeStr,
      targetAssessingOffice: office,
      portalSystemHe: "מערכת פניות הציבור המתקדמת",
      retiredLegacySystemHe: 'מפ"ל',
      portalUrl: ITA_ADVANCED_INQUIRIES_URL,
      reason: mustExitType44
        ? "File Type 44 ('עסק קטן שאינו חייב בהגשת דוח' / Osek Zair) is statutorily incompatible with holding a foreign LLC (ITO §87D(a)(2) & §131(a)(5B)) or exceeding the Osek Zair ceiling; must convert to a regular annual-filing self-employed file so 'הזנת דו\"ח שנתי מלא ליחיד' (Form 1301 + Form 150) opens cleanly."
        : "File type does not currently block Form 1301 full-online filing.",
      requestSubjectHe: `בקשה לשינוי סיווג תיק מס הכנסה מסוג 44 לתיק עצמאי רגיל החייב בדוח שנתי — ${office}`,
      requestBodyHe:
        `לכבוד ${office},\n` +
        `אבקש לעדכן את סיווג תיק מס ההכנסה שלי מסוג תיק 44 (עסק זעיר שאינו חייב בהגשת דוח) לתיק עצמאי רגיל החייב בהגשת דוח שנתי מלא (טופס 1301 מקוון מלא + טופס 150) החל משנת המס ${taxYear}, עקב החזקה ב-100% ב-LLC שקופה בארה"ב (סעיפים 87ד(א)(2) ו-131(א)(5ב) לפקודה).\n` +
        `בברכה.`,
    },
    march5WithholdingRenewalCheck: {
      directive: "ITA Execution Directive 01/2025 (הוראת ביצוע 01/2025)",
      preCheckDate,
      statutoryExpiryDate: expiryDate,
      verificationUrl: ITA_GMISHURIM_URL,
      fallbackForm: "2542",
      alertActive: !input.withholdingCertRenewedPastMarch31 && asOf >= preCheckDate && asOf <= expiryDate,
      instructions: [
        `1. On ${preCheckDate} (ahead of the March 31 nationwide expiry), open ${ITA_GMISHURIM_URL} ('אישורי ניכוי מס במקור וניהול ספרים').`,
        `2. Under ITA Directive 01/2025, compliant files receive automatic renewal through ${taxYear + 1}-03-31 in early March — download both 'אישור ניהול ספרים' and 'פטור מלא מניכוי מס במקור'.`,
        "3. If auto-renewal did not trigger (e.g., open filing flag), submit online Form 2542 via 'מערכת פניות הציבור המתקדמת' immediately before March 31 so clients/gateways never withhold 20%–30% on April 1.",
      ],
    },
    form2216AMekadmotSafety: {
      form: "2216A",
      currentRatePct: curRate,
      currentProjectedAdvancesIls: curProjectedAdvances,
      projectedFinalTaxIls: projectedFinalTax,
      safeFloorAdvancesIls: safeFloorAdvances,
      recommendedSafeRatePct: recommendedSafeRate,
      safeToReduce,
      interestAndLinkagePenaltyRule:
        "ITO §190(a)(1): Unjustified Mekadmot reduction via Form 2216A below final assessed tax incurs non-deductible 4% real annual interest + full CPI linkage ('ריבית 4% צמודה למדד') retroactively!",
      recommendation:
        projectedFinalTax === 0
          ? "Projected final tax after resident/soldier credit points is ₪0 — safe to reduce Mekadmot to 0% via online Form 2216A (re-check immediately if profit rises above credit-point shield)."
          : safeToReduce
            ? `Safe to reduce Mekadmot via Form 2216A from ${curRate}% (${ils(curProjectedAdvances)}) down to ${recommendedSafeRate}% (${ils(safeFloorAdvances)}, keeping a 10% safety buffer over projected ${ils(projectedFinalTax)} tax).`
            : `DO NOT reduce Mekadmot via Form 2216A: current advances (${ils(curProjectedAdvances)}) do not exceed the 110% safety floor (${ils(safeFloorAdvances)}); reducing risks 4% real interest + CPI linkage.`,
    },
    vatAndPcn874Playbook: {
      vatStatus,
      filingCadence: !isMurshe ? "annual_jan_31" : turnoverExcl > 1_500_000 ? "monthly_19th" : "bimonthly_19th",
      nextPrimaryRule: !isMurshe
        ? `Submit annual Osek Patur exempt-turnover declaration ('הצהרת עוסק פטור') online between Jan 1 and ${taxYear + 1}-01-31 (2026 ceiling: ${ils(paturCeiling)}; zero-rated exports under VAT Law §30(a)(5) count toward the ceiling!).`
        : `Submit periodic online VAT return & payment by the 19th of the month following each ${turnoverExcl > 1_500_000 ? "monthly" : "bi-monthly"} period (15th if paper/unpaid online).`,
      paturDeclarationDueDate: !isMurshe ? `${taxYear + 1}-01-31` : null,
      paturCeilingIls: paturCeiling,
      paturCeilingExceeded: !isMurshe && turnoverExcl > paturCeiling,
      pcn874Deferral: {
        announcementDate: PCN874_INDIVIDUAL_DEFERRAL_ANNOUNCEMENT_DATE,
        postponedUntil: PCN874_INDIVIDUAL_DEFERRAL_EFFECTIVE_DATE,
        turnoverThresholdIls: 500_000,
        maxSmallInputInvoiceIls: 5_000,
        minSmallInputsSharePct: 90,
        actualSmallInputsSharePct: smallInputsPct,
        qualifiesForOct2026Deferral,
        pcn874MandatoryNow,
        explanation: !isMurshe
          ? "Osek Patur never files PCN874 (annual exempt-turnover declaration due Jan 31 only)."
          : qualifiesForOct2026Deferral
            ? `EXEMPT FROM MANDATORY PCN874 UNTIL 2028-01-01: Under the Oct 25, 2026 ITA deferral, sole proprietors exceeding ₪500,000 turnover whose input invoices ≤₪5,000 represent ≥90% of inputs (${smallInputsPct}% actual) are postponed from mandatory PCN874 until January 1, 2028!`
            : pcn874MandatoryNow
              ? "Mandatory detailed PCN874 VAT filing applies (individual turnover >₪2.5M, or >₪500k on/after 2028-01-01 or with <90% small inputs ≤₪5,000)."
              : "Standard summary periodic VAT filing applies (turnover ≤₪500,000); PCN874 not required.",
      },
    },
  };
}

// ============================================================================
// 5. THIRD-PARTY "BRING A CPA LETTER" SUBSTITUTION & MORTGAGE ONE-PAGER
// ============================================================================

export interface IncomeVerificationInput {
  readonly taxpayerNameEn: string;
  readonly taxpayerNameHe?: string;
  readonly israeliId: string;
  readonly assessingOffice?: string;
  readonly vatFileNumber?: string;
  readonly vatStatus?: "osek-patur" | "osek-murshe";
  readonly businessActivityEn?: string;
  readonly businessActivityHe?: string;
  readonly usLlc?: {
    readonly legalName: string;
    readonly wyomingFilingId: string;
    readonly ein?: string;
    readonly formedDate: string;
    readonly bankDescription?: string;
    readonly hasArticlesOfOrganization: boolean;
    readonly hasSignedOperatingAgreement: boolean;
    readonly irs5472FaxSha256?: string | null;
    readonly itaForm150Confirmation?: string | null;
  };
  readonly priorAssessmentSection00?: {
    readonly taxYear: number;
    readonly taxableIncomeIls: number;
    readonly finalTaxIls: number;
    readonly issuedDate?: string;
  };
  readonly hasBtlStatusAndAnnualCert?: boolean;
  readonly hasVatAnnualReceiptOrReturns?: boolean;
  readonly hasWithholdingAndBookkeepingCert?: boolean;
  readonly interimPeriod: {
    readonly fromDate: string;
    readonly toDate: string;
    readonly monthsCovered: number;
    readonly domesticGrossTurnoverExclVatIls: number;
    readonly foreignTransparentGrossRevenueIls: number;
    readonly deductibleOperatingExpensesIls: number;
    readonly estimatedBtlAndHealthIls: number;
    readonly estimatedIncomeTaxAfterCreditsIls: number;
  };
}

export interface DossierProofRecord {
  readonly index: number;
  readonly code: string;
  readonly titleHe: string;
  readonly titleEn: string;
  readonly authority: string;
  readonly ready: boolean;
  readonly satisfiesCounterparties: readonly string[];
  readonly referenceDetail: string;
}

export interface Boi451MortgageWorksheet {
  readonly directive: "Bank of Israel Proper Conduct of Banking Business Directive 451 (הוראת ניהול בנקאי תקין 451)";
  readonly compatibleBanks: readonly ["Bank Leumi (בנק לאומי)", "Bank Hapoalim (בנק הפועלים)", "Mizrahi-Tefahot (מזרחי-טפחות)"];
  readonly spotSignOffFeeEstimateIls: readonly [300, 500];
  readonly spotSignOffMinutesEstimate: 15;
  readonly periodFrom: string;
  readonly periodTo: string;
  readonly monthsCovered: number;
  readonly domesticGrossTurnoverIls: number;
  readonly foreignTransparentRevenueIls: number;
  readonly totalGrossRevenueIls: number;
  readonly deductibleExpensesIls: number;
  readonly preTaxOperatingNetProfitIls: number;
  readonly estimatedBtlAndHealthIls: number;
  readonly estimatedIncomeTaxIls: number;
  readonly netDisposablePeriodIncomeIls: number;
  readonly monthlyAveragePreTaxProfitIls: number;
  readonly monthlyAverageNetDisposableIncomeIls: number;
  readonly markdownWorksheet: string;
}

export interface IncomeVerificationResult {
  readonly dossierReadyForBankAmlAndLandlords: boolean;
  readonly proofs: readonly DossierProofRecord[];
  readonly amlSourceOfFundsNarrativeEn: string;
  readonly amlSourceOfFundsNarrativeHe: string;
  readonly dossierMarkdown: string;
  readonly mortgageWorksheet: Boi451MortgageWorksheet;
}

const mkProof = (
  index: number,
  code: string,
  titleHe: string,
  titleEn: string,
  authority: string,
  ready: boolean,
  satisfiesCounterparties: readonly string[],
  referenceDetail: string,
): DossierProofRecord => ({ index, code, titleHe, titleEn, authority, ready, satisfiesCounterparties, referenceDetail });

/**
 * Builds:
 *  (1) Bilingual Zero-CPA Official Income & AML Verification Dossier (substituting "bring a CPA letter" for landlords, consulates,
 *      and Israeli commercial bank FX/AML compliance desks receiving USD wires from Mercury Checking), and
 *  (2) Pre-Filled 1-Page Interim Net-Income Worksheet matching Bank Leumi / Hapoalim / Mizrahi-Tefahot mortgage templates (BoI Directive 451)
 *      for 15-minute ₪300–₪500 spot sign-off if a mid-year mortgage ever requires an external stamp.
 */
export function buildIncomeVerificationDossier(input: IncomeVerificationInput): IncomeVerificationResult {
  const llc = input.usLlc;
  const office = input.assessingOffice ?? "Assessing Office 26 Rehovot (פקיד שומה 26 רחובות)";
  const nameHe = input.taxpayerNameHe ?? input.taxpayerNameEn;
  const activityEn = input.businessActivityEn ?? "Software Engineering (SaaS / DSP Plugins) & Music Production";
  const activityHe = input.businessActivityHe ?? "פיתוח תוכנה (תוספי אודיו ו-SaaS) והפקת מוזיקה";
  const s00 = input.priorAssessmentSection00;

  const proofs: DossierProofRecord[] = [
    mkProof(
      1,
      "ita_section_00_assessment",
      "הודעה על שומת מס הכנסה (סעיף 00) / אישור הגשת דו״ח שנתי מקוון 1301",
      "Official ITA Section 00 Income Tax Assessment / Form 1301 Digital Filing Receipt",
      `Israel Tax Authority — ${office}`,
      Boolean(s00),
      ["Landlords", "Consulates", "Bank Credit / AML", "Mortgage Prior-Year Proof"],
      s00
        ? `Tax Year ${s00.taxYear} Section 00 Assessment — Taxable Income ${ils(s00.taxableIncomeIls)}, Tax Assessed ${ils(s00.finalTaxIls)}`
        : "Pending ITA Section 00 assessment upload",
    ),
    mkProof(
      2,
      "btl_status_and_annual_cert",
      "אישור מעמד עצמאי + אישור שנתי למס הכנסה מהמוסד לביטוח לאומי",
      "Bituach Leumi Self-Employed Status & Annual Contributions Certificate",
      "National Insurance Institute of Israel (ps.btl.gov.il)",
      Boolean(input.hasBtlStatusAndAnnualCert),
      ["Landlords", "Consulates", "Mortgage Underwriters"],
      "Official government confirmation of active self-employed registration and insured income base.",
    ),
    mkProof(
      3,
      "vat_turnover_and_gmishurim",
      "תעודת עוסק + אישור הצהרת מחזור מע״מ + אישור ניהול ספרים ופטור מניכוי מס במקור",
      "VAT Registration, Annual Turnover Receipt & Bookkeeping / Withholding Exemption Certificates",
      "Israel Tax Authority — VAT & itc-gmishurim",
      Boolean(input.hasVatAnnualReceiptOrReturns && (input.hasWithholdingAndBookkeepingCert ?? true)),
      ["Landlords", "B2B Clients", "Israeli Bank Business Compliance"],
      `VAT File ${input.vatFileNumber ?? input.israeliId} (${input.vatStatus ?? "osek-patur"})`,
    ),
    mkProof(
      4,
      "wyoming_llc_charter_and_oa",
      "תעודת התאגדות מרשם החברות בויומינג + הסכם הפעלה חתום (בעלות יחיד 100%)",
      "Wyoming SOS Articles of Organization + Signed Single-Member Operating Agreement (100% Sole Owner)",
      "Wyoming Secretary of State",
      llc ? llc.hasArticlesOfOrganization && llc.hasSignedOperatingAgreement : true,
      ["Israeli Bank FX / AML Wire Desk", "ITA Form 150 Instruction Item 4", "IRS §6038A"],
      llc
        ? `${llc.legalName} — Wyoming Filing ID ${llc.wyomingFilingId} (Formed ${llc.formedDate}${llc.ein ? `, EIN ${llc.ein}` : ""})`
        : "Domestic-only structure (no US LLC)",
    ),
    mkProof(
      5,
      "irs_form_5472_fax_receipt",
      "אישור שידור קריפטוגרפי (SHA-256) של טופס IRS 5472 + 1120 Pro-Forma",
      "IRS Form 5472 + Pro-Forma Form 1120 Cryptographic Transmission Receipt",
      "United States Internal Revenue Service (Ogden, UT — Fax 855-887-7737)",
      llc ? Boolean(llc.irs5472FaxSha256) : true,
      ["Israeli Bank FX / AML Wire Desk", "IRS Examination Defense"],
      llc?.irs5472FaxSha256
        ? `Sealed PDF SHA-256: ${llc.irs5472FaxSha256}`
        : llc
          ? "Pending first annual Form 5472 filing (due April 15 following tax year)"
          : "N/A",
    ),
    mkProof(
      6,
      "ita_online_form_150_receipt",
      "אישור הגשת טופס 150 מקוון לרשות המסים (הצהרה על החזקה בחבר בני אדם תושב חוץ)",
      "ITA Online Form 150 Filing Confirmation (Foreign Entity Disclosure under Circular 04/2026)",
      `Israel Tax Authority — ${office}`,
      llc ? Boolean(llc.itaForm150Confirmation) : true,
      ["Israeli Bank FX / AML Wire Desk (#1 Inbound USD Wire Unblocker)"],
      llc?.itaForm150Confirmation
        ? `ITA Form 150 Confirmation: ${llc.itaForm150Confirmation}`
        : llc
          ? "Prepared via OpenBooks Online Form 150 serializer (transmitted with annual Form 1301)"
          : "N/A",
    ),
  ];

  const p = input.interimPeriod;
  const months = Math.max(1, p.monthsCovered);
  const domGross = intIls(p.domesticGrossTurnoverExclVatIls);
  const forGross = intIls(p.foreignTransparentGrossRevenueIls);
  const totalGross = domGross + forGross;
  const dedExp = intIls(p.deductibleOperatingExpensesIls);
  const preTaxProfit = totalGross - dedExp;
  const estBtl = intIls(p.estimatedBtlAndHealthIls);
  const estTax = intIls(p.estimatedIncomeTaxAfterCreditsIls);
  const netDisp = preTaxProfit - estBtl - estTax;
  const monthlyPreTax = intIls(preTaxProfit / months);
  const monthlyNetDisp = intIls(netDisp / months);

  const amlEn = llc
    ? `Incoming USD wire transfers originate from ${llc.bankDescription ?? "Mercury Business Checking (Column N.A., Member FDIC)"} held in the name of ${llc.legalName} (Wyoming Filing ID ${llc.wyomingFilingId}, EIN ${llc.ein ?? "on file"}), a 100% single-member U.S. disregarded LLC wholly owned by ${input.taxpayerNameEn} (Israeli ID ${input.israeliId}). Commercial revenues derive from software licensing (Polar.sh Merchant of Record / Stripe) and music royalties (ASCAP & digital distributors), elected as transparent in Israel under ITA Circular 5/2004 and reported on ITA Form 1301 + Form 150 and IRS Form 5472.`
    : `Self-employment business revenues of ${input.taxpayerNameEn} (Israeli ID ${input.israeliId}) reported directly to the Israel Tax Authority (${office}) and Bituach Leumi.`;
  const amlHe = llc
    ? `העברות המט"ח בדולר ארה"ב (USD) מגיעות מחשבון העסקי ב-${llc.bankDescription ?? "Mercury Business Checking (Column N.A.)"} על שם ${llc.legalName} (מספר רישום ויומינג ${llc.wyomingFilingId}), חברת LLC אמריקאית שקופה לצורכי מס בבעלות יחיד (100%) של ${nameHe} (ת.ז. ${input.israeliId}). מקור הכספים הוא מכירת רישיונות תוכנה (דרך Polar.sh MoR ו-Stripe) ותמלוגי מוזיקה (ASCAP ומפיצים), המדווחים במלואם בישראל בשקיפות לפי חוזר מס הכנסה 5/2004 בטופס 1301 + טופס 150 ובארה"ב בטופס 5472.`
    : `הכנסות מעסק עצמאי של ${nameHe} (ת.ז. ${input.israeliId}) המדווחות לרשות המסים (${office}) ולמוסד לביטוח לאומי.`;

  const dossierMarkdown =
    [
      '# תיק אימות הכנסות וציות בנקאי (AML) ללא רו"ח / Zero-CPA Official Income & AML Verification Dossier',
      "",
      `**בעל העסק / Taxpayer:** ${nameHe} / ${input.taxpayerNameEn} | **ת.ז. / Israeli ID:** \`${input.israeliId}\` | **משרד שומה:** ${office}`,
      `**תחום פעילות / Activity:** ${activityHe} / ${activityEn}`,
      "",
      '## הצהרת מקור כספים (עבור בנק מסחרי בישראל / העברות מט"ח מ-Mercury)',
      `> ${amlHe}`,
      "",
      `> ${amlEn}`,
      "",
      "## אינדקס אסמכתאות רשמיות מצורפות / Official Statutory Proofs",
      ...mdTable(
        ["#", "מסמך / Document", "רשות מנפיקה / Authority", "סטטוס / Status", "פרטים / Reference"],
        [":-:", "---", "---", ":-:", "---"],
        proofs.map((pr) => [String(pr.index), `**${pr.titleHe}**<br/>${pr.titleEn}`, pr.authority, pr.ready ? "READY" : "PENDING", pr.referenceDetail]),
      ),
    ].join("\n") + "\n";

  const wRow = (label: string, v: number, opts?: { bold?: boolean; neg?: boolean }): readonly string[] => {
    const f = (x: number) => (opts?.neg ? `(${ils(x)})` : ils(x));
    const wrap = (s: string) => (opts?.bold ? `**${s}**` : s);
    return [wrap(label), wrap(f(v)), wrap(f(v / months))];
  };

  const markdownWorksheet =
    [
      "# גיליון הכנסה נקייה לתקופת ביניים לחיתום משכנתא (נוהל בנק ישראל 451)",
      "## Pre-Filled 1-Page Interim Self-Employed Net-Income Worksheet (Leumi / Hapoalim / Mizrahi-Tefahot Compatible)",
      "",
      `- **מבקש המשכנתא / Applicant:** ${nameHe} (${input.taxpayerNameEn}) — ת.ז. \`${input.israeliId}\``,
      `- **מספר תיק מע"מ / מס הכנסה:** \`${input.vatFileNumber ?? input.israeliId}\` (${office})`,
      `- **תקופת הביניים המדווחת / Interim Period:** \`${p.fromDate}\` עד \`${p.toDate}\` (\`${months}\` חודשי פעילות)`,
      "",
      ...mdTable(
        ["סעיף / Line Item", "סכום לתקופה (₪)", "ממוצע חודשי (₪)"],
        ["---", "---:", "---:"],
        [
          wRow('1. מחזור הכנסות בישראל (ללא מע"מ) / Domestic Turnover (excl. VAT)', domGross),
          wRow('2. הכנסות מיוחסות מ-LLC שקופה בארה"ב (לפי שער בנק ישראל) / Attributed US LLC Revenue', forGross),
          wRow('3. סה"כ הכנסות ברוטו / Total Gross Business Revenue (1 + 2)', totalGross, { bold: true }),
          wRow("4. בניכוי: הוצאות תפעול מוכרות / Less: Deductible Operating Expenses", dedExp, { neg: true }),
          wRow("5. רווח תפעולי נקי לפני מס / Pre-Tax Operating Net Profit (3 − 4)", preTaxProfit, { bold: true }),
          wRow("6. בניכוי: מקדמות/חבות ביטוח לאומי ומס בריאות / Less: Est. Bituach Leumi & Health", estBtl, { neg: true }),
          wRow("7. בניכוי: מס הכנסה משוער (לאחר נקודות זיכוי) / Less: Est. Income Tax", estTax, { neg: true }),
          wRow("8. הכנסה פנויה נקייה לחיתום משכנתא (נוהל 451) / Net Disposable Income", netDisp, { bold: true }),
        ],
      ),
      "",
      "### בלוק אימות וחתימה מהירה (15 דקות, ₪300–₪500 אד-הוק ללא ריטיינר שנתי)",
      'הנתונים לעיל הופקו מתוך מערכת הנהלת החשבונות המבוקרת (OpenBooks — קובץ מבנה אחיד `OPENFRMT 1.31 INI.TXT + BKMVDATA.TXT`, דפי בנק ודיווחי מע"מ/מקדמות מצורפים).',
      "- **שם רו\"ח / יועץ מס מאמת:** ______________________ | **מס' רישיון:** ____________ | **תאריך וחתימה:** ______________________",
    ].join("\n") + "\n";

  return {
    dossierReadyForBankAmlAndLandlords: Boolean(
      s00 &&
      input.hasBtlStatusAndAnnualCert &&
      input.hasVatAnnualReceiptOrReturns &&
      (!llc || (llc.hasArticlesOfOrganization && llc.hasSignedOperatingAgreement)),
    ),
    proofs,
    amlSourceOfFundsNarrativeEn: amlEn,
    amlSourceOfFundsNarrativeHe: amlHe,
    dossierMarkdown,
    mortgageWorksheet: {
      directive: "Bank of Israel Proper Conduct of Banking Business Directive 451 (הוראת ניהול בנקאי תקין 451)",
      compatibleBanks: ["Bank Leumi (בנק לאומי)", "Bank Hapoalim (בנק הפועלים)", "Mizrahi-Tefahot (מזרחי-טפחות)"],
      spotSignOffFeeEstimateIls: [300, 500],
      spotSignOffMinutesEstimate: 15,
      periodFrom: p.fromDate,
      periodTo: p.toDate,
      monthsCovered: months,
      domesticGrossTurnoverIls: domGross,
      foreignTransparentRevenueIls: forGross,
      totalGrossRevenueIls: totalGross,
      deductibleExpensesIls: dedExp,
      preTaxOperatingNetProfitIls: preTaxProfit,
      estimatedBtlAndHealthIls: estBtl,
      estimatedIncomeTaxIls: estTax,
      netDisposablePeriodIncomeIls: netDisp,
      monthlyAveragePreTaxProfitIls: monthlyPreTax,
      monthlyAverageNetDisposableIncomeIls: monthlyNetDisp,
      markdownWorksheet,
    },
  };
}
