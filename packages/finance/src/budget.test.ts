import { describe, expect, it } from "vitest";
import {
  type BasisHead,
  basisProblem,
  budgetFigures,
  budgetFromCalculation,
  changeOrdersProblem,
  compareBudgets,
  newestApproved,
  type ProjectBudget,
  readBudget,
  rebaseRevision,
  revisionOf,
  type SignedChangeOrder,
  storedBudgetFigures,
  withChangeOrders,
  withoutChangeOrders,
} from "./budget.ts";
import { type Calculation, calculate } from "./calculation.ts";
import type { ProjectChangeOrder } from "./change-order.ts";

// Invented figures only. The totals are the plan's reference fixture (MASTER_PLAN §2.3): sold for 5,000,000 at a cost of
// 3,750,000, a DG of 25 %; with approved changes the revenue is 5,500,000 and the cost 4,300,000, a DG of 21.8181… %.

const CALC_ID = "0b9e41aa-0000-4000-8000-000000000001";
const BUDGET_ID = "0b9e41aa-0000-4000-8000-000000000002";

function original(): ProjectBudget {
  return {
    format: 1,
    currency: "DKK",
    stage: "original",
    basis: { kind: "calculation", id: CALC_ID, version: 3 },
    revenue: "5000000",
    lines: [
      { number: "1", name: "Montage", cost: "1250000" },
      { number: "2", name: "Stål", cost: "1800000.50" },
      { number: "12", name: "Glas", cost: "699999.50" },
    ],
    reason: "",
  };
}

const body = (b: ProjectBudget = original()) => JSON.parse(JSON.stringify(b));

describe("a project's budget (module 3)", () => {
  it("is read whole, and its cost, DB and DG are worked out here", () => {
    const read = readBudget(body());
    expect(read.ok).toBe(true);
    if (!read.ok) return;
    expect(read.budget).toEqual(original());
    expect(storedBudgetFigures(read.figures)).toEqual({ engine: "omnie-budget-1", cost: "3750000", margin: "1250000", ratio: "25" });
  });

  it("never takes the client's figures: they are worked out again", () => {
    const read = readBudget({ ...body(), figures: { cost: "1", margin: "4999999", ratio: "99.99" } });
    expect(read.ok && storedBudgetFigures(read.figures).ratio).toBe("25");
  });

  it("is read as strictly as a calculation: by path, nothing guessed", () => {
    const b = body();
    b.colour = "red";
    b.revenue = "-1";
    b.lines[1].number = "1";
    b.lines[2].cost = "1.005";
    b.lines.push({ number: "13", name: "x".repeat(201), cost: "0" });
    b.basis.version = 0;
    const read = readBudget(b);
    expect(read.ok ? [] : read.problems).toEqual(
      expect.arrayContaining([
        { path: "colour", problem: "unknown" },
        { path: "revenue", problem: "not-a-number" },
        { path: "lines.1.number", problem: "duplicate" },
        { path: "lines.2.cost", problem: "not-a-number" },
        { path: "lines.3.name", problem: "too-long" },
        { path: "basis.version", problem: "out-of-range" },
      ]),
    );
    expect(readBudget({ ...body(), lines: Array.from({ length: 201 }, (_, i) => ({ number: String(i), name: "", cost: "0" })) }).ok).toBe(
      false,
    );
    expect(readBudget({ ...body(), basis: { kind: "calculation", id: "../x", version: 1 } }).ok).toBe(false);
    expect(readBudget("budget").ok).toBe(false);
  });

  it("is an original made from a calculation, or a revision of a budget that says why", () => {
    expect(readBudget({ ...body(), basis: { kind: "budget", id: BUDGET_ID, version: 1 } })).toMatchObject({
      ok: false,
      problems: [{ path: "basis.kind", problem: "unknown" }],
    });
    const revision = { ...body(), stage: "revision", basis: { kind: "budget", id: BUDGET_ID, version: 2 } };
    expect(readBudget(revision)).toMatchObject({ ok: false, problems: [{ path: "reason", problem: "missing" }] });
    expect(readBudget({ ...revision, reason: "  " })).toMatchObject({ ok: false, problems: [{ path: "reason", problem: "missing" }] });
    const why = readBudget({ ...revision, reason: "Tillæg 1: ekstra altan på 4. sal.\nGodkendt af kunden." });
    expect(why.ok && why.budget.reason).toBe("Tillæg 1: ekstra altan på 4. sal.\nGodkendt af kunden.");
    expect(readBudget({ ...body(), stage: "forecast" }).ok).toBe(false);
  });

  it("has no DG for a revenue of 0, and says so rather than 0", () => {
    const read = readBudget({ ...body(), revenue: "0" });
    expect(read.ok && read.figures.ratio).toEqual({ known: false, reason: "zero-revenue" });
    expect(read.ok && storedBudgetFigures(read.figures)).toMatchObject({ margin: "-3750000", ratio: null });
  });
});

