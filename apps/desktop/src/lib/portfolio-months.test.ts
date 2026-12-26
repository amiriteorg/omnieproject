import { describe, expect, it } from "vitest";
import type { Finances, PlanMonth, ProjectRow, SheetValue } from "./ipc.ts";
import { decimal, onSpan, plus, portfolioMonths, untilNow, within, withoutMonths } from "./portfolio-months.ts";

const a = (x: string): SheetValue => ({ state: "amount", amount: x });
const blank: SheetValue = { state: "blank" };
const err: SheetValue = { state: "error" };
const missing = { state: "missing", reason: "incomplete" } as const;

function month(m: string | null, cost: SheetValue = blank, revenue: SheetValue = blank): PlanMonth {
  return { month: m, label: m ?? "Kolonne Q", figures: { cost, revenue }, running: { cost: blank, revenue: blank } };
}
function project(number: string, months: PlanMonth[] | null, extra: Partial<Finances> = {}): ProjectRow {
  const finances: Finances = {
    groups: [],
    total: { budget: blank, toDate: blank, left: blank },
    moreLines: 0,
    beforeStart: { cost: blank, revenue: blank },
    months: months ?? [],
    moreMonths: 0,
    leftOut: false,
    monthProblem: false,
    unlabelledFigures: false,
    ...extra,
  };
  return {
    key: `plan:${number}`,
    number,
    name: number,
    plan:
      months === null
        ? null
        : {
            number,
            name: number,
            file: `${number}.xlsx`,
            costToDate: null,
            needsAttention: false,
            problems: [],
            moreProblems: 0,
            finances,
          },
    economic: null,
    revenue: missing,
    costBudget: missing,
    costToDate: missing,
    invoiced: missing,
    leftToInvoice: missing,
    budgetLeft: missing,
    status: "not-in-economic",
  } as ProjectRow;
}

describe("what the summed months are without", () => {
  it("names the projects with a cost and no month for it, and not those with nothing spent", () => {
    const spent = (p: ProjectRow, amount: string): ProjectRow => ({ ...p, costToDate: { state: "known", amount, source: "economic" } });
    const all = portfolioMonths([
      project("036", [month("2026-01", a("10"))]),
      spent(project("052", null), "423300"),
      spent(project("053", null), "0"),
      project("054", null),
      spent(project("055", [month(null)]), "5"),
    ]);
    expect(all.leftOut.map((p) => p.number)).toEqual(["052", "053", "054", "055"]);
    expect(withoutMonths(all)).toEqual(["052", "055"]);
  });
});

describe("exact sums", () => {
  it("adds to the øre, as Rust writes amounts", () => {
    expect(plus(a("0.1"), a("0.2"))).toEqual(a("0.3"));
    expect(plus(a("9007199254740993"), a("1"))).toEqual(a("9007199254740994"));
    expect(plus(a("-5.5"), a("5.5"))).toEqual(a("0"));
    expect(plus(blank, blank)).toEqual(blank);
    expect(plus(blank, a("2"))).toEqual(a("2"));
    expect(plus(a("1"), err)).toEqual(err);
    expect(plus({ state: "too-large" }, a("1"))).toEqual({ state: "too-large" });
    expect(decimal(-1n)).toBe("-0.000000000001");
    expect(decimal(0n)).toBe("0");
  });
});

