// Persistent Daily-Updating Opportunities, Perks & AI Hunter Service for OpenBooks Server
// Stores state atomically in <OPENBOOKS_HOME>/opportunities.json, runs a daily (24h) multi-source harvester,
// and exposes an AI-assisted perk discovery endpoint (POST /api/opportunities/ai-discover).
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  buildBaselineOpportunities,
  DAILY_SYNC_INTERVAL_MS,
  DEFAULT_OPPORTUNITY_FEEDS,
  isOpportunitiesStale,
  mergeOpportunities,
  parseOpportunityFeed,
  type FeedSyncHealth,
  type OpportunityFeedSource,
  type OpportunityFront,
  type OpportunityItem,
  type OpportunityKind,
  type OpportunityStatus,
  type OpportunitiesStore,
} from "@openbooks/core";

const USER_AGENT = "Mozilla/5.0 (compatible; OpenBooks-Opportunities/1.0; +https://github.com/DerpcatMusic/openbooks)";

export interface OpportunitiesServiceOptions {
  home: string;
  autoDailySync?: boolean;
  syncIntervalMs?: number;
  fetchFn?: typeof fetch;
  onUpdated?: () => void;
}

export interface CustomOpportunityInput {
  front: OpportunityFront;
  kind?: OpportunityKind;
  title: string;
  summary?: string;
  valueLabel?: string;
  numericValueUsd?: number;
  sourceName?: string;
  url: string;
  deadline?: string;
  actionNote?: string;
}

export interface AiProviderConfig {
  provider?: string;
  model?: string;
  key?: string;
  url?: string;
}

function classifyFrontFromPrompt(prompt: string): OpportunityFront {
  const p = prompt.toLowerCase();
  if (/(claude|groq|openai|anthropic|llm|ai credit|gpu|bedrock|vertex|modal|fireworks)/.test(p)) return "ai_credits";
  if (/(mercury|llc perk|mixpanel|posthog|notion|linear|sentry|aws)/.test(p)) return "mercury_perks";
  if (/(open source|oss|maintainer|github|1password|jetbrains|agpl|mit)/.test(p)) return "oss_freebies";
  if (/(audio|plugin|vst|dsp|rust|synth|matari|nlnet)/.test(p)) return "audio";
  if (/(pilates|anatome|cardcom|white.?label|wellness)/.test(p)) return "anatome";
  if (/(queue|arbox|boostapp|fitness|subbing)/.test(p)) return "queue";
  return "global_perks";
}