describe("the original budget a sold calculation makes", () => {
  function sold(): Calculation {
    return {
      format: 1,
      currency: "DKK",
      pricing: { rule: "margin", percent: "25", roundTo: "1" },
      budgetLines: [
        { number: "1", name: "Montage" },
        { number: "2", name: "Stål" },
        { number: "12", name: "Glas" },
      ],
      groups: [
        {
          id: "a",
          name: "Tagpap, 2 lag",
          count: "2",
          unit: "m²",
          lines: [
            { id: "a1", kind: "item", text: "Stål", quantity: "3", unit: "stk", unitCost: "333.3333", budgetLine: "2" },
            { id: "a2", kind: "item", text: "Montage", quantity: "1.5", unit: "timer", unitCost: "425", budgetLine: "1" },
          ],
        },
      ],
    };
  }

  it("is its price and its cost per budget line, to the øre, every line of the firm's kept", () => {
    const c = sold();
    const made = budgetFromCalculation(c, calculate(c), { id: CALC_ID, version: 4 }, "Rest");
    expect(made).toEqual({
      ok: true,
      budget: {
        format: 1,
        currency: "DKK",
        stage: "original",
        basis: { kind: "calculation", id: CALC_ID, version: 4 },
        // One unit costs 999.9999 + 637.5 = 1,637.4999; at a DG of 25 % that is 2,183.3332, to the krone 2,183, × 2.
        revenue: "4366",
        lines: [
          { number: "1", name: "Montage", cost: "1275" },
          // 2 × 999.9999 = 1,999.9998, to the øre.
          { number: "2", name: "Stål", cost: "2000" },
          { number: "12", name: "Glas", cost: "0" },
        ],
        reason: "",
      },
    });
    if (made.ok) expect(readBudget(JSON.parse(JSON.stringify(made.budget))).ok).toBe(true);
  });

  it("can't be made from a calculation with no price", () => {
    const c = sold();
    const free = { ...c, pricing: { rule: "fixed" as const, amount: "1000", roundTo: "1" as const }, groups: [] };
    expect(budgetFromCalculation(free, calculate(free), { id: CALC_ID, version: 1 }, "Rest")).toEqual({ ok: false, reason: "no-price" });
  });

  it("has cost on no budget line on a line of its own, last, with a number no other has: none of it is lost", () => {
    const c = sold();
    const loose: Calculation = {
      ...c,
      groups: c.groups.map((g) => ({ ...g, lines: g.lines.map((l) => (l.id === "a2" ? { ...l, budgetLine: null } : l)) })),
    };
    const made = budgetFromCalculation(loose, calculate(loose), { id: CALC_ID, version: 1 }, "Rest");
    if (!made.ok) throw new Error(made.reason);
    // Lines 1, 2 and 12 are the calculation's own.
    expect(made.budget.lines.at(-1)).toEqual({ number: "3", name: "Rest", cost: "1275" });
    expect(budgetFigures(made.budget).cost.toFixed()).toBe(calculate(loose).cost.toDecimalPlaces(2).toFixed());
    expect(readBudget(JSON.parse(JSON.stringify(made.budget))).ok).toBe(true);
  });

  it("from a small job priced without budget lines, is one line with all of it", () => {
    const c = sold();
    const plain: Calculation = {
      ...c,
      budgetLines: [],
      groups: c.groups.map((g) => ({ ...g, lines: g.lines.map((l) => ({ ...l, budgetLine: null })) })),
    };
    const made = budgetFromCalculation(plain, calculate(plain), { id: CALC_ID, version: 1 }, "Omkostninger");
    if (!made.ok) throw new Error(made.reason);
    expect(made.budget.lines).toEqual([{ number: "1", name: "Omkostninger", cost: "3275" }]);
    expect(readBudget(JSON.parse(JSON.stringify(made.budget))).ok).toBe(true);
  });
});

