// Active Compliance Cockpit Engine.
// Aggregates entity obligations, filing deadlines, statutory threshold gates (Osek Patur 80%/95%/100%, Bituach Leumi 15% advance drift,
// Form 5472 $25,000 IRC §6038A readiness, W-8BEN treaty issues, missing contractor withholding certificates, bookkeeping hygiene,
// tax-reserve shortfall, and Form 1219 unexplained net-worth variance) into a single deterministic prioritized queue.

import type { FilingDeadline, Obligation } from "./country.ts";
import { filingRows, type FilingsDoc } from "./filings.ts";

const r2 = (n: number) => Math.round(n * 100) / 100 + 0;

export type CompliancePriority = "P0_BLOCKER" | "P1_URGENT" | "P2_UPCOMING" | "COMPLETE";

export type ComplianceCategory =
  | "filing-deadline"
  | "entity-obligation"
  | "osek-patur-ceiling"
  | "btl-advance-drift"
  | "form-5472-readiness"
  | "w8ben-treaty"
  | "contractor-certificates"
  | "bookkeeping-hygiene"
  | "tax-reserve"
  | "capital-declaration-1219";

export interface ComplianceActionItem {
  id: string;
  priority: CompliancePriority;
  category: ComplianceCategory;
  jurisdiction: "IL" | "US" | "CROSS_BORDER" | "INTERNAL";
  title: string;
  detail: string;
  dueDate?: string | undefined;
  daysUntilDue?: number | undefined;
  penaltyExposureIls: number;
  penaltyExposureUsd: number;
  statuteOrForm?: string | undefined;
  actionRequired?: string | undefined;
}

export interface Form5472ReadinessInput {
  applicable: boolean;
  taxYear: number;
  dueDate?: string | undefined; // e.g. "2027-04-15" (or extended "2027-10-15")
  hasEin: boolean;
  ownerAddressAndTinComplete: boolean;
  relatedPartyTransactionsTagged: boolean;
  reportableTransactionsCount: number;
  filedOrConfirmedDone?: boolean | undefined;
}

export interface W8BenStatusInput {
  payer: string;
  signedDate?: string | null | undefined; // YYYY-MM-DD (valid through Dec 31 of 3rd succeeding calendar year)
  /** True if wrongly signed as W-8BEN-E by a US Disregarded Entity instead of individual W-8BEN by the Israeli owner! */
  signedByDisregardedEntityMistake?: boolean | undefined;
  /** Actual withholding rate applied vs treaty rate (e.g. 0.30 applied when US-IL Art. 14 copyright treaty is 0.10). */
  appliedWithholdingRate?: number | undefined;
  expectedTreatyRate?: number | undefined;
  annualGrossUsd?: number | undefined;
}

export interface ContractorComplianceInput {
  vendorName: string;
  country: "IL" | "US" | "OTHER";
  paidYtdIls: number;
  /** Israeli contractor: valid `אישור ניכוי מס במקור` + `אישור ניהול ספרים`; US/foreign contractor: W-9 or W-8BEN on file. */
  hasValidTaxCertificate: boolean;
}

export interface ComplianceCockpitInput {
  /** Evaluation date YYYY-MM-DD. */
  today: string;
  usdIlsRate?: number | undefined;

  // 1. Deadlines & Entity Obligations
  deadlines?: readonly FilingDeadline[] | undefined;
  filingsDoc?: FilingsDoc | undefined;
  obligations?: readonly (Obligation & { id?: string; done?: boolean })[] | undefined;

  // 2. Israeli Osek Patur / Osek Zair VAT Ceiling Gate (80% / 95% / 100%)
  osekPaturGate?:
    | {
        active: boolean;
        ytdTurnoverIls: number;
        ceilingIls?: number | undefined; // default 122,833 ILS
      }
    | undefined;

  // 3. Bituach Leumi 15% Advance Drift Gate
  btlAdvanceGate?:
    | {
        declaredAnnualIncomeIls: number;
        projectedAnnualIncomeIls: number;
        driftThresholdPct?: number | undefined; // default 0.15 (15%)
      }
    | undefined;

  // 4. US Form 5472 + Pro-Forma 1120 ($25,000 IRC §6038A Penalty Gate)
  form5472?: Form5472ReadinessInput | undefined;

