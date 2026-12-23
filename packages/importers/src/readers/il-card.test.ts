import { describe, expect, it } from "vite-plus/test";
import { isCardBill, ledger } from "@openbooks/core";
import type { StoredTxn } from "@openbooks/schema";
import { ilCardCsv } from "./il-card.ts";

const enc = (s: string) => new TextEncoder().encode(s);

describe("ilCardCsv (Isracard / Max / Cal / Amex)", () => {
  it("parses Isracard Hebrew CSV with preamble, installments, FX, refunds, and summary rows", () => {
    const csv = [
      "ישראכרט - פירוט חיובים לכרטיס מסתיים ב-4321",
      "",
      "תאריך עסקה,שם בית העסק,סכום עסקה,מטבע עסקה,סכום חיוב,תאריך חיוב,פירוט נוסף",
      '10/03/2026,CLOUDFLARE,20.00,USD,74.50,02/04/2026,עסקת חו"ל',
      "15/01/2026,KSP מחשבים,3600.00,₪,300.00,02/04/2026,תשלום 3 מתוך 12",
      "18/03/2026,שופרסל,-45.00,₪,-45.00,02/04/2026,זיכוי",
      "19/03/2026,קפה קפה,18.00,₪,18.00,02/04/2026,",
      "19/03/2026,קפה קפה,18.00,₪,18.00,02/04/2026,",
      'סה"כ חיוב,,,,365.50,,',
    ].join("\n");

    const out = ilCardCsv({ name: "isracard-2026-04.csv", bytes: enc(csv) });
    expect(out).not.toBeNull();
    expect(out!.rows).toHaveLength(5);

    // Foreign SaaS charge: booked in ILS negative, original USD preserved in memo
    expect(out!.rows[0]).toMatchObject({
      date: "2026-03-10",
      amount: -74.5,
      desc: "CLOUDFLARE",
      account: "Isracard ••4321",
      source: "card-csv:isracard",
    });
    expect(out!.rows[0]!.memo).toContain("-20.0 USD");

    // Installment: booked on billing date (cash-basis), normalized installment memo
    expect(out!.rows[1]).toMatchObject({
      date: "2026-04-02",
      amount: -300,
      desc: "KSP מחשבים",
      memo: "installment 3/12",
    });

    // Refund: positive amount
    expect(out!.rows[2]).toMatchObject({
      date: "2026-03-18",
      amount: 45,
      desc: "שופרסל",
    });

    // Two identical coffees on the same day keep distinct dedup keys
    expect(out!.rows[3]!.key).not.toBe(out!.rows[4]!.key);

    // Check total reconciles to -365.50
    expect(out!.checks).toEqual([{ file: "isracard-2026-04.csv", label: "Isracard CSV", period: ["2026-03-10", "2026-04-02"], parsed: -365.5, total: -365.5 }]);
  });

  it("auto-reconciles monthly One Zero Isracard lump-sum debit via ledger isCardBill (no double-counting)", () => {
    const csv = ["תאריך עסקה,שם בית העסק,סכום חיוב,4 ספרות אחרונות", "05/03/2026,HETZNER ONLINE,120.00,8899", "12/03/2026,GITHUB,35.00,8899"].join("\n");
    const out = ilCardCsv({ name: "isracard-export.csv", bytes: enc(csv) })!;
    const cardTxns: StoredTxn[] = out.rows.map((r, i) => ({
      id: `c${i}`,
      date: r.date,
      amount: r.amount,
      desc: r.desc,
      memo: r.memo,
      source: r.source,
      account: r.account,
      file: r.file,
      page: r.page,
    }));
    const bankBill: StoredTxn = {
      id: "b1",
      date: "2026-04-02",
      amount: -155,
      desc: "חיוב ישראכרט",
      memo: "",
      source: "onezero",
      account: "One Zero ••1111",
      file: "oz.pdf",
      page: 1,
    };

    expect(isCardBill(bankBill, [cardTxns[0]!.account])).toBe(true);
    const rows = ledger([...cardTxns, bankBill], {}, []);
    const billRow = rows.find((r) => r.id === "b1")!;
    expect(billRow.category).toBe("transfer:internal");
    expect(billRow.why).toBe("auto-transfer");
  });

  it("detects Max, Cal, and Amex issuers cleanly and never steals plain bank CSVs", () => {
    const maxCsv = "תאריך עסקה,שם בית העסק,סכום חיוב\n01/05/2026,AWS,50.00\n";
    expect(ilCardCsv({ name: "max-may.csv", bytes: enc(maxCsv) })!.rows[0]!.account).toBe("Max");
    expect(ilCardCsv({ name: "visa-cal-may.csv", bytes: enc(maxCsv) })!.rows[0]!.account).toBe("Visa Cal");
    expect(ilCardCsv({ name: "amex-may.csv", bytes: enc(maxCsv) })!.rows[0]!.account).toBe("Amex");

    // Plain Israeli bank CSV (חובה/זכות, not card billing columns) must return null
    const bankCsv = "תאריך,תיאור,זכות,חובה,יתרה\n01/03/2026,העברה,100,,100\n";
    expect(ilCardCsv({ name: "hapoalim.csv", bytes: enc(bankCsv) })).toBeNull();
  });

  it("handles Amex exported from Isracard portal, avoids year/BIN last4 false matches, and parses Hebrew header variants", () => {
    const csv = [
      "קבוצת ישראכרט - אמריקן אקספרס - כרטיס 4580-1234-5678-9012",
      "תאריך העסקה,שם בית העסק,סכום חיוב (₪),תאריך חיוב,הערות",
      "01/04/2026,ANTHROPIC,100.00,02/05/2026,תשלום 2 מ-3",
    ].join("\n");
    const out = ilCardCsv({ name: "card_2026_statement.csv", bytes: enc(csv) })!;
    expect(out.rows[0]).toMatchObject({
      account: "Amex",
      source: "card-csv:amex",
      date: "2026-05-02",
      amount: -100,
      memo: "installment 2/3",
    });
  });

  it("reads a second table with its own columns, the billing currency, and a shop named Total", () => {
    const csv = [
      "תאריך עסקה,שם בית העסק,סכום חיוב",
      "2026-05-01,Total,50.00",
      'סה"כ,,50.00',
      "תאריך עסקה,סכום חיוב,מטבע חיוב,שם בית העסק",
      "03/05/2026,9.00,$,GITHUB",
      'סה"כ,9.00,$,',
    ].join("\n");
    const out = ilCardCsv({ name: "isracard.csv", bytes: enc(csv) })!;
    expect(out.rows.map((r) => [r.date, r.desc, r.amount, r.currency])).toEqual([
      ["2026-05-01", "Total", -50, undefined],
      ["2026-05-03", "GITHUB", -9, "USD"],
    ]);
    expect(out.checks).toEqual([]);
  });
});
