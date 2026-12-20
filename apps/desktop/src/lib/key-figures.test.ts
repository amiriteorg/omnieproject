import { billing, parseDecimal } from "@omnie/finance";
import { desktopDa } from "@omnie/localization";
import { describe, expect, it } from "vitest";
import { contribution, contributionRatio, originalBudget } from "./contribution.ts";
import { company, portfolio } from "./demo/portfolio.ts";
import type { ProjectRow } from "./ipc.ts";
import { along, dgAxis, keyFiguresReport, margins, percentOf, portfolioNow, stadeNow } from "./key-figures.ts";
import type { StadeRow } from "./stade-record.ts";

// Nøgletal's figures (module 9), on the demo's invented company: each project's DG as its own page says it, the sums over
// the projects whose figures are known, and the ones left out counted, never taken for 0.

const NOW = new Date("2026-12-15T10:00:00+01:00");
const list = portfolio(company(NOW), new Map(), NOW);
const d = parseDecimal;
const withPlan = (row: ProjectRow, change: Partial<NonNullable<ProjectRow["plan"]>>): ProjectRow => ({
  ...row,
  key: `${row.key}-changed`,
  plan: row.plan ? { ...row.plan, ...change } : null,
});

describe("percentOf", () => {
  it.each([
    ["1", "3", "33.3"],
    ["2", "3", "66.7"],
    ["1", "16", "6.3"],
    ["-1", "16", "-6.3"],
    ["0", "5", "0"],
  ])("says %s of %s as %s %%, half away from zero", (part, whole, said) => {
    expect(percentOf(d(part), d(whole))?.toFixed(1)).toBe(d(said).toFixed(1));
  });

  it("has no share of nothing, or of less", () => {
    expect(percentOf(d("1"), d("0"))).toBeNull();
    expect(percentOf(d("1"), d("-10"))).toBeNull();
  });
});

describe("margins", () => {
  const m = margins(list.projects);

  it("leaves out the project without a Budgetark, and says why", () => {
    expect(m.leftOut.map((l) => [l.number, l.why])).toEqual([["52", "no-budgetark"]]);
    expect(m.rows).toHaveLength(list.projects.length - 1);
  });

  it("says each DG as sold as the project's page does", () => {
    for (const r of m.rows) {
      const plan = list.projects.find((p) => p.key === r.key)?.plan ?? null;
      expect(r.soldRatio.toFixed(1)).toBe(contributionRatio(contribution(plan), originalBudget(plan).revenue));
      expect(r.moved.toFixed(1)).toBe(r.expectedRatio.minus(r.soldRatio).toFixed(1));
    }
  });

  it("puts the most fallen first", () => {
    const moved = m.rows.map((r) => Number(r.moved.toFixed(1)));
    expect(moved).toEqual([...moved].sort((a, b) => a - b));
    expect(moved[0]).toBeLessThan(-2);
  });

  it("leaves out a Budgetark whose revenue can't be read, and one with nothing sold", () => {
    const first = list.projects.find((p) => p.plan) as ProjectRow;
    const got = margins([withPlan(first, { revenue: null }), withPlan(first, { revenue: "0", costBudgetProject: "0" })]);
    expect(got.rows).toEqual([]);
    expect(got.leftOut.map((l) => l.why)).toEqual(["unknown", "nothing-sold"]);
  });
});

describe("portfolioNow", () => {
  const m = margins(list.projects);
  const now = portfolioNow(list.projects, m);

  it("adds up the projects in DG per project, and DG on their summed revenue", () => {
    const revenue = m.rows.reduce((a, r) => a.plus(r.revenue), d("0"));
    const sold = m.rows.reduce((a, r) => a.plus(r.sold), d("0"));
    const expected = m.rows.reduce((a, r) => a.plus(r.expected), d("0"));
    expect(now.revenue.toFixed(2)).toBe(revenue.toFixed(2));
    expect(now.soldRatio?.toFixed(1)).toBe(percentOf(sold, revenue)?.toFixed(1));
    expect(now.expectedRatio?.toFixed(1)).toBe(percentOf(expected, revenue)?.toFixed(1));
    expect(now.moved?.toFixed(1)).toBe(now.expectedRatio?.minus(now.soldRatio ?? d("0")).toFixed(1));
    expect([now.counted, now.leftOut]).toEqual([m.rows.length, 1]);
  });

  it("counts invoicing only where both it and the approved revenue are known", () => {
    expect(now.invoicedCounted + now.invoicedLeftOut).toBe(list.projects.length);
    expect(now.invoicedShare?.toFixed(1)).toBe(percentOf(now.invoiced, now.invoicedOf)?.toFixed(1));
  });

  it("has no DG where nothing is known", () => {
    const none = portfolioNow([]);
    expect([none.soldRatio, none.expectedRatio, none.moved, none.invoicedShare]).toEqual([null, null, null, null]);
  });
});

