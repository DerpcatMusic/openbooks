import { expect, test } from "vite-plus/test";
import { convert } from "./fx.ts";
import { isAutoCardPayoff, ledger } from "./ledger.ts";
import {
  decideTransfer,
  detectMergedTransfers,
  impliedFee,
  refOf,
  suggestTransfers,
  transferAccounts,
  transferCandidates,
  transferJourneys,
  type TransferRow,
} from "./transfers.ts";

const row = (entity: string, id: string, date: string, amount: number, account: string, currency = "ILS", category = "ask"): TransferRow => ({
  entity,
  id,
  date,
  amount,
  currency,
  account,
  desc: id,
  category,
});
const RATES = { USD: { "2025-03-02": 3.6, "2025-03-03": 3.7 } };
const fx = (a: number, f: string, t: string, d: string) => convert(RATES, a, f, t, d);
const ids = (ms: ReturnType<typeof suggestTransfers>) => ms.map((m) => [m.out.id, m.in.id]);

test("same entity: out of one account into another within 4 days; never two rows of one account", () => {
  const rs = [
    row("il", "o1", "2025-03-01", -500, "Bank"),
    row("il", "i1", "2025-03-04", 500, "Savings"),
    row("il", "same", "2025-03-01", 500, "Bank"), // same account as o1: never its pair
    row("il", "late", "2025-03-10", 500, "Savings"), // 9 days: too far
  ];
  expect(ids(suggestTransfers(rs, []))).toEqual([["o1", "i1"]]);
  expect(
    ids(
      suggestTransfers(
        rs.filter((r) => r.id !== "i1"),
        [],
      ),
    ),
  ).toEqual([]);
});

test("one-to-one: two equal transfers pair by nearest date, each row used once", () => {
  const rs = [
    row("il", "o1", "2025-03-01", -100, "Bank"),
    row("il", "o2", "2025-03-05", -100, "Bank"),
    row("il", "i2", "2025-03-05", 100, "Card"),
    row("il", "i1", "2025-03-02", 100, "Card"),
  ];
  expect(ids(suggestTransfers(rs, []))).toEqual([
    ["o1", "i1"],
    ["o2", "i2"],
  ]);
});

test("same currency is near exact (a 0.4% fee passes, 2% does not)", () => {
  expect(ids(suggestTransfers([row("il", "o", "2025-03-01", -1000, "A"), row("il", "i", "2025-03-01", 996, "B")], []))).toHaveLength(1);
  expect(ids(suggestTransfers([row("il", "o", "2025-03-01", -1000, "A"), row("il", "i", "2025-03-01", 980, "B")], []))).toHaveLength(0);
});

test("cross currency and cross entity: converted at the rate of the day the money left, within 3% (configurable); no rate = no match", () => {
  const rs = [row("llc", "w", "2025-03-03", -1000, "Mercury", "USD"), row("il", "d", "2025-03-04", 3640, "Hapoalim")]; // 3700 at the rate: -1.6%
  expect(ids(suggestTransfers(rs, [], { convert: fx }))).toEqual([["w", "d"]]);
  expect(ids(suggestTransfers(rs, [], { convert: fx, tolerance: 0.01 }))).toEqual([]);
  expect(ids(suggestTransfers(rs, []))).toEqual([]); // no rates at all
  expect(
    ids(
      suggestTransfers(
        [
          { ...rs[0]!, date: "2025-02-01" },
          { ...rs[1]!, date: "2025-02-02" },
        ],
        [],
        { convert: fx },
      ),
    ),
  ).toEqual([]); // no rate that day
});

test("rejected pairs are never suggested again; confirmed rows are taken", () => {
  const rs = [row("il", "o", "2025-03-01", -100, "A"), row("il", "i", "2025-03-01", 100, "B"), row("il", "i2", "2025-03-02", 100, "C")];
  const pair = { out: refOf(rs[0]!), in: refOf(rs[1]!) };
  expect(ids(suggestTransfers(rs, [decideTransfer({}, pair, "rejected")]))).toEqual([["o", "i2"]]);
  expect(ids(suggestTransfers(rs, [decideTransfer({}, pair, "confirmed")]))).toEqual([]);
  // deciding again moves the pair between the lists
  expect(decideTransfer(decideTransfer({}, pair, "rejected"), pair, "confirmed")).toEqual({ confirmed: [pair], rejected: [] });
});

