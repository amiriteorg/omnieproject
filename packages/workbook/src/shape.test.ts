import { beforeAll, describe, expect, it } from "vitest";
import type { Cell } from "./book.ts";
import { WorkbookFile } from "./file.ts";
import { readReference } from "./formula.ts";
import { Package } from "./package.ts";
import type { Shape } from "./shape.ts";
import { platformCompression } from "./streams.ts";

// A small job with all that can stand on a sheet, built by hand as Excel writes it. Its numbers are invented.

const MAIN = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"';
const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const links = (all: readonly (readonly [string, string, string])[]) =>
  `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${all
    .map(([id, type, target]) => `<Relationship Id="${id}" Type="${REL}/${type}" Target="${target}"/>`)
    .join("")}</Relationships>`;
const words = (at: string, text: string, s = 0) => `<c r="${at}"${s ? ` s="${s}"` : ""} t="inlineStr"><is><t>${text}</t></is></c>`;
const line = (r: number, name: string, count: number, price: number) =>
  `<row r="${r}"${r === 5 ? ' ht="30" customHeight="1"' : ""}>${words(`A${r}`, name)}<c r="B${r}" s="1"><v>${count}</v></c><c r="C${r}" s="1"><v>${price}</v></c>${
    r === 3 ? '<c r="D3" s="2"><f t="shared" ref="D3:D6" si="0">B3*C3*Gearing</f>' : `<c r="D${r}" s="2"><f t="shared" si="0"/>`
  }<v>${count * price * 2}</v></c></row>`;

