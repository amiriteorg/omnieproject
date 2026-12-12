import { Dec } from "./decimal.ts";
import { type Figure, known, unknown } from "./figure.ts";
import { assertCompatible, type Money, subtract } from "./money.ts";

const HUNDRED = new Dec(100);

// DB (dækningsbidrag, contribution margin) = revenue − direct costs (plan §2.2).
export function contributionMargin(revenue: Money, cost: Money): Money {
  return subtract(revenue, cost);
}

// DG (dækningsgrad, contribution ratio) in percent = DB / revenue × 100 (plan §2.2).
// Undefined for zero revenue. Negative revenue stays undefined until finance agrees a policy.
export function contributionRatio(margin: Money, revenue: Money): Figure<Dec> {
  assertCompatible(margin, revenue);
  if (revenue.amount.isZero()) return unknown("zero-revenue");
  if (revenue.amount.isNegative()) return unknown("negative-revenue");
  return known(margin.amount.div(revenue.amount).times(HUNDRED));
}