test("manual search looks 30 days out", () => {
  const rs = [row("il", "o", "2025-03-01", -100, "A"), row("il", "far", "2025-03-20", 100, "B")];
  expect(suggestTransfers(rs, [])).toEqual([]);
  expect(transferCandidates(rs[0]!, rs, []).map((m) => m.in.id)).toEqual(["far"]);
  expect(transferCandidates(rs[1]!, rs, []).map((m) => m.out.id)).toEqual(["o"]);
});

test("what a confirmed pair is filed as", () => {
  const llc = { id: "llc", kind: "us-llc" },
    il = { id: "il", kind: "il-osek-zair" };
  expect(transferAccounts(il, il)).toEqual({ out: "transfer:internal", in: "transfer:internal" });
  expect(transferAccounts(llc, il)).toEqual({ out: "equity:owner", in: "own:transfer" }); // owner draw
  expect(transferAccounts(il, llc)).toEqual({ out: "own:transfer", in: "equity:owner" }); // owner contribution
});

test("detectMergedTransfers deduplicates Mercury -> Wise -> Israeli bank chains and reports implied fee", () => {
  const rs: TransferRow[] = [
    row("llc", "m-out", "2025-03-02", -1000, "Mercury Checking", "USD"),
    row("wise", "w-in", "2025-03-03", 992, "Wise USD", "USD"), // $8 wire/Wise fee (0.8%)
    row("wise", "w-out", "2025-03-03", -992, "Wise USD", "USD"),
    row("il", "oz-in", "2025-03-06", 3580, "One Zero", "ILS"), // 992 * 3.7 = 3670.4 ILS (~2.5% FX spread/fee)
  ];
  const { matches, dedupRefs } = detectMergedTransfers(rs, [], { convert: fx });
  expect(matches).toHaveLength(2);
  expect(matches[0]).toMatchObject({ out: { id: "m-out" }, in: { id: "w-in" }, fee: 8 });
  expect(matches[1]).toMatchObject({ out: { id: "w-out" }, in: { id: "oz-in" } });
  expect(matches[1]!.fee).toBeGreaterThan(80);
  expect(dedupRefs.size).toBe(4);
});

test("detectMergedTransfers never takes a row filed as income or spending out of the totals", () => {
  const rs: TransferRow[] = [
    row("llc", "rent", "2025-03-02", -1000, "Mercury Checking", "USD", "expense:rent"),
    row("il", "client", "2025-03-03", 3650, "One Zero", "ILS", "revenue:services"),
    row("llc", "m-out", "2025-03-02", -500, "Mercury Checking", "USD", "own:transfer"),
    row("wise", "w-in", "2025-03-03", 497, "Wise USD", "USD"),
  ];
  const { matches } = detectMergedTransfers(rs, [], { convert: fx });
  expect(matches.map((m) => [m.out.id, m.in.id])).toEqual([["m-out", "w-in"]]);
});

test("transferJourneys chains Mercury -> Wise -> One Zero into one journey and keeps an unrelated move apart", () => {
  const rs: TransferRow[] = [
    row("llc", "m-out", "2025-03-02", -1000, "Mercury Checking", "USD"),
    row("wise", "w-in", "2025-03-03", 992, "Wise USD", "USD"),
    row("wise", "w-out", "2025-03-03", -992, "Wise USD", "USD"),
    row("il", "oz-in", "2025-03-06", 3580, "One Zero", "ILS"),
    row("il", "b-out", "2025-03-04", -200, "Hapoalim"),
    row("il", "s-in", "2025-03-04", 200, "Savings"),
  ];
  const js = transferJourneys(detectMergedTransfers(rs, [], { convert: fx }).matches);
  expect(js.map((j) => j.map((m) => `${m.out.id}>${m.in.id}`))).toEqual([["m-out>w-in", "w-out>oz-in"], ["b-out>s-in"]]);
  expect(impliedFee(rs[0]!, rs[1]!)).toBe(8);
  expect(impliedFee(rs[4]!, rs[5]!)).toBe(0);
});

