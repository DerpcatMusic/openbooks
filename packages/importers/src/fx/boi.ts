// Bank of Israel representative exchange rates ("שער יציג") from its public SDMX API, as ILS per one unit.
// Endpoint (verified 2026-11-18 with a real request):
//   https://edge.boi.gov.il/FusionEdgeServer/sdmx/v2/data/dataflow/BOI.STATISTICS/EXR/1.0/RER_USD_ILS?startperiod=2025-01-01&endperiod=2025-01-10&format=csv
// CSV columns include UNIT_MULT (JPY is quoted per 100: UNIT_MULT 2), TIME_PERIOD and OBS_VALUE; an unknown series answers 404.
// Supports SDMX CSV + SDMX-ML XML fallback, clean User-Agent identification, multi-currency batching/caching, and
// deterministic weekend / Israeli holiday carry-forward (`rateOnOrBefore` up to 10 calendar days per Israeli tax law).

// OPENBOOKS_BOI_API: tests point it at a local fake. Read on each call so a test can set it after import.
const base = () => process.env.OPENBOOKS_BOI_API ?? "https://edge.boi.gov.il/FusionEdgeServer/sdmx/v2/data/dataflow/BOI.STATISTICS/EXR/1.0";

export const BOI_USER_AGENT = "OpenBooks/1.0 (+https://openbooks.dev; Bank-of-Israel-SDMX-Client)";
/** Maximum calendar days to carry forward a representative rate across Fri/Sat weekends and multi-day Israeli holidays (Rosh Hashanah, Sukkot, Pesach). */
export const BOI_LOOKBACK_DAYS = 10;
export const SUPPORTED_BOI_CURRENCIES = ["USD", "EUR", "GBP", "CHF", "CAD", "AUD", "JPY"] as const;

export type BoiRateMap = Record<string, number>;
export type BoiRateTable = Record<string, Record<string, number>>;

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 86_400_000;

/** Pure UTC calendar shift (YYYY-MM-DD + deltaDays -> YYYY-MM-DD); returns "" if `iso` isn't a real calendar date. */
export function shiftIsoDate(iso: string, deltaDays: number): string {
  if (!ISO_DATE.test(iso)) return "";
  const ms = Date.parse(`${iso}T00:00:00Z`);
  if (!Number.isFinite(ms)) return "";
  const parsed = new Date(ms).toISOString().slice(0, 10);
  if (parsed !== iso) return "";
  return new Date(ms + deltaDays * DAY_MS).toISOString().slice(0, 10);
}