const PARTS: Readonly<Record<string, string>> = {
  "[Content_Types].xml": `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/x-sheet"/><Override PartName="/xl/charts/chart1.xml" ContentType="application/x-chart"/><Override PartName="/xl/drawings/drawing1.xml" ContentType="application/x-drawing"/><Override PartName="/xl/tables/table1.xml" ContentType="application/x-table"/></Types>`,
  "_rels/.rels": links([["rId1", "officeDocument", "xl/workbook.xml"]]),
  "xl/workbook.xml": `<workbook ${MAIN} xmlns:r="${REL}"><bookViews><workbookView activeTab="1"/></bookViews><sheets><sheet name="Type A" sheetId="1" r:id="rId1"/><sheet name="Type B" sheetId="2" r:id="rId2"/><sheet name="Samlet" sheetId="5" r:id="rId3"/></sheets><definedNames><definedName name="Gearing">'Type A'!$F$1</definedName><definedName name="_xlnm.Print_Area" localSheetId="0">'Type A'!$A$1:$D$8</definedName><definedName name="_xlnm.Print_Titles" localSheetId="0">'Type A'!$A:$A,'Type A'!$1:$2</definedName></definedNames></workbook>`,
  "xl/_rels/workbook.xml.rels": links([
    ["rId1", "worksheet", "worksheets/sheet1.xml"],
    ["rId2", "worksheet", "worksheets/sheet2.xml"],
    ["rId3", "worksheet", "worksheets/sheet3.xml"],
    ["rId4", "styles", "styles.xml"],
  ]),
  "xl/styles.xml": `<styleSheet ${MAIN}><fonts count="2"><font><sz val="11"/></font><font><b/><sz val="11"/></font></fonts><fills count="1"><fill><patternFill patternType="none"/></fill></fills><cellXfs count="4"><xf numFmtId="0" fontId="0" fillId="0"/><xf numFmtId="1" fontId="0" fillId="0"/><xf numFmtId="4" fontId="0" fillId="0"/><xf numFmtId="4" fontId="1" fillId="0"/></cellXfs></styleSheet>`,
  "xl/worksheets/sheet1.xml":
    `<worksheet ${MAIN} xmlns:r="${REL}" xmlns:x14="x14" xmlns:xm="xm"><dimension ref="A1:H9"/><sheetViews><sheetView tabSelected="1" workbookViewId="0"><pane xSplit="1" ySplit="2" topLeftCell="B3" activePane="bottomRight" state="frozen"/><selection pane="bottomRight" activeCell="B5" sqref="B5:C5"/></sheetView></sheetViews><cols><col min="1" max="1" width="30" customWidth="1"/><col min="2" max="4" width="12" customWidth="1"/></cols><sheetData>` +
    `<row r="1">${words("A1", "Type A")}<c r="F1"><v>2</v></c></row><row r="2">${words("A2", "Post", 3)}${words("B2", "Antal", 3)}${words("C2", "Pris", 3)}${words("D2", "Beløb", 3)}</row>` +
    line(3, "Stål", 2, 100) +
    line(4, "Glas", 3, 50) +
    line(5, "Træ", 4, 25) +
    line(6, "Skruer", 10, 1) +
    `<row r="7">${words("A7", "I alt", 3)}<c r="B7" s="3"><f>SUM(B3:B6)</f><v>19</v></c><c r="D7" s="3"><f>SUM(D3:D6)</f><v>920</v></c></row>` +
    `<row r="9"><c r="A9"><f>'Type A'!D7*2</f><v>1840</v></c><c r="G9"><f t="array" ref="G9:H9">B3:C3</f><v>2</v></c><c r="H9"><v>100</v></c></row></sheetData>` +
    `<autoFilter ref="A2:D6"><filterColumn colId="3"/></autoFilter><mergeCells count="2"><mergeCell ref="A1:D1"/><mergeCell ref="E3:E4"/></mergeCells>` +
    `<conditionalFormatting sqref="D3:D6"><cfRule type="expression" dxfId="0" priority="1"><formula>$B3&gt;5</formula></cfRule></conditionalFormatting>` +
    `<dataValidations count="1"><dataValidation type="list" sqref="A3"><formula1>$F$1:$F$2</formula1></dataValidation></dataValidations>` +
    `<hyperlinks><hyperlink ref="A4" location="'Type B'!A1"/></hyperlinks><rowBreaks count="1" manualBreakCount="1"><brk id="5" max="16383" man="1"/></rowBreaks>` +
    `<drawing r:id="rId1"/><legacyDrawing r:id="rId2"/><tableParts count="1"><tablePart r:id="rId4"/></tableParts><extLst><ext><x14:sparklineGroups><x14:sparklineGroup><x14:sparklines><x14:sparkline><xm:f>'Type A'!B3:B6</xm:f><xm:sqref>E7</xm:sqref></x14:sparkline></x14:sparklines></x14:sparklineGroup></x14:sparklineGroups></ext></extLst></worksheet>`,
  "xl/worksheets/_rels/sheet1.xml.rels": links([
    ["rId1", "drawing", "../drawings/drawing1.xml"],
    ["rId2", "vmlDrawing", "../drawings/vmlDrawing1.vml"],
    ["rId3", "comments", "../comments1.xml"],
    ["rId4", "table", "../tables/table1.xml"],
  ]),
  "xl/comments1.xml": `<comments ${MAIN}><commentList><comment ref="C4" authorId="0"><text><t>Husk rabat</t></text></comment></commentList></comments>`,
  "xl/drawings/vmlDrawing1.vml": `<xml><v:shape id="a"><x:ClientData ObjectType="Note"><x:Anchor>3, 15, 3, 2, 5, 31, 7, 4</x:Anchor><x:Row>3</x:Row><x:Column>2</x:Column></x:ClientData></v:shape></xml>`,
  "xl/drawings/drawing1.xml": `<xdr:wsDr><xdr:twoCellAnchor><xdr:from><xdr:col>5</xdr:col><xdr:colOff>10</xdr:colOff><xdr:row>4</xdr:row><xdr:rowOff>20</xdr:rowOff></xdr:from><xdr:to><xdr:col>7</xdr:col><xdr:colOff>10</xdr:colOff><xdr:row>8</xdr:row><xdr:rowOff>20</xdr:rowOff></xdr:to></xdr:twoCellAnchor></xdr:wsDr>`,
  "xl/drawings/_rels/drawing1.xml.rels": links([["rId1", "chart", "../charts/chart1.xml"]]),
  "xl/charts/chart1.xml": `<c:chart><c:cat><c:f>'Type A'!$A$3:$A$6</c:f></c:cat><c:val><c:f>'Type A'!$D$3:$D$6</c:f></c:val></c:chart>`,
  // A table to the right of the job, on rows of its own.
  "xl/tables/table1.xml": `<table ${MAIN} id="1" name="Timer" displayName="Timer" ref="J1:K4"><autoFilter ref="J1:K4"/><tableColumns count="2"><tableColumn id="1" name="Navn"/><tableColumn id="2" name="Antal"/></tableColumns></table>`,
  "xl/worksheets/sheet2.xml": `<worksheet ${MAIN}><sheetData><row r="1"><c r="A1"><f>VLOOKUP("Glas",'Type A'!$A$3:$D$6,4,FALSE)</f><v>300</v></c><c r="B1"><f>BESSELJ('Type A'!D7,1)</f><v>0.5</v></c><c r="D7"><v>80</v></c></row></sheetData></worksheet>`,
  "xl/worksheets/sheet3.xml": `<worksheet ${MAIN}><sheetData><row r="1"><c r="A1"><f>SUM('Type A:Type B'!D7)</f><v>1000</v></c><c r="B1"><f>'Type A'!C4+1</f><v>999</v></c></row></sheetData></worksheet>`,
};

