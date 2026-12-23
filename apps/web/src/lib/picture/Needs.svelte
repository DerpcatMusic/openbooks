<script lang="ts">
  // What needs you, across all the businesses: rows to file, transfers to confirm, a bank that stopped, a card that hides its
  // purchases, the next tax dates. Each is one press away.
  import { api, type AllConnection } from "#lib/api.ts";
  import { t } from "#lib/i18n.svelte.ts";
  import { S } from "#lib/stores/books.svelte.ts";
  import { loadAudit, TAX } from "#lib/taxes.svelte.ts";
  import { url } from "#lib/nav.ts";
  import { Icon, type IconName } from "#lib/ui/index.ts";
  import { moneyText } from "#lib/ui/money.ts";
  import { scramble } from "#lib/privacy.svelte.ts";
  import { providerName } from "../../routes/connections/providers.ts";
  import { P } from "./picture.svelte.ts";

  let conns = $state<AllConnection[]>([]),
    moves = $state(0);
  $effect(() => {
    void S.v;
    void S.rev;
    Promise.all((S.data?.entities ?? []).map((e) => api.transfers(e.id)))
      .then((rs) => (moves = new Set(rs.flatMap((r) => r.suggestions).map((m) => `${m.out.entity}/${m.out.id}`)).size))
      .catch(() => (moves = 0));
    api.allConnections().then((r) => (conns = r.connections)).catch(() => (conns = []));
  });
  $effect(() => {
    void S.v;
    void S.rev;
    void loadAudit(S.year);
  });
  type Item = { key: string; icon: IconName; tone: string; text: string; href: string };
  const items = $derived.by((): Item[] => {
    const f = P.flow,
      out: Item[] = [];
    if (!f) return out;
    for (const c of conns.filter((c) => c.connected && (c.needsYou || c.lastError)))
      out.push({ key: `c:${c.entity}:${c.provider}`, icon: "alert", tone: "var(--color-bad)", text: t("need.conn", { name: providerName(c.provider) }), href: "/connections" });
    for (const d of (TAX.audit?.deadlines ?? []).filter((d) => d.status === "overdue" || (d.status !== "done" && d.days <= 30)).slice(0, 2))
      out.push({
        key: d.id,
        icon: "calendar",
        tone: d.status === "overdue" ? "var(--color-bad)" : "var(--color-warn)",
        text: d.days === 0 ? t("need.today", { what: d.title }) : t(d.days < 0 ? "need.late" : "need.due", { what: d.title, n: Math.abs(d.days) }),
        href: "/taxes",
      });
    const ask = f.txns.filter((x) => x.category === "ask").length;
    if (ask) out.push({ key: "ask", icon: "tag", tone: "var(--color-warn)", text: t("need.file", { n: ask }), href: "/transactions/ask" });
    if (moves) out.push({ key: "move", icon: "refresh", tone: "var(--color-accent)", text: t("need.move", { n: moves }), href: "/money" });
    const card = -f.txns.filter((x) => x.category.endsWith(':credit-card')).reduce((n, x) => n + x.amount, 0);
    if (card > 1) out.push({ key: "card", icon: "card", tone: "var(--color-accent)", text: t("need.card", { amount: moneyText(scramble(card), f.currency, false) }), href: "/connections#isracard" });
    return out;
  });
</script>

<section aria-label={t("need.title")} class="tiles" style:--tile="15rem">
  {#each items as it (it.key)}
    <a href={url(it.href)} class="panel flex items-center gap-3 p-3 transition-colors hover:bg-fill">
      <span class="tint grid size-8 shrink-0 place-items-center rounded text-l" style:--c={it.tone}><Icon name={it.icon} /></span>
      <span class="min-w-0 flex-1 font-bold" dir="auto">{it.text}</span>
      <Icon name="chevron-right" class="text-sub" />
    </a>
  {:else}<p class="flex items-center gap-2 text-sub"><Icon name="check" class="text-good" />{t("need.clear")}</p>{/each}
</section>
