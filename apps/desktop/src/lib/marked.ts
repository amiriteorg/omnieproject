import { type Dec, type PaymentMilestone, parseDecimal } from "@omnie/finance";
import { planOf } from "./payment-plan-record.ts";
import type { Records } from "./records.ts";
import type { StadeRow } from "./stade-record.ts";

// An instalment marked invoiced in Omnie is in no other figure until its invoice is booked: Stade goes by the Budgetark or
// e-conomic (ADR-0002). Said beside theirs, so what is sent already isn't planned and sent once more (the audit of
// 2026-12-26). No figure is changed by it.

/** What each project's payment plan has marked invoiced, excl. VAT. Empty where the plans can't be read. */
export async function readMarked(records: Records, project?: string): Promise<ReadonlyMap<string, Dec>> {
  const heads = await records.list("payment-plan", project);
  if (!heads.ok) return new Map();
  const bodies = await Promise.all(heads.value.records.map((h) => records.get("payment-plan", h.id)));
  const marked = new Map<string, Dec>();
  for (const got of bodies) {
    const read = got.ok ? planOf(got.value.body) : null;
    if (!got.ok || !read || got.value.head.project === null || read.plan.currency !== "DKK") continue;
    marked.set(got.value.head.project, read.figures.invoiced);
  }
  return marked;
}

/** What plans read already have marked invoiced, by project; a plan in another currency is left out. */
export function markedIn(
  plans: readonly { readonly project: string | null; readonly currency: string; readonly milestones: readonly PaymentMilestone[] }[],
): ReadonlyMap<string, Dec> {
  const marked = new Map<string, Dec>();
  for (const p of plans)
    if (p.project !== null && p.currency === "DKK")
      marked.set(
        p.project,
        p.milestones.filter((m) => m.invoice !== null).reduce<Dec>((sum, m) => sum.plus(parseDecimal(m.amount)), parseDecimal("0")),
      );
  return marked;
}

/** How much of what is marked invoiced isn't in the month's figure yet; null where none of it is missing, or the figure isn't
 * known. */
export function notBooked(marked: Dec | undefined, row: StadeRow | null | undefined): Dec | null {
  if (!marked || !row?.invoiced) return null;
  const missing = marked.minus(row.invoiced.amount);
  return missing.gt(parseDecimal("1")) ? missing : null;
}
