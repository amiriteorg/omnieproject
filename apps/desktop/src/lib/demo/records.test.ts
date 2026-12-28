import {
  budgetFromCalculation,
  calculate,
  invoiceFlaws,
  progressOf,
  readCalculation,
  readPaymentPlan,
  readStade,
  readSubcontract,
  readSubcontractInvoice,
  revisionOf,
  subcontractFigures,
  toInvoice,
} from "@omnie/finance";
import { describe, expect, it } from "vitest";
import { newCalculation } from "../calculation.ts";
import { DEMO_FITTER, DEMO_PEOPLE, type DemoPerson } from "../demo-people.ts";
import type { Records, Result } from "../records.ts";
import { company, toOre } from "./portfolio.ts";
import { demoPaymentPlans, demoRecords } from "./records.ts";

// The demo's records: the portal's rules (versions, conflicts, approval freezes, figures worked out on saving) in the page's
// memory, starting from two invented calculations.

const NOW = new Date("2026-12-19T09:00:00Z");
const value = <T>(r: Result<T>): T => {
  if (!r.ok) throw new Error(`expected ok, got ${r.failure.code}`);
  return r.value;
};

async function draftOf(records: Records) {
  const { records: listed } = value(await records.list("calculation"));
  const draft = listed.find((h) => h.state === "draft");
  if (!draft) throw new Error("no draft");
  return draft;
}

describe("the demo's records", () => {
  it("has quotes in every stage, one for each calculation, with who they are to", async () => {
    const records = demoRecords(() => NOW);
    const { quotes, cut } = value(await records.quotes());
    expect(cut).toBe(false);
    expect(quotes).toHaveLength(18);
    const of = (title: string) => quotes.find((q) => q.head.title === title);
    expect(of("Fjordgade 17")).toMatchObject({ customer: "Ejerforeningen Fjorden", currency: "DKK", quote: { version: 1 } });
    expect(of("Eksempelvej 7, tilbud")).toMatchObject({ customer: null, quote: null });
    // One for each calculation, as the portal has it.
    const again = await records.create("quote", {
      title: "x",
      project: null,
      body: { format: 1, calculation: of("Fjordgade 17")?.head.id, sent: null, followUp: null, decided: null, source: null },
      note: null,
    });
    expect(again).toMatchObject({ ok: false, failure: { code: "bad-basis", problem: "quote-exists" } });
    expect(await records.approve("quote", of("Fjordgade 17")?.quote?.id ?? "", 1, "x")).toMatchObject({ failure: { code: "forbidden" } });
  });

  it("numbers offers in the year's own series, once each, those sent by the day they were", async () => {
    const records = demoRecords(() => NOW);
    const { quotes } = value(await records.quotes());
    const sent = quotes
      .flatMap((q) => {
        const on = (q.quote?.body as { sent: { on: string } | null } | undefined)?.sent?.on;
        return on ? [{ on, number: q.number ?? "" }] : [];
      })
      .sort((a, b) => a.number.localeCompare(b.number));
    expect(sent.map((s) => s.on)).toEqual(sent.map((s) => s.on).sort());
    expect(sent.every((s) => s.number.startsWith(`${s.on.slice(0, 4)}-`))).toBe(true);
    expect(new Set(sent.map((s) => s.number)).size).toBe(sent.length);
    const draft = quotes.find((q) => q.head.title === "Eksempelvej 7, tilbud")?.head.id ?? "";
    expect(value(await records.offerNumber(draft))).toBeNull();
    const given = value(await records.giveOfferNumber(draft));
    const year = String(NOW.getFullYear());
    const last = Math.max(...sent.filter((s) => s.number.startsWith(year)).map((s) => Number(s.number.slice(5))));
    expect(given).toBe(`${year}-${String(last + 1).padStart(3, "0")}`);
    expect(value(await records.giveOfferNumber(draft))).toBe(given);
    expect(value(await records.offerNumber(draft))).toBe(given);
    expect(await records.giveOfferNumber("nope")).toMatchObject({ failure: { code: "not-found" } });
  });

  it("start with an approved and a draft calculation, both readable, with the figures worked out", async () => {
    const records = demoRecords(() => NOW);
    const { records: listed, names } = value(await records.list("calculation"));
    // The two it is about, and a year of quotes behind Tilbud.
    expect(listed).toHaveLength(18);
    expect(listed[0]).toMatchObject({ title: "Eksempelvej 7, tilbud", state: "draft" });
    expect(names).toEqual({ demo: "Dorthe Dam", "demo-mette": "Mette Krogh" });
    const approved = listed.find((h) => h.project === "048");
    expect(approved).toMatchObject({ project: "048", approvedRole: "management", approvedBy: "demo" });
    expect(approved?.approvedNote).not.toBe("");
    for (const head of listed) {
      const got = value(await records.get("calculation", head.id));
      expect(readCalculation(got.body).ok).toBe(true);
      const figures = (got.body as { figures: { cost: string; price: string | null; undistributed: string } }).figures;
      expect(Number(figures.price)).toBeGreaterThan(Number(figures.cost));
      expect(figures.undistributed).toBe("0");
    }
    expect(value(await records.list("calculation", "048")).records).toHaveLength(1);
    expect(value(await records.list("offer")).records).toEqual([]);
  });

  it("a save from the newest version adds one; from an older one it is a conflict, saying who saved", async () => {
    const records = demoRecords(() => NOW);
    const head = await draftOf(records);
    const body = newCalculation([{ number: "2", name: "Stål" }]);
    const saved = value(await records.save("calculation", head.id, head.version, { title: "Ny", project: "036", body, note: "Ryddet" }));
    expect(saved.record).toMatchObject({ version: 2, title: "Ny", project: "036", updatedAt: NOW.toISOString() });
    const late = await records.save("calculation", head.id, head.version, { title: "Gammel", project: null, body, note: null });
    expect(late).toEqual({ ok: false, failure: { code: "conflict", head: saved.record, names: { demo: "Dorthe Dam" } } });
    const history = value(await records.history("calculation", head.id));
    expect(history.map((v) => [v.version, v.note])).toEqual([
      [2, "Ryddet"],
      [1, null],
    ]);
    expect(history[0]?.sha256).toMatch(/^[0-9a-f]{64}$/);
    // Version 1 is still there as it was.
    expect(value(await records.get("calculation", head.id, 1)).body).not.toEqual(value(await records.get("calculation", head.id)).body);
  });

  it("keeps the figures it works out, never ones it was sent, and refuses a body it can't read", async () => {
    const records = demoRecords(() => NOW);
    const body = { ...newCalculation([]), figures: { cost: "1", price: "999999" } };
    const written = value(await records.create("calculation", { title: "Tom", project: null, body, note: null }));
    const got = value(await records.get("calculation", written.record.id));
    expect((got.body as { figures: { cost: string } }).figures.cost).toBe("0");
    const bad = await records.create("calculation", { title: "Forkert", project: null, body: { format: 2 }, note: null });
    expect(bad.ok).toBe(false);
    expect(!bad.ok && bad.failure.code).toBe("bad-record");
  });

  it("an approval needs a reason, and freezes the record", async () => {
    const records = demoRecords(() => NOW);
    const head = await draftOf(records);
    expect(await records.approve("calculation", head.id, head.version, "  ")).toEqual({ ok: false, failure: { code: "bad-input" } });
    const done = value(await records.approve("calculation", head.id, head.version, " Solgt "));
    expect(done.record).toMatchObject({ state: "approved", approvedNote: "Solgt", approvedRole: "management", version: head.version });
    const after = await records.save("calculation", head.id, head.version, {
      title: "x",
      project: null,
      body: newCalculation(),
      note: null,
    });
    expect(!after.ok && after.failure.code).toBe("approved");
  });

  it("a body read back is a copy: changing it changes nothing kept", async () => {
    const records = demoRecords(() => NOW);
    const head = await draftOf(records);
    const got = value(await records.get("calculation", head.id));
    (got.body as { groups: unknown[] }).groups.length = 0;
    expect((value(await records.get("calculation", head.id)).body as { groups: unknown[] }).groups.length).toBeGreaterThan(0);
    expect(await records.get("calculation", crypto.randomUUID())).toEqual({ ok: false, failure: { code: "not-found" } });
  });
});

