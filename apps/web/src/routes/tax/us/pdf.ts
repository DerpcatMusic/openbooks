// Writes the US pack's IRS form hooks (@openbooks/country-us irs.ts) onto the official blanks next to this file (irs.gov,
// copied from app/irs/) with pdf-lib, plus the Part V and Part VI statement pages. pdf-lib is ~1 MB, so the page imports on click.
import { PDFCheckBox, PDFDocument, StandardFonts, type PDFFont, type PDFPage } from "pdf-lib";
import {
  ascii,
  blankFor,
  form1040ES,
  form1099NEC2025,
  form1099NEC2026,
  form1120,
  form1120ProForma,
  form5472Set,
  form8995,
  formScheduleC,
  formScheduleSE,
  IRS_PREFIX,
  NEC_COPY_B_PAGE,
  partV,
  PRO_FORMA_STAMP,
  renderPartVIStatement,
  type CorpInput,
  type Es1040Ctx,
  type IrsInput,
  type Nec,
  type QbiResult,
  type SchedCCtx,
  type SeResult,
  type UsProfile,
} from "@openbooks/country-us";

// One literal URL per blank so the bundler copies each file; the names match the pack's IRS_PDFS registry.
const BLANKS = {
  f5472: new URL("./f5472.pdf", import.meta.url).href,
  f1120: new URL("./f1120.pdf", import.meta.url).href,
  schedC: new URL("./f1040sc.pdf", import.meta.url).href,
  schedSE: new URL("./f1040sse.pdf", import.meta.url).href,
  f8995: new URL("./f8995.pdf", import.meta.url).href,
  es: new URL("./f1040es.pdf", import.meta.url).href,
  nec2025: new URL("./f1099nec-2025.pdf", import.meta.url).href,
  nec2026: new URL("./f1099nec-2026.pdf", import.meta.url).href,
};
const blank = async (name: keyof typeof BLANKS) => PDFDocument.load(await (await fetch(BLANKS[name])).arrayBuffer());
const cents = (n: number) => (n < 0 ? "-$" : "$") + Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Fields a hook wrote that the blank could not take: the download is refused, never a form with silently missing lines. */
export class UnfilledFields extends Error {
  constructor(
    readonly form: string,
    readonly fields: readonly string[],
  ) {
    super(`${form}: ${fields.length} field(s) could not be filled: ${fields.join(", ")}`);
  }
}

/** A C-corp 1120 requires its exact tax-year blank; a foreign-owned U.S. DE pro-forma 1120 can use the latest prior-year blank with explicit tax period & banner. */
export class NoBlank extends Error {
  constructor(
    readonly form: string,
    readonly year: number,
  ) {
    super(`No IRS Form ${form} blank for tax year ${year} yet`);
  }
}

/** Hook output → form: "X" checks a box, anything else is text. Returns the fields that failed (missing in the blank, wrong kind). */
export function writeFields(doc: PDFDocument, values: Readonly<Record<string, string>>): string[] {
  const form = doc.getForm();
  const failed: string[] = [];
  for (const [name, v] of Object.entries(values)) {
    try {
      const f = form.getField(IRS_PREFIX + name);
      if (f instanceof PDFCheckBox) f.check();
      else {
        const tf = form.getTextField(IRS_PREFIX + name);
        if (v.includes("\n")) tf.enableMultiline(); // the 2025 1099-NEC payer block is one field of several lines
        tf.setText(v);
      }
    } catch (e) {
      failed.push(`${name} (${(e as Error).message})`);
    }
  }
  return failed;
}

function write(doc: PDFDocument, values: Readonly<Record<string, string>>, form: string) {
  const failed = writeFields(doc, values);
  if (failed.length) throw new UnfilledFields(form, failed);
}

/** Fill a blank with a hook's output and flatten it, ready to be copied into a packet (several blanks share field names). */
async function flat(name: keyof typeof BLANKS, values: Readonly<Record<string, string>>) {
  const doc = await blank(name);
  write(doc, values, name);
  doc.getForm().flatten();
  return doc;
}

async function appendPages(out: PDFDocument, src: PDFDocument, pages?: readonly number[] | null) {
  for (const p of await out.copyPages(src, pages ? [...pages] : src.getPageIndices())) out.addPage(p);
}

async function merge(parts: readonly (readonly [PDFDocument, readonly number[] | null])[]) {
  const out = await PDFDocument.create();
  for (const [src, pages] of parts) await appendPages(out, src, pages);
  return out.save();
}

async function newStatementDoc() {
  const doc = await PDFDocument.create();
  return {
    doc,
    font: await doc.embedFont(StandardFonts.Helvetica),
    bold: await doc.embedFont(StandardFonts.HelveticaBold),
  };
}

