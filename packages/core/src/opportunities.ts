// Daily-Updating Opportunities, Perks & Deals Engine (Core)
// "Rich Get Richer" Dynamic Harvester: tracks curated + daily auto-scraped + AI-discovered
// LLC perks (Mercury full stack), AI & Compute credits (Claude, Groq, AWS, GCP, NVIDIA),
// Open-Source maintainer freebies, non-dilutive grants, and front-specific deals.

export type OpportunityFront = "ai_credits" | "mercury_perks" | "oss_freebies" | "audio" | "anatome" | "queue" | "global_perks" | "compliance";

export type OpportunityKind =
  | "grant"
  | "credit_deal"
  | "oss_perk"
  | "revenue_play"
  | "distribution"
  | "exit_wedge"
  | "deadline"
  | "live_feed"
  | "ai_discovered";

export type OpportunityStatus = "new" | "saved" | "applied" | "claimed" | "dismissed";
export type OpportunityFeedFormat = "rss" | "atom" | "hn_algolia" | "json" | "html_links";

export interface OpportunityItem {
  readonly id: string;
  readonly front: OpportunityFront;
  readonly kind: OpportunityKind;
  readonly title: string;
  readonly summary: string;
  readonly valueLabel: string;
  readonly numericValueUsd: number;
  readonly sourceName: string;
  readonly url: string;
  readonly deadline?: string; // YYYY-MM-DD
  readonly publishedAt: string; // ISO
  readonly discoveredAt: string; // ISO
  readonly updatedAt: string; // ISO
  readonly status: OpportunityStatus;
  readonly isLiveFeed: boolean;
  readonly tags: readonly string[];
  readonly actionNote: string;
  readonly priority: number; // 1 (urgent) .. 100
}

export interface OpportunityFeedSource {
  readonly id: string;
  readonly name: string;
  readonly front: OpportunityFront;
  readonly kind: OpportunityKind;
  readonly url: string;
  readonly format: OpportunityFeedFormat;
  readonly enabled: boolean;
  readonly maxItems: number;
  readonly defaultValueLabel: string;
  /** Optional path substring filter for html_links format (e.g. "/perks/", "/deals/", "/companies/") */
  readonly linkFilter?: string;
}

export interface FeedSyncHealth {
  readonly feedId: string;
  readonly name: string;
  readonly ok: boolean;
  readonly fetchedAt: string;
  readonly itemsFound: number;
  readonly addedCount: number;
  readonly error?: string;
}

export interface OpportunitiesStore {
  readonly version: 1;
  readonly lastSyncedAt: string | null;
  readonly nextSyncAt: string | null;
  readonly syncIntervalMs: number;
  readonly items: readonly OpportunityItem[];
  readonly feeds: readonly OpportunityFeedSource[];
  readonly feedHealth: readonly FeedSyncHealth[];
}

export const DAILY_SYNC_INTERVAL_MS = 24 * 60 * 60 * 1000;

export const DEFAULT_OPPORTUNITY_FEEDS: readonly OpportunityFeedSource[] = [
  {
    id: "feed-mercury-perks-dir",
    name: "Mercury Perks Directory",
    front: "mercury_perks",
    kind: "credit_deal",
    url: "https://mercury.com/perks",
    format: "html_links",
    enabled: true,
    maxItems: 12,
    defaultValueLabel: "Mercury LLC Perk",
    linkFilter: "/perks/",
  },
  {
    id: "feed-creditforstartups",
    name: "CreditForStartups Index",
    front: "ai_credits",
    kind: "credit_deal",
    url: "https://creditforstartups.com/",
    format: "html_links",
    enabled: true,
    maxItems: 10,
    defaultValueLabel: "Startup Credits",
    linkFilter: "/companies/",
  },
  {
    id: "feed-findaicredits",
    name: "FindAICredits Deals",
    front: "ai_credits",
    kind: "credit_deal",
    url: "https://findaicredits.com/",
    format: "html_links",
    enabled: true,
    maxItems: 10,
    defaultValueLabel: "Free AI Credits",
    linkFilter: "/deals/",
  },
  {
    id: "feed-nlnet-news",
    name: "NLnet Foundation Grants",
    front: "audio",
    kind: "grant",
    url: "https://nlnet.nl/news/feed.xml",
    format: "rss",
    enabled: true,
    maxItems: 6,
    defaultValueLabel: "€5k–€50k Grant",
  },
  {
    id: "feed-hn-ai-credits",
    name: "HN AI Credits, Grants & OSS Perks",
    front: "ai_credits",
    kind: "live_feed",
    url: "https://hn.algolia.com/api/v1/search_by_date?query=%22startup%20credits%22%20OR%20%22free%20credits%22%20OR%20%22open%20source%20grant%22%20OR%20%22Claude%20for%22%20OR%20%22Groq%22&tags=story&hitsPerPage=10",
    format: "hn_algolia",
    enabled: true,
    maxItems: 8,
    defaultValueLabel: "Live Deal / Radar",
  },
  {
    id: "feed-bpb-audio",
    name: "Bedroom Producers Blog",
    front: "audio",
    kind: "distribution",
    url: "https://bedroomproducersblog.com/feed/",
    format: "rss",
    enabled: true,
    maxItems: 5,
    defaultValueLabel: "Audio Market Pulse",
  },
  {
    id: "feed-kvr-audio",
    name: "KVR Audio News & Deals",
    front: "audio",
    kind: "distribution",
    url: "https://www.kvraudio.com/rss/kvr_news.xml",
    format: "rss",
    enabled: true,
    maxItems: 5,
    defaultValueLabel: "Plugin Deals Pulse",
  },
];

