<script lang="ts">
  // "Where the money went": cash-flow sankey for this business or ALL businesses combined, with interactive bank/business
  // middle hubs that expand into child bank/card subtrees on click. Outer nodes open their transactions.
  import { isCard } from "@openbooks/core";
  import type { Txn } from "@openbooks/schema";
  import { api, type CombinedFlow } from "#lib/api.ts";
  import { S, catLabel, ent } from "#lib/stores/books.svelte.ts";
  import { dir, t } from "#lib/i18n.svelte.ts";
  import { Badge, Button, Money, Sankey, Segmented } from "#lib/ui/index.ts";
  import type { FlowNode } from "#lib/ui/sankey.ts";
  import { go } from "#lib/reports/go.ts";
  import { counts, flowData, flowKey, foldCardAccounts, hubFlowData, type FlowBuckets, type FlowMode, type HubFlowTxn } from "./flow.ts";

  let {
    ts,
    currency,
    sub = "",
    from = "",
    to = "",
    height = 320,
    prefetchedMerged = undefined,
    taxReserve = 0,
    lockedScope = undefined,
    hideTitle = false,
    buckets = undefined,
    onpick = undefined,
  }: {
    ts: readonly Txn[];
    currency: string;
    sub?: string;
    from?: string;
    to?: string;
    height?: number;
    prefetchedMerged?: CombinedFlow | null;
    taxReserve?: number;
    lockedScope?: "this" | "all";
    hideTitle?: boolean;
    buckets?: FlowBuckets;
    /** a click on a source or target, instead of opening Transactions */
    onpick?: (key: string) => void;
  } = $props();

  const multiEntity = $derived((S.data?.entities.length ?? 0) > 1);
  let mode = $state<FlowMode>("account");
  let scopePref = $state<"this" | "all" | null>(null);
  const scope = $derived<"this" | "all">(lockedScope ?? scopePref ?? (multiEntity ? "all" : "this"));
  let viaBanks = $state(true);
  let expanded = $state<string[]>([]);
  const expandedSet = $derived(new Set(expanded));

  // Derive date range from props or fallback to transactions' bounds
  const span = $derived.by(() => {
    if (from && to) return { from, to };
    const ds = ts.map((x) => x.date).filter(Boolean).sort();
    const y = S.year || new Date().getFullYear();
    return { from: ds[0] ?? `${y}-01-01`, to: ds.at(-1) ?? `${y}-12-31` };
  });

  // Fetch combined multi-entity flow at daily BoI FX rates when scope === "all" and parent did not supply prefetchedMerged
  let combined = $state<CombinedFlow | null>(null);
  let combinedFailed = $state(false);
  $effect(() => {
    if (scope !== "all" || !multiEntity || prefetchedMerged !== undefined) return;
    void S.v;
    void S.rev;
    const { from: f, to: u } = span;
    const cur = currency;
    let stale = false;
    combinedFailed = false;
    api
      .flow(cur, f, u)
      .then((d) => {
        if (!stale) combined = d;
      })
      .catch(() => {
        if (!stale) combinedFailed = true;
      });
    return () => {
      stale = true;
    };
  });

  const activeCombined = $derived(prefetchedMerged !== undefined ? prefetchedMerged : combined);
  const failed = $derived(prefetchedMerged !== undefined ? false : combinedFailed);

  const localHubRows = $derived<HubFlowTxn[]>(
    ts
      .filter((x) => x.source !== "journal" && counts(x))
      .map((x) => ({
        entity: ent().id ?? "",
        entityName: ent().short || ent().name || ent().id || "",
        flag: ent().flag ?? "",
        account: x.account,
        category: x.category,
        desc: x.desc,
        who: x.who,
        amount: x.amount,
      })),
  );

  // the combined answer counts only when it is for this currency and span (a retained USD answer is never shown as ILS)
  const merged = $derived(scope === "all" && multiEntity);
  const fresh = $derived(!!activeCombined && !failed && activeCombined.currency === currency && activeCombined.from === span.from && activeCombined.to === span.to);
  // this business's own rows stand in only while they are already in the displayed currency
  const native = $derived(!merged || (ent().currency ?? "ILS") === currency);
  const activeRows = $derived<HubFlowTxn[]>(merged && fresh ? activeCombined!.txns : native ? localHubRows : []);

  // Fallback primary non-card bank per entity so periods with only credit-card flow rows never render the card as a bank hub.
  const entityBankFallback = $derived.by(() => {
    const map = new Map<string, string>();
    for (const e of activeCombined?.entities ?? []) {
      const bank = e.accounts.find((a) => !isCard(a));
      if (bank) map.set(e.id, bank);
    }
    const curId = ent().id;
    if (curId && !map.has(curId)) {
      const use = new Map<string, number>();
      for (const r of [...(S.data?.txns ?? []), ...ts]) {
        if (r.source === "journal" || isCard(r.account)) continue;
        use.set(r.account, (use.get(r.account) ?? 0) + 1);
      }
      const best = [...use].sort((a, b) => b[1] - a[1])[0]?.[0];
      if (best) map.set(curId, best);
    }
    return map;
  });

  // Fold card accounts into each entity's primary bank before counting distinct hubs.
  const distinctAccounts = $derived(new Set(foldCardAccounts(activeRows, entityBankFallback).map((r) => `${r.entity}:${r.account}`)).size);
  const useHubs = $derived((viaBanks || !!buckets) && (scope === "all" || distinctAccounts > 1));

  const flat = $derived(flowData(native || fresh ? ts : [], mode, catLabel, t("charts.flow.other")));
  const multi = $derived(
    useHubs
      ? hubFlowData(activeRows, {
          scope: merged && fresh ? "all" : "this",
          mode,
          label: catLabel,
          other: t("charts.flow.other"),
          expandedEntities: expandedSet,
          entityBankFallback,
          buckets,
        })
      : null,
  );

  const tin = $derived(multi ? multi.totalIn : flat.sources.reduce((a, s) => a + s.value, 0));
  const tout = $derived(multi ? multi.totalOut : flat.targets.reduce((a, s) => a + s.value, 0));
  const he = $derived(dir() === "rtl");
  const colHeaders = $derived<[string, string, string]>([
    he ? "מקורות" : "Sources",
    useHubs ? (scope === "all" && multiEntity ? (he ? "ישויות" : "Entities") : he ? "בנקים" : "Banks") : he ? "תזרים" : "Flow",
    he ? "הקצאה" : "Allocation",
  ]);
  const taxReserveMeta = $derived({ key: "~tax-reserve", label: he ? "רזרבת מס" : "Tax Reserve", color: "var(--color-warn)" });
  const spendableMeta = $derived({ key: "~spendable", label: he ? "זמין להוצאה" : "Spendable", color: "var(--color-good)" });

  function handleHubClick(n: FlowNode) {
    if (n.key.startsWith("ent:") && n.expandable) {
      const id = n.key.slice(4);
      expanded = expandedSet.has(id) ? expanded.filter((x) => x !== id) : [...expanded, id];
    } else if (n.isChild && n.parentKey?.startsWith("ent:")) {
      const id = n.parentKey.slice(4);
      expanded = expanded.filter((x) => x !== id);
    }
  }

  const expandedNames = $derived(
    expanded
      .map((id) => activeCombined?.entities.find((e) => e.id === id)?.name ?? S.data?.entities.find((e) => e.id === id)?.name ?? id)
      .join(", "),
  );
