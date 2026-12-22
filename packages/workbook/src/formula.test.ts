import { describe, expect, it } from "vitest";
import { isDateFormat, show, showNumber } from "./format.ts";
import { cellName, columnIndex, columnName, copied, parse, pattern, readReference, tokens, UnreadableError } from "./formula.ts";
import { CellError, clean, compare, numberIn, same, serialOf, type Value } from "./value.ts";

describe("reading a formula", () => {
  it("names columns as Excel does, there and back", () => {
    for (const [i, name] of [
      [0, "A"],
      [25, "Z"],
      [26, "AA"],
      [701, "ZZ"],
      [702, "AAA"],
      [16_383, "XFD"],
    ] as const) {
      expect([columnName(i), columnIndex(name)]).toEqual([name, i]);
    }
    expect(cellName(11, 27)).toBe("AB12");
  });

  it.each([
    "SUM('Type A:Type G'!$L$2, B3:C9)*1.25",
    'IF(A1<>"a ""b""",\'Lars\'\' ark\'!A1,#REF!)',
    "_xlfn.IFS(C7=1,4400,C7=2,5500)",
    "Varer[[#This Row],[Pris '[kr.']]]+Ærø!A1",
    "SUM(A:C)-SUM(1:3)",
  ])("keeps every sign of %s", (formula) => {
    expect(
      tokens(formula)
        .map((t) => t.text)
        .join(""),
    ).toBe(formula);
    expect(() => parse(formula)).not.toThrow();
  });

  it.each(["", "1+", "SUM(1", "A1)", "~A1", "Ark!", "Varer[x"])("says it can't read %j", (formula) => {
    expect(() => parse(formula)).toThrow(UnreadableError);
  });

  it("moves what isn't held, and says so where it leaves the sheet", () => {
    expect(copied("A1+$A1+A$1+$A$1+'Type A'!B2:C3", 2, 1)).toBe("B3+$A3+B$1+$A$1+'Type A'!C4:D5");
    expect(copied('SUM(A:B)&"A1"', 5, 1)).toBe('SUM(B:C)&"A1"');
    expect(copied("A1*2", -1, 0)).toBe("#REF!*2");
  });

  it("reads two cells copied from one another alike", () => {
    expect(pattern("B5*C5", 4, 3)).toBe(pattern("b6 * c6", 5, 3));
    expect(pattern("B5*$C$2", 4, 3)).not.toBe(pattern("B6*C2", 5, 3));
  });

  it("reads whole columns and rows", () => {
    expect(readReference("B:$D")).toMatchObject({ whole: "columns", from: { row: 0, column: 1 }, to: { row: 1_048_575, column: 3 } });
    expect(readReference("2:4")).toMatchObject({ whole: "rows", from: { row: 1, column: 0 }, to: { row: 3, column: 16_383 } });
  });
});

describe("text as a number", () => {
  it.each<[string, number | null]>([
    ["1.250,50", 1250.5],
    ["1.250", 1250],
    ["1250.5", 1250.5],
    ["-3,5", -3.5],
    ["−3,5", -3.5],
    ["12 %", 0.12],
    ["kr. 90", 90],
    ["2.400 kr.", 2400],
    ["24-12-2026", serialOf(2026, 11, 24)],
    ["24.12.26", serialOf(2026, 11, 24)],
    ["2026-12-24", serialOf(2026, 11, 24)],
    ["31-02-2026", null],
    ["12 stk", null],
    ["1,2,3", null],
    ["", null],
    ["%", null],
  ])("%j", (text, expected) => {
    expect(numberIn(text)).toBe(expected);
  });
});

describe("comparing", () => {
  it("puts numbers before text before true and false, and an empty cell as the other's empty", () => {
    const ordered: Value[] = [-1, 0, 2, "A", "b", "å", false, true];
    for (const [i, a] of ordered.entries())
      for (const [j, b] of ordered.entries()) expect(Math.sign(compare(a, b)), `${String(a)} ${String(b)}`).toBe(Math.sign(i - j));
    expect([compare(null, 0), compare(null, ""), compare(null, false)]).toEqual([0, 0, 0]);
  });
  it("knows the same answer in its last bits, and a different one", () => {
    expect([same(0.1 + 0.2, 0.3), same(null, ""), same(CellError.of("#N/A"), CellError.of("#N/A"))]).toEqual([true, true, true]);
    expect([same(258_816, 258_816.01), same(0, null), same("a", "A")]).toEqual([false, false, false]);
    expect(clean(0.1 + 0.2)).toBe(0.3);
  });
});

describe("showing a number", () => {
  it.each<[number, string, string]>([
    [1234.5, "General", "1234,5"],
    [0.1 + 0.2, "General", "0,3"],
    [1 / 3, "General", "0,333333333"],
    [1234567.891, "#,##0.00", "1.234.567,89"],
    [1.005, "0.00", "1,01"],
    [-1234.5, "#,##0", "−1.235"],
    [-0.001, "0.00", "0,00"],
    [0.375, "0.0%", "37,5%"],
    [12.5, "0.##", "12,5"],
    [12, "0.##", "12"],
    [1_500_000, "#,##0,", "1.500"],
    [1500, '#,##0" kr."', "1.500 kr."],
    [-5, "0;(0)", "(5)"],
    [0, '0;-0;"–"', "–"],
    [5000, '_ "kr."\\ * #,##0.00_ ;_ "kr."\\ * \\-#,##0.00_ ;_ "kr."\\ * "-"??_ ;_ @_ ', "kr. 5.000,00"],
    [-3428.18, '_ "kr."\\ * #,##0.00_ ;_ "kr."\\ * \\-#,##0.00_ ', "kr. −3.428,18"],
    [150, '[>=100]"mange";0', "mange"],
    [2.5, "# ?/?", "2 1/2"],
    [12345, "0.00E+00", "1,23E+04"],
  ])("%d as %s", (n, format, expected) => {
    expect(showNumber(n, format)).toBe(expected);
  });

  it.each<[string, string]>([
    ["dd-mm-yyyy", "05-03-2026"],
    ["d. mmmm yyyy", "5. marts 2026"],
    ["dddd", "torsdag"],
    ["hh:mm", "13:07"],
    ["d/m/yy h:mm AM/PM", "5/3/26 1:07 PM"],
    ["mm:ss", "07:30"],
  ])("a date as %s", (format, expected) => {
    expect(showNumber(serialOf(2026, 2, 5) + (13 * 3600 + 7 * 60 + 30) / 86_400, format)).toBe(expected);
  });

  it("counts hours past a day, and knows a date's format from a number's", () => {
    expect(showNumber(1.5, "[h]:mm")).toBe("36:00");
    expect(["dd-mm-yyyy", "[h]:mm", "mmm-yy"].every(isDateFormat)).toBe(true);
    expect(["General", "#,##0.00", '0" dage"', "0%", "@"].some(isDateFormat)).toBe(false);
  });

  it("shows text, errors, and true and false", () => {
    expect([show("tekst", '0;0;0;"“"@"”"'), show("tekst"), show(null), show(true), show(CellError.of("#N/A"))]).toEqual([
      "“tekst”",
      "tekst",
      "",
      "SAND",
      "#N/A",
    ]);
  });
});
