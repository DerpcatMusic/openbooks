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
const asFaxErr =
  (status = 400) =>
  (e: unknown) =>
    e instanceof FaxError ? e : bad(String(e), status);

/** Explicit IRS Ogden Foreign-Owned U.S. DE fax destination allowlist (Instructions for Form 5472 / Form 7004). */
export const IRS_FAX_ALLOWLIST: ReadonlySet<string> = new Set(["8558877737", "+18558877737"]);
export const DEFAULT_IRS_FAX = "+18558877737";

const DEFAULT_SRFAX_API = "https://www.srfax.com/SRF_SecWebSvc.php";
const DEFAULT_SINCH_API = "https://fax.api.sinch.com";
const FAX_PSEUDO_ENTITY = "_fax";
const VALID_FORMS = new Set<string>(["5472+1120", "7004"]);
const VALID_PROVIDERS = new Set<string>(["srfax", "sinch", "dry-run"]);

const maskSecret = (s: string) => (s.length >= 8 ? `${s.slice(0, 2)}…${s.slice(-3)}` : "…set");
const scrubSecrets = (text: string, secrets: readonly (string | undefined)[]): string =>
  secrets.reduce<string>((out, s) => (s && s.length >= 3 ? out.split(s).join("[REDACTED]") : out), text);

function scrubObject(obj: unknown, secrets: readonly (string | undefined)[]): Record<string, unknown> {
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) {
    return { value: typeof obj === "string" ? scrubSecrets(obj, secrets) : obj };
  }
  try {
    return JSON.parse(scrubSecrets(JSON.stringify(obj), secrets)) as Record<string, unknown>;
  } catch {
    return {};
  }
}

/** Normalize human formatting (`855-887-7737`, `+1 (855) 887-7737`) while preserving leading `+`. */
export const normalizeFaxRecipient = (raw: string | undefined): string => (raw ?? DEFAULT_IRS_FAX).trim().replace(/[\s().-]+/g, "");

/** Enforce IRS destination allowlist unless `allowCustomRecipient: true` is explicitly passed. */
export function validateFaxRecipient(raw: string | undefined, allowCustomRecipient = false): Effect.Effect<string, FaxError> {
  const normalized = normalizeFaxRecipient(raw);
  if (!normalized || !/^\+?\d{7,15}$/.test(normalized)) return Effect.fail(bad(`Invalid fax number format: "${raw ?? ""}"`));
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
  if (!(pdfBytes instanceof Uint8Array) || pdfBytes.byteLength < 5) throw bad("PDF payload is empty or missing");
  if ([0x25, 0x50, 0x44, 0x46, 0x2d].some((b, i) => pdfBytes[i] !== b)) throw bad("Invalid PDF payload: bytes must start with %PDF-");
  const pdfSha256 = createHash("sha256").update(pdfBytes).digest("hex");
  let pageCount = 1;
  try {
    pageCount = (await PDFDocument.load(pdfBytes, { ignoreEncryption: true })).getPageCount();
    if (pageCount < 1) throw bad("Invalid PDF payload: document has 0 pages");
  } catch (e) {
    if (e instanceof FaxError) throw e;
    const matches = Buffer.from(pdfBytes)
      .toString("latin1")
      .match(/\/Type\s*\/Page(?!s)\b/g);
    pageCount = matches?.length || 1;
  }
  return { pdfSha256, pageCount };
}

const uid12 = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => "0123456789abcdefghijklmnopqrstuvwxyz"[b % 36]).join("");
const rowKey = (entity: string, provider: "srfax" | "sinch") => `${entity}:${provider}`;
const isTerminal = (s: FaxReceiptStatus) => s === "completed" || s === "failed";
const completedTimestamp = (status: FaxReceiptStatus, raw?: unknown): string | null =>
  isTerminal(status) ? (typeof raw === "number" ? new Date(raw * 1000).toISOString() : typeof raw === "string" && raw ? raw : new Date().toISOString()) : null;