  // 5. W-8BEN / Treaty Withholding Gate
  w8benStatuses?: readonly W8BenStatusInput[] | undefined;

  // 6. Contractor Certificates Gate
  contractors?: readonly ContractorComplianceInput[] | undefined;

  // 7. Bookkeeping Hygiene Gates
  bookkeeping?:
    | {
        unreviewedTransactionsCount?: number | undefined;
        unreconciledMonthsCount?: number | undefined;
        missingReceiptsCount?: number | undefined;
        missingReceiptsAmountIls?: number | undefined;
      }
    | undefined;

  // 8. Tax-Reserve Shortfall Gate
  taxReserve?:
    | {
        requiredReserveIls: number;
        earmarkedReserveCashIls: number;
        totalLiquidCashIls: number;
      }
    | undefined;

  // 9. Form 1219 (הצהרת הון) Unexplained Variance Gate
  capitalDeclaration?:
    | {
        unexplainedDifferenceIls: number;
        unlinkedCrossBorderCount?: number | undefined;
        toleranceIls?: number | undefined; // default 5,000 ILS
      }
    | undefined;
}

export interface PenaltyExposureItem {
  id: string;
  title: string;
  amountIls: number;
  amountUsd: number;
  statute: string;
}

export interface ComplianceCockpitResult {
  today: string;
  usdIlsRate: number;
  /** Deterministic prioritized queue (`P0_BLOCKER` -> `P1_URGENT` -> `P2_UPCOMING` -> `COMPLETE`). */
  queue: ComplianceActionItem[];
  /** Immediate execution items (`P0_BLOCKER` and `P1_URGENT`). */
  mustDoNow: ComplianceActionItem[];
  /** All open/incomplete items (`P0_BLOCKER`, `P1_URGENT`, `P2_UPCOMING`). */
  missingItems: ComplianceActionItem[];
  /** Verified green gates and filed obligations (`COMPLETE`). */
  completedItems: ComplianceActionItem[];
  counts: Record<CompliancePriority, number>;
  penaltyExposure: {
    totalIls: number;
    totalUsd: number;
    items: PenaltyExposureItem[];
  };
  /** Overall compliance & audit readiness score in `[0, 100]`. */
  readinessScore: number;
}

const PRIORITY_RANK: Readonly<Record<CompliancePriority, number>> = {
  P0_BLOCKER: 0,
  P1_URGENT: 1,
  P2_UPCOMING: 2,
  COMPLETE: 3,
};

function w8ExpiryDate(signedDate: string): string {
  const signedYear = +signedDate.slice(0, 4);
  return `${signedYear + 3}-12-31`;
}

/**
 * Aggregates statutory filing deadlines, cross-border obligations, threshold gates, bookkeeping hygiene,
 * tax-reserve coverage, and Form 1219 net-worth reconciliation into a single deterministic Compliance Cockpit.
 */
