// The Books service: books.py's Entity / entities / create_entity / ingest / ledger / state over bun:sqlite, as Effects.
// Every write publishes a Change after commit. Calls are synchronous inside (bun:sqlite is), so writes never interleave in-process;
// other processes (books.py, MCP stdio) are serialized by SQLite (WAL + busy_timeout).
import type { Database } from "bun:sqlite";
import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { Context, Data, Effect, Layer } from "effect";
import { classify as classifyCore, cleanRules, closedMeta, splitProblem, type IssuedDoc } from "@openbooks/core";
import type { CsvProfile, EntityMeta, RuleInput, SplitsDoc, StatementCheck, StoredTxn, Txn } from "@openbooks/schema";
import { Actor, type ActorKind, audit, type AuditQuery, type AuditRow, readAudit, reverse, moment } from "./audit.ts";
import { closeDate as closeOf, docRefusal, issuedWrite, ledgerOf, ledgerRefusal, type BooksView, type Change, type Closed, type Refusal } from "./guard.ts";
import { Changes, type Topic } from "./changes.ts";
import { isEntityId, ls, migrate, openDb, pySorted } from "./db.ts";
import { ingest, type IngestSummary, type Read } from "./ingest.ts";
import { migrateV1ToV2, type MigrationReport, type OracleDiffReport, verifyV1VsV2Oracle } from "./migrate-v1-to-v2.ts";
import { ensureV2Schema } from "./schema-v2.ts";
import { assemble, RESERVED, statements, taxTables, type State } from "./state.ts";

export class BadInput extends Data.TaggedError("BadInput")<{ message: string }> {}
/** No such entity (books.py KeyError → HTTP 404). */
export class UnknownEntity extends Data.TaggedError("UnknownEntity")<{ entity: string }> {}
/** The write would change something dated on or before the books' close date (HTTP 409; the message says which date). */
export class ClosedPeriod extends Data.TaggedError("ClosedPeriod")<{ message: string }> {}

const META = {
  currency: "The books are closed: the currency can't change while a closed period is kept in it.",
  types: "The books are closed: the business type of a year with closed days can't change. Move the close date first.",
} as const;
type Listed = { id: string } & EntityMeta;

export interface BooksApi {
  /** $OPENBOOKS_HOME: books.db and one folder per entity. */
  readonly home: string;
  readonly entities: Effect.Effect<readonly Listed[]>;
  createEntity: (id: string, meta: EntityMeta) => Effect.Effect<void, BadInput>;
  /** Fails ClosedPeriod when the change would alter a closed period: the currency, or a closed year's business type. */
  setMeta: (e: string, patch: Partial<EntityMeta>) => Effect.Effect<void, UnknownEntity | ClosedPeriod>;
  ingest: (e: string) => Effect.Effect<void, UnknownEntity>;
  ledger: (e: string) => Effect.Effect<readonly Txn[], UnknownEntity>;
  checks: (e: string) => Effect.Effect<{ checks: StatementCheck[]; unreadable: string[]; inbox: string[] }, UnknownEntity>;
  /** e: an entity id or a pseudo-entity (`_app`, `_ai`, `_vault`). */
  doc: <A>(e: string, name: string, fallback: A) => Effect.Effect<A, UnknownEntity>;
  /**
   * Fails ClosedPeriod when the write changes a ledger row, journal entry, reconciliation month or review mark on or before the close
   * date, and BadInput for a journal entry that doesn't balance (or uses an archived account), a split that doesn't add up, or a
   * books doc with impossible dates (see checkBooks).
   */
  putDoc: (e: string, name: string, value: unknown) => Effect.Effect<void, UnknownEntity | ClosedPeriod | BadInput>;
  rules: (e: string) => Effect.Effect<readonly RuleInput[], UnknownEntity>;
  /** Legacy [match, account] tuples and rule objects, in order. Fails ClosedPeriod when the new rules would move the ledger account of a transaction on or before the close date. */
  setRules: (e: string, rules: readonly RuleInput[]) => Effect.Effect<void, UnknownEntity | ClosedPeriod>;
  /** core classify() and its writes in one step, checked against the close date as a whole (no half-saved rule). */
  classify: (e: string, ids: readonly string[], category: string, rule?: string) => Effect.Effect<void, UnknownEntity | ClosedPeriod>;
  state: (e: string) => Effect.Effect<State, UnknownEntity>;
  /** The audit trail, newest first. */
  audit: (e: string, q?: AuditQuery) => Effect.Effect<AuditRow[], UnknownEntity>;
  /**
   * Take back one change (its time in the audit trail; everything written at that moment goes together, like a category and its rule), or
   * the latest one that can be. Refused when the same entries changed since, or when the period is closed. The undo is a change too, so
   * undoing it brings the change back.
   */
  undo: (e: string, at?: string) => Effect.Effect<{ at: string; undone: string[] }, UnknownEntity | ClosedPeriod | BadInput>;
  /** Count a print of an issued invoice / receipt and return the count: 1 = the original, more = a copy. Drafts are not counted (0). */
  recordPrint: (e: string, id: string) => Effect.Effect<number, UnknownEntity | BadInput>;
  /** Idempotently migrate v1 tables into SQLite v2 double-entry tables and return the migration report. */
  migrateV2: () => Effect.Effect<MigrationReport>;
  /** Run the independent v1-vs-v2 differential oracle alongside live v2 table counts. */
  v2Health: () => Effect.Effect<{ oracle: OracleDiffReport; sourceRecords: number; journalEntries: number; postings: number }>;
}

