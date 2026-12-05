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
  class="rounded-xl border border-line-strong bg-panel px-4 py-3 text-[13px] text-ink-2 {cls}">
  <div class="flex items-start gap-2.5">
    <Icon name="shield" size={15} class="mt-0.5 shrink-0 text-accent-ink" />
    <div class="min-w-0 flex-1 space-y-1">
      <div class="font-medium text-ink">{t("statutory.banner.title")}</div>
      <p class="leading-relaxed text-sub">
        <span class="font-medium text-ink-2">{t("statutory.sec36.label")}</span>
        {t("statutory.sec36.text")}
      </p>
      <p class="leading-relaxed text-sub">
        <span class="font-medium text-ink-2">{t("statutory.alloc.label")}</span>
        {t("statutory.alloc.text")}
      </p>
    </div>
  </div>
</aside>
