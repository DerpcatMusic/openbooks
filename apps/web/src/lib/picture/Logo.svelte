<script lang="ts">
  // A service's own logo on a tile, from the logos bundled with the app (no request leaves this computer). Without one: the first
  // letter in the service's colour, or a person's initial on a round tile.
  import type { Service } from "@openbooks/core";
  import { BRANDS } from "#lib/brands.gen.ts";
  let { s, size = 32 }: { s: Service; size?: number } = $props();
  const brand = $derived(s.logo ? BRANDS[s.logo] : undefined);
  const hue = $derived([...s.key].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7));
  // near-black and near-white brand colours vanish on a dark or light tile: those logos take the text colour
  const plain = $derived.by(() => {
    if (!brand) return false;
    const [r, g, b] = [0, 2, 4].map((i) => Number.parseInt(brand[0].slice(i, i + 2), 16)) as [number, number, number];
    const l = 0.299 * r + 0.587 * g + 0.114 * b;
    return l < 60 || l > 225;
  });
  const letter = $derived(([...s.name.replace(/^[^\p{L}\p{N}]+/u, "")][0] ?? "?").toUpperCase());
</script>

{#if brand}
  <span class="grid shrink-0 place-items-center rounded bg-panel ring-1 ring-line" style:width="{size}px" style:height="{size}px" aria-hidden="true">
    <svg viewBox="0 0 24 24" width={size * 0.58} height={size * 0.58} fill={plain ? "var(--color-ink)" : `#${brand[0]}`} fill-rule={brand[2] ? "evenodd" : undefined}><path d={brand[1]} /></svg>
  </span>
{:else}
  <span
    class="grid shrink-0 place-items-center font-bold text-panel {s.kind === 'person' ? 'rounded-full' : 'rounded'}"
    style:width="{size}px"
    style:height="{size}px"
    style:font-size="{size * 0.42}px"
    style:background={s.hex ? `#${s.hex}` : `hsl(${hue} 42% 42%)`}
    aria-hidden="true">{letter}</span>
{/if}
