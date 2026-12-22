// Repository helpers for SQLite v2: integer minor units, ULIDs, bidi-safe normalization,
// 3-layer identity upsert with txn_aliases, atomic DRAFT→POSTED journal posting & reversal,
// and sync_runs.complete-guarded pending expiration.
import type { Database } from "bun:sqlite";
import { createHash, randomBytes } from "node:crypto";

export type SourceLifecycle = "pending" | "posted" | "void" | "amended" | "reversed" | "reconciled" | "closed";
export type JournalStatus = "draft" | "posted" | "reversed";

const ZERO_DECIMAL_CURRENCIES = new Set([
  "BIF",
  "CLP",
  "DJF",
  "GNF",
  "ISK",
  "JPY",
  "KMF",
  "KRW",
  "PYG",
  "RWF",
  "SATS",
  "UGX",
  "VND",
  "VUV",
  "XAF",
  "XOF",
  "XPF",
]);
const THREE_DECIMAL_CURRENCIES = new Set(["BHD", "IQD", "JOD", "KWD", "LYD", "OMR", "TND"]);
const EIGHT_DECIMAL_CURRENCIES = new Set(["BTC", "ETH"]);
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
let savepointSeq = 0;

/** Run `fn` atomically: uses `BEGIN IMMEDIATE` when standalone, or a SQLite `SAVEPOINT` when already inside an outer transaction. */
function inTx<T>(db: Database, fn: () => T): T {
  if (!db.inTransaction) return db.transaction(fn).immediate();
  const sp = `ob_sp_${++savepointSeq}`;
  db.run(`savepoint ${sp}`);
  try {
    const out = fn();
    if (db.inTransaction) db.run(`release savepoint ${sp}`);
    return out;
  } catch (err) {
    if (db.inTransaction) {
      try {
        db.run(`rollback to savepoint ${sp}`);
        db.run(`release savepoint ${sp}`);
      } catch {
        // Inner statement may already have rolled back the outer transaction; preserve root error.
      }
    }
    throw err;
  }
}

/** Normalize an ISO 4217 / crypto currency code. */
export function normalizeCurrency(currency: string): string {
  return currency.trim().toUpperCase();
}

/** Validate that `date` is a real calendar date formatted as `YYYY-MM-DD`. */
export function assertValidIsoDate(date: string, label = "date"): void {
  if (!ISO_DATE_RE.test(date)) {
    throw new Error(`Invalid ${label}: expected YYYY-MM-DD, got '${date}'`);
  }
  const [yStr, mStr, dStr] = date.split("-");
  const y = Number(yStr);
  const m = Number(mStr);
  const d = Number(dStr);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) {
    throw new Error(`Invalid calendar ${label}: '${date}'`);
  }
}

/** Minor-unit decimal scale for an ISO 4217 currency or crypto unit (default 2). */
export function v2CurrencyScale(currency: string): number {
  const code = normalizeCurrency(currency);
  if (ZERO_DECIMAL_CURRENCIES.has(code)) return 0;
  if (THREE_DECIMAL_CURRENCIES.has(code)) return 3;
  if (EIGHT_DECIMAL_CURRENCIES.has(code)) return 8;
  return 2;
}

/** Convert a decimal monetary amount to exact integer minor units (never returns -0). */
export function v2ToMinor(amount: number, currency: string): number {
  if (!Number.isFinite(amount)) throw new Error(`Non-finite monetary amount: ${String(amount)}`);
  const scale = v2CurrencyScale(currency);
  const factor = 10 ** scale;
  const rounded = Math.round(amount * factor);
  return Object.is(rounded, -0) ? 0 : rounded;
}

const CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

/** Generate a 26-character Crockford Base32 ULID (48-bit ms timestamp + 80-bit CSPRNG). */
export function v2Ulid(timestampMs = Date.now()): string {
  let time = timestampMs;
  let timeStr = "";
  for (let i = 0; i < 10; i++) {
    timeStr = CROCKFORD[time % 32]! + timeStr;
    time = Math.floor(time / 32);
  }
  const bytes = randomBytes(10);
  let randStr = "";
  let buffer = 0;
  let bits = 0;
  for (const byte of bytes) {
    buffer = (buffer << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      randStr += CROCKFORD[(buffer >>> bits) & 31]!;
    }
  }
  return timeStr + randStr;
}

