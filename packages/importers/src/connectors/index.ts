// Live bank connections (port of connectors.py). Mercury (public API, read-only token), Stripe (restricted key), Polar.sh (MoR token),
// Wise, SimpleFIN, Enable Banking, Plaid, and Israeli banks and credit cards through israeli-bank-scrapers: One Zero over its own mobile
// API with an SMS code, every other bank by logging in to its website in a headless Chrome.
// Any entity can connect any provider, several times over: connections are keyed "<provider>" or "<provider>:<n>", where
// <provider> is "mercury", "stripe", "polar", "wise", "onezero" or an israeli-bank-scrapers companyId ("hapoalim", "max", ...).
// Secrets live only in books.db behind ConnectionStore (never sent to the browser, never logged, never echoed in errors).
// A sync writes inbox/<provider>[-<n>]-sync.json, which ingest reads like any other statement.
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Context, Data, Effect, Layer } from "effect";
import {
  ebRedirect,
  ebStart,
  ebSession,
  ebState,
  ebStateEntity,
  ebStateKey,
  enablebankingSync,
  polarCheck,
  polarSync,
  sameSecret,
  simplefinClaim,
  simplefinSync,
  stripeCheck,
  stripeSync,
  wiseCheck,
  wiseSync,
  EB_CALLBACK,
} from "./banks.ts";
import { localDay } from "../readers/scraper.ts";
import { fetchMercuryCategories, mercuryBase, MercuryCategoryError, type MercuryCategory } from "./mercury-categories.ts";
import type { ScrapeCmd, ScrapeResult, ScrapedAccount, ScrapedTxn } from "./scrape.ts";

export { polarCheck, polarSync, stripeCheck, stripeSync, wiseCheck, wiseSync } from "./banks.ts";
export * from "./mercury-categories.ts";
export type { ScrapeCmd, ScrapeResult } from "./scrape.ts";

/** A failure whose message is safe to show the user (never carries credentials). */
export class ConnectorError extends Data.TaggedError("ConnectorError")<{ readonly message: string }> {}
export const fail = (message: string) => new ConnectorError({ message });

// ---------- where connections live: `secret` rows (storage) opened/sealed by the vault ----------
/** A connect step 1 waiting for step 2: One Zero's login and SMS context, or Plaid's keys until the public token comes back. */
export interface Pending {
  email?: string;
  password?: string;
  otpContext?: string;
  clientId?: string;
  secret?: string;
  env?: string;
  /** Enable Banking: the app's credentials and the authorization waiting for the bank's redirect. */
  appId?: string;
  privateKey?: string;
  state?: string;
  bank?: string;
  country?: string;
  validUntil?: string;
}
/** Why a connection needs human action before automatic sync can continue. */
export type NeedsYouReason = "otp" | "auth" | "expired" | "password" | "blocked" | "link";
export type NeedsYouAction = "code" | "reconnect";
export interface NeedsYou {
  reason: NeedsYouReason;
  action: NeedsYouAction;
}
/** One recorded sync attempt for a connection (newest first, capped at MAX_HISTORY). */
export interface SyncRun {
  startedAt: string;
  endedAt: string;
  ok: boolean;
  error?: string | null;
  rowsAdded: number;
  auto?: boolean;
}
export const MAX_HISTORY = 20;

/** One `secret` row as stored: {secret, pending, lastSync, lastError, accounts, needsYou, history} in plaintext mode, or with `sealed` instead of secret/pending. */
export interface Conn {
  secret?: Record<string, string>;
  pending?: Pending;
  /** Plaid Link's token: short-lived and only useful in the local browser, so it stays unsealed. */
  linkToken?: string;
  /** Enable Banking: the bank's login URL while an authorization waits, and when the consent ends. Neither is secret. */
  authUrl?: string;
  expiresAt?: string;
  sealed?: unknown;
  lastSync?: string | null;
  lastError?: string | null;
  needsYou?: NeedsYou | null;
  history?: SyncRun[];
  accounts?: string[];
  [k: string]: unknown;
}
/** Structural stand-ins for storage's VaultLocked / Tampered (importers can't import storage: dependency direction). */
export interface VaultError {
  readonly _tag: "VaultLocked" | "Tampered";
}
/** Raw `secret` rows of one entity. Storage implements it over books.db. */
export class ConnectionStore extends Context.Service<
  ConnectionStore,
  {
    /** The entity's folder (`<home>/<id>`); the inbox is `<dir>/inbox`. */
    readonly dir: (entity: string) => string;
    readonly rows: (entity: string) => Effect.Effect<Record<string, Conn>>;
    /** Replaces every row of the entity in one transaction (books.py put_secrets). */
    readonly putRows: (entity: string, rows: Record<string, Conn>) => Effect.Effect<void>;
    /** Moves one row from `from` to `to` atomically. */
    readonly moveRow: (from: string, to: string, provider: string, row: Conn) => Effect.Effect<"ok" | "missing" | "exists">;
  }
>()("openbooks/ConnectionStore") {}
/** The part of storage's Vault connectors use: wire the real one with `Layer.effect(ConnectionVault, Effect.gen(function* () { return yield* Vault }))`. */
export class ConnectionVault extends Context.Service<
  ConnectionVault,
  {
    readonly reveal: (entity: string, provider: string, row: Conn) => Effect.Effect<Conn, VaultError>;
    readonly conceal: (entity: string, provider: string, row: Conn) => Effect.Effect<Conn, VaultError>;
  }
>()("openbooks/ConnectionVault") {}

/** Every connection of the entity, opened. Locked vault (and a sealed row): VaultLocked. */
const load = (e: string) =>
  Effect.gen(function* () {
    const [store, vault] = [yield* ConnectionStore, yield* ConnectionVault];
    const rows = yield* store.rows(e);
    const out: Record<string, Conn> = {};
    for (const [k, row] of Object.entries(rows)) out[k] = yield* vault.reveal(e, k, row);
    return out;
  });
