import type { Txn } from "@openbooks/schema";
import { describe, expect, it } from "vite-plus/test";
import { categorizeQueue, merchantGroups, normalizeMerchant } from "./categorize.ts";

const mkTxn = (overrides: Partial<Txn>): Txn => ({
  id: "t1",
  date: "2026-04-10",
  amount: -50,
  desc: "OpenAI",
  source: "mercury",
  account: "Mercury Credit",
  file: "mercury-sync.json",
  page: 1,
  category: "ask",
  why: "",
  ...overrides,
});

describe("normalizeMerchant", () => {
  it("normalizes noisy card and processor descriptors into clean keys & safe rule patterns", () => {
    const fb = normalizeMerchant("FACEBK *A1B2C3D4E5");
    expect(fb.key).toBe("meta");
    expect(fb.display).toBe("Meta / Facebook");
    expect("FACEBK *A1B2C3D4E5").toContain(fb.rulePattern);

    const paddle = normalizeMerchant("PADDLE.NET* AUDIOPLUGIN");
    expect(paddle.key).toBe("paddle");
    expect("PADDLE.NET* AUDIOPLUGIN").toContain(paddle.rulePattern);

    const gCloud = normalizeMerchant("GOOGLE *CLOUD 99812");
    expect(gCloud.key).toBe("google cloud");
    expect(gCloud.display).toBe("Google CLOUD");

    const sq = normalizeMerchant("SQ *BLUE BOTTLE COFFEE #4421 CA US");
    expect(sq.key).toBe("blue bottle coffee");

    const bit = normalizeMerchant("העברה בביט", undefined, "\u200fדניאל");
    expect(bit.key).toBe("bit:דניאל");
    expect(bit.rulePattern).toBe("bit: דניאל");
  });
});

describe("categorizeQueue", () => {
  it("scores Layer 1 exact normalized merchant history with high confidence (>=85%)", () => {
    const history: Txn[] = [
      mkTxn({ id: "h1", desc: "FACEBK *11111111", category: "expense:advertising", why: "manual" }),
      mkTxn({ id: "h2", desc: "FACEBK *22222222", category: "expense:advertising", why: "rule" }),
      mkTxn({ id: "h3", desc: "METAPAY*33333333", category: "expense:advertising", why: "manual" }),
    ];
    const uncat = mkTxn({ id: "u1", desc: "FACEBK *99999999", amount: -120 });
    const q = categorizeQueue([uncat], [...history, uncat]);
    const s = q.get("u1");
    expect(s).toBeDefined();
    expect(s!.layer).toBe("merchant");
    expect(s!.account).toBe("expense:advertising");
    expect(s!.confidence).toBeGreaterThanOrEqual(90);
    expect(s!.matchCount).toBe(3);
  });

  it("enforces direction safety (inflows cannot receive expense accounts; outflows cannot receive revenue)", () => {
    const history: Txn[] = [
      mkTxn({ id: "h1", desc: "Stripe", amount: 500, category: "revenue:sales", why: "manual" }),
      mkTxn({ id: "h2", desc: "OpenAI", amount: -40, category: "expense:software", why: "manual" }),
    ];
    const outflowStripe = mkTxn({ id: "u1", desc: "Stripe", amount: -25 });
    const inflowOpenAi = mkTxn({ id: "u2", desc: "OpenAI", amount: 40 });
    const q = categorizeQueue([outflowStripe, inflowOpenAi], [...history, outflowStripe, inflowOpenAi]);
    expect(q.get("u1")).toBeUndefined();
    expect(q.get("u2")).toBeUndefined();
  });

  it("falls back to Layer 3 mcat hint when no historical match exists", () => {
    const uncat = mkTxn({ id: "u1", desc: "BrandNewSaaS Corp", mcat: "Software Subscriptions", amount: -19 });
    const q = categorizeQueue([uncat], [uncat]);
    const s = q.get("u1");
    expect(s).toMatchObject({ account: "expense:software", layer: "mcat", confidence: 70 });
  });

  it("clusters uncategorized rows by normalized merchant for 1-click rule creation", () => {
    const rows: Txn[] = [
      mkTxn({ id: "a1", desc: "FACEBK *AA11", amount: -50 }),
      mkTxn({ id: "a2", desc: "FACEBK *BB22", amount: -75 }),
      mkTxn({ id: "a3", desc: "OpenAI", amount: -20, category: "expense:software" }),
    ];
    const groups = merchantGroups(rows);
    expect(groups.size).toBe(1);
    expect(groups.get("meta")).toMatchObject({ count: 2, total: -125, ids: ["a1", "a2"] });
  });
});
