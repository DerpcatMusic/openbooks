// Additive, idempotent SQLite v2 double-entry schema and 2-step DRAFT → POSTED triggers.
// Preserves all v1 tables (including `secret`) untouched so migration and verification are zero-loss.
import type { Database } from "bun:sqlite";

export const SCHEMA_V2 = `
create table if not exists v2_account (
  entity   text not null,
  id       text not null,
  kind     text not null check (kind in ('asset', 'liability', 'equity', 'revenue', 'expense')),
  subtype  text,
  currency text,
  name     text,
  code     text,
  tax_rule text,
  archived integer not null default 0,
  primary key (entity, id)
);

create table if not exists v2_tag (
  entity        text not null,
  id            text not null,
  name          text not null,
  group_name    text,
  tax_rule      text,
  related_party integer not null default 0 check (related_party in (0, 1)),
  meta_json     text not null default '{}',
  primary key (entity, id)
);

create table if not exists period_lock (
  entity         text primary key,
  closed_through text not null check (closed_through glob '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  locked_at      text not null,
  actor          text not null
);

create table if not exists external_account_links (
  entity              text not null,
  provider            text not null,
  connection_id       text not null,
  external_account_id text not null,
  account_id          text not null,
  currency            text not null,
  primary key (entity, provider, connection_id, external_account_id)
);

create table if not exists sync_cursor (
  entity        text not null,
  provider      text not null,
  connection_id text not null,
  cursor_json   text not null,
  updated_at    text not null,
  primary key (entity, provider, connection_id)
);

create table if not exists sync_runs (
  id          text primary key,
  entity      text not null,
  provider    text not null,
  started_at  text not null,
  finished_at text,
  complete    integer not null default 0 check (complete in (0, 1)),
  rows_seen   integer not null default 0,
  error       text
);

create table if not exists source_record (
  id                  text primary key,
  entity              text not null,
  provider            text not null,
  external_account_id text not null,
  external_id         text,
  lifecycle           text not null check (lifecycle in ('pending', 'posted', 'void', 'amended', 'reversed', 'reconciled', 'closed')),
  txn_date            text not null,
  posted_date         text,
  amount_minor        integer not null,
  currency            text not null,
  desc                text not null,
  norm_desc           text not null,
  memo                text not null default '',
  fingerprint         text not null,
  raw_json            text not null,
  first_seen_at       text not null,
  updated_at          text not null
);

create unique index if not exists source_record_ext_uidx
  on source_record (entity, provider, external_account_id, external_id)
  where external_id is not null;

create index if not exists source_record_fp_idx
  on source_record (entity, external_account_id, fingerprint);

create table if not exists txn_aliases (
  entity              text not null,
  source_kind         text not null,
  external_account_id text not null,
  alias_key           text not null,
  source_record_id    text not null references source_record (id),
  created_at          text not null,
  primary key (entity, source_kind, external_account_id, alias_key)
);

create index if not exists txn_aliases_record_idx
  on txn_aliases (source_record_id);

create table if not exists journal_entry (
  id               text primary key,
  entity           text not null,
  entry_date       text not null check (entry_date glob '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  kind             text not null,
  status           text not null default 'draft' check (status in ('draft', 'posted', 'reversed')),
  memo             text not null default '',
  reverses_id      text references journal_entry (id),
  intercompany_ref text,
  created_at       text not null,
  check (reverses_id is null or reverses_id != id)
);

create index if not exists journal_entry_entity_date_idx
  on journal_entry (entity, entry_date);

create unique index if not exists journal_entry_reverses_uidx
  on journal_entry (reverses_id)
  where reverses_id is not null;

-- Intentionally NO immutable base_minor column on posting:
-- functional/display valuations are computed in the reporting / FX-cache layer.
create table if not exists posting (
  id               integer primary key autoincrement,
  entry_id         text not null references journal_entry (id),
  entity           text not null,
  account_id       text not null,
  amount_minor     integer not null check (amount_minor != 0),
  currency         text not null,
  source_record_id text references source_record (id),
  memo             text not null default ''
);

create index if not exists posting_entry_idx
  on posting (entry_id);

create index if not exists posting_acct_idx
  on posting (entity, account_id, currency);

create index if not exists posting_source_idx
  on posting (source_record_id);

create table if not exists match_link (
  id                   text primary key,
  kind                 text not null,
  left_entity          text not null,
  left_ref             text not null,
  right_entity         text not null,
  right_ref            text not null,
  fee_posting_id       integer references posting (id),
  confidence           real not null default 1,
  status               text not null check (status in ('proposed', 'confirmed', 'rejected', 'displaced')),
  before_snapshot_json text,
  created_at           text not null,
  updated_at           text not null
);

create table if not exists v2_rule (
  entity    text not null,
  pos       integer not null,
  rule_json text not null,
  primary key (entity, pos)
);

create table if not exists posting_tag (
  posting_id integer not null references posting (id),
  tag        text not null,
  primary key (posting_id, tag)
);

create table if not exists statement_reconciliation (
  id            text primary key,
  entity        text not null,
  account_id    text not null,
  currency      text not null,
  period_start  text not null,
  period_end    text not null,
  opening_minor integer not null,
  closing_minor integer not null,
  status        text not null check (status in ('open', 'reconciled')),
  reconciled_at text
);

-- =============================================================================
-- 2-step DRAFT → POSTED double-entry & immutability enforcement triggers
-- =============================================================================

-- 1. Postings can only be inserted into a draft journal_entry, matching its entity,
--    and cannot overwrite an existing posting belonging to a posted/reversed entry via INSERT OR REPLACE.
create trigger if not exists posting_require_draft_ins
before insert on posting
begin
  select raise(abort, 'posting requires draft journal_entry')
  where coalesce((select status from journal_entry where id = new.entry_id), '') != 'draft';

  select raise(abort, 'posting requires draft journal_entry')
  where exists (
    select 1 from posting p
    join journal_entry je on je.id = p.entry_id
    where p.id = new.id
      and je.status != 'draft'
  );

  select raise(abort, 'posting entity must match journal_entry entity')
  where new.entity != (select entity from journal_entry where id = new.entry_id);
end;

-- 2. Postings can only be updated while both old and new parent entries are draft and entity matches.
create trigger if not exists posting_require_draft_upd
before update on posting
begin
  select raise(abort, 'posting requires draft journal_entry')
  where coalesce((select status from journal_entry where id = old.entry_id), '') != 'draft'
     or coalesce((select status from journal_entry where id = new.entry_id), '') != 'draft';

  select raise(abort, 'posting entity must match journal_entry entity')
  where new.entity != (select entity from journal_entry where id = new.entry_id);
end;

-- 3. Postings can only be deleted from a draft journal_entry.
create trigger if not exists posting_require_draft_del
before delete on posting
begin
  select raise(abort, 'posting requires draft journal_entry')
  where coalesce((select status from journal_entry where id = old.entry_id), '') != 'draft';
end;

-- 4. Draft entries can only transition to posted (blocks direct draft → reversed bypass).
create trigger if not exists journal_entry_draft_only_to_posted
before update of status on journal_entry
when old.status = 'draft' and new.status != 'posted' and new.status != 'draft'
begin
  select raise(abort, 'draft journal_entry can only transition to posted');
end;

-- 5. Guard DRAFT → POSTED transition: >=2 postings, per-currency sum == 0, open period, same-entity reverses_id.
create trigger if not exists journal_entry_post_guard
before update of status on journal_entry
when old.status = 'draft' and new.status = 'posted'
begin
  select raise(abort, 'journal_entry requires at least 2 postings')
  where (select count(*) from posting where entry_id = new.id) < 2;

  select raise(abort, 'journal_entry postings must sum to 0 per currency')
  where exists (
    select 1 from posting
    where entry_id = new.id
    group by currency
    having sum(amount_minor) != 0
  );

  select raise(abort, 'cannot post journal_entry into locked period')
  where exists (
    select 1 from period_lock
    where entity = new.entity
      and new.entry_date <= closed_through
  );

  select raise(abort, 'reverses_id must reference a journal_entry in the same entity')
  where new.reverses_id is not null
    and not exists (
      select 1 from journal_entry target
      where target.id = new.reverses_id
        and target.entity = new.entity
    );
end;

-- 6. Posted/reversed journal entries are immutable (only status posted → reversed is allowed).
create trigger if not exists journal_entry_immutable
before update on journal_entry
when old.status in ('posted', 'reversed')
begin
  select raise(abort, 'posted or reversed journal_entry is immutable')
  where new.id is not old.id
     or new.entity is not old.entity
     or new.entry_date is not old.entry_date
     or new.kind is not old.kind
     or new.memo is not old.memo
     or new.created_at is not old.created_at
     or new.reverses_id is not old.reverses_id
     or new.intercompany_ref is not old.intercompany_ref
     or (new.status is not old.status and not (old.status = 'posted' and new.status = 'reversed'));
end;

-- 7. Cannot delete posted or reversed journal entries.
create trigger if not exists journal_entry_no_delete_posted
before delete on journal_entry
when old.status != 'draft'
begin
  select raise(abort, 'cannot delete posted or reversed journal_entry');
end;

-- 8. Close bypass where a row is inserted directly as posted/reversed OR replaces a posted/reversed row via INSERT OR REPLACE.
create trigger if not exists journal_entry_no_direct_posted
before insert on journal_entry
when new.status != 'draft'
begin
  select raise(abort, 'journal_entry must be inserted as draft');
end;

create trigger if not exists journal_entry_no_replace_posted
before insert on journal_entry
begin
  select raise(abort, 'cannot replace posted or reversed journal_entry')
  where exists (
    select 1 from journal_entry
    where id = new.id
      and status != 'draft'
  );
end;
`;

/** Enable foreign keys + recursive triggers and create/upgrade all v2 tables, indexes, and triggers idempotently. */
export function ensureV2Schema(db: Database): void {
  db.run("pragma foreign_keys = on");
  db.run("pragma recursive_triggers = on");
  db.run(SCHEMA_V2);

  // Additive column upgrades for databases created before `code` / `tax_rule` were added to `v2_account`.
  const acctCols = new Set(
    db
      .query<{ name: string }, []>("pragma table_info(v2_account)")
      .all()
      .map((c) => c.name),
  );
  if (!acctCols.has("code")) db.run("alter table v2_account add column code text");
  if (!acctCols.has("tax_rule")) db.run("alter table v2_account add column tax_rule text");
}
