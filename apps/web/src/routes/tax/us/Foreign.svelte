<script lang="ts">
  // US tax for the open LLC: what the IRS needs for the tax year, computed from the books, and the official forms filled from them.
  // Disregarded single-member LLC owned from abroad: Form 5472 + pro forma 1120 (+ Part V / Part VI statements, W-8BEN & 1042-S checks).
  // LLC taxed as a C-corp: its own 1120 + 5472 and the 1120-W estimates.
  import {
    buildForm7004Extension,
    ccorpObligations,
    corpTax,
    defaultReferenceId,
    evaluate1040NrTrigger,
    events5472,
    form5472Set,
    llcObligations,
    partIV,
    partV,
    partVI,
    reconcile1042S,
    renderPartVIStatement,
    renderPartVStatement,
    treatmentOf,
    usTable,
    validate5472,
    validateW8Ben,
    wyomingAnnualReportSchedule,
    type Form1042SEntry,
    type Form5472Doc,
    type IpLicenseArrangement5472,
    type IrsTxn,
    type Part5472Treatment,
    type RelatedParty5472,
    type UsTable,
  } from "@openbooks/country-us";
  import { brokenSplits, ensureRelatedPartyTag, relatedPartyTags } from "@openbooks/core";
  import { S, catLabel, ent, fmt, mdy, saveTags, setProfile, splitsDoc, tagsDoc, taxTable, toast, yearTxns } from "#lib/stores/books.svelte.ts";
  import { bidi, t } from "#lib/i18n.svelte.ts";
  import { Badge, Button, Card, Icon, IconButton, Input, Money, Segmented, Select, Switch, Table, type Column } from "#lib/ui/index.ts";
  import { corpInput, form5472Doc, irsInput, isCorp, saveForm5472Doc, totalAssets, usNow } from "#lib/ustax/books.ts";
  import Contractors from "./Contractors.svelte";
  import Deadlines from "./Deadlines.svelte";

  type ExtendedForm5472Doc = Form5472Doc & { forms1042S?: Record<string, Form1042SEntry[]>; w8Line5Audit?: string };
  type LedgerRow5472 = IrsTxn & { _key: string; _manual?: boolean; _bankId?: string };
  type Step = { ok: boolean | null; title: string; text: string; href?: string };

  let { y }: { y: number } = $props();
  const p = $derived((S.data?.profile ?? {}) as Record<string, any>);
  const cur = $derived(ent().currency ?? "USD");
  const corp = $derived(isCorp(y));
  const yts = $derived(yearTxns(y));
  const fdoc = $derived(form5472Doc() as ExtendedForm5472Doc);
  const saveExtendedDoc = (next: ExtendedForm5472Doc) => saveForm5472Doc(next);

  const irsData = $derived(irsInput(y));
  const p4 = $derived(partIV(irsData));
  const p5 = $derived(partV(irsData));
  const p6 = $derived(partVI(irsData));
  const formSet = $derived(form5472Set({ ...irsData, de: !corp }));
  const issues = $derived(validate5472({ ...irsData, de: !corp }));
  const broken = $derived(brokenSplits(yts, splitsDoc()));
  const assets = $derived(totalAssets(y));
  const ask = $derived(yts.filter((x) => x.category === "ask"));
  const UT = $derived(taxTable(y, "us") as unknown as UsTable);
  const duties = $derived((corp ? ccorpObligations : llcObligations)(y, UT, p));
  const due = $derived(duties[0]!.due!);
  const ext = $derived(duties[0]!.extendedDue!);
  const ctax = $derived(corp ? corpTax(corpInput(y)) : null);
  const est = $derived(corp ? usNow(y).corp?.estimates : null);
  const ext7004 = $derived(buildForm7004Extension({ ...irsData, de: !corp }));
  const stmtV = $derived(renderPartVStatement(irsData));
  const stmtVI = $derived(renderPartVIStatement(irsData));

  const ipArr = $derived((p.ipLicenseArrangement ?? { enabled: false }) as IpLicenseArrangement5472);
  const setIpArr = (patch: Partial<IpLicenseArrangement5472>) => void setProfile({ ipLicenseArrangement: { ...ipArr, ...patch } });

  const w8Check = $derived(
    validateW8Ben({
      submittedForm: "W-8BEN",
      viaDisregardedLlc: !corp,
      llcLegalName: p.legalName,
      llcEin: p.ein,
      ownerFullName: p.ownerLegalName?.trim() || p.owner || "Owner",
      ownerResidenceAddress: p.ownerAddress,
      ownerCountry: p.ownerResidence?.trim() || p.ownerCountry || "Israel",
      ownerForeignTin: p.ownerTin,
      ownerHasUsSsnOrItin: !!p.ownerUsTin?.trim(),
      ownerUsSsnOrItin: p.ownerUsTin,
      line1BeneficialOwnerName: p.ownerLegalName?.trim() || p.owner || "Owner",
      line5UsTin: fdoc.w8Line5Audit ?? "",
      line6aForeignTin: p.ownerTin ?? "",
      line7ReferenceNumber: p.legalName ?? "",
      line9TreatyCountry: p.ownerResidence?.trim() || p.ownerCountry || "Israel",
      line10ArticleAndParagraph: "Article 14(2)(a)",
      line10RatePct: Math.round((UT.treatyRoyalty ?? 0.1) * 100),
    }),
  );

  // Per-payer Form 1042-S ledger & 1040-NR trigger
  const rows1042S = $derived<Form1042SEntry[]>(fdoc.forms1042S?.[String(y)] ?? []);
  const rec1042S = $derived(reconcile1042S(rows1042S, UT.treatyRoyalty ?? 0.1));
  const trigger1040Nr = $derived(
    evaluate1040NrTrigger({ etbus: false, usSourceFdapGrossUsd: rec1042S.totalGrossUsd, usTaxWithheldUsd: rec1042S.totalWithheldUsd, applicableFdapRate: UT.treatyRoyalty ?? 0.1, hasExistingItinOrSsn: !!p.ownerUsTin?.trim() }),
  );
  let new1042 = $state({ payer: "", gross: "", withheld: "" });
  const patchYearBucket = <K extends "forms1042S" | "events">(key: K, bucket: string, items: NonNullable<ExtendedForm5472Doc[K]>[string]) =>
    void saveExtendedDoc({ ...fdoc, [key]: { ...fdoc[key], [bucket]: items } });

  function add1042S() {
    const gross = Number(new1042.gross), withheld = Number(new1042.withheld || 0);
    if (!new1042.payer.trim() || !Number.isFinite(gross) || gross <= 0 || !Number.isFinite(withheld) || withheld < 0) return;
    const entry: Form1042SEntry = { id: `s1042-${crypto.randomUUID().slice(0, 8)}`, taxYear: y, withholdingAgentName: new1042.payer.trim(), incomeCode: "12", grossIncomeUsd: gross, federalTaxWithheldUsd: withheld };
    patchYearBucket("forms1042S", String(y), [...rows1042S, entry]);
    new1042 = { payer: "", gross: "", withheld: "" };
  }
  const remove1042S = (id?: string) => id && patchYearBucket("forms1042S", String(y), rows1042S.filter((x) => x.id !== id));

  const TREATMENTS: Part5472Treatment[] = ["contribution", "distribution", "services", "rent", "royalty", "intangible", "commission", "loan", "interest", "other-part4", "formation", "reimbursement", "other-part5"];
  const treatmentOpts = $derived(TREATMENTS.map((k) => ({ value: k, label: t(`legal.5472.tr.${k}`) })));
  const partyOpts = $derived([{ value: "", label: t("legal.5472.ownerParty") }, ...(fdoc.relatedParties ?? []).map((rp) => ({ value: rp.id, label: rp.name || rp.id }))]);

  const manual = $derived(new Set(events5472(fdoc, y).map((ev) => ev.id)));
  const rows5472 = $derived<LedgerRow5472[]>(
    (irsData.transactions ?? [])
      .map((r, i) => (manual.has(r.id) ? { ...r, _key: `m:${r.id ?? i}`, _manual: true } : { ...r, _key: `b:${r.id}`, _bankId: r.id }))
      .sort((a, b) => (a.date < b.date ? -1 : 1)),
  );

  function updateRow(r: LedgerRow5472, field: "treatment" | "partyId", val: string) {
    if (r._bankId) {
      const mapKey = field === "treatment" ? "treatments" : "parties";
      const next = { ...fdoc[mapKey] } as Record<string, string>;
      if (val) next[r._bankId] = val;
      else delete next[r._bankId];
      void saveExtendedDoc({ ...fdoc, [mapKey]: next });
    } else {
      patchYearBucket("events", String(y), (fdoc.events?.[String(y)] ?? []).map((ev) => (ev.id === r.id ? { ...ev, [field]: val || undefined } : ev)));
    }
  }

  let newEv = $state({ date: "", desc: "", amount: "", treatment: "formation" as Part5472Treatment, partyId: "" });
  $effect(() => {
    if (!newEv.date || (!newEv.desc && !newEv.amount && !newEv.date.startsWith(`${y}-`))) newEv.date = `${y}-01-15`;
  });
  function addEvent() {
    const amt = Number(newEv.amount), evYear = Number(newEv.date.slice(0, 4));
    if (!/^\d{4}-\d{2}-\d{2}$/.test(newEv.date) || !newEv.desc.trim() || !Number.isFinite(amt) || amt === 0 || !Number.isInteger(evYear) || evYear < 1990 || evYear > 2100) return;
    const ev: IrsTxn = { id: `ev-${crypto.randomUUID().slice(0, 8)}`, date: newEv.date, desc: newEv.desc.trim(), amount: amt, treatment: newEv.treatment, ...(newEv.partyId ? { partyId: newEv.partyId } : {}) };
    patchYearBucket("events", String(evYear), [...(fdoc.events?.[String(evYear)] ?? []), ev]);
    if (evYear !== y) toast(`Saved off-bank event under tax year ${evYear} (matching ${ev.date}).`);
    newEv = { ...newEv, date: `${y}-01-15`, desc: "", amount: "" };
  }
  const removeEvent = (id?: string) => id && patchYearBucket("events", String(y), (fdoc.events?.[String(y)] ?? []).filter((ev) => ev.id !== id));

  let newParty = $state({ name: "", address: "", tin: "", residenceCountry: "" });
  function addParty() {
    if (!newParty.name.trim()) return;
    const rp: RelatedParty5472 = {
      id: `rp-${crypto.randomUUID().slice(0, 6)}`,
      name: newParty.name.trim(),
      address: newParty.address.trim() || undefined,
      tin: newParty.tin.trim() || undefined,
      referenceId: defaultReferenceId(p.legalName, newParty.name.trim(), (fdoc.relatedParties?.length ?? 0) + 2),
      businessCountry: newParty.residenceCountry.trim() || undefined,
      residenceCountry: newParty.residenceCountry.trim() || undefined,
      foreign: true,
      relatedToReportingCorp: true,
      relatedTo25Shareholder: true,
    };
    void saveExtendedDoc({ ...fdoc, relatedParties: [...(fdoc.relatedParties ?? []), rp] });
    newParty = { name: "", address: "", tin: "", residenceCountry: "" };
  }
  const removeParty = (id: string) => void saveExtendedDoc({ ...fdoc, relatedParties: (fdoc.relatedParties ?? []).filter((rp) => rp.id !== id) });

  const code = $derived((p.state ?? "").trim().toUpperCase().slice(0, 2));
  const wyStatus = $derived(code === "WY" && p.formed ? wyomingAnnualReportSchedule(p.formed, y <= +String(p.formed).slice(0, 4) ? +String(p.formed).slice(0, 4) + 1 : y) : null);
  const stateText = $derived(
    code === "WY" && wyStatus?.dueDate
      ? t("us.wy.status", { fee: wyStatus.licenseFeeUsd.toFixed(0), due: mdy(wyStatus.dueDate), delinq: mdy(wyStatus.delinquentDissolutionDate!) })
      : ["WY", "DE", "NM"].includes(code)
        ? t(`taxUS.state.${code}`, { amount: fmt(UT.delawareTax ?? usTable(y).delawareTax) })
        : p.state ? t("taxUS.state.other", { state: bidi(p.state) }) : t("taxUS.state.none"),
  );

  const relTags = $derived(relatedPartyTags(tagsDoc()));
  const addRelatedTag = () => saveTags(ensureRelatedPartyTag(tagsDoc(), t("legal.relatedTag")).doc);
  const summaryTiles = $derived([
    { label: t("legal.5472.partIVTitle"), value: p4.total },
    { label: t("legal.5472.partVOnlyTitle"), value: p5.total },
    { label: `Line 1f / 1h (${formSet.length}× 5472)`, value: p4.total + (corp ? 0 : p5.total) },
  ]);

  const steps: Step[] = $derived([
    { ok: !issues.length, title: t("taxUS.details"), text: issues.length ? t("legal.5472.blocked", { n: issues.length }) : t("taxUS.detailsOk"), href: issues.length ? "/taxes/form?view=fields" : undefined },
    ...(broken.length ? [{ ok: false as const, title: t("legal.brokenSplits", { n: broken.length }), text: t("legal.brokenSplitsText"), href: "/transactions" }] : []),
    { ok: !ask.length, title: t("taxUS.categorized"), text: ask.length ? t("taxUS.uncategorized", { n: ask.length, y }) : t("taxUS.allCategorized", { n: yts.length, y }), href: ask.length ? "/review" : undefined },
    { ok: null, title: t("taxUS.cc.income"), text: t("taxUS.cc.incomeText", { taxable: fmt(ctax!.taxable), rate: Math.round((UT.corpRate ?? 0.21) * 100), tax: fmt(ctax!.tax) }) },
    { ok: null, title: t("taxUS.cc.5472"), text: t("taxUS.cc.5472Text", { assets: fmt(assets, 2) }) },
    { ok: null, title: t("taxUS.fileBy", { date: mdy(due) }), text: t("taxUS.cc.fileByText", { date: mdy(due), ext: mdy(ext) }) },
    { ok: null, title: t("taxUS.cc.dividends"), text: t("taxUS.cc.dividendsText", { rate: Math.round((UT.treatyDividend ?? 0.25) * 100), date: mdy(duties[2]!.due!) }) },
    { ok: null, title: t("fus.boi.title"), text: t("fus.boi.text") },
    { ok: null, title: t("taxUS.stateFiling"), text: stateText },
    { ok: null, title: t("taxUS.israel"), text: t("taxUS.cc.israelText", { y }) },
  ]);

  const wcols: Column<{ n: number; due: string; amount: number }>[] = $derived([
    { key: "n", label: t("fus.est.payment") },
    { key: "due", label: t("fus.est.due") },
    { key: "amount", label: t("common.amount"), numeric: true },
  ]);
  const cols: Column<LedgerRow5472>[] = $derived([
    { key: "date", label: t("common.date"), class: "w-28" },
    { key: "desc", label: t("common.description"), wrap: true },
    { key: "treatment", label: t("legal.5472.treatment"), class: "w-48" },
    ...(partyOpts.length > 1 ? [{ key: "party", label: t("legal.5472.party"), class: "w-40" }] : []),
    { key: "amount", label: t("common.amount"), numeric: true, class: "w-32" },
  ]);
  const s1042Cols: Column<(typeof rec1042S.rows)[number]>[] = $derived([
    { key: "payer", label: t("us.1042s.payer"), wrap: true },
    { key: "gross", label: t("us.1042s.gross"), numeric: true },
    { key: "withheld", label: t("us.1042s.withheld"), numeric: true },
    { key: "ftc", label: t("us.1042s.ftc"), numeric: true },
    { key: "refund", label: t("us.1042s.refund"), numeric: true },
    { key: "rm", label: t("common.remove"), hideLabel: true, class: "w-10" },
  ]);

  let tab = $state<"file" | "entity" | "forms">("file");
  const tabItems = $derived([{ key: "file", label: t("us5472.tab.file") }, { key: "entity", label: t("us5472.tab.entity") }, ...(!corp ? [{ key: "forms", label: t("us5472.tab.forms") }] : [])]);
