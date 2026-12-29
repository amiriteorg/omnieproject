import { type Dec, parseDecimal } from "@omnie/finance";
import { type DesktopUi, fill, formatMonthSpan, type Lang } from "@omnie/localization";
import { type Column, headlineAmount, recorded } from "./finances.ts";
import type { SheetValue } from "./ipc.ts";

// Økonomi's months think out loud (DESIGN.md; place 4 of docs/plans/thinking-out-loud.md): the months taken across the
// chart, or every month that has come, their costs and invoicing summed exactly, and the sentence that says them. Added
// up here, in the page, as Ind og ud's spans are (lib/in-out-span.ts); the sheet's own totals still come from Rust.

/** A series added up across months: to the øre, or the first month it can't be, and why. */
export type SeriesSum =
  | { readonly state: "amount"; readonly amount: Dec }
  | { readonly state: "unknown"; readonly month: string; readonly why: "error" | "too-large" };

export interface MonthsSum {
  /** The first and last month added up. */
  readonly from: Column;
  readonly to: Column;
  readonly count: number;
  readonly cost: SeriesSum;
  readonly invoiced: SeriesSum;
  /** Whether any month taken records anything: an amount other than zero, or a cell that can't be read. */
  readonly recorded: boolean;
}

function add(columns: readonly Column[], pick: (c: Column) => SheetValue): SeriesSum {
  let sum = parseDecimal("0");
  for (const c of columns) {
    const value = pick(c);
    if (value.state === "error" || value.state === "too-large") return { state: "unknown", month: c.name, why: value.state };
    if (value.state === "amount") sum = sum.plus(parseDecimal(value.amount));
  }
  return { state: "amount", amount: sum };
}

/** The months said while none are taken: from the first column to the last that has come or records anything (the
 * months after it haven't happened yet); null where none has. */
export function reachedBounds(columns: readonly Column[]): { readonly lo: number; readonly hi: number } | null {
  const hi = columns.findLastIndex((c) => c.reached);
  return hi < 0 ? null : { lo: 0, hi };
}

/** The months from `lo` to `hi` (both included, clamped to the chart), each series added up exactly; null for none. */
export function sumMonths(columns: readonly Column[], lo: number, hi: number): MonthsSum | null {
  const taken = columns.slice(Math.max(0, lo), Math.min(columns.length - 1, hi) + 1);
  const from = taken[0];
  const to = taken.at(-1);
  if (!from || !to) return null;
  return {
    from,
    to,
    count: taken.length,
    cost: add(taken, (c) => c.figures.cost),
    invoiced: add(taken, (c) => c.figures.revenue),
    recorded: taken.some((c) => recorded(c.figures)),
  };
}

/** The months taken, as the language writes a span of them ("april–juni 2026"); a column that is no calendar month (Før
 * opstart, a sheet's own header) by its name. */
export function monthsPeriod(lang: Lang, sum: MonthsSum): string {
  const { from, to } = sum;
  if (from === to) return from.name;
  return from.month && to.month ? formatMonthSpan(lang, from.month, to.month) : `${from.name} – ${to.name}`;
}

/** The sentence: the months taken, or everything up to the last month that has come, and what they cost and invoiced,
 * short, in the unit of the larger (headlineAmount), the exact amounts in the readout; a series that can't be added up says which month stops it, and months that record nothing say so. `invoicingUnknown`: the sheet's two
 * Indtægter i alt rows disagree, so no month's invoicing is known. */
export function monthsSays(t: DesktopUi, lang: Lang, sum: MonthsSum, taken: boolean, invoicingUnknown = false): string {
  const f = t.finances;
  const amounts = [sum.cost, sum.invoiced].flatMap((s) => (s.state === "amount" ? [s.amount] : []));
  const largest = amounts.reduce((a, b) => (b.abs().gt(a.abs()) ? b : a), parseDecimal("0"));
  const part = (s: SeriesSum, known: string, unknown: string, tooLarge: string) =>
    s.state === "amount"
      ? fill(known, { amount: headlineAmount(lang, s.amount, largest) })
      : s.why === "too-large"
        ? tooLarge
        : fill(unknown, { month: s.month });
  const cost = part(sum.cost, f.saysCost, f.saysCostUnknown, f.saysCostTooLarge);
  const invoiced =
    invoicingUnknown && sum.invoiced.state === "unknown"
      ? f.saysInvoicedNotKnown
      : part(sum.invoiced, f.saysInvoiced, f.saysInvoicedUnknown, f.saysInvoicedTooLarge);
  // What leads the sentence has a capital, as Danish months are written small.
  const months = monthsPeriod(lang, sum);
  const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
  const period = taken ? capital(months) : fill(f.saysUpTo, { month: sum.to.name });
  // Months with nothing in them say so, rather than "0,00 kr.", which reads as a figure the sheet gives.
  if (!sum.recorded) return fill(f.saysNothing, { period });
  // Everything so far needs no period said: the months are drawn under it.
  return taken ? fill(f.says, { period, cost, invoiced }) : capital(`${cost} · ${invoiced}`);
}
