// Sankey data for a period: money in by source → bank/business hubs (with expandable child accounts) → money out by destination.
// Every row except internal transfers between tracked accounts counts, so "cash retained" is the real change in bank balances.
import { group, inSide, isCard, payerOf, plOf } from "@openbooks/core";
import type { Txn } from "@openbooks/schema";
import { topN, type FlowHubEdge, type FlowItem } from "../ui/sankey.ts";

export type FlowMode = "account" | "payer";
const IN = ["var(--color-good)", "var(--color-accent)", "var(--color-violet)", "var(--color-warn)", "var(--color-sub)", "var(--color-sub)"];
const OUT = [
  "var(--color-pink)",
  "var(--color-warn)",
  "var(--color-violet)",
  "var(--color-accent)",
  "var(--color-good)",
  "var(--color-sub)",
  "var(--color-sub)",
];
const HUB_COLORS = ["var(--color-accent)", "var(--color-good)", "var(--color-warn)", "var(--color-violet)", "var(--color-pink)", "var(--color-sub)"];

// Money Flow follows the cash: everything except internal transfers between your own tracked accounts counts (owner draws,
// personal spending, savings and reserve pay included), so "cash retained" equals the real change in your bank balances.
export const counts = (t: Txn) => t.amount !== 0 && group(t.category) !== "transfer";

/** Net per category for everything that isn't income: refunds shrink their expense, contributions offset draws. */
const netted = (c: string) => {
  const p = plOf(c);
  return p !== "revenue" && p !== "other";
};

/** Sources and targets, each the largest few plus "Other". Expense refunds and owner contributions/draws net cleanly per category. */
export function flowData(ts: readonly Txn[], mode: FlowMode, label: (account: string) => string, other: string) {
  const inn = new Map<string, number>(),
    out = new Map<string, number>();
  // When grouping by account, net refunds on expense/cogs and contributions/draws on equity so cash remaining matches actual bank balance.
  if (mode === "account") {
    const netByCat = new Map<string, number>();
    for (const t of ts) {
      if (!counts(t)) continue;
      if (netted(t.category)) {
        netByCat.set(t.category, (netByCat.get(t.category) ?? 0) + t.amount);
      } else {
        // by row type (core inSide): a chargeback shrinks its income, never adds to spending
        const isIn = inSide(t),
          m = isIn ? inn : out;
        m.set(t.category, (m.get(t.category) ?? 0) + (isIn ? t.amount : -t.amount));
      }
    }
    for (const [cat, net] of netByCat) {
      if (net < -0.005) out.set(cat, (out.get(cat) ?? 0) + Math.abs(net));
      else if (net > 0.005) inn.set(cat, (inn.get(cat) ?? 0) + net);
    }
  } else {
    for (const t of ts) {
      if (!counts(t)) continue;
      const k = payerOf(t) || "?",
        isIn = inSide(t),
        m = isIn ? inn : out;
      m.set(k, (m.get(k) ?? 0) + (isIn ? t.amount : -t.amount));
    }
  }
  // keys "in:<k>" / "out:<k>": an account can be on both sides (a refund); `flowKey` gives <k> back
  const items = (side: string, m: Map<string, number>, colors: string[], n: number) =>
    topN(
      [...m].filter(([, v]) => v > 0.005).map(([k, value]) => ({ key: `${side}:${k}`, label: mode === "account" ? label(k) : k, value, color: "" })),
      n,
      { key: `${side}:~other`, label: other, color: "" },
    ).map((x, i) => ({ ...x, color: x.key.endsWith(":~other") ? "var(--color-sub)" : colors[i % colors.length]! }) as FlowItem);
  return { sources: items("in", inn, IN, 5), targets: items("out", out, OUT, 6) };
}

export interface HubFlowTxn {
  entity: string;
  entityName: string;
  flag: string;
  account: string;
  category: string;
  desc: string;
  who?: string;
  amount: number;
}

/**
 * Resolve each entity's primary non-card bank account so credit-card spending folds through the bank that pays it
 * instead of appearing as a standalone hub. Falls back to `entityBankFallback` when a period has no non-card flow rows.
 */
export function primaryBanks(rows: readonly Pick<HubFlowTxn, "entity" | "account">[], entityBankFallback?: ReadonlyMap<string, string>): Map<string, string> {
  const bankUse = new Map<string, Map<string, number>>();
  for (const r of rows) {
    if (isCard(r.account)) continue;
    let m = bankUse.get(r.entity);
    if (!m) bankUse.set(r.entity, (m = new Map()));
    m.set(r.account, (m.get(r.account) ?? 0) + 1);
  }
  const out = new Map<string, string>();
  for (const [entity, m] of bankUse) {
    const best = [...m].sort((a, b) => b[1] - a[1])[0]?.[0];
    if (best) out.set(entity, best);
  }
  if (entityBankFallback) {
    for (const [entity, acct] of entityBankFallback) {
      if (!out.has(entity) && acct && !isCard(acct)) out.set(entity, acct);
    }
  }
  return out;
}

