import {
  budgetFromCalculation,
  calculate,
  changeOrderFigures,
  type Dec,
  type ProjectPaymentPlan,
  parseDecimal,
  paymentPlanFigures,
} from "@omnie/finance";
import { desktopDa, desktopEn } from "@omnie/localization";
import { describe, expect, it } from "vitest";
import { tidyBudget } from "./budget.ts";
import { calculationOf } from "./calculation.ts";
import { type KeptChangeOrder, newChangeOrder } from "./change-order.ts";
import { demoRecords } from "./demo/records.ts";
import {
  balance,
  blankPlan,
  cardInvoiced,
  contractSum,
  DEFAULT_SPLIT,
  defaultMilestones,
  economicDifference,
  inEconomic,
  invoiceKey,
  type KeptPlan,
  markPaid,
  moveMilestone,
  newMilestone,
  newPlan,
  nextMilestone,
  nextParts,
  nextText,
  offContract,
  onSheetAlone,
  PAYMENT_PLAN_KIND,
  type PlanFlaw,
  payments,
  planFlaws,
  planPaid,
  readPaymentPlans,
  removeMilestones,
  rowForInvoice,
  type SoldCalculation,
  samePlan,
  setMilestone,
  sheetRevenue,
  takeChangeOrders,
  termsDaysOf,
  tidyPlan,
  waitingForPlan,
  withEconomic,
} from "./payment-plan-record.ts";
import type { RecordHead } from "./records.ts";

// Invented records only.

const id = (n: number) => `0c1e41aa-0000-4000-8000-${String(n).padStart(12, "0")}`;
const TODAY = "2026-12-20";
const name = (phase: string) => `Fase ${phase}`;

function head(
  kind: string,
  n: number,
  project: string | null,
  state: "draft" | "approved" = "draft",
  approvedAt = "2026-12-01T10:00:00.000Z",
): RecordHead {
  return {
    kind,
    id: id(n),
    project,
    title: `${kind} ${n}`,
    version: 1,
    state,
    createdAt: approvedAt,
    createdBy: "u1",
    updatedAt: approvedAt,
    updatedBy: "u1",
    approvedAt: state === "approved" ? approvedAt : null,
    approvedBy: state === "approved" ? "u1" : null,
    approvedRole: state === "approved" ? "finance" : null,
    approvedNote: state === "approved" ? "Solgt" : null,
  };
}

const sold = (n: number, project: string, price: string | null, at = "2026-12-01T10:00:00.000Z"): SoldCalculation => ({
  head: head("calculation", n, project, "approved", at),
  currency: "DKK",
  price: price === null ? null : parseDecimal(price),
  vatPercent: "25",
  termsDays: 8,
});

function changeOrder(
  n: number,
  project: string,
  revenue: string,
  state: "draft" | "approved" = "approved",
  currency: "DKK" | "EUR" = "DKK",
): KeptChangeOrder {
  const order = {
    ...newChangeOrder(`AS-${n}`),
    currency,
    description: "Ekstra rækværk",
    revenue,
    lines: [{ number: "1", name: "Montage", cost: "1000" }],
  };
  return { head: head("change-order", 100 + n, project, state), order, figures: changeOrderFigures(order) };
}

const planFor = (s: SoldCalculation): ProjectPaymentPlan => newPlan(s, name);
const kinds = (flaws: readonly PlanFlaw[]) => flaws.map((f) => f.kind);

describe("a new payment plan", () => {
  it("starts from the sold calculation: a share at each phase, adding up to its price exactly", () => {
    const s = sold(1, "048", "1000000.01");
    const plan = planFor(s);
    expect(plan.contract).toEqual({ kind: "calculation", id: id(1), version: 1 });
    expect(plan.vatPercent).toBe("25");
    expect(plan.termsDays).toBe(8);
    expect(plan.milestones.map((m) => [m.phase, m.name, m.amount])).toEqual([
      ["solgt", "Fase solgt", "200000"],
      ["opstart", "Fase opstart", "300000"],
      ["udfoerelse", "Fase udfoerelse", "400000"],
      ["aflevering", "Fase aflevering", "100000.01"],
    ]);
    expect(paymentPlanFigures(plan).planned.toFixed()).toBe("1000000.01");
    expect(DEFAULT_SPLIT.reduce((a, x) => a + Number(x.percent), 0)).toBe(100);
  });

  it("starts on a sum stated of 0 without a sold calculation, its rows 0", () => {
    const plan = newPlan(null, name);
    expect(plan.contract).toEqual({ kind: "stated", amount: "0" });
    expect(plan.milestones.every((m) => m.amount === "0")).toBe(true);
    expect(defaultMilestones(null, name)).toHaveLength(4);
  });

  it("without a sold calculation, starts on the sum it is given, spread on the default shares", () => {
    const plan = newPlan(null, name, parseDecimal("1884000"));
    expect(plan.contract).toEqual({ kind: "stated", amount: "1884000" });
    expect(paymentPlanFigures(plan).planned.toFixed()).toBe("1884000");
    expect(plan.milestones.every((m) => m.amount !== "0")).toBe(true);
    expect(blankPlan(plan)).toBe(false);
    // A sum of 0 or below, or one given with a sold calculation, is not taken.
    expect(newPlan(null, name, parseDecimal("-5")).contract).toEqual({ kind: "stated", amount: "0" });
    expect(blankPlan(newPlan(null, name, parseDecimal("0")))).toBe(true);
  });

  it("takes the Budgetark's approved revenue only where it is known and above 0", () => {
    const known = (amount: string) => ({ revenue: { state: "known" as const, amount, source: "budgetark" as const } });
    expect(sheetRevenue(known("1884000"))?.toFixed()).toBe("1884000");
    expect(sheetRevenue(known("0"))).toBeNull();
    expect(sheetRevenue({ revenue: { state: "missing", reason: "no-budgetark" } })).toBeNull();
    expect(sheetRevenue(undefined)).toBeNull();
  });

  it("reads days net from the offer's payment terms", () => {
    expect(termsDaysOf("Netto 8 dage.")).toBe(8);
    expect(termsDaysOf("30 days net")).toBe(30);
    expect(termsDaysOf("Løbende måned + 30 dage")).toBe(30);
    expect(termsDaysOf("Ved aflevering")).toBeNull();
    expect(termsDaysOf("999 dage")).toBeNull();
  });
});