describe("the demo's budgets (module 3)", () => {
  /** The sold demo calculation, and the original budget it makes. */
  async function sold(records: Records) {
    const { records: listed } = value(await records.list("calculation"));
    const head = listed.find((h) => h.state === "approved");
    if (!head) throw new Error("no sold calculation");
    const read = readCalculation(value(await records.get("calculation", head.id)).body);
    if (!read.ok) throw new Error("unreadable");
    const made = budgetFromCalculation(read.calculation, calculate(read.calculation), { id: head.id, version: head.version }, "Rest");
    if (!made.ok) throw new Error(made.reason);
    return { head, budget: made.budget };
  }
  const draft = (body: unknown, project: string | null = "048") => ({ title: "Lyngby Hovedgade 22, budget", project, body, note: null });

  it("follow the portal's rules: a project's, made from what was sold, revised by the newest, never forked", async () => {
    const records = demoRecords(() => NOW);
    const { budget } = await sold(records);
    const failure = async (r: Promise<Result<unknown>>) => {
      const got = await r;
      return got.ok ? null : got.failure;
    };
    expect(await failure(records.create("budget", draft(budget, null)))).toEqual({ code: "bad-input" });
    expect(await failure(records.create("budget", draft(budget, "049")))).toEqual({ code: "bad-basis", problem: "basis-other-project" });
    const draftCalc = await draftOf(records);
    const fromDraft = { ...budget, basis: { kind: "calculation" as const, id: draftCalc.id, version: 1 } };
    expect(await failure(records.create("budget", draft(fromDraft)))).toEqual({ code: "bad-basis", problem: "basis-not-approved" });

    const first = value(await records.create("budget", draft(budget))).record;
    value(await records.approve("budget", first.id, 1, "Overdraget"));
    expect(await failure(records.create("budget", draft(budget)))).toEqual({ code: "bad-basis", problem: "budget-exists" });
    const revision = (reason: string) => ({ ...revisionOf(budget, { id: first.id, version: 1 }), reason });
    const a = value(await records.create("budget", draft(revision("Tillæg 1")))).record;
    const b = value(await records.create("budget", draft(revision("Tillæg 2")))).record;
    value(await records.approve("budget", a.id, 1, "Godkendt"));
    expect(await failure(records.approve("budget", b.id, 1, "Godkendt"))).toEqual({ code: "bad-basis", problem: "basis-not-newest" });
    const kept = value(await records.get("budget", a.id)).body as { figures: { ratio: string | null } };
    expect(kept.figures.ratio).not.toBeNull();
  });

  it("take in only the project's signed change orders, as they were signed, in the budget's currency (module 4)", async () => {
    const records = demoRecords(() => NOW);
    const { budget } = await sold(records);
    const failure = async (r: Promise<Result<unknown>>) => {
      const got = await r;
      return got.ok ? null : got.failure;
    };
    const first = value(await records.create("budget", draft(budget))).record;
    value(await records.approve("budget", first.id, 1, "Overdraget"));
    const changeOrder = async (number: string, project: string, currency = "DKK") =>
      value(
        await records.create("change-order", {
          title: "Aftaleseddel",
          project,
          body: { format: 1, currency, number, state: "submitted", description: "", revenue: "12000", lines: [] },
          note: null,
        }),
      ).record;
    const sign = async (id: string) => value(await records.approve("change-order", id, 1, "Underskrevet")).record;
    const signed = await sign((await changeOrder("AS-1", "048")).id);
    const unsigned = await changeOrder("AS-2", "048");
    const elsewhere = await sign((await changeOrder("AS-1", "049")).id);
    const inEuro = await sign((await changeOrder("AS-3", "048", "EUR")).id);
    const naming = (...refs: { readonly id: string; readonly version: number }[]) =>
      draft({ ...revisionOf(budget, { id: first.id, version: 1 }), reason: "Aftalesedler", changeOrders: refs });
    const ref = (h: { readonly id: string; readonly version: number }) => ({ id: h.id, version: h.version });
    expect(await failure(records.create("budget", naming(ref(unsigned))))).toEqual({ code: "bad-basis", problem: "change-order-unsigned" });
    expect(await failure(records.create("budget", naming({ id: signed.id, version: 2 })))).toEqual({
      code: "bad-basis",
      problem: "change-order-unsigned",
    });
    expect(await failure(records.create("budget", naming(ref(elsewhere))))).toEqual({ code: "bad-basis", problem: "change-order-missing" });
    expect(await failure(records.create("budget", naming({ id: first.id, version: 1 })))).toEqual({
      code: "bad-basis",
      problem: "change-order-missing",
    });
    expect(await failure(records.create("budget", naming(ref(inEuro))))).toEqual({ code: "bad-basis", problem: "change-order-currency" });
    const taking = value(await records.create("budget", naming(ref(signed)))).record;
    expect(value(await records.approve("budget", taking.id, 1, "Godkendt")).record.state).toBe("approved");
  });
});

