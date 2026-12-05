// Israeli resident with foreign entities. The Israeli tax treatment of a foreign entity (transparent vs company vs unresolved,
// e.g. under ITA Circular 5/2004) is a year-specific Israeli tax position, independent of the entity's U.S. classification.
// Transparent foreign entities are attributed in ₪ at each transaction's Bank of Israel rate AFTER re-characterizing foreign expenses
// under Israeli ITO §§17 & 32 deduction regulations; companies are not attributed directly (subject to Form 150, ITO §1 M&C, §75B CFC, §75B1 FPC).
import {
  deductions,
  group,
  type CrossBorder,
  type DeductionResult,
  type EntityYear,
  type Facts,
  type FxFn,
  type Obligation,
  type Person,
  type ResidenceTreatment,
  type Trip,
} from "@openbooks/core";
import { DeductionTable, type DeductionRule, type TagsDoc, type Txn } from "@openbooks/schema";
import { Schema } from "effect";
import rawIlDeductions from "../tables/deductions.json";
import { extraPoints } from "./advisor.ts";
import { bands, soldierPoints } from "./calc.ts";
import type { IlRates } from "./schema.ts";

const DEFAULT_IL_DEDUCTION_TABLE = Schema.decodeUnknownSync(DeductionTable)(rawIlDeductions);

/** What decides osek zair eligibility: entity type, manifest treatment, explicit Israeli treatment, and controlling ownership share (≥10% under ITO §32(9)). */
export type Holding = Pick<EntityYear, "entity" | "type" | "treatment" | "ilTreatment"> & {
  /** Direct or indirect means-of-control share (%, 0–100). Defaults to 100 for single-owner entities in OpenBooks. */
  readonly ownershipPct?: number;
};

/**
 * Statutory basis for Osek Zair (בעל עסק זעיר): Income Tax Ordinance §§87B–87E (enacted by Amendment 265, Economic Arrangements Law 2023–2024;
 * ITA Osek Zair FAQ updated Feb 2026). Note: ITA Circular 07/2025 governs ITO §§81A–81F undistributed corporate profits, NOT Osek Zair.
 */
export const ZAIR_SOURCE = "https://he.wikisource.org/wiki/פקודת_מס_הכנסה#סעיף_87ד";
export const ZAIR_SOURCE_KZ = "https://www.kolzchut.org.il/he/עסק_זעיר";
/** Form 150: declaration of a holding in a foreign corporation (ITO §131(a)(5B), ITA Circular 04/2026). */
export const FORM_150_URL = "https://www.gov.il/he/service/itc-150";
/** ITA Circular 5/2004: Israeli look-through election for foreign transparent entities (US LLC / partnership) for FTC purposes. */
export const CIRCULAR_5_2004_URL = "https://www.gov.il/he/service/itc-150";

/** Effective Israeli treatment for a foreign holding: explicit year-specific decision if set, else manifest treatment. */
export function effectiveIlTreatment(h: Pick<Holding, "treatment" | "ilTreatment">): ResidenceTreatment | "partnership" | "sole-proprietor" {
  return h.ilTreatment ?? h.treatment;
}

/**
 * Under ITO §87E ("בחירה שלא להחיל את הוראות הסימן" / ITA Osek Zair FAQ Feb 2026), an individual who exits Osek Zair in `zairExitYear`
 * is locked out for that tax year AND the two subsequent tax years (3 tax years total: `zairExitYear`, `zairExitYear + 1`, `zairExitYear + 2`),
 * becoming eligible to re-enter only in `zairExitYear + 3`.
 */
export function isZairLockout(year: number, zairExitYear: number | undefined): boolean {
  if (zairExitYear === undefined || !Number.isFinite(zairExitYear)) return false;
  return year >= zairExitYear && year < zairExitYear + 3;
}

export interface ZairExclusionOptions {
  readonly year?: number;
  readonly turnover?: number;
  readonly zairCeiling?: number;
  /** Tax year in which the taxpayer exited Osek Zair (triggers 3-year lockout: exitYear .. exitYear + 2). */
  readonly zairExitYear?: number;
  /** Employs salaried workers in the business (disqualified under ITO §87D(a)(1)). */
  readonly hasEmployees?: boolean;
  /** Fails to maintain acceptable books / disqualified bookkeeping (ITO §87D(a)(3)). */
  readonly disqualifiedBooks?: boolean;
  /** Derives >25% of business revenue from a relative or from a former employer within the prior 3 tax years (ITO §87D(a)(5)–(6)). */
  readonly relatedOrFormerEmployerOver25Pct?: boolean;
  /** Percentage (0–100) of turnover derived from a relative or recent former employer (>25 disqualifies). */
  readonly relatedRevenuePct?: number;
  /** Explicit flag that the taxpayer is a controlling shareholder (בעל שליטה ≥10% under ITO §32(9)) in an unlisted/listed company. */
  readonly controllingShareholder?: boolean;
}

export function zairOptionsFromFacts(facts: Facts | undefined, extra: ZairExclusionOptions = {}): ZairExclusionOptions {
  if (!facts) return extra;
  const rawExit = facts.zairExitYear;
  const exitYear = typeof rawExit === "number" ? rawExit : typeof rawExit === "string" && rawExit.trim() !== "" ? +rawExit : undefined;
  const rawRelPct = facts.relatedRevenuePct ?? (typeof facts.relatedRevenueShare === "number" ? facts.relatedRevenueShare * 100 : undefined);
  const relPct = typeof rawRelPct === "number" ? rawRelPct : typeof rawRelPct === "string" && rawRelPct.trim() !== "" ? +rawRelPct : undefined;
  return {
    ...extra,
    zairExitYear: extra.zairExitYear ?? (Number.isFinite(exitYear) ? exitYear : undefined),
    hasEmployees: extra.hasEmployees ?? Boolean(facts.hasEmployees || facts.employsWorkers),
    disqualifiedBooks: extra.disqualifiedBooks ?? Boolean(facts.disqualifiedBooks || facts.unacceptableBooks),
    relatedOrFormerEmployerOver25Pct:
      extra.relatedOrFormerEmployerOver25Pct ?? Boolean(facts.relatedOrFormerEmployerOver25Pct || (relPct !== undefined && relPct > 25)),
    relatedRevenuePct: extra.relatedRevenuePct ?? relPct,
    controllingShareholder: extra.controllingShareholder ?? Boolean(facts.controllingShareholder),
  };
}

