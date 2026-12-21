<script lang="ts">
  // Spectrum-2 SVG line/area chart with outside left Y-axis ticks, auto-thinned X-axis ticks (max 6),
  // optional horizontal dashed threshold line, optional secondary series, and hover crosshair tooltip.
  import { axis } from "../privacy.svelte.ts";
  import Money from "./Money.svelte";
  export interface LinePoint {
    label: string;
    v: number;
    sub?: string;
  }
  let {
    points,
    label,
    currency = "USD",
    color = "var(--color-s1)",
    height = 200,
    valueLabel = "",
    threshold = null,
    secondary = null,
    area = true,
  }: {
    points: LinePoint[];
    label: string;
    currency?: string;
    color?: string;
    height?: number;
    valueLabel?: string;
    threshold?: { value: number; label: string; color?: string } | null;
    secondary?: { label: string; color?: string; values: number[]; dashed?: boolean } | null;
    area?: boolean;
  } = $props();

  const uid = $props.id();
  const padL = 56,
    padR = 14,
    padT = 14,
    padB = 28;
  let w = $state(480),
    hover = $state(-1);

  const plotW = $derived(Math.max(1, w - padL - padR)),
    plotH = $derived(Math.max(1, height - padT - padB));
  const secColor = $derived(secondary?.color ?? "var(--color-s2)");
  const allVals = $derived([...points.map((p) => p.v), ...(secondary?.values ?? []), ...(threshold ? [threshold.value] : [])]);
  const rawMin = $derived(allVals.length ? Math.min(0, ...allVals) : 0),
    rawMax = $derived(allVals.length ? Math.max(0, ...allVals) : 1);
  const step = $derived.by(() => {
    const raw = (rawMax - rawMin || 1) / 4,
      p = 10 ** Math.floor(Math.log10(raw || 1));
    return Math.max(1, [1, 2, 2.5, 5, 10].map((m) => m * p).find((s) => s >= raw) ?? raw);
  });
  const top = $derived(Math.ceil((rawMax === rawMin ? rawMin + 1 : rawMax) / step) * step),
    bottom = $derived(Math.floor(rawMin / step) * step);
  const ticks = $derived(Array.from({ length: Math.round((top - bottom) / step) + 1 }, (_, i) => bottom + i * step));
  const X = (i: number) => padL + (points.length < 2 ? plotW / 2 : (i / (points.length - 1)) * plotW);
  const Y = (v: number) => padT + plotH - ((v - bottom) / (top - bottom || 1)) * plotH;
  const xStep = $derived(Math.max(1, Math.ceil((points.length - 1) / 5)));
  const showX = (i: number) =>
    points.length <= 6 || i === 0 || i === points.length - 1 || (i % xStep === 0 && points.length - 1 - i >= xStep * 0.6);
  const short = (v: number) => ((v = axis(v)), Math.abs(v) >= 1e6 ? `${+(v / 1e6).toFixed(1)}M` : Math.abs(v) >= 1000 ? `${+(v / 1000).toFixed(1)}k` : `${Math.round(v)}`);
  const pathOf = (vs: number[]) => vs.map((v, i) => `${i ? "L" : "M"}${X(i)},${Y(v)}`).join(" ");
  const dMain = $derived(pathOf(points.map((p) => p.v)));
  const dSec = $derived(secondary ? pathOf(secondary.values.slice(0, points.length)) : "");
  const baseY = $derived(Y(Math.max(bottom, Math.min(top, 0))));
  const move = (e: MouseEvent) => {
    if (!points.length) return;
    if (points.length === 1) return void (hover = 0);
    const r = (e.currentTarget as Element).getBoundingClientRect();
    hover = Math.max(0, Math.min(points.length - 1, Math.round(((e.clientX - r.left - padL) / plotW) * (points.length - 1))));
  };
  const hp = $derived(points[hover]);
  const tipW = $derived(Math.min(220, w));
</script>

