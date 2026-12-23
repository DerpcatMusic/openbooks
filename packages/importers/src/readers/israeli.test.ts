// Israeli readers vs books.py on synthetic statements. Expected outputs come from books.py itself (fixtures/dump.py → python.json).
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { uidAmount } from "../uid.ts";
import { bitCsv, pyCsv } from "./bit.ts";
import { onezeroCsv, onezeroJson, onezeroPdf, pdftotext, pyFloat } from "./onezero.ts";
import { localDay, scraperJson } from "./scraper.ts";

const FX = join(import.meta.dirname, "fixtures");
const raw = (n: string) => readFileSync(join(FX, n));
const file = (n: string, as = n) => ({ name: as, bytes: new Uint8Array(raw(n)) });
const py = JSON.parse(raw("python.json").toString()) as Record<string, { rows: unknown[]; checks: unknown[]; uidAmounts: string[] }>;
const ctx = (meta: object = {}) => ({ meta: { name: "t", ...meta }, profile: {}, siblingPdfPeriods: () => [["2025-03-01", "2025-03-31"] as [string, string]] });
// books.py reported no checks for scraper files and has no per-row currency: the balance check is added on top (`scraperChecks`), currency is asserted separately
const same = (name: string, out: { rows: { amount: number; currency?: string }[]; checks: unknown[] }, scraperChecks?: unknown[]) => {
  expect(out.rows.map(({ currency: _, ...r }) => r)).toEqual(py[name]!.rows);
  expect(out.checks).toEqual(scraperChecks ?? py[name]!.checks);
  expect(out.rows.map((r) => uidAmount(r as never))).toEqual(py[name]!.uidAmounts);
};

