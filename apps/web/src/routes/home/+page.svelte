<script lang="ts">
  // Home: the whole money picture, what needs you, and the latest rows.
  import { t } from "#lib/i18n.svelte.ts";
  import Needs from "#lib/picture/Needs.svelte";
  import Picture from "#lib/picture/Picture.svelte";
</script>

<svelte:head><title>{t("nav.home")} · OpenBooks</title></svelte:head>
<Picture home>
  {#snippet notes()}<Needs />{/snippet}
</Picture>