export function createOpportunitiesService(opts: OpportunitiesServiceOptions) {
  const filePath = join(opts.home, "opportunities.json");
  const syncIntervalMs = opts.syncIntervalMs ?? DAILY_SYNC_INTERVAL_MS;
  const fetcher = opts.fetchFn ?? fetch;

  let syncing = false;
  let timer: ReturnType<typeof setInterval> | null = null;
  let startupTimer: ReturnType<typeof setTimeout> | null = null;

  function loadStore(): OpportunitiesStore {
    const nowIso = new Date().toISOString();
    if (existsSync(filePath)) {
      try {
        const raw = JSON.parse(readFileSync(filePath, "utf8")) as Partial<OpportunitiesStore>;
        if (raw && Array.isArray(raw.items)) {
          const merged = mergeOpportunities(raw.items, buildBaselineOpportunities(nowIso), nowIso);
          // Merge any new default feeds while preserving user feed toggles
          const existingFeedIds = new Set((raw.feeds ?? []).map((f) => f.id));
          const feeds = [...(Array.isArray(raw.feeds) ? raw.feeds : []), ...DEFAULT_OPPORTUNITY_FEEDS.filter((f) => !existingFeedIds.has(f.id))];
          return {
            version: 1,
            lastSyncedAt: raw.lastSyncedAt ?? null,
            nextSyncAt: raw.nextSyncAt ?? null,
            syncIntervalMs: raw.syncIntervalMs ?? syncIntervalMs,
            items: merged.items,
            feeds: feeds.length > 0 ? feeds : DEFAULT_OPPORTUNITY_FEEDS,
            feedHealth: Array.isArray(raw.feedHealth) ? raw.feedHealth : [],
          };
        }
      } catch {
        // fall through to clean seed
      }
    }
    const seeded: OpportunitiesStore = {
      version: 1,
      lastSyncedAt: null,
      nextSyncAt: null,
      syncIntervalMs,
      items: buildBaselineOpportunities(nowIso),
      feeds: DEFAULT_OPPORTUNITY_FEEDS,
      feedHealth: [],
    };
    saveStore(seeded);
    return seeded;
  }

  function saveStore(store: OpportunitiesStore) {
    mkdirSync(dirname(filePath), { recursive: true });
    const tmp = `${filePath}.tmp.${process.pid}.${Date.now()}`;
    writeFileSync(tmp, JSON.stringify(store, null, 2), "utf8");
    renameSync(tmp, filePath);
  }

  async function syncNow(): Promise<OpportunitiesStore & { syncing: boolean; addedCount: number }> {
    const current = loadStore();
    if (syncing) return { ...current, syncing: true, addedCount: 0 };
    syncing = true;
    try {
      const nowIso = new Date().toISOString();
      const nextSyncAt = new Date(Date.now() + syncIntervalMs).toISOString();
      const enabledFeeds = current.feeds.filter((f) => f.enabled);
      const incoming: OpportunityItem[] = [...buildBaselineOpportunities(nowIso)];
      const health: FeedSyncHealth[] = [];

      await Promise.all(
        enabledFeeds.map(async (feed) => {
          const ctrl = new AbortController();
          const timeout = setTimeout(() => ctrl.abort(), 8000);
          try {
            const res = await fetcher(feed.url, {
              headers: {
                "User-Agent": USER_AGENT,
                Accept: "application/rss+xml, application/atom+xml, application/json, text/xml, text/html, */*",
              },
              signal: ctrl.signal,
            });
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            const text = await res.text();
            const parsed = parseOpportunityFeed(feed, text, nowIso);
            incoming.push(...parsed);
            health.push({
              feedId: feed.id,
              name: feed.name,
              ok: true,
              fetchedAt: nowIso,
              itemsFound: parsed.length,
              addedCount: parsed.length,
            });
          } catch (err) {
            health.push({
              feedId: feed.id,
              name: feed.name,
              ok: false,
              fetchedAt: nowIso,
              itemsFound: 0,
              addedCount: 0,
              error: err instanceof Error ? err.message : "fetch failed",
            });
          } finally {
            clearTimeout(timeout);
          }
        }),
      );

      const merged = mergeOpportunities(current.items, incoming, nowIso);
      const updated: OpportunitiesStore = {
        version: 1,
        lastSyncedAt: nowIso,
        nextSyncAt,
        syncIntervalMs,
        items: merged.items,
        feeds: current.feeds,
        feedHealth: health,
      };
      saveStore(updated);
      opts.onUpdated?.();
      return { ...updated, syncing: false, addedCount: merged.addedCount };
    } finally {
      syncing = false;
    }
  }

  /**
   * AI-Powered Perk & Opportunity Hunter:
   * 1) Searches live HN Algolia + web directories matching the user's natural-language prompt.
   * 2) If OpenBooks has an AI provider key configured (Anthropic/OpenAI/Ollama), uses it to extract & rank structured perks.
   * 3) Always merges discovered deals directly into opportunities.json so they appear in the live row immediately.
   */
  async function aiDiscover(
    prompt: string,
    aiCfg?: AiProviderConfig | null,
  ): Promise<OpportunitiesStore & { addedCount: number; usedAiModel: string | null; query: string }> {
    const cleanPrompt = prompt.trim().slice(0, 300);
    const store = loadStore();
    const nowIso = new Date().toISOString();
    const targetFront = classifyFrontFromPrompt(cleanPrompt);

    // 1. Live HN Algolia search tailored to the prompt
    const searchUrl = `https://hn.algolia.com/api/v1/search_by_date?query=${encodeURIComponent(cleanPrompt)}&tags=story&hitsPerPage=8`;
    const discovered: OpportunityItem[] = [];
    const ctrl = new AbortController();
    const timeout = setTimeout(() => ctrl.abort(), 8000);
    try {
      const res = await fetcher(searchUrl, { headers: { "User-Agent": USER_AGENT }, signal: ctrl.signal });
      if (res.ok) {
        const text = await res.text();
        const parsed = parseOpportunityFeed(
          {
            id: `ai-hunt-${Date.now().toString(36)}`,
            name: `AI Hunt: ${cleanPrompt.slice(0, 28)}`,
            front: targetFront,
            kind: "ai_discovered",
            url: searchUrl,
            format: "hn_algolia",
            enabled: true,
            maxItems: 6,
            defaultValueLabel: "AI Discovered",
          },
          text,
          nowIso,
        );
        discovered.push(...parsed.map((x) => ({ ...x, priority: 18, tags: ["ai-hunt", targetFront] })));
      }
    } catch {
      // keep going even if HN search times out
    } finally {
      clearTimeout(timeout);
    }

    // 2. Optional LLM synthesis if OpenBooks AI provider is configured
    let usedAiModel: string | null = null;
    if (aiCfg?.key && (aiCfg.provider === "anthropic" || aiCfg.provider === "openai")) {
      try {
        const sysPrompt =
          'You are a startup perks & non-dilutive grants researcher for a bootstrapped solo founder (Wyoming LLC + Israeli Osek + open-source Rust/AI developer). Return ONLY a JSON array of up to 4 real, verifiable perks/credits/grants matching the user request. Each item: {"title": string, "valueLabel": string, "summary": string, "url": string, "actionNote": string, "deadline"?: "YYYY-MM-DD"}. Never invent fake URLs.';
        let rawJsonText = "";
        if (aiCfg.provider === "anthropic") {
          const model = aiCfg.model || "claude-sonnet-4-20250514";
          usedAiModel = `anthropic/${model}`;
          const r = await fetcher("https://api.anthropic.com/v1/messages", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "x-api-key": aiCfg.key,
              "anthropic-version": "2023-06-01",
            },
            body: JSON.stringify({
              model,
              max_tokens: 900,
              system: sysPrompt,
              messages: [{ role: "user", content: cleanPrompt }],
            }),
          });
          if (r.ok) {
            const j = (await r.json()) as { content?: { text?: string }[] };
            rawJsonText = j.content?.[0]?.text ?? "";
          }
        } else if (aiCfg.provider === "openai") {
          const model = aiCfg.model || "gpt-4o-mini";
          usedAiModel = `openai/${model}`;
          const r = await fetcher("https://api.openai.com/v1/chat/completions", {
            method: "POST",
            headers: { "Content-Type": "application/json", Authorization: `Bearer ${aiCfg.key}` },
            body: JSON.stringify({
              model,
              messages: [
                { role: "system", content: sysPrompt },
                { role: "user", content: cleanPrompt },
              ],
            }),
          });
          if (r.ok) {
            const j = (await r.json()) as { choices?: { message?: { content?: string } }[] };
            rawJsonText = j.choices?.[0]?.message?.content ?? "";
          }
        }
        const arrMatch = /\[[\s\S]*\]/.exec(rawJsonText);
        if (arrMatch) {
          const parsedArr = JSON.parse(arrMatch[0]) as Record<string, unknown>[];
          for (const row of parsedArr.slice(0, 4)) {
            const title = String(row.title ?? "").trim();
            const url = String(row.url ?? "").trim();
            if (!title || !url.startsWith("http")) continue;
            discovered.push({
              id: `ai-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
              front: targetFront,
              kind: "ai_discovered",
              title: title.slice(0, 140),
              summary: String(row.summary ?? "AI-researched perk").slice(0, 240),
              valueLabel: String(row.valueLabel ?? "AI Found").slice(0, 40),
              numericValueUsd: 0,
              sourceName: `AI (${usedAiModel})`,
              url,
              deadline: typeof row.deadline === "string" && /^\d{4}-\d{2}-\d{2}$/.test(row.deadline) ? row.deadline : undefined,
              publishedAt: nowIso,
              discoveredAt: nowIso,
              updatedAt: nowIso,
              status: "new",
              isLiveFeed: true,
              tags: ["ai-researched", targetFront],
              actionNote: String(row.actionNote ?? "Verify eligibility and claim.").slice(0, 220),
              priority: 12,
            });
          }
        }
      } catch {
        // gracefully fall back to live web search items
      }
    }

    const merged = mergeOpportunities(store.items, discovered, nowIso);
    const updated: OpportunitiesStore = {
      ...store,
      lastSyncedAt: nowIso,
      items: merged.items,
    };
    saveStore(updated);
    opts.onUpdated?.();
    return { ...updated, addedCount: merged.addedCount, usedAiModel, query: cleanPrompt };
  }

  function setStatus(id: string, status: OpportunityStatus): OpportunitiesStore {
    const store = loadStore();
    const nowIso = new Date().toISOString();
    const items = store.items.map((item) => (item.id === id ? { ...item, status, updatedAt: nowIso } : item));
    const merged = mergeOpportunities(items, [], nowIso);
    const updated: OpportunitiesStore = { ...store, items: merged.items };
    saveStore(updated);
    opts.onUpdated?.();
    return updated;
  }

  function addCustom(input: CustomOpportunityInput): OpportunitiesStore {
    const store = loadStore();
    const nowIso = new Date().toISOString();
    const id = `custom-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    const item: OpportunityItem = {
      id,
      front: input.front,
      kind: input.kind ?? "credit_deal",
      title: input.title.trim().slice(0, 140),
      summary: (input.summary ?? "").trim().slice(0, 260) || "Custom tracked opportunity",
      valueLabel: (input.valueLabel ?? "Custom Deal").trim().slice(0, 40),
      numericValueUsd: Number.isFinite(input.numericValueUsd) ? Math.max(0, Number(input.numericValueUsd)) : 0,
      sourceName: (input.sourceName ?? "Manual").trim().slice(0, 60),
      url: input.url.trim(),
      deadline: input.deadline && /^\d{4}-\d{2}-\d{2}$/.test(input.deadline) ? input.deadline : undefined,
      publishedAt: nowIso,
      discoveredAt: nowIso,
      updatedAt: nowIso,
      status: "saved",
      isLiveFeed: false,
      tags: ["custom", input.front],
      actionNote: (input.actionNote ?? "Review and execute.").trim().slice(0, 220),
      priority: 5,
    };
    const merged = mergeOpportunities(store.items, [item], nowIso);
    const updated: OpportunitiesStore = { ...store, items: merged.items };
    saveStore(updated);
    opts.onUpdated?.();
    return updated;
  }

  function upsertFeed(feed: OpportunityFeedSource): OpportunitiesStore {
    const store = loadStore();
    const exists = store.feeds.some((f) => f.id === feed.id);
    const feeds = exists ? store.feeds.map((f) => (f.id === feed.id ? feed : f)) : [...store.feeds, feed];
    const updated: OpportunitiesStore = { ...store, feeds };
    saveStore(updated);
    opts.onUpdated?.();
    return updated;
  }

  function startDailyScheduler() {
    if (opts.autoDailySync === false) return;
    if (process.env.VITEST || process.env.OPENBOOKS_DAILY_OPPS === "0") return;

    const checkAndSync = () => {
      const store = loadStore();
      if (isOpportunitiesStale(store.lastSyncedAt, Date.now(), syncIntervalMs)) {
        void syncNow().catch(() => {});
      }
    };

    startupTimer = setTimeout(checkAndSync, 4_000);
    timer = setInterval(checkAndSync, 60 * 60 * 1000);
  }

  function stopDailyScheduler() {
    if (startupTimer) clearTimeout(startupTimer);
    if (timer) clearInterval(timer);
    startupTimer = null;
    timer = null;
  }

  return {
    getState: () => ({ ...loadStore(), syncing }),
    syncNow,
    aiDiscover,
    setStatus,
    addCustom,
    upsertFeed,
    startDailyScheduler,
    stopDailyScheduler,
  };
}
