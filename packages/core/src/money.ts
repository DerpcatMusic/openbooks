// Canonical ISO 4217 / crypto minor-unit arithmetic, rounding, local ISO dates, and monotonic ULIDs.

const CURRENCY_DECIMALS: Readonly<Record<string, number>> = Object.assign(Object.create(null) as Record<string, number>, {
  // Zero-decimal ISO 4217 currencies (HUF is 2 per ISO 4217)
  BIF: 0,
  CLP: 0,
  DJF: 0,
  GNF: 0,
  ISK: 0,
  JPY: 0,
  KMF: 0,
  KRW: 0,
  PYG: 0,
  RWF: 0,
  SATS: 0,
  UGX: 0,
  VND: 0,
  VUV: 0,
  XAF: 0,
  XOF: 0,
  XPF: 0,
  // Three-decimal ISO 4217 currencies
  BHD: 3,
  IQD: 3,
  JOD: 3,
  KWD: 3,
  LYD: 3,
  OMR: 3,
  TND: 3,
  // Eight-decimal crypto / stablecoin units
  BTC: 8,
  ETH: 8,
  SOL: 8,
  USDC: 8,
  USDT: 8,
});

const assertSafeMinor = (value: number, label: string): number => {
  if (!Number.isSafeInteger(value)) {
    throw new RangeError(`${label}: expected safe integer minor units, got ${String(value)}`);
  }
  return value === 0 ? 0 : value;
};

/** Parse a finite non-negative number into exact decimal `{ digits, fracLen }` without float multiplication noise. */
export function parseDecimal(absValue: number): { digits: bigint; fracLen: number } {
  const raw = String(absValue);
  const [mantissa, expStr] = raw.split(/[eE]/) as [string, string | undefined];
  const exp = expStr ? Number(expStr) : 0;
  const dot = mantissa.indexOf(".");
  const digitStr = (dot === -1 ? mantissa : mantissa.slice(0, dot) + mantissa.slice(dot + 1)).replace(/^0+/, "") || "0";
  const mantissaFrac = dot === -1 ? 0 : mantissa.length - dot - 1;
  return { digits: BigInt(digitStr), fracLen: mantissaFrac - exp };
}

/** Scale an exact non-negative decimal integer by `10 ** shift` with half-away-from-zero rounding. */
export function scaleHalfAwayFromZero(digits: bigint, shift: number): bigint {
  if (digits === 0n) return 0n;
  if (shift >= 0) return digits * 10n ** BigInt(shift);
  const divisor = 10n ** BigInt(-shift);
  const quotient = digits / divisor;
  const remainder = digits % divisor;
  return remainder * 2n >= divisor ? quotient + 1n : quotient;
}

/** Minor-unit decimal places for a currency or crypto ticker (defaults to 2). */
export const currencyDecimals = (currency: string): number => CURRENCY_DECIMALS[currency.trim().toUpperCase()] ?? 2;

/** Minor-unit multiplier `10 ** currencyDecimals(currency)` (e.g. JPY -> 1, USD -> 100, KWD -> 1000, BTC -> 1e8). */
export const currencyScale = (currency: string): number => 10 ** currencyDecimals(currency);

/**
 * Convert a major-unit decimal amount into exact safe-integer minor units using sign-symmetric
 * half-away-from-zero decimal rounding (throws RangeError on non-finite or safe-integer overflow).
 */
export function toMinor(amount: number, currency: string): number {
  if (!Number.isFinite(amount)) {
    throw new RangeError(`toMinor: non-finite amount ${String(amount)} (${currency})`);
  }
  if (amount === 0) return 0;
  const decimals = currencyDecimals(currency);
  const { digits, fracLen } = parseDecimal(Math.abs(amount));
  const rounded = scaleHalfAwayFromZero(digits, decimals - fracLen);
  if (rounded > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new RangeError(`toMinor: amount ${String(amount)} ${currency} exceeds safe integer minor units`);
  }
  if (rounded === 0n) return 0;
  return amount < 0 ? -Number(rounded) : Number(rounded);
}

/** Convert exact safe-integer minor units back into a major-unit decimal number. */
export function fromMinor(minor: number, currency: string): number {
  assertSafeMinor(minor, "fromMinor");
  return minor / currencyScale(currency) + 0;
}