/** Seals each (revealed) row, then replaces the entity's rows. Locked: VaultLocked, nothing written. */
const save = (e: string, conns: Record<string, Conn>) =>
  Effect.gen(function* () {
    const [store, vault] = [yield* ConnectionStore, yield* ConnectionVault];
    const out: Record<string, Conn> = {};
    for (const [k, row] of Object.entries(conns)) out[k] = yield* vault.conceal(e, k, row);
    yield* store.putRows(e, out);
  });

// ---------- the scraper: in-process (Bun) or the subprocess bridge ----------
const NOT_INSTALLED = "Bank connectors aren't installed: bun install (with PUPPETEER_SKIP_DOWNLOAD=1)";
const CLI = fileURLToPath(new URL("./scrape-cli.ts", import.meta.url));

/** Runs scrape-cli.ts with the command on stdin and reads the last stdout line. stderr is dropped: it may echo request bodies. */
const bridge = (cmd: ScrapeCmd) =>
  Effect.callback<ScrapeResult, ConnectorError>((resume) => {
    const p = spawn(process.execPath, [CLI], { cwd: path.dirname(CLI), env: { ...process.env, BUN_BE_BUN: "1" }, stdio: ["pipe", "pipe", "ignore"] });
    let out = "";
    p.stdout.on("data", (d: Buffer) => (out += d));
    p.on("error", () => resume(Effect.fail(fail(NOT_INSTALLED))));
    p.on("close", (code) => {
      try {
        resume(Effect.succeed(JSON.parse(out.trim().split("\n").at(-1)!) as ScrapeResult));
      } catch {
        resume(Effect.fail(fail(`${cmd.companyId} connector crashed (exit ${code})`)));
      }
    });
    p.stdin.end(JSON.stringify(cmd));
    return Effect.sync(() => void p.kill());
  });

export class Scraper extends Context.Service<Scraper, { readonly run: (cmd: ScrapeCmd) => Effect.Effect<ScrapeResult, ConnectorError> }>()(
  "openbooks/Scraper",
) {
  /** israeli-bank-scrapers loaded into this process (works under Bun 1.4, puppeteer included). */
  static readonly direct = Layer.succeed(Scraper)({
    run: (cmd) =>
      Effect.tryPromise({ try: () => import("./scrape.ts"), catch: () => fail(NOT_INSTALLED) }).pipe(Effect.flatMap((m) => Effect.promise(() => m.run(cmd)))),
  });
  /** Fallback: one subprocess per command (same code, `bun scrape-cli.ts`), killed on timeout. */
  static readonly bridge = Layer.succeed(Scraper)({ run: bridge });
}

const ERRORS: Record<string, string> = {
  INVALID_PASSWORD: "the bank rejected the login details",
  CHANGE_PASSWORD: "the bank wants a new password: change it on its website first",
  ACCOUNT_BLOCKED: "the bank says the account is blocked",
  TIMEOUT: "the bank's website timed out (try again; it may be down or have changed)",
  TWO_FACTOR_RETRIEVER_MISSING: "the bank asked for a one-time code, which this connector can't answer for this bank",
};

/** One scraper command; a failure becomes a ConnectorError with every credential masked. */
export const scrape = (cmd: ScrapeCmd) =>
  Effect.gen(function* () {
    const label = cmd.companyId;
    const scraper = yield* Scraper;
    // ponytail: in-process runs can't be killed, a timed-out scrape keeps its Chrome until the library gives up
    const r = yield* scraper.run(cmd).pipe(Effect.timeoutOrElse({ duration: "600 seconds", orElse: () => Effect.fail(fail(`${label} timed out`)) }));
    if (r.success) return r;
    let msg = (r.errorType && ERRORS[r.errorType]) || r.errorMessage || r.errorType || "failed";
    for (const v of [...Object.values(cmd.credentials ?? {}), cmd.phoneNumber, cmd.otpCode, cmd.otpContext])
      if (typeof v === "string" && v.length >= 3) msg = msg.replaceAll(v, "•••");
    return yield* fail(`${r.name || label}: ${Array.from(msg).slice(0, 300).join("")}`);
  });

// ---------- helpers ----------
const KEY = /^[A-Za-z][A-Za-z0-9]{1,31}(:\d{1,3})?$/;
export const now = () => new Date().toISOString().slice(0, 19) + "+00:00"; // Python isoformat(timespec="seconds") in UTC
/** Python str() for what JSON can hold: objects never become "[object Object]". */
export const str = (v: unknown): string => (v == null ? "" : typeof v === "object" ? JSON.stringify(v) : String(v as string));
const pad = (n: number) => String(n).padStart(2, "0");
const isoDay = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
/** "hapoalim:2" -> "hapoalim" */
export const kind = (key: string) => key.split(":")[0]!;
/** "hapoalim:2" -> "hapoalim-2-sync.json" */
export const inboxFile = (key: string) => `${key.replaceAll(":", "-")}-sync.json`;
export const last4 = (n: unknown) => str(n).slice(-4);

/** Writes `.name.tmp` then renames: a dotfile isn't a statement, so ingest never sees a half-written sync. */
export const writeInbox = (dir: string, name: string, obj: unknown) =>
  Effect.promise(async () => {
    const inbox = path.join(dir, "inbox");
    await fs.mkdir(inbox, { recursive: true });
    const tmp = path.join(inbox, `.${name}.tmp`);
    await fs.writeFile(tmp, JSON.stringify(obj, null, 1));
    await fs.rename(tmp, path.join(inbox, name));
  });

export const readJson = (file: string) =>
  fs.readFile(file, "utf8").then(
    (t) => JSON.parse(t) as Record<string, unknown>,
    () => null,
  );
const readJsonKeepFloats = (file: string) =>
  fs.readFile(file, "utf8").then(
    (t) => parseKeepFloats(t),
    () => null,
  );

