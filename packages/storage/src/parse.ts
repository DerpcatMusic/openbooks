// Reading statement files into transactions, with no sqlite or fs: ingest.ts feeds it files from the inbox folder, and the browser-only
// mode (apps/web/src/lib/local) feeds it files from IndexedDB.
import { currencyOf, sha1Hex } from "@openbooks/core";
import type { CsvProfile, EntityMeta, StatementCheck, StatementRow } from "@openbooks/schema";

/** @openbooks/importers read() contract (docs/architecture.md "Importers"). */
export interface StatementFile {
  name: string;
  bytes: Uint8Array;
  text?: string; // PDFs: `pdftotext -layout` output
}
export interface ReadContext {
  meta: EntityMeta;
  profile: { bitName?: string };
  csvProfiles: CsvProfile[];
  siblingPdfPeriods: () => (readonly [string, string])[];
}
export type Read = (
  file: StatementFile,
  ctx: ReadContext,
) => { rows: readonly StatementRow[]; checks: readonly StatementCheck[]; uidAmount: (r: StatementRow) => string };

export const KINDS = [".pdf", ".csv", ".tsv", ".json"];

/** uid = first 12 hex of sha1("source|date|amount|desc|key"), amount as Python's str(). */
export const uid = (r: StatementRow, amount: string) => sha1Hex(`${r.source}|${r.date}|${amount}|${r.desc}|${r.key}`).slice(0, 12);

/**
 * A card file is the backup for a card sync, so a purchase in both counts once: each synced row stands for one file row of the same
 * card, day, amount and currency (the shop's text differs between the two). Rows that name the card match first; a file without its
 * last 4 digits then takes what is left of that issuer. The synced row stays, under the file row's id when the user's edits hang on that.
 */
function mergeCards(txns: readonly ParsedTxn[], edited: (id: string) => boolean): ParsedTxn[] {
  const last4 = (t: ParsedTxn) => t[4].split(" ••")[1],
    key = (t: ParsedTxn) => `${t[4].split(" ••")[0]}|${t[2]}|${t[3]}|${(JSON.parse(t[7]) as StatementRow).currency ?? ""}`,
    files = txns.filter((t) => t[6].startsWith("card-csv:"));
  if (!files.length) return [...txns];
  const synced = Map.groupBy(
      txns.filter((t) => t[6].startsWith("scraper:")),
      key,
    ),
    gone = new Set<string>(),
    renamed = new Map<string, string>();
  for (const f of [...files.filter(last4), ...files.filter((t) => !last4(t))]) {
    const left = synced.get(key(f)) ?? [],
      i = left.findIndex((s) => !last4(f) || last4(s) === last4(f));
    if (i < 0) continue;
    const [s] = left.splice(i, 1);
    gone.add(f[1]);
    if (edited(f[1]) && !edited(s![1])) renamed.set(s![1], f[1]);
  }
  return txns.flatMap((t): ParsedTxn[] => {
    if (gone.has(t[1])) return [];
    const id = renamed.get(t[1]);
    return [id ? [t[0], id, t[2], t[3], t[4], t[5], t[6], JSON.stringify({ ...(JSON.parse(t[7]) as object), id })] : t];
  });
}

export type ParsedTxn = [e: string, id: string, date: string, amount: number, account: string, desc: string, source: string, data: string];
export type ParsedStatement = [e: string, file: string, sig: string, checks: string, ok: number];

/**
 * Reads every statement (files sorted by the caller; `get` loads one lazily). Overlapping statements dedupe against each other;
 * a file no reader takes is listed with ok = 0 and never breaks the books. sig(name) = the file's change signature.
 */
export function parseStatements(
  files: readonly { name: string; get: () => StatementFile }[],
  sig: (name: string) => string,
  e: string,
  read: Read,
  ctx: Omit<ReadContext, "siblingPdfPeriods">,
  edited: (id: string) => boolean = () => false,
) {
  let pdfPeriods: (readonly [string, string])[] | undefined; // books.py re-parses the PDFs for every One Zero sync file; once per ingest here
  const cache = new Map<string, { ok: true; out: ReturnType<Read> } | { ok: false }>();
  const parseOne = (f: { name: string; get: () => StatementFile }): { ok: true; out: ReturnType<Read> } | { ok: false } => {
    const hit = cache.get(f.name);
    if (hit) return hit;
    let res: { ok: true; out: ReturnType<Read> } | { ok: false };
    try {
      res = { ok: true, out: read(f.get(), full) };
    } catch {
      res = { ok: false };
    }
    cache.set(f.name, res);
    return res;
  };
  const full: ReadContext = {
    ...ctx,
    siblingPdfPeriods: () =>
      (pdfPeriods ??= files
        .filter((f) => f.name.endsWith(".pdf")) // books.py: glob("*.pdf"), case-sensitive
        .flatMap((f) => {
          const res = parseOne(f);
          return res.ok ? res.out.checks.map((c) => c.period) : [];
        })),
  };
  const txns: ParsedTxn[] = [];
  const stmts: ParsedStatement[] = [];
  const seen = new Set<string>(),
    books = currencyOf(ctx.meta);
  for (const f of files) {
    const res = parseOne(f);
    if (!res.ok) {
      stmts.push([e, f.name, sig(f.name), "[]", 0]); // not a statement we know: listed, never breaks the books
      continue;
    }
    const { out } = res;
    stmts.push([e, f.name, sig(f.name), JSON.stringify(out.checks), 1]);
    for (const r of out.rows) {
      const id = uid(r, out.uidAmount(r));
      if (seen.has(id)) continue; // overlapping statements count once
      seen.add(id);
      const { key: _, ...row } = r;
      if (row.currency === books) delete row.currency; // absent = the books' currency: the rows of a one-currency entity stay as before
      txns.push([e, id, r.date, r.amount, r.account, r.desc, r.source, JSON.stringify({ id, ...row })]);
    }
  }
  return { txns: mergeCards(txns, edited), stmts };
}
