import { Database } from "bun:sqlite";
import { expect, test, vi } from "vite-plus/test";
import { audit, readAudit } from "./audit.ts";

test("two changes in the same millisecond get different moments, so each can be undone alone", () => {
  const db = new Database(":memory:");
  db.run("create table audit (entity text, at text, actor text, kind text, target text, before text, after text)");
  vi.useFakeTimers({ now: new Date("2026-05-01T10:00:00.000Z") });
  for (const n of [1, 2, 3]) audit(db, { entity: "acme", actor: "ui", kind: "doc", target: "x", before: { n: n - 1 }, after: { n } });
  vi.useRealTimers();
  expect(new Set(readAudit(db, "acme").map((r) => r.at)).size).toBe(3);
});
