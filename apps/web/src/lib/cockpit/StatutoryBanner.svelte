<script lang="ts">
  // Statutory compliance note for Israeli books (/invoices and /filings/uniform):
  // (a) Bookkeeping Directives §36 personal-use exemption vs commercial ITA Software Registration,
  // (b) Israel Invoice (מספר הקצאה) 9-digit SHAAM requirement on B2B tax invoices > ₪5,000 from June 1, 2026.
  import { t } from "#lib/i18n.svelte.ts";
  import { Icon } from "#lib/ui/index.ts";

  let { class: cls = "" }: { class?: string } = $props();
</script>

<aside
  role="note"
  aria-label={t("statutory.banner.title")}
  class="rounded-panel border border-line bg-panel px-4 py-3 text-m text-ink {cls}">
  <div class="flex items-start gap-2">
    <Icon name="shield" class="mt-0 shrink-0 text-accent" />
    <div class="min-w-0 flex-1 space-y-1">
      <div class="font-bold text-ink">{t("statutory.banner.title")}</div>
      <p class=" text-sub">
        <span class="font-bold text-ink">{t("statutory.sec36.label")}</span>
        {t("statutory.sec36.text")}
      </p>
      <p class=" text-sub">
        <span class="font-bold text-ink">{t("statutory.alloc.label")}</span>
        {t("statutory.alloc.text")}
      </p>
    </div>
  </div>
</aside>