describe("portfolioMonths", () => {
  it("adds every project's months, with every month between the first and the last", () => {
    const p = portfolioMonths([
      project("1", [month("2026-01", a("100")), month("2026-02", a("50"), a("200"))]),
      project("2", [month("2026-02", a("25.5")), month("2026-04", blank, a("300"))]),
    ]);
    expect(p.projects).toBe(2);
    expect(p.finances.months.map((m) => [m.month, m.figures.cost, m.figures.revenue])).toEqual([
      ["2026-01", a("100"), blank],
      ["2026-02", a("75.5"), a("200")],
      ["2026-03", blank, blank],
      ["2026-04", blank, a("300")],
    ]);
    expect(p.finances.months.map((m) => m.running.cost)).toEqual([a("100"), a("175.5"), a("175.5"), a("175.5")]);
    expect(p.finances.months.at(-1)?.running.revenue).toEqual(a("500"));
  });

  // What one job spent before it started isn't spent before every job (the review of #32).
  it("dates each project's Før opstart in the month before its own first month", () => {
    const p = portfolioMonths([
      project("1", [month("2026-01", a("100"))]),
      project("2", [month("2026-06", a("10"))], { beforeStart: { cost: a("50000"), revenue: blank } }),
    ]);
    expect(p.finances.beforeStart).toEqual({ cost: blank, revenue: blank });
    const may = p.finances.months.find((m) => m.month === "2026-05");
    expect(may?.figures.cost).toEqual(a("50000"));
    expect(p.finances.months[0]?.running.cost).toEqual(a("100"));
    expect(p.beforeStart).toBe(1);
  });

  it("dates a January project's Før opstart in the December before, and a zero Før opstart nowhere", () => {
    const p = portfolioMonths([
      project("1", [month("2026-01", a("100"))], { beforeStart: { cost: a("40"), revenue: blank } }),
      project("2", [month("2026-03", a("1"))], { beforeStart: { cost: a("0"), revenue: blank } }),
    ]);
    expect(p.finances.months.map((m) => [m.month, m.figures.cost, m.running.cost])).toEqual([
      ["2025-12", a("40"), a("40")],
      ["2026-01", a("100"), a("140")],
      ["2026-02", blank, a("140")],
      ["2026-03", a("1"), a("141")],
    ]);
    expect(p.beforeStart).toBe(1);
  });

  it("makes the month before unknown, and every running total after it, when a Før opstart can't be read", () => {
    const p = portfolioMonths([project("1", [month("2026-02", a("100"))], { beforeStart: { cost: err, revenue: blank } })]);
    expect(p.finances.months.map((m) => [m.month, m.figures.cost, m.running.cost])).toEqual([
      ["2026-01", err, err],
      ["2026-02", a("100"), err],
    ]);
    expect(p.unreadable.map((r) => r.number)).toEqual(["1"]);
  });

  it("makes a month unknown when any project's cell in it can't be read, never a short sum, and names the project", () => {
    const p = portfolioMonths([project("1", [month("2026-01", a("100"))]), project("2", [month("2026-01", err)])]);
    expect(p.finances.months[0]?.figures.cost).toEqual(err);
    expect(p.finances.months[0]?.running.cost).toEqual(err);
    expect(p.unreadable.map((r) => r.number)).toEqual(["2"]);
  });

  it("leaves out, and counts, a sheet with more months than a Plan carries; skips the rest the timeline leaves out", () => {
    const p = portfolioMonths([
      project("1", [month("2026-01", a("1"))]),
      project("2", [month(null, a("5"))]),
      project("3", [month("2026-01", a("7"))], { moreMonths: 4 }),
      project("4", [month("2026-01", a("7"))], { leftOut: true }),
      project("5", [month("2026-01", a("7"))], { monthProblem: true }),
      project("8", [month("2026-01", a("7"))], { unlabelledFigures: true }),
      project("6", []),
      project("7", null),
    ]);
    expect([p.projects, p.tooLong, p.unlabelled]).toEqual([1, 1, 1]);
    expect(p.finances.months[0]?.figures.cost).toEqual(a("1"));
    // What is left out is named, so a sum short of what was invoiced says why (the audit of 2026-12-21, charts 1).
    expect(p.withoutSheet.map((r) => r.number)).toEqual(["7"]);
    expect(p.undated.map((r) => r.number)).toEqual(["2", "4", "5", "6"]);
  });

  it("is empty without projects to add", () => {
    expect(portfolioMonths([]).finances.months).toEqual([]);
  });

  it("ends at this month where the months after it have no figures yet", () => {
    // The audit of 2026-12-20: Nøgletal's months ran 11 empty months into the future.
    const p = portfolioMonths([
      project("1", [month("2026-10", a("5")), month("2026-11", a("5")), month("2026-12"), month("2027-01"), month("2027-02")]),
    ]).finances;
    expect(untilNow(p, "2026-12").months.map((m) => m.month)).toEqual(["2026-10", "2026-11", "2026-12"]);
    // A month to come with a figure is kept, and every month before it.
    const ahead = portfolioMonths([
      project("1", [month("2026-11", a("5")), month("2027-01"), month("2027-02", blank, a("9")), month("2027-03")]),
    ]).finances;
    expect(untilNow(ahead, "2026-12").months.map((m) => m.month)).toEqual(["2026-11", "2026-12", "2027-01", "2027-02"]);
    // An empty month up to this one is kept: nothing booked is something to see. An unknown figure is never dropped.
    const quiet = portfolioMonths([
      project("1", [month("2026-09", a("5")), month("2026-10"), month("2026-11"), month("2027-01", { state: "error" })]),
    ]).finances;
    expect(untilNow(quiet, "2026-11").months.map((m) => m.month)).toEqual(["2026-09", "2026-10", "2026-11", "2026-12", "2027-01"]);
  });

  it("crosses a year", () => {
    const p = portfolioMonths([project("1", [month("2026-11", a("1")), month("2027-02", a("1"))])]);
    expect(p.finances.months.map((m) => m.month)).toEqual(["2026-11", "2026-12", "2027-01", "2027-02"]);
  });

  it("adds 500 projects of 120 months quickly", () => {
    const many = Array.from({ length: 500 }, (_, i) =>
      project(
        String(i),
        Array.from({ length: 120 }, (_, j) =>
          month(`${2016 + (Math.floor((j + i) / 12) % 20)}-${String(((j + i) % 12) + 1).padStart(2, "0")}`, a("1234567.89")),
        ),
      ),
    );
    const started = performance.now();
    const p = portfolioMonths(many);
    expect(p.projects).toBe(500);
    expect(performance.now() - started).toBeLessThan(500);
  });
});