function drawCentered(page: PDFPage, text: string, y: number, size: number, font: PDFFont) {
  page.drawText(text, { x: (page.getWidth() - font.widthOfTextAtSize(text, size)) / 2, y, size, font });
}

function wrapLine(raw: string, maxWidth: number, f: PDFFont, sz: number): string[] {
  const clean = ascii(raw);
  if (!clean) return [""];
  const lines: string[] = [];
  let cur = "";
  for (const w of clean.split(" ")) {
    const next = cur ? `${cur} ${w}` : w;
    if (f.widthOfTextAtSize(next, sz) > maxWidth && cur) {
      lines.push(cur);
      cur = w;
    } else cur = next;
  }
  if (cur) lines.push(cur);
  return lines;
}

export async function fill5472(d: IrsInput & { de?: boolean }) {
  const set = form5472Set(d);
  if (set.length === 1) {
    const doc = await blank("f5472");
    write(doc, set[0]!.fields, "5472");
    return doc.save();
  }
  return merge(await Promise.all(set.map(async (item) => [await flat("f5472", item.fields), null] as const)));
}

/** Pro forma 1120 (disregarded LLC, stamped "Foreign-owned U.S. DE" across the top) or, with the C-corp's P&L, the real page 1. */
export async function fill1120(d: IrsInput | CorpInput) {
  const corp = "revenue" in d;
  const resolved = blankFor("1120", d.year, { allowPriorProForma: !corp });
  if (!resolved) throw new NoBlank("1120", d.year);
  const doc = await blank("f1120");
  write(doc, corp ? form1120(d) : form1120ProForma({ ...d, forcePeriodHeader: resolved.proFormaPriorYear }), "1120");
  if (!corp) {
    const page = doc.getPage(0);
    drawCentered(page, PRO_FORMA_STAMP, page.getHeight() - 20, 14, await doc.embedFont(StandardFonts.HelveticaBold));
    if (resolved.proFormaPriorYear) {
      const sub = `Tax Year ${d.year} Pro Forma (rendered on ${resolved.pdf.revision} Form 1120 blank pending ${d.year} IRS release)`;
      drawCentered(page, sub, page.getHeight() - 31, 8, await doc.embedFont(StandardFonts.Helvetica));
    }
  }
  return doc.save();
}

async function statement(d: IrsInput, partyName?: string) {
  const { doc, font, bold } = await newStatementDoc();
  const v = partV(d);
  const right = (p: PDFPage, s: string, x: number, y: number, f: PDFFont = font) => p.drawText(s, { x: x - f.widthOfTextAtSize(s, 10), y, size: 10, font: f });
  const label = partyName || d.ownerLegalName?.trim() || d.owner || "";
  let page!: PDFPage;
  let y = 0;

  const newPage = () => {
    page = doc.addPage([612, 792]);
    y = 740;
    page.drawText(ascii(`${d.legalName}   EIN ${d.ein}   Tax year ${d.year}`), { x: 50, y, size: 11, font: bold });
    page.drawText("Form 5472, Part V - Reportable transactions of a foreign-owned U.S. DE", { x: 50, y: (y -= 18), size: 11, font: bold });
    page.drawText(ascii(`Related party: ${label}. Part V transactions not reported in Part IV (U.S. dollars).`), { x: 50, y: (y -= 16), size: 9, font });
    y -= 26;
    for (const [text, x] of [
      ["Date", 50],
      ["Type", 120],
      ["Description", 220],
    ] as const)
      page.drawText(text, { x, y, size: 10, font: bold });
    right(page, "Amount", 560, y, bold);
    y -= 16;
  };

  newPage();
  for (const t of v.rows) {
    if (y < 90) newPage();
    page.drawText(ascii(t.date), { x: 50, y, size: 10, font });
    page.drawText(t.kind, { x: 120, y, size: 10, font });
    let desc = ascii(t.desc);
    while (desc && font.widthOfTextAtSize(desc, 10) > 250) desc = desc.slice(0, -1);
    page.drawText(desc, { x: 220, y, size: 10, font });
    const isContra = (t.treatment === "distribution" && t.amount > 0) || (t.treatment === "contribution" && t.amount < 0);
    right(page, isContra ? `-${cents(Math.abs(t.amount))}` : cents(Math.abs(t.amount)), 560, y);
    y -= 14;
  }

  if (y < 110) newPage();
  y -= 10;
  const totals: [string, number][] = [
    ["Total contributions to the LLC", v.contributions],
    ["Total distributions to the owner", v.distributions],
    ...(v.other ? ([["Total other Part V transactions", v.other]] as [string, number][]) : []),
    ["Total Part V reportable transactions", v.total],
  ];
  for (const [k, n] of totals) {
    page.drawText(k, { x: 200, y, size: 10, font: bold });
    right(page, cents(n), 560, y, bold);
    y -= 14;
  }
  return doc;
}

