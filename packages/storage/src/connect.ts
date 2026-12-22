// What @openbooks/importers' connectors need from storage: the entity's `secret` rows (ConnectionStore) and the vault's
// reveal/conceal (ConnectionVault). Both run on the Books connection, so pollExternal never mistakes these writes for another process.
import type { Database } from "bun:sqlite";
import { join } from "node:path";
import { type Conn, ConnectionStore, ConnectionVault } from "@openbooks/importers";
import { Effect, Layer } from "effect";
import { Actor, audit } from "./audit.ts";
import { Changes } from "./changes.ts";
import { type Tampered, Vault, type VaultLocked } from "./vault.ts";

/** books.py Entity.secrets / put_secrets over `db`; every write publishes `secrets`. */
export const connectionStoreLayer = (home: string, db: Database) =>
  Layer.effect(
    ConnectionStore,
    Effect.gen(function* () {
      const changes = yield* Changes;
      return ConnectionStore.of({
        dir: (e) => join(home, e),
        rows: (e) =>
          Effect.sync(() =>
            Object.fromEntries(
              db
                .query<{ provider: string; value: string }, [string]>("select provider, value from secret where entity = ?")
                .all(e)
                .map((r) => [r.provider, JSON.parse(r.value) as Conn]),
            ),
          ),
        putRows: (e, rows) =>
          Actor.use((actor) =>
            Effect.sync(() =>
              db
                .transaction(() => {
                  // the audit row names the connections added or removed, never their contents (credentials, tokens)
                  const before = db
                    .query<{ provider: string }, [string]>("select provider from secret where entity = ? order by provider")
                    .all(e)
                    .map((r) => r.provider);
                  db.query("delete from secret where entity = ?").run(e);
                  const ins = db.query("insert into secret values (?, ?, ?)");
                  for (const [p, v] of Object.entries(rows)) ins.run(e, p, JSON.stringify(v));
                  audit(db, { entity: e, actor, kind: "secrets", target: "connections", before, after: Object.keys(rows).sort() }, true);
                })
                .immediate(),
            ),
          ).pipe(Effect.andThen(changes.publish({ entity: e, topics: ["secrets"] }))),
        moveRow: (from, to, provider, row) =>
          Actor.use((actor) =>
            Effect.sync(() =>
              db
                .transaction(() => {
                  const fromRows = db
                    .query<{ provider: string }, [string]>("select provider from secret where entity = ? order by provider")
                    .all(from)
                    .map((r) => r.provider);
                  if (!fromRows.includes(provider)) return "missing" as const;
                  const toRows = db
                    .query<{ provider: string }, [string]>("select provider from secret where entity = ? order by provider")
                    .all(to)
                    .map((r) => r.provider);
                  if (toRows.includes(provider)) return "exists" as const;
                  db.query("delete from secret where entity = ? and provider = ?").run(from, provider);
                  db.query("insert into secret values (?, ?, ?)").run(to, provider, JSON.stringify(row));
                  // audit rows name connection keys only, never secret contents
                  audit(
                    db,
                    { entity: from, actor, kind: "secrets", target: "connections", before: fromRows, after: fromRows.filter((p) => p !== provider) },
                    true,
                  );
                  audit(db, { entity: to, actor, kind: "secrets", target: "connections", before: toRows, after: [...toRows, provider].sort() }, true);
                  return "ok" as const;
                })
                .immediate(),
            ),
          ).pipe(
            Effect.tap((res) =>
              res === "ok"
                ? Effect.all([changes.publish({ entity: from, topics: ["secrets"] }), changes.publish({ entity: to, topics: ["secrets"] })], {
                    discard: true,
                  })
                : Effect.void,
            ),
          ),
      });
    }),
  );

/** The Vault, seen by connectors. */
export const connectionVaultLayer = Layer.effect(
  ConnectionVault,
  Effect.gen(function* () {
    const v = yield* Vault;
    return ConnectionVault.of({
      reveal: (e, p, row) => v.reveal(e, p, row) as Effect.Effect<Conn, VaultLocked | Tampered>,
      conceal: (e, p, row) => v.conceal(e, p, row) as Effect.Effect<Conn, VaultLocked>,
    });
  }),
);
