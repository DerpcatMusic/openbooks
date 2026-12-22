// Shared class strings for the kit (Tailwind scans .ts files too).
export const ring = "outline-none focus-visible:ring-2 focus-visible:ring-accent/60 focus-visible:ring-offset-1 focus-visible:ring-offset-bg";
export const surface = "border border-line-strong bg-panel text-ink shadow-[var(--shadow)]";

export type Variant = "primary" | "secondary" | "ghost" | "danger";
export const variants: Record<Variant, string> = {
  primary: "bg-ink text-bg font-medium hover:opacity-90",
  secondary: "bg-panel text-ink-2 font-medium shadow-[0_0_0_1px_var(--color-line-strong)] hover:bg-hover hover:text-ink",
  ghost: "text-sub font-medium hover:bg-hover hover:text-ink",
  danger: "bg-bad/12 text-bad font-medium hover:bg-bad/20",
};

export type Tone = "neutral" | "accent" | "good" | "warn" | "bad";
export const tones: Record<Tone, string> = {
  neutral: "bg-fill text-ink-2",
  accent: "bg-accent/14 text-accent-ink",
  good: "bg-good/14 text-good",
  warn: "bg-warn/14 text-warn",
  bad: "bg-bad/14 text-bad",
};
