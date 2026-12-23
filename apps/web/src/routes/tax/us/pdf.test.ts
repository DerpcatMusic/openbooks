// The writer refuses a form it cannot fill completely; every field the 5472 / 1120 maps write exists in the blanks next to this file.
import { readFileSync } from "node:fs";
import { PDFDict, PDFDocument, PDFStream } from "pdf-lib";
import { describe, expect, it } from "vite-plus/test";
import { defaultReferenceId, form1120, form1120ProForma, form5472, IRS_PREFIX, PRO_FORMA_STAMP, type IrsInput } from "@openbooks/country-us";
import { fill1120, fill7004, filingPacket, NoBlank, writeFields } from "./pdf.ts";

const blank = (f: string) => PDFDocument.load(readFileSync(new URL(`./${f}`, import.meta.url)));

// Mock fetch for local PDF blanks in node/bun unit tests
const origFetch = globalThis.fetch;
function withLocalPdfFetch<T>(fn: () => Promise<T>): Promise<T> {
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const urlStr = String(input);
    if (urlStr.startsWith("file://")) {
      const buf = readFileSync(new URL(urlStr));
      return new Response(buf, { status: 200, headers: { "content-type": "application/pdf" } });
    }
    return origFetch(input);
  }) as typeof fetch;
  return fn().finally(() => {
    globalThis.fetch = origFetch;
  });
}

// every profile field (incl. 4b(1)/4b(2)/4b(3), 8b(1)/8b(2)/8b(3), Part V c2_6, Part VI c2_7) and every kind of owner transaction
const full: IrsInput = {
  year: 2025,
  legalName: "Acme Sound LLC",
  ein: "12-3456789",
  state: "WY",
  formed: "2025-03-07",
  address: "30 N Gould St Ste R",
  cityStateZip: "Sheridan, WY 82801",
  naics: "512230",
  business: "Music publishing",
  owner: "Dana Levi",
  ownerAddress: "12 Herzl St, Tel Aviv, Israel",
  ownerCountry: "Israel",
  ownerTin: "123456782",
  ownerReferenceId: defaultReferenceId("Acme Sound LLC", "Dana Levi", 1),
  businessCountries: "Israel",
  taxReturnCountry: "Israel",
  totalAssets: 12345.67,
  ipLicenseArrangement: {
    enabled: true,
    scope: "Audio plugins and master catalog",
  },
  partVII: { q37: false, q39: false, q40a: false, q41a: false, q42a: false, q42b: false, q43a: false },
  transactions: [
    { date: "2025-04-02", desc: "Owner capital", amount: 5000, treatment: "contribution" },
    { date: "2025-04-15", desc: "Owner services fee", amount: -1200, treatment: "services" },
    { date: "2025-05-02", desc: "Hosting the owner paid", amount: 90, treatment: "reimbursement" },
    { date: "2025-11-20", desc: "Draw", amount: -1250.5, treatment: "distribution" },
  ],
};
const corp = { ...full, revenue: 100000, cogs: 10000, advertising: 5000, otherDeductions: 25000, otherIncome: 100, corpRate: 0.21 };

