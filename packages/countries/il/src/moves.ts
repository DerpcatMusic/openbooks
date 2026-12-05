// Moves: "if you do X, you keep Y". These are the legal plays wealthy people and sharp cross-border founders use
// (US T-Bills under IRC §871(h), payment-rail arbitrage, foreign-source royalty splits, proportional home DSP studios,
// >₪230/mo mobile saturation, overseas conference hotel-waiver per-diems, Forever-0%-CGT Keren Hishtalmut under the
// 36-month IDF Soldier Shield, IIA Tnufa non-dilutive grants, and entity crossovers), turned into exact calculators.
// Every tax figure re-runs ilPlan with and without the move, so brackets, credit points, BL and caps are counted, not guessed.
import { ilPlan, mandatoryPension, zeroTaxIncomeCeilingIl, type PlanInput } from "./calc.ts";
import type { IlRates } from "./schema.ts";

type L = { en: string; he: string };
export type MoveInputKind = "ils" | "usd" | "pct" | "n";
export interface MoveInput {
  key: string;
  kind: MoveInputKind;
  def: number;
  label: L;
}
export interface MoveCtx {
  /** The year's plan as it stands (books or what-if numbers). */
  base: PlanInput;
  T: IlRates;
  /** ILS per USD; null = the dollar moves are not computed. */
  fx: number | null;
}
/** now: tax/cash kept this year (₪). later: what it grows to or avoids in the future (₪). deferred: the saving is a deferral, not for good. */
export interface MoveResult {
  now: number;
  later?: number;
  deferred?: boolean;
}
export interface MoveEvaluatedResult extends MoveResult {
  readonly annualGainIls: number;
  readonly longTermCompoundedGainIls: number;
}
export interface Move {
  id: string;
  cat: "trip" | "wrapper" | "borrow" | "entity" | "charity" | "family" | "timing" | "cross-border" | "deduction" | "investment";
  title: L;
  /** Step-by-step "How to execute" instructions (`en` + `he`). */
  how: L;
  /** Statutory & practical legal guardrails (`en` + `he`). */
  risk: L;
  statute?: string;
  confidence: "high" | "medium" | "low";
  src: string[];
  inputs: MoveInput[];
  calc: (v: Record<string, number>, c: MoveCtx) => MoveResult | null;
}

const total = (c: MoveCtx, p: Partial<PlanInput> = {}) => ilPlan({ ...c.base, ...p }, c.T).total;
/** Tax saved by adding a deductible expense (0 on the zair track, where the flat 30% replaces expenses). */
const expenseSaving = (c: MoveCtx, amount: number) => (c.base.zair ? 0 : total(c) - total(c, { expenses: c.base.expenses + amount }));
/** Tax saved on the actual-expense track regardless of whether zair is currently toggled (for Zair-vs-Actual comparisons). */
const actualExpenseSaving = (c: MoveCtx, amount: number) => total(c, { zair: false }) - total(c, { zair: false, expenses: c.base.expenses + amount });
const grow = (amount: number, r: number, y: number) => amount * ((1 + r) ** y - 1);
const annuity = (yearly: number, r: number, y: number) => (r > 0 ? yearly * (((1 + r) ** y - 1) / r) : yearly * y);
const r0 = (n: number) => Math.max(0, Math.round(n));
const i = (key: string, kind: MoveInputKind, def: number, en: string, he: string): MoveInput => ({ key, kind, def, label: { en, he } });

// US estate tax on a non-resident's US-situs assets (IRC 2001(c) table; unified credit $13,000 = the $60,000 exemption)
const ESTATE = [
  [0, 0.18],
  [10_000, 0.2],
  [20_000, 0.22],
  [40_000, 0.24],
  [60_000, 0.26],
  [80_000, 0.28],
  [100_000, 0.3],
  [150_000, 0.32],
  [250_000, 0.34],
  [500_000, 0.37],
  [750_000, 0.39],
  [1_000_000, 0.4],
] as const;
export function usEstateTaxNra(usd: number): number {
  let tax = 0;
  ESTATE.forEach(([from, rate], k) => {
    const to = ESTATE[k + 1]?.[0] ?? Infinity;
    tax += Math.max(0, Math.min(usd, to) - from) * rate;
  });
  return Math.max(0, tax - 13_000);
}

