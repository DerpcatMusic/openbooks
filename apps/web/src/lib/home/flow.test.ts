import { expect, test } from "vite-plus/test";
import { flowData, foldCardAccounts, hubFlowData, primaryBanks, type HubFlowTxn } from "./flow.ts";
import type { Txn } from "@openbooks/schema";

const row = (entity: string, account: string, category: string, amount: number, desc = "x"): HubFlowTxn => ({
  entity,
  entityName: entity.toUpperCase(),
  flag: "",
  account,
  category,
  desc,
  amount,
});

test("primaryBanks and foldCardAccounts fall back to non-card bank when period only has credit-card rows", () => {
  const cardOnly = [row("llc", "Mercury Credit", "expense:software", -120, "Fastmail")];
  const fallback = new Map([["llc", "Mercury Checking"]]);

  expect(primaryBanks(cardOnly).get("llc")).toBeUndefined();
  expect(primaryBanks(cardOnly, fallback).get("llc")).toBe("Mercury Checking");
  expect(foldCardAccounts(cardOnly, fallback).map((r) => r.account)).toEqual(["Mercury Checking"]);

  const hub = hubFlowData(cardOnly, {
    scope: "this",
    mode: "account",
    label: (k) => k,
    other: "Other",
    expandedEntities: new Set(),
    entityBankFallback: fallback,
  });
  expect(hub.hubs.map((h) => h.label)).toEqual(["Mercury Checking"]);
});

test("single-bank LLC with Mercury Checking + Mercury Credit folds to one distinct account", () => {
  const rows = [row("llc", "Mercury Checking", "revenue:sales", 1000, "Polar"), row("llc", "Mercury Credit", "expense:software", -200, "AWS")];
  const distinct = new Set(foldCardAccounts(rows).map((r) => `${r.entity}:${r.account}`)).size;
  expect(distinct).toBe(1);

  const hub = hubFlowData(rows, {
    scope: "all",
    mode: "account",
    label: (k) => k,
    other: "Other",
    expandedEntities: new Set(["llc"]),
  });
  expect(hub.hubs).toHaveLength(1);
  expect(hub.hubs[0]?.expandable).toBe(false);
});

test("flowData and hubFlowData cap targets at 6 slots (top 5 + Other)", () => {
  const txns = Array.from({ length: 8 }, (_, i) => ({
    id: `t${i}`,
    date: "2026-04-01",
    amount: -(100 - i * 10),
    category: `expense:cat${i}`,
    account: "Mercury Checking",
    desc: `Vendor ${i}`,
  })) as Txn[];

  const flat = flowData(txns, "account", (k) => k, "Other");
  expect(flat.targets).toHaveLength(6);
  expect(flat.targets.at(-1)?.key).toBe("out:~other");

  const multi = hubFlowData(
    txns.map((t) => row("llc", t.account, t.category, t.amount, t.desc)),
    { scope: "this", mode: "account", label: (k) => k, other: "Other", expandedEntities: new Set() },
  );
  expect(multi.targets).toHaveLength(6);
  expect(multi.targets.at(-1)?.key).toBe("out:~other");
});

test("flowData and hubFlowData include net owner draws (equity) so withdrawn profits never appear as cash retained", () => {
  const txns = [
    { id: "r1", date: "2026-04-01", amount: 5803, category: "revenue:music-royalties", account: "Mercury Checking", desc: "Too Lost" },
    { id: "e1", date: "2026-04-02", amount: -2402.16, category: "expense:software", account: "Mercury Checking", desc: "Anthropic" },
    { id: "d1", date: "2026-04-03", amount: -3589.36, category: "equity:owner", account: "Mercury Checking", desc: "Wise Draw" },
    { id: "c1", date: "2026-04-04", amount: 188.84, category: "equity:owner", account: "Mercury Checking", desc: "Owner Contrib" },
  ] as Txn[];

  const flat = flowData(txns, "account", (k) => k, "Other");
  const eqTarget = flat.targets.find((t) => t.key === "out:equity:owner");
  expect(eqTarget?.value).toBeCloseTo(3400.52, 2);
  const tin = flat.sources.reduce((a, s) => a + s.value, 0);
  const tout = flat.targets.reduce((a, t) => a + t.value, 0);
  expect(tin - tout).toBeCloseTo(0.32, 2);
});

test("personal spending and savings leave the tracked accounts, so they count as money out; internal transfers never do", () => {
  const txns = [
    { id: "r", date: "2026-05-01", amount: 1000, category: "business:paypal", account: "One Zero", desc: "PayPal" },
    { id: "c", date: "2026-05-02", amount: -700, category: "personal:credit-card", account: "One Zero", desc: "Isracard" },
    { id: "s", date: "2026-05-03", amount: -250, category: "own:savings", account: "One Zero", desc: "Deposit" },
    { id: "t", date: "2026-05-04", amount: -40, category: "transfer:internal", account: "One Zero", desc: "To Wise" },
  ] as Txn[];
  const flat = flowData(txns, "account", (k) => k, "Other");
  expect(flat.targets.map((t) => [t.key, t.value])).toEqual([
    ["out:personal:credit-card", 700],
    ["out:own:savings", 250],
  ]);
  expect(flat.sources.reduce((a, s) => a + s.value, 0) - flat.targets.reduce((a, t) => a + t.value, 0)).toBe(50);
});
