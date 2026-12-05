import { describe, expect, test } from "vite-plus/test";
import {
  buildBaselineOpportunities,
  DAILY_SYNC_INTERVAL_MS,
  daysUntilDeadline,
  DEFAULT_OPPORTUNITY_FEEDS,
  isOpportunitiesStale,
  mergeOpportunities,
  parseOpportunityFeed,
} from "./opportunities.ts";

describe("opportunities daily engine", () => {
  test("seeds 25+ rich-get-richer perks across AI credits, Mercury LLC, OSS, and all 3 fronts", () => {
    const items = buildBaselineOpportunities("2026-12-05T12:00:00.000Z");
    expect(items.length).toBeGreaterThanOrEqual(24);
    const fronts = new Set(items.map((i) => i.front));
    expect(fronts.has("ai_credits")).toBe(true);
    expect(fronts.has("mercury_perks")).toBe(true);
    expect(fronts.has("oss_freebies")).toBe(true);
    expect(fronts.has("audio")).toBe(true);
    expect(fronts.has("anatome")).toBe(true);
    expect(fronts.has("queue")).toBe(true);
    expect(fronts.has("compliance")).toBe(true);
  });

  test("scrapes html_links perk directories like Mercury Perks and extracts value badges", () => {
    const html = `<html><body>
      <a href="/perks/aws">AWS Activate $5,000 credits</a>
      <a href="/perks/notion">Notion 6 months free + AI</a>
      <a href="/about">About Us</a>
    </body></html>`;
    const parsed = parseOpportunityFeed(DEFAULT_OPPORTUNITY_FEEDS[0]!, html, "2026-12-05T12:00:00.000Z");
    expect(parsed).toHaveLength(2);
    expect(parsed[0]!.url).toBe("https://mercury.com/perks/aws");
    expect(parsed[0]!.valueLabel).toBe("$5,000");
    expect(parsed[1]!.valueLabel).toBe("6 months free");
  });

  test("parses RSS 2.0 XML feeds cleanly without external deps", () => {
    const rss = `<?xml version="1.0"?>
      <rss version="2.0"><channel>
        <item>
          <title><![CDATA[NLnet opens €50k Rust Audio Call]]></title>
          <link>https://nlnet.nl/news/2026-12-rust-call</link>
          <description><![CDATA[<p>Open source grants up to &euro;50k for audio &amp; DSP.</p>]]></description>
          <pubDate>Fri, 04 Dec 2026 10:00:00 GMT</pubDate>
        </item>
      </channel></rss>`;
    const nlnetFeed = DEFAULT_OPPORTUNITY_FEEDS.find((f) => f.id === "feed-nlnet-news")!;
    const parsed = parseOpportunityFeed(nlnetFeed, rss, "2026-12-05T12:00:00.000Z");
    expect(parsed).toHaveLength(1);
    expect(parsed[0]!.title).toBe("NLnet opens €50k Rust Audio Call");
    expect(parsed[0]!.isLiveFeed).toBe(true);
  });

  test("parses HN Algolia JSON feed cleanly", () => {
    const payload = JSON.stringify({
      hits: [
        {
          objectID: "42991234",
          title: "Groq launches $10k bootstrapped startup credits",
          url: "https://groq.com/startups",
          created_at: "2026-12-05T08:00:00.000Z",
          points: 184,
          num_comments: 42,
        },
      ],
    });
    const hnFeed = DEFAULT_OPPORTUNITY_FEEDS.find((f) => f.format === "hn_algolia")!;
    const parsed = parseOpportunityFeed(hnFeed, payload, "2026-12-05T12:00:00.000Z");
    expect(parsed).toHaveLength(1);
    expect(parsed[0]!.summary).toContain("184 pts");
  });

  test("merges incoming items while preserving user status and computes daily staleness", () => {
    const base = buildBaselineOpportunities("2026-12-05T12:00:00.000Z");
    const claimed = base.map((x) => (x.id === "opp-nlnet-ngi0-2027" ? { ...x, status: "applied" as const } : x));
    const incoming = [base[0]!, { ...base[0]!, id: "live-new-deal", title: "Fresh Live Grant", url: "https://example.com/fresh-grant", isLiveFeed: true }];
    const merged = mergeOpportunities(claimed, incoming, "2026-12-06T12:00:00.000Z");
    expect(merged.addedCount).toBe(1);
    expect(merged.items.find((x) => x.id === "opp-nlnet-ngi0-2027")?.status).toBe("applied");

    const now = Date.parse("2026-12-05T12:00:00.000Z");
    expect(daysUntilDeadline("2027-01-03", now)).toBe(30);
    expect(isOpportunitiesStale("2026-12-04T11:00:00.000Z", now, DAILY_SYNC_INTERVAL_MS)).toBe(true);
  });
});
