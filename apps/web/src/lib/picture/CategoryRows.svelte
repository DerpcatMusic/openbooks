<script lang="ts">
  // Where it comes from and where it goes: one row per category with its share, its twelve months and its total. A click filters.
  import type { PictureBucket } from "@openbooks/core";
  import { t } from "#lib/i18n.svelte.ts";
  import { Icon, Money } from "#lib/ui/index.ts";
  import { bucketIcon, bucketLabel, COLOR } from "./picture.svelte.ts";
  let { buckets, year, currency, value = "", month = -1, onpick }: { buckets: readonly PictureBucket[]; /** the whole year's buckets, for the sparklines */ year: readonly PictureBucket[]; currency: string; value?: string; month?: number; onpick: (id: string) => void } = $props();
  const seen = $derived(buckets.filter((b) => Math.abs(b.total) >= 0.5));
  const top = $derived(Math.max(1, ...seen.map((b) => Math.abs(b.total))));
  const line = $derived(new Map(year.map((b) => [b.id, b.months])));
</script>

<div role="group" aria-label={t("pic.categories")}>
  {#each seen as b (b.id)}
    {@const ms = line.get(b.id) ?? b.months}
    {@const peak = Math.max(1, ...ms.map(Math.abs))}
    <button
      type="button"
      aria-pressed={value === b.id}
      onclick={() => onpick(b.id)}
      style:--c={COLOR[b.side]}
      class={["flex w-full items-center gap-3 rounded p-2 text-start transition-colors hover:bg-fill", value === b.id && "bg-fill"]}>
      <span class="grid size-8 place-items-center rounded text-l tint"><Icon name={bucketIcon(b.id)} /></span>
      <span class="min-w-0 flex-1">
        <span class="block truncate text-m font-bold text-ink">{bucketLabel(b.id, b.categories[0])} <span class="num text-s font-normal text-sub">{b.count}</span></span>
        <span class="mt-1 block h-1 min-w-1 rounded-full" style:width="{(Math.abs(b.total) / top) * 100}%" style:background="var(--c)"></span>
      </span>
      <span dir="ltr" class="flex h-6 w-32 items-end gap-0.5 max-sm:hidden" aria-hidden="true">
        {#each ms as v, i (i)}<i class="block min-h-0.5 flex-1 rounded" style:height="{(Math.abs(v) / peak) * 100}%" style:background="var(--c)" style:opacity={month >= 0 && month !== i ? 0.3 : 1}></i>{/each}
      </span>
      <span class="w-20 text-end"><Money value={Math.abs(b.total)} {currency} cents={false} /></span>
    </button>
  {/each}
</div>
