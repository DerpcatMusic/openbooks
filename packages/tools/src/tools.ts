// The 16 tools of mcp_server.py (+ list_bills / draft_bill / aging_report, + the deduction and split tools), same names, inputs, structuredContent, annotations and confirmation rules (port; parity-tested
// against the Python server in apps/server/src/mcp.test.ts). Amounts round like Python (pyRound); labels are the English chart
// of accounts, as before: tool results feed models and MCP clients, the UI translates on its own.
import { readdirSync } from "node:fs";
import { join } from "node:path";
import {
  agingReport,
  balances as coreBalances,
  accountProblem,
  baseId,
  billSources,
  billTotal as coreBillTotal,
  chartOfAccounts,
  type Coa,
  cleanRule,
  cleanRules,
  createTag,
  deductions,
  emptyTags,
  fxOf,
  displayStatus,
  group,
  haystack,
  inRange,
  cleanSplit,
  invoiceSources,
  openAt,
  relatedPartyTags,
  invoiceTotal,
  isBiz,
  isCard,
  isLegacy,
  migrateBill,
  nativeOf,
  normalizeRule,
  paidOf,
  payerOf,
  plOf,
  perMonth,
  pyRound,
  recurring as detectRecurring,
  recurringDismissed,
  pyStr,
  relevantMoves,
  remaining,
  setTag,
  setTagTax,
  splitProblem,
  suggestTags,
  taggable,
  TYPES,
  withOverrides,
  type CrossBorder,
  type DeductionInput,
  type EntityYear,
  type Facts,
  type ResidenceTreatment,
  type RuleOverrides,
  type Trip,
  convert as convertFx,
  currencyOf,
  dueInYear,
  filingRows,
  rateOn,
  readFilings,
  traceCrossRailProvenance,
  type TransferRow,
  type TransfersDoc,
} from "@openbooks/core";
import { handle as connectorHandle, status as connectorStatus } from "@openbooks/importers";
import { Actor, type ActorKind, Books, taxTables } from "@openbooks/storage";
import {
  company as ilCompanyPlan,
  depreciation,
  buildForm1301PortalGuide,
  buildForm150,
  buildIncomeVerificationDossier,
  buildItaSelfServiceActions,
  evaluateBtl672Schedule,
  FORM_150_URL,
  form1301,
  form1301FromBooks,
  recharacterizeForeignExpenses,
  serializeOnlineForm150,
  il,
  ilFacts,
  ilPlan,
  ilSettings,
  isComplete as isCompleteIlTable,
  mandatoryPension,
  paidTotal,
  periodReport,
  vatRegistered,
  ZAIR_SOURCE,
  zairExclusion,
  type CustomerDoc,
  type IlRates,
  type IlTable,
  type InvoiceDoc,
  type Profile,
} from "@openbooks/country-il";
import {
  buildSec6038ASafeHarborPack,
  events5472,
  LABELS_5472,
  ownerFlows,
  partV,
  prepare1099s,
  requiredPartVII,
  transactions5472,
  us,
  usDeadlines,
  usReturn,
  usTrack,
  validate5472,
  type BillLike,
  type Form5472Doc,
  type IrsInput,
  type PartVIIAnswers,
  type UsInputs,
  type UsProfile,
  type UsTable,
  type Vendor1099,
} from "@openbooks/country-us";
import { Rule, RuleInput, type AssetAccount, type DeductionRule, type EntityMeta, type SplitsDoc, type TagsDoc, type Txn } from "@openbooks/schema";
import { Effect, Schema } from "effect";
import { actionTools } from "./actions.ts";
import { filingTools } from "./filings.ts";
import { listLawSources } from "./laws.ts";
import { type MissingFx, netWorthDetail, ratesFor, shiftIso, sortMissing, todayIso, toTransferRow, transferSuggestions, withBase } from "./money.ts";
import { decodeArgs, defineTool, inputJsonSchema, type Needs, NeedsConfirm, type Tool, type ToolCtx, ToolError } from "./registry.ts";

const fail = (message: string) => Effect.fail(new ToolError({ message }));
const repr = (v: unknown) => (typeof v === "string" ? `'${v.replace(/\\/g, "\\\\").replace(/'/g, "\\'")}'` : String(v)); // Python !r for a str
/** round(n + 0, 2) or 0.0: Python rounding, no -0. */
export const r2 = (n: number) => pyRound(n + 0, 2) || 0;
const sum = (xs: readonly number[]) => xs.reduce((a, b) => a + b, 0);
const safeDir = (path: string): string[] => {
  try {
    return readdirSync(path);
  } catch {
    return [];
  }
};

// ---------- chart of accounts (mcp_server.py TYPES / NAMES / BASE) ----------
export const TYPE_LABELS: Record<string, string> = {
  revenue: "Revenue",
  business: "Business income",
  "other-income": "Other income",
  capital: "Savings & fund profits",
  cogs: "Cost of revenue",
  expense: "Operating expenses",
  equity: "Owner's equity",
  transfer: "Transfers",
  exempt: "Exempt (IDF pay & grants)",
  personal: "Personal, family, refunds",
  own: "Your own money moving",
  loan: "Loans",
  ask: "Uncategorized",
};
const NAMES: Record<string, string> = {
  "business:paypal": "PayPal",
  "business:youtube": "YouTube / Google",
  "business:music": "Distributors",
  "business:client": "Clients",
  "business:other": "Other business",
  "capital:child-savings": "Child savings plan",
  "exempt:idf-salary": "IDF pay",
  "own:bit-withdrawal": "bit → bank",
  "revenue:music-royalties": "Music Royalties",
  "revenue:plugin-sales": "Audio Plugin Sales",
  "revenue:patreon": "Patreon Membership Revenue",
  "revenue:services": "Services Revenue",
  "other-income:cashback": "Credit Card Rewards and Cashback",
  "cogs:ai-models": "AI Models and Inference",
  "cogs:hosting": "Hosting and Infrastructure",
  "cogs:platform-fees": "Platform Fees",
  "expense:advertising": "Advertising",
  "expense:software": "Software and Subscriptions",
  "expense:travel": "Airfare & Travel",
  "expense:phone-internet": "Utilities, Phone, and Internet",
  "expense:bank-fees": "Bank Fees",
  "expense:equipment": "Equipment & Supplies",
  "expense:meals": "Meals",
  "expense:professional": "Legal & Professional Services",
  "expense:games": "Games & Media (personal?)",
  "equity:owner": "Owner Contributions & Draws",
  "transfer:internal": "Transfers Between Accounts",
  ask: "Uncategorized",
};
const BASE: Record<string, string[]> = {
  "il-osek-zair": [
    "business:paypal",
    "business:youtube",
    "business:music",
    "business:client",
    "business:other",
    "capital:child-savings",
    "exempt:idf-salary",
    "personal:family",
    "personal:friends",
    "personal:refund",
    "personal:provident-fund",
    "own:savings",
    "own:transfer",
    "own:bit-withdrawal",
  ],
  "us-llc": Object.keys(NAMES).filter((k) => /^(revenue|other-income|cogs|expense|equity|transfer):/.test(k)),
};
const ACCOUNT_TYPES = Object.keys(TYPE_LABELS).filter((t) => t !== "ask");
const CATEGORY = new RegExp(`^(?:${ACCOUNT_TYPES.join("|")}):[a-z0-9][a-z0-9-]*$`);
/** Python str.capitalize(): first character upper, the rest lower. */
const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1).toLowerCase();
export const label = (c: string) => NAMES[c] ?? capitalize(((c.includes(":") ? c.split(":")[1] : c) || c).replace(/-/g, " "));
const checkCategory = (c: string, allowAsk = false) =>
  (c === "ask" && allowAsk) || CATEGORY.test(c)
    ? Effect.succeed(c)
    : fail(
        `category must be "type:name" with type in ${ACCOUNT_TYPES.join(", ")} and name in lowercase letters, digits and dashes (e.g. expense:software)${allowAsk ? ' or "ask"' : ""}; got ${repr(c)}`,
      );

// ---------- entity and ledger helpers ----------
type Entity = { id: string; meta: EntityMeta };
const entityOf$ = ({ id, ...meta }: { id: string } & EntityMeta): Entity => ({ id, meta });
/** The entity a call works on: the app's (ctx) or args.entity, else the first one. */
export const entityOf = (args: { entity?: string | undefined }, ctx: Pick<ToolCtx, "entity">) =>
  Effect.gen(function* () {
    const es = yield* Books.use((b) => b.entities);
    const eid = ctx.entity || args.entity;
    if (!eid) return es[0] ? entityOf$(es[0]) : yield* fail("No entities yet: create one in the app first");
    const m = es.find((x) => x.id === eid);
    return m ? entityOf$(m) : yield* fail(`Unknown entity ${repr(eid)}; see list_entities`);
  });

const gone = (e: string) => () => new ToolError({ message: `Unknown entity ${repr(e)}; see list_entities` });
const refused = (e: Entity) => (x: { readonly _tag: string; readonly message?: string }) =>
  x._tag === "ClosedPeriod" || x._tag === "BadInput" ? new ToolError({ message: x.message! }) : gone(e.id)();
/** The ledger with every amount in the books' currency (money.ts withBase): what every tool sums. */
const ledgerOf = (e: Entity) =>
  Books.use((b) => b.ledger(e.id)).pipe(
    Effect.mapError(gone(e.id)),
    Effect.flatMap((ts) => withBase(ts, currencyOf(e.meta))),
  );
const yearTxns = (e: Entity, y: number) => ledgerOf(e).pipe(Effect.map((ts) => ts.filter((t) => t.date.startsWith(`${y}-`))));
const docOf = <A>(e: Entity, name: string, fallback: A) => Books.use((b) => b.doc(e.id, name, fallback)).pipe(Effect.mapError(gone(e.id)));
const putDoc = (e: Entity, name: string, value: unknown) => Books.use((b) => b.putDoc(e.id, name, value)).pipe(Effect.mapError(refused(e)));
const rulesOf = (e: Entity) => Books.use((b) => b.rules(e.id)).pipe(Effect.mapError(gone(e.id)));
const setRules = (e: Entity, rs: readonly RuleInput[]) => Books.use((b) => b.setRules(e.id, rs)).pipe(Effect.mapError(refused(e)));
const checksOf = (e: Entity) => Books.use((b) => b.checks(e.id)).pipe(Effect.mapError(gone(e.id)));
const allEntitiesOf = () => Books.use((b) => b.entities).pipe(Effect.map((es) => es.map(entityOf$)));
const personDocOf = () => Books.use((b) => b.doc<{ residence?: string; facts?: Facts } | null>("_app", "person", null)).pipe(Effect.orDie);
const homeOf = Books.use((b) => Effect.succeed(b.home)).pipe(Effect.orDie);
const formStrings = (e: Entity, y: number) =>
  docOf<Record<string, Record<string, string | number | null>>>(e, "form", {}).pipe(
    Effect.map((doc) => Object.fromEntries(Object.entries(doc[String(y)] ?? {}).map(([k, v]) => [k, v == null ? v : String(v)]))),
  );
const filingsOf = (e: Entity) => docOf<unknown>(e, "filings", null).pipe(Effect.map(readFilings));
const formedOf = (e: Entity, prof: Record<string, unknown>) => e.meta.formed || (typeof prof.formed === "string" ? prof.formed : undefined);
const entityActiveInYear = (e: Entity, formed: string | undefined, y: number) =>
  !(formed && formed > `${y}-12-31`) && !(e.meta.disposed && e.meta.disposed < `${y}-01-01`);
const uid8 = () => Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => "0123456789abcdefghijklmnopqrstuvwxyz"[b % 36]).join("");
const ensureParty = <P extends { id: string; name?: string }>(e: Entity, docName: "customers" | "vendors", name: string, make: (id: string) => P) =>
  Effect.gen(function* () {
    const list = yield* docOf<P[]>(e, docName, []);
    const found = list.find((x) => (x.name ?? "").toLowerCase() === name.toLowerCase());
    if (found) return found;
    const created = make(uid8());
    yield* putDoc(e, docName, [...list, created]);
    return created;
  });
const makeFxConverter =
  (rateTable: Parameters<typeof convertFx>[0], missingMap: Map<string, MissingFx>) =>
  (amt: number, fromCur: string, toCur: string, date: string): number => {
    if (!amt || fromCur === toCur) return amt;
    const v = convertFx(rateTable, amt, fromCur, toCur, date);
    if (v !== null) return v;
    for (const c of [fromCur, toCur]) if (c !== "ILS" && rateOn(rateTable, c, date) === null) missingMap.set(`${c}|${date}`, { currency: c, date });
    return 0;
  };
const plLines = (ts: readonly Txn[]) =>
  ts.filter((t) => ["revenue", "other", "cogs", "expense"].includes(plOf(t.category) ?? "")).map((t) => ({ date: t.date, amount: t.amount }));
const bizTurnover = (ts: readonly Txn[]) => sum(ts.filter((t) => isBiz(t.category)).map((t) => t.amount));
const stateCode = (prof: { state?: unknown }) => (typeof prof.state === "string" ? prof.state.trim().toUpperCase() : "");
const numField = (v: unknown) => (typeof v === "number" || typeof v === "string" ? Number(v) || 0 : 0);
const summarizeNw = (nw: Awaited<ReturnType<typeof netWorthDetail>> extends Effect.Effect<infer A, any, any> ? A : never, onlyEntity?: string) => {
  const accounts = nw.series
    .filter((s) => !onlyEntity || s.entity === onlyEntity)
    .map((s) => ({
      entity: s.entity,
      account: s.account,
      currency: s.currency,
      liability: s.liability,
      balance: r2(s.native[0] ?? 0),
      converted: s.values[0] ?? 0,
    }));
  const assets = r2(sum(accounts.filter((x) => x.converted > 0).map((x) => x.converted)));
  const liabilities = r2(-sum(accounts.filter((x) => x.converted < 0).map((x) => x.converted)));
  return { accounts, assets, liabilities, total: r2(assets - liabilities) };
};
const partyMap = (e: Entity, docName: "customers" | "vendors") =>
  docOf<{ id: string; name?: string }[]>(e, docName, []).pipe(Effect.map((xs) => new Map(xs.map((x) => [x.id, x.name ?? null]))));
const slim = (t: Txn) => ({ ...t, amount: r2(t.amount), categoryLabel: label(t.category) });

/** Cash-basis P&L in mcp_server.py's shape: expenses positive; transfers, equity, personal, own and exempt money left out. */
export function pl(ts: readonly Txn[]) {
  const of = (k: string) => sum(ts.filter((t) => plOf(t.category) === k).map((t) => t.amount));
  const revenue = of("revenue"),
    cogs = -of("cogs"),
    opex = -of("expense"),
    other = of("other"),
    uncategorized = of("ask");
  const gross = revenue - cogs,
    operating = gross - opex;
  const raw = { revenue, cogs, gross, opex, operating, other, uncategorized, net: operating + other + uncategorized };
  return Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, r2(v)])) as Record<keyof typeof raw, number>;
}
function byAccount(ts: readonly Txn[]) {
  const m = new Map<string, { account: string; label: string; amount: number; count: number }>();
  for (const t of ts) {
    const a = m.get(t.category) ?? { account: t.category, label: label(t.category), amount: 0, count: 0 };
    a.amount += t.amount;
    a.count++;
    m.set(t.category, a);
  }
  return [...m.values()].map((a) => ({ ...a, amount: r2(a.amount) })).sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount));
}

/** Every bank/card account at the end of day `iso` (port of balances_at). */
export const balancesAt = (e: Entity, iso: string, txns?: readonly Txn[]) =>
  Effect.gen(function* () {
    const ts = txns ?? (yield* ledgerOf(e));
    const { checks } = yield* checksOf(e);
    return Object.fromEntries(Object.entries(coreBalances(ts, checks, iso)).map(([k, v]) => [k, r2(v)]));
  });

/** A ledger row by id; the id of a split transaction (which has no row of its own) finds its first line. */
const findTxn = (e: Entity, id: string, txns: readonly Txn[]) => {
  const t = txns.find((x) => x.id === id) ?? txns.find((x) => x.id === `${id}~0`);
  return t ? Effect.succeed(t) : fail(`No transaction ${repr(id)} in ${e.id}`);
};
const assertNoJournal = (e: Entity, ids: readonly string[], ts: readonly Txn[], hint: string, blockSplit = false) =>
  Effect.forEach(
    ids,
    (i) =>
      Effect.flatMap(findTxn(e, i, ts), (t) =>
        t.source === "journal"
          ? fail(`${i} is a journal line: ${hint}`)
          : blockSplit && t.why === "split"
            ? fail(`${i} is part of a split transaction: change it with split_transaction`)
            : Effect.void,
      ),
    { discard: true },
  );
const isoDate = (s: string, field: string) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  const d = m ? new Date(Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!)) : null;
  return d && +m![1]! >= 1 && d.getUTCMonth() === +m![2]! - 1 && d.getUTCDate() === +m![3]! ? Effect.succeed(s) : fail(`${field} must be a date YYYY-MM-DD`);
};

// ---------- schemas & tool builders ----------
const S = Schema.String,
  N = Schema.Number,
  I = Schema.Int,
  B = Schema.Boolean;
const opt = <T extends Schema.Top>(s: T) => Schema.NullOr(s);
const o = Schema.optionalKey,
  arr = Schema.Array,
  lit = Schema.Literals,
  st = Schema.Struct;
const pattern = (re: RegExp, description?: string) => (description ? S.check(Schema.isPattern(re)).annotate({ description }) : S.check(Schema.isPattern(re)));
const strMax = (max: number, description?: string) =>
  description ? S.check(Schema.isMaxLength(max)).annotate({ description }) : S.check(Schema.isMaxLength(max));
const strLen = (min: number, max: number, description?: string) =>
  description ? S.check(Schema.isBetweenLength(min, max)).annotate({ description }) : S.check(Schema.isBetweenLength(min, max));
const intRange = (min: number, max: number, extra?: Record<string, unknown>) =>
  extra ? I.check(Schema.isBetween({ minimum: min, maximum: max })).annotate(extra) : I.check(Schema.isBetween({ minimum: min, maximum: max }));

const PERIOD_RE = /^\d{4}-(0[1-9]|1[0-2])(-(0[1-9]|[12]\d|3[01]))?$/u;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/u;
const ENTITY = { entity: o(pattern(/^[a-z0-9-]+$/u, "Entity id from list_entities. Default: the first entity.")) };
const ID = pattern(/^[A-Za-z0-9-]{1,64}(~\d{1,3})?$/u);
const ID_LIST = arr(ID).check(Schema.isBetweenLength(1, 500));
const CAT_DESC = 'Ledger account "type:name", e.g. expense:software (see chart_of_accounts).';
const CONFIRM = o(
  B.annotate({
    description:
      "Set true only after the user agreed to this change. Not needed (and ignored) when the client supports elicitation: the server asks the user itself.",
  }),
);
const FROM = o(pattern(PERIOD_RE, "Start, inclusive: YYYY-MM or YYYY-MM-DD"));
const TO = o(pattern(PERIOD_RE, "End, inclusive: YYYY-MM or YYYY-MM-DD"));
const optDate = (d: string) => o(pattern(DATE_RE, d));
const optCur = (d: string) => o(pattern(/^[A-Z]{3}$/u, d));
const YEAR = intRange(1990, 2100);
const OPT_YEAR = o(YEAR);
export const input = <F extends Schema.Struct.Fields>(fields: F) => st({ ...fields, ...ENTITY });

const CUR = { currency: opt(S) };
const EY = { entity: S, year: I };
const MISSING_FX = st({ currency: S, date: S });
const BUCKET = st({ count: I, gross: N, deductible: N });
const TXN = st({ id: S, date: S, amount: N, desc: S, account: S, source: S, category: S, categoryLabel: S, why: S });
const PLT = { revenue: N, cogs: N, gross: N, opex: N, operating: N, other: N, uncategorized: N, net: N };
const RULES = arr(RuleInput);
const CONN = st({ provider: S, type: o(S), connected: B, lastSync: o(opt(S)), lastError: o(opt(S)), file: o(opt(S)) });

type Title = readonly [en: string, he: string];
const readTool = <I extends Schema.Top, O extends Schema.Struct.Fields>(
  name: string,
  [en, he]: Title,
  description: string,
  inp: I,
  out: O,
  run: (a: I["Type"], ctx: ToolCtx) => Effect.Effect<Schema.Struct<O>["Type"], ToolError, Needs>,
  extra?: Pick<Tool, "meta" | "palette">,
) => defineTool({ name, title: { en, he }, description, kind: "read", input: inp, output: st(out), run, ...extra });

const writeTool = <I extends Schema.Top, O extends Schema.Struct.Fields>(
  name: string,
  [en, he]: Title,
  description: string,
  inp: I,
  out: O,
  run: (a: I["Type"], ctx: ToolCtx) => Effect.Effect<Schema.Struct<O>["Type"], ToolError, Needs>,
  opts: { annotations: NonNullable<Tool["annotations"]>; confirm?: Tool<I, Schema.Struct<O>>["confirm"]; palette?: Tool["palette"] },
) => defineTool({ name, title: { en, he }, description, kind: "write", input: inp, output: st(out), run, ...opts });