test("the bank's own data wins: Mercury's converted amount and a shared reference beat a closer-looking guess", () => {
  const wire = { ...row("llc", "wire", "2025-03-03", -1000, "Mercury Checking", "USD"), link: { to: { amount: 3610, currency: "ILS" } } };
  const rs: TransferRow[] = [
    wire,
    row("il", "decoy", "2025-03-04", 3700, "Hapoalim"), // exactly 1000 at the BoI rate: the amount-only guess
    row("il", "real", "2025-03-05", 3610, "One Zero"), // what Mercury said would arrive
  ];
  const [m] = suggestTransfers(rs, [], { convert: fx });
  expect(m).toMatchObject({ out: { id: "wire" }, in: { id: "real" }, evidence: 2, fee: 90 });

  const memo = { ...row("llc", "ach", "2025-03-02", -500, "Mercury Checking", "USD"), link: { ref: "DGM payout 0325" } };
  const byRef = suggestTransfers(
    [
      memo,
      row("w", "other", "2025-03-02", 500, "Wise USD", "USD"),
      { ...row("w", "mine", "2025-03-03", 500, "Wise USD", "USD"), link: { ref: "DGM payout 0325" } },
    ],
    [],
  );
  expect(byRef.map((x) => [x.in.id, x.evidence])).toEqual([["mine", 2]]);

  const named = { ...row("llc", "n", "2025-03-02", -200, "Mercury Checking", "USD"), link: { party: "Example Studio · Wise" } };
  expect(suggestTransfers([named, row("il", "x", "2025-03-02", 200, "Bank", "USD"), row("w", "y", "2025-03-02", 200, "Wise USD", "USD")], [])[0]).toMatchObject(
    { in: { id: "y" }, evidence: 1 },
  );
});

test("isAutoCardPayoff & ledger: Mercury Credit card payments auto-classify as transfer:internal without duplicating expenses", () => {
  const mk = (id: string, account: string, amount: number, desc: string, kind?: string) => ({
    id,
    date: "2026-04-01",
    amount,
    desc,
    source: "mercury",
    account,
    file: "mercury-sync.json",
    page: 1,
    ...(kind ? { kind } : {}),
  });
  const stored = [
    mk("c1", "Mercury Credit", -120, "OpenAI", "creditCardTransaction"),
    mk("p1", "Mercury Checking ••1234", -120, "Mercury Credit", "creditCardPayment"),
    mk("p2", "Mercury Credit", 120, "Payment Thank You", "creditCardPayment"),
    mk("p3", "Mercury Checking ••1234", -50, "Mercury Credit Autopay"),
  ];
  expect(isAutoCardPayoff(stored[0]!)).toBe(false);
  expect(isAutoCardPayoff(stored[1]!)).toBe(true);
  expect(isAutoCardPayoff(stored[2]!)).toBe(true);
  expect(isAutoCardPayoff(stored[3]!)).toBe(true);

  const rows = ledger(stored, { p3: "expense:other" }, [["OpenAI", "expense:software"]]);
  expect(rows.find((r) => r.id === "c1")?.category).toBe("expense:software");
  expect(rows.find((r) => r.id === "p1")).toMatchObject({ category: "transfer:internal", why: "auto-transfer" });
  expect(rows.find((r) => r.id === "p2")).toMatchObject({ category: "transfer:internal", why: "auto-transfer" });
  // Manual override always wins over auto-transfer
  expect(rows.find((r) => r.id === "p3")).toMatchObject({ category: "expense:other", why: "manual" });
});

test("ledger files an Israeli card bill as a transfer only when that card's own account is in the books", () => {
  const mk = (id: string, account: string, amount: number, desc: string, date = "2026-04-10") => ({
    id,
    date,
    amount,
    desc,
    source: "scraper:hapoalim",
    account,
    file: "f",
    page: 1,
  });
  const bill = mk("bill", "Hapoalim ••1234", -2450, "מקס איט פיננסים");
  const charge = mk("c1", "Max ••5678", -120, "סופר");
  expect(ledger([bill], {}, []).find((r) => r.id === "bill")!.category).toBe("ask"); // no card account: the bill is the spending
  expect(ledger([bill, charge], {}, []).find((r) => r.id === "bill")).toMatchObject({ category: "transfer:internal", why: "auto-transfer" });
  expect(ledger([charge], {}, [])[0]!.category).toBe("ask"); // the card's charges stay spending
});

