// Wyoming LLC Statutory Compliance (W.S. §17-29-209 Annual License Fee, Formation Anniversary Due Date,
// +60-Day Administrative Dissolution Warning, Registered Agent & W.S. §17-29-304 Veil-Piercing Audit),
// FinCEN BOI Domestic Exemption (31 CFR §1010.380 Interim Final Rule),
// Domestic-LLC Foreign-Account FBAR Trap Detector (31 CFR §1010.350),
// and U.S. State Sales Tax Economic Nexus Monitor (Wayfair).
import { dueOn } from "./dates.ts";

export const round2 = (n: number) => Math.round(n * 100) / 100;

function addCalendarDays(isoDate: string, days: number): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  if (!m) return isoDate;
  const dt = new Date(Date.UTC(+m[1]!, +m[2]! - 1, +m[3]! + days));
  return dt.toISOString().slice(0, 10);
}

// ---------- 1. Wyoming Annual Report & Governance (W.S. §17-29-209 & §17-29-304) ----------

/** $300,000 Wyoming-situs asset breakpoint where $0.0002/dollar equals the $60 minimum fee. */
export const WYOMING_FEE_BREAKPOINT_USD = 300_000;
export const WYOMING_MIN_FEE_USD = 60;
export const WYOMING_ASSET_MILL_RATE = 0.0002;

/**
 * Exact Wyoming Annual Report license tax under W.S. §17-29-209(a) & W.S. §17-16-1630(a):
 * Greater of $60.00 or two-tenths of one mill ($0.0002) per dollar of assets located and employed in Wyoming.
 * Note: Cash in out-of-state U.S. banks or foreign assets NOT located and employed in Wyoming = $0 WY-situs assets ($60 minimum).
 */
export function wyomingAnnualLicenseFee(wyAssetsUsd: number): number {
  const situsAssets = Math.max(0, Number.isFinite(wyAssetsUsd) ? wyAssetsUsd : 0);
  return Math.max(WYOMING_MIN_FEE_USD, round2(WYOMING_ASSET_MILL_RATE * situsAssets));
}

export interface WyomingAnnualReportStatus {
  formedDate: string;
  reportYear: number;
  /** False in the calendar year of formation (first annual report is due in `formationYear + 1`). */
  reportRequiredForYear: boolean;
  /** First day of the formation anniversary month (`YYYY-MM-01`), e.g. `2026-03-11` -> `2027-03-01`. */
  dueDate: string | null;
  /** +60 days after `dueDate` under W.S. §17-29-209 / §17-29-705 when the LLC becomes delinquent and subject to administrative dissolution. */
  delinquentDissolutionDate: string | null;
  wyAssetsUsd: number;
  licenseFeeUsd: number;
  portalUrl: string;
  citation: string;
  status: "not_yet_first_anniversary" | "upcoming" | "delinquent_60d_window" | "dissolution_risk" | "filed";
}

export function wyomingAnnualReportSchedule(
  formedIso: string,
  reportYear: number,
  opts?: { wyAssetsUsd?: number; asOfDate?: string; filed?: boolean },
): WyomingAnnualReportStatus {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec((formedIso ?? "").trim());
  const fee = wyomingAnnualLicenseFee(opts?.wyAssetsUsd ?? 0);
  if (!m) {
    return {
      formedDate: formedIso,
      reportYear,
      reportRequiredForYear: false,
      dueDate: null,
      delinquentDissolutionDate: null,
      wyAssetsUsd: Math.max(0, opts?.wyAssetsUsd ?? 0),
      licenseFeeUsd: fee,
      portalUrl: "https://wyobiz.wyo.gov",
      citation: "Wyo. Stat. §17-29-209",
      status: "not_yet_first_anniversary",
    };
  }
  const formedYear = +m[1]!;
  const annivMonth = m[2]!;
  if (reportYear <= formedYear) {
    return {
      formedDate: formedIso,
      reportYear,
      reportRequiredForYear: false,
      dueDate: `${formedYear + 1}-${annivMonth}-01`,
      delinquentDissolutionDate: addCalendarDays(`${formedYear + 1}-${annivMonth}-01`, 60),
      wyAssetsUsd: Math.max(0, opts?.wyAssetsUsd ?? 0),
      licenseFeeUsd: fee,
      portalUrl: "https://wyobiz.wyo.gov",
      citation: "Wyo. Stat. §17-29-209",
      status: "not_yet_first_anniversary",
    };
  }

  const dueDate = `${reportYear}-${annivMonth}-01`;
  const delinquentDissolutionDate = addCalendarDays(dueDate, 60);
  const asOf = opts?.asOfDate;
  let status: WyomingAnnualReportStatus["status"] = "upcoming";
  if (opts?.filed) status = "filed";
  else if (asOf && asOf > delinquentDissolutionDate) status = "dissolution_risk";
  else if (asOf && asOf > dueDate) status = "delinquent_60d_window";

  return {
    formedDate: formedIso,
    reportYear,
    reportRequiredForYear: true,
    dueDate,
    delinquentDissolutionDate,
    wyAssetsUsd: Math.max(0, opts?.wyAssetsUsd ?? 0),
    licenseFeeUsd: fee,
    portalUrl: "https://wyobiz.wyo.gov",
    citation: "Wyo. Stat. §17-29-209 & §17-29-705",
    status,
  };
}