describe("the demo's change orders (module 4)", () => {
  const order = (number: string, state = "submitted") => ({
    format: 1,
    currency: "DKK",
    number,
    state,
    description: "Ekstra værn.",
    revenue: "12000",
    lines: [{ number: "2", name: "Stål", cost: "8000" }],
  });
  const draft = (body: unknown, project: string | null = "048") => ({ title: "Aftaleseddel", project, body, note: null });
  const failure = async (r: Promise<Result<unknown>>) => {
    const got = await r;
    return got.ok ? null : got.failure;
  };

  it("follow the portal's rules: a project's, one number each, signed only if not decided against", async () => {
    const records = demoRecords(() => NOW);
    expect(await failure(records.create("change-order", draft(order("1"), null)))).toEqual({ code: "bad-input" });
    const first = value(await records.create("change-order", draft(order("AS-1")))).record;
    expect(await failure(records.create("change-order", draft(order("as-1"))))).toEqual({ code: "bad-basis", problem: "number-taken" });
    expect((await records.create("change-order", draft(order("AS-1"), "049"))).ok).toBe(true);
    expect((await records.save("change-order", first.id, 1, draft(order("AS-1", "disputed")))).ok).toBe(true);

    const no = value(await records.create("change-order", draft(order("2", "rejected")))).record;
    expect(await failure(records.approve("change-order", no.id, 1, "Underskrevet"))).toEqual({ code: "bad-basis", problem: "closed" });
    value(await records.save("change-order", no.id, 1, draft(order("2"))));
    expect(value(await records.approve("change-order", no.id, 2, "Underskrevet")).record.state).toBe("approved");
    const kept = value(await records.get("change-order", no.id)).body as { figures: { margin: string } };
    expect(kept.figures.margin).toBe("4000");
  });
});

