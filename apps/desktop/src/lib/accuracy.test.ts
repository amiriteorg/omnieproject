import { parseDecimal } from "@omnie/finance";
import { describe, expect, it } from "vitest";
import { accuracy, lanes, reach } from "./accuracy.ts";
import { company, portfolio } from "./demo/portfolio.ts";
import { costEnds, forecastOf } from "./forecast.ts";
import type { CostGroup, Plan, ProjectRow, SheetValue } from "./ipc.ts";

const NOW = new Date("2026-12-15T10:00:00+01:00");
const list = portfolio(company(NOW), new Map(), NOW);
const d = parseDecimal;
const amount = (a: string): SheetValue => ({ state: "amount", amount: a });
const base = list.projects.find((p) => p.plan && p.economic) as ProjectRow & { plan: Plan };

type Group = readonly [label: string | null, planned: SheetValue | undefined, budget: string, spent: string, kind?: CostGroup["kind"]];
/** A project with a group of one line for each [label, Projektkalkyle, revised budget, spent]. */
const job = (number: string, closed: boolean, groups: readonly Group[], booked?: string): ProjectRow => {
  const sum = (at: 2 | 3) => groups.reduce((n, g) => n.plus(d(g[at])), d("0")).toFixed();
  const figures = (b: string, s: string) => ({ budget: amount(b), toDate: amount(s), left: amount(d(b).minus(d(s)).toFixed()) });
  return {
    ...base,
    key: number,
    number,
    name: `Job ${number}`,
    commitments: [],
    economic: { ...(base.economic as NonNullable<ProjectRow["economic"]>), closed },
    costToDate: { state: "known", amount: booked ?? sum(3), source: "economic" },
    plan: {
      ...base.plan,
      costBudgetProject: sum(2),
      finances: {
        ...base.plan.finances,
        groups: groups.map(([label, planned, b, s, kind = "sheet"]) => ({
          kind,
          label,
          lines: [{ number: null, name: label ?? kind, labour: false, figures: figures(b, s), steps: planned ? { project: planned } : {} }],
          total: figures(b, s),
        })),
        total: figures(sum(2), sum(3)),
      },
    },
  };
};
const kind = (a: ReturnType<typeof accuracy>, label: string) => a.kinds.find((k) => k.label === label);

