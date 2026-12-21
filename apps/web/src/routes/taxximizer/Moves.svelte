<script lang="ts">
  // Ranked Spectrum-2 wealth & tax moves feed (@openbooks/country-il MOVES) with live calculators.
  // Every move from packages/countries/il/src/moves.ts stays accessible; highest annual impact ranks first.
  import { MOVES, runMove, type IlRates, type Move, type PlanInput } from "@openbooks/country-il";
  import { t, lang } from "#lib/i18n.svelte.ts";
  import { moneyText } from "#lib/ui/money.ts";
  import { Badge, Button, Card, Icon, Input, Segmented } from "#lib/ui/index.ts";

  let { base, T, fx }: { base: PlanInput; T: IlRates; fx: number | null } = $props();

  type Bucket = "all" | "cross-border" | "deduction" | "wrapper" | "entity";
  const BUCKET_MAP: Record<Move["cat"], Exclude<Bucket, "all">> = {
    "cross-border": "cross-border",
    deduction: "deduction",
    trip: "deduction",
    wrapper: "wrapper",
    investment: "wrapper",
    borrow: "wrapper",
    entity: "entity",
    timing: "entity",
    charity: "entity",
    family: "entity",
  };
  const CONF_RANK: Record<Move["confidence"], number> = { high: 0, medium: 1, low: 2 };
  const INITIAL_LIMIT = 12;

  let vals = $state<Record<string, Record<string, number>>>({});
  let open = $state<string | null>(null);
  let bucket = $state<Bucket>("all");
  let showAll = $state(false);

  const ils = (n: number) => moneyText(n, "ILS", false);
  const res = (m: Move) => runMove(m, vals[m.id] ?? {}, { base, T, fx });
  const set = (m: Move, key: string, v: string) => (vals[m.id] = { ...vals[m.id], [key]: v === "" ? NaN : +v });
  const shown = (m: Move, key: string) => vals[m.id]?.[key] ?? m.inputs.find((x) => x.key === key)!.def;
  const unit = { ils: "₪", usd: "$", pct: "%", n: "" } as const;

  const ranked = $derived(
    MOVES.map((m) => ({ m, r: res(m), bucket: BUCKET_MAP[m.cat] })).toSorted(
      (a, b) =>
        (b.r?.now ?? -1) - (a.r?.now ?? -1) ||
        (b.r?.later ?? -1) - (a.r?.later ?? -1) ||
        CONF_RANK[a.m.confidence] - CONF_RANK[b.m.confidence],
    ),
  );
  const filtered = $derived(bucket === "all" ? ranked : ranked.filter((x) => x.bucket === bucket));
  const visible = $derived(bucket === "all" && !showAll ? filtered.slice(0, INITIAL_LIMIT) : filtered);
  const hiddenCount = $derived(Math.max(0, filtered.length - visible.length));

  const bucketItems = $derived.by(() => {
    const he = lang() === "he";
    const count = (k: Bucket) => (k === "all" ? ranked.length : ranked.filter((x) => x.bucket === k).length);
    return [
      { key: "all", label: `${he ? "הכול" : "All"} (${count("all")})` },
      { key: "cross-border", label: `${he ? "חוצה גבולות" : "Cross-border"} (${count("cross-border")})` },
      { key: "deduction", label: `${he ? "הוצאות" : "Deductions"} (${count("deduction")})` },
      { key: "wrapper", label: `${he ? "השקעה ופנסיה" : "Wrappers"} (${count("wrapper")})` },
      { key: "entity", label: `${he ? "מבנה ותזמון" : "Entity & timing"} (${count("entity")})` },
    ];
  });
  const catLabel = (cat: Move["cat"]) => {
    const he = lang() === "he";
    const map: Record<Move["cat"], [string, string]> = {
      trip: ["Trip", "נסיעה"],
      wrapper: ["Wrapper", "מעטפת מס"],
      borrow: ["Liquidity", "נזילות"],
      entity: ["Entity", "מבנה"],
      charity: ["Charity", "תרומה"],
      family: ["Family", "משפחה"],
      timing: ["Timing", "תזמון"],
      "cross-border": ["Cross-border", "חוצה גבולות"],
      deduction: ["Deduction", "ניכוי"],
      investment: ["Investment", "השקעה"],
    };
    return he ? map[cat][1] : map[cat][0];
  };
  const dotClass = (c: Move["confidence"]) => (c === "high" ? "bg-good" : c === "medium" ? "bg-warn" : "bg-bad");
