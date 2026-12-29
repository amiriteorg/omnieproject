import { describe, expect, it } from "vitest";
import { type Block, type Cell, type MarkName, makeWorkbook, platformCompression, WorkbookFile } from "./index.ts";
import { Package } from "./package.ts";

// Marks put on a sheet's figures and taken off again, as Excel's own rules. Invented figures only.

const SHEET = "xl/worksheets/sheet1.xml";
const column = (from: number, to: number, c = 1): Block => ({ fromRow: from, toRow: to, fromColumn: c, toColumn: c });

async function made(more: (sheet: string) => string = (x) => x, styles: (xml: string) => string = (x) => x): Promise<WorkbookFile> {
  const cells = Object.fromEntries(
    [120, 80, 200, 40, 200].flatMap((v, i) => [
      [`A${i + 1}`, [`Post ${i + 1}`]],
      [`B${i + 1}`, [v]],
      [`C${i + 1}`, [v - 100]],
    ]),
  ) as Record<string, [string | number]>;
  const bytes = await makeWorkbook([{ name: "Ark1", cells }], platformCompression);
  const pack = Package.open(bytes, platformCompression);
  return WorkbookFile.open(
    await pack.with(
      new Map([
        [SHEET, more(await pack.text(SHEET))],
        ["xl/styles.xml", styles(await pack.text("xl/styles.xml"))],
      ]),
    ),
    platformCompression,
  );
}
const put = async (file: WorkbookFile, on: readonly Block[], mark: MarkName | null, below = false) =>
  (await file.shaped({ kind: "mark", sheet: 0, on, mark, below })).file;
const textOf = async (file: WorkbookFile, part = SHEET) => Package.open(await file.save(), platformCompression).text(part);
const given = (file: WorkbookFile, row: number, c = 1) => file.given(file.book.cell(0, row, c) as Cell);

