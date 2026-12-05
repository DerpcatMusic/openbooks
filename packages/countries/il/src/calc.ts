// Israeli tax calculations, ported 1:1 from web/src/lib/planner.js (same expression order, so results are bit-identical).
// Osek zair (30% deemed expenses) vs actual expenses, Bituach Leumi + health tax, mandatory pension §47/§45A, credit points,
// donations §46, and the Taxximizer (every structure an Israeli resident could use, ranked by what you keep). Pure: no I/O.
import type { IlRates } from "./schema.ts";

export type Bands = readonly (readonly [number | null, number])[];

export function bands(income: number, cuts: Bands): number {
  // cuts: [[upTo, rate], ...]; upTo null = ∞
  let tax = 0,
    lo = 0;
  for (const [hi, rate] of cuts) {
    const part = Math.max(0, Math.min(income, hi ?? Infinity) - lo);
    tax += part * rate;
    lo = hi ?? Infinity;
  }
  return tax;
}

/** Invert Israeli progressive tax brackets to find the exact taxable income ceiling covered at 0% tax by `creditIls`. */
export function zeroTaxIncomeCeilingIl(creditIls: number, cuts: Bands): number {
  let rem = Math.max(0, creditIls),
    lo = 0;
  for (const [hi, rate] of cuts) {
    if (rem <= 0) return lo;
    const bound = hi ?? Infinity;
    const maxTax = (bound - lo) * rate;
    if (rem <= maxTax) return lo + rem / rate;
    rem -= maxTax;
    lo = bound;
  }
  return lo;
}

/** §39ב combat reservist points for tax year y from days served in y−1 (temporary 2026–2027 table, permanent from 2028). */
export function reservistPoints(days: number, y: number): number {
  if (y < 2026 || !days) return 0;
  if (y <= 2027) return days < 30 ? 0 : days < 40 ? 0.5 : days < 50 ? 0.75 : Math.min(4, 1 + 0.25 * Math.floor((days - 50) / 5));
  return days < 20 ? 0 : Math.min(4, 0.75 + 0.25 * Math.floor((days - 20) / 5));
}

/** Mandatory self-employed pension deposit (4.45% to half the average wage, 12.55% from half to the full average wage). */
export const mandatoryPension = (income: number, T: IlRates) => {
  const half = T.avgWageMonthly * 6;
  return bands(income, [
    [half, T.pensionRate1],
    [half * 2, T.pensionRate2],
    [null, 0],
  ]);
};

/**
 * Released soldier credit points (ITO §39A): 2 points/yr for full service (≥23 months for men, ≥22 months for women),
 * or 1 point/yr for partial service (≥12 months, or medical/operational discharge), prorated across the exact 36-month window
 * starting the calendar month AFTER discharge ("YYYY-MM" or "YYYY-MM-DD").
 */
export function soldierPoints(discharge: string | undefined, serviceMonths: number | undefined, y: number, isWoman = false): number {
  if (!discharge) return 0;
  const parts = discharge.trim().split("-");
  const dy = Number(parts[0]),
    dm = Number(parts[1]);
  if (!Number.isInteger(dy) || !Number.isInteger(dm) || dy < 1900 || dm < 1 || dm > 12) return 0;
  if (serviceMonths !== undefined && serviceMonths <= 0) return 0;
  const start = dy * 12 + dm,
    s = y * 12 + 1;
  let months = 0;
  for (let m = s; m < s + 12; m++) if (m > start && m <= start + 36) months++;
  if (!months) return 0;
  const fullThreshold = isWoman ? 22 : 23;
  return (((serviceMonths ?? 0) >= fullThreshold ? 2 : 1) * months) / 12;
}

/**
 * Bituach Leumi classification of attributed foreign transparent LLC income:
 *  - "active": treated as active self-employment income (transmitted via ITA Form 1301 box 150 / Appendix 1324 to BTL; default)
 *  - "passive": contested passive / non-work income ("הכנסה שלא מעבודה" under National Insurance Law §§350, 373A):
 *               25% of average wage (`blMinMonthly * 12`) is exempt; excess stacks above active base at passive rates
 *               (4.61% BL + 5.00% Health up to reduced ceiling; 7.00% BL + 5.00% Health up to max cap), with 52% §47A deduction on BL
 *  - "exempt": excluded from BTL assessment (e.g., pure capital gains or exempt corporate dividends under §350(a)(6))
 */
export type ForeignBlMode = "active" | "passive" | "exempt";

export interface PassiveBlRates {
  readonly blReduced?: number;
  readonly healthReduced?: number;
  readonly blFull?: number;
  readonly healthFull?: number;
}

export interface PlanInput {
  turnover: number;
  expenses: number;
  foreign?: number;
  /** Bituach Leumi treatment of `foreign` attributed LLC income (defaults to "active"). */
  foreignBlMode?: ForeignBlMode;
  zair: boolean;
  points: number;
  pension: number;
  donations: number;
  selfEmployed: boolean;
  withheld?: number;
  deductions?: number;
  credits?: number;
  /** A loss-of-work-capacity insurance deduction is claimed: the pension credit base drops from 5.5% to 5% (§45א(ו)). */
  disability?: boolean;
}
export interface Plan {
  business: number;
  pensionDed: number;
  pensionCredit: number;
  blBase: number;
  bl: number;
  health: number;
  blDed: number;
  taxable: number;
  gross: number;
  pointsCredit: number;
  donationCredit: number;
  tax: number;
  total: number;
  toPay: number;
  effective: number;
  keep: number;
}
/** Self-employed BL dues on a yearly base (reduced rate up to blReducedMonthly, full above; excludes Health Tax). */
const blDues = (base: number, T: IlRates) =>
  bands(base, [
    [T.blReducedMonthly * 12, T.blRateReduced],
    [null, T.blRateFull],
  ]);

/**
 * Exact closed-form algebraic solution to the circular ITO §47A 52% National Insurance deduction equation:
 *   B = clamp(I - α * blDues(B), B_min, B_max)
 * across all 3 statutory regions (below reduced ceiling, between reduced ceiling and max cap, and at/above max cap).
 * Note: α (52%) applies ONLY to National Insurance (`blRateReduced` / `blRateFull`), never to Health Insurance!
 */
export function blBaseAnalytical(income: number, T: IlRates, selfEmployed: boolean, deduct: boolean): number {
  const bMin = selfEmployed ? T.blMinMonthly * 12 : 0;
  const bRed = T.blReducedMonthly * 12;
  const bMax = T.blMaxMonthly * 12;
  const clamp = (b: number) => Math.min(Math.max(b, bMin), bMax);
  if (!deduct) return clamp(income);

  const alpha = T.blDeductPct;
  const r1 = T.blRateReduced;
  const r2 = T.blRateFull;
  const incomeAtRed = bRed * (1 + alpha * r1);
  const duesAtMax = r1 * bRed + r2 * Math.max(0, bMax - bRed);
  const incomeAtMax = bMax + alpha * duesAtMax;

  if (income >= incomeAtMax) return bMax;
  if (income > incomeAtRed) {
    return clamp((income + alpha * (r2 - r1) * bRed) / (1 + alpha * r2));
  }
  return clamp(income / (1 + alpha * r1));
}

/**
 * BL's yearly base for a self-employed person: income after the pension deduction and after the deductible share (blDeductPct, 52%) of the
 * dues themselves (btl.gov.il self-employed rates), within the minimum and maximum. The dues depend on the base, so it is solved by
 * fixed-point iteration (contraction factor 0.52 × 12.83% ≈ 0.07: converges to IEEE-754 machine precision in 30 rounds, matching
 * `blBaseAnalytical` to < 1e-11). `deduct` false: osek zair, whose income is 70% of turnover with no §47א deduction.
 */
export function blBaseOf(income: number, T: IlRates, selfEmployed: boolean, deduct: boolean): number {
  const clamp = (b: number) => Math.min(Math.max(b, selfEmployed ? T.blMinMonthly * 12 : 0), T.blMaxMonthly * 12);
  let base = clamp(income);
  if (deduct) for (let k = 0; k < 30; k++) base = clamp(income - T.blDeductPct * blDues(base, T));
  return base;
}

export interface ForeignLlcBituachLeumiComparison {
  readonly active: {
    readonly blBase: number;
    readonly bl: number;
    readonly health: number;
    readonly totalDues: number;
    readonly section47ADeduction: number;
  };
  readonly passive: {
    readonly activeBlBase: number;
    readonly passiveExemption: number;
    readonly passiveBlBase: number;
    readonly combinedBlBase: number;
    readonly bl: number;
    readonly health: number;
    readonly totalDues: number;
    readonly section47ADeduction: number;
  };
  readonly annualDuesDelta: number;
  readonly statute: string;
  readonly warning: string;
}

/**
 * Compute Bituach Leumi + Health Tax under National Insurance Law §§345, 350, 373A for domestic active profit plus
 * foreign transparent LLC income under both "active" (default ITA->BTL Form 1301 feed) and contested "passive" (`הכנסה שלא מעבודה`) positions.
 */
export function computeForeignLlcBituachLeumi(
  input: {
    domesticActiveNetAfterPension: number;
    foreignLlcIncome: number;
    selfEmployed: boolean;
    deductSection47A?: boolean;
    passiveRates?: PassiveBlRates;
  },
  T: IlRates,
): ForeignLlcBituachLeumiComparison {
  const deduct = input.deductSection47A ?? true;
  const red = T.blReducedMonthly * 12;
  const maxCap = T.blMaxMonthly * 12;
  const passiveExemption = T.blMinMonthly * 12; // 25% of average wage (₪3,442/mo = ₪41,304/yr in 2026)

  const pr1 = input.passiveRates?.blReduced ?? 0.0461;
  const hr1 = input.passiveRates?.healthReduced ?? 0.05;
  const pr2 = input.passiveRates?.blFull ?? 0.07;
  const hr2 = input.passiveRates?.healthFull ?? 0.05;

  // 1. Active mode: foreign income pooled into self-employed active base
  const totalActiveIncome = Math.max(0, input.domesticActiveNetAfterPension) + Math.max(0, input.foreignLlcIncome);
  const activeBase = blBaseOf(totalActiveIncome, T, input.selfEmployed, deduct);
  const activeBl = blDues(activeBase, T);
  const activeHealth = bands(activeBase, [
    [red, T.healthRateReduced],
    [null, T.healthRateFull],
  ]);
  const activeDed = deduct ? Math.min(T.blDeductPct * activeBl, totalActiveIncome) : 0;

  // 2. Passive mode: domestic active income fills lower brackets first; foreign passive income above 25% avg-wage exemption stacks on top up to maxCap
  const hasActiveWork = input.selfEmployed && input.domesticActiveNetAfterPension > 0;
  const domBase = hasActiveWork ? blBaseOf(input.domesticActiveNetAfterPension, T, true, deduct) : 0;
  const domBl = blDues(domBase, T);
  const domHealth = bands(domBase, [
    [red, T.healthRateReduced],
    [null, T.healthRateFull],
  ]);

  const rawPassiveAfterExempt = Math.max(0, Math.max(0, input.foreignLlcIncome) - passiveExemption);
  const maxPassiveRoom = Math.max(0, maxCap - domBase);
  const passiveBlOnStack = (pBase: number) => {
    const lo = domBase;
    const hi = domBase + pBase;
    const inReduced = Math.max(0, Math.min(hi, red) - Math.min(lo, red));
    const inFull = Math.max(0, hi - Math.max(lo, red));
    return inReduced * pr1 + inFull * pr2;
  };
  const passiveHealthOnStack = (pBase: number) => {
    const lo = domBase;
    const hi = domBase + pBase;
    const inReduced = Math.max(0, Math.min(hi, red) - Math.min(lo, red));
    const inFull = Math.max(0, hi - Math.max(lo, red));
    return inReduced * hr1 + inFull * hr2;
  };

  let passiveBase = Math.min(rawPassiveAfterExempt, maxPassiveRoom);
  if (deduct && passiveBase > 0) {
    for (let k = 0; k < 30; k++) {
      passiveBase = Math.min(Math.max(0, rawPassiveAfterExempt - T.blDeductPct * passiveBlOnStack(passiveBase)), maxPassiveRoom);
    }
  }
  const passBl = passiveBlOnStack(passiveBase);
  const passHealth = passiveHealthOnStack(passiveBase);
  const totalPassBl = domBl + passBl;
  const totalPassHealth = domHealth + passHealth;
  const passDed = deduct ? Math.min(T.blDeductPct * totalPassBl, totalActiveIncome) : 0;

  return {
    active: {
      blBase: activeBase,
      bl: activeBl,
      health: activeHealth,
      totalDues: activeBl + activeHealth,
      section47ADeduction: activeDed,
    },
    passive: {
      activeBlBase: domBase,
      passiveExemption,
      passiveBlBase: passiveBase,
      combinedBlBase: domBase + passiveBase,
      bl: totalPassBl,
      health: totalPassHealth,
      totalDues: totalPassBl + totalPassHealth,
      section47ADeduction: passDed,
    },
    annualDuesDelta: activeBl + activeHealth - (totalPassBl + totalPassHealth),
    statute: "National Insurance Law §§345, 350, 373A; ITO §47A",
    warning:
      "ITA transmits Form 1301 / Appendix 1324 attributed LLC income to Bituach Leumi electronically. Where the Israeli member actively works in or manages the LLC, BTL routinely assesses active self-employed rates (up to 18%); passive non-work classification requires genuine non-involvement and CPA representation.",
  };
}

