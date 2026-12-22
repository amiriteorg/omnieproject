import { desktopUi } from "@omnie/localization";
import { describe, expect, it } from "vitest";
import {
  addWeeks,
  awayAllWeek,
  awayAlready,
  awayDuring,
  broughtIn,
  byName,
  carried,
  crewReport,
  crewSays,
  daysText,
  doubleBookings,
  firstFree,
  freeAcross,
  freePerWeek,
  holds,
  isoWeek,
  lastDay,
  lastWeek,
  MAX_WEEKS as MOST_WEEKS,
  mondayOf,
  namesake,
  onProject,
  overlapsFor,
  overlapWeeksText,
  PLANS_IN_A_SHEET,
  placeAway,
  placeRow,
  plannedAway,
  plannedDuring,
  planText,
  projectColours,
  sameTrade,
  tidy,
  tradesOf,
  weeksBetween,
  weeksFrom,
  withAssignment,
  withAway,
  withoutAssignment,
  withoutAway,
  withoutPerson,
  withPerson,
} from "./crew.ts";
import type { CrewAssignment, CrewPlan } from "./ipc.ts";

// Invented crew and projects only.
const ida = { id: "p1", name: "Ida Holm", role: "Tømrer" };
const bo = { id: "p2", name: "Bo Lind", role: "" };
const on = (id: string, person: string, project: string, from: string, weeks: number): CrewAssignment => ({
  id,
  person,
  project,
  projectName: `Projekt ${project}`,
  from,
  weeks,
});

describe("weeks", () => {
  it.each([
    // A Tuesday, a Sunday and a Monday; across a new year, and a summer-time change (29 March 2026).
    [new Date(2026, 11, 15, 12), "2026-12-14"],
    [new Date(2026, 11, 20, 23, 30), "2026-12-14"],
    [new Date(2026, 11, 14, 0, 5), "2026-12-14"],
    [new Date(2027, 0, 1, 9), "2026-12-28"],
    [new Date(2026, 2, 29, 12), "2026-03-23"],
    [new Date(2026, 2, 30, 1), "2026-03-30"],
  ])("%s falls in the week of %s", (date, monday) => {
    expect(mondayOf(date)).toBe(monday);
  });

  it("counts weeks on and back, over a new year and summer time", () => {
    expect(addWeeks("2026-12-14", 3)).toBe("2027-01-04");
    expect(addWeeks("2026-12-14", -2)).toBe("2026-11-30");
    expect(addWeeks("2026-03-23", 1)).toBe("2026-03-30");
    expect(weeksBetween("2026-12-14", "2027-01-04")).toBe(3);
    expect(weeksBetween("2027-01-04", "2026-12-14")).toBe(-3);
    expect(weeksFrom("2026-12-21", 3)).toEqual(["2026-12-21", "2026-12-28", "2027-01-04"]);
  });

  it.each([
    ["2026-12-14", 2026, 51],
    ["2026-12-28", 2026, 53],
    ["2027-01-04", 2027, 1],
    ["2024-12-30", 2025, 1],
    ["2021-01-04", 2021, 1],
    ["2020-12-28", 2020, 53],
  ])("the week of %s is in %i, week %i", (monday, year, week) => {
    expect(isoWeek(monday)).toEqual({ year, week });
  });

  it("knows an assignment's weeks", () => {
    const a = on("a1", "p1", "036", "2026-12-14", 3);
    expect(lastWeek(a)).toBe("2026-12-28");
    expect(holds(a, "2026-12-07")).toBe(false);
    expect(holds(a, "2026-12-14")).toBe(true);
    expect(holds(a, "2026-12-28")).toBe(true);
    expect(holds(a, "2027-01-04")).toBe(false);
  });
});

describe("a person's row", () => {
  it("places what is in view, cut at its edges, overlaps on their own lines", () => {
    const placed = placeRow(
      [
        on("late", "p1", "040", "2027-02-15", 2), // after the view
        on("long", "p1", "036", "2026-11-30", 4), // from before the view into it
        on("over", "p1", "038", "2026-12-21", 2), // overlaps "long"
        on("next", "p1", "039", "2027-01-04", 10), // after "long" ends, so on its line; on past the view
        on("gone", "p1", "035", "2026-11-02", 2), // before the view
      ],
      "2026-12-14",
      6,
    );
    expect(placed.map((p) => [p.assignment.id, p.first, p.last, p.before, p.after, p.lane])).toEqual([
      ["long", 0, 1, true, false, 0],
      ["over", 1, 2, false, false, 1],
      ["next", 3, 5, false, true, 0],
    ]);
  });

  it("is empty with nothing planned", () => {
    expect(placeRow([], "2026-12-14", 12)).toEqual([]);
  });
});