function normalizeCredentials(provider: "srfax" | "sinch", raw: Record<string, unknown>): Record<string, string> {
  const pick = (...keys: string[]) => keys.map((k) => (typeof raw[k] === "string" ? raw[k].trim() : "")).find(Boolean) ?? "";
  if (provider === "srfax") {
    const accessId = pick("accessId", "access_id", "sAccessID"),
      accessPwd = pick("accessPwd", "access_pwd", "sAccessPwd");
    const callerId = pick("callerId", "sCallerID"),
      senderEmail = pick("senderEmail", "sSenderEmail");
    if (!accessId || !accessPwd) throw bad("SRFax requires accessId and accessPwd");
    return { accessId, accessPwd, ...(callerId ? { callerId } : {}), ...(senderEmail ? { senderEmail } : {}) };
  }
  const projectId = pick("projectId", "project_id"),
    keyId = pick("keyId", "key_id", "apiKey"),
    keySecret = pick("keySecret", "key_secret", "apiSecret");
  const fromNumber = pick("fromNumber", "from");
  if (!projectId || !keyId || !keySecret) throw bad("Sinch Fax API requires projectId, keyId, and keySecret");
  return { projectId, keyId, keySecret, ...(fromNumber ? { fromNumber } : {}) };
}

function publicCredentialSummary(provider: "srfax" | "sinch", secret: Record<string, string>) {
  return provider === "srfax"
    ? {
        provider: "srfax" as const,
        configured: true,
        accessId: secret.accessId ? maskSecret(secret.accessId) : null,
        callerId: secret.callerId ?? null,
        senderEmail: secret.senderEmail ?? null,
      }
    : {
        provider: "sinch" as const,
        configured: true,
        projectId: secret.projectId ?? null,
        keyId: secret.keyId ? maskSecret(secret.keyId) : null,
        fromNumber: secret.fromNumber ?? null,
      };
}

const loadStoredFaxSecret = (entity: string, provider: "srfax" | "sinch") =>
  Effect.gen(function* () {
    const [store, vault] = [yield* ConnectionStore, yield* ConnectionVault];
    const rows = yield* store.rows(FAX_PSEUDO_ENTITY);
    const k = rowKey(entity, provider);
    const row = rows[k] ?? rows[provider];
    if (!row) return null;
    const opened = yield* vault.reveal(FAX_PSEUDO_ENTITY, rows[k] ? k : provider, row);
    return opened.secret ?? null;
  });

/** Save fax provider credentials inside ConnectionStore ("_fax") sealed by AES-256-GCM ConnectionVault (`secret` field). */
export const saveFaxCredentials = (entity: string, provider: "srfax" | "sinch", rawCreds: Record<string, unknown>) =>
  Effect.gen(function* () {
    const clean = yield* Effect.try({ try: () => normalizeCredentials(provider, rawCreds), catch: asFaxErr(400) });
    const [store, vault] = [yield* ConnectionStore, yield* ConnectionVault];
    const existing = yield* store.rows(FAX_PSEUDO_ENTITY);
    const key = rowKey(entity, provider);
    const concealed = yield* vault.conceal(FAX_PSEUDO_ENTITY, key, { provider, entity, updatedAt: new Date().toISOString(), secret: clean });
    yield* store.putRows(FAX_PSEUDO_ENTITY, { ...existing, [key]: concealed as Conn });
    return publicCredentialSummary(provider, clean);
  });

export const getPublicFaxConfig = (entity: string) =>
  Effect.gen(function* () {
    const providers: Record<string, unknown> = {};
    for (const p of ["srfax", "sinch"] as const) {
      const secret = yield* loadStoredFaxSecret(entity, p);
      providers[p] = secret ? publicCredentialSummary(p, secret) : { provider: p, configured: false };
    }
    return { entity, providers };
  });

const resolveCredentials = (entity: string, provider: "srfax" | "sinch", inline?: Record<string, unknown>, persistInline = true) =>
  Effect.gen(function* () {
    if (inline && Object.keys(inline).length > 0) {
      const clean = yield* Effect.try({ try: () => normalizeCredentials(provider, inline), catch: asFaxErr(400) });
      if (persistInline) yield* saveFaxCredentials(entity, provider, clean);
      return clean;
    }
    const stored = yield* loadStoredFaxSecret(entity, provider);
    if (!stored) return yield* Effect.fail(bad(`No ${provider} fax credentials configured for entity "${entity}". Configure credentials first.`, 400));
    return stored;
  });

