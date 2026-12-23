// SimpleFIN (incl. SimpleFIN Bridge and Lunch Flow), Wise, Enable Banking, Stripe, and Polar.sh connectors.
// SimpleFIN, Wise, and Enable Banking write the israeli-bank-scrapers file shape (`source: "scraper"`);
// Stripe (`source: "stripe"`) and Polar (`source: "polar"`) write dedicated double-entry / MoR inbox JSON files read by
// `readers/stripe.ts` and `readers/polar.ts`.
// Secrets (access URL, token, private key, session) live in the vault-sealed `secret` field of the row and never reach errors or logs.
import { createPrivateKey, createSign, randomBytes, timingSafeEqual } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { Effect } from "effect";
import { extractDescriptor, extractPartnerRef } from "../readers/ref-extract.ts";
import { fail, last4, now, readJson, str, writeInbox, type Json } from "./index.ts";

type Txn = {
  date: string;
  chargedAmount: number;
  chargedCurrency: string;
  description: string;
  memo?: string;
  exchangeRate?: number;
  identifier?: string;
  status: "completed";
  /** What the bank says about the other side (see TransferLink in @openbooks/schema). */
  link?: {
    to?: { amount: number; currency: string };
    ref?: string;
    party?: string;
    fee?: number;
    eta?: string;
    traceId?: string;
    uetr?: string;
    payoutId?: string;
    transferId?: string;
    descriptor?: string;
    partnerRef?: string;
  };
};
type Acct = { accountNumber: string; balance: number | null; currency: string; txns: Txn[] };

const DAY = 86400;
const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const clean = (s: unknown, n = 200) =>
  Array.from(str(s))
    .filter((c) => c >= " " && c !== "\x7f")
    .slice(0, n)
    .join("");
const cur = (c: unknown) => (/^[A-Za-z]{3}$/.test(str(c)) ? str(c).toUpperCase() : "XXX"); // SimpleFIN allows a URL for custom currencies
const amount = (v: unknown) => {
  const n = Number(str(v));
  return Number.isFinite(n) ? n : null;
};

/** Resolve API base URL allowing test overrides either at root (`http://127.0.0.1:9999`) or versioned (`http://127.0.0.1:9999/v1`). */
const apiVersionBase = (envVal: string | undefined, defaultUrl: string): string => {
  const raw = (envVal ?? defaultUrl).trim().replace(/\/+$/, "");
  try {
    const u = new URL(raw);
    if (u.pathname === "" || u.pathname === "/") return `${raw}/v1`;
  } catch {
    // keep raw
  }
  return raw;
};

const retryAfterMs = (h: Headers): number | null => {
  const raw = h.get("retry-after")?.trim();
  if (!raw) return null;
  const secs = Number(raw);
  if (Number.isFinite(secs) && secs >= 0) return Math.round(secs * 1000);
  const dateMs = Date.parse(raw);
  return Number.isFinite(dateMs) ? Math.max(0, dateMs - Date.now()) : null;
};

/** One HTTP call with `429`/`503` `Retry-After` jittered backoff on idempotent reads; never puts the URL or token in an error. */
const call = (label: string, url: string, init: RequestInit = {}) =>
  Effect.tryPromise({
    try: async () => {
      const method = (init.method ?? "GET").toUpperCase();
      const canRetry = method === "GET" || method === "HEAD";
      for (let attempt = 0; ; attempt++) {
        const r = await fetch(url, { ...init, signal: AbortSignal.timeout(60_000) });
        if (canRetry && (r.status === 429 || r.status === 503) && attempt < 3) {
          const ra = retryAfterMs(r.headers);
          const delay =
            ra === 0 ? 0 : Math.min(15_000, ra !== null ? ra + Math.floor(Math.random() * 250) : 250 * 2 ** attempt + Math.floor(Math.random() * 150));
          await r.text().catch(() => "");
          if (delay > 0) await new Promise((resolve) => setTimeout(resolve, delay));
          continue;
        }
        const text = await r.text();
        let json: Json = {};
        try {
          const j = JSON.parse(text) as unknown;
          if (j && typeof j === "object") json = j as Json;
        } catch {
          // not JSON: claim answers are plain text
        }
        return { status: r.status, ok: r.ok, headers: r.headers, text, json };
      }
    },
    catch: (x) => fail(`Can't reach ${label}: ${clean((x as Error)?.message ?? "network error", 100)}`),
  });

/** Keeps what an earlier sync saw before `startDay` (per account or global) and wasn't seen again. */
const keepOld = (prev: Json | null, accts: Acct[], startDay: string | ReadonlyMap<string, string>) => {
  const old = Array.isArray(prev?.accounts) ? (prev.accounts as Acct[]) : [];
  const sig = (acctNum: string, t: Txn) => (t.identifier ? `${acctNum}|id:${t.identifier}` : `${acctNum}|row:${t.date}|${t.chargedAmount}|${t.description}`);
  const fresh = new Set(accts.flatMap((a) => a.txns.map((t) => sig(a.accountNumber, t))));
  for (const oa of old) {
    const cut = typeof startDay === "string" ? startDay : (startDay.get(oa.accountNumber) ?? "");
    const keep = (oa.txns ?? []).filter((t) => (!cut || t.date < cut) && !fresh.has(sig(oa.accountNumber, t)));
    const na = accts.find((a) => a.accountNumber === oa.accountNumber);
    if (na) na.txns = [...keep, ...na.txns];
    else accts.push({ ...oa, txns: keep });
  }
};
const file = (name: string, companyId: string, accounts: Acct[], extra: Json = {}) => ({
  source: "scraper",
  companyId,
  name,
  syncedAt: now(),
  ...extra,
  accounts,
});
const labels = (name: string, accts: Acct[]) => accts.map((a) => `${name} ••${last4(a.accountNumber)}`);

// ---------- SimpleFIN ----------
const SF = "SimpleFIN";
/** Setup token (base64 of the claim URL) -> access URL, by POSTing the claim URL once. A token works only once. */
export const simplefinClaim = (setupToken: string) =>
  Effect.gen(function* () {
    let claim: URL;
    try {
      claim = new URL(Buffer.from(setupToken.replace(/\s/g, ""), "base64").toString("utf8").trim());
    } catch {
      return yield* fail("That isn't a SimpleFIN setup token");
    }
    if (claim.protocol !== "https:") return yield* fail("That isn't a SimpleFIN setup token");
    const r = yield* call(SF, claim.href, { method: "POST" });
    if (r.status === 403) return yield* fail("SimpleFIN doesn't know this setup token or it was already claimed. Create a new one (each works once).");
    if (!r.ok) return yield* fail(`SimpleFIN claim failed (${r.status})`);
    const url = r.text.trim();
    try {
      const u = new URL(url);
      if (u.protocol === "https:" && u.username) return url;
    } catch {
      // falls through
    }
    return yield* fail("SimpleFIN answered the claim with something that isn't an access URL");
  });

const sfGet = (accessUrl: string, params: Record<string, string | number>) =>
  Effect.gen(function* () {
    const u = new URL(accessUrl);
    const auth = "Basic " + Buffer.from(`${decodeURIComponent(u.username)}:${decodeURIComponent(u.password)}`).toString("base64");
    u.username = u.password = ""; // fetch refuses credentials in the URL; the spec sends them as Basic auth
    const q = new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)]));
    const r = yield* call(SF, `${u.href.replace(/\/$/, "")}/accounts?${q}`, { headers: { Authorization: auth, Accept: "application/json" } });
    if (r.status === 403) return yield* fail("SimpleFIN refused the access URL (revoked or wrong credentials). Disconnect and connect with a new setup token.");
    if (r.status === 402) return yield* fail("SimpleFIN says payment is required: renew the subscription with your SimpleFIN / Lunch Flow provider.");
    if (!r.ok) return yield* fail(`SimpleFIN ${r.status} on /accounts`);
    return r.json;
  });

