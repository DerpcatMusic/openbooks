// Everyday actions across all the books, shared by the screens (/api/batch, /api/undo) and the tools (MCP, CLI, in-app AI): file many
// rows at once, take a change back, let the rules engine file what it is sure of, answer transfer questions, see the money picture.
import { pictureBucket, categorizeQueue, closedOn, monthsIn, picture, serviceOf, type Coa, type BooksDoc } from "@openbooks/core";
import { Books, type AuditRow } from "@openbooks/storage";
import { Effect, Schema } from "effect";
import { combinedFlow, decideTransferPair, transferSuggestions } from "./money.ts";
import { defineTool, ToolError, type Tool } from "./registry.ts";
import type { Helpers } from "./filings.ts";

export interface BatchChange {
  entity: string;
  ids: readonly string[];
  category: string;
  /** Also file everything whose text contains this, now and later. */
  rule?: string | undefined;
}
/** One undoable moment in one business's books. */
export interface UndoStep {
  entity: string;
  at: string;
}

const lastChange = (e: string) => Books.use((b) => b.audit(e, { kind: "classify", limit: 1 })).pipe(Effect.map((r): AuditRow | undefined => r[0]));
/** File every change or none: when one is refused (a closed month), the ones already made are taken back. */
export const applyBatch = (changes: readonly BatchChange[]) =>
  Effect.gen(function* () {
    const undo: UndoStep[] = [];
    // a line of a split or a journal entry takes its category from there, so filing it would change nothing
    for (const c of changes) {
      const rows = new Map((yield* Books.use((b) => b.ledger(c.entity))).map((t) => [t.id, t]));
      const bad = c.ids.find((i) => !rows.has(i) || rows.get(i)!.source === "journal" || rows.get(i)!.why === "split");
      if (bad) return yield* new ToolError({ message: `${bad} in ${c.entity} can't be filed here: it is missing, a journal line, or part of a split` });
    }
    const file = (c: BatchChange) =>
      Effect.gen(function* () {
        const before = yield* lastChange(c.entity);
        yield* Books.use((b) => b.classify(c.entity, c.ids, c.category, c.rule));
        const after = yield* lastChange(c.entity);
        if (after && after.id !== before?.id) undo.push({ entity: c.entity, at: after.at });
      }).pipe(Effect.tapError(() => undoBatch(undo).pipe(Effect.ignore)));
    for (const c of changes) {
      yield* file(c);
      if (!c.rule) continue;
      // a rule files the rows it matches; a picked row it doesn't match (or that an exception held) is still what the user picked
      const ids = new Set(c.ids),
        left = (yield* Books.use((b) => b.ledger(c.entity))).filter((t) => ids.has(t.id) && t.category !== c.category).map((t) => t.id);
      if (left.length) yield* file({ entity: c.entity, ids: left, category: c.category });
    }
    return undo;
  });
/** Newest first. The answer undoes the undo. */
export const undoBatch = (steps: readonly UndoStep[]) =>
  Effect.gen(function* () {
    const redo: UndoStep[] = [];
    for (const s of steps.toReversed()) redo.push({ entity: s.entity, at: (yield* Books.use((b) => b.undo(s.entity, s.at))).at });
    return redo;
  });

/** The last day of "YYYY-MM". */
const monthEnd = (ym: string) => new Date(Date.UTC(+ym.slice(0, 4), +ym.slice(5), 0)).toISOString().slice(0, 10);

const S = Schema.String,
  N = Schema.Number,
  B = Schema.Boolean,
  o = Schema.optionalKey,
  arr = Schema.Array,
  st = Schema.Struct;
const ISO = S.check(Schema.isPattern(/^\d{4}-\d{2}-\d{2}$/u));
const ID = S.check(Schema.isPattern(/^[A-Za-z0-9-]{1,64}(~\d{1,3})?$/u));
const REF = S.check(Schema.isPattern(/^[a-z0-9-]+\/[A-Za-z0-9-]+$/u)).annotate({ description: '"<entity>/<transaction id>"' });
const CONFIRM = o(B.annotate({ description: "Set true only after the user agreed to this change." }));
const CATEGORY = S.check(Schema.isPattern(/^(ask|[a-z-]+:[a-z0-9\p{L}-]+)$/u)).annotate({
  description: 'Ledger account "type:name" (see chart_of_accounts), or "ask"',
});
const STEP = st({ entity: S, at: S });
const said = (x: { readonly _tag: string; readonly message?: string }) =>
  new ToolError({ message: x._tag === "UnknownEntity" ? "No such business in these books: see list_entities" : x.message || x._tag });

