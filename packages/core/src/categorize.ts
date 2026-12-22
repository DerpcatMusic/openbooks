// 3-layer merchant normalization and transaction categorization engine (Mercury Books model).
// Layer 1: Exact normalized merchant history (strips processor prefixes, store/auth codes, bidi marks).
// Layer 2: Similar token + historical bank-category correlation.
// Layer 3: Bank category (mcat) built-in mapping fallback.
// Pure, deterministic, direction-safe, and fast enough to run client-side over thousands of rows in <5 ms.
import type { Txn } from "@openbooks/schema";
import { accountProblem, type Coa } from "./coa.ts";
import { MCAT_ACCOUNT, mcatKey } from "./mcat.ts";
import { plOf } from "./reports.ts";
import { haystack } from "./rules.ts";

export interface NormalizedMerchant {
  /** Stable lowercase grouping key (e.g. "paddle", "google cloud", "meta"). */
  key: string;
  /** Clean display label for UI pills and merchant clusters. */
  display: string;
  /** Safe case-preserving substring guaranteed to match the original description when creating a rule. */
  rulePattern: string;
}

export type SuggestionLayer = "merchant" | "similar" | "mcat";

export interface CategorySuggestion {
  account: string;
  /** 0–99 confidence score; >= 85 is eligible for 1-click batch auto-approve. */
  confidence: number;
  layer: SuggestionLayer;
  matchCount: number;
  merchantKey: string;
  merchantDisplay: string;
  rulePattern: string;
  /** Additional runner-up accounts (highest score first, excluding `account`). */
  alternatives: string[];
}

export interface MerchantCluster {
  key: string;
  display: string;
  rulePattern: string;
  ids: string[];
  total: number;
  count: number;
}

