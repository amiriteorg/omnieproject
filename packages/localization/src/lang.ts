// Everything user-facing exists in Danish and English; Danish is the default (plan §3.3).

export type Lang = "da" | "en";
export const LANGS: readonly Lang[] = ["da", "en"];
export const DEFAULT_LANG: Lang = "da";
export const LOCALES: Readonly<Record<Lang, string>> = { da: "da-DK", en: "en-GB" };
export const TIME_ZONE = "Europe/Copenhagen";

export function isLang(value: unknown): value is Lang {
  return value === "da" || value === "en";
}

// A q-value as RFC 9110 writes it: 0 to 1 with at most three decimals.
const QVALUE = /^(0(\.\d{0,3})?|1(\.0{0,3})?)$/;

// The supported language with the highest q-value in Accept-Language (the earlier one wins a tie).
// An entry with a malformed q-value is ignored.
export function fromAcceptLanguage(header: string | null | undefined): Lang | null {
  if (!header) return null;
  let best: { lang: Lang; q: number } | null = null;
  for (const part of header.split(",")) {
    const [tag = "", ...params] = part.split(";");
    const base = tag.trim().toLowerCase().split("-")[0];
    if (!isLang(base)) continue;
    let q = 1;
    for (const p of params) {
      const m = /^\s*q\s*=\s*(.*?)\s*$/i.exec(p);
      if (m) q = QVALUE.test(m[1] ?? "") ? Number(m[1]) : 0;
    }
    if (!(q > 0)) continue;
    if (!best || q > best.q) best = { lang: base, q };
  }
  return best?.lang ?? null;
}

// An explicit choice (?lang=) wins, then the remembered choice, then the browser, then Danish.
export function pickLang(
  query: string | null | undefined,
  remembered: string | null | undefined,
  acceptLanguage: string | null | undefined,
): Lang {
  if (isLang(query)) return query;
  if (isLang(remembered)) return remembered;
  return fromAcceptLanguage(acceptLanguage) ?? DEFAULT_LANG;
}
