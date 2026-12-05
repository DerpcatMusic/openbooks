// Programmatic IRS Form 5472 / Form 7004 Fax Dispatch & Immutable Cryptographic Receipt Ledger.
// Foreign-owned U.S. Disregarded Entities cannot e-file Form 5472 via IRS MeF (Instructions for Form 5472, "When and Where To File")
// and must fax at >=300 DPI to 855-887-7737 (or mail to Ogden, UT).
// Credentials live in ConnectionStore ("_fax") sealed via AES-256-GCM ConnectionVault; receipts live in doc(entity, "filing_receipts").
import { createHash } from "node:crypto";
import { ConnectionStore, ConnectionVault, type Conn } from "@openbooks/importers";
import { Books } from "@openbooks/storage";
import { Data, Effect } from "effect";
import { PDFDocument } from "pdf-lib";

export type FaxFormKind = "5472+1120" | "7004";
export type FaxProvider = "srfax" | "sinch" | "dry-run";
export type FaxReceiptStatus = "queued" | "sent" | "completed" | "failed";

export interface FilingReceipt {
  id: string;
  entity: string;
  year: number;
  form: FaxFormKind;
  provider: FaxProvider;
  providerFaxId: string;
  recipient: string;
  pdfSha256: string;
  pageCount: number;
  status: FaxReceiptStatus;
  remoteCsid: string | null;
  queuedAt: string;
  completedAt: string | null;
  rawReceipt: Record<string, unknown>;
}

export interface SrfaxCredentials {
  accessId: string;
  accessPwd: string;
  callerId?: string | undefined;
  senderEmail?: string | undefined;
}

export interface SinchCredentials {
  projectId: string;
  keyId: string;
  keySecret: string;
  fromNumber?: string | undefined;
}

export type FaxCredentials = SrfaxCredentials | SinchCredentials;

export class FaxError extends Data.TaggedError("FaxError")<{
  readonly message: string;
  readonly status?: number;
}> {}

const bad = (message: string, status = 400) => new FaxError({ message, status });

/** Explicit IRS Ogden Foreign-Owned U.S. DE fax destination allowlist (Instructions for Form 5472 / Form 7004). */
export const IRS_FAX_ALLOWLIST: ReadonlySet<string> = new Set(["8558877737", "+18558877737"]);
export const DEFAULT_IRS_FAX = "+18558877737";

const DEFAULT_SRFAX_API = "https://www.srfax.com/SRF_SecWebSvc.php";
const DEFAULT_SINCH_API = "https://fax.api.sinch.com";
const FAX_PSEUDO_ENTITY = "_fax";
const VALID_FORMS = new Set<string>(["5472+1120", "7004"]);
const VALID_PROVIDERS = new Set<string>(["srfax", "sinch", "dry-run"]);

const maskSecret = (s: string) => (s.length >= 8 ? `${s.slice(0, 2)}…${s.slice(-3)}` : "…set");

function scrubSecrets(text: string, secrets: readonly (string | undefined)[]): string {
  let out = text;
  for (const s of secrets) {
    if (s && s.length >= 3) out = out.split(s).join("[REDACTED]");
  }
  return out;
}

function scrubObject(obj: unknown, secrets: readonly (string | undefined)[]): Record<string, unknown> {
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) {
    return { value: typeof obj === "string" ? scrubSecrets(obj, secrets) : obj };
  }
  const serialized = scrubSecrets(JSON.stringify(obj), secrets);
  try {
    return JSON.parse(serialized) as Record<string, unknown>;
  } catch {
    return {};
  }
}

/** Normalize human formatting (`855-887-7737`, `+1 (855) 887-7737`) while preserving leading `+`. */
export function normalizeFaxRecipient(raw: string | undefined): string {
  const trimmed = (raw ?? DEFAULT_IRS_FAX).trim();
  return trimmed.replace(/[\s().-]+/g, "");
}

