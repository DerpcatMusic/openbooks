<script lang="ts">
  // The LLC's US packet (5472 + 1120): the same answers as plain fields or on the real paper, editable in both.
  import { blankFor, ownerFlows, requiredPartVII, validate5472, validate7004 } from "@openbooks/country-us";
  import { page } from "$app/state";
  import { bidi, t } from "#lib/i18n.svelte.ts";
  import { goto } from "#lib/nav.ts";
  import { S, ent, setProfile, toast } from "#lib/stores/books.svelte.ts";
  import { corpInput, irsInput, isCorp } from "#lib/ustax/books.ts";
  import Paper from "#lib/taxes/Paper.svelte";
  import SendForm from "#lib/taxes/SendForm.svelte";
  import { answer, change, labelOf, SECTIONS } from "#lib/taxes/us-form.ts";
  import { Badge, Button, Card, Icon, IconButton, Input, Money, Segmented, Skeleton } from "#lib/ui/index.ts";
  import type { Spot } from "../../tax/us/pdf.ts";

  const y = $derived(S.year);
  const corp = $derived(isCorp(y));
  const p = $derived((S.data?.profile ?? {}) as Record<string, unknown>);
  const input = $derived(corp ? corpInput(y) : irsInput(y));
  const missing = $derived(new Set(validate5472({ ...input, de: !corp }).map((i) => (i.field === "owner" ? "ownerLegalName" : i.field.replace("partVII.", "")))));
  const questions = $derived(requiredPartVII(!corp, p.partVII as never));
  const owner = $derived(ownerFlows(input));
  const view = $derived(page.url.searchParams.get("view") === "fields" ? "fields" : "pdf");
  const show = (v: string, at = "") => void goto(`/taxes/form?view=${v}${at && `#${at}`}`, { replace: true });
  const over = $derived(new Date().toLocaleDateString("sv-SE") > `${y}-12-31`);
  // last year's paper carries the wrong year: fine to look at, not to send
  const old = $derived(!!blankFor("1120", y, { allowPriorProForma: !corp })?.proFormaPriorYear);

  let bytes = $state.raw<Uint8Array | null>(null),
    spots = $state.raw<Spot[]>([]),
    error = $state(""),
    sending = $state(false),
    made = $state.raw<unknown>(null), // the answers `bytes` was filled from
    extra = $state.raw<{ y: number; name: string; bytes: Uint8Array } | null>(null);
  const fresh = $derived(!!bytes && made === input);
  // the IRS fax line takes only a foreign-owned disregarded LLC's packet: a corporation gets the file
  async function extend() {
    const [d, to] = [{ ...input, de: !corp }, { y, name: name.replace("5472-1120", "7004") }];
    try {
      const irs = await import("../../tax/us/pdf.ts"),
        pdf = await irs.fill7004(d);
      if (d.de) extra = { ...to, bytes: pdf };
      else irs.download(pdf, to.name);
    } catch (x) {
      toast(t("taxUS.fillError", { msg: bidi((x as Error).message) }));
    }
  }
  $effect(() => {
    const d = input;
    let live = true;
    void (async () => {
      const irs = await import("../../tax/us/pdf.ts");
      try {
        const [b, at] = await Promise.all([irs.filingPacket(d), irs.paperSpots()]);
        if (live) [bytes, spots, error, made] = [b, at, "", d];
      } catch (x) {
        if (!live) return;
        bytes = null;
        error = x instanceof irs.UnfilledFields ? t("legal.unfilled", { form: x.form, list: x.fields.join(", ") }) : x instanceof irs.NoBlank ? t("legal.noBlank", { form: x.form, y: x.year }) : t("taxUS.fillError", { msg: bidi((x as Error).message) });
      }
    })();
    return () => void (live = false);
  });
  const save = (key: string, v: string | boolean) => void setProfile(change(p, key, v));
  const name = $derived(`${String(p.legalName ?? "LLC").replace(/\W+/g, "-")}-${y}-5472-1120.pdf`);
  const download = async () => bytes && (await import("../../tax/us/pdf.ts")).download(bytes, name);
  // a box that is edited among the fields brings its field into view
  $effect(() => {
    if (view === "fields" && page.url.hash) document.querySelector<HTMLElement>(`[data-key="${CSS.escape(page.url.hash.slice(1))}"] input`)?.focus();
  });
</script>

<svelte:head><title>5472 + 1120 · OpenBooks</title></svelte:head>
<div class="page space-y-4">
  <div class="flex flex-wrap items-center gap-2">
    <IconButton icon="chevron-left" label={t("nav.taxes")} onclick={() => void goto("/taxes")} />
    <h1 class="text-l font-bold">{ent().flag} 5472 + 1120 <span class="font-normal text-sub">{y}</span></h1>
    {#if missing.size}<Badge tone="warn">{t("tx.missing", { n: missing.size })}</Badge>{:else}<Badge tone="good" icon="tick">{t("tx.complete")}</Badge>{/if}
    <span class="flex-1"></span>
    <Segmented label={t("tx.view")} value={view} onchange={(v) => show(v)} items={[{ key: "fields", label: t("tx.fields"), icon: "edit" }, { key: "pdf", label: t("tx.paper"), icon: "file" }]} />
    <IconButton icon="download" label={t("tx.send.download")} disabled={!fresh} onclick={() => void download()} />
    <Button icon="calendar" disabled={!over || validate7004({ ...input, de: !corp }).length > 0} title={over ? undefined : t("tx.notOver")} onclick={() => void extend()}>{t("tx.extend")}</Button>
    {#if !corp}<Button variant="primary" disabled={!fresh || !over || old || missing.size > 0} title={over ? undefined : t("tx.notOver")} onclick={() => (sending = true)}>{t("tx.send.go")}</Button>{/if}
  </div>
  {#if old}<p class="text-center text-s text-sub">{t("tx.send.notYet", { y })}</p>{/if}

  {#if view === "pdf"}
    {#if error}<p class="text-bad">{error}</p>
    {:else if bytes}<Paper {bytes} {spots} {missing} value={(k) => answer(p, k)} label={labelOf} onedit={save} onjump={(k) => show("fields", k)} />
    {:else}<Skeleton class="mx-auto h-screen max-w-wide" />{/if}
  {:else}
    {#each SECTIONS as s (s.id)}
      <Card title={t(`tx.${s.id}`)} icon={s.icon}>
        <div class="tiles items-end" style:--tile="15rem">
          {#each s.fields as [k, type, dir] (k)}
            <div data-key={k}><Input label={labelOf(k)} {type} {dir} value={String(answer(p, k) ?? "")} warn={missing.has(k)} onchange={(e: Event) => save(k, (e.currentTarget as HTMLInputElement).value.trim())} /></div>
          {/each}
        </div>
      </Card>
    {/each}
    <Card title={t("tx.questions")} icon="info">
      {#snippet actions()}<Button size="sm" onclick={() => void setProfile({ partVII: Object.fromEntries(requiredPartVII(!corp).map((q) => [q, false])) })}>{t("tx.allNo")}</Button>{/snippet}
      <ul class="space-y-3">
        {#each questions as q (q)}
          {@const v = answer(p, q)}
          <li class="flex items-center gap-4">
            <span class={["flex-1", missing.has(q) && "text-warn"]}>{labelOf(q)}</span>
            <Segmented label={labelOf(q)} value={v === true ? "yes" : v === false ? "no" : ""} items={[{ key: "yes", label: t("common.yes") }, { key: "no", label: t("common.no") }]} onchange={(k) => save(q, k === "yes")} />
          </li>
        {/each}
      </ul>
    </Card>
    <Card title={t("tx.money")} icon="wallet">
      <div class="flex flex-wrap items-center gap-6">
        <span><span class="block text-s text-sub">{t("tx.moneyIn")}</span><span class="text-l font-bold"><Money value={owner.paidIn} currency="USD" /></span></span>
        <span><span class="block text-s text-sub">{t("tx.moneyOut")}</span><span class="text-l font-bold"><Money value={owner.tookOut} currency="USD" /></span></span>
        <Button class="ms-auto" href="/tax/us">{t("tx.advanced")}<Icon name="chevron-right" class="flip-rtl inline" /></Button>
      </div>
    </Card>
  {/if}
</div>
{#if extra}<SendForm y={extra.y} form="7004" bytes={extra.bytes} name={extra.name} onclose={() => (extra = null)} />{/if}
{#if sending && bytes}<SendForm {y} {bytes} {name} onclose={() => (sending = false)} />{/if}
