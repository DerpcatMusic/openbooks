// Pure, deterministic view-model for the /home Active Compliance Cockpit & Tax-Reserve Ring-Fence.
// Separates Total Cash from Ring-Fenced Tax & Statutory Reserves (Income Tax, Bituach Leumi, Mandatory Pension,
// VAT, and US state fees) so founders never mistake unpaid tax liabilities for spendable runway, and evaluates
// cross-border Israeli + US compliance items into "blocked" | "must_do" | "done".

export type ComplianceStatus = "blocked" | "must_do" | "done";
export type ComplianceSeverity = "critical" | "warn" | "info" | "good";
export type ComplianceCategory = "il_vat" | "cross_border" | "il_btl_pension" | "us_5472" | "us_state" | "bookkeeping";

export interface TaxReserveBreakdown {
  /** Unpaid income tax after withholding & advances (≥ 0). */
  incomeTax: number;
  /** Unpaid Bituach Leumi & health insurance dues after recorded advances (≥ 0). */
  bituachLeumi: number;
  /** Unfunded statutory mandatory self-employed pension deposit due by Dec 31 (≥ 0). */
  mandatoryPension: number;
  /** Unpaid net VAT collected on sales less reclaimable input VAT (≥ 0). */
  vatNet: number;
  /** Unpaid US state annual report / franchise fees (e.g. Wyoming $60, Delaware $300) (≥ 0). */
  stateFees: number;
  /** Total ring-fenced tax & statutory reserve in display currency. */
  total: number;
}

export interface SpendableSummary {
  currency: string;
  totalCash: number;
  reserve: TaxReserveBreakdown;
  /** True free cash after subtracting all unpaid tax, BTL, mandatory pension, VAT, and state reserves. */
  spendableCash: number;
  /** Percentage of total cash ring-fenced for tax/statutory obligations (0..100). */
  reserveSharePct: number;
  monthlyBurn: number;
  /** Months of runway based on raw bank cash (null when monthlyBurn <= 0). */
  grossRunwayMonths: number | null;
  /** Months of runway based on spendable after-tax cash (null when monthlyBurn <= 0). */
  unencumberedRunwayMonths: number | null;
}

export interface PaturGauge {
  turnover: number;
  ceiling: number;
  pct: number;
  remaining: number;
  level: "ok" | "warn" | "critical" | "breach";
}

export interface ComplianceItem {
  id: string;
  status: ComplianceStatus;
  severity: ComplianceSeverity;
  category: ComplianceCategory;
  titleKey: string;
  titleParams?: Record<string, string | number>;
  detailKey: string;
  detailParams?: Record<string, string | number>;
  badge?: string;
  href: string;
  progressPct?: number;
}

export interface IlCockpitContext {
  bizType: string | null;
  vatStatus?: "patur" | "murshe";
  /** Annual business turnover in ILS (including 0%-VAT export revenue). */
  turnover: number;
  /** Osek Patur / Zair statutory turnover ceiling in ILS (default 122,833 for 2026). */
  paturCeiling?: number;
  /** Net unpaid income tax balance in ILS (> 0 owed, <= 0 covered/refund). */
  incomeTaxBalance: number;
  /** Full-year estimated Bituach Leumi + health dues in ILS. */
  annualBlAndHealth: number;
  /** Bituach Leumi advances already paid for the year in ILS. */
  blAdvancesPaid: number;
  blAdvancesEnabled: boolean;
  /** Monthly income basis currently declared to Bituach Leumi in ILS. */
  declaredBlMonthly: number;
  /** Actual annualized monthly business profit in ILS. */
  actualMonthlyProfit: number;
  /** Mandatory self-employed pension required under law in ILS. */
  mandatoryPensionRequired: number;
  /** Self-employed pension deposited so far this year in ILS. */
  pensionDeposited: number;
  /** Maximum deductible Keren Hishtalmut deposit (4.5% up to cap) in ILS. */
  khMaxDeductible: number;
  /** Keren Hishtalmut deposited so far this year in ILS. */
  khDeposited: number;
  /** Unpaid net VAT liability in ILS. */
  vatNetUnpaid: number;
  /** Whether the taxpayer holds a foreign LLC / foreign entity. */
  hasForeignLlc: boolean;
  /** Whether Osek Zair 30% deemed deduction is disqualified (e.g. ITO §87ד / Circular 7/2025 §3.3). */
  zairExcluded: boolean;
  /** Count of foreign entities whose Circular 5/2004 Israeli classification is still "unresolved". */
  unresolvedForeignCount: number;
  /** Whether Form 150 (foreign entity holding declaration) is marked filed for the return year. */
  form150Done: boolean;
  /** FX multiplier from ILS to the cockpit's `currency` (1 when cockpit currency is ILS). */
  toDisplayFx?: number;
}

