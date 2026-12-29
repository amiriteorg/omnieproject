import { makeWorkbook, platformCompression } from "@omnie/workbook";
import { describe, expect, it } from "vitest";
import { Desk } from "./desk.ts";
import { fitting, geometryOf } from "./geometry.ts";
import { markable, markWith } from "./marks.ts";
import { dressedAs, readingOf, saidAs, spot } from "./reading.ts";

// A sheet drawn to be read, and its figures marked. Invented figures only.

type Cells = Parameters<typeof makeWorkbook>[0][number]["cells"];
const measure = (text: string) => text.length * 7;
const open = async (cells: Cells) => Desk.open(await makeWorkbook([{ name: "Ark1", cells }], platformCompression));
/** As a person left it: words and figures, and no look at all. */
const BARE: Cells = {
  A1: ["Budget Havnegade 12"],
  A3: ["Post"],
  B3: ["Budget"],
  C3: ["Andel"],
  A4: ["Beton og fundament, etape 1"],
  B4: [480000],
  C4: [{ formula: "B4/B7" }],
  A5: ["Murværk"],
  B5: [-650000],
  C5: [{ formula: "B5/B7" }],
  A6: ["Tag"],
  B6: [720000],
  C6: [1],
  A7: ["I alt"],
  B7: [{ formula: "SUM(B4:B6)" }],
};
const one = (row: number, column: number) => ({ fromRow: row, toRow: row, fromColumn: column, toColumn: column });

describe("a sheet drawn to be read", () => {
  it("gives a bare sheet its title, heads and total, marks thousands and cuts long decimals, and changes nothing in it", async () => {
    const desk = await open(BARE);
    const reading = readingOf(desk, 0, measure);
    const look = (row: number, column: number) => dressedAs(desk.look({ sheet: 0, row, column }), reading.dressed.get(spot(row, column)));
    const said = (row: number, column: number) => saidAs(desk, reading, desk.cell({ sheet: 0, row, column }));
    expect([look(0, 0).size, look(2, 1).bold, look(2, 1).across, look(6, 1).bold]).toEqual([16, true, "right", true]);
    expect([said(3, 1), said(4, 1), said(3, 2), said(5, 2)]).toEqual(
      ["480.000", "-650.000", "0,87", "1,00"].map((s) => s.replace("-", said(4, 1)[0] ?? "")),
    );
    expect([...reading.wider.keys()]).toContain(0);
    expect([desk.canUndo, desk.written, desk.shows(desk.cell({ sheet: 0, row: 3, column: 1 }))]).toEqual([false, 0, "480000"]);
  });

  it("leaves a row somebody has given a look as they gave it", async () => {
    const desk = await open(BARE);
    desk.dress(0, one(2, 1), { fill: "#92d050" });
    const { dressed } = readingOf(desk, 0, measure);
    expect([dressed.has(spot(2, 0)), dressed.has(spot(2, 1)), dressed.has(spot(3, 0))]).toEqual([false, false, true]);
  });

  it("is drawn larger or smaller whole, and fits its columns to the room there is", async () => {
    const desk = await open(BARE);
    const room = { row: 0, column: 0, width: 0 };
    const [plain, twice] = [1, 2].map((scale) => geometryOf(desk, 0, 24, measure, room, { scale }));
    expect([twice?.x[3], twice?.y[5]]).toEqual([(plain?.x[3] ?? 0) * 2, (plain?.y[5] ?? 0) * 2]);
    const wide = plain?.x[3] ?? 0;
    // Asked of a sheet already drawn twice as large, it is the same.
    for (const g of [plain, twice]) if (g) expect(fitting(g, 2, wide * 1.2 + g.head.width + 6)).toBeCloseTo(1.2, 1);
    if (plain) expect([fitting(plain, 2, 40), fitting(plain, 2, 9000)]).toEqual([0.5, 1.5]);
  });
});

describe("what a mark is put on", () => {
  it("is the column's figures, not its head or its total, and says some are below zero", async () => {
    const desk = await open(BARE);
    const what = markable(desk, 0, { row: 4, column: 1 }, one(4, 1));
    expect(what).toEqual({ sheet: 0, on: [{ fromRow: 3, toRow: 5, fromColumn: 1, toColumn: 1 }], figures: true, below: true, has: [] });
    expect(markable(desk, 0, { row: 4, column: 0 }, one(4, 0))?.figures).toBe(false);
    expect(markable(desk, 0, { row: 30, column: 9 }, one(30, 9))).toBeNull();
  });

  it("goes on, is known, comes off, and is a step taken back where it was", async () => {
    const desk = await open(BARE);
    const find = () => markable(desk, 0, { row: 4, column: 1 }, one(4, 1));
    const put = async () => {
      const what = find();
      if (what) await desk.shape(markWith(what, "below-zero"));
    };
    const ink = () => desk.appears(desk.cell({ sheet: 0, row: 4, column: 1 })).look.color;
    await put();
    expect([find()?.has, ink()]).toEqual([["below-zero"], "#c42f1a"]);
    await put();
    expect([find()?.has, ink()]).toEqual([[], null]);
    expect(desk.undo()).toEqual({ sheet: 0, row: 3, column: 1 });
    expect(find()?.has).toEqual(["below-zero"]);
    // Kept beside the file, it is there when it is opened again.
    const again = await Desk.open(new Uint8Array(), desk.kept());
    expect(again.file.marks(0, [one(4, 1)])).toEqual(["below-zero"]);
  });
});
