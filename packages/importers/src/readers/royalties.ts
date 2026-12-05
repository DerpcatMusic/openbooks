// Deterministic Music Royalty Statement Readers (CSV/TSV) + US Form 1042-S / Israeli Form 1324 Withholding Extractor.
// Supports:
//   - ASCAP (Domestic & International Writer and Publisher distributions, US vs foreign territory indicator, US tax withheld)
//   - Too Lost (reporting date, sale month, DSP store, territory ISO, gross USD earnings, US treaty/statutory/backup tax withheld)
//   - Symphonic (reporting period, DSP/partner, territory, gross royalty, Symphonic share/fee, net royalty, US tax withheld)
//   - LabelGrid (statement date/period, service/channel, territory ISO, gross, LabelGrid split fee, net, US tax withheld)
//   - Bandcamp (revenue share + payment processor fee split, marketplace facilitator tax exclusion, net payout, buyer country, US tax withheld)
import type { StatementCheck, StatementRow } from "@openbooks/schema";
import { csvDate, csvDecode, csvTable, money, pyFloat, squash } from "./csv.ts";

export type RoyaltyProvider = "ascap" | "toolost" | "symphonic" | "labelgrid" | "bandcamp";
export type WithholdingRegime = "none" | "treaty_10" | "statutory_30" | "backup_24" | "other";

export interface RoyaltyFileInput {
  name: string;
  bytes?: Uint8Array;
  text?: string;
}

export interface RoyaltyTerritoryBucket {
  gross: number;
  fees: number;
  refunds: number;
  taxWithheld: number;
  net: number;
  isUsSource: boolean;
}

export interface RoyaltyStatementSummary {
  file: string;
  provider: RoyaltyProvider;
  providerLabel: string;
  currency: string;
  period: [string, string];
  salePeriods: string[];
  role?: "writer" | "publisher" | "mixed";
  lineCount: number;
  /** US-source gross royalties under IRC §861(a)(4) (US listener/buyer territory or ASCAP domestic). */
  usSourceGross: number;
  /** Foreign-source gross royalties under IRC §862(a)(4) (non-US territories or ASCAP international). */
  foreignSourceGross: number;
  totalGross: number;
  totalFees: number;
  bandcampRevenueShareFee: number;
  bandcampProcessorFee: number;
  totalRefunds: number;
  usTaxWithheld: number;
  foreignTaxWithheld: number;
  /** US tax withheld under 10% US-Israel Income Tax Treaty Art. 14(2)(a). */
  treaty10Withheld: number;
  /** US tax withheld at 30% statutory NRA FDAP rate (IRC §1441 — missing W-8BEN). */
  statutory30Withheld: number;
  /** US backup withholding at 24% (IRC §3406). */
  backup24Withheld: number;
  otherUsWithheld: number;
  withholdingRegime: WithholdingRegime;
  effectiveUsWithholdingRate: number;
  /** Creditable foreign tax for Israeli Form 1324 (US withholding capped at 10% treaty ceiling + documented foreign tax). */
  form1324CreditableUsTax: number;
  /** Excess US withholding above the 10% treaty ceiling (reclaimable via IRS Form 1040-NR + Form 1042-S). */
  excessRefundableUsTax1040NR: number;
  netEarningsAfterTax: number;
  explicitPayouts: number;
  byTerritory: Record<string, RoyaltyTerritoryBucket>;
}

export interface RoyaltyTaxSummary {
  statements: RoyaltyStatementSummary[];
  totals: {
    usSourceGross: number;
    foreignSourceGross: number;
    totalGross: number;
    totalFees: number;
    totalRefunds: number;
    usTaxWithheld: number;
    foreignTaxWithheld: number;
    treaty10Withheld: number;
    statutory30Withheld: number;
    backup24Withheld: number;
    otherUsWithheld: number;
    /** Reconciles directly to IRS Form 1042-S Box 2 (Income Code 12 — Copyright/Artistic Royalties). */
    form1042sGrossUsRoyalties: number;
    /** Reconciles directly to IRS Form 1042-S Box 7a / Box 10 (Total US Tax Withheld). */
    form1042sTaxWithheld: number;
    /** Israeli Form 1324 Foreign Tax Credit royalty basket: creditable tax (US capped at 10% Treaty Art. 14 + foreign withholding). */
    form1324CreditableTax: number;
    /** Excess US statutory/backup withholding above 10% treaty rate reclaimable on Form 1040-NR. */
    excessRefundableUsTax1040NR: number;
    netEarningsAfterTax: number;
  };
  byProvider: Record<
    string,
    {
      statements: number;
      usSourceGross: number;
      foreignSourceGross: number;
      totalGross: number;
      totalFees: number;
      usTaxWithheld: number;
      netEarningsAfterTax: number;
    }
  >;
  byTerritory: Record<string, RoyaltyTerritoryBucket>;
}

