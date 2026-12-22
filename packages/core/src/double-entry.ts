// First-principles double-entry journal kernel (Selinger trading accounts, immutable reversals, exact reconciliation).
//
// Sign convention (standard debit-positive / credit-negative):
//   - Assets & Expenses:    debit (+) increases balance, credit (-) decreases balance.
//   - Liabilities, Equity & Revenue: credit (-) increases balance, debit (+) decreases balance.
//
// Core invariant for every posted entry E and every currency c:
//   sum(p.amountMinor for p in E.postings if p.currency === c) === 0
//
// Resulting trial-balance equation per currency:
//   Assets - Liabilities === Equity + (Revenue - Expenses) + Trading
// where `Trading` is `-sum(posting.amountMinor)` across `equity:trading:*` accounts and `Equity` excludes trading accounts.

import { addMinor, currencyDecimals, parseDecimal, scaleHalfAwayFromZero, subMinor, sumMinor, ulid } from "./money.ts";

export type AccountKind = "asset" | "liability" | "equity" | "revenue" | "expense";
export type JournalStatus = "draft" | "posted" | "reversed";
export type ClearingNamespace = "clearing:in-transit" | "clearing:processor" | "liability:card";

export interface Posting {
  readonly accountId: string;
  readonly currency: string;
  /** Exact safe non-zero integer in minor units (debit positive, credit negative). */
  readonly amountMinor: number;
  readonly sourceRecordId?: string | null;
  readonly memo?: string;
}

export interface JournalEntry {
  readonly id: string;
  readonly entity: string;
  readonly entryDate: string;
  readonly kind: string;
  readonly status: JournalStatus;
  readonly memo: string;
  readonly reversesId?: string;
  readonly intercompanyRef?: string;
  readonly postings: readonly Posting[];
}

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const normCurrency = (currency: string): string => {
  const c = currency.trim().toUpperCase();
  if (!c) throw new Error("Currency code must be non-empty");
  return c;
};

const slugify = (raw: string, label: string): string => {
  const slug = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  if (!slug) throw new Error(`${label} must contain at least one alphanumeric character`);
  return slug;
};

const assertPositiveMinor = (amountMinor: number, label: string): number => {
  if (!Number.isSafeInteger(amountMinor) || amountMinor <= 0) {
    throw new RangeError(`${label}: expected positive safe integer minor units, got ${String(amountMinor)}`);
  }
  return amountMinor;
};

const assertNonNegativeMinor = (amountMinor: number, label: string): number => {
  if (!Number.isSafeInteger(amountMinor) || amountMinor < 0) {
    throw new RangeError(`${label}: expected non-negative safe integer minor units, got ${String(amountMinor)}`);
  }
  return amountMinor === 0 ? 0 : amountMinor;
};

/** Selinger currency trading equity account: `equity:trading:<CCY>`. */
export const tradingAccount = (currency: string): string => `equity:trading:${normCurrency(currency)}`;

/** Bank-to-bank in-transit clearing asset account: `clearing:in-transit:<CCY>`. */
export const inTransitAccount = (currency: string): string => `clearing:in-transit:${normCurrency(currency)}`;

/** Payment-processor clearing asset account: `clearing:processor:<slug>`. */
export const processorClearingAccount = (name: string): string => `clearing:processor:${slugify(name, "processor name")}`;

/** Credit card liability account: `liability:card:<slug>`. */
export const cardLiabilityAccount = (id: string): string => `liability:card:${slugify(id, "card id")}`;

const assertValidIsoDate = (dateStr: string, label: string): void => {
  if (!ISO_DATE_RE.test(dateStr)) {
    throw new Error(`Invalid ${label} "${dateStr}": expected YYYY-MM-DD`);
  }
  const [y, m, d] = dateStr.split("-").map(Number) as [number, number, number];
  const parsed = new Date(Date.UTC(y, m - 1, d));
  if (parsed.getUTCFullYear() !== y || parsed.getUTCMonth() !== m - 1 || parsed.getUTCDate() !== d) {
    throw new Error(`Invalid ${label} "${dateStr}": not a valid calendar date`);
  }
};

