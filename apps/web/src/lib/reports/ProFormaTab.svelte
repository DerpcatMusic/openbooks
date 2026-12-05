<script lang="ts">
  // Interactive 12-Month Rolling Pro-Forma P&L + Spendable Cash Runway + Unit Economics & Capital Return Calculator
  // (ROI, ROIC, Gross & Contribution Margin, Break-Even, MRR/ARR, LTV, CAC, LTV:CAC, Payback, NPV, IRR).
  import { isCard } from "@openbooks/core";
  import { rateOf } from "#lib/fx.svelte.ts";
  import { t } from "#lib/i18n.svelte.ts";
  import { saveCsv } from "#lib/reports/download.ts";
  import { S, balances, ent, fmt, monthYear, yearTxns } from "#lib/stores/books.svelte.ts";
  import { Badge, Button, Card, Input, Money, Segmented } from "#lib/ui/index.ts";
  import {
    applyScenarioPreset,
    computeUnitEconomics,
    deriveBaselineDrivers,
    projectProForma,
    type ProFormaDrivers,
    type ScenarioPreset,
  } from "./proforma.ts";

  const cur = $derived(ent().currency ?? "USD");
  const counterCur = $derived(cur === "ILS" ? "USD" : "ILS");
  const todayIso = new Date().toLocaleDateString("sv");
  const startYm = $derived(todayIso.slice(0, 7));
  const liveFx = $derived(rateOf("USD", todayIso) ?? 3.65);

  const currentCash = $derived.by(() => {
    const b = balances(todayIso);
    return Object.entries(b).reduce((s, [a, v]) => (isCard(a) ? s : s + v), 0);
  });

  const baseline = $derived(deriveBaselineDrivers(yearTxns(S.year), currentCash, liveFx, cur === "ILS" ? 28 : 21));

  let preset = $state<ScenarioPreset>("base");
  let startingCash = $state(0);
  let baseMonthlyRevenue = $state(8_000);
  let monthlyGrowthPct = $state(5);
  let monthlyChurnPct = $state(1.5);
  let processorFeePct = $state(5);
  let fixedMonthlyOpex = $state(2_000);
  let usdIlsFx = $state(3.65);
  let effectiveTaxReservePct = $state(25);
  let seededEntity = $state("");

  function seedFromBooks(p: ScenarioPreset = "base") {
    const d = applyScenarioPreset(baseline, p);
    preset = p;
    startingCash = d.startingCash;
    baseMonthlyRevenue = d.baseMonthlyRevenue;
    monthlyGrowthPct = d.monthlyGrowthPct;
    monthlyChurnPct = d.monthlyChurnPct;
    processorFeePct = d.processorFeePct;
    fixedMonthlyOpex = d.fixedMonthlyOpex;
    usdIlsFx = d.usdIlsFx;
    effectiveTaxReservePct = d.effectiveTaxReservePct;
  }

  $effect(() => {
    if (S.e && S.e !== seededEntity) {
      seededEntity = S.e;
      seedFromBooks("base");
    }
  });

  const drivers = $derived<ProFormaDrivers>({
    startingCash: Number(startingCash) || 0,
    baseMonthlyRevenue: Math.max(0, Number(baseMonthlyRevenue) || 0),
    monthlyGrowthPct: Number(monthlyGrowthPct) || 0,
    monthlyChurnPct: Math.max(0, Number(monthlyChurnPct) || 0),
    processorFeePct: Math.min(100, Math.max(0, Number(processorFeePct) || 0)),
    fixedMonthlyOpex: Math.max(0, Number(fixedMonthlyOpex) || 0),
    usdIlsFx: Math.max(0.01, Number(usdIlsFx) || 3.65),
    effectiveTaxReservePct: Math.min(100, Math.max(0, Number(effectiveTaxReservePct) || 0)),
  });

  const pf = $derived(projectProForma(drivers, startYm, cur));

  // Unit Economics & Capital Return inputs (linked by default to Pro-Forma, independently tunable)
  let ueArpu = $state(49);
  let ueVarCostPct = $state(0);
  let ueCac = $state(120);
  let ueInvestedCapital = $state(15_000);
  let ueDiscountRatePct = $state(10);

  const ue = $derived(
    computeUnitEconomics({
      mrr: drivers.baseMonthlyRevenue,
      arpu: Math.max(0, Number(ueArpu) || 0),
      grossMarginPct: Math.max(0, 100 - drivers.processorFeePct),
      variableCostPct: Math.max(0, Number(ueVarCostPct) || 0),
      monthlyChurnPct: drivers.monthlyChurnPct,
      cac: Math.max(0, Number(ueCac) || 0),
      fixedMonthlyOpex: drivers.fixedMonthlyOpex,
      investedCapital: Math.max(0, Number(ueInvestedCapital) || 0),
      annualNetProfit: pf.totals.netAfterTax,
      annualDiscountRatePct: Number(ueDiscountRatePct) || 10,
      monthlyCashFlows: pf.months.map((m) => m.netAfterTax),
    }),
  );

  // Responsive SVG geometry for 12-month trajectory
  const W = 720,
    H = 210,
    PAD_X = 24,
    PAD_Y = 20;
  const svgChart = $derived.by(() => {
    const ms = pf.months;
    const vals = ms.flatMap((m) => [m.revenue, m.cogs + m.fixedOpex + m.taxReserve, m.endingSpendableCash, 0]);
    const minV = Math.min(0, ...vals);
    const maxV = Math.max(1, ...vals);
    const span = Math.max(1, maxV - minV);
    const xOf = (i: number) => PAD_X + (i / Math.max(1, ms.length - 1)) * (W - PAD_X * 2);
    const yOf = (v: number) => H - PAD_Y - ((v - minV) / span) * (H - PAD_Y * 2);
    const poly = (fn: (m: (typeof ms)[number]) => number) => ms.map((m, i) => `${xOf(i).toFixed(1)},${yOf(fn(m)).toFixed(1)}`).join(" ");
    const zeroY = yOf(0);
    const cashArea = `${xOf(0).toFixed(1)},${zeroY.toFixed(1)} ${poly((m) => m.endingSpendableCash)} ${xOf(ms.length - 1).toFixed(1)},${zeroY.toFixed(1)}`;
    return {
      revLine: poly((m) => m.revenue),
      outLine: poly((m) => m.cogs + m.fixedOpex + m.taxReserve),
      cashLine: poly((m) => m.endingSpendableCash),
      cashArea,
      zeroY,
      points: ms.map((m, i) => ({ x: xOf(i), yCash: yOf(m.endingSpendableCash), label: m.ym.slice(5) })),
    };
  });

  function exportProFormaCsv() {
    const head = [
      t("pf.col.month"),
      t("pf.col.rev"),
      t("pf.col.cogs"),
      t("pf.col.gross"),
      t("pf.col.opex"),
      t("pf.col.ebitda"),
      t("pf.col.tax"),
      t("pf.col.net"),
      t("pf.col.spendable"),
      t("pf.col.fxEq", { cur: counterCur }),
    ];
    const body = pf.months.map((m) => [
      m.ym,
      m.revenue.toFixed(2),
      m.cogs.toFixed(2),
      m.grossProfit.toFixed(2),
      m.fixedOpex.toFixed(2),
      m.operatingProfit.toFixed(2),
      m.taxReserve.toFixed(2),
      m.netAfterTax.toFixed(2),
      m.endingSpendableCash.toFixed(2),
      m.convertedSpendableCash.toFixed(2),
    ]);
    const csv = [head, ...body].map((r) => r.join(",")).join("\n");
    saveCsv(`${ent().short ?? "books"} pro-forma-${preset}`, csv);
  }

  const cellPad = "px-3 py-2.5 first:ps-4 last:pe-4 whitespace-nowrap";
