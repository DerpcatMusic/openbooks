// Who a bank row is really about: "STP FBO Polar Software Inc" → Polar, "חיוב מ -ישראכרט-דיירקט" → Isracard. A display layer only:
// the stored description never changes (a row's id depends on it). Pure and offline; logos are drawn by the app from its own bundle.
import type { Txn } from "@openbooks/schema";
import { normalizeMerchant } from "./categorize.ts";
import { group } from "./reports.ts";

export interface Service {
  /** Stable grouping key: a known service's id, or "x:<merchant>" / "p:<person>". */
  key: string;
  name: string;
  /** Hebrew name, when it has one. */
  he?: string;
  /** Logo id in the app's bundle; none = a tile with the first letter. */
  logo?: string;
  /** Tile colour for a known service without a logo in the bundle. */
  hex?: string;
  kind: "service" | "person" | "other";
  /** The payment company the money came through ("Payoneer" for a Patreon payout). */
  via?: string;
}
type Known = { id: string; name: string; he?: string; re: RegExp; logo?: string; hex?: string; via?: true };
const k = (id: string, name: string, re: RegExp, o: Omit<Known, "id" | "name" | "re"> = {}): Known => ({ id, name, re, ...o });
const L = (logo: string) => ({ logo });

/** First match wins, so a narrower name stands before a wider one (Google Ads before Google). Matched on the description. */
const KNOWN: readonly Known[] = [
  k("cashback", "Cashback", /\bcashback\b/i, { he: "קאשבק", hex: "5266EB" }),
  k("wise-fee", "Wise fee", /\bwise\b.*\bfee\b/i, { he: "עמלת Wise", logo: "wise" }),
  k("wise", "Wise", /\bwise\b|transferwise/i, L("wise")),
  // payouts paid through a payment company: the category says who really paid, when it names a service
  k("payoneer", "Payoneer", /payoneer/i, { logo: "payoneer", via: true }),
  k("citibank", "Citibank", /סיטיבנק|citibank/i, { hex: "056DAE", via: true }),
  k("currencycloud", "Currencycloud", /currency\s?cloud/i, { hex: "1B3A57", via: true }),
  // AI
  k("openai", "OpenAI", /openai|chatgpt/i, L("openai")),
  k("anthropic", "Anthropic", /anthropic|claude\.ai/i, L("anthropic")),
  k("xai", "xAI", /\bx\.?ai\b/i, L("xai")),
  k("cursor", "Cursor", /\bcursor\b/i, L("cursor")),
  k("deepseek", "DeepSeek", /deepseek/i, L("deepseek")),
  k("moonshot", "Moonshot AI", /moonshot|\bkimi\b/i, L("moonshot")),
  k("zai", "Z.ai", /\bz\.ai\b|zhipu/i, L("zai")),
  k("openrouter", "OpenRouter", /openrouter/i, L("openrouter")),
  k("perplexity", "Perplexity", /perplexity/i, L("perplexity")),
  k("huggingface", "Hugging Face", /hugging\s?face/i, L("huggingface")),
  k("replicate", "Replicate", /\breplicate\b/i, L("replicate")),
  k("elevenlabs", "ElevenLabs", /eleven\s?labs/i, L("elevenlabs")),
  k("suno", "Suno", /\bsuno\b/i, L("suno")),
  // software and hosting
  k("cloudflare", "Cloudflare", /cloudflare/i, L("cloudflare")),
  k("github", "GitHub", /github/i, L("github")),
  k("gitlab", "GitLab", /gitlab/i, L("gitlab")),
  k("vercel", "Vercel", /\bvercel\b/i, L("vercel")),
  k("netlify", "Netlify", /netlify/i, L("netlify")),
  k("hetzner", "Hetzner", /hetzner/i, L("hetzner")),
  k("digitalocean", "DigitalOcean", /digital\s?ocean/i, L("digitalocean")),
  k("aws", "Amazon Web Services", /\baws\b|amazon web/i, L("aws")),
  k("supabase", "Supabase", /supabase/i, L("supabase")),
  k("sentry", "Sentry", /\bsentry\b/i, L("sentry")),
  k("posthog", "PostHog", /posthog/i, L("posthog")),
  k("jetbrains", "JetBrains", /jetbrains/i, L("jetbrains")),
  k("figma", "Figma", /\bfigma\b/i, L("figma")),
  k("notion", "Notion", /\bnotion\b/i, L("notion")),
  k("linear", "Linear", /\blinear\b/i, L("linear")),
  k("zoom", "Zoom", /\bzoom\.(us|com)|zoom video/i, L("zoom")),
  k("dropbox", "Dropbox", /dropbox/i, L("dropbox")),
  k("1password", "1Password", /1password/i, L("1password")),
  k("proton", "Proton", /\bproton\b/i, L("proton")),
  k("namecheap", "Namecheap", /namecheap/i, L("namecheap")),
  k("godaddy", "GoDaddy", /godaddy/i, L("godaddy")),
  k("squarespace", "Squarespace", /squarespace/i, L("squarespace")),
  k("wix", "Wix", /\bwix\b/i, L("wix")),
  k("webflow", "Webflow", /webflow/i, L("webflow")),
  k("adobe", "Adobe", /\badobe\b/i, L("adobe")),
  k("microsoft", "Microsoft", /microsoft|\bmsft\b/i, L("microsoft")),
  k("discord", "Discord", /\bdiscord\b/i, L("discord")),
  k("telegram", "Telegram", /telegram/i, L("telegram")),
  // music and creators
  k("youtube", "YouTube", /youtube/i, L("youtube")),
  k("soundcloud", "SoundCloud", /soundcloud/i, L("soundcloud")),
  k("spotify", "Spotify", /spotify/i, L("spotify")),
  k("bandcamp", "Bandcamp", /bandcamp/i, L("bandcamp")),
  k("tidal", "TIDAL", /\btidal\b/i, L("tidal")),
  k("deezer", "Deezer", /deezer/i, L("deezer")),
  k("distrokid", "DistroKid", /distrokid/i, L("distrokid")),
  k("toolost", "Too Lost", /too\s?lost|tl royalty/i, { hex: "111111" }),
  k("routenote", "RouteNote", /route\s?note|ute\s?note/i, { hex: "0E9FD8" }),
  k("kosign", "Kosign", /kosign/i, { hex: "7A3FF2" }),
  k("ascap", "ASCAP", /\bascap\b/i, { hex: "0066B3" }),
  k("cmg", "Create Music Group", /\bcmg\b|create music/i, { hex: "D9272E" }),
  k("patreon", "Patreon", /patreon/i, L("patreon")),
  k("kofi", "Ko-fi", /\bko-?fi\b/i, L("kofi")),
  k("buymeacoffee", "Buy Me a Coffee", /buy\s?me\s?a\s?coffee/i, L("buymeacoffee")),
  k("substack", "Substack", /substack/i, L("substack")),
  k("twitch", "Twitch", /\btwitch\b/i, L("twitch")),
  // selling and marketplaces
  k("polar", "Polar", /\bpolar\b/i, { hex: "0062FF" }),
  k("gumroad", "Gumroad", /gumroad/i, L("gumroad")),
  k("lemonsqueezy", "Lemon Squeezy", /lemon\s?squeezy|lemsqzy/i, L("lemonsqueezy")),
  k("paddle", "Paddle", /\bpaddle\b/i, L("paddle")),
  k("shopify", "Shopify", /shopify/i, L("shopify")),
  k("fiverr", "Fiverr", /fiverr/i, L("fiverr")),
  k("upwork", "Upwork", /upwork/i, L("upwork")),
  k("ebay", "eBay", /\bebay\b/i, L("ebay")),
  k("aliexpress", "AliExpress", /aliexpress|alipay/i, { hex: "E43225" }),
  k("amazon", "Amazon", /amazon|\bamzn\b/i, { hex: "FF9900" }),
  k("xiaomi", "Xiaomi", /xiaomi/i, L("xiaomi")),
  k("ikea", "IKEA", /\bikea\b|איקאה/i, L("ikea")),
  // ads
  k("meta", "Meta (Facebook)", /facebook|facebk|metapay|\bmeta\b|instagram/i, L("meta")),
  k("googleads", "Google Ads", /google\s*\*?\s*ads/i, L("googleads")),
  k("googlecloud", "Google Cloud", /google\s*\*?\s*cloud/i, L("googlecloud")),
  k("google", "Google", /google|גוגל/i, { logo: "google", via: true }),
  // games, media, travel, food
  k("steam", "Steam", /\bsteam/i, L("steam")),
  k("epicgames", "Epic Games", /epic\s?games/i, L("epicgames")),
  k("playstation", "PlayStation", /playstation/i, L("playstation")),
  k("netflix", "Netflix", /netflix/i, L("netflix")),
  k("airbnb", "Airbnb", /airbnb/i, L("airbnb")),
  k("booking", "Booking.com", /booking\.com/i, L("bookingdotcom")),
  k("wizzair", "Wizz Air", /wizz/i, L("wizzair")),
  k("ryanair", "Ryanair", /ryanair/i, L("ryanair")),
  k("easyjet", "easyJet", /easyjet/i, L("easyjet")),
  k("israir", "Israir", /israir|ישראייר/i, { hex: "003DA5" }),
  k("elal", "El Al", /\bel al\b|אל על/i, { hex: "0A1E5E" }),
  k("uber", "Uber", /\buber\b/i, L("uber")),
  k("wolt", "Wolt", /\bwolt\b|וולט/i, { hex: "009DE0" }),
  k("starbucks", "Starbucks", /starbucks/i, L("starbucks")),
  k("mcdonalds", "McDonald's", /mcdonald|מקדונלד/i, L("mcdonalds")),
  k("tello", "Tello", /\btello\b/i, { hex: "00A7B5" }),
  // money companies: after everyone they carry payments for
  k("apple", "Apple", /\bapple\b/i, L("apple")),
  k("bit", "bit", /ביט[/ ]|\bbit\b/i, { hex: "00A0A8" }),
  k("isracard", "Isracard", /isracard|ישראכרט/i, { he: "ישראכרט", hex: "0B5CAB" }),
  k("max", "Max", /לאומי קארד|\bmax it\b|מקס איט/i, { hex: "FF5A00" }),
  k("cal", "Cal", /כרטיסי אשראי לישראל|visa cal|ויזה כאל/i, { hex: "0E2C6C" }),
  k("paypal", "PayPal", /paypal/i, L("paypal")),
  k("stripe", "Stripe", /\bstripe\b/i, { logo: "stripe", via: true }),
  k("revolut", "Revolut", /revolut/i, L("revolut")),
  k("mercury", "Mercury", /\bmercury\b/i, { hex: "5266EB" }),
  k("reserve", "Reserve duty pay", /מילואים|ביטוח לאומי מיל|ב"ל מיל/i, { he: "תגמולי מילואים", hex: "4B6B3C" }),
  k("btl", "National Insurance", /ביטוח לאומי|ביטוח-לאומי/i, { he: "ביטוח לאומי", hex: "0B5394" }),
  k("bank-fee", "Bank monthly fee", /דמי מנוי|עמלת|דמי ניהול/, { he: "דמי מנוי בבנק", hex: "64748B" }),
  k("intl-fee", "Foreign card fee", /intl\.? transaction fee|foreign transaction fee/i, { he: 'עמלת מט"ח בכרטיס', hex: "64748B" }),
  k("savings", "Savings", /פקדון|פיקדון|חיסכון|חסכון/, { he: "חיסכון", hex: "0E7C58" }),
  k("interest", "Interest", /ריבית|\binterest\b/i, { he: "ריבית", hex: "0E7C58" }),
];

const BIDI = /[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;
/** An Israeli bank transfer's text: "העברה מ -A ל -B", "העברה מיידית/B", "העברה מ<bank>/A". The other person, by direction. */
function transferParty(desc: string, amount: number): string | null {
  const m = /^העברה\s+(?:מיידית\s*[/\s]*)?(.*)$/.exec(desc);
  if (!m) return null;
  let rest = m[1]!.replace(/\s*לח?\s*\d[\d/\\-]*$/, "").trim();
  const both = /^מ\s*-\s*(.+?)\s+ל\s*-\s*(.+)$/.exec(rest);
  if (both) rest = amount > 0 ? both[1]! : both[2]!;
  else {
    const at = rest.lastIndexOf("/");
    if (at >= 0 && /\p{L}{2}/u.test(rest.slice(at + 1))) rest = rest.slice(at + 1);
    else rest = rest.replace(amount > 0 ? /^מ\s*-?\s*/ : /^ל\s*-?\s*/, "");
  }
  rest = rest.replace(/^[\s/-]+|[\s/-]+$/g, "");
  return /\p{L}{2}/u.test(rest) ? rest : null;
}
const known = (text: string) => KNOWN.find((s) => s.re.test(text));
const made = (s: Known, via?: Known): Service => ({
  key: s.id,
  name: s.name,
  kind: "service",
  ...(s.he ? { he: s.he } : {}),
  ...(s.logo ? { logo: s.logo } : {}),
  ...(s.hex ? { hex: s.hex } : {}),
  ...(via ? { via: via.name } : {}),
});

type Row = Pick<Txn, "desc" | "amount" | "category"> & { who?: string | undefined };
export function serviceOf(t: Row): Service {
  if (t.who) return { key: `p:${t.who.trim().toLowerCase()}`, name: t.who.trim(), kind: "person" };
  const desc = t.desc.replace(BIDI, "").replace(/\s+/g, " ").trim();
  const slug = (t.category.split(":")[1] ?? "").replace(/-/g, " ");
  const hit = known(desc);
  // a payment company carrying someone else's money: "PAYONEER 1234" filed as revenue:patreon is Patreon, paid via Payoneer
  if (hit?.via) {
    const real = known(slug);
    if (real && real.id !== hit.id && !real.via) return made(real, hit);
  }
  if (hit) return made(hit);
  const party = transferParty(desc, t.amount);
  if (party)
    return { key: `p:${party.toLowerCase()}`, name: party, kind: group(t.category) === "personal" || group(t.category) === "own" ? "person" : "other" };
  const m = normalizeMerchant(desc);
  return { key: `x:${m.key}`, name: m.display || desc, kind: "other" };
}

/** Rule text for "always do this": in every picked description, and in as few other rows as possible ("" = nothing in common). */
export function ruleText(picked: readonly Pick<Txn, "desc">[], all: readonly Pick<Txn, "desc">[]): string {
  const first = picked[0];
  if (!first) return "";
  const words = first.desc.split(/[\s/]+/).filter((w) => w.length > 0);
  const spans = new Set<string>([first.desc]);
  for (let i = 0; i < words.length; i++)
    for (let n = 1; n <= 3 && i + n <= words.length; n++) {
      // the text between the first and last word as printed, so the rule matches the bank's own spacing
      const from = first.desc.indexOf(words[i]!),
        to = first.desc.indexOf(words[i + n - 1]!, from);
      if (from >= 0 && to >= from) spans.add(first.desc.slice(from, to + words[i + n - 1]!.length));
    }
  let best = "",
    extra = Number.POSITIVE_INFINITY;
  for (const s of spans) {
    // a rule can't hold a comma, and a run of digits is a reference number that won't come back
    if (s.length < 3 || s.includes(",") || /\d{4,}/.test(s) || !picked.every((t) => t.desc.includes(s))) continue;
    const n = all.reduce((c, t) => c + Number(t.desc.includes(s)), 0);
    if (n < extra || (n === extra && s.length < best.length)) [best, extra] = [s, n];
  }
  return best;
}