describe("every field the IRS maps write exists in the blank", () => {
  it("5472 as a foreign-owned DE (incl. Reference ID & Part VI c2_7) and as a corporation", async () => {
    const deFields = form5472(full);
    expect(deFields["Page1[0].f1_22[0]"]).toBeDefined();
    expect(deFields["Page2[0].f2_3[0]"]).toBeDefined();
    expect(deFields["Page2[0].PartV[0].c2_6[0]"]).toBe("X");
    expect(deFields["Page2[0].PartVI[0].c2_7[0]"]).toBe("X");
    expect(writeFields(await blank("f5472.pdf"), deFields)).toEqual([]);
    expect(writeFields(await blank("f5472.pdf"), form5472({ ...full, de: false }))).toEqual([]);
  });
  it("1120 pro forma and the C-corp page 1", async () => {
    expect(writeFields(await blank("f1120.pdf"), form1120ProForma(full))).toEqual([]);
    expect(writeFields(await blank("f1120.pdf"), form1120ProForma({ ...full, year: 2026, forcePeriodHeader: true }))).toEqual([]);
    expect(writeFields(await blank("f1120.pdf"), form1120(corp))).toEqual([]);
  });
  it("draws ticks as shapes, so a box never prints empty where ZapfDingbats is missing", async () => {
    const doc = await blank("f5472.pdf");
    writeFields(doc, { "Page1[0].c1_4[0]": "X" });
    const [w] = doc.getForm().getCheckBox(`${IRS_PREFIX}Page1[0].c1_4[0]`).acroField.getWidgets();
    const on = doc.context.lookup((w!.getNormalAppearance() as PDFDict).get(w!.getAppearanceState()!));
    expect(on).toBeInstanceOf(PDFStream);
    expect(String((on as PDFStream).dict)).not.toContain("ZaDb");
  });
  it("prints a line that is too long smaller instead of cutting it off", async () => {
    const doc = await blank("f5472.pdf");
    writeFields(doc, { "Page1[0].f1_22[0]": "REF" + "W".repeat(37), "Page1[0].f1_21[0]": "REF1" });
    const size = (n: string) =>
      Number(/([\d.]+) Tf/.exec(doc.getForm().getTextField(`${IRS_PREFIX}Page1[0].${n}`).acroField.getDefaultAppearance() ?? "")?.[1]);
    expect(size("f1_22[0]")).toBeLessThan(6);
    expect(size("f1_21[0]")).toBeGreaterThanOrEqual(8);
  });
  it("a field the blank lacks is reported, not skipped", async () => {
    expect(writeFields(await blank("f5472.pdf"), { "Page9[0].nope[0]": "x" })).toEqual([expect.stringContaining("Page9[0].nope[0]")]);
  });
});

describe("1120 blank resolution & 2026 DE pro-forma support", () => {
  it("refuses C-corp 1120 for 2026 (no official 2026 C-corp blank) and any pre-2025 year", async () => {
    await expect(fill1120({ ...corp, year: 2026 })).rejects.toBeInstanceOf(NoBlank);
    await expect(fill1120({ year: 2024 })).rejects.toBeInstanceOf(NoBlank);
  });

  it("renders 2026 foreign-owned DE pro-forma 1120 and full filing packet (1120 + 5472 + Part V + Part VI)", async () => {
    await withLocalPdfFetch(async () => {
      const proFormaBytes = await fill1120({ ...full, year: 2026, formed: "2026-03-12" });
      const loaded1120 = await PDFDocument.load(proFormaBytes);
      expect(loaded1120.getPageCount()).toBeGreaterThanOrEqual(1);
      expect(PRO_FORMA_STAMP).toBe("Foreign-owned U.S. DE");

      const packetBytes = await filingPacket({ ...full, year: 2026, formed: "2026-03-12" });
      const loadedPacket = await PDFDocument.load(packetBytes);
      // 1 page (1120 pro-forma) + 3 pages (Form 5472) + 1 page (Part V statement) + 1 page (Part VI statement) = 6 pages
      expect(loadedPacket.getPageCount()).toBe(6);
    });
  });
});

it("the 7004 fills the IRS's own page: form code 12, the short first year, no tax due", async () => {
  const doc = await PDFDocument.load(await withLocalPdfFetch(() => fill7004(full)));
  const at = (n: number) => doc.getForm().getTextField(`${IRS_PREFIX}Page1[0].f1_${n}[0]`).getText();
  expect([1, 2, 5, 6, 8, 9, 10, 12, 18].map(at)).toEqual(["Acme Sound LLC", "12-3456789", "Sheridan", "WY", "82801", "1", "2", "March 7", "0"]);
});
