<script lang="ts">
  // A financial statement table: section heads, indented lines (clickable when they drill into transactions), subtotals and a
  // grand total, one numeric column per entry of `cols`. Same look as the kit's Table, plus what it can't do: full-width
  // section rows and a sticky label column, so wide monthly statements scroll inside their own container on a phone.
  // `change` adds a "change" column comparing column 0 with column 1 (period comparison).
  // Section heads (▸/▾) fold their lines away, leaving the section's subtotal; "Collapse all" / "Expand all" does every section.
  // Folded lines come back when printing.
  import { t } from "#lib/i18n.svelte.ts";
  import { Button, Icon, Money } from "#lib/ui/index.ts";
  import { change as rel, type Line } from "./statements.ts";

  let {
    lines,
    cols,
    first,
    caption,
    currency,
    change = false,
    pin = false,
    userLabels = false,
    onopen,
  }: {
    lines: readonly Line[];
    cols: readonly string[];
    first: string;
    caption: string;
    currency: string;
    change?: boolean;
    /** The last column is the total: it stays in view while the months scroll. */
    pin?: boolean;
    /** Line labels are user data (account names): isolated, dir=auto, blurred in privacy mode. */
    userLabels?: boolean;
    onopen?: (l: Line) => void;
  } = $props();
  const pad = "px-3 first:ps-4 last:pe-4 sm:first:ps-5 sm:last:pe-5";
  const edge = (i: number) => (pin && i === cols.length - 1 ? "sticky end-0 z-[1] border-s" : "");
  const pct = (l: Line) => rel(l.v[0] ?? 0, l.v[1] ?? 0);
  const open = (l: Line) => (onopen && l.kind === "line" && l.key ? () => onopen(l) : undefined);

  let shut = $state<Record<string, boolean>>({});
  const heads = $derived(lines.flatMap((l) => (l.kind === "head" ? [l.label] : [])));
  const allShut = $derived(heads.length > 0 && heads.every((h) => shut[h]));
  /** the section head each row sits under */
  const under = $derived.by(() => {
    let h = "";
    return lines.map((l) => (l.kind === "head" ? (h = l.label) : h));
  });
</script>

{#if heads.length}
  <div class="flex justify-end px-3 pt-2 print:hidden">
    <Button variant="ghost" size="sm" icon={allShut ? "chevron-down" : "chevron-up"} onclick={() => (shut = allShut ? {} : Object.fromEntries(heads.map((h) => [h, true])))}
      >{allShut ? t("reports.expandAll") : t("reports.collapseAll")}</Button>
  </div>
{/if}

<!-- svelte-ignore a11y_no_noninteractive_tabindex (a scrollable region must be keyboard-focusable to scroll) -->
<div data-ui="table" class="st max-w-full overflow-x-auto overscroll-x-contain" role="region" aria-label={caption} tabindex="0">
  <table class="w-full border-separate border-spacing-0 text-[14px]">
    <caption class="sr-only">{caption}</caption>
    <thead>
      <tr>
        <th scope="col" class="sticky start-0 z-[2] h-9 border-b border-line bg-panel text-start text-[13px] font-normal whitespace-nowrap text-sub {pad}">{first}</th>
        {#each cols as c, i (i)}<th scope="col" class="h-9 border-b border-line text-end text-[13px] font-normal whitespace-nowrap text-sub {pad} {edge(i)}">{c}</th>{/each}
        {#if change}<th scope="col" class="h-9 border-b border-line text-end text-[13px] font-normal whitespace-nowrap text-sub {pad}">{t("reports.change")}</th>{/if}
      </tr>
    </thead>
    <tbody>
      {#each lines as l, r (r)}
        {@const click = open(l)}
        {#if l.kind === "head"}
          <tr class="head">
            <th scope="colgroup" class="sticky start-0 z-[1] h-9 border-b border-line text-start font-medium text-ink {pad}">
              <button
                type="button"
                aria-expanded={!shut[l.label]}
                onclick={() => (shut[l.label] = !shut[l.label])}
                class="-mx-1.5 inline-flex items-center gap-2 rounded-md px-1.5 py-1 text-start outline-none focus-visible:ring-2 focus-visible:ring-accent/50">
                <Icon name="chevron-right" size={13} class="transition-transform {shut[l.label] ? '' : 'rotate-90 rtl:-rotate-90'}" />{l.label}
              </button>
            </th>
            <td colspan={cols.length + (change ? 1 : 0)} class="h-9 border-b border-line {pad}"></td>
          </tr>
        {:else}
          <tr
            class={[
              l.kind,
              click && "cursor-pointer outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent/60",
              l.kind === "line" && shut[under[r]!] && "hidden print:table-row",
            ]}
            tabindex={click ? 0 : undefined}
            onclick={click}
            onkeydown={click && ((e: KeyboardEvent) => (e.key === "Enter" || e.key === " ") && e.target === e.currentTarget && (e.preventDefault(), click()))}>
            <th
              scope="row"
              class={[
                "sticky start-0 z-[1] h-11 max-w-[min(20rem,50vw)] min-w-40 border-b border-line py-2 text-start font-normal [overflow-wrap:break-word] sm:min-w-56",
                pad,
                l.kind === "line" ? "ps-8! sm:ps-10! text-ink-2" : "font-medium text-ink",
                l.warn && "text-warn!",
              ]}>
              {#if userLabels && l.kind === "line" && !l.key?.startsWith("type:")}<bdi>{l.label}</bdi>{:else}{l.label}{/if}
            </th>
            {#each l.v as v, i (i)}
              <td class="h-11 border-b border-line text-end whitespace-nowrap {pad} {edge(i)}">
                {#if l.kind !== "total" && Math.abs(v) < 0.005}<span class="text-faint">—</span>
                {:else}<Money value={v} {currency} class={[l.kind === "line" ? (l.warn ? "text-warn" : "text-ink-2") : "font-medium text-ink", l.kind === "total" && v < -0.005 && "text-bad!"].filter(Boolean).join(" ")} />{/if}
              </td>
            {/each}
            {#if change}
              {@const c = pct(l)}
              <td class="num h-11 border-b border-line text-end whitespace-nowrap text-sub {pad}" dir="ltr">
                {#if c === null || !isFinite(c)}<span class="text-faint">—</span>{:else}{c > 0 ? "+" : c < 0 ? "−" : ""}{Math.abs(c * 100).toFixed(1)}%{/if}
              </td>
            {/if}
          </tr>
        {/if}
      {/each}
    </tbody>
  </table>
</div>

<style>
  /* Sticky label cells need an opaque background; rows tint on hover through it. */
  .st :global(:is(th, td)) {
    background: var(--panel);
  }
  .st :global(tr.head > :is(th, td)) {
    background: var(--side);
  }
  .st :global(tbody tr:not(.head):hover > :is(th, td)) {
    background: linear-gradient(var(--hover), var(--hover)), var(--panel);
  }
  .st :global(tr.total > :is(th, td)) {
    border-top: 1px solid var(--line-strong);
  }
</style>
