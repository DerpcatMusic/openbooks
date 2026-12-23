<script lang="ts">
  // Lean Business Command Center (4 focused blocks):
  // 1. Action Strip (auto-hidden when clean): uncategorized review, pending inter-entity transfers, overdue filings/syncs.
  // 2. 4-KPI Pulse Bar: Cash/Money In · Revenue · Expenses · Net Profit (or IL Tax Estimate).
  // 3. Single Primary Monthly Chart: P&L / Cash In-Out / Revenue / Expenses (or Merged Multi-Entity Monthly Flow).
  // 4. Operational Split: Recent Activity + Recurring & Insights (auto-omits empty modules).
  import { untrack } from "svelte";
  import { baseOf, cashIn, cashOut, group, isCard, isFlow, pl, priorPeriod, todayIso as getTodayIso, TYPES } from "@openbooks/core";
  import type { Txn } from "@openbooks/schema";
  import { api, type CombinedFlow, type CombinedFlowTxn, type TransferJourney } from "#lib/api.ts";
  import { BASE, url } from "#lib/nav.ts";
  import { S, ent, isUS, period, periodTxns, periodLabel, monthsIn, balances, catLabel, typeLabel, mdy, mon, monthYear, SERIES, setEntity, decideTransfer } from "#lib/stores/books.svelte.ts";
  import { t, lang } from "#lib/i18n.svelte.ts";
  import { Badge, Bars, Button, Icon, Money, Segmented, Skeleton, Stat } from "#lib/ui/index.ts";
  import { moneyText } from "#lib/ui/money.ts";
  import { ilYear } from "../tax/il/il.ts";
  import FlowCard from "#lib/home/FlowCard.svelte";
  import Insights from "#lib/home/Insights.svelte";
  import RecurringList from "#lib/home/RecurringList.svelte";
  import CockpitStrip from "#lib/cockpit/CockpitStrip.svelte";
  import PeriodPicker from "#lib/reports/PeriodPicker.svelte";
  import { go } from "#lib/reports/go.ts";
  import { change as delta } from "#lib/reports/statements.ts";

  const us = $derived(isUS());
  const cur = $derived(ent().currency ?? "USD");
  const p = $derived(period()),
    prior = $derived(priorPeriod(p));
  const ts = $derived(periodTxns(p)),
    prevTs = $derived(periodTxns(prior));
  const now = $derived(pl(ts)),
    prev = $derived(pl(prevTs));
  const months = $derived(monthsIn(p));
  const monthTs = (ym: string) => S.data!.txns.filter((x) => x.date.startsWith(ym));
  const ml = (ym: string) => mon(+ym.slice(5) - 1);
  const endOf = (ym: string) => `${ym}-${String(new Date(+ym.slice(0, 4), +ym.slice(5, 7), 0).getDate()).padStart(2, "0")}`;
  const sumOf = (xs: readonly Txn[]) => xs.reduce((a, x) => (isFlow(x.category) ? a + baseOf(x) : a), 0);

  // Cash (US) / Money in (IL)
  const nonCard = (b: Record<string, number>) => Object.entries(b).reduce((s, [a, v]) => (isCard(a) ? s : s + v), 0);
  const cash = $derived(us ? nonCard(balances(endOf(p.to))) : 0),
    prevCash = $derived(us ? nonCard(balances(endOf(prior.to))) : 0);
  const moneyIn = $derived(sumOf(ts));

  // Revenue / Expenses / Net
  const revenue = $derived(now.revenue + (us ? now.other : 0)),
    prevRevenue = $derived(prev.revenue + (us ? prev.other : 0));
  const expenses = $derived(now.cogs + now.opex),
    prevExpenses = $derived(prev.cogs + prev.opex);
  const netProfit = $derived(revenue - expenses),
    prevNet = $derived(prevRevenue - prevExpenses);
  const ownerDraws = $derived(-ts.filter((x) => group(x.category) === "equity").reduce((a, x) => a + baseOf(x), 0));

  type Item = { key: string; label: string; value: number; color: string };
  const inByType = $derived.by(() => {
    const m = new Map<string, number>();
    for (const x of ts) if (isFlow(x.category)) m.set(group(x.category), (m.get(group(x.category)) ?? 0) + baseOf(x));
    return [...m]
      .map(([key, value]) => ({ key, label: key in TYPES ? typeLabel(key) : key, value }))
      .sort((a, b) => b.value - a.value)
      .map((x, i): Item => ({ ...x, color: SERIES[i % 6]! }));
  });
  const revLines = $derived([...now.lines.revenue, ...(us ? now.lines.other : [])].map((l, i): Item => ({ key: l.key, label: catLabel(l.key), value: l.value, color: SERIES[i % 6]! })));
  const expLines = $derived(
    [...now.lines.cogs, ...now.lines.expense].sort((a, b) => a.value - b.value).map((l, i): Item => ({ key: l.key, label: catLabel(l.key), value: -l.value, color: SERIES[(i + 1) % 6]! })),
  );
  const series = (ls: Item[]) => ls.map(({ key, label, color }) => ({ key, label, color }));
  const perMonth = (ls: Item[], keyOf: (x: Txn) => string, sign = 1) =>
    months.map((ym) => {
      const v: Record<string, number> = {};
      for (const x of monthTs(ym)) {
        const k = keyOf(x);
        if (ls.some((l) => l.key === k)) v[k] = (v[k] ?? 0) + sign * baseOf(x);
      }
      return { key: ym, label: ml(ym), sub: monthYear(ym), v };
    });

  let heroView = $state<"highway" | "monthly">("highway");
  const heroViewItems = $derived([
    { key: "highway", label: lang() === "he" ? "נתיב הכסף" : "Highway" },
    { key: "monthly", label: t("reports.monthly") },
  ]);

  let mode = $state("profit"),
    hl = $state<string | null>(null);
  const MODES = $derived(
    us
      ? [
          { key: "profit", label: t("home.mode.profit") },
          { key: "inout", label: t("home.mode.inout") },
          { key: "revenue", label: t("home.mode.revenue") },
          { key: "expenses", label: t("home.mode.expenses") },
        ]
      : [
          { key: "revenue", label: t("home.mode.business") },
          { key: "in", label: t("home.mode.in") },
          { key: "inout", label: t("home.mode.inout") },
        ],
  );
  $effect(() => {
    if (!MODES.some((m) => m.key === mode)) mode = MODES[0]!.key;
  });
  const chart = $derived.by(() => {
    if (mode === "profit")
      return {
        series: [
          { key: "rev", label: t("home.mode.revenue"), color: "var(--color-s3)" },
          { key: "exp", label: t("home.mode.expenses"), color: "var(--color-s2)" },
        ],
        layout: "group" as const,
        line: { key: "net", label: t("home.netIncome"), color: "var(--color-s1)" },
        rows: months.map((ym) => {
          const x = pl(monthTs(ym));
          return { key: ym, label: ml(ym), sub: monthYear(ym), v: { rev: x.revenue + x.other, exp: x.cogs + x.opex }, net: x.net };
        }),
      };
    if (mode === "inout")
      return {
        series: [
          { key: "in", label: t("charts.flow.in"), color: "var(--color-s3)" },
          { key: "out", label: t("charts.flow.out"), color: "var(--color-s2)" },
        ],
        layout: "group" as const,
        line: { key: "net", label: t("charts.inout.net"), color: "var(--color-s1)" },
        rows: months.map((ym) => {
          const mt = monthTs(ym),
            inn = cashIn(mt),
            out = cashOut(mt);
          return { key: ym, label: ml(ym), sub: monthYear(ym), v: { in: inn, out }, net: inn - out };
        }),
      };
    const lines = mode === "revenue" ? revLines : mode === "expenses" ? expLines : inByType;
    return {
      series: series(lines),
      layout: "stack" as const,
      line: null,
      rows: perMonth(lines, mode === "in" ? (x) => group(x.category) : (x) => x.category, mode === "expenses" ? -1 : 1),
    };
  });

  // Israel unified tax calculation
  const tb = $derived(!us && S.data ? ilYear(S.year) : null);

  const recent = $derived(ts.filter((x) => group(x.category) !== "transfer").slice(-8).reverse());
  const ask = $derived(S.data!.txns.filter((x) => x.category === "ask").length);
  const first = $derived(String(S.data!.profile.owner ?? "").split(" ")[0] || String(S.data!.profile.first ?? ""));
  const hour = new Date().getHours();
  const todayIso = getTodayIso();
  const curYear = Number(todayIso.slice(0, 4));
  const thisMonth = todayIso.slice(0, 7);

  // Multi-entity scope (Merged vs Single)
  const multiEntity = $derived((S.data?.entities.length ?? 0) > 1);
  let homeScopePref = $state<"merged" | "single" | null>(
    typeof localStorage !== "undefined" ? ((localStorage.getItem("ob-home-scope") as "merged" | "single" | null) ?? null) : null,
  );
  const homeScope = $derived<"merged" | "single">(multiEntity ? (homeScopePref ?? "merged") : "single");
  const setHomeScope = (v: "merged" | "single") => {
    homeScopePref = v;
    try {
      localStorage.setItem("ob-home-scope", v);
    } catch {}
  };
  const mergedCurrencies = $derived([...new Set(["USD", "ILS", ...(S.data?.entities ?? []).map((e) => e.currency ?? "USD")])]);
  let mergedCurPref = $state<string | null>(typeof localStorage !== "undefined" ? localStorage.getItem("ob-merged-cur") : null);
  const mergedCur = $derived(mergedCurPref && mergedCurrencies.includes(mergedCurPref) ? mergedCurPref : cur);
  const setMergedCur = (c: string) => {
    mergedCurPref = c;
    try {
      localStorage.setItem("ob-merged-cur", c);
    } catch {}
  };

  const isLiveYtd = $derived(!S.period && S.year === curYear);
  const liveSpan = $derived.by(() => {
    if (isLiveYtd) return { from: `${curYear}-01-01`, to: todayIso };
    const from = `${p.from}-01`;
    const toEnd = endOf(p.to);
    return { from, to: toEnd > todayIso && p.to === thisMonth ? todayIso : toEnd };
  });

  let mergedFlow = $state<CombinedFlow | null>(null);
  let mergedBusy = $state(false);
  $effect(() => {
    if (homeScope !== "merged" || !multiEntity) return;
    void S.v;
    void S.rev;
    const { from, to } = liveSpan;
    const c = mergedCur;
    let stale = false;
    untrack(() => {
      if (mergedFlow && (mergedFlow.currency !== c || mergedFlow.from !== from || mergedFlow.to !== to)) mergedFlow = null;
      mergedBusy = !mergedFlow;
    });
    api
      .flow(c, from, to)
      .then((d) => {
        if (!stale) {
          mergedFlow = d;
          mergedBusy = false;
        }
      })
      .catch(() => {
        if (!stale) mergedBusy = false;
      });
    return () => {
      stale = true;
    };
  });

  const mergedEntityNames = $derived((S.data?.entities ?? []).map((e) => `${e.flag ?? ""} ${e.short || e.name || e.id}`.trim()).join(" + "));
  const mergedEnts = $derived(mergedFlow?.entities ?? []);
  const entFlag = (id: string) => mergedEnts.find((x) => x.id === id)?.flag || mergedEnts.find((x) => x.id === id)?.name || id;
  const SPLIT_COLORS = ["var(--color-s1)", "var(--color-s3)", "var(--color-s2)", "var(--color-s4)"];
  const entitySplit = $derived.by(() => {
    const list = mergedFlow?.totals?.byEntity ?? [];
    if (list.length < 2) return [];
    const allPosNet = list.every((b) => b.net > 0);
    const vals = list.map((b) => (allPosNet ? b.net : b.in > 0 ? b.in : Math.abs(b.net)));
    const total = vals.reduce((a, v) => a + v, 0);
    if (total <= 0) return [];
    return list.map((b, idx) => ({
      id: b.id,
      pct: Math.round((vals[idx]! / total) * 1000) / 10,
      color: SPLIT_COLORS[idx % SPLIT_COLORS.length]!,
    }));
  });
  const mergedChart = $derived.by(() => {
    const ms = mergedFlow?.monthly ?? [];
    return {
      series: [
        { key: "in", label: t("charts.flow.in"), color: "var(--color-s3)" },
        { key: "out", label: t("charts.flow.out"), color: "var(--color-s2)" },
      ],
      layout: "group" as const,
      line: { key: "net", label: t("charts.inout.net"), color: "var(--color-s1)" },
      rows: ms.map((m) => ({ key: m.month, label: ml(m.month), sub: monthYear(m.month), v: { in: m.in, out: m.out }, net: m.net })),
    };
  });
  const mergedRecent = $derived<CombinedFlowTxn[]>(
    (mergedFlow?.txns ?? [])
      .filter((x) => group(x.category) !== "transfer")
      .toSorted((a, b) => b.date.localeCompare(a.date))
      .slice(0, 8),
  );

  let settling = $state(false);
  async function settle(js: readonly TransferJourney[], as: "confirmed" | "rejected") {
    settling = true;
    try {
      for (const j of js) for (const l of j.legs) if (!l.confirmed) await decideTransfer(l.out.ref, l.in.ref, as);
    } finally {
      settling = false;
    }
  }
