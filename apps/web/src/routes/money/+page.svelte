<script lang="ts">
  // Money: what you have now in every account of every business, how money travelled between them and what that cost, the transfers
  // to confirm, and the monthly close.
  import { serviceOf } from "@openbooks/core";
  import { api, type NetWorth } from "#lib/api.ts";
  import { t } from "#lib/i18n.svelte.ts";
  import { S, setEntity } from "#lib/stores/books.svelte.ts";
  import { goto } from "#lib/nav.ts";
  import { Badge, Button, Money, Segmented, Skeleton } from "#lib/ui/index.ts";
  import { moneyText } from "#lib/ui/money.ts";
  import { scramble } from "#lib/privacy.svelte.ts";
  import Transfers from "#lib/txns/Transfers.svelte";
  import CloseMonth from "#lib/picture/CloseMonth.svelte";
  import Journey from "#lib/picture/Journey.svelte";
  import Logo from "#lib/picture/Logo.svelte";
  import { currency, loadPicture, P, remember } from "#lib/picture/picture.svelte.ts";

  const cur = $derived(currency());
  const today = new Date().toLocaleDateString("sv-SE");
  let worth = $state<NetWorth | null>(null),
    error = $state("");
  $effect(() => {
    void S.v;
    void S.rev;
    const want = cur;
    void loadPicture(S.year, want);
    api
      .netWorth(want, `${today.slice(0, 4)}-01-01`, today)
      .then((n) => want === cur && ((worth = n), (error = "")))
      .catch((x: Error) => (error = x.message));
  });
  const total = $derived(worth ? worth.dates.map((_, i) => worth!.series.reduce((n, s) => n + s.values[i]!, 0)) : []);
  const now = $derived(total.at(-1) ?? 0);
  const moved = $derived(now - (total[0] ?? 0));
  const owed = $derived(-(worth?.series.filter((s) => s.liability).reduce((n, s) => n + s.values.at(-1)!, 0) ?? 0));
  const groups = $derived(
    (S.data?.entities ?? [])
      .map((e) => ({
        e,
        accounts: (worth?.series ?? []).filter((s) => s.entity === e.id && (Math.abs(s.last ?? 0) > 0.005 || P.flow?.txns.some((x) => x.entity === e.id && x.account === s.account))).toSorted((a, b) => b.values.at(-1)! - a.values.at(-1)!),
        blind: (worth?.excluded ?? []).filter((x) => x.entity === e.id),
      }))
      .filter((g) => g.accounts.length + g.blind.length),
  );
  const logo = (account: string) => serviceOf({ desc: account, category: "transfer:internal", amount: 1 });

  // the year's line: one point a week is plenty at this size, always with today
  const W = 1000,
    H = 120;
  const line = $derived.by(() => {
    const step = Math.max(1, Math.floor(total.length / 52)),
      v = total.filter((_, i) => i % step === 0 || i === total.length - 1);
    if (v.length < 2) return "";
    const lo = Math.min(0, ...v),
      span = Math.max(1, ...v) - lo;
    return v.map((y, i) => `${((i / (v.length - 1)) * W).toFixed(1)},${(H - 4 - ((y - lo) / span) * (H - 8)).toFixed(1)}`).join(" L");
  });

  const tr = $derived(P.flow?.transfers);
  const journeys = $derived((tr?.journeys ?? []).toSorted((a, b) => (a.legs[0]!.out.date < b.legs[0]!.out.date ? 1 : -1)));
  let shown = $state(6);
  const card = $derived(-(P.flow?.txns ?? []).filter((x) => x.category.endsWith(':credit-card')).reduce((n, x) => n + x.amount, 0));
  async function openAccount(entity: string, account: string) {
    if (entity !== S.e) await setEntity(entity);
    void goto(`/transactions/account:${encodeURIComponent(account)}`);
  }
</script>