/** Enforce IRS destination allowlist unless `allowCustomRecipient: true` is explicitly passed. */
export function validateFaxRecipient(raw: string | undefined, allowCustomRecipient = false): Effect.Effect<string, FaxError> {
  const normalized = normalizeFaxRecipient(raw);
  if (!normalized || !/^\+?\d{7,15}$/.test(normalized)) {
    return Effect.fail(bad(`Invalid fax number format: "${raw ?? ""}"`));
  }
  if (!IRS_FAX_ALLOWLIST.has(normalized) && !allowCustomRecipient) {
    return Effect.fail(
      bad(
        `Destination "${normalized}" is not in the IRS Form 5472/7004 allowlist (8558877737 / +18558877737). Refusing to transmit tax forms to an unverified number.`,
      ),
    );
  }
  return Effect.succeed(normalized);
}

/** Validate PDF magic header (`%PDF-`), compute exact SHA-256 hex digest, and determine page count. */
export async function inspectPdfBytes(pdfBytes: Uint8Array): Promise<{ pdfSha256: string; pageCount: number }> {
  if (!(pdfBytes instanceof Uint8Array) || pdfBytes.byteLength < 5) {
    throw bad("PDF payload is empty or missing");
  }
  // ASCII "%PDF-" = [0x25, 0x50, 0x44, 0x46, 0x2d]
  if (pdfBytes[0] !== 0x25 || pdfBytes[1] !== 0x50 || pdfBytes[2] !== 0x44 || pdfBytes[3] !== 0x46 || pdfBytes[4] !== 0x2d) {
    throw bad("Invalid PDF payload: bytes must start with %PDF-");
  }
  const pdfSha256 = createHash("sha256").update(pdfBytes).digest("hex");
  let pageCount = 1;
  try {
    const doc = await PDFDocument.load(pdfBytes, { ignoreEncryption: true });
    pageCount = doc.getPageCount();
    if (pageCount < 1) throw bad("Invalid PDF payload: document has 0 pages");
  } catch (e) {
    if (e instanceof FaxError) throw e;
    const latin = Buffer.from(pdfBytes).toString("latin1");
    const matches = latin.match(/\/Type\s*\/Page(?!s)\b/g);
    pageCount = matches && matches.length > 0 ? matches.length : 1;
  }
  return { pdfSha256, pageCount };
}

const uid12 = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => "0123456789abcdefghijklmnopqrstuvwxyz"[b % 36]).join("");

function normalizeCredentials(provider: "srfax" | "sinch", raw: Record<string, unknown>): Record<string, string> {
  const str = (k: string) => (typeof raw[k] === "string" ? raw[k].trim() : "");
  if (provider === "srfax") {
    const accessId = str("accessId") || str("access_id") || str("sAccessID");
    const accessPwd = str("accessPwd") || str("access_pwd") || str("sAccessPwd");
    const callerId = str("callerId") || str("sCallerID");
    const senderEmail = str("senderEmail") || str("sSenderEmail");
    if (!accessId || !accessPwd) throw bad("SRFax requires accessId and accessPwd");
    return {
      accessId,
      accessPwd,
      ...(callerId ? { callerId } : {}),
      ...(senderEmail ? { senderEmail } : {}),
    };
  }
  const projectId = str("projectId") || str("project_id");
  const keyId = str("keyId") || str("key_id") || str("apiKey");
  const keySecret = str("keySecret") || str("key_secret") || str("apiSecret");
  const fromNumber = str("fromNumber") || str("from");
  if (!projectId || !keyId || !keySecret) throw bad("Sinch Fax API requires projectId, keyId, and keySecret");
  return {
    projectId,
    keyId,
    keySecret,
    ...(fromNumber ? { fromNumber } : {}),
  };
}

const rowKey = (entity: string, provider: "srfax" | "sinch") => `${entity}:${provider}`;

/** Save fax provider credentials inside ConnectionStore ("_fax") sealed by AES-256-GCM ConnectionVault (`secret` field). */
export const saveFaxCredentials = (entity: string, provider: "srfax" | "sinch", rawCreds: Record<string, unknown>) =>
  Effect.gen(function* () {
    const clean = yield* Effect.try({
      try: () => normalizeCredentials(provider, rawCreds),
      catch: (e) => (e instanceof FaxError ? e : bad(String(e))),
    });
    const [store, vault] = [yield* ConnectionStore, yield* ConnectionVault];
    const existing = yield* store.rows(FAX_PSEUDO_ENTITY);
    const key = rowKey(entity, provider);
    const concealed = yield* vault.conceal(FAX_PSEUDO_ENTITY, key, {
      provider,
      entity,
      updatedAt: new Date().toISOString(),
      secret: clean,
    });
    yield* store.putRows(FAX_PSEUDO_ENTITY, { ...existing, [key]: concealed as Conn });
    return publicCredentialSummary(provider, clean);
  });