describe("dgAxis", () => {
  it("starts near the lowest DG, not at 0, where every DG is well above it, a line at each step", () => {
    const [row] = margins(list.projects).rows;
    if (!row) throw new Error("no row");
    const axis = dgAxis([
      { ...row, soldRatio: d("19.3"), expectedRatio: d("13.3") },
      { ...row, soldRatio: d("22.7"), expectedRatio: d("20.1") },
    ]);
    expect(axis).toEqual({ from: 12, to: 24, ticks: [12, 14, 16, 18, 20, 22, 24] });
  });

  it("goes to 0 where a DG is near it", () => {
    const [row] = margins(list.projects).rows;
    if (!row) throw new Error("no row");
    const axis = dgAxis([{ ...row, soldRatio: d("18"), expectedRatio: d("3.5") }]);
    expect(axis).toEqual({ from: 0, to: 20, ticks: [0, 5, 10, 15, 20] });
  });

  it("is at least 5 points wide where every DG is the same", () => {
    const [row] = margins(list.projects).rows;
    if (!row) throw new Error("no row");
    const axis = dgAxis([{ ...row, soldRatio: d("18"), expectedRatio: d("18") }]);
    expect(axis.to - axis.from).toBeGreaterThanOrEqual(5);
    expect(axis.from).toBeLessThanOrEqual(18);
    expect(axis.to).toBeGreaterThanOrEqual(18);
  });

  it("goes below 0 for a DG below it, and draws each DG where it is", () => {
    const [row] = margins(list.projects).rows;
    if (!row) throw new Error("no row");
    const axis = dgAxis([{ ...row, expectedRatio: d("-12.5") }]);
    expect(axis.from).toBe(-15);
    expect(along(axis, d("-15"))).toBe(0);
    expect(along(axis, d(String(axis.to)))).toBe(100);
  });

  it("takes longer steps where the DGs are far apart, never more than 8 of them", () => {
    const [row] = margins(list.projects).rows;
    if (!row) throw new Error("no row");
    const wide = dgAxis([{ ...row, soldRatio: d("18.8"), expectedRatio: d("-72.7") }]);
    expect(wide).toEqual({ from: -80, to: 20, ticks: [-80, -60, -40, -20, 0, 20] });
    const wider = dgAxis([{ ...row, soldRatio: d("20"), expectedRatio: d("-950") }]);
    expect(wider.ticks.length - 1).toBeLessThanOrEqual(8);
    expect(wider.from).toBeLessThanOrEqual(-950);
  });

  it("has an axis with nothing on it", () => {
    expect(dgAxis([])).toEqual({ from: 0, to: 10, ticks: [0, 10] });
  });
});

describe("stadeNow", () => {
  const row = (month: string, earned: string, invoiced: string | null): StadeRow => ({
    month,
    percent: null,
    earned: d(earned),
    invoiced: invoiced === null ? null : { amount: d(invoiced), source: "sheet" },
    billing: invoiced === null ? null : billing(d(earned), d(invoiced)),
    note: "",
  });

  it("takes each project at its newest month, and counts the one whose invoicing isn't known", () => {
    const now = stadeNow([
      [row("2026-10", "100", "100"), row("2026-11", "300", "200")],
      [row("2026-11", "50", "80")],
      [row("2026-12", "70", null)],
      [],
    ]);
    expect([now.under.toFixed(), now.over.toFixed(), now.earned.toFixed(), now.invoiced.toFixed()]).toEqual(["100", "30", "350", "280"]);
    expect([now.counted, now.unknown, now.month]).toEqual([2, 1, "2026-12"]);
  });
});

describe("keyFiguresReport", () => {
  const m = margins(list.projects);
  const k = desktopDa.keyFigures;
  const figures = [{ label: k.sold, value: d("100"), unit: "kr" as const, note: "" }];

  it("has the figures, what to look at, DG per project with the ones left out said, and the months where records were read", () => {
    const report = keyFiguresReport(k, { figures, margins: m, inOut: [], money: [], lookAt: [{ number: "036", name: "A", what: "B" }] });
    expect(report.tables.map((t) => t.sheet)).toEqual([
      k.export.sheetFigures,
      k.export.sheetLookAt,
      k.export.sheetMargins,
      k.export.sheetInOut,
      k.export.sheetMoney,
    ]);
    expect(report.tables[2]?.rows).toHaveLength(m.rows.length);
    expect(report.tables[2]?.notes.some((n) => n.startsWith("52 ") && n.includes(k.export.noBudgetark))).toBe(true);
  });

  it("has only the figures and DG per project without records", () => {
    const report = keyFiguresReport(k, { figures, margins: m, inOut: null, money: null, lookAt: null });
    expect(report.tables.map((t) => t.sheet)).toEqual([k.export.sheetFigures, k.export.sheetMargins]);
  });
});
