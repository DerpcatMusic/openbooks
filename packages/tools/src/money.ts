// Money across the books: the exchange-rate cache, net worth in one currency, and transfer pairs between accounts and entities.
// Shared by the HTTP server (/api/networth, /api/fx, /api/transfers) and the tools (net_worth, vat_report). Logic is in core
// (fx.ts, reports.ts dailyBalances, transfers.ts); this file reads the books and keeps the rates.
import {
  accountCurrencies,
  assetDailyValues,
  checkAnchors,
  convert,
  currencyOf,
  dailyBalances,
  decideTransfer,
  detectMergedTransfers,
  evidence,
  group,
  inSide,
  isCard,
  isFlow,
  MAX_GAP_DAYS,
  mergeAnchors,
  nativeOf,
  rateOn,
  rowInBase,
  refOf,
  round2,
  signedTransferDiff,
  suggestTransfers,
  todayIso,
  transferAccounts,
  transferCandidates,
  transferGap,
  transferJourneys,
  type Anchors,
  type RateTable,
  type TransferMatch,
  type TransferOptions,
  type TransferRow,
  type TransfersDoc,
} from "@openbooks/core";
import { fetchBoiRates } from "@openbooks/importers";
import type { AssetAccount, Txn } from "@openbooks/schema";
import { Books, ClosedPeriod } from "@openbooks/storage";
import { Data, Effect } from "effect";

export class BadPair extends Data.TaggedError("BadInput")<{ message: string }> {}
export type MissingFx = { currency: string; date: string };

const DAY = 86400000;
export { round2, todayIso };
export const shiftIso = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
export const sortMissing = (m: Map<string, MissingFx>) => [...m.values()].sort((a, b) => a.date.localeCompare(b.date) || a.currency.localeCompare(b.currency));
/** What the bank moved, in the account's own currency, whether or not the row was already converted (withBase). */
export const toTransferRow = (entity: string, t: Txn, base: string): TransferRow => ({
  entity,
  id: t.id,
  date: t.date,
  amount: nativeOf(t),
  currency: t.native?.currency ?? t.currency ?? base,
  account: t.account,
  desc: t.desc,
  category: t.category,
  source: t.source,
  memo: t.memo,
  link: t.link,
});
const addRateRange = (need: Record<string, [string, string]>, cur: string, a: string, b: string) => {
  if (a > b) return;
  const r = need[cur];
  need[cur] = !r ? [a, b] : [a < r[0] ? a : r[0], b > r[1] ? b : r[1]];
};
const noteMissingRate = (missing: Map<string, MissingFx>, table: RateTable, currencies: readonly string[], date: string) => {
  for (const c of currencies) if (c !== "ILS" && rateOn(table, c, date) === null) missing.set(`${c}|${date}`, { currency: c, date });
};

// ---------- the rate cache: doc(_app, "fx") ----------
/** rates: currency → date → ILS per unit. spans: the range each currency was fetched for (a date inside it without a rate had none). */
export interface FxDoc {
  rates: Record<string, Record<string, number>>;
  spans: Record<string, [string, string]>;
}
/** Network attempts this process made: a failed or empty range isn't retried for an hour (offline stays fast). */
const tried = new Map<string, number>();
const RETRY_MS = 3600_000;

/**
 * The rate table covering `need` (currency → [from, to]), fetching from the Bank of Israel only the ranges the cache lacks (plus the days
 * before `from` that a weekend lookup reaches back to). Offline or failing: whatever the cache has; missing rates stay missing.
 * Today is never marked fetched (the BoI publishes in the afternoon), so it is asked again after RETRY_MS.
 */
