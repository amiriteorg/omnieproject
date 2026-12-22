import { Book, type Cell } from "./book.ts";
import { BUILT_IN } from "./format.ts";
import { cellName, columnIndex, copied, MAX_COLUMNS, MAX_ROWS } from "./formula.ts";
import { type Compression, FileError, Package } from "./package.ts";
import { CellError, isError, numberIn, same, type Value } from "./value.ts";
import { attribute, element, elementPattern, elements, escaped, isOn, numberAttribute, textIn, unescaped } from "./xml.ts";

// A workbook out of a file, and the same file back with only what was changed changed: its cells are written into the sheet's
// own XML, the answers that moved brought up to date, and every other part (styles, pictures, comments, macros, print
// settings) goes along byte for byte. Macros are never run, and links to other files never followed.

/** How a cell looks, as far as Omnie shows it. */
export interface Look {
  readonly format: string;
  readonly bold: boolean;
  readonly italic: boolean;
  /** In points. */
  readonly size: number;
  /** The cell has a colour behind it (which one is the file's own business). */
  readonly filled: boolean;
  readonly across: "left" | "center" | "right" | null;
  readonly wraps: boolean;
  readonly indent: number;
}
const PLAIN: Look = { format: "General", bold: false, italic: false, size: 11, filled: false, across: null, wraps: false, indent: 0 };

export interface Block {
  readonly fromRow: number;
  readonly fromColumn: number;
  readonly toRow: number;
  readonly toColumn: number;
}

/** What a sheet is besides its cells. */
export interface SheetLayout {
  readonly name: string;
  readonly hidden: boolean;
  readonly merged: readonly Block[];
  /** Width in characters, by column; the ones not here have `columnWidth`. 0 is hidden. */
  readonly widths: ReadonlyMap<number, number>;
  readonly columnWidth: number;
  /** Height in points, by row; the ones not here have `rowHeight`. 0 is hidden. */
  readonly heights: ReadonlyMap<number, number>;
  readonly rowHeight: number;
  /** Rows and columns that stay in view. */
  readonly frozen: { readonly rows: number; readonly columns: number };
  readonly gridlines: boolean;
  /** Comments, by cell name. */
  readonly notes: ReadonlyMap<string, string>;
}

interface SheetPart extends SheetLayout {
  readonly part: string;
}
/** What the file said of a cell, to know what has changed since. */
interface Original {
  readonly formula: string | null;
  readonly value: Value;
  /** It takes its formula from another cell's (a shared one), or is part of an array. */
  readonly tied: boolean;
}

/** How a workbook's formulas came out against the answers Excel saved in the file. */
export interface Proof {
  readonly formulas: number;
  readonly same: number;
  /** Another answer than Excel's: Excel's stands. */
  readonly differ: readonly { readonly cell: Cell; readonly omnie: Value }[];
  /** Omnie can't work them out: Excel's answer stands. */
  readonly unread: readonly Cell[];
}

const CELL = elementPattern("c");
const ROW = elementPattern("row");

export class WorkbookFile {
  readonly book: Book;
  readonly looks: readonly Look[];
  readonly sheets: readonly SheetLayout[];
  /** The sheet that was open when the file was saved. */
  readonly active: number;
  /** It reads from other workbooks, whose figures are as they were when it was saved. */
  readonly linksOut: boolean;
  readonly macros: boolean;
  private readonly package: Package;
  private readonly workbookPart: string;
  private readonly parts: readonly SheetPart[];
  private readonly originals: Map<Cell, Original>;

  private constructor(from: {
    book: Book;
    looks: readonly Look[];
    parts: readonly SheetPart[];
    active: number;
    linksOut: boolean;
    package: Package;
    workbookPart: string;
    originals: Map<Cell, Original>;
  }) {
    this.book = from.book;
    this.looks = from.looks;
    this.sheets = from.parts;
    this.parts = from.parts;
    this.active = from.active;
    this.linksOut = from.linksOut;
    this.package = from.package;
    this.workbookPart = from.workbookPart;
    this.originals = from.originals;
    this.macros = from.package.names().some((n) => /vbaProject\.bin$/i.test(n));
  }

