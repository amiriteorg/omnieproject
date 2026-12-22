import { type Calculation, calculate, type PriceRule, storedFigures } from "@omnie/finance";
import { desktopUi } from "@omnie/localization";
import { describe, expect, it } from "vitest";
import calculationCase from "./calculation-case.json";
import {
  calculationBook,
  calculationFromSheet,
  FILE_MARK,
  fileProblemsText,
  PIECE_WORDS,
  type ReadFile,
  withOfferWords,
} from "./calculation-file.ts";
import type { Book, BookCell } from "./export.ts";
import type { ViewCell } from "./ipc.ts";

// Invented figures only: two types, a surcharge, a line on no budget line.
const t = desktopUi("da");
const c = t.calculation;
const WHEN = "19.12.2026 10.00";

function calc(pricing: PriceRule = { rule: "margin", percent: "22", roundTo: "100" }): Calculation {
  return {
    format: 1,
    currency: "DKK",
    pricing,
    budgetLines: [
      { number: "1", name: "Montage" },
      { number: "2", name: "Stål" },
      { number: "12", name: "Glas" },
    ],
    groups: [
      {
        id: "a",
        name: "Type A",
        count: "12",
        lines: [
          { id: "a1", kind: "item", text: "Stålkonsol", quantity: "2", unit: "stk", unitCost: "450.5", budgetLine: "2" },
          { id: "a2", kind: "item", text: "Montage", quantity: "3.5", unit: "time", unitCost: "520", budgetLine: "1" },
          { id: "a3", kind: "percent", text: "Tillæg", percent: "5", budgetLine: "1" },
        ],
      },
      {
        id: "b",
        name: "Fælles",
        count: "1",
        lines: [
          { id: "b1", kind: "item", text: "Glasværn", quantity: "4.2", unit: "m", unitCost: "1180.25", budgetLine: "12" },
          { id: "b2", kind: "item", text: "Kørsel", quantity: "1", unit: "stk", unitCost: "950", budgetLine: null },
        ],
      },
    ],
  };
}

const bookOf = (x: Calculation, title = "Prøvevej 1, tilbud"): Book => calculationBook(c, title, x, calculate(x), WHEN);

/** A cell as a spreadsheet reads it back (the sheet view): text as text, numbers as their decimal, a formula as the
 * figure cached for it. */
function view(cell: BookCell | undefined): ViewCell {
  if (cell === null || cell === undefined) return null;
  if (cell.kind === "text") return cell.text === "" ? null : cell.text;
  if (cell.kind === "amount") return { n: cell.amount };
  if (cell.kind === "number") return { n: cell.number };
  if (cell.kind === "count") return { n: String(cell.count) };
  if (cell.kind !== "formula") throw new Error("a calculation has no such cell");
  return cell.amount === undefined ? null : { n: cell.amount };
}
function read(book: Book): ViewCell[][] {
  const rows = book.sheets[0]?.rows ?? [];
  const width = Math.max(...rows.map((r) => r.cells.length));
  return rows.map((r) => Array.from({ length: width }, (_, i) => view(r.cells[i])));
}
const rowOf = (rows: ViewCell[][], key: string): number => rows.findIndex((r) => r[0] === key);
const back = (rows: ViewCell[][], lang: "da" | "en" = "da"): ReadFile => calculationFromSheet(rows, rows.length, lang);
function problems(file: ReadFile) {
  if (file.ok || file.reason !== "problems") throw new Error(`no problems: ${JSON.stringify(file)}`);
  return file.problems;
}
function formulaAt(book: Book, key: string, column: number): string | undefined {
  const row = book.sheets[0]?.rows.find((r) => r.cells[0]?.kind === "text" && r.cells[0].text === key);
  const cell = row?.cells[column];
  return cell?.kind === "formula" ? cell.formula : undefined;
}

