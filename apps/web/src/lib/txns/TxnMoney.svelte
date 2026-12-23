<script lang="ts">
  // A transaction's amount as the bank shows it: the currency that moved, with the books' currency on hover (or under it with `both`).
  import Money from "#lib/ui/Money.svelte";
  import { moneyText } from "#lib/ui/money.ts";
  import { ent } from "#lib/stores/books.svelte.ts";
  import { t } from "#lib/i18n.svelte.ts";
  import type { Txn } from "@openbooks/schema";
  let { x, both = false, plus = true, class: cls = "" }: { x: Pick<Txn, "amount" | "native" | "noRate">; both?: boolean; plus?: boolean; class?: string } = $props();
  const cur = $derived(ent().currency ?? "USD");
  const v = $derived(x.native?.amount ?? x.amount);
  const inBooks = $derived(!x.native ? undefined : x.noRate ? t("txn.noRate") : `≈ ${moneyText(x.amount, cur)}`);
</script>

<span title={inBooks}><Money value={v} currency={x.native?.currency ?? cur} {plus} class="{v > 0 ? 'text-good' : 'text-ink'} {cls}" /></span>
{#if both && inBooks}<div class="mt-1 text-[13px] leading-5 text-sub num">{inBooks}</div>{/if}