describe("double bookings", () => {
  it("names each week someone is on two projects, by person, then week", () => {
    const plan: CrewPlan = {
      people: [ida, bo],
      assignments: [
        on("a1", "p1", "038", "2026-12-14", 2),
        on("a2", "p1", "036", "2026-12-21", 2),
        on("a3", "p2", "036", "2026-12-14", 1),
        // The same project twice is still one project.
        on("a4", "p2", "036", "2026-12-14", 1),
      ],
    };
    expect(doubleBookings(plan, "2026-12-14", 4).map((d) => [d.person.name, d.week, d.projects])).toEqual([
      ["Ida Holm", "2026-12-21", ["036", "038"]],
    ]);
  });

  it("looks only at the weeks asked about", () => {
    const plan: CrewPlan = { people: [ida], assignments: [on("a1", "p1", "036", "2027-03-08", 1), on("a2", "p1", "038", "2027-03-08", 1)] };
    expect(doubleBookings(plan, "2026-12-14", 12)).toEqual([]);
    expect(doubleBookings(plan, "2027-03-08", 1)).toHaveLength(1);
  });

  it("finds overlapping projects for a candidate assignment, across all weeks", () => {
    const assignments = [
      on("a1", "p1", "036", "2026-12-14", 3), // weeks 51..53
      on("a2", "p1", "038", "2026-12-21", 1), // week 52
      on("a3", "p1", "038", "2026-12-28", 1), // week 53 (contiguous with a2 -> merged)
      on("a4", "p1", "038", "2027-01-11", 1), // week 2 (gap in week 1 -> separate run)
      on("a5", "p2", "040", "2026-12-14", 4), // another person
    ];
    // Candidate for p1 on 039 spanning weeks 51..2 (5 weeks): overlaps 036 (51..53), 038 (52..53) and 038 (2).
    expect(overlapsFor(assignments, { person: "p1", project: "039", from: "2026-12-14", weeks: 5 })).toEqual([
      { project: "036", projectName: "Projekt 036", from: "2026-12-14", to: "2026-12-28" },
      { project: "038", projectName: "Projekt 038", from: "2026-12-21", to: "2026-12-28" },
      { project: "038", projectName: "Projekt 038", from: "2027-01-11", to: "2027-01-11" },
    ]);
    // Same project twice is one project, never an overlap.
    expect(overlapsFor(assignments, { person: "p1", project: "036", from: "2026-12-14", weeks: 1 })).toEqual([]);
    // Editing an existing assignment ignores itself, while still catching other projects.
    expect(overlapsFor(assignments, { id: "a1", person: "p1", project: "036", from: "2026-12-14", weeks: 3 })).toEqual([
      { project: "038", projectName: "Projekt 038", from: "2026-12-21", to: "2026-12-28" },
    ]);
    // Invalid or incomplete candidates yield no overlap.
    expect(overlapsFor(assignments, { person: "p1", project: "", from: "2026-12-14", weeks: 2 })).toEqual([]);
    expect(overlapsFor(assignments, { person: "p1", project: "039", from: "2026-12-14", weeks: 0 })).toEqual([]);
    expect(overlapsFor(assignments, { person: "p1", project: "039", from: "2026-12-14", weeks: 105 })).toEqual([]);
  });

  it("orders overlapping projects by start week, then numerically by project number", () => {
    const assignments = [
      on("a1", "p1", "100", "2026-12-14", 2),
      on("a2", "p1", "20", "2026-12-14", 1),
      on("a3", "p1", "5", "2026-12-21", 1),
    ];
    expect(overlapsFor(assignments, { person: "p1", project: "039", from: "2026-12-14", weeks: 2 }).map((o) => o.project)).toEqual([
      "20",
      "100",
      "5",
    ]);
  });

  it("formats overlap weeks with years whenever the plan or overlap spans a year or more", () => {
    const da = desktopUi("da");
    const en = desktopUi("en");
    const one = { project: "036", projectName: "Strandvejen 12", from: "2026-12-21", to: "2026-12-21" };
    const oneNext = { project: "036", projectName: "Strandvejen 12", from: "2027-12-27", to: "2027-12-27" };
    const shortRange = { project: "036", projectName: "Strandvejen 12", from: "2026-12-28", to: "2027-01-04" };
    const yearRange = { project: "036", projectName: "Strandvejen 12", from: "2026-12-14", to: "2027-12-06" }; // 52 inclusive weeks
    expect(overlapWeeksText(da, one, false)).toBe("uge 52");
    expect(overlapWeeksText(en, one, false)).toBe("week 52");
    expect(overlapWeeksText(da, one, true)).toBe("uge 52, 2026");
    expect(overlapWeeksText(da, oneNext, true)).toBe("uge 52, 2027");
    expect(overlapWeeksText(en, oneNext, true)).toBe("week 52, 2027");
    expect(overlapWeeksText(da, shortRange, false)).toBe("uge 53 til uge 1");
    expect(overlapWeeksText(da, shortRange, true)).toBe("uge 53, 2026 til uge 1, 2027");
    expect(overlapWeeksText(en, yearRange, false)).toBe("week 51, 2026 to week 49, 2027");
  });
});

