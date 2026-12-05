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
  import { BASE } from "#lib/nav.ts";

  interface Props {
    compact?: boolean;
  }
  let { compact = true }: Props = $props();

  let store = $state<(OpportunitiesStore & { syncing?: boolean }) | null>(null);
  let activeFront = $state<OpportunityFront | "all" | "live">("all");
  let syncing = $state(false);
  let hunting = $state(false);
  let aiPrompt = $state("");
  let statusBanner = $state<string | null>(null);
  let errorMsg = $state<string | null>(null);

  const FRONT_META: Record<OpportunityFront, { label: string; badge: string }> = {
    ai_credits: { label: "AI & Compute", badge: "bg-fuchsia-500/15 text-fuchsia-400 border-fuchsia-500/25" },
    mercury_perks: { label: "Mercury LLC", badge: "bg-sky-500/15 text-sky-400 border-sky-500/25" },
    oss_freebies: { label: "Open Source", badge: "bg-violet-500/15 text-violet-400 border-violet-500/25" },
    audio: { label: "Matari Audio", badge: "bg-indigo-500/15 text-indigo-400 border-indigo-500/25" },
    anatome: { label: "AnatoMe", badge: "bg-emerald-500/15 text-emerald-400 border-emerald-500/25" },
    queue: { label: "Queue", badge: "bg-amber-500/15 text-amber-400 border-amber-500/25" },
    global_perks: { label: "Grants & Funds", badge: "bg-cyan-500/15 text-cyan-400 border-cyan-500/25" },
    compliance: { label: "Tax / Deadlines", badge: "bg-rose-500/15 text-rose-400 border-rose-500/25" },
  };

  const QUICK_HUNTS = [
    "Claude Groq OpenAI free startup AI credits",
    "Mercury LLC startup perks AWS Notion PostHog",
    "open source maintainer free tools credits",
    "Rust DSP audio non-dilutive grants",
  ];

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
      statusBanner = `Synced ${okFeeds}/${res.feedHealth.length} live directories & feeds (+${res.addedCount} new).`;
    } catch (e) {
      errorMsg = e instanceof Error ? e.message : "Sync failed";
    } finally {
      syncing = false;
    }
  }

  async function handleAiHunt(customQuery?: string) {
    const q = (customQuery ?? aiPrompt).trim();
    if (!q || hunting) return;
    aiPrompt = q;
    hunting = true;
    errorMsg = null;
    statusBanner = null;
    try {
      const res = await api.aiDiscoverOpportunities(q);
      store = { ...res, syncing: false };
      statusBanner = `AI Hunter added +${res.addedCount} opportunities for "${res.query}"${res.usedAiModel ? ` via ${res.usedAiModel}` : " via live web radar"}.`;
      aiPrompt = "";
    } catch (e) {
      errorMsg = e instanceof Error ? e.message : "AI perk hunt failed";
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
      // Keep optimistic state in offline mode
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
    return compact ? filtered.slice(0, 14) : filtered;
  });

  const lastSyncLabel = $derived.by(() => {
    const iso = store?.lastSyncedAt;
    if (!iso) return "Daily auto-sync ready";
    const diffMin = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60_000));
    if (diffMin < 1) return "Synced just now";
    if (diffMin < 60) return `Synced ${diffMin}m ago`;
    const diffHr = Math.round(diffMin / 60);
    return `Synced ${diffHr}h ago`;
  });
</script>

