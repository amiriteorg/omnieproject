import { describe, expect, it } from "vitest";
import type { CostLine, Figure, Finances, PlanMonth, ProjectRow, SheetValue } from "./ipc.ts";
import { fall, initials, margin, monthPoints, percentOf, worstLine } from "./pictures.ts";

// Invented lines only.

const a = (amount: string): SheetValue => ({ state: "amount", amount });
const blank: SheetValue = { state: "blank" };
const error: SheetValue = { state: "error" };
const known = (amount: string): Figure => ({ state: "known", amount, source: "budgetark" });
const missing: Figure = { state: "missing", reason: "incomplete" };

const line = (name: string, budget: number, toDate: number): CostLine => ({
  number: null,
  name,
  labour: false,
  figures: { budget: a(String(budget)), toDate: a(String(toDate)), left: a(String(budget - toDate)) },
});

/** A project sold at `revenue` with an original cost budget, and its lines. */
function project(revenue: string | null, original: string | null, lines: CostLine[]): ProjectRow {
  const sum = (of: "budget" | "toDate") =>
    lines.reduce((n, l) => n + Number(l.figures[of].state === "amount" ? l.figures[of].amount : 0), 0);
  return {
    key: "plan:1",
    number: "1",
    name: "Projekt 1",
    plan: {
      number: "1",
      name: "Projekt 1",
      file: "1.xlsx",
      revenue,
      costBudgetProject: original,
      unsigned: { count: 0, revenue: null },
      costToDate: null,
      needsAttention: false,
      problems: [],
      moreProblems: 0,
      finances: {
        // Each line a cost type of its own: the fall has a step for each.
        groups: lines.map((l) => ({ kind: "sheet", label: null, lines: [l], total: { budget: blank, toDate: blank, left: blank } })),
        total: { budget: a(String(sum("budget"))), toDate: a(String(sum("toDate"))), left: a(String(sum("budget") - sum("toDate"))) },
        moreLines: 0,
        beforeStart: { cost: blank, revenue: blank },
        months: [],
        moreMonths: 0,
        leftOut: false,
        monthProblem: false,
        unlabelledFigures: false,
      },
    },
    economic: null,
    revenue: missing,
    costBudget: missing,
    costToDate: missing,
    invoiced: missing,
    leftToInvoice: missing,
    budgetLeft: missing,
    status: "not-in-economic",
  } as unknown as ProjectRow;
}

describe("the DG's gauge", () => {
  it("says where it ends, where it was sold and how far it moved, below 0 where worse", () => {
    // Sold at 1000 with 800 of cost: 20,0. Glas ends at 350 against 300, so 850: 15,0.
    const m = margin(project("1000", "800", [line("Glas", 300, 350), line("Stål", 500, 100)]));
    expect(m).toEqual({ now: "15.0", sold: "20.0", moved: "-5.0", top: 25 });
  });
  it("says no move where there is none", () => {
    expect(margin(project("1000", "800", [line("Glas", 300, 100), line("Stål", 500, 100)])).moved).toBeNull();
  });
  it("is unknown, never 0, where the sale isn't known", () => {
    expect(margin(project(null, null, [line("Glas", 300, 350)]))).toMatchObject({ now: null, sold: null, moved: null });
  });
});

describe("the line furthest past its budget", () => {
  it("is the largest overrun, exactly", () => {
    const row = project("1000", "800", [line("Glas", 300, 310), line("Stål", 200, 251.5)]);
    expect(worstLine(row)).toEqual({ name: "Stål", over: "51.5", budget: 200, spent: 251.5 });
  });
  it("is nothing where no line is over", () => {
    expect(worstLine(project("1000", "800", [line("Glas", 300, 300)]))).toBeNull();
  });
});

describe("the DB's fall", () => {
  it("goes from the DB sold at to the one it ends at, each step from where the last ended", () => {
    const f = fall(project("1000", "800", [line("Glas", 300, 350), line("Stål", 500, 520)]));
    expect(f?.start).toBe("200");
    expect(f?.end).toBe("130");
    expect(f?.steps[0]?.from).toBe(200);
    expect(f?.steps.at(-1)?.to).toBe(130);
    f?.steps.slice(1).forEach((s, i) => {
      expect(s.from).toBe(f.steps[i]?.to);
    });
  });
  it("folds what there is no room for into one step, and still ends where the forecast does", () => {
    const lines = [line("A", 100, 150), line("B", 100, 140), line("C", 100, 130), line("D", 100, 120), line("E", 100, 110)];
    const all = fall(project("1000", "500", lines), 20);
    const few = fall(project("1000", "500", lines), 2);
    expect(few?.steps).toHaveLength(2);
    expect(few?.steps.at(-1)?.step).toBeNull();
    expect(few?.steps.at(-1)?.to).toBe(Number(few?.end));
    expect(few?.end).toBe(all?.end);
  });
});

describe("the months' lines", () => {
  const month = (m: string | null, cost: SheetValue, revenue: SheetValue, running: { cost: SheetValue; revenue: SheetValue }): PlanMonth =>
    ({ month: m, label: m ?? "?", figures: { cost, revenue }, running }) as PlanMonth;
  const of = (months: PlanMonth[], more: Partial<Finances> = {}) => ({ months, leftOut: false, monthProblem: false, ...more }) as Finances;
  const run = (cost: string, revenue: string) => ({ cost: a(cost), revenue: a(revenue) });

  it("adds up to the last month with a figure, never past the one we are in", () => {
    const months = [
      month("2026-10", a("10"), blank, { cost: a("10"), revenue: blank }),
      month("2026-11", a("5.5"), a("20"), run("15.5", "20")),
      month("2026-12", blank, blank, run("15.5", "20")),
      month("2027-01", a("9"), blank, run("24.5", "20")),
    ];
    expect(monthPoints(of(months), "2026-12")).toEqual([
      { month: "2026-10", spent: "10", invoiced: "0" },
      { month: "2026-11", spent: "15.5", invoiced: "20" },
    ]);
  });
  it("leaves out what is invoiced where a month of it can't be read, and everything where what is spent can't", () => {
    const one = month("2026-10", a("10"), a("5"), { cost: a("10"), revenue: error });
    expect(monthPoints(of([one]), "2026-12")).toEqual([{ month: "2026-10", spent: "10", invoiced: null }]);
    expect(monthPoints(of([month("2026-10", a("10"), a("5"), { cost: error, revenue: a("5") })]), "2026-12")).toEqual([]);
  });
  it("draws nothing for a sheet whose months can't be placed", () => {
    const one = month("2026-10", a("10"), blank, { cost: a("10"), revenue: blank });
    expect(monthPoints(of([one], { monthProblem: true }), "2026-12")).toEqual([]);
    expect(monthPoints(null, "2026-12")).toEqual([]);
  });
});

describe("shares and marks", () => {
  it("is a whole percent, over 100 too, and unknown where either is or there is no whole", () => {
    expect(percentOf(known("90"), known("100"))).toBe(90);
    expect(percentOf(known("103.4"), known("100"))).toBe(103);
    expect(percentOf(missing, known("100"))).toBeNull();
    expect(percentOf(known("1"), known("0"))).toBeNull();
  });
  it("takes a person's first and last initials", () => {
    expect([initials("Mads Kjær"), initials("Østen"), initials("Anna Maria af Holm"), initials("  ")]).toEqual(["MK", "Ø", "AH", ""]);
  });
});
