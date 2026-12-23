// Pure view-model for the /home cash reserve ring-fence & statutory compliance radar.
import { round2 as r2 } from "@openbooks/core";

export type ComplianceStatus = "blocked" | "must_do" | "done";
export type ComplianceSeverity = "critical" | "warn" | "info" | "good";
export type ComplianceCategory = "il_vat" | "cross_border" | "il_btl_pension" | "us_5472" | "us_state" | "bookkeeping";

export interface TaxReserveBreakdown {
  incomeTax: number;
  bituachLeumi: number;
  mandatoryPension: number;
  vatNet: number;
  stateFees: number;
  total: number;
}

export interface SpendableSummary {
  currency: string;
  totalCash: number;
  reserve: TaxReserveBreakdown;
  spendableCash: number;
  reserveSharePct: number;
  monthlyBurn: number;
  grossRunwayMonths: number | null;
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
  turnover: number;
  paturCeiling?: number;
  incomeTaxBalance: number;
  annualBlAndHealth: number;
  blAdvancesPaid: number;
  blAdvancesEnabled: boolean;
  declaredBlMonthly: number;
  actualMonthlyProfit: number;
  mandatoryPensionRequired: number;
  pensionDeposited: number;
  khMaxDeductible?: number;
  khDeposited?: number;
  vatNetUnpaid: number;
  hasForeignLlc: boolean;
  zairExcluded: boolean;
  unresolvedForeignCount: number;
  form150Done: boolean;
  toDisplayFx?: number;
}

export interface UsCockpitContext {
  bizType: string | null;
  state: string;
  formed: string;
  requires5472: boolean;
  filingYear5472: number;
  form5472Done: boolean;
  form5472IssuesCount: number;
  form5472PenaltyUsd?: number;
  form5472Fax?: string;
  wyAnnualDone: boolean;
  wyMinFeeUsd?: number;
  deAnnualDone?: boolean;
  deTaxFeeUsd?: number;
  usTaxDueUsd?: number;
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
  counts: { blocked: number; mustDo: number; done: number };
}

const pos = (n: number) => Math.max(0, Number.isFinite(n) ? n : 0);
const fmtInt = (n: number) => Math.round(n).toLocaleString("en-US");
const STATUS_RANK: Record<ComplianceStatus, number> = { blocked: 0, must_do: 1, done: 2 };
const SEVERITY_RANK: Record<ComplianceSeverity, number> = { critical: 0, warn: 1, info: 2, good: 3 };

const PATUR_META: Record<PaturGauge["level"], { status: ComplianceStatus; severity: ComplianceSeverity; key: string; href: string }> = {
  breach: { status: "blocked", severity: "critical", key: "breach", href: "/settings" },
  critical: { status: "must_do", severity: "critical", key: "crit", href: "/invoices" },
  warn: { status: "must_do", severity: "warn", key: "warn", href: "/invoices" },
  ok: { status: "done", severity: "good", key: "ok", href: "/tax/il" },
};

export function diffDays(fromIso: string, toIso: string): number {
  const a = Date.parse(`${fromIso.slice(0, 10)}T00:00:00Z`);
  const b = Date.parse(`${toIso.slice(0, 10)}T00:00:00Z`);
  return Number.isFinite(a) && Number.isFinite(b) ? Math.round((b - a) / 86_400_000) : 0;
}

export function evaluatePaturGauge(turnover: number, ceiling = 122_833): PaturGauge {
  const safeCeil = Math.max(1, ceiling);
  const t = pos(turnover);
  const pct = (t / safeCeil) * 100;
  const level: PaturGauge["level"] = pct >= 100 ? "breach" : pct >= 95 ? "critical" : pct >= 80 ? "warn" : "ok";
  return { turnover: r2(t), ceiling: safeCeil, pct: Math.round(pct * 10) / 10, remaining: r2(Math.max(0, safeCeil - t)), level };
}

export function wyomingAnniversaryDue(formed: string, year: number): string | null {
  const m = /^\d{4}-(\d{2})-\d{2}$/.exec(formed.trim());
  const month = m ? Number(m[1]) : 0;
  return month >= 1 && month <= 12 ? `${year}-${String(month).padStart(2, "0")}-01` : null;
}

const stateCode = (s: string) => {
  const st = s.trim().toUpperCase();
  return st === "WY" || st === "WYOMING" ? "WY" : st === "DE" || st === "DELAWARE" ? "DE" : st;
};

