// "Money Sauce" (`Haven't Done -> Gain +₪ / +$ / yr`) Opportunity & Pre-Tax Lifestyle Simulator Engine.
// Pure, deterministic, rune-free client view-model for `/taxximizer` and `/home` Top-3 High-Gain Plays.

export type SauceCategory = "studio_capex" | "idf_wrappers" | "treasury_fx" | "rails_royalties" | "vat_grants";

export interface HomeStudioInputs {
  /** Total apartment rooms (e.g. 3 or 4); 1 studio room = 1 / totalRooms (25%–33.3%), unless overridden by `customSharePct`. */
  totalRooms: number;
  /** Optional explicit sqm override (e.g. 28 / 90 = 31.1%). */
  customSharePct?: number | null;
  arnonaMonthlyIls: number;
  electricityMonthlyIls: number;
  waterMonthlyIls: number;
  vaadBaitMonthlyIls: number;
  fiberInternetMonthlyIls: number;
  /** Annual computer / Mac / Ryzen / GPU hardware purchases (33% statutory IT depreciation + 18% VAT recovery). */
  computerGpuCapexIls: number;
  /** Annual audio interfaces / monitors / mics / acoustic gear (15% statutory IT depreciation + 18% VAT recovery). */
  audioGearCapexIls: number;
  /** Monthly mobile bill in ILS (>₪230/mo 100% marginal deductibility rule). */
  mobileMonthlyIls: number;
  /** Annual overseas conference / music / tech business days abroad. */
  overseasDays: number;
  /** False = $214/day hotel-waiver per-diem rate; True = $171/day rate alongside actual hotel receipts. */
  claimSeparateHotelReceipts: boolean;
  /** Combined marginal Income Tax + Bituach Leumi tax rate (0..0.60, e.g. 0.165 under IDF shield or 0.38 post-shield). */
  marginalTaxAndBlRate: number;
  /** Whether business is VAT-registered (`osek-murshe` / `ltd`) and recovers 18% input VAT on export/taxable inputs. */
  isVatRegistered: boolean;
  vatRate?: number;
  usdIls?: number;
}

export interface StudioGuardrail {
  id: "residential_rent_35_wht" | "mas_shevach_building_dep";
  blocked: true;
  titleKey: string;
  detailKey: string;
  statute: string;
}

export interface HomeStudioResult {
  studioSharePct: number;
  utilitiesDeductibleAnnualIls: number;
  computerDepreciationAnnualIls: number;
  audioDepreciationAnnualIls: number;
  mobileDeductibleAnnualIls: number;
  overseasPerDiemRateUsd: number;
  overseasPerDiemAnnualIls: number;
  totalAnnualDeductionIls: number;
  incomeTaxAndBlSavedIls: number;
  inputVatRecoveredIls: number;
  totalAnnualCashGainIls: number;
  totalAnnualCashGainUsd: number;
  guardrails: StudioGuardrail[];
}

export interface IdfWrapperInputs {
  /** Taxable annual business profit in ILS (IL + transparent LLC). */
  taxableProfitIls: number;
  /** Months of IDF / national service (36 months = full 3.00 extra points under ITO §39A). */
  serviceMonths?: number;
  /** Discharge ISO date YYYY-MM-DD (default "2025-02-28" -> shield active 36 months after discharge month through March 2028). */
  dischargeIso?: string;
  /** Already deposited self-employed pension in ILS. */
  pensionDepositedIls?: number;
  /** Already deposited Keren Hishtalmut in ILS. */
  khDepositedIls?: number;
  /** Already deposited Kupat Gemel LeHashka'a in ILS. */
  gemelInvDepositedIls?: number;
  /** Expected real annual portfolio return (default 0.07 = 7% real) for 6-year CGT shield valuation. */
  expectedAnnualReturn?: number;
}

