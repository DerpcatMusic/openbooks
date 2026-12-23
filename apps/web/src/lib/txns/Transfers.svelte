<script lang="ts">
  // Suggested transfers touching the open business: money that left one of your accounts and arrived in another (here or in another
  // business, in any currency). Confirm or "Not a transfer" (never
  // suggested again). The matching is core transfers.ts, served by GET /api/transfers; renders nothing when there is nothing to decide.
  import { serviceOf } from "@openbooks/core";
  import { api, type TransferSide, type TransferSuggestion } from "#lib/api.ts";
  import { S, decideTransfer, mdy } from "#lib/stores/books.svelte.ts";
  import { t } from "#lib/i18n.svelte.ts";
  import Logo from "#lib/picture/Logo.svelte";
  import { Button, Card, Icon, Money } from "#lib/ui/index.ts";

  let { everywhere = false }: { /** every business, not only the open one */ everywhere?: boolean } = $props();
  let list = $state<TransferSuggestion[]>([]),
    busy = $state<string | null>(null);
  const ref = (x: TransferSide) => `${x.entity}/${x.id}`;
  $effect(() => {
    const e = S.e;
    void S.v;
    void S.rev;
    void S.data?.txns; // any write on this or a sibling entity: ask again
    let live = true;
    // a pair between two businesses is suggested by both
    Promise.all((everywhere ? (S.data?.entities.map((x) => x.id) ?? []) : [e]).map((id) => api.transfers(id)))
      .then((rs) => live && (list = [...new Map(rs.flatMap((r) => r.suggestions).map((m) => [ref(m.out), m])).values()]))
      .catch(() => live && (list = []));
    return () => (live = false);
  });
  const entity = (id: string) => S.data?.entities.find((x) => x.id === id);
  const name = (id: string) => entity(id)?.short ?? entity(id)?.name ?? id;
  async function decide(m: TransferSuggestion, as: "confirmed" | "rejected") {
    busy = ref(m.out);
    await decideTransfer(ref(m.out), ref(m.in), as);
    list = list.filter((x) => ref(x.out) !== ref(m.out));
    busy = null;
  }
</script>

{#snippet side(x: TransferSide)}
  <span class="flex items-center gap-2" title={`${x.account} · ${name(x.entity)} · ${x.desc}`}>
    <Logo s={serviceOf({ desc: x.account, category: "transfer:internal", amount: 1 })} />
    <span><span class="block font-bold"><Money value={Math.abs(x.amount)} currency={x.currency} /></span><span class="num block text-s text-sub">{mdy(x.date)}</span></span>
  </span>
{/snippet}

{#if list.length}
  <Card title={t("money.transfers.title")} flush>
    <ul class="divide-y divide-line">
      {#each list as m (ref(m.out))}
        <li class="flex flex-wrap items-center gap-3 px-4 py-3">
          {@render side(m.out)}
          <Icon name="arrow" class="text-sub" />
          {@render side(m.in)}
          <span class="ms-auto flex gap-2">
            <Button size="sm" variant="ghost" disabled={busy === ref(m.out)} onclick={() => decide(m, "rejected")}>{t("money.transfers.reject")}</Button>
            <Button size="sm" icon="tick" disabled={busy === ref(m.out)} onclick={() => decide(m, "confirmed")}>{t("money.transfers.confirm")}</Button>
          </span>
        </li>
      {/each}
    </ul>
  </Card>
{/if}