<svelte:head><title>{t("nav.money")} · OpenBooks</title></svelte:head>
<div class="page space-y-6">
  {#if error}<p class="text-bad">{t("mon.failed", { msg: error })}</p>
  {:else if !worth}<div class="grid gap-4"><Skeleton class="h-10 w-1/2" /><Skeleton class="h-28" /><Skeleton class="h-40" /></div>
  {:else}
    <div class="flex flex-wrap items-center gap-3">
      <h1 class="display"><Money value={now} currency={worth.currency} /></h1>
      <Badge tone={moved < 0 ? "bad" : "good"}><Money value={moved} currency={worth.currency} cents={false} plus />&nbsp;{t("mon.since")}</Badge>
      {#if owed > 0.5}<Badge tone="warn" icon="card">{t("mon.owed", { amount: moneyText(scramble(owed), worth.currency, false) })}</Badge>{/if}
      <Segmented
        class="ms-auto"
        label={t("pic.currency")}
        value={cur}
        onchange={(k) => {
          P.currency = k;
          remember("ob-pic-cur", k);
        }}
        items={[...new Set([...(S.data?.entities ?? []).map((e) => e.currency ?? "USD"), cur])].map((c) => ({ key: c, label: c }))} />
    </div>
    {#if line}
      <svg viewBox="0 0 {W} {H}" preserveAspectRatio="none" class="h-28 w-full" aria-hidden="true">
        <path d="M0,{H} L{line} L{W},{H} Z" fill="var(--color-accent)" opacity="0.15" />
        <path d="M{line}" fill="none" stroke="var(--color-accent)" stroke-width="2" vector-effect="non-scaling-stroke" stroke-linejoin="round" />
      </svg>
    {/if}

    {#each groups as g (g.e.id)}
      <section class="space-y-2">
        <h2 class="flex items-baseline gap-2 font-bold"><span>{g.e.flag}</span> <bdi>{g.e.short ?? g.e.name}</bdi><span class="text-sub"><Money value={g.accounts.reduce((n, a) => n + a.values.at(-1)!, 0)} currency={worth.currency} cents={false} /></span></h2>
        <div class="tiles" style:--tile="13rem">
          {#each g.accounts as a (a.account)}
            <button type="button" onclick={() => void openAccount(a.entity, a.account)} class="panel flex items-center gap-3 p-3 text-start transition-colors hover:bg-fill">
              <Logo s={logo(a.account)} />
              <span class="min-w-0"><span class="block truncate text-s text-sub"><bdi>{a.account}</bdi></span><span class="block text-l font-bold"><Money value={a.last ?? a.values.at(-1)!} currency={a.last === undefined ? worth.currency : a.currency} /></span></span>
            </button>
          {/each}
          {#each g.blind as b (b.account)}
            <div class="panel flex items-center gap-3 p-3"><Logo s={logo(b.account)} /><span class="min-w-0"><span class="block truncate text-s text-sub"><bdi>{b.account}</bdi></span><span class="text-s">{t("mon.noBalance")}</span></span></div>
          {/each}
        </div>
      </section>
    {/each}
    <div class="flex flex-wrap items-center gap-2">
      {#if card > 1}<Button variant="primary" icon="card" href="/connections#isracard">{t("need.card.go")} · {t("need.card", { amount: moneyText(scramble(card), P.flow?.currency ?? cur, false) })}</Button>{/if}
      <Button icon="plus" href="/connections">{t("mon.connect")}</Button>
    </div>

    <Transfers everywhere />

    <section class="space-y-2">
      <h2 class="flex flex-wrap items-center gap-2 text-l font-bold">{t("mon.journeys")}
        {#if tr && journeys.length}
          <Badge><Money value={tr.moved} currency={P.flow!.currency} cents={false} />&nbsp;{t("mon.moved")}</Badge>
          <Badge tone="warn"><Money value={tr.fees} currency={P.flow!.currency} cents={false} />&nbsp;{t("mon.fees")}</Badge>
          {#if Math.abs(tr.fxSpread ?? 0) >= 1}<Badge tone={tr.fxSpread! > 0 ? "warn" : "good"}><Money value={Math.abs(tr.fxSpread!)} currency={P.flow!.currency} cents={false} />&nbsp;{t(tr.fxSpread! > 0 ? "mon.spread" : "mon.gained")}</Badge>{/if}
        {/if}
      </h2>
      {#if tr && journeys.length}
        <ul class="panel divide-y divide-line">{#each journeys.slice(0, shown) as j (j.legs[0]!.out.ref)}<Journey {j} currency={P.flow!.currency} />{/each}</ul>
        {#if journeys.length > shown}<div class="text-center"><Button variant="ghost" onclick={() => (shown += 20)}>{t("mon.more")}</Button></div>{/if}
      {:else}<p class="text-sub">{t("mon.noMoves")}</p>{/if}
    </section>
    <CloseMonth />
  {/if}
</div>
