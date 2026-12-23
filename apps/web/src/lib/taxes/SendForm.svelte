<script lang="ts">
  // Sending the packet: download and sign it, then fax the signed file from here (SRFax, only after ticking that it was read and
  // signed) or send it yourself. Nothing is sent by opening this.
  import { api } from "#lib/api.ts";
  import { t } from "#lib/i18n.svelte.ts";
  import { S, load, toast } from "#lib/stores/books.svelte.ts";
  import { Button, Checkbox, Dialog, Input } from "#lib/ui/index.ts";
  let { y, form = "5472+1120", bytes, name, onclose }: { y: number; form?: "5472+1120" | "7004"; bytes: Uint8Array; name: string; onclose: () => void } = $props();
  // the business and year this was opened for: the fax and its copy go to the same place whatever is picked meanwhile
  // svelte-ignore state_referenced_locally
  const [e, year] = [S.e, y];
  // the extension takes no signature: it goes as it is
  // svelte-ignore state_referenced_locally
  let signed = $state<File | null>(form === "7004" ? new File([bytes as BlobPart], name, { type: "application/pdf" }) : null),
    sure = $state(false),
    busy = $state(false),
    known = $state(false),
    faxed = $state(false); // accepted by the carrier: a retry only saves the copy, it never faxes twice
  let user = $state(""),
    pass = $state(""),
    from = $state(""),
    mail = $state("");
  $effect(() => {
    api.faxConfig(e).then((c) => (known = !!c.providers.srfax?.configured)).catch(() => {});
  });
  async function download() {
    (await import("../../routes/tax/us/pdf.ts")).download(bytes, name);
  }
  const base64 = (f: File) =>
    new Promise<string>((ok, no) => {
      const r = new FileReader();
      r.onload = () => ok(String(r.result).split(",")[1] ?? "");
      r.onerror = () => no(r.error);
      r.readAsDataURL(f);
    });
  async function send() {
    if (!signed || !sure) return;
    busy = true;
    try {
      if (!faxed) await api.faxSend(e, {
        year,
        form,
        provider: "srfax",
        pdfBase64: await base64(signed),
        confirm: true,
        ...(known ? {} : { credentials: { accessId: user.trim(), accessPwd: pass, callerId: from.replace(/\D/g, ""), senderEmail: mail.trim() } }),
      });
      faxed = true;
      await api.upload(e, signed, year, "proofs");
      toast(t("tx.send.queued"));
      await load();
      onclose();
    } catch (x) {
      const msg = x instanceof Error ? x.message : String(x);
      toast(faxed ? t("tx.send.copyFailed", { msg }) : msg);
    }
    busy = false;
  }
</script>

<Dialog open title={t("tx.send.title")} size="md" {onclose}>
  <div class="space-y-4">
    {#if form !== "7004"}<p>{t("tx.send.sign")}</p>{/if}
    <Button icon="download" onclick={() => void download()}>{t("tx.send.download")}</Button>
    {#if form !== "7004"}<label class="block text-s text-sub">{t("tx.send.signed")}<input type="file" accept="application/pdf" onchange={(e) => (signed = e.currentTarget.files?.[0] ?? null)} class="mt-1 block w-full text-m text-ink" /></label>{/if}
    {#if signed}
      {#if !known}
        <div class="tiles">
          <Input label={t("tx.send.user")} bind:value={user} dir="ltr" autocomplete="off" />
          <Input label={t("tx.send.pass")} type="password" bind:value={pass} dir="ltr" autocomplete="off" />
          <Input label={t("tx.send.from")} bind:value={from} dir="ltr" inputmode="tel" />
          <Input label={t("tx.send.mail")} type="email" bind:value={mail} dir="ltr" />
        </div>
      {/if}
      <Checkbox label={t(form === "7004" ? "tx.send.sureExt" : "tx.send.sure")} description="SRFax → IRS +1 855-887-7737" bind:checked={sure} />
      <Button variant="primary" loading={busy} disabled={!sure || (!known && (!user.trim() || !pass))} onclick={() => void send()}>{t(faxed ? "tx.send.saveCopy" : "tx.send.go")}</Button>
    {/if}
    <p class="text-s text-sub">{t("tx.send.self")}</p>
  </div>
</Dialog>
