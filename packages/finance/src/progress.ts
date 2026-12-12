import { Dec } from "./decimal.ts";
import { type Figure, known, unknown } from "./figure.ts";
import { assertCompatible, isNegative, type Money, subtract } from "./money.ts";

const HUNDRED = new Dec(100);

// Cost progress = actual cost / EAC × 100. This is cost progress, never physical completion
// (plan §2.2); the label must say so wherever it is shown. Undefined when EAC is zero or negative.
export function costProgress(actualCost: Money, eac: Money): Figure<Dec> {
  assertCompatible(actualCost, eac);
  if (eac.amount.isZero()) return unknown("zero-estimate");
  if (eac.amount.isNegative()) return unknown("negative-estimate");
  return known(actualCost.amount.div(eac.amount).times(HUNDRED));
}

export interface Uninvoiced {
  readonly amount: Money;
  readonly overbilled: boolean;
}

// Uninvoiced approved contract = approved contract − net invoiced. Negative means invoiced beyond
// the approved contract, which is flagged rather than shown as zero (plan §2.2).
export function uninvoicedContract(approvedRevenue: Money, netInvoiced: Money): Uninvoiced {
  const amount = subtract(approvedRevenue, netInvoiced);
  return { amount, overbilled: isNegative(amount) };
}