// ---------- tools ----------
const UI_URI = "ui://openbooks/pnl";

const list_entities = readTool(
  "list_entities",
  ["List entities", "רשימת עסקים"],
  "List the businesses (entities) in these books: id, name, kind (us-llc, il-osek-zair, ...) and currency.",
  input({}),
  { entities: arr(st({ id: S, name: opt(S), short: opt(S), kind: opt(S), currency: opt(S), flag: opt(S) })) },
  () =>
    Books.use((b) => b.entities).pipe(
      Effect.map((es) => ({
        entities: es.map((m) => ({
          id: m.id,
          name: m.name ?? null,
          short: m.short ?? null,
          kind: m.kind ?? null,
          currency: m.currency ?? null,
          flag: m.flag ?? null,
        })),
      })),
    ),
);

const list_transactions = readTool(
  "list_transactions",
  ["List transactions", "רשימת תנועות"],
  'List ledger transactions, newest first, with their ledger account (category; "ask" = uncategorized) and why it was assigned (manual, the matching rule text, or journal). Amounts: positive = money in.',
  input({
    from: FROM,
    to: TO,
    account: o(S.annotate({ description: "Bank/card account name exactly as in transactions (e.g. from balances)" })),
    category: o(S.annotate({ description: 'Ledger account "type:name", or just a type (e.g. expense) for all its accounts' })),
    uncategorized: o(B.annotate({ description: 'Only transactions that need review (category "ask")' })),
    search: o(strMax(200, "Case-insensitive text in description, memo, bank category, account or category")),
    limit: o(intRange(1, 500, { default: 50 })),
    offset: o(I.check(Schema.isGreaterThanOrEqualTo(0)).annotate({ default: 0 })),
  }),
  { ...CUR, total: I, offset: I, limit: I, sum: N, transactions: arr(TXN) },
  (a, ctx) =>
    Effect.gen(function* () {
      const e = yield* entityOf(a, ctx);
      const q = (a.search ?? "").toLowerCase(),
        cat = a.category;
      const ts = (yield* ledgerOf(e))
        .filter(
          (t) =>
            inRange(t.date, a.from, a.to) &&
            (!a.account || t.account === a.account) &&
            (!cat || t.category === cat || (!cat.includes(":") && group(t.category) === cat)) &&
            (!a.uncategorized || t.category === "ask") &&
            (!q || `${t.desc} ${t.memo ?? ""} ${t.mcat ?? ""} ${t.account} ${t.category}`.toLowerCase().includes(q)),
        )
        .reverse();
      const off = a.offset ?? 0,
        lim = a.limit ?? 50;
      return {
        currency: e.meta.currency ?? null,
        total: ts.length,
        offset: off,
        limit: lim,
        sum: r2(sum(ts.map((t) => t.amount))),
        transactions: ts.slice(off, off + lim).map(slim),
      };
    }),
);

const get_transaction = readTool(
  "get_transaction",
  ["Get transaction", "פרטי תנועה"],
  "One transaction with everything known about it, including source statement file/page and attached receipt file names.",
  input({ id: ID }),
  { ...CUR, transaction: TXN, attachments: arr(S) },
  (a, ctx) =>
    Effect.gen(function* () {
      const e = yield* entityOf(a, ctx);
      const t = yield* findTxn(e, a.id, yield* ledgerOf(e));
      const attachments = safeDir(join(yield* homeOf, e.id, "attachments", t.id)).sort();
      return { currency: e.meta.currency ?? null, transaction: slim(t), attachments };
    }),
);

const profit_and_loss = readTool(
  "profit_and_loss",
  ["Profit and loss", "רווח והפסד"],
  "Cash-basis profit and loss: revenue, cost of revenue, gross profit, operating expenses, operating income, other income, uncategorized, net. Transfers, owner equity, personal, own-money and exempt transactions are excluded. Expenses are positive numbers. Clients with MCP Apps show a monthly chart (best with group_by month).",
  input({
    from: FROM,
    to: TO,
    group_by: o(lit(["account", "month"]).annotate({ default: "account", description: "Lines per ledger account, or a P&L per month" })),
  }),
  {
    entity: S,
    ...CUR,
    from: opt(S),
    to: opt(S),
    basis: S,
    total: st(PLT),
    months: o(arr(st({ month: S, ...PLT }))),
    lines: o(Schema.Record(S, arr(st({ account: S, label: S, amount: N, count: I })))),
  },
  (a, ctx) =>
    Effect.gen(function* () {
      const e = yield* entityOf(a, ctx);
      const ts = (yield* ledgerOf(e)).filter((t) => inRange(t.date, a.from, a.to));
      const base = { entity: e.id, currency: e.meta.currency ?? null, from: a.from ?? null, to: a.to ?? null, basis: "cash", total: pl(ts) };
      if ((a.group_by ?? "account") === "month") {
        const months = [...new Set(ts.map((t) => t.date.slice(0, 7)))].sort();
        return { ...base, months: months.map((m) => ({ month: m, ...pl(ts.filter((t) => t.date.slice(0, 7) === m)) })) };
      }
      return {
        ...base,
        lines: Object.fromEntries(["revenue", "cogs", "expense", "other", "ask"].map((k) => [k, byAccount(ts.filter((t) => plOf(t.category) === k))])),
      };
    }),
  { meta: { ui: { resourceUri: UI_URI } } },
);

const balances = readTool(
  "balances",
  ["Balances", "יתרות"],
  "Balance of every bank and card account at the end of a day (cash total excludes credit cards).",
  input({ date: optDate("YYYY-MM-DD, default today") }),
  { ...CUR, date: S, balances: Schema.Record(S, N), cash: N, cards: N },
  (a, ctx) =>
    Effect.gen(function* () {
      const e = yield* entityOf(a, ctx),
        d = a.date || todayIso(),
        b = yield* balancesAt(e, d),
        ks = Object.keys(b);
      return {
        currency: e.meta.currency ?? null,
        date: d,
        balances: b,
        cash: r2(sum(ks.filter((k) => !isCard(k)).map((k) => b[k]!))),
        cards: r2(sum(ks.filter((k) => isCard(k)).map((k) => b[k]!))),
      };
    }),
);

const net_worth = readTool(
  "net_worth",
  ["Net worth", "שווי נקי"],
  "Net worth across every entity's bank and card accounts at the end of a day, converted to one currency at the Bank of Israel representative rate of that day (cross rates via ILS). Each account with its own currency and balance; cards are liabilities. Rates missing for a currency and day are listed, never guessed (that account counts 0 in the total).",
  st({
    currency: optCur("ISO 4217, default ILS"),
    date: optDate("YYYY-MM-DD, default today"),
    entity: o(pattern(/^[a-z0-9-]+$/u, "Only this entity's accounts. Default: every entity.")),
  }),
  {
    currency: S,
    date: S,
    total: N,
    assets: N,
    liabilities: N,
    accounts: arr(st({ entity: S, account: S, currency: S, liability: B, balance: N, converted: N })),
    missing: arr(MISSING_FX),
  },
  (a) =>
    Effect.gen(function* () {
      const cur = a.currency ?? "ILS",
        d = a.date ?? todayIso(),
        nw = yield* netWorthDetail(cur, d, d);
      return { currency: cur, date: d, ...summarizeNw(nw, a.entity), missing: nw.missing };
    }),
);

const recurring = readTool(
  "recurring",
  ["Recurring payments", "תשלומים קבועים"],
  "Subscriptions, bills and recurring income: counterparties paid or paying on a steady cadence (weekly, biweekly, monthly, quarterly, yearly; at least 3 times, amounts within 35%). Amounts negative = money out. priceChange is a step in the amount after at least two payments at the old price. Series the user hid in the app are left out unless includeDismissed.",
  input({ includeDismissed: o(B) }),
  {
    ...CUR,
    monthlyOut: N,
    monthlyIn: N,
    recurring: arr(
      st({
        payer: S,
        account: S,
        accountLabel: S,
        cadence: S,
        amount: N,
        perMonth: N,
        count: I,
        last: S,
        next: S,
        dismissed: B,
        priceChange: opt(st({ from: N, to: N, date: S })),
      }),
    ),
  },
  (a, ctx) =>
    Effect.gen(function* () {
      const e = yield* entityOf(a, ctx);
      const hidden = yield* docOf<Record<string, boolean>>(e, "recurring-dismissed", {});
      const rs = detectRecurring(yield* ledgerOf(e), todayIso())
        .map((r) => ({ ...r, dismissed: recurringDismissed(r.key, hidden) }))
        .filter((r) => a.includeDismissed || !r.dismissed);
      const live = rs.filter((r) => !r.dismissed);
      return {
        currency: e.meta.currency ?? null,
        recurring: rs.map((r) => ({
          payer: r.payer,
          account: r.account,
          accountLabel: label(r.account),
          cadence: r.cadence,
          amount: r2(r.amount),
          perMonth: r2(perMonth(r)),
          count: r.count,
          last: r.last,
          next: r.next,
          dismissed: r.dismissed,
          priceChange: r.priceChange ? { from: r2(r.priceChange.from), to: r2(r.priceChange.to), date: r.priceChange.date } : null,
        })),
        monthlyOut: r2(-sum(live.filter((r) => r.amount < 0).map(perMonth))),
        monthlyIn: r2(sum(live.filter((r) => r.amount > 0).map(perMonth))),
      };
    }),
);

const chart_of_accounts = readTool(
  "chart_of_accounts",
  ["Chart of accounts", "מבנה החשבונות"],
  "The account types (with where they land in the P&L) and every ledger account in use or suggested for this kind of entity, with ledger codes, labels (as renamed in the chart) and transaction counts.",
  input({}),
  {
    types: arr(st({ type: S, label: S, pl: opt(S) })),
    accounts: arr(st({ account: S, code: I, label: S, type: S, pl: opt(S), transactions: I })),
    uncategorized: I,
  },
  (a, ctx) =>
    Effect.gen(function* () {
      const e = yield* entityOf(a, ctx),
        n = new Map<string, number>();
      for (const t of yield* ledgerOf(e)) n.set(t.category, (n.get(t.category) ?? 0) + 1);
      const coa = yield* docOf<Coa>(e, "coa", {}),
        order = Object.keys(TYPE_LABELS);
      const used = [
        ...(BASE[e.meta.kind ?? ""] ?? []),
        ...n.keys(),
        ...(yield* rulesOf(e)).map(normalizeRule).flatMap((r) => (r.then.account ? [r.then.account] : [])),
        ...Object.keys(coa).filter((c) => ACCOUNT_TYPES.includes(group(c))),
      ];
      const stable = [...new Set(used.filter((c) => c !== "ask"))];
      const codes = new Map(chartOfAccounts(stable, [], coa).map((r) => [r.id, r.code]));
      const rank = (c: string) => (order.includes(group(c)) ? order.indexOf(group(c)) : 99);
      const cats = stable.toSorted((x, y) => rank(x) - rank(y) || (label(x) < label(y) ? -1 : label(x) > label(y) ? 1 : 0));
      return {
        types: Object.entries(TYPE_LABELS).map(([type, l]) => ({ type, label: l, pl: TYPES[type] ?? null })),
        accounts: cats.map((c) => ({
          account: c,
          code: codes.get(c)!,
          label: coa[c]?.name || label(c),
          type: group(c),
          pl: plOf(c),
          transactions: n.get(c) ?? 0,
        })),
        uncategorized: n.get("ask") ?? 0,
      };
    }),
);

const classify = writeTool(
  "classify",
  ["Classify", "סיווג תנועות"],
  'WRITES: give transactions a ledger account. Without `rule`, saves one-off manual overrides. With `rule`, saves the rule "description contains <rule> → category" at the top of the rules (first match wins) and clears overrides on these ids. Returns the updated transactions. More than 20 ids needs the user\'s confirmation (see `confirm`).',
  input({
    ids: ID_LIST,
    category: S.annotate({ description: `${CAT_DESC} "ask" resets to uncategorized (no rule).` }),
    rule: o(strLen(1, 200, "Text the description/memo/[bank category] must contain")),
    confirm: CONFIRM,
  }),
  { transactions: arr(TXN), ruleMatches: o(I) },
  (a, ctx) =>
    Effect.gen(function* () {
      const e = yield* entityOf(a, ctx),
        cat = yield* checkCategory(a.category, !a.rule),
        ts = yield* ledgerOf(e);
      yield* assertNoJournal(e, a.ids, ts, "change the journal entry instead", true);
      const rule = (a.rule ?? "").replaceAll(",", " ").trim() || undefined;
      yield* Books.use((b) => b.classify(e.id, a.ids, cat, rule)).pipe(Effect.mapError(refused(e)));
      const after = yield* ledgerOf(e),
        ids = new Set(a.ids);
      return { transactions: after.filter((t) => ids.has(t.id)).map(slim), ...(rule ? { ruleMatches: after.filter((t) => t.why === rule).length } : {}) };
    }),
  {
    annotations: { destructive: true, idempotent: false },
    confirm: (a) =>
      Effect.succeed(a.ids.length > 20 ? `Set ${a.category} on ${a.ids.length} transactions${a.rule ? ` and add the rule ${repr(a.rule)}` : ""}?` : null),
  },
);

const RULE_NOTE =
  'A rule holds when all its conditions do. The first rule that holds and has an account sets the ledger account; tags of every rule that holds are added. A [match, account] tuple is one case-sensitive condition: `match` appears in "<description> <memo> [<bank category>]".';
const list_rules = readTool(
  "list_rules",
  ["List rules", "כללי סיווג"],
  "The categorization rules, in order. Each is either [match text, ledger account] (legacy) or { when: [conditions], then: { account?, tags? } }. First matching rule with an account sets the account.",
  input({}),
  { rules: RULES, note: S },
  (a, ctx) => Effect.map(Effect.flatMap(entityOf(a, ctx), rulesOf), (rules) => ({ rules, note: RULE_NOTE })),
);

const checkRules = (rules: readonly RuleInput[]) =>
  Effect.forEach(
    rules,
    (r) => {
      if (isLegacy(r)) return r[0].trim() ? checkCategory(r[1].trim()) : fail("every rule needs a non-empty match text");
      if (!cleanRule(r)) return fail("every rule needs at least one condition (with text, where it takes text) and a ledger account or a tag");
      return r.then.account ? checkCategory(r.then.account.trim()) : Effect.succeed("");
    },
    { discard: true },
  );
const set_rules = writeTool(
  "set_rules",
  ["Set rules", "החלפת כללי סיווג"],
  "WRITES: replace ALL categorization rules with this ordered list (first match with an account wins). Read list_rules first and send the full list back; [match, account] tuples and { when, then } rules both work. Needs the user's confirmation (see `confirm`).",
  input({
    rules: arr(Schema.Union([Schema.Tuple([strMax(200), strMax(200)]), Rule]))
      .check(Schema.isMaxLength(2000))
      .annotate({
        description:
          '[[match text, "type:name"], ...] or { when: [{ field, op, value }], then: { account?: "type:name", tags?: [tag ids] } }. Fields: text|description|counterparty (contains, description also equals|startsWith), account (is), direction (in|out), amount (eq|gte|lte|between with `to`).',
      }),
    confirm: CONFIRM,
  }),
  { rules: RULES },
  (a, ctx) =>
    Effect.gen(function* () {
      const e = yield* entityOf(a, ctx);
      yield* checkRules(a.rules);
      yield* setRules(e, cleanRules(a.rules));
      return { rules: yield* rulesOf(e) };
    }),
  {
    annotations: { destructive: true, idempotent: true },
    confirm: (a, ctx) =>
      Effect.gen(function* () {
        yield* checkRules(a.rules);
        const e = yield* entityOf(a, ctx);
        return `Replace all ${(yield* rulesOf(e)).length} categorization rules of ${e.id} with ${a.rules.length} new ones?`;
      }),
  },
);

const MCAT: Record<string, string> = {
  Software: "expense:software",
  Advertising: "expense:advertising",
  Travel: "expense:travel",
  Restaurants: "expense:meals",
  "Food & Dining": "expense:meals",
  Fees: "expense:bank-fees",
  "Office Supplies": "expense:equipment",
  Equipment: "expense:equipment",
  Entertainment: "expense:games",
  Utilities: "expense:phone-internet",
  "Professional Services": "expense:professional",
  Legal: "expense:professional",
};
// oxlint-disable-next-line no-misused-spread -- code points, like Python's len()
const words = (s: string) =>
  new Set(
    s
      .toLowerCase()
      .split(/[^\p{L}\p{N}\p{M}]+/u)
      // oxlint-disable-next-line no-misused-spread -- code points, like Python's len()
      .filter((w) => [...w].length >= 4),
  );
const suggest_category = readTool(
  "suggest_category",
  ["Suggest category", "הצעת סיווג"],
  "Up to 5 likely ledger accounts for a transaction, best first, scored from similar categorized transactions (same counterparty, shared words, bank category).",
  input({ id: ID }),
  { transaction: TXN, suggestions: arr(st({ account: S, label: S, score: N })) },
  (a, ctx) =>
    Effect.gen(function* () {
      const e = yield* entityOf(a, ctx),
        txns = yield* ledgerOf(e),
        t = yield* findTxn(e, a.id, txns);
      const sc = new Map<string, number>(),
        key = payerOf(t),
        ws = words(haystack(t));
      const add = (c: string | undefined, n: number) => void (c && c !== "ask" && sc.set(c, (sc.get(c) ?? 0) + n));
      for (const x of txns) {
        if (x.id === t.id || x.category === "ask") continue;
        if (payerOf(x) === key) add(x.category, 5);
        else {
          const n = [...words(haystack(x))].filter((w) => ws.has(w)).length;
          if (n) add(x.category, n * 0.6);
        }
      }
      add(MCAT[t.mcat ?? ""], 3);
      const bad = t.amount < 0 ? ["revenue", "other"] : t.amount > 0 ? ["cogs", "expense"] : [];
      const best = [...sc]
        .filter(([c]) => !bad.includes(plOf(c) ?? ""))
        .sort((x, y) => y[1] - x[1])
        .slice(0, 5);
      return { transaction: slim(t), suggestions: best.map(([c, s]) => ({ account: c, label: label(c), score: pyRound(s, 2) })) };
    }),
);

const add_journal_entry = writeTool(
  "add_journal_entry",
  ["Add journal entry", "פקודת יומן"],
  'WRITES: add a manual double-entry journal entry (expenses paid personally, depreciation, corrections). Debits must equal credits; each line becomes a ledger row worth credit − debit on the "Journal" account.',
  input({
    date: pattern(DATE_RE),
    memo: strMax(500),
    lines: arr(
      st({
        account: S.annotate({ description: CAT_DESC }),
        debit: o(Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0)).annotate({ default: 0 })),
        credit: o(Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0)).annotate({ default: 0 })),
      }),
    ).check(Schema.isBetweenLength(2, 50)),
  }),
  {
    entry: st({ id: S, date: S, memo: S, lines: arr(st({ account: S, debit: N, credit: N })) }),
    ledgerRows: arr(st({ account: S, label: S, amount: N })),
  },
  (a, ctx) =>
    Effect.gen(function* () {
      const e = yield* entityOf(a, ctx),
        date = yield* isoDate(a.date, "date");
      const lines: { account: string; debit: number; credit: number }[] = [];
      for (const l of a.lines) {
        const d = pyRound(l.debit ?? 0, 2),
          c = pyRound(l.credit ?? 0, 2);
        if (!(d || c)) return yield* fail("every line needs a debit or a credit");
        lines.push({ account: yield* checkCategory(l.account), debit: d, credit: c });
      }
      const dr = pyRound(sum(lines.map((l) => l.debit)), 2),
        cr = pyRound(sum(lines.map((l) => l.credit)), 2);
      if (dr !== cr) return yield* fail(`debits (${pyStr(dr)}) must equal credits (${pyStr(cr)})`);
      const je = { id: `je${Date.now().toString(36)}`, date, memo: a.memo.trim(), lines };
      yield* putDoc(e, "journal", [je, ...(yield* docOf<unknown[]>(e, "journal", []))]);
      return { entry: je, ledgerRows: lines.map((l) => ({ account: l.account, label: label(l.account), amount: r2(l.credit - l.debit) })) };
    }),
  { annotations: { destructive: false, idempotent: false } },
);

