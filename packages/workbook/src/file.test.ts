import { beforeAll, describe, expect, it } from "vitest";
import type { Cell } from "./book.ts";
import { WorkbookFile } from "./file.ts";
import { readReference } from "./formula.ts";
import { FileError, Package } from "./package.ts";
import { platformCompression } from "./streams.ts";
import { CellError, serialOf } from "./value.ts";

// A file built by hand, as Excel writes one, opened, changed and saved. Its job and its numbers are invented.

const MAIN = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"';
const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const OFFICE = "application/vnd.openxmlformats-officedocument.spreadsheetml";
const links = (all: readonly (readonly [string, string, string])[]) =>
  `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${all
    .map(
      ([id, type, target]) =>
        `<Relationship Id="${id}" Type="${REL}/${type}" Target="${target}"${target.startsWith("http") ? ' TargetMode="External"' : ""}/>`,
    )
    .join("")}</Relationships>`;

const PARTS: Readonly<Record<string, string>> = {
  "[Content_Types].xml": `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Override PartName="/xl/workbook.xml" ContentType="${OFFICE}.sheet.main+xml"/><Override PartName="/xl/calcChain.xml" ContentType="${OFFICE}.calcChain+xml"/></Types>`,
  "_rels/.rels": links([["rId1", "officeDocument", "xl/workbook.xml"]]),
  "xl/workbook.xml": `<workbook ${MAIN} xmlns:r="${REL}"><bookViews><workbookView activeTab="1"/></bookViews><sheets><sheet name="Skjult" sheetId="3" state="hidden" r:id="rId3"/><sheet name="Tilbud &amp; pris" sheetId="1" r:id="rId1"/><sheet name="Budget" sheetId="2" r:id="rId2"/></sheets><definedNames><definedName name="Gearing">'Tilbud &amp; pris'!$B$1</definedName><definedName name="_xlnm.Print_Area" localSheetId="1">'Tilbud &amp; pris'!$A$1:$C$9</definedName></definedNames><calcPr calcId="191029"/></workbook>`,
  "xl/_rels/workbook.xml.rels": links([
    ["rId1", "worksheet", "worksheets/sheet1.xml"],
    ["rId2", "worksheet", "/xl/worksheets/sheet2.xml"],
    ["rId3", "worksheet", "worksheets/sheet3.xml"],
    ["rId4", "styles", "styles.xml"],
    ["rId5", "sharedStrings", "sharedStrings.xml"],
    ["rId6", "calcChain", "calcChain.xml"],
  ]),
  "xl/sharedStrings.xml": `<sst ${MAIN}><si><t>Post</t></si><si><r><t xml:space="preserve">Stål </t></r><r><rPr><b/></rPr><t>&amp; træ</t></r><rPh sb="0" eb="1"><t>x</t></rPh></si><si><t>Glas_x000D_</t></si></sst>`,
  "xl/styles.xml": `<styleSheet ${MAIN}><numFmts count="1"><numFmt numFmtId="170" formatCode="#,##0&quot; kr.&quot;"/></numFmts><fonts count="2"><font><sz val="11"/></font><font><b/><i val="0"/><sz val="14"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFFFFF00"/></patternFill></fill></fills><cellXfs count="4"><xf numFmtId="0" fontId="0" fillId="0"/><xf numFmtId="170" fontId="1" fillId="2"><alignment horizontal="center" wrapText="1"/></xf><xf numFmtId="14" fontId="0" fillId="0"/><xf numFmtId="9" fontId="0" fillId="0"/></cellXfs></styleSheet>`,
  "xl/worksheets/sheet1.xml": `<worksheet ${MAIN} xmlns:r="${REL}"><dimension ref="A1:D6"/><sheetViews><sheetView showGridLines="0" workbookViewId="0"><pane xSplit="1" ySplit="2" topLeftCell="B3" state="frozen"/></sheetView></sheetViews><sheetFormatPr defaultRowHeight="15"/><cols><col min="1" max="1" width="30" customWidth="1"/><col min="3" max="4" width="9" hidden="1"/></cols><sheetData><row r="1" spans="1:4"><c r="A1" t="s"><v>0</v></c><c r="B1"><v>1.5</v></c></row><row r="2" ht="24" customHeight="1"><c r="A2" t="s"><v>1</v></c><c r="B2" s="1"><v>100</v></c><c r="C2"><f t="shared" ref="C2:C4" si="0">B2*Gearing</f><v>150</v></c></row><row r="3"><c r="A3" t="s"><v>2</v></c><c r="B3"><v>40</v></c><c r="C3"><f t="shared" si="0"/><v>60</v></c></row><row r="4"><c r="A4" t="inlineStr"><is><t>Andet</t></is></c><c r="B4"><v>10</v></c><c r="C4"><f t="shared" si="0"/><v>15</v></c></row><row r="6"><c r="A6" t="str"><f>"I "&amp;"alt"</f><v>I alt</v></c><c r="B6"><f>SUM(C2:C4)</f><v>225</v></c><c r="D6" s="2"><f>TODAY()</f><v>46000</v></c></row></sheetData><mergeCells count="1"><mergeCell ref="A7:C8"/></mergeCells><pageMargins left="0.7" right="0.7" top="0.75" bottom="0.75" header="0.3" footer="0.3"/><drawing r:id="rId1"/><legacyDrawing r:id="rId2"/></worksheet>`,
  "xl/worksheets/_rels/sheet1.xml.rels": links([
    ["rId1", "drawing", "../drawings/drawing1.xml"],
    ["rId3", "comments", "../comments1.xml"],
    ["rId4", "hyperlink", "https://example.com/"],
  ]),
  "xl/comments1.xml": `<comments ${MAIN}><commentList><comment ref="B2" authorId="0"><text><r><t>Husk rabat</t></r></text></comment></commentList></comments>`,
  "xl/drawings/drawing1.xml": "<xdr:wsDr>a picture's place</xdr:wsDr>",
  "xl/media/image1.png": "\u0001\u0002not really a picture",
  // A prefix on every element, as some programs write them.
  "xl/worksheets/sheet2.xml": `<x:worksheet xmlns:x="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><x:sheetData><x:row r="1"><x:c r="A1"><x:f>'Tilbud &amp; pris'!B6*2</x:f><x:v>450</x:v></x:c><x:c r="B1" t="e"><x:f>1/0</x:f><x:v>#DIV/0!</x:v></x:c><x:c r="C1"><x:f>BESSELJ(A1,1)</x:f><x:v>0.02</x:v></x:c><x:c r="D1"><x:f>A1+1</x:f><x:v>999</x:v></x:c></x:row></x:sheetData></x:worksheet>`,
  "xl/worksheets/sheet3.xml": `<worksheet ${MAIN}><sheetData/></worksheet>`,
  "xl/calcChain.xml": `<calcChain ${MAIN}><c r="B6" i="1"/></calcChain>`,
};

