import { expect, test } from "vite-plus/test";
import { pictureBucket, picture, ruleText, serviceOf, smallRepeats } from "./index.ts";

const row = (desc: string, amount: number, category: string, date = "2026-03-05") => ({ desc, amount, category, date });

test("services: clean names from raw bank text", () => {
  const name = (d: string, c = "ask", a = -1) => serviceOf({ desc: d, amount: a, category: c });
  expect(name("STP FBO Polar Software Inc").name).toBe("Polar");
  expect(name("חיוב מ -ישראכרט-דיירקט")).toMatchObject({ key: "isracard", he: "ישראכרט" });
  expect(name("TL ROYALTY PAYME").key).toBe(name("TOOLOST").key);
  expect(name("Mercury IO Cashback").key).toBe("cashback");
  expect(name("Google *Ads 123").key).toBe("googleads");
  expect(name("Wise transfer fee").key).toBe("wise-fee");
  expect(name("Some Shop #1234")).toMatchObject({ kind: "other" });
});

test("services: a payout names who paid, and the company it came through", () => {
  expect(serviceOf({ desc: "PAYONEER 991", amount: 20, category: "revenue:patreon" })).toMatchObject({ key: "patreon", via: "Payoneer" });
  expect(serviceOf({ desc: "PAYONEER 991", amount: 20, category: "revenue:services" })).toMatchObject({ key: "payoneer" });
});

test("services: an Israeli transfer is the other person, by direction", () => {
  const d = "העברה מ -נועה כהן ל -דן לוי";
  expect(serviceOf({ desc: d, amount: 50, category: "personal:friends" })).toMatchObject({ name: "נועה כהן", kind: "person" });
  expect(serviceOf({ desc: d, amount: -50, category: "personal:friends" }).name).toBe("דן לוי");
  expect(serviceOf({ desc: "העברה לנועה כהן", amount: -50, category: "personal:friends" }).name).toBe("נועה כהן");
});

test("picture: in minus out is the sum of the rows, whatever they are", () => {
  const rows = [
    row("Client", 100, "revenue:sales"),
    row("Shop", -30, "expense:software"),
    row("Shop refund", 10, "expense:software", "2026-04-01"),
    row("Friend", 40, "personal:friends"),
    row("Friend", -55, "personal:family", "2026-04-09"),
    row("Wise transfer fee", -2, "own:transfer"),
    row("?", -7, "ask"),
  ];
  const p = picture(rows, ["2026-03", "2026-04"]);
  expect(p.net).toBe(56);
  expect(p.in - p.out).toBe(56);
  expect(p.sides).toEqual({ earn: 100, gain: 0, cost: 29, spend: 15 });
  expect(p.months.reduce((n, m) => n + m.earn + m.gain - m.cost - m.spend, 0)).toBe(56);
  expect(p.buckets.find((b) => b.id === "cost:software")).toMatchObject({ total: -20, count: 2, months: [-30, 10] });
});

test("picture: the same thing in two books is one bucket", () => {
  expect(pictureBucket(row("a", 1, "business:music"))).toBe(pictureBucket(row("b", 1, "revenue:music-royalties")));
  expect(pictureBucket(row("a", -1, "personal:bank-fees"))).toBe("cost:fees");
  expect(pictureBucket(row("a", 1, "ask"))).not.toBe(pictureBucket(row("a", -1, "ask")));
});

test("small repeats: many tiny rows fold, a big regular payment doesn't", () => {
  const rows = [
    ...[1, 2, 3, 4].map((n) => row("cashback", 0.5, "other-income:cashback", `2026-03-0${n}`)),
    ...[1, 2, 3].map((n) => row("rent", -500, "expense:rent", `2026-03-1${n}`)),
  ];
  const g = smallRepeats(rows, (r) => r.desc);
  expect([...g.keys()]).toEqual(["2026-03|cashback"]);
});

test("rule text: in every picked row and as few others as possible", () => {
  const all = [row("העברה מ -נועה כהן", 1, "ask"), row("העברה מ -דן לוי", 1, "ask"), row("העברה מ -נועה כהן", 2, "ask")];
  const text = ruleText([all[0]!, all[2]!], all);
  expect(all.filter((r) => r.desc.includes(text))).toHaveLength(2);
  expect(ruleText([row("SHOP 123456", 1, "ask")], all)).toBe("SHOP");
});
