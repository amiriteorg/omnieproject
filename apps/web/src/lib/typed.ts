import type { Lang } from "@omnie/localization";

// Amounts as people type them. Danish uses a comma for decimals and dots between thousands, English the
// reverse. A separator is only read as a thousands separator in groups of three; anything else that could
// mean two things ("12.5" in Danish, "12,5" in English) is refused, not guessed.
const PATTERNS: Record<Lang, { grouped: RegExp; plain: RegExp; group: string; decimal: string }> = {
  da: { grouped: /^\d{1,3}(\.\d{3})+(,\d{1,2})?$/, plain: /^\d+(,\d{1,2})?$/, group: ".", decimal: "," },
  en: { grouped: /^\d{1,3}(,\d{3})+(\.\d{1,2})?$/, plain: /^\d+(\.\d{1,2})?$/, group: ",", decimal: "." },
};

// A plain decimal string ("12500.5"), or null if the text isn't an unambiguous non-negative amount.
export function parseTyped(text: string, lang: Lang): string | null {
  const s = text.replace(/[\s ]/g, "");
  const p = PATTERNS[lang];
  if (!p.grouped.test(s) && !p.plain.test(s)) return null;
  const [int = "", frac] = s.split(p.decimal);
  const digits = int
    .split(p.group)
    .join("")
    .replace(/^0+(?=\d)/, "");
  if (digits.length > 15) return null;
  return frac ? `${digits}.${frac}` : digits;
}

// An amount as the editor first shows it: "12500,5" in Danish.
export function toTyped(amount: string, lang: Lang): string {
  return lang === "da" ? amount.replace(".", ",") : amount;
}