/** Reject journal writes dated on or before the entity's closed period boundary. */
export function assertPeriodOpen(entryDate: string, closedThrough?: string | null): void {
  assertValidIsoDate(entryDate, "entry date");
  if (closedThrough !== undefined && closedThrough !== null && closedThrough !== "") {
    assertValidIsoDate(closedThrough, "closedThrough date");
    if (entryDate <= closedThrough) {
      throw new Error(`Period is closed through ${closedThrough}: cannot post entry dated ${entryDate}`);
    }
  }
}

/**
 * Enforce double-entry conservation per currency:
 *   - at least 2 postings
 *   - non-empty accountId and currency
 *   - every amountMinor is a non-zero safe integer
 *   - for every currency c, sum(amountMinor where currency === c) === 0
 */
export function assertBalancedPerCurrency(postings: readonly Posting[]): void {
  if (postings.length < 2) {
    throw new Error(`Journal entry must have at least 2 postings, got ${postings.length}`);
  }
  const sums = new Map<string, number>();
  for (let i = 0; i < postings.length; i++) {
    const p = postings[i]!;
    if (!p.accountId || !p.accountId.trim()) {
      throw new Error(`Posting[${i}] has an empty accountId`);
    }
    const ccy = normCurrency(p.currency);
    if (!Number.isSafeInteger(p.amountMinor) || p.amountMinor === 0) {
      throw new Error(`Posting[${i}] (${p.accountId}, ${ccy}) amountMinor must be a non-zero safe integer, got ${String(p.amountMinor)}`);
    }
    sums.set(ccy, addMinor(sums.get(ccy) ?? 0, p.amountMinor));
  }
  const unbalanced: string[] = [];
  for (const [ccy, sum] of sums) {
    if (sum !== 0) unbalanced.push(`${ccy}=${sum}`);
  }
  if (unbalanced.length > 0) {
    throw new Error(`Journal entry is unbalanced per currency: ${unbalanced.join(", ")}`);
  }
}

export interface BankTransferLegOutInput {
  id?: string;
  entity: string;
  entryDate: string;
  bankAccount: string;
  currency: string;
  /** Total amount debited out of `bankAccount` (positive minor units, including `feeMinor`). */
  grossOutMinor: number;
  /** Explicit bank/wire fee paid from the same outflow (positive minor units; omit or 0 when none). */
  feeMinor?: number;
  feeAccount?: string;
  memo?: string;
  sourceRecordId?: string | null;
  intercompanyRef?: string;
  status?: JournalStatus;
  closedThrough?: string | null;
}

/** Build the sending leg of a bank transfer routed through `clearing:in-transit:<CCY>`. */
export function buildBankTransferLegOut(input: BankTransferLegOutInput): JournalEntry {
  assertPeriodOpen(input.entryDate, input.closedThrough);
  const ccy = normCurrency(input.currency);
  const gross = assertPositiveMinor(input.grossOutMinor, "grossOutMinor");
  const fee = assertNonNegativeMinor(input.feeMinor ?? 0, "feeMinor");
  const netTransit = subMinor(gross, fee);
  if (netTransit <= 0) {
    throw new RangeError(`buildBankTransferLegOut: feeMinor (${fee}) must be strictly less than grossOutMinor (${gross})`);
  }

  const postings: Posting[] = [{ accountId: inTransitAccount(ccy), currency: ccy, amountMinor: netTransit, sourceRecordId: input.sourceRecordId }];
  if (fee > 0) {
    postings.push({ accountId: input.feeAccount ?? "expense:bank-fees", currency: ccy, amountMinor: fee, sourceRecordId: input.sourceRecordId });
  }
  postings.push({ accountId: input.bankAccount, currency: ccy, amountMinor: -gross, sourceRecordId: input.sourceRecordId });

  assertBalancedPerCurrency(postings);
  return {
    id: input.id ?? ulid(),
    entity: input.entity,
    entryDate: input.entryDate,
    kind: "transfer-out",
    status: input.status ?? "posted",
    memo: input.memo ?? `Transfer out ${input.bankAccount}`,
    ...(input.intercompanyRef ? { intercompanyRef: input.intercompanyRef } : {}),
    postings,
  };
}