export function buildBaselineOpportunities(nowIso = new Date().toISOString()): OpportunityItem[] {
  const base = (item: Omit<OpportunityItem, "publishedAt" | "discoveredAt" | "updatedAt" | "status" | "isLiveFeed">): OpportunityItem => ({
    ...item,
    publishedAt: nowIso,
    discoveredAt: nowIso,
    updatedAt: nowIso,
    status: "new",
    isLiveFeed: false,
  });

  return [
    // === AI & COMPUTE CREDITS (BOOTSTRAPPED + OSS) ===
    base({
      id: "opp-claude-oss-6mo",
      front: "oss_freebies",
      kind: "oss_perk",
      title: "Claude for Open Source — 6 Months Free Claude Ultra / Max 20x",
      summary: "$1,200 value ($200/mo × 6) for open-source maintainers. Includes discretionary Ecosystem Impact Track even below star caps.",
      valueLabel: "$1,200 (6 mo Free)",
      numericValueUsd: 1200,
      sourceName: "Anthropic",
      url: "https://claude.com/contact-sales/claude-for-oss",
      tags: ["claude", "open-source", "6-months-free"],
      actionNote: "Apply with GitHub profile highlighting KONTRA / openbooks / RELAY under the Ecosystem Impact Track.",
      priority: 1,
    }),
    base({
      id: "opp-claude-startups-stack",
      front: "ai_credits",
      kind: "credit_deal",
      title: "Claude for Startups — 1 Yr Team (5 Seats) + $1k API + $45k AI Stack",
      summary:
        "Expanded Oct 2026 to bootstrapped LLCs (no VC needed!). Cohort paused Oct 13—join waitlist for next opening (incl. 12m ElevenLabs, $5k ClickHouse, 6m Hex, 3m Granola).",
      valueLabel: "$46,000+ Stack",
      numericValueUsd: 46000,
      sourceName: "Anthropic Startups",
      url: "https://creditforstartups.com/companies/anthropic",
      tags: ["claude", "bootstrapped", "waitlist"],
      actionNote: "Join reopen alert with company domain email (dolmengatemedia.com) so you claim Day 1 of next cohort.",
      priority: 2,
    }),
    base({
      id: "opp-groq-startups-10k",
      front: "ai_credits",
      kind: "credit_deal",
      title: "Groq for Startups / Builders — $10,000 Free GroqCloud LPU Credits",
      summary:
        "Non-VC bootstrapped LLCs eligible! Ultra-fast LPU inference credits. Note: 90-day expiry once awarded, so apply right when you have a workload ready.",
      valueLabel: "$10,000 Credits",
      numericValueUsd: 10000,
      sourceName: "GroqCloud",
      url: "https://e8.team/resources/groq-for-startups/",
      tags: ["groq", "lpu", "no-vc"],
      actionNote: "Apply via Groq Partner/Startups form right before heavy inference/batch workloads (90-day clock starts at grant).",
      priority: 3,
    }),
    base({
      id: "opp-aws-mercury-5k",
      front: "mercury_perks",
      kind: "credit_deal",
      title: "AWS Activate via Mercury Perks ($5,000 — Covers Claude Bedrock)",
      summary: "Claimable immediately with Dolmen Gate Media LLC + Mercury checking. Covers Amazon Bedrock (Claude/Llama/Nova), EC2, S3, Lambda.",
      valueLabel: "$5,000 Credits",
      numericValueUsd: 5000,
      sourceName: "Mercury Perks",
      url: "https://mercury.com/perks/aws",
      tags: ["mercury", "aws", "bedrock"],
      actionNote: "Redeem inside Mercury Perks dashboard using exact LLC name & domain email matching Mercury.",
      priority: 4,
    }),
    base({
      id: "opp-nvidia-inception",
      front: "ai_credits",
      kind: "credit_deal",
      title: "NVIDIA Inception (Free Bootstrapped Tier — GPU Discounts + Cloud)",
      summary:
        "Zero equity, no VC, no expiry clock. Unlocks preferred GPU hardware pricing, cloud credits, and technical showcase for MORF shaders & ONNX DSP.",
      valueLabel: "$5,000+ Hardware/Cloud",
      numericValueUsd: 5000,
      sourceName: "NVIDIA",
      url: "https://www.nvidia.com/en-us/startups/",
      tags: ["gpu", "shader", "bootstrapped"],
      actionNote: "Apply under Dolmen Gate Media LLC / Matari Audio highlighting MORF GPU shaders & neural audio.",
      priority: 5,
    }),
    base({
      id: "opp-gcp-startups-2k",
      front: "ai_credits",
      kind: "credit_deal",
      title: "Google Cloud for Startups (Bootstrapped Start Tier — $2,000 Credits)",
      summary:
        "Available to bootstrapped LLCs without VC backing (scales up to $200k–$350k if later backed by a partner accelerator/VC). Covers Vertex AI & Gemini API.",
      valueLabel: "$2,000 Credits",
      numericValueUsd: 2000,
      sourceName: "Google Cloud",
      url: "https://cloud.google.com/startup",
      tags: ["gcp", "vertex-ai", "bootstrapped"],
      actionNote: "Apply with Dolmen Gate Media LLC domain & billing account when ready to use GCP/Vertex AI.",
      priority: 12,
    }),
    base({
      id: "opp-azure-founders-hub",
      front: "ai_credits",
      kind: "credit_deal",
      title: "Microsoft for Startups Founders Hub (Up to $150k Azure + OpenAI)",
      summary:
        "Open to solo bootstrapped founders (starts at $1k–$5k, unlocks $25k–$150k on milestones). Includes Azure OpenAI, GitHub Enterprise, LinkedIn credits.",
      valueLabel: "$1k–$150k Credits",
      numericValueUsd: 5000,
      sourceName: "Microsoft",
      url: "https://www.microsoft.com/en-us/startups",
      tags: ["azure", "openai", "no-vc"],
      actionNote: "Apply with LinkedIn + company domain; verify business to unlock higher Azure OpenAI tiers.",
      priority: 13,
    }),

    // === MERCURY FULL LLC PERKS STACK ===
    base({
      id: "opp-mercury-elevenlabs",
      front: "mercury_perks",
      kind: "credit_deal",
      title: "ElevenLabs Grants / Mercury Perk (12 Months Free / $5,500 Value)",
      summary: "Massive voice/audio synthesis & SFX credit grant for startups—directly usable for Matari Audio trailers, AnatoMe voiceovers, and prototypes.",
      valueLabel: "$5,500 / 12 mo Free",
      numericValueUsd: 5500,
      sourceName: "Mercury / ElevenLabs",
      url: "https://elevenlabs.io/grants",
      tags: ["mercury", "audio", "ai-voice"],
      actionNote: "Apply via ElevenLabs Grants or Mercury AI bundle using Dolmen Gate Media LLC.",
      priority: 6,
    }),
    base({
      id: "opp-mercury-posthog-mixpanel",
      front: "mercury_perks",
      kind: "credit_deal",
      title: "Analytics Whale Stack: PostHog ($50k) + Mixpanel ($50k–$145k) + Amplitude ($40k)",
      summary: "Bootstrapped LLCs unlock enterprise product analytics & session replay free for 12 months via Mercury Perks.",
      valueLabel: "$140,000+ Credits",
      numericValueUsd: 50000,
      sourceName: "Mercury Perks",
      url: "https://mercury.com/perks",
      tags: ["mercury", "analytics", "hold-until-launch"],
      actionNote: "Hold redemption until Kurv / AnatoMe 2.0 traffic scales so the 12-month clock doesn't burn idle.",
      priority: 14,
    }),
    base({
      id: "opp-mercury-dev-stack",
      front: "mercury_perks",
      kind: "credit_deal",
      title: "Mercury Dev & Ops Bundle: Sentry ($5k) + Neon ($1k) + Supabase ($300) + Linear (6m)",
      summary: "Production crash reporting (Sentry), serverless Postgres (Neon/Supabase), and issue tracking (Linear 6 months free) for $0.",
      valueLabel: "$6,800+ Free",
      numericValueUsd: 6800,
      sourceName: "Mercury Perks",
      url: "https://mercury.com/perks/bundles/startup-launch",
      tags: ["mercury", "devtools", "immediate"],
      actionNote: "Claim Sentry for BUFFR/Kurv crash telemetry + Linear 6m free inside Mercury Perks.",
      priority: 7,
    }),
    base({
      id: "opp-mercury-productivity-stack",
      front: "mercury_perks",
      kind: "credit_deal",
      title: "Mercury Founder Productivity: Notion (6m+AI) + Framer (1yr) + Granola (12m) + Slack",
      summary:
        "Free Notion Plus + Unlimited AI (6m), Framer Pro site builder (1 full year free), Granola AI meeting notes (12m), Namecheap 50% off, Slack 25% off.",
      valueLabel: "$3,500+ Free",
      numericValueUsd: 3500,
      sourceName: "Mercury Perks",
      url: "https://mercury.com/perks/bundles/startup-launch",
      tags: ["mercury", "saas", "immediate"],
      actionNote: "Redeem Framer 1-year free for Matari Audio / AnatoMe marketing pages and Granola 12m free.",
      priority: 15,
    }),
    base({
      id: "opp-mercury-jetbrains-50",
      front: "mercury_perks",
      kind: "credit_deal",
      title: "JetBrains Startup Discount — 50% Off RustRover / CLion / All Products (5 Years)",
      summary: "Bootstrapped startups under 5 years old get 50% off up to 10 licenses for 60 months—no expiry rush.",
      valueLabel: "50% Off (5 Yrs)",
      numericValueUsd: 1500,
      sourceName: "JetBrains / Mercury",
      url: "https://www.jetbrains.com/store/startups/",
      tags: ["rust", "jetbrains", "bootstrapped"],
      actionNote: "Apply with Dolmen Gate Media LLC formation docs (March 2026) for RustRover/CLion commercial license.",
      priority: 16,
    }),

    // === OPEN-SOURCE MAINTAINER FREEBIES ===
    base({
      id: "opp-oss-jetbrains-free",
      front: "oss_freebies",
      kind: "oss_perk",
      title: "JetBrains Open Source — 100% Free All Products Pack (Non-Commercial OSS)",
      summary: "Free renewable annual All Products Pack for maintainers of active OSI-licensed repos (e.g., KONTRA / openbooks / RELAY).",
      valueLabel: "$779/yr Free",
      numericValueUsd: 779,
      sourceName: "JetBrains OSS",
      url: "https://www.jetbrains.com/community/opensource/",
      tags: ["open-source", "rust", "free"],
      actionNote: "Apply for your public non-commercial open-source repos (distinct from commercial Matari Audio license).",
      priority: 17,
    }),
    base({
      id: "opp-oss-1password-sentry-cf",
      front: "oss_freebies",
      kind: "oss_perk",
      title: "OSS Maintainer Bundle: 1Password Free + Cloudflare OSS + Sentry OSS + CodeRabbit",
      summary:
        "Maintainers of active public repos get 1Password Teams free, Cloudflare Pro/Workers sponsorships (Project Alexandria), Sentry Sponsored, and AI PR reviews.",
      valueLabel: "$3,000+/yr Free",
      numericValueUsd: 3000,
      sourceName: "Open Source Programs",
      url: "https://github.com/1Password/for-open-source",
      tags: ["open-source", "cloudflare", "security"],
      actionNote: "Open PR on 1Password/for-open-source & apply to Cloudflare Open Source for public repos.",
      priority: 18,
    }),

    // === NON-DILUTIVE GRANTS & FUNDS ===
    base({
      id: "opp-nlnet-ngi0-2027",
      front: "audio",
      kind: "grant",
      title: "NLnet NGI0 Commons Fund — Open-Source Rust/DSP/RELAY Grant",
      summary: "0% equity, 0 customers required. Israel explicitly eligible via Horizon Europe. Pitch open-source RELAY or moose/CLAP crates.",
      valueLabel: "Up to €50,000",
      numericValueUsd: 54000,
      sourceName: "NLnet Foundation",
      url: "https://nlnet.nl/commonsfund/guideforapplicants/",
      deadline: "2027-01-03",
      tags: ["0%-equity", "rust", "open-source", "urgent"],
      actionNote: "Submit concise 2-page technical proposal for RELAY / Rust audio crates before Jan 3 cutoff.",
      priority: 1,
    }),
    base({
      id: "opp-oshaughnessy-emergent",
      front: "global_perks",
      kind: "grant",
      title: "Solo Builder Micro-Grants: O'Shaughnessy ($100k) + Emergent Ventures ($10k–$50k)",
      summary: "High-conviction, zero-equity fellowships & fast grants for young outlier builders (age 23 solo Rust/DSP/GPU engineer is prime profile).",
      valueLabel: "$10k–$100k Grant",
      numericValueUsd: 50000,
      sourceName: "OSV / Mercatus",
      url: "https://www.osv.llc/oshaughnessy-fellowships",
      tags: ["0%-equity", "fellowship", "solo-builder"],
      actionNote: "Pitch moose + MORF open-commons / next-gen native audio-UI architecture with live benchmarks.",
      priority: 19,
    }),
    base({
      id: "opp-idf-hardware-deposit",
      front: "global_perks",
      kind: "grant",
      title: "IDF Personal Deposit (Pikadon) — ₪21.2k–₪31.8k Hardware Reimbursement",
      summary: "Reimbursable on Israeli business hardware/studio/dev invoices until Feb 2030. Zero tax, zero equity.",
      valueLabel: "₪21.2k–₪31.8k Cash",
      numericValueUsd: 7500,
      sourceName: "IDF Discharged Soldiers Fund",
      url: "https://www.hachvana.mod.gov.il/",
      deadline: "2030-02-28",
      tags: ["idf", "hardware", "non-dilutive"],
      actionNote: "Submit Israeli business hardware receipts via Hachvana portal for direct reimbursement.",
      priority: 10,
    }),

    // === FRONT-SPECIFIC REVENUE & EXIT PLAYS ===
    base({
      id: "opp-matari-plugin-boutique",
      front: "audio",
      kind: "distribution",
      title: "Plugin Boutique Onboarding + 30% Creator Affiliates (BUFFR $49/$39)",
      summary: "Reprice BUFFR 1.1 to $49/$39 around 120-min multichannel + OS MIDI moat; unlock PayPal checkout + cold audience via Plugin Boutique.",
      valueLabel: "+$15k–$35k Yr 1",
      numericValueUsd: 25000,
      sourceName: "Matari Distribution",
      url: "https://www.pluginboutique.com/",
      tags: ["buffr", "paypal", "affiliates"],
      actionNote: "Skip custom ONNX training for BUFFR; apply as vendor on Plugin Boutique & launch 30% net affiliate codes.",
      priority: 8,
    }),
    base({
      id: "opp-matari-diffuse-funnel",
      front: "audio",
      kind: "distribution",
      title: "Free Email-Gated diffuse-dsp Reverb Funnel for Kurv Launch",
      summary: "Ship Lexicon-lineage diffuse-dsp free on MORF shaders to build a 5,000–15,000 producer email list at $0 CAC ahead of Kurv ($149/$99).",
      valueLabel: "5k–15k Email List",
      numericValueUsd: 60000,
      sourceName: "Valhalla Playbook",
      url: "https://bedroomproducersblog.com/",
      tags: ["kurv", "morf", "lead-magnet"],
      actionNote: "Package diffuse-dsp with MORF UI, email-gate download, and pitch Bedroom Producers Blog + YouTube free-plugin roundups.",
      priority: 9,
    }),
    base({
      id: "opp-anatome-cardcom-switch",
      front: "anatome",
      kind: "revenue_play",
      title: "Switch AnatoMe off US Stripe to Cardcom + bit (Save 8.8% Margin)",
      summary: "Cuts fee bleed from ~9.8% (US Stripe + Wise FX) to ~0.9%–1.2% + automatic Israeli green invoices + bit/Apple Pay mobile checkout.",
      valueLabel: "+8.8% Net Margin",
      numericValueUsd: 3500,
      sourceName: "Cardcom (Dana Rabinovich)",
      url: "https://www.cardcom.solutions/recurring-payments",
      tags: ["cardcom", "bit", "margin"],
      actionNote: "Activate Cardcom recurring API under Israeli Osek; keep Dolmen Gate Media LLC 100% pure USD export.",
      priority: 10,
    }),
    base({
      id: "opp-anatome-small-group-whitelabel",
      front: "anatome",
      kind: "revenue_play",
      title: "AnatoMe Zero-Zoom PWA: Small-Group Hero (₪179–₪249) + IL White-Label",
      summary: "Lead with 1-tap zero-Zoom small-group live + VOD, then pre-sell branded RTL white-label to 15 Israeli Zoom Pilates instructors at ₪399/mo.",
      valueLabel: "₪10k–₪20k/mo B2B",
      numericValueUsd: 35000,
      sourceName: "AnatoMe White-Label",
      url: "https://www.anatome.co.il/",
      tags: ["pwa", "zero-zoom", "b2b-saas"],
      actionNote: "Send 60s Loom of 1-tap PWA live room to 15 Zoom-based Israeli instructors before writing multi-tenant code.",
      priority: 11,
    }),
    base({
      id: "opp-queue-arbox-boostapp-pitch",
      front: "queue",
      kind: "exit_wedge",
      title: "Queue 30-Day B2B Acqui-Pitch to Arbox & Boostapp (Hard Kill Jan 15)",
      summary: "Pitch Queue as a turnkey B2B internal-subbing module via Arbox V3 API / Boostapp—zero escrow/payroll liability. Archive if no buyer by Jan 15.",
      valueLabel: "$15k–$35k Tuck-in",
      numericValueUsd: 25000,
      sourceName: "Arbox / Boostapp",
      url: "https://www.arbox.co.il/features-pages/api",
      deadline: "2027-01-15",
      tags: ["acqui-pitch", "b2b", "timeboxed"],
      actionNote: "Send 2-min Loom demo to Arbox & Boostapp product leads; hard kill on Jan 15 if zero paid-pilot/buyout traction.",
      priority: 6,
    }),

    // === COMPLIANCE & TAX SHIELDS ===
    base({
      id: "opp-wyoming-annual-report",
      front: "compliance",
      kind: "deadline",
      title: "Wyoming LLC Annual Report ($60) — Dolmen Gate Media LLC",
      summary: "Mandatory annual renewal for Filing ID 2026-001915867 to keep US LLC & Mercury bank account in active good standing.",
      valueLabel: "$60 Filing",
      numericValueUsd: 0,
      sourceName: "Wyoming Secretary of State",
      url: "https://wyobiz.wyo.gov/Business/AnnualReport.aspx",
      deadline: "2027-03-01",
      tags: ["us-llc", "mandatory"],
      actionNote: "File online before March 1, 2027 (anniversary month).",
      priority: 12,
    }),
    base({
      id: "opp-irs-form-5472",
      front: "compliance",
      kind: "deadline",
      title: "IRS Form 5472 + Pro-Forma 1120 ($25,000 Penalty Guard)",
      summary: "Mandatory foreign-owned SMLLC informational return for Dolmen Gate Media LLC even at $0 US federal tax.",
      valueLabel: "$25k Penalty Shield",
      numericValueUsd: 25000,
      sourceName: "IRS",
      url: "https://www.irs.gov/forms-pubs/about-form-5472",
      deadline: "2027-04-15",
      tags: ["irs", "5472", "critical"],
      actionNote: "Fax or mail completed Form 5472 + Pro-Forma 1120 with delivery receipt by April 15, 2027.",
      priority: 11,
    }),
    base({
      id: "opp-idf-zero-tax-window",
      front: "compliance",
      kind: "grant",
      title: "IDF 0% Income Tax Runway (4.25 Credit Points → ₪112k–₪166k/yr)",
      summary: "36-month discharged-soldier income tax exemption active through Feb 2028. Max Keren Hishtalmut (₪20,566/yr) for permanent 0% capital gains.",
      valueLabel: "0% IT thru Feb 2028",
      numericValueUsd: 12000,
      sourceName: "Israel Tax Authority",
      url: "https://www.gov.il/he/service/tax-benefits-discharged-soldiers",
      deadline: "2028-02-28",
      tags: ["tax-free", "idf", "hishtalmut"],
      actionNote: "Harvest 0%-IT bracket with USD plugin revenue & fund Keren Hishtalmut ceiling before year-end.",
      priority: 13,
    }),
  ];
}

