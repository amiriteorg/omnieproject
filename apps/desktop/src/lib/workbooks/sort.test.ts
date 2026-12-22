import { makeWorkbook, platformCompression } from "@omnie/workbook";
import { describe, expect, it } from "vitest";
import { exampleWorkbook } from "../demo/workbook.ts";
import { Desk } from "./desk.ts";
import { sort, sortable } from "./sort.ts";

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
const chosen = (a: string, b = a) => ({
  fromRow: spot(a).row,
  fromColumn: spot(a).column,
  toRow: spot(b).row,
  toColumn: spot(b).column,
});
const from = (desk: Desk, a: string, b = a, sheet = 0) => sortable(desk, sheet, spot(a), chosen(a, b));
const put = (desk: Desk, a: string, falling = false, b = a, sheet = 0) => {
  const s = from(desk, a, b, sheet);
  if (!s) throw new Error("nothing to sort");
  return sort(desk, s, falling);
};
const column = (desk: Desk, letter: string, first: number, last: number, sheet = 0) =>
  Array.from({ length: last - first + 1 }, (_, i) => desk.cell({ sheet, ...spot(`${letter}${first + i}`) })?.value ?? null);
const typed = (desk: Desk, name: string, sheet = 0) => desk.typed({ sheet, ...spot(name) });

const GOODS: Cells = {
  A1: ["Materialer", "title"],
  A3: ["Vare", "head"],
  B3: ["Antal", "headRight"],
  C3: ["Pris", "headRight"],
  D3: ["I alt", "headRight"],
  A4: ["Rygning"],
  B4: [3],
  C4: [100],
  D4: [{ formula: "B4*C4" }],
  A5: ["Åstag"],
  B5: [1],
  C5: [50],
  D5: [{ formula: "B5*C5" }],
  A6: ["Tagpap"],
  C6: [70],
  D6: [{ formula: "B6*C6" }],
  A7: ["ænder"],
  B7: [2],
  C7: [80],
  D7: [{ formula: "B7*C7" }],
  A8: ["I alt", "total"],
  D8: [{ formula: "SUM(D4:D7)" }, "totalAmount"],
};

