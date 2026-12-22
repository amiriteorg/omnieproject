import { describe, expect, it } from "vitest";
import {
  CREW_PLAN_LIMITS,
  EMPTY_CREW_PLAN,
  forgetAway,
  mergePlans,
  type PlanAssignment,
  type PlanPerson,
  plannedOn,
  readCrewPlan,
  type SharedCrewPlan,
  withUsers,
  workOf,
} from "./crew-plan.ts";

// One crew plan for the organization (ADR-0010 amendment 4). Invented people and projects.

const person = (id: string, name: string, user: string | null = null): PlanPerson => ({ id, name, role: "Tømrer", user });
const on = (id: string, who: string, project: string, from = "2026-12-14", weeks = 2): PlanAssignment => ({
  id,
  person: who,
  project,
  projectName: "Testvej 1",
  from,
  weeks,
});
const PLAN: SharedCrewPlan = {
  format: 1,
  people: [person("p1", "Ida Prøve", "u1"), person("p2", "Bo Prøve")],
  assignments: [on("a1", "p1", "048"), on("a2", "p2", "048")],
  away: [{ id: "f1", person: "p1", kind: "holiday", from: "2026-12-28", to: "2027-01-03" }],
};
const problems = (body: unknown) => {
  const read = readCrewPlan(body);
  return read.ok ? [] : read.problems.map((p) => `${p.path}: ${p.problem}`);
};

describe("a crew plan, read", () => {
  it("reads back what it holds, and an empty one", () => {
    expect(readCrewPlan(JSON.parse(JSON.stringify(PLAN)))).toEqual({ ok: true, plan: PLAN });
    expect(readCrewPlan(EMPTY_CREW_PLAN)).toEqual({ ok: true, plan: EMPTY_CREW_PLAN });
  });
  it("has no place for why someone is away", () => {
    const away = { ...PLAN.away[0] };
    for (const key of ["reason", "note", "why"]) {
      expect(problems({ ...PLAN, away: [{ ...away, [key]: "x" }] })).toEqual([`away.0.${key}: unknown`]);
    }
    expect(problems({ ...PLAN, away: [{ ...away, kind: "sick" }] })).toEqual(["away.0.kind: unknown"]);
  });
  it("refuses what breaks a rule, field by field", () => {
    expect(problems(null)).toEqual([": unknown"]);
    expect(problems({ ...PLAN, format: 2 })).toEqual(["format: unknown"]);
    expect(problems({ ...PLAN, people: [PLAN.people[0], { ...PLAN.people[1], user: "u1" }] })).toEqual(["people.1.user: duplicate"]);
    expect(problems({ ...PLAN, people: [PLAN.people[0], { ...PLAN.people[1], name: " " }] })).toEqual(["people.1.name: missing"]);
    expect(problems({ ...PLAN, people: [PLAN.people[0], { ...PLAN.people[1], name: "Bo‮Prøve" }] })).toEqual(["people.1.name: not-text"]);
    expect(problems({ ...PLAN, assignments: [{ ...PLAN.assignments[0], from: "2026-12-15" }] })).toEqual([
      "assignments.0.from: out-of-range",
    ]);
    expect(problems({ ...PLAN, assignments: [{ ...PLAN.assignments[0], weeks: 105 }] })).toEqual(["assignments.0.weeks: out-of-range"]);
    expect(problems({ ...PLAN, assignments: [{ ...PLAN.assignments[0], person: "p9" }] })).toEqual(["assignments.0.person: unknown"]);
    expect(problems({ ...PLAN, assignments: [PLAN.assignments[0], PLAN.assignments[0]] })).toEqual(["assignments.1.id: duplicate"]);
    expect(problems({ ...PLAN, away: [{ ...PLAN.away[0], to: "2026-12-27" }] })).toEqual(["away.0.to: out-of-range"]);
    expect(problems({ ...PLAN, away: [{ ...PLAN.away[0], to: "2027-12-29" }] })).toEqual(["away.0.to: out-of-range"]);
    expect(problems({ ...PLAN, away: ["x"] })).toEqual(["away.0: unknown"]);
    expect(problems({ ...PLAN, people: Array.from({ length: CREW_PLAN_LIMITS.people + 1 }, (_, i) => person(`x${i}`, "X")) })[0]).toContain(
      "people",
    );
  });
  it("forgets days away a year after they end, and nothing before", () => {
    expect(forgetAway(PLAN, "2028-01-03")).toBe(PLAN);
    expect(forgetAway(PLAN, "2028-01-04").away).toEqual([]);
  });
});

