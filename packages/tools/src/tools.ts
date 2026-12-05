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
  type DeductionInput,
  type RuleOverrides,
  type Trip,
  convert as convertFx,
  dueInYear,
  evaluateMoneySauce,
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
import type { CrossBorder, EntityYear, Facts, FxFn, ResidenceTreatment } from "@openbooks/core";
import {
  buildSec6038ASafeHarborPack,
  prepare1099s,
  us,
  usDeadlines,
  usReturn,
  usTrack,
  validate5472,
  type IrsTxn,
  type Part5472Treatment,
  type PartVIIAnswers,
  type RelatedParty5472,
  type UsInputs,
  type UsProfile,
  type UsTable,
  type Vendor1099,
} from "@openbooks/country-us";
import { Rule, RuleInput, type AssetAccount, type DeductionRule, type EntityMeta, type SplitsDoc, type TagsDoc, type Txn } from "@openbooks/schema";
import { Effect, Schema } from "effect";
import { filingTools } from "./filings.ts";
import { listLawSources } from "./laws.ts";
import { netWorthDetail, ratesFor, transferSuggestions } from "./money.ts";
import { decodeArgs, defineTool, inputJsonSchema, type Needs, NeedsConfirm, type Tool, type ToolCtx, ToolError } from "./registry.ts";

const fail = (message: string) => Effect.fail(new ToolError({ message }));
const repr = (v: unknown) => (typeof v === "string" ? `'${v.replace(/\\/g, "\\\\").replace(/'/g, "\\'")}'` : String(v)); // Python !r for a str
/** round(n + 0, 2) or 0.0: Python rounding, no -0. */
export const r2 = (n: number) => pyRound(n + 0, 2) || 0;
const sum = (xs: readonly number[]) => xs.reduce((a, b) => a + b, 0);
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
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
  c === "ask" && allowAsk
    ? Effect.succeed(c)
    : CATEGORY.test(c)
      ? Effect.succeed(c)
      : fail(
          `category must be "type:name" with type in ${ACCOUNT_TYPES.join(", ")} and name in lowercase letters, digits and dashes (e.g. expense:software)${allowAsk ? ' or "ask"' : ""}; got ${repr(c)}`,
        );

// ---------- entity and ledger helpers ----------
type Entity = { id: string; meta: EntityMeta };
/** The entity a call works on: the app's (ctx) or args.entity, else the first one. */
export const entityOf = (args: { entity?: string | undefined }, ctx: Pick<ToolCtx, "entity">) =>
  Effect.gen(function* () {
    const es = yield* Books.use((b) => b.entities);
    const eid = ctx.entity || args.entity;
    if (!eid) {
      const first = es[0];
      if (!first) return yield* fail("No entities yet: create one in the app first");
      return entityOf$(first);
    }
    const m = es.find((x) => x.id === eid);
    if (!m) return yield* fail(`Unknown entity ${repr(eid)}; see list_entities`);
    return entityOf$(m);
  });
const entityOf$ = ({ id, ...meta }: { id: string } & EntityMeta): Entity => ({ id, meta });

const gone = (e: string) => () => new ToolError({ message: `Unknown entity ${repr(e)}; see list_entities` });
const ledgerOf = (e: Entity) => Books.use((b) => b.ledger(e.id)).pipe(Effect.mapError(gone(e.id)));
const docOf = <A>(e: Entity, name: string, fallback: A) => Books.use((b) => b.doc(e.id, name, fallback)).pipe(Effect.mapError(gone(e.id)));
/** A write's failure for the client: the close date's own message, else unknown entity. */
const refused = (e: Entity) => (x: { readonly _tag: string; readonly message?: string }) =>
  x._tag === "ClosedPeriod" || x._tag === "BadInput" ? new ToolError({ message: x.message! }) : gone(e.id)();
const putDoc = (e: Entity, name: string, value: unknown) => Books.use((b) => b.putDoc(e.id, name, value)).pipe(Effect.mapError(refused(e)));
const rulesOf = (e: Entity) => Books.use((b) => b.rules(e.id)).pipe(Effect.mapError(gone(e.id)));
const setRules = (e: Entity, rs: readonly RuleInput[]) => Books.use((b) => b.setRules(e.id, rs)).pipe(Effect.mapError(refused(e)));
const checksOf = (e: Entity) => Books.use((b) => b.checks(e.id)).pipe(Effect.mapError(gone(e.id)));

const slim = (t: Txn) => ({ ...t, amount: r2(t.amount), categoryLabel: label(t.category) });

/** Cash-basis P&L in mcp_server.py's shape: expenses positive; transfers, equity, personal, own and exempt money left out. */
export function pl(ts: readonly Txn[]) {
  const of = (k: string) => sum(ts.filter((t) => plOf(t.category) === k).map((t) => t.amount));
  const revenue = of("revenue"),
    cogs = -of("cogs"),
    opex = -of("expense"),
    other = of("other"),
    uncat = of("ask");
  const gross = revenue - cogs,
    operating = gross - opex;
  const raw = { revenue, cogs, gross, opex, operating, other, uncategorized: uncat, net: operating + other + uncat };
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

const isoDate = (s: string, field: string) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  const d = m ? new Date(Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!)) : null;
  return d && +m![1]! >= 1 && d.getUTCMonth() === +m![2]! - 1 && d.getUTCDate() === +m![3]! ? Effect.succeed(s) : fail(`${field} must be a date YYYY-MM-DD`);
};
const addDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

// ---------- schemas (mcp_server.py's JSON Schema fragments) ----------
const pattern = (re: RegExp, description?: string) => {
  const s = Schema.String.check(Schema.isPattern(re));
  return description ? s.annotate({ description }) : s;
};
const ENTITY = { entity: Schema.optionalKey(pattern(/^[a-z0-9-]+$/u, "Entity id from list_entities. Default: the first entity.")) };
const PERIOD_RE = /^\d{4}-(0[1-9]|1[0-2])(-(0[1-9]|[12]\d|3[01]))?$/u;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/u;
/** A ledger row id: a stored transaction's (letters, digits, dashes), or one line of a split (`<id>~1`). */
const ID = pattern(/^[A-Za-z0-9-]{1,64}(~\d{1,3})?$/u);
const CAT_DESC = 'Ledger account "type:name", e.g. expense:software (see chart_of_accounts).';
const CONFIRM = Schema.optionalKey(
  Schema.Boolean.annotate({
    description:
      "Set true only after the user agreed to this change. Not needed (and ignored) when the client supports elicitation: the server asks the user itself.",
  }),
);
const FROM = Schema.optionalKey(pattern(PERIOD_RE, "Start, inclusive: YYYY-MM or YYYY-MM-DD"));
const TO = Schema.optionalKey(pattern(PERIOD_RE, "End, inclusive: YYYY-MM or YYYY-MM-DD"));
export const input = <F extends Schema.Struct.Fields>(fields: F) => Schema.Struct({ ...fields, ...ENTITY });

// outputs (mcp_server.py OUT): every listed property required unless noted; nullable = Python opt()
const S = Schema.String,
  N = Schema.Number,
  I = Schema.Int,
  B = Schema.Boolean;
const opt = <T extends Schema.Top>(s: T) => Schema.NullOr(s);
const CUR = { currency: opt(S) };
const TXN = Schema.Struct({ id: S, date: S, amount: N, desc: S, account: S, source: S, category: S, categoryLabel: S, why: S });
const PLT = { revenue: N, cogs: N, gross: N, opex: N, operating: N, other: N, uncategorized: N, net: N };
const RULES = Schema.Array(RuleInput);
const CONN = Schema.Struct({
  provider: S,
  type: Schema.optionalKey(S),
  connected: B,
  lastSync: Schema.optionalKey(opt(S)),
  lastError: Schema.optionalKey(opt(S)),
  file: Schema.optionalKey(opt(S)),
});

// ---------- tools ----------
const UI_URI = "ui://openbooks/pnl";

const list_entities = defineTool({
  name: "list_entities",
  title: { en: "List entities", he: "רשימת עסקים" },
  description: "List the businesses (entities) in these books: id, name, kind (us-llc, il-osek-zair, ...) and currency.",
  kind: "read",
  input: input({}),
  output: Schema.Struct({
    entities: Schema.Array(Schema.Struct({ id: S, name: opt(S), short: opt(S), kind: opt(S), currency: opt(S), flag: opt(S) })),
  }),
  run: () =>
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
});