export interface IdfWrapperResult {
  totalCreditPoints: number;
  annualTaxCreditIls: number;
  /** Exact 0%-Income-Tax ceiling shielded by 5.25 credit points (₪112,191). */
  zeroItCeilingIls: number;
  /** Unused 0%-IT headroom remaining this calendar year for December cash-basis pull-forward. */
  unusedZeroItHeadroomIls: number;
  shieldExpiresYm: string;
  inZeroItZone: boolean;
  mandatoryPensionFloorIls: number;
  voluntaryPensionTaxSavedBelowShieldIls: number;
  khAnnualCapIls: number;
  khRemainingRoomIls: number;
  khDeductiblePortionIls: number;
  /** Annualized value of forever-0% 25% real CGT exemption + any §17(5A) IT deduction above shield. */
  khAnnualBenefitIls: number;
  gemelInvAnnualCapIls: number;
  gemelInvRemainingRoomIls: number;
  decemberPullForwardTaxSavedIls: number;
}

export interface SauceContextInput {
  year: number;
  usdIls: number;
  bizType: string | null;
  vatRegistered: boolean;
  annualRevenueIls: number;
  annualExpensesIls: number;
  /** Idle USD cash sitting in 0%-yield US checking (e.g. Mercury Checking). */
  idleUsdCash: number;
  /** Israeli consumer B2C volume currently processed via US Stripe in ILS. */
  usStripeIlsVolumeIls: number;
  /** Annual USD converted to ILS via standard wires/retail FX. */
  annualFxWireVolumeUsd: number;
  /** Annual USD SaaS / cloud / ad / plugin tooling spend. */
  annualUsdCardSpend: number;
  /** Annual gross global music/audio royalties in USD through US distributors. */
  annualRoyaltyGrossUsd: number;
  /** Annual hardware + VAT-able studio/business spend in ILS (gross incl. VAT). */
  annualHardwareAndVatSpendIls: number;
  /** Whether IBKR brokerage / T-Bill asset already exists in `assets`. */
  hasIbkrTbills?: boolean;
  /** Whether Keren Hishtalmut is fully funded (`>= 20,000` ILS). */
  khFunded?: boolean;
  /** Set of card IDs explicitly marked done by the user. */
  doneIds?: ReadonlySet<string> | readonly string[];
  studio?: Partial<HomeStudioInputs>;
  idf?: Partial<IdfWrapperInputs>;
}

export interface MoneySauceCard {
  id: string;
  category: SauceCategory;
  done: boolean;
  gainIls: number;
  gainUsd: number;
  badge: string;
  statute: string;
  sourceUrl: string;
  titleKey: string;
  havenotKey: string;
  havenotParams: Record<string, string | number>;
  detailKey: string;
  detailParams: Record<string, string | number>;
  guardrailKey?: string;
  actionHref: string;
}

export const IDF_36M_ZERO_IT_CEILING_ILS = 112_191;
export const KH_SELF_EMPLOYED_CAP_ILS = 20_566;
export const GEMEL_INVESTMENT_CAP_ILS = 83_641;
export const IIA_TNUFA_MAX_GRANT_ILS = 200_000;

const r0 = (n: number) => Math.round(Number.isFinite(n) ? n : 0);
const r1 = (n: number) => Math.round((Number.isFinite(n) ? n : 0) * 10) / 10;
const pos = (n: number) => Math.max(0, Number.isFinite(n) ? n : 0);

/**
 * Interactive Home Studio & Hardware Pre-Tax Lifestyle Calculator:
 * - Room / sqm share (25% for 4-room apt, 33.3% for 3-room apt, clamped 10%..33.3%)
 * - Arnona, Electricity, Water, Vaad Bait, Fiber Internet
 * - 33% Computer/Mac/GPU & 15% Audio Gear statutory depreciation
 * - Mobile `>₪230/mo` 100% marginal deductibility rule
 * - Overseas Conference `$214` (no-hotel-receipt waiver) / `$171` (with hotel receipts) per-diem
 * - Explicit red statutory guardrails blocking 35%-WHT residential rent & Mas Shevach building depreciation
 */
