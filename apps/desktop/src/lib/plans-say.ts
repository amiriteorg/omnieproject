import { type Dec, type PaymentMilestone, parseDecimal } from "@omnie/finance";
import { type DesktopUi, fill, type Lang } from "@omnie/localization";
import { headlineMoney } from "./finances.ts";
import { overdueOn } from "./payment-plan-record.ts";

// Betalingsplaner's one sentence (DESIGN.md, The Answer First Rule): what is left to invoice over the plans, and how much
// of it should have been invoiced by now. The key figures under it are the same sums, exact.

/** The amount of the instalments overdue to invoice on `today`, as Næste rate tells them. */
export const overdueSum = (milestones: readonly PaymentMilestone[], today: string): Dec =>
  milestones.filter((m) => overdueOn(m, today)).reduce<Dec>((sum, m) => sum.plus(parseDecimal(m.amount)), parseDecimal("0"));

/** The sentence, short, in the unit of the larger amount (headlineMoney), so for kroner only: null in another currency,
 * and where deductions leave less than nothing to invoice, which the key figures say to the øre. The overdue is said as a
 * part of what is left, so only where it is one. `plans`: how many plans it is of, where projects without one have more to
 * invoice. */
export function plansSay(t: DesktopUi, lang: Lang, left: Dec, overdue: Dec, currency: string, plans: number | null = null): string | null {
  if (currency !== "DKK" || left.isNegative()) return null;
  const w = t.paymentPlans.says;
  if (left.isZero()) return w.done;
  const kr = (d: Dec) => headlineMoney(lang, d, left);
  const of = plans === null ? "" : ` ${plans === 1 ? w.ofOne : fill(w.of, { count: plans })}`;
  const said =
    overdue.gt(0) && overdue.lte(left) ? fill(w.overdue, { left: kr(left), overdue: kr(overdue) }) : fill(w.left, { left: kr(left) });
  return `${said}${of}`;
}
