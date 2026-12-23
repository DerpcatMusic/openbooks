// Many rows at once, and back: /api/batch, /api/undo, the same actions as tools, and the command line over the tool table.
import { afterAll, beforeAll, expect, test } from "vite-plus/test";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { http, ROOT, type Running, startTs, testBooks } from "./testing.ts";

type J = Record<string, any>;
let s: Running, clean: () => void, home: string;
beforeAll(async () => {
  [home, clean] = testBooks();
  s = await startTs(home);
}, 30_000);
afterAll(() => {
  s?.stop();
  clean?.();
});
const post = async (path: string, body: unknown) => {
  const r = await http(s.port, "POST", path, body);
  return { status: r.status, body: r.json() as J };
};
const state = async () => (await http(s.port, "GET", "/api/state?e=acme")).json() as J;
const cats = async () => Object.fromEntries((await state()).txns.map((t: J) => [t.id, t.category])) as Record<string, string>;
const cli = (...args: string[]) => {
  try {
    return {
      code: 0,
      out: execFileSync("bun", [join(ROOT, "apps/server/src/main.ts"), ...args], {
        env: { ...process.env, OPENBOOKS_HOME: home },
        encoding: "utf8",
        stdio: "pipe",
      }),
    };
  } catch (x) {
    const e = x as { status: number; stdout: string; stderr: string };
    return { code: e.status, out: e.stdout, err: e.stderr };
  }
};

test("a batch with a rule is taken back whole, and the undo can be undone", async () => {
  const before = await cats(),
    rules = (await state()).rules,
    ids = Object.keys(before).slice(0, 3);
  const r = await post("/api/batch", {
    changes: [
      { entity: "acme", ids: ids.slice(0, 2), category: "expense:meals" },
      { entity: "acme", ids: [ids[2]], category: "expense:travel", rule: "Card Shop" },
    ],
  });
  expect(r.status).toBe(200);
  expect(r.body.undo.length).toBeGreaterThan(1);
  const changed = await cats();
  expect(changed[ids[0]!]).toBe("expense:meals");
  expect((await state()).rules).not.toEqual(rules);
  const back = await post("/api/undo", { steps: r.body.undo });
  expect(back.status).toBe(200);
  expect(await cats()).toEqual(before);
  expect((await state()).rules).toEqual(rules);
  const again = await post("/api/undo", { steps: back.body.undo });
  expect(again.status).toBe(200);
  expect(await cats()).toEqual(changed);
  await post("/api/undo", { steps: again.body.undo });
});

test("an undo never overwrites a later choice on the same row", async () => {
  const [id] = Object.keys(await cats());
  const first = (await post("/api/batch", { changes: [{ entity: "acme", ids: [id], category: "expense:meals" }] })).body.undo;
  const second = (await post("/api/batch", { changes: [{ entity: "acme", ids: [id], category: "expense:travel" }] })).body.undo;
  const r = await post("/api/undo", { steps: first });
  expect(r.status).toBe(400);
  expect((await cats())[id!]).toBe("expense:travel");
  expect((await post("/api/undo", { steps: [...first, ...second] })).status).toBe(200);
});

test("all or nothing: a batch that reaches a closed month changes nothing", async () => {
  const st = await state(),
    open = st.txns.find((t: J) => t.date === "2026-03-01"),
    shut = st.txns.find((t: J) => t.date === "2026-01-15"),
    before = await cats();
  await post("/api/doc?e=acme", { name: "books", value: { closeDate: "2026-02-15" } });
  const r = await post("/api/batch", { changes: [open, shut].map((t: J) => ({ entity: "acme", ids: [t.id], category: "expense:other" })) });
  expect(r.status).toBe(409);
  expect(await cats()).toEqual(before);
  await post("/api/doc?e=acme", { name: "books", value: null });
});

test("the command line runs the same tools and asks before a big change", async () => {
  const pic = JSON.parse(cli("money_picture", "--entity", "acme", "--from", "2026-01-01", "--to", "2026-03-31").out);
  expect(pic.in - pic.out).toBeCloseTo(pic.net, 2);
  const [id] = Object.keys(await cats());
  const changes = JSON.stringify([{ entity: "acme", ids: [id], category: "expense:meals", rule: "Zebra" }]);
  expect(cli("batch_classify", "--changes", changes, "--dry-run")).toMatchObject({ code: 0 });
  expect(cli("batch_classify", "--changes", changes)).toMatchObject({ code: 3 });
  const done = JSON.parse(cli("batch_classify", "--changes", changes, "--yes").out);
  expect(done.done).toBe(true);
  expect((await cats())[id!]).toBe("expense:meals");
  expect(cli("undo_change", "--steps", JSON.stringify(done.undo)).code).toBe(0);
  expect(cli("nope").code).toBe(2);
  expect(cli("money_picture", "--nope", "1").code).toBe(2);
}, 30_000);

