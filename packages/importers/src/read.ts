// read(): picks the statement reader for a file (books.py read() + Stripe, Polar.sh, and Music Royalty statements).
import type { CsvProfile, EntityMeta, StatementCheck, StatementRow } from "@openbooks/schema";
import { bitCsv } from "./readers/bit.ts";
import { csvDecode, mappedCsv } from "./readers/csv.ts";
import { ilCardCsv } from "./readers/il-card.ts";
import { mercuryCsv, mercuryJson } from "./readers/mercury.ts";
import { onezeroCsv, onezeroJson, onezeroPdf } from "./readers/onezero.ts";
import { isPolarCsvHeader, polarCsv, polarJson } from "./readers/polar.ts";
import { decodeRoyaltyText, detectRoyaltyProvider, royaltyCsv } from "./readers/royalties.ts";
import { scraperJson } from "./readers/scraper.ts";
import { isStripeCsvHeader, stripeCsv, stripeJson } from "./readers/stripe.ts";
import { parseJson, uidAmount } from "./uid.ts";

/** A statement file. For PDFs the caller passes `pdftotext -layout` output as `text`; read() fills `text` for JSON and mapped CSV. */
export interface ReadFile {
  name: string;
  bytes: Uint8Array;
  text?: string;
}
export interface ReadContext {
  meta: EntityMeta;
  profile: { bitName?: string };
  csvProfiles: CsvProfile[];
  /** Check periods of the inbox's sibling `*.pdf` One Zero statements (unparseable ones contribute none), for onezeroJson's cut-off. */
  siblingPdfPeriods: () => (readonly [string, string])[];
}
export interface ReadResult {
  rows: StatementRow[];
  checks: StatementCheck[];
}
export type Reader = (file: ReadFile, ctx: ReadContext) => ReadResult;

const utf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }); // Path.read_text(): strict, BOM kept (json.loads then rejects it, as JSON.parse does)

/** Throws for a file that isn't a statement we know (ingest lists it with ok = 0). */
export function read(file: ReadFile, ctx: ReadContext): ReadResult & { uidAmount: (r: StatementRow) => string } {
  return { ...pick(file, ctx), uidAmount };
}

function pick(f: ReadFile, ctx: ReadContext): ReadResult {
  const i = f.name.lastIndexOf(".");
  const s = i > 0 ? f.name.slice(i).toLowerCase() : ""; // Path.suffix: ".bashrc" has none
  if (s === ".pdf") return onezeroPdf(f, ctx);
  if (s === ".json") {
    const text = utf8.decode(f.bytes);
    const d = parseJson(text);
    if (typeof d !== "object" || d === null || Array.isArray(d)) throw new TypeError("not a JSON object"); // Python: .get on a list/None raises
    const src = (d as { source?: unknown }).source;
    if (src === "onezero") return onezeroJson({ ...f, text }, ctx);
    if (src === "scraper") return scraperJson({ ...f, text });
    if (src === "stripe") return stripeJson({ ...f, text });
    if (src === "polar") return polarJson({ ...f, text });
    return mercuryJson({ ...f, text });
  }
  if (s === ".csv") {
    // Handle UTF-16LE/BE BOM (e.g. Bandcamp Raw Data CSV exports) before falling back to UTF-8 / CP1255
    if (f.bytes.length >= 2 && ((f.bytes[0] === 0xff && f.bytes[1] === 0xfe) || (f.bytes[0] === 0xfe && f.bytes[1] === 0xff))) {
      const text16 = decodeRoyaltyText(f);
      if (detectRoyaltyProvider(text16) !== null) return royaltyCsv({ ...f, text: text16 });
    }
    const text = csvDecode(f.bytes);
    if (isStripeCsvHeader(text)) return stripeCsv({ ...f, text }); // before "Date (UTC)": Stripe has "Transfer Date (UTC)"
    if (text.split("\n", 1)[0]!.includes("Date (UTC)")) return mercuryCsv(f); // Python's mercury_csv re-reads the file as strict UTF-8
    if (isPolarCsvHeader(text)) return polarCsv({ ...f, text });
    if (detectRoyaltyProvider(text) !== null) return royaltyCsv({ ...f, text });
    const m = mappedCsv({ ...f, text }, ctx);
    if (m) return m;
    const oz = onezeroCsv({ ...f, text }, ctx);
    if (oz) return oz;
    const card = ilCardCsv({ ...f, text });
    if (card) return card;
    return bitCsv(f, ctx); // Python's bit() re-reads the file as strict UTF-8 too
  }
  if (s === ".tsv") {
    const text = decodeRoyaltyText(f);
    if (detectRoyaltyProvider(text) !== null) return royaltyCsv({ ...f, text });
    const m = mappedCsv({ ...f, text }, ctx);
    if (m) return m;
    const oz = onezeroCsv({ ...f, text }, ctx);
    if (oz) return oz;
    const card = ilCardCsv({ ...f, text });
    if (card) return card;
  }
  throw new Error("unsupported");
}
