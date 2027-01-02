import { describe, expect, it } from "vitest";
import type { BudgetSteps, CostFigures, Figure, SheetValue } from "../ipc.ts";
import { company, crew, economicProject, money, phases, portfolio, toOre, totals } from "./portfolio.ts";
import { demoView } from "./sheet.ts";

// The demo's invented company must read as the Rust side's answers do: every figure exact, each total the sum of what it
// totals, every status by overview.rs's rule. A demo whose figures don't add up would show the app wrong.

const NOW = new Date("2026-12-18T10:00:00+01:00");
const c = company(NOW);
const list = portfolio(c, new Map(), NOW);
const ore = (v: SheetValue | Figure | undefined): bigint => {
  if (v && "amount" in v) return toOre(v.amount);
  throw new Error(`not an amount: ${JSON.stringify(v)}`);
};
const left = (f: CostFigures) => ore(f.budget) - ore(f.toDate) === ore(f.left);

describe("money", () => {
  it.each([
    [0n, "0"],
    [5n, "0.05"],
    [50n, "0.5"],
    [123456n, "1234.56"],
    [-9045050n, "-90450.5"],
    [100n, "1"],
  ])("writes %s øre as %s, and reads it back", (value, text) => {
    expect(money(value)).toBe(text);
    expect(toOre(text)).toBe(value);
  });
});