function publicCredentialSummary(provider: "srfax" | "sinch", secret: Record<string, string>) {
  if (provider === "srfax") {
    return {
      provider: "srfax" as const,
      configured: true,
      accessId: secret.accessId ? maskSecret(secret.accessId) : null,
      callerId: secret.callerId ?? null,
      senderEmail: secret.senderEmail ?? null,
    };
  }
  return {
    provider: "sinch" as const,
    configured: true,
    projectId: secret.projectId ?? null,
    keyId: secret.keyId ? maskSecret(secret.keyId) : null,
    fromNumber: secret.fromNumber ?? null,
  };
}

export const getPublicFaxConfig = (entity: string) =>
  Effect.gen(function* () {
    const [store, vault] = [yield* ConnectionStore, yield* ConnectionVault];
    const rows = yield* store.rows(FAX_PSEUDO_ENTITY);
    const providers: Record<string, unknown> = {};
    for (const p of ["srfax", "sinch"] as const) {
      const k = rowKey(entity, p);
      const row = rows[k] ?? rows[p];
      if (!row) {
        providers[p] = { provider: p, configured: false };
        continue;
      }
      const opened = yield* vault.reveal(FAX_PSEUDO_ENTITY, rows[k] ? k : p, row);
      providers[p] = opened.secret ? publicCredentialSummary(p, opened.secret) : { provider: p, configured: false };
    }
    return { entity, providers };
  });

const resolveCredentials = (entity: string, provider: "srfax" | "sinch", inline?: Record<string, unknown>, persistInline = true) =>
  Effect.gen(function* () {
    if (inline && Object.keys(inline).length > 0) {
      const clean = yield* Effect.try({
        try: () => normalizeCredentials(provider, inline),
        catch: (e) => (e instanceof FaxError ? e : bad(String(e))),
      });
      if (persistInline) {
        yield* saveFaxCredentials(entity, provider, clean);
      }
      return clean;
    }
    const [store, vault] = [yield* ConnectionStore, yield* ConnectionVault];
    const rows = yield* store.rows(FAX_PSEUDO_ENTITY);
    const k = rowKey(entity, provider);
    const row = rows[k] ?? rows[provider];
    if (!row) {
      return yield* Effect.fail(bad(`No ${provider} fax credentials configured for entity "${entity}". Configure credentials first.`, 400));
    }
    const opened = yield* vault.reveal(FAX_PSEUDO_ENTITY, rows[k] ? k : provider, row);
    if (!opened.secret) {
      return yield* Effect.fail(bad(`Stored ${provider} credentials are empty; reconfigure them.`, 400));
    }
    return opened.secret;
  });

function mapSrfaxStatus(raw: unknown): FaxReceiptStatus {
  const s = String(raw ?? "")
    .trim()
    .toLowerCase();
  if (s === "sent" || s === "completed" || s === "success" || s === "delivered") return "completed";
  if (s === "failed" || s === "failure" || s === "error" || s === "cancelled" || s === "canceled") return "failed";
  if (s === "in progress" || s === "in_progress" || s === "sending" || s === "transmitting") return "sent";
  return "queued";
}

function mapSinchStatus(raw: unknown): FaxReceiptStatus {
  const s = String(raw ?? "")
    .trim()
    .toUpperCase();
  if (s === "COMPLETED" || s === "SUCCESS" || s === "SENT") return "completed";
  if (s === "FAILURE" || s === "FAILED" || s === "CANCELLED" || s === "CANCELED" || s === "ERROR") return "failed";
  if (s === "IN_PROGRESS" || s === "SENDING") return "sent";
  return "queued";
}

