import { numberKey } from "./commitments.ts";
import type { Figure, Plan, PlanMark, Portfolio, ProjectRow, Status, Totals } from "./ipc.ts";
import { decimal } from "./portfolio-months.ts";
import { scaled } from "./sort.ts";

// A project budgeted in Omnie and nowhere else yet: sold and approved here, with no Budgetark (the audit of 2026-12-22: it was
// in Budgetter alone, not among the projects, and no one could be put on it). It is a project from its budget's approval on,
// with what that budget says; a Budgetark of its number takes over the day there is one, until the office says it is done with
// it (the owner's decision of 2026-12-26). Worked out in the webview, over the portfolio as it is read, and never written to it.

/** A project's budget in force in Omnie, as far as a project's row needs it. */
export interface OwnBudget {
  readonly number: string;
  readonly name: string;
  readonly revenue: string;
  readonly cost: string;
  /** The instalments its payment plan has marked invoiced; left out where it has no plan. */
  readonly marks?: readonly PlanMark[];
  /** The months its payment plan has instalments in, each once; left out where none has a date. */
  readonly instalmentMonths?: readonly string[];
}

/** The projects whose Budgetark counts, by number: all that have one, but those the office is done with theirs (`done`). */
export function listedNumbers(projects: readonly ProjectRow[], done: readonly string[] = []): ReadonlySet<string> {
  const left = new Set(done.map(numberKey));
  return new Set(projects.map((p) => (p.plan ? numberKey(p.number) : "")).filter((n) => n !== "" && !left.has(n)));
}

const own = (amount: string): Figure =>
  scaled(amount) === null || amount === ""
    ? { state: "missing", reason: "incomplete" }
    : { state: "known", amount: decimal(scaled(amount) ?? 0n), source: "budget" };

function less(a: Figure, b: Figure): Figure {
  const from = a.state === "known" ? scaled(a.amount) : null;
  const take = b.state === "known" ? scaled(b.amount) : null;
  return from === null || take === null
    ? { state: "missing", reason: "incomplete" }
    : { state: "known", amount: decimal(from - take), source: "calculated" };
}

/** What overview.rs says of a project with a budget: closed where it has ended, over it, then whether e-conomic has it. */
function statusOf(row: Omit<ProjectRow, "status">): Status {
  if (row.economic?.closed) return "closed";
  if (row.budgetLeft.state === "known" && row.budgetLeft.amount.startsWith("-")) return "over-budget";
  return row.economic ? "on-track" : "not-in-economic";
}

const markedFigure = (marks: readonly PlanMark[]): Figure => ({
  state: "known",
  amount: decimal(marks.reduce((sum, m) => sum + (scaled(m.amount) ?? 0n), 0n)),
  source: "plan",
});

const NONE: Figure = { state: "missing", reason: "not-provided" };

/** Without its Budgetark: what is left of the row is e-conomic's, and the sheet beside it, to go back to. */
function withoutSheet(row: ProjectRow, sheet: Plan): ProjectRow {
  const economics = (f: Figure): Figure => (f.state === "known" && f.source !== "economic" ? NONE : f);
  // Read as it came, before any edit made in Omnie of the sheet's lines (lib/adjust.ts): those wait with it.
  const { adjusted: _, ...rest } = row;
  return { ...rest, plan: null, doneWith: sheet, costToDate: economics(row.costToDate), invoiced: economics(row.invoiced) };
}

function rowOf(it: OwnBudget, economic: ProjectRow | undefined): ProjectRow {
  const revenue = own(it.revenue);
  const costBudget = own(it.cost);
  const costToDate = economic?.costToDate ?? NONE;
  // e-conomic's where it says; else what the plan in Omnie has marked invoiced, so a firm without e-conomic sees it too.
  const marks = economic?.invoiced.state === "known" ? undefined : it.marks;
  const invoiced: Figure = marks ? markedFigure(marks) : (economic?.invoiced ?? NONE);
  const row = {
    ...(economic ?? { key: `omnie:${it.number}`, number: it.number, name: it.name, plan: null, economic: null }),
    revenue,
    costBudget,
    costToDate,
    invoiced,
    leftToInvoice: less(revenue, invoiced),
    budgetLeft: less(costBudget, costToDate),
    budget: { revenue, cost: costBudget },
    ...(marks ? { marks } : {}),
    ...(it.instalmentMonths ? { instalmentMonths: it.instalmentMonths } : {}),
  };
  // e-conomic not read this time says so still.
  return { ...row, status: economic?.status === "economic-not-read" ? economic.status : statusOf(row) };
}

/** overview.rs's sums, over the rows as they are now. */
function totalsOf(rows: readonly ProjectRow[]): Totals {
  const sum = (figures: readonly Figure[]) => {
    const amounts = figures.flatMap((f) => {
      const u = f.state === "known" ? scaled(f.amount) : null;
      return u === null ? [] : [u];
    });
    const figure: Figure =
      amounts.length === 0 ? NONE : { state: "known", amount: decimal(amounts.reduce((a, b) => a + b, 0n)), source: "calculated" };
    return { figure, count: amounts.length };
  };
  const both = rows.filter((r) => r.costToDate.state === "known" && r.costBudget.state === "known");
  const revenue = sum(rows.map((r) => r.revenue));
  const invoiced = sum(rows.map((r) => r.invoiced));
  const costToDate = sum(both.map((r) => r.costToDate)).figure;
  const costBudget = sum(both.map((r) => r.costBudget)).figure;
  return {
    projects: rows.length,
    revenue: revenue.figure,
    revenueCounted: revenue.count,
    invoiced: invoiced.figure,
    invoicedCounted: invoiced.count,
    costToDate,
    costBudget,
    budgetLeft: less(costBudget, costToDate),
    budgetCounted: both.length,
  };
}

/** The portfolio with the projects budgeted in Omnie alone among the others, each once; one e-conomic has by the same number is
 * that row, held against the budget, and so is one whose Budgetark the office is done with (`done`). One of those with no
 * budget to count by keeps its Budgetark. The portfolio itself where there is none. */
export function withOwnProjects(portfolio: Portfolio, budgets: readonly OwnBudget[], done: readonly string[] = []): Portfolio {
  const listed = listedNumbers(portfolio.projects, done);
  const mine = budgets.filter((b) => !listed.has(numberKey(b.number)));
  if (mine.length === 0) return portfolio;
  const counts = new Set(mine.map((b) => numberKey(b.number)));
  const projects = portfolio.projects.map((p) => (p.plan && counts.has(numberKey(p.number)) ? withoutSheet(p, p.plan) : p));
  for (const it of mine) {
    const same = projects.flatMap((p, i) => (p.plan === null && numberKey(p.number) === numberKey(it.number) ? [i] : []));
    const at = same.length === 1 ? same[0] : undefined;
    // Two e-conomic companies with the number: which is meant can't be told, so it stands by itself.
    if (at === undefined) projects.push(rowOf(it, undefined));
    else projects[at] = rowOf(it, projects[at]);
  }
  projects.sort((a, b) => a.number.localeCompare(b.number, "da", { numeric: true }));
  return { ...portfolio, projects, totals: totalsOf(projects) };
}