/** First sync: a year in 90-day windows (servers cap the range per request); later syncs: since the last one, 14 days back for late postings. */
export const simplefinSync = (dir: string, s: Record<string, string>, fileName = "simplefin-sync.json") =>
  Effect.gen(function* () {
    const prev = yield* Effect.promise(() => readJson(path.join(dir, "inbox", fileName)));
    const nowS = Math.floor(Date.now() / 1000);
    const lastS = prev?.syncedAt ? Math.floor(Date.parse(str(prev.syncedAt)) / 1000) : NaN;
    const floor = Number.isFinite(lastS) ? lastS - 14 * DAY : nowS - 365 * DAY;
    const byId = new Map<string, Acct>();
    const errs: string[] = [];
    for (let end = nowS + 1, i = 0; end > floor && i < 6; end -= 90 * DAY, i++) {
      // pending rows are left out (default): they arrive on the sync after they post
      const d = yield* sfGet(s.accessUrl ?? "", { "start-date": Math.max(end - 90 * DAY, floor), "end-date": end });
      const list = Array.isArray(d.errlist)
        ? (d.errlist as Json[]).map((e) => clean(e.msg || e.code))
        : Array.isArray(d.errors)
          ? (d.errors as unknown[]).map((e) => clean(e))
          : [];
      for (const m of list) if (m && !errs.includes(m)) errs.push(m);
      for (const a of (Array.isArray(d.accounts) ? d.accounts : []) as Json[]) {
        const id = str(a.id),
          c = cur(a.currency);
        const acct = byId.get(id) ?? { accountNumber: id, balance: amount(a.balance), currency: c, txns: [] }; // the newest window's balance wins
        for (const t of (Array.isArray(a.transactions) ? a.transactions : []) as Json[]) {
          const posted = Number(t.posted),
            amt = amount(t.amount);
          if (t.pending || !posted || amt === null) continue;
          if (acct.txns.some((x) => x.identifier === str(t.id))) continue;
          acct.txns.push({
            date: isoDay(posted * 1000),
            chargedAmount: amt,
            chargedCurrency: c,
            description: clean(t.description, 300),
            identifier: str(t.id),
            status: "completed",
          });
        }
        byId.set(id, acct);
      }
    }
    const accts = [...byId.values()];
    if (!accts.length && errs.length) return yield* fail(`${SF}: ${errs.join("; ")}`);
    keepOld(prev, accts, isoDay(floor * 1000));
    yield* writeInbox(dir, fileName, file(SF, "simplefin", accts, { startDate: isoDay(floor * 1000) }));
    // the data is saved even when the server reported a problem (a bank needing re-login, incomplete data): show it, retry next sync
    if (errs.length) return yield* fail(`${SF}: ${errs.join("; ")}`);
    return labels(SF, accts);
  });

// ---------- Wise ----------
const wiseBase = () => (process.env.OPENBOOKS_WISE_API ?? "https://api.wise.com").replace(/\/+$/, "");
const SCA =
  "Wise wouldn't release balance statements or activities to this personal API token. Wise requires strong customer authentication on balance statements outside the US, Canada, Australia, New Zealand, Singapore and Malaysia (including Israel, the UK and the EEA). Download a CSV statement from Wise (Account → Statements) and import it with “Import a CSV”.";
const wiseGet = (token: string, p: string, params: Record<string, string> = {}, privateKey?: string) =>
  Effect.gen(function* () {
    const q = new URLSearchParams(params).toString();
    const url = `${wiseBase()}${p}${q ? `?${q}` : ""}`;
    const headers: Record<string, string> = { Authorization: `Bearer ${token}`, Accept: "application/json" };
    const r = yield* call("Wise", url, { headers });
    const ott = r.status === 403 ? r.headers.get("x-2fa-approval")?.trim() : "";
    if (ott && privateKey) {
      const sig = yield* Effect.try({
        try: () =>
          createSign("RSA-SHA256")
            .update(ott)
            .sign(createPrivateKey(normPem(privateKey)), "base64"),
        catch: () => fail("The Wise private key isn't a valid RSA private key in PEM form (-----BEGIN PRIVATE KEY-----)"),
      });
      return yield* call("Wise", url, { headers: { ...headers, "x-2fa-approval": ott, "X-Signature": sig } });
    }
    return r;
  });
const wiseOk = (r: { status: number; ok: boolean }, p: string) =>
  r.status === 401 ? fail("Wise refused the API token. Check it's an active personal token.") : r.ok ? Effect.void : fail(`Wise API ${r.status} on ${p}`);

const stripWiseTags = (s: string) =>
  s
    .replace(/<\/?[a-z]+>/gi, "")
    .replace(/\s+/g, " ")
    .trim();
const parseWiseAmt = (raw: unknown): { value: number; currency: string; sign: "+" | "-" | "" } | null => {
  const m = /^\s*([+-])?\s*([\d,\s]+(?:\.\d+)?)\s*([A-Z]{3})\b/i.exec(str(raw));
  if (!m) return null;
  const v = Number(m[2]!.replace(/[,\s]/g, ""));
  if (!Number.isFinite(v)) return null;
  return { value: Math.abs(v), currency: m[3]!.toUpperCase(), sign: (m[1] as "+" | "-" | undefined) ?? "" };
};
const WISE_CREDIT_TYPES = new Set([
  "BALANCE_DEPOSIT",
  "ACQUIRING_PAYMENT",
  "BALANCE_CASHBACK",
  "BALANCE_INTEREST",
  "CARD_CASHBACK",
  "EXCESS_REFUND",
  "FEE_REFUND",
  "REWARD",
]);
const WISE_CONVERSION_TYPES = new Set(["INTERBALANCE", "AUTO_CONVERSION"]);

/** Connect-time check: lists the profiles, so a wrong token is refused before anything is saved. */
export const wiseCheck = (token: string, privateKey?: string) =>
  wiseGet(token, "/v2/profiles", {}, privateKey).pipe(Effect.flatMap((r) => wiseOk(r, "/v2/profiles")));

const money = (x: unknown) => {
  const m = (x ?? null) as Json | null,
    v = amount(m?.value),
    c = str(m?.currency).toUpperCase();
  return v !== null && /^[A-Z]{3}$/.test(c) ? { amount: Math.abs(v), currency: c } : undefined;
};

/** Detect Wise `type=FLAT` split fee rows (`FEE`, `ISSUED_FEE`, `CONVERSION_FEE`, `TRANSFER_FEE`, or `"Wise Charges for: ..."`). */
const isWiseFlatFeeRow = (t: Json): boolean => {
  const txType = str(t.type).toUpperCase();
  const d = (t.details ?? null) as Json | null;
  const detType = str(d?.type).toUpperCase();
  const desc = str(d?.description);
  return txType === "FEE" || detType.includes("FEE") || /^wise charges for\b/i.test(desc);
};

/** Build structured `exchangeDetails` memo note when Wise provides conversion rate/amounts. */
const wiseExchangeMemo = (t: Json): string => {
  const ex = (t.exchangeDetails ?? null) as Json | null;
  if (!ex) return "";
  const parts: string[] = [];
  const fromAmt = money(ex.fromAmount);
  const toAmt = money(ex.toAmount);
  const rate = amount(ex.rate);
  if (fromAmt && toAmt) parts.push(`fx=${fromAmt.amount}_${fromAmt.currency}->${toAmt.amount}_${toAmt.currency}`);
  if (rate !== null && rate > 0) parts.push(`rate=${rate}`);
  return parts.join(" ");
};

const WISE_ERR_LIMIT = 3;
type WiseBudget = { lookupErrs: number; etaErrs: number };

/**
 * What Wise says about a statement line: its fee (from `totalFees` or sibling `type=FLAT` fee row), who sent it (deposits) and their
 * reference, the target amount of a conversion (`details.targetAmount` or `exchangeDetails.toAmount`), and for money sent out
 * (`TRANSFER-<id>`) the exact amount and currency the recipient got, from the transfer itself. `type=FLAT` fee rows never trigger
 * transfer lookups or carry `TransferLink`. Isolated 404/4xx responses never disable lookups; only `>= 3` consecutive 5xx/network errors trip the breaker.
 */
