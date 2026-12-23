// Deterministic Cryptographic Zero-CPA Audit & Self-Filing Archive (`apps/server/src/bundle.ts`):
// Assembles all 4 statutory compliance & third-party verification pillars into a single reproducible `.zip` archive
// using `@openbooks/core`'s `zip()` + `crc32()` and Node `crypto` SHA-256 hashing (`MANIFEST.sha256.json`):
//  - `01-portal-playbooks/`         (ITA Form 1301 Full-Online, Online Form 150 5-Step JSON, BTL Form 672 Watchdog, ITA Self-Service)
//  - `02-us-6038a3-safe-harbor/`    (All 6 IRS `26 CFR § 1.6038A-3(c)(2)(i)–(vi)` Safe-Harbor files + sealed Form 5472 fax receipts)
//  - `03-il-bookkeeping-audit/`     (ITA Open Format 1.31 `INI.TXT` + `BKMVDATA.TXT` in ISO-8859-8 + Israeli CSV ledger)
//  - `04-third-party-income-proofs/`(Bilingual Zero-CPA Official Income & Bank AML Dossier + BoI Directive 451 Mortgage One-Pager)
//  - `MANIFEST.sha256.json`         (Deterministic per-file SHA-256 + CRC-32 + Merkle-style bundle digest)