describe("one list of people", () => {
  it("puts every user in it: the one of that name becomes them, with what they were on; the others are added", () => {
    const got = withUsers(PLAN, [
      { user: "u1", name: "Ida Prøvesen" },
      { user: "u2", name: "bo prøve" },
      { user: "u3", name: "Eva Prøve" },
    ]);
    expect(got.people).toEqual([
      person("p1", "Ida Prøvesen", "u1"),
      { ...person("p2", "bo prøve", "u2") },
      { id: "u3", name: "Eva Prøve", role: "", user: "u3" },
    ]);
    expect(got.assignments).toBe(PLAN.assignments);
    const same = [
      { user: "u1", name: "Ida Prøvesen" },
      { user: "u2", name: "bo prøve" },
      { user: "u3", name: "Eva Prøve" },
    ];
    expect(withUsers(got, same)).toBe(got);
    // Someone who is no longer a user stays, as a name, with what they were on.
    expect(withUsers(got, same.slice(1)).people[0]).toEqual(person("p1", "Ida Prøvesen"));
  });
  it("guesses between no two of a name", () => {
    const twins: SharedCrewPlan = { ...EMPTY_CREW_PLAN, people: [person("p1", "Bo"), person("p2", "Bo")] };
    expect(withUsers(twins, [{ user: "u1", name: "Bo" }]).people.map((p) => p.user)).toEqual([null, null, "u1"]);
    const two = [
      { user: "u1", name: "Bo" },
      { user: "u2", name: "Bo" },
    ];
    expect(withUsers({ ...EMPTY_CREW_PLAN, people: [person("p1", "Bo")] }, two).people.map((p) => p.user)).toEqual([null, "u1", "u2"]);
  });
  it("a user planned on a project is on it those weeks, from Monday to Sunday", () => {
    const at = (day: string, user = "u1", project = "048") => plannedOn(PLAN, user, project, day);
    expect([at("2026-12-13"), at("2026-12-14"), at("2026-12-27"), at("2026-12-28")]).toEqual([false, true, true, false]);
    expect([at("2026-12-14", "u2"), at("2026-12-14", "u1", "049")]).toEqual([false, false]);
  });
});

describe("the projects a person is on", () => {
  const crew = (from: string, to: string | null, projectName = "Testvej 1") => ({
    format: 1 as const,
    projectName,
    people: [{ user: "u1", name: "Ida Prøve", from, to }],
    note: "",
  });
  it("by the project's crew and by the plan, days that touch being one run", () => {
    const plan = {
      ...PLAN,
      assignments: [on("a1", "p1", "048"), on("a3", "p1", "048", "2027-02-01", 1), on("a4", "p1", "050", "2027-01-04", 1)],
    };
    expect(workOf("u1", [{ project: "048", crew: crew("2026-11-02", "2026-12-13") }], plan).map((w) => [w.project, w.from, w.to])).toEqual([
      ["048", "2026-11-02", "2026-12-27"],
      ["048", "2027-02-01", "2027-02-07"],
      ["050", "2027-01-04", "2027-01-10"],
    ]);
    // On the crew with no last day, the plan adds nothing.
    expect(workOf("u1", [{ project: "048", crew: crew("2026-11-02", null) }], PLAN).map((w) => [w.from, w.to])).toEqual([
      ["2026-11-02", null],
    ]);
    expect(workOf("u2", [{ project: "048", crew: crew("2026-11-02", null) }], PLAN)).toEqual([]);
  });
});

describe("two saving at once", () => {
  it("both keep their changes where they changed different things", () => {
    const mine: SharedCrewPlan = { ...PLAN, assignments: [{ ...on("a1", "p1", "048"), weeks: 4 }, on("a2", "p2", "048")] };
    const theirs: SharedCrewPlan = {
      ...PLAN,
      people: [...PLAN.people, person("p3", "Eva")],
      assignments: [on("a1", "p1", "048"), on("a3", "p3", "050")],
      away: [],
    };
    expect(mergePlans(PLAN, mine, theirs)).toEqual({
      ...PLAN,
      people: [...PLAN.people, person("p3", "Eva")],
      assignments: [{ ...on("a1", "p1", "048"), weeks: 4 }, on("a3", "p3", "050")],
      away: [],
    });
    // The same change twice is one change.
    expect(mergePlans(PLAN, mine, mine)).toEqual(mine);
  });
  it("an undo gives back the plan as it was, in its order, with what a colleague added after it", () => {
    const gone: SharedCrewPlan = { ...PLAN, people: PLAN.people.slice(1), assignments: PLAN.assignments.slice(1), away: [] };
    expect(mergePlans(gone, PLAN, gone)).toEqual(PLAN);
    const eva = person("p3", "Eva");
    expect(mergePlans(gone, PLAN, { ...gone, people: [...gone.people, eva] })?.people).toEqual([...PLAN.people, eva]);
  });
  it("neither is written over where they changed the same one, or one needs what the other removed", () => {
    const longer = (weeks: number): SharedCrewPlan => ({
      ...PLAN,
      assignments: [{ ...on("a1", "p1", "048"), weeks }, on("a2", "p2", "048")],
    });
    expect(mergePlans(PLAN, longer(3), longer(4))).toBeNull();
    const without: SharedCrewPlan = { ...PLAN, people: [PLAN.people[0] as PlanPerson], assignments: [on("a1", "p1", "048")] };
    expect(mergePlans(PLAN, { ...PLAN, assignments: [...PLAN.assignments, on("a9", "p2", "050")] }, without)).toBeNull();
    expect(mergePlans(PLAN, without, longer(3))?.people).toHaveLength(1);
  });
});
