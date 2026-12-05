// Bun.serve on 127.0.0.1: books.py's HTTP API with the same paths, JSON and status codes, plus /api/events (SSE) and /api/vault/*.
// /mcp is MCP Streamable HTTP over the tool registry; /api/ai* is the in-app AI (packages/tools), /api/tools* the ⌘K bar's tools.
import { existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, normalize, resolve, sep } from "node:path";
import {
  accrualRows,
  assetProblem,
  billSources,
  chartOfAccounts,
  convert,
  currencyOf,
  fxOf,
  readFilings,
  invoiceSources,
  makeAssetId,
  mergeImportedAssets,
  payrollSources,
  plOf,
  upsertValuation,
  type Coa,
  type PayrollRun,
} from "@openbooks/core";
import { csvPreview, ebStateEntity, handle, parseAssetImport, read, status as connectorStatus, sync as syncConnector } from "@openbooks/importers";
import {
  type AssetAccount,
  type AssetKind,
  type AssetValuation,
  type CryptoChain,
  type EntityMeta,
  isRuleInput,
  type RuleInput,
  type SplitsDoc,
  type StatementCheck,
} from "@openbooks/schema";
import { Cause, Effect, Exit, Fiber, type Layer, ManagedRuntime, Stream } from "effect";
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
  withBase,
  refreshLawSources,
  runTool,
  testAi,
  transferSearch,
  transferSuggestions,
} from "@openbooks/tools";
import { createAutoSync, parseAutoSyncConfig, SyncLock, type AutoSyncOverride, type SyncCandidate } from "./autosync.ts";
import { createCryptoService } from "./crypto.ts";
import { createOpportunitiesService } from "./opportunities.ts";
import {
  type FaxFormKind,
  type FaxProvider,
  type FilingReceipt,
  getPublicFaxConfig,
  listFaxReceipts,
  pollFaxStatus,
  saveFaxCredentials,
  sendFax,
} from "./fax.ts";
import { guardRequest, withSecurityHeaders } from "./guard.ts";
import { buildZeroCpaAuditBundle, type ZeroCpaEntityInput } from "./bundle.ts";
import { buildClosePackage, buildPack } from "./pack.ts";
import { Actor } from "@openbooks/storage";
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
const ext = (f: string) => (f.includes(".") ? f.slice(f.lastIndexOf(".")).toLowerCase() : "");
const json = (obj: unknown, status = 200, extraHeaders?: Record<string, string>) =>
  new Response(JSON.stringify(obj), { status, headers: { "Content-Type": "application/json", ...extraHeaders } });
const enc = new TextEncoder();
const isDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));

function decodePdfInput(raw: unknown): Uint8Array | null {
  if (raw instanceof Uint8Array) return raw;
  if (Array.isArray(raw) && raw.every((x) => typeof x === "number" && x >= 0 && x <= 255)) {
    return new Uint8Array(raw);
  }
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) return new Uint8Array(0);
    const b64 = trimmed.startsWith("data:") ? (trimmed.split(",")[1] ?? "") : trimmed;
    if (!/^[A-Za-z0-9+/_=\s-]+$/.test(b64)) return null;
    return new Uint8Array(Buffer.from(b64, "base64"));
  }
  return null;
}

/** Thrown inside handlers to answer with a JSON error (books.py send_json(..., code)). */
class Reply {
  constructor(
    readonly body: unknown,
    readonly status: number,
  ) {}
}

/** URL path → Blob for every file embedded under `dir/` (apps/server/build.ts embeds the web build as `web/**`). */
export function embeddedStatic(dir: string): Map<string, Blob> {
  const files = new Map<string, Blob>();
  for (const blob of Bun.embeddedFiles as (Blob & { name: string })[]) if (blob.name.startsWith(`${dir}/`)) files.set(blob.name.slice(dir.length), blob);
  return files;
}

