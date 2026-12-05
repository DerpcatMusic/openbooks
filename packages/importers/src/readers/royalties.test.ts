import { Schema, StatementRow } from "@openbooks/schema";
import { describe, expect, it } from "vite-plus/test";
import { read, type ReadContext } from "../read.ts";
import { detectRoyaltyProvider, extractRoyaltyTaxSummary, parseRoyaltyStatement } from "./royalties.ts";

const ctx: ReadContext = {
  meta: { name: "Daniel Elmaliah", kind: "il-osek-patur", currency: "ILS" },
  profile: {},
  csvProfiles: [],
  siblingPdfPeriods: () => [],
};

const enc = (s: string) => new TextEncoder().encode(s);

function encodeUtf16LeWithBom(s: string): Uint8Array {
  const out = new Uint8Array(2 + s.length * 2);
  out[0] = 0xff;
  out[1] = 0xfe;
  for (let i = 0; i < s.length; i++) {
    const code = s.charCodeAt(i);
    out[2 + i * 2] = code & 0xff;
    out[2 + i * 2 + 1] = (code >> 8) & 0xff;
  }
  return out;
}

describe("Music Royalty Statement Readers & 1042-S / Form 1324 Summary", () => {
  const ascapWriterCsv = [
    "Distribution Date,Distribution Year,Distribution Quarter,Party ID,Party Type,Work Title,Work ID,Domestic/International,Territory,Dollars,US Tax Withheld",
    "2026-04-22,2026,1,998877,Writer,Neon Horizon,W1001,Domestic,US,250.00,25.00",
    "2026-04-22,2026,1,998877,Writer,Neon Horizon,W1001,International,United Kingdom,80.00,0.00",
    "2026-04-22,2026,1,998877,Publisher,Carbon Pulse,W1002,Domestic,US,150.00,15.00",
  ].join("\n");

  // Too Lost statement BEFORE W-8BEN approval: 30% statutory NRA withholding on US-source streams!
  const tooLostStatutoryCsv = [
    "Reporting Date,Sale Month,Store,Territory,Track Title,ISRC,Earnings (USD),US Tax Withheld",
    "2026-05-15,2026-03,Spotify,US,Shadow Glass,QZ1232600001,100.00,30.00",
    "2026-05-15,2026-03,Apple Music,DE,Shadow Glass,QZ1232600001,60.00,0.00",
    "2026-05-15,2026-03,YouTube,JP,Shadow Glass,QZ1232600001,0.004512,0.00",
  ].join("\n");

  // Symphonic TSV export (10% Treaty Art. 14 withholding on US-source royalties + 15% Symphonic fee)
  const symphonicTsv = [
    "Statement Date\tReporting Period\tDigital Service Provider\tTerritory\tTrack Title\tISRC\tGross Royalty\tSymphonic Share\tUS Tax Withheld\tNet Royalty",
    "2026-06-10\t2026-04\tSpotify\tUS\tSubzero\tUSABC2600010\t200.00\t30.00\t20.00\t150.00",
    "2026-06-10\t2026-04\tTidal\tFR\tSubzero\tUSABC2600010\t50.00\t7.50\t0.00\t42.50",
  ].join("\n");

  // LabelGrid CSV export
  const labelGridCsv = [
    "Statement Date,Sales Period,Channel,Country,Title,ISRC,Catalog,Gross Revenue,Split Fee,Net Revenue,Tax Withheld",
    "2026-07-05,2026-05,Beatport,US,Obsidian Club Mix,GBXYZ2600099,MAT009,120.00,18.00,90.00,12.00",
    "2026-07-05,2026-05,Beatport,NL,Obsidian Club Mix,GBXYZ2600099,MAT009,40.00,6.00,34.00,0.00",
  ].join("\n");

  // Bandcamp Raw Data CSV (UTF-16LE with BOM, marketplace tax excluded, revenue share + processor fee split, payout row)
  const bandcampCsv = [
    "date,item type,item name,currency,sub total,marketplace tax,bandcamp revenue share,payment processor fee,us tax withheld,net amount,country code,bandcamp transaction id",
    "11/02/2026,album,PRISM-8 OST,USD,20.00,3.80,3.00,0.88,2.00,14.12,US,bc_sale_1",
    "11/03/2026,track,Crystal Caustic,USD,10.00,1.90,1.50,0.59,0.00,7.91,DE,bc_sale_2",
    "11/05/2026,payout,Daily Payout,USD,0.00,0.00,0.00,0.00,0.00,22.03,,bc_po_99",
  ].join("\n");

  it("auto-detects ASCAP, Too Lost, Symphonic (.tsv), LabelGrid, and UTF-16LE Bandcamp statements via read()", () => {
    expect(detectRoyaltyProvider(ascapWriterCsv)).toBe("ascap");
    expect(detectRoyaltyProvider(tooLostStatutoryCsv)).toBe("toolost");
    expect(detectRoyaltyProvider(symphonicTsv)).toBe("symphonic");
    expect(detectRoyaltyProvider(labelGridCsv)).toBe("labelgrid");
    expect(detectRoyaltyProvider(encodeUtf16LeWithBom(bandcampCsv))).toBe("bandcamp");

    const ascapOut = read({ name: "ascap-2026-q1.csv", bytes: enc(ascapWriterCsv) }, ctx);
    for (const r of ascapOut.rows) expect(Schema.is(StatementRow)(r)).toBe(true);
    expect(ascapOut.rows.map((r) => [r.source, r.account, r.amount, r.kind, r.desc])).toEqual([
      ["royalty:ascap", "ASCAP Royalties", 250, "royalty", "ASCAP · Neon Horizon"],
      ["royalty:ascap", "ASCAP Royalties", -25, "tax_withheld", "ASCAP US Tax Withheld"],
      ["royalty:ascap", "ASCAP Royalties", 80, "royalty", "ASCAP · Neon Horizon"],
      ["royalty:ascap", "ASCAP Royalties", 150, "royalty", "ASCAP · Carbon Pulse"],
      ["royalty:ascap", "ASCAP Royalties", -15, "tax_withheld", "ASCAP US Tax Withheld"],
    ]);
    expect(ascapOut.rows[0]!.memo).toContain("role=writer");
    expect(ascapOut.rows[3]!.memo).toContain("role=publisher");
    expect(ascapOut.rows[1]!.memo).toContain("[1042-S] regime=treaty_10");

    // Symphonic .tsv auto-dispatches in read()
    const symOut = read({ name: "symphonic-2026-04.tsv", bytes: enc(symphonicTsv) }, ctx);
    expect(symOut.rows).toHaveLength(5); // 2 gross + 2 fees + 1 US tax withheld
    const symSum = Math.round(symOut.rows.reduce((s, r) => s + r.amount, 0) * 100) / 100;
    expect(symSum).toBe(192.5); // 150.00 + 42.50 exact net!

    // UTF-16LE BOM Bandcamp CSV auto-dispatches in read(), ignores marketplace tax, splits fees, and links payout!
    const bcBytes = encodeUtf16LeWithBom(bandcampCsv);
    const bcOut = read({ name: "bandcamp_raw_data.csv", bytes: bcBytes }, ctx);
    for (const r of bcOut.rows) expect(Schema.is(StatementRow)(r)).toBe(true);
    expect(bcOut.rows.map((r) => [r.date, r.amount, r.kind, r.desc])).toEqual([
      ["2026-11-02", 20, "royalty", "Bandcamp · PRISM-8 OST"], // $20.00 sub total (NOT $23.80 with marketplace tax!)
      ["2026-11-02", -3.88, "royalty_fee", "Bandcamp Fee"], // $3.00 rev share + $0.88 processor fee
      ["2026-11-02", -2, "tax_withheld", "Bandcamp US Tax Withheld"],
      ["2026-11-03", 10, "royalty", "Bandcamp · Crystal Caustic"],
      ["2026-11-03", -2.09, "royalty_fee", "Bandcamp Fee"], // $1.50 rev share + $0.59 processor fee
      ["2026-11-05", -22.03, "payout", "Bandcamp Payout"],
    ]);
    expect(bcOut.rows[1]!.memo).toContain("revenue_share=3");
    expect(bcOut.rows[1]!.memo).toContain("processor_fee=0.88");
    expect(bcOut.rows[5]!.link).toEqual({
      to: { amount: 22.03, currency: "USD" },
      eta: "2026-11-05",
      ref: "bc_po_99",
      party: "Bandcamp Payout",
    });
    // Clearing account balances to 0.00 after payout!
    expect(Math.round(bcOut.rows.reduce((s, r) => s + r.amount, 0) * 100) / 100).toBe(0);

    const bcParsed = parseRoyaltyStatement({ name: "bandcamp_raw_data.csv", bytes: bcBytes });
    expect(bcParsed.summary.bandcampRevenueShareFee).toBe(4.5);
    expect(bcParsed.summary.bandcampProcessorFee).toBe(1.47);
    expect(bcParsed.summary.totalFees).toBe(5.97);
  });

  it("extracts exact US-Source vs Foreign-Source breakdown and 10% Treaty Art. 14 vs 30% statutory withholding for Form 1042-S & Israeli Form 1324", () => {
    const summary = extractRoyaltyTaxSummary([
      { name: "ascap-q1.csv", bytes: enc(ascapWriterCsv) },
      { name: "toolost-may.csv", bytes: enc(tooLostStatutoryCsv) },
      { name: "symphonic-apr.tsv", bytes: enc(symphonicTsv) },
      { name: "labelgrid-may.csv", bytes: enc(labelGridCsv) },
      { name: "bandcamp-nov.csv", bytes: encodeUtf16LeWithBom(bandcampCsv) },
      // Non-royalty bank CSV is ignored cleanly
      { name: "bank.csv", bytes: enc("Date,Amount\n01/01/2026,500") },
    ]);

    expect(summary.statements).toHaveLength(5);

    // Check individual statement regimes
    const ascapS = summary.statements.find((s) => s.provider === "ascap")!;
    expect(ascapS).toMatchObject({
      role: "mixed",
      usSourceGross: 400, // 250 + 150
      foreignSourceGross: 80, // UK
      usTaxWithheld: 40, // 10% Treaty Art. 14
      withholdingRegime: "treaty_10",
      form1324CreditableUsTax: 40,
      excessRefundableUsTax1040NR: 0,
    });

    const tlS = summary.statements.find((s) => s.provider === "toolost")!;
    expect(tlS).toMatchObject({
      usSourceGross: 100,
      foreignSourceGross: 60, // 60.00 + 0.004512 rounded to cents in summary while rows preserve micro-cents
      usTaxWithheld: 30, // 30% statutory withheld!
      withholdingRegime: "statutory_30",
      // Under Israeli ITO §200-210 / US-Israel Treaty Art. 14, only 10% ($10.00) is creditable on Form 1324; $20.00 excess is refundable on Form 1040-NR!
      form1324CreditableUsTax: 10,
      excessRefundableUsTax1040NR: 20,
    });

    // Verify micro-cent streaming row was preserved on Too Lost StatementRow
    const tlRows = parseRoyaltyStatement({ name: "toolost-may.csv", bytes: enc(tooLostStatutoryCsv) }).rows;
    expect(tlRows.find((r) => r.memo?.includes("territory=JP"))?.amount).toBe(0.004512);

    // Aggregate totals across all 5 distributors/PROs:
    // US-Source Gross: ASCAP 400 + Too Lost 100 + Symphonic 200 + LabelGrid 120 + Bandcamp 20 = 840.00
    // Foreign-Source Gross: ASCAP 80 (GB) + Too Lost 60 (DE+JP) + Symphonic 50 (FR) + LabelGrid 40 (NL) + Bandcamp 10 (DE) = 240.00
    // US Tax Withheld: ASCAP 40 (10%) + Too Lost 30 (30%) + Symphonic 20 (10%) + LabelGrid 12 (10%) + Bandcamp 2 (10%) = 104.00
    // Treaty 10% bucket: 40 + 20 + 12 + 2 = 74.00
    // Statutory 30% bucket: 30.00 (of which 10.00 creditable on Form 1324, 20.00 refundable on Form 1040-NR)
    expect(summary.totals).toEqual({
      usSourceGross: 840,
      foreignSourceGross: 240,
      totalGross: 1080,
      totalFees: 67.47, // Symphonic 37.50 + LabelGrid 24.00 + Bandcamp 5.97
      totalRefunds: 0,
      usTaxWithheld: 104,
      foreignTaxWithheld: 0,
      treaty10Withheld: 74,
      statutory30Withheld: 30,
      backup24Withheld: 0,
      otherUsWithheld: 0,
      form1042sGrossUsRoyalties: 840,
      form1042sTaxWithheld: 104,
      form1324CreditableTax: 84, // 10% of $840 US-source royalties!
      excessRefundableUsTax1040NR: 20, // $30 statutory - $10 treaty cap on Too Lost!
      netEarningsAfterTax: 908.53, // 1080 - 67.47 - 104.00
    });

    expect(summary.byTerritory.US).toMatchObject({ gross: 840, taxWithheld: 104, isUsSource: true });
    expect(summary.byTerritory.GB).toMatchObject({ gross: 80, taxWithheld: 0, isUsSource: false });
    expect(summary.byTerritory.DE).toMatchObject({ gross: 70, isUsSource: false });
  });
});
