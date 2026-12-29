import { describe, expect, it } from "vitest";
import { type Cell, colorOf, makeWorkbook, platformCompression, WorkbookFile } from "./index.ts";
import { Package } from "./package.ts";

// Looks that hang on what a cell holds. Invented figures only.

/** A sheet of a column of shares, a column of amounts and one of words, with these rules on it. */
async function withRules(rules: string, dxfs: string): Promise<WorkbookFile> {
  const cells = {
    A1: [0.95],
    A2: [0.525],
    A3: [1],
    B1: [-89800],
    B2: [81332],
    B3: [0],
    C1: ["Venter"],
    C2: ["Betalt"],
    C3: ["Venter"],
    D1: [null],
  } as const;
  const bytes = await makeWorkbook([{ name: "Ark1", cells }], platformCompression);
  const pack = Package.open(bytes, platformCompression);
  const sheet = (await pack.text("xl/worksheets/sheet1.xml")).replace("</sheetData>", `</sheetData>${rules}`);
  const styles = (await pack.text("xl/styles.xml")).replace("</styleSheet>", `<dxfs>${dxfs}</dxfs></styleSheet>`);
  const parts = new Map([
    ["xl/worksheets/sheet1.xml", sheet],
    ["xl/styles.xml", styles],
  ]);
  return WorkbookFile.open(await pack.with(parts), platformCompression);
}
const at = (file: WorkbookFile, row: number, column: number) => file.given(file.book.cell(0, row, column) as Cell);
const rule = (on: string, inside: string) => `<conditionalFormatting sqref="${on}">${inside}</conditionalFormatting>`;
const RED = '<dxf><font><color rgb="FFC42F1A"/></font></dxf>';
const FILLED = '<dxf><font><b/></font><fill><patternFill><bgColor rgb="FFFFF2CC"/></patternFill></fill></dxf>';

describe("a sheet's own rules for how a cell looks", () => {
  it("writes a figure below zero as the rule says, and follows the figure when it changes", async () => {
    const file = await withRules(
      rule("B1:B3", '<cfRule type="cellIs" dxfId="0" priority="1" operator="lessThan"><formula>0</formula></cfRule>'),
      RED,
    );
    expect([0, 1, 2].map((r) => at(file, r, 1).change)).toEqual([{ color: "#c42f1a" }, {}, {}]);
    file.book.set(0, 1, 1, { value: -1 });
    file.moved();
    expect(at(file, 1, 1).change).toEqual({ color: "#c42f1a" });
  });

  it("draws a bar as long as the share, in one colour where the file says so", async () => {
    const bar = (id: string) =>
      `<cfRule type="dataBar" priority="1"><dataBar><cfvo type="num" val="0"/><cfvo type="num" val="1"/><color rgb="FFDCDCD6"/></dataBar><extLst><ext><x14:id>${id}</x14:id></ext></extLst></cfRule>`;
    const newer =
      '<extLst><ext><x14:conditionalFormattings><x14:conditionalFormatting><x14:cfRule type="dataBar" id="{A}"><x14:dataBar gradient="0"><x14:cfvo type="num"/></x14:dataBar></x14:cfRule></x14:conditionalFormatting></x14:conditionalFormattings></ext></extLst>';
    const file = await withRules(rule("A1:A3", bar("{A}")) + newer, "");
    expect(at(file, 1, 0).bar).toEqual({ share: 0.525, color: "#dcdcd6", fades: false });
    expect(at(file, 2, 0).bar?.share).toBe(1);
    const older = await withRules(rule("A1:A3", bar("{B}")), "");
    expect(at(older, 0, 0).bar?.fades).toBe(true);
  });

  it("asks a rule's own formula for each cell it is on, moved along with it", async () => {
    const file = await withRules(
      rule("A1:C3", '<cfRule type="expression" dxfId="0" priority="2"><formula>$C1="Venter"</formula></cfRule>') +
        rule(
          "C1:C3",
          '<cfRule type="containsText" dxfId="1" priority="1" operator="containsText" text="Bet"><formula>NOT(ISERROR(SEARCH("Bet",C1)))</formula></cfRule>',
        ),
      FILLED + RED,
    );
    expect([0, 1, 2].map((r) => at(file, r, 0).change.fill)).toEqual(["#fff2cc", undefined, "#fff2cc"]);
    expect(at(file, 1, 2).change).toEqual({ color: "#c42f1a" });
  });

  it("shades from the lowest to the highest, and picks out the top, the same and what lies above the middle", async () => {
    const scale =
      '<cfRule type="colorScale" priority="1"><colorScale><cfvo type="min"/><cfvo type="max"/><color rgb="FFFFFFFF"/><color rgb="FF000000"/></colorScale></cfRule>';
    const file = await withRules(
      rule("A1:A3", scale) +
        rule("B1:B3", '<cfRule type="top10" dxfId="0" priority="2" rank="1"/>') +
        rule("C1:C3", '<cfRule type="duplicateValues" dxfId="0" priority="3"/>'),
      RED,
    );
    expect([1, 2].map((r) => at(file, r, 0).change.fill)).toEqual(["#ffffff", "#000000"]);
    expect([0, 1, 2].map((r) => at(file, r, 1).change.color)).toEqual([undefined, "#c42f1a", undefined]);
    expect([0, 1, 2].map((r) => at(file, r, 2).change.color)).toEqual(["#c42f1a", undefined, "#c42f1a"]);
  });

  it("draws the sign of the step a figure reaches, turned round where the file says so", async () => {
    const steps = '<cfvo type="percent" val="0"/><cfvo type="percent" val="33"/><cfvo type="num" val="1" gte="0"/>';
    const file = await withRules(
      rule("A1:A3", `<cfRule type="iconSet" priority="1"><iconSet>${steps}</iconSet></cfRule>`) +
        rule(
          "B1:B3",
          `<cfRule type="iconSet" priority="2"><iconSet iconSet="3Arrows" reverse="1" showValue="0">${steps}</iconSet></cfRule>`,
        ),
      "",
    );
    // 1 is as large as the last step, not over it.
    expect([0, 1, 2].map((r) => at(file, r, 0).icon)).toEqual([
      { set: "3TrafficLights1", nth: 1, of: 3, alone: false },
      { set: "3TrafficLights1", nth: 0, of: 3, alone: false },
      { set: "3TrafficLights1", nth: 1, of: 3, alone: false },
    ]);
    expect([0, 1].map((r) => at(file, r, 1).icon)).toEqual([
      { set: "3Arrows", nth: 2, of: 3, alone: true },
      { set: "3Arrows", nth: 0, of: 3, alone: true },
    ]);
  });

  it("leaves a kind it doesn't know, and a formula it can't read, out of it", async () => {
    const file = await withRules(
      rule("A1:A3", '<cfRule type="noget-nyt" priority="1"><noget/></cfRule>') +
        rule("B1:B3", '<cfRule type="expression" dxfId="0" priority="2"><formula>NOGET.UKENDT(B1)</formula></cfRule>'),
      RED,
    );
    expect(at(file, 0, 0)).toEqual({ change: {}, bar: null, icon: null });
    expect(at(file, 0, 1)).toEqual({ change: {}, bar: null, icon: null });
  });

  it("knows the colour a number's format writes it in", () => {
    expect(colorOf(-5, "#,##0;[Red]-#,##0")).toBe("#c42f1a");
    expect(colorOf(5, "#,##0;[Red]-#,##0")).toBeNull();
    expect(colorOf("x", "[Red]@")).toBeNull();
  });
});
