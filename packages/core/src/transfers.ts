// Transfer matching: money that left one of your accounts and arrived in another, in the same books or across them (the LLC paying its
// owner's Israeli account). Scores every fitting (out, in) pair, then solves exact Min-Cost Max-Cardinality Bipartite Matching (Hungarian
// algorithm per connected component). Pure and deterministic. Confirmed and rejected pairs live in each entity's doc "transfers".
import type { EntityMeta, TransferLink } from "@openbooks/schema";
import { daysBetween } from "./accrual.ts";
import { group, NOT_FLOW, TYPES } from "./reports.ts";

export interface TransferRow {
  entity: string;
  id: string;
  date: string;
  amount: number;
  currency: string;
  account: string;
  desc: string;
  category: string;
  source?: string | undefined;
  memo?: string | undefined;
  /** What the bank says about the other side (Mercury, Wise): exact converted amount, reference, counterparty. */
  link?: TransferLink | undefined;
}
/** A decided pair: `${entity}/${txn id}` of the money out and of the money in. */
export interface TransferPair {
  out: string;
  in: string;
}
/** doc "transfers" (per entity; a cross-entity pair is stored in both). */
export interface TransfersDoc {
  confirmed?: TransferPair[];
  rejected?: TransferPair[];
}
export interface TransferOptions {
  /** Days past `max(out.date, eta)` the arrival may land. Default 4 (DEFAULT_WINDOW); manual search uses SEARCH_WINDOW. */
  window?: number;
  /** Cross-currency: how far the converted amount may be off, as a fraction. Default 0.03. */
  tolerance?: number;
  /** Same currency: how far the amounts may be off (a fee), as a fraction. Default 0.005. */
  same?: number;
  /** `amount` in `from` as `to` on `date`; null = no rate. */
  convert?: (amount: number, from: string, to: string, date: string) => number | null;
  /**
   * Rank every same-currency pair before any cross-currency one when strong evidence (< 2) is absent. A cross-currency amount difference
   * mixes an FX spread with the fee, so the closer-looking pair is often the wrong one (Mercury USD → Wise USD → ILS).
   */
  preferSame?: boolean;
  /** Guessing, not a manual search: pairs with only the amounts behind them must not touch rows filed as income or spending. */
  auto?: boolean;
}
export interface TransferMatch {
  out: TransferRow;
  in: TransferRow;
  /** Days outside the `[out.date, eta]` interval (max 1-day backward timezone skew). */
  gap: number;
  /** How far the amounts differ, as a fraction of the money in. */
  diff: number;
  /** Implied transfer / wire / FX fee in `in.currency` (converted outflow minus received inflow, clamped >= 0). */
  fee: number;
  /** How the bank's own data backs the pair: 3 = clearinghouse trace, 2 = exact converted amount or shared ref, 1 = descriptor/party, 0 = amounts only. */
  evidence: number;
  /** The banks' own figures settle it (see `settles`): nothing left for you to confirm. Only suggestTransfers sets it. */
  sure?: boolean;
}

export const DEFAULT_WINDOW = 4;
export const SEARCH_WINDOW = 30;
export const refOf = (r: Pick<TransferRow, "entity" | "id">) => `${r.entity}/${r.id}`;
const key = (p: TransferPair) => `${p.out}|${p.in}`;
const shift = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

const validEtaOf = (o: Pick<TransferRow, "date" | "link">): string => {
  const eta = o.link?.eta;
  const ok = !!eta && !Number.isNaN(Date.parse(`${eta}T00:00:00Z`)) && new Date(`${eta}T00:00:00Z`).toISOString().startsWith(eta);
  return ok && eta >= o.date ? eta : o.date;
};

/** Directional lag of `i` relative to `o`'s `[o.date, eta]` interval (0 inside `[o.date, eta]`). */
export function transferGap(o: Pick<TransferRow, "date" | "link">, i: Pick<TransferRow, "date">): number {
  const at = validEtaOf(o);
  if (i.date < o.date) return daysBetween(i.date, o.date);
  return i.date <= at ? 0 : daysBetween(at, i.date);
}

/** The money out of `o`, in `i`'s currency at the rate of the day it left; null = no rate. */
const sent = (o: TransferRow, i: TransferRow, convert: TransferOptions["convert"]) =>
  o.currency === i.currency ? -o.amount : (convert?.(-o.amount, o.currency, i.currency, o.date) ?? null);

