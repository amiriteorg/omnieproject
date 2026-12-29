import {
  budgetFigures,
  budgetFromCalculation,
  calculate,
  changeOrderFigures,
  type ProjectBudget,
  type ProjectChangeOrder,
  parseDecimal,
  readCalculation,
  revisionOf,
} from "@omnie/finance";
import { desktopUi } from "@omnie/localization";
import { describe, expect, it } from "vitest";
import {
  addLine,
  budgetBar,
  budgetChains,
  budgetFlaws,
  budgetOf,
  budgetsInForce,
  changeOrdersBeside,
  type KeptBudget,
  readyForBudget,
  removeLine,
  revisionWith,
  sameBudget,
  setLine,
  setReason,
  setRevenue,
  soldTwice,
  tidyBudget,
} from "./budget.ts";
import type { KeptChangeOrder } from "./change-order.ts";
import { demoRecords } from "./demo/records.ts";
import type { RecordHead } from "./records.ts";

// Invented records only.

const id = (n: number) => `0b9e41aa-0000-4000-8000-${String(n).padStart(12, "0")}`;
const CALC = id(1);

function original(): ProjectBudget {
  return {
    format: 1,
    currency: "DKK",
    stage: "original",
    basis: { kind: "calculation", id: CALC, version: 2 },
    revenue: "100000",
    lines: [
      { number: "1", name: "Montage", cost: "40000" },
      { number: "2", name: "Stål", cost: "35000" },
    ],
    reason: "",
  };
}

function head(
  n: number,
  project: string | null,
  state: "draft" | "approved",
  approvedAt: string | null = null,
  kind = "budget",
): RecordHead {
  const at = "2026-12-01T10:00:00.000Z";
  return {
    kind,
    id: id(n),
    project,
    title: `Budget ${n}`,
    version: 1,
    state,
    createdAt: at,
    createdBy: "u1",
    updatedAt: at,
    updatedBy: "u1",
    approvedAt: state === "approved" ? (approvedAt ?? at) : null,
    approvedBy: state === "approved" ? "u1" : null,
    approvedRole: state === "approved" ? "finance" : null,
    approvedNote: state === "approved" ? "Ja" : null,
  };
}

const kept = (h: RecordHead, budget: ProjectBudget): KeptBudget => ({ head: h, budget, figures: budgetFigures(budget) });
const revision = (of: number, changes: Partial<ProjectBudget> = {}): ProjectBudget => ({
  ...revisionOf(original(), { id: id(of), version: 1 }),
  reason: "Tillæg",
  ...changes,
});

describe("a budget being worked on (module 3)", () => {
  it("each change is the budget changed, or the same budget where nothing changes", () => {
    const b = original();
    expect(setRevenue(b, "100000")).toBe(b);
    expect(setRevenue(b, "120000").revenue).toBe("120000");
    expect(setLine(b, "2", { cost: "35000" })).toBe(b);
    expect(setLine(b, "2", { cost: "-500" }).lines[1]).toEqual({ number: "2", name: "Stål", cost: "-500" });
    expect(setLine(b, "9", { cost: "1" })).toBe(b);
    // A pasted tab is a space; a name is at most 200 characters.
    expect(setLine(b, "1", { name: `Mon\ttage${"x".repeat(300)}` }).lines[0]?.name).toHaveLength(200);
    expect(addLine(b, "4", " Stillads ").lines.at(-1)).toEqual({ number: "4", name: "Stillads", cost: "0" });
    expect(addLine(b, "2", "Igen")).toBe(b);
    expect(removeLine(b, "1").lines.map((l) => l.number)).toEqual(["2"]);
    expect(removeLine(b, "7")).toBe(b);
    expect(setReason(b, "Tillæg 1\r\nEkstra altan").reason).toBe("Tillæg 1\nEkstra altan");
  });

  it("is saved trimmed, and is the same as saved whatever way an amount is written", () => {
    const b = { ...original(), reason: "  Note ", lines: [{ number: "1", name: " Montage ", cost: "40000.50" }] };
    expect(tidyBudget(b)).toEqual({ ...original(), reason: "Note", lines: [{ number: "1", name: "Montage", cost: "40000.50" }] });
    expect(sameBudget(b, { ...b, revenue: "100000.00", lines: [{ number: "1", name: "Montage", cost: "40000.5" }] })).toBe(true);
    expect(sameBudget(b, { ...b, revenue: "100000.01" })).toBe(false);
    expect(budgetOf({ ...original(), figures: { cost: "1" } })?.figures.cost.toFixed()).toBe("75000");
    expect(budgetOf({ format: 2 })).toBeNull();
  });
});

