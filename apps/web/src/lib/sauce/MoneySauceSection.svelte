<script lang="ts">
  // "Money Sauce" Opportunity Deck & Pre-Tax Lifestyle Simulator (/taxximizer):
  // 1. Ranked `Haven't Done -> Gain +₪ / +$ / yr` US LLC Treasury, Rail, Royalty, VAT & IIA Tnufa Grant Cards
  // 2. Interactive Home Studio & Hardware Pre-Tax Calculator (25%–33.3% utilities, 33% Mac/GPU, 15% Audio, >₪230 mobile, $214/$171 per-diem + Red Guardrails)
  // 3. 36-Month IDF Soldier Shield (₪112,191 0% IT) & Wrapper Stack Optimizer (KH ₪20,566 + Gemel ₪83,641 vs Pension lockup)
  import type { AssetAccount } from "@openbooks/schema";
  import { isCard } from "@openbooks/core";
  import { vatBooks } from "#lib/filings.svelte.ts";
  import { rateToday } from "#lib/fx.svelte.ts";
  import { t, ltr } from "#lib/i18n.svelte.ts";
  import { scramble } from "#lib/privacy.svelte.ts";
  import {
    buildMoneySauceCards,
    computeHomeStudioSauce,
    computeIdfWrapperOptimizer,
    type HomeStudioInputs,
  } from "./sauce.ts";
  import { S, balances, bizType, doc, isUS, saveDoc, yearTxns } from "#lib/stores/books.svelte.ts";
  import { Badge, Button, Checkbox, Icon, Input, Segmented } from "#lib/ui/index.ts";

  let {
    year,
    revenueIls,
    expensesIls,
    fx,
    serviceMonths = 36,
    dischargeIso = "2025-03-15",
    khDepositedIls = 0,
  }: {
    year: number;
    revenueIls: number;
    expensesIls: number;
    fx: number | null | undefined;
    serviceMonths?: number;
    dischargeIso?: string;
    khDepositedIls?: number;
  } = $props();

  interface SavedSauceDoc {
    done?: string[];
    studio?: Partial<HomeStudioInputs>;
    idfProfitOverride?: number | null;
    idfMonthsOverride?: number | null;
    idfDischargeOverride?: string | null;
  }

  const savedSauce = $derived(doc<SavedSauceDoc>("sauce", {}));
  const doneIds = $derived(savedSauce.done ?? []);
  const usdIls = $derived(fx && fx > 0 ? fx : (rateToday("USD") ?? 3.65));
  const isMurshe = $derived(vatBooks(year) || bizType(year) === "osek-murshe" || bizType(year) === "ltd");

  function toggleDone(id: string) {
    const next = doneIds.includes(id) ? doneIds.filter((x) => x !== id) : [...doneIds, id];
    void saveDoc("sauce", { ...savedSauce, done: next });
  }

  function patchStudio(patch: Partial<HomeStudioInputs>) {
    void saveDoc("sauce", {
      ...savedSauce,
      studio: { ...savedSauce.studio, ...patch },
    });
  }

  // Live signals from the open books
  const todayIso = new Date().toLocaleDateString("sv");
  const cashBal = $derived.by(() => {
    if (!S.data) return 0;
    const b = balances(todayIso);
    return Object.entries(b).reduce((s, [a, v]) => (isCard(a) ? s : s + v), 0);
  });
  const idleUsdCash = $derived(isUS() ? Math.max(0, cashBal) : 35_000);
  const assets = $derived(doc<AssetAccount[]>("assets", []));
  const hasIbkrTbills = $derived(
    assets.some((a) => /ibkr|interactive|tbill|treasury|sgov/i.test(`${a.name} ${a.provider ?? ""}`)),
  );
  const ys = $derived(yearTxns(year));
  const annualUsdCardSpend = $derived.by(() => {
    if (!isUS()) return 14_000;
    const out = ys.filter((x) => x.amount < 0 && x.category.startsWith("expense:")).reduce((s, x) => s + Math.abs(x.amount), 0);
    return Math.max(12_000, out);
  });

  // Studio Simulator reactive inputs
  const st = $derived<HomeStudioInputs>({
    totalRooms: savedSauce.studio?.totalRooms ?? 3.5,
    customSharePct: savedSauce.studio?.customSharePct ?? null,
    arnonaMonthlyIls: savedSauce.studio?.arnonaMonthlyIls ?? 620,
    electricityMonthlyIls: savedSauce.studio?.electricityMonthlyIls ?? 580,
    waterMonthlyIls: savedSauce.studio?.waterMonthlyIls ?? 140,
    vaadBaitMonthlyIls: savedSauce.studio?.vaadBaitMonthlyIls ?? 280,
    fiberInternetMonthlyIls: savedSauce.studio?.fiberInternetMonthlyIls ?? 139,
    computerGpuCapexIls: savedSauce.studio?.computerGpuCapexIls ?? 14_500,
    audioGearCapexIls: savedSauce.studio?.audioGearCapexIls ?? 8_000,
    mobileMonthlyIls: savedSauce.studio?.mobileMonthlyIls ?? 290,
    overseasDays: savedSauce.studio?.overseasDays ?? 7,
    claimSeparateHotelReceipts: savedSauce.studio?.claimSeparateHotelReceipts ?? false,
    marginalTaxAndBlRate: savedSauce.studio?.marginalTaxAndBlRate ?? 0.28,
    isVatRegistered: isMurshe,
    usdIls,
  });

  const studioRes = $derived(computeHomeStudioSauce(st));

  // IDF 36-Month Shield & Wrapper Optimizer
  const idfProfit = $derived(savedSauce.idfProfitOverride ?? Math.max(88_000, revenueIls - expensesIls));
  const idfMonths = $derived(savedSauce.idfMonthsOverride ?? (serviceMonths || 36));
  const idfDischarge = $derived(savedSauce.idfDischargeOverride || dischargeIso || "2025-03-15");

  const idfRes = $derived(
    computeIdfWrapperOptimizer({
      taxableProfitIls: idfProfit,
      serviceMonths: idfMonths,
      dischargeIso: idfDischarge,
      khDepositedIls,
    }),
  );

  const cards = $derived(
    buildMoneySauceCards({
      year,
      usdIls,
      bizType: bizType(year),
      vatRegistered: isMurshe,
      annualRevenueIls: revenueIls,
      annualExpensesIls: expensesIls,
      idleUsdCash,
      usStripeIlsVolumeIls: 120_000,
      annualFxWireVolumeUsd: 45_000,
      annualUsdCardSpend,
      annualRoyaltyGrossUsd: 7_500,
      annualHardwareAndVatSpendIls: st.computerGpuCapexIls + st.audioGearCapexIls + 12_000,
      hasIbkrTbills,
      khFunded: khDepositedIls >= 20_000,
      doneIds,
      studio: st,
      idf: {
        serviceMonths: idfMonths,
        dischargeIso: idfDischarge,
        khDepositedIls,
      },
    }),
  );

  const openCount = $derived(cards.filter((c) => !c.done).length);
  const totalOpenIls = $derived(cards.filter((c) => !c.done).reduce((s, c) => s + c.gainIls, 0));
  const totalOpenUsd = $derived(Math.round(totalOpenIls / usdIls));

  let activeTab = $state<"plays" | "studio" | "idf">("plays");

  const fmtIls = (n: number) => ltr("₪" + Math.round(Math.abs(scramble(n))).toLocaleString("en-US"));
  const fmtUsd = (n: number) => ltr("$" + Math.round(Math.abs(scramble(n))).toLocaleString("en-US"));
  const numVal = (e: Event) => Number((e.currentTarget as HTMLInputElement).value) || 0;
