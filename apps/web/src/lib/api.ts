// Typed client for the local server's HTTP API (identical in books.py and apps/server; docs/architecture.md § HTTP API).
// Stateless: the books store (stores/books.svelte.ts) decides which entity and what to do with the State that comes back.
import type { AssetAccount, AssetKind, AssetValuation, CryptoChain, EntityMeta, RuleInput, StatementCheck, Txn } from "@openbooks/schema";

export type Entity = { id: string } & EntityMeta;
export type NeedsYouReason = "otp" | "auth" | "expired" | "password" | "blocked" | "link";
export type NeedsYouAction = "code" | "reconnect";
export interface NeedsYou {
  reason: NeedsYouReason;
  action: NeedsYouAction;
}
export interface SyncRun {
  startedAt: string;
  endedAt: string;
  ok: boolean;
  error?: string | null;
  rowsAdded: number;
  auto?: boolean;
}
export interface Connection {
  provider: string;
  type: string;
  connected: boolean;
  pending: boolean;
  linkToken?: string;
  authUrl?: string;
  expiresAt?: string;
  lastSync: string | null;
  lastError: string | null;
  needsYou?: NeedsYou | null;
  history?: SyncRun[];
  accounts: unknown[];
  file: string;
}
export interface AllConnection extends Connection {
  entity: string;
  entityName: string;
  entityFlag: string;
}
export interface AllConnectionsResponse {
  entities: Entity[];
  connections: AllConnection[];
}
export interface MoveConnectionResponse {
  ok: true;
  from: string;
  to: string;
  provider: string;
  movedFile: string | null;
}
/** GET /api/state and every write's answer (books.py state()). Phase 3 may add fields, never rename. */
export interface State {
  entity: Entity;
  entities: Entity[];
  txns: Txn[];
  checks: StatementCheck[];
  form: Record<string, Record<string, string>>; // year → box → value
  profile: Record<string, any>;
  rules: RuleInput[]; // [match, account] tuples and/or { when, then } rules; run them through core normalizeRule
  years: number[];
  proofs: Record<string, string[]>; // year → PDF names
  unreadable: string[];
  docs: Record<string, any>; // invoices, journal, customers, planner, csv-profiles, …
  attachments: Record<string, string[]>; // txn id → file names
  taxTables: Record<string, Record<string, any>>; // country → year → table (taxtables.json / _app overrides)
  inbox: string[];
  connections: Connection[];
  /** The close date kept a bank import out of the closed period; splits a re-import broke (shown unsplit). */
  integrity?: {
    closedImport: { at: string; close: string; added: number; removed: number; changed: number } | null;
    brokenSplits: string[];
  };
}
/** No books yet: the app shows setup. */
export interface NoBooks {
  entities: [];
  setup: true;
}
/** Live-update event from GET /api/events (`event: change`). */
export type Topic = "entities" | "meta" | "txns" | "rules" | "docs" | "statements" | "secrets" | "external";
export interface Change {
  v: number;
  entity: string | null;
  topics: Topic[];
  docs?: string[];
}

