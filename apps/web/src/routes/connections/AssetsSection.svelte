<script lang="ts">
  // Assets section on /connections: pensions, Israeli savings wrappers, brokerage accounts, and read-only crypto wallets.
  // Stored in doc("assets") via /api/assets*; included as non-liability series in net worth.
  import { ASSET_KINDS, isValidCryptoAddress, latestValuation, looksLikePrivateKey } from "@openbooks/core";
  import type { AssetAccount, AssetKind, CryptoChain } from "@openbooks/schema";
  import { today } from "#lib/ap-ar.ts";
  import { api, type State } from "#lib/api.ts";
  import { bidi, t } from "#lib/i18n.svelte.ts";
  import { S, doc, ent, mdy, toast } from "#lib/stores/books.svelte.ts";
  import { Badge, Button, Card, Dialog, EmptyState, Icon, Input, Money, Segmented, Select } from "#lib/ui/index.ts";
  import FilePick from "../documents/FilePick.svelte";

  const CURRENCIES = ["ILS", "USD", "EUR", "GBP"].map((c) => ({ value: c, label: c }));
  const assets = $derived(doc<AssetAccount[]>("assets", []));
  const cryptoAssets = $derived(assets.filter((a) => a.kind === "crypto" && a.address && a.chain));
  const kindOptions = $derived(ASSET_KINDS.map((k) => ({ value: k, label: t(`assets.kind.${k}`) })));
  const chainItems = $derived(["btc", "eth"].map((key) => ({ key, label: t(`assets.chain.${key}`) })));

  let busy = $state(false), refreshingId = $state<string | null>(null);
  let formOpen = $state(false), mode = $state<"manual" | "crypto">("manual"), editingId = $state<string | null>(null);
  let form = $state({ kind: "pension" as AssetKind, name: "", provider: "", currency: "ILS", value: "", date: today(), address: "", chain: "btc" as CryptoChain });
  let deleteTarget = $state<AssetAccount | null>(null), deleteOpen = $state(false);

  const acceptState = (e: string, d: State) => { if (e === S.e) { S.data = d; S.rev++; } };
  const shortAddress = (addr: string) => (addr.length > 16 ? `${addr.slice(0, 8)}…${addr.slice(-6)}` : addr);
  const formatQty = (qty: number, chain?: CryptoChain) => `${qty.toLocaleString("en-US", { maximumFractionDigits: 6 })} ${(chain ?? "").toUpperCase()}`.trim();
  const addressError = (chain: CryptoChain, addr: string) =>
    !addr.trim() ? null : looksLikePrivateKey(addr) ? t("assets.err.privateKey") : !isValidCryptoAddress(chain, addr) ? t("assets.err.address", { chain: chain.toUpperCase() }) : null;

  async function run(fn: (e: string) => Promise<void>, refreshKey?: string) {
    const e = S.e;
    busy = true;
    if (refreshKey) refreshingId = refreshKey;
    try { await fn(e); } catch (x) { toast(String((x as Error).message || x)); } finally { busy = false; if (refreshKey) refreshingId = null; }
  }
  async function syncCrypto(e: string, id?: string, fallback?: boolean) {
    let counts = { refreshed: 0, failed: 0 };
    acceptState(e, await api.refreshAssets(e, { ...(id ? { id } : {}), force: true }, (c) => (counts = c)));
    if (counts.failed > 0) toast(t("assets.toast.refreshFailed"));
    else if (counts.refreshed > 0 || fallback) toast(t("assets.toast.refreshed", { n: Math.max(1, counts.refreshed) }));
  }

  function openForm(nextMode: "manual" | "crypto", a?: AssetAccount) {
    const latest = a ? latestValuation(a.valuations) : undefined;
    mode = nextMode;
    editingId = a?.id ?? null;
    form = {
      kind: nextMode === "crypto" ? "crypto" : a?.kind ?? "pension",
      name: a?.name ?? "",
      provider: a?.provider ?? "",
      currency: a?.currency || (nextMode === "crypto" ? "USD" : ent().currency || "ILS"),
      value: latest ? String(latest.value) : "",
      date: latest?.date ?? today(),
      address: a?.address ?? "",
      chain: a?.chain ?? "btc",
    };
    formOpen = true;
  }

  const parsedValue = $derived(form.value.trim() === "" ? null : Number(form.value.replaceAll(",", "")));
  const isCryptoForm = $derived(mode === "crypto" || form.kind === "crypto");
  const addrErr = $derived(isCryptoForm ? addressError(form.chain, form.address) : null);
  const canSave = $derived(
    !busy && !addrErr && (mode === "crypto"
      ? form.address.trim().length > 0
      : form.name.trim().length > 0 && (form.value.trim() === "" || (parsedValue !== null && Number.isFinite(parsedValue) && parsedValue >= 0 && /^\d{4}-\d{2}-\d{2}$/.test(form.date)))),
  );

  const saveForm = (ev: SubmitEvent) => {
    ev.preventDefault();
    if (!canSave) return;
    return run(async (e) => {
      const addr = form.address.trim();
      const prevIds = new Set(assets.map((a) => a.id));
      const d = await api.saveAsset(e, mode === "crypto"
        ? { kind: "crypto", name: form.name.trim() || (form.chain === "btc" ? "Bitcoin" : "Ethereum"), currency: form.currency, address: addr, chain: form.chain, valuations: [] }
        : {
            ...(editingId ? { id: editingId } : {}),
            kind: form.kind, name: form.name.trim(), currency: form.currency,
            ...(form.provider.trim() ? { provider: form.provider.trim() } : {}),
            ...(parsedValue !== null ? { value: parsedValue, date: form.date } : {}),
            ...(form.kind === "crypto" && addr ? { address: addr, chain: form.chain } : {}),
          });
      acceptState(e, d);
      formOpen = false;
      const created = mode === "crypto" ? ((d.docs?.assets as AssetAccount[] | undefined) ?? []).find((a) => !prevIds.has(a.id) && a.address === addr) : undefined;
      if (created) await syncCrypto(e, created.id, true);
      else toast(t("assets.toast.saved"));
    });
  };
  const refreshCrypto = (id?: string) => run((e) => syncCrypto(e, id), id ?? "*");
  const importFiles = (files: File[]) => files[0] && run(async (e) => {
    let counts = { added: 0, updated: 0, skipped: 0 };
    acceptState(e, await api.importAssets(e, files[0]!, (c) => (counts = c)));
    toast(t("assets.toast.imported", { n: counts.added + counts.updated }));
  });
  const confirmDelete = () => {
    if (!deleteTarget) return;
    const id = deleteTarget.id;
    deleteOpen = false;
    deleteTarget = null;
    return run(async (e) => { acceptState(e, await api.deleteAsset(e, id)); toast(t("assets.toast.deleted")); });
  };