export interface BankTransferLegInInput {
  id?: string;
  entity: string;
  entryDate: string;
  bankAccount: string;
  currency: string;
  /** Positive amount landing in `bankAccount` (minor units). */
  amountMinor: number;
  memo?: string;
  sourceRecordId?: string | null;
  intercompanyRef?: string;
  status?: JournalStatus;
  closedThrough?: string | null;
}

/** Build the receiving leg of a bank transfer clearing `clearing:in-transit:<CCY>`. */
export function buildBankTransferLegIn(input: BankTransferLegInInput): JournalEntry {
  assertPeriodOpen(input.entryDate, input.closedThrough);
  const ccy = normCurrency(input.currency);
  const amt = assertPositiveMinor(input.amountMinor, "amountMinor");

  const postings: Posting[] = [
    { accountId: input.bankAccount, currency: ccy, amountMinor: amt, sourceRecordId: input.sourceRecordId },
    { accountId: inTransitAccount(ccy), currency: ccy, amountMinor: -amt, sourceRecordId: input.sourceRecordId },
  ];

  assertBalancedPerCurrency(postings);
  return {
    id: input.id ?? ulid(),
    entity: input.entity,
    entryDate: input.entryDate,
    kind: "transfer-in",
    status: input.status ?? "posted",
    memo: input.memo ?? `Transfer in ${input.bankAccount}`,
    ...(input.intercompanyRef ? { intercompanyRef: input.intercompanyRef } : {}),
    postings,
  };
}

export interface SelingerFxEntryInput {
  id?: string;
  entity: string;
  entryDate: string;
  sourceAccount: string;
  destAccount: string;
  /** Gross amount withdrawn from `sourceAccount` in `sentCurrency` (positive minor units, including `feeMinor`). */
  sentGrossMinor: number;
  sentCurrency: string;
  /** Explicit conversion fee in `sentCurrency` (positive minor units; omit or 0 when none). */
  feeMinor?: number;
  feeAccount?: string;
  /** Exact amount received in `destAccount` in `receivedCurrency` (positive minor units). */
  receivedMinor: number;
  receivedCurrency: string;
  memo?: string;
  sourceRecordId?: string | null;
  intercompanyRef?: string;
  status?: JournalStatus;
  closedThrough?: string | null;
}

/**
 * Build an exact multi-currency FX conversion entry using Selinger currency trading accounts
 * (`equity:trading:<srcCcy>` and `equity:trading:<dstCcy>`), conserving both currencies independently
 * with zero guessed FX rate.
 */