describe("changing a payment plan", () => {
  it("keeps a row's id as it is renamed, moved and removed, and refuses what changes nothing", () => {
    const plan = planFor(sold(1, "048", "1000"));
    const [a, b] = plan.milestones;
    if (!a || !b) throw new Error("rows");
    expect(setMilestone(plan, a.id, { name: a.name })).toBe(plan);
    const moved = moveMilestone(plan, b.id, -1);
    expect(moved.milestones.map((m) => m.id).slice(0, 2)).toEqual([b.id, a.id]);
    expect(moveMilestone(plan, a.id, -1)).toBe(plan);
    expect(removeMilestones(plan, [a.id]).milestones).toHaveLength(3);
    expect(removeMilestones(plan, ["none"])).toBe(plan);
  });

  it("is the same plan saved when only its amounts are written differently, and trims as it is saved", () => {
    const plan = planFor(sold(1, "048", "1000"));
    const first = plan.milestones[0];
    if (!first) throw new Error("row");
    const written = setMilestone(plan, first.id, { amount: "200.00", invoice: "  " });
    expect(samePlan(plan, written)).toBe(true);
    expect(tidyPlan(setMilestone(plan, first.id, { name: "  Ved ordre ", invoice: " 1042 " })).milestones[0]).toMatchObject({
      name: "Ved ordre",
      invoice: "1042",
    });
    expect(samePlan(plan, setMilestone(plan, first.id, { amount: "200.01" }))).toBe(false);
  });

  it("puts a difference on the last row not invoiced, or on a new one where every row is", () => {
    const plan = planFor(sold(1, "048", "1000"));
    const last = plan.milestones.at(-1);
    if (!last) throw new Error("row");
    const short = parseDecimal("25.5");
    expect(balance(plan, null, short, "Resten").milestones.at(-1)?.amount).toBe("125.5");
    const invoiced = { ...plan, milestones: plan.milestones.map((m) => ({ ...m, invoice: "1001" })) };
    const rest = balance(invoiced, null, short, "Resten").milestones.at(-1);
    expect(rest).toMatchObject({ name: "Resten", amount: "25.5", changeOrder: null, invoice: null });
    expect(balance(plan, null, parseDecimal("0"), "Resten")).toBe(plan);
  });

  it("takes in a signed change order as a row invoicing what it brings in", () => {
    const plan = planFor(sold(1, "048", "1000"));
    const k = changeOrder(1, "048", "12000");
    const taken = takeChangeOrders(plan, [k], (x) => `Aftaleseddel ${x.order.number}`);
    expect(taken.milestones.at(-1)).toMatchObject({ name: "Aftaleseddel AS-1", amount: "12000", changeOrder: k.head.id });
  });

  it("says the next row to invoice: the oldest overdue, else the first without an invoice", () => {
    const plan = planFor(sold(1, "048", "1000"));
    const [a, b, c, d] = plan.milestones;
    if (!a || !b || !c || !d) throw new Error("rows");
    // Udførelse dated later, Aflevering dated before today: Aflevering is the one to invoice now.
    const dated = setMilestone(setMilestone(setMilestone(plan, a.id, { invoice: "1001" }), c.id, { due: "2027-01-15" }), d.id, {
      due: "2026-12-01",
    });
    expect(nextMilestone(dated, "2026-12-15")?.id).toBe(d.id);
    // Nothing overdue on the day before it: the plan's order again.
    expect(nextMilestone(dated, "2026-11-30")?.id).toBe(b.id);
    expect(nextMilestone(dated)?.id).toBe(b.id);
    expect(nextText(desktopDa, "da", newMilestone({ name: "Ved opstart", phase: "opstart" }))).toBe("Ved opstart");
    expect(nextText(desktopDa, "da", newMilestone({ name: "Rate 2", phase: "opstart" }))).toBe("Rate 2, ved opstart");
    expect(nextText(desktopDa, "da", newMilestone({ name: "Rate 2", due: "2027-03-01" }))).toBe("Rate 2, 1. marts 2027");
    expect(nextText(desktopDa, "da", null)).toBe("Alt er faktureret");
  });

  it("says Næste rate in two parts for the list: when, or the state, first, then the instalment's name", () => {
    const parts = (next: Parameters<typeof nextParts>[2], today?: string, lang: "da" | "en" = "da") =>
      nextParts(lang === "da" ? desktopDa : desktopEn, lang, next, today);
    expect(parts(null)).toEqual({ when: "Alt er faktureret", name: null });
    expect(parts(newMilestone({ name: "Rate 2", due: "2027-03-01" }), "2026-12-15")).toEqual({ when: "1. marts 2027", name: "Rate 2" });
    expect(parts(newMilestone({ name: "Rate 2", due: "2026-12-01" }), "2026-12-15")).toEqual({
      when: "Forfaldt 1. december 2026",
      name: "Rate 2",
    });
    expect(parts(newMilestone({ name: "Rate 2", due: "2026-12-01" }), "2026-12-15", "en").when).toBe("Was due 1 December 2026");
    // Due today is not overdue, as nextText has it.
    expect(parts(newMilestone({ name: "Rate 2", due: "2026-12-15" }), "2026-12-15").when).toBe("15. december 2026");
    expect(parts(newMilestone({ name: "Rate 2", phase: "opstart" }))).toEqual({ when: "Ved opstart", name: "Rate 2" });
    // A name that says its phase already, or neither date nor phase: the name alone.
    expect(parts(newMilestone({ name: "Ved opstart", phase: "opstart" }))).toEqual({ when: null, name: "Ved opstart" });
    expect(parts(newMilestone({ name: "Rate 2" }))).toEqual({ when: null, name: "Rate 2" });
  });
});