/**
 * Statutory disqualifications from Osek Zair (30% deemed deduction) under ITO §§87B–87E (ITA Osek Zair FAQ Feb 2026):
 *  a) Business turnover exceeds `zairCeiling` (₪120,000 in 2025 / ₪122,833 in 2026) — §87B
 *  b) Controlling shareholder (`בעל שליטה` under ITO §32(9), ≥10% means of control) in ANY domestic or foreign body of persons /
 *     company / LLC — **EVEN IF `ilTreatment === "unresolved"` or `"company"`**! (Under Israeli law, a foreign LLC is a corporate
 *     body of persons; leaving `ilTreatment` unresolved never unlocks the 30% micro-business deduction!) — §87D(a)(2)
 *  c) Business income attributed from a transparent entity (`תאגיד שקוף`) or partnership — §87D(a)
 *  d) Employing workers, keeping disqualified books, deriving >25% of revenue from a relative/former employer, or 3-year exit lockout — §§87D–87E
 */
export function zairExclusion(
  home: readonly Holding[],
  foreign: readonly Holding[],
  opts: ZairExclusionOptions = {},
): { key: string; law: string; url: string }[] {
  const out: { key: string; law: string; url: string }[] = [];

  const hasTransparent =
    home.some((e) => e.treatment === "transparent" || e.treatment === "partnership") ||
    foreign.some((e) => {
      const tr = effectiveIlTreatment(e);
      return tr === "transparent" || tr === "partnership";
    });

  // Controlling shareholder (≥10% under ITO §32(9)) in ANY domestic company or ANY foreign body of persons (company OR unresolved!).
  // Note: when a foreign LLC is resolved as "transparent", `hasTransparent` ("zair") already captures its §87D disqualification.
  const hasControllingCompanyOrUnresolvedLlc =
    Boolean(opts.controllingShareholder) ||
    home.some((e) => e.treatment === "company" && (e.ownershipPct ?? 100) >= 10) ||
    foreign.some((e) => {
      if (e.treatment === "sole-proprietor") return false;
      if ((e.ownershipPct ?? 100) < 10) return false;
      const tr = effectiveIlTreatment(e);
      return tr === "company" || tr === "unresolved";
    });

  if (hasTransparent) out.push({ key: "zair", law: "§87ד(א)", url: ZAIR_SOURCE });
  if (hasControllingCompanyOrUnresolvedLlc) out.push({ key: "zairCompany", law: "§87ד(א)(2), §32(9)", url: ZAIR_SOURCE });
  if (opts.turnover !== undefined && opts.zairCeiling !== undefined && opts.turnover > opts.zairCeiling) {
    out.push({ key: "zairCeiling", law: "§87ב, §87ד", url: ZAIR_SOURCE });
  }
  if (opts.hasEmployees) out.push({ key: "zairEmployees", law: "§87ד(א)(1)", url: ZAIR_SOURCE });
  if (opts.disqualifiedBooks) out.push({ key: "zairBooks", law: "§87ד(א)(3)", url: ZAIR_SOURCE });
  if (opts.relatedOrFormerEmployerOver25Pct || (opts.relatedRevenuePct ?? 0) > 25) {
    out.push({ key: "zairRelatedRevenue", law: "§87ד(א)(5)–(6)", url: ZAIR_SOURCE });
  }
  if (opts.year !== undefined && isZairLockout(opts.year, opts.zairExitYear)) {
    out.push({ key: "zairLockout", law: "§87ה", url: ZAIR_SOURCE });
  }
  return out;
}

// ---------- ISRAELI EXPENSE RE-CHARACTERIZATION ON FOREIGN TRANSPARENT ENTITIES (ITO §§17, 31, 32) ----------

/** Bridge mapping from US deduction rule IDs (when a US LLC's ledger was tagged with US rules) to their Israeli ITO §17/§32 counterparts. */
const US_TO_IL_RULE_MAP: Readonly<Record<string, string>> = {
  "us.meals": "il.meals-own",
  "us.meals.business": "il.hosting-il",
  "us.meals.travel": "il.travel.perdiem",
  "us.meals.per-diem": "il.travel.perdiem",
  "us.entertainment": "il.hosting-il",
  "us.vehicle": "il.vehicle.running",
  "us.vehicle.actual": "il.vehicle.running",
  "us.vehicle.mileage": "il.vehicle.running",
  "us.parking-tolls": "il.parking-tolls",
  "us.phone": "il.phone.mobile",
  "us.gifts": "il.gifts",
  "us.travel.transport": "il.travel.flights",
  "us.travel.lodging": "il.travel.lodging",
  "us.travel.companion": "il.travel.companion",
  "us.software": "il.software",
  "us.bank-fees": "il.bank-fees",
  "us.professional": "il.professional-fees",
};