</script>

<svelte:head><title>{t("nav.home")} · OpenBooks</title></svelte:head>

<div class="mx-auto max-w-6xl space-y-5 px-4 pt-6 pb-12 sm:px-8">
  <!-- Header: calm single-line command bar -->
  <header class="flex flex-wrap items-end justify-between gap-3">
    <div class="min-w-0 flex-1 basis-56">
      <div class="flex flex-wrap items-center gap-2 text-[13px] text-sub">
        {#if homeScope === "merged"}
          <span>{mergedEntityNames}</span>
        {:else}
          <span>{ent().flag} <bdi>{ent().name}</bdi></span>
        {/if}
        {#if isLiveYtd}
          <Badge size="sm" tone="good"><span class="me-1 inline-block size-1.5 rounded-full bg-good"></span>{t("charts.merged.live")}</Badge>
        {:else if !S.period}
          <Badge size="sm">{t("charts.merged.taxYear", { y: S.year })}</Badge>
        {/if}
      </div>
      <h1 class="display mt-0.5 text-[26px] leading-8 text-ink [overflow-wrap:anywhere]">
        {t(hour < 12 ? "home.greet.morning" : hour < 18 ? "home.greet.afternoon" : "home.greet.evening")}{#if first}, <bdi>{first}</bdi>{/if}
      </h1>
    </div>

    <div class="flex flex-wrap items-center gap-2">
      {#if multiEntity}
        <Segmented
          value={homeScope}
          onchange={(k) => setHomeScope(k as "merged" | "single")}
          size="sm"
          label={t("charts.merged.scope")}
          items={[
            { key: "merged", label: t("charts.merged.all") },
            { key: "single", label: t("charts.merged.one") },
          ]}
        />
        {#if homeScope === "merged"}
          <Segmented
            value={mergedCur}
            onchange={setMergedCur}
            size="sm"
            label={t("charts.nw.currency")}
            items={mergedCurrencies.map((c) => ({ key: c, label: c }))}
          />
        {/if}
      {/if}
      <PeriodPicker />
      <Button variant="primary" size="sm" icon="plus" href="/invoices">{t("home.quick.invoice")}</Button>
    </div>
  </header>

  <!-- Block 1: Action Strip (auto-hidden when everything is clean) -->
  {#if !S.data?.txns.length && homeScope === "single"}
    <div class="panel flex flex-wrap items-center justify-between gap-4 p-5">
      <div class="min-w-0 flex-1 basis-56">
        <div class="text-[15px] font-medium text-ink">{t("home.start.title")}</div>
        <div class="mt-0.5 text-[13px] text-sub">{t("home.start.text")}</div>
      </div>
      <div class="flex flex-wrap gap-2">
        <Button variant="primary" icon="upload" href="/documents">{t("common.import")}</Button>
        <Button icon="wallet" href="/connections">{t("home.start.connect")}</Button>
      </div>
    </div>
  {:else}
    <div class="space-y-3">
      {#if ask}
        <a
          href="{BASE}/review"
          class="flex w-full items-center gap-3 rounded-xl border border-warn/25 bg-warn/8 px-4 py-2.5 text-start outline-none transition hover:bg-warn/12 focus-visible:ring-2 focus-visible:ring-accent/50"
        >
          <span class="grid size-7 shrink-0 place-items-center rounded-full bg-warn/15 text-warn"><Icon name="sparkle" size={14} /></span>
          <span class="min-w-0 flex-1 text-[14px] text-ink">
            <span class="font-medium">{t("home.ask", { n: ask })}</span>
            <span class="text-sub max-sm:hidden"> · {t("home.askHint")}</span>
          </span>
          <span class="shrink-0 text-[13px] font-medium whitespace-nowrap text-ink">{t("home.reviewGo")}</span>
        </a>
      {/if}

      {#if homeScope === "merged" && multiEntity && mergedFlow?.transfers?.pending}
        {@const tr = mergedFlow.transfers}
        <div class="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line-strong bg-panel px-4 py-2.5 text-[13px] text-ink-2">
          <span class="min-w-0 flex-1">
            {t("charts.merged.moved", { n: tr.journeys.length, amount: moneyText(tr.moved, mergedCur, false), fees: moneyText(tr.fees, mergedCur, false) })}
            <span class="font-medium text-warn"> · {t("charts.merged.pending", { n: tr.pending })}</span>
          </span>
          <Button size="sm" variant="primary" disabled={settling} onclick={() => settle(tr.journeys, "confirmed")}>{t("charts.merged.confirmAll")}</Button>
        </div>
      {/if}
    </div>
  {/if}

  {#if homeScope === "merged" && multiEntity}
    <!-- MERGED COMMAND CENTER -->
    {#if mergedBusy && !mergedFlow}
      <div class="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Skeleton class="h-28" /><Skeleton class="h-28" /><Skeleton class="h-28" /><Skeleton class="h-28" />
      </div>
      <Skeleton class="h-72" />
    {:else if mergedFlow}
      <!-- Block 2: 4-KPI Pulse Bar -->
      <section class="grid gap-4 sm:grid-cols-2 lg:grid-cols-4" aria-label={t("home.m.title")}>
        <div class="panel p-5">
          <Stat label={t("charts.merged.net")} value={mergedFlow.totals?.net ?? 0} currency={mergedCur} size="md" hint={isLiveYtd ? t("charts.merged.live") : periodLabel(p)} />
        </div>
        <div class="panel p-5">
          <Stat label={t("charts.flow.in")} value={mergedFlow.totals?.in ?? 0} currency={mergedCur} size="md" />
        </div>
        <div class="panel p-5">
          <Stat label={t("charts.flow.out")} value={mergedFlow.totals?.out ?? 0} currency={mergedCur} size="md" />
        </div>
        <div class="panel flex flex-col justify-between p-4">
          <div class="text-[13px] font-medium text-sub">{t("charts.merged.byEntity")}</div>
          {#if entitySplit.length >= 2}
            <div class="mt-2 flex h-1.5 w-full overflow-hidden rounded-full bg-fill" role="img" aria-label={t("charts.merged.byEntity")}>
              {#each entitySplit as seg, idx (seg.id)}
                {#if seg.pct > 0}
                  <div
                    class="h-full transition-[width] duration-200 {idx > 0 ? 'border-s border-panel' : ''}"
                    style:width="{seg.pct}%"
                    style:background={seg.color}
                  ></div>
                {/if}
              {/each}
            </div>
          {/if}
          <div class="mt-2 space-y-1.5">
            {#each mergedFlow.totals?.byEntity ?? [] as be, idx (be.id)}
              {@const seg = entitySplit.find((s) => s.id === be.id)}
              <button
                type="button"
                onclick={() => {
                  setHomeScope("single");
                  void setEntity(be.id);
                }}
                class="flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1 text-start text-[13px] transition-colors hover:bg-hover"
              >
                <span class="flex min-w-0 items-center gap-1.5">
                  {#if entitySplit.length >= 2}
                    <span class="size-2 shrink-0 rounded-full" style:background={SPLIT_COLORS[idx % SPLIT_COLORS.length]} aria-hidden="true"></span>
                  {/if}
                  <span class="min-w-0 truncate font-medium text-ink">{be.flag} <bdi>{be.name}</bdi></span>
                  {#if seg}
                    <span class="shrink-0 text-[11px] text-faint num">{Math.round(seg.pct)}%</span>
                  {/if}
                </span>
                <Money value={be.net} currency={mergedCur} cents={false} plus class="shrink-0 text-[13px] {be.net >= 0 ? 'text-good' : 'text-bad'}" />
              </button>
            {/each}
          </div>
        </div>
      </section>

      <!-- Block 3: Hero Chart (Converging Highway | Monthly) -->
      {#if mergedFlow.txns.length > 0 || mergedChart.rows.length > 0}
        <section class="panel min-w-0 p-5 sm:p-6">
          <div class="mb-4 flex flex-wrap items-center justify-between gap-3">
            <div class="min-w-0">
              {#if heroView === "monthly"}
                <h2 class="text-[15px] font-medium text-ink">{t("charts.merged.monthly")}</h2>
                <p class="text-[13px] text-sub">{t("charts.merged.sub", { entities: mergedEntityNames, cur: mergedCur })}</p>
              {:else}
                <h2 class="text-[15px] font-medium text-ink">{t("charts.flow.title")}</h2>
                <p class="text-[13px] text-sub">{t("charts.merged.sub", { entities: mergedEntityNames, cur: mergedCur })}</p>
              {/if}
            </div>
            <Segmented value={heroView} onchange={(k) => (heroView = k as "highway" | "monthly")} size="sm" label={t("home.chart.mode")} items={heroViewItems} />
          </div>
          {#if heroView === "highway"}
            <FlowCard
              {ts}
              currency={mergedCur}
              sub={mergedEntityNames}
              from={liveSpan.from}
              to={liveSpan.to}
              prefetchedMerged={mergedFlow}
              lockedScope="all"
              hideTitle
              height={340}
            />
            {#if mergedFlow.transfers?.journeys.length}
              {@const tr = mergedFlow.transfers}
              {@const movedMsg = t("charts.merged.moved", { n: tr.journeys.length, amount: moneyText(tr.moved, mergedCur, false), fees: moneyText(tr.fees, mergedCur, false) })}
              <div class="mt-3 flex items-center gap-2 rounded-full border border-line bg-fill/40 px-3 py-1.5 text-[12px] text-sub" title={movedMsg}>
                <span class="size-1.5 shrink-0 rounded-full {tr.pending > 0 ? 'bg-warn' : 'bg-good'}" aria-hidden="true"></span>
                <span class="min-w-0 flex-1 truncate">{movedMsg}</span>
                {#if tr.pending > 0}
                  <span class="shrink-0 font-medium text-warn num">{tr.pending}</span>
                {/if}
              </div>
            {/if}
          {:else if mergedChart.rows.length > 0}
            <Bars {...mergedChart} height={260} currency={mergedCur} label={t("charts.merged.monthly")} />
          {/if}
        </section>
      {/if}

      <!-- Block 4: Operational Split -->
      <div class="grid gap-4 lg:grid-cols-3">
        <section class="panel min-w-0 p-5 sm:p-6 lg:col-span-2">
          <div class="mb-3 flex items-center justify-between gap-2">
            <h2 class="text-[15px] font-medium text-ink">{t("home.recent")}</h2>
            <a href={url("/transactions")} class="text-[13px] font-medium text-sub hover:text-ink">{t("home.allTxns")}</a>
          </div>
          {#if mergedRecent.length}
            <ul class="divide-y divide-line">
              {#each mergedRecent as x (`${x.entity}:${x.id}`)}
                <li>
                  <button
                    type="button"
                    onclick={async () => {
                      if (x.entity !== S.e) await setEntity(x.entity);
                      S.drawer = x.id;
                    }}
                    class="flex w-full items-center gap-3 py-2.5 text-start text-[14px] outline-none transition-colors hover:bg-hover focus-visible:ring-2 focus-visible:ring-accent/50"
                  >
                    <span class="w-16 shrink-0 text-[13px] text-sub num">{mdy(x.date)}</span>
                    <span class="shrink-0 text-[13px]" title={x.entity}>{entFlag(x.entity)}</span>
                    <span class="min-w-0 flex-1 truncate text-ink" dir="auto">{x.who ?? x.desc}</span>
                    <span class="hidden shrink-0 text-[12px] text-sub sm:inline">{catLabel(x.category)}</span>
                    <Money value={x.amount} currency={mergedCur} cents={false} plus class="shrink-0 font-medium {x.amount >= 0 ? 'text-good' : 'text-ink'}" />
                  </button>
                </li>
              {/each}
            </ul>
          {:else}
            <p class="py-8 text-center text-[13px] text-sub">{t("common.none")}</p>
          {/if}
        </section>

        <div class="space-y-4">
          <section class="panel min-w-0 p-5 sm:p-6">
            <div class="mb-2 flex items-center justify-between gap-2">
              <h2 class="text-[15px] font-medium text-ink">{t("charts.rec.title")}</h2>
              <a href={url("/reports/flow")} class="text-[12px] font-medium text-sub hover:text-ink">{t("nav.reports")}</a>
            </div>
            <RecurringList
              currency={mergedCur}
              limit={5}
              txns={mergedFlow.txns.map((x) => ({
                date: x.date,
                amount: x.amount,
                category: x.category,
                desc: x.desc,
                who: x.who,
                account: `${x.entity}:${x.account}`,
                source: "merged",
              }))}
            />
          </section>

          {#if mergedFlow.transfers?.journeys.length}
            <section class="panel min-w-0 p-5 sm:p-6">
              <h2 class="text-[15px] font-medium text-ink">{t("charts.merged.journeys")}</h2>
              <p class="mt-0.5 text-[13px] text-sub">{t("charts.merged.journeysSub")}</p>
              <ul class="mt-3 max-h-80 divide-y divide-line overflow-y-auto">
                {#each mergedFlow.transfers.journeys.slice(0, 8) as j (j.legs[0]!.out.ref)}
                  {@const open = j.legs.some((l) => !l.confirmed)}
                  {@const firstOut = j.legs[0]!.out}
                  {@const lastIn = j.legs.at(-1)!.in}
                  {@const codes = [...new Set(j.legs.map((l) => l.code).filter(Boolean))]}
                  {@const fxLeg = j.legs.find((l) => l.rate && l.out.currency !== l.in.currency)}
                  {@const feeLeg = j.legs.find((l) => l.nativeFee && l.nativeFee > 0)}
                  <li class="py-2.5 text-[13px]">
                    <div class="flex flex-wrap items-center justify-between gap-2">
                      <span class="text-sub num">{mdy(firstOut.date)}{lastIn.date !== firstOut.date ? ` → ${mdy(lastIn.date)}` : ""}</span>
                      <span class="flex items-center gap-1.5 font-medium text-ink">
                        <Money value={Math.abs(firstOut.native)} currency={firstOut.currency} cents={true} />
                        {#if lastIn.currency !== firstOut.currency || Math.abs(lastIn.native - Math.abs(firstOut.native)) > 0.01}
                          <span class="text-sub">→</span>
                          <Money value={Math.abs(lastIn.native)} currency={lastIn.currency} cents={true} />
                        {/if}
                      </span>
                    </div>
                    <div class="mt-0.5 flex flex-wrap items-center gap-1.5 text-[12px] text-sub">
                      {#each j.legs as leg, idx (leg.out.ref + leg.in.ref)}
                        {#if idx === 0}<span>{entFlag(leg.out.entity)} <bdi>{leg.out.account}</bdi></span>{/if}
                        <span>→</span>
                        <span>{entFlag(leg.in.entity)} <bdi>{leg.in.account}</bdi></span>
                      {/each}
                      {#if open}
                        <button type="button" class="ms-auto font-medium text-accent-ink hover:underline" disabled={settling} onclick={() => settle([j], "confirmed")}>{t("charts.merged.confirm")}</button>
                      {/if}
                    </div>
                    {#if codes.length || fxLeg || feeLeg || j.fee > 0 || (j.fxSpread !== undefined && Math.abs(j.fxSpread) >= 0.01)}
                      <div class="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] text-sub num">
                        {#each codes as code (code)}
                          <span class="rounded bg-fill px-1.5 py-0.5 font-mono text-ink-2" dir="ltr">{code}</span>
                        {/each}
                        {#if fxLeg}
                          <span dir="ltr">1 {fxLeg.out.currency} = {fxLeg.rate?.toFixed(4)} {fxLeg.in.currency}</span>
                        {/if}
                        {#if feeLeg && feeLeg.nativeFee}
                          <span>{t("charts.journey.fee", { amount: moneyText(feeLeg.nativeFee, feeLeg.feeCurrency ?? mergedCur, true) })}</span>
                        {:else if j.fee > 0}
                          <span>{t("charts.journey.fee", { amount: moneyText(j.fee, mergedCur, true) })}</span>
                        {/if}
                        {#if j.fxSpread !== undefined && Math.abs(j.fxSpread) >= 0.01}
                          <span class={j.fxSpread < 0 ? "text-good" : "text-sub"}>
                            {t("charts.journey.fx", { amount: `${j.fxSpread < 0 ? "+" : "−"}${moneyText(Math.abs(j.fxSpread), mergedCur, true)}` })}
                          </span>
                        {/if}
                      </div>
                    {/if}
                  </li>
                {/each}
              </ul>
            </section>
          {/if}
        </div>
      </div>
    {/if}
  {:else}
    <!-- SINGLE-ENTITY BUSINESS COMMAND CENTER -->
    <!-- Block 2: 4-KPI Pulse Bar -->
    <section class="grid gap-4 sm:grid-cols-2 lg:grid-cols-4" aria-label={t("home.m.title")}>
      <div class="panel p-5">
        {#if us}
          <Stat
            label={t("home.cash")}
            value={cash}
            currency={cur}
            size="md"
            delta={delta(cash, prevCash)}
            hint={p.to >= thisMonth ? t("home.today") : t("home.endOf", { month: monthYear(p.to) })}
          />
        {:else}
          <Stat label={t("common.moneyIn")} value={moneyIn} currency={cur} size="md" delta={delta(moneyIn, sumOf(prevTs))} hint={t("home.payments", { n: ts.length })} />
        {/if}
      </div>

      <div class="panel p-5">
        <Stat label={t("home.mode.revenue")} value={revenue} currency={cur} size="md" delta={delta(revenue, prevRevenue)} hint={periodLabel(p)} />
      </div>

      <div class="panel p-5">
        <Stat label={t("home.mode.expenses")} value={expenses} currency={cur} size="md" delta={delta(expenses, prevExpenses)} invert hint={periodLabel(p)} />
      </div>

      {#if !us && tb}
        <a href={url("/tax/il")} class="panel block p-5 outline-none transition-colors hover:bg-hover focus-visible:ring-2 focus-visible:ring-accent/50">
          <Stat
            label={t(tb.balance < 0 ? "home.refund" : "home.taxToPay", { year: S.year })}
            value={Math.abs(tb.balance)}
            currency={cur}
            size="md"
            class={tb.balance <= 0 ? "[&_[data-ui=money]]:text-good" : "[&_[data-ui=money]]:text-bad"}
            hint={t("home.afterPoints", { points: tb.points.toFixed(2) })}
          />
        </a>
      {:else}
        <div class="panel p-5">
          <Stat
            label={t("home.kpi.net")}
            value={netProfit}
            currency={cur}
            size="md"
            delta={delta(netProfit, prevNet)}
            hint={Math.abs(ownerDraws) >= 1 ? `${periodLabel(p)} · ${moneyText(Math.abs(ownerDraws), cur, false)} ${ownerDraws > 0 ? "drawn" : "contributed"}` : periodLabel(p)}
          />
        </div>
      {/if}
    </section>

    <!-- Block 3: Hero Chart (Converging Highway | Monthly) -->
    <section class="panel min-w-0 p-5 sm:p-6">
      <div class="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 class="text-[15px] font-medium text-ink">
            {heroView === "highway" ? t("charts.flow.title") : MODES.find((m) => m.key === mode)?.label ?? t("home.mode.profit")}
          </h2>
          <p class="text-[13px] text-sub">{periodLabel(p)}</p>
        </div>
        <div class="flex flex-wrap items-center gap-2">
          <Segmented value={heroView} onchange={(k) => (heroView = k as "highway" | "monthly")} size="sm" label={t("home.chart.mode")} items={heroViewItems} />
          {#if heroView === "monthly"}
            <Segmented value={mode} onchange={(k) => (mode = k)} size="sm" label={t("home.chart.mode")} items={MODES} />
          {/if}
        </div>
      </div>
      {#if heroView === "highway"}
        <FlowCard
          {ts}
          currency={cur}
          sub={periodLabel(p)}
          from={liveSpan.from}
          to={liveSpan.to}
          lockedScope="this"
          hideTitle
          height={320}
        />
      {:else}
        <Bars
          bind:focus={hl}
          {...chart}
          height={260}
          currency={cur}
          label={MODES.find((m) => m.key === mode)?.label ?? t("home.mode.profit")}
          onselect={(r) => go("transactions", `month:${r.key}`)}
        />
      {/if}
    </section>

    <!-- Block 4: Two-Column Operational Split -->
    <div class="grid gap-4 lg:grid-cols-3">
      <section class="panel min-w-0 p-5 sm:p-6 lg:col-span-2">
        <div class="mb-3 flex items-center justify-between gap-2">
          <h2 class="text-[15px] font-medium text-ink">{t("home.recent")}</h2>
          <a href={url("/transactions")} class="text-[13px] font-medium text-sub hover:text-ink">{t("home.allTxns")}</a>
        </div>
        {#if recent.length}
          <ul class="divide-y divide-line">
            {#each recent as x (x.id)}
              <li>
                <button
                  type="button"
                  onclick={() => (S.drawer = x.id)}
                  class="flex w-full items-center gap-3 py-2.5 text-start text-[14px] outline-none transition-colors hover:bg-hover focus-visible:ring-2 focus-visible:ring-accent/50"
                >
                  <span class="w-16 shrink-0 text-[13px] text-sub num">{mdy(x.date)}</span>
                  <span class="min-w-0 flex-1 truncate text-ink" dir="auto">{x.who ?? x.desc}</span>
                  <span class="hidden shrink-0 text-[12px] text-sub sm:inline">{catLabel(x.category)}</span>
                  <Money value={baseOf(x)} currency={cur} cents={false} plus class="shrink-0 font-medium {baseOf(x) >= 0 ? 'text-good' : 'text-ink'}" />
                </button>
              </li>
            {/each}
          </ul>
        {:else}
          <p class="py-8 text-center text-[13px] text-sub">{t("common.none")}</p>
        {/if}
      </section>

      <div class="space-y-4">
        <section class="panel min-w-0 p-5 sm:p-6">
          <div class="mb-2 flex items-center justify-between gap-2">
            <h2 class="text-[15px] font-medium text-ink">{t("charts.rec.title")}</h2>
            <a href={url("/reports/flow")} class="text-[12px] font-medium text-sub hover:text-ink">{t("nav.reports")}</a>
          </div>
          <RecurringList currency={cur} limit={4} />
        </section>

        <section class="panel min-w-0 p-5 sm:p-6">
          <Insights {p} />
        </section>
      </div>
    </div>
  {/if}

  {#if S.data?.txns.length || homeScope === "merged"}
    <CockpitStrip
      scope={homeScope}
      currency={homeScope === "merged" ? mergedCur : cur}
      {todayIso}
      spent={homeScope === "merged" && mergedFlow ? { out: mergedFlow.totals?.out ?? 0, months: mergedFlow.monthly?.length ?? 1 } : undefined}
      pendingTransfers={mergedFlow?.transfers?.pending ?? 0}
    />
  {/if}
</div>
