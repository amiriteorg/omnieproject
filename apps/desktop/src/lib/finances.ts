import type { Dec } from "@omnie/finance";
import { formatMoney, formatMonth, type Lang, LOCALES, shortDates, TIME_ZONE } from "@omnie/localization";
import type { CostFigures, Finances, MonthFigures, SheetValue } from "./ipc.ts";

// What the finances section decides, apart from how it draws it: which lines are empty or over, what "Tilbage"
// says, the month columns and their labels, and when two totals that should agree don't. No money is added
// here: every sum comes from Rust.

const ZERO = /^-?0(\.0+)?$/;

/** The figure's amount, or null for a blank or an unknown. */
export function amountOf(value: SheetValue): string | null {
  return value.state === "amount" ? value.amount : null;
}

/** Blank, or an amount of zero: nothing recorded. An unknown is not nothing. */
export function nothing(value: SheetValue): boolean {
  return value.state === "blank" || (value.state === "amount" && ZERO.test(value.amount));
}

/** A line the sheet has no amounts on: hidden until asked for. */
export function emptyLine(f: CostFigures): boolean {
  return nothing(f.budget) && nothing(f.toDate);
}

/** Spent past the budget. */
export function isOver(f: CostFigures): boolean {
  return f.left.state === "amount" && f.left.amount.startsWith("-");
}

/** A line with a figure that can't be read: an error in the sheet, or too large. */
export function isUnknown(f: CostFigures): boolean {
  return [f.budget, f.toDate, f.left].some((v) => v.state === "error" || v.state === "too-large");
}

/** What "Tilbage" says: how far past the budget, in words, or the figure itself. Never a negative amount. */
export function leftCell(f: CostFigures): { readonly over: string } | { readonly value: SheetValue } {
  return isOver(f) && f.left.state === "amount" ? { over: f.left.amount.slice(1) } : { value: f.left };
}

/** "2026-12" in Copenhagen: the month marked as now. */
export function currentMonth(now: Date): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: TIME_ZONE, year: "numeric", month: "2-digit" }).format(now).slice(0, 7);
}

/** An axis line's amount, short, its round number kept: "250 t kr.", "1,25 t kr.", "1,25 mio." / "250k", "1.25k". Danish
 * thousands say kroner, as Bemanding's "t kr." do: a bare "t" is hours in Timer and Bemanding. In the unit of the
 * axis's `largest` line, so an axis reads in one: "0,5 mio." beside "1 mio.", not "500 t kr." (the audit of 2026-12-21,
 * charts 10). */
export function axisAmount(lang: Lang, value: number, largest = value): string {
  const compact = (v: number) => new Intl.NumberFormat(LOCALES[lang], { notation: "compact", maximumSignificantDigits: 3 }).format(v);
  const unit = [1e9, 1e6, 1e3].find((u) => Math.abs(largest) >= u);
  const short = (
    unit !== undefined && value !== 0 && Math.abs(value) < unit
      ? new Intl.NumberFormat(LOCALES[lang], { maximumSignificantDigits: 3 }).format(value / unit) + compact(unit).replace(/^1/, "")
      : compact(value)
  ).replace(/^-/, "−");
  return lang === "da" ? short.replace(/(\s)t$/u, "$1t kr.") : short;
}

/** A chart headline's amount, short (the owner's decision 17 of 2026-12-21: a headline to the øre ran to five lines on a
 * phone). In the unit of the sentence's `largest` amount, as an axis is, so its amounts compare at a glance: "7,5 mio."
 * beside "0,6 mio.", "612 t kr." beside "45 t kr." / "7.5m", "612k". Millions (and milliards) to one decimal, thousands
 * whole, half away from zero; under 10.000 kroner, whole kroner ("4.500 kr." / "DKK 4,500"). An amount that isn't zero
 * never reads as zero ("<0,1 mio."). The exact amounts are the readout's and the key figures'. */
