// Tolerant parser for Israeli pension exports ("Har HaKesef" / הר הכסף, Mislaka / מסלקה פנסיונית) in XLSX or CSV,
// plus generic asset CSV exports (name, kind, provider, balance, currency, date).
// Zero external dependencies: reads both uncompressed and deflate-compressed XLSX zips via node:zlib.
import { inflateRawSync } from "node:zlib";
import { ASSET_KINDS, isIsoDate } from "@openbooks/core";
import type { AssetKind } from "@openbooks/schema";
import { csvDecode, csvTable, money } from "./csv.ts";

export interface ParsedAssetRow {
  kind: AssetKind;
  name: string;
  provider?: string;
  currency: string;
  date: string;
  value: number;
  accountNumber?: string;
}

export interface AssetImportResult {
  format: "har-hakesef" | "csv";
  rows: ParsedAssetRow[];
  skipped: number;
  reportDate?: string;
}

// ---------- minimal zero-dependency ZIP / XLSX reader ----------

const xmlAttr = (attrs: string, name: string): string | undefined => new RegExp(`\\b${name}="([^"]*)"`).exec(attrs)?.[1];

const decodeXml = (s: string): string =>
  s
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h: string) => String.fromCodePoint(Number.parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d: string) => String.fromCodePoint(Number.parseInt(d, 10)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");

function readXmlTexts(body: string): string {
  let text = "";
  const re = /<t\b[^>]*>([\s\S]*?)<\/t>/g;
  for (let m; (m = re.exec(body));) text += decodeXml(m[1]!);
  return text;
}

/** Read a ZIP archive into path → UTF-8 text (supports stored method 0 and deflate method 8). */
function unzipEntries(bytes: Uint8Array): Map<string, string> {
  const out = new Map<string, string>();
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const minPos = Math.max(0, bytes.length - 65557);
  let eocd = -1;
  for (let i = bytes.length - 22; i >= minPos; i--) {
    if (v.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) return out;
  const cdOff = v.getUint32(eocd + 16, true);
  const end = Math.min(bytes.length, cdOff + v.getUint32(eocd + 12, true));
  const td = new TextDecoder("utf-8");

  for (let pos = cdOff; pos + 46 <= end && v.getUint32(pos, true) === 0x02014b50;) {
    const method = v.getUint16(pos + 10, true);
    const compSize = v.getUint32(pos + 20, true);
    const nameLen = v.getUint16(pos + 28, true);
    const extraLen = v.getUint16(pos + 30, true);
    const commentLen = v.getUint16(pos + 32, true);
    const localOff = v.getUint32(pos + 42, true);
    const name = td.decode(bytes.subarray(pos + 46, pos + 46 + nameLen));
    pos += 46 + nameLen + extraLen + commentLen;
    if (localOff + 30 > bytes.length || v.getUint32(localOff, true) !== 0x04034b50) continue;
    const dataStart = localOff + 30 + v.getUint16(localOff + 26, true) + v.getUint16(localOff + 28, true);
    if (dataStart + compSize > bytes.length) continue;
    const raw = bytes.subarray(dataStart, dataStart + compSize);
    if (method === 0) out.set(name, td.decode(raw));
    else if (method === 8) {
      try {
        out.set(name, td.decode(inflateRawSync(raw)));
      } catch {
        /* ignore corrupt entry */
      }
    }
  }
  return out;
}

/** Convert Excel column letters (A=0, B=1, ..., Z=25, AA=26) to 0-based index. */
function colIndexFromRef(ref: string): number {
  const letters = ref.replace(/\d+$/, "").toUpperCase();
  let n = 0;
  for (let i = 0; i < letters.length; i++) n = n * 26 + (letters.charCodeAt(i) - 64);
  return Math.max(0, n - 1);
}

/** Convert Excel serial date (days since 1899-12-30) to YYYY-MM-DD. */
function excelSerialToIso(serial: number): string | null {
  if (!Number.isFinite(serial) || serial < 1 || serial > 2958465) return null;
  const iso = new Date(Date.UTC(1899, 11, 30) + Math.floor(serial) * 86400000).toISOString().slice(0, 10);
  return isIsoDate(iso) ? iso : null;
}

function parseSharedStrings(xml: string | undefined): string[] {
  if (!xml) return [];
  const out: string[] = [];
  const re = /<si\b[^>]*>([\s\S]*?)<\/si>/g;
  for (let m; (m = re.exec(xml));) out.push(readXmlTexts(m[1]!));
  return out;
}

/** Identify cellXf style indexes in `xl/styles.xml` that format numbers as dates. */
function parseDateStyleIndexes(xml: string | undefined): Set<number> {
  const out = new Set<number>();
  if (!xml) return out;
  const customDateFmts = new Set<number>();
  const nfRe = /<numFmt\b([^>]*)\/?>/g;
  for (let m; (m = nfRe.exec(xml));) {
    const id = xmlAttr(m[1]!, "numFmtId"),
      rawCode = xmlAttr(m[1]!, "formatCode");
    if (!id || !rawCode) continue;
    const code = decodeXml(rawCode)
      .replace(/"[^"]*"|\[[^\]]*\]/g, "")
      .toLowerCase();
    if (/[ymd]/.test(code) && !/[#0]/.test(code)) customDateFmts.add(Number(id));
  }
  const xfs = /<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/.exec(xml)?.[1];
  if (!xfs) return out;
  const xfRe = /<xf\b([^>]*?)(?:\/>|>[\s\S]*?<\/xf>)/g;
  let idx = 0;
  for (let m; (m = xfRe.exec(xfs)); idx++) {
    const id = Number(xmlAttr(m[1]!, "numFmtId") ?? "-1");
    if ((id >= 14 && id <= 22) || (id >= 45 && id <= 47) || customDateFmts.has(id)) out.add(idx);
  }
  return out;
}

/** Read all worksheets in an XLSX archive as 2D string grids. */
export function readXlsxSheets(bytes: Uint8Array): string[][][] {
  const entries = unzipEntries(bytes);
  if (!entries.size) return [];
  const shared = parseSharedStrings(entries.get("xl/sharedStrings.xml"));
  const dateStyles = parseDateStyleIndexes(entries.get("xl/styles.xml"));

  const relTargets = new Map<string, string>();
  const relsXml = entries.get("xl/_rels/workbook.xml.rels");
  if (relsXml) {
    const relRe = /<Relationship\b([^>]*)\/?>/g;
    for (let m; (m = relRe.exec(relsXml));) {
      const id = xmlAttr(m[1]!, "Id"),
        target = xmlAttr(m[1]!, "Target");
      if (id && target) relTargets.set(id, target.startsWith("/") ? target.slice(1) : target.startsWith("xl/") ? target : `xl/${target}`);
    }
  }
  const sheetPaths: string[] = [];
  const wbXml = entries.get("xl/workbook.xml");
  if (wbXml) {
    const shRe = /<sheet\b([^>]*)\/?>/g;
    for (let m; (m = shRe.exec(wbXml));) {
      const target = relTargets.get(xmlAttr(m[1]!, "r:id") ?? "");
      if (target && entries.has(target)) sheetPaths.push(target);
    }
  }
  if (!sheetPaths.length) sheetPaths.push(...[...entries.keys()].filter((k) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(k)).sort());

  const sheets: string[][][] = [];
  for (const path of sheetPaths) {
    const xml = entries.get(path);
    if (!xml) continue;
    const rows: string[][] = [];
    const rowRe = /<row\b[^>]*>([\s\S]*?)<\/row>/g;
    for (let rm; (rm = rowRe.exec(xml));) {
      const row: string[] = [];
      let nextCol = 0;
      const cellRe = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g;
      for (let cm; (cm = cellRe.exec(rm[1]!));) {
        const attrs = cm[1]!,
          body = cm[2] ?? "";
        const ref = xmlAttr(attrs, "r");
        const colIdx = ref && /^[A-Za-z]+\d+$/.test(ref) ? colIndexFromRef(ref) : nextCol;
        nextCol = colIdx + 1;
        while (row.length <= colIdx) row.push("");

        const type = xmlAttr(attrs, "t") ?? "";
        const styleId = Number(xmlAttr(attrs, "s") ?? "-1");
        let text = "";
        if (type === "inlineStr") text = readXmlTexts(body);
        else {
          const vm = /<v\b[^>]*>([\s\S]*?)<\/v>/.exec(body);
          const rawVal = vm ? decodeXml(vm[1]!) : "";
          text =
            type === "s" ? (shared[Number(rawVal)] ?? "") : rawVal && !type && dateStyles.has(styleId) ? (excelSerialToIso(Number(rawVal)) ?? rawVal) : rawVal;
        }
        row[colIdx] = text.trim();
      }
      if (row.some(Boolean)) rows.push(row);
    }
    if (rows.length) sheets.push(rows);
  }
  return sheets;
}

// ---------- column / value / date / kind matching ----------

const isZip = (b: Uint8Array) => b.length >= 4 && b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04;
const isHebrewText = (s: string) => /[\u0590-\u05ff]/.test(s);
const cleanHeader = (s: string) =>
  s
    .replace(/[\u200e\u200f\u202a-\u202e\ufeff]/g, "")
    .replace(/["״”'׳`]/g, "")
    .replace(/[()[\]:_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();

const PRODUCT_TYPE_HEADERS = [
  "סוג מוצר",
  "סוג קופה",
  "סוג חשבון",
  "סוג נכס",
  "סוג תוכנית",
  "סוג תכנית",
  "סוג",
  "product type",
  "asset kind",
  "asset type",
  "kind",
  "type",
  "wrapper",
  "category",
];
const NAME_HEADERS = [
  "שם מוצר",
  "שם קופה",
  "שם הקופה",
  "שם תוכנית",
  "שם התוכנית",
  "שם תכנית",
  "שם מסלול",
  "מסלול",
  "שם נכס",
  "שם חשבון",
  "מוצר",
  "קופה",
  "תוכנית",
  "תכנית",
  "פוליסה",
  "product name",
  "product",
  "account name",
  "asset name",
  "fund name",
  "fund",
  "plan",
  "name",
  "account",
  "asset",
];
const PROVIDER_HEADERS = [
  "גוף מוסדי",
  "שם גוף מוסדי",
  "חברה מנהלת",
  "שם חברה מנהלת",
  "יצרן",
  "שם יצרן",
  "שם גוף",
  "שם חברה",
  "בית השקעות",
  "חברה",
  "גוף",
  "מוסד",
  "ספק",
  "מנהל",
  "provider",
  "institution",
  "company",
  "manager",
  "custodian",
  "broker",
  "issuer",
];
const BALANCE_HEADERS = [
  "יתרה צבורה",
  "סך צבירה",
  "סהכ צבירה",
  "סהכ יתרה",
  "סך יתרה",
  "יתרה בשח",
  "יתרה בש ח",
  "יתרה כוללת",
  "יתרת חיסכון",
  "יתרת חסכון",
  "שווי נכסים",
  "שווי שוק",
  "יתרה",
  "צבירה",
  "שווי",
  "סכום",
  "ערך",
  "balance",
  "market value",
  "current value",
  "valuation",
  "value",
  "amount",
  "total balance",
  "savings",
  "accumulation",
];
const CURRENCY_HEADERS = ["מטבע", "currency", "ccy", "curr"];
const DATE_HEADERS = [
  "נכון לתאריך",
  "תאריך נכונות",
  "תאריך עדכון",
  "תאריך דוח",
  "תאריך יתרה",
  "תאריך הפקה",
  "תאריך",
  "מועד",
  "valuation date",
  "report date",
  "balance date",
  "as of",
  "as of date",
  "updated",
  "date",
];
const ACCOUNT_NUM_HEADERS = [
  "מספר חשבון",
  "מספר פוליסה",
  "מספר קופה",
  "מספר עמית",
  "מספר אוצר",
  "מס חשבון",
  "מס פוליסה",
  "policy number",
  "account number",
  "fund number",
  "policy",
];
const TOTAL_WORDS = new Set(["סהכ", "סך הכל", "סך הכול", "סיכום", "סה כ", "total", "grand total", "sum", "subtotal"]);

const matchHeader = (cell: string, patterns: readonly string[]) => {
  const c = cleanHeader(cell);
  return !!c && patterns.some((p) => c === p || c.includes(p));
};

function findCol(header: readonly string[], patterns: readonly string[], exclude = new Set<number>()): number {
  for (const exact of [true, false]) {
    for (const p of patterns) {
      const i = header.findIndex((h, idx) => {
        if (exclude.has(idx)) return false;
        const c = cleanHeader(h);
        return exact ? c === p : c.includes(p);
      });
      if (i >= 0) return i;
    }
  }
  return -1;
}

/** Parse a flexible date string (YYYY-MM-DD, DD/MM/YYYY, DD.MM.YYYY, DD-MM-YYYY, MM/YYYY, or Excel serial) into YYYY-MM-DD. */
export function parseAssetDate(raw: string | undefined): string | null {
  const s = (raw ?? "").replace(/[\u200e\u200f]/g, "").trim();
  if (!s) return null;
  if (isIsoDate(s)) return s;
  const iso = /(\d{4})[./-](\d{1,2})[./-](\d{1,2})/.exec(s);
  if (iso) {
    const d = `${iso[1]}-${iso[2]!.padStart(2, "0")}-${iso[3]!.padStart(2, "0")}`;
    if (isIsoDate(d)) return d;
  }
  const dmy = /(\d{1,2})[./-](\d{1,2})[./-](\d{2,4})/.exec(s);
  if (dmy) {
    const y = dmy[3]!.length === 2 ? 2000 + Number(dmy[3]) : Number(dmy[3]);
    const d = `${String(y).padStart(4, "0")}-${dmy[2]!.padStart(2, "0")}-${dmy[1]!.padStart(2, "0")}`;
    if (isIsoDate(d)) return d;
  }
  const my = /^(\d{1,2})[./-](\d{4})$/.exec(s);
  if (my) {
    const m = Number(my[1]),
      y = Number(my[2]);
    if (m >= 1 && m <= 12) {
      const d = `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, "0")}`;
      if (isIsoDate(d)) return d;
    }
  }
  return /^\d{5}(\.\d+)?$/.test(s) ? excelSerialToIso(Number(s)) : null;
}

/** Normalize currency labels (₪, ש"ח, NIS, USD, $, EUR, €, GBP, £) into 3-letter ISO codes. */
export function normalizeCurrency(raw: string | undefined, fallback = "ILS"): string {
  const s = (raw ?? "").replace(/[\u200e\u200f]/g, "").trim();
  if (!s) return fallback;
  const u = s.toUpperCase();
  if (u === "NIS" || u === "ILS" || s.includes("₪") || /ש["״”]ח/.test(s) || s.includes("שקל")) return "ILS";
  if (u === "USD" || s.includes("$") || s.includes("דולר")) return "USD";
  if (u === "EUR" || s.includes("€") || s.includes("אירו") || s.includes("יורו")) return "EUR";
  if (u === "GBP" || s.includes("£") || s.includes("ליש")) return "GBP";
  return /^[A-Z]{3}$/.test(u) ? u : fallback;
}

const KIND_RULES: readonly [AssetKind, readonly string[]][] = [
  ["keren-hishtalmut", ["השתלמות", "hishtalmut"]],
  ["pension", ["פנסיה", "מנהלים", "קצבה", "pension", "annuity"]],
  ["gemel", ["גמל", "פוליסת חיסכון", "פוליסת חסכון", "חיסכון לכל ילד", "חסכון לכל ילד", "gemel", "provident"]],
  ["brokerage", ["ברוקר", "ניירות ערך", "תיק השקעות", "מסחר", "broker", "ira", "401k", "etf", "stocks"]],
  ["crypto", ["קריפטו", "ביטקוין", "crypto", "bitcoin", "ethereum"]],
];

/** Infer AssetKind from explicit kind/type text and product name (Hebrew + English). */
export function inferAssetKind(...texts: (string | undefined)[]): AssetKind {
  const joined = texts
    .filter(Boolean)
    .map((x) => cleanHeader(x!))
    .join(" ");
  if (!joined) return "other";
  for (const t of texts) {
    const c = cleanHeader(t ?? "").replace(/\s+/g, "-");
    if ((ASSET_KINDS as readonly string[]).includes(c)) return c as AssetKind;
  }
  return KIND_RULES.find(([, keys]) => keys.some((k) => joined.includes(k)))?.[0] ?? "other";
}

function parseGrid(grid: readonly (readonly string[])[], defaultDate: string, defaultCurrency: string) {
  let headerIdx = -1;
  let reportDate: string | undefined;
  for (let i = 0; i < Math.min(30, grid.length); i++) {
    const r = grid[i]!;
    if (r.some((c) => matchHeader(c, BALANCE_HEADERS)) && r.some((c) => matchHeader(c, NAME_HEADERS) || matchHeader(c, PRODUCT_TYPE_HEADERS))) {
      headerIdx = i;
      break;
    }
    if (!reportDate) reportDate = r.map(parseAssetDate).find(Boolean) ?? undefined;
  }
  const empty = { rows: [] as ParsedAssetRow[], skipped: 0, ...(reportDate ? { reportDate } : {}), isHarHaKesef: false };
  if (headerIdx < 0) return empty;

  const header = grid[headerIdx]!;
  const used = new Set<number>();
  const take = (patterns: readonly string[]) => {
    const c = findCol(header, patterns, used);
    if (c >= 0) used.add(c);
    return c;
  };
  const balCol = take(BALANCE_HEADERS);
  if (balCol < 0) return empty;
  const kindCol = take(PRODUCT_TYPE_HEADERS),
    nameCol = take(NAME_HEADERS),
    provCol = take(PROVIDER_HEADERS),
    curCol = take(CURRENCY_HEADERS),
    dateCol = take(DATE_HEADERS),
    acctCol = take(ACCOUNT_NUM_HEADERS);

  const isHarHaKesef = header.some(isHebrewText);
  const fallbackCur = isHarHaKesef ? "ILS" : defaultCurrency;
  const rows: ParsedAssetRow[] = [];
  let skipped = 0;

  for (let i = headerIdx + 1; i < grid.length; i++) {
    const r = grid[i]!;
    if (!r.some((c) => c.trim())) continue;
    const cell = (idx: number) => (idx >= 0 && idx < r.length ? (r[idx] ?? "").trim() : "");
    const rawName = cell(nameCol),
      rawKind = cell(kindCol),
      rawProvider = cell(provCol),
      rawBalance = cell(balCol),
      rawAcct = cell(acctCol);
    const firstNonEmpty = r.find((c) => c.trim()) ?? "";
    if ([firstNonEmpty, rawName, rawKind, rawProvider].some((x) => TOTAL_WORDS.has(cleanHeader(x)))) {
      skipped++;
      continue;
    }
    const value = money(rawBalance);
    const name = rawName || (rawKind && rawProvider ? `${rawKind} — ${rawProvider}` : rawKind || rawProvider);
    if (value === null || !Number.isFinite(value) || value < 0 || !name) {
      skipped++;
      continue;
    }
    rows.push({
      kind: inferAssetKind(rawKind, rawName),
      name,
      ...(rawProvider ? { provider: rawProvider } : {}),
      currency: normalizeCurrency(cell(curCol) || rawBalance, fallbackCur),
      date: parseAssetDate(cell(dateCol)) ?? reportDate ?? defaultDate,
      value: Math.round(value * 100) / 100,
      ...(rawAcct ? { accountNumber: rawAcct } : {}),
    });
  }
  return { rows, skipped, ...(reportDate ? { reportDate } : {}), isHarHaKesef };
}

/** Parse an Israeli Har HaKesef (הר הכסף) / Mislaka XLSX or CSV export, or a generic asset CSV. */
export function parseAssetImport(file: { name?: string; bytes: Uint8Array }, opts: { defaultDate?: string; defaultCurrency?: string } = {}): AssetImportResult {
  const defaultDate = opts.defaultDate && isIsoDate(opts.defaultDate) ? opts.defaultDate : new Date().toISOString().slice(0, 10);
  const defaultCurrency = opts.defaultCurrency && /^[A-Z]{3}$/.test(opts.defaultCurrency) ? opts.defaultCurrency : "ILS";
  const grids: string[][][] = isZip(file.bytes) || /\.xlsx$/i.test(file.name ?? "") ? readXlsxSheets(file.bytes) : [csvTable(csvDecode(file.bytes))[0]];
  const rows: ParsedAssetRow[] = [];
  let skipped = 0,
    reportDate: string | undefined,
    isHarHaKesef = false;
  for (const g of grids) {
    const res = parseGrid(g, defaultDate, defaultCurrency);
    rows.push(...res.rows);
    skipped += res.skipped;
    reportDate ??= res.reportDate;
    if (res.isHarHaKesef) isHarHaKesef = true;
  }
  return { format: isHarHaKesef ? "har-hakesef" : "csv", rows, skipped, ...(reportDate ? { reportDate } : {}) };
}