const EMPTY = Uint8Array.from([0x50, 0x4b, 5, 6, ...new Array(18).fill(0)]);
const open = async (bytes: Uint8Array) => WorkbookFile.open(bytes, platformCompression);
let bytes: Uint8Array;
let file: WorkbookFile;
beforeAll(async () => {
  bytes = await Package.open(EMPTY, platformCompression).with(
    // Row 1's D7 is out of its row on purpose nowhere: written in its own.
    new Map(
      Object.entries(PARTS).map(([n, x]) => [
        n,
        n.endsWith("sheet2.xml") ? x.replace('<c r="D7"><v>80</v></c></row>', '</row><row r="7"><c r="D7"><v>80</v></c></row>') : x,
      ]),
    ),
  );
});
const [A, B, S] = [0, 1, 2];
const at = (f: WorkbookFile, sheet: number, name: string) => {
  const { row, column } = readReference(name).from;
  return f.book.cell(sheet, row, column);
};
const formula = (f: WorkbookFile, sheet: number, name: string) => at(f, sheet, name)?.formula ?? null;
const value = (f: WorkbookFile, sheet: number, name: string) => at(f, sheet, name)?.value ?? null;
const does = async (op: Shape) => {
  const now = await file.shaped(op);
  const pack = Package.open(await now.file.save(), platformCompression);
  return { ...now, part: (name: string) => pack.text(name), names: pack.names() };
};
const start = async () => {
  file = await open(bytes);
  const proof = file.prove();
  expect([proof.formulas, proof.differ.length, proof.unread.length]).toEqual([12, 1, 1]);
};
const rows = (atRow: number, count = 1, kind: "insert" | "remove" = "insert"): Shape => ({
  kind,
  sheet: A,
  axis: "row",
  at: atRow - 1,
  count,
});
const columns = (atColumn: number, count = 1, kind: "insert" | "remove" = "insert"): Shape => ({
  kind,
  sheet: A,
  axis: "column",
  at: atColumn,
  count,
});

