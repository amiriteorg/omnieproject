import { type Dec, parseDecimal } from "@omnie/finance";
import { budgetChains, changeOrdersBeside, type KeptBudget, readyForBudget } from "./budget.ts";
import type { KeptChangeOrder } from "./change-order.ts";
import { numberKey } from "./commitments.ts";
import type { ProjectRow } from "./ipc.ts";
import { type KeptPlan, revenueOf, type SoldCalculation } from "./payment-plan-record.ts";
import type { Sale } from "./quotes.ts";
import { mayApprove, mayWrite, type RecordHead } from "./records.ts";

// The job handed on, from one person to the next: a quote the customer said yes to waits for its approval, a sold job for
// its budget, a budget for its approval, and a signed change order for the budget and the payment plan to take it in. Each is
// done by another role than the one before it, so I dag says it to who does it next (the walk through a job, 2026-12-28:
// with a won quote waiting, management's I dag said everything was decided). By the same rules as in the places themselves.

export type Handover =
  /** Won, and not approved yet: nothing can be made from it until it is. */
  | { readonly kind: "approve-quote"; readonly sale: Sale }
  /** A budget, or a revision of the one in force, kept and not approved. */
  | {
      readonly kind: "approve-budget";
      readonly budget: KeptBudget /** What the job was sold as, where it is known. */;
      readonly title: string;
    }
  /** Sold, with no budget. `price` where the calculation has one, in kroner. */
  | { readonly kind: "make-budget"; readonly sold: RecordHead; readonly price: Dec | null }
  /** Signed change orders the budget in force doesn't take in, and what they cost. */
  | { readonly kind: "orders-in-budget"; readonly project: string; readonly orders: readonly KeptChangeOrder[]; readonly cost: Dec }
  /** Signed change orders with no instalment in the project's payment plan, and what they are sold for. */
  | { readonly kind: "orders-in-plan"; readonly plan: KeptPlan; readonly orders: readonly KeptChangeOrder[]; readonly price: Dec };

export interface HandoverRecords {
  readonly sales: readonly Sale[];
  readonly budgets: readonly KeptBudget[];
  readonly calculations: readonly RecordHead[];
  readonly changeOrders: readonly KeptChangeOrder[];
  readonly plans: readonly KeptPlan[];
  readonly sold: readonly SoldCalculation[];
}

const total = (amounts: readonly Dec[]): Dec => amounts.reduce((a, b) => a.plus(b), parseDecimal("0"));

/** What waits for this role, in the order a job goes: approvals first. A project whose Budgetark counts has its budget
 * there, so none is asked for here. */
export function handovers(r: HandoverRecords, role: string | null, projects: readonly Pick<ProjectRow, "number" | "plan">[]): Handover[] {
  const found: Handover[] = [];
  if (mayApprove(role, "calculation")) {
    for (const sale of r.sales) if (sale.toApprove) found.push({ kind: "approve-quote", sale });
  }
  const chains = [...budgetChains(r.budgets).values()];
  const soldAs = (chain: (typeof chains)[number]) => {
    const { basis } = (chain.approved[0] ?? chain.drafts[0])?.budget ?? {};
    return r.calculations.find((c) => basis?.kind === "calculation" && c.id === basis.id)?.title ?? "";
  };
  // One made from a budget that isn't in force any more can't be approved: it is Budgetter's to say.
  if (mayApprove(role, "budget"))
    for (const chain of chains)
      for (const d of chain.drafts) if (!d.stale) found.push({ kind: "approve-budget", budget: d, title: soldAs(chain) });
  const inSheet = new Set(projects.flatMap((p) => (p.plan ? [numberKey(p.number)] : [])));
  const hasSheet = (project: string | null) => project !== null && inSheet.has(numberKey(project));
  if (mayWrite(role, "budget")) {
    for (const sold of readyForBudget(r.calculations, r.budgets)) {
      const it = r.sold.find((s) => s.head.id === sold.id);
      const project = sold.project ?? it?.head.project ?? null;
      if (!hasSheet(project))
        found.push({ kind: "make-budget", sold: { ...sold, project }, price: it?.currency === "DKK" ? it.price : null });
    }
    for (const { project, current, drafts } of chains) {
      if (!current || hasSheet(project)) continue;
      // Taken in by a revision begun already: that one waits for its approval, not for the change order.
      const begun = new Set(drafts.filter((d) => !d.stale).flatMap((d) => (d.budget.changeOrders ?? []).map((x) => x.id)));
      const orders = changeOrdersBeside(project, r.changeOrders, current.budget).waiting.filter((k) => !begun.has(k.head.id));
      if (orders.length > 0) found.push({ kind: "orders-in-budget", project, orders, cost: total(orders.map((k) => k.figures.cost)) });
    }
  }
  if (mayWrite(role, "payment-plan"))
    for (const plan of r.plans) {
      const named = new Set(plan.plan.milestones.map((m) => m.changeOrder));
      // One the customer pays nothing for has nothing to invoice.
      const orders = r.changeOrders.filter(
        (k) =>
          k.head.state === "approved" &&
          k.head.project === plan.head.project &&
          k.order.currency === plan.plan.currency &&
          !named.has(k.head.id) &&
          !parseDecimal(revenueOf(k)).isZero(),
      );
      if (orders.length > 0)
        found.push({ kind: "orders-in-plan", plan, orders, price: total(orders.map((k) => parseDecimal(revenueOf(k)))) });
    }
  return found;
}

/** Whether it is a decision, for Godkend; the rest is work to do. */
export const isApproval = (h: Handover): h is Extract<Handover, { kind: "approve-quote" | "approve-budget" }> =>
  h.kind === "approve-quote" || h.kind === "approve-budget";
