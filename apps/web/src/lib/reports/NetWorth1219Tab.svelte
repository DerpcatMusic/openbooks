<script lang="ts">
  // Israeli Form 1219 Capital Declaration Reconciliation Bridge (הצהרת הון / השוואת הון).
  // Reconciles Baseline Net Worth (e.g. 2025-03-21) + Cumulative Pre-Tax Profit + Exempt Inflows
  // − Taxes & BTL Paid − Personal Living Expenses against Current Recorded Net Worth across Personal + LLC + Assets.
  import { group, latestValuation, pl, todayIso as getTodayIso } from "@openbooks/core";
  import { paidTotal } from "@openbooks/country-il";
  import type { AssetAccount } from "@openbooks/schema";
  import { request, type NetWorth } from "#lib/api.ts";
  import { bizFor } from "#lib/crossborder.svelte.ts";
  import { il as ilSettings } from "#lib/filings.svelte.ts";
  import { rateOf } from "#lib/fx.svelte.ts";
  import { t } from "#lib/i18n.svelte.ts";
  import { S, balances, doc, isUS, mdy, saveDoc, toast } from "#lib/stores/books.svelte.ts";
  import { moneyText } from "#lib/ui/money.ts";
  import { Badge, Button, Card, Icon, Input, Money } from "#lib/ui/index.ts";
  import { computeForm1219Bridge, type Form1219AccountItem, type Form1219Config } from "./proforma.ts";

  const todayIso = getTodayIso();
  const usdIls = $derived(rateOf("USD", todayIso) ?? 3.65);

  const savedCfg = $derived(doc<Partial<Form1219Config>>("form1219", {}));

  let baselineDate = $state("2025-03-21");
  let baselineNetWorthIls = $state(120_000);
  let monthlyLivingExpensesIls = $state(7_500);
  let taxesPaidOverrideStr = $state("");
  let exemptInflowsAdjIls = $state(0);
  let unrealizedGainsAdjIls = $state(0);
  let hydratedFor = $state("");

  $effect(() => {
    const sig = `${S.e}:${JSON.stringify(savedCfg)}`;
    if (sig !== hydratedFor) {
      hydratedFor = sig;
      baselineDate = savedCfg.baselineDate || "2025-03-21";
      baselineNetWorthIls = savedCfg.baselineNetWorthIls ?? 120_000;
      monthlyLivingExpensesIls = savedCfg.monthlyLivingExpensesIls ?? 7_500;
      taxesPaidOverrideStr = savedCfg.taxesPaidOverrideIls != null ? String(savedCfg.taxesPaidOverrideIls) : "";
      exemptInflowsAdjIls = savedCfg.exemptInflowsAdjustmentIls ?? 0;
      unrealizedGainsAdjIls = savedCfg.unrealizedGainsAdjustmentIls ?? 0;
    }
  });

  async function saveBaseline() {
    const next: Form1219Config = {
      baselineDate: /^\d{4}-\d{2}-\d{2}$/.test(baselineDate) ? baselineDate : "2025-03-21",
      baselineNetWorthIls: Number(baselineNetWorthIls) || 0,
      monthlyLivingExpensesIls: Math.max(0, Number(monthlyLivingExpensesIls) || 0),
      taxesPaidOverrideIls: taxesPaidOverrideStr.trim() === "" ? null : Math.max(0, Number(taxesPaidOverrideStr) || 0),
      exemptInflowsAdjustmentIls: Number(exemptInflowsAdjIls) || 0,
      unrealizedGainsAdjustmentIls: Number(unrealizedGainsAdjIls) || 0,
    };
    await saveDoc("form1219", next);
    toast(t("nw1219.saved"));
  }

  // Live combined Net Worth in ILS from /api/networth, with clean local fallback
  let nwData = $state<NetWorth | null>(null);
  $effect(() => {
    void S.v;
    void S.rev;
    const d = todayIso;
    let stale = false;
    request<NetWorth>(`/api/networth?currency=ILS&from=${d}&to=${d}`)
      .then((res) => {
        if (!stale && res?.series) nwData = res;
      })
      .catch(() => {
        if (!stale) nwData = null;
      });
    return () => {
      stale = true;
    };
  });

  const accountItems = $derived.by((): Form1219AccountItem[] => {
    const assets = doc<AssetAccount[]>("assets", []);
    const assetNames = new Set(assets.map((a) => a.name));
    if (nwData?.series?.length) {
      const idx = Math.max(0, nwData.dates.length - 1);
      return nwData.series
        .map((s): Form1219AccountItem => {
          const raw = s.values[idx] ?? 0;
          const v = s.liability ? -Math.abs(raw) : raw;
          const entMeta = S.data?.entities.find((e) => e.id === s.entity);
          const isUsEnt = entMeta?.currency === "USD" || entMeta?.kind === "us";
          const kind: Form1219AccountItem["kind"] = s.liability
            ? "liability"
            : s.entity === "_assets" || assetNames.has(s.account)
              ? "personal_asset"
              : isUsEnt
                ? "us_llc"
                : "il_bank";
          return {
            label: `${entMeta?.short || entMeta?.name || ""} · ${s.account}`.replace(/^\s*·\s*/, ""),
            kind,
            amountIls: v,
          };
        })
        .filter((x) => Math.abs(x.amountIls) >= 1);
    }

    // Local fallback from current entity balances + personal assets
    const b = balances(todayIso);
    const fx = isUS() ? usdIls : 1;
    const out: Form1219AccountItem[] = Object.entries(b)
      .filter(([, v]) => Math.abs(v) >= 1)
      .map(([acct, v]) => ({
        label: acct,
        kind: v < 0 ? "liability" : isUS() ? "us_llc" : "il_bank",
        amountIls: v * fx,
      }));
    for (const a of assets) {
      const lv = latestValuation(a.valuations);
      if (!lv) continue;
      const afx = a.currency === "ILS" ? 1 : rateOf(a.currency, todayIso) ?? usdIls;
      out.push({ label: a.name, kind: "personal_asset", amountIls: lv.value * afx });
    }
    return out;
  });

  const currentRecordedNetWorthIls = $derived(accountItems.reduce((s, a) => s + a.amountIls, 0));

  // Cumulative profit, taxes paid, exempt inflows, and personal spend since baselineDate across open + sibling entities
  const spanMetrics = $derived.by(() => {
    const txns = (S.data?.txns ?? []).filter((x) => x.date > baselineDate && x.date <= todayIso);
    const fx = isUS() ? usdIls : 1;
    const p = pl(txns);
    let profitIls = (p.revenue + p.other - p.cogs - p.opex) * fx;

    // Include sibling entity profit for overlapping tax years when multi-entity books exist
    const years = S.data?.years ?? [S.year];
    const startYear = Number(baselineDate.slice(0, 4)) || S.year;
    for (const yy of years.filter((yr) => yr >= startYear)) {
      const bz = bizFor(yy);
      if (bz && !("error" in bz)) {
        for (const b of bz) {
          if (b.entity.id === S.e) continue;
          const bfx = b.year.currency === "ILS" ? 1 : usdIls;
          const linesAfter = b.year.lines?.filter((l) => l.date > baselineDate && l.date <= todayIso);
          if (linesAfter?.length) {
            profitIls += linesAfter.reduce((acc, l) => acc + l.amount, 0) * bfx;
          }
        }
      }
    }

    const exemptIls =
      txns
        .filter((x) => group(x.category) === "exempt" && x.amount > 0)
        .reduce((s, x) => s + x.amount, 0) * fx;

    const personalSpendIls =
      txns
        .filter((x) => group(x.category) === "personal" && x.amount < 0)
        .reduce((s, x) => s + Math.abs(x.amount), 0) * fx;

    const adv = ilSettings().advancesPaid.filter((a) => a.date > baselineDate && a.date <= todayIso);
    const paidAdvIls = adv.reduce((s, a) => s + a.amount, 0) || paidTotal(ilSettings().advancesPaid, S.year, "tax") + paidTotal(ilSettings().advancesPaid, S.year, "bl");

    return {
      profitIls,
      exemptIls,
      personalSpendIls,
      taxesPaidIls: paidAdvIls,
    };
  });

  const bridge = $derived(
    computeForm1219Bridge({
      todayIso,
      config: {
        baselineDate: /^\d{4}-\d{2}-\d{2}$/.test(baselineDate) ? baselineDate : "2025-03-21",
        baselineNetWorthIls: Number(baselineNetWorthIls) || 0,
        monthlyLivingExpensesIls: Math.max(0, Number(monthlyLivingExpensesIls) || 0),
        taxesPaidOverrideIls: taxesPaidOverrideStr.trim() === "" ? null : Math.max(0, Number(taxesPaidOverrideStr) || 0),
        exemptInflowsAdjustmentIls: Number(exemptInflowsAdjIls) || 0,
        unrealizedGainsAdjustmentIls: Number(unrealizedGainsAdjIls) || 0,
      },
      cumulativeTaxableProfitIls: spanMetrics.profitIls,
      booksTaxesPaidIls: spanMetrics.taxesPaidIls,
      booksExemptInflowsIls: spanMetrics.exemptIls,
      booksPersonalSpendIls: spanMetrics.personalSpendIls,
      currentRecordedNetWorthIls,
      accounts: accountItems,
    }),
  );

  const stepLabel = (key: (typeof bridge.steps)[number]["key"]) => {
    if (key === "baseline") return t("nw1219.step.baseline", { date: mdy(bridge.baselineDate) });
    if (key === "living")
      return t("nw1219.step.living", {
        m: bridge.monthsCovered,
        monthly: moneyText(Number(monthlyLivingExpensesIls) || 0, "ILS", false),
      });
    return t(`nw1219.step.${key}`);
  };