describe("a row put in", () => {
  it("knows where one formula answers for several cells, and where a cell is a link", async () => {
    const [sheet] = (await open(bytes)).sheets;
    expect(sheet?.arrays).toEqual([{ fromRow: 8, toRow: 8, fromColumn: 6, toColumn: 7 }]);
    expect(sheet?.links).toEqual([{ fromRow: 3, toRow: 3, fromColumn: 0, toColumn: 0 }]);
  });

  it("moves every formula that reads past it, in every sheet, and every answer stays", async () => {
    await start();
    const { file: now } = await does(rows(5));
    expect(["D4", "D6", "D7", "B8", "D8", "A10"].map((n) => formula(now, A, n))).toEqual([
      "B4*C4*Gearing",
      "B6*C6*Gearing",
      "B7*C7*Gearing",
      "SUM(B3:B7)",
      "SUM(D3:D7)",
      "'Type A'!D8*2",
    ]);
    expect([value(now, A, "D8"), value(now, A, "A10"), value(now, B, "A1")]).toEqual([920, 1840, 300]);
    expect(formula(now, B, "A1")).toBe("VLOOKUP(\"Glas\",'Type A'!$A$3:$D$7,4,FALSE)");
    // The run of sheets reads D7 on each of them, whatever stands there: as Excel has it.
    expect(formula(now, S, "A1")).toBe("SUM('Type A:Type B'!D7)");
    // The one before is as it was.
    expect([formula(file, A, "D7"), file.book.sheet(A).used.row]).toEqual(["SUM(D3:D6)", 8]);
  });

  it("goes on with the row above: its looks, its height, and the formula its column has", async () => {
    await start();
    const { file: now } = await does(rows(6, 2));
    expect(["D6", "D7", "D8"].map((n) => formula(now, A, n))).toEqual(["B6*C6*Gearing", "B7*C7*Gearing", "B8*C8*Gearing"]);
    expect([at(now, A, "B6")?.style, at(now, A, "D7")?.style, value(now, A, "D7"), value(now, A, "B6")]).toEqual([1, 2, 0, null]);
    expect([now.sheets[A]?.heights.get(5), now.sheets[A]?.heights.get(6), now.sheets[A]?.heights.get(7)]).toEqual([30, 30, undefined]);
  });

  it("is in the sum where it is put in right above it, and wherever else the list is read", async () => {
    await start();
    const { file: now, part } = await does(rows(7));
    now.book.set(A, 6, 1, { value: 5 });
    now.book.set(A, 6, 2, { value: 10 });
    expect([formula(now, A, "D8"), value(now, A, "D8"), value(now, A, "B8")]).toEqual(["SUM(D3:D7)", 1020, 24]);
    expect(formula(now, B, "A1")).toContain("$A$3:$D$7");
    expect(await part("xl/charts/chart1.xml")).toContain("'Type A'!$D$3:$D$7");
    const sheet = await part("xl/worksheets/sheet1.xml");
    expect(sheet).toContain('<autoFilter ref="A2:D7">');
    expect(sheet).toMatch(/conditionalFormatting sqref="D3:D7"/);
    // A figure's look, not the sum's.
    expect(at(now, A, "D7")?.style).toBe(2);
  });

  it("isn't given a formula that fetches another line of a list: that would count it twice", async () => {
    await start();
    for (let r = 2; r < 6; r += 1) file.book.set(B, r, 0, { formula: `'Type A'!A${r + 1}` });
    const { file: now } = await does({ kind: "insert", sheet: B, axis: "row", at: 4, count: 1 });
    expect(["A4", "A5", "A6"].map((n) => formula(now, B, n))).toEqual(["'Type A'!A4", null, "'Type A'!A5"]);
  });

  it("is given a formula that looks something up only once there is something to look up", async () => {
    await start();
    for (let r = 2; r < 6; r += 1) file.book.set(A, r, 4, { formula: `VLOOKUP(A${r + 1},$A$3:$B$6,2,FALSE)*D${r + 1}` });
    file.book.set(A, 6, 4, { formula: "SUM(E3:E6)" });
    const sum = value(file, A, "E7");
    const { file: now, waiting } = await does(rows(5));
    expect([formula(now, A, "D5"), formula(now, A, "E5"), value(now, A, "E8")]).toEqual(["B5*C5*Gearing", null, sum]);
    now.book.set(A, 4, 0, { value: "Fragt" });
    now.book.set(A, 4, 1, { value: 3 });
    expect(now.follow(waiting)).toEqual([]);
    expect([formula(now, A, "E5"), value(now, A, "E5"), value(now, A, "E8")]).toEqual(["VLOOKUP(A5,$A$3:$B$7,2,FALSE)*D5", 0, sum]);
  });

  it("tells which formulas give something else for it", async () => {
    await start();
    // The run of sheets reads D7, which is another cell on this one now.
    expect((await does(rows(5))).moved.map((c) => [c.sheet, c.formula])).toEqual([[S, "SUM('Type A:Type B'!D7)"]]);
    expect((await does(rows(9))).moved).toEqual([]);
    expect((await does(rows(4, 1, "remove"))).moved.map((c) => c.formula)).toContain("'Type A'!#REF!+1");
  });

  it("takes after the first line where it is put in under the head", async () => {
    await start();
    const { file: now } = await does(rows(3));
    expect([at(now, A, "B3")?.style, formula(now, A, "D3"), formula(now, A, "D8")]).toEqual([1, null, "SUM(D4:D7)"]);
  });

  it("moves all that stands by a cell: names, print, rules, lists, comments, pictures, charts, what stays in sight", async () => {
    await start();
    const { file: now, part } = await does(rows(2, 2));
    const [sheet, workbook] = [await part("xl/worksheets/sheet1.xml"), await part("xl/workbook.xml")];
    expect(workbook).toContain("'Type A'!$A$1:$D$10</definedName>");
    expect(workbook).toContain("'Type A'!$A:$A,'Type A'!$1:$4</definedName>");
    expect(workbook).toContain("<definedName name=\"Gearing\">'Type A'!$F$1<");
    for (const said of [
      'ySplit="4"',
      'topLeftCell="B5"',
      '<mergeCells count="2"><mergeCell ref="A1:D1"/><mergeCell ref="E5:E6"/>',
      "<formula>$B5&gt;5</formula>",
      '<brk id="7"',
      "<xm:f>'Type A'!B5:B8</xm:f><xm:sqref>E9</xm:sqref>",
    ])
      expect(sheet).toContain(said);
    expect(sheet).toMatch(/dataValidation sqref="A5"|sqref="A5"/);
    expect(sheet).toMatch(/hyperlink ref="A6"/);
    expect(now.sheets[A]?.frozen).toEqual({ rows: 4, columns: 1 });
    expect(now.sheets[A]?.notes.get("C6")).toBe("Husk rabat");
    expect(await part("xl/drawings/vmlDrawing1.vml")).toContain("<x:Anchor>3, 15, 5, 2, 5, 31, 9, 4</x:Anchor><x:Row>5</x:Row>");
    expect(await part("xl/drawings/drawing1.xml")).toMatch(/<xdr:row>6<.*<xdr:row>10</);
    // The table beside it gets the rows too, as it lies across them.
    expect(await part("xl/tables/table1.xml")).toContain('ref="J1:K6"');
  });

  it("keeps what was changed before it, and Excel's answer where Omnie has another", async () => {
    await start();
    file.book.set(A, 2, 1, { value: 7 });
    file.book.set(A, 11, 0, { value: "Nyt" });
    const { file: now } = await does(rows(4));
    expect([value(now, A, "B3"), value(now, A, "D3"), value(now, A, "A13"), value(now, A, "D8")]).toEqual([7, 1400, "Nyt", 1920]);
    expect([value(now, S, "B1"), now.book.stoodFor(at(now, S, "B1") as Cell)?.omnie]).toEqual([999, 51]);
    // What Omnie can't work out reads a sum that is another now.
    expect(at(now, B, "B1")?.outdated).toBe(true);
  });

  it("isn't out of date where what it reads has only moved", async () => {
    await start();
    const { file: now } = await does(rows(4));
    expect([formula(now, B, "B1"), at(now, B, "B1")?.outdated]).toEqual(["BESSELJ('Type A'!D8,1)", false]);
    now.book.set(A, 2, 1, { value: 8 });
    expect(at(now, B, "B1")?.outdated).toBe(true);
  });

  it("refuses to cut a table's head from it", async () => {
    await start();
    await expect(does(rows(1, 1, "remove"))).rejects.toMatchObject({ problem: "table", what: "Timer" });
    expect(value(file, A, "D7")).toBe(920);
  });
});