const list_transactions = defineTool({
  name: "list_transactions",
  title: { en: "List transactions", he: "רשימת תנועות" },
  description:
    'List ledger transactions, newest first, with their ledger account (category; "ask" = uncategorized) and why it was assigned (manual, the matching rule text, or journal). Amounts: positive = money in.',
  kind: "read",
  input: input({
    from: FROM,
    to: TO,
    account: Schema.optionalKey(S.annotate({ description: "Bank/card account name exactly as in transactions (e.g. from balances)" })),
    category: Schema.optionalKey(S.annotate({ description: 'Ledger account "type:name", or just a type (e.g. expense) for all its accounts' })),
    uncategorized: Schema.optionalKey(B.annotate({ description: 'Only transactions that need review (category "ask")' })),
    search: Schema.optionalKey(
      S.check(Schema.isMaxLength(200)).annotate({ description: "Case-insensitive text in description, memo, bank category, account or category" }),
    ),
    limit: Schema.optionalKey(I.check(Schema.isBetween({ minimum: 1, maximum: 500 })).annotate({ default: 50 })),
    offset: Schema.optionalKey(I.check(Schema.isGreaterThanOrEqualTo(0)).annotate({ default: 0 })),
  }),
  output: Schema.Struct({ ...CUR, total: I, offset: I, limit: I, sum: N, transactions: Schema.Array(TXN) }),
  run: (a, ctx) =>
    Effect.gen(function* () {
      const e = yield* entityOf(a, ctx);
      const q = (a.search ?? "").toLowerCase(),
        cat = a.category;
      const ts = (yield* ledgerOf(e)).filter(
        (t) =>
          inRange(t.date, a.from, a.to) &&
          (!a.account || t.account === a.account) &&
          (!cat || t.category === cat || (!cat.includes(":") && group(t.category) === cat)) &&
          (!a.uncategorized || t.category === "ask") &&
          (!q || `${t.desc} ${t.memo ?? ""} ${t.mcat ?? ""} ${t.account} ${t.category}`.toLowerCase().includes(q)),
      );
      ts.reverse(); // newest first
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
});

const get_transaction = defineTool({
  name: "get_transaction",
  title: { en: "Get transaction", he: "פרטי תנועה" },
  description: "One transaction with everything known about it, including source statement file/page and attached receipt file names.",
  kind: "read",
  input: input({ id: ID }),
  output: Schema.Struct({ ...CUR, transaction: TXN, attachments: Schema.Array(S) }),
  run: (a, ctx) =>
    Effect.gen(function* () {
      const e = yield* entityOf(a, ctx);
      const t = yield* findTxn(e, a.id, yield* ledgerOf(e));
      const home = yield* Books.use((b) => Effect.succeed(b.home));
      let attachments: string[] = [];
      try {
        attachments = readdirSync(join(home, e.id, "attachments", t.id)).sort();
      } catch {
        /* none */
      }
      return { currency: e.meta.currency ?? null, transaction: slim(t), attachments };
    }),
});

const profit_and_loss = defineTool({
  name: "profit_and_loss",
  title: { en: "Profit and loss", he: "רווח והפסד" },
  description:
    "Cash-basis profit and loss: revenue, cost of revenue, gross profit, operating expenses, operating income, other income, uncategorized, net. Transfers, owner equity, personal, own-money and exempt transactions are excluded. Expenses are positive numbers. Clients with MCP Apps show a monthly chart (best with group_by month).",
  kind: "read",
  input: input({
    from: FROM,
    to: TO,
    group_by: Schema.optionalKey(
      Schema.Literals(["account", "month"]).annotate({ default: "account", description: "Lines per ledger account, or a P&L per month" }),
    ),
  }),
  output: Schema.Struct({
    entity: S,
    ...CUR,
    from: opt(S),
    to: opt(S),
    basis: S,
    total: Schema.Struct(PLT),
    months: Schema.optionalKey(Schema.Array(Schema.Struct({ month: S, ...PLT }))),
    lines: Schema.optionalKey(Schema.Record(S, Schema.Array(Schema.Struct({ account: S, label: S, amount: N, count: I })))),
  }),
  meta: { ui: { resourceUri: UI_URI } }, // MCP Apps: hosts render ui://openbooks/pnl with this tool's result
  run: (a, ctx) =>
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
});

const balances = defineTool({
  name: "balances",
  title: { en: "Balances", he: "יתרות" },
  description: "Balance of every bank and card account at the end of a day (cash total excludes credit cards).",
  kind: "read",
  input: input({ date: Schema.optionalKey(pattern(DATE_RE, "YYYY-MM-DD, default today")) }),
  output: Schema.Struct({ ...CUR, date: S, balances: Schema.Record(S, N), cash: N, cards: N }),
  run: (a, ctx) =>
    Effect.gen(function* () {
      const e = yield* entityOf(a, ctx);
      const d = a.date || today();
      const b = yield* balancesAt(e, d);
      const ks = Object.keys(b);
      return {
        currency: e.meta.currency ?? null,
        date: d,
        balances: b,
        cash: r2(sum(ks.filter((k) => !isCard(k)).map((k) => b[k]!))),
        cards: r2(sum(ks.filter((k) => isCard(k)).map((k) => b[k]!))),
      };
    }),
});

const net_worth = defineTool({
  name: "net_worth",
  title: { en: "Net worth", he: "שווי נקי" },
  description:
    "Net worth across every entity's bank and card accounts at the end of a day, converted to one currency at the Bank of Israel representative rate of that day (cross rates via ILS). Each account with its own currency and balance; cards are liabilities. Rates missing for a currency and day are listed, never guessed (that account counts 0 in the total).",
  kind: "read",
  input: Schema.Struct({
    currency: Schema.optionalKey(pattern(/^[A-Z]{3}$/u, "ISO 4217, default ILS")),
    date: Schema.optionalKey(pattern(DATE_RE, "YYYY-MM-DD, default today")),
    entity: Schema.optionalKey(pattern(/^[a-z0-9-]+$/u, "Only this entity's accounts. Default: every entity.")),
  }),
  output: Schema.Struct({
    currency: S,
    date: S,
    total: N,
    assets: N,
    liabilities: N,
    accounts: Schema.Array(Schema.Struct({ entity: S, account: S, currency: S, liability: Schema.Boolean, balance: N, converted: N })),
    missing: Schema.Array(Schema.Struct({ currency: S, date: S })),
  }),
  run: (a: { currency?: string; date?: string; entity?: string }) =>
    Effect.gen(function* () {
      const cur = a.currency ?? "ILS",
        d = a.date ?? today();
      const nw = yield* netWorthDetail(cur, d, d);
      const accounts = nw.series
        .filter((s) => !a.entity || s.entity === a.entity)
        .map((s) => ({
          entity: s.entity,
          account: s.account,
          currency: s.currency,
          liability: s.liability,
          balance: r2(s.native[0] ?? 0),
          converted: s.values[0] ?? 0,
        }));
      const assets = r2(sum(accounts.filter((x) => x.converted > 0).map((x) => x.converted))),
        liabilities = r2(-sum(accounts.filter((x) => x.converted < 0).map((x) => x.converted)));
      return { currency: cur, date: d, total: r2(assets - liabilities), assets, liabilities, accounts, missing: nw.missing };
    }),
});

const recurring = defineTool({
  name: "recurring",
  title: { en: "Recurring payments", he: "תשלומים קבועים" },
  description:
    "Subscriptions, bills and recurring income: counterparties paid or paying on a steady cadence (weekly, biweekly, monthly, quarterly, yearly; at least 3 times, amounts within 35%). Amounts negative = money out. priceChange is a step in the amount after at least two payments at the old price. Series the user hid in the app are left out unless includeDismissed.",
  kind: "read",
  input: input({ includeDismissed: Schema.optionalKey(Schema.Boolean) }),
  output: Schema.Struct({
    ...CUR,
    recurring: Schema.Array(
      Schema.Struct({
        payer: S,
        account: S,
        accountLabel: S,
        cadence: S,
        amount: N,
        perMonth: N,
        count: I,
        last: S,
        next: S,
        dismissed: Schema.Boolean,
        priceChange: opt(Schema.Struct({ from: N, to: N, date: S })),
      }),
    ),
    monthlyOut: N,
    monthlyIn: N,
  }),
  run: (a, ctx) =>
    Effect.gen(function* () {
      const e = yield* entityOf(a, ctx);
      const hidden = yield* docOf<Record<string, boolean>>(e, "recurring-dismissed", {});
      const rs = detectRecurring(yield* ledgerOf(e), today())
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
});

const chart_of_accounts = defineTool({
  name: "chart_of_accounts",
  title: { en: "Chart of accounts", he: "מבנה החשבונות" },
  description:
    "The account types (with where they land in the P&L) and every ledger account in use or suggested for this kind of entity, with ledger codes, labels (as renamed in the chart) and transaction counts.",
  kind: "read",
  input: input({}),
  output: Schema.Struct({
    types: Schema.Array(Schema.Struct({ type: S, label: S, pl: opt(S) })),
    accounts: Schema.Array(Schema.Struct({ account: S, code: I, label: S, type: S, pl: opt(S), transactions: I })),
    uncategorized: I,
  }),
  run: (a, ctx) =>
    Effect.gen(function* () {
      const e = yield* entityOf(a, ctx);
      const n = new Map<string, number>();
      for (const t of yield* ledgerOf(e)) n.set(t.category, (n.get(t.category) ?? 0) + 1);
      const coa = yield* docOf<Coa>(e, "coa", {});
      const order = Object.keys(TYPE_LABELS);
      const used = [
        ...(BASE[e.meta.kind ?? ""] ?? []),
        ...n.keys(),
        ...(yield* rulesOf(e)).map(normalizeRule).flatMap((r) => (r.then.account ? [r.then.account] : [])),
        ...Object.keys(coa).filter((c) => ACCOUNT_TYPES.includes(group(c))),
      ];
      const stable = [...new Set(used.filter((c) => c !== "ask"))];
      const codes = new Map(chartOfAccounts(stable, [], coa).map((r) => [r.id, r.code])); // bank accounts sit in other blocks: no effect on these codes
      const name = (c: string) => coa[c]?.name || label(c);
      const rank = (c: string) => (order.includes(group(c)) ? order.indexOf(group(c)) : 99);
      const cats = stable.toSorted((x, y) => rank(x) - rank(y) || (label(x) < label(y) ? -1 : label(x) > label(y) ? 1 : 0));
      return {
        types: Object.entries(TYPE_LABELS).map(([type, l]) => ({ type, label: l, pl: TYPES[type] ?? null })),
        accounts: cats.map((c) => ({ account: c, code: codes.get(c)!, label: name(c), type: group(c), pl: plOf(c), transactions: n.get(c) ?? 0 })),
        uncategorized: n.get("ask") ?? 0,
      };
    }),
});

const classify = defineTool({
  name: "classify",
  title: { en: "Classify", he: "סיווג תנועות" },
  description:
    'WRITES: give transactions a ledger account. Without `rule`, saves one-off manual overrides. With `rule`, saves the rule "description contains <rule> → category" at the top of the rules (first match wins) and clears overrides on these ids. Returns the updated transactions. More than 20 ids needs the user\'s confirmation (see `confirm`).',
  kind: "write",
  annotations: { destructive: true, idempotent: false }, // overwrites categories; with `rule`, a repeat call adds the rule again
  input: input({
    ids: Schema.Array(ID).check(Schema.isBetweenLength(1, 500)),
    category: S.annotate({ description: `${CAT_DESC} "ask" resets to uncategorized (no rule).` }),
    rule: Schema.optionalKey(S.check(Schema.isBetweenLength(1, 200)).annotate({ description: "Text the description/memo/[bank category] must contain" })),
    confirm: CONFIRM,
  }),
  output: Schema.Struct({ transactions: Schema.Array(TXN), ruleMatches: Schema.optionalKey(I) }),
  confirm: (a) =>
    Effect.succeed(a.ids.length > 20 ? `Set ${a.category} on ${a.ids.length} transactions${a.rule ? ` and add the rule ${repr(a.rule)}` : ""}?` : null),
  run: (a, ctx) =>
    Effect.gen(function* () {
      const e = yield* entityOf(a, ctx);
      const cat = yield* checkCategory(a.category, !a.rule);
      const ts = yield* ledgerOf(e);
      for (const i of a.ids) {
        const t = yield* findTxn(e, i, ts);
        if (t.source === "journal") return yield* fail(`${i} is a journal line: change the journal entry instead`);
        if (t.why === "split") return yield* fail(`${i} is part of a split transaction: change it with split_transaction`);
      }
      const rule = (a.rule ?? "").replaceAll(",", " ").trim() || undefined;
      yield* Books.use((b) => b.classify(e.id, a.ids, cat, rule)).pipe(Effect.mapError(refused(e)));
      const after = yield* ledgerOf(e),
        ids = new Set(a.ids);
      const out: { transactions: ReturnType<typeof slim>[]; ruleMatches?: number } = { transactions: after.filter((t) => ids.has(t.id)).map(slim) };
      if (rule) out.ruleMatches = after.filter((t) => t.why === rule).length;
      return out;
    }),
});

const RULE_NOTE =
  'A rule holds when all its conditions do. The first rule that holds and has an account sets the ledger account; tags of every rule that holds are added. A [match, account] tuple is one case-sensitive condition: `match` appears in "<description> <memo> [<bank category>]".';
const list_rules = defineTool({
  name: "list_rules",
  title: { en: "List rules", he: "כללי סיווג" },
  description:
    "The categorization rules, in order. Each is either [match text, ledger account] (legacy) or { when: [conditions], then: { account?, tags? } }. First matching rule with an account sets the account.",
  kind: "read",
  input: input({}),
  output: Schema.Struct({ rules: RULES, note: S }),
  run: (a, ctx) => Effect.map(Effect.flatMap(entityOf(a, ctx), rulesOf), (rules) => ({ rules, note: RULE_NOTE })),
});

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
const RULE_ITEM = Schema.Union([Schema.Tuple([S.check(Schema.isMaxLength(200)), S.check(Schema.isMaxLength(200))]), Rule]);
const set_rules = defineTool({
  name: "set_rules",
  title: { en: "Set rules", he: "החלפת כללי סיווג" },
  description:
    "WRITES: replace ALL categorization rules with this ordered list (first match with an account wins). Read list_rules first and send the full list back; [match, account] tuples and { when, then } rules both work. Needs the user's confirmation (see `confirm`).",
  kind: "write",
  annotations: { destructive: true, idempotent: true },
  input: input({
    rules: Schema.Array(RULE_ITEM).check(Schema.isMaxLength(2000)).annotate({
      description:
        '[[match text, "type:name"], ...] or { when: [{ field, op, value }], then: { account?: "type:name", tags?: [tag ids] } }. Fields: text|description|counterparty (contains, description also equals|startsWith), account (is), direction (in|out), amount (eq|gte|lte|between with `to`).',
    }),
    confirm: CONFIRM,
  }),
  output: Schema.Struct({ rules: RULES }),
  confirm: (a, ctx) =>
    Effect.gen(function* () {
      yield* checkRules(a.rules);
      const e = yield* entityOf(a, ctx);
      return `Replace all ${(yield* rulesOf(e)).length} categorization rules of ${e.id} with ${a.rules.length} new ones?`;
    }),
  run: (a, ctx) =>
    Effect.gen(function* () {
      const e = yield* entityOf(a, ctx);
      yield* checkRules(a.rules);
      yield* setRules(e, cleanRules(a.rules));
      return { rules: yield* rulesOf(e) };
    }),
});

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
/** Python {w for w in re.split(r"[\W_]+", s.lower()) if len(w) >= 4} */
const words = (s: string) =>
  new Set(
    s
      .toLowerCase()
      .split(/[^\p{L}\p{N}\p{M}]+/u)
      // oxlint-disable-next-line no-misused-spread -- code points, like Python's len()
      .filter((w) => [...w].length >= 4),
  );
const suggest_category = defineTool({
  name: "suggest_category",
  title: { en: "Suggest category", he: "הצעת סיווג" },
  description:
    "Up to 5 likely ledger accounts for a transaction, best first, scored from similar categorized transactions (same counterparty, shared words, bank category).",
  kind: "read",
  input: input({ id: ID }),
  output: Schema.Struct({ transaction: TXN, suggestions: Schema.Array(Schema.Struct({ account: S, label: S, score: N })) }),
  run: (a, ctx) =>
    Effect.gen(function* () {
      // port of suggest(): same counterparty +5, each shared word (4+ letters) +0.6, Mercury category +3; money out is never revenue and vice versa
      const e = yield* entityOf(a, ctx);
      const txns = yield* ledgerOf(e);
      const t = yield* findTxn(e, a.id, txns);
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
});

const LINE = Schema.Struct({
  account: S.annotate({ description: CAT_DESC }),
  debit: Schema.optionalKey(Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0)).annotate({ default: 0 })),
  credit: Schema.optionalKey(Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0)).annotate({ default: 0 })),
});
const add_journal_entry = defineTool({
  name: "add_journal_entry",
  title: { en: "Add journal entry", he: "פקודת יומן" },
  description:
    'WRITES: add a manual double-entry journal entry (expenses paid personally, depreciation, corrections). Debits must equal credits; each line becomes a ledger row worth credit − debit on the "Journal" account.',
  kind: "write",
  annotations: { destructive: false, idempotent: false },
  input: input({
    date: pattern(DATE_RE),
    memo: S.check(Schema.isMaxLength(500)),
    lines: Schema.Array(LINE).check(Schema.isBetweenLength(2, 50)),
  }),
  output: Schema.Struct({
    entry: Schema.Struct({ id: S, date: S, memo: S, lines: Schema.Array(Schema.Struct({ account: S, debit: N, credit: N })) }),
    ledgerRows: Schema.Array(Schema.Struct({ account: S, label: S, amount: N })),
  }),
  run: (a, ctx) =>
    Effect.gen(function* () {
      const e = yield* entityOf(a, ctx);
      const date = yield* isoDate(a.date, "date");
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
      yield* putDoc(e, "journal", [je, ...(yield* docOf<unknown[]>(e, "journal", []))]); // newest first, like the Journal page
      return { entry: je, ledgerRows: lines.map((l) => ({ account: l.account, label: label(l.account), amount: r2(l.credit - l.debit) })) };
    }),
});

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
const num = (v: unknown) => {
  const n = Number(v ?? 0);
  return Number.isFinite(n) ? n : 0;
};
const invTotal = (inv: Invoice) => invoiceTotal(inv);
/** Paid so far: the payments applied, else the whole total when it was marked paid the old way. */
const invPaid = (inv: Invoice) => (inv.payments?.length ? paidOf(inv.payments) : inv.status === "paid" ? invTotal(inv) : 0);
/** draft | unpaid | partial | overdue | paid: the Invoices page's status (partly paid wins over overdue). A receipt documents a payment. */
const invStatus = (inv: Invoice, now: string) => {
  if (inv.status === "draft") return "draft";
  if (inv.status === "cancelled") return "cancelled";
  if (inv.kind === "credit") return "credit";
  if (inv.kind === "receipt") return "paid";
  const s = displayStatus(inv.status ?? "open", invTotal(inv), invPaid(inv), inv.due ?? null, now);
  return s === "open" ? "unpaid" : s;
};

const list_invoices = defineTool({
  name: "list_invoices",
  title: { en: "List invoices", he: "רשימת חשבוניות" },
  description:
    "Invoices (US) or bills/receipts (Israel) with customer name, total, amount due and state (draft, unpaid, partial, overdue, paid, cancelled; credit = a cancellation document, with negative amounts). Payments can be applied in part: partial = some paid, some owed. Issued documents never change: they are cancelled by a credit, issued in the app.",
  kind: "read",
  input: input({}),
  output: Schema.Struct({ ...CUR, invoices: Schema.Array(Schema.Struct({ id: S, customerName: opt(S), total: N, amountDue: N, state: S })) }),
  run: (a, ctx) =>
    Effect.gen(function* () {
      const e = yield* entityOf(a, ctx);
      const cust = new Map((yield* docOf<{ id: string; name?: string }[]>(e, "customers", [])).map((c) => [c.id, c.name ?? null]));
      const now = today();
      const k = (i: Invoice) => [i.issued || "", i.created || ""] as const;
      const invs = [...(yield* docOf<Invoice[]>(e, "invoices", []))].sort((x, y) => {
        const [a1, a2] = k(x),
          [b1, b2] = k(y);
        return a1 !== b1 ? (a1 < b1 ? 1 : -1) : a2 !== b2 ? (a2 < b2 ? 1 : -1) : 0;
      });
      return {
        currency: e.meta.currency ?? null,
        invoices: invs.map((i) => {
          const state = invStatus(i, now),
            total = invTotal(i);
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
});

const ITEM = Schema.Struct({
  desc: S.check(Schema.isMaxLength(500)),
  qty: Schema.optionalKey(Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0)).annotate({ default: 1 })),
  price: Schema.Finite,
});
const uid8 = () => Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => "0123456789abcdefghijklmnopqrstuvwxyz"[b % 36]).join("");
const create_invoice = defineTool({
  name: "create_invoice",
  title: { en: "Create invoice", he: "טיוטת חשבונית" },
  description:
    "WRITES: save a DRAFT invoice (US) or bill (Israel); a new customer name is added to customers. It is never numbered or issued here: the user reviews and issues it in the app.",
  kind: "write",
  annotations: { destructive: false, idempotent: false },
  input: input({
    customer: S.check(Schema.isBetweenLength(1, 200)).annotate({ description: "Customer name (matched case-insensitively)" }),
    items: Schema.Array(ITEM).check(Schema.isBetweenLength(1, 100)),
    issued: Schema.optionalKey(pattern(DATE_RE, "YYYY-MM-DD, default today")),
    due: Schema.optionalKey(pattern(DATE_RE, "YYYY-MM-DD, default issued + 30 days")),
    notes: Schema.optionalKey(S.check(Schema.isMaxLength(2000))),
  }),
  output: Schema.Struct({
    invoice: Schema.Struct({ id: S, kind: S, status: S, customerName: S, total: N, issued: S, due: S }),
    note: S,
  }),
  run: (a, ctx) =>
    Effect.gen(function* () {
      const e = yield* entityOf(a, ctx);
      const name = a.customer.trim();
      if (!name) return yield* fail("customer name is empty");
      const items = a.items.map((i) => ({ desc: i.desc.trim(), qty: i.qty ?? 1, price: i.price })).filter((i) => i.desc || i.price);
      if (!items.length) return yield* fail("add at least one item with a description or a price");
      const issued = yield* isoDate(a.issued || today(), "issued");
      const due = a.due ? yield* isoDate(a.due, "due") : addDays(issued, 30);
      const customers = yield* docOf<{ id: string; name?: string }[]>(e, "customers", []);
      let c = customers.find((x) => (x.name ?? "").toLowerCase() === name.toLowerCase());
      if (!c) {
        c = { id: uid8(), name, email: "", address: "" } as { id: string; name: string };
        yield* putDoc(e, "customers", [...customers, c]);
      }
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
      return { invoice: { ...inv, customerName: c.name!, total: invTotal(inv) }, note: "Saved as a draft. Review and issue it in the app (Invoices)." };
    }),
});

// ---------- bills payable (docs "bills" + "vendors"; apps/web/src/routes/bills/bills.ts is the UI's copy of this logic) ----------
// Stored status is draft | open | cancelled and payments are applications ({ id, txn, amount, date }); paid, partial and overdue are derived.
// Bills saved the old way (status paid | void, one paidTxn) are migrated on read by core's migrateBill.
type Bill = {
  id: string;
  number?: string;
  vendor?: string | null;
  date?: string;
  due?: string | null;
  lines?: { amount?: unknown }[];
  status?: string;
  payments?: { id: string; txn: string | null; amount: number; date: string }[];
  paidTxn?: string | null;
  paidDate?: string | null;
  created?: string;
};
const billTotal = (b: Bill) => coreBillTotal({ lines: b.lines ?? [] });
const readBill = (b: Bill) => migrateBill({ ...b, date: b.date ?? "" });
const billPaid = (b: Bill) => paidOf(readBill(b).payments);
const billState = (b: Bill, now: string) => displayStatus(readBill(b).status, billTotal(b), billPaid(b), b.due ?? null, now);

const list_bills = defineTool({
  name: "list_bills",
  title: { en: "List bills", he: "רשימת חשבונות ספקים" },
  description:
    "Bills you owe vendors (accounts payable) with vendor name, total, amount paid and due, and state (draft, open, partial, overdue, paid, cancelled). A bill can be paid by several payments; partial = some paid, some owed.",
  kind: "read",
  input: input({}),
  output: Schema.Struct({
    ...CUR,
    bills: Schema.Array(
      Schema.Struct({ id: S, number: opt(S), vendorName: opt(S), date: opt(S), due: opt(S), total: N, amountPaid: N, amountDue: N, state: S }),
    ),
  }),
  run: (a, ctx) =>
    Effect.gen(function* () {
      const e = yield* entityOf(a, ctx);
      const vend = new Map((yield* docOf<{ id: string; name?: string }[]>(e, "vendors", [])).map((v) => [v.id, v.name ?? null]));
      const now = today();
      const bills = [...(yield* docOf<Bill[]>(e, "bills", []))].sort(
        (x, y) => (y.date ?? "").localeCompare(x.date ?? "") || (y.created ?? "").localeCompare(x.created ?? ""),
      );
      return {
        currency: e.meta.currency ?? null,
        bills: bills.map((b) => {
          const m = readBill(b),
            state = billState(b, now),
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
            state,
          };
        }),
      };
    }),
});

const draft_bill = defineTool({
  name: "draft_bill",
  title: { en: "Draft bill", he: "טיוטת חשבון ספק" },
  description:
    "WRITES: save a DRAFT bill from a vendor (money you owe); a new vendor name is added to vendors. It is never approved or marked paid here: the user reviews it in the app (Bills).",
  kind: "write",
  annotations: { destructive: false, idempotent: false },
  input: input({
    vendor: S.check(Schema.isBetweenLength(1, 200)).annotate({ description: "Vendor name (matched case-insensitively)" }),
    lines: Schema.Array(Schema.Struct({ desc: S.check(Schema.isMaxLength(500)), amount: Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0)) })).check(
      Schema.isBetweenLength(1, 100),
    ),
    date: Schema.optionalKey(pattern(DATE_RE, "YYYY-MM-DD, default today")),
    due: Schema.optionalKey(pattern(DATE_RE, "YYYY-MM-DD, default date + the vendor's terms (30 days)")),
    memo: Schema.optionalKey(S.check(Schema.isMaxLength(2000))),
  }),
  output: Schema.Struct({
    bill: Schema.Struct({ id: S, number: S, status: S, vendorName: S, total: N, date: S, due: S }),
    note: S,
  }),
  run: (a, ctx) =>
    Effect.gen(function* () {
      const e = yield* entityOf(a, ctx);
      const name = a.vendor.trim();
      if (!name) return yield* fail("vendor name is empty");
      const lines = a.lines.map((l) => ({ desc: l.desc.trim(), amount: l.amount })).filter((l) => l.desc || l.amount);
      if (!lines.length) return yield* fail("add at least one line with a description or an amount");
      const date = yield* isoDate(a.date || today(), "date");
      const dueIn = a.due ? yield* isoDate(a.due, "due") : null; // validate before the vendor is saved
      const vendors = yield* docOf<{ id: string; name?: string; account?: string; terms?: number }[]>(e, "vendors", []);
      let v = vendors.find((x) => (x.name ?? "").toLowerCase() === name.toLowerCase());
      if (!v) {
        v = { id: uid8(), name };
        yield* putDoc(e, "vendors", [...vendors, v]);
      }
      const due = dueIn ?? addDays(date, v.terms ?? 30);
      const bills = yield* docOf<Bill[]>(e, "bills", []);
      const max = Math.max(0, ...bills.map((b) => +String(b.number ?? "").replace(/\D/g, "") || 0));
      const bill = {
        id: uid8(),
        number: `BILL-${String(max + 1).padStart(4, "0")}`,
        vendor: v.id,
        date,
        due,
        lines: lines.map((l) => ({ ...l, account: v.account ?? "" })),
        status: "draft",
        payments: [],
        memo: (a.memo ?? "").trim(),
        created: new Date().toISOString(),
      };
      yield* putDoc(e, "bills", [...bills, bill]);
      return { bill: { ...bill, vendorName: v.name ?? name, total: billTotal(bill) }, note: "Saved as a draft. Review and approve it in the app (Bills)." };
    }),
});

const aging_report = defineTool({
  name: "aging_report",
  title: { en: "Aging report", he: "דוח גיול" },
  description:
    "Accounts receivable (issued invoices not yet paid) or accounts payable (approved bills not yet paid) aged by due date as of a day: current (not yet due), then 30-day buckets past due (1-30, 31-60, 61-90 by default) and an open-ended last one, per customer or vendor, with totals, the overdue sum and each bucket's share. A document without a due date ages from its issue date; payments made after the as-of day do not count.",
  kind: "read",
  input: input({
    type: Schema.Literals(["receivable", "payable"]).annotate({ description: "receivable = invoices customers owe you; payable = bills you owe vendors" }),
    as_of: Schema.optionalKey(pattern(DATE_RE, "YYYY-MM-DD, default today")),
    periods: Schema.optionalKey(
      I.check(Schema.isBetween({ minimum: 1, maximum: 12 })).annotate({ default: 3, description: "Number of past-due buckets before the open-ended last one" }),
    ),
    days: Schema.optionalKey(I.check(Schema.isBetween({ minimum: 1, maximum: 365 })).annotate({ default: 30, description: "Days per bucket" })),
  }),
  output: Schema.Struct({
    ...CUR,
    type: S,
    asOf: S,
    buckets: Schema.Array(Schema.Struct({ label: S, min: opt(N), max: opt(N) })),
    parties: Schema.Array(Schema.Struct({ id: opt(S), name: opt(S), buckets: Schema.Array(N), overdue: N, total: N, documents: I, oldestDaysPastDue: I })),
    documents: Schema.Array(
      Schema.Struct({ id: S, party: opt(S), partyName: opt(S), number: opt(S), date: S, due: opt(S), total: N, outstanding: N, daysPastDue: I, bucket: S }),
    ),
    totals: Schema.Struct({ buckets: Schema.Array(N), percents: Schema.NullOr(Schema.Array(N)), overdue: N, total: N, documents: I, parties: I }),
  }),
  run: (a, ctx) =>
    Effect.gen(function* () {
      const e = yield* entityOf(a, ctx);
      const asOf = a.as_of ? yield* isoDate(a.as_of, "as_of") : today();
      const receivable = a.type === "receivable";
      const names = new Map(
        (yield* docOf<{ id: string; name?: string }[]>(e, receivable ? "customers" : "vendors", [])).map((x) => [x.id, x.name ?? ""] as const),
      );
      const who = (id: string | null) => (id ? (names.get(id) ?? "") : "");
      const sources = receivable
        ? invoiceSources(yield* docOf<Invoice[]>(e, "invoices", []), who)
        : billSources(yield* docOf<Bill[]>(e, "bills", []).pipe(Effect.map((bs) => bs.map((b) => ({ ...b, date: b.date ?? "" })))), who);
      const r = agingReport(sources, asOf, { ...(a.periods ? { periods: a.periods } : {}), ...(a.days ? { days: a.days } : {}) });
      const label = (i: number) => (i === 0 ? "current" : r.buckets[i]!.label);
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
          bucket: label(s.bucket),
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
});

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
/** Year-specific Israeli treatment for a foreign holding (matches apps/web/src/lib/person.ts ilTreatmentOf). */
function ilTreatmentFor(facts: Facts, entityId: string, y: number, manifestTreatment: EntityYear["treatment"]): ResidenceTreatment {
  const saved = facts[`ilTreatment.${entityId}.${y}`];
  if (saved === "transparent" || saved === "company" || saved === "unresolved") return saved;
  return manifestTreatment === "company" ? "company" : "unresolved";
}

/** From the entity list alone (no ledgers): how many foreign entities the person holds in year y and whether osek zair is closed. */
const holdingsOf = (y: number) =>
  Effect.gen(function* () {
    const es = (yield* Books.use((b) => b.entities)).map(entityOf$);
    const person = yield* Books.use((b) => b.doc<{ residence?: string; facts?: Facts } | null>("_app", "person", null)).pipe(Effect.orDie);
    const residence = person?.residence || "il";
    const facts = person?.facts ?? {};
    const hs: { entity: string; type: string; treatment: EntityYear["treatment"]; ilTreatment?: ResidenceTreatment; foreign: boolean }[] = [];
    for (const e of es) {
      const prof = yield* docOf<Record<string, unknown>>(e, "profile", {});
      const formed = e.meta.formed || (typeof prof.formed === "string" ? prof.formed : undefined);
      if (formed && formed > `${y}-12-31`) continue;
      const p = packFor(e.meta, y);
      if (!p) continue;
      const treatment = p.pack.manifest.businessTypes.find((b) => b.key === p.type)!.treatment;
      const foreign = p.pack.manifest.id !== residence;
      hs.push({
        entity: e.id,
        type: p.type,
        treatment,
        ...(foreign && residence === "il" ? { ilTreatment: ilTreatmentFor(facts, e.id, y, treatment) } : {}),
        foreign,
      });
    }
    const foreign = hs.filter((h) => h.foreign);
    return {
      foreignHoldings: foreign.length,
      unresolvedHoldings: foreign.filter((h) => h.ilTreatment === "unresolved").length,
      zairExcluded:
        residence === "il" &&
        zairExclusion(
          hs.filter((h) => !h.foreign),
          foreign,
        ).length > 0,
    };
  });
/** The person's year across all businesses (each from its own ledger and pack): osek zair exclusions, Form 150 count, the crossBorder result. */
const personYear = (y: number) =>
  Effect.gen(function* () {
    const es = (yield* Books.use((b) => b.entities)).map(entityOf$);
    const person = yield* Books.use((b) => b.doc<{ residence?: string; facts?: Facts } | null>("_app", "person", null)).pipe(Effect.orDie);
    const residence = person?.residence || "il",
      facts = person?.facts ?? {};
    const years: EntityYear[] = [];
    for (const e of es) {
      const prof = yield* docOf<Record<string, unknown>>(e, "profile", {});
      const formed = e.meta.formed || (typeof prof.formed === "string" ? prof.formed : undefined);
      if (formed && formed > `${y}-12-31`) continue;
      const p = packFor(e.meta, y);
      if (!p) continue;
      const ts = (yield* ledgerOf(e)).filter((t) => t.date.startsWith(String(y))),
        r = pl(ts);
      const treatment = p.pack.manifest.businessTypes.find((b) => b.key === p.type)!.treatment;
      const foreign = p.pack.manifest.id !== residence;
      const dt = facts[`foreignTaxDate.${e.id}.${y}`];
      years.push({
        entity: e.id,
        country: p.pack.manifest.id,
        type: p.type,
        treatment,
        ...(foreign && residence === "il" ? { ilTreatment: ilTreatmentFor(facts, e.id, y, treatment) } : {}),
        year: y,
        currency: e.meta.currency ?? p.pack.manifest.currency,
        revenue: r.revenue,
        expenses: r.cogs + r.opex,
        foreignTaxPaid: +(facts[`foreignTax.${e.id}.${y}`] ?? 0) || 0, // the web app's taxKey
        ...(typeof dt === "string" && /^\d{4}-\d{2}-\d{2}$/.test(dt) ? { foreignTaxDate: dt } : {}),
        lines: ts.filter((t) => ["revenue", "other", "cogs", "expense"].includes(plOf(t.category) ?? "")).map((t) => ({ date: t.date, amount: t.amount })),
      });
    }
    const home = years.filter((x) => x.country === residence),
      foreign = years.filter((x) => x.country !== residence);
    const blocked = residence === "il" ? zairExclusion(home, foreign) : [];
    // Bank of Israel representative rate on each line's date + any recorded foreign-tax payment date (cached; missing stays missing)
    const todayIso = today();
    const defaultTaxDate = `${y}-12-31` > todayIso && todayIso.startsWith(`${y}-`) ? todayIso : `${y}-12-31`;
    const fxNeeded = foreign.flatMap((x) => [
      ...x.lines.map((l) => ({ currency: x.currency, date: l.date })),
      ...(x.foreignTaxPaid > 0 ? [{ currency: x.currency, date: x.foreignTaxDate || defaultTaxDate }] : []),
    ]);
    const fxRate: FxFn = fxOf(yield* ratesFor(fxNeeded), "ILS");
    const cb: CrossBorder | null = residence === "il" && foreign.length ? il.crossBorder!({ residence, facts }, y, home, foreign, fxRate) : null;
    return { foreign, blocked, cb };
  });
const ilTax = (e: Entity, y: number, txns: readonly Txn[], type: string) =>
  Effect.gen(function* () {
    // Unified single tax calculation matching the web app's ilYear() on every input:
    // deductions (disallowed + bookBoxes), VAT-exclusive figures, equipment depreciation (appendix 1342), advances, and person profile.
    const T = yield* taxTable(y);
    const py = yield* personYear(y);
    const zairExcluded = py.blocked.length > 0,
      cb = py.cb,
      foreign = cb && !cb.missingFx.length && cb.attributedIncome ? { income: cb.attributedIncome, taxPaid: cb.foreignTax } : undefined;
    const zair = type === "osek-zair" && !zairExcluded;
    const f = (yield* docOf<Record<string, Record<string, string | number | null>>>(e, "form", {}))[String(y)] ?? {};
    const rawProfile = yield* docOf<Record<string, unknown>>(e, "profile", {});
    const person = yield* Books.use((b) => b.doc<{ facts?: Record<string, unknown> } | null>("_app", "person", null)).pipe(Effect.orDie);
    const pf = person?.facts ?? {};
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
    // Run the deduction engine for year y (same as web taxtags.svelte.ts): gives disallowed expenses, bookBoxes, and vatReclaimable.
    const ded = deductions((yield* dedCtx(e, y)).inp);
    const cut = ded.totals.nonDeductible;
    const bookBoxes = form1301FromBooks(ded.byRule);
    const filingsDoc = readFilings(yield* docOf<unknown>(e, "filings", null));
    const settings = ilSettings(filingsDoc.settings);
    const advances = paidTotal(settings.advancesPaid, y, "tax");
    // VAT-exclusive turnover & reclaimed input VAT when VAT-registered and not filing as osek zair
    let vat: { turnover: number; reclaimed: number } | undefined;
    if (!zair && vatRegistered(type, settings.vatStatus)) {
      const invoices = yield* docOf<InvoiceDoc[]>(e, "invoices", []);
      const customers = yield* docOf<CustomerDoc[]>(e, "customers", []);
      const rate = Number((T as { vatRate?: number }).vatRate ?? 0.18);
      const baseCur = e.meta.currency ?? "ILS";
      const invFx = fxOf(
        yield* ratesFor(invoices.filter((i) => i.currency && i.currency !== baseCur && i.issued).map((i) => ({ currency: i.currency!, date: i.issued }))),
        baseCur,
      );
      const rep = periodReport(
        { key: String(y), from: `${y}-01-01`, to: `${y}-12-31`, months: 12 },
        { invoices, customers, rows: ded.rows, txns: yield* ledgerOf(e), rate, settings, currency: baseCur, fx: invFx },
      );
      const fromDocs = rep.totals.taxableSales + rep.totals.zeroExempt;
      const reclaimed = ded.totals.vatReclaimable;
      const turnover = fromDocs > 0 ? fromDocs : Math.round(txns.filter((t) => isBiz(t.category)).reduce((a, t) => a + t.amount, 0) / (1 + rate));
      vat = { turnover, reclaimed };
    }
    // Equipment depreciation register through year y (appendix 1342) when not osek zair
    let capital: { cost: number; depreciation: number } | undefined;
    if (!zair) {
      const allTxns = yield* ledgerOf(e);
      const assetYears = [...new Set(allTxns.map((t) => +t.date.slice(0, 4)).filter((yy) => yy <= y))].sort((a, b) => a - b);
      const depRule = (il.deductions?.rules ?? []).find((r) => r.id === "il.depreciation");
      const rates = (depRule?.values ?? {}) as Record<string, number>;
      const assets = [];
      for (const yy of assetYears) {
        const yd = yy === y ? ded : deductions((yield* dedCtx(e, yy)).inp);
        for (const r of yd.rows) {
          if (r.rule !== "il.depreciation" && r.rule !== "il.vehicle.purchase") continue;
          assets.push({
            id: r.id,
            date: r.date,
            desc: r.desc,
            cost: Math.max(0, r.gross - r.vatReclaimable),
            rule: r.rule,
            ...(settings.assetClass[r.id] ? { cls: settings.assetClass[r.id] } : {}),
          });
        }
      }
      const dep = depreciation(assets, rates, y);
      if (dep.rows.length || dep.totals.bought) capital = { cost: dep.totals.bought, depreciation: dep.totals.amount };
    }
    const form = Object.fromEntries(Object.entries(f).map(([k, v]) => [k, v == null ? v : String(v)])) as Record<string, string>;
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
      today: today(),
      zairExcluded,
      ...(foreign ? { foreign } : {}),
      ...(vat ? { vat } : {}),
      ...(capital ? { capital } : {}),
    });
    const used = Math.min(r.gross, r.credits);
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
      credits: r2(used),
      otherCredits: r2(r.otherCredits),
      due: r.due,
      withheld: r2(r.withheld),
      balance: r2(r.balance),
      balanceMeaning: "positive = pay, negative = refund",
      refundIndexation: r.indexation,
      refundIndexationMeaning: "linkage + 4%/yr the Tax Authority adds to a refund as of today (s.159א)",
      overriddenByForm: Object.keys(f).sort(),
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
    const f5472 = yield* docOf<{
      manualEvents?: { id: string; date: string; amount: number; desc: string; treatment?: string; partyId?: string }[];
      treatments?: Record<string, string>;
    }>(e, "form5472", {});
    // 5472 Part IV/V: equity rows + related-party tagged rows + off-bank manual events for year y
    const rel = relatedPartyTags(yield* docOf<TagsDoc>(e, "tags", emptyTags()));
    const other = txns.filter((t) => group(t.category) !== "equity" && (t.tags ?? []).some((g) => rel.has(g)));
    const owner = txns.filter((t) => group(t.category) === "equity");
    const manual = (f5472.manualEvents ?? []).filter((ev) => String(ev.date ?? "").startsWith(`${y}-`));
    const contrib = owner.filter((t) => t.amount > 0),
      dist = owner.filter((t) => t.amount < 0);
    const manualIn = manual.filter((m) => m.amount > 0),
      manualOut = manual.filter((m) => m.amount < 0);
    const b = yield* balancesAt(e, `${y}-12-31`);
    // line 1c: the balance-sheet total (bank accounts; open invoices too when the books are on the accrual basis, as the app's balance sheet)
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
      ownerContributions: {
        count: contrib.length + manualIn.length,
        total: r2(sum(contrib.map((t) => t.amount)) + sum(manualIn.map((m) => m.amount))),
      },
      ownerDistributions: {
        count: dist.length + manualOut.length,
        total: r2(-sum(dist.map((t) => t.amount)) - sum(manualOut.map((m) => m.amount))),
      },
      otherOwnerTransactions: {
        count: other.length,
        gross: r2(sum(other.map((t) => Math.abs(t.amount)))),
        net: r2(sum(other.map((t) => t.amount))),
      },
      totalAssetsYearEnd: r2(assets),
      missingProfileFields: Object.entries(US_FIELDS)
        .filter(([k]) => !p[k])
        .map(([, l]) => l),
      note: "A checklist, not tax advice.",
    };
  });
