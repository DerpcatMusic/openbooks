<script lang="ts">
  // The monthly close: is everything filed, do the banks agree, lock it. The same tool the AI uses (close_month).
  import { untrack } from "svelte";
  import { api } from "#lib/api.ts";
  import { lang, t } from "#lib/i18n.svelte.ts";
  import { load, monthYear, S, toast } from "#lib/stores/books.svelte.ts";
  import { url } from "#lib/nav.ts";
  import { Badge, Button, Icon, IconButton } from "#lib/ui/index.ts";
  import { moneyText } from "#lib/ui/money.ts";
  type Result = { month: string; ended: boolean; businesses: { entity: string; unfiled: number; mismatched: { account: string; difference: number }[]; ready: boolean; locked: boolean }[] };
  const shift = (ym: string, n: number) => new Date(Date.UTC(+ym.slice(0, 4), +ym.slice(5) - 1 + n, 1)).toISOString().slice(0, 7);
  const thisMonth = new Date().toLocaleDateString("sv-SE").slice(0, 7);
  let ym = $state(shift(thisMonth, -1)),
    r = $state<Result | null>(null),
    off = $state(false),
    busy = $state(false);
  const run = (lock = false) => api.tool<Result>(S.e, "close_month", { month: ym, ...(lock ? { lock: true } : {}) }, lang());
  $effect(() => {
    void S.v;
    void S.rev;
    const want = ym;
    untrack(() => run())
      .then((x) => want === ym && (r = x))
      .catch(() => (off = true));
  });
  const unfiled = $derived(r?.businesses.reduce((n, b) => n + b.unfiled, 0) ?? 0);
  const wrong = $derived(r?.businesses.flatMap((b) => b.mismatched) ?? []);
  const locked = $derived(!!r?.businesses.length && r.businesses.every((b) => b.locked));
  const can = $derived(!!r?.ended && !locked && r.businesses.some((b) => b.ready && !b.locked));
  async function lock() {
    busy = true;
    try {
      r = await run(true);
      if (locked) toast(t("mon.close.done", { month: monthYear(ym) }));
      await load();
    } catch (x) {
      toast(x instanceof Error ? x.message : String(x));
    }
    busy = false;
  }
</script>

{#snippet step(ok: boolean, text: string, href = "")}
  <svelte:element this={href && !ok ? "a" : "span"} href={href && !ok ? url(href) : undefined} class={["flex items-center gap-1 rounded-full px-3 py-1 text-s", ok ? "bg-good/15 text-good" : "bg-warn/15 text-warn"]}><Icon name={ok ? "tick" : "alert"} />{text}</svelte:element>
{/snippet}

{#if !off && r}
  <section class="panel flex flex-wrap items-center gap-3 p-4" aria-label={t("mon.close")}>
    <IconButton icon="chevron-left" label={monthYear(shift(ym, -1))} onclick={() => (ym = shift(ym, -1))} />
    <h2 class="font-bold">{monthYear(ym)}</h2>
    <IconButton icon="chevron-right" label={monthYear(shift(ym, 1))} disabled={ym >= thisMonth} onclick={() => (ym = shift(ym, 1))} />
    {@render step(!unfiled, unfiled ? t("mon.close.unfiled", { n: unfiled }) : t("mon.close.filed"), "/transactions/ask")}
    {@render step(!wrong.length, wrong.length ? wrong.map((w) => t("mon.close.off", { account: w.account, amount: moneyText(Math.abs(w.difference), "", true) })).join(" · ") : t("mon.close.match"))}
    <span class="flex-1"></span>
    {#if !r.ended}<span class="text-s text-sub">{t("mon.close.notOver", { month: monthYear(ym) })}</span>
    {:else if locked}<Badge tone="good" icon="lock">{t("mon.close.locked")}</Badge>
    {:else}<Button icon="lock" disabled={!can || busy} onclick={lock}>{t("mon.close.lock")}</Button>{/if}
  </section>
{/if}
