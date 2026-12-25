import type { Figure, Portfolio, ProjectRow } from "./ipc.ts";

// What reading again brought: the projects whose figures, status or faults are no longer what was on the page.

const said = (f: Figure) => (f.state === "known" ? f.amount : f.reason);
const of = (r: ProjectRow) =>
  [r.name, r.status, r.economic?.sourceProjectId, r.plan?.file, r.plan?.problems.length]
    .concat([r.revenue, r.costBudget, r.costToDate, r.invoiced].map(said))
    .join("\u0000");

/** The names of the projects that changed, came or went between two reads, in the list's order. */
export function changedBetween(before: Portfolio, after: Portfolio): readonly string[] {
  const was = new Map(before.projects.map((r) => [r.key, r]));
  const is = new Set(after.projects.map((r) => r.key));
  const moved = after.projects.filter((r) => {
    const old = was.get(r.key);
    return !old || of(old) !== of(r);
  });
  return [...moved, ...before.projects.filter((r) => !is.has(r.key))].map((r) => r.name || r.number);
}