export class Books extends Context.Service<Books, BooksApi>()("openbooks/Books") {}

export interface BooksOptions {
  home: string;
  /** @openbooks/importers read() */
  read: Read;
  /** An already-open books.db (e.g. shared with the data_version poll); default openDb(home). */
  db?: Database;
}

/** What undo() takes back: choices made in the books. Imports, bank connections and issued documents have their own ways back. */
const UNDOABLE: ReadonlySet<string> = new Set(["doc", "rules", "classify"]);
const NO_UNDO: ReadonlySet<string> = new Set(["invoices", "bills", "csv-profiles", "filings"]);

const isPseudo = (e: string) => /^_[a-z]+$/.test(e);

export const makeBooks = (opts: BooksOptions) =>
  Effect.gen(function* () {
    const changes = yield* Changes;
    const { home, read } = opts;
    const db = opts.db ?? openDb(home);
    if (opts.db) ensureV2Schema(db);
    const publish = (entity: string | null, topics: Topic[], docs?: string[]) => changes.publish(docs ? { entity, topics, docs } : { entity, topics });

    /** books.py Entity(): the meta, migrating a JSON-era folder on first sight; undefined = unknown. */
    const metaOf = (e: string): EntityMeta | undefined => {
      if (!isEntityId(e)) return undefined;
      const get = () => db.query<{ meta: string }, [string]>("select meta from entity where id = ?").get(e);
      let row = get();
      if (!row && existsSync(join(home, e, "entity.json"))) {
        db.transaction(() => {
          if (!get()) migrate(db, e, join(home, e)); // another process may have migrated it meanwhile
        }).immediate();
        row = get();
      }
      return row ? (JSON.parse(row.meta) as EntityMeta) : undefined;
    };
    /** Run f for a known entity (pseudo too when allowed), else fail UnknownEntity. */
    const on = <A>(e: string, f: (meta: EntityMeta | undefined) => A, pseudo = false) =>
      Effect.suspend(() => {
        if (pseudo && isPseudo(e)) return Effect.sync(() => f(undefined));
        const m = metaOf(e);
        return m ? Effect.sync(() => f(m)) : Effect.fail(new UnknownEntity({ entity: e }));
      });

    const getDoc = <A>(e: string, name: string, fallback: A): A => {
      const row = db.query<{ value: string }, [string, string]>("select value from doc where entity = ? and name = ?").get(e, name);
      return row ? (JSON.parse(row.value) as A) : fallback;
    };
    /** Doc "rules" once rules were saved by this version; until then the `rule` table (books.py's), which is never rewritten. */
    const getRules = (e: string): RuleInput[] =>
      getDoc<RuleInput[] | null>(e, "rules", null) ??
      db
        .query<{ match: string; category: string }, [string]>("select match, category from rule where entity = ? order by pos")
        .all(e)
        .map((r) => [r.match, r.category] as const);
    const view = (e: string): BooksView => ({
      entity: e,
      doc: (name, fallback) => getDoc(e, name, fallback),
      rules: () => getRules(e),
      stored: () => storedTxns(e),
    });
    const storedTxns = (e: string) =>
      db
        .query<{ data: string }, [string]>("select data from txn where entity = ? order by date, rowid")
        .all(e)
        .map((r) => JSON.parse(r.data) as StoredTxn);
    const closeDate = (e: string) => closeOf(view(e));
    const closed = (r: Closed | null) => (r ? Effect.fail(new ClosedPeriod({ message: r.closed })) : Effect.void);
    const fail = (r: Refusal | null): Effect.Effect<void, ClosedPeriod | BadInput> =>
      r && "bad" in r ? Effect.fail(new BadInput({ message: r.bad })) : closed(r);
    // ---------- close date (doc "books" = { closeDate }) and each doc's own rules: guard.ts, shared with the browser-only store ----------
    const guardLedger = (e: string, change: Change) => Effect.suspend(() => closed(ledgerRefusal(view(e), change)));
    const guardDoc = (e: string, name: string, value: unknown) => Effect.suspend(() => (isPseudo(e) ? Effect.void : fail(docRefusal(view(e), name, value))));
    /**
     * Issued documents and approved bills: checked (and invoices numbered) against what is stored inside the write's own transaction, so
     * two tabs issuing at once can't take the same number or overwrite each other's issued documents. Throws BadInput / ClosedPeriod.
     */
    const docRules = (e: string, name: string, before: unknown, value: unknown) => {
      const r = issuedWrite(view(e), name, before, value);
      if ("value" in r) return r.value;
      throw "bad" in r ? new BadInput({ message: r.bad }) : new ClosedPeriod({ message: r.closed });
    };
    /** Write one doc and its audit row in one transaction (pseudo-entities are app settings, not books: not audited). No guard, no publish. */
    const writeDoc = (e: string, name: string, value: unknown, actor: ActorKind, kind: "doc" | "rules" | "classify" = "doc", at?: string) =>
      db
        .transaction(() => {
          const before = getDoc<unknown>(e, name, null);
          if (!isPseudo(e)) value = docRules(e, name, before, value);
          if (value === null || value === undefined) db.query("delete from doc where entity = ? and name = ?").run(e, name);
          else db.query("insert or replace into doc values (?, ?, ?)").run(e, name, JSON.stringify(value));
          if (name === "csv-profiles") db.query("delete from statement where entity = ?").run(e); // CSVs read differently now: re-ingest
          if (!isPseudo(e)) audit(db, { entity: e, actor, kind, target: name, before, after: value ?? null, ...(at ? { at } : {}) });
        })
        .immediate();
    /** writeDoc as an Effect: the refusals docRules throws become failures. */
    const write = (e: string, name: string, value: unknown, kind?: "doc" | "rules" | "classify") =>
      Actor.use((actor) =>
        Effect.suspend(() => {
          try {
            writeDoc(e, name, value, actor, kind);
            return Effect.void;
          } catch (x) {
            if (x instanceof BadInput || x instanceof ClosedPeriod) return Effect.fail(x);
            throw x;
          }
        }),
      );
    // rules live in doc "rules" from now on; books.py's `rule` table is only read until the first save (getRules). Before the first save
    // the audit row's "before" is the doc's absence, so the first one records the rules from the `rule` table too.
    const putDoc = (e: string, name: string, value: unknown) =>
      on(e, () => undefined, true).pipe(
        Effect.andThen(guardDoc(e, name, value)),
        Effect.andThen(write(e, name, value)),
        Effect.andThen(publish(e, name === "csv-profiles" ? ["docs", "statements"] : ["docs"], [name])),
      );
    const syncV2 = () => {
      try {
        migrateV1ToV2(db);
      } catch {
        /* non-fatal: v1 stays authoritative while v2 catches up */
      }
    };
    const setRules = (e: string, rs: readonly RuleInput[]) => {
      const rows = cleanRules(rs);
      return guardLedger(e, { rules: rows }).pipe(
        Effect.andThen(on(e, () => undefined)),
        Effect.andThen(write(e, "rules", rows, "rules").pipe(Effect.catchTag("BadInput", (x) => Effect.die(x)))), // rules have no BadInput
        Effect.tap(() => Effect.sync(syncV2)),
        Effect.andThen(publish(e, ["rules"])),
      );
    };

    const listEntities = (): Listed[] => {
      for (const d of pySorted(ls(home))) if (existsSync(join(home, d, "entity.json"))) metaOf(d); // folders from before books.db
      return db
        .query<{ id: string; meta: string }, []>("select id, meta from entity order by id")
        .all()
        .map((r) => ({ id: r.id, ...(JSON.parse(r.meta) as EntityMeta) }));
    };
    /** A split that adds up to the transaction as stored now (core splitOf's test). */
    const splitsOk = (e: string) => {
      const splits = getDoc<SplitsDoc>(e, "splits", {});
      return (id: string, amount: number | undefined) => !!splits[id] && amount !== undefined && splitProblem(amount, splits[id]) === null;
    };
    const doIngest = (e: string, meta: EntityMeta, actor: ActorKind) =>
      ingest(
        db,
        join(home, e, "inbox"),
        e,
        read,
        { meta, profile: getDoc(e, "profile", {}), csvProfiles: getDoc<CsvProfile[] | null>(e, "csv-profiles", []) ?? [] },
        {
          close: closeDate(e),
          splitsOk: splitsOk(e),
          audit: (s) => audit(db, { entity: e, actor, kind: "ingest", target: "inbox", before: null, after: s }, true),
        },
      );
    const ingestE = (e: string) =>
      Actor.use((actor) => on(e, (m) => doIngest(e, m!, actor))).pipe(
        Effect.tap((changed) => (changed ? Effect.sync(syncV2) : Effect.void)),
        Effect.tap((changed) => (changed ? publish(e, ["txns", "statements"]) : Effect.void)),
      );
    const ledgerE = (e: string) =>
      Effect.andThen(ingestE(e), () =>
        on(e, () => {
          return ledgerOf(view(e));
        }),
      );

    return Books.of({
      home,
      entities: Effect.sync(listEntities),
      createEntity: (id, meta) =>
        Effect.suspend(() => {
          if (!/^[a-z0-9-]{1,32}$/.test(id)) return Effect.fail(new BadInput({ message: "id: lowercase letters, digits and dashes" }));
          const fresh = db
            .transaction(() => {
              if (db.query("select 1 from entity where id = ?").get(id)) return false;
              db.query("insert into entity values (?, ?)").run(id, JSON.stringify(meta));
              return true;
            })
            .immediate();
          if (!fresh) return Effect.fail(new BadInput({ message: "that id exists" }));
          mkdirSync(join(home, id, "inbox"), { recursive: true });
          return publish(id, ["entities"]);
        }),
      setMeta: (e, patch) =>
        Actor.use((actor) =>
          on(e, (m) => m!).pipe(
            Effect.flatMap((m) => {
              const close = closeDate(e),
                p = closedMeta(m, patch, close);
              if (p) return Effect.fail(new ClosedPeriod({ message: META[p] }));
              return Effect.sync(() =>
                db
                  .transaction(() => {
                    const next = { ...m, ...patch };
                    db.query("update entity set meta = ? where id = ?").run(JSON.stringify(next), e);
                    // the import mode decides which bank rows a statement yields: re-read them now, not at the next sync
                    if ("import" in patch && (patch.import || "") !== (m.import || "")) db.query("delete from statement where entity = ?").run(e);
                    audit(db, { entity: e, actor, kind: "meta", target: "entity", before: m, after: next });
                  })
                  .immediate(),
              );
            }),
          ),
        ).pipe(Effect.andThen(publish(e, ["entities", "meta"]))),
      ingest: (e) => Effect.asVoid(ingestE(e)),
      ledger: ledgerE,
      checks: (e) => Effect.andThen(ingestE(e), () => on(e, () => statements(db, e))),
      doc: (e, name, fallback) => on(e, () => getDoc(e, name, fallback), true),
      putDoc,
      rules: (e) => on(e, () => getRules(e)),
      setRules,
      classify: (e, ids, category, rule) =>
        on(e, () => classifyCore(ids, category, getRules(e), getDoc(e, "overrides", {}), rule)).pipe(
          Effect.flatMap((r) =>
            guardLedger(e, { rules: r.rules, overrides: r.overrides }).pipe(
              Effect.andThen(
                Actor.use((actor) =>
                  on(e, () =>
                    db
                      .transaction(() => {
                        const at = moment(db, e); // one moment: undo() takes both back together
                        if (rule) writeDoc(e, "rules", r.rules, actor, "classify", at);
                        writeDoc(e, "overrides", r.overrides, actor, "classify", at);
                      })
                      .immediate(),
                  ),
                ),
              ),
              Effect.tap(() => Effect.sync(syncV2)),
              Effect.andThen(rule ? publish(e, ["rules"]) : Effect.void),
              Effect.andThen(publish(e, ["docs"], ["overrides"])),
            ),
          ),
        ),
      state: (e) =>
        Effect.gen(function* () {
          const txns = yield* ledgerE(e);
          return yield* on(e, (m) => {
            const docs = db
              .query<{ name: string; value: string }, [string]>("select name, value from doc where entity = ? order by name")
              .all(e)
              .filter((d) => !RESERVED.has(d.name));
            const last = readAudit(db, e, { kind: "ingest", limit: 1 })[0],
              blocked = (last?.after as IngestSummary | undefined)?.blocked,
              splits = getDoc<SplitsDoc>(e, "splits", {}),
              amounts = new Map(storedTxns(e).map((t) => [t.id, t.amount])),
              ok = splitsOk(e);
            const integrity = {
              closedImport: blocked && last ? { at: last.at, ...blocked } : null,
              brokenSplits: Object.keys(splits).filter((id) => !ok(id, amounts.get(id))),
            };
            return {
              ...assemble(db, join(home, e), e, {
                entity: { id: e, ...m! },
                entities: listEntities(),
                txns: [...txns],
                form: getDoc(e, "form", {}),
                profile: getDoc(e, "profile", {}),
                rules: getRules(e),
                docs: Object.fromEntries(docs.map((d) => [d.name, JSON.parse(d.value) as unknown])),
                taxTables: taxTables(getDoc("_app", "taxtables", {})),
              }),
              integrity,
            };
          });
        }),
      audit: (e, q) => on(e, () => readAudit(db, e, q)),
      undo: (e, at) =>
        on(e, () => {
          const rows = readAudit(db, e, { limit: 1000 }).filter((r) => UNDOABLE.has(r.kind) && !NO_UNDO.has(r.target)),
            when = at ?? rows[0]?.at;
          return rows.filter((r) => r.at === when);
        }).pipe(
          Effect.flatMap((rows) => {
            if (!rows.length) return Effect.fail(new BadInput({ message: "Nothing to undo there." }));
            const next = new Map<string, unknown>();
            try {
              // newest first, so two writes of one doc at the same moment unwind in order
              for (const r of rows) next.set(r.target, reverse(next.has(r.target) ? next.get(r.target) : getDoc<unknown>(e, r.target, null), r));
            } catch (x) {
              return Effect.fail(new BadInput({ message: (x as Error).message }));
            }
            const has = (n: string) => next.has(n);
            const ledgerGuard =
              has("rules") || has("overrides")
                ? guardLedger(e, {
                    ...(has("rules") ? { rules: (next.get("rules") ?? []) as RuleInput[] } : {}),
                    ...(has("overrides") ? { overrides: (next.get("overrides") ?? {}) as Record<string, string> } : {}),
                  })
                : Effect.void;
            const docs = [...next].filter(([n]) => n !== "rules" && n !== "overrides");
            return ledgerGuard.pipe(
              Effect.andThen(Effect.forEach(docs, ([n, v]) => guardDoc(e, n, v), { discard: true })),
              Effect.andThen(
                Actor.use((actor) =>
                  Effect.suspend(() => {
                    let stamp = "";
                    try {
                      db.transaction(() => {
                        stamp = moment(db, e);
                        for (const [n, v] of next) writeDoc(e, n, v, actor, rows.find((r) => r.target === n)!.kind as "doc" | "rules" | "classify", stamp);
                      }).immediate();
                    } catch (x) {
                      if (x instanceof BadInput || x instanceof ClosedPeriod) return Effect.fail(x);
                      throw x;
                    }
                    return Effect.succeed({ at: stamp, undone: [...next.keys()] });
                  }),
                ),
              ),
              Effect.tap(() => Effect.sync(syncV2)),
              Effect.tap(() => (has("rules") ? publish(e, ["rules"]) : Effect.void)),
              Effect.tap(() => publish(e, ["docs"], [...next.keys()])),
            );
          }),
        ),
      recordPrint: (e, id) =>
        Actor.use((actor) =>
          on(e, () =>
            db
              .transaction(() => {
                const docs = getDoc<IssuedDoc[]>(e, "invoices", []),
                  i = docs.findIndex((d) => d.id === id),
                  d = docs[i];
                if (!d) return null;
                if (!d.status || d.status === "draft") return 0;
                const prints = (d.prints ?? 0) + 1;
                docs[i] = { ...d, prints };
                db.query("insert or replace into doc values (?, ?, ?)").run(e, "invoices", JSON.stringify(docs));
                audit(db, { entity: e, actor, kind: "print", target: `invoices/${d.number ?? id}`, before: { prints: prints - 1 }, after: { prints } }, true);
                return prints;
              })
              .immediate(),
          ),
        ).pipe(
          Effect.flatMap((n) => (n === null ? Effect.fail(new BadInput({ message: "no such document" })) : Effect.succeed(n))),
          Effect.tap((n) => (n ? publish(e, ["docs"], ["invoices"]) : Effect.void)),
        ),
      migrateV2: () => Effect.sync(() => migrateV1ToV2(db)),
      v2Health: () =>
        Effect.sync(() => {
          const count = (sql: string) => db.query<{ n: number }, []>(sql).get()!.n;
          return {
            oracle: verifyV1VsV2Oracle(db),
            sourceRecords: count("select count(*) as n from source_record"),
            journalEntries: count("select count(*) as n from journal_entry"),
            postings: count("select count(*) as n from posting"),
          };
        }),
    });
  });

/** Books over $home/books.db; needs Changes. */
export const booksLayer = (opts: BooksOptions) => Layer.effect(Books, makeBooks(opts));
