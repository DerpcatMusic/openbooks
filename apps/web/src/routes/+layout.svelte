<script lang="ts">
  // Lean business command-center shell (Sure-inspired IA firewall):
  // - Daily workspace: 5 primary routes + persistent collapsible entity accounts snapshot + ⌘K + Import + Settings.
  // - Settings shell: dedicated searchable sidebar quarantining banking/bookkeeping/optional plumbing (Esc returns to app).
  // - Contextual sub-nav bars unify Sales & Bills and Tax & Filings without inflating the top-level sidebar.
  // - Mounts <Toaster /> once at root alongside action-input toasts so no notification is ever dropped.
  import "../app.css";
  import { onMount, type Snippet } from "svelte";
  import { page } from "$app/state";
  import { goto, url, appPath } from "#lib/nav.ts";
  import { S, load, live, upload, setEntity, isUS, ent, family, bizLabel, balances } from "#lib/stores/books.svelte.ts";
  import { isCard } from "@openbooks/core";
  import { t, I } from "#lib/i18n.svelte.ts";
  import { PV, setPrivate } from "#lib/privacy.svelte.ts";
  import CommandBar from "#lib/ui/CommandBar.svelte";
  import Icon from "#lib/ui/Icon.svelte";
  import Money from "#lib/ui/Money.svelte";
  import Toaster from "#lib/ui/Toaster.svelte";
  import type { IconName } from "#lib/ui/icons.ts";
  import TxnDrawer from "#lib/txns/TxnDrawer.svelte";
  import VaultPrompt from "#lib/vault/VaultPrompt.svelte";
  import { installAi } from "#lib/ai.ts";
  import { toast } from "#lib/ui/toast.svelte.ts";
  import { navKey } from "#lib/ustax/books.ts";

  let { children }: { children: Snippet } = $props();

  type NavItem = { href: string; label: string; icon: IconName; match: string[]; badge?: number };
  type SettingsGroup = { label: string; items: { href: string; label: string; icon: IconName }[] };
  type SubTab = { href: string; label: string; match?: string[] };

  const DEMO = !!import.meta.env.VITE_DEMO;
  const LOCAL = !!import.meta.env.VITE_LOCAL;
  const BARE = /^\/(setup|print|dev)(\/|$)|\/doc$/;
  const SETTINGS_PREFIXES = ["/settings", "/connections", "/accounts", "/rules", "/tags", "/reconciliation", "/journal", "/history", "/payroll", "/trips"];

  const path = $derived(appPath(page.url.pathname));
  const bare = $derived(BARE.test(path));
  const inSettings = $derived(SETTINGS_PREFIXES.some((p) => path === p || path.startsWith(p + "/")));
  const matches = (prefixes: string[]) => prefixes.some((p) => path === p || path.startsWith(p + "/"));

  let lastAppPath = $state("/home");
  $effect(() => {
    if (!bare && !inSettings) lastAppPath = path;
  });

  const taxOn = $derived(!(S.data && !family()));
  const ask = $derived(S.data?.txns.filter((x) => x.category === "ask").length ?? 0);
  const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);

  // Primary destinations — clean, single-line sidebar.
  const PRIMARY_NAV = $derived<NavItem[]>([
    { href: "/home", label: t("nav.home"), icon: "home", match: ["/home"] },
    { href: "/transactions", label: t("nav.transactions"), icon: "list", match: ["/transactions", "/review", "/provenance"], badge: ask || undefined },
    { href: "/invoices", label: t("nav.salesBills"), icon: "file", match: ["/invoices", "/bills", "/vendors", "/counterparties"] },
    { href: "/reports", label: t("nav.reports"), icon: "report", match: ["/reports"] },
    ...(taxOn ? [{ href: "/filings", label: t("nav.taxHub"), icon: "shield" as IconName, match: ["/filings", "/tax", "/documents", "/taxximizer", "/you"] }] : []),
    { href: "/leverage", label: t("nav.leverage"), icon: "sparkle", match: ["/leverage"] },
  ]);

  // Contextual sub-navigation rendered cleanly at the top of unified workspaces.
  const subTabs = $derived.by<SubTab[]>(() => {
    if (matches(["/transactions", "/review", "/provenance"])) {
      return [
        { href: "/transactions", label: t("nav.transactions"), match: ["/transactions"] },
        { href: "/review", label: t("nav.review"), match: ["/review"] },
        { href: "/provenance", label: t("nav.provenance"), match: ["/provenance"] },
      ];
    }
    if (matches(["/invoices", "/bills", "/vendors", "/counterparties"])) {
      return [
        { href: "/invoices", label: isUS() ? t("nav.invoices") : t("nav.bills") },
        { href: "/bills", label: t("nav.payableBills") },
        { href: "/vendors", label: t("nav.vendors") },
        { href: "/counterparties", label: t("nav.counterparties") },
      ];
    }
    if (taxOn && matches(["/filings", "/tax", "/documents", "/taxximizer", "/you"])) {
      return [
        { href: "/filings", label: t("nav.filings"), match: ["/filings"] },
        { href: isUS() ? "/tax/us" : "/tax/il", label: isUS() ? t(navKey()) : t("nav.form1301"), match: ["/tax"] },
        { href: "/documents", label: t("nav.documents") },
        { href: "/taxximizer", label: t("nav.taxximizer") },
        { href: "/you", label: t("nav.you") },
      ];
    }
    return [];
  });

  // Searchable Settings & Bookkeeping Plumbing shell (quarantined from daily workspace).
  let settingsQuery = $state("");
  const SETTINGS_GROUPS = $derived<SettingsGroup[]>([
    {
      label: t("settings.nav.general"),
      items: [{ href: "/settings", label: t("settings.nav.preferences"), icon: "settings" }],
    },
    {
      label: t("settings.nav.banking"),
      items: [
        { href: "/connections", label: t("nav.connections"), icon: "wallet" },
        { href: "/accounts", label: t("nav.accounts"), icon: "bank" },
        { href: "/reconciliation", label: t("nav.reconciliation"), icon: "check" },
      ],
    },
    {
      label: t("settings.nav.bookkeeping"),
      items: [
        { href: "/rules", label: t("nav.rules"), icon: "rules" },
        { href: "/tags", label: t("nav.tags"), icon: "tag" },
        { href: "/journal", label: t("nav.journal"), icon: "file" },
        { href: "/history", label: t("nav.history"), icon: "list" },
      ],
    },
    {
      label: t("settings.nav.optional"),
      items: [
        ...(taxOn ? [{ href: "/trips", label: t("nav.trips"), icon: "calendar" as IconName }] : []),
        { href: "/payroll", label: t("nav.payroll"), icon: "users" },
      ],
    },
  ]);
  const filteredSettings = $derived.by(() => {
    const q = settingsQuery.trim().toLowerCase();
    if (!q) return SETTINGS_GROUPS;
    return SETTINGS_GROUPS.map((g) => ({
      ...g,
      items: g.items.filter((it) => it.label.toLowerCase().includes(q) || g.label.toLowerCase().includes(q)),
    })).filter((g) => g.items.length > 0);
  });

  // Persistent collapsible Accounts snapshot in the desktop sidebar (Sure-style liquidity visibility).
  let acctsOpen = $state<boolean>((() => {
    try {
      return localStorage.getItem("ob-side-accts") !== "0";
    } catch {
      return true;
    }
  })());
  const toggleAccts = () => {
    acctsOpen = !acctsOpen;
    try {
      localStorage.setItem("ob-side-accts", acctsOpen ? "1" : "0");
    } catch {}
  };
  const todayIso = new Date().toISOString().slice(0, 10);
  const sideAccounts = $derived.by(() => {
    if (!S.data) return [];
    const bal = balances(todayIso);
    return Object.entries(bal)
      .filter(([, v]) => Math.abs(v) > 0.005)
      .sort((a, b) => Number(isCard(a[0])) - Number(isCard(b[0])) || Math.abs(b[1]) - Math.abs(a[1]));
  });
  const sideTotal = $derived(sideAccounts.reduce((s, [, v]) => s + v, 0));
  const cur = $derived(ent().currency ?? "USD");

  let dragging = $state(0),
    switcher = $state(false),
    switchBtn = $state<HTMLButtonElement>(),
    toastValue = $state(""),
    toastTimer: ReturnType<typeof setTimeout> | undefined;
  const closeSwitcher = () => {
    switcher = false;
    switchBtn?.focus();
  };
  const hasFiles = (e: DragEvent) => !!e.dataTransfer?.types.includes("Files");

  onMount(() => {
    if (location.hash.startsWith("#/")) {
      const [p = "", q] = location.hash.slice(2).split("?"),
        [v = "home", ...rest] = p.split("/");
      const map: Record<string, string> = { tax: "tax/il" };
      const to = v === "form1301" ? `print/${rest[0] ?? ""}/1301` : [map[v] ?? v, ...rest].join("/");
      void goto(`/${to}${q ? `?${q}` : ""}`, { replace: true });
    }
    if (!S.data) void load();
    installAi();
    if (!/^\/print(\/|$)/.test(appPath(location.pathname)) && !location.hash.startsWith("#/print/")) return live();
  });

  $effect(() => {
    const e = page.url.searchParams.get("e");
    if (e && e !== S.e) void setEntity(e);
  });
  $effect(() => {
    if (S.setup && !path.startsWith("/setup") && !path.startsWith("/dev")) void goto("/setup");
  });
  $effect(() => {
    const curToast = S.toast;
    if (!curToast) return;
    toastValue = curToast.action?.value ?? "";
    toastTimer = setTimeout(() => S.toast?.id === curToast.id && (S.toast = null), curToast.action ? 12000 : 3500);
    return () => clearTimeout(toastTimer);
  });
  const runToast = () => {
    S.toast?.action?.run(toastValue);
    S.toast = null;
  };

  function onkeydown(e: KeyboardEvent) {
    const el = e.target as HTMLElement | null;
    if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.code === "KeyE") {
      e.preventDefault();
      setPrivate();
    } else if (switcher && e.key === "Escape") {
      closeSwitcher();
    } else if (
      inSettings &&
      e.key === "Escape" &&
      !S.cmd &&
      !S.drawer &&
      !document.querySelector("dialog[open], [popover]:popover-open") &&
      !el?.matches?.("input, textarea, select")
    ) {
      e.preventDefault();
      void goto(lastAppPath);
    } else if ((e.key === "Enter" || e.key === " ") && el?.matches?.("tr[tabindex]")) {
      e.preventDefault();
      el.click();
    }
  }
