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
  const calculations = await records.list("calculation" satisfies RecordKind);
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
      },
    ];
  });
}