/**
 * One scenario. deductions: extra §17(5א)/disability-type deductions (taxable income only); credits: extra credits such as §45א life insurance
 * (applied last, capped). zair = 30% deemed expenses (no §47א BL deduction); otherwise actual expenses with 52% of BL deductible.
 * `foreign` (attributed foreign income) is added after the 30%: deemed expenses never apply to it.
 */
export function ilPlan(i: PlanInput, T: IlRates): Plan {
  const domesticNet = Math.max(0, i.zair ? i.turnover * 0.7 : i.turnover - i.expenses);
  const foreignAmt = i.foreign ?? 0;
  const business = domesticNet + foreignAmt;
  const capBase = Math.min(business, T.mezakaMonthly * 24);
  const pensionDed = Math.min(i.pension, T.depositPct * capBase),
    pensionCreditBase = Math.min(i.pension - pensionDed, (i.disability ? T.creditPctDisability : T.creditPct) * capBase);

  const red = T.blReducedMonthly * 12;
  let blBase: number;
  let bl: number;
  let health: number;
  let blDed: number;

  if (!i.foreignBlMode || i.foreignBlMode === "active") {
    blBase = blBaseOf(business - pensionDed, T, i.selfEmployed, !i.zair);
    bl = blDues(blBase, T);
    health = bands(blBase, [
      [red, T.healthRateReduced],
      [null, T.healthRateFull],
    ]);
    blDed = i.zair ? 0 : Math.min(T.blDeductPct * bl, business - pensionDed);
  } else if (i.foreignBlMode === "exempt") {
    const domAfterPension = Math.max(0, domesticNet - pensionDed);
    blBase = i.selfEmployed && domAfterPension === 0 && foreignAmt > 0 && i.turnover === 0 ? 0 : blBaseOf(domAfterPension, T, i.selfEmployed, !i.zair);
    bl = blDues(blBase, T);
    health = bands(blBase, [
      [red, T.healthRateReduced],
      [null, T.healthRateFull],
    ]);
    blDed = i.zair ? 0 : Math.min(T.blDeductPct * bl, business - pensionDed);
  } else {
    const cmp = computeForeignLlcBituachLeumi(
      {
        domesticActiveNetAfterPension: Math.max(0, domesticNet - pensionDed),
        foreignLlcIncome: Math.max(0, foreignAmt),
        selfEmployed: i.selfEmployed,
        deductSection47A: !i.zair,
      },
      T,
    );
    blBase = cmp.passive.combinedBlBase;
    bl = cmp.passive.bl;
    health = cmp.passive.health;
    blDed = i.zair ? 0 : Math.min(T.blDeductPct * bl, business - pensionDed);
  }

  const taxable = Math.max(0, business - pensionDed - blDed - (i.deductions ?? 0));
  const gross = bands(taxable, T.brackets);
  const pointsCredit = Math.min(gross, i.points * T.point),
    pensionCredit = Math.min(gross - pointsCredit, T.creditRate * pensionCreditBase);
  const donationCredit = Math.min(gross - pointsCredit - pensionCredit, i.donations >= T.donationMin ? T.creditRate * Math.min(i.donations, 0.3 * taxable) : 0);
  const otherCredit = Math.min(gross - pointsCredit - pensionCredit - donationCredit, i.credits ?? 0);
  const tax = gross - pointsCredit - pensionCredit - donationCredit - otherCredit;
  const total = tax + bl + health;
  const grossIncome = i.turnover + foreignAmt;
  return {
    business,
    pensionDed,
    pensionCredit,
    blBase,
    bl,
    health,
    blDed,
    taxable,
    gross,
    pointsCredit,
    donationCredit,
    tax,
    total,
    toPay: tax - (i.withheld ?? 0),
    effective: grossIncome ? total / grossIncome : 0,
    keep: grossIncome - (i.zair ? 0 : i.expenses) - total,
  };
}

// ---------- TAXXIMIZER ----------
// Assumptions (shown on the page): no ECI / US PE; foreign entities managed from Israel (Israeli-resident for tax); Ltd and C-corp pay all
// profit out the same year; §62א attribution and §81ב 2% not triggered; BL on annualised monthly bands; credit points as entered.

const employerBL = (s: number, T: IlRates) =>
  bands(s, [
    [T.blReducedMonthly * 12, T.ltd.erReduced],
    [T.blMaxMonthly * 12, T.ltd.erFull],
    [null, 0],
  ]);
const employeeBL = (s: number, T: IlRates) =>
  bands(s, [
    [T.blReducedMonthly * 12, T.ltd.eeReduced],
    [T.blMaxMonthly * 12, T.ltd.eeFull],
    [null, 0],
  ]);
const pensionMax = (i: number, T: IlRates) => (T.depositPct + T.creditPct) * Math.min(i, T.mezakaMonthly * 24);

export interface CompanyYear {
  salary: number;
  employerBL: number;
  employeeBL: number;
  salaryTax: number;
  corp: number;
  div: number;
  divTax: number;
  keep: number;
  tax: number;
  bl: number;
}
/** One company year: grid-search the owner's salary (deductible + BL) vs the rest as corporate tax + dividend tax + surtax. */
export function company(profit: number, i: { points: number }, T: IlRates, corpRate = T.ltd.corpRate, bl = true): CompanyYear {
  const L = T.ltd,
    step = Math.max(1000, Math.round(profit / 200));
  let best: CompanyYear | null = null;
  for (let s = 0; s <= profit; s += step) {
    const er = bl ? employerBL(s, T) : 0,
      base = profit - s - er;
    if (base < 0) break;
    const corp = base * corpRate,
      div = base - corp,
      ee = bl ? employeeBL(s, T) : 0;
    const salaryTax = Math.max(0, bands(s, T.brackets) - i.points * T.point);
    // §121ב: 3% general surtax applies to total income (s + div) above threshold;
    // Amendment 277 (§121ב(א1), 2025+) 2% capital surtax applies ONLY to capital income (`div`) above threshold on its own.
    const overGeneral = Math.min(div, Math.max(0, s + div - Math.max(s, L.surtaxThreshold)));
    const overCapital = Math.max(0, div - L.surtaxThreshold);
    const divTax = div * L.divRate + overGeneral * L.surtax + overCapital * L.surtaxCapital;
    const keep = s - ee - salaryTax + div - divTax;
    if (!best || keep > best.keep)
      best = { salary: s, employerBL: er, employeeBL: ee, salaryTax, corp, div, divTax, keep, tax: corp + salaryTax + divTax, bl: er + ee };
  }
  return best!; // s = 0 always runs (profit ≥ 0)
}

export type Clients = "business" | "consumer" | "foreign";
export type StructureKey = "patur" | "murshe" | "ltd" | "llc" | "ccorp";
export interface TaxximizeInput {
  revenue: number;
  expenses: number;
  vatExpenses?: number;
  clients: Clients;
  points: number;
  paturOk?: boolean;
  /** Osek zair (30% deemed expenses) is legally closed by ITO §§87B–87E (e.g. holding a foreign LLC, controlling ≥10% of a company, employees, or 3-year lockout). */
  zairExcluded?: boolean;
  /** ILS per USD for the foreign structures' US costs; missing = those rows say the rate is missing (never a default). */
  fx?: number | null;
  costs?: Partial<Record<string, number>>;
}
/** The foreign side Taxximizer needs (US pack table: costs in $, corpRate). */
export interface ForeignCosts {
  costs?: { llc?: number; ccorp?: number };
  corpRate?: number;
}
/** label/noteKey/why.k/levers[].k are i18n key suffixes (taxximizer.label.*, .note.*, .why.*, .lever.*). */
export interface Lever {
  k: string;
  amount?: number;
  salary?: number;
  div?: number;
}
export type Structure =
  | {
      key: StructureKey;
      label: string;
      ok: true;
      cost: number;
      vatCost: number;
      tax: number;
      bl: number;
      keep: number;
      cash: number;
      pension: number;
      zair?: boolean;
      noteKey: string;
      levers: Lever[];
      salary?: number;
      div?: number;
    }
  | { key: StructureKey; label: string; ok: false; why: { k: string; amount?: number } };
type Ok = Extract<Structure, { ok: true }>;

export function taxximize(i: TaxximizeInput, T: IlRates, U?: ForeignCosts): { rows: Structure[]; ranked: Ok[]; best: Ok | undefined } {
  const vat = T.vatRate ?? 0.18,
    fx = i.fx ?? null,
    under = i.revenue <= T.zairCeiling,
    zairAllowed = under && !i.zairExcluded;
  const consumer = i.clients === "consumer";
  const recovered = ((i.vatExpenses ?? i.expenses) * vat) / (1 + vat);
  const reg = { turnover: consumer ? i.revenue / (1 + vat) : i.revenue, expenses: i.expenses - recovered };
  const flat = { turnover: i.revenue, expenses: i.expenses };
  type Base = typeof flat;
  const osek = (key: StructureKey, label: string, base: Base, cost: number, zairOk: boolean, noteKey: string): Ok => {
    const plans: (Plan & { zair: boolean; pension: number })[] = [];
    for (const zair of zairOk ? [true, false] : [false])
      for (const pension of [
        0,
        Math.round(mandatoryPension(base.turnover - (zair ? base.turnover * 0.3 : base.expenses), T)),
        Math.round(pensionMax(Math.max(0, zair ? base.turnover * 0.7 : base.turnover - base.expenses), T)),
      ]) {
        const p = ilPlan({ turnover: base.turnover, expenses: base.expenses, zair, points: i.points, pension, donations: 0, selfEmployed: true }, T);
        plans.push({ ...p, zair, pension, keep: base.turnover - base.expenses - p.total - cost });
      }
    const b = plans.reduce((a, x) => (x.keep > a.keep ? x : a));
    return {
      key,
      label,
      ok: true,
      cost,
      vatCost: i.revenue - base.turnover - (i.expenses - base.expenses),
      tax: b.tax,
      bl: b.bl + b.health,
      keep: b.keep,
      cash: b.keep - b.pension,
      pension: b.pension,
      zair: b.zair,
      noteKey,
      levers: [{ k: b.zair ? "zair" : "actual" }, b.pension ? { k: "pension", amount: Math.round(b.pension) } : { k: "noPension" }],
    };
  };
  const corp = (key: StructureKey, label: string, base: Base, cost: number, rate: number, noteKey: string, bl = true): Ok => {
    const c = company(Math.max(0, base.turnover - base.expenses - cost), i, T, rate, bl);
    return {
      key,
      label,
      ok: true,
      cost,
      vatCost: i.revenue - base.turnover - (i.expenses - base.expenses),
      tax: c.tax,
      bl: c.bl,
      keep: c.keep,
      cash: c.keep,
      pension: 0,
      noteKey,
      levers: [{ k: "salaryDiv", salary: Math.round(c.salary), div: Math.round(c.div) }],
      salary: c.salary,
      div: c.div,
    };
  };
  const abroad = i.clients === "foreign" ? flat : reg;
  const noRate = (key: StructureKey): Structure => ({ key, label: key, ok: false, why: { k: "noRate" } });
  // ponytail: `as number` mirrors planner.js, where a missing cost is undefined and poisons the row to NaN; tables always carry costs
  const C = { ...T.costs, ...i.costs } as Record<string, number>,
    UC = U?.costs ?? {};
  const rows: Structure[] = [
    under && i.paturOk !== false
      ? osek("patur", "patur", flat, C.patur as number, zairAllowed, "patur")
      : { key: "patur", label: "patur", ok: false, why: i.paturOk === false ? { k: "patur" } : { k: "ceiling", amount: T.zairCeiling } },
    osek("murshe", zairAllowed ? "murshePlus" : "murshe", reg, C.murshe as number, zairAllowed, zairAllowed ? "murshePlus" : "murshe"),
    corp("ltd", "ltd", reg, C.ltd as number, T.ltd.corpRate, "ltd"),
    UC.llc && !fx ? noRate("llc") : osek("llc", "llc", abroad, (UC.llc ?? 0) * (fx ?? 0) + (C.llc as number), false, "llc"),
    UC.ccorp && !fx
      ? noRate("ccorp")
      : corp("ccorp", "ccorp", abroad, (UC.ccorp ?? 0) * (fx ?? 0) + (C.ccorp as number), Math.max(U?.corpRate ?? 0.21, T.ltd.corpRate), "ccorp"),
  ];
  const ranked = rows.filter((r): r is Ok => r.ok).sort((a, b) => b.keep - a.keep);
  return { rows, ranked, best: ranked[0] };
}