const HEBREW_CHAR = /[\u0590-\u05ff]/;
const BIDI_MARKS = /[\u200e-\u200f\u202a-\u202e\u2066-\u2069]/g;
const HEBREW_NIKUD = /[\u0591-\u05c7]/g;

/**
 * Normalize a transaction description for deterministic matching:
 * NFC, reverse `\u202d`-wrapped Hebrew runs (One Zero visual-order text),
 * strip bidi controls and nikud, collapse whitespace, lowercase.
 */
export function normalizeDesc(s: string): string {
  let out = s.normalize("NFC");
  // Handle multiple consecutive \u202d runs even when closing \u202c is omitted.
  out = out.replace(/\u202d([^\u202c\u202d]*)\u202c?/g, (_full, inner: string) => (HEBREW_CHAR.test(inner) ? [...inner].reverse().join("") : inner));
  return out.replace(BIDI_MARKS, "").replace(HEBREW_NIKUD, "").replace(/\s+/g, " ").trim().toLowerCase();
}

function tokenizeDesc(norm: string): string[] {
  return norm.split(/[^\p{L}\p{N}]+/u).filter((t) => t.length >= 2);
}

/**
 * Guard against hijacking unrelated same-amount transactions during ±3d fuzzy handoff:
 * requires exact match, prefix match, or meaningful token overlap / >=3-char token prefix.
 */
export function descMatchesForHandoff(a: string, b: string): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  if (a.startsWith(b) || b.startsWith(a)) return true;
  const ta = tokenizeDesc(a);
  const tb = tokenizeDesc(b);
  if (ta.length === 0 || tb.length === 0) return false;
  const setB = new Set(tb);
  for (const x of ta) {
    if (setB.has(x)) return true;
    if (x.length >= 3) {
      for (const y of tb) {
        if (y.length >= 3 && (x.startsWith(y) || y.startsWith(x))) return true;
      }
    }
  }
  return false;
}

export interface FingerprintInput {
  provider: string;
  externalAccountId: string;
  localDate: string;
  amountMinor: number;
  normDesc: string;
  installmentPair?: string | null;
  occurrence?: number;
}

/** Escaped SHA-256 content fingerprint with deterministic occurrence suffix `#N`. */
export function canonicalFingerprint(input: FingerprintInput): string {
  const payload = JSON.stringify([input.provider, input.externalAccountId, input.localDate, input.amountMinor, input.normDesc, input.installmentPair ?? null]);
  const digest = createHash("sha256").update(payload).digest("hex");
  return `${digest}#${input.occurrence ?? 0}`;
}

export type AliasInput = string | { sourceKind: string; aliasKey: string };

export interface SourceRecordInput {
  entity: string;
  provider: string;
  sourceKind: string;
  externalAccountId: string;
  externalId?: string | null;
  /** Additional alias keys (plain strings bound under `sourceKind`, or explicit `{ sourceKind, aliasKey }`). */
  aliases?: readonly AliasInput[];
  lifecycle: SourceLifecycle;
  txnDate: string;
  postedDate?: string | null;
  amountMinor: number;
  currency: string;
  desc: string;
  memo?: string;
  installmentPair?: string | null;
  occurrence?: number;
  rawJson: string;
  /** Allow ±3 day same-amount + desc-compatible fuzzy handoff against un-aliased rows lacking `external_id`. */
  fuzzyHandoff?: boolean;
  now?: string;
}

export interface SourceRecordResult {
  id: string;
  action: "inserted" | "updated" | "amended" | "unchanged";
  matchedBy: "new" | "external_id" | "alias" | "fuzzy_handoff";
  previousLifecycle: SourceLifecycle | null;
  lifecycle: SourceLifecycle;
}

interface ExistingSourceRow {
  id: string;
  external_id: string | null;
  lifecycle: SourceLifecycle;
  txn_date: string;
  posted_date: string | null;
  amount_minor: number;
  currency: string;
  desc: string;
  norm_desc: string;
  memo: string;
  fingerprint: string;
  raw_json: string;
}

