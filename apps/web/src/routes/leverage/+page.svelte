<script lang="ts">
  import { evaluateLeverageAndPerks, type OpportunityFront, type PerkCategory, type PerkStatus } from "@openbooks/core";
  import { S } from "#lib/stores/books.svelte.ts";
  import { api } from "#lib/api.ts";
  import { t } from "#lib/i18n.svelte.ts";
  import OpportunitiesRow from "#lib/opportunities/OpportunitiesRow.svelte";
  import { Button, PageHeader, Segmented } from "#lib/ui/index.ts";

  const STORAGE_KEY = "openbooks:claimed-perks:v1";

  let category = $state<PerkCategory | "all">("all");
  let claimed = $state<string[]>([]);
  let khBalanceOverride = $state<number | null>(null);
  let brokerageOverride = $state<number | null>(null);
  let customTitle = $state("");
  let customUrl = $state("");
  let customValue = $state("");
  let customFront = $state<OpportunityFront>("ai_credits");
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
        valueLabel: customValue.trim() || "Custom",
        deadline: customDeadline.trim() || undefined,
      });
      customTitle = "";
      customUrl = "";
      customValue = "";
      customDeadline = "";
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

  // Derive live metrics directly from OpenBooks' reactive ledger & entity state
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

    for (const tRow of txns) {
      const acct = (tRow.account || "").toLowerCase();
      const src = (tRow.source || "").toLowerCase();
      const cur = tRow.currency || (isUs ? "USD" : "ILS");
      const inUsd = cur === "USD" ? tRow.amount : tRow.amount / fx;
      const inIls = cur === "ILS" ? tRow.amount : tRow.amount * fx;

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
      if (tRow.date >= cutoff && tRow.amount > 0 && tRow.category.startsWith("revenue:")) {
        ilTtmTurnoverIls += inIls;
        if (src === "stripe" || acct.includes("stripe")) {
          stripeTtmUsd += inUsd;
          stripeMonths.add(tRow.date.slice(0, 7));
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
  const inProgressCount = $derived(report.items.filter((i) => i.status === "in_progress").length);

  const categoryTabs = $derived([
    { key: "all", label: t("lev.cat.all") },
    { key: "us_credits", label: t("lev.cat.us_credits") },
    { key: "us_doors", label: t("lev.cat.us_doors") },
    { key: "il_leverage", label: t("lev.cat.il_leverage") },
    { key: "us_capital", label: t("lev.cat.us_capital") },
    { key: "portfolio_leverage", label: t("lev.cat.portfolio_leverage") },
  ]);

  const statusDot = (st: PerkStatus) =>
    st === "unlocked" ? "bg-good" : st === "in_progress" ? "bg-warn" : st === "claimed" ? "bg-faint" : "bg-bad";
</script>

<PageHeader title={t("lev.title")} sub={t("lev.sub")} />

<div class="space-y-6 px-4 py-6 sm:px-8">
  <!-- Flat 3-KPI Pulse Bar -->
  <section class="grid gap-4 sm:grid-cols-3" aria-label={t("lev.title")}>
    <div class="panel p-5">
      <div class="text-[13px] text-sub">{t("lev.kpi.capacity")}</div>
      <div class="display num mt-1 text-[24px] leading-8 text-ink" dir="ltr">
        ₪{Math.round(report.totalUnlockedCapacityIls).toLocaleString("en-US")}
      </div>
      <div class="mt-1 text-[13px] text-sub num" dir="ltr">
        +${Math.round(report.totalFreeCreditsUsd).toLocaleString("en-US")}
      </div>
    </div>

    <div class="panel p-5">
      <div class="text-[13px] text-sub">{t("lev.kpi.unlocked")}</div>
      <div class="display num mt-1 text-[24px] leading-8 text-good">{report.unlockedCount}</div>
      <div class="mt-1 text-[13px] text-sub">{t("lev.kpi.ofTotal", { n: report.items.length })}</div>
    </div>

    <div class="panel p-5">
      <div class="text-[13px] text-sub">{t("lev.kpi.inProgress")}</div>
      <div class="display num mt-1 text-[24px] leading-8 text-ink">{inProgressCount}</div>
      <div class="mt-1 text-[13px] text-sub">{t("lev.kpi.claimed", { n: report.claimedCount })}</div>
    </div>
  </section>

  <!-- Leverage & Credit Gates (flat editorial rows, zero nested card cages) -->
  <section class="panel overflow-hidden">
    <div class="flex flex-wrap items-center justify-between gap-3 p-5 sm:p-6">
      <Segmented
        value={category}
        onchange={(k) => (category = k as PerkCategory | "all")}
        size="sm"
        label={t("lev.title")}
        items={categoryTabs}
      />
    </div>

    <details class="border-t border-line px-5 py-3 sm:px-6">
      <summary class="cursor-pointer list-none text-[13px] font-medium text-sub transition-colors hover:text-ink [&::-webkit-details-marker]:hidden">
        {t("lev.overrides")}
      </summary>
      <div class="mt-3 space-y-4">
        <div class="grid gap-3 sm:grid-cols-2">
          <label class="block text-[13px] text-sub">
            {t("lev.overrideKh")}
            <input
              type="number"
              min="0"
              step="5000"
              placeholder={String(liveMetrics.kerenHishtalmutIls)}
              value={khBalanceOverride ?? ""}
              oninput={(e) => {
                const v = (e.currentTarget as HTMLInputElement).value;
                khBalanceOverride = v === "" ? null : Math.max(0, Number(v) || 0);
              }}
              class="mt-1 block h-9 w-full rounded-lg border border-line-strong bg-bg px-3 text-[13px] text-ink num outline-none focus-visible:ring-2 focus-visible:ring-accent/50"
            />
          </label>
          <label class="block text-[13px] text-sub">
            {t("lev.overrideBrokerage")}
            <input
              type="number"
              min="0"
              step="10000"
              placeholder={String(liveMetrics.brokeragePortfolioUsd)}
              value={brokerageOverride ?? ""}
              oninput={(e) => {
                const v = (e.currentTarget as HTMLInputElement).value;
                brokerageOverride = v === "" ? null : Math.max(0, Number(v) || 0);
              }}
              class="mt-1 block h-9 w-full rounded-lg border border-line-strong bg-bg px-3 text-[13px] text-ink num outline-none focus-visible:ring-2 focus-visible:ring-accent/50"
            />
          </label>
        </div>

        <form class="grid gap-2.5 border-t border-line pt-3 sm:grid-cols-4" onsubmit={saveCustomDeal}>
          <input
            type="text"
            required
            bind:value={customTitle}
            placeholder={t("lev.dealTitle")}
            class="h-9 rounded-lg border border-line-strong bg-bg px-3 text-[13px] text-ink placeholder:text-faint outline-none focus-visible:ring-2 focus-visible:ring-accent/50 sm:col-span-2"
          />
          <input
            type="url"
            required
            bind:value={customUrl}
            placeholder={t("lev.dealUrl")}
            class="h-9 rounded-lg border border-line-strong bg-bg px-3 text-[13px] text-ink placeholder:text-faint outline-none focus-visible:ring-2 focus-visible:ring-accent/50"
          />
          <div class="flex gap-2">
            <input
              type="text"
              bind:value={customValue}
              placeholder={t("lev.dealValue")}
              class="h-9 min-w-0 flex-1 rounded-lg border border-line-strong bg-bg px-3 text-[13px] text-ink placeholder:text-faint outline-none focus-visible:ring-2 focus-visible:ring-accent/50"
            />
            <Button size="sm" variant="primary" type="submit">{t("lev.saveDeal")}</Button>
          </div>
        </form>
      </div>
    </details>

    <ul class="divide-y divide-line border-t border-line px-5 sm:px-6">
      {#each visibleItems as item (item.id)}
        <li class="py-4">
          <div class="flex flex-wrap items-start justify-between gap-3">
            <div class="min-w-0 flex-1 basis-72">
              <div class="flex flex-wrap items-center gap-x-2 text-[14px]">
                <span class="size-1.5 shrink-0 rounded-full {statusDot(item.status)}" aria-hidden="true"></span>
                <span class="font-medium text-ink" dir="auto">{item.title}</span>
                <span class="text-[13px] text-sub">{item.jurisdiction} · {t(`lev.status.${item.status}`)}</span>
                {#if item.urgentDeadline}
                  <span class="text-[13px] text-bad num">{t("lev.due", { date: item.urgentDeadline })}</span>
                {/if}
              </div>
              <p class="mt-1 text-[13px] text-sub" dir="auto">{item.gateSummary}</p>
              <p class="mt-1 text-[13px] text-ink-2" dir="auto">{item.nextAction}</p>
            </div>

            <div class="flex shrink-0 flex-col items-end gap-1.5 text-[13px]">
              <span class="font-medium text-ink num" dir="ltr">{item.valueLabel}</span>
              <div class="flex items-center gap-3 text-sub">
                <label class="inline-flex cursor-pointer items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={claimed.includes(item.id)}
                    onchange={() => toggleClaimed(item.id)}
                    class="rounded border-line-strong accent-accent"
                  />
                  <span>{t("lev.status.claimed")}</span>
                </label>
                <a
                  href={item.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  class="text-accent-ink hover:underline"
                >
                  {t("lev.source")}
                </a>
              </div>
            </div>
          </div>

          <div class="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-[12px] text-faint">
            <span class="min-w-0 truncate" dir="auto">{item.guardrail}</span>
            <span class="shrink-0 num">{item.costOrRate} · {t("lev.gatePct", { pct: item.progressPct })}</span>
          </div>
        </li>
      {/each}
    </ul>
  </section>

  <!-- Tracked Perks, Credits & Grants -->
  {#key radarKey}
    <OpportunitiesRow compact={false} />
  {/key}
</div>
