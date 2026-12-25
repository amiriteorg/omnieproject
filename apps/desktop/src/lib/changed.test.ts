import { describe, expect, it } from "vitest";
import { changedBetween } from "./changed.ts";
import { company, portfolio } from "./demo/portfolio.ts";

const NOW = new Date("2026-12-18T10:00:00+01:00");
const list = portfolio(company(NOW), new Map(), NOW);

describe("what reading again brought", () => {
  it("is nothing where every figure is as it was, however much later it was read", () => {
    expect(changedBetween(list, portfolio(company(NOW), new Map(), new Date(NOW.getTime() + 60_000)))).toEqual([]);
  });

  it("names the projects whose figures moved, that came and that went", () => {
    const [first, second, ...rest] = list.projects;
    if (!first || !second) throw new Error();
    const spent = { ...first, costToDate: { state: "known", amount: "1", source: "economic" } as const };
    const came = { ...second, key: "plan:900", name: "Eksempelvej 9" };
    expect(changedBetween(list, { ...list, projects: [spent, came, ...rest] })).toEqual([first.name, "Eksempelvej 9", second.name]);
  });
});