describe("who is free", () => {
  it("counts the crew on no project, each week", () => {
    const plan: CrewPlan = {
      people: [ida, bo, { id: "p3", name: "Åse Berg", role: "" }],
      assignments: [
        on("a1", "p1", "036", "2026-12-14", 2),
        // Two plans in one week are still one person busy.
        on("a2", "p1", "038", "2026-12-21", 1),
        on("a3", "p2", "036", "2026-12-21", 2),
        // A plan whose person isn't on the crew busies no one.
        on("a4", "gone", "036", "2026-12-14", 4),
      ],
    };
    expect(freePerWeek(plan, "2026-12-14", 4)).toEqual([2, 1, 2, 3]);
    expect(freePerWeek({ people: [], assignments: [] }, "2026-12-14", 2)).toEqual([0, 0]);
  });
});

describe("the plan, changed", () => {
  const plan: CrewPlan = {
    people: [ida, bo],
    assignments: [on("a1", "p1", "036", "2026-12-14", 2), on("a2", "p2", "038", "2026-12-14", 1)],
  };

  it("adds and replaces a person, and removes one with what they were on", () => {
    expect(withPerson(plan, { ...ida, name: "Ida H. Holm" }).people.map((p) => p.name)).toEqual(["Bo Lind", "Ida H. Holm"]);
    const without = withoutPerson(plan, "p1");
    expect(without.people).toEqual([bo]);
    expect(without.assignments.map((a) => a.id)).toEqual(["a2"]);
    expect(plan.people).toHaveLength(2);
  });

  it("adds, replaces and removes an assignment", () => {
    expect(withAssignment(plan, { ...on("a1", "p1", "039", "2027-01-04", 1) }).assignments.map((a) => [a.id, a.project])).toEqual([
      ["a2", "038"],
      ["a1", "039"],
    ]);
    expect(withoutAssignment(plan, "a2").assignments.map((a) => a.id)).toEqual(["a1"]);
  });

  it("orders the crew by name as Danish sorts it", () => {
    const people = [ida, bo, { id: "p3", name: "Åse Berg", role: "" }, { id: "p4", name: "Ærø Smed", role: "" }];
    expect(byName(people).map((p) => p.name)).toEqual(["Bo Lind", "Ida Holm", "Ærø Smed", "Åse Berg"]);
  });

  it("names the crew's trades once each, whatever their case, as Danish sorts them", () => {
    const people = [
      ida,
      bo,
      { id: "p3", name: "Åse Berg", role: "tømrer" },
      { id: "p4", name: "Kim Ry", role: "Ålægger" },
      { id: "p5", name: "Mo Lu", role: "Ærter" },
      { id: "p6", name: "Ole Vad", role: "Ølbrygger" },
      { id: "p7", name: "Ib Ek", role: "Maler" },
    ];
    // Danish puts Æ, Ø, Å last, in that order; "tømrer" is the same trade as "Tømrer", written first.
    expect(tradesOf(people)).toEqual(["Maler", "Tømrer", "Ærter", "Ølbrygger", "Ålægger"]);
    expect(sameTrade("Tømrer", "TØMRER")).toBe(true);
    expect(tradesOf([bo])).toEqual([]);
  });

  it("tidies typed text", () => {
    expect(tidy("  Ida \t Holm \n")).toBe("Ida Holm");
  });

  it("keeps text by the Rust side's rules: no control characters, no reordering marks, cut to length", () => {
    expect(planText("Ida\u0007Holm", 80)).toBe("Ida Holm");
    expect(planText("Ida \u202emloH\u202c", 80)).toBe("Ida mloH");
    expect(planText("T\u061cømrer", 60)).toBe("T ømrer");
    expect(planText("Å".repeat(90), 80)).toBe("Å".repeat(80));
    // Cut where a space falls, it is trimmed after.
    expect(planText(`${"x".repeat(79)} y`, 80)).toBe("x".repeat(79));
    expect([...planText("😀".repeat(81), 80)]).toHaveLength(80);
  });
});

