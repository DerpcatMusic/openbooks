// Shared reference-token extraction across bank/statement readers and connectors (`onezero`, `mercury`, `banks`).
import type { TransferLink } from "@openbooks/schema";

const OB_REF_RE = /\b(OB-[A-Za-z0-9-]+)\b/i;
const TRANSFER_ID_RE = /\b(TRANSFER-\d+)\b/i;
const LEGACY_REF_RE = /\b([PT]\d{7,12})\b/i;
const UUID_V4_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const UETR_RE = /\b(?:uetr|mt103|field\s*121)\s*[:=#]?\s*([0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})\b/i;
const DESCRIPTOR_RE = /\b(POLAR|STRIPE|TIPALTI|ASCAP|SYMPHONIC|PAYPAL|WISE)\b/i;

const join = (texts: readonly (string | null | undefined)[]): string => texts.filter(Boolean).join(" ").trim();

/** Validate a structured UETR field value (e.g. `t.uetr`, `intlWire.uetr`, `rawTransaction.uetr`). */
export const structuredUetr = (v: unknown): string | undefined => {
  const s = typeof v === "string" ? v.trim() : "";
  return UUID_V4_RE.test(s) ? s.toLowerCase() : undefined;
};

/** Priority: explicit `OB-*` token > `TRANSFER-*` > `[PT]\d{7,12}`, independent of token order in the text. */
export const extractPartnerRef = (...texts: (string | null | undefined)[]): string | undefined => {
  const hay = join(texts);
  if (!hay) return undefined;
  const m = OB_REF_RE.exec(hay) ?? TRANSFER_ID_RE.exec(hay) ?? LEGACY_REF_RE.exec(hay);
  return m ? m[1]!.toUpperCase() : undefined;
};

export const extractTransferId = (...texts: (string | null | undefined)[]): string | undefined => {
  const hay = join(texts);
  const m = hay ? TRANSFER_ID_RE.exec(hay) : null;
  return m ? m[1]!.toUpperCase() : undefined;
};

/** Only extract a UETR from free text when explicitly labeled (`uetr` / `mt103` / `field 121`). */
export const extractUetr = (...texts: (string | null | undefined)[]): string | undefined => {
  const hay = join(texts);
  const m = hay ? UETR_RE.exec(hay) : null;
  return m ? m[1]!.toLowerCase() : undefined;
};

export const extractDescriptor = (...texts: (string | null | undefined)[]): string | undefined => {
  const hay = join(texts);
  const m = hay ? DESCRIPTOR_RE.exec(hay) : null;
  return m ? m[1]!.toUpperCase() : undefined;
};

/** Build a partial TransferLink from scanned text tokens (undefined when nothing matches). */
export const extractTextLink = (
  ...texts: (string | null | undefined)[]
): Pick<TransferLink, "ref" | "partnerRef" | "transferId" | "uetr" | "descriptor"> | undefined => {
  const partnerRef = extractPartnerRef(...texts);
  const transferId = extractTransferId(...texts);
  const uetr = extractUetr(...texts);
  const descriptor = extractDescriptor(...texts);
  const link = {
    ...(partnerRef ? { ref: partnerRef, partnerRef } : {}),
    ...(transferId ? { transferId } : {}),
    ...(uetr ? { uetr } : {}),
    ...(descriptor ? { descriptor } : {}),
  };
  return Object.keys(link).length ? link : undefined;
};