/** Fold card rows into each entity's primary non-card bank account (used for both hub layout and distinct-bank counting). */
export function foldCardAccounts<T extends Pick<HubFlowTxn, "entity" | "account">>(rows: readonly T[], entityBankFallback?: ReadonlyMap<string, string>): T[] {
  const banks = primaryBanks(rows, entityBankFallback);
  return rows.map((r) => {
    const bank = isCard(r.account) ? banks.get(r.entity) : undefined;
    return bank ? { ...r, account: bank } : r;
  });
}

export interface FlowBuckets {
  of: (r: HubFlowTxn) => string;
  isIn: (bucket: string) => boolean;
  label: (bucket: string) => string;
  color: (bucket: string) => string;
  /** how many to show per side before "Other" */
  max: number;
}

/**
 * Build a multi-hub Sankey flow (sources → business/bank hubs or expanded child accounts → spending targets).
 * - In "all" scope: each business is a hub in the middle; clicking a business expands it into its child bank/card accounts.
 * - In "this" scope: each bank/card account is its own hub in the middle.
 */
export function hubFlowData(
  rawRows: readonly HubFlowTxn[],
  opts: {
    scope: "this" | "all";
    mode: FlowMode;
    label: (account: string) => string;
    other: string;
    expandedEntities: ReadonlySet<string>;
    entityBankFallback?: ReadonlyMap<string, string>;
    /** The money picture's own categories, sides and colours instead of ledger accounts. */
    buckets?: FlowBuckets | undefined;
  },
) {
  const { scope, mode, label, other, expandedEntities, entityBankFallback, buckets } = opts;
  // A card is paid off from the bank, so its spending flows through the business's main bank account, not a second "source".
  const rows = foldCardAccounts(rawRows, entityBankFallback);

  // Count distinct accounts per entity so we know which entity hubs can expand into child subtrees.
  const entityAccounts = new Map<string, Set<string>>();
  const entityMeta = new Map<string, { name: string; flag: string }>();
  for (const r of rows) {
    let set = entityAccounts.get(r.entity);
    if (!set) entityAccounts.set(r.entity, (set = new Set()));
    set.add(r.account);
    if (!entityMeta.has(r.entity)) entityMeta.set(r.entity, { name: r.entityName, flag: r.flag });
  }

  // Decide the middle hub key for each row (either entity hub or child account hub).
  const hubKeyOf = (r: HubFlowTxn) => {
    if (scope === "this") return `acct:${r.entity}:${r.account}`;
    const accts = entityAccounts.get(r.entity);
    if (expandedEntities.has(r.entity) && (accts?.size ?? 0) > 1) return `acct:${r.entity}:${r.account}`;
    return `ent:${r.entity}`;
  };

  // Every row signed against its side (refunds shrink their expense, chargebacks their income), then netted per key across hubs.
  interface NormFlow {
    side: "in" | "out";
    rawKey: string;
    hubKey: string;
    amount: number;
  }
  const raw: NormFlow[] = [];
  // by row type (core inSide): an expense refund or equity contribution nets cleanly against its category
  if (mode === "account") {
    for (const r of rows) {
      if (Math.abs(r.amount) <= 0.005) continue;
      const key = buckets ? buckets.of(r) : r.category,
        isIn = buckets ? buckets.isIn(key) : netted(r.category) ? false : inSide(r);
      raw.push({ side: isIn ? "in" : "out", rawKey: key, hubKey: hubKeyOf(r), amount: isIn ? r.amount : -r.amount });
    }
  } else {
    for (const r of rows) {
      if (Math.abs(r.amount) <= 0.005) continue;
      const k = payerOf({ desc: r.desc, who: r.who } as Txn) || "?",
        isIn = inSide(r);
      raw.push({ side: isIn ? "in" : "out", rawKey: k, hubKey: hubKeyOf(r), amount: isIn ? r.amount : -r.amount });
    }
  }

  // a refund or chargeback is signed against its side; net per (side, key, hub)
  const net = new Map<string, NormFlow>();
  for (const n of raw) {
    const k = `${n.side}|${n.rawKey}|${n.hubKey}`,
      cur = net.get(k);
    if (cur) cur.amount += n.amount;
    else net.set(k, { ...n });
  }
  // Chosen representation: a source/target keeps the same value whether hubs are collapsed or expanded, so each key is netted
  // across hubs first. Its edges are the hub contributions on the winning sign, scaled to that net; the losing sign (a refund
  // or chargeback that landed in another bank) is absorbed proportionally rather than drawn, since edges cannot be negative.
  const byKey = new Map<string, NormFlow[]>();
  for (const n of net.values()) {
    const k = `${n.side}|${n.rawKey}`;
    byKey.set(k, [...(byKey.get(k) ?? []), n]);
  }
  const normalized: NormFlow[] = [];
  for (const group of byKey.values()) {
    const total = group.reduce((a, n) => a + n.amount, 0);
    if (Math.abs(total) <= 0.005) continue;
    const win = group.filter((n) => Math.sign(n.amount) === Math.sign(total)),
      scale = total / win.reduce((a, n) => a + n.amount, 0);
    for (const n of win)
      normalized.push(total > 0 ? { ...n, amount: n.amount * scale } : { ...n, side: n.side === "in" ? "out" : "in", amount: -n.amount * scale });
  }

  // Build top-N sources and targets
  const inn = new Map<string, number>(),
    out = new Map<string, number>();
  for (const n of normalized) {
    const m = n.side === "in" ? inn : out;
    m.set(n.rawKey, (m.get(n.rawKey) ?? 0) + n.amount);
  }
  const mkSide = (side: "in" | "out", m: Map<string, number>, colors: string[], maxN: number) =>
    topN(
      [...m].map(([k, value]) => ({ key: `${side}:${k}`, label: buckets ? buckets.label(k) : mode === "account" ? label(k) : k, value, color: "" })),
      buckets?.max ?? maxN,
      { key: `${side}:~other`, label: other, color: "" },
    ).map(
      (x, i) =>
        ({ ...x, color: x.key.endsWith(":~other") ? "var(--color-sub)" : buckets ? buckets.color(flowKey(x.key)!) : colors[i % colors.length]! }) as FlowItem,
    );

  const sources = mkSide("in", inn, IN, 5);
  const targets = mkSide("out", out, OUT, 6);
  const keptSrc = new Set(sources.map((s) => s.key));
  const keptDst = new Set(targets.map((d) => d.key));

  // Build hub nodes and folded edges
  const edgeMap = new Map<string, FlowHubEdge>();
  const hubIn = new Map<string, number>(),
    hubOut = new Map<string, number>();
  const hubKeysOrdered: string[] = [];
  const seenHub = new Set<string>();

  for (const n of normalized) {
    if (!seenHub.has(n.hubKey)) {
      seenHub.add(n.hubKey);
      hubKeysOrdered.push(n.hubKey);
    }
    if (n.side === "in") {
      const fromKey = keptSrc.has(`in:${n.rawKey}`) ? `in:${n.rawKey}` : "in:~other";
      const ek = `${fromKey}→${n.hubKey}`;
      const cur = edgeMap.get(ek);
      if (cur) cur.value += n.amount;
      else edgeMap.set(ek, { from: fromKey, to: n.hubKey, value: n.amount });
      hubIn.set(n.hubKey, (hubIn.get(n.hubKey) ?? 0) + n.amount);
    } else {
      const toKey = keptDst.has(`out:${n.rawKey}`) ? `out:${n.rawKey}` : "out:~other";
      const ek = `${n.hubKey}→${toKey}`;
      const cur = edgeMap.get(ek);
      if (cur) cur.value += n.amount;
      else edgeMap.set(ek, { from: n.hubKey, to: toKey, value: n.amount });
      hubOut.set(n.hubKey, (hubOut.get(n.hubKey) ?? 0) + n.amount);
    }
  }

  // Assign stable color per entity so a business and its expanded child accounts share the same color family.
  const entityOrder = [...entityMeta.keys()];
  const entityColor = (entId: string) => (buckets ? "var(--color-sub)" : HUB_COLORS[Math.max(0, entityOrder.indexOf(entId)) % HUB_COLORS.length]!);

  const hubs: FlowItem[] = hubKeysOrdered
    .map((key) => {
      const val = Math.max(hubIn.get(key) ?? 0, hubOut.get(key) ?? 0);
      if (key.startsWith("ent:")) {
        const entId = key.slice(4);
        const meta = entityMeta.get(entId);
        const count = entityAccounts.get(entId)?.size ?? 0;
        return {
          key,
          label: `${meta?.flag ? `${meta.flag} ` : ""}${meta?.name ?? entId}`,
          sub: count > 1 ? `${count} accts` : [...(entityAccounts.get(entId) ?? [])][0],
          value: val,
          color: entityColor(entId),
          expandable: count > 1,
        } satisfies FlowItem;
      }
      const rest = key.slice(5);
      const sep = rest.indexOf(":");
      const entId = rest.slice(0, sep);
      const acct = rest.slice(sep + 1);
      const meta = entityMeta.get(entId);
      const isChild = scope === "all" && expandedEntities.has(entId);
      return {
        key,
        label: acct,
        sub: isChild ? meta?.name : undefined,
        value: val,
        color: scope === "this" ? HUB_COLORS[hubKeysOrdered.indexOf(key) % HUB_COLORS.length]! : entityColor(entId),
        isChild,
        parentKey: isChild ? `ent:${entId}` : undefined,
      } satisfies FlowItem;
    })
    .filter((h) => h.value > 0)
    .sort((a, b) => {
      // Keep children of the same expanded entity grouped together
      const pa = a.parentKey ?? a.key;
      const pb = b.parentKey ?? b.key;
      if (pa === pb) return b.value - a.value;
      return b.value - a.value;
    });

  return {
    sources,
    hubs,
    targets,
    edges: [...edgeMap.values()],
    totalIn: sources.reduce((a, s) => a + s.value, 0),
    totalOut: targets.reduce((a, d) => a + d.value, 0),
  };
}

/** The account or counterparty of a node key; null for Other, surplus, deficit and the middle. */
export const flowKey = (key: string) => {
  const k = key.slice(key.indexOf(":") + 1);
  return /^(in|out):/.test(key) && k !== "~other" ? k : null;
};
