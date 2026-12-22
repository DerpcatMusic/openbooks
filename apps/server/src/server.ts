// Bun.serve on 127.0.0.1: books.py's HTTP API with the same paths, JSON and status codes, plus /api/events (SSE) and /api/vault/*.
// /mcp is MCP Streamable HTTP over the tool registry; /api/ai* is the in-app AI (packages/tools), /api/tools* the ⌘K bar's tools.
import { existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, normalize, resolve, sep } from "node:path";
import {
  accrualRows,
  billSources,
  chartOfAccounts,
  convert,
  currencyOf,
  fxOf,
  invoiceSources,
  makeAssetId,
  mergeImportedAssets,
  payrollSources,
  plOf,
  readFilings,
  upsertValuation,
  type Coa,
  type PayrollRun,
} from "@openbooks/core";
import {
  ConnectionStore,
  csvPreview,
  ebStateEntity,
  handle,
  parseAssetImport,
  read,
  status as connectorStatus,
  sync as syncConnector,
} from "@openbooks/importers";
import {
  isRuleInput,
  type AssetAccount,
  type AssetKind,
  type AssetValuation,
  type CryptoChain,
  type EntityMeta,
  type RuleInput,
  type SplitsDoc,
  type StatementCheck,
} from "@openbooks/schema";
import { Actor } from "@openbooks/storage";
import {
  ask,
  combinedFlow,
  configureAi,
  decide,
  decideTransferPair,
  langOf,
  listLawSources,
  loadAi,
  mcpHttpHandler,
  netWorth,
  ollamaModels,
  paletteTools,
  publicAi,
  ratesFor,
  refreshLawSources,
  runTool,
  testAi,
  transferSearch,
  transferSuggestions,
  withBase,
} from "@openbooks/tools";
import { Cause, Effect, Exit, Fiber, type Layer, ManagedRuntime, Stream } from "effect";
import { createAutoSync, parseAutoSyncConfig, SyncLock, type AutoSyncOverride, type SyncCandidate } from "./autosync.ts";
import { buildZeroCpaAuditBundle, type ZeroCpaEntityInput } from "./bundle.ts";
import { createCryptoService } from "./crypto.ts";
import {
  getPublicFaxConfig,
  listFaxReceipts,
  pollFaxStatus,
  saveFaxCredentials,
  sendFax,
  type FaxFormKind,
  type FaxProvider,
  type FilingReceipt,
} from "./fax.ts";
import { guardRequest, withSecurityHeaders } from "./guard.ts";
import { buildClosePackage, buildPack } from "./pack.ts";
import { Books, Changes, defaultLayer, type Services, Vault } from "./services.ts";

export interface ServerOptions {
  /** OPENBOOKS_HOME: books.db + one folder per entity */
  home: string;
  /** 0 = any free port */
  port: number;
  /** the built web app on disk (apps/web/build); used when nothing is embedded under `web/` */
  appDir?: string;
  /** services; default: defaultLayer({ home }) */
  layer?: Layer.Layer<Services>;
  /** Chrome for the proof-pack cover */
  chrome?: string;
  /** Override background bank auto-sync (default: env OPENBOOKS_AUTOSYNC, 6h stale threshold). */
  autosync?: AutoSyncOverride;
  /** Optional explicit API bearer token override (defaults to process.env.OPENBOOKS_API_TOKEN when set). */
  apiToken?: string;
}

type R = Services;
const RESERVED = new Set(["form", "profile", "overrides", "rules", "filing_receipts", "filing-receipts"]);
const KINDS = [".pdf", ".csv", ".json"];
const enc = new TextEncoder();
const ext = (f: string) => (f.includes(".") ? f.slice(f.lastIndexOf(".")).toLowerCase() : "");
const json = (obj: unknown, status = 200, extraHeaders?: Record<string, string>) =>
  new Response(JSON.stringify(obj), { status, headers: { "Content-Type": "application/json", ...extraHeaders } });
const isDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const docArray = <T>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);
const asJur = (v: unknown) => (v === "il" || v === "us" || v === "treaty" ? v : undefined);
const trimmedStr = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined);

/** Thrown inside handlers to answer with a JSON error (books.py send_json(..., code)). */
class Reply {
  constructor(
    readonly body: unknown,
    readonly status: number,
  ) {}
}

const parseJsonBody = (raw: Uint8Array): Record<string, unknown> => {
  try {
    const b = JSON.parse(new TextDecoder().decode(raw));
    if (typeof b !== "object" || b === null) throw new Error();
    return b as Record<string, unknown>;
  } catch {
    throw new Reply({ error: "bad JSON" }, 400);
  }
};
const parseYear = (raw: unknown, ranged = true): number => {
  const y = typeof raw === "string" ? (raw.trim() ? Number(raw) : Number.NaN) : typeof raw === "number" ? raw : Number.NaN;
  if (!Number.isInteger(y) || (ranged && (y < 1990 || y > 2100))) throw new Reply({ error: "bad year" }, 400);
  return y;
};
const parseSpan = (q: URLSearchParams, defaultFrom: (to: string) => string) => {
  const to = q.get("to") || new Date().toLocaleDateString("sv"),
    from = q.get("from") || defaultFrom(to),
    cur = q.get("currency") || "ILS";
  if (!/^[A-Z]{3}$/.test(cur) || !isDate(from) || !isDate(to) || from > to || Date.parse(to) - Date.parse(from) > 3660 * 86400000)
    throw new Reply({ error: "bad request" }, 400);
  return { cur, from, to };
};
const decodePdfInput = (raw: unknown): Uint8Array | null => {
  if (raw instanceof Uint8Array) return raw;
  if (Array.isArray(raw) && raw.every((x) => typeof x === "number" && x >= 0 && x <= 255)) return new Uint8Array(raw);
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) return new Uint8Array(0);
    const b64 = trimmed.startsWith("data:") ? (trimmed.split(",")[1] ?? "") : trimmed;
    return /^[A-Za-z0-9+/_=\s-]+$/.test(b64) ? new Uint8Array(Buffer.from(b64, "base64")) : null;
  }
  return null;
};

