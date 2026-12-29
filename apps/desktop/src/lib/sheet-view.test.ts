import { describe, expect, it } from "vitest";
import { cellText, columnName, formulaPieces, inside, leftOut, placeOf, refName, rowParts } from "./sheet-view.ts";

describe("the sheet view", () => {
  it("names columns as the sheet does", () => {
    expect([0, 1, 25, 26, 27, 51, 52, 99, 701, 702].map(columnName)).toEqual(["A", "B", "Z", "AA", "AB", "AZ", "BA", "CV", "ZZ", "AAA"]);
  });

  it("formats a number in the language's way and keeps every digit", () => {
    expect(cellText("da", { n: "1234.5" })).toEqual({ kind: "number", text: "1.234,5" });
    expect(cellText("en", { n: "1234.5" })).toEqual({ kind: "number", text: "1,234.5" });
    expect(cellText("da", { n: "-0.125" })).toEqual({ kind: "number", text: "−0,125" });
    expect(cellText("en", { n: "12345678901234567890.0123456789" })).toEqual({
      kind: "number",
      text: "12,345,678,901,234,567,890.0123456789",
    });
    expect(cellText("da", { n: "46012" })).toEqual({ kind: "number", text: "46.012" });
  });

  it("shows any other number text as it is, and the other kinds as what they are", () => {
    expect(cellText("da", { n: "1e5" })).toEqual({ kind: "number", text: "1e5" });
    expect(cellText("da", "Altan")).toEqual({ kind: "text", text: "Altan" });
    expect(cellText("da", true)).toEqual({ kind: "bool", value: true });
    expect(cellText("da", { e: "#REF!" })).toEqual({ kind: "error", text: "#REF!" });
    expect(cellText("da", null)).toEqual({ kind: "empty" });
  });

  it("says what was left out", () => {
    const sheet = { index: 0, date1904: false, rows: [["a", null]], formulas: [], formulasLeftOut: false, totalRows: 1, totalColumns: 2 };
    expect(leftOut(sheet)).toEqual({ rows: null, columns: null });
    expect(leftOut({ ...sheet, totalRows: 5000, totalColumns: 130 })).toEqual({ rows: 5000, columns: 130 });
  });
});

describe("a formula's references", () => {
  const refs = (f: string) => formulaPieces(f).flatMap((p) => (p.ref ? [p.ref] : []));
  it("finds cells and ranges, on this sheet and on others", () => {
    expect(refs("SUM(B2:B9)-$C$1")).toEqual([
      { sheet: null, from: { r: 1, c: 1 }, to: { r: 8, c: 1 } },
      { sheet: null, from: { r: 0, c: 2 }, to: { r: 0, c: 2 } },
    ]);
    expect(refs("'Budget PROJEKT'!D4+Ark2!AA10+'Kunde''s'!A1")).toEqual([
      { sheet: "Budget PROJEKT", from: { r: 3, c: 3 }, to: { r: 3, c: 3 } },
      { sheet: "Ark2", from: { r: 9, c: 26 }, to: { r: 9, c: 26 } },
      { sheet: "Kunde's", from: { r: 0, c: 0 }, to: { r: 0, c: 0 } },
    ]);
    expect(refs("SUM(D9:B2)")).toEqual([{ sheet: null, from: { r: 1, c: 1 }, to: { r: 8, c: 3 } }]);
  });

  it("never takes text, functions or names for a reference, and keeps every character", () => {
    expect(refs('"B2"&LOG10(A1)&Moms_2026&TEXT(A1,"DD-MM")')).toEqual([
      { sheet: null, from: { r: 0, c: 0 }, to: { r: 0, c: 0 } },
      { sheet: null, from: { r: 0, c: 0 }, to: { r: 0, c: 0 } },
    ]);
    const f = 'IF(A1>0,"ja ""B3""",SUM(C1:C3))';
    expect(
      formulaPieces(f)
        .map((p) => p.text)
        .join(""),
    ).toBe(f);
  });

  it("reads and writes cell names", () => {
    expect(placeOf("$AB$12")).toEqual({ r: 11, c: 27 });
    expect(placeOf("A0")).toBeNull();
    expect(refName({ r: 11, c: 27 })).toBe("AB12");
    expect(inside({ sheet: null, from: { r: 1, c: 1 }, to: { r: 3, c: 1 } }, { r: 2, c: 1 })).toBe(true);
  });
});

describe("rowParts", () => {
  const n = (value: string) => ({ n: value });
  it("finds the title, the heads, the parts and the totals of a sheet that says nothing of how it looks", () => {
    expect(
      rowParts([
        ["036 Strandvejen 12", null, null],
        [null, null, null],
        ["Nr.", "Post", "Budget"],
        [null, "Entreprisesum", n("1840000")],
        [null, "Indtægter i alt", n("1840000")],
        [null, null, null],
        [null, "Altaner", null],
        ["2", "Stål", n("275120")],
        [null, "Noter", null],
      ]),
    ).toEqual(["title", "line", "head", "line", "total", "line", "part", "line", "line"]);
  });
  it("finds heads over a part's name, and leaves a sheet of words alone", () => {
    expect(
      rowParts([
        ["Post", "Beløb"],
        ["Altaner", null],
        ["Stål", n("1")],
      ]),
    ).toEqual(["head", "part", "line"]);
    expect(
      rowParts([
        ["Navn", "By"],
        ["Ida", "Odense"],
        ["Bo", "Aarhus"],
      ]),
    ).toEqual(["line", "line", "line"]);
  });
});