/** Splits one CSV line (BoI quotes fields with commas in COMMENTS). */
const cells = (line: string) => [...line.matchAll(/("([^"]|"")*"|[^,]*)(,|$)/g)].map((m) => m[1]!.replace(/^"|"$/g, "").replaceAll('""', '"')).slice(0, -1);

/** Parse a BoI EXR CSV into date → ILS per one unit. */
export function parseBoiCsv(text: string): Record<string, number> {
  const cleaned = text.replace(/^\ufeff/, "");
  const [head, ...lines] = cleaned.split(/\r?\n/).filter(Boolean);
  if (!head) return {};
  const h = cells(head),
    di = h.indexOf("TIME_PERIOD"),
    vi = h.indexOf("OBS_VALUE"),
    mi = h.indexOf("UNIT_MULT");
  if (di < 0 || vi < 0) throw new Error("Bank of Israel: unexpected CSV (no TIME_PERIOD / OBS_VALUE)");
  const out: Record<string, number> = {};
  for (const l of lines) {
    const c = cells(l),
      v = Number(c[vi]),
      mult = mi >= 0 ? Number(c[mi]) || 0 : 0;
    if (ISO_DATE.test(c[di] ?? "") && v > 0 && Number.isFinite(v)) out[c[di]!] = v / 10 ** mult;
  }
  return out;
}

const xmlAttr = (tag: string, name: string): string | undefined => {
  const re = new RegExp(`(?:^|[\\s:])${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, "i");
  const m = re.exec(tag);
  return m ? (m[1] ?? m[2]) : undefined;
};

/**
 * Parse a Bank of Israel SDMX-ML XML response (both StructureSpecific `<Obs TIME_PERIOD="..." OBS_VALUE="..."/>`
 * and GenericData `<Obs><ObsDimension value="..."/><ObsValue value="..."/></Obs>`) into date → ILS per one unit.
 */
export function parseBoiXml(text: string): Record<string, number> {
  const trimmed = text.trim();
  if (!trimmed) return {};
  if (!trimmed.startsWith("<")) throw new Error("Bank of Israel: unexpected XML payload");
  if (/NoResultsFound/i.test(trimmed) && !/<\s*(?:\w+:)?Obs\b/i.test(trimmed)) return {};

  const out: Record<string, number> = {};

  // Walk Series blocks when present so series-level UNIT_MULT (e.g. JPY UNIT_MULT="2") applies to child Obs nodes.
  const seriesBlocks = [...trimmed.matchAll(/<(?:\w+:)?Series\b([^>]*)>([\s\S]*?)<\/(?:\w+:)?Series>/gi)];
  const parseObsInChunk = (chunk: string, defaultMult: number) => {
    // 1. StructureSpecific self-closing or paired <Obs TIME_PERIOD="2025-01-02" OBS_VALUE="3.65" .../>
    for (const m of chunk.matchAll(/<(?:\w+:)?Obs\b([^>]*?)\/?>/gi)) {
      const attrs = m[1] ?? "";
      const period = xmlAttr(attrs, "TIME_PERIOD");
      const valStr = xmlAttr(attrs, "OBS_VALUE");
      if (period && valStr !== undefined) {
        const multAttr = xmlAttr(attrs, "UNIT_MULT");
        const mult = multAttr !== undefined ? Number(multAttr) || 0 : defaultMult;
        const v = Number(valStr);
        if (ISO_DATE.test(period) && v > 0 && Number.isFinite(v)) out[period] = v / 10 ** mult;
      }
    }
    // 2. GenericData <Obs> ... <ObsDimension value="2025-01-02"/> ... <ObsValue value="3.65"/> ... </Obs>
    for (const m of chunk.matchAll(/<(?:\w+:)?Obs\b[^>]*>([\s\S]*?)<\/(?:\w+:)?Obs>/gi)) {
      const inner = m[1] ?? "";
      const dimTag = /<(?:\w+:)?ObsDimension\b([^>]*)\/?>/i.exec(inner)?.[1] ?? "";
      const valTag = /<(?:\w+:)?ObsValue\b([^>]*)\/?>/i.exec(inner)?.[1] ?? "";
      const period = xmlAttr(dimTag, "value") ?? /<(?:\w+:)?Time\b[^>]*>([^<]+)<\/(?:\w+:)?Time>/i.exec(inner)?.[1]?.trim();
      const valStr = xmlAttr(valTag, "value");
      const multMatch = /<(?:\w+:)?Value\b[^>]*\bid\s*=\s*["']UNIT_MULT["'][^>]*\bvalue\s*=\s*["']([^"']+)["']/i.exec(inner);
      const mult = multMatch?.[1] !== undefined ? Number(multMatch[1]) || 0 : defaultMult;
      const v = valStr !== undefined ? Number(valStr) : NaN;
      if (period && ISO_DATE.test(period) && v > 0 && Number.isFinite(v)) out[period] = v / 10 ** mult;
    }
  };

  if (seriesBlocks.length > 0) {
    for (const sb of seriesBlocks) {
      const attrs = sb[1] ?? "";
      const inner = sb[2] ?? "";
      const seriesMultAttr =
        xmlAttr(attrs, "UNIT_MULT") ?? /<(?:\w+:)?Value\b[^>]*\bid\s*=\s*["']UNIT_MULT["'][^>]*\bvalue\s*=\s*["']([^"']+)["']/i.exec(inner)?.[1];
      const mult = seriesMultAttr !== undefined ? Number(seriesMultAttr) || 0 : 0;
      parseObsInChunk(inner, mult);
    }
  } else {
    parseObsInChunk(trimmed, 0);
  }

  return out;
}

/** Parse either SDMX CSV or SDMX-ML XML returned by the Bank of Israel endpoint. */
export function parseBoiResponse(text: string): Record<string, number> {
  const t = text.replace(/^\ufeff/, "").trim();
  if (!t) return {};
  return t.startsWith("<") ? parseBoiXml(t) : parseBoiCsv(t);
}

/** The representative rates of `currency` (ISO 4217) between two dates, inclusive. {} for a currency the BoI doesn't publish. Throws when offline. */
export async function fetchBoiRates(currency: string, from: string, to: string, timeoutMs = 8000): Promise<Record<string, number>> {
  const cur = currency.trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(cur) || cur === "ILS") return {};
  const seriesBase = `${base().replace(/\/$/, "")}/RER_${cur}_ILS`;
  const csvUrl = `${seriesBase}?startperiod=${from}&endperiod=${to}&format=csv`;
  const r = await fetch(csvUrl, {
    signal: AbortSignal.timeout(timeoutMs),
    headers: {
      Accept: "text/csv, application/xml;q=0.9, text/xml;q=0.8",
      "User-Agent": BOI_USER_AGENT,
    },
  });
  if (r.status === 404) return {};
  // Fallback to SDMX-ML XML if the server rejects format=csv (e.g. 406 / 501)
  if (r.status === 406 || r.status === 501) {
    const xmlRes = await fetch(`${seriesBase}?startperiod=${from}&endperiod=${to}`, {
      signal: AbortSignal.timeout(timeoutMs),
      headers: {
        Accept: "application/vnd.sdmx.structurespecificdata+xml;version=2.1, application/xml, text/xml",
        "User-Agent": BOI_USER_AGENT,
      },
    });
    if (xmlRes.status === 404) return {};
    if (!xmlRes.ok) throw new Error(`Bank of Israel ${xmlRes.status} for ${cur}`);
    return parseBoiXml(await xmlRes.text());
  }
  if (!r.ok) throw new Error(`Bank of Israel ${r.status} for ${cur}`);
  return parseBoiResponse(await r.text());
}

/** Fetch representative rates for multiple currencies (`USD`, `EUR`, `GBP`, ...) concurrently. */
export async function fetchBoiMultiRates(
  currencies: readonly string[],
  from: string,
  to: string,
  opts: { timeoutMs?: number; padLookbackDays?: number } = {},
): Promise<BoiRateTable> {
  const unique = [...new Set(currencies.map((c) => c.trim().toUpperCase()).filter((c) => /^[A-Z]{3}$/.test(c) && c !== "ILS"))];
  if (!unique.length) return {};
  const pad = opts.padLookbackDays ?? 0;
  const start = pad > 0 ? shiftIsoDate(from, -pad) || from : from;
  const entries = await Promise.all(unique.map(async (c) => [c, await fetchBoiRates(c, start, to, opts.timeoutMs)] as const));
  return Object.fromEntries(entries);
}

export interface BoiRateLookupDetail {
  rate: number;
  effectiveDate: string;
  carriedDays: number;
}

function resolveCurrencySeries(
  rates: Readonly<Record<string, Readonly<Record<string, number>> | number>>,
  cur: string,
): Readonly<Record<string, number>> | null {
  const direct = rates[cur];
  if (direct && typeof direct === "object") return direct;
  // Support single-currency rate maps (`Record<string, number>`) directly as well
  for (const [k, v] of Object.entries(rates)) {
    if (ISO_DATE.test(k) && typeof v === "number") return rates as Readonly<Record<string, number>>;
    break;
  }
  return null;
}

/**
 * Deterministic weekend & Israeli holiday carry-forward with metadata (`effectiveDate` and `carriedDays`).
 * Looks back up to `maxLookbackDays` (default 10 calendar days) for the latest representative rate published on or before `date`.
 */
export function rateDetailOnOrBefore(
  rates: Readonly<Record<string, Readonly<Record<string, number>>>> | Readonly<Record<string, number>>,
  currency: string,
  date: string,
  maxLookbackDays = BOI_LOOKBACK_DAYS,
): BoiRateLookupDetail | null {
  const cur = currency.trim().toUpperCase();
  if (!ISO_DATE.test(date) || !shiftIsoDate(date, 0)) return null;
  if (cur === "ILS") return { rate: 1, effectiveDate: date, carriedDays: 0 };
  const series = resolveCurrencySeries(rates as Readonly<Record<string, Readonly<Record<string, number>> | number>>, cur);
  if (!series) return null;
  const cap = Math.max(0, Math.floor(maxLookbackDays));
  for (let i = 0; i <= cap; i++) {
    const d = shiftIsoDate(date, -i);
    if (!d) break;
    const r = series[d];
    if (typeof r === "number" && r > 0 && Number.isFinite(r)) {
      return { rate: r, effectiveDate: d, carriedDays: i };
    }
  }
  return null;
}

/**
 * Israeli tax-law representative rate lookup: returns ILS per 1 unit of `currency` published on `date`,
 * or carries forward the most recent prior BoI publication within `maxLookbackDays` (default 10 days, covering
 * Fri/Sat weekends and multi-day holidays like Rosh Hashanah, Yom Kippur, Sukkot, and Pesach). Returns `null` if missing.
 */
export function rateOnOrBefore(
  rates: Readonly<Record<string, Readonly<Record<string, number>>>> | Readonly<Record<string, number>>,
  currency: string,
  date: string,
  maxLookbackDays = BOI_LOOKBACK_DAYS,
): number | null {
  return rateDetailOnOrBefore(rates, currency, date, maxLookbackDays)?.rate ?? null;
}

export interface BoiRateCache {
  /** Merge fetched rates into the cache. */
  put(currency: string, map: Readonly<Record<string, number>>): void;
  /** Warm the cache for one or more currencies across `[from, to]`, automatically padding back 10 days for weekend/holiday carry-forward. */
  warm(currencies: readonly string[], from: string, to: string, timeoutMs?: number): Promise<void>;
  /** Look up ILS per unit of `currency` on or before `date` (up to `maxLookbackDays`). */
  rateOnOrBefore(currency: string, date: string, maxLookbackDays?: number): number | null;
  /** Convert `amount` from `fromCurrency` to `toCurrency` via ILS representative rates on `date`. */
  convert(amount: number, fromCurrency: string, toCurrency: string, date: string, maxLookbackDays?: number): number | null;
  /** Snapshot of cached rates (`currency -> date -> ILS`). */
  snapshot(): BoiRateTable;
}

/** In-memory Bank of Israel representative rate cache with range deduplication and 10-day weekend/holiday carry-forward. */
export function createBoiRateCache(initial: Readonly<Record<string, Readonly<Record<string, number>>>> = {}): BoiRateCache {
  const store: Record<string, Record<string, number>> = {};
  const spans = new Map<string, [string, string]>();
  for (const [c, m] of Object.entries(initial)) {
    const cur = c.trim().toUpperCase();
    store[cur] = { ...m };
  }

  return {
    put(currency: string, map: Readonly<Record<string, number>>) {
      const cur = currency.trim().toUpperCase();
      if (!/^[A-Z]{3}$/.test(cur) || cur === "ILS") return;
      store[cur] = { ...store[cur], ...map };
    },
    async warm(currencies: readonly string[], from: string, to: string, timeoutMs = 8000) {
      const paddedFrom = shiftIsoDate(from, -BOI_LOOKBACK_DAYS) || from;
      if (paddedFrom > to) return;
      const unique = [...new Set(currencies.map((c) => c.trim().toUpperCase()).filter((c) => /^[A-Z]{3}$/.test(c) && c !== "ILS"))];
      await Promise.all(
        unique.map(async (cur) => {
          const prev = spans.get(cur);
          if (prev && prev[0] <= paddedFrom && prev[1] >= to) return;
          const got = await fetchBoiRates(cur, paddedFrom, to, timeoutMs);
          store[cur] = { ...store[cur], ...got };
          spans.set(cur, prev ? [paddedFrom < prev[0] ? paddedFrom : prev[0], to > prev[1] ? to : prev[1]] : [paddedFrom, to]);
        }),
      );
    },
    rateOnOrBefore(currency: string, date: string, maxLookbackDays = BOI_LOOKBACK_DAYS) {
      return rateOnOrBefore(store, currency, date, maxLookbackDays);
    },
    convert(amount: number, fromCurrency: string, toCurrency: string, date: string, maxLookbackDays = BOI_LOOKBACK_DAYS) {
      const f = fromCurrency.trim().toUpperCase();
      const t = toCurrency.trim().toUpperCase();
      if (f === t) return amount;
      const rf = rateOnOrBefore(store, f, date, maxLookbackDays);
      const rt = rateOnOrBefore(store, t, date, maxLookbackDays);
      return rf === null || rt === null ? null : (amount * rf) / rt;
    },
    snapshot() {
      return Object.fromEntries(Object.entries(store).map(([k, v]) => [k, { ...v }]));
    },
  };
}
