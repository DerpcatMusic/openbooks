<script lang="ts">
  // One move between your own accounts, stop by stop: each account's logo, what left, what arrived, and what the way cost.
  import { serviceOf } from "@openbooks/core";
  import type { TransferJourney } from "#lib/api.ts";
  import { t } from "#lib/i18n.svelte.ts";
  import { mdy } from "#lib/stores/books.svelte.ts";
  import { Icon, Money } from "#lib/ui/index.ts";
  import { moneyText } from "#lib/ui/money.ts";
  import { scramble } from "#lib/privacy.svelte.ts";
  import Logo from "./Logo.svelte";
  let { j, currency }: { j: TransferJourney; currency: string } = $props();
  const first = $derived(j.legs[0]!);
  // a stop is an account: money that arrives at Wise and leaves it again is one stop with what left it
  const stops = $derived([
    { account: first.out.account, amount: Math.abs(first.out.native), currency: first.out.currency },
    ...j.legs.map((l) => ({ account: l.in.account, amount: Math.abs(l.in.native), currency: l.in.currency })),
  ]);
  const logo = (account: string) => serviceOf({ desc: account, category: "transfer:internal", amount: 1 });
</script>

<li class="flex flex-wrap items-center gap-3 px-4 py-3">
  <span class="num w-24 text-s text-sub">{mdy(first.out.date)}</span>
  {#each stops as s, i (i)}
    {#if i}<Icon name="arrow" class="text-sub" />{/if}
    <span class="flex items-center gap-2" title={s.account}><Logo s={logo(s.account)} /><span class="font-bold"><Money value={s.amount} currency={s.currency} /></span></span>
  {/each}
  {#if j.fee > 0.005}<span class="ms-auto text-s text-warn">{t("mon.fee", { amount: moneyText(scramble(j.fee), currency) })}</span>{/if}
</li>