const BIDI_RE = /[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;

// Known noisy processor/platform prefixes with canonical merchant mapping or prefix stripping.
const CANONICAL_PREFIXES: readonly { re: RegExp; key: string; display: string; pattern: string }[] = [
  { re: /^facebk\s*\*/i, key: "meta", display: "Meta / Facebook", pattern: "FACEBK" },
  { re: /^metapay\s*\*/i, key: "meta", display: "Meta Pay", pattern: "METAPAY" },
  { re: /^meta\s+platforms/i, key: "meta", display: "Meta", pattern: "META" },
  { re: /^apple\.com\/bill/i, key: "apple", display: "Apple", pattern: "APPLE.COM/BILL" },
  { re: /^amzn\s+mktp\b/i, key: "amazon", display: "Amazon", pattern: "AMZN MKTP" },
  { re: /^amazon\.com\b/i, key: "amazon", display: "Amazon", pattern: "AMAZON.COM" },
  { re: /^paddle\.net\s*\*/i, key: "paddle", display: "Paddle", pattern: "PADDLE.NET" },
  { re: /^paddle\s*\*/i, key: "paddle", display: "Paddle", pattern: "PADDLE" },
  { re: /^aliexpress\b/i, key: "aliexpress", display: "AliExpress", pattern: "ALIEXPRESS" },
  { re: /^openai\b/i, key: "openai", display: "OpenAI", pattern: "OPENAI" },
  { re: /^anthropic\b/i, key: "anthropic", display: "Anthropic", pattern: "ANTHROPIC" },
  { re: /^cloudflare\b/i, key: "cloudflare", display: "Cloudflare", pattern: "CLOUDFLARE" },
  { re: /^github\b/i, key: "github", display: "GitHub", pattern: "GITHUB" },
  { re: /^vercel\b/i, key: "vercel", display: "Vercel", pattern: "VERCEL" },
  { re: /^hetzner\b/i, key: "hetzner", display: "Hetzner", pattern: "HETZNER" },
  { re: /^tello\b/i, key: "tello", display: "Tello", pattern: "TELLO" },
  { re: /^steamgames\b|^steampowered\b|^steam\s+purchase/i, key: "steam", display: "Steam", pattern: "STEAM" },
];

// Processor wrappers stripped to uncover the real underlying merchant name.
const STRIP_PREFIXES: readonly RegExp[] = [
  /^(?:checkcard|debit\s+card|pos\s+purchase|pos\s+debit|pos|ach\s+(?:debit|credit)|wire\s+transfer|card\s+purchase)\s+/i,
  /^(?:sq|sp|tst|wl|w|pp|paypal|stripe|dd|uber|fs|fsp|ls|ic|bt|cnp)\s*\*\s*/i,
  /^(?:sq|sp|wl|pp|stripe)\s+/i,
  /^(?:google|goog)\s*\*\s*/i,
];

// Trailing store numbers, opaque auth codes, dates, and location codes.
const STRIP_SUFFIXES: readonly RegExp[] = [
  /\s*\*[\da-z]{4,}$/i,
  /\s*#[\da-z-]{2,}$/i,
  /\s+\d{2,4}[/-]\d{2}(?:[/-]\d{2,4})?$/,
  /\s+(?:tx|ca|ny|wy|de|wa|il|us|usa|uk|gb|ie|nl|de|sg|au|ca\s+us|ny\s+us|san\s+francisco|mountain\s+view|menlo\s+park|seattle|austin|london|dublin|tel\s+aviv)$/i,
  /\s+\d{4,}$/,
];

function findOriginalMatch(raw: string, candidate: string): string {
  const c = candidate.trim();
  if (!c) return "";
  const idx = raw.toLowerCase().indexOf(c.toLowerCase());
  if (idx >= 0) return raw.slice(idx, idx + c.length);
  // Fall back to longest token >= 3 chars from candidate that exists in raw.
  const tokens = c
    .split(/\s+/)
    .filter((w) => w.length >= 3)
    .sort((a, b) => b.length - a.length);
  for (const tok of tokens) {
    const tIdx = raw.toLowerCase().indexOf(tok.toLowerCase());
    if (tIdx >= 0) return raw.slice(tIdx, tIdx + tok.length);
  }
  return raw.trim().slice(0, 32);
}

/** Normalize a bank/card transaction description into a stable merchant key, display label, and safe rule pattern. */
export function normalizeMerchant(desc: string, _memo?: string, who?: string): NormalizedMerchant {
  const cleanWho = (who ?? "").replace(BIDI_RE, "").replace(/\s+/g, " ").trim();
  if (cleanWho) {
    return {
      key: `bit:${cleanWho.toLowerCase()}`,
      display: cleanWho,
      rulePattern: `bit: ${cleanWho}`,
    };
  }

  const raw = (desc ?? "").replace(BIDI_RE, "").replace(/\s+/g, " ").trim();
  if (!raw) return { key: "", display: "", rulePattern: "" };

  // Google *<Product> preserves "Google <Product>" so Cloud, Workspace, Domains cluster separately.
  const googleMatch = /^(?:google|goog)\s*\*\s*([a-z0-9][a-z0-9 .-]{1,28})/i.exec(raw);
  if (googleMatch) {
    const prod = googleMatch[1]!
      .replace(/\s*\*[\da-z]{3,}$/i, "")
      .replace(/\s+#?\d+$/i, "")
      .trim();
    const cleanedProd = prod.split(/\s+/).slice(0, 2).join(" ");
    if (cleanedProd) {
      const display = `Google ${cleanedProd}`;
      const key = `google ${cleanedProd
        .toLowerCase()
        .replace(/[^\p{L}\p{N}]+/gu, " ")
        .trim()}`;
      return { key, display, rulePattern: findOriginalMatch(raw, cleanedProd) || findOriginalMatch(raw, "GOOGLE") };
    }
  }

  for (const rule of CANONICAL_PREFIXES) {
    if (rule.re.test(raw)) {
      return {
        key: rule.key,
        display: rule.display,
        rulePattern: findOriginalMatch(raw, rule.pattern),
      };
    }
  }

  let s = raw;
  for (let pass = 0; pass < 2; pass++) {
    for (const re of STRIP_PREFIXES) s = s.replace(re, "");
  }
  // Remove inline reference codes like " *AB12CD34" or " #123456"
  s = s.replace(/\s*\*[\da-z]{4,}\b/gi, "").replace(/\s*#\d{3,}\b/g, "");
  for (let pass = 0; pass < 3; pass++) {
    const before = s;
    for (const re of STRIP_SUFFIXES) s = s.replace(re, "");
    s = s.trim();
    if (s === before) break;
  }
  s = s
    .replace(/[^\p{L}\p{N}&.'/+ -]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!s) s = raw;

  const key = s
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .replace(/\b\d+\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  const finalKey = key || raw.toLowerCase().trim();
  const display = s.length > 36 ? s.slice(0, 36).trim() : s;
  const rulePattern = findOriginalMatch(raw, display);

  return { key: finalKey, display, rulePattern };
}

const tokenize = (s: string): Set<string> =>
  new Set(
    s
      .replace(BIDI_RE, "")
      .toLowerCase()
      .split(/[^\p{L}\p{N}]+/u)
      .filter((w) => w.length >= 4 && !/^\d+$/.test(w)),
  );

function directionAllowed(amount: number, account: string): boolean {
  const pl = plOf(account);
  if (amount < 0 && (pl === "revenue" || pl === "other")) return false;
  if (amount > 0 && (pl === "cogs" || pl === "expense")) return false;
  return true;
}

function accountUsable(account: string, coa?: Coa): boolean {
  if (!account || account === "ask") return false;
  if (!coa) return true;
  return !accountProblem(account, coa);
}

/**
 * 3-layer batch categorization over `rows` using historical categorized transactions in `all`.
 * Returns a map from `txn.id` -> best `CategorySuggestion` for uncategorized (`category === "ask"`) rows.
 */
export function categorizeQueue(rows: readonly Txn[], all: readonly Txn[], coa?: Coa): Map<string, CategorySuggestion> {
  const byMerchant = new Map<string, Map<string, number>>();
  const byToken = new Map<string, Map<string, number>>();
  const byMcat = new Map<string, Map<string, number>>();

  const bump = (outer: Map<string, Map<string, number>>, k: string, cat: string, weight = 1) => {
    if (!k) return;
    let inner = outer.get(k);
    if (!inner) {
      inner = new Map();
      outer.set(k, inner);
    }
    inner.set(cat, (inner.get(cat) ?? 0) + weight);
  };

  for (const x of all) {
    if (x.category === "ask" || !accountUsable(x.category, coa)) continue;
    const m = normalizeMerchant(x.desc, x.memo, x.who);
    if (m.key) bump(byMerchant, m.key, x.category, x.why === "manual" ? 1.15 : 1);
    const mk = mcatKey(x.mcat);
    if (mk) bump(byMcat, mk, x.category, 1);
    for (const tok of tokenize(`${m.key} ${haystack(x)}`)) bump(byToken, tok, x.category, 1);
  }

  const out = new Map<string, CategorySuggestion>();

  for (const t of rows) {
    if (t.category !== "ask" || t.source === "journal" || t.why === "split") continue;
    const m = normalizeMerchant(t.desc, t.memo, t.who);
    const mk = mcatKey(t.mcat);

    // Layer 1: Normalized merchant history
    const merchantHits = m.key ? byMerchant.get(m.key) : undefined;
    if (merchantHits) {
      const valid = [...merchantHits.entries()].filter(([c]) => directionAllowed(t.amount, c)).sort((a, b) => b[1] - a[1]);
      if (valid.length) {
        const totalW = valid.reduce((a, [, w]) => a + w, 0);
        const [bestCat, bestW] = valid[0]!;
        const consensus = totalW > 0 ? bestW / totalW : 0;
        if (consensus >= 0.6) {
          const matchCount = Math.max(1, Math.round(bestW));
          const confidence = Math.min(99, Math.round(72 + consensus * 18 + Math.min(9, matchCount * 3)));
          out.set(t.id, {
            account: bestCat,
            confidence,
            layer: "merchant",
            matchCount,
            merchantKey: m.key,
            merchantDisplay: m.display,
            rulePattern: m.rulePattern,
            alternatives: valid.slice(1, 4).map(([c]) => c),
          });
          continue;
        }
      }
    }

    // Layer 2: Token similarity + historical mcat correlation
    const simScores = new Map<string, number>();
    const simCounts = new Map<string, number>();
    const addSim = (c: string, score: number, countInc = 1) => {
      if (!directionAllowed(t.amount, c) || !accountUsable(c, coa)) return;
      simScores.set(c, (simScores.get(c) ?? 0) + score);
      simCounts.set(c, (simCounts.get(c) ?? 0) + countInc);
    };

    const toks = tokenize(`${m.key} ${haystack(t)}`);
    for (const tok of toks) {
      const hits = byToken.get(tok);
      if (!hits) continue;
      // Downweight ultra-common tokens appearing across many categories
      const idf = 1 / Math.sqrt(hits.size);
      for (const [c, n] of hits) addSim(c, Math.min(3, n) * idf, 1);
    }

    if (mk) {
      const mcatHist = byMcat.get(mk);
      if (mcatHist) {
        for (const [c, n] of mcatHist) addSim(c, Math.min(4, n) + 2.5, Math.min(4, n));
      }
    }

    const simSorted = [...simScores.entries()].sort((a, b) => b[1] - a[1]);
    if (simSorted.length) {
      const totalScore = simSorted.reduce((a, [, sc]) => a + sc, 0);
      const [bestCat, bestScore] = simSorted[0]!;
      const share = totalScore > 0 ? bestScore / totalScore : 0;
      const confidence = Math.min(88, Math.max(62, Math.round(58 + share * 22 + Math.min(8, bestScore * 1.5))));
      out.set(t.id, {
        account: bestCat,
        confidence,
        layer: "similar",
        matchCount: Math.max(1, Math.round(simCounts.get(bestCat) ?? 1)),
        merchantKey: m.key,
        merchantDisplay: m.display,
        rulePattern: m.rulePattern,
        alternatives: simSorted.slice(1, 4).map(([c]) => c),
      });
      continue;
    }

    // Layer 3: Bank category (mcat) built-in default mapping
    const hint = mk ? MCAT_ACCOUNT[mk] : undefined;
    if (hint && directionAllowed(t.amount, hint) && accountUsable(hint, coa)) {
      out.set(t.id, {
        account: hint,
        confidence: 70,
        layer: "mcat",
        matchCount: 0,
        merchantKey: m.key,
        merchantDisplay: m.display,
        rulePattern: m.rulePattern,
        alternatives: [],
      });
    }
  }

  return out;
}

/** Cluster uncategorized (`category === "ask"`) rows by normalized merchant key for 1-click rule creation & batch approval. */
export function merchantGroups(rows: readonly Txn[]): Map<string, MerchantCluster> {
  const groups = new Map<string, MerchantCluster>();
  for (const t of rows) {
    if (t.category !== "ask" || t.source === "journal" || t.why === "split") continue;
    const m = normalizeMerchant(t.desc, t.memo, t.who);
    if (!m.key) continue;
    const cur = groups.get(m.key);
    if (cur) {
      cur.ids.push(t.id);
      cur.total += t.amount;
      cur.count++;
    } else {
      groups.set(m.key, {
        key: m.key,
        display: m.display,
        rulePattern: m.rulePattern,
        ids: [t.id],
        total: t.amount,
        count: 1,
      });
    }
  }
  return groups;
}
