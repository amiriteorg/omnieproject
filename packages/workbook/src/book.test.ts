import { describe, expect, it } from "vitest";
import { Book, type Cell } from "./book.ts";
import { cellName, readReference } from "./formula.ts";
import { CellError, serialOf, type Value } from "./value.ts";

// The book worked out as Excel does. Invented figures only: the big one is shaped as a contractor's workbook is, type sheets
// feeding a factor, an offer, a budget and an invoicing plan, but its trade, names and numbers are made up.

type Given = Value | { readonly f: string };
type Sheets = Readonly<Record<string, Readonly<Record<string, Given>>>>;

/** A book from its cells by name, every formula ("=…") worked out. */
function bookOf(sheets: Sheets): Book {
  const book = new Book();
  for (const name of Object.keys(sheets)) book.addSheet(name);
  for (const [i, cells] of Object.values(sheets).entries())
    for (const [at, given] of Object.entries(cells)) {
      const { row, column } = readReference(at).from;
      const formula = typeof given === "string" && given.startsWith("=") ? given.slice(1) : null;
      book.load(i, row, column, formula === null ? { value: given as Value } : { formula, value: null });
    }
  book.link();
  book.recalculate();
  return book;
}
const cellOf = (book: Book, at: string): Cell => {
  const cut = at.lastIndexOf("!");
  const sheet = cut < 0 ? 0 : (book.sheetNamed(at.slice(0, cut)) ?? -1);
  const { row, column } = readReference(at.slice(cut + 1)).from;
  const cell = book.cell(sheet, row, column);
  if (!cell) throw new Error(`no cell ${at}`);
  return cell;
};
const answerOf = (book: Book, at: string): Value => cellOf(book, at).value;
const set = (book: Book, at: string, value: Value | string) => {
  const c = cellOf(book, at);
  return book.set(c.sheet, c.row, c.column, typeof value === "string" && value.startsWith("=") ? { formula: value.slice(1) } : { value });
};
/** One formula, with cells beside it to read. */
const worked = (formula: string, cells: Readonly<Record<string, Given>> = {}): Value =>
  answerOf(bookOf({ Ark: { ...cells, Z99: `=${formula}` } }), "Z99");
const error = (code: string) => CellError.of(code);

describe("one formula", () => {
  it.each<[string, Value]>([
    ["1+2*3", 7],
    ["-2^2", 4],
    ["2^3^2", 64],
    ["10-3-2", 5],
    ["50%*8", 4],
    ["0.1+0.2=0.3", true],
    ["0.3-0.1-0.2", 0],
    ['"a"&1.5', "a1,5"],
    ['"A"="a"', true],
    ['2<"a"', true],
    ["1/0", error("#DIV/0!")],
    ['1+"x"', error("#VALUE!")],
    ['"1.250,50"*2', 2501],
    ["ROUND(1.005,2)", 1.01],
    ["ROUND(-2.5,0)", -3],
    ["ROUNDUP(48055.4,0)", 48056],
    ["ROUNDDOWN(-1.99,1)", -1.9],
    ["ROUND(1234.5,-2)", 1200],
    ["MOD(-3,2)", 1],
    ["INT(-1.5)", -2],
    ["SUM({1,2;3,4})", 10],
    ['IF(FALSE,"a")', false],
    ['IF(1,,"b")', 0],
    ["IFERROR(1/0,7)", 7],
    ["IFS(1=2,1,2=2,5)", 5],
    ["IFS(1=2,1)", error("#N/A")],
    ['SWITCH(3,1,"a",3,"c","d")', "c"],
    ['CHOOSE(2,"a","b")', "b"],
    ["AND(TRUE,1,0)", false],
    ["OR(FALSE,0,3)", true],
    ['LEFT("Terrasse",3)&RIGHT("Terrasse",2)&MID("Terrasse",4,2)', "Tersera"],
    ['TRIM("  to   ord ")', "to ord"],
    ['SUBSTITUTE("a-b-c","-","+",2)', "a-b+c"],
    ['SEARCH("BR?DDER","Terrassebrædder")', 9],
    ['FIND("b","abab",3)', 4],
    ['TEXT(1234.5,"#,##0.00")', "1.234,50"],
    ['TEXT(1234.5,"#.##0,00")', "1.234,50"],
    ['TEXT(7,"000")', "007"],
    ["DATE(2026,2,31)", serialOf(2026, 2, 3)],
    ["EDATE(DATE(2026,1,31),1)", serialOf(2026, 1, 28)],
    ["EOMONTH(DATE(2028,1,5),1)", serialOf(2028, 1, 29)],
    ["ISOWEEKNUM(DATE(2027,1,1))", 53],
    ["ISOWEEKNUM(DATE(2026,12,22))", 52],
    ["WEEKDAY(DATE(2026,12,22),2)", 2],
    ["NETWORKDAYS(DATE(2026,12,21),DATE(2027,1,3))", 10],
    ["WORKDAY(DATE(2026,12,18),1)", serialOf(2026, 11, 21)],
    ['DATEDIF(DATE(2026,1,31),DATE(2026,3,1),"m")', 1],
    ["MIN()", 0],
    ["NA()", error("#N/A")],
  ])("%s", (formula, expected) => {
    expect(worked(formula)).toEqual(expected);
  });

  it("works out a loan as Excel does", () => {
    expect(worked("PMT(0.05/12,60,100000)")).toBeCloseTo(-1887.12336, 4);
    expect(worked("NPV(0.1,-100,60,60)")).toBeCloseTo(3.7566, 3);
    expect(worked("IRR(A1:A3)", { A1: -100, A2: 60, A3: 60 })).toBeCloseTo(0.130662, 5);
  });
});

