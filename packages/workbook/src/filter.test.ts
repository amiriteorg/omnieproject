import { describe, expect, it } from "vitest";
import { type Filter, platformCompression, WorkbookFile } from "./index.ts";
import { makeWorkbook } from "./make.ts";
import { Package } from "./package.ts";

// A list as Excel leaves it filtered. Invented figures only.
const MAIN = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"';
const base = await makeWorkbook(
  [
    {
      name: "Køb",
      cells: {
        A1: ["Vare", "head"],
        B1: ["Fase", "head"],
        C1: ["Beløb", "headRight"],
        D1: ["Dag", "head"],
        A2: ["Beton"],
        B2: ["1 & 2"],
        C2: [100],
        D2: [46001, "date"],
        A3: ["Stål"],
        C3: [250],
        D3: [46002, "date"],
        A4: ["Glas"],
        B4: ["2"],
        C4: [400],
        D4: [46040, "date"],
        C6: [{ formula: "SUBTOTAL(9,C2:C4)" }],
        C7: [{ formula: "SUM(C2:C4)" }],
        C8: [{ formula: "C6*2" }],
      },
    },
  ],
  platformCompression,
);
const SHEET = "xl/worksheets/sheet1.xml";
const pack = Package.open(base, platformCompression);
const sheetXml = await pack.text(SHEET);
const open = (bytes: Uint8Array) => WorkbookFile.open(bytes, platformCompression);
const from = async (change: (xml: string) => string, more: readonly (readonly [string, string])[] = []) =>
  open(await pack.with(new Map([[SHEET, change(sheetXml)], ...more])));
const text = async (bytes: Uint8Array, part = SHEET) => Package.open(bytes, platformCompression).text(part);
const answer = (file: WorkbookFile, row: number) => file.book.cell(0, row - 1, 2)?.value;
const area = { fromRow: 0, fromColumn: 0, toRow: 3, toColumn: 3 };

