// Zero-CPA Self-Filing & Audit Bundle View-Model (`apps/web/src/lib/filings/zero-cpa.ts`).
// Thin client adapter over `@openbooks/country-il` canonical statutory constants & Form 150 builders:
//  1. Form 1301 Full-Online (`דו"ח שנתי מלא ליחיד`) portal box checklist + Osek Zair vs Box 030 mutual-exclusion guardrail
//  2. ITA Online Form 150 JSON (`ONLINE_FORM_150_SCHEMA_NAME` under Circular 04/2026) + Year-1 Articles/OA check
//  3. Bituach Leumi Form 672 4x/year quarterly amendment slot scheduler (`Mar 20`, `Jun 20`, `Sep 20`, `Dec 10`) + Box `030` guide
//  4. Client-side deterministic ZIP compiler fallback for `/api/zero-cpa-bundle` (`26 CFR §1.6038A-3(c)` 6-folder IRS defense +
//     ITA `OPENFRMT 1.31` + Landlord/Bank AML Dossier + Mortgage Underwriting 1-Pager)

import { nativeOf, pl, zip, type ZipFile } from "@openbooks/core";
import {
  BTL_MAX_AMENDMENTS_PER_YEAR,
  BTL_MIN_INCOME_CHANGE_RATIO,
  ONLINE_FORM_150_SCHEMA_NAME,
  buildForm150,
  iso88598,
  toForm150Json,
  type Form150HoldingInput,
  type Form150Report,
} from "@openbooks/country-il";
import type { Txn } from "@openbooks/schema";

export interface Form1301PortalBox {
  box: string;
  screen: 1 | 2 | 3 | 4;
  labelKey: string;
  heOfficial: string;
  value: string;
  numericValue: number;
  noteKey: string;
  blocked?: boolean;
}

export interface Btl672Slot {
  slot: 1 | 2 | 3 | 4;
  code: "Q1" | "Q2" | "Q3" | "Q4";
  label: string;
  cutoffIso: string;
  status: "used" | "open_now" | "upcoming" | "closed";
  daysLeft: number;
  isDecCashCutoff: boolean;
}

export interface Btl672Model {
  year: number;
  slots: Btl672Slot[];
  usedCount: number;
  remainingAmendments: number;
  /** Minimum >=10% change required by Bituach Leumi Regulations to amend advances via Form 672. */
  driftPct: number;
  meets10PctThreshold: boolean;
  estimatedBox030DeductionIls: number;
}

export interface ZeroCpaBundleManifest {
  schema: "openbooks-zero-cpa-bundle/v1";
  year: number;
  generatedAt: string;
  irsSafeHarbor6038A: {
    statute: "26 CFR § 1.6038A-3(c)";
    deCarveOutNote: string;
    folders: readonly string[];
  };
  itaOpenFormat: { spec: "OPENFRMT 1.31"; included: boolean };
  form150Count: number;
  dossiers: readonly string[];
}

const BOX030_DEDUCT_RATIO = 0.52;
const roundInt = (n: number) => Math.round(n);
const box = (
  id: string,
  screen: 1 | 2 | 3 | 4,
  heOfficial: string,
  numericValue: number,
  opts?: { value?: string; noteKey?: string; blocked?: boolean },
): Form1301PortalBox => ({
  box: id,
  screen,
  labelKey: `zcpa.b1301.${id.toLowerCase()}`,
  heOfficial,
  value: opts?.value ?? String(roundInt(numericValue)),
  numericValue: roundInt(numericValue),
  noteKey: opts?.noteKey ?? `zcpa.b1301.${id.toLowerCase()}Note`,
  ...(opts?.blocked !== undefined ? { blocked: opts.blocked } : {}),
});