describe("cells read in a formula", () => {
  const list = { A1: "Stål", B1: 100, A2: "Træ", B2: 50, A3: "stål", B3: 25, A4: "Glas", B4: null, A5: "Stålwire", B5: 5 };
  it.each<[string, Value]>([
    ['SUMIF(A1:A5,"Stål",B1:B5)', 125],
    ['SUMIF(A1:A5,"stål*",B1)', 130],
    ['SUMIF(B1:B5,">=50")', 150],
    ['SUMIFS(B1:B5,A1:A5,"<>Træ",B1:B5,"<100")', 30],
    ['COUNTIF(A1:A5,"<>Stål")', 3],
    ['COUNTIF(B:B,"")', 1_048_572],
    ['SUM(COUNTIFS(A1:A5,{"Træ","Glas"}))', 2],
    ["COUNT(A1:B5)", 4],
    ["COUNTA(A1:B5)", 9],
    ["COUNTBLANK(B1:B5)", 1],
    ["AVERAGE(B1:B5)", 45],
    ["SUMPRODUCT(B1:B3,B1:B3)", 13_125],
    ['SUMPRODUCT((A1:A5="Stål")*B1:B5)', 125],
    ['VLOOKUP("træ",A1:B5,2,FALSE)', 50],
    ['VLOOKUP("Tegl",A1:B5,2,FALSE)', error("#N/A")],
    ['INDEX(B1:B5,MATCH("Glas",A1:A5,0))', 0],
    ['XLOOKUP("Tegl",A1:A5,B1:B5,"ingen")', "ingen"],
    ["LARGE(B1:B5,2)", 50],
    ["SUM(A:B)", 180],
    ["SUM(OFFSET(B1,1,0,2,1))", 75],
    ['SUM(INDIRECT("B1:B2"))', 150],
    ["B4+1", 1],
    ['B4=""', true],
    ["ISBLANK(B4)", true],
  ])("%s", (formula, expected) => {
    expect(worked(formula, list)).toEqual(expected);
  });

  it("takes the cell on its own row where an area stands for one value", () => {
    const book = bookOf({ Ark: { A1: 1, A2: 2, A3: 3, B2: "=A1:A3*10", C9: "=A1:A3*10" } });
    expect(answerOf(book, "B2")).toBe(20);
    expect(answerOf(book, "C9")).toEqual(error("#VALUE!"));
  });

  it("rounds, cuts and dates each value of an area where an array is asked for", () => {
    const cells = { A1: 10.005, A2: 20.004, A3: "Stål", B1: 50, B2: 25, C1: serialOf(2026, 0, 5), C2: serialOf(2026, 1, 9) };
    expect(worked("SUMPRODUCT(ROUND(A1:A2*B1:B2/100,2))", cells)).toBe(10);
    expect(worked("SUMPRODUCT(ROUND(A1:A2,0)*(MONTH(C1:C2)=2))", cells)).toBe(20);
    expect(worked("SUMPRODUCT(MOD(B1:B2,20))", cells)).toBe(15);
    expect(worked("SUMPRODUCT(ROUND(A1:A3,0))", cells)).toEqual(error("#VALUE!"));
    const book = bookOf({ Ark: { A1: 1.4, A2: 2.6, B2: "=ROUND(A1:A2,0)", C2: "=ABS(A1:A2)", C9: "=ROUND(A1:A2,0)" } });
    expect([answerOf(book, "B2"), answerOf(book, "C2"), answerOf(book, "C9")]).toEqual([3, 2.6, error("#VALUE!")]);
  });

  it("never works out EDATE and its kin from an area's first cell: #VALUE! as in Excel, each value where they are values", () => {
    const cells = { C1: serialOf(2026, 0, 31), C2: serialOf(2026, 1, 9), D1: 1 };
    for (const f of ["EDATE(C1:C2,1)", "EOMONTH(C1:C2,0)", "WEEKNUM(C1:C2)", "NETWORKDAYS(C1:C2,C2)", "WORKDAY(C1:C2,1)"])
      expect([f, worked(f, cells)]).toEqual([f, error("#VALUE!")]);
    expect(worked("EDATE(C1:C1,D1)", cells)).toBe(serialOf(2026, 1, 28));
    expect(worked("SUMPRODUCT((EOMONTH(C1:C2+0,0)=DATE(2026,2,28))*1)", cells)).toBe(1);
    expect(worked("NETWORKDAYS(C1,C2,C1:C2)", cells)).toBe(5);
  });

  it("lets an error through, and says where a formula goes round in a ring", () => {
    const book = bookOf({ Ark: { A1: "=1/0", A2: "=SUM(A1,5)", A3: '=IFERROR(A2,"–")', B1: "=B2", B2: "=B1" } });
    expect([answerOf(book, "A2"), answerOf(book, "A3")]).toEqual([error("#DIV/0!"), "–"]);
    expect(answerOf(book, "B1")).toEqual(error("#REF!"));
  });

  it("puts many cells in at once, and comes to what one after another does", () => {
    const sheets = { Ark: { A1: 1, A2: 2, B1: "=A1*10", B2: "=A2*10+B1", C1: "=SUM(B1:B2)", D1: "=C1+1" } };
    const [one, all] = [bookOf(sheets), bookOf(sheets)];
    const puts = [
      { sheet: 0, row: 0, column: 0, content: { value: 5 } },
      { sheet: 0, row: 1, column: 1, content: { formula: "A1+C9" }, style: 0 },
      { sheet: 0, row: 8, column: 2, content: { value: 7 } },
    ];
    for (const p of puts) one.set(p.sheet, p.row, p.column, p.content);
    const changed = all.setAll(puts).map((c) => [cellName(c.cell.row, c.cell.column), c.before, c.cell.value]);
    for (const at of ["B1", "B2", "C1", "D1"]) expect(answerOf(all, at)).toEqual(answerOf(one, at));
    expect([answerOf(all, "B2"), answerOf(all, "D1")]).toEqual([12, 63]);
    expect(changed.sort()).toEqual([
      ["A1", 1, 5],
      ["B1", 10, 50],
      ["B2", 30, 12],
      ["C1", 40, 62],
      ["C9", null, 7],
      ["D1", 41, 63],
    ]);
  });

  it("adds a subtotal's own rows, and neither other subtotals nor rows a filter hid", () => {
    const book = bookOf({ Ark: { A1: 10, A2: 20, A3: "=SUBTOTAL(9,A1:A2)", A4: 5, A5: "=SUBTOTAL(9,A1:A4)" } });
    expect([answerOf(book, "A3"), answerOf(book, "A5")]).toEqual([30, 35]);
    book.hideRows(0, [1], true);
    book.recalculate();
    expect([answerOf(book, "A3"), answerOf(book, "A5")]).toEqual([10, 15]);
  });

  it("reads tables by their columns", () => {
    const book = new Book();
    book.addSheet("Ark");
    const rows: Given[][] = [
      ["Vare", "Antal", "Pris [kr.]"],
      ["A", 2, 10],
      ["B", 3, 100],
    ];
    rows.forEach((row, r) => {
      for (const [c, v] of row.entries()) book.load(0, r, c, { value: v as Value });
    });
    book.defineTable("Varer", {
      sheet: 0,
      fromRow: 0,
      toRow: 2,
      fromColumn: 0,
      toColumn: 3,
      headRows: 1,
      totalRows: 0,
      columns: ["Vare", "Antal", "Pris [kr.]", "I alt"],
    });
    book.load(0, 1, 3, { formula: "Varer[@Antal]*Varer[[#This Row],[Pris '[kr.']]]", value: null });
    book.load(0, 2, 3, { formula: "[@Antal]*[@[Pris '[kr.']]]", value: null });
    book.load(0, 5, 0, { formula: "SUM(Varer[I alt])", value: null });
    book.load(0, 6, 0, { formula: "COUNTA(Varer[[#Headers],[Vare]:[Antal]])", value: null });
    book.link();
    book.recalculate();
    expect([answerOf(book, "D2"), answerOf(book, "D3"), answerOf(book, "A6"), answerOf(book, "A7")]).toEqual([20, 300, 320, 2]);
  });
});