  static async open(bytes: Uint8Array, compression: Compression): Promise<WorkbookFile> {
    const pack = Package.open(bytes, compression);
    const top = [...(await relations(pack, "")).values()].find((r) => r.type === "officeDocument")?.part ?? "xl/workbook.xml";
    const workbook = await pack.text(top);
    if (workbook === "") throw new FileError("not-excel");
    const related = await relations(pack, top);
    const partOf = (type: string) => [...related.values()].find((r) => r.type === type)?.part ?? "";
    const strings = [...elements(await pack.text(partOf("sharedStrings")), "si")].map((s) => textIn(s.inside));
    const looks = looksIn(await pack.text(partOf("styles")));
    const book = new Book();
    const parts: SheetPart[] = [];
    const originals = new Map<Cell, Original>();
    for (const s of elements(element(workbook, "sheets")?.inside ?? "", "sheet")) {
      const relation = related.get(attribute(s.attributes, "\\w+:id") ?? "");
      if (relation?.type !== "worksheet") continue;
      const index = book.addSheet(attribute(s.attributes, "name") ?? "");
      const xml = await pack.text(relation.part);
      const beside = await relations(pack, relation.part);
      const notes = new Map<string, string>();
      for (const r of beside.values()) {
        if (r.type === "comments")
          for (const c of elements(await pack.text(r.part), "comment"))
            notes.set(attribute(c.attributes, "ref") ?? "", textIn(c.inside).trim());
        if (r.type === "table") tableIn(book, index, await pack.text(r.part));
      }
      const heights = cellsIn(book, index, xml, strings, originals);
      const hidden = [...heights].filter(([, height]) => height === 0).map(([row]) => row);
      if (hidden.length > 0) book.hideRows(index, hidden, xml.includes("autoFilter"));
      parts.push({
        ...layoutIn(xml),
        name: attribute(s.attributes, "name") ?? "",
        hidden: (attribute(s.attributes, "state") ?? "visible") !== "visible",
        heights,
        notes,
        part: relation.part,
      });
    }
    if (parts.length === 0) throw new FileError("not-excel");
    for (const n of elements(element(workbook, "definedNames")?.inside ?? "", "definedName")) {
      const name = attribute(n.attributes, "name") ?? "";
      if (!name.startsWith("_xlnm") && attribute(n.attributes, "localSheetId") === null) book.defineName(name, unescaped(n.inside));
    }
    book.link();
    const active = numberAttribute(element(workbook, "workbookView")?.attributes ?? "", "activeTab") ?? 0;
    return new WorkbookFile({
      book,
      looks,
      parts,
      active:
        parts[active] && !parts[active].hidden
          ? active
          : Math.max(
              0,
              parts.findIndex((p) => !p.hidden),
            ),
      linksOut: [...related.values()].some((r) => r.type === "externalLink"),
      package: pack,
      workbookPart: top,
      originals,
    });
  }

  /** Works every formula out and holds it against the answer Excel saved. Where they differ, or Omnie can't, Excel's stands.
   * Today's date is the file's own while it is compared, then the clock's. */
  prove(): Proof {
    const { book } = this;
    const formulas = [...book.formulas()];
    const clock = book.now;
    const saidToday = formulas.find((c) => /^TODAY\(\)$/i.test(c.formula ?? "") && typeof this.originals.get(c)?.value === "number");
    if (saidToday) book.now = this.originals.get(saidToday)?.value as number;
    book.recalculate();
    const differ: { cell: Cell; omnie: Value }[] = [];
    const unread: Cell[] = [];
    let alike = 0;
    for (const cell of formulas) {
      const excel = this.originals.get(cell)?.value ?? null;
      if (cell.unreadable !== null) unread.push(cell);
      else if (same(cell.value, excel)) alike += 1;
      else {
        differ.push({ cell, omnie: cell.value });
        cell.value = excel;
      }
    }
    book.now = clock;
    if (saidToday) book.refresh();
    return { formulas: formulas.length, same: alike, differ, unread };
  }

  look(cell: Cell | null): Look {
    return this.looks[cell?.style ?? 0] ?? PLAIN;
  }

  /** Whether this cell holds something else than the file it came from. */
  changed(cell: Cell): boolean {
    const was = this.originals.get(cell);
    if (!was) return cell.value !== null || cell.formula !== null;
    return cell.formula !== was.formula || (cell.formula === null && !identical(cell.value, was.value));
  }

