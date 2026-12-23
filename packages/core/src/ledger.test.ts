import { describe, expect, it, test } from "vite-plus/test";
import { isAutoCardPayoff, isCardBill, ledger } from "./ledger.ts";

const mk = (id: string, account: string, amount: number, desc: string, extra: Partial<{ source: string; date: string; kind: string }> = {}) => ({
  id,
  date: extra.date ?? "2026-04-10",
  amount,
  desc,
  source: extra.source ?? "mercury",
  account,
  file: "f.json",
  page: 1,
  ...(extra.kind ? { kind: extra.kind } : {}),
});

describe("ledger card payoff & Israeli issuer detection", () => {
  it("gates isAutoCardPayoff on having a Mercury credit card account in the books", () => {
    const payoff = mk("p1", "Mercury Checking ••1234", -400, "Mercury Credit", { kind: "creditCardPayment" });
    expect(isAutoCardPayoff(payoff, [])).toBe(false);
    expect(isAutoCardPayoff(payoff, ["Max ••5678"])).toBe(false);
    expect(isAutoCardPayoff(payoff, ["Mercury Credit"])).toBe(true);
    // Without a Mercury credit card in the books, ledger() leaves the checking payoff visible as "ask".
    expect(ledger([payoff], {}, []).find((r) => r.id === "p1")?.category).toBe("ask");
    const withCard = [payoff, mk("c1", "Mercury Credit", -400, "AWS")];
    expect(ledger(withCard, {}, []).find((r) => r.id === "p1")).toMatchObject({ category: "transfer:internal", why: "auto-transfer" });
    // internalTransfer (checking <-> savings) still auto-classifies even without a card account.
    const internal = mk("i1", "Mercury Checking ••1234", -100, "Savings transfer", { kind: "internalTransfer" });
    expect(isAutoCardPayoff(internal, [])).toBe(true);
  });

  it("detects standalone Hebrew ויזה and מקס card bills only when the matching card account exists", () => {
    const calBill = mk("b1", "Hapoalim ••1234", -900, "חיוב ויזה חודשי", { source: "scraper:hapoalim" });
    const maxBill = mk("b2", "Hapoalim ••1234", -700, "חיוב מקס 5678", { source: "scraper:hapoalim" });
    const nonMaxWord = mk("b3", "Hapoalim ••1234", -50, "רמיקס", { source: "scraper:hapoalim" });
    expect(isCardBill(calBill, [])).toBe(false);
    expect(isCardBill(calBill, ["Cal ••1234"])).toBe(true);
    expect(isCardBill(maxBill, ["Max ••5678"])).toBe(true);
    expect(isCardBill(nonMaxWord, ["Max ••5678"])).toBe(false);
    // End-to-end through ledger() with "Cal ••1234" entering `cards` via isCard.
    const calCharge = mk("c1", "Cal ••1234", -900, "סופר", { source: "scraper:cal" });
    expect(ledger([calBill, calCharge], {}, []).find((r) => r.id === "b1")).toMatchObject({ category: "transfer:internal", why: "auto-transfer" });
  });

  it("preserves full entity/id keys when checking rejected pairs in autoPairs", () => {
    const rows = [
      mk("o", "Hapoalim", -500, "out", { source: "bank", date: "2026-03-01" }),
      mk("i", "Savings", 500, "in", { source: "bank", date: "2026-03-02" }),
    ];
    // Foreign entity rejection must NOT suppress entity "il"'s pair when extra.entity is known.
    const foreign = ledger(rows, {}, [], [], undefined, {
      entity: "il",
      transfers: { rejected: [{ out: "llc/o", in: "llc/i" }] },
    });
    expect(foreign.every((r) => r.category === "transfer:internal")).toBe(true);
    // Same-entity rejection DOES suppress auto-pairing.
    const same = ledger(rows, {}, [], [], undefined, {
      entity: "il",
      transfers: { rejected: [{ out: "il/o", in: "il/i" }] },
    });
    expect(same.every((r) => r.category === "ask")).toBe(true);
  });
});

test("once the card is in the books its bills are transfers, also under a rule that filed them as one lump", () => {
  const row = (id: string, date: string, account: string, amount: number, desc: string) => ({ id, source: "x", account, date, amount, desc }) as never;
  const bill = row("b1", "2026-05-10", "Bank", -300, "חיוב ישראכרט"),
    old = row("b0", "2026-01-10", "Bank", -200, "חיוב ישראכרט"),
    buys = [row("c1", "2026-04-20", "Isracard ••1111", -120, "Grocer"), row("c2", "2026-05-01", "Isracard ••1111", -180, "Fuel")];
  const rules = [["ישראכרט", "personal:credit-card"]] as never;
  const cats = (rows: never[], overrides = {}) => Object.fromEntries(ledger(rows, overrides, rules).map((t) => [t.id, t.category]));
  expect(cats([old, bill])).toEqual({ b0: "personal:credit-card", b1: "personal:credit-card" });
  // the January bill pays for purchases the card never told us about: it stays spending
  expect(cats([old, ...buys, bill])).toMatchObject({ b0: "personal:credit-card", b1: "transfer:internal" });
  expect(cats([...buys, bill], { b1: "personal:credit-card" })).toMatchObject({ b1: "personal:credit-card" });
});