describe("what a payment plan has to look at", () => {
  const s = sold(1, "048", "1000");
  const kept = (plan: ProjectPaymentPlan, n: number, project: string): KeptPlan => ({
    head: head(PAYMENT_PLAN_KIND, n, project),
    plan,
    figures: paymentPlanFigures(plan),
  });
  const flawsOf = (plan: ProjectPaymentPlan, others: { kept?: KeptPlan[]; orders?: KeptChangeOrder[]; project?: string | null } = {}) =>
    planFlaws(
      { plan, project: others.project === undefined ? "048" : others.project },
      null,
      others.kept ?? [],
      [s],
      others.orders ?? [],
      TODAY,
    );

  it("finds nothing in a new plan from the sold calculation", () => {
    expect(flawsOf(planFor(s))).toEqual([]);
  });

  it("says an invoice number another project's plan has already, and not the project's own", () => {
    const plan = planFor(s);
    const first = plan.milestones[0];
    if (!first) throw new Error("no rows");
    const invoiced = { ...plan, milestones: [{ ...first, invoice: "1044" }, ...plan.milestones.slice(1)] };
    const found = (project: string) =>
      flawsOf(invoiced, { kept: [kept(invoiced, 9, project)] }).filter((f) => f.kind === "invoice-elsewhere");
    expect(found("036")).toEqual([{ kind: "invoice-elsewhere", id: first.id, invoice: "1044", project: "036" }]);
    expect(found("048")).toEqual([]);
  });

  it("says a second plan for the project, a plan with no project, and a contract that isn't the project's sale", () => {
    const plan = planFor(s);
    expect(kinds(flawsOf(plan, { kept: [kept(plan, 9, "048")] }))).toEqual(["plan-exists"]);
    expect(kinds(flawsOf(plan, { project: null }))).toEqual(["no-project"]);
    const other = flawsOf(plan, { project: "041" });
    expect(kinds(other)).toEqual(["contract-not-sold"]);
    expect(other[0]).toMatchObject({ kind: "contract-not-sold", sold: null });
  });

  it("says a row dated before a row of an earlier phase, beside the earlier one dated last (audit 2026-12-21, money 6)", () => {
    const plan = planFor(s);
    const [solgt, opstart, udfoerelse, aflevering] = plan.milestones;
    if (!solgt || !opstart || !udfoerelse || !aflevering) throw new Error("rows");
    let dated = setMilestone(plan, solgt.id, { due: "2027-02-01" });
    dated = setMilestone(dated, opstart.id, { due: "2027-04-10" });
    dated = setMilestone(dated, udfoerelse.id, { due: "2027-06-01" });
    dated = setMilestone(dated, aflevering.id, { due: "2027-03-10" });
    expect(flawsOf(dated)).toEqual([
      {
        kind: "date-before-phase",
        id: aflevering.id,
        name: "Fase aflevering",
        due: "2027-03-10",
        earlier: { id: udfoerelse.id, name: "Fase udfoerelse", due: "2027-06-01" },
      },
    ]);
    // In order, on the same day, undated, without a phase or with one the lifecycle doesn't have: nothing is said.
    expect(flawsOf(setMilestone(dated, aflevering.id, { due: "2027-07-01" }))).toEqual([]);
    expect(flawsOf(setMilestone(dated, aflevering.id, { due: "2027-06-01" }))).toEqual([]);
    expect(flawsOf(setMilestone(dated, aflevering.id, { due: null }))).toEqual([]);
    expect(flawsOf(setMilestone(dated, aflevering.id, { phase: null }))).toEqual([]);
    expect(flawsOf(setMilestone(dated, aflevering.id, { phase: "egen-fase" }))).toEqual([]);
  });

  it("says rows that don't add up to the contract, by how much and which way", () => {
    const plan = planFor(s);
    const first = plan.milestones[0];
    if (!first) throw new Error("row");
    const over = flawsOf(setMilestone(plan, first.id, { amount: "300" }));
    expect(over).toHaveLength(1);
    const f = over[0] as Extract<PlanFlaw, { kind: "off-contract" }>;
    expect(f.kind).toBe("off-contract");
    expect((f.difference as Dec).toFixed()).toBe("-100");

    // The list asks the same: what the rows are short of the sum, or beyond it; nothing where they add up, or there is
    // no sum or no row to add.
    expect(offContract(setMilestone(plan, first.id, { amount: "300" }), [s])?.toFixed()).toBe("-100");
    expect(offContract(setMilestone(plan, first.id, { amount: "100" }), [s])?.toFixed()).toBe("100");
    expect(offContract(plan, [s])).toBeNull();
    expect(offContract(plan, [])).toBeNull();
    expect(offContract({ ...plan, milestones: [] }, [s])).toBeNull();
  });

  it("says signed change orders not invoiced yet, those in another currency, and a row's that no longer is signed", () => {
    const plan = planFor(s);
    const signed = changeOrder(1, "048", "12000");
    const euro = changeOrder(2, "048", "500", "approved", "EUR");
    const pending = changeOrder(3, "048", "800", "draft");
    const flaws = flawsOf(plan, { orders: [signed, euro, pending, changeOrder(4, "041", "100")] });
    expect(kinds(flaws)).toEqual(["change-orders-waiting", "change-orders-foreign"]);
    expect(flaws[0]).toMatchObject({ orders: [signed] });

    const taken = takeChangeOrders(plan, [signed, pending], (x) => x.order.number);
    const row = taken.milestones.at(-2);
    if (!row) throw new Error("row");
    const short = flawsOf(setMilestone(taken, row.id, { amount: "11000" }), { orders: [signed, pending] });
    expect(kinds(short)).toEqual(["change-order-gone", "change-order-amount"]);
    expect(short[0]).toMatchObject({ ids: [pending.head.id] });
  });

  it("says a row unnamed, no rows, a sum stated of 0, and a row whose date has passed without an invoice", () => {
    const plan = planFor(s);
    const first = plan.milestones[0];
    if (!first) throw new Error("row");
    expect(kinds(flawsOf(setMilestone(plan, first.id, { name: " " })))).toEqual(["unnamed"]);
    expect(kinds(flawsOf({ ...plan, milestones: [] }))).toEqual(["no-milestones"]);
    expect(kinds(flawsOf(newPlan(null, name)))).toEqual(["no-sum"]);
    const late = setMilestone(plan, first.id, { due: "2026-12-19" });
    expect(kinds(flawsOf(late))).toEqual(["overdue"]);
    expect(kinds(flawsOf(setMilestone(late, first.id, { invoice: "1001" })))).toEqual([]);
    expect(kinds(flawsOf(setMilestone(plan, first.id, { due: TODAY })))).toEqual([]);
  });

  it("says a row of the contract below 0, by its name and amount; not a change order's, which may be a deduction", () => {
    const plan = planFor(s);
    const [first, second] = plan.milestones;
    if (!first || !second) throw new Error("rows");
    // The rows still add up to the price: only the row below 0 is said.
    const below = setMilestone(setMilestone(plan, first.id, { amount: "-5" }), second.id, {
      amount: parseDecimal(second.amount).plus(parseDecimal(first.amount)).plus(5).toFixed(),
    });
    const flaws = flawsOf(below);
    expect(kinds(flaws)).toEqual(["negative-row"]);
    expect(flaws[0]).toMatchObject({ id: first.id, name: first.name });
    expect(flaws[0]?.kind === "negative-row" && flaws[0].amount.toFixed()).toBe("-5");
  });

  it("knows the contract sum: the sale's price, or the sum stated; not one it can't find", () => {
    expect(contractSum(planFor(s), [s])?.toFixed()).toBe("1000");
    expect(contractSum(planFor(s), [])).toBeNull();
    expect(contractSum({ ...planFor(s), contract: { kind: "stated", amount: "5000" } }, [])?.toFixed()).toBe("5000");
  });
});