async function srfaxQueue(
  creds: Record<string, string>,
  recipient: string,
  fileName: string,
  pdfBytes: Uint8Array,
  baseOverride?: string,
): Promise<{ providerFaxId: string; status: FaxReceiptStatus; remoteCsid: string | null; rawReceipt: Record<string, unknown> }> {
  const url = (baseOverride || process.env.OPENBOOKS_SRFAX_API || DEFAULT_SRFAX_API).trim();
  const secrets = [creds.accessId, creds.accessPwd];
  // SRFax accepts 10/11-digit North American numbers without '+' or E.164 digits
  const toDigits = recipient.startsWith("+") ? recipient.slice(1) : recipient.length === 10 ? `1${recipient}` : recipient;
  const payload = {
    action: "Queue_Fax",
    access_id: creds.accessId,
    access_pwd: creds.accessPwd,
    sCallerID: creds.callerId || "0000000000",
    sSenderEmail: creds.senderEmail || "noreply@openbooks.local",
    sFaxType: "SINGLE",
    sToFaxNumber: toDigits,
    sResolution: "FINE",
    sFileName_1: fileName,
    sFileContent_1: Buffer.from(pdfBytes).toString("base64"),
  };
  let res: Response;
  try {
    res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(payload),
    });
  } catch (e) {
    throw bad(`SRFax unreachable: ${scrubSecrets((e as Error).message, secrets)}`, 502);
  }
  const text = await res.text();
  let parsed: Record<string, unknown> = {};
  try {
    parsed = JSON.parse(text) as Record<string, unknown>;
  } catch {
    throw bad(`SRFax invalid JSON response (HTTP ${res.status})`, 502);
  }
  const statusStr = String(parsed.Status ?? parsed.status ?? "");
  if (!res.ok || statusStr.toLowerCase() !== "success") {
    const reason = scrubSecrets(String(parsed.Result ?? parsed.error ?? `HTTP ${res.status}`), secrets);
    throw bad(`SRFax Queue_Fax failed: ${reason}`, 502);
  }
  const resVal = parsed.Result;
  const faxId =
    typeof resVal === "object" && resVal !== null
      ? String((resVal as Record<string, unknown>).FaxDetailsID ?? (resVal as Record<string, unknown>).id ?? "")
      : String(resVal ?? "");
  if (!faxId.trim()) throw bad("SRFax Queue_Fax succeeded without returning a FaxDetailsID", 502);
  return {
    providerFaxId: faxId.trim(),
    status: "queued",
    remoteCsid: null,
    rawReceipt: scrubObject(parsed, secrets),
  };
}

async function srfaxPoll(
  creds: Record<string, string>,
  providerFaxId: string,
  baseOverride?: string,
): Promise<{ status: FaxReceiptStatus; remoteCsid: string | null; completedAt: string | null; rawReceipt: Record<string, unknown> }> {
  const url = (baseOverride || process.env.OPENBOOKS_SRFAX_API || DEFAULT_SRFAX_API).trim();
  const secrets = [creds.accessId, creds.accessPwd];
  const payload = {
    action: "Get_FaxStatus",
    access_id: creds.accessId,
    access_pwd: creds.accessPwd,
    sFaxDetailsID: providerFaxId,
  };
  let res: Response;
  try {
    res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(payload),
    });
  } catch (e) {
    throw bad(`SRFax status unreachable: ${scrubSecrets((e as Error).message, secrets)}`, 502);
  }
  const text = await res.text();
  let parsed: Record<string, unknown> = {};
  try {
    parsed = JSON.parse(text) as Record<string, unknown>;
  } catch {
    throw bad(`SRFax invalid status JSON (HTTP ${res.status})`, 502);
  }
  const statusStr = String(parsed.Status ?? parsed.status ?? "");
  if (!res.ok || statusStr.toLowerCase() !== "success") {
    const reason = scrubSecrets(String(parsed.Result ?? parsed.error ?? `HTTP ${res.status}`), secrets);
    throw bad(`SRFax Get_FaxStatus failed: ${reason}`, 502);
  }
  const detailRaw = Array.isArray(parsed.Result) ? parsed.Result[0] : parsed.Result;
  const detail = (detailRaw && typeof detailRaw === "object" ? detailRaw : {}) as Record<string, unknown>;
  const status = mapSrfaxStatus(detail.SentStatus ?? detail.status);
  const remoteCsid = typeof detail.RemoteCSID === "string" && detail.RemoteCSID.trim() ? detail.RemoteCSID.trim() : null;
  const completedAt =
    status === "completed" || status === "failed"
      ? typeof detail.EpochTime === "number"
        ? new Date(detail.EpochTime * 1000).toISOString()
        : new Date().toISOString()
      : null;
  return {
    status,
    remoteCsid,
    completedAt,
    rawReceipt: scrubObject(parsed, secrets),
  };
}