</script>

<svelte:window
  {onkeydown}
  ondragenter={(e) => hasFiles(e) && dragging++}
  ondragleave={(e) => hasFiles(e) && dragging--}
  ondragover={(e) => hasFiles(e) && e.preventDefault()}
  ondrop={(e) => {
    if (!hasFiles(e) || bare) return;
    e.preventDefault();
    dragging = 0;
    void upload([...e.dataTransfer!.files]);
  }}
/>

{#key I.lang}
  {#if bare}
    {@render children()}
  {:else}
    <a href="#main" class="sr-only z-50 rounded-lg bg-panel px-3 py-2 text-[14px] text-ink shadow-[var(--shadow)] focus:not-sr-only focus:fixed focus:start-3 focus:top-3">{t("nav.skip")}</a>
    <div class="min-h-screen md:flex">
      {#if inSettings}
        <!-- Dedicated Settings & Plumbing shell (Esc returns to the daily workspace) -->
        <aside class="flex min-w-0 shrink-0 flex-col border-line bg-side max-md:border-b md:fixed md:inset-y-0 md:start-0 md:w-[240px] md:overflow-y-auto md:border-e">
          <div class="flex items-center justify-between gap-2 px-3 pt-3">
            <a
              href={url(lastAppPath)}
              class="inline-flex h-8 items-center gap-1.5 rounded-lg px-2 text-[14px] font-medium text-ink-2 outline-none transition-colors hover:bg-hover hover:text-ink focus-visible:ring-2 focus-visible:ring-accent/50"
            >
              <Icon name="chevron-left" size={15} class="flip-rtl text-sub" />
              <span>{t("nav.backToApp")}</span>
            </a>
            <kbd class="rounded border border-line px-1.5 text-[11px] leading-5 text-faint max-md:hidden">Esc</kbd>
          </div>

          <div class="px-3 pt-2.5 max-md:hidden">
            <div class="relative flex items-center">
              <Icon name="search" size={14} class="pointer-events-none absolute start-2.5 text-sub" />
              <input
                type="search"
                bind:value={settingsQuery}
                placeholder={t("settings.nav.search")}
                aria-label={t("settings.nav.search")}
                class="h-8 w-full rounded-lg bg-panel ps-8 pe-2.5 text-[13px] text-ink shadow-[0_0_0_1px_var(--color-line)] outline-none placeholder:text-faint focus:shadow-[0_0_0_1.5px_var(--color-ink)]"
              />
            </div>
          </div>

          <nav aria-label={t("nav.settings")} class="flex gap-1 px-3 py-3 max-md:overflow-x-auto md:flex-col md:gap-4">
            {#each filteredSettings as grp (grp.label)}
              <div class="flex gap-0.5 md:flex-col">
                <div class="px-2.5 pb-1 text-[11px] font-medium text-faint max-md:hidden">{grp.label}</div>
                {#each grp.items as it (it.href)}
                  {@const on = matches([it.href])}
                  <a
                    href={url(it.href)}
                    aria-current={on ? "page" : undefined}
                    class="flex h-8 shrink-0 items-center gap-2.5 rounded-lg px-2.5 text-[14px] whitespace-nowrap outline-none transition-colors focus-visible:ring-2 focus-visible:ring-accent/50 {on
                      ? 'bg-panel font-medium text-ink shadow-[0_1px_2px_rgb(0_0_0/0.06),0_0_0_1px_var(--color-line)]'
                      : 'text-ink-2 hover:bg-hover hover:text-ink'}"
                  >
                    <Icon name={it.icon} size={15} class={on ? "text-ink" : "text-sub"} />
                    <span>{it.label}</span>
                  </a>
                {/each}
              </div>
            {/each}
          </nav>

          <div class="mt-auto border-t border-line px-3 py-2.5 text-[12px] text-sub max-md:hidden">
            <span class="me-1">{ent().flag ?? "📒"}</span><span dir="auto">{ent().short ?? "OpenBooks"}</span> · {ent().currency ?? ""}
          </div>
        </aside>
      {:else}
        <!-- Lean Daily Command-Center Sidebar: 5 destinations + live accounts snapshot -->
        <aside class="flex min-w-0 shrink-0 flex-col border-line bg-side max-md:border-b md:fixed md:inset-y-0 md:start-0 md:w-[232px] md:overflow-y-auto md:border-e">
          <div class="flex items-center gap-1.5 px-3 pt-3">
            <!-- Entity switcher -->
            <div class="relative min-w-0 flex-1">
              <button
                bind:this={switchBtn}
                onclick={() => (switcher = !switcher)}
                class="flex min-h-10 w-full items-center gap-2.5 rounded-lg px-2 py-1 text-start outline-none transition-colors hover:bg-hover focus-visible:ring-2 focus-visible:ring-accent/50"
                aria-expanded={switcher}
                aria-haspopup="menu"
              >
                <span class="grid size-7 shrink-0 place-items-center rounded-md bg-panel text-[14px] shadow-[0_0_0_1px_var(--color-line)]">{ent().flag ?? "📒"}</span>
                <span class="min-w-0 flex-1">
                  <span class="ui-align block truncate text-[14px] font-medium leading-5 text-ink" dir="auto">{ent().short ?? "OpenBooks"}</span>
                  <span class="block truncate text-[12px] leading-4 text-sub">{S.data ? `${bizLabel()} · ${ent().currency ?? ""}` : t("common.loading")}</span>
                </span>
                {#if S.busy}<span class="size-2 shrink-0 animate-pulse rounded-full bg-accent"></span>{:else}<Icon name="sort" size={14} class="text-sub" />{/if}
              </button>
              {#if switcher}
                <div class="fixed inset-0 z-40" onclick={closeSwitcher} aria-hidden="true"></div>
                <div role="menu" class="absolute inset-x-0 top-full z-50 mt-1 rounded-xl border border-line-strong bg-panel p-1 shadow-[var(--shadow)]">
                  {#each S.data?.entities ?? [] as e (e.id)}
                    <button
                      role="menuitem"
                      onclick={() => {
                        closeSwitcher();
                        void setEntity(e.id);
                        void goto("/home");
                      }}
                      class="flex min-h-10 w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-start text-[14px] outline-none hover:bg-hover focus-visible:bg-hover {e.id === S.e ? 'font-medium text-ink' : 'text-ink-2'}"
                    >
                      <span>{e.flag ?? "📒"}</span>
                      <span class="ui-align min-w-0 flex-1 break-words" dir="auto">{e.short}</span>
                      <span class="shrink-0 text-[12px] text-sub">{e.currency}</span>
                      {#if e.id === S.e}<Icon name="tick" size={14} class="text-ink" />{/if}
                    </button>
                  {/each}
                  <div class="my-1 border-t border-line"></div>
                  <button
                    role="menuitem"
                    onclick={() => {
                      closeSwitcher();
                      void goto("/setup");
                    }}
                    class="flex h-9 w-full items-center gap-2.5 rounded-lg px-2.5 text-start text-[14px] text-sub outline-none hover:bg-hover hover:text-ink focus-visible:bg-hover"
                  >
                    <Icon name="plus" size={15} />{t("app.addBusiness")}
                  </button>
                </div>
              {/if}
            </div>
            <button
              onclick={() => setPrivate()}
              aria-pressed={PV.on}
              aria-label={t("privacy.toggle")}
              aria-keyshortcuts="Meta+Shift+E Control+Shift+E"
              title="{t('privacy.toggle')} ({isMac ? '⌘⇧E' : 'Ctrl+Shift+E'})"
              class="grid size-8 shrink-0 place-items-center rounded-lg outline-none transition-colors focus-visible:ring-2 focus-visible:ring-accent/50 {PV.on
                ? 'bg-ink text-bg'
                : 'text-sub hover:bg-hover hover:text-ink'}"
            ><Icon name={PV.on ? "eye-off" : "eye"} size={15} /></button>
          </div>

          <div class="px-3 pt-2">
            <button
              onclick={() => (S.cmd = true)}
              aria-keyshortcuts="Meta+K Control+K"
              class="flex h-8 w-full items-center gap-2 rounded-lg bg-panel px-2.5 text-[13px] text-sub shadow-[0_0_0_1px_var(--color-line)] outline-none transition-colors hover:text-ink focus-visible:ring-2 focus-visible:ring-accent/50"
            >
              <Icon name="search" size={14} /><span class="flex-1 truncate text-start">{t("cmd.searchOrAsk")}</span>
              <kbd class="rounded border border-line px-1 text-[11px] leading-4 text-faint max-md:hidden">{isMac ? "⌘" : "Ctrl "}K</kbd>
            </button>
          </div>

          <nav aria-label={t("nav.main")} class="flex gap-0.5 px-3 pt-3 max-md:overflow-x-auto max-md:pb-2.5 md:flex-col">
            {#each PRIMARY_NAV as it (it.href)}
              {@const on = matches(it.match)}
              <a
                href={url(it.href)}
                aria-current={on ? "page" : undefined}
                class="flex h-9 shrink-0 items-center gap-2.5 rounded-lg px-2.5 text-[14px] whitespace-nowrap outline-none transition-colors focus-visible:ring-2 focus-visible:ring-accent/50 {on
                  ? 'bg-panel font-medium text-ink shadow-[0_1px_2px_rgb(0_0_0/0.06),0_0_0_1px_var(--color-line)]'
                  : 'text-ink-2 hover:bg-hover hover:text-ink'}"
              >
                <Icon name={it.icon} size={16} class={on ? "text-ink" : "text-sub"} />
                <span>{it.label}</span>
                {#if it.badge}<span class="ms-auto rounded-full bg-warn/15 px-1.5 text-[11px] font-medium leading-[18px] text-warn num">{it.badge}</span>{/if}
              </a>
            {/each}
            <a
              href={url("/settings")}
              class="flex h-9 shrink-0 items-center gap-2.5 rounded-lg px-2.5 text-[14px] whitespace-nowrap text-ink-2 outline-none transition-colors hover:bg-hover hover:text-ink focus-visible:ring-2 focus-visible:ring-accent/50 md:hidden"
            >
              <Icon name="settings" size={16} class="text-sub" />
              <span>{t("nav.settings")}</span>
            </a>
          </nav>

          {#if sideAccounts.length > 0}
            <div class="mt-4 border-t border-line px-3 pt-3 max-md:hidden">
              <div class="flex items-center justify-between gap-1 px-1.5 pb-1.5">
                <button
                  type="button"
                  onclick={toggleAccts}
                  aria-expanded={acctsOpen}
                  class="flex min-w-0 flex-1 items-center gap-1 text-[12px] font-medium text-sub outline-none hover:text-ink focus-visible:ring-2 focus-visible:ring-accent/50"
                >
                  <Icon name="chevron-down" size={12} class="shrink-0 transition-transform {acctsOpen ? '' : '-rotate-90 rtl:rotate-90'}" />
                  <span class="truncate">{t("nav.sidebarAccounts")}</span>
                </button>
                <span class="text-[12px] font-medium text-ink-2 num"><Money value={sideTotal} currency={cur} cents={false} /></span>
                <a
                  href={url("/connections")}
                  aria-label={t("nav.connections")}
                  title={t("nav.connections")}
                  class="grid size-5 shrink-0 place-items-center rounded text-sub hover:bg-hover hover:text-ink"
                ><Icon name="plus" size={13} /></a>
              </div>
              {#if acctsOpen}
                <ul class="space-y-0.5">
                  {#each sideAccounts.slice(0, 7) as [name, val] (name)}
                    <li>
                      <a
                        href={url(`/transactions/account:${encodeURIComponent(name)}`)}
                        class="flex h-7 items-center justify-between gap-2 rounded-md px-2 text-[13px] text-ink-2 outline-none transition-colors hover:bg-hover hover:text-ink focus-visible:ring-2 focus-visible:ring-accent/50"
                      >
                        <span class="min-w-0 truncate" dir="auto">{name}</span>
                        <span class="shrink-0 text-[12px] num {val < 0 ? 'text-sub' : 'text-ink-2'}"><Money value={val} currency={cur} cents={false} /></span>
                      </a>
                    </li>
                  {/each}
                </ul>
              {/if}
            </div>
          {/if}

          <div class="mt-auto space-y-0.5 border-t border-line px-3 py-2.5 max-md:hidden">
            <label
              class="flex h-8 cursor-pointer items-center gap-2.5 rounded-lg px-2.5 text-[14px] text-ink-2 focus-within:ring-2 focus-within:ring-accent/50 hover:bg-hover hover:text-ink"
            >
              <Icon name="upload" size={15} class="text-sub" /><span>{t("common.import")}</span>
              <input type="file" multiple accept=".pdf,.csv,.json" class="sr-only" onchange={(e) => upload([...(e.currentTarget.files ?? [])])} />
            </label>
            <a
              href={url("/settings")}
              class="flex h-8 items-center gap-2.5 rounded-lg px-2.5 text-[14px] text-ink-2 outline-none transition-colors hover:bg-hover hover:text-ink focus-visible:ring-2 focus-visible:ring-accent/50"
            >
              <Icon name="settings" size={15} class="text-sub" /><span>{t("nav.settings")}</span>
            </a>
          </div>
        </aside>
      {/if}

      <main id="main" tabindex="-1" class="min-w-0 flex-1 pb-24 outline-none {inSettings ? 'md:ms-[240px]' : 'md:ms-[232px]'}">
        {#if DEMO}
          <div class="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 border-b border-line bg-panel px-4 py-2 text-center text-[13px] text-ink-2">
            <span>{t("demo.banner")}</span>
            <a class="whitespace-nowrap font-medium text-accent-ink outline-none hover:underline focus-visible:ring-2 focus-visible:ring-accent/50" href="https://github.com/DerpcatMusic/openbooks">{t("demo.get")}</a>
          </div>
        {/if}
        {#if LOCAL}
          <div class="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 border-b border-line bg-panel px-4 py-2 text-center text-[13px] text-ink-2">
            <span>{t("local.banner")}</span>
            <button type="button" class="whitespace-nowrap font-medium text-accent-ink outline-none hover:underline focus-visible:ring-2 focus-visible:ring-accent/50" onclick={() => void import("#lib/local/index.ts").then((m) => m.exportBackup())}>{t("local.export")}</button>
            <label class="cursor-pointer whitespace-nowrap font-medium text-accent-ink focus-within:ring-2 focus-within:ring-accent/50 hover:underline">
              {t("local.import")}
              <input type="file" accept=".json,application/json" class="sr-only" onchange={(e) => import("#lib/local/index.ts").then((m) => m.importBackup(e.currentTarget.files![0]!)).catch(() => toast(t("local.bad"), { tone: "bad" }))} />
            </label>
          </div>
        {/if}
        {#if subTabs.length > 0 && S.data}
          <nav aria-label={t("nav.main")} class="overflow-x-auto border-b border-line bg-bg px-4 [scrollbar-width:none] sm:px-8">
            <div class="flex w-max min-w-full gap-6">
              {#each subTabs as tab (tab.href)}
                {@const on = matches(tab.match ?? [tab.href])}
                <a
                  href={url(tab.href)}
                  aria-current={on ? "page" : undefined}
                  class="relative -mb-px flex h-11 shrink-0 items-center border-b-2 text-[14px] whitespace-nowrap outline-none transition-colors focus-visible:ring-2 focus-visible:ring-accent/50 {on
                    ? 'border-ink font-medium text-ink'
                    : 'border-transparent text-sub hover:text-ink'}"
                >
                  {tab.label}
                </a>
              {/each}
            </div>
          </nav>
        {/if}
        {#if S.data}
          {#key S.e}{@render children()}{/key}
        {:else}
          <div class="py-32 text-center text-sub">{t("app.reading")}</div>
        {/if}
      </main>
    </div>

    {#if dragging > 0}
      <div class="pointer-events-none fixed inset-0 z-[70] grid place-items-center bg-bg/80 p-4 backdrop-blur-sm">
        <div class="rounded-2xl border-2 border-dashed border-ink px-10 py-8 text-center">
          <div class="text-[16px] font-medium text-ink">{t("app.drop.title")} <bdi>{ent().short}</bdi></div>
          <div class="mt-1 text-[14px] text-sub">{isUS() ? t("app.drop.us") : t("app.drop.il")} {t("app.drop.other", { year: S.year })}</div>
        </div>
      </div>
    {/if}
  {/if}

  <CommandBar />
  <TxnDrawer />
  <VaultPrompt />
  <Toaster />

  {#if S.toast}
    <!-- Action/input toast rendered in the top layer so it clears modal drawers and dialogs. -->
    <div
      role="status"
      popover="manual"
      {@attach (el: HTMLElement) => el.showPopover()}
      class="fixed inset-x-0 top-auto bottom-6 m-0 mx-auto flex w-fit max-w-[calc(100vw-32px)] items-center gap-3 rounded-[20px] border-0 bg-ink p-0 py-1.5 ps-5 pe-1.5 text-[14px] text-bg shadow-[var(--shadow)]"
    >
      <span class="min-w-0 break-words" dir="auto">{S.toast.msg}</span>
      {#if S.toast.action}
        {#if S.toast.action.value !== undefined}
          <input
            dir="auto"
            bind:value={toastValue}
            onkeydown={(e) => e.key === "Enter" && runToast()}
            onfocus={() => clearTimeout(toastTimer)}
            aria-label={S.toast.action.label}
            class="h-7 w-56 min-w-0 rounded-full border border-bg/25 bg-transparent px-3 text-bg outline-none focus:border-bg/60"
          />
        {/if}
        <button class="h-7 shrink-0 rounded-full bg-bg px-3.5 font-medium whitespace-nowrap text-ink" onclick={runToast}>{S.toast.action.label}</button>
      {/if}
      <button class="grid size-7 shrink-0 place-items-center rounded-full opacity-60 hover:opacity-100" onclick={() => (S.toast = null)} aria-label={t("common.dismiss")}>✕</button>
    </div>
  {/if}
{/key}
