import { describe, expect, it } from "vitest";
import { makeWorkbook, platformCompression, WorkbookFile } from "./index.ts";
import { Package } from "./package.ts";

const make = (cells: Parameters<typeof makeWorkbook>[0][number]["cells"], widths?: readonly number[]) =>
  makeWorkbook([{ name: "Ark1", cells, ...(widths ? { widths } : {}) }], platformCompression);

describe("a column given another width", () => {
  it("is in the saved file, and the columns beside it are as they were", async () => {
    const file = await WorkbookFile.open(await make({ A1: ["Vare"], C1: [5] }, [20, 12, 9]), platformCompression);
    expect(file.widen(0, 1, 31.5)).toBe(12);
    file.widen(0, 5, 40);
    const again = await WorkbookFile.open(await file.save(), platformCompression);
    expect([0, 1, 2, 5].map((c) => again.sheets[0]?.widths.get(c))).toEqual([20, 31.5, 9, 40]);
    expect(again.book.cell(0, 0, 0)?.value).toBe("Vare");
  });

  it("parts columns the file says together, each keeping its style", async () => {
    const pack = Package.open(await make({ A1: ["Vare"] }), platformCompression);
    const part = "xl/worksheets/sheet1.xml";
    const xml = (await pack.text(part)).replace(
      "<sheetData>",
      '<cols><col min="2" max="6" width="10" style="3" customWidth="1"/></cols><sheetData>',
    );
    const file = await WorkbookFile.open(await pack.with(new Map([[part, xml]])), platformCompression);
    file.widen(0, 3, 25);
    const saved = await Package.open(await file.save(), platformCompression).text(part);
    expect(/<cols>.*<\/cols>/.exec(saved)?.[0]).toBe(
      '<cols><col min="2" max="3" width="10" style="3" customWidth="1"/><col min="4" max="4" style="3" width="25" customWidth="1"/><col min="5" max="6" width="10" style="3" customWidth="1"/></cols>',
    );
  });
});

describe("a file from a program that works nothing out", () => {
  it("shows Omnie's answers, and doesn't count them as Excel's", async () => {
    const pack = Package.open(await make({ A1: [2], A2: [{ formula: "A1*3" }] }), platformCompression);
    const part = "xl/worksheets/sheet1.xml";
    const xml = (await pack.text(part)).replace(/(<f>A1\*3<\/f>)<v>[^<]*<\/v>/, "$1");
    expect(xml).toContain("<f>A1*3</f></c>");
    const file = await WorkbookFile.open(await pack.with(new Map([[part, xml]])), platformCompression);
    expect(file.prove()).toMatchObject({ formulas: 0, same: 0, differ: [], unread: [] });
    expect(file.book.cell(0, 1, 0)?.value).toBe(6);
  });
});