export interface WyomingGovernanceInput {
  formedDate: string;
  asOfDate?: string;
  hasActiveRegisteredAgent: boolean;
  registeredAgentRenewalDate?: string;
  hasSignedSingleMemberOperatingAgreement: boolean;
  /** Number of personal non-business expenses paid directly from the LLC bank account without reimbursement/distribution booking. */
  unbookedPersonalExpensesInLlcAccount?: number;
  /** Number of LLC customer payouts deposited into personal owner accounts without formal accounting. */
  commingledPersonalAccountDeposits?: number;
}

export interface WyomingGovernanceIssue {
  severity: "P0" | "P1" | "P2";
  code: "missing_registered_agent" | "registered_agent_renewal_past_due" | "unsigned_operating_agreement" | "veil_piercing_commingling";
  citation: string;
  message: string;
  remediation: string;
}

export function auditWyomingLlcGovernance(input: WyomingGovernanceInput): {
  compliant: boolean;
  issues: WyomingGovernanceIssue[];
} {
  const issues: WyomingGovernanceIssue[] = [];
  const asOf = input.asOfDate ?? new Date().toISOString().slice(0, 10);

  if (!input.hasActiveRegisteredAgent) {
    issues.push({
      severity: "P0",
      code: "missing_registered_agent",
      citation: "Wyo. Stat. §17-29-113 & §17-29-705",
      message: "No active Wyoming Registered Agent on file: lapse of a registered agent triggers statutory administrative dissolution.",
      remediation: "Appoint/renew a commercial Wyoming Registered Agent immediately and file Statement of Change with the Wyoming Secretary of State.",
    });
  } else if (input.registeredAgentRenewalDate && input.registeredAgentRenewalDate < asOf) {
    issues.push({
      severity: "P1",
      code: "registered_agent_renewal_past_due",
      citation: "Wyo. Stat. §17-29-113",
      message: `Wyoming Registered Agent renewal date (${input.registeredAgentRenewalDate}) has passed.`,
      remediation: "Confirm registered agent invoice renewal so the agent does not resign with the Wyoming Secretary of State.",
    });
  }

  if (!input.hasSignedSingleMemberOperatingAgreement) {
    issues.push({
      severity: "P1",
      code: "unsigned_operating_agreement",
      citation: "Wyo. Stat. §17-29-110 & §17-29-304",
      message: "Single-Member Operating Agreement is unsigned or missing from the corporate minute book.",
      remediation:
        "Execute and date a written Wyoming Single-Member LLC Operating Agreement naming the sole foreign member, capital contribution ledger, and separate-entity governance.",
    });
  }

  const commingledCount = (input.unbookedPersonalExpensesInLlcAccount ?? 0) + (input.commingledPersonalAccountDeposits ?? 0);
  if (commingledCount > 0) {
    issues.push({
      severity: "P0",
      code: "veil_piercing_commingling",
      citation: "Wyo. Stat. §17-29-304(c) & Treas. Reg. §1.6038A-2",
      message: `Detected ${commingledCount} commingled personal/LLC transaction(s): paying personal expenses from the LLC account or routing LLC receipts to personal accounts erodes limited-liability veil protection under W.S. §17-29-304 and creates unreported Form 5472 Part V exposure.`,
      remediation:
        "Stop direct personal card usage on LLC accounts; route owner cash strictly via clean Member Distributions / Capital Contributions and report every event on Form 5472 Part V.",
    });
  }

  return { compliant: issues.length === 0, issues };
}

// ---------- 2. FinCEN BOI Exemption & Domestic-LLC FBAR Trap ----------

