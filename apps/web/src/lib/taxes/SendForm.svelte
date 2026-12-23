<script lang="ts">
  // Sending the packet: download and sign it, then fax the signed file from here (SRFax, only after ticking that it was read and
  // signed) or send it yourself. Nothing is sent by opening this.
  import { api } from "#lib/api.ts";
  import { t } from "#lib/i18n.svelte.ts";
  import { S, load, toast } from "#lib/stores/books.svelte.ts";
  import { Button, Checkbox, Dialog, Input } from "#lib/ui/index.ts";
  let { y, bytes, name, onclose }: { y: number; bytes: Uint8Array; name: string; onclose: () => void } = $props();
  let signed = $state<File | null>(null),
    sure = $state(false),
    busy = $state(false),
    known = $state(false);
  let user = $state(""),
    pass = $state(""),
    from = $state(""),
    mail = $state("");
  $effect(() => {
    api.faxConfig(S.e).then((c) => (known = !!c.providers.srfax?.configured)).catch(() => {});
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
      await api.faxSend(S.e, {
        year: y,
        form: "5472+1120",
        provider: "srfax",
        pdfBase64: await base64(signed),
        confirm: true,
        ...(known ? {} : { credentials: { accessId: user.trim(), accessPwd: pass, callerId: from.replace(/\D/g, ""), senderEmail: mail.trim() } }),
      });
      await api.upload(S.e, signed, y, "proofs");
      toast(t("tx.send.queued"));
      await load();
      onclose();
    } catch (x) {
      toast(x instanceof Error ? x.message : String(x));
    }
    busy = false;
  }
</script>

<Dialog open title={t("tx.send.title")} size="md" {onclose}>
  <div class="space-y-4">
    <p>{t("tx.send.sign")}</p>
    <Button icon="download" onclick={() => void download()}>{t("tx.send.download")}</Button>
    <label class="block text-s text-sub">{t("tx.send.signed")}<input type="file" accept="application/pdf" onchange={(e) => (signed = e.currentTarget.files?.[0] ?? null)} class="mt-1 block w-full text-m text-ink" /></label>
    {#if signed}
      {#if !known}
        <div class="tiles">
          <Input label={t("tx.send.user")} bind:value={user} dir="ltr" autocomplete="off" />
          <Input label={t("tx.send.pass")} type="password" bind:value={pass} dir="ltr" autocomplete="off" />
          <Input label={t("tx.send.from")} bind:value={from} dir="ltr" inputmode="tel" />
          <Input label={t("tx.send.mail")} type="email" bind:value={mail} dir="ltr" />
        </div>
      {/if}
      <Checkbox label={t("tx.send.sure")} description="SRFax → IRS +1 855-887-7737" bind:checked={sure} />
      <Button variant="primary" loading={busy} disabled={!sure || (!known && (!user.trim() || !pass))} onclick={() => void send()}>{t("tx.send.go")}</Button>
    {/if}
    <p class="text-s text-sub">{t("tx.send.self")}</p>
  </div>
</Dialog>