describe("rows put in order", () => {
  it("goes by the column, with the heads and the total where they were, and each row whole", async () => {
    const desk = await open(GOODS);
    expect(from(desk, "A5")).toMatchObject({ from: 0, to: 3, parts: [[3, 4, 5, 6]], kind: "text" });
    expect(put(desk, "A5")).toEqual({ ok: true, other: [] });
    expect(column(desk, "A", 3, 8)).toEqual(["Vare", "Rygning", "Tagpap", "ænder", "Åstag", "I alt"]);
    expect(column(desk, "D", 4, 8)).toEqual([300, 0, 160, 50, 510]);
    expect(typed(desk, "D6")).toBe("=B6*C6");
    desk.undo();
    expect(column(desk, "A", 4, 7)).toEqual(["Rygning", "Åstag", "Tagpap", "ænder"]);
    expect([typed(desk, "D6"), desk.canUndo]).toEqual(["=B6*C6", false]);
    desk.redo();
    expect(column(desk, "A", 4, 7)).toEqual(["Rygning", "Tagpap", "ænder", "Åstag"]);
  });

  it("has the empty ones last, either way, and is found from the head, a total or the column's letter", async () => {
    const desk = await open(GOODS);
    put(desk, "B3", true);
    expect(column(desk, "B", 4, 7)).toEqual([3, 2, 1, null]);
    put(desk, "B8");
    expect(column(desk, "B", 4, 7)).toEqual([1, 2, 3, null]);
    put(desk, "C1", true, "C8");
    expect(column(desk, "C", 4, 7)).toEqual([100, 80, 70, 50]);
  });

  it("sorts only the rows chosen", async () => {
    const desk = await open(GOODS);
    put(desk, "C4", false, "C5");
    expect(column(desk, "C", 4, 7)).toEqual([50, 100, 70, 80]);
    expect(from(desk, "C4", "C4")?.parts[0]).toHaveLength(4);
  });

  it("sorts each group for itself", async () => {
    const desk = await open({
      A1: ["Post", "head"],
      B1: ["Ansvar", "head"],
      C1: ["Beløb", "headRight"],
      A2: ["Tag", "bold"],
      A3: ["Lægter"],
      B3: ["Per"],
      C3: [30],
      A4: ["Tegl"],
      B4: ["Bo"],
      C4: [20],
      A5: ["Tag i alt", "bold"],
      C5: [{ formula: "SUM(C3:C4)" }],
      A6: ["Facade", "bold"],
      A7: ["Puds"],
      B7: ["Ida"],
      C7: [9],
      A8: ["Maling"],
      B8: ["Per"],
      C8: [5],
      A9: ["I alt", "bold"],
      C9: [{ formula: "C5+SUM(C7:C8)" }],
      A10: ["Moms"],
      C10: [{ formula: "C9*0.25" }],
      A11: ["Afrunding"],
      C11: [{ formula: "ROUND(C9,0)-C9" }],
    });
    expect(put(desk, "C3")).toEqual({ ok: true, other: [] });
    expect(column(desk, "A", 2, 11)).toEqual([
      "Tag",
      "Tegl",
      "Lægter",
      "Tag i alt",
      "Facade",
      "Maling",
      "Puds",
      "I alt",
      "Moms",
      "Afrunding",
    ]);
  });

  it("keeps what a row's formulas give: other sheets, other rows, and a rate outside the list", async () => {
    const rates: Cells = { A1: [2], A2: [3], A3: [5] };
    const desk = await open(
      {
        A1: ["Navn", "head"],
        B1: ["Tal", "headRight"],
        C1: ["Sats", "headRight"],
        D1: ["Af første", "headRight"],
        F1: [10],
        A2: ["c"],
        B2: [1],
        C2: [{ formula: "Ark2!A1*B2" }],
        D2: [{ formula: "B2/$B$2" }],
        A3: ["b"],
        B3: [4],
        C3: [{ formula: "Ark2!A2*B3" }],
        D3: [{ formula: "B3/$B$2+F1" }],
        A4: ["a"],
        B4: [6],
        C4: [{ formula: "Ark2!A3*B4" }],
        D4: [{ formula: "B4/$B$2+B3" }],
      },
      rates,
    );
    const rows = () =>
      new Map(column(desk, "A", 2, 4).map((name, i) => [name, [column(desk, "C", i + 2, i + 2)[0], column(desk, "D", i + 2, i + 2)[0]]]));
    const was = rows();
    expect(put(desk, "A2")).toEqual({ ok: true, other: [] });
    expect(column(desk, "A", 2, 4)).toEqual(["a", "b", "c"]);
    expect(rows()).toEqual(was);
    expect(typed(desk, "C2")).toBe("=Ark2!A3*B2");
    expect(typed(desk, "D2")).toBe("=B2/$B$4+B3");
  });

  it("lets a running total go on running", async () => {
    const desk = await open({
      A1: ["Dag", "head"],
      B1: ["Ind", "headRight"],
      C1: ["Saldo", "headRight"],
      D1: ["Løbende", "headRight"],
      A2: [46003, "date"],
      B2: [5],
      C2: [{ formula: "N(C1)+B2" }],
      D2: [{ formula: "SUM($B$2:B2)" }],
      A3: [46001, "date"],
      B3: [7],
      C3: [{ formula: "N(C2)+B3" }],
      D3: [{ formula: "SUM($B$2:B3)" }],
      A4: [46002, "date"],
      B4: [9],
      C4: [{ formula: "N(C3)+B4" }],
      D4: [{ formula: "SUM($B$2:B4)" }],
    });
    expect(from(desk, "A2")?.kind).toBe("date");
    expect(put(desk, "A2")).toEqual({ ok: true, other: [] });
    expect(column(desk, "B", 2, 4)).toEqual([7, 9, 5]);
    expect(column(desk, "D", 2, 4)).toEqual([7, 16, 21]);
    expect(column(desk, "C", 2, 4)).toEqual([7, 16, 21]);
  });

  it("tells what gives something else elsewhere, and changes nothing where a merged cell or a note is in the way", async () => {
    const desk = await open(GOODS, { A1: [{ formula: "Ark1!A4" }], B1: [{ formula: "SUM(Ark1!D4:D7)" }] });
    const done = put(desk, "C4");
    expect(done.ok && done.other.map((c) => [c.sheet, c.row, c.column])).toEqual([[1, 0, 0]]);
    desk.undo();
    const layout = desk.sheets[0] as unknown as { merged: unknown[]; notes: Map<string, string> };
    layout.notes.set("A5", "Spørg Bo");
    expect(put(desk, "A5")).toEqual({ ok: false, problem: "fixed", what: "A5" });
    layout.notes.clear();
    layout.merged.push(chosen("A6", "B6"));
    expect(put(desk, "A5")).toEqual({ ok: false, problem: "merged", what: "A6:B6" });
    expect([column(desk, "A", 4, 7), desk.canUndo]).toEqual([["Rygning", "Åstag", "Tagpap", "ænder"], false]);
  });

  it("finds a list of words alone by its bold heads, and nothing where there is no list", async () => {
    const desk = await open({
      A1: ["Navn", "bold"],
      B1: ["By", "bold"],
      A2: ["Per"],
      B2: ["Vejle"],
      A3: ["Bo"],
      B3: ["Ribe"],
      D9: ["Alene"],
    });
    put(desk, "A2");
    expect(column(desk, "A", 1, 3)).toEqual(["Navn", "Bo", "Per"]);
    expect([from(desk, "D9"), from(desk, "F20")]).toEqual([null, null]);
  });

  it("keeps each line of the sheet where it is drawn", async () => {
    const desk = await open(GOODS);
    desk.line(0, chosen("A7", "D7"), "under");
    put(desk, "C4");
    const line = (name: string) => desk.look({ sheet: 0, ...spot(name) }).edges.bottom?.weight ?? null;
    expect([line("A4"), line("A6"), line("A7")]).toEqual([null, null, "thin"]);
  });

  it("carries the demo's own sheets, and the file saved holds the new order", async () => {
    const desk = await Desk.open(await exampleWorkbook());
    const GOODS_SHEET = 2;
    const total = desk.shows(desk.cell({ sheet: 4, ...spot("D12") }));
    expect(put(desk, "F4", true, "F4", GOODS_SHEET)).toEqual({ ok: true, other: [] });
    const amounts = column(desk, "F", 4, 13, GOODS_SHEET) as number[];
    expect(amounts).toEqual([...amounts].sort((a, b) => b - a));
    expect(desk.shows(desk.cell({ sheet: 4, ...spot("D12") }))).toBe(total);
    const again = await Desk.open(await desk.save());
    expect(again.proof.same).toBe(again.proof.formulas);
    expect(column(again, "F", 4, 13, GOODS_SHEET)).toEqual(amounts);
  });

  it("sorts five thousand rows under a sum at once", async () => {
    const cells: Record<string, readonly [string | number | { formula: string }]> = { A1: ["Navn"], B1: ["Tal"], C1: ["Dobbelt"] };
    for (let r = 2; r <= 5001; r += 1) {
      cells[`A${r}`] = [`Række ${r}`];
      cells[`B${r}`] = [(r * 7919) % 5003];
      cells[`C${r}`] = [{ formula: `B${r}*2` }];
    }
    cells.A5002 = ["I alt"];
    cells.C5002 = [{ formula: "SUM(C2:C5001)" }];
    const desk = await open(cells);
    expect(put(desk, "B2")).toEqual({ ok: true, other: [] });
    const now = column(desk, "B", 2, 5001) as number[];
    expect(now.every((n, i) => i === 0 || n >= (now[i - 1] as number))).toBe(true);
  });
});