describe("the plans read from the store", () => {
  it("reads the demo's sold calculation as waiting for a plan, until one is saved for it", async () => {
    const records = demoRecords();
    const first = await readPaymentPlans(records);
    if (first.state !== "ready") throw new Error(first.state);
    // The demo starts with a plan for each project under way (2026-12-21); none for 048, the sold calculation's.
    expect(first.kept.map((k) => k.head.project).sort()).toEqual(["036", "038", "041", "046"]);
    const waiting = waitingForPlan(first.sold, first.kept);
    expect(waiting.map((x) => x.head.project)).toEqual(["048"]);
    const it = waiting[0];
    if (!it?.price) throw new Error("price");
    const plan = newPlan(it, name);
    const made = await records.create(PAYMENT_PLAN_KIND, { title: "Betalingsplan, 048", project: "048", body: tidyPlan(plan), note: null });
    expect(made.ok).toBe(true);
    const again = await readPaymentPlans(records);
    if (again.state !== "ready") throw new Error(again.state);
    expect(again.kept).toHaveLength(5);
    expect(waitingForPlan(again.sold, again.kept)).toEqual([]);
    const kept = again.kept.find((k) => k.head.project === "048");
    expect(contractSum(kept?.plan ?? plan, again.sold)?.eq(it.price)).toBe(true);
  });
});