describe("the plan on a project's page and in an export", () => {
  const t = desktopUi("da");
  const plan: CrewPlan = {
    people: [ida, bo],
    assignments: [
      on("a1", "p1", "036", "2026-12-14", 3),
      on("a2", "p2", "036", "2026-12-07", 1),
      on("a3", "p1", "038", "2026-12-21", 1),
      // Someone no longer on the crew can't be in a well-formed plan, but a page mustn't break on one.
      on("a4", "gone", "036", "2026-12-14", 1),
    ],
  };

  it("lists who is on a project, in the order they start", () => {
    expect(onProject(plan, "036").map(({ person, assignment }) => [person.name, assignment.from])).toEqual([
      ["Bo Lind", "2026-12-07"],
      ["Ida Holm", "2026-12-14"],
    ]);
    expect(onProject(plan, "999")).toEqual([]);
  });

  it("knows the Sunday a plan ends on", () => {
    expect(lastDay(on("x", "p1", "036", "2026-12-14", 3))).toBe("2027-01-03");
    expect(lastDay(on("x", "p1", "036", "2026-12-28", 1))).toBe("2027-01-03");
  });

  it("exports every plan by person, then week, with its years, and the weeks shown", () => {
    const report = crewReport(t, { ...plan, assignments: plan.assignments.filter((a) => a.person !== "gone") }, "2026-12-14", 3);
    const [plans, weeks] = report.tables;
    const cells = (r: { cells: readonly unknown[] }) =>
      r.cells.map((c) => (c === null ? null : typeof c === "object" && c && "text" in c ? c.text : (c as { count: number }).count));
    expect(plans?.sheet).toBe("Bemanding");
    expect(plans?.header).toEqual(["Person", "Fag", "Projekt", "Projektnavn", "Første uge", "Sidste uge", "Antal uger"]);
    expect(plans?.rows.map(cells)).toEqual([
      ["Bo Lind", null, "036", "Projekt 036", "Uge 50, 2026", "Uge 50, 2026", 1],
      ["Ida Holm", "Tømrer", "036", "Projekt 036", "Uge 51, 2026", "Uge 53, 2026", 3],
      ["Ida Holm", "Tømrer", "038", "Projekt 038", "Uge 52, 2026", "Uge 52, 2026", 1],
    ]);
    expect(weeks?.sheet).toBe("Uge for uge");
    expect(weeks?.title).toBe("Uge 51, 2026 til uge 53, 2026, som vist");
    expect(weeks?.header).toEqual(["Person", "Fag", "Uge 51", "Uge 52", "Uge 53"]);
    expect(weeks?.rows.map(cells)).toEqual([
      ["Bo Lind", null, null, null, null],
      ["Ida Holm", "Tømrer", "036", "036, 038", "036"],
      ["Ledige", null, 1, 1, 1],
    ]);
    expect(weeks?.rows.at(-1)?.look).toBe("strong");
    expect(weeks?.notes).toEqual([
      "Ledige: hvor mange på holdet der ikke er sat på et projekt i ugen.",
      "På to projekter på én gang",
      "Ida Holm, uge 52: 036, 038",
    ]);
  });

  it("leaves out a plan whose person isn't on the crew, and orders project numbers as numbers", () => {
    const report = crewReport(
      t,
      {
        people: [ida],
        assignments: [
          on("a1", "p1", "1000", "2026-12-14", 1),
          on("a2", "p1", "999", "2026-12-14", 1),
          on("a3", "gone", "036", "2026-12-14", 1),
        ],
      },
      "2026-12-14",
      1,
    );
    const rows = report.tables[0]?.rows.map((r) => r.cells.map((c) => (c && "text" in c ? c.text : null))) ?? [];
    expect(rows.map((r) => [r[0], r[2]])).toEqual([
      ["Ida Holm", "999"],
      ["Ida Holm", "1000"],
    ]);
    expect(report.tables[1]?.rows.slice(0, -1).map((r) => (r.cells[2] && "text" in r.cells[2] ? r.cells[2].text : null))).toEqual([
      "999, 1000",
    ]);
  });

  it("cuts the plans at what a sheet holds, and says so", () => {
    const many = Array.from({ length: PLANS_IN_A_SHEET + 2 }, (_, i) => on(`a${i}`, "p1", String(i), "2026-12-14", 1));
    const [plans] = crewReport(t, { people: [ida], assignments: many }, "2026-12-14", 1).tables;
    expect(plans?.rows).toHaveLength(PLANS_IN_A_SHEET);
    expect(plans?.notes).toEqual([
      `De første ${PLANS_IN_A_SHEET} af ${PLANS_IN_A_SHEET + 2} planer: et ark rummer ikke flere. Alle er i Bemanding.`,
    ]);
    expect(PLANS_IN_A_SHEET + 1 + (plans?.notes.length ?? 0)).toBeLessThanOrEqual(10_000);
  });

  it("names its sheets as a workbook allows", () => {
    for (const lang of ["da", "en"] as const) {
      for (const table of crewReport(desktopUi(lang), plan, "2026-12-14", 12).tables) {
        expect(table.sheet).toMatch(/^[\p{L}\p{N} \-.,()&]{1,31}$/u);
      }
    }
  });
});

