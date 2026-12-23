// Class strings the kit shares (Tailwind scans .ts files too). One accent button per view; everything else is quiet.
export type Variant = "primary" | "secondary" | "ghost" | "danger";
export const variants: Record<Variant, string> = {
  primary: "bg-accent text-panel font-bold hover:opacity-90",
  secondary: "bg-fill text-ink font-bold hover:bg-line",
  ghost: "text-ink font-bold hover:bg-fill",
  danger: "bg-bad/15 text-bad font-bold hover:bg-bad/40",
};

export type Tone = "neutral" | "accent" | "good" | "warn" | "bad";
export const tones: Record<Tone, string> = {
  neutral: "bg-fill text-ink",
  accent: "bg-accent/15 text-accent",
  good: "bg-good/15 text-good",
  warn: "bg-warn/15 text-warn",
  bad: "bg-bad/15 text-bad",
};
