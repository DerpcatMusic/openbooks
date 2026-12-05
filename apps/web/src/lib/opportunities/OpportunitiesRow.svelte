<script lang="ts">
  import { onMount } from "svelte";
  import {
    buildBaselineOpportunities,
    daysUntilDeadline,
    type OpportunitiesStore,
    type OpportunityFront,
    type OpportunityItem,
    type OpportunityStatus,
  } from "@openbooks/core";
  import { api } from "#lib/api.ts";
  import { t } from "#lib/i18n.svelte.ts";
  import { Button, Icon } from "#lib/ui/index.ts";

  interface Props {
    compact?: boolean;
  }
  let { compact = false }: Props = $props();

  const FRONTS: readonly OpportunityFront[] = [
    "ai_credits",
    "mercury_perks",
    "oss_freebies",
    "global_perks",
    "compliance",
    "audio",
    "anatome",
    "queue",
  ];

  let store = $state<(OpportunitiesStore & { syncing?: boolean }) | null>(null);
  let activeFront = $state<OpportunityFront | "all" | "live">("all");
  let syncing = $state(false);
  let hunting = $state(false);
  let aiPrompt = $state("");
  let statusBanner = $state<string | null>(null);
  let errorMsg = $state<string | null>(null);

  async function load() {
    try {
      store = await api.opportunities();
      errorMsg = null;
    } catch {
      store = {
        version: 1,
        lastSyncedAt: null,
        nextSyncAt: null,
        syncIntervalMs: 86_400_000,
        items: buildBaselineOpportunities(),
        feeds: [],
        feedHealth: [],
        syncing: false,
      };
    }
  }

  async function handleSync() {
    if (syncing) return;
    syncing = true;
    errorMsg = null;
    statusBanner = null;
    try {
      const res = await api.syncOpportunities();
      store = res;
      const okFeeds = res.feedHealth.filter((f) => f.ok).length;
      statusBanner = `${okFeeds}/${res.feedHealth.length} feeds (+${res.addedCount})`;
    } catch (e) {
      errorMsg = e instanceof Error ? e.message : "Sync failed";
    } finally {
      syncing = false;
    }
  }

  async function handleAiHunt(e: SubmitEvent) {
    e.preventDefault();
    const q = aiPrompt.trim();
    if (!q || hunting) return;
    hunting = true;
    errorMsg = null;
    statusBanner = null;
    try {
      const res = await api.aiDiscoverOpportunities(q);
      store = { ...res, syncing: false };
      statusBanner = `+${res.addedCount} · ${res.query}`;
      aiPrompt = "";
    } catch (err) {
      errorMsg = err instanceof Error ? err.message : "Search failed";
    } finally {
      hunting = false;
    }
  }

  async function updateStatus(item: OpportunityItem, status: OpportunityStatus) {
    if (!store) return;
    store = {
      ...store,
      items: store.items.map((x) => (x.id === item.id ? { ...x, status } : x)),
    };
    try {
      const updated = await api.setOpportunityStatus(item.id, status);
      store = { ...updated, syncing };
    } catch {
      // Keep optimistic state when offline
    }
  }

  onMount(() => {
    void load();
  });

  const activeItems = $derived((store?.items ?? []).filter((x) => x.status !== "dismissed"));
  const totalTrackedUsd = $derived(
    activeItems.reduce((sum, x) => sum + (Number.isFinite(x.numericValueUsd) ? x.numericValueUsd : 0), 0),
  );

  const visibleItems = $derived.by(() => {
    const filtered =
      activeFront === "all"
        ? activeItems
        : activeFront === "live"
          ? activeItems.filter((x) => x.isLiveFeed)
          : activeItems.filter((x) => x.front === activeFront);
    return compact ? filtered.slice(0, 8) : filtered;
  });

  const frontLabel = (f: OpportunityFront) => t(`opp.front.${f}`);
</script>