// ---------- Mercury ----------
export type Json = Record<string, unknown>;
const J = JSON as unknown as { rawJSON(s: string): unknown; isRawJSON(v: unknown): v is { rawJSON: string } };
/** JSON.parse that keeps `-20.0` a float literal when re-serialized, as Python's json round trip does: the uid hashes str(amount). */
export const parseKeepFloats = (text: string) =>
  JSON.parse(text, (_k, v: unknown, ctx?: { source?: string }) =>
    typeof v === "number" && Number.isInteger(v) && ctx?.source && !/^-?\d+$/.test(ctx.source) ? J.rawJSON(`${v}.0`) : v,
  ) as Json;
const num = (v: unknown) => (J.isRawJSON(v) ? Number(v.rawJSON) : Number(v ?? 0) || 0);

class HttpStatus {
  constructor(
    readonly code: number,
    readonly detail = "",
  ) {}
}

export const mercury = (token: string, p: string, params: Record<string, string | number> = {}) =>
  Effect.tryPromise({
    try: async () => {
      const q = new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)])).toString();
      const r = await fetch(`${mercuryBase()}${p}${q ? `?${q}` : ""}`, {
        headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
        redirect: "error",
        signal: AbortSignal.timeout(60_000),
      });
      if (!r.ok) throw new HttpStatus(r.status);
      return { body: await r.text() };
    },
    catch: (x) =>
      x instanceof HttpStatus
        ? fail(
            x.code === 401 || x.code === 403
              ? `Mercury refused the token (${x.code}). Check it's an active read-only API token.`
              : `Mercury API ${x.code} on ${p}`,
          )
        : fail(`Can't reach Mercury: ${(x as Error)?.message ?? "network error"}`),
  }).pipe(Effect.map(({ body }) => parseKeepFloats(body))); // bad JSON is a defect, like json.load raising in Python

/** Mercury's cursor pagination: page.nextPage -> start_after. */
const cursorPages = (token: string, p: string, key: string, params: Record<string, string | number>) =>
  Effect.gen(function* () {
    const out: Json[] = [];
    let after: string | undefined;
    for (;;) {
      const d = yield* mercury(token, p, { ...params, ...(after ? { start_after: after } : {}) });
      const items = (d[key] as Json[] | undefined) ?? [];
      out.push(...items);
      const nxt = (d.page as Json | null | undefined)?.nextPage as string | undefined;
      if (!nxt || nxt === after || !items.length) return out;
      after = nxt;
    }
  });

const title = (s: string) => s.toLowerCase().replace(/(^|[^a-z])([a-z])/g, (_, a: string, b: string) => a + b.toUpperCase());

export const mercurySync = (dir: string, token: string, file = "mercury-sync.json") =>
  Effect.gen(function* () {
    const accounts: Json[] = [];
    for (const a of (yield* cursorPages(token, "/accounts", "accounts", {})).filter((x) => x.status !== "deleted" && x.status !== "archived")) {
      const n = str(a.accountNumber || "");
      const name = n ? `Mercury ${title(str(a.kind || "account"))} ••${n.slice(-4)}` : a.nickname || a.name || "Mercury";
      accounts.push({ id: a.id, name, kind: a.kind ?? null, currentBalance: "currentBalance" in a ? a.currentBalance : 0 });
    }
    const txns = new Map<string, Json>();
    for (const a of accounts.slice()) {
      // deposit accounts: offset pagination
      for (let off = 0; ; off += 500) {
        const d = yield* mercury(token, `/account/${String(a.id)}/transactions`, { limit: 500, offset: off, start: "2015-01-01" });
        const ts = (d.transactions as Json[] | undefined) ?? [];
        for (const t of ts) txns.set(String(t.id), { accountId: a.id, ...t });
        if (ts.length < 500) break;
      }
    }
    // No credit product (403/404): skip; transient 429/5xx/network errors must fail the sync so they retry cleanly.
    const credit = yield* mercury(token, "/credit").pipe(
      Effect.map((d) => (d.accounts as Json[] | undefined) ?? []),
      Effect.catchTag("ConnectorError", (e) => (/\b(403|404)\b/.test(e.message) ? Effect.succeed([] as Json[]) : Effect.fail(e))),
    );
    for (const [i, c] of credit.filter((x) => x.status !== "deleted" && x.status !== "archived").entries()) {
      // ponytail: Mercury reports what you owe as a positive number; card rows sum negative, so the books' balance is -owed
      const owed = Math.abs(num(c.currentBalance));
      const float = J.isRawJSON(c.currentBalance) || !Number.isInteger(owed);
      accounts.push({
        id: c.id,
        name: "Mercury Credit" + (i ? ` ${i + 1}` : ""),
        kind: "credit",
        currentBalance: float ? J.rawJSON(`${-owed}${Number.isInteger(owed) ? ".0" : ""}`) : -owed,
      });
      for (const t of yield* cursorPages(token, "/transactions", "transactions", { accountId: String(c.id), limit: 1000, start: "2015-01-01" }))
        txns.set(String(t.id), { accountId: c.id, ...t });
    }
    // Custom categories (403/404): token may lack categories scope; skip gracefully. Transient 429/5xx/network errors fail the sync.
    const categories = yield* Effect.tryPromise({
      try: () => fetchMercuryCategories(token),
      catch: (x) =>
        x instanceof MercuryCategoryError && (x.status === 403 || x.status === 404)
          ? { _skip: true as const }
          : fail(x instanceof Error ? x.message : "Can't reach Mercury"),
    }).pipe(Effect.catch((e) => ("_skip" in e ? Effect.succeed([] as MercuryCategory[]) : Effect.fail(e))));
    const at = (t: Json) => str(t.postedAt || t.createdAt || "");
    const transactions = [...txns.values()].sort((x, y) => (at(x) < at(y) ? -1 : at(x) > at(y) ? 1 : 0));
    yield* writeInbox(dir, file, { source: `Mercury API sync ${now().slice(0, 10)}`, exportedAt: now(), accounts, categories, transactions });
    // older exports fully contained in the sync would double their reconciliation rows: archive them
    yield* Effect.promise(() => archiveSupersededMercurySnapshots(dir, new Set(txns.keys())));
    return accounts.map((a) => String(a.name));
  });

