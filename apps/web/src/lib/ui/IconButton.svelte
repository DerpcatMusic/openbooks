<script lang="ts">
  // Icon-only button: a round target.
  // `label` is required: it becomes aria-label and the hover title. `pressed` makes it a toggle (aria-pressed).
  import type { HTMLButtonAttributes } from "svelte/elements";
  import Icon from "./Icon.svelte";
  import type { IconName } from "./icons.ts";
  import { variants, type Variant } from "./styles.ts";

  type Props = Omit<HTMLButtonAttributes, "children"> & {
    icon: IconName;
    label: string;
    variant?: Variant;
    size?: "sm" | "md";
    pressed?: boolean;
    href?: string;
  };
  let { icon, label, variant = "ghost", size = "md", pressed, href, type = "button", class: cls = "", ...rest }: Props = $props();
  const c = $derived([
    "inline-grid shrink-0 place-items-center overflow-hidden rounded-full transition-colors disabled:pointer-events-none disabled:opacity-40",
    size === "sm" ? "size-6 text-s" : "size-8 text-m",
    pressed ? "bg-accent/15 text-accent" : variants[variant],
    cls,
  ]);
</script>

{#if href}
  <a data-ui="icon-button" {href} class={c} aria-label={label} title={label} {...rest as Record<string, unknown>}><Icon name={icon} /></a>
{:else}
  <button data-ui="icon-button" {type} class={c} aria-label={label} title={label} aria-pressed={pressed} {...rest}><Icon name={icon} /></button>
{/if}