/** GET /api/networth: every entity's bank and card accounts, one end-of-day balance a day, converted to `currency` at that day's BoI rate. */
export interface NetWorth {
  currency: string;
  dates: string[];
  series: { entity: string; account: string; currency: string; liability: boolean; values: number[]; last?: number }[];
  /** Currency-days without a rate (that account counts 0 that day). */
  missing: { currency: string; date: string }[];
  excluded?: { entity: string; account: string; reason: string }[];
}
/** GET /api/flow: combined cash-flow rows across all entities, converted to `currency` at daily BoI rates. */
export interface CombinedFlowTxn {
  id: string;
  entity: string;
  entityName: string;
  flag: string;
  account: string;
  date: string;
  category: string;
  desc: string;
  who?: string;
  amount: number;
  nativeAmount: number;
  nativeCurrency: string;
}
export interface TransferJourneySide {
  ref: string;
  entity: string;
  account: string;
  date: string;
  desc: string;
  native: number;
  currency: string;
  amount: number;
}
export interface TransferJourney {
  legs: {
    out: TransferJourneySide;
    in: TransferJourneySide;
    fee: number;
    nativeFee?: number;
    feeCurrency?: string;
    rate?: number;
    code?: string;
    fxSpread?: number;
    confirmed: boolean;
  }[];
  sent: number;
  received: number;
  fee: number;
  fxSpread?: number;
}
export interface CombinedFlow {
  currency: string;
  from: string;
  to: string;
  entities: { id: string; name: string; flag: string; currency: string; accounts: string[] }[];
  txns: CombinedFlowTxn[];
  /** Money moved between your own accounts, as journeys (Mercury → Wise → One Zero); explicit bank fees and signed FX spread are cataloged per leg. */
  transfers?: { moved: number; fees: number; fxSpread?: number; pending: number; journeys: TransferJourney[] };
  monthly?: { month: string; in: number; out: number; net: number; moved: number }[];
  totals?: {
    in: number;
    out: number;
    net: number;
    uncatCount: number;
    byEntity: { id: string; name: string; flag: string; in: number; out: number; net: number; uncatCount: number }[];
  };
  missing: { currency: string; date: string }[];
}
/** A form faxed from the app, kept in the doc "filing_receipts". */
export interface FaxReceipt {
  id: string;
  year: number;
  form: string;
  provider: string;
  recipient: string;
  pageCount: number;
  pdfSha256: string;
  status: "queued" | "sent" | "completed" | "failed";
  queuedAt: string;
  completedAt: string | null;
}
/** One change that can be taken back: whose books and when. */
export interface UndoStep {
  entity: string;
  at: string;
}
/** One side of a suggested transfer (GET /api/transfers). */
export interface TransferSide {
  entity: string;
  id: string;
  date: string;
  amount: number;
  currency: string;
  account: string;
  desc: string;
  category: string;
}
export interface TransferSuggestion {
  out: TransferSide;
  in: TransferSide;
  gap: number;
  diff: number;
}
export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly data?: Record<string, unknown>,
  ) {
    super(message);
  }
}

export interface MercuryCategoryInfo {
  id: string;
  name: string;
  visibleForCardSpend?: boolean;
  visibleForOther?: boolean;
  visibleForReimbursements?: boolean;
}

export interface MercuryPushPlanPreview {
  toCreate: string[];
  toUpdate: {
    txnId: string;
    mercuryId: string;
    date: string;
    desc: string;
    amount: number;
    account: string;
    openbooksCategory: string;
    targetCategoryName: string;
    targetCategoryId: string | null;
    currentCategoryName: string | null;
    currentCategoryId: string | null;
    note?: string;
  }[];
  unchanged: number;
  unmapped: number;
}

export interface MercuryPullPlanItem {
  txnId: string;
  date: string;
  desc: string;
  amount: number;
  mercuryCategory: string;
  currentAccount: string;
  targetAccount: string;
}

export interface MercuryCategoriesResponse {
  connected: boolean;
  live: boolean;
  vaultLocked: boolean;
  liveError?: string;
  categories: MercuryCategoryInfo[];
  mapping: Record<string, string>;
  pushPlan: MercuryPushPlanPreview;
  pullPlan: MercuryPullPlanItem[];
}

export interface MercuryCategorySyncBody {
  direction: "push" | "pull";
  dryRun?: boolean;
  createMissing?: boolean;
  overwrite?: boolean;
  syncNotes?: boolean;
  mapping?: Record<string, string>;
}

export interface MercuryCategorySyncResponse {
  direction: "push" | "pull";
  dryRun: boolean;
  pushPlan?: MercuryPushPlanPreview;
  pullPlan?: MercuryPullPlanItem[];
  created?: MercuryCategoryInfo[];
  updated?: number;
  skipped?: number;
  applied?: number;
  skippedClosed?: number;
  failed?: { mercuryId?: string; txnId?: string; error: string }[];
}

/** `path` with `?e=<entity>` appended (every entity-scoped endpoint takes it). */
export const withEntity = (path: string, e: string) => (e ? `${path}${path.includes("?") ? "&" : "?"}e=${encodeURIComponent(e)}` : path);

/** fetch + JSON + error mapping. `body`: a File/Blob is sent raw, anything else as JSON; no body = GET. */
export async function request<T>(path: string, body?: unknown, onResponse?: (r: Response) => void): Promise<T> {
  const init: RequestInit =
    body === undefined
      ? {}
      : body instanceof Blob
        ? { method: "POST", body }
        : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) };
  const r = await fetch(path, init);
  onResponse?.(r);
  const d = await r.json().catch(() => ({ error: r.statusText }));
  if (!r.ok) throw new ApiError(d?.error || r.statusText, r.status, d && typeof d === "object" ? (d as Record<string, unknown>) : undefined);
  return d as T;
}