/** Default category -> Israeli rule mapping so untagged foreign LLC accounts still undergo statutory Israeli caps (car 45%, mobile, meals 0%, refreshments 80%). */
const DEFAULT_FOREIGN_ACCOUNT_RULES: Readonly<Record<string, string>> = {
  "expense:vehicle": "il.vehicle.running",
  "expense:car": "il.vehicle.running",
  "expense:auto": "il.vehicle.running",
  "expense:parking": "il.parking-tolls",
  "expense:phone": "il.phone.mobile",
  "expense:mobile": "il.phone.mobile",
  "expense:phone-internet": "il.phone.mobile",
  "expense:landline": "il.phone.landline-home",
  "expense:meals": "il.meals-own",
  "expense:dining": "il.meals-own",
  "expense:entertainment": "il.hosting-il",
  "expense:cafe": "il.cafe-work",
  "expense:refreshments": "il.refreshments",
  "expense:hosting-foreign": "il.hosting-foreign-guest",
  "expense:gifts": "il.gifts",
  "expense:travel-lodging": "il.travel.lodging",
  "expense:travel-perdiem": "il.travel.perdiem",
  "expense:travel-car-rental": "il.travel.car-rental",
  "expense:travel-companion": "il.travel.companion",
  "expense:clothing": "il.clothing",
};

const VEHICLE_RULES = new Set(["il.vehicle.running", "il.vehicle.purchase", "il.parking-tolls"]);

export interface RecharacterizeForeignExpensesOptions {
  /** Native currency of `txns` (default "USD"). */
  readonly currency?: string;
  /** Tax year to filter `txns` (inferred from first expense transaction if omitted). */
  readonly year?: number;
  readonly tags?: TagsDoc;
  readonly accountRules?: Readonly<Record<string, string>>;
  readonly trips?: readonly Trip[];
  /** Israeli list price of private vehicle (₪) for the shovi formula; undefined uses 45% statutory floor. */
  readonly carPrice?: number;
  /** True when vehicle odometer/usage log is unverified — disallows 100% of vehicle expenses (₪0 deductible). */
  readonly unverifiedCar?: boolean;
  /** Optional day/night counts per transaction id for standalone foreign travel lodging/per-diem/car-rental rows not linked to a Trip doc. */
  readonly travelDaysByTxn?: Readonly<Record<string, { nights?: number; days?: number; upliftCountry?: boolean }>>;
}

export interface RecharacterizedForeignExpenses {
  readonly rawExpensesIls: number;
  readonly deductibleExpensesIls: number;
  readonly disallowedExpensesIls: number;
  readonly deductionResult: DeductionResult;
  readonly missingFx: readonly { readonly currency: string; readonly date: string }[];
}

const r2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Re-evaluate a foreign transparent LLC's expense transactions under Israeli ITO §§17, 31 & 32 regulations
 * (Income Tax Regulations — Deduction of Certain Expenses, 1972) using `@openbooks/core`'s `deductions()` engine:
 *  - Converts each expense transaction to ₪ on its transaction date (never inventing missing FX rates)
 *  - Applies Israeli vehicle caps (45% or cost minus shovi; ₪0 if `unverifiedCar`)
 *  - Applies Israeli mobile phone annual non-deductible floor (`min(50%, ₪1,380)`)
 *  - Applies Israeli meals/refreshments rules (0% personal/domestic meals & cafes, 80% office light refreshments, 100% documented foreign guests)
 *  - Applies Israeli foreign-travel USD per-diem ($102/$171) and lodging ($365/$160/$273.75) caps
 *  - Applies Israeli business gift cap (₪240/recipient/year)
 */
