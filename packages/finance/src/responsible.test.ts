import { describe, expect, it } from "vitest";
import { NO_RESPONSIBLE, readResponsible, responsibleProblem, saidOf, withResponsible } from "./responsible.ts";

const CALC = "11111111-2222-4333-8444-555555555555";
const problems = (body: unknown) => {
  const read = readResponsible(body);
  return read.ok ? [] : read.problems.map((p) => `${p.path}:${p.problem}`);
};

describe("who is responsible", () => {
  it("reads back what it keeps", () => {
    const body = {
      format: 1,
      projects: [{ project: "036", manager: "u1", seller: null }],
      quotes: [{ calculation: CALC, seller: "u2" }],
    };
    const read = readResponsible(body);
    expect(read.ok && read.responsible).toEqual(body);
    expect(problems(NO_RESPONSIBLE)).toEqual([]);
  });

  it("refuses a name, anything it doesn't know, and a project or quote said twice", () => {
    const p = { project: "036", manager: "u1", seller: null };
    expect(problems({ format: 1, projects: [{ ...p, manager: "Anna Bech" }], quotes: [] })).toEqual(["projects[0].manager:not-text"]);
    expect(problems({ format: 1, projects: [{ ...p, name: "Anna" }], quotes: [] })).toEqual(["projects[0].name:unknown"]);
    expect(problems({ format: 1, projects: [p, p], quotes: [] })).toEqual(["projects[1].project:duplicate"]);
    expect(problems({ format: 1, projects: [{ project: "036", manager: "u1" }], quotes: [] })).toEqual(["projects[0].seller:missing"]);
    const q = { calculation: CALC, seller: "u2" };
    expect(problems({ format: 1, projects: [], quotes: [q, q] })).toEqual(["quotes[1].calculation:duplicate"]);
    expect(problems({ format: 1, projects: [], quotes: [{ ...q, seller: null }] })).toEqual(["quotes[0].seller:missing"]);
    expect(problems({ format: 1, projects: [], quotes: [{ calculation: "x", seller: "u2" }] })).toEqual(["quotes[0].calculation:not-text"]);
    expect(problems({ format: 2, projects: [], quotes: [] })).toEqual(["format:unknown"]);
    expect(problems(null)).toEqual([":unknown"]);
  });

  it("changes one thing and leaves the rest, and keeps no one where no one is said", () => {
    const manager = { of: "project", project: "036", role: "manager", person: "u1" } as const;
    const one = withResponsible(NO_RESPONSIBLE, manager);
    const two = withResponsible(one, { of: "project", project: "036", role: "seller", person: "u2" });
    expect(two.projects).toEqual([{ project: "036", manager: "u1", seller: "u2" }]);
    expect(saidOf(two, manager)).toBe("u1");
    const three = withResponsible(two, { ...manager, person: null });
    expect(three.projects).toEqual([{ project: "036", manager: null, seller: "u2" }]);
    expect(withResponsible(three, { of: "project", project: "036", role: "seller", person: null })).toEqual(NO_RESPONSIBLE);
    const quote = { of: "quote", calculation: CALC, person: "u2" } as const;
    expect(saidOf(withResponsible(two, quote), quote)).toBe("u2");
    expect(withResponsible(withResponsible(two, quote), { ...quote, person: null })).toEqual(two);
  });

  it("is the organization's one", () => {
    expect(responsibleProblem(null, [])).toBeNull();
    expect(responsibleProblem(null, ["r1"])).toBe("responsible-exists");
    expect(responsibleProblem("r1", ["r1"])).toBeNull();
  });
});
