import { budgetFigures, changeOrderFigures, type ProjectBudget, type ProjectChangeOrder, parseDecimal } from "@omnie/finance";
import { describe, expect, it } from "vitest";
import type { KeptBudget } from "./budget.ts";
import type { KeptChangeOrder } from "./change-order.ts";
import { type HandoverRecords, handovers, isApproval } from "./handovers.ts";
import { withSoldJobs } from "./job-names.ts";
import type { KeptPlan, SoldCalculation } from "./payment-plan-record.ts";
import type { Sale } from "./quotes.ts";
import type { RecordHead } from "./records.ts";

// Invented records only.

const at = "2026-12-01T10:00:00.000Z";
const head = (id: string, project: string | null, approved: boolean, title = id): RecordHead => ({
  kind: "any",
  id,
  project,
  title,
  version: 1,
  state: approved ? "approved" : "draft",
  createdAt: at,
  createdBy: "u1",
  updatedAt: at,
  updatedBy: "u1",
  approvedAt: approved ? at : null,
  approvedBy: approved ? "u1" : null,
  approvedRole: approved ? "finance" : null,
  approvedNote: null,
});
const budget = (id: string, project: string, approved: boolean, some: Partial<ProjectBudget> = {}): KeptBudget => {
  const b: ProjectBudget = {
    format: 1,
    currency: "DKK",
    stage: "original",
    basis: { kind: "calculation", id: "calc", version: 1 },
    revenue: "100000",
    lines: [{ number: "1", name: "Montage", cost: "70000" }],
    reason: "",
    ...some,
  };
  return { head: head(id, project, approved), budget: b, figures: budgetFigures(b) };
};
const revising = (of: string, some: Partial<ProjectBudget> = {}): Partial<ProjectBudget> => ({
  stage: "revision",
  basis: { kind: "budget", id: of, version: 1 },
  reason: "Tillæg",
  ...some,
});
const order = (id: string, signed: boolean, some: Partial<ProjectChangeOrder> = {}): KeptChangeOrder => {
  const o: ProjectChangeOrder = {
    format: 1,
    currency: "DKK",
    number: id,
    state: "submitted",
    description: "Ekstra",
    revenue: "36000",
    lines: [{ number: "1", name: "Montage", cost: "24000" }],
    ...some,
  };
  return { head: head(id, "101", signed), order: o, figures: changeOrderFigures(o) };
};
const sale = (id: string, toApprove: boolean): Sale => ({
  head: head(id, "101", !toApprove, "Nyt tag"),
  stage: "won",
  value: "451200",
  price: null,
  customer: "Boligselskabet",
  number: null,
  quote: { format: 1, stage: "won", followUp: null, sent: null, decided: null, source: null } as unknown as Sale["quote"],
  kept: null,
  unread: false,
  changed: false,
  toApprove,
  decidedOn: null,
  due: false,
});
const plan = (project: string, orders: readonly (string | null)[]) =>
  ({
    head: head(`plan-${project}`, project, false),
    plan: { currency: "DKK", milestones: orders.map((changeOrder, i) => ({ id: String(i), changeOrder })) },
  }) as unknown as KeptPlan;
const sold = (project: string | null): SoldCalculation => ({
  head: head("calc", project, true, "Nyt tag"),
  currency: "DKK",
  price: parseDecimal("451200"),
  vatPercent: null,
  termsDays: null,
});

const nothing: HandoverRecords = { sales: [], budgets: [], calculations: [], changeOrders: [], plans: [], sold: [] };
const kinds = (some: Partial<HandoverRecords>, role: string | null, projects: Parameters<typeof handovers>[2] = []) =>
  handovers({ ...nothing, ...some }, role, projects).map((h) => h.kind);