/** An empty zip is its end record alone; the parts are then put in as a save puts them. */
const EMPTY = Uint8Array.from([0x50, 0x4b, 5, 6, ...new Array(18).fill(0)]);
const zipOf = (parts: Readonly<Record<string, string>>) => Package.open(EMPTY, platformCompression).with(new Map(Object.entries(parts)));
const open = (bytes: Uint8Array) => WorkbookFile.open(bytes, platformCompression);

let bytes: Uint8Array;
beforeAll(async () => {
  bytes = await zipOf(PARTS);
});
const cellOf = (file: WorkbookFile, sheet: string, name: string): Cell => {
  const { row, column } = readReference(name).from;
  const cell = file.book.cell(file.book.sheetNamed(sheet) ?? -1, row, column);
  if (!cell) throw new Error(`no cell ${sheet}!${name}`);
  return cell;
};
const type = (file: WorkbookFile, sheet: string, name: string, content: Parameters<WorkbookFile["book"]["set"]>[3], style?: number) => {
  const { row, column } = readReference(name).from;
  return file.book.set(file.book.sheetNamed(sheet) ?? -1, row, column, content, style);
};
const partsOf = async (file: Uint8Array) => {
  const pack = Package.open(file, platformCompression);
  return new Map(await Promise.all(pack.names().map(async (n) => [n, await pack.text(n)] as const)));
};
const T = "Tilbud & pris";