const wiseLink = (token: string, t: Json, v: number, siblingFee: number | null, budget: WiseBudget, privateKey?: string) =>
  Effect.gen(function* () {
    if (isWiseFlatFeeRow(t)) return undefined;
    const d = (t.details ?? null) as Json | null,
      ex = (t.exchangeDetails ?? null) as Json | null,
      ref = str(t.referenceNumber),
      rowCur = str((t.amount as Json | undefined)?.currency).toUpperCase();
    let to = v < 0 ? (money(d?.targetAmount) ?? money(ex?.toAmount)) : undefined;
    let reference = str(d?.paymentReference).trim();
    let party = str(d?.senderName).trim();
    let eta = "";
    const m = /^TRANSFER-(\d+)$/.exec(ref);
    if (v < 0 && m && budget.lookupErrs < WISE_ERR_LIMIT) {
      const r = yield* wiseGet(token, `/v1/transfers/${m[1]}`, {}, privateKey).pipe(Effect.orElseSucceed(() => null));
      if (!r || r.status >= 500) budget.lookupErrs++;
      else budget.lookupErrs = 0;
      const x = r?.ok ? ((r.json ?? {}) as Json) : null;
      const tv = amount(x?.targetValue),
        tc = str(x?.targetCurrency).toUpperCase();
      if (tv !== null && /^[A-Z]{3}$/.test(tc)) to = { amount: Math.abs(tv), currency: tc };
      reference ||= str(((x?.details ?? null) as Json | null)?.reference).trim();
      // when Wise expects it to land: the other bank's deposit is looked for around this day, not the day it left
      if (r?.ok && budget.etaErrs < WISE_ERR_LIMIT) {
        const e = yield* wiseGet(token, `/v1/delivery-estimates/${m[1]}`, {}, privateKey).pipe(Effect.orElseSucceed(() => null));
        if (!e || e.status >= 500) budget.etaErrs++;
        else budget.etaErrs = 0;
        const when = e?.ok ? str((e.json as Json | undefined)?.estimatedDeliveryDate) : "";
        if (/^\d{4}-\d{2}-\d{2}/.test(when)) eta = when.slice(0, 10);
      }
    }
    if (!party && v < 0 && !/^CONVERSION-/i.test(ref))
      party = str(d?.description)
        .replace(/^Sent money to\s+/i, "")
        .trim();
    const directFee = amount((t.totalFees as Json | undefined)?.value);
    const fee = directFee !== null && Math.abs(directFee) > 0 ? Math.abs(directFee) : siblingFee !== null && siblingFee > 0 ? siblingFee : null;
    const partnerRef = extractPartnerRef(reference, str(d?.description));
    const descriptor = extractDescriptor(reference, str(d?.description));
    const link = {
      ...(to && to.currency !== rowCur ? { to } : {}),
      ...(reference ? { ref: clean(reference, 140) } : {}),
      ...(party ? { party: clean(party, 140) } : {}),
      ...(fee !== null && fee > 0 ? { fee: Math.abs(fee) } : {}),
      ...(eta ? { eta } : {}),
      ...(m || /^CONVERSION-[A-Za-z0-9-]+$/i.test(ref) ? { transferId: ref } : {}),
      ...(partnerRef ? { partnerRef } : {}),
      ...(descriptor ? { descriptor } : {}),
    };
    return Object.keys(link).length ? link : undefined;
  });

/**
 * Fallback for SCA-protected Wise profiles (Israel, UK, EEA, etc.) where `/balance-statements/` returns 403.
 * Uses Wise's non-SCA `/v1/profiles/{id}/activities` + `/v1/transfers` endpoints alongside `/v4/profiles/{id}/balances`.
 * Returns `null` if `/activities` itself returns 403.
 */
