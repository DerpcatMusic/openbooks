<script lang="ts">
  // Every transaction of every business. /transactions/<arg> or ?q=<arg> seeds the filters (month: cat: type: account:, ask, or a
  // search); the filters only the detailed table has (tags, how a row was filed, reviewed, transfers) go on to /ledger.
  import { page } from "$app/state";
  import { goto } from "#lib/nav.ts";
  import { t } from "#lib/i18n.svelte.ts";
  import { S } from "#lib/stores/books.svelte.ts";
  import IntegrityNotice from "#lib/IntegrityNotice.svelte";
  import Picture from "#lib/picture/Picture.svelte";
  import { clearFilters, P } from "#lib/picture/picture.svelte.ts";

  $effect(() => {
    const a = page.params.arg || page.url.searchParams.get("q") || "";
    if (!a) return;
    if (/^(tag|kind|method|review):|^transfers$/.test(a)) return void goto(`/ledger/${encodeURIComponent(a)}`, { replace: true });
    clearFilters();
    const i = a.indexOf(":"),
      v = a.slice(i + 1);
    if (a === "ask") P.cat = "ask";
    else if (a.startsWith("month:")) ((P.month = v), (S.year = +v.slice(0, 4)));
    else if (a.startsWith("cat:")) P.cat = v;
    else if (a.startsWith("type:")) P.cat = a;
    else if (a.startsWith("account:")) P.account = v;
    else P.q = a;
  });
</script>

<svelte:head><title>{t("nav.transactions")} · OpenBooks</title></svelte:head>
<IntegrityNotice onsplit={(ids) => (S.drawer = ids[0] ?? null)} />
<Picture />