export function actionTools(h: Pick<Helpers, "entityOf" | "ledgerOf" | "docOf" | "input">): Tool[] {
  const money_picture = defineTool({
    name: "money_picture",
    title: { en: "Money picture", he: "תמונת הכסף" },
    description:
      'Where the money came from and where it went, across ALL the businesses together (or one, with `entity`), in one currency: business in (earn), personal in (gain), business costs (cost), personal spending (spend); by month, by category and by service. Moves between the user\'s own accounts are left out; in − out is the sum of the rows. Start here for "how am I doing" questions.',
    kind: "read",
    input: h.input({
      from: o(ISO.annotate({ description: "First day. Default: January 1st of this year" })),
      to: o(ISO.annotate({ description: "Last day. Default: today" })),
      currency: o(S.check(Schema.isPattern(/^[A-Z]{3}$/u)).annotate({ description: "Default USD" })),
    }),
    output: st({
      currency: S,
      from: S,
      to: S,
      in: N,
      out: N,
      net: N,
      sides: st({ earn: N, gain: N, cost: N, spend: N }),
      months: arr(st({ ym: S, earn: N, gain: N, cost: N, spend: N })),
      categories: arr(st({ id: S, side: S, total: N, count: N, categories: arr(S) })),
      services: arr(st({ name: S, category: S, total: N, count: N })),
      missingRates: arr(st({ currency: S, date: S })),
    }),
    run: (a) =>
      Effect.gen(function* () {
        const today = new Date().toLocaleDateString("sv-SE"),
          from = a.from ?? `${today.slice(0, 4)}-01-01`,
          to = a.to ?? today;
        if (from > to) return yield* new ToolError({ message: "`from` is after `to`" });
        const f = yield* combinedFlow(a.currency ?? "USD", from, to).pipe(Effect.mapError((x) => said(x as { _tag: string })));
        if (a.entity && !f.entities.some((e) => e.id === a.entity)) return yield* new ToolError({ message: `No business "${a.entity}": see list_entities` });
        const rows = f.txns.filter((t) => !a.entity || t.entity === a.entity);
        const p = picture(rows, monthsIn({ from: from.slice(0, 7), to: to.slice(0, 7) }));
        const by = new Map<string, { name: string; category: string; total: number; count: number }>();
        for (const t of rows) {
          const s = serviceOf(t),
            b = pictureBucket(t),
            key = `${b}|${s.key}`,
            v = by.get(key) ?? { name: s.name, category: b, total: 0, count: 0 };
          v.total += t.amount;
          v.count++;
          by.set(key, v);
        }
        return {
          currency: f.currency,
          from,
          to,
          in: p.in,
          out: p.out,
          net: p.net,
          sides: p.sides,
          months: p.months,
          categories: p.buckets.map(({ id, side, total, count, categories }) => ({ id, side, total, count, categories })),
          services: [...by.values()]
            .map((s) => ({ ...s, total: Math.round(s.total * 100) / 100 }))
            .sort((x, y) => Math.abs(y.total) - Math.abs(x.total))
            .slice(0, 100),
          missingRates: f.missing,
        };
      }),
  });

  const CHANGE = st({
    entity: S,
    ids: arr(ID).check(Schema.isBetweenLength(1, 500)),
    category: CATEGORY,
    rule: o(S.check(Schema.isBetweenLength(1, 200)).annotate({ description: "Also always file rows whose text contains this" })),
  });
  const checked = (changes: readonly { entity: string; ids: readonly string[] }[]) =>
    Effect.forEach(
      changes,
      (c) =>
        Effect.gen(function* () {
          const e = yield* h.entityOf({ entity: c.entity }, { entity: undefined }),
            rows = new Map((yield* h.ledgerOf(e)).map((t) => [t.id, t]));
          const bad = c.ids.find((i) => !rows.has(i) || rows.get(i)!.source === "journal" || rows.get(i)!.why === "split");
          if (bad) return yield* new ToolError({ message: `${bad} in ${c.entity} can't be filed here: it is missing, a journal line, or part of a split` });
          return c.ids.map((i) => rows.get(i)!);
        }),
      { concurrency: 1 },
    );
  const batch_classify = defineTool({
    name: "batch_classify",
    title: { en: "File many transactions", he: "סיווג תנועות מרובות" },
    description:
      "WRITES: file many transactions, in one or several businesses, in one go: all of it is saved or none. Call with `dry_run: true` first and show the user the plan; the answer to the real call has `undo` steps for undo_change. More than 20 rows, or any rule, needs the user's confirmation.",
    kind: "write",
    input: h.input({ changes: arr(CHANGE).check(Schema.isBetweenLength(1, 100)), dry_run: o(B), confirm: CONFIRM }),
    output: st({
      done: B,
      plan: arr(st({ entity: S, category: S, count: N, total: N, rule: o(S), examples: arr(S) })),
      undo: arr(STEP),
    }),
    annotations: { destructive: true, idempotent: false },
    confirm: (a) => {
      const n = a.changes.reduce((x, c) => x + c.ids.length, 0),
        rules = a.changes.filter((c) => c.rule).length;
      return Effect.succeed(!a.dry_run && (n > 20 || rules) ? `File ${n} transactions${rules ? ` and add ${rules} rule${rules > 1 ? "s" : ""}` : ""}?` : null);
    },
    run: (a) =>
      Effect.gen(function* () {
        const rows = yield* checked(a.changes);
        const plan = a.changes.map((c, i) => ({
          entity: c.entity,
          category: c.category,
          count: c.ids.length,
          total: Math.round(rows[i]!.reduce((n, t) => n + t.amount, 0) * 100) / 100,
          ...(c.rule ? { rule: c.rule } : {}),
          examples: [...new Set(rows[i]!.map((t) => serviceOf(t).name))].slice(0, 5),
        }));
        if (a.dry_run) return { done: false, plan, undo: [] };
        const undo = yield* applyBatch(a.changes).pipe(Effect.mapError(said));
        return { done: true, plan, undo };
      }),
  });

  const auto_categorize = defineTool({
    name: "auto_categorize",
    title: { en: "File what's certain", he: "סיווג אוטומטי של הוודאי" },
    description:
      "WRITES (unless dry_run): file the uncategorized transactions of one business (or, without `entity`, of all of them) that past choices make certain, and return the rest as questions with the best guess, for you to put to the user. Undoable with undo_change.",
    kind: "write",
    input: h.input({
      dry_run: o(B),
      min_confidence: o(N.check(Schema.isBetween({ minimum: 50, maximum: 99 })).annotate({ description: "Default 85" })),
      confirm: CONFIRM,
    }),
    output: st({
      done: B,
      filed: arr(st({ entity: S, id: S, date: S, service: S, amount: N, category: S, confidence: N })),
      questions: arr(st({ entity: S, id: S, date: S, service: S, desc: S, amount: N, guess: Schema.NullOr(S), confidence: N })),
      undo: arr(STEP),
    }),
    annotations: { destructive: false, idempotent: true },
    run: (a) =>
      Effect.gen(function* () {
        const es = a.entity
          ? [yield* h.entityOf(a, { entity: undefined })]
          : yield* Books.use((b) => b.entities).pipe(Effect.map((l) => l.map((m) => ({ id: m.id, meta: m }))));
        const min = a.min_confidence ?? 85;
        const filed: { entity: string; id: string; date: string; service: string; amount: number; category: string; confidence: number }[] = [];
        const questions: {
          entity: string;
          id: string;
          date: string;
          service: string;
          desc: string;
          amount: number;
          guess: string | null;
          confidence: number;
        }[] = [];
        for (const e of es) {
          const all = yield* h.ledgerOf(e),
            coa = yield* h.docOf<Coa>(e, "coa", {}),
            close = (yield* h.docOf<BooksDoc>(e, "books", {})).closeDate ?? null;
          const open = all.filter((t) => t.category === "ask" && t.source !== "journal" && !closedOn(t.date, close)),
            queue = categorizeQueue(open, all, coa);
          for (const t of open) {
            const s = queue.get(t.id),
              base = { entity: e.id, id: t.id, date: t.date, service: serviceOf(t).name, amount: t.amount };
            if (s && s.confidence >= min && t.why !== "split") filed.push({ ...base, category: s.account, confidence: s.confidence });
            else questions.push({ ...base, desc: t.desc, guess: s?.account ?? null, confidence: s?.confidence ?? 0 });
          }
        }
        if (a.dry_run || !filed.length) return { done: false, filed, questions, undo: [] };
        const by = new Map<string, { entity: string; category: string; ids: string[] }>();
        for (const f of filed) {
          const key = `${f.entity}|${f.category}`,
            c = by.get(key) ?? { entity: f.entity, category: f.category, ids: [] };
          c.ids.push(f.id);
          by.set(key, c);
        }
        const undo = yield* applyBatch([...by.values()]).pipe(Effect.mapError(said));
        return { done: true, filed, questions, undo };
      }),
  });

  const undo_change = defineTool({
    name: "undo_change",
    title: { en: "Undo", he: "ביטול שינוי" },
    description:
      "WRITES: take back a change to the books. With `steps` (the `undo` list another tool returned), exactly those; without, the latest change of the business. Refused when the same entries changed again since, or the month is closed. The returned `redo` steps bring the change back.",
    kind: "write",
    input: h.input({ steps: o(arr(STEP).check(Schema.isBetweenLength(1, 200))) }),
    output: st({ redo: arr(STEP) }),
    annotations: { destructive: false, idempotent: false },
    run: (a, ctx) =>
      Effect.gen(function* () {
        if (a.steps) return { redo: yield* undoBatch(a.steps).pipe(Effect.mapError(said)) };
        const e = yield* h.entityOf(a, ctx);
        const r = yield* Books.use((b) => b.undo(e.id)).pipe(Effect.mapError(said));
        return { redo: [{ entity: e.id, at: r.at }] };
      }),
  });

  const SIDE = st({ ref: S, date: S, amount: N, currency: S, account: S, desc: S });
  const list_transfers = defineTool({
    name: "list_transfers",
    title: { en: "Transfers to confirm", he: "העברות לאישור" },
    description:
      "Pairs of transactions that look like one move between the user's own accounts but that the banks' figures don't prove. Ask the user about each, then call decide_transfer. Proven pairs are already settled and not listed.",
    kind: "read",
    input: h.input({}),
    output: st({ transfers: arr(st({ out: SIDE, in: SIDE, days: N, difference: N })) }),
    run: (a) =>
      transferSuggestions(a.entity).pipe(
        Effect.mapError((x) => said(x as { _tag: string })),
        Effect.map((ms) => {
          const side = (r: (typeof ms)[number]["out"]) => ({
            ref: `${r.entity}/${r.id}`,
            date: r.date,
            amount: r.amount,
            currency: r.currency,
            account: r.account,
            desc: r.desc,
          });
          return { transfers: ms.map((m) => ({ out: side(m.out), in: side(m.in), days: m.gap, difference: Math.round(m.diff * 10_000) / 10_000 })) };
        }),
      ),
  });
  const decide_transfer = defineTool({
    name: "decide_transfer",
    title: { en: "Confirm or reject a transfer", he: "אישור או דחיית העברה" },
    description:
      "WRITES: say whether two transactions are one move between the user's own accounts. Confirming files both sides as a transfer; rejecting stops the question.",
    kind: "write",
    input: h.input({ out: REF, in: REF, as: Schema.Literals(["confirmed", "rejected"]) }),
    output: st({ out: S, in: S, as: S }),
    annotations: { destructive: false, idempotent: true },
    run: (a) => decideTransferPair({ out: a.out, in: a.in }, a.as).pipe(Effect.mapError(said), Effect.as({ out: a.out, in: a.in, as: a.as })),
  });

  const close_month = defineTool({
    name: "close_month",
    title: { en: "Close a month", he: "סגירת חודש" },
    description:
      "WRITES only with `lock: true`. Is a month finished, in every business (or one, with `entity`)? Each business: transactions not filed yet, bank statements that don't add up, and whether it is locked. With `lock: true` it locks every business that is ready, so nothing up to the month's last day changes by accident. Confirm with the user first.",
    kind: "write",
    input: h.input({ month: S.check(Schema.isPattern(/^\d{4}-(0[1-9]|1[0-2])$/u)).annotate({ description: "YYYY-MM" }), lock: o(B), confirm: CONFIRM }),
    output: st({ month: S, ended: B, businesses: arr(st({ entity: S, unfiled: N, mismatched: arr(st({ account: S, difference: N })), ready: B, locked: B })) }),
    annotations: { destructive: false, idempotent: true },
    confirm: (a) => Effect.succeed(a.lock ? `Lock the books through ${a.month}?` : null),
    run: (a) =>
      Effect.gen(function* () {
        const end = monthEnd(a.month),
          ended = end < new Date().toLocaleDateString("sv-SE");
        const es = a.entity
          ? [yield* h.entityOf(a, { entity: undefined })]
          : yield* Books.use((b) => b.entities).pipe(Effect.map((l) => l.map((m) => ({ id: m.id, meta: m }))));
        const businesses: { entity: string; unfiled: number; mismatched: { account: string; difference: number }[]; ready: boolean; locked: boolean }[] = [];
        for (const e of es) {
          const doc = yield* h.docOf<BooksDoc>(e, "books", {}),
            wasLocked = closedOn(end, doc.closeDate ?? null);
          const unfiled = (yield* h.ledgerOf(e)).filter((t) => t.category === "ask" && t.date <= end).length;
          const { checks } = yield* Books.use((b) => b.checks(e.id)).pipe(Effect.mapError(said));
          const mismatched = checks
            .filter((c) => c.period[1] <= end && c.period[1] >= `${a.month}-01` && Math.abs(c.total - c.parsed) >= 0.005)
            .map((c) => ({ account: c.label, difference: Math.round((c.total - c.parsed) * 100) / 100 }));
          const ready = ended && !unfiled && !mismatched.length,
            locks = !!a.lock && ready && !wasLocked;
          if (locks) yield* Books.use((b) => b.putDoc(e.id, "books", { ...doc, closeDate: end })).pipe(Effect.mapError(said));
          businesses.push({ entity: e.id, unfiled, mismatched, ready, locked: wasLocked || locks });
        }
        return { month: a.month, ended, businesses };
      }),
  });
  return [money_picture, batch_classify, auto_categorize, undo_change, list_transfers, decide_transfer, close_month];
}