export function daysUntilDeadline(deadline: string | undefined, nowMs = Date.now()): number | null {
  if (!deadline || !/^\d{4}-\d{2}-\d{2}$/.test(deadline)) return null;
  const target = Date.parse(`${deadline}T23:59:59Z`);
  if (!Number.isFinite(target)) return null;
  return Math.ceil((target - nowMs) / 86_400_000);
}

export function isOpportunitiesStale(lastSyncedAt: string | null, nowMs = Date.now(), intervalMs = DAILY_SYNC_INTERVAL_MS): boolean {
  if (!lastSyncedAt) return true;
  const t = Date.parse(lastSyncedAt);
  if (!Number.isFinite(t)) return true;
  return nowMs - t >= intervalMs;
}

function decodeXmlEntities(raw: string): string {
  return raw
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

function extractTag(block: string, tag: string): string {
  const re = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tag}>`, "i");
  const m = re.exec(block);
  return m?.[1] ? decodeXmlEntities(m[1]) : "";
}

function extractAtomLink(block: string): string {
  const hrefMatch = /<link[^>]*href=["']([^"']+)["'][^>]*\/?>/i.exec(block);
  if (hrefMatch?.[1]) return hrefMatch[1].trim();
  return extractTag(block, "link");
}

function stableFeedItemId(feedId: string, url: string, title: string): string {
  const seed = `${feedId}:${url || title}`.toLowerCase();
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `live-${feedId}-${(h >>> 0).toString(36)}`;
}

/** Zero-dependency parser for RSS 2.0, Atom, HN Algolia JSON, generic JSON, and HTML perk directories. */
export function parseOpportunityFeed(source: OpportunityFeedSource, rawBody: string, nowIso = new Date().toISOString()): OpportunityItem[] {
  const items: OpportunityItem[] = [];
  const limit = Math.max(1, Math.min(25, source.maxItems || 8));

  if (source.format === "html_links") {
    const baseUrl = new URL(source.url);
    const filterSub = (source.linkFilter ?? "").toLowerCase();
    const seenUrls = new Set<string>();
    const matches = rawBody.matchAll(/<a\s+[^>]*href=["']([^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/gi);
    for (const m of matches) {
      if (items.length >= limit) break;
      const rawHref = (m[1] ?? "").trim();
      const rawText = decodeXmlEntities(m[2] ?? "");
      if (!rawHref || rawText.length < 4 || rawText.length > 140) continue;
      if (filterSub && !rawHref.toLowerCase().includes(filterSub)) continue;
      let absUrl: string;
      try {
        absUrl = new URL(rawHref, baseUrl).toString();
      } catch {
        continue;
      }
      if (absUrl === source.url || seenUrls.has(absUrl.toLowerCase())) continue;
      seenUrls.add(absUrl.toLowerCase());

      // Try to extract a dollar/discount snippet from the link text
      const valMatch = /(\$[\d,]+[kKmM]?\+?|\d+%\s*off|\d+\s*(?:months?|yrs?|years?)\s*free|€[\d,]+[kKmM]?)/i.exec(rawText);
      const valueLabel = valMatch ? valMatch[1]! : source.defaultValueLabel;

      items.push({
        id: stableFeedItemId(source.id, absUrl, rawText),
        front: source.front,
        kind: source.kind,
        title: rawText,
        summary: `Auto-harvested perk from ${source.name}. Verify eligibility and redeem directly.`,
        valueLabel,
        numericValueUsd: 0,
        sourceName: source.name,
        url: absUrl,
        publishedAt: nowIso,
        discoveredAt: nowIso,
        updatedAt: nowIso,
        status: "new",
        isLiveFeed: true,
        tags: ["auto-scraped", source.front],
        actionNote: `Open ${source.name} offer and check LLC / bootstrapped eligibility.`,
        priority: 30,
      });
    }
    return items;
  }

  if (source.format === "hn_algolia" || source.format === "json") {
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawBody);
    } catch {
      return [];
    }
    const list: Record<string, unknown>[] = Array.isArray(parsed)
      ? parsed
      : Array.isArray((parsed as { hits?: unknown[] })?.hits)
        ? (parsed as { hits: Record<string, unknown>[] }).hits
        : Array.isArray((parsed as { items?: unknown[] })?.items)
          ? (parsed as { items: Record<string, unknown>[] }).items
          : [];

    for (const row of list) {
      if (items.length >= limit) break;
      const title = String(row.title ?? row.story_title ?? "").trim();
      const url = String(row.url ?? row.link ?? (row.objectID ? `https://news.ycombinator.com/item?id=${row.objectID}` : "")).trim();
      if (!title || !url) continue;
      const publishedRaw = String(row.created_at ?? row.publishedAt ?? row.date ?? nowIso);
      const publishedAt = Number.isFinite(Date.parse(publishedRaw)) ? new Date(publishedRaw).toISOString() : nowIso;
      const points = typeof row.points === "number" ? `${row.points} pts` : "";
      const comments = typeof row.num_comments === "number" ? `${row.num_comments} comments` : "";
      const summary = String(row.summary ?? row.description ?? [points, comments].filter(Boolean).join(" · ") ?? source.name).slice(0, 220);

      items.push({
        id: stableFeedItemId(source.id, url, title),
        front: source.front,
        kind: source.kind,
        title: title.slice(0, 140),
        summary: summary || `Live daily signal from ${source.name}`,
        valueLabel: source.defaultValueLabel,
        numericValueUsd: 0,
        sourceName: source.name,
        url,
        publishedAt,
        discoveredAt: nowIso,
        updatedAt: nowIso,
        status: "new",
        isLiveFeed: true,
        tags: ["daily-feed", source.front],
        actionNote: `Review live item from ${source.name} and save or dismiss.`,
        priority: 38,
      });
    }
    return items;
  }

  // RSS 2.0 (<item>) or Atom (<entry>)
  const blocks = [...rawBody.matchAll(/<(item|entry)(?:\s[^>]*)?>([\s\S]*?)<\/\1>/gi)];
  for (const m of blocks) {
    if (items.length >= limit) break;
    const block = m[2] ?? "";
    const title = extractTag(block, "title");
    const url = (m[1]?.toLowerCase() === "entry" ? extractAtomLink(block) : extractTag(block, "link")) || extractAtomLink(block);
    if (!title || !url) continue;
    const desc = extractTag(block, "description") || extractTag(block, "summary") || extractTag(block, "content");
    const pubRaw = extractTag(block, "pubDate") || extractTag(block, "updated") || extractTag(block, "published") || nowIso;
    const publishedAt = Number.isFinite(Date.parse(pubRaw)) ? new Date(pubRaw).toISOString() : nowIso;

    items.push({
      id: stableFeedItemId(source.id, url, title),
      front: source.front,
      kind: source.kind,
      title: title.slice(0, 140),
      summary: (desc || `Fresh update from ${source.name}`).slice(0, 220),
      valueLabel: source.defaultValueLabel,
      numericValueUsd: 0,
      sourceName: source.name,
      url,
      publishedAt,
      discoveredAt: nowIso,
      updatedAt: nowIso,
      status: "new",
      isLiveFeed: true,
      tags: ["daily-feed", source.front],
      actionNote: `Fresh daily update from ${source.name}.`,
      priority: 35,
    });
  }
  return items;
}