describe("a mark on a column of figures", () => {
  it("draws a bar from zero, so a figure twice another has twice its bar, and says so to Excel too", async () => {
    const file = await put(await made(), [column(0, 4)], "bars");
    expect([0, 1, 2, 3].map((r) => given(file, r).bar?.share)).toEqual([0.6, 0.4, 1, 0.2]);
    expect(await textOf(file)).toContain('<dataBar><cfvo type="num" val="0"/><cfvo type="max"/>');
    expect(file.marks(0, [column(0, 4)])).toEqual(["bars"]);
  });

  it("shades from white, and turns at zero where some are below it", async () => {
    const file = await put(await made(), [column(0, 4, 2)], "shades", true);
    // 20, -20, 100, -60, 100
    expect(given(file, 2, 2).change.fill).toBe("#8fb0ee");
    expect(given(file, 3, 2).change.fill).toBe("#f0a48f");
    const plain = await put(await made(), [column(0, 4)], "shades");
    expect([3, 2].map((r) => given(plain, r).change.fill)).toEqual(["#ffffff", "#8fb0ee"]);
  });

  it("lights the high green, or the low", async () => {
    const high = await put(await made(), [column(0, 4)], "high-good");
    expect([2, 0, 3].map((r) => given(high, r).icon?.nth)).toEqual([2, 1, 0]);
    const low = await put(high, [column(0, 4)], "low-good");
    expect([2, 0, 3].map((r) => given(low, r).icon?.nth)).toEqual([0, 1, 2]);
    // One in the other's place, not one over the other.
    expect(low.marks(0, [column(0, 4)])).toEqual(["low-good"]);
  });

  it("picks out the largest, the smallest, the same twice and what is below zero, one beside another", async () => {
    let file = await put(await made(), [column(0, 4, 2)], "below-zero");
    file = await put(file, [column(0, 4, 2)], "bars", true);
    file = await put(file, [column(0, 4)], "same");
    expect([0, 1, 3].map((r) => given(file, r, 2).change.color)).toEqual([undefined, "#c42f1a", "#c42f1a"]);
    expect(given(file, 2, 2).bar?.share).toBe(1);
    expect([1, 2, 4].map((r) => given(file, r).change.fill)).toEqual([undefined, "#fbdcd5", "#fbdcd5"]);
    file = await put(file, [column(0, 4)], "largest");
    file = await put(file, [column(0, 4)], "smallest");
    expect(new Set(file.marks(0, [column(0, 4)]))).toEqual(new Set(["same", "largest", "smallest"]));
    expect(given(file, 0).change.fill).toBe("#d9e4f7");
  });

  it("comes off these cells alone, and a rule's question goes along to its new first cell", async () => {
    const rule =
      '<conditionalFormatting sqref="B1:C5"><cfRule type="expression" dxfId="0" priority="1"><formula>$B1&gt;100</formula></cfRule></conditionalFormatting>';
    const look = '<dxfs count="1"><dxf><font><color rgb="FF0000FF"/></font></dxf></dxfs>';
    const file = await made(
      (x) => x.replace("</sheetData>", `</sheetData>${rule}`),
      (x) => x.replace("</styleSheet>", `${look}</styleSheet>`),
    );
    const off = await put(file, [column(0, 1)], null);
    expect([0, 2, 3].map((r) => given(off, r).change.color)).toEqual([undefined, "#0000ff", undefined]);
    expect([0, 2, 3].map((r) => given(off, r, 2).change.color)).toEqual(["#0000ff", "#0000ff", undefined]);
    const none = await put(off, [{ fromRow: 0, toRow: 9, fromColumn: 0, toColumn: 5 }], null);
    expect(await textOf(none)).not.toContain("conditionalFormatting");
  });

  it("stands where Excel wants it, once, with the looks it needs counted", async () => {
    const more =
      '<mergeCells count="1"><mergeCell ref="E1:F1"/></mergeCells><pageMargins left="1" right="1" top="1" bottom="1" header="1" footer="1"/>';
    let file = await made((x) => x.replace(/<pageMargins[^>]*\/>/, "").replace("</sheetData>", `</sheetData>${more}`));
    file = await put(file, [column(0, 4)], "largest");
    file = await put(file, [column(0, 4)], "smallest");
    file = await put(file, [column(0, 4)], "largest");
    const xml = await textOf(file);
    expect(xml).toMatch(/<\/mergeCells><conditionalFormatting[\s\S]*<\/conditionalFormatting><pageMargins/);
    expect([...xml.matchAll(/<cfRule/g)]).toHaveLength(2);
    expect([...xml.matchAll(/priority="(\d+)"/g)].map((m) => m[1]).sort()).toEqual(["1", "2"]);
    const styles = await textOf(file, "xl/styles.xml");
    expect(styles).toMatch(/<dxfs count="2">/);
    expect([...styles.matchAll(/<dxf>/g)]).toHaveLength(2);
  });

  it("takes what newer Excel says of the same bar with it", async () => {
    const bar =
      '<conditionalFormatting sqref="B1:B5"><cfRule type="dataBar" priority="1"><dataBar><cfvo type="min"/><cfvo type="max"/><color rgb="FF638EC6"/></dataBar><extLst><ext uri="{B025F937-C7B1-47D3-B67F-A62EFF666E3E}"><x14:id>{A}</x14:id></ext></extLst></cfRule></conditionalFormatting>';
    const newer =
      '<extLst><ext uri="{78C0D931-6437-407d-A8EE-F0AAD7539E65}"><x14:conditionalFormattings><x14:conditionalFormatting xmlns:xm="x"><x14:cfRule type="dataBar" id="{A}"><x14:dataBar gradient="0"><x14:cfvo type="autoMin"/><x14:cfvo type="autoMax"/></x14:dataBar></x14:cfRule><xm:sqref>B1:B5</xm:sqref></x14:conditionalFormatting></x14:conditionalFormattings></ext></extLst>';
    const file = await made((x) => x.replace("</sheetData>", `</sheetData>${bar}`).replace("</worksheet>", `${newer}</worksheet>`));
    expect(given(file, 2).bar?.fades).toBe(false);
    const xml = await textOf(await put(file, [column(0, 4)], "shades"));
    expect(xml).not.toContain("dataBar");
    expect(xml).not.toContain("x14:");
    expect(xml).toContain("colorScale");
  });
});