describe("the job handed on (lib/handovers.ts)", () => {
  it("a won quote waits for who approves, not for who sold it", () => {
    const sales = [sale("a", true), sale("b", false)];
    expect(kinds({ sales }, "management")).toEqual(["approve-quote"]);
    expect(kinds({ sales }, "finance")).toEqual(["approve-quote"]);
    for (const role of ["sales", "project-manager", "auditor", "fitter", null]) expect(kinds({ sales }, role)).toEqual([]);
  });

  it("a sold job waits for its budget, by who makes budgets, with its price", () => {
    const some = { calculations: [head("calc", "101", true, "Nyt tag"), head("other", "102", false)], sold: [sold("101")] };
    const found = handovers({ ...nothing, ...some }, "project-manager", []);
    expect(found).toMatchObject([{ kind: "make-budget", sold: { id: "calc", project: "101", title: "Nyt tag" } }]);
    expect(found[0]?.kind === "make-budget" && found[0].price?.toFixed()).toBe("451200");
    expect(kinds(some, "sales")).toEqual([]);
    // Begun, it waits for its approval instead.
    expect(kinds({ ...some, budgets: [budget("b", "101", false)] }, "project-manager")).toEqual([]);
    expect(kinds({ ...some, budgets: [budget("b", "101", false)] }, "finance")).toEqual(["approve-budget"]);
  });

  it("asks for no budget where the project's Budgetark is its budget", () => {
    const some = { calculations: [head("calc", "101", true)], sold: [sold("101")] };
    const sheet = { rows: [] } as unknown as NonNullable<Parameters<typeof handovers>[2][number]["plan"]>;
    expect(kinds(some, "management", [{ number: "101", plan: sheet }])).toEqual([]);
    expect(kinds(some, "management", [{ number: "101", plan: null }])).toEqual(["make-budget"]);
  });

  it("a budget to approve is called what the job was sold as; one of a budget no longer in force isn't asked about", () => {
    const calculations = [head("calc", null, true, "Nyt tag")];
    const found = handovers({ ...nothing, calculations, budgets: [budget("b", "101", false)] }, "management", []);
    expect(found).toMatchObject([{ kind: "approve-budget", title: "Nyt tag" }]);
    const budgets = [
      budget("first", "101", true),
      budget("late", "101", true, revising("first")),
      budget("old", "101", false, revising("first")),
    ];
    expect(kinds({ budgets }, "management")).toEqual([]);
  });

  it("signed change orders wait for the budget and for the plan, each until it takes them in", () => {
    const some = { budgets: [budget("b", "101", true)], changeOrders: [order("1", true), order("2", false)], plans: [plan("101", [null])] };
    const found = handovers({ ...nothing, ...some }, "project-manager", []);
    expect(found).toMatchObject([
      { kind: "orders-in-budget", project: "101", orders: [{ head: { id: "1" } }] },
      { kind: "orders-in-plan", orders: [{ head: { id: "1" } }] },
    ]);
    expect(found.map((h) => ("cost" in h ? h.cost.toFixed() : "price" in h ? h.price?.toFixed() : null))).toEqual(["24000", "36000"]);
    // A revision begun with it: nothing more for the project manager to do, and one to approve for who may.
    const revision = budget("r", "101", false, revising("b", { changeOrders: [{ id: "1", version: 1 }] }));
    expect(kinds({ ...some, budgets: [...some.budgets, revision] }, "project-manager")).toEqual(["orders-in-plan"]);
    expect(kinds({ ...some, budgets: [...some.budgets, revision] }, "management")).toEqual(["approve-budget", "orders-in-plan"]);
    expect(kinds({ ...some, plans: [plan("101", [null, "1"])] }, "project-manager")).toEqual(["orders-in-budget"]);
    // No plan at all is another thing to do; and one the customer pays nothing for has nothing to invoice.
    expect(kinds({ ...some, plans: [] }, "project-manager")).toEqual(["orders-in-budget"]);
    expect(kinds({ ...some, changeOrders: [order("1", true, { revenue: "0" })] }, "project-manager")).toEqual(["orders-in-budget"]);
    for (const role of ["sales", "auditor", null]) expect(kinds(some, role)).toEqual([]);
  });

  it("approvals are Godkend's, the rest is to be followed up", () => {
    const found = handovers({ ...nothing, sales: [sale("a", true)], calculations: [head("calc", "101", true)] }, "management", []);
    expect(found.filter(isApproval).map((h) => h.kind)).toEqual(["approve-quote"]);
  });
});

describe("a sold job's name (lib/job-names.ts)", () => {
  const projects = [{ number: "046", name: "Valby" }];
  it("is what it was sold as, until it is a project", () => {
    expect(withSoldJobs(projects, [head("c", "046", true, "Andet"), head("d", "101", true, " Nyt tag ")])).toEqual([
      { number: "046", name: "Valby" },
      { number: "101", name: "Nyt tag" },
    ]);
  });
  it("is found by its budget where the number was chosen there", () => {
    expect(withSoldJobs([], [head("calc", null, true, "Nyt tag")], [budget("b", "101", false)])).toEqual([
      { number: "101", name: "Nyt tag" },
    ]);
  });
  it("leaves the list as it is where every job is a project", () => {
    expect(withSoldJobs(projects, [head("c", null, true)])).toBe(projects);
  });
});
