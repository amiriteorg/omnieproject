import { describe, expect, it } from "vitest";
import type { BasisHead } from "./budget.ts";
import {
  addAmounts,
  milestoneTotals,
  type PaymentMilestone,
  type PlanNamed,
  type ProjectPaymentPlan,
  paymentPlanProblem,
  percentOf,
  planSums,
  readPaymentPlan,
  shareOf,
  splitSum,
  storedPaymentPlanFigures,
} from "./payment-plan.ts";

// Invented figures only. The plan's reference fixture (MASTER_PLAN §2.3): sold for 5,000,000, invoiced at signing, at the
// building permit, over installation and at handover; a signed change order of 500,000 invoiced on its own row.

const CALC = "0c1e41aa-0000-4000-8000-0000000000c1";
const CO_1 = "0c1e41aa-0000-4000-8000-000000000001";

const row = (id: string, name: string, amount: string, changes: Partial<PaymentMilestone> = {}): PaymentMilestone => ({
  id,
  name,
  phase: null,
  due: null,
  amount,
  changeOrder: null,
  invoice: null,
  ...changes,
});

function plan(): ProjectPaymentPlan {
  return {
    format: 1,
    currency: "DKK",
    contract: { kind: "calculation", id: CALC, version: 2 },
    vatPercent: "25",
    termsDays: 8,
    milestones: [
      row("m1", "Ved underskrift", "1000000", { phase: "solgt", invoice: "10231" }),
      row("m2", "Ved byggetilladelse", "1000000", { phase: "byggetilladelse", due: "2027-03-01" }),
      row("m3", "Montage 50 %", "1500000.03", { phase: "udfoerelse" }),
      row("m4", "Ved aflevering", "1499999.97", { phase: "aflevering" }),
      row("m5", "Aftaleseddel AS-1", "500000", { changeOrder: CO_1 }),
    ],
    note: "Garanti efter AB 18 § 9 stilles før opstart.",
  };
}

const body = (p: ProjectPaymentPlan = plan()) => JSON.parse(JSON.stringify(p));
const problems = (raw: unknown) => {
  const read = readPaymentPlan(raw);
  return read.ok ? [] : read.problems.map((p) => `${p.path} ${p.problem}`);
};

describe("a payment plan, read (module 5)", () => {
  it("is read whole, each row's VAT worked out as it is invoiced, to the øre", () => {
    const read = readPaymentPlan({ ...body(), figures: { planned: "1" } });
    if (!read.ok) throw new Error(JSON.stringify(read.problems));
    expect(read.plan).toEqual(plan());
    expect(storedPaymentPlanFigures(read.figures)).toEqual({
      engine: "omnie-payment-plan-1",
      planned: "5500000",
      // 375,000.0075 and 374,999.9925 rounded half up each, as each is invoiced: 375,000.01 and 374,999.99.
      vat: "1375000",
      total: "6875000",
      invoiced: "1000000",
      toInvoice: "4500000",
    });
    expect(milestoneTotals("1500000.03", "25").vat.toFixed()).toBe("375000.01");
    expect(milestoneTotals("1499999.97", "25").total.toFixed()).toBe("1874999.96");
  });

  it("states the contract sum where the project was sold outside Omnie; an invoice written as nothing is none", () => {
    const stated = { ...body(), contract: { kind: "stated", amount: "5000000" } };
    expect(readPaymentPlan(stated)).toMatchObject({ ok: true, plan: { contract: { kind: "stated", amount: "5000000" } } });
    const blank = readPaymentPlan({ ...body(), milestones: [{ ...body().milestones[0], invoice: " " }] });
    expect(blank.ok && blank.plan.milestones[0]?.invoice).toBeNull();
    // Rows left out: a plan with none yet is one being written.
    expect(readPaymentPlan({ ...body(), milestones: [] }).ok).toBe(true);
  });

  it("is read strictly: each field what it must be, each row once, a phase a key, a date a day in the calendar", () => {
    const b = body();
    expect(
      problems({
        ...b,
        format: 2,
        currency: "XYZ",
        vatPercent: "101",
        termsDays: 366,
        extra: 1,
        milestones: [
          { ...b.milestones[0], id: "m1" },
          { ...b.milestones[1], id: "m1", phase: "Byggetilladelse" },
          { ...b.milestones[2], due: "2027-02-30", amount: "1,5" },
          { ...b.milestones[3], changeOrder: "AS-1", invoice: "x".repeat(31) },
        ],
      }),
    ).toEqual([
      "extra unknown",
      "format unknown",
      "currency unknown",
      "vatPercent out-of-range",
      "termsDays out-of-range",
      "milestones.1.id duplicate",
      "milestones.1.phase unknown",
      "milestones.2.due out-of-range",
      "milestones.2.amount not-a-number",
      "milestones.3.changeOrder not-text",
      "milestones.3.invoice too-long",
    ]);
    expect(problems({ ...b, contract: { kind: "budget", id: CALC, version: 1 } })).toEqual(["contract.kind unknown"]);
    expect(problems({ ...b, contract: { kind: "stated", amount: "-1" } })).toEqual(["contract.amount not-a-number"]);
    expect(problems({ ...b, contract: { kind: "calculation", id: CALC, version: 0 } })).toEqual(["contract.version out-of-range"]);
    expect(problems({ ...b, milestones: Array.from({ length: 101 }, (_, i) => ({ ...b.milestones[0], id: `m${i}` })) })).toEqual([
      "milestones too-many",
    ]);
    expect(problems([])).toEqual([" unknown"]);
  });

  it("keeps a row marked paid by hand with the day it was paid; a plan without one reads as before (2026-12-21)", () => {
    const marked = { ...plan(), milestones: plan().milestones.map((m) => (m.id === "m1" ? { ...m, paid: "2026-12-18" } : m)) };
    const read = readPaymentPlan(body(marked));
    expect(read.ok && read.plan.milestones[0]).toEqual({
      ...row("m1", "Ved underskrift", "1000000", { phase: "solgt", invoice: "10231" }),
      paid: "2026-12-18",
    });
    // Not marked: no `paid` at all, so a plan saved before is kept byte for byte as it was.
    const before = readPaymentPlan(body());
    expect(before.ok && before.plan.milestones.every((m) => !("paid" in m))).toBe(true);
    const nulled = readPaymentPlan({ ...body(), milestones: body().milestones.map((m: object) => ({ ...m, paid: null })) });
    expect(nulled.ok && nulled.plan.milestones.every((m) => !("paid" in m))).toBe(true);
    expect(problems({ ...body(), milestones: [{ ...body().milestones[0], paid: "2026-02-30" }] })).toEqual([
      "milestones.0.paid out-of-range",
    ]);
  });
});