describe("a calculation sold before its project had a number", () => {
  it("waits for a plan on the project its budget was made for, and one can be kept for it", async () => {
    const records = demoRecords();
    const list = await records.list("calculation");
    if (!list.ok) throw new Error("list");
    const draft = list.value.records.find((h) => h.project === null && h.state === "draft");
    if (!draft) throw new Error("draft");
    const sale = await records.approve("calculation", draft.id, draft.version, "Solgt");
    if (!sale.ok) throw new Error("approve");
    const read = async (project?: string) => {
      const got = await readPaymentPlans(records, project);
      if (got.state !== "ready") throw new Error(got.state);
      return got;
    };
    const on = (of: { sold: readonly SoldCalculation[] }) => of.sold.map((x) => x.head.project);
    expect(on(await read())).toEqual(["048"]);
    const body = await records.get("calculation", draft.id);
    const calc = body.ok ? calculationOf(body.value.body) : null;
    if (!calc) throw new Error("calculation");
    const made = budgetFromCalculation(calc.calculation, calculate(calc.calculation), { id: draft.id, version: draft.version }, "Rest");
    if (!made.ok) throw new Error(made.reason);
    const budget = await records.create("budget", { title: "Budget, 052", project: "052", body: tidyBudget(made.budget), note: null });
    expect(budget.ok).toBe(true);
    const now = await read();
    expect(on(now).sort()).toEqual(["048", "052"]);
    expect(on(await read("052"))).toEqual(["052"]);
    expect(on(await read("048"))).toEqual(["048"]);
    const it = now.sold.find((x) => x.head.project === "052") as SoldCalculation;
    const plan = await records.create(PAYMENT_PLAN_KIND, {
      title: "Betalingsplan, 052",
      project: "052",
      body: tidyPlan(newPlan(it, name)),
      note: null,
    });
    expect(plan.ok).toBe(true);
  });
});

describe("a payment plan beside e-conomic (module 5c)", () => {
  const s = sold(1, "048", "1000");
  const plan = planFor(s);
  const first = plan.milestones[0];
  if (!first) throw new Error("row");
  const invoiced = setMilestone(plan, first.id, { invoice: "1042" });

  it("reads e-conomic's invoiced from a project's card, and nothing else", () => {
    expect(cardInvoiced({ invoiced: { state: "known", amount: "200", source: "economic" } })).toBe("200");
    expect(cardInvoiced({ invoiced: { state: "known", amount: "200", source: "budgetark" } })).toBeNull();
    expect(cardInvoiced({ invoiced: { state: "missing", reason: "not-read" } })).toBeNull();
    expect(cardInvoiced(undefined)).toBeNull();
  });

  it("is the difference to the øre, none where they agree, e-conomic isn't known or the plan isn't in kroner", () => {
    expect(economicDifference(invoiced, parseDecimal("200"), "250.004")?.toFixed()).toBe("50");
    expect(economicDifference(invoiced, parseDecimal("200"), "200.004")).toBeNull();
    expect(economicDifference(invoiced, parseDecimal("200"), null)).toBeNull();
    expect(economicDifference({ ...invoiced, currency: "EUR" }, parseDecimal("200"), "250")).toBeNull();
  });

  it("says e-conomic invoicing more, with the next instalment, or less", () => {
    const more = planFlaws({ plan: invoiced, project: "048" }, null, [], [s], [], TODAY, "450");
    expect(kinds(more)).toEqual(["economic-invoiced"]);
    expect(more[0]).toMatchObject({ next: { id: plan.milestones[1]?.id } });
    expect((more[0] as Extract<PlanFlaw, { kind: "economic-invoiced" }>).difference.toFixed()).toBe("250");
    const less = planFlaws({ plan: invoiced, project: "048" }, null, [], [s], [], TODAY, "0");
    expect((less[0] as Extract<PlanFlaw, { kind: "economic-invoiced" }>).difference.toFixed()).toBe("-200");
    expect(planFlaws({ plan: invoiced, project: "048" }, null, [], [s], [], TODAY, "200")).toEqual([]);
  });
});