async function sinchQueue(
  creds: Record<string, string>,
  recipient: string,
  fileName: string,
  pdfBytes: Uint8Array,
  baseOverride?: string,
): Promise<{ providerFaxId: string; status: FaxReceiptStatus; remoteCsid: string | null; completedAt: string | null; rawReceipt: Record<string, unknown> }> {
  const base = (baseOverride || process.env.OPENBOOKS_SINCH_API || DEFAULT_SINCH_API).trim().replace(/\/+$/, "");
  const secrets = [creds.keyId, creds.keySecret];
  const basic = Buffer.from(`${creds.keyId}:${creds.keySecret}`).toString("base64");
  const e164 = recipient.startsWith("+") ? recipient : recipient.length === 10 ? `+1${recipient}` : `+${recipient}`;
  const form = new FormData();
  form.append("to", e164);
  if (creds.fromNumber) form.append("from", creds.fromNumber);
  form.append("file", new Blob([new Uint8Array(pdfBytes)], { type: "application/pdf" }), fileName);

  const url = `${base}/v3/projects/${encodeURIComponent(creds.projectId!)}/faxes`;
  let res: Response;
  try {
    res = await fetch(url, {
      method: "POST",
      headers: { Authorization: `Basic ${basic}`, Accept: "application/json" },
      body: form,
    });
  } catch (e) {
    throw bad(`Sinch Fax API unreachable: ${scrubSecrets((e as Error).message, secrets)}`, 502);
  }
  const text = await res.text();
  let parsed: Record<string, unknown> = {};
  try {
    parsed = JSON.parse(text) as Record<string, unknown>;
  } catch {
    throw bad(`Sinch Fax API invalid JSON response (HTTP ${res.status})`, 502);
  }
  if (!res.ok) {
    const reason = scrubSecrets(String(parsed.message ?? parsed.error ?? `HTTP ${res.status}`), secrets);
    throw bad(`Sinch Fax send failed: ${reason}`, 502);
  }
  const faxId = String(parsed.id ?? "").trim();
  if (!faxId) throw bad("Sinch Fax API returned 2xx without fax id", 502);
  const status = mapSinchStatus(parsed.status ?? "QUEUED");
  const remoteCsid = typeof parsed.remoteCsid === "string" && parsed.remoteCsid.trim() ? parsed.remoteCsid.trim() : null;
  const completedAt =
    status === "completed" || status === "failed"
      ? typeof parsed.completedTime === "string" && parsed.completedTime
        ? parsed.completedTime
        : new Date().toISOString()
      : null;
  return {
    providerFaxId: faxId,
    status,
    remoteCsid,
    completedAt,
    rawReceipt: scrubObject(parsed, secrets),
  };
}