<section class="panel overflow-hidden" aria-label={t("opp.title")}>
  <div class="flex flex-wrap items-center justify-between gap-3 p-5 sm:p-6">
    <div class="min-w-0">
      <h2 class="text-[15px] font-medium text-ink">{t("opp.title")}</h2>
      <p class="mt-0.5 text-[13px] text-sub num">
        {t("opp.summary", { n: activeItems.length, total: `$${totalTrackedUsd.toLocaleString("en-US")}` })}
      </p>
    </div>

    <div class="flex flex-wrap items-center gap-2">
      <select
        bind:value={activeFront}
        aria-label={t("opp.filterAll")}
        class="h-8 rounded-lg border border-line-strong bg-panel px-2.5 text-[13px] text-ink outline-none focus-visible:ring-2 focus-visible:ring-accent/50"
      >
        <option value="all">{t("opp.filterAll")}</option>
        <option value="live">{t("opp.filterLive")}</option>
        {#each FRONTS as f (f)}
          <option value={f}>{frontLabel(f)}</option>
        {/each}
      </select>

      <Button size="sm" variant="secondary" disabled={syncing} onclick={handleSync}>
        {syncing ? t("opp.syncing") : t("opp.sync")}
      </Button>
    </div>
  </div>

  <!-- Secondary AI search behind native disclosure -->
  <details class="border-t border-line px-5 py-3 sm:px-6">
    <summary class="cursor-pointer list-none text-[13px] font-medium text-sub transition-colors hover:text-ink [&::-webkit-details-marker]:hidden">
      {t("opp.aiToggle")}
    </summary>
    <form class="mt-3 flex flex-wrap gap-2" onsubmit={handleAiHunt}>
      <input
        type="text"
        bind:value={aiPrompt}
        placeholder={t("opp.aiPlaceholder")}
        class="h-9 min-w-0 flex-1 rounded-lg border border-line-strong bg-bg px-3 text-[13px] text-ink placeholder:text-faint outline-none focus-visible:ring-2 focus-visible:ring-accent/50"
      />
      <Button size="sm" variant="primary" type="submit" disabled={hunting || !aiPrompt.trim()}>
        {hunting ? t("opp.aiRunning") : t("opp.aiRun")}
      </Button>
    </form>
  </details>

  {#if statusBanner || errorMsg}
    <div class="border-t border-line px-5 py-2.5 text-[13px] sm:px-6 {errorMsg ? 'text-bad' : 'text-sub'}">
      {errorMsg ?? statusBanner}
    </div>
  {/if}

  <div class="border-t border-line px-5 sm:px-6">
    {#if visibleItems.length}
      <ul class="divide-y divide-line">
        {#each visibleItems as item (item.id)}
          {@const dLeft = daysUntilDeadline(item.deadline)}
          <li class="flex flex-wrap items-start justify-between gap-3 py-3.5">
            <div class="min-w-0 flex-1 basis-64">
              <div class="flex flex-wrap items-baseline gap-x-2 text-[14px]">
                <a
                  href={item.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  class="font-medium text-ink hover:underline"
                  dir="auto"
                >
                  {item.title}
                </a>
                <span class="text-[13px] text-sub">{frontLabel(item.front)}</span>
                {#if dLeft !== null && dLeft <= 60}
                  <span class="text-[13px] num {dLeft <= 14 ? 'text-bad' : 'text-warn'}">
                    {dLeft < 0 ? t("opp.overdue") : t("opp.daysLeft", { d: dLeft })}
                  </span>
                {/if}
              </div>
              {#if item.summary}
                <p class="mt-0.5 line-clamp-2 text-[13px] text-sub" dir="auto">{item.summary}</p>
              {/if}
            </div>

            <div class="flex shrink-0 items-center gap-3 text-[13px]">
              <span class="font-medium text-ink num" dir="ltr">{item.valueLabel}</span>
              <button
                type="button"
                onclick={() => updateStatus(item, item.status === "saved" ? "new" : "saved")}
                class="text-sub transition-colors hover:text-ink"
              >
                {item.status === "saved" ? t("opp.saved") : t("opp.save")}
              </button>
              <button
                type="button"
                onclick={() => updateStatus(item, item.status === "claimed" ? "new" : "claimed")}
                class="transition-colors {item.status === 'claimed' ? 'font-medium text-good' : 'text-sub hover:text-ink'}"
              >
                {item.status === "claimed" ? t("opp.claimed") : t("opp.claim")}
              </button>
              <button
                type="button"
                aria-label={t("opp.dismiss")}
                onclick={() => updateStatus(item, "dismissed")}
                class="text-faint transition-colors hover:text-ink"
              >
                <Icon name="x" size={14} />
              </button>
            </div>
          </li>
        {/each}
      </ul>
    {:else}
      <p class="py-8 text-center text-[13px] text-sub">{t("opp.empty")}</p>
    {/if}
  </div>
</section>
