// The one table of banks and their login fields (port of web/src/lib/connect.js). Key = the connector's provider ("mercury",
// "stripe", "polar", "onezero") or the israeli-bank-scrapers companyId; fields must match that library's loginFields for the company.
// Labels and names are translated where read (getters), since this table is built once at load.
import { t } from "#lib/i18n.svelte.ts";

export type Group = "us" | "pay" | "agg" | "il-bank" | "il-card";
export interface LoginField {
  key: string;
  type: "text" | "password" | "email" | "tel";
  kind?: "select" | "textarea";
  options?: readonly { value: string; label: string }[];
  inputmode?: "numeric";
  placeholder?: string;
  mono?: boolean;
  autoDir?: boolean;
  readonly label: string;
}
export interface Provider {
  readonly name: string;
  group: Group;
  otp?: boolean;
  oauthReconnect?: boolean;
  whatKey?: string;
  hintKey?: string;
  steps?: readonly string[];
  submitKey?: string;
  fields: LoginField[];
}

const ENV_OPTS = [
  { value: "", label: "…" },
  { value: "sandbox", label: "sandbox" },
  { value: "production", label: "production" },
] as const;

const F: Record<string, Partial<LoginField>> = {
  token: { type: "password", placeholder: "secret-token:mercury_production_…", mono: true },
  stripeKey: { type: "password", placeholder: "rk_live_…", mono: true },
  polarToken: { type: "password", placeholder: "polar_oat_…", mono: true },
  email: { type: "email" },
  password: { type: "password" },
  phoneNumber: { type: "tel", placeholder: "+972 50 123 4567" },
  id: { inputmode: "numeric" },
  nationalID: { inputmode: "numeric" },
  card6Digits: { inputmode: "numeric" },
  secret: { type: "password" },
  env: { kind: "select", options: ENV_OPTS, placeholder: "production or sandbox" },
  setupToken: { type: "password", mono: true },
  wiseToken: { type: "password", mono: true },
  appId: { mono: true },
  privateKey: { kind: "textarea", mono: true, placeholder: "-----BEGIN PRIVATE KEY-----" },
  country: { placeholder: "FI, DE, GB…" },
  username: { autoDir: true },
  userCode: { autoDir: true },
};
const GROUP_WHAT: Record<Group, string> = {
  us: "connections.what.mercury",
  pay: "connections.what.stripe",
  agg: "banks.what.simplefin",
  "il-bank": "connections.what.ilBank",
  "il-card": "connections.what.ilCard",
};
const steps = (prefix: string) => [`connections.${prefix}1`, `connections.${prefix}2`, `connections.${prefix}3`] as const;
const p = (id: string, group: Group, fields: string, extra: Omit<Provider, "name" | "group" | "fields"> = {}): Provider => ({
  get name() {
    return t(`connect.p.${id}`);
  },
  group,
  ...extra,
  fields: fields.split(" ").map((key) => ({
    key,
    type: "text",
    ...F[key],
    get label() {
      return t(`connect.f.${key}`);
    },
  })),
});
export const PROVIDERS: Record<string, Provider> = {
  mercury: p("mercury", "us", "token", { whatKey: "connections.what.mercury", steps: steps("mercury") }),
  plaid: p("plaid", "us", "clientId secret env", { whatKey: "connections.what.plaid", hintKey: "connections.plaidHint", submitKey: "connections.plaidNext" }),
  stripe: p("stripe", "pay", "stripeKey", { whatKey: "connections.what.stripe", steps: steps("stripe") }),
  polar: p("polar", "pay", "polarToken", { whatKey: "connections.what.polar", steps: steps("polar") }),
  simplefin: p("simplefin", "agg", "setupToken", { whatKey: "banks.what.simplefin", hintKey: "banks.hint.simplefin" }),
  wise: p("wise", "agg", "wiseToken", { whatKey: "banks.what.wise", hintKey: "banks.hint.wise" }),
  enablebanking: p("enablebanking", "agg", "appId privateKey country bank", {
    whatKey: "banks.what.enablebanking",
    hintKey: "banks.hint.enablebanking",
    oauthReconnect: true,
  }),
  onezero: p("onezero", "il-bank", "email password phoneNumber", { otp: true, whatKey: "connections.what.onezero", hintKey: "connections.onezeroHint" }),
  hapoalim: p("hapoalim", "il-bank", "userCode password"),
  leumi: p("leumi", "il-bank", "username password"),
  discount: p("discount", "il-bank", "id password num"),
  mizrahi: p("mizrahi", "il-bank", "username password"),
  beinleumi: p("beinleumi", "il-bank", "username password"),
  mercantile: p("mercantile", "il-bank", "id password num"),
  otsarHahayal: p("otsarHahayal", "il-bank", "username password"),
  massad: p("massad", "il-bank", "username password"),
  union: p("union", "il-bank", "username password"),
  yahav: p("yahav", "il-bank", "username nationalID password"),
  pagi: p("pagi", "il-bank", "username password"),
  max: p("max", "il-card", "username password"),
  visaCal: p("visaCal", "il-card", "username password"),
  isracard: p("isracard", "il-card", "id card6Digits password"),
  amex: p("amex", "il-card", "id card6Digits password"),
  behatsdaa: p("behatsdaa", "il-card", "id password"),
  beyahadBishvilha: p("beyahadBishvilha", "il-card", "id password"),
};
export const GROUPS: [Group, string][] = [
  ["us", "connect.g.us"],
  ["pay", "connect.g.pay"],
  ["agg", "banks.g.agg"],
  ["il-bank", "connect.g.ilBank"],
  ["il-card", "connect.g.ilCard"],
];
export const providerWhatKey = (type: string) => {
  const pv = PROVIDERS[type];
  return pv?.whatKey ?? (pv ? GROUP_WHAT[pv.group] : "");
};
export const providerIcon = (type: string): "wallet" | "bank" => (PROVIDERS[type]?.group === "il-card" || PROVIDERS[type]?.group === "pay" ? "wallet" : "bank");
/** "hapoalim:2" → "Bank Hapoalim (2)" */
export const providerName = (key: string) => {
  const [k = "", n] = key.split(":");
  return (PROVIDERS[k]?.name ?? k) + (n ? ` (${n})` : "");
};
/** Smart-default entity for a new bank connection based on provider region. */
export function defaultEntityForProvider(
  group: Group,
  entities: readonly { id: string; kind?: string; currency?: string; types?: Record<string, string> }[],
  fallbackEntity: string,
): string {
  const isUs = (e: (typeof entities)[number]) =>
    Boolean(e.kind?.startsWith("us") || e.currency === "USD" || Object.values(e.types ?? {}).some((t) => /^(us|llc-|[cs]-corp)/.test(t)));
  const isIl = (e: (typeof entities)[number]) =>
    Boolean(e.kind?.startsWith("il") || e.currency === "ILS" || Object.values(e.types ?? {}).some((t) => /^(il|osek-|ltd)/.test(t)));
  if (group === "us") return entities.find(isUs)?.id ?? fallbackEntity;
  if (group === "il-bank" || group === "il-card") return entities.find(isIl)?.id ?? fallbackEntity;
  return fallbackEntity;
}

