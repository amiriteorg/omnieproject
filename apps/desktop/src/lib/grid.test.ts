import { describe, expect, test } from "vitest";
import {
  arrange,
  choicesIn,
  chosenStats,
  columnsIn,
  copiedText,
  type Field,
  linesOf,
  movedColumn,
  PLAIN,
  plainNumber,
  readKept,
  sameView,
  statsOf,
  totalOf,
  typedDay,
  typedValue,
} from "./grid.ts";

interface Job {
  readonly name: string;
  readonly sold: string | null;
  readonly state: string;
  readonly on: string | null;
}
const jobs: readonly Job[] = [
  { name: "Østergade 10", sold: "900000", state: "late", on: "2026-03-01" },
  { name: "Østergade 9", sold: null, state: "fine", on: null },
  { name: "Aagade 2", sold: "10000000000000000.01", state: "late", on: "2025-12-31" },
  { name: "Birkevej 1", sold: "10000000000000000.02", state: "", on: "2026-11-02" },
];
const name: Field<Job> = { key: "name", name: "Projekt", kind: "text", value: (j) => j.name };
const sold: Field<Job> = { key: "sold", name: "Solgt", kind: "amount", value: (j) => j.sold };
const share: Field<Job> = { key: "share", name: "Andel", kind: "percent", value: () => "12.5" };
const state: Field<Job> = {
  key: "state",
  name: "Status",
  kind: "choice",
  value: (j) => j.state || null,
  options: [
    { key: "late", name: "Bagud" },
    { key: "fine", name: "På sporet" },
  ],
};
const on: Field<Job> = { key: "on", name: "Dato", kind: "date", value: (j) => j.on };
const fields = [name, sold, share, state, on];
const names = (rows: readonly Job[]) => rows.map((j) => j.name);
const sorted = (key: string, descending = false) => names(arrange(jobs, fields, { ...PLAIN, sort: { key, descending } }));

describe("the grid's rows", () => {
  test("sort: text as Danes read it, with its numbers as numbers", () => {
    expect(sorted("name")).toEqual(["Birkevej 1", "Østergade 9", "Østergade 10", "Aagade 2"]);
  });
  test("sort: amounts a float can't tell apart, and what is missing last either way", () => {
    expect(sorted("sold")).toEqual(["Østergade 10", "Aagade 2", "Birkevej 1", "Østergade 9"]);
    expect(sorted("sold", true)).toEqual(["Birkevej 1", "Aagade 2", "Østergade 10", "Østergade 9"]);
  });
  test("sort: a choice in its own order, a day by the calendar", () => {
    expect(sorted("state")).toEqual(["Østergade 10", "Aagade 2", "Østergade 9", "Birkevej 1"]);
    expect(sorted("on")).toEqual(["Aagade 2", "Østergade 10", "Birkevej 1", "Østergade 9"]);
  });
  test("a sort or a filter on a column that is gone does nothing", () => {
    expect(arrange(jobs, fields, { sort: { key: "gone", descending: true }, filters: { gone: { is: ["x"] } } })).toEqual([...jobs]);
  });
  test("filter: what a cell says, an empty one too, and from and to with both in it", () => {
    expect(names(arrange(jobs, fields, { sort: null, filters: { state: { is: ["fine", ""] } } }))).toEqual(["Østergade 9", "Birkevej 1"]);
    expect(names(arrange(jobs, fields, { sort: null, filters: { sold: { from: "900000", to: "10000000000000000.01" } } }))).toEqual([
      "Østergade 10",
      "Aagade 2",
    ]);
    expect(names(arrange(jobs, fields, { sort: null, filters: { on: { from: null, to: "2026-03-01" } } }))).toEqual([
      "Østergade 10",
      "Aagade 2",
    ]);
  });
  test("what a column can be filtered by: counted among the rows the other filters leave, the chosen one kept", () => {
    expect(choicesIn(jobs, fields, state, {})).toEqual([
      { value: "late", count: 2 },
      { value: "fine", count: 1 },
      { value: "", count: 1 },
    ]);
    const filters = { state: { is: ["fine"] }, sold: { from: "1", to: null } };
    expect(choicesIn(jobs, fields, state, filters)).toEqual([
      { value: "late", count: 2 },
      { value: "fine", count: 0 },
      { value: "", count: 1 },
    ]);
  });
  test("groups stand in the column's order, the unsaid last, and a folded one keeps its own line", () => {
    const lines = linesOf(jobs, state, new Set(["late"]));
    expect(lines.map((l) => (l.kind === "group" ? `[${l.value}:${l.rows.length}]` : `${l.number} ${l.row.name}`))).toEqual([
      "[late:2]",
      "[fine:1]",
      "1 Østergade 9",
      "[:1]",
      "2 Birkevej 1",
    ]);
  });
});