const SELECT_SOURCE_COLS = "id, external_id, lifecycle, txn_date, posted_date, amount_minor, currency, desc, norm_desc, memo, fingerprint, raw_json";

function resolveLifecycle(existing: ExistingSourceRow, incoming: SourceLifecycle, providerDataChanged: boolean, isFuzzyHandoff: boolean): SourceLifecycle {
  // Never demote settled, reconciled, reversed, or closed rows back to pending.
  if (incoming === "pending" && existing.lifecycle !== "pending" && existing.lifecycle !== "void") {
    return existing.lifecycle;
  }
  if (existing.lifecycle === "closed") return "closed";
  if (incoming === "closed" && (existing.lifecycle === "posted" || existing.lifecycle === "amended" || existing.lifecycle === "reconciled")) {
    return "closed";
  }
  if (existing.lifecycle === "reconciled") return "reconciled";
  if (existing.lifecycle === "reversed") return "reversed";
  if (incoming === "reversed" && (existing.lifecycle === "posted" || existing.lifecycle === "amended")) {
    return "reversed";
  }
  if (existing.lifecycle === "pending" && incoming === "posted") return "posted";
  if ((existing.lifecycle === "posted" || existing.lifecycle === "amended") && incoming === "posted" && providerDataChanged) {
    // On CSV→API fuzzy handoff, cleaner desc / settled date keeps lifecycle 'posted' unless amount changed.
    if (isFuzzyHandoff && existing.lifecycle === "posted") return "posted";
    return "amended";
  }
  if (existing.lifecycle === "pending" && incoming === "void") return "void";
  return existing.lifecycle === "void" && incoming === "posted" ? "posted" : existing.lifecycle;
}

/**
 * Upsert a provider source record atomically using 3-layer identity:
 * 1) exact `(entity, provider, external_account_id, external_id)`
 * 2) exact `txn_aliases(entity, source_kind, external_account_id, alias_key)` (also checks `'legacy_v1_uid'` for string aliases)
 * 3) optional `fuzzyHandoff` (±3 days, same entity/account/currency/amount_minor, `external_id IS NULL`,
 *    not closed/reconciled/void, no existing alias from `sourceKind`, compatible normalized description).
 */