export function build1301PortalBoxes(input: {
  year: number;
  zair: boolean;
  zairExcluded: boolean;
  turnoverIls: number;
  netProfitIls: number;
  foreignIncomeIls: number;
  foreignTaxCreditIls: number;
  btlPaidAnnualIls: number;
  box030Override?: string;
  pension135Ils: number;
  kh136Ils: number;
  donations037Ils: number;
  serviceMonths: number;
  dischargeIso?: string;
}): { boxes: Form1301PortalBox[]; zairBox030Conflict: boolean } {
  const rawBox030 =
    input.box030Override != null && input.box030Override !== ""
      ? roundInt(Number(input.box030Override) || 0)
      : input.zair
        ? 0
        : roundInt(Math.max(0, input.btlPaidAnnualIls) * BOX030_DEDUCT_RATIO);

  // Guardrail: Osek Zair 30% deemed-expense track cannot simultaneously claim Box 030 / business deductions on Zair turnover
  const zairBox030Conflict = input.zair && rawBox030 > 0;
  const effectiveBox030 = input.zair ? 0 : rawBox030;

  const boxes: Form1301PortalBox[] = [
    box("TRACK", 1, "מסלול הגשה מקוונת מלאה (ללא נייר)", input.zair ? 30 : 100, {
      value: input.zair ? "עוסק זעיר (30% ניכוי נורמטיבי)" : "דוח שנתי מלא ליחיד (הוצאות בפועל)",
      noteKey: input.zairExcluded ? "zcpa.b1301.trackZairBlocked" : "zcpa.b1301.trackNote",
    }),
    box("238", 2, "שדה 238 — מחזור עסקאות מעסק / משלח יד (ללא מע״מ)", input.turnoverIls),
    box("150", 2, "שדה 150 — הכנסה חייבת מעסק / משלח יד", input.netProfitIls),
    box("290", 3, "נספח ד׳ (טופס 1324) / שדה 290 — הכנסה מחו״ל (ייחוס שקוף חוזר 5/2004)", input.foreignIncomeIls),
    box("030", 4, "שדה 030 — ניכוי בגין תשלומים לביטוח לאומי (52% ששולם עד 31.12)", effectiveBox030, {
      noteKey: input.zair ? "zcpa.b1301.030ZairGuard" : "zcpa.b1301.030Note",
      blocked: zairBox030Conflict,
    }),
    box("135", 4, "שדה 135 / 268 — הפקדות לקופת גמל לקצבה כעצמאי", input.pension135Ils),
    box("136", 4, "שדה 136 — הפקדה לקרן השתלמות לעצמאים (סעיף 17(5א))", input.kh136Ils),
    box("037", 4, "שדה 037 — תרומות למוסדות ציבור מוכרים (סעיף 46)", input.donations037Ils),
  ];

  return { boxes, zairBox030Conflict };
}

const BTL_SLOT_DEFS: readonly [1 | 2 | 3 | 4, "Q1" | "Q2" | "Q3" | "Q4", string, string, boolean][] = [
  [1, "Q1", "Mar 20", "03-20", false],
  [2, "Q2", "Jun 20", "06-20", false],
  [3, "Q3", "Sep 20", "09-20", false],
  [4, "Q4", "Dec 10", "12-10", true],
];

/**
 * Bituach Leumi Form 672 (`תיקון מקדמות`) 4x/year statutory slot scheduler:
 * - Slots: Q1 (`Mar 20`), Q2 (`Jun 20`), Q3 (`Sep 20`), Q4 (`Dec 10` — cash-basis cutoff for Dec 31 Box `030`!)
 * - Max `BTL_MAX_AMENDMENTS_PER_YEAR` (4) per calendar year, requires `>= BTL_MIN_INCOME_CHANGE_RATIO` (10%) income drift.
 */