<div data-ui="threshold-line" class="relative min-w-0" bind:clientWidth={w} onmouseleave={() => (hover = -1)} role="figure" aria-label={label}>
  <svg width={w} {height} class="block overflow-visible" direction="ltr" onmousemove={move} aria-hidden="true">
    {#if area}
      <defs>
        <linearGradient id="tl{uid}" x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stop-color={color} stop-opacity="0.22" /><stop offset="1" stop-color={color} stop-opacity="0" />
        </linearGradient>
      </defs>
    {/if}
    {#each ticks as tk (tk)}
      <line x1={padL} x2={w - padR} y1={Y(tk)} y2={Y(tk)} stroke="var(--color-line)" stroke-dasharray={tk === 0 ? "" : "2 3"} />
      <text x={padL - 8} y={Y(tk) + 4} text-anchor="end" class="num fill-faint text-[11px]">{short(tk)}</text>
    {/each}
    {#if threshold}
      {@const ty = Y(threshold.value)}
      <line x1={padL} x2={w - padR} y1={ty} y2={ty} stroke={threshold.color ?? "var(--color-line-strong)"} stroke-dasharray="4 4" stroke-width="1.25" />
      <text x={w - padR - 4} y={ty < padT + 14 ? ty + 12 : ty - 5} text-anchor="end" class="num text-[11px]" fill={threshold.color ?? "var(--color-sub)"}>{threshold.label}</text>
    {/if}
    {#if points.length}
      {#if area && points.length > 1}<path d="{dMain} L{X(points.length - 1)},{baseY} L{X(0)},{baseY} Z" fill="url(#tl{uid})" />{/if}
      {#if secondary && dSec}<path d={dSec} fill="none" stroke={secColor} stroke-width="1.75" stroke-dasharray={secondary.dashed ? "4 3" : undefined} stroke-linejoin="round" />{/if}
      {#if points.length > 1}<path d={dMain} fill="none" stroke={color} stroke-width="2" stroke-linejoin="round" />{/if}
      {#if points.length === 1}<circle cx={X(0)} cy={Y(points[0]!.v)} r="4" fill="var(--color-panel)" stroke={color} stroke-width="2" />{/if}
      {#each points as pt, i (`${i}-${pt.label}`)}
        {#if showX(i)}<text x={X(i)} y={height - 8} text-anchor={points.length === 1 ? "middle" : i === 0 ? "start" : i === points.length - 1 ? "end" : "middle"} class={["pointer-events-none text-[11px]", hover === i ? "fill-ink" : "fill-faint"]}>{pt.label}</text>{/if}
      {/each}
      {#if hp}
        <line x1={X(hover)} x2={X(hover)} y1={padT} y2={padT + plotH} stroke="var(--color-line-strong)" />
        {#if secondary && secondary.values[hover] !== undefined}<circle cx={X(hover)} cy={Y(secondary.values[hover]!)} r="3.5" fill="var(--color-panel)" stroke={secColor} stroke-width="2" />{/if}
        <circle cx={X(hover)} cy={Y(hp.v)} r="4" fill="var(--color-panel)" stroke={color} stroke-width="2" />
      {/if}
    {/if}
  </svg>
  {#if hp}
    {@const cx = X(hover)}
    {@const tipLeft = cx + 12 + tipW <= w ? cx + 12 : Math.max(padL, cx - 12 - tipW)}
    <div class="pointer-events-none absolute top-2 z-20 rounded-xl border border-line-strong bg-panel/96 px-3 py-2 text-[12px] shadow-[var(--shadow)] backdrop-blur" style:width="{tipW}px" style:left="{tipLeft}px">
      <div class="mb-1 text-sub" dir="auto">{hp.sub ?? hp.label}</div>
      <div class="flex items-center justify-between gap-2">
        <span class="flex items-center gap-1.5 text-ink-2"><span class="size-2 rounded-full" style:background={color}></span>{valueLabel || label}</span>
        <Money value={hp.v} {currency} class="text-ink" />
      </div>
      {#if secondary && secondary.values[hover] !== undefined}
        <div class="mt-0.5 flex items-center justify-between gap-2">
          <span class="flex items-center gap-1.5 text-ink-2"><span class="size-2 rounded-full" style:background={secColor}></span>{secondary.label}</span>
          <Money value={secondary.values[hover]!} {currency} class="text-ink" />
        </div>
      {/if}
    </div>
  {/if}
  {#if secondary}
    <div class="mt-2 flex flex-wrap gap-3 text-[12px] text-sub ltr:ps-14">
      <span class="inline-flex items-center gap-1.5"><span class="inline-block h-[2px] w-3 rounded-full" style:background={color}></span>{valueLabel || label}</span>
      <span class="inline-flex items-center gap-1.5"><span class="inline-block h-[2px] w-3 rounded-full" style:background={secColor}></span>{secondary.label}</span>
    </div>
  {/if}
</div>
