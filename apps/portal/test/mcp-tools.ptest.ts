// The agents' tools (module 10b, ADR-0011 §4) on an organization's records: what each says, exactly; what it leaves out and
// why; that a role reads only its kinds; and that the tools only read. Invented data only.
import { describe, expect, it } from "vitest";
import type { Role } from "../src/constants.ts";
import { getProject, listProjects, readView } from "../src/mcp-tools.ts";
import type { OrgRecords, RecordStore } from "../src/store/records.ts";
import { memoryStore } from "./store-sqlite.ts";

const AT = "2026-12-14T09:00:00.000Z";
const SALES = { id: "u-sales", name: "Sara Sales" };
const FINANCE = { id: "u-finance", name: "Finn Finance" };
const TODAY = "2026-12-14";

async function made(store: RecordStore, kind: string, project: string | null, body: Record<string, unknown>, approvedBy?: string) {
  const r = await store.create({ kind, project, title: `Testvej 1, ${kind}`, body, note: null, actor: SALES, at: AT });
  if (!r.ok) throw new Error(`not made: ${kind}`);
  if (approvedBy) {
    const a = await store.approve({ kind, id: r.head.id, expected: 1, actor: FINANCE, role: approvedBy, note: "Godkendt", at: AT });
    if (!a.ok) throw new Error(`not approved: ${kind}`);
  }
  return r.head.id;
}

/** Project 017 with one of each kind: sold for 35.216 kr. at a DG of 37,5 %, a change order signed and one with the customer,
 * a payment plan with one instalment invoiced, a stade over two months, and a subcontract with three invoices. Project 018
 * has a budget not yet approved. */
async function organization() {
  const { store } = await memoryStore();
  const calc = await made(
    store,
    "calculation",
    "017",
    {
      format: 1,
      currency: "DKK",
      pricing: { rule: "markup", factor: "1.6", roundTo: "1" },
      budgetLines: [{ number: "1", name: "Stål" }],
      groups: [
        {
          id: "a",
          name: "Type A",
          count: "2",
          lines: [{ id: "a1", kind: "item", text: "Værn", quantity: "7.1", unit: "m", unitCost: "1550", budgetLine: "1" }],
        },
      ],
    },
    "finance",
  );
  const basis = { kind: "calculation", id: calc, version: 1 };
  const budget = (revenue: string, cost: string) => ({
    format: 1,
    currency: "DKK",
    stage: "original",
    basis,
    revenue,
    lines: [{ number: "1", name: "Stål", cost }],
    reason: "",
  });
  await made(store, "budget", "017", budget("35216", "22010"), "management");
  await made(store, "budget", "018", budget("50000", "40000"));
  const order = (number: string, state: string, revenue: string, cost: string) => ({
    format: 1,
    currency: "DKK",
    number,
    state,
    description: "Ekstra værn på altan 3, som kunden Hansen bad om.",
    revenue,
    lines: [{ number: "1", name: "Stål", cost }],
  });
  await made(store, "change-order", "017", order("T1", "submitted", "12000", "8000"), "project-manager");
  await made(store, "change-order", "017", order("T2", "submitted", "5000", "3000"));
  await made(store, "change-order", "017", order("T3", "draft", "999", "1"));
  const row = (id: string, amount: string, due: string | null, invoice: string | null) => ({
    id,
    name: `Rate ${id}`,
    phase: null,
    due,
    amount,
    changeOrder: null,
    invoice,
  });
  await made(store, "payment-plan", "017", {
    format: 1,
    currency: "DKK",
    contract: { kind: "calculation", id: calc, version: 1 },
    vatPercent: "25",
    termsDays: 8,
    milestones: [row("m1", "10000", "2026-11-01", "1042"), row("m2", "15000", "2026-12-01", null), row("m3", "10216", null, null)],
    note: "",
  });
  await made(store, "stade", "017", {
    format: 1,
    currency: "DKK",
    parts: [
      { id: "a", name: "Opgang A", value: "200000" },
      { id: "b", name: "Opgang B", value: "300000" },
    ],
    months: [
      { month: "2026-11", percents: { a: "50", b: "0" }, note: "" },
      { month: "2026-12", percents: { a: "100", b: "50" }, note: "" },
    ],
    note: "",
  });
  const firm = await made(store, "subcontract", "017", {
    format: 1,
    currency: "DKK",
    name: "Testmontage ApS",
    trade: "Montage",
    value: "400000",
    extras: [],
    retention: "10",
    part: null,
    note: "",
  });
  const invoice = (number: string, date: string, more: Record<string, unknown>) => ({
    format: 1,
    subcontract: firm,
    number,
    date,
    due: null,
    amount: "100000",
    claimed: null,
    assessed: "25",
    approved: null,
    hold: "",
    note: "",
    ...more,
  });
  await made(store, "subcontract-invoice", "017", invoice("F-1", "2026-11-01", { approved: "90000" }), "finance");
  await made(store, "subcontract-invoice", "017", invoice("F-2", "2026-12-01", { hold: "Mangler dokumentation" }));
  await made(store, "subcontract-invoice", "017", invoice("F-3", "2026-12-10", {}));
  return store;
}