/** Archive non-sync `mercury-*.json` snapshots whose transactions are fully contained in `txnIds`. */
export async function archiveSupersededMercurySnapshots(dir: string, txnIds: ReadonlySet<string>): Promise<string[]> {
  if (txnIds.size === 0) return [];
  const inbox = path.join(dir, "inbox");
  const archived: string[] = [];
  for (const f of await fs.readdir(inbox).catch(() => [] as string[])) {
    if (!/^mercury-.*\.json$/.test(f) || f.endsWith("-sync.json")) continue; // this or another Mercury connection's live sync
    const old = await readJson(path.join(inbox, f));
    const ts = old?.transactions;
    if (!Array.isArray(ts) || !ts.every((t: Json) => t && "id" in t)) continue;
    if (ts.every((t: Json) => txnIds.has(String(t.id)))) {
      await fs.mkdir(path.join(dir, "archive"), { recursive: true });
      await fs.rename(path.join(inbox, f), path.join(dir, "archive", f));
      archived.push(f);
    }
  }
  return archived;
}

// ---------- Plaid (US/CA/EU banks and cards, with the user's own Plaid keys) ----------
// Connect is two steps, like One Zero: keys -> a Link token the browser opens Plaid Link with -> a public token we exchange
// for the access token. Syncs are incremental (/transactions/sync); the inbox file keeps every transaction plus the cursor,
// and is written in israeli-bank-scrapers' shape so the scraper reader ingests it as-is.
const PLAID_ENVS = new Set(["sandbox", "production"]);
const plaidBase = (env: string) => process.env.OPENBOOKS_PLAID_API ?? `https://${env}.plaid.com`; // tests only
export const plaid = (s: Record<string, string>, p: string, body: Json = {}) =>
  Effect.tryPromise({
    try: async () => {
      const r = await fetch(plaidBase(s.env ?? "production") + p, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ client_id: s.clientId, secret: s.secret, ...body }),
        signal: AbortSignal.timeout(60_000),
      });
      const d = (await r.json().catch(() => ({}))) as Json;
      if (!r.ok) throw new HttpStatus(r.status, str(d.error_message || d.error_code));
      return d;
    },
    catch: (x) =>
      fail(
        x instanceof HttpStatus
          ? `Plaid ${x.code} on ${p}${x.detail ? `: ${x.detail.slice(0, 200)}` : ""}`
          : `Can't reach Plaid: ${(x as Error)?.message ?? "network error"}`,
      ),
  });

export const plaidSync = (dir: string, s: Record<string, string>, file = "plaid-sync.json") =>
  Effect.gen(function* () {
    const prev = yield* Effect.promise(() => readJson(path.join(dir, "inbox", file)));
    const byId = new Map<string, Json>(((prev?.plaidTxns as Json[] | undefined) ?? []).map((t) => [str(t.transaction_id), t]));
    let cursor = str(prev?.cursor ?? "");
    let accounts: Json[] = [];
    for (;;) {
      const d = yield* plaid(s, "/transactions/sync", { access_token: s.accessToken, count: 500, ...(cursor ? { cursor } : {}) });
      accounts = (d.accounts as Json[] | undefined) ?? accounts;
      for (const t of [...((d.added as Json[]) ?? []), ...((d.modified as Json[]) ?? [])]) byId.set(str(t.transaction_id), t);
      for (const t of (d.removed as Json[]) ?? []) byId.delete(str(t.transaction_id));
      cursor = str(d.next_cursor);
      if (!d.has_more) break;
    }
    const txns = [...byId.values()];
    const name = (a: Json) => `${str(a.name || "Plaid")} ••${str(a.mask)}`;
    const out = accounts.map((a) => ({
      accountNumber: str(a.mask || a.account_id),
      balance: (a.balances as Json | undefined)?.current ?? null,
      currency: str((a.balances as Json | undefined)?.iso_currency_code || "USD"),
      txns: txns
        .filter((t) => t.account_id === a.account_id && !t.pending)
        .map((t) => ({
          date: str(t.date),
          chargedAmount: -num(t.amount), // Plaid: positive = money out
          chargedCurrency: str(t.iso_currency_code || t.unofficial_currency_code || "USD"),
          description: str(t.merchant_name || t.name),
          identifier: t.transaction_id,
          status: "completed",
        })),
    }));
    // source "scraper": read.ts hands it to the scraper reader, so rows become `scraper:plaid`
    yield* writeInbox(dir, file, { source: "scraper", companyId: "plaid", name: "Plaid", syncedAt: now(), cursor, accounts: out, plaidTxns: txns });
    return accounts.map(name);
  });

// ---------- Israeli banks and cards ----------
const scrapedSig = (acctNum: string, t: ScrapedTxn) => {
  const inst = (t.installments && typeof t.installments === "object" ? (t.installments as { number?: unknown }) : null)?.number ?? null;
  return JSON.stringify([acctNum, localDay(t.date ?? ""), t.chargedAmount ?? null, t.description ?? null, t.identifier ?? null, inst]);
};