test("ledger pairs an exact move between two of the same books' accounts, unless rejected or closed", () => {
  const mk = (id: string, account: string, amount: number, date: string) => ({ id, date, amount, desc: id, source: "bank", account, file: "f", page: 1 });
  const rows = [mk("o", "Hapoalim", -5000, "2026-03-01"), mk("i", "Savings", 5000, "2026-03-03"), mk("x", "Hapoalim", 5000, "2026-03-20")];
  const cat = (extra = {}) => Object.fromEntries(ledger(rows, {}, [], [], undefined, extra).map((r) => [r.id, r.category]));
  expect(cat()).toEqual({ o: "transfer:internal", i: "transfer:internal", x: "ask" });
  expect(cat({ transfers: { rejected: [{ out: "il/o", in: "il/i" }] } })).toEqual({ o: "ask", i: "ask", x: "ask" });
  expect(cat({ close: "2026-03-31" })).toEqual({ o: "ask", i: "ask", x: "ask" });
  // a filed row is never re-filed
  expect(Object.fromEntries(ledger(rows, { o: "expense:rent" }, []).map((r) => [r.id, r.category]))).toMatchObject({ o: "expense:rent", i: "ask" });
});

test("totals add a foreign-currency row at its converted amount, never its raw number", async () => {
  const { pl, cashIn } = await import("./reports.ts");
  const rows = [
    { date: "2026-03-01", amount: 1000, category: "revenue:services" }, // ₪
    { date: "2026-03-02", amount: 500, baseAmount: 1850, category: "revenue:services", currency: "USD" }, // $500 at 3.7
  ];
  expect(pl(rows).revenue).toBe(2850);
  expect(cashIn(rows)).toBe(2850);
});

test("the bank's delivery estimate: a Wise payout pairs with the deposit on the day Wise said, even past the usual window", () => {
  const out = { ...row("w", "payout", "2025-03-03", -3610, "Wise ILS"), link: { to: { amount: 3610, currency: "ILS" }, eta: "2025-03-09" } };
  const rs: TransferRow[] = [out, row("il", "early", "2025-03-04", 3610, "Hapoalim"), row("il", "landed", "2025-03-09", 3610, "One Zero")];
  expect(suggestTransfers(rs, [])[0]).toMatchObject({ in: { id: "landed" }, gap: 0, evidence: 2 });
  // without the estimate, the same pair is too far apart for the default window
  expect(suggestTransfers([{ ...out, link: { to: out.link.to } }, rs[2]!], [])).toEqual([]);
});

test("an impossible delivery date is ignored, not a crash", () => {
  const out = { ...row("w", "p", "2025-03-03", -100, "Wise ILS"), link: { eta: "2025-13-09" } };
  expect(suggestTransfers([out, row("il", "in", "2025-03-04", 100, "One Zero")], [])).toHaveLength(1);
});

test("evidence is strictly directional: a token matching only its own memo never self-matches Tier 3/2", () => {
  const out: TransferRow = {
    ...row("llc", "po_out", "2025-03-02", -500, "Stripe USD", "USD"),
    memo: "po_self_999",
    link: { payoutId: "po_self_999", traceId: "091000019999999", ref: "ref_self_1" },
  };
  const inp: TransferRow = { ...row("llc", "merc_in", "2025-03-03", 500, "Mercury Checking", "USD"), desc: "STRIPE", memo: "ACH CREDIT" };
  const [m] = suggestTransfers([out, inp], []);
  expect(m?.evidence).toBe(0);
});

test("bare platform descriptor is demoted below preferSame and One Zero never matches bare 'one'", () => {
  const mercUsd: TransferRow = {
    ...row("llc", "m-out", "2025-03-03", -1000, "Mercury Checking", "USD"),
    link: { descriptor: "WISE" },
  };
  const wiseUsd: TransferRow = row("w", "w-usd", "2025-03-03", 1000, "Wise USD", "USD");
  const wiseIls: TransferRow = {
    ...row("w", "w-ils", "2025-03-03", 3700, "Wise ILS", "ILS"),
    link: { descriptor: "WISE" },
  };
  const [picked] = suggestTransfers([mercUsd, wiseUsd, wiseIls], [], { convert: fx, preferSame: true });
  expect(picked?.in.id).toBe("w-usd");

  const oneWord: TransferRow = { ...row("llc", "p1", "2025-03-03", -200, "Mercury Checking", "USD"), link: { party: "One Dollar Store" } };
  const oneZero: TransferRow = row("il", "oz", "2025-03-03", 200, "One Zero ••1234", "USD");
  expect(suggestTransfers([oneWord, oneZero], [])[0]?.evidence).toBe(0);

  const fullName: TransferRow = { ...row("llc", "p2", "2025-03-03", -200, "Mercury Checking", "USD"), link: { party: "Example One Zero" } };
  expect(suggestTransfers([fullName, oneZero], [])[0]?.evidence).toBe(1);
});

