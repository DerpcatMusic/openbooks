// The tax year of every business at once (tool cross_border_tax_audit: the answer the AI gets too), shared by Home and Taxes.
import { api } from "./api.ts";
import { lang } from "./i18n.svelte.ts";
import { S } from "./stores/books.svelte.ts";

export interface Finding {
  code: string;
  entity: string | null;
  title: string;
  detail: string;
}
export interface Deadline {
  entity: string;
  id: string;
  date: string;
  title: string;
  form: string | null;
  status: "done" | "overdue" | "soon" | "upcoming";
  days: number;
}
export interface TaxAudit {
  year: number;
  blockers: Finding[];
  warnings: Finding[];
  deadlines: Deadline[];
  obligations: { entity: string; country: string; form: string; status: "done" | "pending" | "blocked"; why: string }[];
  entities: {
    entity: string;
    country: string;
    businessType: string;
    currency: string;
    uncategorized: number;
    missingReceipts: number;
    form5472Issues: number;
  }[];
  estimatedTaxReserve: {
    currency: string;
    israeliIncomeTax: number;
    bituachLeumiAndHealth: number;
    mandatoryPension: number;
    vatPayable: number;
    usStateAndFederal: number;
    advancesAlreadyPaid: number;
    requiredTaxReserve: number;
  };
}
export const TAX = $state({ audit: null as TaxAudit | null, error: "" });
let asked = 0;
export async function loadAudit(year: number) {
  const mine = ++asked;
  try {
    const a = await api.tool<TaxAudit>(S.e, "cross_border_tax_audit", { year }, lang());
    if (mine === asked) Object.assign(TAX, { audit: a, error: "" });
  } catch (x) {
    if (mine === asked) TAX.error = x instanceof Error ? x.message : String(x); // the browser-only app has no tools: its pages do without
  }
}
/** The date that ends a form's year: not the extension, which only applies after asking for one. */
export const dueOf = (a: TaxAudit, form: string, year: number) => a.deadlines.find((d) => d.form === form.split("+")[0] && d.id.endsWith(`.${year}`));
