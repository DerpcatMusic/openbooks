// Israeli credit card CSV/TSV exports (Isracard, Max, Cal / Visa Cal, Amex Israel).
// Zero-breakage fallback when bank website scrapers hit Cloudflare/Radware/CAPTCHA blocks.
// Account names match core/src/ledger.ts ISSUERS so monthly bank card-bill debits auto-reconcile to transfer:internal.
import type { StatementCheck, StatementRow } from "@openbooks/schema";
import { pyRound } from "@openbooks/core";
import { pyFloatStr } from "../uid.ts";
import { csvDate, csvDecode, csvTable, money, squash } from "./csv.ts";
import type { ReaderFile, ReaderOut } from "./onezero.ts";

type Issuer = { id: "isracard" | "max" | "cal" | "amex"; label: string; re: RegExp };

// Check Amex before Isracard: Israeli Amex statements are exported from Isracard Group's portal and often mention both.
const ISSUERS: readonly Issuer[] = [
  { id: "amex", label: "Amex", re: /אמריקן אקספרס|american express|\bamex\b/i },
  { id: "isracard", label: "Isracard", re: /ישראכרט|isracard/i },
  { id: "max", label: "Max", re: /מקס איט|\bmax\b|לאומי ?קארד|leumi ?card/i },
  { id: "cal", label: "Visa Cal", re: /כרטיסי אשראי לישראל|ויזה כאל|visa ?cal|\bcal\b|כ\.?א\.?ל/i },
];

const CUR_MAP: Record<string, string> = { "₪": "ILS", 'ש"ח': "ILS", "ש״ח": "ILS", שח: "ILS", NIS: "ILS", $: "USD", "€": "EUR", "£": "GBP" };
const BIDI = /[\u200E\u200F\u202A-\u202E\u2066-\u2069]/g;
const clean = (s: string) => squash(s.replace(BIDI, ""));

