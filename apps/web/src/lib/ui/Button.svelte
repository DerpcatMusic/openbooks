<script lang="ts">
  // Pill button (or link with `href`). The label never truncates: the button sizes to its content and, only if that is wider
  // than its container, wraps onto a second line instead of overflowing. 
  import type { Snippet } from "svelte";
  import type { HTMLButtonAttributes } from "svelte/elements";
  import Icon from "./Icon.svelte";
  import { url } from "#lib/nav.ts";
  import type { IconName } from "./icons.ts";
  import { variants, type Variant } from "./styles.ts";

  type Props = HTMLButtonAttributes & {
    variant?: Variant;
    size?: "sm" | "md";
    icon?: IconName;
    iconEnd?: IconName;
    href?: string;
    target?: string;
    loading?: boolean;
    children?: Snippet;
  };
  let { variant = "secondary", size = "md", icon, iconEnd, href, target, loading = false, disabled = false, type = "button", class: cls = "", children, ...rest }: Props = $props();

  const sizes = { sm: "min-h-6 px-3 text-s", md: "min-h-8 px-4 text-m" };
  const c = $derived([
    "inline-flex max-w-full shrink-0 items-center justify-center gap-2 rounded-full py-1 text-center text-balance transition-colors [overflow-wrap:anywhere]",
    "disabled:pointer-events-none disabled:opacity-40 aria-disabled:pointer-events-none aria-disabled:opacity-40",
    sizes[size],
    variants[variant],
    cls,
  ]);
</script>

{#snippet inner()}
  {#if loading}
    <svg class="size-[1em] shrink-0 animate-spin motion-reduce:animate-none" viewBox="0 0 24 24" fill="none" aria-hidden="true"
      ><circle cx="12" cy="12" r="9" stroke="currentColor" stroke-opacity=".25" stroke-width="3" /><path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" stroke-width="3" stroke-linecap="round" /></svg
    >
  {:else if icon}<Icon name={icon} />{/if}
  {#if children}<span class="min-w-0">{@render children()}</span>{/if}
  {#if iconEnd}<Icon name={iconEnd} class="opacity-70" />{/if}
{/snippet}

{#if href}
  <a data-ui="button" href={url(href)} {target} class={c} aria-disabled={disabled || undefined} {...rest as Record<string, unknown>}>{@render inner()}</a>
{:else}
  <button data-ui="button" {type} disabled={disabled || loading} aria-busy={loading || undefined} class={c} {...rest}>{@render inner()}</button>
{/if}