</script>

{#if !buckets}
<div class="mb-4 flex flex-wrap items-start gap-3">
  <div class="min-w-0 flex-1 basis-60">
    {#if !hideTitle}<h2 class="text-m text-ink">{t("charts.flow.title")}</h2>{/if}
    <p class="text-m text-sub">
      {#if !hideTitle && sub}{sub} ·{/if}
      {t("charts.flow.in")} <Money value={tin} {currency} cents={false} class="text-ink" /> · {t("charts.flow.out")} <Money value={tout} {currency} cents={false} class="text-ink" /> · {t("charts.flow.netted")}
    </p>
  </div>
  <div class="flex flex-wrap items-center gap-2">
    {#if multiEntity && !lockedScope}
      <Segmented
        value={scope}
        onchange={(k) => {
          scopePref = k as "this" | "all";
          expanded = [];
        }}
        label={t("charts.flow.scope")}
        items={[
          { key: "this", label: t("charts.flow.scopeThis") },
          { key: "all", label: t("charts.flow.scopeAll") },
        ]} />
    {/if}
    {#if (scope === "all" && multiEntity) || distinctAccounts > 1}
      <Button
        variant="ghost"
        size="sm"
        aria-pressed={viaBanks}
        class={viaBanks ? "bg-fill text-ink" : "text-sub hover:text-ink"}
        onclick={() => (viaBanks = !viaBanks)}>{t("charts.flow.viaBanks")}</Button>
    {/if}
    <Segmented
      value={mode}
      onchange={(k) => (mode = k as FlowMode)}
      label={t("charts.flow.by")}
      items={[
        { key: "account", label: t("charts.flow.byAccount") },
        { key: "payer", label: t("charts.flow.byPayer") },
      ]} />
  </div>
</div>
{/if}

{#if useHubs && scope === "all" && multiEntity}
  <div class="mb-3 flex flex-wrap items-center justify-between gap-2 text-s text-sub">
    <span>{t("charts.flow.expandHint")}</span>
    {#if expanded.length}
      <div class="flex items-center gap-2">
        <Badge size="sm" tone="accent">{t("charts.flow.showingSubtree", { name: expandedNames })}</Badge>
        <Button variant="ghost" size="sm" onclick={() => (expanded = [])}>{t("charts.flow.collapseSubtree")}</Button>
      </div>
    {/if}
  </div>
{/if}

<Sankey
  sources={multi ? multi.sources : flat.sources}
  targets={multi ? multi.targets : flat.targets}
  hubs={multi ? multi.hubs : undefined}
  edges={multi ? multi.edges : undefined}
  {currency}
  height={useHubs ? Math.max(height, 360) : height}
  label={t("charts.flow.title")}
  columns={colHeaders}
  {taxReserve}
  {taxReserveMeta}
  {spendableMeta}
  mid={{ key: "mid", label: t("charts.flow.total"), color: "var(--color-sub)" }}
  surplus={{ key: "~surplus", label: t("charts.flow.surplus"), color: "var(--color-good)" }}
  deficit={{ key: "~deficit", label: t("charts.flow.deficit"), color: "var(--color-bad)" }}
  onhubclick={handleHubClick}
  onselect={(n) => {
    const k = flowKey(n.key);
    if (k && onpick) onpick(k);
    else if (k) void go("transactions", mode === "account" ? `cat:${k}` : k);
  }} />

{#if scope === "all" && multiEntity && activeCombined && !failed}
  <p class="mt-2 text-s text-sub">{t("charts.flow.fxNote", { cur: currency })}</p>
{/if}
