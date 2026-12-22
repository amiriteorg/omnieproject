import { describe, expect, it } from "vitest";
import { exampleWorkbook } from "../demo/workbook.ts";
import { Desk } from "./desk.ts";
import { linesOf } from "./lines.ts";

const bytes = await exampleWorkbook();

describe("a sheet as a list", () => {
  it("is a line per row, the columns to choose from, and the one it comes to", async () => {
    const { lines, columns, first } = linesOf(await Desk.open(bytes), 4);
    expect(lines.map((l) => l.name)).toEqual([
      "Tagflade",
      "Rygning",
      "Inddækning",
      "Afvanding",
      "Vinduer",
      "Nedtagning",
      "Stillads",
      "Oprydning",
      "I alt ekskl. moms",
      "Moms",
      "I alt inkl. moms",
    ]);
    expect(columns.map((c) => c.name)).toEqual(["Timer", "Kostpris", "Salgspris", "DG"]);
    expect(first).toBe(3);
    expect(lines[8]).toMatchObject({ kind: "line", strong: true });
  });

  it("reads a front page of names and words", async () => {
    const { lines, columns, first } = linesOf(await Desk.open(bytes), 0);
    expect(lines[0]).toEqual({ kind: "heading", row: 0, name: "Nyt tag, Prøvevej 12" });
    expect(lines[1]).toMatchObject({ kind: "line", name: "Kunde", numbers: [] });
    // Named by the table's heads, not by the address that stands above the first number; and the amount is what is shown.
    expect(columns.map((c) => c.name)).toEqual(["Beløb", "Andel"]);
    expect(first).toBe(1);
  });
});