test("a month locks only when it is over and everything in it is filed", async () => {
  const run = async (args: J) => (await post("/api/tools/run", { entity: "acme", name: "close_month", args })).body.result as J;
  const month = (await state()).txns.map((t: J) => t.date.slice(0, 7)).sort()[0] as string;
  const mine = (r: J) => r.businesses.find((b: J) => b.entity === "acme");
  const id = (await state()).txns.find((t: J) => t.date.startsWith(month) && t.source !== "journal")!.id as string,
    was = (await cats())[id]!;
  await post("/api/batch", { changes: [{ entity: "acme", ids: [id], category: "ask" }] });
  expect(mine(await run({ month, entity: "acme", lock: true }))).toMatchObject({ ready: false, locked: false });
  await post("/api/batch", { changes: [{ entity: "acme", ids: [id], category: was }] });
  const open = mine(await run({ month, entity: "acme" }));
  expect(open).toMatchObject({ locked: false });
  if (open.ready) {
    expect(mine(await run({ month, entity: "acme", lock: true }))).toMatchObject({ locked: true });
    expect((await post("/api/batch", { changes: [{ entity: "acme", ids: [id], category: "expense:meals" }] })).status).toBe(409);
  }
  expect((await run({ month: "2999-01", entity: "acme", lock: true })).ended).toBe(false);
});

test("the 5472 tool and the readiness audit read the form the way the app fills it", async () => {
  await post("/api/doc?e=acme", {
    name: "form5472",
    value: { events: { "2026": [{ id: "ev-1", date: "2026-01-20", desc: "State filing fee paid by the owner", amount: 500, treatment: "formation" }] } },
  });
  const run = (args: J) => post("/api/tools/run", { entity: "acme", name: "us_tax_form", args: { year: 2026, ...args } });
  const first = (await run({})).body.result as J;
  expect(first.complete).toBe(false);
  expect(first.saved).toEqual([]);
  const keys = first.missing.map((m: J) => m.key);
  expect(keys).toContain("q39");
  expect(first.missing.every((m: J) => m.question && m.question !== m.key)).toBe(true);

  const answers = {
    legalName: "Acme LLC",
    ein: "12-3456789",
    state: "WY",
    formed: "2026-01-10",
    address: "1 Main St",
    cityStateZip: "Cheyenne, WY 82001",
    business: "Software",
    naics: "513210",
    ownerLegalName: "Dana Levi",
    ownerAddress: "1 Example St, Haifa",
    ownerCountry: "Israel",
    ownerTin: "123456789",
    businessCountries: "Israel",
    ...Object.fromEntries(keys.filter((k: string) => /^q\d/.test(k)).map((k: string) => [k, false])),
  };
  expect((await run({ answers: { ...answers, ein: true }, confirm: true })).status).toBe(400);
  expect((await run({ answers: { colour: "red" }, confirm: true })).status).toBe(400);
  const done = (await run({ answers, confirm: true })).body.result as J;
  expect(done.missing).toEqual([]);
  expect(done.complete).toBe(true);
  expect(done.previous.q39).toBeNull();
  // saved where the app's form reads it, and the audit agrees
  expect((await state()).profile).toMatchObject({ legalName: "Acme LLC", partVII: { q39: false } });
  const audit = (await post("/api/tools/run", { entity: "acme", name: "cross_border_tax_audit", args: { year: 2026 } })).body.result as J;
  expect(audit.blockers.map((b: J) => b.code)).not.toContain("us.form5472_incomplete");
});

test("a business whose tax type starts later than its first transactions doesn't break the tax screens", async () => {
  await post("/api/meta?e=zz-il", { types: { "2026": "osek-murshe" } });
  await post("/api/doc?e=zz-il", {
    name: "journal",
    value: [
      {
        id: "je-early",
        date: "2025-06-01",
        memo: "before the type",
        lines: [
          { account: "expense:software", debit: 100, credit: 0 },
          { account: "equity:owner", debit: 0, credit: 100 },
        ],
      },
    ],
  });
  for (const name of ["cross_border_tax_audit", "tax_reserve_summary"]) {
    const r = await post("/api/tools/run", { entity: "acme", name, args: { year: 2026 } });
    expect(r.status, `${name}: ${JSON.stringify(r.body)}`).toBe(200);
  }
});

test("a batch with an unknown business, or a line of a split, is refused before anything is filed", async () => {
  const before = await cats(),
    row = (await state()).txns.find((t: J) => t.date === "2026-03-01")!;
  const good = { entity: "acme", ids: [row.id], category: "expense:other-costs" };
  expect((await post("/api/batch", { changes: [good, { entity: "nobody", ids: ["x"], category: "expense:meals" }] })).status).toBeGreaterThanOrEqual(400);
  expect(await cats()).toEqual(before);
  await post("/api/doc?e=acme", {
    name: "splits",
    value: {
      [row.id]: [
        { account: "expense:meals", amount: Math.round((row.amount - 1) * 100) / 100 },
        { account: "expense:travel", amount: 1 },
      ],
    },
  });
  const line = (await state()).txns.find((t: J) => t.id === `${row.id}~0`);
  expect(line).toBeTruthy();
  expect((await post("/api/batch", { changes: [{ entity: "acme", ids: [line!.id], category: "expense:travel" }] })).status).toBe(400);
  await post("/api/doc?e=acme", { name: "splits", value: null });
});