describe("the workbook save_workbook is sent for a calculation", () => {
  it("is calculation-case.json, which Rust writes, checks every formula of and reads back (omnie-wasm tests/export.rs)", () => {
    expect(bookOf(calc())).toEqual(calculationCase);
  });

  it("has every figure as a formula, with Omnie's figure cached beside it", () => {
    const x = calc();
    const f = storedFigures(calculate(x));
    const book = bookOf(x);
    const rows = book.sheets[0]?.rows ?? [];
    const cell = (r: number, col: number) => rows[r - 1]?.cells[col];
    // The totals at the top: cost, price, DB, DG.
    expect(cell(4, 9)).toEqual({ kind: "formula", formula: "SUM(H10,H15)", amount: f.cost });
    expect(cell(5, 9)).toEqual({ kind: "formula", formula: "SUM(J10,J15)", amount: f.price });
    expect(cell(6, 9)).toEqual({ kind: "formula", formula: 'IF(J5="","",J5-J4)', amount: f.margin });
    expect(cell(7, 9)).toEqual({ kind: "formula", formula: 'IF(J5="","",IF(J5>0,(J5-J4)/J5*100,""))', amount: f.ratio });
    // Type A at row 10: its lines below, its last (empty) row at 14, which its sums reach.
    expect(cell(10, 6)).toEqual({ kind: "formula", formula: "SUM(G11:G14)", amount: f.groups[0]?.unitCost });
    expect(cell(10, 7)).toEqual({ kind: "formula", formula: "G10*C10", amount: f.groups[0]?.cost });
    expect(cell(10, 8)).toEqual({
      kind: "formula",
      formula: "ROUND(G10*100/(100-$C$5),ROUND(-LOG10($C$6),0))",
      amount: f.groups[0]?.unitPrice,
    });
    expect(cell(10, 9)).toEqual({ kind: "formula", formula: "I10*C10", amount: f.groups[0]?.price });
    // A line: quantity × unit cost, times the type's count; a surcharge: its percent of the type's lines.
    expect(cell(11, 6)).toEqual({ kind: "formula", formula: "C11*E11", amount: "901" });
    expect(cell(11, 7)).toEqual({ kind: "formula", formula: "G11*$C$10", amount: "10812" });
    expect(cell(13, 6)).toEqual({ kind: "formula", formula: "SUMPRODUCT(C11:C14,E11:E14)*C13/100", amount: "136.05" });
    // The inputs, filled for the person to change.
    expect(cell(5, 2)).toEqual({ kind: "number", number: "22", input: true });
    expect(cell(10, 2)).toEqual({ kind: "count", count: 12, input: true });
    expect(cell(11, 4)).toEqual({ kind: "amount", amount: "450.5", input: true });
    expect(cell(17, 5)).toEqual({ kind: "text", text: "", input: true });
    // The cost per budget line, and what is on none.
    const budgetRow = rows.findIndex((r) => r.cells[0]?.kind === "text" && r.cells[0].text === "budget") + 1;
    expect(cell(budgetRow, 7)).toEqual({
      kind: "formula",
      formula: `SUMIF($F$10:$F$18,F${budgetRow},$H$10:$H$18)`,
      amount: f.budget[0]?.cost,
    });
    expect(formulaAt(book, "rest", 7)).toBe(`J4-SUM(H${budgetRow}:H${budgetRow + 2})`);
    expect(storedFigures(calculate(x)).undistributed).toBe("950");
    // The keys' column is hidden, the heads stay in view.
    expect(book.sheets[0]).toMatchObject({ name: "Kalkulation", freezeRows: 9, hiddenColumns: [0] });
  });

  it("prices by the rule it has: a factor, or an agreed price shared by cost (none for a cost of 0)", () => {
    const markup = bookOf(calc({ rule: "markup", factor: "1.35", roundTo: "10" }));
    expect(formulaAt(markup, "group:a", 8)).toBe("ROUND(G10*$C$5,ROUND(-LOG10($C$6),0))");
    const agreed = bookOf(calc({ rule: "fixed", amount: "250000", roundTo: "1000" }));
    expect(formulaAt(agreed, "group:a", 8)).toBe('IF($J$4>0,ROUND(G10*$C$5/$J$4,ROUND(-LOG10($C$6),0)),"")');
    expect(formulaAt(agreed, "group:a", 9)).toBe('IF(I10="","",I10*C10)');
    expect(formulaAt(agreed, "value", 9)).toBe('IF($J$4>0,SUM(J10,J15),"")');
    expect(agreed.sheets[0]?.rows[4]?.cells[2]).toEqual({ kind: "amount", amount: "250000", input: true });
    // No types: the totals are 0, never an empty SUM.
    const none = bookOf({ ...calc(), groups: [] });
    expect(formulaAt(none, "rule:margin", 9)).toBe("0");
    expect(formulaAt(none, "budget", 7)).toBe("0");
  });
});

