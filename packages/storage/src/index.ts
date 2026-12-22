// books.db (bun:sqlite, schema identical to books.py), ingest, the secret vault, change events. API: docs/architecture.md "Storage".
export { BadInput, Books, booksLayer, ClosedPeriod, makeBooks, UnknownEntity, type BooksApi, type BooksOptions } from "./books.ts";
export { isEntityId, migrate, openDb, SCHEMA } from "./db.ts";
export { ingest, KINDS, sigOf, uid, type IngestSummary, type Read, type ReadContext, type StatementFile } from "./ingest.ts";
export { Actor, audit, capped, delta, readAudit, type ActorKind, type AuditKind, type AuditQuery, type AuditRow } from "./audit.ts";
export { connections, RESERVED, RESERVED_DOC_WRITES, taxTables, type Connection, type State } from "./state.ts";
export * from "./vault.ts";
export * from "./changes.ts";
export { connectionStoreLayer, connectionVaultLayer } from "./connect.ts";
export { ensureV2Schema, SCHEMA_V2 } from "./schema-v2.ts";
export {
  assertValidIsoDate,
  canonicalFingerprint,
  descMatchesForHandoff,
  finishSyncRun,
  normalizeCurrency,
  normalizeDesc,
  postJournalEntry,
  reverseJournalEntry,
  startSyncRun,
  upsertSourceRecord,
  v2CurrencyScale,
  v2ToMinor,
  v2Ulid,
  voidMissingPending,
  type AliasInput,
  type FingerprintInput,
  type JournalEntryInput,
  type JournalStatus,
  type PostedEntryResult,
  type PostingInput,
  type ReversalResult,
  type SourceLifecycle,
  type SourceRecordInput,
  type SourceRecordResult,
} from "./v2-repo.ts";
export {
  migrateV1ToV2,
  verifyV1VsV2Oracle,
  type AccountDiff,
  type EntityClassificationStats,
  type MigrationReport,
  type OracleDiffReport,
  type SkippedManualJournal,
  type UnbalancedEntry,
} from "./migrate-v1-to-v2.ts";
