<script lang="ts" generics="R, L extends { t: Txn }">
  // Shared Spectrum 2 shell for AP (bills) and AR (invoices): KPI strip, tabs, toolbar, table, and unmatched transactions.
  import type { Snippet } from "svelte";
  import type { Txn } from "@openbooks/schema";
  import { who } from "#lib/ap-ar.ts";
  import { mdy } from "#lib/stores/books.svelte.ts";
  import { t } from "#lib/i18n.svelte.ts";
  import { Button, EmptyState, Icon, Money, PageHeader, Search, Stat, Table, Tabs } from "#lib/ui/index.ts";
  import type { Column, IconName, TabItem } from "#lib/ui/index.ts";

  interface StatCard { label: string; value: number; hint: string; bad?: boolean }
  interface EmptyCfg { icon: IconName; title: string; text: string; cta?: string; oncta?: () => void }
  interface LooseCfg<Item> { items: readonly Item[]; title: string; sub: string; more?: string; party: (i: Item) => string | null | undefined; amount: (i: Item) => number; amountClass?: string }
  interface Props {
    title: string; sub?: string; currency: string; stats: readonly StatCard[]; tabs: readonly TabItem[]; tab: string;
    listLabel: string; count: number; sum: number; q: string; columns: Column<R>[]; rows: readonly R[]; key: (row: R) => string;
    sort?: { key: string; dir: "asc" | "desc" } | null; onsort?: (key: string) => void;
    onrowclick: (row: R) => void; selected: (row: R) => boolean; empty: EmptyCfg; loose: LooseCfg<L>;
    headerActions?: Snippet; banner?: Snippet; filters?: Snippet; cell: Snippet<[R, Column<R>]>; looseActions: Snippet<[L]>;
  }
  let {
    title, sub = "", currency, stats, tabs, tab = $bindable("all"), listLabel, count, sum, q = $bindable(""),
    columns, rows, key, sort = null, onsort, onrowclick, selected, empty, loose,
    headerActions, banner, filters, cell, looseActions,
  }: Props = $props();
  let showLoose = $state(false);
</script>

<PageHeader {title} {sub} actions={headerActions} />

<div class="px-4 sm:px-8">
  {@render banner?.()}
  <div class="panel mt-4 grid gap-6 p-4 sm:grid-cols-3 sm:p-6">
    {#each stats as s (s.label)}
      <Stat label={s.label} value={s.value} {currency} hint={s.hint} class={s.bad ? "[&_.display]:text-bad" : ""} />
    {/each}
  </div>
  <Tabs items={[...tabs]} bind:value={tab} label={listLabel} class="mt-6" />
  <div class="flex flex-wrap items-end gap-x-3 gap-y-2 py-3">
    <span class="min-w-28 flex-1 text-m whitespace-nowrap text-sub"><span class="num">{count}</span> · <Money value={sum} {currency} /></span>
    {@render filters?.()}
    <Search bind:value={q} label={t("common.search")} class={filters ? "w-full sm:w-56" : "w-full sm:w-64"} />
  </div>
</div>

<div class="sm:px-8">
  <div class="panel overflow-hidden max-sm:rounded-none">
    {#if rows.length}
      <Table {columns} rows={[...rows]} {key} caption={listLabel} stack {sort} {onsort} {onrowclick} {selected} {cell} />
    {:else}
      <EmptyState icon={empty.icon} title={empty.title} text={empty.text}>
        {#if empty.cta && empty.oncta}<Button variant="primary" icon="plus" onclick={empty.oncta}>{empty.cta}</Button>{/if}
      </EmptyState>
    {/if}
  </div>
</div>

{#if loose.items.length}
  <div class="px-4 pt-8 sm:px-8">
    <section class="panel overflow-hidden">
      <button class="flex w-full items-center gap-3 px-4 py-4 text-start hover:bg-fill sm:px-4" aria-expanded={showLoose} onclick={() => (showLoose = !showLoose)}>
        <span class="grid size-8 shrink-0 place-items-center rounded-full bg-warn/15 text-warn"><Icon name="alert" /></span>
        <span class="min-w-0 flex-1">
          <span class="block text-m text-ink">{loose.title}</span>
          <span class="block text-m text-sub">{loose.sub}</span>
        </span>
        <Icon name={showLoose ? "chevron-down" : "chevron-right"} class="shrink-0 text-sub {showLoose ? '' : 'rtl:-scale-x-100'}" />
      </button>
      {#if showLoose}
        <ul class="divide-y divide-line border-t border-line">
          {#each loose.items.slice(0, 25) as l (l.t.id)}
            {@const party = loose.party(l)}
            <li class="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2 sm:px-4">
              <span class="num w-28 shrink-0 text-m text-sub">{mdy(l.t.date)}</span>
              <span class="min-w-0 flex-1 basis-40 text-m">
                <span class="block truncate text-ink" dir="auto">{who(l.t)}</span>
                {#if party}<span class="block truncate text-s text-accent" dir="auto">{party}</span>{/if}
              </span>
              <Money value={loose.amount(l)} {currency} class={loose.amountClass ?? "text-ink"} />
              {@render looseActions(l)}
            </li>
          {/each}
          {#if loose.items.length > 25 && loose.more}<li class="px-4 py-2 text-m text-sub sm:px-4">{loose.more}</li>{/if}
        </ul>
      {/if}
    </section>
  </div>
{/if}
