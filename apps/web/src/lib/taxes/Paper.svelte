<script lang="ts">
  // The real PDF, page by page, with its editable boxes live on the paper: type in one and the form is filled again.
  import { getDocument, GlobalWorkerOptions, type PDFDocumentProxy } from "pdfjs-dist";
  import worker from "pdfjs-dist/build/pdf.worker.min.mjs?url";
  import { t } from "#lib/i18n.svelte.ts";
  import type { Spot } from "../../routes/tax/us/pdf.ts";
  let {
    bytes,
    spots,
    value,
    label,
    missing,
    onedit,
    onjump,
  }: { bytes: Uint8Array; spots: readonly Spot[]; value: (key: string) => string | boolean | undefined; label: (key: string) => string; missing: ReadonlySet<string>; onedit: (key: string, v: string | boolean) => void; onjump: (key: string) => void } = $props();
  GlobalWorkerOptions.workerSrc = worker;
  let pdf = $state.raw<PDFDocumentProxy | null>(null),
    sizes = $state.raw<{ width: number; height: number }[]>([]);
  $effect(() => {
    let live = true;
    const task = getDocument({ data: bytes.slice() }); // the worker takes the buffer it is given
    task.promise
      .then(async (d) => {
        const at = await Promise.all(Array.from({ length: d.numPages }, async (_, i) => (await d.getPage(i + 1)).getViewport({ scale: 1 })));
        if (live) [pdf, sizes] = [d, at];
      })
      .catch(() => {});
    return () => {
      live = false;
      void task.destroy();
    };
  });
  /** Draws off screen first, so a refill never flashes white. */
  const draw = (doc: PDFDocumentProxy, n: number) => (canvas: HTMLCanvasElement) => {
    let live = true;
    void (async () => {
      const page = await doc.getPage(n),
        one = page.getViewport({ scale: 1 }),
        viewport = page.getViewport({ scale: (canvas.clientWidth * devicePixelRatio) / one.width });
      const sheet = Object.assign(document.createElement("canvas"), { width: viewport.width, height: viewport.height });
      await page.render({ canvas: sheet, viewport }).promise;
      if (!live) return;
      Object.assign(canvas, { width: sheet.width, height: sheet.height });
      canvas.getContext("2d")!.drawImage(sheet, 0, 0);
    })().catch(() => {});
    return () => void (live = false);
  };
  const pct = (n: number) => `${n * 100}%`;
</script>

<div dir="ltr" class="mx-auto grid max-w-wide gap-4" aria-busy={!pdf}>
  {#each { length: pdf?.numPages ?? 1 }, i (i)}
    <div class="sheet relative overflow-hidden rounded bg-paper shadow-pop" style:--w={sizes[i]?.width} style:--h={sizes[i]?.height}>
      {#if pdf}<canvas class="block w-full" {@attach draw(pdf, i + 1)}></canvas>{/if}
      {#each pdf ? spots.filter((s) => s.page === i) : [] as s (`${s.key}${s.kind}${s.x}${s.y}`)}
        {@const v = value(s.key)}
        {@const at = `left:${pct(s.x)};top:${pct(s.y)};width:${pct(s.w)};height:${pct(s.h)}`}
        {#if s.kind === "text"}
          <input class={["spot", missing.has(s.key) && "need"]} style={at} aria-label={label(s.key)} title={label(s.key)} value={String(v ?? "")} onchange={(e) => onedit(s.key, e.currentTarget.value.trim())} />
        {:else if s.kind === "jump"}
          <button type="button" class={["spot", missing.has(s.key) && "need"]} style={at} aria-label={label(s.key)} title={label(s.key)} onclick={() => onjump(s.key)}></button>
        {:else if s.kind === "check"}
          <button type="button" class="spot" style={at} aria-label={label(s.key)} aria-pressed={!!v} title={label(s.key)} onclick={() => onedit(s.key, !v)}></button>
        {:else}
          <button type="button" class={["spot", missing.has(s.key) && "need"]} style={at} aria-label="{label(s.key)}: {t(`common.${s.kind}`)}" aria-pressed={v === (s.kind === "yes")} title={label(s.key)} onclick={() => onedit(s.key, s.kind === "yes")}></button>
        {/if}
      {/each}
    </div>
  {/each}
</div>

<style>
  .sheet {
    container-type: inline-size;
    aspect-ratio: var(--w, 612) / var(--h, 792); /* the page's own, in points; US Letter until it is read */
    --pt: calc(100cqw / var(--w, 612));
  }
  .spot {
    position: absolute;
    padding: 0 calc(var(--pt) * 2);
    font-size: calc(var(--pt) * 9);
    line-height: 1;
    color: transparent; /* the paper already shows the answer */
    background: color-mix(in srgb, var(--color-accent) 12%, transparent);
    cursor: pointer;
  }
  .spot.need {
    background: color-mix(in srgb, var(--color-warn) 30%, transparent);
  }
  .spot:hover {
    background: color-mix(in srgb, var(--color-accent) 25%, transparent);
  }
  input.spot:focus {
    color: black;
    background: var(--color-paper);
    cursor: text;
  }
</style>