  /** The file again, with what was changed; its own bytes where nothing was, though a date in it may say another day now. */
  async save(): Promise<Uint8Array> {
    if (![...this.parts.keys()].some((i) => [...this.book.cells(i)].some((c) => this.changed(c)))) return this.package.bytes.slice();
    const changes = new Map<string, string | null>();
    let formulasMoved = false;
    for (const [index, sheet] of this.parts.entries()) {
      const cells = [...this.book.cells(index)];
      const edited = cells.filter((c) => this.changed(c));
      const answers = cells.filter((c) => c.formula !== null && !same(c.value, this.originals.get(c)?.value ?? null));
      if (edited.length === 0 && answers.length === 0) continue;
      formulasMoved ||= edited.some((c) => (c.formula === null) !== ((this.originals.get(c)?.formula ?? null) === null));
      changes.set(sheet.part, this.written(await this.package.text(sheet.part), index, edited));
    }
    const workbook = await this.package.text(this.workbookPart);
    // Excel works everything out again when it opens the file, so its own answers are the last word.
    changes.set(this.workbookPart, recalculated(workbook));
    if (formulasMoved) await this.withoutOrder(changes);
    return this.package.with(changes);
  }

  /** The list of what order Excel worked cells out in no longer fits; without it Excel makes a new one. */
  private async withoutOrder(changes: Map<string, string | null>): Promise<void> {
    const chain = this.package.names().find((n) => /calcChain\.xml$/i.test(n));
    if (!chain) return;
    changes.set(chain, null);
    const links = relationsPart(this.workbookPart);
    changes.set(links, (await this.package.text(links)).replace(/<Relationship\s[^>]*calcChain[^>]*\/>/g, ""));
    const types = "[Content_Types].xml";
    changes.set(types, (await this.package.text(types)).replace(/<Override\s[^>]*calcChain[^>]*\/>/g, ""));
  }

  /** A sheet's XML with these cells as they are now, and every answer that has moved. */
  private written(xml: string, sheet: number, edited: readonly Cell[]): string {
    const prefix = /<(\w+:)?sheetData/.exec(xml)?.[1] ?? "";
    // Where a cell others take their formula from is changed, each of them gets its own written out.
    const untie = edited.some((c) => this.originals.get(c)?.tied);
    const left = new Set(edited);
    let out = xml.replace(CELL, (whole, attributes: string | undefined) => {
      const name = attribute(attributes ?? "", "r");
      const at = name === null ? null : placeOf(name);
      const cell = at && this.book.cell(sheet, at.row, at.column);
      if (!cell) return whole;
      const was = this.originals.get(cell);
      if (left.delete(cell) || (untie && was?.tied)) return cellXml(cell, prefix);
      if (cell.formula === null || same(cell.value, was?.value ?? null)) return whole;
      const formula = new RegExp(elementPattern("f").source).exec(whole)?.[0] ?? "";
      const [type, text] = stored(cell.value);
      const kept = (attributes ?? "").replace(/\s+t="[^"]*"/, "");
      return `<${prefix}c${kept}${type}>${formula}<${prefix}v>${text}</${prefix}v></${prefix}c>`;
    });
    const rows = new Map<number, Cell[]>();
    for (const cell of left) if (cell.value !== null || cell.formula !== null) rows.set(cell.row, [...(rows.get(cell.row) ?? []), cell]);
    for (const [row, cells] of [...rows].sort(([a], [b]) => a - b)) out = withCells(out, row, cells, prefix);
    const { used } = this.book.sheet(sheet);
    return out.replace(
      /<((?:\w+:)?)dimension\s+ref="[^"]*"\s*\/>/,
      (_, p: string) => `<${p}dimension ref="A1:${cellName(used.row, used.column)}"/>`,
    );
  }
}

const identical = (a: Value, b: Value) => a === b || (a === "" && b === null) || (a === null && b === "");

// ── Writing ─────────────────────────────────────────────────────────────────────────────────────────────────────────

/** A value's type attribute and its text, as a cell holds them. */
function stored(value: Value): readonly [type: string, text: string] {
  if (isError(value)) return [' t="e"', escaped(value.code)];
  if (typeof value === "string") return [' t="str"', escaped(value)];
  if (typeof value === "boolean") return [' t="b"', value ? "1" : "0"];
  return ["", String(value ?? 0)];
}

