import { budgetFigures, budgetFromCalculation, calculate, readCalculation, revisionOf } from "@omnie/finance";
import { describe, expect, it } from "vitest";
import { soldAs } from "./contribution.ts";
import { demoRecords } from "./demo/records.ts";
import type { Adjusted, EconomicRef, Figure, Plan, Portfolio, ProjectRow } from "./ipc.ts";
import { readOwnBudgets } from "./own-budgets.ts";
import { type OwnBudget, withOwnProjects } from "./own-projects.ts";

// Invented projects only.

const known = (amount: string, source: "budgetark" | "economic" = "budgetark"): Figure => ({ state: "known", amount, source });
const missing: Figure = { state: "missing", reason: "no-budgetark" };
const row = (number: string, more: Partial<ProjectRow> = {}): ProjectRow => ({
  key: `plan:${number}`,
  number,
  name: `Projekt ${number}`,
  plan: { number } as Plan,
  economic: null,
  revenue: known("1000"),
  costBudget: known("800"),
  costToDate: known("300"),
  invoiced: known("400"),
  leftToInvoice: known("600"),
  budgetLeft: known("500"),
  status: "on-track",
  ...more,
});
const inEconomic = (number: string, connection = "e-1"): ProjectRow =>
  row(number, {
    key: `economic:${connection}/${number}`,
    plan: null,
    economic: { number, connectionId: connection, sourceProjectId: number, closed: false } as EconomicRef,
    costBudget: missing,
    budgetLeft: missing,
    costToDate: known("900", "economic"),
    status: "no-budgetark",
  });
const portfolio = (projects: readonly ProjectRow[]) => ({ projects, totals: {} }) as unknown as Portfolio;
const budget = (number: string, more: Partial<OwnBudget> = {}): OwnBudget => ({
  number,
  name: "Skovvej 3",
  revenue: "2000.50",
  cost: "1500",
  ...more,
});