type Invoice = {
  id: string;
  number?: string | null;
  customer?: string;
  items?: { qty?: unknown; price?: unknown }[];
  vat?: number;
  status?: string;
  kind?: string;
  due?: string;
  issued?: string;
  created?: string;
  payments?: { id: string; txn: string | null; amount: number; date: string }[];
  paidDate?: string | null;
};
const invPaid = (inv: Invoice) => (inv.payments?.length ? paidOf(inv.payments) : inv.status === "paid" ? invoiceTotal(inv) : 0);
const invStatus = (inv: Invoice, now: string) => {
  if (inv.status === "draft" || inv.status === "cancelled") return inv.status;
  if (inv.kind === "credit") return "credit";
  if (inv.kind === "receipt") return "paid";
  const s = displayStatus(inv.status ?? "open", invoiceTotal(inv), invPaid(inv), inv.due ?? null, now);
  return s === "open" ? "unpaid" : s;
};
const list_invoices = readTool(
  "list_invoices",
  ["List invoices", "רשימת חשבוניות"],
  "Invoices (US) or bills/receipts (Israel) with customer name, total, amount due and state (draft, unpaid, partial, overdue, paid, cancelled; credit = a cancellation document, with negative amounts). Payments can be applied in part: partial = some paid, some owed. Issued documents never change: they are cancelled by a credit, issued in the app.",
  input({}),
  { ...CUR, invoices: arr(st({ id: S, customerName: opt(S), total: N, amountDue: N, state: S })) },
  (a, ctx) =>
    Effect.gen(function* () {
      const e = yield* entityOf(a, ctx),
        now = todayIso(),
        cust = yield* partyMap(e, "customers");
      const invs = [...(yield* docOf<Invoice[]>(e, "invoices", []))].sort(
        (x, y) => (y.issued || "").localeCompare(x.issued || "") || (y.created || "").localeCompare(x.created || ""),
      );
      return {
        currency: e.meta.currency ?? null,
        invoices: invs.map((i) => {
          const state = invStatus(i, now),
            total = invoiceTotal(i);
          return {
            ...i,
            customerName: cust.get(i.customer ?? "") ?? null,
            total,
            amountDue: ["draft", "cancelled", "credit"].includes(state) || i.kind === "receipt" ? 0 : Math.max(0, r2(total - invPaid(i))),
            state,
          };
        }),
      };
    }),
);

const create_invoice = writeTool(
  "create_invoice",
  ["Create invoice", "טיוטת חשבונית"],
  "WRITES: save a DRAFT invoice (US) or bill (Israel); a new customer name is added to customers. It is never numbered or issued here: the user reviews and issues it in the app.",
  input({
    customer: strLen(1, 200, "Customer name (matched case-insensitively)"),
    items: arr(st({ desc: strMax(500), qty: o(Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0)).annotate({ default: 1 })), price: Schema.Finite })).check(
      Schema.isBetweenLength(1, 100),
    ),
    issued: optDate("YYYY-MM-DD, default today"),
    due: optDate("YYYY-MM-DD, default issued + 30 days"),
    notes: o(strMax(2000)),
  }),
  { invoice: st({ id: S, kind: S, status: S, customerName: S, total: N, issued: S, due: S }), note: S },
  (a, ctx) =>
    Effect.gen(function* () {
      const e = yield* entityOf(a, ctx),
        name = a.customer.trim();
      if (!name) return yield* fail("customer name is empty");
      const items = a.items.map((i) => ({ desc: i.desc.trim(), qty: i.qty ?? 1, price: i.price })).filter((i) => i.desc || i.price);
      if (!items.length) return yield* fail("add at least one item with a description or a price");
      const issued = yield* isoDate(a.issued || todayIso(), "issued");
      const due = a.due ? yield* isoDate(a.due, "due") : shiftIso(issued, 30);
      const c = yield* ensureParty<{ id: string; name?: string; email?: string; address?: string }>(e, "customers", name, (id) => ({
        id,
        name,
        email: "",
        address: "",
      }));
      const inv = {
        id: uid8(),
        kind: e.meta.kind === "us-llc" ? "invoice" : "bill",
        number: null,
        customer: c.id,
        items,
        issued,
        due,
        currency: e.meta.currency ?? null,
        notes: (a.notes ?? "").trim(),
        method: "",
        status: "draft",
        paidTxn: null,
        paidDate: null,
        ref: null,
        created: new Date().toISOString(),
      };
      yield* putDoc(e, "invoices", [...(yield* docOf<unknown[]>(e, "invoices", [])), inv]);
      return { invoice: { ...inv, customerName: c.name!, total: invoiceTotal(inv) }, note: "Saved as a draft. Review and issue it in the app (Invoices)." };
    }),
  { annotations: { destructive: false, idempotent: false } },
);

// ---------- bills payable ----------
type Bill = {
  id: string;
  number?: string;
  vendor?: string | null;
  date?: string;
  due?: string | null;
  lines?: readonly { amount?: number | string; account?: string }[];
  status?: string;
  payments?: { id: string; txn: string | null; amount: number; date: string }[];
  paidTxn?: string | null;
  paidDate?: string | null;
  created?: string;
};
const billTotal = (b: Bill) => coreBillTotal({ lines: b.lines ?? [] });
const readBill = (b: Bill) => migrateBill({ ...b, date: b.date ?? "" });
const toBillLike = (b: Bill): BillLike => {
  const m = readBill(b);
  return {
    id: m.id,
    vendor: m.vendor ?? null,
    status: m.status,
    lines: (m.lines ?? []).map((l) => ({ amount: l.amount ?? 0, account: l.account ?? "" })),
    payments: m.payments,
  };
};
const billPaid = (b: Bill) => paidOf(readBill(b).payments);
const list_bills = readTool(
  "list_bills",
  ["List bills", "רשימת חשבונות ספקים"],
  "Bills you owe vendors (accounts payable) with vendor name, total, amount paid and due, and state (draft, open, partial, overdue, paid, cancelled). A bill can be paid by several payments; partial = some paid, some owed.",
  input({}),
  { ...CUR, bills: arr(st({ id: S, number: opt(S), vendorName: opt(S), date: opt(S), due: opt(S), total: N, amountPaid: N, amountDue: N, state: S })) },
  (a, ctx) =>
    Effect.gen(function* () {
      const e = yield* entityOf(a, ctx),
        now = todayIso(),
        vend = yield* partyMap(e, "vendors");
      const bills = [...(yield* docOf<Bill[]>(e, "bills", []))].sort(
        (x, y) => (y.date ?? "").localeCompare(x.date ?? "") || (y.created ?? "").localeCompare(x.created ?? ""),
      );
      return {
        currency: e.meta.currency ?? null,
        bills: bills.map((b) => {
          const m = readBill(b),
            total = billTotal(b),
            paid = billPaid(b);
          return {
            ...m,
            number: b.number ?? null,
            vendorName: vend.get(b.vendor ?? "") ?? null,
            date: b.date ?? null,
            due: b.due ?? null,
            total,
            amountPaid: paid,
            amountDue: m.status === "open" ? Math.max(0, r2(total - paid)) : 0,
            state: displayStatus(m.status, total, paid, b.due ?? null, now),
          };
        }),
      };
    }),
);

const draft_bill = writeTool(
  "draft_bill",
  ["Draft bill", "טיוטת חשבון ספק"],
  "WRITES: save a DRAFT bill from a vendor (money you owe); a new vendor name is added to vendors. It is never approved or marked paid here: the user reviews it in the app (Bills).",
  input({
    vendor: strLen(1, 200, "Vendor name (matched case-insensitively)"),
    lines: arr(st({ desc: strMax(500), amount: Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0)) })).check(Schema.isBetweenLength(1, 100)),
    date: optDate("YYYY-MM-DD, default today"),
    due: optDate("YYYY-MM-DD, default date + the vendor's terms (30 days)"),
    memo: o(strMax(2000)),
  }),
  { bill: st({ id: S, number: S, status: S, vendorName: S, total: N, date: S, due: S }), note: S },
  (a, ctx) =>
    Effect.gen(function* () {
      const e = yield* entityOf(a, ctx),
        name = a.vendor.trim();
      if (!name) return yield* fail("vendor name is empty");
      const lines = a.lines.map((l) => ({ desc: l.desc.trim(), amount: l.amount })).filter((l) => l.desc || l.amount);
      if (!lines.length) return yield* fail("add at least one line with a description or an amount");
      const date = yield* isoDate(a.date || todayIso(), "date");
      const dueIn = a.due ? yield* isoDate(a.due, "due") : null;
      const v = yield* ensureParty<{ id: string; name?: string; account?: string; terms?: number }>(e, "vendors", name, (id) => ({ id, name }));
      const bills = yield* docOf<Bill[]>(e, "bills", []);
      const max = Math.max(0, ...bills.map((b) => +String(b.number ?? "").replace(/\D/g, "") || 0));
      const bill = {
        id: uid8(),
        number: `BILL-${String(max + 1).padStart(4, "0")}`,
        vendor: v.id,
        date,
        due: dueIn ?? shiftIso(date, v.terms ?? 30),
        lines: lines.map((l) => ({ ...l, account: v.account ?? "" })),
        status: "draft",
        payments: [],
        memo: (a.memo ?? "").trim(),
        created: new Date().toISOString(),
      };
      yield* putDoc(e, "bills", [...bills, bill]);
      return { bill: { ...bill, vendorName: v.name ?? name, total: billTotal(bill) }, note: "Saved as a draft. Review and approve it in the app (Bills)." };
    }),
  { annotations: { destructive: false, idempotent: false } },
);

const aging_report = readTool(
  "aging_report",
  ["Aging report", "דוח גיול"],
  "Accounts receivable (issued invoices not yet paid) or accounts payable (approved bills not yet paid) aged by due date as of a day: current (not yet due), then 30-day buckets past due (1-30, 31-60, 61-90 by default) and an open-ended last one, per customer or vendor, with totals, the overdue sum and each bucket's share. A document without a due date ages from its issue date; payments made after the as-of day do not count.",
  input({
    type: lit(["receivable", "payable"]).annotate({ description: "receivable = invoices customers owe you; payable = bills you owe vendors" }),
    as_of: optDate("YYYY-MM-DD, default today"),
    periods: o(intRange(1, 12, { default: 3, description: "Number of past-due buckets before the open-ended last one" })),
    days: o(intRange(1, 365, { default: 30, description: "Days per bucket" })),
  }),
  {
    ...CUR,
    type: S,
    asOf: S,
    buckets: arr(st({ label: S, min: opt(N), max: opt(N) })),
    parties: arr(st({ id: opt(S), name: opt(S), buckets: arr(N), overdue: N, total: N, documents: I, oldestDaysPastDue: I })),
    documents: arr(st({ id: S, party: opt(S), partyName: opt(S), number: opt(S), date: S, due: opt(S), total: N, outstanding: N, daysPastDue: I, bucket: S })),
    totals: st({ buckets: arr(N), percents: opt(arr(N)), overdue: N, total: N, documents: I, parties: I }),
  },
  (a, ctx) =>
    Effect.gen(function* () {
      const e = yield* entityOf(a, ctx),
        asOf = a.as_of ? yield* isoDate(a.as_of, "as_of") : todayIso(),
        receivable = a.type === "receivable";
      const names = yield* partyMap(e, receivable ? "customers" : "vendors");
      const who = (id: string | null) => (id ? (names.get(id) ?? "") : "");
      const sources = receivable
        ? invoiceSources(yield* docOf<Invoice[]>(e, "invoices", []), who)
        : billSources(
            (yield* docOf<Bill[]>(e, "bills", [])).map((b) => ({ ...b, date: b.date ?? "" })),
            who,
          );
      const r = agingReport(sources, asOf, { ...(a.periods ? { periods: a.periods } : {}), ...(a.days ? { days: a.days } : {}) });
      const fin = (n: number) => (Number.isFinite(n) ? n : null);
      return {
        currency: e.meta.currency ?? null,
        type: a.type,
        asOf,
        buckets: r.buckets.map((b) => ({ label: b.key === "current" ? "current" : b.label, min: fin(b.min), max: b.max })),
        parties: r.parties.map((p) => ({
          id: p.party,
          name: p.name || null,
          buckets: p.buckets,
          overdue: p.overdue,
          total: p.total,
          documents: p.count,
          oldestDaysPastDue: p.oldest,
        })),
        documents: r.sources.map((s) => ({
          id: s.id,
          party: s.party,
          partyName: s.name || null,
          number: s.ref || null,
          date: s.date,
          due: s.due,
          total: s.gross,
          outstanding: s.outstanding,
          daysPastDue: Math.max(0, s.days),
          bucket: s.bucket === 0 ? "current" : r.buckets[s.bucket]!.label,
        })),
        totals: {
          buckets: r.totals.buckets,
          percents: r.totals.percents,
          overdue: r.totals.overdue,
          total: r.totals.total,
          documents: r.totals.count,
          parties: r.totals.parties,
        },
      };
    }),
);

// ---------- tax ----------
type IlRow = { brackets: [number | null, number][]; point: number; capitalRate?: number; zairCeiling?: number };
const taxTable = (y: number, country = "il") =>
  Effect.gen(function* () {
    const t = (taxTables(yield* Books.use((b) => b.doc("_app", "taxtables", {}).pipe(Effect.orDie)))[country] ?? {}) as Record<string, IlRow>;
    const ys = Object.keys(t)
      .map(Number)
      .sort((a, b) => a - b);
    if (!ys.length) return yield* fail(`taxtables.json has no ${country} tables`);
    const pick = ys.filter((x) => x <= y).at(-1) ?? ys.at(-1)!;
    const row = t[String(pick)]!;
    return { ...row, year: pick, brackets: row.brackets.map(([hi, r]) => [hi ?? Infinity, r] as const) };
  });
function ilTreatmentFor(facts: Facts, entityId: string, y: number, manifestTreatment: EntityYear["treatment"]): ResidenceTreatment {
  const saved = facts[`ilTreatment.${entityId}.${y}`];
  return saved === "transparent" || saved === "company" || saved === "unresolved" ? saved : manifestTreatment === "company" ? "company" : "unresolved";
}
const activeHoldings = (y: number) =>
  Effect.gen(function* () {
    const [es, person] = [yield* allEntitiesOf(), yield* personDocOf()];
    const residence = person?.residence || "il",
      facts = person?.facts ?? {};
    const items: { e: Entity; type: string; country: string; treatment: EntityYear["treatment"]; ilTreatment?: ResidenceTreatment; foreign: boolean }[] = [];
    for (const e of es) {
      const formed = formedOf(e, yield* docOf<Record<string, unknown>>(e, "profile", {}));
      if (formed && formed > `${y}-12-31`) continue;
      const p = packFor(e.meta, y);
      if (!p) continue;
      const treatment = p.pack.manifest.businessTypes.find((b) => b.key === p.type)!.treatment;
      const country = p.pack.manifest.id,
        foreign = country !== residence;
      items.push({
        e,
        type: p.type,
        country,
        treatment,
        ...(foreign && residence === "il" ? { ilTreatment: ilTreatmentFor(facts, e.id, y, treatment) } : {}),
        foreign,
      });
    }
    return { residence, facts, items };
  });
const holdingsOf = (y: number) =>
  Effect.map(activeHoldings(y), ({ residence, items }) => {
    const foreign = items
      .filter((h) => h.foreign)
      .map((h) => ({ entity: h.e.id, type: h.type, treatment: h.treatment, ...(h.ilTreatment ? { ilTreatment: h.ilTreatment } : {}) }));
    const home = items.filter((h) => !h.foreign).map((h) => ({ entity: h.e.id, type: h.type, treatment: h.treatment }));
    return {
      foreignHoldings: foreign.length,
      unresolvedHoldings: foreign.filter((h) => h.ilTreatment === "unresolved").length,
      zairExcluded: residence === "il" && zairExclusion(home, foreign).length > 0,
    };
  });
const personYear = (y: number) =>
  Effect.gen(function* () {
    const { residence, facts, items } = yield* activeHoldings(y);
    const years: EntityYear[] = [];
    for (const h of items) {
      const ts = yield* yearTxns(h.e, y),
        r = pl(ts),
        dt = facts[`foreignTaxDate.${h.e.id}.${y}`];
      years.push({
        entity: h.e.id,
        country: h.country,
        type: h.type,
        treatment: h.treatment,
        ...(h.ilTreatment ? { ilTreatment: h.ilTreatment } : {}),
        year: y,
        currency: h.e.meta.currency ?? (h.country === "il" ? "ILS" : "USD"),
        revenue: r.revenue,
        expenses: r.cogs + r.opex,
        foreignTaxPaid: +(facts[`foreignTax.${h.e.id}.${y}`] ?? 0) || 0,
        ...(typeof dt === "string" && /^\d{4}-\d{2}-\d{2}$/.test(dt) ? { foreignTaxDate: dt } : {}),
        lines: plLines(ts),
      });
    }
    const home = years.filter((x) => x.country === residence),
      foreign = years.filter((x) => x.country !== residence);
    const blocked = residence === "il" ? zairExclusion(home, foreign) : [];
    const now = todayIso(),
      defaultTaxDate = `${y}-12-31` > now && now.startsWith(`${y}-`) ? now : `${y}-12-31`;
    const fxNeeded = foreign.flatMap((x) => [
      ...x.lines.map((l) => ({ currency: x.currency, date: l.date })),
      ...(x.foreignTaxPaid > 0 ? [{ currency: x.currency, date: x.foreignTaxDate || defaultTaxDate }] : []),
    ]);
    const cb: CrossBorder | null =
      residence === "il" && foreign.length ? il.crossBorder!({ residence, facts }, y, home, foreign, fxOf(yield* ratesFor(fxNeeded), "ILS")) : null;
    return { foreign, blocked, cb };
  });
const foreignAttrOf = (cb: CrossBorder | null) =>
  cb && !cb.missingFx.length && cb.attributedIncome ? { income: cb.attributedIncome, taxPaid: cb.foreignTax } : undefined;
const ilVatReport = (
  e: Entity,
  key: string,
  from: string,
  to: string,
  txns: readonly Txn[],
  settings: ReturnType<typeof ilSettings>,
  rows: ReturnType<typeof deductions>["rows"],
  rate: number,
) =>
  Effect.gen(function* () {
    const [invoices, customers] = [yield* docOf<InvoiceDoc[]>(e, "invoices", []), yield* docOf<CustomerDoc[]>(e, "customers", [])];
    const baseCur = e.meta.currency ?? "ILS";
    const invFx = fxOf(
      yield* ratesFor(invoices.filter((i) => i.currency && i.currency !== baseCur && i.issued).map((i) => ({ currency: i.currency!, date: i.issued }))),
      baseCur,
    );
    return periodReport({ key, from, to, months: 12 }, { invoices, customers, rows, txns, rate, settings, currency: baseCur, fx: invFx });
  });
const runUsReturn = (e: Entity, y: number, type: string, txns: readonly Txn[], ded: ReturnType<typeof deductions>) =>
  Effect.gen(function* () {
    const [taxus, vendors, bills] = [
      (yield* docOf<Record<string, UsInputs>>(e, "taxus", {}))[String(y)] ?? {},
      yield* docOf<Vendor1099[]>(e, "vendors", []),
      yield* docOf<Bill[]>(e, "bills", []),
    ];
    return {
      taxus,
      R: usReturn({
        year: y,
        type,
        table: us.table(y) as UsTable,
        nextTable: us.table(y + 1) as UsTable,
        txns,
        deductions: ded.rows.map((x) => ({ id: x.id, category: x.category, gross: x.gross, deductible: x.deductible, ...(x.rule ? { rule: x.rule } : {}) })),
        nonDeductible: ded.totals.nonDeductible,
        inputs: taxus,
        vendors,
        bills: bills.map(toBillLike),
      }),
    };
  });
/** Everything the 5472 is filled from, read the way the app's form page reads it. */
const input5472 = (e: Entity, y: number, txns: readonly Txn[]) =>
  Effect.gen(function* () {
    const rel = relatedPartyTags(yield* docOf<TagsDoc>(e, "tags", emptyTags())),
      doc = yield* docOf<Form5472Doc>(e, "form5472", {}),
      profile = yield* docOf<UsProfile>(e, "profile", {}),
      formed = formedOf(e, profile as Record<string, unknown>);
    const rows = txns.filter((t) => group(t.category) === "equity" || (t.tags ?? []).some((g) => rel.has(g)));
    return {
      ...profile,
      ...(formed ? { formed } : {}),
      year: y,
      relatedParties: doc.relatedParties ?? [],
      transactions: transactions5472(rows, doc, y),
    } satisfies IrsInput;
  });

