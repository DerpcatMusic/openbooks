import type { Txn } from "@openbooks/schema";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { uid } from "../uid.ts";
import {
  DEFAULT_ACCOUNT_TO_MERCURY_CATEGORY,
  MERCURY_WRITE_SCOPE_MESSAGE,
  MercuryCategoryError,
  accountToMercuryCategory,
  buildMercuryCategoryPlan,
  createMercuryCategory,
  executeMercuryCategoryPush,
  fetchMercuryCategories,
  humanizeAccountCategory,
  planMercuryCategoryPull,
  setMercuryTransactionCategoriesBulk,
  updateMercuryTransaction,
  type MercuryCategory,
} from "./mercury-categories.ts";

afterEach(() => {
  vi.unstubAllGlobals();
});

const mkTxn = (overrides: Partial<Txn>): Txn => ({
  id: "abc123456789",
  date: "2025-03-01",
  amount: -50,
  desc: "OpenAI",
  source: "mercury",
  account: "Mercury Credit",
  file: "mercury-sync.json",
  page: 1,
  category: "cogs:ai-models",
  why: "manual",
  ...overrides,
});

const mercuryUid = (date: string, amount: number, desc: string, id: string, amountStr?: string) =>
  uid({ date, amount, desc, source: "mercury", account: "Mercury", file: "", page: 1, key: id }, amountStr);

describe("Mercury categories API client", () => {
  it("cursor-paginates GET /categories?limit=1000 with start_after", async () => {
    const urls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init: RequestInit) => {
        urls.push(input);
        expect(init.redirect).toBe("error");
        expect((init.headers as Record<string, string>).Authorization).toBe("Bearer tok-test");
        const u = new URL(input);
        if (!u.searchParams.get("start_after")) {
          return new Response(
            JSON.stringify({
              categories: [{ id: "c1", name: "Software", visibleForCardSpend: true }],
              page: { nextPage: "c1" },
            }),
            { status: 200 },
          );
        }
        return new Response(
          JSON.stringify({
            categories: [{ id: "c2", name: "AI Models & APIs", visibleForOther: true }],
            page: { nextPage: null },
          }),
          { status: 200 },
        );
      }),
    );

    const cats = await fetchMercuryCategories("tok-test");
    expect(cats).toEqual([
      { id: "c1", name: "Software", visibleForCardSpend: true },
      { id: "c2", name: "AI Models & APIs", visibleForOther: true },
    ]);
    expect(urls[0]).toContain("/api/v1/categories?limit=1000");
    expect(urls[1]).toContain("start_after=c1");
  });

  it("retries 429 using Retry-After header and reports 401/403 clearly", async () => {
    let calls = 0;
    const sleeps: number[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        calls++;
        if (calls === 1) return new Response("{}", { status: 429, headers: { "Retry-After": "1" } });
        return new Response(JSON.stringify({ categories: [{ id: "c1", name: "Software" }] }), { status: 200 });
      }),
    );

    const cats = await fetchMercuryCategories("tok-test", {
      sleep: async (ms) => void sleeps.push(ms),
      jitter: () => 0,
    });
    expect(calls).toBe(2);
    expect(sleeps).toEqual([1000]);
    expect(cats).toHaveLength(1);

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("{}", { status: 403 })),
    );
    await expect(fetchMercuryCategories("tok-test")).rejects.toThrow(/read categories/i);
    await expect(createMercuryCategory("tok-test", { name: "Test" })).rejects.toMatchObject({
      status: 403,
      needsWriteToken: true,
      message: MERCURY_WRITE_SCOPE_MESSAGE,
    });
    await expect(updateMercuryTransaction("tok-test", "tx-1", { categoryId: "c1" })).rejects.toMatchObject({
      status: 403,
      needsWriteToken: true,
      message: MERCURY_WRITE_SCOPE_MESSAGE,
    });

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("{}", { status: 401 })),
    );
    await expect(fetchMercuryCategories("tok-test")).rejects.toThrow(/401/);
  });

  it("defaults visibility booleans to true on createMercuryCategory", async () => {
    let sentBody: unknown;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init: RequestInit) => {
        expect(init.method).toBe("POST");
        expect(input).toContain("/api/v1/categories");
        sentBody = JSON.parse(String(init.body));
        return new Response(
          JSON.stringify({
            id: "new-cat-1",
            name: "AI Models & APIs",
            visibleForCardSpend: true,
            visibleForOther: true,
            visibleForReimbursements: true,
          }),
          { status: 200 },
        );
      }),
    );

    const created = await createMercuryCategory("tok-test", { name: "  AI Models & APIs  " });
    expect(sentBody).toEqual({
      name: "AI Models & APIs",
      visibleForCardSpend: true,
      visibleForOther: true,
      visibleForReimbursements: true,
    });
    expect(created.id).toBe("new-cat-1");
  });

  it("PATCHes transaction metadata with URL-encoded transactionId and omits undefined fields", async () => {
    const calls: { url: string; method?: string; body: unknown }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init: RequestInit) => {
        calls.push({ url: input, method: init.method, body: JSON.parse(String(init.body)) });
        return new Response(JSON.stringify({ id: "tx/1" }), { status: 200 });
      }),
    );

    await updateMercuryTransaction("tok-test", "tx/1", { categoryId: "cat-1" });
    await updateMercuryTransaction("tok-test", "tx-2", { categoryId: null, note: "expense:software" });
    expect(calls[0]).toEqual({
      url: "https://api.mercury.com/api/v1/transaction/tx%2F1",
      method: "PATCH",
      body: { categoryId: "cat-1" },
    });
    expect(calls[1]?.body).toEqual({ categoryId: null, note: "expense:software" });
  });
});

