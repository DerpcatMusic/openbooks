import { describe, expect, it } from "vite-plus/test";
import { formatPhoneInput, normalizePhone } from "./phone.ts";

describe("phone formatting & normalization", () => {
  it("formats Israeli local and +972 numbers cleanly", () => {
    expect(formatPhoneInput("0501234567")).toBe("050-123-4567");
    expect(formatPhoneInput("+972501234567")).toBe("+972 50-123-4567");
    expect(formatPhoneInput("972501234567")).toBe("+972 50-123-4567");
    expect(formatPhoneInput("050a123")).toBe("050-123");
  });

  it("keeps 00-prefixed international numbers un-truncated", () => {
    expect(formatPhoneInput("00972501234567")).toBe("00972501234567");
    expect(formatPhoneInput("0014155551234")).toBe("0014155551234");
  });

  it("normalizes valid local and international numbers to E.164 and rejects invalid ones", () => {
    expect(normalizePhone("050-123-4567")).toBe("+972501234567");
    expect(normalizePhone("+972 50-123-4567")).toBe("+972501234567");
    expect(normalizePhone("00972501234567")).toBe("+972501234567");
    expect(normalizePhone("001 415 555 1234")).toBe("+14155551234");
    expect(normalizePhone("123")).toBeNull();
    expect(normalizePhone("")).toBeNull();
  });
});
