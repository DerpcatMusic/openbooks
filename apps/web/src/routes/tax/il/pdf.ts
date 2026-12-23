// Writes the year's 1301 values onto the Tax Authority's own blank, at the positions in the IL pack's layout.json.
import { PDFDocument, StandardFonts, type PDFFont, type PDFPage } from "pdf-lib";
import layoutJson from "@openbooks/country-il/form/layout.json";
import type { Spot } from "../us/pdf.ts";

export interface Box {
  page: number;
  kind: "check" | "text";
  align?: "center" | "right" | "cells";
  cells?: number[];
  x0: number;
  x1: number;
  top: number;
  bottom: number;
}
const LAYOUT = layoutJson as unknown as { size: [number, number]; fields: Record<string, Box[]> };
/** The tax year printed on the blank. */
export const BLANK_YEAR = 2025;
const BLANK = new URL("./f1301-2025.pdf", import.meta.url).href;
/** The boxes the blank has a place for. */
export const ON_PAPER: ReadonlySet<string> = new Set(Object.keys(LAYOUT.fields));
const MONEY = new Set(["150", "186", "238", "060", "157", "294", "040", "112", "136", "135", "030", "036", "268", "037"]);
const SIZE = 9.5;

export type Mark = { box: Box; text: string };
/** What is written where. Money is grouped: 18414 → 18,414. */
export const marks = (v: (key: string) => string): Mark[] =>
  Object.entries(LAYOUT.fields).flatMap(([key, boxes]) => {
    const raw = String(v(key) ?? "").trim(),
      text = MONEY.has(key) && /^\d{4,}$/.test(raw) ? (+raw).toLocaleString("en-US") : raw;
    return text ? boxes.map((box) => ({ box, text })) : [];
  });

/** The built-in PDF fonts have no Hebrew: such a name is drawn as a picture of itself. */
async function picture(doc: PDFDocument, text: string) {
  const k = 6,
    canvas = document.createElement("canvas"),
    font = `bold ${SIZE * k}px Arial, "Noto Sans Hebrew", sans-serif`;
  const c = canvas.getContext("2d")!;
  c.font = font;
  canvas.width = Math.ceil(c.measureText(text).width) + 2 * k;
  canvas.height = Math.ceil(SIZE * k * 1.4);
  c.font = font;
  c.textAlign = "center";
  c.textBaseline = "middle";
  c.fillText(text, canvas.width / 2, canvas.height / 2);
  return { image: await doc.embedPng(canvas.toDataURL("image/png")), w: canvas.width / k, h: canvas.height / k };
}

async function write(doc: PDFDocument, page: PDFPage, { box: b, text }: Mark, font: PDFFont) {
  const H = page.getHeight(),
    mid = H - (b.top + b.bottom) / 2,
    room = b.x1 - b.x0;
  if (b.kind === "check") {
    const [x, r] = [(b.x0 + b.x1) / 2, 3.5];
    for (const s of [1, -1]) page.drawLine({ start: { x: x - r, y: mid - r * s }, end: { x: x + r, y: mid + r * s }, thickness: 1.4 });
  } else if (b.align === "cells" && b.cells) {
    const digits = [...text.replace(/\D/g, "")].slice(-b.cells.length),
      first = b.cells.length - digits.length;
    digits.forEach((d, i) => page.drawText(d, { x: b.cells![first + i]! - font.widthOfTextAtSize(d, 10) / 2, y: H - b.bottom + 4, size: 10, font }));
  } else if (/[^\x20-\x7e]/.test(text)) {
    const { image, w, h } = await picture(doc, text),
      fit = Math.min(1, room / w);
    page.drawImage(image, { x: b.x0 + (room - w * fit) / (b.align === "center" ? 2 : 1), y: mid - (h * fit) / 2, width: w * fit, height: h * fit });
  } else {
    const size = Math.min(SIZE, (SIZE * (room - 4)) / font.widthOfTextAtSize(text, SIZE)),
      left = room - font.widthOfTextAtSize(text, size);
    page.drawText(text, { x: b.x0 + (b.align === "center" ? left / 2 : left - 3), y: mid - size * 0.35, size, font });
  }
}

export async function fill1301(v: (key: string) => string) {
  const doc = await PDFDocument.load(await (await fetch(BLANK)).arrayBuffer()),
    font = await doc.embedFont(StandardFonts.HelveticaBold);
  for (const m of marks(v)) await write(doc, doc.getPage(m.box.page - 1), m, font);
  return doc.save();
}

/** The boxes to type in on the paper (the file number repeats on every page and is typed once). */
export const spots1301: readonly Spot[] = Object.entries(LAYOUT.fields).map(([key, [b]]) => ({
  key,
  kind: b!.kind === "check" ? "check" : "text",
  page: b!.page - 1,
  x: b!.x0 / LAYOUT.size[0],
  y: b!.top / LAYOUT.size[1],
  w: (b!.x1 - b!.x0) / LAYOUT.size[0],
  h: (b!.bottom - b!.top) / LAYOUT.size[1],
}));