const PROVIDER_LABELS: Record<RoyaltyProvider, string> = {
  ascap: "ASCAP",
  toolost: "Too Lost",
  symphonic: "Symphonic",
  labelgrid: "LabelGrid",
  bandcamp: "Bandcamp",
};

const PROVIDER_ACCOUNTS: Record<RoyaltyProvider, string> = {
  ascap: "ASCAP Royalties",
  toolost: "Too Lost Royalties",
  symphonic: "Symphonic Royalties",
  labelgrid: "LabelGrid Royalties",
  bandcamp: "Bandcamp",
};

/** Preserve micro-cent DSP streaming rows (up to 6 decimal places) while keeping 2-decimal cent numbers exact. */
const r6 = (n: number): number => {
  if (!Number.isFinite(n)) return 0;
  const v = Math.round(n * 1e6) / 1e6;
  return Object.is(v, -0) ? 0 : v;
};

const r2 = (n: number): number => {
  if (!Number.isFinite(n)) return 0;
  const v = Math.round(n * 100) / 100;
  return Object.is(v, -0) ? 0 : v;
};

/** Decode UTF-8, UTF-16LE/BE (Bandcamp raw data exports), or CP1255. */
export function decodeRoyaltyText(file: RoyaltyFileInput): string {
  if (typeof file.text === "string") return file.text.replace(/^\ufeff+/, "");
  const b = file.bytes ?? new Uint8Array(0);
  if (b.length >= 2 && b[0] === 0xff && b[1] === 0xfe) {
    return new TextDecoder("utf-16le").decode(b.subarray(2)).replace(/^\ufeff+/, "");
  }
  if (b.length >= 2 && b[0] === 0xfe && b[1] === 0xff) {
    return new TextDecoder("utf-16be").decode(b.subarray(2)).replace(/^\ufeff+/, "");
  }
  return csvDecode(b).replace(/^\ufeff+/, "");
}

const normCol = (s: string) =>
  s
    .replace(/^\ufeff+/, "")
    .trim()
    .toLowerCase()
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ");

function matchHeaderRow(cols: readonly string[]): RoyaltyProvider | null {
  const set = new Set(cols.map(normCol).filter(Boolean));
  if (set.size < 3) return null;
  const joined = [...set].join(" | ");

  // Bandcamp: `item type`, `item name`, `bandcamp revenue share` / `net amount` / `amount you received` / `bandcamp transaction id`
  if (
    set.has("bandcamp revenue share") ||
    set.has("bandcamp transaction id") ||
    (set.has("item type") &&
      set.has("item name") &&
      (set.has("net amount") || set.has("amount you received") || set.has("sub total") || set.has("revenue share")))
  ) {
    return "bandcamp";
  }

  // ASCAP: Writer / Publisher domestic & international royalty distribution CSVs
  if (
    joined.includes("ascap") ||
    ((set.has("work title") || set.has("work id")) &&
      (set.has("distribution date") ||
        set.has("distribution year") ||
        set.has("distribution quarter") ||
        set.has("party id") ||
        set.has("party type") ||
        set.has("licensor") ||
        set.has("dollars") ||
        set.has("domestic international")))
  ) {
    return "ascap";
  }

  // Symphonic: `symphonic share` or `digital service provider` + `royalty ($us)` / `net royalty`
  if (
    joined.includes("symphonic") ||
    ((set.has("digital service provider") || set.has("dsp") || set.has("partner")) &&
      (set.has("royalty ($us)") || set.has("net royalty") || set.has("symphonic share") || set.has("partner revenue")) &&
      (set.has("isrc") || set.has("upc") || set.has("reporting period") || set.has("activity period")))
  ) {
    return "symphonic";
  }

  // LabelGrid: `labelgrid` or (`channel` / `catalog` + `revenue share` / `split fee` / `net revenue` + `isrc`)
  if (
    joined.includes("labelgrid") ||
    joined.includes("label grid") ||
    ((set.has("catalog") || set.has("catalog number") || set.has("channel")) &&
      (set.has("net revenue") || set.has("revenue share") || set.has("split fee") || set.has("artist share")) &&
      (set.has("isrc") || set.has("territory") || set.has("country")))
  ) {
    return "labelgrid";
  }

  // Too Lost: `too lost` / `toolost` or (`sale month` / `sales month` + `store`/`dsp` + earnings/territory/isrc)
  if (
    joined.includes("too lost") ||
    joined.includes("toolost") ||
    ((set.has("sale month") || set.has("sales month") || set.has("reporting date")) &&
      (set.has("store") || set.has("dsp") || set.has("platform")) &&
      (set.has("earnings (usd)") || set.has("gross usd") || set.has("gross earnings") || set.has("royalty") || set.has("earnings") || set.has("isrc")))
  ) {
    return "toolost";
  }

  return null;
}

