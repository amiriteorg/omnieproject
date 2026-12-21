import { type Dec, type PaymentMilestone, parseDecimal } from "@omnie/finance";
import { overdueOn } from "./payment-plan-record.ts";
import { monthAt, monthIndex } from "./timeline.ts";

// Betalingsplaner's Rater: every plan's instalments in the months they are dated, each invoiced, coming or overdue, and
// each month's instalments added up in the organization's currency. Read from the plans only (the second design review of
// 2026-12-21: the page had no picture of when its instalments fall).

export type RateState = "invoiced" | "coming" | "overdue";

/** Invoiced where an invoice covers it; else overdue where its date has passed, as Næste rate says it; else coming. */
export const rateState = (m: PaymentMilestone, today: string): RateState =>
  m.invoice !== null ? "invoiced" : overdueOn(m, today) ? "overdue" : "coming";

export interface RateMark {
  readonly id: string;
  readonly name: string;
  /** "YYYY-MM-DD". */
  readonly due: string;
  /** Its month, as `monthIndex` counts them. */
  readonly month: number;
  readonly amount: Dec;
  readonly state: RateState;
}

export interface RatePlan {
  readonly key: string;
  readonly currency: string;
  /** Its instalments dated within the months shown, by date (in the plan's order where two share one). */
  readonly marks: readonly RateMark[];
}

export interface RateMonth {
  readonly month: number;
  readonly invoiced: Dec;
  readonly overdue: Dec;
  readonly coming: Dec;
}

export interface Rates {
  readonly plans: readonly RatePlan[];
  /** The months shown, first and last: every dated instalment's, this month, and any room asked for after them. */
  readonly from: number;
  readonly to: number;
  /** This month. */
  readonly now: number;
  /** The instalments in the picture, by state. */
  readonly count: { readonly invoiced: number; readonly coming: number; readonly overdue: number };
  /** Instalments with no date, or one that can't be read: not in the picture. */
  readonly undated: number;
  /** Instalments dated more than `REACH` months from this month (a year mistyped, most likely): not in the picture. */
  readonly outside: number;
  /** Each month's instalments in the given currency added up by state, from `from` to `to`. */
  readonly months: readonly RateMonth[];
}

/** How far from this month an instalment is shown, either way, in months: a date years out is said, not drawn as years
 * of empty months. */
export const REACH = 24;

const ISO_DAY = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const ZERO = parseDecimal("0");

/** Months left empty after the last instalment where one can be moved, so there is somewhere later to carry it. */
export const ROOM = 3;

export interface RatesInput {
  readonly key: string;
  readonly currency: string;
  readonly milestones: readonly PaymentMilestone[];
}

/** An instalment's date carried to `month` (as `monthIndex` counts them): the same day of it, or its last where it is
 * shorter. In this month never a day that has passed: carrying an instalment must not make it overdue. */
export function dueIn(due: string, month: number, today: string): string {
  const name = monthAt(month);
  const last = new Date(Date.UTC(Number(name.slice(0, 4)), Number(name.slice(5, 7)), 0)).getUTCDate();
  const day = `${name}-${String(Math.min(Number(due.slice(8, 10)), last)).padStart(2, "0")}`;
  return name === today.slice(0, 7) && day < today ? today : day;
}

/** The plans with one instalment dated `due`: what the picture would be, nothing saved. */
export const withDue = <P extends RatesInput>(plans: readonly P[], key: string, id: string, due: string): P[] =>
  plans.map((p) => (p.key === key ? { ...p, milestones: p.milestones.map((m) => (m.id === id ? { ...m, due } : m)) } : p));

/** `plans`' instalments as the picture shows them, as of `today` ("YYYY-MM-DD"); the months' sums in `currency`. Null
 * where no instalment is dated within reach: then there is nothing to draw. `room`: months kept free after the last one;
 * `span`: months shown whatever the instalments are, so a picture being tried keeps its months still. */
export function ratesOf(
  plans: readonly RatesInput[],
  today: string,
  currency: string,
  { room = 0, span }: { readonly room?: number; readonly span?: { readonly from: number; readonly to: number } } = {},
): Rates | null {
  const now = monthIndex(today.slice(0, 7));
  if (now === null) return null;
  let undated = 0;
  let outside = 0;
  const count = { invoiced: 0, coming: 0, overdue: 0 };
  const shown = plans.map((plan) => {
    const marks: RateMark[] = [];
    for (const m of plan.milestones) {
      const month = m.due !== null && ISO_DAY.test(m.due) ? monthIndex(m.due.slice(0, 7)) : null;
      if (m.due === null || month === null) {
        undated += 1;
        continue;
      }
      if (Math.abs(month - now) > REACH) {
        outside += 1;
        continue;
      }
      const state = rateState(m, today);
      count[state] += 1;
      marks.push({ id: m.id, name: m.name, due: m.due, month, amount: parseDecimal(m.amount), state });
    }
    // Sorted by date; the sort is stable, so two on one day keep the plan's order.
    marks.sort((a, b) => (a.due < b.due ? -1 : a.due > b.due ? 1 : 0));
    return { key: plan.key, currency: plan.currency, marks };
  });
  const all = shown.flatMap((p) => p.marks);
  if (all.length === 0) return null;
  const last = Math.max(now, ...all.map((m) => m.month));
  const from = Math.min(now, span?.from ?? now, ...all.map((m) => m.month));
  const to = Math.max(last, span?.to ?? last, Math.min(last + room, now + REACH));
  const sums = Array.from({ length: to - from + 1 }, (_, i) => ({ month: from + i, invoiced: ZERO, overdue: ZERO, coming: ZERO }));
  for (const plan of shown) {
    if (plan.currency !== currency) continue;
    for (const m of plan.marks) {
      const at = sums[m.month - from];
      if (at) at[m.state] = at[m.state].plus(m.amount);
    }
  }
  return { plans: shown, from, to, now, count, undated, outside, months: sums };
}