function cellXml(cell: Cell, p: string): string {
  const at = `r="${cellName(cell.row, cell.column)}"${cell.style ? ` s="${cell.style}"` : ""}`;
  if (cell.formula === null) {
    if (cell.value === null || cell.value === "") return `<${p}c ${at}/>`;
    if (typeof cell.value === "string")
      return `<${p}c ${at} t="inlineStr"><${p}is><${p}t xml:space="preserve">${escaped(cell.value)}</${p}t></${p}is></${p}c>`;
  }
  const [type, text] = stored(cell.value);
  const formula = cell.formula === null ? "" : `<${p}f>${escaped(cell.formula)}</${p}f>`;
  return `<${p}c ${at}${type}>${formula}<${p}v>${text}</${p}v></${p}c>`;
}

/** New cells put in their row, or a new row in its place. */
function withCells(xml: string, row: number, cells: readonly Cell[], p: string): string {
  const number = row + 1;
  const found = new RegExp(`<(?:\\w+:)?row(?=[^>]*\\sr="${number}")(\\s[^>]*?)(?:/>|>([\\s\\S]*?)</(?:\\w+:)?row>)`).exec(xml);
  if (found) {
    const kept = [...(found[2] ?? "").matchAll(CELL)].map((m) => ({
      column: placeOf(attribute(m[1] ?? "", "r") ?? "")?.column ?? 0,
      xml: m[0],
    }));
    const all = [...kept, ...cells.map((c) => ({ column: c.column, xml: cellXml(c, p) }))].sort((a, b) => a.column - b.column);
    // How far the row reaches (spans) is only a hint, and no longer true.
    const attributes = (found[1] ?? "").replace(/\s+spans="[^"]*"/, "");
    const line = `<${p}row${attributes}>${all.map((c) => c.xml).join("")}</${p}row>`;
    return xml.slice(0, found.index) + line + xml.slice(found.index + found[0].length);
  }
  const line = `<${p}row r="${number}">${[...cells]
    .sort((a, b) => a.column - b.column)
    .map((c) => cellXml(c, p))
    .join("")}</${p}row>`;
  for (const m of xml.matchAll(/<(?:\w+:)?row\s[^>]*?\br="(\d+)"/g))
    if (Number(m[1]) > number) return xml.slice(0, m.index) + line + xml.slice(m.index);
  const open = xml.replace(/<(?:\w+:)?sheetData\s*\/>/, `<${p}sheetData></${p}sheetData>`);
  const end = open.indexOf(`</${p}sheetData>`);
  return open.slice(0, end) + line + open.slice(end);
}

function recalculated(workbook: string): string {
  if (/<(?:\w+:)?calcPr\b[^>]*\/>/.test(workbook))
    return workbook.replace(
      /(<(?:\w+:)?calcPr\b)([^>]*)\/>/,
      (_, start: string, rest: string) => `${start}${rest.replace(/\s+fullCalcOnLoad="[^"]*"/, "").trimEnd()} fullCalcOnLoad="1"/>`,
    );
  // Its place is after the sheets and the names.
  return workbook.replace(
    /<\/((?:\w+:)?)sheets>(?:\s*<(?:\w+:)?(?:functionGroups|externalReferences|definedNames)\b(?:[^>]*\/>|[\s\S]*?<\/(?:\w+:)?(?:functionGroups|externalReferences|definedNames)>))*/,
    (whole, p: string) => `${whole}<${p}calcPr fullCalcOnLoad="1"/>`,
  );
}

// ── Reading ─────────────────────────────────────────────────────────────────────────────────────────────────────────