export function recharacterizeForeignExpenses(
  txns: readonly Txn[],
  ilDeductionTable: Pick<DeductionTable, "rules"> | readonly DeductionRule[] = DEFAULT_IL_DEDUCTION_TABLE,
  fx: FxFn | number,
  opts: RecharacterizeForeignExpensesOptions = {},
): RecharacterizedForeignExpenses {
  const rules: readonly DeductionRule[] = "rules" in ilDeductionTable ? ilDeductionTable.rules : ilDeductionTable;
  const fxFn: FxFn = typeof fx === "number" ? () => fx : fx;
  const currency = (opts.currency ?? "USD").toUpperCase();
  const expenseCandidates = txns.filter((t) => t.amount < 0 && ["expense", "cogs"].includes(group(t.category)));
  const year =
    opts.year ??
    (expenseCandidates[0]?.date ? +expenseCandidates[0].date.slice(0, 4) : txns[0]?.date ? +txns[0].date.slice(0, 4) : new Date().getUTCFullYear());

  const missingFx: { currency: string; date: string }[] = [];
  const convertedTxns: Txn[] = [];

  for (const t of expenseCandidates) {
    if (+t.date.slice(0, 4) !== year) continue;
    const rate = currency === "ILS" ? 1 : fxFn(currency, t.date);
    if (rate == null || !Number.isFinite(rate)) {
      missingFx.push({ currency, date: t.date });
      continue;
    }
    const mappedTags = t.tags?.map((tg) => US_TO_IL_RULE_MAP[tg] ?? tg);
    convertedTxns.push({
      ...t,
      amount: r2(t.amount * rate),
      ...(mappedTags ? { tags: mappedTags } : {}),
    });
  }

  // Build synthetic tag map so callers can also tag transactions directly with `il.*` or `us.*` rule IDs without boilerplate TagsDoc objects
  const existingTagIds = new Set((opts.tags?.tags ?? []).map((g) => g.id));
  const syntheticTags = rules.filter((r) => !existingTagIds.has(r.id)).map((r) => ({ id: r.id, name: r.id, tax: { rule: r.id } }));
  const mergedTags: TagsDoc = {
    groups: opts.tags?.groups ?? [],
    on: opts.tags?.on ?? {},
    tags: [
      ...(opts.tags?.tags ?? []).map((g) =>
        g.tax?.rule && US_TO_IL_RULE_MAP[g.tax.rule] ? { ...g, tax: { ...g.tax, rule: US_TO_IL_RULE_MAP[g.tax.rule]! } } : g,
      ),
      ...syntheticTags,
    ],
  };

  // Populate USD->ILS FX rate on Trip docs so core tripDeduction() enforces Israeli USD lodging ($365) & per-diem ($102/$171) caps in ILS
  const tripsWithFx: Trip[] | undefined = opts.trips?.map((tr) => {
    if (tr.fx && tr.fx > 0) return tr;
    const usdRate = fxFn("USD", tr.start);
    return usdRate && usdRate > 0 ? { ...tr, fx: usdRate } : tr;
  });

  const mergedAccountRules: Record<string, string> = {
    ...DEFAULT_FOREIGN_ACCOUNT_RULES,
    ...Object.fromEntries(Object.entries(opts.accountRules ?? {}).map(([k, v]) => [k, US_TO_IL_RULE_MAP[v] ?? v])),
  };

  const res = deductions({
    txns: convertedTxns,
    tags: mergedTags,
    rules,
    accountRules: mergedAccountRules,
    type: "osek-patur", // applies Israeli income-tax rules to gross foreign costs without reclaiming Israeli input VAT
    year,
    currency: "ILS",
    ...(opts.carPrice ? { facts: { carPrice: opts.carPrice } } : {}),
    ...(tripsWithFx ? { trips: tripsWithFx } : {}),
  });

  // Post-adjustments for strict statutory rules not parameterized inside single-row core defaults:
  // 1) Unverified vehicle log -> ₪0 deductible
  // 2) Standalone `il.travel.lodging` / `il.travel.perdiem` / `il.travel.car-rental` rows not linked to a Trip doc -> enforce USD daily caps
  const unverifiedTxnIds = new Set(txns.filter((t) => t.tags?.includes("unverified-car")).map((t) => t.id));
  const byRuleId = new Map(rules.map((r) => [r.id, r]));
  let extraDisallowed = 0;

  for (const row of res.rows) {
    if (row.rule && VEHICLE_RULES.has(row.rule) && (opts.unverifiedCar || unverifiedTxnIds.has(row.id))) {
      extraDisallowed += row.deductible;
      row.deductible = 0;
      row.pct = 0;
      row.bucket = "none";
      row.capped = true;
      continue;
    }
    if (!row.trip && row.rule && (row.rule === "il.travel.lodging" || row.rule === "il.travel.perdiem" || row.rule === "il.travel.car-rental")) {
      const ruleDef = byRuleId.get(row.rule);
      const usdCapUnit = ruleDef?.cap?.amount;
      const usdRate = fxFn("USD", row.date);
      if (usdCapUnit && usdRate && usdRate > 0) {
        const meta = opts.travelDaysByTxn?.[row.id];
        const count = row.rule === "il.travel.lodging" ? Math.max(1, meta?.nights ?? 1) : Math.max(1, meta?.days ?? 1);
        const uplift = meta?.upliftCountry ? 1.25 : 1;
        const maxIls = r2(usdCapUnit * count * uplift * usdRate);
        if (row.deductible > maxIls + 0.005) {
          extraDisallowed += row.deductible - maxIls;
          row.deductible = maxIls;
          row.pct = row.gross ? r2((row.deductible / row.gross) * 100) : 0;
          row.bucket = row.deductible <= 0.005 ? "none" : "partial";
          row.capped = true;
        }
      }
    }
  }

  const rawExpensesIls = r2(res.totals.gross);
  const deductibleExpensesIls = r2(Math.max(0, res.totals.deductible - extraDisallowed));
  const disallowedExpensesIls = r2(Math.max(0, rawExpensesIls - deductibleExpensesIls));
  res.totals.deductible = deductibleExpensesIls;
  res.totals.nonDeductible = disallowedExpensesIls;

  return {
    rawExpensesIls,
    deductibleExpensesIls,
    disallowedExpensesIls,
    deductionResult: res,
    missingFx,
  };
}

// ---------- PER-BASKET FOREIGN TAX CREDIT (ITO §§199–210, FORM 1324 / APPENDIX D) & 5-YEAR CARRYFORWARD ----------

/**
 * Israeli FTC income baskets (`סלים` under ITO §§199–210):
 *  - "business": active foreign-source business / service income physically performed OUTSIDE Israel
 *  - "royalty": foreign-source copyright / industrial royalties (US–Israel Treaty Art. 14 caps US copyright withholding at 10%)
 *  - "dividend": foreign-source passive dividends (taxed at 25% / 30% under ITO §125B)
 *  - "capital": foreign-source capital gains (taxed at 25% / 30% under ITO §91)
 *  - "interest": foreign-source interest (taxed under ITO §125C)
 *  - "israeli_source": services/work physically performed IN Israel (ITO §4A) — strictly ₪0 FTC even if paid by foreign clients!
 */
export type FtcBasket = "business" | "royalty" | "dividend" | "capital" | "interest" | "israeli_source";
export type CreditableFtcBasket = Exclude<FtcBasket, "israeli_source">;

export interface ForeignBasketInput {
  readonly basket: FtcBasket;
  /** Net foreign income in ₪ included in the Israeli tax base for this basket. */
  readonly foreignIncome: number;
  /** Gross foreign income in ₪ before expenses (used for gross-withholding treaty rate caps like 10% US royalties; defaults to foreignIncome). */
  readonly grossForeignIncome?: number;
  /** Foreign income/withholding tax paid in ₪ on this basket. */
  readonly foreignTaxPaid: number;
  /** Source country ISO code (e.g. "US"). For US "royalty" basket, defaults treatyMaxRate to 10% (US–Israel Treaty Art. 14). */
  readonly country?: string;
  /**
   * True when the underlying work/service was physically performed in Israel (e.g., software engineering or Pilates taught from Israel).
   * Under ITO §4A, place of performance governs service sourcing — Israeli-performed services are domestic-source with ₪0 FTC!
   */
  readonly performedInIsrael?: boolean;
  /** Maximum treaty withholding rate (0–1, e.g. 0.10 for US copyright royalties under Art. 14). Set `null` if no treaty cap applies. */
  readonly treatyMaxRate?: number | null;
  /** Applicable Israeli special tax rate for passive baskets ("dividend" 0.25/0.30, "capital" 0.25, "interest" 0.25). */
  readonly israeliSpecialTaxRate?: number;
  /** True when taxpayer is a substantial shareholder (≥10%) for foreign dividend 30% rate under ITO §125B. */
  readonly substantialShareholder?: boolean;
}