const wiseActivitiesProfile = (token: string, profileId: string, balances: Json[], biz: boolean, budget: WiseBudget, privateKey?: string) =>
  Effect.gen(function* () {
    const activities: Json[] = [];
    const seenCursors = new Set<string>();
    let cursor = "";
    for (let page = 0; page < 50; page++) {
      const params: Record<string, string> = { status: "COMPLETED", size: "100" };
      if (cursor) params.nextCursor = cursor;
      const r = yield* wiseGet(token, `/v1/profiles/${profileId}/activities`, params, privateKey);
      if (r.status === 403 || r.status === 404) {
        if (page === 0) return null;
        break;
      }
      yield* wiseOk(r, "/activities");
      const batch = (Array.isArray(r.json.activities) ? r.json.activities : []) as Json[];
      activities.push(...batch);
      const next = str(r.json.cursor).trim();
      if (!next || !batch.length || seenCursors.has(next)) break;
      seenCursors.add(next);
      cursor = next;
    }

    // Best-effort fetch of profile transfers scoped to the activities window so active >2,000-transfer profiles never miss recent transfers.
    const transfersById = new Map<string, Json | null>();
    const transferDates = activities
      .filter((a) => str(a.type).toUpperCase() === "TRANSFER" || str((a.resource as Json | null)?.type).toUpperCase() === "TRANSFER")
      .map((a) => str(a.createdOn || a.updatedOn).slice(0, 10))
      .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d))
      .sort();
    const earliestTransferMs = transferDates.length ? Date.parse(`${transferDates[0]}T00:00:00.000Z`) - 7 * DAY * 1000 : NaN;
    const createdDateStart = Number.isFinite(earliestTransferMs) ? new Date(earliestTransferMs).toISOString() : "";
    for (let offset = 0, page = 0; page < 20; page++, offset += 100) {
      const params: Record<string, string> = { profile: profileId, limit: "100", offset: String(offset) };
      if (createdDateStart) params.createdDateStart = createdDateStart;
      const tr = yield* wiseGet(token, "/v1/transfers", params, privateKey).pipe(Effect.orElseSucceed(() => null));
      if (!tr?.ok) break;
      const list = (Array.isArray(tr.json) ? tr.json : JSON.parse(tr.text || "[]")) as Json[];
      for (const item of list) {
        const id = str(item.id).trim();
        if (id) transfersById.set(id, item);
      }
      if (list.length < 100) break;
    }
    let onDemandLookups = 0;
    const WISE_ONDEMAND_LIMIT = 200;

    const byCur = new Map<string, Acct>();
    for (const b of balances) {
      const c = cur(b.currency);
      byCur.set(c, { accountNumber: (biz ? "B" : "") + c, balance: amount((b.amount as Json | undefined)?.value), currency: c, txns: [] });
    }
    const acctFor = (c: string): Acct => {
      let a = byCur.get(c);
      if (!a) {
        a = { accountNumber: (biz ? "B" : "") + c, balance: null, currency: c, txns: [] };
        byCur.set(c, a);
      }
      return a;
    };

    activities.sort((x, y) => str(x.createdOn || x.updatedOn).localeCompare(str(y.createdOn || y.updatedOn)));
    for (const a of activities) {
      const date = str(a.createdOn || a.updatedOn).slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
      const type = str(a.type).toUpperCase();
      const res = (a.resource ?? null) as Json | null;
      const resType = str(res?.type).toUpperCase();
      const resId = str(res?.id).trim();
      const actId = str(a.id).trim() || `${type}-${resId || date}`;
      const rawTitle = str(a.title);
      const title = clean(stripWiseTags(rawTitle) || type || "Wise", 300);
      const descText = clean(stripWiseTags(str(a.description)), 200);
      const pAmt = parseWiseAmt(a.primaryAmount);
      const sAmt = parseWiseAmt(a.secondaryAmount);

      // Currency conversions between two Wise balances: emit both legs respecting signs/tags.
      if (WISE_CONVERSION_TYPES.has(type) && pAmt && sAmt && pAmt.currency !== sAmt.currency) {
        const primaryIsOut = pAmt.sign === "-" || sAmt.sign === "+" || (pAmt.sign !== "+" && sAmt.sign !== "-" && /<negative>/i.test(rawTitle));
        const fromAmt = primaryIsOut ? pAmt : sAmt;
        const toAmt = primaryIsOut ? sAmt : pAmt;
        const fxNote = `fx=${fromAmt.value}_${fromAmt.currency}->${toAmt.value}_${toAmt.currency}`;
        const rate = fromAmt.value > 0 ? Math.round((toAmt.value / fromAmt.value) * 1e6) / 1e6 : null;
        const memo = [descText && !title.toLowerCase().includes(descText.toLowerCase()) ? descText : "", fxNote, rate ? `rate=${rate}` : ""]
          .filter(Boolean)
          .join(" · ");
        const convId = `CONVERSION-${actId}`;
        acctFor(fromAmt.currency).txns.push({
          date,
          chargedAmount: -fromAmt.value,
          chargedCurrency: fromAmt.currency,
          description: title,
          ...(memo ? { memo } : {}),
          ...(rate ? { exchangeRate: rate } : {}),
          identifier: `${actId}#out`,
          status: "completed",
          link: { to: { amount: toAmt.value, currency: toAmt.currency }, transferId: convId },
        });
        acctFor(toAmt.currency).txns.push({
          date,
          chargedAmount: toAmt.value,
          chargedCurrency: toAmt.currency,
          description: title,
          ...(memo ? { memo } : {}),
          ...(rate ? { exchangeRate: rate } : {}),
          identifier: `${actId}#in`,
          status: "completed",
          link: { transferId: convId },
        });
        continue;
      }

      const isTransfer = type === "TRANSFER" || resType === "TRANSFER";
      const isRefund = type.includes("REFUND") || /\brefund\b/i.test(title);
      if (
        isTransfer &&
        !isRefund &&
        resId &&
        /^\d+$/.test(resId) &&
        !transfersById.has(resId) &&
        onDemandLookups < WISE_ONDEMAND_LIMIT &&
        budget.lookupErrs < WISE_ERR_LIMIT
      ) {
        onDemandLookups++;
        const trRes = yield* wiseGet(token, `/v1/transfers/${resId}`, {}, privateKey).pipe(Effect.orElseSucceed(() => null));
        if (!trRes || trRes.status >= 500) budget.lookupErrs++;
        else budget.lookupErrs = 0;
        transfersById.set(resId, trRes?.ok ? ((trRes.json ?? null) as Json | null) : null);
      }
      const tr = isTransfer && !isRefund && resId ? (transfersById.get(resId) ?? undefined) : undefined;
      if (tr) {
        const srcCur = cur(tr.sourceCurrency || pAmt?.currency || "USD");
        const srcVal = Math.abs(amount(tr.sourceValue) ?? pAmt?.value ?? 0);
        if (srcVal === 0) continue;
        const tgtVal = amount(tr.targetValue);
        const tgtCur = cur(tr.targetCurrency);
        const hasTgt = tgtVal !== null && tgtVal !== 0 && tgtCur !== "XXX";
        const rate = amount(tr.rate);
        const trRef = clean(str(((tr.details ?? null) as Json | null)?.reference || tr.reference).trim(), 200);
        const isCredit =
          /<positive>/i.test(rawTitle) ||
          /<positive>/i.test(str(a.primaryAmount)) ||
          pAmt?.sign === "+" ||
          (pAmt?.sign !== "-" && sAmt?.sign === "+") ||
          (pAmt?.sign !== "-" &&
            sAmt?.sign !== "-" &&
            !/<negative>/i.test(rawTitle) &&
            (WISE_CREDIT_TYPES.has(type) ||
              type === "INCOMING_TRANSFER" ||
              /^(added|received|deposit)\b/i.test(descText) ||
              (tr.sourceAccount == null && !/^sent\b/i.test(descText) && !/^sent money to\b/i.test(title))));
        const bookCur = isCredit && hasTgt ? tgtCur : srcCur;
        const bookVal = isCredit && hasTgt ? Math.abs(tgtVal!) : srcVal;
        const signed = isCredit ? bookVal : -bookVal;
        const to = !isCredit && hasTgt && tgtCur !== srcCur ? { amount: Math.abs(tgtVal!), currency: tgtCur } : undefined;
        // Resolve exact Wise fee on outbound transfers via non-SCA quote endpoint (with algebraic fallback when rate + targetValue are present).
        let transferFee: number | null = null;
        let feeFromQuote = false;
        const quoteUuid = str(tr.quoteUuid).trim();
        if (!isCredit && quoteUuid && budget.etaErrs < WISE_ERR_LIMIT) {
          const qr = yield* wiseGet(token, `/v3/profiles/${profileId}/quotes/${quoteUuid}`, {}, privateKey).pipe(Effect.orElseSucceed(() => null));
          if (!qr || qr.status >= 500) budget.etaErrs++;
          else budget.etaErrs = 0;
          if (qr?.ok) {
            const qj = qr.json as Json;
            const opts = Array.isArray(qj.paymentOptions) ? (qj.paymentOptions as Json[]) : [];
            const payIn = str(qj.payIn || qj.preferredPayIn).toUpperCase();
            const picked =
              opts.find((o) => !o.disabled && payIn && str(o.payIn).toUpperCase() === payIn) ??
              opts.find((o) => !o.disabled && str(o.payIn).toUpperCase() === "BALANCE") ??
              opts.find((o) => !o.disabled) ??
              opts[0];
            const ft = amount(((picked?.fee ?? null) as Json | null)?.total ?? qj.fee);
            if (ft !== null && ft > 0) {
              transferFee = Math.round(ft * 100) / 100;
              feeFromQuote = true;
            }
          }
        }
        if (transferFee === null && !isCredit && hasTgt && rate !== null && rate > 0) {
          const implied = Math.round((srcVal - Math.abs(tgtVal!) / rate) * 100) / 100;
          if (implied >= 0.01 && implied < srcVal * 0.25) transferFee = implied;
        }
        const showFx = hasTgt && tgtCur !== srcCur;
        const fxParts = [
          showFx ? `fx=${srcVal}_${srcCur}->${Math.abs(tgtVal!)}_${tgtCur}` : "",
          rate !== null && rate > 0 && showFx ? `rate=${rate}` : "",
          transferFee !== null && transferFee > 0 ? `fee=${transferFee}_${srcCur}` : "",
        ].filter(Boolean);
        const memoParts = [
          trRef && !title.toLowerCase().includes(trRef.toLowerCase()) ? trRef : "",
          descText && !title.toLowerCase().includes(descText.toLowerCase()) && descText.toLowerCase() !== trRef.toLowerCase() ? descText : "",
          fxParts.join(" "),
        ].filter(Boolean);
        const memo = memoParts.join(" · ");
        const party = title.replace(/^Sent money to\s+/i, "").trim();
        const partnerRef = extractPartnerRef(trRef, title);
        const descriptor = extractDescriptor(trRef, title);
        const link = {
          ...(to ? { to } : {}),
          ...(trRef ? { ref: clean(trRef, 140) } : {}),
          ...(party ? { party: clean(party, 140) } : {}),
          ...(transferFee !== null && transferFee > 0 ? { fee: transferFee } : {}),
          ...(resId ? { transferId: `TRANSFER-${resId}` } : {}),
          ...(partnerRef ? { partnerRef } : {}),
          ...(descriptor ? { descriptor } : {}),
        };
        acctFor(bookCur).txns.push({
          date,
          chargedAmount: signed,
          chargedCurrency: bookCur,
          description: title,
          ...(memo ? { memo } : {}),
          ...(rate !== null && rate > 0 ? { exchangeRate: rate } : {}),
          identifier: resId ? (isCredit ? `TRANSFER-${resId}#in` : `TRANSFER-${resId}`) : actId,
          status: "completed",
          ...(Object.keys(link).length ? { link } : {}),
        });
        // Wise /v1/transfers returns post-fee net `sourceValue` for balance-funded outbound transfers
        // (`srcVal * rate ≈ tgtVal` or same-currency), while Wise debits `srcVal + transferFee` from the balance.
        // Emit the sibling unlinked fee row (matching type=FLAT statement semantics) so account balances reconcile to 0.00.
        const isNetSourceVal =
          !isCredit &&
          transferFee !== null &&
          transferFee > 0 &&
          feeFromQuote &&
          (!hasTgt || tgtCur === srcCur || (rate !== null && rate > 0 && Math.abs(srcVal * rate - Math.abs(tgtVal!)) <= 0.15));
        if (isNetSourceVal) {
          acctFor(bookCur).txns.push({
            date,
            chargedAmount: -transferFee!,
            chargedCurrency: bookCur,
            description: "Wise transfer fee",
            memo: resId ? `Fee for TRANSFER-${resId}${party ? ` (${party})` : ""}` : `Fee for ${party || title}`,
            identifier: resId ? `TRANSFER-${resId}#fee` : `${actId}#fee`,
            status: "completed",
          });
        }
        continue;
      }

      const isPositive =
        pAmt?.sign === "+" ||
        sAmt?.sign === "+" ||
        /<positive>/i.test(rawTitle) ||
        (!pAmt?.sign && !sAmt?.sign && !/<negative>/i.test(rawTitle) && WISE_CREDIT_TYPES.has(type));
      // For single-leg debits, secondaryAmount is what actually left the Wise balance.
      const amt = !isPositive && sAmt && sAmt.value > 0 ? sAmt : (pAmt ?? sAmt);
      if (!amt || amt.value === 0) continue;
      const signed = isPositive ? amt.value : -amt.value;
      const fxNote = pAmt && sAmt && pAmt.currency !== sAmt.currency ? `fx=${sAmt.value}_${sAmt.currency}->${pAmt.value}_${pAmt.currency}` : "";
      const memo = [descText && !title.toLowerCase().includes(descText.toLowerCase()) ? descText : "", fxNote].filter(Boolean).join(" · ");
      const to =
        isTransfer && !isRefund && !isPositive && pAmt && sAmt && pAmt.currency !== sAmt.currency ? { amount: pAmt.value, currency: pAmt.currency } : undefined;
      const partnerRef = extractPartnerRef(descText, title);
      const descriptor = extractDescriptor(descText, title);
      const identifier = isRefund && resId ? `TRANSFER-${resId}#${type.toLowerCase()}-${actId}` : actId;
      const link = {
        ...(to ? { to } : {}),
        ...(isTransfer && !isRefund && resId ? { transferId: `TRANSFER-${resId}` } : {}),
        ...(partnerRef ? { partnerRef } : {}),
        ...(descriptor ? { descriptor } : {}),
      };
      acctFor(amt.currency).txns.push({
        date,
        chargedAmount: signed,
        chargedCurrency: amt.currency,
        description: title,
        ...(memo ? { memo } : {}),
        identifier,
        status: "completed",
        ...(Object.keys(link).length ? { link } : {}),
      });
    }
    return [...byCur.values()];
  });

