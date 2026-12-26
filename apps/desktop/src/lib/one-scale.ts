import { type Dec, parseDecimal } from "@omnie/finance";
import type { Figure } from "./ipc.ts";

// What a project is sold for, what is spent and what is invoiced, on one scale (components/one-scale.tsx): the longest of
// them is the whole width, so each is read beside the others. In whole kroner, each rounded before the differences are
// taken, so that what is shown adds up. Null where a figure is missing or there is no such picture to draw (nothing sold,
// a budget over the sale, a figure under nothing): the boxes with the figures say what there is to say (FIN-011).

export interface OneScale {
  readonly sold: Dec;
  readonly budget: Dec;
  readonly db: Dec;
  readonly spent: Dec;
  /** What is left of the budget; under nothing where it is overspent. */
  readonly left: Dec;
  readonly invoiced: Dec;
  /** What is still to be invoiced; under nothing where more is invoiced than sold. */
  readonly toInvoice: Dec;
  /** Where each ends, in percent of the longest. */
  readonly at: { readonly sold: number; readonly budget: number; readonly spent: number; readonly invoiced: number };
}

export function oneScale(soldFor: Figure, costBudget: Figure, costToDate: Figure, billed: Figure): OneScale | null {
  if (soldFor.state !== "known" || costBudget.state !== "known" || costToDate.state !== "known" || billed.state !== "known") return null;
  const krone = (amount: string) => parseDecimal(amount).toDecimalPlaces(0);
  const [sold, budget, spent, invoiced] = [krone(soldFor.amount), krone(costBudget.amount), krone(costToDate.amount), krone(billed.amount)];
  if (!sold.gt(0) || budget.isNegative() || spent.isNegative() || invoiced.isNegative() || budget.gt(sold)) return null;
  const longest = [spent, invoiced].reduce((a, b) => (b.gt(a) ? b : a), sold);
  const at = (d: Dec) => Number(d.dividedBy(longest).times(100).toFixed(3));
  return {
    sold,
    budget,
    db: sold.minus(budget),
    spent,
    left: budget.minus(spent),
    invoiced,
    toInvoice: sold.minus(invoiced),
    at: { sold: at(sold), budget: at(budget), spent: at(spent), invoiced: at(invoiced) },
  };
}
