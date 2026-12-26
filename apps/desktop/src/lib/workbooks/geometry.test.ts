import { describe, expect, it } from "vitest";
import { exampleWorkbook } from "../demo/workbook.ts";
import { Desk } from "./desk.ts";
import { edgeFrom, geometryOf, indexAt } from "./geometry.ts";

const bytes = await exampleWorkbook();

describe("where cells sit", () => {
  it("keeps the file's widths, widens for a number, and leaves room to write in", async () => {
    const desk = await Desk.open(bytes);
    const g = geometryOf(desk, 4, 24, (t) => t.length * 7);
    expect(g.x.slice(0, 3)).toEqual([0, 243, 346]);
    expect([g.frozenRows, g.frozenColumns, g.rows]).toEqual([3, 1, 44]);
    const wide = geometryOf(desk, 4, 24, (t) => t.length * 30);
    expect((wide.x[4] ?? 0) - (wide.x[3] ?? 0)).toBe(180);
  });

  // The audit of 2026-12-26: the last column was the end, and what was typed past it went over what stood there.
  it("goes on past where one has gone, and to the edge of what is in sight", async () => {
    const desk = await Desk.open(bytes);
    const at = (room: { row: number; column: number; width: number }) => geometryOf(desk, 4, 24, (t) => t.length * 7, room);
    expect(at({ row: 200, column: 40, width: 0 })).toMatchObject({ rows: 231, columns: 45 });
    const wide = at({ row: 0, column: 0, width: 3000 });
    expect(wide.x.at(-1)).toBeGreaterThan(3000 - 46);
  });

  it("finds the column under a point, hidden ones passed over", () => {
    expect([0, 9, 10, 29, 30, 500].map((p) => indexAt([0, 10, 10, 30, 60], p))).toEqual([0, 0, 2, 2, 3, 3]);
  });

  it("goes to the end of what is filled, and on to the next", () => {
    const filled = (r: number) => [2, 3, 4, 8].includes(r);
    const go = (row: number, down: number) => edgeFrom(filled, { row, column: 0 }, [down, 0], { row: 20, column: 5 }).row;
    expect([go(2, 1), go(4, 1), go(8, 1), go(4, -1), go(0, 1), go(0, -1)]).toEqual([4, 8, 20, 2, 2, 0]);
  });
});