describe("a revision, and what it changes", () => {
  it("starts as the approved budget, as a revision of it, with a reason still to write", () => {
    expect(revisionOf(original(), { id: BUDGET_ID, version: 1 })).toEqual({
      ...original(),
      stage: "revision",
      basis: { kind: "budget", id: BUDGET_ID, version: 1 },
      reason: "",
    });
  });

  it("says each line's change, a line added or removed included, and DB and DG in total (the plan's fixture)", () => {
    const after: ProjectBudget = {
      ...revisionOf(original(), { id: BUDGET_ID, version: 1 }),
      revenue: "5500000",
      lines: [
        { number: "1", name: "Montage", cost: "1450000" },
        { number: "2", name: "Stål, galvaniseret", cost: "2000000.50" },
        { number: "4", name: "Stillads", cost: "849999.50" },
      ],
      reason: "Tillæg 1",
    };
    const compared = compareBudgets(original(), after);
    const text = (d: { toFixed(): string } | null) => (d === null ? null : d.toFixed());
    expect(compared.lines.map((l) => [l.number, l.name, text(l.before), text(l.after), text(l.change)])).toEqual([
      ["1", "Montage", "1250000", "1450000", "200000"],
      ["2", "Stål, galvaniseret", "1800000.5", "2000000.5", "200000"],
      ["4", "Stillads", null, "849999.5", "849999.5"],
      ["12", "Glas", "699999.5", null, "-699999.5"],
    ]);
    expect(text(compared.cost.after)).toBe("4300000");
    expect(text(compared.margin.change)).toBe("-50000");
    expect(compared.ratio.after?.toDecimalPlaces(6).toFixed()).toBe("21.818182");
    expect(compared.ratio.change?.toDecimalPlaces(6).toFixed()).toBe("-3.181818");
    expect(budgetFigures(after).margin.toFixed()).toBe("1200000");
    // A DG that isn't known has no change: never a change from or to 0.
    expect(compareBudgets({ ...original(), revenue: "0" }, after).ratio).toMatchObject({ before: null, change: null });
  });

  it("made from a budget revised since, has its changes moved onto the newest: each by the same amount, none lost", () => {
    const NEWEST_ID = "0b9e41aa-0000-4000-8000-000000000003";
    const base = revisionOf(original(), { id: BUDGET_ID, version: 1 });
    // Approved meanwhile: Tillæg 1 put 200,000 on line 1 and took line 12 out.
    const newest: ProjectBudget = {
      ...base,
      revenue: "5300000",
      lines: [
        { number: "1", name: "Montage", cost: "1450000" },
        { number: "2", name: "Stål", cost: "1800000.50" },
      ],
      reason: "Tillæg 1",
    };
    // Mine, made from the original: 100,000 more on line 1, line 2 renamed, a line 4 added, line 12 changed, revenue up.
    const mine: ProjectBudget = {
      ...base,
      revenue: "5250000",
      lines: [
        { number: "1", name: "Montage", cost: "1350000" },
        { number: "2", name: "Stål, galvaniseret", cost: "1800000.50" },
        { number: "4", name: "Stillads", cost: "80000" },
        { number: "12", name: "Glas", cost: "750000" },
      ],
      reason: "Tillæg 2",
    };
    const moved = rebaseRevision(base, mine, newest, { id: NEWEST_ID, version: 2 });
    expect(moved).toEqual({
      ...newest,
      basis: { kind: "budget", id: NEWEST_ID, version: 2 },
      revenue: "5550000",
      lines: [
        { number: "1", name: "Montage", cost: "1550000" },
        { number: "2", name: "Stål, galvaniseret", cost: "1800000.5" },
        // Then mine's own, in its order: line 4 added, and line 12, removed meanwhile but changed in mine, back as mine has
        // it, to be seen in the comparison.
        { number: "4", name: "Stillads", cost: "80000" },
        { number: "12", name: "Glas", cost: "750000" },
      ],
      reason: "Tillæg 2",
    });
    // A line mine removed goes, and one mine left alone stays as the newest has it.
    const removed = rebaseRevision(base, { ...base, lines: base.lines.filter((l) => l.number !== "2") }, newest, {
      id: NEWEST_ID,
      version: 2,
    });
    expect(removed.lines.map((l) => [l.number, l.cost])).toEqual([["1", "1450000"]]);
    expect(readBudget(body(moved)).ok).toBe(true);
  });
});

