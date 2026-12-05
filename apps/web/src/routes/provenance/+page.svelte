<script lang="ts">
  // End-to-End Cross-Rail Payout Provenance Explorer (/provenance):
  // Traces Order/Royalty -> Payout Batch -> US Bank (Mercury ••3295, 15-digit NACHA) -> FX Bridge (Wise/IBKR) -> Israeli Bank (MASAV),
  // surfaces Tier 1/2/3 Match Confidence badges, Per-Hop Fee & FX Spread Waterfall, and 1-Click Reference Token generator.
  import { untrack } from "svelte";
  import type { SplitsDoc } from "@openbooks/schema";
  import { api, type CombinedFlow } from "#lib/api.ts";
  import { rateToday } from "#lib/fx.svelte.ts";
  import { t, ltr } from "#lib/i18n.svelte.ts";
  import {
    buildCanonicalBlueprints,
    buildProvenanceSummary,
    generateReferenceToken,
    type ConfidenceTier,
    type ProvenanceChain,
    type RailBenchmark,
  } from "#lib/provenance/lineage.ts";
  import { S, doc, ent, mdy, setEntity, toast } from "#lib/stores/books.svelte.ts";
  import { Badge, Button, Card, Icon, Money, PageHeader, Segmented, Select, Stat, Table } from "#lib/ui/index.ts";
  import type { Column, Tone } from "#lib/ui/index.ts";

  const y = $derived(S.year);
  const usdIls = $derived(rateToday("USD") ?? 3.65);
  const splits = $derived(doc<SplitsDoc>("splits", {}));
  const multiEntity = $derived((S.data?.entities.length ?? 0) > 1);

  let flow = $state<CombinedFlow | null>(null);
  $effect(() => {
    if (!S.data || !multiEntity) {
      flow = null;
      return;
    }
    void S.v;
    void S.rev;
    const yr = y;
    let stale = false;
    untrack(() => {
      flow = null;
    });
    api
      .flow("ILS", `${yr}-01-01`, `${yr}-12-31`)
      .then((d) => {
        if (!stale) flow = d;
      })
      .catch(() => {
        if (!stale) flow = null;
      });
    return () => {
      stale = true;
    };
  });

  const liveSummary = $derived(
    buildProvenanceSummary({
      txns: S.data?.txns ?? [],
      entityCurrency: ent().currency ?? "USD",
      entityId: S.e,
      splits,
      flow,
      usdIls,
      includeBlueprintsWhenEmpty: false,
    }),
  );

  const hasLiveChains = $derived(liveSummary.chains.length > 0);
  let viewMode = $state<"live" | "blueprints">("live");
  let provTab = $state<"chains" | "tools">("chains");
  const provTabItems = $derived([
    { key: "chains", label: t("prov.tab.chains") },
    { key: "tools", label: t("prov.tab.tools") },
  ]);
  const effectiveMode = $derived<"live" | "blueprints">(!hasLiveChains ? "blueprints" : viewMode);

  const activeChains = $derived<ProvenanceChain[]>(
    effectiveMode === "blueprints" ? buildCanonicalBlueprints(usdIls) : liveSummary.chains,
  );

  const summary = $derived.by(() => {
    const cs = activeChains;
    const gross = cs.reduce((s, c) => s + c.grossOriginIls, 0);
    const landed = cs.reduce((s, c) => s + c.finalLandedIls, 0);
    const leak = cs.reduce((s, c) => s + c.totalLeakageIls, 0);
    const ret = gross > 0 ? Math.round((landed / gross) * 1000) / 10 : 100;
    return {
      gross,
      landed,
      leak,
      ret,
      t3: cs.filter((c) => c.tier === 3).length,
      t2: cs.filter((c) => c.tier === 2).length,
      t1: cs.filter((c) => c.tier === 1).length,
    };
  });

  // 1-Click Reference Token Generator state
  let railCode = $state("PLR");
  let seqNum = $state(1);
  const todayIso = new Date().toLocaleDateString("sv");
  const nextToken = $derived(
    generateReferenceToken({
      date: todayIso,
      rail: railCode,
      seq: seqNum,
    }),
  );

  async function copyToken(tok: string) {
    try {
      await navigator.clipboard.writeText(tok);
      toast(t("prov.token.copied", { token: tok }));
    } catch {
      toast(tok);
    }
  }

  const TIER_TONE: Record<ConfidenceTier, Tone> = {
    3: "good",
    2: "accent",
    1: "warn",
  };

  const benchColumns: Column<RailBenchmark>[] = $derived([
    { key: "rail", label: t("prov.col.rail"), wrap: true, class: "min-w-64" },
    { key: "procFee", label: t("prov.col.procFee"), numeric: true },
    { key: "fxSpread", label: t("prov.col.fxSpread"), numeric: true },
    { key: "wireFixed", label: t("prov.col.wireFixed"), numeric: true },
    { key: "netIls", label: t("prov.col.netIls"), numeric: true },
    { key: "retention", label: t("prov.col.retention"), numeric: true },
  ]);

  const RAIL_OPTIONS = [
    { value: "PLR", label: "PLR · Polar.sh MoR" },
    { value: "STR", label: "STR · Stripe USD" },
    { value: "ROY", label: "ROY · ASCAP / Too Lost" },
    { value: "DGM", label: "DGM · Dolmen Gate Draw" },
    { value: "IBK", label: "IBK · IBKR Spot FX" },
  ];