describe("a row taken out", () => {
  it("closes every range over it, and says #REF! only where its own cell was read", async () => {
    await start();
    const { file: now, part } = await does(rows(4, 1, "remove"));
    expect([formula(now, A, "D4"), formula(now, A, "D6"), value(now, A, "D6")]).toEqual(["B4*C4*Gearing", "SUM(D3:D5)", 620]);
    expect([formula(now, S, "B1"), value(now, S, "B1")]).toEqual(["'Type A'!#REF!+1", expect.objectContaining({ code: "#REF!" })]);
    const sheet = await part("xl/worksheets/sheet1.xml");
    // The link and the merged pair of cells stood on it; so did the comment.
    expect(sheet).not.toContain("hyperlink");
    expect(sheet).toContain('<mergeCells count="1"><mergeCell ref="A1:D1"/></mergeCells>');
    expect(await part("xl/comments1.xml")).not.toContain("Husk");
    expect(await part("xl/drawings/vmlDrawing1.vml")).not.toContain("v:shape");
  });

  it("asks a rule as the next row has it where its first is gone", async () => {
    await start();
    const { part } = await does(rows(3, 1, "remove"));
    const sheet = await part("xl/worksheets/sheet1.xml");
    expect(sheet).toMatch(/conditionalFormatting sqref="D3:D5"/);
    expect(sheet).toContain("<formula>$B3&gt;5</formula>");
    // The list to choose from stood on that row alone.
    expect(sheet).not.toContain("dataValidation");
  });

  it("goes on with a running balance over the gap", async () => {
    await start();
    for (let r = 2; r < 6; r += 1) file.book.set(A, r, 6, { formula: `G${r}+D${r + 1}` });
    const before = value(file, A, "G6");
    const { file: now } = await does(rows(5, 1, "remove"));
    expect([formula(now, A, "G5"), value(now, A, "G5")]).toEqual(["G4+D5", (before as number) - 200]);
    const { file: more } = await does(rows(5));
    expect(["G5", "G6"].map((n) => formula(more, A, n))).toEqual(["G4+D5", "G5+D6"]);
  });
});