export const api = {
  state: (e: string) => request<State | NoBooks>(withEntity("/api/state", e)),
  /** Any POST /api/<x> that answers with the new State (category, rules, form, profile, meta, doc, year, taxtables, connect, sync, disconnect). */
  post: (path: string, body: unknown, e: string) => request<State>(withEntity(path, e), body),
  /** File many rows, in any of the businesses, all or nothing. Answers with the steps that take it back. */
  batch: (changes: { entity: string; ids: string[]; category: string; rule?: string }[]) => request<{ undo: UndoStep[] }>("/api/batch", { changes }),
  /** Run one of the app's tools: the same ones the AI and the command line use. Throws where the server has none (the browser-only app). */
  tool: async <T>(e: string, name: string, args: Record<string, unknown>, lang: string) =>
    (await request<{ result: T }>("/api/tools/run", { entity: e, name, args, lang })).result,
  faxSend: (
    e: string,
    body: { year: number; form: "5472+1120" | "7004"; provider: "srfax" | "sinch"; pdfBase64: string; confirm: true; credentials?: Record<string, string> },
  ) => request<{ receipt: FaxReceipt }>(withEntity("/api/fax/send", e), body),
  faxStatus: (e: string, id: string) => request<{ receipt: FaxReceipt }>(withEntity("/api/fax/status", e), { id }),
  faxConfig: (e: string) => request<{ providers: Record<string, { configured?: boolean }> }>(withEntity("/api/fax/config", e)),
  undo: (steps: UndoStep[]) => request<{ undo: UndoStep[] }>("/api/undo", { steps }),
  /** Every entity's non-secret bank connections in one unified view. */
  allConnections: () => request<AllConnectionsResponse>("/api/connections/all"),
  /** Move a bank connection (re-sealing its vault envelope under the destination entity's AAD) and its inbox sync file. */
  moveConnection: (body: { from: string; to: string; provider: string }) => request<MoveConnectionResponse>("/api/connections/move", body),
  /** Passphrase-gated reveal of one saved connection's credentials (never cached in state). */
  revealConnection: (e: string, provider: string, passphrase: string) =>
    request<{ provider: string; credentials: Record<string, string> }>(withEntity("/api/connect/reveal", e), { provider, passphrase }),
  /** Preview two-way Mercury custom category sync (reads live Mercury categories when unlocked). */
  mercuryCategories: (e: string) => request<MercuryCategoriesResponse>(withEntity("/api/mercury/categories", e)),
  /** Execute or dry-run two-way Mercury category sync (push OpenBooks -> Mercury, or pull Mercury -> OpenBooks). */
  syncMercuryCategories: (e: string, body: MercuryCategorySyncBody) =>
    request<MercuryCategorySyncResponse>(withEntity("/api/mercury/categories/sync", e), body),
  /** Add a business: { id, name, short, kind, currency, flag }. */
  createEntity: (meta: { id: string } & EntityMeta) => request<State>("/api/entity", meta),
  /** A statement or proof file. to: auto (statements → inbox, else proofs for `year`) | inbox | proofs. */
  upload: (e: string, f: File, year: number, to: "auto" | "inbox" | "proofs" = "auto", filed?: (where: string | null) => void) =>
    request<State>(withEntity(`/api/upload?to=${to}&year=${year}&name=${encodeURIComponent(f.name)}`, e), f, (r) =>
      filed?.(r.headers.get("X-OpenBooks-Filed")),
    ),
  attach: (e: string, txn: string, f: File) =>
    request<State>(withEntity(`/api/attach?txn=${encodeURIComponent(txn)}&name=${encodeURIComponent(f.name)}`, e), f),
  csvPreview: (e: string, text: string, profile?: unknown) => request<unknown>(withEntity("/api/csv-preview", e), { text, profile }),
  netWorth: (currency: string, from: string, to: string) => request<NetWorth>(`/api/networth?currency=${encodeURIComponent(currency)}&from=${from}&to=${to}`),
  flow: (currency: string, from: string, to: string) => request<CombinedFlow>(`/api/flow?currency=${encodeURIComponent(currency)}&from=${from}&to=${to}`),
  /** BoI representative rates, ILS per unit: currency → date → rate. */
  fx: (currencies: readonly string[], from: string, to: string) =>
    request<{ rates: Record<string, Record<string, number>> }>(`/api/fx?currencies=${currencies.map(encodeURIComponent).join(",")}&from=${from}&to=${to}`),
  /** Asset accounts (pensions, savings wrappers, brokerage, read-only crypto wallets) in doc("assets"). */
  assets: (e: string) => request<{ assets: AssetAccount[] }>(withEntity("/api/assets", e)),
  saveAsset: (
    e: string,
    asset: {
      id?: string;
      kind: AssetKind;
      name: string;
      provider?: string;
      currency: string;
      valuations?: AssetValuation[];
      value?: number;
      date?: string;
      address?: string;
      chain?: CryptoChain;
    },
  ) => request<State>(withEntity("/api/assets", e), asset),
  deleteAsset: (e: string, id: string) => request<State>(withEntity("/api/assets/delete", e), { id }),
  refreshAssets: (e: string, opts: { id?: string; force?: boolean } = {}, onCounts?: (c: { refreshed: number; failed: number }) => void) =>
    request<State>(withEntity("/api/assets/refresh", e), opts, (r) =>
      onCounts?.({
        refreshed: Number(r.headers.get("X-OpenBooks-Assets-Refreshed") ?? 0),
        failed: Number(r.headers.get("X-OpenBooks-Assets-Failed") ?? 0),
      }),
    ),
  importAssets: (e: string, f: File, onCounts?: (c: { added: number; updated: number; skipped: number }) => void) =>
    request<State>(withEntity(`/api/assets/import?name=${encodeURIComponent(f.name)}`, e), f, (r) =>
      onCounts?.({
        added: Number(r.headers.get("X-OpenBooks-Assets-Added") ?? 0),
        updated: Number(r.headers.get("X-OpenBooks-Assets-Updated") ?? 0),
        skipped: Number(r.headers.get("X-OpenBooks-Assets-Skipped") ?? 0),
      }),
    ),
  /** Likely transfers touching this business; `ref` ("entity/txn id"): every possible other side of one row (manual search, wider window). */
  transfers: (e: string, ref?: string) =>
    request<{ suggestions: TransferSuggestion[] }>(withEntity(ref ? `/api/transfers?ref=${encodeURIComponent(ref)}` : "/api/transfers", e)),
  packUrl: (e: string, year: number) => withEntity(`/api/pack?year=${year}`, e),
  closePackUrl: (e: string, year: number) => withEntity(`/api/close-pack?year=${year}`, e),
  laws: (opts?: { primaryOnly?: boolean; jurisdiction?: "il" | "us" | "treaty" }) => {
    const q = new URLSearchParams();
    if (opts?.primaryOnly) q.set("primary", "1");
    if (opts?.jurisdiction) q.set("jurisdiction", opts.jurisdiction);
    const qs = q.toString();
    return request<{ summary: Record<string, any>; sources: Record<string, any>[] }>(qs ? `/api/laws?${qs}` : "/api/laws");
  },
  refreshLaws: (body: { primaryOnly?: boolean; jurisdiction?: "il" | "us" | "treaty"; urls?: string[] } = {}) =>
    request<{ summary: Record<string, any>; sources: Record<string, any>[] }>("/api/laws/refresh", body),
  fileUrl: (e: string, name: string, sub = "inbox") => `/files/${e}/${sub}/${encodeURIComponent(name)}`,
};

/**
 * Subscribe to GET /api/events. Calls `onHello(v)` on (re)connect and `onChange(c)` per change.
 * Returns a stop function. If the server has no event stream (books.py answers 404), calls `onUnavailable()` once and stops.
 */
export function events(h: { onHello: (v: number) => void; onChange: (c: Change) => void; onUnavailable: () => void }): () => void {
  if (typeof EventSource === "undefined") {
    h.onUnavailable();
    return () => {};
  }
  let es: EventSource | null = null,
    retry: ReturnType<typeof setTimeout> | undefined,
    seen = false,
    stopped = false;
  const open = () => {
    es = new EventSource("/api/events");
    es.addEventListener("hello", (m) => {
      seen = true;
      h.onHello(JSON.parse(m.data).v);
    });
    es.addEventListener("change", (m) => h.onChange(JSON.parse(m.data)));
    es.onerror = () => {
      if (es?.readyState !== EventSource.CLOSED || stopped) return; // CONNECTING: the browser retries by itself
      if (!seen) return h.onUnavailable(); // never connected: no event stream on this server
      retry = setTimeout(open, 3000); // was live, then the server refused (restart): try again
    };
  };
  open();
  return () => {
    stopped = true;
    clearTimeout(retry);
    es?.close();
  };
}
