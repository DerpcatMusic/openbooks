import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vite-plus/test";
import { il } from "@openbooks/country-il";
import { us } from "@openbooks/country-us";
import en from "./en.ts";
import he from "./he.ts";
import { moneyText } from "../ui/money.ts";

// A key without a text shows itself on screen ("common.download"), so every t("…") in the app must exist in both languages.
test("every text the app asks for exists in English and Hebrew", () => {
  const src = join(import.meta.dirname, "../..");
  const files = readdirSync(src, { recursive: true, encoding: "utf8" }).filter(
    (f) => /\.(svelte|ts)$/.test(f) && !/\.test\.ts$|locales\/|i18n\.svelte\.ts$/.test(f),
  );
  const asked = files.flatMap((f) =>
    [...readFileSync(join(src, f), "utf8").matchAll(/(?<![\w.$])t\("([a-zA-Z][\w-]*(?:\.[\w:-]+)+)"/g)].map((m) => `${f}: ${m[1]}`),
  );
  expect(asked.length).toBeGreaterThan(500);
  for (const texts of [
    { ...en, ...il.strings.en, ...us.strings.en },
    { ...he, ...il.strings.he, ...us.strings.he },
  ] as Record<string, unknown>[])
    expect(asked.filter((k) => !(k.split(": ")[1]! in texts))).toEqual([]);
});
test("whole amounts are rounded, not cut", () => {
  expect(moneyText(10.65, "USD", false)).toBe("$11");
  expect(moneyText(-10.65, "USD", false)).toBe("−$11");
  expect(moneyText(10.65, "USD")).toBe("$10.65");
});
