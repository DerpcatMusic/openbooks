<script lang="ts">
  // Compact Top-3 Unexecuted "You haven't done X -> Gain +₪Y/yr" Action Cards for /home.
  import type { AssetAccount } from "@openbooks/schema";
  import { isCard, pl } from "@openbooks/core";
  import { vatBooks } from "#lib/filings.svelte.ts";
  import { rateToday } from "#lib/fx.svelte.ts";
  import { t } from "#lib/i18n.svelte.ts";
  import { url } from "#lib/nav.ts";
  import { scramble } from "#lib/privacy.svelte.ts";
  import { buildMoneySauceCards, type HomeStudioInputs } from "./sauce.ts";
  import { S, balances, bizType, doc, isUS, saveDoc, yearTxns } from "#lib/stores/books.svelte.ts";
  import { Badge, Button, Icon } from "#lib/ui/index.ts";

  interface SavedSauceDoc {
    done?: string[];
    studio?: Partial<HomeStudioInputs>;
  }

  const y = $derived(S.year);
  const usdIls = $derived(rateToday("USD") ?? 3.65);
  const savedSauce = $derived(doc<SavedSauceDoc>("sauce", {}));
  const doneIds = $derived(savedSauce.done ?? []);
  const isMurshe = $derived(vatBooks(y) || bizType(y) === "osek-murshe" || bizType(y) === "ltd");
  const P = $derived(pl(yearTxns(y)));
  const toIls = (v: number) => Math.round(isUS() ? v * usdIls : v);

  const todayIso = new Date().toLocaleDateString("sv");
  const idleUsdCash = $derived.by(() => {
    if (!S.data || !isUS()) return 35_000;
    const b = balances(todayIso);
    return Math.max(0, Object.entries(b).reduce((s, [a, v]) => (isCard(a) ? s : s + v), 0));
  });
  const assets = $derived(doc<AssetAccount[]>("assets", []));
  const hasIbkrTbills = $derived(
    assets.some((a) => /ibkr|interactive|tbill|treasury|sgov/i.test(`${a.name} ${a.provider ?? ""}`)),
  );

  const top3 = $derived(
    buildMoneySauceCards({
      year: y,
      usdIls,
      bizType: bizType(y),
      vatRegistered: isMurshe,
      annualRevenueIls: toIls(P.revenue),
      annualExpensesIls: toIls(P.cogs + P.opex),
      idleUsdCash,
      usStripeIlsVolumeIls: 120_000,
      annualFxWireVolumeUsd: 45_000,
      annualUsdCardSpend: 14_000,
      annualRoyaltyGrossUsd: 7_500,
      annualHardwareAndVatSpendIls: 32_000,
      hasIbkrTbills,
      doneIds,
      studio: savedSauce.studio,
    })
      .filter((c) => !c.done)
      .slice(0, 3),
  );

  function markDone(id: string) {
    void saveDoc("sauce", { ...savedSauce, done: [...doneIds, id] });
  }
</script>

{#if top3.length > 0}
  <section class="panel p-4 sm:p-5" aria-label={t("sauce.home.title")}>
    <div class="flex flex-wrap items-baseline justify-between gap-2">
      <div class="flex items-center gap-2">
        <span class="grid size-6 shrink-0 place-items-center rounded-full bg-good/15 text-good">
          <Icon name="sparkle" size={13} />
        </span>
        <div>
          <h2 class="text-[15px] font-medium text-ink">{t("sauce.home.title")}</h2>
          <p class="text-[12px] text-sub">{t("sauce.home.sub")}</p>
        </div>
      </div>
      <div class="flex items-center gap-3">
        <a href={url("/provenance")} class="text-[13px] font-medium text-sub hover:text-ink">{t("prov.openBtn")}</a>
        <a href={url("/taxximizer#money-sauce")} class="text-[13px] font-medium text-accent-ink hover:underline">{t("sauce.home.all")}</a>
      </div>
    </div>

    <div class="mt-3.5 grid gap-3 lg:grid-cols-3">
      {#each top3 as c (c.id)}
        <div class="flex flex-col justify-between rounded-xl border border-line bg-side/55 p-3.5">
          <div>
            <div class="flex items-center justify-between gap-2">
              <Badge size="sm" tone="good">{c.badge}</Badge>
              <span class="display num text-[15px] text-good">
                {t("sauce.gainYr", { ils: Math.round(Math.abs(scramble(c.gainIls))).toLocaleString("en-US") })}
              </span>
            </div>
            <h3 class="mt-2 text-[14px] font-medium text-ink">{t(c.titleKey)}</h3>
            <p class="mt-1 text-[12px] text-ink-2">{t(c.havenotKey, c.havenotParams)}</p>
          </div>
          <div class="mt-3 flex items-center justify-between gap-2 border-t border-line pt-2.5">
            <Button size="sm" variant="secondary" href={c.actionHref}>{t("common.open")}</Button>
            <Button size="sm" variant="ghost" icon="check" onclick={() => markDone(c.id)}>{t("sauce.markDone")}</Button>
          </div>
        </div>
      {/each}
    </div>
  </section>
{/if}