export function buildComplianceCockpit(input: ComplianceCockpitInput): ComplianceCockpitResult {
  const usdIls = input.usdIlsRate && input.usdIlsRate > 0 ? input.usdIlsRate : 3.65;
  const items: ComplianceActionItem[] = [];
  const doc: FilingsDoc = input.filingsDoc ?? { done: {}, settings: {} };

  const add = (item: ComplianceActionItem) => {
    items.push({
      ...item,
      penaltyExposureIls: r2(item.penaltyExposureIls),
      penaltyExposureUsd: r2(item.penaltyExposureUsd),
    });
  };

  // 1. Filing Deadlines
  if (input.deadlines?.length) {
    const fRows = filingRows(input.deadlines, doc, input.today, 30);
    for (const r of fRows) {
      const is5472 = /5472/.test(r.form ?? "") || /5472/.test(r.id);
      const priority: CompliancePriority =
        r.status === "done" ? "COMPLETE" : r.status === "overdue" ? "P0_BLOCKER" : r.days <= 7 ? "P1_URGENT" : r.days <= 30 ? "P2_UPCOMING" : "P2_UPCOMING";

      // Avoid double-counting $25k 5472 penalty if dedicated `form5472` gate is also active
      const penUsd = r.status === "overdue" && is5472 && !input.form5472?.applicable ? 25000 : r.status === "overdue" ? 350 : 0;
      add({
        id: `deadline:${r.id}`,
        priority,
        category: "filing-deadline",
        jurisdiction: /\b(irs|5472|1120|delaware|fincen|1099|1042)\b/i.test(`${r.id} ${r.form ?? ""} ${r.title.en}`) ? "US" : "IL",
        title: r.title.en,
        detail:
          r.status === "done"
            ? `Filed on ${r.done!.on}${r.done!.confirmation ? ` (ref ${r.done!.confirmation})` : ""}.`
            : r.days < 0
              ? `Overdue by ${-r.days} day(s) (due ${r.date}).`
              : `Due on ${r.date} (in ${r.days} day(s)).`,
        dueDate: r.date,
        daysUntilDue: r.days,
        penaltyExposureIls: penUsd * usdIls,
        penaltyExposureUsd: penUsd,
        ...(r.form ? { statuteOrForm: `Form ${r.form}` } : {}),
        ...(r.status !== "done" ? { actionRequired: `Submit ${r.title.en} and record confirmation number.` } : {}),
      });
    }
  }

  // 2. Cross-Border / Entity Obligations (e.g. IL Form 150, Form 1324, Form 1301)
  for (const [idx, ob] of (input.obligations ?? []).entries()) {
    const id = ob.id ?? `obligation:${ob.country}:${ob.form}:${idx}`;
    const isDone = !!ob.done || !!doc.done[id];
    const overdue = !!ob.due && ob.due < input.today && !isDone;
    add({
      id,
      priority: isDone ? "COMPLETE" : overdue ? "P0_BLOCKER" : "P1_URGENT",
      category: "entity-obligation",
      jurisdiction: ob.country.toUpperCase() === "US" ? "US" : ob.country.toUpperCase() === "IL" ? "IL" : "CROSS_BORDER",
      title: `${ob.country.toUpperCase()} Form ${ob.form}`,
      detail: ob.why,
      ...(ob.due ? { dueDate: ob.due } : {}),
      penaltyExposureIls: overdue ? 1500 : 0,
      penaltyExposureUsd: overdue ? 1500 / usdIls : 0,
      statuteOrForm: `Form ${ob.form}`,
      ...(isDone ? {} : { actionRequired: `Prepare and attach Form ${ob.form} (${ob.why}).` }),
    });
  }

  // 3. Osek Patur / Osek Zair Ceiling Gate (80% / 95% / 100%)
  if (input.osekPaturGate?.active) {
    const ceiling = input.osekPaturGate.ceilingIls ?? 122833;
    const ytd = Math.max(0, input.osekPaturGate.ytdTurnoverIls);
    const ratio = ceiling > 0 ? ytd / ceiling : 0;
    const pctStr = `${(ratio * 100).toFixed(1)}%`;

    if (ratio >= 1) {
      const excess = Math.max(0, ytd - ceiling);
      const vatExposureIls = excess * 0.18;
      add({
        id: "gate:osek-patur-ceiling",
        priority: "P0_BLOCKER",
        category: "osek-patur-ceiling",
        jurisdiction: "IL",
        title: `Osek Patur / Zair Ceiling Breached (${pctStr})`,
        detail: `YTD domestic turnover (${ytd.toFixed(0)} ILS) exceeded the ${ceiling.toLocaleString("en-US")} ILS VAT-exempt threshold by ${excess.toFixed(0)} ILS.`,
        penaltyExposureIls: vatExposureIls,
        penaltyExposureUsd: vatExposureIls / usdIls,
        statuteOrForm: "VAT Law §31 / Income Tax §87ד",
        actionRequired: "Register immediately as Osek Murshe (עוסק מורשה) with Ma'am and charge 18% VAT on excess domestic billings.",
      });
    } else if (ratio >= 0.95) {
      add({
        id: "gate:osek-patur-ceiling",
        priority: "P1_URGENT",
        category: "osek-patur-ceiling",
        jurisdiction: "IL",
        title: `Osek Patur Ceiling Critical (${pctStr})`,
        detail: `Only ${(ceiling - ytd).toFixed(0)} ILS headroom left below the ${ceiling.toLocaleString("en-US")} ILS ceiling (<5% buffer).`,
        penaltyExposureIls: 0,
        penaltyExposureUsd: 0,
        statuteOrForm: "VAT Law §31",
        actionRequired: "Prepare Osek Murshe registration file or defer non-urgent domestic billings if legally cash-basis.",
      });
    } else if (ratio >= 0.8) {
      add({
        id: "gate:osek-patur-ceiling",
        priority: "P2_UPCOMING",
        category: "osek-patur-ceiling",
        jurisdiction: "IL",
        title: `Osek Patur Ceiling Watch (${pctStr})`,
        detail: `YTD turnover (${ytd.toFixed(0)} ILS) crossed 80% of the ${ceiling.toLocaleString("en-US")} ILS VAT-exempt limit.`,
        penaltyExposureIls: 0,
        penaltyExposureUsd: 0,
        statuteOrForm: "VAT Law §31",
        actionRequired: "Monitor monthly billing pace against remaining VAT-exempt headroom.",
      });
    } else {
      add({
        id: "gate:osek-patur-ceiling",
        priority: "COMPLETE",
        category: "osek-patur-ceiling",
        jurisdiction: "IL",
        title: `Osek Patur Ceiling Healthy (${pctStr})`,
        detail: `YTD turnover (${ytd.toFixed(0)} ILS) is comfortably below 80% of the ${ceiling.toLocaleString("en-US")} ILS ceiling.`,
        penaltyExposureIls: 0,
        penaltyExposureUsd: 0,
        statuteOrForm: "VAT Law §31",
      });
    }
  }

  // 4. Bituach Leumi 15% Advance Drift Gate
  if (input.btlAdvanceGate) {
    const { declaredAnnualIncomeIls: dec, projectedAnnualIncomeIls: proj } = input.btlAdvanceGate;
    const thresh = input.btlAdvanceGate.driftThresholdPct ?? 0.15;
    const denom = Math.max(1, dec, proj);
    const drift = Math.abs(proj - dec) / denom;
    if (drift >= thresh) {
      const underpaying = proj > dec;
      const gap = Math.abs(proj - dec);
      const priority: CompliancePriority = drift >= 0.35 && underpaying ? "P1_URGENT" : "P2_UPCOMING";
      const linkageExposureIls = underpaying ? gap * 0.12 * 0.06 : 0; // estimated CPI + 4% interest exposure on underpaid BL
      add({
        id: "gate:btl-advance-drift",
        priority,
        category: "btl-advance-drift",
        jurisdiction: "IL",
        title: `Bituach Leumi Advance Drift (${(drift * 100).toFixed(1)}%)`,
        detail: underpaying
          ? `Projected annual income (${proj.toFixed(0)} ILS) exceeds declared BTL advance base (${dec.toFixed(0)} ILS) by ${(drift * 100).toFixed(1)}%.`
          : `Declared BTL advance base (${dec.toFixed(0)} ILS) exceeds projected income (${proj.toFixed(0)} ILS) by ${(drift * 100).toFixed(1)}% — overpaying monthly cash advances.`,
        penaltyExposureIls: linkageExposureIls,
        penaltyExposureUsd: linkageExposureIls / usdIls,
        statuteOrForm: "BTL Form 672 (תיקון מקדמות)",
        actionRequired: underpaying
          ? "Submit Form 672 to raise BTL monthly advances before Q4 cutoff so 52% §47א deduction applies in current tax year."
          : "Submit Form 672 to reduce BTL monthly advances and preserve operating cash.",
      });
    } else {
      add({
        id: "gate:btl-advance-drift",
        priority: "COMPLETE",
        category: "btl-advance-drift",
        jurisdiction: "IL",
        title: "Bituach Leumi Advances Aligned",
        detail: `Declared BTL base (${dec.toFixed(0)} ILS) is within ${(thresh * 100).toFixed(0)}% of projected annual income (${proj.toFixed(0)} ILS).`,
        penaltyExposureIls: 0,
        penaltyExposureUsd: 0,
        statuteOrForm: "BTL Form 672",
      });
    }
  }

  // 5. Form 5472 + Pro-Forma 1120 ($25,000 IRC §6038A Penalty Gate)
  if (input.form5472?.applicable) {
    const f = input.form5472;
    const missing: string[] = [];
    if (!f.hasEin) missing.push("US EIN missing");
    if (!f.ownerAddressAndTinComplete) missing.push("Foreign owner Israeli TIN / address incomplete (Lines 1n/1o)");
    if (!f.relatedPartyTransactionsTagged && f.reportableTransactionsCount > 0) missing.push("Part V reportable owner transactions untagged");

    if (f.filedOrConfirmedDone && missing.length === 0) {
      add({
        id: `gate:form-5472:${f.taxYear}`,
        priority: "COMPLETE",
        category: "form-5472-readiness",
        jurisdiction: "US",
        title: `Form 5472 + Pro-Forma 1120 Ready/Filed (${f.taxYear})`,
        detail: "EIN, foreign owner Part II/III details, and Part V related-party capital movements are complete.",
        ...(f.dueDate ? { dueDate: f.dueDate } : {}),
        penaltyExposureIls: 0,
        penaltyExposureUsd: 0,
        statuteOrForm: "IRC §6038A / Form 5472",
      });
    } else if (missing.length > 0 || (f.dueDate && f.dueDate < input.today && !f.filedOrConfirmedDone)) {
      const isUrgentBlocker = !f.hasEin || !f.relatedPartyTransactionsTagged || (!!f.dueDate && f.dueDate <= input.today);
      add({
        id: `gate:form-5472:${f.taxYear}`,
        priority: isUrgentBlocker ? "P0_BLOCKER" : "P1_URGENT",
        category: "form-5472-readiness",
        jurisdiction: "US",
        title: `Form 5472 + Pro-Forma 1120 Incomplete (${f.taxYear}) — $25,000 Penalty Gate`,
        detail:
          missing.length > 0
            ? `Substantially incomplete Form 5472 counts as unfiled under IRC §6038A(d): ${missing.join("; ")}.`
            : `Form 5472 for tax year ${f.taxYear} is past due (${f.dueDate}) and not marked filed.`,
        ...(f.dueDate ? { dueDate: f.dueDate } : {}),
        penaltyExposureIls: 25000 * usdIls,
        penaltyExposureUsd: 25000,
        statuteOrForm: "IRC §6038A(d) / Form 5472",
        actionRequired: "Complete EIN, owner TIN/address, and Part V related-party tags, then file Form 5472 + pro-forma 1120 (or Form 7004 extension).",
      });
    } else {
      add({
        id: `gate:form-5472:${f.taxYear}`,
        priority: "P2_UPCOMING",
        category: "form-5472-readiness",
        jurisdiction: "US",
        title: `Form 5472 + Pro-Forma 1120 Ready to File (${f.taxYear})`,
        detail: `Data validated for ${f.reportableTransactionsCount} related-party transaction(s); awaiting filing before ${f.dueDate ?? "April 15"}.`,
        ...(f.dueDate ? { dueDate: f.dueDate } : {}),
        penaltyExposureIls: 0,
        penaltyExposureUsd: 0,
        statuteOrForm: "IRC §6038A / Form 5472",
        actionRequired: "Fax/mail or e-file Form 5472 + Pro-Forma 1120 and log confirmation.",
      });
    }
  }

  // 6. W-8BEN / US-Israel Treaty Withholding Gate
  for (const w of input.w8benStatuses ?? []) {
    const issues: string[] = [];
    let leakageUsd = 0;

    if (w.signedByDisregardedEntityMistake) {
      issues.push("W-8BEN-E signed in US LLC name instead of individual W-8BEN by the foreign beneficial owner");
    }
    if (!w.signedDate) {
      issues.push("No signed W-8BEN on file");
    } else {
      const exp = w8ExpiryDate(w.signedDate);
      if (exp < input.today) issues.push(`W-8BEN expired on ${exp}`);
    }
    if (w.appliedWithholdingRate !== undefined && w.expectedTreatyRate !== undefined && w.appliedWithholdingRate > w.expectedTreatyRate + 0.001) {
      const excessRate = w.appliedWithholdingRate - w.expectedTreatyRate;
      leakageUsd = (w.annualGrossUsd ?? 0) * excessRate;
      issues.push(`Withheld at ${(w.appliedWithholdingRate * 100).toFixed(0)}% instead of ${(w.expectedTreatyRate * 100).toFixed(0)}% US-IL Treaty rate`);
    }

    if (issues.length > 0) {
      const isBlocker = !!w.signedByDisregardedEntityMistake || !w.signedDate || leakageUsd >= 500;
      add({
        id: `gate:w8ben:${w.payer.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`,
        priority: isBlocker ? "P0_BLOCKER" : "P1_URGENT",
        category: "w8ben-treaty",
        jurisdiction: "CROSS_BORDER",
        title: `W-8BEN / Treaty Defect (${w.payer})`,
        detail: issues.join("; ") + ".",
        penaltyExposureIls: leakageUsd * usdIls,
        penaltyExposureUsd: leakageUsd,
        statuteOrForm: "IRS Form W-8BEN / US-Israel Tax Treaty Art. 14",
        actionRequired: `Submit fresh individual Form W-8BEN (claiming Israel residency + Art. 14 treaty rate) to ${w.payer}.`,
      });
    } else {
      add({
        id: `gate:w8ben:${w.payer.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`,
        priority: "COMPLETE",
        category: "w8ben-treaty",
        jurisdiction: "CROSS_BORDER",
        title: `W-8BEN Valid (${w.payer})`,
        detail: `Valid beneficial-owner W-8BEN on file (signed ${w.signedDate}).`,
        penaltyExposureIls: 0,
        penaltyExposureUsd: 0,
        statuteOrForm: "IRS Form W-8BEN",
      });
    }
  }

  // 7. Missing Contractor Withholding Certificates
  const badContractors = (input.contractors ?? []).filter((c) => !c.hasValidTaxCertificate && c.paidYtdIls > 0);
  if (badContractors.length > 0) {
    const totalPaid = badContractors.reduce((s, c) => s + c.paidYtdIls, 0);
    // Statutory backup withholding exposure (~30% in IL without אישור ניכוי מס במקור)
    const backupExposureIls = totalPaid * 0.3;
    add({
      id: "gate:contractor-certs",
      priority: totalPaid >= 10000 ? "P0_BLOCKER" : "P1_URGENT",
      category: "contractor-certificates",
      jurisdiction: badContractors.some((c) => c.country === "IL") ? "IL" : "US",
      title: `Missing Contractor Tax Certificates (${badContractors.length})`,
      detail: `Paid ${totalPaid.toFixed(0)} ILS across ${badContractors.map((c) => c.vendorName).join(", ")} without valid withholding exemption / W-8 / W-9 certificates.`,
      penaltyExposureIls: backupExposureIls,
      penaltyExposureUsd: backupExposureIls / usdIls,
      statuteOrForm: "IL Ordinance §164 / IRS 1099-NEC & W-8BEN",
      actionRequired: "Collect אישור ניכוי מס במקור + ניהול ספרים (IL) or W-9 / W-8BEN (US/foreign) before next contractor payout.",
    });
  } else if ((input.contractors?.length ?? 0) > 0) {
    add({
      id: "gate:contractor-certs",
      priority: "COMPLETE",
      category: "contractor-certificates",
      jurisdiction: "INTERNAL",
      title: "Contractor Tax Certificates Complete",
      detail: `All ${input.contractors!.length} contractor(s) have valid withholding certificates on file.`,
      penaltyExposureIls: 0,
      penaltyExposureUsd: 0,
    });
  }

  // 8. Bookkeeping Hygiene (Unreviewed Txns, Unreconciled Months, Missing Receipts)
  if (input.bookkeeping) {
    const unrev = Math.max(0, input.bookkeeping.unreviewedTransactionsCount ?? 0);
    const unrec = Math.max(0, input.bookkeeping.unreconciledMonthsCount ?? 0);
    const missRec = Math.max(0, input.bookkeeping.missingReceiptsCount ?? 0);
    const missAmt = Math.max(0, input.bookkeeping.missingReceiptsAmountIls ?? 0);

    add({
      id: "gate:hygiene-unreviewed",
      priority: unrev === 0 ? "COMPLETE" : unrev >= 15 ? "P1_URGENT" : "P2_UPCOMING",
      category: "bookkeeping-hygiene",
      jurisdiction: "INTERNAL",
      title: unrev === 0 ? "Zero Uncategorized Transactions" : `${unrev} Unreviewed Transaction(s)`,
      detail: unrev === 0 ? "Every ledger transaction is classified." : `${unrev} ledger row(s) sit in "ask" and distort P&L and tax estimates.`,
      penaltyExposureIls: 0,
      penaltyExposureUsd: 0,
      ...(unrev > 0 ? { actionRequired: "Classify remaining 'ask' transactions and save recurring rules." } : {}),
    });

    add({
      id: "gate:hygiene-reconciliation",
      priority: unrec === 0 ? "COMPLETE" : unrec >= 2 ? "P1_URGENT" : "P2_UPCOMING",
      category: "bookkeeping-hygiene",
      jurisdiction: "INTERNAL",
      title: unrec === 0 ? "All Statement Months Reconciled" : `${unrec} Unreconciled Statement Month(s)`,
      detail: unrec === 0 ? "Bank and processor statement anchors match ledger balances." : `${unrec} month(s) lack verified statement balance reconciliation.`,
      penaltyExposureIls: 0,
      penaltyExposureUsd: 0,
      ...(unrec > 0 ? { actionRequired: "Import missing bank/processor statements and lock reconciled months." } : {}),
    });

    // Disallowed deduction tax exposure (~30% marginal rate on undocumented expenses)
    const disallowExposureIls = missAmt * 0.3;
    add({
      id: "gate:hygiene-receipts",
      priority: missRec === 0 ? "COMPLETE" : missRec >= 5 || missAmt >= 5000 ? "P1_URGENT" : "P2_UPCOMING",
      category: "bookkeeping-hygiene",
      jurisdiction: "INTERNAL",
      title: missRec === 0 ? "All Expense Receipts Attached" : `${missRec} Missing Expense Receipt(s)`,
      detail:
        missRec === 0
          ? "Every deductible expense carries supporting documentation."
          : `${missRec} expense(s)${missAmt > 0 ? ` (${missAmt.toFixed(0)} ILS)` : ""} lack tax invoices / receipts — disallowed under הוראות ניהול ספרים & IRC §274.`,
      penaltyExposureIls: disallowExposureIls,
      penaltyExposureUsd: disallowExposureIls / usdIls,
      ...(missRec > 0 ? { actionRequired: "Attach vendor invoices/receipts to open expense rows." } : {}),
    });
  }

  // 9. Tax-Reserve Shortfall Gate
  if (input.taxReserve) {
    const { requiredReserveIls: req, earmarkedReserveCashIls: earmark, totalLiquidCashIls: liquid } = input.taxReserve;
    if (liquid + 0.01 < req) {
      const gap = req - liquid;
      add({
        id: "gate:tax-reserve",
        priority: "P0_BLOCKER",
        category: "tax-reserve",
        jurisdiction: "IL",
        title: "Liquid Cash Below Accrued Tax Liability",
        detail: `Total liquid cash (${liquid.toFixed(0)} ILS) is ${gap.toFixed(0)} ILS short of accrued tax/VAT/BTL liability (${req.toFixed(0)} ILS).`,
        penaltyExposureIls: gap * 0.06,
        penaltyExposureUsd: (gap * 0.06) / usdIls,
        statuteOrForm: "Income Tax Ordinance §159א / BTL Linkage",
        actionRequired: "Halt distributions/CapEx immediately and rebuild tax reserve from next payouts.",
      });
    } else if (earmark + 0.01 < req) {
      const gap = req - earmark;
      add({
        id: "gate:tax-reserve",
        priority: "P1_URGENT",
        category: "tax-reserve",
        jurisdiction: "INTERNAL",
        title: `Tax-Reserve Sub-Account Underfunded by ${gap.toFixed(0)} ILS`,
        detail: `Earmarked reserve holds ${earmark.toFixed(0)} ILS vs ${req.toFixed(0)} ILS required (operating cash covers the difference).`,
        penaltyExposureIls: 0,
        penaltyExposureUsd: 0,
        actionRequired: `Sweep ${gap.toFixed(0)} ILS (${(gap / usdIls).toFixed(0)} USD) into dedicated tax-reserve sub-account.`,
      });
    } else {
      add({
        id: "gate:tax-reserve",
        priority: "COMPLETE",
        category: "tax-reserve",
        jurisdiction: "INTERNAL",
        title: "Tax Reserve 100% Ring-Fenced",
        detail: `Earmarked reserve (${earmark.toFixed(0)} ILS) fully covers ${req.toFixed(0)} ILS accrued obligations.`,
        penaltyExposureIls: 0,
        penaltyExposureUsd: 0,
      });
    }
  }

  // 10. Form 1219 (הצהרת הון) Unexplained Net-Worth Variance Gate
  if (input.capitalDeclaration) {
    const diff = input.capitalDeclaration.unexplainedDifferenceIls;
    const absDiff = Math.abs(diff);
    const tol = input.capitalDeclaration.toleranceIls ?? 5000;
    const unlinked = input.capitalDeclaration.unlinkedCrossBorderCount ?? 0;

    if (absDiff > tol || unlinked > 0) {
      // Unexplained positive capital increase can be assessed at ~47% marginal tax + penalties!
      const estTaxExposureIls = diff > tol ? diff * 0.47 : 0;
      add({
        id: "gate:capital-declaration-1219",
        priority: absDiff > tol * 2 || (diff > tol && unlinked > 0) ? "P0_BLOCKER" : "P1_URGENT",
        category: "capital-declaration-1219",
        jurisdiction: "IL",
        title: `Form 1219 Net-Worth Variance (${diff >= 0 ? "+" : ""}${diff.toFixed(0)} ILS)`,
        detail: `Unexplained capital difference (הפרש הון לא מוסבר) of ${diff.toFixed(0)} ILS${unlinked > 0 ? ` and ${unlinked} unlinked cross-border transfer(s)` : ""}.`,
        penaltyExposureIls: estTaxExposureIls,
        penaltyExposureUsd: estTaxExposureIls / usdIls,
        statuteOrForm: "Income Tax Ordinance §135(1) / Form 1219",
        actionRequired: "Reconcile cross-border LLC->IL transfers, verify historical-cost asset basis, and complete living-expense schedule.",
      });
    } else {
      add({
        id: "gate:capital-declaration-1219",
        priority: "COMPLETE",
        category: "capital-declaration-1219",
        jurisdiction: "IL",
        title: "Form 1219 Net-Worth Bridge Reconciled",
        detail: `Net-worth bridge variance (${diff.toFixed(0)} ILS) is within the ${tol.toFixed(0)} ILS reconciliation tolerance.`,
        penaltyExposureIls: 0,
        penaltyExposureUsd: 0,
        statuteOrForm: "Form 1219",
      });
    }
  }

  // Deterministic ordering: Priority -> Earliest Due Date -> Highest Penalty Exposure -> ID
  const queue = [...items].sort(
    (a, b) =>
      PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority] ||
      (a.dueDate ?? "9999-99-99").localeCompare(b.dueDate ?? "9999-99-99") ||
      b.penaltyExposureIls - a.penaltyExposureIls ||
      a.id.localeCompare(b.id),
  );

  const counts: Record<CompliancePriority, number> = {
    P0_BLOCKER: 0,
    P1_URGENT: 0,
    P2_UPCOMING: 0,
    COMPLETE: 0,
  };
  for (const it of queue) counts[it.priority]++;

  const mustDoNow = queue.filter((i) => i.priority === "P0_BLOCKER" || i.priority === "P1_URGENT");
  const missingItems = queue.filter((i) => i.priority !== "COMPLETE");
  const completedItems = queue.filter((i) => i.priority === "COMPLETE");

  const penaltyItems: PenaltyExposureItem[] = queue
    .filter((i) => i.priority !== "COMPLETE" && i.penaltyExposureIls > 0)
    .map((i) => ({
      id: i.id,
      title: i.title,
      amountIls: i.penaltyExposureIls,
      amountUsd: i.penaltyExposureUsd,
      statute: i.statuteOrForm ?? "Statutory Exposure",
    }));

  const totalPenaltyIls = r2(penaltyItems.reduce((s, p) => s + p.amountIls, 0));
  const totalPenaltyUsd = r2(penaltyItems.reduce((s, p) => s + p.amountUsd, 0));

  // Readiness score in [0, 100]: starts at 100, deducts 25 per P0_BLOCKER, 10 per P1_URGENT, 4 per P2_UPCOMING
  const rawScore = 100 - counts.P0_BLOCKER * 25 - counts.P1_URGENT * 10 - counts.P2_UPCOMING * 4;
  const readinessScore = Math.max(0, Math.min(100, Math.round(rawScore)));

  return {
    today: input.today,
    usdIlsRate: r2(usdIls),
    queue,
    mustDoNow,
    missingItems,
    completedItems,
    counts,
    penaltyExposure: {
      totalIls: totalPenaltyIls,
      totalUsd: totalPenaltyUsd,
      items: penaltyItems,
    },
    readinessScore,
  };
}