test("Wise same-entity cross-currency pairs are excluded unless transferId matches", () => {
  const wOut: TransferRow = { ...row("llc", "wo", "2025-03-03", -1000, "Wise USD", "USD"), source: "scraper:wise" };
  const wIn: TransferRow = { ...row("llc", "wi", "2025-03-03", 3700, "Wise ILS", "ILS"), source: "scraper:wise" };
  expect(suggestTransfers([wOut, wIn], [], { convert: fx })).toEqual([]);

  const linked = suggestTransfers(
    [
      { ...wOut, link: { transferId: "TRANSFER-9918273" } },
      { ...wIn, link: { transferId: "TRANSFER-9918273" } },
    ],
    [],
    { convert: fx },
  );
  expect(linked).toHaveLength(1);
  expect(linked[0]?.evidence).toBe(3);
});

test("directional time bounds reject arrivals more than 1 day before outflow and treat [o.date, eta] as gap=0", () => {
  const o: TransferRow = { ...row("llc", "o", "2025-03-05", -100, "Mercury", "USD"), link: { eta: "2025-03-10" } };
  expect(suggestTransfers([o, row("il", "too-early", "2025-03-03", 100, "Wise", "USD")], [])).toEqual([]);
  expect(suggestTransfers([o, row("il", "tz-skew", "2025-03-04", 100, "Wise", "USD")], [])[0]).toMatchObject({ gap: 1 });
  expect(suggestTransfers([o, row("il", "mid-eta", "2025-03-07", 100, "Wise", "USD")], [])[0]).toMatchObject({ gap: 0 });
  expect(suggestTransfers([o, row("il", "after-eta", "2025-03-12", 100, "Wise", "USD")], [])[0]).toMatchObject({ gap: 2 });
});

test("fee-adjusted fit matches same-currency wires with explicit bank-reported fee", () => {
  const wire: TransferRow = { ...row("llc", "w", "2025-03-03", -1000, "Mercury", "USD"), link: { fee: 25 } };
  const recv: TransferRow = row("w", "r", "2025-03-04", 975, "Wise USD", "USD");
  const [m] = suggestTransfers([wire, recv], []);
  expect(m).toMatchObject({ out: { id: "w" }, in: { id: "r" }, diff: 0, fee: 25 });
});

test("category compatibility guard skips weak cross-currency matches between expense and revenue", () => {
  const exp: TransferRow = row("llc", "e", "2025-03-03", -1000, "Mercury", "USD", "expense:software");
  const rev: TransferRow = row("il", "r", "2025-03-03", 3700, "Hapoalim", "ILS", "revenue:services");
  expect(suggestTransfers([exp, rev], [], { convert: fx })).toEqual([]);
  // Strong evidence (tier >= 2) still overrides the weak-evidence category guard.
  const strong = suggestTransfers(
    [
      { ...exp, link: { ref: "INV-2025-99" } },
      { ...rev, link: { ref: "INV-2025-99" } },
    ],
    [],
    { convert: fx },
  );
  expect(strong).toHaveLength(1);
});

test("Hungarian min-cost max-cardinality matching avoids stranding a transfer that greedy would drop", () => {
  // u1 (day 1, ETA day 5) fits v1 (day 5, gap=0) and v2 (day 2, gap=0).
  // u2 (day 5) fits ONLY v1 (day 5, gap=0) because v2 is 3 days early (rejected).
  // Greedy picks (u1, v1) first (by id) and strands u2; Hungarian matches both (u1, v2) and (u2, v1).
  const u1: TransferRow = { ...row("llc", "o1", "2025-03-01", -500, "A", "USD"), link: { eta: "2025-03-05" } };
  const u2: TransferRow = { ...row("llc", "o2", "2025-03-05", -500, "B", "USD") };
  const v1: TransferRow = row("llc", "i1", "2025-03-05", 500, "C", "USD");
  const v2: TransferRow = row("llc", "i2", "2025-03-02", 500, "D", "USD");
  const matched = suggestTransfers([u1, u2, v1, v2], []);
  expect(matched).toHaveLength(2);
  expect(matched.map((m) => [m.out.id, m.in.id])).toEqual([
    ["o1", "i2"],
    ["o2", "i1"],
  ]);
});