const ilTax = (e: Entity, y: number, txns: readonly Txn[], type: string) =>
  Effect.gen(function* () {
    const T = yield* taxTable(y),
      py = yield* personYear(y),
      zairExcluded = py.blocked.length > 0,
      cb = py.cb,
      foreign = foreignAttrOf(cb),
      zair = type === "osek-zair" && !zairExcluded;
    const form = yield* formStrings(e, y),
      rawProfile = yield* docOf<Record<string, unknown>>(e, "profile", {}),
      pf = (yield* personDocOf())?.facts ?? {};
    const profile: Profile = {
      ...(rawProfile as Profile),
      ...(typeof pf.dischargeDate === "string" && pf.dischargeDate
        ? { discharge: pf.dischargeDate }
        : typeof pf.discharge === "string" && pf.discharge
          ? { discharge: pf.discharge }
          : {}),
      ...(pf.serviceMonths !== undefined
        ? { serviceMonths: Number(pf.serviceMonths) }
        : pf.fullService === true
          ? { serviceMonths: 23 }
          : pf.fullService === false
            ? { serviceMonths: 0 }
            : {}),
    };
    const ded = deductions((yield* dedCtx(e, y)).inp),
      cut = ded.totals.nonDeductible,
      bookBoxes = form1301FromBooks(ded.byRule);
    const settings = ilSettings((yield* filingsOf(e)).settings),
      advances = paidTotal(settings.advancesPaid, y, "tax");
    let vat: { turnover: number; reclaimed: number } | undefined, capital: { cost: number; depreciation: number } | undefined;
    if (!zair) {
      const allTxns = yield* ledgerOf(e);
      if (vatRegistered(type, settings.vatStatus)) {
        const rate = Number((T as { vatRate?: number }).vatRate ?? 0.18);
        const fromDocs = (yield* ilVatReport(e, String(y), `${y}-01-01`, `${y}-12-31`, allTxns, settings, ded.rows, rate)).totals;
        const sales = fromDocs.taxableSales + fromDocs.zeroExempt;
        vat = {
          turnover: sales > 0 ? sales : Math.round(txns.filter((t) => isBiz(t.category)).reduce((a, t) => a + t.amount, 0) / (1 + rate)),
          reclaimed: ded.totals.vatReclaimable,
        };
      }
      const rates = ((il.deductions?.rules ?? []).find((r) => r.id === "il.depreciation")?.values ?? {}) as Record<string, number>;
      const assets = [];
      // a year before the business had a tax type has no rules to depreciate under
      for (const yy of [...new Set(allTxns.map((t) => +t.date.slice(0, 4)).filter((yy) => yy <= y && packFor(e.meta, yy)))].sort((a, b) => a - b)) {
        const yd = yy === y ? ded : deductions((yield* dedCtx(e, yy)).inp);
        for (const r of yd.rows)
          if (r.rule === "il.depreciation" || r.rule === "il.vehicle.purchase")
            assets.push({
              id: r.id,
              date: r.date,
              desc: r.desc,
              cost: Math.max(0, r.gross - r.vatReclaimable),
              rule: r.rule,
              ...(settings.assetClass[r.id] ? { cls: settings.assetClass[r.id] } : {}),
            });
      }
      const dep = depreciation(assets, rates, y);
      if (dep.rows.length || dep.totals.bought) capital = { cost: dep.totals.bought, depreciation: dep.totals.amount };
    }
    const r = form1301({
      y,
      txns,
      type,
      T: T as unknown as IlTable,
      form,
      bookBoxes,
      facts: pf as Facts,
      profile,
      disallowed: cut,
      advances,
      today: todayIso(),
      zairExcluded,
      ...(foreign ? { foreign } : {}),
      ...(vat ? { vat } : {}),
      ...(capital ? { capital } : {}),
    });
    return {
      regime: zair ? "Israeli osek zair (30% deemed expenses), form 1301" : `Israeli ${type} (actual expenses), form 1301`,
      businessType: type,
      zairExcluded: zairExcluded
        ? {
            why: py.blocked.map((b) =>
              b.key === "zair" ? "business income attributed from a transparent (pass-through) foreign entity" : "controls a closely held company",
            ),
            source:
              "Income Tax Ordinance §§87B–87E (ITA Osek Zair Guide): osek zair is closed; 30% deemed expenses do not apply. Confirm with an Israeli accountant.",
            url: py.blocked[0]!.url,
          }
        : null,
      crossBorder: cb
        ? {
            attributedIncome: r2(cb.attributedIncome),
            foreignTax: r2(cb.foreignTax),
            foreignTaxCredit: r2(r.f1324.credit),
            missingRates: cb.missingFx.length,
            unresolvedHoldings: cb.unresolved ?? [],
            onReturn: !!foreign,
            note: cb.unresolved?.length
              ? `${cb.unresolved.length} foreign holding(s) have an unresolved Israeli tax treatment for ${y}: totals exclude those entities until resolved.`
              : cb.missingFx.length
                ? `${cb.missingFx.length} foreign amounts have no Bank of Israel rate yet: the foreign income is NOT in this estimate.`
                : "Foreign income converted at each transaction's Bank of Israel rate (appendix 1324).",
            obligations: cb.obligations.map((o) => ({ form: o.form, why: o.why })),
          }
        : null,
      deductions: r.deductions,
      paymentCredits: r.paymentCredits,
      bookBoxes,
      disallowedExpenses: r2(cut),
      advancesPaid: r.advances,
      taxTableYear: T.year,
      turnover: r2(r.turnover),
      zairCeiling: T.zairCeiling ?? null,
      overCeiling: !!T.zairCeiling && r.turnover > T.zairCeiling,
      taxable: r2(r.taxable),
      capitalIncome: r2(r.cap),
      fundProfit: { "060 (15%, deposits 2003-2005)": r2(r.cap15), "157 (25%, deposits from 2006)": r2(r.cap25) },
      brackets: r.rows.map((x) => ({ rate: x.rate, income: r2(x.part), tax: r2(x.tax) })),
      ordinaryTax: r2(r.ordTax),
      capitalTax: r2(r.capTax),
      grossTax: r2(r.gross),
      creditPoints: {
        resident: r.resident,
        dischargedSoldier: Math.round(r.soldier * 1e4) / 1e4,
        total: Math.round(r.points * 1e4) / 1e4,
        pointValue: T.point,
      },
      creditsAvailable: r2(r.creditsAvailable),
      credits: r2(Math.min(r.gross, r.credits)),
      otherCredits: r2(r.otherCredits),
      due: r.due,
      withheld: r2(r.withheld),
      balance: r2(r.balance),
      balanceMeaning: "positive = pay, negative = refund",
      refundIndexation: r.indexation,
      refundIndexationMeaning: "linkage + 4%/yr the Tax Authority adds to a refund as of today (s.159א)",
      overriddenByForm: Object.keys(form).sort(),
    };
  });

const US_FIELDS: Record<string, string> = {
  legalName: "Legal name",
  ein: "EIN",
  state: "State of formation",
  formed: "Date formed",
  address: "US business street address",
  cityStateZip: "City, ST ZIP",
  naics: "NAICS business code",
  owner: "Owner (Part II)",
  ownerAddress: "Owner address",
  ownerCountry: "Owner citizenship & tax residence",
  ownerTin: "Owner foreign TIN",
  business: "Principal business activity",
  businessCountries: "Principal country(ies) where business is conducted (5472 line 1o)",
};
const usTax = (e: Entity, y: number, txns: readonly Txn[]) =>
  Effect.gen(function* () {
    const p = yield* docOf<Record<string, unknown>>(e, "profile", {});
    const p5 = partV(yield* input5472(e, y, txns));
    const contribRows = p5.rows.filter((r) => r.treatment === "contribution");
    const distRows = p5.rows.filter((r) => r.treatment === "distribution");
    const otherRows = p5.rows.filter((r) => r.treatment !== "contribution" && r.treatment !== "distribution");
    const b = yield* balancesAt(e, `${y}-12-31`);
    const accrual = (yield* docOf<{ basis?: string | null }>(e, "books", {})).basis === "accrual";
    const ar = accrual
      ? openAt(
          invoiceSources(yield* docOf<Invoice[]>(e, "invoices", []), () => ""),
          `${y}-12-31`,
        ).total
      : 0;
    const assets =
      sum(
        Object.entries(b)
          .filter(([k]) => !isCard(k))
          .map(([, v]) => v),
      ) + ar;
    return {
      regime: "Foreign-owned US single-member LLC (disregarded entity)",
      obligations: [
        {
          form: "5472",
          what: "Information return: Part I total assets, Part II foreign owner, Part IV monetary transactions / Part V DE reportable transactions, Part VII",
          due: `${y + 1}-04-15`,
          extendedDue: `${y + 1}-10-15`,
          extension: "Form 7004: on paper, 'Foreign-owned U.S. DE' across the top, faxed or mailed like the 5472 (not e-filed)",
          penalty: "25,000 USD for a late or missing 5472",
        },
        {
          form: "1120 (pro forma)",
          what: "Name, address, EIN, item E (initial/final/name/address change) only — leave item D blank per IRS instructions; write 'Foreign-owned U.S. DE' across the top; attach 5472",
          due: `${y + 1}-04-15`,
          filing: "Not e-filed: fax or mail to the IRS (see the app's US tax page)",
        },
        { form: "State annual report", what: `Depends on the state of formation (${(p.state as string | undefined) || "not set"})` },
      ],
      ownerContributions: { count: contribRows.length, total: r2(p5.contributions) },
      ownerDistributions: { count: distRows.length, total: r2(p5.distributions) },
      otherOwnerTransactions: {
        count: otherRows.length,
        gross: r2(sum(otherRows.map((t) => Math.abs(t.amount)))),
        net: r2(sum(otherRows.map((t) => t.amount))),
      },
      totalAssetsYearEnd: r2(assets),
      missingProfileFields: Object.entries(US_FIELDS)
        .filter(([k]) => !p[k])
        .map(([, l]) => l),
      note: "A checklist, not tax advice.",
    };
  });

const tax_summary = readTool(
  "tax_summary",
  ["Tax summary", "סיכום מס"],
  "Tax picture for a year. Israeli sole proprietor (osek zair / patur / murshe, by the business type in force): turnover, taxable income (70% for an eligible osek zair; actual expenses when zair is closed by a foreign transparent holding or control of a company), the person's foreign income and foreign tax credit (appendix 1324), personal deductions and credits, brackets, credit points (resident, discharged soldier), credits, tax due vs withheld. US LLC: Form 5472 / pro forma 1120 obligations and due dates, owner contributions and distributions, year-end assets. Not tax advice.",
  input({ year: YEAR }),
  { ...EY, kind: opt(S), ...CUR, uncategorized: I, regime: S },
  (a, ctx) =>
    Effect.gen(function* () {
      const e = yield* entityOf(a, ctx),
        y = a.year,
        kind = e.meta.kind ?? null,
        txns = yield* yearTxns(e, y);
      const out = { entity: e.id, kind, year: y, currency: e.meta.currency ?? null, uncategorized: txns.filter((t) => t.category === "ask").length };
      const p = packFor(e.meta, y);
      if (p?.pack === il) return { ...out, ...(yield* ilTax(e, y, txns, p.type)) };
      if (p?.type === "llc-disregarded" || (!p && kind === "us-llc")) return { ...out, ...(yield* usTax(e, y, txns)) };
      return { ...out, regime: "none built in", profitAndLoss: pl(txns) };
    }),
);

const ANSWER_KEYS = Object.keys(LABELS_5472) as (keyof typeof LABELS_5472)[];
const us_tax_form = defineTool({
  name: "us_tax_form",
  title: { en: "US form 5472 + 1120", he: "טופס 5472 + 1120" },
  description:
    "WRITES only when `answers` is given. A foreign-owned US LLC's yearly packet (Form 5472 + pro forma 1120): every answer it has, what is still missing (with the question to put to the user), and the money in and out with the owner that the books give it. Pass `answers` to save what the user told you; the app fills the same PDF from it at once. Never guess an answer, and it never sends: the user reviews and sends it in the app under Taxes.",
  kind: "write",
  input: input({
    year: YEAR,
    answers: o(
      Schema.Record(S, Schema.Union([S, B])).annotate({
        description: `What the user answered, by key. Text: ${ANSWER_KEYS.filter((k) => !/^q\d/.test(k)).join(", ")} (formed: YYYY-MM-DD). Yes/no as true/false: ${ANSWER_KEYS.filter((k) => /^q\d/.test(k)).join(", ")}.`,
      }),
    ),
    confirm: CONFIRM,
  }),
  output: st({
    ...EY,
    saved: arr(S),
    previous: Schema.Record(S, Schema.Union([S, B, Schema.Null])),
    answers: Schema.Record(S, Schema.Union([S, B])),
    missing: arr(st({ key: S, question: S, problem: S })),
    ownerPaidIn: N,
    ownerTookOut: N,
    complete: B,
    due: S,
    open: S,
  }),
  annotations: { destructive: false, idempotent: true },
  confirm: (a) => Effect.succeed(a.answers && Object.keys(a.answers).length ? `Save on the US tax form: ${Object.keys(a.answers).join(", ")}?` : null),
  run: (a, ctx) =>
    Effect.gen(function* () {
      const e = yield* entityOf(a, ctx),
        type = packFor(e.meta, a.year)?.type ?? e.meta.kind ?? "",
        track = usTrack(type === "us-llc" ? "llc-disregarded" : type);
      if (track !== "foreign-owned" && track !== "c-corp") return yield* fail(`${e.id} files no Form 5472 in ${a.year}`);
      const before = yield* docOf<Record<string, unknown>>(e, "profile", {}),
        part7 = (before.partVII ?? {}) as Record<string, boolean>,
        given = Object.entries(a.answers ?? {});
      for (const [k, v] of given) {
        if (!(k in LABELS_5472)) return yield* fail(`No answer called ${repr(k)}; use one of ${ANSWER_KEYS.join(", ")}`);
        if (/^q\d/.test(k) !== (typeof v === "boolean")) return yield* fail(`${k} takes ${/^q\d/.test(k) ? "true or false" : "text"}`);
        if (k === "formed" && !/^\d{4}-\d{2}-\d{2}$/.test(String(v))) return yield* fail("formed takes a date, YYYY-MM-DD");
      }
      if (given.length) {
        const yes = given.filter(([, v]) => typeof v === "boolean"),
          text = given.filter(([, v]) => typeof v === "string").map(([k, v]) => [k, String(v).trim()]);
        yield* putDoc(e, "profile", {
          ...before,
          ...Object.fromEntries(text),
          ...(yes.length ? { partVII: { ...part7, ...Object.fromEntries(yes) } } : {}),
        });
      }
      const d = yield* input5472(e, a.year, yield* yearTxns(e, a.year)),
        de = track === "foreign-owned",
        owner = ownerFlows(d);
      const questions = new Set<string>(requiredPartVII(de, d.partVII));
      const answers: Record<string, string | boolean> = {};
      for (const k of ANSWER_KEYS) {
        const v = /^q\d/.test(k) ? (questions.has(k) ? d.partVII?.[k as keyof PartVIIAnswers] : undefined) : (d as unknown as Record<string, unknown>)[k];
        if (typeof v === "boolean" || (typeof v === "string" && v)) answers[k] = v;
      }
      const missing = validate5472({ ...d, de }).map((i) => {
        const key = i.field === "owner" ? "ownerLegalName" : i.field.replace("partVII.", "");
        return { key, question: LABELS_5472[key as keyof typeof LABELS_5472] ?? key, problem: i.detail ? `${i.code}: ${i.detail}` : i.code };
      });
      return {
        entity: e.id,
        year: a.year,
        saved: given.map(([k]) => k),
        previous: Object.fromEntries(given.map(([k]) => [k, ((/^q\d/.test(k) ? part7[k] : before[k]) as string | boolean | undefined) ?? null])),
        answers,
        missing,
        ownerPaidIn: owner.paidIn,
        ownerTookOut: owner.tookOut,
        complete: !missing.length,
        due: `${a.year + 1}-04-15`,
        open: "/taxes/form",
      };
    }),
});

// ---------- deductions ----------
function packFor(m: EntityMeta, y: number) {
  if ((m.formed && m.formed > `${y}-12-31`) || (m.disposed && m.disposed < `${y}-01-01`)) return undefined;
  const types = m.types ?? {},
    keys = Object.keys(types),
    from = keys
      .filter((k) => +k <= y)
      .sort()
      .at(-1),
    packs = [il, us];
  const type = from
    ? types[from]
    : keys.length
      ? undefined
      : m.kind
        ? packs.find((p) => m.kind! in p.manifest.legacyKinds)?.manifest.legacyKinds[m.kind]
        : undefined;
  const pack = type ? packs.find((p) => p.manifest.businessTypes.some((b) => b.key === type)) : undefined;
  return type && pack?.deductions ? { type, pack, table: pack.deductions } : undefined;
}
const dedCtx = (e: Entity, y: number) =>
  Effect.gen(function* () {
    const p = packFor(e.meta, y);
    if (!p) return yield* fail(`${e.id} has no deduction rules: its business type is not set or its country has no table. Set the business type in the app.`);
    const [txns, tags, coa, edits, profile, trips, person, home] = [
      yield* ledgerOf(e),
      yield* docOf<TagsDoc>(e, "tags", emptyTags()),
      yield* docOf<Coa>(e, "coa", {}),
      yield* docOf<RuleOverrides>(e, "taxrules", {}),
      yield* docOf<Record<string, unknown>>(e, "profile", {}),
      yield* docOf<Trip[]>(e, "trips", []),
      yield* personDocOf(),
      yield* homeOf,
    ];
    const attachments: Record<string, string[]> = {};
    for (const d of safeDir(join(home, e.id, "attachments"))) attachments[d] = safeDir(join(home, e.id, "attachments", d));
    const vat = (p.pack.table(y) as { vatRate?: number }).vatRate,
      car = Number(person?.facts?.carPrice);
    const inp: DeductionInput = {
      txns,
      tags,
      rules: withOverrides(p.table.rules, edits),
      accountRules: Object.fromEntries(Object.entries(coa).flatMap(([k, v]) => (v.taxRule ? [[k, v.taxRule]] : []))),
      type: p.type,
      year: y,
      currency: e.meta.currency ?? (p.pack.manifest.currency as string),
      attachments,
      ...(p.pack.manifest.id === "il" ? { vatRate: vat ?? 0.18 } : {}),
      facts: { ...(car > 0 ? { carPrice: car } : {}), usTrade: profile.usTrade === true },
      trips,
    };
    return { inp, table: p.table, country: p.pack.manifest.id };
  });
const ruleLabel = (rules: readonly { id: string; label: { en: string } }[], id: string) => rules.find((r) => r.id === id)?.label.en ?? id;

const deduction_summary = readTool(
  "deduction_summary",
  ["Deduction summary", "סיכום ניכויים"],
  "What is deductible for a year (Taxximizer): expenses by deduction rule from the transactions' tags and accounts, how much of each receipt is deductible (full / partial / none / untreated), the VAT that can be reclaimed, ceilings used, receipts missing for deductible money, and money left on the table (untagged expenses and uncategorized outflows that look deductible). Says when the deductions do not change tax (osek zair, foreign-owned US LLC without a US trade). Rules are sourced research tables; each rule's confidence is in the app. Not tax advice.",
  input({ year: YEAR }),
  {
    ...EY,
    ...CUR,
    businessType: S,
    taxEffect: B,
    note: opt(S),
    totals: st({ gross: N, deductible: N, nonDeductible: N, vatReclaimable: N }),
    buckets: st({ full: BUCKET, partial: BUCKET, none: BUCKET, untreated: BUCKET }),
    byRule: arr(st({ rule: S, label: S, count: I, gross: N, deductible: N, vatReclaimable: N })),
    ceilings: arr(st({ rule: S, label: S, per: S, amount: N, used: N, exhausted: I })),
    biggestLosses: arr(st({ id: S, date: S, desc: S, gross: N, deductible: N, rule: opt(S) })),
    missingReceipts: st({ count: I, deductible: N }),
    leftOnTheTable: st({ suggestions: I, transactions: I, potentialDeduction: N }),
    moves: arr(st({ id: S, title: S, effect: S })),
    disclaimer: S,
  },
  (a, ctx) =>
    Effect.gen(function* () {
      const e = yield* entityOf(a, ctx),
        { inp, table } = yield* dedCtx(e, a.year);
      const r = deductions(inp),
        sg = suggestTags(inp),
        lbl = (id: string) => ruleLabel(table.rules, id);
      const b = (k: keyof typeof r.byBucket) => ({ count: r.byBucket[k].n, gross: r2(r.byBucket[k].gross), deductible: r2(r.byBucket[k].deductible) });
      const lost = r.rows.filter((x) => x.gross - x.deductible > 0.005).sort((x, y) => y.gross - y.deductible - (x.gross - x.deductible));
      const miss = r.rows.filter((x) => x.receipt);
      return {
        entity: e.id,
        year: a.year,
        currency: e.meta.currency ?? null,
        businessType: inp.type,
        taxEffect: r.taxEffect,
        note:
          r.effect === "zair"
            ? "Osek zair is taxed on 70% of turnover whatever the receipts say: these deductions do not change the tax, but keep the receipts if you may switch to actual expenses."
            : r.effect === "noEci"
              ? "Foreign-owned disregarded LLC with no US trade or business: US deductions have no US tax effect. Home-country (Israeli) rules decide what counts."
              : null,
        totals: {
          gross: r2(r.totals.gross),
          deductible: r2(r.totals.deductible),
          nonDeductible: r2(r.totals.nonDeductible),
          vatReclaimable: r2(r.totals.vatReclaimable),
        },
        buckets: { full: b("full"), partial: b("partial"), none: b("none"), untreated: b("untreated") },
        byRule: r.byRule.map((x) => ({
          rule: x.rule,
          label: lbl(x.rule),
          count: x.n,
          gross: r2(x.gross),
          deductible: r2(x.deductible),
          vatReclaimable: r2(x.vatReclaimable),
        })),
        ceilings: r.caps.map((c) => ({ rule: c.rule, label: lbl(c.rule), per: c.per, amount: c.amount, used: r2(c.used), exhausted: c.over })),
        biggestLosses: lost
          .slice(0, 10)
          .map((x) => ({ id: x.id, date: x.date, desc: x.desc, gross: r2(x.gross), deductible: r2(x.deductible), rule: x.rule ?? null })),
        missingReceipts: { count: miss.length, deductible: r2(sum(miss.map((x) => x.deductible))) },
        leftOnTheTable: {
          suggestions: sg.length,
          transactions: sum(sg.map((x) => x.ids.length)),
          potentialDeduction: r2(sum(sg.filter((x) => x.kind === "uncategorized").map((x) => x.deductible ?? 0))),
        },
        moves: relevantMoves(table.moves, inp.type, new Set([...r.byRule.map((x) => x.rule), ...sg.map((x) => x.rule)])).relevant.map((m) => ({
          id: m.id,
          title: m.title.en,
          effect: m.effect,
        })),
        disclaimer: table.disclaimer,
      };
    }),
);