describe("namesake", () => {
  const bo = { id: "p1", name: "Bo Lind", role: "Byggeleder" };
  const team = [bo, { id: "p2", name: "Ida Holm", role: "Tømrer" }];

  it("finds someone already on the crew with the same name and trade, whatever the case", () => {
    expect(namesake(team, { id: "new", name: "bo lind", role: "BYGGELEDER" })).toEqual(bo);
  });

  it("is no one for a person with another trade, or for the person themselves", () => {
    expect(namesake(team, { id: "new", name: "Bo Lind", role: "Montør" })).toBeUndefined();
    expect(namesake(team, bo)).toBeUndefined();
    expect(namesake(team, { id: "new", name: "Emil Brandt", role: "Byggeleder" })).toBeUndefined();
  });
});

describe("projectColours", () => {
  const a = (id: string, project: string): CrewAssignment => ({ id, person: "p1", project, projectName: "", from: "2026-12-14", weeks: 1 });
  it("gives each project in the plan a colour by its number, the same on every row, a ninth the first's", () => {
    const of = (numbers: string[]) => projectColours({ people: [], assignments: numbers.map((p, i) => a(`a${i}`, p)) });
    const colours = of(["046", "039", "041", "039", "101", "102", "103", "104", "105", "106"]);
    expect([...colours.entries()]).toEqual([
      ["039", 1],
      ["041", 2],
      ["046", 3],
      ["101", 4],
      ["102", 5],
      ["103", 6],
      ["104", 7],
      ["105", 8],
      ["106", 1],
    ]);
    // A new project takes the next colour, and no other project's changes.
    for (const [number, colour] of of(["039", "041", "046"])) expect(colours.get(number)).toBe(colour);
  });
  it("numbers ordered as numbers, so 9 comes before 10", () => {
    expect([...projectColours({ people: [], assignments: [a("x", "10"), a("y", "9")] }).keys()]).toEqual(["9", "10"]);
  });
});