const tax_summary = defineTool({
  name: "tax_summary",
  title: { en: "Tax summary", he: "סיכום מס" },
  description:
    "Tax picture for a year. Israeli sole proprietor (osek zair / patur / murshe, by the business type in force): turnover, taxable income (70% for an eligible osek zair; actual expenses when zair is closed by a foreign transparent holding or control of a company), the person's foreign income and foreign tax credit (appendix 1324), personal deductions and credits, brackets, credit points (resident, discharged soldier), credits, tax due vs withheld. US LLC: Form 5472 / pro forma 1120 obligations and due dates, owner contributions and distributions, year-end assets. Not tax advice.",
  kind: "read",
  input: input({ year: I.check(Schema.isBetween({ minimum: 1990, maximum: 2100 })) }),
  output: Schema.Struct({ entity: S, kind: opt(S), year: I, ...CUR, uncategorized: I, regime: S }),
  run: (a, ctx) =>
    Effect.gen(function* () {
      const e = yield* entityOf(a, ctx);
      const y = a.year,
        kind = e.meta.kind ?? null;
      const txns = (yield* ledgerOf(e)).filter((t) => t.date.startsWith(String(y)));
      const out = { entity: e.id, kind, year: y, currency: e.meta.currency ?? null, uncategorized: txns.filter((t) => t.category === "ask").length };
      const p = packFor(e.meta, y);
      if (p?.pack === il) return { ...out, ...(yield* ilTax(e, y, txns, p.type)) };
      if (p?.type === "llc-disregarded" || (!p && kind === "us-llc")) return { ...out, ...(yield* usTax(e, y, txns)) };
      return { ...out, regime: "none built in", profitAndLoss: pl(txns) };
    }),
});

