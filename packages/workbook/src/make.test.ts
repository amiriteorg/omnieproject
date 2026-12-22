import { describe, expect, it } from "vitest";
import { WorkbookFile } from "./file.ts";
import { makeWorkbook } from "./make.ts";
import { platformCompression } from "./streams.ts";

describe("a new workbook", () => {
  const made = () =>
    makeWorkbook(
      [
        {
          name: "Pris & tid",
          cells: {
            A1: ["Vare <1>", "title"],
            A3: [2, "inputAmount"],
            B3: [0.25, "share"],
            C3: [{ formula: "A3*(1+B3)" }, "exact"],
            D3: [true],
            E3: [{ formula: '"I "&"alt"' }],
          },
          widths: [30, 12],
          frozen: { rows: 1, columns: 1 },
        },
        { name: "Tom", cells: {} },
      ],
      platformCompression,
    );

  it("opens as one from Excel does, its answers in it", async () => {
    const file = await WorkbookFile.open(await made(), platformCompression);
    expect(file.sheets.map((s) => [s.name, s.frozen, s.gridlines])).toEqual([
      ["Pris & tid", { rows: 1, columns: 1 }, true],
      ["Tom", { rows: 0, columns: 0 }, true],
    ]);
    expect(file.sheets[0]?.widths.get(0)).toBe(30);
    expect(file.prove()).toMatchObject({ formulas: 2, same: 2 });
    const at = (column: number, row = 2) => file.book.cell(0, row, column);
    expect([at(0, 0)?.value, at(2)?.value, at(3)?.value, at(4)?.value]).toEqual(["Vare <1>", 2.5, true, "I alt"]);
    expect([file.look(at(0, 0)).bold, file.look(at(0)).filled, file.look(at(1)).format]).toEqual([true, true, "0.0%"]);
  });

  it("is changed and saved like any other", async () => {
    const file = await WorkbookFile.open(await made(), platformCompression);
    file.book.set(1, 0, 0, { formula: "'Pris & tid'!C3*2" });
    const again = await WorkbookFile.open(await file.save(), platformCompression);
    expect(again.book.cell(1, 0, 0)?.value).toBe(5);
    expect(again.prove()).toMatchObject({ formulas: 3, same: 3 });
  });
});
