// One Zero: the "פירוט תנועות שקליות" PDF (via pdftotext, = books.py onezero) and the live-sync JSON (= books.py onezero_json).
// Also the small Python-compat helpers the Israeli readers share (bit.ts, scraper.ts).
import type { EntityMeta, StatementCheck, StatementRow } from "@openbooks/schema";
import { pyRound } from "@openbooks/core";
import { intAmount, parseJson, pyFloatStr, uidAmount } from "../uid.ts";
import { csvDate, csvDecode, csvTable, money, pyFloat as csvPyFloat, pyStrip, squash } from "./csv.ts";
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
const SIGNED_AMT = new RegExp(`([-−])?([\\d,]+(?:\\.\\d+)?)([-−])?[${PYWS}]*ש[”"״]ח`, "g");
/** A negative balance prints its minus after the cell ("57ש”ח -"). */
const TRAILING_MINUS = /([\d,]+(?:\.\d+)?)(\s*ש[”"״]ח)\s+[-−](?=\s|$)/g;
const DATE = /(\d\d)\/(\d\d)\/(\d{4})/g;
const PERIOD = new RegExp(`\\d\\d/\\d\\d/\\d{4}[${PYWS}]*-[${PYWS}]*\\d\\d/`);
const iso = (m: RegExpMatchArray) => `${m[3]}-${m[2]}-${m[1]}`;
const amts = (l: string) => [...l.matchAll(AMT)].map((m) => m[1]!);
const signedAmts = (l: string) =>
  [...l.matchAll(SIGNED_AMT)].map((m) => ({
    raw: m[2]!,
    signed: m[1] || m[3] ? -num(m[2]!) : num(m[2]!),
  }));
const dates = (l: string) => [...l.matchAll(DATE)].map(iso);

/**
 * One Zero PDF → credits (default, matching books.py) or credits + signed debits when `ctx?.meta?.import === "all"`,
 * reconciled against the PDF's own total. Extracts Wise/SWIFT/OB transfer tokens into `row.link` when present.
 * `file.text` = pdftotext output if the caller already ran it.
 */
export function onezeroPdf(file: ReaderFile, ctx?: { meta?: Partial<EntityMeta> }): ReaderOut {
  const includeAll = ctx?.meta?.import === "all";
  const text = stripBidi(file.text ?? pdftotext(file.bytes));
  const lines = text.split("\n"); // not a line-break split that would eat the \f page breaks
  const rows: StatementRow[] = [];
  const meta: { balBefore: number; balAfter: number }[] = [];
  const keyCounts = new Map<string, number>();
  const columnLayout = lines.some((l) => l.includes("יתרה") && l.includes("זיכויים") && l.includes("חיובים"));
  // Cell layout: pdftotext centres a wrapped description vertically on the amounts line. A 2-line cell leaves the amounts line
  // empty and puts one line above and one below; a 1-line cell sits on the amounts line; a 3-line cell has text above, on and below.
  const isAmtRow = lines.map((l) => columnLayout && signedAmts(l).length >= 2 && dates(l).length === 2);
  const hasMidText = lines.map(
    (l, j) =>
      isAmtRow[j]! &&
      /\p{L}{2,}/u.test(
        l
          .replace(SIGNED_AMT, "")
          .replace(DATE, "")
          .replace(/OneS|117-/g, ""),
      ),
  );
  const textOnly = (j: number) =>
    j >= 0 && j < lines.length && !isAmtRow[j] && lines[j]!.trim() !== "" && !signedAmts(lines[j]!).length && !dates(lines[j]!).length;
  // a neighbouring line belongs to another row when that row has an empty amounts line (a 2-line cell claims both neighbours)
  const claimed = (j: number, by: number) => isAmtRow[by] === true && !hasMidText[by];
  const descOf = (i: number, mid: string) => {
    if (!columnLayout) return `${lines[i + 1]} ${mid} ${lines.at(i - 1)}`;
    if (!hasMidText[i]) return `${textOnly(i + 1) ? lines[i + 1] : ""} ${mid} ${textOnly(i - 1) ? lines[i - 1] : ""}`;
    const threeLine = textOnly(i - 1) && textOnly(i + 1) && !claimed(i - 1, i - 2) && !claimed(i + 1, i + 2);
    return threeLine ? `${lines[i + 1]} ${mid} ${lines[i - 1]}` : mid;
  };
  const openLine = lines.find((l) => l.includes("יתרה קודמת"));
  const openAmt = openLine ? signedAmts(openLine)[0] : undefined;
  let runBal: number | null = openAmt ? openAmt.signed : null;
  let page = 1;
  lines.forEach((l, i) => {
    page += l.split("\f").length - 1;
    const d = dates(l);
    if (includeAll) {
      // A negative running balance prints its minus after the cell ("57ש”ח -"): move it in front so it parses as -57.
      const lx = columnLayout ? l.replace(TRAILING_MINUS, "-$1$2") : l;
      const a = signedAmts(lx);
      // Real One Zero layout: columns יתרה | זיכויים | חיובים → [balance after, credit, debit] (one of credit/debit is 0).
      const colRow = columnLayout && a.length === 3 && d.length === 2 && (a[1]!.signed !== 0 || a[2]!.signed !== 0);
      // pdftotext sometimes glues the debit cell onto the description ("4,000 fromש”ח"): recover it from the running balance.
      const gluedRow = columnLayout && a.length === 2 && d.length === 2 && runBal !== null && Math.abs(a[0]!.signed - runBal) > 0.005;
      if (colRow || gluedRow || (!columnLayout && a.length === 3 && d.length === 2 && a[1]!.signed !== 0)) {
        if (i + 1 >= lines.length) throw new Error("list index out of range");
        let amt: number, balBefore: number, balAfter: number;
        if (gluedRow) {
          balAfter = a[0]!.signed;
          balBefore = runBal!;
          amt = pyRound(balAfter - balBefore);
        } else if (colRow) {
          balAfter = a[0]!.signed;
          amt = pyRound(Math.abs(a[1]!.signed) - Math.abs(a[2]!.signed));
          // A reference number glued onto a cell ("49 3649602/1046882ש”ח") can masquerade as the amount: trust the running balance.
          if (runBal !== null && Math.abs(runBal + amt - balAfter) > 0.005) amt = pyRound(balAfter - runBal);
          balBefore = pyRound(balAfter - amt);
        } else {
          balBefore = a[0]!.signed;
          balAfter = a[2]!.signed;
          const delta = pyRound(balAfter - balBefore);
          amt = a[1]!.signed;
          // Infer debit sign from running balance if pdftotext/bidi stripped or detached the minus sign
          if (amt > 0 && Math.abs(delta + amt) <= 0.005 && Math.abs(delta - amt) > 0.005) amt = -amt;
        }
        const mid = lx.replace(SIGNED_AMT, "").replace(DATE, "");
        // Single-line rows carry their own description; only wrapped cells borrow the neighbouring lines.
        const desc = pyWords(descOf(i, mid).replaceAll("\f", ""));
        const link = extractTextLink(desc);
        const date = d[1]!;
        const baseKey = a[0]!.raw;
        const dk = `${date}|${baseKey}`;
        const n = (keyCounts.get(dk) ?? -1) + 1;
        keyCounts.set(dk, n);
        const key = n === 0 ? baseKey : `${baseKey}#${n}`;
        rows.push({ date, amount: amt, desc, source: "bank", account: "One Zero", file: file.name, page, key, ...(link ? { link } : {}) });
        meta.push({ balBefore, balAfter });
        runBal = balAfter;
      }
      return;
    }
    const a = amts(l);
    if (a.length === 3 && d.length === 2 && num(a[1]!)) {
      // a description cell wraps around the amounts line; its lines read bottom-up
      if (i + 1 >= lines.length) throw new Error("list index out of range");
      const mid = l.replace(AMT, "").replace(DATE, "");
      const desc = pyWords(`${lines[i + 1]} ${mid} ${lines.at(i - 1)}`.replaceAll("\f", "")); // lines[-1] for i = 0, as in Python
      const link = extractTextLink(desc);
      rows.push({ date: d[1]!, amount: num(a[1]!), desc, source: "bank", account: "One Zero", file: file.name, page, key: a[0]!, ...(link ? { link } : {}) });
    }
  });
  const periodLine = lines.find((l) => PERIOD.test(l));
  if (periodLine === undefined) throw new Error("One Zero PDF without a period");
  // Python keeps every date on that line; normally exactly the two ends
  const period = dates(periodLine) as unknown as [string, string];
  // Every row counted: the printed opening balance plus the net of all rows must be the printed closing balance. Labelled by the account,
  // so it also fixes the account's balance on the closing day (core checkAnchors).
  const headAmt = (label: string) => {
    const l = lines.find((x) => x.includes(label));
    return l === undefined ? undefined : signedAmts(l.replace(TRAILING_MINUS, "-$1$2"))[0]?.signed;
  };
  const balanceCheck = (): StatementCheck[] => {
    const opening = headAmt("יתרה קודמת"),
      closing = headAmt("יתרה חדשה");
    if (!includeAll || opening === undefined || closing === undefined) return [];
    const net = rows.reduce((s, r) => s + r.amount, 0);
    return [{ file: file.name, label: "One Zero", period, parsed: pyRound(opening + net), total: closing, balance: true }];
  };
  const totalLine = lines.find((l) => l.includes("סך כל הזיכויים"));
  const t = totalLine === undefined ? null : new RegExp((includeAll ? SIGNED_AMT : AMT).source).exec(totalLine);
  if (t) {
    const totalAmt = num(includeAll ? t[2]! : t[1]!);
    const parsed = pyRound(rows.reduce((s, r) => s + (includeAll && r.amount <= 0 ? 0 : r.amount), 0));
    return { rows, checks: [{ file: file.name, label: "One Zero statement", period, parsed, total: totalAmt }, ...balanceCheck()] };
  }
  if (includeAll && meta.length > 0) {
    const net = pyRound(rows.reduce((s, r) => s + r.amount, 0));
    const fwdOpen = meta[0]!.balBefore;
    const fwdClose = meta.at(-1)!.balAfter;
    const revOpen = meta.at(-1)!.balBefore;
    const revClose = meta[0]!.balAfter;
    const isRev = meta.length > 1 && Math.abs(revOpen + net - revClose) <= 0.02 && Math.abs(fwdOpen + net - fwdClose) > 0.02;
    const opening = isRev ? revOpen : fwdOpen;
    const closing = isRev ? revClose : fwdClose;
    return {
      rows,
      checks: [{ file: file.name, label: "One Zero statement", period, parsed: pyRound(opening + net), total: closing, balance: true }],
    };
  }
  throw new Error("One Zero PDF without a credits total");
}

// ---------- CSV ----------
const OZ_BRAND = /one.?zero|וואן.?זירו/i;
const OZ_DATE_HDR = /^תאריך(?:\s|$)/;
const OZ_DESC_HDR = /תיאור|פעולה|פרטים|שם\s*הפעולה/;
const OZ_MEMO_HDR = /הערה|הערות|מידע\s*נוסף/;
const OZ_REF_HDR = /אסמכתא|מספר\s*פעולה|מזהה/;
const OZ_AMT_HDR = /^סכום(?:\s|$)/;
const OZ_CREDIT_HDR = /זכות/;
const OZ_DEBIT_HDR = /חובה/;
const OZ_BAL_HDR = /יתרה/;
const OZ_CUR_HDR = /מטבע/;

const parseOzCsvDate = (raw: string): string | null => {
  const s = stripBidi(raw).trim();
  if (/^\d{4}[./-]\d{1,2}[./-]\d{1,2}/.test(s)) return csvDate(s, "YYYY-MM-DD");
  return csvDate(s, "DD/MM/YYYY");
};

const normOzCurrency = (raw: string): string | undefined => {
  const s = stripBidi(raw).trim().toUpperCase();
  if (!s || s === "₪" || s === "NIS" || s === "ILS" || /^ש[”"״]ח$/.test(s)) return undefined;
  if (s === "$" || s === "USD") return "USD";
  if (s === "€" || s === "EUR") return "EUR";
  if (s === "£" || s === "GBP") return "GBP";
  return /^[A-Z]{3}$/.test(s) ? s : undefined;
};

/**
 * Hebrew One Zero CSV export reader. Returns `null` when the file is not a One Zero CSV so it never steals
 * generic `mappedCsv` or `bit.csv` exports. Parses signed credits & debits, extracts Wise/SWIFT/OB transfer tokens,
 * and emits a `balance: true` reconciliation check when a `יתרה` column is present.
 */
export function onezeroCsv(file: ReaderFile, _ctx?: { meta?: Partial<EntityMeta> }): ReaderOut | null {
  const text = file.text ?? csvDecode(file.bytes);
  const [table] = csvTable(text);
  const normCell = (c: string) => squash(stripBidi(c.replace(/^\ufeff+/, "")));

  let headerIdx = -1;
  let dateCol = -1;
  let descCol = -1;
  let memoCol = -1;
  let refCol = -1;
  let amountCol = -1;
  let creditCol = -1;
  let debitCol = -1;
  let balanceCol = -1;
  let currencyCol = -1;

  for (let i = 0; i < Math.min(table.length, 20); i++) {
    const hdr = table[i]!.map(normCell);
    const dCols = hdr.map((h, idx) => (OZ_DATE_HDR.test(h) ? idx : -1)).filter((idx) => idx >= 0);
    // Prefer transaction date ("תאריך תנועה" / "תאריך עסקה" / exact "תאריך") over value date ("תאריך ערך")
    const dCol = dCols.find((idx) => !hdr[idx]!.includes("ערך")) ?? dCols[0] ?? -1;
    const dsCol = hdr.findIndex((h) => OZ_DESC_HDR.test(h));
    const aCols = hdr.map((h, idx) => (OZ_AMT_HDR.test(h) ? idx : -1)).filter((idx) => idx >= 0);
    const aCol = aCols.find((idx) => !hdr[idx]!.includes("מקור")) ?? aCols[0] ?? -1;
    const cCol = hdr.findIndex((h) => OZ_CREDIT_HDR.test(h));
    const drCol = hdr.findIndex((h) => OZ_DEBIT_HDR.test(h));
    if (dCol >= 0 && dsCol >= 0 && (aCol >= 0 || (cCol >= 0 && drCol >= 0))) {
      headerIdx = i;
      dateCol = dCol;
      descCol = dsCol;
      amountCol = aCol;
      creditCol = cCol;
      debitCol = drCol;
      memoCol = hdr.findIndex((h, idx) => idx !== dsCol && OZ_MEMO_HDR.test(h));
      refCol = hdr.findIndex((h, idx) => idx !== dsCol && idx !== memoCol && OZ_REF_HDR.test(h));
      balanceCol = hdr.findIndex((h) => OZ_BAL_HDR.test(h));
      currencyCol = hdr.findIndex((h) => OZ_CUR_HDR.test(h));
      break;
    }
  }
  if (headerIdx < 0) return null;

  const preambleText = table
    .slice(0, headerIdx)
    .map((r) => r.map(normCell).join(" "))
    .join(" ");
  const headerText = table[headerIdx]!.map(normCell).join(" ");
  const hasBrand = OZ_BRAND.test(file.name) || OZ_BRAND.test(preambleText) || OZ_BRAND.test(headerText);
  if (!hasBrand) return null;

  const rows: StatementRow[] = [];
  const balances: number[] = [];
  const dupes = new Map<string, number>();

  for (let i = headerIdx + 1; i < table.length; i++) {
    const r = table[i]!;
    const cell = (col: number) => (col >= 0 && col < r.length ? stripBidi(r[col]!).trim() : "");
    const date = parseOzCsvDate(cell(dateCol));
    if (!date) continue;

    let amt: number | null;
    if (amountCol >= 0) {
      amt = money(cell(amountCol));
    } else {
      const cr = money(cell(creditCol));
      const dr = money(cell(debitCol));
      amt = cr === null && dr === null ? null : pyRound(Math.abs(cr ?? 0) - Math.abs(dr ?? 0));
    }
    if (amt === null || !Number.isFinite(amt) || amt === 0) continue;

    const desc = squash(cell(descCol));
    const memo = memoCol >= 0 ? squash(cell(memoCol)) : "";
    const cur = currencyCol >= 0 ? normOzCurrency(cell(currencyCol)) : undefined;
    const link = extractTextLink(desc, memo);
    let key = refCol >= 0 ? cell(refCol) : "";
    if (!key) {
      const dk = `${date}|${pyFloatStr(amt)}|${desc}`;
      const n = (dupes.get(dk) ?? -1) + 1;
      dupes.set(dk, n);
      key = `${dk}|${n}`;
    }

    rows.push({
      date,
      amount: amt,
      desc,
      ...(memo ? { memo } : {}),
      source: "bank",
      account: "One Zero",
      file: file.name,
      page: i + 1,
      key,
      ...(cur ? { currency: cur } : {}),
      ...(link ? { link } : {}),
    });

    if (balanceCol >= 0) {
      const b = money(cell(balanceCol));
      if (b !== null && Number.isFinite(b)) balances.push(b);
    }
  }

  const checks: StatementCheck[] = [];
  if (balanceCol >= 0 && rows.length > 0 && balances.length === rows.length) {
    const net = pyRound(rows.reduce((s, r) => s + r.amount, 0));
    const fwdOpen = pyRound(balances[0]! - rows[0]!.amount);
    const fwdClose = balances.at(-1)!;
    const revOpen = pyRound(balances.at(-1)! - rows.at(-1)!.amount);
    const revClose = balances[0]!;
    const isRev = rows.length > 1 && Math.abs(revOpen + net - revClose) <= 0.02 && Math.abs(fwdOpen + net - fwdClose) > 0.02;
    const opening = isRev ? revOpen : fwdOpen;
    const closing = isRev ? revClose : fwdClose;
    const datesSorted = rows.map((r) => r.date).sort();
    checks.push({
      file: file.name,
      label: "One Zero CSV",
      period: [datesSorted[0]!, datesSorted.at(-1)!],
      parsed: pyRound(opening + net),
      total: closing,
      balance: true,
    });
  }
  return { rows, checks };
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
      // PDFs cover credits and (when import === "all") signed debits through `cut`, so gate both on date > cut to prevent double-importing.
      if ((amt > 0 || (amt < 0 && ctx.meta.import === "all")) && date > cut) {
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