export function headlineAmount(lang: Lang, value: Dec, largest: Dec): string {
  const big = largest.abs();
  const minus = value.isNegative() && !value.isZero() ? "−" : "";
  if (big.lt(10_000)) {
    return minus + formatMoney(lang, value.abs().toDecimalPlaces(0).toFixed(), "DKK").replace(/[,.]00(?=\D*$)/, "");
  }
  const unit = [1e9, 1e6, 1e3].find((u) => big.gte(u)) ?? 1e3;
  const digits = unit === 1e3 ? 0 : 1;
  const scaled = value.abs().div(unit).toDecimalPlaces(digits);
  const tiny = scaled.isZero() && !value.isZero();
  const shown = new Intl.NumberFormat(LOCALES[lang], { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(
    tiny ? 10 ** -digits : scaled.toNumber(),
  );
  const name = new Intl.NumberFormat(LOCALES[lang], { notation: "compact" }).format(unit).replace(/^1/, "");
  const text = `${minus}${tiny ? "<" : ""}${shown}${name}`;
  // Kept on one line with its number: "t" alone at a line's end reads as hours.
  return lang === "da" ? text.replace(/(\s)t$/u, "$1t\u00a0kr.") : text;
}

/** The same for a page's answer, its currency always said and said once: "1,2 mio. kr.", "416 t kr.",
 * "4.500 kr." / "DKK 1.2m", "DKK 416k", "DKK 4,500". */
export function headlineMoney(lang: Lang, value: Dec, largest: Dec = value): string {
  const text = headlineAmount(lang, value, largest);
  if (lang === "da") return /kr\.$/.test(text) ? text : `${text}\u00a0kr.`;
  return text.includes("DKK") ? text : `DKK\u00a0${text}`;
}

export interface Column {
  readonly key: string;
  /** In full: "april 2026", or the sheet's own header, or "Før opstart". */
  readonly name: string;
  /** "2026-04" where the column is a calendar month; null for Før opstart or a header that isn't one. */
  readonly month: string | null;
  /** Under the bars, or "" where it is left out so labels never collide. */
  readonly short: string;
  /** Under the first month and each January. */
  readonly year: string | null;
  readonly figures: MonthFigures;
  /** By the end of this month; blank after the last month that records anything, which hasn't happened yet. */
  readonly running: MonthFigures;
  /** Whether running totals are shown: false after the last month that records anything. */
  readonly reached: boolean;
  readonly current: boolean;
}

const BLANK: MonthFigures = { cost: { state: "blank" }, revenue: { state: "blank" } };
/** A month records something: an amount other than zero, or a cell that can't be read. A zero is how a sheet with a
 * formula in every month column writes "nothing yet". */
export const recorded = (f: MonthFigures) => !nothing(f.cost) || !nothing(f.revenue);

/** More columns than this, and only every third month, the year marks and this month are labelled. Matches Timeline. */
export const CROWDED = 18;

export function columnsOf(
  finances: Finances,
  lang: Lang,
  now: string,
  labels: { beforeStart: string; beforeStartShort: string },
): Column[] {
  const raw: Omit<Column, "short" | "reached">[] = [];
  const shorts: string[] = [];
  if (recorded(finances.beforeStart)) {
    raw.push({
      key: "before",
      name: labels.beforeStart,
      month: null,
      year: null,
      figures: finances.beforeStart,
      running: finances.beforeStart,
      current: false,
    });
    shorts.push(labels.beforeStartShort);
  }
  let lastYear: string | null = null;
  finances.months.forEach((m, i) => {
    const known = m.month !== null && /^\d{4}-(0[1-9]|1[0-2])$/.test(m.month);
    const year = known && m.month ? m.month.slice(0, 4) : null;
    const markYear = year !== null && (lastYear === null || year !== lastYear);
    if (year !== null) lastYear = year;
    raw.push({
      key: `m${i}`,
      name: known && m.month ? formatMonth(lang, m.month) : m.label,
      month: known ? m.month : null,
      year: markYear ? year : null,
      figures: m.figures,
      running: m.running,
      current: m.month === now,
    });
    shorts.push(
      known && m.month
        ? shortDates(lang, { month: "short", timeZone: "UTC" })
            .format(new Date(`${m.month}-01T00:00:00Z`))
            .replace(/\.$/, "")
        : m.label,
    );
  });
  // Reached: up to the last month that records anything, or up to this month, whichever is later. A month of zeros
  // that has come is a month with nothing booked, not one still to come.
  const last = Math.max(
    raw.reduce((at, c, i) => (recorded(c.figures) ? i : at), -1),
    raw.findIndex((c) => c.current),
  );
  const crowded = raw.length > CROWDED;
  return raw.map((c, i) => ({
    ...c,
    short: !crowded || c.year !== null || c.current || i % 3 === 0 ? (shorts[i] ?? "") : "",
    reached: i <= last,
    running: i <= last ? c.running : BLANK,
  }));
}

/** The month panel's total and the cost panel's, when both are amounts and differ by a krone or more: the months
 * don't add up to the lines. Null when they agree (the import accepts half an øre of rounding per cell), when
 * either is unknown, or when months were left out. */
export function monthsAgainstLines(
  finances: Finances,
  columns: readonly Column[],
): { readonly months: string; readonly lines: string } | null {
  if (finances.moreMonths > 0 || columns.length === 0) return null;
  // The months' own total: the running total after the last column, Før opstart included. Blanks and zeros after
  // the last booked month add nothing, so this is what the months say was spent.
  const months = amountOf(finances.months.at(-1)?.running.cost ?? finances.beforeStart.cost);
  const lines = amountOf(finances.total.toDate);
  // Only to decide whether to say it: the amounts said are the exact strings.
  return months !== null && lines !== null && Math.abs(Number(months) - Number(lines)) >= 1 ? { months, lines } : null;
}
