import { type Dec, type PaymentMilestone, parseDecimal } from "@omnie/finance";
import { type DesktopUi, fill, formatDate, type Lang } from "@omnie/localization";
import { invoicePassed } from "./commitments.ts";
import { headlineMoney } from "./finances.ts";
import type { Commitment, ProjectRow } from "./ipc.ts";
import { inEconomic, type KeptPlan } from "./payment-plan-record.ts";
import { type Decision, decisions, type FirmRow } from "./subcontracts.ts";

// I dag: what needs the person now, across the modules, each done where it stands. What there is to invoice and to approve
// is found here, from the same records and by the same rules as in their own places.

/** Instalments due within this many days are shown ahead of their day. */
export const SOON = 7;

export interface ToInvoice {
  /** The plan's record and the instalment, as one key. */
  readonly key: string;
  readonly plan: KeptPlan;
  readonly milestone: PaymentMilestone & { readonly due: string };
  readonly amount: Dec;
  /** Days until it is due: below 0 where that has passed. */
  readonly days: number;
  /** e-conomic has invoiced it already: its number is all that is missing. */
  readonly booked: boolean;
}

const dayOf = (iso: string) => Date.parse(`${iso}T00:00:00Z`) / 86_400_000;

/** The instalments to invoice now or within `SOON` days, as of `today`: those whose day has come first, the largest of
 * them on top, then the rest by date. `done`: instalments marked invoiced here a moment ago, which keep their place while
 * they can be taken back. `economic`: what e-conomic has invoiced on a project, where that is known. */
export function toInvoiceNow(
  kept: readonly KeptPlan[],
  today: string,
  done: ReadonlySet<string> = new Set(),
  economic: (project: string | null) => string | null = () => null,
): ToInvoice[] {
  const now = dayOf(today);
  return kept
    .flatMap((plan) => {
      const booked = inEconomic(plan.plan, economic(plan.head.project));
      return plan.plan.milestones.flatMap((m): ToInvoice[] => {
        const key = `${plan.head.id}/${m.id}`;
        if (m.due === null || (m.invoice !== null && !done.has(key))) return [];
        const days = dayOf(m.due) - now;
        const amount = parseDecimal(m.amount);
        // A date that can't be read, and a row of 0, are the plan's to put right, not something to invoice.
        return Number.isFinite(days) && days <= SOON && !amount.isZero()
          ? [{ key, plan, milestone: { ...m, due: m.due }, amount, days, booked: booked.has(m.id) }]
          : [];
      });
    })
    .sort((a, b) => {
      const [late, other] = [a.days <= 0, b.days <= 0];
      if (late !== other) return late ? -1 : 1;
      return late ? b.amount.cmp(a.amount) || a.days - b.days : a.days - b.days || b.amount.cmp(a.amount);
    });
}

/** The subcontractors' invoices waiting for a decision, those due first on top; not those held. */
export const toDecideNow = (rows: readonly FirmRow[]): Decision[] => decisions(rows).filter((d) => d.figures.state !== "held");

/** An order whose invoice was expected in a month that has passed: booked by now, it is counted twice until it is taken out. */
export interface OrderDue {
  readonly project: Pick<ProjectRow, "key" | "number" | "name">;
  readonly order: Commitment & { readonly month: string };
}

/** The orders to ask about, the longest overdue first; a project's own commitments unread, it has none here. */
export function ordersDue(projects: readonly ProjectRow[], now: Date): OrderDue[] {
  return projects
    .flatMap((project) => {
      const orders = project.commitments && !("unknown" in project.commitments) ? project.commitments : [];
      return orders.flatMap((c) => (c.month !== null && invoicePassed(c.month, now) ? [{ project, order: { ...c, month: c.month } }] : []));
    })
    .sort(byMonth);
}
export const byMonth = (a: OrderDue, b: OrderDue): number =>
  a.order.month.localeCompare(b.order.month) || a.order.id.localeCompare(b.order.id);

export interface TodaySums {
  /** What can be invoiced now, in kroner, and how many instalments that is, any currency. */
  readonly due: Dec;
  readonly dueCount: number;
  /** The first instalment still to come, where none is due. */
  readonly next: string | null;
  /** The subcontractors' invoices to approve, and the quotes and budgets. */
  readonly decide: number;
  readonly approve?: number;
  readonly follow: number;
}

/** The sentence: what it is worth to act today, and what waits; else that nothing does. */
export function todaySays(t: DesktopUi, lang: Lang, s: TodaySums): string {
  const y = t.today.says;
  const sum = headlineMoney(lang, s.due, s.due);
  const others = s.approve ?? 0;
  const count = s.decide + others;
  const words = others > 0 ? { one: y.approveOne, more: y.approve } : { one: y.decideOne, more: y.decide };
  const decide = count === 1 ? words.one : fill(words.more, { count });
  if (s.dueCount > 0) {
    // Instalments in another currency alone: said by how many, as their sum isn't kroner.
    const send = s.due.isZero() ? (s.dueCount === 1 ? y.sendOne : fill(y.send, { count: s.dueCount })) : fill(y.invoice, { sum });
    return count > 0 ? fill(y.both, { invoice: send, decide }) : send;
  }
  if (count > 0) return decide;
  if (s.follow > 0) return s.follow === 1 ? y.followOne : fill(y.follow, { count: s.follow });
  return s.next === null ? y.nothing : fill(y.next, { date: formatDate(lang, s.next) });
}