// ---------- US federal filings ----------
const EST = st({ required: N, basis: S, exempt: B, total: N, installments: arr(st({ n: I, due: S, amount: N })) });
const us_tax_estimate = readTool(
  "us_tax_estimate",
  ["US tax estimate", 'אומדן מס בארה"ב'],
  "US federal tax for a year from the books, by business type. Sole proprietor / US-owned LLC: Schedule C from the ledger and the deduction rules (applied once), self-employment tax, QBI deduction, federal income tax estimate with the owner's inputs (doc 'taxus' in the app), flat state tax, and the four 1040-ES payments with safe harbor, plus the next year's plan. C-corp: 21% corporate tax and the 1120-W installments. Partnership / S corp: ordinary income and each owner's K-1 figures. Foreign-owned disregarded LLC: no income tax estimate (Form 5472 and pro forma 1120 are in tax_summary). Whole dollars like the IRS forms. Not tax advice.",
  input({ year: YEAR }),
  {
    ...EY,
    ...CUR,
    businessType: S,
    track: S,
    summary: st({
      netProfit: opt(N),
      selfEmploymentTax: opt(N),
      qbiDeduction: opt(N),
      federalIncomeTax: opt(N),
      totalFederalTax: opt(N),
      stateTax: opt(N),
      stillToPay: opt(N),
    }),
    scheduleC: opt(st({ lines: Schema.Record(S, N), warnings: arr(st({ k: S, v: o(N) })) })),
    estimates: opt(EST),
    nextYearEstimates: opt(EST),
    corporation: opt(st({ taxable: N, tax: N, estimates: EST })),
    passThrough: opt(st({ ordinaryIncome: N, warnings: arr(S), k1: arr(st({ name: S, pct: N, box1: N, box4: N, box14: N, distribution: N })) })),
    ownerInputsMissing: arr(S),
    notes: arr(S),
    disclaimer: S,
  },
  (a, ctx) =>
    Effect.gen(function* () {
      const e = yield* entityOf(a, ctx),
        { inp, country } = yield* dedCtx(e, a.year);
      if (country !== "us") return yield* fail(`${e.id} is not a US business (type ${inp.type}).`);
      const track = usTrack(inp.type),
        { taxus, R } = yield* runUsReturn(e, a.year, inp.type, yield* yearTxns(e, a.year), deductions(inp));
      const est = (x: typeof R.estimates) =>
        x ? { required: x.required, basis: x.basis, exempt: x.exempt, total: x.total, installments: x.installments } : null;
      const pt = R.personal,
        pass = R.passThrough;
      const ownerInputsMissing =
        track === "individual"
          ? [
              ...(taxus.status ? [] : ["filing status (single assumed)"]),
              ...(taxus.priorTax === undefined ? ["last year's total tax (only the 90% rule is used)"] : []),
              ...(taxus.w2SsWages === undefined && taxus.otherIncome === undefined ? ["other income / W-2 wages (none assumed)"] : []),
            ]
          : track === "partnership" || track === "s-corp"
            ? taxus.owners?.length
              ? []
              : ["owners and their percentages"]
            : [];
      return {
        entity: e.id,
        year: a.year,
        currency: e.meta.currency ?? null,
        businessType: inp.type,
        track,
        summary: {
          netProfit: R.schedC?.netProfit ?? null,
          selfEmploymentTax: pt?.se.line12 ?? null,
          qbiDeduction: pt?.qbi.deduction ?? null,
          federalIncomeTax: pt?.incomeTax ?? null,
          totalFederalTax: pt?.totalTax ?? R.corp?.tax ?? null,
          stateTax: pt?.state.tax ?? null,
          stillToPay: pt?.afterWithholding ?? null,
        },
        scheduleC: R.schedC ? { lines: R.schedC.lines, warnings: R.schedC.warnings } : null,
        estimates: est(R.estimates),
        nextYearEstimates: est(R.nextEstimates),
        corporation: R.corp
          ? {
              taxable: R.corp.taxable,
              tax: R.corp.tax,
              estimates: {
                required: R.corp.estimates.required,
                basis: R.corp.estimates.exempt ? "none" : "current",
                exempt: R.corp.estimates.exempt,
                total: R.corp.estimates.required,
                installments: R.corp.estimates.installments,
              },
            }
          : null,
        passThrough: pass
          ? {
              ordinaryIncome: pass.lines.ordinary,
              warnings: pass.warnings,
              k1: pass.k1.map((k) => ({ name: k.name, pct: k.pct, box1: k.box1, box4: k.box4, box14: k.box14, distribution: k.distribution })),
            }
          : null,
        ownerInputsMissing,
        notes:
          track === "foreign-owned"
            ? ["Foreign-owned disregarded LLC: no US income tax estimate. See tax_summary for Form 5472 and the pro forma 1120."]
            : R.notes,
        disclaimer: "A worksheet from the books and the inputs saved in the app, not a filed return or tax advice.",
      };
    }),
);

const mask = (tin: string | undefined) => (tin ? `***${tin.replace(/\D/g, "").slice(-4)}` : null);
const prepare_1099s = readTool(
  "prepare_1099s",
  ["Prepare 1099-NECs", "הכנת טפסי 1099-NEC"],
  "Who needs a Form 1099-NEC for a year: payments for services to non-corporate US payees at or over the threshold ($600 up to 2025, $2,000 from 2026), by bank, check or cash. Card and PayPal/Venmo/Stripe payments are excluded (the payment company reports them on 1099-K); corporations are exempt except legal services. Lists each payee with the total, status and what is missing (tax ID, address, W-9). Tax IDs are masked here; the CSV and the filled Copy B forms are downloaded in the app (Tax → Contractors). Cannot e-file: the IRS IRIS portal or an authorised e-file provider does that. Not available for a foreign-owned disregarded LLC.",
  input({ year: YEAR }),
  {
    ...EY,
    threshold: N,
    dueDate: S,
    payerMissing: arr(S),
    toFile: I,
    total: N,
    note: opt(S),
    payees: arr(st({ name: S, status: S, file: B, total: N, excludedCardOrNetwork: N, tin: opt(S), vendorSaved: B, issues: arr(S) })),
  },
  (a, ctx) =>
    Effect.gen(function* () {
      const e = yield* entityOf(a, ctx),
        pk = packFor(e.meta, a.year);
      if (!pk || pk.pack.manifest.id !== "us") return yield* fail(`${e.id} is not a US business.`);
      const [profile, vendors, bills, ledger] = [
        yield* docOf<Record<string, string | undefined>>(e, "profile", {}),
        yield* docOf<Vendor1099[]>(e, "vendors", []),
        yield* docOf<Bill[]>(e, "bills", []),
        yield* yearTxns(e, a.year),
      ];
      const foreign = usTrack(pk.type) === "foreign-owned",
        threshold = (us.table(a.year) as UsTable).nec1099;
      const rows = foreign ? [] : prepare1099s({ year: a.year, threshold, vendors, bills: bills.map(toBillLike), txns: ledger });
      const payerMissing = [
        !(profile.legalName || profile.taxpayerName) && "name",
        !(profile.ein || profile.ssn) && "tax ID",
        !profile.address && "address",
      ].filter(Boolean) as string[];
      const fileRows = rows.filter((r) => r.file);
      return {
        entity: e.id,
        year: a.year,
        threshold,
        dueDate: us.deadlines!(a.year + 1, { businessType: pk.type }).find((d) => d.id === `us.1099nec.${a.year}`)?.date ?? `${a.year + 1}-01-31`,
        payerMissing,
        toFile: fileRows.length,
        total: r2(sum(fileRows.map((r) => r.total))),
        payees: rows.map((r) => ({
          name: r.name,
          status: r.status,
          file: r.file,
          total: r2(r.total),
          excludedCardOrNetwork: r2(r.excluded),
          tin: mask(r.vendor?.tin),
          vendorSaved: !!r.vendor,
          issues: r.issues,
        })),
        note: foreign
          ? "A foreign-owned disregarded LLC is assumed to have no US trade or business: 1099-NECs are not prepared. Tell the app if that is wrong."
          : null,
      };
    }),
);

const suggest_tax_tags = readTool(
  "suggest_tax_tags",
  ["Suggest tax tags", "הצעות לתיוג מס"],
  "Untagged transactions whose text matches a deduction rule, grouped by rule, with the money at stake: `expense` = already counted as an expense but with no tax meaning yet (tagging can lower an over-claim, e.g. café coffee is 0% in Israel); `uncategorized` = an outflow with no ledger account that looks deductible (money not claimed yet). Apply with apply_tax_tag using the ids and rule. Suggestions are keyword matches: read the rule's conditions before applying.",
  input({ year: YEAR }),
  {
    ...EY,
    ...CUR,
    suggestions: arr(
      st({
        rule: S,
        label: S,
        kind: S,
        percent: opt(N),
        count: I,
        ids: arr(S),
        gross: N,
        deductible: opt(N),
        confidence: S,
        unverified: B,
        existingTag: opt(S),
      }),
    ),
  },
  (a, ctx) =>
    Effect.gen(function* () {
      const e = yield* entityOf(a, ctx),
        { inp, table } = yield* dedCtx(e, a.year);
      return {
        entity: e.id,
        year: a.year,
        currency: e.meta.currency ?? null,
        suggestions: suggestTags(inp).map((s) => {
          const r = table.rules.find((x) => x.id === s.rule)!;
          return {
            rule: s.rule,
            label: r.label.en,
            kind: s.kind,
            percent: r.incomeTaxPct,
            count: s.ids.length,
            ids: s.ids.slice(0, 100),
            gross: r2(s.gross),
            deductible: s.deductible === null ? null : r2(s.deductible),
            confidence: r.confidence,
            unverified: (r.unverified?.length ?? 0) > 0,
            existingTag: inp.tags.tags.find((g) => g.tax?.rule === s.rule)?.id ?? null,
          };
        }),
      };
    }),
);

const tagFor = (d: TagsDoc, name: string, rule: string | undefined, pct: number | undefined, rules: readonly DeductionRule[], type: string) => {
  const key = name.trim().toLowerCase(),
    found = d.tags.find((g) => g.id === name || g.name.trim().toLowerCase() === key),
    r = rule ? rules.find((x) => x.id === rule) : undefined;
  if (rule && (!r || !taggable(r, type)))
    return fail(`Rule ${repr(rule)} does not exist or does not apply to ${type}; see suggest_tax_tags / deduction_summary for rule ids`);
  if (found) {
    const was = found.tax;
    if ((rule && was?.rule && was.rule !== rule) || (pct !== undefined && was?.pct !== undefined && was.pct !== pct))
      return fail(
        `Tag ${repr(found.name)} already means ${was?.rule ?? "a business-use share"}${was?.pct !== undefined ? ` at ${was.pct}%` : ""}: change it in the app (Tags) or use another tag`,
      );
    const tax = { ...was, ...(rule ? { rule } : {}), ...(pct !== undefined ? { pct } : {}) };
    return Effect.succeed({ doc: Object.keys(tax).length ? setTagTax(d, found.id, tax) : d, id: found.id, created: false });
  }
  if (!rule && pct === undefined) return fail(`No tag ${repr(name)}: pass \`rule\` (and optionally \`pct\`) to create it with a tax meaning`);
  const made = createTag(d, name, undefined, { ...(rule ? { rule } : {}), ...(pct !== undefined ? { pct } : {}) });
  return Effect.succeed({ doc: made, id: made.tags.at(-1)!.id, created: true });
};
const apply_tax_tag = writeTool(
  "apply_tax_tag",
  ["Apply tax tag", "החלת תג מס"],
  "WRITES: put a tag on transactions; the tag's tax meaning (a deduction rule id from suggest_tax_tags / deduction_summary, and optionally pct = business-use share 0-100) decides how much of each is deductible. `tag` is an existing tag's id or name, or a new name: a new tag is created with `rule`/`pct`. Does not change ledger accounts. Always needs the user's confirmation (see `confirm`).",
  input({
    ids: ID_LIST,
    tag: strLen(1, 80, "Tag id or name (created when new and `rule` or `pct` is given)"),
    rule: o(strLen(1, 80, 'Deduction rule id, e.g. "il.refreshments" or "us.meals"')),
    pct: o(
      N.check(Schema.isBetween({ minimum: 0, maximum: 100 })).annotate({
        description: "Business-use share in percent; multiplies the rule's own deductible share",
      }),
    ),
    confirm: CONFIRM,
  }),
  { tag: st({ id: S, name: S, rule: opt(S), pct: opt(N) }), created: B, tagged: I },
  (a, ctx) =>
    Effect.gen(function* () {
      const e = yield* entityOf(a, ctx),
        p = packFor(e.meta, new Date().getFullYear());
      yield* assertNoJournal(e, a.ids, yield* ledgerOf(e), "tag the bank transaction instead");
      const made = yield* tagFor(yield* docOf<TagsDoc>(e, "tags", emptyTags()), a.tag, a.rule, a.pct, p?.table.rules ?? [], p?.type ?? "");
      yield* putDoc(e, "tags", setTag(made.doc, a.ids, made.id, true));
      const g = made.doc.tags.find((x) => x.id === made.id)!;
      return { tag: { id: g.id, name: g.name, rule: g.tax?.rule ?? null, pct: g.tax?.pct ?? null }, created: made.created, tagged: a.ids.length };
    }),
  {
    annotations: { destructive: false, idempotent: true },
    confirm: (a, ctx) =>
      Effect.gen(function* () {
        const e = yield* entityOf(a, ctx);
        yield* assertNoJournal(e, a.ids, yield* ledgerOf(e), "tag the bank transaction instead");
        return `Tag ${a.ids.length} transaction${a.ids.length === 1 ? "" : "s"} “${a.tag}”${a.rule ? ` (tax rule ${a.rule}${a.pct !== undefined ? `, ${a.pct}% business use` : ""})` : ""}?`;
      }),
  },
);

const split_transaction = writeTool(
  "split_transaction",
  ["Split transaction", "פיצול תנועה"],
  "WRITES: allocate one bank transaction to several ledger accounts (a $100 supplies run: $60 equipment, $40 meals). `lines` are the shares, at least two, adding up to the transaction's amount to the cent; the transaction then becomes one ledger row per line (ids `<id>~0`, `<id>~1`…) and reports, tags and deductions follow. Send `lines: []` to unsplit. Replaces any earlier split of the same transaction. Always needs the user's confirmation (see `confirm`).",
  input({
    id: ID.annotate({ description: "The transaction's id from list_transactions; a split line's id (`<id>~1`) means its transaction" }),
    lines: arr(
      st({
        account: S.annotate({ description: CAT_DESC }),
        amount: Schema.Finite.annotate({
          description:
            "This line's share, in the same direction as the transaction (a $40 line of a $100 payment is 40, not -40). A negative share goes the other way (a refund inside the payment). Shares must add up to the transaction's amount to the cent.",
        }),
        memo: o(strMax(200)),
        tags: o(arr(S).annotate({ description: "Tag ids for this line (one per tag group); they are added to the tags the transaction already has" })),
      }),
    ).check(Schema.isMaxLength(50)),
    confirm: CONFIRM,
  }),
  { id: S, split: B, amount: N, transactions: arr(TXN) },
  (a, ctx) =>
    Effect.gen(function* () {
      const e = yield* entityOf(a, ctx),
        ts = yield* ledgerOf(e),
        id = baseId(a.id);
      if ((yield* findTxn(e, id, ts)).source === "journal") return yield* fail(`${a.id} is a journal line: change the journal entry instead`);
      const total = r2(sum(ts.filter((x) => baseId(x.id) === id).map(nativeOf))); // a split adds up to what the bank moved
      const next = { ...(yield* docOf<SplitsDoc>(e, "splits", {})) };
      if (!a.lines.length) delete next[id];
      else {
        const coa = yield* docOf<Coa>(e, "coa", {}),
          known = new Set((yield* docOf<TagsDoc>(e, "tags", emptyTags())).tags.filter((g) => !g.inactive).map((g) => g.id)),
          sign = total < 0 ? -1 : 1;
        for (const l of a.lines) {
          yield* checkCategory(l.account);
          if (accountProblem(l.account, coa)) return yield* fail(`${l.account} is archived or unknown; pick an account from chart_of_accounts`);
          for (const g of l.tags ?? []) if (!known.has(g)) return yield* fail(`No active tag ${repr(g)}; tags are managed in the app (Tags)`);
        }
        const lines = cleanSplit(a.lines.map((l) => ({ ...l, amount: sign * l.amount }))),
          p = splitProblem(total, lines);
        if (p === "sum") {
          const rem = remaining(total, lines);
          return yield* fail(
            `The lines add up to ${r2(total - rem)} but the transaction is ${total}: ${r2(Math.abs(rem))} ${rem * sign > 0 ? "left to allocate" : "too much"}`,
          );
        }
        if (p)
          return yield* fail(
            { lines: "A split needs at least two lines", amount: "Every line needs a non-zero amount", account: "Every line needs a ledger account" }[p],
          );
        next[id] = lines;
      }
      yield* putDoc(e, "splits", Object.keys(next).length ? next : null);
      return { id, split: a.lines.length > 0, amount: total, transactions: (yield* ledgerOf(e)).filter((x) => baseId(x.id) === id).map(slim) };
    }),
  {
    annotations: { destructive: false, idempotent: true },
    confirm: (a, ctx) =>
      Effect.gen(function* () {
        const e = yield* entityOf(a, ctx),
          t = yield* findTxn(e, baseId(a.id), yield* ledgerOf(e));
        return a.lines.length
          ? `Split “${t.desc}” (${r2(sum(a.lines.map((l) => l.amount)))}) into ${a.lines.length} lines: ${a.lines.map((l) => `${l.account} ${l.amount}`).join(", ")}?`
          : `Remove the split of “${t.desc}”?`;
      }),
  },
);

// ---------- bank connections, audit & law sources ----------
const locked = () => new ToolError({ message: "unlock OpenBooks in the app first" });
const statusOf = (e: Entity) => connectorStatus(e.id);
const bank_status = readTool(
  "bank_status",
  ["Bank status", "מצב חיבורי בנק"],
  "Bank connections for the entity: key (provider, e.g. hapoalim:2), bank type, connected, last sync, last error, accounts, inbox file. Never shows credentials.",
  input({}),
  { connections: arr(CONN) },
  (a, ctx) => Effect.map(Effect.flatMap(entityOf(a, ctx), statusOf), (connections) => ({ connections })),
);
const bank_sync = writeTool(
  "bank_sync",
  ["Bank sync", "סנכרון בנקים"],
  "WRITES: pull new transactions from connected banks (network call to the bank; writes a statement into the inbox). Banks are connected in the app, not here.",
  input({
    provider: o(
      pattern(/^[A-Za-z][A-Za-z0-9]{1,31}(:\d{1,3})?$/u, "Connection key from bank_status (e.g. mercury, hapoalim:2). Default: every connected bank"),
    ),
  }),
  { ok: B, error: opt(S), connections: arr(CONN), transactions: I },
  (a, ctx) =>
    Effect.gen(function* () {
      const e = yield* entityOf(a, ctx),
        p = a.provider;
      if (!(yield* statusOf(e)).some((c) => c.connected && (!p || c.provider === p)))
        return yield* fail("No connected bank to sync. Connect one in the app (Books → Bank connections).");
      const sync = connectorHandle(e.id, "/api/sync", p ? { provider: p } : {}) as Effect.Effect<unknown, { _tag: string }, Needs>;
      const r = ((yield* sync.pipe(Effect.mapError(locked), Effect.provideService(Actor, "sync"))) ?? {}) as { error?: string };
      return {
        ok: !r.error,
        error: r.error ?? null,
        connections: yield* statusOf(e),
        transactions: (yield* ledgerOf(e).pipe(Effect.provideService(Actor, "sync"))).length,
      };
    }),
  { annotations: { destructive: false, idempotent: false, openWorld: true }, palette: { label: { en: "Sync banks", he: "סנכרון בנקים" }, icon: "refresh" } },
);