describe("the demo's payment plans (module 5)", () => {
  const failure = async (r: Promise<Result<unknown>>) => {
    const got = await r;
    return got.ok ? null : got.failure;
  };
  const plan = (contract: unknown, milestones: unknown[] = []) => ({
    format: 1,
    currency: "DKK",
    contract,
    vatPercent: "25",
    termsDays: 8,
    milestones,
    note: "",
  });
  const row = (id: string, amount: string, changeOrder: string | null = null) => ({
    id,
    name: `Rate ${id}`,
    phase: null,
    due: null,
    amount,
    changeOrder,
    invoice: null,
  });
  const draft = (body: unknown, project: string | null = "048") => ({ title: "Betalingsplan", project, body, note: null });

  it("follow the portal's rules: the project's one, invoicing its sold calculation and signed change orders; never approved", async () => {
    const records = demoRecords(() => NOW);
    const calculations = value(await records.list("calculation")).records;
    const sold = calculations.find((h) => h.state === "approved");
    const unsold = calculations.find((h) => h.state === "draft");
    if (!sold || !unsold) throw new Error("no calculations");
    const contract = { kind: "calculation", id: sold.id, version: sold.version };

    expect(await failure(records.create("payment-plan", draft(plan(contract), null)))).toEqual({ code: "bad-input" });
    expect(await failure(records.create("payment-plan", draft(plan(contract), "049")))).toEqual({
      code: "bad-basis",
      problem: "basis-other-project",
    });
    expect(await failure(records.create("payment-plan", draft(plan({ ...contract, version: sold.version + 1 }))))).toEqual({
      code: "bad-basis",
      problem: "basis-not-approved",
    });
    // The offer not sold, put on the project: not what a plan invoices.
    const offer = value(await records.get("calculation", unsold.id)).body;
    value(await records.save("calculation", unsold.id, unsold.version, { title: "Tilbud", project: "048", body: offer, note: null }));
    expect(await failure(records.create("payment-plan", draft(plan({ kind: "calculation", id: unsold.id, version: 2 }))))).toEqual({
      code: "bad-basis",
      problem: "basis-not-approved",
    });

    const first = value(await records.create("payment-plan", draft(plan(contract, [row("m1", "100000")])))).record;
    const kept = value(await records.get("payment-plan", first.id)).body as { figures: { total: string } };
    expect(kept.figures.total).toBe("125000");
    expect(await failure(records.create("payment-plan", draft(plan(contract))))).toEqual({ code: "bad-basis", problem: "plan-exists" });
    // Another project's, sold before Omnie: the contract sum stated.
    expect((await records.create("payment-plan", draft(plan({ kind: "stated", amount: "900000" }), "049"))).ok).toBe(true);

    // A change order on its own row: only a signed one of the project's.
    const order = value(
      await records.create("change-order", {
        title: "Aftaleseddel",
        project: "048",
        body: { format: 1, currency: "DKK", number: "AS-1", state: "submitted", description: "", revenue: "12000", lines: [] },
        note: null,
      }),
    ).record;
    const withOrder = draft(plan(contract, [row("m1", "100000"), row("m2", "12000", order.id)]));
    expect(await failure(records.save("payment-plan", first.id, 1, withOrder))).toEqual({
      code: "bad-basis",
      problem: "change-order-unsigned",
    });
    value(await records.approve("change-order", order.id, 1, "Underskrevet"));
    expect(value(await records.save("payment-plan", first.id, 1, withOrder)).record.version).toBe(2);
    expect(await failure(records.approve("payment-plan", first.id, 2, "Aftalt"))).toEqual({ code: "forbidden" });
  });
});

describe("the demo's payment plans to start with (2026-12-21)", () => {
  it("are one for each project under way, as its Faktureringsskema and e-conomic have it, one due soon and one overdue", async () => {
    const records = demoRecords(() => NOW);
    const listed = value(await records.list("payment-plan")).records;
    expect(listed.map((h) => h.project).sort()).toEqual(["036", "038", "041", "046"]);
    expect(listed.every((h) => h.state === "draft")).toBe(true);
    const made = company(NOW).made;
    const plans = demoPaymentPlans(NOW);
    for (const plan of plans) {
      const read = readPaymentPlan(plan.body);
      if (!read.ok) throw new Error(`${plan.project}: ${JSON.stringify(read.problems)}`);
      const project = made.find((m) => m.plan.number === plan.project);
      const sheet = project?.plan.paymentPlan;
      if (!project || !sheet) throw new Error(plan.project);
      // Every row the sheet has, each invoiced one with its invoice, and what is invoiced is what e-conomic has.
      expect(read.plan.milestones.map((m) => [m.name, m.invoice])).toEqual(sheet.items.map((it) => [it.label, it.invoice?.number ?? null]));
      expect(toOre(read.figures.invoiced.toFixed())).toBe(project.economic?.invoiced);
      // The sum agreed is every row, so no row is past the contract.
      expect(read.plan.contract).toEqual({ kind: "stated", amount: read.figures.planned.toFixed(2) });
    }
    const soon = toInvoice(
      plans.map((p) => readPaymentPlan(p.body)).flatMap((r) => (r.ok ? [r.plan] : [])),
      "2026-12-19",
    );
    expect(soon.soonCount).toBe(1);
    expect(soon.overdueCount).toBe(1);
    expect(soon.undatedCount).toBe(0);
  });
});