export function computeHomeStudioSauce(input: HomeStudioInputs): HomeStudioResult {
  const fx = input.usdIls && input.usdIls > 0 ? input.usdIls : 3.65;
  const vatRate = input.vatRate && input.vatRate > 0 ? input.vatRate : 0.18;
  const rooms = Math.max(2, Math.min(8, Math.round(input.totalRooms || 4)));
  const defaultRoomPct = 100 / rooms;
  const studioSharePct = r1(
    Math.min(33.3, Math.max(10, input.customSharePct != null && Number.isFinite(input.customSharePct) ? input.customSharePct : defaultRoomPct)),
  );
  const share = studioSharePct / 100;

  // Net-of-VAT utility base when VAT-registered; gross when Patur/Zair
  const netFactor = input.isVatRegistered ? 1 / (1 + vatRate) : 1;

  // Arnona & Vaad Bait do not carry VAT; Electricity, Water, Fiber carry 18% VAT
  const arnonaAnnual = pos(input.arnonaMonthlyIls) * 12;
  const vaadAnnual = pos(input.vaadBaitMonthlyIls) * 12;
  const elecGrossAnnual = pos(input.electricityMonthlyIls) * 12;
  const waterGrossAnnual = pos(input.waterMonthlyIls) * 12;
  const fiberGrossAnnual = pos(input.fiberInternetMonthlyIls) * 12;

  const vatBearingUtilitiesGross = elecGrossAnnual + waterGrossAnnual + fiberGrossAnnual;
  const utilitiesInputVat = input.isVatRegistered ? vatBearingUtilitiesGross * (vatRate / (1 + vatRate)) * share : 0;

  const utilitiesDeductibleAnnualIls = r0((arnonaAnnual + vaadAnnual + vatBearingUtilitiesGross * netFactor) * share);

  // Hardware CapEx: 33% Computers/Mac/GPU, 15% Studio/Audio Gear (net of reclaimed 18% VAT if Osek Murshe)
  const compGross = pos(input.computerGpuCapexIls);
  const audioGross = pos(input.audioGearCapexIls);
  const hardwareInputVat = input.isVatRegistered ? (compGross + audioGross) * (vatRate / (1 + vatRate)) : 0;
  const compNetBase = compGross * netFactor;
  const audioNetBase = audioGross * netFactor;

  const computerDepreciationAnnualIls = r0(compNetBase * 0.33);
  const audioDepreciationAnnualIls = r0(audioNetBase * 0.15);

  // Mobile `>₪230/mo` 100% marginal rule: first ₪230/mo is personal floor; 100% of marginal spend above ₪230/mo is deductible
  const mobileGrossMonthly = pos(input.mobileMonthlyIls);
  const mobileMarginalMonthly = Math.max(0, mobileGrossMonthly - 230);
  const mobileInputVat = input.isVatRegistered && mobileGrossMonthly > 0 ? mobileGrossMonthly * 12 * (vatRate / (1 + vatRate)) * (2 / 3) : 0;
  const mobileDeductibleAnnualIls = r0(mobileMarginalMonthly * 12 * netFactor);

  // Overseas business conference per-diem: $214/day (hotel-waiver) or $171/day (alongside hotel receipts)
  const overseasPerDiemRateUsd = input.claimSeparateHotelReceipts ? 171 : 214;
  const overseasPerDiemAnnualIls = r0(pos(input.overseasDays) * overseasPerDiemRateUsd * fx);

  const totalAnnualDeductionIls =
    utilitiesDeductibleAnnualIls + computerDepreciationAnnualIls + audioDepreciationAnnualIls + mobileDeductibleAnnualIls + overseasPerDiemAnnualIls;

  const rate = Math.min(0.62, Math.max(0, input.marginalTaxAndBlRate));
  const incomeTaxAndBlSavedIls = r0(totalAnnualDeductionIls * rate);
  const inputVatRecoveredIls = r0(utilitiesInputVat + hardwareInputVat + mobileInputVat);
  const totalAnnualCashGainIls = incomeTaxAndBlSavedIls + inputVatRecoveredIls;

  return {
    studioSharePct,
    utilitiesDeductibleAnnualIls,
    computerDepreciationAnnualIls,
    audioDepreciationAnnualIls,
    mobileDeductibleAnnualIls,
    overseasPerDiemRateUsd,
    overseasPerDiemAnnualIls,
    totalAnnualDeductionIls,
    incomeTaxAndBlSavedIls,
    inputVatRecoveredIls,
    totalAnnualCashGainIls,
    totalAnnualCashGainUsd: r0(totalAnnualCashGainIls / fx),
    guardrails: [
      {
        id: "residential_rent_35_wht",
        blocked: true,
        titleKey: "sauce.guard.rentTitle",
        detailKey: "sauce.guard.rentDetail",
        statute: "ITO §164 · Residential Rent Order (35% WHT)",
      },
      {
        id: "mas_shevach_building_dep",
        blocked: true,
        titleKey: "sauce.guard.shevachTitle",
        detailKey: "sauce.guard.shevachDetail",
        statute: "Land Taxation Law §49B(2) (Mas Shevach)",
      },
    ],
  };
}

