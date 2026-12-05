// Israel country pack: osek patur / zair / murshe and Ltd; residence pack for Israeli residents (cross-border with foreign entities).
import { pickTable, type CountryPack, type PlaybookItem } from "@openbooks/core";
import { DeductionTable } from "@openbooks/schema";
import { Schema } from "effect";
import playbook from "../playbook.json";
import deductions from "../tables/deductions.json";
import en from "../strings/en.json";
import he from "../strings/he.json";
import t2024 from "../tables/2024.json";
import t2025 from "../tables/2025.json";
import t2026 from "../tables/2026.json";
import { ilCrossBorder } from "./crossborder.ts";
import { ilDeadlines, type IlFacts } from "./deadlines.ts";
import { manifest, vatRegistered } from "./manifest.ts";
import { IlTable, isComplete } from "./schema.ts";

const decode = Schema.decodeUnknownSync(IlTable);
const tables: Record<number, IlTable> = { 2024: decode(t2024), 2025: decode(t2025), 2026: decode(t2026) }; // a new year = a new JSON file + one line here

export const il: CountryPack<IlTable> = {
  manifest,
  tables,
  table: (y) => pickTable(tables, y),
  playbook: playbook as PlaybookItem[],
  deductions: Schema.decodeUnknownSync(DeductionTable)(deductions),
  strings: { en, he },
  deadlines: (y, facts) => ilDeadlines(y, facts as IlFacts),
  crossBorder(person, y, home, foreign, fx) {
    const T = pickTable(tables, y);
    if (!T.brackets?.length || !T.point) throw new Error(`il ${T.year}: tax table lacks brackets/point`);
    return ilCrossBorder(T, person, y, home, foreign, fx);
  },
};

export { manifest, vatRegistered };
export * from "./advisor.ts";
export * from "./calc.ts";
export * from "./crossborder.ts";
export * from "./form150.ts";
export * from "./forms.ts";
export * from "./withholding.ts";
export * from "./schema.ts";
export * from "./poster.ts";
export * from "./catalog.ts";
export * from "./calendar.ts";
export * from "./deadlines.ts";
export * from "./vat.ts";
export * from "./pcn874.ts";
export * from "./openfrmt.ts";
export * from "./advances.ts";
export * from "./depreciation.ts";
export * from "./filings.ts";
export * from "./moves.ts";
export * from "./zero-cpa.ts";
