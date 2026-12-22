<script lang="ts">
  // US tax for the open LLC: what the IRS needs for the tax year, computed from the books, and the official forms filled from them.
  // Disregarded single-member LLC owned from abroad: Form 5472 + pro forma 1120 (+ Part V / Part VI statements, W-8BEN & 1042-S checks).
  // LLC taxed as a C-corp: its own 1120 + 5472 and the 1120-W estimates.
  import {
    blankFor,
    buildForm7004Extension,
    ccorpObligations,
    corpTax,
    defaultEquity5472Treatment,
    defaultReferenceId,
    evaluate1040NrTrigger,
    form5472Set,
    llcObligations,
    partIV,
    partV,
    partVI,
    reconcile1042S,
    renderPartVIStatement,
    renderPartVStatement,
    requiredPartVII,
    treatmentOf,
    usTable,
    validate5472,
    validateW8Ben,
    wyomingAnnualReportSchedule,
    type Form1042SEntry,
    type IpLicenseArrangement5472,
    type IrsTxn,
    type Part5472Treatment,
    type PartVIIAnswers,
    type RelatedParty5472,
    type UsTable,
  } from "@openbooks/country-us";
  import { brokenSplits, ensureRelatedPartyTag, group, relatedPartyTags } from "@openbooks/core";
  import { S, catLabel, ent, fmt, mdy, saveTags, setProfile, splitsDoc, tagsDoc, taxTable, toast, yearTxns } from "#lib/stores/books.svelte.ts";
  import { bidi, t } from "#lib/i18n.svelte.ts";
  import { Badge, Button, Card, Icon, IconButton, Input, Money, Segmented, Select, Switch, Table, type Column } from "#lib/ui/index.ts";
  import { corpInput, form5472Doc, irsInput, isCorp, ownerTxns, saveForm5472Doc, totalAssets, usNow, type Form5472Doc } from "#lib/ustax/books.ts";
  import Contractors from "./Contractors.svelte";
  import Deadlines from "./Deadlines.svelte";

  type FieldDef = [key: string, type: string, dir: "auto" | "ltr"];
  type ExtendedForm5472Doc = Form5472Doc & { forms1042S?: Record<string, Form1042SEntry[]>; w8Line5Audit?: string };
  type LedgerRow5472 = IrsTxn & { _key: string; _manual?: boolean; _bankId?: string };
  type Step = { ok: boolean | null; title: string; text: string; href?: string };

  let { y }: { y: number } = $props();
  const p = $derived((S.data?.profile ?? {}) as Record<string, any>);
  const cur = $derived(ent().currency ?? "USD");
  const corp = $derived(isCorp(y));
  const yts = $derived(yearTxns(y));
  const owner = $derived(ownerTxns(y));
  const fdoc = $derived(form5472Doc() as ExtendedForm5472Doc);
  const saveExtendedDoc = (next: ExtendedForm5472Doc) => saveForm5472Doc(next);

  const irsData = $derived(irsInput(y));
  const p4 = $derived(partIV(irsData));
  const p5 = $derived(partV(irsData));
  const p6 = $derived(partVI(irsData));
  const formSet = $derived(form5472Set({ ...irsData, de: !corp }));
  const issues = $derived(validate5472({ ...irsData, de: !corp }));
  const formedYear = $derived(p.formed && /^\d{4}/.test(String(p.formed)) ? Number(String(p.formed).slice(0, 4)) : null);
  const preFormation = $derived(formedYear !== null && y < formedYear);
  const blank1120 = $derived(blankFor("1120", y, { allowPriorProForma: !corp }));
  const has1120Blank = $derived(!!blank1120);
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

  const PROFILE_SECTIONS: { id: "company" | "owner" | "countries"; titleKey: string; fields: FieldDef[] }[] = [
    {
      id: "company",
      titleKey: "legal.5472.sectionCompany",
      fields: [["legalName", "text", "auto"], ["ein", "text", "ltr"], ["state", "text", "auto"], ["formed", "date", "ltr"], ["address", "text", "ltr"], ["cityStateZip", "text", "ltr"], ["business", "text", "auto"], ["naics", "text", "ltr"]],
    },
    {
      id: "owner",
      titleKey: "legal.5472.sectionOwner",
      fields: [["owner", "text", "auto"], ["ownerLegalName", "text", "ltr"], ["ownerAddress", "text", "auto"], ["ownerTin", "text", "ltr"], ["ownerReferenceId", "text", "ltr"], ["ownerUsTin", "text", "ltr"]],
    },
    {
      id: "countries",
      titleKey: "legal.5472.sectionCountries",
      fields: [["businessCountries", "text", "auto"], ["taxReturnCountry", "text", "auto"], ["ownerCountry", "text", "auto"], ["ownerBusinessCountry", "text", "auto"], ["ownerCitizenship", "text", "auto"], ["ownerResidence", "text", "auto"]],
    },
  ];
  const OPTIONAL = new Set(["taxReturnCountry", "ownerLegalName", "ownerBusinessCountry", "ownerCitizenship", "ownerResidence", "ownerReferenceId", "ownerUsTin"]);
  const HINT_KEYS = new Set(["businessCountries", "taxReturnCountry"]);
  const labelFor = (k: string) =>
    k === "ownerReferenceId" || k === "ownerUsTin"
      ? t(`us.5472.${k}`)
      : ["ownerLegalName", "ownerBusinessCountry", "ownerCitizenship", "ownerResidence"].includes(k)
        ? t(`legal.5472.${k}`)
        : t(`taxUS.f.${k}`);

  const nonAsciiIssues = $derived(issues.filter((i) => i.code === "nonAscii"));
  const invalidIdIssues = $derived(issues.filter((i) => i.code === "invalidReferenceId" || i.code === "invalidIdentifier"));
  const missingIssues = $derived(issues.filter((i) => i.code === "missing"));
  const partVII = $derived((p.partVII ?? {}) as PartVIIAnswers);
  const partVIIQuestions = $derived(requiredPartVII(!corp, partVII));
  const setPartVII = (k: keyof PartVIIAnswers, v: boolean) => setProfile({ partVII: { ...partVII, [k]: v } });
  const confirmAllNo = () => {
    const next: PartVIIAnswers = { ...partVII };
    for (const q of requiredPartVII(!corp, { ...partVII, q37: false })) next[q] = false;
    void setProfile({ partVII: next });
  };
  const assignDefaultRefId = () => void setProfile({ ownerReferenceId: defaultReferenceId(p.legalName, p.ownerLegalName || p.owner, 1) });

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

  const rows5472 = $derived<LedgerRow5472[]>(
    [
      ...owner.map((x) => ({
        _key: `b:${x.id}`,
        _bankId: x.id,
        id: x.id,
        date: x.date,
        desc: x.memo ? `${x.desc} · ${x.memo}` : x.desc,
        amount: x.amount,
        ...(group(x.category) === "equity" ? {} : { related: true }),
        treatment: fdoc.treatments?.[x.id] ?? (group(x.category) === "equity" ? defaultEquity5472Treatment(x) : undefined),
        partyId: fdoc.parties?.[x.id],
      })),
      ...(fdoc.events?.[String(y)] ?? []).filter((ev) => !ev.date || ev.date.startsWith(`${y}-`)).map((ev, i) => ({ ...ev, _key: `m:${ev.id ?? i}`, _manual: true })),
    ].sort((a, b) => (a.date < b.date ? -1 : 1)),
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

  // auto-fill & live PDF preview: official IRS PDFs loaded on demand (pdf-lib is ~1 MB)
  let filling = $state(false);
  let fillErr = $state<string | null>(null);
  async function fill(kind: "packet" | "5472" | "1120" | "partv") {
    filling = true;
    fillErr = null;
    try {
      const irs = await import("./pdf.ts");
      const d = corp ? corpInput(y) : irsData;
      const name = (p.legalName ?? "LLC").replace(/\W+/g, "-");
      if (kind === "packet") irs.download(await irs.filingPacket(d), `${name}-${y}-${corp ? "1120-5472" : "5472-1120"}-packet.pdf`);
      else if (kind === "5472") irs.download(await irs.fill5472({ ...d, de: !corp }), `${name}-${y}-f5472.pdf`);
      else if (kind === "partv") irs.download(await irs.fillPartVStatementPdf(d), `${name}-${y}-part-v-statement.pdf`);
      else irs.download(await irs.fill1120(d), `${name}-${y}-f1120${corp ? "" : "-pro-forma"}.pdf`);
    } catch (e) {
      const irs = await import("./pdf.ts");
      fillErr = e instanceof irs.UnfilledFields
        ? t("legal.unfilled", { form: e.form, list: e.fields.join(", ") })
        : e instanceof irs.NoBlank
          ? t("legal.noBlank", { form: e.form, y: e.year })
          : t("taxUS.fillError", { msg: bidi((e as Error).message) });
    } finally {
      filling = false;
    }
  }

  // Locked repeatable business & owner identity: grayed-out read-only by default so you never typo EIN/address/FTIN.
  let editingIdentity = $state(false);
  const IDENTITY_SUMMARY: { key: string; labelKey?: string; dir?: "ltr" | "auto" }[] = [
    { key: "legalName", dir: "auto" },
    { key: "ein", dir: "ltr" },
    { key: "state", dir: "auto" },
    { key: "formed", dir: "ltr" },
    { key: "address", dir: "ltr" },
    { key: "cityStateZip", dir: "ltr" },
    { key: "naics", dir: "ltr" },
    { key: "business", dir: "auto" },
    { key: "ownerLegalName", dir: "ltr" },
    { key: "ownerAddress", dir: "auto" },
    { key: "ownerTin", dir: "ltr" },
    { key: "ownerReferenceId", dir: "ltr" },
  ];

  // Live actual filled IRS PDF preview (Blob URL rendered inside <iframe>, revoked cleanly on refresh/unmount).
  type PreviewKind = "5472" | "1120" | "partv" | "packet";
  let previewKind = $state<PreviewKind>("5472");
  let previewOpen = $state(true);
  let previewUrl = $state<string | null>(null);
  let previewBusy = $state(false);
  let previewErr = $state<string | null>(null);
  let previewSeq = 0;

  const previewItems = $derived([
    { key: "5472", label: "Form 5472" },
    ...(has1120Blank ? [{ key: "1120", label: corp ? "Form 1120" : "Pro-Forma 1120" }] : []),
    ...(!corp ? [{ key: "partv", label: t("us.5472.previewPartV") }] : []),
    ...(has1120Blank ? [{ key: "packet", label: t("taxUS.packet") }] : []),
  ]);

  const previewFingerprint = $derived.by(() =>
    JSON.stringify({
      y,
      corp,
      kind: previewKind,
      p4: p4.total,
      p5: p5.total,
      p5n: p5.rows.length,
      p6: p6.active,
      assets,
      legalName: p.legalName ?? "",
      ein: p.ein ?? "",
      state: p.state ?? "",
      formed: p.formed ?? "",
      address: p.address ?? "",
      cityStateZip: p.cityStateZip ?? "",
      naics: p.naics ?? "",
      business: p.business ?? "",
      owner: p.owner ?? "",
      ownerLegalName: p.ownerLegalName ?? "",
      ownerAddress: p.ownerAddress ?? "",
      ownerTin: p.ownerTin ?? "",
      ownerReferenceId: p.ownerReferenceId ?? "",
      ownerUsTin: p.ownerUsTin ?? "",
      partVII: p.partVII ?? {},
      ipScope: ipArr.scope ?? "",
    }),
  );

  async function renderPreview(kind: PreviewKind) {
    if (preFormation || issues.length > 0) return;
    const seq = ++previewSeq;
    previewBusy = true;
    previewErr = null;
    try {
      const irs = await import("./pdf.ts");
      const d = corp ? corpInput(y) : irsData;
      const bytes =
        kind === "packet"
          ? await irs.filingPacket(d)
          : kind === "1120"
            ? await irs.fill1120(d)
            : kind === "partv"
              ? await irs.fillPartVStatementPdf(d)
              : await irs.fill5472({ ...d, de: !corp });
      if (seq !== previewSeq) return;
      const nextUrl = URL.createObjectURL(new Blob([bytes as BlobPart], { type: "application/pdf" }));
      if (previewUrl) URL.revokeObjectURL(previewUrl);
      previewUrl = nextUrl;
    } catch (e) {
      if (seq !== previewSeq) return;
      const irs = await import("./pdf.ts");
      previewErr = e instanceof irs.UnfilledFields
        ? t("legal.unfilled", { form: e.form, list: e.fields.join(", ") })
        : e instanceof irs.NoBlank
          ? t("legal.noBlank", { form: e.form, y: e.year })
          : (e as Error).message;
    } finally {
      if (seq === previewSeq) previewBusy = false;
    }
  }

  $effect(() => {
    void previewFingerprint;
    if (!previewOpen || tab !== "file" || preFormation || issues.length > 0) return;
    if ((previewKind === "1120" || previewKind === "packet") && !has1120Blank) {
      previewKind = "5472";
      return;
    }
    const timer = setTimeout(() => {
      void renderPreview(previewKind);
    }, 150);
    return () => clearTimeout(timer);
  });

  $effect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  });

  const relTags = $derived(relatedPartyTags(tagsDoc()));
  const addRelatedTag = () => saveTags(ensureRelatedPartyTag(tagsDoc(), t("legal.relatedTag")).doc);
  const summaryTiles = $derived([
    { label: t("legal.5472.partIVTitle"), value: p4.total },
    { label: t("legal.5472.partVOnlyTitle"), value: p5.total },
    { label: `Line 1f / 1h (${formSet.length}× 5472)`, value: p4.total + (corp ? 0 : p5.total) },
  ]);

  const steps: Step[] = $derived([
    { ok: !issues.length, title: t("taxUS.details"), text: issues.length ? t("legal.5472.blocked", { n: issues.length }) : t("taxUS.detailsOk") },
    ...(broken.length ? [{ ok: false as const, title: t("legal.brokenSplits", { n: broken.length }), text: t("legal.brokenSplitsText"), href: "/transactions" }] : []),
    { ok: !ask.length, title: t("taxUS.categorized"), text: ask.length ? t("taxUS.uncategorized", { n: ask.length, y }) : t("taxUS.allCategorized", { n: yts.length, y }), href: ask.length ? "/review" : undefined },
    ...(corp
      ? [
          { ok: null, title: t("taxUS.cc.income"), text: t("taxUS.cc.incomeText", { taxable: fmt(ctax!.taxable), rate: Math.round((UT.corpRate ?? 0.21) * 100), tax: fmt(ctax!.tax) }) },
          { ok: null, title: t("taxUS.cc.5472"), text: t("taxUS.cc.5472Text", { assets: fmt(assets, 2) }) },
          { ok: null, title: t("taxUS.fileBy", { date: mdy(due) }), text: t("taxUS.cc.fileByText", { date: mdy(due), ext: mdy(ext) }) },
          { ok: null, title: t("taxUS.cc.dividends"), text: t("taxUS.cc.dividendsText", { rate: Math.round((UT.treatyDividend ?? 0.25) * 100), date: mdy(duties[2]!.due!) }) },
        ]
      : [
          { ok: true, title: t("taxUS.partV"), text: `${t("legal.5472.partIVTitle")}: ${fmt(p4.total, 2)} · ${t("legal.5472.partVOnlyTitle")}: ${fmt(p5.total, 2)}${p6.active ? " · Part VI ✓" : ""} (${formSet.length}× 5472)` },
          { ok: null, title: t("taxUS.fill5472"), text: t("taxUS.fill5472Text", { assets: fmt(assets, 2) }) },
          { ok: null, title: t("taxUS.proForma"), text: t("taxUS.proFormaText") },
          { ok: null, title: t("taxUS.fileBy", { date: mdy(due) }), text: t("taxUS.fileByText", { ext: mdy(ext) }) },
        ]),
    { ok: null, title: t("fus.boi.title"), text: t("fus.boi.text") },
    { ok: null, title: t("taxUS.stateFiling"), text: stateText },
    { ok: null, title: t("taxUS.israel"), text: t(corp ? "taxUS.cc.israelText" : "taxUS.israelText", { y }) },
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

{#snippet stmtPre(text: string, cls = "text-ink-2")}
  <pre class="overflow-x-auto rounded-xl bg-fill p-3 text-[12px] {cls}" dir="ltr">{text}</pre>
{/snippet}

<div>
  {#if preFormation && formedYear}
    <div class="mb-4 flex items-start gap-3 rounded-2xl border border-ok/35 bg-ok/8 px-4 py-4 sm:px-5">
      <span class="grid size-9 shrink-0 place-items-center rounded-full bg-ok/15 text-ok"><Icon name="check" size={18} /></span>
      <div class="min-w-0 flex-1">
        <div class="text-[14px] font-medium text-ink">{t("us.5472.preFormationTitle", { y })}</div>
        <div class="mt-0.5 text-[13px] text-sub">
          {t("us.5472.preFormationBody", { name: p.legalName || ent().name, formed: mdy(String(p.formed)), y, firstYear: formedYear, dueYear: formedYear + 1 })}
        </div>
      </div>
    </div>
  {/if}
  <div class="flex flex-wrap items-center gap-3 rounded-2xl border {issues.length && !preFormation ? 'border-warn/35 bg-warn/8' : 'border-accent/25 bg-accent/6'} px-4 py-4 sm:px-5">
    <span class="grid size-9 shrink-0 place-items-center rounded-full {issues.length && !preFormation ? 'bg-warn/15 text-warn' : 'bg-accent/15 text-accent-ink'}">
      <Icon name={issues.length && !preFormation ? "alert" : "form"} size={18} />
    </span>
    <div class="min-w-0 flex-1 basis-56">
      <div class="text-[14px] text-ink">{t("taxUS.autoTitle", { y })}</div>
      <div class="text-[13px] text-sub">
        {#if preFormation && formedYear}{t("us.5472.preFormationTitle", { y })}
        {:else if issues.length}{t("legal.5472.blocked", { n: issues.length })}
        {:else if !has1120Blank}{t("legal.5472.no1120Blank", { y })}
        {:else if blank1120?.proFormaPriorYear}{t("us.5472.proFormaBanner", { y, rev: blank1120.pdf.revision })}
        {:else}{t(corp ? "taxUS.cc.autoText" : "taxUS.autoText")}{/if}
      </div>
    </div>
    <div class="flex flex-wrap items-center gap-2">
      <Button size="sm" onclick={() => fill("1120")} disabled={preFormation || filling || !has1120Blank || issues.length > 0}>1120</Button>
      <Button size="sm" onclick={() => fill("5472")} disabled={preFormation || filling || issues.length > 0}>5472{formSet.length > 1 ? ` (×${formSet.length})` : ""}</Button>
      <Button size="sm" variant="primary" icon="download" loading={filling} onclick={() => fill("packet")} disabled={preFormation || filling || !has1120Blank || issues.length > 0}>
        {filling ? t("taxUS.filling") : t("taxUS.packet")}
      </Button>
    </div>
  </div>

  {#if nonAsciiIssues.length || invalidIdIssues.length}
    <div role="alert" class="mt-3 flex items-start gap-3 rounded-2xl border border-bad/30 bg-bad/8 px-4 py-3 text-[13px] text-ink">
      <Icon name="alert" size={16} class="mt-0.5 shrink-0 text-bad" />
      <div class="space-y-1">
        {#each nonAsciiIssues as iss (iss.field)}<div>{t("legal.5472.nonAscii", { field: labelFor(iss.field) })}</div>{/each}
        {#each invalidIdIssues as iss (iss.field)}<div>{t("us.5472.invalidId", { field: labelFor(iss.field), detail: iss.detail ?? "" })}</div>{/each}
      </div>
    </div>
  {/if}

  {#if fillErr}
    <div role="alert" class="mt-3 flex items-start gap-3 rounded-2xl border border-warn/30 bg-warn/8 px-4 py-3 text-[14px] text-ink">
      <span class="mt-0.5 shrink-0 text-warn"><Icon name="alert" size={18} /></span>
      <span class="min-w-0 flex-1" dir="auto">{fillErr}</span>
    </div>
  {/if}

  <div class="mt-4"><Segmented value={tab} onchange={(k) => (tab = k as typeof tab)} size="sm" label={t("taxUS.autoTitle", { y })} items={tabItems} /></div>

  <div class="mt-4 space-y-4">
    {#if tab === "file"}
      <!-- Locked repeatable Business & Owner Identity: auto-filled across 5472, Pro-Forma 1120, Part V, 7004 & W-8BEN -->
      <Card
        title={t("us.5472.identityTitle")}
        description={editingIdentity ? t("us.5472.identityEditHint") : t("us.5472.identityLockedHint")}
      >
        {#snippet actions()}
          <Button
            size="sm"
            variant={editingIdentity ? "primary" : "ghost"}
            icon={editingIdentity ? "lock" : "edit"}
            onclick={() => (editingIdentity = !editingIdentity)}
          >
            {editingIdentity ? t("us.5472.identityLock") : t("us.5472.identityEdit")}
          </Button>
        {/snippet}
        {#if !editingIdentity}
          <dl class="profile grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {#each IDENTITY_SUMMARY as item (item.key)}
              {@const rawVal = item.key === "ownerLegalName" ? (p.ownerLegalName || p.owner || "") : (p[item.key] ?? "")}
              <div class="rounded-xl border border-line bg-side/70 px-3 py-2">
                <dt class="flex items-center justify-between gap-1 text-[11px] font-medium text-sub">
                  <span>{labelFor(item.key)}</span>
                  <Icon name="lock" size={10} class="text-faint" />
                </dt>
                <dd class="mt-0.5 truncate text-[13px] {rawVal ? 'text-ink-2' : 'italic text-warn'}" dir={item.dir ?? "auto"} title={String(rawVal)}>
                  {rawVal ? (item.key === "formed" ? mdy(String(rawVal)) : String(rawVal)) : t("us.5472.identityMissing")}
                </dd>
              </div>
            {/each}
          </dl>
        {:else}
          <div class="profile grid gap-3 sm:grid-cols-2">
            {#each PROFILE_SECTIONS.flatMap((sec) => sec.fields) as [k, type, dir] (k)}
              <Input
                label={labelFor(k)}
                {type}
                {dir}
                value={p[k] ?? ""}
                required={!p[k] && !OPTIONAL.has(k)}
                hint={HINT_KEYS.has(k) ? t(`legal.hint.${k}`) : undefined}
                onchange={(e: Event) => setProfile({ [k]: (e.currentTarget as HTMLInputElement).value })} />
            {/each}
          </div>
        {/if}
      </Card>

      <!-- Live Actual Filled IRS Document Preview -->
      {#if !preFormation}
        <Card title={t("us.5472.previewTitle", { y })} description={t("us.5472.previewSub")}>
          {#snippet actions()}
            <div class="flex flex-wrap items-center gap-1.5">
              {#if previewOpen && !issues.length}
                <Button size="sm" variant="ghost" icon="refresh" loading={previewBusy} onclick={() => void renderPreview(previewKind)}>{t("us.5472.previewRefresh")}</Button>
                {#if previewUrl}
                  <Button size="sm" variant="ghost" icon="external" href={previewUrl} target="_blank">{t("us.5472.previewOpenTab")}</Button>
                {/if}
                <Button size="sm" icon="download" loading={filling} onclick={() => fill(previewKind)}>{t("common.download")}</Button>
              {/if}
              <Button size="sm" variant="ghost" icon={previewOpen ? "chevron-up" : "eye"} onclick={() => (previewOpen = !previewOpen)}>
                {previewOpen ? t("us.5472.previewHide") : t("us.5472.previewShow")}
              </Button>
            </div>
          {/snippet}
          {#if previewOpen}
            <div class="space-y-3">
              <Segmented value={previewKind} onchange={(k) => (previewKind = k as PreviewKind)} size="sm" label={t("us.5472.previewTitle", { y })} items={previewItems} />
              {#if issues.length}
                <div class="rounded-xl border border-warn/30 bg-warn/8 px-3.5 py-3 text-[13px] text-ink">
                  {t("legal.5472.blocked", { n: issues.length })}
                </div>
              {:else if previewErr}
                <div class="rounded-xl border border-bad/30 bg-bad/8 px-3.5 py-3 text-[13px] text-ink">{previewErr}</div>
              {:else if previewUrl}
                <div class="relative overflow-hidden rounded-xl border border-line-strong bg-side">
                  <iframe
                    src={`${previewUrl}#view=FitH&toolbar=1`}
                    title={t("us.5472.previewTitle", { y })}
                    class="h-[720px] w-full bg-white"
                  ></iframe>
                  {#if previewBusy}
                    <div class="pointer-events-none absolute inset-0 grid place-items-center bg-bg/45 backdrop-blur-[1px]">
                      <Badge tone="accent">{t("taxUS.filling")}</Badge>
                    </div>
                  {/if}
                </div>
              {:else}
                <div class="grid h-64 place-items-center rounded-xl border border-line bg-side/60 text-[13px] text-sub">
                  {previewBusy ? t("taxUS.filling") : t("us.5472.previewLoading")}
                </div>
              {/if}
            </div>
          {/if}
        </Card>
      {/if}

      <Card flush>
        <ol class="divide-y divide-line">
          {#each steps as s, i (i)}
            <li class="flex flex-wrap items-start gap-x-4 gap-y-2 px-4 py-4 sm:px-5">
              <span class="mt-0.5 shrink-0 {s.ok === true ? 'text-good' : s.ok === false ? 'text-warn' : 'text-faint'}">
                {#if s.ok === null}<span class="grid size-[18px] place-items-center rounded-full border border-line-strong text-[11px] text-sub num">{i + 1}</span>
                {:else}<Icon name={s.ok ? "check" : "alert"} size={18} />{/if}
              </span>
              <div class="min-w-0 flex-1 basis-48">
                <div class="text-[14px] text-ink">{s.title}</div>
                <div class="mt-0.5 text-[14px] text-sub">{s.text}</div>
              </div>
              {#if s.href}<Button size="sm" href={s.href}>{t("taxUS.review")}</Button>{/if}
            </li>
          {/each}
        </ol>
      </Card>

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
        <div class="grid gap-3 border-b border-line px-4 py-3 sm:grid-cols-3 sm:px-5">
          {#each summaryTiles as tile (tile.label)}
            <div class="rounded-xl bg-fill px-3 py-2">
              <div class="text-[12px] text-sub">{tile.label}</div>
              <div class="mt-0.5 text-[16px] font-medium text-ink"><Money value={tile.value} currency={cur} /></div>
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
          {#snippet empty()}<p class="px-4 py-4 text-[14px] text-sub sm:px-5">{t("taxUS.noOwner", { cat: catLabel("equity:owner") })}</p>{/snippet}
        </Table>
        <div class="border-t border-line px-4 py-3.5 sm:px-5">
          <div class="text-[13px] font-medium text-ink">{t("legal.5472.addEvent")}</div>
          <p class="mt-0.5 text-[12px] text-sub">{t("legal.5472.addEventHint")}</p>
          <div class="mt-2.5 grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
            <Input label={t("common.date")} type="date" min={`${y}-01-01`} max={`${y}-12-31`} dir="ltr" bind:value={newEv.date} />
            <Input label={t("common.description")} bind:value={newEv.desc} placeholder="e.g. Doola formation fee" />
            <Input label={t("common.amount")} numeric type="number" step="any" bind:value={newEv.amount} placeholder="+500 / -1200" />
            <Select label={t("legal.5472.treatment")} value={newEv.treatment} options={treatmentOpts} onchange={(v) => (newEv.treatment = v as Part5472Treatment)} />
            <div class="flex items-end"><Button size="sm" icon="plus" onclick={addEvent}>{t("common.add")}</Button></div>
          </div>
        </div>
        <div class="flex flex-wrap items-center gap-3 border-t border-line px-4 py-3 sm:px-5">
          <p class="min-w-0 flex-1 basis-56 text-[13px] text-sub">{t(relTags.size ? "legal.relatedHint" : "legal.relatedHintNone")}</p>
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
      <Card title={t("legal.5472.partVII")} description={t("legal.5472.partVIISub")}>
        {#snippet actions()}<Button size="sm" variant="ghost" onclick={confirmAllNo}>{t("legal.5472.markAllNo")}</Button>{/snippet}
        <ul class="divide-y divide-line">
          {#each partVIIQuestions as q (q)}
            <li class="flex flex-wrap items-center justify-between gap-3 py-2.5 first:pt-0 last:pb-0">
              <span class="min-w-0 flex-1 basis-60 text-[13px] text-ink-2">{t(`legal.5472.${q}`)}</span>
              <Segmented size="sm" label={t(`legal.5472.${q}`)} value={partVII[q] === true ? "yes" : partVII[q] === false ? "no" : ""} items={[{ key: "yes", label: t("common.yes") }, { key: "no", label: t("common.no") }]} onchange={(v) => setPartVII(q, v === "yes")} />
            </li>
          {/each}
        </ul>
      </Card>

      <Card title={t("legal.5472.partiesTitle")}>
        {#if (fdoc.relatedParties ?? []).length}
          <ul class="mb-3 divide-y divide-line">
            {#each fdoc.relatedParties ?? [] as rp (rp.id)}
              <li class="flex items-center justify-between gap-3 py-2 text-[13px]">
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

      <Card title={t("taxUS.companyOwner")} description={editingIdentity ? t("taxUS.savedWith") : t("us.5472.identityLockedHint")}>
        {#snippet actions()}
          <Button
            size="sm"
            variant={editingIdentity ? "primary" : "ghost"}
            icon={editingIdentity ? "lock" : "edit"}
            onclick={() => (editingIdentity = !editingIdentity)}
          >
            {editingIdentity ? t("us.5472.identityLock") : t("us.5472.identityEdit")}
          </Button>
        {/snippet}
        <div class="profile space-y-5">
          {#each PROFILE_SECTIONS as sec, i (sec.id)}
            <div class={i > 0 ? "border-t border-line pt-4" : ""}>
              <div class="mb-2.5 flex items-center justify-between gap-2">
                <h3 class="text-[12px] font-medium tracking-wide text-sub uppercase">{t(sec.titleKey)}</h3>
                {#if sec.id === "owner" && editingIdentity && !p.ownerReferenceId && !p.ownerUsTin}
                  <Button size="sm" variant="ghost" onclick={assignDefaultRefId}>{t("us.5472.genRefId")}</Button>
                {/if}
              </div>
              <div class="space-y-3">
                {#each sec.fields as [k, type, dir] (k)}
                  <Input
                    label={labelFor(k)}
                    {type}
                    {dir}
                    disabled={!editingIdentity}
                    value={p[k] ?? ""}
                    required={!p[k] && !OPTIONAL.has(k)}
                    hint={HINT_KEYS.has(k) ? t(`legal.hint.${k}`) : undefined}
                    onchange={(e: Event) => setProfile({ [k]: (e.currentTarget as HTMLInputElement).value })} />
                {/each}
              </div>
            </div>
          {/each}
        </div>
        {#if missingIssues.length}<p class="mt-4 text-[12px] text-warn">{t("taxUS.missing", { list: missingIssues.map((m) => labelFor(m.field)).join(", ") })}</p>{/if}
        <p class="mt-4 text-[12px] leading-relaxed text-faint">{t("taxUS.disclaimer")}</p>
      </Card>
    {:else if !corp}
      <Card title={t("us.w8.title")} description={t("us.w8.sub")}>
        <div class="space-y-3">
          <Input label={t("us.w8.line5")} dir="ltr" value={fdoc.w8Line5Audit ?? ""} placeholder="Leave blank if you have no U.S. SSN/ITIN" onchange={(e: Event) => saveExtendedDoc({ ...fdoc, w8Line5Audit: (e.currentTarget as HTMLInputElement).value.trim() })} />
          {#if w8Check.issues.length}
            <ul class="space-y-1.5 rounded-xl border border-bad/30 bg-bad/8 p-3 text-[13px] text-ink">
              {#each w8Check.issues as w (w.code)}
                <li><Badge size="sm" tone={w.severity === "P0" ? "bad" : "warn"}>{w.severity}</Badge> <span class="ms-1.5" dir="auto">{w.message}</span></li>
              {/each}
            </ul>
            {#if w8Check.requires30DayChangeNotice}{@render stmtPre(w8Check.changeInCircumstancesNotice)}{/if}
          {:else if p.ownerTin}
            <p class="rounded-xl bg-good/10 px-3 py-2 text-[13px] text-ink">{t("us.w8.ok", { owner: w8Check.correctedTemplate.line1BeneficialOwnerName, ftin: w8Check.correctedTemplate.line6aForeignTin })}</p>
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
              {:else if c.key === "refund"}<Money value={r.overWithheldRefundableUsd} currency="USD" class={r.overWithheldRefundableUsd > 0 ? "text-warn" : "text-faint"} />
              {:else}<IconButton icon="x" size="sm" label={t("common.remove")} onclick={() => remove1042S(r.id)} />{/if}
            {/snippet}
          </Table>
          <p class="border-t border-line px-4 py-2.5 text-[13px] {trigger1040Nr.required ? 'text-warn' : 'text-sub'} sm:px-5" dir="auto">{trigger1040Nr.legalReason}</p>
        {/if}
        <div class="grid gap-2 border-t border-line px-4 py-3.5 sm:grid-cols-4 sm:px-5">
          <Input label={t("us.1042s.payer")} bind:value={new1042.payer} placeholder="DistroKid / Google" />
          <Input label={t("us.1042s.gross")} numeric type="number" step="any" bind:value={new1042.gross} placeholder="1000" />
          <Input label={t("us.1042s.withheld")} numeric type="number" step="any" bind:value={new1042.withheld} placeholder="100" />
          <div class="flex items-end"><Button size="sm" icon="plus" onclick={add1042S}>{t("us.1042s.add")}</Button></div>
        </div>
      </Card>
    {/if}
  </div>
</div>

<style>
  :global(html[data-private]) .profile :global(input) { filter: blur(6px); }
  :global(html[data-private]) .profile :global(input:focus) { filter: none; }
</style>