<section class="rounded-2xl border border-current/12 bg-panel/60 p-3.5 sm:p-4">
  <div class="flex flex-wrap items-center justify-between gap-2">
    <div class="flex flex-wrap items-center gap-2">
      <span class="inline-flex items-center gap-1.5 text-sm font-semibold text-ink">
        <span class="inline-block size-2 rounded-full bg-emerald-500 animate-pulse"></span>
        Live Perks, Credits &amp; Deals
      </span>
      <span class="rounded-full bg-emerald-500/15 px-2 py-0.5 font-mono text-[10px] font-bold text-emerald-500">
        {activeItems.length} active · ${totalTrackedUsd.toLocaleString()}+ tracked
      </span>
      <span class="rounded-full border border-current/15 px-2 py-0.5 font-mono text-[10px] opacity-75">
        {lastSyncLabel} · Daily 24h
      </span>
    </div>

    <div class="flex flex-wrap items-center gap-1.5 text-[11px]">
      <button
        type="button"
        disabled={syncing}
        onclick={handleSync}
        class="rounded-md border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-0.5 font-mono text-[11px] font-semibold text-emerald-500 transition hover:bg-emerald-500/20 disabled:opacity-50"
      >
        {syncing ? "Harvesting..." : "↻ Sync All Directories"}
      </button>

      {#if compact}
        <a href="{BASE}/leverage" class="rounded-md border border-current/15 px-2 py-0.5 font-medium opacity-80 hover:opacity-100">
          Full Perks Hub →
        </a>
      {/if}
    </div>
  </div>

  <!-- AI Perk Hunter Bar -->
  <form
    onsubmit={(e) => {
      e.preventDefault();
      void handleAiHunt();
    }}
    class="mt-2.5 flex flex-wrap items-center gap-2"
  >
    <input
      bind:value={aiPrompt}
      placeholder="Ask AI to hunt & add perks (e.g. 'Claude 6m free, Groq $10k credits, Wyoming LLC perks, open-source freebies')..."
      class="min-w-[220px] flex-1 rounded-lg border border-current/15 bg-transparent px-3 py-1.5 text-xs outline-none focus:border-emerald-500/60"
    />
    <button
      type="submit"
      disabled={hunting || !aiPrompt.trim()}
      class="rounded-lg bg-emerald-500 px-3 py-1.5 font-mono text-[11px] font-bold text-black transition hover:opacity-90 disabled:opacity-45"
    >
      {hunting ? "Hunting..." : "✨ AI Hunt & Add"}
    </button>
  </form>

  <div class="mt-1.5 flex flex-wrap items-center gap-1.5 text-[10px]">
    <span class="opacity-55">Quick AI hunts:</span>
    {#each QUICK_HUNTS as q}
      <button
        type="button"
        disabled={hunting}
        onclick={() => void handleAiHunt(q)}
        class="rounded-full border border-current/15 px-2 py-0.5 opacity-75 transition hover:border-emerald-500/40 hover:opacity-100"
      >
        {q}
      </button>
    {/each}
  </div>

  <!-- Front / Category Filter Pills -->
  <div class="mt-2.5 flex flex-wrap items-center gap-1.5 text-[11px]">
    {#each [
      ["all", "All"],
      ["ai_credits", "AI & Compute"],
      ["mercury_perks", "Mercury LLC"],
      ["oss_freebies", "Open Source"],
      ["audio", "Matari Audio"],
      ["anatome", "AnatoMe"],
      ["queue", "Queue"],
      ["global_perks", "Grants"],
      ["compliance", "Tax/Deadlines"],
      ["live", "Live Feeds"],
    ] as const as [key, label]}
      <button
        type="button"
        onclick={() => (activeFront = key)}
        class="rounded-md border px-2 py-0.5 font-medium transition {activeFront === key
          ? 'border-emerald-500 bg-emerald-500/15 text-emerald-500'
          : 'border-current/15 opacity-70 hover:opacity-100'}"
      >
        {label}
      </button>
    {/each}
  </div>

  {#if statusBanner}
    <div class="mt-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-1.5 text-xs text-emerald-400">
      {statusBanner}
    </div>
  {/if}
  {#if errorMsg}
    <div class="mt-2 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-1.5 text-xs text-rose-400">
      Sync note: {errorMsg}
    </div>
  {/if}

  <!-- Horizontal Scrolling Constant Perks, Credits & Deals Row -->
  <div class="mt-3 flex gap-3 overflow-x-auto pb-2 snap-x">
    {#each visibleItems as item (item.id)}
      {@const days = daysUntilDeadline(item.deadline)}
      {@const meta = FRONT_META[item.front]}
      <article class="flex w-[305px] shrink-0 snap-start flex-col justify-between gap-2 rounded-xl border border-current/15 bg-panel p-3 transition hover:border-emerald-500/40">
        <div class="space-y-1.5">
          <div class="flex items-center justify-between gap-1.5 font-mono text-[10px]">
            <span class="rounded border px-1.5 py-0.5 font-semibold {meta.badge}">
              {meta.label}
            </span>
            <div class="flex items-center gap-1">
              {#if item.isLiveFeed}
                <span class="rounded bg-sky-500/15 px-1.5 py-0.5 font-semibold text-sky-400">LIVE</span>
              {/if}
              {#if days !== null && days >= 0}
                <span class="rounded px-1.5 py-0.5 font-bold {days <= 35 ? 'bg-rose-500/20 text-rose-400' : 'bg-amber-500/15 text-amber-400'}">
                  {days}d left
                </span>
              {/if}
            </div>
          </div>

          <h3 class="line-clamp-2 text-[13px] font-semibold leading-snug text-ink">{item.title}</h3>
          <div class="font-mono text-xs font-bold text-emerald-500">{item.valueLabel}</div>
          <p class="line-clamp-2 text-[11px] leading-relaxed opacity-75">{item.summary}</p>
        </div>

        <div class="flex items-center justify-between gap-1.5 border-t border-current/10 pt-2 text-[10px] font-mono">
          <div class="flex items-center gap-1">
            <button
              type="button"
              onclick={() => updateStatus(item, item.status === "saved" ? "new" : "saved")}
              class="rounded border px-1.5 py-0.5 transition {item.status === 'saved' ? 'border-amber-500 bg-amber-500/20 text-amber-400' : 'border-current/15 opacity-75 hover:opacity-100'}"
            >
              {item.status === "saved" ? "★ Saved" : "☆ Save"}
            </button>
            <button
              type="button"
              onclick={() => updateStatus(item, item.status === "claimed" ? "new" : "claimed")}
              class="rounded border px-1.5 py-0.5 transition {item.status === 'claimed' ? 'border-emerald-500 bg-emerald-500/20 text-emerald-400' : 'border-current/15 opacity-75 hover:opacity-100'}"
            >
              {item.status === "claimed" ? "✓ Done" : "Claim"}
            </button>
            <button
              type="button"
              onclick={() => updateStatus(item, "dismissed")}
              class="rounded border border-current/15 px-1.5 py-0.5 opacity-55 hover:opacity-100"
              title="Dismiss"
            >
              ×
            </button>
          </div>
          <a
            href={item.url}
            target="_blank"
            rel="noopener noreferrer"
            class="font-semibold text-emerald-500 underline"
          >
            Claim / Open ↗
          </a>
        </div>
      </article>
    {/each}
    {#if visibleItems.length === 0}
      <div class="w-full rounded-xl border border-dashed border-current/20 p-4 text-center text-xs opacity-70">
        No active items in this filter. Click <strong>↻ Sync All Directories</strong> or run an <strong>✨ AI Hunt</strong> above.
      </div>
    {/if}
  </div>
</section>