export function buildSelingerFxEntry(input: SelingerFxEntryInput): JournalEntry {
  assertPeriodOpen(input.entryDate, input.closedThrough);
  const srcCcy = normCurrency(input.sentCurrency);
  const dstCcy = normCurrency(input.receivedCurrency);
  if (srcCcy === dstCcy) {
    throw new Error(`buildSelingerFxEntry requires two distinct currencies, got ${srcCcy} -> ${dstCcy}`);
  }
  const sentGross = assertPositiveMinor(input.sentGrossMinor, "sentGrossMinor");
  const fee = assertNonNegativeMinor(input.feeMinor ?? 0, "feeMinor");
  const sentNet = subMinor(sentGross, fee);
  if (sentNet <= 0) {
    throw new RangeError(`buildSelingerFxEntry: feeMinor (${fee}) must be strictly less than sentGrossMinor (${sentGross})`);
  }
  const received = assertPositiveMinor(input.receivedMinor, "receivedMinor");

  const postings: Posting[] = [];
  if (fee > 0) {
    postings.push({ accountId: input.feeAccount ?? "expense:bank-fees", currency: srcCcy, amountMinor: fee, sourceRecordId: input.sourceRecordId });
  }
  postings.push(
    { accountId: tradingAccount(srcCcy), currency: srcCcy, amountMinor: sentNet, sourceRecordId: input.sourceRecordId },
    { accountId: input.sourceAccount, currency: srcCcy, amountMinor: -sentGross, sourceRecordId: input.sourceRecordId },
    { accountId: input.destAccount, currency: dstCcy, amountMinor: received, sourceRecordId: input.sourceRecordId },
    { accountId: tradingAccount(dstCcy), currency: dstCcy, amountMinor: -received, sourceRecordId: input.sourceRecordId },
  );

  assertBalancedPerCurrency(postings);
  return {
    id: input.id ?? ulid(),
    entity: input.entity,
    entryDate: input.entryDate,
    kind: "fx",
    status: input.status ?? "posted",
    memo: input.memo ?? `FX ${srcCcy} -> ${dstCcy}`,
    ...(input.intercompanyRef ? { intercompanyRef: input.intercompanyRef } : {}),
    postings,
  };
}

export interface BenchmarkFxSpreadInput {
  /** Net converted principal leaving the source currency (minor units). */
  sentNetMinor: number;
  sentCurrency: string;
  /** Actual principal received in the destination currency (minor units). */
  receivedMinor: number;
  receivedCurrency: string;
  /** Benchmark FX rate expressed as units of `receivedCurrency` per 1 unit of `sentCurrency`. */
  benchmarkRate: number;
}

/**
 * Signed benchmark FX spread in `receivedCurrency` minor units:
 *   `expectedAtBenchmark - actualReceived`
 * Positive = spread cost vs. benchmark; negative = FX gain vs. benchmark.
 * Reporting metric only — NEVER clamped to 0 and NEVER booked as a fee.
 */
export function benchmarkFxSpreadMinor(input: BenchmarkFxSpreadInput): number {
  assertNonNegativeMinor(input.sentNetMinor, "sentNetMinor");
  assertNonNegativeMinor(input.receivedMinor, "receivedMinor");
  if (!Number.isFinite(input.benchmarkRate) || input.benchmarkRate <= 0) {
    throw new RangeError(`benchmarkFxSpreadMinor: benchmarkRate must be positive finite number, got ${String(input.benchmarkRate)}`);
  }
  const srcCcy = normCurrency(input.sentCurrency);
  const dstCcy = normCurrency(input.receivedCurrency);
  const { digits: rateDigits, fracLen: rateFracLen } = parseDecimal(input.benchmarkRate);
  const shift = currencyDecimals(dstCcy) - currencyDecimals(srcCcy) - rateFracLen;
  const expectedBig = scaleHalfAwayFromZero(BigInt(input.sentNetMinor) * rateDigits, shift);
  if (expectedBig > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new RangeError(`benchmarkFxSpreadMinor: expected amount overflows safe integer minor units`);
  }
  return subMinor(Number(expectedBig), input.receivedMinor);
}

export interface IntercompanyTransferPairInput {
  intercompanyRef?: string;
  entryDate: string;
  usEntity?: string;
  ilEntity?: string;
  usCashAccount: string;
  ilCashAccount: string;
  usAmountMinor: number;
  usCurrency?: string;
  ilAmountMinor: number;
  ilCurrency?: string;
  usDrawAccount?: string;
  ilContributionAccount?: string;
  usId?: string;
  ilId?: string;
  usEntryDate?: string;
  ilEntryDate?: string;
  memo?: string;
  closedThroughUs?: string | null;
  closedThroughIl?: string | null;
}

export interface IntercompanyTransferPair {
  readonly intercompanyRef: string;
  readonly usEntry: JournalEntry;
  readonly ilEntry: JournalEntry;
}

