import { describe, expect, it } from "vitest";
import { cashFlow } from "./cashflow.ts";
import { forecast } from "./forecast.ts";
import type { CostFigures, CrewAssignment, CrewPlan, Figure, Plan, ProjectRow, SheetValue, Status } from "./ipc.ts";

// Invented projects and crew only.

const k = (amount: string): Figure => ({ state: "known", amount, source: "calculated" });
const missing: Figure = { state: "missing", reason: "not-read" };

const amount = (a: string): SheetValue => ({ state: "amount", amount: a });
// Sums in millionths, so a fraction of an øre adds up as the sheet's own total does.
const cents = (a: string) => Math.round(Number(a) * 1_000_000);
const fromCents = (c: number) => String(c / 1_000_000);
const figures = (budget: string, spent: string): CostFigures => ({
  budget: amount(budget),
  toDate: amount(spent),
  left: amount(fromCents(cents(budget) - cents(spent))),
});

/** A Budgetark of cost lines, each [budget, spent], its total row their sum. */
function sheet(lines: readonly (readonly [string, string])[]): Plan {
  const sum = (i: 0 | 1) => fromCents(lines.reduce((n, l) => n + cents(l[i]), 0));
  return {
    number: "1",
    name: "Projekt",
    file: "1.xlsx",
    revenue: null,
    costBudgetProject: null,
    unsigned: { count: 0, revenue: null },
    costToDate: null,
    needsAttention: false,
    problems: [],
    moreProblems: 0,
    finances: {
      groups: [
        {
          kind: "sheet",
          label: null,
          lines: lines.map(([b, s], i) => ({ number: null, name: `L${i}`, labour: false, figures: figures(b, s) })),
          total: figures(sum(0), sum(1)),
        },
      ],
      total: figures(sum(0), sum(1)),
      moreLines: 0,
      beforeStart: { cost: { state: "blank" }, revenue: { state: "blank" } },
      months: [],
      moreMonths: 0,
      leftOut: false,
      monthProblem: false,
      unlabelledFigures: false,
    },
  };
}

/** A project with `left` still to invoice, and still to spend what its forecast says: by default one cost line with
 * `toSpend` as its budget and nothing spent yet; or the lines given, spent as they say. */
function row(
  number: string,
  left: Figure,
  toSpend: Figure,
  status: Status = "on-track",
  lines: readonly (readonly [string, string])[] | null = null,
): ProjectRow {
  const plan = toSpend.state === "known" ? sheet(lines ?? [[toSpend.amount, "0"]]) : null;
  const spent = plan ? (plan.finances.total.toDate.state === "amount" ? plan.finances.total.toDate.amount : "0") : null;
  return {
    key: `plan:${number}`,
    number,
    name: `Projekt ${number}`,
    plan,
    economic: null,
    revenue: missing,
    costBudget: missing,
    costToDate: spent === null ? missing : { state: "known", amount: spent, source: "budgetark" },
    invoiced: missing,
    leftToInvoice: left,
    budgetLeft: missing,
    status,
  };
}

let id = 0;
function on(project: string, from: string, weeks: number, person = "p1"): CrewAssignment {
  id++;
  return { id: `a${id}`, person, project, projectName: `Projekt ${project}`, from, weeks };
}

const plan = (...assignments: CrewAssignment[]): CrewPlan => ({ people: [{ id: "p1", name: "Anna", role: "Tømrer" }], assignments });

const THIS = "2026-12-14";

/** A project paired the way the review of #80 asked about: one cost line [budget, spent on the sheet], and its cost to
 * date as its key figure says it (the sheet's, e-conomic's or missing). */
function paired(budget: string, sheetSpent: string, keyFigure: Figure | null, plan = true): ProjectRow {
  const base = row("1", k("0"), k(budget), "on-track", [[budget, sheetSpent]]);
  return { ...base, plan: plan ? base.plan : null, costToDate: keyFigure ?? missing };
}
const economic = (amount: string): Figure => ({ state: "known", amount, source: "economic" });
const fromSheet = (amount: string): Figure => ({ state: "known", amount, source: "budgetark" });