describe("the instalments e-conomic has invoiced before their number is written here", () => {
  const plan = planFor(sold(1, "048", "1000"));
  const ids = plan.milestones.map((m) => m.id);
  const dated = (...due: (string | null)[]) => ({ ...plan, milestones: plan.milestones.map((m, i) => ({ ...m, due: due[i] ?? null })) });
  const covered = (p: typeof plan, economic: string | null) => [...inEconomic(p, economic)].map((id) => ids.indexOf(id));

  it("covers the rows one after another by their date, each in full or to the krone", () => {
    const all = dated("2026-10-01", "2026-11-01", "2026-12-01", "2027-01-01");
    expect(covered(all, "200")).toEqual([0]);
    expect(covered(all, "199.50")).toEqual([0]);
    expect(covered(all, "198")).toEqual([]);
    expect(covered(all, "499")).toEqual([0, 1]);
    expect(covered(all, "450")).toEqual([0]);
  });

  it("covers a row without a date after those with one, and none before one it can't cover", () => {
    expect(covered(dated(null, "2026-11-01", "2026-12-01", "2027-01-01"), "200")).toEqual([]);
    expect(covered(dated(null, "2026-11-01", "2026-12-01", "2027-01-01"), "300")).toEqual([1]);
  });

  it("counts only what e-conomic has beyond the rows with an invoice, and nothing where its figure isn't known or comparable", () => {
    const marked = { ...plan, milestones: plan.milestones.map((m, i) => (i === 0 ? { ...m, invoice: "1001" } : m)) };
    expect(covered(marked, "200")).toEqual([]);
    expect(covered(marked, "500")).toEqual([1]);
    expect(covered(plan, null)).toEqual([]);
    expect(covered({ ...plan, currency: "EUR" }, "200")).toEqual([]);
  });

  it("gives the plan with those rows as invoiced, and the same plan where there are none", () => {
    expect(withEconomic(plan, "200").milestones.map((m) => m.invoice)).toEqual(["", null, null, null]);
    expect(withEconomic(plan, "0")).toBe(plan);
  });
});