describe("what a budget is made from, checked against the store", () => {
  const calculation: BasisHead = { kind: "calculation", state: "approved", version: 3, project: "048" };
  const revision = { ...revisionOf(original(), { id: BUDGET_ID, version: 2 }), reason: "Tillæg 1" };
  const approvedBudget: BasisHead = { kind: "budget", state: "approved", version: 2, project: "048" };

  it("an original: the project's sold calculation, at the version approved, while the project has no budget", () => {
    expect(basisProblem(original(), "048", calculation, null)).toBeNull();
    // Sold before the project had its number: still its calculation.
    expect(basisProblem(original(), "048", { ...calculation, project: null }, null)).toBeNull();
    expect(basisProblem(original(), "048", null, null)).toBe("basis-missing");
    expect(basisProblem(original(), "048", { ...calculation, kind: "budget" }, null)).toBe("basis-missing");
    expect(basisProblem(original(), "048", { ...calculation, state: "draft" }, null)).toBe("basis-not-approved");
    expect(basisProblem(original(), "048", { ...calculation, version: 4 }, null)).toBe("basis-not-approved");
    expect(basisProblem(original(), "048", { ...calculation, project: "049" }, null)).toBe("basis-other-project");
    expect(basisProblem(original(), "048", calculation, { id: BUDGET_ID })).toBe("budget-exists");
  });

  it("a revision: the project's newest approved budget, never an older one or another project's", () => {
    expect(basisProblem(revision, "048", approvedBudget, { id: BUDGET_ID })).toBeNull();
    expect(basisProblem(revision, "048", approvedBudget, { id: "0b9e41aa-0000-4000-8000-000000000003" })).toBe("basis-not-newest");
    expect(basisProblem(revision, "048", approvedBudget, null)).toBe("basis-not-newest");
    expect(basisProblem(revision, "048", { ...approvedBudget, project: null }, { id: BUDGET_ID })).toBe("basis-other-project");
    expect(basisProblem(revision, "048", { ...approvedBudget, state: "draft" }, { id: BUDGET_ID })).toBe("basis-not-approved");
  });
});

describe("the project's budget now", () => {
  it("is the end of the chain of approved budgets, found by what each revises, never by a clock two approvals share", () => {
    const at = "2026-12-20T10:00:00Z";
    const chain = [
      { id: "rev-2", approvedAt: at, revises: "rev-1" },
      { id: "original", approvedAt: at, revises: null },
      { id: "rev-1", approvedAt: at, revises: "original" },
    ];
    expect(newestApproved(chain)?.id).toBe("rev-2");
    expect(newestApproved(chain.slice(1))?.id).toBe("rev-1");
    expect(newestApproved([])).toBeNull();
    // Two ends (a store read as it is): the one approved last.
    expect(newestApproved([...chain, { id: "fork", approvedAt: "2026-12-21T09:00:00Z", revises: "rev-1" }])?.id).toBe("fork");
  });
});