describe("cashFlow and Hvor ender vi?", () => {
  // What Penge pr. uge spreads is what the project's own page expects still to spend: its forecast less its cost to
  // date, never below 0; and a project without either is named, not counted (the review of #80).
  it.each([
    ["the sheet's own cost to date", paired("300", "100", fromSheet("100")), "200"],
    ["e-conomic below the sheet: the sheet's costs not yet booked still go out", paired("300", "100", economic("50")), "250"],
  ])("%s", (_, project, out) => {
    const flow = cashFlow([project], plan(on("1", THIS, 3)), THIS, THIS, 3);
    const spread = flow.weeks.reduce((n, w) => n + Math.round(Number(w.outgoing) * 100), 0) / 100;
    expect(String(spread)).toBe(out);
    const page = forecast(project.plan, project.costToDate).cost;
    const toCome =
      page.state === "known" && project.costToDate.state === "known"
        ? Math.max(0, Number(page.amount) - Number(project.costToDate.amount))
        : null;
    expect(toCome).toBe(Number(out));
    expect(flow.spendUnknown).toEqual([]);
  });

  it("spreads what the project's open commitments add, as its page's forecast counts them", () => {
    // One line, budget 300, 100 spent; 250 ordered on it ends it at 350: 250 still to go out, not 200.
    const project = {
      ...paired("300", "100", fromSheet("100")),
      commitments: [{ id: "c1", description: "Glas", amount: "250", line: { number: null, name: "L0" }, month: null }],
    };
    const flow = cashFlow([project], plan(on("1", THIS, 2)), THIS, THIS, 2);
    const spread = flow.weeks.reduce((n, w) => n + Math.round(Number(w.outgoing) * 100), 0) / 100;
    expect(spread).toBe(250);
    expect(forecast(project.plan, project.costToDate, project.commitments).cost).toEqual(k("350"));
  });

  it("names a project whose commitments can't be read: what it is still to spend isn't known, not what it would be without them", () => {
    const project = { ...paired("300", "100", fromSheet("100")), commitments: { unknown: "commitments-unreadable" as const } };
    const flow = cashFlow([project], plan(on("1", THIS, 2)), THIS, THIS, 2);
    // Left out, named for the commitments not being known (the second review of #47): nothing of it is placed in the weeks.
    expect(flow.leftOut).toEqual([{ number: "1", name: "Projekt 1", why: "commitments-unknown" }]);
    expect(flow.weeks.every((w) => w.outgoing === "0")).toBe(true);
  });

  // The third review of #47: one without a Budgetark has no forecast whatever the commitments, so it isn't named for them.
  it("names a project without a Budgetark for its figures, not for the commitments, while they aren't known", () => {
    const project = {
      ...paired("300", "100", economic("100"), false),
      number: "050",
      commitments: { unknown: "commitments-unreadable" as const },
    };
    const flow = cashFlow([project], plan(on("050", THIS, 2)), THIS, THIS, 2);
    expect(flow.leftOut).toEqual([{ number: "050", name: "Projekt 1", why: "figures-missing" }]);
  });

  it("names a project whose cost to date has passed its forecast: what is still to spend isn't known, not nothing", () => {
    // e-conomic has booked 420 against a forecast of 300 + 100 over: the forecast is raised to the booked cost.
    const project = paired("300", "100", economic("420"));
    expect(forecast(project.plan, project.costToDate).raisedTo).not.toBeNull();
    const flow = cashFlow([project], plan(on("1", THIS, 3)), THIS, THIS, 3);
    // Still placed for what it has to invoice; nothing going out counted, and named for it, not as done spending.
    expect(flow.leftOut).toEqual([]);
    expect(flow.spendUnknown).toEqual(["1"]);
    expect(flow.weeks.every((w) => w.outgoing === "0")).toBe(true);
  });

  it.each([
    ["every line past its budget, by the sheet", paired("300", "350", fromSheet("350"))],
    ["e-conomic booked exactly the forecast", paired("300", "100", economic("300"))],
  ])("names %s as past its forecast, never as done spending", (_, project) => {
    const flow = cashFlow([project], plan(on("1", THIS, 3)), THIS, THIS, 3);
    expect(flow.spendUnknown).toEqual(["1"]);
    expect(flow.weeks.every((w) => w.outgoing === "0")).toBe(true);
  });

  it("past its forecast, still counts what it has left to invoice", () => {
    const base = row("1", k("900"), k("300"), "on-track", [["300", "300"]]);
    const project = { ...base, costToDate: economic("300") };
    const flow = cashFlow([project], plan(on("1", THIS, 3)), THIS, THIS, 3);
    expect(flow.spendUnknown).toEqual(["1"]);
    expect(flow.weeks.reduce((n, w) => n + Number(w.incoming), 0)).toBe(900);
  });

  it("names a project past its forecast with no weeks and nothing to invoice, rather than take it for nothing to come", () => {
    const base = row("1", k("0"), k("300"), "on-track", [["300", "300"]]);
    const flow = cashFlow([{ ...base, costToDate: economic("320") }], plan(), THIS, THIS, 3);
    expect(flow.leftOut).toEqual([{ number: "1", name: "Projekt 1", why: "no-weeks" }]);
  });

  it.each([
    ["a Budgetark but no cost to date", paired("300", "100", null)],
    ["a cost to date but no Budgetark", paired("300", "100", economic("100"), false)],
  ])("names a planned project with %s, rather than count it", (_, project) => {
    const flow = cashFlow([project], plan(on("1", THIS, 1)), THIS, THIS, 1);
    expect(flow.leftOut).toEqual([{ number: "1", name: "Projekt 1", why: "figures-missing" }]);
  });
});