describe("the demo's stades (module 6)", () => {
  const stade = (months: readonly unknown[] = []) => ({
    format: 1,
    currency: "DKK",
    parts: [{ id: "a", name: "Hele projektet", value: "1000000" }],
    months,
    note: "",
  });
  const draft = (body: unknown, project: string | null = "048") => ({ title: "Stade", project, body, note: null });
  const failure = async (r: Promise<Result<unknown>>) => {
    const got = await r;
    return got.ok ? null : got.failure;
  };

  it("follow the portal's rules: a project's, its one, each month's work done worked out; never approved", async () => {
    const records = demoRecords(() => NOW);
    expect(await failure(records.create("stade", draft(stade(), null)))).toEqual({ code: "bad-input" });
    expect((await failure(records.create("stade", draft({ ...stade(), parts: [] }))))?.code).toBe("bad-record");
    const first = value(await records.create("stade", draft(stade([{ month: "2026-11", percents: { a: "42.5" }, note: "" }])))).record;
    const kept = value(await records.get("stade", first.id)).body as { figures: { months: { earned: string; percent: string }[] } };
    expect(kept.figures.months).toEqual([{ month: "2026-11", earned: "425000", percent: "42.5" }]);
    expect(await failure(records.create("stade", draft(stade())))).toEqual({ code: "bad-basis", problem: "stade-exists" });
    expect((await records.create("stade", draft(stade(), "049"))).ok).toBe(true);
    expect(value(await records.save("stade", first.id, 1, draft(stade()))).record.version).toBe(2);
    expect(await failure(records.approve("stade", first.id, 2, "Ok"))).toEqual({ code: "forbidden" });
  });
});

