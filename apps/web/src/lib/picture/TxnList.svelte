<script lang="ts">
  // The transactions behind the picture: by date, by service or by category. Rows that say little one by one (57 card cashbacks) fold
  // into one line at the top of their month. Pick rows (shift for a range, or a whole fold), change them together, take it back.
  import { SvelteSet } from "svelte/reactivity";
  import { smallRepeats } from "@openbooks/core";
  import { t, lang, locale } from "#lib/i18n.svelte.ts";
  import { S, catLabel, mdy, monthYear, setEntity } from "#lib/stores/books.svelte.ts";
  import { Button, EmptyState, Icon, Money, Segmented, Switch } from "#lib/ui/index.ts";
  import CategorySelect from "#lib/txns/CategorySelect.svelte";
  import More from "#lib/txns/More.svelte";
  import Logo from "./Logo.svelte";
  import { bucketIcon, bucketLabel, choices, COLOR, file, P, remember, rulesFor, serviceName, type Row } from "./picture.svelte.ts";
  import type { MoneySide } from "@openbooks/core";

  let { rows, sideOf, cap = 0 }: { rows: readonly Row[]; sideOf: (bucket: string) => MoneySide; /** show only this many lines, with a link to the rest */ cap?: number } = $props();

  type By = "date" | "service" | "category";
  let by = $state<By>("date");
  try {
    const s = localStorage.getItem("ob-pic-by");
    if (s === "service" || s === "category") by = s;
  } catch {}
  const id = (r: Row) => `${r.entity}/${r.id}`;
  const shortDay = (iso: string) => new Intl.DateTimeFormat(locale(), { month: "short", day: "numeric", timeZone: "UTC" }).format(new Date(iso));
  const total = (rs: readonly Row[]) => rs.reduce((n, r) => n + r.amount, 0);

  // ---------- lines: a single row, or a fold of several ----------
  type Line = { key: string; rows: Row[]; fold: boolean };
  type Section = { key: string; title: string; sub?: string; lines: Line[]; net?: number };
  const newest = $derived(rows.toSorted((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0)));
  const sections = $derived.by((): Section[] => {
    if (by !== "date") {
      const m = new Map<string, Row[]>();
      for (const r of newest) {
        const k = by === "service" ? r.svc.key : r.bucket;
        const g = m.get(k);
        if (g) g.push(r);
        else m.set(k, [r]);
      }
      const lines = [...m].map(([k, rs]): Line => ({ key: k, rows: rs, fold: true })).sort((a, b) => Math.abs(total(b.rows)) - Math.abs(total(a.rows)));
      return [{ key: "all", title: "", lines }];
    }
    const small = smallRepeats(newest, (r) => `${r.svc.key}|${r.bucket}`),
      folded = new Set([...small.values()].flat().map(id));
    const out: Section[] = [];
    let ym = "";
    for (const r of newest) {
      if (r.date.slice(0, 7) !== ym) {
        ym = r.date.slice(0, 7);
        const mine = newest.filter((x) => x.date.startsWith(ym));
        out.push({
          key: ym,
          title: monthYear(ym),
          net: total(mine),
          lines: [...small].filter(([k]) => k.startsWith(ym)).map(([k, rs]) => ({ key: k, rows: rs, fold: true })),
        });
      }
      if (folded.has(id(r))) continue;
      out.at(-1)!.lines.push({ key: id(r), rows: [r], fold: false });
    }
    return out;
  });
  let limit = $state(80);
  const max = $derived(cap || limit);
  const lineCount = $derived(sections.reduce((n, s) => n + s.lines.length, 0));
  const shown = $derived.by(() => {
    let left = max;
    const out: Section[] = [];
    for (const s of sections) {
      if (left <= 0) break;
      out.push({ ...s, lines: s.lines.slice(0, left) });
      left -= s.lines.length;
    }
    return out;
  });
  const open = new SvelteSet<string>();
  const flip = (set: SvelteSet<string>, k: string) => (set.has(k) ? set.delete(k) : set.add(k));

  // ---------- picking ----------
  const sel = new SvelteSet<string>();
  let last = "";
  /** A line of a split gets its category in the split editor, so it is not filed from here. */
  const isSplit = (r: Row) => r.id.includes("~");
  const picked = $derived(rows.filter((r) => sel.has(id(r))));
  const order = $derived(shown.flatMap((s) => s.lines.flatMap((l) => l.rows.map(id))));
  const fixed = $derived(new Set(rows.filter(isSplit).map(id)));
  function pick(all: readonly Row[], e: MouseEvent) {
    const rs = all.filter((r) => !isSplit(r));
    if (!rs.length) return;
    const on = !rs.every((r) => sel.has(id(r))),
      first = id(rs[0]!);
    let ids = rs.map(id);
    if (e.shiftKey && last) {
      const [a, b] = [order.indexOf(last), order.indexOf(first)].sort((x, y) => x - y) as [number, number];
      if (a >= 0) ids = [...order.slice(a, b + 1), ...ids];
    }
    for (const i of ids) if (on && !fixed.has(i)) sel.add(i);
    else sel.delete(i);
    last = first;
  }
  const clear = () => (sel.clear(), (always = false));
  const owners = $derived([...new Set(picked.map((r) => r.entity))]);
  const alike = $derived.by(() => {
    if (!picked.length) return [];
    const ks = new Set(picked.map((r) => r.svc.key));
    return rows.filter((r) => ks.has(r.svc.key) && !isSplit(r));
  });

  // ---------- filing ----------
  let always = $state(false),
    texts = $state<Record<string, string>>({});
  const rules = $derived(always ? rulesFor(picked) : []);
  async function apply(rs: readonly Row[], value: string, withRules = false) {
    const c = choices([...new Set(rs.map((r) => r.entity))]);
    const label = c.groups.flatMap((g) => g.options).find((o) => o.value === value)?.label ?? catLabel(value);
    const map = new Map(withRules ? rules.map((r) => [r.key, (texts[r.key] ?? r.text).trim()] as const).filter(([, v]) => v) : []);
    await file(rs, (e) => c.to(value, e), label, map, (r) => r.svc.key);
    if (withRules || rs.length > 1) clear();
  }
  function askAi() {
    const list = picked.slice(0, 40).map((r) => `${r.entity}/${r.id}: ${r.date} ${r.desc} ${r.nativeAmount} ${r.nativeCurrency} (${r.category})`);
    S.ask = `${t("pic.askAi", { n: picked.length })}\n${list.join("\n")}`;
    S.cmd = true;
  }
  async function details(r: Row) {
    if (r.entity !== S.e) await setEntity(r.entity);
    S.drawer = r.id;
  }
  let barH = $state(0);
  $effect(() => {
    document.documentElement.style.setProperty("--toast-lift", picked.length ? `${barH + 8}px` : "0px");
    return () => document.documentElement.style.removeProperty("--toast-lift");
  });
  const many = $derived((P.flow?.entities.length ?? 0) > 1 && !P.entity);
