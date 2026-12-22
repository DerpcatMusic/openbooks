import { describe, expect, it, vi } from "vite-plus/test";
import { addMinor, createMonotonicUlid, currencyDecimals, currencyScale, fromMinor, round2, subMinor, sumMinor, todayIso, toMinor, ulid } from "./money.ts";

describe("currencyDecimals / currencyScale", () => {
  it("supports ISO 4217 0-decimal, 3-decimal, 8-decimal crypto, and default 2-decimal currencies", () => {
    for (const c of ["JPY", "KRW", "VND", "CLP", "ISK", "UGX", "RWF", "BIF", "XAF", "SATS"]) {
      expect(currencyDecimals(c)).toBe(0);
      expect(currencyScale(c)).toBe(1);
    }
    for (const c of ["BHD", "IQD", "JOD", "KWD", "LYD", "OMR", "TND"]) {
      expect(currencyDecimals(c)).toBe(3);
      expect(currencyScale(c)).toBe(1000);
    }
    for (const c of ["BTC", "ETH", "SOL", "USDC", "USDT"]) {
      expect(currencyDecimals(c)).toBe(8);
      expect(currencyScale(c)).toBe(100_000_000);
    }
    for (const c of ["usd", "ILS", "eur", "GBP", "HUF", " usd "]) {
      expect(currencyDecimals(c)).toBe(2);
      expect(currencyScale(c)).toBe(100);
    }
    // Prototype-key safety
    expect(currencyDecimals("constructor")).toBe(2);
    expect(currencyDecimals("toString")).toBe(2);
    expect(currencyDecimals("__proto__")).toBe(2);
  });
});

describe("minor-unit arithmetic", () => {
  it("converts major <-> minor cleanly across scales without -0", () => {
    expect(toMinor(12.34, "USD")).toBe(1234);
    expect(toMinor(15000, "JPY")).toBe(15000);
    expect(toMinor(1.234, "KWD")).toBe(1234);
    expect(toMinor(0.12345678, "BTC")).toBe(12345678);
    expect(Object.is(toMinor(-0.001, "USD"), 0)).toBe(true);

    expect(fromMinor(1234, "USD")).toBe(12.34);
    expect(fromMinor(15000, "JPY")).toBe(15000);
    expect(fromMinor(1234, "KWD")).toBe(1.234);
    expect(fromMinor(12345678, "BTC")).toBe(0.12345678);
    expect(Object.is(fromMinor(0, "USD"), 0)).toBe(true);
  });

  it("uses exact sign-symmetric half-away-from-zero decimal rounding in toMinor", () => {
    expect(toMinor(1.005, "USD")).toBe(101);
    expect(toMinor(-1.005, "USD")).toBe(-101);
    expect(toMinor(35.855, "USD")).toBe(3586);
    expect(toMinor(-35.855, "USD")).toBe(-3586);
    expect(toMinor(0.015, "USD")).toBe(2);
    expect(toMinor(-0.015, "USD")).toBe(-2);
    expect(toMinor(1e-8, "BTC")).toBe(1);
    expect(toMinor(-1e-8, "BTC")).toBe(-1);
    expect(toMinor(5e-9, "BTC")).toBe(1);
    expect(toMinor(-5e-9, "BTC")).toBe(-1);
    expect(Object.is(toMinor(-0.001, "USD"), 0)).toBe(true);
    for (const x of [0.005, 0.015, 1.005, 2.675, 35.855, 100.005]) {
      expect(toMinor(-x, "USD")).toBe(-toMinor(x, "USD"));
    }
  });

  it("throws RangeError on non-finite values, floats, and safe-integer overflow", () => {
    expect(() => toMinor(Number.NaN, "USD")).toThrow(RangeError);
    expect(() => toMinor(Number.POSITIVE_INFINITY, "USD")).toThrow(RangeError);
    expect(() => toMinor(Number.NEGATIVE_INFINITY, "USD")).toThrow(RangeError);
    expect(() => toMinor(1e15, "USD")).toThrow(RangeError);
    expect(() => fromMinor(12.5, "USD")).toThrow(RangeError);
    expect(() => addMinor(Number.MAX_SAFE_INTEGER, 1)).toThrow(RangeError);
    expect(() => subMinor(Number.MIN_SAFE_INTEGER, 1)).toThrow(RangeError);
    expect(() => addMinor(1.5, 2)).toThrow(RangeError);
    expect(() => sumMinor([10, 0.2])).toThrow(RangeError);
  });

  it("adds, subtracts, and sums safe integers exactly", () => {
    expect(addMinor(100, -25)).toBe(75);
    expect(subMinor(100, 100)).toBe(0);
    expect(Object.is(subMinor(-0, 0), 0)).toBe(true);
    expect(sumMinor([])).toBe(0);
    expect(sumMinor([1000, 250, -50, -1200])).toBe(0);
  });
});

