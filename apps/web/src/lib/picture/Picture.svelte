<script lang="ts">
  // The whole money picture on one page. Everything filters everything: pick a month, a category or a business and the headline, the
  // chart, the categories and the rows all follow. `home` leads with the picture; Transactions leads with the rows.
  import type { Snippet } from "svelte";
  import { group, isIn, pictureBucket, SIDES, type MoneySide } from "@openbooks/core";
  import { t } from "#lib/i18n.svelte.ts";
  import { S, catLabel, monthYear, typeLabel } from "#lib/stores/books.svelte.ts";
  import { Badge, Button, Icon, Money, Search, Segmented, Select, Skeleton } from "#lib/ui/index.ts";
  import { moneyText } from "#lib/ui/money.ts";
  import { scramble } from "#lib/privacy.svelte.ts";
  import FlowCard from "#lib/home/FlowCard.svelte";
  import CategoryRows from "./CategoryRows.svelte";
  import MonthBars from "./MonthBars.svelte";
  import TxnList from "./TxnList.svelte";
  import { bucketLabel, clearFilters, COLOR, currency, loadPicture, monthsOf, P, pictureOf, remember, rowsOf } from "./picture.svelte.ts";

  let { home = false, notes }: { home?: boolean; /** what needs you, between the picture and the rows */ notes?: Snippet } = $props();

  const cur = $derived(currency());
  $effect(() => {
    void S.v;
    void S.rev;
    void loadPicture(S.year, cur);
  });
  let chart = $state<"months" | "flow">("months");
  try {
    if (localStorage.getItem("ob-pic-chart") === "flow") chart = "flow";
  } catch {}

  const flow = $derived(P.flow);
  const shownCur = $derived(flow?.currency ?? cur);
  const year = $derived(flow ? +flow.from.slice(0, 4) : S.year);
  const months = $derived(monthsOf(year));
  const all = $derived(rowsOf(flow, P.entity));
  const whole = $derived(pictureOf(all, months));
  const seen = $derived(P.month ? pictureOf(all, [P.month]) : whole);
  // a category keeps the colour it has over the year, also in a month where its sign flips
  const sides = $derived(new Map(whole.buckets.map((b) => [b.id, b.side])));
  const sideOf = (b: string): MoneySide => sides.get(b) ?? "cost";
  const money = $derived.by(() => {
    const at = P.month ? whole.months.find((m) => m.ym === P.month) : undefined,
      s = at ?? whole.sides;
    return { ...Object.fromEntries(SIDES.map((k) => [k, s[k]])), in: s.earn + s.gain, out: s.cost + s.spend } as Record<MoneySide | "in" | "out", number>;
  });
  const buckets = $derived(seen.buckets.map((b) => ({ ...b, side: sideOf(b.id) })).sort((a, b) => SIDES.indexOf(a.side) - SIDES.indexOf(b.side) || Math.abs(b.total) - Math.abs(a.total)));
  const say = (n: number) => moneyText(scramble(n), shownCur, false);
  const net = $derived(money.in - money.out);
  const hay = (r: (typeof all)[number]) => `${r.svc.name} ${r.svc.he ?? ""} ${r.desc} ${r.who ?? ""} ${bucketLabel(r.bucket, r.category)} ${r.nativeAmount} ${r.account}`.toLowerCase();
  const rows = $derived.by(() => {
    const q = P.q.trim().toLowerCase();
    return all.filter(
      (r) =>
        (!P.month || r.date.startsWith(P.month)) &&
        (!P.bucket || r.bucket === P.bucket) &&
        (!P.service || r.svc.key === P.service) &&
        (!P.account || r.account === P.account) &&
        (!P.cat || r.category === P.cat || `type:${group(r.category)}` === P.cat) &&
        (!q || hay(r).includes(q)),
    );
  });
  // the highway for what is on screen: one business or all, the year or the month
  const part = $derived.by(() => {
    if (!flow) return null;
    const last = P.month ? new Date(Date.UTC(+P.month.slice(0, 4), +P.month.slice(5), 0)).toISOString().slice(0, 10) : flow.to;
    return {
      ...flow,
      from: P.month ? `${P.month}-01` : flow.from,
      to: last,
      entities: flow.entities.filter((e) => !P.entity || e.id === P.entity),
      txns: flow.txns.filter((x) => (!P.entity || x.entity === P.entity) && (!P.month || x.date.startsWith(P.month))),
    };
  });
  // the highway in the same categories and colours as everything else here
  const lanes = {
    of: (r: { category: string; amount: number }) => pictureBucket(r),
    isIn: (b: string) => isIn(sideOf(b)),
    label: (b: string) => bucketLabel(b, whole.buckets.find((x) => x.id === b)?.categories[0]),
    color: (b: string) => COLOR[sideOf(b)],
    max: 9,
  };
  const chips = $derived(
    (
      [
        ["month", P.month && monthYear(P.month)],
        ["bucket", P.bucket && bucketLabel(P.bucket, whole.buckets.find((b) => b.id === P.bucket)?.categories[0])],
        ["cat", P.cat && (P.cat.startsWith("type:") ? typeLabel(P.cat.slice(5)) : catLabel(P.cat))],
        ["account", P.account],
        ["service", P.service && (all.find((r) => r.svc.key === P.service)?.svc.name ?? P.service)],
      ] as const
    ).filter((c) => c[1]),
  );
  const years = $derived((S.data?.years ?? [S.year]).toReversed().map((y) => ({ value: String(y), label: String(y) })));
  const pickMonth = (ym: string) => (P.month = P.month === ym ? "" : ym);
  const pickBucket = (id: string) => ((P.cat = ""), (P.bucket = P.bucket === id ? "" : id));