export const ensureRates = (need: Readonly<Record<string, readonly [string, string]>>) =>
  Effect.gen(function* () {
    const bs = yield* Books;
    const doc = yield* bs.doc<FxDoc>("_app", "fx", { rates: {}, spans: {} }).pipe(Effect.orDie);
    const rates = { ...doc.rates },
      spans = { ...doc.spans },
      now = todayIso();
    let changed = false;
    for (const [cur, [from, to]] of Object.entries(need)) {
      if (cur === "ILS" || !/^[A-Z]{3}$/.test(cur)) continue;
      const a = shiftIso(from, -MAX_GAP_DAYS),
        b = to < now ? to : now;
      if (a > b) continue;
      const s = spans[cur];
      const gaps: [string, string][] = !s
        ? [[a, b]]
        : [...(a < s[0] ? [[a, shiftIso(s[0], -1)] as [string, string]] : []), ...(b > s[1] ? [[shiftIso(s[1], 1), b] as [string, string]] : [])];
      for (const [x, y] of gaps) {
        const k = `${cur}|${x}|${y}`;
        if (Date.now() - (tried.get(k) ?? 0) < RETRY_MS) continue;
        tried.set(k, Date.now());
        const got = yield* Effect.tryPromise(() => fetchBoiRates(cur, x, y)).pipe(Effect.orElseSucceed(() => null));
        if (!got) continue; // offline: keep the cache as it is
        rates[cur] = { ...rates[cur], ...got };
        const done = y < now ? y : shiftIso(now, -1); // today stays open
        const prev = spans[cur];
        spans[cur] = [prev && prev[0] < x ? prev[0] : x, prev && prev[1] > done ? prev[1] : done];
        changed = true;
      }
    }
    if (changed) yield* bs.putDoc("_app", "fx", { rates, spans }).pipe(Effect.orDie);
    return rates as RateTable;
  });

/** Rates for these (currency, date) rows: one range per currency. */
export const ratesFor = (rows: readonly { currency: string; date: string }[]) => {
  const need: Record<string, [string, string]> = {};
  for (const { currency, date } of rows) addRateRange(need, currency, date, date);
  return ensureRates(need);
};

/**
 * The rows with `amount` in the books' currency (`base`) at the Bank of Israel rate of the row's day, so every total adds like with like;
 * the bank's own figure stays in `native` (core rowInBase).
 */
export const withBase = <T extends { date: string; amount: number; currency?: string | undefined }>(txns: readonly T[], base: string) =>
  Effect.gen(function* () {
    const foreign = txns.filter((t) => t.currency && t.currency !== base);
    if (!foreign.length) return txns as T[];
    const table = yield* ratesFor(
      foreign.flatMap((t) => [
        { currency: t.currency!, date: t.date },
        { currency: base, date: t.date },
      ]),
    );
    return txns.map((t) => rowInBase(t, base, table));
  });

// ---------- net worth ----------
export interface NetWorthExcluded {
  entity: string;
  account: string;
  reason: "credits-only";
}
export interface NetWorth {
  currency: string;
  dates: string[];
  series: {
    entity: string;
    account: string;
    currency: string;
    liability: boolean;
    values: number[];
    /** the last day's balance in the account's own currency */ last: number;
  }[];
  missing: MissingFx[];
  /** Unanchored credits-only accounts (e.g. One Zero PDF / bit CSV with only deposits and no outflows or balance) excluded so balances aren't overstated. */
  excluded?: NetWorthExcluded[];
}

/** Every entity's bank and card accounts, one end-of-day balance a day from..to, each converted to `currency` at that day's rate. */
export const netWorth = (currency: string, from: string, to: string) =>
  Effect.map(netWorthDetail(currency, from, to), (n): NetWorth => ({
    ...n,
    series: n.series.map(({ entity, account, currency: c, liability, values, native }) => ({
      entity,
      account,
      currency: c,
      liability,
      values,
      last: native.at(-1) ?? 0,
    })),
  }));