/** Preserve completed rows from the previous sync older than the per-account cutoff and absent from the fresh scrape. */
const mergeOlderScraped = (prev: Json | null, accts: ScrapedAccount[], cutOf: (acctNum: string, freshTxns: ScrapedTxn[]) => string) => {
  const old = Array.isArray(prev?.accounts) ? (prev.accounts as ScrapedAccount[]) : [];
  const freshByAcct = new Map<string, { sigs: Set<string>; cut: string }>();
  for (const a of accts) {
    const id = str(a.accountNumber);
    const txns = a.txns ?? [];
    freshByAcct.set(id, { sigs: new Set(txns.map((t) => scrapedSig(id, t))), cut: cutOf(id, txns) });
  }
  for (const oa of old) {
    const id = str(oa.accountNumber);
    const entry = freshByAcct.get(id);
    const cut = entry?.cut ?? cutOf(id, []);
    const fresh = entry?.sigs;
    const keep = (oa.txns ?? []).filter((t) => {
      const d = localDay(t.date ?? "");
      return (!cut || d < cut) && t.status !== "pending" && !fresh?.has(scrapedSig(id, t));
    });
    if (!keep.length) continue;
    const na = accts.find((a) => str(a.accountNumber) === id);
    if (na) na.txns = [...keep, ...(na.txns ?? [])];
    else accts.push({ ...oa, txns: keep });
  }
};

/** Scrape one company and write inbox/<file>. Banks only show about a year, so older rows of the previous sync are kept per account. */
export const scraperSync = (dir: string, company: string, creds: Record<string, string>, file: string) =>
  Effect.gen(function* () {
    const d = new Date();
    const start = isoDay(new Date(d.getFullYear(), d.getMonth(), d.getDate() - 365));
    const r = yield* scrape({ action: "scrape", companyId: company, credentials: creds, startDate: start });
    const accts: ScrapedAccount[] = r.accounts ?? [];
    const prev = yield* Effect.promise(() => readJsonKeepFloats(path.join(dir, "inbox", file)));
    mergeOlderScraped(prev, accts, () => start);
    const name = r.name || company;
    const withCurrency = accts.map((a) => ({ currency: "ILS", ...a })); // the library reports shekels unless an account says otherwise
    yield* writeInbox(dir, file, { source: "scraper", companyId: company, name, syncedAt: now(), startDate: start, accounts: withCurrency });
    return accts.map((a) => `${name} ••${last4(a.accountNumber)}`);
  });

export const onezeroSync = (dir: string, s: Record<string, string>, file = "onezero-sync.json") =>
  Effect.gen(function* () {
    const credentials = { email: s.email!, password: s.password!, otpLongTermToken: s.otpLongTermToken! };
    const r = yield* scrape({ action: "scrape", companyId: "oneZero", credentials }); // library caps history at one year
    const accts = (r.accounts ?? []) as ScrapedAccount[];
    // Preserve transactions older than each account's rolling window from previous syncs, keeping float literals intact.
    const prev = yield* Effect.promise(() => readJsonKeepFloats(path.join(dir, "inbox", file)));
    mergeOlderScraped(prev, accts, (_id, txns) => {
      const ds = txns
        .map((t) => localDay(t.date ?? ""))
        .filter(Boolean)
        .sort();
      return ds[0] ?? "";
    });
    yield* writeInbox(dir, file, { source: "onezero", syncedAt: now(), accounts: accts });
    return accts.map((a) => `One Zero ••${last4(a.accountNumber)}`);
  });

const runSync = (dir: string, key: string, c: Conn) => {
  const t = kind(key),
    f = inboxFile(key),
    s = c.secret ?? {};
  if (t === "mercury") return mercurySync(dir, s.token ?? "", f);
  if (t === "stripe") return stripeSync(dir, s, f);
  if (t === "polar") return polarSync(dir, s, f);
  if (t === "plaid") return plaidSync(dir, s, f);
  if (t === "onezero") return onezeroSync(dir, s, f);
  if (t === "simplefin") return simplefinSync(dir, s, f);
  if (t === "wise") return wiseSync(dir, s, f);
  if (t === "enablebanking") return enablebankingSync(dir, s, f);
  return scraperSync(dir, t, s, f);
};

/** Classify a sync error that needs human intervention (OTP/2FA, expired token/consent, bad password, blocked account). */
export function classifyNeedsYou(message: string, providerType: string): NeedsYou | null {
  const m = message.toLowerCase();
  if (
    m.includes("account is blocked") ||
    m.includes("locked the login") ||
    m.includes("account_blocked") ||
    m.includes("cloudflare") ||
    m.includes("radware") ||
    m.includes("automation detected") ||
    m.includes("you have been blocked") ||
    m.includes("bot check") ||
    m.includes("returned an html")
  ) {
    return { reason: "blocked", action: "reconnect" };
  }
  if (
    m.includes("one-time code") ||
    m.includes("2fa") ||
    m.includes("two-factor") ||
    m.includes("sms code") ||
    m.includes("sms verification") ||
    m.includes("otp") ||
    m.includes("captcha")
  ) {
    return { reason: "otp", action: providerType === "onezero" ? "reconnect" : "code" };
  }
  if (
    m.includes("rejected the login") ||
    m.includes("rejected the username/password") ||
    m.includes("wants a new password") ||
    m.includes("password change") ||
    m.includes("invalid_password") ||
    m.includes("change_password")
  ) {
    return { reason: providerType === "onezero" ? "expired" : "password", action: "reconnect" };
  }
  if (
    m.includes("expired") ||
    m.includes("revoked") ||
    m.includes("refused the token") ||
    m.includes("refused the api token") ||
    m.includes("refused the api key") ||
    m.includes("refused the access url") ||
    m.includes("refused the request") ||
    m.includes("item_login_required") ||
    m.includes("invalid_access_token") ||
    m.includes("access_not_granted")
  ) {
    return { reason: "expired", action: "reconnect" };
  }
  if (m.includes("log in to your bank") || m.includes("strong customer authentication") || m.includes("payment is required") || m.includes("reconnect")) {
    return { reason: "auth", action: "reconnect" };
  }
  return null;
}

