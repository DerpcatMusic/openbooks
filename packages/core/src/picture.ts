// The money picture: every row of every business sorted into four colours, business in / personal in / business costs / personal
// spending, by category and month. One definition for the Home and Transactions screens and the AI's money_picture tool.
// in − out is always the sum of the rows: a refund shrinks its cost and money going back and forth with a person is netted.
import { group, plOf } from "./reports.ts";

export type MoneySide = "earn" | "gain" | "cost" | "spend";
export const SIDES: readonly MoneySide[] = ["earn", "gain", "cost", "spend"];
export const isIn = (s: MoneySide) => s === "earn" || s === "gain";

export interface PictureRow {
  date: string;
  amount: number;
  category: string;
  desc?: string;
}
/** Names that mean the same thing in different books. Everything else is its own bucket, named after the category. */
const SAME: Readonly<Record<string, string>> = {
  music: "music-royalties",
  hosting: "software",
  "platform-fees": "fees",
  "bank-fees": "fees",
  friends: "people",
  family: "people",
};
const PROFIT: Readonly<Record<string, "earn" | "cost">> = { revenue: "earn", other: "earn", cogs: "cost", expense: "cost" };

/** "earn:<name>" | "cost:<name>" | "own:<name>": the bucket a row belongs to. Uncategorized money in and out stay apart. */
export function pictureBucket(r: Pick<PictureRow, "amount" | "category" | "desc">): string {
  const g = group(r.category),
    p = plOf(r.category);
  if (p === "ask") return r.amount > 0 ? "earn:ask" : "cost:ask";
  const raw = r.category.split(":")[1] || g,
    name = SAME[raw] ?? raw;
  // bank and transfer fees are a cost wherever they were filed
  if (name === "fees" || (g === "own" && raw === "transfer" && /\bfee\b|עמלה|עמלת/i.test(r.desc ?? ""))) return "cost:fees";
  if (g === "equity") return "own:owner";
  if (g === "capital" || g === "exempt") return `own:${name}`;
  return p ? `${PROFIT[p] ?? "cost"}:${name}` : `own:${name}`;
}

export interface PictureBucket {
  id: string;
  side: MoneySide;
  total: number;
  count: number;
  /** Signed total per month, in the picture's month order. */
  months: number[];
  /** The ledger accounts in it, most used first. */
  categories: string[];
}
export interface Picture {
  in: number;
  out: number;
  net: number;
  months: ({ ym: string } & Record<MoneySide, number>)[];
  /** Positive sizes. */
  sides: Record<MoneySide, number>;
  buckets: PictureBucket[];
}
const cents = (n: number) => Math.round(n * 100) / 100 || 0;

/** `months`: "YYYY-MM" in order. Rows outside them are left out. */
export function picture(rows: readonly PictureRow[], months: readonly string[]): Picture {
  const at = new Map(months.map((m, i) => [m, i]));
  const all = new Map<string, PictureBucket & { use: Map<string, number> }>();
  for (const r of rows) {
    const i = at.get(r.date.slice(0, 7));
    if (i === undefined || !r.amount) continue;
    const id = pictureBucket(r);
    let b = all.get(id);
    if (!b) all.set(id, (b = { id, side: "earn", total: 0, count: 0, months: months.map(() => 0), categories: [], use: new Map() }));
    b.total += r.amount;
    b.months[i]! += r.amount;
    b.count++;
    b.use.set(r.category, (b.use.get(r.category) ?? 0) + 1);
  }
  const buckets = [...all.values()].map(({ use, ...b }): PictureBucket => {
    const kind = b.id.split(":")[0];
    const side: MoneySide = kind === "earn" ? "earn" : kind === "cost" ? "cost" : b.total >= 0 ? "gain" : "spend";
    return { ...b, side, total: cents(b.total), months: b.months.map(cents), categories: [...use].sort((x, y) => y[1] - x[1]).map(([c]) => c) };
  });
  buckets.sort((a, b) => SIDES.indexOf(a.side) - SIDES.indexOf(b.side) || Math.abs(b.total) - Math.abs(a.total));
  const signed = (s: MoneySide, i?: number) => buckets.reduce((n, b) => (b.side === s ? n + (i === undefined ? b.total : b.months[i]!) : n), 0);
  const size = (s: MoneySide, i?: number) => cents(isIn(s) ? signed(s, i) : -signed(s, i));
  const sides = Object.fromEntries(SIDES.map((s) => [s, size(s)])) as Record<MoneySide, number>;
  return {
    in: cents(sides.earn + sides.gain),
    out: cents(sides.cost + sides.spend),
    net: cents(sides.earn + sides.gain - sides.cost - sides.spend),
    sides,
    months: months.map((ym, i) => ({ ym, ...(Object.fromEntries(SIDES.map((s) => [s, size(s, i)])) as Record<MoneySide, number>) })),
    buckets,
  };
}

/**
 * Rows that say little one by one: a service that shows up at least `min` times in one month for a tiny part of that month's money
 * (card cashback, transfer fees). Returned per "YYYY-MM|key", so a list can show each as a single line that opens.
 */
export function smallRepeats<T extends PictureRow>(rows: readonly T[], keyOf: (r: T) => string, min = 3, share = 0.02): Map<string, T[]> {
  const volume = new Map<string, number>(),
    groups = new Map<string, T[]>();
  for (const r of rows) {
    const ym = r.date.slice(0, 7),
      key = `${ym}|${keyOf(r)}`;
    volume.set(ym, (volume.get(ym) ?? 0) + Math.abs(r.amount));
    const g = groups.get(key);
    if (g) g.push(r);
    else groups.set(key, [r]);
  }
  return new Map([...groups].filter(([key, g]) => g.length >= min && g.reduce((n, r) => n + Math.abs(r.amount), 0) <= share * volume.get(key.slice(0, 7))!));
}
