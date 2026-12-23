import { expect, test } from "vite-plus/test";
import type { EntityMeta, StatementRow } from "@openbooks/schema";
import { parseStatements } from "./parse.ts";

const row = (source: string, account: string, date: string, amount: number, key: string): StatementRow => ({
  source,
  account,
  date,
  amount,
  key,
  desc: key,
  memo: "",
  file: "f",
  page: 1,
});
const all = (files: Record<string, StatementRow[]>, edited?: (id: string) => boolean) =>
  parseStatements(
    Object.keys(files).map((name) => ({ name, get: () => ({ name, bytes: new Uint8Array() }) })),
    () => "",
    "e",
    (f) => ({ rows: files[f.name]!, checks: [], uidAmount: (r) => String(r.amount) }),
    { meta: {} as EntityMeta, profile: {}, csvProfiles: [] },
    edited,
  ).txns;
const parse = (files: Record<string, StatementRow[]>) => all(files).map((t) => t[5]);

test("a purchase in both the card sync and its file counts once; a second identical one stays", () => {
  const csv = (k: string, d = "2026-05-01", acct = "Isracard ••4321") => row("card-csv:isracard", acct, d, -18, k);
  const sync = row("scraper:isracard", "Isracard ••4321", "2026-05-01", -18, "synced");
  expect(parse({ a: [csv("one"), csv("two"), csv("later", "2026-05-09")], b: [sync] })).toEqual(["two", "later", "synced"]);
  expect(parse({ a: [csv("other card", undefined, "Isracard ••9999")], b: [sync] })).toEqual(["other card", "synced"]);
  expect(parse({ a: [csv("no digits", undefined, "Isracard")], b: [sync] })).toEqual(["synced"]);
  expect(parse({ a: [{ ...csv("in dollars"), currency: "USD" }], b: [sync] })).toEqual(["in dollars", "synced"]);
});

test("rows that name the card match first, in any order", () => {
  const [d, a] = ["2026-05-01", -18];
  const sync = ["4321", "9999"].map((n) => row("scraper:isracard", `Isracard ••${n}`, d, a, `s${n}`));
  const csv = [row("card-csv:isracard", "Isracard", d, a, "none"), row("card-csv:isracard", "Isracard ••4321", d, a, "named")];
  expect(parse({ a: csv, b: sync })).toEqual(["s4321", "s9999"]);
  expect(parse({ a: csv.toReversed(), b: sync })).toEqual(["s4321", "s9999"]);
});
test("a file purchase the user filed keeps its id when the sync brings it too", () => {
  const csv = row("card-csv:isracard", "Isracard ••4321", "2026-05-01", -18, "csv"),
    sync = row("scraper:isracard", "Isracard ••4321", "2026-05-01", -18, "sync");
  const id = all({ a: [csv] })[0]![1];
  const [t, ...rest] = all({ a: [csv], b: [sync] }, (x) => x === id);
  expect(rest).toEqual([]);
  expect([t![1], t![5], JSON.parse(t![7]).id]).toEqual([id, "sync", id]);
});