export const wiseSync = (dir: string, s: Record<string, string>, fileName = "wise-sync.json") =>
  Effect.gen(function* () {
    const budget: WiseBudget = { lookupErrs: 0, etaErrs: 0 };
    const token = s.token ?? "";
    const privateKey = s.privateKey || undefined;
    const prev = yield* Effect.promise(() => readJson(path.join(dir, "inbox", fileName)));
    const pr = yield* wiseGet(token, "/v2/profiles", {}, privateKey);
    yield* wiseOk(pr, "/v2/profiles");
    const profiles = (Array.isArray(pr.json) ? pr.json : JSON.parse(pr.text || "[]")) as Json[];
    const accts: Acct[] = [];
    const startByAcct = new Map<string, string>();
    let scaBlockedProfiles = 0;
    for (const p of profiles) {
      const profileId = str(p.id);
      const biz = str(p.type).toUpperCase() === "BUSINESS" && profiles.length > 1; // same currency in both profiles must stay two accounts
      const br = yield* wiseGet(token, `/v4/profiles/${profileId}/balances`, { types: "STANDARD" }, privateKey);
      yield* wiseOk(br, "/balances");
      const balances = (JSON.parse(br.text || "[]") as Json[]).filter((x) => x.type === "STANDARD" || x.type === undefined);
      const profileAccts: Acct[] = [];
      const profileStarts = new Map<string, string>();
      let profileSca = false;
      for (const b of balances) {
        const c = cur(b.currency),
          acct: Acct = { accountNumber: (biz ? "B" : "") + c, balance: amount((b.amount as Json | undefined)?.value), currency: c, txns: [] };
        const rawTxs: Json[] = [];
        const rawSeen = new Set<string>();
        let oldestStart = "";
        // balance statements span at most 469 days: walk back in 460-day windows until one is empty (5 at most)
        for (let end = Date.now(), i = 0; i < 5; i++) {
          const start = end - 460 * DAY * 1000;
          oldestStart = isoDay(start);
          const r = yield* wiseGet(
            token,
            `/v1/profiles/${profileId}/balance-statements/${str(b.id)}/statement.json`,
            {
              currency: c,
              intervalStart: new Date(start).toISOString(),
              intervalEnd: new Date(end).toISOString(),
              type: "FLAT",
            },
            privateKey,
          );
          if (r.status === 403) {
            profileSca = true;
            break;
          }
          yield* wiseOk(r, "/statement");
          const txs = (Array.isArray(r.json.transactions) ? r.json.transactions : []) as Json[];
          if (i === 0) {
            const eb = amount((r.json.endOfStatementBalance as Json | undefined)?.value);
            if (eb !== null) acct.balance = eb;
          }
          const windowSeen: string[] = [];
          for (const t of txs) {
            const a = t.amount as Json | undefined,
              d = t.details as Json | undefined,
              v = amount(a?.value);
            if (v === null) continue;
            const dedupKey = `${str(t.referenceNumber)}|${str(t.date)}|${v}|${cur(a?.currency ?? c)}|${clean(d?.description || d?.type || "Wise", 300)}|${str(t.type)}`;
            // Deduplicate only against earlier windows so two genuinely identical same-timestamp rows in one statement survive.
            if (rawSeen.has(dedupKey)) continue;
            windowSeen.push(dedupKey);
            rawTxs.push(t);
          }
          for (const k of windowSeen) rawSeen.add(k);
          if (!txs.length) break;
          end = start - 1;
        }
        if (profileSca) break;

        // Sort oldest-first across all windows with a deterministic secondary tie-breaker
        // so duplicate `referenceNumber` suffixes (`#2`, `#3`) stay stable across future syncs.
        rawTxs.sort((x, y) => {
          const xd = str(x.date),
            yd = str(y.date);
          if (xd !== yd) return xd.localeCompare(yd);
          const xt = str(x.type),
            yt = str(y.type);
          if (xt !== yt) return xt.localeCompare(yt);
          const xa = amount((x.amount as Json | undefined)?.value) ?? 0;
          const ya = amount((y.amount as Json | undefined)?.value) ?? 0;
          if (xa !== ya) return xa - ya;
          const xdesc = str((x.details as Json | undefined)?.description || (x.details as Json | undefined)?.type);
          const ydesc = str((y.details as Json | undefined)?.description || (y.details as Json | undefined)?.type);
          return xdesc.localeCompare(ydesc);
        });

        // Fold explicit `type=FLAT` fee rows into sibling transfer/conversion `link.fee` across window boundaries.
        // Keep the fee row itself in `acct.txns` (unlinked, `wiseLink` returns undefined) so bank fees stay on P&L
        // and `endOfStatementBalance` reconciles cleanly.
        const flatFeesByRef = new Map<string, number>();
        for (const t of rawTxs) {
          const ref = str(t.referenceNumber);
          if (!ref || !isWiseFlatFeeRow(t)) continue;
          const fv = amount((t.amount as Json | undefined)?.value);
          if (fv !== null && fv !== 0) {
            flatFeesByRef.set(ref, Math.round(((flatFeesByRef.get(ref) ?? 0) + Math.abs(fv)) * 100) / 100);
          }
        }

        const seen = new Map<string, number>();
        for (const t of rawTxs) {
          const a = t.amount as Json | undefined,
            d = t.details as Json | undefined,
            v = amount(a?.value);
          if (v === null) continue;
          const ref = str(t.referenceNumber);
          const n = seen.get(ref) ?? 0;
          seen.set(ref, n + 1);
          const siblingFee = ref ? (flatFeesByRef.get(ref) ?? null) : null;
          const link = yield* wiseLink(token, t, v, siblingFee, budget, privateKey);
          const fxMemo = wiseExchangeMemo(t);
          const exRate = amount((t.exchangeDetails as Json | undefined)?.rate);
          const desc = clean(d?.description || d?.type || "Wise", 300);
          const msgRef = clean(link?.ref || str(d?.paymentReference).trim(), 200);
          const memoParts = [msgRef && !desc.toLowerCase().includes(msgRef.toLowerCase()) ? msgRef : "", fxMemo].filter(Boolean);
          const memo = memoParts.join(" · ");
          acct.txns.push({
            date: str(t.date).slice(0, 10),
            chargedAmount: v,
            chargedCurrency: cur(a?.currency ?? c),
            description: desc,
            ...(memo ? { memo } : {}),
            ...(exRate !== null && exRate > 0 ? { exchangeRate: exRate } : {}),
            identifier: ref ? (n ? `${ref}#${n + 1}` : ref) : undefined,
            status: "completed",
            ...(link ? { link } : {}),
          });
        }
        profileAccts.push(acct);
        if (oldestStart) profileStarts.set(acct.accountNumber, oldestStart);
      }
      if (profileSca || !balances.length) {
        const fallback = yield* wiseActivitiesProfile(token, profileId, balances, biz, budget, privateKey);
        if (fallback) {
          for (const fa of fallback) {
            const ds = fa.txns
              .map((t) => t.date)
              .filter(Boolean)
              .sort();
            if (ds.length) startByAcct.set(fa.accountNumber, ds[0]!);
          }
          accts.push(...fallback);
        } else if (profileSca) scaBlockedProfiles++;
      } else {
        for (const [k, v] of profileStarts) startByAcct.set(k, v);
        accts.push(...profileAccts);
      }
    }
    if (!accts.length && scaBlockedProfiles > 0) return yield* fail(SCA);
    keepOld(prev, accts, startByAcct);
    yield* writeInbox(dir, fileName, file("Wise", "wise", accts));
    return labels("Wise", accts);
  });

