<script lang="ts">
  // Active Compliance Cockpit & Tax-Reserve Ring-Fence on /home.
  // Computes True Spendable Cash (Total Cash − Ring-Fenced Tax/BTL/Pension/VAT/State Reserve), Unencumbered Runway,
  // Osek Patur ₪122,833 gauge, and live Blocked / Must-Do / Done cross-border radar items with 1-click links to fix.
  import { cashOut, isCard } from "@openbooks/core";
  import { ilPlan, mandatoryPension, paidTotal, vatPeriods, type IlRates } from "@openbooks/country-il";
  import { corpTax, usTrack, validate5472 } from "@openbooks/country-us";
  import type { AssetAccount } from "@openbooks/schema";
  import { request, type NetWorth } from "#lib/api.ts";
  import { bizFor, ilForeign } from "#lib/crossborder.svelte.ts";
  import { filings, il as ilSettings, isIL, vatBooks, vatFor } from "#lib/filings.svelte.ts";
  import { rateOf } from "#lib/fx.svelte.ts";
  import { t } from "#lib/i18n.svelte.ts";
  import { url } from "#lib/nav.ts";
  import { basePoints, personNow } from "#lib/person.ts";
  import { S, attachmentsOf, balances, bizType, doc, isUS, taxTable, yearTxns } from "#lib/stores/books.svelte.ts";
  import { Badge, Icon, Money } from "#lib/ui/index.ts";
  import type { Tone } from "#lib/ui/index.ts";
  import { moneyText } from "#lib/ui/money.ts";
  import { corpInput, foreignOwned, irsInput, track } from "#lib/ustax/books.ts";
  import { readBills, unmatched as unmatchedBills, type Vendor } from "../../routes/bills/bills.ts";
  import { unmatched as unmatchedInvoices, type Customer, type Invoice } from "../../routes/invoices/invoices.ts";
  import { ilYear } from "../../routes/tax/il/il.ts";
  import {
    buildCockpit,
    type ComplianceStatus,
    type IlCockpitContext,
    type UsCockpitContext,
  } from "./cockpit.ts";

  let {
    scope = "single",
    currency = "USD",
    todayIso,
    pendingTransfers = 0,
  }: {
    scope?: "merged" | "single";
    currency: string;
    todayIso: string;
    pendingTransfers?: number;
  } = $props();

  const us = $derived(isUS());
  const y = $derived(S.year);
  const usdIls = $derived(rateOf("USD", todayIso) ?? 3.65);

  // Merged liquid bank cash from /api/networth (excludes liabilities and long-term personal assets/pensions)
  let mergedCash = $state<number | null>(null);
  $effect(() => {
    if (scope !== "merged") {
      mergedCash = null;
      return;
    }
    void S.v;
    void S.rev;
    const c = currency;
    const d = todayIso;
    let stale = false;
    const assetNames = new Set(doc<AssetAccount[]>("assets", []).map((a) => a.name));
    request<NetWorth>(`/api/networth?currency=${encodeURIComponent(c)}&from=${d}&to=${d}`)
      .then((nw) => {
        if (stale) return;
        if (!nw?.series?.length) {
          mergedCash = null;
          return;
        }
        const idx = Math.max(0, nw.dates.length - 1);
        const sum = nw.series
          .filter((s) => !s.liability && s.entity !== "_assets" && !assetNames.has(s.account))
          .reduce((acc, s) => acc + (s.values[idx] ?? 0), 0);
        mergedCash = sum;
      })
      .catch(() => {
        if (!stale) mergedCash = null;
      });
    return () => {
      stale = true;
    };
  });

  const singleCash = $derived.by(() => {
    const b = balances(todayIso);
    return Object.entries(b).reduce((s, [a, v]) => (isCard(a) ? s : s + v), 0);
  });

  const totalCash = $derived(scope === "merged" && mergedCash !== null ? mergedCash : singleCash);

  const monthlyBurn = $derived.by(() => {
    const ys = yearTxns(y);
    const activeMonths = Math.max(1, new Set(ys.map((x) => x.date.slice(0, 7))).size);
    const out = cashOut(ys);
    const fx =
      currency === (S.data?.entity?.currency ?? currency)
        ? 1
        : currency === "ILS"
          ? usdIls
          : 1 / Math.max(0.01, usdIls);
    return (out / activeMonths) * fx;
  });

  const allBiz = $derived.by(() => {
    const b = bizFor(y);
    return b && !("error" in b) ? b : [];
  });

  const ilCtx = $derived.by((): IlCockpitContext | null => {
    if (!S.data) return null;
    const toDisplayFx = currency === "ILS" ? 1 : 1 / Math.max(0.01, usdIls);
    const elapsedMonths = y === Number(todayIso.slice(0, 4)) ? Math.max(1, Number(todayIso.slice(5, 7))) : 12;
    const fDoc = filings();
    const s = ilSettings();

    if (!us && isIL(y)) {
      const r = ilYear(y);
      const T = r.T as unknown as IlRates & { zairCeiling?: number };
      const pensionDep = (Number(r.v("135")) || 0) + (Number(r.v("268")) || 0);
      const khDep = Number(r.v("136")) || 0;
      const plan = ilPlan(
        {
          turnover: r.turnover,
          expenses: r.expenses,
          foreign: r.f1324.income,
          zair: r.zair,
          points: r.points,
          pension: pensionDep,
          donations: Number(r.v("037")) || 0,
          selfEmployed: true,
        },
        T,
      );
      const bType = bizType(y);
      const bizProfit = Math.max(0, r.zair ? r.turnover * 0.7 : r.turnover - r.expenses);
      const reqPension = (bType ?? "").startsWith("osek-") ? mandatoryPension(bizProfit, T) : 0;
      const khCap = (T.khPct ?? 0.045) * Math.min(Math.max(0, r.turnover - r.expenses), T.khIncomeCap ?? 293_397);

      let vatUnpaid = 0;
      if (vatBooks(y)) {
        for (const p of vatPeriods(y, s.vatFrequency ?? "monthly")) {
          if (p.from > todayIso || fDoc.done[`il.vat.${p.key}`]) continue;
          const rep = vatFor(p);
          if (rep && rep.totals.payable > 0) vatUnpaid += rep.totals.payable;
        }
      }

      const hasUsEntity =
        r.foreignHoldings.length > 0 ||
        S.data.entities.some((e) => e.id !== S.e && (e.currency === "USD" || e.kind === "us"));

      return {
        bizType: bType,
        vatStatus: s.vatStatus,
        turnover: r.turnover,
        paturCeiling: T.zairCeiling ?? 122_833,
        incomeTaxBalance: Math.max(0, r.balance),
        annualBlAndHealth: plan.bl + plan.health,
        blAdvancesPaid: paidTotal(s.advancesPaid, y, "bl"),
        blAdvancesEnabled: s.blAdvances,
        declaredBlMonthly: s.blMonthlyIncome ?? Math.round(bizProfit / 12),
        actualMonthlyProfit: bizProfit / elapsedMonths,
        mandatoryPensionRequired: reqPension,
        pensionDeposited: pensionDep,
        khMaxDeductible: khCap,
        khDeposited: khDep,
        vatNetUnpaid: vatUnpaid,
        hasForeignLlc: hasUsEntity,
        zairExcluded: r.zairExcluded,
        unresolvedForeignCount: r.unresolvedHoldings.length,
        form150Done: !!fDoc.done[`il.150.${y}`],
        toDisplayFx,
      };
    }

    // Merged view while a US entity is open: pull IL sibling entity from bizFor(y)
    if (scope === "merged") {
      const ilBiz = allBiz.find((b) => b.year.country === "il");
      if (ilBiz) {
        const T = taxTable(y, "il") as unknown as IlRates & { zairCeiling?: number };
        const fx = ilForeign(y);
        const zair = ilBiz.year.type === "osek-zair" && !fx.zairExcluded;
        const pts = basePoints(personNow()?.facts ?? {}, y);
        const plan = ilPlan(
          {
            turnover: ilBiz.year.revenue,
            expenses: ilBiz.year.expenses,
            zair,
            points: pts,
            pension: 0,
            donations: 0,
            selfEmployed: true,
          },
          T,
        );
        const bizProfit = Math.max(0, zair ? ilBiz.year.revenue * 0.7 : ilBiz.year.revenue - ilBiz.year.expenses);
        return {
          bizType: ilBiz.year.type,
          vatStatus: "patur",
          turnover: ilBiz.year.revenue,
          paturCeiling: T.zairCeiling ?? 122_833,
          incomeTaxBalance: Math.max(0, plan.tax),
          annualBlAndHealth: plan.bl + plan.health,
          blAdvancesPaid: 0,
          blAdvancesEnabled: true,
          declaredBlMonthly: Math.round(bizProfit / 12),
          actualMonthlyProfit: bizProfit / elapsedMonths,
          mandatoryPensionRequired: ilBiz.year.type.startsWith("osek-") ? mandatoryPension(bizProfit, T) : 0,
          pensionDeposited: 0,
          khMaxDeductible: (T.khPct ?? 0.045) * Math.min(Math.max(0, ilBiz.year.revenue - ilBiz.year.expenses), T.khIncomeCap ?? 293_397),
          khDeposited: 0,
          vatNetUnpaid: 0,
          hasForeignLlc: fx.foreign.length > 0,
          zairExcluded: fx.zairExcluded,
          unresolvedForeignCount: fx.unresolved.length,
          form150Done: false,
          toDisplayFx,
        };
      }
    }
    return null;
  });

  const usCtx = $derived.by((): UsCockpitContext | null => {
    if (!S.data) return null;
    const toDisplayFx = currency === "USD" ? 1 : usdIls;
    const fDoc = filings();
    const filingYear5472 = todayIso <= `${y}-04-15` && S.data.years.includes(y - 1) ? y - 1 : y;

    if (us) {
      const bType = bizType(y);
      const tr = track(y);
      const req5472 = tr === "foreign-owned" || (tr === "c-corp" && foreignOwned(bType ?? ""));
      const issues = req5472 ? validate5472({ ...irsInput(filingYear5472), de: tr === "foreign-owned" }).length : 0;
      const p = (S.data.profile ?? {}) as Record<string, unknown>;
      const usTableRow = taxTable(y, "us") as Record<string, number | undefined>;
      return {
        bizType: bType,
        state: String(p.state ?? ""),
        formed: String(p.formed || S.data.entity.formed || ""),
        requires5472: req5472,
        filingYear5472,
        form5472Done: !!fDoc.done[`us.5472.${filingYear5472}`] || !!fDoc.done[`us.1120.${filingYear5472}`],
        form5472IssuesCount: issues,
        form5472PenaltyUsd: usTableRow.form5472Penalty ?? 25_000,
        form5472Fax: "855-887-7737",
        wyAnnualDone: !!fDoc.done["us.wy.annual"],
        wyMinFeeUsd: usTableRow.wyomingMin ?? 60,
        deAnnualDone: !!fDoc.done["us.de.llc"] || !!fDoc.done["us.de.corp"],
        deTaxFeeUsd: usTableRow.delawareTax ?? 300,
        usTaxDueUsd: tr === "c-corp" ? Math.max(0, corpTax(corpInput(y)).tax) : 0,
        toDisplayFx,
      };
    }

    // Cross-border US LLC owned alongside an Israeli Osek
    const usBiz = allBiz.find((b) => b.year.country === "us");
    if (usBiz) {
      const tr = usTrack(usBiz.year.type);
      const p = usBiz.profile as Record<string, unknown>;
      const req5472 = tr === "foreign-owned" || tr === "c-corp";
      const issues = req5472 ? validate5472({ year: filingYear5472, ...(p as Record<string, string>), de: tr === "foreign-owned" }).length : 0;
      const usTableRow = taxTable(y, "us") as Record<string, number | undefined>;
      return {
        bizType: usBiz.year.type,
        state: String(p.state ?? ""),
        formed: String(p.formed || usBiz.entity.formed || ""),
        requires5472: req5472,
        filingYear5472,
        form5472Done: false,
        form5472IssuesCount: issues,
        form5472PenaltyUsd: usTableRow.form5472Penalty ?? 25_000,
        form5472Fax: "855-887-7737",
        wyAnnualDone: false,
        wyMinFeeUsd: usTableRow.wyomingMin ?? 60,
        deAnnualDone: false,
        deTaxFeeUsd: usTableRow.delawareTax ?? 300,
        usTaxDueUsd: 0,
        toDisplayFx,
      };
    }
    return null;
  });

  const missingReceipts = $derived.by(() => {
    if (!S.data) return { count: 0, href: "/bills" };
    const ys = yearTxns(y);
    const bills = readBills(doc<unknown[]>("bills", []));
    const vendors = doc<Vendor[]>("vendors", []);
    const expMissing = unmatchedBills(ys, bills, vendors).filter((x) => attachmentsOf(x.t.id).length === 0).length;
    if (!us) {
      const invs = doc<Invoice[]>("invoices", []);
      const custs = doc<Customer[]>("customers", []);
      const recMissing = unmatchedInvoices(ys, invs, custs).length;
      if (recMissing > 0) return { count: recMissing + expMissing, href: "/invoices" };
    }
    return { count: expMissing, href: "/bills" };
  });

  const model = $derived(
    buildCockpit({
      todayIso,
      year: y,
      currency,
      totalCash,
      monthlyBurn,
      il: ilCtx,
      us: usCtx,
      hygiene: {
        unreviewedCount: (S.data?.txns ?? []).filter((x) => x.category === "ask").length,
        pendingTransfersCount: pendingTransfers,
        missingReceiptsCount: missingReceipts.count,
        missingReceiptsHref: missingReceipts.href,
      },
    }),
  );

  let filter = $state<"action" | ComplianceStatus | "all">("action");
  const visibleItems = $derived.by(() => {
    if (filter === "all") return model.items;
    if (filter === "action") {
      const act = model.items.filter((x) => x.status !== "done");
      return act.length ? act : model.items;
    }
    return model.items.filter((x) => x.status === filter);
  });

  const statusTone = (st: ComplianceStatus, sev: string): Tone =>
    st === "done" ? "good" : st === "blocked" || sev === "critical" ? "bad" : sev === "warn" ? "warn" : "accent";

  const reserveParts = $derived(
    (
      [
        ["incomeTax", model.cash.reserve.incomeTax],
        ["btl", model.cash.reserve.bituachLeumi],
        ["pension", model.cash.reserve.mandatoryPension],
        ["vat", model.cash.reserve.vatNet],
        ["state", model.cash.reserve.stateFees],
      ] as const
    ).filter(([, v]) => v > 0.5),
  );