describe("the demo's hours (module 7)", () => {
  // 2026-12-15, a Tuesday, at noon in Copenhagen: the fitter's month so far is 1–14 December.
  const TUESDAY = new Date("2026-12-15T11:00:00Z");
  const seen = () => {
    let as: DemoPerson = DEMO_PEOPLE[0];
    const records = demoRecords(
      () => TUESDAY,
      () => as,
    );
    return { records, act: (next: DemoPerson) => (as = next) };
  };
  type Sheet = { person: string; month: string; days: { date: string; lines: { project: string; hours: string; note: string }[] }[] };

  it("the office has each project's crew, everyone's hours and the rates", async () => {
    const { records } = seen();
    const crews = value(await records.list("crew"));
    expect(crews.records.map((h) => h.project).sort()).toEqual(["036", "038", "039", "041", "046"]);
    const sheets = value(await records.list("timesheet"));
    expect(new Set(sheets.records.map((h) => h.subject)).size).toBe(5);
    expect(value(await records.list("timesheet", undefined, "demo-sara")).records.every((h) => h.subject === "demo-sara")).toBe(true);
    // Last month approved, but for one person, still waiting.
    const waiting = sheets.records.filter((h) => h.state === "draft" && h.title.endsWith("2026-11"));
    expect(waiting.map((h) => h.subject)).toEqual(["demo-ahmed"]);
    expect(value(await records.list("rates")).records).toHaveLength(1);
  });

  it("the office has the fitters to put on a crew, and a project's hours at their rates; a fitter has neither", async () => {
    const { records, act } = seen();
    const fitters = value(await records.fitters());
    expect(fitters.map((f) => f.name)).toEqual(["Ahmed Rahimi", "Jonas Friis", "Mads Kjær", "Nora Bech", "Peter Holm", "Sara Lind"]);
    const cost = value(await records.hoursCost("036"));
    expect(cost.currency).toBe("DKK");
    expect(Number(cost.hours)).toBeGreaterThan(0);
    expect(cost.unpriced).toBe("0");
    // Each line at its person's rate: the cost is between the lowest rate and the highest, times the hours.
    expect(Number(cost.cost)).toBeGreaterThanOrEqual(395 * Number(cost.hours));
    expect(Number(cost.cost)).toBeLessThanOrEqual(470 * Number(cost.hours));
    expect(cost.months.map((m) => m.month)).toEqual(["2026-11", "2026-12"]);
    // Peter left 036 in September, before the hours the demo has: Mads and Sara have hours on it.
    expect(cost.people.map((p) => p.name)).toEqual(["Mads Kjær", "Sara Lind"]);
    expect(cost.people.reduce((a, p) => a + Number(p.hours), 0)).toBe(Number(cost.hours));
    expect(value(await records.hoursCost("999"))).toMatchObject({ hours: "0", cost: "0.00", months: [], people: [] });
    act(DEMO_FITTER);
    expect(await records.fitters()).toEqual({ ok: false, failure: { code: "forbidden" } });
    expect(await records.hoursCost("036")).toEqual({ ok: false, failure: { code: "forbidden" } });
  });

  it("has the organization's one crew plan, and a week planned in it is one to register hours on", async () => {
    const { records, act } = seen();
    const { plan, revision } = value(await records.crewPlan());
    // The plan's Mads is the fitter Mads; the fitters it hadn't are there too, once each.
    expect(plan.people.filter((p) => p.name === "Mads Kjær").map((p) => p.user)).toEqual([DEMO_FITTER.id]);
    expect(plan.people.map((p) => p.name)).toContain("Jonas Friis");
    expect(plan.away.length).toBeGreaterThan(0);
    const mads = plan.people.find((p) => p.user === DEMO_FITTER.id)?.id ?? "";
    const next = {
      ...plan,
      assignments: [{ id: "n1", person: mads, project: "048", projectName: "Lyngby Hovedgade 22", from: "2026-12-14", weeks: 1 }],
      away: [{ id: "w1", person: mads, kind: "holiday" as const, from: "2026-12-28", to: "2026-12-30" }],
    };
    expect(value(await records.keepCrewPlan(revision, next))).toMatchObject({ kept: true, crew: { revision: revision + 1 } });
    // Saved again from the same revision: refused, with the newest.
    const late = value(await records.keepCrewPlan(revision, plan));
    expect(late).toMatchObject({ kept: false, crew: { revision: revision + 1, plan: { assignments: next.assignments } } });
    act(DEMO_FITTER);
    const mine = value(await records.myWork());
    expect(mine.work).toContainEqual({ project: "048", projectName: "Lyngby Hovedgade 22", from: "2026-12-14", to: "2026-12-20" });
    // Their own days away, without whose or any ID.
    expect(mine.away).toEqual([{ kind: "holiday", from: "2026-12-28", to: "2026-12-30" }]);
  });

  it("a fitter reaches their own hours and the projects they are on, nothing else", async () => {
    const { records, act } = seen();
    const sara = value(await records.list("timesheet", undefined, "demo-sara")).records[0];
    act(DEMO_FITTER);
    expect(value(await records.myWork())).toEqual({
      work: [
        { project: "036", projectName: "Strandvejen 12", from: "2026-04-01", to: null },
        { project: "038", projectName: "Østerbrogade 88", from: "2026-12-01", to: null },
        { project: "046", projectName: "Valby Langgade 60", from: "2026-06-01", to: null },
      ],
      away: [],
    });
    expect(await records.crewPlan()).toEqual({ ok: false, failure: { code: "forbidden" } });
    // Their own list, whatever is asked.
    const mine = value(await records.list("timesheet", undefined, "demo-sara")).records;
    expect(mine.map((h) => [h.subject, h.state, h.title])).toEqual([
      [DEMO_FITTER.id, "draft", "Mads Kjær, timer 2026-12"],
      [DEMO_FITTER.id, "approved", "Mads Kjær, timer 2026-11"],
    ]);
    for (const kind of ["crew", "rates", "calculation", "stade"]) {
      expect(await records.list(kind)).toEqual({ ok: false, failure: { code: "forbidden" } });
    }
    if (!sara) throw new Error("no timesheet of Sara's");
    expect(await records.get("timesheet", sara.id)).toEqual({ ok: false, failure: { code: "not-found" } });
    expect(await records.history("timesheet", sara.id)).toEqual({ ok: false, failure: { code: "not-found" } });
    const december = value(await records.get("timesheet", mine[0]?.id ?? ""));
    const body = december.body as Sheet;
    expect(body.days.at(-1)?.date).toBe("2026-12-14");
    expect(await records.approve("timesheet", december.head.id, december.head.version, "Ja")).toEqual({
      ok: false,
      failure: { code: "forbidden" },
    });
  });

  it("a fitter's day is kept by the portal's rules: their projects, no day ahead, one sheet a month, never another's", async () => {
    const { records, act } = seen();
    act(DEMO_FITTER);
    const [december, november] = value(await records.list("timesheet")).records;
    if (!december || !november) throw new Error("no timesheets");
    const body = value(await records.get("timesheet", december.id)).body as Sheet;
    const withDay = (date: string, project: string, hours = "7.5") => ({
      ...body,
      days: [...body.days, { date, lines: [{ project, hours, note: "" }] }],
    });
    const draft = (b: unknown) => ({ title: december.title, project: null, body: b, note: null });
    const saved = value(await records.save("timesheet", december.id, december.version, draft(withDay("2026-12-15", "036"))));
    expect(saved.record).toMatchObject({ version: 2, updatedBy: DEMO_FITTER.id, subject: DEMO_FITTER.id });
    expect(value(await records.history("timesheet", december.id))[0]).toMatchObject({ by: DEMO_FITTER.id, byName: "Mads Kjær" });
    const v = saved.record.version;
    const rule = (problem: string) => ({ ok: false, failure: { code: "bad-basis", problem } });
    expect(await records.save("timesheet", december.id, v, draft(withDay("2026-12-15", "039")))).toEqual(rule("not-on-crew"));
    expect(await records.save("timesheet", december.id, v, draft(withDay("2026-12-16", "036")))).toEqual(rule("future-day"));
    expect(await records.create("timesheet", draft(body))).toEqual(rule("timesheet-exists"));
    expect(await records.create("timesheet", draft({ ...body, person: "demo-sara", name: "Sara Lind" }))).toEqual({
      ok: false,
      failure: { code: "forbidden" },
    });
    expect(await records.save("timesheet", december.id, v, draft({ ...body, person: "demo-sara" }))).toEqual({
      ok: false,
      failure: { code: "bad-input" },
    });
    // Last month is approved: frozen.
    const old = value(await records.get("timesheet", november.id)).body;
    expect((await records.save("timesheet", november.id, november.version, draft(old))).ok).toBe(false);
  });

  it("hours approved by a period are kept by the portal's rules, and freeze those days in the timesheets (2026-12-21)", async () => {
    const { records, act } = seen();
    const mine = value(await records.list("timesheet", undefined, DEMO_FITTER.id)).records;
    const sheets = await Promise.all(mine.map(async (h) => ({ head: h, body: value(await records.get("timesheet", h.id)).body as Sheet })));
    const december = sheets.find((x) => x.body.month === "2026-12");
    if (!december) throw new Error("no December");
    /** An approval of Mads's days from `from` to `to`, copied from his timesheets. */
    const approval = (from: string, to: string) => ({
      title: `Mads Kjær, timer ${from}–${to}`,
      project: null,
      note: null,
      body: {
        format: 1,
        person: DEMO_FITTER.id,
        name: "Mads Kjær",
        from,
        to,
        days: sheets
          .flatMap((x) => x.body.days)
          .filter((d) => from <= d.date && d.date <= to && d.lines.length > 0)
          .sort((a, b) => a.date.localeCompare(b.date)),
        note: "",
      },
    });
    const rule = (problem: string) => ({ ok: false, failure: { code: "bad-basis", problem } });
    // The week of Monday 30 November, across the months.
    const week = value(await records.create("hours-approval", approval("2026-11-30", "2026-12-06")));
    expect(week.record).toMatchObject({ subject: DEMO_FITTER.id, project: null, state: "draft" });
    expect(await records.create("hours-approval", approval("2026-12-06", "2026-12-12"))).toEqual(rule("approval-overlaps"));
    expect(await records.create("hours-approval", approval("2026-12-08", "2026-12-15"))).toEqual(rule("period-open"));
    expect(
      await records.create("hours-approval", {
        ...approval("2026-12-07", "2026-12-13"),
        body: { ...approval("2026-12-07", "2026-12-13").body, days: [] },
      }),
    ).toEqual(rule("approval-differs"));
    expect(await records.save("hours-approval", week.record.id, 1, approval("2026-11-30", "2026-12-06"))).toEqual(rule("approval-kept"));
    expect(await records.approve("hours-approval", week.record.id, 1, "Ja")).toEqual({ ok: false, failure: { code: "forbidden" } });
    // The fitter reads it, makes none, and can't change a day in it; a day after it is theirs to write.
    act(DEMO_FITTER);
    expect(value(await records.list("hours-approval")).records.map((h) => h.id)).toEqual([week.record.id]);
    expect(await records.create("hours-approval", approval("2026-12-07", "2026-12-13"))).toEqual({
      ok: false,
      failure: { code: "forbidden" },
    });
    const draft = (days: Sheet["days"]) => ({ title: december.head.title, project: null, body: { ...december.body, days }, note: null });
    const changed = december.body.days.map((d) =>
      d.date === "2026-12-01" ? { ...d, lines: [{ project: "036", hours: "1", note: "" }] } : d,
    );
    expect(await records.save("timesheet", december.head.id, december.head.version, draft(changed))).toEqual(rule("period-approved"));
    const later = [...december.body.days, { date: "2026-12-15", lines: [{ project: "036", hours: "7.5", note: "" }] }];
    expect((await records.save("timesheet", december.head.id, december.head.version, draft(later))).ok).toBe(true);
  });
});