/**
 * Build the linked US SMLLC -> IL Osek Zair intercompany equity pair (IRC §6038A / Form 5472):
 *   - US entity: `Dr equity:owner-draw:5472 / Cr usCashAccount`
 *   - IL entity: `Dr ilCashAccount / Cr equity:owner-contribution:from-us-llc`
 * Both entries share the same `intercompanyRef` so consolidation eliminates the equity pair cleanly.
 */
export function buildIntercompanyTransferPair(input: IntercompanyTransferPairInput): IntercompanyTransferPair {
  const ref = input.intercompanyRef ?? `ic-${ulid()}`;
  const usDate = input.usEntryDate ?? input.entryDate;
  const ilDate = input.ilEntryDate ?? input.entryDate;
  assertPeriodOpen(usDate, input.closedThroughUs);
  assertPeriodOpen(ilDate, input.closedThroughIl);

  const usCcy = normCurrency(input.usCurrency ?? "USD");
  const ilCcy = normCurrency(input.ilCurrency ?? "ILS");
  const usAmt = assertPositiveMinor(input.usAmountMinor, "usAmountMinor");
  const ilAmt = assertPositiveMinor(input.ilAmountMinor, "ilAmountMinor");
  const usDraw = input.usDrawAccount ?? "equity:owner-draw:5472";
  const ilContrib = input.ilContributionAccount ?? "equity:owner-contribution:from-us-llc";
  const memo = input.memo ?? `Intercompany transfer ${ref}`;

  const usPostings: Posting[] = [
    { accountId: usDraw, currency: usCcy, amountMinor: usAmt },
    { accountId: input.usCashAccount, currency: usCcy, amountMinor: -usAmt },
  ];
  const ilPostings: Posting[] = [
    { accountId: input.ilCashAccount, currency: ilCcy, amountMinor: ilAmt },
    { accountId: ilContrib, currency: ilCcy, amountMinor: -ilAmt },
  ];

  assertBalancedPerCurrency(usPostings);
  assertBalancedPerCurrency(ilPostings);

  return {
    intercompanyRef: ref,
    usEntry: {
      id: input.usId ?? ulid(),
      entity: input.usEntity ?? "us-llc",
      entryDate: usDate,
      kind: "intercompany-draw",
      status: "posted",
      memo,
      intercompanyRef: ref,
      postings: usPostings,
    },
    ilEntry: {
      id: input.ilId ?? ulid(),
      entity: input.ilEntity ?? "il-osek",
      entryDate: ilDate,
      kind: "intercompany-contribution",
      status: "posted",
      memo,
      intercompanyRef: ref,
      postings: ilPostings,
    },
  };
}

export interface IntercompanyEliminationResult {
  readonly consolidatedEntries: readonly JournalEntry[];
  readonly eliminatedRefs: readonly string[];
  readonly unmatchedRefs: readonly string[];
}

const IC_EQUITY_PREFIXES = ["equity:owner-draw", "equity:owner-contribution", "equity:intercompany"] as const;
const isIntercompanyEquity = (accountId: string): boolean => IC_EQUITY_PREFIXES.some((prefix) => accountId === prefix || accountId.startsWith(`${prefix}:`));

/**
 * Eliminate matching `intercompanyRef` equity pairs across entities for consolidated reporting while
 * preserving all cash and `clearing:in-transit:*` postings. Unmatched refs (e.g. Dec 31 -> Jan 2
 * cash in transit across a close boundary, or pairs where only one side was reversed) are preserved
 * untouched and reported in `unmatchedRefs`.
 */