async function statementPartVI(d: IrsInput, partyName?: string, partyId?: string) {
  const { doc, font, bold } = await newStatementDoc();
  const st = renderPartVIStatement({ ...d, partyName, partyId });
  let page = doc.addPage([612, 792]);
  let y = 740;
  for (const [idx, raw] of st.lines.entries()) {
    const isHead = idx < 2;
    const f = isHead ? bold : font;
    const sz = isHead ? 11 : 9.5;
    for (const ln of wrapLine(raw, 510, f, sz)) {
      if (y < 70) {
        page = doc.addPage([612, 792]);
        y = 740;
      }
      if (ln) page.drawText(ln, { x: 50, y, size: sz, font: f });
      y -= isHead ? 16 : 13;
    }
  }
  return doc;
}

/** Standalone Part V (and Part VI if active) statement PDF for preview or attachment. */
export async function fillPartVStatementPdf(d: IrsInput | CorpInput) {
  const corp = "revenue" in d;
  const out = await PDFDocument.create();
  for (const item of form5472Set({ ...d, de: !corp })) {
    if (!corp && item.partV.rows.length) await appendPages(out, await statement({ ...d, transactions: item.partV.rows }, item.partyName));
    if (item.partVI.active) await appendPages(out, await statementPartVI(d, item.partyName, item.party?.id));
  }
  if (out.getPageCount() === 0) {
    const empty = await statement({ ...d, transactions: [] }, d.ownerLegalName || d.owner);
    await appendPages(out, empty);
  }
  return out.save();
}

/**
 * One printable packet: 1120 page 1 (required entries + signature), one Form 5472 per reportable related party,
 * a Part V statement for DE Part V transactions, and a Part VI statement when nonmonetary / IP licensing applies.
 * Forms are flattened here because blanks share field names; single fill1120/fill5472 stay fillable.
 */
export async function filingPacket(d: IrsInput | CorpInput) {
  const corp = "revenue" in d;
  const out = await PDFDocument.create();
  const f1120 = await PDFDocument.load(await fill1120(d));
  f1120.getForm().flatten();
  await appendPages(out, f1120, [0]);
  for (const item of form5472Set({ ...d, de: !corp })) {
    await appendPages(out, await flat("f5472", item.fields));
    if (!corp && item.partV.rows.length) await appendPages(out, await statement({ ...d, transactions: item.partV.rows }, item.partyName));
    if (item.partVI.active) await appendPages(out, await statementPartVI(d, item.partyName, item.party?.id));
  }
  return out.save();
}

export function download(bytes: Uint8Array, filename: string) {
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: "application/pdf" }));
  const a = Object.assign(document.createElement("a"), { href: url, download: filename });
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// ---------- individual / sole proprietor: Schedule C, SE, 8995, 1040-ES, 1099-NEC ----------
export const fillScheduleC = async (d: SchedCCtx) => (await flat("schedC", formScheduleC(d))).save();
export const fillScheduleSE = async (d: UsProfile & { se: SeResult }) => (await flat("schedSE", formScheduleSE(d))).save();
export const fill8995 = async (d: UsProfile & { qbi: QbiResult }) => (await flat("f8995", form8995(d))).save();
export const fill1040ES = async (d: Es1040Ctx) => (await flat("es", form1040ES(d))).save();

export async function individualPacket(c: SchedCCtx, se: SeResult, qbi: QbiResult, withQbi: boolean) {
  const parts: (readonly [PDFDocument, null])[] = [
    [await flat("schedC", formScheduleC(c)), null],
    [await flat("schedSE", formScheduleSE({ ...c, se })), null],
    ...(withQbi ? ([[await flat("f8995", form8995({ ...c, qbi })), null]] as const) : []),
  ];
  return merge(parts);
}

/** Recipient copies (Copy B) of 1099-NEC, one per payee in one PDF. Copy A (IRS red-ink) must be e-filed via IRIS or ordered. */
export async function fill1099NEC(rows: readonly Nec[], year: number) {
  const [name, fn] = year >= 2026 ? (["nec2026", form1099NEC2026] as const) : (["nec2025", form1099NEC2025] as const);
  return merge(await Promise.all(rows.map(async (n) => [await flat(name, fn(n)), [NEC_COPY_B_PAGE]] as const)));
}