export interface PriorExcessFtcEntry {
  /** Tax year in which the excess foreign tax credit arose (valid for 5 subsequent tax years under ITO §204A). */
  readonly year: number;
  readonly basket: CreditableFtcBasket;
  /** Unused creditable foreign tax in ₪ (CPI-linked or nominal). */
  readonly amount: number;
}

export interface BasketCreditBreakdown {
  readonly basket: FtcBasket;
  readonly foreignIncome: number;
  readonly foreignTaxPaid: number;
  /** Foreign tax eligible for credit/carryforward after stripping ITO §4A Israeli-source tax and voluntary over-treaty withholding (ITO §200). */
  readonly creditableForeignTax: number;
  /** Voluntary withholding above the treaty rate (e.g. 30% instead of 10% without W-8BEN) — neither creditable nor carried forward. */
  readonly disallowedExcessWithholding: number;
  /** Foreign tax withheld on services physically performed in Israel (ITO §4A) — must be refunded from the foreign state, ₪0 IL credit. */
  readonly disallowedIsraeliSourceTax: number;
  readonly israeliTaxCeiling: number;
  readonly currentYearCredit: number;
  readonly carryforwardUsed: number;
  readonly totalCredit: number;
  /** Excess current-year creditable foreign tax carried forward up to 5 years (`currentYear + 1` .. `currentYear + 5`). */
  readonly newExcessCarryforward: number;
}

export interface FtcCalculationResult {
  readonly currentYear: number;
  readonly totalCredit: number;
  readonly totalOrdinaryCredit: number;
  readonly totalPassiveSpecialCredit: number;
  readonly totalCarryforwardUsed: number;
  readonly totalNewExcessCarryforward: number;
  readonly expiredCarryforward: number;
  readonly baskets: readonly BasketCreditBreakdown[];
  /** Updated carryforward pool (unconsumed valid prior years + new current-year excess) available for `currentYear + 1`. */
  readonly remainingCarryforwardPool: readonly PriorExcessFtcEntry[];
}

/**
 * Per-basket Foreign Tax Credit engine (ITO §§199–210, Form 1324 / Appendix D) with:
 *  - Strict basket isolation (ordinary `business` vs ordinary `royalty` vs special-rate `dividend` / `capital` / `interest`)
 *  - ITO §4A physical-performance source gate (`performedInIsrael` -> ₪0 FTC)
 *  - ITO §200 / US–Israel Tax Treaty Art. 14 10% copyright royalty withholding cap
 *  - ITO §204A 5-year FIFO excess FTC carryforward tracker per basket
 */
