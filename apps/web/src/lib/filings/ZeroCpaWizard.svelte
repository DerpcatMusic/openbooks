<script lang="ts">
  // Zero-CPA Self-Filing & Audit Bundle Hub (/filings):
  // 1. Form 1301 Full-Online (`דו"ח שנתי מלא ליחיד`) screen-by-screen box values + Zair/Box-030 guardrail
  // 2. Online Form 150 JSON (`עדכון סכמה טופס 150.json` — ITA Circular 04/2026) + Year-1 Articles/OA check
  // 3. Bituach Leumi Form 672 4x/year quarterly slot status (`Mar 20`, `Jun 20`, `Sep 20`, `Dec 10`) + Box `030` guide
  // 4. 1-Click `/api/zero-cpa-bundle` ZIP Download (6-folder 26 CFR §1.6038A-3(c) IRS defense + OPENFRMT 1.31 + AML/Landlord + Mortgage 1-Pager)
  import { todayIso as getTodayIso } from "@openbooks/core";
  import { paidTotal, uniformDocs, uniformFiles, type CustomerDoc, type InvoiceDoc } from "@openbooks/country-il";
  import { withEntity } from "#lib/api.ts";
  import { bizFor } from "#lib/crossborder.svelte.ts";
  import { download, il, isIL } from "#lib/filings.svelte.ts";
  import { rateToday } from "#lib/fx.svelte.ts";
  import { ltr, t } from "#lib/i18n.svelte.ts";
  import { personNow } from "#lib/person.ts";
  import { S, bizType, doc, ent, saveDoc, toast, yearTxns } from "#lib/stores/books.svelte.ts";
  import { Badge, Button, Icon, Segmented, type IconName, type Tone } from "#lib/ui/index.ts";
  import { ilYear } from "../../routes/tax/il/il.ts";
  import { build1301PortalBoxes, buildBtl672Schedule, buildClientZeroCpaBundleZip, buildOnlineForm150Payload } from "./zero-cpa.ts";

  let { year }: { year: number } = $props();

  const zDoc = $derived(doc<{ used672?: Record<string, number[]> }>("zcpa", {}));
  const usedSlots = $derived(zDoc.used672?.[String(year)] ?? []);
  const usdIls = $derived(rateToday("USD") ?? 3.65);
  const todayIso = getTodayIso();
  const ilSet = $derived(il());

  const toggleSlot = (slot: number) => {
    const next = usedSlots.includes(slot) ? usedSlots.filter((s) => s !== slot) : [...usedSlots, slot].sort();
    void saveDoc("zcpa", { ...zDoc, used672: { ...zDoc.used672, [String(year)]: next } });
  };

  // Pull live Form 1301 figures when IL books are open, or synthesize from cross-entity `bizFor(year)` when US LLC is open
  const allBiz = $derived.by(() => {
    const b = bizFor(year);
    return b && !("error" in b) ? b : [];
  });

  const ilModel = $derived.by(() => {
    if (S.data && isIL(year)) {
      const r = ilYear(year);
      return {
        zair: r.zair,
        zairExcluded: r.zairExcluded,
        turnoverIls: r.turnover,
        netProfitIls: Math.max(0, r.zair ? r.turnover * 0.7 : r.turnover - r.expenses),
        foreignIncomeIls: r.f1324.income,
        foreignTaxCreditIls: r.f1324.credit,
        btlPaidAnnualIls: paidTotal(ilSet.advancesPaid, year, "bl"),
        box030Override: r.f["030"],
        pension135Ils: (Number(r.v("135")) || 0) + (Number(r.v("268")) || 0),
        kh136Ils: Number(r.v("136")) || 0,
        donations037Ils: Number(r.v("037")) || 0,
        serviceMonths: Number(r.p.serviceMonths ?? 36) || 36,
        dischargeIso: String(r.p.discharge ?? ""),
      };
    }
    const sibIl = allBiz.find((b) => b.year.country === "il");
    const sibUs = allBiz.find((b) => b.year.country === "us");
    return {
      zair: false,
      zairExcluded: Boolean(sibUs),
      turnoverIls: sibIl?.year.revenue ?? 0,
      netProfitIls: sibIl ? Math.max(0, sibIl.year.revenue - sibIl.year.expenses) : 0,
      foreignIncomeIls: sibUs ? Math.max(0, (sibUs.year.revenue - sibUs.year.expenses) * usdIls) : 0,
      foreignTaxCreditIls: 0,
      btlPaidAnnualIls: paidTotal(ilSet.advancesPaid, year, "bl"),
      pension135Ils: 0,
      kh136Ils: 0,
      donations037Ils: 0,
      serviceMonths: Number(personNow()?.facts?.serviceMonths ?? 36) || 36,
      dischargeIso: String(personNow()?.facts?.dischargeDate ?? ""),
    };
  });

  const portal1301 = $derived(build1301PortalBoxes({ year, ...ilModel }));

  // Foreign LLC Form 150 JSON (Circular 04/2026)
  const usHolding = $derived.by(() => {
    const usBiz = allBiz.find((b) => b.year.country === "us");
    const prof = (S.data?.profile ?? {}) as Record<string, unknown>;
    if (usBiz) {
      return {
        entity: usBiz.entity.id,
        entityName: usBiz.entity.name || usBiz.entity.short || "Dolmen Gate Media LLC",
        ein: String(usBiz.profile.ein ?? prof.ein ?? "98-0000000"),
        country: "US",
        type: usBiz.year.type || "llc-disregarded",
        formationDate: String(usBiz.profile.formed ?? usBiz.entity.formed ?? `${year}-01-15`),
        ilTreatment: "transparent" as const,
        revenue: usBiz.year.revenue,
        expenses: usBiz.year.expenses,
      };
    }
    const ys = yearTxns(year);
    const inIl = isIL(year);
    return {
      entity: S.e || "us-llc",
      entityName: !inIl ? (ent().name ?? "Dolmen Gate Media LLC") : "Dolmen Gate Media LLC",
      ein: String(prof.ein ?? "98-0000000"),
      country: "US",
      type: (!inIl && bizType(year)) || "llc-disregarded",
      formationDate: String(prof.formed ?? ent().formed ?? `${year}-01-15`),
      ilTreatment: "transparent" as const,
      revenue: inIl ? 0 : ys.filter((x) => x.amount > 0).reduce((s, x) => s + x.amount, 0),
      expenses: inIl ? 0 : ys.filter((x) => x.amount < 0).reduce((s, x) => s + Math.abs(x.amount), 0),
    };
  });

  const ownerName = $derived(
    String(S.data?.profile?.owner ?? `${S.data?.profile?.first ?? ""} ${S.data?.profile?.last ?? ""}`.trim()) || "Owner",
  );
  const ownerId = $derived(String(S.data?.profile?.id ?? personNow()?.facts?.id ?? ilSet.vatId ?? ""));
  const form150 = $derived(buildOnlineForm150Payload({ year, ownerId, ownerName, holding: usHolding, usdIls }));

  // Bituach Leumi Form 672 4x/year Schedule
  const elapsedMonths = $derived(year === Number(todayIso.slice(0, 4)) ? Math.max(1, Number(todayIso.slice(5, 7))) : 12);
  const btl672 = $derived(
    buildBtl672Schedule({
      year,
      todayIso,
      usedSlots,
      declaredMonthlyIls: ilSet.blMonthlyIncome ?? Math.max(4_500, Math.round(ilModel.netProfitIls / 12)),
      actualMonthlyIls: Math.round((ilModel.netProfitIls + ilModel.foreignIncomeIls) / elapsedMonths),
      btlPaidYtdIls: ilModel.btlPaidAnnualIls,
    }),
  );

  let tab = $state<"1301" | "150" | "672" | "bundle">("1301");
  let bundleBusy = $state(false);
  const SLOT_TONE: Record<string, Tone> = { open_now: "good", upcoming: "accent", used: "neutral", closed: "warn" };
  const TABS = ["1301", "150", "672", "bundle"] as const;

  async function copyVal(label: string, val: string) {
    try {
      await navigator.clipboard.writeText(val);
      toast(t("zcpa.1301.copied", { label, val: val.slice(0, 32) }));
    } catch {
      toast(val);
    }
  }

  const downloadForm150 = () => download(form150.filename, form150.json + "\n", "application/json;charset=utf-8");

  async function downloadZeroCpaBundle() {
    bundleBusy = true;
    try {
      try {
        const res = await fetch(withEntity(`/api/zero-cpa-bundle?year=${year}`, S.e));
        const ct = res.headers.get("content-type") ?? "";
        if (res.ok && (ct.includes("zip") || ct.includes("octet-stream"))) {
          download(`openbooks-zero-cpa-bundle-${year}.zip`, await res.blob(), "application/zip");
          toast(t("zcpa.bundleDone"));
          return;
        }
      } catch {
        // Offline / demo / local browser mode — fall through to deterministic client-side compiler
      }

      const openfrmt =
        S.data && ilSet.vatId
          ? uniformFiles({
              business: { vatId: ilSet.vatId, name: ent().name ?? ownerName },
              taxYear: year,
              from: `${year}-01-01`,
              to: `${year}-12-31`,
              generated: { date: todayIso, time: "12:00" },
              primaryId: "100000000000001",
              currency: ent().currency ?? "ILS",
              docs: uniformDocs(doc<InvoiceDoc[]>("invoices", []) as never, doc<CustomerDoc[]>("customers", []), () => "transfer"),
              rows: S.data.txns.map(({ id, date, amount, desc, account, category, source }) => ({ id, date, amount, desc, account, category, source })),
            })
          : null;

      const bytes = buildClientZeroCpaBundleZip({
        year,
        entityId: S.e,
        entityName: ent().name ?? usHolding.entityName,
        ownerName,
        ownerId,
        ein: usHolding.ein,
        vatId: ilSet.vatId,
        usdIls,
        currency: ent().currency ?? "ILS",
        txns: S.data?.txns ?? [],
        boxes1301: portal1301.boxes,
        form150Json: form150.json,
        openfrmt,
      });
      download(`openbooks-zero-cpa-bundle-${year}.zip`, bytes as BlobPart, "application/zip");
      toast(t("zcpa.bundleDone"));
    } finally {
      bundleBusy = false;
    }
  }
