// Mercury statements: the API dump connectors write ({accounts, transactions}) and the web app's "Export transactions" CSV.
// Port of books.py mercury_json / mercury_csv, bit-identical.
import type { StatementCheck, StatementRow } from "@openbooks/schema";
import { intAmount, parseJson, uidAmount } from "../uid.ts";
import { pyCsv, round2 } from "./csv.ts";
import { num } from "./onezero.ts";
import { extractDescriptor, extractPartnerRef, extractTextLink, extractTransferId, extractUetr } from "./ref-extract.ts";

type File = { name: string; bytes: Uint8Array; text?: string };
type Json = Record<string, unknown>;

/** d[k], raising like Python's KeyError. */
const need = (d: Json, k: string): unknown => {
  if (!(k in d)) throw new Error(`KeyError: '${k}'`);
  return d[k];
};
/** str slicing s[:n] (code points). */
const head = (s: unknown, n: number): string => {
  if (typeof s !== "string") throw new TypeError("not a string");
  // oxlint-disable-next-line no-misused-spread -- Python slices code points
  return [...s].slice(0, n).join("");
};

/**
 * Python's sum() over ints and floats (3.12+): ints add exactly until the first float, then Neumaier-compensated
 * float addition (ints included), the compensation added at the end.
 */
export function pySum(xs: readonly number[], isInt: (i: number) => boolean): number {
  let i = 0,
    acc = 0;
  for (; i < xs.length && isInt(i); i++) acc += xs[i]!;
  if (i === xs.length) return acc;
  let hi = acc + xs[i++]!,
    lo = 0;
  for (; i < xs.length; i++) {
    const x = xs[i]!,
      t = hi + x;
    lo += Math.abs(hi) >= Math.abs(x) ? hi - t + x : x - t + hi;
    hi = t;
  }
  return lo && Number.isFinite(lo) ? hi + lo : hi;
}

export interface MercuryAttachmentRef {
  id: string;
  fileName: string;
  attachmentType: string;
}

export interface MercuryTxnMeta {
  relatedTransactionIds: string[];
  compliantWithReceiptPolicy?: boolean;
  hasGeneratedReceipt?: boolean;
  attachments: MercuryAttachmentRef[];
}

/** Extract typed receipt-policy, attachment filename/ID, and related-transaction metadata from a raw Mercury JSON row. */
export function extractMercuryMeta(t: Json): MercuryTxnMeta {
  const s = (v: unknown) => (typeof v === "string" ? v.trim() : "");
  const relatedTransactionIds = Array.isArray(t.relatedTransactions)
    ? (t.relatedTransactions as unknown[]).map((x) => (typeof x === "string" ? x.trim() : s((x as Json | null)?.id))).filter(Boolean)
    : [];
  const attachments = Array.isArray(t.attachments)
    ? (t.attachments as Json[])
        .map((a) => ({
          id: s(a?.id),
          fileName: s(a?.fileName),
          attachmentType: s(a?.attachmentType),
        }))
        .filter((a) => a.id || a.fileName || a.attachmentType)
    : [];
  return {
    relatedTransactionIds,
    ...(typeof t.compliantWithReceiptPolicy === "boolean" ? { compliantWithReceiptPolicy: t.compliantWithReceiptPolicy } : {}),
    ...(typeof t.hasGeneratedReceipt === "boolean" ? { hasGeneratedReceipt: t.hasGeneratedReceipt } : {}),
    attachments,
  };
}

/** What Mercury says about where a payment went: the converted amount of an international wire, the memo the other side sees, its fee. */
function mercuryLink(t: Json): StatementRow["link"] {
  const s = (v: unknown) => (typeof v === "string" ? v.trim() : "");
  const fx = (t.currencyExchangeInfo ?? null) as Json | null,
    det = (t.details ?? null) as Json | null;
  const ach = (det?.electronicRoutingInfo ?? null) as Json | null;
  const domWire = (det?.domesticWireRoutingInfo ?? null) as Json | null;
  const intlWire = (det?.internationalWireRoutingInfo ?? null) as Json | null;
  const bank = s((ach ?? domWire)?.bankName) || s(((intlWire?.bankDetails ?? null) as Json | null)?.bankName);
  const to =
    fx && typeof fx.convertedToAmount === "number" && /^[A-Z]{3}$/.test(s(fx.convertedToCurrency)) && s(fx.convertedToCurrency) !== "USD"
      ? { amount: Math.abs(fx.convertedToAmount), currency: s(fx.convertedToCurrency) }
      : undefined;
  const meta = extractMercuryMeta(t);
  const receipts = meta.attachments.filter((a) => a.attachmentType === "receipt").length;
  const party = [s(t.counterpartyName), bank].filter(Boolean).join(" · ");
  const traceId = s(t.trackingNumber) || s(ach?.traceNumber) || s(domWire?.imad) || s(domWire?.omad);
  const uetr = s(t.uetr) || s(intlWire?.uetr) || extractUetr(s(t.externalMemo), s(t.bankDescription), s(t.note));
  const partnerRef = extractPartnerRef(s(t.externalMemo), s(t.bankDescription), s(t.note));
  const transferId = extractTransferId(s(t.externalMemo), s(t.bankDescription), s(t.note));
  const descriptor = extractDescriptor(s(t.bankDescription));
  const link = {
    ...(to ? { to } : {}),
    ...(s(t.externalMemo) ? { ref: s(t.externalMemo) } : {}),
    ...(party ? { party } : {}),
    ...(fx && typeof fx.feeAmount === "number" && fx.feeAmount > 0 ? { fee: fx.feeAmount } : {}),
    ...(s(t.dashboardLink) ? { url: s(t.dashboardLink) } : {}),
    ...(receipts ? { receipts } : {}),
    ...(/^\d{4}-\d{2}-\d{2}/.test(s(t.estimatedDeliveryDate)) ? { eta: s(t.estimatedDeliveryDate).slice(0, 10) } : {}),
    ...(traceId ? { traceId } : {}),
    ...(uetr ? { uetr } : {}),
    ...(transferId ? { transferId } : {}),
    ...(partnerRef ? { partnerRef } : {}),
    ...(descriptor ? { descriptor } : {}),
    ...(meta.relatedTransactionIds.length ? { batchItemIds: meta.relatedTransactionIds } : {}),
  };
  return Object.keys(link).length ? link : undefined;
}