export function foreignTaxCreditByBasket(input: {
  currentYear: number;
  /** Net Israeli ordinary tax on all ordinary income (after credit points and §45A/§46 payment credits). */
  netOrdinaryTax: number;
  /** Total ordinary income (domestic + foreign ordinary baskets) before personal deductions. */
  ordinaryIncome: number;
  baskets: readonly ForeignBasketInput[];
  priorExcessFtc?: readonly PriorExcessFtcEntry[];
}): FtcCalculationResult {
  const { currentYear } = input;
  const netOrdTax = Math.max(0, input.netOrdinaryTax);
  const ordIncome = Math.max(0, input.ordinaryIncome);

  // Aggregate input items by basket (preserving Israeli-source separation when performedInIsrael is true)
  const grouped = new Map<
    FtcBasket,
    {
      foreignIncome: number;
      foreignTaxPaid: number;
      creditableForeignTax: number;
      disallowedExcessWithholding: number;
      disallowedIsraeliSourceTax: number;
      specialCeiling: number;
    }
  >();

  for (const item of input.baskets) {
    const isIlSource = Boolean(item.performedInIsrael) || item.basket === "israeli_source";
    const key: FtcBasket = isIlSource ? "israeli_source" : item.basket;
    const g = grouped.get(key) ?? {
      foreignIncome: 0,
      foreignTaxPaid: 0,
      creditableForeignTax: 0,
      disallowedExcessWithholding: 0,
      disallowedIsraeliSourceTax: 0,
      specialCeiling: 0,
    };

    const inc = Math.max(0, item.foreignIncome);
    const grossInc = Math.max(inc, item.grossForeignIncome ?? inc);
    const taxPaid = Math.max(0, item.foreignTaxPaid);

    g.foreignIncome += inc;
    g.foreignTaxPaid += taxPaid;

    if (isIlSource) {
      g.disallowedIsraeliSourceTax += taxPaid;
      grouped.set(key, g);
      continue;
    }

    // Determine treaty withholding cap (default 10% for US copyright royalties under US–Israel Treaty Art. 14 unless explicitly overridden)
    const defaultRoyaltyCap = key === "royalty" && (!item.country || item.country.toLowerCase() === "us") ? 0.1 : undefined;
    const treatyCapRate = item.treatyMaxRate === null ? undefined : (item.treatyMaxRate ?? defaultRoyaltyCap);

    const maxTreatyTax = treatyCapRate !== undefined ? grossInc * treatyCapRate : Infinity;
    const creditable = inc > 0 ? Math.min(taxPaid, maxTreatyTax) : 0;
    const excessWh = Math.max(0, taxPaid - (inc > 0 ? creditable : 0));

    g.creditableForeignTax += creditable;
    g.disallowedExcessWithholding += excessWh;

    if (key === "dividend" || key === "capital" || key === "interest") {
      const rate = item.israeliSpecialTaxRate ?? (key === "dividend" && item.substantialShareholder ? 0.3 : 0.25);
      g.specialCeiling += inc * rate;
    }
    grouped.set(key, g);
  }

  // Partition prior carryforward entries into valid 5-year window [currentYear - 5, currentYear - 1] vs expired (< currentYear - 5)
  let expiredCarryforward = 0;
  const validPrior: { year: number; basket: CreditableFtcBasket; remaining: number }[] = [];
  for (const p of input.priorExcessFtc ?? []) {
    if (!(p.amount > 0) || p.year >= currentYear) continue;
    if (p.year < currentYear - 5) {
      expiredCarryforward += p.amount;
    } else {
      validPrior.push({ year: p.year, basket: p.basket, remaining: p.amount });
    }
  }
  validPrior.sort((a, b) => a.year - b.year); // FIFO: oldest carryforward year first

  // Ensure baskets present only in validPrior (so carryforward can offset current-year income or remain in pool) are visited
  const allBaskets = new Set<FtcBasket>([...grouped.keys(), ...validPrior.map((p) => p.basket)]);
  const breakdowns: BasketCreditBreakdown[] = [];

  for (const basket of allBaskets) {
    const g = grouped.get(basket) ?? {
      foreignIncome: 0,
      foreignTaxPaid: 0,
      creditableForeignTax: 0,
      disallowedExcessWithholding: 0,
      disallowedIsraeliSourceTax: 0,
      specialCeiling: 0,
    };

    if (basket === "israeli_source") {
      breakdowns.push({
        basket,
        foreignIncome: r2(g.foreignIncome),
        foreignTaxPaid: r2(g.foreignTaxPaid),
        creditableForeignTax: 0,
        disallowedExcessWithholding: 0,
        disallowedIsraeliSourceTax: r2(g.disallowedIsraeliSourceTax),
        israeliTaxCeiling: 0,
        currentYearCredit: 0,
        carryforwardUsed: 0,
        totalCredit: 0,
        newExcessCarryforward: 0,
      });
      continue;
    }

    const isOrdinaryBasket = basket === "business" || basket === "royalty";
    const israeliTaxCeiling = isOrdinaryBasket
      ? ordIncome > 0 && g.foreignIncome > 0
        ? netOrdTax * Math.min(1, g.foreignIncome / ordIncome)
        : 0
      : g.specialCeiling;

    const currentYearCredit = Math.min(g.creditableForeignTax, israeliTaxCeiling);
    let headroom = Math.max(0, israeliTaxCeiling - currentYearCredit);
    let carryforwardUsed = 0;

    for (const p of validPrior) {
      if (p.basket !== basket || !(p.remaining > 0) || !(headroom > 0)) continue;
      const use = Math.min(p.remaining, headroom);
      p.remaining = r2(p.remaining - use);
      headroom -= use;
      carryforwardUsed += use;
    }

    const newExcessCarryforward = Math.max(0, g.creditableForeignTax - currentYearCredit);
    if (grouped.has(basket) || carryforwardUsed > 0) {
      breakdowns.push({
        basket,
        foreignIncome: r2(g.foreignIncome),
        foreignTaxPaid: r2(g.foreignTaxPaid),
        creditableForeignTax: r2(g.creditableForeignTax),
        disallowedExcessWithholding: r2(g.disallowedExcessWithholding),
        disallowedIsraeliSourceTax: 0,
        israeliTaxCeiling: r2(israeliTaxCeiling),
        currentYearCredit: r2(currentYearCredit),
        carryforwardUsed: r2(carryforwardUsed),
        totalCredit: r2(currentYearCredit + carryforwardUsed),
        newExcessCarryforward: r2(newExcessCarryforward),
      });
    }
  }

  const totalOrdinaryCredit = r2(breakdowns.filter((b) => b.basket === "business" || b.basket === "royalty").reduce((s, b) => s + b.totalCredit, 0));
  const totalPassiveSpecialCredit = r2(
    breakdowns.filter((b) => b.basket === "dividend" || b.basket === "capital" || b.basket === "interest").reduce((s, b) => s + b.totalCredit, 0),
  );
  const totalCredit = r2(totalOrdinaryCredit + totalPassiveSpecialCredit);
  const totalCarryforwardUsed = r2(breakdowns.reduce((s, b) => s + b.carryforwardUsed, 0));
  const totalNewExcessCarryforward = r2(breakdowns.reduce((s, b) => s + b.newExcessCarryforward, 0));

  const remainingCarryforwardPool: PriorExcessFtcEntry[] = [
    ...validPrior.filter((p) => p.remaining > 0).map((p) => ({ year: p.year, basket: p.basket, amount: r2(p.remaining) })),
    ...breakdowns
      .filter((b): b is BasketCreditBreakdown & { basket: CreditableFtcBasket } => b.basket !== "israeli_source" && b.newExcessCarryforward > 0)
      .map((b) => ({ year: currentYear, basket: b.basket, amount: b.newExcessCarryforward })),
  ];

  return {
    currentYear,
    totalCredit,
    totalOrdinaryCredit,
    totalPassiveSpecialCredit,
    totalCarryforwardUsed,
    totalNewExcessCarryforward,
    expiredCarryforward: r2(expiredCarryforward),
    baskets: breakdowns,
    remainingCarryforwardPool,
  };
}

/**
 * Foreign tax credit cap (Income Tax Ordinance §204, appendix 1324): single shared formula used by both
 * ilCrossBorder() and form1301() so every surface reports the exact same credit for the same inputs.
 * Proportional share of net Israeli ordinary tax (after credit points & payment credits) attributable to the foreign income.
 * For multi-basket (business vs royalty vs dividend/capital) and 5-year carryforward calculations, use `foreignTaxCreditByBasket()`.
 */