</script>

{#snippet stmtPre(text: string, cls = "text-ink")}
  <pre class="overflow-x-auto rounded-panel bg-fill p-3 text-s {cls}" dir="ltr">{text}</pre>
{/snippet}

<div>
  <Button variant="primary" icon="form" href="/taxes/form">{t("tx.openForm")}</Button>

  <div class="mt-4"><Segmented value={tab} onchange={(k) => (tab = k as typeof tab)} label={t("taxUS.autoTitle", { y })} items={tabItems} /></div>

  <div class="mt-4 space-y-4">
    {#if tab === "file"}
      {#if corp}
        <Card flush>
          <ol class="divide-y divide-line">
            {#each steps as s, i (i)}
              <li class="flex flex-wrap items-start gap-x-4 gap-y-2 px-4 py-4 sm:px-4">
                <span class="mt-0 shrink-0 {s.ok === true ? 'text-good' : s.ok === false ? 'text-warn' : 'text-sub'}">
                  {#if s.ok === null}<span class="grid size-5 place-items-center rounded-full border border-line text-s text-sub num">{i + 1}</span>
                  {:else}<Icon name={s.ok ? "check" : "alert"} />{/if}
                </span>
                <div class="min-w-0 flex-1 basis-48">
                  <div class="text-m text-ink">{s.title}</div>
                  <div class="mt-0 text-m text-sub">{s.text}</div>
                </div>
                {#if s.href}<Button size="sm" href={s.href}>{t("taxUS.review")}</Button>{/if}
              </li>
            {/each}
          </ol>
        </Card>
      {/if}

      {#if est}
        <Card title={t("fus.w.title", { y })} description={est.exempt ? t("fus.w.exempt", { min: fmt(UT.fed?.corpEstimateMin ?? 500) }) : t("fus.w.sub", { amount: fmt(est.required) })} flush>
          <Table columns={wcols} rows={est.installments} key={(r) => r.n} caption={t("fus.w.title", { y })} stack>
            {#snippet cell(r, c)}
              {#if c.key === "n"}<span class="text-sub">{t("fus.est.n", { n: r.n })}</span>
              {:else if c.key === "due"}<span class="text-ink num">{mdy(r.due)}</span>
              {:else}<Money value={r.amount} currency={cur} />{/if}
            {/snippet}
          </Table>
        </Card>
      {/if}

      <Card title={t(corp ? "taxUS.cc.ownerTitle" : "taxUS.partVTitle", { y })} flush>
        <div class="grid gap-3 border-b border-line px-4 py-3 sm:grid-cols-3 sm:px-4">
          {#each summaryTiles as tile (tile.label)}
            <div class="rounded-panel bg-fill px-3 py-2">
              <div class="text-s text-sub">{tile.label}</div>
              <div class="mt-0 text-m font-bold text-ink"><Money value={tile.value} currency={cur} /></div>
            </div>
          {/each}
        </div>
        <Table columns={cols} rows={rows5472} key={(r) => r._key}>
          {#snippet cell(r, c)}
            {#if c.key === "date"}<span class="text-sub num">{mdy(r.date)}</span>
            {:else if c.key === "desc"}
              <div class="flex items-center gap-2">
                {#if r._bankId}<button type="button" class="text-start text-ink hover:underline" dir="auto" onclick={() => (S.drawer = r._bankId!)}>{r.desc}</button>
                {:else}<span class="text-ink" dir="auto">{r.desc}</span><IconButton icon="x" size="sm" label={t("common.remove")} onclick={() => removeEvent(r.id)} />{/if}
              </div>
            {:else if c.key === "treatment"}
              <Select variant="pill" label={t("legal.5472.treatment")} value={treatmentOf(r)} options={treatmentOpts} onchange={(v) => updateRow(r, "treatment", v)} />
            {:else if c.key === "party"}
              <Select variant="pill" label={t("legal.5472.party")} value={r.partyId ?? ""} options={partyOpts} onchange={(v) => updateRow(r, "partyId", v)} />
            {:else}<Money value={r.amount} currency={cur} plus />{/if}
          {/snippet}
          {#snippet empty()}<p class="px-4 py-4 text-m text-sub sm:px-4">{t("taxUS.noOwner", { cat: catLabel("equity:owner") })}</p>{/snippet}
        </Table>
        <div class="border-t border-line px-4 py-4 sm:px-4">
          <div class="text-m font-bold text-ink">{t("legal.5472.addEvent")}</div>
          <p class="mt-0 text-s text-sub">{t("legal.5472.addEventHint")}</p>
          <div class="mt-2 grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
            <Input label={t("common.date")} type="date" min={`${y}-01-01`} max={`${y}-12-31`} dir="ltr" bind:value={newEv.date} />
            <Input label={t("common.description")} bind:value={newEv.desc} placeholder="e.g. Doola formation fee" />
            <Input label={t("common.amount")} numeric type="number" step="any" bind:value={newEv.amount} placeholder="+500 / -1200" />
            <Select label={t("legal.5472.treatment")} value={newEv.treatment} options={treatmentOpts} onchange={(v) => (newEv.treatment = v as Part5472Treatment)} />
            <div class="flex items-end"><Button size="sm" icon="plus" onclick={addEvent}>{t("common.add")}</Button></div>
          </div>
        </div>
        <div class="flex flex-wrap items-center gap-3 border-t border-line px-4 py-3 sm:px-4">
          <p class="min-w-0 flex-1 basis-56 text-m text-sub">{t(relTags.size ? "legal.relatedHint" : "legal.relatedHintNone")}</p>
          {#if !relTags.size}<Button size="sm" onclick={addRelatedTag}>{t("legal.relatedAdd")}</Button>{/if}
        </div>
      </Card>

      <Card title={t("us.5472.partVITitle")} description={t("us.5472.partVISub")}>
        <div class="space-y-3">
          <Switch label={t("us.5472.ipEnabled")} checked={!!ipArr.enabled} onchange={(v) => setIpArr({ enabled: v })} />
          {#if ipArr.enabled}
            <Input label={t("us.5472.ipScope")} value={ipArr.scope ?? ""} placeholder="DSP audio plugins, brand IP, and master/publishing music catalog" onchange={(e: Event) => setIpArr({ scope: (e.currentTarget as HTMLInputElement).value })} />
          {/if}
        </div>
      </Card>

      {#if !corp}
        <Card title={t("us.5472.statementsTitle", { y })} description={t("us.5472.ext7004Sub", { fax: ext7004.faxNumberDomestic, due: mdy(ext7004.originalDueDate), ext: mdy(ext7004.extendedDueDate) })}>
          <div class="space-y-3">
            {@render stmtPre(stmtV.markdown)}
            {#if stmtVI.active}{@render stmtPre(stmtVI.markdown)}{/if}
            {@render stmtPre(ext7004.worksheetText, "text-sub")}
          </div>
        </Card>
      {/if}

      {#if corp}<Contractors {y} />{/if}
      <Deadlines {y} />
    {:else if tab === "entity"}
      <Card title={t("legal.5472.partiesTitle")}>
        {#if (fdoc.relatedParties ?? []).length}
          <ul class="mb-3 divide-y divide-line">
            {#each fdoc.relatedParties ?? [] as rp (rp.id)}
              <li class="flex items-center justify-between gap-3 py-2 text-m">
                <span class="min-w-0 flex-1 text-ink" dir="auto">{[rp.name, rp.residenceCountry, rp.tin, rp.referenceId].filter(Boolean).join(" · ")}</span>
                <IconButton icon="x" size="sm" label={t("common.remove")} onclick={() => removeParty(rp.id)} />
              </li>
            {/each}
          </ul>
        {/if}
        <div class="grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
          <Input label={t("common.name")} bind:value={newParty.name} placeholder="English legal name" />
          <Input label={t("taxUS.f.ownerAddress")} bind:value={newParty.address} />
          <Input label={t("taxUS.f.ownerTin")} dir="ltr" bind:value={newParty.tin} />
          <Input label={t("taxUS.f.ownerCountry")} bind:value={newParty.residenceCountry} placeholder="Israel" />
          <div class="flex items-end"><Button size="sm" icon="plus" onclick={addParty}>{t("legal.5472.addParty")}</Button></div>
        </div>
      </Card>
    {:else if !corp}
      <Card title={t("us.w8.title")} description={t("us.w8.sub")}>
        <div class="space-y-3">
          <Input label={t("us.w8.line5")} dir="ltr" value={fdoc.w8Line5Audit ?? ""} placeholder="Leave blank if you have no U.S. SSN/ITIN" onchange={(e: Event) => saveExtendedDoc({ ...fdoc, w8Line5Audit: (e.currentTarget as HTMLInputElement).value.trim() })} />
          {#if w8Check.issues.length}
            <ul class="space-y-1 rounded-panel border border-bad/40 bg-bad/15 p-3 text-m text-ink">
              {#each w8Check.issues as w (w.code)}
                <li><Badge size="sm" tone={w.severity === "P0" ? "bad" : "warn"}>{w.severity}</Badge> <span class="ms-2" dir="auto">{w.message}</span></li>
              {/each}
            </ul>
            {#if w8Check.requires30DayChangeNotice}{@render stmtPre(w8Check.changeInCircumstancesNotice)}{/if}
          {:else if p.ownerTin}
            <p class="rounded-panel bg-good/15 px-3 py-2 text-m text-ink">{t("us.w8.ok", { owner: w8Check.correctedTemplate.line1BeneficialOwnerName, ftin: w8Check.correctedTemplate.line6aForeignTin })}</p>
          {/if}
        </div>
      </Card>

      <Card title={t("us.1042s.title", { y })} description={t("us.1042s.sub")} flush>
        {#if rec1042S.rows.length}
          <Table columns={s1042Cols} rows={rec1042S.rows} key={(r) => r.id ?? r.withholdingAgentName} stack>
            {#snippet cell(r, c)}
              {#if c.key === "payer"}<span class="text-ink" dir="auto">{r.withholdingAgentName}</span>
              {:else if c.key === "gross"}<Money value={r.grossIncomeUsd} currency="USD" />
              {:else if c.key === "withheld"}<Money value={r.federalTaxWithheldUsd} currency="USD" />
              {:else if c.key === "ftc"}<Money value={r.creditableOnIsraeli1324Usd} currency="USD" class="text-good" />
              {:else if c.key === "refund"}<Money value={r.overWithheldRefundableUsd} currency="USD" class={r.overWithheldRefundableUsd > 0 ? "text-warn" : "text-sub"} />
              {:else}<IconButton icon="x" size="sm" label={t("common.remove")} onclick={() => remove1042S(r.id)} />{/if}
            {/snippet}
          </Table>
          <p class="border-t border-line px-4 py-2 text-m {trigger1040Nr.required ? 'text-warn' : 'text-sub'} sm:px-4" dir="auto">{trigger1040Nr.legalReason}</p>
        {/if}
        <div class="grid gap-2 border-t border-line px-4 py-4 sm:grid-cols-4 sm:px-4">
          <Input label={t("us.1042s.payer")} bind:value={new1042.payer} placeholder="DistroKid / Google" />
          <Input label={t("us.1042s.gross")} numeric type="number" step="any" bind:value={new1042.gross} placeholder="1000" />
          <Input label={t("us.1042s.withheld")} numeric type="number" step="any" bind:value={new1042.withheld} placeholder="100" />
          <div class="flex items-end"><Button size="sm" icon="plus" onclick={add1042S}>{t("us.1042s.add")}</Button></div>
        </div>
      </Card>
    {/if}
  </div>
</div>