describe("the demo's subcontractors (module 8)", () => {
  const AT = new Date("2026-12-15T09:00:00Z");

  /** Every invoice by number: its state, what it may be approved for, and what Omnie finds on it. */
  async function judged(records: Records) {
    const out = new Map<string, { state: string; may: string | null; flaws: string[]; id: string; project: string | null }>();
    const stades = value(await records.list("stade")).records;
    const invoices = value(await records.list("subcontract-invoice")).records;
    for (const h of value(await records.list("subcontract")).records) {
      const read = readSubcontract(value(await records.get("subcontract", h.id)).body);
      if (!read.ok) throw new Error("subcontract");
      const sh = stades.find((x) => x.project === h.project);
      const st = sh ? readStade(value(await records.get("stade", sh.id)).body) : null;
      const stade = st?.ok ? st.stade : null;
      const kept = [];
      for (const ih of invoices.filter((x) => x.project === h.project)) {
        const r = readSubcontractInvoice(value(await records.get("subcontract-invoice", ih.id)).body);
        if (r.ok && r.invoice.subcontract === h.id) kept.push({ id: ih.id, invoice: r.invoice, approved: ih.state === "approved" });
      }
      const f = subcontractFigures(read.subcontract, kept, (i) => progressOf(read.subcontract, i, stade));
      for (const x of f.invoices) {
        const k = kept.find((q) => q.id === x.id);
        if (!k) continue;
        out.set(k.invoice.number, {
          id: k.id,
          project: h.project,
          state: x.state,
          may: x.may?.toFixed() ?? null,
          flaws: invoiceFlaws(k.invoice, x, f.contract, "2026-12-15").map((q) => q.kind),
        });
      }
    }
    return out;
  }

  it("has six firms on five projects, their invoices showing each case Omnie finds", async () => {
    const records = demoRecords(() => AT);
    const firms = value(await records.list("subcontract")).records;
    expect(firms.map((h) => h.project).sort()).toEqual(["036", "036", "038", "039", "041", "046"]);
    const all = await judged(records);
    expect(all.get("S-5602")).toMatchObject({ state: "waiting", may: "24000", flaws: ["due"] });
    expect(all.get("NA-2077")).toMatchObject({ state: "waiting", may: "169490", flaws: ["beyond-work", "claimed-ahead", "due"] });
    expect(all.get("KF-118")).toMatchObject({ state: "held", flaws: [] });
    expect(all.get("KF-131")).toMatchObject({ state: "waiting", flaws: ["due"] });
    expect(all.get("GA-77")).toMatchObject({ state: "waiting", may: null, flaws: ["no-progress"] });
    expect(all.get("EP-9080")).toMatchObject({ state: "waiting", may: "25000", flaws: [] });
    // Approved ones were approved for what the work justified then, and are decided.
    expect([...all.values()].filter((x) => x.state === "approved")).toHaveLength(7);
    expect([...all.values()].filter((x) => x.state === "approved").every((x) => x.flaws.length === 0)).toBe(true);
  });

  it("keeps the portal's rules: one number per firm, approved with an amount and no hold, a firm's contract never approved", async () => {
    const records = demoRecords(() => AT);
    const all = await judged(records);
    const s5602 = all.get("S-5602");
    const kf118 = all.get("KF-118");
    if (!s5602 || !kf118) throw new Error("no invoices");
    const got = value(await records.get("subcontract-invoice", s5602.id));
    const body = got.body as Record<string, unknown>;
    const draft = (b: unknown) => ({ title: "Faktura", project: "036", body: b, note: null });
    const rule = (problem: string) => ({ ok: false, failure: { code: "bad-basis", problem } });
    expect(await records.create("subcontract-invoice", draft({ ...body, number: "s-5602" }))).toEqual(rule("invoice-number-exists"));
    expect(await records.create("subcontract-invoice", { ...draft({ ...body, number: "S-9999" }), project: "038" })).toEqual(
      rule("subcontract-missing"),
    );
    expect(await records.approve("subcontract-invoice", s5602.id, got.head.version, "Ok")).toEqual(rule("approved-missing"));
    const saved = value(await records.save("subcontract-invoice", s5602.id, got.head.version, draft({ ...body, approved: "24000" })));
    const done = value(await records.approve("subcontract-invoice", s5602.id, saved.record.version, "Godkendt efter stade"));
    expect(done.record).toMatchObject({ state: "approved", approvedNote: "Godkendt efter stade" });
    const held = value(await records.get("subcontract-invoice", kf118.id));
    const heldBody = held.body as Record<string, unknown>;
    const withAmount = value(
      await records.save("subcontract-invoice", kf118.id, held.head.version, {
        ...draft({ ...heldBody, approved: "90000" }),
        project: "038",
      }),
    );
    expect(await records.approve("subcontract-invoice", kf118.id, withAmount.record.version, "Ok")).toEqual(rule("invoice-held"));
    const firm = value(await records.list("subcontract", "036")).records[0];
    if (!firm) throw new Error("no firm");
    expect(await records.approve("subcontract", firm.id, firm.version, "Ok")).toEqual({ ok: false, failure: { code: "forbidden" } });
  });
});