export function foreignTaxCreditCap(i: {
  /** Net Israeli ordinary tax on all ordinary income (after credit points and payment credits). */
  netOrdinaryTax: number;
  /** Total ordinary income (domestic + foreign) before personal deductions. */
  ordinaryIncome: number;
  /** Attributed foreign ordinary income included in ordinaryIncome. */
  foreignIncome: number;
  /** Foreign tax paid/withheld in ₪ on that foreign income. */
  foreignTaxPaid: number;
}): number {
  if (!(i.foreignIncome > 0) || !(i.foreignTaxPaid > 0) || !(i.ordinaryIncome > 0) || !(i.netOrdinaryTax > 0)) return 0;
  const share = Math.min(1, i.foreignIncome / i.ordinaryIncome);
  const israeliOnForeign = i.netOrdinaryTax * share;
  return Math.max(0, Math.min(i.foreignTaxPaid, israeliOnForeign));
}

/** Sum of amounts converted on their own dates; the ones without a rate are listed, never priced at a default. */
export function convert(currency: string, lines: readonly { date: string; amount: number }[], fx: FxFn) {
  const missing: { currency: string; date: string }[] = [];
  let total = 0;
  for (const l of lines) {
    if (!l.amount) continue;
    const r = currency === "ILS" ? 1 : fx(currency, l.date);
    if (r == null || !Number.isFinite(r)) missing.push({ currency, date: l.date });
    else total += l.amount * r;
  }
  return { total, missing };
}

/** Extended foreign entity input supporting Israeli expense re-characterization, ownership %, and per-basket FTC classification. */
export interface ForeignEntityYear extends EntityYear {
  readonly ownershipPct?: number;
  /** Optional raw foreign ledger transactions to re-characterize under Israeli ITO §§17/32 deduction caps. */
  readonly txns?: readonly Txn[];
  readonly tags?: TagsDoc;
  readonly accountRules?: Readonly<Record<string, string>>;
  readonly trips?: readonly Trip[];
  readonly carPrice?: number;
  readonly unverifiedCar?: boolean;
  /** Optional pre-computed disallowed expenses in the foreign entity's native currency (added back to attributed profit). */
  readonly disallowedExpenses?: number;
  readonly disallowedExpensesDate?: string;
  /** Optional FTC basket classification for this entity's income (default "business", or per-stream breakdown in native currency). */
  readonly basket?: FtcBasket;
  /** True when the entity's services were physically performed in Israel (ITO §4A -> Israeli-source, ₪0 FTC!). */
  readonly performedInIsrael?: boolean;
  readonly treatyMaxRate?: number | null;
  readonly basketsNative?: readonly {
    readonly basket: FtcBasket;
    readonly income: number;
    readonly grossIncome?: number;
    readonly taxPaid: number;
    readonly date?: string;
    readonly performedInIsrael?: boolean;
    readonly treatyMaxRate?: number | null;
  }[];
}

export interface IlCrossBorderOptions {
  readonly deductionTable?: Pick<DeductionTable, "rules"> | readonly DeductionRule[];
  readonly priorExcessFtc?: readonly PriorExcessFtcEntry[];
  readonly zairOptions?: ZairExclusionOptions;
}

export interface IlCrossBorderResult extends CrossBorder {
  readonly disallowedForeignExpensesIls?: number;
  readonly ftcBreakdown?: FtcCalculationResult;
}

