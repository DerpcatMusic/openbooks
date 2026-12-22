import { expect, test } from "vite-plus/test";
import { sankey, sankeyHubs, type FlowItem } from "./sankey.ts";

const it = (key: string, value: number): FlowItem => ({ key, label: key, value, color: "var(--color-s1)" });
const meta = {
  mid: { key: "mid", label: "Cash flow", color: "var(--color-s6)" },
  surplus: { key: "~surplus", label: "Kept", color: "var(--color-good)" },
  deficit: { key: "~deficit", label: "Deficit", color: "var(--color-bad)" },
};
const near = (a: number, b: number) => expect(Math.abs(a - b)).toBeLessThan(1e-6);

test("sankey splits Kept into Tax Reserve + Spendable when taxReserve > 0", () => {
  const split = sankey([it("in:a", 1000)], [it("out:x", 400)], { width: 640, height: 320, ...meta, taxReserve: 250 });
  const dst = split.nodes.filter((n) => n.col === 2).map((n) => [n.key, n.value]);
  expect(dst).toEqual([
    ["out:x", 400],
    ["~tax-reserve", 250],
    ["~spendable", 350],
  ]);
  near(
    split.nodes.filter((n) => n.col === 2).reduce((a, n) => a + n.value, 0),
    1000,
  );

  // Reserve exceeding kept clamps to kept and omits zero-value Spendable node
  const capped = sankey([it("in:a", 1000)], [it("out:x", 800)], { width: 640, height: 320, ...meta, taxReserve: 500 });
  expect(capped.nodes.filter((n) => n.col === 2).map((n) => [n.key, n.value])).toEqual([
    ["out:x", 800],
    ["~tax-reserve", 200],
  ]);

  // Deficit ignores taxReserve
  const def = sankey([it("in:a", 100)], [it("out:x", 300)], { width: 640, height: 320, ...meta, taxReserve: 50 });
  expect(def.nodes.filter((n) => n.col === 2).map((n) => n.key)).toEqual(["out:x"]);
});

test("sankeyHubs splits multi-hub surplus into Tax Reserve + Spendable while conserving flow", () => {
  const r = sankeyHubs(
    [it("in:sales", 1000), it("in:royalties", 600)],
    [it("ent:llc", 1000), it("ent:il", 600)],
    [it("out:ops", 400)],
    [
      { from: "in:sales", to: "ent:llc", value: 1000 },
      { from: "in:royalties", to: "ent:il", value: 600 },
      { from: "ent:llc", to: "out:ops", value: 300 },
      { from: "ent:il", to: "out:ops", value: 100 },
    ],
    { width: 720, height: 360, surplus: meta.surplus, deficit: meta.deficit, taxReserve: 300 },
  );
  const tax = r.nodes.find((n) => n.key === "~tax-reserve");
  const spend = r.nodes.find((n) => n.key === "~spendable");
  expect(tax).toBeDefined();
  expect(spend).toBeDefined();
  near(tax!.value, 300);
  near(spend!.value, 900);
  near(
    r.nodes.filter((n) => n.col === 0).reduce((a, n) => a + n.value, 0),
    r.total,
  );
  near(
    r.nodes.filter((n) => n.col === 1).reduce((a, n) => a + n.value, 0),
    r.total,
  );
  near(
    r.nodes.filter((n) => n.col === 2).reduce((a, n) => a + n.value, 0),
    r.total,
  );
});
