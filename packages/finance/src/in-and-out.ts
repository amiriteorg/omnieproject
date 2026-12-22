import type { Dec } from "./decimal.ts";
import { parseDecimal } from "./decimal.ts";
import type { PaymentMilestone } from "./payment-plan.ts";
import { approvedParts, type SubcontractInvoice } from "./subcontract.ts";

// Money in and out by month, and what is to invoice soon or is overdue: Nøgletal's Ind og ud and Til fakturering in the
// app, and the agents' in_and_out (module 10b) on the portal. From the payment plans' rows and the subcontractors'
// invoices alone, so both read the same records the same way.

const zero = () => parseDecimal("0");

/** A firm's invoices as the store keeps them: approved is the store's approval, the rest still to decide or held. */
export interface InvoicedFirm {
  readonly bills: readonly {
    readonly head: { readonly state: "draft" | "approved" };
    readonly body: Pick<SubcontractInvoice, "date" | "amount" | "approved" | "hold">;
  }[];
}

/** A month: what the payment plans invoice the customers, and what the subcontractors invoice, all excl. VAT. */
export interface InOutMonth {
  readonly month: string;
  /** The plans' rows dated that month that name an invoice. */
  readonly invoiced: Dec;
  /** And those that don't yet: still to invoice. */
  readonly planned: Dec;
  /** Of `planned`, what is dated before today: overdue to invoice. */
  readonly overdue: Dec;
  /** Subcontractors' invoices dated that month: what was approved of those decided, the amount of those still to
   * decide, and of those held, apart: a held invoice isn't approved until its hold is lifted, so it is neither (the
   * audit of 2026-12-21, charts 2: KF-118's 90.000 held was said as to decide). */
  readonly approved: Dec;
  readonly waiting: Dec;
  readonly held: Dec;
}

export interface InOut {
  /** Every month from the first with anything to the last, at most `max`: those around today kept. */
  readonly months: readonly InOutMonth[];
  /** Rows of the plans without a date: not in any month, said. */
  readonly undated: Dec;
  readonly undatedCount: number;
  /** Of `undated`, what is invoiced: the rest is still planned. */
  readonly undatedInvoiced: Dec;
  /** Months with anything left out of `months` before and after it. */
  readonly earlier: number;
  readonly later: number;
}

const monthOf = (date: string) => date.slice(0, 7);
const addMonths = (month: string, by: number) => {
  const [y, m] = month.split("-").map(Number) as [number, number];
  const i = y * 12 + (m - 1) + by;
  return `${String(Math.floor(i / 12)).padStart(4, "0")}-${String((i % 12) + 1).padStart(2, "0")}`;
};

/** Months "YYYY-MM" from `from` to `to`, both in it. */
export interface Span {
  readonly from: string;
  readonly to: string;
}

/** One span for Nøgletal's month charts, so a month sits in the same place in each (the audit of 2026-12-20, Charts 8):
 * from the earliest month any of them has to the latest, at most `max` months, the newest kept. Null where none has any. */
export function sharedSpan(spans: readonly (Span | null)[], max = 24): Span | null {
  const given = spans.filter((s): s is Span => s !== null);
  if (given.length === 0) return null;
  const to = given
    .map((s) => s.to)
    .sort()
    .at(-1) as string;
  const first = given.map((s) => s.from).sort()[0] as string;
  return { from: [first, addMonths(to, 1 - max)].sort()[1] as string, to };
}

/** The months a list starts and ends with, as a span; null where it has none. */
export const spanOf = (months: readonly { readonly month: string }[]): Span | null => {
  const first = months[0];
  const last = months.at(-1);
  return first && last ? { from: first.month, to: last.month } : null;
};

/** Money in and out month by month: by default from 11 months back to 12 ahead, cut to the months with anything; on
 * exactly `span`'s months where it is given (Nøgletal's shared span). */
