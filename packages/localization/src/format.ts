import { catalogue } from "./catalogue.ts";
import { type Lang, LOCALES, TIME_ZONE } from "./lang.ts";

// Formatting takes decimal strings, never JS numbers, so no precision is lost on the way to the
// screen: Intl.NumberFormat formats numeric strings exactly. Only display rounds, half away from zero.
// Anything that isn't a plain decimal string is refused: an empty string would otherwise show as 0,
// and an unknown figure must be shown with its reason (catalogue.unknown), not formatted.

const DECIMAL_STRING = /^-?(0|[1-9]\d*)(\.\d+)?$/;

function numeric(value: string): Intl.StringNumericLiteral {
  if (typeof value !== "string" || !DECIMAL_STRING.test(value)) {
    throw new RangeError(`Not a decimal string: ${JSON.stringify(String(value).slice(0, 40))}`);
  }
  return value as Intl.StringNumericLiteral;
}

// signDisplay "negative": a value that rounds to zero shows as 0, never as -0.
export function formatMoney(lang: Lang, amount: string, currency: string): string {
  return new Intl.NumberFormat(LOCALES[lang], {
    style: "currency",
    currency,
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
    roundingMode: "halfExpand",
    signDisplay: "negative",
  }).format(numeric(amount));
}

// An exact amount of money in its parts, so a view can set the whole kroner large and the øre and the
// currency quietly: "1.840.000" and ",00 kr." / "DKK " and "1,840,000" and ".00".
export function formatMoneyParts(lang: Lang, amount: string, currency: string): { readonly part: string; readonly minor: boolean }[] {
  return new Intl.NumberFormat(LOCALES[lang], {
    style: "currency",
    currency,
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
    roundingMode: "halfExpand",
    signDisplay: "negative",
  })
    .formatToParts(numeric(amount))
    .map(({ type, value }) => ({
      part: value,
      minor: type === "decimal" || type === "fraction" || type === "currency" || type === "literal",
    }));
}

// A percentage that is already ×100, such as DG "21.8181…".
export function formatPercent(lang: Lang, value: string, fractionDigits = 1): string {
  return new Intl.NumberFormat(LOCALES[lang], {
    style: "unit",
    unit: "percent",
    minimumFractionDigits: fractionDigits,
    maximumFractionDigits: fractionDigits,
    roundingMode: "halfExpand",
    signDisplay: "negative",
  }).format(numeric(value));
}

// A difference in percentage points, always signed, with a true minus: "+1,2 procentpoint", "−3.2 pp".
export function formatPoints(lang: Lang, value: string, fractionDigits = 1): string {
  const n = new Intl.NumberFormat(LOCALES[lang], {
    minimumFractionDigits: fractionDigits,
    maximumFractionDigits: fractionDigits,
    roundingMode: "halfExpand",
    signDisplay: "exceptZero",
  })
    .format(numeric(value))
    .replace("-", "\u2212");
  return `${n} ${catalogue(lang).units.percentagePoints}`;
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
// Timestamps must say their offset; one without would be read in the host's time zone.
const ISO_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,9})?)?(Z|[+-]\d{2}:\d{2})$/;