describe("a payment plan, checked against the organization's records", () => {
  const head = (kind: string, changes: Partial<BasisHead> = {}): BasisHead => ({
    kind,
    state: "approved",
    version: 2,
    project: "048",
    ...changes,
  });
  const calculation = (currency = "DKK"): unknown => ({
    format: 1,
    currency,
    pricing: { rule: "markup", factor: "1.6", roundTo: "1" },
    budgetLines: [{ number: "1", name: "Stål" }],
    groups: [{ id: "a", name: "Type A", count: "2", lines: [] }],
  });
  const changeOrder = (currency = "DKK"): unknown => ({
    format: 1,
    currency,
    number: "AS-1",
    state: "submitted",
    description: "",
    revenue: "500000",
    lines: [],
  });
  const sold: PlanNamed = { head: head("calculation"), body: calculation() };
  const signed = new Map<string, PlanNamed | null>([[CO_1, { head: head("change-order", { version: 1 }), body: changeOrder() }]]);
  const check = (p: ProjectPaymentPlan, contract: PlanNamed | null = sold, orders = signed, others: string[] = []) =>
    paymentPlanProblem(p, "048", null, others, contract, orders);

  it("invoices the project's sold calculation, at the version sold, in its currency", () => {
    expect(check(plan())).toBeNull();
    expect(check(plan(), null)).toBe("basis-missing");
    expect(check(plan(), { head: head("budget"), body: calculation() })).toBe("basis-missing");
    expect(check(plan(), { head: head("calculation", { project: "051" }), body: calculation() })).toBe("basis-other-project");
    // Sold before the project had a number, it is frozen on none (the usability test of 2026-12-22).
    expect(check(plan(), { head: head("calculation", { project: null }), body: calculation() })).toBeNull();
    expect(check(plan(), { head: head("calculation", { state: "draft" }), body: calculation() })).toBe("basis-not-approved");
    expect(check(plan(), { head: head("calculation", { version: 3 }), body: calculation() })).toBe("basis-not-approved");
    expect(check(plan(), { head: head("calculation"), body: calculation("EUR") })).toBe("contract-currency");
    // A sum stated is the person's to say: nothing to check it against.
    expect(check({ ...plan(), contract: { kind: "stated", amount: "5000000" } }, null)).toBeNull();
  });

  it("invoices only the project's signed change orders, in its currency", () => {
    const orders = (it: PlanNamed | null) => new Map([[CO_1, it]]);
    expect(check(plan(), sold, orders(null))).toBe("change-order-missing");
    expect(check(plan(), sold, orders({ head: head("change-order", { project: "051" }), body: changeOrder() }))).toBe(
      "change-order-missing",
    );
    expect(check(plan(), sold, orders({ head: head("change-order", { state: "draft" }), body: changeOrder() }))).toBe(
      "change-order-unsigned",
    );
    expect(check(plan(), sold, orders({ head: head("change-order"), body: changeOrder("EUR") }))).toBe("change-order-currency");
  });

  it("is the project's one: a second is refused, the plan itself saved again is not", () => {
    const id = "0c1e41aa-0000-4000-8000-0000000000a1";
    expect(check(plan(), sold, signed, ["0c1e41aa-0000-4000-8000-0000000000a2"])).toBe("plan-exists");
    expect(paymentPlanProblem(plan(), "048", id, [id], sold, signed)).toBeNull();
  });
});

describe("a plan as it is written (module 5b)", () => {
  it("works out a share of the contract to the øre, half up, and what a row is of it", () => {
    expect(shareOf("5000000", "20")).toBe("1000000");
    expect(shareOf("1000.05", "50")).toBe("500.03");
    expect(shareOf("0", "30")).toBe("0");
    expect(percentOf("1000000", "5000000")).toBe("20");
    expect(percentOf("1", "3")).toBe("33.33");
    expect(percentOf("100", "0")).toBeNull();
  });

  it("splits a sum so the rows add up to it exactly, the last taking what rounding left", () => {
    expect(splitSum("100", ["33.33", "33.33", "33.34"])).toEqual(["33.33", "33.33", "33.34"]);
    expect(splitSum("1000.01", ["20", "30", "40", "10"])).toEqual(["200", "300", "400", "100.01"]);
    // Percents that don't add up to 100 are each a share, nothing moved.
    expect(splitSum("1000", ["20", "30"])).toEqual(["200", "300"]);
    expect(splitSum("1000", [])).toEqual([]);
  });

  it("adds up the contract's rows apart from each change order's", () => {
    const sums = planSums(plan());
    expect(sums.contract.toFixed()).toBe("5000000");
    expect(sums.changeOrders.get(CO_1)?.toFixed()).toBe("500000");
    expect(addAmounts("100.10", "-0.104")).toBe("100");
    expect(addAmounts("1", "-1")).toBe("0");
  });
});
