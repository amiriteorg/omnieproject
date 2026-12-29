import { readPaymentPlan } from "@omnie/finance";
import { approvedChains } from "./budget.ts";
import { numberKey } from "./commitments.ts";
import type { ProjectRow } from "./ipc.ts";
import { listedNumbers, type OwnBudget } from "./own-projects.ts";
import type { RecordKind, Records } from "./records.ts";

// Reading the budgets lib/own-projects.ts makes projects of, apart from it: the first screen has no use for the budget's reader,
// nor for them until there is one.
export { withOwnProjects } from "./own-projects.ts";

/** The kroner the portfolio is in: a budget in another currency gives its project, never an amount to add to the others'. */
const CURRENCY = "DKK";

type FromPlan = Pick<OwnBudget, "marks" | "instalmentMonths">;

/** What the payment plans of `projects` say, by number: the instalments marked invoiced, in kroner, and the months they all fall
 * in. One that can't be read is left out. */
async function readPlans(records: Records, projects: { has(number: string): boolean }): Promise<ReadonlyMap<string, FromPlan>> {
  const heads = await records.list("payment-plan" satisfies RecordKind);
  const mine = heads.ok ? heads.value.records.filter((h) => h.project !== null && projects.has(h.project)) : [];
  const plans = new Map<string, FromPlan>();
  for (const got of await Promise.all(mine.map((h) => records.get("payment-plan", h.id)))) {
    const read = got.ok ? readPaymentPlan(got.value.body) : null;
    if (!got.ok || !read?.ok || got.value.head.project === null || read.plan.currency !== CURRENCY) continue;
    const { milestones } = read.plan;
    const months = [...new Set(milestones.flatMap((m) => (m.due === null ? [] : [m.due.slice(0, 7)])))].sort();
    plans.set(got.value.head.project, {
      marks: milestones.flatMap((m) => (m.invoice === null ? [] : [{ due: m.due, amount: m.amount }])),
      ...(months.length > 0 ? { instalmentMonths: months } : {}),
    });
  }
  return plans;
}

/** The approved budgets of the projects no Budgetark counts for, by number: those without one, and those the office is done with
 * theirs (`done`). Null where the records can't be read: then the list is as
 * it was. Only those projects' budgets are read whole. */
export async function readOwnBudgets(
  records: Records,
  projects: readonly ProjectRow[],
  done: readonly string[] = [],
): Promise<readonly OwnBudget[] | null> {
  const listed = listedNumbers(projects, done);
  const chains = await approvedChains(records, (project) => !listed.has(numberKey(project)));
  if (chains === null) return null;
  if (chains.size === 0) return [];
  // The calculation it was sold as names it; its budget's own title is its number again.
  const [calculations, plans] = await Promise.all([records.list("calculation" satisfies RecordKind), readPlans(records, chains)]);
  const titles = new Map(calculations.ok ? calculations.value.records.map((c) => [c.id, c.title]) : []);
  return [...chains].flatMap(([number, { approved, current }]) => {
    if (!current) return [];
    const { budget, figures } = current;
    const basis = approved[0]?.budget.basis;
    const inKroner = budget.currency === CURRENCY;
    return [
      {
        number,
        name: basis?.kind === "calculation" ? (titles.get(basis.id) ?? "") : "",
        revenue: inKroner ? budget.revenue : "",
        cost: inKroner ? figures.cost.toFixed() : "",
        ...plans.get(number),
      },
    ];
  });
}
