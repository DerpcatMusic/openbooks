<script lang="ts">
  // Stroke icon. Decorative (aria-hidden) unless `label` is given. As big as the text around it.
  import { FLIP, ICONS, type IconName } from "./icons.ts";
  let { name, label, class: cls = "" }: { name: IconName; label?: string; class?: string } = $props();
</script>

<svg
  viewBox="0 0 24 24"
  fill="none"
  stroke="currentColor"
  stroke-width="1.6"
  stroke-linecap="round"
  stroke-linejoin="round"
  class={["icon", FLIP.has(name) && "rtl:-scale-x-100", cls]}
  role={label ? "img" : undefined}
  aria-label={label}
  aria-hidden={label ? undefined : "true"}><path d={ICONS[name]} /></svg>
