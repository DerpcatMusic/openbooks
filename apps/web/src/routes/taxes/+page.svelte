<script lang="ts">
  // Taxes: for each form of the year, what is still missing, the filled PDF, sending it and the proof. The state of everything comes
  // from the cross-border audit (the AI reads the same one). ?mark=<deadline id> opens that step for the open business,
  // so a click on another business's form can switch to it first.
  import { page } from "$app/state";
  import { goto } from "#lib/nav.ts";
  import { api, type FaxReceipt } from "#lib/api.ts";
  import { has, locale, t } from "#lib/i18n.svelte.ts";
  import { markFiled } from "#lib/filings.svelte.ts";
  import { S, doc, load, mdy, setEntity, toast } from "#lib/stores/books.svelte.ts";
  import { dueOf, loadAudit, TAX } from "#lib/taxes.svelte.ts";
  import { Badge, Button, Dialog, EmptyState, Icon, Input, Money, Select, Skeleton } from "#lib/ui/index.ts";

  const y = $derived(S.year);
  $effect(() => {
    void S.v;
    void S.rev;
    void loadAudit(y);
  });
  const a = $derived(TAX.audit?.year === y ? TAX.audit : null);
  const today = new Date().toLocaleDateString("sv-SE");
  const over = $derived(today > `${y}-12-31`);
  const years = $derived((S.data?.years ?? [y]).toReversed().map((v) => ({ value: String(v), label: String(v) })));
  const entity = (id: string) => S.data?.entities.find((e) => e.id === id);
  const FLAG: Record<string, string> = { us: "🇺🇸", il: "🇮🇱" };

  type Step = { key: string; ok: boolean; note?: string; go?: { entity: string; href: string } };
  type Form = { id: string; key: string; form: string; country: string; entity: string; books: string; done: boolean; steps: Step[]; due?: { id: string; date: string; days: number } };
  const forms = $derived.by((): Form[] => {
    if (!a) return [];
    // the 150 travels inside the 1301
    const il = a.obligations.some((o) => o.form.startsWith("1301"));
    return a.obligations.filter((o) => !(il && o.form.startsWith("150"))).map((o): Form => {
      const key = o.form.split("+")[0]!,
        // the 150 is about the LLC, but belongs to the Israeli return
        books = o.country === "il" ? (a.entities.find((e) => e.country === "il")?.entity ?? o.entity) : o.entity,
        e = a.entities.find((x) => x.entity === books),
        due = dueOf(a, o.form, y);
      const steps: Step[] = [];
      if (key !== "150" && e) {
        steps.push({ key: "filed", ok: !e.uncategorized, ...(e.uncategorized ? { note: t("tx.n.filed", { n: e.uncategorized }), go: { entity: books, href: "/transactions/ask" } } : {}) });
        if (o.country === "il") steps.push({ key: "receipts", ok: !e.missingReceipts, ...(e.missingReceipts ? { note: t("tx.n.receipts", { n: e.missingReceipts }), go: { entity: books, href: "/taxximizer" } } : {}) });
      }
      if (key === "5472" && e) steps.push({ key: "details", ok: !e.form5472Issues, ...(e.form5472Issues ? { note: t("tx.n.details", { n: e.form5472Issues }), go: { entity: books, href: "/taxes/form?view=fields" } } : {}) });
      const open = a.blockers.some((b) => b.code === "il.foreign_holding_unresolved");
      if (o.country === "il" && a.obligations.some((x) => x.form === "150"))
        steps.push({ key: "treatment", ok: !open, ...(open ? { go: { entity: books, href: "/you" } } : {}) });
      steps.push({ key: "sent", ok: o.status === "done" });
      return { id: `${o.entity}:${o.form}`, key, form: key === "1301" && a.obligations.some((x) => x.form === "150") ? "1301 + 150" : o.form, country: o.country, entity: o.entity, books, done: o.status === "done", steps, ...(due ? { due } : {}) };
    });
  });
  const left = $derived(new Set(forms.flatMap((f) => f.steps.filter((s) => !s.ok && s.key !== "sent").map((s) => `${f.books}:${s.key}`))).size);
  const allDone = $derived(forms.length > 0 && forms.every((f) => f.done));
  const dates = $derived((a?.deadlines ?? []).filter((d) => d.status !== "done" && d.days <= 130 && d.days > -400).slice(0, 5));
  const r = $derived(a?.estimatedTaxReserve);
  const parts = $derived(
    r
      ? ([
          ["income", r.israeliIncomeTax],
          ["bl", r.bituachLeumiAndHealth],
          ["pension", r.mandatoryPension],
          ["vat", r.vatPayable],
          ["us", r.usStateAndFederal],
          ["paid", -r.advancesAlreadyPaid],
        ] as const).filter(([, v]) => Math.abs(v) >= 0.5)
      : [],
  );

  const PART: Record<string, string> = { income: "var(--color-accent)", bl: "var(--color-violet)", pension: "var(--color-pink)", vat: "var(--color-warn)", us: "var(--color-good)", paid: "var(--color-line)" };
  const day = (iso: string) => [new Intl.DateTimeFormat(locale(), { month: "short", timeZone: "UTC" }).format(new Date(iso)), String(+iso.slice(8))] as const;

  async function open(e: string, href: string) {
    if (e !== S.e && entity(e)) await setEntity(e);
    void goto(href);
  }
  // ---------- faxes sent for this business ----------
  const receipts = $derived(doc<FaxReceipt[]>("filing_receipts", []).filter((x) => x.year === y && x.provider !== "dry-run"));
  let checking = $state(false);
  async function check(id: string) {
    checking = true;
    await api.faxStatus(S.e, id).then(() => load(), (x: Error) => toast(x.message));
    checking = false;
  }
  // ---------- "I sent it" ----------
  const mark = $derived(page.url.searchParams.get("mark") ?? "");
  let on = $state(new Date().toLocaleDateString("sv-SE")),
    conf = $state(""),
    proof = $state<File | null>(null),
    saving = $state(false);
  const back = () => goto("/taxes", { replace: true });
  async function save() {
    saving = true;
    try {
      if (proof) await api.upload(S.e, proof, y, "proofs");
      await markFiled(mark, { on, ...(conf.trim() ? { confirmation: conf.trim() } : {}) });
      // the 150 travels inside the 1301
      if (mark === `il.1301.${y}` && a?.obligations.some((o) => o.form === "150")) await markFiled(`il.150.${y}`, { on, ...(conf.trim() ? { confirmation: conf.trim() } : {}) });
      toast(t("tx.mark.saved"));
      proof = null;
      conf = "";
      await load();
      void back();
    } catch (x) {
      toast(x instanceof Error ? x.message : String(x));
    }
    saving = false;
  }