async function sinchPoll(
  creds: Record<string, string>,
  providerFaxId: string,
  baseOverride?: string,
): Promise<{ status: FaxReceiptStatus; remoteCsid: string | null; completedAt: string | null; rawReceipt: Record<string, unknown> }> {
  const base = (baseOverride || process.env.OPENBOOKS_SINCH_API || DEFAULT_SINCH_API).trim().replace(/\/+$/, "");
  const secrets = [creds.keyId, creds.keySecret];
  const basic = Buffer.from(`${creds.keyId}:${creds.keySecret}`).toString("base64");
  const url = `${base}/v3/projects/${encodeURIComponent(creds.projectId!)}/faxes/${encodeURIComponent(providerFaxId)}`;
  let res: Response;
  try {
    res = await fetch(url, {
      method: "GET",
      headers: { Authorization: `Basic ${basic}`, Accept: "application/json" },
    });
  } catch (e) {
    throw bad(`Sinch Fax status unreachable: ${scrubSecrets((e as Error).message, secrets)}`, 502);
  }
  const text = await res.text();
  let parsed: Record<string, unknown> = {};
  try {
    parsed = JSON.parse(text) as Record<string, unknown>;
  } catch {
    throw bad(`Sinch Fax invalid status JSON (HTTP ${res.status})`, 502);
  }
  if (!res.ok) {
    const reason = scrubSecrets(String(parsed.message ?? parsed.error ?? `HTTP ${res.status}`), secrets);
    throw bad(`Sinch Fax status check failed: ${reason}`, 502);
  }
  const status = mapSinchStatus(parsed.status);
  const remoteCsid = typeof parsed.remoteCsid === "string" && parsed.remoteCsid.trim() ? parsed.remoteCsid.trim() : null;
  const completedAt =
    status === "completed" || status === "failed"
      ? typeof parsed.completedTime === "string" && parsed.completedTime
        ? parsed.completedTime
        : new Date().toISOString()
      : null;
  return {
    status,
    remoteCsid,
    completedAt,
    rawReceipt: scrubObject(parsed, secrets),
  };
}

export interface SendFaxInput {
  entity: string;
  year: number;
  form: FaxFormKind;
  provider: FaxProvider;
  pdfBytes: Uint8Array;
  recipient?: string | undefined;
  allowCustomRecipient?: boolean | undefined;
  confirm?: boolean | undefined;
  credentials?: Record<string, unknown> | undefined;
  saveCredentials?: boolean | undefined;
  fileName?: string | undefined;
  srfaxApi?: string | undefined;
  sinchApi?: string | undefined;
}

/**
 * Validate PDF, recipient allowlist, and explicit confirmation (`confirm: true`), transmit via SRFax / Sinch / dry-run,
 * and append an immutable `FilingReceipt` to `doc(entity, "filing_receipts")`.
 */
export const sendFax = (input: SendFaxInput) =>
  Effect.gen(function* () {
    if (input.confirm !== true) {
      return yield* Effect.fail(bad("Explicit confirm: true is required before transmitting IRS tax forms by fax.", 400));
    }
    if (!Number.isInteger(input.year) || input.year < 1990 || input.year > 2100) {
      return yield* Effect.fail(bad("Invalid tax year (must be an integer between 1990 and 2100).", 400));
    }
    if (!VALID_FORMS.has(input.form)) {
      return yield* Effect.fail(bad(`Invalid form "${String(input.form)}": expected "5472+1120" or "7004".`, 400));
    }
    if (!VALID_PROVIDERS.has(input.provider)) {
      return yield* Effect.fail(bad(`Invalid fax provider "${String(input.provider)}": expected "srfax", "sinch", or "dry-run".`, 400));
    }

    const recipient = yield* validateFaxRecipient(input.recipient, input.allowCustomRecipient === true);
    const { pdfSha256, pageCount } = yield* Effect.tryPromise({
      try: () => inspectPdfBytes(input.pdfBytes),
      catch: (e) => (e instanceof FaxError ? e : bad(String(e))),
    });

    const id = `fax_${uid12()}`;
    const queuedAt = new Date().toISOString();
    const fileName = input.fileName || `${input.entity}-${input.form.replace("+", "-")}-${input.year}.pdf`;

    let providerFaxId: string;
    let status: FaxReceiptStatus;
    let remoteCsid: string | null = null;
    let completedAt: string | null = null;
    let rawReceipt: Record<string, unknown>;

    if (input.provider === "dry-run") {
      providerFaxId = `dryrun_${id}`;
      status = "completed";
      remoteCsid = "DRY-RUN-IRS-OGDEN";
      completedAt = queuedAt;
      rawReceipt = {
        mode: "dry-run",
        transmitted: false,
        recipient,
        pdfSha256,
        pageCount,
        dpiNote: "Verify rendered Form 5472 / 1120 / 7004 PDF is >=300 DPI before live transmission",
      };
    } else if (input.provider === "srfax") {
      const creds = yield* resolveCredentials(input.entity, "srfax", input.credentials, input.saveCredentials !== false);
      const res = yield* Effect.tryPromise({
        try: () => srfaxQueue(creds, recipient, fileName, input.pdfBytes, input.srfaxApi),
        catch: (e) => (e instanceof FaxError ? e : bad(String(e), 502)),
      });
      providerFaxId = res.providerFaxId;
      status = res.status;
      remoteCsid = res.remoteCsid;
      rawReceipt = res.rawReceipt;
    } else {
      const creds = yield* resolveCredentials(input.entity, "sinch", input.credentials, input.saveCredentials !== false);
      const res = yield* Effect.tryPromise({
        try: () => sinchQueue(creds, recipient, fileName, input.pdfBytes, input.sinchApi),
        catch: (e) => (e instanceof FaxError ? e : bad(String(e), 502)),
      });
      providerFaxId = res.providerFaxId;
      status = res.status;
      remoteCsid = res.remoteCsid;
      completedAt = res.completedAt;
      rawReceipt = res.rawReceipt;
    }

    const receipt: FilingReceipt = {
      id,
      entity: input.entity,
      year: input.year,
      form: input.form,
      provider: input.provider,
      providerFaxId,
      recipient,
      pdfSha256,
      pageCount,
      status,
      remoteCsid,
      queuedAt,
      completedAt,
      rawReceipt,
    };

    const bs = yield* Books;
    const existing = yield* bs.doc<FilingReceipt[]>(input.entity, "filing_receipts", []);
    const list = Array.isArray(existing) ? existing : [];
    yield* bs.putDoc(input.entity, "filing_receipts", [...list, receipt]);
    return receipt;
  });