export function upsertSourceRecord(db: Database, input: SourceRecordInput): SourceRecordResult {
  const currency = normalizeCurrency(input.currency);
  const now = input.now ?? new Date().toISOString();
  const normDesc = normalizeDesc(input.desc);
  const fingerprint = canonicalFingerprint({
    provider: input.provider,
    externalAccountId: input.externalAccountId,
    localDate: input.txnDate,
    amountMinor: input.amountMinor,
    normDesc,
    installmentPair: input.installmentPair,
    occurrence: input.occurrence,
  });

  // Lookup keys (may include cross-source tuples and legacy_v1_uid fallback) vs write keys (always under input.sourceKind).
  const lookupAliases: Array<{ sourceKind: string; aliasKey: string }> = [];
  const writeAliases = new Set<string>([fingerprint]);
  const seenLookup = new Set<string>();
  const pushLookup = (sourceKind: string, aliasKey: string) => {
    const k = `${sourceKind}\0${aliasKey}`;
    if (seenLookup.has(k)) return;
    seenLookup.add(k);
    lookupAliases.push({ sourceKind, aliasKey });
  };
  for (const a of input.aliases ?? []) {
    if (typeof a === "string") {
      writeAliases.add(a);
      pushLookup(input.sourceKind, a);
      if (input.sourceKind !== "legacy_v1_uid") pushLookup("legacy_v1_uid", a);
    } else {
      pushLookup(a.sourceKind, a.aliasKey);
    }
  }
  pushLookup(input.sourceKind, fingerprint);

  return inTx(db, (): SourceRecordResult => {
    const insertAlias = db.query(
      "insert or ignore into txn_aliases (entity, source_kind, external_account_id, alias_key, source_record_id, created_at) values (?, ?, ?, ?, ?, ?)",
    );

    let existing: ExistingSourceRow | null = null;
    let matchedBy: SourceRecordResult["matchedBy"] = "new";

    // Layer 1: exact provider external_id.
    if (input.externalId !== undefined && input.externalId !== null && input.externalId !== "") {
      existing = db
        .query<ExistingSourceRow, [string, string, string, string]>(
          `select ${SELECT_SOURCE_COLS} from source_record
             where entity = ? and provider = ? and external_account_id = ? and external_id = ?`,
        )
        .get(input.entity, input.provider, input.externalAccountId, input.externalId);
      if (existing) matchedBy = "external_id";
    }

    // Layer 2: exact txn_aliases match (supports cross-source & legacy_v1_uid aliases).
    if (!existing) {
      const findAlias = db.query<ExistingSourceRow, [string, string, string, string]>(
        `select sr.id, sr.external_id, sr.lifecycle, sr.txn_date, sr.posted_date, sr.amount_minor, sr.currency,
                  sr.desc, sr.norm_desc, sr.memo, sr.fingerprint, sr.raw_json
           from txn_aliases a
           join source_record sr on sr.id = a.source_record_id
           where a.entity = ? and a.source_kind = ? and a.external_account_id = ? and a.alias_key = ?`,
      );
      for (const { sourceKind, aliasKey } of lookupAliases) {
        const hit = findAlias.get(input.entity, sourceKind, input.externalAccountId, aliasKey);
        if (hit) {
          existing = hit;
          matchedBy = "alias";
          break;
        }
      }
    }

    // Layer 3: strictIdChecking fuzzy handoff across distinct source_kinds (±3 days, external_id IS NULL, compatible desc).
    if (!existing && input.fuzzyHandoff) {
      const candidates = db
        .query<ExistingSourceRow, [string, string, string, number, string, string, string, string]>(
          `select sr.id, sr.external_id, sr.lifecycle, sr.txn_date, sr.posted_date, sr.amount_minor, sr.currency,
                    sr.desc, sr.norm_desc, sr.memo, sr.fingerprint, sr.raw_json
             from source_record sr
             where sr.entity = ?
               and sr.external_account_id = ?
               and sr.currency = ?
               and sr.amount_minor = ?
               and sr.external_id is null
               and sr.lifecycle not in ('void', 'reconciled', 'closed')
               and abs(julianday(sr.txn_date) - julianday(?)) <= 3
               and not exists (
                 select 1 from txn_aliases a
                 where a.source_record_id = sr.id
                   and a.entity = ?
                   and a.source_kind = ?
               )
             order by
               case when sr.lifecycle = 'pending' then 0 else 1 end,
               abs(julianday(sr.txn_date) - julianday(?)),
               sr.first_seen_at`,
        )
        .all(input.entity, input.externalAccountId, currency, input.amountMinor, input.txnDate, input.entity, input.sourceKind, input.txnDate);
      const compatible = candidates.find((c) => descMatchesForHandoff(c.norm_desc, normDesc));
      if (compatible) {
        existing = compatible;
        matchedBy = "fuzzy_handoff";
      }
    }

    if (!existing) {
      const id = v2Ulid();
      db.query(
        `insert into source_record (
            id, entity, provider, external_account_id, external_id, lifecycle,
            txn_date, posted_date, amount_minor, currency, desc, norm_desc, memo,
            fingerprint, raw_json, first_seen_at, updated_at
          ) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        id,
        input.entity,
        input.provider,
        input.externalAccountId,
        input.externalId ?? null,
        input.lifecycle,
        input.txnDate,
        input.postedDate ?? null,
        input.amountMinor,
        currency,
        input.desc,
        normDesc,
        input.memo ?? "",
        fingerprint,
        input.rawJson,
        now,
        now,
      );
      for (const key of writeAliases) {
        insertAlias.run(input.entity, input.sourceKind, input.externalAccountId, key, id, now);
      }
      return {
        id,
        action: "inserted",
        matchedBy: "new",
        previousLifecycle: null,
        lifecycle: input.lifecycle,
      };
    }

    const amountChanged = existing.amount_minor !== input.amountMinor;
    const providerDataChanged = amountChanged || existing.txn_date !== input.txnDate || existing.norm_desc !== normDesc;
    const isFuzzyHandoff = matchedBy === "fuzzy_handoff";
    const nextLifecycle = resolveLifecycle(existing, input.lifecycle, isFuzzyHandoff ? amountChanged : providerDataChanged, isFuzzyHandoff);
    const attachExternalId = existing.external_id === null && input.externalId != null && input.externalId !== "";
    const locked = existing.lifecycle === "closed" || existing.lifecycle === "reconciled";
    const closing =
      input.lifecycle === "closed" && (existing.lifecycle === "posted" || existing.lifecycle === "amended" || existing.lifecycle === "reconciled");
    const stalePendingSkipped = input.lifecycle === "pending" && existing.lifecycle !== "pending" && existing.lifecycle !== "void";
    const needsUpdate =
      nextLifecycle !== existing.lifecycle ||
      attachExternalId ||
      (existing.posted_date !== (input.postedDate ?? null) && (input.postedDate ?? null) !== null) ||
      existing.memo !== (input.memo ?? "") ||
      existing.raw_json !== input.rawJson ||
      providerDataChanged;

    // Always bind any new aliases under input.sourceKind to the existing immutable ULID.
    for (const key of writeAliases) {
      insertAlias.run(input.entity, input.sourceKind, input.externalAccountId, key, existing.id, now);
    }

    let didUpdateRow = false;
    if (needsUpdate) {
      if (locked) {
        if (attachExternalId && closing) {
          db.query("update source_record set provider = ?, external_id = ?, lifecycle = 'closed', updated_at = ? where id = ?").run(
            input.provider,
            input.externalId!,
            now,
            existing.id,
          );
          didUpdateRow = true;
        } else if (attachExternalId) {
          db.query("update source_record set provider = ?, external_id = ?, updated_at = ? where id = ?").run(
            input.provider,
            input.externalId!,
            now,
            existing.id,
          );
          didUpdateRow = true;
        } else if (closing) {
          db.query("update source_record set lifecycle = 'closed', updated_at = ? where id = ?").run(now, existing.id);
          didUpdateRow = true;
        }
      } else if (closing) {
        if (attachExternalId) {
          db.query("update source_record set provider = ?, external_id = ?, lifecycle = 'closed', updated_at = ? where id = ?").run(
            input.provider,
            input.externalId!,
            now,
            existing.id,
          );
        } else {
          db.query("update source_record set lifecycle = 'closed', updated_at = ? where id = ?").run(now, existing.id);
        }
        didUpdateRow = true;
      } else if (stalePendingSkipped) {
        // Do not overwrite posted/amended/reversed fields with stale pending snapshot.
      } else {
        db.query(
          `update source_record
             set provider = case when external_id is null and ? is not null then ? else provider end,
                 external_id = coalesce(external_id, ?),
                 lifecycle = ?,
                 txn_date = ?,
                 posted_date = coalesce(?, posted_date),
                 amount_minor = ?,
                 currency = ?,
                 desc = ?,
                 norm_desc = ?,
                 memo = ?,
                 fingerprint = ?,
                 raw_json = ?,
                 updated_at = ?
             where id = ?`,
        ).run(
          attachExternalId ? input.externalId! : null,
          input.provider,
          input.externalId ?? null,
          nextLifecycle,
          input.txnDate,
          input.postedDate ?? null,
          input.amountMinor,
          currency,
          input.desc,
          normDesc,
          input.memo ?? "",
          fingerprint,
          input.rawJson,
          now,
          existing.id,
        );
        didUpdateRow = true;
      }
    }

    const action: SourceRecordResult["action"] =
      locked && !didUpdateRow
        ? "unchanged"
        : stalePendingSkipped
          ? "unchanged"
          : nextLifecycle === "amended" && (existing.lifecycle !== "amended" || providerDataChanged)
            ? "amended"
            : didUpdateRow
              ? "updated"
              : "unchanged";

    return {
      id: existing.id,
      action,
      matchedBy,
      previousLifecycle: existing.lifecycle,
      lifecycle: nextLifecycle,
    };
  });
}

export interface PostingInput {
  entity?: string;
  accountId: string;
  amountMinor: number;
  currency: string;
  sourceRecordId?: string | null;
  memo?: string;
}

export interface JournalEntryInput {
  id?: string;
  entity: string;
  entryDate: string;
  kind: string;
  memo?: string;
  reversesId?: string | null;
  intercompanyRef?: string | null;
  createdAt?: string;
  postings: readonly PostingInput[];
}

export interface PostedEntryResult {
  entryId: string;
  postingIds: number[];
}

/**
 * Atomically insert a journal entry as `draft`, insert all postings (validated for entity match,
 * normalized currency, and non-zero integer minor units), then transition `status` to `'posted'`
 * so SQLite's balance, line-count, period-lock, and cross-entity triggers enforce invariants.
 */
export function postJournalEntry(db: Database, entry: JournalEntryInput): PostedEntryResult {
  assertValidIsoDate(entry.entryDate, "entryDate");
  if (entry.postings.length < 2) {
    throw new Error(`Journal entry requires at least 2 postings (got ${entry.postings.length})`);
  }
  for (const p of entry.postings) {
    if (p.entity !== undefined && p.entity !== entry.entity) {
      throw new Error(`Posting entity '${p.entity}' does not match journal_entry entity '${entry.entity}'`);
    }
    if (!Number.isInteger(p.amountMinor) || p.amountMinor === 0) {
      throw new Error(`Posting amountMinor must be a non-zero integer (got ${String(p.amountMinor)})`);
    }
  }
  const entryId = entry.id ?? v2Ulid();
  const createdAt = entry.createdAt ?? new Date().toISOString();

  return db
    .transaction((): PostedEntryResult => {
      db.query(
        `insert into journal_entry (
          id, entity, entry_date, kind, status, memo, reverses_id, intercompany_ref, created_at
        ) values (?, ?, ?, ?, 'draft', ?, ?, ?, ?)`,
      ).run(entryId, entry.entity, entry.entryDate, entry.kind, entry.memo ?? "", entry.reversesId ?? null, entry.intercompanyRef ?? null, createdAt);

      const insPosting = db.query(
        `insert into posting (entry_id, entity, account_id, amount_minor, currency, source_record_id, memo)
         values (?, ?, ?, ?, ?, ?, ?)`,
      );
      const postingIds: number[] = [];
      for (const p of entry.postings) {
        const res = insPosting.run(entryId, entry.entity, p.accountId, p.amountMinor, normalizeCurrency(p.currency), p.sourceRecordId ?? null, p.memo ?? "");
        postingIds.push(Number(res.lastInsertRowid));
      }

      db.query("update journal_entry set status = 'posted' where id = ?").run(entryId);
      return { entryId, postingIds };
    })
    .immediate();
}

export interface ReversalResult {
  originalEntryId: string;
  reversalEntryId: string;
  postingIds: number[];
}

/**
 * Mark a posted journal entry as `'reversed'` and atomically post a negated counter-entry
 * (`reverses_id = entryId`) on `reversalDate`. Respects period locks and validates calendar date.
 */
export function reverseJournalEntry(db: Database, entryId: string, reversalDate: string, memo?: string): ReversalResult {
  assertValidIsoDate(reversalDate, "reversalDate");
  return db
    .transaction((): ReversalResult => {
      const orig = db
        .query<
          {
            id: string;
            entity: string;
            entry_date: string;
            kind: string;
            status: JournalStatus;
            memo: string;
            intercompany_ref: string | null;
          },
          [string]
        >("select id, entity, entry_date, kind, status, memo, intercompany_ref from journal_entry where id = ?")
        .get(entryId);
      if (!orig) throw new Error(`Unknown journal_entry: ${entryId}`);
      if (orig.status !== "posted") {
        throw new Error(`Cannot reverse journal_entry ${entryId} with status '${orig.status}'`);
      }

      const lock = db.query<{ closed_through: string }, [string]>("select closed_through from period_lock where entity = ?").get(orig.entity);
      if (lock && reversalDate <= lock.closed_through) {
        throw new Error(`Cannot reverse into locked period (closed through ${lock.closed_through})`);
      }

      const origPostings = db
        .query<
          {
            entity: string;
            account_id: string;
            amount_minor: number;
            currency: string;
            source_record_id: string | null;
            memo: string;
          },
          [string]
        >("select entity, account_id, amount_minor, currency, source_record_id, memo from posting where entry_id = ? order by id")
        .all(entryId);

      db.query("update journal_entry set status = 'reversed' where id = ?").run(entryId);

      const reversalEntryId = v2Ulid();
      const createdAt = new Date().toISOString();
      db.query(
        `insert into journal_entry (
          id, entity, entry_date, kind, status, memo, reverses_id, intercompany_ref, created_at
        ) values (?, ?, ?, 'reversal', 'draft', ?, ?, ?, ?)`,
      ).run(
        reversalEntryId,
        orig.entity,
        reversalDate,
        memo ?? (orig.memo ? `Reversal: ${orig.memo}` : `Reversal of ${entryId}`),
        entryId,
        orig.intercompany_ref,
        createdAt,
      );

      const insPosting = db.query(
        `insert into posting (entry_id, entity, account_id, amount_minor, currency, source_record_id, memo)
         values (?, ?, ?, ?, ?, ?, ?)`,
      );
      const postingIds: number[] = [];
      for (const p of origPostings) {
        const res = insPosting.run(reversalEntryId, orig.entity, p.account_id, -p.amount_minor, normalizeCurrency(p.currency), p.source_record_id, p.memo);
        postingIds.push(Number(res.lastInsertRowid));
      }

      db.query("update journal_entry set status = 'posted' where id = ?").run(reversalEntryId);
      return { originalEntryId: entryId, reversalEntryId, postingIds };
    })
    .immediate();
}

/** Record the start of a provider sync run (`complete = 0` until explicitly finished). */
export function startSyncRun(db: Database, entity: string, provider: string, startedAt = new Date().toISOString()): string {
  const id = v2Ulid();
  db.query("insert into sync_runs (id, entity, provider, started_at, complete, rows_seen) values (?, ?, ?, ?, 0, 0)").run(id, entity, provider, startedAt);
  return id;
}

/** Mark a sync run finished with explicit completeness and row count. */
export function finishSyncRun(db: Database, runId: string, result: { complete: boolean; rowsSeen: number; error?: string | null; finishedAt?: string }): void {
  const finishedAt = result.finishedAt ?? new Date().toISOString();
  const res = db
    .query("update sync_runs set finished_at = ?, complete = ?, rows_seen = ?, error = ? where id = ?")
    .run(finishedAt, result.complete ? 1 : 0, result.rowsSeen, result.error ?? null, runId);
  if (res.changes === 0) throw new Error(`Unknown sync_run: ${runId}`);
}

/**
 * Expire pending source records that were absent from a sync snapshot (atomic transaction).
 * REFUSES to void anything unless `sync_runs.complete = 1` for the given `runId`.
 */
export function voidMissingPending(
  db: Database,
  params: {
    entity: string;
    provider: string;
    externalAccountId: string;
    seenRecordIds: readonly string[];
    runId: string;
    now?: string;
  },
): { voidedIds: string[] } {
  return inTx(db, (): { voidedIds: string[] } => {
    const run = db
      .query<{ entity: string; provider: string; complete: number }, [string]>("select entity, provider, complete from sync_runs where id = ?")
      .get(params.runId);
    if (!run) throw new Error(`Unknown sync_run: ${params.runId}`);
    if (run.entity !== params.entity || run.provider !== params.provider) {
      throw new Error(`sync_run ${params.runId} does not match (${params.entity}, ${params.provider})`);
    }
    if (run.complete !== 1) {
      throw new Error(`Refusing to void pending rows: sync_run ${params.runId} is incomplete (complete=${run.complete})`);
    }

    const seen = new Set(params.seenRecordIds);
    const candidates = db
      .query<{ id: string }, [string, string, string]>(
        `select id from source_record
           where entity = ? and provider = ? and external_account_id = ? and lifecycle = 'pending'`,
      )
      .all(params.entity, params.provider, params.externalAccountId);

    const voidedIds: string[] = [];
    const now = params.now ?? new Date().toISOString();
    const markVoid = db.query("update source_record set lifecycle = 'void', updated_at = ? where id = ?");
    for (const row of candidates) {
      if (!seen.has(row.id)) {
        markVoid.run(now, row.id);
        voidedIds.push(row.id);
      }
    }
    return { voidedIds };
  });
}
