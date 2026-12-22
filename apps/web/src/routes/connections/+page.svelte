<script lang="ts">
  // Bank connections: pull transactions straight from the bank into inbox/ (connectors), or map any bank's CSV once.
  // Secrets never reach the browser: the state only says whether a connection works. Login fields are type=password where
  // secret, autocomplete off, never pre-filled, and cleared right after the request. A locked vault answers 423: the unlock
  // prompt (lib/vault) opens and the request is resent.
  import { S, ent, load, toast, saveDoc, upload, doc } from "#lib/stores/books.svelte.ts";
  import { api, ApiError, type AllConnection, type Connection, type Entity, type MercuryCategoriesResponse } from "#lib/api.ts";
  import { t, locale, bidi } from "#lib/i18n.svelte.ts";
  import { V, ask, refresh } from "#lib/vault/vault.svelte.ts";
  import { Badge, Button, Card, Checkbox, Dialog, EmptyState, Field, Icon, Input, PageHeader, Search, Segmented, Select } from "#lib/ui/index.ts";
  import type { Tone } from "#lib/ui/index.ts";
  import FilePick from "../documents/FilePick.svelte";
  import AssetsSection from "./AssetsSection.svelte";
  import {
    PROVIDERS,
    GROUPS,
    defaultEntityForProvider,
    providerIcon,
    providerName,
    providerWhatKey,
    formatPhoneInput,
    normalizePhone,
    readText,
    guess,
    toProfile,
    canSave,
    type Mapping,
  } from "./providers.ts";
  import { onMount } from "svelte";

  const STALE_MS = 24 * 60 * 60 * 1000;
  let nowMs = $state(Date.now());
  let openHistory = $state<Record<string, boolean>>({});
  let reconnectKey = $state<string | null>(null);
  let reconnectEntity = $state<string | null>(null);
  let assignEntity = $state("");
  let allSupported = $state(true);
  let loadedEntities = $state<Entity[]>([]);
  let loadedConns = $state<AllConnection[]>([]);
  let moveTarget = $state<Record<string, string>>({});
  let movingKey = $state<string | null>(null);
  let allReq = 0;

  const connKey = (c: { entity: string; provider: string }) => `${c.entity}:${c.provider}`;

  async function loadAll() {
    if (!allSupported) return;
    const seq = ++allReq;
    try {
      const r = await api.allConnections();
      if (seq !== allReq) return;
      loadedEntities = r.entities;
      loadedConns = r.connections;
    } catch (x) {
      if (seq !== allReq) return;
      if (x instanceof ApiError && x.status === 404) {
        allSupported = false;
      }
    }
  }

  onMount(() => {
    void refresh();
    void loadAll();
    if (location.hash === "#csv") choose("csv"); // the "map columns" link after a CSV wasn't recognised on drop
    // poll-ok: update relative sync timestamps in the UI
    const tick = setInterval(() => (nowMs = Date.now()), 60_000);
    return () => clearInterval(tick);
  });

  $effect(() => {
    void S.rev;
    nowMs = Date.now();
    void loadAll();
  });

  const allEntities = $derived<Entity[]>(allSupported && loadedEntities.length ? loadedEntities : (S.data?.entities ?? []));
  const entityById = $derived(new Map(allEntities.map((x) => [x.id, x])));
  const entityLabel = (x: Entity) => `${x.flag ? `${x.flag} ` : ""}${bidi(x.name ?? x.id)}`;
  const entityOpts = $derived(allEntities.map((x) => ({ value: x.id, label: entityLabel(x) })));
  const conns = $derived<AllConnection[]>(
    allSupported && loadedEntities.length
      ? loadedConns
      : (S.data?.connections ?? []).map((c) => ({
          ...c,
          entity: S.e,
          entityName: ent().name ?? S.e,
          entityFlag: ent().flag ?? "",
        })),
  );
  const what = (k: string) => {
    const key = providerWhatKey(k);
    return key ? t(key) : "";
  };
  const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString(locale(), { dateStyle: "medium", timeStyle: "short" }) : t("common.never"));
  const relativeSync = (iso: string | null, now: number) => {
    if (!iso) return t("sync.never");
    const ts = Date.parse(iso);
    if (!Number.isFinite(ts)) return t("sync.never");
    const diff = Math.max(0, now - ts);
    if (diff < 60_000) return t("sync.justNow");
    if (diff < 3_600_000) return t("sync.minsAgo", { n: Math.floor(diff / 60_000) });
    if (diff < 86_400_000) return t("sync.hoursAgo", { n: Math.floor(diff / 3_600_000) });
    return t("sync.daysAgo", { n: Math.floor(diff / 86_400_000) });
  };
  const isStale = (c: Connection, now: number) => {
    if (!c.connected || c.pending || c.needsYou) return false;
    if (!c.lastSync) return true;
    const ts = Date.parse(c.lastSync);
    return !Number.isFinite(ts) || now - ts > STALE_MS;
  };
  const pill = (c: Connection, now: number): [string, Tone] =>
    c.needsYou
      ? [t("sync.needsYou"), "warn"]
      : c.connected
        ? c.lastError
          ? [t("connections.pill.failed"), "bad"]
          : isStale(c, now)
            ? [t("sync.stale"), "warn"]
            : [t("connections.pill.connected"), "good"]
        : c.pending
          ? [t(c.authUrl ? "banks.pill.auth" : c.linkToken ? "connections.pill.plaid" : "connections.pill.waiting"), "warn"]
          : [t("connections.pill.notConnected"), "neutral"];
  // Enable Banking consent: shown with its end date, flagged in the last 14 days
  const daysLeft = (iso?: string) => (iso ? Math.ceil((Date.parse(iso) - nowMs) / 864e5) : null);
  const toggleHistory = (key: string) => (openHistory = { ...openHistory, [key]: !openHistory[key] });

  // ---------- requests: each answers with the new state ----------
  async function post(path: "/api/connect" | "/api/sync" | "/api/disconnect", body: unknown, entityId = S.e) {
    S.busy = true;
    try {
      const d = await api.post(path, body, entityId);
      if (entityId === S.e) S.data = d;
      await loadAll();
      return true;
    } catch (x) {
      toast(String((x as Error).message || x));
      await Promise.all([load(), loadAll()]); // a failed sync still records lastError server-side
      return false;
    } finally {
      S.busy = false;
    }
  }
  const sync = async (c?: AllConnection) => {
    if (c) return post("/api/sync", { provider: c.provider }, c.entity);
    const entities = [...new Set(conns.filter((x) => x.connected).map((x) => x.entity))];
    for (const e of entities) await post("/api/sync", {}, e);
  };
  async function setEntityMeta(entityId: string, patch: Record<string, unknown>) {
    try {
      const d = await api.post("/api/meta", patch, entityId);
      if (entityId === S.e) S.data = d;
      await loadAll();
    } catch (x) {
      toast(String((x as Error).message || x));
    }
  }
  async function moveConn(c: AllConnection) {
    const k = connKey(c);
    const to = moveTarget[k] ?? c.entity;
    if (!to || to === c.entity || movingKey) return;
    if (V.status === "locked" && !(await ask())) return;
    movingKey = k;
    try {
      const execMove = () => api.moveConnection({ from: c.entity, to, provider: c.provider });
      try {
        await execMove();
      } catch (x) {
        if (x instanceof ApiError && x.status === 423) {
          toast(t("connections.moveNeedUnlock"));
          if (!(await ask())) return;
          await execMove();
        } else {
          throw x;
        }
      }
      const dest = entityById.get(to);
      toast(t("connections.moved", { name: bidi(providerName(c.provider)), flag: dest?.flag ?? "", entity: bidi(dest?.name ?? to) }));
      const nextTargets = { ...moveTarget };
      delete nextTargets[k];
      moveTarget = nextTargets;
      await Promise.all([loadAll(), load()]);
    } catch (x) {
      toast(String((x as Error).message || x));
    } finally {
      movingKey = null;
    }
  }

  // ---------- picker + login form ----------
  let q = $state(""),
    pick = $state<string | null>(null),
    f = $state<Record<string, string>>({}),
    otp = $state<Record<string, string>>({});
  const match = (k: string, name: string) => !q.trim() || `${name} ${k}`.toLowerCase().includes(q.trim().toLowerCase());
  const groups = $derived(
    GROUPS.map(([g, label]) => ({ g, label: t(label), items: Object.entries(PROVIDERS).filter(([k, P]) => P.group === g && match(k, P.name)) })).filter((g) => g.items.length),
  );
  const csvMatch = $derived(!q.trim() || `csv import any bank other file ${t("connections.csvSearch")} ${t("connections.csvTitle")}`.toLowerCase().includes(q.trim().toLowerCase()));
  const P = $derived(pick && pick !== "csv" ? PROVIDERS[pick] : null);
  const phoneError = (raw: string) => (raw.trim() && !normalizePhone(raw) ? t("connections.phoneInvalid") : null);
  const phoneHint = (raw: string) => {
    const n = normalizePhone(raw);
    return n ? t("connections.phoneFormatted", { number: n }) : undefined;
  };
  const ready = $derived(
    !!P && P.fields.every((x) => {
      const v = String(f[x.key] ?? "").trim();
      return v && (x.type !== "tel" || Boolean(normalizePhone(v)));
    }),
  );
  let pane = $state<HTMLElement>();
  function choose(k: string | null, forReconnect: string | null = null, forEntity: string | null = null) {
    reconnectKey = forReconnect;
    reconnectEntity = forEntity;
    pick = k;
    f = {};
    assignEntity =
      forEntity ??
      (k && k !== "csv" && PROVIDERS[k] ? defaultEntityForProvider(PROVIDERS[k].group, allEntities, S.e) : S.e);
    if (k === "csv") resetCsv();
    // phones (or jumping from a "Needs you" action): bring the form into view
    if (k && (forReconnect || matchMedia("(max-width: 767px)").matches)) requestAnimationFrame(() => pane?.scrollIntoView({ block: "start", behavior: "smooth" }));
  }
  async function submit(e: SubmitEvent) {
    e.preventDefault();
    if (!pick || !ready || S.busy) return;
    const credentials = { ...f };
    f = {}; // secrets don't linger in memory or on screen
    const target = reconnectKey && reconnectKey.split(":")[0] === pick ? reconnectKey : pick;
    const targetEntity = reconnectEntity ?? (assignEntity || S.e);
    const body = target === reconnectKey ? { provider: target, reconnect: true, credentials, origin: location.origin } : { provider: pick, credentials, origin: location.origin };
    if (await post("/api/connect", body, targetEntity)) {
      pick = null;
      reconnectKey = null;
      reconnectEntity = null;
    }
  }
  const reconnect = (c: AllConnection) => post("/api/connect", { provider: c.provider, reconnect: true, origin: location.origin }, c.entity);
  function actOnNeedsYou(c: AllConnection) {
    if (PROVIDERS[c.type]?.oauthReconnect) return void reconnect(c);
    if (PROVIDERS[c.type]) choose(c.type, c.provider, c.entity);
  }
  async function submitOtp(e: SubmitEvent, c: AllConnection) {
    e.preventDefault();
    const k = connKey(c);
    const otpCode = (otp[k] ?? "").trim();
    otp[k] = "";
    if (otpCode) await post("/api/connect", { provider: c.provider, otpCode }, c.entity);
  }

  // ---------- Plaid Link: Plaid's script, loaded on first use. The bank login happens in Plaid's window; we get only the public token ----------
  type PlaidWindow = { Plaid?: { create(o: { token: string; onSuccess(publicToken: string): void; onExit(err: { display_message?: string } | null): void }): { open(): void } } };
  let plaidJs: Promise<void> | undefined;
  const loadPlaid = () =>
    (plaidJs ??= new Promise<void>((ok, bad) => {
      const s = document.createElement("script");
      s.src = "https://cdn.plaid.com/link/v2/stable/link-initialize.js";
      s.onload = () => ok();
      s.onerror = () => ((plaidJs = undefined), bad(new Error(t("connections.plaidLoadFailed"))));
      document.head.append(s);
    }));
  async function openLink(c: AllConnection, token: string) {
    try {
      await loadPlaid();
      (window as unknown as PlaidWindow).Plaid!.create({
        token,
        onSuccess: (publicToken) => void post("/api/connect", { provider: c.provider, publicToken }, c.entity),
        onExit: (err) => err?.display_message && toast(err.display_message),
      }).open();
    } catch (x) {
      toast(String((x as Error).message || x));
    }
  }

  // ---------- passphrase-gated reveal & in-place key edit ----------
  let revealTarget = $state<AllConnection | null>(null),
    revealOpen = $state(false),
    revealPass = $state(""),
    revealErr = $state(""),
    revealBusy = $state(false),
    revealed = $state<Record<string, string> | null>(null),
    shownKeys = $state<Record<string, boolean>>({});
  let revealSeq = 0;
  function clearReveal() {
    revealSeq++;
    revealPass = "";
    revealErr = "";
    revealed = null;
    shownKeys = {};
  }
  $effect(() => {
    if (!revealOpen) clearReveal();
  });
  function openReveal(c: AllConnection) {
    clearReveal();
    revealTarget = c;
    revealOpen = true;
    void refresh();
  }
  function editKey(c: AllConnection) {
    revealOpen = false;
    if (PROVIDERS[c.type]) choose(c.type, c.provider, c.entity);
  }
  async function submitReveal(e: SubmitEvent) {
    e.preventDefault();
    if (!revealTarget || !revealPass || revealBusy) return;
    const targetEntity = revealTarget.entity;
    const provider = revealTarget.provider;
    const seq = ++revealSeq;
    const pass = revealPass;
    revealPass = "";
    revealErr = "";
    revealBusy = true;
    try {
      const r = await api.revealConnection(targetEntity, provider, pass);
      if (seq !== revealSeq || !revealOpen || revealTarget?.entity !== targetEntity || revealTarget?.provider !== provider) return;
      revealed = r.credentials;
      void refresh();
    } catch (x) {
      if (seq !== revealSeq || !revealOpen) return;
      const st = (x as { status?: number }).status;
      revealErr = st === 401 ? t("vault.wrong") : st === 409 ? t("connections.viewKeyNeedVault") : String((x as Error).message || x);
    } finally {
      if (seq === revealSeq) revealBusy = false;
    }
  }
  async function copySecret(val: string) {
    try {
      await navigator.clipboard.writeText(val);
      toast(t("connections.viewKeyCopied"));
    } catch {}
  }

  // ---------- Mercury two-way category sync ----------
  let catOpen = $state(false);
  let catEntity = $state("");
  let catLoading = $state(false);
  let catBusy = $state(false);
  let catData = $state<MercuryCategoriesResponse | null>(null);
  let catErr = $state("");
  let catNeedsWrite = $state(false);
  let catLocked = $state(false);
  let catCreateMissing = $state(true);

  async function openMercuryCats(entityId = S.e) {
    catEntity = entityId;
    catOpen = true;
    catData = null;
    catErr = "";
    catNeedsWrite = false;
    catLocked = false;
    catLoading = true;
    try {
      const data = await api.mercuryCategories(entityId);
      catData = data;
      catLocked = data.vaultLocked;
    } catch (x) {
      catErr = String((x as Error).message || x);
    } finally {
      catLoading = false;
    }
  }

  async function runMercuryCatSync(direction: "push" | "pull") {
    if (catBusy) return;
    const targetEntity = catEntity || S.e;
    catBusy = true;
    catErr = "";
    catNeedsWrite = false;
    try {
      const res = await api.syncMercuryCategories(targetEntity, {
        direction,
        ...(direction === "push" ? { createMissing: catCreateMissing } : {}),
      });
      const failCount = res.failed?.length ?? 0;
      if (direction === "push") {
        toast(
          t("connections.mercuryCatsPushDone", {
            updated: res.updated ?? 0,
            created: res.created?.length ?? 0,
          }) + (failCount ? ` ${t("connections.mercuryCatsPartialFail", { n: failCount })}` : ""),
        );
      } else {
        toast(
          t("connections.mercuryCatsPullDone", {
            applied: res.applied ?? 0,
            skipped: res.skippedClosed ?? 0,
          }) + (failCount ? ` ${t("connections.mercuryCatsPartialFail", { n: failCount })}` : ""),
        );
      }
      await Promise.all([load(), loadAll()]);
      catData = await api.mercuryCategories(targetEntity);
      catLocked = catData.vaultLocked;
    } catch (x) {
      if (x instanceof ApiError && x.status === 403 && x.data?.needsWriteToken) {
        catNeedsWrite = true;
        catErr = t("connections.mercuryCatsReadOnly");
      } else if (x instanceof ApiError && x.status === 423) {
        catLocked = true;
        catErr = t("connections.mercuryCatsLocked");
      } else {
        catErr = String((x as Error).message || x);
      }
    } finally {
      catBusy = false;
    }
  }

  // ---------- confirm dialogs (disconnect, replace or delete a mapping) ----------
  let ask_ = $state<{ title: string; ok: string; danger?: boolean; run: () => unknown } | null>(null);
  let confirmOpen = $state(false);
  const confirm = (a: NonNullable<typeof ask_>) => ((ask_ = a), (confirmOpen = true));
  const disconnect = (c: AllConnection) =>
    confirm({
      title: t("connections.confirmDisconnect", { name: bidi(providerName(c.provider)) }),
      ok: c.connected ? t("connections.disconnect") : t("connections.cancelPending"),
      danger: true,
      run: () => post("/api/disconnect", { provider: c.provider }, c.entity),
    });

  // ---------- CSV from any bank ----------
  type Csv = { file: File; text: string; rows: string[][]; lines: number; delimiter: string };
  let csv = $state<Csv | null>(null),
    parsed = $state<{ date: string; desc: string; memo?: string; amount: number }[]>([]),
    csvErr = $state(""),
    m = $state<Mapping>(guess([], 0)),
    account = $state(""),
    saveAs = $state(""),
    timer: ReturnType<typeof setTimeout> | undefined;
  const FORMATS = ["DD/MM/YYYY", "MM/DD/YYYY", "YYYY-MM-DD"].map((v) => ({ value: v, label: v }));
  function resetCsv() {
    csv = null;
    parsed = [];
    csvErr = "";
    account = saveAs = "";
  }
  async function pickFile(files: File[]) {
    const file = files[0];
    if (!file) return;
    csvErr = "";
    try {
      const text = await readText(file),
        pv = (await api.csvPreview(S.e, text)) as { rows: string[][]; header: number; lines: number; delimiter: string };
      csv = { file, text, rows: pv.rows, lines: pv.lines, delimiter: pv.delimiter };
      m = guess(pv.rows, pv.header);
      account = saveAs = "";
    } catch (x) {
      csvErr = String((x as Error).message || x);
      csv = null;
    }
  }
  const header = $derived(csv ? (csv.rows[m.headerRow] ?? []) : []);
  const colOpts = $derived(header.map((c, i) => ({ value: String(i), label: c || t("connections.column", { n: i + 1 }) })));
  const optCols = $derived([{ value: "", label: t("common.none") }, ...colOpts]);
  const profile = $derived(csv ? toProfile(m, header, account, saveAs) : null);
  const savable = $derived(!!profile && canSave(m, profile));
  $effect(() => {
    // live "this is how it will read"
    if (!profile || !csv) return;
    const body = $state.snapshot(profile),
      text = csv.text,
      e = S.e;
    clearTimeout(timer);
    timer = setTimeout(async () => {
      try {
        parsed = ((await api.csvPreview(e, text, body)) as { parsed?: typeof parsed }).parsed ?? [];
      } catch {
        parsed = [];
      }
    }, 150);
    return () => clearTimeout(timer);
  });
  type CsvProfileDoc = { name: string; account: string; dateFormat?: string; headerSignature: string };
  const profiles = $derived(doc<CsvProfileDoc[]>("csv-profiles"));
  async function store() {
    if (!profile || !csv) return;
    const p = $state.snapshot(profile),
      file = csv.file;
    await saveDoc("csv-profiles", [...profiles.filter((x) => x.name !== p.name), p]);
    await upload([file], "inbox");
    resetCsv();
    pick = null;
  }
  const saveCsv = () =>
    profiles.some((x) => x.name === profile?.name) ? confirm({ title: t("connections.replaceMapping", { name: bidi(profile!.name) }), ok: t("connections.replace"), run: store }) : store();
  const deleteMapping = (name: string) =>
    confirm({ title: t("connections.confirmDeleteMapping", { name: bidi(name) }), ok: t("common.delete"), danger: true, run: () => saveDoc("csv-profiles", profiles.filter((x) => x.name !== name)) });
  const amt = (n: number) => (n < 0 ? "−" : "") + Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const col = (v: string) => (v === "" ? null : +v);
  const s = (v: number | null) => (v == null ? "" : String(v));
  const listBtn = "flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-start text-[14px] transition-colors outline-none focus-visible:ring-2 focus-visible:ring-accent/50";