describe("columns", () => {
  it("are put in, with the width and looks of the one before", async () => {
    await start();
    const { file: now, part } = await does(columns(3));
    expect([formula(now, A, "E3"), formula(now, A, "E7"), value(now, A, "E7")]).toEqual(["B3*C3*Gearing", "SUM(E3:E6)", 920]);
    expect([now.sheets[A]?.widths.get(3), now.sheets[A]?.widths.get(4), at(now, A, "D4")?.style]).toEqual([12, 12, 1]);
    expect(formula(now, B, "A1")).toContain("$A$3:$E$6");
    const sheet = await part("xl/worksheets/sheet1.xml");
    expect(sheet).toContain('<filterColumn colId="4"/>');
    expect(sheet).toContain('<mergeCell ref="A1:E1"/><mergeCell ref="F3:F4"/>');
    expect(await part("xl/tables/table1.xml")).toContain('ref="K1:L4"');
    expect(await part("xl/workbook.xml")).toContain("'Type A'!$G$1<");
    expect(await part("xl/drawings/drawing1.xml")).toMatch(/<xdr:col>6<.*<xdr:col>8</);
  });

  it("are taken out, and what stays in sight with them", async () => {
    await start();
    const { file: now, part } = await does(columns(0, 1, "remove"));
    expect([formula(now, A, "C3"), value(now, A, "C6"), now.sheets[A]?.frozen]).toEqual(["A3*B3*Gearing", 20, { rows: 2, columns: 0 }]);
    const sheet = await part("xl/worksheets/sheet1.xml");
    expect(sheet).toContain("<formula>$A3&gt;5</formula>");
    expect(sheet).toContain('<cols><col min="1" max="3"');
    // What is printed on every page was that column and the head's rows.
    expect(await part("xl/workbook.xml")).not.toContain("Print_Titles");
  });

  it("aren't put in the middle of a table or a formula that fills several cells", async () => {
    await start();
    await expect(does(columns(10))).rejects.toMatchObject({ problem: "table" });
    await expect(does(columns(7))).rejects.toMatchObject({ problem: "array", what: "G9:H9" });
    await expect(does({ kind: "insert", sheet: A, axis: "column", at: 0, count: 16_380 })).rejects.toMatchObject({ problem: "room" });
  });
});