// ---------- Stripe (Balance Transactions + Multi-Currency Balances) ----------
const stripeBase = () => apiVersionBase(process.env.OPENBOOKS_STRIPE_API, "https://api.stripe.com/v1");

const stripeGet = (token: string, p: string, params: Record<string, string | number> = {}) =>
  Effect.gen(function* () {
    const q = new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)])).toString();
    const r = yield* call("Stripe", `${stripeBase()}${p}${q ? `?${q}` : ""}`, {
      headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
    });
    if (r.status === 401 || r.status === 403) {
      return yield* fail(`Stripe refused the API key (${r.status}). Check it's an active read-only restricted key (rk_live_…).`);
    }
    if (!r.ok) {
      const errMsg = clean(((r.json.error as Json | undefined)?.message as string | undefined) ?? "", 140);
      return yield* fail(`Stripe API ${r.status} on ${p}${errMsg && !errMsg.includes(token) ? `: ${errMsg}` : ""}`);
    }
    return r.json;
  });

/** Connect-time validation: verifies the Stripe key can read `/v1/balance` (or `/v1/balance_transactions?limit=1` if balance scope omitted). */
export const stripeCheck = (token: string) =>
  stripeGet(token, "/balance").pipe(
    Effect.catchTag("ConnectorError", (e) =>
      e.message.includes("403") ? stripeGet(token, "/balance_transactions", { limit: 1 }).pipe(Effect.asVoid) : Effect.fail(e),
    ),
    Effect.asVoid,
  );

/**
 * Sync Stripe `/v1/balance` + cursor-paginated `/v1/balance_transactions` (`limit=100` + `starting_after`) + optional `/v1/payouts`.
 * Writes `inbox/stripe[-N]-sync.json` (`source: "stripe"`), ingested with exact Gross - Fee = Net accounting by `readers/stripe.ts`.
 */
export const stripeSync = (dir: string, s: Record<string, string>, fileName = "stripe-sync.json") =>
  Effect.gen(function* () {
    const token = s.token ?? "";
    const prev = yield* Effect.promise(() => readJson(path.join(dir, "inbox", fileName)));
    const byId = new Map<string, Json>(
      (Array.isArray(prev?.transactions) ? (prev.transactions as Json[]) : []).filter((t) => t && typeof t.id === "string").map((t) => [str(t.id), t]),
    );

    // 1. Live available + pending multi-currency balances
    const balance = yield* stripeGet(token, "/balance").pipe(
      Effect.catchTag("ConnectorError", (e) => (e.message.includes("403") ? Effect.succeed(null) : Effect.fail(e))),
    );

    // 2. Cursor-paginate `/v1/balance_transactions` (`starting_after` + `limit=100`),
    //    always re-reading a 30-day rolling lookback window so late-attaching `bt.payout` converges.
    const lookbackCutoff = Math.floor(Date.now() / 1000) - 30 * DAY;
    let startingAfter = "";
    for (let page = 0; page < 500; page++) {
      const d = yield* stripeGet(token, "/balance_transactions", {
        limit: 100,
        ...(startingAfter ? { starting_after: startingAfter } : {}),
      });
      const data = (Array.isArray(d.data) ? d.data : []) as Json[];
      let allOldAndKnown = data.length > 0;
      for (const bt of data) {
        const id = str(bt.id);
        if (!id) continue;
        const created = Number(bt.created ?? 0);
        if (!byId.has(id) || created >= lookbackCutoff) allOldAndKnown = false;
        byId.set(id, bt);
      }
      const lastId = data.length ? str(data.at(-1)?.id) : "";
      if (!d.has_more || !lastId || lastId === startingAfter || (prev && allOldAndKnown)) break;
      startingAfter = lastId;
    }

    // 3. Optional cursor-paginated `/v1/payouts` enrichment for exact arrival_date / status / statement_descriptor if restricted key permits it.
    //    Keep paging through the 30-day window and until any previously non-final payout (`pending`/`in_transit`) is refreshed.
    const NON_FINAL_PAYOUT = new Set(["pending", "in_transit"]);
    const payoutsById = new Map<string, Json>(
      (Array.isArray(prev?.payouts) ? (prev.payouts as Json[]) : []).filter((p) => p && typeof p.id === "string").map((p) => [str(p.id), p]),
    );
    const pendingPayoutIds = new Set([...payoutsById.entries()].filter(([, p]) => NON_FINAL_PAYOUT.has(str(p.status).toLowerCase())).map(([id]) => id));
    let payoutAfter = "";
    for (let page = 0; page < 100; page++) {
      const pd = yield* stripeGet(token, "/payouts", {
        limit: 100,
        ...(payoutAfter ? { starting_after: payoutAfter } : {}),
      }).pipe(Effect.catchTag("ConnectorError", () => Effect.succeed(null)));
      if (!pd) break;
      const pData = (Array.isArray(pd.data) ? pd.data : []) as Json[];
      let allOldAndKnown = pData.length > 0;
      for (const p of pData) {
        const pid = str(p.id);
        if (!pid) continue;
        const ts = Number(p.created ?? p.arrival_date ?? 0);
        const st = str(p.status).toLowerCase();
        if (!payoutsById.has(pid) || ts >= lookbackCutoff || NON_FINAL_PAYOUT.has(st)) allOldAndKnown = false;
        pendingPayoutIds.delete(pid);
        payoutsById.set(pid, p);
      }
      const lastPayoutId = pData.length ? str(pData.at(-1)?.id) : "";
      if (!pd.has_more || !lastPayoutId || lastPayoutId === payoutAfter || (prev?.payouts && allOldAndKnown && pendingPayoutIds.size === 0)) break;
      payoutAfter = lastPayoutId;
    }
    const payouts = [...payoutsById.values()].sort(
      (a, b) => Number(a.created ?? a.arrival_date ?? 0) - Number(b.created ?? b.arrival_date ?? 0) || str(a.id).localeCompare(str(b.id)),
    );

    const transactions = [...byId.values()].sort((a, b) => Number(a.created ?? 0) - Number(b.created ?? 0) || str(a.id).localeCompare(str(b.id)));

    const currencies = new Set<string>();
    if (balance && typeof balance === "object") {
      for (const bucket of ["available", "pending"] as const) {
        const arr = (balance as Json)[bucket];
        if (Array.isArray(arr)) for (const x of arr as Json[]) if (typeof x?.currency === "string") currencies.add(cur(x.currency));
      }
    }
    for (const t of transactions) if (typeof t.currency === "string") currencies.add(cur(t.currency));
    if (!currencies.size) currencies.add("USD");

    yield* writeInbox(dir, fileName, {
      source: "stripe",
      syncedAt: now(),
      ...(balance ? { balance } : {}),
      ...(payouts.length ? { payouts } : {}),
      transactions,
    });

    // Archive manual `stripe-*.json` dumps whose transaction IDs are completely covered by the live sync
    yield* Effect.promise(async () => {
      const inboxDir = path.join(dir, "inbox");
      const entries = await fs.readdir(inboxDir).catch(() => [] as string[]);
      for (const f of entries) {
        if (!/^stripe-.*\.json$/.test(f) || f.endsWith("-sync.json")) continue;
        const old = await readJson(path.join(inboxDir, f));
        const ts = old?.transactions;
        if (!Array.isArray(ts) || !ts.length || !ts.every((t: Json) => t && "id" in t)) continue;
        if (ts.every((t: Json) => byId.has(str(t.id)))) {
          await fs.mkdir(path.join(dir, "archive"), { recursive: true });
          await fs.rename(path.join(inboxDir, f), path.join(dir, "archive", f));
        }
      }
    });

    return [...currencies].sort().map((c) => `Stripe ${c}`);
  });