export function eliminateIntercompany(entries: readonly JournalEntry[]): IntercompanyEliminationResult {
  const passthrough: JournalEntry[] = [];
  const groups = new Map<string, JournalEntry[]>();

  for (const e of entries) {
    if (e.status === "draft") continue;
    if (!e.intercompanyRef) {
      passthrough.push(e);
      continue;
    }
    const list = groups.get(e.intercompanyRef);
    if (list) list.push(e);
    else groups.set(e.intercompanyRef, [e]);
  }

  const consolidatedEntries: JournalEntry[] = [...passthrough];
  const eliminatedRefs: string[] = [];
  const unmatchedRefs: string[] = [];

  for (const [ref, group] of groups) {
    // Compute net intercompany equity per entity and per currency so reversed sides netting to 0 do not count as active counterparties.
    const entityEqByCcy = new Map<string, Map<string, number>>();

    for (const e of group) {
      for (const p of e.postings) {
        if (!isIntercompanyEquity(p.accountId)) continue;
        const ccy = normCurrency(p.currency);
        let ccyMap = entityEqByCcy.get(e.entity);
        if (!ccyMap) {
          ccyMap = new Map<string, number>();
          entityEqByCcy.set(e.entity, ccyMap);
        }
        ccyMap.set(ccy, addMinor(ccyMap.get(ccy) ?? 0, p.amountMinor));
      }
    }

    const activeEntities = new Set<string>();
    const eqByCurrency = new Map<string, number>();
    let hasPositiveEq = false;
    let hasNegativeEq = false;

    for (const [entity, ccyMap] of entityEqByCcy) {
      let entityHasNonZero = false;
      for (const [ccy, net] of ccyMap) {
        if (net === 0) continue;
        entityHasNonZero = true;
        eqByCurrency.set(ccy, addMinor(eqByCurrency.get(ccy) ?? 0, net));
        if (net > 0) hasPositiveEq = true;
        if (net < 0) hasNegativeEq = true;
      }
      if (entityHasNonZero) activeEntities.add(entity);
    }

    if (activeEntities.size < 2 || !hasPositiveEq || !hasNegativeEq) {
      unmatchedRefs.push(ref);
      consolidatedEntries.push(...group);
      continue;
    }

    // Same-currency pairs must cancel strictly to zero before elimination.
    if (eqByCurrency.size === 1) {
      const [ccy, net] = [...eqByCurrency.entries()][0]!;
      if (net !== 0) {
        throw new Error(`Intercompany ref "${ref}" in ${ccy} does not cancel to zero: residual=${net}`);
      }
    }

    // Retain all non-IC-equity postings (cash, clearing:in-transit, fees, regular equity) and drop matched IC equity postings.
    const keptPostings: Posting[] = [];
    const residualByCcy = new Map<string, number>();
    for (const e of group) {
      for (const p of e.postings) {
        if (isIntercompanyEquity(p.accountId)) continue;
        const ccy = normCurrency(p.currency);
        keptPostings.push({ ...p, currency: ccy });
        residualByCcy.set(ccy, addMinor(residualByCcy.get(ccy) ?? 0, p.amountMinor));
      }
    }

    // Pure equity-to-equity intercompany pairs eliminate completely without creating an empty journal entry.
    if (keptPostings.length === 0) {
      eliminatedRefs.push(ref);
      continue;
    }

    // Cross-currency consolidated entries bridge remaining leg totals via Selinger trading accounts.
    for (const [ccy, residual] of residualByCcy) {
      if (residual !== 0) {
        keptPostings.push({ accountId: tradingAccount(ccy), currency: ccy, amountMinor: -residual });
      }
    }

    assertBalancedPerCurrency(keptPostings);
    const latestDate = group.reduce((max, e) => (e.entryDate > max ? e.entryDate : max), group[0]!.entryDate);
    consolidatedEntries.push({
      id: `elim-${ref}`,
      entity: "_consolidated",
      entryDate: latestDate,
      kind: "intercompany-eliminated",
      status: "posted",
      memo: `Consolidated intercompany ${ref}`,
      intercompanyRef: ref,
      postings: keptPostings,
    });
    eliminatedRefs.push(ref);
  }

  return { consolidatedEntries, eliminatedRefs, unmatchedRefs };
}