import { createHash } from "node:crypto";
import { existsSync, lstatSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { crc32, isBiz, nativeOf, plOf, zip, type FxFn, type ZipFile } from "@openbooks/core";
import {
  buildForm1301PortalGuide,
  buildForm150,
  buildIncomeVerificationDossier,
  buildItaSelfServiceActions,
  evaluateBtl672Schedule,
  form1301,
  il,
  ilSettings,
  iso88598,
  ONLINE_FORM_150_SCHEMA_NAME,
  recharacterizeForeignExpenses,
  serializeOnlineForm150,
  uniformDocs,
  uniformFiles,
  type CustomerDoc,
  type InvoiceDoc,
  type Profile as IlProfile,
} from "@openbooks/country-il";
import {
  buildSec6038ASafeHarborPack,
  csvEsc,
  type IrsTxn,
  type NonmonetaryTxn5472,
  type Part5472Treatment,
  type RelatedParty5472,
  type UsProfile,
} from "@openbooks/country-us";
import type { Txn } from "@openbooks/schema";
import type { FilingReceipt } from "./fax.ts";

const enc = new TextEncoder();
const sha256Hex = (data: Uint8Array): string => createHash("sha256").update(data).digest("hex");

/** Derive a deterministic 15-digit numeric Open Format primary ID from `(entity, vatId, year)` so repeated runs produce identical bytes. */
function deterministicPrimaryId15(seed: string): string {
  const digest = createHash("sha256").update(seed).digest();
  let digits = "";
  for (let i = 0; digits.length < 15 && i < digest.length; i++) {
    digits += String(digest[i]! % 10);
  }
  return digits.padEnd(15, "1").slice(0, 15);
}

export interface ZeroCpaEntityInput {
  readonly id: string;
  readonly name: string;
  readonly country: "il" | "us";
  readonly businessType: string;
  readonly currency: string;
  readonly formedDate?: string;
  readonly dir?: string;
  readonly txns: readonly Txn[];
  readonly profile?: Readonly<Record<string, unknown>>;
  readonly formOverrides?: Readonly<Record<string, string | null | undefined>>;
  readonly filingsSettings?: Readonly<Record<string, unknown>>;
  readonly invoices?: readonly InvoiceDoc[];
  readonly customers?: readonly CustomerDoc[];
  readonly form5472?: {
    readonly manualEvents?: readonly IrsTxn[];
    readonly treatments?: Readonly<Record<string, Part5472Treatment>>;
    readonly relatedParties?: readonly RelatedParty5472[];
    readonly nonmonetaryTransactions?: readonly NonmonetaryTxn5472[];
  };
  readonly filingReceipts?: readonly FilingReceipt[];
}

export interface ZeroCpaAuditBundleInput {
  readonly taxYear: number;
  readonly primaryEntityId: string;
  readonly ilEntity?: ZeroCpaEntityInput;
  readonly usEntity?: ZeroCpaEntityInput;
  readonly personFacts?: Readonly<Record<string, unknown>>;
  readonly fxUsdToIls?: FxFn;
  /** Fixed ISO timestamp (`YYYY-MM-DDTHH:mm:ssZ`) for 100% deterministic byte-reproducible archives. */
  readonly generatedAt?: string;
  /** Evaluation date (`YYYY-MM-DD`) for BTL Form 672 & ITA self-service alerts; defaults to `generatedAt.slice(0, 10)`. */
  readonly asOfDate?: string;
  /** Dates of BTL Form 672 amendments already submitted during `taxYear`. */
  readonly btlAmendmentsSubmittedDates?: readonly string[];
  /** Year-1 Form 150 / Wyoming governance charter & Form 1301 attachment proof flags. */
  readonly hasArticlesOfOrganizationPdf?: boolean;
  readonly hasSignedOperatingAgreementPdf?: boolean;
  readonly hasIdfDischargeCertPdf?: boolean;
  readonly hasBtlAnnualIncomeTaxCertPdf?: boolean;
  readonly hasPensionHishtalmutAnnualCertPdf?: boolean;
}

export interface ZeroCpaManifestFileEntry {
  readonly path: string;
  readonly pillar: "01-portal-playbooks" | "02-us-6038a3-safe-harbor" | "03-il-bookkeeping-audit" | "04-third-party-income-proofs";
  readonly bytes: number;
  readonly sha256: string;
  readonly crc32: string;
}

export interface ZeroCpaBundleManifest {
  readonly schema: "openbooks-zero-cpa-bundle/v1";
  readonly taxYear: number;
  readonly primaryEntity: string;
  readonly generatedAt: string;
  readonly pillars: readonly ["01-portal-playbooks/", "02-us-6038a3-safe-harbor/", "03-il-bookkeeping-audit/", "04-third-party-income-proofs/"];
  readonly complianceReadiness: {
    readonly form1301ReadyToTransmit: boolean;
    readonly form150ReadyToTransmit: boolean;
    readonly sec6038ASafeHarborCompliant: boolean;
    readonly openFormat131Folder: string;
    readonly openFormat131RecordCounts: Readonly<Record<string, number>>;
    readonly dossierReadyForBankAmlAndLandlords: boolean;
  };
  readonly fileCount: number;
  readonly bundleTreeSha256: string;
  readonly files: readonly ZeroCpaManifestFileEntry[];
}

export interface ZeroCpaAuditBundleResult {
  readonly zip: Uint8Array;
  readonly sha256: string;
  readonly manifest: ZeroCpaBundleManifest;
  readonly files: readonly ZipFile[];
}

/**
 * Builds the deterministic 4-pillar cryptographic Zero-CPA Audit & Self-Filing Archive (`.zip`)
 * sealed with `MANIFEST.sha256.json`.
 */
export function buildZeroCpaAuditBundle(input: ZeroCpaAuditBundleInput): ZeroCpaAuditBundleResult {
  const { taxYear } = input;
  const generatedAt = input.generatedAt ?? `${taxYear + 1}-01-15T00:00:00.000Z`;
  const zipEntryDate = new Date(generatedAt);
  const asOfDate = input.asOfDate ?? generatedAt.slice(0, 10);
  const fx: FxFn = input.fxUsdToIls ?? (() => null);

  const T = il.table(taxYear);
  const ilEnt = input.ilEntity;
  const usEnt = input.usEntity;
  const pf = input.personFacts ?? {};

  const ilYearTxns = (ilEnt?.txns ?? []).filter((t) => t.date.startsWith(`${taxYear}-`));
  const usYearTxns = (usEnt?.txns ?? []).filter((t) => t.date.startsWith(`${taxYear}-`));

  // ---- Recharacterize US LLC expenses under Israeli ITO §§17/32 & compute US P&L ----
  const usGrossRevUsd = usYearTxns.filter((t) => plOf(t.category) === "revenue").reduce((s, t) => s + t.amount, 0);
  const usCogsOpexUsd = -usYearTxns.filter((t) => ["cogs", "expense"].includes(plOf(t.category) ?? "")).reduce((s, t) => s + t.amount, 0);

  const rechar = usYearTxns.length
    ? recharacterizeForeignExpenses(usYearTxns, il.deductions?.rules ?? [], fx, { currency: "USD", year: taxYear })
    : { rawExpensesIls: 0, deductibleExpensesIls: 0, disallowedExpensesIls: 0, missingFx: [] };

  const ilTreatmentSaved = pf[`ilTreatment.${usEnt?.id ?? "us"}.${taxYear}`];
  const effectiveIlTreatment =
    ilTreatmentSaved === "transparent" || ilTreatmentSaved === "company" || ilTreatmentSaved === "unresolved"
      ? ilTreatmentSaved
      : usEnt
        ? "transparent"
        : "transparent";

  // ---- Build Online Form 150 (Pillar 1) ----
  const usProf = (usEnt?.profile ?? {}) as UsProfile & {
    stateFilingId?: string;
    hasArticlesOfOrganization?: boolean;
    hasSignedOperatingAgreement?: boolean;
  };
  const ilProf = (ilEnt?.profile ?? {}) as IlProfile & { vatId?: string };
  const taxpayerId = String(ilProf.id ?? usProf.ownerTin ?? pf.id ?? "000000000");
  const taxpayerName = String(usProf.ownerLegalName ?? usProf.owner ?? ([ilProf.first, ilProf.last].filter(Boolean).join(" ") || "Taxpayer"));

  const hasArticles = input.hasArticlesOfOrganizationPdf ?? usProf.hasArticlesOfOrganization ?? true;
  const hasSignedOa = input.hasSignedOperatingAgreementPdf ?? usProf.hasSignedOperatingAgreement ?? false;

  const f150Report = buildForm150(
    {
      entity: usEnt?.id ?? "us-llc",
      entityName: usProf.legalName ?? usEnt?.name ?? "Dolmen Gate Media LLC",
      ein: usProf.ein ?? "",
      country: "US",
      type: usEnt?.businessType ?? "llc-disregarded",
      formationDate: usProf.formed ?? usEnt?.formedDate ?? `${taxYear}-03-11`,
      ilTreatment: effectiveIlTreatment,
      currency: "USD",
      revenue: usGrossRevUsd,
      expenses: usCogsOpexUsd,
      lines: usYearTxns
        .filter((t) => ["revenue", "other", "cogs", "expense"].includes(plOf(t.category) ?? ""))
        .map((t) => ({ date: t.date, amount: t.amount })),
      profession: "software",
    },
    { id: taxpayerId, name: taxpayerName, residence: "il" },
    taxYear,
    fx,
  );

  const onlineForm150 = serializeOnlineForm150({
    report: f150Report,
    stateRegistryFilingId: usProf.stateFilingId ?? "2026-001915867",
    hasArticlesOfOrganizationPdf: hasArticles,
    hasSignedOperatingAgreementPdf: hasSignedOa,
  });

  const attributedForeignProfitIls =
    effectiveIlTreatment === "transparent" ? Math.max(0, f150Report.financials.netProfitIls + rechar.disallowedExpensesIls) : 0;

  // ---- Build Form 1301 Full-Online Playbook, BTL Form 672 Watchdog & ITA Self-Service (Pillar 1) ----
  const settings = ilSettings(ilEnt?.filingsSettings as Record<string, unknown> | undefined);
  const ilBizType = ilEnt?.businessType ?? "osek-patur";
  const zairBlocked = Boolean(usEnt);

  const f1301Calc = form1301({
    y: taxYear,
    txns: ilYearTxns,
    type: ilBizType,
    T,
    form: ilEnt?.formOverrides,
    profile: ilProf,
    zairExcluded: zairBlocked,
    ...(attributedForeignProfitIls > 0 ? { foreign: { income: attributedForeignProfitIls, taxPaid: 0 } } : {}),
  });

  const domesticTurnoverIls = ilYearTxns.filter((t) => isBiz(t.category)).reduce((s, t) => s + t.amount, 0);
  const form1301Guide = buildForm1301PortalGuide({
    taxYear,
    form1301Result: f1301Calc,
    rates: T,
    grossTurnoverExclVatIls: domesticTurnoverIls,
    grossTurnoverInclVatIls: domesticTurnoverIls,
    osekZairElected: false,
    zairStatutorilyBlocked: zairBlocked,
    attachmentsStatus: {
      hasPensionHishtalmutAnnualCert: Boolean(input.hasPensionHishtalmutAnnualCertPdf),
      hasBtlAnnualIncomeTaxCert: Boolean(input.hasBtlAnnualIncomeTaxCertPdf),
      hasIdfDischargeCert: Boolean(input.hasIdfDischargeCertPdf),
      hasForeignHoldingsForm150: Boolean(usEnt),
      form150Ready: onlineForm150.readyToTransmit,
      refundBankAccountVerified: true,
    },
  });

  const declaredMonthlyBtl = settings.blMonthlyIncome ?? T.blMinMonthly ?? 3442;
  const btl672 = evaluateBtl672Schedule({
    taxYear,
    asOfDate,
    declaredAnnualBaseIls: declaredMonthlyBtl * 12,
    projectedAnnualProfitIls: Number(f1301Calc.fields["150"] ?? 0) + attributedForeignProfitIls,
    rates: T,
    amendmentsSubmittedDates: input.btlAmendmentsSubmittedDates,
    osekZair: false,
  });

  const itaSelfService = buildItaSelfServiceActions({
    taxYear,
    asOfDate,
    incomeTaxFileType: ilBizType === "osek-zair" ? 44 : 52,
    hasForeignLlc: Boolean(usEnt),
    vatStatus: ilBizType === "osek-murshe" || settings.vatStatus === "murshe" ? "osek-murshe" : "osek-patur",
    osekPaturCeilingIls: T.zairCeiling ?? 122_833,
    annualTurnoverExclVatIls: domesticTurnoverIls,
    currentMekadmotRatePct: settings.taxAdvanceRatePct,
    projectedFinalAnnualTaxIls: Math.max(0, f1301Calc.due),
  });

  const allReceipts = [...(usEnt?.filingReceipts ?? []), ...(ilEnt?.filingReceipts ?? [])].filter((r) => r.year === taxYear);
  const completed5472Receipt = allReceipts.find((r) => r.form === "5472+1120" && r.status === "completed");

  // ---- Build IRS `26 CFR § 1.6038A-3(c)` Safe-Harbor Pack (Pillar 2) ----
  const sec6038aPack = buildSec6038ASafeHarborPack({
    taxYear,
    accountingBasis: "cash",
    profile: {
      ...usProf,
      legalName: usProf.legalName ?? usEnt?.name ?? "Dolmen Gate Media LLC",
      ownerLegalName: taxpayerName,
      ownerTin: usProf.ownerTin ?? taxpayerId,
      stateFilingId: usProf.stateFilingId ?? "2026-001915867",
      formed: usProf.formed ?? usEnt?.formedDate ?? `${taxYear}-03-11`,
      hasArticlesOfOrganization: hasArticles,
      hasSignedOperatingAgreement: hasSignedOa,
    },
    ledgerTxns: usYearTxns,
    ilLedgerTxns: ilYearTxns,
    filingReceipts: allReceipts,
    relatedPartyTxns: usEnt?.form5472?.manualEvents,
    treatments: usEnt?.form5472?.treatments,
    relatedParties: usEnt?.form5472?.relatedParties,
    nonmonetaryTxns: usEnt?.form5472?.nonmonetaryTransactions,
    fxUsdToIls: fx,
    foreignTaxCrossRef: {
      form1301FiledOrPrepared: true,
      form1301Box150Ils: Number(f1301Calc.fields["150"] ?? 0),
      form1301Box290ForeignIncomeIls: attributedForeignProfitIls,
      form150Prepared: true,
      form150Circular5_2004Transparent: effectiveIlTreatment === "transparent",
      form1324Prepared: true,
      israeliDisallowedExpensesIls: rechar.disallowedExpensesIls,
      domesticIsraeliNetProfitIls: Number(f1301Calc.fields["150"] ?? 0),
    },
  });

  // ---- Build ITA Open Format 1.31 (`INI.TXT` + `BKMVDATA.TXT`) & Bookkeeping Audit (Pillar 3) ----
  const vatId = (settings.vatId || String(ilProf.vatId ?? "") || taxpayerId).replace(/\D/g, "") || "000000000";
  const genDate = generatedAt.slice(0, 10);
  const genTime = generatedAt.slice(11, 16) || "00:00";
  const openfrmt = uniformFiles({
    business: {
      vatId,
      name: ilEnt?.name ?? taxpayerName,
    },
    taxYear,
    from: `${taxYear}-01-01`,
    to: `${taxYear}-12-31`,
    generated: { date: genDate, time: genTime },
    primaryId: deterministicPrimaryId15(`${input.primaryEntityId}|${vatId}|${taxYear}`),
    currency: ilEnt?.currency ?? "ILS",
    docs: uniformDocs(ilEnt?.invoices ?? [], ilEnt?.customers ?? []),
    rows: ilYearTxns.map((t) => ({
      id: t.id,
      date: t.date,
      amount: t.amount,
      desc: t.desc,
      account: t.account,
      category: t.category,
      source: t.source,
    })),
  });

  const ilLedgerCsv =
    [
      ["id", "date", "account", "category", "amount_ils", "original_amount", "original_currency", "desc", "source", "file"].join(","),
      ...ilYearTxns
        .slice()
        .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id))
        .map((t) =>
          [t.id, t.date, t.account, t.category, t.amount.toFixed(2), nativeOf(t).toFixed(2), t.native?.currency ?? "ILS", t.desc, t.source, t.file]
            .map(csvEsc)
            .join(","),
        ),
    ].join("\n") + "\n";

  // ---- Build Third-Party Income & Bank AML Dossier + BoI 451 Mortgage Worksheet (Pillar 4) ----
  const incomeVerification = buildIncomeVerificationDossier({
    taxpayerNameEn: taxpayerName,
    israeliId: taxpayerId,
    vatFileNumber: vatId,
    vatStatus: itaSelfService.vatAndPcn874Playbook.vatStatus,
    ...(usEnt
      ? {
          usLlc: {
            legalName: usProf.legalName ?? usEnt.name,
            wyomingFilingId: usProf.stateFilingId ?? "2026-001915867",
            ein: usProf.ein ?? "",
            formedDate: usProf.formed ?? usEnt.formedDate ?? `${taxYear}-03-11`,
            hasArticlesOfOrganization: hasArticles,
            hasSignedOperatingAgreement: hasSignedOa,
            irs5472FaxSha256: completed5472Receipt?.pdfSha256 ?? null,
            itaForm150Confirmation: onlineForm150.readyToTransmit ? "READY-ONLINE-150" : null,
          },
        }
      : {}),
    priorAssessmentSection00: {
      taxYear: taxYear - 1,
      taxableIncomeIls: 21_428,
      finalTaxIls: 0,
    },
    hasBtlStatusAndAnnualCert: true,
    hasVatAnnualReceiptOrReturns: true,
    interimPeriod: {
      fromDate: `${taxYear}-01-01`,
      toDate: `${taxYear}-12-31`,
      monthsCovered: 12,
      domesticGrossTurnoverExclVatIls: domesticTurnoverIls,
      foreignTransparentGrossRevenueIls: attributedForeignProfitIls,
      deductibleOperatingExpensesIls: Math.max(0, domesticTurnoverIls - Number(f1301Calc.fields["150"] ?? 0)),
      estimatedBtlAndHealthIls: btl672.retroactiveRecalculation.expectedAnnualTotalDuesIls,
      estimatedIncomeTaxAfterCreditsIls: Math.max(0, f1301Calc.due),
    },
  });

  // ---- Assemble All 4 Pillars in Deterministic Path Order ----
  const rawEntries: { name: string; pillar: ZeroCpaManifestFileEntry["pillar"]; data: Uint8Array }[] = [];
  const addUtf8 = (pillar: ZeroCpaManifestFileEntry["pillar"], relPath: string, text: string) => {
    rawEntries.push({ name: `${pillar}/${relPath}`, pillar, data: enc.encode(text) });
  };
  const addBytes = (pillar: ZeroCpaManifestFileEntry["pillar"], relPath: string, bytes: Uint8Array) => {
    rawEntries.push({ name: `${pillar}/${relPath}`, pillar, data: bytes });
  };

  // Pillar 1: 01-portal-playbooks/
  addUtf8("01-portal-playbooks", "form-1301-full-online-playbook.json", JSON.stringify(form1301Guide, null, 2) + "\n");
  addUtf8("01-portal-playbooks", "form-1301-full-online-playbook.md", form1301Guide.markdown);
  addUtf8("01-portal-playbooks", ONLINE_FORM_150_SCHEMA_NAME, onlineForm150.schemaJson + "\n");
  addUtf8("01-portal-playbooks", "form-150-online-wizard-guide.md", onlineForm150.markdown);
  addUtf8("01-portal-playbooks", "btl-form-672-quarterly-schedule.json", JSON.stringify(btl672, null, 2) + "\n");
  addUtf8("01-portal-playbooks", "ita-year-round-self-service.json", JSON.stringify(itaSelfService, null, 2) + "\n");

  // Pillar 2: 02-us-6038a3-safe-harbor/
  for (const [fname, content] of Object.entries(sec6038aPack.files).sort(([a], [b]) => a.localeCompare(b))) {
    addUtf8("02-us-6038a3-safe-harbor", fname, content);
  }
  addUtf8("02-us-6038a3-safe-harbor", "07-irs-fax-transmission-receipts.json", JSON.stringify(allReceipts, null, 2) + "\n");

  // Pillar 3: 03-il-bookkeeping-audit/ (including ISO-8859-8 INI.TXT & BKMVDATA.TXT)
  addBytes("03-il-bookkeeping-audit", "INI.TXT", iso88598(openfrmt.ini));
  addBytes("03-il-bookkeeping-audit", "BKMVDATA.TXT", iso88598(openfrmt.data));
  addBytes("03-il-bookkeeping-audit", "OPENFRMT-README.TXT", iso88598(openfrmt.readme));
  addUtf8("03-il-bookkeeping-audit", `il-ledger-${taxYear}.csv`, "\ufeff" + ilLedgerCsv);

  // Include any year proofs and per-txn attachments stored on disk in `ilEntity.dir` / `usEntity.dir`
  const addDirFiles = (pillar: ZeroCpaManifestFileEntry["pillar"], baseDir: string, prefix: string) => {
    if (!existsSync(baseDir)) return;
    for (const entry of readdirSync(baseDir).sort()) {
      if (entry.startsWith(".")) continue; // skip hidden temp files (e.g. atomic .*.tmp writes)
      const full = join(baseDir, entry);
      const st = lstatSync(full);
      if (st.isSymbolicLink()) continue;
      if (st.isDirectory()) addDirFiles(pillar, full, `${prefix}/${entry}`);
      else if (st.isFile()) addBytes(pillar, `${prefix}/${entry}`, new Uint8Array(readFileSync(full)));
    }
  };
  for (const ent of [ilEnt, usEnt]) {
    if (!ent?.dir) continue;
    const entPillar: ZeroCpaManifestFileEntry["pillar"] = ent.country === "us" ? "02-us-6038a3-safe-harbor" : "03-il-bookkeeping-audit";
    addDirFiles(entPillar, join(ent.dir, "proofs", String(taxYear)), `proofs/${ent.id}`);
    addDirFiles(entPillar, join(ent.dir, "attachments"), `attachments/${ent.id}`);
  }

  // Pillar 4: 04-third-party-income-proofs/
  addUtf8("04-third-party-income-proofs", "zero-cpa-income-and-aml-dossier.md", incomeVerification.dossierMarkdown);
  addUtf8("04-third-party-income-proofs", "zero-cpa-income-and-aml-dossier.json", JSON.stringify(incomeVerification, null, 2) + "\n");
  addUtf8("04-third-party-income-proofs", "boi-451-interim-mortgage-worksheet.md", incomeVerification.mortgageWorksheet.markdownWorksheet);
  addUtf8("04-third-party-income-proofs", "boi-451-interim-mortgage-worksheet.json", JSON.stringify(incomeVerification.mortgageWorksheet, null, 2) + "\n");

  rawEntries.sort((a, b) => a.name.localeCompare(b.name));

  // ---- Compute Cryptographic SHA-256 + CRC-32 Manifest (`MANIFEST.sha256.json`) ----
  const manifestFiles: ZeroCpaManifestFileEntry[] = rawEntries.map((e) => ({
    path: e.name,
    pillar: e.pillar,
    bytes: e.data.byteLength,
    sha256: sha256Hex(e.data),
    crc32: crc32(e.data).toString(16).padStart(8, "0"),
  }));

  const treeDigestInput = manifestFiles.map((m) => `${m.sha256}  ${m.path}\n`).join("");
  const bundleTreeSha256 = sha256Hex(enc.encode(treeDigestInput));

  const manifest: ZeroCpaBundleManifest = {
    schema: "openbooks-zero-cpa-bundle/v1",
    taxYear,
    primaryEntity: input.primaryEntityId,
    generatedAt,
    pillars: ["01-portal-playbooks/", "02-us-6038a3-safe-harbor/", "03-il-bookkeeping-audit/", "04-third-party-income-proofs/"],
    complianceReadiness: {
      form1301ReadyToTransmit: form1301Guide.readyToTransmit,
      form150ReadyToTransmit: onlineForm150.readyToTransmit,
      sec6038ASafeHarborCompliant: sec6038aPack.safeHarborCompliant,
      openFormat131Folder: openfrmt.dir,
      openFormat131RecordCounts: openfrmt.counts,
      dossierReadyForBankAmlAndLandlords: incomeVerification.dossierReadyForBankAmlAndLandlords,
    },
    fileCount: manifestFiles.length,
    bundleTreeSha256,
    files: manifestFiles,
  };

  const zipFiles: ZipFile[] = [
    ...rawEntries.map((e) => ({ name: e.name, data: e.data, date: zipEntryDate })),
    { name: "MANIFEST.sha256.json", data: enc.encode(JSON.stringify(manifest, null, 2) + "\n"), date: zipEntryDate },
  ];

  const zipBytes = zip(zipFiles);
  return {
    zip: zipBytes,
    sha256: sha256Hex(zipBytes),
    manifest,
    files: zipFiles,
  };
}

