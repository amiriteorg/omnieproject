import { makeWorkbook, platformCompression } from "@omnie/workbook";
import { describe, expect, it } from "vitest";
import { exampleWorkbook } from "../demo/workbook.ts";
import { Desk } from "./desk.ts";
import { move } from "./move.ts";

// Invented lists only.
type Cells = Parameters<typeof makeWorkbook>[0][number]["cells"];
const open = async (...sheets: Cells[]) =>
  Desk.open(
    await makeWorkbook(
      sheets.map((cells, i) => ({ name: `Ark${i + 1}`, cells })),
      platformCompression,
    ),
  );
const spot = (name: string) => {
  const [, letter = "A", row = "1"] = /^([A-Z])(\d+)$/.exec(name) ?? [];
  return { row: Number(row) - 1, column: letter.charCodeAt(0) - 65 };
};
const area = (a: string, b = a) => ({ fromRow: spot(a).row, fromColumn: spot(a).column, toRow: spot(b).row, toColumn: spot(b).column });
const typed = (desk: Desk, name: string, sheet = 0) => desk.typed({ sheet, ...spot(name) });
const value = (desk: Desk, name: string, sheet = 0) => desk.cell({ sheet, ...spot(name) })?.value ?? null;
const all = (desk: Desk) => [...desk.file.book.formulas()].map((c) => [c.sheet, c.row, c.column, c.formula, c.value]);

const LIST: Cells = {
  A1: [10],
  A2: [20],
  A3: [30],
  B1: [{ formula: "A1*2" }],
  B2: [{ formula: "A2*$C$1" }],
  B3: [{ formula: "SUM(A1:A3)" }],
  C1: [3],
};

describe("cells cut and put in elsewhere", () => {
  it("keeps the example's price when a rate is moved, and one Undo takes all of it back", async () => {
    const desk = await Desk.open(await exampleWorkbook());
    const rates = desk.sheets.findIndex((s) => s.name === "Satser");
    const before = all(desk);
    const done = move(desk, rates, area("B4"), { sheet: rates, ...spot("D4") });
    expect(done).toMatchObject({ ok: true, other: [] });
    expect([value(desk, "B4", rates), typeof value(desk, "D4", rates)]).toEqual([null, "number"]);
    expect(all(desk).map(([s, r, c, , v]) => [s, r, c, v])).toEqual(before.map(([s, r, c, , v]) => [s, r, c, v]));
    expect(all(desk)).not.toEqual(before);
    desk.undo();
    expect(all(desk)).toEqual(before);
    expect(desk.canUndo).toBe(false);
  });

  it("what is moved goes on reading what it read, and is read where it is now", async () => {
    const desk = await open(LIST);
    expect(move(desk, 0, area("A2", "B2"), { sheet: 0, ...spot("E7") })).toMatchObject({ ok: true });
    expect([typed(desk, "F7"), value(desk, "F7"), typed(desk, "B3"), value(desk, "B3")]).toEqual(["=E7*$C$1", 60, "=SUM(A1:A3)", 40]);
  });

  it("says so where a sum loses a figure", async () => {
    const desk = await open(LIST);
    const done = move(desk, 0, area("A2"), { sheet: 0, ...spot("E7") });
    expect(done.ok && done.other.map((c) => c.formula)).toEqual(["SUM(A1:A3)"]);
  });

  it("a list whose end is moved goes on to its end", async () => {
    const down = await open(LIST);
    move(down, 0, area("A3"), { sheet: 0, ...spot("A6") });
    expect([typed(down, "B3"), value(down, "B3")]).toEqual(["=SUM(A1:A6)", 60]);
    const whole = await open(LIST);
    move(whole, 0, area("A1", "A3"), { sheet: 0, ...spot("A2") });
    expect([typed(whole, "B3"), value(whole, "B3"), typed(whole, "B1"), value(whole, "A1")]).toEqual(["=SUM(A2:A4)", 60, "=A2*2", null]);
  });

  it("goes to another sheet, and says which sheet it reads there", async () => {
    const desk = await open(LIST, { A1: [{ formula: "Ark1!A1+Ark1!C1" }] });
    move(desk, 0, area("C1"), { sheet: 1, ...spot("B1") });
    expect([typed(desk, "B2"), value(desk, "B2")]).toEqual(["=A2*'Ark2'!$B$1", 60]);
    expect([typed(desk, "A1", 1), value(desk, "A1", 1)]).toEqual(["=Ark1!A1+B1", 13]);
    move(desk, 0, area("B1"), { sheet: 1, ...spot("D1") });
    expect([typed(desk, "D1", 1), value(desk, "D1", 1)]).toEqual(["='Ark1'!A1*2", 20]);
  });

  it("goes over what is there, also where it overlaps itself", async () => {
    const desk = await open({ A1: [1], A2: [2], A3: [3], B1: [{ formula: "A1" }], B2: [{ formula: "A2" }] });
    move(desk, 0, area("A1", "A2"), { sheet: 0, ...spot("A2") });
    expect(["A1", "A2", "A3", "B1", "B2"].map((n) => value(desk, n))).toEqual([null, 1, 2, 1, 2]);
  });

  it("isn't done by half: a chart that reads it, or rows a filter hides", async () => {
    const desk = await Desk.open(await exampleWorkbook());
    const s = desk.sheets.findIndex((x) => x.charts.length > 0);
    const reads = desk.sheets[s]?.charts[0]?.series[0]?.values ?? "";
    const [, name = "", first = "A1", last = "A1"] = /^'?(.*?)'?!\$?([A-Z]\$?\d+):\$?([A-Z]\$?\d+)$/.exec(reads) ?? [];
    const on = desk.sheets.findIndex((x) => x.name === name);
    const before = all(desk);
    const block = area(first.replace("$", ""), last.replace("$", ""));
    expect(move(desk, on, block, { sheet: on, row: 40, column: 12 })).toMatchObject({ ok: false, problem: "chart" });
    desk.filter(on, [{ table: null, area: block, columns: [], hides: [block.fromRow + 1] } as never], { sheet: on, row: 0, column: 0 });
    expect(move(desk, on, block, { sheet: on, row: 40, column: 12 })).toMatchObject({ ok: false, problem: "hidden" });
    expect(all(desk)).toEqual(before);
  });
});