describe("a list's filter", () => {
  it("hides rows, and a subtotal counts only the rest; back again as it was", async () => {
    const file = await open(base);
    file.prove();
    expect(file.sheets[0]?.filters).toEqual([]);
    const filter: Filter = { area, part: SHEET, columns: [{ column: 1, values: ["1 & 2"], blank: true }], hides: [3] };
    expect(file.refilter(0, [filter])).toEqual([]);
    expect([answer(file, 6), answer(file, 7), answer(file, 8)]).toEqual([350, 750, 700]);
    expect([file.sheets[0]?.heights.get(3), file.refiltered(0)]).toEqual([0, true]);
    expect(file.refilter(0, [])).toEqual([filter]);
    expect([answer(file, 6), file.refiltered(0)]).toEqual([750, false]);
    expect(file.sheets[0]?.heights.get(3)).not.toBe(0);
    expect(await file.save()).toEqual(base);
  });

  it("is written as Excel writes it, and read again", async () => {
    const file = await open(base);
    file.prove();
    const filter: Filter = {
      area,
      part: SHEET,
      columns: [
        { column: 1, values: ["1 & 2"], blank: true },
        { column: 3, values: ["10-12-2025", "11-12-2025"], blank: false },
      ],
      hides: [3],
    };
    file.refilter(0, [filter]);
    const saved = await file.save();
    const xml = await text(saved);
    expect(xml).toContain(
      '</sheetData><autoFilter ref="A1:D4"><filterColumn colId="1"><filters blank="1"><filter val="1 &amp; 2"/></filters></filterColumn><filterColumn colId="3"><filters><dateGroupItem year="2025" month="12" day="10" dateTimeGrouping="day"/><dateGroupItem year="2025" month="12" day="11" dateTimeGrouping="day"/></filters></filterColumn></autoFilter>',
    );
    expect(xml).toMatch(/<row r="4"[^>]* hidden="1"/);
    const again = await open(saved);
    again.prove();
    expect(again.sheets[0]?.filters).toEqual([filter]);
    expect(answer(again, 6)).toBe(350);
    // All seen again: no row is hidden, and the filter is out of the file.
    again.refilter(0, []);
    const cleared = await text(await again.save());
    expect(cleared).not.toMatch(/autoFilter|hidden=/);
  });

  it("goes along when a row is put in", async () => {
    const file = await open(base);
    file.refilter(0, [{ area, part: SHEET, columns: [{ column: 0, values: ["Glas"], blank: false }], hides: [1, 2] }]);
    const { file: now } = await file.shaped({ kind: "insert", sheet: 0, axis: "row", at: 0, count: 2 });
    expect(now.sheets[0]?.filters).toMatchObject([{ area: { fromRow: 2, toRow: 5 }, hides: [3, 4] }]);
  });

  it("keeps a rule of Excel's own, a row's height, and the name Excel has for the list", async () => {
    const rule =
      '<filterColumn colId="2"><customFilters><customFilter operator="greaterThan" val="200"/></customFilters></filterColumn><filterColumn colId="0" hiddenButton="1"/>';
    const workbook = await pack.text("xl/workbook.xml");
    const named = `<definedNames><definedName name="_xlnm._FilterDatabase" localSheetId="0" hidden="1">'Køb'!$A$1:$D$3</definedName></definedNames>`;
    const file = await from(
      (xml) =>
        xml
          .replace(/<row r="2"/, '<row r="2" ht="30" hidden="1"')
          .replace("</sheetData>", `</sheetData><autoFilter ref="A1:D4">${rule}</autoFilter>`),
      [["xl/workbook.xml", workbook.replace("</sheets>", `</sheets>${named}`)]],
    );
    file.book.recalculate();
    const [filter] = file.sheets[0]?.filters ?? [];
    expect(filter?.columns).toEqual([{ column: 2, raw: expect.stringContaining("customFilters") }]);
    expect([filter?.hides, answer(file, 6)]).toEqual([[1], 650]);
    file.refilter(0, [
      { ...(filter as Filter), columns: [...(filter?.columns ?? []), { column: 0, values: ["Glas"], blank: false }], hides: [1, 2] },
    ]);
    const saved = await file.save();
    expect(await text(saved)).toContain('<customFilter operator="greaterThan" val="200"/>');
    expect(await text(saved, "xl/workbook.xml")).toContain("Køb!$A$1:$D$4</definedName>");
    file.refilter(0, []);
    expect(file.sheets[0]?.heights.get(1)).toBe(30);
    expect(await text(await file.save(), "xl/workbook.xml")).not.toContain("definedName");
  });

  it("reads days a file has by month, and hides nothing for a filter that is only its buttons", async () => {
    const month =
      '<filterColumn colId="3"><filters><dateGroupItem year="2025" month="12" dateTimeGrouping="month"/></filters></filterColumn>';
    const file = await from((xml) =>
      xml
        .replace(/<row r="4"/, '<row r="4" hidden="1"')
        .replace("</sheetData>", `</sheetData><autoFilter ref="A1:D4">${month}</autoFilter>`),
    );
    expect(file.sheets[0]?.filters[0]).toMatchObject({
      columns: [{ column: 3, values: ["10-12-2025", "11-12-2025"], blank: false }],
      hides: [3],
    });
    const bare = await from((xml) =>
      xml.replace(/<row r="4"/, '<row r="4" hidden="1"').replace("</sheetData>", '</sheetData><autoFilter ref="A1:D4"/>'),
    );
    bare.prove();
    // Hidden by hand: a subtotal still counts it.
    expect([bare.sheets[0]?.filters[0]?.hides, answer(bare, 6)]).toEqual([[], 750]);
  });

  it("is a table's own where the list is one", async () => {
    const TABLE = "xl/tables/table1.xml";
    const table = `<table ${MAIN} id="1" name="Indkøb" displayName="Indkøb" ref="A1:D4"><tableColumns count="4"><tableColumn id="1" name="Vare"/><tableColumn id="2" name="Fase"/><tableColumn id="3" name="Beløb"/><tableColumn id="4" name="Dag"/></tableColumns></table>`;
    const file = await from(
      (xml) => xml,
      [
        [TABLE, table],
        [
          "xl/worksheets/_rels/sheet1.xml.rels",
          `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/table" Target="../tables/table1.xml"/></Relationships>`,
        ],
      ],
    );
    expect(file.sheets[0]?.tables).toEqual([{ part: TABLE, area, totalRows: 0 }]);
    file.refilter(0, [{ area, part: TABLE, columns: [{ column: 0, values: ["Stål"], blank: false }], hides: [1, 3] }]);
    const saved = await file.save();
    expect(await text(saved, TABLE)).toContain('ref="A1:D4"><autoFilter ref="A1:D4"><filterColumn colId="0"><filters><filter val="Stål"/>');
    expect(await text(saved)).not.toContain("autoFilter");
    expect((await open(saved)).sheets[0]?.filters).toMatchObject([{ part: TABLE, hides: [1, 3] }]);
  });
});
