import { describe, expect, it } from "vitest";
import type { Portfolio, ProjectRow } from "./ipc.ts";
import { unconnected } from "./unconnected.ts";

const row = (status: ProjectRow["status"], left: string | null): ProjectRow =>
  ({
    status,
    budgetLeft: left === null ? { state: "missing", reason: "not-provided" } : { state: "known", amount: left, source: "calculated" },
  }) as ProjectRow;
const of = (liveProblem: Portfolio["liveProblem"], projects: readonly ProjectRow[]) =>
  unconnected({ liveProblem, projects } as unknown as Portfolio).projects.map((p) => p.status);

describe("projects of a firm without e-conomic", () => {
  const rows = [row("not-in-economic", null), row("not-in-economic", "500"), row("over-budget", "-1"), row("needs-attention", "5")];
  it("aren't missing from it: within budget where the spending is known, else a budget alone", () => {
    expect(of("not-connected", rows)).toEqual(["budget-only", "on-track", "over-budget", "needs-attention"]);
  });
  it("are as they were where it is connected, or couldn't be read", () => {
    for (const problem of [null, "unreadable"] as const) expect(of(problem, rows)).toEqual(rows.map((r) => r.status));
  });
});
