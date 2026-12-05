<script lang="ts">
  import { evaluateLeverageAndPerks, type PerkCategory } from "@openbooks/core";
  import { S } from "#lib/stores/books.svelte.ts";
  import { api } from "#lib/api.ts";
  import OpportunitiesRow from "#lib/opportunities/OpportunitiesRow.svelte";
  import type { OpportunityFront } from "@openbooks/core";
  const fmt = (n: number) => `₪${Math.round(n).toLocaleString("en-US")}`;

  const STORAGE_KEY = "openbooks:claimed-perks:v1";

  let category = $state<PerkCategory | "all">("all");
  let claimed = $state<string[]>([]);
  let khBalanceOverride = $state<number | null>(null);
  let brokerageOverride = $state<number | null>(null);
  let showAddDeal = $state(false);
  let customTitle = $state("");
  let customUrl = $state("");
  let customValue = $state("");
  let customFront = $state<OpportunityFront>("audio");
  let customDeadline = $state("");
  let radarKey = $state(0);

  async function saveCustomDeal(e: SubmitEvent) {
    e.preventDefault();
    if (!customTitle.trim() || !customUrl.trim()) return;
    try {
      await api.addCustomOpportunity({
        front: customFront,
        title: customTitle.trim(),
        url: customUrl.trim(),
        valueLabel: customValue.trim() || "Custom Deal",
        deadline: customDeadline.trim() || undefined,
      });
      customTitle = "";
      customUrl = "";
      customValue = "";
      customDeadline = "";
      showAddDeal = false;
      radarKey += 1;
    } catch {}
  }

  if (typeof window !== "undefined") {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || "[]");
      if (Array.isArray(saved)) claimed = saved.filter((x): x is string => typeof x === "string");
    } catch {}
  }

  function toggleClaimed(id: string) {
    claimed = claimed.includes(id) ? claimed.filter((x) => x !== id) : [...claimed, id];
    if (typeof window !== "undefined") {
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(claimed));
      } catch {}
    }
  }

  // Derive 100% live metrics directly from OpenBooks' reactive ledger & entity state
  const liveMetrics = $derived.by(() => {
    const entities = S.data?.entities ?? [];
    const txns = S.data?.txns ?? [];
    const hasUsLlc = entities.some((e) => e.kind === "us-llc" || e.currency === "USD");
    const hasIsraeliEntity = entities.some((e) => e.kind?.startsWith("il-") || e.currency === "ILS") || !hasUsLlc;
    const isUs = S.data?.entity?.currency === "USD";
    const fx = 3.65;

    const cutoff = new Date(Date.now() - 365 * 86_400_000).toISOString().slice(0, 10);
    let mercuryBalanceUsd = 0;
    let hasMercuryAccount = false;
    let stripeTtmUsd = 0;
    let polarTtmUsd = 0;
    let ilTtmTurnoverIls = 0;
    let khBalanceIls = 0;
    let brokerageUsd = 0;
    const stripeMonths = new Set<string>();

    for (const t of txns) {
      const acct = (t.account || "").toLowerCase();
      const src = (t.source || "").toLowerCase();
      const cur = t.currency || (isUs ? "USD" : "ILS");
      const inUsd = cur === "USD" ? t.amount : t.amount / fx;
      const inIls = cur === "ILS" ? t.amount : t.amount * fx;

      if (acct.includes("mercury") || src === "mercury") {
        hasMercuryAccount = true;
        mercuryBalanceUsd += inUsd;
      }
      if (acct.includes("hishtalmut") || acct.includes("השתלמות")) {
        khBalanceIls += Math.abs(inIls);
      }
      if (acct.includes("ibkr") || src === "ibkr-flex") {
        brokerageUsd += Math.max(0, inUsd);
      }
      if (t.date >= cutoff && t.amount > 0 && t.category.startsWith("revenue:")) {
        ilTtmTurnoverIls += inIls;
        if (src === "stripe" || acct.includes("stripe")) {
          stripeTtmUsd += inUsd;
          stripeMonths.add(t.date.slice(0, 7));
        }
        if (src === "polar" || acct.includes("polar")) {
          polarTtmUsd += inUsd;
        }
      }
    }

    return {
      hasUsLlc,
      hasMercuryAccount: hasMercuryAccount || hasUsLlc,
      hasIsraeliEntity,
      fxIlsPerUsd: fx,
      mercuryBalanceUsd: Math.max(0, Math.round(mercuryBalanceUsd)),
      stripeTtmUsd: Math.round(stripeTtmUsd),
      stripeMonthsActive: stripeMonths.size,
      polarTtmUsd: Math.round(polarTtmUsd),
      ilTtmTurnoverIls: Math.round(ilTtmTurnoverIls),
      kerenHishtalmutIls: khBalanceOverride ?? Math.round(khBalanceIls),
      kerenHishtalmutLiquid: false,
      brokeragePortfolioUsd: brokerageOverride ?? Math.round(brokerageUsd),
    };
  });

  const report = $derived(evaluateLeverageAndPerks(liveMetrics, new Set(claimed)));
  const visibleItems = $derived(category === "all" ? report.items : report.items.filter((i) => i.category === category));