/** A whole job in one workbook, as contractors build them. */
const JOB: Sheets = {
  Tilbud: {
    A1: "Tilbuds nummer: 017-2026",
    A5: "Type A",
    D5: "='Type A'!B2",
    E5: "=IF(D5=0,0,Gearing!D5/D5)",
    G5: "=E5*D5",
    A6: "Type B",
    D6: "='Type B'!B2",
    E6: "=IF(D6=0,0,Gearing!D6/D6)",
    G6: "=E6*D6",
    A9: "I alt ekskl. moms",
    F9: "=F11*0.8",
    A11: "I alt inkl. moms",
    F11: "=SUM(G5:G8)",
  },
  Gearing: {
    C2: "GEARING",
    D2: 1.6,
    B5: "='Type A'!A1",
    C5: "='Type A'!G9*$D$2",
    D5: "=C5*1.25",
    B6: "='Type B'!A1",
    C6: "='Type B'!G9*$D$2",
    D6: "=C6*1.25",
    B9: "Timer",
    C9: "=SUM('Type A:Type C'!L2)",
  },
  "Type A": {
    A1: '="Type A "&C2*1000&" mm"',
    B2: 2,
    C2: 1.5,
    L2: "=SUMPRODUCT(C5:C6,E5:E6)*B2",
    C5: 8,
    E5: 2,
    C6: 4,
    E6: 1,
    G9: "=(L2*400+3000)",
  },
  "Type B": { A1: "Type B", B2: 0, L2: "=SUMPRODUCT(C5:C6,E5:E6)*B2", C5: 8, E5: 2, G9: "=L2*400" },
  "Type C": { A1: "Type C", B2: 1, L2: 3 },
  Rater: {
    A1: '=TRIM(SUBSTITUTE(Tilbud!$A$1,"Tilbuds nummer:",""))',
    B3: 0.3,
    C3: "=Tilbud!$F$9*B3",
    B4: 0.7,
    C4: "=Tilbud!$F$9*B4",
    C5: "=ROUND(SUM(C3:C4)-Tilbud!F9,2)",
  },
};