describe("what the cells come to", () => {
  test("exactly, and an empty cell is no nought", () => {
    expect(
      statsOf([
        { value: "10000000000000000.01", number: true },
        { value: "0.02", number: true },
        { value: null, number: true },
        { value: "Bagud", number: false },
      ]),
    ).toEqual({
      filled: 3,
      numbers: 2,
      sum: "10000000000000000.03",
      average: "5000000000000000.015",
      least: "0.02",
      most: "10000000000000000.01",
    });
    expect(statsOf([{ value: null, number: true }]).sum).toBeNull();
  });
  test("chosen across columns, only what means something is said", () => {
    const of = (key: string, kind: Field<number[]>["kind"], at: number, adds = true): Field<number[]> => ({
      key,
      name: key,
      kind,
      adds,
      value: (row) => (row[at] === undefined ? null : String(row[at])),
    });
    // A small project at 50 % and a large one at 10 %: "30 %" is neither's, nor the two's together.
    const rows = [
      [100, 50, 1],
      [900, 10, -3],
    ];
    const [kr, dg, moved] = [of("kr", "amount", 0), of("dg", "percent", 1), of("moved", "points", 2)];
    expect(chosenStats([kr], rows)).toMatchObject({ kind: "amount", sum: "1000", average: "500", least: "100", most: "900" });
    expect(chosenStats([dg], rows)).toMatchObject({ kind: "percent", sum: null, average: null, least: "10", most: "50" });
    expect(chosenStats([moved], rows)).toMatchObject({ kind: "points", sum: null, average: null, least: "-3", most: "1" });
    expect(chosenStats([kr, dg], rows)).toMatchObject({ filled: 4, numbers: 0, sum: null, average: null, least: null });
    expect(chosenStats([of("rate", "amount", 0, false)], rows)).toMatchObject({ sum: null, average: "500" });
  });
  test("a column's total says how many rows it is of; percentages aren't added", () => {
    expect(totalOf(sold, jobs.slice(0, 2))).toEqual({ sum: "900000", of: 1 });
    expect(totalOf(share, jobs)).toBeNull();
    expect(totalOf({ ...sold, adds: false }, jobs)).toBeNull();
  });
});

describe("typed, pasted and copied", () => {
  const amount = (s: string) => (/^\d+$/.test(s) ? s : null);
  test("a day as people write it, and none that never was", () => {
    expect(["24-12-2026", "24/12/26", "2026-12-24", "24.12.2026"].map(typedDay)).toEqual(Array(4).fill("2026-12-24"));
    expect(typedDay("31-02-2026")).toBeNull();
    expect(typedDay("i morgen")).toBeNull();
  });
  test("a choice by its name, whatever its case; what can't be read is nothing at all", () => {
    expect(typedValue(state, " på sporet ", amount)).toBe("fine");
    expect(typedValue(state, "måske", amount)).toBeUndefined();
    expect(typedValue(share, "12 %", amount)).toBe("12");
    expect(typedValue(sold, "tolv", amount)).toBeUndefined();
    expect(typedValue(sold, "  ", amount)).toBeNull();
  });
  test("numbers are copied as a sheet of the language counts with them", () => {
    expect(plainNumber("da", "1234567.50")).toBe("1234567,5");
    expect(plainNumber("en", "1234567.50")).toBe("1234567.5");
    expect(plainNumber("da", "1000")).toBe("1000");
    expect(copiedText(state, "da", jobs[0] as Job)).toBe("Bagud");
    expect(copiedText(sold, "da", jobs[1] as Job)).toBe("");
  });
});

describe("a view", () => {
  const columns = ["number", "name", "status", "phase", "sold"].map((key) => ({ key }));
  const keys = (view: Parameters<typeof columnsIn>[1]) => columnsIn(columns, view, 2).map((c) => c.key);
  test("the first columns stay; the rest are in the order given, a new one beside its neighbour", () => {
    expect(keys({ order: [], hidden: ["phase", "name"] })).toEqual(["number", "name", "status", "sold"]);
    expect(keys({ order: ["sold", "phase", "status"], hidden: [] })).toEqual(["number", "name", "sold", "phase", "status"]);
    expect(keys({ order: ["sold", "status"], hidden: [] })).toEqual(["number", "name", "sold", "status", "phase"]);
  });
  test("a column moved before another, or last", () => {
    expect(movedColumn(["a", "b", "c"], "c", "a")).toEqual(["c", "a", "b"]);
    expect(movedColumn(["a", "b", "c"], "a", null)).toEqual(["b", "c", "a"]);
    expect(movedColumn(["a", "b", "c"], "b", "b")).toEqual(["a", "b", "c"]);
  });
  test("read back as it was kept, and as much of a broken one as holds", () => {
    const now = { ...PLAIN, sort: { key: "sold", descending: true }, filters: { status: { is: ["late"] } }, widths: { name: 9000 } };
    const kept = readKept(JSON.stringify({ now, named: [{ name: "Mine", view: now }, { name: " " }, 7] }));
    expect(kept.now).toEqual({ ...now, widths: { name: 640 } });
    expect(kept.named.map((n) => n.name)).toEqual(["Mine"]);
    expect(readKept("{")).toEqual({ now: PLAIN, named: [] });
    expect(readKept('{"now":{"sort":{"key":4},"filters":{"a":{"from":3}},"hidden":"all"}}').now).toEqual(PLAIN);
  });
  test("the same view whatever its widths", () => {
    expect(sameView(PLAIN, { ...PLAIN, widths: { name: 300 } })).toBe(true);
    expect(sameView(PLAIN, { ...PLAIN, group: "status" })).toBe(false);
  });
});
