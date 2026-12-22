import { describe, expect, it } from "vite-plus/test";
import { isCard } from "./reports.ts";

describe("isCard", () => {
  it("recognizes Cal and Israeli/international card accounts without false positives", () => {
    expect(isCard("Cal ••1234")).toBe(true);
    expect(isCard("Visa Cal ••5678")).toBe(true);
    expect(isCard("Max ••9999")).toBe(true);
    expect(isCard("Mercury Credit")).toBe(true);
    expect(isCard("Calendar Fees")).toBe(false);
    expect(isCard("Calculator")).toBe(false);
    expect(isCard("Hapoalim ••1234")).toBe(false);
  });
});
