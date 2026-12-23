<script lang="ts">
  // Raised surface (.panel). Optional header: title (h2 by default), description, actions at the end; the header row wraps
  // on narrow screens so actions drop under the title instead of squeezing it. `flush` removes body padding (tables, lists).
  import type { Snippet } from "svelte";
  import Icon from "./Icon.svelte";
  import type { IconName } from "./icons.ts";
  let {
    title,
    icon,
    description,
    level = 2,
    flush = false,
    class: cls = "",
    actions,
    children,
  }: { title?: string; icon?: IconName; description?: string; level?: 2 | 3; flush?: boolean; class?: string; actions?: Snippet; children: Snippet } = $props();
</script>

<section data-ui="card" class={["panel min-w-0", cls]}>
  {#if title || actions}
    <div class="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 pt-4 sm:px-4 {flush ? 'pb-3' : ''}">
      <div class="min-w-0 flex-1 basis-48">
        {#if title}<svelte:element this={`h${level}`} class="flex items-center gap-2 font-bold [overflow-wrap:anywhere]">{#if icon}<Icon name={icon} class="text-sub" />{/if}{title}</svelte:element>{/if}
        {#if description}<p class="text-m text-sub">{description}</p>{/if}
      </div>
      {#if actions}<div class="flex flex-wrap items-center gap-2">{@render actions()}</div>{/if}
    </div>
  {/if}
  <div class={flush ? "" : "p-4 sm:p-4"}>{@render children()}</div>
</section>