/** Mercury API dump {accounts, transactions} -> every posted transaction, reconciled per account against Mercury's balance. */
export function mercuryJson(file: File): { rows: StatementRow[]; checks: StatementCheck[] } {
  // Python's json.loads tells 12 (int) from 12.0 (float); the uid and sum() care, so parseJson/intAmount carry it.
  const d = parseJson(file.text ?? new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(file.bytes)) as Json;
  const accounts = need(d, "accounts") as Json[],
    txns = need(d, "transactions") as Json[];
  const names = new Map(accounts.map((a) => [need(a, "id"), need(a, "name") as string]));
  const rows: StatementRow[] = [];
  txns.forEach((t, i) => {
    if (["pending", "cancelled", "failed", "reversed", "blocked"].includes(t.status as string)) return;
    const s = (k: string) => (t[k] as string | null | undefined) || "";
    const link = mercuryLink(t);
    const meta = extractMercuryMeta(t);
    const attTags = meta.attachments.map((a) => [a.id, a.fileName].filter(Boolean).join(":")).filter(Boolean);
    const memoParts = [
      s("bankDescription"),
      s("note"),
      s("externalMemo"),
      ...(attTags.length ? [`att=${attTags.join(",")}`] : []),
      ...(meta.hasGeneratedReceipt === true ? ["generated_receipt=true"] : []),
      ...(meta.compliantWithReceiptPolicy === false ? ["receipt_policy=missing"] : []),
    ].filter(Boolean);
    const catData = (t.categoryData ?? null) as Json | null;
    const customCat = typeof catData?.name === "string" ? catData.name.trim() : "";
    const r: StatementRow = {
      date: head(t.postedAt || need(t, "createdAt"), 10),
      amount: need(t, "amount") as number,
      desc: s("counterpartyName") || s("bankDescription"),
      memo: memoParts.join(" "),
      mcat: customCat || s("mercuryCategory"),
      kind: need(t, "kind") as string,
      currency: "USD", // Mercury accounts are dollar accounts; ingest drops it on dollar books
      source: "mercury",
      account: names.get(need(t, "accountId")) ?? "Mercury",
      file: file.name,
      page: i + 1,
      key: need(t, "id") as string,
      ...(link ? { link } : {}),
    };
    rows.push(intAmount(r, t, "amount"));
  });
  const checks = accounts.map((a): StatementCheck => {
    const mine = rows.filter((r) => r.account === a.name);
    const ds = mine.map((r) => r.date).sort();
    return {
      file: file.name,
      label: a.name as string,
      period: ds.length ? [ds[0]!, ds.at(-1)!] : ["", ""],
      parsed: round2(
        pySum(
          mine.map((r) => r.amount),
          (i) => /^-?\d+$/.test(uidAmount(mine[i]!)),
        ),
      ),
      total: need(a, "currentBalance") as number,
      balance: true,
    };
  });
  return { rows, checks };
}

/** Mercury "Export transactions" CSV (utf-8-sig, universal newlines, csv.DictReader). */
export function mercuryCsv(file: File): { rows: StatementRow[]; checks: StatementCheck[] } {
  const text = new TextDecoder("utf-8", { fatal: true }).decode(file.bytes).replace(/\r\n?/g, "\n");
  const it = pyCsv(text),
    names: string[] = it.next().value ?? [];
  const rows: StatementRow[] = [];
  let n = 0;
  for (const cells of it) {
    if (!cells.length) continue; // DictReader skips blank lines
    n++;
    // dict(zip(fieldnames, row)), missing cells = None (restval); later duplicate headers win
    const r = new Map<string, string | null>(names.map((h, i) => [h, cells[i] ?? null]));
    const get = (k: string) => (r.has(k) ? r.get(k)! : "");
    if (["pending", "failed", "cancelled", "reversed", "blocked"].includes(get("Status")!.toLowerCase())) continue;
    if (!r.has("Date (UTC)")) throw new Error("KeyError: 'Date (UTC)'");
    const ds = r.get("Date (UTC)")!; // None (short row) throws, as in Python
    const parts = ds.split(ds.includes("-") ? "-" : "/");
    if (parts.length !== 3) throw new Error("ValueError: date needs three parts");
    const [m, d, y] = parts as [string, string, string];
    if (!r.has("Amount")) throw new Error("KeyError: 'Amount'");
    const desc = get("Description") ?? "";
    const memo = get("Bank Description") ?? "";
    const ref = get("Reference") ?? "";
    const link = extractTextLink(desc, memo, ref);
    rows.push({
      date: `${head(y, 4)}-${m.padStart(2, "0")}-${d.padStart(2, "0")}`,
      amount: num(String(r.get("Amount"))),
      // ponytail: a short row's missing cell is None in Python (desc "None" in the uid); Mercury exports are rectangular, so "" here
      desc,
      memo,
      mcat: get("Mercury Category") ?? "",
      kind: "",
      currency: "USD",
      source: "mercury",
      account: get("Source Account") || "Mercury",
      file: file.name,
      page: n,
      key: ref || get("Timestamp") || `${n}`,
      ...(link ? { link } : {}),
    });
  }
  return { rows, checks: [] };
}
