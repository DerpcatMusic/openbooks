/** Normalize user-typed phone numbers to E.164 (Israeli 050-123-4567 / +972 50 123 4567 → +972501234567), or null if invalid. */
export function normalizePhone(raw: string): string | null {
  let s = raw.replace(/[\s().\-\u200e\u200f\u202a-\u202e]/g, "");
  if (!s) return null;
  if (s.startsWith("00")) s = `+${s.slice(2)}`;
  else if (s.startsWith("0")) s = `+972${s.slice(1)}`;
  else if (/^972\d{8,9}$/.test(s)) s = `+${s}`;
  return /^\+\d{10,15}$/.test(s) ? s : null;
}

/** Gently format Israeli (+972 / 05x) and international phone input as the user types. */
export function formatPhoneInput(raw: string): string {
  const cleaned = raw.replace(/[^\d+\s-]/g, "");
  const digits = cleaned.replace(/\D/g, "");
  const trimmed = cleaned.trimStart();
  if (trimmed.startsWith("+972") || (digits.startsWith("972") && !trimmed.startsWith("0"))) {
    const rest = digits.slice(3, 12);
    if (!rest) return "+972";
    if (rest.length <= 2) return `+972 ${rest}`;
    if (rest.length <= 5) return `+972 ${rest.slice(0, 2)}-${rest.slice(2)}`;
    return `+972 ${rest.slice(0, 2)}-${rest.slice(2, 5)}-${rest.slice(5)}`;
  }
  if (trimmed.startsWith("0") && !digits.startsWith("00")) {
    const d = digits.slice(0, 10);
    if (d.length <= 3) return d;
    if (d.length <= 6) return `${d.slice(0, 3)}-${d.slice(3)}`;
    return `${d.slice(0, 3)}-${d.slice(3, 6)}-${d.slice(6)}`;
  }
  return cleaned;
}