export interface FincenBoiInput {
  /** Two-letter U.S. state code (e.g. "WY", "DE") or "US" if formed in the U.S.; foreign country name/code (e.g. "Israel", "GB") if formed abroad. */
  formationJurisdiction: string;
  /** Optional explicit country of formation ("US" vs "IL"/"Israel") to disambiguate ISO codes like "IL" (Israel) vs Illinois. */
  formationCountry?: string;
  /** For foreign-formed entities: whether registered to do business in any U.S. state. */
  registeredToDoBusinessInUsState?: boolean;
  /** Ownership share held by non-U.S. persons (0..100). */
  foreignOwnershipPct?: number;
}

export interface FincenBoiStatus {
  required: boolean;
  classification: "exempt_domestic_entity" | "foreign_reporting_company" | "not_registered_in_us";
  citation: string;
  summary: string;
}

const US_JURISDICTIONS = new Set([
  "US",
  "USA",
  "UNITED STATES",
  "AL",
  "AK",
  "AZ",
  "AR",
  "CA",
  "CO",
  "CT",
  "DE",
  "DC",
  "FL",
  "GA",
  "HI",
  "ID",
  "IL",
  "IN",
  "IA",
  "KS",
  "KY",
  "LA",
  "ME",
  "MD",
  "MA",
  "MI",
  "MN",
  "MS",
  "MO",
  "MT",
  "NE",
  "NV",
  "NH",
  "NJ",
  "NM",
  "NY",
  "NC",
  "ND",
  "OH",
  "OK",
  "OR",
  "PA",
  "RI",
  "SC",
  "SD",
  "TN",
  "TX",
  "UT",
  "VT",
  "VA",
  "WA",
  "WV",
  "WI",
  "WY",
  "WYOMING",
  "DELAWARE",
  "NEW MEXICO",
]);

/**
 * Evaluates FinCEN Beneficial Ownership Information (BOI) filing obligation under the Corporate Transparency Act
 * as modified by FinCEN's Interim Final Rule (31 CFR §1010.380, 90 FR 13688, March 26, 2025):
 * Domestic U.S.-formed LLCs (including 100% foreign-owned Wyoming/Delaware SMLLCs) are EXEMPT from BOI reporting.
 */
export function evaluateFincenBoiStatus(input: FincenBoiInput): FincenBoiStatus {
  const jur = (input.formationJurisdiction ?? "").trim().toUpperCase();
  const explicitForeignCountry =
    input.formationCountry != null && input.formationCountry.trim() !== "" && !/^(US|USA|UNITED STATES( OF AMERICA)?)$/i.test(input.formationCountry.trim());

  if (!explicitForeignCountry && US_JURISDICTIONS.has(jur)) {
    return {
      required: false,
      classification: "exempt_domestic_entity",
      citation: "31 CFR §1010.380(c)(2)(xxiv) (FinCEN Interim Final Rule, 90 FR 13688, March 26, 2025)",
      summary:
        "Exempt: All entities created in the United States (including U.S. single-member LLCs 100% owned by foreign nonresident aliens) and their beneficial owners are exempt from FinCEN BOI reporting.",
    };
  }
  if (input.registeredToDoBusinessInUsState) {
    return {
      required: true,
      classification: "foreign_reporting_company",
      citation: "31 CFR §1010.380(a)(1)(ii)",
      summary:
        "Foreign reporting company: entities formed under foreign law and registered to do business in a U.S. state must file FinCEN BOI for non-U.S. beneficial owners within 30 days of registration.",
    };
  }
  return {
    required: false,
    classification: "not_registered_in_us",
    citation: "31 CFR §1010.380",
    summary: "Exempt: Foreign entity not registered with a U.S. Secretary of State is outside FinCEN BOI scope.",
  };
}

export interface LlcFinancialAccount {
  id?: string;
  institutionName: string;
  /** ISO country code where the financial account / branch is physically maintained (e.g., "US" for Mercury Checking, "IL" for Bank Leumi, "BE" for Wise Europe). */
  country: string;
  /** Maximum account balance at any point during the calendar year in USD. */
  peakBalanceUsd: number;
  currency?: string;
  /** Who legally holds or has financial interest in the account ("llc" default; "owner_personal" = foreign owner's personal non-LLC account). */
  holder?: "llc" | "owner_personal";
}

export interface LlcFbarExposureResult {
  fbarRequired: boolean;
  severity: "P0" | "OK";
  thresholdUsd: 10_000;
  aggregateForeignPeakUsd: number;
  domesticUsPeakUsd: number;
  foreignAccounts: LlcFinancialAccount[];
  domesticAccounts: LlcFinancialAccount[];
  dueDate?: string;
  autoExtendedDueDate?: string;
  citation: string;
  summary: string;
}