describe("who is free in the weeks asked (place 8)", () => {
  const da = desktopUi("da");
  const en = desktopUi("en");
  const alma = { id: "p3", name: "Alma Eksempel", role: "Smed" };
  // Monday 4 January 2027 is week 1. Ida: weeks 1–2; Bo: week 2; Alma: weeks 1–4.
  const plan: CrewPlan = {
    people: [alma, bo, ida],
    assignments: [on("a1", "p1", "036", "2027-01-04", 2), on("a2", "p2", "038", "2027-01-11", 1), on("a3", "p3", "041", "2027-01-04", 4)],
  };
  const people = byName(plan.people);
  const shown = { start: "2027-01-04", count: 8 };

  it("finds who is free in every week asked, in some, or in none", () => {
    const got = freeAcross(plan, people, "2027-01-11", "2027-01-18");
    expect([got.all, got.some, got.none].map((g) => g.map((p) => p.name))).toEqual([[], ["Bo Lind", "Ida Holm"], ["Alma Eksempel"]]);
    expect(freeAcross(plan, people, "2027-01-18", "2027-01-25").all.map((p) => p.name)).toEqual(["Bo Lind", "Ida Holm"]);
    expect(firstFree(plan, people, "2027-01-11", 4)).toEqual({ week: "2027-01-18", person: bo });
    expect(firstFree(plan, [alma], "2027-01-04", 4)).toBeNull();
  });

  it("says who, by name, for a week and for weeks", () => {
    expect(crewSays(da, "da", plan, people, { from: "2027-01-04", to: "2027-01-04" }, shown)).toBe("Uge 1: Bo Lind er ledig");
    expect(crewSays(da, "da", plan, people, { from: "2027-01-18", to: "2027-01-25" }, shown)).toBe(
      "Uge 3–4: Bo Lind og Ida Holm er ledige hele vejen",
    );
    expect(crewSays(da, "da", plan, people, { from: "2027-01-11", to: "2027-01-18" }, shown)).toBe(
      "Uge 2–3: ingen er ledige hele vejen, 2 en del af den",
    );
    expect(crewSays(da, "da", plan, people, { from: "2027-01-11", to: "2027-01-11" }, shown)).toBe(
      "Uge 2: alle 3 er sat på; først ledig er Bo Lind, uge 3",
    );
    expect(crewSays(da, "da", plan, [alma], { from: "2027-01-04", to: "2027-01-25" }, { start: "2027-01-04", count: 4 })).toBe(
      "Uge 1–4: Alma Eksempel er sat på",
    );
    expect(crewSays(en, "en", plan, people, { from: "2027-01-18", to: "2027-01-25" }, shown)).toBe(
      "Weeks 3–4: Bo Lind and Ida Holm are free throughout",
    );
  });

  it("names three, and says how many more past them", () => {
    const many: CrewPlan = {
      people: ["A", "B", "C", "D", "E"].map((n, i) => ({ id: `q${i}`, name: `${n} Test`, role: "" })),
      assignments: [],
    };
    expect(crewSays(da, "da", many, byName(many.people), { from: "2027-01-04", to: "2027-01-04" }, shown)).toBe(
      "Uge 1: A Test, B Test og 3 til er ledige",
    );
    expect(crewSays(da, "da", many, byName(many.people).slice(0, 3), { from: "2027-01-04", to: "2027-01-04" }, shown)).toBe(
      "Uge 1: A Test, B Test og C Test er ledige",
    );
  });
});

describe("an assignment carried", () => {
  const a = { id: "a", person: "p1", project: "036", projectName: "", from: "2026-12-14", weeks: 2 };
  it("goes to other weeks, across a new year, and to another person", () => {
    expect(carried(a, { by: 3 })).toEqual({ ...a, from: "2027-01-04" });
    expect(carried(a, { by: -1, person: "p2" })).toEqual({ ...a, from: "2026-12-07", person: "p2" });
  });
  it("made longer or shorter keeps its start and person, never under a week nor over the most", () => {
    expect(carried(a, { by: 2, stretch: true, person: "p2" })).toEqual({ ...a, weeks: 4 });
    expect(carried(a, { by: -9, stretch: true }).weeks).toBe(1);
    expect(carried(a, { by: 999, stretch: true }).weeks).toBe(MOST_WEEKS);
  });
});