export { formatPhoneInput, normalizePhone } from "./phone.ts";

// ---------- CSV from any bank: map columns once, saved as a profile in doc "csv-profiles" ----------
/** UTF-8 (BOM dropped), else Windows-1255, which older Israeli bank exports use. The server decodes files the same way. */
export async function readText(file: Blob) {
  const b = await file.arrayBuffer();
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(b);
  } catch {
    return new TextDecoder("windows-1255").decode(b);
  }
}
/** Same rule as the importer's csv signature: a file matches a profile when a row's non-empty cells are exactly these. */
export const headerSignature = (row: readonly string[]) => row.filter(Boolean).join("|");

export type DateFormat = "DD/MM/YYYY" | "MM/DD/YYYY" | "YYYY-MM-DD";
export interface Mapping {
  headerRow: number;
  dateFormat: DateFormat;
  dateCol: number;
  descCol: number | null;
  amountCol: number | null;
  debitCol: number | null;
  creditCol: number | null;
  split: boolean;
  memoCol: number | null;
  refCol: number | null;
  invert: boolean;
}
const find = (cells: readonly string[], re: RegExp) => {
  const i = cells.findIndex((c) => re.test(c));
  return i < 0 ? null : i;
};
const DATE = /date|תאריך|datum|fecha/i,
  AMOUNT = /amount|סכום|bedrag|betrag|importe/i;
/** First guess at the column mapping from the header row `h` (and the row under it, for the date format). */
export function guess(rows: readonly (readonly string[])[], h: number): Mapping {
  const cells = rows[h] ?? [],
    sample = (rows[h + 1] ?? [])[find(cells, DATE) ?? 0] ?? "";
  const [a = 0, b = 0] = sample.split(/[./-]/).map(Number);
  const dateFormat: DateFormat = /^\d{4}/.test(sample)
    ? "YYYY-MM-DD"
    : a > 12
      ? "DD/MM/YYYY"
      : b > 12
        ? "MM/DD/YYYY"
        : /[֐-׿]/.test(cells.join(""))
          ? "DD/MM/YYYY"
          : "MM/DD/YYYY";
  const debitCol = find(cells, /debit|חובה|withdraw|משיכה|charge/i),
    creditCol = find(cells, /credit|זכות|deposit|הפקדה/i),
    amountCol = find(cells, AMOUNT);
  return {
    headerRow: h,
    dateFormat,
    dateCol: find(cells, DATE) ?? 0,
    descCol: find(cells, /desc|תיאור|פרטים|הפעולה|payee|merchant|omschrijving|name|שם/i),
    amountCol,
    debitCol,
    creditCol,
    split: amountCol == null && debitCol != null && creditCol != null,
    memoCol: find(cells, /memo|note|הערה|reference text/i),
    refCol: find(cells, /^ref|reference|אסמכתא|check/i),
    invert: false,
  };
}
/** The stored profile (schema CsvProfile): unused columns are left out rather than null. */
export function toProfile(m: Mapping, header: readonly string[], account: string, name: string) {
  const cols = {
    descCol: m.descCol,
    memoCol: m.memoCol,
    refCol: m.refCol,
    amountCol: m.split ? null : m.amountCol,
    debitCol: m.split ? m.debitCol : null,
    creditCol: m.split ? m.creditCol : null,
  };
  return {
    name: (name || account).trim(),
    account: account.trim(),
    headerSignature: headerSignature(header),
    headerRow: m.headerRow,
    dateCol: m.dateCol,
    dateFormat: m.dateFormat,
    invert: m.invert,
    ...Object.fromEntries(Object.entries(cols).filter(([, v]) => v != null)),
  } as { name: string; account: string; headerSignature: string; headerRow: number; dateCol: number; dateFormat: DateFormat; invert: boolean } & Partial<
    Record<keyof typeof cols, number>
  >;
}
export const canSave = (m: Mapping, p: ReturnType<typeof toProfile>) =>
  !!p.account && p.descCol != null && (m.split ? p.debitCol != null || p.creditCol != null : p.amountCol != null);