</script>

<div class="space-y-6 pb-12">
  <!-- Scenario Preset Bar + Driver Controls -->
  <Card title={t("pf.title")} description={t("pf.sub")}>
    {#snippet actions()}
      <div class="flex flex-wrap items-center gap-2 print:hidden">
        <Segmented
          size="sm"
          label={t("pf.title")}
          value={preset}
          onchange={(k) => seedFromBooks(k as ScenarioPreset)}
          items={[
            { key: "base", label: t("pf.preset.base") },
            { key: "bull", label: t("pf.preset.bull") },
            { key: "bear", label: t("pf.preset.bear") },
          ]} />
        <Button size="sm" variant="ghost" icon="refresh" onclick={() => seedFromBooks("base")}>{t("pf.resetBooks")}</Button>
        <Button size="sm" icon="download" onclick={exportProFormaCsv}>{t("pf.exportCsv")}</Button>
      </div>
    {/snippet}

    <div class="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      <Input label={t("pf.driver.startingCash")} type="number" step="100" numeric bind:value={startingCash} />
      <Input label={t("pf.driver.baseRev")} type="number" step="100" min="0" numeric bind:value={baseMonthlyRevenue} />
      <Input label={t("pf.driver.growth")} type="number" step="0.5" numeric bind:value={monthlyGrowthPct} />
      <Input label={t("pf.driver.churn")} type="number" step="0.25" min="0" numeric bind:value={monthlyChurnPct} />
      <Input label={t("pf.driver.fee")} type="number" step="0.2" min="0" max="100" numeric bind:value={processorFeePct} />
      <Input label={t("pf.driver.opex")} type="number" step="100" min="0" numeric bind:value={fixedMonthlyOpex} />
      <Input label={t("pf.driver.fx")} type="number" step="0.01" min="0.1" numeric bind:value={usdIlsFx} />
      <Input label={t("pf.driver.tax")} type="number" step="1" min="0" max="100" numeric bind:value={effectiveTaxReservePct} />
    </div>

    <!-- 4 Headline Pro-Forma KPIs -->
    <div class="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      <div class="rounded-xl border border-line bg-fill/35 p-3.5">
        <div class="text-[12px] text-sub">{t("pf.kpi.rev12")}</div>
        <div class="display mt-1 text-[20px] text-ink"><Money value={pf.totals.revenue} currency={cur} cents={false} /></div>
        <div class="mt-0.5 text-[11px] text-sub num">{pf.totals.grossMarginPct}% gross margin</div>
      </div>

      <div class="rounded-xl border border-line bg-fill/35 p-3.5">
        <div class="text-[12px] text-sub">{t("pf.kpi.arr12")}</div>
        <div class="display mt-1 text-[20px] text-ink"><Money value={pf.totals.arrMonth12} currency={cur} cents={false} /></div>
        <div class="mt-0.5 text-[11px] text-sub num">{monthYear(pf.months[11]!.ym)}</div>
      </div>

      <div class="rounded-xl border border-line bg-fill/35 p-3.5">
        <div class="text-[12px] text-sub">{t("pf.kpi.net12")}</div>
        <div class="display mt-1 text-[20px]">
          <Money value={pf.totals.netAfterTax} currency={cur} cents={false} class={pf.totals.netAfterTax >= 0 ? "text-good" : "text-bad"} />
        </div>
        <div class="mt-0.5 text-[11px] text-sub">
          {t("pf.col.tax")}: <Money value={pf.totals.taxReserve} currency={cur} cents={false} />
        </div>
      </div>

      <div class="rounded-xl border border-line-strong bg-fill/55 p-3.5">
        <div class="flex items-center justify-between gap-2">
          <span class="text-[12px] font-medium text-sub">{t("pf.kpi.endCash")}</span>
          {#if pf.totals.cashZeroMonth !== null}
            <Badge size="sm" tone="bad">M{pf.totals.cashZeroMonth}</Badge>
          {:else}
            <Badge size="sm" tone="good">12m+</Badge>
          {/if}
        </div>
        <div class="display mt-1 text-[20px]">
          <Money value={pf.totals.endingSpendableCash} currency={cur} cents={false} class={pf.totals.endingSpendableCash >= 0 ? "text-good" : "text-bad"} />
        </div>
        <div class="mt-0.5 text-[11px] text-sub">
          {pf.totals.cashZeroMonth !== null ? t("pf.kpi.zeroWarn", { m: pf.totals.cashZeroMonth }) : t("pf.kpi.solvent")}
        </div>
      </div>
    </div>
  </Card>

  <!-- 12-Month Trajectory SVG Chart -->
  <section class="panel p-4 sm:p-5">
    <div class="mb-3 flex flex-wrap items-center justify-between gap-2">
      <h3 class="text-[14px] font-medium text-ink">{t("pf.chart.title")}</h3>
      <div class="flex flex-wrap items-center gap-4 text-[12px] text-sub">
        <span class="inline-flex items-center gap-1.5"><span class="inline-block size-2.5 rounded-full bg-s3"></span>{t("pf.chart.rev")}</span>
        <span class="inline-flex items-center gap-1.5"><span class="inline-block size-2.5 rounded-full bg-s2"></span>{t("pf.chart.out")}</span>
        <span class="inline-flex items-center gap-1.5"><span class="inline-block size-2.5 rounded-full bg-s1"></span>{t("pf.chart.cash")}</span>
      </div>
    </div>

    <div dir="ltr">
      <svg viewBox="0 0 {W} {H}" class="block h-52 w-full" role="img" aria-label={t("pf.chart.title")}>
      <line x1={PAD_X} y1={svgChart.zeroY} x2={W - PAD_X} y2={svgChart.zeroY} stroke="var(--line-strong)" stroke-dasharray="4 4" stroke-width="1" />
      <polygon points={svgChart.cashArea} fill="var(--color-s1)" fill-opacity="0.1" />
      <polyline points={svgChart.revLine} fill="none" stroke="var(--color-s3)" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" />
      <polyline points={svgChart.outLine} fill="none" stroke="var(--color-s2)" stroke-width="2" stroke-dasharray="5 3" stroke-linecap="round" stroke-linejoin="round" />
      <polyline points={svgChart.cashLine} fill="none" stroke="var(--color-s1)" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" />
      {#each svgChart.points as pt (pt.label)}
        <circle cx={pt.x} cy={pt.yCash} r="3" fill="var(--color-s1)" />
        <text x={pt.x} y={H - 4} text-anchor="middle" font-size="10" fill="var(--sub)">{pt.label}</text>
      {/each}
      </svg>
    </div>
  </section>

  <!-- 12-Month Pro-Forma Statement Table -->
  <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
  <div class="panel max-w-full overflow-x-auto overscroll-x-contain" data-ui="table" role="region" aria-label={t("pf.title")} tabindex="0">
    <table class="w-full border-separate border-spacing-0 text-[13px]">
      <caption class="sr-only">{t("pf.title")}</caption>
      <thead>
        <tr class="[&>th]:border-b [&>th]:border-line [&>th]:bg-side [&>th]:font-medium [&>th]:text-sub">
          <th scope="col" class="text-start {cellPad}">{t("pf.col.month")}</th>
          <th scope="col" class="text-end {cellPad}">{t("pf.col.rev")}</th>
          <th scope="col" class="text-end {cellPad}">{t("pf.col.cogs")}</th>
          <th scope="col" class="text-end {cellPad}">{t("pf.col.gross")}</th>
          <th scope="col" class="text-end {cellPad}">{t("pf.col.opex")}</th>
          <th scope="col" class="text-end {cellPad}">{t("pf.col.ebitda")}</th>
          <th scope="col" class="text-end {cellPad}">{t("pf.col.tax")}</th>
          <th scope="col" class="text-end {cellPad}">{t("pf.col.net")}</th>
          <th scope="col" class="text-end {cellPad}">{t("pf.col.spendable")}</th>
          <th scope="col" class="text-end {cellPad}">{t("pf.col.fxEq", { cur: counterCur })}</th>
        </tr>
      </thead>
      <tbody class="divide-y divide-line">
        {#each pf.months as m (m.ym)}
          <tr class="hover:bg-hover">
            <td class="font-medium text-ink num {cellPad}">{monthYear(m.ym)}</td>
            <td class="text-end text-ink-2 {cellPad}"><Money value={m.revenue} currency={cur} cents={false} /></td>
            <td class="text-end text-sub {cellPad}"><Money value={-m.cogs} currency={cur} cents={false} /></td>
            <td class="text-end text-ink-2 {cellPad}"><Money value={m.grossProfit} currency={cur} cents={false} /></td>
            <td class="text-end text-sub {cellPad}"><Money value={-m.fixedOpex} currency={cur} cents={false} /></td>
            <td class="text-end {cellPad}"><Money value={m.operatingProfit} currency={cur} cents={false} class={m.operatingProfit >= 0 ? "text-ink" : "text-bad"} /></td>
            <td class="text-end text-warn {cellPad}"><Money value={-m.taxReserve} currency={cur} cents={false} /></td>
            <td class="text-end font-medium {cellPad}"><Money value={m.netAfterTax} currency={cur} cents={false} class={m.netAfterTax >= 0 ? "text-good" : "text-bad"} /></td>
            <td class="text-end font-medium {cellPad}"><Money value={m.endingSpendableCash} currency={cur} cents={false} class={m.endingSpendableCash >= 0 ? "text-ink" : "text-bad"} /></td>
            <td class="text-end text-sub {cellPad}"><Money value={m.convertedSpendableCash} currency={counterCur} cents={false} /></td>
          </tr>
        {/each}
      </tbody>
      <tfoot>
        <tr class="font-medium text-ink [&>td]:border-t [&>td]:border-line-strong [&>td]:bg-side">
          <td class={cellPad}>{t("common.total")}</td>
          <td class="text-end {cellPad}"><Money value={pf.totals.revenue} currency={cur} cents={false} /></td>
          <td class="text-end {cellPad}"><Money value={-pf.totals.cogs} currency={cur} cents={false} /></td>
          <td class="text-end {cellPad}"><Money value={pf.totals.grossProfit} currency={cur} cents={false} /></td>
          <td class="text-end {cellPad}"><Money value={-pf.totals.fixedOpex} currency={cur} cents={false} /></td>
          <td class="text-end {cellPad}"><Money value={pf.totals.operatingProfit} currency={cur} cents={false} /></td>
          <td class="text-end text-warn {cellPad}"><Money value={-pf.totals.taxReserve} currency={cur} cents={false} /></td>
          <td class="text-end {cellPad}"><Money value={pf.totals.netAfterTax} currency={cur} cents={false} class={pf.totals.netAfterTax >= 0 ? "text-good" : "text-bad"} /></td>
          <td class="text-end {cellPad}"><Money value={pf.totals.endingSpendableCash} currency={cur} cents={false} class={pf.totals.endingSpendableCash >= 0 ? "text-good" : "text-bad"} /></td>
          <td class="text-end text-sub {cellPad}"><Money value={pf.months[11]!.convertedSpendableCash} currency={counterCur} cents={false} /></td>
        </tr>
      </tfoot>
    </table>
  </div>

  <!-- Unit Economics & Capital Return Calculator -->
  <Card title={t("pf.ue.title")} description={t("pf.ue.sub")}>
    <div class="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
      <Input label={t("pf.ue.in.arpu")} type="number" step="1" min="0" numeric bind:value={ueArpu} />
      <Input label={t("pf.ue.in.varCost")} type="number" step="0.5" min="0" max="100" numeric bind:value={ueVarCostPct} />
      <Input label={t("pf.ue.in.cac")} type="number" step="5" min="0" numeric bind:value={ueCac} />
      <Input label={t("pf.ue.in.cap")} type="number" step="500" min="0" numeric bind:value={ueInvestedCapital} />
      <Input label={t("pf.ue.in.disc")} type="number" step="0.5" min="0" max="100" numeric bind:value={ueDiscountRatePct} />
    </div>

    <div class="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
      <div class="rounded-xl border border-line p-3.5">
        <div class="text-[12px] text-sub">{t("pf.ue.mrrArr")}</div>
        <div class="display mt-1 text-[17px] text-ink"><Money value={ue.mrr} currency={cur} cents={false} /></div>
        <div class="mt-0.5 text-[11px] text-sub">ARR <Money value={ue.arr} currency={cur} cents={false} /></div>
      </div>

      <div class="rounded-xl border border-line p-3.5">
        <div class="text-[12px] text-sub">{t("pf.ue.margins")}</div>
        <div class="display mt-1 text-[17px] text-ink num">{ue.grossMarginPct}% / {ue.contributionMarginPct}%</div>
        <div class="mt-0.5 text-[11px] text-sub"><Money value={ue.contributionPerCustomer} currency={cur} /> / unit</div>
      </div>

      <div class="rounded-xl border border-line p-3.5">
        <div class="text-[12px] text-sub">{t("pf.ue.breakEven")}</div>
        <div class="display mt-1 text-[17px] text-ink">
          {#if ue.breakEvenRevenue !== null}<Money value={ue.breakEvenRevenue} currency={cur} cents={false} />{:else}{t("pf.ue.na")}{/if}
        </div>
        <div class="mt-0.5 text-[11px] text-sub num">
          {ue.breakEvenCustomers !== null ? t("pf.ue.breakEvenSub", { n: fmt(ue.breakEvenCustomers, 0) }) : t("pf.ue.na")}
        </div>
      </div>

      <div class="rounded-xl border border-line p-3.5">
        <div class="text-[12px] text-sub">{t("pf.ue.ltv")}</div>
        <div class="display mt-1 text-[17px] text-ink">
          {#if ue.ltv !== null}<Money value={ue.ltv} currency={cur} cents={false} />{:else}∞{/if}
        </div>
        <div class="mt-0.5 text-[11px] text-sub num">CAC <Money value={ue.cac} currency={cur} cents={false} /></div>
      </div>

      <div class="rounded-xl border border-line p-3.5">
        <div class="text-[12px] text-sub">{t("pf.ue.ltvCac")} · {t("pf.ue.payback")}</div>
        <div class="display mt-1 text-[17px] {ue.ltvToCac !== null && ue.ltvToCac >= 3 ? 'text-good' : 'text-ink'} num">
          {ue.ltvToCac !== null ? `${ue.ltvToCac}×` : "∞"}
        </div>
        <div class="mt-0.5 text-[11px] text-sub num">
          {ue.cacPaybackMonths !== null ? t("pf.ue.paybackMo", { m: ue.cacPaybackMonths }) : t("pf.ue.na")}
        </div>
      </div>

      <div class="rounded-xl border border-line p-3.5">
        <div class="text-[12px] text-sub">{t("pf.ue.roi")}</div>
        <div class="display mt-1 text-[17px] {ue.roiPct !== null && ue.roiPct >= 0 ? 'text-good' : 'text-bad'} num">
          {ue.roiPct !== null ? `${ue.roiPct > 0 ? "+" : ""}${ue.roiPct}%` : t("pf.ue.na")}
        </div>
      </div>

      <div class="rounded-xl border border-line p-3.5">
        <div class="text-[12px] text-sub">{t("pf.ue.roic")}</div>
        <div class="display mt-1 text-[17px] {ue.roicPct !== null && ue.roicPct >= 0 ? 'text-good' : 'text-bad'} num">
          {ue.roicPct !== null ? `${ue.roicPct > 0 ? "+" : ""}${ue.roicPct}%` : t("pf.ue.na")}
        </div>
      </div>

      <div class="rounded-xl border border-line p-3.5 sm:col-span-2">
        <div class="text-[12px] text-sub">{t("pf.ue.npv")} (@ {ueDiscountRatePct}%)</div>
        <div class="display mt-1 text-[17px]">
          <Money value={ue.npv} currency={cur} cents={false} class={ue.npv >= 0 ? "text-good" : "text-bad"} />
        </div>
      </div>

      <div class="rounded-xl border border-line p-3.5">
        <div class="text-[12px] text-sub">{t("pf.ue.irr")}</div>
        <div class="display mt-1 text-[17px] {ue.irrAnnualPct !== null && ue.irrAnnualPct >= 0 ? 'text-good' : 'text-ink'} num">
          {ue.irrAnnualPct !== null ? `${ue.irrAnnualPct}%` : t("pf.ue.na")}
        </div>
      </div>
    </div>
  </Card>
</div>