export interface UsCockpitContext {
  bizType: string | null;
  /** Two-letter state code or full state name (e.g. "WY", "Wyoming", "DE"). */
  state: string;
  /** ISO formation date YYYY-MM-DD (used for Wyoming 1st-of-anniversary-month due date). */
  formed: string;
  /** Foreign-owned US Disregarded Entity (or foreign-owned corp) subject to Form 5472. */
  requires5472: boolean;
  /** Tax year currently due for Form 5472 (typically `year - 1` before Apr 15, or `year`). */
  filingYear5472: number;
  /** Whether Form 5472 + Pro-Forma 1120 is marked filed for `filingYear5472`. */
  form5472Done: boolean;
  /** Count of missing/invalid fields returned by `validate5472()` (EIN, FTIN, Part VII, etc.). */
  form5472IssuesCount: number;
  /** Statutory strict-liability penalty under IRC §6038A (default $25,000). */
  form5472PenaltyUsd?: number;
  /** IRS Ogden international 5472 fax number (default "855-887-7737"). */
  form5472Fax?: string;
  /** Whether Wyoming annual report (`us.wy.annual`) is marked filed for `year`. */
  wyAnnualDone: boolean;
  /** Minimum Wyoming license tax in USD (default $60). */
  wyMinFeeUsd?: number;
  /** Whether Delaware annual tax (`us.de.llc` / `us.de.corp`) is marked filed for `year`. */
  deAnnualDone?: boolean;
  /** Delaware annual LLC tax in USD (default $300). */
  deTaxFeeUsd?: number;
  /** Unpaid US federal/state income tax in USD (0 for non-ECI disregarded LLC). */
  usTaxDueUsd?: number;
  /** FX multiplier from USD to the cockpit's `currency` (1 when cockpit currency is USD). */
  toDisplayFx?: number;
}

export interface HygieneContext {
  unreviewedCount: number;
  pendingTransfersCount: number;
  missingReceiptsCount: number;
  missingReceiptsHref?: string;
}

export interface CockpitInput {
  todayIso: string;
  year: number;
  currency: string;
  totalCash: number;
  monthlyBurn: number;
  il?: IlCockpitContext | null;
  us?: UsCockpitContext | null;
  hygiene: HygieneContext;
}

export interface CockpitModel {
  cash: SpendableSummary;
  paturGauge: PaturGauge | null;
  items: ComplianceItem[];
  counts: {
    blocked: number;
    mustDo: number;
    done: number;
  };
}

const r2 = (n: number) => Math.round((Number.isFinite(n) ? n : 0) * 100) / 100;
const pos = (n: number) => Math.max(0, Number.isFinite(n) ? n : 0);

