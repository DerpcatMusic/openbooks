<script lang="ts">
  // Form 1301, field by field: every box the books fill, the form's Hebrew wording, explanation, automatic value (override or ↺ reset), and live calculation.
  import { S, fmt, knownYear, setForm, setProfile } from "#lib/stores/books.svelte.ts";
  import { lang, ltr, t } from "#lib/i18n.svelte.ts";
  import { Badge, Button, Checkbox, Icon, IconButton, Input, toast } from "#lib/ui/index.ts";
  import { posterBookmarklet, posterScript } from "@openbooks/country-il";
  import { personNow, savePerson, withFact } from "#lib/person.ts";
  import { SECTIONS } from "./fields.ts";
  import { ilYear } from "./il.ts";

  const b = $derived(ilYear(S.year));
  const incomplete = $derived(b.unresolvedHoldings.length > 0 || b.missingFx.length > 0);
  const creditsTotal = $derived(b.credits + b.otherCredits + b.f1324.credit);
  const creditShare = $derived(b.gross > 0 ? Math.min(100, (creditsTotal / b.gross) * 100) : 0);
  const balanceTone = $derived(b.balance > 0 ? "text-bad" : "text-good");
  const balanceLabel = $derived(t(b.balance > 0 ? "taxReturn.youPay" : b.balance < 0 ? "taxReturn.refund" : "taxReturn.nothing"));
  const poster = $derived(posterBookmarklet(b.y, b.fields, { balance: b.balance }));
  async function copyPoster() {
    await navigator.clipboard.writeText(posterScript(b.y, b.fields, { balance: b.balance }));
    toast(t("taxReturn.posterCopied"));
  }

  const PROFILE: [key: string, type?: string, numeric?: boolean][] = [["last"], ["first"], ["id", "text", true], ["phone", "tel", true], ["discharge", "date"], ["serviceMonths", "number", true]];
  const PERSON: Record<string, string> = { discharge: "dischargeDate", serviceMonths: "serviceMonths" };
  const pct = (r: number) => ltr(`${Math.round(r * 100)}%`);
  const val = (e: Event) => (e.currentTarget as HTMLInputElement).value;
  function saveProfile(k: string, v: string | number) {
    void setProfile({ [k]: v });
    const me = personNow();
    if (me && PERSON[k]) void savePerson(withFact(me, PERSON[k], v === "" ? undefined : v));
  }
  const topStats = $derived([
    { label: balanceLabel, value: fmt(Math.abs(b.balance) + b.indexation), cls: `text-[24px] leading-tight ${balanceTone}` },
    { label: t("taxReturn.due"), value: fmt(b.due), cls: "text-[18px] text-ink" },
    ...(b.advances || b.withheld ? [{ label: t("taxReturn.advances"), value: fmt(b.advances + b.withheld), cls: "text-[18px] text-sub" }] : []),
  ]);
</script>