describe("a job across sheets", () => {
  it("works out every sheet from the others", () => {
    const book = bookOf(JOB);
    // Type A: (8×2 + 4×1) × 2 = 40 hours; 40 × 400 + 3000 = 19.000; × 1,6 = 30.400 ekskl. moms.
    expect(answerOf(book, "Type A!L2")).toBe(40);
    expect(answerOf(book, "Tilbud!F9")).toBe(30_400);
    expect([answerOf(book, "Rater!C3"), answerOf(book, "Rater!C4"), answerOf(book, "Rater!C5")]).toEqual([9120, 21_280, 0]);
    expect(answerOf(book, "Rater!A1")).toBe("017-2026");
    expect(answerOf(book, "Gearing!B5")).toBe("Type A 1500 mm");
    expect(answerOf(book, "Gearing!C9")).toBe(43);
  });

  it("follows one change everywhere it goes, says what moved and from what, and goes back", () => {
    const book = bookOf(JOB);
    const moved = set(book, "Gearing!D2", 1.7);
    expect(answerOf(book, "Tilbud!F9")).toBe(32_300);
    const names = moved.map((m) => `${book.sheet(m.cell.sheet).name}!${cellName(m.cell.row, m.cell.column)}`);
    expect(names.sort()).toEqual(
      ["Gearing!D2", "Gearing!C5", "Gearing!D5", "Tilbud!E5", "Tilbud!G5", "Tilbud!F11", "Tilbud!F9", "Rater!C3", "Rater!C4"].sort(),
    );
    expect(moved.find((m) => m.cell === cellOf(book, "Tilbud!F9"))?.before).toBe(30_400);
    set(book, "Gearing!D2", 1.6);
    expect(answerOf(book, "Tilbud!F9")).toBe(30_400);
  });

  it("knows what a cell rests on and what rests on it", () => {
    const book = bookOf(JOB);
    const name = (c: Cell) => `${book.sheet(c.sheet).name}!${cellName(c.row, c.column)}`;
    expect(book.users(cellOf(book, "Tilbud!F9")).map(name).sort()).toEqual(["Rater!C3", "Rater!C4", "Rater!C5"]);
    expect(book.sources(cellOf(book, "Gearing!C9")).map((a) => [book.sheet(a.sheet).name, a.rows * a.columns])).toEqual([
      ["Type A", 1],
      ["Type B", 1],
      ["Type C", 1],
    ]);
    // Its hours, their total, its cost, and on through the factor and the offer to the three instalment cells.
    expect(book.reached([cellOf(book, "Type A!C5")]).size).toBe(12);
  });

  it("takes a new formula in, and lets go of what the old one read", () => {
    const book = bookOf(JOB);
    set(book, "Rater!C3", "=Gearing!D2*100");
    expect(answerOf(book, "Rater!C3")).toBe(160);
    expect(book.users(cellOf(book, "Tilbud!F9"))).toHaveLength(2);
    expect(set(book, "Rater!B3", 0.5)).toHaveLength(1);
  });

  it("gives the same answers after a hundred changes as worked out afresh", () => {
    const book = bookOf(JOB);
    const places = ["Gearing!D2", "Type A!B2", "Type A!C5", "Type B!B2", "Type B!C5", "Type C!L2", "Rater!B3"];
    let seed = 7;
    const next = (below: number) => {
      seed = (seed * 48_271) % 2_147_483_647;
      return seed % below;
    };
    for (let i = 0; i < 100; i++) set(book, places[next(places.length)] ?? "Gearing!D2", next(50) / 10);
    const after = [...book.formulas()].map((c) => c.value);
    book.recalculate();
    expect([...book.formulas()].map((c) => c.value)).toEqual(after);
  });
});