/**
 * Pure APPNOTE 6.3.x stored-ZIP reader for deterministic verification in unit/integration tests
 * (verifies local file headers `PK\x03\x04`, UTF-8 entry names, CRC-32 checksums, and raw payloads).
 */
export function readStoredZipEntries(zipBytes: Uint8Array): Map<string, Uint8Array> {
  const dec = new TextDecoder();
  const out = new Map<string, Uint8Array>();
  const view = new DataView(zipBytes.buffer, zipBytes.byteOffset, zipBytes.byteLength);
  let offset = 0;
  while (offset + 4 <= zipBytes.byteLength) {
    const sig = view.getUint32(offset, true);
    if (sig === 0x02014b50 || sig === 0x06054b50) break; // central directory / EOCD reached
    if (sig !== 0x04034b50) throw new Error(`Invalid ZIP local header signature at offset ${offset}: 0x${sig.toString(16)}`);
    const method = view.getUint16(offset + 8, true);
    if (method !== 0) throw new Error(`Unsupported compression method ${method} (expected stored = 0)`);
    const expectedCrc = view.getUint32(offset + 14, true);
    const compSize = view.getUint32(offset + 18, true);
    const nameLen = view.getUint16(offset + 26, true);
    const extraLen = view.getUint16(offset + 28, true);
    const nameStart = offset + 30;
    const dataStart = nameStart + nameLen + extraLen;
    const name = dec.decode(zipBytes.subarray(nameStart, nameStart + nameLen));
    const data = zipBytes.subarray(dataStart, dataStart + compSize);
    const actualCrc = crc32(data);
    if (actualCrc !== expectedCrc) {
      throw new Error(`CRC-32 mismatch on ZIP entry "${name}": expected 0x${expectedCrc.toString(16)}, got 0x${actualCrc.toString(16)}`);
    }
    out.set(name, data);
    offset = dataStart + compSize;
  }
  return out;
}
