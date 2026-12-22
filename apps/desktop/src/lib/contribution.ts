import type { Figure, Plan, ProjectRow } from "./ipc.ts";
import { decimal } from "./portfolio-months.ts";
import { scaled } from "./sort.ts";

// Dækningsbidrag (DB) on the original budget: what Budget PROJEKT says the job brings in less what it says it costs,
// both from that one column (its contract and signed changes less its cost categories, added up line by line in
// plans.rs), never revenue against a revised cost (whose regulations are forecast, not approved: FIN-007); and
// dækningsgrad (DG): DB as a share of that revenue (docs/MASTER_PLAN.md glossary). From the Budgetark's own figures,
// exactly (BigInt over 10⁻¹² units, never floating point); a missing figure makes it missing, never 0 (FIN-011).
// Shown on a project's page; worked out here, sent nowhere.

const known = (amount: string): Figure => ({ state: "known", amount, source: "budgetark" });
const incomplete: Figure = { state: "missing", reason: "incomplete" };

/** Budget PROJEKT's revenue and cost, as figures, for the panel's bar. */
export function originalBudget(plan: Plan | null): { readonly revenue: Figure; readonly cost: Figure } {
  if (!plan) return { revenue: { state: "missing", reason: "no-budgetark" }, cost: { state: "missing", reason: "no-budgetark" } };
  // Absent is as blank: a Plan from before these were sent has neither, and a page never breaks on that.
  return {
    revenue: plan.revenue == null ? incomplete : known(plan.revenue),
    cost: plan.costBudgetProject == null ? incomplete : known(plan.costBudgetProject),
  };
}

/** Indtægter − omkostninger, Budget PROJEKT. */
export function contribution(plan: Plan | null): Figure {
  if (!plan) return { state: "missing", reason: "no-budgetark" };
  if (plan.revenue == null || plan.costBudgetProject == null) return incomplete;
  const sold = scaled(plan.revenue);
  const cost = scaled(plan.costBudgetProject);
  if (sold === null || cost === null) return incomplete;
  return { state: "known", amount: decimal(sold - cost), source: "calculated" };
}

/** What a project was sold for and budgeted to cost, and its DB: its Budgetark's, or without one the budget approved in Omnie. */
export function soldAs(row: ProjectRow): { readonly revenue: Figure; readonly cost: Figure; readonly db: Figure } {
  if (row.plan || !row.budget) return { ...originalBudget(row.plan), db: contribution(row.plan) };
  const { revenue, cost } = row.budget;
  const sold = revenue.state === "known" ? scaled(revenue.amount) : null;
  const spent = cost.state === "known" ? scaled(cost.amount) : null;
  return {
    revenue,
    cost,
    db: sold === null || spent === null ? incomplete : { state: "known", amount: decimal(sold - spent), source: "calculated" },
  };
}

/** DG in percent to one decimal ("18.3", "-4.0"), rounded half away from zero; null where it has no meaning: DB
 * unknown, or nothing (or less than nothing) sold. */
export function contributionRatio(db: Figure, revenue: Figure): string | null {
  if (db.state !== "known" || revenue.state !== "known") return null;
  const margin = scaled(db.amount);
  const sold = scaled(revenue.amount);
  if (margin === null || sold === null || sold <= 0n) return null;
  // In tenths of a percent: margin × 1000 / sold, rounded half away from zero.
  const n = margin * 1000n;
  const q = n / sold;
  const r = n % sold;
  const tenths = 2n * (r < 0n ? -r : r) >= sold ? q + (n < 0n ? -1n : 1n) : q;
  const abs = tenths < 0n ? -tenths : tenths;
  return `${tenths < 0n ? "-" : ""}${abs / 10n}.${abs % 10n}`;
}