/**
 * Domestic-LLC Foreign-Account FBAR Trap Detector (`31 CFR §1010.350` & FinCEN Form 114):
 * A U.S.-organized LLC (e.g., Wyoming SMLLC) IS a "United States person" under 31 CFR §1010.350(b)(1) even when
 * disregarded for IRS income tax purposes and 100% foreign-owned!
 * - U.S. domestic bank accounts (e.g., Mercury Checking in `"US"`) are NOT foreign accounts -> NEVER trigger FBAR.
 * - Non-U.S. accounts held by or in the name of the LLC (`country !== "US"`) whose aggregate peak balance exceeds `$10,000`
 *   at any point in the calendar year trigger a P0 FinCEN Form 114 (FBAR) obligation!
 * - Personal accounts of the nonresident alien owner (`holder === "owner_personal"`) do not belong to the LLC and do not trigger FBAR.
 */
export function checkLlcFbarExposure(accounts: readonly LlcFinancialAccount[], taxYear?: number): LlcFbarExposureResult {
  const llcAccounts = accounts.filter((a) => (a.holder ?? "llc") === "llc");
  const isUs = (c: string) => /^(us|usa|united states( of america)?)$/i.test((c ?? "").trim());
  const domesticAccounts = llcAccounts.filter((a) => isUs(a.country));
  const foreignAccounts = llcAccounts.filter((a) => !isUs(a.country));

  const aggregateForeignPeakUsd = round2(foreignAccounts.reduce((s, a) => s + Math.max(0, a.peakBalanceUsd), 0));
  const domesticUsPeakUsd = round2(domesticAccounts.reduce((s, a) => s + Math.max(0, a.peakBalanceUsd), 0));
  const fbarRequired = aggregateForeignPeakUsd > 10_000;
  const dates = taxYear != null ? { dueDate: dueOn(taxYear + 1, 4, 15), autoExtendedDueDate: dueOn(taxYear + 1, 10, 15) } : {};

  return {
    fbarRequired,
    severity: fbarRequired ? "P0" : "OK",
    thresholdUsd: 10_000,
    aggregateForeignPeakUsd,
    domesticUsPeakUsd,
    foreignAccounts,
    domesticAccounts,
    ...dates,
    citation: "31 CFR §1010.350(b)(1) & 31 CFR §1010.306(c) (FinCEN Form 114)",
    summary: fbarRequired
      ? `P0 FBAR TRAP TRIGGERED: Although disregarded for income tax, a U.S.-formed LLC is a U.S. person under 31 CFR §1010.350. Its non-U.S. financial accounts (${foreignAccounts.map((a) => `${a.institutionName} [${a.country}]`).join(", ")}) reached an aggregate peak of $${aggregateForeignPeakUsd.toFixed(2)} (> $10,000), requiring FinCEN Form 114 e-filing.`
      : `No LLC FBAR required: aggregate peak balance of LLC-held non-U.S. financial accounts is $${aggregateForeignPeakUsd.toFixed(2)} (<= $10,000 threshold; U.S. domestic accounts such as Mercury Checking totaling $${domesticUsPeakUsd.toFixed(2)} are domestic and excluded).`,
  };
}

// ---------- 3. U.S. State Sales Tax Economic Nexus Monitor (Wayfair) ----------

/** The 5 "NOMAD" U.S. states with $0 statewide general sales tax. */
export const NO_SALES_TAX_STATES = new Set(["AK", "DE", "MT", "NH", "OR"]);
/** High-threshold states ($500,000 economic nexus revenue threshold). */
export const HIGH_THRESHOLD_500K_STATES = new Set(["CA", "TX", "NY"]);
export const STANDARD_WAYFAIR_THRESHOLD_USD = 100_000;

export interface StateSalesRecord {
  state: string;
  grossSalesUsd: number;
  transactions?: number;
}

export interface StateNexusEvaluation {
  state: string;
  grossSalesUsd: number;
  transactions: number;
  thresholdUsd: number;
  pctOfThreshold: number;
  status: "exempt_mor" | "no_sales_tax_state" | "non_us_exempt" | "below" | "approaching" | "exceeded";
}

export interface WayfairNexusResult {
  exemptViaMoR: boolean;
  states: StateNexusEvaluation[];
  exceededStates: string[];
  approachingStates: string[];
  citation: string;
}