const DATE_H = /^(תאריך (?:ה)?עסקה|תאריך רכישה|תאריך|transaction date|purchase date)$/i;
const BILL_DATE_H = /^(תאריך חיוב|מועד חיוב|billing date|charge date)$/i;
const DESC_H = /^(שם בית העסק|שם בית עסק|בית עסק|merchant|business name)$/i;
const CHARGE_H = /^(?:סכום חיוב|סכום לחיוב|סכום חיוב בש["״]ח|סכום החיוב|charge amount|billing amount)(?:\s*\(?(?:₪|ש["״]ח|ILS)\)?)?$/i;
const ORIG_H = /^(?:סכום עסקה|סכום העסקה|סכום מקורי|transaction amount|original amount)(?:\s*\(?(?:₪|ש["״]ח|ILS)\)?)?$/i;
const CUR_H = /^(מטבע עסקה|מטבע מקור|מטבע|currency|original currency)$/i;
const BILL_CUR_H = /^(מטבע (?:ה)?חיוב|billing currency|charge currency)$/i;
const MEMO_H = /^(פירוט נוסף|הערות|סוג עסקה|ענף|קטגוריה|notes|details|category)$/i;
const CARD_H = /^(4 ספרות אחרונות|מספר כרטיס|כרטיס|card|last 4)$/i;
const SUMMARY_RE = /^(סה["״]כ|סך הכל|סהכ|total)(?!\p{L})/iu;
const INST_RE = /(?:תשלום\s*(\d+)\s*(?:מתוך\s+|מ-?\s*)(\d+)|installment\s*(\d+)\s*\/\s*(\d+))/i;

function isoCur(raw: string): string | undefined {
  const s = clean(raw).toUpperCase();
  if (!s) return undefined;
  return CUR_MAP[s] ?? CUR_MAP[clean(raw)] ?? (/^[A-Z]{3}$/.test(s) ? s : undefined);
}

function detectIssuer(filename: string, preamble: string): Issuer {
  const hay = `${filename}\n${preamble}`;
  for (const i of ISSUERS) if (i.re.test(hay)) return i;
  return ISSUERS.find((i) => i.id === "isracard")!;
}

function extractLast4(preamble: string, filename: string): string {
  // High-confidence masked/ending markers first (never match BIN prefixes like 4580-1234-...)
  const masked = /(?:מסתיים ב|••••|\*{2,4}|x{2,4})\D{0,6}(\d{4})(?!-\d)\b/i;
  const hit = masked.exec(preamble)?.[1] ?? masked.exec(filename)?.[1];
  if (hit) return hit;
  // Generic card marker: reject years (19xx/20xx) and unmasked BIN prefixes (dddd-dddd)
  const generic = /(?:כרטיס|\bcard\b)[\s:_-]{1,6}(\d{4})(?!-\d)\b/i;
  for (const s of [preamble, filename]) {
    const m = generic.exec(s)?.[1];
    if (m && !/^(?:19|20)\d{2}$/.test(m)) return m;
  }
  return "";
}

interface Cols {
  date: number;
  billDate: number;
  billCur: number;
  desc: number;
  charge: number;
  orig: number;
  cur: number;
  memo: number[];
  card: number;
}

/** The columns of a header row, or null when the row is not one. */
function colsOf(row: readonly string[]): Cols | null {
  const cells = row.map(clean),
    at = (re: RegExp) => cells.findIndex((c) => re.test(c));
  const date = at(DATE_H),
    desc = at(DESC_H),
    charge = at(CHARGE_H);
  if (date < 0 || desc < 0 || charge < 0) return null;
  const memo = cells.flatMap((c, i) => (MEMO_H.test(c) ? [i] : []));
  return { date, desc, charge, memo, billDate: at(BILL_DATE_H), billCur: at(BILL_CUR_H), orig: at(ORIG_H), cur: at(CUR_H), card: at(CARD_H) };
}
const day = (s: string) => csvDate(s, /^\d{4}/.test(s) ? "YYYY-MM-DD" : "DD/MM/YYYY");

/**
 * Parses an Israeli credit card CSV/TSV export (Isracard, Max, Cal, Amex).
 * Returns null if the file does not carry Israeli credit-card statement headers so other readers can handle it.
 */
export function ilCardCsv(file: ReaderFile): ReaderOut | null {
  const text = file.text ?? csvDecode(file.bytes);
  const [table] = csvTable(text);
  const headerRow = table.findIndex((r, i) => i < 30 && colsOf(r));
  if (headerRow < 0) return null;
  let cols = colsOf(table[headerRow]!)!;

  const preamble = table
    .slice(0, headerRow)
    .map((r) => r.join(" "))
    .join("\n");
  const issuer = detectIssuer(file.name, preamble);
  const preambleLast4 = extractLast4(preamble, file.name);

  const out: StatementRow[] = [];
  const totals: number[] = [];
  const dupes = new Map<string, number>();

  for (let r = headerRow + 1; r < table.length; r++) {
    const row = table[r]!;
    const next = colsOf(row); // purchases abroad come as a second table with its own columns
    if (next) {
      cols = next;
      continue;
    }
    const rawDesc = clean(row[cols.desc] ?? "");
    const rawDate = clean(row[cols.date] ?? "");
    const txnDate = day(rawDate);
    if (!txnDate) {
      const total = row.some((c) => SUMMARY_RE.test(clean(c))) ? money(clean(row[cols.charge] ?? "")) : null;
      if (total !== null) totals.push(pyRound(-total));
      continue;
    }
    if (!rawDesc) continue;

    const rawCharge = clean(row[cols.charge] ?? "");
    const parsedCharge = money(rawCharge);
    if (parsedCharge === null || parsedCharge === 0) continue;

    // Israeli card statements list charges as positive numbers and credits/refunds as negative;
    // OpenBooks represents card spending as negative amounts (matching scraper.ts).
    const amount = pyRound(-parsedCharge);

    const memoParts = cols.memo.map((idx) => clean(row[idx] ?? "")).filter(Boolean);
    const instMatch = INST_RE.exec(memoParts.join(" "));
    const instNum = instMatch ? (instMatch[1] ?? instMatch[3] ?? "") : "";
    const instTotal = instMatch ? (instMatch[2] ?? instMatch[4] ?? "") : "";
    const billDate = cols.billDate >= 0 ? day(clean(row[cols.billDate] ?? "")) : null;
    const date = instNum && billDate ? billDate : txnDate;

    const memoOut: string[] = [];
    for (const part of memoParts) {
      if (instMatch && INST_RE.test(part)) continue;
      memoOut.push(part);
    }
    if (instNum && instTotal) memoOut.push(`installment ${instNum}/${instTotal}`);

    const origAmt = cols.orig >= 0 ? money(clean(row[cols.orig] ?? "")) : null;
    const origCur = cols.cur >= 0 ? isoCur(row[cols.cur] ?? "") : undefined;
    if (origAmt !== null && origCur && origCur !== "ILS") {
      memoOut.push(`${pyFloatStr(pyRound(-origAmt))} ${origCur}`);
    }

    const rowCard =
      cols.card >= 0
        ? clean(row[cols.card] ?? "")
            .replace(/\D/g, "")
            .slice(-4)
        : "";
    const last4 = rowCard.length === 4 ? rowCard : preambleLast4;
    const account = last4 ? `${issuer.label} ••${last4}` : issuer.label;

    const currency = (cols.billCur >= 0 && isoCur(row[cols.billCur] ?? "")) || "ILS"; // always said: the books may be in another
    const dk = `${account}|${currency}|${date}|${pyFloatStr(amount)}|${rawDesc}|${instNum}`;
    const n = (dupes.get(dk) ?? -1) + 1;
    dupes.set(dk, n);

    out.push({
      currency,
      date,
      amount,
      desc: rawDesc,
      memo: memoOut.join(" "),
      source: `card-csv:${issuer.id}`,
      account,
      file: file.name,
      page: r + 1,
      key: `${dk}|${n}`,
    });
  }

  if (!out.length) return null;

  const dates = out.map((x) => x.date).sort();
  const parsed = pyRound(out.reduce((s, x) => s + x.amount, 0));
  // the file's own total proves the rows; several totals (one per table or billing day) prove nothing on their own
  const checks: StatementCheck[] =
    totals.length === 1 && out.every((x) => x.currency === "ILS")
      ? [{ file: file.name, label: `${issuer.label} CSV`, period: [dates[0]!, dates.at(-1)!], parsed, total: totals[0]! }]
      : [];
  return { rows: out, checks };
}
