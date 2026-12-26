import { type Lang, LOCALES } from "@omnie/localization";

const HOUR = 3_600_000;
/** How old the figures are, in few characters ("5t", "2d"), once they are an hour or more: else null. */
export function oldBy(lang: Lang, readAt: string, now: number): string | null {
  const hours = Math.floor((now - Date.parse(readAt)) / HOUR);
  if (!(hours >= 1)) return null;
  const [value, unit] = hours < 24 ? [hours, "hour"] : [Math.floor(hours / 24), "day"];
  return new Intl.NumberFormat(LOCALES[lang], { style: "unit", unit, unitDisplay: "narrow" }).format(value);
}
