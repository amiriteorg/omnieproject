import type { Cell } from "@omnie/workbook";
import { beforeEach, describe, expect, it } from "vitest";
import { exampleWorkbook } from "../demo/workbook.ts";
import { type Clip, Desk, NOTHING } from "./desk.ts";

// The demo's own workbook (lib/demo/workbook.ts, invented): seven sheets that draw on one another.
const bytes = await exampleWorkbook();
const [FRONT, RATES, GOODS, HOURS, OFFER] = [0, 1, 2, 3, 4];
const at = (sheet: number, name: string) => {
  const [, letter = "A", row = "1"] = /^([A-Z])(\d+)$/.exec(name) ?? [];
  return { sheet, row: Number(row) - 1, column: letter.charCodeAt(0) - 65 };
};
const block = (a: string, b = a) => {
  const [from, to] = [at(0, a), at(0, b)];
  return { fromRow: from.row, fromColumn: from.column, toRow: to.row, toColumn: to.column };
};

describe("a workbook a person works in", () => {
  let desk: Desk;
  beforeEach(async () => {
    desk = await Desk.open(bytes);
  });
  const says = (sheet: number, name: string) => desk.shows(desk.cell(at(sheet, name)));
  const type = (sheet: number, name: string, text: string) => {
    const read = desk.understand(text, at(sheet, name));
    if ("problem" in read) throw new Error(read.problem);
    desk.change([{ ...at(sheet, name), ...read }]);
  };

  it("works every formula out to the file's own answer", () => {
    expect([desk.proof.formulas, desk.proof.same]).toEqual([157, 157]);
  });

  it("shows a cell as Excel does, and gives it to type as a Dane types it", () => {
    expect([says(RATES, "B6"), desk.typed(at(RATES, "B6"))]).toEqual(["7,0%", "7 %"]);
    expect(desk.typed(at(RATES, "B4"))).toBe("385");
    expect(desk.typed(at(FRONT, "B6"))).toBe("01-03-2027");
    expect(desk.typed(at(OFFER, "B4"))).toBe("=LOPSLAG(A4;Timer!$A$4:$E$13;5;FALSK)");
  });

  it("names a number by the words beside it, and above it", () => {
    expect([desk.name(at(OFFER, "D12")), desk.heading(at(OFFER, "D12"))]).toEqual(["I alt ekskl. moms", "Salgspris"]);
  });

  it("carries a change through every sheet, and takes it back", () => {
    const was = says(FRONT, "B13");
    type(RATES, "B7", "30");
    expect(says(RATES, "B7")).toBe("30,0%");
    const now = says(FRONT, "B13");
    expect(now).not.toBe(was);
    expect(desk.undo()).toEqual(at(RATES, "B7"));
    expect([says(FRONT, "B13"), says(RATES, "B7"), desk.canUndo]).toEqual([was, "24,0%", false]);
    desk.redo();
    expect(says(FRONT, "B13")).toBe(now);
  });

  it("reads what is typed as a person means it", () => {
    const read = (text: string, name = "D20") => desk.understand(text, at(RATES, name));
    expect(read("1250,5")).toEqual({ content: { value: 1250.5 } });
    // With its thousands marked, it is shown with them.
    expect(read("1.250,50")).toMatchObject({ content: { value: 1250.5 }, style: expect.any(Number) });
    expect(read("0512")).toEqual({ content: { value: "0512" } });
    expect(read("sand")).toEqual({ content: { value: true } });
    expect(read("=hvis(b4>1,5;b4*2;0)")).toEqual({ content: { formula: "IF(B4>1.5,B4*2,0)" } });
    expect(read("-B4*2")).toEqual({ content: { formula: "-B4*2" } });
    expect(read("=SUM(")).toHaveProperty("problem");
    expect(read("")).toEqual({ content: { value: null } });
    // A date or a share gets a look the file has for one.
    expect(read("24-12-2027")).toMatchObject({ content: { value: 46745 }, style: expect.any(Number) });
    expect(read("12 %")).toMatchObject({ content: { value: 0.12 }, style: expect.any(Number) });
  });

  it("shows a new formula as what it reads is shown", () => {
    type(RATES, "D8", "=B4*B6");
    type(RATES, "D9", "=B6*2");
    expect([says(RATES, "D8"), says(RATES, "D9")]).toEqual(["26,95", "14,0%"]);
  });

  it("fills down: a formula follows along, and numbers go on as they began", () => {
    type(GOODS, "I4", "1");
    type(GOODS, "I5", "3");
    desk.fill(GOODS, block("I4", "I5"), block("I4", "I8"), true);
    expect(["I6", "I7", "I8"].map((c) => says(GOODS, c))).toEqual(["5", "7", "9"]);
    desk.fill(GOODS, block("F13"), block("F13", "F14"), true);
    expect(desk.typed(at(GOODS, "F14"))).toBe("=B14*E14");
  });

  it("copies formulas as Excel does, and gives other programs the whole number", () => {
    const clip = desk.copy(HOURS, block("D4", "E4"));
    expect(clip.text).toBe("148150\t430");
    const filled = desk.paste(HOURS, block("D12"), clip.text, clip);
    expect(filled).toEqual(block("D12", "E12"));
    expect(desk.typed(at(HOURS, "D12"))).toBe("=B12*Satser!$B$4+C12*Satser!$B$5");
    // From another program: words as typed, and one step to take back.
    desk.paste(HOURS, block("A12"), "Vagt\t1.200,5\n=1+1\t12", null as Clip | null);
    expect([desk.cell(at(HOURS, "B12"))?.value, desk.cell(at(HOURS, "A13"))?.value]).toEqual([1200.5, 2]);
    desk.undo();
    expect(desk.cell(at(HOURS, "A12"))?.value ?? null).toBeNull();
  });

  it("sums the numbers above a cell, else to its left", () => {
    expect(desk.sum(at(HOURS, "B12"))).toBe("=SUM(B4:B11)");
    expect(desk.sum(at(RATES, "D20"))).toBe("=SUM()");
  });

  it("keeps what was changed beside the file, and puts it back", async () => {
    type(RATES, "B4", "410");
    type(GOODS, "A16", "Skruer");
    type(GOODS, "B16", "=5*2");
    desk.clear(GOODS, block("G4"));
    const kept = JSON.parse(JSON.stringify(desk.kept()));
    expect(kept.cells).toHaveLength(4);
    const again = await Desk.open(bytes, kept);
    expect(again.shows(again.cell(at(FRONT, "B13")))).toBe(says(FRONT, "B13"));
    expect([again.cell(at(GOODS, "B16"))?.value, again.cell(at(GOODS, "G4"))?.value]).toEqual([10, null]);
    expect(again.kept()).toEqual(desk.kept());
  });

  it("changes how cells look, as steps to take back, kept and saved with them", async () => {
    const look = (d: Desk, name: string) => d.look(at(RATES, name));
    desk.dress(RATES, block("A4", "B5"), { bold: true, fill: "#ffeeaa" });
    desk.line(RATES, block("A4", "B5"), "around");
    expect(look(desk, "B4")).toMatchObject({ bold: true, fill: "#ffeeaa", edges: { top: { weight: "thin" }, right: { weight: "thin" } } });
    expect(look(desk, "B4").edges).not.toHaveProperty("bottom");
    // What the cell holds isn't changed by it.
    expect(desk.file.changed(desk.cell(at(RATES, "B4")) as Cell)).toBe(false);
    desk.undo();
    expect(look(desk, "B4").edges).toEqual({});
    expect(look(desk, "B4").bold).toBe(true);
    desk.redo();
    type(RATES, "B4", "410");
    const kept = JSON.parse(JSON.stringify(desk.kept()));
    const again = await Desk.open(bytes, kept);
    for (const name of ["A4", "B4", "A5", "B5"]) expect(look(again, name)).toEqual(look(desk, name));
    expect(again.shows(again.cell(at(RATES, "B4")))).toBe("410,00");
    const saved = await Desk.open(await again.save());
    expect(look(saved, "B5")).toEqual(look(desk, "B5"));
    expect(saved.proof.same).toBe(saved.proof.formulas);
  });

  it("gives the very same file back where nothing was changed", async () => {
    type(RATES, "B4", "410");
    desk.undo();
    expect(desk.kept()).toEqual({ cells: [], looks: [] });
    expect(await desk.save()).toEqual(bytes);
  });

  it("is English where the person's Omnie is", async () => {
    const english = await Desk.open(bytes, NOTHING, true);
    expect(english.typed(at(OFFER, "B4"))).toBe("=VLOOKUP(A4,Timer!$A$4:$E$13,5,FALSE)");
    expect(english.understand("=SUM(1,2)", at(FRONT, "D20"))).toEqual({ content: { formula: "SUM(1,2)" } });
    expect(english.understand("1,250.5", at(FRONT, "D20"))).toMatchObject({ content: { value: 1250.5 } });
  });
});