describe("round2 and todayIso", () => {
  it("rounds finite values to 2 decimals, maps non-finite to 0, and avoids -0", () => {
    expect(round2(12.345)).toBe(12.35);
    expect(Object.is(round2(-0.001), 0)).toBe(true);
    expect(round2(Number.NaN)).toBe(0);
    expect(round2(Number.POSITIVE_INFINITY)).toBe(0);
  });

  it("formats local ISO dates as YYYY-MM-DD", () => {
    expect(todayIso(new Date(2026, 2, 4, 12, 0, 0))).toBe("2026-03-04");
    expect(todayIso()).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});

describe("ulid", () => {
  it("generates strictly monotonic IDs via createMonotonicUlid and never pins global ulid() on explicit timestamps", () => {
    const gen = createMonotonicUlid();
    const fixedTs = 1_760_000_000_000;
    const ids = Array.from({ length: 1000 }, () => gen(fixedTs));
    for (let i = 0; i < ids.length; i++) {
      expect(ids[i]).toMatch(/^[0-7][0-9A-HJKMNP-TV-Z]{25}$/);
      if (i > 0) {
        expect(ids[i]! > ids[i - 1]!).toBe(true);
      }
    }
    const later = gen(fixedTs + 1);
    expect(later > ids.at(-1)!).toBe(true);

    // Explicit future/past timestamps must never pollute global ulid() clock state
    const futureId = ulid(2_500_000_000_000);
    expect(futureId).toMatch(/^[0-7][0-9A-HJKMNP-TV-Z]{25}$/);
    const live1 = ulid();
    const live2 = ulid();
    expect(live2 > live1).toBe(true);
    expect(live1.slice(0, 10) < futureId.slice(0, 10)).toBe(true);

    // Live-clock tight loop monotonicity
    const burst = Array.from({ length: 200 }, () => ulid());
    for (let i = 1; i < burst.length; i++) {
      expect(burst[i]! > burst[i - 1]!).toBe(true);
    }

    expect(() => ulid(-1)).toThrow(RangeError);
    expect(() => ulid(12.5)).toThrow(RangeError);
    expect(() => ulid(0x1_0000_0000_0000)).toThrow(RangeError);
  });

  it("rejects 80-bit random overflow without corrupting state to zeros", () => {
    const spy = vi.spyOn(crypto, "getRandomValues").mockImplementation((arr) => {
      (arr as Uint8Array).fill(0xff);
      return arr;
    });
    try {
      const gen = createMonotonicUlid();
      const first = gen(1_760_000_000_000);
      expect(first.endsWith("ZZZZZZZZZZZZZZZZ")).toBe(true);
      expect(() => gen(1_760_000_000_000)).toThrow(RangeError);
      // Repeated call in the same ms must still throw overflow rather than emitting 0000000000000000
      expect(() => gen(1_760_000_000_000)).toThrow(RangeError);
    } finally {
      spy.mockRestore();
    }
  });
});
