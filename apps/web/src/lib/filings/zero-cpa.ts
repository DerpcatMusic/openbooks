// Zero-CPA Self-Filing & Audit Bundle View-Model (`apps/web/src/lib/filings/zero-cpa.ts`).
// Pure, deterministic helpers powering `/filings`:
//  1. Form 1301 Full-Online (`דו"ח שנתי מלא ליחיד`) portal box checklist + Osek Zair vs Box 030 mutual-exclusion guardrail
//  2. ITA Online Form 150 JSON (`עדכון סכמה טופס 150.json` under Circular 04/2026) + Year-1 Articles/OA check
//  3. Bituach Leumi Form 672 4x/year quarterly amendment slot scheduler (`Mar 20`, `Jun 20`, `Sep 20`, `Dec 10`) + Box `030` guide
//  4. Client-side deterministic ZIP compiler fallback for `/api/zero-cpa-bundle` (`26 CFR §1.6038A-3(c)` 6-folder IRS defense +
//     ITA `OPENFRMT 1.31` + Landlord/Bank AML Dossier + Mortgage Underwriting 1-Pager)

import { pl, zip, type ZipFile } from "@openbooks/core";
import { buildForm150, iso88598, toForm150Json, type Form150HoldingInput, type Form150Report } from "@openbooks/country-il";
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
  itaOpenFormat: {
    spec: "OPENFRMT 1.31";
    included: boolean;
  };
  form150Count: number;
  dossiers: readonly string[];
}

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
      ? Math.round(Number(input.box030Override) || 0)
      : input.zair
        ? 0
        : Math.round(Math.max(0, input.btlPaidAnnualIls) * 0.52);

  // Guardrail: Osek Zair 30% deemed-expense track cannot simultaneously claim Box 030 / business deductions on Zair turnover
  const zairBox030Conflict = input.zair && rawBox030 > 0;
  const effectiveBox030 = input.zair ? 0 : rawBox030;

  const boxes: Form1301PortalBox[] = [
    {
      box: "TRACK",
      screen: 1,
      labelKey: "zcpa.b1301.track",
      heOfficial: "מסלול הגשה מקוונת מלאה (ללא נייר)",
      value: input.zair ? "עוסק זעיר (30% ניכוי נורמטיבי)" : "דוח שנתי מלא ליחיד (הוצאות בפועל)",
      numericValue: input.zair ? 30 : 100,
      noteKey: input.zairExcluded ? "zcpa.b1301.trackZairBlocked" : "zcpa.b1301.trackNote",
    },
    {
      box: "238",
      screen: 2,
      labelKey: "zcpa.b1301.238",
      heOfficial: "שדה 238 — מחזור עסקאות מעסק / משלח יד (ללא מע״מ)",
      value: String(Math.round(input.turnoverIls)),
      numericValue: Math.round(input.turnoverIls),
      noteKey: "zcpa.b1301.238Note",
    },
    {
      box: "150",
      screen: 2,
      labelKey: "zcpa.b1301.150",
      heOfficial: "שדה 150 — הכנסה חייבת מעסק / משלח יד",
      value: String(Math.round(input.netProfitIls)),
      numericValue: Math.round(input.netProfitIls),
      noteKey: "zcpa.b1301.150Note",
    },
    {
      box: "290",
      screen: 3,
      labelKey: "zcpa.b1301.290",
      heOfficial: "נספח ד׳ (טופס 1324) / שדה 290 — הכנסה מחו״ל (ייחוס שקוף חוזר 5/2004)",
      value: String(Math.round(input.foreignIncomeIls)),
      numericValue: Math.round(input.foreignIncomeIls),
      noteKey: "zcpa.b1301.290Note",
    },
    {
      box: "030",
      screen: 4,
      labelKey: "zcpa.b1301.030",
      heOfficial: "שדה 030 — ניכוי בגין תשלומים לביטוח לאומי (52% ששולם עד 31.12)",
      value: String(effectiveBox030),
      numericValue: effectiveBox030,
      noteKey: input.zair ? "zcpa.b1301.030ZairGuard" : "zcpa.b1301.030Note",
      blocked: zairBox030Conflict,
    },
    {
      box: "135",
      screen: 4,
      labelKey: "zcpa.b1301.135",
      heOfficial: "שדה 135 / 268 — הפקדות לקופת גמל לקצבה כעצמאי",
      value: String(Math.round(input.pension135Ils)),
      numericValue: Math.round(input.pension135Ils),
      noteKey: "zcpa.b1301.135Note",
    },
    {
      box: "136",
      screen: 4,
      labelKey: "zcpa.b1301.136",
      heOfficial: "שדה 136 — הפקדה לקרן השתלמות לעצמאים (סעיף 17(5א))",
      value: String(Math.round(input.kh136Ils)),
      numericValue: Math.round(input.kh136Ils),
      noteKey: "zcpa.b1301.136Note",
    },
    {
      box: "037",
      screen: 4,
      labelKey: "zcpa.b1301.037",
      heOfficial: "שדה 037 — תרומות למוסדות ציבור מוכרים (סעיף 46)",
      value: String(Math.round(input.donations037Ils)),
      numericValue: Math.round(input.donations037Ils),
      noteKey: "zcpa.b1301.037Note",
    },
  ];

  return { boxes, zairBox030Conflict };
}