/** Checked safe-integer addition for minor units. */
export function addMinor(a: number, b: number): number {
  assertSafeMinor(a, "addMinor(a)");
  assertSafeMinor(b, "addMinor(b)");
  return assertSafeMinor(a + b, "addMinor(result)");
}

/** Checked safe-integer subtraction for minor units. */
export function subMinor(a: number, b: number): number {
  assertSafeMinor(a, "subMinor(a)");
  assertSafeMinor(b, "subMinor(b)");
  return assertSafeMinor(a - b, "subMinor(result)");
}

/** Checked safe-integer summation over a sequence of minor-unit amounts. */
export function sumMinor(xs: readonly number[]): number {
  let total = 0;
  for (const x of xs) total = addMinor(total, x);
  return total;
}

/** Round a finite number to 2 decimal places (non-finite -> 0; never returns -0). */
export const round2 = (n: number): number => Math.round((Number.isFinite(n) ? n : 0) * 100) / 100 + 0;

/** Local calendar date as ISO `YYYY-MM-DD`. */
export const todayIso = (now?: Date): string => (now ?? new Date()).toLocaleDateString("sv");

// Crockford Base32 alphabet (excludes I, L, O, U)
const CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const MAX_ULID_TIME = 0xffff_ffff_ffff; // 48 bits
const RAND_BYTES = 10; // 80 bits

const assertValidUlidTime = (ts: number): void => {
  if (!Number.isInteger(ts) || ts < 0 || ts > MAX_ULID_TIME) {
    throw new RangeError(`ulid: timestamp ${String(ts)} out of 48-bit range [0, ${MAX_ULID_TIME}]`);
  }
};

const nextIncrementedBytes = (bytes: Uint8Array<ArrayBuffer>): Uint8Array<ArrayBuffer> => {
  let hasRoom = false;
  for (let i = 0; i < bytes.length; i++) {
    if ((bytes[i] ?? 0) < 0xff) {
      hasRoom = true;
      break;
    }
  }
  if (!hasRoom) {
    throw new RangeError("ulid: 80-bit random component overflow within the same millisecond");
  }
  const next = bytes.slice();
  for (let i = next.length - 1; i >= 0; i--) {
    const val = (next[i] ?? 0) + 1;
    if (val <= 0xff) {
      next[i] = val;
      return next;
    }
    next[i] = 0;
  }
  return next;
};

const encodeBase32 = (value: bigint, length: number): string => {
  const out = Array.from<string>({ length });
  let v = value;
  for (let i = length - 1; i >= 0; i--) {
    out[i] = CROCKFORD[Number(v & 31n)]!;
    v >>= 5n;
  }
  return out.join("");
};

const formatUlid = (ts: number, randBytes: Uint8Array): string => {
  let rand = 0n;
  for (let i = 0; i < RAND_BYTES; i++) {
    rand = (rand << 8n) | BigInt(randBytes[i] ?? 0);
  }
  return encodeBase32(BigInt(ts), 10) + encodeBase32(rand, 16);
};

/**
 * Create an isolated monotonic ULID generator with its own timestamp/random state.
 * Safe for deterministic tests and overflow checks without polluting global `ulid()` state.
 */
export function createMonotonicUlid(): (nowMs?: number) => string {
  let lastTime = -1;
  let lastRand = new Uint8Array(RAND_BYTES);

  return (nowMs?: number): string => {
    const ts = nowMs === undefined ? Math.max(Date.now(), lastTime) : nowMs;
    assertValidUlidTime(ts);
    if (ts === lastTime) {
      lastRand = nextIncrementedBytes(lastRand);
    } else {
      const fresh = new Uint8Array(RAND_BYTES);
      crypto.getRandomValues(fresh);
      lastRand = fresh;
      lastTime = ts;
    }
    return formatUlid(ts, lastRand);
  };
}

const defaultUlid = createMonotonicUlid();

/**
 * Generate a 26-character lexicographically sortable Crockford Base32 ULID.
 * - Live clock calls (`ulid()`): strictly monotonic using isolated global clock state.
 * - Explicit timestamp calls (`ulid(nowMs)`): stateless random bits so global clock state is never polluted.
 */
export function ulid(nowMs?: number): string {
  if (nowMs === undefined) return defaultUlid();
  assertValidUlidTime(nowMs);
  const rand = new Uint8Array(RAND_BYTES);
  crypto.getRandomValues(rand);
  return formatUlid(nowMs, rand);
}