{#snippet line(label: string, value: string, cls = "")}
  <div class="flex justify-between gap-3 py-1 text-[13px] {cls}"><span class="min-w-0">{label}</span><span class="shrink-0 num">{value}</span></div>
{/snippet}

<div class="border-b border-line px-4 py-4 sm:px-8">
  <div class="flex flex-wrap items-center justify-between gap-4">
    <div class="flex flex-wrap items-baseline gap-x-8 gap-y-2">
      {#each topStats as st (st.label)}
        <div>
          <div class="text-[12px] text-sub">{st.label}</div>
          <div class="display num {st.cls}">{st.value}</div>
        </div>
      {/each}
    </div>
    <div class="flex flex-wrap items-center gap-2">
      <Button size="sm" icon="printer" href="/print/{b.y}/1301?e={S.e}" target="_blank">{t("taxReturn.printForm")}</Button>
      <Button size="sm" variant="primary" iconEnd="arrow" href="/documents">{t("taxReturn.proofPack")}</Button>
    </div>
  </div>
  <details class="mt-2.5">
    <summary class="cursor-pointer list-none text-[13px] text-sub transition-colors hover:text-ink [&::-webkit-details-marker]:hidden">{t("il1301.tools")}</summary>
    <div class="mt-2 flex flex-wrap items-center gap-2">
      <a class="inline-flex h-8 items-center rounded-md border border-line-strong px-3 text-[13px] text-ink" href={poster} title={t("taxReturn.posterHint")} onclick={(e) => e.preventDefault()}>{t("taxReturn.poster", { y: b.y })}</a>
      <IconButton icon="copy" label={t("taxReturn.posterCopy")} onclick={copyPoster} />
      <span class="text-[12px] text-sub">{t("taxReturn.intro")}</span>
    </div>
  </details>
</div>

{#if !knownYear(b.y) || b.unresolvedHoldings.length || b.missingFx.length || (b.type === "osek-zair" && b.zairExcluded)}
  <div role="alert" class="space-y-1.5 border-b border-warn/30 bg-warn/8 px-4 py-2.5 text-[13px] text-ink sm:px-8">
    {#if !knownYear(b.y)}<div class="text-warn">{t("taxReturn.noTable", { y: b.y, base: b.T.year })}</div>{/if}
    {#if b.unresolvedHoldings.length}
      <div class="flex flex-wrap items-center justify-between gap-2">
        <span class="flex items-center gap-2"><Icon name="alert" size={15} class="shrink-0 text-warn" />{t("legal.unresolvedBanner", { n: b.unresolvedHoldings.length })}</span>
        <Button size="sm" href="/you#cross-border">{t("legal.resolveOnYou")}</Button>
      </div>
    {/if}
    {#if b.missingFx.length}
      <div class="flex items-center gap-2 text-warn"><Icon name="alert" size={15} class="shrink-0" /><span>{t("legal.f1324NoRate", { cur: [...new Set(b.missingFx.map((m) => m.currency))].join(", "), n: b.missingFx.length })}</span></div>
    {/if}
    {#if b.type === "osek-zair" && b.zairExcluded}
      <div class="flex items-center gap-2"><Icon name="info" size={15} class="shrink-0 text-warn" /><span>{t("legal.zairExcluded")} · {b.blocked.map((x) => t(`legal.zairWhy.${x.key}`)).join(" ")}</span></div>
    {/if}
  </div>
{/if}

<div class="grid items-start xl:grid-cols-[minmax(0,1fr)_360px]">
  <div class="min-w-0 xl:border-e xl:border-line">
    {#each SECTIONS as sec, n (n)}
      <details open={n < 2} class="group scroll-mt-4 border-b border-line" id="sec-{n}">
        <summary class="flex cursor-pointer list-none items-center justify-between gap-3 bg-side px-4 py-3 transition-colors hover:bg-hover sm:px-8 [&::-webkit-details-marker]:hidden">
          <span class="flex flex-wrap items-baseline gap-x-3">
            <span class="text-[14px] font-medium text-ink">{t(`fields.section.${n + 1}`)}</span>
            {#if lang() !== "he"}<span class="he text-[12px] text-sub" dir="rtl" lang="he">{sec.he}</span>{/if}
          </span>
          <span class="flex items-center gap-2 text-[12px] text-sub num">
            <span>{sec.fields.length}</span>
            <Icon name="chevron-down" size={14} class="transition-transform group-open:rotate-180" />
          </span>
        </summary>
        {#if sec.profile}
          <div class="grid grid-cols-1 gap-x-4 gap-y-3 border-t border-line px-4 py-4 min-[420px]:grid-cols-2 sm:grid-cols-3 sm:px-8">
            {#each PROFILE as [k, type = "text", numeric = false] (k)}
              <Input label={t(`taxReturn.profile.${k}`)} {type} {numeric} class={numeric || type === "date" ? "" : "ob-name"} value={b.p[k] ?? ""} onchange={(e: Event) => saveProfile(k, type === "number" ? (val(e) === "" ? "" : +val(e)) : val(e))} />
            {/each}
          </div>
        {/if}
        {#each sec.fields as f (f.key)}
          {@const edited = f.key in b.f}
          {@const fromBooks = !edited && f.key in b.bookBoxes}
          {@const isNum = !!f.no || f.key === "id" || f.key === "file"}
          <div class="flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-line px-4 py-3 sm:px-8">
            <span class="w-9 shrink-0 text-[13px] font-medium text-sub num" dir="ltr">{f.no ?? ""}</span>
            {#snippet reset()}<IconButton icon="refresh" size="sm" label={t("taxReturn.backToAuto")} class={edited ? "" : "invisible"} tabindex={edited ? 0 : -1} onclick={() => setForm({ [f.key]: null })} />{/snippet}
            {#if f.check}
              <Checkbox class="ob-he min-w-0 flex-1" label={f.he} description={t(`fields.${f.key}.help`)} checked={!!b.v(f.key)} onchange={(c) => setForm({ [f.key]: c ? "X" : "" })} />
              {@render reset()}
            {:else}
              <div class="min-w-0 flex-1 basis-56">
                <div class="flex flex-wrap items-center gap-2">
                  <span class="he text-[14px] text-ink ob-he-text" lang="he" aria-hidden="true">{f.he}</span>
                  {#if edited}<Badge size="sm" tone="warn">{t("legal.1301.edited")}</Badge>
                  {:else if fromBooks}<Badge size="sm" tone="accent">{t("legal.1301.fromBooks")}</Badge>{/if}
                </div>
                <p class="mt-0.5 text-[12px] text-sub">{t(`fields.${f.key}.help`)}</p>
                {#if b.f[`note:${f.key}`]}<p class="mt-0.5 text-[12px] text-accent-ink" dir="auto">{b.f[`note:${f.key}`]}</p>{/if}
              </div>
              <div class="flex items-center gap-1 max-sm:w-full max-sm:ps-12">
                <Input label={f.he} hideLabel numeric={isNum} class="min-w-0 flex-1 sm:w-40 {isNum ? '' : 'ob-name'} {edited ? 'ob-edited' : ''}" value={b.v(f.key)} placeholder={b.auto[f.key] || "—"} onchange={(e: Event) => setForm({ [f.key]: val(e) })} />
                {@render reset()}
              </div>
            {/if}
          </div>
        {/each}
      </details>
    {/each}
  </div>

  <aside class="px-4 py-6 max-xl:border-b max-xl:border-line sm:px-8 xl:sticky xl:top-4" aria-labelledby="calc-h">
    <div class="flex flex-wrap items-center justify-between gap-2">
      <h2 id="calc-h" class="text-[14px] font-medium text-ink">{t("taxReturn.calc")}</h2>
      {#if incomplete}<Badge size="sm" tone="warn">{t("legal.1301.incomplete")}</Badge>{/if}
    </div>
    <p class="mt-0.5 text-[12px] text-sub">{t("taxReturn.calcSub")}</p>
    {#if b.gross > 0}
      <div class="mt-3">
        <div class="h-2 overflow-hidden rounded-full bg-bad/20"><div class="h-full rounded-full bg-good transition-[width]" style:width="{creditShare}%"></div></div>
        <div class="mt-1 flex justify-between text-[11px] text-sub"><span>{t("home.credits")}: {fmt(creditsTotal)}</span><span>{t("taxReturn.due")}: {fmt(b.due)}</span></div>
      </div>
    {/if}
    <div class="mt-4">
      {#if b.f1324.income}{@render line(t("legal.ret.foreign"), fmt(b.f1324.income), "text-sub")}{/if}
      {#each Object.entries(b.deductions).filter(([, v]) => v) as [no, v] (no)}{@render line(t("legal.ret.deduction", { no }), fmt(-v), "text-sub")}{/each}
      {@render line(t("taxReturn.business"), fmt(b.taxable))}
      {#each b.rows as r (r.rate)}{@render line(t("taxReturn.bracket", { rate: pct(r.rate), part: fmt(r.part) }), fmt(r.tax), "ps-3 text-sub")}{/each}
      {#each b.special as x (x.no)}{@render line(t("taxReturn.fundProfit", { field: x.no, rate: Math.round(x.rate * 100) }), fmt(x.tax), "text-sub")}{/each}
      <div class="my-2 h-px bg-line"></div>
      {@render line(t("taxReturn.gross"), fmt(b.gross))}
      {@render line(t("taxReturn.resident", { pts: b.resident }), "", "text-sub")}
      {#if b.soldier}{@render line(t("taxReturn.soldier", { pts: b.soldier.toFixed(2) }), "", "text-sub")}{/if}
      {@render line(t("taxReturn.credits", { pts: (b.credits / b.T.point).toFixed(2), point: fmt(b.T.point) }), fmt(-b.credits), "text-good")}
      {#if b.otherCredits}{@render line(t("legal.ret.credits", { boxes: Object.keys(b.paymentCredits).filter((k) => b.paymentCredits[k as keyof typeof b.paymentCredits]).join(", ") }), fmt(-b.otherCredits), "text-good")}{/if}
      {#if b.f1324.credit}{@render line(t("legal.ret.ftc"), fmt(-b.f1324.credit), "text-good")}{/if}
      <div class="my-2 h-px bg-line"></div>
      {@render line(t("taxReturn.due"), fmt(b.due), "font-medium")}
      {#if b.withheld}{@render line(t("taxReturn.withheld"), fmt(-b.withheld), "text-sub")}{/if}
      {#if b.advances}{@render line(t("taxReturn.advances"), fmt(-b.advances), "text-sub")}{/if}
    </div>
    {#if b.vat}<p class="mt-3 text-[12px] text-sub">{t(b.vat.estimated ? "taxReturn.vatEstimated" : "taxReturn.vatNote", { vat: fmt(b.vat.reclaimed) })}</p>{/if}
    {#if b.dep?.rows.length}<p class="mt-2 text-[12px] text-sub">{t("taxReturn.depNote", { dep: fmt(b.dep.totals.amount), bought: fmt(b.dep.totals.bought) })} <a class="underline" href="/tax/il/depreciation">{t("taxReturn.depLink")}</a></p>{/if}
    <div class="mt-4 border-t border-line pt-4">
      <div class="text-[12px] font-medium text-sub">{balanceLabel}</div>
      <div class="display mt-1 text-[30px] leading-none num {balanceTone}">{fmt(Math.abs(b.balance) + b.indexation)}</div>
      {#if b.indexation}<div class="mt-1 text-[12px] text-sub">{t("taxReturn.indexation", { base: fmt(-b.balance), add: fmt(b.indexation) })}</div>{/if}
      {#if b.assessed}<div class="mt-2 text-[12px] text-sub">{t("taxReturn.assessed", { amount: fmt(b.assessed) })}</div>{/if}
      <p class="mt-3 text-[11px] leading-relaxed text-faint">{t("taxReturn.estimate", { y: b.T.year })}</p>
    </div>
  </aside>
</div>

<style>
  :global(.ob-edited .border-line-strong) { border-color: var(--warn); }
  :global(html[data-private] .ob-name input) { filter: blur(6px); }
  :global(.ob-he label), .ob-he-text { display: block; font-family: "Noto Sans Hebrew", "Inter", sans-serif; unicode-bidi: plaintext; text-align: right; }
  :global(html[dir="ltr"] .ob-he label), :global(html[dir="ltr"]) .ob-he-text { text-align: left; }
</style>