</script>

{#snippet warnNote(role: "alert" | "note", icon: IconName, message: string)}
  <div {role} class="flex items-center gap-2 rounded-xl border border-warn/35 bg-warn/8 px-3.5 py-2.5 text-[13px] text-warn">
    <Icon name={icon} size={15} class="shrink-0" />
    <span>{message}</span>
  </div>
{/snippet}

{#snippet kvTile(label: string, value: string, cls = "", dir: "auto" | "ltr" = "auto")}
  <div class="rounded-xl bg-side p-3">
    <div class="text-[11px] text-sub">{label}</div>
    <div class="mt-0.5 text-[14px] text-ink {cls}" {dir}>{value}</div>
  </div>
{/snippet}

<section class="panel space-y-4 p-4 sm:p-5" aria-label={t("zcpa.title")}>
  <div class="flex flex-wrap items-start justify-between gap-3 border-b border-line pb-3.5">
    <div class="min-w-0 flex-1 basis-64">
      <div class="flex items-center gap-2">
        <span class="grid size-6 shrink-0 place-items-center rounded-full bg-accent/15 text-accent-ink">
          <Icon name="shield" size={14} />
        </span>
        <h2 class="text-[16px] font-medium text-ink">{t("zcpa.title")}</h2>
      </div>
      <p class="mt-1 text-[13px] text-sub">{t("zcpa.sub")}</p>
    </div>
    <Button variant="primary" icon="download" loading={bundleBusy} onclick={downloadZeroCpaBundle}>
      {bundleBusy ? t("zcpa.bundleBusy") : t("zcpa.bundleBtn")}
    </Button>
  </div>

  <Segmented
    size="sm"
    label={t("zcpa.title")}
    value={tab}
    onchange={(v) => (tab = v as typeof tab)}
    items={TABS.map((k) => ({ key: k, label: t(`zcpa.tab.${k}`) }))} />

  {#if tab === "1301"}
    <div class="space-y-3">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <p class="text-[13px] text-sub">{t("zcpa.1301.intro")}</p>
        <Button size="sm" variant="ghost" icon="form" href="/tax/il">{t("filings.open.1301")}</Button>
      </div>
      {#if portal1301.zairBox030Conflict}{@render warnNote("alert", "alert", t("zcpa.1301.zairConflict"))}{/if}
      <ul class="divide-y divide-line rounded-xl border border-line bg-side/40">
        {#each portal1301.boxes as bx (bx.box)}
          <li class="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5">
            <div class="min-w-0 flex-1 basis-60">
              <div class="flex flex-wrap items-center gap-2">
                <Badge size="sm" tone="accent">{t("zcpa.1301.screen", { n: bx.screen })}</Badge>
                <span class="text-[14px] font-medium text-ink">{t(bx.labelKey)}</span>
              </div>
              <div class="he mt-0.5 text-[12px] text-ink-2" dir="rtl" lang="he">{bx.heOfficial}</div>
              <div class="mt-0.5 text-[12px] text-faint">{t(bx.noteKey)}</div>
            </div>
            <div class="flex items-center gap-2">
              <code class="num rounded-lg border border-line-strong bg-panel px-3 py-1 text-[14px] font-medium text-ink" dir="auto">
                {bx.box === "TRACK" ? bx.value : ltr(`₪${bx.numericValue.toLocaleString("en-US")}`)}
              </code>
              <Button size="sm" variant="secondary" icon="copy" onclick={() => copyVal(bx.box, bx.value)}>
                {t("zcpa.1301.copyBox", { box: bx.box })}
              </Button>
            </div>
          </li>
        {/each}
      </ul>
    </div>
  {:else if tab === "150"}
    <div class="space-y-3">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <p class="text-[13px] text-sub">{t("zcpa.150.intro")}</p>
        <div class="flex flex-wrap gap-2">
          <Button size="sm" variant="secondary" icon="copy" onclick={() => copyVal("Form 150 JSON", form150.json)}>{t("zcpa.150.copyJson")}</Button>
          <Button size="sm" variant="primary" icon="download" onclick={downloadForm150}>{t("zcpa.150.downloadJson")}</Button>
        </div>
      </div>
      {#if form150.isYearOneIncorporation}{@render warnNote("note", "info", t("zcpa.150.year1Warn"))}{/if}
      <div class="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {@render kvTile(t("common.name"), form150.report.entity.name, "font-medium")}
        {@render kvTile(t("zcpa.150.ein"), form150.report.entity.entityIdOrEin || "—", "num font-mono", "ltr")}
        {@render kvTile(t("zcpa.150.profitIls"), ltr(`₪${Math.round(form150.report.financials.netProfitIls).toLocaleString("en-US")}`), "num font-medium")}
        <div class="rounded-xl bg-side p-3">
          <div class="text-[11px] text-sub">Circular 5/2004 · 4/2002</div>
          <div class="mt-1 flex flex-wrap gap-1.5">
            <Badge size="sm" tone={form150.report.israeliTaxClassification.circular5_2004Elected ? "good" : "warn"}>
              {t("zcpa.150.c5Status", { status: form150.report.israeliTaxClassification.circular5_2004Elected ? "ON" : "OFF" })}
            </Badge>
            <Badge size="sm" tone={form150.report.managementAndControl.deemedIsraeliCorporateResidentRisk ? "bad" : "good"}>
              {form150.report.managementAndControl.risk}
            </Badge>
          </div>
        </div>
      </div>
      <pre class="max-h-56 overflow-auto rounded-xl border border-line bg-side p-3 font-mono text-[11px] leading-relaxed text-ink-2" dir="ltr">{form150.json}</pre>
    </div>
  {:else if tab === "672"}
    <div class="space-y-4">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <p class="min-w-0 flex-1 basis-64 text-[13px] text-sub">{t("zcpa.672.intro")}</p>
        <Badge tone={btl672.meets10PctThreshold ? "warn" : "good"}>
          {t("zcpa.672.drift", { pct: btl672.driftPct, ok: t(btl672.meets10PctThreshold ? "zcpa.672.driftOk" : "zcpa.672.driftLow") })}
        </Badge>
      </div>
      <div class="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {#each btl672.slots as sl (sl.slot)}
          <div class="flex flex-col justify-between rounded-xl border {sl.isDecCashCutoff ? 'border-accent/45 bg-accent/6' : 'border-line bg-side/55'} p-3.5">
            <div>
              <div class="flex items-center justify-between gap-2">
                <span class="text-[13px] font-medium text-ink">{t("zcpa.672.slot", { q: sl.slot, date: sl.label })}</span>
                <Badge size="sm" tone={SLOT_TONE[sl.status]}>{t(`zcpa.672.status.${sl.status}`, { d: Math.max(0, sl.daysLeft) })}</Badge>
              </div>
              <div class="mt-1 font-mono text-[11px] text-sub num" dir="ltr">{sl.cutoffIso}</div>
              {#if sl.isDecCashCutoff}<div class="mt-1.5"><Badge size="sm" tone="accent">{t("zcpa.672.decBadge")}</Badge></div>{/if}
            </div>
            <div class="mt-3 border-t border-line pt-2.5">
              <Button size="sm" variant="ghost" onclick={() => toggleSlot(sl.slot)}>{t(sl.status === "used" ? "zcpa.672.toggleClear" : "zcpa.672.toggleUsed")}</Button>
            </div>
          </div>
        {/each}
      </div>
      <div class="border-t border-line pt-3">
        <div class="text-[13px] font-medium text-ink">{t("zcpa.672.box030GuideTitle")}</div>
        <ol class="mt-1.5 space-y-1 text-[13px] text-sub">
          <li>{t("zcpa.672.box030Step1")}</li>
          <li>{t("zcpa.672.box030Step2")}</li>
          <li>{t("zcpa.672.box030Step3", { est: btl672.estimatedBox030DeductionIls.toLocaleString("en-US") })}</li>
        </ol>
      </div>
    </div>
  {:else}
    <div class="space-y-3">
      <p class="text-[13px] text-sub">{t("zcpa.bundle.intro")}</p>
      <ul class="divide-y divide-line border-t border-line">
        {#each [1, 2, 3, 4] as n (n)}
          <li class="py-3">
            <div class="text-[14px] font-medium text-ink">{t(`zcpa.bundle.p${n}Title`)}</div>
            <p class="mt-0.5 text-[13px] text-sub">{t(`zcpa.bundle.p${n}Desc`)}</p>
          </li>
        {/each}
      </ul>
    </div>
  {/if}
</section>