describe("a project's chain of budgets", () => {
  it("runs from the original through each revision, the newest approved being the project's budget now", () => {
    const first = kept(head(10, "048", "approved", "2026-12-02T00:00:00.000Z"), original());
    const second = kept(head(11, "048", "approved", "2026-12-03T00:00:00.000Z"), revision(10, { revenue: "110000" }));
    const draft = kept(head(12, "048", "draft"), revision(11, { revenue: "115000", basis: { kind: "budget", id: id(11), version: 1 } }));
    const other = kept(head(13, "051", "draft"), original());
    // Given in any order: the chain is by what each revises.
    const chains = budgetChains([draft, second, other, first]);
    const chain = chains.get("048");
    expect(chain?.approved.map((s) => [s.head.id, s.step])).toEqual([
      [id(10), 0],
      [id(11), 1],
    ]);
    expect(chain?.current?.head.id).toBe(id(11));
    expect(chain?.drafts.map((d) => [d.head.id, d.step, d.stale])).toEqual([[id(12), 2, false]]);
    expect(chain?.forked).toEqual([]);
    expect(chains.get("051")).toMatchObject({ current: null, drafts: [{ step: 0, stale: false }] });
  });

  it("says where it forked, and which drafts are made from what isn't the budget now", () => {
    const first = kept(head(10, "048", "approved", "2026-12-02T00:00:00.000Z"), original());
    const a = kept(head(11, "048", "approved", "2026-12-03T00:00:00.000Z"), revision(10));
    const b = kept(head(12, "048", "approved", "2026-12-03T00:00:00.000Z"), revision(10, { revenue: "90000" }));
    const late = kept(head(13, "048", "draft"), revision(10));
    const second = kept(head(14, "048", "draft"), original());
    const chain = budgetChains([first, a, b, late, second]).get("048");
    // Two revisions of one budget, approved at the same moment: one is the chain's end, the other is said.
    expect(chain?.approved).toHaveLength(2);
    expect(chain?.forked).toHaveLength(1);
    expect(chain?.drafts.map((d) => [d.head.id, d.stale])).toEqual([
      [id(13), true],
      [id(14), true],
    ]);
  });
});

describe("the sold calculations waiting for a budget", () => {
  it("are the approved ones made into none, for a project without an approved budget", () => {
    const sold = head(1, "048", "approved", null, "calculation");
    const offer = head(2, "051", "draft", null, "calculation");
    const loose = head(3, null, "approved", null, "calculation");
    const budgeted = head(4, "060", "approved", null, "calculation");
    const used = head(5, "070", "approved", null, "calculation");
    const budgets = [
      kept(head(20, "060", "approved"), { ...original(), basis: { kind: "calculation", id: id(99), version: 1 } }),
      kept(head(21, "070", "draft"), { ...original(), basis: { kind: "calculation", id: id(5), version: 1 } }),
    ];
    expect(readyForBudget([sold, offer, loose, budgeted, used], budgets).map((c) => c.id)).toEqual([id(1), id(3)]);
  });

  it("name a project with more than one of them, and only such a project", () => {
    const one = head(1, "048", "approved", null, "calculation");
    const two = head(2, "048", "approved", null, "calculation");
    const other = head(3, "051", "approved", null, "calculation");
    const loose = [head(4, null, "approved", null, "calculation"), head(5, null, "approved", null, "calculation")];
    expect([...soldTwice([one, two, other, ...loose])]).toEqual([["048", 2]]);
    expect(soldTwice([one, other]).size).toBe(0);
  });
});