describe("accuracy", () => {
  it("measures a closed project on what it spent, under as well as over", () => {
    const a = accuracy([
      job("1", true, [
        ["Stål", amount("1000"), "1000", "1100"],
        ["Glas", amount("400"), "400", "300"],
      ]),
    ]);
    expect(a.basis).toBe("closed");
    expect(a.counted).toBe(1);
    expect(kind(a, "Stål")?.ratio.toFixed()).toBe("10");
    expect(kind(a, "Glas")?.ratio.toFixed()).toBe("-25");
    expect(a.total?.ended.toFixed()).toBe("1400");
    expect(a.total?.ratio.toFixed()).toBe("0");
    // The most kroner over first.
    expect(a.kinds.map((k) => k.label)).toEqual(["Stål", "Glas"]);
  });

  it("counts the closed projects only, and shows one still going beside them where it is already off", () => {
    const a = accuracy([
      job("1", true, [["Stål", amount("1000"), "1000", "1100"]]),
      job("2", false, [["Stål", amount("1000"), "1000", "1500"]]),
      job("3", false, [["stål", amount("1000"), "1000", "200"]]),
    ]);
    expect(kind(a, "Stål")?.planned.toFixed()).toBe("1000");
    expect(kind(a, "Stål")?.jobs.map((j) => [j.number, j.closed, j.ratio.toFixed()])).toEqual([
      ["2", false, "50"],
      ["1", true, "10"],
    ]);
  });

  it("takes every project as expected now while none is closed: a kind can't be known to end below its budget", () => {
    const a = accuracy([
      job("2", false, [["Stål", amount("1000"), "1000", "1500"]]),
      job("3", false, [["Stål", amount("1000"), "1000", "200"]]),
    ]);
    expect(a.basis).toBe("going");
    expect(a.counted).toBe(2);
    expect(kind(a, "Stål")?.ended.toFixed()).toBe("2500");
    expect(kind(a, "Stål")?.ratio.toFixed()).toBe("25");
  });

  it("weighs the projects by their kroner, not by their percentages", () => {
    const a = accuracy([
      job("1", true, [["Stål", amount("9000"), "9000", "9000"]]),
      job("2", true, [["Stål", amount("1000"), "1000", "2000"]]),
    ]);
    expect(kind(a, "Stål")?.ratio.toFixed()).toBe("10");
  });

  it("measures from the first calculation, not the corrected budget", () => {
    const a = accuracy([job("1", true, [["Stål", amount("1000"), "1200", "1200"]])]);
    expect(kind(a, "Stål")?.ratio.toFixed()).toBe("20");
  });

  it("says apart what was never calculated, and counts it in the whole", () => {
    const a = accuracy([
      job(
        "1",
        true,
        [
          ["Stål", amount("1000"), "1000", "1000"],
          ["Leje", undefined, "50", "50"],
        ],
        "1080",
      ),
    ]);
    expect(kind(a, "Leje")).toBeUndefined();
    // 50 on a kind without a calculation, 30 in e-conomic on no line.
    expect(a.outside.toFixed()).toBe("80");
    expect(a.total?.ended.toFixed()).toBe("1080");
    expect(a.total?.ratio.toFixed()).toBe("8");
  });

  it("leaves out and names a project it can't measure, never taking it as 0", () => {
    const a = accuracy([
      job("1", true, [["Stål", amount("1000"), "1000", "1100"]]),
      job("7", true, [["Stål", { state: "error" }, "1000", "5000"]]),
      job("8", true, [["Stål", undefined, "1000", "5000"]]),
      { ...job("9", true, [["Stål", amount("1"), "1", "5"]]), costToDate: { state: "missing", reason: "overflow" } },
      { ...job("10", true, []), plan: null },
    ]);
    expect(a.leftOut).toEqual(["7", "8", "9"]);
    expect(a.counted).toBe(1);
    expect(a.total?.ratio.toFixed()).toBe("10");
  });

  it("leaves out one closed before anything was spent on it", () => {
    const a = accuracy([
      job("1", true, [["Stål", amount("1000"), "1000", "1100"]]),
      job("2", true, [["Stål", amount("1000"), "1000", "0"]], "0"),
    ]);
    expect([a.counted, a.leftOut]).toEqual([1, ["2"]]);
  });

  // Audit F12 (2026-12-26): 041 was 15,2 % here and 14,5 % on its own page.
  it("says a closed project ended where its own page does", () => {
    const closed = list.projects.filter((p) => p.economic?.closed);
    expect(closed.map((p) => p.number)).toEqual(["041"]);
    const cost = closed.reduce((n, p) => {
      const c = forecastOf(p).cost;
      return n.plus(c.state === "known" ? d(c.amount) : d("0"));
    }, d("0"));
    expect(accuracy(closed).total?.ended.toFixed()).toBe(cost.toFixed());
  });

  it("has nothing to say of no projects", () => {
    expect(accuracy([])).toMatchObject({ counted: 0, kinds: [], total: null, leftOut: [] });
  });

  it("adds up to the øre in the demo: every kind and what is outside them is what the counted projects ended at", () => {
    for (const projects of [
      list.projects,
      list.projects.map((p) => ({ ...p, economic: p.economic && { ...p.economic, closed: false } })),
      list.projects.map((p) => ({ ...p, economic: p.economic && { ...p.economic, closed: true } })),
    ]) {
      const a = accuracy(projects);
      expect(a.counted).toBeGreaterThan(0);
      const sum = a.kinds.reduce((n, k) => n.plus(k.ended), a.outside);
      expect(sum.toFixed()).toBe(a.total?.ended.toFixed());
      if (a.basis === "going") {
        const ends = projects.map((p) => costEnds(p.plan, p.costToDate, p.commitments)).filter((e) => e !== null);
        const all = ends.reduce((n, e) => e.groups.reduce((m, g) => m.plus(d(g)), n.plus(d(e.unplaced))), d("0"));
        expect(sum.toFixed()).toBe(all.toFixed());
      }
    }
  });
});

describe("reach", () => {
  const of = (...groups: (readonly [planned: string, spent: string])[]) =>
    reach(
      accuracy([
        job(
          "1",
          true,
          groups.map(([p, s], i): Group => [`Slags ${i}`, amount(p), p, s]),
        ),
      ]).kinds,
    );
  it("goes to the furthest bar or mark in kroner, whichever way it went", () => {
    expect(of(["100", "103"])).toBe(3);
    expect(of(["100", "112"], ["100", "77"])).toBe(23);
  });
  it("isn't set by a small kind that is far off in percent", () => {
    expect(of(["10000", "10600"], ["10", "50"])).toBe(600);
  });
  it("is never nothing", () => {
    expect(of(["100", "100"])).toBe(1);
  });
});

describe("lanes", () => {
  it("keeps marks apart on the line, and those at one place over and under it", () => {
    expect(lanes([10, 50, 90], 4)).toEqual([0, 0, 0]);
    expect(lanes([50, 51, 52, 60], 4)).toEqual([0, -1, 1, 0]);
    expect(lanes([52, 50], 4)).toEqual([-1, 0]);
    expect(lanes([50, 50, 50, 50], 4)).toEqual([0, -1, 1, 1]);
  });
});
