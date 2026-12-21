// Shared parsing, rounding, and row helpers for payment-processor readers (Polar.sh, Stripe).
import type { StatementRow } from "@openbooks/schema";
import { csvDate, csvDecode, csvTable } from "./csv.ts";

export type Json = Record<string, unknown>;

export interface ProcessorReaderFile {
  name: string;
  bytes: Uint8Array;
  text?: string;
}

export const roundUnit = (n: number, div: number): number => {
  if (!Number.isFinite(n)) return 0;
  const v = Math.round(n * div) / div;
  return Object.is(v, -0) ? 0 : v;
};

export const fmtUnit = (n: number, div: number): string => n.toFixed(div === 1 ? 0 : div === 1000 ? 3 : 2);

export const normCurrency = (v: unknown, fallback = "USD"): string => {
  const s = typeof v === "string" ? v.trim().toUpperCase() : "";
  return /^[A-Z]{3}$/.test(s) ? s : fallback;
};

export const numOrNull = (v: unknown): number | null => {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && v.trim() !== "") {
    const n = Number(v);
    if (Number.isFinite(n)) return n;
  }
  return null;
};

const unixDay = (n: number): string => new Date(n > 1e11 ? n : n * 1000).toISOString().slice(0, 10);

export function parseProcessorDay(v: unknown, opts: { unixString?: boolean; dmy?: boolean } = {}): string | null {
  if (typeof v === "number" && Number.isFinite(v) && v > 0) return unixDay(v);
  if (typeof v !== "string") return null;
  const s = v.trim();
  if (!s) return null;
  if (opts.unixString && /^\d{9,13}$/.test(s)) return unixDay(Number(s));
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const d = csvDate(s, "YYYY-MM-DD") ?? csvDate(s, "MM/DD/YYYY") ?? (opts.dmy ? csvDate(s, "DD/MM/YYYY") : null);
  if (d) return d;
  const ms = Date.parse(s);
  return Number.isFinite(ms) ? new Date(ms).toISOString().slice(0, 10) : null;
}

export const readJsonPayload = (file: ProcessorReaderFile): Json =>
  JSON.parse(file.text ?? new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(file.bytes)) as Json;

export function firstCsvCols(text: string): Set<string> {
  const firstLine = text.replace(/^\ufeff+/, "").split(/\r?\n/, 1)[0] ?? "";
  return firstLine ? new Set(firstLine.split(",").map((c) => c.replace(/^"|"$/g, "").trim().toLowerCase())) : new Set();
}

export function readProcessorTable(file: ProcessorReaderFile): {
  header: string[];
  table: string[][];
  idx: (...names: string[]) => number;
} {
  const [table] = csvTable(file.text ?? csvDecode(file.bytes));
  const header = table.length ? table[0]!.map((h) => h.trim().toLowerCase()) : [];
  const idx = (...names: string[]): number => {
    for (const n of names) {
      const i = header.indexOf(n);
      if (i >= 0) return i;
    }
    return -1;
  };
  return { header, table, idx };
}

export function sortAndNumberRows(rows: StatementRow[]): StatementRow[] {
  rows.sort((a, b) => a.date.localeCompare(b.date) || a.page - b.page);
  return rows.map((r, i) => ({ ...r, page: i + 1 }));
}