</script>

<div class="space-y-6 pb-12">
  <!-- Audit Readiness Status Banner -->
  <div
    role="status"
    class="rounded-xl border px-4 py-3.5 sm:px-5 {bridge.status === 'reconciled'
      ? 'border-good/30 bg-good/8'
      : bridge.status === 'unexplained_gain'
        ? 'border-bad/30 bg-bad/8'
        : 'border-warn/30 bg-warn/8'}">
    <div class="flex flex-wrap items-start gap-3">
      <Icon
        name={bridge.status === "reconciled" ? "check" : "alert"}
        size={18}
        class="mt-0.5 shrink-0 {bridge.status === 'reconciled' ? 'text-good' : bridge.status === 'unexplained_gain' ? 'text-bad' : 'text-warn'}" />
      <div class="min-w-0 flex-1 basis-60">
        <div class="text-[15px] font-medium text-ink">{t(`nw1219.status.${bridge.status}`)}</div>
        <p class="mt-0.5 text-[13px] text-ink-2">
          {t(`nw1219.status.${bridge.status}Sub`, {
            pct: bridge.variancePct,
            m: bridge.monthsCovered,
            diff: moneyText(Math.abs(bridge.unexplainedVarianceIls), "ILS", false),
          })}
        </p>
      </div>
      <div class="text-end">
        <div class="text-[11px] text-sub">{t("nw1219.step.variance")}</div>
        <div class="display text-[20px]">
          <Money
            value={bridge.unexplainedVarianceIls}
            currency="ILS"
            cents={false}
            plus
            class={bridge.status === "reconciled" ? "text-good" : bridge.status === "unexplained_gain" ? "text-bad" : "text-warn"} />
        </div>
      </div>
    </div>
  </div>

  <!-- Baseline Form 1219 Inputs -->
  <Card title={t("nw1219.title")} description={t("nw1219.sub")}>
    {#snippet actions()}
      <Button variant="primary" size="sm" icon="check" onclick={() => void saveBaseline()}>{t("nw1219.save")}</Button>
    {/snippet}

    <div class="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-3">
      <Input label={t("nw1219.f.date")} type="date" dir="ltr" bind:value={baselineDate} />
      <Input label={t("nw1219.f.baseNw")} type="number" step="1000" numeric bind:value={baselineNetWorthIls} />
      <Input
        label={t("nw1219.f.living")}
        type="number"
        step="250"
        min="0"
        numeric
        hint={t("nw1219.f.livingHint", { v: moneyText(spanMetrics.personalSpendIls, "ILS", false) })}
        bind:value={monthlyLivingExpensesIls} />
      <Input
        label={t("nw1219.f.taxOver")}
        type="number"
        step="500"
        min="0"
        numeric
        placeholder={String(Math.round(spanMetrics.taxesPaidIls))}
        hint={t("nw1219.f.taxOverHint", { v: moneyText(spanMetrics.taxesPaidIls, "ILS", false) })}
        bind:value={taxesPaidOverrideStr} />
      <Input
        label={t("nw1219.f.exempt")}
        type="number"
        step="500"
        numeric
        hint={t("nw1219.f.exemptHint", { v: moneyText(spanMetrics.exemptIls, "ILS", false) })}
        bind:value={exemptInflowsAdjIls} />
      <Input
        label={t("nw1219.f.unrealized")}
        type="number"
        step="500"
        numeric
        hint={t("nw1219.f.unrealizedHint")}
        bind:value={unrealizedGainsAdjIls} />
    </div>
  </Card>

  <!-- Two-column Bridge Waterfall + Recorded Account Components -->
  <div class="grid gap-4 lg:grid-cols-5">
    <Card title={t("reports.tab.nw1219")} flush class="lg:col-span-3">
      <dl class="divide-y divide-line border-t border-line text-[14px]">
        {#each bridge.steps as st (st.key)}
          <div
            class="flex flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-5 {st.kind === 'total' || st.kind === 'variance'
              ? 'bg-side font-medium text-ink'
              : 'text-ink-2'}">
            <dt class="min-w-0 flex-1 [overflow-wrap:anywhere]">{stepLabel(st.key)}</dt>
            <dd class="shrink-0">
              <Money
                value={st.amountIls}
                currency="ILS"
                cents={false}
                plus={st.kind === "plus" || st.kind === "minus" || st.kind === "variance"}
                class={st.kind === "variance"
                  ? bridge.status === "reconciled"
                    ? "text-good"
                    : bridge.status === "unexplained_gain"
                      ? "text-bad"
                      : "text-warn"
                  : st.kind === "plus"
                    ? "text-good"
                    : "text-ink"} />
            </dd>
          </div>
        {/each}
      </dl>
    </Card>

    <Card title={t("nw1219.accounts.title")} flush class="lg:col-span-2">
      {#if accountItems.length}
        <ul class="divide-y divide-line border-t border-line text-[13px]">
          {#each accountItems as ac, idx (`${ac.label}-${idx}`)}
            <li class="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 sm:px-5">
              <div class="min-w-0 flex-1">
                <div class="truncate text-ink" dir="auto">{ac.label}</div>
                <Badge size="sm" tone={ac.kind === "liability" ? "bad" : "neutral"}>{t(`nw1219.kind.${ac.kind}`)}</Badge>
              </div>
              <Money value={ac.amountIls} currency="ILS" cents={false} class="shrink-0 font-medium {ac.amountIls >= 0 ? 'text-ink' : 'text-bad'}" />
            </li>
          {/each}
        </ul>
      {:else}
        <p class="border-t border-line px-4 py-6 text-[13px] text-sub sm:px-5">{t("nw1219.accounts.empty")}</p>
      {/if}
    </Card>
  </div>
</div>
