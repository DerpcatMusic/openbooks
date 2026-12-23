// The answers the US packet (5472 + 1120) needs from its owner: the one list the fields, the paper and the full editor share.
import type { PartVIIAnswers } from "@openbooks/country-us";
import { has, t } from "#lib/i18n.svelte.ts";
import type { IconName } from "#lib/ui/icons.ts";

export type FieldDef = readonly [key: string, type: "text" | "date", dir: "auto" | "ltr"];
export const SECTIONS: readonly { id: "company" | "owner" | "countries"; icon: IconName; fields: readonly FieldDef[] }[] = [
  {
    id: "company",
    icon: "bank",
    fields: [
      ["legalName", "text", "ltr"],
      ["ein", "text", "ltr"],
      ["state", "text", "ltr"],
      ["formed", "date", "ltr"],
      ["address", "text", "ltr"],
      ["cityStateZip", "text", "ltr"],
      ["business", "text", "ltr"],
      ["naics", "text", "ltr"],
    ],
  },
  {
    id: "owner",
    icon: "user",
    fields: [
      ["ownerLegalName", "text", "ltr"],
      ["ownerAddress", "text", "ltr"],
      ["ownerTin", "text", "ltr"],
      ["ownerReferenceId", "text", "ltr"],
      ["ownerUsTin", "text", "ltr"],
    ],
  },
  {
    id: "countries",
    icon: "plane",
    fields: [
      ["ownerCountry", "text", "ltr"],
      ["ownerCitizenship", "text", "ltr"],
      ["ownerResidence", "text", "ltr"],
      ["ownerBusinessCountry", "text", "ltr"],
      ["businessCountries", "text", "ltr"],
      ["taxReturnCountry", "text", "ltr"],
    ],
  },
];
/** What the form writes when an answer is left empty. */
const FALLBACK: Readonly<Record<string, string>> = {
  ownerLegalName: "owner",
  ownerCitizenship: "ownerCountry",
  ownerResidence: "ownerCountry",
  ownerBusinessCountry: "ownerCountry",
};
export const answer = (p: Record<string, unknown>, key: string): string | boolean | undefined =>
  /^q\d/.test(key) ? (p.partVII as PartVIIAnswers | undefined)?.[key as keyof PartVIIAnswers] : String(p[key] || p[FALLBACK[key] ?? ""] || "");
/** The profile change that saves one answer. */
export const change = (p: Record<string, unknown>, key: string, v: string | boolean) =>
  typeof v === "boolean" ? { partVII: { ...(p.partVII as object | undefined), [key]: v } } : { [key]: v };
export const labelOf = (key: string) => {
  for (const k of [`legal.5472.${key}`, `us.5472.${key}`, `taxUS.f.${key}`]) if (has(k)) return t(k);
  return key;
};