interface Relation {
  readonly part: string;
  readonly type: string;
}
const relationsPart = (part: string): string => {
  const cut = part.lastIndexOf("/") + 1;
  return `${part.slice(0, cut)}_rels/${part.slice(cut)}.rels`;
};
/** What a part points at, by ID. What lies outside the file is left out: nothing there is ever read. */
async function relations(pack: Package, part: string): Promise<Map<string, Relation>> {
  const found = new Map<string, Relation>();
  for (const r of elements(await pack.text(relationsPart(part)), "Relationship")) {
    const type = (attribute(r.attributes, "Type") ?? "").split("/").at(-1) ?? "";
    const outside = attribute(r.attributes, "TargetMode") === "External";
    if (!outside || type === "externalLink")
      found.set(attribute(r.attributes, "Id") ?? "", { part: within(part, attribute(r.attributes, "Target") ?? ""), type });
  }
  return found;
}
function within(from: string, target: string): string {
  if (target.startsWith("/")) return target.slice(1);
  const path = from.split("/").slice(0, -1);
  for (const step of target.split("/")) {
    if (step === "..") path.pop();
    else if (step !== ".") path.push(step);
  }
  return path.join("/");
}

/** "B12" as its place; null where it isn't one. */
function placeOf(name: string): { row: number; column: number } | null {
  const m = /^\$?([A-Z]{1,3})\$?(\d{1,7})$/.exec(name);
  if (!m) return null;
  const [row, column] = [Number(m[2]) - 1, columnIndex(m[1] ?? "")];
  return row >= 0 && row < MAX_ROWS && column < MAX_COLUMNS ? { row, column } : null;
}
function blockOf(range: string): Block | null {
  const [a, b] = range.split(":");
  const from = placeOf(a ?? "");
  const to = b === undefined ? from : placeOf(b);
  return from && to ? { fromRow: from.row, fromColumn: from.column, toRow: to.row, toColumn: to.column } : null;
}

function looksIn(styles: string): Look[] {
  const inside = (name: string) => element(styles, name)?.inside ?? "";
  const formats = new Map(
    [...elements(inside("numFmts"), "numFmt")].map((f) => [attribute(f.attributes, "numFmtId"), attribute(f.attributes, "formatCode")]),
  );
  const on = (xml: string, name: string) => {
    const e = new RegExp(`<(?:\\w+:)?${name}(\\s[^>]*)?/>`).exec(xml);
    return e !== null && !["0", "false"].includes(attribute(e[1] ?? "", "val") ?? "");
  };
  const fonts = [...elements(inside("fonts"), "font")].map((f) => ({
    bold: on(f.inside, "b"),
    italic: on(f.inside, "i"),
    size: numberAttribute(element(f.inside, "sz")?.attributes ?? "", "val") ?? 11,
  }));
  const fills = [...elements(inside("fills"), "fill")].map(
    (f) => /patternType="solid"/.test(f.inside) && !/<(?:\w+:)?fgColor\b[^>]*(?:rgb="FFFFFFFF"|theme="0"\s*\/>)/.test(f.inside),
  );
  return [...elements(inside("cellXfs"), "xf")].map((x) => {
    const number = (name: string) => numberAttribute(x.attributes, name) ?? 0;
    const id = number("numFmtId");
    const font = fonts[number("fontId")];
    const align = element(x.inside, "alignment")?.attributes ?? "";
    const across = attribute(align, "horizontal") ?? "";
    return {
      format: formats.get(String(id)) ?? BUILT_IN[id] ?? "General",
      bold: font?.bold ?? false,
      italic: font?.italic ?? false,
      size: font?.size ?? 11,
      filled: fills[number("fillId")] ?? false,
      across: across.startsWith("center") ? "center" : across === "right" || across === "left" ? across : null,
      wraps: isOn(attribute(align, "wrapText")),
      indent: numberAttribute(align, "indent") ?? 0,
    };
  });
}

function layoutIn(xml: string): Omit<SheetLayout, "name" | "hidden" | "heights" | "notes"> {
  const format = element(xml, "sheetFormatPr")?.attributes ?? "";
  const base = numberAttribute(format, "baseColWidth");
  const columnWidth = numberAttribute(format, "defaultColWidth") ?? (base === null ? 8.71 : base + 0.71);
  const widths = new Map<number, number>();
  for (const c of elements(element(xml, "cols")?.inside ?? "", "col")) {
    const from = (numberAttribute(c.attributes, "min") ?? 1) - 1;
    const to = Math.min(numberAttribute(c.attributes, "max") ?? from + 1, from + 1000);
    const width = isOn(attribute(c.attributes, "hidden")) ? 0 : (numberAttribute(c.attributes, "width") ?? columnWidth);
    for (let i = from; i < to; i++) widths.set(i, width);
  }
  const pane = element(xml, "pane")?.attributes ?? "";
  const frozen = (attribute(pane, "state") ?? "").startsWith("frozen");
  return {
    merged: [...elements(element(xml, "mergeCells")?.inside ?? "", "mergeCell")]
      .map((m) => blockOf(attribute(m.attributes, "ref") ?? ""))
      .filter((b) => b !== null),
    widths,
    columnWidth,
    rowHeight: numberAttribute(format, "defaultRowHeight") ?? 15,
    frozen: { rows: frozen ? (numberAttribute(pane, "ySplit") ?? 0) : 0, columns: frozen ? (numberAttribute(pane, "xSplit") ?? 0) : 0 },
    gridlines: !/showGridLines="(?:0|false)"/.test(xml),
  };
}

