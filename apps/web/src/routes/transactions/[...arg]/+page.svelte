<script lang="ts">
  // Transactions of the selected period: tabs (all / in / out / needs review), month, bank account and ledger filters, search,
  // per-row ledger account, tags, bulk categorize, bulk add/remove tag and bulk reviewed (shift-click ranges, "select similar"), CSV export.
  // Account-kind tabs (bank / credit card), how-it-was-categorized and reviewed filters; a split transaction shows one row per line.
  // A row opens the drawer. /transactions/<arg> or /transactions?q=<arg> seeds the filters: ask | month:2026-04 |
  // cat:expense:software | type:own | account:Mercury Credit | tag:<id> | kind:card | method:split | review:no; any other ?q= text becomes the search.
  // Long lists render 100 rows at a time and grow as you scroll, so thousands of rows stay fast.
  import { page } from "$app/state";
  import { goto } from "#lib/nav.ts";
  import { tick } from "svelte";
  import {
    METHODS,
    TYPES,
    activeTags,
    baseId,
    categorizeQueue,
    group,
    inPeriod,
    isCard,
    merchantGroups,
    methodOf,
    payerOf,
    setTag,
    suggestRule,
    suggestedIds,
    tagName,
    todayIso,
  } from "@openbooks/core";
  import type { TagsDoc, Txn } from "@openbooks/schema";
  import { S, ent, accounts, attachmentsOf, catLabel, catGroups, coa, typeLabel, classify, closed, closeDate, toast, suggest, mdy, period, periodLabel, tagsDoc, saveTags, reviewedDoc, setReviewed } from "#lib/stores/books.svelte.ts";
  import { t, bidi } from "#lib/i18n.svelte.ts";
  import { PageHeader, Tabs, Select, Search, Button, Badge, Menu, Money, Icon, Table, EmptyState, type Column, type SelectGroup } from "#lib/ui/index.ts";
  import { place } from "#lib/ui/position.ts";
  import CategorySelect from "#lib/txns/CategorySelect.svelte";
  import TxnDrawer from "#lib/txns/TxnDrawer.svelte";
  import IntegrityNotice from "#lib/IntegrityNotice.svelte";
  import More from "#lib/txns/More.svelte";
  import TagChip from "#lib/txns/TagChip.svelte";
  import { parseArg, inTab, inCat, inTag, inKind, inMethod, inReview, searchText, toCsv, range, type Kind, type Tab } from "#lib/txns/txns.ts";
  import type { Method } from "@openbooks/core";

  const PAGE = 100;
  let tab = $state<Tab>("all"),
    cat = $state(""),
    acct = $state(""),
    month = $state(""),
    tagF = $state(""),
    kind = $state<Kind>(""),
    method = $state<Method | "">(""),
    review = $state<"" | "no" | "yes">(""),
    q = $state(""),
    limit = $state(PAGE),
    sel = $state(new Set<string>()),
    last: string | null = null;

  // filters from the URL (also when another screen links here while this page is open)
  $effect(() => {
    const a = page.params.arg || page.url.searchParams.get("q") || "",
      f = parseArg(a);
    // anything that isn't a filter (?q=coffee) is a search
    q = /^(ask|(month|cat|type|account|tag|kind|method|review):)/.test(a) ? "" : a;
    tab = f.tab;
    cat = f.cat;
    acct = f.acct;
    month = f.month;
    tagF = f.tag;
    kind = f.kind;
    method = f.method;
    review = f.review;
  });

  const cur = $derived(ent().currency ?? "ILS");
  // plain copies, not the store's deep-reactive proxies: filtering thousands of rows per keystroke stays cheap
  const all = $derived($state.snapshot(S.data?.txns ?? []) as Txn[]);
  const yearTx = $derived.by(() => {
    const p = period();
    return all.filter((x) => inPeriod(x, p));
  });
  const scope = $derived(month ? yearTx.filter((x) => x.date.startsWith(month)) : yearTx);
  const counts = $derived.by(() => {
    let i = 0,
      o = 0,
      a = 0,
      tr = 0,
      b = 0,
      c = 0;
    for (const x of scope) {
      if (x.source !== "journal") (isCard(x.account) ? c++ : b++);
      if (x.amount > 0) i++;
      else if (x.amount < 0) o++;
      if (x.category === "ask") a++;
      if (group(x.category) === "transfer" || x.why === "auto-transfer") tr++;
    }
    return { all: scope.length, in: i, out: o, ask: a, transfers: tr, bank: b, card: c };
  });
  const TABS = $derived([
    { key: "all", label: t("txns.tab.all"), count: counts.all },
    { key: "ask", label: t("txns.tab.ask"), count: counts.ask },
    ...(counts.out ? [{ key: "in", label: t("common.moneyIn") }, { key: "out", label: t("common.moneyOut") }] : []),
    ...(counts.transfers ? [{ key: "transfers", label: t("txns.tab.transfers"), count: counts.transfers }] : []),
  ]);
  // 3-layer Mercury-style categorization queue + normalized merchant clusters for 1-click approve & rule creation
  const catSuggestions = $derived(counts.ask ? categorizeQueue(scope, all, coa()) : new Map());
  const merchantClusters = $derived(counts.ask ? merchantGroups(scope) : new Map());
  const highConfRows = $derived.by(() => {
    const out: { txn: Txn; account: string; confidence: number }[] = [];
    for (const x of scope) {
      if (x.category !== "ask" || closed(x.date)) continue;
      const s = catSuggestions.get(x.id);
      if (s && s.confidence >= 85) out.push({ txn: x, account: s.account, confidence: s.confidence });
    }
    return out;
  });
  let approvingBatch = $state(false);
  async function approveAllHighConf() {
    if (!highConfRows.length || approvingBatch) return;
    approvingBatch = true;
    try {
      const byCat = new Map<string, string[]>();
      for (const r of highConfRows) {
        const list = byCat.get(r.account) ?? [];
        list.push(r.txn.id);
        byCat.set(r.account, list);
      }
      for (const [account, ids] of byCat) {
        await classify(ids, account);
      }
      toast(t("txns.smartApprovedAll", { n: highConfRows.length }));
    } finally {
      approvingBatch = false;
    }
  }
  async function approveMerchantRule(x: Txn, account: string, rulePattern: string, clusterIds: readonly string[]) {
    const ids = clusterIds.filter((id) => {
      const row = scope.find((r) => r.id === id);
      return row && !closed(row.date);
    });
    if (!ids.length) return;
    await classify(ids, account, rulePattern.trim() || undefined);
    toast(t("txns.smartRuleSaved", { n: ids.length, cat: bidi(catLabel(account)), pattern: bidi(rulePattern) }));
  }
  const suggestForRow = (x: Txn): string[] => {
    const s = catSuggestions.get(x.id);
    const base = suggest([x]);
    if (!s) return base;
    return [...new Set([s.account, ...s.alternatives, ...base])].slice(0, 6);
  };
  // Quick Mercury-style preset date ranges
  const nowIso = todayIso();
  const thisMonthYm = nowIso.slice(0, 7);
  const lastMonthYm = (() => {
    const d = new Date(`${thisMonthYm}-01T00:00:00Z`);
    d.setUTCMonth(d.getUTCMonth() - 1);
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
  })();
  const activePreset = $derived.by(() => {
    if (month === thisMonthYm) return "thisMonth";
    if (month === lastMonthYm) return "lastMonth";
    if (!month && S.period?.from === `${S.year}-01` && S.period?.to === thisMonthYm) return "ytd";
    if (!month && !S.period) return "year";
    return "";
  });
  function applyPreset(preset: "thisMonth" | "lastMonth" | "ytd" | "year") {
    if (preset === "thisMonth") {
      S.year = +thisMonthYm.slice(0, 4);
      S.period = null;
      month = thisMonthYm;
    } else if (preset === "lastMonth") {
      S.year = +lastMonthYm.slice(0, 4);
      S.period = null;
      month = lastMonthYm;
    } else if (preset === "ytd") {
      const y = +thisMonthYm.slice(0, 4);
      S.year = y;
      S.period = { from: `${y}-01`, to: thisMonthYm };
      month = "";
    } else {
      S.period = null;
      month = "";
    }
  }
  // account kinds: shown only when the books have both bank and card accounts
  const KINDS = $derived(counts.bank && counts.card ? [{ key: "", label: t("gaps2.kind.all") }, { key: "bank", label: t("gaps2.kind.bank"), count: counts.bank }, { key: "card", label: t("gaps2.kind.card"), count: counts.card }] : []);
  // search text per row, built once per state/language rather than per keystroke
  const hay = $derived(new Map(all.map((x) => [x.id, searchText(x, catLabel(x.category))])));
  const marks = $derived($state.snapshot(reviewedDoc()) as Record<string, boolean>);
  // uncategorized rows with a suggestion, worked out once for the "Suggested" method and only when it is chosen
  const suggested = $derived(method === "suggested" ? suggestedIds(scope, all) : new Set<string>());
  const pass = (x: Txn, s: string) =>
    inTab(x, tab) && inKind(x, kind) && inMethod(x, method, suggested) && inReview(x, review, marks) && inCat(x, cat) && inTag(x, tagF) && (!acct || x.account === acct) && (!s || hay.get(x.id)?.includes(s));
  const rows = $derived.by(() => {
    const s = q.trim().toLowerCase();
    // newest first; same-day rows (a split's parts) keep their ledger order
    return scope.filter((x) => pass(x, s)).toSorted((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
  });
  const shown = $derived(rows.slice(0, limit));
  // nothing here: which other tax years have matches (Review's "table view" links here with every year's uncategorized rows)
  const elsewhere = $derived.by(() => {
    if (rows.length) return [];
    const s = q.trim().toLowerCase(),
      ys = new Set<number>();
    for (const x of all) if (pass(x, s)) ys.add(+x.date.slice(0, 4));
    ys.delete(S.year);
    return [...ys].sort((a, b) => b - a).slice(0, 3);
  });
  const total = $derived(rows.reduce((a, x) => a + x.amount, 0));
  const multi = $derived(accounts().length > 1);

  // a narrow tab strip scrolls: keep the active tab in view (e.g. "Needs review" from /transactions/ask on a phone)
  $effect(() => {
    void [tab, TABS.length];
    void tick().then(() => document.querySelector('[data-ui="tabs"] [role="tab"][aria-selected="true"]')?.scrollIntoView({ block: "nearest", inline: "nearest" }));
  });
  // back to the first page whenever the filters change
  $effect(() => {
    void [tab, cat, acct, month, q, tagF, kind, method, review];
    limit = PAGE;
  });

  // ---------- selection ----------
  // rows in a closed period (on or before the close date) can't be selected or re-filed
  const pickable = $derived(rows.filter((x) => !closed(x.date)));
  const selected = $derived(pickable.filter((x) => sel.has(x.id)));
  // only stored transactions take a ledger account here: a split's lines are edited in the drawer, journal lines in the journal
  const classifiable = $derived(selected.filter((x) => x.why !== "split" && x.source !== "journal"));
  const allReviewed = $derived(selected.length > 0 && selected.every((x) => marks[baseId(x.id)]));
  const noneReviewed = $derived(selected.every((x) => !marks[baseId(x.id)]));
  const allOn = $derived(pickable.length > 0 && selected.length === pickable.length);
  // the same counterparty as anything selected, within the current filters
  const similar = $derived.by(() => {
    if (!selected.length) return [];
    const ks = new Set(selected.map(payerOf));
    return pickable.filter((x) => ks.has(payerOf(x)));
  });
  // the bulk bar's height lifts toasts above it (Toaster reads --toast-lift)
  let barH = $state(0);
  $effect(() => {
    document.documentElement.style.setProperty("--toast-lift", selected.length ? `${barH + 8}px` : "0px");
    return () => document.documentElement.style.removeProperty("--toast-lift");
  });
  // ---------- tags: filter, column, bulk add/remove ----------
  const tg = $derived($state.snapshot(tagsDoc()) as TagsDoc);
  // deactivated tags leave the pickers (a filter that is already on one keeps it)
  const live = $derived(activeTags(tg).concat(tg.tags.filter((g) => g.inactive && g.id === tagF)));
  const TAG_FILTER = $derived([{ value: "", label: t("tags.allTags") }, ...live.map((g) => ({ value: g.id, label: g.name }))]);
  const tagOf = (id: string) => tg.tags.find((g) => g.id === id);
  // "remove" offers the tags the selection carries by hand (a tag a rule adds can't be removed here)
  const carried = $derived(new Set(selected.flatMap((x) => tg.on[baseId(x.id)] ?? [])));
  const ADD = $derived([{ value: "", label: t("tags.addTo") }, ...activeTags(tg).map((g) => ({ value: g.id, label: g.name }))]);
  const REMOVE = $derived([{ value: "", label: t("tags.removeFrom") }, ...tg.tags.filter((g) => carried.has(g.id)).map((g) => ({ value: g.id, label: g.name }))]);
  let addPick = $state(""),
    removePick = $state("");
  async function tagSelected(tag: string, on: boolean) {
    if (!tag) return;
    const ids = [...new Set(selected.map((x) => baseId(x.id)))];
    await saveTags(setTag(tg, ids, tag, on));
    addPick = removePick = "";
    toast(t(on ? "tags.toast.added" : "tags.toast.removed", { n: ids.length, tag: bidi(tagName(tg, tag)) }));
  }
  async function review_(on: boolean) {
    const ids = [...new Set(selected.map((x) => baseId(x.id)))];
    await setReviewed(ids, on);
    toast(t(on ? "gaps2.toast.reviewed" : "gaps2.toast.unreviewed", { n: ids.length }));
    clear();
  }
  // R / U mark the selection reviewed / not reviewed (not while typing)
  function keys(e: KeyboardEvent) {
    const el = e.target as HTMLElement | null;
    if (e.metaKey || e.ctrlKey || e.altKey || !selected.length || el?.closest("input, textarea, select, [contenteditable], dialog")) return;
    const k = e.code === "KeyR" ? true : e.code === "KeyU" ? false : null;
    if (k === null || (k ? allReviewed : noneReviewed)) return;
    e.preventDefault();
    void review_(k);
  }
  function toggle(x: Txn, e: MouseEvent) {
    const s = new Set(sel),
      on = !s.has(x.id),
      ids = e.shiftKey
        ? range(
            rows.map((r) => r.id),
            last,
            x.id,
          )
        : [x.id];
    for (const id of ids) {
      if (!pickable.some((r) => r.id === id)) continue;
      if (on) s.add(id);
      else s.delete(id);
    }
    last = x.id;
    sel = s;
  }
  const clear = () => {
    sel = new Set();
    last = null;
  };

  async function apply(picked: readonly Txn[], category: string) {
    const ts = picked.filter((x) => x.why !== "split" && x.source !== "journal");
    if (!ts.length) return;
    const ids = ts.map((x) => x.id);
    await classify(ids, category);
    clear();
    toast(t("txns.toast.applied", { n: ts.length, cat: bidi(catLabel(category)) }), {
      label: t("txns.createRule"),
      value: suggestRule(ts),
      run: (m) => void (m.trim() && classify(ids, category, m.trim())),
    });
  }

  // ---------- filters ----------
  // one picker for the tax year (the store's S.year, shared with every screen) and a month inside the period
  const PERIODS = $derived.by((): SelectGroup[] => [
    {
      label: t("txn34.year"),
      options: [...(S.period ? [{ value: "", label: periodLabel() }] : []), ...(S.data?.years ?? []).toReversed().map((y) => ({ value: `y:${y}`, label: String(y) }))],
    },
    {
      label: t("txns.filter.month"),
      options: [...new Set(yearTx.map((x) => x.date.slice(0, 7)))].reverse().map((m) => ({ value: m, label: periodLabel({ from: m, to: m }) })),
    },
  ]);
  const periodValue = $derived(month || (S.period ? "" : `y:${S.year}`));
  function setPeriod(v: string) {
    if (v.startsWith("y:")) {
      S.year = +v.slice(2);
      S.period = null;
      month = "";
    } else month = v;
  }
  const METHOD_OPTIONS = $derived([{ value: "", label: t("gaps2.method.all") }, ...METHODS.map((m) => ({ value: m, label: t(`gaps2.method.${m}`) }))]);
  const REVIEW_OPTIONS = $derived([{ value: "", label: t("gaps2.review.all") }, { value: "no", label: t("gaps2.review.no") }, { value: "yes", label: t("gaps2.review.yes") }]);
  const ACCTS = $derived([{ value: "", label: t("txns.allAccounts") }, ...accounts().map((a) => ({ value: a, label: a }))]);
  const LEDGER = $derived.by((): SelectGroup[] => {
    const used = new Set(all.map((x) => group(x.category)));
    return [
      {
        label: t("txns.accountTypes"),
        options: [{ value: "", label: t("txns.allLedger") }, ...Object.keys(TYPES).filter((g) => used.has(g)).map((g) => ({ value: `type:${g}`, label: typeLabel(g) }))],
      },
      ...catGroups(),
    ];
  });

  const KIND_OPTIONS = $derived(KINDS.map((k) => ({ value: k.key, label: k.label })));
  const activeFilterCount = $derived(
    Number(!!month) + Number(!!acct) + Number(!!cat) + Number(!!tagF) + Number(!!kind) + Number(!!method) + Number(!!review),
  );
  function clearFilters() {
    month = "";
    acct = "";
    cat = "";
    tagF = "";
    kind = "";
    method = "";
    review = "";
  }
  let filterBtn = $state<HTMLButtonElement>(),
    filterPop = $state<HTMLElement>(),
    filterOpen = $state(false);
  function onFilterToggle(e: ToggleEvent) {
    filterOpen = e.newState === "open";
    if (!filterOpen || !filterBtn || !filterPop) return;
    const r = filterBtn.getBoundingClientRect();
    const rtl = getComputedStyle(filterBtn).direction === "rtl";
    const p = place(r, { width: filterPop.offsetWidth, height: filterPop.offsetHeight }, { width: innerWidth, height: innerHeight }, { align: "end", rtl });
    filterPop.style.top = `${p.top}px`;
    filterPop.style.left = `${p.left}px`;
  }

  function exportCsv() {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([toCsv(rows, catLabel)], { type: "text/csv;charset=utf-8" }));
    a.download = "transactions.csv";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  const columns = $derived<Column<Txn>[]>([
    { key: "sel", label: t("txn34.selectCol"), hideLabel: true, class: "w-10" },
    { key: "date", label: t("common.date"), class: "text-sub" },
    ...(multi ? [{ key: "account", label: t("common.account"), class: "text-sub max-sm:hidden" }] : []),
    { key: "cat", label: t("common.ledgerAccount") },
    { key: "desc", label: t("common.description"), wrap: true },
    ...(tg.tags.length ? [{ key: "tags", label: t("tags.col"), class: "max-xl:hidden" }] : []),
    { key: "amount", label: t("common.amount"), numeric: true },
  ]);
  const why = (x: Txn) => (x.why === "manual" ? t("txns.why.manual") : x.why === "split" ? t("gaps2.why.split") : x.why === "auto-transfer" ? t("txn.by.auto") : x.why ? t("txns.why.rule", { rule: bidi(x.why) }) : t("txns.why.none"));
</script>

<PageHeader title={t("nav.transactions")}>
  {#snippet actions()}
    {#if counts.ask}<Button variant="primary" size="sm" icon="sparkle" href="/review">{t("txns.review", { n: counts.ask })}</Button>{/if}
    <Menu
      label={t("txns.more")}
      items={[
        { label: t("common.export"), icon: "download", disabled: !rows.length, onselect: exportCsv },
        { label: t("nav.rules"), icon: "rules", onselect: () => void goto("/rules") },
        { label: t("nav.tags"), icon: "tag", onselect: () => void goto("/tags") },
        { label: t("nav.reconciliation"), icon: "check", onselect: () => void goto("/reconciliation") },
        { label: t("common.import"), icon: "upload", onselect: () => void goto("/documents") },
      ]}
    />
  {/snippet}
  <Tabs items={TABS} bind:value={tab} label={t("nav.transactions")} class="mt-2" onchange={clear} />
  <div class="flex flex-wrap items-center gap-2 py-3">
    <Search bind:value={q} label={t("common.search")} class="min-w-48 flex-1 sm:max-w-sm" />
    <Select variant="pill" icon="calendar" label={t("txns.filter.month")} value={periodValue} groups={PERIODS} onchange={setPeriod} />
    <div class="hidden items-center gap-1 rounded-full bg-fill/80 p-0.5 lg:inline-flex" role="group" aria-label={t("txns.presetsLabel")}>
      {#each [
        { k: "thisMonth", label: t("txns.preset.thisMonth") },
        { k: "lastMonth", label: t("txns.preset.lastMonth") },
        { k: "ytd", label: t("txns.preset.ytd") },
        { k: "year", label: String(S.year) },
      ] as const as pr (pr.k)}
        <button
          type="button"
          onclick={() => applyPreset(pr.k)}
          class="h-7 rounded-full px-2.5 text-[12px] font-medium transition-colors {activePreset === pr.k
            ? 'bg-panel text-ink shadow-[0_1px_2px_rgb(0_0_0/0.08)]'
            : 'text-sub hover:text-ink'}"
        >{pr.label}</button>
      {/each}
    </div>
    <button
      bind:this={filterBtn}
      type="button"
      popovertarget="txn-filters"
      aria-expanded={filterOpen}
      aria-controls="txn-filters"
      class="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full px-3.5 text-[14px] font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-accent/50 {activeFilterCount
        ? 'bg-ink text-bg hover:opacity-90'
        : 'bg-panel text-ink-2 shadow-[0_0_0_1px_var(--color-line-strong)] hover:bg-hover hover:text-ink'}"
    >
      <Icon name="filter" size={14} />
      <span>{t("txns.filters")}</span>
      {#if activeFilterCount}<span class="num rounded-full bg-bg/20 px-1.5 text-[11px] leading-[18px]">{activeFilterCount}</span>{/if}
    </button>
    {#if activeFilterCount}
      <button type="button" onclick={clearFilters} class="text-[13px] font-medium text-sub hover:text-ink">{t("txns.filtersClear")}</button>
    {/if}
  </div>

  {#if activeFilterCount}
    <div class="flex flex-wrap items-center gap-1.5 pb-2.5 text-[12px]">
      {#if acct}
        <button type="button" onclick={() => (acct = "")} class="inline-flex items-center gap-1 rounded-full bg-fill px-2.5 py-1 text-ink-2 hover:bg-line-strong">
          <span dir="auto">{acct}</span><Icon name="x" size={12} />
        </button>
      {/if}
      {#if cat}
        <button type="button" onclick={() => (cat = "")} class="inline-flex items-center gap-1 rounded-full bg-fill px-2.5 py-1 text-ink-2 hover:bg-line-strong">
          <span>{cat.startsWith("type:") ? typeLabel(cat.slice(5)) : catLabel(cat)}</span><Icon name="x" size={12} />
        </button>
      {/if}
      {#if kind}
        <button type="button" onclick={() => (kind = "")} class="inline-flex items-center gap-1 rounded-full bg-fill px-2.5 py-1 text-ink-2 hover:bg-line-strong">
          <span>{KIND_OPTIONS.find((o) => o.value === kind)?.label ?? kind}</span><Icon name="x" size={12} />
        </button>
      {/if}
      {#if tagF}
        <button type="button" onclick={() => (tagF = "")} class="inline-flex items-center gap-1 rounded-full bg-fill px-2.5 py-1 text-ink-2 hover:bg-line-strong">
          <span>{TAG_FILTER.find((o) => o.value === tagF)?.label ?? tagF}</span><Icon name="x" size={12} />
        </button>
      {/if}
      {#if method}
        <button type="button" onclick={() => (method = "")} class="inline-flex items-center gap-1 rounded-full bg-fill px-2.5 py-1 text-ink-2 hover:bg-line-strong">
          <span>{METHOD_OPTIONS.find((o) => o.value === method)?.label ?? method}</span><Icon name="x" size={12} />
        </button>
      {/if}
      {#if review}
        <button type="button" onclick={() => (review = "")} class="inline-flex items-center gap-1 rounded-full bg-fill px-2.5 py-1 text-ink-2 hover:bg-line-strong">
          <span>{REVIEW_OPTIONS.find((o) => o.value === review)?.label ?? review}</span><Icon name="x" size={12} />
        </button>
      {/if}
    </div>
  {/if}

  <div
    bind:this={filterPop}
    id="txn-filters"
    popover="auto"
    ontoggle={onFilterToggle}
    class="fixed inset-auto m-0 w-[min(460px,calc(100vw-24px))] max-h-[min(75vh,520px)] overflow-y-auto rounded-xl border border-line-strong bg-panel p-4 text-start text-ink shadow-[var(--shadow)]"
  >
    <div class="mb-3 flex items-center justify-between gap-2">
      <span class="text-[14px] font-medium text-ink">{t("txns.filters")}</span>
      {#if activeFilterCount}
        <button type="button" onclick={clearFilters} class="text-[12px] font-medium text-sub hover:text-ink">{t("txns.filtersClear")}</button>
      {/if}
    </div>
    <div class="grid gap-3 sm:grid-cols-2">
      {#if multi}<Select label={t("txns.filter.account")} bind:value={acct} options={ACCTS} />{/if}
      {#if KINDS.length}<Select label={t("gaps2.kind.label")} bind:value={kind} options={KIND_OPTIONS} />{/if}
      <Select label={t("txns.filter.ledger")} bind:value={cat} groups={LEDGER} class="sm:col-span-2" />
      {#if live.length}<Select label={t("tags.filter")} bind:value={tagF} options={TAG_FILTER} />{/if}
      <Select label={t("gaps2.method.label")} bind:value={method} options={METHOD_OPTIONS} />
      <Select label={t("gaps2.review.label")} bind:value={review} options={REVIEW_OPTIONS} />
    </div>
  </div>
</PageHeader>
<IntegrityNotice onsplit={(ids) => (S.drawer = ids[0] ?? null)} />

{#snippet txnCell(x: Txn, k: string)}
  {#if k === "sel"}
    <input
      type="checkbox"
      checked={sel.has(x.id)}
      disabled={closed(x.date)}
      onclick={(e) => {
        e.stopPropagation();
        toggle(x, e);
      }}
      onkeydown={(e) => e.stopPropagation()}
      aria-label={t("txns.select", { desc: x.who ?? x.desc })}
      class="size-4 cursor-pointer align-middle accent-accent" />
  {:else if k === "date"}
    <span class="num">{mdy(x.date)}</span>
  {:else if k === "account"}
    <span dir="auto">{x.account}</span>
  {:else if k === "cat"}
    {@const sug = x.category === "ask" ? catSuggestions.get(x.id) : undefined}
    {@const cluster = sug ? merchantClusters.get(sug.merchantKey) : undefined}
    <div class="flex flex-wrap items-center gap-1.5">
      <span title={why(x)} class="shrink-0 text-faint"><Icon name={x.why === "manual" ? "user" : x.why === "split" ? "list" : x.why ? "rules" : "alert"} size={13} /></span>
      {#if x.source === "journal"}
        <span class="text-ink-2">{catLabel(x.category)}</span>
      {:else if x.why === "split"}
        <span class="flex flex-wrap items-center gap-1.5 text-ink-2">{catLabel(x.category)}<Badge size="sm" tone="accent">{t("gaps2.split.part", { i: +x.id.split("~")[1]! + 1 })}</Badge></span>
      {:else if closed(x.date)}
        <span class="flex items-center gap-1.5 text-ink-2" title={t("close.locked", { date: mdy(closeDate() ?? "") })}><Icon name="lock" size={13} class="shrink-0 text-faint" />{catLabel(x.category)}</span>
      {:else}
        <CategorySelect value={x.category} onchange={(c) => apply([x], c)} suggestions={() => suggestForRow(x)} />
        {#if sug}
          <button
            type="button"
            title={t("txns.smartApproveTip", { cat: catLabel(sug.account), pct: sug.confidence })}
            onclick={(e) => {
              e.stopPropagation();
              void apply([x], sug.account);
            }}
            class="inline-flex items-center gap-1 rounded-full border border-accent/25 bg-accent/10 px-2 py-0.5 text-[11.5px] font-medium text-accent-ink transition hover:bg-accent/18"
          >
            <Icon name="tick" size={11} />
            <span class="max-w-28 truncate">{catLabel(sug.account)}</span>
            <span class="num opacity-75">{sug.confidence}%</span>
          </button>
          {#if cluster && cluster.count >= 2 && sug.rulePattern}
            <button
              type="button"
              title={t("txns.smartRuleTip", { n: cluster.count, merchant: cluster.display })}
              onclick={(e) => {
                e.stopPropagation();
                void approveMerchantRule(x, sug.account, sug.rulePattern, cluster.ids);
              }}
              class="inline-flex items-center gap-1 rounded-full border border-line-strong bg-panel px-2 py-0.5 text-[11px] font-medium text-sub transition hover:border-accent/40 hover:text-ink"
            >
              <Icon name="rules" size={10} />
              <span class="num">{t("txns.smartRuleBtn", { n: cluster.count })}</span>
            </button>
          {/if}
        {/if}
      {/if}
    </div>
  {:else if k === "desc"}
    {@const attCount = attachmentsOf(x.id).length}
    <div class="ui-align text-ink [overflow-wrap:anywhere]" dir="auto">
      {#if marks[baseId(x.id)]}<span title={t("gaps2.reviewed")} class="me-1 inline-block align-middle text-good"><Icon name="check" size={13} /><span class="sr-only">{t("gaps2.reviewed")}</span></span>{/if}{x.memo && x.why === "split" ? `${x.who ?? x.desc} · ${x.memo}` : (x.who ?? x.desc)}{#if attCount}<span title={t("txns.receiptAttached", { n: attCount })} class="ms-1.5 inline-flex items-center gap-0.5 rounded bg-good/12 px-1 py-0.5 align-middle text-[10.5px] font-medium text-good"><Icon name="file" size={10} />{#if attCount > 1}<span class="num">{attCount}</span>{/if}</span>{/if}
    {#if x.tags?.length}<span class="mt-1 flex flex-wrap gap-1 xl:hidden">{#each x.tags as id (id)}{@const g = tagOf(id)}{#if g}<TagChip name={g.name} color={g.color} />{/if}{/each}</span>{/if}
    </div>
  {:else if k === "tags"}
    <span class="flex flex-wrap gap-1">
      {#each x.tags ?? [] as id (id)}{@const g = tagOf(id)}{#if g}<TagChip name={g.name} color={g.color} />{/if}{/each}
    </span>
  {:else}
    <Money value={x.amount} currency={cur} plus class={x.amount > 0 ? "text-good" : "text-ink"} />
  {/if}
{/snippet}

{#if highConfRows.length}
  <div class="px-4 pb-3 sm:px-8">
    <div class="flex flex-wrap items-center gap-3 rounded-2xl border border-accent/25 bg-accent/7 px-4 py-2.5 text-[13.5px]">
      <span class="grid size-7 shrink-0 place-items-center rounded-full bg-accent/15 text-accent-ink"><Icon name="sparkle" size={14} /></span>
      <span class="min-w-0 flex-1 text-ink">{t("txns.smartBanner", { n: highConfRows.length })}</span>
      <div class="flex items-center gap-2">
        {#if tab !== "ask"}
          <Button size="sm" variant="ghost" onclick={() => (tab = "ask")}>{t("txns.tab.ask")} ({counts.ask})</Button>
        {/if}
        <Button size="sm" variant="primary" icon="tick" loading={approvingBatch} onclick={() => void approveAllHighConf()}>
          {t("txns.smartApproveAll", { n: highConfRows.length })}
        </Button>
      </div>
    </div>
  </div>
{/if}

{#if rows.length}
  <div class="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 pb-2 text-[14px] text-sub sm:px-8">
    <label class="flex min-h-8 cursor-pointer items-center gap-2">
      <input
        type="checkbox"
        checked={allOn}
        indeterminate={!!selected.length && !allOn}
        onchange={() => (allOn ? clear() : (sel = new Set(pickable.map((x) => x.id))))}
        class="size-4 shrink-0 cursor-pointer accent-accent" />
      {t("txns.selectAll")}
    </label>
    <span class="ms-auto num">{t("common.transactions", { n: rows.length })} · <Money value={total} currency={cur} /></span>
  </div>
  <div class="px-4 sm:px-8">
    <Table {columns} rows={shown} key={(x) => x.id} caption={t("nav.transactions")} onrowclick={(x) => (S.drawer = x.id)} selected={(x) => sel.has(x.id)} class="panel max-sm:hidden">
      {#snippet cell(x, c)}{@render txnCell(x, c.key)}{/snippet}
    </Table>
    <!-- phones: description and amount on top, date, ledger account and tags under them (a 5-column table would hide Amount off-screen) -->
    <ul class="panel divide-y divide-line overflow-hidden sm:hidden" aria-label={t("nav.transactions")}>
      {#each shown as x (x.id)}
        <li class={["flex items-start gap-3 px-3 py-3", sel.has(x.id) && "bg-accent/9"]}>
          <div class="pt-0.5">{@render txnCell(x, "sel")}</div>
          <div class="min-w-0 flex-1 space-y-1.5">
            <button type="button" class="flex w-full items-baseline gap-3 text-start outline-none focus-visible:ring-2 focus-visible:ring-accent/50" onclick={() => (S.drawer = x.id)}>
              <span class="min-w-0 flex-1">{@render txnCell(x, "desc")}</span>
              <span class="shrink-0">{@render txnCell(x, "amount")}</span>
            </button>
            <div class="flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-sub">
              {@render txnCell(x, "date")}
              {@render txnCell(x, "cat")}
            </div>
          </div>
        </li>
      {/each}
    </ul>
    <More shown={shown.length} total={rows.length} onmore={() => (limit += PAGE)} />
  </div>
{:else}
  <EmptyState icon="search" title={t("txns.empty")} text={t("txns.emptyText", { period: periodLabel(month ? { from: month, to: month } : period()) })}>
    {#each elsewhere as y (y)}<Button variant="primary" onclick={() => setPeriod(`y:${y}`)}>{t("txn34.showYear", { year: y })}</Button>{/each}
    {#if tab !== "all" || cat || acct || month || q || tagF || kind || method || review}
      <Button
        onclick={() => {
          q = "";
          void goto("/transactions");
          tab = "all";
          cat = acct = month = tagF = kind = method = review = "";
        }}>{t("txn34.clearFilters")}</Button>
    {/if}
  </EmptyState>
{/if}

{#if selected.length}
  <div
    bind:clientHeight={barH}
    role="region"
    aria-label={t("txns.bulk")}
    class="fixed inset-x-4 bottom-4 z-30 mx-auto flex w-fit max-w-[calc(100vw-32px)] flex-wrap items-center justify-center gap-x-3 gap-y-2 rounded-3xl border border-line bg-panel py-2 ps-5 pe-2 text-[14px] shadow-[var(--shadow)] md:start-[256px]">
    <span class="whitespace-nowrap text-ink">{t("txns.selected", { n: selected.length })}</span>
    <span class="text-sub"><Money value={selected.reduce((a, x) => a + x.amount, 0)} currency={cur} /></span>
    <span class="h-5 w-px bg-line max-sm:hidden"></span>
    {#if classifiable.length}<CategorySelect value="" variant="pill" placeholder={t("txns.setLedger")} label={t("txns.setLedger")} onchange={(c) => apply(classifiable, c)} suggestions={() => suggest(classifiable)} />{/if}
    {#if !allReviewed}<Button size="sm" icon="check" onclick={() => review_(true)}>{t("gaps2.markReviewed")}</Button>{/if}
    {#if !noneReviewed}<Button size="sm" onclick={() => review_(false)}>{t("gaps2.markUnreviewed")}</Button>{/if}
    {#if live.length}
      <Select variant="pill" icon="tag" label={t("tags.addTo")} bind:value={addPick} options={ADD} onchange={(v) => tagSelected(v, true)} />
      {#if carried.size}<Select variant="pill" icon="tag" label={t("tags.removeFrom")} bind:value={removePick} options={REMOVE} onchange={(v) => tagSelected(v, false)} />{/if}
    {/if}
    {#if similar.length > selected.length}
      <Button size="sm" onclick={() => (sel = new Set(similar.map((x) => x.id)))}>{t("txns.selectSimilar", { n: similar.length })}</Button>
    {/if}
    <Button variant="ghost" size="sm" onclick={clear}>{t("txns.clear")}</Button>
  </div>
{/if}

<svelte:window onkeydown={keys} />
<TxnDrawer />