describe("who is away: holiday or absent, and the days", () => {
  const da = desktopUi("da");
  const en = desktopUi("en");
  const off = (id: string, person: string, from: string, to: string, kind: "holiday" | "absent" = "holiday") => ({
    id,
    person,
    kind,
    from,
    to,
  });
  // Monday 4 January 2027 is week 1. Bo is away Monday to Friday of it, Ida only the Wednesday.
  const plan: CrewPlan = {
    people: [ida, bo],
    assignments: [on("a1", "p1", "036", "2027-01-11", 1)],
    away: [off("w1", "p2", "2027-01-04", "2027-01-08"), off("w2", "p1", "2027-01-06", "2027-01-06", "absent")],
  };

  it("someone away all of a week isn't free in it; away a day of it, they are", () => {
    expect([awayAllWeek(plan, "p2", "2027-01-04"), awayAllWeek(plan, "p1", "2027-01-04"), awayAllWeek(plan, "p2", "2027-01-11")]).toEqual([
      true,
      false,
      false,
    ]);
    // Two stretches that make up the week between them are the week.
    const parts = { ...plan, away: [off("x", "p1", "2027-01-01", "2027-01-05"), off("y", "p1", "2027-01-06", "2027-01-09", "absent")] };
    expect(awayAllWeek(parts, "p1", "2027-01-04")).toBe(true);
    expect(freePerWeek(plan, "2027-01-04", 3)).toEqual([1, 1, 2]);
    expect(firstFree(plan, [bo], "2027-01-04", 3)).toEqual({ week: "2027-01-11", person: bo });
    expect(freeAcross(plan, [ida, bo], "2027-01-04", "2027-01-04").none).toEqual([bo]);
  });

  it("says no one is free, not that all are on a project, where one is away", () => {
    const both = { ...plan, assignments: [on("a1", "p1", "036", "2027-01-04", 1)] };
    const shown = { start: "2027-01-04", count: 4 };
    const week = { from: "2027-01-04", to: "2027-01-04" };
    expect(crewSays(da, "da", both, byName(both.people), week, shown)).toBe("Uge 1: ingen er ledige; først ledig er Bo Lind, uge 2");
    expect(crewSays(en, "en", both, byName(both.people), week, { ...shown, count: 1 })).toBe("Week 1: nobody is free");
  });

  it("finds what planning someone meets, and days they already have", () => {
    expect(awayDuring(plan, "p2", "2026-12-28", 2).map((a) => a.id)).toEqual(["w1"]);
    expect(awayDuring(plan, "p2", "2027-01-11", 2)).toEqual([]);
    expect(awayDuring(plan, "p2", "", 2)).toEqual([]);
    expect(awayAlready(plan, off("new", "p2", "2027-01-08", "2027-01-12"))?.id).toBe("w1");
    // Itself, changed, isn't in its own way.
    expect(awayAlready(plan, off("w1", "p2", "2027-01-08", "2027-01-12"))).toBeUndefined();
  });

  it("finds what putting someone away meets: the projects of those weeks", () => {
    const busy = { ...plan, assignments: [on("a1", "p2", "038", "2027-01-11", 3), on("a2", "p2", "036", "2026-12-28", 2)] };
    expect(plannedDuring(busy, "p2", "2027-01-10", "2027-01-11")).toEqual(["036", "038"]);
    expect(plannedDuring(busy, "p2", "2027-01-06", "2027-01-06")).toEqual(["036"]);
    expect(plannedDuring(busy, "p2", "2027-02-01", "2027-02-05")).toEqual([]);
    expect(plannedDuring(busy, "p1", "2027-01-06", "2027-01-06")).toEqual([]);
    expect(plannedDuring(busy, "p2", "2027-01-12", "2027-01-06")).toEqual([]);
  });

  it("stands by the day in the weeks shown, a Friday ending its week, cut at the edges", () => {
    const start = "2027-01-04";
    expect(placeAway(off("a", "p1", "2027-01-04", "2027-01-08"), start, 2)).toEqual({ from: 0, to: 0.5, before: false, after: false });
    expect(placeAway(off("a", "p1", "2027-01-06", "2027-01-06"), start, 1)).toEqual({
      from: 2 / 7,
      to: 3 / 7,
      before: false,
      after: false,
    });
    expect(placeAway(off("a", "p1", "2026-12-24", "2027-03-01"), start, 2)).toEqual({ from: 0, to: 1, before: true, after: true });
    expect(placeAway(off("a", "p1", "2026-12-24", "2027-01-03"), start, 2)).toBeNull();
    expect(placeAway(off("a", "p1", "2027-01-18", "2027-01-20"), start, 2)).toBeNull();
  });

  it("is said by its days, the month once", () => {
    expect(daysText("da", "2026-12-22", "2026-12-24").replace(/\s/g, " ")).toMatch(/^22\.\s?–\s?24\. dec\.$/);
    expect(daysText("da", "2026-12-22", "2026-12-22")).toBe("22. dec.");
  });

  it("names who is on a project in weeks they are away all of, a run of weeks once", () => {
    const busy = {
      ...plan,
      assignments: [on("a1", "p2", "036", "2026-12-28", 2), on("a2", "p2", "038", "2027-01-11", 3), on("a3", "p1", "036", "2027-01-04", 1)],
      away: [
        off("w1", "p2", "2027-01-04", "2027-01-15"),
        off("w2", "p1", "2027-01-06", "2027-01-06"),
        off("w3", "p2", "2027-01-25", "2027-01-29"),
      ],
    };
    // Ida's one day off in her week isn't.
    expect(plannedAway(busy, "2026-12-28", 6).map((c) => [c.person.name, c.from, c.to, c.projects])).toEqual([
      ["Bo Lind", "2027-01-04", "2027-01-11", ["036", "038"]],
      ["Bo Lind", "2027-01-25", "2027-01-25", ["038"]],
    ]);
  });

  it("goes with its person, and is put in and taken out", () => {
    expect(withoutPerson(plan, "p2").away?.map((a) => a.id)).toEqual(["w2"]);
    // A computer's own plan has none, and gets none.
    expect("away" in withoutPerson({ people: [ida], assignments: [] }, "p1")).toBe(false);
    expect(withAway(plan, off("w1", "p2", "2027-02-01", "2027-02-02")).away?.map((a) => a.from)).toEqual(["2027-01-06", "2027-02-01"]);
    expect(withoutAway(plan, "w1").away?.map((a) => a.id)).toEqual(["w2"]);
  });

  it("is in the export: a sheet of its own, and in the week where it is all of it", () => {
    const report = crewReport(da, plan, "2027-01-04", 2);
    expect([report.tables.length, report.tables[2]?.sheet]).toEqual([3, "Ferie og fravær"]);
    expect(report.tables[2]?.rows.map((r) => r.cells)).toEqual([
      [
        { kind: "text", text: "Bo Lind" },
        { kind: "text", text: "Ferie" },
        { kind: "date", date: "2027-01-04" },
        { kind: "date", date: "2027-01-08" },
      ],
      [
        { kind: "text", text: "Ida Holm" },
        { kind: "text", text: "Fravær" },
        { kind: "date", date: "2027-01-06" },
        { kind: "date", date: "2027-01-06" },
      ],
    ]);
    expect(report.tables[1]?.rows[0]?.cells.slice(2)).toEqual([{ kind: "text", text: "Ferie" }, null]);
    expect(report.tables[1]?.rows[1]?.cells.slice(2)).toEqual([null, { kind: "text", text: "036" }]);
  });
});