/** Build an immutable posted reversal entry that negates every posting of a posted entry. */
export function buildReversalEntry(
  entry: JournalEntry,
  reversalDate: string,
  memo?: string,
  opts?: { id?: string; closedThrough?: string | null },
): JournalEntry {
  if (entry.status === "draft") {
    throw new Error(`Cannot reverse draft journal entry "${entry.id}"`);
  }
  if (entry.status === "reversed") {
    throw new Error(`Journal entry "${entry.id}" is already reversed`);
  }
  assertPeriodOpen(reversalDate, opts?.closedThrough);

  const postings: Posting[] = entry.postings.map((p) => ({
    ...p,
    currency: normCurrency(p.currency),
    amountMinor: -p.amountMinor + 0,
  }));
  assertBalancedPerCurrency(postings);

  return {
    id: opts?.id ?? ulid(),
    entity: entry.entity,
    entryDate: reversalDate,
    kind: "reversal",
    status: "posted",
    memo: memo ?? `Reversal of ${entry.id}: ${entry.memo}`,
    reversesId: entry.id,
    ...(entry.intercompanyRef ? { intercompanyRef: entry.intercompanyRef } : {}),
    postings,
  };
}

export interface OpeningBalanceLine {
  readonly accountId: string;
  readonly currency: string;
  /** Debit-positive for assets, credit-negative for liabilities. */
  readonly amountMinor: number;
  readonly memo?: string;
}

export interface OpeningBalanceEntryInput {
  id?: string;
  entity: string;
  entryDate: string;
  lines: readonly OpeningBalanceLine[];
  openingEquityAccount?: string;
  memo?: string;
  closedThrough?: string | null;
}

/** Build an opening-balance journal entry offsetting each currency against `equity:opening-balances`. */
export function buildOpeningBalanceEntry(input: OpeningBalanceEntryInput): JournalEntry {
  assertPeriodOpen(input.entryDate, input.closedThrough);
  if (input.lines.length === 0) {
    throw new Error("Opening balance entry requires at least one line");
  }
  const eqAccount = input.openingEquityAccount ?? "equity:opening-balances";
  const postings: Posting[] = [];
  const totals = new Map<string, number>();

  for (const line of input.lines) {
    const ccy = normCurrency(line.currency);
    if (!Number.isSafeInteger(line.amountMinor) || line.amountMinor === 0) {
      throw new Error(`Opening balance line (${line.accountId}, ${ccy}) must be a non-zero safe integer`);
    }
    postings.push({
      accountId: line.accountId,
      currency: ccy,
      amountMinor: line.amountMinor,
      ...(line.memo ? { memo: line.memo } : {}),
    });
    totals.set(ccy, addMinor(totals.get(ccy) ?? 0, line.amountMinor));
  }

  for (const [ccy, total] of totals) {
    if (total !== 0) {
      postings.push({ accountId: eqAccount, currency: ccy, amountMinor: -total + 0 });
    }
  }

  assertBalancedPerCurrency(postings);
  return {
    id: input.id ?? ulid(),
    entity: input.entity,
    entryDate: input.entryDate,
    kind: "opening-balance",
    status: "posted",
    memo: input.memo ?? `Opening balances as of ${input.entryDate}`,
    postings,
  };
}

export interface ReconciliationResult {
  readonly expectedClosingMinor: number;
  readonly statementClosingMinor: number;
  readonly deltaMinor: number;
  readonly reconciled: boolean;
}

/** Exact per-account, per-currency statement reconciliation invariant in minor units. */
export function reconcileAccountMinor(openingMinor: number, clearedPostingsMinor: readonly number[], statementClosingMinor: number): ReconciliationResult {
  const expectedClosingMinor = addMinor(openingMinor, sumMinor(clearedPostingsMinor));
  const deltaMinor = subMinor(statementClosingMinor, expectedClosingMinor);
  return {
    expectedClosingMinor,
    statementClosingMinor: subMinor(statementClosingMinor, 0),
    deltaMinor,
    reconciled: deltaMinor === 0,
  };
}

