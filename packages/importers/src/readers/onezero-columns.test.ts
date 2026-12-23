import { describe, expect, it } from "vite-plus/test";
import { onezeroPdf } from "./onezero.ts";

// pdftotext -layout shape of a real One Zero statement (columns יתרה | זיכויים | חיובים), with the three quirks seen in the wild:
// a debit/credit cell glued onto the description, a negative balance whose minus prints after the cell, and a single-line row.
const text = [
  "פירוט של תנועות שקליות בחשבון בין תאריכים",
  "01/01/2026 - 31/01/2026",
  "100ש”ח              יתרה קודמת:",
  "300ש”ח           סך כל הזיכויים:",
  "יתרה          זיכויים          חיובים      פרטי הפעולה      תאריך ערך     תאריך תנועה",
  "-ישראכרט-דיירקט",
  "50ש”ח     0ש”ח     50ש”ח       02/01/2026    02/01/2026",
  "חיוב מ",
  "Da2101000750417/",
  "250ש”ח    200ש”ח        מיידית 0 niel Rafae/ש”ח      05/01/2026     04/01/2026",
  "העברה",
  "-ישראכרט-דיירקט",
  "50ש”ח -        0ש”ח      300ש”ח       06/01/2026    06/01/2026",
  "חיוב מ",
  "50ש”ח     100ש”ח     0ש”ח     העברה לגילי דלל     07/01/2026    07/01/2026",
  "בכבוד רב,",
].join("\n");

describe("onezeroPdf full import, column layout", () => {
  it("books every credit and debit, recovering glued cells and negative balances from the running balance", () => {
    const r = onezeroPdf({ name: "oz.pdf", bytes: new Uint8Array(), text }, { meta: { import: "all" } });
    expect(r.rows.map((x) => x.amount)).toEqual([-50, 200, -300, 100]);
    expect(r.rows[0]!.desc).toContain("ישראכרט");
    expect(r.rows[3]!.desc).toBe("העברה לגילי דלל");
    expect(r.checks[0]).toMatchObject({ parsed: 300, total: 300 });
  });
  it("proves every row was read: opening balance plus all rows is the printed closing balance", () => {
    const at = (closing: string) =>
      onezeroPdf(
        { name: "oz.pdf", bytes: new Uint8Array(), text: text.replace("בכבוד רב,", `${closing}              יתרה חדשה:`) },
        { meta: { import: "all" } },
      ).checks[1];
    expect(at("50ש”ח")).toMatchObject({ label: "One Zero", balance: true, period: ["2026-01-01", "2026-01-31"], parsed: 50, total: 50 });
    expect(at("57ש”ח -")).toMatchObject({ parsed: 50, total: -57 });
  });
});