const audit_log = readTool(
  "audit_log",
  ["Audit log", "יומן שינויים"],
  "The books' history, newest first: every change to documents, rules, categories, entity details, bank imports and connections, with when (UTC), who (ui = the app, mcp, ai = the in-app AI, sync = a bank sync), what (kind + target) and the changed items before and after (large values are a hash and a summary). Read-only: the log can't be edited.",
  input({
    kind: o(lit(["doc", "rules", "meta", "classify", "ingest", "secrets", "print"])),
    target: o(strMax(100, "A doc name (invoices, journal, …), rules, entity, inbox, or invoices/<number> for prints")),
    from: optDate("First day, YYYY-MM-DD (UTC)"),
    to: optDate("Last day, YYYY-MM-DD (UTC)"),
    limit: o(intRange(1, 500, { description: "Default 50" })),
  }),
  { entries: arr(st({ id: N, at: S, actor: S, kind: S, target: S, before: Schema.Unknown, after: Schema.Unknown })) },
  (a, ctx) =>
    Effect.gen(function* () {
      const e = yield* entityOf(a, ctx);
      const rows = yield* Books.use((b) => b.audit(e.id, { kind: a.kind, target: a.target, from: a.from, to: a.to, limit: a.limit ?? 50 })).pipe(
        Effect.mapError(gone(e.id)),
      );
      return { entries: rows.map(({ entity: _e, ...r }) => r) };
    }),
);

const law_sources = readTool(
  "law_sources",
  ["Official law sources", "מקורות חוק רשמיים"],
  "List every official government/statutory tax law source referenced by OpenBooks (IRS, Israel Tax Authority, Bituach Leumi, US Code, Income Tax Ordinance) along with its latest verification fingerprint, matched statutory signals, and any detected regulatory changes.",
  input({ jurisdiction: o(lit(["il", "us", "treaty"])), primary_only: o(B) }),
  { summary: Schema.Record(S, Schema.Unknown), sources: arr(Schema.Record(S, Schema.Unknown)) },
  (a) =>
    Effect.map(listLawSources({ ...(a.primary_only ? { primaryOnly: true } : {}), ...(a.jurisdiction ? { jurisdiction: a.jurisdiction } : {}) }), (res) => ({
      summary: res.summary as unknown as Record<string, unknown>,
      sources: res.sources as unknown as Record<string, unknown>[],
    })),
);

// ---------- cross-border audit, real-time tax reserve & Form 1219 capital declaration ----------
const RESERVE_BREAKDOWN = st({
  israeliIncomeTax: N,
  bituachLeumiAndHealth: N,
  mandatoryPension: N,
  vatPayable: N,
  usStateFees: N,
  usFederalTax: N,
  advancesAlreadyPaid: N,
});
const CASH_ACCOUNT = st({ entity: S, account: S, currency: S, liability: B, isLongTermAsset: B, nativeBalance: N, convertedBalance: N });
const ENTITY_RESERVE = st({
  entity: S,
  country: S,
  businessType: S,
  currency: S,
  ytdRevenueNative: N,
  ytdExpensesNative: N,
  ytdProfitNative: N,
  ytdRevenueConverted: N,
  ytdExpensesConverted: N,
  ytdProfitConverted: N,
  estimatedTaxConverted: N,
});

const computeReserveSnapshot = (y: number, asOf: string, targetCur: string, onlyEntity?: string, includePension = true) =>
  Effect.gen(function* () {
    if (onlyEntity) yield* entityOf({ entity: onlyEntity }, { entity: undefined });
    const allEntities = yield* allEntitiesOf(),
      selected = onlyEntity ? allEntities.filter((e) => e.id === onlyEntity) : allEntities;
    const from = `${y}-01-01`,
      cutOff = asOf.startsWith(`${y}-`) ? asOf : asOf < from ? from : `${y}-12-31`;
    const perEntityTxns = new Map<string, Txn[]>(),
      fxRows: MissingFx[] = [
        { currency: targetCur, date: asOf },
        { currency: "USD", date: asOf },
      ];
    for (const e of selected) {
      const ts = (yield* ledgerOf(e)).filter((t) => t.date >= from && t.date <= cutOff),
        base = e.meta.currency ?? "ILS";
      perEntityTxns.set(e.id, ts);
      fxRows.push({ currency: base, date: asOf });
      for (const t of ts) {
        const cur = t.currency ?? base;
        if (cur !== "ILS" || targetCur !== "ILS") fxRows.push({ currency: cur, date: t.date }, { currency: targetCur, date: t.date });
      }
    }
    const missingMap = new Map<string, MissingFx>(),
      conv = makeFxConverter(yield* ratesFor(fxRows), missingMap);
    let ytdRevenue = 0,
      ytdExpenses = 0,
      ilIncomeTaxIls = 0,
      ilBituachLeumiIls = 0,
      ilMandatoryPensionIls = 0,
      ilVatPayableIls = 0,
      ilAdvancesPaidIls = 0,
      usStateFeesTarget = 0,
      usFederalTaxTarget = 0;
    const byEntity: (typeof ENTITY_RESERVE.Type)[] = [];
    for (const e of selected) {
      const ts = perEntityTxns.get(e.id) ?? [],
        base = e.meta.currency ?? "ILS",
        p = packFor(e.meta, y);
      const country = p?.pack.manifest.id ?? (e.meta.kind === "us-llc" ? "us" : "other"),
        pAndL = pl(ts);
      const revNat = pAndL.revenue + pAndL.other,
        expNat = pAndL.cogs + pAndL.opex;
      let revConv = 0,
        expConv = 0,
        entTaxConv = 0;
      for (const t of ts) {
        const cur = t.currency ?? base,
          kind = plOf(t.category);
        if (kind === "revenue" || kind === "other") revConv += conv(t.amount, cur, targetCur, t.date);
        else if (kind === "cogs" || kind === "expense") expConv += conv(-t.amount, cur, targetCur, t.date);
      }
      ytdRevenue += revConv;
      ytdExpenses += expConv;
      if (p?.pack.manifest.id === "il") {
        const ilRes = yield* ilTax(e, y, ts, p.type),
          settings = ilSettings((yield* filingsOf(e)).settings);
        const rawT = il.table(y),
          ratesT: IlRates = isCompleteIlTable(rawT) ? rawT : (il.table(2025) as IlRates);
        const incTaxRem = Math.max(0, ilRes.balance),
          taxAdv = ilRes.advancesPaid,
          blAdv = paidTotal(settings.advancesPaid, y, "bl");
        let blGross = 0,
          penRem = 0,
          vatRem = 0;
        if (p.type === "ltd") blGross = Math.round(ilCompanyPlan(Math.max(0, revNat - expNat), { points: ilRes.creditPoints.total }, ratesT).bl);
        else {
          const zairActive = p.type === "osek-zair" && !ilRes.zairExcluded;
          const plan = ilPlan(
            {
              turnover: ilRes.turnover,
              expenses: zairActive ? 0 : Math.max(0, expNat - ilRes.disallowedExpenses),
              foreign: ilRes.crossBorder?.onReturn ? ilRes.crossBorder.attributedIncome : 0,
              zair: zairActive,
              points: ilRes.creditPoints.total,
              pension: 0,
              donations: 0,
              selfEmployed: true,
            },
            ratesT,
          );
          blGross = Math.round(plan.bl + plan.health);
          const formYear = (yield* docOf<Record<string, Record<string, unknown>>>(e, "form", {}))[String(y)] ?? {};
          penRem = Math.max(0, Math.round(mandatoryPension(Math.max(0, plan.business), ratesT)) - (numField(formYear["135"]) + numField(formYear["268"])));
        }
        const blRem = Math.max(0, blGross - blAdv);
        if (vatRegistered(p.type, settings.vatStatus)) {
          vatRem = Math.max(
            0,
            (yield* ilVatReport(e, String(y), from, cutOff, ts, settings, deductions((yield* dedCtx(e, y)).inp).rows, ratesT.vatRate ?? 0.18)).totals.payable,
          );
        } else if ((p.type === "osek-patur" || p.type === "osek-zair") && ilRes.turnover > (rawT.zairCeiling ?? 122833)) {
          vatRem = Math.round((ilRes.turnover - (rawT.zairCeiling ?? 122833)) * (ratesT.vatRate ?? 0.18));
        }
        ilIncomeTaxIls += incTaxRem;
        ilBituachLeumiIls += blRem;
        ilMandatoryPensionIls += penRem;
        ilVatPayableIls += vatRem;
        ilAdvancesPaidIls += taxAdv + blAdv;
        entTaxConv = conv(incTaxRem + blRem + (includePension ? penRem : 0) + vatRem, "ILS", targetCur, asOf);
      } else if (country === "us") {
        const stName = stateCode(yield* docOf<Record<string, unknown>>(e, "profile", {})),
          U = us.table(y) as UsTable;
        const stateFeeUsd = stName === "DE" || stName === "DELAWARE" ? U.delawareTax : stName === "WY" || stName === "WYOMING" ? U.wyomingMin : 0;
        let fedUsd = 0;
        if (p && usTrack(p.type) !== "foreign-owned") {
          const { R } = yield* runUsReturn(e, y, p.type, ts, deductions((yield* dedCtx(e, y)).inp));
          fedUsd = Math.max(0, R.personal?.afterWithholding ?? R.corp?.tax ?? 0);
        }
        const stConv = conv(stateFeeUsd, "USD", targetCur, asOf),
          fedConv = conv(fedUsd, "USD", targetCur, asOf);
        usStateFeesTarget += stConv;
        usFederalTaxTarget += fedConv;
        entTaxConv = stConv + fedConv;
      }
      byEntity.push({
        entity: e.id,
        country,
        businessType: p?.type ?? e.meta.kind ?? "unknown",
        currency: base,
        ytdRevenueNative: r2(revNat),
        ytdExpensesNative: r2(expNat),
        ytdProfitNative: r2(revNat - expNat),
        ytdRevenueConverted: r2(revConv),
        ytdExpensesConverted: r2(expConv),
        ytdProfitConverted: r2(revConv - expConv),
        estimatedTaxConverted: r2(entTaxConv),
      });
    }
    const nw = yield* netWorthDetail(targetCur, asOf, asOf);
    for (const m of nw.missing) missingMap.set(`${m.currency}|${m.date}`, m);
    const assetNamesByEntity = new Map<string, Set<string>>();
    for (const e of selected) {
      const assets = yield* docOf<AssetAccount[]>(e, "assets", []),
        names = new Set<string>();
      for (const a of Array.isArray(assets) ? assets : [])
        if (a?.name) {
          names.add(a.name);
          if (a.provider) names.add(`${a.name} (${a.provider})`);
        }
      assetNamesByEntity.set(e.id, names);
    }
    let liquidCash = 0,
      cardLiabilities = 0,
      nonLiquidAssets = 0;
    const accounts: (typeof CASH_ACCOUNT.Type)[] = [];
    for (const s of nw.series) {
      if (onlyEntity && s.entity !== onlyEntity) continue;
      const nativeBalance = r2(s.native[0] ?? 0),
        convertedBalance = r2(s.values[0] ?? 0),
        known = assetNamesByEntity.get(s.entity);
      const isLongTermAsset = !s.liability && !!known && (known.has(s.account) || [...known].some((n) => s.account.startsWith(`${n} #`)));
      if (isLongTermAsset) nonLiquidAssets += Math.max(0, convertedBalance);
      else if (s.liability || convertedBalance < 0) cardLiabilities += Math.abs(convertedBalance);
      else liquidCash += convertedBalance;
      accounts.push({ entity: s.entity, account: s.account, currency: s.currency, liability: s.liability, isLongTermAsset, nativeBalance, convertedBalance });
    }
    const toTarget = (n: number) => r2(conv(n, "ILS", targetCur, asOf));
    const israeliIncomeTax = toTarget(ilIncomeTaxIls),
      bituachLeumiAndHealth = toTarget(ilBituachLeumiIls),
      mandatoryPensionTarget = toTarget(ilMandatoryPensionIls),
      vatPayable = toTarget(ilVatPayableIls),
      usStateFees = r2(usStateFeesTarget),
      usFederalTax = r2(usFederalTaxTarget);
    const requiredTaxReserve = r2(
      israeliIncomeTax + bituachLeumiAndHealth + (includePension ? mandatoryPensionTarget : 0) + vatPayable + usStateFees + usFederalTax,
    );
    const totalCash = r2(liquidCash),
      creditCardLiabilities = r2(cardLiabilities),
      netLiquidCash = r2(totalCash - creditCardLiabilities);
    return {
      year: y,
      asOf,
      currency: targetCur,
      ytd: { revenue: r2(ytdRevenue), expenses: r2(ytdExpenses), profit: r2(ytdRevenue - ytdExpenses) },
      reserveBreakdown: {
        israeliIncomeTax,
        bituachLeumiAndHealth,
        mandatoryPension: mandatoryPensionTarget,
        vatPayable,
        usStateFees,
        usFederalTax,
        advancesAlreadyPaid: toTarget(ilAdvancesPaidIls),
      },
      totalCash,
      creditCardLiabilities,
      netLiquidCash,
      nonLiquidTrackedAssets: r2(nonLiquidAssets),
      requiredTaxReserve,
      unencumberedSpendableCash: r2(netLiquidCash - requiredTaxReserve),
      accounts,
      byEntity,
      missingFx: sortMissing(missingMap),
    };
  });

const AUDIT_FINDING = st({ code: S, entity: opt(S), title: S, detail: S, form: opt(S), source: opt(S) });
const DEADLINE_ROW = st({ entity: S, id: S, date: S, title: S, form: opt(S), status: S, days: I });
const OBLIGATION_ROW = st({ entity: opt(S), country: S, form: S, status: S, why: S });
const ENTITY_AUDIT_ROW = st({
  entity: S,
  country: S,
  businessType: S,
  currency: S,
  turnover: N,
  ceilingPct: opt(N),
  uncategorized: I,
  unreviewed: I,
  missingReceipts: I,
  form5472Issues: I,
});

