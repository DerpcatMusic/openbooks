<script lang="ts">
  // A tag as a toggle pill (aria-pressed): the drawer's tag picker and the rule editor's "add tags" row. Colour = a chart series token.
  let { name, color, on, onclick }: { name: string; color?: string | undefined; on: boolean; onclick: () => void } = $props();
</script>

<button
  type="button"
  aria-pressed={on}
  {onclick}
  class="inline-flex h-8 items-center gap-2 rounded-full border px-3 text-m whitespace-nowrap {on
    ? 'border-accent bg-accent/15 text-ink'
    : 'border-line text-ink hover:border-line'}">
  {#if color}<span class="size-2 rounded-full" style:background="var(--color-{color})"></span>{/if}<span dir="auto">{name}</span>
</button>