describe("what to look at before a budget is approved", () => {
  it("names each thing, the chain's first, each with what it is about", () => {
    const current = kept(head(10, "048", "approved"), original());
    const chain = budgetChains([current]).get("048") ?? null;
    const stale = revision(9, { reason: "", lines: [{ number: "1", name: " ", cost: "200000" }] });
    expect(budgetFlaws({ budget: stale, project: null }, original(), chain).map((f) => f.kind)).toEqual([
      "stale",
      "no-project",
      "no-reason",
      "unnamed",
      "loss",
    ]);
    expect(budgetFlaws({ budget: original(), project: "048" }, null, chain)).toEqual([{ kind: "exists", current: chain?.current }]);
  });

  it("says a revision that changes nothing, and a revenue moved below 0, and nothing for a sound one", () => {
    const basis = original();
    expect(budgetFlaws({ budget: revision(10), project: "048" }, basis, null).map((f) => f.kind)).toEqual(["unchanged"]);
    expect(budgetFlaws({ budget: revision(10, { revenue: "-5" }), project: "048" }, basis, null).map((f) => f.kind)).toEqual([
      "negative-revenue",
    ]);
    expect(budgetFlaws({ budget: revision(10, { revenue: "120000" }), project: "048" }, basis, null)).toEqual([]);
    expect(budgetFlaws({ budget: original(), project: "048" }, null, null)).toEqual([]);
  });
});

describe("an original's revenue against the sold calculation's price", () => {
  // The audit of 2026-12-21: made from a calculation sold for 2.547.200, approved at 3.000.000, with nothing said.
  const price = parseDecimal("100000");
  it("says a revenue above or below the price it was made from, by how much", () => {
    expect(budgetFlaws({ budget: setRevenue(original(), "120000"), project: "048" }, null, null, 0, price)).toEqual([
      { kind: "off-calculation", price: "100000", by: "20000" },
    ]);
    expect(budgetFlaws({ budget: setRevenue(original(), "99999.5"), project: "048" }, null, null, 0, price)).toEqual([
      { kind: "off-calculation", price: "100000", by: "-0.5" },
    ]);
  });

  it("says nothing where they agree, to the øre, where the price isn't read, or for a revision", () => {
    expect(budgetFlaws({ budget: original(), project: "048" }, null, null, 0, parseDecimal("100000.004"))).toEqual([]);
    expect(budgetFlaws({ budget: setRevenue(original(), "120000"), project: "048" }, null, null, 0, null)).toEqual([]);
    expect(budgetFlaws({ budget: revision(10, { revenue: "120000" }), project: "048" }, original(), null, 0, price)).toEqual([]);
  });
});

