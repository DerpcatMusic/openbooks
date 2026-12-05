<script lang="ts">
  // Cross-border: for the person's residence country, what each country's pack says about businesses abroad — the residence
  // pack's crossBorder hook (attributed income, foreign tax credit, reliefs that don't apply, forms) and the foreign pack's own
  // forms. No maths here. Amounts convert at the Bank of Israel rate of each transaction's date (lib/fx.ts); a missing rate is shown, never defaulted.
  import type { CrossBorder, Obligation, ResidenceTreatment } from "@openbooks/core";
  import { S, mdy } from "#lib/stores/books.svelte.ts";
  import { t, I, bidi, has } from "#lib/i18n.svelte.ts";
  import { foreignObligations, ilTreatmentKey, ilTreatmentOf, packById, withFact, taxDateKey, taxKey, type Biz, type Person } from "#lib/person.ts";
  import { bizFor } from "#lib/crossborder.svelte.ts";
  import { rateOf } from "#lib/fx.svelte.ts";
  import { Badge, Card, Input, Money, Select, Skeleton } from "#lib/ui/index.ts";

  let { person, y, onsave }: { person: Person; y: number; onsave: (p: Person) => void } = $props();

  const home = $derived(packById(person.residence));
  const name = (id: string) => {
    const p = packById(id);
    return p ? p.manifest.names[I.lang] : id.toUpperCase();
  };
  const flag = (id: string) => packById(id)?.manifest.flag ?? "";

  // Uses shared stale-while-revalidate bizFor(y): automatically refreshes on every bank sync, upload, category edit, or SSE event.
  const rawBiz = $derived(bizFor(y));
  const biz = $derived(rawBiz && !("error" in rawBiz) ? rawBiz : null);
  const failed = $derived(rawBiz && "error" in rawBiz ? rawBiz.error : "");
  const paid = (b: Biz): Biz => {
    const dt = person.facts[taxDateKey(b.entity.id, y)];
    return {
      ...b,
      year: {
        ...b.year,
        ...(person.residence === "il" ? { ilTreatment: ilTreatmentOf(person.facts, b.entity.id, y, b.year.treatment) } : {}),
        foreignTaxPaid: +(person.facts[taxKey(b.entity.id, y)] ?? 0) || 0,
        ...(typeof dt === "string" && /^\d{4}-\d{2}-\d{2}$/.test(dt) ? { foreignTaxDate: dt } : {}),
      },
    };
  };
  const own = $derived((biz ?? []).filter((b) => b.year.country === person.residence));
  const abroad = $derived((biz ?? []).filter((b) => b.year.country !== person.residence).map(paid));
  const cb = $derived.by((): CrossBorder | { error: string } | null => {
    if (!home?.crossBorder || !abroad.length) return null;
    try {
      return home.crossBorder(person, y, own.map((b) => b.year), abroad.map((b) => b.year), rateOf);
    } catch (x) {
      return { error: String((x as Error).message || x) };
    }
  });
  const set = (k: string, v: string) => onsave(withFact(person, k, v === "" ? undefined : +v));
  const setStr = (k: string, v: string) => onsave(withFact(person, k, v === "" ? undefined : v));
  const treatmentOpts = $derived(
    (["unresolved", "transparent", "company"] as ResidenceTreatment[]).map((k) => ({ value: k, label: t(`legal.ilTreatment.${k}`) })),
  );

  const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  const formName = (o: Obligation) => (has(`you.form.${o.country}.${slug(o.form)}`) ? t(`you.form.${o.country}.${slug(o.form)}`) : o.form);
  const why = (o: Obligation, b?: Biz) => {
    const k = `you.ob.${o.country}.${slug(o.form)}`;
    if (!has(k)) return o.why;
    const m = o.form === "150" ? abroad.find((x) => o.why.includes(`(${x.entity.id})`)) : b;
    return t(k, { name: bidi(m?.entity.short || m?.entity.name || ""), state: bidi(String(m?.profile.state || t("you.notSet"))) });
  };
  type Line = { o: Obligation & { extendedDue?: string }; b?: Biz };
  const lines = $derived<Line[]>([
    ...(cb && "obligations" in cb ? cb.obligations.map((o) => ({ o })) : []),
    ...abroad.flatMap((b) => foreignObligations(b, y).map((o) => ({ o, b }))),
  ]);
  const byCountry = $derived(Object.entries(Object.groupBy(lines, (l) => l.o.country)));