/** netWorth plus each account's own-currency balances (`native`). */
export const netWorthDetail = (currency: string, from: string, to: string) =>
  Effect.gen(function* () {
    const bs = yield* Books;
    const raw: { entity: string; account: string; currency: string; values: number[]; isAsset?: boolean }[] = [];
    const excluded: NetWorthExcluded[] = [];
    let dates: string[] = [];
    for (const e of yield* bs.entities) {
      const [txns, { checks }, stored, assets] = [
        yield* bs.ledger(e.id).pipe(Effect.orDie),
        yield* bs.checks(e.id).pipe(Effect.orDie),
        yield* bs.doc<Anchors>(e.id, "anchors", {}).pipe(Effect.orDie),
        yield* bs.doc<AssetAccount[]>(e.id, "assets", []).pipe(Effect.orDie),
      ];
      const base = currencyOf(e),
        cur = accountCurrencies(txns, base),
        anchors = mergeAnchors(checkAnchors(checks), stored),
        d = dailyBalances(txns, anchors, from, to);
      dates = d.dates;
      const usedNames = new Set<string>();
      for (const [account, values] of Object.entries(d.balances)) {
        const acctTxns = txns.filter((t) => t.source !== "journal" && t.account === account);
        const creditsOnlyFeed = acctTxns.every((t) => t.source === "bit") || (account === "One Zero" && (e as { import?: string }).import !== "all");
        if (!anchors[account]?.length && acctTxns.length > 0 && acctTxns.every((t) => t.amount >= 0) && creditsOnlyFeed) {
          // A credits-only feed never imports withdrawals/spending; summing unanchored deposits would fabricate a fake balance.
          excluded.push({ entity: e.id, account, reason: "credits-only" });
          continue;
        }
        usedNames.add(account);
        raw.push({ entity: e.id, account, currency: cur[account] ?? base, values });
      }
      if (Array.isArray(assets)) {
        for (const a of assets) {
          if (!a || !Array.isArray(a.valuations) || !a.valuations.some((v) => v.date <= to)) continue;
          let label = a.name;
          if (usedNames.has(label) && a.provider) label = `${a.name} (${a.provider})`;
          if (usedNames.has(label)) {
            let n = 2;
            while (usedNames.has(`${label} #${n}`)) n++;
            label = `${label} #${n}`;
          }
          usedNames.add(label);
          raw.push({ entity: e.id, account: label, currency: a.currency || base, values: assetDailyValues(a.valuations, dates), isAsset: true });
        }
      }
    }
    const rateNeed: Record<string, [string, string]> = {};
    if (dates.length) {
      addRateRange(rateNeed, currency, from, to);
      for (const s of raw) {
        const firstIdx = s.isAsset ? s.values.findIndex((v) => v !== 0) : 0;
        if (firstIdx >= 0) addRateRange(rateNeed, s.currency, dates[firstIdx]!, to);
      }
    }
    const table = yield* ensureRates(rateNeed);
    const missing = new Map<string, MissingFx>();
    const series = raw.map((s) => ({
      entity: s.entity,
      account: s.account,
      currency: s.currency,
      liability: s.isAsset ? false : isCard(s.account),
      native: s.values,
      values: s.values.map((v, i) => {
        if (s.isAsset && v === 0) return 0;
        const x = convert(table, v, s.currency, currency, dates[i]!);
        if (x !== null) return round2(x);
        noteMissingRate(missing, table, [s.currency, currency], dates[i]!);
        return 0;
      }),
    }));
    return { currency, dates, series, missing: sortMissing(missing), ...(excluded.length ? { excluded } : {}) };
  });