describe("calculationFromSheet", () => {
  it("reads the calculation back as it was written, for each rule", () => {
    for (const pricing of [
      { rule: "margin", percent: "22", roundTo: "100" },
      { rule: "markup", factor: "1.35", roundTo: "10" },
      { rule: "fixed", amount: "250000", roundTo: "1000" },
      { rule: "margin", percent: "-5.5", roundTo: "0.01" },
    ] as const) {
      const x = calc(pricing);
      expect(back(read(bookOf(x)))).toEqual({ ok: true, title: "Prøvevej 1, tilbud", calculation: x });
    }
  });

  it("takes what was changed in Excel: a count, a quantity typed as text in the person's language, a DG, the rounding, a description", () => {
    const rows = read(bookOf(calc()));
    const a = rowOf(rows, "group:a");
    const a2 = rowOf(rows, "item:a2");
    (rows[a] as ViewCell[])[2] = { n: "14" };
    (rows[a2] as ViewCell[])[2] = "4,25";
    (rows[rowOf(rows, "value")] as ViewCell[])[2] = { n: "25" };
    (rows[rowOf(rows, "round")] as ViewCell[])[2] = { n: "1" };
    (rows[rowOf(rows, "item:a1")] as ViewCell[])[1] = "Stålkonsol,\nvarmforzinket";
    const file = back(rows);
    if (!file.ok) throw new Error(JSON.stringify(file));
    expect(file.calculation.groups[0]?.count).toBe("14");
    expect(file.calculation.groups[0]?.lines[1]).toMatchObject({ quantity: "4.25" });
    // A line break typed in a cell (Alt+Enter) is a space.
    expect(file.calculation.groups[0]?.lines[0]).toMatchObject({ text: "Stålkonsol, varmforzinket" });
    expect(file.calculation.pricing).toEqual({ rule: "margin", percent: "25", roundTo: "1" });
    expect(back(rows, "en")).toMatchObject({ ok: false });
  });

  it("takes rows added in Excel by where they are: a line, a surcharge, a budget line", () => {
    const rows = read(bookOf(calc()));
    const width = rows[0]?.length ?? 0;
    const blank = (): ViewCell[] => Array.from({ length: width }, () => null);
    const line = blank();
    line[1] = "Fuge";
    line[2] = { n: "6" };
    line[3] = "m";
    line[4] = { n: "35" };
    line[5] = { n: "2" };
    const surcharge = blank();
    surcharge[1] = "Risiko";
    surcharge[2] = { n: "3" };
    surcharge[3] = "%";
    const budget = blank();
    budget[1] = "Kørsel";
    budget[5] = "9";
    rows.splice(rowOf(rows, "end"), 0, line, surcharge);
    rows.splice(rowOf(rows, "rest"), 0, budget);
    const file = back(rows);
    if (!file.ok) throw new Error(JSON.stringify(file));
    const added = file.calculation.groups[0]?.lines.slice(3);
    expect(added).toMatchObject([
      { kind: "item", text: "Fuge", quantity: "6", unit: "m", unitCost: "35", budgetLine: "2" },
      { kind: "percent", text: "Risiko", percent: "3", budgetLine: null },
    ]);
    expect(added?.[0]?.id).not.toBe(added?.[1]?.id);
    expect(file.calculation.budgetLines.at(-1)).toEqual({ number: "9", name: "Kørsel" });
  });

  it("lets go of a line emptied in Excel, gives a copied row its own id, and reads a line typed in a type's last row", () => {
    const rows = read(bookOf(calc()));
    const a1 = rowOf(rows, "item:a1");
    rows[rowOf(rows, "item:a2")] = (rows[a1] as ViewCell[]).map((_, i) => (i === 0 ? "item:a2" : null));
    rows.splice(a1 + 1, 0, [...(rows[a1] as ViewCell[])]);
    const end = rows[rowOf(rows, "end")] as ViewCell[];
    end[1] = "Sidst";
    end[4] = { n: "10" };
    const file = back(rows);
    if (!file.ok) throw new Error(JSON.stringify(file));
    const lines = file.calculation.groups[0]?.lines ?? [];
    expect(lines.map((l) => l.text)).toEqual(["Stålkonsol", "Stålkonsol", "Tillæg", "Sidst"]);
    expect(lines[0]?.id).toBe("a1");
    expect(new Set(lines.map((l) => l.id)).size).toBe(4);
  });

  it("keeps a type's unit for any trade, and reads the word for a piece in either language as none", () => {
    const roof: Calculation = { ...calc(), groups: calc().groups.map((g, i) => (i === 0 ? { ...g, unit: "m²" } : g)) };
    const rows = read(bookOf(roof));
    const a = rowOf(rows, "group:a");
    const b = rowOf(rows, "group:b");
    expect(bookOf(roof).sheets[0]?.rows[a]?.cells[3]).toEqual({ kind: "text", text: "m²", input: true });
    expect(back(rows)).toEqual({ ok: true, title: "Prøvevej 1, tilbud", calculation: roof });
    // Changed in Excel: taken, trimmed; emptied, or the word for a piece in the other language, it is none.
    (rows[a] as ViewCell[])[3] = " lbm ";
    (rows[b] as ViewCell[])[3] = "Units";
    const file = back(rows);
    if (!file.ok) throw new Error(JSON.stringify(file));
    expect(file.calculation.groups[0]?.unit).toBe("lbm");
    expect(file.calculation.groups[1]).not.toHaveProperty("unit");
    (rows[a] as ViewCell[])[3] = null;
    expect(back(rows, "en")).toMatchObject({ ok: true, calculation: { groups: [{ id: "a" }, { id: "b" }] } });
    const none = back(rows, "en");
    expect(none.ok && none.calculation.groups[0]).not.toHaveProperty("unit");
    // Too long for a unit: said by its cell.
    (rows[a] as ViewCell[])[3] = "x".repeat(21);
    expect(problems(back(rows))).toEqual([{ cell: `D${a + 1}`, problem: "too-long" }]);
  });

  it("knows the word for a piece in each language the page speaks", () => {
    expect(PIECE_WORDS).toEqual([desktopUi("da").calculation.file.countUnit, desktopUi("en").calculation.file.countUnit]);
  });

  it("says what it can't read by its cell, never guessing", () => {
    const rows = read(bookOf(calc()));
    (rows[rowOf(rows, "item:a1")] as ViewCell[])[2] = "abc";
    (rows[rowOf(rows, "group:b")] as ViewCell[])[2] = { n: "1.5" };
    (rows[rowOf(rows, "item:b1")] as ViewCell[])[4] = { e: "#VALUE!" };
    (rows[rowOf(rows, "round")] as ViewCell[])[2] = { n: "50" };
    const outside = Array.from({ length: rows[0]?.length ?? 0 }, (): ViewCell => null);
    outside[1] = "Løs linje";
    rows.splice(rowOf(rows, "budgets"), 0, outside);
    const said = problems(back(rows));
    expect(said).toEqual([
      { cell: "C11", problem: "not-a-number" },
      { cell: "C15", problem: "decimals" },
      { cell: "E16", problem: "not-a-number" },
      { cell: "B20", problem: "outside" },
      { cell: "C6", problem: "out-of-range" },
    ]);
    expect(fileProblemsText(c, said)).toBe(
      "C11: ikke et tal; C15: har for mange decimaler; E16: ikke et tal; B20: ligger uden for en type; C6: uden for grænserne",
    );
    // What @omnie/finance refuses is said by the cell it came from too.
    const long = read(bookOf(calc()));
    (long[rowOf(long, "group:a")] as ViewCell[])[1] = "x".repeat(201);
    (long[rowOf(long, "budget")] as ViewCell[])[5] = "1 2";
    expect(problems(back(long))).toEqual([
      { cell: "F22", problem: "not-text" },
      { cell: "B10", problem: "too-long" },
    ]);
  });

  it("refuses a file that isn't an Omnie calculation, or wasn't read whole", () => {
    const rows = read(bookOf(calc()));
    expect(calculationFromSheet(rows, rows.length + 1, "da")).toEqual({ ok: false, reason: "too-large" });
    const other = rows.map((r) => [...r]);
    (other[0] as ViewCell[])[0] = "Projekt";
    expect(back(other)).toEqual({ ok: false, reason: "not-a-calculation" });
    expect(back([])).toEqual({ ok: false, reason: "not-a-calculation" });
    expect(FILE_MARK).toBe("omnie-calculation:1");
  });

  it("finds its columns by their heads, where one was put in before them, and says so where one is gone", () => {
    const c = desktopUi("da").calculation;
    const rows = read(bookOf(calc()));
    const wider = rows.map((r) => [...r.slice(0, 2), r[0] === "head" ? "Bemærk" : null, ...r.slice(2)]);
    expect(calculationFromSheet(wider, wider.length, "da", c)).toEqual(back(rows));
    (wider[rowOf(wider, "item:b2")] as ViewCell[])[5] = "dyrt";
    expect(problems(calculationFromSheet(wider, wider.length, "da", c))).toEqual([{ cell: "F17", problem: "not-a-number" }]);
    const narrower = rows.map((r) => [...r.slice(0, 2), ...r.slice(3)]);
    expect(problems(calculationFromSheet(narrower, narrower.length, "da", c))).toEqual([{ cell: null, problem: "no-column" }]);
  });

  it("says a row with a key it doesn't know, rather than drop it", () => {
    const rows = read(bookOf(calc()));
    (rows[rowOf(rows, "item:b2")] as ViewCell[])[0] = "line:b2";
    expect(problems(back(rows))).toEqual([{ cell: "A17", problem: "unknown-row" }]);
  });
});

describe("the offer's words, which the workbook doesn't hold (module 2)", () => {
  it("are kept from the calculation it was exported from, each type's description by its key", () => {
    const x: Calculation = {
      ...calc(),
      groups: calc().groups.map((g) => (g.id === "a" ? { ...g, description: "Stål og glas." } : g)),
      offer: { title: "", intro: "Kære kunde.", validDays: 30, vatPercent: "25", payment: "Netto 8 dage.", terms: "" },
    };
    const rows = read(bookOf(x));
    const file = back(rows);
    if (!file.ok) throw new Error(file.reason);
    // The sheet has neither.
    expect(file.calculation.offer).toBeUndefined();
    expect(file.calculation.groups[0]).not.toHaveProperty("description");
    // Kept, so Excel and back changes nothing.
    expect(withOfferWords(x, file.calculation)).toEqual(x);
    // A type deleted in Excel takes its description with it; one added there has none.
    const fewer = { ...file.calculation, groups: file.calculation.groups.filter((g) => g.id !== "a") };
    expect(withOfferWords(x, fewer).groups.map((g) => g.description)).toEqual([undefined]);
    // A calculation without offer words gets none.
    expect(withOfferWords(calc(), file.calculation)).not.toHaveProperty("offer");
  });
});