/** Signed FX spread / fee in `i`'s currency: sent (converted on `o.date`) minus received; negative = FX gain. Null if no rate. */
export function signedTransferDiff(o: TransferRow, i: TransferRow, convert?: TransferOptions["convert"]): number | null {
  const got = sent(o, i, convert);
  return got === null ? null : Math.round((got - i.amount) * 100) / 100;
}

/** What the move cost, in `i`'s currency: sent minus received (wire fee, FX spread against the BoI rate), never below 0. */
export function impliedFee(o: TransferRow, i: TransferRow, convert?: TransferOptions["convert"]): number {
  const got = sent(o, i, convert);
  return got !== null && got > i.amount + 0.01 ? Math.round((got - i.amount) * 100) / 100 : 0;
}

/** How far apart the two amounts are (a fraction of the money in) + implied fee, or null when they can't be compared or don't fit. */
function fit(o: TransferRow, i: TransferRow, opt: TransferOptions): { diff: number; fee: number } | null {
  const want = i.amount;
  if (!(want > 0)) return null;
  const sameCur = o.currency === i.currency;
  const told = o.link?.to?.currency === i.currency ? o.link.to.amount : null;
  const got = told ?? sent(o, i, opt.convert);
  if (got === null) return null;
  const tol = told !== null || sameCur ? (opt.same ?? 0.005) : (opt.tolerance ?? 0.03);
  let diff = Math.abs(got - want) / want;
  let ok = Math.abs(got - want) <= 0.01 || diff <= tol;
  if (sameCur && o.link?.fee && o.link.fee > 0) {
    const netGot = Math.abs(o.amount) - Math.abs(o.link.fee);
    const feeDiff = Math.abs(netGot - want) / want;
    if (netGot > 0 && (Math.abs(netGot - want) <= 0.01 || feeDiff <= tol)) {
      if (!ok || feeDiff < diff) diff = feeDiff;
      ok = true;
    }
  }
  return ok ? { diff, fee: impliedFee(o, i, opt.convert) } : null;
}