export interface CurrencyTrialBalance {
  readonly currency: string;
  /** Debit-positive net balances keyed by `accountId`. */
  readonly accounts: Readonly<Record<string, number>>;
  /** Debit-positive sum of asset accounts. */
  readonly assets: number;
  /** Credit-positive magnitude of liability accounts (`-sum(liability postings)`). */
  readonly liabilities: number;
  /** Credit-positive magnitude of non-trading equity accounts (`-sum(equity postings excluding equity:trading:*)`). */
  readonly equity: number;
  /** Credit-positive magnitude of `equity:trading:*` accounts (`-sum(trading postings)`). */
  readonly trading: number;
  /** Credit-positive magnitude of revenue accounts (`-sum(revenue postings)`). */
  readonly revenue: number;
  /** Debit-positive sum of expense accounts. */
  readonly expenses: number;
  /** Raw sum across every posting in this currency (must be 0). */
  readonly sumAll: number;
  /** `(assets - liabilities) - (equity + (revenue - expenses) + trading)` (must be 0). */
  readonly equationDelta: number;
  readonly balanced: boolean;
}

export interface TrialBalanceReport {
  readonly byCurrency: Readonly<Record<string, CurrencyTrialBalance>>;
  readonly allBalanced: boolean;
}

/**
 * Compute per-currency trial balance over posted entries (and entries later flagged `reversed`, paired with
 * their posted reversing entry so both cancel cleanly). Draft entries are excluded.
 * Verifies `sumAll === 0` and `Assets - Liabilities === Equity + (Revenue - Expenses) + Trading`.
 */
export function trialBalancePerCurrency(entries: readonly JournalEntry[], accountKindOf: (accountId: string) => AccountKind): TrialBalanceReport {
  const balancesByCcy = new Map<string, Map<string, number>>();

  for (const entry of entries) {
    if (entry.status === "draft") continue;
    assertBalancedPerCurrency(entry.postings);
    for (const p of entry.postings) {
      const ccy = normCurrency(p.currency);
      let acctMap = balancesByCcy.get(ccy);
      if (!acctMap) {
        acctMap = new Map<string, number>();
        balancesByCcy.set(ccy, acctMap);
      }
      acctMap.set(p.accountId, addMinor(acctMap.get(p.accountId) ?? 0, p.amountMinor));
    }
  }

  const byCurrency: Record<string, CurrencyTrialBalance> = {};
  let allBalanced = true;

  for (const ccy of [...balancesByCcy.keys()].sort()) {
    const acctMap = balancesByCcy.get(ccy)!;
    const accounts: Record<string, number> = {};
    let assets = 0;
    let rawLiabilities = 0;
    let rawEquity = 0;
    let rawTrading = 0;
    let rawRevenue = 0;
    let expenses = 0;
    let sumAll = 0;

    for (const acctId of [...acctMap.keys()].sort()) {
      const bal = acctMap.get(acctId)!;
      accounts[acctId] = bal;
      sumAll = addMinor(sumAll, bal);
      const kind = accountKindOf(acctId);
      if (kind === "asset") assets = addMinor(assets, bal);
      else if (kind === "liability") rawLiabilities = addMinor(rawLiabilities, bal);
      else if (kind === "equity") {
        if (acctId.startsWith("equity:trading:")) rawTrading = addMinor(rawTrading, bal);
        else rawEquity = addMinor(rawEquity, bal);
      } else if (kind === "revenue") rawRevenue = addMinor(rawRevenue, bal);
      else if (kind === "expense") expenses = addMinor(expenses, bal);
    }

    const liabilities = -rawLiabilities + 0;
    const equity = -rawEquity + 0;
    const trading = -rawTrading + 0;
    const revenue = -rawRevenue + 0;
    const equationDelta = subMinor(subMinor(assets, liabilities), addMinor(addMinor(equity, subMinor(revenue, expenses)), trading));
    const balanced = sumAll === 0 && equationDelta === 0;
    if (!balanced) allBalanced = false;

    byCurrency[ccy] = { currency: ccy, accounts, assets, liabilities, equity, trading, revenue, expenses, sumAll, equationDelta, balanced };
  }

  return { byCurrency, allBalanced };
}
