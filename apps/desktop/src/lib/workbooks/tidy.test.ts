import { makeWorkbook, platformCompression } from "@omnie/workbook";
import { describe, expect, it } from "vitest";
import { Desk } from "./desk.ts";
import { tablesIn, tidied } from "./tidy.ts";

const measure = (text: string, bold: boolean) => text.length * (bold ? 7.4 : 6.8);
const tidy = (desk: Desk) => {
  const done = tidied(desk, 0, measure);
  return done !== null && desk.dressEach(0, done.cells, done.widths);
};

// Sheets as people leave them, invented figures only.
const open = async (cells: Parameters<typeof makeWorkbook>[0][number]["cells"]) =>
  Desk.open(await makeWorkbook([{ name: "Ark1", cells }], platformCompression));
const MESSY = {
  A1: ["Materialer til Prøvevej 4"],
  A2: ["Priser fra oktober"],
  A4: ["Nr."],
  B4: ["Vare"],
  C4: ["År"],
  D4: ["Pris"],
  E4: ["Andel"],
  F4: ["Bemærkning"],
  A5: [12],
  B5: ["Stålkonsol"],
  C5: [2026],
  D5: [18500],
  E5: [0.6, "share"],
  F5: ["Galvaniseret"],
  A6: [14],
  B6: ["Glasværn"],
  C6: [2026],
  D6: [-1450.5],
  E6: [0.4, "share"],
  B7: ["I alt"],
  D7: [{ formula: "SUM(D5:D6)" }],
} as const;

describe("a sheet dressed with one press", () => {
  it("finds the title, the heads, the names, the figures and the total, and changes no cell's content", async () => {
    const desk = await open(MESSY);
    expect(tablesIn(desk, 0)).toEqual([{ head: 3, last: 6, from: 0, to: 5 }]);
    const held = () => [...desk.file.book.cells(0)].filter((c) => c.value !== null).map((c) => [c.row, c.column, c.formula, c.value]);
    const before = held();
    expect(tidy(desk)).toBe(true);
    expect(held()).toEqual(before);
    const look = (row: number, column: number) => desk.look({ sheet: 0, row, column });
    const shows = (row: number, column: number) => desk.shows(desk.cell({ sheet: 0, row, column }));
    expect(look(0, 0)).toMatchObject({ bold: true, size: 16 });
    expect(look(1, 0)).toMatchObject({ bold: false, color: "#6b6b66" });
    // Heads: over figures at the right, on a strong line.
    expect(look(3, 3)).toMatchObject({ bold: true, across: "right", edges: { bottom: { weight: "medium" } } });
    expect(look(3, 1).across).toBe("left");
    // A row's name leads; its number and what is noted of it step back.
    expect([look(4, 1).bold, look(4, 0).color, look(4, 5).color]).toEqual([true, "#6b6b66", "#6b6b66"]);
    // Large figures have their thousands marked, a year has not, and a share stays one.
    expect([shows(4, 3), shows(5, 3), shows(4, 2), shows(4, 4)]).toEqual(["18.500,00", "−1.450,50", "2026", "60,0%"]);
    expect(desk.appears(desk.cell({ sheet: 0, row: 5, column: 3 })).look.color).toBe("#c42f1a");
    expect(look(6, 3)).toMatchObject({ bold: true, fill: "#f4f4f1", edges: { top: { weight: "thin" } } });
  });

  it("is one step, and a second press changes nothing", async () => {
    const desk = await open(MESSY);
    tidy(desk);
    const looks = desk.file.looks.length;
    expect(tidy(desk)).toBe(false);
    expect(desk.file.looks.length).toBe(looks);
    // A name too long for its column has room; a column with room enough keeps its width.
    expect([1, 5, 2].map((c) => (desk.sheets[0]?.widths.get(c) ?? 0) > 9)).toEqual([true, true, false]);
    desk.undo();
    expect(desk.sheets[0]?.widths.get(1)).toBe(desk.sheets[0]?.columnWidth);
    expect(desk.look({ sheet: 0, row: 0, column: 0 }).bold).toBe(false);
    expect(desk.canUndo).toBe(false);
  });

  it("keeps the colours a person has put behind rows, and the formats they have chosen", async () => {
    const desk = await open(MESSY);
    desk.dress(0, { fromRow: 4, toRow: 4, fromColumn: 1, toColumn: 3 }, { fill: "#ebf1de", format: "0.0" });
    tidy(desk);
    expect(desk.look({ sheet: 0, row: 4, column: 3 })).toMatchObject({ fill: "#ebf1de", format: "0.0" });
  });

  it("finds two tables on a sheet, and none where there is only text or a form to fill in", async () => {
    const two = await open({
      A1: ["Navn"],
      B1: ["Timer"],
      A2: ["Alma"],
      B2: [7],
      A3: ["Bo"],
      B3: [8],
      A6: ["Projekt"],
      B6: [2025],
      C6: [2026],
      A7: ["036"],
      B7: [1000],
      C7: [2000],
      A8: ["038"],
      B8: [3000],
      C8: [4000],
    });
    expect(tablesIn(two, 0).map((t) => [t.head, t.last, t.to])).toEqual([
      [0, 2, 1],
      [5, 7, 2],
    ]);
    const form = await open({ A1: ["Kunde"], B1: ["Prøvekunde ApS"], A2: ["Adresse"], B2: ["Testvej 1"], A4: ["Hilsen"] });
    expect(tidied(form, 0, measure)).toBeNull();
  });
});