const countInboxRows = async (dir: string, file: string): Promise<number> => {
  const doc = await readJson(path.join(dir, "inbox", file));
  if (!doc) return 0;
  if (doc.source === "polar") {
    return (Array.isArray(doc.orders) ? doc.orders.length : 0) + (Array.isArray(doc.payouts) ? doc.payouts.length : 0);
  }
  if (Array.isArray(doc.transactions)) return doc.transactions.length;
  if (Array.isArray(doc.accounts)) {
    return (doc.accounts as { txns?: unknown[] }[]).reduce((n, a) => n + (Array.isArray(a?.txns) ? a.txns.length : 0), 0);
  }
  return 0;
};

const pushHistory = (c: Conn, entry: SyncRun) => {
  const prev = Array.isArray(c.history) ? c.history : [];
  c.history = [entry, ...prev].slice(0, MAX_HISTORY);
};

/** Syncs one connection, records lastSync/lastError/needsYou/history, saves. Returns the error message or null. */
const syncOne = (e: string, conns: Record<string, Conn>, key: string, auto = false) =>
  Effect.gen(function* () {
    const store = yield* ConnectionStore;
    const dir = store.dir(e);
    const file = inboxFile(key);
    const c = conns[key]!;
    const startedAt = now();
    const before = yield* Effect.promise(() => countInboxRows(dir, file));
    const r = yield* runSync(dir, key, c).pipe(
      Effect.map((accounts) => ({ accounts })),
      Effect.catchTag("ConnectorError", (x) => Effect.succeed({ error: x.message })),
      // never the defect's message: it could carry request data
      Effect.catchDefect((d) => Effect.succeed({ error: `Sync failed: ${(d as { code?: string; name?: string })?.code ?? (d as Error)?.name ?? "Error"}` })),
    );
    const endedAt = now();
    if ("accounts" in r) {
      const after = yield* Effect.promise(() => countInboxRows(dir, file));
      const rowsAdded = Math.max(0, after - before);
      Object.assign(c, { accounts: r.accounts, lastSync: endedAt, lastError: null, needsYou: null });
      pushHistory(c, { startedAt, endedAt, ok: true, rowsAdded, ...(auto ? { auto: true } : {}) });
    } else {
      c.lastError = r.error;
      c.needsYou = classifyNeedsYou(r.error, kind(key));
      pushHistory(c, { startedAt, endedAt, ok: false, error: r.error, rowsAdded: 0, ...(auto ? { auto: true } : {}) });
    }
    yield* save(e, conns);
    return c.lastError ?? null;
  });

// ---------- the API ----------
export interface Status {
  provider: string;
  type: string;
  connected: boolean;
  pending: boolean;
  linkToken?: string;
  authUrl?: string;
  expiresAt?: string;
  lastSync: string | null;
  lastError: string | null;
  needsYou: NeedsYou | null;
  history: SyncRun[];
  accounts: string[];
  file: string;
}

/** Non-secret view of every connection this entity has. Works while the vault is locked: a sealed row then counts as connected. */
export const status = (e: string) =>
  Effect.gen(function* () {
    const [store, vault] = [yield* ConnectionStore, yield* ConnectionVault];
    const conns = yield* store.rows(e);
    const out: Status[] = [];
    const nowMs = Date.now();
    for (const k of Object.keys(conns).sort()) {
      const c = yield* vault
        .reveal(e, k, conns[k]!)
        .pipe(Effect.orElseSucceed(() => ({ ...conns[k]!, secret: conns[k]!.secret ?? (conns[k]!.sealed ? {} : undefined) })));
      const connected = !!c.secret && !c.linkToken && !c.authUrl;
      const pending = !!c.pending || !!c.linkToken || !!c.authUrl; // a locked vault hides `pending`; the unsealed linkToken still says the row waits for Plaid Link
      const expired = !!c.expiresAt && Number.isFinite(Date.parse(c.expiresAt)) && Date.parse(c.expiresAt) <= nowMs;
      const needsYou: NeedsYou | null = pending
        ? c.authUrl
          ? { reason: "auth", action: "reconnect" }
          : c.linkToken
            ? { reason: "link", action: "reconnect" }
            : { reason: "otp", action: "code" }
        : expired
          ? { reason: "expired", action: "reconnect" }
          : (c.needsYou ?? (c.lastError ? classifyNeedsYou(c.lastError, kind(k)) : null));
      out.push({
        provider: k,
        type: kind(k),
        connected,
        pending,
        linkToken: c.linkToken,
        authUrl: c.authUrl,
        expiresAt: c.expiresAt,
        lastSync: c.lastSync ?? null,
        lastError: c.lastError ?? null,
        needsYou,
        history: Array.isArray(c.history) ? c.history.slice(0, MAX_HISTORY) : [],
        accounts: c.accounts ?? [],
        file: inboxFile(k),
      });
    }
    return out;
  });

export type Body = Record<string, unknown>;
type Result = { error: string } | Record<string, never>;
const err = (error: string): Result => ({ error });

