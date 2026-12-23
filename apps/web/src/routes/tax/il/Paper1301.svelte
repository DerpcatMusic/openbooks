<script lang="ts">
  // The 1301 on the Tax Authority's own paper: type in a box and the return is calculated and filled again.
  import { S, setForm, setProfile } from "#lib/stores/books.svelte.ts";
  import { bidi, t } from "#lib/i18n.svelte.ts";
  import Paper from "#lib/taxes/Paper.svelte";
  import { Button, Skeleton } from "#lib/ui/index.ts";
  import { SECTIONS } from "./fields.ts";
  import { ilYear } from "./il.ts";
  import { BLANK_YEAR, fill1301, spots1301 } from "./pdf.ts";

  const b = $derived(ilYear(S.year));
  const values = $derived(Object.fromEntries(spots1301.map((s) => [s.key, b.v(s.key)])));
  const labels = new Map(SECTIONS.flatMap((s) => s.fields.map((f) => [f.key, f.no ? `${f.no} · ${f.he}` : f.he])));
  const name = $derived(`1301-${b.y}.pdf`);
  // the file and the values it was made from: only a file of the current values can be downloaded
  let made = $state.raw<{ of: unknown; bytes: Uint8Array } | null>(null),
    saving = $state(0),
    error = $state("");
  const ready = $derived(made?.of === values && !saving);
  $effect(() => {
    const v = values;
    let live = true;
    fill1301((k) => v[k] ?? "").then(
      (bytes) => live && ([made, error] = [{ of: v, bytes }, ""]),
      (x: Error) => live && (error = t("taxUS.fillError", { msg: bidi(x.message) })),
    );
    return () => void (live = false);
  });
  async function save(key: string, v: string | boolean) {
    if (typeof v === "boolean") return setForm({ [key]: v ? "X" : "" });
    if (key === "first" || key === "last" || key === "id") {
      if (b.f[key] !== undefined) await setForm({ [key]: null }); // the profile's answer is the one shown
      return setProfile({ [key]: v });
    }
    const n = /^[\d,.\s-]+$/.test(v) ? v.replace(/[,\s]/g, "") : v;
    return setForm({ [key]: n === "" || n === (b.auto[key] ?? "") ? null : n }); // back to the books' own figure
  }
  async function edit(key: string, v: string | boolean) {
    saving++;
    await save(key, v).catch(() => {});
    saving--;
  }
  const download = async () => made && ready && (await import("../us/pdf.ts")).download(made.bytes, name);
</script>

<div class="page space-y-4">
  <div class="flex flex-wrap items-center gap-2">
    <p class="flex-1 text-s text-sub">{b.y === BLANK_YEAR ? "" : t("tx.paperYear", { y: b.y, paper: BLANK_YEAR })}</p>
    <Button variant="primary" icon="download" disabled={!ready} onclick={() => void download()}>{t("tx.send.download")}</Button>
  </div>
  {#if error}<p class="text-bad">{error}</p>
  {:else if made}<Paper bytes={made.bytes} spots={spots1301} missing={new Set()} value={(k) => (spots1301.find((s) => s.key === k)?.kind === "check" ? !!values[k] : values[k])} label={(k) => labels.get(k) ?? k} onedit={edit} onjump={() => {}} />
  {:else}<Skeleton class="mx-auto h-screen max-w-wide" />{/if}
</div>
