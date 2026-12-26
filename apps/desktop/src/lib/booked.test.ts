import { describe, expect, it } from "vitest";
import { askedFor, besideLines, bookedRow, pairKey, readTypes, withBooked } from "./booked.ts";
import { bySheet } from "./by-sheet.ts";
import { snapshot } from "./close-make.ts";
import { worsened } from "./closes.ts";
import { company, economicProject, portfolio } from "./demo/portfolio.ts";
import { bridge, forecastOf } from "./forecast.ts";
import type { CostFigures, CostLine, EconomicCostLine, Plan, Portfolio, ProjectRow } from "./ipc.ts";

const NOW = new Date("2026-12-15T10:00:00+01:00");
const demo = portfolio(company(NOW), new Map(), NOW);

const kr = (n: number) => ({ state: "amount" as const, amount: String(n) });
const figures = (budget: number, toDate: number): CostFigures => ({ budget: kr(budget), toDate: kr(toDate), left: kr(budget - toDate) });
const line = (number: string | null, name: string, budget: number, toDate: number, labour = false): CostLine => ({
  number,
  name,
  labour,
  figures: figures(budget, toDate),
});
const type = (number: string | null, name: string, amount: string): EconomicCostLine => ({ number, name, amount }) as EconomicCostLine;

const some = demo.projects.find((p) => p.plan && p.economic) as ProjectRow & { plan: Plan };
/** Steel 1.000 of which the sheet has 100 spent, glass 500 of 200: sold for 2.000. */
function project(booked: string, lines = [line("2", "Stål", 1000, 100), line("5", "Glas", 500, 200)]): ProjectRow {
  const add = (of: (f: CostFigures) => { state: string; amount?: string }) =>
    lines.reduce((n, l) => n + Number((of(l.figures) as { amount?: string }).amount ?? 0), 0);
  const total = figures(
    add((f) => f.budget),
    add((f) => f.toDate),
  );
  const { adjusted: _, commitments: __, ...row } = some;
  return {
    ...row,
    costToDate: { state: "known", amount: booked, source: "economic" },
    plan: {
      ...some.plan,
      revenue: "2000",
      costBudgetProject: "1500",
      costToDate: String(add((f) => f.toDate)),
      finances: {
        ...some.plan.finances,
        leftOut: false,
        moreLines: 0,
        groups: [{ kind: "sheet", label: "Materialer", lines, total }],
        total,
      },
    },
  };
}
const spentOf = (row: ProjectRow) =>
  row.plan?.finances.groups.flatMap((g) => g.lines.map((l) => (l.figures.toDate.state === "amount" ? l.figures.toDate.amount : null)));
const NONE = new Map<string, string>();