/** Merges incoming opportunities into existing store, preserving user statuses and sorting by urgency + recency. */
export function mergeOpportunities(
  existing: readonly OpportunityItem[],
  incoming: readonly OpportunityItem[],
  nowIso = new Date().toISOString(),
): { items: OpportunityItem[]; addedCount: number } {
  const byId = new Map<string, OpportunityItem>();
  const byUrl = new Map<string, string>();

  for (const item of existing) {
    byId.set(item.id, item);
    if (item.url) byUrl.set(item.url.toLowerCase(), item.id);
  }

  let addedCount = 0;
  for (const next of incoming) {
    const existingId = byId.has(next.id) ? next.id : next.url ? byUrl.get(next.url.toLowerCase()) : undefined;
    if (existingId) {
      const prev = byId.get(existingId)!;
      byId.set(existingId, {
        ...next,
        id: prev.id,
        status: prev.status,
        discoveredAt: prev.discoveredAt,
        updatedAt: nowIso,
      });
    } else {
      byId.set(next.id, { ...next, discoveredAt: next.discoveredAt || nowIso, updatedAt: nowIso });
      if (next.url) byUrl.set(next.url.toLowerCase(), next.id);
      addedCount++;
    }
  }

  const nowMs = Date.parse(nowIso) || Date.now();
  const statusRank: Record<OpportunityStatus, number> = {
    new: 0,
    saved: 1,
    applied: 2,
    claimed: 3,
    dismissed: 4,
  };

  const sorted = [...byId.values()].sort((a, b) => {
    const sr = statusRank[a.status] - statusRank[b.status];
    if (sr !== 0) return sr;
    const da = daysUntilDeadline(a.deadline, nowMs);
    const db = daysUntilDeadline(b.deadline, nowMs);
    const aUrgent = da !== null && da >= 0 && da <= 45 ? 0 : 1;
    const bUrgent = db !== null && db >= 0 && db <= 45 ? 0 : 1;
    if (aUrgent !== bUrgent) return aUrgent - bUrgent;
    if (a.priority !== b.priority) return a.priority - b.priority;
    return Date.parse(b.publishedAt) - Date.parse(a.publishedAt);
  });

  return { items: sorted, addedCount };
}
