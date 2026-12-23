<script lang="ts">
  // Twelve months, in above the line and out below it, in the four money colours. A click keeps only that month everywhere on the page.
  // Time runs left to right in both languages, like every chart here.
  import type { MoneySide, Picture } from "@openbooks/core";
  import { t } from "#lib/i18n.svelte.ts";
  import { mon, monthYear } from "#lib/stores/books.svelte.ts";
  import { moneyText } from "#lib/ui/money.ts";
  import { scramble } from "#lib/privacy.svelte.ts";
  import { COLOR } from "./picture.svelte.ts";
  let { months, currency, value = "", onpick, tall = true }: { months: Picture["months"]; currency: string; value?: string; onpick: (ym: string) => void; tall?: boolean } = $props();
  type Bar = { side: MoneySide; v: number };
  // a side can end a month below zero (refunds larger than the spending): it is drawn on the other side of the line
  const split = $derived(
    months.map((m) => {
      const up: Bar[] = [],
        down: Bar[] = [];
      for (const side of ["gain", "earn"] as const) (m[side] >= 0 ? up : down).push({ side, v: Math.abs(m[side]) });
      for (const side of ["cost", "spend"] as const) (m[side] >= 0 ? down : up).push({ side, v: Math.abs(m[side]) });
      return { ym: m.ym, up: up.filter((b) => b.v > 0), down: down.filter((b) => b.v > 0) };
    }),
  );
  const sum = (bs: readonly Bar[]) => bs.reduce((n, b) => n + b.v, 0);
  const top = $derived(Math.max(1, ...split.map((m) => sum(m.up)))),
    bottom = $derived(Math.max(1, ...split.map((m) => sum(m.down))));
  const say = (n: number) => moneyText(scramble(n), currency, false);
</script>

<div dir="ltr" class="grid grid-cols-12" role="group" aria-label={t("pic.byMonth")}>
  {#each split as m (m.ym)}
    {@const label = `${monthYear(m.ym)}: ${t("pic.in")} ${say(sum(m.up))}, ${t("pic.out")} ${say(sum(m.down))}`}
    <button
      type="button"
      title={label}
      aria-label={label}
      aria-pressed={value === m.ym}
      onclick={() => onpick(m.ym)}
      class={["min-w-0 rounded p-1 text-center text-s text-sub transition-colors hover:bg-fill", value === m.ym && "bg-fill font-bold text-ink", value && value !== m.ym && "opacity-40"]}>
      <span class={["flex flex-col items-center gap-px", tall ? "h-52" : "h-24"]}>
        <span class="flex w-2/3 flex-col justify-end gap-px" style:flex="{top} 0 0">
          {#each m.up as b (b.side)}<i class="block min-h-0.5 rounded" style:height="{(b.v / top) * 100}%" style:background={COLOR[b.side]}></i>{/each}
        </span>
        <span class="flex w-2/3 flex-col gap-px" style:flex="{bottom} 0 0">
          {#each m.down as b (b.side)}<i class="block min-h-0.5 rounded" style:height="{(b.v / bottom) * 100}%" style:background={COLOR[b.side]}></i>{/each}
        </span>
      </span>
      <span class="-mx-1 block whitespace-nowrap">{mon(+m.ym.slice(5) - 1)}</span>
    </button>
  {/each}
</div>