</script>

<section class="panel overflow-hidden" aria-label={t("cockpit.title")}>
  <!-- Top: True Spendable Cash vs Ring-Fenced Tax Reserve -->
  <div class="p-4 sm:p-5">
    <div class="flex flex-wrap items-baseline justify-between gap-2">
      <div class="min-w-0">
        <h2 class="text-[15px] font-medium text-ink">{t("cockpit.title")}</h2>
        <p class="text-[12px] text-sub">{t("cockpit.sub")}</p>
      </div>
      {#if model.cash.reserve.total > 0}
        <span class="text-[12px] font-medium text-warn num">{t("cockpit.reservePct", { pct: model.cash.reserveSharePct })}</span>
      {/if}
    </div>

    <div class="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      <div class="rounded-xl border border-line-strong bg-fill/45 p-3.5">
        <div class="text-[12px] font-medium text-sub">{t("cockpit.spendableCash")}</div>
        <div class="display mt-1 text-[22px] leading-7">
          <Money
            value={model.cash.spendableCash}
            {currency}
            cents={false}
            class={model.cash.spendableCash >= 0 ? "text-good" : "text-bad"} />
        </div>
        <div class="mt-1 text-[11px] text-sub">{t("cockpit.totalCash")} − {t("cockpit.taxReserve")}</div>
      </div>

      <div class="rounded-xl border border-line p-3.5">
        <div class="text-[12px] text-sub">{t("cockpit.totalCash")}</div>
        <div class="display mt-1 text-[20px] leading-7 text-ink">
          <Money value={model.cash.totalCash} {currency} cents={false} />
        </div>
        <div class="mt-2 h-1.5 overflow-hidden rounded-full bg-fill">
          <div
            class="h-full rounded-full bg-good transition-all"
            style:width="{Math.max(0, 100 - model.cash.reserveSharePct)}%"></div>
        </div>
      </div>

      <div class="rounded-xl border border-line p-3.5">
        <div class="text-[12px] text-sub">{t("cockpit.taxReserve")}</div>
        <div class="display mt-1 text-[20px] leading-7">
          <Money
            value={model.cash.reserve.total}
            {currency}
            cents={false}
            class={model.cash.reserve.total > 0 ? "text-warn" : "text-ink"} />
        </div>
        <div class="mt-1 truncate text-[11px] text-sub" title={reserveParts.map(([k, v]) => `${t(`cockpit.res.${k}`)}: ${moneyText(v, currency, false)}`).join(" · ")}>
          {#if reserveParts.length}
            {reserveParts.map(([k, v]) => `${t(`cockpit.res.${k}`)} ${moneyText(v, currency, false)}`).join(" · ")}
          {:else}
            {t("cockpit.res.none")}
          {/if}
        </div>
      </div>

      <div class="rounded-xl border border-line p-3.5">
        <div class="text-[12px] text-sub">{t("cockpit.runway")}</div>
        <div class="display mt-1 text-[20px] leading-7 text-ink num">
          {#if model.cash.spendableCash < 0}
            <span class="text-bad">{t("cockpit.runwayDeficit")}</span>
          {:else if model.cash.unencumberedRunwayMonths === null}
            <span class="text-good">{t("cockpit.runwayInfinite")}</span>
          {:else}
            {t("cockpit.runwayMonths", { m: model.cash.unencumberedRunwayMonths })}
          {/if}
        </div>
        <div class="mt-1 truncate text-[11px] text-sub num">
          {#if model.cash.grossRunwayMonths !== null}
            {t("cockpit.runwayGross", { m: model.cash.grossRunwayMonths })} · {t("cockpit.burnHint", { burn: moneyText(model.cash.monthlyBurn, currency, false) })}
          {:else}
            {t("cockpit.res.none")}
          {/if}
        </div>
      </div>
    </div>

    {#if model.paturGauge}
      {@const g = model.paturGauge}
      <div class="mt-3.5 rounded-xl border border-line bg-fill/30 px-3.5 py-2.5">
        <div class="flex flex-wrap items-center justify-between gap-2 text-[12px]">
          <span class="font-medium text-ink">{t("home.zairCeiling")} (0% export incl.)</span>
          <span class="num text-ink-2">
            <Money value={g.turnover} currency="ILS" cents={false} /> / <Money value={g.ceiling} currency="ILS" cents={false} />
            <span class="ms-1 font-medium {g.level === 'breach' || g.level === 'critical' ? 'text-bad' : g.level === 'warn' ? 'text-warn' : 'text-good'}">({g.pct}%)</span>
          </span>
        </div>
        <div class="relative mt-1.5 h-2 overflow-hidden rounded-full bg-fill">
          <div
            class="h-full rounded-full transition-all {g.level === 'breach' || g.level === 'critical' ? 'bg-bad' : g.level === 'warn' ? 'bg-warn' : 'bg-good'}"
            style:width="{Math.min(100, g.pct)}%"></div>
        </div>
      </div>
    {/if}
  </div>

  <!-- Bottom: Active Blocked / Must Do / Done Compliance Radar -->
  <div class="border-t border-line px-4 py-3.5 sm:px-5">
    <div class="flex flex-wrap items-center justify-between gap-2">
      <div class="flex flex-wrap items-center gap-2">
        <span class="text-[13px] font-medium text-ink">{t("cockpit.radar.title")}</span>
        {#if model.counts.blocked > 0}
          <Badge size="sm" tone="bad">{t("cockpit.status.blocked")} {model.counts.blocked}</Badge>
        {/if}
        {#if model.counts.mustDo > 0}
          <Badge size="sm" tone="warn">{t("cockpit.status.must_do")} {model.counts.mustDo}</Badge>
        {/if}
        <Badge size="sm" tone="good">{t("cockpit.status.done")} {model.counts.done}</Badge>
      </div>

      <div class="flex flex-wrap items-center gap-1" role="group" aria-label={t("cockpit.radar.title")}>
        {#each [["action", `${t("cockpit.status.must_do")} (${model.counts.blocked + model.counts.mustDo})`], ["blocked", `${t("cockpit.status.blocked")} (${model.counts.blocked})`], ["done", `${t("cockpit.status.done")} (${model.counts.done})`], ["all", `${t("cockpit.status.all")} (${model.items.length})`]] as [k, lbl] (k)}
          <button
            type="button"
            aria-pressed={filter === k}
            onclick={() => (filter = k as typeof filter)}
            class="h-7 rounded-full px-2.5 text-[12px] whitespace-nowrap transition outline-none focus-visible:ring-2 focus-visible:ring-accent/50 {filter === k ? 'bg-ink text-panel font-medium' : 'bg-fill text-ink-2 hover:text-ink'}">
            {lbl}
          </button>
        {/each}
      </div>
    </div>

    {#if visibleItems.length}
      <ul class="mt-2.5 divide-y divide-line">
        {#each visibleItems as it (it.id)}
          <li>
            <a
              href={url(it.href)}
              class="flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-lg py-2.5 text-start transition-colors hover:bg-hover focus-visible:ring-2 focus-visible:ring-accent/50 outline-none">
              <Badge size="sm" tone={statusTone(it.status, it.severity)}>
                {t(`cockpit.status.${it.status}`)}
              </Badge>
              <div class="min-w-0 flex-1 basis-52">
                <div class="flex flex-wrap items-center gap-1.5">
                  <span class="text-[13px] font-medium text-ink" dir="auto">{t(it.titleKey, it.titleParams)}</span>
                  {#if it.badge}
                    <span class="rounded bg-fill px-1.5 py-0.5 font-mono text-[11px] text-ink-2 whitespace-nowrap" dir="ltr">{it.badge}</span>
                  {/if}
                </div>
                <p class="mt-0.5 text-[12px] text-sub [overflow-wrap:anywhere]" dir="auto">{t(it.detailKey, it.detailParams)}</p>
              </div>
              <span class="ms-auto inline-flex shrink-0 items-center gap-1 text-[12px] font-medium text-accent-ink whitespace-nowrap">
                {t("cockpit.fixNow")}
                <Icon name="chevron-right" size={13} class="rtl:-scale-x-100" />
              </span>
            </a>
          </li>
        {/each}
      </ul>
    {/if}
  </div>
</section>