describe("opening", () => {
  it("reads the sheets, their cells and what they look like", async () => {
    const file = await open(bytes);
    expect(file.sheets.map((s) => [s.name, s.hidden])).toEqual([
      ["Skjult", true],
      [T, false],
      ["Budget", false],
    ]);
    expect(file.active).toBe(1);
    expect(["A2", "A3", "A4", "C3"].map((n) => cellOf(file, T, n).value)).toEqual(["Stål & træ", "Glas\r", "Andet", 60]);
    expect(cellOf(file, T, "C4").formula).toBe("B4*Gearing");
    const look = file.look(cellOf(file, T, "B2"));
    expect(look).toMatchObject({
      format: '#,##0" kr."',
      bold: true,
      italic: false,
      size: 14,
      fill: "#ffff00",
      filled: true,
      across: "center",
      wraps: true,
      indent: 0,
    });
    const sheet = file.sheets[1];
    expect([sheet?.widths.get(0), sheet?.widths.get(3), sheet?.heights.get(1), sheet?.gridlines]).toEqual([30, 0, 24, false]);
    expect(sheet?.frozen).toEqual({ rows: 2, columns: 1 });
    expect(sheet?.merged).toEqual([{ fromRow: 6, fromColumn: 0, toRow: 7, toColumn: 2 }]);
    expect(sheet?.notes.get("B2")).toBe("Husk rabat");
  });

  it("holds every formula against Excel's answer, and lets Excel's stand", async () => {
    const file = await open(bytes);
    file.book.now = serialOf(2026, 11, 22);
    const proof = file.prove();
    expect([proof.formulas, proof.same]).toEqual([10, 8]);
    expect(proof.unread.map((c) => c.unreadable)).toEqual(["BESSELJ"]);
    // D1 was saved with 999 where the sum is 451: Excel's stands, and Omnie's own is told.
    expect(proof.differ.map((d) => [d.cell.formula, d.omnie, d.cell.value])).toEqual([["A1+1", 451, 999]]);
    // Compared on the file's own day, shown on today's.
    expect(cellOf(file, T, "D6").value).toBe(serialOf(2026, 11, 22));
  });

  it.each<[string, () => Promise<Uint8Array> | Uint8Array, string]>([
    ["nothing", () => new Uint8Array(0), "not-excel"],
    ["text", () => Uint8Array.from("Post;Antal\r\nStål;2\r\n", (c) => c.charCodeAt(0)), "not-excel"],
    ["a zip of something else", () => zipOf({ "word/document.xml": "<w/>" }), "not-excel"],
    ["a locked or older file", () => Uint8Array.from([0xd0, 0xcf, 0x11, 0xe0, ...new Array(600).fill(0)]), "protected-or-old"],
  ])("says what is wrong with %s", async (_, make, problem) => {
    await expect(open(await make())).rejects.toMatchObject({ name: "FileError", problem });
  });

  it("never breaks on a damaged file, but says so", async () => {
    for (let i = 0; i < 300; i++) {
      const broken = bytes.slice(0, i % 3 === 0 ? (i * 97) % bytes.length : undefined);
      if (broken.length > 0) broken[(i * 7919) % broken.length] = (i * 31) & 255;
      try {
        await open(broken);
      } catch (e) {
        expect(e).toBeInstanceOf(FileError);
      }
    }
  });

  it("says a file is damaged where a part of it is cut short or gone, rather than show an empty sheet", async () => {
    const parts = Object.fromEntries(await partsOf(bytes));
    const sheet = parts["xl/worksheets/sheet1.xml"] ?? "";
    for (const cut of [sheet.slice(0, sheet.length / 2), sheet.slice(0, -5), " "])
      await expect(open(await zipOf({ ...parts, "xl/worksheets/sheet1.xml": cut }))).rejects.toMatchObject({ problem: "damaged" });
    await expect(open(await zipOf({ ...parts, "xl/worksheets/sheet1.xml": `${sheet}\n<!-- made by hand -->\n` }))).resolves.toBeDefined();
  });

  it("stops a small file made to unpack without end", async () => {
    const huge = await platformCompression.pack(new Uint8Array(3_000_000));
    expect(huge.length).toBeLessThan(10_000);
    await expect(platformCompression.unpack(huge, 1_000_000)).rejects.toThrow("too large");
  });
});