describe("a project's lines with e-conomic's booked costs on them", () => {
  it("have what e-conomic has booked, and what is left of the budget worked out again", () => {
    const got = bookedRow(project("1500"), [type("2", "Stål", "1200"), type("5", "Glas", "300")], NONE);
    expect(spentOf(got)).toEqual(["1200", "300"]);
    expect(got.plan?.finances.groups[0]?.lines[0]?.figures.left).toEqual({ state: "amount", amount: "-200" });
    expect(got.plan?.finances.total.toDate).toEqual({ state: "amount", amount: "1500" });
    expect(got.plan?.finances.unplaced).toBeNull();
    // Steel is 200 past its budget, which the sheet didn't know.
    expect(forecastOf(got).cost).toMatchObject({ amount: "1700" });
    expect(forecastOf(project("1500")).cost).toMatchObject({ amount: "1500" });
  });

  it("a line nothing is booked on has nothing spent, whatever the sheet says", () => {
    expect(spentOf(bookedRow(project("1200"), [type("2", "Stål", "1200")], NONE))).toEqual(["1200", "0"]);
  });

  it("go where the office put the cost type, before its number", () => {
    const row = project("1000");
    expect(spentOf(bookedRow(row, [type("77", "Varekøb", "1000")], new Map([["77", "5"]])))).toEqual(["0", "1000"]);
    expect(spentOf(bookedRow(row, [type("2", "Varekøb", "1000")], new Map([["2", "5"]])))).toEqual(["0", "1000"]);
  });

  it("what is on no line is said beside them, and added to the expected cost in full", () => {
    const got = bookedRow(project("1000"), [type("2", "Stål", "950"), type("99", "Diverse", "50")], NONE);
    expect(got.plan?.finances.unplaced).toBe("50");
    expect(got.plan?.finances.total.toDate).toEqual({ state: "amount", amount: "950" });
    expect(got.plan && besideLines(got.plan.finances)).toMatchObject({
      row: { toDate: { amount: "50" }, left: { amount: "-50" } },
      total: { toDate: { amount: "1000" }, left: { amount: "500" } },
    });
    expect(forecastOf(got).cost).toMatchObject({ amount: "1550" });
    // The bridge has it as e-conomic's, and still adds up.
    expect(bridge(got.plan, got.costToDate)?.steps).toContainEqual({ kind: "economic", amount: "-50" });
  });

  it("a credit on no line takes nothing off the expected cost", () => {
    const got = bookedRow(project("950"), [type("2", "Stål", "1000"), type("99", "Kredit", "-50")], NONE);
    expect(got.plan?.finances.unplaced).toBe("-50");
    expect(forecastOf(got).cost).toMatchObject({ amount: "1500" });
  });

  it("stay the sheet's where more than a tenth is on no line, or the total isn't the list's", () => {
    const row = project("1000");
    expect(bookedRow(row, [type("2", "Stål", "899"), type("99", "Diverse", "101")], NONE)).toBe(row);
    expect(bookedRow(row, [type("2", "Stål", "900"), type("99", "Diverse", "100")], NONE)).not.toBe(row);
    expect(bookedRow(row, [type("2", "Stål", "998")], NONE)).toBe(row);
    expect(bookedRow(row, [type("2", "Stål", "999.50")], NONE)).not.toBe(row);
    expect(bookedRow(row, [type("2", "Stål", "not a number")], NONE)).toBe(row);
    expect(
      bookedRow({ ...row, costToDate: { state: "known", amount: "1000", source: "budget" } }, [type("2", "Stål", "1000")], NONE),
    ).toMatchObject({
      plan: row.plan,
    });
  });

  it("keep the sheet's own beside them, which is all a close is made from and held against", () => {
    const row = project("1500");
    const got = bookedRow(row, [type("2", "Stål", "1200"), type("5", "Glas", "300")], NONE);
    expect(bySheet(got).plan).toBe(row.plan);
    expect(bySheet(row)).toBe(row);
    expect(snapshot(got)).toEqual(snapshot(row));
    expect(JSON.stringify(snapshot(got))).not.toContain("1200");
    expect(worsened({ ...snapshot(row), economic: null } as never, got)).toBeNull();
  });
});

describe("the list's projects", () => {
  it("are asked for where the two don't agree and the connection gives the costs, the open ones first", () => {
    const asked = askedFor(demo);
    expect(asked.length).toBeGreaterThan(2);
    expect(asked.every((p) => p.plan !== null && p.economic !== null)).toBe(true);
    const closed = asked.map((p) => p.economic?.closed === true);
    expect(closed).toEqual([...closed].sort((a, b) => Number(a) - Number(b)));
    const without: Portfolio = { ...demo, connections: demo.connections.map((c) => ({ ...c, canReadCosts: false })) };
    expect(askedFor(without)).toEqual([]);
  });

  it("are read three at a time, and one that can't be read is left as it is", async () => {
    let now = 0;
    let most = 0;
    const asked = askedFor(demo);
    const failing = asked[0]?.key;
    const types = await readTypes(asked, async (key) => {
      now += 1;
      most = Math.max(most, now);
      await new Promise((r) => setTimeout(r, 1));
      now -= 1;
      if (key === failing) throw "economic-not-read";
      const row = asked.find((p) => p.key === key) as ProjectRow;
      return economicProject(row, "2026-12-15", NOW);
    });
    expect(most).toBe(3);
    expect(types.size).toBe(asked.length - 1);
    const got = withBooked(demo, types, NONE);
    const at = (data: Portfolio, key: string | undefined) => data.projects.find((p) => p.key === key);
    expect(at(got, failing)).toBe(at(demo, failing));
    expect(got.projects.filter((p) => p.sheetPlan).length).toBeGreaterThan(0);
  });

  it("a project paired anew isn't given what was read of the one before", () => {
    const row = askedFor(demo)[0] as ProjectRow;
    const types = new Map([[pairKey(row), economicProject(row, "2026-12-15", NOW).lines ?? []]]);
    const anew = { ...row, economic: row.economic && { ...row.economic, sourceProjectId: "another" } };
    expect(withBooked({ ...demo, projects: [anew] }, types, NONE).projects[0]).toBe(anew);
  });
});