const VALID_US_SALES_STATES = new Set([
  "AL",
  "AK",
  "AZ",
  "AR",
  "CA",
  "CO",
  "CT",
  "DE",
  "DC",
  "FL",
  "GA",
  "HI",
  "ID",
  "IL",
  "IN",
  "IA",
  "KS",
  "KY",
  "LA",
  "ME",
  "MD",
  "MA",
  "MI",
  "MN",
  "MS",
  "MO",
  "MT",
  "NE",
  "NV",
  "NH",
  "NJ",
  "NM",
  "NY",
  "NC",
  "ND",
  "OH",
  "OK",
  "OR",
  "PA",
  "RI",
  "SC",
  "SD",
  "TN",
  "TX",
  "UT",
  "VT",
  "VA",
  "WA",
  "WV",
  "WI",
  "WY",
]);

/**
 * Monitors U.S. State Sales Tax Economic Nexus (*South Dakota v. Wayfair, Inc.*, 585 U.S. 162 (2018))
 * across direct Stripe U.S. customer sales while automatically exempting Merchant of Record (e.g., Polar) sales
 * and non-U.S. customer sales.
 * Thresholds:
 *  - $0 (no state sales tax): AK, DE, MT, NH, OR
 *  - $500,000: CA, TX, NY (note: NY requires BOTH >$500,000 AND >100 transactions when `transactions` is supplied)
 *  - $100,000: standard economic nexus threshold across remaining U.S. states + DC
 */
export function checkWayfairNexus(
  salesByState: Readonly<Record<string, number | { grossSalesUsd: number; transactions?: number }>> | readonly StateSalesRecord[],
  isMoR = false,
): WayfairNexusResult {
  const normalized: StateSalesRecord[] = Array.isArray(salesByState)
    ? salesByState.map((r) => ({ state: r.state.trim().toUpperCase(), grossSalesUsd: Math.max(0, round2(r.grossSalesUsd)), transactions: r.transactions ?? 0 }))
    : Object.entries(salesByState).map(([state, val]) =>
        typeof val === "number"
          ? { state: state.trim().toUpperCase(), grossSalesUsd: Math.max(0, round2(val)), transactions: 0 }
          : { state: state.trim().toUpperCase(), grossSalesUsd: Math.max(0, round2(val.grossSalesUsd)), transactions: val.transactions ?? 0 },
      );

  const evaluations: StateNexusEvaluation[] = normalized.map((r) => {
    if (isMoR) {
      return { state: r.state, grossSalesUsd: r.grossSalesUsd, transactions: r.transactions ?? 0, thresholdUsd: 0, pctOfThreshold: 0, status: "exempt_mor" };
    }
    if (!VALID_US_SALES_STATES.has(r.state)) {
      return { state: r.state, grossSalesUsd: r.grossSalesUsd, transactions: r.transactions ?? 0, thresholdUsd: 0, pctOfThreshold: 0, status: "non_us_exempt" };
    }
    if (NO_SALES_TAX_STATES.has(r.state)) {
      return {
        state: r.state,
        grossSalesUsd: r.grossSalesUsd,
        transactions: r.transactions ?? 0,
        thresholdUsd: 0,
        pctOfThreshold: 0,
        status: "no_sales_tax_state",
      };
    }
    const thr = HIGH_THRESHOLD_500K_STATES.has(r.state) ? 500_000 : STANDARD_WAYFAIR_THRESHOLD_USD;
    const pct = round2((r.grossSalesUsd / thr) * 100);
    const nyBelowTxns = r.state === "NY" && r.transactions !== undefined && r.transactions > 0 && r.transactions <= 100;
    const status: StateNexusEvaluation["status"] = r.grossSalesUsd >= thr && !nyBelowTxns ? "exceeded" : r.grossSalesUsd >= thr * 0.8 ? "approaching" : "below";
    return {
      state: r.state,
      grossSalesUsd: r.grossSalesUsd,
      transactions: r.transactions ?? 0,
      thresholdUsd: thr,
      pctOfThreshold: pct,
      status,
    };
  });

  return {
    exemptViaMoR: isMoR,
    states: evaluations,
    exceededStates: evaluations.filter((e) => e.status === "exceeded").map((e) => e.state),
    approachingStates: evaluations.filter((e) => e.status === "approaching").map((e) => e.state),
    citation: "South Dakota v. Wayfair, Inc., 585 U.S. 162 (2018); Marketplace Facilitator / MoR Statutes",
  };
}
