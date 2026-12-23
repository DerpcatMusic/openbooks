<script lang="ts">
  // Pill search field for toolbars. Bind `value`. `label` is the accessible name (and the placeholder by default).
  import { t } from "../i18n.svelte.ts";
  import Icon from "./Icon.svelte";
  let { value = $bindable(""), label, placeholder, class: cls = "" }: { value?: string; label: string; placeholder?: string; class?: string } = $props();
</script>

<div data-ui="search" class={["flex h-8 min-w-0 items-center gap-2 rounded-full bg-fill px-3 text-sub field", cls]}>
  <Icon name="search" />
  <input
    type="search"
    bind:value
    placeholder={placeholder ?? label}
    aria-label={label}
    dir="auto"
    class="ui-align w-full min-w-0 bg-transparent text-m text-ink placeholder:text-sub [&::-webkit-search-cancel-button]:hidden" />
  {#if value}
    <button type="button" onclick={() => (value = "")} aria-label={t("common.clearSearch")} class={["grid size-5 shrink-0 place-items-center rounded-full hover:text-ink"]}
      ><Icon name="x" /></button>
  {/if}
</div>
