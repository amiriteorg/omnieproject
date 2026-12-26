import { describe, expect, it } from "vitest";
import {
  type OfficeRead,
  readOfficeBudgetSource,
  readOfficeClose,
  readOfficeCloseKey,
  readOfficeCostTypes,
  readOfficeOrders,
  readOfficePhases,
} from "./office.ts";

const wrong = (read: OfficeRead<unknown>) => (read.ok ? [] : read.problems.map((p) => `${p.path}:${p.problem}`));
const kept = <T>(read: OfficeRead<T>) => (read.ok ? read.value : null);

const ORDER = {
  project: "plan:036",
  id: "a-1",
  description: "Glas",
  amount: "38500.5",
  line: { number: "14", name: "Glas" },
  month: "2027-01",
};

describe("what is ordered", () => {
  it("reads back what it keeps", () => {
    const body = {
      format: 1,
      orders: [ORDER, { ...ORDER, id: "a-2", line: { number: null, name: "Diverse" }, month: null }, { ...ORDER, id: "a-3", line: null }],
    };
    expect(kept(readOfficeOrders(body))).toEqual(body);
  });
  it("refuses nothing ordered, a credit, more than two decimals, an ID twice, and what it doesn't know", () => {
    const one = (o: object) => wrong(readOfficeOrders({ format: 1, orders: [{ ...ORDER, ...o }] }));
    for (const amount of ["0", "0.00", "-5", "1.234", "1234567890123", "1e5", 5])
      expect(one({ amount })).toEqual(["orders[0].amount:not-a-number"]);
    expect(one({ description: "  " })).toEqual(["orders[0].description:missing"]);
    expect(one({ month: "2027-13" })).toEqual(["orders[0].month:not-text"]);
    expect(one({ line: { number: "1" } })).toEqual(["orders[0].line.name:missing"]);
    expect(one({ supplier: "x" })).toEqual(["orders[0].supplier:unknown"]);
    expect(wrong(readOfficeOrders({ format: 1, orders: [ORDER, ORDER] }))).toEqual(["orders[1].id:duplicate"]);
    expect(wrong(readOfficeOrders({ format: 2, orders: [] }))).toEqual(["format:unknown"]);
    expect(wrong(readOfficeOrders([]))).toEqual([":unknown"]);
  });
});

describe("a project's phases", () => {
  const change = { id: 1, projectName: "Strandvejen 12", phase: "opstart", from: "1996-02-29", at: "2026-12-26T08:00:00Z" };
  it("reads back what it keeps, from 1990 on", () => {
    const body = { format: 1, nextId: 3, changes: [change, { ...change, id: 2, from: "2026-12-26" }] };
    expect(kept(readOfficePhases(body))).toEqual(body);
  });
  it("refuses a day there never was, a number given twice or to come, and a phase that is no code", () => {
    const one = (o: object) => wrong(readOfficePhases({ format: 1, nextId: 2, changes: [{ ...change, ...o }] }));
    for (const from of ["2026-02-30", "1989-12-31", "26-12-2026"]) expect(one({ from })).toEqual(["changes[0].from:not-text"]);
    expect(one({ id: 2 })).toEqual(["changes[0].id:out-of-range"]);
    expect(one({ phase: "I gang!" })).toEqual(["changes[0].phase:not-text"]);
    expect(wrong(readOfficePhases({ format: 1, nextId: 2, changes: [change, change] }))).toEqual(["changes[1].id:duplicate"]);
  });
});

describe("a month's close", () => {
  const f = { known: "-1000.5" };
  const project = {
    key: "plan:036",
    number: "036",
    expectedCost: f,
    expectedResult: f,
    ratio: { missing: "no-revenue" },
    budget: f,
    edited: f,
    revenue: f,
    ordered: f,
    lines: [["0123456789abcdef", "201628"]],
    onOrder: [{ line: null, amount: "20" }],
    economic: { fingerprint: { scheme: "hmac-sha256/1", keyId: "0123456789abcdef", mac: "a".repeat(64), count: 0 } },
  };
  const close = (p: object = {}) => ({
    format: 1,
    id: "c1",
    period: "2026-11",
    calculation: 1,
    restates: null,
    projects: [{ ...project, ...p }],
  });
  it("reads back what it keeps", () => {
    expect(kept(readOfficeClose(close()))).toEqual(close());
    expect(kept(readOfficeClose(close({ economic: null })))).toEqual(close({ economic: null }));
    expect(kept(readOfficeClose(close({ economic: { notRead: "economic-partial" } })))).toEqual(
      close({ economic: { notRead: "economic-partial" } }),
    );
  });
  it("takes nothing of e-conomic's but a keyed fingerprint", () => {
    const of = (economic: unknown) => wrong(readOfficeClose(close({ economic })));
    expect(of({ ...project.economic, total: "1" })).toEqual(["projects[0].economic:unknown"]);
    expect(of({ fingerprint: { ...project.economic.fingerprint, scheme: "sha256" } })).toEqual(["projects[0].economic:unknown"]);
    expect(of({ fingerprint: { ...project.economic.fingerprint, total: "1" } })).toEqual([
      "projects[0].economic.fingerprint.total:unknown",
    ]);
    expect(wrong(readOfficeClose(close({ booked: f })))).toEqual(["projects[0].booked:unknown"]);
  });
  it("refuses a figure that is neither known nor missing, a line without its hash, and a project twice", () => {
    expect(wrong(readOfficeClose(close({ budget: { known: "1.000,50" } })))).toEqual(["projects[0].budget:not-a-number"]);
    expect(wrong(readOfficeClose(close({ budget: { known: "1", missing: "x" } })))).toEqual(["projects[0].budget:not-a-number"]);
    expect(wrong(readOfficeClose(close({ lines: [["Glas", "1"]] })))).toEqual(["projects[0].lines[0]:unknown"]);
    expect(wrong(readOfficeClose(close({ onOrder: [{ line: null, amount: "0" }] })))).toEqual([
      "projects[0].onOrder[0].amount:out-of-range",
    ]);
    expect(wrong(readOfficeClose({ ...close(), projects: [project, project] }))).toEqual(["projects[1].key:duplicate"]);
  });
  it("has a key of an ID and 32 bytes", () => {
    const key = { format: 1, id: "0123456789abcdef", key: "b".repeat(64) };
    expect(kept(readOfficeCloseKey(key))).toEqual(key);
    expect(wrong(readOfficeCloseKey({ ...key, key: "b" }))).toEqual(["key:not-text"]);
  });
});

describe("the organization's one", () => {
  it("has each cost type on one line", () => {
    const body = {
      format: 1,
      types: [
        { type: "1090", line: "14" },
        { type: "2000", line: "labour" },
      ],
    };
    expect(kept(readOfficeCostTypes(body))).toEqual(body);
    expect(wrong(readOfficeCostTypes({ format: 1, types: [body.types[0], body.types[0]] }))).toEqual(["types[1].type:duplicate"]);
    expect(wrong(readOfficeCostTypes({ format: 1, types: [{ type: "Fragt og transport", line: "14" }] }))).toEqual([
      "types[0].type:not-text",
    ]);
  });
  it("names each project done with its Budgetark once", () => {
    expect(kept(readOfficeBudgetSource({ format: 1, omnie: ["036", "038"] }))).toEqual({ format: 1, omnie: ["036", "038"] });
    expect(wrong(readOfficeBudgetSource({ format: 1, omnie: ["036", "036", ""] }))).toEqual(["omnie[1]:duplicate", "omnie[2]:missing"]);
  });
});