export function buildCockpit(input: CockpitInput): CockpitModel {
  const { todayIso, year, currency, hygiene, il, us } = input;
  const totalCash = r2(input.totalCash);
  const monthlyBurn = pos(input.monthlyBurn);
  const ilFx = il?.toDisplayFx ?? 1;
  const usFx = us?.toDisplayFx ?? 1;
  const usState = us ? stateCode(us.state) : "";

  const incomeTax = r2((il ? pos(il.incomeTaxBalance) * ilFx : 0) + (us ? pos(us.usTaxDueUsd ?? 0) * usFx : 0));
  const bituachLeumi = il ? r2(pos(il.annualBlAndHealth - il.blAdvancesPaid) * ilFx) : 0;
  const mandatoryPension = il ? r2(pos(il.mandatoryPensionRequired - il.pensionDeposited) * ilFx) : 0;
  const vatNet = il ? r2(pos(il.vatNetUnpaid) * ilFx) : 0;
  const rawStateFees = us
    ? (usState === "WY" && !us.wyAnnualDone ? (us.wyMinFeeUsd ?? 60) : 0) + (usState === "DE" && !us.deAnnualDone ? (us.deTaxFeeUsd ?? 300) : 0)
    : 0;
  const stateFees = r2(rawStateFees * usFx);

  const reserveTotal = r2(incomeTax + bituachLeumi + mandatoryPension + vatNet + stateFees);
  const spendableCash = r2(totalCash - reserveTotal);
  const reserveSharePct = totalCash > 0 ? Math.min(100, Math.round((reserveTotal / totalCash) * 1000) / 10) : reserveTotal > 0 ? 100 : 0;

  const items: ComplianceItem[] = [];
  const add = (it: ComplianceItem) => items.push(it);
  let paturGauge: PaturGauge | null = null;

  if (il) {
    const isPaturVat = il.bizType === "osek-patur" || (il.bizType === "osek-zair" && il.vatStatus !== "murshe");
    if (isPaturVat) {
      const ceiling = il.paturCeiling || 122_833;
      paturGauge = evaluatePaturGauge(il.turnover, ceiling);
      const m = PATUR_META[paturGauge.level];
      const pctRound = Math.round(paturGauge.pct);
      const detailParams: Record<string, string | number> =
        paturGauge.level === "breach"
          ? { turnover: fmtInt(paturGauge.turnover), ceiling: fmtInt(ceiling) }
          : { left: fmtInt(paturGauge.remaining), ceiling: fmtInt(ceiling) };
      add({
        id: "il-patur-ceiling",
        status: m.status,
        severity: m.severity,
        category: "il_vat",
        titleKey: `cockpit.patur.${m.key}Title`,
        titleParams: { pct: pctRound },
        detailKey: `cockpit.patur.${m.key}Detail`,
        detailParams,
        badge: `${pctRound}%`,
        href: m.href,
        progressPct: Math.min(100, paturGauge.pct),
      });
    }

    if (il.hasForeignLlc || il.zairExcluded) {
      if (il.bizType === "osek-zair") {
        add({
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
        add({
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
        add({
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
      }
    }

    if ((il.bizType ?? "").startsWith("osek-")) {
      if (!il.blAdvancesEnabled) {
        add({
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
        const driftPct = Math.round((Math.abs(diff) / Math.max(1, declared || actual)) * 100);
        if (Math.abs(diff) >= 400 && driftPct >= 15) {
          const under = diff > 0;
          add({
            id: "il-btl-drift",
            status: "must_do",
            severity: under ? "warn" : "info",
            category: "il_btl_pension",
            titleKey: under ? "cockpit.btl.underTitle" : "cockpit.btl.overTitle",
            titleParams: { pct: driftPct },
            detailKey: under ? "cockpit.btl.underDetail" : "cockpit.btl.overDetail",
            detailParams: { actual: fmtInt(actual), declared: fmtInt(declared) },
            badge: `${under ? "+" : "−"}${driftPct}%`,
            href: "/filings/advances",
          });
        } else {
          add({
            id: "il-btl-drift",
            status: "done",
            severity: "good",
            category: "il_btl_pension",
            titleKey: "cockpit.btl.okTitle",
            detailKey: "cockpit.btl.okDetail",
            detailParams: { declared: fmtInt(declared) },
            href: "/filings/advances",
          });
        }
      }

      const daysToDec31 = diffDays(todayIso, `${year}-12-31`);
      const pensionGap = pos(il.mandatoryPensionRequired - il.pensionDeposited);
      if (daysToDec31 >= 0 && pensionGap > 100) {
        add({
          id: "il-dec31-pension",
          status: "must_do",
          severity: daysToDec31 <= 45 ? "critical" : "warn",
          category: "il_btl_pension",
          titleKey: "cockpit.pension.dueTitle",
          titleParams: { days: daysToDec31 },
          detailKey: "cockpit.pension.dueDetail",
          detailParams: { pension: fmtInt(pensionGap), kh: fmtInt(pos((il.khMaxDeductible ?? 0) - (il.khDeposited ?? 0))) },
          badge: daysToDec31 <= 60 ? `${daysToDec31}d → Dec 31` : "Dec 31",
          href: "/tax/il",
        });
      }
    }
  }

  if (us) {
    if (us.requires5472) {
      const fax = us.form5472Fax || "855-887-7737";
      const penalty = fmtInt(us.form5472PenaltyUsd ?? 25_000);
      const due = `${us.filingYear5472 + 1}-04-15`;
      if (us.form5472Done) {
        add({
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
        add({
          id: "us-5472-readiness",
          status: "blocked",
          severity: "critical",
          category: "us_5472",
          titleKey: "cockpit.us5472.blockedTitle",
          titleParams: { n: us.form5472IssuesCount, y: us.filingYear5472 },
          detailKey: "cockpit.us5472.blockedDetail",
          detailParams: { penalty, fax, due },
          badge: `$${penalty}`,
          href: "/tax/us",
        });
      } else {
        add({
          id: "us-5472-readiness",
          status: "must_do",
          severity: diffDays(todayIso, due) <= 45 ? "critical" : "warn",
          category: "us_5472",
          titleKey: "cockpit.us5472.readyTitle",
          titleParams: { y: us.filingYear5472 },
          detailKey: "cockpit.us5472.readyDetail",
          detailParams: { penalty, fax, due },
          badge: `$${penalty} · ${fax}`,
          href: "/tax/us",
        });
      }
    }

    const isLlcOrCorp = !!us.bizType && us.bizType !== "sole-prop";
    if (isLlcOrCorp && usState === "WY" && !us.wyAnnualDone) {
      const fee = us.wyMinFeeUsd ?? 60;
      // The first annual report is due a year after the LLC was formed, never in the year of formation.
      const due = wyomingAnniversaryDue(us.formed, Math.max(year, Number(us.formed.slice(0, 4)) + 1 || year));
      if (!due) {
        add({
          id: "us-wy-annual",
          status: "blocked",
          severity: "warn",
          category: "us_state",
          titleKey: "cockpit.wy.missingDateTitle",
          detailKey: "cockpit.wy.missingDateDetail",
          detailParams: { fee },
          badge: `$${fee} · WY`,
          href: "/filings",
        });
      } else {
        const days = diffDays(todayIso, due);
        add({
          id: "us-wy-annual",
          status: "must_do",
          severity: days <= 30 ? "critical" : "warn",
          category: "us_state",
          titleKey: days < 0 ? "cockpit.wy.overdueTitle" : "cockpit.wy.dueTitle",
          titleParams: { due, fee },
          detailKey: "cockpit.wy.dueDetail",
          detailParams: { due, fee },
          badge: `$${fee} · ${due.slice(5)}`,
          href: "/filings",
        });
      }
    } else if (isLlcOrCorp && usState === "DE" && !us.deAnnualDone) {
      const fee = us.deTaxFeeUsd ?? 300;
      const due = `${year}-06-01`;
      add({
        id: "us-de-annual",
        status: "must_do",
        severity: diffDays(todayIso, due) <= 30 ? "critical" : "warn",
        category: "us_state",
        titleKey: "cockpit.de.dueTitle",
        titleParams: { y: year, due, fee },
        detailKey: "cockpit.de.detail",
        detailParams: { due, fee },
        badge: `$${fee} · DE`,
        href: "/filings",
      });
    } else if (isLlcOrCorp && !usState) {
      add({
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

  if (hygiene.unreviewedCount > 0) {
    add({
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
  }
  if (hygiene.pendingTransfersCount > 0) {
    add({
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
    add({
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
      reserve: { incomeTax, bituachLeumi, mandatoryPension, vatNet, stateFees, total: reserveTotal },
      spendableCash,
      reserveSharePct,
      monthlyBurn,
      grossRunwayMonths: monthlyBurn > 0 ? Math.round(Math.max(0, totalCash / monthlyBurn) * 10) / 10 : null,
      unencumberedRunwayMonths: monthlyBurn > 0 ? Math.round((spendableCash / monthlyBurn) * 10) / 10 : null,
    },
    paturGauge,
    items,
    counts,
  };
}