export function inAndOut(
  plans: readonly { readonly milestones: readonly PaymentMilestone[] }[],
  firms: readonly InvoicedFirm[],
  today: string,
  back = 11,
  ahead = 12,
  span?: Span,
): InOut {
  const at = new Map<string, { invoiced: Dec; planned: Dec; overdue: Dec; approved: Dec; waiting: Dec; held: Dec }>();
  const month = (m: string) => {
    let got = at.get(m);
    if (!got) {
      got = { invoiced: zero(), planned: zero(), overdue: zero(), approved: zero(), waiting: zero(), held: zero() };
      at.set(m, got);
    }
    return got;
  };
  let undated = zero();
  let undatedInvoiced = zero();
  let undatedCount = 0;
  for (const plan of plans) {
    for (const row of plan.milestones) {
      const amount = parseDecimal(row.amount);
      if (row.due === null) {
        undated = undated.plus(amount);
        if (row.invoice !== null) undatedInvoiced = undatedInvoiced.plus(amount);
        undatedCount += 1;
        continue;
      }
      const m = month(monthOf(row.due));
      if (row.invoice !== null) m.invoiced = m.invoiced.plus(amount);
      else {
        m.planned = m.planned.plus(amount);
        if (row.due < today) m.overdue = m.overdue.plus(amount);
      }
    }
  }
  for (const firm of firms) {
    const decided = firm.bills.filter((b) => b.head.state === "approved");
    const parts = approvedParts(decided.map((b) => b.body));
    for (const bill of firm.bills) {
      const m = month(monthOf(bill.body.date));
      if (bill.head.state === "approved") m.approved = m.approved.plus(parts[decided.indexOf(bill)] ?? 0);
      else if (bill.body.hold !== "") m.held = m.held.plus(parseDecimal(bill.body.amount));
      else m.waiting = m.waiting.plus(parseDecimal(bill.body.amount));
    }
  }
  const all = [...at.keys()].sort();
  const first = all[0];
  const last = all.at(-1);
  if (first === undefined || last === undefined) return { months: [], undated, undatedCount, undatedInvoiced, earlier: 0, later: 0 };
  const now = monthOf(today);
  // The later of the first month and the window's start; the earlier of the last and its end ("YYYY-MM" sorts as dates).
  const from = span?.from ?? ([first, addMonths(now, -back)].sort()[1] as string);
  const to = span?.to ?? ([last, addMonths(now, ahead)].sort()[0] as string);
  const months: InOutMonth[] = [];
  for (let m = from; m <= to; m = addMonths(m, 1)) {
    const got = at.get(m);
    months.push({
      month: m,
      ...(got ?? { invoiced: zero(), planned: zero(), overdue: zero(), approved: zero(), waiting: zero(), held: zero() }),
    });
  }
  return {
    months,
    undated,
    undatedCount,
    undatedInvoiced,
    earlier: all.filter((m) => m < from).length,
    later: all.filter((m) => m > to).length,
  };
}

/** The plans' rows to invoice: due within `days` from today, and overdue (dated before today, no invoice yet). */
export interface ToInvoice {
  readonly soon: Dec;
  readonly soonCount: number;
  readonly overdue: Dec;
  readonly overdueCount: number;
  /** The oldest overdue row's date. */
  readonly oldest: string | null;
  /** Rows not invoiced and without a date: whether they fall in the 30 days, or are overdue, isn't known. */
  readonly undatedCount: number;
}

export function toInvoice(plans: readonly { readonly milestones: readonly PaymentMilestone[] }[], today: string, days = 30): ToInvoice {
  const until = new Date(Date.parse(`${today}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
  let soon = zero();
  let soonCount = 0;
  let overdue = zero();
  let overdueCount = 0;
  let oldest: string | null = null;
  let undatedCount = 0;
  for (const plan of plans) {
    for (const row of plan.milestones) {
      if (row.invoice !== null) continue;
      if (row.due === null) {
        undatedCount += 1;
        continue;
      }
      const amount = parseDecimal(row.amount);
      if (row.due < today) {
        overdue = overdue.plus(amount);
        overdueCount += 1;
        if (oldest === null || row.due < oldest) oldest = row.due;
      } else if (row.due <= until) {
        soon = soon.plus(amount);
        soonCount += 1;
      }
    }
  }
  return { soon, soonCount, overdue, overdueCount, oldest, undatedCount };
}