// ---------- combined multi-entity money flow ----------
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
  /** Signed amount converted to the requested display `currency` at Bank of Israel daily rates. */
  amount: number;
  nativeAmount: number;
  nativeCurrency: string;
}
export interface TransferSideOut {
  ref: string;
  entity: string;
  account: string;
  date: string;
  desc: string;
  native: number;
  currency: string;
  /** Absolute amount in the flow's currency. */
  amount: number;
}
export interface TransferJourneyOut {
  legs: {
    out: TransferSideOut;
    in: TransferSideOut;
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
  /** Signed FX spread vs BoI daily rate across legs (positive = cost/loss, negative = FX gain). */
  fxSpread?: number;
}
export interface CombinedFlow {
  currency: string;
  from: string;
  to: string;
  entities: { id: string; name: string; flag: string; currency: string; accounts: string[] }[];
  txns: CombinedFlowTxn[];
  /**
   * Money moved between your own accounts and businesses in the span, as journeys (Mercury → Wise → One Zero is one journey of two
   * legs). Confirmed legs are filed as transfers or settled by the banks' own figures; the other detected ones are left out of the totals
   * until you confirm or reject them. `fee` is what the bank reported, however it is booked. Only explicit bank-reported fees (`link.fee > 0`, not already booked as a separate Wise FLAT fee row) are emitted as `expense:bank-fees`;
   * BoI FX drift is reported honestly as signed `fxSpread` (negative = gain) without fabricating fee expenses.
   */
  transfers: { moved: number; fees: number; fxSpread?: number; pending: number; journeys: TransferJourneyOut[] };
  /** Monthly combined inflows, outflows, and net across all entities in `currency`. */
  monthly: { month: string; in: number; out: number; net: number; moved: number }[];
  /** Worldwide totals and per-entity breakdown after transfer deduplication. */
  totals: {
    in: number;
    out: number;
    net: number;
    uncatCount: number;
    byEntity: { id: string; name: string; flag: string; in: number; out: number; net: number; uncatCount: number }[];
  };
  missing: MissingFx[];
}

const addBucket = (m: Map<string, { in: number; out: number }>, key: string, amt: number, isIn: boolean) => {
  const b = m.get(key) ?? { in: 0, out: 0 };
  if (isIn) b.in += amt;
  else b.out -= amt;
  m.set(key, b);
};

const hasBookedWiseFeeRow = (o: TransferRow, fee: number, rows: readonly TransferRow[]): boolean => {
  if (o.source !== "scraper:wise" || !(fee > 0)) return false;
  const tid = o.link?.transferId?.toLowerCase();
  const ref = o.link?.ref?.toLowerCase();
  const oMs = Date.parse(`${o.date}T00:00:00Z`);
  let feeSum = 0;
  for (const r of rows) {
    if (r.entity !== o.entity || r.account !== o.account || r.source !== "scraper:wise" || r.link || r.amount >= 0) continue;
    if (Math.abs(Date.parse(`${r.date}T00:00:00Z`) - oMs) > DAY) continue;
    if (!/^wise charges for\b|\bfee\b/i.test(r.desc)) continue;
    const text = `${r.desc} ${r.memo ?? ""}`.toLowerCase();
    if (tid && text.includes(tid)) return true;
    if (ref && ref.length >= 4 && text.includes(ref)) return true;
    if (Math.abs(Math.abs(r.amount) - fee) <= 0.01) return true;
    feeSum += Math.abs(r.amount);
  }
  return feeSum > 0 && Math.abs(feeSum - fee) <= 0.01;
};

/**
 * Every entity's real cash-flow transactions (inflows & outflows, excluding internal/inter-entity transfers, owner draws, and loans)
 * in [from, to], converted to `currency` at Bank of Israel daily rates. Runs padded cross-window transfer detection so transfers
 * straddling period boundaries are deduplicated cleanly without leaking fake income or spend.
 */
export const combinedFlow = (currency: string, from: string, to: string) =>
  Effect.gen(function* () {
    const bs = yield* Books;
    const raw: Omit<CombinedFlowTxn, "amount">[] = [];
    const entities: CombinedFlow["entities"] = [];
    const padFrom = shiftIso(from, -14);
    const padTo = shiftIso(to, 14);
    const paddedTransferRows: TransferRow[] = [];
    // every row of every date: cross-window transfers (e.g. Dec 31 -> Jan 2) still resolve cleanly
    const anyDate = new Map<string, TransferRow>();
    const decidedDocs: TransfersDoc[] = [];
    const uncatByEntity = new Map<string, number>();

    for (const e of yield* bs.entities) {
      const txns = yield* bs.ledger(e.id).pipe(Effect.orDie);
      decidedDocs.push(yield* bs.doc<TransfersDoc>(e.id, "transfers", {}).pipe(Effect.orDie));
      const base = currencyOf(e),
        entityName = e.short || e.name || e.id,
        flag = e.flag ?? "",
        accts = new Set<string>();
      let uncat = 0;
      for (const t of txns) {
        if (t.source === "journal") continue;
        // Record every non-journal account before period/isFlow filtering so card-only months still resolve their checking bank fallback.
        accts.add(t.account);
        const row = toTransferRow(e.id, t, base);
        anyDate.set(refOf(row), row);
        if (t.date >= padFrom && t.date <= padTo) paddedTransferRows.push(row);
        if (t.date < from || t.date > to) continue;
        if (t.category === "ask") uncat++;
        if (t.amount === 0 || group(t.category) === "transfer") continue;
        raw.push({
          entity: e.id,
          entityName,
          flag,
          account: t.account,
          id: t.id,
          date: t.date,
          category: t.category,
          desc: t.desc,
          ...(t.who ? { who: t.who } : {}),
          nativeAmount: t.amount,
          nativeCurrency: row.currency,
        });
      }
      uncatByEntity.set(e.id, uncat);
      entities.push({ id: e.id, name: entityName, flag, currency: base, accounts: [...accts].sort() });
    }

    const confirmedMap = new Map<string, { out: TransferRow; in: TransferRow }>();
    for (const d of decidedDocs)
      for (const p of d.confirmed ?? []) {
        const o = anyDate.get(p.out),
          i = anyDate.get(p.in);
        if (o && i && i.date >= from && i.date <= to) confirmedMap.set(`${p.out}|${p.in}`, { out: o, in: i });
      }
    const confirmedPairs = [...confirmedMap.values()];
    const lo = [...confirmedPairs.map((p) => p.out.date), ...paddedTransferRows.map((r) => r.date)].reduce((m, d) => (d < m ? d : m), from);
    const hi = paddedTransferRows.reduce((m, r) => (r.date > m ? r.date : m), to);
    const currencies = [
      ...new Set([currency, ...raw.map((r) => r.nativeCurrency), ...paddedTransferRows.map((r) => r.currency), ...confirmedPairs.map((p) => p.out.currency)]),
    ];
    const table = currencies.length > 1 ? yield* ensureRates(Object.fromEntries(currencies.map((c) => [c, [lo, hi] as const]))) : {};
    const conv = (a: number, f: string, t: string, d: string) => (f === t ? a : convert(table, a, f, t, d));

    const { matches, dedupRefs } = detectMergedTransfers(paddedTransferRows, decidedDocs, { convert: conv });
    for (const p of confirmedPairs) {
      dedupRefs.add(refOf(p.out));
      dedupRefs.add(refOf(p.in));
    }
    const isCardPayoff = (m: { out: TransferRow; in: TransferRow }) => m.out.entity === m.in.entity && (isCard(m.out.account) || isCard(m.in.account));
    // Keep matched cross-window and card-payoff legs in dedupRefs so they never leak into txns as fake spending/income.
    // Filter resolved legs cleanly to arrivals in [from, to] so boundary transfers appear once (in their arrival period).
    const allRowsList = [...anyDate.values()];
    const legs = [
      ...confirmedPairs.map((p) => {
        const sentVal = conv(Math.abs(p.out.amount), p.out.currency, p.in.currency, p.out.date);
        const diff = sentVal !== null && p.in.amount > 0 ? Math.abs(sentVal - p.in.amount) / p.in.amount : 0;
        const explicitFee = p.out.link?.fee && p.out.link.fee > 0 ? Math.abs(p.out.link.fee) : 0;
        return {
          out: p.out,
          in: p.in,
          gap: transferGap(p.out, p.in),
          diff,
          fee: explicitFee,
          evidence: evidence(p.out, p.in),
          confirmed: true,
        };
      }),
      ...matches.filter((m) => m.in.date >= from && m.in.date <= to).map((m) => ({ ...m, confirmed: m.sure === true })),
    ].filter((m) => !isCardPayoff(m));

    const missing = new Map<string, MissingFx>();
    const inCurAbs = (r: TransferRow, n: number) => {
      const v = conv(n, r.currency, currency, r.date);
      if (v === null) noteMissingRate(missing, table, [r.currency, currency], r.date);
      return round2(Math.abs(v ?? 0));
    };
    const inCurSigned = (r: TransferRow, n: number) => {
      const v = conv(n, r.currency, currency, r.date);
      if (v === null) {
        noteMissingRate(missing, table, [r.currency, currency], r.date);
        return 0;
      }
      return round2(v);
    };
    const side = (r: TransferRow): TransferSideOut => ({
      ref: refOf(r),
      entity: r.entity,
      account: r.account,
      date: r.date,
      desc: r.desc,
      native: r.amount,
      currency: r.currency,
      amount: inCurAbs(r, r.amount),
    });
    const entityById = new Map(entities.map((e) => [e.id, e]));
    const feeRowsToEmit: { leg: TransferJourneyOut["legs"][number]; outRow: TransferRow }[] = [];
    const journeys: TransferJourneyOut[] = transferJourneys(legs).map((j) => {
      const ls = j.map((m) => {
        const rawExplicitFee = m.out.link?.fee && m.out.link.fee > 0 ? Math.abs(m.out.link.fee) : 0;
        const emitFee = rawExplicitFee > 0 && !hasBookedWiseFeeRow(m.out, rawExplicitFee, allRowsList);
        const legFee = rawExplicitFee > 0 ? inCurAbs(m.out, rawExplicitFee) : 0; // what the move cost, booked as its own row or not
        const spreadNative = m.out.currency !== m.in.currency ? signedTransferDiff(m.out, m.in, conv) : null;
        const fxSpread = spreadNative !== null ? inCurSigned(m.in, spreadNative) : 0;
        const outAbs = Math.abs(m.out.amount);
        const netSent = rawExplicitFee > 0 && rawExplicitFee < outAbs ? outAbs - rawExplicitFee : outAbs;
        const rate = m.out.currency !== m.in.currency && netSent > 0 ? Math.round((Math.abs(m.in.amount) / netSent) * 10_000) / 10_000 : undefined;
        const code =
          m.out.link?.transferId ||
          m.in.link?.transferId ||
          m.out.link?.partnerRef ||
          m.in.link?.partnerRef ||
          m.out.link?.ref ||
          m.in.link?.ref ||
          m.out.link?.uetr ||
          m.in.link?.uetr ||
          m.out.link?.traceId ||
          m.in.link?.traceId ||
          undefined;
        const legOut: TransferJourneyOut["legs"][number] = {
          out: side(m.out),
          in: side(m.in),
          fee: legFee,
          ...(rawExplicitFee > 0 ? { nativeFee: round2(rawExplicitFee), feeCurrency: m.out.currency } : {}),
          ...(rate !== undefined ? { rate } : {}),
          ...(code ? { code } : {}),
          ...(spreadNative !== null ? { fxSpread } : {}),
          confirmed: (m as (typeof legs)[number]).confirmed,
        };
        if (emitFee && legFee > 0) feeRowsToEmit.push({ leg: legOut, outRow: m.out });
        return legOut;
      });
      const fxTotal = round2(ls.reduce((a, l) => a + (l.fxSpread ?? 0), 0));
      const hasFxSpread = ls.some((l) => l.fxSpread !== undefined);
      return {
        legs: ls,
        sent: ls[0]!.out.amount,
        received: ls.at(-1)!.in.amount,
        fee: round2(ls.reduce((a, l) => a + l.fee, 0)),
        ...(hasFxSpread ? { fxSpread: fxTotal } : {}),
      };
    });
    // Only emit an expense:bank-fees adjustment for explicit bank-reported fees (link.fee > 0) not already booked as a separate Wise FLAT fee row.
    for (const { leg: l } of feeRowsToEmit) {
      const e = entityById.get(l.out.entity);
      raw.push({
        entity: l.out.entity,
        entityName: e?.name ?? l.out.entity,
        flag: e?.flag ?? "",
        account: l.out.account,
        id: `fee~${l.in.ref}`,
        date: l.in.date,
        category: "expense:bank-fees",
        desc: `${l.out.account} → ${l.in.account}`,
        nativeAmount: -l.fee,
        nativeCurrency: currency,
      });
    }

    const txns: CombinedFlowTxn[] = [];
    const byMonth = new Map<string, { in: number; out: number }>();
    const byEnt = new Map(entities.map((e) => [e.id, { in: 0, out: 0 }]));
    for (const r of raw) {
      if (dedupRefs.has(refOf(r))) continue;
      const converted = conv(r.nativeAmount, r.nativeCurrency, currency, r.date);
      if (converted === null) {
        noteMissingRate(missing, table, [r.nativeCurrency, currency], r.date);
        continue;
      }
      const amt = round2(converted);
      txns.push({ ...r, amount: amt });
      const isIn = inSide({ amount: amt, category: r.category });
      addBucket(byMonth, r.date.slice(0, 7), amt, isIn);
      addBucket(byEnt, r.entity, amt, isIn);
    }

    const movedByMonth = new Map<string, number>();
    for (const j of journeys) {
      const ym = j.legs.at(-1)!.in.date.slice(0, 7);
      movedByMonth.set(ym, (movedByMonth.get(ym) ?? 0) + j.sent);
      if (!byMonth.has(ym)) byMonth.set(ym, { in: 0, out: 0 });
    }
    const monthly = [...byMonth.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([month, v]) => ({ month, in: round2(v.in), out: round2(v.out), net: round2(v.in - v.out), moved: round2(movedByMonth.get(month) ?? 0) }));
    const byEntity = entities.map((e) => {
      const v = byEnt.get(e.id) ?? { in: 0, out: 0 };
      return {
        id: e.id,
        name: e.name,
        flag: e.flag,
        in: round2(v.in),
        out: round2(v.out),
        net: round2(v.in - v.out),
        uncatCount: uncatByEntity.get(e.id) ?? 0,
      };
    });
    const totalIn = round2(byEntity.reduce((a, x) => a + x.in, 0)),
      totalOut = round2(byEntity.reduce((a, x) => a + x.out, 0));

    return {
      currency,
      from,
      to,
      entities,
      txns,
      transfers: {
        moved: round2(journeys.reduce((a, j) => a + j.sent, 0)),
        fees: round2(journeys.reduce((a, j) => a + j.fee, 0)),
        ...(journeys.some((j) => j.fxSpread !== undefined) ? { fxSpread: round2(journeys.reduce((a, j) => a + (j.fxSpread ?? 0), 0)) } : {}),
        pending: legs.filter((l) => !l.confirmed).length,
        journeys: journeys.sort((a, b) => b.legs[0]!.out.date.localeCompare(a.legs[0]!.out.date)),
      },
      monthly,
      totals: { in: totalIn, out: totalOut, net: round2(totalIn - totalOut), uncatCount: byEntity.reduce((a, x) => a + x.uncatCount, 0), byEntity },
      missing: sortMissing(missing),
    } satisfies CombinedFlow;
  });

// ---------- transfers ----------
/** Every entity's stored transactions as transfer sides, the decided pairs, and a converter at the BoI rates. */
const transferBooks = Effect.gen(function* () {
  const bs = yield* Books;
  const rows: TransferRow[] = [],
    decided: TransfersDoc[] = [];
  for (const e of yield* bs.entities) {
    const base = currencyOf(e);
    decided.push(yield* bs.doc<TransfersDoc>(e.id, "transfers", {}).pipe(Effect.orDie));
    for (const t of yield* bs.ledger(e.id).pipe(Effect.orDie)) if (t.source !== "journal") rows.push(toTransferRow(e.id, t, base));
  }
  const table = new Set(rows.map((r) => r.currency)).size > 1 ? yield* ratesFor(rows) : {};
  const opt: TransferOptions = { convert: (a, f, t, d) => convert(table, a, f, t, d) };
  return { rows, decided, opt };
});

/** Suggested pairs with a side in entity `e` (all when omitted). Pairs the banks' own figures settle need no answer and are left out. */
const isTransfer = (c: string) => group(c) === "transfer";
/** Nothing to ask: one side already is a transfer and the other is filed too, so both have been decided (often each with another row). */
const settled = ({ out, in: inn }: TransferMatch) => (isTransfer(out.category) || isTransfer(inn.category)) && out.category !== "ask" && inn.category !== "ask";
export const transferSuggestions = (e?: string, o: Pick<TransferOptions, "window" | "tolerance"> = {}) =>
  Effect.map(transferBooks, ({ rows, decided, opt }) =>
    suggestTransfers(rows, decided, { ...opt, ...o }).filter((m: TransferMatch) => !m.sure && !settled(m) && (!e || m.out.entity === e || m.in.entity === e)),
  );

/** Manual search: the possible other sides of one row (`entity/id`). */
export const transferSearch = (ref: string, window?: number) =>
  Effect.map(transferBooks, ({ rows, decided, opt }) => {
    const row = rows.find((r) => refOf(r) === ref);
    return row ? transferCandidates(row, rows, decided, { ...opt, ...(window ? { window } : {}) }) : [];
  });

/**
 * Confirm or reject a pair. The pair goes into the "transfers" doc of each entity it touches (the close date guards each), and a confirmed
 * pair files both sides through classify: transfer:internal within one entity; the US LLC side equity:owner and the other own:transfer
 * across entities.
 */
export const decideTransferPair = (pair: { out: string; in: string }, as: "confirmed" | "rejected") =>
  Effect.gen(function* () {
    const bs = yield* Books;
    const split = (r: string) => {
      const i = r.indexOf("/");
      return [r.slice(0, i), r.slice(i + 1)] as const;
    };
    const [oe, oid] = split(pair.out),
      [ie, iid] = split(pair.in);
    const es = new Map((yield* bs.entities).map((x) => [x.id, x]));
    const om = es.get(oe),
      im = es.get(ie);
    if (!om || !im) return yield* Effect.fail(new BadPair({ message: "No such transaction in the pair." }));
    const ot = (yield* bs.ledger(oe)).find((t) => t.id === oid);
    const it = (yield* bs.ledger(ie)).find((t) => t.id === iid);
    if (!ot || !it) return yield* Effect.fail(new BadPair({ message: "No such transaction in the pair." }));
    const acc = transferAccounts(om, im);
    const docs = new Map<string, TransfersDoc>();
    for (const e of new Set([oe, ie])) docs.set(e, yield* bs.doc<TransfersDoc>(e, "transfers", {}));
    // Pre-validate close dates on BOTH entities before mutating either one so a ClosedPeriod error never leaves a half-committed pair.
    const pairKey = `${pair.out}|${pair.in}`;
    const hasPair = (xs: readonly { out: string; in: string }[] | undefined) => (xs ?? []).some((p) => `${p.out}|${p.in}` === pairKey);
    for (const [e, t, targetCat] of [
      [oe, ot, acc.out],
      [ie, it, acc.in],
    ] as const) {
      const close = (yield* bs.doc<{ closeDate?: string | null }>(e, "books", {})).closeDate || null;
      if (!close || t.date > close) continue;
      const prev = docs.get(e)!;
      const other = as === "confirmed" ? "rejected" : "confirmed";
      const docChanged = !hasPair(prev[as]) || hasPair(prev[other]);
      const catChanged = as === "confirmed" && t.category !== targetCat;
      if (docChanged || catChanged) {
        return yield* Effect.fail(
          new ClosedPeriod({
            message: `The books for ${e} are closed through ${close}: entry ${t.id} (${t.date}) cannot be changed.`,
          }),
        );
      }
    }
    for (const e of new Set([oe, ie])) yield* bs.putDoc(e, "transfers", decideTransfer(docs.get(e)!, pair, as));
    if (as === "confirmed") {
      yield* bs.classify(oe, [oid], acc.out);
      yield* bs.classify(ie, [iid], acc.in);
    }
  });
