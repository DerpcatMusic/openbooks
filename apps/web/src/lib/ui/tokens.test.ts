// The design system stays small: screens use the tokens in app.css, never their own sizes or colours.
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vite-plus/test";

const SRC = new URL("../../", import.meta.url);
/** Paper has its own units: printed pages and the invoice document. */
const PAPER = /^routes\/(print|invoices\/\[id\]\/doc)\//;
const screens = (readdirSync(SRC, { recursive: true }) as string[]).filter((f) => f.endsWith(".svelte") && !PAPER.test(f));
const hits = (re: RegExp) =>
  screens.flatMap((f) => [...readFileSync(new URL(f.split("/").map(encodeURIComponent).join("/"), SRC), "utf8").matchAll(re)].map((m) => `${f}: ${m[0]}`));

describe("design tokens", () => {
  it("no class carries its own pixels or colour", () => expect(hits(/[\w:-]+-\[[^\]"'\s]*(?:\d(?:px|pt)|#[\da-f]{3,8}|rgb|hsl)[^\]"'\s]*\]/gi)).toEqual([]));
  it("only the tokens of app.css: Tailwind's own type, weights and corners are off", () =>
    expect(
      hits(/(?<![\w-])(?:text-(?:xs|sm|base|lg|[2-9]xl)|font-(?:medium|semibold)|rounded-(?:sm|md|lg|xl|[23]xl)|max-w-(?:xs|sm|md|lg|xl|[2-7]xl))(?![\w-])/g),
    ).toEqual([]));
  it("every token comes from Spectrum", () => {
    const css = readFileSync(new URL("app.css", SRC), "utf8"),
      gen = readFileSync(new URL("spectrum.gen.css", SRC), "utf8");
    expect([...css.matchAll(/var\((--s2-[\w-]+)\)/g)].map((m) => m[1]!).filter((n) => !gen.includes(`${n}:`))).toEqual([]);
    expect(css.match(/#[\da-f]{3,8}\b|rgba?\(/gi) ?? []).toEqual([]);
  });
});
