// One Zero: the "פירוט תנועות שקליות" PDF (via pdftotext, = books.py onezero) and the live-sync JSON (= books.py onezero_json).
// Also the small Python-compat helpers the Israeli readers share (bit.ts, scraper.ts).
import type { EntityMeta, StatementCheck, StatementRow } from "@openbooks/schema";
import { pyRound } from "@openbooks/core";
import { intAmount, parseJson, pyFloatStr, uidAmount } from "../uid.ts";
import { pyFloat as csvPyFloat, pyStrip } from "./csv.ts";
import { extractTextLink, structuredUetr } from "./ref-extract.ts";
import { localDay } from "./scraper.ts";

export { pyStrip };

export type ReaderFile = { name: string; bytes: Uint8Array; text?: string };
export type ReaderOut = { rows: StatementRow[]; checks: StatementCheck[] };

/** Python's str.isspace() set: `\s` in its `re`, and what str.split()/str.strip() cut on (JS `\s` differs: \x1c-\x1f, \x85, the BOM). */
export const PYWS = "\\t\\n\\v\\f\\r\\x1c-\\x1f \\x85\\xa0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000";
const wsRun = new RegExp(`[${PYWS}]+`);
const BIDI = /[\u200E\u200F\u202A-\u202E\u2066-\u2069]/g;
const stripBidi = (s: string) => s.replace(BIDI, "");
/** " ".join(s.split()) */
export const pyWords = (s: string): string => s.split(wsRun).filter(Boolean).join(" ");

/** Python float(s) for a str: throws where Python raises ValueError (JS Number("") would be 0, Number("0x1") 1). */
export function pyFloat(s: string): number {
  const v = csvPyFloat(s);
  if (v === null) throw new Error(`could not convert string to float: '${s}'`);
  return v;
}
/** books.py num(): "1,234.50" → 1234.5 */
export const num = (s: string): number => pyFloat(s.replaceAll(",", ""));

/** Strict UTF-8 (Python read_text()); a BOM is kept, so JSON with one fails as it does in json.loads. */
export const utf8 = (b: Uint8Array, stripBom = false): string => new TextDecoder("utf-8", { fatal: true, ignoreBOM: !stripBom }).decode(b);

/**
 * A JSON statement, parsed with uid.ts's parseJson (so read()'s uidAmount knows integer literals once a reader calls intAmount),
 * plus `isInt(holder, key)`: was holder[key] an integer literal? (Python str(12) is "12", str(12.0) "12.0".)
 */
export function parseStatementJson(file: ReaderFile): { data: any; isInt: (holder: object, key: string) => boolean } {
  const data = parseJson(file.text ?? utf8(file.bytes));
  // ponytail: probes uid.ts's literal map through intAmount/uidAmount; a direct export from uid.ts would be cleaner
  const isInt = (h: object, k: string) => uidAmount(intAmount({ amount: NaN } as StatementRow, h, k)) !== "nan";
  return { data, isInt };
}

/** Python str(v) for a JSON value (f-strings, str()). */
export const pyS = (v: unknown, isInt = false): string =>
  v === null || v === undefined
    ? "None"
    : v === true
      ? "True"
      : v === false
        ? "False"
        : typeof v === "number"
          ? isInt
            ? String(v)
            : pyFloatStr(v)
          : String(v as string); // ponytail: lists/dicts would print Python-style; statements never put them here

// ---------- PDF ----------
/** `pdftotext -layout <pdf> -` as books.py runs it (check=True, text=True: UTF-8, universal newlines). */
export function pdftotext(bytes: Uint8Array): string {
  // looked up here, not imported: the browser build (apps/web/src/lib/local) bundles the readers and has no child processes
  const cp = (globalThis as { process?: { getBuiltinModule?: (id: string) => typeof import("node:child_process") } }).process?.getBuiltinModule?.(
    "node:child_process",
  );
  if (!cp) throw new Error("pdftotext isn't available here");
  const p = cp.spawnSync("pdftotext", ["-layout", "-", "-"], { input: bytes, maxBuffer: 1 << 30 });
  if (p.error) throw p.error;
  if (p.status !== 0) throw new Error(`pdftotext exited ${p.status}: ${p.stderr.toString()}`);
  return utf8(p.stdout, true).replace(/\r\n?/g, "\n");
}

const AMT = new RegExp(`([\\d,]+(?:\\.\\d+)?)[${PYWS}]*ש”ח`, "g");
const DATE = /(\d\d)\/(\d\d)\/(\d{4})/g;
const PERIOD = new RegExp(`\\d\\d/\\d\\d/\\d{4}[${PYWS}]*-[${PYWS}]*\\d\\d/`);
const iso = (m: RegExpMatchArray) => `${m[3]}-${m[2]}-${m[1]}`;
const amts = (l: string) => [...l.matchAll(AMT)].map((m) => m[1]!);
const dates = (l: string) => [...l.matchAll(DATE)].map(iso);

