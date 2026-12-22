// Mercury v1 Categories & Transaction Metadata client + two-way category sync planner.
// Verified against docs.mercury.com:
//   GET  /api/v1/categories?limit=1000 (&start_after=...) -> { categories: MercuryCategory[], page: { nextPage, previousPage } }
//   POST /api/v1/categories -> { id, name, visibleForCardSpend, visibleForOther, visibleForReimbursements }
//   PATCH /api/v1/transaction/{transactionId} with { categoryId?: string | null, note?: string | null }
// OPENBOOKS_MERCURY_API: tests point it at a local fake; never set it otherwise (the token goes wherever it points).
import { MCAT_ACCOUNT, mcatKey } from "@openbooks/core";
import type { Txn } from "@openbooks/schema";
import { intAmount, parseJson, uid } from "../uid.ts";

export type MercuryJson = Record<string, unknown>;

export const mercuryBase = () => process.env.OPENBOOKS_MERCURY_API ?? "https://api.mercury.com/api/v1";

export const MERCURY_WRITE_SCOPE_MESSAGE =
  "Mercury API token lacks write permission (updateTransactions / categories). Create a Custom token with Categories + Update Transactions scopes at https://app.mercury.com/settings/tokens.";

export const SKIPPED_MERCURY_STATUSES = new Set(["pending", "cancelled", "failed", "reversed", "blocked"]);

export interface MercuryCategory {
  id: string;
  name: string;
  visibleForCardSpend?: boolean;
  visibleForOther?: boolean;
  visibleForReimbursements?: boolean;
}

export interface MercuryCategoryInput {
  name: string;
  visibleForCardSpend?: boolean;
  visibleForOther?: boolean;
  visibleForReimbursements?: boolean;
}

export interface MercuryTransactionPatch {
  categoryId?: string | null;
  note?: string | null;
}