/** Detect which music royalty provider a CSV/TSV belongs to (inspecting up to the first 15 rows for header banners). */
function splitHeaderCells(line: string): string[] {
  const delim = line.includes("\t") ? "\t" : line.includes(";") && !line.includes(",") ? ";" : ",";
  return line.split(delim).map((c) => c.replace(/^["']|["']$/g, "").trim());
}

export function detectRoyaltyProvider(textOrBytes: string | Uint8Array): RoyaltyProvider | null {
  const text = typeof textOrBytes === "string" ? textOrBytes.replace(/^\ufeff+/, "") : decodeRoyaltyText({ name: "", bytes: textOrBytes });
  if (!text.trim()) return null;
  const lines = text.split(/\r?\n/, 16);
  for (const line of lines) {
    if (!line.trim()) continue;
    const p = matchHeaderRow(splitHeaderCells(line));
    if (p) return p;
  }
  return null;
}

const US_TERRITORIES = new Set(["US", "USA", "U.S.", "U.S.A.", "UNITED STATES", "UNITED STATES OF AMERICA", "DOMESTIC", "US DOMESTIC", "PUERTO RICO", "PR"]);

const COUNTRY_NAME_TO_ISO: Record<string, string> = {
  "UNITED STATES": "US",
  "UNITED STATES OF AMERICA": "US",
  USA: "US",
  DOMESTIC: "US",
  "UNITED KINGDOM": "GB",
  "GREAT BRITAIN": "GB",
  UK: "GB",
  GERMANY: "DE",
  FRANCE: "FR",
  JAPAN: "JP",
  ISRAEL: "IL",
  CANADA: "CA",
  AUSTRALIA: "AU",
  NETHERLANDS: "NL",
  SPAIN: "ES",
  ITALY: "IT",
  BRAZIL: "BR",
  MEXICO: "MX",
  SWEDEN: "SE",
  SWITZERLAND: "CH",
  INTERNATIONAL: "INTL",
  FOREIGN: "INTL",
};

function normalizeTerritory(raw: string, domesticFlag: string, provider: RoyaltyProvider): { code: string; isUs: boolean } {
  const t = squash(raw).toUpperCase();
  const dom = squash(domesticFlag).toUpperCase();

  if (dom === "DOMESTIC" || dom === "D" || dom === "US" || dom === "TRUE" || dom === "YES") {
    return { code: t && /^[A-Z]{2}$/.test(t) ? t : "US", isUs: true };
  }
  if (dom === "INTERNATIONAL" || dom === "INTL" || dom === "I" || dom === "FOREIGN" || dom === "F") {
    const mapped = COUNTRY_NAME_TO_ISO[t] ?? (/^[A-Z]{2}$/.test(t) ? t : "INTL");
    return { code: mapped === "US" ? "INTL" : mapped, isUs: false };
  }
  if (US_TERRITORIES.has(t)) return { code: "US", isUs: true };
  if (COUNTRY_NAME_TO_ISO[t]) {
    const code = COUNTRY_NAME_TO_ISO[t]!;
    return { code, isUs: code === "US" };
  }
  if (/^[A-Z]{2}$/.test(t)) return { code: t, isUs: t === "US" || t === "PR" };
  if (/^US-[A-Z]{2}$/.test(t)) return { code: "US", isUs: true };
  if (t) return { code: t.slice(0, 12), isUs: false };
  // Default when blank: ASCAP without international indicator defaults to US domestic; global DSPs default to UNKNOWN (foreign unless US tax withheld)
  return provider === "ascap" ? { code: "US", isUs: true } : { code: "INTL", isUs: false };
}

function parseRoyaltyNumber(s: string): number | null {
  const trimmed = s.trim();
  if (!trimmed) return null;
  // Try exact pyFloat first (preserves 6+ decimal places like 0.004512 without currency symbol noise), else money()
  const clean = trimmed.replace(/[$,₪€£\s]/g, "");
  const pf = pyFloat(clean);
  if (pf !== null) return pf;
  return money(trimmed);
}

function parseRoyaltyDate(raw: string, periodFallback: string): string | null {
  const s = raw.trim();
  if (s) {
    if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
    // Quarter strings like "2026-Q1" or "Q3 2026" or "1Q2026"
    const q1 = /^(\d{4})\s*[-/]?\s*Q([1-4])$/i.exec(s) ?? /^Q([1-4])\s*[-/]?\s*(\d{4})$/i.exec(s);
    if (q1) {
      const yr = q1[1]!.length === 4 ? q1[1]! : q1[2]!;
      const q = Number(q1[1]!.length === 4 ? q1[2]! : q1[1]!);
      const endMonth = String(q * 3).padStart(2, "0");
      const endDay = q === 1 || q === 4 ? "31" : "30";
      return `${yr}-${endMonth}-${endDay}`;
    }
    // YYYY-MM -> end or first of month
    if (/^\d{4}-\d{2}$/.test(s)) return `${s}-01`;
    // MM/YYYY
    const my = /^(\d{1,2})\/(\d{4})$/.exec(s);
    if (my) return `${my[2]}-${my[1]!.padStart(2, "0")}-01`;

    // Bandcamp dates like "11/15/2026 3:42:10 pm UTC" or ISO or US MM/DD/YYYY
    const iso = csvDate(s, "YYYY-MM-DD");
    if (iso && /^\d{4}/.test(s)) return iso;
    const us = csvDate(s, "MM/DD/YYYY");
    if (us) return us;
    const eu = csvDate(s, "DD/MM/YYYY");
    if (eu) return eu;
    const ms = Date.parse(s);
    if (Number.isFinite(ms)) return new Date(ms).toISOString().slice(0, 10);
  }
  if (periodFallback && periodFallback !== raw) return parseRoyaltyDate(periodFallback, "");
  return null;
}

function classifyWithholdingRegime(taxWithheld: number, gross: number, netBeforeTax: number): WithholdingRegime {
  if (!(taxWithheld > 0)) return "none";
  const bases = [gross, netBeforeTax].filter((b) => b > 0.0001);
  for (const base of bases) {
    const rate = taxWithheld / base;
    if (Math.abs(rate - 0.1) <= 0.016) return "treaty_10";
    if (Math.abs(rate - 0.3) <= 0.022) return "statutory_30";
    if (Math.abs(rate - 0.24) <= 0.018) return "backup_24";
  }
  return "other";
}

interface ParsedRoyaltyInternal {
  rows: StatementRow[];
  checks: StatementCheck[];
  summary: RoyaltyStatementSummary;
}

function parseRoyaltyInternal(file: RoyaltyFileInput): ParsedRoyaltyInternal {
  const text = decodeRoyaltyText(file);
  const [table] = csvTable(text);
  let headerIdx = -1;
  let provider: RoyaltyProvider | null = null;
  const scanLimit = Math.min(table.length, 15);
  for (let i = 0; i < scanLimit; i++) {
    const p = matchHeaderRow(table[i]!);
    if (p) {
      headerIdx = i;
      provider = p;
      break;
    }
  }
  if (!provider || headerIdx < 0) {
    throw new Error(`Unrecognized royalty statement format: ${file.name}`);
  }

  const header = table[headerIdx]!.map(normCol);
  const idx = (...candidates: string[]): number => {
    for (const c of candidates) {
      const target = normCol(c);
      const i = header.indexOf(target);
      if (i >= 0) return i;
    }
    return -1;
  };

  const providerLabel = PROVIDER_LABELS[provider];
  const account = PROVIDER_ACCOUNTS[provider];

  const dateCol = idx(
    "distribution date",
    "reporting date",
    "statement date",
    "payout date",
    "date",
    "accounting period",
    "reporting period",
    "statement period",
    "sales period",
    "sale month",
    "sales month",
  );
  const yearCol = idx("distribution year", "year");
  const quarterCol = idx("distribution quarter", "quarter");
  const salePeriodCol = idx(
    "sale month",
    "sales month",
    "service month",
    "activity period",
    "reporting period",
    "statement period",
    "sales period",
    "distribution quarter",
    "period",
  );
  const storeCol = idx("store", "dsp", "digital service provider", "partner", "service", "channel", "platform", "licensor");
  const titleCol = idx("work title", "track title", "item name", "track", "release title", "release", "title");
  const isrcCol = idx("isrc", "work id", "upc", "catalog", "catalog number");
  const roleCol = idx("party type", "role", "member role");
  const itemTypeCol = idx("item type", "transaction type", "type");
  const territoryCol = idx("territory", "country", "country iso", "country code", "territory code", "iso", "country name", "buyer country");
  const domFlagCol = idx("domestic international", "domestic/international", "source", "market");
  const curCol = idx("currency", "currency code");

  const grossCol = idx(
    "gross dollars",
    "dollars",
    "earnings (usd)",
    "gross usd",
    "gross earnings",
    "gross royalty",
    "total royalty",
    "partner revenue",
    "gross revenue",
    "gross",
    "sub total",
    "item total",
    "item price",
    "royalty amount",
    "total earnings",
    "earnings",
    "royalty",
    "amount",
  );
  const revShareFeeCol = idx("bandcamp revenue share", "symphonic share", "labelgrid share", "distributor share", "revenue share", "split fee", "commission");
  const procFeeCol = idx("payment processor fee", "processor fee", "transaction fee", "fee", "distributor fee");
  const netCol = idx(
    "net dollars",
    "net earnings",
    "net royalty",
    "royalty ($us)",
    "net payable",
    "your share",
    "net revenue",
    "payable",
    "artist share",
    "net amount",
    "amount you received",
    "net payout",
    "net",
  );
  const taxCol = idx("us tax withheld", "tax withheld", "withholding tax", "backup withholding", "irs withholding", "withholding", "tax withholding");
  const extIdCol = idx("bandcamp transaction id", "paypal transaction id", "transaction id", "statement id", "id", "reference");

  const rows: StatementRow[] = [];
  const salePeriodsSet = new Set<string>();
  const rolesSeen = new Set<"writer" | "publisher">();
  const byTerritory: Record<string, RoyaltyTerritoryBucket> = {};

  let usSourceGross = 0;
  let foreignSourceGross = 0;
  let totalGross = 0;
  let totalFees = 0;
  let bandcampRevenueShareFee = 0;
  let bandcampProcessorFee = 0;
  let totalRefunds = 0;
  let usTaxWithheld = 0;
  let foreignTaxWithheld = 0;
  let treaty10Withheld = 0;
  let statutory30Withheld = 0;
  let backup24Withheld = 0;
  let otherUsWithheld = 0;
  let explicitPayouts = 0;
  let lineCount = 0;
  let primaryCurrency = "USD";

  for (let i = headerIdx + 1; i < table.length; i++) {
    const r = table[i]!;
    if (!r.length || r.every((c) => !c)) continue;
    const cell = (c: number) => (c >= 0 && c < r.length ? r[c]!.trim() : "");

    // Skip total/footer summary lines
    const firstNonEmpty = r.find(Boolean)?.toLowerCase() ?? "";
    if (/^(total|totals|grand total|subtotal)\b/.test(firstNonEmpty) && !cell(titleCol) && !cell(storeCol)) continue;

    const rawPeriod =
      cell(salePeriodCol) ||
      (yearCol >= 0 && quarterCol >= 0 && cell(yearCol) && cell(quarterCol) ? `${cell(yearCol)}-Q${cell(quarterCol).replace(/\D/g, "")}` : "");
    const date = parseRoyaltyDate(cell(dateCol), rawPeriod);
    if (!date) continue;

    if (rawPeriod) salePeriodsSet.add(rawPeriod);

    const curRaw = cell(curCol).toUpperCase();
    const currency = /^[A-Z]{3}$/.test(curRaw) ? curRaw : "USD";
    if (lineCount === 0 && explicitPayouts === 0) primaryCurrency = currency;

    const itemType = cell(itemTypeCol).toLowerCase();
    const extId = cell(extIdCol);
    const baseKey = extId || `${provider}:${file.name}:${i}`;

    // Handle explicit payout rows (e.g. Bandcamp `item type = payout`)
    if (itemType === "payout" || itemType === "withdrawal") {
      const payoutVal = Math.abs(parseRoyaltyNumber(cell(netCol)) ?? parseRoyaltyNumber(cell(grossCol)) ?? 0);
      if (payoutVal > 0) {
        const amt = r6(payoutVal);
        explicitPayouts = r6(explicitPayouts + amt);
        const refId = extId || `${provider}-payout-${date}-${i}`;
        rows.push({
          date,
          amount: r6(-amt),
          desc: `${providerLabel} Payout`,
          memo: `payout=${refId}`,
          mcat: "Transfer",
          kind: "payout",
          currency,
          source: `royalty:${provider}`,
          account,
          file: file.name,
          page: rows.length + 1,
          key: refId,
          link: {
            to: { amount: r2(amt), currency },
            eta: date,
            ref: refId,
            party: `${providerLabel} Payout`,
          },
        });
      }
      continue;
    }

    // Parse amounts: Note that Bandcamp `sub total` / `item total` is ex-marketplace-tax artist gross!
    // We NEVER add `marketplace tax` (collected & remitted by Bandcamp as Marketplace Facilitator) to artist revenue.
    const grossRaw = grossCol >= 0 ? parseRoyaltyNumber(cell(grossCol)) : null;
    const netRaw = netCol >= 0 ? parseRoyaltyNumber(cell(netCol)) : null;
    const revShareVal = revShareFeeCol >= 0 ? Math.abs(parseRoyaltyNumber(cell(revShareFeeCol)) ?? 0) : 0;
    const procFeeVal = procFeeCol >= 0 ? Math.abs(parseRoyaltyNumber(cell(procFeeCol)) ?? 0) : 0;
    const taxVal = taxCol >= 0 ? Math.abs(parseRoyaltyNumber(cell(taxCol)) ?? 0) : 0;

    let explicitFee = r6(revShareVal + procFeeVal);
    let grossVal: number | null = grossRaw;
    if (grossVal === null && netRaw !== null) {
      grossVal = netRaw + explicitFee + taxVal;
    }
    if (grossVal === null) continue;

    // If Symphonic / LabelGrid / Bandcamp omitted explicit fee column or reported percentage only, infer fee when gross > net + tax
    if (explicitFee === 0 && netRaw !== null && grossVal > 0 && netRaw >= 0) {
      const implied = r6(grossVal - taxVal - netRaw);
      if (implied > 0.0001) explicitFee = implied;
    }

    // Role tracking for ASCAP (Writer vs Publisher)
    const roleRaw = cell(roleCol).toLowerCase();
    let roleTag: "writer" | "publisher" | undefined;
    if (roleRaw === "w" || roleRaw.includes("writer")) {
      roleTag = "writer";
      rolesSeen.add("writer");
    } else if (roleRaw === "p" || roleRaw.includes("publisher")) {
      roleTag = "publisher";
      rolesSeen.add("publisher");
    }

    // Territory & US-source vs Foreign-source classification
    let { code: territoryCode, isUs } = normalizeTerritory(cell(territoryCol), cell(domFlagCol), provider);
    // If US 1042-S withholding was deducted and territory wasn't explicitly a foreign country, treat as US-source
    if (!isUs && taxVal > 0 && (territoryCode === "INTL" || !cell(territoryCol))) {
      territoryCode = "US";
      isUs = true;
    }

    const isRefund = itemType === "reversal" || itemType === "refund" || grossVal < 0;
    const signedGross = r6(isRefund ? -Math.abs(grossVal) : grossVal);
    const absGross = Math.abs(signedGross);

    lineCount++;
    if (isRefund) {
      totalRefunds = r6(totalRefunds + absGross);
      if (isUs) usSourceGross = r6(usSourceGross - absGross);
      else foreignSourceGross = r6(foreignSourceGross - absGross);
      totalGross = r6(totalGross - absGross);
    } else {
      if (isUs) usSourceGross = r6(usSourceGross + absGross);
      else foreignSourceGross = r6(foreignSourceGross + absGross);
      totalGross = r6(totalGross + absGross);
    }

    totalFees = r6(totalFees + explicitFee);
    if (provider === "bandcamp") {
      bandcampRevenueShareFee = r6(bandcampRevenueShareFee + revShareVal);
      bandcampProcessorFee = r6(bandcampProcessorFee + procFeeVal);
    }

    const rowNetBeforeTax = r6(Math.max(0, absGross - explicitFee));
    const rowRegime = isUs ? classifyWithholdingRegime(taxVal, absGross, rowNetBeforeTax) : "none";

    if (taxVal > 0) {
      if (isUs) {
        usTaxWithheld = r6(usTaxWithheld + taxVal);
        if (rowRegime === "treaty_10") treaty10Withheld = r6(treaty10Withheld + taxVal);
        else if (rowRegime === "statutory_30") statutory30Withheld = r6(statutory30Withheld + taxVal);
        else if (rowRegime === "backup_24") backup24Withheld = r6(backup24Withheld + taxVal);
        else otherUsWithheld = r6(otherUsWithheld + taxVal);
      } else {
        foreignTaxWithheld = r6(foreignTaxWithheld + taxVal);
      }
    }

    const bucket = (byTerritory[territoryCode] ??= {
      gross: 0,
      fees: 0,
      refunds: 0,
      taxWithheld: 0,
      net: 0,
      isUsSource: isUs,
    });
    if (isRefund) bucket.refunds = r6(bucket.refunds + absGross);
    else bucket.gross = r6(bucket.gross + absGross);
    bucket.fees = r6(bucket.fees + explicitFee);
    bucket.taxWithheld = r6(bucket.taxWithheld + taxVal);
    bucket.net = r6(bucket.gross - bucket.refunds - bucket.fees - bucket.taxWithheld);

    // Emit StatementRow(s)
    const store = squash(cell(storeCol));
    const title = squash(cell(titleCol));
    const isrc = squash(cell(isrcCol));
    const descParts = [providerLabel];
    if (store && store.toUpperCase() !== providerLabel.toUpperCase()) descParts.push(store);
    if (title) descParts.push(title);
    const desc = descParts.join(" · ");

    const memoParts = [`territory=${territoryCode}`, `source_basket=${isUs ? "US" : "FOREIGN"}`];
    if (rawPeriod) memoParts.push(`period=${rawPeriod.replace(/\s+/g, "_")}`);
    if (roleTag) memoParts.push(`role=${roleTag}`);
    if (isrc) memoParts.push(`ref=${isrc}`);

    if (signedGross !== 0 || (explicitFee === 0 && taxVal === 0)) {
      rows.push({
        date,
        amount: signedGross,
        desc: isRefund ? `${providerLabel} Refund${title ? ` · ${title}` : ""}` : desc,
        memo: memoParts.join(" "),
        mcat: isRefund ? "Refund" : "Music Royalties",
        kind: isRefund ? "refund" : "royalty",
        currency,
        source: `royalty:${provider}`,
        account,
        file: file.name,
        page: rows.length + 1,
        key: baseKey,
      });
    }

    if (explicitFee > 0) {
      const feeMemo = [`for=${baseKey}`];
      if (provider === "bandcamp") {
        if (revShareVal > 0) feeMemo.push(`revenue_share=${r6(revShareVal)}`);
        if (procFeeVal > 0) feeMemo.push(`processor_fee=${r6(procFeeVal)}`);
      } else {
        feeMemo.push(`distributor_fee=${explicitFee}`);
      }
      rows.push({
        date,
        amount: r6(-explicitFee),
        desc: `${providerLabel} Fee`,
        memo: feeMemo.join(" "),
        mcat: "Fees",
        kind: "royalty_fee",
        currency,
        source: `royalty:${provider}`,
        account,
        file: file.name,
        page: rows.length + 1,
        key: `${baseKey}:fee`,
      });
    }

    if (taxVal > 0) {
      const rateBase = absGross > 0 ? absGross : 1;
      const pct = Math.round((taxVal / rateBase) * 1000) / 10;
      const taxMemo = isUs
        ? `[1042-S] regime=${rowRegime} rate_pct=${pct} territory=${territoryCode} for=${baseKey}`
        : `[foreign_withholding] territory=${territoryCode} for=${baseKey}`;
      rows.push({
        date,
        amount: r6(-taxVal),
        desc: isUs ? `${providerLabel} US Tax Withheld` : `${providerLabel} Foreign Tax Withheld`,
        memo: taxMemo,
        mcat: "Withholding",
        kind: "tax_withheld",
        currency,
        source: `royalty:${provider}`,
        account,
        file: file.name,
        page: rows.length + 1,
        key: `${baseKey}:tax`,
      });
    }
  }

  rows.sort((a, b) => a.date.localeCompare(b.date) || a.page - b.page);
  const numberedRows = rows.map((r, idxNum) => ({ ...r, page: idxNum + 1 }));

  const dates = numberedRows.map((r) => r.date).sort();
  const period: [string, string] = dates.length ? [dates[0]!, dates.at(-1)!] : ["", ""];
  const role: RoyaltyStatementSummary["role"] =
    rolesSeen.size === 2 ? "mixed" : rolesSeen.has("writer") ? "writer" : rolesSeen.has("publisher") ? "publisher" : undefined;

  const statementRegime = classifyWithholdingRegime(usTaxWithheld, Math.max(0, usSourceGross), Math.max(0, usSourceGross - (byTerritory.US?.fees ?? 0)));
  const effectiveUsWithholdingRate = usSourceGross > 0 ? Math.round((usTaxWithheld / usSourceGross) * 10000) / 10000 : 0;

  // Under US-Israel Income Tax Treaty Art. 14(2)(a), copyright/music royalties have a 10% treaty ceiling.
  // Israeli ITO §200–210 (Form 1324) credits US tax up to the 10% treaty rate; excess statutory 30% / 24% backup withholding is refundable via US Form 1040-NR.
  const treatyCapUsTax = Math.max(0, usSourceGross) * 0.1;
  // Allow tiny 1-cent rounding tolerance when 10% was withheld per line item
  const form1324CreditableUsTax = statementRegime === "treaty_10" ? r2(usTaxWithheld) : r2(Math.min(usTaxWithheld, r2(treatyCapUsTax)));
  const excessRefundableUsTax1040NR = r2(Math.max(0, r2(usTaxWithheld) - form1324CreditableUsTax));
  const netEarningsAfterTax = r2(totalGross - totalFees - usTaxWithheld - foreignTaxWithheld);

  const summary: RoyaltyStatementSummary = {
    file: file.name,
    provider,
    providerLabel,
    currency: primaryCurrency,
    period,
    salePeriods: [...salePeriodsSet].sort(),
    ...(role ? { role } : {}),
    lineCount,
    usSourceGross: r2(usSourceGross),
    foreignSourceGross: r2(foreignSourceGross),
    totalGross: r2(totalGross),
    totalFees: r2(totalFees),
    bandcampRevenueShareFee: r2(bandcampRevenueShareFee),
    bandcampProcessorFee: r2(bandcampProcessorFee),
    totalRefunds: r2(totalRefunds),
    usTaxWithheld: r2(usTaxWithheld),
    foreignTaxWithheld: r2(foreignTaxWithheld),
    treaty10Withheld: r2(treaty10Withheld),
    statutory30Withheld: r2(statutory30Withheld),
    backup24Withheld: r2(backup24Withheld),
    otherUsWithheld: r2(otherUsWithheld),
    withholdingRegime: statementRegime,
    effectiveUsWithholdingRate,
    form1324CreditableUsTax,
    excessRefundableUsTax1040NR,
    netEarningsAfterTax,
    explicitPayouts: r2(explicitPayouts),
    byTerritory: Object.fromEntries(
      Object.entries(byTerritory).map(([k, b]) => [
        k,
        {
          gross: r2(b.gross),
          fees: r2(b.fees),
          refunds: r2(b.refunds),
          taxWithheld: r2(b.taxWithheld),
          net: r2(b.net),
          isUsSource: b.isUsSource,
        },
      ]),
    ),
  };

  return { rows: numberedRows, checks: [], summary };
}

/** Statement reader wired into `read.ts` for ASCAP, Too Lost, Symphonic, LabelGrid, and Bandcamp CSV/TSV files. */
export function royaltyCsv(file: RoyaltyFileInput): { rows: StatementRow[]; checks: StatementCheck[] } {
  const { rows, checks } = parseRoyaltyInternal(file);
  return { rows, checks };
}

/** Parse one royalty statement and return both its ledger `StatementRow[]` and structured `RoyaltyStatementSummary`. */
export function parseRoyaltyStatement(file: RoyaltyFileInput): {
  rows: StatementRow[];
  checks: StatementCheck[];
  summary: RoyaltyStatementSummary;
} {
  return parseRoyaltyInternal(file);
}

/**
 * Aggregate structured US-Source vs Foreign-Source royalty breakdowns + US 1042-S / Treaty Art. 14 (10% vs 30% statutory)
 * tax withholding across one or more statement files (non-royalty files in a mixed inbox are safely ignored).
 */
export function extractRoyaltyTaxSummary(files: readonly RoyaltyFileInput[]): RoyaltyTaxSummary {
  const statements: RoyaltyStatementSummary[] = [];
  const byProvider: RoyaltyTaxSummary["byProvider"] = {};
  const byTerritory: Record<string, RoyaltyTerritoryBucket> = {};

  for (const f of files) {
    const text = decodeRoyaltyText(f);
    if (!detectRoyaltyProvider(text)) continue;
    const { summary: s } = parseRoyaltyInternal({ ...f, text });
    statements.push(s);

    const p = (byProvider[s.provider] ??= {
      statements: 0,
      usSourceGross: 0,
      foreignSourceGross: 0,
      totalGross: 0,
      totalFees: 0,
      usTaxWithheld: 0,
      netEarningsAfterTax: 0,
    });
    p.statements++;
    p.usSourceGross = r2(p.usSourceGross + s.usSourceGross);
    p.foreignSourceGross = r2(p.foreignSourceGross + s.foreignSourceGross);
    p.totalGross = r2(p.totalGross + s.totalGross);
    p.totalFees = r2(p.totalFees + s.totalFees);
    p.usTaxWithheld = r2(p.usTaxWithheld + s.usTaxWithheld);
    p.netEarningsAfterTax = r2(p.netEarningsAfterTax + s.netEarningsAfterTax);

    for (const [terr, b] of Object.entries(s.byTerritory)) {
      const tb = (byTerritory[terr] ??= {
        gross: 0,
        fees: 0,
        refunds: 0,
        taxWithheld: 0,
        net: 0,
        isUsSource: b.isUsSource,
      });
      tb.gross = r2(tb.gross + b.gross);
      tb.fees = r2(tb.fees + b.fees);
      tb.refunds = r2(tb.refunds + b.refunds);
      tb.taxWithheld = r2(tb.taxWithheld + b.taxWithheld);
      tb.net = r2(tb.net + b.net);
    }
  }

  const sum = (fn: (s: RoyaltyStatementSummary) => number) => r2(statements.reduce((acc, s) => acc + fn(s), 0));
  const usSourceGross = sum((s) => s.usSourceGross);
  const foreignSourceGross = sum((s) => s.foreignSourceGross);
  const totalGross = sum((s) => s.totalGross);
  const totalFees = sum((s) => s.totalFees);
  const totalRefunds = sum((s) => s.totalRefunds);
  const usTaxWithheld = sum((s) => s.usTaxWithheld);
  const foreignTaxWithheld = sum((s) => s.foreignTaxWithheld);
  const treaty10Withheld = sum((s) => s.treaty10Withheld);
  const statutory30Withheld = sum((s) => s.statutory30Withheld);
  const backup24Withheld = sum((s) => s.backup24Withheld);
  const otherUsWithheld = sum((s) => s.otherUsWithheld);
  const form1324CreditableUsTax = sum((s) => s.form1324CreditableUsTax);
  const excessRefundableUsTax1040NR = sum((s) => s.excessRefundableUsTax1040NR);
  const netEarningsAfterTax = sum((s) => s.netEarningsAfterTax);

  return {
    statements,
    totals: {
      usSourceGross,
      foreignSourceGross,
      totalGross,
      totalFees,
      totalRefunds,
      usTaxWithheld,
      foreignTaxWithheld,
      treaty10Withheld,
      statutory30Withheld,
      backup24Withheld,
      otherUsWithheld,
      form1042sGrossUsRoyalties: Math.max(0, usSourceGross),
      form1042sTaxWithheld: usTaxWithheld,
      form1324CreditableTax: r2(form1324CreditableUsTax + foreignTaxWithheld),
      excessRefundableUsTax1040NR,
      netEarningsAfterTax,
    },
    byProvider,
    byTerritory,
  };
}
