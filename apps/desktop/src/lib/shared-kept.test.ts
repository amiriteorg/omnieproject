import { describe, expect, it } from "vitest";
import { demoRecords } from "./demo/records.ts";
import type { BudgetEdit, Commitment, NewClose } from "./ipc.ts";
import { missingFrom, type Whole } from "./own-kept.ts";
import type { Records } from "./records.ts";
import { mergedOrders, numberOf, sharedCode, sharedKept } from "./shared-kept.ts";

const NOW = new Date("2026-12-14T10:00:00Z");
const records = (): Records => demoRecords(() => NOW);
/** Two of the office at one store, as two computers are. */
const two = (store = records()) => [sharedKept(store, "management", () => NOW), sharedKept(store, "management", () => NOW)] as const;
const order = (id: string, more: Partial<Commitment> = {}): Commitment => ({
  id,
  description: "Glas",
  amount: "1000",
  line: { number: "14", name: "Glas" },
  month: null,
  ...more,
});

describe("a project's number, from its row's key", () => {
  it("is the Budgetark's or e-conomic's", () => {
    expect(numberOf("plan:036")).toBe("036");
    expect(numberOf("economic:abc-1/36")).toBe("36");
  });
});

describe("two who change a project's orders", () => {
  const [a, b, c] = [order("a"), order("b"), order("c")];
  it("both keep theirs where they changed different ones", () => {
    const mine = [{ ...a, amount: "1500" }, c];
    expect(mergedOrders([a, b], mine, [a, b, order("d")])).toEqual([{ ...a, amount: "1500" }, order("d"), c]);
  });
  it("keep nothing where they changed the same one, or one removed what the other changed", () => {
    const more = { ...a, amount: "1500" };
    const less = { ...a, amount: "900" };
    expect(mergedOrders([a], [more], [less])).toBeNull();
    expect(mergedOrders([a], [], [less])).toBeNull();
    expect(mergedOrders([a], [more], [])).toBeNull();
  });
  it("agree on one both removed, and don't add one twice that was kept already", () => {
    expect(mergedOrders([a, b], [b], [b])).toEqual([b]);
    expect(mergedOrders([a], [a, c], [a, c])).toEqual([a, c]);
  });
  it("leaves the order they were put in, where no one else changed anything", () => {
    expect(mergedOrders([a, b], [a, c, b], [a, b])).toEqual([a, c, b]);
  });
});