function mapFaxStatus(raw: unknown): FaxReceiptStatus {
  const s = String(raw ?? "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, "_");
  if (s === "sent" || s === "completed" || s === "success" || s === "delivered") return "completed";
  if (s === "failed" || s === "failure" || s === "error" || s === "cancelled" || s === "canceled") return "failed";
  if (s === "in_progress" || s === "sending" || s === "transmitting") return "sent";
  return "queued";
}

type ProviderResult = {
  providerFaxId?: string;
  status: FaxReceiptStatus;
  remoteCsid: string | null;
  completedAt: string | null;
  rawReceipt: Record<string, unknown>;
};

async function faxFetchJson(
  url: string,
  init: RequestInit,
  opts: { unreachableLabel: string; invalidJsonLabel: string; failLabel: string; secrets: readonly (string | undefined)[]; srfax?: boolean },
): Promise<{ parsed: Record<string, unknown>; rawReceipt: Record<string, unknown> }> {
  let res: Response;
  try {
    res = await fetch(url, init);
  } catch (e) {
    throw bad(`${opts.unreachableLabel}: ${scrubSecrets((e as Error).message, opts.secrets)}`, 502);
  }
  const text = await res.text();
  let parsed: Record<string, unknown> = {};
  try {
    parsed = JSON.parse(text) as Record<string, unknown>;
  } catch {
    throw bad(`${opts.invalidJsonLabel} (HTTP ${res.status})`, 502);
  }
  const failed = !res.ok || (opts.srfax && String(parsed.Status ?? parsed.status ?? "").toLowerCase() !== "success");
  if (failed) {
    const errVal = opts.srfax ? (parsed.Result ?? parsed.error) : (parsed.message ?? parsed.error);
    throw bad(`${opts.failLabel}: ${scrubSecrets(String(errVal ?? `HTTP ${res.status}`), opts.secrets)}`, 502);
  }
  return { parsed, rawReceipt: scrubObject(parsed, opts.secrets) };
}

const srfaxPost = (creds: Record<string, string>, action: string, extra: Record<string, unknown>, baseOverride?: string) =>
  faxFetchJson(
    (baseOverride || process.env.OPENBOOKS_SRFAX_API || DEFAULT_SRFAX_API).trim(),
    {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ action, access_id: creds.accessId, access_pwd: creds.accessPwd, ...extra }),
    },
    {
      unreachableLabel: action === "Queue_Fax" ? "SRFax unreachable" : "SRFax status unreachable",
      invalidJsonLabel: action === "Queue_Fax" ? "SRFax invalid JSON response" : "SRFax invalid status JSON",
      failLabel: `SRFax ${action} failed`,
      secrets: [creds.accessId, creds.accessPwd],
      srfax: true,
    },
  );

const sinchRequest = (creds: Record<string, string>, path: string, init: RequestInit, baseOverride: string | undefined, action: "send" | "status") => {
  const base = (baseOverride || process.env.OPENBOOKS_SINCH_API || DEFAULT_SINCH_API).trim().replace(/\/+$/, "");
  const basic = Buffer.from(`${creds.keyId}:${creds.keySecret}`).toString("base64");
  return faxFetchJson(
    `${base}/v3/projects/${encodeURIComponent(creds.projectId!)}${path}`,
    { ...init, headers: { Authorization: `Basic ${basic}`, Accept: "application/json", ...init.headers } },
    {
      unreachableLabel: action === "send" ? "Sinch Fax API unreachable" : "Sinch Fax status unreachable",
      invalidJsonLabel: action === "send" ? "Sinch Fax API invalid JSON response" : "Sinch Fax invalid status JSON",
      failLabel: action === "send" ? "Sinch Fax send failed" : "Sinch Fax status check failed",
      secrets: [creds.keyId, creds.keySecret],
    },
  );
};

const nonEmpty = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);

function sinchResult(parsed: Record<string, unknown>, rawReceipt: Record<string, unknown>, defaultStatus?: string): ProviderResult {
  const status = mapFaxStatus(parsed.status ?? defaultStatus);
  return { status, remoteCsid: nonEmpty(parsed.remoteCsid), completedAt: completedTimestamp(status, parsed.completedTime), rawReceipt };
}

