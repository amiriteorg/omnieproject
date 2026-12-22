import { describe, expect, it } from "vitest";
import { WorkbookFile } from "./file.ts";
import { makeWorkbook } from "./make.ts";
import { platformCompression } from "./streams.ts";
import { Styles } from "./styles.ts";

const MAIN = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"';
const THEME =
  '<a:theme><a:themeElements><a:clrScheme name="x"><a:dk1><a:sysClr val="windowText" lastClr="000000"/></a:dk1><a:lt1><a:sysClr val="window" lastClr="FFFFFF"/></a:lt1><a:dk2><a:srgbClr val="44546A"/></a:dk2><a:lt2><a:srgbClr val="E7E6E6"/></a:lt2><a:accent1><a:srgbClr val="4472C4"/></a:accent1></a:clrScheme></a:themeElements></a:theme>';
const SHEET = `<styleSheet ${MAIN}><fonts count="2"><font><sz val="11"/><color theme="1"/><name val="Calibri"/><family val="2"/><scheme val="minor"/></font><font><b/><u/><strike val="0"/><sz val="9"/><color indexed="10"/><name val="Arial"/></font></fonts><fills count="4"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor theme="4" tint="0.79998168889431442"/><bgColor indexed="64"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor theme="0"/></patternFill></fill></fills><borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border><left/><right/><top style="thin"><color auto="1"/></top><bottom style="double"><color rgb="FF112233"/></bottom><diagonal/></border></borders><cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="9" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1"><alignment horizontal="right" vertical="top"/><protection locked="0"/></xf><xf numFmtId="0" fontId="0" fillId="3" borderId="0" xfId="0"/></cellXfs></styleSheet>`;

describe("a file's looks", () => {
  it("are read whole: the theme's colours with their tint, lines, fonts", () => {
    const { looks } = new Styles(SHEET, THEME);
    expect(looks[0]).toMatchObject({ font: "Calibri", size: 11, color: null, fill: null, edges: {}, down: "bottom" });
    expect(looks[1]).toMatchObject({
      format: "0%",
      bold: true,
      underline: true,
      struck: false,
      font: "Arial",
      color: "#ff0000",
      fill: "#dae3f3",
      across: "right",
      down: "top",
      edges: { top: { weight: "thin", color: null }, bottom: { weight: "double", color: "#112233" } },
    });
    // White behind is no colour.
    expect(looks[2]).toMatchObject({ fill: null, filled: false });
  });

  it("are changed into a new one, which keeps what wasn't changed", () => {
    const styles = new Styles(SHEET, THEME);
    const n = styles.restyle(1, {
      bold: false,
      fill: "#fff8dc",
      format: "#,##0.00",
      edges: { top: null, left: { weight: "thick", color: null } },
    });
    expect(n).toBe(3);
    // Read back from what is written.
    const again = new Styles(styles.written(), THEME);
    expect(again.looks[3]).toEqual(styles.looks[3]);
    expect(again.looks[3]).toMatchObject({
      bold: false,
      underline: true,
      color: "#ff0000",
      fill: "#fff8dc",
      format: "#,##0.00",
      across: "right",
      edges: { left: { weight: "thick" }, bottom: { weight: "double" } },
    });
    expect(again.looks.slice(0, 3)).toEqual(styles.looks.slice(0, 3));
    expect(styles.written()).toContain('<protection locked="0"/>');
  });

  it("are used again where there is one just so", () => {
    const styles = new Styles(SHEET, THEME);
    expect(styles.restyle(0, {})).toBe(0);
    expect(styles.restyle(0, { bold: true })).toBe(3);
    expect(styles.restyle(0, { bold: true })).toBe(3);
    expect(styles.restyle(3, { bold: false })).toBe(0);
    expect(styles.restyle(3, { italic: true })).toBe(4);
    expect(styles.restyle(0, { bold: true, italic: true })).toBe(4);
  });
});

it("a cell given another look is saved with it, what it holds as it was", async () => {
  const made = await makeWorkbook(
    [{ name: "Ark1", cells: { A1: ["Pris"], B1: [100, "amount"], C1: [{ formula: "B1*2" }] } }],
    platformCompression,
  );
  const file = await WorkbookFile.open(made, platformCompression);
  const cell = (column: number, f = file) => f.book.cell(0, 0, column);
  for (const c of [0, 2, 5]) {
    const at = cell(c);
    const style = file.restyled(at?.style ?? 0, { bold: true, fill: "#ddeeff" });
    file.book.dress(0, 0, c, style);
  }
  expect([cell(0), cell(2)].map((c) => c && file.changed(c))).toEqual([false, false]);
  const again = await WorkbookFile.open(await file.save(), platformCompression);
  expect([0, 2, 5].map((c) => again.look(cell(c, again)).fill)).toEqual(["#ddeeff", "#ddeeff", "#ddeeff"]);
  expect(again.look(cell(1, again)).fill).toBeNull();
  expect([cell(0, again)?.value, cell(2, again)?.formula, cell(2, again)?.value]).toEqual(["Pris", "B1*2", 200]);
  expect(again.prove()).toMatchObject({ formulas: 1, same: 1 });
});
