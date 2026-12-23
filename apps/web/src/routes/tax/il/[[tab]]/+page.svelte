<script lang="ts">
  // Israeli tax return (old web/src/views/Tax.svelte): /tax/il = Form 1301, /tax/il/review = pre-filing checks
  // (legacy #/tax/review maps here). Year picker with "+ Add <next year>".
  import { page } from "$app/state";
  import { goto } from "#lib/nav.ts";
  import { S, addYear, bizLabel, isUS } from "#lib/stores/books.svelte.ts";
  import { t } from "#lib/i18n.svelte.ts";
  import { PageHeader, Select, Tabs } from "#lib/ui/index.ts";
  import { ilYear } from "../il.ts";
  import Return from "../Return.svelte";
  import Paper1301 from "../Paper1301.svelte";
  import Checks from "../Checks.svelte";
  import Depreciation from "../Depreciation.svelte";

  const tab = $derived(page.params.tab === "pdf" ? "pdf" : page.params.tab === "review" ? "review" : page.params.tab === "depreciation" ? "depreciation" : "return");
  const show = (k: string) => goto(k === "pdf" || k === "review" || k === "depreciation" ? `/tax/il/${k}${page.url.search}` : `/tax/il${page.url.search}`, { replace: true, reset: false });
  const years = $derived(S.data!.years.map((y) => ({ value: String(y), label: t("tax.yearOption", { y }) })).reverse());
  const next = $derived(Math.max(...S.data!.years) + 1);
  const ask = $derived(ilYear(S.year).ask.length);
  const isDep = $derived(ilYear(S.year).type !== "osek-zair");
  // US books have their own filings page
  $effect(() => {
    if (isUS()) void goto("/tax/us", { replace: true });
  });
  async function pickYear(v: string) {
    if (v === "add") {
      await addYear(next);
      S.year = next;
    } else S.year = +v;
  }
</script>

<PageHeader title={t("tax.titleIL")} sub={t("tax.subIL", { biz: bizLabel() })}>
  {#snippet actions()}
    <Select
      variant="pill"
      icon="calendar"
      label={t("period.taxYear")}
      value={String(S.year)}
      options={[...years, { value: "add", label: t("tax.addYear", { y: next }) }]}
      onchange={pickYear} />
  {/snippet}
  <Tabs
    class="mt-2"
    label={t("tax.titleIL")}
    items={[
      { key: "return", label: t("tax.tabReturn") },
      { key: "pdf", label: t("tx.paper") },
      { key: "review", label: t("tax.tabReview"), count: ask },
      ...(isDep ? [{ key: "depreciation", label: t("tax.tabDepreciation") }] : []),
    ]}
    value={tab}
    onchange={show} />
</PageHeader>

{#if tab === "pdf"}<Paper1301 />{:else if tab === "review"}<Checks onreturn={() => show("return")} />{:else if tab === "depreciation"}<Depreciation />{:else}<Return />{/if}