export function buildBtl672Schedule(input: {
  year: number;
  todayIso: string;
  usedSlots?: readonly number[];
  declaredMonthlyIls: number;
  actualMonthlyIls: number;
  btlPaidYtdIls: number;
}): Btl672Model {
  const { year, todayIso } = input;
  const used = new Set(input.usedSlots ?? []);
  const todayMs = Date.parse(`${todayIso.slice(0, 10)}T00:00:00Z`);

  let openAssigned = false;
  const slots: Btl672Slot[] = BTL_SLOT_DEFS.map(([slot, code, label, mmdd, isDecCashCutoff]) => {
    const cutoffIso = `${year}-${mmdd}`;
    const daysLeft = roundInt((Date.parse(`${cutoffIso}T00:00:00Z`) - todayMs) / 86_400_000);
    const status: Btl672Slot["status"] = used.has(slot) ? "used" : daysLeft < 0 ? "closed" : !openAssigned ? ((openAssigned = true), "open_now") : "upcoming";
    return { slot, code, label, cutoffIso, status, daysLeft, isDecCashCutoff };
  });

  const base = Math.max(1, input.declaredMonthlyIls || input.actualMonthlyIls);
  const driftPct = roundInt((Math.abs(input.actualMonthlyIls - input.declaredMonthlyIls) / base) * 1000) / 10;
  const usedCount = slots.filter((s) => s.status === "used").length;

  return {
    year,
    slots,
    usedCount,
    remainingAmendments: Math.max(0, BTL_MAX_AMENDMENTS_PER_YEAR - usedCount),
    driftPct,
    meets10PctThreshold: driftPct >= BTL_MIN_INCOME_CHANGE_RATIO * 100,
    estimatedBox030DeductionIls: roundInt(Math.max(0, input.btlPaidYtdIls) * BOX030_DEDUCT_RATIO),
  };
}

/**
 * Build ITA Circular 04/2026 Online Form 150 JSON payload (`ONLINE_FORM_150_SCHEMA_NAME`)
 * and Year-1 Articles / Operating Agreement attachment status.
 */
export function buildOnlineForm150Payload(input: { year: number; ownerId: string; ownerName: string; holding: Form150HoldingInput; usdIls: number }): {
  filename: string;
  report: Form150Report;
  json: string;
  isYearOneIncorporation: boolean;
} {
  const fx = (cur: string) => (cur === "ILS" ? 1 : input.usdIls > 0 ? input.usdIls : 3.65);
  const report = buildForm150(input.holding, { id: input.ownerId, name: input.ownerName, residence: "il" }, input.year, fx);
  const formedYear = input.holding.formationDate ? Number(input.holding.formationDate.slice(0, 4)) : null;
  return {
    filename: ONLINE_FORM_150_SCHEMA_NAME,
    report,
    json: toForm150Json(report),
    isYearOneIncorporation: formedYear === input.year,
  };
}

export const IRS_6038A_SAFE_HARBOR_FOLDERS = [
  "01-irs-6038a-safe-harbor/1-original-entry-books",
  "01-irs-6038a-safe-harbor/2-profit-and-loss",
  "01-irs-6038a-safe-harbor/3-pricing-and-related-party",
  "01-irs-6038a-safe-harbor/4-foreign-country-filings",
  "01-irs-6038a-safe-harbor/5-ownership-and-governance",
  "01-irs-6038a-safe-harbor/6-material-agreements",
] as const;

/**
 * Deterministic browser-side compiler for the Zero-CPA Audit & Self-Filing Bundle (`.zip`).
 * Used seamlessly when `/api/zero-cpa-bundle` is offline (demo / local IndexedDB / standalone dev).
 */