</script>

<svelte:head><title>{t("nav.provenance")} · OpenBooks</title></svelte:head>

<PageHeader title={t("prov.title")} sub={t("prov.sub")}>
  {#snippet actions()}
    <Segmented
      size="sm"
      label={t("prov.title")}
      value={effectiveMode}
      onchange={(v) => (viewMode = v as "live" | "blueprints")}
      items={[
        { key: "live", label: t("prov.mode.live") },
        { key: "blueprints", label: t("prov.mode.blueprints") },
      ]} />
    <Button size="sm" icon="list" href="/transactions">{t("nav.transactions")}</Button>
  {/snippet}
</PageHeader>

<div class="mx-auto max-w-6xl space-y-5 px-4 pt-5 pb-14 sm:px-8">
  <!-- KPI Bar -->
  <section class="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
    <div class="panel p-5">
      <div class="text-[13px] font-medium text-sub">{t("prov.kpi.retention")}</div>
      <div class="display num mt-1 text-[28px] leading-8 {summary.ret >= 93 ? 'text-good' : 'text-warn'}">
        {ltr(`${summary.ret.toFixed(1)}%`)}
      </div>
      <div class="mt-1.5 text-[12px] text-sub num">
        {t("prov.kpi.tiers", { t3: summary.t3, t2: summary.t2, t1: summary.t1 })}
      </div>
    </div>
    <div class="panel p-5">
      <Stat label={t("prov.kpi.gross")} value={summary.gross} currency="ILS" size="md" />
    </div>
    <div class="panel p-5">
      <Stat label={t("prov.kpi.landed")} value={summary.landed} currency="ILS" size="md" />
    </div>
    <div class="panel p-5">
      <Stat label={t("prov.kpi.leakage")} value={summary.leak} currency="ILS" size="md" class="[&_[data-ui=money]]:text-bad" />
    </div>
  </section>

  <Segmented value={provTab} onchange={(k) => (provTab = k as typeof provTab)} size="sm" label={t("prov.title")} items={provTabItems} />

  {#if provTab === "tools"}
  <!-- 1-Click Reference Token Helper + Tier Legend -->
  <div class="grid gap-4 lg:grid-cols-5">
    <Card class="lg:col-span-3" title={t("prov.token.title")} description={t("prov.token.sub")}>
      <div class="flex flex-wrap items-end gap-3">
        <div class="min-w-44 flex-1">
          <Select label="Rail" value={railCode} options={RAIL_OPTIONS} onchange={(v) => (railCode = v)} />
        </div>
        <div class="w-24">
          <label class="block text-[12px] text-sub" for="prov-seq">#</label>
          <input
            id="prov-seq"
            type="number"
            min="1"
            max="99"
            bind:value={seqNum}
            dir="ltr"
            class="num mt-1 h-9 w-full rounded-lg border border-line-strong bg-panel px-2.5 text-[14px] text-ink outline-none focus:ring-2 focus:ring-accent/50" />
        </div>
        <Button variant="primary" icon="copy" onclick={() => copyToken(nextToken)}>
          {t("prov.token.copy", { token: nextToken })}
        </Button>
      </div>
      <p class="mt-2.5 text-[12px] text-faint">{t("prov.token.wiseHint")}</p>
    </Card>

    <Card class="lg:col-span-2" title={t("cockpit.radar.title")}>
      <ul class="space-y-2 text-[12px]">
        <li class="flex items-start gap-2">
          <Badge size="sm" tone="good">Tier 3</Badge>
          <span class="text-ink-2">{t("prov.tier.3")}</span>
        </li>
        <li class="flex items-start gap-2">
          <Badge size="sm" tone="accent">Tier 2</Badge>
          <span class="text-ink-2">{t("prov.tier.2")}</span>
        </li>
        <li class="flex items-start gap-2">
          <Badge size="sm" tone="warn">Tier 1</Badge>
          <span class="text-ink-2">{t("prov.tier.1")}</span>
        </li>
      </ul>
    </Card>
  </div>

  <!-- Per-Hop Fee & FX Spread Waterfall Table -->
  <Card flush title={t("prov.waterfall.title")} description={t("prov.waterfall.sub")}>
    <div class="tbl-panel overflow-x-auto">
      <Table caption={t("prov.waterfall.title")} columns={benchColumns} rows={liveSummary.benchmarks} key={(r) => r.rail}>
        {#snippet cell(b, c)}
          {#if c.key === "rail"}
            <div class="py-1.5">
              <div class="flex flex-wrap items-center gap-2">
                <span class="font-medium text-ink">{t(b.labelKey)}</span>
                <Badge size="sm" tone={b.verdict === "optimal" ? "good" : b.verdict === "leak_alert" ? "bad" : "neutral"}>
                  {t(`prov.verdict.${b.verdict}`)}
                </Badge>
              </div>
              <div class="mt-0.5 text-[12px] text-sub" dir="ltr">{b.routeSummary}</div>
            </div>
          {:else if c.key === "procFee"}
            <span class="num text-ink-2">{ltr(`−${b.processorFeePct.toFixed(1)}%`)}</span>
          {:else if c.key === "fxSpread"}
            <span class="num {b.fxSpreadPct >= 2 ? 'font-medium text-bad' : 'text-ink-2'}">{ltr(`−${b.fxSpreadPct.toFixed(2)}%`)}</span>
          {:else if c.key === "wireFixed"}
            <Money value={-b.wireFixedIls} currency="ILS" cents={false} />
          {:else if c.key === "netIls"}
            <Money value={b.netLandedIls} currency="ILS" cents={false} class="font-medium text-ink" />
          {:else if c.key === "retention"}
            <div class="inline-flex flex-col items-end gap-1">
              <span class="num font-medium {b.retentionPct >= 93 ? 'text-good' : b.verdict === 'leak_alert' ? 'text-bad' : 'text-ink'}">
                {ltr(`${b.retentionPct.toFixed(1)}%`)}
              </span>
              <div class="h-1.5 w-20 overflow-hidden rounded-full bg-fill">
                <div
                  class="h-full rounded-full {b.verdict === 'leak_alert' ? 'bg-bad' : b.retentionPct >= 93 ? 'bg-good' : 'bg-accent'}"
                  style:width="{Math.max(10, b.retentionPct)}%"></div>
              </div>
            </div>
          {/if}
        {/snippet}
      </Table>
    </div>
  </Card>

  {:else}
  <!-- End-to-End 5-Hop Lineage Chains -->
  <section class="space-y-4">
    <div class="flex flex-wrap items-center justify-between gap-2">
      <h2 class="text-[16px] font-medium text-ink">{t("prov.chains.title")}</h2>
      {#if !hasLiveChains || effectiveMode === "blueprints"}
        <span class="text-[12px] text-sub">{t("prov.chains.blueprintNote")}</span>
      {/if}
    </div>

    {#each activeChains as chain (chain.id)}
      <article class="panel overflow-hidden p-4 sm:p-5">
        <div class="flex flex-wrap items-start justify-between gap-3 border-b border-line pb-3.5">
          <div class="min-w-0 flex-1 basis-64">
            <div class="flex flex-wrap items-center gap-2">
              <Badge tone={TIER_TONE[chain.tier]}>{t(`prov.tierShort.${chain.tier}`)}</Badge>
              <code class="rounded bg-fill px-2 py-0.5 text-[11px] text-ink-2" dir="ltr">{chain.tierEvidence}</code>
              <span class="text-[12px] text-sub num">{mdy(chain.date)}</span>
            </div>
            <h3 class="mt-1.5 text-[15px] font-medium text-ink" dir="auto">{chain.railLabel}</h3>
            <p class="mt-0.5 text-[13px] text-sub" dir="auto">{chain.originSummary}</p>
          </div>

          <div class="flex flex-col items-end gap-1.5">
            <div class="flex items-baseline gap-2">
              <Money value={chain.grossOriginIls} currency="ILS" cents={false} class="text-[13px] text-sub line-through" />
              <span class="text-sub">→</span>
              <Money value={chain.finalLandedIls} currency="ILS" cents={false} class="display text-[20px] text-ink" />
            </div>
            <span class="text-[12px] font-medium num {chain.retentionPct >= 93 ? 'text-good' : chain.dragPct >= 8 ? 'text-bad' : 'text-warn'}">
              {t("prov.chains.retained", { pct: chain.retentionPct.toFixed(1), drag: chain.dragPct.toFixed(1) })}
            </span>
            <Button size="sm" variant="ghost" icon="copy" onclick={() => copyToken(chain.suggestedToken)}>
              {chain.tier === 1 ? t("prov.chains.upgradeTier", { token: chain.suggestedToken }) : t("prov.token.copy", { token: chain.suggestedToken })}
            </Button>
          </div>
        </div>

        <!-- 5-Stage Horizontal Lineage Pipeline -->
        <ol class="mt-4 grid gap-2.5 sm:grid-cols-2 lg:grid-cols-5">
          {#each chain.hops as hop, idx (`${chain.id}-${hop.stage}-${idx}`)}
            <li class="relative flex flex-col justify-between rounded-xl border border-line bg-side/60 p-3 text-[12px]">
              <div>
                <div class="flex items-center justify-between gap-1 text-[11px] font-medium text-sub">
                  <span>{t(`prov.stage.${hop.stage}`)}</span>
                  <span class="num">{hop.date.slice(5)}</span>
                </div>
                <div class="mt-1 font-medium text-ink" dir="auto">{hop.provider}</div>
                <div class="mt-0.5 text-ink-2 [overflow-wrap:anywhere]" dir="auto">{hop.title}</div>
                <div class="mt-1 text-[11px] text-faint" dir="auto">{hop.subtitle}</div>
              </div>

              <div class="mt-3 space-y-1 border-t border-line pt-2">
                <div class="flex items-center justify-between gap-1">
                  <span class="text-sub">Out</span>
                  <Money value={hop.netOut} currency={hop.outCurrency} cents={true} class="font-medium text-ink" />
                </div>
                {#if hop.feeNative > 0}
                  <div class="flex items-center justify-between gap-1 text-[11px] text-bad">
                    <span>Fee</span>
                    <Money value={-hop.feeNative} currency={hop.inCurrency} cents={true} />
                  </div>
                {/if}
                {#if hop.fxSpreadCostIn > 0}
                  <div class="flex items-center justify-between gap-1 text-[11px] text-warn">
                    <span>FX spread</span>
                    <Money value={-hop.fxSpreadCostIn} currency={hop.inCurrency} cents={true} />
                  </div>
                {/if}
                {#if hop.referenceToken}
                  <div class="truncate rounded bg-fill px-1.5 py-0.5 text-[12px] text-ink-2 num" dir="ltr" title={hop.referenceToken}>
                    {hop.referenceToken}
                  </div>
                {/if}
                {#if hop.txnId}
                  <button
                    type="button"
                    onclick={async () => {
                      if (hop.entityId && hop.entityId !== S.e) await setEntity(hop.entityId);
                      S.drawer = hop.txnId ?? null;
                    }}
                    class="mt-1 inline-flex items-center gap-1 text-[11px] font-medium text-accent-ink hover:underline">
                    <span>{t("common.open")}</span>
                    <Icon name="arrow-up-right" size={11} />
                  </button>
                {/if}
              </div>
            </li>
          {/each}
        </ol>
      </article>
    {/each}
  </section>
  {/if}
</div>
