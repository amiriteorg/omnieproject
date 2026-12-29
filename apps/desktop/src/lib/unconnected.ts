import type { Portfolio, ProjectRow, Status } from "./ipc.ts";

// A firm that hasn't connected e-conomic isn't missing anything: "not in e-conomic" on each of its projects would be a fault
// said sixty times. There a project within its budget is on track where its Budgetark says what is spent, and one with a
// budget and no spending known says that it is only the budget. Over budget and what needs attention stand as they are.

const statusOf = (row: ProjectRow): Status =>
  row.status !== "not-in-economic" ? row.status : row.budgetLeft.state === "known" ? "on-track" : "budget-only";

/** The portfolio as it is; its projects' statuses put right where the organization has no e-conomic connection. */
export function unconnected(portfolio: Portfolio): Portfolio {
  if (portfolio.liveProblem !== "not-connected") return portfolio;
  return { ...portfolio, projects: portfolio.projects.map((row) => ({ ...row, status: statusOf(row) })) };
}