</script>

<PageHeader
  title={t("connections.title")}
  sub={allEntities.length > 1 ? t("connections.subAll") : t("connections.sub", { flag: ent().flag ?? "", name: bidi(ent().name ?? "") })}>
  {#snippet actions()}
    {#if conns.some((c) => c.connected)}<Button variant="primary" icon="download" onclick={() => void sync()} disabled={S.busy}>{S.busy ? t("connections.syncing") : t("connections.syncAll")}</Button>{/if}
  {/snippet}
</PageHeader>

<div class="max-w-4xl space-y-6 px-4 pt-5 pb-16 sm:px-8">
  {#if V.status === "plaintext" || V.status === "locked"}
    <div class={["flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border px-4 py-3 text-[13px]", V.status === "plaintext" ? "border-warn/30 bg-warn/8" : "border-line bg-fill"]}>
      <Icon name={V.status === "plaintext" ? "alert" : "lock"} size={16} class={V.status === "plaintext" ? "shrink-0 text-warn" : "shrink-0 text-sub"} />
      <p class="min-w-0 flex-1 basis-56 text-ink-2">{t(V.status === "plaintext" ? "vault.nag" : "vault.lockedNote")}</p>
      {#if V.status === "plaintext"}<Button size="sm" href="/settings#security">{t("vault.setup")}</Button>
      {:else}<Button size="sm" variant="primary" icon="lock" onclick={() => void ask()}>{t("vault.unlock")}</Button>{/if}
    </div>
  {/if}

  {#each conns as c (connKey(c))}
    {@const ck = connKey(c)}
    {@const [label, tone] = pill(c, nowMs)}
    {@const stale = isStale(c, nowMs)}
    {@const history = c.history ?? []}
    {@const targetEnt = moveTarget[ck] ?? c.entity}
    <Card flush>
      <div class="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-4 sm:px-5">
        <span class="grid size-9 shrink-0 place-items-center rounded-full bg-fill text-sub"><Icon name={providerIcon(c.type)} size={17} /></span>
        <div class="min-w-0 flex-1 basis-48">
          <div class="flex flex-wrap items-center gap-2">
            <span class="text-[15px] text-ink" dir="auto">{providerName(c.provider)}</span>
            <Badge size="sm" tone="neutral">{c.entityFlag ? `${c.entityFlag} ` : ""}{c.entityName}</Badge>
            <Badge size="sm" {tone}>{label}</Badge>
            {#if c.connected}
              <span class={["text-[12px] num", stale ? "text-warn" : "text-sub"]} title={when(c.lastSync)}>{relativeSync(c.lastSync, nowMs)}</span>
            {/if}
          </div>
          <div class="text-[13px] text-sub">{what(c.type)}</div>
        </div>
        <div class="flex flex-wrap items-center gap-2">
          {#if c.connected}
            <Button icon="download" onclick={() => void sync(c)} disabled={S.busy || movingKey === ck}>{S.busy ? t("connections.syncing") : t("connections.syncNow")}</Button>
            {#if c.type === "mercury"}<Button variant="ghost" icon="tag" onclick={() => void openMercuryCats(c.entity)} disabled={S.busy || movingKey === ck}>{t("connections.syncCategories")}</Button>{/if}
            <Button variant="ghost" icon="lock" onclick={() => openReveal(c)} disabled={S.busy || movingKey === ck}>{t("connections.viewKey")}</Button>
            {#if PROVIDERS[c.type]}<Button variant="ghost" onclick={() => editKey(c)} disabled={S.busy || movingKey === ck}>{t("connections.editKey")}</Button>{/if}
          {/if}
          <Button variant="ghost" onclick={() => disconnect(c)} disabled={movingKey === ck}>{c.connected ? t("connections.disconnect") : t("common.cancel")}</Button>
        </div>
      </div>

      {#if c.needsYou && !c.pending}
        <div class="flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-warn/25 bg-warn/8 px-4 py-3 text-[13px] sm:px-5">
          <Icon name="alert" size={15} class="shrink-0 text-warn" />
          <p class="min-w-0 flex-1 basis-56 text-ink-2">{t(`sync.reason.${c.needsYou.reason}`)}</p>
          <Button size="sm" variant="primary" onclick={() => actOnNeedsYou(c)} disabled={S.busy}>
            {t(c.needsYou.action === "code" ? "sync.action.code" : "sync.action.reconnect")}
          </Button>
        </div>
      {/if}

      {#if c.lastError}
        <div class="flex items-start gap-2 border-t border-bad/20 bg-bad/6 px-4 py-2.5 text-[13px] text-bad sm:px-5"><Icon name="alert" size={15} class="mt-0.5 shrink-0" /><span class="min-w-0 [overflow-wrap:anywhere]" dir="auto">{c.lastError}</span></div>
      {/if}

      {#if c.pending && c.authUrl}
        <div class="flex flex-wrap items-center gap-3 border-t border-line px-4 py-4 sm:px-5">
          <p class="min-w-0 flex-1 basis-64 text-[13px] text-sub">{t("banks.authLink")}</p>
          <Button variant="primary" icon="bank" href={c.authUrl}>{t("banks.authOpen")}</Button>
        </div>
      {:else if c.pending && c.linkToken}
        <div class="flex flex-wrap items-center gap-3 border-t border-line px-4 py-4 sm:px-5">
          <p class="min-w-0 flex-1 basis-64 text-[13px] text-sub">{t("connections.plaidLink")}</p>
          <Button variant="primary" icon="bank" disabled={S.busy} onclick={() => openLink(c, c.linkToken!)}>{t("connections.plaidOpen")}</Button>
        </div>
      {:else if c.pending}
        <form class="space-y-3 border-t border-line px-4 py-4 sm:px-5" onsubmit={(e) => submitOtp(e, c)}>
          <p class="text-[13px] text-sub">{t("connections.otpHint")}</p>
          <div class="flex flex-wrap items-end gap-3">
            <Input label={t("connections.smsCode")} numeric inputmode="numeric" autocomplete="one-time-code" class="w-40" bind:value={otp[ck]} />
            <Button type="submit" variant="primary" loading={S.busy} disabled={S.busy || !otp[ck]?.trim()}>{S.busy ? t("connections.verifying") : t("connections.verify")}</Button>
          </div>
        </form>
      {:else if c.connected}
        <dl class="divide-y divide-line border-t border-line text-[14px]">
          <div class="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3 sm:px-5">
            <dt class="w-40 shrink-0 text-sub">{t("connections.lastSync")}</dt>
            <dd class="flex min-w-0 flex-1 flex-wrap items-center gap-2 text-ink-2 num">
              <span>{relativeSync(c.lastSync, nowMs)}</span>
              {#if c.lastSync}<span class="text-[12px] text-sub">· {when(c.lastSync)}</span>{/if}
              {#if stale}
                <Badge size="sm" tone="warn" icon="alert">{t("sync.stale")}</Badge>
                <span class="text-[12px] text-warn">{t("sync.staleHint")}</span>
              {/if}
            </dd>
          </div>
          {#if c.expiresAt}
            {@const left = daysLeft(c.expiresAt)}
            <div class="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 sm:px-5">
              <dt class="w-40 shrink-0 text-sub">{t("banks.expires")}</dt>
              <dd class="flex min-w-0 flex-1 flex-wrap items-center gap-2 text-ink-2 num">
                {when(c.expiresAt)}
                <Badge size="sm" tone={left !== null && left <= 0 ? "bad" : left !== null && left <= 14 ? "warn" : "neutral"}>{left !== null && left <= 0 ? t("banks.expired") : t("banks.daysLeft", { n: left ?? 0 })}</Badge>
                <Button size="sm" onclick={() => reconnect(c)} disabled={S.busy}>{t("banks.reconnect")}</Button>
              </dd>
            </div>
          {/if}
          {#if allEntities.length > 1 && allSupported}
            <div class="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 sm:px-5">
              <dt class="w-40 shrink-0 text-sub">{t("connections.assignedEntity")}</dt>
              <dd class="flex min-w-0 flex-1 flex-wrap items-center gap-2">
                <Select
                  label={t("connections.assignedEntity")}
                  variant="pill"
                  class="min-w-[200px]"
                  value={targetEnt}
                  onchange={(v) => (moveTarget = { ...moveTarget, [ck]: v })}
                  options={entityOpts}
                  disabled={movingKey === ck || S.busy} />
                <Button
                  size="sm"
                  loading={movingKey === ck}
                  disabled={movingKey !== null || S.busy || targetEnt === c.entity}
                  onclick={() => void moveConn(c)}>
                  {movingKey === ck ? t("connections.moving") : t("connections.move")}
                </Button>
              </dd>
            </div>
          {/if}
          <div class="flex flex-wrap gap-x-4 px-4 py-3 sm:px-5"><dt class="w-40 shrink-0 text-sub">{t("connections.accounts")}</dt><dd class="min-w-0 text-ink-2 [overflow-wrap:anywhere]" dir="auto">{c.accounts.length ? c.accounts.join(" · ") : "—"}</dd></div>
          <div class="flex flex-wrap gap-x-4 px-4 py-3 sm:px-5"><dt class="w-40 shrink-0 text-sub">{t("connections.writes")}</dt><dd class="min-w-0 font-mono text-[13px] text-ink-2 [overflow-wrap:anywhere]" dir="ltr">{c.entity}/inbox/{c.file}</dd></div>
          {#if c.type === "onezero"}
            <div class="px-4 py-3 sm:px-5">
              <Checkbox
                label={t("connections.onezero.importAll")}
                description={t("connections.onezero.importAllHint")}
                checked={(entityById.get(c.entity) as { import?: string } | undefined)?.import === "all"}
                onchange={(on) => void setEntityMeta(c.entity, { import: on ? "all" : "" })} />
            </div>
          {/if}
          {#if history.length}
            <div>
              <button
                type="button"
                aria-expanded={!!openHistory[ck]}
                onclick={() => toggleHistory(ck)}
                class="flex w-full items-center justify-between gap-2 px-4 py-2.5 text-start text-[13px] text-sub transition-colors hover:bg-hover outline-none focus-visible:ring-2 focus-visible:ring-accent/50 sm:px-5">
                <span class="flex items-center gap-2">
                  <span>{t("sync.history")}</span>
                  <span class="text-[12px] text-faint num">({t("sync.historyCount", { n: history.length })})</span>
                </span>
                <Icon name={openHistory[ck] ? "chevron-up" : "chevron-down"} size={14} class="shrink-0" />
              </button>
              {#if openHistory[ck]}
                <ul class="divide-y divide-line border-t border-line bg-fill/40 text-[13px]">
                  {#each history as run, idx (`${run.startedAt}-${idx}`)}
                    <li class="flex flex-wrap items-baseline gap-x-3 gap-y-1 px-4 py-2 sm:px-5">
                      <Badge size="sm" tone={run.ok ? "good" : "bad"}>{t(run.ok ? "sync.ok" : "sync.failed")}</Badge>
                      <span class="text-ink-2 num">{when(run.startedAt)}</span>
                      <span class="text-[12px] text-sub">{t(run.auto ? "sync.auto" : "sync.manual")}</span>
                      {#if run.ok}
                        <span class="ms-auto text-[12px] text-sub num">{run.rowsAdded > 0 ? t("sync.rowsAdded", { n: run.rowsAdded }) : t("sync.noNewRows")}</span>
                      {:else if run.error}
                        <span class="min-w-0 basis-full text-[12px] text-bad [overflow-wrap:anywhere]" dir="auto">{run.error}</span>
                      {/if}
                    </li>
                  {/each}
                </ul>
              {/if}
            </div>
          {/if}
        </dl>
      {/if}
    </Card>
  {/each}

  <section>
    <h2 class="mb-3 text-[15px] text-ink">{conns.length ? t("connections.connectAnother") : t("connections.connect")}</h2>
    <div class="panel grid overflow-hidden md:grid-cols-[260px_minmax(0,1fr)]">
      <div class="border-b border-line p-3 md:border-e md:border-b-0">
        <Search bind:value={q} label={t("connections.searchPh")} />
        <div class="mt-2 max-h-[300px] overflow-y-auto md:max-h-[440px]">
          {#each groups as g (g.g)}
            <div class="px-2 pt-3 pb-1 text-[12px] text-sub">{g.label}</div>
            {#each g.items as [k, Pv] (k)}
              <button type="button" aria-pressed={pick === k} onclick={() => choose(k)} class="{listBtn} {pick === k ? 'bg-accent/10 text-ink' : 'text-ink-2 hover:bg-hover'}">
                <Icon name={providerIcon(k)} size={15} class="shrink-0 text-sub" /><span class="min-w-0 truncate">{Pv.name}</span>
                {#if conns.some((c) => c.type === k && c.connected)}<span class="ms-auto size-2 shrink-0 rounded-full bg-good" title={t("connections.pill.connected")}></span>{/if}
              </button>
            {/each}
          {/each}
          {#if csvMatch}
            <div class="px-2 pt-3 pb-1 text-[12px] text-sub">{t("connections.other")}</div>
            <button type="button" aria-pressed={pick === "csv"} onclick={() => choose("csv")} class="{listBtn} {pick === 'csv' ? 'bg-accent/10 text-ink' : 'text-ink-2 hover:bg-hover'}">
              <Icon name="file" size={15} class="shrink-0 text-sub" /><span class="min-w-0">{t("connections.csvTitle")}</span>
            </button>
          {/if}
          {#if !groups.length && !csvMatch}<p class="px-2 py-6 text-center text-[13px] text-sub">{t("connections.noMatch")}</p>{/if}
        </div>
      </div>

      <div class="min-w-0 scroll-mt-4 p-4 sm:p-5" bind:this={pane}>
        {#if !pick}
          <EmptyState icon="bank" title={t("connections.pickTitle")} text={t("connections.pickHint")} />
        {:else if P}
          <form class="space-y-3" onsubmit={submit} autocomplete="off">
            <div class="flex flex-wrap items-center gap-2 text-[15px] text-ink">
              <span>{reconnectKey ? t("sync.reconnecting", { name: bidi(providerName(reconnectKey)) }) : P.name}</span>
              {#if reconnectKey}<Badge size="sm" tone="warn">{t("sync.action.reconnect")}</Badge>{/if}
            </div>
            {#if P.steps?.length}
              <ol class="list-decimal space-y-1 ps-5 text-[13px] text-sub">
                {#each P.steps as step (step)}<li>{t(step)}</li>{/each}
              </ol>
            {:else}
              <p class="text-[13px] text-sub">{t(P.hintKey ?? "connections.scraperHint", { name: P.name })}</p>
            {/if}
            <p class="text-[13px] text-sub">{what(pick)}</p>
            {#if allEntities.length > 1}
              <Select
                label={t("connections.assignToEntity")}
                bind:value={assignEntity}
                options={entityOpts}
                disabled={!!reconnectEntity}
                hint={reconnectEntity ? undefined : t("connections.smartDefaultHint")} />
            {/if}
            <div class="grid gap-3 sm:grid-cols-2">
              {#each P.fields as x (x.key)}
                {#if x.kind === "select"}
                  <Select label={x.label} bind:value={f[x.key]} options={[...(x.options ?? [])]} />
                {:else if x.kind === "textarea"}
                  <Field label={x.label} class="sm:col-span-2">
                    {#snippet children(a)}
                      <textarea id={a.id} rows="5" bind:value={f[x.key]} autocomplete="off" spellcheck="false" dir="ltr" placeholder={x.placeholder ?? ""} class="min-w-0 rounded-lg border border-line-strong bg-panel px-3 py-2 font-mono text-[12px] text-ink outline-none focus-visible:ring-2 focus-visible:ring-accent/50"></textarea>
                    {/snippet}
                  </Field>
                {:else if x.type === "tel"}
                  <Input
                    label={x.label}
                    type="tel"
                    inputmode="tel"
                    placeholder={x.placeholder ?? ""}
                    autocomplete="off"
                    spellcheck={false}
                    dir="ltr"
                    value={f[x.key] ?? ""}
                    oninput={(ev) => {
                      const el = ev.currentTarget as HTMLInputElement;
                      const next = formatPhoneInput(el.value);
                      f[x.key] = next;
                      if (el.value !== next) el.value = next;
                    }}
                    hint={phoneHint(f[x.key] ?? "")}
                    error={phoneError(f[x.key] ?? "")} />
                {:else}
                  <Input label={x.label} type={x.type} inputmode={x.inputmode} placeholder={x.placeholder ?? ""} autocomplete="off" spellcheck="false" dir={x.autoDir ? "auto" : "ltr"} class={x.mono ? "sm:col-span-2" : ""} bind:value={f[x.key]} />
                {/if}
              {/each}
            </div>
            <div class="flex flex-wrap justify-end gap-2">
              <Button variant="ghost" onclick={() => choose(null)}>{t("common.cancel")}</Button>
              <Button type="submit" variant="primary" loading={S.busy} disabled={S.busy || !ready}>
                {P.submitKey ? t(P.submitKey) : S.busy ? t(P.otp ? "connections.sending" : "connections.loggingIn") : t(P.otp ? "connections.sendSms" : "connections.connectSync")}
              </Button>
            </div>
          </form>
        {:else}
          <div class="space-y-4">
            <div>
              <div class="text-[15px] text-ink">{t("connections.csvTitle")}</div>
              <p class="mt-1 text-[13px] text-sub">{t("connections.csvIntro")}</p>
              {#if allEntities.length > 1}
                <p class="mt-1 text-[12px] text-sub">{t("connections.csvEntityNote", { flag: ent().flag ?? "", name: bidi(ent().name ?? S.e) })}</p>
              {/if}
            </div>
            <FilePick label={csv ? csv.file.name : t("connections.chooseCsv")} accept=".csv,.txt,text/csv" onpick={pickFile} />
            {#if csvErr}<p class="text-[13px] text-bad" dir="auto" role="alert">{csvErr}</p>{/if}

            {#if csv}
              <div class="overflow-x-auto rounded-lg border border-line">
                <table class="w-full text-[13px]">
                  <tbody>
                    {#each csv.rows.slice(Math.max(0, m.headerRow - 1), m.headerRow + 6) as r, i}
                      {@const n = Math.max(0, m.headerRow - 1) + i}
                      <tr class="border-b border-line last:border-0 {n === m.headerRow ? 'bg-accent/8 text-ink' : n < m.headerRow ? 'text-faint' : 'text-ink-2'}">
                        <td class="px-2 py-1.5 text-faint num">{n + 1}</td>
                        {#each r as cell}<td class="max-w-[180px] truncate px-2 py-1.5 whitespace-nowrap" dir="auto">{cell}</td>{/each}
                      </tr>
                    {/each}
                  </tbody>
                </table>
              </div>
              <p class="text-[12px] text-sub">{t("connections.csvInfo", { n: csv.lines, sep: csv.delimiter === "\t" ? t("connections.tabs") : `“${csv.delimiter}”` })}</p>

              <div class="grid gap-x-4 gap-y-3 sm:grid-cols-2">
                <Select
                  label={t("connections.headerRow")}
                  value={String(m.headerRow)}
                  onchange={(v) => (m = { ...guess(csv!.rows, +v), invert: m.invert })}
                  options={csv.rows.slice(0, 30).map((r, i) => ({ value: String(i), label: t("connections.rowN", { n: i + 1, cells: bidi(r.filter(Boolean).slice(0, 3).join(", ") || t("connections.emptyRow")) }) }))} />
                <div class="grid grid-cols-2 gap-2">
                  <Select label={t("common.date")} value={String(m.dateCol)} onchange={(v) => (m.dateCol = +v)} options={colOpts} />
                  <Select label={t("connections.dateFormat")} bind:value={m.dateFormat} options={FORMATS} />
                </div>
                <Select label={t("common.description")} value={s(m.descCol)} onchange={(v) => (m.descCol = col(v))} options={optCols} />
                <div class="space-y-2">
                  <Segmented
                    label={t("common.amount")}
                    size="sm"
                    value={m.split ? "split" : "one"}
                    onchange={(k) => (m.split = k === "split")}
                    items={[{ key: "one", label: t("connections.oneColumn") }, { key: "split", label: t("connections.debitCredit") }]} />
                  {#if m.split}
                    <div class="grid grid-cols-2 gap-2">
                      <Select label={t("connections.debit")} value={s(m.debitCol)} onchange={(v) => (m.debitCol = col(v))} options={optCols} />
                      <Select label={t("connections.credit")} value={s(m.creditCol)} onchange={(v) => (m.creditCol = col(v))} options={optCols} />
                    </div>
                  {:else}
                    <Select label={t("common.amount")} value={s(m.amountCol)} onchange={(v) => (m.amountCol = col(v))} options={optCols} />
                  {/if}
                </div>
                <Select label={t("connections.memo")} value={s(m.memoCol)} onchange={(v) => (m.memoCol = col(v))} options={optCols} />
                <Select label={t("connections.ref")} value={s(m.refCol)} onchange={(v) => (m.refCol = col(v))} options={optCols} />
                <Input label={t("connections.accountName")} bind:value={account} placeholder={t("connections.accountPh")} />
                <Input label={t("connections.saveAs")} bind:value={saveAs} placeholder={account || t("connections.saveAsPh")} />
              </div>
              <Checkbox label={t("connections.flip")} bind:checked={m.invert} />

              <div>
                <div class="mb-1 text-[12px] text-sub">{parsed.length ? t("connections.howReads") : t("connections.howReadsNone")}</div>
                {#if parsed.length}
                  <div class="overflow-x-auto rounded-lg border border-line">
                    <table class="w-full table-fixed text-[13px]">
                      <tbody>
                        {#each parsed.slice(0, 6) as tx}
                          <tr class="border-b border-line last:border-0">
                            <td class="w-24 px-2 py-1.5 whitespace-nowrap text-sub num sm:w-28">{tx.date}</td>
                            <td class="truncate px-2 py-1.5 text-ink-2 ui-align" dir="auto">{tx.desc}{#if tx.memo}<span class="text-sub">{` · ${tx.memo}`}</span>{/if}</td>
                            <td class="w-28 px-2 py-1.5 text-end whitespace-nowrap num pii {tx.amount < 0 ? 'text-ink-2' : 'text-good'}" dir="ltr">{amt(tx.amount)}</td>
                          </tr>
                        {/each}
                      </tbody>
                    </table>
                  </div>
                {/if}
              </div>
              <div class="flex flex-wrap justify-end gap-2">
                <Button variant="ghost" onclick={() => ((pick = null), resetCsv())}>{t("common.cancel")}</Button>
                <Button variant="primary" disabled={S.busy || !savable || !parsed.length} onclick={saveCsv}>{t("connections.saveImport")}</Button>
              </div>
            {/if}
          </div>
        {/if}
      </div>
    </div>
  </section>

  {#if profiles.length}
    <Card title={t("connections.saved")} flush>
      <ul class="divide-y divide-line border-t border-line">
        {#each profiles as p (p.name)}
          <li class="flex items-center gap-3 px-4 py-3 text-[14px] sm:px-5">
            <Icon name="file" size={15} class="shrink-0 text-sub" />
            <div class="min-w-0 flex-1">
              <div class="text-ink" dir="auto">{p.name}</div>
              <div class="text-[12px] text-sub [overflow-wrap:anywhere]">{t("connections.profileLine", { account: bidi(p.account), format: p.dateFormat ?? "", cols: bidi(p.headerSignature.split("|").join(", ")) })}</div>
            </div>
            <Button variant="ghost" size="sm" onclick={() => deleteMapping(p.name)}>{t("common.delete")}</Button>
          </li>
        {/each}
      </ul>
    </Card>
  {/if}

  <details class="panel overflow-hidden">
    <summary class="flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-3.5 text-start outline-none hover:bg-hover focus-visible:ring-2 focus-visible:ring-accent/50 sm:px-5 [&::-webkit-details-marker]:hidden">
      <div class="min-w-0">
        <div class="text-[14px] font-medium text-ink">{t("connections.personalAssets")}</div>
        <div class="text-[12px] text-sub">{t("connections.personalAssetsHint")}</div>
      </div>
      <Icon name="chevron-down" size={16} class="shrink-0 text-sub" />
    </summary>
    <div class="border-t border-line p-4 sm:p-5">
      <AssetsSection />
    </div>
  </details>

  <div class="space-y-2 text-[13px] text-sub">
    <p class="flex items-start gap-2"><Icon name="shield" size={15} class="mt-0.5 shrink-0" /><span>{t("connections.privacy")}</span></p>
    {#if ent().currency === "ILS" || (P && P.group !== "us" && P.group !== "pay")}
      <p class="flex items-start gap-2"><Icon name="alert" size={15} class="mt-0.5 shrink-0" /><span>{t("connections.scrapersNote")}</span></p>
    {/if}
  </div>
</div>

<Dialog bind:open={revealOpen} title={t("connections.viewKeyTitle", { name: bidi(providerName(revealTarget?.provider ?? "")) })} size="sm">
  {#if V.status === "plaintext"}
    <p class="text-[13px] text-sub">{t("connections.viewKeyNeedVault")}</p>
  {:else if revealed}
    {@const entries = Object.entries(revealed)}
    {#if entries.length}
      <dl class="divide-y divide-line rounded-lg border border-line text-[13px]">
        {#each entries as [k, v] (k)}
          {@const show = !!shownKeys[k]}
          <div class="flex flex-wrap items-center gap-2 px-3 py-2.5">
            <dt class="w-28 shrink-0 text-sub">{k}</dt>
            <dd class="min-w-0 flex-1 font-mono text-[12px] text-ink [overflow-wrap:anywhere]" dir="ltr">{show ? v : "••••••••••••••••"}</dd>
            <div class="flex shrink-0 items-center gap-1">
              <Button size="sm" variant="ghost" onclick={() => (shownKeys = { ...shownKeys, [k]: !show })}>{t(show ? "connections.viewKeyHide" : "connections.viewKeyShow")}</Button>
              <Button size="sm" variant="ghost" onclick={() => void copySecret(v)}>{t("connections.viewKeyCopy")}</Button>
            </div>
          </div>
        {/each}
      </dl>
    {:else}
      <p class="text-[13px] text-sub">{t("connections.viewKeyEmpty")}</p>
    {/if}
  {:else}
    <form class="space-y-3" onsubmit={submitReveal} autocomplete="off">
      <p class="text-[13px] text-sub">{t("connections.viewKeyHint")}</p>
      <Input label={t("vault.passphrase")} type="password" autocomplete="off" spellcheck={false} dir="ltr" bind:value={revealPass} />
      {#if revealErr}<p class="text-[13px] text-bad" role="alert">{revealErr}</p>{/if}
      <div class="flex flex-wrap justify-end gap-2">
        <Button variant="ghost" onclick={() => (revealOpen = false)}>{t("common.cancel")}</Button>
        <Button type="submit" variant="primary" loading={revealBusy} disabled={!revealPass || revealBusy}>{t("connections.viewKeyUnlock")}</Button>
      </div>
    </form>
  {/if}
  {#snippet actions()}
    {#if V.status === "plaintext"}
      <Button variant="ghost" onclick={() => (revealOpen = false)}>{t("common.cancel")}</Button>
      <Button variant="primary" href="/settings#security">{t("vault.setup")}</Button>
    {:else if revealed}
      {#if revealTarget && PROVIDERS[revealTarget.type]}<Button variant="ghost" onclick={() => editKey(revealTarget!)}>{t("connections.editKey")}</Button>{/if}
      <Button variant="primary" onclick={() => (revealOpen = false)}>{t("common.close")}</Button>
    {/if}
  {/snippet}
</Dialog>

<Dialog bind:open={catOpen} title={t("connections.mercuryCatsTitle")} description={t("connections.mercuryCatsDesc")} size="md">
  {#if catLoading}
    <p class="py-4 text-[13px] text-sub">{t("connections.mercuryCatsLoading")}</p>
  {:else if catData}
    <div class="space-y-4">
      <div class="flex flex-wrap items-center justify-between gap-2 text-[13px]">
        <span class="text-ink-2">{t("connections.mercuryCatsCount", { n: catData.categories.length })}</span>
        <Badge size="sm" tone={catData.live ? "good" : "warn"}>
          {t(catData.live ? "connections.mercuryCatsLive" : "connections.mercuryCatsCached")}
        </Badge>
      </div>

      {#if catLocked}
        <div class="flex flex-wrap items-center gap-2 rounded-lg border border-warn/25 bg-warn/8 px-3 py-2.5 text-[13px] text-ink-2" role="alert">
          <Icon name="lock" size={14} class="shrink-0 text-warn" />
          <span class="min-w-0 flex-1">{t("connections.mercuryCatsLocked")}</span>
          <Button size="sm" variant="primary" onclick={async () => { if (await ask()) await openMercuryCats(catEntity || S.e); }}>{t("vault.unlock")}</Button>
        </div>
      {/if}

      {#if catNeedsWrite}
        <div class="flex flex-col gap-2 rounded-lg border border-warn/30 bg-warn/8 px-3 py-2.5 text-[13px] text-ink-2" role="alert">
          <div class="flex items-start gap-2">
            <Icon name="alert" size={14} class="mt-0.5 shrink-0 text-warn" />
            <span class="min-w-0 flex-1">{t("connections.mercuryCatsReadOnly")}</span>
          </div>
          <a
            href="https://app.mercury.com/settings/tokens"
            target="_blank"
            rel="noopener noreferrer"
            class="self-start text-[12px] font-medium text-accent underline underline-offset-2"
          >{t("connections.mercuryCatsTokenLink")}</a>
        </div>
      {:else if catErr}
        <p class="rounded-lg border border-bad/20 bg-bad/6 px-3 py-2 text-[13px] text-bad" role="alert">{catErr}</p>
      {/if}

      {#if catData.liveError && !catNeedsWrite && !catLocked}
        <p class="text-[12px] text-sub" dir="auto">{catData.liveError}</p>
      {/if}

      <div class="grid gap-3 sm:grid-cols-2">
        <div class="rounded-lg border border-line bg-bg px-3.5 py-3">
          <div class="text-[12px] font-medium text-sub">{t("connections.mercuryCatsPushTitle")}</div>
          <div class="mt-1 text-[13px] text-ink">
            {t("connections.mercuryCatsPushSummary", {
              update: catData.pushPlan.toUpdate.length,
              create: catData.pushPlan.toCreate.length,
              same: catData.pushPlan.unchanged,
            })}
          </div>
        </div>
        <div class="rounded-lg border border-line bg-bg px-3.5 py-3">
          <div class="text-[12px] font-medium text-sub">{t("connections.mercuryCatsPullTitle")}</div>
          <div class="mt-1 text-[13px] text-ink">
            {t("connections.mercuryCatsPullSummary", { count: catData.pullPlan.length })}
          </div>
        </div>
      </div>

      <Checkbox
        label={t("connections.mercuryCatsCreateMissing")}
        description={t("connections.mercuryCatsCreateMissingDesc")}
        bind:checked={catCreateMissing}
        disabled={catBusy}
      />
    </div>
  {:else if catErr}
    <p class="py-2 text-[13px] text-bad" role="alert">{catErr}</p>
  {/if}
  {#snippet actions()}
    <Button variant="ghost" onclick={() => (catOpen = false)}>{t("common.close")}</Button>
    <Button
      onclick={() => void runMercuryCatSync("pull")}
      disabled={catLoading || catBusy || !catData || catData.pullPlan.length === 0}
    >{t("connections.mercuryCatsPull")}</Button>
    <Button
      variant="primary"
      loading={catBusy}
      disabled={catLoading || catBusy || !catData || catLocked || catData.pushPlan.toUpdate.length === 0}
      onclick={() => void runMercuryCatSync("push")}
    >{t("connections.mercuryCatsPush")}</Button>
  {/snippet}
</Dialog>

<Dialog bind:open={confirmOpen} title={ask_?.title ?? ""} size="sm">
  {#snippet actions()}
    <Button variant="ghost" onclick={() => (confirmOpen = false)}>{t("common.cancel")}</Button>
    <Button
      variant={ask_?.danger ? "danger" : "primary"}
      onclick={() => {
        confirmOpen = false;
        void ask_?.run();
      }}>{ask_?.ok}</Button>
  {/snippet}
</Dialog>