</script>

<svelte:head><title>{t("nav.taxes")} · OpenBooks</title></svelte:head>
<div class="page space-y-6">
  {#if TAX.error && !a}<EmptyState icon="shield" title={t("nav.taxes")} text={TAX.error}><Button href="/filings">{t("tx.allDates")}</Button></EmptyState>
  {:else if !a}<div class="grid gap-4"><Skeleton class="h-10 w-1/2" /><Skeleton class="h-40" /><Skeleton class="h-40" /></div>
  {:else}
    <div class="flex flex-wrap items-center gap-3">
      <h1 class="display">{allDone ? t("tx.done", { y }) : left ? t("tx.left", { n: left, y }) : t("tx.ready", { y })}</h1>
      {#if !over}<Badge icon="calendar">{t("tx.notOver")}</Badge>{/if}
      <Select class="ms-auto" variant="pill" icon="calendar" label={t("txn34.year")} value={String(y)} options={years} onchange={(v) => (S.year = +v)} />
    </div>

    <div class="split">
      <div class="space-y-4">
        {#each forms as f (f.id)}
          <section class="panel space-y-4 p-4">
            <div class="flex items-center gap-3">
              <span class="text-xl" aria-hidden="true">{FLAG[f.country] ?? "📄"}</span>
              <h2 class="min-w-0 flex-1 text-l font-bold">{has(`tx.f.${f.key}`) ? t(`tx.f.${f.key}`) : f.form}<span class="block text-s font-normal text-sub num">{f.form.replace(/ ?\+ ?/g, " + ")}{#if f.due}{" · "}<span class={f.due.days < 0 ? "text-bad" : f.due.days <= 30 ? "text-warn" : ""}>{mdy(f.due.date)}</span>{/if}</span></h2>
              <Button variant={f.key === "5472" ? "primary" : "secondary"} onclick={() => void open(f.books, f.key === "5472" ? "/taxes/form" : f.country === "us" ? "/tax/us" : "/tax/il/pdf")}>{t("tx.form")}</Button>
            </div>
            <ol class="tiles" style:--tile="7rem">
              {#each f.steps as s (s.key)}
                {@const go = s.go ?? (s.key === "sent" && !s.ok && f.due && over ? { entity: f.books, href: `/taxes?mark=${f.due.id}` } : undefined)}
                <li>
                  <button type="button" disabled={!go} onclick={() => go && void open(go.entity, go.href)} class={["h-full w-full rounded p-3 text-start", s.ok ? "bg-good/15 text-good" : s.go ? "bg-warn/15 text-warn hover:bg-warn/40" : "bg-fill text-sub"]}>
                    <Icon name={s.ok ? "check" : s.go ? "alert" : "calendar"} class="text-l" />
                    <span class="mt-2 block font-bold">{t(`tx.step.${s.key}`)}</span>
                    <span class="block text-s">{s.note ?? " "}</span>
                  </button>
                </li>
              {/each}
            </ol>
            {#if f.key === "5472" && f.entity === S.e}
              {#each receipts as x (x.id)}
                <div class="flex flex-wrap items-center gap-2 text-s">
                  <Icon name={x.status === "completed" ? "check" : x.status === "failed" ? "alert" : "refresh"} class={x.status === "completed" ? "text-good" : x.status === "failed" ? "text-bad" : "text-sub"} />
                  <span class="flex-1">{x.form.replace("+", " + ")} · {t(`tx.fax.${x.status}`)} · {mdy((x.completedAt ?? x.queuedAt).slice(0, 10))}</span>
                  {#if x.status === "queued" || x.status === "sent"}<Button size="sm" variant="ghost" loading={checking} onclick={() => void check(x.id)}>{t("tx.fax.check")}</Button>{/if}
                </div>
              {/each}
            {/if}
          </section>
        {/each}
        <div class="flex flex-wrap items-center gap-2">
          <Button icon="folder" href="/documents">{t("tx.o.docs")}</Button><Button icon="sparkle" href="/taxximizer">{t("tx.o.save")}</Button><Button icon="user" href="/you">{t("tx.o.you")}</Button>
          <span class="ms-auto text-s text-sub">{t("tx.disclaimer")}</span>
        </div>
      </div>

      <div class="space-y-4">
        {#if r}
          <section class="panel space-y-3 p-4">
            <h2 class="flex justify-between text-s text-sub">{t("tx.aside")}<span>{t("tx.asideSub")}</span></h2>
            <p class="display"><Money value={r.requiredTaxReserve} currency={r.currency} cents={false} /></p>
            <div class="flex h-2 gap-0.5" aria-hidden="true">{#each parts as [k, v] (k)}{#if v > 0}<i class="min-w-1 rounded-full" style:flex={v} style:background={PART[k]}></i>{/if}{/each}</div>
            <dl class="space-y-1 text-s">{#each parts as [k, v] (k)}<div class="flex items-center gap-2"><i class="size-2 rounded-full" style:background={PART[k]}></i><dt class="flex-1 text-sub">{t(`tx.a.${k}`)}</dt><dd><Money value={v} currency={r.currency} cents={false} /></dd></div>{/each}</dl>
          </section>
        {/if}
        <section class="panel space-y-3 p-4">
          <h2 class="flex items-center justify-between font-bold">{t("tx.dates")}<Button size="sm" variant="ghost" href="/filings">{t("tx.allDates")}</Button></h2>
          <ul class="space-y-3">
            {#each dates as d (d.entity + d.id)}
              {@const [m, n] = day(d.date)}
              <li class="flex items-center gap-3">
                <span class="tint w-10 shrink-0 rounded py-1 text-center text-s" style:--c={d.days < 0 ? "var(--color-bad)" : d.days <= 30 ? "var(--color-warn)" : "var(--color-sub)"}>{m}<b class="block text-m">{n}</b></span>
                <span class="line-clamp-2 min-w-0 text-s" title={d.title}>{entity(d.entity)?.flag} <bdi>{d.title.replace(/ *[(（].*$/, "")}</bdi></span>
              </li>
            {:else}<li class="text-s text-sub">{t("tx.noDates")}</li>{/each}
          </ul>
        </section>
      </div>
    </div>
  {/if}
</div>

<Dialog open={!!mark} title={t("tx.mark.title")} size="sm" onclose={back}>
  <div class="space-y-3">
    <Input label={t("filings.filedDate")} type="date" bind:value={on} />
    <Input label={t("filings.confirmationNo")} bind:value={conf} dir="ltr" />
    <label class="block text-m text-sub">{t("tx.mark.proof")}<input type="file" accept=".pdf,image/*" onchange={(e) => (proof = e.currentTarget.files?.[0] ?? null)} class="mt-1 block w-full text-m text-ink" /></label>
  </div>
  {#snippet actions()}<Button onclick={back}>{t("common.cancel")}</Button><Button variant="primary" loading={saving} disabled={!on} onclick={() => void save()}>{t("common.save")}</Button>{/snippet}
</Dialog>