// ---------- SITUATION-ADAPTIVE STRATEGY & 2026 "MONEY SAUCE" ENGINE ----------
// Computes legal, cited, situation-specific tax-optimization & payment-rail plays tailored to the taxpayer's exact entity mix
// (e.g., Israeli osek + US disregarded LLC), cross-border treatments, current deposits, idle cash, gateways, and lifestyle-to-business deductions.

export type StrategyCategory = "structure" | "shelter" | "crossborder" | "classification" | "credits";
export type StrategyRisk = "none" | "low" | "medium" | "high";

export interface StrategyHolding {
  readonly entity: string;
  readonly name?: string;
  readonly country: string;
  readonly type: string;
  readonly ilTreatment?: "unresolved" | "transparent" | "company";
  readonly revenueIls?: number;
  readonly expensesIls?: number;
}

export interface StrategyInput {
  readonly year: number;
  readonly types: readonly string[];
  readonly currentType: string | null;
  readonly holdings: readonly StrategyHolding[];
  readonly revenueIls: number;
  readonly expensesIls: number;
  readonly clients: Clients;
  readonly points: number;
  readonly paturOk?: boolean;
  readonly zairExcluded?: boolean;
  readonly pensionDeposited?: number;
  readonly khDeposited?: number;
  readonly gemelDeposited?: number;
  readonly donations?: number;
  readonly usRoyaltiesUsd?: number;
  /** US listener share of global music royalties (0..1, default 0.40 when global royalties are passed). */
  readonly usRoyaltyListenerShare?: number;
  readonly usWithheldPct?: number;
  readonly recoverablePriorUsWithholdingUsd?: number;
  readonly uncategorizedExpenseIls?: number;
  readonly fx?: number | null;
  readonly costs?: Partial<Record<string, number>>;

  // Optional 2026 "Money Sauce" live signals:
  readonly mercuryIdleUsd?: number;
  readonly stripeIlsB2CGrossIls?: number;
  readonly stripeIlsAvgTicket?: number;
  readonly polarEarlyMember?: boolean;
  readonly polarMonthlyVolumeUsd?: number;
  readonly polarPayoutsPerMonth?: number;
  readonly annualRepatriatedUsd?: number;
  readonly repatriationFeesUsd?: number;
  readonly usdSpendWithoutIoCashbackUsd?: number;
  readonly nonUsdMercurySwipesUsd?: number;
  readonly homeStudioRooms?: number;
  readonly homeTotalRooms?: number;
  readonly homeUtilitiesAnnualIls?: number;
  readonly homeStudioRefreshmentsIls?: number;
  readonly domesticVatHardwareGrossIls?: number;
  readonly mobileAnnualSpendIls?: number;
  readonly overseasConferenceDays?: number;
  readonly overseasConferenceNights?: number;
  readonly overseasConferenceHotelNightUsd?: number;
  readonly overseasConferenceBoostedCountry?: boolean;
  readonly ebikeAndBusinessTransitIls?: number;
  readonly pullableDecemberPayoutsIls?: number;
  readonly soldierShieldActive?: boolean;
  readonly tnufaRdBudgetIls?: number;
  readonly consideringUsCCorp?: boolean;
  readonly israeliRdSpendUsd?: number;
}

export interface StrategyPlay {
  readonly id: string;
  readonly category: StrategyCategory;
  readonly title_en: string;
  readonly title_he: string;
  readonly summary_en: string;
  readonly summary_he: string;
  readonly appliesBecause_en: string;
  readonly appliesBecause_he: string;
  readonly guardrail_en: string;
  readonly guardrail_he: string;
  readonly howToExecute_en?: readonly string[];
  readonly howToExecute_he?: readonly string[];
  readonly statute: string;
  readonly sourceUrl: string;
  readonly sourceUrls?: readonly string[];
  readonly annualSavingIls: number;
  readonly annualGainIls?: number;
  readonly longTermCompoundedGainIls?: number;
  readonly deferralIls?: number;
  readonly risk: StrategyRisk;
  readonly actionHref: string;
}

const annuity5Yr = (annualIls: number, rate = 0.07) => Math.round(annualIls * (((1 + rate) ** 5 - 1) / rate));

/**
 * Generate ranked, legally cited, situation-adaptive tax & treasury plays for the taxpayer's exact structure & numbers.
 * Every ₪ amount is computed directly by ilPlan / company / taxximize / statutory formulas (zero fabricated estimates).
 */