// The QA run of 2026-12-09: Tidslinje's two month axes began on different months.
describe("onSpan", () => {
  const months: PlanMonth[] = ["2026-11", "2026-12"].map((m, i) => ({
    month: m,
    label: m,
    figures: { cost: { state: "amount", amount: "10" }, revenue: { state: "blank" } },
    running: { cost: { state: "amount", amount: String(10 * (i + 1)) }, revenue: { state: "blank" } },
  }));
  const finances = { months } as unknown as Finances;
  const index = (m: string) => Number(m.slice(0, 4)) * 12 + Number(m.slice(5, 7)) - 1;

  it("lays the months on the timeline's span, blank before and after, the running totals carried on", () => {
    const laid = onSpan(finances, index("2026-09"), index("2027-01"));
    expect(laid.months.map((m) => m.month)).toEqual(["2026-09", "2026-10", "2026-11", "2026-12", "2027-01"]);
    expect(laid.months[0]?.figures.cost).toEqual({ state: "blank" });
    expect(laid.months[0]?.running.cost).toEqual({ state: "blank" });
    expect(laid.months[4]?.figures.cost).toEqual({ state: "blank" });
    expect(laid.months[4]?.running.cost).toEqual({ state: "amount", amount: "20" });
  });

  it("leaves months already on the span, or wider, as they are", () => {
    expect(onSpan(finances, index("2026-11"), index("2026-12")).months).toEqual(months);
    expect(onSpan(finances, index("2026-12"), index("2026-11")).months).toEqual(months);
  });
});

// Nøgletal's shared span (the audit of 2026-12-20, Charts 8): exactly its months, wider or narrower.
describe("within", () => {
  const months: PlanMonth[] = ["2026-10", "2026-11", "2026-12"].map((m, i) => ({
    month: m,
    label: m,
    figures: { cost: { state: "amount", amount: "10" }, revenue: { state: "blank" } },
    running: { cost: { state: "amount", amount: String(10 * (i + 1)) }, revenue: { state: "blank" } },
  }));
  const finances = { months } as unknown as Finances;

  it("lays the months on a wider span, as onSpan does", () => {
    expect(within(finances, "2026-09", "2027-01").months.map((m) => m.month)).toEqual([
      "2026-09",
      "2026-10",
      "2026-11",
      "2026-12",
      "2027-01",
    ]);
  });

  it("leaves off the months outside a narrower one, the running totals of those kept as they were", () => {
    const cut = within(finances, "2026-11", "2027-01");
    expect(cut.months.map((m) => [m.month, m.running.cost])).toEqual([
      ["2026-11", { state: "amount", amount: "20" }],
      ["2026-12", { state: "amount", amount: "30" }],
      ["2027-01", { state: "amount", amount: "30" }],
    ]);
  });

  it("a span after every month: blank months, each with the running totals reached before it", () => {
    const after = within(finances, "2027-02", "2027-03");
    expect(after.months.map((m) => [m.month, m.figures.cost, m.running.cost])).toEqual([
      ["2027-02", { state: "blank" }, { state: "amount", amount: "30" }],
      ["2027-03", { state: "blank" }, { state: "amount", amount: "30" }],
    ]);
  });
});

// The fifth review of #57: a project whose revenue is unknown because two Indtægter i alt rows disagree is said as that,
// not as a cell in its months that can't be read.
describe("portfolioMonths and two Indtægter i alt rows that disagree", () => {
  it("names the project apart from those with a cell that can't be read, and carries the reason to the months", () => {
    const disagreeing = project("1", [month("2026-03", a("10"), err)], { revenueTotalsDisagree: true });
    const p = portfolioMonths([disagreeing, project("2", [month("2026-03", a("5"), a("7"))])]);
    expect(p.unreadable).toEqual([]);
    expect(p.disagreeing.map((r) => r.number)).toEqual(["1"]);
    expect(p.finances.revenueTotalsDisagree).toBe(true);
    expect(p.finances.months[0]?.figures.cost).toEqual(a("15"));
  });

  it("is said as a cell that can't be read where the costs are unknown too, and the months' reason is the general one", () => {
    const both = project("1", [month("2026-03", err, err)], { revenueTotalsDisagree: true });
    const unreadable = project("2", [month("2026-03", a("1"), err)]);
    const p = portfolioMonths([both, unreadable]);
    expect(p.unreadable.map((r) => r.number)).toEqual(["1", "2"]);
    expect(p.finances.revenueTotalsDisagree).toBeFalsy();
  });

  // The review of #60: one project's totals disagree and another's revenue cell can't be read, in the same month. The
  // summed months mustn't give the two-totals reason alone, which would hide the other's unreadable cell.
  it("gives the general reason where another project's revenue can't be read either", () => {
    const disagreeing = project("1", [month("2026-03", a("10"), err)], { revenueTotalsDisagree: true });
    const unreadable = project("2", [month("2026-03", a("5"), err)]);
    const p = portfolioMonths([disagreeing, unreadable]);
    expect(p.disagreeing.map((r) => r.number)).toEqual(["1"]);
    expect(p.unreadable.map((r) => r.number)).toEqual(["2"]);
    expect(p.finances.revenueTotalsDisagree).toBeFalsy();
  });
});
