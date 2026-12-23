import { readFileSync } from "node:fs";
import { PDFDocument } from "pdf-lib";
import { afterAll, beforeAll, expect, test } from "vite-plus/test";
import { SECTIONS } from "./fields.ts";
import { fill1301, marks, ON_PAPER, spots1301 } from "./pdf.ts";

const real = globalThis.fetch;
beforeAll(() => void (globalThis.fetch = (async (u: string) => new Response(readFileSync(new URL(u)))) as unknown as typeof fetch));
afterAll(() => void (globalThis.fetch = real));

test("every 1301 box the app fills has its place on the paper", () => {
  expect(SECTIONS.flatMap((s) => s.fields.map((f) => f.key)).filter((k) => !ON_PAPER.has(k))).toEqual([]);
});
test("no two boxes overlap, and all are on the page", () => {
  for (const [i, a] of spots1301.entries()) {
    expect(a.x >= 0 && a.y >= 0 && a.x + a.w <= 1 && a.y + a.h <= 1, a.key).toBe(true);
    for (const b of spots1301.slice(i + 1))
      if (a.page === b.page)
        expect(a.x + a.w <= b.x + 1e-3 || b.x + b.w <= a.x + 1e-3 || a.y + a.h <= b.y + 1e-3 || b.y + b.h <= a.y + 1e-3, `${a.key} ${b.key}`).toBe(true);
  }
});
test("money is grouped, ID numbers are not, empty boxes stay empty", () => {
  const v = { "150": "18414", id: "123456782", "020": "X", "136": "20566" } as Record<string, string>;
  expect(marks((k) => v[k] ?? "").map((m) => m.text)).toEqual(expect.arrayContaining(["18,414", "123456782", "X", "20,566"]));
  expect(marks(() => "")).toEqual([]);
});
test("the filled return is the official four pages", async () => {
  const v = Object.fromEntries([...ON_PAPER].map((k) => [k, "12345"]));
  const doc = await PDFDocument.load(await fill1301((k) => v[k] ?? ""));
  expect(doc.getPageCount()).toBe(4);
});
test("each box added by hand sits on its own printed line", async () => {
  const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const keys = ["112", "136", "135", "030", "036", "268", "037"],
    bytes = await fill1301((k) => (keys.includes(k) ? `7${k}7` : ""));
  const pdf = await getDocument({ data: bytes, verbosity: 0 }).promise;
  const text = (await Promise.all([3, 4].map(async (n) => (await (await pdf.getPage(n)).getTextContent()).items))).map((p) =>
    p.flatMap((i) => ("str" in i ? [{ s: i.str.trim(), y: i.transform[5] as number }] : [])),
  );
  for (const k of keys) {
    const [page, mark] = text.flatMap((p) => p.filter((i) => i.s.replace(/,/g, "") === `7${k}7`).map((i) => [p, i] as const))[0]!;
    expect(
      page.some((i) => i.s === k && Math.abs(i.y - mark.y) < 6),
      k,
    ).toBe(true);
  }
});