describe("a formula Omnie can't work out", () => {
  const book = () => {
    const b = new Book();
    b.addSheet("Ark");
    b.load(0, 0, 0, { value: 2 });
    b.load(0, 1, 0, { formula: "BESSELJ(A1,1)", value: 0.5767 });
    b.load(0, 2, 0, { formula: "A2*10", value: 5.767 });
    b.link();
    return b;
  };
  it("keeps Excel's answer, says what stopped it, and is used as it stands", () => {
    const b = book();
    b.recalculate();
    expect([answerOf(b, "A2"), cellOf(b, "A2").unreadable]).toEqual([0.5767, "BESSELJ"]);
    expect(answerOf(b, "A3")).toBeCloseTo(5.767, 12);
  });
  it("goes back with Excel's answer, and new it is #NAME?, not what stood there", () => {
    const b = book();
    b.set(0, 1, 0, { value: 9 });
    b.set(0, 1, 0, { formula: "BESSELJ(A1,1)", stands: 0.5767 });
    expect(answerOf(b, "A2")).toBe(0.5767);
    b.set(0, 1, 0, { value: 9 });
    b.set(0, 1, 0, { formula: "BESSELJ(A1,1)" });
    expect(String(answerOf(b, "A2"))).toBe("#NAME?");
  });
  it.each([
    ["Findes!A1", "sheet Findes"],
    ["Navn+1", "name Navn"],
    ["SUM(A1", ") missing"],
    ["A1 A2", "sign A2"],
  ])("%s says why", (formula, why) => {
    const b = book();
    b.set(0, 9, 0, { formula });
    expect(cellOf(b, "A10").unreadable).toBe(why);
  });
});

it("says today by the clock it is given", () => {
  const book = bookOf({ Ark: { A1: "=TODAY()", A2: "=A1+14" } });
  book.now = serialOf(2026, 11, 22) + 0.5;
  book.recalculate();
  expect(answerOf(book, "A2")).toBe(serialOf(2027, 0, 5));
});