export function ilCrossBorder(
  T: Pick<IlRates, "brackets" | "point"> & Partial<Pick<IlRates, "zairCeiling">>,
  person: Person,
  y: number,
  home: readonly (EntityYear & { readonly ownershipPct?: number })[],
  foreign: readonly ForeignEntityYear[],
  fx: FxFn,
  today = new Date().toISOString().slice(0, 10),
  opts: IlCrossBorderOptions = {},
): IlCrossBorderResult {
  const unresolved = foreign.filter((e) => e.ilTreatment === "unresolved").map((e) => ({ entity: e.entity, country: e.country, type: e.type }));
  const flows = foreign.filter((e) => {
    const tr = effectiveIlTreatment(e);
    return tr === "transparent" || tr === "partnership";
  });

  const defaultTaxDate = `${y}-12-31` > today && today.startsWith(`${y}-`) ? today : `${y}-12-31`;
  const missing: { currency: string; date: string }[] = [];
  let attributedIncome = 0;
  let foreignTax = 0;
  let disallowedForeignExpensesIls = 0;

  const basketInputs: ForeignBasketInput[] = [];
  let useBasketEngine = Boolean(opts.priorExcessFtc?.length);

  for (const e of flows) {
    let entityIncomeIls = 0;
    if (e.lines.length > 0) {
      const c = convert(e.currency, e.lines, fx);
      entityIncomeIls += c.total;
      missing.push(...c.missing);
      if (e.txns?.length) {
        const rechar = recharacterizeForeignExpenses(e.txns, opts.deductionTable ?? DEFAULT_IL_DEDUCTION_TABLE, fx, {
          currency: e.currency,
          year: y,
          tags: e.tags,
          accountRules: e.accountRules,
          trips: e.trips,
          carPrice: e.carPrice,
          unverifiedCar: e.unverifiedCar,
        });
        entityIncomeIls += rechar.disallowedExpensesIls;
        disallowedForeignExpensesIls += rechar.disallowedExpensesIls;
        missing.push(...rechar.missingFx);
      }
    } else if (e.txns?.length) {
      const revTxns = e.txns.filter((t) => t.amount > 0 && +t.date.slice(0, 4) === y && group(t.category) === "business");
      const revConv = convert(
        e.currency,
        revTxns.map((t) => ({ date: t.date, amount: t.amount })),
        fx,
      );
      const rechar = recharacterizeForeignExpenses(e.txns, opts.deductionTable ?? DEFAULT_IL_DEDUCTION_TABLE, fx, {
        currency: e.currency,
        year: y,
        tags: e.tags,
        accountRules: e.accountRules,
        trips: e.trips,
        carPrice: e.carPrice,
        unverifiedCar: e.unverifiedCar,
      });
      entityIncomeIls += revConv.total - rechar.deductibleExpensesIls;
      disallowedForeignExpensesIls += rechar.disallowedExpensesIls;
      missing.push(...revConv.missing, ...rechar.missingFx);
    }

    if (e.disallowedExpenses && e.disallowedExpenses > 0) {
      const dConv = convert(e.currency, [{ date: e.disallowedExpensesDate || defaultTaxDate, amount: e.disallowedExpenses }], fx);
      entityIncomeIls += dConv.total;
      disallowedForeignExpensesIls += dConv.total;
      missing.push(...dConv.missing);
    }

    let entityTaxIls = 0;
    if (e.foreignTaxPaid > 0) {
      const tConv = convert(e.currency, [{ date: e.foreignTaxDate || defaultTaxDate, amount: e.foreignTaxPaid }], fx);
      entityTaxIls = tConv.total;
      missing.push(...tConv.missing);
    }

    attributedIncome += entityIncomeIls;
    foreignTax += entityTaxIls;

    if (e.basketsNative?.length) {
      useBasketEngine = true;
      for (const b of e.basketsNative) {
        const d = b.date || defaultTaxDate;
        const incC = b.income ? convert(e.currency, [{ date: d, amount: b.income }], fx) : { total: 0, missing: [] };
        const grossC = b.grossIncome ? convert(e.currency, [{ date: d, amount: b.grossIncome }], fx) : incC;
        const taxC = b.taxPaid ? convert(e.currency, [{ date: d, amount: b.taxPaid }], fx) : { total: 0, missing: [] };
        missing.push(...incC.missing, ...taxC.missing);
        basketInputs.push({
          basket: b.basket,
          foreignIncome: Math.max(0, incC.total),
          grossForeignIncome: Math.max(0, grossC.total),
          foreignTaxPaid: Math.max(0, taxC.total),
          country: e.country,
          performedInIsrael: b.performedInIsrael ?? e.performedInIsrael,
          ...(b.treatyMaxRate !== undefined ? { treatyMaxRate: b.treatyMaxRate } : {}),
        });
      }
    } else {
      if (e.basket || e.performedInIsrael || e.treatyMaxRate !== undefined) useBasketEngine = true;
      basketInputs.push({
        basket: e.basket ?? "business",
        foreignIncome: Math.max(0, entityIncomeIls),
        foreignTaxPaid: Math.max(0, entityTaxIls),
        country: e.country,
        performedInIsrael: e.performedInIsrael,
        ...(e.treatyMaxRate !== undefined ? { treatyMaxRate: e.treatyMaxRate } : {}),
      });
    }
  }

  const turnover = home.reduce((a, e) => a + e.revenue, 0);
  const expenses = home.reduce((a, e) => a + e.expenses, 0);
  const hasZairEntity = home.some((e) => e.type === "osek-zair");
  const zairOpts = zairOptionsFromFacts(person.facts, {
    year: y,
    ...(hasZairEntity && T.zairCeiling !== undefined ? { turnover, zairCeiling: T.zairCeiling } : {}),
    ...opts.zairOptions,
  });
  const blocked = zairExclusion(home, foreign, zairOpts);

  const f = person.facts;
  const isWoman = Boolean(f.isWoman);
  const fullThreshold = isWoman ? 22 : 23;
  const discharge = String(f.dischargeDate ?? f.discharge ?? "") || undefined;
  const serviceMonths =
    f.serviceMonths !== undefined && f.serviceMonths !== ""
      ? +f.serviceMonths
      : f.fullService === true
        ? fullThreshold
        : f.fullService === false
          ? 0
          : undefined;
  const points = 2.25 + soldierPoints(discharge, serviceMonths, y, isWoman) + Object.values(extraPoints(f, y)).reduce((a, p) => a + p, 0);

  const zair = hasZairEntity && !blocked.length && (T.zairCeiling === undefined || turnover <= T.zairCeiling);
  const domesticBusiness = zair ? turnover * 0.7 : Math.max(0, turnover - expenses);
  const foreignIncome = Math.max(0, attributedIncome);
  const ordinaryIncome = domesticBusiness + foreignIncome;
  const ordTax = bands(ordinaryIncome, T.brackets);
  const credits = Math.min(points * T.point, ordTax);

  let foreignTaxCredit: number;
  let ftcBreakdown: FtcCalculationResult | undefined;
  if (useBasketEngine) {
    ftcBreakdown = foreignTaxCreditByBasket({
      currentYear: y,
      netOrdinaryTax: ordTax - credits,
      ordinaryIncome,
      baskets: basketInputs,
      priorExcessFtc: opts.priorExcessFtc,
    });
    foreignTaxCredit = ftcBreakdown.totalCredit;
  } else {
    foreignTaxCredit = foreignTaxCreditCap({
      netOrdinaryTax: ordTax - credits,
      ordinaryIncome,
      foreignIncome,
      foreignTaxPaid: foreignTax,
    });
  }

  const obligations: Obligation[] = foreign.length
    ? [
        { form: "1301", country: "il", why: "annual return: a resident with a foreign business must file" },
        ...(attributedIncome || foreignTax || missing.length
          ? [{ form: "1324", country: "il", why: "foreign income and the foreign tax credit (appendix to 1301)" }]
          : []),
        ...foreign.map((e) => ({ form: "150", country: "il", why: `holding in a foreign entity (${e.entity})` })),
      ]
    : [];

  return {
    attributedIncome,
    foreignTax,
    foreignTaxCredit,
    blocked,
    obligations,
    missingFx: missing,
    ...(unresolved.length ? { unresolved } : {}),
    ...(disallowedForeignExpensesIls > 0 ? { disallowedForeignExpensesIls: r2(disallowedForeignExpensesIls) } : {}),
    ...(ftcBreakdown ? { ftcBreakdown } : {}),
  };
}