describe("what the office shares", () => {
  it("is one list for everyone, with who changed it", async () => {
    const [mine, theirs] = two();
    const before = await mine.commitments();
    expect(before.projects["plan:036"]).toHaveLength(1);
    expect(before.by?.["plan:036"]?.name).toBe("Line Brandt");
    await theirs.commitments();
    await mine.commitmentsSave("plan:036", [...(before.projects["plan:036"] ?? []), order("mine")], 0);
    // From a list read before that: put into the newest, and not over it.
    const after = await theirs.commitmentsSave("plan:036", [...(before.projects["plan:036"] ?? []), order("theirs")], 0);
    expect(after.projects["plan:036"]?.map((c) => c.id).slice(1)).toEqual(["mine", "theirs"]);
    expect(after.by?.["plan:036"]).toEqual({ name: "Dorthe Dam", at: NOW.toISOString() });
    // And of a project with none yet, both the first.
    await mine.commitmentsSave("plan:041", [order("x")], 0);
    expect((await theirs.commitmentsSave("plan:041", [order("y")], 0)).projects["plan:041"]?.map((c) => c.id)).toEqual(["x", "y"]);
  });

  it("says so where a colleague changed the same order, and has theirs to go on from", async () => {
    const [mine, theirs] = two();
    const first = (await mine.commitments()).projects["plan:036"]?.[0] as Commitment;
    await theirs.commitments();
    await mine.commitmentsSave("plan:036", [{ ...first, amount: "1" }], 0);
    await expect(theirs.commitmentsSave("plan:036", [{ ...first, amount: "2" }], 0)).rejects.toBe("shared-changed");
    expect((await theirs.commitments()).projects["plan:036"]?.[0]?.amount).toBe("1");
  });

  it("numbers a project's phases across both, and never one number twice", async () => {
    const [mine, theirs] = two();
    await Promise.all([mine.phases(), theirs.phases()]);
    await mine.phaseSet("036", "Strandvejen 12", "aflevering", "2026-12-10");
    const both = await theirs.phaseSet("036", "Strandvejen 12", "afsluttet", "2026-12-12");
    const of = (all: typeof both) => all.changes.filter((c) => c.project === "036").map((c) => c.id);
    expect(of(both)).toEqual([1, 2, 3]);
    expect(of(await mine.phaseRemove("036", 3))).toEqual([1, 2]);
    expect(of(await theirs.phaseSet("036", "Strandvejen 12", "garanti", "2026-12-14"))).toEqual([1, 2, 4]);
  });

  it("has one budget for a line, whoever revised it, and both people's where they revised two", async () => {
    const [mine, theirs] = two();
    const who = { project: "036", projectName: "Strandvejen 12", file: "036.xlsx" };
    const [glass, steel] = [
      { number: "14", name: "Glas " },
      { number: "20", name: "Stål" },
    ];
    expect(await mine.edits()).toEqual({ edits: [], by: {} });
    await theirs.edits();
    const made = await mine.editSet(who, glass, "250000", "Aftalt", "201628", null);
    expect(made.edits).toEqual([{ ...who, line: glass, amount: "250000", note: "Aftalt", sheet: "201628", at: "2026-12-14T10:00:00Z" }]);
    expect(made.by).toEqual({ "036": { name: "Dorthe Dam", at: NOW.toISOString() } });
    // From a list read before that: beside it.
    const both = await theirs.editSet(who, steel, "9", "", null, "2026-12-01T08:00:00Z");
    expect(both.edits.map((e) => [e.line.name, e.amount, e.at])).toEqual([
      ["Glas ", "250000", "2026-12-14T10:00:00Z"],
      ["Stål", "9", "2026-12-01T08:00:00Z"],
    ]);
    // The same line, changed there since it was read here: nothing is kept, and theirs is there to go on from.
    await expect(mine.editRemove("036", steel)).resolves.toMatchObject({ edits: [{ line: glass }] });
    await theirs.editSet(who, glass, "1", "", "201628", null);
    await expect(mine.editSet(who, glass, "2", "", "201628", null)).rejects.toBe("shared-changed");
    await expect(mine.editRemove("036", glass)).resolves.toMatchObject({ edits: [{ line: steel }] });
    expect((await theirs.edits()).edits.map((e) => e.line.name)).toEqual(["Stål"]);
    // The last one taken away: no one is said to have changed what isn't there.
    expect(await theirs.editRemove("036", steel)).toEqual({ edits: [], by: {} });
  });

  it("closes a month once, whoever is first, and again only from the last", async () => {
    const [mine, theirs] = two();
    const close = (id: string, restates: string | null): NewClose => ({ id, period: "2026-11", calculation: 1, restates, projects: [] });
    const made = await mine.closesSave(close("c1", null), 0);
    expect(made.closes[0]).toMatchObject({ id: "c1", madeBy: "Dorthe Dam", madeAt: "2026-12-14T10:00:00Z" });
    await expect(theirs.closesSave(close("c2", null), 0)).rejects.toBe("close-not-newest");
    // Asked twice, its first answer lost: the one there is.
    expect((await mine.closesSave(close("c1", null), 0)).closes[0]?.id).toBe("c1");
    await theirs.closesSave(close("c2", "c1"), 0);
    // Both were made in the same moment: the last is the one no other restates.
    expect((await mine.closes()).closes.map((c) => c.id)).toEqual(["c2"]);
    expect((await mine.closes()).months).toEqual(["2026-11"]);
  });

  it("has one key for the closes' fingerprints: the first made", async () => {
    const [mine, theirs] = two();
    await expect(mine.closesKey()).rejects.toBe("closes-key-missing");
    const [one, other] = ["1", "2"].map((n) => ({ id: n.repeat(16), key: n.repeat(64) })) as [
      { id: string; key: string },
      { id: string; key: string },
    ];
    expect(await mine.closesKeyCreate(one)).toEqual(one);
    expect(await theirs.closesKeyCreate(other)).toEqual(one);
    expect(await theirs.closesKey()).toEqual(one);
  });

  it("puts a cost type on a line for everyone, and back", async () => {
    const [mine, theirs] = two();
    await mine.placing?.place("1090", "14");
    expect([...((await theirs.placing?.place("2000", "labour")) ?? [])]).toEqual([
      ["1090", "14"],
      ["2000", "labour"],
    ]);
    await mine.placing?.place("1090", null);
    expect([...((await theirs.placing?.read()) ?? [])]).toEqual([["2000", "labour"]]);
  });

  it("says which projects are done with their Budgetark, whoever said so, each once", async () => {
    const store = records();
    const [mine, theirs] = [sharedKept(store, "management"), sharedKept(store, "finance")];
    expect(await mine.doneWith?.read()).toEqual([]);
    await mine.doneWith?.set("036", true);
    expect(await theirs.doneWith?.set("038", true)).toEqual(["036", "038"]);
    // The number as another writes it.
    expect(await mine.doneWith?.set("36", true)).toEqual(["038", "36"]);
    expect(await theirs.doneWith?.set("036", false)).toEqual(["038"]);
    expect(await mine.doneWith?.read()).toEqual(["038"]);
  });

  it("is changed by who may, as the portal has it", () => {
    const may = (role: string) =>
      (["orders", "phases", "month-close", "cost-types", "budget-source", "budget-edits"] as const).filter((kind) =>
        sharedKept(records(), role).may(kind),
      );
    expect(may("management")).toEqual(["orders", "phases", "month-close", "cost-types", "budget-source", "budget-edits"]);
    expect(may("project-manager")).toEqual(["orders", "phases", "cost-types", "budget-edits"]);
    expect(may("sales")).toEqual(["phases"]);
    expect(may("auditor")).toEqual([]);
    expect(may("organization-admin")).toEqual([]);
    expect(may("organization-admin+finance")).toEqual(["orders", "phases", "month-close", "cost-types", "budget-source", "budget-edits"]);
  });

  it("is never taken for empty where it can't be read", async () => {
    const store = records();
    const broken: Records = {
      ...store,
      whole: async () => ({ ok: true, value: { records: [{ head: {} as never, body: { format: 9 } }], names: {} } }),
    };
    await expect(sharedKept(broken, "management").commitments()).rejects.toBe("shared-unreadable");
    const away: Records = { ...store, whole: async () => ({ ok: false, failure: { code: "network" } }) };
    await expect(sharedKept(away, "management").phases()).rejects.toBe("shared-not-read");
    expect(sharedCode({ code: "forbidden" }, true)).toBe("shared-forbidden");
    expect(sharedCode({ code: "signed-out" }, true)).toBe("signed-out");
  });
});