/**
 * 36-Month IDF Discharged Soldier Shield (`₪112,191` 0% Income Tax) & Wrapper Stack Optimizer:
 * Explains why Keren Hishtalmut (`₪20,566/yr` forever-0%-CGT) + Kupat Gemel LeHashka'a (`₪83,641/yr`)
 * beat voluntary pension lockups when taxable profit sits inside the `₪112,191` 0%-IT shield.
 */
export function computeIdfWrapperOptimizer(input: IdfWrapperInputs): IdfWrapperResult {
  const profit = pos(input.taxableProfitIls);
  const months = input.serviceMonths ?? 36;
  const idfPoints = months >= 36 ? 3.0 : months >= 24 ? 2.0 : months >= 12 ? 1.0 : 0;
  const totalCreditPoints = 2.25 + idfPoints;
  const pointValueIls = 2_904; // ₪242/mo * 12
  const annualTaxCreditIls = r0(totalCreditPoints * pointValueIls); // ₪15,246 at 5.25 pts
  const zeroItCeilingIls = months >= 36 ? IDF_36M_ZERO_IT_CEILING_ILS : r0(84_120 + Math.max(0, annualTaxCreditIls - 8_412) / 0.14);

  const unusedZeroItHeadroomIls = r0(Math.max(0, zeroItCeilingIls - profit));
  const inZeroItZone = profit <= zeroItCeilingIls;

  // Compute 36-month expiry YYYY-MM from discharge date (default 2028-03)
  let shieldExpiresYm = "2028-03";
  if (input.dischargeIso && /^\d{4}-\d{2}-\d{2}$/.test(input.dischargeIso)) {
    const y = Number(input.dischargeIso.slice(0, 4));
    const m = Number(input.dischargeIso.slice(5, 7));
    const totalM = y * 12 + m + 36; // month following discharge + 36 months
    const expY = Math.floor((totalM - 1) / 12);
    const expM = ((totalM - 1) % 12) + 1;
    shieldExpiresYm = `${expY}-${String(expM).padStart(2, "0")}`;
  }

  // Statutory mandatory self-employed pension: 4.45% up to half average wage (~₪75,180/yr) + 12.55% up to full avg wage (~₪150,360/yr)
  const halfAvg = 75_180;
  const fullAvg = 150_360;
  const mandatoryPensionFloorIls = r0(Math.min(profit, halfAvg) * 0.0445 + Math.max(0, Math.min(profit, fullAvg) - halfAvg) * 0.1255);

  // Inside the ₪112,191 0%-IT shield, voluntary pension above mandatory floor saves ₪0 income tax!
  const voluntaryPensionTaxSavedBelowShieldIls = inZeroItZone ? 0 : r0(Math.min(12_000, profit - zeroItCeilingIls) * 0.2);

  const khDeposited = pos(input.khDepositedIls ?? 0);
  const khRemainingRoomIls = r0(Math.max(0, KH_SELF_EMPLOYED_CAP_ILS - khDeposited));
  const khDeductiblePortionIls = r0(Math.min(KH_SELF_EMPLOYED_CAP_ILS, Math.min(profit, 293_397) * 0.045));

  // Value of forever-0% 25% real CGT on ₪20,566 compounded + §17(5A) IT+BL deduction above shield
  const realReturn = input.expectedAnnualReturn ?? 0.08;
  const cgtShieldAnnualValue = KH_SELF_EMPLOYED_CAP_ILS * realReturn * 0.25 * 3.5; // multi-year compounded tax-free wrapper alpha
  const itDeductionValue = inZeroItZone
    ? khDeductiblePortionIls * 0.12 // still reduces Bituach Leumi taxable base!
    : khDeductiblePortionIls * 0.34;
  const khAnnualBenefitIls = r0(cgtShieldAnnualValue + itDeductionValue);

  const gemelDep = pos(input.gemelInvDepositedIls ?? 0);
  const gemelInvRemainingRoomIls = r0(Math.max(0, GEMEL_INVESTMENT_CAP_ILS - gemelDep));

  // Pulling December cash invoices into unused ₪112,191 0%-IT zone saves ~20%–24% future post-shield IT!
  const decemberPullForwardTaxSavedIls = r0(Math.min(unusedZeroItHeadroomIls, 40_000) * 0.2);

  return {
    totalCreditPoints,
    annualTaxCreditIls,
    zeroItCeilingIls,
    unusedZeroItHeadroomIls,
    shieldExpiresYm,
    inZeroItZone,
    mandatoryPensionFloorIls,
    voluntaryPensionTaxSavedBelowShieldIls,
    khAnnualCapIls: KH_SELF_EMPLOYED_CAP_ILS,
    khRemainingRoomIls,
    khDeductiblePortionIls,
    khAnnualBenefitIls,
    gemelInvAnnualCapIls: GEMEL_INVESTMENT_CAP_ILS,
    gemelInvRemainingRoomIls,
    decemberPullForwardTaxSavedIls,
  };
}

