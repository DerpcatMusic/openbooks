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
const parse = (files: Record<string, StatementRow[]>) =>
  parseStatements(
    Object.keys(files).map((name) => ({ name, get: () => ({ name, bytes: new Uint8Array() }) })),
    () => "",
    "e",
    (f) => ({ rows: files[f.name]!, checks: [], uidAmount: (r) => String(r.amount) }),
    { meta: {} as EntityMeta, profile: {}, csvProfiles: [] },
  ).txns.map((t) => t[5]);

test("a purchase in both the card sync and its file counts once; a second identical one stays", () => {
  const csv = (k: string, d = "2026-05-01", acct = "Isracard ••4321") => row("card-csv:isracard", acct, d, -18, k);
  const sync = row("scraper:isracard", "Isracard ••4321", "2026-05-01", -18, "synced");
  expect(parse({ a: [csv("one"), csv("two"), csv("later", "2026-05-09")], b: [sync] })).toEqual(["two", "later", "synced"]);
  expect(parse({ a: [csv("other card", undefined, "Isracard ••9999")], b: [sync] })).toEqual(["other card", "synced"]);
  expect(parse({ a: [csv("no digits", undefined, "Isracard")], b: [sync] })).toEqual(["synced"]);
  expect(parse({ a: [{ ...csv("in dollars"), currency: "USD" }], b: [sync] })).toEqual(["in dollars", "synced"]);
});