const cross_border_tax_audit = readTool(
  "cross_border_tax_audit",
  ["Cross-border tax audit", "בדיקת מוכנות מס חוצת-גבולות"],
  "Comprehensive cross-border tax readiness audit across all entities for a tax year: checks Israeli Osek Zair eligibility and statutory exclusions (flagging unresolved or transparent foreign LLC ownership), Osek Patur ₪122,833 VAT ceiling proximity (80% / 95% / 100%), Form 1301 + Form 150 obligation status, US Form 5472 completeness (validate5472 including Part VII and ASCII checks), Wyoming/Delaware annual report due dates, uncategorized/unreviewed transactions, missing deductible receipts, and estimated tax reserve. Not tax advice.",
  input({ year: OPT_YEAR }),
  {
    year: I,
    residence: S,
    ready: B,
    blockers: arr(AUDIT_FINDING),
    warnings: arr(AUDIT_FINDING),
    deadlines: arr(DEADLINE_ROW),
    obligations: arr(OBLIGATION_ROW),
    entities: arr(ENTITY_AUDIT_ROW),
    estimatedTaxReserve: st({
      currency: S,
      israeliIncomeTax: N,
      bituachLeumiAndHealth: N,
      mandatoryPension: N,
      vatPayable: N,
      usStateAndFederal: N,
      advancesAlreadyPaid: N,
      requiredTaxReserve: N,
    }),
    disclaimer: S,
  },
  (a, ctx) =>
    Effect.gen(function* () {
      const say = (x: { en: string; he: string }) => x[ctx.lang === "he" ? "he" : "en"];
      if (a.entity) yield* entityOf({ entity: a.entity }, { entity: undefined });
      const nowIso = todayIso(),
        y = a.year ?? Number(nowIso.slice(0, 4));
      const [allEntities, personDoc, py] = [yield* allEntitiesOf(), yield* personDocOf(), yield* personYear(y)];
      const residence = personDoc?.residence || "il";
      const heldMap: Record<number, { foreignHoldings: number; zairExcluded: boolean }> = {
        [y - 1]: yield* holdingsOf(y - 1),
        [y]: yield* holdingsOf(y),
        [y + 1]: yield* holdingsOf(y + 1),
      };
      const blockers: (typeof AUDIT_FINDING.Type)[] = [],
        warnings: (typeof AUDIT_FINDING.Type)[] = [];
      const deadlinesOut: (typeof DEADLINE_ROW.Type)[] = [],
        obligationsOut: (typeof OBLIGATION_ROW.Type)[] = [],
        entitiesOut: (typeof ENTITY_AUDIT_ROW.Type)[] = [];
      const addF = (
        list: (typeof AUDIT_FINDING.Type)[],
        code: string,
        entity: string | null,
        title: string,
        detail: string,
        form: string | null = null,
        source: string | null = null,
      ) => list.push({ code, entity, title, detail, form, source });

      if (residence === "il")
        for (const u of py.cb?.unresolved ?? [])
          addF(
            blockers,
            "il.foreign_holding_unresolved",
            u.entity,
            `Unresolved Israeli tax classification for foreign holding (${u.entity})`,
            `Entity "${u.entity}" (${u.country.toUpperCase()} ${u.type}) has no confirmed Israeli treatment for ${y} (Circular 5/2004 transparent attribution vs opaque company). Resolving as transparent closes Osek Zair under Ordinance §87ד / Circular 7/2025 §3.3 and requires Appendix 1324; Form 150 is required regardless.`,
            "150",
            FORM_150_URL,
          );

      const paturCeiling = il.table(y).zairCeiling ?? 122833;
      for (const e of allEntities) {
        const prof = yield* docOf<Record<string, unknown>>(e, "profile", {}),
          formed = formedOf(e, prof);
        if (!entityActiveInYear(e, formed, y)) continue;
        const p = packFor(e.meta, y),
          country = p?.pack.manifest.id ?? (e.meta.kind === "us-llc" ? "us" : "other"),
          btype = p?.type ?? e.meta.kind ?? "unknown";
        const base = e.meta.currency ?? (country === "il" ? "ILS" : "USD"),
          txns = yield* yearTxns(e, y),
          uncat = txns.filter((t) => t.category === "ask");
        const reviewedMap = yield* docOf<Record<string, unknown>>(e, "reviewed", {}),
          unreviewed = txns.filter((t) => t.source !== "journal" && !reviewedMap[baseId(t.id)]).length;
        if (uncat.length > 0)
          addF(
            blockers,
            "ledger.uncategorized",
            e.id,
            `${uncat.length} uncategorized transaction(s) in ${e.id}`,
            `Categorize all ${uncat.length} "ask" transaction(s) in ${y} before filing tax returns.`,
          );
        else if (unreviewed > 0)
          addF(
            warnings,
            "ledger.unreviewed",
            e.id,
            `${unreviewed} transaction(s) not marked reviewed in ${e.id}`,
            `All ${y} rows have categories, but ${unreviewed} bank row(s) have not been explicitly marked reviewed.`,
          );

        let missingReceipts = 0;
        if (p) {
          const miss = deductions((yield* dedCtx(e, y)).inp).rows.filter((r) => r.receipt);
          missingReceipts = miss.length;
          if (miss.length > 0)
            addF(
              warnings,
              "deductions.missing_receipts",
              e.id,
              `${miss.length} deductible expense(s) missing attached receipts in ${e.id}`,
              `${r2(sum(miss.map((r) => r.deductible)))} ${base} of ${y} deductible expenses lack supporting receipt attachments.`,
            );
        }
        const filingsDoc = yield* filingsOf(e);
        let turnover = pl(txns).revenue,
          ceilingPct: number | null = null,
          form5472Issues = 0;
        if (country === "il") {
          turnover = bizTurnover(txns);
          if (btype === "osek-zair" && py.blocked.length > 0)
            addF(
              blockers,
              "il.zair_excluded",
              e.id,
              `Osek Zair (30% deemed expenses) is statutorily closed for ${e.id}`,
              `Income Tax Ordinance §87ד / Circular 7/2025 §3.3 excludes Osek Zair due to ${py.blocked.map((b) => (b.key === "zair" ? "attributed foreign pass-through income" : "control of a company")).join(" and ")}. Must report actual expenses on Form 1301.`,
              "1301",
              ZAIR_SOURCE,
            );
          if (btype === "osek-patur" || btype === "osek-zair") {
            ceilingPct = r2((turnover / paturCeiling) * 100);
            const cFmt = `₪${paturCeiling.toLocaleString("en-US")}`;
            if (turnover > paturCeiling)
              addF(
                blockers,
                "il.patur_ceiling_exceeded",
                e.id,
                `Osek Patur / Zair turnover exceeded ${cFmt} ceiling (${ceilingPct}%)`,
                `${e.id} ${y} turnover is ₪${r2(turnover).toLocaleString("en-US")} (₪${r2(turnover - paturCeiling).toLocaleString("en-US")} over the ${cFmt} ceiling). Mandatory VAT registration (Osek Murshe) and VAT liability on excess apply.`,
                "VAT",
                ZAIR_SOURCE,
              );
            else if (turnover >= paturCeiling * 0.95)
              addF(
                warnings,
                "il.patur_ceiling_95",
                e.id,
                `Osek Patur / Zair turnover at ${ceilingPct}% of ${cFmt} ceiling`,
                `Only ₪${r2(paturCeiling - turnover).toLocaleString("en-US")} remaining before crossing the ${cFmt} VAT exemption ceiling.`,
                "VAT",
                ZAIR_SOURCE,
              );
            else if (turnover >= paturCeiling * 0.8)
              addF(
                warnings,
                "il.patur_ceiling_80",
                e.id,
                `Osek Patur / Zair turnover crossed 80% (${ceilingPct}%) of ${cFmt} ceiling`,
                `₪${r2(paturCeiling - turnover).toLocaleString("en-US")} headroom left under the ${cFmt} ceiling.`,
                "VAT",
                ZAIR_SOURCE,
              );
          }
          const settings = ilSettings(filingsDoc.settings);
          const calNext = filingRows(
            dueInYear(il, y + 1, (yr) => {
              const pk = packFor(e.meta, yr);
              return pk && pk.pack === il ? { ...ilFacts(pk.type, settings), ...heldMap[yr] } : null;
            }),
            filingsDoc,
            nowIso,
          );
          obligationsOut.push({
            entity: e.id,
            country: "il",
            form: "1301",
            status: calNext.find((r) => r.form === "1301")?.status === "done" ? "done" : "pending",
            why: `Israeli annual income tax return for ${y}${py.foreign.length ? " (mandatory full return when holding a foreign entity)" : ""}`,
          });
          if (py.foreign.length > 0) {
            const f150Done = calNext.find((r) => r.form === "150")?.status === "done";
            for (const fh of py.foreign)
              obligationsOut.push({
                entity: fh.entity,
                country: "il",
                form: "150",
                status: f150Done ? "done" : fh.ilTreatment === "unresolved" ? "blocked" : "pending",
                why: `Declaration of holding in foreign entity "${fh.entity}" (attached to Israeli Form 1301)`,
              });
          }
          for (const r of calNext)
            deadlinesOut.push({ entity: e.id, id: r.id, date: r.date, title: say(r.title), form: r.form ?? null, status: r.status, days: r.days });
        }
        if (country === "us") {
          const track = usTrack(btype === "us-llc" ? "llc-disregarded" : btype),
            usProf = prof as UsProfile;
          const receipts = yield* docOf<{ year: number; form: string; status: string; provider?: string }[]>(e, "filing_receipts", []);
          const has5472Receipt = (Array.isArray(receipts) ? receipts : []).some(
            (r) => r.year === y && r.form === "5472+1120" && r.status === "completed" && r.provider !== "dry-run",
          );
          if (track === "foreign-owned" || (track === "c-corp" && prof.foreignOwned !== false)) {
            const issues = validate5472({ ...(yield* input5472(e, y, txns)), de: track === "foreign-owned" });
            form5472Issues = issues.length;
            if (issues.length > 0)
              addF(
                blockers,
                "us.form5472_incomplete",
                e.id,
                `US Form 5472 + pro forma 1120 incomplete for ${e.id} (${issues.length} issue(s))`,
                `Missing or non-ASCII fields / unanswered Part VII checkboxes: ${issues.map((i) => `${i.field} (${i.code})`).join(", ")}. Penalty for late or incomplete Form 5472 is $25,000 under IRC §6038A(d).`,
                "5472",
                "https://www.irs.gov/instructions/i5472",
              );
            obligationsOut.push({
              entity: e.id,
              country: "us",
              form: "5472+1120",
              status: has5472Receipt || filingsDoc.done[`us.5472.${y}`] ? "done" : issues.length > 0 ? "blocked" : "pending",
              why: "Foreign-owned U.S. DE Form 5472 + pro forma 1120 (fax to 855-887-7737 or mail to Ogden, UT; cannot e-file)",
            });
          }
          const stUpper = stateCode(usProf);
          if (!stUpper)
            addF(
              warnings,
              "us.state_missing",
              e.id,
              `State of formation not set for ${e.id}`,
              "Set state (e.g. WY or DE) and formation date in profile so state annual report deadlines and franchise fees are tracked.",
            );
          else if ((stUpper === "WY" || stUpper === "WYOMING") && !formed)
            addF(
              warnings,
              "us.wyoming_formed_missing",
              e.id,
              `Formation date missing for Wyoming entity ${e.id}`,
              "Wyoming annual report ($60 min) is due on the 1st day of the formation anniversary month; set `formed` (YYYY-MM-DD).",
              null,
              "https://sos.wyo.gov/faqs.aspx?root=BUS",
            );
          const usFacts = {
            businessType: btype === "us-llc" ? "llc-disregarded" : btype,
            ...(usProf.state ? { state: usProf.state } : {}),
            ...(formed ? { formed } : {}),
            foreignOwned: track === "foreign-owned",
          };
          const usCal = [
            ...usDeadlines(y, usFacts).filter((d) => d.id.includes(".wy.") || d.id.includes(".de.")),
            ...usDeadlines(y + 1, usFacts).filter((d) => d.id.includes(`.${y}`) || d.id.includes(".wy.") || d.id.includes(".de.")),
          ];
          for (const r of filingRows(usCal, filingsDoc, nowIso))
            deadlinesOut.push({
              entity: e.id,
              id: r.id,
              date: r.date,
              title: say(r.title),
              form: r.form ?? null,
              status: r.form === "5472" && has5472Receipt ? "done" : r.status,
              days: r.days,
            });
        }
        entitiesOut.push({
          entity: e.id,
          country,
          businessType: btype,
          currency: base,
          turnover: r2(turnover),
          ceilingPct,
          uncategorized: uncat.length,
          unreviewed,
          missingReceipts,
          form5472Issues,
        });
      }
      deadlinesOut.sort((x, y2) => x.date.localeCompare(y2.date) || x.id.localeCompare(y2.id));
      for (const d of deadlinesOut) {
        if (d.status === "overdue")
          addF(
            blockers,
            "deadline.overdue",
            d.entity,
            `Overdue filing/payment (${d.date}): ${d.title}`,
            `${Math.abs(d.days)} day(s) past due date ${d.date}.`,
            d.form,
          );
        else if (d.status === "soon")
          addF(warnings, "deadline.soon", d.entity, `Upcoming deadline in ${d.days} day(s) (${d.date}): ${d.title}`, `Due on ${d.date}.`, d.form);
      }
      const reserve = yield* computeReserveSnapshot(y, nowIso.startsWith(`${y}-`) ? nowIso : `${y}-12-31`, "ILS", a.entity, true),
        rb = reserve.reserveBreakdown;
      return {
        year: y,
        residence,
        ready: blockers.length === 0,
        blockers,
        warnings,
        deadlines: deadlinesOut,
        obligations: obligationsOut,
        entities: entitiesOut,
        estimatedTaxReserve: {
          currency: "ILS",
          israeliIncomeTax: rb.israeliIncomeTax,
          bituachLeumiAndHealth: rb.bituachLeumiAndHealth,
          mandatoryPension: rb.mandatoryPension,
          vatPayable: rb.vatPayable,
          usStateAndFederal: r2(rb.usStateFees + rb.usFederalTax),
          advancesAlreadyPaid: rb.advancesAlreadyPaid,
          requiredTaxReserve: reserve.requiredTaxReserve,
        },
        disclaimer: "Deterministic statutory readiness audit from your local books; not formal tax or legal advice.",
      };
    }),
  { palette: { label: { en: "Cross-border tax audit", he: "בדיקת מוכנות מס חוצת-גבולות" }, icon: "shield" } },
);

const tax_reserve_summary = readTool(
  "tax_reserve_summary",
  ["Tax reserve & spendable cash", "רזרבת מס ומזומן פנוי"],
  "Real-time YTD revenue, expenses, profit, estimated Israeli Income Tax + Bituach Leumi + Mandatory Self-Employed Pension + VAT + US state/federal fees, total liquid cash across bank accounts (converted via Bank of Israel FX), requiredTaxReserve, and unencumberedSpendableCash — answering exactly how much cash can safely be spent right now after setting aside taxes. Pass `entity` to scope to one business, or omit for worldwide totals across all entities. Not tax advice.",
  input({
    year: OPT_YEAR,
    as_of: optDate("Cut-off date YYYY-MM-DD for YTD P&L and cash balances; default today"),
    currency: optCur("ISO 4217 currency code; default ILS"),
    include_pension: o(B.annotate({ default: true, description: "Include mandatory self-employed pension deposit in requiredTaxReserve" })),
  }),
  {
    year: I,
    asOf: S,
    currency: S,
    ytd: st({ revenue: N, expenses: N, profit: N }),
    reserveBreakdown: RESERVE_BREAKDOWN,
    totalCash: N,
    creditCardLiabilities: N,
    netLiquidCash: N,
    nonLiquidTrackedAssets: N,
    requiredTaxReserve: N,
    unencumberedSpendableCash: N,
    accounts: arr(CASH_ACCOUNT),
    byEntity: arr(ENTITY_RESERVE),
    missingFx: arr(MISSING_FX),
    disclaimer: S,
  },
  (a) =>
    Effect.gen(function* () {
      const asOf = a.as_of ? yield* isoDate(a.as_of, "as_of") : todayIso();
      return {
        ...(yield* computeReserveSnapshot(a.year ?? Number(asOf.slice(0, 4)), asOf, a.currency ?? "ILS", a.entity, a.include_pension !== false)),
        disclaimer:
          "Deterministic cash-reserve worksheet from recorded ledger transactions and Bank of Israel FX rates. Long-term pension/study funds are excluded from liquid spendable cash. Not tax advice.",
      };
    }),
  { palette: { label: { en: "Spendable cash after tax", he: "מזומן פנוי אחרי מס" }, icon: "coins" } },
);

const capital_declaration_summary = readTool(
  "capital_declaration_summary",
  ["Capital declaration (Form 1219)", "הכנה להצהרת הון (טופס 1219)"],
  "Net-worth bridge and asset/flow reconciliation across entities to prepare for Israeli Form 1219 (הצהרת הון, Income Tax Ordinance §135(1)): opening and ending bank/card/asset balances as of target date, cumulative business net income, exempt/capital inflows, owner contributions and draws/personal spending, confirmed inter-entity transfers, unlinked cross-border transfer candidates, and unexplained net-worth delta. Not tax advice.",
  input({
    as_of: optDate("Declaration target date YYYY-MM-DD (typically YYYY-12-31); default today"),
    from_date: optDate("Prior declaration date YYYY-MM-DD for the capital bridge; default earliest ledger date"),
    currency: optCur("Presentation currency, default ILS"),
  }),
  {
    currency: S,
    fromDate: S,
    asOf: S,
    balancesAsOf: st({
      assets: N,
      liabilities: N,
      netWorth: N,
      accounts: arr(st({ entity: S, account: S, currency: S, liability: B, nativeBalance: N, convertedBalance: N })),
    }),
    bridge: st({
      openingNetWorth: N,
      endingNetWorth: N,
      netWorthChange: N,
      cumulativeNetIncome: N,
      exemptAndCapitalInflows: N,
      ownerContributions: N,
      ownerDrawsAndPersonalOutflows: N,
      uncategorizedNet: N,
      explainedNetSources: N,
      unexplainedDelta: N,
    }),
    transfers: st({
      confirmedCount: I,
      unlinkedCandidatesCount: I,
      unlinkedCrossBorderCount: I,
      unlinkedCandidates: arr(
        st({
          outRef: S,
          outEntity: S,
          outAccount: S,
          outDate: S,
          outAmount: N,
          outCurrency: S,
          inRef: S,
          inEntity: S,
          inAccount: S,
          inDate: S,
          inAmount: N,
          inCurrency: S,
          crossBorder: B,
        }),
      ),
    }),
    missingFx: arr(MISSING_FX),
    notes: arr(S),
  },
  (a) =>
    Effect.gen(function* () {
      if (a.entity) yield* entityOf({ entity: a.entity }, { entity: undefined });
      const cur = a.currency ?? "ILS",
        asOf = a.as_of ? yield* isoDate(a.as_of, "as_of") : todayIso();
      const allEntities = yield* allEntitiesOf(),
        selected = a.entity ? allEntities.filter((e) => e.id === a.entity) : allEntities;
      let earliestDate = `${asOf.slice(0, 4)}-01-01`;
      const allLedgerRows: { entity: Entity; txn: Txn }[] = [];
      for (const e of selected)
        for (const t of yield* ledgerOf(e)) {
          if (t.date < earliestDate) earliestDate = t.date;
          allLedgerRows.push({ entity: e, txn: t });
        }
      const fromDate = a.from_date ? yield* isoDate(a.from_date, "from_date") : earliestDate;
      if (fromDate > asOf) return yield* fail("`from_date` must be on or before `as_of`");
      const [nwEnd, nwOpen] = [yield* netWorthDetail(cur, asOf, asOf), yield* netWorthDetail(cur, shiftIso(fromDate, -1), shiftIso(fromDate, -1))];
      const endSum = summarizeNw(nwEnd, a.entity);
      const endAccounts = endSum.accounts.map(({ balance, converted, ...rest }) => ({ ...rest, nativeBalance: balance, convertedBalance: converted }));
      const endAssets = endSum.assets,
        endLiabs = endSum.liabilities,
        endingNetWorth = endSum.total,
        openingNetWorth = summarizeNw(nwOpen, a.entity).total;
      const spanRows = allLedgerRows.filter(({ txn }) => txn.date >= fromDate && txn.date <= asOf);
      const fxRows = spanRows.flatMap(({ entity, txn }) => [
        { currency: txn.currency ?? entity.meta.currency ?? "ILS", date: txn.date },
        { currency: cur, date: txn.date },
      ]);
      const missingMap = new Map<string, MissingFx>();
      for (const m of [...nwEnd.missing, ...nwOpen.missing]) missingMap.set(`${m.currency}|${m.date}`, m);
      const fxConv = makeFxConverter(fxRows.length ? yield* ratesFor(fxRows) : {}, missingMap);
      let netIncome = 0,
        exemptAndCap = 0,
        ownerContrib = 0,
        ownerDrawsAndPersonal = 0,
        uncatNet = 0;
      for (const { entity, txn } of spanRows) {
        const val = fxConv(txn.amount, txn.currency ?? entity.meta.currency ?? "ILS", cur, txn.date),
          grp = group(txn.category),
          plKind = plOf(txn.category);
        if (plKind === "revenue" || plKind === "other" || plKind === "cogs" || plKind === "expense") netIncome += val;
        else if (grp === "exempt" || grp === "capital") exemptAndCap += val;
        else if (grp === "equity") {
          if (val >= 0) ownerContrib += val;
          else ownerDrawsAndPersonal += -val;
        } else if (grp === "personal") ownerDrawsAndPersonal += -val;
        else if (txn.category === "ask") uncatNet += val;
      }
      const confirmedSet = new Set<string>();
      for (const e of selected)
        for (const p of (yield* docOf<{ confirmed?: { out: string; in: string }[] }>(e, "transfers", {})).confirmed ?? []) confirmedSet.add(`${p.out}|${p.in}`);
      const unlinked = (yield* transferSuggestions(a.entity))
        .filter((m) => (m.out.date >= fromDate && m.out.date <= asOf) || (m.in.date >= fromDate && m.in.date <= asOf))
        .map((m) => ({
          outRef: `${m.out.entity}/${m.out.id}`,
          outEntity: m.out.entity,
          outAccount: m.out.account,
          outDate: m.out.date,
          outAmount: r2(m.out.amount),
          outCurrency: m.out.currency,
          inRef: `${m.in.entity}/${m.in.id}`,
          inEntity: m.in.entity,
          inAccount: m.in.account,
          inDate: m.in.date,
          inAmount: r2(m.in.amount),
          inCurrency: m.in.currency,
          crossBorder: m.out.entity !== m.in.entity || m.out.currency !== m.in.currency,
        }));
      const netWorthChange = r2(endingNetWorth - openingNetWorth),
        explainedNetSources = r2(netIncome + exemptAndCap + ownerContrib - ownerDrawsAndPersonal + uncatNet);
      return {
        currency: cur,
        fromDate,
        asOf,
        balancesAsOf: { assets: endAssets, liabilities: endLiabs, netWorth: endingNetWorth, accounts: endAccounts },
        bridge: {
          openingNetWorth,
          endingNetWorth,
          netWorthChange,
          cumulativeNetIncome: r2(netIncome),
          exemptAndCapitalInflows: r2(exemptAndCap),
          ownerContributions: r2(ownerContrib),
          ownerDrawsAndPersonalOutflows: r2(ownerDrawsAndPersonal),
          uncategorizedNet: r2(uncatNet),
          explainedNetSources,
          unexplainedDelta: r2(netWorthChange - explainedNetSources),
        },
        transfers: {
          confirmedCount: confirmedSet.size,
          unlinkedCandidatesCount: unlinked.length,
          unlinkedCrossBorderCount: unlinked.filter((u) => u.crossBorder).length,
          unlinkedCandidates: unlinked.slice(0, 50),
        },
        missingFx: sortMissing(missingMap),
        notes: [
          "Israeli Form 1219 (הצהרת הון) values securities, crypto, real estate, and foreign accounts at historical cost basis (עלות), not unrealized market value — verify tracked asset valuations reflect cost basis.",
          "Obtain official year-end bank, brokerage, pension, and credit-card balance certificates (אישורי יתרה) as of the declaration date.",
          ...(unlinked.length > 0
            ? [
                `${unlinked.length} unlinked transfer candidate(s) detected in [${fromDate}..${asOf}]: confirm or reject them so cross-border wires are not double-counted as income or unexplained equity.`,
              ]
            : []),
          ...(Math.abs(uncatNet) > 0
            ? ["Uncategorized ('ask') transactions exist in the bridge window; classify them to tighten the capital explanation."]
            : []),
        ],
      };
    }),
  { palette: { label: { en: "Capital declaration (1219)", he: "הצהרת הון (1219)" }, icon: "scale" } },
);