</script>

<div class="page space-y-6">
  <div class="flex flex-wrap items-center gap-2">
    {#if (flow?.entities.length ?? 0) > 1}
      <Segmented label={t("pic.scope")} value={P.entity} onchange={(k) => (P.entity = k)} items={[{ key: "", label: t("pic.everything") }, ...flow!.entities.map((e) => ({ key: e.id, label: `${e.flag} ${e.name}` }))]} />
    {/if}
    <span class="flex-1"></span>
    <Select variant="pill" icon="calendar" label={t("txn34.year")} value={String(S.year)} options={years} onchange={(v) => ((S.year = +v), (P.month = ""))} />
    <Segmented
      label={t("pic.currency")}
      value={cur}
      onchange={(k) => {
        P.currency = k;
        remember("ob-pic-cur", k);
      }}
      items={[...new Set([...(S.data?.entities ?? []).map((e) => e.currency ?? "USD"), cur])].map((c) => ({ key: c, label: c }))} />
  </div>

  {#if !flow}
    <div class="grid gap-4"><Skeleton class="h-10 w-2/3" /><Skeleton class="h-52" /><Skeleton class="h-40" /></div>
  {:else}
    <div class="flex flex-wrap items-center gap-x-6 gap-y-2">
      <h1 class="display flex flex-wrap items-center gap-x-6" aria-label={t("pic.headline", { in: say(money.in), out: say(money.out) })}>
        <span class="flex items-center gap-1"><Icon name="arrow-down-left" class="text-good" /><Money value={money.in} currency={shownCur} cents={false} /></span>
        <span class="flex items-center gap-1"><Icon name="arrow-up-right" class="text-pink" /><Money value={money.out} currency={shownCur} cents={false} /></span>
      </h1>
      <Badge tone={net < 0 ? "bad" : "good"}><Money value={net} currency={shownCur} cents={false} plus /></Badge>
      {#if home}
        <Segmented
          class="ms-auto"
          label={t("pic.chart")}
          value={chart}
          onchange={(k) => {
            chart = k as "months" | "flow";
            remember("ob-pic-chart", k);
          }}
          items={[
            { key: "months", title: t("pic.byMonth"), icon: "report" },
            { key: "flow", title: t("pic.highway"), icon: "arrow" },
          ]} />
      {/if}
    </div>

    {#if home && chart === "flow"}
      <FlowCard ts={[]} currency={shownCur} from={part!.from} to={part!.to} prefetchedMerged={part} lockedScope="all" hideTitle height={420} buckets={lanes} onpick={pickBucket} />
    {:else}<MonthBars months={whole.months} currency={shownCur} value={P.month} onpick={pickMonth} tall={home} />{/if}

    <dl class="tiles">
      {#each SIDES as s (s)}
        <div class="panel px-4 py-3">
          <dt class="flex items-center gap-2 text-s text-sub"><span class="size-2 rounded-full" style:background={COLOR[s]}></span>{t(`pic.side.${s}`)}</dt>
          <dd class="text-l font-bold"><Money value={money[s]} currency={shownCur} cents={false} /></dd>
        </div>
      {/each}
    </dl>
    {#if flow.missing.length}<p class="text-s text-warn">{t("pic.noRate", { n: flow.missing.length })}</p>{/if}

    {@render notes?.()}

    {#if home}
      <CategoryRows {buckets} year={whole.buckets} currency={shownCur} value={P.bucket} month={P.month ? months.indexOf(P.month) : -1} onpick={pickBucket} />
    {/if}

    <section>
      <div class="mb-4 flex flex-wrap items-center gap-2 empty:hidden">
        {#if !home}<Search bind:value={P.q} label={t("pic.search")} class="min-w-48 flex-1 sm:max-w-text" />
          <Select
            variant="pill"
            icon="filter"
            label={t("pic.categories")}
            value={P.bucket}
            groups={[{ label: "", options: [{ value: "", label: t("pic.allCategories") }] }, ...SIDES.map((s) => ({ label: t(`pic.side.${s}`), options: whole.buckets.filter((b) => b.side === s).map((b) => ({ value: b.id, label: bucketLabel(b.id, b.categories[0]) })) })).filter((g) => g.options.length)]}
            onchange={(v) => ((P.cat = ""), (P.bucket = v))} />
        {/if}
        {#each chips as [k, label] (k)}
          <button type="button" onclick={() => (P[k] = "")} class="inline-flex min-h-8 items-center gap-1 rounded-full bg-ink px-3 text-m text-bg hover:opacity-70"><bdi>{label}</bdi><Icon name="x" /></button>
        {/each}
        {#if chips.length > 1}<Button size="sm" variant="ghost" onclick={clearFilters}>{t("txns.filtersClear")}</Button>{/if}
        {#if !home}<Button size="sm" variant="ghost" icon="list" href="/ledger" class="ms-auto">{t("pic.ledger")}</Button>{/if}
      </div>
      <TxnList {rows} {sideOf} cap={home && !chips.length ? 14 : 0} />
    </section>
  {/if}
</div>
