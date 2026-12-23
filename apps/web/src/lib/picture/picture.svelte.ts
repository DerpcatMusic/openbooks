// The rows of every business in one currency (GET /api/flow), with the service and bucket of each, shared by Home and Transactions.
// The filters live here too, so a month picked on Home is still picked in Transactions.
import { group, monthsIn, normalizeRule, picture, pictureBucket, ruleText, serviceOf, type MoneySide, type Service } from "@openbooks/core";
import { api, ApiError, type CombinedFlow, type CombinedFlowTxn, type UndoStep } from "../api.ts";
import { has, PACKS, t, lang } from "../i18n.svelte.ts";
import { catLabel, ent, load, S, toast } from "../stores/books.svelte.ts";
import type { IconName } from "../ui/icons.ts";
import type { SelectGroup } from "../ui/types.ts";

export type Row = CombinedFlowTxn & { svc: Service; bucket: string };
const saved = (k: string) => {
  try {
    return localStorage.getItem(k);
  } catch {
    return null;
  }
};
export const remember = (k: string, v: string) => {
  try {
    localStorage.setItem(k, v);
  } catch {}
};

export const P = $state({
  flow: null as CombinedFlow | null,
  /** "" = every business together. */
  entity: "",
  currency: saved("ob-pic-cur") ?? "",
  month: "",
  bucket: "",
  service: "",
  account: "",
  /** An exact ledger account or "type:<group>", from links in other screens. */
  cat: "",
  q: "",
});
export const currency = () => P.currency || ent().currency || "USD";
export const clearFilters = () => Object.assign(P, { month: "", bucket: "", service: "", account: "", cat: "", q: "" });

let asked = 0;
/** Load the year. Without /api/flow (the browser-only app) the open business stands in, in its own currency. */
export async function loadPicture(year: number, cur: string) {
  const mine = ++asked,
    from = `${year}-01-01`,
    to = `${year}-12-31`;
  let next: CombinedFlow;
  try {
    next = await api.flow(cur, from, to);
  } catch {
    const e = ent(),
      own = e.currency ?? "USD";
    const txns = (S.data?.txns ?? [])
      .filter((x) => x.source !== "journal" && x.amount && group(x.category) !== "transfer" && x.date >= from && x.date <= to)
      .map((x): CombinedFlowTxn => ({
        id: x.id,
        entity: e.id ?? "",
        entityName: e.short ?? e.name ?? "",
        flag: e.flag ?? "",
        account: x.account,
        date: x.date,
        category: x.category,
        desc: x.desc,
        ...(x.who ? { who: x.who } : {}),
        amount: x.amount,
        nativeAmount: x.native?.amount ?? x.amount,
        nativeCurrency: x.native?.currency ?? own,
      }));
    next = {
      currency: own,
      from,
      to,
      entities: [{ id: e.id ?? "", name: e.short ?? e.name ?? "", flag: e.flag ?? "", currency: own, accounts: [...new Set(txns.map((x) => x.account))] }],
      txns,
      missing: [],
    };
  }
  if (mine === asked) P.flow = next;
}

export const rowsOf = (f: CombinedFlow | null, entity: string): Row[] =>
  (f?.txns ?? []).filter((x) => !entity || x.entity === entity).map((x) => ({ ...x, svc: serviceOf(x), bucket: pictureBucket(x) }));
export const monthsOf = (year: number) => monthsIn({ from: `${year}-01`, to: `${year}-12` });
export const pictureOf = (rows: readonly Row[], months: readonly string[]) => picture(rows, months);

/** Colour always means the same: green business in, blue personal in, orange business costs, pink personal spending. */
export const COLOR: Record<MoneySide, string> = {
  earn: "var(--color-good)",
  gain: "var(--color-accent)",
  cost: "var(--color-warn)",
  spend: "var(--color-pink)",
};
const ICON: Record<string, IconName> = {
  "music-royalties": "music",
  paypal: "bag",
  sales: "bag",
  "plugin-sales": "plug",
  youtube: "play",
  patreon: "heart",
  subscriptions: "heart",
  services: "user",
  client: "user",
  cashback: "gift",
  "bit-withdrawal": "phone",
  "phone-internet": "phone",
  "reserve-pay": "shield",
  savings: "bank",
  interest: "bank",
  fees: "bank",
  "ai-models": "sparkle",
  advertising: "horn",
  software: "code",
  travel: "plane",
  "credit-card": "card",
  people: "users",
  contractors: "users",
  owner: "card",
  equipment: "bag",
  ask: "alert",
  transfer: "refresh",
};
const nameOf = (bucket: string) => bucket.slice(bucket.indexOf(":") + 1);
export const bucketIcon = (bucket: string): IconName =>
  ICON[nameOf(bucket)] ?? (bucket.startsWith("earn") ? "arrow-down-left" : bucket.startsWith("cost") ? "bag" : "wallet");
export const bucketLabel = (bucket: string, category?: string) => {
  const k = `pic.b.${nameOf(bucket)}`;
  if (has(k)) return t(k);
  return category ? catLabel(category) : catLabel(`x:${nameOf(bucket)}`);
};
export const serviceName = (s: Service) => (lang() === "he" && s.he ? s.he : s.name);