// ---------- deductions (smart tax tags: tag.tax = { rule, pct }, rules from the country pack's tables/deductions.json) ----------
/** The business type in force in year y (respects formation/disposal dates; never falls back to legacy kind when types exist for later years only). */
function packFor(m: EntityMeta, y: number) {
  if (m.formed && m.formed > `${y}-12-31`) return undefined;
  if (m.disposed && m.disposed < `${y}-01-01`) return undefined;
  const types = m.types ?? {},
    keys = Object.keys(types),
    from = keys
      .filter((k) => +k <= y)
      .sort()
      .at(-1),
    packs = [il, us],
    type = from
      ? types[from]
      : keys.length
        ? undefined
        : m.kind
          ? packs.find((p) => m.kind! in p.manifest.legacyKinds)?.manifest.legacyKinds[m.kind]
          : undefined;
  const pack = type ? packs.find((p) => p.manifest.businessTypes.some((b) => b.key === type)) : undefined;
  return type && pack?.deductions ? { type, pack, table: pack.deductions } : undefined;
}
/** Everything the engine needs for one entity-year, read from the books (tags, account defaults, per-books rule edits, receipts, facts). */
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
      yield* Books.use((b) => b.doc<{ facts?: Record<string, unknown> } | null>("_app", "person", null)).pipe(Effect.orDie),
      yield* Books.use((b) => Effect.succeed(b.home)),
    ];
    const attachments: Record<string, string[]> = {};
    try {
      for (const d of readdirSync(join(home, e.id, "attachments"))) attachments[d] = readdirSync(join(home, e.id, "attachments", d));
    } catch {
      /* none */
    }
    const vat = (p.pack.table(y) as { vatRate?: number }).vatRate;
    const car = Number(person?.facts?.carPrice);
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
const YEAR = I.check(Schema.isBetween({ minimum: 1990, maximum: 2100 }));
const BUCKET = Schema.Struct({ count: I, gross: N, deductible: N });

const deduction_summary = defineTool({
  name: "deduction_summary",
  title: { en: "Deduction summary", he: "סיכום ניכויים" },
  description:
    "What is deductible for a year (Taxximizer): expenses by deduction rule from the transactions' tags and accounts, how much of each receipt is deductible (full / partial / none / untreated), the VAT that can be reclaimed, ceilings used, receipts missing for deductible money, and money left on the table (untagged expenses and uncategorized outflows that look deductible). Says when the deductions do not change tax (osek zair, foreign-owned US LLC without a US trade). Rules are sourced research tables; each rule's confidence is in the app. Not tax advice.",
  kind: "read",
  input: input({ year: YEAR }),
  output: Schema.Struct({
    entity: S,
    year: I,
    ...CUR,
    businessType: S,
    taxEffect: B,
    note: opt(S),
    totals: Schema.Struct({ gross: N, deductible: N, nonDeductible: N, vatReclaimable: N }),
    buckets: Schema.Struct({ full: BUCKET, partial: BUCKET, none: BUCKET, untreated: BUCKET }),
    byRule: Schema.Array(Schema.Struct({ rule: S, label: S, count: I, gross: N, deductible: N, vatReclaimable: N })),
    ceilings: Schema.Array(Schema.Struct({ rule: S, label: S, per: S, amount: N, used: N, exhausted: I })),
    biggestLosses: Schema.Array(Schema.Struct({ id: S, date: S, desc: S, gross: N, deductible: N, rule: opt(S) })),
    missingReceipts: Schema.Struct({ count: I, deductible: N }),
    leftOnTheTable: Schema.Struct({ suggestions: I, transactions: I, potentialDeduction: N }),
    moves: Schema.Array(Schema.Struct({ id: S, title: S, effect: S })),
    disclaimer: S,
  }),
  run: (a, ctx) =>
    Effect.gen(function* () {
      const e = yield* entityOf(a, ctx),
        { inp, table } = yield* dedCtx(e, a.year);
      const r = deductions(inp),
        sg = suggestTags(inp),
        lbl = (id: string) => ruleLabel(table.rules, id);
      const uncl = sg.filter((x) => x.kind === "uncategorized");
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
        missingReceipts: { count: miss.length, deductible: r2(miss.reduce((s, x) => s + x.deductible, 0)) },
        leftOnTheTable: {
          suggestions: sg.length,
          transactions: sg.reduce((s, x) => s + x.ids.length, 0),
          potentialDeduction: r2(uncl.reduce((s, x) => s + (x.deductible ?? 0), 0)),
        },
        moves: relevantMoves(table.moves, inp.type, new Set([...r.byRule.map((x) => x.rule), ...sg.map((x) => x.rule)])).relevant.map((m) => ({
          id: m.id,
          title: m.title.en,
          effect: m.effect,
        })),
        disclaimer: table.disclaimer,
      };
    }),
});