// A business date (YYYY-MM-DD) as a calendar date. A date that doesn't exist, such as 2026-02-30,
// is shown as given instead of rolling over to another day.
export function formatDate(lang: Lang, isoDate: string): string {
  if (!ISO_DATE.test(isoDate)) return isoDate;
  const date = new Date(`${isoDate}T00:00:00Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== isoDate) return isoDate;
  return new Intl.DateTimeFormat(LOCALES[lang], { dateStyle: "long", timeZone: "UTC" }).format(date);
}

// An event timestamp, shown in Copenhagen time. Anything unreadable, or without an offset, is shown as given.
export function formatDateTime(lang: Lang, iso: string): string {
  if (!ISO_TIMESTAMP.test(iso)) return iso;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat(LOCALES[lang], { dateStyle: "long", timeStyle: "short", timeZone: TIME_ZONE }).format(date);
}

// An amount without the currency, for tables whose header names it: "1.234.567" (da), "1,234,567" (en).
export function formatAmount(lang: Lang, amount: string, fractionDigits = 0): string {
  return new Intl.NumberFormat(LOCALES[lang], {
    minimumFractionDigits: fractionDigits,
    maximumFractionDigits: fractionDigits,
    roundingMode: "halfExpand",
    signDisplay: "negative",
  }).format(numeric(amount));
}

// A signed amount for variances: "+12.500", "−3.200". Zero shows unsigned.
export function formatSignedAmount(lang: Lang, amount: string, fractionDigits = 0): string {
  return new Intl.NumberFormat(LOCALES[lang], {
    minimumFractionDigits: fractionDigits,
    maximumFractionDigits: fractionDigits,
    roundingMode: "halfExpand",
    signDisplay: "exceptZero",
  }).format(numeric(amount));
}

// A headline amount: "41,4 mio. kr." / "DKK 41.4M". Only for tiles that also show the exact amount on hover.
export function formatMoneyCompact(lang: Lang, amount: string, currency: string): string {
  return new Intl.NumberFormat(LOCALES[lang], {
    style: "currency",
    currency,
    notation: "compact",
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
    roundingMode: "halfExpand",
    signDisplay: "negative",
  }).format(numeric(amount));
}

// Dates in the language's way, as Omnie writes them. British English shortens September to "Sept" (CLDR) and every
// other month to three letters, so a month axis read "Aug Sept Oct"; Omnie writes "Sep" with the others (the QC of
// 2026-12-20). Every short month in the app is written by this.
export function shortDates(lang: Lang, options: Intl.DateTimeFormatOptions): { readonly format: (date: Date) => string } {
  const f = new Intl.DateTimeFormat(LOCALES[lang], options);
  return { format: (date) => f.format(date).replace(/\bSept\b/, "Sep") };
}

// A reporting month, "2025-11" → "november 2025" / "November 2025".
export function formatMonth(lang: Lang, period: string, style: "long" | "short" = "long"): string {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(period)) return period;
  const date = new Date(`${period}-01T00:00:00Z`);
  return shortDates(lang, { month: style, year: "numeric", timeZone: "UTC" }).format(date);
}

// A span of reporting months as the language writes one, the year said once where both share it: "september–december
// 2026" / "September – December 2026"; one month as formatMonth says it.
export function formatMonthSpan(lang: Lang, from: string, to: string): string {
  const month = /^\d{4}-(0[1-9]|1[0-2])$/;
  if (from === to) return formatMonth(lang, from);
  if (!month.test(from) || !month.test(to)) return `${formatMonth(lang, from)} – ${formatMonth(lang, to)}`;
  const f = new Intl.DateTimeFormat(LOCALES[lang], { month: "long", year: "numeric", timeZone: "UTC" });
  return f.formatRange(new Date(`${from}-01T00:00:00Z`), new Date(`${to}-01T00:00:00Z`)).replace(/\bSept\b/g, "Sep");
}

// A business date, compact: "26.11.2026" / "26/11/2026".
export function formatDateShort(lang: Lang, isoDate: string): string {
  if (!ISO_DATE.test(isoDate)) return isoDate;
  const date = new Date(`${isoDate}T00:00:00Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== isoDate) return isoDate;
  return new Intl.DateTimeFormat(LOCALES[lang], { dateStyle: "short", timeZone: "UTC" }).format(date);
}

// How long ago an event was, for freshness: "3 min. siden" / "3 minutes ago", falling back to the time.
export function formatAgo(lang: Lang, iso: string, now: Date): string {
  if (!ISO_TIMESTAMP.test(iso)) return iso;
  const seconds = Math.round((now.getTime() - new Date(iso).getTime()) / 1000);
  const rtf = new Intl.RelativeTimeFormat(LOCALES[lang], { numeric: "auto", style: "short" });
  if (seconds < 45) return rtf.format(0, "second");
  if (seconds < 3600) return rtf.format(-Math.round(seconds / 60), "minute");
  if (seconds < 86400) return rtf.format(-Math.round(seconds / 3600), "hour");
  return formatDateTime(lang, iso);
}