</script>

<div class="mx-auto max-w-6xl space-y-4 p-4">
  <div class="flex flex-wrap items-center justify-between gap-3">
    <div>
      <h1 class="text-lg font-semibold tracking-tight">Perks, Benefits &amp; Leverage</h1>
      <p class="text-xs opacity-70">
        Live eligibility computed directly from your OpenBooks entities, Mercury/Stripe/Polar cashflows, and balances.
      </p>
    </div>
    <div class="flex flex-wrap gap-1.5 text-xs">
      {#each [
        ["all", "All"],
        ["us_credits", "US Credits"],
        ["us_doors", "US Doors & IP"],
        ["us_capital", "US Capital/RBF"],
        ["il_leverage", "IL 0% & Grants"],
        ["portfolio_leverage", "Portfolio & Home"],
      ] as const as [key, label]}
        <button
          type="button"
          onclick={() => (category = key)}
          class="rounded-md border px-2.5 py-1 font-medium transition {category === key ? 'border-emerald-500 bg-emerald-500/15 text-emerald-500' : 'border-current/15 opacity-75 hover:opacity-100'}"
        >
          {label}
        </button>
      {/each}
    </div>
  </div>

  <!-- Daily-Updating Opportunities & Deals Row -->
  <div class="space-y-2">
    <div class="flex items-center justify-end">
      <button
        type="button"
        onclick={() => (showAddDeal = !showAddDeal)}
        class="rounded-md border border-current/20 px-2.5 py-1 text-xs font-medium opacity-80 hover:opacity-100"
      >
        {showAddDeal ? "Close" : "+ Track Custom Deal / Opportunity"}
      </button>
    </div>
    {#if showAddDeal}
      <form onsubmit={saveCustomDeal} class="grid grid-cols-1 gap-2 rounded-xl border border-current/15 p-3 text-xs sm:grid-cols-6">
        <select bind:value={customFront} class="rounded border border-current/20 bg-transparent px-2 py-1.5">
          <option value="ai_credits">AI &amp; Compute Credits</option>
          <option value="mercury_perks">Mercury LLC Perks</option>
          <option value="oss_freebies">Open-Source Freebies</option>
          <option value="audio">Matari Audio</option>
          <option value="anatome">AnatoMe</option>
          <option value="queue">Queue</option>
          <option value="global_perks">Perks &amp; Credits</option>
          <option value="compliance">Tax / Deadline</option>
        </select>
        <input bind:value={customTitle} required placeholder="Deal or opportunity title" class="rounded border border-current/20 bg-transparent px-2 py-1.5 sm:col-span-2" />
        <input bind:value={customUrl} required type="url" placeholder="https://..." class="rounded border border-current/20 bg-transparent px-2 py-1.5" />
        <input bind:value={customValue} placeholder="Value (e.g. $5k)" class="rounded border border-current/20 bg-transparent px-2 py-1.5" />
        <div class="flex gap-1.5">
          <input bind:value={customDeadline} type="date" class="min-w-0 flex-1 rounded border border-current/20 bg-transparent px-2 py-1.5" />
          <button type="submit" class="rounded bg-emerald-500 px-3 py-1.5 font-semibold text-black">Add</button>
        </div>
      </form>
    {/if}
    {#key radarKey}
      <OpportunitiesRow compact={false} />
    {/key}
  </div>

  <!-- Live Telemetry Strip -->
  <div class="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
    <div class="rounded-xl border border-current/10 p-3">
      <div class="text-[11px] opacity-65">Unlocked Free US Credits</div>
      <div class="mt-0.5 font-mono text-lg font-bold text-emerald-500">${report.totalFreeCreditsUsd.toLocaleString()}</div>
      <div class="text-[10px] opacity-60">0% equity · Claimable now</div>
    </div>
    <div class="rounded-xl border border-current/10 p-3">
      <div class="text-[11px] opacity-65">Unlocked Leverage Capacity</div>
      <div class="mt-0.5 font-mono text-lg font-bold">{fmt(report.totalUnlockedCapacityIls)}</div>
      <div class="text-[10px] opacity-60">{report.unlockedCount} unlocked · {report.claimedCount} claimed</div>
    </div>
    <label class="block rounded-xl border border-current/10 p-3">
      <span class="text-[11px] opacity-65">Keren Hishtalmut Balance (₪)</span>
      <input
        type="number"
        min="0"
        step="1000"
        value={liveMetrics.kerenHishtalmutIls}
        oninput={(e) => (khBalanceOverride = Number((e.currentTarget as HTMLInputElement).value) || 0)}
        class="mt-1 w-full rounded border border-current/15 bg-transparent px-2 py-0.5 font-mono text-sm font-bold"
      />
    </label>
    <label class="block rounded-xl border border-current/10 p-3">
      <span class="text-[11px] opacity-65">IBKR / Brokerage Portfolio ($)</span>
      <input
        type="number"
        min="0"
        step="5000"
        value={liveMetrics.brokeragePortfolioUsd}
        oninput={(e) => (brokerageOverride = Number((e.currentTarget as HTMLInputElement).value) || 0)}
        class="mt-1 w-full rounded border border-current/15 bg-transparent px-2 py-0.5 font-mono text-sm font-bold"
      />
    </label>
  </div>

  <!-- Dynamic Perks & Leverage Grid -->
  <div class="grid grid-cols-1 gap-3 md:grid-cols-2">
    {#each visibleItems as item (item.id)}
      <div class="flex flex-col justify-between gap-2.5 rounded-xl border border-current/15 p-3.5">
        <div class="space-y-1.5">
          <div class="flex items-start justify-between gap-2">
            <div class="flex items-center gap-1.5 text-[10px] font-mono">
              <span class="rounded border border-current/20 px-1.5 py-0.5 font-bold">{item.jurisdiction}</span>
              <span
                class="rounded px-1.5 py-0.5 font-bold uppercase {item.status === 'claimed'
                  ? 'bg-slate-500/20 opacity-70'
                  : item.status === 'unlocked'
                    ? 'bg-emerald-500/20 text-emerald-500'
                    : item.status === 'in_progress'
                      ? 'bg-amber-500/20 text-amber-500'
                      : 'bg-rose-500/15 text-rose-400'}"
              >
                {item.status.replace("_", " ")}
              </span>
              {#if item.urgentDeadline}
                <span class="rounded bg-rose-500/20 px-1.5 py-0.5 font-bold text-rose-400">Due {item.urgentDeadline}</span>
              {/if}
            </div>
            <label class="flex cursor-pointer items-center gap-1 text-[11px] opacity-80">
              <input type="checkbox" checked={claimed.includes(item.id)} onchange={() => toggleClaimed(item.id)} />
              <span>Claimed</span>
            </label>
          </div>

          <div class="flex items-baseline justify-between gap-2">
            <h2 class="text-sm font-semibold">{item.title}</h2>
            <span class="shrink-0 font-mono text-xs font-bold text-emerald-500">{item.valueLabel}</span>
          </div>

          <div class="text-xs opacity-80">{item.gateSummary}</div>
          <div class="text-xs"><strong>Action:</strong> {item.nextAction}</div>
        </div>

        <div class="space-y-1.5 border-t border-current/10 pt-2 text-[11px]">
          <div class="opacity-75"><strong>Guardrail:</strong> {item.guardrail}</div>
          <div class="flex items-center justify-between font-mono text-[10px] opacity-70">
            <span>{item.costOrRate} · {item.progressPct}% gate</span>
            <a href={item.url} target="_blank" rel="noopener noreferrer" class="text-emerald-500 underline">Source ↗</a>
          </div>
        </div>
      </div>
    {/each}
  </div>
</div>
