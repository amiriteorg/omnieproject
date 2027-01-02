import { budgetFromCalculation, calculate } from "@omnie/finance";
import { budgetChains, readBudgets } from "./budget.ts";
import { calculationOf, linesByText } from "./calculation.ts";
import { numberKey } from "./commitments.ts";
import type { ProjectRow } from "./ipc.ts";
import type { OwnBudget, OwnStep, Sold } from "./kalkyle.ts";
import type { Records } from "./records.ts";

// What a project was sold on, for Kalkyle's first column where the Budgetark leaves Budget SALG empty: the calculation its
// budget in Omnie was made from, or the one approved for it; else the workbook's own offer (Tilbud), which gives its price
// and cost but no lines. And the project's budget in Omnie, for one without a Budgetark.

/** The offer in the project's workbook; null where there is none, or it says neither price nor cost. */
export function soldOffer(row: ProjectRow): Sold | null {
  const offer = row.plan?.offer;
  if (!offer) return null;
  const cost = offer.calculation?.cost ?? { state: "blank" };
  if (offer.exclVat.state !== "amount" && cost.state !== "amount") return null;
  return { from: "offer", revenue: offer.exclVat, cost, lines: new Map() };
}

export interface FromRecords {
  readonly sold: Sold | null;
  readonly budget: OwnBudget | null;
}

/** Read from the organization's records; null where they can't be. */
export async function soldFromRecords(records: Records, project: string): Promise<FromRecords | null> {
  const read = await readBudgets(records, project);
  if (read.state === "failed") return null;
  const chain = budgetChains(read.kept).get(project);
  const first = chain?.approved[0];
  const step = (b: NonNullable<typeof first>["budget"]): OwnStep => ({ revenue: b.revenue, lines: b.lines });
  const budget = first && chain.current ? { original: step(first.budget), current: step(chain.current.budget) } : null;
  // One calculation only: with two approved and no budget made from either, which one it was sold on isn't known.
  const approved = read.calculations.filter((c) => c.state === "approved");
  const id = first?.budget.basis.kind === "calculation" ? first.budget.basis.id : approved.length === 1 ? approved[0]?.id : undefined;
  const numbers = first?.budget.lines.map((l) => l.number) ?? [];
  return { sold: id === undefined ? null : await soldCalculation(records, id, numbers), budget };
}

/** `numbers`: the lines of the budget made from it. One priced without budget lines has a line for each of its descriptions there,
 * unless it was made before they were (one line of everything). */
async function soldCalculation(records: Records, id: string, numbers: readonly string[]): Promise<Sold | null> {
  const got = await records.get("calculation", id);
  const read = got.ok ? calculationOf(got.value.body) : null;
  if (!got.ok || !read) return null;
  const lined = linesByText(read.calculation);
  const sold = lined.budgetLines.some((l) => numbers.includes(l.number)) ? lined : read.calculation;
  const made = budgetFromCalculation(sold, calculate(sold), { id, version: got.value.head.version }, "");
  const { price, cost } = read.figures;
  return {
    from: "calculation",
    revenue: price.known ? { state: "amount", amount: price.value.toDecimalPlaces(2).toFixed() } : { state: "blank" },
    cost: { state: "amount", amount: cost.toDecimalPlaces(2).toFixed() },
    lines: new Map(made.ok ? made.budget.lines.map((l) => [numberKey(l.number), l.cost]) : []),
  };
}
