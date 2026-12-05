import { describe, expect, test } from "vite-plus/test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createOpportunitiesService } from "./opportunities.ts";

describe("server opportunities & AI perk hunter service", () => {
  test("seeds, scrapes HTML/RSS/JSON feeds, runs AI perk hunt, and persists to disk", async () => {
    const dir = mkdtempSync(join(tmpdir(), "openbooks-opps-"));
    try {
      const mockFetch = (async (input: string | URL | Request) => {
        const u = String(input);
        if (u.includes("mercury.com/perks")) {
          return new Response(`<a href="/perks/posthog">PostHog $50,000 credits</a>`, { status: 200 });
        }
        if (u.includes("nlnet.nl")) {
          return new Response(
            `<rss><channel><item><title>NLnet 2027 Rust Audio Grant</title><link>https://nlnet.nl/rust-2027</link><description>Up to 50k EUR</description></item></channel></rss>`,
            { status: 200 },
          );
        }
        if (u.includes("hn.algolia.com")) {
          return new Response(
            JSON.stringify({ hits: [{ objectID: "999", title: "Fireworks AI $5k Startup Credits", url: "https://fireworks.ai/startups", points: 140 }] }),
            { status: 200 },
          );
        }
        return new Response("upstream timeout", { status: 503 });
      }) as unknown as typeof fetch;

      const svc = createOpportunitiesService({ home: dir, autoDailySync: false, fetchFn: mockFetch });
      const synced = await svc.syncNow();
      expect(synced.items.some((x) => x.url === "https://mercury.com/perks/posthog")).toBe(true);
      expect(synced.items.some((x) => x.url === "https://nlnet.nl/rust-2027")).toBe(true);

      const hunted = await svc.aiDiscover("free AI inference credits Groq Fireworks Claude");
      expect(hunted.items.some((x) => x.url === "https://fireworks.ai/startups")).toBe(true);
      expect(hunted.query).toContain("Groq");

      svc.setStatus("opp-claude-oss-6mo", "applied");
      const svc2 = createOpportunitiesService({ home: dir, autoDailySync: false, fetchFn: mockFetch });
      expect(svc2.getState().items.find((x) => x.id === "opp-claude-oss-6mo")?.status).toBe("applied");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