const PROVIDERS = {
  async srfaxQueue(creds: Record<string, string>, recipient: string, fileName: string, pdfBytes: Uint8Array, base?: string): Promise<ProviderResult> {
    const toDigits = recipient.startsWith("+") ? recipient.slice(1) : recipient.length === 10 ? `1${recipient}` : recipient;
    const { parsed, rawReceipt } = await srfaxPost(
      creds,
      "Queue_Fax",
      {
        sCallerID: creds.callerId || "0000000000",
        sSenderEmail: creds.senderEmail || "noreply@openbooks.local",
        sFaxType: "SINGLE",
        sToFaxNumber: toDigits,
        sResolution: "FINE",
        sFileName_1: fileName,
        sFileContent_1: Buffer.from(pdfBytes).toString("base64"),
      },
      base,
    );
    const rv = parsed.Result;
    const faxId = String(
      (typeof rv === "object" && rv !== null ? ((rv as Record<string, unknown>).FaxDetailsID ?? (rv as Record<string, unknown>).id) : rv) ?? "",
    ).trim();
    if (!faxId) throw bad("SRFax Queue_Fax succeeded without returning a FaxDetailsID", 502);
    return { providerFaxId: faxId, status: "queued", remoteCsid: null, completedAt: null, rawReceipt };
  },
  async srfaxPoll(creds: Record<string, string>, providerFaxId: string, base?: string): Promise<ProviderResult> {
    const { parsed, rawReceipt } = await srfaxPost(creds, "Get_FaxStatus", { sFaxDetailsID: providerFaxId }, base);
    const detailRaw = Array.isArray(parsed.Result) ? parsed.Result[0] : parsed.Result;
    const detail = (detailRaw && typeof detailRaw === "object" ? detailRaw : {}) as Record<string, unknown>;
    const status = mapFaxStatus(detail.SentStatus ?? detail.status);
    return { status, remoteCsid: nonEmpty(detail.RemoteCSID), completedAt: completedTimestamp(status, detail.EpochTime), rawReceipt };
  },
  async sinchQueue(creds: Record<string, string>, recipient: string, fileName: string, pdfBytes: Uint8Array, base?: string): Promise<ProviderResult> {
    const e164 = recipient.startsWith("+") ? recipient : recipient.length === 10 ? `+1${recipient}` : `+${recipient}`;
    const form = new FormData();
    form.append("to", e164);
    if (creds.fromNumber) form.append("from", creds.fromNumber);
    form.append("file", new Blob([new Uint8Array(pdfBytes)], { type: "application/pdf" }), fileName);
    const { parsed, rawReceipt } = await sinchRequest(creds, "/faxes", { method: "POST", body: form }, base, "send");
    const faxId = String(parsed.id ?? "").trim();
    if (!faxId) throw bad("Sinch Fax API returned 2xx without fax id", 502);
    return { providerFaxId: faxId, ...sinchResult(parsed, rawReceipt, "QUEUED") };
  },
  async sinchPoll(creds: Record<string, string>, providerFaxId: string, base?: string): Promise<ProviderResult> {
    const { parsed, rawReceipt } = await sinchRequest(creds, `/faxes/${encodeURIComponent(providerFaxId)}`, { method: "GET" }, base, "status");
    return sinchResult(parsed, rawReceipt);
  },
};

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

const loadReceipts = (entity: string) =>
  Effect.gen(function* () {
    const existing = yield* (yield* Books).doc<FilingReceipt[]>(entity, "filing_receipts", []);
    return Array.isArray(existing) ? existing : [];
  });

/**
 * Validate PDF, recipient allowlist, and explicit confirmation (`confirm: true`), transmit via SRFax / Sinch / dry-run,
 * and append an immutable `FilingReceipt` to `doc(entity, "filing_receipts")`.
 */