const money = (amount: string, source: string) => ({ state: "known", amount, source });

describe("list_projects", () => {
  it("gives each project by number: what is sold, change orders, the payment plan and the newest stade, exactly", async () => {
    const store = await organization();
    const listed = await listProjects(readView(store), "project-manager", undefined);
    expect(listed.withheld).toEqual([]);
    expect(listed).not.toHaveProperty("next");
    expect(listed.projects.map((p) => p.number)).toEqual(["017", "018"]);
    expect(listed.projects[0]).toEqual({
      number: "017",
      sold: { revenue: money("35216", "budget"), db: money("13206", "budget"), dg: money("37.5", "budget") },
      changeOrders: { signed: money("12000", "change-order"), signedCount: 1, pending: money("5000", "change-order"), pendingCount: 1 },
      paymentPlan: {
        planned: money("35216", "payment-plan"),
        invoiced: money("10000", "payment-plan"),
        toInvoice: money("25216", "payment-plan"),
      },
      stade: { month: "2026-12", earned: money("350000", "stade"), percent: money("70", "stade") },
      costToDate: { state: "missing", reason: "not-in-records" },
      expectedDg: { state: "missing", reason: "not-in-records" },
    });
  });

  it("says what a project hasn't, with why, never a zero", async () => {
    const store = await organization();
    const second = (await listProjects(readView(store), "management", undefined)).projects[1];
    expect(second?.sold).toEqual({
      revenue: { state: "missing", reason: "no-approved-budget" },
      db: { state: "missing", reason: "no-approved-budget" },
      dg: { state: "missing", reason: "no-approved-budget" },
    });
    expect(second?.paymentPlan.invoiced).toEqual({ state: "missing", reason: "no-payment-plan" });
    expect(second?.stade).toEqual({
      month: null,
      earned: { state: "missing", reason: "no-stade" },
      percent: { state: "missing", reason: "no-stade" },
    });
  });

  it("names no one and no project: no titles, no approvers' names, no change order's words", async () => {
    const store = await organization();
    const view = readView(store);
    const said = JSON.stringify([
      await listProjects(view, "finance", undefined),
      await getProject(view, "finance", "017", TODAY),
      await getProject(view, "finance", "018", TODAY),
    ]);
    for (const name of ["Sara", "Finn", "u-sales", "u-finance", "Testvej", "Hansen", "Ekstra værn", "Godkendt"]) {
      expect(said).not.toContain(name);
    }
  });

  it("reads a kind only where the person's role does: a fitter's agent gets nothing, and is told why", async () => {
    const store = await organization();
    for (const role of ["fitter", "integration-admin"] as Role[]) {
      const listed = await listProjects(readView(store), role, undefined);
      expect(listed.projects).toEqual([]);
      expect(listed.withheld).toEqual([
        "calculation",
        "budget",
        "change-order",
        "payment-plan",
        "stade",
        "subcontract",
        "subcontract-invoice",
      ]);
      expect(await getProject(readView(store), role, "017", TODAY)).toBeNull();
    }
  });

  it("pages by 100, in the order people number projects", async () => {
    const { store } = await memoryStore();
    for (let i = 1; i <= 101; i++) {
      await made(store, "stade", String(i), { format: 1, currency: "DKK", parts: [], months: [], note: "" });
    }
    const view = readView(store);
    const first = await listProjects(view, "finance", undefined);
    expect(first.projects).toHaveLength(100);
    expect(first.projects.slice(0, 3).map((p) => p.number)).toEqual(["1", "2", "3"]);
    expect(first.next).toBe("100");
    const second = await listProjects(view, "finance", first.next);
    expect(second.projects.map((p) => p.number)).toEqual(["101"]);
    expect(second).not.toHaveProperty("next");
    // A cursor that isn't one starts from the top.
    expect((await listProjects(view, "finance", "../1")).projects[0]?.number).toBe("1");
  });
});