// ---------- filing rows of any business ----------
/** The ledger accounts to offer for rows of these businesses. For rows of several, the names all of them have; `to` turns one back into each one's account. */
export function choices(entities: readonly string[]): { groups: SelectGroup[]; to: (value: string, entity: string) => string } {
  const accountsOf = (id: string) => {
    const e = S.data?.entities.find((x) => x.id === id),
      pack = PACKS.find((p) => e?.kind && e.kind in p.manifest.legacyKinds) ?? PACKS.find((p) => p.manifest.id === "us")!;
    const used = (P.flow?.txns ?? []).filter((x) => x.entity === id).map((x) => x.category);
    const ruled = id === S.e ? (S.data?.rules ?? []).flatMap((r) => normalizeRule(r).then.account ?? []) : [];
    return [...new Set([...pack.manifest.accounts, ...used, ...ruled, "transfer:internal"])].filter((c) => c !== "ask");
  };
  const byType = (cs: readonly { value: string; label: string; type: string }[]): SelectGroup[] => {
    const m = new Map<string, { value: string; label: string }[]>();
    for (const c of cs) m.set(c.type, [...(m.get(c.type) ?? []), { value: c.value, label: c.label }]);
    return [...m].map(([type, options]) => ({ label: t(`type.${type}`), options: options.toSorted((a, b) => a.label.localeCompare(b.label)) }));
  };
  if (entities.length < 2)
    return {
      groups: byType(accountsOf(entities[0] ?? S.e).map((c) => ({ value: c, label: catLabel(c), type: group(c) }))),
      to: (v) => v,
    };
  const key = (c: string) => pictureBucket({ category: c, amount: -1 });
  const maps = new Map(
    entities.map((id) => [
      id,
      new Map(
        accountsOf(id)
          .toReversed()
          .map((c) => [key(c), c]),
      ),
    ]),
  );
  const shared = [...maps.get(entities[0]!)!].filter(([k]) => [...maps.values()].every((m) => m.has(k)));
  return {
    groups: byType(shared.map(([k, c]) => ({ value: k, label: bucketLabel(k, c), type: group(c) }))),
    to: (v, id) => maps.get(id)?.get(v) ?? v,
  };
}

const failed = (x: unknown) => toast(x instanceof Error ? x.message : String(x));
/** Save, then offer the way back in the same place. Undoing offers the way forward again. */
export async function file(
  rows: readonly Pick<Row, "id" | "entity">[],
  to: (entity: string) => string,
  label: string,
  rules: ReadonlyMap<string, string> = new Map(),
  ruleOf?: (r: Row) => string,
) {
  const by = new Map<string, { entity: string; ids: string[]; category: string; rule?: string }>();
  for (const r of rows) {
    const rule = ruleOf ? rules.get(`${r.entity}|${ruleOf(r as Row)}`) : undefined,
      key = `${r.entity}|${rule ?? ""}`,
      c = by.get(key) ?? { entity: r.entity, ids: [], category: to(r.entity), ...(rule ? { rule } : {}) };
    c.ids.push(r.id);
    by.set(key, c);
  }
  const changes = [...by.values()];
  try {
    const { undo } = await api.batch(changes);
    offerUndo(t("pic.filed", { n: rows.length, cat: label }), undo, t("pic.undone"));
  } catch (x) {
    if (!(x instanceof ApiError && (x.status === 404 || x.status === 403))) return failed(x);
    // the browser-only app: one business, no way back in one step
    for (const c of changes) await api.post("/api/category", { ids: c.ids, category: c.category, rule: c.rule }, c.entity).catch(failed);
    toast(t("pic.filed", { n: rows.length, cat: label }));
  }
  await load();
}
function offerUndo(msg: string, steps: UndoStep[], then: string) {
  if (!steps.length) return toast(msg);
  toast(msg, {
    label: then === t("pic.undone") ? t("pic.undo") : t("pic.redo"),
    run: () =>
      void api
        .undo(steps)
        .then(({ undo }) => {
          offerUndo(then, undo, msg);
          return load();
        })
        .catch(failed),
  });
}

/** One rule per business and service among the picked rows, with how many rows of the year each reaches. */
export function rulesFor(picked: readonly Row[]): { key: string; entity: string; service: Service; text: string; reach: number }[] {
  const by = new Map<string, Row[]>();
  for (const r of picked) by.set(`${r.entity}|${r.svc.key}`, [...(by.get(`${r.entity}|${r.svc.key}`) ?? []), r]);
  return [...by].map(([key, rows]) => {
    const entity = rows[0]!.entity,
      all = (P.flow?.txns ?? []).filter((x) => x.entity === entity),
      text = rows[0]!.who ? `bit: ${rows[0]!.who}` : ruleText(rows, all);
    return { key, entity, service: rows[0]!.svc, text, reach: all.filter((x) => (x.who ? `bit: ${x.who}` : x.desc).includes(text)).length };
  });
}