describe("One Zero", () => {
  it("parses pdftotext output like books.py (bidi marks, wrapped descriptions, \\f pages, zero rows skipped)", () => {
    const out = onezeroPdf({ ...file("onezero.txt", "a.pdf"), text: raw("onezero.txt").toString() });
    same("pdf", out);
    expect(out.rows.map((r) => [r.page, r.desc])).toEqual([
      [1, "ישראל ישראלי העברה מ"],
      [2, 'בע"מ x תשלום מלקוח'],
      [2, 'חיוב - בע"מ x'],
    ]);
    same("pdf-first", onezeroPdf({ ...file("onezero-first.txt", "first.pdf"), text: raw("onezero-first.txt").toString() })); // lines[-1]
  });
  it("fails without the credits total", () => {
    expect(() => onezeroPdf({ name: "x.pdf", bytes: new Uint8Array(), text: "01/03/2025 - 31/03/2025\n" })).toThrow();
  });
  it("parses credits AND signed debits when import=all and reconciles credits total cleanly", () => {
    const out = onezeroPdf({ ...file("onezero.txt", "a.pdf"), text: raw("onezero.txt").toString() }, { meta: { import: "all" } });
    expect(out.rows.map((r) => [r.date, r.amount, r.key])).toEqual([
      ["2025-03-01", 2500.5, "10,000.00"],
      ["2025-03-09", 1000, "12,500.50"],
      ["2025-03-15", -200, "13,500.50"],
    ]);
    expect(out.checks).toEqual([{ file: "a.pdf", label: "One Zero statement", period: ["2025-03-01", "2025-03-31"], parsed: 3500.5, total: 3500.5 }]);
  });
  it("handles trailing minus, detached minus inferred from balance, and extracts Wise transfer code into row.link", () => {
    const text = [
      "One Zero",
      "תקופה: 01/04/2025 - 30/04/2025",
      "WISE TRANSFER-2472446029",
      "02/04/2025   01/04/2025    1,000.00 ש”ח    2,500.00 ש”ח   3,500.00 ש”ח",
      "העברה מחו״ל",
      "חיוב כרטיס",
      "05/04/2025   05/04/2025    3,500.00 ש”ח    150.00- ש”ח   3,350.00 ש”ח",
      "",
      "עמלה",
      "06/04/2025   06/04/2025    3,350.00 ש”ח    50.00 ש”ח   3,300.00 ש”ח",
      "",
      "עיגול",
      "07/04/2025   07/04/2025    3,300.00 ש”ח    0.01 ש”ח   3,299.99 ש”ח",
      "",
      "סך כל הזיכויים: 2,500.00 ש”ח",
    ].join("\n");
    const out = onezeroPdf({ name: "wise.pdf", bytes: new Uint8Array(), text }, { meta: { import: "all" } });
    expect(out.rows.map((r) => r.amount)).toEqual([2500, -150, -50, -0.01]);
    expect(out.rows[0]!.link).toEqual({ ref: "TRANSFER-2472446029", partnerRef: "TRANSFER-2472446029", transferId: "TRANSFER-2472446029", descriptor: "WISE" });
    expect(out.checks).toEqual([{ file: "wise.pdf", label: "One Zero statement", period: ["2025-04-01", "2025-04-30"], parsed: 2500, total: 2500 }]);
    // Default mode also extracts row.link on matching descriptions without altering fixture rows that have no code
    const def = onezeroPdf({ name: "wise.pdf", bytes: new Uint8Array(), text });
    expect(def.rows[0]!.link).toEqual({ ref: "TRANSFER-2472446029", partnerRef: "TRANSFER-2472446029", transferId: "TRANSFER-2472446029", descriptor: "WISE" });
  });
  it("onezeroCsv: parses Hebrew One Zero CSV with credits, debits, Wise code, and balance check without stealing bit.csv", () => {
    const csv = [
      "\uFEFFתאריך,תיאור,זכות,חובה,יתרה,הערות",
      '01/03/2025,הפקדה מלקוח,"10,000.00 ש""ח",,"10,000.00 ₪",',
      '05/03/2025,WISE,"2,500.50 ₪",,"12,500.50 ₪",TRANSFER-2472446029',
      '10/03/2025,שכירות,,"200.00 ₪","12,300.50 ₪",',
    ].join("\n");
    const out = onezeroCsv({ name: "onezero-2025-03.csv", bytes: new TextEncoder().encode(csv) });
    expect(out).not.toBeNull();
    expect(out!.rows.map((r) => [r.date, r.amount])).toEqual([
      ["2025-03-01", 10000],
      ["2025-03-05", 2500.5],
      ["2025-03-10", -200],
    ]);
    expect(out!.rows[1]!.link).toEqual({
      ref: "TRANSFER-2472446029",
      partnerRef: "TRANSFER-2472446029",
      transferId: "TRANSFER-2472446029",
      descriptor: "WISE",
    });
    expect(out!.checks).toEqual([
      { file: "onezero-2025-03.csv", label: "One Zero CSV", period: ["2025-03-01", "2025-03-10"], parsed: 12300.5, total: 12300.5, balance: true },
    ]);
    // Must NEVER steal bit.csv or an unbranded generic Israeli bank CSV
    expect(onezeroCsv(file("bit.csv"))).toBeNull();
    expect(onezeroCsv({ name: "hapoalim.csv", bytes: new TextEncoder().encode("תאריך,תיאור,זכות,חובה,יתרה\n01/03/2025,x,100,,100\n") })).toBeNull();
  });
  it("sync JSON: after the last PDF, credits only unless import=all; integer literals hash as ints; missing/null ids get tie-breaker keys", () => {
    const normalizeExpected = (name: string) => ({
      ...py[name]!,
      rows: (py[name]!.rows as Record<string, unknown>[]).map((r) =>
        r.key === "None" ? { ...r, key: "2025-05-02|12.5||0" } : r.key === "" ? { ...r, key: "2025-05-02|100.0|exp|0" } : r,
      ),
    });
    for (const [name, meta] of [
      ["sync", {}],
      ["sync-all", { import: "all" }],
    ] as const) {
      const out = onezeroJson(file("onezero-sync.json"), ctx(meta));
      const exp = normalizeExpected(name);
      expect(out.rows.map(({ currency: _, ...r }) => r)).toEqual(exp.rows);
      expect(out.checks).toEqual(exp.checks);
      expect(out.rows.map((r) => uidAmount(r as never))).toEqual(exp.uidAmounts);
    }
    expect(py["sync"]!.uidAmounts.slice(0, 2)).toEqual(["300", "300.0"]);
  });
  it("sync JSON: uses Asia/Jerusalem localDay, skips pending rows, normalizes bidi marks, and requires labeled/structured UETR", () => {
    const uetr = "123e4567-e89b-42d3-a456-426614174000";
    const randomUuid = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
    const payload = JSON.stringify({
      source: "onezero",
      accounts: [
        {
          accountNumber: "9",
          balance: 4050,
          txns: [
            { identifier: "old-cr", date: "2025-03-15T00:00:00", chargedAmount: 1000, description: "PDF covered credit" },
            { identifier: "old-dr", date: "2025-03-20T00:00:00", chargedAmount: -200, description: "Pre-cut debit (covered by PDF when import=all)" },
            // 2025-03-31T21:00:00Z is 2025-04-01 00:00 IDT (must survive cut="2025-03-31")
            { identifier: "midnight-il", date: "2025-03-31T21:00:00Z", chargedAmount: 50, description: "\u2066Midnight\u2069" },
            { identifier: "pend-1", status: "pending", date: "2025-04-04T00:00:00Z", chargedAmount: 999, description: "Pending hold" },
            {
              identifier: "oz-1",
              date: "2025-04-02T00:00:00",
              chargedAmount: 3500,
              description: "Wise transfer in",
              memo: `TRANSFER-88 OB-2025-42`,
              rawTransaction: { id: randomUuid, uetr },
            },
            { identifier: "oz-2", date: "2025-04-03T00:00:00", chargedAmount: -250, description: "Cloud" },
          ],
        },
      ],
    });
    const out = onezeroJson({ name: "oz.json", bytes: new TextEncoder().encode(payload), text: payload }, ctx({ import: "all" }));
    expect(out.rows.map((r) => r.key)).toEqual(["midnight-il", "oz-1", "oz-2"]);
    expect(out.rows[0]!.date).toBe("2025-04-01");
    expect(out.rows[0]!.desc).toBe("Midnight");
    expect(out.rows[1]!.memo).toBe("TRANSFER-88 OB-2025-42");
    expect(out.rows[1]!.link).toEqual({
      ref: "OB-2025-42",
      partnerRef: "OB-2025-42",
      transferId: "TRANSFER-88",
      uetr,
      descriptor: "WISE",
    });
    expect(out.checks).toEqual([{ file: "oz.json", label: "One Zero", period: ["2025-03-15", "2025-04-03"], parsed: 4100, total: 4050, balance: true }]);
  });
  it("sync JSON: rejects bare UUIDv4 in rawTransaction without uetr field", () => {
    const bareUuid = "123e4567-e89b-42d3-a456-426614174000";
    const payload = JSON.stringify({
      source: "onezero",
      accounts: [
        {
          accountNumber: "9",
          txns: [{ identifier: "x", date: "2025-04-02T00:00:00", chargedAmount: 10, description: "Pay", rawTransaction: { endToEndId: bareUuid } }],
        },
      ],
    });
    const out = onezeroJson({ name: "oz.json", bytes: new TextEncoder().encode(payload), text: payload }, ctx());
    expect(out.rows[0]!.link?.uetr).toBeUndefined();
  });
  it.skipIf(spawnSync("pdftotext", ["-v"]).error !== undefined)("runs pdftotext -layout on the bytes", () => {
    const pdf = minimalPdf("Hello One Zero"),
      dir = mkdtempSync(join(tmpdir(), "ob-oz-"));
    try {
      writeFileSync(join(dir, "a.pdf"), pdf);
      const byPath = spawnSync("pdftotext", ["-layout", join(dir, "a.pdf"), "-"]).stdout.toString();
      expect(pdftotext(pdf)).toBe(byPath);
      expect(byPath).toContain("Hello One Zero");
    } finally {
      rmSync(dir, { recursive: true });
    }
  });
});

