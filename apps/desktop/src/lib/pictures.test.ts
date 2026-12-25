import { describe, expect, it } from "vitest";
import type { Bridge } from "./forecast.ts";
import type { CostLine, Figure, Finances, PlanMonth, ProjectRow, SheetValue } from "./ipc.ts";
import { arc, margin, monthPoints, percentOf, roundUnder } from "./pictures.ts";
import { gaugeTop, initials, lastSpan, moves, perProject, worstLine } from "./tile-sums.ts";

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
        // Each line a cost type of its own: so each is one of its own.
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
    expect(m).toEqual({ now: "15.0", sold: "20.0", moved: "-5.0" });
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

describe("the last small tile", () => {
  it("fills its row of four", () => {
    expect([1, 2, 3, 4, 5, 6].map((n) => lastSpan(n, false))).toEqual([4, 3, 2, 1, 4, 3]);
  });
  it("fills the two columns beside the months, then rows of four", () => {
    expect([1, 2, 3, 4, 5, 6, 7].map((n) => lastSpan(n, true))).toEqual([2, 2, 2, 1, 4, 3, 2]);
  });
});

describe("what a picture measures by", () => {
  it("has one end for every gauge, so the same DG is as long on each, and room for one past it", () => {
    expect(gaugeTop(13.3, 20.4)).toBe(30);
    expect(gaugeTop(4.1, null)).toBe(30);
    expect(gaugeTop(-6, 18)).toBe(30);
    expect(gaugeTop(22, 41.5)).toBe(50);
  });
  it("draws a share as long as it is, its round ends inside it", () => {
    const end = (stroke: number) => (stroke / (2 * Math.PI * (50 - stroke / 2))) * 100;
    for (const [percent, stroke] of [
      [95, 11],
      [30, 11],
      [72, 14],
    ] as const) {
      const a = arc(percent, stroke);
      // From the first round end's edge to the last's.
      expect(a.round).toBe(true);
      expect(a.length + end(stroke)).toBeCloseTo(percent, 6);
      expect(a.start - end(stroke) / 2).toBeCloseTo(0, 6);
    }
  });
  it("cuts one too short for round ends straight, and closes a whole one", () => {
    expect(arc(3, 11)).toEqual({ length: 3, start: 0, round: false });
    expect(arc(4, 11).length).toBeLessThan(1);
    expect(arc(100, 11)).toEqual({ length: 100, start: 0, round: false });
    expect(arc(0, 11).length).toBe(0);
  });
  it("measures by one round amount, near the top and under it", () => {
    expect(roundUnder(7_175_500)).toBe(5_000_000);
    expect(roundUnder(1_700_000)).toBe(1_000_000);
    expect(roundUnder(2_300_000)).toBe(2_000_000);
    expect(roundUnder(0)).toBeNull();
  });
});

describe("whose an amount is", () => {
  it("adds up each project's, the largest first, and leaves out what is nothing or below it", () => {
    expect(
      perProject([
        ["036", 10],
        ["038", 40],
        ["036", 5],
        ["041", 0],
        ["044", -3],
      ]),
    ).toEqual([
      ["038", 40],
      ["036", 15],
    ]);
    expect(perProject([])).toEqual([]);
  });
});

describe("what moves the DB, in a few columns", () => {
  const b = (start: string, end: string, ...steps: string[]): Bridge => ({
    start,
    end,
    steps: steps.map((amount, group) => ({ kind: "type", amount, group, lines: [], more: null })),
  });
  const said = (m: ReturnType<typeof moves>) => m?.steps.map((s) => [s.step?.kind === "type" ? s.step.group : "rest", s.by]);

  it("each step hangs from where the one before it ended, and what is shown adds up", () => {
    const m = moves(b("384400", "250100", "-20400", "-52400", "-61500"));
    expect(m).toMatchObject({ start: 384_000, end: 250_000, unit: 1000 });
    expect(m?.steps[0]).toMatchObject({ from: 384_000, to: 364_000 });
    expect(m?.steps.reduce((n, s) => n + s.by, m.start)).toBe(m?.end);
  });

  it("past the most columns, the smallest are one, last", () => {
    const m = moves(b("500000", "300000", "-10000", "-90000", "-20000", "-50000", "-30000"));
    expect(said(m)).toEqual([
      [1, -90_000],
      [3, -50_000],
      [4, -30_000],
      ["rest", -30_000],
    ]);
  });

  it("a step under half a thousand is no column, and a small job is in kroner", () => {
    expect(said(moves(b("500000", "449800", "-50000", "-200")))).toEqual([[0, -50_000]]);
    expect(moves(b("4000", "3500", "-500"))).toMatchObject({ unit: 1, end: 3500, steps: [{ by: -500 }] });
  });

  it("down to a loss, and up", () => {
    expect(moves(b("20000", "-15000", "-35000"))).toMatchObject({ end: -15_000, steps: [{ from: 20_000, to: -15_000 }] });
    expect(said(moves(b("100000", "130000", "30000")))).toEqual([[0, 30_000]]);
  });

  it("nothing where nothing that can be seen has moved it", () => {
    expect(moves(b("411000", "410000", "-1000"))).toBeNull();
    expect(moves(b("0", "0", "-10", "10"))).not.toBeNull();
  });
});