describe("a project budgeted in Omnie alone", () => {
  it("is among the projects, by number, with what its budget says and what isn't known said as such", () => {
    const p = withOwnProjects(portfolio([row("036"), row("050")]), [budget("048")]);
    expect(p.projects.map((r) => [r.key, r.number, r.name])).toEqual([
      ["plan:036", "036", "Projekt 036"],
      ["omnie:048", "048", "Skovvej 3"],
      ["plan:050", "050", "Projekt 050"],
    ]);
    const it = p.projects[1] as ProjectRow;
    expect(it.revenue).toEqual({ state: "known", amount: "2000.5", source: "budget" });
    expect(it.costBudget).toEqual({ state: "known", amount: "1500", source: "budget" });
    expect([it.costToDate, it.invoiced, it.budgetLeft, it.leftToInvoice].map((f) => f.state)).toEqual(Array(4).fill("missing"));
    expect(it.status).toBe("not-in-economic");
    expect(soldAs(it).db).toEqual({ state: "known", amount: "500.5", source: "calculated" });
    // The sums have what it is sold for; the budget's, only the projects with a cost to hold against it.
    expect(p.totals).toMatchObject({ projects: 3, revenue: { amount: "4000.5" }, revenueCounted: 3, budgetCounted: 2 });
    expect(p.totals.costBudget).toMatchObject({ amount: "1600" });
  });

  it("has what its payment plan has marked invoiced, until e-conomic says", () => {
    const marks = [
      { due: "2026-10-01", amount: "400.25" },
      { due: null, amount: "100" },
    ];
    const [own] = withOwnProjects(portfolio([]), [budget("048", { marks })]).projects;
    expect(own).toMatchObject({ invoiced: { state: "known", amount: "500.25", source: "plan" }, marks });
    expect(own?.leftToInvoice).toMatchObject({ state: "known", amount: "1500.25" });
    // Marked none yet is a known nothing; no plan at all isn't.
    expect(withOwnProjects(portfolio([]), [budget("048", { marks: [] })]).projects[0]?.invoiced).toMatchObject({ amount: "0" });
    expect(withOwnProjects(portfolio([]), [budget("048")]).projects[0]?.invoiced.state).toBe("missing");
    const billed = { ...inEconomic("48"), invoiced: known("700", "economic") };
    const [paired] = withOwnProjects(portfolio([billed]), [budget("048", { marks })]).projects;
    expect(paired?.invoiced).toEqual(known("700", "economic"));
    expect(paired).not.toHaveProperty("marks");
  });

  it("gives way to a Budgetark of its number, however that writes it", () => {
    const before = portfolio([row("48")]);
    expect(withOwnProjects(before, [budget("048")])).toBe(before);
    expect(withOwnProjects(before, [])).toBe(before);
  });

  it("is e-conomic's project of the number where there is one, its cost held against the budget", () => {
    const over = withOwnProjects(portfolio([inEconomic("48")]), [budget("048", { cost: "850" })]).projects;
    expect(over).toHaveLength(1);
    expect(over[0]).toMatchObject({ key: "economic:e-1/48", budgetLeft: { amount: "-50" }, status: "over-budget" });
    expect(withOwnProjects(portfolio([inEconomic("48")]), [budget("048")]).projects[0]?.status).toBe("on-track");
    // The number in two companies: it can't be told which is meant.
    expect(withOwnProjects(portfolio([inEconomic("48"), inEconomic("48", "e-2")]), [budget("048")]).projects).toHaveLength(3);
  });

  it("counts instead of the project's Budgetark once the office is done with that, and nothing of the sheet's is left", () => {
    const sheets = portfolio([row("036", { costToDate: known("300", "economic"), adjusted: {} as Adjusted }), row("050")]);
    const read = structuredClone(sheets);
    // By number, however either writes it; the sheet's until then.
    expect(withOwnProjects(sheets, [budget("036")])).toBe(sheets);
    const [it, other] = withOwnProjects(sheets, [budget("36")], ["036"]).projects;
    expect(other).toBe(sheets.projects[1]);
    // The same project under the same key, so what is ordered on it and its closes stay with it.
    expect(it).toMatchObject({ key: "plan:036", number: "036", name: "Projekt 036", plan: null, doneWith: { number: "036" } });
    expect(it).toMatchObject({ revenue: { amount: "2000.5", source: "budget" }, costBudget: { amount: "1500", source: "budget" } });
    // e-conomic's cost is held against it; what the sheet said is invoiced isn't known any more.
    expect(it).toMatchObject({ costToDate: { amount: "300" }, budgetLeft: { amount: "1200" }, invoiced: { state: "missing" } });
    expect(it?.adjusted).toBeUndefined();
    expect(sheets).toEqual(read);
  });

  it("leaves a project its Budgetark where Omnie has no budget to count by", () => {
    const sheets = portfolio([row("036"), row("050")]);
    expect(withOwnProjects(sheets, [], ["036"])).toBe(sheets);
    expect(withOwnProjects(sheets, [budget("048")], ["036"]).projects.map((p) => p.plan !== null)).toEqual([true, false, true]);
  });

  it("never adds an amount it doesn't have", () => {
    const [it] = withOwnProjects(portfolio([]), [budget("048", { revenue: "", cost: "" })]).projects;
    expect(it?.revenue).toEqual({ state: "missing", reason: "incomplete" });
    expect(it && soldAs(it).db.state).toBe("missing");
  });

  it("is read from the approved budgets of projects with no Budgetark, and named by what was sold", async () => {
    const records = demoRecords(() => new Date("2026-12-15T09:00:00Z"));
    const heads = await records.list("calculation");
    const sold = heads.ok ? heads.value.records.find((h) => h.state === "approved" && h.project === null) : undefined;
    const got = sold ? await records.get("calculation", sold.id) : null;
    const read = got?.ok ? readCalculation(got.value.body) : null;
    if (!sold || !read?.ok) throw new Error("no sold calculation");
    const made = budgetFromCalculation(read.calculation, calculate(read.calculation), { id: sold.id, version: sold.version }, "Rest");
    if (!made.ok) throw new Error(made.reason);
    expect(await readOwnBudgets(records, [])).toEqual([]);
    const draft = await records.create("budget", { title: "Budget", project: "060", body: made.budget, note: null });
    if (!draft.ok) throw new Error(draft.failure.code);
    const { id } = draft.value.record;
    expect(await readOwnBudgets(records, [])).toEqual([]);
    expect((await records.approve("budget", id, 1, "Overdraget")).ok).toBe(true);
    const mine = { number: "060", name: sold.title, revenue: made.budget.revenue, cost: budgetFigures(made.budget).cost.toFixed() };
    expect(await readOwnBudgets(records, [])).toEqual([mine]);
    // Revised, it is still what it was sold as, at what the revision says.
    const revision = { ...revisionOf(made.budget, { id, version: 1 }), revenue: "3000000", reason: "Tillæg 1" };
    const next = await records.create("budget", { title: "Budget", project: "060", body: revision, note: null });
    if (!next.ok) throw new Error(next.failure.code);
    expect((await records.approve("budget", next.value.record.id, 1, "Aftalt")).ok).toBe(true);
    expect(await readOwnBudgets(records, [])).toEqual([{ ...mine, revenue: "3000000" }]);
    expect(await readOwnBudgets(records, [row("60")])).toEqual([]);
    // With a Budgetark, but one the office is done with.
    expect(await readOwnBudgets(records, [row("60")], ["060"])).toEqual([{ ...mine, revenue: "3000000" }]);
  });
});