export interface PollFaxInput {
  entity: string;
  /** Local FilingReceipt `id` or upstream `providerFaxId`. */
  id: string;
  srfaxApi?: string | undefined;
  sinchApi?: string | undefined;
}

/**
 * Poll upstream status for a stored `FilingReceipt`. Once a receipt reaches a terminal state (`completed` or `failed`),
 * its status, `completedAt`, and cryptographic `pdfSha256` digest remain permanently immutable.
 */
export const pollFaxStatus = (input: PollFaxInput) =>
  Effect.gen(function* () {
    const bs = yield* Books;
    const existing = yield* bs.doc<FilingReceipt[]>(input.entity, "filing_receipts", []);
    const list = Array.isArray(existing) ? existing : [];
    const idx = list.findIndex((r) => r.id === input.id || r.providerFaxId === input.id);
    if (idx < 0) {
      return yield* Effect.fail(bad(`Filing receipt "${input.id}" not found for entity "${input.entity}"`, 404));
    }
    const current = list[idx]!;
    if (current.provider === "dry-run" || current.status === "completed" || current.status === "failed") {
      return current;
    }

    const creds = yield* resolveCredentials(input.entity, current.provider);
    const polled = yield* Effect.tryPromise({
      try: () =>
        current.provider === "srfax" ? srfaxPoll(creds, current.providerFaxId, input.srfaxApi) : sinchPoll(creds, current.providerFaxId, input.sinchApi),
      catch: (e) => (e instanceof FaxError ? e : bad(String(e), 502)),
    });

    const updated: FilingReceipt = {
      ...current,
      status: polled.status,
      remoteCsid: polled.remoteCsid ?? current.remoteCsid,
      completedAt: polled.status === "completed" || polled.status === "failed" ? (polled.completedAt ?? current.completedAt ?? new Date().toISOString()) : null,
      rawReceipt: polled.rawReceipt,
    };
    const next = list.map((r, i) => (i === idx ? updated : r));
    yield* bs.putDoc(input.entity, "filing_receipts", next);
    return updated;
  });

/** List immutable `FilingReceipt` records for an entity (optionally filtered by tax year), newest first. */
export const listFaxReceipts = (entity: string, year?: number) =>
  Effect.gen(function* () {
    const bs = yield* Books;
    const existing = yield* bs.doc<FilingReceipt[]>(entity, "filing_receipts", []);
    const list = Array.isArray(existing) ? existing : [];
    return list
      .filter((r) => (year !== undefined ? r.year === year : true))
      .slice()
      .sort((a, b) => b.queuedAt.localeCompare(a.queuedAt));
  });