// ---------- Polar.sh (Merchant of Record API) ----------
const polarBase = () => apiVersionBase(process.env.OPENBOOKS_POLAR_API, "https://api.polar.sh/v1");

const polarGet = (token: string, p: string, params: Record<string, string | number> = {}) =>
  Effect.gen(function* () {
    const q = new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)])).toString();
    const r = yield* call("Polar", `${polarBase()}${p}${q ? `?${q}` : ""}`, {
      headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
    });
    return r;
  });

const polarFail = (r: { status: number; json: Json }, p: string, token: string) => {
  if (r.status === 401 || r.status === 403) {
    return fail(`Polar refused the API token (${r.status}). Check it's an active Polar token (polar_oat_… or polar_pat_…).`);
  }
  const detail = clean((r.json.detail as string | undefined) ?? (r.json.error_description as string | undefined) ?? "", 140);
  return fail(`Polar API ${r.status} on ${p}${detail && !detail.includes(token) ? `: ${detail}` : ""}`);
};

/** Connect-time validation via `/v1/organizations` (falling back to `/v1/orders?limit=1` for order-scoped tokens). */
export const polarCheck = (token: string) =>
  Effect.gen(function* () {
    const orgRes = yield* polarGet(token, "/organizations", { limit: 1 });
    if (orgRes.ok) return;
    if (orgRes.status === 403 || orgRes.status === 404) {
      const ordRes = yield* polarGet(token, "/orders", { limit: 1 });
      if (ordRes.ok) return;
      return yield* polarFail(ordRes, "/orders", token);
    }
    return yield* polarFail(orgRes, "/organizations", token);
  });

const polarPaginate = (token: string, endpoint: string, optional = false) =>
  Effect.gen(function* () {
    const items: Json[] = [];
    for (let page = 1; page <= 200; page++) {
      const r = yield* polarGet(token, endpoint, { page, limit: 100 });
      if (!r.ok) {
        if (optional && (r.status === 403 || r.status === 404 || r.status === 405)) return items;
        return yield* polarFail(r, endpoint, token);
      }
      const batch = (Array.isArray(r.json.items) ? r.json.items : Array.isArray(r.json.data) ? r.json.data : Array.isArray(r.json) ? r.json : []) as Json[];
      items.push(...batch);
      const pagination = r.json.pagination as Json | undefined;
      const maxPage = typeof pagination?.max_page === "number" ? pagination.max_page : null;
      if (!batch.length || (maxPage !== null ? page >= maxPage : batch.length < 100 && !r.json.has_more)) break;
    }
    return items;
  });

/**
 * Sync Polar.sh Merchant-of-Record `/v1/organizations`, `/v1/orders`, `/v1/transactions/search` (or `/v1/transactions`), and `/v1/payouts`.
 * Writes `inbox/polar[-N]-sync.json` (`source: "polar"`), booked on strict ex-tax reseller basis by `readers/polar.ts`.
 */
export const polarSync = (dir: string, s: Record<string, string>, fileName = "polar-sync.json") =>
  Effect.gen(function* () {
    const token = s.token ?? "";
    const prev = yield* Effect.promise(() => readJson(path.join(dir, "inbox", fileName)));

    const organizations = yield* polarPaginate(token, "/organizations", true);
    const freshOrders = yield* polarPaginate(token, "/orders", false);

    // Fetch `/v1/transactions/search` or `/v1/transactions` if available on this Polar API version / token scope
    let freshTxns = yield* polarPaginate(token, "/transactions/search", true);
    if (!freshTxns.length) {
      freshTxns = yield* polarPaginate(token, "/transactions", true);
    }
    const freshPayouts = yield* polarPaginate(token, "/payouts", true);

    const mergeById = (oldArr: unknown, freshArr: Json[]) => {
      const m = new Map<string, Json>();
      if (Array.isArray(oldArr)) {
        for (const x of oldArr as Json[]) if (x && typeof x.id === "string") m.set(x.id, x);
      }
      for (const x of freshArr) if (x && typeof x.id === "string") m.set(x.id, x);
      return [...m.values()];
    };

    const orders = mergeById(prev?.orders, freshOrders).sort((a, b) => str(a.created_at).localeCompare(str(b.created_at)));
    const transactions = mergeById(prev?.transactions, freshTxns).sort((a, b) => str(a.created_at).localeCompare(str(b.created_at)));
    const payouts = mergeById(prev?.payouts, freshPayouts).sort((a, b) => str(a.created_at).localeCompare(str(b.created_at)));

    const currencies = new Set<string>();
    for (const o of orders) if (typeof o.currency === "string") currencies.add(cur(o.currency));
    for (const p of payouts) if (typeof p.currency === "string") currencies.add(cur(p.currency));
    if (!currencies.size) currencies.add("USD");

    yield* writeInbox(dir, fileName, {
      source: "polar",
      syncedAt: now(),
      ...(organizations.length ? { organizations } : {}),
      orders,
      ...(transactions.length ? { transactions } : {}),
      ...(payouts.length ? { payouts } : {}),
    });

    return [...currencies].sort().map((c) => `Polar ${c}`);
  });

// ---------- Enable Banking ----------
const EB = "https://api.enablebanking.com";
const b64u = (x: string | Buffer) => Buffer.from(x).toString("base64url");
const normPem = (s: string) => s.replaceAll("\\n", "\n").trim();

/** The RS256 JWT every Enable Banking call carries (header kid = application id; up to 24 h of life, 1 h used). */
export const ebJwt = (appId: string, pem: string, iat = Math.floor(Date.now() / 1000)) => {
  const input = `${b64u(JSON.stringify({ typ: "JWT", alg: "RS256", kid: appId }))}.${b64u(JSON.stringify({ iss: "enablebanking.com", aud: "api.enablebanking.com", iat, exp: iat + 3600 }))}`;
  try {
    return `${input}.${b64u(
      createSign("RSA-SHA256")
        .update(input)
        .sign(createPrivateKey(normPem(pem))),
    )}`;
  } catch {
    throw fail("The private key isn't a valid RSA private key in PEM form (-----BEGIN PRIVATE KEY-----)");
  }
};