export async function startServer(o: ServerOptions) {
  const home = resolve(o.home);
  const rt = ManagedRuntime.make(o.layer ?? defaultLayer({ home }));
  await rt.runPromise(Effect.void); // build the services now: inbox watchers and the data_version poll start with the server
  const run = <A, E>(eff: Effect.Effect<A, E, R>) => rt.runPromise(eff);
  const embedded = embeddedStatic("web");
  const appDir = resolve(o.appDir ?? join(import.meta.dir, "../../web/build"));

  const mcp = mcpHttpHandler((eff) => rt.runPromiseExit(eff));
  const books = <A, E>(f: (b: Books["Service"]) => Effect.Effect<A, E, R>) => run(Books.use(f));
  /**
   * "You" (docs/architecture.md § Country packs, person level): one doc(_app, "person") = { residence, facts }. Until it's saved,
   * GET derives it from every business's old per-entity `advisor` doc (+ profile discharge/serviceMonths); the first non-empty
   * answer per key wins, so nothing is lost. `saved: false` tells the app to store the merge once.
   */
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
  const vault = <A, E>(f: (v: Vault["Service"]) => Effect.Effect<A, E, R>) => run(Vault.use(f));
  const publish = (c: Parameters<Changes["Service"]["publish"]>[0]) => run(Changes.use((ch) => ch.publish(c)));
  const syncLock = new SyncLock();
  const crypto = createCryptoService();
  const opportunities = createOpportunitiesService({
    home: o.home,
    onUpdated: () => {
      void publish({ entity: null, topics: ["external"] }).catch(() => {});
    },
  });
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
  const state = async (e: string) => {
    const s = await books((b) => b.state(e));
    const connections = await run(connectorStatus(e));
    const txns = await run(withBase(s.txns, currencyOf(s.entity)));
    return json({ ...s, txns, connections });
  };
  /** books.py Entity(eid): a known id ([a-z0-9-]+, JSON-era folders migrate on the way) or KeyError → 404. */
  const entity = async (id: string | null) => {
    if (!id || !/^[a-z0-9-]+$/.test(id) || !(await books((b) => b.entities)).some((x) => x.id === id)) throw new Reply({ error: "unknown entity" }, 404);
    return id;
  };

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
    // SPA: unknown non-API paths get index.html (books.py answered 404; the SvelteKit fallback page needs this)
    const blob = file(p) ?? (p.startsWith("/api/") || p.startsWith("/files/") ? null : file("/index.html"));
    if (!blob) return new Response("not found", { status: 404 });
    // only the content-hashed files under _app/immutable may be cached: the page itself is always revalidated, so a rebuild shows on reload
    return p.startsWith("/_app/immutable/")
      ? new Response(blob, { headers: { "Cache-Control": "public, max-age=31536000, immutable" } })
      : new Response(blob, { headers: { "Cache-Control": "no-cache" } });
  };

  const sendFile = (path: string, ctype = "application/pdf") =>
    new Response(Bun.file(path), {
      headers: { "Content-Type": ctype, "Content-Disposition": `inline; filename*=UTF-8''${encodeURIComponent(basename(path))}` },
    });

  /** /files/<entity>/inbox/<name>, /files/<entity>/proofs/<year>/<name>, /files/<entity>/attachments/<txn>/<name> */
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
    const types: Record<string, string> = { ".csv": "text/csv; charset=utf-8", ".json": "application/json" };
    return sendFile(p, types[ext(p)] ?? "application/pdf");
  };

  const events = (req: Request, server: Bun.Server<unknown>) => {
    server.timeout(req, 0);
    let fiber: Fiber.Fiber<unknown, unknown> | undefined, ping: ReturnType<typeof setInterval> | undefined;
    const stream = new ReadableStream<Uint8Array>({
      start(c) {
        const send = (s: string) => {
          try {
            c.enqueue(enc.encode(s));
          } catch {
            /* closed */
          }
        };
        fiber = rt.runFork(
          Changes.use((ch) =>
            Effect.flatMap(ch.version, (v) => {
              send(`event: hello\ndata: ${JSON.stringify({ v })}\n\n`);
              return Stream.runForEach(ch.subscribe, (x) => Effect.sync(() => send(`event: change\ndata: ${JSON.stringify(x)}\n\n`)));
            }),
          ),
        );
        ping = setInterval(() => send(": ping\n\n"), 25_000);
      },
      cancel() {
        clearInterval(ping);
        if (fiber) rt.runFork(Fiber.interrupt(fiber));
      },
    });
    return new Response(stream, { headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-cache" } });
  };

  /** POST /api/ai: the agent loop as SSE (text/tool/confirm/tool_done/error/done); closing the stream interrupts it. */
  const aiStream = (req: Request, server: Bun.Server<unknown>, body: Record<string, unknown>) => {
    server.timeout(req, 0); // a write can wait minutes for Approve
    let fiber: Fiber.Fiber<unknown, unknown> | undefined;
    const stream = new ReadableStream<Uint8Array>({
      start(c) {
        const emit = (ev: unknown) => {
          try {
            c.enqueue(enc.encode(`data: ${JSON.stringify(ev)}\n\n`));
          } catch {
            /* closed */
          }
        };
        const close = Effect.sync(() => {
          try {
            c.close();
          } catch {
            /* closed */
          }
        });
        fiber = rt.runFork(ask(body, emit).pipe(Effect.ensuring(close)));
      },
      cancel() {
        if (fiber) rt.runFork(Fiber.interrupt(fiber));
      },
    });
    return new Response(stream, { headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-cache" } });
  };
  const aiApi = async (path: string, req: Request, server: Bun.Server<unknown>, body: Record<string, unknown>) => {
    const lang = langOf(body.lang);
    switch (path) {
      case "/api/ai":
        return aiStream(req, server, body);
      case "/api/ai/config":
        return json(await run(configureAi(body, lang)));
      case "/api/ai/test":
        return json(await run(testAi(lang))); // the saved settings: the UI saves first
      case "/api/ai/models":
        return json(await run(ollamaModels(body.base, lang)));
      case "/api/ai/confirm":
        return json({ ok: decide(String(body.id), body.approve === true) });
    }
    return json({ error: "not found" }, 404);
  };

  const vaultApi = async (path: string, body: Record<string, unknown>) => {
    const pass = (k: string) => {
      const v = body[k];
      if (typeof v !== "string" || !v) throw new Reply({ error: "passphrase required" }, 400);
      return v;
    };
    const exit = await rt.runPromiseExit(
      Vault.use((v): Effect.Effect<void, { _tag: string }> => {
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
      }),
    );
    if (Exit.isFailure(exit)) {
      const err = Cause.squash(exit.cause);
      if (err instanceof Reply) throw err;
      const tag = (err as { _tag?: string })._tag;
      if (tag === "VaultExists") return json({ error: "a vault passphrase is already set" }, 409);
      if (tag === "NoVault") return json({ error: "no vault passphrase is set" }, 409);
      if (tag === "WrongPassphrase") return json({ error: "wrong passphrase" }, 401);
      throw err;
    }
    return json({ status: await vault((v) => v.status) });
  };

  const faxApi = async (path: string, q: URLSearchParams, body: Record<string, unknown>) => {
    const e = await entity(q.get("e") ?? (typeof body.entity === "string" ? body.entity : null));
    if (path === "/api/fax/config") {
      const provider = typeof body.provider === "string" ? body.provider.trim() : "";
      if (provider !== "srfax" && provider !== "sinch") throw new Reply({ error: 'provider must be "srfax" or "sinch"' }, 400);
      if (!body.credentials || typeof body.credentials !== "object" || Array.isArray(body.credentials)) {
        throw new Reply({ error: "credentials object required" }, 400);
      }
      const summary = await run(saveFaxCredentials(e, provider, body.credentials as Record<string, unknown>));
      return json({ ok: true, config: summary });
    }
    if (path === "/api/fax/send") {
      const pdfBytes = decodePdfInput(body.pdfBase64 ?? body.pdf);
      if (!pdfBytes) throw new Reply({ error: "pdfBase64 (base64 PDF string) is required" }, 400);
      const receipt = await run(
        sendFax({
          entity: e,
          year: Number(body.year),
          form: String(body.form ?? "") as FaxFormKind,
          provider: String(body.provider ?? "") as FaxProvider,
          pdfBytes,
          recipient: typeof body.recipient === "string" ? body.recipient : undefined,
          allowCustomRecipient: body.allowCustomRecipient === true,
          confirm: body.confirm === true,
          credentials:
            body.credentials && typeof body.credentials === "object" && !Array.isArray(body.credentials)
              ? (body.credentials as Record<string, unknown>)
              : undefined,
          saveCredentials: body.saveCredentials !== false,
          fileName: typeof body.fileName === "string" ? body.fileName : undefined,
        }),
      );
      return json({ ok: true, receipt });
    }
    if (path === "/api/fax/status") {
      const id = String(body.id ?? body.receiptId ?? body.providerFaxId ?? q.get("id") ?? "").trim();
      if (!id) throw new Reply({ error: "receipt id required" }, 400);
      const receipt = await run(pollFaxStatus({ entity: e, id }));
      return json({ ok: true, receipt });
    }
    if (path === "/api/fax/receipts") {
      const rawYear = body.year ?? q.get("year");
      const year = rawYear !== undefined && rawYear !== null && rawYear !== "" ? Number(rawYear) : undefined;
      if (year !== undefined && (!Number.isInteger(year) || year < 1990 || year > 2100)) throw new Reply({ error: "bad year" }, 400);
      const receipts = await run(listFaxReceipts(e, year));
      return json({ entity: e, receipts });
    }
    return json({ error: "not found" }, 404);
  };

  const get = async (u: URL, req: Request, server: Bun.Server<unknown>) => {
    const q = u.searchParams,
      path = u.pathname;
    if (path === "/api/events") return events(req, server);
    if (path === "/api/enablebanking/callback") {
      // the bank sends the browser back here after the consent; the state (with its secret nonce) says which connection this is
      const state = q.get("state") ?? "",
        e = ebStateEntity(state);
      if (!e) return new Response("Unknown authorization", { status: 400, headers: { "content-type": "text/plain; charset=utf-8" } });
      const r = await syncLock.runSerialized(e, undefined, async () => {
        const res = await run(handle(e, path, { state, code: q.get("code"), error: q.get("error"), error_description: q.get("error_description") }));
        if (res && "error" in res) return res;
        await books((bs) => bs.ingest(e).pipe(Effect.provideService(Actor, "sync")));
        return res;
      });
      if (r && "error" in r) return new Response(r.error, { status: 400, headers: { "content-type": "text/plain; charset=utf-8" } });
      return new Response(null, { status: 302, headers: { location: "/connections" } });
    }
    if (path === "/api/state") {
      // unknown or missing ?e= opens the first business; none yet → the app shows setup
      try {
        return await state(await entity(q.get("e")));
      } catch (x) {
        if (!(x instanceof Reply)) throw x;
        const es = await books((b) => b.entities);
        return es[0] ? state(es[0].id) : json({ entities: [], setup: true });
      }
    }
    if (path === "/api/person") return json(await person());
    if (path === "/api/opportunities") return json(opportunities.getState());
    if (path === "/api/laws") {
      const jur = q.get("jurisdiction");
      const primaryOnly = q.get("primary") === "1" || q.get("primary") === "true";
      return json(
        await run(
          listLawSources({
            primaryOnly,
            ...(jur === "il" || jur === "us" || jur === "treaty" ? { jurisdiction: jur } : {}),
          }),
        ),
      );
    }
    if (path === "/api/vault") return json({ status: await vault((v) => v.status) });
    if (path === "/api/fax/receipts") {
      const e = await entity(q.get("e"));
      const rawYear = q.get("year");
      const year = rawYear !== null && rawYear !== "" ? Number.parseInt(rawYear, 10) : undefined;
      if (year !== undefined && (!Number.isInteger(year) || year < 1990 || year > 2100)) throw new Reply({ error: "bad year" }, 400);
      return json({ entity: e, receipts: await run(listFaxReceipts(e, year)) });
    }
    if (path === "/api/fax/status") {
      const e = await entity(q.get("e"));
      const id = (q.get("id") ?? q.get("receiptId") ?? "").trim();
      if (!id) throw new Reply({ error: "receipt id required" }, 400);
      return json({ ok: true, receipt: await run(pollFaxStatus({ entity: e, id })) });
    }
    if (path === "/api/fax/config") {
      const e = await entity(q.get("e"));
      return json(await run(getPublicFaxConfig(e)));
    }
    if (path === "/api/assets") {
      const e = await entity(q.get("e"));
      return json({ assets: await books((bs) => bs.doc<AssetAccount[]>(e, "assets", [])) });
    }
    if (path === "/api/ai/config") return json(publicAi(await run(loadAi)));
    if (path === "/api/tools") return json({ tools: paletteTools() });
    if (path === "/api/networth") {
      // ?currency=ILS&from=YYYY-MM-DD&to=YYYY-MM-DD: every entity's accounts, one converted balance a day (the net worth chart)
      const to = q.get("to") || new Date().toLocaleDateString("sv"),
        from = q.get("from") || `${+to.slice(0, 4) - 1}${to.slice(4)}`,
        cur = q.get("currency") || "ILS";
      if (!/^[A-Z]{3}$/.test(cur) || !isDate(from) || !isDate(to) || from > to || Date.parse(to) - Date.parse(from) > 3660 * 86400000)
        throw new Reply({ error: "bad request" }, 400);
      return json(await run(netWorth(cur, from, to)));
    }
    if (path === "/api/flow") {
      // ?currency=USD&from=YYYY-MM-DD&to=YYYY-MM-DD: all entities' real inflows/outflows converted at daily BoI rates
      const to = q.get("to") || new Date().toLocaleDateString("sv"),
        from = q.get("from") || `${to.slice(0, 4)}-01-01`,
        cur = q.get("currency") || "ILS";
      if (!/^[A-Z]{3}$/.test(cur) || !isDate(from) || !isDate(to) || from > to || Date.parse(to) - Date.parse(from) > 3660 * 86400000)
        throw new Reply({ error: "bad request" }, 400);
      return json(await run(combinedFlow(cur, from, to)));
    }
    if (path === "/api/fx") {
      // ?currencies=USD,EUR&from&to: Bank of Israel representative rates (ILS per unit), fetched once and cached in doc(_app, "fx")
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
      // ?e: likely transfers touching this business (any of your accounts, any business); &ref=entity/id: every possible other side of one row
      const e = await entity(q.get("e")),
        ref = q.get("ref"),
        w = Number(q.get("window")) || undefined;
      return json({ suggestions: await run(ref ? transferSearch(ref, w) : transferSuggestions(e, w ? { window: w } : {})) });
    }
    if (path === "/api/audit") {
      // ?e=&kind=&target=&from=YYYY-MM-DD&to=YYYY-MM-DD&limit=: the History view (read-only; nothing writes this table but the books)
      const e = await entity(q.get("e")),
        opt = (k: string) => q.get(k) || undefined,
        day = (k: string) => {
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
      const e = await entity(q.get("e"));
      const year = Number.parseInt(q.get("year") ?? "", 10);
      if (!Number.isInteger(year) || year < 1990 || year > 2100) throw new Reply({ error: "bad year" }, 400);
      const allEntities = await books((b) => b.entities);
      const states = await Promise.all(allEntities.map(async (ent) => ({ meta: ent, st: await books((b) => b.state(ent.id)) })));
      const pInfo = await person();

      const isIlKind = (m: EntityMeta) => {
        const t = m.types?.[String(year)] ?? m.kind ?? "";
        return t.startsWith("il") || t.startsWith("osek-") || t === "ltd";
      };
      const isUsKind = (m: EntityMeta) => {
        const t = m.types?.[String(year)] ?? m.kind ?? "";
        return t.startsWith("us") || t.startsWith("llc-") || t === "c-corp" || t === "s-corp";
      };

      const requested = states.find((x) => x.meta.id === e)!;
      const ilState = isIlKind(requested.meta) ? requested : states.find((x) => isIlKind(x.meta));
      const usState = isUsKind(requested.meta) ? requested : states.find((x) => isUsKind(x.meta));

      const toBundleEntity = (item: typeof requested, country: "il" | "us"): ZeroCpaEntityInput => {
        const rawType = item.meta.types?.[String(year)] ?? item.meta.kind ?? (country === "il" ? "osek-patur" : "llc-disregarded");
        const businessType = rawType === "il-osek-zair" ? "osek-zair" : rawType === "us-llc" ? "llc-disregarded" : rawType;
        const filingsDoc = readFilings(item.st.docs?.filings ?? null);
        const f5472Raw = (item.st.docs?.form5472 ?? {}) as Record<string, unknown>;
        return {
          id: item.meta.id,
          name: item.meta.name ?? item.meta.id,
          country,
          businessType,
          currency: currencyOf(item.meta),
          ...(item.meta.formed ? { formedDate: item.meta.formed } : {}),
          dir: join(home, item.meta.id),
          txns: item.st.txns,
          profile: (item.st.profile ?? {}) as Record<string, unknown>,
          formOverrides: (item.st.form?.[year] ?? {}) as Record<string, string | null | undefined>,
          filingsSettings: filingsDoc.settings,
          invoices: Array.isArray(item.st.docs?.invoices) ? (item.st.docs.invoices as never) : [],
          customers: Array.isArray(item.st.docs?.customers) ? (item.st.docs.customers as never) : [],
          form5472: {
            manualEvents: Array.isArray(f5472Raw.manualEvents) ? (f5472Raw.manualEvents as never) : [],
            relatedParties: Array.isArray(f5472Raw.relatedParties) ? (f5472Raw.relatedParties as never) : [],
            nonmonetaryTransactions: Array.isArray(f5472Raw.nonmonetaryTransactions) ? (f5472Raw.nonmonetaryTransactions as never) : [],
          },
          filingReceipts: Array.isArray(item.st.docs?.filing_receipts) ? (item.st.docs.filing_receipts as FilingReceipt[]) : [],
        };
      };

      const fxDates = [...new Set([...(usState?.st.txns ?? []).filter((t) => t.date.startsWith(`${year}-`)).map((t) => t.date), `${year}-12-31`])];
      const rateTable = fxDates.length ? await run(ratesFor(fxDates.map((date) => ({ currency: "USD", date })))) : {};
      const fxUsdToIls = fxOf(rateTable, "ILS");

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
      const e = await entity(q.get("e"));
      const year = Number.parseInt(q.get("year") ?? "", 10);
      if (!Number.isInteger(year)) throw new Reply({ error: "bad year" }, 400);
      const st = await books((b) => b.state(e));
      const fxRates = await books((b) => b.doc<Record<string, unknown>>("_app", "fx", {}));
      const filingReceipts = Array.isArray(st.docs?.filing_receipts) ? (st.docs.filing_receipts as FilingReceipt[]) : [];
      const booksMeta = (st.docs?.books as { basis?: string; startDate?: string } | undefined) ?? {};
      const basis = booksMeta.basis === "accrual" ? "accrual" : "cash";
      let exportTxns = st.txns;
      let supportingDocs: { invoices?: unknown[]; bills?: unknown[]; payroll?: unknown[]; customers?: unknown[]; vendors?: unknown[] } | undefined;
      if (basis === "accrual") {
        const invoices = Array.isArray(st.docs?.invoices) ? st.docs.invoices : [];
        const bills = Array.isArray(st.docs?.bills) ? st.docs.bills : [];
        const payroll = Array.isArray(st.docs?.payroll) ? (st.docs.payroll as PayrollRun[]) : [];
        const customers = Array.isArray(st.docs?.customers) ? (st.docs.customers as { id: string; name?: string }[]) : [];
        const vendors = Array.isArray(st.docs?.vendors) ? (st.docs.vendors as { id: string; name?: string }[]) : [];
        const custMap = new Map(customers.map((x) => [x.id, x.name ?? ""]));
        const vendMap = new Map(vendors.map((x) => [x.id, x.name ?? ""]));
        const coa = (st.docs?.coa as Coa | undefined) ?? {};
        const cats = chartOfAccounts(
          st.txns.map((t) => t.category),
          [],
          coa,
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
        filingReceipts,
      });
      return new Response(new Uint8Array(bytes), {
        headers: {
          "Content-Type": "application/zip",
          "Content-Disposition": `attachment; filename="${e}-close-pack-${year}.zip"`,
        },
      });
    }
    if (path === "/api/pack") {
      const e = await entity(q.get("e"));
      if (q.get("year") === null) throw new Reply({ error: "unknown entity" }, 404); // books.py: KeyError → this 404
      const year = Number.parseInt(q.get("year")!, 10);
      if (!Number.isInteger(year)) throw new Reply({ error: "bad year" }, 400);
      const st = await books((b) => b.state(e));
      const out = await buildPack({
        dir: join(home, e),
        entity: e,
        year,
        port: server.port!,
        checks: st.checks as StatementCheck[],
        ...(o.chrome ? { chrome: o.chrome } : {}),
      });
      return sendFile(out);
    }
    if (path.startsWith("/files/")) return files(path);
    return staticFile(path);
  };

  const post = async (u: URL, req: Request, server: Bun.Server<unknown>) => {
    const q = u.searchParams,
      path = u.pathname;
    const raw = new Uint8Array(await req.arrayBuffer());
    const body = () => {
      try {
        const b = JSON.parse(new TextDecoder().decode(raw));
        if (typeof b !== "object" || b === null) throw new Error();
        return b as Record<string, unknown>;
      } catch {
        throw new Reply({ error: "bad JSON" }, 400);
      }
    };
    if (path === "/api/ai" || path.startsWith("/api/ai/")) return aiApi(path, req, server, raw.length ? body() : {});
    if (path.startsWith("/api/fax/")) return faxApi(path, q, raw.length ? body() : {});
    if (path === "/api/tools/run") {
      // ⌘K: the click is the user's yes; the tool runs on the app's current business
      const b = body();
      const e = await entity(typeof b.entity === "string" ? b.entity : null);
      const r = await rt.runPromiseExit(runTool(String(b.name), b.args ?? {}, { entity: e, lang: langOf(b.lang), via: "palette", confirmed: true }));
      if (r._tag === "Success") return json({ ok: true, result: r.value });
      const f = Cause.squash(r.cause) as { _tag?: string; message?: string };
      if (f?._tag === "ToolError") return json({ error: f.message }, 400);
      throw f;
    }
    if (path.startsWith("/api/vault/")) return vaultApi(path, raw.length ? body() : {});
    if (path === "/api/entity") {
      // {id, name, short, kind, currency, flag}: add a business
      const { id = "", ...meta } = body();
      const exit = await rt.runPromiseExit(Books.use((b) => b.createEntity(String(id), meta as EntityMeta)));
      if (Exit.isFailure(exit)) {
        const err = Cause.squash(exit.cause) as { _tag?: string; message?: string };
        if (err._tag === "BadInput") return json({ error: err.message }, 400);
        throw err;
      }
      return state(String(id));
    }
    if (path === "/api/opportunities/ai-discover") {
      const b = body();
      const prompt = String(b.prompt ?? "").trim();
      if (!prompt) throw new Reply({ error: "prompt required" }, 400);
      let aiCfg: { provider?: string; model?: string; key?: string; url?: string } | null = null;
      try {
        aiCfg = (await run(loadAi)) as { provider?: string; model?: string; key?: string; url?: string } | null;
      } catch {
        aiCfg = null;
      }
      return json(await opportunities.aiDiscover(prompt, aiCfg));
    }
    if (path === "/api/opportunities/sync") {
      return json(await opportunities.syncNow());
    }
    if (path === "/api/opportunities/status") {
      const b = body();
      const id = String(b.id ?? "").trim();
      const st = String(b.status ?? "").trim();
      if (!id || !["new", "saved", "applied", "claimed", "dismissed"].includes(st)) {
        throw new Reply({ error: "invalid opportunity id or status" }, 400);
      }
      return json(opportunities.setStatus(id, st as "new" | "saved" | "applied" | "claimed" | "dismissed"));
    }
    if (path === "/api/opportunities/custom") {
      const b = body();
      const title = String(b.title ?? "").trim();
      const url = String(b.url ?? "").trim();
      const front = String(b.front ?? "global_perks").trim();
      if (!title || !url || !["ai_credits", "mercury_perks", "oss_freebies", "audio", "anatome", "queue", "global_perks", "compliance"].includes(front)) {
        throw new Reply({ error: "title, url, and valid front required" }, 400);
      }
      return json(
        opportunities.addCustom({
          front: front as "ai_credits" | "mercury_perks" | "oss_freebies" | "audio" | "anatome" | "queue" | "global_perks" | "compliance",
          kind: typeof b.kind === "string" ? (b.kind as any) : undefined,
          title,
          url,
          summary: typeof b.summary === "string" ? b.summary : undefined,
          valueLabel: typeof b.valueLabel === "string" ? b.valueLabel : undefined,
          numericValueUsd: typeof b.numericValueUsd === "number" ? b.numericValueUsd : undefined,
          sourceName: typeof b.sourceName === "string" ? b.sourceName : undefined,
          deadline: typeof b.deadline === "string" ? b.deadline : undefined,
          actionNote: typeof b.actionNote === "string" ? b.actionNote : undefined,
        }),
      );
    }
    if (path === "/api/opportunities/feeds") {
      const b = body();
      if (!b.id || !b.name || !b.url) throw new Reply({ error: "id, name, and url required" }, 400);
      return json(
        opportunities.upsertFeed({
          id: String(b.id),
          name: String(b.name),
          front: String(b.front ?? "global_perks") as any,
          kind: String(b.kind ?? "live_feed") as any,
          url: String(b.url),
          format: String(b.format ?? "rss") as any,
          enabled: b.enabled !== false,
          maxItems: Number(b.maxItems ?? 6) || 6,
          defaultValueLabel: String(b.defaultValueLabel ?? "Live Deal"),
        }),
      );
    }
    if (path === "/api/laws/refresh") {
      const b = body();
      const jur = b.jurisdiction;
      const urls = Array.isArray(b.urls) ? b.urls.filter((u): u is string => typeof u === "string") : undefined;
      return json(
        await run(
          refreshLawSources({
            primaryOnly: b.primaryOnly !== false,
            ...(jur === "il" || jur === "us" || jur === "treaty" ? { jurisdiction: jur } : {}),
            ...(urls?.length ? { urls } : {}),
          }),
        ),
      );
    }
    if (path === "/api/person") {
      // {residence, facts}: replaces doc(_app, "person"); facts are flat answers (string | number | boolean)
      const { residence, facts } = body();
      const ok = (v: unknown) => ["string", "number", "boolean"].includes(typeof v);
      if (
        typeof residence !== "string" ||
        !/^[a-z]{2}$/.test(residence) ||
        typeof facts !== "object" ||
        !facts ||
        Array.isArray(facts) ||
        !Object.values(facts).every(ok)
      )
        return json({ error: "bad person" }, 400);
      await books((bs) => bs.putDoc("_app", "person", { residence, facts }));
      return json(await person());
    }
    const e = await entity(q.get("e"));
    const dir = join(home, e);
    if (path === "/api/attach") {
      // raw file body; ?txn=<id>&name=<file>: a receipt or invoice for one transaction
      const txn = q.get("txn") ?? "",
        name = basename(q.get("name") ?? "");
      if (!/^[A-Za-z0-9-]+$/.test(txn) || !name || name === "." || name === "..") return json({ error: "bad attachment" }, 400);
      mkdirSync(join(dir, "attachments", txn), { recursive: true });
      writeFileSync(join(dir, "attachments", txn, name), raw);
      await publish({ entity: e, topics: ["docs"] });
      return state(e);
    }
    if (path === "/api/upload") {
      // raw file body; ?e=il&to=auto|inbox|proofs&year=2025&name=...
      const name = basename(q.get("name") ?? "");
      let to = q.get("to") ?? "";
      if (!KINDS.includes(ext(name))) return json({ error: "only PDF, CSV or JSON" }, 400);
      if (to === "auto") to = (await looksLikeStatement(e, name, raw)) ? "inbox" : "proofs"; // statements go to the books, anything else is a proof
      let dest = join(dir, "inbox");
      if (to !== "inbox") {
        const y = Number.parseInt(q.get("year") ?? "", 10);
        if (!Number.isInteger(y)) return json({ error: "bad year" }, 400);
        dest = join(dir, "proofs", String(y));
      }
      mkdirSync(dest, { recursive: true });
      writeFileSync(join(dest, name), raw);
      if (to !== "inbox") await publish({ entity: e, topics: ["docs"] }); // inbox: the ingest in state() publishes
      const res = await state(e);
      res.headers.set("X-OpenBooks-Filed", to === "inbox" ? "inbox" : "proofs"); // the app warns when a CSV or JSON wasn't taken as a statement
      return res;
    }
    if (path === "/api/assets/import") {
      // raw file body; ?e=il&name=har-hakesef.xlsx|.csv: import Har HaKesef / Mislaka or generic asset CSV into doc("assets")
      const name = basename(q.get("name") ?? "assets.csv");
      const fileExt = ext(name);
      if (fileExt && ![".xlsx", ".csv", ".txt"].includes(fileExt)) return json({ error: "only XLSX, CSV or TXT" }, 400);
      const entMeta = (await books((bs) => bs.entities)).find((x) => x.id === e)!;
      const parsed = parseAssetImport({ name, bytes: raw }, { defaultCurrency: currencyOf(entMeta) });
      if (!parsed.rows.length) return json({ error: "no asset rows found in file" }, 400);
      const existing = await books((bs) => bs.doc<AssetAccount[]>(e, "assets", []));
      const merged = mergeImportedAssets(Array.isArray(existing) ? existing : [], parsed.rows);
      await books((bs) => bs.putDoc(e, "assets", merged.assets));
      const res = await state(e);
      res.headers.set("X-OpenBooks-Assets-Added", String(merged.added));
      res.headers.set("X-OpenBooks-Assets-Updated", String(merged.updated));
      res.headers.set("X-OpenBooks-Assets-Skipped", String(parsed.skipped));
      return res;
    }
    const b = body();
    if (path === "/api/csv-preview") {
      // {text, profile?}: column mapping for "Import a CSV from any bank"
      try {
        if (typeof b.text !== "string") throw new Error();
        return json(csvPreview(b.text, (b.profile ?? undefined) as Parameters<typeof csvPreview>[1]));
      } catch {
        return json({ error: "can't read that as CSV" }, 400);
      }
    }
    switch (path) {
      case "/api/category": {
        // {ids, category, rule?}
        const ids = b.ids as string[],
          category = String(b.category);
        if (!Array.isArray(ids)) throw new Reply({ error: "bad request" }, 400);
        await books((bs) => bs.classify(e, ids, category, (b.rule as string) || undefined));
        break;
      }
      case "/api/rules":
        // [match, account] tuples and/or { when, then } rules; anything else is a bad request (cleanRules assumes the shapes)
        if (!Array.isArray(b.rules) || !b.rules.every(isRuleInput)) throw new Reply({ error: "bad request" }, 400);
        await books((bs) => bs.setRules(e, b.rules as RuleInput[]));
        break;
      case "/api/form": {
        // {year, values: {key: value|null}}
        const values = b.values as Record<string, unknown>;
        await books((bs) =>
          Effect.gen(function* () {
            const form = yield* bs.doc<Record<string, Record<string, unknown>>>(e, "form", {});
            const y = (form[String(b.year)] ??= {});
            for (const [k, v] of Object.entries(values))
              if (v === null) delete y[k];
              else y[k] = v;
            yield* bs.putDoc(e, "form", form);
          }),
        );
        break;
      }
      case "/api/profile":
        await books((bs) => Effect.flatMap(bs.doc(e, "profile", {}), (p) => bs.putDoc(e, "profile", { ...p, ...b })));
        break;
      case "/api/meta": {
        // {name?, short?, flag?, currency?, formed?, disposed?, import?, types?: {year: business type}}: rename or change structure
        const patch = Object.fromEntries(
          Object.entries(b).filter(([k]) => ["name", "short", "flag", "currency", "formed", "disposed", "import", "types"].includes(k)),
        );
        await books((bs) => bs.setMeta(e, patch));
        break;
      }
      case "/api/transfers": {
        // {out, in: "entity/txn id", as: "confirmed" | "rejected"}: decide a pair (confirming files both sides)
        const ref = (v: unknown) => (typeof v === "string" && /^[a-z0-9-]+\/[A-Za-z0-9-]+$/.test(v) ? v : null);
        const pair = { out: ref(b.out), in: ref(b.in) };
        if (!pair.out || !pair.in || (b.as !== "confirmed" && b.as !== "rejected")) throw new Reply({ error: "bad request" }, 400);
        await run(decideTransferPair({ out: pair.out, in: pair.in }, b.as));
        break;
      }
      case "/api/doc": {
        // {name, value|null}: invoices, journal, customers, planner, ...
        const name = b.name;
        if (typeof name !== "string" || !/^[a-z0-9-]+$/.test(name) || RESERVED.has(name)) return json({ error: "bad name" }, 400);
        await books((bs) => bs.putDoc(e, name, b.value ?? null));
        break;
      }
      case "/api/assets": {
        // Add or update one asset account in doc("assets")
        const existing = await books((bs) => bs.doc<AssetAccount[]>(e, "assets", []));
        const list = Array.isArray(existing) ? existing : [];
        const rawId = typeof b.id === "string" && b.id.trim() ? b.id.trim() : "";
        const prev = rawId ? list.find((x) => x.id === rawId) : undefined;
        const id = rawId || makeAssetId(new Set(list.map((x) => x.id)), typeof b.kind === "string" ? b.kind : "asset");
        let valuations: AssetValuation[] = Array.isArray(b.valuations) ? (b.valuations as AssetValuation[]) : prev ? [...prev.valuations] : [];
        if (typeof b.value === "number" && typeof b.date === "string") {
          valuations = upsertValuation(valuations, { date: b.date, value: b.value });
        }
        const provider = typeof b.provider === "string" && b.provider.trim() ? b.provider.trim() : undefined;
        const address = typeof b.address === "string" && b.address.trim() ? b.address.trim() : undefined;
        const chain = (b.chain === "btc" || b.chain === "eth" ? b.chain : undefined) as CryptoChain | undefined;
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
        if (assetProblem(asset)) {
          // Delegate to putDoc so guard.ts returns the exact BadInput message
          await books((bs) => bs.putDoc(e, "assets", prev ? list.map((x) => (x.id === id ? asset : x)) : [...list, asset]));
          break;
        }
        const next = prev ? list.map((x) => (x.id === id ? asset : x)) : [...list, asset];
        await books((bs) => bs.putDoc(e, "assets", next));
        break;
      }
      case "/api/assets/delete": {
        const id = typeof b.id === "string" ? b.id.trim() : "";
        if (!id) throw new Reply({ error: "asset id required" }, 400);
        const existing = await books((bs) => bs.doc<AssetAccount[]>(e, "assets", []));
        const list = Array.isArray(existing) ? existing : [];
        const next = list.filter((x) => x.id !== id);
        await books((bs) => bs.putDoc(e, "assets", next));
        break;
      }
      case "/api/assets/refresh": {
        const targetId = typeof b.id === "string" && b.id.trim() ? b.id.trim() : null;
        const force = b.force === true;
        const existing = await books((bs) => bs.doc<AssetAccount[]>(e, "assets", []));
        const list = Array.isArray(existing) ? existing : [];
        let refreshed = 0;
        let failed = 0;
        const next = await Promise.all(
          list.map(async (a) => {
            if (targetId && a.id !== targetId) return a;
            if (a.kind !== "crypto" || !a.address || !a.chain) return a;
            const r = await crypto.refreshAsset(a, { force, convertFromUsd });
            if (r.ok) refreshed++;
            else failed++;
            return r.asset;
          }),
        );
        await books((bs) => bs.putDoc(e, "assets", next));
        const res = await state(e);
        res.headers.set("X-OpenBooks-Assets-Refreshed", String(refreshed));
        res.headers.set("X-OpenBooks-Assets-Failed", String(failed));
        return res;
      }
      case "/api/year": {
        // {year, remove?}: a tax year exists once it has a documents folder (or transactions)
        const y = Math.trunc(Number(b.year));
        if (!Number.isFinite(y)) throw new Reply({ error: "bad request" }, 400);
        const d = join(dir, "proofs", String(y));
        if (!(y >= 1990 && y <= 2100)) return json({ error: "bad year" }, 400);
        if (b.remove) {
          if (existsSync(d) && !readdirSync(d).length) rmdirSync(d);
        } else mkdirSync(d, { recursive: true });
        await publish({ entity: e, topics: ["docs"] });
        break;
      }
      case "/api/taxtables": {
        // {country, year, table|null}: books.py rewrote taxtables.json; here the edit is an override in doc(_app, "taxtables")
        const country = String(b.country),
          year = String(b.year);
        await books((bs) =>
          Effect.gen(function* () {
            const t = yield* bs.doc<Record<string, Record<string, unknown>>>("_app", "taxtables", {});
            (t[country] ??= {})[year] = b.table ?? null;
            yield* bs.putDoc("_app", "taxtables", t);
          }),
        );
        break;
      }
      case "/api/print": {
        // {id}: an issued document is being printed; answers how many times it has been (1 = this is the original, more = a copy)
        if (typeof b.id !== "string") return json({ error: "bad request" }, 400);
        return json({ prints: await books((bs) => bs.recordPrint(e, b.id as string)) });
      }
      case "/api/connect":
      case "/api/disconnect": {
        // a locked vault fails VaultLocked → 423 (below); secrets never leave the connector
        const r = await run(handle(e, path, b));
        if (r && "error" in r) return json(r, 400);
        await publish({ entity: e, topics: ["secrets", "statements"] });
        break;
      }
      case "/api/sync": {
        // what a sync brings in is the sync's doing in the audit log: the connector's writes and the ingest that follows
        const p = typeof b.provider === "string" ? b.provider.trim() : "";
        const r = await syncLock.runSerialized(e, p || undefined, async () => {
          const res = await run(handle(e, path, b).pipe(Effect.provideService(Actor, "sync")));
          if (res && "error" in res) return res;
          await books((bs) => bs.ingest(e).pipe(Effect.provideService(Actor, "sync")));
          return res;
        });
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
      const u = new URL(req.url);
      const verdict = guardRequest(req.headers, { method: req.method, apiToken: o.apiToken });
      if (u.pathname === "/mcp") {
        // books.py → mcp_server.http: another site (Origin / Sec-Fetch-Site) or a DNS-rebound name (Host) gets a JSON-RPC 403
        if (!verdict.ok) {
          if (verdict.reason === "token") {
            return withSecurityHeaders(
              json({ jsonrpc: "2.0", id: null, error: { code: -32600, message: "Unauthorized: valid Bearer token required" } }, 401, {
                "WWW-Authenticate": "Bearer",
              }),
            );
          }
          return withSecurityHeaders(
            json({ jsonrpc: "2.0", id: null, error: { code: -32600, message: "Forbidden: MCP is only served to local clients" } }, 403),
          );
        }
        return withSecurityHeaders(await mcp.fetch(req));
      }
      if (!verdict.ok) {
        if (verdict.reason === "token") {
          return withSecurityHeaders(json({ error: "unauthorized" }, 401, { "WWW-Authenticate": "Bearer" }));
        }
        return withSecurityHeaders(json({ error: "forbidden" }, 403));
      }
      try {
        if (req.method === "GET" || req.method === "HEAD") return withSecurityHeaders(await get(u, req, server));
        if (req.method === "POST") return withSecurityHeaders(await post(u, req, server));
        return withSecurityHeaders(json({ error: "method not allowed" }, 501));
      } catch (x) {
        if (x instanceof Reply) return withSecurityHeaders(json(x.body, x.status));
        const err = x instanceof Error ? x : Cause.isCause(x) ? Cause.squash(x) : x;
        if (err instanceof Reply) return withSecurityHeaders(json(err.body, err.status));
        const tag = (err as { _tag?: string })?._tag;
        if (tag === "VaultLocked") return withSecurityHeaders(json({ error: "unlock OpenBooks in the app first" }, 423));
        if (tag === "FaxError") {
          const fe = err as { message: string; status?: number };
          return withSecurityHeaders(json({ error: fe.message }, fe.status ?? 400));
        }
        if (tag === "AIError") return withSecurityHeaders(json({ error: (err as Error).message }, 400));
        if (tag === "UnknownEntity") return withSecurityHeaders(json({ error: "unknown entity" }, 404));
        if (tag === "ClosedPeriod") return withSecurityHeaders(json({ error: (err as Error).message }, 409)); // the books' close date refuses the write
        if (tag === "BadInput") return withSecurityHeaders(json({ error: (err as Error).message }, 400)); // a doc that breaks its own rules (unbalanced journal entry, split that doesn't add up…)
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
          const es = await books((b) => b.entities);
          const all: SyncCandidate[] = [];
          for (const ent of es) {
            const conns = await run(connectorStatus(ent.id));
            for (const c of conns) all.push({ entity: ent.id, ...c });
          }
          return all;
        },
        syncOne: async (e, provider) => {
          const exit = await rt.runPromiseExit(syncConnector(e, provider, { auto: true }).pipe(Effect.provideService(Actor, "sync")));
          if (Exit.isFailure(exit)) return;
          if (!("error" in exit.value)) {
            await books((bs) => bs.ingest(e).pipe(Effect.provideService(Actor, "sync"))).catch(() => {});
          }
          await publish({ entity: e, topics: ["secrets", "statements"] }).catch(() => {});
        },
      })
    : null;
  autosync?.start();
  opportunities.startDailyScheduler();

  return {
    server,
    url: `http://127.0.0.1:${server.port}`,
    port: server.port!,
    runtime: rt,
    /** stop serving and release the services (closes books.db) */
    async stop() {
      autosync?.stop();
      opportunities.stopDailyScheduler();
      await server.stop(true);
      await mcp.close();
      await rt.dispose(); // interrupts the watchers and the poll, closes books.db
    },
  };
}