describe("the demo company", () => {
  it("has its Budgetarks and an e-conomic project without one", () => {
    expect(list.projects.filter((r) => r.plan).length).toBe(7);
    expect(list.projects.filter((r) => !r.plan).map((r) => r.number)).toEqual(["52"]);
    expect(list.unpaired.map((u) => u.number)).toEqual(["52"]);
  });

  // The QC of 2026-12-20: Fejl i Budgetark named "Glas (celle H19)", a cell the demo's workbook doesn't have (A–E, 21 rows).
  it("names a problem's cell where the workbook the viewer opens has it: the line's Til dato", () => {
    const withProblem = c.made.filter(({ plan }) => plan.problems.length > 0);
    expect(withProblem.length).toBeGreaterThan(0);
    for (const { plan } of withProblem) {
      for (const problem of plan.problems) {
        const cell = problem.cell ?? "";
        expect(cell).toMatch(/^G\d+$/);
        const rows = demoView(plan, 0).sheet?.rows ?? [];
        const row = rows[Number(cell.slice(1)) - 1] ?? [];
        expect(row[1]).toBe(problem.params.label);
        expect(rows[2]?.[6]).toBe("Til dato");
      }
    }
  });

  it("adds up every sheet: lines to groups, groups to the total, left = budget less to date", () => {
    for (const { plan } of c.made) {
      const f = plan.finances;
      for (const g of f.groups) {
        expect(g.lines.reduce((a, l) => a + ore(l.figures.budget), 0n)).toBe(ore(g.total.budget));
        expect(g.lines.reduce((a, l) => a + ore(l.figures.toDate), 0n)).toBe(ore(g.total.toDate));
        for (const l of g.lines) expect(left(l.figures)).toBe(true);
        expect(left(g.total)).toBe(true);
      }
      expect(f.groups.reduce((a, g) => a + ore(g.total.budget), 0n)).toBe(ore(f.total.budget));
      expect(f.groups.reduce((a, g) => a + ore(g.total.toDate), 0n)).toBe(ore(f.total.toDate));
      expect(plan.costToDate).toBe(money(ore(f.total.toDate)));
      // Budget PROJEKT and what was regulated since come to the revised budget, line by line and in all.
      const own = (x: { steps?: BudgetSteps | undefined }) => ore(x.steps?.project) + (x.steps?.adjustment ? ore(x.steps.adjustment) : 0n);
      for (const l of f.groups.flatMap((g) => g.lines)) expect(own(l)).toBe(ore(l.figures.budget));
      expect(own({ steps: f.totalSteps })).toBe(ore(f.total.budget));
      expect(plan.costBudgetProject).toBe(money(ore(f.totalSteps?.project)));
      expect((f.income ?? []).filter((l) => l.signed).reduce((a, l) => a + ore(l.revised), 0n)).toBe(toOre(plan.revenue ?? ""));
    }
  });

  it("puts the cost to date in its months, and runs them up exactly", () => {
    for (const { plan } of c.made) {
      const f = plan.finances;
      let cost = ore(f.beforeStart.cost);
      for (const m of f.months) {
        if (m.figures.cost.state === "amount") cost += ore(m.figures.cost);
        expect(ore(m.running.cost)).toBe(cost);
      }
      expect(cost).toBe(ore(f.total.toDate));
      // Recorded up to last month, never in a month still to come.
      for (const m of f.months) if (m.month && m.month >= "2026-12") expect(m.figures.cost.state).toBe("blank");
    }
  });

  it("invoices from the payment plan: its totals add up, and the months carry what was invoiced", () => {
    for (const { plan, invoiced } of c.made) {
      const p = plan.paymentPlan;
      if (!p) throw new Error("no payment plan");
      const all = p.items.reduce((a, it) => a + ore(it.exclVat), 0n);
      const done = p.items.reduce((a, it) => a + (it.invoice ? ore(it.invoice.amount) : 0n), 0n);
      expect(ore(p.total)).toBe(all);
      expect(ore(p.invoiced)).toBe(done);
      expect(ore(p.notInvoiced)).toBe(all - done);
      expect(done).toBe(invoiced);
      const last = plan.finances.months.at(-1);
      expect(last ? ore(last.running.revenue) : 0n).toBe(invoiced);
      for (const it of p.items) if (it.invoice?.date) expect(it.invoice.date < "2026-12-18").toBe(true);
    }
  });

  it("counts signed changes in Solgt and leaves the unsigned out, named", () => {
    for (const { plan } of c.made) {
      const contract = plan.paymentPlan?.contract?.amount;
      const signed = (plan.changeOrders?.items ?? []).filter((x) => x.signed).reduce((a, x) => a + ore(x.amount), 0n);
      expect(toOre(plan.revenue ?? "")).toBe(ore(contract) + signed);
      const unsigned = (plan.changeOrders?.items ?? []).filter((x) => !x.signed);
      expect(plan.unsigned.count).toBe(unsigned.length);
      expect(plan.unsigned.changes?.map((x) => x.label)).toEqual(unsigned.map((x) => x.label));
    }
  });

  it("gives each row its status by overview.rs's rule, and a mix of them", () => {
    for (const r of list.projects.filter((x) => x.plan)) {
      expect(ore(r.budgetLeft)).toBe(ore(r.costBudget) - ore(r.costToDate));
      expect(ore(r.leftToInvoice)).toBe(ore(r.revenue) - ore(r.invoiced));
    }
    const by = Object.fromEntries(list.projects.map((r) => [r.number, r.status]));
    expect(by).toEqual({
      "036": "over-budget",
      "038": "on-track",
      "039": "needs-attention",
      // Past its budget too, and closed in e-conomic: it has ended.
      "041": "closed",
      "044": "not-in-economic",
      "046": "on-track",
      "048": "on-track",
      "52": "no-budgetark",
    });
  });

  it("adds up the list's totals as overview::totals does", () => {
    expect(totals(list.projects)).toEqual(list.totals);
    const known = list.projects.filter((r) => r.revenue.state === "known");
    expect(list.totals.revenueCounted).toBe(known.length);
    expect(ore(list.totals.revenue)).toBe(known.reduce((a, r) => a + ore(r.revenue), 0n));
    expect(ore(list.totals.budgetLeft)).toBe(ore(list.totals.costBudget) - ore(list.totals.costToDate));
  });

  it("answers e-conomic's costs by type, adding up to the row's cost to date", () => {
    for (const r of list.projects.filter((x) => x.economic)) {
      const e = economicProject(r, "2026-12-18", NOW);
      expect(e.lines?.reduce((a, l) => a + toOre(l.amount), 0n)).toBe(ore(r.costToDate));
      expect(e.total).toBe(money(ore(r.costToDate)));
    }
  });

  it("answers a paired project's invoices one by one only when asked, adding up to its net invoiced, the newest still open", () => {
    let some = 0;
    for (const r of list.projects.filter((x) => x.economic)) {
      expect(economicProject(r, "2026-12-18", NOW).invoices).toBeNull();
      const items = economicProject(r, "2026-12-18", NOW, true).invoices ?? [];
      const net = r.invoiced.state === "known" ? toOre(r.invoiced.amount) : 0n;
      expect(
        items.reduce((a, i) => a + toOre(i.netAmount), 0n),
        r.number,
      ).toBe(net);
      expect(items.map((i) => Number(i.number))).toEqual(items.map((i) => Number(i.number)).sort((a, b) => a - b));
      for (const [n, i] of items.entries()) {
        expect(i.date <= "2026-12-18" && i.dueDate !== null && i.dueDate > i.date).toBe(true);
        expect(i.remainder).toBe(n === items.length - 1 ? i.grossAmount : "0");
      }
      if (items.length > 1) some += 1;
    }
    expect(some).toBeGreaterThan(0);
  });

  it("books a Budgetark project's costs mostly under its own line numbers, and the rest apart", () => {
    const r = list.projects.find((x) => x.economic && x.plan);
    expect(r).toBeDefined();
    if (!r?.plan) return;
    const e = economicProject(r, "2026-12-18", NOW);
    const numbers = new Set(r.plan.finances.groups.flatMap((g) => g.lines).map((l) => l.number));
    const matched = (e.lines ?? []).filter((l) => numbers.has(l.number));
    expect(matched.length).toBeGreaterThan(3);
    expect((e.lines ?? []).filter((l) => !numbers.has(l.number)).map((l) => l.number)).toContain("1090");
  });

  it("pairs by hand, and unpairs", () => {
    const unpaired = portfolio(c, new Map([["036", null]]), NOW);
    expect(unpaired.projects.find((r) => r.number === "036")?.economic).toBeNull();
    expect(unpaired.unpaired.map((u) => u.number)).toContain("36");
    const paired = portfolio(c, new Map([["044", "52"]]), NOW);
    expect(paired.projects.find((r) => r.number === "044")?.economic?.number).toBe("52");
    expect(paired.unpaired).toEqual([]);
  });

  it("keeps phases, the crew plan and its dates in the past or around now", () => {
    for (const p of phases(NOW).changes) expect(p.from <= "2026-12-18").toBe(true);
    const plan = crew(NOW);
    for (const a of plan.assignments) expect(plan.people.some((p) => p.id === a.person)).toBe(true);
  });
});