</script>

<Card title={t("moves.title")} description={t("moves.sub")}>
  {#snippet actions()}
    <Badge size="sm">{MOVES.length}</Badge>
  {/snippet}

  <div class="mb-3 overflow-x-auto pb-1">
    <Segmented value={bucket} onchange={(k) => (bucket = k as Bucket)} size="sm" label={t("moves.title")} items={bucketItems} />
  </div>

  <ul class="divide-y divide-line">
    {#each visible as { m, r } (m.id)}
      {@const isOpen = open === m.id}
      <li class="py-3">
        <button
          type="button"
          class="-mx-2 flex w-[calc(100%+1rem)] items-start gap-2.5 rounded-lg px-2 py-1 text-start outline-none transition-colors hover:bg-hover focus-visible:ring-2 focus-visible:ring-accent/50"
          aria-expanded={isOpen}
          onclick={() => (open = isOpen ? null : m.id)}
        >
          <span class="mt-2 size-1.5 shrink-0 rounded-full {dotClass(m.confidence)}" aria-hidden="true"></span>
          <span class="min-w-0 flex-1">
            <span class="block text-[14px] font-medium text-ink" dir="auto">{m.title[lang()]}</span>
            <span class="mt-1 flex flex-wrap items-center gap-1.5">
              <Badge size="sm">{catLabel(m.cat)}</Badge>
              {#if m.statute}<span class="truncate text-[11px] text-faint" dir="ltr">{m.statute}</span>{/if}
            </span>
          </span>
          <span class="flex shrink-0 flex-col items-end gap-0.5 pt-0.5">
            {#if r && r.now > 0}
              <span class="num text-[14px] font-medium whitespace-nowrap text-good">{t(r.deferred ? "moves.nowDeferred" : "moves.now", { amount: ils(r.now) })}</span>
            {/if}
            {#if r?.later && r.later > 0}
              <span class="num text-[12px] whitespace-nowrap text-accent-ink">{t("moves.later", { amount: ils(r.later) })}</span>
            {/if}
            {#if !r}<span class="text-[12px] text-faint">{t("moves.needFx")}</span>{/if}
          </span>
          <Icon name="chevron-right" size={14} class="mt-1.5 shrink-0 text-faint transition-transform duration-150 {isOpen ? 'rotate-90' : 'rtl:-scale-x-100'}" />
        </button>

        {#if isOpen}
          <div class="mt-3 grid gap-3 ps-4">
            <div class="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {#each m.inputs as x (x.key)}
                <Input numeric type="number" step="any" label={`${x.label[lang()]}${unit[x.kind] ? ` (${unit[x.kind]})` : ""}`} value={shown(m, x.key)} oninput={(e) => set(m, x.key, e.currentTarget.value)} />
              {/each}
            </div>
            <p class="text-[13px] text-ink-2" dir="auto">{m.how[lang()]}</p>
            <p class="text-[12px] text-warn" dir="auto">{m.risk[lang()]}</p>
            <div class="flex flex-wrap items-center gap-2 text-[12px] text-sub">
              <Badge size="sm" tone={m.confidence === "high" ? "good" : m.confidence === "medium" ? "warn" : "bad"}>{t(`moves.conf.${m.confidence}`)}</Badge>
              {#each m.src as s, n (n)}<a class="text-accent-ink hover:underline" href={s} target="_blank" rel="noreferrer">{t("taxximizer.source")} {n + 1}</a>{/each}
            </div>
          </div>
        {/if}
      </li>
    {/each}
  </ul>

  {#if hiddenCount > 0 || (bucket === "all" && showAll && filtered.length > INITIAL_LIMIT)}
    <div class="mt-3 border-t border-line pt-3">
      <Button variant="ghost" size="sm" onclick={() => (showAll = !showAll)}>
        {showAll ? t("taxximizer.showFewer") : t("cockpit.more", { n: hiddenCount })}
      </Button>
    </div>
  {/if}
  <p class="mt-2 text-[12px] text-faint">{t("moves.guardrail")}</p>
</Card>