export function strategyPlays(inp: StrategyInput, T: IlRates, U?: ForeignCosts): StrategyPlay[] {
  const plays: StrategyPlay[] = [];
  const hasUsLlc = inp.types.includes("llc-disregarded") || inp.holdings.some((h) => h.type === "llc-disregarded");
  const hasIlOsek = inp.types.some((t) => t.startsWith("osek-"));
  const isOsekPatur = inp.currentType === "osek-patur" || inp.types.includes("osek-patur");
  const isMurshe = inp.currentType === "osek-murshe" || inp.types.includes("osek-murshe") || inp.currentType === "ltd";
  const hasAnyCorpOrForeignHolding = inp.holdings.length > 0 || hasUsLlc;
  const effectiveZairExcluded = Boolean(inp.zairExcluded || hasAnyCorpOrForeignHolding);
  const zairNow = inp.currentType === "osek-zair" && !effectiveZairExcluded && inp.revenueIls <= T.zairCeiling;
  const unresolved = inp.holdings.filter((h) => h.ilTreatment === "unresolved");

  const foreignNet = inp.holdings
    .filter((h) => h.ilTreatment === "transparent")
    .reduce((s, h) => s + Math.max(0, (h.revenueIls ?? 0) - (h.expensesIls ?? 0)), 0);

  const basePlanInput: PlanInput = {
    turnover: inp.revenueIls,
    expenses: inp.expensesIls,
    foreign: foreignNet,
    zair: zairNow,
    points: inp.points,
    pension: inp.pensionDeposited ?? 0,
    donations: inp.donations ?? 0,
    selfEmployed: true,
  };
  const baseline = ilPlan(basePlanInput, T);
  const profit = baseline.business;
  const zeroTaxCeiling = Math.round(zeroTaxIncomeCeilingIl(inp.points * T.point, T.brackets));
  const insideZeroTaxShield = baseline.tax === 0 && baseline.taxable <= zeroTaxCeiling;
  const mandatoryPenFloor = Math.round(mandatoryPension(profit, T));

  const actualBasePlan = ilPlan({ ...basePlanInput, zair: false }, T);
  const actualExpenseSaving = (extraExpenseIls: number) =>
    extraExpenseIls > 0
      ? Math.round(Math.max(0, actualBasePlan.total - ilPlan({ ...basePlanInput, zair: false, expenses: inp.expensesIls + extraExpenseIls }, T).total))
      : 0;

  // 1. Structure optimization (situation-aware: honors zairExcluded & real entity mix)
  const tx = taxximize(
    {
      revenue: inp.revenueIls,
      expenses: inp.expensesIls,
      clients: inp.clients,
      points: inp.points,
      paturOk: inp.paturOk,
      zairExcluded: effectiveZairExcluded,
      fx: inp.fx,
      costs: inp.costs,
    },
    T,
    U,
  );
  const mapKey: Record<string, StructureKey> = {
    "osek-patur": "patur",
    "osek-zair": "murshe",
    "osek-murshe": "murshe",
    ltd: "ltd",
    "llc-disregarded": "llc",
    "llc-ccorp": "ccorp",
  };
  const currentKey = inp.currentType ? mapKey[inp.currentType] : undefined;
  const currentRow = currentKey ? tx.rows.find((x) => x.key === currentKey && x.ok) : undefined;
  if (tx.best && currentRow && currentRow.ok && tx.best.key !== currentRow.key) {
    const gain = Math.round(tx.best.keep - currentRow.keep);
    if (gain > 250) {
      plays.push({
        id: "strategy.structure",
        category: "structure",
        title_en: `Switch structure to ${tx.best.label.toUpperCase()} for maximum net keep`,
        title_he: `מעבר למבנה ${tx.best.label.toUpperCase()} להגדלת הנטו השנתי`,
        summary_en: `At your current revenue, expenses, and client mix, ${tx.best.label.toUpperCase()} keeps more after income tax, Bituach Leumi, VAT, and compliance costs than your current ${inp.currentType}.`,
        summary_he: `בהכנסות, בהוצאות ובתמהיל הלקוחות הנוכחי שלך, מבנה ${tx.best.label.toUpperCase()} משאיר יותר נטו לאחר מס הכנסה, ביטוח לאומי, מע"מ ועלויות רו"ח לעומת ${inp.currentType}.`,
        appliesBecause_en: `Active structure: ${inp.types.join(" + ")}${effectiveZairExcluded ? " (Osek Zair 30% deemed expenses excluded under §87ד)" : ""}.`,
        appliesBecause_he: `מבנה פעיל: ${inp.types.join(" + ")}${effectiveZairExcluded ? " (מסלול עוסק זעיר 30% חסום לפי סעיף 87ד)" : ""}.`,
        guardrail_en:
          "Structural changes take effect by tax year / VAT registration date; verify VAT-exempt profession list and accounting transition with a CPA.",
        guardrail_he: 'שינוי התאגדות חל לפי שנת מס / מועד רישום במע"מ; יש לוודא רשימת מקצועות פטורים ומעבר מסודר עם רו"ח.',
        howToExecute_en: [
          "Review annual export vs domestic B2C share and confirm VAT registration timing on Form 821.",
          "Transition bookkeeping cleanly at month/year boundary and notify Rehovot VAT/Income Tax offices.",
        ],
        howToExecute_he: [
          "בחן את יחס הייצוא מול לקוחות פרטיים בישראל ותזמן את המעבר במע״מ (טופס 821).",
          "בצע מעבר מסודר של הפקת החשבוניות והדיווחים בתחילת תקופת דיווח.",
        ],
        statute: "ITO §87ד, §121, §126; VAT Law §31",
        sourceUrl: "https://he.wikisource.org/wiki/פקודת_מס_הכנסה#סעיף_121",
        sourceUrls: ["https://he.wikisource.org/wiki/פקודת_מס_הכנסה#סעיף_121", "https://he.wikisource.org/wiki/חוק_מס_ערך_מוסף"],
        annualSavingIls: gain,
        annualGainIls: gain,
        longTermCompoundedGainIls: annuity5Yr(gain),
        risk: "low",
        actionHref: "/settings",
      });
    }
  }

  // 2. Keren Hishtalmut §17(5א) & §9(16ב) Forever-0%-CGT Wrapper (up to ₪20,566/yr)
  if (profit > 0 && hasIlOsek) {
    const maxDedKh = T.khPct * Math.min(profit, T.khIncomeCap);
    const alreadyKh = Math.max(0, inp.khDeposited ?? 0);
    const addDedKh = Math.max(0, maxDedKh - Math.min(alreadyKh, maxDedKh));
    const roomTo20566 = Math.max(0, 20_566 - alreadyKh);

    const withKh = ilPlan({ ...basePlanInput, deductions: addDedKh }, T);
    const immediateSaving = Math.round(Math.max(0, baseline.total - withKh.total));
    const twentyYr0CgtShield = Math.round(roomTo20566 * ((1 + 0.09) ** 20 - 1) * 0.25);

    if (immediateSaving > 0) {
      plays.push({
        id: "strategy.kh",
        category: "shelter",
        title_en: "Max out Keren Hishtalmut (§17(5א) & §9(16ב)) — immediate deduction + forever-0%-CGT up to ₪20,566",
        title_he: "מיצוי הפקדה לקרן השתלמות (סעיף 17(5א) ו-9(16ב)) — ניכוי מיידי ופטור נצחי ממס רווחי הון עד ₪20,566",
        summary_en: `Deposit up to ₪20,566/yr (₪${Math.round(addDedKh).toLocaleString("en-US")} immediately deductible at 4.5% of profit) into a low-fee S&P 500 / IRA Keren Hishtalmut before Dec 31 to save ₪${immediateSaving.toLocaleString("en-US")} now and shield ~₪${twentyYr0CgtShield.toLocaleString("en-US")} in permanent 0% Capital Gains Tax!`,
        summary_he: `הפקדה של עד ₪20,566 בשנה (מתוכה ₪${Math.round(addDedKh).toLocaleString("en-US")} מוכרת בניכוי מיידי של 4.5%) לקרן השתלמות מחקה S&P 500 / IRA לפני 31.12 חוסכת ₪${immediateSaving.toLocaleString("en-US")} השנה ויוצרת מגן פטור נצחי מ-25% מס רווחי הון בשווי ~₪${twentyYr0CgtShield.toLocaleString("en-US")}!`,
        appliesBecause_en: `Self-employed Israeli profit of ₪${Math.round(profit).toLocaleString("en-US")} with ₪${Math.round(alreadyKh).toLocaleString("en-US")} deposited so far.`,
        appliesBecause_he: `רווח עצמאי של ₪${Math.round(profit).toLocaleString("en-US")} עם הפקדה נוכחית של ₪${Math.round(alreadyKh).toLocaleString("en-US")}.`,
        guardrail_en: "Must clear in the fund before Dec 31 (backdates seniority to Jan 31 of the tax year); works even on Osek Zair.",
        guardrail_he: "חייב להיקלט בקרן עד 31 בדצמבר (מקבע ותק רטרואקטיבי מ-31 בינואר); מוכר גם במסלול עוסק זעיר.",
        howToExecute_en: [
          `Wire ₪${Math.round(roomTo20566).toLocaleString("en-US")} to an S&P 500 / IRA self-employed Keren Hishtalmut at least 3–5 business days before Dec 31.`,
          "Keep the fund open past 6 years without withdrawing so future equity compounding stays 0%-CGT forever.",
        ],
        howToExecute_he: [
          `העבר ₪${Math.round(roomTo20566).toLocaleString("en-US")} לקרן השתלמות לעצמאים במסלול S&P 500 / IRA לפני 31 בדצמבר.`,
          "השאר את הכסף בקרן גם לאחר 6 שנים לקבלת נזילות מלאה ופטור נצחי ממס רווחי הון.",
        ],
        statute: "ITO §17(5א), §9(16ב), §87ד(א)",
        sourceUrl:
          "https://www.kolzchut.org.il/he/%D7%A7%D7%A8%D7%9F_%D7%94%D7%A9%D7%AA%D7%9C%D7%9E%D7%95%D7%AA_%D7%9C%D7%A2%D7%95%D7%91%D7%93_%D7%A2%D7%A6%D7%9E%D7%90%D7%99",
        sourceUrls: [
          "https://www.kolzchut.org.il/he/%D7%A7%D7%A8%D7%9F_%D7%94%D7%A9%D7%AA%D7%9C%D7%9E%D7%95%D7%AA_%D7%9C%D7%A2%D7%95%D7%91%D7%93_%D7%A2%D7%A6%D7%9E%D7%90%D7%99",
          "https://he.wikisource.org/wiki/פקודת_מס_הכנסה#סעיף_17",
        ],
        annualSavingIls: immediateSaving,
        annualGainIls: immediateSaving,
        longTermCompoundedGainIls: twentyYr0CgtShield,
        risk: "none",
        actionHref: "/tax/il",
      });
    } else if (insideZeroTaxShield && roomTo20566 > 500) {
      // Play 12 Soldier Shield mode: 0% income tax today, so urge ₪20,566 KH + ₪83,641 Gemel & block voluntary pension lockup!
      const yr1TaxFreeAlpha = Math.round(roomTo20566 * 0.09 * 0.25);
      plays.push({
        id: "strategy.soldier-kh-0cgt",
        category: "shelter",
        title_en: `Soldier Shield (0% Tax ≤ ₪${zeroTaxCeiling.toLocaleString("en-US")}): Max ₪20,566 Forever-0%-CGT Keren Hishtalmut & Block Voluntary Pension Lockup!`,
        title_he: `מגן חייל משוחרר (0% מס עד ₪${zeroTaxCeiling.toLocaleString("en-US")}): מקסם ₪20,566 בקרן השתלמות ואל תנעל פנסיה מעבר לחובה!`,
        summary_en: `At ${inp.points} credit points your income tax is ₪0, so voluntary pension above your ₪${mandatoryPenFloor.toLocaleString("en-US")} mandatory floor saves ₪0 income tax while locking cash until age 67! Instead, deposit ₪${Math.round(roomTo20566).toLocaleString("en-US")} into Keren Hishtalmut (0% CGT forever, worth ~₪${twentyYr0CgtShield.toLocaleString("en-US")}) + up to ₪83,641 into liquid Kupat Gemel LeHashka'a.`,
        summary_he: `עם ${inp.points} נקודות זיכוי מס ההכנסה שלך הוא ₪0, ולכן הפקדה התנדבותית לפנסיה מעבר לחובת החוק (₪${mandatoryPenFloor.toLocaleString("en-US")}) חוסכת ₪0 מס הכנסה ונועלת את הכסף עד גיל 67! במקום זאת הפקד ₪${Math.round(roomTo20566).toLocaleString("en-US")} לקרן השתלמות (פטור נצחי מ-25% מס רווחי הון בשווי ~₪${twentyYr0CgtShield.toLocaleString("en-US")}) ועד ₪83,641 לגמל להשקעה.`,
        appliesBecause_en: `Taxable income ₪${Math.round(baseline.taxable).toLocaleString("en-US")} sits inside your ₪${zeroTaxCeiling.toLocaleString("en-US")} 0%-tax credit shield.`,
        appliesBecause_he: `ההכנסה החייבת (₪${Math.round(baseline.taxable).toLocaleString("en-US")}) נמצאת בתוך מגן 0% המס (₪${zeroTaxCeiling.toLocaleString("en-US")}).`,
        guardrail_en:
          "Still pay the mandatory self-employed pension floor (max ₪14,044/yr); wire Keren Hishtalmut before Dec 31 to backdate seniority to Jan 31.",
        guardrail_he: "הקפד להפקיד את מינימום הפנסיה חובה לעצמאים (מקסימום ₪14,044); העבר לקרן ההשתלמות לפני 31.12 לקיבוע ותק מינואר.",
        howToExecute_en: [
          `Cap ${inp.year} pension deposits strictly at the mandatory floor (₪${mandatoryPenFloor.toLocaleString("en-US")}).`,
          `Deposit ₪${Math.round(roomTo20566).toLocaleString("en-US")} into an S&P 500 / IRA Keren Hishtalmut before Dec 31.`,
          "Route additional liquid ILS reserves (up to ₪83,641/yr) into Kupat Gemel LeHashka'a.",
        ],
        howToExecute_he: [
          `הגבל הפקדת פנסיה למינימום החובה בלבד (₪${mandatoryPenFloor.toLocaleString("en-US")}).`,
          `הפקד ₪${Math.round(roomTo20566).toLocaleString("en-US")} לקרן השתלמות במסלול S&P 500 / IRA לפני 31.12.`,
          "נתב עודפים נזילים (עד ₪83,641 בשנה) לקופת גמל להשקעה.",
        ],
        statute: "ITO §§9(16ב), 17(5א), 39א, 45א, 47",
        sourceUrl:
          "https://www.kolzchut.org.il/he/%D7%A7%D7%A8%D7%9F_%D7%94%D7%A9%D7%AA%D7%9C%D7%9E%D7%95%D7%AA_%D7%9C%D7%A2%D7%95%D7%91%D7%93_%D7%A2%D7%A6%D7%9E%D7%90%D7%99",
        sourceUrls: [
          "https://www.kolzchut.org.il/he/%D7%A7%D7%A8%D7%9F_%D7%94%D7%A9%D7%AA%D7%9C%D7%9E%D7%95%D7%AA_%D7%9C%D7%A2%D7%95%D7%91%D7%93_%D7%A2%D7%A6%D7%9E%D7%90%D7%99",
          "https://www.kolzchut.org.il/he/%D7%A7%D7%95%D7%A4%D7%AA_%D7%92%D7%9E%D7%9C_%D7%9C%D7%94%D7%A9%D7%A7%D7%A2%D7%94",
        ],
        annualSavingIls: yr1TaxFreeAlpha,
        annualGainIls: yr1TaxFreeAlpha,
        longTermCompoundedGainIls: twentyYr0CgtShield,
        risk: "none",
        actionHref: "/tax/il",
      });
    }
  }

  // 3. Self-employed Pension §47 + §45A maximization (ONLY urge voluntary 16.5% top-up when outside the 0%-tax Soldier Shield, or up to mandatory floor!)
  if (profit > 0 && hasIlOsek) {
    const capBase = Math.min(profit, T.mezakaMonthly * 24);
    const targetPension = insideZeroTaxShield ? mandatoryPenFloor : Math.round((T.depositPct + T.creditPct) * capBase);
    const currentPension = inp.pensionDeposited ?? 0;
    if (targetPension > currentPension + 100) {
      const withPension = ilPlan({ ...basePlanInput, pension: targetPension }, T);
      const saving = Math.round(baseline.total - withPension.total);
      if (saving > 0) {
        plays.push({
          id: "strategy.pension",
          category: "shelter",
          title_en: insideZeroTaxShield
            ? `Fund mandatory self-employed pension floor only (₪${targetPension.toLocaleString("en-US")}) — skip voluntary lockup at 0% tax`
            : "Optimize Pension deposits (§47 deduction + §45A 35% credit + BL reduction)",
          title_he: insideZeroTaxShield
            ? `הפקד לפנסיה את רצפת החובה בלבד (₪${targetPension.toLocaleString("en-US")}) — הימנע מנעילה התנדבותית ב-0% מס`
            : 'אופטימיזציית הפקדות פנסיה (ניכוי סעיף 47 + זיכוי 35% סעיף 45א + הפחתת בט"ל)',
          summary_en: `Increasing pension deposits from ₪${Math.round(currentPension).toLocaleString("en-US")} to ₪${targetPension.toLocaleString("en-US")} lowers income tax and Bituach Leumi dues simultaneously.`,
          summary_he: `הגדלת ההפקדה לפנסיה מ-₪${Math.round(currentPension).toLocaleString("en-US")} ל-₪${targetPension.toLocaleString("en-US")} מפחיתה במקביל מס הכנסה ודמי ביטוח לאומי.`,
          appliesBecause_en: `Qualifying business profit ₪${Math.round(profit).toLocaleString("en-US")}; headroom remaining.`,
          appliesBecause_he: `הכנסה מזכה של ₪${Math.round(profit).toLocaleString("en-US")}; קיימת תקרת הפקדה פנויה להטבת מס.`,
          guardrail_en: "Funds are locked until retirement (35% early-withdrawal penalty); deposit must settle before Dec 31.",
          guardrail_he: "כספי הפנסיה סגורים לגיל פרישה; יש להפקיד עד 31.12 ולשמור אישור שנתי למס הכנסה.",
          statute: "ITO §47, §45א(ו)",
          sourceUrl: "https://he.wikisource.org/wiki/פקודת_מס_הכנסה#סעיף_47",
          annualSavingIls: saving,
          annualGainIls: saving,
          longTermCompoundedGainIls: annuity5Yr(saving),
          risk: "none",
          actionHref: "/tax/il",
        });
      }
    }
  }

  // 4. Cross-border US LLC classification, Treasury, Gateways & Royalty Source Split
  if (hasUsLlc) {
    if (unresolved.length > 0) {
      plays.push({
        id: "strategy.crossborder-resolve",
        category: "crossborder",
        title_en: `Resolve Israeli tax classification for ${unresolved.map((u) => u.name || u.entity).join(", ")} (Circular 5/2004)`,
        title_he: `הכרעה בסיווג המס הישראלי של ${unresolved.map((u) => u.name || u.entity).join(", ")} (חוזר 5/2004)`,
        summary_en: `Decide year-by-year whether your US LLC is treated as transparent (Circular 5/2004 — avoids double-tax on US profits via §204 FTC) or as an opaque foreign company (Form 150 + management-and-control / CFC review). Note: holding ≥10% in any domestic or foreign entity already disqualifies Osek Zair under ITO §87D(a)(2).`,
        summary_he: `יש לקבוע לכל שנת מס האם ה-LLC מסווגת בישראל כשקופה (חוזר 5/2004 — מאפשרת זיכוי מס זר לפי סעיף 204) או כחברה זרה (טופס 150 + בחינת שליטה וניהול / חנ"ז). הערה: החזקת שליטה (≥10%) בחבר בני אדם שוללת מסלול עוסק זעיר לפי סעיף 87ד(א)(2).`,
        appliesBecause_en: `You hold ${unresolved.length} US entity with unresolved Israeli tax treatment for ${inp.year}.`,
        appliesBecause_he: `קיימת ${unresolved.length} ישות זרה שסיווג המס הישראלי שלה לשנת ${inp.year} טרם הוכרע.`,
        guardrail_en:
          "A US disregarded LLC managed solely from Israel carries Israeli management-and-control ('שליטה וניהול') risk if treated as an opaque company; document the position with a cross-border CPA and file Form 150 + IRS Form 5472.",
        guardrail_he:
          "LLC המנוהלת מישראל בלבד חשופה לטענת 'שליטה וניהול' אם תטופל כחברה אטומה; יש לתעד עמדה עם רו\"ח מיסוי בינלאומי ולהגיש טופס 150 ו-Form 5472.",
        statute: "ITA Circular 5/2004, Circular 04/2026 (Form 150), ITO §75ב, §87ד, §204; IRC §6038A (Form 5472)",
        sourceUrl: "https://www.irs.gov/instructions/i5472",
        annualSavingIls: 0,
        annualGainIls: 0,
        risk: "high",
        actionHref: "/you#cross-border",
      });
    }

    // 5. US–IL Treaty Art. 14(2)(a) W-8BEN + IRC §862(a)(4) Foreign-Stream Split (~4.0% global WHT vs 24%–30%)
    if (inp.fx && (inp.usRoyaltiesUsd ?? 0) > 0) {
      const withheldRate = (inp.usWithheldPct ?? 30) / 100;
      const usShare = inp.usRoyaltyListenerShare ?? 1; // 1.0 when caller passed pure US royalties; ~0.40 when global royalties passed
      const targetRate = 0.1 * Math.min(1, Math.max(0, usShare));
      const spread = Math.max(0, withheldRate - targetRate);
      const priorRefundIls = Math.round(Math.max(0, inp.recoverablePriorUsWithholdingUsd ?? 0) * inp.fx);
      const treatySaving = Math.round((inp.usRoyaltiesUsd ?? 0) * spread * inp.fx) + priorRefundIls;
      if (treatySaving > 0) {
        plays.push({
          id: "strategy.treaty-w8ben",
          category: "crossborder",
          title_en:
            usShare < 1
              ? "Music Royalty Foreign-Stream Split (IRC §862(a)(4)) + W-8BEN Art. 14(2)(a) 10% Cap & 1040-NR Refund"
              : "Claim US–Israel Treaty Art. 14 (10% vs 30% withholding via W-8BEN)",
          title_he:
            usShare < 1
              ? "פיצול תמלוגים מחוץ לארה״ב (IRC §862(a)(4)) + אמנת מס סעיף 14(2)(א) (10%) והחזר 1040-NR"
              : 'הפעלת אמנת המס ארה"ב–ישראל סעיף 14 (10% במקום 30% באמצעות W-8BEN)',
          summary_en: `Non-US streams are 0% US-taxable under IRC §862(a)(4), and US streams cap at 10% under Treaty Art. 14(2)(a) (${(targetRate * 100).toFixed(1)}% effective rate vs ${Math.round(withheldRate * 100)}% withheld). Recover past over-withholding via 26 CFR §1.1461-2 distributor set-off before Mar 15 or Form 1040-NR.`,
          summary_he: `האזנות מחוץ לארה״ב פטורות ממס אמריקאי (0% לפי IRC §862(a)(4)) והאזנות מארה״ב מוגבלות ל-10% לפי סעיף 14(2)(א) לאמנה (${(targetRate * 100).toFixed(1)}% אפקטיבי במקום ${Math.round(withheldRate * 100)}%). ניתן להשיב ניכויי עבר מול המפיץ לפני 15.3 או ב-Form 1040-NR.`,
          appliesBecause_en: `Royalties of $${Math.round(inp.usRoyaltiesUsd ?? 0).toLocaleString("en-US")} at ₪${inp.fx.toFixed(2)}/USD.`,
          appliesBecause_he: `תמלוגים בסך $${Math.round(inp.usRoyaltiesUsd ?? 0).toLocaleString("en-US")} בשער ₪${inp.fx.toFixed(2)}/USD.`,
          guardrail_en:
            "Never submit W-9 for a foreign-owned SMLLC; keep W-8BEN Line 5 BLANK and place your 9-digit Israeli ID on Line 6a. Log valid 10% US WHT on Form 1324 for the 5-year CPI-linked carryforward (ITO §205A).",
          guardrail_he:
            "אין להגיש W-9 עבור LLC שקופה בבעלות זרה; השאר את שורה 5 ב-W-8BEN ריקה והזן ת.ז. בשורה 6a. דווח על ה-10% החוקי בטופס 1324 לשמירת זיכוי צמוד מדד ל-5 שנים (סעיף 205א).",
          howToExecute_en: [
            "Submit corrected personal W-8BEN (Line 5 blank, Line 6a Israeli ID, Art. 14(2)(a) 10%) to Too Lost, Symphonic, LabelGrid, ASCAP & YouTube.",
            "Confirm IRC §862(a)(4) non-US listener split (0% WHT on non-US streams) and request 26 CFR §1.1461-2 set-off before Mar 15 or file Form 1040-NR.",
          ],
          howToExecute_he: [
            "הגש W-8BEN אישי מתוקן (שורה 5 ריקה, ת.ז. בשורה 6a, סעיף 14(2)(א) 10%) לכל המפיצים.",
            "ודא פיצול IRC §862(a)(4) לזרמים מחוץ לארה״ב ודרוש קיזוז ניכוי יתר לפני 15 במרץ או הגש Form 1040-NR.",
          ],
          statute: "US–Israel Tax Treaty Art. 14(2)(a); IRC §862(a)(4); 26 CFR §1.1461-2; ITO §205A",
          sourceUrl: "https://www.irs.gov/pub/irs-trty/israel.pdf",
          sourceUrls: [
            "https://www.irs.gov/pub/irs-trty/israel.pdf",
            "https://www.law.cornell.edu/uscode/text/26/862",
            "https://www.law.cornell.edu/cfr/text/26/1.1461-2",
            "https://www.irs.gov/forms-pubs/about-form-1040-nr",
          ],
          annualSavingIls: treatySaving,
          annualGainIls: treatySaving,
          longTermCompoundedGainIls: annuity5Yr(treatySaving),
          risk: "none",
          actionHref: "/tax/us",
        });
      }
    }

    // Play 1 in strategyPlays: Idle Mercury USD -> Direct US T-Bills via IBKR (IRC §871(h) + ITO §125C)
    if (inp.fx && (inp.mercuryIdleUsd ?? 0) >= 1_000) {
      const idle = inp.mercuryIdleUsd!;
      const netGainIls = Math.round(idle * 0.0425 * 0.75 * inp.fx);
      const comp5YrIls = Math.round(idle * ((1 + 0.0425 * 0.75) ** 5 - 1) * inp.fx);
      plays.push({
        id: "strategy.us-tbills-ibkr",
        category: "crossborder",
        title_en: "Sweep Idle Mercury USD → Direct US T-Bills via IBKR (IRC §871(h) 0% US Tax + USD-Index Shield)",
        title_he: "ניתוב דולרים פנויים מ-Mercury ל-US T-Bills ישירים ב-IBKR (0% מס בארה״ב + הגנת מדד מט״ח)",
        summary_en: `Mercury Treasury excludes Single-Member LLCs, requires $250k, and charges ~0.60%. Sweeping $${Math.round(idle).toLocaleString("en-US")} via $0 ACH to IBKR 4–13 week US T-Bills yields ~4.25% APY with 0% US withholding (IRC §871(h)) and 0% Israeli tax on USD→ILS principal appreciation (ITO §§91/125C).`,
        summary_he: `Mercury Treasury חסום ל-Single-Member LLC ודורש $250k. העברת $${Math.round(idle).toLocaleString("en-US")} ב-ACH חינם ל-T-Bills ישירים ב-IBKR מניבה ~4.25% ב-0% מס בארה״ב (IRC §871(h)) ופטור של 100% מעליית שער הדולר על הקרן בישראל (מדד מט״ח).`,
        appliesBecause_en: `Detected $${Math.round(idle).toLocaleString("en-US")} idle Mercury USD above operating buffer.`,
        appliesBecause_he: `זוהתה יתרת דולרים פנויה של $${Math.round(idle).toLocaleString("en-US")} ב-Mercury.`,
        guardrail_en: "Buy direct zero-coupon US T-Bills (not US ETFs >$60k exposed to IRC §2101 US estate tax) with personal Form W-8BEN on file.",
        guardrail_he: "רכוש T-Bills ממשלתיים ישירים (ולא תעודות סל אמריקאיות מעל $60k החשופות למס עיזבון אמריקאי) עם W-8BEN אישי.",
        statute: "IRC §871(h) & §2105(b)(3); ITO §§91(b)(1) & 125C",
        sourceUrl: "https://www.law.cornell.edu/uscode/text/26/871",
        annualSavingIls: netGainIls,
        annualGainIls: netGainIls,
        longTermCompoundedGainIls: comp5YrIls,
        risk: "none",
        actionHref: "/taxximizer",
      });
    }

    // Play 2 in strategyPlays: Decouple Israeli ILS B2C Checkouts off US Stripe
    if (inp.fx && (inp.stripeIlsB2CGrossIls ?? 0) > 1_000) {
      const vol = inp.stripeIlsB2CGrossIls!;
      const ticket = Math.max(1, inp.stripeIlsAvgTicket ?? 49);
      const txns = vol / ticket;
      const stripeCost = vol * 0.061 + txns * (0.3 * inp.fx) + vol * 0.92 * 0.006;
      const domCost = vol * 0.0075 + 59 * 12;
      const savedIls = Math.round(Math.max(0, stripeCost - domCost));
      if (savedIls > 200) {
        plays.push({
          id: "strategy.stripe-ils-decouple",
          category: "crossborder",
          title_en: "Decouple Israeli ILS B2C Checkouts off US Stripe (~8.1%+ Bleed → ~1.0% Domestic Grow/SUMIT)",
          title_he: "ניתוק סליקת B2C שקלית מ-Stripe ארה״ב (~8.1%+ עמלה ← ~1.0% ב-Grow / SUMIT)",
          summary_en: `Charging ₪${ticket} recurring Israeli B2C subscriptions on US Stripe bleeds 6.1% + $0.30 + Wise FX spread AND triggers Israeli VAT Law §60 risk. Routing domestic B2C to Grow (0.75% + ₪59/mo) or SUMIT (~1.1% + Bit/Apple Pay) under your Israeli Osek saves ₪${savedIls.toLocaleString("en-US")}/yr.`,
          summary_he: `סליקת מנויים שקליים (₪${ticket}) ב-Stripe אמריקאי גובה 6.1% + $0.30 + מרווח המרה וחושפת את ה-LLC לסעיף 60 לחוק מע״מ. מעבר ל-Grow או SUMIT בעוסק הישראלי חוסך ₪${savedIls.toLocaleString("en-US")} בשנה.`,
          appliesBecause_en: `Israeli ILS B2C checkout volume of ₪${Math.round(vol).toLocaleString("en-US")}/yr routed via US Stripe.`,
          appliesBecause_he: `מחזור B2C שקלי של ₪${Math.round(vol).toLocaleString("en-US")} הנסלק דרך Stripe ארה״ב.`,
          guardrail_en:
            "Services consumed in Israel by Israeli B2C customers do not qualify for 0% export VAT (§30(a)(5)); Osek Patur legally charges 0% VAT up to ₪122,833.",
          guardrail_he: "שירות הנצרך בישראל ע״י לקוחות פרטיים אינו ייצוא במע״מ 0%; חיוב מעוסק פטור ישראלי פטור ממע״מ עד ₪122,833.",
          statute: "Israeli VAT Law §§1, 30(a)(5), 60",
          sourceUrl: "https://stripe.com/pricing",
          annualSavingIls: savedIls,
          annualGainIls: savedIls,
          longTermCompoundedGainIls: annuity5Yr(savedIls),
          risk: "none",
          actionHref: "/settings",
        });
      }
    }

    // Play 3 in strategyPlays: Polar Early Member Grandfathering Guardrail
    if (inp.fx && inp.polarEarlyMember && (inp.polarMonthlyVolumeUsd ?? 0) > 0) {
      const volMo = inp.polarMonthlyVolumeUsd!;
      const batchSavedUsd = Math.max(0, (inp.polarPayoutsPerMonth ?? 1) - 1) * 12 * 0.25;
      const starterGapUsd = 12 * (volMo * 0.01 + Math.max(1, Math.round(volMo / 75)) * 0.1);
      const gainIls = Math.round((batchSavedUsd + (volMo < 10_000 ? starterGapUsd : 0)) * inp.fx);
      if (gainIls > 0) {
        plays.push({
          id: "strategy.polar-early-member",
          category: "crossborder",
          title_en: "Polar Early-Member Guardrail: Never Upgrade Below $2,857/mo (Subs) / $10,000/mo (One-Off) & Batch Payouts 1x/Mo",
          title_he: "שמירת דירוג Early Member ב-Polar (לא לשדרג מתחת ל-$2,857 במנויים / $10,000 בחד-פעמי) ואיחוד משיכות",
          summary_en: `Pre–May 27, 2026 Polar Early Member (4.0% + $0.40) is lost forever if you touch Pro ($20/mo), and downgrading lands on Starter (5.0% + $0.50). Stay on Early Member and batch manual payouts 1x/month.`,
          summary_he: `דירוג Early Member (4.0% + $0.40) אובד לצמיתות בשדרוג ל-Pro, ושינמוך מעביר ל-Starter (5.0% + $0.50). הישאר במסלול ורכז משיכות לפעם בחודש.`,
          appliesBecause_en: `Grandfathered Polar org at $${Math.round(volMo).toLocaleString("en-US")}/mo volume.`,
          appliesBecause_he: `ארגון Polar ותיק במחזור של $${Math.round(volMo).toLocaleString("en-US")} לחודש.`,
          guardrail_en: "Never click upgrade to Polar Pro even for one test month unless volume permanently exceeds the $2,857 / $10,000 crossover.",
          guardrail_he: "אל תשדרג ל-Polar Pro אפילו לחודש ניסיון אחד מתחת לרף הכדאיות הקבוע.",
          statute: "Polar Pre–May 27, 2026 Early Member Schedule; VAT Law §30(a)(5)",
          sourceUrl: "https://polar.sh/resources/pricing",
          annualSavingIls: gainIls,
          annualGainIls: gainIls,
          longTermCompoundedGainIls: annuity5Yr(gainIls),
          risk: "none",
          actionHref: "/settings",
        });
      }
    }

    // Play 4 in strategyPlays: USD->ILS IBKR 0.002% Corridor + Mercury IO 1.5% Cashback
    if (inp.fx && ((inp.repatriationFeesUsd ?? 0) > 25 || (inp.usdSpendWithoutIoCashbackUsd ?? 0) > 500 || (inp.nonUsdMercurySwipesUsd ?? 0) > 100)) {
      const repat = Math.max(0, inp.annualRepatriatedUsd ?? 0);
      const ibkrFee = repat > 0 ? 12 * Math.max(2, (repat / 12) * 0.00002) : 0;
      const fxSavedUsd = Math.max(0, (inp.repatriationFeesUsd ?? 0) - ibkrFee);
      const ioSavedUsd = Math.max(0, inp.usdSpendWithoutIoCashbackUsd ?? 0) * 0.015;
      const swipeSavedUsd = Math.max(0, inp.nonUsdMercurySwipesUsd ?? 0) * 0.03;
      const gainIls = Math.round((fxSavedUsd + ioSavedUsd + swipeSavedUsd) * inp.fx);
      if (gainIls > 100) {
        plays.push({
          id: "strategy.ibkr-fx-mercury-io",
          category: "crossborder",
          title_en: "USD → ILS IBKR 0.002% Spot FX Corridor + Mercury IO 1.5% Cashback (Stop 3% Non-USD Swipes)",
          title_he: "המרת USD←ILS ב-IBKR (0.002% ספוט) + 1.5% קאשבק ב-Mercury IO (ועצירת עמלת 3% בשקלים)",
          summary_en: `Route USD→ILS via Mercury $0 ACH → IBKR Spot FX (0.002%, $2 min) → Free ILS withdrawal (2/mo), put USD business spend on Mercury IO (1.5% cashback), and eliminate non-USD Mercury card swipes (3.0% fee).`,
          summary_he: `העבר כספים דרך Mercury ACH ($0) ← ספוט ב-IBKR (0.002%, מינ׳ $2) ← משיכת שקלים חינם, רכז הוצאות דולריות ב-Mercury IO (1.5% קאשבק) והפסק גיהוצי שקלים בכרטיס אמריקאי (3% עמלה).`,
          appliesBecause_en: `Detected repatriations / card spend yielding ₪${gainIls.toLocaleString("en-US")}/yr in avoidable fees & unclaimed cashback.`,
          appliesBecause_he: `זוהו עמלות המרה וקאשבק לא מנוצל בשווי ₪${gainIls.toLocaleString("en-US")} בשנה.`,
          guardrail_en: "Pair IBKR Spot FX with T-Bill/portfolio holdings (avoid pure pass-through FX conduit usage) and log owner draws for IRS Form 5472.",
          guardrail_he: "שלב המרות מט״ח ב-IBKR עם החזקת T-Bills ותעד משיכות בעלים לטופס 5472.",
          statute: "IRC §6038A (Form 5472); ITO §91",
          sourceUrl: "https://www.interactivebrokers.com/en/pricing/commissions-spot-currencies.php",
          annualSavingIls: gainIls,
          annualGainIls: gainIls,
          longTermCompoundedGainIls: annuity5Yr(gainIls),
          risk: "none",
          actionHref: "/taxximizer",
        });
      }
    }
  }

  // 6. Ledger expense classification & Shadow §17 vs Osek Zair 30% Gatekeeper (Play 6)
  if ((inp.uncategorizedExpenseIls ?? 0) > 50 && !zairNow) {
    const withCategorized = ilPlan({ ...basePlanInput, expenses: inp.expensesIls + (inp.uncategorizedExpenseIls ?? 0) }, T);
    const saving = Math.round(Math.max(0, baseline.total - withCategorized.total));
    if (saving > 0) {
      plays.push({
        id: "strategy.classify-expenses",
        category: "classification",
        title_en: "Classify uncategorized §17 shadow expenses to cut Bituach Leumi & Income Tax",
        title_he: "סיווג הוצאות סעיף 17 לא מסווגות להפחתת ביטוח לאומי ומס הכנסה",
        summary_en: `You have ₪${Math.round(inp.uncategorizedExpenseIls ?? 0).toLocaleString("en-US")} in uncategorized outflows. Every documented §17 business expense cuts Bituach Leumi (7.7%–18%) AND income tax while unlocking the 52% §47A BTL deduction.`,
        summary_he: `קיימות ₪${Math.round(inp.uncategorizedExpenseIls ?? 0).toLocaleString("en-US")} בהוצאות שטרם סווגו. כל הוצאה עסקית מתועדת לפי סעיף 17 מפחיתה ביטוח לאומי (7.7%–18%) ומס הכנסה.`,
        appliesBecause_en: `Live ledger scan detected ₪${Math.round(inp.uncategorizedExpenseIls ?? 0).toLocaleString("en-US")} in 'ask' expenses on actual-expense track.`,
        appliesBecause_he: `סריקה חיה של הספרים זיהתה ₪${Math.round(inp.uncategorizedExpenseIls ?? 0).toLocaleString("en-US")} בהוצאות לא מסווגות במסלול הוצאות בפועל.`,
        guardrail_en:
          "Only classify genuinely business-related outlays supported by tax invoices/receipts; mixed expenses (phone, car, home studio, refreshments) must use statutory deduction tags.",
        guardrail_he: "יש לסווג רק הוצאות עסקיות אמיתיות המגובות בחשבוניות/קבלות; הוצאות מעורבות חייבות תיוג לפי כללי המס.",
        statute: "ITO §17, §31, §47א; Income Tax Regulations (Deduction of Certain Expenses)",
        sourceUrl: "https://he.wikisource.org/wiki/פקודת_מס_הכנסה#סעיף_17",
        annualSavingIls: saving,
        annualGainIls: saving,
        longTermCompoundedGainIls: annuity5Yr(saving),
        risk: "none",
        actionHref: "/transactions?cat=ask",
      });
    }
  }

  // Play 7 in strategyPlays: Home DSP & Recording Studio Safe Proportional Utilities + 80% Refreshments
  if ((inp.homeUtilitiesAnnualIls ?? 0) > 0 && (inp.homeStudioRooms ?? 0) > 0) {
    const share = Math.min(0.5, inp.homeStudioRooms! / Math.max(1, inp.homeTotalRooms ?? 4));
    const refreshDed = 0.8 * Math.max(0, inp.homeStudioRefreshmentsIls ?? 0);
    const ded = inp.homeUtilitiesAnnualIls! * share + refreshDed;
    const saved = actualExpenseSaving(ded);
    if (saved > 50) {
      plays.push({
        id: "strategy.home-studio-safe",
        category: "classification",
        title_en: `Claim ${(share * 100).toFixed(1)}% Home DSP Studio Utilities + 80% Studio Coffee (Blocking §164 Rent & §49B(2) Mas Shevach Traps)`,
        title_he: `ניכוי ${(share * 100).toFixed(1)}% חשבונות אולפן ביתי + 80% כיבוד קל (ללא מלכודות שכ״ד §164 ומס שבח §49ב(2))`,
        summary_en: `Deducting ${(share * 100).toFixed(1)}% of Arnona, Electricity, Water, Vaad Bait, Fiber, Insurance & Cleaning plus 80% in-studio refreshments (₪${Math.round(ded).toLocaleString("en-US")}/yr) saves ₪${saved.toLocaleString("en-US")}/yr safely.`,
        summary_he: `דרישת ${(share * 100).toFixed(1)}% מארנונה, חשמל, מים, ועד בית, סיבים וניקיון + 80% קפה באולפן (₪${Math.round(ded).toLocaleString("en-US")}) חוסכת ₪${saved.toLocaleString("en-US")} בשנה בבטחה.`,
        appliesBecause_en: `Home studio (${inp.homeStudioRooms}/${inp.homeTotalRooms ?? 4} rooms) with ₪${Math.round(inp.homeUtilitiesAnnualIls!).toLocaleString("en-US")} annual utilities.`,
        appliesBecause_he: `סטודיו ביתי (${inp.homeStudioRooms}/${inp.homeTotalRooms ?? 4} חדרים) עם חשבונות שנתיים של ₪${Math.round(inp.homeUtilitiesAnnualIls!).toLocaleString("en-US")}.`,
        guardrail_en:
          "NEVER deduct residential rent (triggers 35% ITO §164 landlord withholding!) and NEVER claim structural building depreciation on an owned home (destroys §49B(2) Mas Shevach exemption!).",
        guardrail_he:
          "לעולם אל תנכה שכר דירה למגורים (35% ניכוי במקור לפי סעיף 164!) ולעולם אל תדרוש פחת מבנה על דירה בבעלותך (שולל פטור מס שבח לפי סעיף 49ב(2)!).",
        statute: "ITO §§17, 164; Reg. 2(1) Refreshments; Land Taxation Law §49B(2)",
        sourceUrl: "https://he.wikisource.org/wiki/תקנות_מס_הכנסה_(ניכוי_הוצאות_מסויימות)",
        annualSavingIls: saved,
        annualGainIls: saved,
        longTermCompoundedGainIls: annuity5Yr(saved),
        risk: "low",
        actionHref: "/taxximizer#deductions",
      });
    }
  }

  // Play 8 in strategyPlays: Osek Patur -> Osek Murshe 18% Export VAT Refund + 33%/15% Hardware Depreciation
  if ((inp.domesticVatHardwareGrossIls ?? 0) > 1_000 && isOsekPatur && inp.clients === "foreign") {
    const vatRate = T.vatRate ?? 0.18;
    const grossHw = inp.domesticVatHardwareGrossIls!;
    const vatRefund = Math.round((grossHw * vatRate) / (1 + vatRate));
    const deprSaving = actualExpenseSaving((grossHw / (1 + vatRate)) * 0.33);
    const totalGain = vatRefund + deprSaving;
    if (totalGain > 300) {
      plays.push({
        id: "strategy.export-vat-hardware",
        category: "structure",
        title_en: "Unlock 18% Cash VAT Refund on Hardware/Studio Rig via Osek Murshe (0%-VAT Exports §30(a)(5)) + 33% Depreciation",
        title_he: "החזר מע״מ 18% במזומן על ציוד ומחשוב במעבר לעוסק מורשה (ייצוא 0% מע״מ סעיף 30(א)(5)) + 33% פחת",
        summary_en: `As Osek Patur selling 0%-VAT exports, you swallow ₪${vatRefund.toLocaleString("en-US")} of 18% VAT on domestic hardware. Switching to Osek Murshe refunds 18% input VAT in cash while charging foreign buyers 0% VAT!`,
        summary_he: `כעוסק פטור המייצא לחו״ל במע״מ 0%, אתה סופג ₪${vatRefund.toLocaleString("en-US")} מע״מ על רכישת ציוד. מעבר לעוסק מורשה מזכה בהחזר מע״מ כספי מלא בלי לייקר ללקוחות חו״ל!`,
        appliesBecause_en: `Osek Patur with foreign exports and ₪${Math.round(grossHw).toLocaleString("en-US")} in VAT-bearing hardware/equipment.`,
        appliesBecause_he: `עוסק פטור עם הכנסות ייצוא ורכישות ציוד חייבות במע״מ בסך ₪${Math.round(grossHw).toLocaleString("en-US")}.`,
        guardrail_en:
          "Verify a 9-digit Israel Invoice Allocation Number (`מספר הקצאה`) on every invoice > ₪5,000 pre-VAT (from June 1, 2026) under VAT Law §38(a1).",
        guardrail_he: "חובה לוודא מספר הקצאה בן 9 ספרות בכל חשבונית מס מעל ₪5,000 לפני מע״מ (מיוני 2026) לפי סעיף 38(א1).",
        statute: "Israeli VAT Law §§30(a)(5), 38(a1), 41; ITO §21 (33% Computers)",
        sourceUrl: "https://he.wikisource.org/wiki/חוק_מס_ערך_מוסף",
        annualSavingIls: totalGain,
        annualGainIls: totalGain,
        longTermCompoundedGainIls: vatRefund + annuity5Yr(deprSaving, 0.07),
        risk: "low",
        actionHref: "/tax/il",
      });
    }
  }

  // Play 9 in strategyPlays: Mobile Phone >₪230/mo 100% Marginal Deductibility (Reg. 2B(c)(1))
  if ((inp.mobileAnnualSpendIls ?? 0) > 0) {
    const e = inp.mobileAnnualSpendIls!;
    const ded = Math.max(0.5 * e, e - 1_380);
    const vatBack = isMurshe ? Math.round(((e * (T.vatRate ?? 0.18)) / (1 + (T.vatRate ?? 0.18))) * (2 / 3)) : 0;
    const saved = actualExpenseSaving(ded) + vatBack;
    if (saved > 50) {
      plays.push({
        id: "strategy.mobile-230-saturation",
        category: "classification",
        title_en: "Mobile Phone >₪230/mo (₪2,760/yr) 100% Marginal Deductibility (Reg. 2B(c)(1) + 66.7% VAT)",
        title_he: "טלפון נייד מעל ₪230/חודש — 100% הכרה שולית (תקנה 2ב(ג)(1) + 66.7% מע״מ)",
        summary_en: `Pooling cellular + travel eSIM + 33% smartphone depreciation (₪${Math.round(e).toLocaleString("en-US")}/yr) yields ₪${Math.round(ded).toLocaleString("en-US")} deduction via max(50%, E − 1,380) — 100% of every shekel above ₪2,760/yr is deductible!`,
        summary_he: `איחוד סלולר + eSIM + 33% פחת מכשיר (₪${Math.round(e).toLocaleString("en-US")}) מזכה בניכוי של ₪${Math.round(ded).toLocaleString("en-US")} לפי max(50%, E − 1,380) — מעל ₪2,760 בשנה כל שקל נוסף מוכר ב-100%!`,
        appliesBecause_en: `Consolidated annual mobile & device spend of ₪${Math.round(e).toLocaleString("en-US")}.`,
        appliesBecause_he: `סך הוצאות סלולר ופחת מכשיר של ₪${Math.round(e).toLocaleString("en-US")} בשנה.`,
        guardrail_en: "Applies to one mobile line per working individual (Reg. 2B(c)(2)); tax invoice must be in your name.",
        guardrail_he: "מוכר לקו נייד אחד של העצמאי בלבד (תקנה 2ב(ג)(2)); חשבונית על שמך.",
        statute: "Income Tax Regulations (Deduction of Certain Expenses) Reg. 2B(c)(1); VAT Reg. 18(b)(2)",
        sourceUrl: "https://he.wikisource.org/wiki/תקנות_מס_הכנסה_(ניכוי_הוצאות_מסויימות)",
        annualSavingIls: saved,
        annualGainIls: saved,
        longTermCompoundedGainIls: annuity5Yr(saved),
        risk: "none",
        actionHref: "/taxximizer#deductions",
      });
    }
  }

  // Play 10 in strategyPlays: Overseas Conference Per-Diem Hotel-Waiver Arbitrage (Reg. 2(2))
  if (inp.fx && (inp.overseasConferenceDays ?? 0) > 0) {
    const hi = inp.overseasConferenceBoostedCountry ?? true;
    const days = inp.overseasConferenceDays!;
    const nights = Math.max(0, inp.overseasConferenceNights ?? days - 1);
    const hotelUsd = Math.max(0, inp.overseasConferenceHotelNightUsd ?? 60);
    const withPd = hi ? 128 : 102;
    const noPd = hi ? 214 : 171;
    const cap = hi ? 456 : 365;
    const lodged = Math.min(days, nights);
    const withHotelTotalUsd = nights * Math.min(hotelUsd, cap) + lodged * withPd + Math.max(0, days - lodged) * noPd;
    const waiveHotelTotalUsd = days * noPd;
    const waiveWins = waiveHotelTotalUsd > withHotelTotalUsd;
    const bestUsd = Math.max(withHotelTotalUsd, waiveHotelTotalUsd);
    const saved = actualExpenseSaving(bestUsd * inp.fx);
    if (saved > 50) {
      plays.push({
        id: "strategy.overseas-perdiem-waiver",
        category: "classification",
        title_en: waiveWins
          ? `Waive $${hotelUsd}/nt Conference Hotel Receipt (< $${noPd - withPd}) to Claim $${noPd}/day Receipt-Free Per-Diem!`
          : `Claim $${Math.round(bestUsd).toLocaleString("en-US")} Overseas Conference Lodging & Reg. 2(2) Per-Diem`,
        title_he: waiveWins
          ? `ותר על קבלת המלון ($${hotelUsd}/לילה < $${noPd - withPd}) ודרוש אש״ל חו״ל ללא קבלות של $${noPd} ליום!`
          : `ניכוי לינה ואש״ל חו״ל בכנס מקצועי לפי תקנה 2(2) ($${Math.round(bestUsd).toLocaleString("en-US")})`,
        summary_en: waiveWins
          ? `Under 2026 Reg. 2(2), waiving a $${hotelUsd}/night hotel receipt unlocks $${noPd}/day receipt-free per-diem instead of $${withPd}/day, adding +$${Math.round(waiveHotelTotalUsd - withHotelTotalUsd)} in pure extra deduction!`
          : `2026 Reg. 2(2) allows up to $${cap}/night hotel plus $${withPd}/day ($${noPd}/day without hotel) receipt-free living allowance on business days abroad.`,
        summary_he: waiveWins
          ? `לפי תקנה 2(2) ל-2026, ויתור על קבלת לינה זולה מ-$${noPd - withPd} מקפיץ את האש״ל היומי הפטור מקבלות מ-$${withPd} ל-$${noPd} ליום (+$${Math.round(waiveHotelTotalUsd - withHotelTotalUsd)} ניכוי נוסף)!`
          : `תקנה 2(2) מתירה עד $${cap} ללילה ו-$${withPd} ליום ($${noPd} ללא לינה) אש״ל חו״ל ללא קבלות בימי עסקים מתועדים.`,
        appliesBecause_en: `${days}-day overseas trade show / business trip (${hi ? "+25% country schedule UK/NL/DE/JP" : "standard US schedule"}).`,
        appliesBecause_he: `נסיעה עסקית לחו״ל בת ${days} ימים (${hi ? "מדינת תוספת 25%+ בריטניה/הולנד/גרמניה" : "תעריף רגיל ארה״ב"}).`,
        guardrail_en: "Retain conference pass, meeting emails, and boarding passes; separate personal days and companion costs.",
        guardrail_he: "שמור תג כנס, תכתובות פגישות וכרטיסי עלייה למטוס; הפרד ימים פרטיים ובני זוג.",
        statute: "Income Tax Regulations (Deduction of Certain Expenses) Reg. 2(2)",
        sourceUrl: "https://hr.technion.ac.il/wp-content/uploads/2026/02/הוצאות-מוכרות-בנסיעה-לחול-2026.pdf",
        annualSavingIls: saved,
        annualGainIls: saved,
        longTermCompoundedGainIls: annuity5Yr(saved),
        risk: "low",
        actionHref: "/trips",
      });
    }
  }

  // Play 13 in strategyPlays: Expiring 0%-Bracket December Cash-Timing Flip & Form 1324 §205A Carryforward
  if ((inp.pullableDecemberPayoutsIls ?? 0) > 0 && insideZeroTaxShield && inp.points > 2.25) {
    const room = Math.max(0, zeroTaxCeiling - baseline.taxable);
    const pull = Math.min(inp.pullableDecemberPayoutsIls!, room);
    const saved = Math.round(pull * 0.14);
    if (saved > 100) {
      plays.push({
        id: "strategy.december-cash-flip-1324",
        category: "credits",
        title_en: "Pull Payouts Into December Before Soldier 0%-Bracket Expires + File Form 1324 (§205A 5-Yr CPI FTC)",
        title_he: "הקדמת משיכות לדצמבר לניצול מדרגת 0% של חייל משוחרר + קיבוע זיכוי מס זר בטופס 1324 (סעיף 205א)",
        summary_en: `Pulling ₪${Math.round(pull).toLocaleString("en-US")} of pending payouts before Dec 31 fills your expiring ₪${zeroTaxCeiling.toLocaleString("en-US")} 0%-tax bracket (before soldier points expire to ₪65,340), and filing Form 1324 banks unabsorbed 10% US WHT for 5 CPI-linked years!`,
        summary_he: `הקדמת תקבולים בסך ₪${Math.round(pull).toLocaleString("en-US")} לפני 31.12 מנצלת פטור 0% מס (לפני צניחת התקרה מ-₪${zeroTaxCeiling.toLocaleString("en-US")} ל-₪65,340), והגשת נספח 1324 שומרת מס אמריקאי 10% צמוד מדד ל-5 שנים!`,
        appliesBecause_en: `₪${Math.round(room).toLocaleString("en-US")} unused 0%-tax headroom with ${inp.points} credit points.`,
        appliesBecause_he: `יתרת תקרת 0% מס פנויה של ₪${Math.round(room).toLocaleString("en-US")} עם ${inp.points} נקודות זיכוי.`,
        guardrail_en: "Funds already settled in Mercury/Stripe count when received there; never backdate invoices.",
        guardrail_he: "מועד ההכרה הוא קבלת הכסף בחשבון העסקי; אין לתארך חשבוניות לאחור.",
        statute: "ITO §§39א, 204, 205א",
        sourceUrl: "https://he.wikisource.org/wiki/פקודת_מס_הכנסה",
        annualSavingIls: saved,
        annualGainIls: saved,
        longTermCompoundedGainIls: saved * 2,
        risk: "none",
        actionHref: "/tax/il",
      });
    }
  }

  // Play 14 in strategyPlays: IIA Tnufa 80% Solo Grant (up to ₪200k) + 12% Preferred Tech Ltd Crossover + Blocking US C-Corp IRC §174 Trap
  if ((inp.tnufaRdBudgetIls ?? 0) > 0 || inp.consideringUsCCorp) {
    const grantIls = Math.round(Math.min(250_000, Math.max(0, inp.tnufaRdBudgetIls ?? 0)) * 0.8);
    const avoided174Ils = inp.consideringUsCCorp && inp.fx ? Math.round(Math.max(0, inp.israeliRdSpendUsd ?? 60_000) * (29 / 30) * 0.21 * inp.fx) : 0;
    const annualGain = avoided174Ils;
    if (grantIls > 0 || avoided174Ils > 0) {
      plays.push({
        id: "strategy.tnufa-preferred-tech-174",
        category: "structure",
        title_en: "IIA Tnufa 80% Solo R&D Grant (Up to ₪200,000) + ~$100.9k 12% Preferred Tech Ltd Crossover (Block US C-Corp IRC §174 Trap!)",
        title_he: "מענק תנופה 80% ליזם יחיד (עד ₪200,000) + מעבר לחברה מועדפת 12% מעל ~$100.9k (וחסימת US C-Corp IRC §174!)",
        summary_en: `Apply solo (no Ltd needed!) for an 80% non-dilutive IIA Tnufa grant up to ₪${grantIls.toLocaleString("en-US")}, stay Disregarded LLC + Osek until profit crosses ~₪363k (~$100.9k) for a 12% Israeli Preferred Tech Ltd, and NEVER elect US C-Corp (avoids 15-year IRC §174 foreign R&D amortization!).`,
        summary_he: `הגש בקשה כיזם יחיד למענק תנופה של 80% (עד ₪${grantIls.toLocaleString("en-US")} ללא דילול), הישאר ב-LLC שקופה עד רווח ~₪363k (~$100.9k) למעבר למפעל טכנולוגי מועדף ב-12%, ואל תבחר ב-US C-Corp (חוסם מלכודת IRC §174 ל-15 שנה על מו״פ מישראל!).`,
        appliesBecause_en: `Deep-tech R&D eligibility${inp.consideringUsCCorp ? " + active US C-Corp IRC §174 foreign R&D warning" : ""}.`,
        appliesBecause_he: `זכאות מו״פ למסלול תנופה${inp.consideringUsCCorp ? " + התראת חסימת מלכודת IRC §174 ב-US C-Corp" : ""}.`,
        guardrail_en:
          "HARD IP GUARDRAIL: Any R&D IP funded by IIA Tnufa MUST remain owned in Israel — NEVER assign IIA-funded IP to your US LLC without prior IIA approval & redemption buyout!",
        guardrail_he: "כלל ברזל לקניין רוחני: ידע ו-IP הממומנים ע״י רשות החדשנות חייבים להישאר בישראל — חל איסור להמחותם ל-LLC האמריקאית ללא אישור ופדיון!",
        statute: "IIA Track 7A (Tnufa); Capital Investments Law §51 (12% Preferred Tech); IRC §174",
        sourceUrl: "https://innovationisrael.org.il/en/programs/ideation-tnufa-incentive-program/",
        sourceUrls: [
          "https://innovationisrael.org.il/en/programs/ideation-tnufa-incentive-program/",
          "https://he.wikisource.org/wiki/%D7%97%D7%95%D7%A7_%D7%9C%D7%A2%D7%99%D7%93%D7%95%D7%93_%D7%94%D7%A9%D7%A7%D7%A2%D7%95%D7%AA_%D7%94%D7%95%D7%9F",
          "https://www.law.cornell.edu/uscode/text/26/174",
        ],
        annualSavingIls: annualGain,
        annualGainIls: annualGain,
        deferralIls: grantIls > 0 ? grantIls : undefined,
        longTermCompoundedGainIls: grantIls + annuity5Yr(annualGain, 0.08),
        risk: inp.consideringUsCCorp ? "high" : "low",
        actionHref: "/taxximizer",
      });
    }
  }

  // 7. Israeli Ltd retained-earnings deferral & Preferred Technological Enterprise (12% vs 23% corporate rate)
  const netPreTax = Math.max(0, inp.revenueIls - inp.expensesIls + foreignNet);
  if (netPreTax >= 250_000) {
    const ltdCost = (inp.costs?.ltd ?? T.costs?.ltd ?? 42_700) as number;
    const targetSalary = Math.min(netPreTax - ltdCost, 180_000);
    if (targetSalary > 60_000) {
      const erBl = employerBL(targetSalary, T);
      const eeBl = employeeBL(targetSalary, T);
      const salaryTax = Math.max(0, bands(targetSalary, T.brackets) - inp.points * T.point);
      const retainedPreCorp = Math.max(0, netPreTax - ltdCost - targetSalary - erBl);
      const corpRateUsed = inp.clients === "foreign" ? 0.12 : T.ltd.corpRate;
      const corpTax = retainedPreCorp * corpRateUsed;
      const totalLtdAnnualTax = salaryTax + eeBl + erBl + corpTax + ltdCost;
      const personalTotal = baseline.total + ((inp.costs?.murshe ?? T.costs?.murshe ?? 6_500) as number);
      const deferralGain = Math.round(personalTotal - totalLtdAnnualTax);
      if (deferralGain > 10_000) {
        plays.push({
          id: "strategy.ltd-deferral",
          category: "structure",
          title_en:
            corpRateUsed === 0.12
              ? "Israeli Preferred Technological Enterprise Ltd (12% corp rate + 20% div vs top personal brackets)"
              : "Israeli Ltd retained-earnings deferral (23% corporate rate vs top personal brackets)",
          title_he:
            corpRateUsed === 0.12
              ? 'חברה בע"מ כמפעל טכנולוגי מועדף (12% מס חברות + 20% דיבידנד לעומת מדרגות שוליות גבוהות)'
              : 'דחיית מס בחברה בע"מ ישראלית (23% מס חברות לעומת מדרגות מס שוליות גבוהות)',
          summary_en: `Retaining ~₪${Math.round(retainedPreCorp).toLocaleString("en-US")}/yr inside an Israeli Ltd (taxed at ${Math.round(corpRateUsed * 100)}%) while drawing an optimal ~₪${Math.round(targetSalary).toLocaleString("en-US")} salary saves/defers ~₪${deferralGain.toLocaleString("en-US")}/yr of tax & BL compared to full personal taxation — freeing capital to reinvest or fund employer 7.5% Keren Hishtalmut.`,
          summary_he: `צבירת ~₪${Math.round(retainedPreCorp).toLocaleString("en-US")}/שנה בתוך חברה בע"מ (${Math.round(corpRateUsed * 100)}% מס חברות) לצד משיכת משכורת אופטימלית של ~₪${Math.round(targetSalary).toLocaleString("en-US")} חוסכת/דוחה כ-₪${deferralGain.toLocaleString("en-US")}/שנה במס וביטוח לאומי ומאפשרת הפקדת מעסיק של 7.5% לקרן השתלמות.`,
          appliesBecause_en: `Combined pre-tax profit of ₪${Math.round(netPreTax).toLocaleString("en-US")} exceeds the 31%–47% personal marginal bracket threshold.`,
          appliesBecause_he: `רווח משולב לפני מס של ₪${Math.round(netPreTax).toLocaleString("en-US")} חוצה את מדרגות המס השוליות הגבוהות (31%–47%).`,
          guardrail_en:
            "Dividend tax (20% Preferred Tech / 30% standard under §125ב) applies on distribution. Check §62א (single-client wallet company) and §81ב (2% undistributed-profits surtax).",
          guardrail_he: "בעת חלוקת דיבידנד חל 20% (מפעל טכנולוגי מועדף) או 30% מס (סעיף 125ב). יש לוודא אי-תחולה של סעיף 62א וסעיף 81ב.",
          statute: "ITO §126, §125ב, §62א, §81ב; Capital Investments Law §51",
          sourceUrl: "https://he.wikisource.org/wiki/פקודת_מס_הכנסה#סעיף_126",
          annualSavingIls: 0,
          annualGainIls: 0,
          deferralIls: deferralGain,
          longTermCompoundedGainIls: annuity5Yr(deferralGain),
          risk: "medium",
          actionHref: "/taxximizer",
        });
      }
    }
  }

  return plays.sort((a, b) => b.annualSavingIls + (b.deferralIls ?? 0) * 0.5 - (a.annualSavingIls + (a.deferralIls ?? 0) * 0.5));
}