</script>

<section id="money-sauce" class="panel space-y-4 p-4 sm:p-5">
  <div class="flex flex-wrap items-start justify-between gap-3 border-b border-line pb-3.5">
    <div class="min-w-0 flex-1 basis-64">
      <div class="flex items-center gap-2">
        <span class="grid size-6 shrink-0 place-items-center rounded-full bg-good/15 text-good">
          <Icon name="sparkle" size={14} />
        </span>
        <h2 class="text-[16px] font-medium text-ink">{t("sauce.title")}</h2>
      </div>
      <p class="mt-1 text-[13px] text-sub">{t("sauce.sub")}</p>
    </div>

    <div class="text-end">
      <div class="text-[12px] text-sub">{t("sauce.totalOpen")}</div>
      <div class="display num text-[24px] leading-7 text-good">+{fmtIls(totalOpenIls)}</div>
      <div class="text-[12px] text-sub num">{t("sauce.gainUsdYr", { usd: Math.round(Math.abs(scramble(totalOpenUsd))).toLocaleString("en-US") })}</div>
    </div>
  </div>

  <Segmented
    value={activeTab}
    onchange={(k) => (activeTab = k as "plays" | "studio" | "idf")}
    size="sm"
    label={t("sauce.title")}
    items={[
      { key: "plays", label: t("sauce.tab.plays", { n: openCount }) },
      { key: "studio", label: t("sauce.tab.studio") },
      { key: "idf", label: t("sauce.tab.idf") },
    ]} />

  {#if activeTab === "plays"}
    <ul class="divide-y divide-line">
      {#each cards as c (c.id)}
        <li class="py-3.5 first:pt-1 last:pb-0 {c.done ? 'opacity-55' : ''}">
          <div class="flex flex-wrap items-start justify-between gap-3">
            <div class="min-w-0 flex-1 basis-64">
              <div class="flex flex-wrap items-center gap-2">
                <Badge size="sm" tone={c.done ? "neutral" : "good"}>{c.badge}</Badge>
                <a class="text-[11px] text-accent-ink hover:underline" dir="ltr" href={c.sourceUrl} target="_blank" rel="noreferrer">
                  {c.statute}
                </a>
              </div>
              <h3 class="mt-1.5 text-[14px] font-medium text-ink">{t(c.titleKey)}</h3>
              <p class="mt-0.5 text-[13px] font-medium text-good">{t(c.havenotKey, c.havenotParams)}</p>
              <p class="mt-1 text-[13px] text-ink-2">{t(c.detailKey, c.detailParams)}</p>
              {#if c.guardrailKey}
                <p class="mt-1 text-[12px] {c.id === 'ibkr-tbills-871h' || c.id === 'home-studio-pretax' ? 'text-warn' : 'text-faint'}">
                  {t(c.guardrailKey)}
                </p>
              {/if}
            </div>

            <div class="flex shrink-0 flex-col items-end gap-1.5">
              <span class="display num text-[17px] whitespace-nowrap {c.done ? 'text-sub line-through' : 'text-good'}">
                {t("sauce.gainYr", { ils: Math.round(Math.abs(scramble(c.gainIls))).toLocaleString("en-US") })}
              </span>
              <span class="text-[11px] text-sub num">
                {t("sauce.gainUsdYr", { usd: Math.round(Math.abs(scramble(c.gainUsd))).toLocaleString("en-US") })}
              </span>
              <div class="mt-1 flex items-center gap-1.5">
                {#if c.actionHref.startsWith("/taxximizer#studio")}
                  <Button size="sm" variant="secondary" onclick={() => (activeTab = "studio")}>{t("common.open")}</Button>
                {:else if c.actionHref.startsWith("/taxximizer#idf")}
                  <Button size="sm" variant="secondary" onclick={() => (activeTab = "idf")}>{t("common.open")}</Button>
                {:else if !c.actionHref.startsWith("/taxximizer")}
                  <Button size="sm" variant="ghost" href={c.actionHref}>{t("common.open")}</Button>
                {/if}
                <Button size="sm" variant={c.done ? "ghost" : "secondary"} icon={c.done ? "refresh" : "check"} onclick={() => toggleDone(c.id)}>
                  {c.done ? t("sauce.undoDone") : t("sauce.markDone")}
                </Button>
              </div>
            </div>
          </div>
        </li>
      {/each}
    </ul>
  {:else if activeTab === "studio"}
    <div id="studio-sim" class="space-y-4 pt-1">
      <div>
        <h3 class="text-[15px] font-medium text-ink">{t("sauce.studio.title")}</h3>
        <p class="mt-0.5 text-[13px] text-sub">{t("sauce.studio.sub")}</p>
      </div>

      <!-- 4-KPI Studio Output Strip -->
      <div class="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div class="rounded-xl bg-side p-3.5">
          <div class="text-[12px] text-sub">{t("sauce.studio.out.ded")}</div>
          <div class="display num mt-0.5 text-[20px] text-ink">{fmtIls(studioRes.totalAnnualDeductionIls)}</div>
        </div>
        <div class="rounded-xl bg-side p-3.5">
          <div class="text-[12px] text-sub">{t("sauce.studio.out.taxSaved")}</div>
          <div class="display num mt-0.5 text-[20px] text-good">+{fmtIls(studioRes.incomeTaxAndBlSavedIls)}</div>
        </div>
        <div class="rounded-xl bg-side p-3.5">
          <div class="text-[12px] text-sub">{t("sauce.studio.out.vatBack")}</div>
          <div class="display num mt-0.5 text-[20px] {isMurshe ? 'text-good' : 'text-sub'}">+{fmtIls(studioRes.inputVatRecoveredIls)}</div>
        </div>
        <div class="rounded-xl border border-good/30 bg-good/8 p-3.5">
          <div class="text-[12px] text-sub">{t("sauce.studio.out.totalGain")}</div>
          <div class="display num mt-0.5 text-[22px] text-good">
            +{fmtIls(studioRes.totalAnnualCashGainIls)}
            <span class="text-[12px] font-normal text-sub">({fmtUsd(studioRes.totalAnnualCashGainUsd)})</span>
          </div>
        </div>
      </div>

      <!-- Room / Share Slider + Inputs -->
      <div class="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <div class="rounded-xl border border-line p-3">
          <div class="flex items-center justify-between text-[13px]">
            <label for="studio-rooms" class="text-ink-2">{t("sauce.studio.rooms")}: <strong class="num">{st.totalRooms}</strong></label>
            <Badge size="sm" tone="accent">{t("sauce.studio.share", { pct: studioRes.studioSharePct })}</Badge>
          </div>
          <input
            id="studio-rooms"
            type="range"
            min="3"
            max="5"
            step="0.5"
            value={st.totalRooms}
            oninput={(e) => patchStudio({ totalRooms: numVal(e), customSharePct: null })}
            class="mt-2 w-full accent-accent" />
          <div class="mt-1 flex justify-between text-[11px] text-faint num" dir="ltr">
            <span>3 rm (33.3%)</span>
            <span>3.5 rm (28.6%)</span>
            <span>4 rm (25.0%)</span>
          </div>
        </div>

        <Input numeric type="number" label={t("sauce.studio.arnona")} value={st.arnonaMonthlyIls} onchange={(e) => patchStudio({ arnonaMonthlyIls: numVal(e) })} />
        <Input numeric type="number" label={t("sauce.studio.elec")} value={st.electricityMonthlyIls} onchange={(e) => patchStudio({ electricityMonthlyIls: numVal(e) })} />
        <Input numeric type="number" label={t("sauce.studio.water")} value={st.waterMonthlyIls} onchange={(e) => patchStudio({ waterMonthlyIls: numVal(e) })} />
        <Input numeric type="number" label={t("sauce.studio.vaad")} value={st.vaadBaitMonthlyIls} onchange={(e) => patchStudio({ vaadBaitMonthlyIls: numVal(e) })} />
        <Input numeric type="number" label={t("sauce.studio.fiber")} value={st.fiberInternetMonthlyIls} onchange={(e) => patchStudio({ fiberInternetMonthlyIls: numVal(e) })} />
        <Input numeric type="number" label={t("sauce.studio.comp")} value={st.computerGpuCapexIls} onchange={(e) => patchStudio({ computerGpuCapexIls: numVal(e) })} />
        <Input numeric type="number" label={t("sauce.studio.audio")} value={st.audioGearCapexIls} onchange={(e) => patchStudio({ audioGearCapexIls: numVal(e) })} />
        <Input numeric type="number" label={t("sauce.studio.mobile")} value={st.mobileMonthlyIls} onchange={(e) => patchStudio({ mobileMonthlyIls: numVal(e) })} />
        <Input numeric type="number" label={t("sauce.studio.days")} value={st.overseasDays} onchange={(e) => patchStudio({ overseasDays: numVal(e) })} />
        <Input
          numeric
          type="number"
          label={t("sauce.studio.rate")}
          value={Math.round(st.marginalTaxAndBlRate * 100)}
          onchange={(e) => patchStudio({ marginalTaxAndBlRate: Math.min(60, Math.max(0, numVal(e))) / 100 })} />
        <div class="flex items-center pt-2">
          <Checkbox
            label={t("sauce.studio.hotelToggle")}
            checked={st.claimSeparateHotelReceipts}
            onchange={(v) => patchStudio({ claimSeparateHotelReceipts: v })} />
        </div>
      </div>

      <!-- Component Breakdown -->
      <div class="grid gap-2 rounded-xl bg-side p-3.5 text-[13px] sm:grid-cols-5">
        <div>
          <div class="text-[11px] text-sub">{t("sauce.studio.bd.utils", { pct: studioRes.studioSharePct })}</div>
          <div class="num font-medium text-ink">{fmtIls(studioRes.utilitiesDeductibleAnnualIls)}</div>
        </div>
        <div>
          <div class="text-[11px] text-sub">{t("sauce.studio.bd.comp")}</div>
          <div class="num font-medium text-ink">{fmtIls(studioRes.computerDepreciationAnnualIls)}</div>
        </div>
        <div>
          <div class="text-[11px] text-sub">{t("sauce.studio.bd.audio")}</div>
          <div class="num font-medium text-ink">{fmtIls(studioRes.audioDepreciationAnnualIls)}</div>
        </div>
        <div>
          <div class="text-[11px] text-sub">{t("sauce.studio.bd.mobile")}</div>
          <div class="num font-medium text-ink">{fmtIls(studioRes.mobileDeductibleAnnualIls)}</div>
        </div>
        <div>
          <div class="text-[11px] text-sub">{t("sauce.studio.bd.perDiem", { rate: studioRes.overseasPerDiemRateUsd })}</div>
          <div class="num font-medium text-ink">{fmtIls(studioRes.overseasPerDiemAnnualIls)}</div>
        </div>
      </div>

      <!-- Explicit Red Statutory Guardrails -->
      <div class="grid gap-3 sm:grid-cols-2">
        {#each studioRes.guardrails as g (g.id)}
          <div role="alert" class="rounded-xl border border-bad/35 bg-bad/8 p-3.5 text-[13px]">
            <div class="flex items-center gap-2 font-medium text-bad">
              <Icon name="alert" size={15} class="shrink-0" />
              <span>{t(g.titleKey)}</span>
            </div>
            <p class="mt-1 text-[12px] text-ink-2">{t(g.detailKey)}</p>
            <div class="mt-1.5 font-mono text-[11px] text-faint" dir="ltr">{g.statute}</div>
          </div>
        {/each}
      </div>
    </div>
  {:else}
    <!-- 36-Month IDF Soldier Shield & Wrapper Stack Optimizer -->
    <div id="idf-wrappers" class="space-y-4 pt-1">
      <div>
        <h3 class="text-[15px] font-medium text-ink">{t("sauce.idf.title")}</h3>
        <p class="mt-0.5 text-[13px] text-sub">{t("sauce.idf.sub", { exp: idfRes.shieldExpiresYm })}</p>
      </div>

      <div class="grid gap-3 sm:grid-cols-3">
        <Input
          numeric
          type="number"
          label={t("sauce.idf.profit")}
          value={idfProfit}
          onchange={(e) => saveDoc("sauce", { ...savedSauce, idfProfitOverride: numVal(e) })} />
        <Input
          numeric
          type="number"
          label={t("sauce.idf.months")}
          value={idfMonths}
          onchange={(e) => saveDoc("sauce", { ...savedSauce, idfMonthsOverride: numVal(e) })} />
        <Input
          type="date"
          dir="ltr"
          label={t("sauce.idf.discharge")}
          value={idfDischarge}
          onchange={(e) => saveDoc("sauce", { ...savedSauce, idfDischargeOverride: (e.currentTarget as HTMLInputElement).value })} />
      </div>

      <div class="grid gap-3 sm:grid-cols-3">
        <div class="rounded-xl bg-side p-3.5">
          <div class="text-[12px] text-sub">{t("sauce.idf.zeroCeil")} ({idfRes.totalCreditPoints.toFixed(2)} pts)</div>
          <div class="display num mt-0.5 text-[22px] text-good">{fmtIls(idfRes.zeroItCeilingIls)}</div>
        </div>
        <div class="rounded-xl bg-side p-3.5">
          <div class="text-[12px] text-sub">{t("sauce.idf.headroom")}</div>
          <div class="display num mt-0.5 text-[22px] text-ink">{fmtIls(idfRes.unusedZeroItHeadroomIls)}</div>
        </div>
        <div class="rounded-xl bg-side p-3.5">
          <div class="text-[12px] text-sub">{t("sauce.idf.mandPen")}</div>
          <div class="display num mt-0.5 text-[22px] text-ink">{fmtIls(idfRes.mandatoryPensionFloorIls)}</div>
        </div>
      </div>

      {#if idfRes.inZeroItZone}
        <div role="note" class="flex items-center gap-2 rounded-xl border border-warn/35 bg-warn/8 px-3.5 py-2.5 text-[13px] text-warn">
          <Icon name="alert" size={16} class="shrink-0" />
          <span class="font-medium">{t("sauce.idf.volPenWarn")}</span>
        </div>
      {/if}

      <ul class="divide-y divide-line border-t border-line">
        <li class="py-3">
          <div class="text-[14px] font-medium text-ink">{t("sauce.idf.khTitle", { cap: idfRes.khAnnualCapIls.toLocaleString("en-US") })}</div>
          <p class="mt-0.5 text-[13px] text-sub">{t("sauce.idf.khBody")}</p>
        </li>
        <li class="py-3">
          <div class="text-[14px] font-medium text-ink">{t("sauce.idf.gemelTitle", { cap: idfRes.gemelInvAnnualCapIls.toLocaleString("en-US") })}</div>
          <p class="mt-0.5 text-[13px] text-sub">{t("sauce.idf.gemelBody")}</p>
        </li>
        <li class="py-3">
          <div class="text-[14px] font-medium text-ink">{t("sauce.idf.decTitle", { exp: idfRes.shieldExpiresYm })}</div>
          <p class="mt-0.5 text-[13px] text-sub">
            {t("sauce.idf.decBody", {
              exp: idfRes.shieldExpiresYm,
              headroom: idfRes.unusedZeroItHeadroomIls.toLocaleString("en-US"),
              save: idfRes.decemberPullForwardTaxSavedIls.toLocaleString("en-US"),
            })}
          </p>
        </li>
      </ul>
    </div>
  {/if}
</section>
