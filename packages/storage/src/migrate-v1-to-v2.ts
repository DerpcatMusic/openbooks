// Idempotent zero-loss migration from OpenBooks v1 tables (`entity`, `txn`, `doc`, `rule`, `statement`)
// to the v2 double-entry SQLite schema using the real v1 `ledger()` classifier so every rule, override,
// split, card-bill, auto-payoff, and auto-pair categorization is preserved faithfully.
// NEVER reads, decrypts, modifies, or deletes `secret` rows or any legacy v1 table.
import type { Database } from "bun:sqlite";
import { baseId, ledger, type Coa } from "@openbooks/core";
import type { RuleInput, SplitsDoc, StoredTxn, TagsDoc, Txn } from "@openbooks/schema";
import { ensureV2Schema } from "./schema-v2.ts";
import { canonicalFingerprint, normalizeCurrency, normalizeDesc, postJournalEntry, reverseJournalEntry, v2ToMinor, v2Ulid } from "./v2-repo.ts";

type AccountKind = "asset" | "liability" | "equity" | "revenue" | "expense";

export interface SkippedManualJournal {
  entity: string;
  id: string;
  date: string;
  memo: string;
  reason: string;
  residualMinor?: number;
}

export interface AccountDiff {
  entity: string;
  account: string;
  currency: string;
  v1Minor: number;
  v2Minor: number;
  diffMinor: number;
}

export interface UnbalancedEntry {
  entryId: string;
  currency: string;
  residualMinor: number;
}

export interface EntityClassificationStats {
  entity: string;
  total: number;
  categorized: number;
  ask: number;
}

export interface OracleDiffReport {
  ok: boolean;
  accountCount: number;
  accountDiffs: AccountDiff[];
  unbalancedEntries: UnbalancedEntry[];
  underPostedEntries: { entryId: string; postingCount: number }[];
  v1TxnCount: number;
  v2SourceRecordCount: number;
  v2AliasCount: number;
  v2RuleCount: number;
  categorizationStats: EntityClassificationStats[];
}

export interface MigrationReport {
  entities: number;
  sourceRecords: number;
  aliases: number;
  journalEntries: number;
  postings: number;
  rules: number;
  tags: number;
  periodLocks: number;
  matchLinks: number;
  postingTags: number;
  skippedManualJournals: SkippedManualJournal[];
  perAccountDiffs: AccountDiff[];
}

interface V1EntityRow {
  id: string;
  meta: string;
}

interface V1TxnRow {
  entity: string;
  id: string;
  date: string;
  amount: number;
  account: string;
  desc: string;
  source: string;
  data: string;
}

interface V1DocRow {
  entity: string;
  name: string;
  value: string;
}

interface V1RuleRow {
  entity: string;
  pos: number;
  match: string;
  category: string;
}

interface V1JournalLine {
  account: string;
  debit?: number;
  credit?: number;
}

interface V1JournalEntry {
  id: string;
  date: string;
  memo?: string;
  lines?: V1JournalLine[];
}

interface V1TransferPair {
  out: string;
  in: string;
}

interface EntityV1Inputs {
  id: string;
  currency: string;
  docs: Map<string, string>;
  coa: Coa;
  rules: RuleInput[];
  overrides: Record<string, string>;
  splits: SplitsDoc;
  manualJournal: V1JournalEntry[];
  tagsDoc: TagsDoc | null;
  transfersDoc: { confirmed?: V1TransferPair[]; rejected?: V1TransferPair[] };
  startDate?: string;
  closeDate: string | null;
  rawTxns: V1TxnRow[];
  storedTxns: StoredTxn[];
  ledgerRows: Txn[];
}

const CARD_ACCOUNT_RE = /\b(credit|card|cards|visa|amex|american express|mastercard|isracard|leumi ?card|max|cal|diners)\b|כרטיס|ישראכרט|ויזה|מקס/i;

