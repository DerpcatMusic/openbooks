// books.py ingest(): parse an entity's inbox into books.db, only when a statement file was added, changed or removed.
import type { Database } from "bun:sqlite";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { currencyOf } from "@openbooks/core";
import { pdftotext } from "@openbooks/importers";
import { ls, pySorted, pySuffix } from "./db.ts";
import { KINDS, parseStatements, type Read, type ReadContext, type StatementFile } from "./parse.ts";
import { ensureV2Schema } from "./schema-v2.ts";
import { finishSyncRun, normalizeCurrency, normalizeDesc, startSyncRun, upsertSourceRecord, v2ToMinor } from "./v2-repo.ts";

export { KINDS, uid, type Read, type ReadContext, type StatementFile } from "./parse.ts";

/** Raise when a reader learns something new about files already imported: every statement is read again once. */
const READERS = 2;
/** `<st_mtime_ns>:<st_size>:<reader version>`: changes when the file or the way it is read does. */
export const sigOf = (f: string) => {
  const s = statSync(f, { bigint: true });
  return `${s.mtimeNs}:${s.size}:r${READERS}`;
};

function safePdfText(bytes: Uint8Array): string | undefined {
  try {
    return pdftotext(bytes);
  } catch {
    return undefined; // no poppler: the reader fails and the PDF is listed unreadable, like books.py
  }
}

const load = (path: string, name: string): StatementFile => {
  const bytes = readFileSync(path);
  return pySuffix(name).toLowerCase() === ".pdf" ? { name, bytes, text: safePdfText(bytes) } : { name, bytes };
};

/** What one ingest did, for the audit log: rows added/removed per statement file, and what the close date kept out. */
export interface IngestSummary {
  files: Record<string, { added: number; removed: number }>;
  /** Changes inside the closed period that were not made: the closed rows stay as they were. */
  blocked?: { close: string; added: number; removed: number; changed: number };
  /** Splits that added up before this ingest and no longer do (the transaction's amount changed or it is gone). */
  droppedSplits?: string[];
}
export interface IngestOptions {
  /** The books' close date: rows dated on or before it are never added, removed or changed by an ingest. */
  close?: string | null;
  /** doc "splits", to report the splits this ingest breaks. */
  splitsOk?: (id: string, amount: number | undefined) => boolean;
  /** Called inside the ingest's transaction (the audit row commits with the rows). */
  audit?: (s: IngestSummary) => void;
}