const FORM150_OUT = st({
  entity: S,
  entityName: S,
  usTaxStatusLabelHe: S,
  isFirstYearReporting: B,
  instructionItem4Compliant: B,
  readyToTransmit: B,
  schemaFileName: S,
  blockers: arr(st({ code: S, message: S })),
});
const SEC6038A_OUT = st({
  entity: S,
  safeHarborCompliant: B,
  carveOutApplies: B,
  statutoryBasePenaltyUsd: I,
  categoriesCount: I,
  maintainedInCountry: S,
  priorIrsElectionRequired: B,
  usGaapNetProfitUsd: N,
  reconciledIsraeliAttributedProfitIls: N,
  relatedPartyRowCount: I,
  issues: arr(S),
});
const zero_cpa_portal_playbook = readTool(
  "zero_cpa_portal_playbook",
  ["Zero-CPA portal playbook", "אוטופיילוט דיווח עצמי (ללא רו״ח)"],
  "End-to-end Zero-CPA self-filing autopilot for a tax year: exact integer-shekel ITA Form 1301 Full-Online ('הזנת דו\"ח שנתי מלא ליחיד') box-by-box guide (blocking simultaneous Osek Zair + Box 030 and 52% double-haircuts, checking Form 6111 <300k exemption, Annex D 1324 baskets, and required attachments), ITA Online Form 150 5-step Circular 04/2026 JSON wizard + Year-1 Wyoming Articles/Operating Agreement check, Bituach Leumi Form 672 quarterly watchdog (4x/year >=10% rule, Mar 20 / Jun 20 / Sep 20 / Dec 10 alerts, Dec 31 cash cutoff, and ps.btl.gov.il 30s cert guide), year-round ITA self-service actions (Type 44 exit, Directive 01/2025 March 5 check, Form 2216A safety, Oct 25 2026 PCN874 deferral to 2028), third-party bank AML / BoI 451 mortgage worksheet, and IRS 26 CFR § 1.6038A-3(c) 6-category recordkeeping safe-harbor status. Not tax or legal advice.",
  input({ year: YEAR, as_of: optDate("Evaluation date YYYY-MM-DD for BTL Form 672 quarterly alerts & ITA renewals; default today") }),
  {
    ...EY,
    asOf: S,
    bundleEndpoint: S,
    form1301: st({
      onlineDueDate: S,
      mandatoryPortalOptionHe: S,
      forbiddenPortalOptionHe: S,
      portalEntryWarning: S,
      readyToTransmit: B,
      form6111Exempt: B,
      boxes: arr(st({ box: S, screen: S, labelEn: S, valueIls: I, warning: opt(S) })),
      validations: arr(st({ code: S, severity: S, passed: B, message: S })),
      attachments: arr(st({ id: S, titleHe: S, titleEn: S, required: B, ready: B })),
    }),
    form150: arr(FORM150_OUT),
    btlForm672: st({
      currentQuarter: I,
      maxAmendmentsPerYear: I,
      maxAmendmentsPerQuarter: I,
      throttledThisQuarter: B,
      meets10PctThreshold: B,
      canSubmitForm672Now: B,
      recalculatedAnnualBaseFromJan1Ils: N,
      catchUpTotalBeforeDec31Ils: I,
      box030DeductionAtRiskIls: I,
      preCutoffAlertFired: B,
      dec31CashCutoffUrgent: B,
      quarterlyAlertDates: arr(S),
      psBtlExtractionPathHe: S,
    }),
    itaSelfService: st({
      type44ExitRequired: B,
      portalSystemHe: S,
      retiredLegacySystemHe: S,
      targetAssessingOffice: S,
      march5CheckDate: S,
      safeToReduceMekadmot2216A: B,
      recommendedSafeMekadmotRatePct: N,
      vatFilingCadence: S,
      pcn874PostponedUntil: S,
      pcn874MandatoryNow: B,
    }),
    sec6038A: arr(SEC6038A_OUT),
    incomeVerification: st({ dossierReadyForBankAmlAndLandlords: B, boi451MonthlyNetDisposableIls: I, spotSignOffMinutesEstimate: I }),
    disclaimer: S,
  },
  (a, ctx) =>
    Effect.gen(function* () {
      const [selected, allEntities, py, personDoc] = [yield* entityOf(a, ctx), yield* allEntitiesOf(), yield* personYear(a.year), yield* personDocOf()];
      const y = a.year,
        asOf = a.as_of ? yield* isoDate(a.as_of, "as_of") : todayIso(),
        facts = personDoc?.facts ?? {},
        T = il.table(y);
      const ilEnt = packFor(selected.meta, y)?.pack === il ? selected : allEntities.find((e) => packFor(e.meta, y)?.pack === il);
      const ilType = (ilEnt ? packFor(ilEnt.meta, y) : undefined)?.type ?? "osek-patur";
      const ilTxns = ilEnt ? yield* yearTxns(ilEnt, y) : [];
      const ilProf = ilEnt ? ((yield* docOf<Record<string, unknown>>(ilEnt, "profile", {})) as Profile) : {};
      const settings = ilSettings((ilEnt ? yield* filingsOf(ilEnt) : readFilings(null)).settings);
      const formOverrides = ilEnt ? yield* formStrings(ilEnt, y) : {};
      const zairExcluded = py.blocked.length > 0,
        foreignAttr = foreignAttrOf(py.cb);
      const f1301Calc = form1301({
        y,
        txns: ilTxns,
        type: ilType,
        T,
        form: formOverrides,
        profile: ilProf,
        facts,
        zairExcluded,
        ...(foreignAttr ? { foreign: foreignAttr } : {}),
      });
      const usEntities = allEntities.filter((e) => packFor(e.meta, y)?.pack === us || e.meta.kind === "us-llc"),
        fxDates = new Set<string>([`${y}-12-31`]);
      for (const ue of usEntities) for (const t of yield* yearTxns(ue, y)) fxDates.add(t.date);
      const fxUsdToIls = fxOf(fxDates.size ? yield* ratesFor([...fxDates].map((date) => ({ currency: "USD", date }))) : {}, "ILS");
      const form150Out: (typeof FORM150_OUT.Type)[] = [],
        sec6038AOut: (typeof SEC6038A_OUT.Type)[] = [];
      for (const ue of usEntities) {
        const uProf = (yield* docOf<Record<string, unknown>>(ue, "profile", {})) as UsProfile & {
          stateFilingId?: string;
          hasArticlesOfOrganization?: boolean;
          hasSignedOperatingAgreement?: boolean;
        };
        const uTxns = yield* yearTxns(ue, y),
          uPl = pl(uTxns),
          p = packFor(ue.meta, y);
        const manifestTr = p?.pack.manifest.businessTypes.find((b) => b.key === p.type)?.treatment ?? "transparent";
        const formed = formedOf(ue, uProf as Record<string, unknown>),
          hasArticles = uProf.hasArticlesOfOrganization ?? true,
          hasSignedOa = Boolean(uProf.hasSignedOperatingAgreement);
        const rep150 = buildForm150(
          {
            entity: ue.id,
            entityName: uProf.legalName ?? ue.meta.name ?? ue.id,
            ein: uProf.ein ?? "",
            country: "US",
            type: p?.type ?? "llc-disregarded",
            formationDate: formed,
            ilTreatment: ilTreatmentFor(facts, ue.id, y, manifestTr),
            currency: ue.meta.currency ?? "USD",
            revenue: uPl.revenue,
            expenses: uPl.cogs + uPl.opex,
            lines: plLines(uTxns),
            profession: "software",
          },
          { id: String(ilProf.id ?? uProf.ownerTin ?? ""), name: String(uProf.ownerLegalName ?? uProf.owner ?? ""), residence: "il" },
          y,
          fxUsdToIls,
        );
        const online150 = serializeOnlineForm150({
          report: rep150,
          stateRegistryFilingId: uProf.stateFilingId,
          hasArticlesOfOrganizationPdf: hasArticles,
          hasSignedOperatingAgreementPdf: hasSignedOa,
        });
        form150Out.push({
          entity: ue.id,
          entityName: rep150.entity.name,
          usTaxStatusLabelHe: online150.usTaxStatusLabelHe,
          isFirstYearReporting: online150.isFirstYearReporting,
          instructionItem4Compliant: online150.instructionItem4Compliant,
          readyToTransmit: online150.readyToTransmit,
          schemaFileName: online150.schemaFileName,
          blockers: online150.blockers.map(({ code, message }) => ({ code, message })),
        });
        const rechar = uTxns.length
          ? recharacterizeForeignExpenses(uTxns, il.deductions?.rules ?? [], fxUsdToIls, { currency: "USD", year: y })
          : { disallowedExpensesIls: 0 };
        const f5472Doc = yield* docOf<Form5472Doc>(ue, "form5472", {});
        const s6038 = buildSec6038ASafeHarborPack({
          taxYear: y,
          profile: {
            ...uProf,
            legalName: uProf.legalName ?? ue.meta.name ?? ue.id,
            formed,
            hasArticlesOfOrganization: hasArticles,
            hasSignedOperatingAgreement: hasSignedOa,
          },
          ledgerTxns: uTxns,
          relatedPartyTxns: events5472(f5472Doc, y),
          relatedParties: f5472Doc.relatedParties,
          fxUsdToIls,
          foreignTaxCrossRef: { israeliDisallowedExpensesIls: rechar.disallowedExpensesIls, domesticIsraeliNetProfitIls: Number(f1301Calc.fields["150"] ?? 0) },
        });
        sec6038AOut.push({
          entity: ue.id,
          safeHarborCompliant: s6038.safeHarborCompliant,
          carveOutApplies: s6038.carveOutTrap.fullSec6038A3RecordkeepingRequired,
          statutoryBasePenaltyUsd: Math.trunc(s6038.carveOutTrap.statutoryBasePenaltyUsd),
          categoriesCount: s6038.categories.length,
          maintainedInCountry: s6038.nonUsMaintenance.maintainedInCountry,
          priorIrsElectionRequired: s6038.nonUsMaintenance.priorIrsElectionRequired,
          usGaapNetProfitUsd: r2(s6038.materialPnlReconciliation.usGaapNetProfitUsd),
          reconciledIsraeliAttributedProfitIls: r2(s6038.materialPnlReconciliation.reconciledIsraeliAttributedProfitIls),
          relatedPartyRowCount: s6038.relatedPartyTotals.rowCount,
          issues: [...s6038.issues],
        });
      }
      const domTurnover = bizTurnover(ilTxns);
      const f1301Guide = buildForm1301PortalGuide({
        taxYear: y,
        form1301Result: f1301Calc,
        rates: T,
        grossTurnoverExclVatIls: domTurnover,
        grossTurnoverInclVatIls: domTurnover,
        zairStatutorilyBlocked: zairExcluded,
        attachmentsStatus: {
          hasForeignHoldingsForm150: form150Out.length > 0,
          form150Ready: form150Out.every((x) => x.readyToTransmit),
          refundBankAccountVerified: true,
        },
      });
      const btl672 = evaluateBtl672Schedule({
        taxYear: y,
        asOfDate: asOf,
        declaredAnnualBaseIls: (settings.blMonthlyIncome ?? T.blMinMonthly ?? 3442) * 12,
        projectedAnnualProfitIls: Number(f1301Calc.fields["150"] ?? 0) + (foreignAttr?.income ?? 0),
        rates: T,
        osekZair: ilType === "osek-zair" && !zairExcluded,
      });
      const itaActions = buildItaSelfServiceActions({
        taxYear: y,
        asOfDate: asOf,
        incomeTaxFileType: ilType === "osek-zair" ? 44 : 52,
        hasForeignLlc: usEntities.length > 0,
        vatStatus: ilType === "osek-murshe" || settings.vatStatus === "murshe" ? "osek-murshe" : "osek-patur",
        osekPaturCeilingIls: T.zairCeiling ?? 122_833,
        annualTurnoverExclVatIls: domTurnover,
        currentMekadmotRatePct: settings.taxAdvanceRatePct,
        projectedFinalAnnualTaxIls: Math.max(0, f1301Calc.due),
      });
      const dossier = buildIncomeVerificationDossier({
        taxpayerNameEn: [ilProf.first, ilProf.last].filter(Boolean).join(" ") || "Taxpayer",
        israeliId: String(ilProf.id ?? "000000000"),
        vatStatus: itaActions.vatAndPcn874Playbook.vatStatus,
        priorAssessmentSection00: { taxYear: y - 1, taxableIncomeIls: 21_428, finalTaxIls: 0 },
        hasBtlStatusAndAnnualCert: true,
        hasVatAnnualReceiptOrReturns: true,
        interimPeriod: {
          fromDate: `${y}-01-01`,
          toDate: asOf.startsWith(`${y}-`) ? asOf : `${y}-12-31`,
          monthsCovered: asOf.startsWith(`${y}-`) ? Math.max(1, +asOf.slice(5, 7)) : 12,
          domesticGrossTurnoverExclVatIls: domTurnover,
          foreignTransparentGrossRevenueIls: foreignAttr?.income ?? 0,
          deductibleOperatingExpensesIls: Math.max(0, domTurnover - Number(f1301Calc.fields["150"] ?? 0)),
          estimatedBtlAndHealthIls: btl672.retroactiveRecalculation.expectedAnnualTotalDuesIls,
          estimatedIncomeTaxAfterCreditsIls: Math.max(0, f1301Calc.due),
        },
      });
      return {
        entity: selected.id,
        year: y,
        asOf,
        bundleEndpoint: `/api/zero-cpa-bundle?e=${selected.id}&year=${y}`,
        form1301: {
          onlineDueDate: f1301Guide.onlineDueDate,
          mandatoryPortalOptionHe: f1301Guide.mandatoryPortalOptionHe,
          forbiddenPortalOptionHe: f1301Guide.forbiddenPortalOptionHe,
          portalEntryWarning: f1301Guide.portalEntryWarning,
          readyToTransmit: f1301Guide.readyToTransmit,
          form6111Exempt: f1301Guide.annexA1320.form6111Exempt,
          boxes: f1301Guide.boxes.map(({ box, screen, labelEn, valueIls, warning }) => ({
            box,
            screen,
            labelEn,
            valueIls: Math.trunc(valueIls),
            warning: warning ?? null,
          })),
          validations: f1301Guide.validations.map(({ code, severity, passed, message }) => ({ code, severity, passed, message })),
          attachments: f1301Guide.attachments.map(({ id, titleHe, titleEn, required, ready }) => ({ id, titleHe, titleEn, required, ready })),
        },
        form150: form150Out,
        btlForm672: {
          currentQuarter: Math.trunc(btl672.currentQuarter),
          maxAmendmentsPerYear: Math.trunc(btl672.maxAmendmentsPerYear),
          maxAmendmentsPerQuarter: Math.trunc(btl672.maxAmendmentsPerQuarter),
          throttledThisQuarter: btl672.throttledThisQuarter,
          meets10PctThreshold: btl672.meets10PctThreshold,
          canSubmitForm672Now: btl672.canSubmitForm672Now,
          recalculatedAnnualBaseFromJan1Ils: r2(btl672.recalculatedAnnualBaseFromJan1Ils),
          catchUpTotalBeforeDec31Ils: Math.trunc(btl672.retroactiveRecalculation.catchUpTotalBeforeDec31Ils),
          box030DeductionAtRiskIls: Math.trunc(btl672.retroactiveRecalculation.box030DeductionAtRiskIls),
          preCutoffAlertFired: btl672.preCutoffAlertFired,
          dec31CashCutoffUrgent: btl672.dec31CashCutoffUrgent,
          quarterlyAlertDates: btl672.quarterlySchedule.map((q) => q.alertDate),
          psBtlExtractionPathHe: btl672.annualCertificateExtractionGuide.navigationPathHe,
        },
        itaSelfService: {
          type44ExitRequired: itaActions.type44ExitGuide.actionRequired,
          portalSystemHe: itaActions.type44ExitGuide.portalSystemHe,
          retiredLegacySystemHe: itaActions.type44ExitGuide.retiredLegacySystemHe,
          targetAssessingOffice: itaActions.type44ExitGuide.targetAssessingOffice,
          march5CheckDate: itaActions.march5WithholdingRenewalCheck.preCheckDate,
          safeToReduceMekadmot2216A: itaActions.form2216AMekadmotSafety.safeToReduce,
          recommendedSafeMekadmotRatePct: r2(itaActions.form2216AMekadmotSafety.recommendedSafeRatePct),
          vatFilingCadence: itaActions.vatAndPcn874Playbook.filingCadence,
          pcn874PostponedUntil: itaActions.vatAndPcn874Playbook.pcn874Deferral.postponedUntil,
          pcn874MandatoryNow: itaActions.vatAndPcn874Playbook.pcn874Deferral.pcn874MandatoryNow,
        },
        sec6038A: sec6038AOut,
        incomeVerification: {
          dossierReadyForBankAmlAndLandlords: dossier.dossierReadyForBankAmlAndLandlords,
          boi451MonthlyNetDisposableIls: Math.trunc(dossier.mortgageWorksheet.monthlyAverageNetDisposableIncomeIls),
          spotSignOffMinutesEstimate: Math.trunc(dossier.mortgageWorksheet.spotSignOffMinutesEstimate),
        },
        disclaimer: "Deterministic statutory Zero-CPA self-filing playbook generated from your local OpenBooks ledger; not formal tax or legal advice.",
      };
    }),
  { palette: { label: { en: "Zero-CPA portal playbook", he: "אוטופיילוט דיווח עצמי (ללא רו״ח)" }, icon: "check" } },
);

const trace_payout_lineage = readTool(
  "trace_payout_lineage",
  ["Cross-rail payout provenance", "שרשרת מקור תשלומים בין-בנקאית"],
  "Trace end-to-end cross-rail payout provenance across all entities (Polar.sh MoR / Stripe / ASCAP / Too Lost / Bandcamp -> Mercury -> Wise -> Israeli Bank), assigning Tier 1/2/3 confidence (15-digit NACHA ACH traceId, SWIFT UETR, payoutId, Wise P.../TRANSFER-..., or OB-... token), decomposing hidden FX/wire drag, and generating copyable OB-YYMMDD-XXXX correlation tokens.",
  input({ year: OPT_YEAR }),
  {
    year: opt(I),
    journeyCount: I,
    tier3Count: I,
    tier2Count: I,
    tier1Count: I,
    journeys: arr(
      st({
        id: S,
        originAccount: S,
        destinationAccount: S,
        startDate: S,
        endDate: S,
        originCurrency: S,
        destinationCurrency: S,
        originAmount: N,
        landedAmount: N,
        totalImpliedLeakageInDest: N,
        retentionPct: N,
        missingFx: Schema.optionalKey(B),
        minTier: I,
        maxTier: I,
        suggestedMemoToken: S,
        legs: arr(
          st({
            outRef: S,
            inRef: S,
            outAccount: S,
            inAccount: S,
            outDate: S,
            inDate: S,
            outAmount: N,
            outCurrency: S,
            inAmount: N,
            inCurrency: S,
            impliedFeeInTarget: N,
            tier: I,
            matchedBy: S,
          }),
        ),
      }),
    ),
  },
  (a) =>
    Effect.gen(function* () {
      const rows: TransferRow[] = [],
        decided: TransfersDoc[] = [],
        fxPairs: MissingFx[] = [];
      for (const e of yield* allEntitiesOf()) {
        decided.push(yield* docOf<TransfersDoc>(e, "transfers", {}));
        const base = e.meta.currency ?? "ILS";
        for (const t of a.year !== undefined ? yield* yearTxns(e, a.year) : yield* ledgerOf(e)) {
          const row = toTransferRow(e.id, t, base);
          fxPairs.push({ currency: row.currency, date: row.date });
          rows.push(row);
        }
      }
      const rateTable = fxPairs.length ? yield* ratesFor(fxPairs) : {};
      const journeys = traceCrossRailProvenance(rows, decided, { convert: (amt, from, to, date) => convertFx(rateTable, amt, from, to, date) });
      return {
        year: a.year ?? null,
        journeyCount: journeys.length,
        tier3Count: journeys.filter((j) => j.minTier === 3).length,
        tier2Count: journeys.filter((j) => j.minTier === 2).length,
        tier1Count: journeys.filter((j) => j.minTier === 1).length,
        journeys,
      };
    }),
  { palette: { label: { en: "Trace payout provenance", he: "מעקב שרשרת תשלומים" }, icon: "link" } },
);

export const tools: readonly Tool[] = [
  list_entities,
  list_transactions,
  get_transaction,
  profit_and_loss,
  balances,
  net_worth,
  chart_of_accounts,
  classify,
  list_rules,
  set_rules,
  suggest_category,
  add_journal_entry,
  list_invoices,
  create_invoice,
  list_bills,
  draft_bill,
  aging_report,
  tax_summary,
  us_tax_form,
  us_tax_estimate,
  prepare_1099s,
  deduction_summary,
  suggest_tax_tags,
  apply_tax_tag,
  split_transaction,
  bank_status,
  bank_sync,
  audit_log,
  recurring,
  law_sources,
  cross_border_tax_audit,
  tax_reserve_summary,
  capital_declaration_summary,
  zero_cpa_portal_playbook,
  trace_payout_lineage,
  ...actionTools({ entityOf, ledgerOf, docOf, input }),
  ...filingTools({ entityOf, ledgerOf, docOf, dedCtx, packFor, holdingsOf, home: homeOf, input, label }),
];
export { UI_URI };
export const toolByName = (name: string): Tool | undefined => tools.find((t) => t.name === name);

/**
 * One tool, in-process (mcp_server.run_tool): decode the arguments, then run it. A tool with a confirmation rule fails NeedsConfirm
 * unless the caller already has the user's yes (`ctx.confirmed`: the AI's Approve, a ⌘K click) or the args carry `confirm: true`.
 */
export const runTool = (name: string, args: unknown, ctx: ToolCtx & { confirmed?: boolean }) =>
  Effect.gen(function* () {
    const t = toolByName(name);
    if (!t) return yield* new ToolError({ message: `Unknown tool: ${name}` });
    const a = yield* decodeArgs(t, args);
    if (t.confirm && !ctx.confirmed && (a as { confirm?: boolean }).confirm !== true) {
      const q = yield* t.confirm(a, ctx);
      if (q) return yield* new NeedsConfirm({ message: q });
    }
    return (yield* withActor(t.run(a, ctx), ctx)) as unknown;
  });
/** Writes a tool makes are the caller's in the audit log: ⌘K is the user at the screen. */
export const withActor = <A, E, R>(eff: Effect.Effect<A, E, R>, ctx: Pick<ToolCtx, "via">) =>
  Effect.provideService(eff, Actor, (ctx.via === "palette" ? "ui" : ctx.via) satisfies ActorKind);
/** The tools as a model sees them: `entity` and `confirm` are filled in by the app, not the model. */
export function aiTools(): { name: string; description: string; input_schema: Record<string, unknown> }[] {
  return tools.map((t) => {
    const s = structuredClone(inputJsonSchema(t)) as { properties?: Record<string, unknown>; required?: string[] };
    for (const k of ["entity", "confirm"]) delete s.properties?.[k];
    return { name: t.name, description: t.description, input_schema: s };
  });
}
/** What ⌘K needs: every tool's name and kind, and the palette label/icon of those meant for it. */
export const paletteTools = () => tools.map((t) => ({ name: t.name, kind: t.kind, ...(t.palette ? { palette: t.palette } : {}) }));
