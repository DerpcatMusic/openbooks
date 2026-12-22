import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PDFDocument } from "pdf-lib";
import { afterAll, beforeAll, describe, expect, test } from "vite-plus/test";
import { buildZeroCpaAuditBundle, readStoredZipEntries } from "./bundle.ts";
import { http, type Running, startTs, testBooks } from "./testing.ts";

type J = Record<string, any>;
const sha256 = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");

describe("Zero-CPA Deterministic Cryptographic Audit Bundle, Endpoint & MCP Tool", () => {
  test("buildZeroCpaAuditBundle produces byte-deterministic 4-pillar ZIP with verified MANIFEST.sha256.json, INI.TXT & BKMVDATA.TXT", () => {
    const input = {
      taxYear: 2026,
      primaryEntityId: "zz-il",
      generatedAt: "2027-01-15T12:00:00.000Z",
      asOfDate: "2026-12-12",
      hasArticlesOfOrganizationPdf: true,
      hasSignedOperatingAgreementPdf: true,
      hasIdfDischargeCertPdf: true,
      fxUsdToIls: () => 3.6,
      ilEntity: {
        id: "zz-il",
        name: "Daniel Refael Elmaliah",
        country: "il" as const,
        businessType: "osek-patur",
        currency: "ILS",
        profile: { id: "322554411", first: "Daniel", last: "Elmaliah", discharge: "2025-02-15", serviceMonths: 32 },
        filingsSettings: { vatId: "322554411", vatStatus: "patur" },
        txns: [
          {
            id: "il-1",
            date: "2026-05-10",
            amount: 42_000,
            currency: "ILS",
            desc: "Domestic Audio Production",
            account: "Bank Leumi",
            category: "business:client",
            why: "manual",
            source: "csv",
            file: "leumi.csv",
            page: 1,
          },
          {
            id: "il-2",
            date: "2026-06-01",
            amount: -4_500,
            currency: "ILS",
            desc: "Studio Hardware & Cloud",
            account: "Bank Leumi",
            category: "expense:equipment",
            why: "manual",
            source: "csv",
            file: "leumi.csv",
            page: 1,
          },
        ],
      },
      usEntity: {
        id: "dolmen-gate",
        name: "Dolmen Gate Media LLC",
        country: "us" as const,
        businessType: "llc-disregarded",
        currency: "USD",
        formedDate: "2026-03-11",
        profile: {
          legalName: "Dolmen Gate Media LLC",
          ein: "98-1234567",
          state: "WY",
          stateFilingId: "2026-001915867",
          formed: "2026-03-11",
          ownerLegalName: "Daniel Refael Elmaliah",
          ownerCountry: "IL",
          ownerTin: "322554411",
        },
        txns: [
          {
            id: "us-1",
            date: "2026-09-15",
            amount: 15_000,
            currency: "USD",
            desc: "Polar.sh BUFFR 1.0 Payout",
            account: "Mercury Checking",
            category: "revenue:plugin-sales",
            why: "rule",
            source: "polar",
            file: "polar.csv",
            page: 1,
          },
          {
            id: "us-2",
            date: "2026-10-01",
            amount: -3_000,
            currency: "USD",
            desc: "Owner Wire Distribution",
            account: "Mercury Checking",
            category: "equity:owner",
            why: "manual",
            source: "mercury",
            file: "mercury.csv",
            page: 1,
          },
        ],
      },
    };

    const run1 = buildZeroCpaAuditBundle(input);
    const run2 = buildZeroCpaAuditBundle(input);
    const runMissingIdf = buildZeroCpaAuditBundle({ ...input, hasIdfDischargeCertPdf: false });
    expect(runMissingIdf.manifest.complianceReadiness.form1301ReadyToTransmit).toBe(false);

    // 100% byte-for-byte deterministic
    expect(run1.sha256).toBe(run2.sha256);
    expect(Buffer.compare(Buffer.from(run1.zip), Buffer.from(run2.zip))).toBe(0);

    // Verify all 4 pillars + MANIFEST.sha256.json inside the actual ZIP bytes
    const entries = readStoredZipEntries(run1.zip);
    expect(entries.has("MANIFEST.sha256.json")).toBe(true);
    expect(entries.has("01-portal-playbooks/form-1301-full-online-playbook.json")).toBe(true);
    expect(entries.has("01-portal-playbooks/form-150-online-wizard-schema.json")).toBe(false);
    expect(entries.has("01-portal-playbooks/עדכון סכמה טופס 150.json")).toBe(true);
    expect(entries.has("01-portal-playbooks/btl-form-672-quarterly-schedule.json")).toBe(true);
    expect(entries.has("01-portal-playbooks/ita-year-round-self-service.json")).toBe(true);
    expect(entries.has("02-us-6038a3-safe-harbor/00-sec6038a-safe-harbor-index.json")).toBe(true);
    expect(entries.has("02-us-6038a3-safe-harbor/01-original-entry-books.csv")).toBe(true);
    expect(entries.has("02-us-6038a3-safe-harbor/02-material-pnl-us-gaap-reconciliation.md")).toBe(true);
    expect(entries.has("02-us-6038a3-safe-harbor/03-pricing-and-ip-allocation-memo.md")).toBe(true);
    expect(entries.has("02-us-6038a3-safe-harbor/04-foreign-filings-cross-reference.json")).toBe(true);
    expect(entries.has("02-us-6038a3-safe-harbor/05-ownership-and-entity-registry.json")).toBe(true);
    expect(entries.has("02-us-6038a3-safe-harbor/06-related-party-and-fx-ledger.csv")).toBe(true);
    expect(entries.has("03-il-bookkeeping-audit/INI.TXT")).toBe(true);
    expect(entries.has("03-il-bookkeeping-audit/BKMVDATA.TXT")).toBe(true);
    expect(entries.has("04-third-party-income-proofs/zero-cpa-income-and-aml-dossier.md")).toBe(true);
    expect(entries.has("04-third-party-income-proofs/boi-451-interim-mortgage-worksheet.md")).toBe(true);

    // Verify Open Format 1.31 INI.TXT & BKMVDATA.TXT headers
    const iniText = new TextDecoder("latin1").decode(entries.get("03-il-bookkeeping-audit/INI.TXT")!);
    const bkmvText = new TextDecoder("latin1").decode(entries.get("03-il-bookkeeping-audit/BKMVDATA.TXT")!);
    expect(iniText.startsWith("A000")).toBe(true);
    expect(iniText).toContain("&OF1.31&");
    expect(bkmvText.startsWith("A100")).toBe(true);
    expect(bkmvText).toContain("Z900");

    // Verify every single file's SHA-256 in MANIFEST.sha256.json matches the unzipped entry bytes
    const parsedManifest = JSON.parse(new TextDecoder().decode(entries.get("MANIFEST.sha256.json")!));
    expect(parsedManifest.schema).toBe("openbooks-zero-cpa-bundle/v1");
    expect(parsedManifest.complianceReadiness).toMatchObject({
      form1301ReadyToTransmit: true,
      form150ReadyToTransmit: true,
      sec6038ASafeHarborCompliant: true,
      dossierReadyForBankAmlAndLandlords: true,
    });
    for (const mf of parsedManifest.files) {
      const actualBytes = entries.get(mf.path);
      expect(actualBytes, `Missing ${mf.path}`).toBeDefined();
      expect(actualBytes!.byteLength).toBe(mf.bytes);
      expect(sha256(actualBytes!)).toBe(mf.sha256);
    }
  });

  test("excludes non-completed/7004 receipts from irs5472FaxSha256 and bundles proofs/attachments with MANIFEST hashes", () => {
    const tmp = mkdtempSync(join(tmpdir(), "ob-bundle-att-"));
    try {
      const usDir = join(tmp, "us");
      mkdirSync(join(usDir, "proofs", "2026"), { recursive: true });
      mkdirSync(join(usDir, "attachments", "tx-1"), { recursive: true });
      writeFileSync(join(usDir, "proofs", "2026", "stmt.pdf"), "%PDF-stmt");
      writeFileSync(join(usDir, "attachments", "tx-1", "receipt.pdf"), "%PDF-rec");
      const res = buildZeroCpaAuditBundle({
        taxYear: 2026,
        primaryEntityId: "us",
        generatedAt: "2027-01-15T12:00:00.000Z",
        usEntity: {
          id: "us",
          name: "Dolmen Gate Media LLC",
          country: "us",
          businessType: "llc-disregarded",
          currency: "USD",
          dir: usDir,
          txns: [],
          filingReceipts: [
            {
              id: "r1",
              entity: "us",
              year: 2026,
              form: "7004",
              provider: "dry-run",
              providerFaxId: "fx-7004",
              recipient: "+18558877737",
              pdfSha256: "bad-7004-sha",
              pageCount: 1,
              status: "completed",
              remoteCsid: null,
              queuedAt: "2027-01-01T00:00:00Z",
              completedAt: "2027-01-01T00:01:00Z",
              rawReceipt: {},
            },
            {
              id: "r2",
              entity: "us",
              year: 2026,
              form: "5472+1120",
              provider: "dry-run",
              providerFaxId: "fx-5472",
              recipient: "+18558877737",
              pdfSha256: "failed-5472-sha",
              pageCount: 2,
              status: "failed",
              remoteCsid: null,
              queuedAt: "2027-01-02T00:00:00Z",
              completedAt: null,
              rawReceipt: {},
            },
          ],
        },
      });
      const entries = readStoredZipEntries(res.zip);
      const dossier = JSON.parse(new TextDecoder().decode(entries.get("04-third-party-income-proofs/zero-cpa-income-and-aml-dossier.json")!));
      expect(dossier.usLlc?.irs5472FaxSha256 ?? null).toBeNull();
      const idx = JSON.parse(new TextDecoder().decode(entries.get("02-us-6038a3-safe-harbor/00-sec6038a-safe-harbor-index.json")!));
      expect(idx.filingReceipts.form5472Completed).toBe(false);
      expect(idx.filingReceipts.form5472FaxSha256).toBeNull();
      expect(entries.has("02-us-6038a3-safe-harbor/proofs/us/stmt.pdf")).toBe(true);
      expect(entries.has("02-us-6038a3-safe-harbor/attachments/us/tx-1/receipt.pdf")).toBe(true);
      const manifest = JSON.parse(new TextDecoder().decode(entries.get("MANIFEST.sha256.json")!));
      const attEntry = manifest.files.find((f: J) => f.path === "02-us-6038a3-safe-harbor/attachments/us/tx-1/receipt.pdf");
      expect(attEntry?.sha256).toBe(sha256(entries.get(attEntry.path)!));
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  describe("Live HTTP GET /api/zero-cpa-bundle & MCP zero_cpa_portal_playbook integration", () => {
    let home: string, clean: () => void, srv: Running, boi: Server;

    beforeAll(async () => {
      [home, clean] = testBooks();
      boi = createServer((_req, res) => {
        const csv = [
          "SERIES_CODE,TIME_PERIOD,OBS_VALUE",
          "RER_USD_ILS,2025-12-31,3.6",
          "RER_USD_ILS,2026-01-10,3.6",
          "RER_USD_ILS,2026-01-15,3.6",
          "RER_USD_ILS,2026-02-03,3.6",
          "RER_USD_ILS,2026-02-20,3.6",
          "RER_USD_ILS,2026-03-01,3.6",
          "RER_USD_ILS,2026-04-01,3.6",
          "RER_USD_ILS,2026-12-31,3.6",
        ].join("\n");
        res.writeHead(200, { "Content-Type": "text/csv" }).end(csv);
      });
      await new Promise<void>((ok) => boi.listen(0, "127.0.0.1", ok));
      srv = await startTs(home, {
        OPENBOOKS_BOI_API: `http://127.0.0.1:${(boi.address() as { port: number }).port}/EXR`,
      });
    }, 30_000);

    afterAll(() => {
      srv?.stop();
      boi?.close();
      clean?.();
    });

    test("GET /api/zero-cpa-bundle returns verified 4-pillar ZIP, X-Bundle-SHA256 header, and proper 400/404 errors", async () => {
      expect((await http(srv.port, "GET", "/api/zero-cpa-bundle?e=ghost&year=2026")).status).toBe(404);
      expect((await http(srv.port, "GET", "/api/zero-cpa-bundle?e=zz-il&year=abc")).status).toBe(400);

      // Seal a dry-run IRS 5472 fax receipt so we verify Pillar 2 & Pillar 4 pick it up automatically
      const pdfDoc = await PDFDocument.create();
      pdfDoc.addPage([612, 792]);
      const pdfBytes = await pdfDoc.save();
      await http(srv.port, "POST", "/api/fax/send?e=acme", {
        year: 2026,
        form: "5472+1120",
        provider: "dry-run",
        recipient: "855-887-7737",
        pdfBase64: Buffer.from(pdfBytes).toString("base64"),
        confirm: true,
      });

      const res = await http(srv.port, "GET", "/api/zero-cpa-bundle?e=zz-il&year=2026");
      expect(res.status).toBe(200);
      expect(res.headers["content-type"]).toBe("application/zip");
      expect(res.headers["content-disposition"]).toContain("zz-il-zero-cpa-bundle-2026.zip");

      const zipBytes = new Uint8Array(res.body);
      expect(res.headers["x-bundle-sha256"]).toBe(sha256(zipBytes));

      const entries = readStoredZipEntries(zipBytes);
      expect(entries.has("MANIFEST.sha256.json")).toBe(true);
      expect(entries.has("03-il-bookkeeping-audit/INI.TXT")).toBe(true);
      expect(entries.has("03-il-bookkeeping-audit/BKMVDATA.TXT")).toBe(true);
      const receiptsJson = JSON.parse(new TextDecoder().decode(entries.get("02-us-6038a3-safe-harbor/07-irs-fax-transmission-receipts.json")!));
      expect(receiptsJson).toHaveLength(1);
      expect(receiptsJson[0].form).toBe("5472+1120");
    });

    test("MCP tool zero_cpa_portal_playbook returns complete structured guidance across IL Form 1301/150/BTL & US §6038A", async () => {
      await http(srv.port, "POST", "/api/profile?e=acme", {
        legalName: "Dolmen Gate Media LLC",
        ein: "98-7654321",
        state: "WY",
        formed: "2026-03-11",
        ownerLegalName: "Daniel Refael Elmaliah",
        ownerTin: "322554411",
      });
      await http(srv.port, "POST", "/api/person", {
        residence: "il",
        facts: { "ilTreatment.acme.2026": "transparent" },
      });

      const toolRes = await http(srv.port, "POST", "/api/tools/run", {
        name: "zero_cpa_portal_playbook",
        entity: "zz-il",
        args: { year: 2026, as_of: "2026-12-12" },
      });
      expect(toolRes.status, toolRes.body.toString()).toBe(200);
      const out = (toolRes.json() as J).result as J;

      expect(out.year).toBe(2026);
      expect(out.form1301.mandatoryPortalOptionHe).toBe('הזנת דו"ח שנתי מלא ליחיד');
      expect(out.form1301.forbiddenPortalOptionHe).toBe('הזנת דו"ח שנתי ליחיד');
      expect(Array.isArray(out.form1301.boxes)).toBe(true);
      expect(out.form150.length).toBeGreaterThanOrEqual(1);
      expect(out.form150[0].usTaxStatusLabelHe).toBe("כן שקוף");
      expect(out.btlForm672.maxAmendmentsPerYear).toBe(4);
      expect(out.btlForm672.quarterlyAlertDates).toEqual(["2026-03-20", "2026-06-20", "2026-09-20", "2026-12-10"]);
      expect(out.itaSelfService.pcn874PostponedUntil).toBe("2028-01-01");
      expect(out.sec6038A.length).toBeGreaterThanOrEqual(1);
      expect(out.sec6038A[0].carveOutApplies).toBe(true);
      expect(out.sec6038A[0].categoriesCount).toBe(6);
      expect(out.bundleEndpoint).toBe("/api/zero-cpa-bundle?e=zz-il&year=2026");
    });
  });
});
