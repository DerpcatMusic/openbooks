// Dynamic Perks, Benefits & Leverage Evaluator (2026 Verified IL + US Wyoming LLC Specs).
// Evaluates live OpenBooks ledger/account/entity metrics (zero hardcoded user balances) to compute:
//   - Live status: "unlocked" | "in_progress" | "locked" | "claimed"
//   - Dynamic unlocked capacity in USD or ILS (e.g., 80% Keren Hishtalmut loan, 28% crash-proof SPX Box borrow, 20% Mercury WC)
//   - Exact gap to unlock the next gate (e.g., "$3,200 more Mercury cash for 30-day IO float")

export type PerkCategory = "us_credits" | "us_doors" | "il_leverage" | "us_capital" | "portfolio_leverage";
export type PerkStatus = "claimed" | "unlocked" | "in_progress" | "locked";

export interface LiveLeverageMetrics {
  readonly hasUsLlc: boolean;
  readonly hasMercuryAccount: boolean;
  readonly hasIsraeliEntity: boolean;
  readonly isIdfDischargedWindow?: boolean;
  readonly isIdfReservist?: boolean;
  readonly fxIlsPerUsd: number;
  readonly mercuryBalanceUsd: number;
  readonly stripeTtmUsd: number;
  readonly stripeMonthsActive: number;
  readonly polarTtmUsd: number;
  readonly ilTtmTurnoverIls: number;
  readonly kerenHishtalmutIls: number;
  readonly kerenHishtalmutLiquid?: boolean;
  readonly brokeragePortfolioUsd: number;
  readonly asOfDate?: string;
}

export interface DynamicPerkItem {
  readonly id: string;
  readonly category: PerkCategory;
  readonly jurisdiction: "US" | "IL" | "IL+US";
  readonly title: string;
  readonly valueLabel: string;
  readonly numericValueIls: number;
  readonly costOrRate: string;
  readonly status: PerkStatus;
  readonly progressPct: number;
  readonly gateSummary: string;
  readonly nextAction: string;
  readonly guardrail: string;
  readonly url: string;
  readonly urgentDeadline?: string;
}

export interface LeveragePerksReport {
  readonly totalUnlockedCapacityIls: number;
  readonly totalFreeCreditsUsd: number;
  readonly unlockedCount: number;
  readonly claimedCount: number;
  readonly items: readonly DynamicPerkItem[];
}

const r0 = (n: number) => Math.round(n);
const clampPct = (n: number) => Math.max(0, Math.min(100, Math.round(n)));