</script>

<Card title={t("you.cb.title")} description={home ? t("you.cb.sub", { y, country: name(person.residence) }) : undefined}>
  {#if failed}
    <p class="text-[13px] text-bad">{failed}</p>
  {:else if !biz}
    <p class="mb-3 text-[13px] text-sub">{t("you.cb.loading")}</p>
    <Skeleton class="h-24" />
  {:else if !abroad.length}
    <p class="text-[14px] text-sub">{t("you.cb.none", { country: name(person.residence) })}</p>
  {:else if !home?.crossBorder}
    <p class="text-[14px] text-sub">{t("you.cb.noHook", { country: name(person.residence) })}</p>
  {:else}
    <ul class="divide-y divide-line">
      {#each abroad as b (b.entity.id)}
        <li class="space-y-3 py-4 first:pt-0">
          <div class="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
            <div class="min-w-0 flex-1 basis-56">
              <div class="flex flex-wrap items-center gap-x-2 gap-y-1">
                <span aria-hidden="true">{b.pack.manifest.flag}</span>
                <span class="text-[14px] font-medium text-ink" dir="auto">{b.entity.short || b.entity.name}</span>
                <Badge size="sm">{t(`biz.${b.year.type}`)}</Badge>
                {#if b.year.ilTreatment === "unresolved"}
                  <Badge size="sm" tone="warn">{t("legal.1301.incomplete")}</Badge>
                {/if}
              </div>
              <div class="mt-0.5 text-[12px] text-sub">{t(`you.cb.treatment.${b.year.treatment}`)}</div>
              <div class="mt-1 text-[13px] text-ink-2">
                {t("you.cb.profit", { y })}: <Money value={b.year.revenue - b.year.expenses} currency={b.year.currency} cents={false} />
              </div>
            </div>
          </div>
          <div class="grid gap-3 sm:grid-cols-3">
            {#if person.residence === "il"}
              <Select
                label={t("legal.ilTreatment", { y })}
                value={b.year.ilTreatment ?? "unresolved"}
                options={treatmentOpts}
                onchange={(v) => setStr(ilTreatmentKey(b.entity.id, y), v)} />
            {/if}
            <Input
              numeric
              type="number"
              step="any"
              min="0"
              label={t("you.cb.taxPaid", { name: bidi(b.entity.short || b.entity.name || b.entity.id), country: name(b.year.country) })}
              hint={t("you.cb.taxPaidHint", { cur: b.year.currency })}
              value={String(person.facts[taxKey(b.entity.id, y)] ?? 0)}
              onchange={(e) => set(taxKey(b.entity.id, y), e.currentTarget.value)} />
            <Input
              type="date"
              dir="ltr"
              label={t("legal.foreignTaxDate")}
              hint={t("legal.foreignTaxDateHint")}
              value={String(person.facts[taxDateKey(b.entity.id, y)] ?? "")}
              onchange={(e) => setStr(taxDateKey(b.entity.id, y), e.currentTarget.value)} />
          </div>
          {#if person.residence === "il"}
            <p class="text-[12px] text-faint">{t("legal.ilTreatmentHint")}</p>
          {/if}
        </li>
      {/each}
    </ul>
    {#if cb && "unresolved" in cb && cb.unresolved?.length}
      <p class="mt-4 rounded-xl border border-warn/30 bg-warn/8 px-3.5 py-2.5 text-[13px] text-ink" role="status">
        {t("legal.unresolvedBanner", { n: cb.unresolved.length })}
      </p>
    {/if}
    {#if cb && "missingFx" in cb && cb.missingFx.length}
      <p class="mt-4 text-[13px] text-warn" role="status">
        {t("legal.fxMissingDates", { cur: [...new Set(cb.missingFx.map((m) => m.currency))].join(", "), n: cb.missingFx.length })}
      </p>
    {/if}
    {#if cb && "error" in cb}
      <p class="mt-4 text-[13px] text-bad" dir="ltr">{cb.error}</p>
    {:else if cb}
      <div class="mt-4 grid divide-y divide-line border-t border-line pt-3 sm:grid-cols-2 sm:divide-x sm:divide-y-0">
        <div class="pb-3 sm:pe-5 sm:pb-0">
          <div class="text-[13px] text-sub">{t("you.cb.attributed", { country: name(person.residence) })}</div>
          <div class="display mt-0.5 text-[22px] text-ink"><Money value={cb.attributedIncome} currency={home.manifest.currency} cents={false} /></div>
          <p class="mt-1 text-[12px] text-sub">{t("you.cb.attributedHint")}</p>
        </div>
        <div class="pt-3 sm:ps-5 sm:pt-0">
          <div class="text-[13px] text-sub">{t("you.cb.credit")}</div>
          <div class="display mt-0.5 text-[22px] text-ink"><Money value={cb.foreignTaxCredit} currency={home.manifest.currency} cents={false} /></div>
          <p class="mt-1 text-[12px] text-sub">{t("you.cb.creditHint", { country: name(person.residence) })}</p>
        </div>
      </div>
      {#if cb.blocked.length}
        <details class="mt-4 border-t border-line pt-3">
          <summary class="cursor-pointer list-none text-[13px] font-medium text-sub transition-colors hover:text-ink [&::-webkit-details-marker]:hidden">
            {t("you.cb.rulesToggle")} ({cb.blocked.length})
          </summary>
          <ul class="mt-2 space-y-1.5">
            {#each cb.blocked as x (x.key)}
              <li class="flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] text-ink-2">
                <span>{has(`you.cb.blocked.${x.key}`) ? t(`you.cb.blocked.${x.key}`) : x.key}</span>
                {#if x.url}<a class="text-[12px] text-accent-ink hover:underline" href={x.url} target="_blank" rel="noreferrer" dir="auto">{x.law}</a>{:else}<span class="text-[12px] text-faint" dir="auto">{x.law}</span>{/if}
              </li>
            {/each}
          </ul>
        </details>
      {/if}
    {/if}

    {#if lines.length}
      <div class="mt-5">
        <h3 class="text-[13px] text-sub">{t("you.cb.file")}</h3>
        {#each byCountry as [c, ls] (c)}
          <div class="mt-2 text-[13px] text-ink">{t("you.cb.fileIn", { flag: flag(c), country: name(c) })}</div>
          <ul class="mt-1 divide-y divide-line">
            {#each ls ?? [] as l, n (n)}
              <li class="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 py-2">
                <span class="shrink-0 text-[14px] whitespace-nowrap text-ink" dir="auto">{formName(l.o)}</span>
                <span class="min-w-0 flex-1 basis-56 text-[13px] text-ink-2" dir="auto">{why(l.o, l.b)}</span>
                {#if l.o.due}
                  <span class="text-[12px] whitespace-nowrap text-sub">
                    {t("you.cb.due", { date: mdy(l.o.due) })}{#if l.o.extendedDue} · {t("you.cb.extended", { date: mdy(l.o.extendedDue) })}{/if}
                  </span>
                {/if}
              </li>
            {/each}
          </ul>
        {/each}
      </div>
    {/if}
    {#if cb && "blocked" in cb && cb.blocked.length}
      <p class="mt-4 text-[12px] text-faint">{t("legal.confirmAccountant")}</p>
    {/if}
  {/if}
</Card>