// ── Signed change orders taken in (module 4) ───────────────────────────────────────────────────────────────────────────

const CO_1 = "0c1e41aa-0000-4000-8000-000000000001";
const CO_2 = "0c1e41aa-0000-4000-8000-000000000002";
const CO_3 = "0c1e41aa-0000-4000-8000-000000000003";

function changeOrder(number: string, revenue: string, lines: ProjectChangeOrder["lines"]): ProjectChangeOrder {
  return { format: 1, currency: "DKK", number, state: "submitted", description: "", revenue, lines };
}
const signed = (id: string, version: number, order: ProjectChangeOrder): SignedChangeOrder => ({ ref: { id, version }, order });
// The plan's approved changes: 500,000 more revenue at 550,000 more cost, on a line the budget has and on one it hasn't.
const extraBalcony = signed(
  CO_1,
  2,
  changeOrder("AS-1", "450000", [
    { number: "1", name: "Montage", cost: "150000" },
    { number: "14", name: "Kran", cost: "250000" },
  ]),
);
const glassInstead = signed(CO_2, 1, changeOrder("AS-2", "50000", [{ number: "12", name: "Glas", cost: "150000" }]));
const revision = () => revisionOf(original(), { id: BUDGET_ID, version: 1 });

describe("a budget's signed change orders (module 4)", () => {
  it("a budget kept before change orders reads as it was, and is written as it was: no change orders named", () => {
    const read = readBudget(body());
    expect(read.ok && "changeOrders" in read.budget).toBe(false);
    // Named as none: the same, left out.
    const none = readBudget({ ...body(), changeOrders: [] });
    expect(none.ok && "changeOrders" in none.budget).toBe(false);
  });

  it("takes them in: the price on the revenue, each cost on its line, a line it hasn't added with the change order's name", () => {
    const b = withChangeOrders(revision(), [extraBalcony, glassInstead]);
    expect(b.revenue).toBe("5500000");
    expect(b.lines.map((l) => [l.number, l.name, l.cost])).toEqual([
      ["1", "Montage", "1400000"],
      ["2", "Stål", "1800000.5"],
      ["12", "Glas", "849999.5"],
      ["14", "Kran", "250000"],
    ]);
    expect(b.changeOrders).toEqual([
      { id: CO_1, version: 2 },
      { id: CO_2, version: 1 },
    ]);
    // The plan's reference: 5,500,000 at a cost of 4,300,000.
    const f = budgetFigures(b);
    expect([f.cost.toFixed(), f.margin.toFixed()]).toEqual(["4300000", "1200000"]);
    // Read back as written.
    const read = readBudget(JSON.parse(JSON.stringify({ ...b, reason: "AS-1 og AS-2" })));
    expect(read.ok && read.budget.changeOrders).toEqual(b.changeOrders);
  });

  it("never counts one twice", () => {
    const once = withChangeOrders(revision(), [extraBalcony]);
    expect(withChangeOrders(once, [extraBalcony])).toBe(once);
    expect(withChangeOrders(revision(), [extraBalcony, extraBalcony]).revenue).toBe("5450000");
  });

  it("leaves out one in another currency than the budget's: amounts in two currencies are never added", () => {
    const inEuro = signed(CO_3, 1, { ...glassInstead.order, currency: "EUR" });
    expect(withChangeOrders(revision(), [inEuro])).toEqual(revision());
    expect(withChangeOrders(revision(), [inEuro, extraBalcony]).changeOrders).toEqual([{ id: CO_1, version: 2 }]);
  });

  it("are carried on by the next revision", () => {
    const approved = withChangeOrders(revision(), [extraBalcony]);
    expect(revisionOf(approved, { id: CO_3, version: 1 }).changeOrders).toEqual([{ id: CO_1, version: 2 }]);
  });

  it("takes one out again as it was taken in; a line only it added goes, one it added that was changed after stays", () => {
    const both = withChangeOrders(revision(), [extraBalcony, glassInstead]);
    const back = withoutChangeOrders(both, [extraBalcony], original());
    expect(back.revenue).toBe("5050000");
    expect(back.lines.map((l) => [l.number, l.cost])).toEqual([
      ["1", "1250000"],
      ["2", "1800000.5"],
      ["12", "849999.5"],
    ]);
    expect(back.changeOrders).toEqual([{ id: CO_2, version: 1 }]);
    // All taken out: none named, as before.
    expect("changeOrders" in withoutChangeOrders(back, [glassInstead], original())).toBe(false);
    // The crane's line changed by hand after: it stays, with what is left on it.
    const changed = { ...both, lines: both.lines.map((l) => (l.number === "14" ? { ...l, cost: "260000" } : l)) };
    expect(withoutChangeOrders(changed, [extraBalcony], original()).lines.find((l) => l.number === "14")?.cost).toBe("10000");
    // One it doesn't name: left alone.
    expect(withoutChangeOrders(revision(), [extraBalcony], original())).toEqual(revision());
  });

  it("is read strictly: each a record's ID and a version, once", () => {
    const read = readBudget({
      ...body(),
      changeOrders: [
        { id: CO_1, version: 2 },
        { id: CO_1, version: 3 },
        { id: "x", version: 1 },
        { id: CO_2, version: 0 },
        { id: CO_3, version: 1, more: 1 },
      ],
    });
    expect(read.ok ? [] : read.problems.map((p) => `${p.path} ${p.problem}`)).toEqual([
      "changeOrders.1.id duplicate",
      "changeOrders.2.id not-text",
      "changeOrders.3.version out-of-range",
      "changeOrders.4.more unknown",
    ]);
  });

  it("names only the project's signed change orders, at the version signed", () => {
    const b = withChangeOrders(revision(), [extraBalcony]);
    const head = (changes: Partial<BasisHead> = {}): BasisHead => ({
      kind: "change-order",
      state: "approved",
      version: 2,
      project: "048",
      ...changes,
    });
    const body = (changes: Partial<ProjectChangeOrder> = {}): unknown => ({ ...extraBalcony.order, ...changes });
    const problem = (h: BasisHead | null, kept: unknown = body()) =>
      changeOrdersProblem(b, "048", new Map([[CO_1, h ? { head: h, body: kept } : null]]));
    expect(problem(head())).toBeNull();
    expect(problem(null)).toBe("change-order-missing");
    expect(problem(head({ project: "051" }))).toBe("change-order-missing");
    expect(problem(head({ kind: "budget" }))).toBe("change-order-missing");
    expect(problem(head(), { format: 1 })).toBe("change-order-missing");
    expect(problem(head({ state: "draft" }))).toBe("change-order-unsigned");
    expect(problem(head({ version: 3 }))).toBe("change-order-unsigned");
    // Amounts in two currencies are never added: one in EUR isn't a DKK budget's.
    expect(problem(head(), body({ currency: "EUR" }))).toBe("change-order-currency");
    expect(changeOrdersProblem(revision(), "048", new Map())).toBeNull();
  });

  it("moved onto a newer budget, a change order both took in is counted once, and each's are named", () => {
    const base = original();
    const newest = withChangeOrders(revision(), [extraBalcony]);
    // Mine took in the same and another, from the older budget.
    const mine = withChangeOrders(revision(), [extraBalcony, glassInstead]);
    const orders = new Map([
      [CO_1, extraBalcony.order],
      [CO_2, glassInstead.order],
    ]);
    const moved = rebaseRevision(base, mine, newest, { id: CO_3, version: 1 }, orders);
    expect(moved.revenue).toBe("5500000");
    expect(moved.changeOrders).toEqual([
      { id: CO_1, version: 2 },
      { id: CO_2, version: 1 },
    ]);
    expect(budgetFigures(moved).cost.toFixed()).toBe("4300000");
  });
});