const norm = (x: string | undefined) =>
  (x ?? "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

const rowHay = (r: Pick<TransferRow, "desc" | "memo">) => ` ${norm(`${r.desc} ${r.memo ?? ""}`)} `;

/** Strictly directional token match: `fromVal` must match `toVal` or the OTHER row's haystack, never its own. */
const crossMatch = (fromVal: string | undefined, toVal: string | undefined, toHay: string, minLen: number) => {
  const nf = norm(fromVal);
  if (nf.length < minLen) return false;
  return norm(toVal) === nf || toHay.includes(` ${nf} `);
};
const pairMatch = (a: string | undefined, b: string | undefined, oHay: string, iHay: string, minLen = 6) =>
  crossMatch(a, b, iHay, minLen) || crossMatch(b, a, oHay, minLen);

const GENERIC_BANK_WORDS = new Set([
  "bank",
  "one",
  "the",
  "new",
  "usd",
  "ils",
  "eur",
  "gbp",
  "card",
  "credit",
  "checking",
  "savings",
  "account",
  "transfer",
  "corp",
  "inc",
  "llc",
  "ltd",
]);

/** Whether counterparty text `p` names `account` via a >=4-char meaningful first word or a specific multi-word prefix (e.g. "one zero"). */
const namesBank = (p: string | undefined, account: string) => {
  const np = ` ${norm(p)} `;
  if (np.length <= 2) return false;
  const words = norm(account).split(" ").filter(Boolean);
  if (!words.length) return false;
  const first = words[0]!;
  if (words.length >= 2 && first.length >= 3 && words[1]!.length >= 3 && !/^\d+$/.test(words[1]!)) {
    if (np.includes(` ${first} ${words[1]!} `)) return true;
  }
  return first.length >= 4 && !GENERIC_BANK_WORDS.has(first) && np.includes(` ${first} `);
};

const incompatibleCategories = (a: string, b: string) => {
  const ga = group(a),
    gb = group(b);
  if (ga === "ask" || gb === "ask" || NOT_FLOW.has(ga) || NOT_FLOW.has(gb)) return false;
  const pa = TYPES[ga],
    pb = TYPES[gb];
  if (!pa || !pb) return false;
  return (pa === "revenue" || pa === "other") !== (pb === "revenue" || pb === "other");
};

/**
 * How strongly the rails' own data ties `o` to `i` (strictly cross-row, never self-matching):
 *   3 = cryptographic / clearinghouse trace match (`uetr`, `traceId`, `payoutId`, or `transferId`)
 *   2 = exact converted amount (`link.to`) or shared `partnerRef` / `ref`
 *   1 = platform `descriptor` match or counterparty names the other institution
 *   0 = amount & date window only
 */
export function evidence(o: TransferRow, i: TransferRow): number {
  const oHay = rowHay(o);
  const iHay = rowHay(i);
  if (
    pairMatch(o.link?.uetr, i.link?.uetr, oHay, iHay, 16) ||
    pairMatch(o.link?.traceId, i.link?.traceId, oHay, iHay, 8) ||
    pairMatch(o.link?.payoutId, i.link?.payoutId, oHay, iHay, 6) ||
    pairMatch(o.link?.transferId, i.link?.transferId, oHay, iHay, 8)
  ) {
    return 3;
  }
  const to = o.link?.to;
  if (to && to.currency === i.currency && Math.abs(to.amount - i.amount) <= Math.max(0.01, 0.005 * i.amount)) return 2;
  if (pairMatch(o.link?.partnerRef, i.link?.partnerRef, oHay, iHay, 4) || pairMatch(o.link?.ref, i.link?.ref, oHay, iHay, 4)) return 2;
  if (pairMatch(o.link?.descriptor, i.link?.descriptor, oHay, iHay, 4)) return 1;
  return namesBank(o.link?.party, i.account) || namesBank(i.link?.party, o.account) ? 1 : 0;
}

/** Rows that can be a side: a stored transaction (no split line, no journal), not in a pair already decided either way. */
function open(rows: readonly TransferRow[], decided: readonly TransfersDoc[]) {
  const used = new Set(decided.flatMap((d) => (d.confirmed ?? []).flatMap((p) => [p.out, p.in])));
  return rows.filter((r) => r.amount !== 0 && !r.id.includes("~") && !used.has(refOf(r)));
}

/** Filed as money moving between your own pockets. */
const MOVES: ReadonlySet<string> = new Set(["own", "transfer", "equity"]);
const isMove = (c: string) => MOVES.has(group(c));
const canMove = (c: string) => c === "ask" || isMove(c) || group(c) === "loan";

/** The amount that landed is, to the cent, what the sending bank said would land (or what left, in one currency). */
const exact = (m: TransferMatch) => {
  const { out: o, in: i } = m,
    to = o.link?.to;
  if (to) return to.currency === i.currency && Math.abs(to.amount - i.amount) <= 0.005;
  return o.currency === i.currency && Math.abs(o.amount + i.amount) <= 0.005;
};
/** Both sides are already filed as your own money moving and the amounts agree to the cent. */
const settles = (m: TransferMatch) => isMove(m.out.category) && isMove(m.in.category) && exact(m);

const filedCount = (m: TransferMatch) =>
  +!(NOT_FLOW.has(group(m.out.category)) || m.out.category === "ask") + +!(NOT_FLOW.has(group(m.in.category)) || m.in.category === "ask");

const etaDistOf = (m: TransferMatch) => Math.abs(daysBetween(validEtaOf(m.out), m.in.date));

/** Lexicographic edge priority tier: strong evidence (3 > 2) > preferSame > weak evidence (1 > 0). */
const evRank = (m: TransferMatch, opt: TransferOptions) => {
  const strong = m.evidence >= 3 ? 0 : m.evidence === 2 ? 1 : 2;
  const cur = opt.preferSame && m.out.currency !== m.in.currency ? 1 : 0;
  const weak = m.evidence === 1 ? 0 : 1;
  return (strong * 2 + cur) * 2 + weak; // 0..11
};

const compareMatch = (a: TransferMatch, b: TransferMatch, opt: TransferOptions) =>
  evRank(a, opt) - evRank(b, opt) ||
  Math.round(a.diff * 1e4) - Math.round(b.diff * 1e4) ||
  a.gap - b.gap ||
  etaDistOf(a) - etaDistOf(b) ||
  filedCount(a) - filedCount(b) ||
  refOf(a.out).localeCompare(refOf(b.out)) ||
  refOf(a.in).localeCompare(refOf(b.in));

/** Pack match priority into a safe non-negative integer cost (<= 18,432,000). */
const edgeCost = (m: TransferMatch, opt: TransferOptions) => {
  const ev = evRank(m, opt); // 0..11
  const diff = Math.min(999, Math.round(m.diff * 1e4)); // 0..999 (1 bps up to 9.99%)
  const gap = Math.min(31, m.gap); // 0..31
  const eta = Math.min(15, etaDistOf(m)); // 0..15
  const filed = filedCount(m); // 0..2
  return (((ev * 1000 + diff) * 32 + gap) * 16 + eta) * 3 + filed;
};
const MAX_EDGE_COST = 18_432_000;

/** Every fitting (out, in) pair, best first, enforcing directional bounds, Wise exclusion, fee-adjusted fit, and category guard. */
function pairs(outs: readonly TransferRow[], ins: readonly TransferRow[], decided: readonly TransfersDoc[], opt: TransferOptions) {
  const rejected = new Set(decided.flatMap((d) => (d.rejected ?? []).map(key)));
  const window = opt.window ?? DEFAULT_WINDOW;
  const out: TransferMatch[] = [];
  const byDate = [...ins].sort((a, b) => a.date.localeCompare(b.date));
  const first = (d: string) => {
    let lo = 0,
      hi = byDate.length;
    while (lo < hi) {
      const m = (lo + hi) >> 1;
      if (byDate[m]!.date < d) lo = m + 1;
      else hi = m;
    }
    return lo;
  };
  for (const o of outs) {
    const at = validEtaOf(o);
    const earliest = shift(o.date, -1); // max 1-day backward timezone skew
    const last = shift(at, window);
    for (let k = first(earliest); k < byDate.length; k++) {
      const i = byDate[k]!;
      if (i.date > last) break;
      if (o.entity === i.entity && o.account === i.account) continue;
      const gap = transferGap(o, i);
      if (gap > window || rejected.has(key({ out: refOf(o), in: refOf(i) }))) continue;
      // Wise emits its own FX conversions; never auto-guess cross-currency Wise-to-Wise pairs on the same entity without a shared transferId or exact link.to.
      const m = fit(o, i, opt);
      if (m === null) continue;
      const ev = evidence(o, i);
      if (o.source === "scraper:wise" && i.source === "scraper:wise" && o.entity === i.entity && o.currency !== i.currency && ev < 2) {
        continue;
      }
      if (o.currency !== i.currency && ev < 2 && incompatibleCategories(o.category, i.category)) continue;
      // Close amounts are no reason to doubt a row you already filed as income or spending; only the banks' own data is.
      if (opt.auto && ev === 0 && !(canMove(o.category) && canMove(i.category))) continue;
      out.push({ out: o, in: i, gap, diff: m.diff, fee: m.fee, evidence: ev });
    }
  }
  return out.sort((a, b) => compareMatch(a, b, opt));
}

/** O(s^3) potential-based Hungarian algorithm on a square `s x s` non-negative cost matrix. Returns matched col per row. */
function hungarian(costs: readonly number[][]): number[] {
  const n = costs.length;
  const u = new Float64Array(n + 1);
  const v = new Float64Array(n + 1);
  const p = new Int32Array(n + 1);
  const way = new Int32Array(n + 1);
  for (let i = 1; i <= n; i++) {
    p[0] = i;
    let j0 = 0;
    const minv = new Float64Array(n + 1).fill(Infinity);
    const used = new Uint8Array(n + 1);
    do {
      used[j0] = 1;
      const i0 = p[j0]!;
      let delta = Infinity;
      let j1 = 0;
      const row = costs[i0 - 1]!;
      for (let j = 1; j <= n; j++) {
        if (used[j]) continue;
        const cur = row[j - 1]! - u[i0]! - v[j]!;
        if (cur < minv[j]!) {
          minv[j] = cur;
          way[j] = j0;
        }
        if (minv[j]! < delta) {
          delta = minv[j]!;
          j1 = j;
        }
      }
      for (let j = 0; j <= n; j++) {
        if (used[j]) {
          u[p[j]!] = u[p[j]!]! + delta;
          v[j] = v[j]! - delta;
        } else {
          minv[j] = minv[j]! - delta;
        }
      }
      j0 = j1;
    } while (p[j0] !== 0);
    do {
      const j1 = way[j0]!;
      p[j0] = p[j1]!;
      j0 = j1;
    } while (j0 !== 0);
  }
  const ans = Array.from({ length: n }, () => -1);
  for (let j = 1; j <= n; j++) if (p[j]! > 0) ans[p[j]! - 1] = j - 1;
  return ans;
}

/** Likely transfers among `rows` (every entity's), matched via exact Min-Cost Max-Cardinality Bipartite Matching per component. */
export function suggestTransfers(rows: readonly TransferRow[], decided: readonly TransfersDoc[], opt: TransferOptions = {}): TransferMatch[] {
  const rs = open(rows, decided);
  const candidates = pairs(
    rs.filter((r) => r.amount < 0),
    rs.filter((r) => r.amount > 0),
    decided,
    { ...opt, auto: true },
  );
  if (!candidates.length) return [];
  // Two equally exact partners for one row leave the choice to you.
  const rivals = new Map<string, number>();
  for (const m of candidates) if (exact(m)) for (const r of [refOf(m.out), refOf(m.in)]) rivals.set(r, (rivals.get(r) ?? 0) + 1);
  const sure = (m: TransferMatch) => settles(m) && rivals.get(refOf(m.out)) === 1 && rivals.get(refOf(m.in)) === 1;

  // Build bipartite adjacency keyed by refOf(out) / refOf(in) and solve each connected component independently.
  const outEdges = new Map<string, Map<string, TransferMatch>>();
  const inEdges = new Map<string, Set<string>>();
  for (const m of candidates) {
    const oRef = refOf(m.out),
      iRef = refOf(m.in);
    let oe = outEdges.get(oRef);
    if (!oe) outEdges.set(oRef, (oe = new Map()));
    oe.set(iRef, m);
    let ie = inEdges.get(iRef);
    if (!ie) inEdges.set(iRef, (ie = new Set()));
    ie.add(oRef);
  }

  const visitedOut = new Set<string>();
  const visitedIn = new Set<string>();
  const result: TransferMatch[] = [];

  for (const startOut of outEdges.keys()) {
    if (visitedOut.has(startOut)) continue;
    const compOuts: string[] = [];
    const compIns: string[] = [];
    const stack: [boolean, string][] = [[true, startOut]];
    visitedOut.add(startOut);
    while (stack.length) {
      const [isOut, node] = stack.pop()!;
      if (isOut) {
        compOuts.push(node);
        for (const iRef of outEdges.get(node)!.keys()) {
          if (!visitedIn.has(iRef)) {
            visitedIn.add(iRef);
            stack.push([false, iRef]);
          }
        }
      } else {
        compIns.push(node);
        for (const oRef of inEdges.get(node)!) {
          if (!visitedOut.has(oRef)) {
            visitedOut.add(oRef);
            stack.push([true, oRef]);
          }
        }
      }
    }

    if (compOuts.length === 1 && compIns.length === 1) {
      result.push(outEdges.get(compOuts[0]!)!.get(compIns[0]!)!);
      continue;
    }

    compOuts.sort();
    compIns.sort();
    const L = compOuts.length;
    const R = compIns.length;
    const size = Math.max(L, R);
    // Guarantee cardinality strictly beats any sum of edge costs while staying safely inside IEEE-754 exact integer range (<= 1e12).
    const BIG = Math.min(1_000_000_000_000, (Math.min(L, R) + 1) * (MAX_EDGE_COST + 1));
    const costs: number[][] = Array.from({ length: size }, (_, r) => {
      if (r >= L) return Array.from({ length: size }, () => 0);
      const oe = outEdges.get(compOuts[r]!)!;
      return Array.from({ length: size }, (_, c) => {
        if (c >= R) return BIG;
        const m = oe.get(compIns[c]!);
        return m ? edgeCost(m, opt) : BIG;
      });
    });
    const assignment = hungarian(costs);
    for (let r = 0; r < L; r++) {
      const c = assignment[r]!;
      if (c >= 0 && c < R) {
        const m = outEdges.get(compOuts[r]!)!.get(compIns[c]!);
        if (m) result.push(m);
      }
    }
  }

  return result
    .map((m) => (sure(m) ? { ...m, sure: true } : m))
    .sort((a, b) => a.out.date.localeCompare(b.out.date) || refOf(a.out).localeCompare(refOf(b.out)));
}

/** Manual search: every possible other side of one row within SEARCH_WINDOW days (unless `window` says otherwise), best first. */
export function transferCandidates(
  row: TransferRow,
  rows: readonly TransferRow[],
  decided: readonly TransfersDoc[],
  opt: TransferOptions = {},
): TransferMatch[] {
  const o = { ...opt, window: opt.window ?? SEARCH_WINDOW },
    rs = open(rows, decided).filter((r) => refOf(r) !== refOf(row));
  return row.amount < 0
    ? pairs(
        [row],
        rs.filter((r) => r.amount > 0),
        decided,
        o,
      )
    : pairs(
        rs.filter((r) => r.amount < 0),
        [row],
        decided,
        o,
      );
}

/**
 * Detect unconfirmed inter-entity and cross-account transfer legs (e.g., Mercury -> Wise -> Israeli bank, allowing for
 * wire/Wise fees up to 2.5% same-currency and 5% cross-currency FX spread within 7 days) so a merged multi-entity view
 * automatically deduplicates the transferred principal without double-counting income or expenses.
 */
export function detectMergedTransfers(
  rows: readonly TransferRow[],
  decided: readonly TransfersDoc[],
  opt: Pick<TransferOptions, "convert"> = {},
): { matches: TransferMatch[]; dedupRefs: Set<string> } {
  // Only rows still open to being a movement: a row you filed as income or spending is never silently taken out of the totals.
  const movable = rows.filter((r) => canMove(r.category));
  const matches = suggestTransfers(movable, decided, {
    ...opt,
    window: 7,
    same: 0.025,
    tolerance: 0.05,
    preferSame: true,
  }).filter((m) => m.out.entity !== m.in.entity || m.out.account !== m.in.account);
  const dedupRefs = new Set<string>();
  for (const m of matches) {
    dedupRefs.add(refOf(m.out));
    dedupRefs.add(refOf(m.in));
  }
  return { matches, dedupRefs };
}

/**
 * Chain pairs into journeys, oldest first: a pair continues a journey when it leaves the account the journey's money last landed in
 * (same entity, account and currency), on or up to `window` days after it landed, for about the same amount (within `same`), or for that
 * amount less the fee the bank charged on top. The closest amount wins, whatever order the banks list a day's rows in.
 * Mercury → Wise, then Wise → One Zero is one journey of two legs; each pair belongs to exactly one journey.
 */
export function transferJourneys(ms: readonly TransferMatch[], window = 7, same = 0.025): TransferMatch[][] {
  const sorted = [...ms].sort((a, b) => a.out.date.localeCompare(b.out.date) || refOf(a.out).localeCompare(refOf(b.out)));
  const links: { from: TransferMatch; to: TransferMatch; off: number; gap: number }[] = [];
  for (const from of sorted)
    for (const to of sorted) {
      const l = from.in,
        o = to.out,
        gap = daysBetween(l.date, o.date);
      if (from === to || l.entity !== o.entity || l.account !== o.account || l.currency !== o.currency || gap < 0 || gap > window) continue;
      const left = -o.amount,
        off = Math.min(Math.abs(left - l.amount), Math.abs(left + Math.abs(o.link?.fee ?? 0) - l.amount));
      if (off <= Math.max(0.01, same * l.amount)) links.push({ from, to, off: Math.round(off * 100), gap });
    }
  links.sort((a, b) => a.off - b.off || a.gap - b.gap); // stable: ties keep date order
  const next = new Map<TransferMatch, TransferMatch>(),
    prev = new Map<TransferMatch, TransferMatch>();
  const endOf = (m: TransferMatch): TransferMatch => (next.has(m) ? endOf(next.get(m)!) : m);
  for (const { from, to } of links) {
    if (next.has(from) || prev.has(to) || endOf(to) === from) continue; // taken, or it would close a circle
    next.set(from, to);
    prev.set(to, from);
  }
  return sorted
    .filter((m) => !prev.has(m))
    .map((m) => {
      const j = [m];
      while (next.has(j.at(-1)!)) j.push(next.get(j.at(-1)!)!);
      return j;
    });
}

/**
 * The ledger account each side gets when a pair is confirmed: within one entity both are a transfer between accounts; across entities the
 * US LLC side is the owner's equity (a draw when money leaves it, a contribution when it arrives) and the other side your own money moving.
 */
export function transferAccounts(outEntity: Pick<EntityMeta, "kind"> & { id: string }, inEntity: Pick<EntityMeta, "kind"> & { id: string }) {
  if (outEntity.id === inEntity.id) return { out: "transfer:internal", in: "transfer:internal" };
  const side = (e: Pick<EntityMeta, "kind">) => (e.kind === "us-llc" ? "equity:owner" : "own:transfer");
  return { out: side(outEntity), in: side(inEntity) };
}

/** The doc with a pair added to `confirmed` or `rejected` (and taken out of the other list). */
export function decideTransfer(doc: TransfersDoc, pair: TransferPair, as: "confirmed" | "rejected"): TransfersDoc {
  const other = as === "confirmed" ? "rejected" : "confirmed",
    k = key(pair);
  return {
    ...doc,
    [as]: [...(doc[as] ?? []).filter((p) => key(p) !== k), pair],
    [other]: (doc[other] ?? []).filter((p) => key(p) !== k),
  };
}