function inferAccountKind(accountId: string): AccountKind {
  const colon = accountId.indexOf(":");
  if (colon < 0) return CARD_ACCOUNT_RE.test(accountId) ? "liability" : "asset";
  const prefix = accountId.slice(0, colon).toLowerCase();
  if (prefix === "expense" || prefix === "cogs") return "expense";
  if (prefix === "revenue" || prefix === "business" || prefix === "income" || prefix === "other-income" || prefix === "capital" || prefix === "exempt") {
    return "revenue";
  }
  if (prefix === "equity" || prefix === "own" || prefix === "personal") return "equity";
  if (prefix === "card" || prefix === "loan" || prefix === "liability") return "liability";
  return "asset";
}

function canonicalV2Category(category: string, amountMinor: number): string {
  if (!category || category === "ask") return amountMinor >= 0 ? "income:ask" : "expense:ask";
  return category;
}

function splitEntityRef(ref: string, fallbackEntity: string): { entity: string; ref: string } {
  const slash = ref.indexOf("/");
  if (slash > 0 && slash < ref.length - 1) {
    return { entity: ref.slice(0, slash), ref: ref.slice(slash + 1) };
  }
  return { entity: fallbackEntity, ref };
}

function parseJson<T>(raw: string | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function loadEntityV1Inputs(db: Database): EntityV1Inputs[] {
  const entities = db.query<V1EntityRow, []>("select id, meta from entity order by id").all();
  const docsByEntity = new Map<string, Map<string, string>>();
  for (const d of db.query<V1DocRow, []>("select entity, name, value from doc order by entity, name").all()) {
    let m = docsByEntity.get(d.entity);
    if (!m) {
      m = new Map();
      docsByEntity.set(d.entity, m);
    }
    m.set(d.name, d.value);
  }

  return entities.map((ent) => {
    const meta = parseJson<{ currency?: string }>(ent.meta, {});
    const currency = normalizeCurrency(meta.currency || "USD");
    const docs = docsByEntity.get(ent.id) ?? new Map<string, string>();
    const coa = parseJson<Coa>(docs.get("coa"), {});
    const overrides = parseJson<Record<string, string>>(docs.get("overrides"), {});
    const splits = parseJson<SplitsDoc>(docs.get("splits"), {});
    const manualJournal = parseJson<V1JournalEntry[]>(docs.get("journal"), []);
    const tagsDoc = parseJson<TagsDoc | null>(docs.get("tags"), null);
    const transfersDoc = parseJson<{ confirmed?: V1TransferPair[]; rejected?: V1TransferPair[] }>(docs.get("transfers"), {});
    const booksDoc = parseJson<{ startDate?: string; closeDate?: string | null }>(docs.get("books"), {});
    const rawCloseDoc = parseJson<string | null>(docs.get("closeDate"), null);
    const closeDate = (typeof booksDoc.closeDate === "string" && booksDoc.closeDate) || (typeof rawCloseDoc === "string" && rawCloseDoc) || null;

    // Mirror packages/storage/src/books.ts:103-109 exactly:
    // once doc("rules") exists, the frozen legacy `rule` table is ignored so deleted rules are never resurrected.
    const rules: RuleInput[] = docs.has("rules")
      ? parseJson<RuleInput[]>(docs.get("rules"), [])
      : db
          .query<V1RuleRow, [string]>("select entity, pos, match, category from rule where entity = ? order by pos")
          .all(ent.id)
          .map((r) => [r.match, r.category] as const);

    const rawTxns = db
      .query<V1TxnRow, [string]>("select entity, id, date, amount, account, desc, source, data from txn where entity = ? order by date, rowid")
      .all(ent.id);

    // Ensure minimal synthetic v1 rows missing fields inside `data` still flow through v1 `ledger()`.
    const storedTxns: StoredTxn[] = rawTxns.map((r) => {
      const parsed = parseJson<Partial<StoredTxn>>(r.data, {});
      return {
        ...parsed,
        id: parsed.id ?? r.id,
        date: parsed.date ?? r.date,
        amount: parsed.amount ?? r.amount,
        account: parsed.account ?? r.account,
        desc: parsed.desc ?? r.desc,
        source: parsed.source ?? r.source,
        file: parsed.file ?? "",
        page: parsed.page ?? 0,
      };
    });

    const ledgerRows = ledger(storedTxns, overrides, rules, [], tagsDoc ?? undefined, {
      entity: ent.id,
      splits,
      coa,
      from: booksDoc.startDate,
      transfers: transfersDoc,
      close: closeDate,
    });

    return {
      id: ent.id,
      currency,
      docs,
      coa,
      rules,
      overrides,
      splits,
      manualJournal,
      tagsDoc,
      transfersDoc,
      startDate: booksDoc.startDate,
      closeDate,
      rawTxns,
      storedTxns,
      ledgerRows,
    };
  });
}

function splitIndexOf(ledgerId: string): number {
  const tilde = ledgerId.indexOf("~");
  if (tilde < 0) return -1;
  const idx = Number(ledgerId.slice(tilde + 1));
  return Number.isInteger(idx) && idx >= 0 ? idx : -1;
}

/**
 * Migrate v1 `entity`, `txn`, `doc`, and `rule` tables into v2 double-entry tables idempotently,
 * using real v1 `ledger()` classifications. Leaves `secret` and all v1 tables completely untouched.
 */
export function migrateV1ToV2(db: Database, opts?: { actor?: string }): MigrationReport {
  ensureV2Schema(db);
  const actor = opts?.actor ?? "migrate-v1-to-v2";
  const now = new Date().toISOString();

  const skippedManualJournals: SkippedManualJournal[] = [];

  db.transaction(() => {
    const entityInputs = loadEntityV1Inputs(db);

    const ensureAccount = db.query(
      `insert into v2_account (entity, id, kind, subtype, currency, name, code, tax_rule, archived)
       values (?, ?, ?, ?, ?, ?, ?, ?, ?)
       on conflict(entity, id) do update set
         subtype = coalesce(excluded.subtype, v2_account.subtype),
         name = coalesce(excluded.name, v2_account.name),
         code = coalesce(excluded.code, v2_account.code),
         tax_rule = coalesce(excluded.tax_rule, v2_account.tax_rule),
         archived = max(v2_account.archived, excluded.archived)`,
    );
    const upsertTag = db.query(
      `insert into v2_tag (entity, id, name, group_name, tax_rule, related_party, meta_json)
       values (?, ?, ?, ?, ?, ?, ?)
       on conflict(entity, id) do update set
         name = excluded.name,
         group_name = excluded.group_name,
         tax_rule = excluded.tax_rule,
         related_party = excluded.related_party,
         meta_json = excluded.meta_json`,
    );
    const pendingPeriodLocks: Array<{ entity: string; closedThrough: string }> = [];

    // Pass 1: migrate accounts, tags, rules, source_records, txn_aliases, journal_entries, postings, posting_tags.
    for (const ent of entityInputs) {
      if (ent.closeDate) pendingPeriodLocks.push({ entity: ent.id, closedThrough: ent.closeDate });

      for (const [acctId, info] of Object.entries(ent.coa)) {
        ensureAccount.run(
          ent.id,
          acctId,
          inferAccountKind(acctId),
          info.subtype ?? null,
          null,
          info.name ?? null,
          info.code !== undefined ? String(info.code) : null,
          info.taxRule ?? null,
          info.archived ? 1 : 0,
        );
      }

      // Migrate tag definitions + group names.
      const knownTagIds = new Set<string>();
      if (ent.tagsDoc) {
        const groupNames = new Map((ent.tagsDoc.groups ?? []).map((g) => [g.id, g.name]));
        for (const tag of ent.tagsDoc.tags ?? []) {
          knownTagIds.add(tag.id);
          const meta: Record<string, unknown> = {};
          if (tag.color !== undefined) meta.color = tag.color;
          if (tag.inactive !== undefined) meta.inactive = tag.inactive;
          if (tag.tax !== undefined) meta.tax = tag.tax;
          if (tag.group !== undefined) meta.group = tag.group;
          upsertTag.run(
            ent.id,
            tag.id,
            tag.name,
            tag.group ? (groupNames.get(tag.group) ?? tag.group) : null,
            tag.tax?.rule ?? null,
            tag.relatedParty ? 1 : 0,
            JSON.stringify(meta),
          );
        }
      }

      // Migrate effective rules (doc("rules") takes strict precedence over frozen legacy `rule` table).
      const insRule = db.query("insert or ignore into v2_rule (entity, pos, rule_json) values (?, ?, ?)");
      ent.rules.forEach((rule, pos) => {
        insRule.run(ent.id, pos, JSON.stringify(rule));
      });

      // Index v1 ledger rows by base txn id (preserves splits + exact rule/override/auto-transfer classifications).
      const ledgerByBaseId = new Map<string, Txn[]>();
      for (const row of ent.ledgerRows) {
        const base = baseId(row.id);
        let list = ledgerByBaseId.get(base);
        if (!list) {
          list = [];
          ledgerByBaseId.set(base, list);
        }
        list.push(row);
      }

      const findLegacyAlias = db.query<{ source_record_id: string }, [string, string, string]>(
        `select source_record_id from txn_aliases
         where entity = ? and source_kind = 'legacy_v1_uid' and external_account_id = ? and alias_key = ?`,
      );
      const insSource = db.query(
        `insert into source_record (
          id, entity, provider, external_account_id, external_id, lifecycle,
          txn_date, posted_date, amount_minor, currency, desc, norm_desc, memo,
          fingerprint, raw_json, first_seen_at, updated_at
        ) values (?, ?, ?, ?, null, 'posted', ?, null, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      const insAlias = db.query(
        `insert or ignore into txn_aliases (entity, source_kind, external_account_id, alias_key, source_record_id, created_at)
         values (?, 'legacy_v1_uid', ?, ?, ?, ?)`,
      );
      const getActiveEntryForSource = db.query<{ id: string; entry_date: string }, [string, string]>(
        `select distinct je.id, je.entry_date
         from journal_entry je
         join posting p on p.entry_id = je.id
         where je.entity = ? and je.kind = 'bank_txn' and je.status = 'posted' and p.source_record_id = ?
         order by je.created_at desc
         limit 1`,
      );
      const getEntryPostingsSig = db.query<{ account_id: string; amount_minor: number; currency: string }, [string]>(
        "select account_id, amount_minor, currency from posting where entry_id = ? order by id",
      );
      const insTag = db.query("insert or ignore into posting_tag (posting_id, tag) values (?, ?)");
      const getSourcePostings = db.query<{ id: number; memo: string }, [string]>(
        `select p.id, p.memo
         from posting p
         join journal_entry je on je.id = p.entry_id
         where p.source_record_id = ? and je.kind = 'bank_txn' and je.status = 'posted'
         order by p.id`,
      );

      const legacyToSourceId = new Map<string, string>();
      const liveSourceIds = new Set<string>();
      const splitTagsBySource = new Map<string, Map<number, string[]>>();

      for (const txn of ent.rawTxns) {
        const data = parseJson<{ currency?: string; memo?: string }>(txn.data, {});
        const currency = normalizeCurrency(data.currency || ent.currency);
        const amountMinor = v2ToMinor(txn.amount, currency);
        const normDesc = normalizeDesc(txn.desc ?? "");
        const provider = txn.source || "legacy";

        ensureAccount.run(ent.id, txn.account, inferAccountKind(txn.account), null, currency, txn.account, null, null, 0);

        let sourceRecordId = findLegacyAlias.get(ent.id, txn.account, txn.id)?.source_record_id;
        if (!sourceRecordId) {
          sourceRecordId = v2Ulid();
          const fp = canonicalFingerprint({
            provider,
            externalAccountId: txn.account,
            localDate: txn.date,
            amountMinor,
            normDesc,
            occurrence: 0,
          });
          insSource.run(
            sourceRecordId,
            ent.id,
            provider,
            txn.account,
            txn.date,
            amountMinor,
            currency,
            txn.desc ?? "",
            normDesc,
            data.memo ?? "",
            fp,
            txn.data,
            now,
            now,
          );
          insAlias.run(ent.id, txn.account, txn.id, sourceRecordId, now);
        }
        legacyToSourceId.set(txn.id, sourceRecordId);
        liveSourceIds.add(sourceRecordId);

        const classifiedRows = ledgerByBaseId.get(txn.id) ?? [];
        if (classifiedRows.length === 0 || amountMinor === 0) continue;

        // Track split-line tags keyed by original split index `i` (from `ledger()` row id `${txnId}~${i}`).
        const splitLines = ent.splits[txn.id];
        const isSplit = classifiedRows.length > 1 || classifiedRows[0]!.id.includes("~");
        if (isSplit && Array.isArray(splitLines)) {
          const perSplit = new Map<number, string[]>();
          for (const r of classifiedRows) {
            const idx = splitIndexOf(r.id);
            const rawTags = idx >= 0 ? (splitLines[idx]?.tags ?? []) : [];
            const validTags = rawTags.filter((t: string) => !ent.tagsDoc || knownTagIds.has(t));
            if (idx >= 0 && validTags.length > 0) perSplit.set(idx, validTags);
          }
          if (perSplit.size > 0) splitTagsBySource.set(sourceRecordId, perSplit);
        }

        const postings: Array<{
          accountId: string;
          amountMinor: number;
          currency: string;
          sourceRecordId: string;
          memo: string;
        }> = [
          {
            accountId: txn.account,
            amountMinor,
            currency,
            sourceRecordId,
            memo: data.memo ?? "",
          },
        ];

        if (isSplit) {
          const contraLines = classifiedRows
            .map((r) => ({
              idx: splitIndexOf(r.id),
              minor: v2ToMinor(r.amount, currency),
              account: r.category,
              memo: r.memo ?? "",
            }))
            .filter((c) => c.minor !== 0);

          for (const c of contraLines) {
            const cat = canonicalV2Category(c.account, c.minor);
            ensureAccount.run(ent.id, cat, inferAccountKind(cat), null, null, null, null, null, 0);
            const splitMemo = c.idx >= 0 ? (c.memo ? `split:${c.idx} ${c.memo}` : `split:${c.idx}`) : c.memo;
            postings.push({
              accountId: cat,
              amountMinor: -c.minor,
              currency,
              sourceRecordId,
              memo: splitMemo,
            });
          }
        } else {
          const r = classifiedRows[0]!;
          const cat = canonicalV2Category(r.category, amountMinor);
          ensureAccount.run(ent.id, cat, inferAccountKind(cat), null, null, null, null, null, 0);
          postings.push({
            accountId: cat,
            amountMinor: -amountMinor,
            currency,
            sourceRecordId,
            memo: r.memo ?? data.memo ?? "",
          });
        }

        const expectedSig = postings.map((p) => `${p.accountId}|${p.amountMinor}|${p.currency}`).join(";");
        const activeEntry = getActiveEntryForSource.get(ent.id, sourceRecordId);
        let needPost = true;
        let useFreshId = false;
        if (activeEntry) {
          const actualSig = getEntryPostingsSig
            .all(activeEntry.id)
            .map((p) => `${p.account_id}|${p.amount_minor}|${p.currency}`)
            .join(";");
          if (actualSig === expectedSig && activeEntry.entry_date === txn.date) {
            needPost = false;
          } else if (!ent.closeDate || (activeEntry.entry_date > ent.closeDate && txn.date > ent.closeDate)) {
            reverseJournalEntry(db, activeEntry.id, activeEntry.entry_date, "Reclassified");
            useFreshId = true;
          } else {
            needPost = false; // respect locked closed period
          }
        } else {
          // If a historical deterministic id was previously reversed, mint a fresh ULID for the replacement entry.
          const hadDeterministic = db
            .query<{ n: number }, [string]>("select count(*) as n from journal_entry where id = ?")
            .get(`v1-txn:${ent.id}:${txn.id}`)?.n;
          useFreshId = (hadDeterministic ?? 0) > 0;
        }

        if (needPost) {
          const posted = postJournalEntry(db, {
            id: useFreshId ? v2Ulid() : `v1-txn:${ent.id}:${txn.id}`,
            entity: ent.id,
            entryDate: txn.date,
            kind: "bank_txn",
            memo: txn.desc ?? "",
            createdAt: now,
            postings,
          });

          // Apply split-line tags using the original split index `i`.
          const perSplit = splitTagsBySource.get(sourceRecordId);
          if (perSplit && isSplit) {
            const nonZeroContra = classifiedRows.map((r) => ({ idx: splitIndexOf(r.id), minor: v2ToMinor(r.amount, currency) })).filter((c) => c.minor !== 0);
            nonZeroContra.forEach((c, pos) => {
              const pId = posted.postingIds[pos + 1];
              const tags = perSplit.get(c.idx);
              if (pId && tags) {
                for (const tag of tags) insTag.run(pId, tag);
              }
            });
          }
        }
      }

      // Reverse any active bank_txn journal entries whose source_record no longer exists in v1 txn (e.g., deleted/moved statement file).
      const activeBankEntries = db
        .query<{ id: string; entry_date: string; source_record_id: string | null }, [string]>(
          `select distinct je.id, je.entry_date, p.source_record_id
           from journal_entry je
           join posting p on p.entry_id = je.id
           where je.entity = ? and je.kind = 'bank_txn' and je.status = 'posted' and p.source_record_id is not null`,
        )
        .all(ent.id);
      const voidSource = db.query("update source_record set lifecycle = 'void', updated_at = ? where id = ? and lifecycle != 'void'");
      const reversedIds = new Set<string>();
      for (const ae of activeBankEntries) {
        if (!ae.source_record_id || liveSourceIds.has(ae.source_record_id)) continue;
        if (reversedIds.has(ae.id)) continue;
        if (ent.closeDate && ae.entry_date <= ent.closeDate) continue;
        reverseJournalEntry(db, ae.id, ae.entry_date, "Removed source statement");
        voidSource.run(now, ae.source_record_id);
        reversedIds.add(ae.id);
      }

      // Migrate tags from doc("tags").on (filtered to valid tag definitions, mirroring ledger.ts:73).
      const tagOn = ent.tagsDoc?.on ?? {};
      for (const [ref, rawTags] of Object.entries(tagOn)) {
        if (!Array.isArray(rawTags) || rawTags.length === 0) continue;
        const tags = ent.tagsDoc ? rawTags.filter((t: string) => knownTagIds.has(t)) : rawTags;
        if (tags.length === 0) continue;

        const base = baseId(ref);
        const idx = splitIndexOf(ref);
        const sourceRecordId = legacyToSourceId.get(base);
        if (!sourceRecordId) continue;

        const postings = getSourcePostings.all(sourceRecordId);
        if (postings.length === 0) continue;

        const contra = postings.slice(1);
        let targets: number[];
        if (idx >= 0) {
          const match = contra.find((p) => p.memo === `split:${idx}` || p.memo.startsWith(`split:${idx} `));
          targets = match ? [match.id] : [];
        } else {
          targets = (contra.length > 0 ? contra : postings).map((p) => p.id);
        }
        for (const pId of targets) {
          for (const tag of tags) insTag.run(pId, tag);
        }
      }

      // Migrate manual journal entries from doc("journal").
      const hasEntry = db.query<{ id: string }, [string]>("select id from journal_entry where id = ?");
      for (const je of ent.manualJournal) {
        const entryId = `v1-je:${ent.id}:${je.id}`;
        if (hasEntry.get(entryId)) continue;

        const lines = (je.lines ?? [])
          .map((l) => ({
            accountId: l.account,
            amountMinor: v2ToMinor((l.debit ?? 0) - (l.credit ?? 0), ent.currency),
            currency: ent.currency,
          }))
          .filter((l) => l.amountMinor !== 0);

        if (lines.length < 2) {
          skippedManualJournals.push({
            entity: ent.id,
            id: je.id,
            date: je.date,
            memo: je.memo ?? "",
            reason: `needs at least 2 non-zero lines (got ${lines.length})`,
          });
          continue;
        }
        const sum = lines.reduce((acc, l) => acc + l.amountMinor, 0);
        if (sum !== 0) {
          skippedManualJournals.push({
            entity: ent.id,
            id: je.id,
            date: je.date,
            memo: je.memo ?? "",
            reason: "unbalanced manual journal entry",
            residualMinor: sum,
          });
          continue;
        }
        for (const l of lines) {
          ensureAccount.run(ent.id, l.accountId, inferAccountKind(l.accountId), null, null, null, null, null, 0);
        }
        postJournalEntry(db, {
          id: entryId,
          entity: ent.id,
          entryDate: je.date,
          kind: "manual_journal",
          memo: je.memo ?? "",
          createdAt: now,
          postings: lines,
        });
      }
    }

    // Pass 2: migrate doc("transfers") AFTER every entity's source_record + txn_aliases exist,
    // deduplicating mirrored cross-entity pairs cleanly with zero raw legacy UIDs left when resolvable.
    const resolveAlias = db.query<{ source_record_id: string }, [string, string]>(
      `select source_record_id from txn_aliases
       where entity = ? and source_kind = 'legacy_v1_uid' and alias_key = ? limit 1`,
    );
    const insMatchLink = db.query(
      `insert or ignore into match_link (
        id, kind, left_entity, left_ref, right_entity, right_ref,
        fee_posting_id, confidence, status, before_snapshot_json, created_at, updated_at
      ) values (?, 'transfer', ?, ?, ?, ?, null, 1, ?, null, ?, ?)`,
    );
    for (const ent of entityInputs) {
      for (const status of ["confirmed", "rejected"] as const) {
        for (const p of ent.transfersDoc[status] ?? []) {
          const left = splitEntityRef(p.out, ent.id);
          const right = splitEntityRef(p.in, ent.id);
          const leftRef = resolveAlias.get(left.entity, left.ref)?.source_record_id ?? left.ref;
          const rightRef = resolveAlias.get(right.entity, right.ref)?.source_record_id ?? right.ref;
          const id = `v1-ml:transfer:${left.entity}:${leftRef}:${right.entity}:${rightRef}`;
          insMatchLink.run(id, left.entity, leftRef, right.entity, rightRef, status, now, now);
        }
      }
    }

    // Apply period locks ONLY AFTER all historical migrated journal entries are posted.
    const upsertLock = db.query(
      `insert into period_lock (entity, closed_through, locked_at, actor)
       values (?, ?, ?, ?)
       on conflict(entity) do update set
         closed_through = excluded.closed_through,
         locked_at = excluded.locked_at,
         actor = excluded.actor`,
    );
    for (const lock of pendingPeriodLocks) {
      upsertLock.run(lock.entity, lock.closedThrough, now, actor);
    }
  }).immediate();

  const oracle = verifyV1VsV2Oracle(db);
  const count = (sql: string) => db.query<{ n: number }, []>(sql).get()!.n;

  return {
    entities: count("select count(*) as n from entity"),
    sourceRecords: count("select count(*) as n from source_record"),
    aliases: count("select count(*) as n from txn_aliases"),
    journalEntries: count("select count(*) as n from journal_entry"),
    postings: count("select count(*) as n from posting"),
    rules: count("select count(*) as n from v2_rule"),
    tags: count("select count(*) as n from v2_tag"),
    periodLocks: count("select count(*) as n from period_lock"),
    matchLinks: count("select count(*) as n from match_link"),
    postingTags: count("select count(*) as n from posting_tag"),
    skippedManualJournals,
    perAccountDiffs: oracle.accountDiffs,
  };
}

/**
 * Independent full-ledger differential oracle:
 * compares ALL accounts (bank/card assets/liabilities AND every P&L / category / transfer / equity account)
 * produced by real v1 `ledger()` + balanced `doc("journal")` against v2 `posting` sums per
 * `(entity, account_id, currency)` in exact integer minor units, and asserts every v2 `journal_entry`
 * sums to 0 per currency with >= 2 postings.
 */
export function verifyV1VsV2Oracle(db: Database): OracleDiffReport {
  const entityInputs = loadEntityV1Inputs(db);
  const v1Totals = new Map<string, { entity: string; account: string; currency: string; minor: number }>();
  const keyOf = (entity: string, account: string, currency: string) => `${entity}\0${account}\0${currency}`;
  const addV1 = (entity: string, account: string, currency: string, delta: number) => {
    if (delta === 0) return;
    const k = keyOf(entity, account, currency);
    const prev = v1Totals.get(k);
    if (prev) prev.minor += delta;
    else v1Totals.set(k, { entity, account, currency, minor: delta });
  };

  let v1TxnCount = 0;
  const categorizationStats: EntityClassificationStats[] = [];

  for (const ent of entityInputs) {
    v1TxnCount += ent.rawTxns.length;
    let total = 0;
    let ask = 0;

    for (const r of ent.ledgerRows) {
      const currency = normalizeCurrency(r.currency || ent.currency);
      const minor = v2ToMinor(r.amount, currency);
      if (minor === 0) continue;
      total += 1;
      if (!r.category || r.category === "ask") ask += 1;

      const cat = canonicalV2Category(r.category, minor);
      addV1(ent.id, r.account, currency, minor);
      addV1(ent.id, cat, currency, -minor);
    }

    for (const je of ent.manualJournal) {
      const lines = (je.lines ?? [])
        .map((l) => ({
          account: l.account,
          minor: v2ToMinor((l.debit ?? 0) - (l.credit ?? 0), ent.currency),
        }))
        .filter((l) => l.minor !== 0);
      if (lines.length < 2) continue;
      const sum = lines.reduce((acc, l) => acc + l.minor, 0);
      if (sum !== 0) continue;
      for (const l of lines) addV1(ent.id, l.account, ent.currency, l.minor);
    }

    categorizationStats.push({ entity: ent.id, total, categorized: total - ask, ask });
  }

  const v2Totals = new Map<string, { entity: string; account: string; currency: string; minor: number }>();
  const v2Rows = db
    .query<{ entity: string; account_id: string; currency: string; total_minor: number }, []>(
      `select p.entity, p.account_id, p.currency, sum(p.amount_minor) as total_minor
       from posting p
       join journal_entry je on je.id = p.entry_id
       where je.kind in ('bank_txn', 'manual_journal', 'reversal')
       group by p.entity, p.account_id, p.currency`,
    )
    .all();

  for (const row of v2Rows) {
    if (row.total_minor === 0) continue;
    const k = keyOf(row.entity, row.account_id, row.currency);
    v2Totals.set(k, {
      entity: row.entity,
      account: row.account_id,
      currency: row.currency,
      minor: row.total_minor,
    });
  }

  const allKeys = new Set([...v1Totals.keys(), ...v2Totals.keys()]);
  const accountDiffs: AccountDiff[] = [];
  for (const k of allKeys) {
    const v1 = v1Totals.get(k);
    const v2 = v2Totals.get(k);
    const entity = v1?.entity ?? v2!.entity;
    const account = v1?.account ?? v2!.account;
    const currency = v1?.currency ?? v2!.currency;
    const v1Minor = v1?.minor ?? 0;
    const v2Minor = v2?.minor ?? 0;
    const diffMinor = v2Minor - v1Minor;
    if (diffMinor !== 0) {
      accountDiffs.push({ entity, account, currency, v1Minor, v2Minor, diffMinor });
    }
  }

  const unbalancedEntries = db
    .query<{ entry_id: string; currency: string; residual: number }, []>(
      `select entry_id, currency, sum(amount_minor) as residual
       from posting
       group by entry_id, currency
       having sum(amount_minor) != 0`,
    )
    .all()
    .map((r) => ({ entryId: r.entry_id, currency: r.currency, residualMinor: r.residual }));

  const underPostedEntries = db
    .query<{ entry_id: string; posting_count: number }, []>(
      `select je.id as entry_id, count(p.id) as posting_count
       from journal_entry je
       left join posting p on p.entry_id = je.id
       where je.status in ('posted', 'reversed')
       group by je.id
       having count(p.id) < 2`,
    )
    .all()
    .map((r) => ({ entryId: r.entry_id, postingCount: r.posting_count }));

  const count = (sql: string) => db.query<{ n: number }, []>(sql).get()!.n;

  return {
    ok: accountDiffs.length === 0 && unbalancedEntries.length === 0 && underPostedEntries.length === 0,
    accountCount: allKeys.size,
    accountDiffs,
    unbalancedEntries,
    underPostedEntries,
    v1TxnCount,
    v2SourceRecordCount: count("select count(*) as n from source_record"),
    v2AliasCount: count("select count(*) as n from txn_aliases"),
    v2RuleCount: count("select count(*) as n from v2_rule"),
    categorizationStats,
  };
}