const TAG_ERRORS: Record<string, { status: number; message?: string }> = {
  VaultLocked: { status: 423, message: "unlock OpenBooks in the app first" },
  VaultExists: { status: 409, message: "a vault passphrase is already set" },
  NoVault: { status: 409, message: "no vault passphrase is set" },
  WrongPassphrase: { status: 401, message: "wrong passphrase" },
  UnknownEntity: { status: 404, message: "unknown entity" },
  ClosedPeriod: { status: 409 },
  BadInput: { status: 400 },
  AIError: { status: 400 },
  ToolError: { status: 400 },
  FaxError: { status: 400 },
};

/** URL path → Blob for every file embedded under `dir/` (apps/server/build.ts embeds the web build as `web/**`). */
export function embeddedStatic(dir: string): Map<string, Blob> {
  const files = new Map<string, Blob>();
  for (const blob of Bun.embeddedFiles as (Blob & { name: string })[]) if (blob.name.startsWith(`${dir}/`)) files.set(blob.name.slice(dir.length), blob);
  return files;
}

export async function startServer(o: ServerOptions) {
  const home = resolve(o.home);
  const rt = ManagedRuntime.make(o.layer ?? defaultLayer({ home }));
  await rt.runPromise(Effect.void); // build services now: inbox watchers and data_version poll start with the server
  const run = <A, E>(eff: Effect.Effect<A, E, R>) => rt.runPromise(eff);
  const books = <A, E>(f: (b: Books["Service"]) => Effect.Effect<A, E, R>) => run(Books.use(f));
  const vault = <A, E>(f: (v: Vault["Service"]) => Effect.Effect<A, E, R>) => run(Vault.use(f));
  const publish = (c: Parameters<Changes["Service"]["publish"]>[0]) => run(Changes.use((ch) => ch.publish(c)));
  const embedded = embeddedStatic("web");
  const appDir = resolve(o.appDir ?? join(import.meta.dir, "../../web/build"));
  const mcp = mcpHttpHandler((eff) => rt.runPromiseExit(eff));
  const syncLock = new SyncLock();
  const crypto = createCryptoService();

  /** "You" (person level): doc(_app, "person") = { residence, facts }, lazily merged from per-entity advisor docs until saved. */
  const person = () =>
    books((bs) =>
      Effect.gen(function* () {
        const p = yield* bs.doc<{ residence: string; facts: Record<string, unknown> } | null>("_app", "person", null);
        if (p) return { person: p, saved: true };
        const facts: Record<string, unknown> = {};
        for (const x of yield* bs.entities) {
          const prof = yield* bs.doc<Record<string, unknown>>(x.id, "profile", {});
          const from = { ...(yield* bs.doc<Record<string, unknown>>(x.id, "advisor", {})), discharge: prof.discharge, serviceMonths: prof.serviceMonths };
          for (const [k, v] of Object.entries(from)) if ((facts[k] === undefined || facts[k] === "") && v !== undefined && v !== null && v !== "") facts[k] = v;
        }
        return { person: { residence: "", facts }, saved: false };
      }),
    );
  const entityAssets = async (e: string) => docArray<AssetAccount>(await books((bs) => bs.doc(e, "assets", [])));
  const convertFromUsd = async (amountUsd: number, toCurrency: string, date: string): Promise<number | null> => {
    if (toCurrency === "USD") return amountUsd;
    const table = await run(
      ratesFor([
        { currency: "USD", date },
        { currency: toCurrency, date },
      ]),
    );
    return convert(table, amountUsd, "USD", toCurrency, date);
  };
  const state = async (e: string, extraHeaders?: Record<string, string>) => {
    const s = await books((b) => b.state(e));
    const res = json({ ...s, txns: await run(withBase(s.txns, currencyOf(s.entity))), connections: await run(connectorStatus(e)) });
    if (extraHeaders) for (const [k, v] of Object.entries(extraHeaders)) res.headers.set(k, v);
    return res;
  };
  const entity = async (id: string | null) => {
    if (!id || !/^[a-z0-9-]+$/.test(id) || !(await books((b) => b.entities)).some((x) => x.id === id)) throw new Reply({ error: "unknown entity" }, 404);
    return id;
  };
  const runSync = (e: string, path: string, payload: Record<string, unknown>, provider?: string) =>
    syncLock.runSerialized(e, provider, async () => {
      const res = await run(handle(e, path, payload).pipe(Effect.provideService(Actor, "sync")));
      if (res && "error" in res) return res;
      await books((bs) => bs.ingest(e).pipe(Effect.provideService(Actor, "sync")));
      return res;
    });

  const file = (p: string): Blob | null => {
    if (embedded.size) return embedded.get(p) ?? null;
    const f = join(appDir, normalize(p));
    return (f === appDir || f.startsWith(appDir + sep)) && existsSync(f) && statSync(f).isFile() ? Bun.file(f) : null;
  };
  const staticFile = (path: string) => {
    let p: string;
    try {
      p = decodeURIComponent(path);
    } catch {
      return new Response("not found", { status: 404 });
    }
    if (p.endsWith("/")) p += "index.html";
    const blob = file(p) ?? (p.startsWith("/api/") || p.startsWith("/files/") ? null : file("/index.html"));
    if (!blob) return new Response("not found", { status: 404 });
    return new Response(blob, { headers: { "Cache-Control": p.startsWith("/_app/immutable/") ? "public, max-age=31536000, immutable" : "no-cache" } });
  };
  const sendFile = (path: string, ctype = "application/pdf") =>
    new Response(Bun.file(path), {
      headers: { "Content-Type": ctype, "Content-Disposition": `inline; filename*=UTF-8''${encodeURIComponent(basename(path))}` },
    });
  const files = (path: string) => {
    let p: string;
    try {
      p = realpathSync(join(home, decodeURIComponent(path.slice("/files/".length))));
    } catch {
      return json({ error: "not found" }, 404);
    }
    const roots = readdirSync(home)
      .filter((d) => statSync(join(home, d)).isDirectory())
      .flatMap((d) => ["inbox", "proofs", "attachments"].map((s) => join(home, d, s)))
      .filter(existsSync)
      .map((r) => realpathSync(r));
    if (!statSync(p).isFile() || !roots.some((r) => p.startsWith(r + sep))) return json({ error: "not found" }, 404);
    return sendFile(p, ({ ".csv": "text/csv; charset=utf-8", ".json": "application/json" } as Record<string, string>)[ext(p)] ?? "application/pdf");
  };

  const sseResponse = (req: Request, server: Bun.Server<unknown>, start: (send: (s: string) => void, close: () => void) => Fiber.Fiber<unknown, unknown>) => {
    server.timeout(req, 0);
    let fiber: Fiber.Fiber<unknown, unknown> | undefined;
    let onCancel: (() => void) | undefined;
    const stream = new ReadableStream<Uint8Array>({
      start(c) {
        const send = (s: string) => {
          try {
            c.enqueue(enc.encode(s));
          } catch {
            /* closed */
          }
        };
        const close = () => {
          try {
            c.close();
          } catch {
            /* closed */
          }
        };
        fiber = start(send, close);
      },
      cancel() {
        onCancel?.();
        if (fiber) rt.runFork(Fiber.interrupt(fiber));
      },
    });
    return {
      res: new Response(stream, { headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-cache" } }),
      setCancel: (fn: () => void) => (onCancel = fn),
    };
  };
  const events = (req: Request, server: Bun.Server<unknown>) => {
    let ping: ReturnType<typeof setInterval> | undefined;
    const { res, setCancel } = sseResponse(req, server, (send) => {
      ping = setInterval(() => send(": ping\n\n"), 25_000);
      return rt.runFork(
        Changes.use((ch) =>
          Effect.flatMap(ch.version, (v) => {
            send(`event: hello\ndata: ${JSON.stringify({ v })}\n\n`);
            return Stream.runForEach(ch.subscribe, (x) => Effect.sync(() => send(`event: change\ndata: ${JSON.stringify(x)}\n\n`)));
          }),
        ),
      );
    });
    setCancel(() => clearInterval(ping));
    return res;
  };
  const aiApi = async (path: string, req: Request, server: Bun.Server<unknown>, body: Record<string, unknown>) => {
    const lang = langOf(body.lang);
    switch (path) {
      case "/api/ai":
        return sseResponse(req, server, (send, close) =>
          rt.runFork(ask(body, (ev) => send(`data: ${JSON.stringify(ev)}\n\n`)).pipe(Effect.ensuring(Effect.sync(close)))),
        ).res;
      case "/api/ai/config":
        return json(await run(configureAi(body, lang)));
      case "/api/ai/test":
        return json(await run(testAi(lang)));
      case "/api/ai/models":
        return json(await run(ollamaModels(body.base, lang)));
      case "/api/ai/confirm":
        return json({ ok: decide(String(body.id), body.approve === true) });
      default:
        return json({ error: "not found" }, 404);
    }
  };
  const vaultApi = async (path: string, body: Record<string, unknown>) => {
    const pass = (k: string) => {
      const v = body[k];
      if (typeof v !== "string" || !v) throw new Reply({ error: "passphrase required" }, 400);
      return v;
    };
    await vault((v): Effect.Effect<void, { _tag: string }> => {
      switch (path) {
        case "/api/vault/setup":
          return v.setup(pass("passphrase"));
        case "/api/vault/unlock":
          return v.unlock(pass("passphrase"));
        case "/api/vault/lock":
          return v.lock;
        case "/api/vault/change":
          return v.change(pass("passphrase"), pass("newPassphrase"));
        case "/api/vault/reset":
          return v.reset;
        default:
          throw new Reply({ error: "not found" }, 404);
      }
    });
    return json({ status: await vault((v) => v.status) });
  };
  const faxApi = async (path: string, q: URLSearchParams, body: Record<string, unknown>, isGet = false) => {
    const e = await entity(q.get("e") ?? (typeof body.entity === "string" ? body.entity : null));
    if (path === "/api/fax/config") {
      if (isGet) return json(await run(getPublicFaxConfig(e)));
      const provider = typeof body.provider === "string" ? body.provider.trim() : "";
      if (provider !== "srfax" && provider !== "sinch") throw new Reply({ error: 'provider must be "srfax" or "sinch"' }, 400);
      if (!isObj(body.credentials)) throw new Reply({ error: "credentials object required" }, 400);
      return json({ ok: true, config: await run(saveFaxCredentials(e, provider, body.credentials)) });
    }
    if (path === "/api/fax/status") {
      const id =
        trimmedStr(body.id) ?? trimmedStr(body.receiptId) ?? trimmedStr(body.providerFaxId) ?? trimmedStr(q.get("id")) ?? trimmedStr(q.get("receiptId")) ?? "";
      if (!id) throw new Reply({ error: "receipt id required" }, 400);
      return json({ ok: true, receipt: await run(pollFaxStatus({ entity: e, id })) });
    }
    if (path === "/api/fax/receipts") {
      const rawYear = isGet ? q.get("year") : (body.year ?? q.get("year"));
      const year = rawYear !== undefined && rawYear !== null && rawYear !== "" ? parseYear(rawYear) : undefined;
      return json({ entity: e, receipts: await run(listFaxReceipts(e, year)) });
    }
    if (path === "/api/fax/send" && !isGet) {
      const pdfBytes = decodePdfInput(body.pdfBase64 ?? body.pdf);
      if (!pdfBytes) throw new Reply({ error: "pdfBase64 (base64 PDF string) is required" }, 400);
      const receipt = await run(
        sendFax({
          entity: e,
          year: Number(body.year),
          form: (typeof body.form === "string" ? body.form : "") as FaxFormKind,
          provider: (typeof body.provider === "string" ? body.provider : "") as FaxProvider,
          pdfBytes,
          recipient: typeof body.recipient === "string" ? body.recipient : undefined,
          allowCustomRecipient: body.allowCustomRecipient === true,
          confirm: body.confirm === true,
          credentials: isObj(body.credentials) ? body.credentials : undefined,
          saveCredentials: body.saveCredentials !== false,
          fileName: typeof body.fileName === "string" ? body.fileName : undefined,
        }),
      );
      return json({ ok: true, receipt });
    }
    return json({ error: "not found" }, 404);
  };

  const get = async (u: URL, req: Request, server: Bun.Server<unknown>) => {
    const q = u.searchParams,
      path = u.pathname;
    if (path === "/api/events") return events(req, server);
    if (path === "/api/enablebanking/callback") {
      const stateVal = q.get("state") ?? "",
        e = ebStateEntity(stateVal);
      if (!e) return new Response("Unknown authorization", { status: 400, headers: { "content-type": "text/plain; charset=utf-8" } });
      const r = await runSync(e, path, { state: stateVal, code: q.get("code"), error: q.get("error"), error_description: q.get("error_description") });
      if (r && "error" in r) return new Response(r.error, { status: 400, headers: { "content-type": "text/plain; charset=utf-8" } });
      return new Response(null, { status: 302, headers: { location: "/connections" } });
    }
    if (path === "/api/state") {
      try {
        return await state(await entity(q.get("e")));
      } catch (x) {
        if (!(x instanceof Reply)) throw x;
        const es = await books((b) => b.entities);
        return es[0] ? state(es[0].id) : json({ entities: [], setup: true });
      }
    }
    if (path === "/api/person") return json(await person());
    if (path === "/api/laws") {
      const jur = asJur(q.get("jurisdiction"));
      return json(await run(listLawSources({ primaryOnly: q.get("primary") === "1" || q.get("primary") === "true", ...(jur ? { jurisdiction: jur } : {}) })));
    }
    if (path === "/api/vault") return json({ status: await vault((v) => v.status) });
    if (path.startsWith("/api/fax/")) return faxApi(path, q, {}, true);
    if (path === "/api/assets") return json({ assets: await entityAssets(await entity(q.get("e"))) });
    if (path === "/api/ai/config") return json(publicAi(await run(loadAi)));
    if (path === "/api/tools") return json({ tools: paletteTools() });
    if (path === "/api/networth") {
      const { cur, from, to } = parseSpan(q, (t) => `${+t.slice(0, 4) - 1}${t.slice(4)}`);
      return json(await run(netWorth(cur, from, to)));
    }
    if (path === "/api/flow") {
      const { cur, from, to } = parseSpan(q, (t) => `${t.slice(0, 4)}-01-01`);
      return json(await run(combinedFlow(cur, from, to)));
    }
    if (path === "/api/fx") {
      const cs = (q.get("currencies") ?? "").split(",").filter(Boolean),
        from = q.get("from") ?? "",
        to = q.get("to") ?? "";
      if (!cs.every((c) => /^[A-Z]{3}$/.test(c)) || !isDate(from) || !isDate(to) || from > to) throw new Reply({ error: "bad request" }, 400);
      const t = await run(
        ratesFor(
          cs.flatMap((currency) => [
            { currency, date: from },
            { currency, date: to },
          ]),
        ),
      );
      return json({ rates: Object.fromEntries(cs.filter((c) => t[c]).map((c) => [c, t[c]])) });
    }
    if (path === "/api/transfers") {
      const e = await entity(q.get("e")),
        ref = q.get("ref"),
        w = Number(q.get("window")) || undefined;
      return json({ suggestions: await run(ref ? transferSearch(ref, w) : transferSuggestions(e, w ? { window: w } : {})) });
    }
    if (path === "/api/audit") {
      const e = await entity(q.get("e")),
        opt = (k: string) => q.get(k) || undefined;
      const day = (k: string) => {
        const v = opt(k);
        if (v && !/^\d{4}-\d{2}-\d{2}$/.test(v)) throw new Reply({ error: `bad ${k}` }, 400);
        return v;
      };
      const limit = Number.parseInt(q.get("limit") ?? "", 10);
      return json({
        entries: await books((b) =>
          b.audit(e, { kind: opt("kind"), target: opt("target"), from: day("from"), to: day("to"), limit: Number.isFinite(limit) ? limit : 200 }),
        ),
      });
    }
    if (path === "/api/zero-cpa-bundle") {
      const e = await entity(q.get("e")),
        year = parseYear(q.get("year"));
      const allEntities = await books((b) => b.entities);
      const states = await Promise.all(allEntities.map(async (ent) => ({ meta: ent, st: await books((b) => b.state(ent.id)) })));
      const pInfo = await person();
      const kindOf = (m: EntityMeta) => m.types?.[String(year)] ?? m.kind ?? "";
      const isIl = (m: EntityMeta) => /^(il|osek-)|^ltd$/.test(kindOf(m));
      const isUs = (m: EntityMeta) => /^(us|llc-)|^[cs]-corp$/.test(kindOf(m));
      const requested = states.find((x) => x.meta.id === e)!;
      const ilState = isIl(requested.meta) ? requested : states.find((x) => isIl(x.meta));
      const usState = isUs(requested.meta) ? requested : states.find((x) => isUs(x.meta));
      const toBundleEntity = (item: typeof requested, country: "il" | "us"): ZeroCpaEntityInput => {
        const rawType = kindOf(item.meta) || (country === "il" ? "osek-patur" : "llc-disregarded");
        const f5472 = (item.st.docs?.form5472 ?? {}) as Record<string, unknown>;
        return {
          id: item.meta.id,
          name: item.meta.name ?? item.meta.id,
          country,
          businessType: rawType === "il-osek-zair" ? "osek-zair" : rawType === "us-llc" ? "llc-disregarded" : rawType,
          currency: currencyOf(item.meta),
          ...(item.meta.formed ? { formedDate: item.meta.formed } : {}),
          dir: join(home, item.meta.id),
          txns: item.st.txns,
          profile: (item.st.profile ?? {}) as Record<string, unknown>,
          formOverrides: (item.st.form?.[year] ?? {}) as Record<string, string | null | undefined>,
          filingsSettings: readFilings(item.st.docs?.filings ?? null).settings,
          invoices: docArray(item.st.docs?.invoices) as never,
          customers: docArray(item.st.docs?.customers) as never,
          form5472: {
            manualEvents: docArray(f5472.manualEvents) as never,
            relatedParties: docArray(f5472.relatedParties) as never,
            nonmonetaryTransactions: docArray(f5472.nonmonetaryTransactions) as never,
          },
          filingReceipts: docArray<FilingReceipt>(item.st.docs?.filing_receipts),
        };
      };
      const fxDates = [...new Set([...(usState?.st.txns ?? []).filter((t) => t.date.startsWith(`${year}-`)).map((t) => t.date), `${year}-12-31`])];
      const fxUsdToIls = fxOf(fxDates.length ? await run(ratesFor(fxDates.map((date) => ({ currency: "USD", date })))) : {}, "ILS");
      const bundle = buildZeroCpaAuditBundle({
        taxYear: year,
        primaryEntityId: e,
        ...(ilState ? { ilEntity: toBundleEntity(ilState, "il") } : {}),
        ...(usState ? { usEntity: toBundleEntity(usState, "us") } : {}),
        personFacts: pInfo.person.facts,
        fxUsdToIls,
        generatedAt: q.get("generatedAt") || `${year + 1}-01-15T00:00:00.000Z`,
      });
      return new Response(new Uint8Array(bundle.zip), {
        headers: {
          "Content-Type": "application/zip",
          "Content-Disposition": `attachment; filename="${e}-zero-cpa-bundle-${year}.zip"`,
          "X-Bundle-SHA256": bundle.sha256,
        },
      });
    }
    if (path === "/api/close-pack") {
      const e = await entity(q.get("e")),
        year = parseYear(q.get("year"), false);
      const st = await books((b) => b.state(e)),
        fxRates = await books((b) => b.doc<Record<string, unknown>>("_app", "fx", {}));
      const booksMeta = (st.docs?.books as { basis?: string; startDate?: string } | undefined) ?? {};
      const basis = booksMeta.basis === "accrual" ? "accrual" : "cash";
      let exportTxns = st.txns;
      let supportingDocs: { invoices?: unknown[]; bills?: unknown[]; payroll?: unknown[]; customers?: unknown[]; vendors?: unknown[] } | undefined;
      if (basis === "accrual") {
        const [invoices, bills, payroll, customers, vendors] = [
          docArray(st.docs?.invoices),
          docArray(st.docs?.bills),
          docArray<PayrollRun>(st.docs?.payroll),
          docArray<{ id: string; name?: string }>(st.docs?.customers),
          docArray<{ id: string; name?: string }>(st.docs?.vendors),
        ];
        const custMap = new Map(customers.map((x) => [x.id, x.name ?? ""])),
          vendMap = new Map(vendors.map((x) => [x.id, x.name ?? ""]));
        const cats = chartOfAccounts(
          st.txns.map((t) => t.category),
          [],
          (st.docs?.coa as Coa | undefined) ?? {},
        )
          .filter((c) => !c.archived)
          .map((c) => c.id);
        exportTxns = accrualRows(
          st.txns,
          invoiceSources(invoices as Parameters<typeof invoiceSources>[0], (id) => (id ? (custMap.get(id) ?? "") : ""), { ledger: true }),
          [...billSources(bills as Parameters<typeof billSources>[0], (id) => (id ? (vendMap.get(id) ?? "") : "")), ...payrollSources(payroll)],
          {
            revenue: cats.find((c) => plOf(c) === "revenue") ?? "revenue:sales",
            expense: cats.find((c) => plOf(c) === "expense") ?? "expense:other",
            ...(booksMeta.startDate ? { from: booksMeta.startDate } : {}),
            currency: st.entity.currency ?? "USD",
          },
        );
        supportingDocs = { invoices, bills, payroll, customers, vendors };
      }
      const bytes = buildClosePackage({
        dir: join(home, e),
        entity: e,
        entityMeta: st.entity as unknown as Record<string, unknown>,
        year,
        basis,
        txns: exportTxns,
        cashTxns: st.txns,
        ...(supportingDocs ? { supportingDocs } : {}),
        splits: st.docs?.splits as SplitsDoc | undefined,
        checks: st.checks as StatementCheck[],
        formOverrides: (st.form?.[year] ?? {}) as Record<string, unknown>,
        fxRates,
        profile: st.profile ?? {},
        filingReceipts: docArray<FilingReceipt>(st.docs?.filing_receipts),
      });
      return new Response(new Uint8Array(bytes), {
        headers: { "Content-Type": "application/zip", "Content-Disposition": `attachment; filename="${e}-close-pack-${year}.zip"` },
      });
    }
    if (path === "/api/pack") {
      const e = await entity(q.get("e"));
      if (q.get("year") === null) throw new Reply({ error: "unknown entity" }, 404);
      const year = parseYear(q.get("year"), false),
        st = await books((b) => b.state(e));
      return sendFile(
        await buildPack({
          dir: join(home, e),
          entity: e,
          year,
          port: server.port!,
          checks: st.checks as StatementCheck[],
          ...(o.chrome ? { chrome: o.chrome } : {}),
        }),
      );
    }
    return path.startsWith("/files/") ? files(path) : staticFile(path);
  };

  const post = async (u: URL, req: Request, server: Bun.Server<unknown>) => {
    const q = u.searchParams,
      path = u.pathname,
      raw = new Uint8Array(await req.arrayBuffer());
    const body = () => parseJsonBody(raw);
    if (path === "/api/ai" || path.startsWith("/api/ai/")) return aiApi(path, req, server, raw.length ? body() : {});
    if (path.startsWith("/api/fax/")) return faxApi(path, q, raw.length ? body() : {});
    if (path.startsWith("/api/vault/")) return vaultApi(path, raw.length ? body() : {});
    if (path === "/api/tools/run") {
      const b = body(),
        e = await entity(typeof b.entity === "string" ? b.entity : null);
      return json({ ok: true, result: await run(runTool(String(b.name), b.args ?? {}, { entity: e, lang: langOf(b.lang), via: "palette", confirmed: true })) });
    }
    if (path === "/api/entity") {
      const { id = "", ...meta } = body();
      await books((b) => b.createEntity(String(id), meta as EntityMeta));
      return state(String(id));
    }
    if (path === "/api/laws/refresh") {
      const b = body(),
        jur = asJur(b.jurisdiction);
      const urls = Array.isArray(b.urls) ? b.urls.filter((x): x is string => typeof x === "string") : undefined;
      return json(
        await run(refreshLawSources({ primaryOnly: b.primaryOnly !== false, ...(jur ? { jurisdiction: jur } : {}), ...(urls?.length ? { urls } : {}) })),
      );
    }
    if (path === "/api/person") {
      const { residence, facts } = body();
      if (
        typeof residence !== "string" ||
        !/^[a-z]{2}$/.test(residence) ||
        !isObj(facts) ||
        !Object.values(facts).every((v) => ["string", "number", "boolean"].includes(typeof v))
      )
        return json({ error: "bad person" }, 400);
      await books((bs) => bs.putDoc("_app", "person", { residence, facts }));
      return json(await person());
    }
    const e = await entity(q.get("e")),
      dir = join(home, e);
    if (path === "/api/attach") {
      const txn = q.get("txn") ?? "",
        name = basename(q.get("name") ?? "");
      if (!/^[A-Za-z0-9-]+$/.test(txn) || !name || name === "." || name === "..") return json({ error: "bad attachment" }, 400);
      mkdirSync(join(dir, "attachments", txn), { recursive: true });
      writeFileSync(join(dir, "attachments", txn, name), raw);
      await publish({ entity: e, topics: ["docs"] });
      return state(e);
    }
    if (path === "/api/upload") {
      const name = basename(q.get("name") ?? "");
      let to = q.get("to") ?? "";
      if (!KINDS.includes(ext(name))) return json({ error: "only PDF, CSV or JSON" }, 400);
      if (to === "auto") to = (await looksLikeStatement(e, name, raw)) ? "inbox" : "proofs";
      const dest = to === "inbox" ? join(dir, "inbox") : join(dir, "proofs", String(parseYear(q.get("year"), false)));
      mkdirSync(dest, { recursive: true });
      writeFileSync(join(dest, name), raw);
      if (to !== "inbox") await publish({ entity: e, topics: ["docs"] });
      return state(e, { "X-OpenBooks-Filed": to === "inbox" ? "inbox" : "proofs" });
    }
    if (path === "/api/assets/import") {
      const name = basename(q.get("name") ?? "assets.csv"),
        fileExt = ext(name);
      if (fileExt && ![".xlsx", ".csv", ".txt"].includes(fileExt)) return json({ error: "only XLSX, CSV or TXT" }, 400);
      const entMeta = (await books((bs) => bs.entities)).find((x) => x.id === e)!;
      const parsed = parseAssetImport({ name, bytes: raw }, { defaultCurrency: currencyOf(entMeta) });
      if (!parsed.rows.length) return json({ error: "no asset rows found in file" }, 400);
      const merged = mergeImportedAssets(await entityAssets(e), parsed.rows);
      await books((bs) => bs.putDoc(e, "assets", merged.assets));
      return state(e, {
        "X-OpenBooks-Assets-Added": String(merged.added),
        "X-OpenBooks-Assets-Updated": String(merged.updated),
        "X-OpenBooks-Assets-Skipped": String(parsed.skipped),
      });
    }
    const b = body();
    if (path === "/api/csv-preview") {
      try {
        if (typeof b.text !== "string") throw new Error();
        return json(csvPreview(b.text, (b.profile ?? undefined) as Parameters<typeof csvPreview>[1]));
      } catch {
        return json({ error: "can't read that as CSV" }, 400);
      }
    }
    switch (path) {
      case "/api/category":
        if (!Array.isArray(b.ids)) throw new Reply({ error: "bad request" }, 400);
        await books((bs) => bs.classify(e, b.ids as string[], String(b.category), (b.rule as string) || undefined));
        break;
      case "/api/rules":
        if (!Array.isArray(b.rules) || !b.rules.every(isRuleInput)) throw new Reply({ error: "bad request" }, 400);
        await books((bs) => bs.setRules(e, b.rules as RuleInput[]));
        break;
      case "/api/form":
        await books((bs) =>
          Effect.gen(function* () {
            const form = yield* bs.doc<Record<string, Record<string, unknown>>>(e, "form", {}),
              y = (form[String(b.year)] ??= {});
            for (const [k, v] of Object.entries(b.values as Record<string, unknown>))
              if (v === null) delete y[k];
              else y[k] = v;
            yield* bs.putDoc(e, "form", form);
          }),
        );
        break;
      case "/api/profile":
        await books((bs) => Effect.flatMap(bs.doc(e, "profile", {}), (p) => bs.putDoc(e, "profile", { ...p, ...b })));
        break;
      case "/api/meta": {
        const allow = new Set(["name", "short", "flag", "currency", "formed", "disposed", "import", "types"]);
        await books((bs) => bs.setMeta(e, Object.fromEntries(Object.entries(b).filter(([k]) => allow.has(k)))));
        break;
      }
      case "/api/transfers": {
        const ref = (v: unknown) => (typeof v === "string" && /^[a-z0-9-]+\/[A-Za-z0-9-]+$/.test(v) ? v : null);
        const out = ref(b.out),
          inp = ref(b.in);
        if (!out || !inp || (b.as !== "confirmed" && b.as !== "rejected")) throw new Reply({ error: "bad request" }, 400);
        await run(decideTransferPair({ out, in: inp }, b.as));
        break;
      }
      case "/api/doc":
        if (typeof b.name !== "string" || !/^[a-z0-9-]+$/.test(b.name) || RESERVED.has(b.name)) return json({ error: "bad name" }, 400);
        await books((bs) => bs.putDoc(e, b.name as string, b.value ?? null));
        break;
      case "/api/assets": {
        const list = await entityAssets(e),
          rawId = trimmedStr(b.id) ?? "",
          prev = rawId ? list.find((x) => x.id === rawId) : undefined;
        const id = rawId || makeAssetId(new Set(list.map((x) => x.id)), typeof b.kind === "string" ? b.kind : "asset");
        let valuations: AssetValuation[] = Array.isArray(b.valuations) ? (b.valuations as AssetValuation[]) : prev ? [...prev.valuations] : [];
        if (typeof b.value === "number" && typeof b.date === "string") valuations = upsertValuation(valuations, { date: b.date, value: b.value });
        const provider = trimmedStr(b.provider),
          address = trimmedStr(b.address),
          chain = (b.chain === "btc" || b.chain === "eth" ? b.chain : undefined) as CryptoChain | undefined;
        const asset: AssetAccount = {
          id,
          kind: (typeof b.kind === "string" ? b.kind : (prev?.kind ?? "other")) as AssetKind,
          name: (typeof b.name === "string" ? b.name : (prev?.name ?? "")).trim(),
          ...(provider ? { provider } : {}),
          currency: (typeof b.currency === "string" ? b.currency : (prev?.currency ?? "ILS")).trim().toUpperCase(),
          valuations,
          ...(address ? { address } : {}),
          ...(chain ? { chain } : {}),
          ...(prev?.lastRefreshed && prev.address === address && prev.chain === chain ? { lastRefreshed: prev.lastRefreshed } : {}),
          ...(typeof b.stale === "boolean" ? { stale: b.stale } : prev?.stale && !Array.isArray(b.valuations) && b.value === undefined ? { stale: true } : {}),
        };
        await books((bs) => bs.putDoc(e, "assets", prev ? list.map((x) => (x.id === id ? asset : x)) : [...list, asset]));
        break;
      }
      case "/api/assets/delete": {
        const id = trimmedStr(b.id);
        if (!id) throw new Reply({ error: "asset id required" }, 400);
        const next = (await entityAssets(e)).filter((x) => x.id !== id);
        await books((bs) => bs.putDoc(e, "assets", next));
        break;
      }
      case "/api/assets/refresh": {
        const targetId = trimmedStr(b.id) ?? null,
          force = b.force === true,
          list = await entityAssets(e);
        let refreshed = 0,
          failed = 0;
        const next = await Promise.all(
          list.map(async (a) => {
            if ((targetId && a.id !== targetId) || a.kind !== "crypto" || !a.address || !a.chain) return a;
            const r = await crypto.refreshAsset(a, { force, convertFromUsd });
            if (r.ok) refreshed++;
            else failed++;
            return r.asset;
          }),
        );
        await books((bs) => bs.putDoc(e, "assets", next));
        return state(e, { "X-OpenBooks-Assets-Refreshed": String(refreshed), "X-OpenBooks-Assets-Failed": String(failed) });
      }
      case "/api/year": {
        const y = Math.trunc(Number(b.year));
        if (!Number.isFinite(y)) throw new Reply({ error: "bad request" }, 400);
        if (!(y >= 1990 && y <= 2100)) return json({ error: "bad year" }, 400);
        const d = join(dir, "proofs", String(y));
        if (b.remove) {
          if (existsSync(d) && !readdirSync(d).length) rmdirSync(d);
        } else mkdirSync(d, { recursive: true });
        await publish({ entity: e, topics: ["docs"] });
        break;
      }
      case "/api/taxtables":
        await books((bs) =>
          Effect.gen(function* () {
            const t = yield* bs.doc<Record<string, Record<string, unknown>>>("_app", "taxtables", {});
            (t[String(b.country)] ??= {})[String(b.year)] = b.table ?? null;
            yield* bs.putDoc("_app", "taxtables", t);
          }),
        );
        break;
      case "/api/print":
        if (typeof b.id !== "string") return json({ error: "bad request" }, 400);
        return json({ prints: await books((bs) => bs.recordPrint(e, b.id as string)) });
      case "/api/connect":
      case "/api/disconnect": {
        const r = await run(handle(e, path, b));
        if (r && "error" in r) return json(r, 400);
        await publish({ entity: e, topics: ["secrets", "statements"] });
        break;
      }
      case "/api/connect/reveal": {
        const provider = trimmedStr(b.provider);
        const passphrase = typeof b.passphrase === "string" ? b.passphrase : "";
        if (!provider) return json({ error: "provider required" }, 400);
        if (!passphrase) return json({ error: "passphrase required" }, 400);
        // Always re-verify the vault passphrase (409 if no vault passphrase is set, 401 if wrong).
        await vault((v) => v.unlock(passphrase));
        const rows = await run(ConnectionStore.use((s) => s.rows(e)));
        const row = Object.hasOwn(rows, provider) ? rows[provider] : undefined;
        if (!row) return json({ error: "connection not found" }, 404);
        const opened = await vault((v) => v.reveal(e, provider, row as Record<string, unknown>));
        const raw = isObj(opened.secret) ? opened.secret : {};
        const credentials: Record<string, string> = {};
        for (const [k, v] of Object.entries(raw)) if (typeof v === "string") credentials[k] = v;
        return json({ provider, credentials }, 200, { "Cache-Control": "no-store" });
      }
      case "/api/sync": {
        const r = await runSync(e, path, b, trimmedStr(b.provider));
        if (r && "error" in r) return json(r, 400);
        break;
      }
      default:
        return json({ error: "not found" }, 404);
    }
    return state(e);
  };

  /** upload to=auto: does a statement reader take this file? */
  const looksLikeStatement = async (e: string, name: string, bytes: Uint8Array) => {
    const tmp = mkdtempSync(join(tmpdir(), "openbooks-up-"));
    try {
      const p = join(tmp, name);
      writeFileSync(p, bytes);
      const text = ext(name) === ".pdf" ? new TextDecoder().decode(Bun.spawnSync(["pdftotext", "-layout", p, "-"]).stdout) : undefined;
      const [meta, profile, csvProfiles] = await books((b) =>
        Effect.all([Effect.map(b.entities, (es) => es.find((x) => x.id === e)!), b.doc(e, "profile", {}), b.doc(e, "csv-profiles", [])]),
      );
      read(text === undefined ? { name, bytes } : { name, bytes, text }, { meta, profile, csvProfiles, siblingPdfPeriods: () => [] });
      return true;
    } catch {
      return false;
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  };

  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: o.port,
    idleTimeout: 255, // the proof pack waits for Chrome
    async fetch(req, server) {
      const u = new URL(req.url),
        verdict = guardRequest(req.headers, { method: req.method, apiToken: o.apiToken });
      if (u.pathname === "/mcp") {
        if (!verdict.ok)
          return withSecurityHeaders(
            verdict.reason === "token"
              ? json({ jsonrpc: "2.0", id: null, error: { code: -32600, message: "Unauthorized: valid Bearer token required" } }, 401, {
                  "WWW-Authenticate": "Bearer",
                })
              : json({ jsonrpc: "2.0", id: null, error: { code: -32600, message: "Forbidden: MCP is only served to local clients" } }, 403),
          );
        return withSecurityHeaders(await mcp.fetch(req));
      }
      if (!verdict.ok)
        return withSecurityHeaders(
          verdict.reason === "token" ? json({ error: "unauthorized" }, 401, { "WWW-Authenticate": "Bearer" }) : json({ error: "forbidden" }, 403),
        );
      try {
        if (req.method === "GET" || req.method === "HEAD") return withSecurityHeaders(await get(u, req, server));
        if (req.method === "POST") return withSecurityHeaders(await post(u, req, server));
        return withSecurityHeaders(json({ error: "method not allowed" }, 501));
      } catch (x) {
        const err = x instanceof Error ? x : Cause.isCause(x) ? Cause.squash(x) : x;
        if (err instanceof Reply) return withSecurityHeaders(json(err.body, err.status));
        const tagged = err as { _tag?: string; message?: string; status?: number };
        const mapped = tagged?._tag ? TAG_ERRORS[tagged._tag] : undefined;
        if (mapped) return withSecurityHeaders(json({ error: mapped.message ?? tagged.message }, tagged.status ?? mapped.status));
        console.error(`${req.method} ${u.pathname}: ${(err as Error)?.name ?? "error"}`); // never the message: it could carry request data
        return withSecurityHeaders(json({ error: "internal error" }, 500));
      }
    },
  });

  const autoCfg = parseAutoSyncConfig(process.env, o.autosync);
  const autosync = autoCfg.enabled
    ? createAutoSync({
        lock: syncLock,
        maxAgeMs: autoCfg.maxAgeMs,
        checkEveryMs: autoCfg.checkEveryMs,
        isLocked: async () => (await vault((v) => v.status)) === "locked",
        list: async () => {
          const all: SyncCandidate[] = [];
          for (const ent of await books((b) => b.entities)) for (const c of await run(connectorStatus(ent.id))) all.push({ entity: ent.id, ...c });
          return all;
        },
        syncOne: async (e, provider) => {
          const exit = await rt.runPromiseExit(syncConnector(e, provider, { auto: true }).pipe(Effect.provideService(Actor, "sync")));
          if (Exit.isFailure(exit)) return;
          if (!("error" in exit.value)) await books((bs) => bs.ingest(e).pipe(Effect.provideService(Actor, "sync"))).catch(() => {});
          await publish({ entity: e, topics: ["secrets", "statements"] }).catch(() => {});
        },
      })
    : null;
  autosync?.start();

  return {
    server,
    url: `http://127.0.0.1:${server.port}`,
    port: server.port!,
    runtime: rt,
    async stop() {
      autosync?.stop();
      await server.stop(true);
      await mcp.close();
      await rt.dispose();
    },
  };
}