describe("get_project", () => {
  it("gives a project's records with their figures, approvals by role, and each instalment's and invoice's state", async () => {
    const store = await organization();
    const p = await getProject(readView(store), "project-manager", "017", TODAY);
    expect(p?.calculations).toEqual([
      expect.objectContaining({
        state: "approved",
        approvedByRole: "finance",
        cost: money("22010", "calculation"),
        price: money("35216", "calculation"),
        db: money("13206", "calculation"),
        dg: money("37.5", "calculation"),
      }),
    ]);
    expect(p?.budgets).toEqual([
      expect.objectContaining({ state: "approved", approvedByRole: "management", stage: "original", revenue: money("35216", "budget") }),
    ]);
    const orders = p?.changeOrders as { orders: { number: string; state: string }[]; signedCount: number };
    expect(orders.orders.map((o) => [o.number, o.state]).sort()).toEqual([
      ["T1", "signed"],
      ["T2", "submitted"],
      ["T3", "draft"],
    ]);
    const plan = p?.paymentPlan as { instalments: { name: string; state: string }[] };
    expect(plan.instalments.map((i) => [i.name, i.state])).toEqual([
      ["Rate m1", "invoiced"],
      ["Rate m2", "overdue-to-invoice"],
      ["Rate m3", "planned"],
    ]);
    expect(p?.stade).toEqual({
      value: money("500000", "stade"),
      months: [
        { month: "2026-11", earned: money("100000", "stade"), percent: money("20", "stade") },
        { month: "2026-12", earned: money("350000", "stade"), percent: money("70", "stade") },
      ],
    });
    const firms = p?.subcontracts as { firm: string; invoices: { number: string; state: string; approved: unknown }[] }[];
    expect(firms.map((f) => f.firm)).toEqual(["Testmontage ApS"]);
    expect(firms[0]?.invoices.map((i) => [i.number, i.state])).toEqual([
      ["F-1", "approved"],
      ["F-2", "held"],
      ["F-3", "waiting"],
    ]);
    expect(firms[0]?.invoices[0]?.approved).toEqual(money("90000", "subcontract"));
    expect(p?.costToDate).toEqual({ state: "missing", reason: "not-in-records" });
  });

  it("is nothing for a project with no record the person may read", async () => {
    const store = await organization();
    expect(await getProject(readView(store), "finance", "999", TODAY)).toBeNull();
  });
});

describe("the tools only read", () => {
  it("reach the store by its one reading method, and leave every record and the audit trail as they were", async () => {
    const store = await organization();
    const reached = new Set<string>();
    const watched = new Proxy(store, {
      get(target, key) {
        const value = Reflect.get(target, key);
        if (typeof value !== "function") return value;
        reached.add(String(key));
        return value.bind(target);
      },
    }) as OrgRecords;
    const view = readView(watched);
    expect(Object.keys(view)).toEqual(["newest"]);
    const kinds = ["calculation", "budget", "change-order", "payment-plan", "stade", "subcontract", "subcontract-invoice"];
    const before = JSON.stringify([await store.audit(1000), await Promise.all(kinds.map((k) => store.newest(k)))]);
    for (const role of ["organization-admin", "management", "finance", "project-manager", "sales", "auditor", "fitter"] as Role[]) {
      await listProjects(view, role, undefined);
      await getProject(view, role, "017", TODAY);
    }
    expect([...reached]).toEqual(["newest"]);
    expect(JSON.stringify([await store.audit(1000), await Promise.all(kinds.map((k) => store.newest(k)))])).toBe(before);
  });
});