export function evaluateLeverageAndPerks(m: LiveLeverageMetrics, claimedIds: ReadonlySet<string> = new Set()): LeveragePerksReport {
  const fx = Math.max(2.5, m.fxIlsPerUsd || 3.65);
  const totalUsTtmUsd = Math.max(0, m.stripeTtmUsd + m.polarTtmUsd);
  const monthlyUsUsd = totalUsTtmUsd / 12;

  const statusOf = (id: string, ok: boolean, pct: number): PerkStatus =>
    claimedIds.has(id) ? "claimed" : ok ? "unlocked" : pct >= 25 ? "in_progress" : "locked";

  const items: DynamicPerkItem[] = [];

  // --- A. US LLC FREE CREDITS & PERKS ---
  items.push({
    id: "mercury-aws-5k",
    category: "us_credits",
    jurisdiction: "US",
    title: "AWS Activate via Mercury Perks (Covers Bedrock AI)",
    valueLabel: "$5,000 credits",
    numericValueIls: r0(5_000 * fx),
    costOrRate: "0% equity · Free",
    status: statusOf("mercury-aws-5k", m.hasUsLlc && m.hasMercuryAccount, m.hasUsLlc ? 50 : 0),
    progressPct: m.hasUsLlc && m.hasMercuryAccount ? 100 : m.hasUsLlc ? 50 : 0,
    gateSummary: m.hasMercuryAccount ? "Mercury account detected — ready to redeem" : "Requires US LLC + Mercury account",
    nextAction: "Redeem inside Mercury Perks dashboard before claiming $1k self-serve Founders tier.",
    guardrail: "Tops up rather than stacks on $1k Founders credits; covers Amazon Bedrock (Claude/OpenAI/Meta).",
    url: "https://mercury.com/perks/aws",
  });

  items.push({
    id: "mercury-bootstrapped-bundle",
    category: "us_credits",
    jurisdiction: "US",
    title: "Zero-VC Dev & AI Stack (Neon $1k + Sentry $5k + ElevenLabs $5.5k + JetBrains 50% + Notion)",
    valueLabel: "$12,800+ + 50% IDEs",
    numericValueIls: r0(12_800 * fx),
    costOrRate: "0% equity · Zero VC required",
    status: statusOf("mercury-bootstrapped-bundle", m.hasUsLlc && m.hasMercuryAccount, m.hasUsLlc ? 75 : 0),
    progressPct: m.hasUsLlc && m.hasMercuryAccount ? 100 : 75,
    gateSummary:
      "Verified bootstrapped-eligible: Neon ($1k), Sentry ($5k), ElevenLabs ($5.5k), Supabase ($300), Notion 6m+AI, Granola 12m, JetBrains 50% off 5 yrs (RustRover/CLion)",
    nextAction: "Claim JetBrains + NVIDIA Inception + Intel Liftoff first (no expiry clock); hold Mixpanel ($50k–$145k) & Amplitude ($40k+) until shipping.",
    guardrail: "Skip GitHub $10k (Mercury explicitly bars bootstrapped!), Fly.io, Datadog, Vercel & Resend $25k—all VC/partner-gated.",
    url: "https://mercury.com/perks/bundles/ai",
  });

  items.push({
    id: "nlnet-ngi0-50k",
    category: "il_leverage",
    jurisdiction: "IL+US",
    title: "NLnet NGI Zero Commons Fund (Open-Source Rust/DSP/Shader Grant)",
    valueLabel: "Up to €50,000 (0% equity)",
    numericValueIls: r0(50_000 * 3.95),
    costOrRate: "0% equity · 0 customers needed",
    status: statusOf("nlnet-ngi0-50k", true, 100),
    progressPct: 100,
    gateSummary: "Israel explicitly verified eligible under Horizon Europe! Prototype/open-commons proposal only",
    nextAction: "Submit an open-source Rust DSP/shader/local-first tooling proposal before the January 3, 2027 cutoff.",
    guardrail: "Entire funded deliverable must be released under an open-source license.",
    url: "https://nlnet.nl/commonsfund/guideforapplicants/",
    urgentDeadline: "2027-01-03",
  });

  items.push({
    id: "idf-personal-deposit",
    category: "il_leverage",
    jurisdiction: "IL",
    title: "IDF Personal Deposit (פיקדון אישי) — Israeli Business Hardware Reimbursement",
    valueLabel: "₪21,200–₪31,800 cash",
    numericValueIls: 26_500,
    costOrRate: "0% cost · Already yours!",
    status: statusOf("idf-personal-deposit", m.hasIsraeliEntity, 100),
    progressPct: 100,
    gateSummary: "Discharged Feb 2025 -> reimburses exact Israeli tax invoices for studio hardware/workstation until Feb 2030",
    nextAction: "Submit original Israeli tax invoices + Osek certificate + BTL status online via MoD Starting a Business portal.",
    guardrail: "Receipt-reimbursement only for purchases inside Israel (untouched balance auto-pays in Feb 2030).",
    url: "https://www.hachvana.mod.gov.il/GrantAndDeposit/DepositUpTo5/Pages/StartingABbusiness.aspx",
  });

  items.push({
    id: "ms-startups-5k",
    category: "us_credits",
    jurisdiction: "US",
    title: "Microsoft for Startups (Azure + Native OpenAI)",
    valueLabel: "$5,000 credits",
    numericValueIls: r0(5_000 * fx),
    costOrRate: "0% equity · Free",
    status: statusOf("ms-startups-5k", m.hasUsLlc, 0),
    progressPct: m.hasUsLlc ? 100 : 0,
    gateSummary: m.hasUsLlc ? "$1k instant (90d) + $4k after LLC verification (180d)" : "Requires incorporated startup",
    nextAction: "Apply with Wyoming LLC + website; route AI calls to native Azure OpenAI endpoints only.",
    guardrail: "Third-party Foundry Marketplace models (e.g. Claude on Azure) are NOT covered by credits.",
    url: "https://www.microsoft.com/en/startups",
  });

  items.push({
    id: "nvidia-inception",
    category: "us_credits",
    jurisdiction: "US",
    title: "NVIDIA Inception (GPU Rebates + AWS Portfolio Org ID)",
    valueLabel: "Hardware + $25k–$100k AWS path",
    numericValueIls: r0(25_000 * fx),
    costOrRate: "0% equity · Free",
    status: statusOf("nvidia-inception", m.hasUsLlc, 0),
    progressPct: m.hasUsLlc ? 100 : 0,
    gateSummary: m.hasUsLlc ? "Wyoming LLC satisfies incorporated-entity gate (sole props rejected)" : "Requires incorporated entity",
    nextAction: "Apply as DSP/AI software company; use NVIDIA Inception AWS Org ID to request Portfolio tier.",
    guardrail: "Requires live website, >=1 developer, and clear AI/GPU/DSP angle.",
    url: "https://creditforstartups.com/companies/nvidia-inception",
  });

  items.push({
    id: "cloudflare-startups-10k",
    category: "us_credits",
    jurisdiction: "US",
    title: "Cloudflare for Startups Tier 3 (Explicitly Bootstrapped · Zero VC)",
    valueLabel: "$10,000 + 3 Enterprise Domains",
    numericValueIls: r0(10_000 * fx),
    costOrRate: "0% equity · No funding required",
    status: statusOf("cloudflare-startups-10k", m.hasUsLlc, 0),
    progressPct: m.hasUsLlc ? 100 : 0,
    gateSummary: "Explicitly accepts bootstrapped/self-funded startups (<$1M raised); covers Workers, D1, R2, Stream, Pages",
    nextAction: "Apply with Dolmen Gate Media LLC + live website; get 3 Enterprise domains + unlimited Pro/Business plans free.",
    guardrail: "Workers AI & AI Gateway excluded for new startups; R2 credits capped at $10k.",
    url: "https://www.cloudflare.com/startups/",
  });

  items.push({
    id: "posthog-startups-50k",
    category: "us_credits",
    jurisdiction: "US",
    title: "PostHog for Startups (Analytics, Session Replay & Feature Flags)",
    valueLabel: "$50,000 credits (12 mo)",
    numericValueIls: r0(50_000 * fx),
    costOrRate: "0% equity · <2 yrs old · <$5M raised",
    status: statusOf("posthog-startups-50k", m.hasUsLlc, 0),
    progressPct: m.hasUsLlc ? 100 : 0,
    gateSummary: "Any company <2 yrs old (Dolmen Gate formed Mar 2026!) with company domain email qualifies—zero VC required",
    nextAction: "Sign up with your @domain email (no Gmail) and apply; small OSS projects <$200k rev can waive 12m expiry.",
    guardrail: "Once per founder/org; PostHog AI token tools excluded from credits as of Sept 14, 2026.",
    url: "https://posthog.com/startups",
  });

  items.push({
    id: "retool-startups-60k",
    category: "us_credits",
    jurisdiction: "US",
    title: "Retool for Startups (Internal Tools & Customer Portals)",
    valueLabel: "Up to $60,000 (100% off 1 yr)",
    numericValueIls: r0(60_000 * fx),
    costOrRate: "0% equity · Explicitly bootstrapped",
    status: statusOf("retool-startups-60k", m.hasUsLlc, 0),
    progressPct: m.hasUsLlc ? 100 : 0,
    gateSummary: "Explicitly accepts bootstrapped startups (<$10M raised, <10 yrs old) on monthly Team/Business plans",
    nextAction: "Use for rapid admin dashboards, license-key portals, or internal SaaS prototypes.",
    guardrail: "New customers only; non-transferable once claimed.",
    url: "https://retool.com/startups",
  });

  items.push({
    id: "solo-grants-microexit",
    category: "us_doors",
    jurisdiction: "IL+US",
    title: "Pre-Revenue Solo Grants (1517 Medici / Emergent) & Micro-Exit Rails",
    valueLabel: "$1k–$50k grants · $5k–$100k+ exits",
    numericValueIls: r0(15_000 * fx),
    costOrRate: "0% equity grants · 0% comm. Microns",
    status: statusOf("solo-grants-microexit", m.hasUsLlc || m.hasIsraeliEntity, 100),
    progressPct: 100,
    gateSummary: "No customers needed for 1517 Medici / Emergent Ventures / IIA Tnufa; sell prototypes on Microns.io / Acquire.com",
    nextAction: "Ship working demo + Loom video -> apply to 1517/Emergent/Show HN; add 10–50 paid users before listing on Acquire.com for 3x–4x ARR.",
    guardrail: "Pure 0-user code sells cheap ($1k–$10k); even $500–$2k verified MRR multiplies exit price 5x–10x.",
    url: "https://www.1517fund.com/grants",
  });

  // --- B. US PLATFORM, IP & CREDIT DOORS ---
  items.push({
    id: "us-copyright-65",
    category: "us_doors",
    jurisdiction: "US",
    title: "U.S. Copyright Registration (Plugins & Tracks — Pre-Jan 5 Fee Lock)",
    valueLabel: "Up to $150k statutory damages",
    numericValueIls: r0(150_000 * fx),
    costOrRate: "$65 now → $85 Jan 5, 2027",
    status: statusOf("us-copyright-65", m.hasUsLlc, 50),
    progressPct: m.hasUsLlc ? 100 : 50,
    gateSummary: "File within 3 months of publication to unlock $750–$150k statutory damages + attorney fees",
    nextAction: "Sign written IP assignment to LLC (17 U.S.C. §204(a)) and file Standard Electronic before Jan 5, 2027.",
    guardrail: "Never register IIA Tnufa-funded IP inside the Wyoming LLC (1x–6x IIA clawback!).",
    url: "https://www.copyright.gov/about/fees.html",
    urgentDeadline: "2027-01-05",
  });

  items.push({
    id: "apple-org-duns",
    category: "us_doors",
    jurisdiction: "US",
    title: "Apple Developer Organization Account + Free D-U-N-S Number",
    valueLabel: "Corporate Brand + D&B Anchor",
    numericValueIls: 0,
    costOrRate: "$99/yr (D-U-N-S free)",
    status: statusOf("apple-org-duns", m.hasUsLlc, 0),
    progressPct: m.hasUsLlc ? 100 : 0,
    gateSummary: m.hasUsLlc ? "Wyoming LLC qualifies (sole props rejected for Org accounts)" : "Requires LLC/Corp",
    nextAction: "Request free D-U-N-S via Apple lookup (5–14 days); enroll LLC as Organization for AUv3/macOS apps.",
    guardrail: "Also serves as foundation for your EIN-only PAYDEX 80+ corporate credit file.",
    url: "https://developer.apple.com/help/account/membership/D-U-N-S/",
  });

  items.push({
    id: "paydex-80-credit",
    category: "us_doors",
    jurisdiction: "US",
    title: "EIN-Only US Corporate Credit (PAYDEX 80+ via Mercury IO + 3 Net-30s)",
    valueLabel: "PAYDEX 80–100 (Zero SSN)",
    numericValueIls: 0,
    costOrRate: "$0 Mercury IO + 3 Net-30s",
    status: statusOf("paydex-80-credit", m.hasUsLlc && m.hasMercuryAccount, m.hasUsLlc ? 40 : 0),
    progressPct: m.hasUsLlc && m.hasMercuryAccount ? 100 : 40,
    gateSummary: "Mercury IO reports monthly to D&B, Experian & Equifax with $0 min balance",
    nextAction: "Pair Mercury IO with 3 positive D&B Net-30s (Quill, Grainger, Crown/Summa) paid 10–15d early.",
    guardrail: "Avoid relying on Uline (primarily reports late payments). PAYDEX alone won't unlock PG bank cards.",
    url: "https://support.mercury.com/hc/en-us/articles/28768472935060-How-Mercury-reports-IO-card-activity-to-business-credit-bureaus",
  });

  items.push({
    id: "kickstarter-soundexchange",
    category: "us_doors",
    jurisdiction: "US",
    title: "Kickstarter US + SoundExchange (95% US Digital Royalties) + WY Shield",
    valueLabel: "US-Gated Rails + W.S. §17-29-503(g)",
    numericValueIls: 0,
    costOrRate: "$0 setup · $60/yr WY AR",
    status: statusOf("kickstarter-soundexchange", m.hasUsLlc && m.hasMercuryAccount, 50),
    progressPct: m.hasUsLlc && m.hasMercuryAccount ? 100 : 50,
    gateSummary: "Unlocks Kickstarter USD campaigns (Israel not native), $0 ACH SoundExchange & SMLLC charging-order armor",
    nextAction: "Keep Mercury strictly separate from personal accounts to preserve W.S. §17-29-304 veil; FinCEN BOI is permanently exempt (Aug 2026).",
    guardrail: "TikTok Shop US still requires a US-resident rep; USPTO trademarks still require a US-licensed attorney.",
    url: "https://law.justia.com/codes/wyoming/title-17/chapter-29/article-5/section-17-29-503/",
  });

  // --- C. DYNAMIC US CAPITAL & RBF GATES ---
  const ioPct = clampPct((m.mercuryBalanceUsd / 15_000) * 100);
  const ioGap = Math.max(0, r0(15_000 - m.mercuryBalanceUsd));
  items.push({
    id: "mercury-io-float",
    category: "us_capital",
    jurisdiction: "US",
    title: "Mercury IO 30-Day 0%-APR Float + 1.5% Unlimited Cashback",
    valueLabel: `$${r0(Math.max(m.mercuryBalanceUsd, 15_000)).toLocaleString()} limit`,
    numericValueIls: r0(m.mercuryBalanceUsd * fx),
    costOrRate: "0.00% (30d) + 1.5% back",
    status: statusOf("mercury-io-float", m.hasMercuryAccount && m.mercuryBalanceUsd >= 15_000, ioPct),
    progressPct: m.hasMercuryAccount ? ioPct : 0,
    gateSummary:
      m.mercuryBalanceUsd >= 15_000
        ? `Unlocked at $${r0(m.mercuryBalanceUsd).toLocaleString()} Mercury balance (30d monthly autopay)`
        : `Hold $${ioGap.toLocaleString()} more in Mercury to upgrade daily autopay → 30-day float ($15k gate)`,
    nextAction: "Route all USD AI/cloud/SaaS spend through Mercury IO; never swipe in ILS/EUR (3% FX fee!).",
    guardrail: "Ramp ($25k) and Brex ($50k) require a physical US office; Mercury IO is the foreign-founder winner.",
    url: "https://support.mercury.com/hc/en-us/articles/28768794858772-Qualifying-for-IO",
  });

  const stripePct = clampPct(Math.min((m.stripeMonthsActive / 3) * 100, (m.stripeTtmUsd / 5_000) * 100));
  items.push({
    id: "stripe-capital",
    category: "us_capital",
    jurisdiction: "US",
    title: "Stripe Capital (Zero-SSN Revenue-Based Advance)",
    valueLabel: m.stripeTtmUsd > 0 ? `~$${r0(m.stripeTtmUsd * 0.15).toLocaleString()} est. offer` : "Algorithmic offer",
    numericValueIls: r0(m.stripeTtmUsd * 0.15 * fx),
    costOrRate: "Flat fee · % of daily sales",
    status: statusOf("stripe-capital", m.hasUsLlc && m.stripeMonthsActive >= 3 && m.stripeTtmUsd >= 5_000, stripePct),
    progressPct: stripePct,
    gateSummary:
      m.stripeMonthsActive >= 3 && m.stripeTtmUsd >= 5_000
        ? `Eligible (${m.stripeMonthsActive}m active · $${r0(m.stripeTtmUsd).toLocaleString()} TTM)`
        : `Needs 3+ mo US Stripe history (${m.stripeMonthsActive}/3m) & consistent volume`,
    nextAction: "Watch Stripe Dashboard Capital tab; repayments report to SBFE with zero personal credit check.",
    guardrail: "Compare effective annualized flat fee vs 0% Israeli Keren Nathan / 4.25% KH loan before drawing.",
    url: "https://docs.stripe.com/capital",
  });

  const pipePct = clampPct((totalUsTtmUsd / 10_000) * 100);
  items.push({
    id: "pipe-wayflyer-rbf",
    category: "us_capital",
    jurisdiction: "US",
    title: "Pipe ($10k/yr) & Wayflyer ($10k/mo) Non-Dilutive RBF",
    valueLabel: totalUsTtmUsd >= 10_000 ? `Up to $${r0(totalUsTtmUsd * 0.25).toLocaleString()}` : "$10k TTM gate",
    numericValueIls: r0(totalUsTtmUsd * 0.25 * fx),
    costOrRate: "Fixed fee · No PG",
    status: statusOf("pipe-wayflyer-rbf", m.hasUsLlc && totalUsTtmUsd >= 10_000, pipePct),
    progressPct: pipePct,
    gateSummary:
      monthlyUsUsd >= 10_000
        ? `Both Pipe & Wayflyer unlocked ($${r0(monthlyUsUsd).toLocaleString()}/mo)`
        : totalUsTtmUsd >= 10_000
          ? `Pipe unlocked ($${r0(totalUsTtmUsd).toLocaleString()} TTM); Wayflyer unlocks at $10k/mo`
          : `$${r0(10_000 - totalUsTtmUsd).toLocaleString()} more US TTM revenue to unlock Pipe`,
    nextAction: "Connect Stripe + Mercury read-only when scaling paid user acquisition for plugins.",
    guardrail: "Wayflyer excludes Israeli entities directly—only unlocked via your US Wyoming LLC.",
    url: "https://wayflyer.com/compare-clearco",
  });

  const mwcPct = clampPct((totalUsTtmUsd / 250_000) * 100);
  items.push({
    id: "mercury-working-capital",
    category: "us_capital",
    jurisdiction: "US",
    title: "Mercury Working Capital (Up to 20% of Annual Revenue)",
    valueLabel: totalUsTtmUsd >= 250_000 ? `Up to $${r0(totalUsTtmUsd * 0.2).toLocaleString()}` : "$250k TTM gate",
    numericValueIls: totalUsTtmUsd >= 250_000 ? r0(totalUsTtmUsd * 0.2 * fx) : 0,
    costOrRate: "Flat fee · 4–11m · Early payoff discount",
    status: statusOf("mercury-working-capital", m.hasMercuryAccount && totalUsTtmUsd >= 250_000, mwcPct),
    progressPct: mwcPct,
    gateSummary:
      totalUsTtmUsd >= 250_000
        ? `Unlocked at $${r0(totalUsTtmUsd).toLocaleString()} TTM`
        : `$${r0(250_000 - totalUsTtmUsd).toLocaleString()} more TTM revenue to unlock ($250k gate)`,
    nextAction: "Scale Matari Audio + subscriptions on Mercury/Polar/Stripe to cross $250k TTM.",
    guardrail: "Explicitly covers SaaS & digital software businesses (non-CA US LLCs).",
    url: "https://support.mercury.com/hc/en-us/articles/31280145967380-Mercury-Working-Capital-FAQs",
  });

  // --- D. ISRAELI 0%-INTEREST & INSTITUTIONAL LEVERAGE ---
  items.push({
    id: "keren-nathan-0pct",
    category: "il_leverage",
    jurisdiction: "IL",
    title: "Keren Nathan + Ogen/SparkIL (0.00% Interest Israeli Loans)",
    valueLabel: "Up to ₪240,000 + ₪90,000",
    numericValueIls: 330_000,
    costOrRate: "0.00% · Non-linked · 5 yrs",
    status: statusOf("keren-nathan-0pct", m.hasIsraeliEntity, 0),
    progressPct: m.hasIsraeliEntity ? 100 : 0,
    gateSummary: m.hasIsraeliEntity ? "Israeli Osek qualifies immediately (0% interest beats inflation!)" : "Requires Israeli entity",
    nextAction: "Apply to Keren Nathan (up to ₪240k, 1st-time founder) or SparkIL (up to ₪90k) for growth capital.",
    guardrail: "Strictly Israeli entity; active SparkIL bars concurrent Ogen Snir/Goshrim loans.",
    url: "https://www.ogen.org/%D7%A2%D7%95%D7%92%D7%9F-%D7%9C%D7%A2%D7%A1%D7%A7%D7%99%D7%9D",
  });

  const tnufaOk = m.hasIsraeliEntity && m.ilTtmTurnoverIls < 200_000;
  items.push({
    id: "iia-tnufa-grant",
    category: "il_leverage",
    jurisdiction: "IL",
    title: "IIA Tnufa Solo R&D Grant (80% Non-Dilutive Cash)",
    valueLabel: "Up to ₪200,000 grant",
    numericValueIls: 200_000,
    costOrRate: "0% equity · 80% of ₪250k budget",
    status: statusOf("iia-tnufa-grant", tnufaOk, tnufaOk ? 100 : 0),
    progressPct: tnufaOk ? 100 : 0,
    gateSummary: tnufaOk
      ? `Eligible now (IL turnover ₪${r0(m.ilTtmTurnoverIls).toLocaleString()} < ₪200k cap)`
      : `IL turnover (₪${r0(m.ilTtmTurnoverIls).toLocaleString()}) exceeds ₪200k Tnufa cap`,
    nextAction: "Submit novel Matari Audio DSP R&D proposal as solo Israeli founder (no Ltd needed to apply!).",
    guardrail: "HARD QUARANTINE: Never assign IIA-funded IP to Dolmen Gate Media LLC (1x–6x clawback + SOFR!).",
    url: "https://innovationisrael.org.il/en/programs/ideation-tnufa-incentive-program/",
  });

  items.push({
    id: "state-guaranteed-500k",
    category: "il_leverage",
    jurisdiction: "IL",
    title: "State-Guaranteed Small Business Fund (קרן בערבות מדינה)",
    valueLabel: "Up to ₪500,000",
    numericValueIls: 500_000,
    costOrRate: "Prime + ~2% (6.75%–8.25%)",
    status: statusOf("state-guaranteed-500k", m.hasIsraeliEntity, 0),
    progressPct: m.hasIsraeliEntity ? 100 : 0,
    gateSummary: "85% state guarantee / 10% collateral on first ₪300k (New Business track), 5 yrs + 6m grace",
    nextAction: "Use Israeli Osek Murshe / Ltd when scaling marketing or hardware; interest deductible under ITO §17(1).",
    guardrail: "US LLC ineligible; maintain DSCR >= 1.5x stressed at Prime + 200 bps (6.75%).",
    url: "https://industry.org.il/Grants-Incentives",
  });

  // --- E. PORTFOLIO & REAL-ESTATE LEVERAGE ---
  const khLtv = m.kerenHishtalmutLiquid ? 0.8 : 0.5;
  const khLoanIls = r0(m.kerenHishtalmutIls * khLtv);
  items.push({
    id: "kh-collateral-loan",
    category: "portfolio_leverage",
    jurisdiction: "IL",
    title: "Keren Hishtalmut Collateral Loan (Keep 0%-CGT Compounding)",
    valueLabel: khLoanIls > 0 ? `₪${khLoanIls.toLocaleString()} (${Math.round(khLtv * 100)}% LTV)` : "Fund KH first (₪20,566/yr)",
    numericValueIls: khLoanIls,
    costOrRate: "4.25% (Prime - 0.5%) · 7 yrs",
    status: statusOf("kh-collateral-loan", khLoanIls >= 10_000, clampPct((m.kerenHishtalmutIls / 20_566) * 100)),
    progressPct: clampPct((m.kerenHishtalmutIls / 20_566) * 100),
    gateSummary:
      khLoanIls > 0
        ? `Live balance ₪${r0(m.kerenHishtalmutIls).toLocaleString()} unlocks ₪${khLoanIls.toLocaleString()} tax-free liquidity`
        : "Max ₪20,566/yr IRA Keren Hishtalmut before Dec 31 to build 0%-CGT loan collateral",
    nextAction: "Borrow Spitzer or Balloon against KH instead of selling taxable equities at 25% CGT.",
    guardrail: "Interest on personal consumption is non-deductible; trace to business assets for ITO §17(1).",
    url: "https://www.menoramivt.co.il/general/omega-loans",
  });

  const safeBoxUsd = r0(m.brokeragePortfolioUsd * 0.28);
  items.push({
    id: "spx-box-spread",
    category: "portfolio_leverage",
    jurisdiction: "IL+US",
    title: "IBKR SPX Short Box Spread (§92 Capital-Loss Shield vs §101A Trap)",
    valueLabel: safeBoxUsd > 0 ? `$${safeBoxUsd.toLocaleString()} safe (28% LTV)` : "Build IBKR portfolio",
    numericValueIls: r0(safeBoxUsd * fx),
    costOrRate: "5.05% gross → ~3.79% net (§92)",
    status: statusOf("spx-box-spread", m.brokeragePortfolioUsd >= 25_000, clampPct((m.brokeragePortfolioUsd / 25_000) * 100)),
    progressPct: clampPct((m.brokeragePortfolioUsd / 25_000) * 100),
    gateSummary:
      safeBoxUsd > 0
        ? `$${r0(m.brokeragePortfolioUsd).toLocaleString()} portfolio → $${safeBoxUsd.toLocaleString()} safe borrow (survives -60% crash!)`
        : "Reach $25k+ IBKR Irish UCITS (SPXS) balance for clean European SPX box-spread financing",
    nextAction: "Use European SPX short box spreads instead of IBKR margin (avoids §101A(b) 25%→30% CGT hike!).",
    guardrail: "Cap LTV at 25%–28% (never >30%); never borrow ILS margin on IBKR (8.32% punitive spread).",
    url: "https://app.syntheticfi.com/cob",
  });

  items.push({
    id: "first-home-mortgage",
    category: "portfolio_leverage",
    jurisdiction: "IL",
    title: "Israeli First-Home 75% LTV Mortgage (4.0x Leverage + 0% Tax)",
    valueLabel: "0% Purchase Tax ≤ ₪1,978,745",
    numericValueIls: 1_484_000,
    costOrRate: "75% LTV · 30 yrs · 0% CGT ≤ ₪5M",
    status: statusOf("first-home-mortgage", m.hasIsraeliEntity, 100),
    progressPct: 100,
    gateSummary: "0% Mas Rechisha up to ₪1,978,745 (frozen thru Jan 2028) + 0% Mas Shevach up to ₪5,008,000",
    nextAction: "Keep clean ITA assessments (שומת מס) + BTL continuity to maximize bank PTI (up to 40% soft cap).",
    guardrail: "Never claim building depreciation on an owned home (forfeits §49B(2) 0% Mas Shevach!).",
    url: "https://www.gov.il/he/service/real_eatate_taxsimulator",
  });

  const unlocked = items.filter((i) => i.status === "unlocked");
  const totalUnlockedCapacityIls = unlocked.reduce((s, i) => s + i.numericValueIls, 0);
  const totalFreeCreditsUsd = items
    .filter((i) => i.category === "us_credits" && (i.status === "unlocked" || i.status === "claimed"))
    .reduce(
      (s, i) =>
        s +
        (i.id === "mercury-aws-5k"
          ? 5_000
          : i.id === "mercury-github-10k"
            ? 10_000
            : i.id === "ms-startups-5k"
              ? 5_000
              : i.id === "cloudflare-startups-10k"
                ? 10_000
                : i.id === "posthog-startups-50k"
                  ? 50_000
                  : i.id === "retool-startups-60k"
                    ? 60_000
                    : 0),
      0,
    );

  return {
    totalUnlockedCapacityIls,
    totalFreeCreditsUsd,
    unlockedCount: unlocked.length,
    claimedCount: items.filter((i) => i.status === "claimed").length,
    items,
  };
}
