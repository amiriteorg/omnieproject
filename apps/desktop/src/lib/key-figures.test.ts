import { billing, parseDecimal } from "@omnie/finance";
import { desktopDa } from "@omnie/localization";
import { describe, expect, it } from "vitest";
import { contribution, contributionRatio, originalBudget } from "./contribution.ts";
import { company, portfolio } from "./demo/portfolio.ts";
import type { ProjectRow } from "./ipc.ts";
import {
  along,
  coverage,
  dgAxis,
  inAndOut,
  inKroner,
  keyFiguresReport,
  lookAt,
  margins,
  percentOf,
  portfolioNow,
  sharedSpan,
  spanOf,
  stadeNow,
} from "./key-figures.ts";
import { moneyFlow } from "./money-flow.ts";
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

// The audit of 2026-12-20, Charts 8: Nøgletal's three month charts on one span, so a month sits in one place in each.
describe("one span for the month charts", () => {
  it("runs from the earliest month any chart has to the latest", () => {
    expect(
      sharedSpan([
        { from: "2026-07", to: "2026-12" },
        { from: "2026-01", to: "2026-11" },
        { from: "2025-12", to: "2026-12" },
      ]),
    ).toEqual({ from: "2025-12", to: "2026-12" });
  });

  it("keeps the newest 24 months at most, and leaves out a chart that isn't shown", () => {
    expect(sharedSpan([{ from: "2023-01", to: "2026-12" }, null])).toEqual({ from: "2025-01", to: "2026-12" });
    expect(sharedSpan([null, null])).toBeNull();
  });

  it("takes a list's span from its first and last month", () => {
    expect(spanOf([{ month: "2026-01" }, { month: "2026-02" }, { month: "2026-03" }])).toEqual({ from: "2026-01", to: "2026-03" });
    expect(spanOf([])).toBeNull();
  });

  it("lays money in and out on the span given: blank months before and after its own, nothing left outside", () => {
    const milestone = (due: string, amount: string, invoice: string | null = null) => ({
      id: due,
      name: due,
      phase: null,
      due,
      amount,
      changeOrder: null,
      invoice,
    });
    const plans = [{ milestones: [milestone("2026-03-10", "1000", "F1"), milestone("2026-05-01", "500")] }];
    const own = inAndOut(plans, [], "2026-04-15");
    expect(own.months.map((m) => m.month)).toEqual(["2026-03", "2026-04", "2026-05"]);
    const laid = inAndOut(plans, [], "2026-04-15", 11, 12, { from: "2026-01", to: "2026-06" });
    expect(laid.months.map((m) => m.month)).toEqual(["2026-01", "2026-02", "2026-03", "2026-04", "2026-05", "2026-06"]);
    expect(laid.months.map((m) => [m.invoiced.toFixed(), m.planned.toFixed()])).toEqual([
      ["0", "0"],
      ["0", "0"],
      ["1000", "0"],
      ["0", "0"],
      ["0", "500"],
      ["0", "0"],
    ]);
    expect([laid.earlier, laid.later]).toEqual([0, 0]);
    // A span shorter than its months: what is outside is counted, as it is outside its own window.
    const cut = inAndOut(plans, [], "2026-04-15", 11, 12, { from: "2026-04", to: "2026-06" });
    expect([cut.earlier, cut.later]).toEqual([1, 0]);
  });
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

  it("says how many projects it is of where an open one is left out, never for one closed or with nothing sold", () => {
    const rows = m.rows.length;
    expect(coverage(m, list.projects)).toEqual({ counted: rows, all: rows + 1 });
    const closed = list.projects.map((p) => (p.number === "52" && p.economic ? { ...p, economic: { ...p.economic, closed: true } } : p));
    expect(coverage(margins(closed), closed)).toBeNull();
    const all = list.projects.filter((p) => p.plan);
    expect(coverage(margins(all), all)).toBeNull();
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

  // The QC of 2026-12-20: Solgt was 14.155.800 on Nøgletal and 14.395.800 on Projekter, the project without a Budgetark
  // left out of one. Solgt is now the same sum in both places; DG and DB stay on the projects whose DG is known.
  it("says as sold what Projekter says: every project whose approved revenue is known", () => {
    const all = list.projects.reduce((a, p) => (p.revenue.state === "known" ? a.plus(d(p.revenue.amount)) : a), d("0"));
    expect(now.approved.toFixed(2)).toBe(all.toFixed(2));
    expect([now.approvedCounted, now.approvedLeftOut]).toEqual([list.projects.length, 0]);
    expect(now.approved.gt(now.revenue)).toBe(true);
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

describe("lookAt", () => {
  // The QC of 2026-12-20: "Omkostningerne er over budget" said no amount; Projekter's row and the project's page do.
  it("says by how much a project is over its budget, as its page does", () => {
    const got = lookAt({ projects: list.projects, margins: margins(list.projects), plans: [], stades: [], firms: [], today: "2026-12-15" });
    const over = list.projects.filter((p) => p.status === "over-budget");
    expect(over.length).toBeGreaterThan(0);
    for (const p of over) {
      const item = got.find((g) => g.number === p.number)?.items.find((i) => i.kind === "over-budget");
      const by = item?.kind === "over-budget" ? (item.by?.toFixed(2) ?? null) : "missing";
      expect(by).toBe(p.budgetLeft.state === "known" ? d(p.budgetLeft.amount).abs().toFixed(2) : null);
    }
  });
});

describe("inKroner", () => {
  // Found fixing 10b's currencies (2026-12-21): Ind og ud added a plan in EUR to the kroner and showed the sum as kr.
  it("counts kroner only, and sets each record in another currency apart, which At se på then names", () => {
    const row = (id: string, project: string, currency: "DKK" | "EUR", amount: string) => ({
      id,
      project,
      currency,
      milestones: [{ id: "m1", name: "R", phase: null, due: "2026-12-20", amount, changeOrder: null, invoice: null }],
    });
    const plans = [row("p-dkk", "017", "DKK", "4000"), row("p-eur", "018", "EUR", "800")];
    const stades = [{ head: { id: "s-sek", project: "019" }, stade: { currency: "SEK" as const } }];
    const firms = [{ firm: { head: { id: "f-nok", project: "020" }, body: { currency: "NOK" as const, name: "Testfirma" } } }];
    const counted = inKroner({ plans, stades, firms });
    expect(counted.plans.map((p) => p.id)).toEqual(["p-dkk"]);
    expect([counted.stades, counted.firms]).toEqual([[], []]);
    expect(counted.apart).toEqual([
      { what: "payment-plan", id: "p-eur", project: "018", currency: "EUR" },
      { what: "stade", id: "s-sek", project: "019", currency: "SEK" },
      { what: "subcontract", id: "f-nok", project: "020", currency: "NOK", firm: "Testfirma" },
    ]);
    // Ind og ud from the kroner alone: the EUR plan's 800 isn't in it.
    expect(inAndOut(counted.plans, [], "2026-12-15").months.map((m) => m.planned.toFixed())).toEqual(["4000"]);
    const said = lookAt({
      projects: [],
      margins: margins([]),
      plans: [],
      stades: [],
      firms: [],
      apart: counted.apart,
      today: "2026-12-15",
    });
    expect(said.map((p) => [p.number, p.items.map((i) => i.kind)])).toEqual([
      ["018", ["other-currency"]],
      ["019", ["other-currency"]],
      ["020", ["other-currency"]],
    ]);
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

  // The usability test of 2026-12-22: the file said 0 invoiced in November where Tidslinje's said 875.000, as only half the
  // projects have a payment plan and nothing in it said so; and an instalment without a date was nowhere in it.
  it("says whose invoicing Ind og ud has, gives the others' sheet, and keeps the instalments without a date", () => {
    const all = { sheet: "Alle projekter", title: null, header: ["Måned"], rows: [], notes: [], freezeColumns: 0 };
    const month = { month: "2026-11", invoiced: d("0"), planned: d("0"), overdue: d("0"), approved: d("0"), waiting: d("0"), held: d("0") };
    const base = { figures, margins: m, inOut: [month], money: null, lookAt: null };
    const report = keyFiguresReport(k, {
      ...base,
      undated: { invoiced: d("1000"), planned: d("2500.5") },
      planned: { plans: 4, projects: 8 },
      all,
    });
    const inOut = report.tables.find((t) => t.sheet === k.export.sheetInOut);
    expect(inOut?.header.slice(1, 3)).toEqual(["Faktureret (betalingsplaner)", "Planlagt (betalingsplaner)"]);
    expect(inOut?.rows.at(-1)?.cells).toEqual([
      { kind: "text", text: "Uden dato" },
      { kind: "amount", amount: "1000" },
      { kind: "amount", amount: "2500.5" },
      null,
      null,
      null,
    ]);
    expect(inOut?.notes.at(-1)).toBe("4 af 8 projekter har en betalingsplan. De andres fakturering er på arket Alle projekter.");
    expect(report.tables.at(-1)).toBe(all);
    // Nothing to say where every project has a plan and every instalment a date.
    const plain = keyFiguresReport(k, { ...base, undated: null, planned: { plans: 8, projects: 8 }, all: null }).tables.find(
      (t) => t.sheet === k.export.sheetInOut,
    );
    expect([plain?.rows.length, plain?.notes.length]).toEqual([1, 2]);
  });

  it("has a row for each project's sale, its costs by kind and its DB, which add up", () => {
    const of = moneyFlow(list.projects, m);
    const kinds = of.kinds.map((kind) => kind.label ?? kind.of);
    const report = keyFiguresReport(k, { figures, margins: m, flow: { of, kinds }, inOut: null, money: null, lookAt: null });
    const table = report.tables.find((t) => t.sheet === k.export.sheetFlow);
    expect(table?.header).toEqual([k.export.project, k.export.projectName, k.export.revenue, ...kinds, k.export.expectedDb]);
    expect(table?.rows).toHaveLength(of.projects.length);
    for (const r of table?.rows ?? []) {
      const [sold = d("0"), ...parts] = r.cells.flatMap((c) => (c?.kind === "amount" ? [d(c.amount)] : []));
      expect(Math.abs(Number(parts.reduce((a, b) => a.plus(b), d("0")).minus(sold)))).toBeLessThan(0.05);
    }
  });

  it("has only the figures and DG per project without records", () => {
    const report = keyFiguresReport(k, { figures, margins: m, inOut: null, money: null, lookAt: null });
    expect(report.tables.map((t) => t.sheet)).toEqual([k.export.sheetFigures, k.export.sheetMargins]);
  });
});