export const MOVES: readonly Move[] = [
  // ---------- CORE EXISTING MOVES (PRESERVED 100% COMPATIBLE) ----------
  {
    id: "trip",
    cat: "trip",
    title: { en: "Turn a trip into a business trip", he: "להפוך נסיעה לנסיעת עסקים" },
    how: {
      en: "Book a gig, session, label/client meeting or trade fair (NAMM, ADE, MIDEM) and build the trip around it. The flight, and lodging plus a daily allowance for the business days, become expenses. Keep the agenda, emails and boarding passes; personal days and family members stay yours.",
      he: "לקבוע הופעה, סשן, פגישה עם לייבל/לקוח או תערוכה (NAMM, ADE) ולבנות את הנסיעה סביבם. הטיסה, הלינה ודמי שהייה לימי העסקים הופכים להוצאה. לשמור תוכנית, מיילים וכרטיסי עלייה; ימים פרטיים ובני משפחה לא נכללים.",
    },
    risk: {
      en: "A trip that is mostly a holiday doesn't qualify. Not on the zair track (the flat 30% replaces expenses).",
      he: "נסיעה שהיא בעיקר חופשה לא מוכרת. לא במסלול עסק זעיר (30% קבועים במקום הוצאות).",
    },
    statute: "ITO §17; Income Tax Regulations (Deduction of Certain Expenses) Reg. 2(2)",
    confidence: "medium",
    src: [
      "https://he.wikisource.org/wiki/תקנות_מס_הכנסה_(ניכוי_הוצאות_מסויימות)",
      "https://hr.technion.ac.il/wp-content/uploads/2026/02/הוצאות-מוכרות-בנסיעה-לחול-2026.pdf",
    ],
    inputs: [
      i("flight", "ils", 3500, "Flight", "טיסה"),
      i("days", "n", 4, "Business days", "ימי עסקים"),
      i("nights", "n", 4, "Nights", "לילות"),
      i("lodging", "usd", 180, "Lodging per night", "לינה ללילה"),
    ],
    calc: (v, c) => {
      if (!c.fx) return null;
      // 2026: $102/day with lodging, $171 without; lodging up to $365 a night for the first 7 nights, 75% of that after
      const nights = Math.max(0, v.nights!),
        cap = (n: number) => Math.min(v.lodging!, 365) * Math.min(n, 7) + Math.min(v.lodging!, 365 * 0.75) * Math.max(0, n - 7);
      const usd = v.days! * (v.lodging! > 0 ? 102 : 171) + cap(nights);
      return { now: r0(expenseSaving(c, v.flight! + usd * c.fx)) };
    },
  },
  {
    id: "borrow",
    cat: "borrow",
    title: { en: "Borrow against your investments instead of selling", he: "הלוואה כנגד ההשקעות במקום מימוש" },
    how: {
      en: "Need cash? Take a loan against the portfolio, keren hishtalmut or gemel instead of selling. A loan isn't income, so the 25% capital-gains tax isn't paid and that money keeps compounding. In Israel the heirs keep your cost basis, so this postpones the tax; it doesn't erase it.",
      he: "צריך מזומן? לקחת הלוואה כנגד תיק ההשקעות, קרן ההשתלמות או קופת הגמל במקום למכור. הלוואה אינה הכנסה, ולכן מס רווחי הון של 25% לא משולם והכסף ממשיך לצבור. בישראל היורשים ממשיכים את עלות הרכישה, כך שזו דחייה ולא ביטול.",
    },
    risk: {
      en: "Interest on a personal loan isn't deductible; a margin call can force a sale at the worst time.",
      he: "ריבית על הלוואה פרטית אינה מוכרת; קריאת מרווח עלולה לכפות מכירה ברגע הגרוע.",
    },
    statute: "ITO §88 & §91 (Realization Event Requirement)",
    confidence: "medium",
    src: ["https://he.wikisource.org/wiki/פקודת_מס_הכנסה"],
    inputs: [
      i("amount", "ils", 100_000, "Cash you need", "כמה מזומן צריך"),
      i("gain", "pct", 40, "Share of it that is gain", "איזה חלק ממנו רווח"),
      i("rate", "pct", 6, "Loan interest", "ריבית ההלוואה"),
      i("ret", "pct", 7, "Yearly return", "תשואה שנתית"),
      i("years", "n", 3, "Years until you repay", "שנים עד ההחזר"),
    ],
    calc: (v) => {
      const tax = v.amount! * (v.gain! / 100) * 0.25;
      return { now: r0(tax), later: Math.round(grow(tax, v.ret! / 100, v.years!) - v.amount! * (v.rate! / 100) * v.years!), deferred: true };
    },
  },
  {
    id: "pension",
    cat: "wrapper",
    title: { en: "Deposit to a self-employed pension by Dec 31", he: "הפקדה לפנסיה כעצמאי עד 31.12" },
    how: {
      en: "Up to 16.5% of qualifying income: 11% comes off your income (and BL), 5.5% earns a 35% credit. The money grows untaxed until retirement.",
      he: "עד 16.5% מההכנסה המזכה: 11% מנוכים מההכנסה (ומביטוח לאומי), ו-5.5% מקבלים זיכוי של 35%. הכסף צובר בלי מס עד הפרישה.",
    },
    risk: {
      en: "Locked until retirement (35% early-withdrawal penalty under §87); if your taxable income is inside the ₪112,191 Soldier Shield (0% tax), do NOT deposit above the mandatory floor (max ₪14,044)!",
      he: "נעול עד הפרישה (35% קנס משיכה מוקדמת); אם ההכנסה החייבת מתחת לתקרת מגן החייל המשוחרר (₪112,191 ב-0% מס), אין להפקיד מעבר לפנסיה חובה (מקסימום ₪14,044)!",
    },
    statute: "ITO §§47 & 45A(f)",
    confidence: "high",
    src: ["https://he.wikisource.org/wiki/פקודת_מס_הכנסה#סעיף_47"],
    inputs: [i("deposit", "ils", 20_000, "Deposit", "הפקדה")],
    calc: (v, c) => ({ now: r0(total(c) - total(c, { pension: c.base.pension + v.deposit! })) }),
  },
  {
    id: "kh",
    cat: "wrapper",
    title: { en: "Keren hishtalmut: deduct it now, take it out tax-free", he: "קרן השתלמות: ניכוי עכשיו, משיכה פטורה" },
    how: {
      en: "4.5% of net business income is deductible (including on the 70% taxable base of Osek Zair under §17(5A) / §87D), and gains on up to ₪20,566 a year of deposits are 0%-CGT forever after 6 years (§9(16B)). Deposit before Dec 31 to backdate seniority to Jan 31!",
      he: "4.5% מההכנסה החייבת מוכרים בניכוי (כולל במסלול עוסק זעיר על 70% מהמחזור לפי סעיף 17(5א)), והרווחים על הפקדות של עד ₪20,566 בשנה פטורים ממס רווחי הון לנצח אחרי 6 שנים (סעיף 9(16ב)). הפקדה לפני 31.12 מקבעת ותק רטרואקטיבי מ-31 בינואר!",
    },
    risk: {
      en: "Must settle in the fund by Dec 31. Withdrawing before 6 years (3 years for approved training) is taxed.",
      he: "חייב להיקלט בקרן עד 31.12. משיכה לפני 6 שנים (3 להשתלמות) חייבת במס.",
    },
    statute: "ITO §§17(5A), 9(16B), 87D(a)",
    confidence: "high",
    src: [
      "https://www.kolzchut.org.il/he/%D7%A7%D7%A8%D7%9F_%D7%94%D7%A9%D7%AA%D7%9C%D7%9E%D7%95%D7%AA_%D7%9C%D7%A2%D7%95%D7%91%D7%93_%D7%A2%D7%A6%D7%9E%D7%90%D7%99",
      "https://he.wikisource.org/wiki/פקודת_מס_הכנסה#סעיף_17",
    ],
    inputs: [i("deposit", "ils", 20_566, "Deposit", "הפקדה"), i("ret", "pct", 6, "Yearly return", "תשואה שנתית"), i("years", "n", 6, "Years", "שנים")],
    calc: (v, c) => {
      const profit = Math.max(0, (c.base.zair ? c.base.turnover * 0.7 : c.base.turnover - c.base.expenses) + (c.base.foreign ?? 0));
      const ded = Math.min(Math.max(0, v.deposit!), c.T.khPct * Math.min(profit, c.T.khIncomeCap));
      return {
        now: r0(total(c) - total(c, { deductions: (c.base.deductions ?? 0) + ded })),
        later: r0(grow(Math.min(Math.max(0, v.deposit!), 20_566), v.ret! / 100, v.years!) * 0.25),
      };
    },
  },
  {
    id: "gemel",
    cat: "investment",
    title: { en: "Invest through a kupat gemel lehashkaa (one per family member)", he: "השקעה דרך קופת גמל להשקעה (לכל בן משפחה)" },
    how: {
      en: "Up to ₪83,641 a person a year (2026 CPI-indexed cap). 100% liquid at any time, switching tracks inside is tax-free (0% CGT rebalancing), and from age 60 it can come out as a 0%-tax annuity instead of paying 25% real CGT.",
      he: "עד ₪83,641 לאדם בשנה (תקרת 2026). נזילה בכל עת, מעבר בין מסלולים בתוכה פטור ממס, ומגיל 60 אפשר למשוך כקצבה פטורה במקום 25% מס רווחי הון.",
    },
    risk: { en: "No deduction going in. A lump sum before 60 pays 25% on the real gain.", he: "אין ניכוי בהפקדה. משיכה הונית לפני 60 – 25% על הרווח הריאלי." },
    statute: "Supervision of Financial Services (Provident Funds) Law Am. 15; ITO §9(16C)",
    confidence: "high",
    src: ["https://www.kolzchut.org.il/he/%D7%A7%D7%95%D7%A4%D7%AA_%D7%92%D7%9E%D7%9C_%D7%9C%D7%94%D7%A9%D7%A7%D7%A2%D7%94"],
    inputs: [i("deposit", "ils", 50_000, "Deposit", "הפקדה"), i("ret", "pct", 6, "Yearly return", "תשואה שנתית"), i("years", "n", 20, "Years", "שנים")],
    calc: (v) => ({ now: 0, later: r0(grow(Math.min(v.deposit!, 83_641), v.ret! / 100, v.years!) * 0.25) }),
  },
  {
    id: "ucits",
    cat: "investment",
    title: { en: "Hold Irish (UCITS) ETFs, not US ones", he: "להחזיק תעודות סל אירופיות (UCITS) ולא אמריקאיות" },
    how: {
      en: "A non-American's US stocks and ETFs above $60,000 owe US estate tax of 18–40% at death; Israel has no estate treaty with the US. The same index in an Irish fund (CSPX, VWRA) isn't US property, and its dividends are withheld at 15%, not 25%.",
      he: 'מניות ותעודות סל אמריקאיות של מי שאינו אמריקאי חייבות במס עיזבון אמריקאי של 18–40% מעל $60,000. לישראל אין אמנת עיזבון עם ארה"ב. אותו מדד בקרן אירית (CSPX, VWRA) אינו נכס אמריקאי, והדיבידנדים שלה מנוכים ב-15% ולא 25%.',
    },
    risk: {
      en: "Selling US ETFs to switch realises 25% capital-gains tax; switch new money first.",
      he: "מכירת תעודות אמריקאיות כדי לעבור מממשת 25% מס רווחי הון; להתחיל בכסף חדש.",
    },
    statute: "IRC §§2101–2106 (US Non-Resident Estate Tax)",
    confidence: "high",
    src: ["https://www.irs.gov/individuals/international-taxpayers/some-nonresidents-with-us-assets-must-file-estate-tax-returns"],
    inputs: [i("held", "usd", 150_000, "US stocks and ETFs you hold", "מניות ותעודות אמריקאיות שבידך")],
    calc: (v, c) => (c.fx ? { now: 0, later: r0(usEstateTaxNra(v.held!) * c.fx) } : null),
  },
  {
    id: "treaty",
    cat: "cross-border",
    title: { en: "Claim the treaty's 10% on US royalties (W-8BEN)", he: 'לתבוע 10% לפי האמנה על תמלוגים מארה"ב (W-8BEN)' },
    how: {
      en: "US payers keep 30% of US royalties (YouTube US views, US streaming and publishing) unless you file a W-8BEN claiming article 14 of the US–Israel treaty: then 10%. Do it in AdSense and with every US distributor; the 10% is then credited in Israel.",
      he: 'משלמים אמריקאים מנכים 30% מתמלוגים מארה"ב (צפיות ביוטיוב מארה"ב, סטרימינג והוצאה לאור) אלא אם מגישים W-8BEN לפי סעיף 14 לאמנה: אז 10%. לעשות זאת ב-AdSense ומול כל מפיץ אמריקאי; ה-10% מזוכים בישראל.',
    },
    risk: {
      en: "A W-9 for a foreign-owned LLC is a misstatement; leave Line 5 (US SSN/ITIN) blank and put your Israeli ID on Line 6a.",
      he: "טופס W-9 ל-LLC בבעלות זר הוא הצהרה שגויה; השאר את שורה 5 ריקה ורשום ת.ז. ישראלית בשורה 6a.",
    },
    statute: "US–Israel Tax Treaty Art. 14(2)(a); IRS Form W-8BEN",
    confidence: "high",
    src: ["https://www.irs.gov/pub/irs-trty/israel.pdf", "https://www.irs.gov/forms-pubs/about-form-w-8-ben"],
    inputs: [i("royalties", "usd", 10_000, "US royalties a year", 'תמלוגים מארה"ב בשנה'), i("withheld", "pct", 30, "Withheld now", "מנוכה היום")],
    calc: (v, c) => (c.fx ? { now: r0(v.royalties! * Math.max(0, v.withheld! / 100 - 0.1) * c.fx) } : null),
  },
  {
    id: "timing",
    cat: "timing",
    title: { en: "Move income across Dec 31", he: "להעביר הכנסה מעבר ל-31.12" },
    how: {
      en: "You are taxed when money is received. Invoicing in January instead of December (or holding a platform payout) moves income to a year with lower brackets, or keeps you under the zair ceiling.",
      he: "המס הוא לפי מועד הקבלה. הוצאת חשבונית בינואר במקום בדצמבר (או דחיית תשלום מפלטפורמה) מעבירה הכנסה לשנה עם מדרגות נמוכות יותר או משאירה אותך מתחת לתקרת עסק זעיר.",
    },
    risk: { en: "Money already available to you counts as received; never backdate.", he: "כסף שכבר זמין לך נחשב כהתקבל; לעולם לא לתארך לאחור." },
    statute: "ITO §121 (Cash-Basis Receipt Timing)",
    confidence: "high",
    src: ["https://he.wikisource.org/wiki/פקודת_מס_הכנסה#סעיף_121"],
    inputs: [
      i("shift", "ils", 30_000, "Income to move into next year", "הכנסה להעביר לשנה הבאה"),
      i("next", "ils", 80_000, "Next year's expected turnover", "מחזור צפוי בשנה הבאה"),
    ],
    calc: (v, c) => {
      const s = Math.min(v.shift!, c.base.turnover),
        nextBase = { turnover: v.next!, expenses: c.base.expenses * (v.next! / Math.max(1, c.base.turnover)) };
      return { now: r0(total(c) + total(c, nextBase) - total(c, { turnover: c.base.turnover - s }) - total(c, { ...nextBase, turnover: v.next! + s })) };
    },
  },
  {
    id: "gear",
    cat: "deduction",
    title: { en: "Buy the gear you need before Dec 31", he: "לקנות את הציוד הדרוש לפני 31.12" },
    how: {
      en: "Computers and peripherals depreciate at 33% a year, other electronics at 15%, from the month they go into use. Plugins and software subscriptions are expensed at once.",
      he: "מחשבים וציוד היקפי מופחתים ב-33% בשנה, ציוד אלקטרוני אחר ב-15%, מהחודש שבו התחילו לשמש. פלאגינים ומנויי תוכנה – הוצאה מיידית.",
    },
    risk: { en: "Only the business-use share; not on the zair track.", he: "רק החלק העסקי; לא במסלול עסק זעיר." },
    statute: "ITO §21; Income Tax (Depreciation) Rules 1941",
    confidence: "medium",
    src: ["https://he.wikisource.org/wiki/תקנות_מס_הכנסה_(פחת)"],
    inputs: [
      i("cost", "ils", 12_000, "Cost", "עלות"),
      i("rate", "pct", 33, "Depreciation rate", "שיעור פחת"),
      i("months", "n", 1, "Months in use this year", "חודשי שימוש השנה"),
    ],
    calc: (v, c) => ({ now: r0(expenseSaving(c, v.cost! * (v.rate! / 100) * (Math.min(12, v.months!) / 12))) }),
  },
  {
    id: "home-office",
    cat: "deduction",
    title: { en: "Deduct your home studio", he: "לנכות את חדר העבודה/האולפן בבית" },
    how: {
      en: "Deduct your dedicated studio room's proportional share (rooms or m²) of running utilities ONLY: Arnona, electricity, water, va'ad bayit, fiber internet, home-contents insurance, and studio cleaning.",
      he: "לנכות את החלק היחסי של חדר האולפן/העבודה מהוצאות הבית השוטפות בלבד: ארנונה, חשמל, מים, ועד בית, סיבים אופטיים, ביטוח תכולה וניקיון.",
    },
    risk: {
      en: "GUARDRAILS: NEVER deduct residential rent (triggers 35% ITO §164 landlord withholding!) and NEVER claim 2%–4% structural building depreciation on an owned home (destroys §49B(2) Mas Shevach exemption!). Not on zair.",
      he: "כללי ברזל: לעולם אל תנכה שכר דירה למגורים (מפעיל חובת ניכוי במקור 35% לפי סעיף 164!) ולעולם אל תדרוש פחת מבנה על דירה בבעלותך (שולל פטור מס שבח לפי סעיף 49ב(2)!). לא במסלול זעיר.",
    },
    statute: "ITO §§17, 164; Land Taxation Law §49B(2)",
    confidence: "medium",
    src: [
      "https://he.wikisource.org/wiki/פקודת_מס_הכנסה",
      "https://he.wikisource.org/wiki/%D7%97%D7%95%D7%A7_%D7%9E%D7%99%D7%A1%D7%95%D7%99_%D7%9E%D7%A7%D7%A8%D7%A7%D7%A2%D7%99%D7%9F_(%D7%A9%D7%91%D7%97_%D7%95%D7%A8%D7%9B%D7%99%D7%A9%D7%94)",
    ],
    inputs: [
      i("room", "n", 12, "Room (m²)", 'שטח החדר (מ"ר)'),
      i("home", "n", 80, "Home (m²)", 'שטח הדירה (מ"ר)'),
      i("costs", "ils", 24_000, "Utility & Arnona costs a year", "ארנונה וחשבונות שוטפים בשנה"),
    ],
    calc: (v, c) => ({ now: r0(expenseSaving(c, v.costs! * Math.min(1, v.room! / Math.max(1, v.home!)))) }),
  },
  {
    id: "donate",
    cat: "charity",
    title: { en: "Give to a §46 charity: 35% back", he: "תרומה למוסד עם סעיף 46: 35% חזרה" },
    how: {
      en: "Donations above ₪207 to approved institutions earn a 35% credit (up to 30% of taxable income), the same at any bracket. Unused credit carries 3 years.",
      he: "תרומות מעל ₪207 למוסדות מאושרים מזכות ב-35% זיכוי (עד 30% מההכנסה החייבת), זהה בכל מדרגה. זיכוי שלא נוצל עובר 3 שנים.",
    },
    risk: {
      en: "Only §46-approved institutions; receipts go through the digital donations system.",
      he: "רק מוסדות עם אישור סעיף 46; הקבלות דרך מערכת התרומות הדיגיטלית.",
    },
    statute: "ITO §46",
    confidence: "high",
    src: [
      "https://www.kolzchut.org.il/he/%D7%96%D7%99%D7%9B%D7%95%D7%99_%D7%9E%D7%9E%D7%A1_%D7%94%D7%9B%D7%A0%D7%A1%D7%94_%D7%91%D7%A9%D7%9C_%D7%AA%D7%A8%D7%95%D7%9E%D7%94_(%D7%A1%D7%A2%D7%99%D7%A3_46)",
    ],
    inputs: [i("amount", "ils", 5_000, "Donation", "תרומה")],
    calc: (v, c) => ({ now: r0(total(c) - total(c, { donations: c.base.donations + v.amount! })) }),
  },
  {
    id: "amuta",
    cat: "charity",
    title: { en: "Start an amuta (e.g. a music-education nonprofit)", he: "להקים עמותה (למשל לחינוך מוזיקלי)" },
    how: {
      en: "Your gifts to it (and other people's) earn the 35% credit once it has §46 status, and it can run workshops, grants and community projects and pay you a market salary for real work. Needs 7+ mostly unrelated members, ₪30,000+ turnover, about a year of activity and a proper-management certificate.",
      he: "התרומות שלך (ושל אחרים) מזכות ב-35% אחרי קבלת סעיף 46, והיא יכולה להפעיל סדנאות, מענקים ופרויקטים קהילתיים ולשלם לך שכר שוק על עבודה אמיתית. נדרשים 7+ חברים ברובם לא קרובים, מחזור ₪30,000+, כשנת פעילות ואישור ניהול תקין.",
    },
    risk: {
      en: "Not a personal shelter: profit can't come back to you, and self-dealing loses the status (and can be criminal).",
      he: "לא מקלט אישי: רווח לא חוזר אליך, והעברת טובות הנאה מבטלת את האישור (ועלולה להיות פלילית).",
    },
    statute: "ITO §46; Associations Law 1980",
    confidence: "medium",
    src: ["https://he.wikisource.org/wiki/פקודת_מס_הכנסה#סעיף_46"],
    inputs: [i("give", "ils", 30_000, "You give it a year", "תורם לה בשנה"), i("admin", "ils", 10_000, "Running cost a year", "עלות ניהול בשנה")],
    calc: (v, c) => ({ now: Math.round(total(c) - total(c, { donations: c.base.donations + v.give! }) - v.admin!) }),
  },
  {
    id: "ltd",
    cat: "entity",
    title: { en: "Keep profit in an Ltd at 23%", he: 'להשאיר רווח בחברה בע"מ ב-23%' },
    how: {
      en: "Profit you don't need to live on pays 23% inside a company instead of your top bracket plus BL, and is invested from there. Dividend tax (30%) comes only when you take it out, ideally in a low-income year. All-in a distributed shekel bears ~46%, so this is deferral.",
      he: "רווח שאינו נדרש למחיה משלם 23% בחברה במקום המדרגה העליונה וביטוח לאומי, ומושקע משם. מס דיבידנד (30%) רק במשיכה, רצוי בשנה דלת הכנסה. בסך הכול שקל שחולק נושא כ-46%, כלומר זו דחייה.",
    },
    risk: {
      en: "Accounting ~₪10–20k a year; 2% yearly charge on excess undistributed profit (§81B); the wallet-company rule (§62A) if one client pays 70%+.",
      he: "הנהלת חשבונות ~₪10–20 אלף בשנה; היטל 2% על רווחים עודפים שלא חולקו (סעיף 81ב); כלל חברת ארנק (סעיף 62א) אם לקוח אחד משלם 70%+.",
    },
    statute: "ITO §§126, 125B, 62A, 81B",
    confidence: "medium",
    src: ["https://he.wikisource.org/wiki/פקודת_מס_הכנסה#סעיף_126"],
    inputs: [
      i("keep", "ils", 100_000, "Profit you'd leave in", "רווח שיישאר בחברה"),
      i("ret", "pct", 6, "Yearly return", "תשואה שנתית"),
      i("years", "n", 5, "Years", "שנים"),
      i("cost", "ils", 15_000, "Extra accounting a year", "עלות הנהלת חשבונות נוספת"),
    ],
    calc: (v, c) => {
      const keep = Math.min(v.keep!, c.base.turnover),
        personal = total(c) - total(c, { turnover: c.base.turnover - keep }),
        gap = personal - 0.23 * keep - v.cost!;
      return { now: Math.round(gap), later: Math.round(grow(Math.max(0, gap), v.ret! / 100, v.years!)), deferred: true };
    },
  },
  {
    id: "spouse",
    cat: "family",
    title: { en: "Pay a spouse who really works in the business", he: "לשלם לבן/בת זוג שעובד/ת בעסק באמת" },
    how: {
      en: "Income split by actual contribution lets each spouse use their own credit points and low brackets (separate calculation, §66(ד)).",
      he: "חלוקת הכנסה לפי תרומה בפועל מאפשרת לכל אחד לנצל נקודות זיכוי ומדרגות נמוכות (חישוב נפרד, סעיף 66(ד)).",
    },
    risk: {
      en: "Must match real work (timesheets, role); an employee ends the zair track.",
      he: "חייב להתאים לעבודה אמיתית (שעות, תפקיד); עובד מבטל מסלול עסק זעיר.",
    },
    statute: "ITO §66(d)",
    confidence: "medium",
    src: ["https://he.wikisource.org/wiki/פקודת_מס_הכנסה#סעיף_66"],
    inputs: [i("pay", "ils", 60_000, "Their share a year", "החלק שלו/ה בשנה"), i("points", "n", 2.75, "Their credit points", "נקודות הזיכוי שלו/ה")],
    calc: (v, c) => {
      const pay = Math.min(v.pay!, c.base.turnover);
      const theirs = ilPlan({ turnover: pay, expenses: 0, zair: false, points: v.points!, pension: 0, donations: 0, selfEmployed: true }, c.T).total;
      return { now: Math.round(total(c) - total(c, { turnover: c.base.turnover - pay }) - theirs) };
    },
  },
  {
    id: "rent",
    cat: "investment",
    title: { en: "Pick the cheapest track for rent you receive", he: "לבחור את המסלול הזול למס על שכר דירה" },
    how: {
      en: "Residential rent from an individual tenant: exempt up to ₪5,654 a month (partly up to double that), or a flat 10% of gross, or your bracket on rent less expenses. Choose each year.",
      he: "שכר דירה למגורים מדייר יחיד: פטור עד ₪5,654 לחודש (חלקי עד כפול מזה), או 10% קבוע מהברוטו, או לפי המדרגה על השכירות בניכוי הוצאות. בוחרים כל שנה.",
    },
    risk: {
      en: "The exemption needs an individual tenant; the 10% is paid within 30 days of year end.",
      he: "הפטור מחייב דייר יחיד; את ה-10% משלמים תוך 30 יום מתום השנה.",
    },
    statute: "ITO §122; Income Tax (Tax Exemption on Residential Rent) Law 1990",
    confidence: "high",
    src: ["https://he.wikisource.org/wiki/פקודת_מס_הכנסה#סעיף_122"],
    inputs: [i("rent", "ils", 6_000, "Rent a month", "שכר דירה לחודש"), i("costs", "ils", 8_000, "Expenses a year", "הוצאות בשנה")],
    calc: (v, c) => {
      const m = (total(c, { turnover: c.base.turnover + 1000 }) - total(c)) / 1000,
        R = v.rent!,
        CAP = 5654;
      const exempt = Math.max(0, R - Math.max(0, CAP - Math.max(0, R - CAP))) * 12 * m,
        flat = 0.1 * R * 12,
        regular = Math.max(0, R * 12 - v.costs!) * m;
      return { now: r0(regular - Math.min(exempt, flat, regular)) };
    },
  },
  {
    id: "gift",
    cat: "family",
    title: { en: "Give income-producing assets to adult children", he: "להעביר נכסים מניבים לילדים בגירים" },
    how: {
      en: "Israel has no gift or estate tax and gifts between relatives are exempt. Income from what an adult child owns is taxed at their own (often lower) rate; for children under 18 it is still yours (§64).",
      he: "בישראל אין מס מתנה או עיזבון, ומתנה בין קרובים פטורה. הכנסה מנכס של ילד בגיר ממוסה לפי השיעור שלו (לרוב נמוך יותר); לילד מתחת ל-18 היא עדיין שלך (סעיף 64).",
    },
    risk: { en: "The gift is irrevocable; if you keep control it's attributed back to you.", he: "המתנה בלתי הפיכה; אם השליטה נשארת אצלך ההכנסה מיוחסת אליך." },
    statute: "ITO §§88, 97(a)(5), 64",
    confidence: "medium",
    src: ["https://he.wikisource.org/wiki/פקודת_מס_הכנסה"],
    inputs: [i("income", "ils", 40_000, "Yearly income from the asset", "הכנסה שנתית מהנכס"), i("theirs", "pct", 10, "Their tax rate", "שיעור המס שלהם")],
    calc: (v, c) => {
      const m = (total(c, { turnover: c.base.turnover + 1000 }) - total(c)) / 1000;
      return { now: r0(v.income! * (m - v.theirs! / 100)) };
    },
  },

  // ---------- 2026 "MONEY SAUCE" ENGINE EXPANDED PLAYS (PLAYS 1..14) ----------
  {
    id: "us-tbills-ibkr",
    cat: "investment",
    title: {
      en: "Play 1: Sweep Idle Mercury LLC USD → Direct US T-Bills via IBKR (IRC §871(h) 0% US Tax + USD-Index Shield)",
      he: "מהלך 1: ניתוב דולרים פנויים מ-Mercury ל-US T-Bills ישירים ב-IBKR (0% מס בארה״ב + הגנת מדד מט״ח)",
    },
    how: {
      en: "1) Skip Mercury Treasury ($250k min, ~0.60% fee, and explicitly excludes Single-Member LLCs). 2) Link Mercury via $0 ACH to Interactive Brokers with a personal Form W-8BEN on file. 3) Buy direct 4–13 week US Treasury Bills (~4.25% APY, 0% US withholding under IRC §871(h)). 4) Report in Israel under foreign-currency cost-basis indexation (ITO §§91/125C): 25% tax applies ONLY to the USD discount, while 100% of USD→ILS principal appreciation is tax-exempt!",
      he: "1) דלג על Mercury Treasury (דורש $250k, עמלת ~0.60%, וחסום ל-Single-Member LLC). 2) חבר את Mercury ב-ACH חינם ($0) ל-Interactive Brokers עם W-8BEN אישי. 3) רכוש אג״ח T-Bills קצרות ל-4–13 שבועות (~4.25% ב-0% מס אמריקאי לפי IRC §871(h)). 4) בישראל חל 25% מס ריאלי על הדיסקונט הדולרי בלבד בעוד עליית שער הדולר על הקרן פטורה ב-100% (מדד מטבע חוץ)!",
    },
    risk: {
      en: "Buy direct US T-Bills, NOT US-domiciled ETFs (SGOV/BIL) above $60,000, to stay exempt from 18%–40% US non-resident estate tax (IRC §2105(b)(3)). Never file W-9 for a foreign-owned SMLLC.",
      he: "קנה אג״ח ממשלתיות ישירות ולא תעודות סל אמריקאיות מעל $60,000 כדי להימנע מחשיפה למס עיזבון אמריקאי (IRC §2105(b)(3)). לעולם אל תגיש W-9 על LLC שקופה.",
    },
    statute: "IRC §871(h) & §2105(b)(3); ITO §§91(b)(1) & 125C",
    confidence: "high",
    src: [
      "https://www.law.cornell.edu/uscode/text/26/871",
      "https://support.mercury.com/hc/en-us/articles/41673479637908-Qualifying-for-a-Treasury-account",
      "https://www.interactivebrokers.com/en/pricing/commissions-bonds.php",
      "https://he.wikisource.org/wiki/פקודת_מס_הכנסה",
    ],
    inputs: [
      i("idleUsd", "usd", 40_000, "Idle Mercury USD above buffer", "יתרת USD פנויה מעל כרית ביטחון"),
      i("apy", "pct", 4.25, "T-Bill APY", "תשואת T-Bill שנתית"),
      i("years", "n", 5, "Compounding years", "שנות צבירה"),
    ],
    calc: (v, c) => {
      if (!c.fx) return null;
      const netApy = Math.max(0, v.apy! / 100) * 0.75; // 0% US WHT, 25% Israeli real tax on USD discount only
      const annualIls = Math.max(0, v.idleUsd!) * netApy * c.fx;
      const laterIls = Math.max(0, v.idleUsd!) * ((1 + netApy) ** Math.max(1, v.years!) - 1) * c.fx;
      return { now: r0(annualIls), later: r0(laterIls) };
    },
  },
  {
    id: "stripe-ils-b2c",
    cat: "cross-border",
    title: {
      en: "Play 2: Decouple Israeli ILS B2C Checkouts (AnatoMe) off US Stripe (~8.1% Bleed → ~1.0% Domestic Clearing)",
      he: "מהלך 2: ניתוק סליקת B2C שקלית (AnatoMe) מ-Stripe ארה״ב (~8.1% עמלה ← ~1.0% בסליקה ישראלית)",
    },
    how: {
      en: "1) Move Israeli B2C ILS recurring subscriptions (e.g. ₪49/mo AnatoMe) off your US LLC Stripe (2.9% + $0.30 + 1.5% intl card + 1.0% FX + 0.7% Billing = 6.1% + $0.30 + Wise spread). 2) Connect Grow (Meshulam 0.75% + ₪59/mo) or SUMIT (~1.1% + Bit/Apple Pay + automatic Israel Invoice/receipts) directly under the Israeli Osek.",
      he: "1) הפרד גביית מנויים שקליים מלקוחות בישראל (כגון ₪49 לחודש ב-AnatoMe) מחשבון Stripe האמריקאי (העורם 6.1% + $0.30 + עלות העברה לישראל = מעל 8.1%!). 2) חבר את Grow (0.75% + ₪59/חודש) או SUMIT (~1.1% כולל Bit, Apple Pay וקבלות אוטומטיות) ישירות לעוסק הישראלי.",
    },
    risk: {
      en: "Selling services consumed in Israel to Israeli B2C consumers via a foreign LLC does NOT get 0% export VAT (VAT Law §30(a)(5)) and risks VAT Law §60 foreign-supplier registration; billing via an Israeli Osek Patur (≤₪122,833) is 100% legal at 0% VAT.",
      he: "שירות הנצרך בישראל ע״י לקוחות פרטיים אינו ייצוא במע״מ 0% (סעיף 30(א)(5)) וחושף את ה-LLC לסעיף 60 לחוק מע״מ; חיוב דרך עוסק פטור ישראלי פותר זאת כחוק.",
    },
    statute: "Israeli VAT Law §§1, 30(a)(5), 60; Stripe Cross-Border & Billing Schedule",
    confidence: "high",
    src: ["https://stripe.com/pricing", "https://stripe.com/billing/pricing", "https://grow.business/", "https://www.sumit.co.il/pricing"],
    inputs: [
      i("volumeIls", "ils", 49_000, "Annual Israeli B2C volume", "מחזור B2C ישראלי שנתי"),
      i("ticketIls", "ils", 49, "Average ticket", "עסקה ממוצעת"),
      i("domPct", "pct", 1.0, "Domestic clearing rate", "עמלת סליקה מקומית"),
    ],
    calc: (v, c) => {
      if (!c.fx) return null;
      const vol = Math.max(0, v.volumeIls!);
      const txns = vol > 0 ? vol / Math.max(1, v.ticketIls!) : 0;
      const stripeIls = vol * 0.061 + txns * (0.3 * c.fx) + Math.max(0, vol * 0.92) * 0.006;
      const domIls = vol * (Math.max(0, v.domPct!) / 100) + (vol > 0 ? 59 * 12 : 0);
      const saved = Math.max(0, stripeIls - domIls);
      return { now: r0(saved), later: r0(annuity(saved, 0.07, 5)) };
    },
  },
  {
    id: "polar-early-member",
    cat: "cross-border",
    title: {
      en: "Play 3: Protect Polar Early-Member Grandfathering (4.0% + $0.40) & Batch Payouts 1x/Month",
      he: "מהלך 3: הגנת תעריף Early Member ב-Polar (4.0% + $0.40 לצמיתות) ואיחוד משיכות לפעם בחודש",
    },
    how: {
      en: "1) NEVER upgrade a pre–May 27, 2026 Polar Early Member org unless monthly volume permanently exceeds $2,857/mo (subscriptions) or $10,000/mo (one-off plugins). 2) Set Polar Stripe Connect payouts to Manual 1x/month to eliminate repeated $0.25 payout fees.",
      he: "1) לעולם אל תשדרג ארגון Polar Early Member (לפני 27.5.2026) אלא אם המחזור חוצה קבוע $2,857/חודש (מנויים) או $10,000/חודש (פלאגינים חד-פעמיים). 2) עבור למשיכה ידנית פעם בחודש למניעת עמלות $0.25 חוזרות.",
    },
    risk: {
      en: "Upgrading to Polar Pro ($20/mo) even once irreversibly forfeits Early Member forever — downgrading later lands on Starter (5.0% + $0.50, a permanent +1.0% + $0.10/txn penalty).",
      he: "שדרוג ל-Pro אפילו לחודש אחד מבטל לצמיתות את דירוג Early Member — שינמוך עתידי ינחית אותך ב-Starter היקר (5.0% + $0.50).",
    },
    statute: "Polar Pre–May 27, 2026 Early Member Terms; Israeli VAT Law §30(a)(5)",
    confidence: "high",
    src: ["https://polar.sh/resources/pricing"],
    inputs: [
      i("monthlyUsd", "usd", 2_500, "Monthly Polar plugin sales", "מכירות Polar בחודש"),
      i("monthlyTxns", "n", 35, "Monthly orders", "עסקאות בחודש"),
      i("payoutsMo", "n", 4, "Current payouts per month", "משיכות בחודש כיום"),
    ],
    calc: (v, c) => {
      if (!c.fx) return null;
      const protectedVsStarterUsd = 12 * (Math.max(0, v.monthlyUsd!) * 0.01 + Math.max(0, v.monthlyTxns!) * 0.1);
      const batchSavedUsd = Math.max(0, v.payoutsMo! - 1) * 12 * 0.25;
      const annualIls = (protectedVsStarterUsd + batchSavedUsd) * c.fx;
      return { now: r0(annualIls), later: r0(annuity(annualIls, 0.07, 5)) };
    },
  },
  {
    id: "ibkr-fx-mercury-io",
    cat: "cross-border",
    title: {
      en: "Play 4: USD→ILS IBKR 0.002% Spot FX Corridor + Mercury IO 1.5% Cashback (Blocking 3% Non-USD Swipe Fee)",
      he: "מהלך 4: מסדרון המרה USD←ILS ב-IBKR (0.002%) + 1.5% קאשבק ב-Mercury IO (וחסימת עמלת 3% במט״ח זר)",
    },
    how: {
      en: "1) Repatriate via Mercury $0 ACH → IBKR `USD.ILS` Spot FX (0.20 bps = 0.002%, $2 min) → Free ILS Bank Withdrawal (up to 2/mo) instead of Wise/wires (~0.60%–1.00%). 2) Put all USD SaaS/AI/cloud/gear spend on Mercury IO (1.5% cashback). 3) Stop all ILS/EUR swipes on Mercury cards (3.0% FX fee!).",
      he: "1) העבר כספים במסלול Mercury ACH ($0) ← המרת ספוט `USD.ILS` ב-IBKR (0.002%, מינ׳ $2) ← משיכת שקלים חינם לבנק בישראל (עד 2 בחודש). 2) רכז הוצאות דולריות בכרטיס Mercury IO (1.5% קאשבק). 3) אפס גיהוצים בשקלים/אירו בכרטיסי Mercury (עמלת 3.0%!).",
    },
    risk: {
      en: "Pair IBKR FX conversions with active T-Bill / portfolio holdings (IBKR restricts pure zero-asset FX pass-through accounts) and record LLC owner draws on IRS Form 5472.",
      he: "שלב המרות מט״ח ב-IBKR עם החזקת T-Bills/תיק השקעות פעיל (IBKR אוסרת שימוש בחשבון כצינור המרה בלבד) ותעד משיכות בעלים לטופס 5472.",
    },
    statute: "IRC §6038A (Form 5472); ITO §91",
    confidence: "high",
    src: [
      "https://www.interactivebrokers.com/en/pricing/commissions-spot-currencies.php",
      "https://www.interactivebrokers.com/en/pricing/other-fees.php",
      "https://mercury.com/pricing",
      "https://mercury.com/credit",
    ],
    inputs: [
      i("repatUsd", "usd", 60_000, "Annual USD repatriated", "דולרים המועברים לישראל בשנה"),
      i("spreadPct", "pct", 0.65, "Current Wise/wire FX fee %", "עמלת העברה נוכחית %"),
      i("usdSpend", "usd", 15_000, "Annual USD card spend", "הוצאות דולריות בכרטיס בשנה"),
      i("nonUsdSwipes", "usd", 2_000, "Non-USD/ILS Mercury swipes", "גיהוצי שקל/מט״ח בכרטיס Mercury"),
    ],
    calc: (v, c) => {
      if (!c.fx) return null;
      const repat = Math.max(0, v.repatUsd!);
      const currentFxFeeUsd = repat * (Math.max(0, v.spreadPct!) / 100);
      const ibkrCostUsd = repat > 0 ? 12 * Math.max(2, (repat / 12) * 0.00002) : 0;
      const savedUsd = Math.max(0, currentFxFeeUsd - ibkrCostUsd) + Math.max(0, v.usdSpend!) * 0.015 + Math.max(0, v.nonUsdSwipes!) * 0.03;
      const annualIls = savedUsd * c.fx;
      return { now: r0(annualIls), later: r0(annuity(annualIls, 0.07, 5)) };
    },
  },
  {
    id: "royalty-862a4-split",
    cat: "cross-border",
    title: {
      en: "Play 5: Music Royalty Foreign-Stream Split (IRC §862(a)(4)) + W-8BEN 10% Fix & Form 1040-NR Refund",
      he: "מהלך 5: פיצול תמלוגי סטרימינג מחוץ לארה״ב (IRC §862(a)(4)) + תיקון W-8BEN ל-10% והחזר 1040-NR",
    },
    how: {
      en: "1) File personal W-8BEN with Line 5 BLANK and Israeli ID on Line 6a claiming US–Israel Treaty Art. 14(2)(a) (10%). 2) Enforce IRC §862(a)(4) source splitting so non-US streams (EU/UK/IL/JP ~60%) bear 0% US tax and only US streams (~40%) bear 10% (= ~4% global WHT!). 3) Recover past over-withholding via 26 CFR §1.1461-2 distributor set-off before Mar 15 or Form 1040-NR.",
      he: "1) הגש W-8BEN אישי (שורה 5 ריקה, ת.ז. ישראלית בשורה 6a) לפי סעיף 14(2)(א) לאמנה (10%). 2) ודא פיצול מקור גיאוגרפי לפי IRC §862(a)(4): 0% מס אמריקאי על האזנות מחוץ לארה״ב (~60%) ו-10% רק על ארה״ב (~40%) = ~4% ניכוי גלובלי בלבד! 3) דרוש החזר ניכויי עבר מהמפיץ לפני 15.3 או ב-Form 1040-NR.",
    },
    risk: {
      en: "Israel's ITA refuses Foreign Tax Credits on US over-withholding above the strict treaty/source obligation (ITO §204); putting an Israeli ID on W-8BEN Line 5 invalidates the form into 24% backup withholding.",
      he: "רשות המסים בישראל אינה מזכה ניכוי יתר שמעבר לחובת האמנה (סעיף 204); רישום ת.ז. ישראלית בשורה 5 פוסל את ה-W-8BEN וגורר ניכוי של 24%–30%.",
    },
    statute: "IRC §862(a)(4); US–Israel Treaty Art. 14(2)(a); 26 CFR §1.1461-2; Form 1040-NR",
    confidence: "high",
    src: [
      "https://www.law.cornell.edu/uscode/text/26/862",
      "https://www.irs.gov/pub/irs-trty/israel.pdf",
      "https://www.law.cornell.edu/cfr/text/26/1.1461-2",
      "https://www.irs.gov/forms-pubs/about-form-1040-nr",
    ],
    inputs: [
      i("globalUsd", "usd", 10_000, "Global royalties a year", "תמלוגים גלובליים בשנה"),
      i("usShare", "pct", 40, "US listener share", "אחוז מאזינים מארה״ב"),
      i("withheldPct", "pct", 24, "Current global WHT %", "ניכוי במקור נוכחי %"),
    ],
    calc: (v, c) => {
      if (!c.fx) return null;
      const gross = Math.max(0, v.globalUsd!);
      const optimalPct = (Math.min(100, Math.max(0, v.usShare!)) / 100) * 0.1;
      const savedUsd = gross * Math.max(0, v.withheldPct! / 100 - optimalPct);
      const annualIls = savedUsd * c.fx;
      return { now: r0(annualIls), later: r0(annuity(annualIls, 0.07, 5)) };
    },
  },
  {
    id: "shadow-17-vs-zair",
    cat: "deduction",
    title: {
      en: "Play 6: Shadow ITO §17 Itemized Expenses + §47A 52% BTL vs. Osek Zair 30% Gatekeeper",
      he: "מהלך 6: הוצאות סעיף 17 בפועל + ניכוי 52% בט״ל (סעיף 47א) מול עוסק זעיר 30%",
    },
    how: {
      en: "1) Sum all verified + unclaimed §17 expenses (software, AI APIs, hardware depreciation, studio utilities, mobile, overseas per-diems). 2) When shadow expenses exceed 30% of turnover (or when foreign LLC ownership disqualifies Osek Zair under §87D), file regular Form 1301 + Box 030 (52% BTL deduction) to slash Bituach Leumi (7.7%–18%) and Income Tax.",
      he: "1) סכום את כל הוצאות סעיף 17 בפועל והוצאות הצל שטרם נדרשו. 2) כאשר הן עוברות 30% מהמחזור (או כשהחזקת LLC חוסמת עוסק זעיר לפי סעיף 87ד), דווח בטופס 1301 רגיל + שדה 030 (ניכוי 52% בט״ל) לחיסכון מיידי בביטוח לאומי (7.7%–18%) ובמס הכנסה.",
    },
    risk: {
      en: "Voluntary exit from Osek Zair locks re-entry for 3 tax years (ITO §87E). Keep compliant tax invoices/receipts for every claimed expense.",
      he: "יציאה יזומה ממסלול עוסק זעיר חוסמת חזרה ל-3 שנות מס (סעיף 87ה). חובה לשמור קבלות/חשבוניות מס תקפות.",
    },
    statute: "ITO §§17, 47A, 87B–87E; National Insurance Law §345",
    confidence: "high",
    src: [
      "https://he.wikisource.org/wiki/פקודת_מס_הכנסה",
      "https://www.gov.il/BlobFolder/policy/represent-info-07122025-1/he/IncomeTax_represent-info-071225-1.pdf",
      "https://www.btl.gov.il/Insurance/Rates/Pages/לעצמאים.aspx",
    ],
    inputs: [
      i("turnover", "ils", 100_000, "Domestic turnover", "מחזור עסקי בישראל"),
      i("shadowExp", "ils", 45_000, "Total eligible §17 shadow expenses", "סך הוצאות סעיף 17 מוכרות"),
    ],
    calc: (v, c) => {
      const zairTax = ilPlan({ ...c.base, turnover: v.turnover!, expenses: 0, zair: true }, c.T).total;
      const actualTax = ilPlan({ ...c.base, turnover: v.turnover!, expenses: v.shadowExp!, zair: false }, c.T).total;
      const saved = Math.max(0, zairTax - actualTax);
      return { now: r0(saved), later: r0(annuity(saved, 0.07, 5)) };
    },
  },
  {
    id: "home-studio-safe",
    cat: "deduction",
    title: {
      en: "Play 7: Home DSP & Recording Studio Proportional Claim (25%–33.3% Utilities + 80% Studio Coffee, Safe From §164 / Mas Shevach Traps)",
      he: "מהלך 7: אולפן/סטודיו ביתי (25%–33.3% חשבונות + 80% כיבוד קל באולפן, מוגן ממלכודות סעיף 164 ומס שבח)",
    },
    how: {
      en: "1) Claim `studio_rooms / total_rooms` (1/4 = 25% or 1/3 = 33.3%) of Arnona, Electricity, Water, Vaad Bait, Fiber Internet, Home Contents Insurance & Studio Cleaning (+ proportional VAT for Murshe). 2) Shift café coffee (0% deductible) to home-studio espresso/snacks (80% deductible under Reg. 2(1)).",
      he: "1) דרוש יחס חדרים (1/4 = 25% או 1/3 = 33.3%) מארנונה, חשמל, מים, ועד בית, סיבים, ביטוח תכולה וניקיון (+ מע״מ יחסי לעוסק מורשה). 2) העבר הוצאות קפה מבתי קפה (0% מוכר) לקפה וכיבוד באולפן הביתי (80% מוכר לפי תקנה 2(1)).",
    },
    risk: {
      en: "TWO HARD GUARDRAILS: (1) NEVER deduct residential rent (triggers 35% ITO §164 landlord withholding & lease breach!); (2) NEVER claim 2%–4% structural building depreciation on an owned apartment (destroys §49B(2) Mas Shevach exemption!).",
      he: "שני כללי ברזל: (1) לעולם אל תנכה שכ״ד למגורים (35% ניכוי במקור לפי סעיף 164!); (2) לעולם אל תדרוש פחת מבנה על דירה בבעלותך (שולל פטור מס שבח לפי סעיף 49ב(2)!).",
    },
    statute: "ITO §§17, 32(1), 164; Reg. 2(1) Refreshments; Land Taxation Law §49B(2)",
    confidence: "high",
    src: [
      "https://he.wikisource.org/wiki/פקודת_מס_הכנסה",
      "https://he.wikisource.org/wiki/תקנות_מס_הכנסה_(ניכוי_הוצאות_מסויימות)",
      "https://he.wikisource.org/wiki/%D7%97%D7%95%D7%A7_%D7%9E%D7%99%D7%A1%D7%95%D7%99_%D7%9E%D7%A7%D7%A8%D7%A7%D7%A2%D7%99%D7%9F_(%D7%A9%D7%91%D7%97_%D7%95%D7%A8%D7%9B%D7%99%D7%A9%D7%94)",
    ],
    inputs: [
      i("studioRooms", "n", 1, "Studio rooms", "חדרי אולפן/עבודה"),
      i("totalRooms", "n", 4, "Total apartment rooms", "סה״כ חדרים בדירה"),
      i("utilitiesIls", "ils", 24_000, "Annual utilities & Arnona", "ארנונה וחשבונות בשנה"),
      i("coffeeIls", "ils", 2_500, "Annual in-studio coffee/snacks", "קפה וכיבוד באולפן בשנה"),
    ],
    calc: (v, c) => {
      const share = Math.min(0.5, Math.max(0, v.studioRooms!) / Math.max(1, v.totalRooms!));
      const ded = Math.max(0, v.utilitiesIls!) * share + 0.8 * Math.max(0, v.coffeeIls!);
      const saved = actualExpenseSaving(c, ded);
      return { now: r0(saved), later: r0(annuity(Math.max(0, saved), 0.07, 5)) };
    },
  },
  {
    id: "murshe-export-vat-rig",
    cat: "deduction",
    title: {
      en: "Play 8: Hardware & Audio Rig Depreciation (33% Computers / 15% Audio) + Osek Murshe 18% Export VAT Refund",
      he: "מהלך 8: פחת מואץ (33% מחשבים / 15% ציוד אולפן) + החזר מע״מ 18% במזומן לעוסק מורשה מייצא",
    },
    how: {
      en: "1) When selling 0%-VAT global exports (Polar plugins / foreign royalties under VAT Law §30(a)(5)), upgrade Osek Patur → Osek Murshe (Form 821) to unlock 18% cash input VAT refunds on domestic Macs, GPUs, monitors, test phones & audio gear. 2) Log 33% computer and 15% studio-electronics depreciation on Form 1342.",
      he: "1) בייצוא תוכנה/תמלוגים לחו״ל במע״מ 0% (סעיף 30(א)(5)), עבור מעוסק פטור לעוסק מורשה לקבלת החזר כספי של 18% מע״מ תשומות על מחשבים, מסכים וציוד אודיו. 2) דרוש 33% פחת מחשבים ו-15% פחת אלקטרוניקה בטופס י״א (1342).",
    },
    risk: {
      en: "Every single domestic tax invoice > ₪5,000 pre-VAT (from June 1, 2026) MUST carry a valid 9-digit Israel Invoice Allocation Number (`מספר הקצאה`, VAT Law §38(a1)) or the 18% VAT refund is denied.",
      he: "כל חשבונית מס מעל ₪5,000 לפני מע״מ (מ-1.6.2026) חייבת לשאת מספר הקצאה בן 9 ספרות (סעיף 38(א1)) אחרת החזר המע״מ נפסל!",
    },
    statute: "ITO §21 & Depreciation Rules 1941; Israeli VAT Law §§30(a)(5), 38(a1), 41",
    confidence: "high",
    src: ["https://he.wikisource.org/wiki/תקנות_מס_הכנסה_(פחת)", "https://he.wikisource.org/wiki/חוק_מס_ערך_מוסף"],
    inputs: [
      i("computersGross", "ils", 23_600, "Computers/GPUs/Phones (gross ₪)", "מחשבים/GPU/טלפונים (כולל מע״מ)"),
      i("audioGross", "ils", 11_800, "Studio audio gear (gross ₪)", "ציוד אולפן ואודיו (כולל מע״מ)"),
    ],
    calc: (v, c) => {
      const vatRate = c.T.vatRate ?? 0.18;
      const gross = Math.max(0, v.computersGross!) + Math.max(0, v.audioGross!);
      const vatRefund = (gross * vatRate) / (1 + vatRate);
      const depr = (Math.max(0, v.computersGross!) / (1 + vatRate)) * 0.33 + (Math.max(0, v.audioGross!) / (1 + vatRate)) * 0.15;
      const saved = vatRefund + Math.max(0, actualExpenseSaving(c, depr));
      return { now: r0(saved), later: r0(vatRefund + annuity(Math.max(0, actualExpenseSaving(c, depr)), 0.07, 3)) };
    },
  },
  {
    id: "mobile-230-cap",
    cat: "deduction",
    title: {
      en: "Play 9: Mobile Phone >₪230/mo (₪2,760/yr) 100% Marginal Deductibility (Reg. 2B(c)(1) + 66.7% VAT)",
      he: "מהלך 9: טלפון נייד מעל ₪230/חודש — 100% הכרה בכל שקל נוסף (תקנה 2ב(ג)(1) + 66.7% מע״מ)",
    },
    how: {
      en: "1) Pool annual cellular plan + overseas travel eSIMs + 33% smartphone depreciation under Reg. 2B(c)(1): `Deductible = max(0.50 × E_annual, E_annual − 1,380)`. 2) Once `E_annual > ₪2,760/yr` (₪230/mo), the ₪1,380 private disallowance cap is saturated and 100% of every extra shekel is deductible (+ 66.67% VAT for Murshe)!",
      he: "1) אחד חבילת סלולר + eSIM לחו״ל + 33% פחת סמארטפון לנוסחת תקנה 2ב(ג)(1): `max(50%, הוצאה פחות ₪1,380)`. 2) מעל ₪2,760 בשנה (₪230/חודש) תקרת התיאום הפרטי מתמלאת ו-100% מכל שקל נוסף מוכר (+ 66.67% מע״מ למורשה)!",
    },
    risk: {
      en: "Applies strictly to ONE mobile line for the working taxpayer (Reg. 2B(c)(2) bars extra family lines). Invoice must be in your name.",
      he: "חל על קו סלולרי אחד בלבד של העצמאי הפעיל (תקנה 2ב(ג)(2)). החשבונית חייבת להיות על שמך.",
    },
    statute: "Income Tax Regulations (Deduction of Certain Expenses) Reg. 2B(c)(1); VAT Reg. 18(b)(2)",
    confidence: "high",
    src: ["https://he.wikisource.org/wiki/תקנות_מס_הכנסה_(ניכוי_הוצאות_מסויימות)", "https://he.wikisource.org/wiki/תקנות_מס_ערך_מוסף"],
    inputs: [
      i("planAnnual", "ils", 1_200, "Annual cellular & eSIM spend", "חבילת סלולר ו-eSIM בשנה"),
      i("phoneCost", "ils", 6_000, "Smartphone purchase price", "עלות רכישת מכשיר"),
    ],
    calc: (v, c) => {
      const eAnnual = Math.max(0, v.planAnnual!) + Math.max(0, v.phoneCost!) * 0.33;
      const deductible = Math.max(0.5 * eAnnual, eAnnual - 1_380);
      const saved = Math.max(0, actualExpenseSaving(c, deductible));
      return { now: r0(saved), later: r0(annuity(saved, 0.07, 5)) };
    },
  },
  {
    id: "trip-hotel-waiver",
    cat: "trip",
    title: {
      en: "Play 10: Overseas Conference Per-Diem Hotel-Waiver Arbitrage (NAMM <$69 → $171/d; ADC/ADE/Superbooth <$86 → $214/d!)",
      he: "מהלך 10: ארביטראז׳ ויתור קבלת מלון ואש״ל חו״ל מוגדל ($171 בארה״ב / $214 בבריטניה, הולנד וגרמניה!)",
    },
    how: {
      en: "1) In +25% high-cost countries (UK ADC, NL ADE, DE Superbooth, FR, CH, AT, JP), 2026 Reg. 2(2) boosts caps to $456/night hotel and $128/day (with hotel) vs $214/day (NO hotel) receipt-free per-diem ($102 vs $171 in USA). 2) Whenever lodging is < $86/night in UK/NL/DE (or < $69/night in USA), WAIVE the hotel receipt and claim the $214/day ($171 US) receipt-free per-diem!",
      he: "1) במדינות התוספת +25% (בריטניה ADC, הולנד ADE, גרמניה Superbooth, צרפת, שווייץ, אוסטריה, יפן) תקרות 2026 עולות ל-$456 ללילה ו-$128 ליום עם מלון לעומת $214 ליום ללא קבלת מלון ($102 לעומת $171 בארה״ב). 2) כשעלות הלינה מתחת ל-$86 באירופה המוגדלת (או $69 בארה״ב), ותר על קבלת המלון ודרוש $214 ליום ללא קבלות!",
    },
    risk: {
      en: "Requires genuine documented business days (conference pass, session schedule, boarding passes). Separate personal days/companions.",
      he: "מחייב תיעוד ימי עסקים אמיתיים (תג כנס, לוח פגישות וכרטיסי טיסה) והפרדת ימי חופשה פרטיים.",
    },
    statute: "Income Tax Regulations (Deduction of Certain Expenses) Reg. 2(2) (2026 USD Table)",
    confidence: "high",
    src: [
      "https://he.wikisource.org/wiki/תקנות_מס_הכנסה_(ניכוי_הוצאות_מסויימות)",
      "https://hr.technion.ac.il/wp-content/uploads/2026/02/הוצאות-מוכרות-בנסיעה-לחול-2026.pdf",
    ],
    inputs: [
      i("days", "n", 5, "Conference business days", "ימי עסקים בכנס"),
      i("nights", "n", 4, "Nights", "לילות"),
      i("hotelUsd", "usd", 55, "Actual lodging/night ($)", "עלות לינה בפועל ללילה ($)"),
      i("boosted", "n", 1, "+25% country (1=UK/NL/DE, 0=US)", "מדינת +25% (1=אירופה/יפן, 0=ארה״ב)"),
    ],
    calc: (v, c) => {
      if (!c.fx) return null;
      const hi = (v.boosted ?? 1) >= 1;
      const withHotelPd = hi ? 128 : 102;
      const noHotelPd = hi ? 214 : 171;
      const hotelCap = hi ? 456 : 365;
      const nights = Math.max(0, v.nights!);
      const days = Math.max(0, v.days!);
      const lodged = Math.min(days, nights);
      const withHotelUsd = nights * Math.min(Math.max(0, v.hotelUsd!), hotelCap) + lodged * withHotelPd + Math.max(0, days - lodged) * noHotelPd;
      const waiveHotelUsd = days * noHotelPd;
      const bestUsd = Math.max(withHotelUsd, waiveHotelUsd);
      const saved = Math.max(0, actualExpenseSaving(c, bestUsd * c.fx));
      return { now: r0(saved), later: r0(annuity(saved, 0.07, 5)) };
    },
  },
  {
    id: "mobility-ebike-l3",
    cat: "deduction",
    title: {
      en: "Play 11: E-Bike & Business Taxi (100% §17 + 66.7% VAT) vs L3 Scooter (66.7% Purchase VAT) vs Car (0% Purchase VAT)",
      he: "מהלך 11: אופניים חשמליים ומוניות (100% הוצאה + 66.7% מע״מ) מול קטנוע L3 מול רכב פרטי (0% מע״מ רכישה)",
    },
    how: {
      en: "1) Use an E-Bike (15% annual depreciation outside the 1995 Vehicle Regs + 66.67% Murshe VAT) and Gett/Yango/train invoices (100% §17 business trip from home studio) instead of buying a private M1 car (0% purchase VAT under VAT Reg. 14, 45% IT cap). 2) If you need motorized 2-wheelers, Class L3 scooters unlock 66.67% purchase VAT recovery (25% IT).",
      he: "1) השתמש באופניים חשמליים (15% פחת מחוץ לתקנות הרכב + 66.67% מע״מ למורשה) וחשבוניות מוניות/רכבת מנסיעות מהאולפן הביתי (100% מוכר לפי סעיף 17) במקום רכב פרטי (0% מע״מ ברכישה, 45% מס). 2) בקטנוע L3 ניתן לקזז 66.67% ממע״מ הרכישה.",
    },
    risk: {
      en: "If claiming a private M1 car, Vehicle Reg. 6 strictly mandates recording Jan 1 & Dec 31 odometer readings in the annual return or 100% is disallowed.",
      he: "בדרישת הוצאות רכב פרטי, תקנה 6 מחייבת רישום קריאת מונה ב-1.1 וב-31.12 בדוח השנתי — ללא מונה 100% מההוצאה נפסלת.",
    },
    statute: "Vehicle Expense Regs 1995 Regs. 1–6; VAT Regs. 14 & 18(b)(2); ITO §17",
    confidence: "high",
    src: ["https://he.wikisource.org/wiki/תקנות_מס_הכנסה_(ניכוי_הוצאות_רכב)", "https://he.wikisource.org/wiki/תקנות_מס_ערך_מוסף"],
    inputs: [
      i("ebikeGross", "ils", 8_000, "E-Bike purchase (gross ₪)", "רכישת אופניים חשמליים (₪)"),
      i("taxiAnnual", "ils", 4_800, "Annual business taxi/rail (₪)", "מוניות ורכבת עסקיות בשנה (₪)"),
    ],
    calc: (v, c) => {
      const vatRate = c.T.vatRate ?? 0.18;
      const ebikeVat = ((Math.max(0, v.ebikeGross!) * vatRate) / (1 + vatRate)) * (2 / 3);
      const itDed = (Math.max(0, v.ebikeGross!) - ebikeVat) * 0.15 + Math.max(0, v.taxiAnnual!);
      const saved = ebikeVat + Math.max(0, actualExpenseSaving(c, itDed));
      return { now: r0(saved), later: r0(annuity(saved, 0.07, 5)) };
    },
  },
  {
    id: "soldier-kh-shield",
    cat: "wrapper",
    title: {
      en: "Play 12: Max ₪20,566 Forever-0%-CGT Keren Hishtalmut + ₪83,641 Gemel (Blocking Voluntary Pension Lockup Below ₪112,191!)",
      he: "מהלך 12: מקסום ₪20,566 בקרן השתלמות פטורה לנצח + ₪83,641 גמל להשקעה (וחסימת נעילת פנסיה מעבר לחובה מתחת ל-₪112,191!)",
    },
    how: {
      en: "1) Under the 36-month IDF Soldier Shield (4.25 pts = ₪12,342 credit → ₪0 income tax up to ₪112,191!), cap pension strictly at the mandatory floor (max ₪14,044) so you don't lock cash until age 67 for ₪0 credit. 2) Wire the full ₪20,566/yr into an S&P 500 / IRA Keren Hishtalmut before Dec 31 (backdating seniority to Jan 31 and unlocking permanent 0% CGT worth ~₪71k+ over 20 yrs across 3 soldier years!). 3) Park liquid overflow up to ₪83,641/yr in Kupat Gemel LeHashka'a.",
      he: "1) תחת מגן החייל המשוחרר (4.25 נק׳ = ₪0 מס הכנסה עד ₪112,191!), הפקד לפנסיה רק את רצפת החובה (עד ₪14,044) ואל תנעל כסף עד גיל 67 ללא הטבת מס. 2) הפקד ₪20,566 בשנה לקרן השתלמות מחקה S&P 500 / IRA לפני 31.12 (ותק מ-31 בינואר ופטור נצחי מ-25% מס רווחי הון בשווי ~₪71k+!). 3) נתב עודפים נזילים עד ₪83,641 לגמל להשקעה.",
    },
    risk: {
      en: "Never skip the statutory mandatory pension floor (`mandatoryPension`, max ₪14,044) if subject to the Self-Employed Pension Law; Keren Hishtalmut requires an active Osek and Dec 31 settlement.",
      he: "אל תדלג על מינימום פנסיה חובה לעצמאים (מקסימום ₪14,044) למי שחייב; קרן השתלמות מחייבת עוסק פעיל וקליטת כספים עד 31.12.",
    },
    statute: "ITO §§9(16B), 17(5A), 39A, 45A, 47",
    confidence: "high",
    src: [
      "https://www.kolzchut.org.il/he/%D7%A7%D7%A8%D7%9F_%D7%94%D7%A9%D7%AA%D7%9C%D7%9E%D7%95%D7%AA_%D7%9C%D7%A2%D7%95%D7%91%D7%93_%D7%A2%D7%A6%D7%9E%D7%90%D7%99",
      "https://www.kolzchut.org.il/he/%D7%A7%D7%95%D7%A4%D7%AA_%D7%92%D7%9E%D7%9C_%D7%9C%D7%94%D7%A9%D7%A7%D7%A2%D7%94",
      "https://he.wikisource.org/wiki/פקודת_מס_הכנסה",
    ],
    inputs: [
      i("khDeposit", "ils", 20_566, "Annual Keren Hishtalmut deposit", "הפקדה שנתית לקרן השתלמות"),
      i("ret", "pct", 9, "Expected S&P 500 return", "תשואה שנתית צפויה"),
      i("years", "n", 20, "Tax-free compounding years", "שנות צבירה בפטור ממס"),
    ],
    calc: (v, c) => {
      const profit = Math.max(0, (c.base.zair ? c.base.turnover * 0.7 : c.base.turnover - c.base.expenses) + (c.base.foreign ?? 0));
      const dep = Math.min(Math.max(0, v.khDeposit!), 20_566);
      const ded = Math.min(dep, c.T.khPct * Math.min(profit, c.T.khIncomeCap));
      const nowTaxSaved = total(c) - total(c, { deductions: (c.base.deductions ?? 0) + ded });
      const yr1TaxFreeAlpha = dep * (Math.max(0, v.ret!) / 100) * 0.25;
      const cgtShieldLater = grow(dep, Math.max(0, v.ret!) / 100, Math.max(1, v.years!)) * 0.25;
      return { now: r0(nowTaxSaved + yr1TaxFreeAlpha), later: r0(cgtShieldLater) };
    },
  },
  {
    id: "december-flip-1324",
    cat: "timing",
    title: {
      en: "Play 13: Expiring 0%-Bracket December Cash-Timing Flip & Form 1324 (§205A) 5-Year CPI-Linked FTC Carryforward",
      he: "מהלך 13: היפוך תזמון מזומן לדצמבר מול פקיעת מגן החייל + שמירת זיכוי מס זר ל-5 שנים בטופס 1324 (סעיף 205א)",
    },
    how: {
      en: "1) Before soldier points expire after Feb 2028 (dropping your 0%-tax ceiling from ₪112,191 to ₪65,340): if YTD taxable profit < ₪112,191, PULL pending payouts into December at 0% tax; if > ₪112,191, PRE-PAY annual AI/SaaS/cloud bills before Dec 31! 2) Always file Appendix 1324 to lock unabsorbed 10% US royalty WHT into a 5-year CPI-linked carryforward (ITO §205A).",
      he: "1) לפני פקיעת נקודות החייל בפברואר 2028 (ירידת תקרת ה-0% מ-₪112,191 ל-₪65,340): אם הרווח מתחת ל-₪112,191 הקדם משיכות לדצמבר ב-0% מס; אם מעל — הקדם תשלומים שנתיים ל-AI/ענן לפני 31.12! 2) הגש תמיד נספח 1324 לשמירת 10% המס האמריקאי כזיכוי צמוד מדד ל-5 שנים (סעיף 205א).",
    },
    risk: {
      en: "Cash already unconditionally available in Mercury/Stripe counts as received; never backdate invoices. Form 1324 requires retaining US Form 1042-S.",
      he: "כסף שכבר זמין ב-Mercury/Stripe נחשב כהתקבל; אין לתארך חשבוניות לאחור. שמור טופס 1042-S כתימוכין לטופס 1324.",
    },
    statute: "ITO §§39A, 47A, 204, 205A (5-Year CPI-Linked FTC Carryforward)",
    confidence: "high",
    src: ["https://he.wikisource.org/wiki/פקודת_מס_הכנסה", "https://www.irs.gov/pub/irs-trty/israel.pdf"],
    inputs: [
      i("payoutPull", "ils", 25_000, "Payouts pulled / expenses shifted", "משיכות מוקדמות / הוצאות מתוזמנות"),
      i("futureRate", "pct", 14, "Post-shield marginal tax %", "מס שולי לאחר פקיעת נקודות %"),
      i("unabsorbedFtc", "ils", 1_500, "Unabsorbed 10% US WHT (₪)", "מס אמריקאי 10% לא מנוצל השנה (₪)"),
    ],
    calc: (v, c) => {
      const zeroCap = zeroTaxIncomeCeilingIl(c.base.points * c.T.point, c.T.brackets);
      const curPlan = ilPlan(c.base, c.T);
      const room = Math.max(0, zeroCap - curPlan.taxable);
      const timingGain =
        room > 0
          ? Math.min(Math.max(0, v.payoutPull!), room) * (Math.max(0, v.futureRate!) / 100)
          : Math.max(0, actualExpenseSaving(c, Math.max(0, v.payoutPull!)));
      const ftcBanked = Math.max(0, v.unabsorbedFtc!);
      return { now: r0(timingGain + ftcBanked), later: r0(ftcBanked * 1.12 + timingGain) };
    },
  },
  {
    id: "tnufa-preferred-tech-ltd",
    cat: "entity",
    title: {
      en: "Play 14: IIA Tnufa 80% Solo Grant (Up to ₪200,000) + ~$100.9k Israeli 12% Preferred Tech Ltd (Blocking US C-Corp IRC §174 Trap!)",
      he: "מהלך 14: מענק תנופה ליזם יחיד (80% עד ₪200,000) + חברה טכנולוגית מועדפת ב-12% מעל ~$100.9k (וחסימת US C-Corp IRC §174!)",
    },
    how: {
      en: "1) Apply as a solo Israeli individual (no Ltd required!) to Israel Innovation Authority Tnufa (Track 7A) for an 80% non-dilutive R&D grant up to ₪200,000 (on a ₪250k DSP/AI prototype budget). 2) Keep US LLC Disregarded until profit crosses ~₪363k (~$100.9k), then switch to an Israeli Preferred Technological Enterprise Ltd (12% corp + 20% div). 3) NEVER elect US C-Corp (blocks 15-year IRC §174 foreign R&D amortization trap!).",
      he: "1) הגש בקשה כיזם יחיד (ללא חברה בע״מ!) למסלול תנופה ברשות החדשנות למענק מו״פ של 80% עד ₪200,000 ללא דילול. 2) הישאר עם LLC שקופה עד רווח של ~₪363k (~$100.9k), ומעליו עבור לחברה ישראלית כמפעל טכנולוגי מועדף (12% מס חברות + 20% דיבידנד). 3) אל תבחר ב-US C-Corp (מונע מלכודת 15 שנות הפחתת מו״פ זר לפי IRC §174!).",
    },
    risk: {
      en: "HARD IIA IP GUARDRAIL: Any DSP/software IP funded by IIA Tnufa MUST remain owned in Israel — NEVER assign IIA-funded IP to your US LLC without prior IIA approval & buyout! mandatory pension/audit rules apply on Ltd.",
      he: "כלל ברזל לקניין רוחני: ידע ו-IP שפותחו במימון רשות החדשנות חייבים להישאר בבעלות ישראלית — אסור להמחותם ל-LLC האמריקאית ללא אישור ופדיון מול רשות החדשנות!",
    },
    statute: "IIA Track 7A (Tnufa); Capital Investments Law §51 (12% Preferred Tech); IRC §174",
    confidence: "high",
    src: [
      "https://innovationisrael.org.il/en/programs/ideation-tnufa-incentive-program/",
      "https://he.wikisource.org/wiki/%D7%97%D7%95%D7%A7_%D7%9C%D7%A2%D7%99%D7%93%D7%95%D7%93_%D7%94%D7%A9%D7%A7%D7%A2%D7%95%D7%AA_%D7%94%D7%95%D7%9F",
      "https://www.law.cornell.edu/uscode/text/26/174",
    ],
    inputs: [
      i("rdBudget", "ils", 250_000, "Eligible Tnufa R&D budget", "תקציב מו״פ לתנופה (עד ₪250k)"),
      i("ilRdUsd", "usd", 60_000, "Israeli R&D protected from §174", "מו״פ בישראל המוגן ממלכודת §174"),
    ],
    calc: (v, c) => {
      if (!c.fx) return null;
      const grantIls = Math.min(250_000, Math.max(0, v.rdBudget!)) * 0.8;
      // Avoided Year-1 IRC §174 phantom US C-Corp tax (29/30 disallowed * 21% US corporate tax)
      const avoided174TaxIls = Math.max(0, v.ilRdUsd!) * (29 / 30) * 0.21 * c.fx;
      return { now: r0(avoided174TaxIls), later: r0(grantIls + avoided174TaxIls) };
    },
  },
];

/** Run one move with its defaults overridden by `v`. */
export function runMove(m: Move, v: Record<string, number>, c: MoveCtx): MoveResult | null {
  const vals = Object.fromEntries(m.inputs.map((x) => [x.key, Number.isFinite(v[x.key]) ? v[x.key]! : x.def]));
  return m.calc(vals, c);
}

/** Run a move and return normalized `annualGainIls` + `longTermCompoundedGainIls` alongside `{ now, later, deferred }`. */
export function evaluateMoveGain(m: Move, v: Record<string, number>, c: MoveCtx, horizonYears = 5): MoveEvaluatedResult | null {
  const res = runMove(m, v, c);
  if (!res) return null;
  const annualGainIls = res.now;
  const longTermCompoundedGainIls = res.later ?? r0(annuity(Math.max(0, res.now), 0.07, horizonYears));
  return {
    ...res,
    annualGainIls,
    longTermCompoundedGainIls,
  };
}
