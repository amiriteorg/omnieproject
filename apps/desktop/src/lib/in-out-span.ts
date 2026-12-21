import { type Dec, type InOutMonth, parseDecimal } from "@omnie/finance";
import { type DesktopUi, fill, formatMonthSpan, type Lang } from "@omnie/localization";
import { headlineAmount } from "./finances.ts";

// Nøgletal's Ind og ud thinks out loud (DESIGN.md; place 4 of docs/plans/thinking-out-loud.md): the months taken across
// the chart, or every month it shows, summed exactly, and the sentence that says them.

/** Months taken across the chart: where the drag or Shift began, and where it is now (either side of it). */
export interface Span {
  readonly anchor: number;
  readonly end: number;
}

/** The first and last month of a span, in the chart's order. */
export function spanBounds(span: Span): { readonly lo: number; readonly hi: number } {
  return { lo: Math.min(span.anchor, span.end), hi: Math.max(span.anchor, span.end) };
}

export interface InOutSum {
  readonly from: string;
  readonly to: string;
  readonly count: number;
  readonly invoiced: Dec;
  readonly planned: Dec;
  readonly overdue: Dec;
  readonly approved: Dec;
  readonly waiting: Dec;
  readonly held: Dec;
  /** In: what the plans invoice the customers, invoiced and still to invoice. */
  readonly in: Dec;
  /** Out: the subcontractors' invoices, approved and still to decide; held ones are said apart. */
  readonly out: Dec;
  /** Whether any month taken has instalments; without, "in" is said to be none rather than 0 (the plans may not reach). */
  readonly instalments: boolean;
}

/** The months from `lo` to `hi` (both included, clamped to the chart), each series added up exactly; null for none. */
export function sumInOut(months: readonly InOutMonth[], lo: number, hi: number): InOutSum | null {
  const taken = months.slice(Math.max(0, lo), Math.min(months.length - 1, hi) + 1);
  const first = taken[0];
  const last = taken.at(-1);
  if (!first || !last) return null;
  const add = (pick: (m: InOutMonth) => Dec) => taken.reduce((sum, m) => sum.plus(pick(m)), parseDecimal("0"));
  const invoiced = add((m) => m.invoiced);
  const planned = add((m) => m.planned);
  const approved = add((m) => m.approved);
  const waiting = add((m) => m.waiting);
  const held = add((m) => m.held);
  return {
    from: first.month,
    to: last.month,
    count: taken.length,
    invoiced,
    planned,
    overdue: add((m) => m.overdue),
    approved,
    waiting,
    held,
    in: invoiced.plus(planned),
    out: approved.plus(waiting),
    instalments: taken.some((m) => !(m.invoiced.isZero() && m.planned.isZero())),
  };
}

/** The sentence: the months said as the language says a span, what comes in and goes out, and what is held, apart from
 * what goes out; its amounts short, in the unit of its largest (headlineAmount), the exact ones in the readout. */
export function inOutSays(t: DesktopUi, lang: Lang, sum: InOutSum): string {
  const c = t.keyFigures.inOut;
  const largest = [sum.in, sum.overdue, sum.out, sum.held].reduce((a, b) => (b.abs().gt(a.abs()) ? b : a));
  const kr = (d: Dec) => headlineAmount(lang, d, largest);
  // It leads the sentence: a capital, as Danish months are written small.
  const months = formatMonthSpan(lang, sum.from, sum.to);
  const period = months.charAt(0).toUpperCase() + months.slice(1);
  const held = sum.held.isZero() ? "" : fill(c.saysHeld, { held: kr(sum.held) });
  if (!sum.instalments) return fill(c.saysNone, { period, out: kr(sum.out) }) + held;
  if (!sum.overdue.isZero()) return fill(c.saysOverdue, { period, in: kr(sum.in), overdue: kr(sum.overdue), out: kr(sum.out) }) + held;
  return fill(c.says, { period, in: kr(sum.in), out: kr(sum.out) }) + held;
}