// Mercury → Wise → bank the way the banks report it: Wise takes its fee out of the dollars it holds and states the shekels it sends.
const dollars = (id: string, date: string, amount: number, account: string, entity = "il", category = "own:transfer") =>
  row(entity, id, date, amount, account, "USD", category);
const wiseOut = (id: string, date: string, amount: number, fee: number, ils: number): TransferRow => ({
  ...dollars(id, date, amount, "Wise USD"),
  source: "scraper:wise",
  link: { to: { amount: ils, currency: "ILS" }, fee, transferId: `TRANSFER-${id}` },
});
const landed = (id: string, date: string, amount: number, category = "own:transfer") => row("il", id, date, amount, "One Zero", "ILS", category);

test("a pair both banks agree on to the cent, already filed as your own money, needs no answer", () => {
  const rs = [wiseOut("w", "2025-03-02", -96, 4, 345.61), landed("b", "2025-03-03", 345.61)];
  expect(suggestTransfers(rs, [], { convert: fx })).toMatchObject([{ out: { id: "w" }, in: { id: "b" }, sure: true }]);
  // one agora off, a side not filed yet, or two equally exact partners: still a question
  expect(suggestTransfers([rs[0]!, landed("b", "2025-03-03", 345.6)], [], { convert: fx })[0]!.sure).toBeUndefined();
  expect(suggestTransfers([rs[0]!, landed("b", "2025-03-03", 345.61, "ask")], [], { convert: fx })[0]!.sure).toBeUndefined();
  expect(suggestTransfers([...rs, landed("c", "2025-03-03", 345.61)], [], { convert: fx })[0]!.sure).toBeUndefined();
  expect(suggestTransfers(rs, [{ rejected: [{ out: "il/w", in: "il/b" }] }], { convert: fx })).toEqual([]);
});
test("close amounts alone never pair a row already filed as income or spending; a manual search still finds it", () => {
  const game = row("us", "game", "2025-03-02", -30, "Mercury Credit", "USD", "ask"),
    payout = landed("payout", "2025-03-03", 108, "business:paypal"),
    card = landed("card", "2025-03-02", -36, "personal:credit-card"),
    royalty = dollars("royalty", "2025-03-03", 10, "Wise USD", "il", "business:music");
  expect(suggestTransfers([game, payout, card, royalty], [], { convert: fx })).toEqual([]);
  expect(transferCandidates(game, [game, payout], [], { convert: fx }).map((m) => m.in.id)).toEqual(["payout"]);
});
test("one journey although the day's rows come in the wrong order and Wise's fee is 8% of a small amount", () => {
  const rs = [
    dollars("z-out", "2025-03-02", -40, "Mercury", "us", "equity:owner"),
    dollars("in", "2025-03-02", 40, "Wise USD"),
    wiseOut("w", "2025-03-02", -36.8, 3.2, 132.48),
    landed("b", "2025-03-02", 132.48),
  ];
  const { matches } = detectMergedTransfers(rs, [], { convert: fx });
  expect(transferJourneys(matches).map((j) => j.map((m) => m.out.id))).toEqual([["z-out", "w"]]);
});
test("money going round in a circle on one day still ends", () => {
  const leg = (o: string, i: string, a: string, b: string) => ({
    out: dollars(o, "2025-03-02", -50, a),
    in: dollars(i, "2025-03-02", 50, b),
    gap: 0,
    diff: 0,
    fee: 0,
    evidence: 0,
  });
  expect(transferJourneys([leg("a", "b", "A", "B"), leg("c", "d", "B", "A")]).flat()).toHaveLength(2);
});
test("Wise's fee is spending even when a rule about the recipient calls the memo a transfer; a closed period stays as it was", () => {
  const fee = {
    id: "f",
    date: "2025-03-02",
    amount: -4,
    desc: "Wise transfer fee",
    memo: "To Dana Levi",
    source: "scraper:wise",
    account: "Wise USD",
    file: "w",
    page: 1,
  };
  const rules = [
    ["Dana Levi", "own:transfer"],
    ["Wise transfer fee", "expense:bank-fees"],
  ] as const;
  expect(ledger([fee], {}, rules)[0]).toMatchObject({ category: "expense:bank-fees" });
  expect(ledger([{ ...fee, desc: "Transfer" }], {}, rules)[0]).toMatchObject({ category: "own:transfer" });
  expect(ledger([fee], {}, rules, [], undefined, { close: "2025-12-31" })[0]).toMatchObject({ category: "own:transfer" });
});
