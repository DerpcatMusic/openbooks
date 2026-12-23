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
 * card, day, amount and currency (the shop's text differs between the two). A file without the card's last 4 digits matches any card of that issuer.
 */
function dropSynced(txns: readonly ParsedTxn[]): ParsedTxn[] {
  const card = (t: ParsedTxn) => t[4].split(" ••") as [string, string?],
    key = (t: ParsedTxn) => `${card(t)[0]}|${t[2]}|${t[3]}|${(JSON.parse(t[7]) as StatementRow).currency ?? ""}`,
    synced = new Map<string, (string | undefined)[]>();
  if (!txns.some((t) => t[6].startsWith("card-csv:"))) return [...txns];
  for (const t of txns) if (t[6].startsWith("scraper:")) synced.set(key(t), [...(synced.get(key(t)) ?? []), card(t)[1]]);
  return txns.filter((t) => {
    if (!t[6].startsWith("card-csv:")) return true;
    const left = synced.get(key(t)) ?? [],
      last4 = card(t)[1],
      i = left.findIndex((x) => !last4 || x === last4);
    if (i >= 0) left.splice(i, 1);
    return i < 0;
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
  return { txns: dropSynced(txns), stmts };
}