/** One Zero PDF → credits (with page numbers), reconciled against the PDF's own total. `file.text` = pdftotext output if the caller already ran it. */
export function onezeroPdf(file: ReaderFile): ReaderOut {
  const text = stripBidi(file.text ?? pdftotext(file.bytes));
  const lines = text.split("\n"); // not a line-break split that would eat the \f page breaks
  const rows: StatementRow[] = [];
  let page = 1;
  lines.forEach((l, i) => {
    page += l.split("\f").length - 1;
    const a = amts(l),
      d = dates(l);
    if (a.length === 3 && d.length === 2 && num(a[1]!)) {
      // a description cell wraps around the amounts line; its lines read bottom-up
      if (i + 1 >= lines.length) throw new Error("list index out of range");
      const mid = l.replace(AMT, "").replace(DATE, "");
      const desc = pyWords(`${lines[i + 1]} ${mid} ${lines.at(i - 1)}`.replaceAll("\f", "")); // lines[-1] for i = 0, as in Python
      rows.push({ date: d[1]!, amount: num(a[1]!), desc, source: "bank", account: "One Zero", file: file.name, page, key: a[0]! });
    }
  });
  const totalLine = lines.find((l) => l.includes("סך כל הזיכויים"));
  const t = totalLine === undefined ? null : new RegExp(AMT.source).exec(totalLine);
  if (!t) throw new Error("One Zero PDF without a credits total");
  const periodLine = lines.find((l) => PERIOD.test(l));
  if (periodLine === undefined) throw new Error("One Zero PDF without a period");
  // Python keeps every date on that line; normally exactly the two ends
  const period = dates(periodLine) as unknown as [string, string];
  const parsed = pyRound(rows.reduce((s, r) => s + r.amount, 0));
  return { rows, checks: [{ file: file.name, label: "One Zero statement", period, parsed, total: num(t[1]!) }] };
}

// ---------- sync JSON ----------
/**
 * One Zero live sync (connectors). PDFs already cover their periods, so only what's after the latest PDF counts;
 * credits only unless meta.import is "all". chargedAmount is taken straight from JSON: intAmount makes an integer literal hash as "300", not "300.0".
 */
export function onezeroJson(file: ReaderFile, ctx: { meta: EntityMeta; siblingPdfPeriods: () => (readonly [string, string])[] }): ReaderOut {
  const { data, isInt } = parseStatementJson(file);
  const cut = ctx.siblingPdfPeriods().reduce((m, p) => (p[1] > m ? p[1] : m), "");
  const rows: StatementRow[] = [];
  const checks: StatementCheck[] = [];
  for (const a of data.accounts) {
    const allTxns = (a.txns ?? []).filter((t: { status?: string }) => t.status !== "pending");
    const dupes = new Map<string, number>();
    for (const t of allTxns) {
      const date: string = localDay(t.date),
        amt: number = t.chargedAmount;
      // PDFs only import credits (never debits), so keep credits strictly after `cut` and all debits when `import === "all"`.
      if ((amt > 0 && date > cut) || (amt < 0 && ctx.meta.import === "all")) {
        const desc: string = stripBidi(t.description ?? "");
        const memo: string = typeof t.memo === "string" ? stripBidi(t.memo).trim() : "";
        const rawObj = t.rawTransaction && typeof t.rawTransaction === "object" ? (t.rawTransaction as Record<string, unknown>) : null;
        const rawUetr = structuredUetr(t.uetr) ?? structuredUetr(rawObj?.uetr);
        const textLink = extractTextLink(desc, memo);
        const link = textLink || rawUetr ? { ...textLink, ...(rawUetr && !textLink?.uetr ? { uetr: rawUetr } : {}) } : undefined;
        let k = "identifier" in t && t.identifier !== null && t.identifier !== undefined ? pyS(t.identifier, isInt(t, "identifier")) : "";
        if (!k) {
          const dk = `${date}|${pyFloatStr(amt)}|${desc}`,
            n = (dupes.get(dk) ?? -1) + 1;
          dupes.set(dk, n);
          k = `${dk}|${n}`;
        }
        const r: StatementRow = {
          date,
          amount: amt,
          desc,
          ...(memo ? { memo } : {}),
          source: "bank",
          account: "One Zero",
          file: file.name,
          page: rows.length + 1,
          key: k,
          ...(link ? { link } : {}),
        };
        rows.push(intAmount(r, t, "chargedAmount"));
      }
    }
    // When full-bank import ("all") is enabled and One Zero returned a live balance, emit a balance anchor
    // summing every row of the account (including PDF-covered rows <= cut) so it matches a.balance without drift.
    if (ctx.meta.import === "all" && typeof a.balance === "number" && Number.isFinite(a.balance) && allTxns.length > 0) {
      const allDates = allTxns.map((t: { date: string }) => localDay(t.date)).sort();
      const allParsed = pyRound(allTxns.reduce((s: number, t: { chargedAmount: number }) => s + t.chargedAmount, 0));
      checks.push({
        file: file.name,
        label: "One Zero",
        period: [allDates[0]!, allDates.at(-1)!],
        parsed: allParsed,
        total: a.balance,
        balance: true,
      });
    }
  }
  return { rows, checks };
}