function tableIn(book: Book, sheet: number, xml: string): void {
  const attributes = /<(?:\w+:)?table(\s[^>]*)>/.exec(xml)?.[1] ?? "";
  const block = blockOf(attribute(attributes, "ref") ?? "");
  if (!block) return;
  const columns = [...elements(xml, "tableColumn")].map((c) =>
    (attribute(c.attributes, "name") ?? "")
      .replace(/_x000a_/gi, "\n")
      .replace(/_x000d_/gi, "")
      .trim(),
  );
  const area = {
    ...block,
    sheet,
    headRows: numberAttribute(attributes, "headerRowCount") ?? 1,
    totalRows: numberAttribute(attributes, "totalsRowCount") ?? 0,
    columns,
  };
  for (const name of ["name", "displayName"]) {
    const called = attribute(attributes, name);
    if (called) book.defineTable(called, area);
  }
}

/** A sheet's cells into the book, and its rows' heights. */
function cellsIn(book: Book, sheet: number, xml: string, strings: readonly string[], originals: Map<Cell, Original>): Map<number, number> {
  const heights = new Map<number, number>();
  const shared = new Map<string, { readonly formula: string; readonly row: number; readonly column: number }>();
  let row = -1;
  for (const line of (element(xml, "sheetData")?.inside ?? "").matchAll(ROW)) {
    const attributes = line[1] ?? "";
    row = (numberAttribute(attributes, "r") ?? row + 2) - 1;
    const height = isOn(attribute(attributes, "hidden")) ? 0 : numberAttribute(attributes, "ht");
    if (height !== null) heights.set(row, height);
    let column = -1;
    for (const c of (line[2] ?? "").matchAll(CELL)) {
      const about = c[1] ?? "";
      const inside = c[2] ?? "";
      const at = placeOf(attribute(about, "r") ?? "") ?? { row, column: column + 1 };
      column = at.column;
      const value = valueIn(attribute(about, "t"), inside, strings);
      const f = inside.includes("<") ? element(inside, "f") : null;
      const type = f ? attribute(f.attributes, "t") : null;
      const group = f && type === "shared" ? attribute(f.attributes, "si") : null;
      let formula: string | null = f && type !== "dataTable" && f.inside !== "" ? unescaped(f.inside) : null;
      if (group !== null) {
        const first = shared.get(group);
        if (formula !== null) shared.set(group, { formula, ...at });
        else if (first) formula = copied(first.formula, at.row - first.row, at.column - first.column);
      }
      const style = numberAttribute(about, "s") ?? 0;
      if (value === null && formula === null && style === 0) continue;
      const cell = book.load(sheet, at.row, at.column, { ...(formula === null ? {} : { formula }), value, style, array: type === "array" });
      originals.set(cell, { formula, value, tied: group !== null || type === "array" });
    }
  }
  return heights;
}

function valueIn(type: string | null, inside: string, strings: readonly string[]): Value {
  if (type === "inlineStr") return textIn(inside);
  const v = element(inside, "v");
  const text = v ? unescaped(v.inside) : null;
  switch (type) {
    case "s":
      return text === null ? null : (strings[Number(text)] ?? null);
    case "str":
      return text ?? "";
    case "b":
      return text === "1" || text === "true";
    case "e":
      return CellError.of(text ?? "#VALUE!");
    case "d":
      return text === null ? null : numberIn(text.slice(0, 10));
    default: {
      if (text === null || text.trim() === "") return null;
      const n = Number(text);
      return Number.isFinite(n) ? n : null;
    }
  }
}