describe("whole sheets", () => {
  it("a new one, last or between", async () => {
    await start();
    const { file: now, part } = await does({ kind: "add-sheet", name: "Noter & andet", at: 1 });
    expect(now.sheets.map((s) => s.name)).toEqual(["Type A", "Noter & andet", "Type B", "Samlet"]);
    // The one between two in a run of them is in the run.
    now.book.set(1, 6, 3, { value: 1 });
    expect(value(now, 3, "A1")).toBe(1001);
    expect(now.active).toBe(2);
    expect(await part("xl/workbook.xml")).toContain('sheetId="6"');
  });

  it("another name follows into every formula, chart and name", async () => {
    await start();
    const { file: now, part } = await does({ kind: "rename-sheet", sheet: A, name: "Bo's altan" });
    expect([formula(now, A, "A9"), formula(now, S, "A1"), value(now, S, "A1")]).toEqual([
      "'Bo''s altan'!D7*2",
      "SUM('Bo''s altan:Type B'!D7)",
      1000,
    ]);
    expect(await part("xl/charts/chart1.xml")).toContain("'Bo''s altan'!$D$3:$D$6");
    expect(await part("xl/workbook.xml")).toContain("'Bo''s altan'!$F$1");
    expect([value(now, A, "D7"), at(now, A, "D3")?.unreadable]).toEqual([920, null]);
  });

  it("a copy has its own cells, chart, comments and table", async () => {
    await start();
    const { file: now, part, names } = await does({ kind: "copy-sheet", sheet: A, name: "Type C" });
    expect(now.sheets.map((s) => s.name)).toEqual(["Type A", "Type C", "Type B", "Samlet"]);
    expect([formula(now, 1, "A9"), value(now, 1, "A9"), now.sheets[1]?.notes.get("C4")]).toEqual(["'Type C'!D7*2", 1840, "Husk rabat"]);
    // Between Type A and Type B: in what they are summed to.
    expect(value(now, 3, "A1")).toBe(1920);
    expect(await part("xl/charts/chart2.xml")).toContain("'Type C'!$D$3:$D$6");
    expect(await part("xl/tables/table2.xml")).toMatch(/id="2".*displayName="Timer_2"|displayName="Timer_2".*id="2"/);
    expect(names.filter((n) => /worksheets\/_rels/.test(n))).toHaveLength(2);
    const workbook = await part("xl/workbook.xml");
    expect(workbook).toContain("'Type C'!$A$1:$D$8");
    expect(await part("[Content_Types].xml")).toContain("/xl/charts/chart2.xml");
  });

  it("a copy of the last in a run of sheets is in the run", async () => {
    await start();
    const { file: now, moved } = await does({ kind: "copy-sheet", sheet: B, name: "Type C" });
    expect([formula(now, 3, "A1"), value(now, 3, "A1")]).toEqual(["SUM('Type A:Type C'!D7)", 1080]);
    expect(moved.map((c) => c.sheet)).toEqual([3]);
  });

  it("one taken out leaves #REF! where it was read, and a run of sheets closes over it", async () => {
    await start();
    const { file: now, part, names } = await does({ kind: "remove-sheet", sheet: B });
    expect([now.sheets.map((s) => s.name), formula(now, 1, "A1"), value(now, 1, "A1")]).toEqual([
      ["Type A", "Samlet"],
      "SUM('Type A'!D7)",
      920,
    ]);
    expect(names).not.toContain("xl/worksheets/sheet2.xml");
    expect(await part("xl/_rels/workbook.xml.rels")).not.toContain("sheet2");
    const { file: other } = await does({ kind: "remove-sheet", sheet: A });
    expect(formula(other, 0, "A1")).toBe("VLOOKUP(\"Glas\",'Type A'!#REF!,4,FALSE)");
  });

  it("moved, it keeps its print area", async () => {
    await start();
    const { file: now, part } = await does({ kind: "move-sheet", sheet: A, to: 2 });
    expect(now.sheets.map((s) => s.name)).toEqual(["Type B", "Samlet", "Type A"]);
    expect(await part("xl/workbook.xml")).toMatch(/localSheetId="2"/);
    expect(value(now, 2, "D7")).toBe(920);
  });

  it("a name Excel can't have, or another sheet's, is refused; so is taking out the last", async () => {
    await start();
    for (const name of ["", "A/B", "type b", "x".repeat(32), "'a"])
      await expect(does({ kind: "rename-sheet", sheet: A, name })).rejects.toMatchObject({ problem: "name" });
    const { file: two } = await file.shaped({ kind: "remove-sheet", sheet: 2 });
    const { file: one } = await two.shaped({ kind: "remove-sheet", sheet: 1 });
    await expect(one.shaped({ kind: "remove-sheet", sheet: 0 })).rejects.toMatchObject({ problem: "last" });
  });
});

it("opens again as it stands, also where an answer is another", async () => {
  await start();
  for (const op of [rows(5), rows(4, 1, "remove"), { kind: "remove-sheet", sheet: B } satisfies Shape]) {
    const { file: now } = await file.shaped(op);
    const again = await open(now.bytes);
    const proof = again.prove();
    expect([proof.differ.map((d) => d.cell.formula), proof.unread.length]).toEqual([
      op.kind === "remove" ? [] : ["'Type A'!C4+1"],
      op.kind === "remove-sheet" ? 0 : 1,
    ]);
    expect(value(again, again.sheets.length - 1, "A1")).toEqual(value(now, now.sheets.length - 1, "A1"));
    expect(await open(await now.save())).toBeDefined();
  }
});

it("comes back as it was: rows put in and taken out again", async () => {
  await start();
  const said = (f: WorkbookFile) =>
    f.sheets.map((_, i) =>
      [...f.book.cells(i)]
        .filter((c) => c.value !== null)
        .map((c) => [c.row, c.column, c.formula, String(c.value)])
        .sort(),
    );
  const { file: more } = await file.shaped(rows(5, 3));
  const { file: again } = await more.shaped(rows(5, 3, "remove"));
  expect(said(again)[0]).toEqual(said(file)[0]);
});