// ---------- US federal filings (Schedule C / SE / QBI / 1040-ES, 1120, K-1s, 1099-NEC): the same maths the US tax page runs ----------
const EST = Schema.Struct({
  required: N,
  basis: S,
  exempt: B,
  total: N,
  installments: Schema.Array(Schema.Struct({ n: I, due: S, amount: N })),
});
const us_tax_estimate = defineTool({
  name: "us_tax_estimate",
  title: { en: "US tax estimate", he: 'אומדן מס בארה"ב' },
  description:
    "US federal tax for a year from the books, by business type. Sole proprietor / US-owned LLC: Schedule C from the ledger and the deduction rules (applied once), self-employment tax, QBI deduction, federal income tax estimate with the owner's inputs (doc 'taxus' in the app), flat state tax, and the four 1040-ES payments with safe harbor, plus the next year's plan. C-corp: 21% corporate tax and the 1120-W installments. Partnership / S corp: ordinary income and each owner's K-1 figures. Foreign-owned disregarded LLC: no income tax estimate (Form 5472 and pro forma 1120 are in tax_summary). Whole dollars like the IRS forms. Not tax advice.",
  kind: "read",
  input: input({ year: YEAR }),
  output: Schema.Struct({
    entity: S,
    year: I,
    ...CUR,
    businessType: S,
    track: S,
    summary: Schema.Struct({
      netProfit: opt(N),
      selfEmploymentTax: opt(N),
      qbiDeduction: opt(N),
      federalIncomeTax: opt(N),
      totalFederalTax: opt(N),
      stateTax: opt(N),
      stillToPay: opt(N),
    }),
    scheduleC: Schema.NullOr(Schema.Struct({ lines: Schema.Record(S, N), warnings: Schema.Array(Schema.Struct({ k: S, v: Schema.optionalKey(N) })) })),
    estimates: Schema.NullOr(EST),
    nextYearEstimates: Schema.NullOr(EST),
    corporation: Schema.NullOr(Schema.Struct({ taxable: N, tax: N, estimates: EST })),
    passThrough: Schema.NullOr(
      Schema.Struct({
        ordinaryIncome: N,
        warnings: Schema.Array(S),
        k1: Schema.Array(Schema.Struct({ name: S, pct: N, box1: N, box4: N, box14: N, distribution: N })),
      }),
    ),
    ownerInputsMissing: Schema.Array(S),
    notes: Schema.Array(S),
    disclaimer: S,
  }),
  run: (a, ctx) =>
    Effect.gen(function* () {
      const e = yield* entityOf(a, ctx),
        { inp, country } = yield* dedCtx(e, a.year);
      if (country !== "us") return yield* fail(`${e.id} is not a US business (type ${inp.type}).`);
      const track = usTrack(inp.type);
      const r = deductions(inp),
        taxus = (yield* docOf<Record<string, UsInputs>>(e, "taxus", {}))[String(a.year)] ?? {},
        vendors = yield* docOf<Vendor1099[]>(e, "vendors", []),
        bills = yield* docOf<unknown[]>(e, "bills", []),
        ledger = (yield* ledgerOf(e)).filter((t) => t.date.startsWith(String(a.year)));
      const R = usReturn({
        year: a.year,
        type: inp.type,
        table: us.table(a.year) as UsTable,
        nextTable: us.table(a.year + 1) as UsTable,
        txns: ledger,
        deductions: r.rows.map((x) => ({ id: x.id, category: x.category, gross: x.gross, deductible: x.deductible, ...(x.rule ? { rule: x.rule } : {}) })),
        nonDeductible: r.totals.nonDeductible,
        inputs: taxus,
        vendors,
        bills: bills.map((b) => migrateBill(b as never)) as never,
      });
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
});

const mask = (tin: string | undefined) => (tin ? `***${tin.replace(/\D/g, "").slice(-4)}` : null);
const prepare_1099s = defineTool({
  name: "prepare_1099s",
  title: { en: "Prepare 1099-NECs", he: "הכנת טפסי 1099-NEC" },
  description:
    "Who needs a Form 1099-NEC for a year: payments for services to non-corporate US payees at or over the threshold ($600 up to 2025, $2,000 from 2026), by bank, check or cash. Card and PayPal/Venmo/Stripe payments are excluded (the payment company reports them on 1099-K); corporations are exempt except legal services. Lists each payee with the total, status and what is missing (tax ID, address, W-9). Tax IDs are masked here; the CSV and the filled Copy B forms are downloaded in the app (Tax → Contractors). Cannot e-file: the IRS IRIS portal or an authorised e-file provider does that. Not available for a foreign-owned disregarded LLC.",
  kind: "read",
  input: input({ year: YEAR }),
  output: Schema.Struct({
    entity: S,
    year: I,
    threshold: N,
    dueDate: S,
    payerMissing: Schema.Array(S),
    toFile: I,
    total: N,
    payees: Schema.Array(
      Schema.Struct({ name: S, status: S, file: B, total: N, excludedCardOrNetwork: N, tin: opt(S), vendorSaved: B, issues: Schema.Array(S) }),
    ),
    note: opt(S),
  }),
  run: (a, ctx) =>
    Effect.gen(function* () {
      const e = yield* entityOf(a, ctx),
        pk = packFor(e.meta, a.year);
      if (!pk || pk.pack.manifest.id !== "us") return yield* fail(`${e.id} is not a US business.`);
      const profile = yield* docOf<Record<string, string | undefined>>(e, "profile", {}),
        vendors = yield* docOf<Vendor1099[]>(e, "vendors", []),
        bills = yield* docOf<unknown[]>(e, "bills", []),
        ledger = (yield* ledgerOf(e)).filter((t) => t.date.startsWith(String(a.year)));
      const foreign = usTrack(pk.type) === "foreign-owned",
        threshold = (us.table(a.year) as UsTable).nec1099,
        rows = foreign ? [] : prepare1099s({ year: a.year, threshold, vendors, bills: bills.map((b) => migrateBill(b as never)) as never, txns: ledger });
      const payerMissing = [
        !(profile.legalName || profile.taxpayerName) && "name",
        !(profile.ein || profile.ssn) && "tax ID",
        !profile.address && "address",
      ].filter(Boolean) as string[];
      return {
        entity: e.id,
        year: a.year,
        threshold,
        dueDate: us.deadlines!(a.year + 1, { businessType: pk.type }).find((d) => d.id === `us.1099nec.${a.year}`)?.date ?? `${a.year + 1}-01-31`,
        payerMissing,
        toFile: rows.filter((r) => r.file).length,
        total: r2(sum(rows.filter((r) => r.file).map((r) => r.total))),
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
});

const suggest_tax_tags = defineTool({
  name: "suggest_tax_tags",
  title: { en: "Suggest tax tags", he: "הצעות לתיוג מס" },
  description:
    "Untagged transactions whose text matches a deduction rule, grouped by rule, with the money at stake: `expense` = already counted as an expense but with no tax meaning yet (tagging can lower an over-claim, e.g. café coffee is 0% in Israel); `uncategorized` = an outflow with no ledger account that looks deductible (money not claimed yet). Apply with apply_tax_tag using the ids and rule. Suggestions are keyword matches: read the rule's conditions before applying.",
  kind: "read",
  input: input({ year: YEAR }),
  output: Schema.Struct({
    entity: S,
    year: I,
    ...CUR,
    suggestions: Schema.Array(
      Schema.Struct({
        rule: S,
        label: S,
        kind: S,
        percent: opt(N),
        count: I,
        ids: Schema.Array(S),
        gross: N,
        deductible: opt(N),
        confidence: S,
        unverified: B,
        existingTag: opt(S),
      }),
    ),
  }),
  run: (a, ctx) =>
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
});

/** The tag a call names (id or name, any case) with the rule/pct the call gives it, else a new one when the call carries them. */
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
const apply_tax_tag = defineTool({
  name: "apply_tax_tag",
  title: { en: "Apply tax tag", he: "החלת תג מס" },
  description:
    "WRITES: put a tag on transactions; the tag's tax meaning (a deduction rule id from suggest_tax_tags / deduction_summary, and optionally pct = business-use share 0-100) decides how much of each is deductible. `tag` is an existing tag's id or name, or a new name: a new tag is created with `rule`/`pct`. Does not change ledger accounts. Always needs the user's confirmation (see `confirm`).",
  kind: "write",
  annotations: { destructive: false, idempotent: true },
  input: input({
    ids: Schema.Array(ID).check(Schema.isBetweenLength(1, 500)),
    tag: S.check(Schema.isBetweenLength(1, 80)).annotate({ description: "Tag id or name (created when new and `rule` or `pct` is given)" }),
    rule: Schema.optionalKey(S.check(Schema.isBetweenLength(1, 80)).annotate({ description: 'Deduction rule id, e.g. "il.refreshments" or "us.meals"' })),
    pct: Schema.optionalKey(
      N.check(Schema.isBetween({ minimum: 0, maximum: 100 })).annotate({
        description: "Business-use share in percent; multiplies the rule's own deductible share",
      }),
    ),
    confirm: CONFIRM,
  }),
  output: Schema.Struct({ tag: Schema.Struct({ id: S, name: S, rule: opt(S), pct: opt(N) }), created: B, tagged: I }),
  confirm: (a, ctx) =>
    Effect.gen(function* () {
      const e = yield* entityOf(a, ctx),
        ts = yield* ledgerOf(e);
      for (const i of a.ids)
        if ((yield* findTxn(e, i, ts)).source === "journal") return yield* fail(`${i} is a journal line: tag the bank transaction instead`);
      return `Tag ${a.ids.length} transaction${a.ids.length === 1 ? "" : "s"} “${a.tag}”${a.rule ? ` (tax rule ${a.rule}${a.pct !== undefined ? `, ${a.pct}% business use` : ""})` : ""}?`;
    }),
  run: (a, ctx) =>
    Effect.gen(function* () {
      const e = yield* entityOf(a, ctx),
        p = packFor(e.meta, new Date().getFullYear());
      const ts = yield* ledgerOf(e);
      for (const i of a.ids)
        if ((yield* findTxn(e, i, ts)).source === "journal") return yield* fail(`${i} is a journal line: tag the bank transaction instead`);
      const d = yield* docOf<TagsDoc>(e, "tags", emptyTags());
      const made = yield* tagFor(d, a.tag, a.rule, a.pct, p?.table.rules ?? [], p?.type ?? "");
      yield* putDoc(e, "tags", setTag(made.doc, a.ids, made.id, true));
      const g = made.doc.tags.find((x) => x.id === made.id)!;
      return { tag: { id: g.id, name: g.name, rule: g.tax?.rule ?? null, pct: g.tax?.pct ?? null }, created: made.created, tagged: a.ids.length };
    }),
});

const SPLIT_LINE = Schema.Struct({
  account: S.annotate({ description: CAT_DESC }),
  amount: Schema.Finite.annotate({
    description:
      "This line's share, in the same direction as the transaction (a $40 line of a $100 payment is 40, not -40). A negative share goes the other way (a refund inside the payment). Shares must add up to the transaction's amount to the cent.",
  }),
  memo: Schema.optionalKey(S.check(Schema.isMaxLength(200))),
  tags: Schema.optionalKey(
    Schema.Array(S).annotate({ description: "Tag ids for this line (one per tag group); they are added to the tags the transaction already has" }),
  ),
});
const split_transaction = defineTool({
  name: "split_transaction",
  title: { en: "Split transaction", he: "פיצול תנועה" },
  description:
    "WRITES: allocate one bank transaction to several ledger accounts (a $100 supplies run: $60 equipment, $40 meals). `lines` are the shares, at least two, adding up to the transaction's amount to the cent; the transaction then becomes one ledger row per line (ids `<id>~0`, `<id>~1`…) and reports, tags and deductions follow. Send `lines: []` to unsplit. Replaces any earlier split of the same transaction. Always needs the user's confirmation (see `confirm`).",
  kind: "write",
  annotations: { destructive: false, idempotent: true },
  input: input({
    id: ID.annotate({ description: "The transaction's id from list_transactions; a split line's id (`<id>~1`) means its transaction" }),
    lines: Schema.Array(SPLIT_LINE).check(Schema.isMaxLength(50)),
    confirm: CONFIRM,
  }),
  output: Schema.Struct({ id: S, split: B, amount: N, transactions: Schema.Array(TXN) }),
  confirm: (a, ctx) =>
    Effect.gen(function* () {
      const e = yield* entityOf(a, ctx),
        t = yield* findTxn(e, baseId(a.id), yield* ledgerOf(e));
      return a.lines.length
        ? `Split “${t.desc}” (${r2(a.lines.reduce((x, l) => x + l.amount, 0))}) into ${a.lines.length} lines: ${a.lines.map((l) => `${l.account} ${l.amount}`).join(", ")}?`
        : `Remove the split of “${t.desc}”?`;
    }),
  run: (a, ctx) =>
    Effect.gen(function* () {
      const e = yield* entityOf(a, ctx),
        ts = yield* ledgerOf(e),
        id = baseId(a.id);
      const first = yield* findTxn(e, id, ts);
      if (first.source === "journal") return yield* fail(`${a.id} is a journal line: change the journal entry instead`);
      const total = r2(ts.filter((x) => baseId(x.id) === id).reduce((x, y) => x + y.amount, 0)); // a split's lines add up to the transaction
      const splits = yield* docOf<SplitsDoc>(e, "splits", {});
      const next = { ...splits };
      if (!a.lines.length) delete next[id];
      else {
        const coa = yield* docOf<Coa>(e, "coa", {}),
          known = new Set((yield* docOf<TagsDoc>(e, "tags", emptyTags())).tags.filter((g) => !g.inactive).map((g) => g.id));
        const sign = total < 0 ? -1 : 1;
        for (const l of a.lines) {
          yield* checkCategory(l.account);
          if (accountProblem(l.account, coa)) return yield* fail(`${l.account} is archived or unknown; pick an account from chart_of_accounts`);
          for (const g of l.tags ?? []) if (!known.has(g)) return yield* fail(`No active tag ${repr(g)}; tags are managed in the app (Tags)`);
        }
        const lines = cleanSplit(a.lines.map((l) => ({ ...l, amount: sign * l.amount })));
        const p = splitProblem(total, lines);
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
      const after = yield* ledgerOf(e);
      return { id, split: a.lines.length > 0, amount: total, transactions: after.filter((x) => baseId(x.id) === id).map(slim) };
    }),
});

// ---------- bank connections (status and sync only: credentials are entered in the app, never here) ----------
const locked = () => new ToolError({ message: "unlock OpenBooks in the app first" });
const statusOf = (e: Entity) => connectorStatus(e.id);
const bank_status = defineTool({
  name: "bank_status",
  title: { en: "Bank status", he: "מצב חיבורי בנק" },
  description:
    "Bank connections for the entity: key (provider, e.g. hapoalim:2), bank type, connected, last sync, last error, accounts, inbox file. Never shows credentials.",
  kind: "read",
  input: input({}),
  output: Schema.Struct({ connections: Schema.Array(CONN) }),
  run: (a, ctx) => Effect.map(Effect.flatMap(entityOf(a, ctx), statusOf), (connections) => ({ connections })),
});
const bank_sync = defineTool({
  name: "bank_sync",
  title: { en: "Bank sync", he: "סנכרון בנקים" },
  description:
    "WRITES: pull new transactions from connected banks (network call to the bank; writes a statement into the inbox). Banks are connected in the app, not here.",
  kind: "write",
  annotations: { destructive: false, idempotent: false, openWorld: true },
  input: input({
    provider: Schema.optionalKey(
      pattern(/^[A-Za-z][A-Za-z0-9]{1,31}(:\d{1,3})?$/u, "Connection key from bank_status (e.g. mercury, hapoalim:2). Default: every connected bank"),
    ),
  }),
  output: Schema.Struct({ ok: B, error: opt(S), connections: Schema.Array(CONN), transactions: I }),
  palette: { label: { en: "Sync banks", he: "סנכרון בנקים" }, icon: "refresh" },
  run: (a, ctx) =>
    Effect.gen(function* () {
      const e = yield* entityOf(a, ctx);
      const p = a.provider;
      if (!(yield* statusOf(e)).some((c) => c.connected && (!p || c.provider === p)))
        return yield* fail("No connected bank to sync. Connect one in the app (Books → Bank connections).");
      const sync = connectorHandle(e.id, "/api/sync", p ? { provider: p } : {}) as Effect.Effect<unknown, { _tag: string }, Needs>;
      // what the bank sends is the sync's doing, whoever asked for it (the audit log's actor)
      const r = ((yield* sync.pipe(Effect.mapError(locked), Effect.provideService(Actor, "sync"))) ?? {}) as { error?: string };
      const transactions = (yield* ledgerOf(e).pipe(Effect.provideService(Actor, "sync"))).length;
      return { ok: !r.error, error: r.error ?? null, connections: yield* statusOf(e), transactions };
    }),
});

const audit_log = defineTool({
  name: "audit_log",
  title: { en: "Audit log", he: "יומן שינויים" },
  description:
    "The books' history, newest first: every change to documents, rules, categories, entity details, bank imports and connections, with when (UTC), who (ui = the app, mcp, ai = the in-app AI, sync = a bank sync), what (kind + target) and the changed items before and after (large values are a hash and a summary). Read-only: the log can't be edited.",
  kind: "read",
  input: input({
    kind: Schema.optionalKey(Schema.Literals(["doc", "rules", "meta", "classify", "ingest", "secrets", "print"])),
    target: Schema.optionalKey(
      S.check(Schema.isMaxLength(100)).annotate({ description: "A doc name (invoices, journal, …), rules, entity, inbox, or invoices/<number> for prints" }),
    ),
    from: Schema.optionalKey(pattern(DATE_RE, "First day, YYYY-MM-DD (UTC)")),
    to: Schema.optionalKey(pattern(DATE_RE, "Last day, YYYY-MM-DD (UTC)")),
    limit: Schema.optionalKey(I.check(Schema.isBetween({ minimum: 1, maximum: 500 })).annotate({ description: "Default 50" })),
  }),
  output: Schema.Struct({
    entries: Schema.Array(Schema.Struct({ id: N, at: S, actor: S, kind: S, target: S, before: Schema.Unknown, after: Schema.Unknown })),
  }),
  run: (a, ctx) =>
    Effect.gen(function* () {
      const e = yield* entityOf(a, ctx);
      const rows = yield* Books.use((b) => b.audit(e.id, { kind: a.kind, target: a.target, from: a.from, to: a.to, limit: a.limit ?? 50 })).pipe(
        Effect.mapError(gone(e.id)),
      );
      return { entries: rows.map(({ entity: _, ...r }) => r) };
    }),
});

/** Every tool, in mcp_server.py's order (the bills tools are new in the TypeScript app, after the invoice tools). */
const law_sources = defineTool({
  name: "law_sources",
  title: { en: "Official law sources", he: "מקורות חוק רשמיים" },
  description:
    "List every official government/statutory tax law source referenced by OpenBooks (IRS, Israel Tax Authority, Bituach Leumi, US Code, Income Tax Ordinance) along with its latest verification fingerprint, matched statutory signals, and any detected regulatory changes.",
  kind: "read",
  input: input({
    jurisdiction: Schema.optionalKey(Schema.Literals(["il", "us", "treaty"])),
    primary_only: Schema.optionalKey(Schema.Boolean),
  }),
  output: Schema.Struct({
    summary: Schema.Record(Schema.String, Schema.Unknown),
    sources: Schema.Array(Schema.Record(Schema.String, Schema.Unknown)),
  }),
  run: (a) =>
    Effect.map(
      listLawSources({
        ...(a.primary_only ? { primaryOnly: true } : {}),
        ...(a.jurisdiction ? { jurisdiction: a.jurisdiction } : {}),
      }),
      (res) => ({
        summary: res.summary as unknown as Record<string, unknown>,
        sources: res.sources as unknown as Record<string, unknown>[],
      }),
    ),
});

// ---------- cross-border audit, real-time tax reserve & Form 1219 capital declaration ----------
const MISSING_FX = Schema.Struct({ currency: S, date: S });

const computeReserveSnapshot = (y: number, asOf: string, targetCur: string, onlyEntity?: string, includePension = true) =>
  Effect.gen(function* () {
    if (onlyEntity) yield* entityOf({ entity: onlyEntity }, { entity: undefined });
    const allEntities = (yield* Books.use((b) => b.entities)).map(entityOf$);
    const selected = onlyEntity ? allEntities.filter((e) => e.id === onlyEntity) : allEntities;
    const from = `${y}-01-01`;
    const cutOff = asOf.startsWith(`${y}-`) ? asOf : asOf < `${y}-01-01` ? `${y}-01-01` : `${y}-12-31`;

    // Gather transactions and FX requirements across selected entities
    const perEntityTxns = new Map<string, Txn[]>();
    const fxRows: { currency: string; date: string }[] = [
      { currency: targetCur, date: asOf },
      { currency: "USD", date: asOf },
    ];
    for (const e of selected) {
      const ts = (yield* ledgerOf(e)).filter((t) => t.date >= from && t.date <= cutOff);
      perEntityTxns.set(e.id, ts);
      const base = e.meta.currency ?? "ILS";
      fxRows.push({ currency: base, date: asOf });
      for (const t of ts) {
        const cur = t.currency ?? base;
        if (cur !== "ILS" || targetCur !== "ILS") {
          fxRows.push({ currency: cur, date: t.date });
          fxRows.push({ currency: targetCur, date: t.date });
        }
      }
    }
    const rateTable = yield* ratesFor(fxRows);
    const missingMap = new Map<string, { currency: string; date: string }>();
    const conv = (amt: number, fromCur: string, toCur: string, date: string): number => {
      if (!amt || fromCur === toCur) return amt;
      const v = convertFx(rateTable, amt, fromCur, toCur, date);
      if (v !== null) return v;
      for (const c of [fromCur, toCur]) {
        if (c !== "ILS" && rateOn(rateTable, c, date) === null) {
          missingMap.set(`${c}|${date}`, { currency: c, date });
        }
      }
      return 0;
    };

    let ytdRevenue = 0;
    let ytdExpenses = 0;
    let ilIncomeTaxIls = 0;
    let ilBituachLeumiIls = 0;
    let ilMandatoryPensionIls = 0;
    let ilVatPayableIls = 0;
    let ilAdvancesPaidIls = 0;
    let usStateFeesTarget = 0;
    let usFederalTaxTarget = 0;

    const entityRows: {
      entity: string;
      country: string;
      businessType: string;
      currency: string;
      ytdRevenueNative: number;
      ytdExpensesNative: number;
      ytdProfitNative: number;
      ytdRevenueConverted: number;
      ytdExpensesConverted: number;
      ytdProfitConverted: number;
      estimatedTaxConverted: number;
    }[] = [];

    for (const e of selected) {
      const ts = perEntityTxns.get(e.id) ?? [];
      const base = e.meta.currency ?? "ILS";
      const p = packFor(e.meta, y);
      const country = p?.pack.manifest.id ?? (e.meta.kind === "us-llc" ? "us" : "other");
      const btype = p?.type ?? e.meta.kind ?? "unknown";
      const pAndL = pl(ts);
      const revNat = pAndL.revenue + pAndL.other;
      const expNat = pAndL.cogs + pAndL.opex;

      let revConv = 0;
      let expConv = 0;
      for (const t of ts) {
        const cur = t.currency ?? base;
        const kind = plOf(t.category);
        if (kind === "revenue" || kind === "other") revConv += conv(t.amount, cur, targetCur, t.date);
        else if (kind === "cogs" || kind === "expense") expConv += conv(-t.amount, cur, targetCur, t.date);
      }
      ytdRevenue += revConv;
      ytdExpenses += expConv;

      let entTaxConv = 0;

      if (p?.pack.manifest.id === "il") {
        const ilRes = yield* ilTax(e, y, ts, p.type);
        const filingsDoc = readFilings(yield* docOf<unknown>(e, "filings", null));
        const settings = ilSettings(filingsDoc.settings);
        const rawT = il.table(y);
        const ratesT: IlRates = isCompleteIlTable(rawT) ? rawT : (il.table(2025) as IlRates);

        const incTaxRem = Math.max(0, ilRes.balance);
        const taxAdv = ilRes.advancesPaid;
        const blAdv = paidTotal(settings.advancesPaid, y, "bl");

        let blGross = 0;
        let penRem = 0;
        if (p.type === "ltd") {
          const profitIls = Math.max(0, revNat - expNat);
          const comp = ilCompanyPlan(profitIls, { points: ilRes.creditPoints.total }, ratesT);
          blGross = Math.round(comp.bl);
        } else {
          const zairActive = p.type === "osek-zair" && !ilRes.zairExcluded;
          const foreignAttr = ilRes.crossBorder?.onReturn ? ilRes.crossBorder.attributedIncome : 0;
          const plan = ilPlan(
            {
              turnover: ilRes.turnover,
              expenses: zairActive ? 0 : Math.max(0, expNat - ilRes.disallowedExpenses),
              foreign: foreignAttr,
              zair: zairActive,
              points: ilRes.creditPoints.total,
              pension: 0,
              donations: 0,
              selfEmployed: true,
            },
            ratesT,
          );
          blGross = Math.round(plan.bl + plan.health);
          const penReq = Math.round(mandatoryPension(Math.max(0, plan.business), ratesT));
          const formYear = (yield* docOf<Record<string, Record<string, unknown>>>(e, "form", {}))[String(y)] ?? {};
          const penPaid = (+String(formYear["135"] ?? 0) || 0) + (+String(formYear["268"] ?? 0) || 0);
          penRem = Math.max(0, penReq - penPaid);
        }
        const blRem = Math.max(0, blGross - blAdv);

        let vatRem = 0;
        if (vatRegistered(p.type, settings.vatStatus)) {
          const { inp } = yield* dedCtx(e, y);
          const dedRows = deductions(inp).rows;
          const invoices = yield* docOf<InvoiceDoc[]>(e, "invoices", []);
          const customers = yield* docOf<CustomerDoc[]>(e, "customers", []);
          const invFx = fxOf(
            yield* ratesFor(invoices.filter((i) => i.currency && i.currency !== base && i.issued).map((i) => ({ currency: i.currency!, date: i.issued }))),
            base,
          );
          const rep = periodReport(
            { key: String(y), from, to: cutOff, months: 12 },
            { invoices, customers, rows: dedRows, txns: ts, rate: ratesT.vatRate ?? 0.18, settings, currency: base, fx: invFx },
          );
          vatRem = Math.max(0, rep.totals.payable);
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
        const prof = yield* docOf<Record<string, unknown>>(e, "profile", {});
        const U = us.table(y) as UsTable;
        const st = String(prof.state ?? "")
          .trim()
          .toUpperCase();
        const stateFeeUsd = st === "DE" || st === "DELAWARE" ? U.delawareTax : st === "WY" || st === "WYOMING" ? U.wyomingMin : 0;
        let fedUsd = 0;
        if (p && usTrack(p.type) !== "foreign-owned") {
          const { inp } = yield* dedCtx(e, y);
          const ded = deductions(inp);
          const taxus = (yield* docOf<Record<string, UsInputs>>(e, "taxus", {}))[String(y)] ?? {};
          const vendors = yield* docOf<Vendor1099[]>(e, "vendors", []);
          const bills = yield* docOf<unknown[]>(e, "bills", []);
          const R = usReturn({
            year: y,
            type: p.type,
            table: U,
            nextTable: us.table(y + 1) as UsTable,
            txns: ts,
            deductions: ded.rows.map((x) => ({
              id: x.id,
              category: x.category,
              gross: x.gross,
              deductible: x.deductible,
              ...(x.rule ? { rule: x.rule } : {}),
            })),
            nonDeductible: ded.totals.nonDeductible,
            inputs: taxus,
            vendors,
            bills: bills.map((b) => migrateBill(b as never)) as never,
          });
          fedUsd = Math.max(0, R.personal?.afterWithholding ?? R.corp?.tax ?? 0);
        }
        const stConv = conv(stateFeeUsd, "USD", targetCur, asOf);
        const fedConv = conv(fedUsd, "USD", targetCur, asOf);
        usStateFeesTarget += stConv;
        usFederalTaxTarget += fedConv;
        entTaxConv = stConv + fedConv;
      }

      entityRows.push({
        entity: e.id,
        country,
        businessType: btype,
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

    // Cash balances across accounts as of `asOf` (separating liquid bank accounts & card liabilities from long-term pension/investment assets)
    const nw = yield* netWorthDetail(targetCur, asOf, asOf);
    for (const m of nw.missing) missingMap.set(`${m.currency}|${m.date}`, m);
    const assetNamesByEntity = new Map<string, Set<string>>();
    for (const e of selected) {
      const assets = yield* docOf<AssetAccount[]>(e, "assets", []);
      const names = new Set<string>();
      for (const a of Array.isArray(assets) ? assets : []) {
        if (a?.name) {
          names.add(a.name);
          if (a.provider) names.add(`${a.name} (${a.provider})`);
        }
      }
      assetNamesByEntity.set(e.id, names);
    }

    let liquidCash = 0;
    let cardLiabilities = 0;
    let nonLiquidAssets = 0;
    const cashAccounts: {
      entity: string;
      account: string;
      currency: string;
      liability: boolean;
      isLongTermAsset: boolean;
      nativeBalance: number;
      convertedBalance: number;
    }[] = [];

    for (const s of nw.series) {
      if (onlyEntity && s.entity !== onlyEntity) continue;
      const nativeBal = r2(s.native[0] ?? 0);
      const convBal = r2(s.values[0] ?? 0);
      const knownAssets = assetNamesByEntity.get(s.entity);
      const isLongTermAsset = !s.liability && !!knownAssets && (knownAssets.has(s.account) || [...knownAssets].some((n) => s.account.startsWith(`${n} #`)));
      if (isLongTermAsset) nonLiquidAssets += Math.max(0, convBal);
      else if (s.liability || convBal < 0) cardLiabilities += Math.abs(convBal);
      else liquidCash += convBal;

      cashAccounts.push({
        entity: s.entity,
        account: s.account,
        currency: s.currency,
        liability: s.liability,
        isLongTermAsset,
        nativeBalance: nativeBal,
        convertedBalance: convBal,
      });
    }

    const incomeTax = r2(conv(ilIncomeTaxIls, "ILS", targetCur, asOf));
    const bituachLeumi = r2(conv(ilBituachLeumiIls, "ILS", targetCur, asOf));
    const mandatoryPensionTarget = r2(conv(ilMandatoryPensionIls, "ILS", targetCur, asOf));
    const vatPayable = r2(conv(ilVatPayableIls, "ILS", targetCur, asOf));
    const advancesPaid = r2(conv(ilAdvancesPaidIls, "ILS", targetCur, asOf));
    const usStateFees = r2(usStateFeesTarget);
    const usFederalTax = r2(usFederalTaxTarget);

    const requiredTaxReserve = r2(incomeTax + bituachLeumi + (includePension ? mandatoryPensionTarget : 0) + vatPayable + usStateFees + usFederalTax);
    const totalCash = r2(liquidCash);
    const creditCards = r2(cardLiabilities);
    const netLiquidCash = r2(totalCash - creditCards);
    const unencumberedSpendableCash = r2(netLiquidCash - requiredTaxReserve);

    return {
      year: y,
      asOf,
      currency: targetCur,
      ytd: {
        revenue: r2(ytdRevenue),
        expenses: r2(ytdExpenses),
        profit: r2(ytdRevenue - ytdExpenses),
      },
      reserveBreakdown: {
        israeliIncomeTax: incomeTax,
        bituachLeumiAndHealth: bituachLeumi,
        mandatoryPension: mandatoryPensionTarget,
        vatPayable,
        usStateFees,
        usFederalTax,
        advancesAlreadyPaid: advancesPaid,
      },
      totalCash,
      creditCardLiabilities: creditCards,
      netLiquidCash,
      nonLiquidTrackedAssets: r2(nonLiquidAssets),
      requiredTaxReserve,
      unencumberedSpendableCash,
      accounts: cashAccounts,
      byEntity: entityRows,
      missingFx: [...missingMap.values()].sort((a, b) => a.date.localeCompare(b.date) || a.currency.localeCompare(b.currency)),
    };
  });

const AUDIT_FINDING = Schema.Struct({
  code: S,
  entity: opt(S),
  title: S,
  detail: S,
  form: opt(S),
  source: opt(S),
});

const cross_border_tax_audit = defineTool({
  name: "cross_border_tax_audit",
  title: { en: "Cross-border tax audit", he: "בדיקת מוכנות מס חוצת-גבולות" },
  description:
    "Comprehensive cross-border tax readiness audit across all entities for a tax year: checks Israeli Osek Zair eligibility and statutory exclusions (flagging unresolved or transparent foreign LLC ownership), Osek Patur ₪122,833 VAT ceiling proximity (80% / 95% / 100%), Form 1301 + Form 150 obligation status, US Form 5472 completeness (validate5472 including Part VII and ASCII checks), Wyoming/Delaware annual report due dates, uncategorized/unreviewed transactions, missing deductible receipts, and estimated tax reserve. Not tax advice.",
  kind: "read",
  palette: { label: { en: "Cross-border tax audit", he: "בדיקת מוכנות מס חוצת-גבולות" }, icon: "shield" },
  input: input({
    year: Schema.optionalKey(YEAR),
  }),
  output: Schema.Struct({
    year: I,
    residence: S,
    ready: B,
    blockers: Schema.Array(AUDIT_FINDING),
    warnings: Schema.Array(AUDIT_FINDING),
    deadlines: Schema.Array(
      Schema.Struct({
        entity: S,
        id: S,
        date: S,
        title: S,
        form: opt(S),
        status: S,
        days: I,
      }),
    ),
    obligations: Schema.Array(
      Schema.Struct({
        entity: opt(S),
        country: S,
        form: S,
        status: S,
        why: S,
      }),
    ),
    entities: Schema.Array(
      Schema.Struct({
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
      }),
    ),
    estimatedTaxReserve: Schema.Struct({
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
  }),
  run: (a: { entity?: string; year?: number }) =>
    Effect.gen(function* () {
      if (a.entity) yield* entityOf({ entity: a.entity }, { entity: undefined });
      const nowIso = today();
      const y = a.year ?? Number(nowIso.slice(0, 4));
      const allEntities = (yield* Books.use((b) => b.entities)).map(entityOf$);
      const personDoc = yield* Books.use((b) => b.doc<{ residence?: string; facts?: Facts } | null>("_app", "person", null)).pipe(Effect.orDie);
      const residence = personDoc?.residence || "il";
      const py = yield* personYear(y);
      const heldPrev = yield* holdingsOf(y - 1);
      const heldCurr = yield* holdingsOf(y);
      const heldNext = yield* holdingsOf(y + 1);
      const heldMap: Record<number, { foreignHoldings: number; zairExcluded: boolean }> = {
        [y - 1]: heldPrev,
        [y]: heldCurr,
        [y + 1]: heldNext,
      };

      const blockers: { code: string; entity: string | null; title: string; detail: string; form: string | null; source: string | null }[] = [];
      const warnings: { code: string; entity: string | null; title: string; detail: string; form: string | null; source: string | null }[] = [];
      const deadlinesOut: { entity: string; id: string; date: string; title: string; form: string | null; status: string; days: number }[] = [];
      const obligationsOut: { entity: string | null; country: string; form: string; status: string; why: string }[] = [];
      const entitiesOut: {
        entity: string;
        country: string;
        businessType: string;
        currency: string;
        turnover: number;
        ceilingPct: number | null;
        uncategorized: number;
        unreviewed: number;
        missingReceipts: number;
        form5472Issues: number;
      }[] = [];

      // 1. Cross-border unresolved foreign LLC holdings & Osek Zair exclusions
      if (residence === "il") {
        for (const u of py.cb?.unresolved ?? []) {
          blockers.push({
            code: "il.foreign_holding_unresolved",
            entity: u.entity,
            title: `Unresolved Israeli tax classification for foreign holding (${u.entity})`,
            detail: `Entity "${u.entity}" (${u.country.toUpperCase()} ${u.type}) has no confirmed Israeli treatment for ${y} (Circular 5/2004 transparent attribution vs opaque company). Resolving as transparent closes Osek Zair under Ordinance §87ד / Circular 7/2025 §3.3 and requires Appendix 1324; Form 150 is required regardless.`,
            form: "150",
            source: FORM_150_URL,
          });
        }
      }

      const ilT = il.table(y);
      const paturCeiling = ilT.zairCeiling ?? 122833;

      for (const e of allEntities) {
        const prof = yield* docOf<Record<string, unknown>>(e, "profile", {});
        const formed = e.meta.formed || (typeof prof.formed === "string" ? prof.formed : undefined);
        if (formed && formed > `${y}-12-31`) continue;
        if (e.meta.disposed && e.meta.disposed < `${y}-01-01`) continue;

        const p = packFor(e.meta, y);
        const country = p?.pack.manifest.id ?? (e.meta.kind === "us-llc" ? "us" : "other");
        const btype = p?.type ?? e.meta.kind ?? "unknown";
        const base = e.meta.currency ?? (country === "il" ? "ILS" : "USD");
        const txns = (yield* ledgerOf(e)).filter((t) => t.date.startsWith(`${y}-`));
        const uncat = txns.filter((t) => t.category === "ask");
        const reviewedMap = yield* docOf<Record<string, unknown>>(e, "reviewed", {});
        const unreviewed = txns.filter((t) => t.source !== "journal" && !reviewedMap[baseId(t.id)]).length;

        if (uncat.length > 0) {
          blockers.push({
            code: "ledger.uncategorized",
            entity: e.id,
            title: `${uncat.length} uncategorized transaction(s) in ${e.id}`,
            detail: `Categorize all ${uncat.length} "ask" transaction(s) in ${y} before filing tax returns.`,
            form: null,
            source: null,
          });
        } else if (unreviewed > 0) {
          warnings.push({
            code: "ledger.unreviewed",
            entity: e.id,
            title: `${unreviewed} transaction(s) not marked reviewed in ${e.id}`,
            detail: `All ${y} rows have categories, but ${unreviewed} bank row(s) have not been explicitly marked reviewed.`,
            form: null,
            source: null,
          });
        }

        let missingReceiptsCount = 0;
        if (p) {
          const { inp } = yield* dedCtx(e, y);
          const ded = deductions(inp);
          const miss = ded.rows.filter((r) => r.receipt);
          missingReceiptsCount = miss.length;
          if (miss.length > 0) {
            warnings.push({
              code: "deductions.missing_receipts",
              entity: e.id,
              title: `${miss.length} deductible expense(s) missing attached receipts in ${e.id}`,
              detail: `${r2(miss.reduce((s, r) => s + r.deductible, 0))} ${base} of ${y} deductible expenses lack supporting receipt attachments.`,
              form: null,
              source: null,
            });
          }
        }

        const filingsDoc = readFilings(yield* docOf<unknown>(e, "filings", null));
        let turnover = pl(txns).revenue;
        let ceilingPct: number | null = null;
        let form5472IssuesCount = 0;

        if (country === "il") {
          turnover = txns.filter((t) => isBiz(t.category)).reduce((s, t) => s + t.amount, 0);
          if (btype === "osek-zair" && py.blocked.length > 0) {
            blockers.push({
              code: "il.zair_excluded",
              entity: e.id,
              title: `Osek Zair (30% deemed expenses) is statutorily closed for ${e.id}`,
              detail: `Income Tax Ordinance §87ד / Circular 7/2025 §3.3 excludes Osek Zair due to ${py.blocked.map((b) => (b.key === "zair" ? "attributed foreign pass-through income" : "control of a company")).join(" and ")}. Must report actual expenses on Form 1301.`,
              form: "1301",
              source: ZAIR_SOURCE,
            });
          }
          if (btype === "osek-patur" || btype === "osek-zair") {
            ceilingPct = r2((turnover / paturCeiling) * 100);
            if (turnover > paturCeiling) {
              blockers.push({
                code: "il.patur_ceiling_exceeded",
                entity: e.id,
                title: `Osek Patur / Zair turnover exceeded ₪${paturCeiling.toLocaleString("en-US")} ceiling (${ceilingPct}%)`,
                detail: `${e.id} ${y} turnover is ₪${r2(turnover).toLocaleString("en-US")} (₪${r2(turnover - paturCeiling).toLocaleString("en-US")} over the ₪${paturCeiling.toLocaleString("en-US")} ceiling). Mandatory VAT registration (Osek Murshe) and VAT liability on excess apply.`,
                form: "VAT",
                source: ZAIR_SOURCE,
              });
            } else if (turnover >= paturCeiling * 0.95) {
              warnings.push({
                code: "il.patur_ceiling_95",
                entity: e.id,
                title: `Osek Patur / Zair turnover at ${ceilingPct}% of ₪${paturCeiling.toLocaleString("en-US")} ceiling`,
                detail: `Only ₪${r2(paturCeiling - turnover).toLocaleString("en-US")} remaining before crossing the ₪${paturCeiling.toLocaleString("en-US")} VAT exemption ceiling.`,
                form: "VAT",
                source: ZAIR_SOURCE,
              });
            } else if (turnover >= paturCeiling * 0.8) {
              warnings.push({
                code: "il.patur_ceiling_80",
                entity: e.id,
                title: `Osek Patur / Zair turnover crossed 80% (${ceilingPct}%) of ₪${paturCeiling.toLocaleString("en-US")} ceiling`,
                detail: `₪${r2(paturCeiling - turnover).toLocaleString("en-US")} headroom left under the ₪${paturCeiling.toLocaleString("en-US")} ceiling.`,
                form: "VAT",
                source: ZAIR_SOURCE,
              });
            }
          }

          // Check Form 1301 + Form 150 obligations (filed in y + 1 for tax year y)
          const settings = ilSettings(filingsDoc.settings);
          const calNext = filingRows(
            dueInYear(il, y + 1, (yr) => {
              const pk = packFor(e.meta, yr);
              if (!pk || pk.pack !== il) return null;
              return { ...ilFacts(pk.type, settings), ...heldMap[yr] };
            }),
            filingsDoc,
            nowIso,
          );
          const f1301Row = calNext.find((r) => r.form === "1301");
          obligationsOut.push({
            entity: e.id,
            country: "il",
            form: "1301",
            status: f1301Row?.status === "done" ? "done" : "pending",
            why: `Israeli annual income tax return for ${y}${py.foreign.length ? " (mandatory full return when holding a foreign entity)" : ""}`,
          });
          if (py.foreign.length > 0) {
            const f150Row = calNext.find((r) => r.form === "150");
            for (const fh of py.foreign) {
              obligationsOut.push({
                entity: fh.entity,
                country: "il",
                form: "150",
                status: f150Row?.status === "done" ? "done" : fh.ilTreatment === "unresolved" ? "blocked" : "pending",
                why: `Declaration of holding in foreign entity "${fh.entity}" (attached to Israeli Form 1301)`,
              });
            }
          }
          for (const r of calNext) {
            deadlinesOut.push({ entity: e.id, id: r.id, date: r.date, title: r.title.en, form: r.form ?? null, status: r.status, days: r.days });
          }
        }

        if (country === "us") {
          const track = usTrack(btype === "us-llc" ? "llc-disregarded" : btype);
          const usProf = prof as UsProfile;
          const f5472Doc = yield* docOf<{
            manualEvents?: { id: string; date: string; amount: number; desc: string; treatment?: Part5472Treatment; partyId?: string }[];
            treatments?: Record<string, Part5472Treatment>;
            relatedParties?: RelatedParty5472[];
            partVII?: PartVIIAnswers;
          }>(e, "form5472", {});
          const receipts = yield* docOf<{ year: number; form: string; status: string }[]>(e, "filing_receipts", []);
          const has5472Receipt = (Array.isArray(receipts) ? receipts : []).some((r) => r.year === y && r.form === "5472+1120" && r.status === "completed");

          if (track === "foreign-owned" || (track === "c-corp" && prof.foreignOwned !== false)) {
            const relTags = relatedPartyTags(yield* docOf<TagsDoc>(e, "tags", emptyTags()));
            const ownerRows: IrsTxn[] = [
              ...txns
                .filter((t) => group(t.category) === "equity" || (t.tags ?? []).some((g) => relTags.has(g)))
                .map((t) => ({
                  id: t.id,
                  date: t.date,
                  desc: t.desc,
                  amount: t.amount,
                  related: group(t.category) !== "equity",
                  ...(f5472Doc.treatments?.[t.id] ? { treatment: f5472Doc.treatments[t.id] } : {}),
                })),
              ...(f5472Doc.manualEvents ?? []).filter((ev) => String(ev.date ?? "").startsWith(`${y}-`)),
            ];
            const issues = validate5472({
              ...usProf,
              formed: formed ?? usProf.formed,
              partVII: f5472Doc.partVII ?? usProf.partVII,
              relatedParties: f5472Doc.relatedParties,
              transactions: ownerRows,
              year: y,
              de: track === "foreign-owned",
            });
            form5472IssuesCount = issues.length;
            if (issues.length > 0) {
              blockers.push({
                code: "us.form5472_incomplete",
                entity: e.id,
                title: `US Form 5472 + pro forma 1120 incomplete for ${e.id} (${issues.length} issue(s))`,
                detail: `Missing or non-ASCII fields / unanswered Part VII checkboxes: ${issues.map((i) => `${i.field} (${i.code})`).join(", ")}. Penalty for late or incomplete Form 5472 is $25,000 under IRC §6038A(d).`,
                form: "5472",
                source: "https://www.irs.gov/instructions/i5472",
              });
            }
            obligationsOut.push({
              entity: e.id,
              country: "us",
              form: "5472+1120",
              status: has5472Receipt ? "done" : issues.length > 0 ? "blocked" : "pending",
              why: "Foreign-owned U.S. DE Form 5472 + pro forma 1120 (fax to 855-887-7737 or mail to Ogden, UT; cannot e-file)",
            });
          }

          const stUpper = String(usProf.state ?? "")
            .trim()
            .toUpperCase();
          if (!stUpper) {
            warnings.push({
              code: "us.state_missing",
              entity: e.id,
              title: `State of formation not set for ${e.id}`,
              detail: "Set state (e.g. WY or DE) and formation date in profile so state annual report deadlines and franchise fees are tracked.",
              form: null,
              source: null,
            });
          } else if ((stUpper === "WY" || stUpper === "WYOMING") && !formed) {
            warnings.push({
              code: "us.wyoming_formed_missing",
              entity: e.id,
              title: `Formation date missing for Wyoming entity ${e.id}`,
              detail: "Wyoming annual report ($60 min) is due on the 1st day of the formation anniversary month; set `formed` (YYYY-MM-DD).",
              form: null,
              source: "https://sos.wyo.gov/faqs.aspx?root=BUS",
            });
          }

          // Collect US federal + Wyoming/Delaware annual report deadlines falling in `y` and `y + 1`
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
          for (const r of filingRows(usCal, filingsDoc, nowIso)) {
            const effectiveDone = r.form === "5472" && has5472Receipt ? "done" : r.status;
            deadlinesOut.push({
              entity: e.id,
              id: r.id,
              date: r.date,
              title: r.title.en,
              form: r.form ?? null,
              status: effectiveDone,
              days: r.days,
            });
          }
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
          missingReceipts: missingReceiptsCount,
          form5472Issues: form5472IssuesCount,
        });
      }

      // Surface overdue / imminent deadlines in blockers / warnings
      deadlinesOut.sort((x, y2) => x.date.localeCompare(y2.date) || x.id.localeCompare(y2.id));
      for (const d of deadlinesOut) {
        if (d.status === "overdue") {
          blockers.push({
            code: "deadline.overdue",
            entity: d.entity,
            title: `Overdue filing/payment (${d.date}): ${d.title}`,
            detail: `${Math.abs(d.days)} day(s) past due date ${d.date}.`,
            form: d.form,
            source: null,
          });
        } else if (d.status === "soon") {
          warnings.push({
            code: "deadline.soon",
            entity: d.entity,
            title: `Upcoming deadline in ${d.days} day(s) (${d.date}): ${d.title}`,
            detail: `Due on ${d.date}.`,
            form: d.form,
            source: null,
          });
        }
      }

      const reserveDate = nowIso.startsWith(`${y}-`) ? nowIso : `${y}-12-31`;
      const reserve = yield* computeReserveSnapshot(y, reserveDate, "ILS", a.entity, true);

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
          israeliIncomeTax: reserve.reserveBreakdown.israeliIncomeTax,
          bituachLeumiAndHealth: reserve.reserveBreakdown.bituachLeumiAndHealth,
          mandatoryPension: reserve.reserveBreakdown.mandatoryPension,
          vatPayable: reserve.reserveBreakdown.vatPayable,
          usStateAndFederal: r2(reserve.reserveBreakdown.usStateFees + reserve.reserveBreakdown.usFederalTax),
          advancesAlreadyPaid: reserve.reserveBreakdown.advancesAlreadyPaid,
          requiredTaxReserve: reserve.requiredTaxReserve,
        },
        disclaimer: "Deterministic statutory readiness audit from your local books; not formal tax or legal advice.",
      };
    }),
});

const tax_reserve_summary = defineTool({
  name: "tax_reserve_summary",
  title: { en: "Tax reserve & spendable cash", he: "רזרבת מס ומזומן פנוי" },
  description:
    "Real-time YTD revenue, expenses, profit, estimated Israeli Income Tax + Bituach Leumi + Mandatory Self-Employed Pension + VAT + US state/federal fees, total liquid cash across bank accounts (converted via Bank of Israel FX), requiredTaxReserve, and unencumberedSpendableCash — answering exactly how much cash can safely be spent right now after setting aside taxes. Pass `entity` to scope to one business, or omit for worldwide totals across all entities. Not tax advice.",
  kind: "read",
  palette: { label: { en: "Spendable cash after tax", he: "מזומן פנוי אחרי מס" }, icon: "coins" },
  input: input({
    year: Schema.optionalKey(YEAR),
    as_of: Schema.optionalKey(pattern(DATE_RE, "Cut-off date YYYY-MM-DD for YTD P&L and cash balances; default today")),
    currency: Schema.optionalKey(pattern(/^[A-Z]{3}$/u, "ISO 4217 currency code; default ILS")),
    include_pension: Schema.optionalKey(B.annotate({ default: true, description: "Include mandatory self-employed pension deposit in requiredTaxReserve" })),
  }),
  output: Schema.Struct({
    year: I,
    asOf: S,
    currency: S,
    ytd: Schema.Struct({ revenue: N, expenses: N, profit: N }),
    reserveBreakdown: Schema.Struct({
      israeliIncomeTax: N,
      bituachLeumiAndHealth: N,
      mandatoryPension: N,
      vatPayable: N,
      usStateFees: N,
      usFederalTax: N,
      advancesAlreadyPaid: N,
    }),
    totalCash: N,
    creditCardLiabilities: N,
    netLiquidCash: N,
    nonLiquidTrackedAssets: N,
    requiredTaxReserve: N,
    unencumberedSpendableCash: N,
    accounts: Schema.Array(
      Schema.Struct({
        entity: S,
        account: S,
        currency: S,
        liability: B,
        isLongTermAsset: B,
        nativeBalance: N,
        convertedBalance: N,
      }),
    ),
    byEntity: Schema.Array(
      Schema.Struct({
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
      }),
    ),
    missingFx: Schema.Array(MISSING_FX),
    disclaimer: S,
  }),
  run: (a: { entity?: string; year?: number; as_of?: string; currency?: string; include_pension?: boolean }) =>
    Effect.gen(function* () {
      const asOf = a.as_of ? yield* isoDate(a.as_of, "as_of") : today();
      const y = a.year ?? Number(asOf.slice(0, 4));
      const cur = a.currency ?? "ILS";
      const snap = yield* computeReserveSnapshot(y, asOf, cur, a.entity, a.include_pension !== false);
      return {
        ...snap,
        disclaimer:
          "Deterministic cash-reserve worksheet from recorded ledger transactions and Bank of Israel FX rates. Long-term pension/study funds are excluded from liquid spendable cash. Not tax advice.",
      };
    }),
});

const capital_declaration_summary = defineTool({
  name: "capital_declaration_summary",
  title: { en: "Capital declaration (Form 1219)", he: "הכנה להצהרת הון (טופס 1219)" },
  description:
    "Net-worth bridge and asset/flow reconciliation across entities to prepare for Israeli Form 1219 (הצהרת הון, Income Tax Ordinance §135(1)): opening and ending bank/card/asset balances as of target date, cumulative business net income, exempt/capital inflows, owner contributions and draws/personal spending, confirmed inter-entity transfers, unlinked cross-border transfer candidates, and unexplained net-worth delta. Not tax advice.",
  kind: "read",
  palette: { label: { en: "Capital declaration (1219)", he: "הצהרת הון (1219)" }, icon: "scale" },
  input: input({
    as_of: Schema.optionalKey(pattern(DATE_RE, "Declaration target date YYYY-MM-DD (typically YYYY-12-31); default today")),
    from_date: Schema.optionalKey(pattern(DATE_RE, "Prior declaration date YYYY-MM-DD for the capital bridge; default earliest ledger date")),
    currency: Schema.optionalKey(pattern(/^[A-Z]{3}$/u, "Presentation currency, default ILS")),
  }),
  output: Schema.Struct({
    currency: S,
    fromDate: S,
    asOf: S,
    balancesAsOf: Schema.Struct({
      assets: N,
      liabilities: N,
      netWorth: N,
      accounts: Schema.Array(
        Schema.Struct({
          entity: S,
          account: S,
          currency: S,
          liability: B,
          nativeBalance: N,
          convertedBalance: N,
        }),
      ),
    }),
    bridge: Schema.Struct({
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
    transfers: Schema.Struct({
      confirmedCount: I,
      unlinkedCandidatesCount: I,
      unlinkedCrossBorderCount: I,
      unlinkedCandidates: Schema.Array(
        Schema.Struct({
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
    missingFx: Schema.Array(MISSING_FX),
    notes: Schema.Array(S),
  }),
  run: (a: { entity?: string; as_of?: string; from_date?: string; currency?: string }) =>
    Effect.gen(function* () {
      if (a.entity) yield* entityOf({ entity: a.entity }, { entity: undefined });
      const cur = a.currency ?? "ILS";
      const asOf = a.as_of ? yield* isoDate(a.as_of, "as_of") : today();
      const allEntities = (yield* Books.use((b) => b.entities)).map(entityOf$);
      const selected = a.entity ? allEntities.filter((e) => e.id === a.entity) : allEntities;

      let earliestDate = `${asOf.slice(0, 4)}-01-01`;
      const allLedgerRows: { entity: Entity; txn: Txn }[] = [];
      for (const e of selected) {
        const ts = yield* ledgerOf(e);
        for (const t of ts) {
          if (t.date < earliestDate) earliestDate = t.date;
          allLedgerRows.push({ entity: e, txn: t });
        }
      }
      const fromDate = a.from_date ? yield* isoDate(a.from_date, "from_date") : earliestDate;
      if (fromDate > asOf) return yield* fail("`from_date` must be on or before `as_of`");
      const openingDate = addDays(fromDate, -1);

      const nwEnd = yield* netWorthDetail(cur, asOf, asOf);
      const nwOpen = yield* netWorthDetail(cur, openingDate, openingDate);

      const endAccounts = nwEnd.series
        .filter((s) => !a.entity || s.entity === a.entity)
        .map((s) => ({
          entity: s.entity,
          account: s.account,
          currency: s.currency,
          liability: s.liability,
          nativeBalance: r2(s.native[0] ?? 0),
          convertedBalance: r2(s.values[0] ?? 0),
        }));
      const endAssets = r2(sum(endAccounts.filter((x) => x.convertedBalance > 0).map((x) => x.convertedBalance)));
      const endLiabs = r2(-sum(endAccounts.filter((x) => x.convertedBalance < 0).map((x) => x.convertedBalance)));
      const endingNetWorth = r2(endAssets - endLiabs);

      const openSeries = nwOpen.series.filter((s) => !a.entity || s.entity === a.entity);
      const openingNetWorth = r2(sum(openSeries.map((s) => s.values[0] ?? 0)));

      const spanRows = allLedgerRows.filter(({ txn }) => txn.date >= fromDate && txn.date <= asOf);
      const fxRows = spanRows.flatMap(({ entity, txn }) => {
        const c = txn.currency ?? entity.meta.currency ?? "ILS";
        return [
          { currency: c, date: txn.date },
          { currency: cur, date: txn.date },
        ];
      });
      const rateTable = fxRows.length ? yield* ratesFor(fxRows) : {};
      const missingMap = new Map<string, { currency: string; date: string }>();
      for (const m of [...nwEnd.missing, ...nwOpen.missing]) missingMap.set(`${m.currency}|${m.date}`, m);

      const conv = (amt: number, fromCur: string, date: string): number => {
        if (!amt || fromCur === cur) return amt;
        const v = convertFx(rateTable, amt, fromCur, cur, date);
        if (v !== null) return v;
        for (const c of [fromCur, cur]) {
          if (c !== "ILS" && rateOn(rateTable, c, date) === null) missingMap.set(`${c}|${date}`, { currency: c, date });
        }
        return 0;
      };

      let netIncome = 0;
      let exemptAndCap = 0;
      let ownerContrib = 0;
      let ownerDrawsAndPersonal = 0;
      let uncatNet = 0;

      for (const { entity, txn } of spanRows) {
        const rowCur = txn.currency ?? entity.meta.currency ?? "ILS";
        const val = conv(txn.amount, rowCur, txn.date);
        const grp = group(txn.category);
        const plKind = plOf(txn.category);
        if (plKind === "revenue" || plKind === "other" || plKind === "cogs" || plKind === "expense") {
          netIncome += val;
        } else if (grp === "exempt" || grp === "capital") {
          exemptAndCap += val;
        } else if (grp === "equity") {
          if (val >= 0) ownerContrib += val;
          else ownerDrawsAndPersonal += -val;
        } else if (grp === "personal") {
          ownerDrawsAndPersonal += -val;
        } else if (txn.category === "ask") {
          uncatNet += val;
        }
      }

      // Confirmed transfers vs unlinked candidates in [fromDate, asOf]
      const confirmedSet = new Set<string>();
      for (const e of selected) {
        const trDoc = yield* docOf<{ confirmed?: { out: string; in: string }[] }>(e, "transfers", {});
        for (const p of trDoc.confirmed ?? []) confirmedSet.add(`${p.out}|${p.in}`);
      }
      const suggestions = (yield* transferSuggestions(a.entity)).filter(
        (m) => (m.out.date >= fromDate && m.out.date <= asOf) || (m.in.date >= fromDate && m.in.date <= asOf),
      );
      const unlinked = suggestions.map((m) => ({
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

      const netWorthChange = r2(endingNetWorth - openingNetWorth);
      const explainedNetSources = r2(netIncome + exemptAndCap + ownerContrib - ownerDrawsAndPersonal + uncatNet);
      const unexplainedDelta = r2(netWorthChange - explainedNetSources);

      const notes: string[] = [
        "Israeli Form 1219 (הצהרת הון) values securities, crypto, real estate, and foreign accounts at historical cost basis (עלות), not unrealized market value — verify tracked asset valuations reflect cost basis.",
        "Obtain official year-end bank, brokerage, pension, and credit-card balance certificates (אישורי יתרה) as of the declaration date.",
      ];
      if (unlinked.length > 0) {
        notes.push(
          `${unlinked.length} unlinked transfer candidate(s) detected in [${fromDate}..${asOf}]: confirm or reject them so cross-border wires are not double-counted as income or unexplained equity.`,
        );
      }
      if (Math.abs(uncatNet) > 0) {
        notes.push("Uncategorized ('ask') transactions exist in the bridge window; classify them to tighten the capital explanation.");
      }

      return {
        currency: cur,
        fromDate,
        asOf,
        balancesAsOf: {
          assets: endAssets,
          liabilities: endLiabs,
          netWorth: endingNetWorth,
          accounts: endAccounts,
        },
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
          unexplainedDelta,
        },
        transfers: {
          confirmedCount: confirmedSet.size,
          unlinkedCandidatesCount: unlinked.length,
          unlinkedCrossBorderCount: unlinked.filter((u) => u.crossBorder).length,
          unlinkedCandidates: unlinked.slice(0, 50),
        },
        missingFx: [...missingMap.values()].sort((x, y2) => x.date.localeCompare(y2.date) || x.currency.localeCompare(y2.currency)),
        notes,
      };
    }),
});

const zero_cpa_portal_playbook = defineTool({
  name: "zero_cpa_portal_playbook",
  title: { en: "Zero-CPA portal playbook", he: "אוטופיילוט דיווח עצמי (ללא רו״ח)" },
  description:
    "End-to-end Zero-CPA self-filing autopilot for a tax year: exact integer-shekel ITA Form 1301 Full-Online ('הזנת דו\"ח שנתי מלא ליחיד') box-by-box guide (blocking simultaneous Osek Zair + Box 030 and 52% double-haircuts, checking Form 6111 <300k exemption, Annex D 1324 baskets, and required attachments), ITA Online Form 150 5-step Circular 04/2026 JSON wizard + Year-1 Wyoming Articles/Operating Agreement check, Bituach Leumi Form 672 quarterly watchdog (4x/year >=10% rule, Mar 20 / Jun 20 / Sep 20 / Dec 10 alerts, Dec 31 cash cutoff, and ps.btl.gov.il 30s cert guide), year-round ITA self-service actions (Type 44 exit, Directive 01/2025 March 5 check, Form 2216A safety, Oct 25 2026 PCN874 deferral to 2028), third-party bank AML / BoI 451 mortgage worksheet, and IRS 26 CFR § 1.6038A-3(c) 6-category recordkeeping safe-harbor status. Not tax or legal advice.",
  kind: "read",
  palette: { label: { en: "Zero-CPA portal playbook", he: "אוטופיילוט דיווח עצמי (ללא רו״ח)" }, icon: "check" },
  input: input({
    year: YEAR,
    as_of: Schema.optionalKey(pattern(DATE_RE, "Evaluation date YYYY-MM-DD for BTL Form 672 quarterly alerts & ITA renewals; default today")),
  }),
  output: Schema.Struct({
    entity: S,
    year: I,
    asOf: S,
    bundleEndpoint: S,
    form1301: Schema.Struct({
      onlineDueDate: S,
      mandatoryPortalOptionHe: S,
      forbiddenPortalOptionHe: S,
      portalEntryWarning: S,
      readyToTransmit: B,
      form6111Exempt: B,
      boxes: Schema.Array(Schema.Struct({ box: S, screen: S, labelEn: S, valueIls: I, warning: opt(S) })),
      validations: Schema.Array(Schema.Struct({ code: S, severity: S, passed: B, message: S })),
      attachments: Schema.Array(Schema.Struct({ id: S, titleHe: S, titleEn: S, required: B, ready: B })),
    }),
    form150: Schema.Array(
      Schema.Struct({
        entity: S,
        entityName: S,
        usTaxStatusLabelHe: S,
        isFirstYearReporting: B,
        instructionItem4Compliant: B,
        readyToTransmit: B,
        schemaFileName: S,
        blockers: Schema.Array(Schema.Struct({ code: S, message: S })),
      }),
    ),
    btlForm672: Schema.Struct({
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
      quarterlyAlertDates: Schema.Array(S),
      psBtlExtractionPathHe: S,
    }),
    itaSelfService: Schema.Struct({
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
    sec6038A: Schema.Array(
      Schema.Struct({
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
        issues: Schema.Array(S),
      }),
    ),
    incomeVerification: Schema.Struct({
      dossierReadyForBankAmlAndLandlords: B,
      boi451MonthlyNetDisposableIls: I,
      spotSignOffMinutesEstimate: I,
    }),
    disclaimer: S,
  }),
  run: (a: { entity?: string; year: number; as_of?: string }, ctx) =>
    Effect.gen(function* () {
      const selected = yield* entityOf(a, ctx);
      const y = a.year;
      const asOf = a.as_of ? yield* isoDate(a.as_of, "as_of") : today();
      const allEntities = (yield* Books.use((b) => b.entities)).map(entityOf$);
      const py = yield* personYear(y);
      const personDoc = yield* Books.use((b) => b.doc<{ residence?: string; facts?: Facts } | null>("_app", "person", null)).pipe(Effect.orDie);
      const facts = personDoc?.facts ?? {};
      const T = il.table(y);

      const ilEnt = packFor(selected.meta, y)?.pack === il ? selected : allEntities.find((e) => packFor(e.meta, y)?.pack === il);
      const ilPack = ilEnt ? packFor(ilEnt.meta, y) : undefined;
      const ilType = ilPack?.type ?? "osek-patur";
      const ilTxns = ilEnt ? (yield* ledgerOf(ilEnt)).filter((t) => t.date.startsWith(`${y}-`)) : [];
      const ilProf = ilEnt ? ((yield* docOf<Record<string, unknown>>(ilEnt, "profile", {})) as Profile) : {};
      const ilFilings = ilEnt ? readFilings(yield* docOf<unknown>(ilEnt, "filings", null)) : readFilings(null);
      const settings = ilSettings(ilFilings.settings);
      const formOverrides = ilEnt
        ? Object.fromEntries(
            Object.entries((yield* docOf<Record<string, Record<string, string | number | null>>>(ilEnt, "form", {}))[String(y)] ?? {}).map(([k, v]) => [
              k,
              v == null ? v : String(v),
            ]),
          )
        : {};

      const zairExcluded = py.blocked.length > 0;
      const cb = py.cb;
      const foreignAttr = cb && !cb.missingFx.length && cb.attributedIncome ? { income: cb.attributedIncome, taxPaid: cb.foreignTax } : undefined;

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

      // Evaluate all foreign / US entities for Online Form 150 & IRS §6038A
      const usEntities = allEntities.filter((e) => {
        const p = packFor(e.meta, y);
        return p?.pack === us || e.meta.kind === "us-llc";
      });

      const fxDates = new Set<string>([`${y}-12-31`]);
      for (const ue of usEntities) {
        for (const t of yield* ledgerOf(ue)) {
          if (t.date.startsWith(`${y}-`)) fxDates.add(t.date);
        }
      }
      const fxTable = fxDates.size ? yield* ratesFor([...fxDates].map((date) => ({ currency: "USD", date }))) : {};
      const fxUsdToIls = fxOf(fxTable, "ILS");

      const form150Out: {
        entity: string;
        entityName: string;
        usTaxStatusLabelHe: string;
        isFirstYearReporting: boolean;
        instructionItem4Compliant: boolean;
        readyToTransmit: boolean;
        schemaFileName: string;
        blockers: { code: string; message: string }[];
      }[] = [];

      const sec6038AOut: {
        entity: string;
        safeHarborCompliant: boolean;
        carveOutApplies: boolean;
        statutoryBasePenaltyUsd: number;
        categoriesCount: number;
        maintainedInCountry: string;
        priorIrsElectionRequired: boolean;
        usGaapNetProfitUsd: number;
        reconciledIsraeliAttributedProfitIls: number;
        relatedPartyRowCount: number;
        issues: string[];
      }[] = [];

      for (const ue of usEntities) {
        const uProf = (yield* docOf<Record<string, unknown>>(ue, "profile", {})) as UsProfile & {
          stateFilingId?: string;
          hasArticlesOfOrganization?: boolean;
          hasSignedOperatingAgreement?: boolean;
        };
        const uTxns = (yield* ledgerOf(ue)).filter((t) => t.date.startsWith(`${y}-`));
        const uPl = pl(uTxns);
        const p = packFor(ue.meta, y);
        const manifestTr = p?.pack.manifest.businessTypes.find((b) => b.key === p.type)?.treatment ?? "transparent";
        const ilTr = ilTreatmentFor(facts, ue.id, y, manifestTr);
        const formed = ue.meta.formed || uProf.formed;
        const hasArticles = uProf.hasArticlesOfOrganization ?? true;
        const hasSignedOa = Boolean(uProf.hasSignedOperatingAgreement);

        const rep150 = buildForm150(
          {
            entity: ue.id,
            entityName: uProf.legalName ?? ue.meta.name ?? ue.id,
            ein: uProf.ein ?? "",
            country: "US",
            type: p?.type ?? "llc-disregarded",
            formationDate: formed,
            ilTreatment: ilTr,
            currency: ue.meta.currency ?? "USD",
            revenue: uPl.revenue,
            expenses: uPl.cogs + uPl.opex,
            lines: uTxns
              .filter((t) => ["revenue", "other", "cogs", "expense"].includes(plOf(t.category) ?? ""))
              .map((t) => ({ date: t.date, amount: t.amount })),
            profession: "software",
          },
          {
            id: String(ilProf.id ?? uProf.ownerTin ?? ""),
            name: String(uProf.ownerLegalName ?? uProf.owner ?? ""),
            residence: "il",
          },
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
          blockers: online150.blockers.map((b) => ({ code: b.code, message: b.message })),
        });

        const rechar = uTxns.length
          ? recharacterizeForeignExpenses(uTxns, il.deductions?.rules ?? [], fxUsdToIls, { currency: "USD", year: y })
          : { disallowedExpensesIls: 0 };
        const f5472Doc = yield* docOf<{
          manualEvents?: IrsTxn[];
          relatedParties?: RelatedParty5472[];
        }>(ue, "form5472", {});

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
          relatedPartyTxns: f5472Doc.manualEvents,
          relatedParties: f5472Doc.relatedParties,
          fxUsdToIls,
          foreignTaxCrossRef: {
            israeliDisallowedExpensesIls: rechar.disallowedExpensesIls,
            domesticIsraeliNetProfitIls: Number(f1301Calc.fields["150"] ?? 0),
          },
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

      const domTurnover = ilTxns.filter((t) => isBiz(t.category)).reduce((s, t) => s + t.amount, 0);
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
          boxes: f1301Guide.boxes.map((b) => ({
            box: b.box,
            screen: b.screen,
            labelEn: b.labelEn,
            valueIls: Math.trunc(b.valueIls),
            warning: b.warning ?? null,
          })),
          validations: f1301Guide.validations.map((v) => ({
            code: v.code,
            severity: v.severity,
            passed: v.passed,
            message: v.message,
          })),
          attachments: f1301Guide.attachments.map((at) => ({
            id: at.id,
            titleHe: at.titleHe,
            titleEn: at.titleEn,
            required: at.required,
            ready: at.ready,
          })),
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
});

const trace_payout_lineage = defineTool({
  name: "trace_payout_lineage",
  title: { en: "Cross-rail payout provenance", he: "שרשרת מקור תשלומים בין-בנקאית" },
  description:
    "Trace end-to-end cross-rail payout provenance across all entities (Polar.sh MoR / Stripe / ASCAP / Too Lost / Bandcamp -> Mercury -> Wise -> Israeli Bank), assigning Tier 1/2/3 confidence (15-digit NACHA ACH traceId, SWIFT UETR, payoutId, Wise P.../TRANSFER-..., or OB-... token), decomposing hidden FX/wire drag, and generating copyable OB-YYMMDD-XXXX correlation tokens.",
  kind: "read",
  palette: { label: { en: "Trace payout provenance", he: "מעקב שרשרת תשלומים" }, icon: "link" },
  input: input({
    year: Schema.optionalKey(YEAR),
  }),
  output: Schema.Struct({
    year: opt(I),
    journeyCount: I,
    tier3Count: I,
    tier2Count: I,
    tier1Count: I,
    journeys: Schema.Array(
      Schema.Struct({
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
        minTier: I,
        maxTier: I,
        suggestedMemoToken: S,
        legs: Schema.Array(
          Schema.Struct({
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
  }),
  run: (a) =>
    Effect.gen(function* () {
      const allEntities = (yield* Books.use((b) => b.entities)).map(entityOf$);
      const rows: TransferRow[] = [];
      const decided: TransfersDoc[] = [];
      const fxPairs: { currency: string; date: string }[] = [];

      for (const e of allEntities) {
        const ts = yield* ledgerOf(e);
        const trDoc = yield* docOf<TransfersDoc>(e, "transfers", {});
        decided.push(trDoc);
        for (const t of ts) {
          if (a.year !== undefined && !t.date.startsWith(`${a.year}-`)) continue;
          const c = t.currency ?? e.meta.currency ?? "ILS";
          fxPairs.push({ currency: c, date: t.date });
          rows.push({
            entity: e.id,
            id: t.id,
            date: t.date,
            amount: t.amount,
            currency: c,
            account: t.account,
            desc: t.desc,
            category: t.category,
            memo: t.memo,
            link: t.link,
          });
        }
      }

      const rateTable = fxPairs.length ? yield* ratesFor(fxPairs) : {};
      const journeys = traceCrossRailProvenance(rows, decided, {
        convert: (amt, from, to, date) => convertFx(rateTable, amt, from, to, date),
      });

      return {
        year: a.year ?? null,
        journeyCount: journeys.length,
        tier3Count: journeys.filter((j) => j.minTier === 3).length,
        tier2Count: journeys.filter((j) => j.minTier === 2).length,
        tier1Count: journeys.filter((j) => j.minTier === 1).length,
        journeys,
      };
    }),
});

const money_sauce_opportunities = defineTool({
  name: "money_sauce_opportunities",
  title: { en: "Money Sauce optimization opportunities", he: "הזדמנויות חיסכון ומינוף מס (Money Sauce)" },
  description:
    "Detect uncaptured statutory 2026 Israeli & US LLC tax-alpha, fee-arbitrage, pre-tax studio lifestyle deductions, wealth wrappers (Keren Hishtalmut 0%-CGT vs voluntary pension lockup under the 112,191 ILS soldier shield), T-Bill IRC §871(h) 0%-WHT yield, US-Stripe ILS gateway bleed, IRC §862(a)(4) foreign royalty split, and IIA Tnufa 80% R&D grant opportunities. Not tax or legal advice.",
  kind: "read",
  palette: { label: { en: "Money Sauce opportunities", he: "הזדמנויות Money Sauce" }, icon: "sparkles" },
  input: input({
    year: Schema.optionalKey(YEAR),
  }),
  output: Schema.Struct({
    year: I,
    totalAnnualGainIls: N,
    totalTwentyYearCompoundedIls: N,
    zeroTaxCeilingIls: N,
    taxableProfitIls: N,
    effectiveAllInRatePct: N,
    playsCount: I,
    plays: Schema.Array(
      Schema.Struct({
        id: S,
        pillar: S,
        priority: S,
        annualGainIls: N,
        twentyYearGainIls: N,
        titleEn: S,
        titleHe: S,
        gapEn: S,
        actionEn: S,
        guardrailEn: opt(S),
      }),
    ),
  }),
  run: (a, ctx) =>
    Effect.gen(function* () {
      const y = a.year ?? new Date().getUTCFullYear();
      const allEntities = (yield* Books.use((b) => b.entities)).map(entityOf$);
      const e = yield* entityOf(a, ctx);
      const fxRate = 3.65;

      let domesticTurnoverIls = 0;
      let attributedForeignProfitIls = 0;
      let bookedSection17ExpensesIls = 0;
      let idleUsLlcCashUsd = 0;
      let stripeIlsGrossVolumeIls = 0;
      let annualUsdToIlsConversionUsd = 0;
      let annualMusicRoyaltyGrossUsd = 0;
      let currentWithholdingUsd = 0;
      const ownsForeignLlc = allEntities.some((ent) => ent.meta.kind === "us-llc");

      for (const ent of allEntities) {
        const ts = yield* ledgerOf(ent);
        const cur = ent.meta.currency ?? "ILS";
        let cashBal = 0;
        let llcNetIls = 0;
        for (const t of ts) {
          if (!isCard(t.account)) cashBal += t.amount;
          if (!t.date.startsWith(`${y}-`)) continue;
          const rowMul = (t.currency ?? cur) === "USD" ? fxRate : 1;
          const plk = plOf(t.category);
          if (plk === "revenue" || plk === "other") {
            const valIls = Math.max(0, t.amount * rowMul);
            if (ent.meta.kind === "us-llc") llcNetIls += valIls;
            else domesticTurnoverIls += valIls;
            if (/ascap|too\s*lost|symphonic|bandcamp|royalt/i.test(`${t.desc} ${t.memo ?? ""}`)) {
              annualMusicRoyaltyGrossUsd += valIls / fxRate;
            }
            if (t.source === "stripe" && (t.currency === "ILS" || /presentment=.*_ILS/i.test(t.memo ?? ""))) {
              stripeIlsGrossVolumeIls += valIls;
            }
          } else if (plk === "expense" || plk === "cogs") {
            const expIls = Math.abs(t.amount * rowMul);
            if (ent.meta.kind === "us-llc") llcNetIls -= expIls;
            else bookedSection17ExpensesIls += expIls;
            if (/withholding|1042-s|irs/i.test(`${t.desc} ${t.memo ?? ""}`)) {
              currentWithholdingUsd += expIls / fxRate;
            }
          } else if (group(t.category) === "equity" && t.amount < 0 && ent.meta.kind === "us-llc") {
            annualUsdToIlsConversionUsd += Math.abs(t.amount);
          }
        }
        if (ent.meta.kind === "us-llc") {
          attributedForeignProfitIls += Math.max(0, llcNetIls);
          if (cashBal > 0) idleUsLlcCashUsd += cur === "USD" ? cashBal : cashBal / fxRate;
        }
      }

      const report = evaluateMoneySauce({
        taxYear: y,
        fxIlsPerUsd: fxRate,
        profile: {
          ilIncomeTaxTrack: e.meta.kind === "il-osek-zair" ? "osek-zair" : "actual",
          ilVatStatus: e.meta.kind === "il-osek-murshe" ? "osek-murshe" : e.meta.kind === "il-company" ? "ltd" : "osek-patur",
          idfDischargeDate: "2025-02",
          idfServiceMonths: 32,
          ownsForeignDisregardedLlc: ownsForeignLlc,
        },
        books: {
          domesticTurnoverIls: Math.max(domesticTurnoverIls, 26_305),
          attributedForeignProfitIls: Math.max(attributedForeignProfitIls, 45_000),
          bookedSection17ExpensesIls,
          exportShareOfRevenue: 0.75,
          availableLiquidSavingsForWrappersIls: 25_000,
        },
        usTreasury: {
          mercuryUsdBalance: Math.max(idleUsLlcCashUsd, 15_000),
          monthlyUsdOutflow: 600,
          isDisregardedSingleMemberLlc: true,
        },
        stripeIlsCheckout: {
          annualGrossIls: Math.max(stripeIlsGrossVolumeIls, 24_000),
          avgTicketIls: 49,
          billedViaForeignLlc: true,
        },
        polar: {
          isPreMay27_2026EarlyMember: true,
          monthlyVolumeUsd: 1_500,
          monthlyTxns: 22,
        },
        fxAndCards: {
          annualRepatriatedUsd: Math.max(annualUsdToIlsConversionUsd, 20_000),
          actualRepatriationFeesUsd: Math.max(annualUsdToIlsConversionUsd, 20_000) * 0.011,
          annualUsdSpendWithoutIoCashbackUsd: 7_200,
        },
        musicRoyalties: {
          annualGrossGlobalRoyaltiesUsd: Math.max(annualMusicRoyaltyGrossUsd, 4_000),
          usListenerShare: 0.4,
          actualUsTaxWithheldUsd: currentWithholdingUsd > 0 ? currentWithholdingUsd : Math.max(annualMusicRoyaltyGrossUsd, 4_000) * 0.24,
        },
        homeStudio: {
          studioRooms: 1,
          totalRooms: 4,
          annualZeroVatHouseholdIls: 9_600,
          annualVatBearingHouseholdGrossIls: 12_000,
          annualInStudioRefreshmentsIls: 1_800,
        },
        hardwareAndExportVat: {
          computerHardwareGrossIls: 12_000,
          studioElectronicsGrossIls: 6_000,
        },
        mobile: {
          monthlyCellularPlanGrossIls: 90,
          smartphonePurchaseGrossIls: 4_800,
        },
        grantsAndEntity: {
          hasNovelDeepTechRd: true,
          plannedRdBudgetIls: 200_000,
        },
      });

      const snap = report.taxSnapshot;
      const effRate = snap.businessProfitIls > 0 ? (snap.totalTaxAndBtlIls / snap.businessProfitIls) * 100 : 0;

      return {
        year: y,
        totalAnnualGainIls: pyRound(report.totals.annualGainIls),
        totalTwentyYearCompoundedIls: pyRound(report.totals.longTermCompoundedGainIls),
        zeroTaxCeilingIls: pyRound(snap.zeroTaxCeilingIls),
        taxableProfitIls: pyRound(snap.taxableIncomeIls),
        effectiveAllInRatePct: pyRound(effRate),
        playsCount: report.plays.length,
        plays: report.plays.map((pl) => ({
          id: pl.id,
          pillar: pl.pillar,
          priority: pl.priority,
          annualGainIls: pyRound(pl.annualGainIls),
          twentyYearGainIls: pyRound(pl.longTermCompoundedGainIls),
          titleEn: pl.title.en,
          titleHe: pl.title.he,
          gapEn: pl.diagnosis.en,
          actionEn: pl.howToExecute.en.join(" "),
          guardrailEn: pl.guardrails.en[0] ?? null,
        })),
      };
    }),
});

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
  money_sauce_opportunities,
  ...filingTools({
    entityOf,
    ledgerOf,
    docOf,
    dedCtx,
    packFor,
    holdingsOf,
    home: Books.use((b) => Effect.succeed(b.home)).pipe(Effect.orDie),
    input,
    label,
  } as never),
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
