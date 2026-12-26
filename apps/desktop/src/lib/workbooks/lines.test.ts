import { makeWorkbook, platformCompression } from "@omnie/workbook";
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

  it("calls a line by its name, not its number, and starts on what is sold", async () => {
    const names = [
      ["036", "Strandvejen 12"],
      ["038", "Østerbrogade 88"],
      ["052", "Service"],
    ];
    const cells: Parameters<typeof makeWorkbook>[0][number]["cells"] = {
      A1: ["Nummer"],
      B1: ["Projekt"],
      C1: ["Solgt"],
      D1: ["Mangler at fakturere"],
      ...Object.fromEntries(
        names.flatMap(([number = "", name = ""], i) => [
          [`A${i + 2}`, [number]],
          [`B${i + 2}`, [name]],
          [`C${i + 2}`, [1000 * (i + 1)]],
          [`D${i + 2}`, [10 * i]],
        ]),
      ),
    };
    const { lines, first } = linesOf(await Desk.open(await makeWorkbook([{ name: "Projekter", cells }], platformCompression)), 0);
    expect(lines.map((l) => l.name)).toEqual(["Strandvejen 12", "Østerbrogade 88", "Service"]);
    expect(first).toBe(2);
  });
});