export interface MercuryCategoryRetryOptions {
  maxRetries?: number;
  baseDelayMs?: number;
  jitter?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

export class MercuryCategoryError extends Error {
  readonly status?: number;
  readonly needsWriteToken: boolean;
  constructor(message: string, opts?: { status?: number; needsWriteToken?: boolean }) {
    super(message);
    this.name = "MercuryCategoryError";
    if (opts?.status !== undefined) this.status = opts.status;
    this.needsWriteToken = opts?.needsWriteToken === true;
  }
}

export const DEFAULT_ACCOUNT_TO_MERCURY_CATEGORY: Readonly<Record<string, string>> = {
  "cogs:ai-models": "AI Models & APIs",
  "cogs:hosting": "Cloud & Hosting",
  "cogs:platform-fees": "Platform Fees",
  "expense:software": "Software",
  "expense:advertising": "Advertising & Marketing",
  "expense:phone-internet": "Phone & Internet",
  "expense:bank-fees": "Bank Fees",
  "expense:equipment": "Equipment",
  "expense:travel": "Travel",
  "expense:meals": "Meals",
  "expense:professional": "Professional Services",
  "equity:owner": "Owner Draw / Contribution",
  "transfer:internal": "Internal Transfer",
  "other-income:cashback": "Cashback",
  "revenue:music-royalties": "Music Royalties",
  "revenue:plugin-sales": "Plugin Sales",
  "revenue:patreon": "Patreon",
  "revenue:services": "Services",
};

const normName = (s: string) => s.trim().toLowerCase();

const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");

/** Human-readable fallback for custom OpenBooks accounts like `expense:cloud-storage` -> `"Cloud Storage"`. */
export function humanizeAccountCategory(account: string): string {
  const slug = account.includes(":") ? account.slice(account.indexOf(":") + 1) : account;
  const words = slug
    .split(/[-_\s]+/)
    .map((w) => w.trim())
    .filter(Boolean);
  if (!words.length) return account.trim();
  return words.map((w) => w[0]!.toUpperCase() + w.slice(1)).join(" ");
}

/** Target Mercury category name for an OpenBooks ledger account (`customMapping` overrides defaults, then humanizer). */
export function accountToMercuryCategory(account: string, customMapping?: Readonly<Record<string, string>>): string {
  const mapped = customMapping?.[account]?.trim();
  if (mapped) return mapped;
  return DEFAULT_ACCOUNT_TO_MERCURY_CATEGORY[account] ?? humanizeAccountCategory(account);
}

/** Parse Mercury `Retry-After` header (delta seconds or HTTP date) into milliseconds. */
function parseRetryAfterMs(header: string | null): number | null {
  if (!header) return null;
  const trimmed = header.trim();
  if (!trimmed) return null;
  const secs = Number(trimmed);
  if (Number.isFinite(secs) && secs >= 0) return Math.round(secs * 1000);
  const dateMs = Date.parse(trimmed);
  if (Number.isFinite(dateMs)) return Math.max(0, dateMs - Date.now());
  return null;
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

async function mercuryRequest(
  token: string,
  method: "GET" | "POST" | "PATCH",
  path: string,
  opts?: {
    params?: Record<string, string | number>;
    body?: unknown;
    write?: boolean;
    retry?: MercuryCategoryRetryOptions;
  },
): Promise<MercuryJson> {
  const maxRetries = opts?.retry?.maxRetries ?? 4;
  const baseDelayMs = opts?.retry?.baseDelayMs ?? 250;
  const jitter = opts?.retry?.jitter ?? Math.random;
  const sleep = opts?.retry?.sleep ?? defaultSleep;
  const q = opts?.params ? new URLSearchParams(Object.entries(opts.params).map(([k, v]) => [k, String(v)])).toString() : "";
  const url = `${mercuryBase()}${path}${q ? `?${q}` : ""}`;

  for (let attempt = 0; ; attempt++) {
    let res: Response;
    try {
      res = await fetch(url, {
        method,
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: "application/json",
          ...(opts?.body !== undefined ? { "Content-Type": "application/json" } : {}),
        },
        ...(opts?.body !== undefined ? { body: JSON.stringify(opts.body) } : {}),
        redirect: "error",
        signal: AbortSignal.timeout(60_000),
      });
    } catch (e) {
      throw new MercuryCategoryError(`Can't reach Mercury: ${(e as Error)?.message ?? "network error"}`);
    }

    if (res.status === 429 && attempt < maxRetries) {
      const retryAfter = parseRetryAfterMs(res.headers.get("retry-after"));
      const fallback = baseDelayMs * 2 ** attempt;
      const base = retryAfter ?? fallback;
      const waitMs = base === 0 ? 0 : Math.min(30_000, Math.round(base + jitter() * Math.max(50, Math.round(base * 0.25))));
      await sleep(waitMs);
      continue;
    }

    if (!res.ok) {
      if (res.status === 401) {
        throw new MercuryCategoryError("Mercury refused the token (401). Check it's an active API token.", { status: 401 });
      }
      if (res.status === 403) {
        if (opts?.write) {
          throw new MercuryCategoryError(MERCURY_WRITE_SCOPE_MESSAGE, { status: 403, needsWriteToken: true });
        }
        throw new MercuryCategoryError("Mercury refused the token (403). Token lacks permission to read categories (categories scope).", { status: 403 });
      }
      throw new MercuryCategoryError(`Mercury API ${res.status} on ${path}`, { status: res.status });
    }

    const text = await res.text();
    return text.trim() ? (JSON.parse(text) as MercuryJson) : {};
  }
}

function normalizeCategory(raw: MercuryJson): MercuryCategory {
  const out: MercuryCategory = {
    id: str(raw.id),
    name: str(raw.name),
  };
  if (typeof raw.visibleForCardSpend === "boolean") out.visibleForCardSpend = raw.visibleForCardSpend;
  if (typeof raw.visibleForOther === "boolean") out.visibleForOther = raw.visibleForOther;
  if (typeof raw.visibleForReimbursements === "boolean") out.visibleForReimbursements = raw.visibleForReimbursements;
  return out;
}

/** GET /api/v1/categories?limit=1000 (cursor-paginated via `start_after` from `page.nextPage`). */
export async function fetchMercuryCategories(token: string, retry?: MercuryCategoryRetryOptions): Promise<MercuryCategory[]> {
  const out: MercuryCategory[] = [];
  let after: string | undefined;
  for (;;) {
    const data = await mercuryRequest(token, "GET", "/categories", {
      params: { limit: 1000, ...(after ? { start_after: after } : {}) },
      retry,
    });
    const rawItems = Array.isArray(data.categories) ? (data.categories as MercuryJson[]) : [];
    const items = rawItems.map(normalizeCategory).filter((c) => c.id && c.name);
    out.push(...items);
    const nxt = str((data.page as MercuryJson | null | undefined)?.nextPage);
    if (!nxt || nxt === after || !rawItems.length) return out;
    after = nxt;
  }
}

/** POST /api/v1/categories (defaults all three `visibleFor*` booleans to true). */
export async function createMercuryCategory(token: string, input: MercuryCategoryInput, retry?: MercuryCategoryRetryOptions): Promise<MercuryCategory> {
  const name = input.name.trim();
  if (!name) throw new MercuryCategoryError("Category name is required");
  const data = await mercuryRequest(token, "POST", "/categories", {
    body: {
      name,
      visibleForCardSpend: input.visibleForCardSpend ?? true,
      visibleForOther: input.visibleForOther ?? true,
      visibleForReimbursements: input.visibleForReimbursements ?? true,
    },
    write: true,
    retry,
  });
  const cat = normalizeCategory(data);
  if (!cat.id) throw new MercuryCategoryError("Mercury did not return a category ID");
  return cat.name ? cat : { ...cat, name };
}

/** PATCH /api/v1/transaction/{transactionId} (updates `categoryId` and/or `note`; `null` clears). */
export async function updateMercuryTransaction(
  token: string,
  transactionId: string,
  patch: MercuryTransactionPatch,
  retry?: MercuryCategoryRetryOptions,
): Promise<MercuryJson> {
  const id = transactionId.trim();
  if (!id) throw new MercuryCategoryError("Transaction ID is required");
  const body: MercuryJson = {};
  if (patch.categoryId !== undefined) body.categoryId = patch.categoryId;
  if (patch.note !== undefined) body.note = patch.note;
  return mercuryRequest(token, "PATCH", `/transaction/${encodeURIComponent(id)}`, {
    body,
    write: true,
    retry,
  });
}

// ---------- Planning & execution ----------

export interface MercuryPushItem {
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
}

export interface MercuryPushPlan {
  toCreate: string[];
  toUpdate: MercuryPushItem[];
  unchanged: number;
  unmapped: number;
}

export interface MercuryPullItem {
  txnId: string;
  date: string;
  desc: string;
  amount: number;
  mercuryCategory: string;
  currentAccount: string;
  targetAccount: string;
}

const UUID_OR_ID_IN_URL = /\/transactions\/([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}|[A-Za-z0-9_-]+)/;

function extractMercuryIdFromUrl(url: string | undefined): string | null {
  if (!url) return null;
  const m = UUID_OR_ID_IN_URL.exec(url);
  return m?.[1] ?? null;
}

function mercuryTxnStatusSkipped(m: MercuryJson): boolean {
  const status = str(m.status).toLowerCase();
  return status !== "" && SKIPPED_MERCURY_STATUSES.has(status);
}

function mercuryTxnCategoryName(m: MercuryJson, categoriesById: Map<string, MercuryCategory>): string | null {
  const catData = m.categoryData as MercuryJson | null | undefined;
  const fromData = str(catData?.name);
  if (fromData) return fromData;
  const fromId = str(catData?.id) || str(m.categoryId);
  if (fromId && categoriesById.has(fromId)) return categoriesById.get(fromId)!.name;
  const fromLegacy = str(m.mercuryCategory);
  return fromLegacy || null;
}

function mercuryTxnCategoryId(m: MercuryJson): string | null {
  const catData = m.categoryData as MercuryJson | null | undefined;
  return str(catData?.id) || str(m.categoryId) || null;
}

const isSplitTxn = (txn: Txn) => txn.why === "split" || txn.id.includes("~");

function buildMercuryLookup(mercuryTransactions: readonly MercuryJson[]) {
  const byId = new Map<string, MercuryJson>();
  const byUid = new Map<string, MercuryJson>();

  for (const m of mercuryTransactions) {
    const id = str(m.id);
    if (!id) continue;
    byId.set(id, m);
    if (mercuryTxnStatusSkipped(m)) continue;

    const rawDate = str(m.postedAt) || str(m.createdAt);
    const date = rawDate ? [...rawDate].slice(0, 10).join("") : "";
    const amount = typeof m.amount === "number" ? m.amount : Number(m.amount);
    if (!date || !Number.isFinite(amount)) continue;
    const desc = str(m.counterpartyName) || str(m.bankDescription);
    const baseRow = {
      date,
      amount,
      desc,
      source: "mercury",
      account: "Mercury",
      file: "",
      page: 1,
      key: id,
    };
    // Exact match for `uid()` when `parseJson` preserved integer metadata, plus both integer/float variants for plain `JSON.parse`.
    const primary = uid(intAmount({ ...baseRow }, m, "amount"));
    if (!byUid.has(primary)) byUid.set(primary, m);
    if (Number.isInteger(amount)) {
      const intKey = uid(baseRow, BigInt(amount).toString());
      const floatKey = uid(baseRow, `${amount}.0`);
      if (!byUid.has(intKey)) byUid.set(intKey, m);
      if (!byUid.has(floatKey)) byUid.set(floatKey, m);
    }
  }
  return { byId, byUid };
}

function matchMercuryTxn(txn: Txn, lookup: ReturnType<typeof buildMercuryLookup>): MercuryJson | null {
  const fromUrl = extractMercuryIdFromUrl(txn.link?.url);
  if (fromUrl) {
    const hit = lookup.byId.get(fromUrl);
    if (hit) return mercuryTxnStatusSkipped(hit) ? null : hit;
  }
  const hitByUid = lookup.byUid.get(txn.id);
  if (hitByUid) return mercuryTxnStatusSkipped(hitByUid) ? null : hitByUid;
  return null;
}

/** Parse raw Mercury inbox JSON while preserving integer-vs-float metadata for exact `uid()` matching. */
export function parseMercuryDumpTransactions(rawText: string): { accounts: MercuryJson[]; transactions: MercuryJson[]; categories: MercuryCategory[] } {
  const parsed = parseJson(rawText) as MercuryJson;
  const accounts = Array.isArray(parsed.accounts) ? (parsed.accounts as MercuryJson[]) : [];
  const transactions = Array.isArray(parsed.transactions) ? (parsed.transactions as MercuryJson[]) : [];
  const categories = Array.isArray(parsed.categories) ? (parsed.categories as MercuryJson[]).map(normalizeCategory).filter((c) => c.id && c.name) : [];
  return { accounts, transactions, categories };
}

export function buildMercuryCategoryPlan(input: {
  txns: readonly Txn[];
  mercuryTransactions: readonly MercuryJson[];
  categories: readonly MercuryCategory[];
  customMapping?: Readonly<Record<string, string>>;
  syncNotes?: boolean;
}): MercuryPushPlan {
  const categoriesByName = new Map<string, MercuryCategory>();
  const categoriesById = new Map<string, MercuryCategory>();
  for (const c of input.categories) {
    categoriesByName.set(normName(c.name), c);
    categoriesById.set(c.id, c);
  }
  const lookup = buildMercuryLookup(input.mercuryTransactions);
  const seenMercuryIds = new Set<string>();
  const toCreateMap = new Map<string, string>();
  const toUpdate: MercuryPushItem[] = [];
  let unchanged = 0;
  let unmapped = 0;

  for (const txn of input.txns) {
    if (txn.source !== "mercury") continue;
    if (isSplitTxn(txn)) continue;
    if (!txn.category || txn.category === "ask") {
      unmapped++;
      continue;
    }
    const raw = matchMercuryTxn(txn, lookup);
    if (!raw) {
      unmapped++;
      continue;
    }
    const mercuryId = str(raw.id);
    if (!mercuryId || mercuryTxnStatusSkipped(raw)) {
      unmapped++;
      continue;
    }
    if (seenMercuryIds.has(mercuryId)) continue;
    seenMercuryIds.add(mercuryId);

    const targetCategoryName = accountToMercuryCategory(txn.category, input.customMapping);
    const targetKey = normName(targetCategoryName);
    const existingTarget = categoriesByName.get(targetKey) ?? null;
    const currentCategoryName = mercuryTxnCategoryName(raw, categoriesById);
    const currentCategoryId = mercuryTxnCategoryId(raw);

    const catDiffers = existingTarget ? currentCategoryId !== existingTarget.id : !currentCategoryName || normName(currentCategoryName) !== targetKey;

    const noteText = input.syncNotes ? txn.category : undefined;
    const currentNote = str(raw.note);
    const noteDiffers = input.syncNotes === true && noteText !== undefined && currentNote !== noteText;

    if (!catDiffers && !noteDiffers) {
      unchanged++;
      continue;
    }

    if (!existingTarget && !toCreateMap.has(targetKey)) {
      toCreateMap.set(targetKey, targetCategoryName);
    }

    toUpdate.push({
      txnId: txn.id,
      mercuryId,
      date: txn.date,
      desc: txn.desc,
      amount: txn.amount,
      account: txn.account,
      openbooksCategory: txn.category,
      targetCategoryName: existingTarget?.name ?? targetCategoryName,
      targetCategoryId: existingTarget?.id ?? null,
      currentCategoryName,
      currentCategoryId,
      ...(input.syncNotes ? { note: noteText } : {}),
    });
  }

  return {
    toCreate: [...toCreateMap.values()],
    toUpdate,
    unchanged,
    unmapped,
  };
}

export interface MercuryBulkCategoryAssignment {
  transactionId: string;
  categoryId: string;
}

export interface MercuryBulkCategoryResult {
  changedIds: string[];
  unchangedIds: string[];
  skipped: { transactionId: string; reason: string }[];
}

const MERCURY_BULK_SET_CATEGORY_MAX = 1000;

/**
 * Bulk-assign custom categories to up to 1,000 Mercury transactions per request via
 * `POST /api/v1/transactions/set-category`. Automatically chunks larger batches.
 */
export async function setMercuryTransactionCategoriesBulk(
  token: string,
  assignments: readonly MercuryBulkCategoryAssignment[],
  retry?: MercuryCategoryRetryOptions,
): Promise<MercuryBulkCategoryResult> {
  const changedIds: string[] = [];
  const unchangedIds: string[] = [];
  const skipped: { transactionId: string; reason: string }[] = [];

  for (let i = 0; i < assignments.length; i += MERCURY_BULK_SET_CATEGORY_MAX) {
    const chunk = assignments.slice(i, i + MERCURY_BULK_SET_CATEGORY_MAX);
    const data = await mercuryRequest(token, "POST", "/transactions/set-category", {
      body: { assignments: chunk },
      write: true,
      retry,
    });
    if (Array.isArray(data.changedIds)) {
      for (const id of data.changedIds) changedIds.push(String(id));
    }
    if (Array.isArray(data.unchangedIds)) {
      for (const id of data.unchangedIds) unchangedIds.push(String(id));
    }
    if (Array.isArray(data.skipped)) {
      for (const item of data.skipped) {
        if (typeof item === "string") skipped.push({ transactionId: item, reason: "Skipped by Mercury" });
        else if (item && typeof item === "object") {
          const r = item as Record<string, unknown>;
          const tid = str(r.transactionId ?? r.id);
          if (tid) skipped.push({ transactionId: tid, reason: str(r.reason ?? r.error ?? r.message) || "Skipped by Mercury" });
        }
      }
    }
  }

  return { changedIds, unchangedIds, skipped };
}

export async function executeMercuryCategoryPush(input: {
  token: string;
  plan: MercuryPushPlan;
  createMissing: boolean;
  syncNotes?: boolean;
  retry?: MercuryCategoryRetryOptions;
}): Promise<{
  created: MercuryCategory[];
  updated: number;
  skipped: number;
  failed: { mercuryId: string; error: string }[];
  resolvedByMercuryId: Record<string, { categoryId: string | null; categoryName: string; note?: string }>;
}> {
  const created: MercuryCategory[] = [];
  const createdByName = new Map<string, MercuryCategory>();

  if (input.createMissing) {
    for (const name of input.plan.toCreate) {
      const cat = await createMercuryCategory(input.token, { name }, input.retry);
      created.push(cat);
      createdByName.set(normName(cat.name), cat);
      createdByName.set(normName(name), cat);
    }
  }

  let updated = 0;
  let skipped = 0;
  const failed: { mercuryId: string; error: string }[] = [];
  const resolvedByMercuryId: Record<string, { categoryId: string | null; categoryName: string; note?: string }> = {};

  type ResolvedItem = { item: MercuryPushItem; resolvedId: string | null; resolvedName: string };
  const bulkEligible: ResolvedItem[] = [];
  const singleItems: ResolvedItem[] = [];

  for (const item of input.plan.toUpdate) {
    const createdCat = createdByName.get(normName(item.targetCategoryName));
    const resolvedId = item.targetCategoryId ?? createdCat?.id ?? null;
    const resolvedName = createdCat?.name ?? item.targetCategoryName;
    const wantsNote = input.syncNotes === true && item.note !== undefined;
    if (!resolvedId && !wantsNote) {
      skipped++;
      continue;
    }
    if (!wantsNote && resolvedId) bulkEligible.push({ item, resolvedId, resolvedName });
    else singleItems.push({ item, resolvedId, resolvedName });
  }

  // Fast path: Mercury bulk Set Categories endpoint (up to 1,000 assignments per call) when not syncing notes.
  if (bulkEligible.length > 0) {
    try {
      const res = await setMercuryTransactionCategoriesBulk(
        input.token,
        bulkEligible.map((x) => ({ transactionId: x.item.mercuryId, categoryId: x.resolvedId! })),
        input.retry,
      );
      const skippedMap = new Map(res.skipped.map((s) => [s.transactionId, s.reason]));
      for (const x of bulkEligible) {
        const skipReason = skippedMap.get(x.item.mercuryId);
        if (skipReason) {
          failed.push({ mercuryId: x.item.mercuryId, error: skipReason });
        } else {
          updated++;
          resolvedByMercuryId[x.item.mercuryId] = {
            categoryId: x.resolvedId,
            categoryName: x.resolvedName,
          };
        }
      }
    } catch (e) {
      if (e instanceof MercuryCategoryError && e.needsWriteToken) throw e;
      // Fallback to single PATCH only if the bulk endpoint is unsupported (404/405); otherwise fail the batch.
      if (e instanceof MercuryCategoryError && (e.status === 404 || e.status === 405)) {
        singleItems.unshift(...bulkEligible);
      } else {
        const msg = e instanceof Error ? e.message : String(e);
        for (const x of bulkEligible) failed.push({ mercuryId: x.item.mercuryId, error: msg });
      }
    }
  }

  for (const { item, resolvedId, resolvedName } of singleItems) {
    const patch: MercuryTransactionPatch = {};
    if (resolvedId) patch.categoryId = resolvedId;
    if (input.syncNotes && item.note !== undefined) patch.note = item.note;
    if (patch.categoryId === undefined && patch.note === undefined) {
      skipped++;
      continue;
    }
    try {
      await updateMercuryTransaction(input.token, item.mercuryId, patch, input.retry);
      updated++;
      resolvedByMercuryId[item.mercuryId] = {
        categoryId: resolvedId,
        categoryName: resolvedName,
        ...(input.syncNotes && item.note !== undefined ? { note: item.note } : {}),
      };
    } catch (e) {
      if (e instanceof MercuryCategoryError && e.needsWriteToken) throw e;
      failed.push({ mercuryId: item.mercuryId, error: e instanceof Error ? e.message : String(e) });
    }
  }

  return { created, updated, skipped, failed, resolvedByMercuryId };
}

export function planMercuryCategoryPull(input: {
  txns: readonly Txn[];
  mercuryTransactions: readonly MercuryJson[];
  categories: readonly MercuryCategory[];
  customMapping?: Readonly<Record<string, string>>;
  overwrite?: boolean;
}): MercuryPullItem[] {
  const categoriesById = new Map<string, MercuryCategory>();
  for (const c of input.categories) categoriesById.set(c.id, c);

  // Reverse lookup precedence: customMapping -> DEFAULT_ACCOUNT_TO_MERCURY_CATEGORY -> MCAT_ACCOUNT.
  const reverseCustom = new Map<string, string>();
  if (input.customMapping) {
    for (const [account, name] of Object.entries(input.customMapping)) {
      const k = mcatKey(name);
      if (k && account && !reverseCustom.has(k)) reverseCustom.set(k, account);
    }
  }
  const reverseDefault = new Map<string, string>();
  for (const [account, name] of Object.entries(DEFAULT_ACCOUNT_TO_MERCURY_CATEGORY)) {
    const k = mcatKey(name);
    if (k && !reverseDefault.has(k)) reverseDefault.set(k, account);
  }

  const lookup = buildMercuryLookup(input.mercuryTransactions);
  const seenMercuryIds = new Set<string>();
  const out: MercuryPullItem[] = [];

  for (const txn of input.txns) {
    if (txn.source !== "mercury") continue;
    if (isSplitTxn(txn)) continue;
    if (!input.overwrite && txn.category !== "ask") continue;

    const raw = matchMercuryTxn(txn, lookup);
    const mercuryId = raw ? str(raw.id) : "";
    if (mercuryId) {
      if (seenMercuryIds.has(mercuryId)) continue;
      seenMercuryIds.add(mercuryId);
    }
    const mercuryCategory = (raw ? mercuryTxnCategoryName(raw, categoriesById) : null) || str(txn.mcat);
    if (!mercuryCategory) continue;

    const key = mcatKey(mercuryCategory);
    const targetAccount = reverseCustom.get(key) ?? reverseDefault.get(key) ?? MCAT_ACCOUNT[key];
    if (!targetAccount || targetAccount === txn.category) continue;

    out.push({
      txnId: txn.id,
      date: txn.date,
      desc: txn.desc,
      amount: txn.amount,
      mercuryCategory,
      currentAccount: txn.category,
      targetAccount,
    });
  }

  return out;
}
