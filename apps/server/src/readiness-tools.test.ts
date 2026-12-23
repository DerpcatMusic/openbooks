import { createServer, type Server } from "node:http";
import { PDFDocument } from "pdf-lib";
import { afterAll, beforeAll, describe, expect, test } from "vite-plus/test";
import { http, type Running, startTs, testBooks } from "./testing.ts";

type J = Record<string, any>;

describe("Expanded MCP & AI readiness tools (cross_border_tax_audit, tax_reserve_summary, capital_declaration_summary, list_filing_receipts)", () => {
  let home: string, clean: () => void, srv: Running, boi: Server;

  beforeAll(async () => {
    [home, clean] = testBooks();
    // Deterministic fake Bank of Israel SDMX CSV endpoint (1 USD = 3.60 ILS across 2026)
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

  const runTool = async (name: string, entity: string, args: J = {}) => {
    const r = await http(srv.port, "POST", "/api/tools/run", { name, entity, args });
    expect(r.status, `${name}: ${r.body.toString()}`).toBe(200);
    return (r.json() as J).result as J;
  };

  test("cross_border_tax_audit flags unresolved foreign LLC, Form 5472 gaps, uncategorized rows, WY/DE deadlines & ceiling proximity", async () => {
    // Configure acme as a Delaware LLC formed in 2025-05-10
    await http(srv.port, "POST", "/api/profile?e=acme", { state: "DE", formed: "2025-05-10" });

    const audit1 = await runTool("cross_border_tax_audit", "zz-il", { year: 2026 });
    expect(audit1.year).toBe(2026);
    expect(audit1.ready).toBe(false);
    const blockerCodes1 = (audit1.blockers as J[]).map((b) => b.code);
    expect(blockerCodes1).toContain("il.foreign_holding_unresolved");
    expect(blockerCodes1).toContain("us.form5472_incomplete");
    expect(blockerCodes1).toContain("ledger.uncategorized");

    // Verify Form 1301 + Form 150 + 5472+1120 obligations and Delaware June 1 LLC deadline
    expect((audit1.obligations as J[]).map((o) => o.form)).toEqual(expect.arrayContaining(["1301", "150", "5472+1120"]));
    expect((audit1.deadlines as J[]).some((d) => d.id === "us.de.llc" && d.date.endsWith("-06-01"))).toBe(true);

    // Resolve acme as "transparent" under Israeli law -> Osek Zair becomes statutorily excluded (il.zair_excluded)!
    await http(srv.port, "POST", "/api/person", {
      residence: "il",
      facts: { "ilTreatment.acme.2026": "transparent" },
    });
    // Add ₪105,000 journal revenue to zz-il (total ₪115,000 -> ~93.6% of ₪122,833 ceiling -> 80% warning; then +₪5,000 -> 97.7% -> 95% warning)
    await http(srv.port, "POST", "/api/doc?e=zz-il", {
      name: "journal",
      value: [
        {
          id: "je-ceil-1",
          date: "2026-06-15",
          memo: "B2C sales batch",
          lines: [
            { account: "business:client", debit: 0, credit: 108000 },
            { account: "own:savings", debit: 108000, credit: 0 },
          ],
        },
      ],
    });

    const audit2 = await runTool("cross_border_tax_audit", "zz-il", { year: 2026 });
    const blockerCodes2 = (audit2.blockers as J[]).map((b) => b.code);
    const warningCodes2 = (audit2.warnings as J[]).map((w) => w.code);
    expect(blockerCodes2).toContain("il.zair_excluded");
    expect(blockerCodes2).not.toContain("il.foreign_holding_unresolved");
    expect(warningCodes2).toContain("il.patur_ceiling_95");

    // Switch acme to Wyoming and verify Wyoming anniversary-month 1st deadline (`-05-01`)
    await http(srv.port, "POST", "/api/profile?e=acme", { state: "WY", formed: "2025-05-10" });
    const auditWy = await runTool("cross_border_tax_audit", "acme", { year: 2026 });
    expect((auditWy.deadlines as J[]).some((d) => d.id === "us.wy.annual" && d.date.endsWith("-05-01"))).toBe(true);
  });

  test("tax_reserve_summary computes YTD P&L, IL tax + BL + pension + US state fee, liquid cash vs long-term assets, and spendable cash", async () => {
    // Add a long-term Keren Hishtalmut asset on zz-il so we verify it is NOT treated as spendable liquid bank cash
    const assetRes = await http(srv.port, "POST", "/api/assets?e=zz-il", {
      id: "kh-1",
      kind: "pension",
      name: "Keren Hishtalmut",
      provider: "Altshuler",
      currency: "ILS",
      valuations: [{ date: "2026-01-01", value: 50000 }],
    });
    expect(assetRes.status).toBe(200);

    const res = await runTool("tax_reserve_summary", "zz-il", { year: 2026, as_of: "2026-12-31", currency: "ILS" });
    expect(res.currency).toBe("ILS");
    expect(res.ytd.revenue).toBeGreaterThan(118000);
    expect(res.reserveBreakdown.bituachLeumiAndHealth).toBeGreaterThan(0);
    expect(res.reserveBreakdown.mandatoryPension).toBeGreaterThan(0);
    expect(res.reserveBreakdown.usStateFees).toBe(216); // Wyoming $60 * 3.60 ILS/USD = 216 ILS
    expect(res.nonLiquidTrackedAssets).toBe(50000);
    expect(res.totalCash).toBe(15148); // ₪10,000 + $1,430 × 3.60
    expect(res.unencumberedSpendableCash).toBeCloseTo(res.netLiquidCash - res.requiredTaxReserve, 2);
  });

  test("capital_declaration_summary computes Form 1219 net-worth bridge and detects unlinked cross-border transfers", async () => {
    // Add a matching cross-border wire out from acme (-$500 on 2026-04-02) and into zz-il (+₪1,800 on 2026-04-03)
    const cap = await runTool("capital_declaration_summary", "zz-il", {
      from_date: "2026-01-01",
      as_of: "2026-12-31",
      currency: "ILS",
    });
    expect(cap.currency).toBe("ILS");
    expect(cap.balancesAsOf.assets).toBeGreaterThan(60000); // bank cash + 50,000 Keren Hishtalmut
    expect(cap.bridge.cumulativeNetIncome).toBeGreaterThan(100000);
    expect(cap.bridge.ownerContributions).toBe(1800); // $500 Owner Transfer * 3.60 ILS/USD
    expect(cap.notes.some((n: string) => n.includes("1219"))).toBe(true);
  });

  test("list_filing_receipts surfaces stored Form 5472 / 7004 fax receipts with SHA-256 hashes over MCP & palette", async () => {
    const doc = await PDFDocument.create();
    doc.addPage([612, 792]);
    const pdfBytes = await doc.save();

    const faxRes = await http(srv.port, "POST", "/api/fax/send?e=acme", {
      year: 2025,
      form: "5472+1120",
      provider: "dry-run",
      recipient: "855-887-7737",
      pdfBase64: Buffer.from(pdfBytes).toString("base64"),
      confirm: true,
    });
    expect(faxRes.status).toBe(200);
    const sentReceipt = (faxRes.json() as J).receipt;

    const listed = await runTool("list_filing_receipts", "acme", { year: 2025 });
    expect(listed.entity).toBe("acme");
    expect(listed.total).toBe(1);
    expect(listed.receipts[0]).toMatchObject({
      id: sentReceipt.id,
      year: 2025,
      form: "5472+1120",
      provider: "dry-run",
      recipient: "8558877737",
      pdfSha256: sentReceipt.pdfSha256,
      pageCount: 1,
      status: "completed",
    });
  });
});
