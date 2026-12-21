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
  import { Icon, Money, Segmented } from "#lib/ui/index.ts";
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

  const makeIlCtx = (o: {
    bizType: string | null;
    vatStatus: "patur" | "murshe";
    turnover: number;
    expenses: number;
    foreign: number;
    zair: boolean;
    points: number;
    pensionDep: number;
    khDep: number;
    donations: number;
    T: IlRates & { zairCeiling?: number };
    elapsedMonths: number;
    incomeTaxBalance?: number;
    blAdvancesPaid: number;
    blAdvancesEnabled: boolean;
    declaredBlMonthly?: number;
    vatUnpaid: number;
    hasForeignLlc: boolean;
    zairExcluded: boolean;
    unresolvedForeignCount: number;
    form150Done: boolean;
    toDisplayFx: number;
  }): IlCockpitContext => {
    const plan = ilPlan(
      { turnover: o.turnover, expenses: o.expenses, foreign: o.foreign, zair: o.zair, points: o.points, pension: o.pensionDep, donations: o.donations, selfEmployed: true },
      o.T,
    );
    const bizProfit = Math.max(0, o.zair ? o.turnover * 0.7 : o.turnover - o.expenses);
    return {
      bizType: o.bizType,
      vatStatus: o.vatStatus,
      turnover: o.turnover,
      paturCeiling: o.T.zairCeiling ?? 122_833,
      incomeTaxBalance: Math.max(0, o.incomeTaxBalance ?? plan.tax),
      annualBlAndHealth: plan.bl + plan.health,
      blAdvancesPaid: o.blAdvancesPaid,
      blAdvancesEnabled: o.blAdvancesEnabled,
      declaredBlMonthly: o.declaredBlMonthly ?? Math.round(bizProfit / 12),
      actualMonthlyProfit: bizProfit / o.elapsedMonths,
      mandatoryPensionRequired: (o.bizType ?? "").startsWith("osek-") ? mandatoryPension(bizProfit, o.T) : 0,
      pensionDeposited: o.pensionDep,
      khMaxDeductible: (o.T.khPct ?? 0.045) * Math.min(Math.max(0, o.turnover - o.expenses), o.T.khIncomeCap ?? 293_397),
      khDeposited: o.khDep,
      vatNetUnpaid: o.vatUnpaid,
      hasForeignLlc: o.hasForeignLlc,
      zairExcluded: o.zairExcluded,
      unresolvedForeignCount: o.unresolvedForeignCount,
      form150Done: o.form150Done,
      toDisplayFx: o.toDisplayFx,
    };
  };

  const ilCtx = $derived.by((): IlCockpitContext | null => {
    if (!S.data) return null;
    const toDisplayFx = currency === "ILS" ? 1 : 1 / Math.max(0.01, usdIls);
    const elapsedMonths = y === Number(todayIso.slice(0, 4)) ? Math.max(1, Number(todayIso.slice(5, 7))) : 12;
    const fDoc = filings();
    const s = ilSettings();

    if (!us && isIL(y)) {
      const r = ilYear(y);
      let vatUnpaid = 0;
      if (vatBooks(y)) {
        for (const p of vatPeriods(y, s.vatFrequency ?? "monthly")) {
          if (p.from > todayIso || fDoc.done[`il.vat.${p.key}`]) continue;
          const rep = vatFor(p);
          if (rep && rep.totals.payable > 0) vatUnpaid += rep.totals.payable;
        }
      }
      return makeIlCtx({
        bizType: bizType(y),
        vatStatus: s.vatStatus,
        turnover: r.turnover,
        expenses: r.expenses,
        foreign: r.f1324.income,
        zair: r.zair,
        points: r.points,
        pensionDep: (Number(r.v("135")) || 0) + (Number(r.v("268")) || 0),
        khDep: Number(r.v("136")) || 0,
        donations: Number(r.v("037")) || 0,
        T: r.T as unknown as IlRates & { zairCeiling?: number },
        elapsedMonths,
        incomeTaxBalance: r.balance,
        blAdvancesPaid: paidTotal(s.advancesPaid, y, "bl"),
        blAdvancesEnabled: s.blAdvances,
        declaredBlMonthly: s.blMonthlyIncome ?? undefined,
        vatUnpaid,
        hasForeignLlc: r.foreignHoldings.length > 0 || S.data.entities.some((e) => e.id !== S.e && (e.currency === "USD" || e.kind === "us")),
        zairExcluded: r.zairExcluded,
        unresolvedForeignCount: r.unresolvedHoldings.length,
        form150Done: !!fDoc.done[`il.150.${y}`],
        toDisplayFx,
      });
    }

    if (scope === "merged") {
      const ilBiz = allBiz.find((b) => b.year.country === "il");
      if (ilBiz) {
        const fx = ilForeign(y);
        return makeIlCtx({
          bizType: ilBiz.year.type,
          vatStatus: "patur",
          turnover: ilBiz.year.revenue,
          expenses: ilBiz.year.expenses,
          foreign: 0,
          zair: ilBiz.year.type === "osek-zair" && !fx.zairExcluded,
          points: basePoints(personNow()?.facts ?? {}, y),
          pensionDep: 0,
          khDep: 0,
          donations: 0,
          T: taxTable(y, "il") as unknown as IlRates & { zairCeiling?: number },
          elapsedMonths,
          blAdvancesPaid: 0,
          blAdvancesEnabled: true,
          vatUnpaid: 0,
          hasForeignLlc: fx.foreign.length > 0,
          zairExcluded: fx.zairExcluded,
          unresolvedForeignCount: fx.unresolved.length,
          form150Done: false,
          toDisplayFx,
        });
      }
    }
    return null;
  });

  const usCtx = $derived.by((): UsCockpitContext | null => {
    if (!S.data) return null;
    const toDisplayFx = currency === "USD" ? 1 : usdIls;
    const fDoc = filings();
    const filingYear5472 = todayIso <= `${y}-04-15` && S.data.years.includes(y - 1) ? y - 1 : y;
    const usBiz = us ? null : allBiz.find((b) => b.year.country === "us");
    if (!us && !usBiz) return null;
    const bType = us ? bizType(y) : usBiz!.year.type;
    const tr = us ? track(y) : usTrack(bType);
    const p = (us ? (S.data.profile ?? {}) : usBiz!.profile) as Record<string, unknown>;
    const req5472 = tr === "foreign-owned" || (tr === "c-corp" && (!us || foreignOwned(bType ?? "")));
    const issues = req5472
      ? validate5472({ ...(us ? irsInput(filingYear5472) : { year: filingYear5472, ...(p as Record<string, string>) }), de: tr === "foreign-owned" }).length
      : 0;
    const usTableRow = taxTable(y, "us") as Record<string, number | undefined>;
    return {
      bizType: bType,
      state: String(p.state ?? ""),
      formed: String(p.formed || (us ? S.data.entity.formed : usBiz!.entity.formed) || ""),
      requires5472: req5472,
      filingYear5472,
      form5472Done: us ? !!fDoc.done[`us.5472.${filingYear5472}`] || !!fDoc.done[`us.1120.${filingYear5472}`] : false,
      form5472IssuesCount: issues,
      form5472PenaltyUsd: usTableRow.form5472Penalty ?? 25_000,
      form5472Fax: "855-887-7737",
      wyAnnualDone: us ? !!fDoc.done["us.wy.annual"] : false,
      wyMinFeeUsd: usTableRow.wyomingMin ?? 60,
      deAnnualDone: us ? !!fDoc.done["us.de.llc"] || !!fDoc.done["us.de.corp"] : false,
      deTaxFeeUsd: usTableRow.delawareTax ?? 300,
      usTaxDueUsd: us && tr === "c-corp" ? Math.max(0, corpTax(corpInput(y)).tax) : 0,
      toDisplayFx,
    };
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

  const dotClass = (st: ComplianceStatus, sev: string) =>
    st === "done" ? "bg-good" : st === "blocked" || sev === "critical" ? "bg-bad" : sev === "warn" ? "bg-warn" : "bg-accent";

  const topItems = $derived(visibleItems.slice(0, 3));
  const restItems = $derived(visibleItems.slice(3));

  const filterItems = $derived([
    { key: "action", label: `${t("cockpit.status.must_do")} (${model.counts.blocked + model.counts.mustDo})` },
    { key: "blocked", label: `${t("cockpit.status.blocked")} (${model.counts.blocked})` },
    { key: "done", label: `${t("cockpit.status.done")} (${model.counts.done})` },
    { key: "all", label: `${t("cockpit.status.all")} (${model.items.length})` },
  ]);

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

{#snippet radarList(items: typeof model.items, cls: string)}
  <ul class="{cls} divide-y divide-line">
    {#each items as it (it.id)}
      <li>
        <a
          href={url(it.href)}
          class="flex items-start gap-3 py-2.5 text-start transition-colors hover:bg-hover focus-visible:ring-2 focus-visible:ring-accent/50 outline-none">
          <span class="mt-1.5 size-1.5 shrink-0 rounded-full {dotClass(it.status, it.severity)}" aria-hidden="true"></span>
          <div class="min-w-0 flex-1">
            <div class="flex flex-wrap items-baseline gap-x-2 text-[14px]">
              <span class="font-medium text-ink" dir="auto">{t(it.titleKey, it.titleParams)}</span>
              {#if it.badge}
                <span class="text-[13px] text-sub num" dir="ltr">{it.badge}</span>
              {/if}
            </div>
            <p class="mt-0.5 text-[13px] text-sub [overflow-wrap:anywhere]" dir="auto">{t(it.detailKey, it.detailParams)}</p>
          </div>
          <Icon name="chevron-right" size={14} class="mt-1 shrink-0 text-faint rtl:-scale-x-100" />
        </a>
      </li>
    {/each}
  </ul>
{/snippet}

<section class="panel overflow-hidden" aria-label={t("cockpit.title")}>
  <!-- Flat 3-column ring-fenced cash strip (no nested card cages) -->
  <div class="p-5 sm:p-6">
    <div class="flex flex-wrap items-baseline justify-between gap-2">
      <h2 class="text-[15px] font-medium text-ink">{t("cockpit.title")}</h2>
      {#if model.cash.reserve.total > 0}
        <span class="text-[13px] text-sub num">{t("cockpit.reservePct", { pct: model.cash.reserveSharePct })}</span>
      {/if}
    </div>

    <div class="mt-4 grid divide-y divide-line sm:grid-cols-3 sm:divide-x sm:divide-y-0">
      <div class="pb-3.5 sm:pe-5 sm:pb-0">
        <div class="text-[13px] text-sub">{t("cockpit.spendableCash")}</div>
        <div class="display mt-1 text-[22px] leading-7">
          <Money
            value={model.cash.spendableCash}
            {currency}
            cents={false}
            class={model.cash.spendableCash >= 0 ? "text-ink" : "text-bad"} />
        </div>
        <div class="mt-1 text-[13px] text-sub num">
          {t("cockpit.totalCash")} {moneyText(model.cash.totalCash, currency, false)}
        </div>
      </div>

      <div class="py-3.5 sm:px-5 sm:py-0">
        <div class="text-[13px] text-sub">{t("cockpit.taxReserve")}</div>
        <div class="display mt-1 text-[22px] leading-7">
          <Money
            value={model.cash.reserve.total}
            {currency}
            cents={false}
            class={model.cash.reserve.total > 0 ? "text-warn" : "text-ink"} />
        </div>
        <div class="mt-1 truncate text-[13px] text-sub" title={reserveParts.map(([k, v]) => `${t(`cockpit.res.${k}`)}: ${moneyText(v, currency, false)}`).join(" · ")}>
          {#if reserveParts.length}
            {reserveParts.map(([k, v]) => `${t(`cockpit.res.${k}`)} ${moneyText(v, currency, false)}`).join(" · ")}
          {:else}
            {t("cockpit.res.none")}
          {/if}
        </div>
      </div>

      <div class="pt-3.5 sm:ps-5 sm:pt-0">
        <div class="text-[13px] text-sub">{t("cockpit.runway")}</div>
        <div class="display mt-1 text-[22px] leading-7 text-ink num">
          {#if model.cash.spendableCash < 0}
            <span class="text-bad">{t("cockpit.runwayDeficit")}</span>
          {:else if model.cash.unencumberedRunwayMonths === null}
            <span class="text-good">{t("cockpit.runwayInfinite")}</span>
          {:else}
            {t("cockpit.runwayMonths", { m: model.cash.unencumberedRunwayMonths })}
          {/if}
        </div>
        <div class="mt-1 truncate text-[13px] text-sub num">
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
      <div class="mt-4 border-t border-line pt-3.5">
        <div class="flex flex-wrap items-center justify-between gap-2 text-[13px]">
          <span class="text-sub">{t("home.zairCeiling")}</span>
          <span class="num text-ink-2">
            <Money value={g.turnover} currency="ILS" cents={false} /> / <Money value={g.ceiling} currency="ILS" cents={false} />
            <span class="ms-1 font-medium {g.level === 'breach' || g.level === 'critical' ? 'text-bad' : g.level === 'warn' ? 'text-warn' : 'text-ink'}">({g.pct}%)</span>
          </span>
        </div>
        <div class="mt-2 h-1.5 overflow-hidden rounded-full bg-fill">
          <div
            class="h-full rounded-full transition-[width] duration-200 {g.level === 'breach' || g.level === 'critical' ? 'bg-bad' : g.level === 'warn' ? 'bg-warn' : 'bg-ink'}"
            style:width="{Math.min(100, g.pct)}%"></div>
        </div>
      </div>
    {/if}
  </div>

  <!-- Compliance list separated by a single 1px hairline -->
  <div class="border-t border-line px-5 py-4 sm:px-6">
    <div class="flex flex-wrap items-center justify-between gap-3">
      <h3 class="text-[14px] font-medium text-ink">{t("cockpit.radar.title")}</h3>
      <Segmented
        value={filter}
        onchange={(k) => (filter = k as typeof filter)}
        size="sm"
        label={t("cockpit.radar.title")}
        items={filterItems} />
    </div>

    {#if topItems.length}
      {@render radarList(topItems, "mt-2.5")}
      {#if restItems.length}
        <details class="mt-1 border-t border-line pt-2.5">
          <summary class="cursor-pointer list-none text-[13px] font-medium text-sub transition-colors hover:text-ink [&::-webkit-details-marker]:hidden">
            {t("cockpit.more", { n: restItems.length })}
          </summary>
          {@render radarList(restItems, "mt-2")}
        </details>
      {/if}
    {/if}
  </div>
</section>