/**
 * Bituach Leumi Form 672 (`תיקון מקדמות`) 4x/year statutory slot scheduler:
 * - Slots: Q1 (`Mar 20`), Q2 (`Jun 20`), Q3 (`Sep 20`), Q4 (`Dec 10` — cash-basis cutoff for Dec 31 Box `030`!)
 * - Max 4 amendments per calendar year, max 1 per quarter, requires `>=10%` income drift.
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
  const defs: { slot: 1 | 2 | 3 | 4; code: "Q1" | "Q2" | "Q3" | "Q4"; label: string; mmdd: string; dec?: boolean }[] = [
    { slot: 1, code: "Q1", label: "Mar 20", mmdd: "03-20" },
    { slot: 2, code: "Q2", label: "Jun 20", mmdd: "06-20" },
    { slot: 3, code: "Q3", label: "Sep 20", mmdd: "09-20" },
    { slot: 4, code: "Q4", label: "Dec 10", mmdd: "12-10", dec: true },
  ];

  let openAssigned = false;
  const slots: Btl672Slot[] = defs.map((d) => {
    const cutoffIso = `${year}-${d.mmdd}`;
    const daysLeft = Math.round((Date.parse(`${cutoffIso}T00:00:00Z`) - Date.parse(`${todayIso.slice(0, 10)}T00:00:00Z`)) / 86_400_000);
    let status: Btl672Slot["status"];
    if (used.has(d.slot)) {
      status = "used";
    } else if (daysLeft < 0) {
      status = "closed";
    } else if (!openAssigned) {
      status = "open_now";
      openAssigned = true;
    } else {
      status = "upcoming";
    }
    return {
      slot: d.slot,
      code: d.code,
      label: d.label,
      cutoffIso,
      status,
      daysLeft,
      isDecCashCutoff: Boolean(d.dec),
    };
  });

  const base = Math.max(1, input.declaredMonthlyIls || input.actualMonthlyIls);
  const driftPct = Math.round((Math.abs(input.actualMonthlyIls - input.declaredMonthlyIls) / base) * 1000) / 10;
  const usedCount = slots.filter((s) => s.status === "used").length;

  return {
    year,
    slots,
    usedCount,
    remainingAmendments: Math.max(0, 4 - usedCount),
    driftPct,
    meets10PctThreshold: driftPct >= 10,
    estimatedBox030DeductionIls: Math.round(Math.max(0, input.btlPaidYtdIls) * 0.52),
  };
}

/**
 * Build ITA Circular 04/2026 Online Form 150 JSON payload (`עדכון סכמה טופס 150.json`)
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
  const isYearOneIncorporation = formedYear === input.year;
  return {
    filename: "עדכון סכמה טופס 150.json",
    report,
    json: toForm150Json(report),
    isYearOneIncorporation,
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
 * Used seamlessly when `/api/zero-cpa-bundle` is offline (demo / local IndexedDB / standalone dev)
 * so the 1-Click Download button ALWAYS delivers a complete, verifiable ZIP archive.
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
  txns: readonly Txn[];
  boxes1301: readonly Form1301PortalBox[];
  form150Json: string;
  openfrmt?: { dir: string; ini: string; data: string; readme: string } | null;
}): Uint8Array {
  const enc = new TextEncoder();
  const y = input.year;
  const yTxns = input.txns.filter((t) => t.date.startsWith(`${y}-`));
  const summaryPl = pl(yTxns);
  const nowIso = new Date().toISOString();

  const esc = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const ledgerCsv =
    [
      ["id", "date", "account", "category", "amount", "currency", "desc", "memo", "source"].join(","),
      ...yTxns.map((t) => [t.id, t.date, t.account, t.category, t.amount.toFixed(2), t.currency ?? "", t.desc, t.memo ?? "", t.source].map(esc).join(",")),
    ].join("\n") + "\n";

  const files: ZipFile[] = [
    // 1. US 26 CFR § 1.6038A-3(c) 6-Category Safe-Harbor Defense
    {
      name: `${IRS_6038A_SAFE_HARBOR_FOLDERS[0]}/general-ledger-${y}.csv`,
      data: enc.encode("\ufeff" + ledgerCsv),
    },
    {
      name: `${IRS_6038A_SAFE_HARBOR_FOLDERS[1]}/material-profit-and-loss-${y}.json`,
      data: enc.encode(
        JSON.stringify(
          {
            statute: "26 CFR § 1.6038A-3(c)(2)(ii)",
            year: y,
            entity: input.entityName,
            ein: input.ein || "PENDING-EIN",
            revenue: summaryPl.revenue,
            cogs: summaryPl.cogs,
            operatingExpenses: summaryPl.opex,
            netProfit: summaryPl.net,
          },
          null,
          2,
        ) + "\n",
      ),
    },
    {
      name: `${IRS_6038A_SAFE_HARBOR_FOLDERS[2]}/form-5472-part-v-related-party-${y}.json`,
      data: enc.encode(
        JSON.stringify(
          {
            statute: "26 CFR § 1.6038A-3(c)(2)(iii) & T.D. 9796",
            note: "Foreign-owned US Disregarded Entities are explicitly carved out of the §1.6038A-1(h) small-corporation ($10M) and §1.6038A-1(i) de-minimis exemptions; all 6 safe-harbor record categories are maintained here.",
            capitalContributionsRows: yTxns.filter((t) => t.category === "equity:owner" && t.amount > 0).length,
            ownerDistributionsRows: yTxns.filter((t) => t.category === "equity:owner" && t.amount < 0).length,
          },
          null,
          2,
        ) + "\n",
      ),
    },
    {
      name: `${IRS_6038A_SAFE_HARBOR_FOLDERS[3]}/foreign-return-1301-crossref-${y}.json`,
      data: enc.encode(JSON.stringify({ year: y, boxes: input.boxes1301 }, null, 2) + "\n"),
    },
    {
      name: `${IRS_6038A_SAFE_HARBOR_FOLDERS[4]}/ownership-and-articles-index.md`,
      data: enc.encode(
        [
          `# Category 5 — Ownership & Governance Records (26 CFR § 1.6038A-3(c)(2)(v))`,
          `- Reporting Entity: ${input.entityName} (EIN: ${input.ein || "on file"})`,
          `- 100% Foreign Beneficial Owner: ${input.ownerName || "Sole Member"} (IL TIN: ${input.ownerId || "on file"})`,
          `- Required Attachments: Articles of Organization, Single-Member Operating Agreement, IRS CP575 EIN Confirmation, W-8BEN.`,
        ].join("\n") + "\n",
      ),
    },
    {
      name: `${IRS_6038A_SAFE_HARBOR_FOLDERS[5]}/material-rail-and-mor-agreements.md`,
      data: enc.encode(
        [
          `# Category 6 — Material Agreements & Processor Contracts (26 CFR § 1.6038A-3(c)(2)(vi))`,
          `- Merchant-of-Record / Processor Terms: Polar.sh, Stripe Connect, ASCAP, Music Distributor Payout Agreements`,
          `- Banking & FX Agreements: Mercury Business Checking, Wise Business, Israeli Receiving Bank`,
        ].join("\n") + "\n",
      ),
    },

    // 2. ITA Form 1301 + Online Form 150 JSON (Circular 04/2026)
    {
      name: `03-ita-1301-and-form150/form-1301-online-boxes-${y}.json`,
      data: enc.encode(JSON.stringify(input.boxes1301, null, 2) + "\n"),
    },
    {
      name: `03-ita-1301-and-form150/עדכון סכמה טופס 150.json`,
      data: enc.encode(input.form150Json + "\n"),
    },

    // 3. Landlord & Israeli Bank Foreign-Wire AML Source-of-Funds Dossier
    {
      name: `04-bank-aml-and-landlord-dossier/aml-source-of-funds-dossier-${y}.md`,
      data: enc.encode(
        [
          `# Israeli Bank AML & Landlord Verification Dossier (${y})`,
          `## Beneficial Owner & Tax Compliance Attestation`,
          `- Taxpayer: ${input.ownerName || "Owner"} (Israeli ID / VAT: ${input.vatId || input.ownerId || "on file"})`,
          `- Wholly Owned US Pass-Through Entity: ${input.entityName} (EIN: ${input.ein || "on file"})`,
          `- Israeli Tax Reporting: 100% transparent look-through elected under ITA Circular 5/2004; reported on Form 1301 + Form 150 (Circular 04/2026).`,
          `- Payout Provenance Trail: Customer/Royalty Platform -> Mercury Checking -> Wise / IBKR Spot FX -> Israeli Bank (MASAV / Wire).`,
          `- Annual Gross Revenue (${y}): ${summaryPl.revenue.toFixed(2)} | Operating Profit: ${summaryPl.net.toFixed(2)}`,
        ].join("\n") + "\n",
      ),
    },

    // 4. Mortgage Underwriting Interim Income 1-Pager
    {
      name: `05-mortgage-1-pager/self-employed-income-1pager-${y}.md`,
      data: enc.encode(
        [
          `# Self-Employed Interim Income & Tax Summary (Mortgage Underwriting 1-Pager — ${y})`,
          `- Applicant: ${input.ownerName || "Owner"} | Entity: ${input.entityName}`,
          `- ${y} Gross Revenue: ${summaryPl.revenue.toFixed(2)}`,
          `- ${y} Operating Expenses: ${(summaryPl.cogs + summaryPl.opex).toFixed(2)}`,
          `- ${y} Net Pre-Tax Profit: ${summaryPl.net.toFixed(2)}`,
          `- Average Monthly Pre-Tax Cash Generation: ${(summaryPl.net / 12).toFixed(2)}`,
          `- USD/ILS Reference Rate: ${input.usdIls.toFixed(4)}`,
        ].join("\n") + "\n",
      ),
    },
  ];

  // 5. ITA OPENFRMT 1.31 (`INI.TXT` + `BKMVDATA.TXT`) when available
  if (input.openfrmt) {
    files.push(
      { name: `02-ita-openfrmt-1.31/${input.openfrmt.dir}/INI.TXT`, data: iso88598(input.openfrmt.ini) },
      { name: `02-ita-openfrmt-1.31/${input.openfrmt.dir}/BKMVDATA.TXT`, data: iso88598(input.openfrmt.data) },
      { name: `02-ita-openfrmt-1.31/${input.openfrmt.dir}/README.TXT`, data: iso88598(input.openfrmt.readme) },
    );
  } else {
    files.push({
      name: `02-ita-openfrmt-1.31/README.md`,
      data: enc.encode(`Set your 9-digit Israeli VAT/ID number on /filings to embed ISO-8859-8 INI.TXT + BKMVDATA.TXT (OPENFRMT 1.31).\n`),
    });
  }

  const manifest: ZeroCpaBundleManifest = {
    schema: "openbooks-zero-cpa-bundle/v1",
    year: y,
    generatedAt: nowIso,
    irsSafeHarbor6038A: {
      statute: "26 CFR § 1.6038A-3(c)",
      deCarveOutNote: "Foreign-owned US Disregarded Entities are carved out of §1.6038A-1(h)/(i) exemptions under T.D. 9796.",
      folders: IRS_6038A_SAFE_HARBOR_FOLDERS,
    },
    itaOpenFormat: {
      spec: "OPENFRMT 1.31",
      included: Boolean(input.openfrmt),
    },
    form150Count: 1,
    dossiers: ["04-bank-aml-and-landlord-dossier/aml-source-of-funds-dossier", "05-mortgage-1-pager/self-employed-income-1pager"],
  };

  files.push({
    name: "MANIFEST.json",
    data: enc.encode(JSON.stringify(manifest, null, 2) + "\n"),
  });

  return zip(files);
}