</script>

<section class="space-y-3" aria-labelledby="assets-heading">
  <div class="flex flex-wrap items-end justify-between gap-3">
    <div class="min-w-0 flex-1 basis-56">
      <h2 id="assets-heading" class="text-[15px] text-ink">{t("assets.title")}</h2>
      <p class="mt-0.5 text-[13px] text-sub">{t("assets.sub")}</p>
    </div>
    <div class="flex flex-wrap items-center gap-2">
      <Button size="sm" icon="plus" onclick={() => openForm("manual")} disabled={busy}>{t("assets.addManual")}</Button>
      <Button size="sm" icon="wallet" onclick={() => openForm("crypto")} disabled={busy}>{t("assets.addCrypto")}</Button>
      <FilePick label={t("assets.importFile")} accept=".xlsx,.csv,.txt,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" onpick={importFiles} />
      {#if cryptoAssets.length}
        <Button size="sm" icon="refresh" onclick={() => refreshCrypto()} disabled={busy} loading={refreshingId === "*"}>{refreshingId === "*" ? t("assets.refreshing") : t("assets.refreshAll")}</Button>
      {/if}
    </div>
  </div>

  {#if assets.length}
    <Card flush>
      <ul class="divide-y divide-line">
        {#each assets as a (a.id)}
          {@const latest = latestValuation(a.valuations)}
          <li class="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3.5 sm:px-5">
            <span class="grid size-9 shrink-0 place-items-center rounded-full bg-fill text-sub"><Icon name={a.kind === "crypto" ? "wallet" : a.kind === "brokerage" ? "report" : "shield"} size={16} /></span>
            <div class="min-w-0 flex-1 basis-52">
              <div class="flex flex-wrap items-center gap-2">
                <span class="text-[14px] text-ink" dir="auto">{a.name}</span>
                <Badge size="sm" tone="neutral">{t(`assets.kind.${a.kind}`)}</Badge>
                {#if a.chain}<Badge size="sm" tone="neutral">{a.chain.toUpperCase()}</Badge>{/if}
                {#if a.stale}<Badge size="sm" tone="warn" icon="alert">{t("assets.stale")}</Badge>{/if}
              </div>
              <div class="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[12px] text-sub">
                {#if a.provider}<span dir="auto">{a.provider}</span>{/if}
                {#if a.address}<span class="font-mono" dir="ltr" title={a.address}>{shortAddress(a.address)}</span>{/if}
                {#if latest?.quantity !== undefined && a.chain}<span class="num" dir="ltr">{formatQty(latest.quantity, a.chain)}</span>{/if}
                <span>{latest ? t("assets.asOf", { date: mdy(latest.date) }) : t("assets.noValuation")}</span>
                {#if a.valuations.length > 1}<span class="text-faint">· {t("assets.valuationsCount", { n: a.valuations.length })}</span>{/if}
              </div>
              {#if a.stale && a.lastError}<div class="mt-1 text-[12px] text-warn" dir="auto">{a.lastError}</div>{/if}
            </div>
            <div class="flex flex-wrap items-center gap-2">
              <div class="me-1 text-end text-[15px] text-ink">
                {#if latest}<Money value={latest.value} currency={a.currency} cents={false} />{:else}<span class="text-sub">—</span>{/if}
              </div>
              {#if a.kind === "crypto" && a.address && a.chain}
                <Button size="sm" variant="ghost" icon="refresh" loading={refreshingId === a.id} disabled={busy} onclick={() => refreshCrypto(a.id)}>{t("assets.refreshOne")}</Button>
              {/if}
              <Button size="sm" variant="ghost" icon="edit" disabled={busy} onclick={() => openForm("manual", a)}>{t("common.edit")}</Button>
              <Button size="sm" variant="ghost" disabled={busy} onclick={() => ((deleteTarget = a), (deleteOpen = true))}>{t("common.delete")}</Button>
            </div>
          </li>
        {/each}
      </ul>
    </Card>
  {:else}
    <Card><EmptyState icon="wallet" title={t("assets.emptyTitle")} text={t("assets.emptyText")} compact /></Card>
  {/if}

  <p class="flex items-start gap-2 text-[12px] text-sub"><Icon name="info" size={14} class="mt-0.5 shrink-0 text-faint" /><span>{t("assets.importHint")}</span></p>
</section>

<Dialog bind:open={formOpen} title={mode === "crypto" ? t("assets.dialog.cryptoTitle") : editingId ? t("assets.dialog.editTitle") : t("assets.dialog.addTitle")}>
  <form id="asset-form" class="space-y-3" onsubmit={saveForm}>
    {#if mode === "crypto"}
      <p class="flex items-start gap-2 rounded-lg border border-line bg-fill px-3 py-2 text-[12px] text-sub"><Icon name="shield" size={14} class="mt-0.5 shrink-0" /><span>{t("assets.cryptoNote")}</span></p>
    {:else}
      <div class="grid gap-3 sm:grid-cols-2">
        <Select label={t("assets.field.kind")} bind:value={form.kind} options={kindOptions} />
        <Select label={t("assets.field.currency")} bind:value={form.currency} options={CURRENCIES} />
      </div>
      <Input label={t("assets.field.name")} bind:value={form.name} placeholder={t("assets.field.namePh")} required />
      <Input label={t("assets.field.provider")} bind:value={form.provider} placeholder={t("assets.field.providerPh")} />
      <div class="grid gap-3 sm:grid-cols-2">
        <Input label={t("assets.field.value")} bind:value={form.value} numeric placeholder="0.00" />
        <Input label={t("assets.field.date")} type="date" bind:value={form.date} />
      </div>
      {#if editingId}<p class="text-[12px] text-sub">{t("assets.editValuationHint")}</p>{/if}
    {/if}
    {#if isCryptoForm}
      <div class={mode === "manual" ? "space-y-2 border-t border-line pt-3" : "space-y-3"}>
        <Segmented label={t("assets.field.chain")} size="sm" value={form.chain} onchange={(k) => (form.chain = k as CryptoChain)} items={chainItems} />
        <Input label={t("assets.field.address")} bind:value={form.address} dir="ltr" autocomplete="off" spellcheck="false" required={mode === "crypto"} error={addrErr} placeholder={form.chain === "btc" ? t("assets.field.addressPhBtc") : t("assets.field.addressPhEth")} />
      </div>
      {#if mode === "crypto"}
        <div class="grid gap-3 sm:grid-cols-2">
          <Input label={t("assets.field.name")} bind:value={form.name} placeholder={t("assets.field.cryptoNamePh")} />
          <Select label={t("assets.field.currency")} bind:value={form.currency} options={CURRENCIES} />
        </div>
      {/if}
    {/if}
  </form>
  {#snippet actions()}
    <Button variant="ghost" onclick={() => (formOpen = false)}>{t("common.cancel")}</Button>
    <Button type="submit" form="asset-form" variant="primary" loading={busy} disabled={!canSave}>{mode === "crypto" ? t("common.add") : t("common.save")}</Button>
  {/snippet}
</Dialog>

<Dialog bind:open={deleteOpen} title={deleteTarget ? t("assets.confirmDelete", { name: bidi(deleteTarget.name) }) : ""} size="sm">
  {#snippet actions()}
    <Button variant="ghost" onclick={() => (deleteOpen = false)}>{t("common.cancel")}</Button>
    <Button variant="danger" onclick={confirmDelete}>{t("common.delete")}</Button>
  {/snippet}
</Dialog>