describe("cashFlow", () => {
  it("spreads what is left to invoice and to spend evenly over the crew's weeks from this one on", () => {
    const flow = cashFlow([row("1", k("3000"), k("1500"))], plan(on("1", THIS, 3)), THIS, THIS, 4);
    expect(flow.weeks.map((w) => [w.monday, w.incoming, w.outgoing, w.net])).toEqual([
      ["2026-12-14", "1000", "500", "500"],
      ["2026-12-21", "1000", "500", "500"],
      ["2026-12-28", "1000", "500", "500"],
      ["2027-01-04", "0", "0", "0"],
    ]);
    expect(flow.placed).toEqual([{ number: "1", name: "Projekt 1", incoming: "3000", outgoing: "1500", weeks: 3 }]);
    expect(flow.leftOut).toEqual([]);
  });

  it("splits in whole øre so the weeks add up to the amount exactly", () => {
    const flow = cashFlow([row("1", k("100"), k("0.01"))], plan(on("1", THIS, 3)), THIS, THIS, 3);
    expect(flow.weeks.map((w) => w.incoming)).toEqual(["33.34", "33.33", "33.33"]);
    expect(flow.weeks.map((w) => w.outgoing)).toEqual(["0.01", "0", "0"]);
  });

  it("places nothing in weeks gone by: a plan begun earlier spreads over its weeks still to come", () => {
    const flow = cashFlow([row("1", k("200"), k("0"))], plan(on("1", "2026-11-30", 4)), THIS, "2026-11-30", 4);
    expect(flow.weeks.map((w) => w.incoming)).toEqual(["0", "0", "100", "100"]);
  });

  it("counts a week once when two people are on the project in it", () => {
    const flow = cashFlow([row("1", k("300"), k("0"))], plan(on("1", THIS, 2, "p1"), on("1", "2026-12-21", 2, "p2")), THIS, THIS, 3);
    expect(flow.weeks.map((w) => w.incoming)).toEqual(["100", "100", "100"]);
    expect(flow.placed[0]?.weeks).toBe(3);
  });

  it("adds up the projects in a week, and keeps what falls after the weeks shown apart", () => {
    const flow = cashFlow(
      [row("1", k("100"), k("40")), row("2", k("50"), k("90"))],
      plan(on("1", THIS, 1), on("2", THIS, 2)),
      THIS,
      THIS,
      1,
    );
    expect(flow.weeks[0]).toEqual({ monday: THIS, incoming: "125", outgoing: "85", net: "40" });
    expect(flow.later).toEqual({ incoming: "25", outgoing: "45" });
  });

  it("names a project with money to come but no crew planned, rather than placing it anywhere", () => {
    const flow = cashFlow([row("1", k("100"), k("0")), row("2", k("0"), k("0"))], plan(), THIS, THIS, 2);
    expect(flow.leftOut).toEqual([{ number: "1", name: "Projekt 1", why: "no-weeks" }]);
    expect(flow.weeks.every((w) => w.incoming === "0")).toBe(true);
  });

  it("names a planned project whose figures are missing, rather than counting them as 0", () => {
    const flow = cashFlow([row("1", missing, k("100"))], plan(on("1", THIS, 2)), THIS, THIS, 2);
    expect(flow.leftOut).toEqual([{ number: "1", name: "Projekt 1", why: "figures-missing" }]);
    expect(flow.placed).toEqual([]);
    expect(flow.weeks.map((w) => w.outgoing)).toEqual(["0", "0"]);
  });

  it("spends what the project's own forecast still expects, the same figure as its page (the re-critique of 2026-12-08)", () => {
    // Over budget in all (450 spent of 300), yet one line still has 150 of its budget to go: Hvor ender vi? expects
    // 600, so 150 is still to spend, not nothing.
    const over = row("1", k("100"), k("300"), "over-budget", [
      ["100", "400"],
      ["200", "50"],
    ]);
    const flow = cashFlow([over], plan(on("1", THIS, 1)), THIS, THIS, 1);
    expect(flow.weeks[0]).toEqual({ monday: THIS, incoming: "100", outgoing: "150", net: "-50" });
    expect(flow.overInvoiced).toEqual([]);
  });

  it("spends nothing more where every line is at or past its budget", () => {
    const done = row("1", k("100"), k("100"), "over-budget", [["100", "350.5"]]);
    const flow = cashFlow([done], plan(on("1", THIS, 1)), THIS, THIS, 1);
    expect(flow.weeks[0]?.outgoing).toBe("0");
  });

  it("counts no more invoicing for a project invoiced beyond what was sold, and says that, not over budget", () => {
    const flow = cashFlow([row("1", k("-100"), k("500"))], plan(on("1", THIS, 2)), THIS, THIS, 2);
    expect(flow.weeks.map((w) => [w.incoming, w.outgoing])).toEqual([
      ["0", "250"],
      ["0", "250"],
    ]);
    expect(flow.overInvoiced).toEqual(["1"]);
  });

  it("keeps what falls between this week and the weeks shown apart, once they have been moved on", () => {
    const flow = cashFlow([row("1", k("800"), k("80"))], plan(on("1", THIS, 8)), THIS, "2027-01-11", 2);
    expect(flow.earlier).toEqual({ incoming: "400", outgoing: "40" });
    expect(flow.weeks.map((w) => w.incoming)).toEqual(["100", "100"]);
    expect(flow.later).toEqual({ incoming: "200", outgoing: "20" });
  });

  it("names a project without crew whose figures are missing, rather than take them for nothing to come", () => {
    const flow = cashFlow([row("1", missing, missing)], plan(), THIS, THIS, 1);
    expect(flow.leftOut).toEqual([{ number: "1", name: "Projekt 1", why: "no-weeks" }]);
  });

  it("names projects in the list with the same number, rather than count the plan twice", () => {
    const flow = cashFlow([row("1", k("100"), k("0")), row("1", k("100"), k("0"))], plan(on("1", THIS, 1)), THIS, THIS, 1);
    expect(flow.weeks[0]?.incoming).toBe("0");
    expect(flow.leftOut.map((p) => p.why)).toEqual(["same-number", "same-number"]);
  });

  it("names a project the crew is planned on that the list doesn't hold, once, as the plan names it", () => {
    const flow = cashFlow([], plan(on("9", THIS, 2, "p1"), on("9", THIS, 1, "p2"), on("8", "2026-11-02", 2)), THIS, THIS, 2);
    expect(flow.leftOut).toEqual([{ number: "9", name: "Projekt 9", why: "not-in-list" }]);
  });

  it("goes through week 53 and into the new year", () => {
    const flow = cashFlow([row("1", k("200"), k("0"))], plan(on("1", "2026-12-28", 2)), THIS, "2026-12-28", 2);
    expect(flow.weeks.map((w) => [w.monday, w.incoming])).toEqual([
      ["2026-12-28", "100"],
      ["2027-01-04", "100"],
    ]);
  });

  it("leaves closed projects out", () => {
    const flow = cashFlow([row("1", k("100"), k("100"), "closed")], plan(on("1", THIS, 1)), THIS, THIS, 1);
    expect(flow.placed).toEqual([]);
    expect(flow.leftOut).toEqual([]);
  });

  it("rounds to the øre half away from zero", () => {
    const flow = cashFlow([row("1", k("10.005"), k("0.004"))], plan(on("1", THIS, 1)), THIS, THIS, 1);
    expect(flow.weeks[0]?.incoming).toBe("10.01");
    expect(flow.weeks[0]?.outgoing).toBe("0");
  });

  it("rounds a negative amount half away from zero too, before counting it as over", () => {
    expect(cashFlow([row("1", k("-0.005"), k("0"))], plan(on("1", THIS, 1)), THIS, THIS, 1).overInvoiced).toEqual(["1"]);
    // −0.004 rounds to 0 øre: not over.
    expect(cashFlow([row("1", k("-0.004"), k("0"))], plan(on("1", THIS, 1)), THIS, THIS, 1).overInvoiced).toEqual([]);
  });
});