describe("a budget's signed change orders (module 4)", () => {
  const t = desktopUi("da");
  function changeOrder(
    n: number,
    project: string,
    record: "draft" | "approved",
    changes: Partial<ProjectChangeOrder> = {},
    version = 1,
  ): KeptChangeOrder {
    const order: ProjectChangeOrder = {
      format: 1,
      currency: "DKK",
      number: `AS-${n}`,
      state: "submitted",
      description: `Ekstra ${n}\nMed mere`,
      revenue: "10000",
      lines: [{ number: "2", name: "Stål", cost: "6000" }],
      ...changes,
    };
    return { head: { ...head(n, project, record, null, "change-order"), version }, order, figures: changeOrderFigures(order) };
  }
  const numbers = (some: readonly KeptChangeOrder[]) => some.map((k) => k.order.number);

  it("are set beside a budget: in it, signed and waiting, with the customer, and signed in another currency", () => {
    const orders = [
      changeOrder(38, "051", "approved"),
      changeOrder(37, "048", "approved", { currency: "EUR" }),
      changeOrder(36, "048", "draft", { state: "rejected" }),
      changeOrder(35, "048", "draft", { state: "draft" }),
      changeOrder(34, "048", "draft", { state: "disputed" }),
      changeOrder(33, "048", "draft"),
      changeOrder(32, "048", "approved", { number: "AS-2" }),
      changeOrder(31, "048", "approved", { number: "AS-10" }),
      changeOrder(30, "048", "approved"),
    ];
    const beside = changeOrdersBeside("048", orders, { ...revision(10), changeOrders: [{ id: id(30), version: 1 }] });
    expect(numbers(beside.taken)).toEqual(["AS-30"]);
    // By number, as people count: AS-2 before AS-10.
    expect(numbers(beside.waiting)).toEqual(["AS-2", "AS-10"]);
    expect(numbers(beside.pending)).toEqual(["AS-33", "AS-34"]);
    expect(numbers(beside.foreign)).toEqual(["AS-37"]);
    // Without a budget, every signed one waits: nothing says which currency is the project's yet.
    const none = changeOrdersBeside("048", orders, null);
    expect([numbers(none.taken), numbers(none.waiting), numbers(none.foreign)]).toEqual([[], ["AS-2", "AS-10", "AS-30", "AS-37"], []]);
  });

  it("a revision with them takes them in, its reason saying which, one line each; saved, it names them", () => {
    const current = kept(head(10, "048", "approved"), original());
    const railing = changeOrder(
      31,
      "048",
      "approved",
      {
        number: "AS-1",
        description: " Ekstra rækværk \nMed galvanisering",
        revenue: "20000",
        lines: [
          { number: "2", name: "Stål", cost: "5000" },
          { number: "9", name: "Kran", cost: "3000" },
        ],
      },
      2,
    );
    const credit = changeOrder(32, "048", "approved", { number: "AS-2", description: "", revenue: "-1000", lines: [] });
    const made = revisionWith(t, current, [railing, credit]);
    expect(made).toMatchObject({ stage: "revision", basis: { kind: "budget", id: id(10), version: 1 }, revenue: "119000" });
    expect(made.lines.map((l) => [l.number, l.name, l.cost])).toEqual([
      ["1", "Montage", "40000"],
      ["2", "Stål", "40000"],
      ["9", "Kran", "3000"],
    ]);
    expect(made.changeOrders).toEqual([
      { id: id(31), version: 2 },
      { id: id(32), version: 1 },
    ]);
    expect(made.reason).toBe("Aftaleseddel AS-1: Ekstra rækværk\nAftaleseddel AS-2");
    // None: the revision as it is made, its reason to be written.
    expect(revisionWith(t, current, [])).toEqual(revisionOf(original(), { id: id(10), version: 1 }));
    // Saved as it names them; one naming none is saved as before.
    expect(tidyBudget(made).changeOrders).toEqual(made.changeOrders);
    expect("changeOrders" in tidyBudget(revision(10))).toBe(false);
  });

  it("a revision leaving signed ones out says so; an original, which can't take them in, doesn't", () => {
    expect(budgetFlaws({ budget: revision(10, { revenue: "120000" }), project: "048" }, original(), null, 2)).toEqual([
      { kind: "change-orders-waiting", count: 2 },
    ]);
    expect(budgetFlaws({ budget: original(), project: "048" }, null, null, 2)).toEqual([]);
  });

  it("each project's budget in force is read from its approved budgets alone", async () => {
    const records = demoRecords();
    const listed = await records.list("calculation");
    const sold = listed.ok ? listed.value.records.find((h) => h.state === "approved") : undefined;
    const got = sold ? await records.get("calculation", sold.id) : null;
    const read = got?.ok ? readCalculation(got.value.body) : null;
    if (!sold || !read?.ok) throw new Error("no sold calculation");
    const made = budgetFromCalculation(read.calculation, calculate(read.calculation), { id: sold.id, version: sold.version }, "Rest");
    if (!made.ok) throw new Error(made.reason);
    expect(await budgetsInForce(records)).toEqual(new Map());
    const first = await records.create("budget", { title: "Budget", project: "048", body: made.budget, note: null });
    if (!first.ok) throw new Error(first.failure.code);
    // A draft isn't in force.
    expect(await budgetsInForce(records)).toEqual(new Map());
    expect((await records.approve("budget", first.value.record.id, 1, "Overdraget")).ok).toBe(true);
    const inForce = await budgetsInForce(records);
    expect([...(inForce ?? [])].map(([project, step]) => [project, step.head.id, step.step])).toEqual([["048", first.value.record.id, 0]]);
  });
});

describe("budgetBar", () => {
  const d = parseDecimal;
  it("draws the cost and what is left, as long as the job is big beside the largest", () => {
    expect(budgetBar({ revenue: d("500"), cost: d("400") }, d("1000"))).toEqual({ cost: 40, left: 10, over: 0 });
  });
  it("draws how far the cost goes past the price in place of what is left", () => {
    expect(budgetBar({ revenue: d("400"), cost: d("500") }, d("1000"))).toEqual({ cost: 40, left: 0, over: 10 });
  });
  it("draws nothing where there is no size to draw by", () => {
    expect(budgetBar({ revenue: d("0"), cost: d("0") }, d("0"))).toEqual({ cost: 0, left: 0, over: 0 });
  });
});