describe("the demo's settings (2026-12-21)", () => {
  const settings = (from: "economic" | "manual") => ({
    title: "Arbejdsgang",
    project: null,
    body: { format: 1, hours: { period: { unit: "month", every: 1, from: "2026-01-01" }, dueDays: 5 }, paid: { from } },
    note: null,
  });

  it("are the organization's one from the start, with who it is on its paper, never approved, and not the fitter's", async () => {
    let as: DemoPerson = DEMO_PEOPLE[0];
    const records = demoRecords(
      () => NOW,
      () => as,
    );
    const kept = value(await records.list("settings")).records;
    expect(kept).toHaveLength(1);
    const id = kept[0]?.id ?? "";
    expect(value(await records.get("settings", id)).body).toMatchObject({ company: { cvr: "12345678", city: "5000 Odense C" } });
    expect(await records.create("settings", { ...settings("manual"), project: "036" })).toEqual({
      ok: false,
      failure: { code: "bad-input" },
    });
    expect(await records.create("settings", settings("economic"))).toEqual({
      ok: false,
      failure: { code: "bad-basis", problem: "settings-exist" },
    });
    const saved = value(await records.save("settings", id, 1, settings("economic")));
    expect(saved.record.version).toBe(2);
    expect(await records.approve("settings", id, 2, "Ok")).toEqual({ ok: false, failure: { code: "forbidden" } });
    as = DEMO_FITTER;
    expect(await records.list("settings")).toEqual({ ok: false, failure: { code: "forbidden" } });
  });
});