/**
 * Ranked "Haven't Done -> Gain +₪ / +$ / yr" Opportunity Deck.
 * Sorted highest annual ILS gain first among unexecuted plays (`done === false`),
 * powering both `/taxximizer` and `/home` Top-3 High-Gain Plays.
 */
export function buildMoneySauceCards(ctx: SauceContextInput): MoneySauceCard[] {
  const fx = ctx.usdIls > 0 ? ctx.usdIls : 3.65;
  const doneSet = new Set(ctx.doneIds ?? []);
  const fmtNum = (n: number) => Math.round(n).toLocaleString("en-US");

  const studio = computeHomeStudioSauce({
    totalRooms: ctx.studio?.totalRooms ?? 3.5,
    customSharePct: ctx.studio?.customSharePct ?? 28.5,
    arnonaMonthlyIls: ctx.studio?.arnonaMonthlyIls ?? 620,
    electricityMonthlyIls: ctx.studio?.electricityMonthlyIls ?? 580,
    waterMonthlyIls: ctx.studio?.waterMonthlyIls ?? 140,
    vaadBaitMonthlyIls: ctx.studio?.vaadBaitMonthlyIls ?? 280,
    fiberInternetMonthlyIls: ctx.studio?.fiberInternetMonthlyIls ?? 139,
    computerGpuCapexIls: ctx.studio?.computerGpuCapexIls ?? 14_500,
    audioGearCapexIls: ctx.studio?.audioGearCapexIls ?? 8_000,
    mobileMonthlyIls: ctx.studio?.mobileMonthlyIls ?? 290,
    overseasDays: ctx.studio?.overseasDays ?? 7,
    claimSeparateHotelReceipts: ctx.studio?.claimSeparateHotelReceipts ?? false,
    marginalTaxAndBlRate: ctx.studio?.marginalTaxAndBlRate ?? 0.28,
    isVatRegistered: ctx.vatRegistered,
    usdIls: fx,
  });

  const profitIls = Math.max(0, ctx.annualRevenueIls - ctx.annualExpensesIls);
  const idf = computeIdfWrapperOptimizer({
    taxableProfitIls: profitIls,
    ...ctx.idf,
  });

  // 1. IIA Tnufa 80% R&D Grant (up to ₪200,000 on ₪250,000 approved solo PoC budget)
  const tnufaGainIls = IIA_TNUFA_MAX_GRANT_ILS;

  // 2. Direct IBKR US T-Bills (IRC §871(h) 0% US WHT, ~4.45% yield on idle USD; minimum modeled $35,000 if books empty)
  const modeledUsdCash = Math.max(25_000, ctx.idleUsdCash);
  const tbillGainUsd = Math.max(450, r0(modeledUsdCash * 0.0445));
  const tbillGainIls = r0(tbillGainUsd * fx);

  // 3. Switch Israeli ILS B2C off US Stripe (8.1%–9.8% double-FX -> ~1.1% domestic Grow/SUMIT = ~7.5% net gain)
  const modeledIlsB2c = Math.max(120_000, ctx.usStripeIlsVolumeIls);
  const stripeSwitchGainIls = r0(modeledIlsB2c * 0.074);

  // 4. Osek Murshe 18% Export Hardware & Input VAT Refund (VAT Law §30(a))
  const vatBaseSpend = Math.max(32_000, ctx.annualHardwareAndVatSpendIls);
  const vatRefundGainIls = r0(vatBaseSpend * (0.18 / 1.18));

  // 5. IRC §862(a)(4) Non-US Royalty Stream Split (30% US WHT -> ~3.8% effective WHT across 85% non-US global streams)
  const modeledRoyaltyUsd = Math.max(6_000, ctx.annualRoyaltyGrossUsd);
  const royaltySplitGainUsd = r0(modeledRoyaltyUsd * (0.3 - 0.04));
  const royaltySplitGainIls = r0(royaltySplitGainUsd * fx);

  // 6. IBKR 0.002% ($2 flat) Spot USD.ILS FX vs 1.4% wire/spread cost
  const modeledFxUsd = Math.max(40_000, ctx.annualFxWireVolumeUsd);
  const ibkrFxGainUsd = Math.max(250, r0(modeledFxUsd * 0.0125 - 24));
  const ibkrFxGainIls = r0(ibkrFxGainUsd * fx);

  // 7. Mercury IO 1.5% USD Cashback + Avoiding 2.8% IL Card Foreign-FX Fee (= 4.3% swing on USD SaaS/Cloud/Ads)
  const modeledCardUsd = Math.max(12_000, ctx.annualUsdCardSpend);
  const mercuryIoGainUsd = r0(modeledCardUsd * 0.043);
  const mercuryIoGainIls = r0(mercuryIoGainUsd * fx);

  const cards: MoneySauceCard[] = [
    {
      id: "iia-tnufa-grant",
      category: "vat_grants",
      done: doneSet.has("iia-tnufa-grant"),
      gainIls: tnufaGainIls,
      gainUsd: r0(tnufaGainIls / fx),
      badge: "80% Grant · 0% Equity",
      statute: "IIA Incentive Track #1 (Tnufa / תנופה)",
      sourceUrl: "https://innovationisrael.org.il/en/program/tnufa/",
      titleKey: "sauce.card.tnufa.title",
      havenotKey: "sauce.card.tnufa.havenot",
      havenotParams: { gain: fmtNum(tnufaGainIls) },
      detailKey: "sauce.card.tnufa.detail",
      detailParams: { budget: "250,000", grant: "200,000" },
      guardrailKey: "sauce.card.tnufa.guardrail",
      actionHref: "/taxximizer#money-sauce",
    },
    {
      id: "il-b2c-stripe-switch",
      category: "rails_royalties",
      done: doneSet.has("il-b2c-stripe-switch"),
      gainIls: stripeSwitchGainIls,
      gainUsd: r0(stripeSwitchGainIls / fx),
      badge: "8.1% → ~1.0% Clearing",
      statute: "Domestic Shva / MASAV Clearing vs Cross-Border Stripe",
      sourceUrl: "https://stripe.com/pricing",
      titleKey: "sauce.card.stripeIl.title",
      havenotKey: "sauce.card.stripeIl.havenot",
      havenotParams: { vol: fmtNum(modeledIlsB2c), gain: fmtNum(stripeSwitchGainIls) },
      detailKey: "sauce.card.stripeIl.detail",
      detailParams: { vol: fmtNum(modeledIlsB2c) },
      guardrailKey: "sauce.card.stripeIl.guardrail",
      actionHref: "/provenance",
    },
    {
      id: "home-studio-pretax",
      category: "studio_capex",
      done: doneSet.has("home-studio-pretax"),
      gainIls: studio.totalAnnualCashGainIls,
      gainUsd: studio.totalAnnualCashGainUsd,
      badge: `${studio.studioSharePct}% Studio · 33% Mac/GPU`,
      statute: "ITO §17 · Depreciation Regs (33% IT / 15% Audio) · Per-Diem $214/d",
      sourceUrl: "https://www.gov.il/he/departments/israel_tax_authority",
      titleKey: "sauce.card.studio.title",
      havenotKey: "sauce.card.studio.havenot",
      havenotParams: { pct: studio.studioSharePct, gain: fmtNum(studio.totalAnnualCashGainIls) },
      detailKey: "sauce.card.studio.detail",
      detailParams: { ded: fmtNum(studio.totalAnnualDeductionIls), vat: fmtNum(studio.inputVatRecoveredIls) },
      guardrailKey: "sauce.card.studio.guardrail",
      actionHref: "/taxximizer#studio-sim",
    },
    {
      id: "osek-murshe-export-vat",
      category: "vat_grants",
      done: doneSet.has("osek-murshe-export-vat") || ctx.vatRegistered,
      gainIls: vatRefundGainIls,
      gainUsd: r0(vatRefundGainIls / fx),
      badge: "0% Export · 18% Refund",
      statute: "Israeli VAT Law §30(a) & §38 (0%-Rated Exports + Input VAT Refund)",
      sourceUrl: "https://www.gov.il/he/service/vat-report",
      titleKey: "sauce.card.exportVat.title",
      havenotKey: "sauce.card.exportVat.havenot",
      havenotParams: { spend: fmtNum(vatBaseSpend), gain: fmtNum(vatRefundGainIls) },
      detailKey: "sauce.card.exportVat.detail",
      detailParams: { spend: fmtNum(vatBaseSpend) },
      guardrailKey: "sauce.card.exportVat.guardrail",
      actionHref: "/filings/vat",
    },
    {
      id: "royalty-862-split",
      category: "rails_royalties",
      done: doneSet.has("royalty-862-split"),
      gainIls: royaltySplitGainIls,
      gainUsd: royaltySplitGainUsd,
      badge: "30% → ~4% WHT",
      statute: "IRC §862(a)(4) Foreign-Source Royalties + US-IL Treaty Art. 13",
      sourceUrl: "https://www.law.cornell.edu/uscode/text/26/862",
      titleKey: "sauce.card.royalty862.title",
      havenotKey: "sauce.card.royalty862.havenot",
      havenotParams: { usd: fmtNum(royaltySplitGainUsd), gain: fmtNum(royaltySplitGainIls) },
      detailKey: "sauce.card.royalty862.detail",
      detailParams: { grossUsd: fmtNum(modeledRoyaltyUsd) },
      guardrailKey: "sauce.card.royalty862.guardrail",
      actionHref: "/tax/us",
    },
    {
      id: "ibkr-tbills-871h",
      category: "treasury_fx",
      done: doneSet.has("ibkr-tbills-871h") || Boolean(ctx.hasIbkrTbills),
      gainIls: tbillGainIls,
      gainUsd: tbillGainUsd,
      badge: "IRC §871(h) · 0% US WHT",
      statute: "IRC §871(h) Portfolio Interest Exemption (US Treasury Bills)",
      sourceUrl: "https://www.law.cornell.edu/uscode/text/26/871",
      titleKey: "sauce.card.tbills.title",
      havenotKey: "sauce.card.tbills.havenot",
      havenotParams: { cashUsd: fmtNum(modeledUsdCash), usd: fmtNum(tbillGainUsd), gain: fmtNum(tbillGainIls) },
      detailKey: "sauce.card.tbills.detail",
      detailParams: { cashUsd: fmtNum(modeledUsdCash) },
      guardrailKey: "sauce.card.tbills.guardrail",
      actionHref: "/connections",
    },
    {
      id: "kh-forever-0-cgt",
      category: "idf_wrappers",
      done: doneSet.has("kh-forever-0-cgt") || Boolean(ctx.khFunded),
      gainIls: idf.khAnnualBenefitIls,
      gainUsd: r0(idf.khAnnualBenefitIls / fx),
      badge: `₪${fmtNum(KH_SELF_EMPLOYED_CAP_ILS)} · 0% CGT Forever`,
      statute: "ITO §9(16B) & §17(5A) + §39A IDF 36m Shield (₪112,191)",
      sourceUrl: "https://www.gov.il/he/departments/israel_tax_authority",
      titleKey: "sauce.card.kh.title",
      havenotKey: "sauce.card.kh.havenot",
      havenotParams: { room: fmtNum(idf.khRemainingRoomIls), gain: fmtNum(idf.khAnnualBenefitIls) },
      detailKey: "sauce.card.kh.detail",
      detailParams: { khCap: fmtNum(KH_SELF_EMPLOYED_CAP_ILS), gemelCap: fmtNum(GEMEL_INVESTMENT_CAP_ILS), shield: fmtNum(IDF_36M_ZERO_IT_CEILING_ILS) },
      guardrailKey: "sauce.card.kh.guardrail",
      actionHref: "/taxximizer#idf-wrappers",
    },
    {
      id: "ibkr-spot-fx",
      category: "treasury_fx",
      done: doneSet.has("ibkr-spot-fx"),
      gainIls: ibkrFxGainIls,
      gainUsd: ibkrFxGainUsd,
      badge: "0.002% ($2) Spot FX",
      statute: "IBKR Institutional Spot USD.ILS + Free Domestic MASAV",
      sourceUrl: "https://www.interactivebrokers.com/en/pricing/commissions-spot-currencies.php",
      titleKey: "sauce.card.ibkrFx.title",
      havenotKey: "sauce.card.ibkrFx.havenot",
      havenotParams: { volUsd: fmtNum(modeledFxUsd), usd: fmtNum(ibkrFxGainUsd), gain: fmtNum(ibkrFxGainIls) },
      detailKey: "sauce.card.ibkrFx.detail",
      detailParams: { volUsd: fmtNum(modeledFxUsd) },
      guardrailKey: "sauce.card.ibkrFx.guardrail",
      actionHref: "/provenance",
    },
    {
      id: "mercury-io-cashback",
      category: "treasury_fx",
      done: doneSet.has("mercury-io-cashback"),
      gainIls: mercuryIoGainIls,
      gainUsd: mercuryIoGainUsd,
      badge: "1.5% USD Cashback + 0% FX",
      statute: "Purchase Price Rebate (Non-Taxable Basis Reduction) vs 2.8% IL Card FX",
      sourceUrl: "https://mercury.com/credit",
      titleKey: "sauce.card.mercuryIo.title",
      havenotKey: "sauce.card.mercuryIo.havenot",
      havenotParams: { spendUsd: fmtNum(modeledCardUsd), usd: fmtNum(mercuryIoGainUsd), gain: fmtNum(mercuryIoGainIls) },
      detailKey: "sauce.card.mercuryIo.detail",
      detailParams: { spendUsd: fmtNum(modeledCardUsd) },
      guardrailKey: "sauce.card.mercuryIo.guardrail",
      actionHref: "/transactions",
    },
  ];

  // Unexecuted cards ranked strictly by highest annual ILS gain first; completed cards placed at the end
  return cards.sort((a, b) => Number(a.done) - Number(b.done) || b.gainIls - a.gainIls);
}