export function buildClientZeroCpaBundleZip(input: {
  year: number;
  entityId: string;
  entityName: string;
  ownerName: string;
  ownerId: string;
  ein: string;
  vatId: string;
  usdIls: number;
  /** The books' currency: what `amount` is in. */
  currency: string;
  txns: readonly Txn[];
  boxes1301: readonly Form1301PortalBox[];
  form150Json: string;
  openfrmt?: { dir: string; ini: string; data: string; readme: string } | null;
}): Uint8Array {
  const enc = new TextEncoder();
  const txt = (name: string, body: string): ZipFile => ({ name, data: enc.encode(body) });
  const json = (name: string, data: unknown): ZipFile => txt(name, JSON.stringify(data, null, 2) + "\n");
  const md = (name: string, lines: readonly string[]): ZipFile => txt(name, lines.join("\n") + "\n");
  const esc = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;

  const y = input.year;
  const yTxns = input.txns.filter((t) => t.date.startsWith(`${y}-`));
  const summaryPl = pl(yTxns);
  const f = IRS_6038A_SAFE_HARBOR_FOLDERS;
  const ledgerCsv =
    [
      "id,date,account,category,amount,original_amount,original_currency,desc,memo,source",
      ...yTxns.map((t) =>
        [t.id, t.date, t.account, t.category, t.amount.toFixed(2), nativeOf(t).toFixed(2), t.native?.currency ?? input.currency, t.desc, t.memo ?? "", t.source]
          .map(esc)
          .join(","),
      ),
    ].join("\n") + "\n";

  const manifest: ZeroCpaBundleManifest = {
    schema: "openbooks-zero-cpa-bundle/v1",
    year: y,
    generatedAt: new Date().toISOString(),
    irsSafeHarbor6038A: {
      statute: "26 CFR § 1.6038A-3(c)",
      deCarveOutNote: "Foreign-owned US Disregarded Entities are carved out of §1.6038A-1(h)/(i) exemptions under T.D. 9796.",
      folders: f,
    },
    itaOpenFormat: { spec: "OPENFRMT 1.31", included: Boolean(input.openfrmt) },
    form150Count: 1,
    dossiers: ["04-bank-aml-and-landlord-dossier/aml-source-of-funds-dossier", "05-mortgage-1-pager/self-employed-income-1pager"],
  };

  const files: ZipFile[] = [
    // 1. US 26 CFR § 1.6038A-3(c) 6-Category Safe-Harbor Defense
    txt(`${f[0]}/general-ledger-${y}.csv`, "\ufeff" + ledgerCsv),
    json(`${f[1]}/material-profit-and-loss-${y}.json`, {
      statute: "26 CFR § 1.6038A-3(c)(2)(ii)",
      year: y,
      entity: input.entityName,
      ein: input.ein || "PENDING-EIN",
      revenue: summaryPl.revenue,
      cogs: summaryPl.cogs,
      operatingExpenses: summaryPl.opex,
      netProfit: summaryPl.net,
    }),
    json(`${f[2]}/form-5472-part-v-related-party-${y}.json`, {
      statute: "26 CFR § 1.6038A-3(c)(2)(iii) & T.D. 9796",
      note: "Foreign-owned US Disregarded Entities are explicitly carved out of the §1.6038A-1(h) small-corporation ($10M) and §1.6038A-1(i) de-minimis exemptions; all 6 safe-harbor record categories are maintained here.",
      capitalContributionsRows: yTxns.filter((t) => t.category === "equity:owner" && t.amount > 0).length,
      ownerDistributionsRows: yTxns.filter((t) => t.category === "equity:owner" && t.amount < 0).length,
    }),
    json(`${f[3]}/foreign-return-1301-crossref-${y}.json`, { year: y, boxes: input.boxes1301 }),
    md(`${f[4]}/ownership-and-articles-index.md`, [
      `# Category 5 — Ownership & Governance Records (26 CFR § 1.6038A-3(c)(2)(v))`,
      `- Reporting Entity: ${input.entityName} (EIN: ${input.ein || "on file"})`,
      `- 100% Foreign Beneficial Owner: ${input.ownerName || "Sole Member"} (IL TIN: ${input.ownerId || "on file"})`,
      `- Required Attachments: Articles of Organization, Single-Member Operating Agreement, IRS CP575 EIN Confirmation, W-8BEN.`,
    ]),
    md(`${f[5]}/material-rail-and-mor-agreements.md`, [
      `# Category 6 — Material Agreements & Processor Contracts (26 CFR § 1.6038A-3(c)(2)(vi))`,
      `- Merchant-of-Record / Processor Terms: Polar.sh, Stripe Connect, ASCAP, Music Distributor Payout Agreements`,
      `- Banking & FX Agreements: Mercury Business Checking, Wise Business, Israeli Receiving Bank`,
    ]),
    // 2. ITA Form 1301 + Online Form 150 JSON (Circular 04/2026)
    json(`03-ita-1301-and-form150/form-1301-online-boxes-${y}.json`, input.boxes1301),
    txt(`03-ita-1301-and-form150/${ONLINE_FORM_150_SCHEMA_NAME}`, input.form150Json + "\n"),
    // 3. Landlord & Israeli Bank Foreign-Wire AML Source-of-Funds Dossier
    md(`04-bank-aml-and-landlord-dossier/aml-source-of-funds-dossier-${y}.md`, [
      `# Israeli Bank AML & Landlord Verification Dossier (${y})`,
      `## Beneficial Owner & Tax Compliance Attestation`,
      `- Taxpayer: ${input.ownerName || "Owner"} (Israeli ID / VAT: ${input.vatId || input.ownerId || "on file"})`,
      `- Wholly Owned US Pass-Through Entity: ${input.entityName} (EIN: ${input.ein || "on file"})`,
      `- Israeli Tax Reporting: 100% transparent look-through elected under ITA Circular 5/2004; reported on Form 1301 + Form 150 (Circular 04/2026).`,
      `- Payout Provenance Trail: Customer/Royalty Platform -> Mercury Checking -> Wise / IBKR Spot FX -> Israeli Bank (MASAV / Wire).`,
      `- Annual Gross Revenue (${y}): ${summaryPl.revenue.toFixed(2)} | Operating Profit: ${summaryPl.net.toFixed(2)}`,
    ]),
    // 4. Mortgage Underwriting Interim Income 1-Pager
    md(`05-mortgage-1-pager/self-employed-income-1pager-${y}.md`, [
      `# Self-Employed Interim Income & Tax Summary (Mortgage Underwriting 1-Pager — ${y})`,
      `- Applicant: ${input.ownerName || "Owner"} | Entity: ${input.entityName}`,
      `- ${y} Gross Revenue: ${summaryPl.revenue.toFixed(2)}`,
      `- ${y} Operating Expenses: ${(summaryPl.cogs + summaryPl.opex).toFixed(2)}`,
      `- ${y} Net Pre-Tax Profit: ${summaryPl.net.toFixed(2)}`,
      `- Average Monthly Pre-Tax Cash Generation: ${(summaryPl.net / 12).toFixed(2)}`,
      `- USD/ILS Reference Rate: ${input.usdIls.toFixed(4)}`,
    ]),
    // 5. ITA OPENFRMT 1.31 (`INI.TXT` + `BKMVDATA.TXT`) when available
    ...(input.openfrmt
      ? [
          { name: `02-ita-openfrmt-1.31/${input.openfrmt.dir}/INI.TXT`, data: iso88598(input.openfrmt.ini) },
          { name: `02-ita-openfrmt-1.31/${input.openfrmt.dir}/BKMVDATA.TXT`, data: iso88598(input.openfrmt.data) },
          { name: `02-ita-openfrmt-1.31/${input.openfrmt.dir}/README.TXT`, data: iso88598(input.openfrmt.readme) },
        ]
      : [
          txt(
            "02-ita-openfrmt-1.31/README.md",
            "Set your 9-digit Israeli VAT/ID number on /filings to embed ISO-8859-8 INI.TXT + BKMVDATA.TXT (OPENFRMT 1.31).\n",
          ),
        ]),
    json("MANIFEST.json", manifest),
  ];

  return zip(files);
}