export const sendFax = (input: SendFaxInput) =>
  Effect.gen(function* () {
    if (input.confirm !== true) return yield* Effect.fail(bad("Explicit confirm: true is required before transmitting IRS tax forms by fax.", 400));
    if (!Number.isInteger(input.year) || input.year < 1990 || input.year > 2100)
      return yield* Effect.fail(bad("Invalid tax year (must be an integer between 1990 and 2100).", 400));
    if (!VALID_FORMS.has(input.form)) return yield* Effect.fail(bad(`Invalid form "${String(input.form)}": expected "5472+1120" or "7004".`, 400));
    if (!VALID_PROVIDERS.has(input.provider))
      return yield* Effect.fail(bad(`Invalid fax provider "${String(input.provider)}": expected "srfax", "sinch", or "dry-run".`, 400));

    const recipient = yield* validateFaxRecipient(input.recipient, input.allowCustomRecipient === true);
    const { pdfSha256, pageCount } = yield* Effect.tryPromise({ try: () => inspectPdfBytes(input.pdfBytes), catch: asFaxErr(400) });

    const id = `fax_${uid12()}`;
    const queuedAt = new Date().toISOString();
    const fileName = input.fileName || `${input.entity}-${input.form.replace("+", "-")}-${input.year}.pdf`;

    const res: ProviderResult =
      input.provider === "dry-run"
        ? {
            providerFaxId: `dryrun_${id}`,
            status: "completed",
            remoteCsid: "DRY-RUN-IRS-OGDEN",
            completedAt: queuedAt,
            rawReceipt: {
              mode: "dry-run",
              transmitted: false,
              recipient,
              pdfSha256,
              pageCount,
              dpiNote: "Verify rendered Form 5472 / 1120 / 7004 PDF is >=300 DPI before live transmission",
            },
          }
        : yield* Effect.gen(function* () {
            const p = input.provider as "srfax" | "sinch";
            const creds = yield* resolveCredentials(input.entity, p, input.credentials, input.saveCredentials !== false);
            return yield* Effect.tryPromise({
              try: () =>
                p === "srfax"
                  ? PROVIDERS.srfaxQueue(creds, recipient, fileName, input.pdfBytes, input.srfaxApi)
                  : PROVIDERS.sinchQueue(creds, recipient, fileName, input.pdfBytes, input.sinchApi),
              catch: asFaxErr(502),
            });
          });

    const receipt: FilingReceipt = {
      id,
      entity: input.entity,
      year: input.year,
      form: input.form,
      provider: input.provider,
      providerFaxId: res.providerFaxId!,
      recipient,
      pdfSha256,
      pageCount,
      status: res.status,
      remoteCsid: res.remoteCsid,
      queuedAt,
      completedAt: res.completedAt,
      rawReceipt: res.rawReceipt,
    };
    const bs = yield* Books;
    yield* bs.putDoc(input.entity, "filing_receipts", [...(yield* loadReceipts(input.entity)), receipt]);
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
    const list = yield* loadReceipts(input.entity);
    const idx = list.findIndex((r) => r.id === input.id || r.providerFaxId === input.id);
    if (idx < 0) return yield* Effect.fail(bad(`Filing receipt "${input.id}" not found for entity "${input.entity}"`, 404));
    const current = list[idx]!;
    if (current.provider === "dry-run" || isTerminal(current.status)) return current;

    const creds = yield* resolveCredentials(input.entity, current.provider);
    const polled = yield* Effect.tryPromise({
      try: () =>
        current.provider === "srfax"
          ? PROVIDERS.srfaxPoll(creds, current.providerFaxId, input.srfaxApi)
          : PROVIDERS.sinchPoll(creds, current.providerFaxId, input.sinchApi),
      catch: asFaxErr(502),
    });

    const updated: FilingReceipt = {
      ...current,
      status: polled.status,
      remoteCsid: polled.remoteCsid ?? current.remoteCsid,
      completedAt: isTerminal(polled.status) ? (polled.completedAt ?? current.completedAt ?? new Date().toISOString()) : null,
      rawReceipt: polled.rawReceipt,
    };
    yield* (yield* Books).putDoc(
      input.entity,
      "filing_receipts",
      (yield* loadReceipts(input.entity)).map((r) => (r.id === current.id ? updated : r)), // read again: a fax may have been sent meanwhile
    );
    return updated;
  });

/** List immutable `FilingReceipt` records for an entity (optionally filtered by tax year), newest first. */
export const listFaxReceipts = (entity: string, year?: number) =>
  Effect.map(loadReceipts(entity), (list) =>
    list
      .filter((r) => (year === undefined ? true : r.year === year))
      .slice()
      .sort((a, b) => b.queuedAt.localeCompare(a.queuedAt)),
  );