describe("DEFAULT_ACCOUNT_TO_MERCURY_CATEGORY & humanizer", () => {
  it("contains expected defaults and humanizes custom accounts", () => {
    expect(DEFAULT_ACCOUNT_TO_MERCURY_CATEGORY["cogs:ai-models"]).toBe("AI Models & APIs");
    expect(DEFAULT_ACCOUNT_TO_MERCURY_CATEGORY["revenue:plugin-sales"]).toBe("Plugin Sales");
    expect(humanizeAccountCategory("expense:cloud-storage_pro")).toBe("Cloud Storage Pro");
    expect(accountToMercuryCategory("expense:software", { "expense:software": "SaaS Tools" })).toBe("SaaS Tools");
    expect(accountToMercuryCategory("expense:team-offsites")).toBe("Team Offsites");
  });
});

describe("buildMercuryCategoryPlan, executeMercuryCategoryPush, planMercuryCategoryPull", () => {
  const existingCats: MercuryCategory[] = [
    { id: "cat-soft", name: "Software" },
    { id: "cat-host", name: "Cloud & Hosting" },
  ];

  const mercuryTxns = [
    {
      id: "11111111-1111-4111-8111-111111111111",
      amount: -50,
      postedAt: "2025-03-01T10:00:00Z",
      status: "sent",
      counterpartyName: "OpenAI",
      dashboardLink: "https://app.mercury.com/transactions/11111111-1111-4111-8111-111111111111",
      categoryData: null,
      note: "",
    },
    {
      id: "22222222-2222-4222-8222-222222222222",
      amount: -120,
      postedAt: "2025-03-02T10:00:00Z",
      status: "sent",
      counterpartyName: "AWS",
      categoryData: { id: "cat-host", name: "Cloud & Hosting" },
      note: "",
    },
    {
      id: "33333333-3333-4333-8333-333333333333",
      amount: -20,
      postedAt: "2025-03-03T10:00:00Z",
      status: "sent",
      counterpartyName: "Figma",
      categoryData: null,
    },
    {
      id: "44444444-4444-4444-8444-444444444444",
      amount: -99,
      postedAt: "2025-03-04T10:00:00Z",
      status: "pending",
      counterpartyName: "Pending Vendor",
    },
    {
      id: "55555555-5555-4555-8555-555555555555",
      amount: -30,
      postedAt: "2025-03-05T10:00:00Z",
      status: "sent",
      counterpartyName: "New Tool",
      categoryData: { id: "cat-soft", name: "Software" },
    },
  ];

  it("diffs push plan using link.url and uid fallback, skipping ask/pending/non-mercury", () => {
    const txns: Txn[] = [
      mkTxn({
        id: "ledger-url-1",
        link: { url: "https://app.mercury.com/transactions/11111111-1111-4111-8111-111111111111" },
        category: "cogs:ai-models",
      }),
      mkTxn({
        id: mercuryUid("2025-03-02", -120, "AWS", "22222222-2222-4222-8222-222222222222", "-120"),
        date: "2025-03-02",
        amount: -120,
        desc: "AWS",
        category: "cogs:hosting",
      }),
      mkTxn({
        id: mercuryUid("2025-03-03", -20, "Figma", "33333333-3333-4333-8333-333333333333", "-20"),
        date: "2025-03-03",
        amount: -20,
        desc: "Figma",
        category: "expense:software",
      }),
      mkTxn({
        id: mercuryUid("2025-03-04", -99, "Pending Vendor", "44444444-4444-4444-8444-444444444444", "-99"),
        date: "2025-03-04",
        amount: -99,
        desc: "Pending Vendor",
        category: "expense:software",
      }),
      mkTxn({ id: "ask-1", category: "ask" }),
      mkTxn({ id: "no-match", category: "expense:travel" }),
      mkTxn({ id: "stripe-1", source: "stripe", category: "revenue:services" }),
    ];

    const plan = buildMercuryCategoryPlan({ txns, mercuryTransactions: mercuryTxns, categories: existingCats });
    expect(plan.toCreate).toEqual(["AI Models & APIs"]);
    expect(plan.unchanged).toBe(1);
    expect(plan.unmapped).toBe(3); // pending, ask, no-match (stripe ignored)
    expect(plan.toUpdate.map((u) => [u.mercuryId, u.targetCategoryName, u.targetCategoryId])).toEqual([
      ["11111111-1111-4111-8111-111111111111", "AI Models & APIs", null],
      ["33333333-3333-4333-8333-333333333333", "Software", "cat-soft"],
    ]);

    // With syncNotes=true, AWS matches category but note differs -> included!
    const withNotes = buildMercuryCategoryPlan({ txns, mercuryTransactions: mercuryTxns, categories: existingCats, syncNotes: true });
    expect(withNotes.toUpdate).toHaveLength(3);
    expect(withNotes.toUpdate.find((u) => u.mercuryId.startsWith("2222"))?.note).toBe("cogs:hosting");
  });

  it("matches existing categories case-insensitively and executes create + patch", async () => {
    const plan = buildMercuryCategoryPlan({
      txns: [
        mkTxn({
          id: "u1",
          link: { url: "https://app.mercury.com/transactions/11111111-1111-4111-8111-111111111111" },
          category: "cogs:ai-models",
        }),
        mkTxn({
          id: "u2",
          date: "2025-03-03",
          amount: -20,
          desc: "Figma",
          link: { url: "https://app.mercury.com/transactions/33333333-3333-4333-8333-333333333333" },
          category: "expense:software",
        }),
      ],
      mercuryTransactions: mercuryTxns,
      categories: [{ id: "cat-soft-lower", name: "software" }],
    });
    expect(plan.toCreate).toEqual(["AI Models & APIs"]);
    expect(plan.toUpdate[1]?.targetCategoryId).toBe("cat-soft-lower");

    const ops: string[] = [];
    let bulkAssignments: unknown;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init: RequestInit) => {
        const pathname = new URL(input).pathname;
        ops.push(`${init.method} ${pathname}`);
        if (pathname === "/api/v1/categories") {
          return new Response(JSON.stringify({ id: "cat-ai-created", name: "AI Models & APIs" }), { status: 200 });
        }
        if (pathname === "/api/v1/transactions/set-category") {
          bulkAssignments = JSON.parse(String(init.body));
          return new Response(
            JSON.stringify({
              changedIds: ["11111111-1111-4111-8111-111111111111", "33333333-3333-4333-8333-333333333333"],
              unchangedIds: [],
              skipped: [],
            }),
            { status: 200 },
          );
        }
        return new Response("{}", { status: 200 });
      }),
    );

    const res = await executeMercuryCategoryPush({ token: "tok", plan, createMissing: true });
    expect(res).toEqual({
      created: [{ id: "cat-ai-created", name: "AI Models & APIs" }],
      updated: 2,
      skipped: 0,
      failed: [],
      resolvedByMercuryId: {
        "11111111-1111-4111-8111-111111111111": { categoryId: "cat-ai-created", categoryName: "AI Models & APIs" },
        "33333333-3333-4333-8333-333333333333": { categoryId: "cat-soft-lower", categoryName: "software" },
      },
    });
    expect(ops).toEqual(["POST /api/v1/categories", "POST /api/v1/transactions/set-category"]);
    expect(bulkAssignments).toEqual({
      assignments: [
        { transactionId: "11111111-1111-4111-8111-111111111111", categoryId: "cat-ai-created" },
        { transactionId: "33333333-3333-4333-8333-333333333333", categoryId: "cat-soft-lower" },
      ],
    });
  });

  it("chunks setMercuryTransactionCategoriesBulk at 1000 items and uses PATCH when syncNotes is enabled", async () => {
    const chunkSizes: number[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init: RequestInit) => {
        const pathname = new URL(input).pathname;
        const body = JSON.parse(String(init.body)) as { assignments?: { transactionId: string }[]; note?: string };
        if (pathname === "/api/v1/transactions/set-category") {
          chunkSizes.push(body.assignments?.length ?? 0);
          return new Response(
            JSON.stringify({
              changedIds: (body.assignments ?? []).map((a) => a.transactionId),
              unchangedIds: [],
              skipped: [],
            }),
            { status: 200 },
          );
        }
        expect(init.method).toBe("PATCH");
        expect(body.note).toBe("expense:software");
        return new Response("{}", { status: 200 });
      }),
    );

    const assignments = Array.from({ length: 1002 }, (_, i) => ({ transactionId: `tx-${i}`, categoryId: "cat-1" }));
    const bulkRes = await setMercuryTransactionCategoriesBulk("tok", assignments);
    expect(chunkSizes).toEqual([1000, 2]);
    expect(bulkRes.changedIds).toHaveLength(1002);

    const noteRes = await executeMercuryCategoryPush({
      token: "tok",
      createMissing: false,
      syncNotes: true,
      plan: {
        toCreate: [],
        toUpdate: [
          {
            txnId: "n1",
            mercuryId: "m-note-1",
            date: "2025-03-01",
            desc: "Figma",
            amount: -20,
            account: "Mercury Credit",
            openbooksCategory: "expense:software",
            targetCategoryName: "Software",
            targetCategoryId: "cat-soft",
            currentCategoryName: null,
            currentCategoryId: null,
            note: "expense:software",
          },
        ],
        unchanged: 0,
        unmapped: 0,
      },
    });
    expect(noteRes.updated).toBe(1);
    expect(noteRes.resolvedByMercuryId["m-note-1"]).toEqual({
      categoryId: "cat-soft",
      categoryName: "Software",
      note: "expense:software",
    });
  });

  it("propagates 403 write-scope error immediately from executeMercuryCategoryPush", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("{}", { status: 403 })),
    );
    await expect(
      executeMercuryCategoryPush({
        token: "ro-tok",
        createMissing: true,
        plan: {
          toCreate: ["AI Models & APIs"],
          toUpdate: [
            {
              txnId: "u1",
              mercuryId: "m1",
              date: "2025-03-01",
              desc: "OpenAI",
              amount: -50,
              account: "Mercury Credit",
              openbooksCategory: "cogs:ai-models",
              targetCategoryName: "AI Models & APIs",
              targetCategoryId: null,
              currentCategoryName: null,
              currentCategoryId: null,
            },
          ],
          unchanged: 0,
          unmapped: 0,
        },
      }),
    ).rejects.toThrow(MercuryCategoryError);
  });

  it("plans pull from categoryData.name and mercuryCategory using custom -> default -> MCAT_ACCOUNT", () => {
    const txns: Txn[] = [
      mkTxn({
        id: "p1",
        category: "ask",
        date: "2025-03-02",
        amount: -120,
        desc: "AWS",
        link: { url: "https://app.mercury.com/transactions/22222222-2222-4222-8222-222222222222" },
      }),
      mkTxn({
        id: "p2",
        category: "ask",
        mcat: "Restaurants",
        date: "2025-03-06",
        amount: -40,
        desc: "Cafe",
      }),
      mkTxn({
        id: "p3",
        category: "expense:equipment",
        date: "2025-03-05",
        amount: -30,
        desc: "New Tool",
        link: { url: "https://app.mercury.com/transactions/55555555-5555-4555-8555-555555555555" },
      }),
    ];

    const defaultPull = planMercuryCategoryPull({
      txns,
      mercuryTransactions: mercuryTxns,
      categories: existingCats,
    });
    expect(defaultPull).toEqual([
      {
        txnId: "p1",
        date: "2025-03-02",
        desc: "AWS",
        amount: -120,
        mercuryCategory: "Cloud & Hosting",
        currentAccount: "ask",
        targetAccount: "cogs:hosting",
      },
      {
        txnId: "p2",
        date: "2025-03-06",
        desc: "Cafe",
        amount: -40,
        mercuryCategory: "Restaurants",
        currentAccount: "ask",
        targetAccount: "expense:meals",
      },
    ]);

    const overwritePull = planMercuryCategoryPull({
      txns,
      mercuryTransactions: mercuryTxns,
      categories: existingCats,
      customMapping: { "expense:custom-saas": "Software" },
      overwrite: true,
    });
    expect(overwritePull.find((x) => x.txnId === "p3")?.targetAccount).toBe("expense:custom-saas");
  });

  it("skips split rows, deduplicates by mercuryId, and does not let legacy mercuryCategory mask missing categoryId", () => {
    const legacyMercury = [
      {
        id: "66666666-6666-4666-8666-666666666666",
        amount: -45,
        postedAt: "2025-03-07T10:00:00Z",
        status: "sent",
        counterpartyName: "Linear",
        dashboardLink: "https://app.mercury.com/transactions/66666666-6666-4666-8666-666666666666",
        mercuryCategory: "Software",
        categoryData: null,
      },
      {
        id: "77777777-7777-4777-8777-777777777777",
        amount: -100,
        postedAt: "2025-03-08T10:00:00Z",
        status: "sent",
        counterpartyName: "Bundle Vendor",
        dashboardLink: "https://app.mercury.com/transactions/77777777-7777-4777-8777-777777777777",
        categoryData: { id: "cat-soft", name: "Software" },
      },
    ];
    const txns: Txn[] = [
      // Legacy mercuryCategory="Software" but NO categoryId -> must STILL push custom categoryId!
      mkTxn({
        id: "leg-1",
        link: { url: "https://app.mercury.com/transactions/66666666-6666-4666-8666-666666666666" },
        category: "expense:software",
      }),
      // Duplicate pointing to same mercuryId -> deduplicated
      mkTxn({
        id: "leg-dup",
        link: { url: "https://app.mercury.com/transactions/66666666-6666-4666-8666-666666666666" },
        category: "expense:equipment",
      }),
      // Split rows -> skipped in both push and pull
      mkTxn({
        id: "spl~0",
        why: "manual",
        link: { url: "https://app.mercury.com/transactions/77777777-7777-4777-8777-777777777777" },
        category: "ask",
      }),
      mkTxn({
        id: "spl-why",
        why: "split",
        link: { url: "https://app.mercury.com/transactions/77777777-7777-4777-8777-777777777777" },
        category: "ask",
      }),
    ];

    const pushPlan = buildMercuryCategoryPlan({ txns, mercuryTransactions: legacyMercury, categories: existingCats });
    expect(pushPlan.toUpdate).toHaveLength(1);
    expect(pushPlan.toUpdate[0]).toMatchObject({
      txnId: "leg-1",
      mercuryId: "66666666-6666-4666-8666-666666666666",
      currentCategoryId: null,
      currentCategoryName: "Software",
      targetCategoryId: "cat-soft",
      targetCategoryName: "Software",
    });

    const pullPlan = planMercuryCategoryPull({ txns, mercuryTransactions: legacyMercury, categories: existingCats, overwrite: true });
    expect(pullPlan.some((p) => p.txnId === "spl~0" || p.txnId === "spl-why")).toBe(false);
    expect(pullPlan).toHaveLength(0);
  });

  it("tracks normalized created category name in resolvedByMercuryId", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        const pathname = new URL(input).pathname;
        if (pathname === "/api/v1/categories") {
          return new Response(JSON.stringify({ id: "cat-norm-1", name: "AI Models & API" }), { status: 200 });
        }
        expect(pathname).toBe("/api/v1/transactions/set-category");
        return new Response(JSON.stringify({ changedIds: ["m-norm"], unchangedIds: [], skipped: [] }), { status: 200 });
      }),
    );
    const res = await executeMercuryCategoryPush({
      token: "tok",
      createMissing: true,
      plan: {
        toCreate: ["AI Models & APIs"],
        toUpdate: [
          {
            txnId: "t1",
            mercuryId: "m-norm",
            date: "2025-03-01",
            desc: "OpenAI",
            amount: -50,
            account: "Mercury Credit",
            openbooksCategory: "cogs:ai-models",
            targetCategoryName: "AI Models & APIs",
            targetCategoryId: null,
            currentCategoryName: null,
            currentCategoryId: null,
          },
        ],
        unchanged: 0,
        unmapped: 0,
      },
    });
    expect(res.resolvedByMercuryId["m-norm"]).toEqual({
      categoryId: "cat-norm-1",
      categoryName: "AI Models & API",
    });
  });
});
