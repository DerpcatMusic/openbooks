// books.py Handler.foreign(): another website (CSRF via Origin / Sec-Fetch-Site) or a DNS-rebound name (Host) must not reach the books.
import { timingSafeEqual } from "node:crypto";

const LOCAL = new Set(["127.0.0.1", "localhost", "::1"]);
const ALLOWED_FETCH_SITES = new Set(["same-origin", "same-site", "none"]);
const MUTATING_METHODS = new Set(["POST", "PUT", "DELETE", "PATCH"]);

export const SECURITY_HEADERS: Readonly<Record<string, string>> = {
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "no-referrer",
};

export interface GuardOptions {
  /** HTTP request method (e.g. GET, POST, PUT, DELETE). */
  method?: string | undefined;
  /** Explicit API bearer token override; defaults to process.env.OPENBOOKS_API_TOKEN when set. */
  apiToken?: string | undefined;
}

export type GuardVerdict = { readonly ok: true } | { readonly ok: false; readonly status: 401 | 403; readonly reason: "host" | "csrf" | "token" };

const enc = new TextEncoder();

function constantTimeEquals(a: string, b: string): boolean {
  const ab = enc.encode(a);
  const bb = enc.encode(b);
  if (ab.byteLength !== bb.byteLength) return false;
  return timingSafeEqual(ab, bb);
}

/** Python urlparse(...).hostname for a netloc: userinfo dropped, IPv6 brackets stripped, lowercased; "" → null. */
function hostname(netloc: string): string | null {
  const h = netloc.slice(netloc.lastIndexOf("@") + 1);
  const name = h.startsWith("[") ? h.slice(1, h.indexOf("]") < 0 ? undefined : h.indexOf("]")) : h.split(":")[0]!;
  return name ? name.toLowerCase() : null;
}

/** netloc of a URL the way urlparse finds it: only after "scheme://" or a leading "//". */
const netloc = (u: string) => /^(?:[A-Za-z][A-Za-z0-9+.-]*:)?\/\/([^/?#]*)/.exec(u)?.[1] ?? "";

function isLocalHttpOrigin(origin: string): boolean {
  const trimmed = origin.trim();
  if (!trimmed || trimmed.toLowerCase() === "null") return false;
  const schemeMatch = /^([A-Za-z][A-Za-z0-9+.-]*):/.exec(trimmed);
  if (schemeMatch) {
    const scheme = schemeMatch[1]!.toLowerCase();
    if (scheme !== "http" && scheme !== "https") return false;
  }
  const oh = hostname(netloc(trimmed));
  return LOCAL.has(oh ?? "");
}

function validBearer(headers: Headers, expectedToken: string): boolean {
  const auth = headers.get("authorization");
  if (!auth) return false;
  const m = /^Bearer\s+(\S+)$/i.exec(auth.trim());
  if (!m) return false;
  return constantTimeEquals(m[1]!, expectedToken);
}

/**
 * Evaluate Host (DNS-rebinding), Sec-Fetch-Site, Origin (including sandboxed `Origin: null`), Referer,
 * and optional `OPENBOOKS_API_TOKEN` Bearer authentication.
 */
export function guardRequest(headers: Headers, opts: GuardOptions = {}): GuardVerdict {
  // 1. DNS-rebinding check: Host must resolve strictly to loopback.
  const hh = hostname(netloc("//" + (headers.get("host") ?? "")));
  if (!LOCAL.has(hh ?? "")) {
    return { ok: false, status: 403, reason: "host" };
  }

  // 2. W3C Fetch Metadata check: reject cross-site browser navigations/forms/fetches even if Origin is null or omitted.
  const sfsRaw = headers.get("sec-fetch-site");
  if (sfsRaw !== null) {
    const sfs = sfsRaw.trim().toLowerCase();
    if (sfs === "cross-site" || (sfs !== "" && !ALLOWED_FETCH_SITES.has(sfs))) {
      return { ok: false, status: 403, reason: "csrf" };
    }
  }

  // 3. Origin check: reject `Origin: null` (sandboxed iframes / data: URIs) on mutating and non-mutating requests alike,
  //    and reject any non-local or non-HTTP(S) Origin while permitting CLI/test fetch() calls that omit Origin & Sec-Fetch-Site.
  const method = (opts.method ?? "GET").toUpperCase();
  const origin = headers.get("origin");
  if (origin !== null) {
    if (MUTATING_METHODS.has(method) && origin.trim().toLowerCase() === "null") {
      return { ok: false, status: 403, reason: "csrf" };
    }
    if (!isLocalHttpOrigin(origin)) {
      return { ok: false, status: 403, reason: "csrf" };
    }
  }

  // 4. Defense-in-depth Referer check when present (e.g. legacy browser requests omitting Origin).
  const referer = headers.get("referer");
  if (referer !== null && referer.trim() !== "") {
    if (!isLocalHttpOrigin(referer)) {
      return { ok: false, status: 403, reason: "csrf" };
    }
  }

  // 5. Optional explicit API token gate (`OPENBOOKS_API_TOKEN`).
  const configuredToken = (opts.apiToken !== undefined ? opts.apiToken : process.env.OPENBOOKS_API_TOKEN)?.trim() ?? "";
  if (configuredToken) {
    if (!validBearer(headers, configuredToken)) {
      return { ok: false, status: 401, reason: "token" };
    }
  }

  return { ok: true };
}

/** Backwards-compatible boolean helper (`true` = reject request). */
export function foreign(headers: Headers, opts?: GuardOptions): boolean {
  return !guardRequest(headers, opts).ok;
}

/** Attach standard security hardening headers to every HTTP response without buffering streams. */
export function withSecurityHeaders(res: Response): Response {
  try {
    for (const [k, v] of Object.entries(SECURITY_HEADERS)) {
      if (!res.headers.has(k)) res.headers.set(k, v);
    }
    return res;
  } catch {
    const headers = new Headers(res.headers);
    for (const [k, v] of Object.entries(SECURITY_HEADERS)) {
      if (!headers.has(k)) headers.set(k, v);
    }
    return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
  }
}