describe("a computer's own plan brought into the shared one", () => {
  const shared: CrewPlan = {
    people: [
      { id: "u1", name: "Ida Holm", role: "", user: "u1" },
      { id: "u2", name: "Bo Lind", role: "Smed", user: "u2" },
    ],
    assignments: [{ ...on("s1", "u1", "036", "2027-01-04", 2) }],
    away: [],
    revision: "7",
  };
  let n = 0;
  const id = () => {
    n += 1;
    return `new-${n}`;
  };

  it("matches people by name, adds the others, and brings their plans with them once", () => {
    const own: CrewPlan = {
      people: [
        { id: "p1", name: "ida holm", role: "Tømrer" },
        { id: "p3", name: "Åse Berg", role: "" },
      ],
      assignments: [
        on("a1", "p1", "036", "2027-01-04", 2),
        on("a2", "p3", "038", "2027-01-11", 1),
        on("a3", "gone", "038", "2027-01-11", 1),
      ],
    };
    const got = broughtIn(shared, own, id);
    expect([got.people, got.plans]).toEqual([1, 1]);
    expect(got.plan.people.map((p) => [p.name, p.role, p.user])).toEqual([
      ["Ida Holm", "Tømrer", "u1"],
      ["Bo Lind", "Smed", "u2"],
      ["Åse Berg", "", null],
    ]);
    expect(got.plan.assignments.map((a) => [a.person, a.project])).toEqual([
      ["u1", "036"],
      [got.plan.people[2]?.id, "038"],
    ]);
    expect(got.plan.revision).toBe("7");
    // Brought in again, there is nothing left to bring.
    const again = broughtIn(got.plan, own, id);
    expect([again.people, again.plans]).toEqual([0, 0]);
  });

  it("keeps two people of one name as two", () => {
    const twins = [
      { id: "p1", name: "Ida Holm", role: "" },
      { id: "p2", name: "Ida Holm", role: "Maler" },
    ];
    expect(broughtIn(shared, { people: twins, assignments: [] }, id).people).toBe(1);
  });
});