describe("saving", () => {
  it("gives the same file where nothing was changed", async () => {
    const file = await open(bytes);
    // Proven, and so with today's date in it, not the file's.
    file.prove();
    expect(await file.save()).toEqual(bytes);
  });

  it("changes only the cells changed and the answers that follow, and reads back as it was", async () => {
    const file = await open(bytes);
    file.prove();
    type(file, T, "B3", { value: 60 });
    const saved = await file.save();
    const [before, after] = [await partsOf(bytes), await partsOf(saved)];
    const changed = [...after].filter(([name, text]) => before.get(name) !== text).map(([name]) => name);
    expect(changed.sort()).toEqual(["xl/workbook.xml", "xl/worksheets/sheet1.xml", "xl/worksheets/sheet2.xml"]);
    const sheet = after.get("xl/worksheets/sheet1.xml") ?? "";
    expect(sheet).toContain('<c r="B3"><v>60</v></c>');
    expect(sheet).toContain('<c r="C3"><f t="shared" si="0"/><v>90</v></c>');
    expect(sheet).toContain('<c r="B6"><f>SUM(C2:C4)</f><v>255</v></c>');
    // What Omnie has no part in is there, word for word.
    expect(sheet).toContain('<mergeCell ref="A7:C8"/></mergeCells><pageMargins');
    expect(sheet).toContain('<drawing r:id="rId1"/><legacyDrawing r:id="rId2"/></worksheet>');
    expect(after.get("xl/worksheets/sheet2.xml")).toContain("<x:f>'Tilbud &amp; pris'!B6*2</x:f><x:v>510</x:v>");
    expect(after.get("xl/workbook.xml")).toContain('<calcPr calcId="191029" fullCalcOnLoad="1"/>');

    const again = await open(saved);
    expect([cellOf(again, T, "B6").value, cellOf(again, "Budget", "A1").value]).toEqual([255, 510]);
    expect(again.prove().unread).toHaveLength(1);
  });

  it("puts in new cells and rows in their places, text, formulas, true and false", async () => {
    const file = await open(bytes);
    type(file, T, "B5", { value: 'Ærø <"&"> \u0001 ord ' }, 1);
    type(file, T, "E2", { formula: 'IF(B2>99,"over","under")' });
    type(file, T, "D2", { value: true });
    type(file, T, "A12", { value: 7.25 });
    type(file, "Skjult", "C3", { value: -1 });
    type(file, "Budget", "B1", { value: null });
    const saved = await file.save();
    const parts = await partsOf(saved);
    const sheet = parts.get("xl/worksheets/sheet1.xml") ?? "";
    expect([...sheet.matchAll(/<row [^>]*?r="(\d+)"/g)].map((m) => Number(m[1]))).toEqual([1, 2, 3, 4, 5, 6, 12]);
    expect([...(/<row r="2"[^>]*>(.*?)<\/row>/.exec(sheet)?.[1] ?? "").matchAll(/ r="([A-Z]+2)"/g)].map((m) => m[1])).toEqual([
      "A2",
      "B2",
      "C2",
      "D2",
      "E2",
    ]);
    expect(sheet).toContain('<dimension ref="A1:E12"/>');
    // A formula came and one went: Excel's list of the order it works in goes too, from all three places.
    expect([...parts.keys()].some((n) => n.includes("calcChain"))).toBe(false);
    expect(parts.get("[Content_Types].xml")).not.toContain("calcChain");
    expect(parts.get("xl/_rels/workbook.xml.rels")).not.toContain("calcChain");

    const again = await open(saved);
    expect(["B5", "E2", "D2", "A12"].map((n) => cellOf(again, T, n).value)).toEqual(['Ærø <"&">  ord ', "over", true, 7.25]);
    expect(file.look(cellOf(again, T, "B5")).bold).toBe(true);
    expect(cellOf(again, "Skjult", "C3").value).toBe(-1);
    expect(again.book.value(2, 0, 1)).toBeNull();
  });

  it("puts in thousands of rows as quickly as they are pasted, between the ones there and after them", async () => {
    const file = await open(bytes);
    // Row 6 is the last there: some go before it in rows it has, one in a gap, the rest after.
    for (const row of [9, 7, 5]) type(file, T, `H${row}`, { value: row });
    for (let row = 20; row < 6020; row += 1) type(file, T, `A${row}`, { value: `Linje ${row}` });
    const from = Date.now();
    const saved = await file.save();
    // Once through the sheet: it was once for every row, 8 seconds for 4,000.
    expect(Date.now() - from).toBeLessThan(2000);
    const sheet = (await partsOf(saved)).get("xl/worksheets/sheet1.xml") ?? "";
    const rows = [...sheet.matchAll(/<row [^>]*?r="(\d+)"/g)].map((m) => Number(m[1]));
    expect(rows).toEqual([1, 2, 3, 4, 5, 6, 7, 9, ...Array.from({ length: 6000 }, (_, i) => 20 + i)]);
    const again = await open(saved);
    expect(["H5", "H7", "H9", "A20", "A6019"].map((n) => cellOf(again, T, n).value)).toEqual([5, 7, 9, "Linje 20", "Linje 6019"]);
  });

  it("writes out each formula that was shared with a changed one", async () => {
    const file = await open(bytes);
    type(file, T, "C2", { value: 500 });
    const saved = await file.save();
    const again = await open(saved);
    expect(["C2", "C3", "C4"].map((n) => [cellOf(again, T, n).formula, cellOf(again, T, n).value])).toEqual([
      [null, 500],
      ["B3*Gearing", 60],
      ["B4*Gearing", 15],
    ]);
    expect((await partsOf(saved)).get("xl/worksheets/sheet1.xml")).not.toContain("shared");
  });

  it("knows a cell changed and changed back as unchanged", async () => {
    const file = await open(bytes);
    type(file, T, "B3", { value: 41 });
    expect(file.changed(cellOf(file, T, "B3"))).toBe(true);
    type(file, T, "B3", { value: 40 });
    expect(file.changed(cellOf(file, T, "B3"))).toBe(false);
    expect(await file.save()).toEqual(bytes);
  });

  it("gives the same bytes for the same changes", async () => {
    const save = async () => {
      const file = await open(bytes);
      type(file, T, "B1", { value: 2 });
      return file.save();
    };
    expect(await save()).toEqual(await save());
  });

  it("keeps an error as an error", async () => {
    const file = await open(bytes);
    type(file, "Budget", "F9", { formula: "NA()" });
    const again = await open(await file.save());
    expect(cellOf(again, "Budget", "F9").value).toEqual(CellError.of("#N/A"));
  });
});