/** In-process per-entity mutex serializing connector load/save mutations across server routes, autosync, and MCP `bank_sync`. */
const entityLocks = new Map<string, Promise<unknown>>();
export const withEntityLock = <A, E, R>(e: string, eff: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
  Effect.suspend(() => {
    const prev = entityLocks.get(e) ?? Promise.resolve();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const tail = prev.then(() => gate);
    entityLocks.set(e, tail);
    return Effect.promise(() => prev).pipe(
      Effect.andThen(eff),
      Effect.ensuring(
        Effect.sync(() => {
          release();
          if (entityLocks.get(e) === tail) entityLocks.delete(e);
        }),
      ),
    );
  });

/** Sync one connection (exact key) or, without one, every connected one. Errors of several are joined with "; ". */
export const sync = (e: string, provider = "", opts?: { auto?: boolean }) =>
  withEntityLock(
    e,
    Effect.gen(function* () {
      const p = provider.trim();
      if (p && !KEY.test(p)) return err("Unknown provider");
      const conns = yield* load(e);
      if (p && !conns[p]?.secret) return err(`${p} isn't connected`);
      const keys = p ? [p] : Object.keys(conns).filter((k) => conns[k]!.secret);
      const errs: string[] = [];
      for (const k of keys) {
        const x = yield* syncOne(e, conns, k, opts?.auto === true);
        if (x) errs.push(x);
      }
      return errs.length ? err(errs.join("; ")) : ({} as Result);
    }),
  );

export const disconnect = (e: string, provider: string) =>
  withEntityLock(
    e,
    Effect.gen(function* () {
      const p = provider.trim();
      if (p && !KEY.test(p)) return err("Unknown provider");
      const conns = yield* load(e);
      if (!(p in conns)) return err(`${p} isn't connected`);
      delete conns[p];
      yield* save(e, conns);
      return {} as Result;
    }),
  );

/** body: {provider: "<provider>" or "<provider>:<n>", credentials: {...}, otpCode?}. Connecting a provider that is already
 * connected adds "<provider>:2", "<provider>:3", ...; nothing is saved for a bank whose login didn't work. */
export const connect = (e: string, body: Body) =>
  withEntityLock(
    e,
    Effect.gen(function* () {
      const store = yield* ConnectionStore;
      let p = str(body.provider || "").trim();
      if (p && !KEY.test(p)) return err("Unknown provider");
      if (!p) return err("Pick a bank");
      const conns = yield* load(e);
      // already connected: this is another login at the same bank (an OTP answer is for the pending key itself)
      if (!p.includes(":") && conns[p]?.secret && !body.otpCode && !body.reconnect) {
        for (let n = 2; n < 1000; n++)
          if (!(`${p}:${n}` in conns)) {
            p = `${p}:${n}`;
            break;
          }
      }
      const t = kind(p);
      const cr = (body.credentials && typeof body.credentials === "object" ? body.credentials : {}) as Body;
      const field = (k: string) => str(cr[k] || body[k] || "").trim(); // top-level fields: what older callers send
      if (t === "mercury") {
        const token = field("token");
        if (!token) return err("Paste the API token");
        yield* mercury(token, "/accounts", { limit: 1 }); // validates before saving
        conns[p] = { ...conns[p], secret: { token }, lastError: null, needsYou: null };
      } else if (t === "stripe") {
        const token = field("stripeKey") || field("apiKey") || field("token");
        if (!token) return err("Paste the Stripe restricted API key");
        yield* stripeCheck(token);
        conns[p] = { ...conns[p], secret: { token }, lastError: null, needsYou: null };
      } else if (t === "polar") {
        const token = field("polarToken") || field("token") || field("apiKey");
        if (!token) return err("Paste the Polar API token");
        yield* polarCheck(token);
        conns[p] = { ...conns[p], secret: { token }, lastError: null, needsYou: null };
      } else if (t === "simplefin") {
        const token = field("setupToken");
        if (!token) return err("Paste the setup token");
        const accessUrl = yield* simplefinClaim(token); // claims the one-time token: nothing is saved unless that works
        conns[p] = { ...conns[p], secret: { accessUrl }, lastError: null, needsYou: null };
      } else if (t === "wise") {
        const token = field("wiseToken") || field("token");
        const privateKey = field("privateKey");
        if (!token) return err("Paste the API token");
        yield* wiseCheck(token, privateKey || undefined);
        conns[p] = { ...conns[p], secret: { token, ...(privateKey ? { privateKey } : {}) }, lastError: null, needsYou: null };
      } else if (t === "enablebanking") {
        // step 1: the app's credentials pick a bank and start the authorization; the browser follows authUrl, the callback route finishes
        const old = conns[p]?.secret;
        const supplied = { appId: field("appId"), privateKey: field("privateKey"), country: field("country"), bank: field("bank") };
        const f =
          body.reconnect && old && !supplied.appId && !supplied.privateKey
            ? { appId: old.appId ?? "", privateKey: old.privateKey ?? "", country: old.country ?? "", bank: old.bank ?? "" }
            : supplied;
        if (!f.appId || !f.privateKey || !/^[A-Za-z]{2}$/.test(f.country) || !f.bank)
          return err("App id, private key, a two-letter country and the bank's name are all required");
        const redirect = ebRedirect(str(body.origin));
        if (!redirect) return err("Open OpenBooks at http://127.0.0.1 or http://localhost to connect Enable Banking");
        const state = ebState(e, p);
        const a = yield* ebStart(f, redirect, state);
        conns[p] = {
          ...conns[p],
          pending: { ...f, state, bank: a.bank, country: a.country, validUntil: a.validUntil },
          authUrl: a.url,
          lastError: null,
          needsYou: null,
        };
        yield* save(e, conns);
        return {} as Result;
      } else if (t === "onezero" && body.otpCode) {
        // One Zero step 2
        const pend = conns[p]?.pending;
        if (!pend) return err("Start again: enter email, password and phone first");
        const r = yield* scrape({ action: "verify", companyId: "oneZero", otpContext: pend.otpContext, otpCode: str(body.otpCode).trim() });
        const c = conns[p]!;
        delete c.pending;
        Object.assign(c, {
          secret: { email: pend.email!, password: pend.password!, otpLongTermToken: r.otpLongTermToken ?? "" },
          lastError: null,
          needsYou: null,
        });
      } else if (t === "onezero") {
        // One Zero step 1: sends the SMS
        const f = { email: field("email"), password: field("password"), phoneNumber: field("phoneNumber") };
        if (!f.email || !f.password || !f.phoneNumber) return err("Email, password and phone number are all required");
        let phone = f.phoneNumber.replace(/[\s().\-\u200e\u200f\u202a-\u202e]/g, "");
        if (phone.startsWith("00")) phone = `+${phone.slice(2)}`;
        else if (phone.startsWith("0")) phone = `+972${phone.slice(1)}`;
        else if (/^972\d{8,9}$/.test(phone)) phone = `+${phone}`;
        if (!/^\+\d{10,15}$/.test(phone)) return err("Enter a valid phone number with country code (e.g. +972 50 123 4567 or 050-123-4567)");
        f.phoneNumber = phone;
        const r = yield* scrape({ action: "trigger", companyId: "oneZero", phoneNumber: f.phoneNumber });
        conns[p] = { ...conns[p], pending: { email: f.email, password: f.password, otpContext: r.otpContext ?? "" } };
        yield* save(e, conns);
        return {} as Result;
      } else if (t === "plaid" && body.publicToken) {
        // Plaid step 2: the public token from Link becomes the access token; the keys leave pending for the secret
        const k = conns[p]?.pending;
        if (!k?.clientId || !k.secret || !k.env) return err("Start again: enter the Plaid keys first");
        const d = yield* plaid({ clientId: k.clientId, secret: k.secret, env: k.env }, "/item/public_token/exchange", { public_token: str(body.publicToken) });
        const c = conns[p]!;
        delete c.pending;
        delete c.linkToken;
        Object.assign(c, { secret: { clientId: k.clientId, secret: k.secret, env: k.env, accessToken: str(d.access_token) }, lastError: null, needsYou: null });
      } else if (t === "plaid") {
        // Plaid step 1: the keys buy a Link token the browser opens Plaid Link with; the keys wait as pending
        const f = { clientId: field("clientId"), secret: field("secret"), env: field("env") };
        if (!f.clientId || !f.secret) return err("Client ID and secret are required");
        if (!PLAID_ENVS.has(f.env)) return err("Environment must be sandbox or production");
        const d = yield* plaid(f, "/link/token/create", {
          user: { client_user_id: "openbooks" },
          client_name: "OpenBooks",
          products: ["transactions"],
          country_codes: ["US", "CA", "GB", "IE", "FR", "ES", "NL", "DE"],
          language: "en",
          transactions: { days_requested: 730 },
        });
        conns[p] = { ...conns[p], pending: f, linkToken: str(d.link_token) };
        yield* save(e, conns);
        return {} as Result;
      } else {
        // any israeli-bank-scrapers company: log in and sync first; nothing is saved unless that works
        const creds: Record<string, string> = {};
        for (const [k, v] of Object.entries(cr)) if ((typeof v === "string" || Number.isInteger(v)) && String(v).trim()) creds[k] = String(v).trim();
        const dir = store.dir(e);
        const file = inboxFile(p);
        const startedAt = now();
        const before = yield* Effect.promise(() => countInboxRows(dir, file));
        const accounts = yield* scraperSync(dir, t, creds, file);
        const after = yield* Effect.promise(() => countInboxRows(dir, file));
        const endedAt = now();
        const prevHist = Array.isArray(conns[p]?.history) ? conns[p]!.history! : [];
        conns[p] = {
          ...conns[p],
          secret: creds,
          accounts,
          lastSync: endedAt,
          lastError: null,
          needsYou: null,
          history: [{ startedAt, endedAt, ok: true, rowsAdded: Math.max(0, after - before) }, ...prevHist].slice(0, MAX_HISTORY),
        };
        yield* save(e, conns);
        return {} as Result;
      }
      yield* save(e, conns);
      const x = yield* syncOne(e, conns, p); // first sync right away
      return x ? err(x) : ({} as Result);
    }).pipe(Effect.catchTag("ConnectorError", (x) => Effect.succeed(err(x.message)))),
  );

/** The bank sends the browser back here with ?code&state (or ?error): the session is created and the first sync runs. */
export const enableBankingCallback = (e: string, body: Body) =>
  withEntityLock(
    e,
    Effect.gen(function* () {
      const state = str(body.state);
      const key = ebStateKey(state);
      const conns = yield* load(e);
      const pend = key ? conns[key]?.pending : undefined;
      if (!key || !pend?.state || !pend.appId || !pend.privateKey || !sameSecret(pend.state, state))
        return err("This bank authorization isn't one OpenBooks started (or it was already used). Start the connection again.");
      const c = conns[key]!;
      delete c.pending;
      delete c.authUrl;
      if (!body.code) {
        yield* save(e, conns);
        return err(`The bank authorization didn't complete: ${str(body.error_description || body.error || "no code").slice(0, 200)}`);
      }
      const s = yield* ebSession({ appId: pend.appId, privateKey: pend.privateKey }, str(body.code), pend.validUntil ?? "").pipe(
        Effect.tapError(() => save(e, conns)), // the failed attempt must not keep the pending state
      );
      c.secret = {
        appId: pend.appId,
        privateKey: pend.privateKey,
        bank: pend.bank ?? "",
        country: pend.country ?? "",
        sessionId: s.sessionId,
        validUntil: s.validUntil,
        accountsJson: JSON.stringify(s.accounts),
      };
      c.expiresAt = s.validUntil;
      c.lastError = null;
      c.needsYou = null;
      yield* save(e, conns);
      const x = yield* syncOne(e, conns, key);
      return x ? err(x) : ({} as Result);
    }).pipe(Effect.catchTag("ConnectorError", (x) => Effect.succeed(err(x.message)))),
  );

const PATHS: Record<string, (e: string, body: Body) => Effect.Effect<Result, VaultError, ConnectionStore | ConnectionVault | Scraper>> = {
  "/api/connect": connect,
  "/api/sync": (e, b) => sync(e, str(b.provider || "")),
  "/api/disconnect": (e, b) => disconnect(e, str(b.provider || "")),
  [EB_CALLBACK]: enableBankingCallback,
};

/** books.py's connectors.handle: null = not ours, {error} = failed, {} = done (the server then sends state). */
export { ebStateEntity };
export const handle = (e: string, p: string, body: Body) => (Object.hasOwn(PATHS, p) ? PATHS[p]!(e, body) : Effect.succeed(null));