/** Whole calendar days from `fromIso` to `toIso` (negative when `toIso` is in the past). */
export function diffDays(fromIso: string, toIso: string): number {
  const a = Date.parse(`${fromIso.slice(0, 10)}T00:00:00Z`);
  const b = Date.parse(`${toIso.slice(0, 10)}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 0;
  return Math.round((b - a) / 86_400_000);
}

/** Evaluate Israeli Osek Patur / Zair VAT-exempt turnover ceiling (80% warn, 95% critical, 100% breach). */
export function evaluatePaturGauge(turnover: number, ceiling = 122_833): PaturGauge {
  const safeCeil = Math.max(1, ceiling);
  const t = pos(turnover);
  const pct = (t / safeCeil) * 100;
  const level: PaturGauge["level"] = pct >= 100 ? "breach" : pct >= 95 ? "critical" : pct >= 80 ? "warn" : "ok";
  return {
    turnover: r2(t),
    ceiling: safeCeil,
    pct: Math.round(pct * 10) / 10,
    remaining: r2(Math.max(0, safeCeil - t)),
    level,
  };
}

/** Compute the 1st day of the formation anniversary month in `year` for Wyoming LLC annual reports. */
export function wyomingAnniversaryDue(formed: string, year: number): string | null {
  const m = /^\d{4}-(\d{2})-\d{2}$/.exec(formed.trim());
  if (!m) return null;
  const month = Number(m[1]);
  if (month < 1 || month > 12) return null;
  return `${year}-${String(month).padStart(2, "0")}-01`;
}

const STATUS_RANK: Record<ComplianceStatus, number> = {
  blocked: 0,
  must_do: 1,
  done: 2,
};

const SEVERITY_RANK: Record<ComplianceSeverity, number> = {
  critical: 0,
  warn: 1,
  info: 2,
  good: 3,
};

export function buildCockpit(input: CockpitInput): CockpitModel {
  const { todayIso, year, currency, hygiene } = input;
  const totalCash = r2(input.totalCash);
  const monthlyBurn = pos(input.monthlyBurn);

  const ilFx = input.il?.toDisplayFx ?? 1;
  const usFx = input.us?.toDisplayFx ?? 1;

  // 1. Ring-fenced tax & statutory reserve calculation
  const ilIncomeTax = input.il ? pos(input.il.incomeTaxBalance) * ilFx : 0;
  const usIncomeTax = input.us ? pos(input.us.usTaxDueUsd ?? 0) * usFx : 0;
  const incomeTax = r2(ilIncomeTax + usIncomeTax);

  const bituachLeumi = input.il ? r2(pos(input.il.annualBlAndHealth - input.il.blAdvancesPaid) * ilFx) : 0;
  const mandatoryPension = input.il ? r2(pos(input.il.mandatoryPensionRequired - input.il.pensionDeposited) * ilFx) : 0;
  const vatNet = input.il ? r2(pos(input.il.vatNetUnpaid) * ilFx) : 0;

  let rawStateFeesUsd = 0;
  if (input.us) {
    const st = input.us.state.trim().toUpperCase();
    const isWy = st === "WY" || st === "WYOMING";
    const isDe = st === "DE" || st === "DELAWARE";
    if (isWy && !input.us.wyAnnualDone) rawStateFeesUsd += input.us.wyMinFeeUsd ?? 60;
    if (isDe && !input.us.deAnnualDone) rawStateFeesUsd += input.us.deTaxFeeUsd ?? 300;
  }
  const stateFees = r2(rawStateFeesUsd * usFx);

  const totalReserve = r2(incomeTax + bituachLeumi + mandatoryPension + vatNet + stateFees);
  const spendableCash = r2(totalCash - totalReserve);
  const reserveSharePct = totalCash > 0 ? Math.min(100, Math.round((totalReserve / totalCash) * 1000) / 10) : totalReserve > 0 ? 100 : 0;

  const grossRunwayMonths = monthlyBurn > 0 ? Math.round(Math.max(0, totalCash / monthlyBurn) * 10) / 10 : null;
  const unencumberedRunwayMonths = monthlyBurn > 0 ? Math.round((spendableCash / monthlyBurn) * 10) / 10 : null;

  const items: ComplianceItem[] = [];
  let paturGauge: PaturGauge | null = null;

  // 2. Israeli Compliance Checks
  if (input.il) {
    const il = input.il;
    const isPaturVat = il.bizType === "osek-patur" || (il.bizType === "osek-zair" && il.vatStatus !== "murshe");
    const isOsek = (il.bizType ?? "").startsWith("osek-");

    // 2a. Israeli Osek Patur ₪122,833 turnover gauge (80% warning / 95% critical / 100% breach, incl. 0% exports)
    if (isPaturVat) {
      const ceiling = il.paturCeiling || 122_833;
      paturGauge = evaluatePaturGauge(il.turnover, ceiling);
      const pctRound = Math.round(paturGauge.pct);
      if (paturGauge.level === "breach") {
        items.push({
          id: "il-patur-ceiling",
          status: "blocked",
          severity: "critical",
          category: "il_vat",
          titleKey: "cockpit.patur.breachTitle",
          titleParams: { pct: pctRound },
          detailKey: "cockpit.patur.breachDetail",
          detailParams: { turnover: Math.round(paturGauge.turnover).toLocaleString("en-US"), ceiling: Math.round(ceiling).toLocaleString("en-US") },
          badge: `${pctRound}%`,
          href: "/settings",
          progressPct: Math.min(100, paturGauge.pct),
        });
      } else if (paturGauge.level === "critical") {
        items.push({
          id: "il-patur-ceiling",
          status: "must_do",
          severity: "critical",
          category: "il_vat",
          titleKey: "cockpit.patur.critTitle",
          titleParams: { pct: pctRound },
          detailKey: "cockpit.patur.critDetail",
          detailParams: { left: Math.round(paturGauge.remaining).toLocaleString("en-US"), ceiling: Math.round(ceiling).toLocaleString("en-US") },
          badge: `${pctRound}%`,
          href: "/invoices",
          progressPct: paturGauge.pct,
        });
      } else if (paturGauge.level === "warn") {
        items.push({
          id: "il-patur-ceiling",
          status: "must_do",
          severity: "warn",
          category: "il_vat",
          titleKey: "cockpit.patur.warnTitle",
          titleParams: { pct: pctRound },
          detailKey: "cockpit.patur.warnDetail",
          detailParams: { left: Math.round(paturGauge.remaining).toLocaleString("en-US"), ceiling: Math.round(ceiling).toLocaleString("en-US") },
          badge: `${pctRound}%`,
          href: "/invoices",
          progressPct: paturGauge.pct,
        });
      } else {
        items.push({
          id: "il-patur-ceiling",
          status: "done",
          severity: "good",
          category: "il_vat",
          titleKey: "cockpit.patur.okTitle",
          titleParams: { pct: pctRound },
          detailKey: "cockpit.patur.okDetail",
          detailParams: { left: Math.round(paturGauge.remaining).toLocaleString("en-US"), ceiling: Math.round(ceiling).toLocaleString("en-US") },
          badge: `${pctRound}%`,
          href: "/tax/il",
          progressPct: paturGauge.pct,
        });
      }
    }

    // 2b. Foreign LLC + Osek Zair conflict alert (ITO §87ד + Circular 5/2004 + Form 150)
    if (il.hasForeignLlc || il.zairExcluded) {
      if (il.bizType === "osek-zair" && (il.hasForeignLlc || il.zairExcluded)) {
        items.push({
          id: "il-foreign-zair-conflict",
          status: "blocked",
          severity: "critical",
          category: "cross_border",
          titleKey: "cockpit.cb.zairConflictTitle",
          detailKey: "cockpit.cb.zairConflictDetail",
          badge: "§87ד · 5/2004",
          href: "/you#cross-border",
        });
      } else if (il.unresolvedForeignCount > 0) {
        items.push({
          id: "il-foreign-zair-conflict",
          status: "blocked",
          severity: "warn",
          category: "cross_border",
          titleKey: "cockpit.cb.unresolvedTitle",
          titleParams: { n: il.unresolvedForeignCount },
          detailKey: "cockpit.cb.unresolvedDetail",
          badge: "5/2004 · 150",
          href: "/you#cross-border",
        });
      } else if (!il.form150Done) {
        items.push({
          id: "il-foreign-zair-conflict",
          status: "must_do",
          severity: "warn",
          category: "cross_border",
          titleKey: "cockpit.cb.form150Title",
          titleParams: { y: year },
          detailKey: "cockpit.cb.form150Detail",
          badge: "Form 150",
          href: "/filings",
        });
      } else {
        items.push({
          id: "il-foreign-zair-conflict",
          status: "done",
          severity: "good",
          category: "cross_border",
          titleKey: "cockpit.cb.okTitle",
          detailKey: "cockpit.cb.okDetail",
          badge: "Form 150",
          href: "/you#cross-border",
        });
      }
    }

    // 2c-1. Bituach Leumi 15% advance drift check
    if (isOsek) {
      if (!il.blAdvancesEnabled) {
        items.push({
          id: "il-btl-drift",
          status: "must_do",
          severity: "warn",
          category: "il_btl_pension",
          titleKey: "cockpit.btl.offTitle",
          detailKey: "cockpit.btl.offDetail",
          href: "/filings/advances",
        });
      } else {
        const declared = Math.max(0, il.declaredBlMonthly);
        const actual = Math.max(0, il.actualMonthlyProfit);
        const diff = actual - declared;
        const base = Math.max(1, declared || actual);
        const driftPct = Math.round((Math.abs(diff) / base) * 100);
        if (Math.abs(diff) >= 400 && driftPct >= 15) {
          items.push({
            id: "il-btl-drift",
            status: "must_do",
            severity: diff > 0 ? "warn" : "info",
            category: "il_btl_pension",
            titleKey: diff > 0 ? "cockpit.btl.underTitle" : "cockpit.btl.overTitle",
            titleParams: { pct: driftPct },
            detailKey: diff > 0 ? "cockpit.btl.underDetail" : "cockpit.btl.overDetail",
            detailParams: {
              actual: Math.round(actual).toLocaleString("en-US"),
              declared: Math.round(declared).toLocaleString("en-US"),
            },
            badge: `${diff > 0 ? "+" : "−"}${driftPct}%`,
            href: "/filings/advances",
          });
        } else {
          items.push({
            id: "il-btl-drift",
            status: "done",
            severity: "good",
            category: "il_btl_pension",
            titleKey: "cockpit.btl.okTitle",
            detailKey: "cockpit.btl.okDetail",
            detailParams: { declared: Math.round(declared).toLocaleString("en-US") },
            href: "/filings/advances",
          });
        }
      }

      // 2c-2. Dec 31 Mandatory Pension & Keren Hishtalmut deposit countdown
      const daysToDec31 = diffDays(todayIso, `${year}-12-31`);
      const pensionGap = pos(il.mandatoryPensionRequired - il.pensionDeposited);
      const khGap = pos(il.khMaxDeductible - il.khDeposited);
      if (daysToDec31 >= 0 && pensionGap > 100) {
        items.push({
          id: "il-dec31-pension",
          status: "must_do",
          severity: daysToDec31 <= 45 ? "critical" : "warn",
          category: "il_btl_pension",
          titleKey: "cockpit.pension.dueTitle",
          titleParams: { days: daysToDec31 },
          detailKey: "cockpit.pension.dueDetail",
          detailParams: {
            pension: Math.round(pensionGap).toLocaleString("en-US"),
            kh: Math.round(khGap).toLocaleString("en-US"),
          },
          badge: daysToDec31 <= 60 ? `${daysToDec31}d → Dec 31` : "Dec 31",
          href: "/taxximizer",
        });
      } else if (daysToDec31 >= 0 && daysToDec31 <= 60 && khGap > 250) {
        items.push({
          id: "il-dec31-pension",
          status: "must_do",
          severity: "info",
          category: "il_btl_pension",
          titleKey: "cockpit.pension.khTitle",
          titleParams: { days: daysToDec31 },
          detailKey: "cockpit.pension.khDetail",
          detailParams: { kh: Math.round(khGap).toLocaleString("en-US") },
          badge: `${daysToDec31}d → Dec 31`,
          href: "/taxximizer",
        });
      } else if (il.mandatoryPensionRequired > 0 || il.pensionDeposited > 0) {
        items.push({
          id: "il-dec31-pension",
          status: "done",
          severity: "good",
          category: "il_btl_pension",
          titleKey: "cockpit.pension.okTitle",
          detailKey: "cockpit.pension.okDetail",
          badge: "§47 · §17(5א)",
          href: "/tax/il",
        });
      }
    }
  }

  // 3. US LLC / Cross-Border Compliance Checks
  if (input.us) {
    const us = input.us;
    const fax = us.form5472Fax || "855-887-7737";
    const penalty = (us.form5472PenaltyUsd ?? 25_000).toLocaleString("en-US");

    // 3a. US Form 5472 + Pro-Forma 1120 readiness ($25,000 strict-liability badge, April 15 deadline, fax 855-887-7737)
    if (us.requires5472) {
      const due5472 = `${us.filingYear5472 + 1}-04-15`;
      const daysTo5472 = diffDays(todayIso, due5472);
      if (us.form5472Done) {
        items.push({
          id: "us-5472-readiness",
          status: "done",
          severity: "good",
          category: "us_5472",
          titleKey: "cockpit.us5472.doneTitle",
          titleParams: { y: us.filingYear5472 },
          detailKey: "cockpit.us5472.doneDetail",
          detailParams: { fax },
          badge: "5472 + 1120",
          href: "/tax/us",
        });
      } else if (us.form5472IssuesCount > 0) {
        items.push({
          id: "us-5472-readiness",
          status: "blocked",
          severity: "critical",
          category: "us_5472",
          titleKey: "cockpit.us5472.blockedTitle",
          titleParams: { n: us.form5472IssuesCount, y: us.filingYear5472 },
          detailKey: "cockpit.us5472.blockedDetail",
          detailParams: { penalty, fax, due: due5472 },
          badge: `$${penalty}`,
          href: "/tax/us",
        });
      } else {
        items.push({
          id: "us-5472-readiness",
          status: "must_do",
          severity: daysTo5472 <= 45 ? "critical" : "warn",
          category: "us_5472",
          titleKey: "cockpit.us5472.readyTitle",
          titleParams: { y: us.filingYear5472 },
          detailKey: "cockpit.us5472.readyDetail",
          detailParams: { penalty, fax, due: due5472 },
          badge: `$${penalty} · ${fax}`,
          href: "/tax/us",
        });
      }
    }

    // 3b. Wyoming Annual Report ($60, 1st day of formation anniversary month) / State Standing
    const st = us.state.trim().toUpperCase();
    const isWy = st === "WY" || st === "WYOMING";
    const isDe = st === "DE" || st === "DELAWARE";
    const isLlcOrCorp = !!us.bizType && us.bizType !== "sole-prop";

    if (isWy && isLlcOrCorp) {
      const wyDue = wyomingAnniversaryDue(us.formed, year);
      const wyFee = us.wyMinFeeUsd ?? 60;
      if (us.wyAnnualDone) {
        items.push({
          id: "us-wy-annual",
          status: "done",
          severity: "good",
          category: "us_state",
          titleKey: "cockpit.wy.doneTitle",
          titleParams: { y: year },
          detailKey: "cockpit.wy.doneDetail",
          detailParams: { fee: wyFee },
          badge: `$${wyFee}`,
          href: "/filings",
        });
      } else if (!wyDue) {
        items.push({
          id: "us-wy-annual",
          status: "blocked",
          severity: "warn",
          category: "us_state",
          titleKey: "cockpit.wy.missingDateTitle",
          detailKey: "cockpit.wy.missingDateDetail",
          detailParams: { fee: wyFee },
          badge: `$${wyFee} · WY`,
          href: "/filings",
        });
      } else {
        const daysWy = diffDays(todayIso, wyDue);
        items.push({
          id: "us-wy-annual",
          status: "must_do",
          severity: daysWy <= 30 ? "critical" : "warn",
          category: "us_state",
          titleKey: daysWy < 0 ? "cockpit.wy.overdueTitle" : "cockpit.wy.dueTitle",
          titleParams: { due: wyDue, fee: wyFee },
          detailKey: "cockpit.wy.dueDetail",
          detailParams: { due: wyDue, fee: wyFee },
          badge: `$${wyFee} · ${wyDue.slice(5)}`,
          href: "/filings",
        });
      }
    } else if (isDe && isLlcOrCorp) {
      const deDue = `${year}-06-01`;
      const deFee = us.deTaxFeeUsd ?? 300;
      items.push({
        id: "us-de-annual",
        status: us.deAnnualDone ? "done" : "must_do",
        severity: us.deAnnualDone ? "good" : diffDays(todayIso, deDue) <= 30 ? "critical" : "warn",
        category: "us_state",
        titleKey: us.deAnnualDone ? "cockpit.de.doneTitle" : "cockpit.de.dueTitle",
        titleParams: { y: year, due: deDue, fee: deFee },
        detailKey: "cockpit.de.detail",
        detailParams: { due: deDue, fee: deFee },
        badge: `$${deFee} · DE`,
        href: "/filings",
      });
    } else if (isLlcOrCorp && !st) {
      items.push({
        id: "us-state-missing",
        status: "blocked",
        severity: "warn",
        category: "us_state",
        titleKey: "cockpit.state.missingTitle",
        detailKey: "cockpit.state.missingDetail",
        href: "/filings",
      });
    }
  }

  // 4. Bookkeeping & Audit Hygiene Checks
  if (hygiene.unreviewedCount > 0) {
    items.push({
      id: "hygiene-unreviewed",
      status: "must_do",
      severity: "warn",
      category: "bookkeeping",
      titleKey: "cockpit.hygiene.unreviewedTitle",
      titleParams: { n: hygiene.unreviewedCount },
      detailKey: "cockpit.hygiene.unreviewedDetail",
      badge: String(hygiene.unreviewedCount),
      href: "/review",
    });
  } else {
    items.push({
      id: "hygiene-unreviewed",
      status: "done",
      severity: "good",
      category: "bookkeeping",
      titleKey: "cockpit.hygiene.reviewedOkTitle",
      detailKey: "cockpit.hygiene.reviewedOkDetail",
      href: "/transactions",
    });
  }

  if (hygiene.pendingTransfersCount > 0) {
    items.push({
      id: "hygiene-transfers",
      status: "must_do",
      severity: "warn",
      category: "bookkeeping",
      titleKey: "cockpit.hygiene.transfersTitle",
      titleParams: { n: hygiene.pendingTransfersCount },
      detailKey: "cockpit.hygiene.transfersDetail",
      badge: String(hygiene.pendingTransfersCount),
      href: "/transactions",
    });
  }

  if (hygiene.missingReceiptsCount > 0) {
    items.push({
      id: "hygiene-receipts",
      status: "must_do",
      severity: "info",
      category: "bookkeeping",
      titleKey: "cockpit.hygiene.receiptsTitle",
      titleParams: { n: hygiene.missingReceiptsCount },
      detailKey: "cockpit.hygiene.receiptsDetail",
      badge: String(hygiene.missingReceiptsCount),
      href: hygiene.missingReceiptsHref ?? "/bills",
    });
  } else {
    items.push({
      id: "hygiene-receipts",
      status: "done",
      severity: "good",
      category: "bookkeeping",
      titleKey: "cockpit.hygiene.receiptsOkTitle",
      detailKey: "cockpit.hygiene.receiptsOkDetail",
      href: hygiene.missingReceiptsHref ?? "/documents",
    });
  }

  items.sort((a, b) => STATUS_RANK[a.status] - STATUS_RANK[b.status] || SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity]);

  const counts = {
    blocked: items.filter((x) => x.status === "blocked").length,
    mustDo: items.filter((x) => x.status === "must_do").length,
    done: items.filter((x) => x.status === "done").length,
  };

  return {
    cash: {
      currency,
      totalCash,
      reserve: {
        incomeTax,
        bituachLeumi,
        mandatoryPension,
        vatNet,
        stateFees,
        total: totalReserve,
      },
      spendableCash,
      reserveSharePct,
      monthlyBurn,
      grossRunwayMonths,
      unencumberedRunwayMonths,
    },
    paturGauge,
    items,
    counts,
  };
}