const ebCall = (c: { appId: string; privateKey: string }, method: "GET" | "POST", p: string, params: Record<string, string> = {}, body?: Json) =>
  Effect.gen(function* () {
    const jwt = yield* Effect.try({ try: () => ebJwt(c.appId, c.privateKey), catch: (x) => x as ReturnType<typeof fail> });
    const q = new URLSearchParams(params).toString();
    return yield* call("Enable Banking", `${EB}${p}${q ? `?${q}` : ""}`, {
      method,
      headers: { Authorization: `Bearer ${jwt}`, Accept: "application/json", ...(body ? { "Content-Type": "application/json" } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
  });
const ebFail = (r: { status: number; json: Json }, p: string) =>
  fail(
    r.status === 401 || r.status === 403
      ? `Enable Banking refused the request (${r.status}) on ${p}. The app id or key may be wrong, or the bank consent was revoked or expired: reconnect.`
      : `Enable Banking ${r.status} on ${p}${r.json.message ? `: ${clean(r.json.message)}` : ""}`,
  );
const ebJson = (c: { appId: string; privateKey: string }, method: "GET" | "POST", p: string, params: Record<string, string> = {}, body?: Json) =>
  Effect.gen(function* () {
    const r = yield* ebCall(c, method, p, params, body);
    return r.ok ? r.json : yield* ebFail(r, p);
  });

/** state = entity, connection key and a nonce: the callback route finds the connection from it, and the nonce proves it's ours. */
export const ebState = (entity: string, key: string) => b64u(JSON.stringify([entity, key, randomBytes(24).toString("hex")]));
export const ebStateEntity = (state: string): string | null => {
  try {
    const [e] = JSON.parse(Buffer.from(state, "base64url").toString()) as unknown[];
    return typeof e === "string" ? e : null;
  } catch {
    return null;
  }
};
export const ebStateKey = (state: string): string | null => {
  try {
    const [, k] = JSON.parse(Buffer.from(state, "base64url").toString()) as unknown[];
    return typeof k === "string" ? k : null;
  } catch {
    return null;
  }
};
export const sameSecret = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
export const EB_CALLBACK = "/api/enablebanking/callback";
export const ebRedirect = (origin: string) => (/^http:\/\/(127\.0\.0\.1|localhost)(:\d{1,5})?$/.test(origin) ? origin + EB_CALLBACK : null);

/** Step 1: find the bank (ASPSP) and start the authorization. Returns the bank's login URL and the expiry we ask for (consent: 180 days at most). */
export const ebStart = (c: { appId: string; privateKey: string; country: string; bank: string }, redirectUrl: string, state: string) =>
  Effect.gen(function* () {
    const list = ((yield* ebJson(c, "GET", "/aspsps", { country: c.country.toUpperCase() })).aspsps ?? []) as Json[];
    const want = c.bank.trim().toLowerCase();
    const bank = list.find((a) => str(a.name).toLowerCase() === want) ?? list.find((a) => str(a.name).toLowerCase().includes(want));
    if (!bank) {
      const some = list
        .slice(0, 8)
        .map((a) => str(a.name))
        .join(", ");
      return yield* fail(`No bank called “${clean(c.bank, 60)}” in ${clean(c.country, 2).toUpperCase()}${some ? `. Some that exist: ${some}` : ""}`);
    }
    const maxS = Number(bank.maximum_consent_validity) || 180 * DAY;
    const validUntil = new Date(Date.now() + Math.min(maxS, 180 * DAY) * 1000 - 60_000).toISOString();
    const a = yield* ebJson(c, "POST", "/auth", undefined, {
      access: { valid_until: validUntil },
      aspsp: { name: str(bank.name), country: str(bank.country) },
      state,
      redirect_url: redirectUrl,
      psu_type: "personal",
    });
    if (typeof a.url !== "string") return yield* fail("Enable Banking didn't return a bank login URL");
    return { url: a.url, bank: str(bank.name), country: str(bank.country), validUntil };
  });

/** Step 2: the code from the callback becomes a session. `accounts` is the list of {uid, iban?, currency}. */
export const ebSession = (c: { appId: string; privateKey: string }, code: string, fallbackValidUntil: string) =>
  Effect.gen(function* () {
    const d = yield* ebJson(c, "POST", "/sessions", undefined, { code });
    if (typeof d.session_id !== "string") return yield* fail("Enable Banking didn't return a session");
    const accounts = ((Array.isArray(d.accounts) ? d.accounts : []) as Json[])
      .filter((a) => typeof a.uid === "string")
      .map((a) => ({ uid: str(a.uid), iban: str((a.account_id as Json | undefined)?.iban), currency: str(a.currency) }));
    const validUntil = str((d.access as Json | undefined)?.valid_until) || fallbackValidUntil;
    return { sessionId: d.session_id, accounts, validUntil };
  });

const BAL_ORDER = ["CLBD", "ITBD", "CLAV", "ITAV", "XPCD"];
export const enablebankingSync = (dir: string, s: Record<string, string>, fileName = "enablebanking-sync.json") =>
  Effect.gen(function* () {
    if (s.validUntil && Date.parse(s.validUntil) < Date.now()) return yield* fail("The bank consent has expired. Reconnect to keep syncing.");
    const c = { appId: s.appId ?? "", privateKey: s.privateKey ?? "" };
    const sessAccts = JSON.parse(s.accountsJson || "[]") as { uid: string; iban: string; currency: string }[];
    const prev = yield* Effect.promise(() => readJson(path.join(dir, "inbox", fileName)));
    const lastMs = prev?.syncedAt ? Date.parse(str(prev.syncedAt)) : NaN;
    const first = !Number.isFinite(lastMs);
    const accts: Acct[] = [];
    const startByAcct = new Map<string, string>();
    let startDay = isoDay(Date.now() - 365 * DAY * 1000);
    for (const sa of sessAccts) {
      const bals = ((yield* ebJson(c, "GET", `/accounts/${sa.uid}/balances`)).balances ?? []) as Json[];
      const bal = BAL_ORDER.map((t) => bals.find((b) => b.balance_type === t)).find(Boolean) ?? bals[0];
      const ba = bal?.balance_amount as Json | undefined;
      const currency = cur(ba?.currency ?? sa.currency);
      const acct: Acct = { accountNumber: sa.iban || sa.uid, balance: amount(ba?.amount), currency, txns: [] };
      // banks cap how far back they answer: a year on the first sync, retried at 90 days if the bank says no
      let from = first ? Date.now() - 365 * DAY * 1000 : lastMs - 14 * DAY * 1000,
        shrunk = false;
      for (let key = "", pages = 0; pages < 200; pages++) {
        const r = yield* ebCall(c, "GET", `/accounts/${sa.uid}/transactions`, {
          date_from: isoDay(from),
          transaction_status: "BOOK",
          ...(key ? { continuation_key: key } : {}),
        });
        if (!r.ok) {
          if (first && !shrunk && !key && (r.status === 400 || r.status === 422)) {
            shrunk = true;
            from = Date.now() - 90 * DAY * 1000;
            continue;
          }
          return yield* ebFail(r, "/transactions");
        }
        for (const t of (Array.isArray(r.json.transactions) ? r.json.transactions : []) as Json[]) {
          const ta = t.transaction_amount as Json | undefined,
            v = amount(ta?.amount),
            date = str(t.booking_date || t.value_date || t.transaction_date).slice(0, 10);
          if (v === null || !date) continue;
          const out = t.credit_debit_indicator === "DBIT";
          const memo = ((Array.isArray(t.remittance_information) ? t.remittance_information : []) as unknown[])
            .map((x) => clean(x, 200))
            .filter(Boolean)
            .join(" ");
          const who = clean((t[out ? "creditor" : "debtor"] as Json | undefined)?.name, 200);
          const id = str(t.entry_reference || t.transaction_id);
          acct.txns.push({
            date,
            chargedAmount: out ? -Math.abs(v) : Math.abs(v),
            chargedCurrency: cur(ta?.currency ?? currency),
            description: who || memo || "Bank transaction",
            ...(who && memo ? { memo } : {}),
            identifier: id || undefined,
            status: "completed",
          });
        }
        const next = str(r.json.continuation_key);
        if (!next || next === key) break;
        key = next;
      }
      const acctStart = isoDay(from);
      startByAcct.set(acct.accountNumber, acctStart);
      startDay = acctStart;
      accts.push(acct);
    }
    keepOld(prev, accts, startByAcct);
    yield* writeInbox(dir, fileName, file("Enable Banking", "enablebanking", accts, { startDate: startDay }));
    return labels("Enable Banking", accts);
  });