describe("israeli-bank-scrapers", () => {
  it("reads banks and cards like books.py (pending skipped, twin rows, installments, foreign currency memo)", () => {
    const hap = scraperJson(file("hapoalim-sync.json"));
    same("hapoalim", hap, [
      { file: "hapoalim-sync.json", label: "Hapoalim ••1234", period: ["2025-01-01", "not a date"], parsed: 950.66, total: 900, balance: true }, // sums every row since the account began
    ]);
    expect(hap.rows.slice(0, 3).map((r) => r.date)).toEqual(["2025-03-02", "2025-03-06", "2025-03-06"]);
    expect(new Set(hap.rows.map((r) => r.key)).size).toBe(hap.rows.length);
    const max = scraperJson(file("max-sync.json"));
    const maxExpected = (py["max"]!.rows as Record<string, unknown>[]).map((r) => (r.memo === "installment None/3" ? { ...r, memo: "" } : r));
    expect(max.rows.map(({ currency: _, ...r }) => r)).toEqual(maxExpected);
    expect(max.checks).toEqual(py["max"]!.checks);
    expect(max.rows.map((r) => uidAmount(r as never))).toEqual(py["max"]!.uidAmounts);
    expect(max.rows[0]!.memo).toBe("-12.5 USD");
    expect(max.rows[1]!.memo).toBe("installment 2/6");
    // a card row always says its currency (the books may be in another); a bank's shekel rows leave it to the books
    expect(new Set(max.rows.map((r) => r.currency))).toEqual(new Set(["ILS", "EUR"]));
    expect(hap.rows.some((r) => r.currency)).toBe(false);
    // a foreign-currency account (per-account `currency`) and currency symbol spellings
    const acct = (currency: unknown, charged?: unknown) =>
      scraperJson({
        name: "x.json",
        bytes: new TextEncoder().encode(
          JSON.stringify({
            companyId: "x",
            accounts: [{ accountNumber: "1", currency, txns: [{ date: "2025-01-01", chargedAmount: -1, chargedCurrency: charged, description: "d" }] }],
          }),
        ),
      }).rows[0]!.currency;
    expect([acct("USD"), acct("USD", "EUR"), acct("₪"), acct(undefined, "NIS"), acct("$"), acct("€"), acct("£"), acct("junk")]).toEqual([
      "USD",
      "EUR",
      undefined,
      undefined,
      "USD",
      "EUR",
      "GBP",
      undefined,
    ]);
  });
  it("guards installment processedDate fallback, normalizes oc currency, skips empty zero balance check, and ignores bare rawTransaction UUIDv4", () => {
    const bare = "123e4567-e89b-42d3-a456-426614174000";
    const out = scraperJson({
      name: "s.json",
      bytes: new TextEncoder().encode(
        JSON.stringify({
          companyId: "max",
          accounts: [
            {
              accountNumber: "1111",
              balance: 0,
              txns: [],
            },
            {
              accountNumber: "2222",
              txns: [
                {
                  date: "2025-03-10T00:00:00Z",
                  chargedAmount: -10,
                  chargedCurrency: "USD",
                  originalAmount: -10,
                  originalCurrency: "$",
                  description: "Shop",
                  installments: { total: 3 },
                  rawTransaction: { id: bare },
                },
              ],
            },
          ],
        }),
      ),
    });
    expect(out.checks).toEqual([]); // empty account with balance 0 emits no spurious check
    expect(out.rows[0]!.date).toBe("2025-03-10"); // fell back to t.date when processedDate missing
    expect(out.rows[0]!.memo).toBe(""); // normalized "$" === "USD" and omitted "installment None/3"
    expect(out.rows[0]!.link?.uetr).toBeUndefined(); // bare UUIDv4 not promoted to UETR
  });
  it("reads decoded text when read() passes it", () => {
    const max = scraperJson({ ...file("max-sync.json"), text: raw("max-sync.json").toString() });
    const maxExpected = (py["max"]!.rows as Record<string, unknown>[]).map((r) => (r.memo === "installment None/3" ? { ...r, memo: "" } : r));
    expect(max.rows.map(({ currency: _, ...r }) => r)).toEqual(maxExpected);
  });
  it("_local_day: the Israeli calendar day, Python's fromisoformat fallbacks", () => {
    const days = JSON.parse(raw("days.json").toString()) as string[];
    expect(days.map(localDay)).toEqual(JSON.parse(raw("days-python.json").toString()));
    expect(localDay("2025-07-01T21:00:00Z")).toBe("2025-07-02"); // IDT
    expect(localDay("2025-01-01T21:59:00Z")).toBe("2025-01-01"); // IST
    expect(localDay(null)).toBe("None");
  });
});