type Row = [string, string, string, number, string, string, string, string];
const parseRowData = (data: string): Record<string, unknown> => {
  try {
    const parsed = JSON.parse(data) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
};
const fileOf = (data: string) => {
  const f = parseRowData(data).file;
  return typeof f === "string" ? f : "";
};
const extractExternalId = (parsed: Record<string, unknown>): string | null => {
  for (const key of ["externalId", "external_id", "providerId"] as const) {
    const v = parsed[key];
    if (typeof v === "string" && v.length > 0) return v;
  }
  return null;
};

/**
 * Re-reads every statement when the {file: sig} map differs from the statement table (overlapping statements dedupe
 * against each other), then replaces the entity's txn + statement rows in one transaction. Returns whether it re-ingested.
 * Rows on or before `opts.close` keep their stored version: a closed period is never changed by a new, edited or synced statement.
 * ctx: everything but siblingPdfPeriods, which this fills in.
 */
export function ingest(db: Database, inbox: string, e: string, read: Read, ctx: Omit<ReadContext, "siblingPdfPeriods">, opts: IngestOptions = {}): boolean {
  const files = pySorted(ls(inbox).filter((n) => KINDS.includes(pySuffix(n).toLowerCase())));
  const sig = new Map(files.map((f) => [f, sigOf(join(inbox, f))]));
  const known = db.query<{ file: string; sig: string }, [string]>("select file, sig from statement where entity = ?").all(e);
  if (known.length === sig.size && known.every((k) => sig.get(k.file) === k.sig)) return false;

  const docs = db.query<{ value: string }, [string]>("select value from doc where entity = ?").all(e);
  const { txns, stmts } = parseStatements(
    files.map((name) => ({ name, get: () => load(join(inbox, name), name) })),
    (n) => sig.get(n)!,
    e,
    read,
    ctx,
    (id) => docs.some((d) => d.value.includes(`"${id}"`)),
  );
  ensureV2Schema(db);
  const entityCurrency = normalizeCurrency(currencyOf(ctx.meta));
  const startedAt = new Date().toISOString();
  db.transaction(() => {
    const old = db
      .query<{ id: string; date: string; amount: number; account: string; desc: string; source: string; data: string }, [string]>(
        "select id, date, amount, account, desc, source, data from txn where entity = ? order by date, rowid",
      )
      .all(e);
    const was = new Map(old.map((o) => [o.id, [e, o.id, o.date, o.amount, o.account, o.desc, o.source, o.data] as Row]));
    const closed = (date: string) => !!opts.close && date <= opts.close;
    const blocked = { added: 0, removed: 0, changed: 0 };
    const now = new Set(txns.map((t) => t[1]));
    const rows = txns.flatMap((t): Row[] => {
      if (!closed(t[2])) return [t];
      const o = was.get(t[1]);
      if (!o) return (blocked.added++, []);
      if (o.join("\u0000") !== t.join("\u0000")) blocked.changed++;
      return [o];
    });
    for (const o of old)
      if (closed(o.date) && !now.has(o.id)) {
        blocked.removed++;
        rows.push(was.get(o.id)!);
      }
    const kept = new Set(rows.map((t) => t[1]));
    const files: IngestSummary["files"] = {};
    const tally = (f: string, k: "added" | "removed") => ((files[f] ??= { added: 0, removed: 0 })[k] += 1);
    for (const t of rows) if (!was.has(t[1])) tally(fileOf(t[7]), "added");
    for (const o of old) if (!kept.has(o.id)) tally(fileOf(o.data), "removed");
    const amounts = new Map(rows.map((t) => [t[1], t[3]]));
    const dropped = opts.splitsOk ? old.filter((o) => opts.splitsOk!(o.id, o.amount) && !opts.splitsOk!(o.id, amounts.get(o.id))).map((o) => o.id) : [];
    opts.audit?.({
      files,
      ...(blocked.added || blocked.removed || blocked.changed ? { blocked: { close: opts.close!, ...blocked } } : {}),
      ...(dropped.length ? { droppedSplits: dropped } : {}),
    });
    // Incremental v1 txn sync: unchanged rows retain their exact SQLite rowid (no table wipe).
    const delTxn = db.query("delete from txn where entity = ? and id = ?"),
      insTxn = db.query("insert into txn values (?, ?, ?, ?, ?, ?, ?, ?)"),
      updTxn = db.query("update txn set date = ?, amount = ?, account = ?, desc = ?, source = ?, data = ? where entity = ? and id = ?");
    for (const o of old) if (!kept.has(o.id)) delTxn.run(e, o.id);
    for (const t of rows) {
      const prev = was.get(t[1]);
      if (!prev) insTxn.run(...t);
      else if (prev.join("\u0000") !== t.join("\u0000")) updTxn.run(t[2], t[3], t[4], t[5], t[6], t[7], t[0], t[1]);
    }
    db.query("delete from statement where entity = ?").run(e);
    const is = db.query("insert into statement values (?, ?, ?, ?, ?)");
    for (const s of stmts) is.run(...s);

    // Incremental v2 source_record + txn_aliases sync bound to a completed sync_runs row.
    const runId = startSyncRun(db, e, "inbox", startedAt);
    const voidRemoved = db.query(
      `update source_record set lifecycle = 'void', updated_at = ?
       where id in (
         select source_record_id from txn_aliases
         where entity = ? and source_kind = 'legacy_v1_uid' and external_account_id = ? and alias_key = ?
       ) and lifecycle not in ('closed', 'reconciled')`,
    );
    for (const o of old) {
      if (!kept.has(o.id)) voidRemoved.run(startedAt, e, o.account, o.id);
    }
    const occCounts = new Map<string, number>();
    for (const [, id, date, amount, account, desc, source, data] of rows) {
      const prev = was.get(id);
      if (prev && prev[4] !== account) voidRemoved.run(startedAt, e, prev[4], id);
      const parsed = parseRowData(data);
      const provider = source || "inbox";
      const currency = normalizeCurrency(typeof parsed.currency === "string" && parsed.currency ? parsed.currency : entityCurrency);
      const amountMinor = v2ToMinor(amount, currency);
      const occKey = JSON.stringify([provider, account, date, amountMinor, normalizeDesc(desc)]);
      const occurrence = occCounts.get(occKey) ?? 0;
      occCounts.set(occKey, occurrence + 1);
      upsertSourceRecord(db, {
        entity: e,
        provider,
        sourceKind: "legacy_v1_uid",
        externalAccountId: account,
        externalId: extractExternalId(parsed),
        aliases: [id],
        lifecycle: closed(date) ? "closed" : "posted",
        txnDate: date,
        amountMinor,
        currency,
        desc,
        memo: typeof parsed.memo === "string" ? parsed.memo : "",
        occurrence,
        rawJson: data,
        now: startedAt,
      });
    }
    finishSyncRun(db, runId, { complete: true, rowsSeen: rows.length, finishedAt: startedAt });
  }).immediate();
  return true;
}