</script>

{#snippet amount(r: Row)}
  <span title={r.nativeCurrency !== P.flow?.currency ? `≈ ${r.amount.toFixed(2)} ${P.flow?.currency}` : undefined}>
    <Money value={r.nativeAmount} currency={r.nativeCurrency} plus class={r.nativeAmount > 0 ? "text-good" : "text-ink"} />
  </span>
{/snippet}

{#snippet pill(rs: readonly Row[])}
  {@const r = rs[0]!}
  <span style:--c={r.category === "ask" ? "var(--color-warn)" : COLOR[sideOf(r.bucket)]} class="flex max-w-full min-w-0 rounded-full px-2 text-s tint">
    {#if rs.every(isSplit)}<button type="button" class="truncate" onclick={() => void details(r)}>{bucketLabel(r.bucket, r.category)}</button>
    {:else}<CategorySelect value={r.category} text={rs.every((x) => x.bucket === r.bucket) ? bucketLabel(r.bucket, r.category) : t("pic.mixed")} groups={() => choices([...new Set(rs.map((x) => x.entity))]).groups} onchange={(c) => apply(rs.filter((x) => !isSplit(x)), c)} class="!h-6 !mx-0 !px-0 hover:!bg-transparent" />{/if}
  </span>
{/snippet}

{#snippet row(r: Row, inner: boolean)}
  {@const k = id(r)}
  <li class={["rounded-panel transition-colors", sel.has(k) ? "bg-accent/15" : "hover:bg-fill"]}>
    <div class={["flex flex-wrap items-center gap-3 p-2", inner && "ps-8"]}>
      <input type="checkbox" checked={sel.has(k)} disabled={isSplit(r)} onclick={(e) => pick([r], e)} aria-label={t("txns.select", { desc: serviceName(r.svc) })} class="size-4 cursor-pointer accent-accent" />
      <Logo s={r.svc} />
      <button type="button" aria-expanded={open.has(k)} onclick={() => flip(open, k)} class="min-w-0 flex-1 basis-32 rounded text-start">
        <span class="block truncate text-m font-bold text-ink"><bdi>{serviceName(r.svc)}</bdi></span>
        <span class="block truncate text-s text-sub">
          {shortDay(r.date)}{" · "}{#if many}{r.flag}{" "}{/if}<bdi>{r.account}</bdi>{#if r.svc.via}{" · "}{t("pic.via", { name: r.svc.via })}{/if}
        </span>
      </button>
      <span class="text-end">{@render amount(r)}</span>
      <span class="-mt-2 flex basis-full ps-18 sm:mt-0 sm:w-44 sm:basis-auto sm:ps-0">{@render pill([r])}</span>
    </div>
    {#if open.has(k)}
      <div class="flex flex-wrap items-center gap-x-4 gap-y-1 ps-8 pe-2 pb-2 text-s text-sub">
        <span class="min-w-0 [overflow-wrap:anywhere]"><bdi class="text-ink">{r.desc}</bdi></span>
        <span><bdi>{r.account}</bdi> · {mdy(r.date)}</span>
        {#if r.nativeCurrency !== P.flow?.currency}<span>≈ <Money value={r.amount} currency={P.flow?.currency ?? "USD"} /></span>{/if}
        <Button size="sm" variant="ghost" icon="edit" onclick={() => void details(r)}>{t("pic.details")}</Button>
      </div>
    {/if}
  </li>
{/snippet}

<div class="flex flex-wrap items-center gap-3">
  <h2 class="min-w-0 flex-1 text-l font-bold">{t("nav.transactions")} <span class="num text-m font-normal text-sub">{rows.length}</span></h2>
  <Segmented
    label={t("pic.groupBy")}
    value={by}
    onchange={(k) => {
      by = k as By;
      remember("ob-pic-by", k);
      limit = 80;
    }}
    items={[
      { key: "date", label: t("pic.byDate") },
      { key: "service", label: t("pic.byService") },
      { key: "category", label: t("pic.byCategory") },
    ]} />
</div>

{#if rows.length}
  {#each shown as s (s.key)}
    {#if s.title}
      <h3 class="flex items-baseline justify-between px-2 pt-6 pb-1 font-bold">
        <span>{s.title}</span>
        {#if s.net !== undefined}<span class="text-m font-bold text-sub"><Money value={s.net} currency={P.flow?.currency ?? "USD"} cents={false} plus /></span>{/if}
      </h3>
    {/if}
    <ul>
      {#each s.lines as l (l.key)}
        {#if l.fold && l.rows.length > 1}
          {@const r = l.rows[0]!}
          {@const on = l.rows.filter((x) => sel.has(id(x))).length}
          {@const name = by === "category" ? bucketLabel(r.bucket, r.category) : serviceName(r.svc)}
          <li class={["rounded-panel transition-colors", on === l.rows.length ? "bg-accent/15" : "hover:bg-fill"]}>
            <div class="flex flex-wrap items-center gap-3 p-2">
              <input type="checkbox" checked={on === l.rows.length} indeterminate={on > 0 && on < l.rows.length} onclick={(e) => pick(l.rows, e)} aria-label={t("txns.select", { desc: name })} class="size-4 cursor-pointer accent-accent" />
              {#if by === "category"}
                <span class="grid size-8 place-items-center rounded tint" style:--c={COLOR[sideOf(r.bucket)]}><Icon name={bucketIcon(r.bucket)} /></span>
              {:else}<Logo s={r.svc} />{/if}
              <button type="button" aria-expanded={open.has(l.key)} onclick={() => flip(open, l.key)} class="flex min-w-0 flex-1 basis-32 items-center gap-2 rounded text-start">
                <span class="min-w-0">
                  <span class="block truncate text-m font-bold text-ink"><bdi>{name}</bdi></span>
                  <span class="block truncate text-s text-sub">{t("common.transactions", { n: l.rows.length })}</span>
                </span>
                <Icon name="chevron-down" class={["text-sub transition-transform", open.has(l.key) && "rotate-180"].filter(Boolean).join(" ")} />
              </button>
              <span class="text-end"><Money value={total(l.rows)} currency={P.flow?.currency ?? "USD"} plus class={total(l.rows) > 0 ? "text-good" : "text-ink"} /></span>
              <span class="-mt-2 flex basis-full ps-18 sm:mt-0 sm:w-44 sm:basis-auto sm:ps-0">{#if by !== "category"}{@render pill(l.rows)}{/if}</span>
            </div>
            {#if open.has(l.key)}<ul class="pb-1">{#each l.rows as x (id(x))}{@render row(x, true)}{/each}</ul>{/if}
          </li>
        {:else}{@render row(l.rows[0]!, false)}{/if}
      {/each}
    </ul>
  {/each}
  {#if cap && lineCount > cap}
    <div class="pt-3 text-center"><Button variant="ghost" href="/transactions">{t("pic.seeAll", { n: rows.length })}</Button></div>
  {:else if !cap}<More shown={Math.min(limit, lineCount)} total={lineCount} onmore={() => (limit += 80)} />{/if}
{:else}
  <EmptyState icon="search" title={t("txns.empty")} text={t("pic.empty")} compact />
{/if}

{#if picked.length}
  <div
    bind:clientHeight={barH}
    role="region"
    aria-label={t("txns.bulk")}
    class="pop fixed inset-x-0 bottom-4 z-30 mx-auto w-fit p-2 md:ms-auto">
    {#if always}
      <div class="grid max-h-52 gap-2 overflow-y-auto px-3 pt-2 pb-2">
                {#each rules as r (r.key)}
          <label class="flex flex-wrap items-center gap-2 text-m">
            <Logo s={r.service}  />
            <input dir="auto" value={texts[r.key] ?? r.text} oninput={(e) => (texts[r.key] = e.currentTarget.value)} aria-label={t("pic.alwaysText", { name: serviceName(r.service) })} class="h-8 w-56 min-w-0 flex-1 rounded-full bg-fill px-3 text-ink" />
            {#if texts[r.key] === undefined}<span class="num text-sub">{t("pic.reach", { n: r.reach })}</span>{/if}
          </label>
        {/each}
      </div>
    {/if}
    <div class="flex flex-wrap items-center gap-x-3 gap-y-2 ps-3">
      <span class="font-bold whitespace-nowrap text-ink">{t("txns.selected", { n: picked.length })}</span>
      <span class="text-sub"><Money value={total(picked)} currency={P.flow?.currency ?? "USD"} plus /></span>
      <CategorySelect value="" variant="pill" placeholder={t("pic.change")} label={t("pic.change")} groups={() => choices(owners).groups} onchange={(c) => apply(picked, c, always)} class="!bg-accent !px-4 !text-panel" />
      <Switch label={t("pic.always")} bind:checked={always} />
      {#if alike.length > picked.length}<Button size="sm" onclick={() => alike.forEach((r) => sel.add(id(r)))}>{t("txns.selectSimilar", { n: alike.length })}</Button>{/if}
      <Button size="sm" icon="sparkle" onclick={askAi}>{t("cmd.askChip")}</Button>
      <Button size="sm" variant="ghost" onclick={clear}>{t("txns.clear")}</Button>
    </div>
  </div>
{/if}