describe("bit", () => {
  it("reads credits from others like books.py", () => {
    same("bit", bitCsv(file("bit.csv"), { profile: { bitName: "Me Myself" } }));
    same("bit-noowner", bitCsv(file("bit.csv"), { profile: {} }));
  });
  it("rejects files with no bit rows or bad UTF-8", () => {
    expect(() => bitCsv({ name: "x.csv", bytes: new TextEncoder().encode("a,b\n") }, { profile: {} })).toThrow("not a bit export");
    expect(() => bitCsv({ name: "x.csv", bytes: new Uint8Array([0xff, 0xfe]) }, { profile: {} })).toThrow();
  });
  it("csv.reader semantics", () => {
    expect(pyCsv('a,"b,c"\r\n\n"x""y",z"q\r"open\nline')).toEqual([["a", "b,c"], [], ['x"y', 'z"q'], ["open\nline"]]);
    expect(pyCsv('"ab"c,\n')).toEqual([["abc", ""]]);
  });
  it("float() semantics", () => {
    expect(pyFloat(" 1_000.5 ")).toBe(1000.5);
    expect(pyFloat("-.5e1")).toBe(-5);
    for (const bad of ["", "0x10", "1,0", "abc", "1__0"]) expect(() => pyFloat(bad)).toThrow();
  });
});

/** A one-page PDF with one ASCII line (Helvetica), xref offsets computed. */
function minimalPdf(text: string): Uint8Array {
  const stream = `BT /F1 12 Tf 20 50 Td (${text}) Tj ET`;
  const objs = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 100] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let out = "%PDF-1.4\n";
  const offs = objs.map((o, i) => {
    const at = out.length;
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
    return at;
  });
  const xref = out.length;
  out += `xref\n0 6\n0000000000 65535 f \n${offs.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(out);
}