describe("what this computer had before", () => {
  const edit = (name: string, amount: string): BudgetEdit => ({
    project: "036",
    projectName: "Strandvejen 12",
    file: "036.xlsx",
    line: { number: null, name },
    amount,
    note: "",
    sheet: null,
    at: "2026-12-01T08:00:00Z",
  });
  const phase = (id: number, project: string, from: string) => ({
    id,
    project,
    projectName: "",
    phase: "opstart" as const,
    from,
    at: "2026-12-01T08:00:00Z",
  });
  const close = (id: string, period: string) => ({
    id,
    period,
    calculation: 1,
    restates: null,
    projects: [],
    madeAt: "2026-12-01T08:00:00Z",
  });
  const none: Whole = { orders: {}, phases: [], closes: [], placing: new Map(), edits: [] };
  const own: Whole = {
    orders: { "plan:036": [order("a"), order("b")], "plan:038": [order("c")] },
    phases: [phase(2, "036", "2026-12-01"), phase(1, "036", "2026-11-01"), phase(3, "038", "2026-10-01")],
    closes: [close("c1", "2026-10"), close("c2", "2026-11"), close("c3", "2026-11")],
    placing: new Map([["1090", "14"]]),
    edits: [edit("Glas", "1"), edit("Stål", "2")],
  };
  const all = { orders: true, phases: true, closes: true, placing: true, edits: true };

  it("is offered where the office hasn't got it: an order by its ID, a phase by its project, a close by its month", () => {
    expect(missingFrom(none, own, all).count).toEqual({ orders: 3, phases: 2, closes: 2, edits: 2 });
    const office: Whole = {
      orders: { "plan:036": [order("a")] },
      phases: [phase(9, "038", "2026-12-01")],
      closes: [close("k", "2026-12")],
      months: ["2026-10", "2026-12"],
      placing: new Map([["1", "1"]]),
      edits: [edit("Glas", "9")],
    };
    const missing = missingFrom(office, own, all);
    expect(missing.orders).toEqual({ "plan:036": [order("b")], "plan:038": [order("c")] });
    expect(missing.phases.map((p) => p.id)).toEqual([1, 2]);
    expect(missing.closes.map((c) => c.id)).toEqual(["c3"]);
    expect(missing.placing.size).toBe(0);
    // A line the office has given another budget keeps the office's.
    expect(missing.edits).toEqual([edit("Stål", "2")]);
  });
  it("is offered only as far as the role may keep it", () => {
    expect(missingFrom(none, own, { orders: false, phases: true, closes: false, placing: false, edits: false })).toMatchObject({
      orders: {},
      closes: [],
      edits: [],
      count: { orders: 0, phases: 2, closes: 0, edits: 0 },
    });
  });
});