describe("a payment plan's invoices paid, open or overdue (module 5d)", () => {
  const s = sold(1, "048", "1000");
  const plan = planFor(s);
  const [a, b, c, d] = plan.milestones;
  if (!a || !b || !c || !d) throw new Error("rows");
  // Invented invoices, as e-conomic has them on the project: amounts excl. and incl. VAT, and what is still to be paid.
  const invoice = (number: string, net: string, remainder: string, dueDate: string | null = "2026-12-01") => ({
    number,
    date: "2026-11-20",
    dueDate,
    netAmount: net,
    grossAmount: parseDecimal(net).times(1.25).toFixed(),
    remainder,
  });
  const read = (invoices: ReturnType<typeof invoice>[], project = "048", currency = "DKK") => ({
    project,
    currency,
    invoices,
    retrievedAt: "2026-12-20T09:00:00Z",
  });
  const invoiced = (p: ProjectPaymentPlan, numbers: readonly (string | null)[]) =>
    numbers.reduce((x, n, i) => setMilestone(x, x.milestones[i]?.id ?? "", { invoice: n }), p);

  it("finds a row's invoice by its number however it is written, and not where it can't tell which", () => {
    expect(["1043", "Faktura 1043", "nr. 01043", " 1043 "].map(invoiceKey)).toEqual(["1043", "1043", "1043", "1043"]);
    expect(invoiceKey("0")).toBe("0");
    expect(invoiceKey("1043/1044")).toBeNull();
    expect(invoiceKey("faktura")).toBeNull();
  });

  it("says each row's invoice paid, open, overdue or partly paid, one not in e-conomic, and the invoices no row names", () => {
    const p = invoiced(plan, ["1042", "Faktura 1043", "1050", null]);
    const got = planPaid(
      p,
      "048",
      read([
        invoice("1042", "200", "0"),
        invoice("1043", "310", "200", "2026-12-10"),
        invoice("1044", "400", "500", "2026-12-28"),
        invoice("1045", "-50", "0"),
      ]),
      TODAY,
    );
    expect(got?.rows.get(a.id)).toMatchObject({ state: "paid" });
    expect(got?.rows.get(b.id)).toMatchObject({ state: "overdue", partly: true });
    expect(got?.rows.get(c.id)).toEqual({ state: "not-found", invoice: "1050" });
    expect(got?.rows.has(d.id)).toBe(false);
    expect([got?.paid, got?.open, got?.overdue]).toEqual([1, 0, 1]);
    expect([got?.outstanding.toFixed(), got?.overdueAmount.toFixed()]).toEqual(["200", "200"]);
    expect(got?.unplanned.map((i) => i.number)).toEqual(["1044", "1045"]);
    // 1043 is for 310 excl. VAT; its row says 300.
    expect(got?.amounts.map((x) => [x.invoice.number, x.ids, x.difference.toFixed()])).toEqual([["1043", [b.id], "10"]]);
  });

  it("is open, not overdue, on its due date or with none, and counts an invoice billing two rows once, against both", () => {
    const p = invoiced(plan, ["1042", "1043", "1046", "1046"]);
    const got = planPaid(
      p,
      "048",
      read([invoice("1042", "200", "250", TODAY), invoice("1043", "300", "375", null), invoice("1046", "500", "625", "2026-12-21")]),
      TODAY,
    );
    expect([...(got?.rows.values() ?? [])].map((r) => r.state)).toEqual(["open", "open", "open", "open"]);
    expect([got?.open, got?.overdue, got?.outstanding.toFixed()]).toEqual([3, 0, "1250"]);
    expect(got?.amounts).toEqual([]);
  });

  it("isn't set beside another project's invoices, or invoices in another currency", () => {
    const p = invoiced(plan, ["1042"]);
    expect(planPaid(p, "048", read([invoice("1042", "200", "0")], "049"), TODAY)).toBeNull();
    expect(planPaid(p, "048", read([invoice("1042", "200", "0")], "048", "EUR"), TODAY)).toBeNull();
    expect(planPaid(p, null, read([invoice("1042", "200", "0")]), TODAY)).toBeNull();
  });

  it("says what to look at from the invoices, in place of the total e-conomic's card gives", () => {
    const p = invoiced(plan, ["1042", "1043", "1050", "1045"]);
    const paid = planPaid(
      p,
      "048",
      read([
        invoice("1042", "200", "250", "2026-12-01"),
        invoice("1043", "290", "0"),
        invoice("1045", "-100", "0"),
        invoice("1047", "75", "0"),
      ]),
      TODAY,
    );
    const flaws = planFlaws({ plan: p, project: "048" }, null, [], [s], [], TODAY, "9999", paid);
    expect(kinds(flaws)).toEqual(["invoice-overdue", "invoice-not-found", "invoice-credit-note", "invoice-amount", "invoice-unplanned"]);
    expect(flaws[0]).toMatchObject({ ids: [a.id], count: 1, since: "2026-12-01" });
    expect((flaws[0] as Extract<PlanFlaw, { kind: "invoice-overdue" }>).amount.toFixed()).toBe("250");
    expect(flaws[1]).toEqual({ kind: "invoice-not-found", id: c.id, invoice: "1050" });
    expect(flaws[2]).toEqual({ kind: "invoice-credit-note", id: d.id, invoice: "1045" });
    expect((flaws[3] as Extract<PlanFlaw, { kind: "invoice-amount" }>).amount.difference.toFixed()).toBe("-10");
    // Every row has an invoice, so there is no next one to write 1047 on.
    expect(flaws[4]).toMatchObject({ invoice: { number: "1047" }, next: null });
    // Not read one by one: the card's total, as before.
    expect(kinds(planFlaws({ plan: p, project: "048" }, null, [], [s], [], TODAY, "9999"))).toEqual(["economic-invoiced"]);
  });

  it("makes a row for an invoice or credit note the plan doesn't have, with its number, date and amount", () => {
    const row = rowForInvoice(invoice("1045", "-100.50", "0"), "Kreditnota 1045");
    expect(row).toMatchObject({ name: "Kreditnota 1045", due: "2026-11-20", amount: "-100.5", invoice: "1045", changeOrder: null });
  });

  // "Betalt" from both (the owner, 2026-12-21: "both but default e-conomic"), row by row as docs/plans/org-settings.md has it.
  const marked = (p: ProjectPaymentPlan, rowId: string, day = "2026-12-18") => setMilestone(p, rowId, { paid: day });

  it("a row marked paid by hand is paid where e-conomic says nothing of it, whichever word is first", () => {
    const p = marked(invoiced(plan, [null, "1043"]), a.id);
    for (const from of ["economic", "manual"] as const) {
      const unread = payments(p, null, from);
      expect(unread.rows.get(a.id)).toEqual({ from: "hand", day: "2026-12-18", economic: null });
      expect([unread.paid, unread.open, unread.overdue]).toEqual([1, 0, 0]);
      const read_ = payments(p, planPaid(p, "048", read([invoice("1043", "300", "375", "2026-12-28")]), TODAY), from);
      expect(read_.rows.get(a.id)).toEqual({ from: "hand", day: "2026-12-18", economic: null });
      expect([read_.paid, read_.open, read_.overdue, read_.outstanding.toFixed()]).toEqual([1, 1, 0, "375"]);
    }
  });

  it("e-conomic's word first (the default): a mark it says isn't so is said, with the way to take it out, and the invoice stays overdue", () => {
    const p = marked(invoiced(plan, ["1042"]), a.id);
    const paid = planPaid(p, "048", read([invoice("1042", "200", "250", "2026-12-01")]), TODAY);
    const got = payments(p, paid, "economic");
    expect(got.rows.get(a.id)).toMatchObject({ from: "economic", row: { state: "overdue" }, disputed: "2026-12-18" });
    expect([got.paid, got.overdue, got.overdueAmount.toFixed(), got.disputed]).toEqual([0, 1, "250", [a.id]]);
    const flaws = planFlaws({ plan: p, project: "048" }, null, [], [s], [], TODAY, null, paid, "economic");
    expect(kinds(flaws)).toEqual(["invoice-overdue", "paid-disputed"]);
    expect(flaws[1]).toEqual({ kind: "paid-disputed", id: a.id, name: a.name, day: "2026-12-18" });
  });

  it("the mark first: paid by hand, e-conomic's word said beside it, and the invoice neither open nor overdue", () => {
    const p = marked(invoiced(plan, ["1042"]), a.id);
    const paid = planPaid(p, "048", read([invoice("1042", "200", "250", "2026-12-01")]), TODAY);
    const got = payments(p, paid, "manual");
    expect(got.rows.get(a.id)).toMatchObject({ from: "hand", day: "2026-12-18", economic: { state: "overdue" } });
    expect([got.paid, got.open, got.overdue, got.outstanding.toFixed(), got.overdueAmount.toFixed(), got.disputed]).toEqual([
      1,
      0,
      0,
      "0",
      "0",
      [],
    ]);
    expect(kinds(planFlaws({ plan: p, project: "048" }, null, [], [s], [], TODAY, null, paid, "manual"))).toEqual([]);
  });

  it("paid in e-conomic is paid either way, a mark adding nothing; an invoice two rows share is paid only with both marked", () => {
    const p = marked(invoiced(plan, ["1042", "1046", "1046"]), a.id);
    const paid = planPaid(p, "048", read([invoice("1042", "200", "0"), invoice("1046", "500", "625", "2026-12-28")]), TODAY);
    expect(payments(p, paid, "manual").rows.get(a.id)).toMatchObject({ from: "economic", row: { state: "paid" }, disputed: null });
    const one = payments(marked(p, b.id), paid, "manual");
    expect([one.paid, one.open, one.outstanding.toFixed()]).toEqual([1, 1, "625"]);
    const both = payments(marked(marked(p, b.id), c.id), paid, "manual");
    expect([both.paid, both.open, both.outstanding.toFixed()]).toEqual([2, 0, "0"]);
  });

  it("a mark is kept as the plan is saved, and taken out leaves the plan as it was", () => {
    const m = markPaid(plan, a.id, "2026-12-18");
    expect(tidyPlan(m).milestones[0]?.paid).toBe("2026-12-18");
    expect(samePlan(m, plan)).toBe(false);
    const back = markPaid(m, a.id, null);
    expect("paid" in (back.milestones[0] ?? {})).toBe(false);
    expect(JSON.stringify(tidyPlan(back))).toBe(JSON.stringify(tidyPlan(plan)));
  });

  it("a row marked paid isn't late to be invoiced", () => {
    const due = setMilestone(plan, b.id, { due: "2026-12-01", invoice: null });
    expect(kinds(planFlaws({ plan: due, project: "048" }, null, [], [s], [], TODAY))).toContain("overdue");
    expect(kinds(planFlaws({ plan: marked(due, b.id), project: "048" }, null, [], [s], [], TODAY))).not.toContain("overdue");
  });
});

describe("the projects running on their Budgetark alone", () => {
  const known = (amount: string) => ({ state: "known", amount, source: "budgetark" }) as never;
  const alone = (x: object, planned: string[] = []) => onSheetAlone([{ number: "1", name: "Et", ...x } as never], new Set(planned)).length;
  it("are those with an approved revenue, something left to invoice, and no plan", () => {
    expect(alone({ revenue: known("100"), invoiced: known("40") })).toBe(1);
    expect(alone({ revenue: known("100"), invoiced: { state: "missing", reason: "not-read" } })).toBe(1);
    expect(alone({ revenue: known("100"), invoiced: known("40") }, ["1"])).toBe(0);
  });
  it("are not those closed, invoiced in full, or with no revenue known", () => {
    expect(alone({ revenue: known("100"), status: "closed" })).toBe(0);
    expect(alone({ revenue: known("100"), invoiced: known("100") })).toBe(0);
    expect(alone({ revenue: { state: "missing", reason: "no-budgetark" } })).toBe(0);
    // e-conomic's own agreed sum is no Budgetark's.
    expect(alone({ revenue: { state: "known", amount: "100", source: "economic" } })).toBe(0);
    expect(alone({})).toBe(0);
  });
});
