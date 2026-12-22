import { describe, expect, it } from "vitest";
import { isExcelFile, packed, readWorkbookAbout, readWorkbookChanges, unpacked, type WorkbookChanges } from "./shared-workbook.ts";

const CHANGES: WorkbookChanges = {
  cells: [
    { s: 0, r: 3, c: 2, v: 12.5, look: 4 },
    { s: 0, r: 4, c: 2, f: "SUM(C1:C4)", look: 4 },
    { s: 1, r: 0, c: 0, e: "#DIV/0!", look: 0 },
    { s: 1, r: 1, c: 0, look: 30 },
    { s: 1, r: 2, c: 0, v: null, look: 0 },
    { s: 1, r: 3, c: 0, v: "to\nlinjer", look: 0 },
  ],
  looks: [{ from: 4, change: { bold: true, fill: "#ffeeaa", edges: { bottom: { weight: "double", color: null }, top: null } } }],
  widths: [[0, 2, 14.5]],
  written: { proof: { formulas: 10, same: 9, doubts: 1 }, outdated: [[0, 7, 7]] },
};
const problems = (body: unknown) => {
  const read = readWorkbookChanges(body);
  return read.ok ? [] : read.problems.map((p) => `${p.path} ${p.problem}`);
};
const withCell = (cell: object) => problems({ cells: [cell], looks: [] });

describe("what is kept beside a shared workbook's file", () => {
  it("is read as it was written", () => {
    expect(readWorkbookChanges(JSON.parse(JSON.stringify(CHANGES)))).toEqual({ ok: true, changes: CHANGES });
    expect(readWorkbookChanges({ cells: [], looks: [] })).toEqual({ ok: true, changes: { cells: [], looks: [] } });
  });

  it("is refused, never dropped, where it holds anything else", () => {
    expect(problems({ ...CHANGES, script: 1 })).toEqual(["script unknown"]);
    expect(problems([])).toEqual([" unknown"]);
    expect(problems({ looks: [] })).toEqual(["cells missing"]);
    const at = { s: 0, r: 0, c: 0, look: 0 };
    for (const cell of [
      { ...at, r: -1 },
      { ...at, c: 16_384 },
      { ...at, look: 1.5 },
      { ...at, f: "" },
      { ...at, f: "A1", v: 1 },
      { ...at, e: "andet" },
      { ...at, v: { a: 1 } },
      { ...at, v: "x".repeat(32_768) },
      { ...at, v: "\u0000" },
      { ...at, more: 1 },
    ])
      expect(withCell(cell), JSON.stringify(cell).slice(0, 80)).toEqual(["cells.0 unknown"]);
    expect(problems({ cells: [at, at], looks: [] })).toEqual(["cells.1 duplicate"]);
  });

  it("takes only a look a cell can have", () => {
    const look = (change: object) => problems({ cells: [], looks: [{ from: 0, change }] });
    expect(look({ color: "#ff0000", across: null, size: 12, format: "#,##0" })).toEqual([]);
    for (const change of [
      { color: "url(x)" },
      { size: 0 },
      { onclick: "x" },
      { edges: { middle: null } },
      { edges: { top: { weight: "x" } } },
    ])
      expect(look(change), JSON.stringify(change)).toEqual(["looks.0 unknown"]);
  });

  it("is said with a name and what it holds", () => {
    const about = { name: "Tilbud Prøvevej 12.xlsx", project: null, sheets: 3, formulas: 40, same: 40 };
    expect(readWorkbookAbout(about)).toEqual({ ok: true, about });
    for (const wrong of [
      { ...about, name: " " },
      { ...about, name: "a\nb" },
      { ...about, project: "" },
      { ...about, sheets: 300 },
      { ...about, x: 1 },
    ])
      expect(readWorkbookAbout(wrong).ok, JSON.stringify(wrong)).toBe(false);
  });
});

describe("a file and what is said of it, in one body", () => {
  const file = new Uint8Array([0x50, 0x4b, 3, 4, 9, 9]);
  it("comes out as it went in", () => {
    expect(unpacked(packed({ name: "Økonomi" }, file))).toEqual({ said: { name: "Økonomi" }, file });
    expect(unpacked(packed({ a: 1 }))).toEqual({ said: { a: 1 }, file: new Uint8Array(0) });
    // Read where it lies in a larger buffer.
    const held = new Uint8Array([7, 7, ...packed({ a: 1 }, file)]);
    expect(unpacked(held.subarray(2))?.file).toEqual(file);
  });
  it("is null where it isn't one", () => {
    expect(unpacked(new Uint8Array(3))).toBeNull();
    expect(unpacked(new Uint8Array([0, 0, 0, 9, 123]))).toBeNull();
    expect(unpacked(new Uint8Array([0, 0, 0, 2, 91, 93]))).toBeNull();
    expect(unpacked(packed({ a: "x".repeat(50) }), 20)).toBeNull();
  });
  it("knows an Excel file from another", () => {
    expect(isExcelFile(file)).toBe(true);
    expect(isExcelFile(new Uint8Array([0x3c, 0x68, 0x74, 0x6d]))).toBe(false);
    expect(isExcelFile(new Uint8Array(0))).toBe(false);
  });
});
