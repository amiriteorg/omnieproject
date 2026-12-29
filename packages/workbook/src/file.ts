import { Book, type Cell } from "./book.ts";
import { type Chart, chartsOn } from "./chart.ts";
import { Conditions, type Given } from "./conditions.ts";
import { type Filter, filterIn, type Shown, withFilter, withHidden } from "./filter.ts";
import { isDateFormat, show } from "./format.ts";
import { cellName, columnName, copied, MAX_COLUMNS, MAX_ROWS, pattern, sheetInFormula, tokens } from "./formula.ts";
import type { MarkName } from "./marks.ts";
import { type Compression, FileError, Package } from "./package.ts";
import { type Block, blockOf, placeOf, relations, relationsPart, type Texts } from "./parts.ts";
import { type Hints, type Lines, placed, type Shape, ShapeError, shaped } from "./shape.ts";
import { type Look, type Restyle, Styles } from "./styles.ts";
import { CellError, isError, numberIn, same, type Value } from "./value.ts";
import { attribute, element, elementPattern, elements, escaped, isOn, numberAttribute, textIn, unescaped } from "./xml.ts";

// A workbook out of a file, and the same file back with only what was changed changed: its cells are written into the sheet's
// own XML, the answers that moved brought up to date, and every other part (styles, pictures, comments, macros, print
// settings) goes along byte for byte. Macros are never run, and links to other files never followed.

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
  /** Where one formula answers for several cells, and where a cell is a link: they are the file's own and stay in their place. */
  readonly arrays: readonly Block[];
  readonly links: readonly Block[];
  /** Excel's own tables: a filter in one is the table's, not the sheet's. */
  readonly tables: readonly { readonly part: string; readonly area: Block; readonly totalRows: number }[];
  readonly filters: readonly Filter[];
  readonly charts: readonly Chart[];
}

interface SheetPart extends SheetLayout {
  readonly part: string;
  readonly heights: Map<number, number>;
  /** How tall the rows out of sight are once they are seen again. */
  readonly tall: ReadonlyMap<number, number>;
  filters: readonly Filter[];
  /** As the file had them. */
  readonly filtersWere: readonly Filter[];
  readonly conditions: Conditions;
  /** Columns given another width since, in characters. */
  readonly widened: Map<number, number>;
  readonly widths: Map<number, number>;
}
/** What the file said of a cell, to know what has changed since. */
interface Original {
  readonly formula: string | null;
  readonly value: Value;
  readonly style: number;
  /** It takes its formula from another cell's (a shared one), or is part of an array. */
  readonly tied: boolean;
}

/** How a workbook's formulas came out against the answers Excel saved in the file. */
export interface Proof {
  /** Those with an answer saved in the file; one written by a program that works nothing out has none to hold Omnie's against. */
  readonly formulas: number;
  readonly same: number;
  /** Another answer than Excel's: Excel's stands. */
  readonly differ: readonly { readonly cell: Cell; readonly omnie: Value }[];
  /** Omnie can't work them out: Excel's answer stands. */
  readonly unread: readonly Cell[];
}

/** A workbook given another shape. */
export interface Shaped {
  readonly file: WorkbookFile;
  /** Formulas that give something else now, which nothing asked them to: a sum over several sheets that reads another cell on
   * this one, a look-up told to take column 5. Where something was taken out, those that lost what they read. */
  readonly moved: readonly Cell[];
  /** Formulas the new lines are to have once there is something for them to read. */
  readonly waiting: readonly Follow[];
}

const CELL = elementPattern("c");
const ROW = elementPattern("row");

/** A part's text; one cut short is a damaged file, not an empty sheet (the audit of 2026-12-22: its sums said 0). */
async function whole(pack: Package, part: string): Promise<string> {
  const xml = await pack.text(part);
  const root = /<([A-Za-z][\w.:-]*)[\s/>]/.exec(xml)?.[1];
  // Its end is all that is looked at: a part can be 100 MB.
  const end = xml.slice(-4000).replace(/(?:\s|<!--(?:(?!-->)[\s\S])*-->|<\?(?:(?!\?>)[\s\S])*\?>)+$/, "");
  if (xml !== "" && (root === undefined || !(new RegExp(`</${root}\\s*>$`).test(end) || new RegExp(`<${root}(?:\\s[^<>]*)?/>$`).test(end))))
    throw new FileError("damaged");
  return xml;
}

export class WorkbookFile {
  readonly book: Book;
  private readonly styles: Styles;
  readonly sheets: readonly SheetLayout[];
  /** The sheet that was open when the file was saved. */
  readonly active: number;
  /** It reads from other workbooks, whose figures are as they were when it was saved. */
  readonly linksOut: boolean;
  readonly macros: boolean;
  private readonly package: Package;
  private readonly workbookPart: string;
  private readonly stylesPart: string;
  private readonly parts: readonly SheetPart[];
  private readonly originals: Map<Cell, Original>;

  private constructor(from: {
    book: Book;
    styles: Styles;
    parts: readonly SheetPart[];
    active: number;
    linksOut: boolean;
    package: Package;
    workbookPart: string;
    stylesPart: string;
    originals: Map<Cell, Original>;
  }) {
    this.book = from.book;
    this.styles = from.styles;
    this.stylesPart = from.stylesPart;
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
    const workbook = await whole(pack, top);
    if (workbook === "") throw new FileError("not-excel");
    const related = await relations(pack, top);
    const partOf = (type: string) => [...related.values()].find((r) => r.type === type)?.part ?? "";
    const strings = [...elements(await whole(pack, partOf("sharedStrings")), "si")].map((s) => textIn(s.inside));
    const styles = new Styles(await whole(pack, partOf("styles")), await pack.text(partOf("theme")));
    const book = new Book();
    const parts: SheetPart[] = [];
    const originals = new Map<Cell, Original>();
    for (const s of elements(element(workbook, "sheets")?.inside ?? "", "sheet")) {
      const relation = related.get(attribute(s.attributes, "\\w+:id") ?? "");
      if (relation?.type !== "worksheet") continue;
      const index = book.addSheet(attribute(s.attributes, "name") ?? "");
      const xml = await whole(pack, relation.part);
      if (xml === "") throw new FileError("damaged");
      const beside = await relations(pack, relation.part);
      const notes = new Map<string, string>();
      const tables: { part: string; area: Block; totalRows: number }[] = [];
      for (const r of beside.values()) {
        if (r.type === "comments")
          for (const c of elements(await pack.text(r.part), "comment"))
            notes.set(attribute(c.attributes, "ref") ?? "", textIn(c.inside).trim());
        if (r.type === "table") {
          const table = tableIn(book, index, await pack.text(r.part));
          if (table) tables.push({ part: r.part, ...table });
        }
      }
      const { heights, tall } = cellsIn(book, index, xml, strings, originals);
      const hidden = [...heights].filter(([, height]) => height === 0).map(([row]) => row);
      const filters: Filter[] = [];
      for (const part of [relation.part, ...tables.map((t) => t.part)]) {
        const f = filterIn(part === relation.part ? xml : await pack.text(part), part, hidden, shownIn(book, styles, index));
        if (f) filters.push(f);
      }
      if (hidden.length > 0)
        book.hideRows(
          index,
          hidden,
          filters.some((f) => f.columns.length > 0),
        );
      parts.push({
        ...layoutIn(xml),
        tables,
        charts: await chartsOn(pack, beside),
        filters,
        filtersWere: filters,
        tall,
        name: attribute(s.attributes, "name") ?? "",
        hidden: (attribute(s.attributes, "state") ?? "visible") !== "visible",
        heights,
        notes,
        part: relation.part,
        conditions: new Conditions(xml, index, book, styles, blockOf),
        widened: new Map(),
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
      styles,
      stylesPart: partOf("styles"),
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
    let silent = 0;
    for (const cell of formulas) {
      const excel = this.originals.get(cell)?.value ?? null;
      if (cell.unreadable !== null) unread.push(cell);
      else if (excel === null) silent += 1;
      else if (same(cell.value, excel)) alike += 1;
      else {
        differ.push({ cell, omnie: cell.value });
      }
    }
    // Not before each has been worked out on Omnie's own answers.
    for (const d of differ) book.stand(d.cell, d.omnie, this.originals.get(d.cell)?.value ?? null);
    book.now = clock;
    if (saidToday) book.refresh();
    return { formulas: formulas.length - silent, same: alike, differ, unread };
  }

  look(cell: Cell | null): Look {
    return this.styles.at(cell?.style ?? 0);
  }
  /** What a cell's own rules make of what it holds, over its look. */
  given(cell: Cell): Given {
    return this.parts[cell.sheet]?.conditions.at(cell.row, cell.column, cell.value) ?? { change: {}, bar: null, icon: null };
  }
  /** The cells of a sheet with a sign beside their figure. */
  signed(sheet: number): readonly Block[] {
    return this.parts[sheet]?.conditions.signed ?? [];
  }
  /** Which marks these cells have (marks.ts). */
  marks(sheet: number, on: readonly Block[]): readonly MarkName[] {
    return this.parts[sheet]?.conditions.marks(on) ?? [];
  }
  /** Something has changed: what the rules had worked out no longer stands. */
  moved(): void {
    for (const p of this.parts) p.conditions.changed();
  }
  /** Every look there is, by the number a cell names it with. */
  get looks(): readonly Look[] {
    return this.styles.looks;
  }
  /** The number of the look that is `style` with this changed. */
  restyled(style: number, change: Restyle): number {
    return this.styles.restyle(style, change);
  }

  /** Gives a column another width, in characters; answers the one it had. */
  widen(sheet: number, column: number, width: number): number {
    const part = this.parts[sheet];
    if (!part) return width;
    const was = part.widths.get(column) ?? part.columnWidth;
    part.widths.set(column, width);
    part.widened.set(column, width);
    return was;
  }
  /** Puts rows out of sight by these filters, and those they no longer hide back; answers the ones there were. */
  refilter(sheet: number, filters: readonly Filter[]): readonly Filter[] {
    const part = this.parts[sheet];
    if (!part) return [];
    const was = part.filters;
    for (const r of was.flatMap((f) => f.hides)) {
      const height = part.tall.get(r);
      if (height === undefined) part.heights.delete(r);
      else part.heights.set(r, height);
    }
    for (const r of filters.flatMap((f) => f.hides)) part.heights.set(r, 0);
    part.filters = filters;
    this.book.setHidden(
      sheet,
      [...part.heights].flatMap(([row, height]) => (height === 0 ? [row] : [])),
      filters.some((f) => f.columns.length > 0),
    );
    return was;
  }
  /** The part of the file a sheet is: what a filter of its own is said in. */
  partOf(sheet: number): string {
    return this.parts[sheet]?.part ?? "";
  }
  /** Whether the file came with a filter there, though it be only its buttons. */
  cameFiltered(sheet: number, part: string): boolean {
    return this.parts[sheet]?.filtersWere.some((f) => f.part === part) ?? false;
  }
  /** Whether a sheet is filtered otherwise than in the file. */
  refiltered(sheet: number): boolean {
    const part = this.parts[sheet];
    return part !== undefined && JSON.stringify(part.filters) !== JSON.stringify(part.filtersWere);
  }
  /** The columns given another width since the file was opened. */
  widened(sheet: number): ReadonlyMap<number, number> {
    return this.parts[sheet]?.widened ?? new Map();
  }

  /** Whether this cell looks otherwise than in the file it came from. */
  relooked(cell: Cell): boolean {
    return cell.style !== (this.originals.get(cell)?.style ?? 0);
  }
  /** Whether this cell holds something else than the file it came from. */
  changed(cell: Cell): boolean {
    const was = this.originals.get(cell);
    if (!was) return cell.value !== null || cell.formula !== null;
    return cell.formula !== was.formula || (cell.formula === null && !identical(cell.value, was.value));
  }

  /** The file as it came, or as it was given its shape: what `changed` is held against. */
  get bytes(): Uint8Array {
    return this.answered ?? this.package.bytes;
  }
  private answered: Uint8Array | null = null;
  /** The file again, with what was changed; its own bytes where nothing was, though a date in it may say another day now. */
  async save(): Promise<Uint8Array> {
    if (
      this.parts.every((p, i) => p.widened.size === 0 && !this.refiltered(i)) &&
      ![...this.parts.keys()].some((i) => [...this.book.cells(i)].some((c) => this.changed(c) || this.relooked(c)))
    )
      return this.bytes.slice();
    return this.package.with(await this.pending());
  }
  /** The parts that are otherwise than in the file. */
  private async pending(): Promise<Map<string, string | null>> {
    const changes = new Map<string, string | null>();
    let formulasMoved = false;
    for (const [index, sheet] of this.parts.entries()) {
      const cells = [...this.book.cells(index)];
      const edited = cells.filter((c) => this.changed(c) || this.relooked(c));
      const answers = cells.filter((c) => c.formula !== null && !same(c.value, this.originals.get(c)?.value ?? null));
      const refiltered = this.refiltered(index);
      if (edited.length === 0 && answers.length === 0 && sheet.widened.size === 0 && !refiltered) continue;
      formulasMoved ||= edited.some((c) => (c.formula === null) !== ((this.originals.get(c)?.formula ?? null) === null));
      changes.set(sheet.part, withWidths(this.written(await this.package.text(sheet.part), index, edited), sheet.widened));
      if (refiltered) await this.filtersInto(changes, index);
    }
    const workbook = changes.get(this.workbookPart) ?? (await this.package.text(this.workbookPart));
    // Excel works everything out again when it opens the file, so its own answers are the last word.
    changes.set(this.workbookPart, recalculated(workbook));
    if (this.styles.grown && this.stylesPart !== "") changes.set(this.stylesPart, this.styles.written());
    if (formulasMoved) await this.withoutOrder(changes);
    return changes;
  }

  /** A sheet's filters written into the parts that say them: its rows, its own filter, its tables', and the name Excel keeps
   * for where the sheet's own is. */
  private async filtersInto(changes: Map<string, string | null>, index: number): Promise<void> {
    const sheet = this.parts[index] as SheetPart;
    const text = async (part: string) => changes.get(part) ?? (await this.package.text(part));
    const rows = (filters: readonly Filter[]) => new Set(filters.flatMap((f) => f.hides));
    changes.set(sheet.part, withHidden(await text(sheet.part), rows(sheet.filters), rows(sheet.filtersWere)));
    const shown = shownIn(this.book, this.styles, index);
    for (const part of new Set([...sheet.filters, ...sheet.filtersWere].map((f) => f.part)))
      changes.set(part, withFilter(await text(part), sheet.filters.find((f) => f.part === part) ?? null, shown));
    const own = sheet.filters.find((f) => f.part === sheet.part);
    const name = new RegExp(
      `<(?:\\w+:)?definedName(?=[^>]*\\sname="_xlnm\\._FilterDatabase")(?=[^>]*\\slocalSheetId="${index}")[^>]*>[\\s\\S]*?</(?:\\w+:)?definedName>`,
    );
    const workbook = await text(this.workbookPart);
    if (!name.test(workbook)) return;
    const { fromRow, fromColumn, toRow, toColumn } = own?.area ?? { fromRow: 0, fromColumn: 0, toRow: 0, toColumn: 0 };
    const fixed = (row: number, column: number) => `$${columnName(column)}$${row + 1}`;
    const place = escaped(`${sheetInFormula(sheet.name)}${fixed(fromRow, fromColumn)}:${fixed(toRow, toColumn)}`);
    changes.set(
      this.workbookPart,
      workbook
        .replace(name, (whole) => (own ? whole.replace(/>[^<]*</, () => `>${place}<`) : ""))
        .replace(/<(?:\w+:)?definedNames>\s*<\/(?:\w+:)?definedNames>/, ""),
    );
  }

  /** This workbook with another shape, as a new one; this one stays as it is. What was changed in it is in the new one's file. */
  async shaped(op: Shape): Promise<Shaped> {
    const lines = op.kind === "insert" || op.kind === "remove" ? op : null;
    if (lines?.kind === "insert") {
      const { used } = this.book.sheet(lines.sheet);
      const [last, most] = lines.axis === "row" ? [used.row, MAX_ROWS] : [used.column, MAX_COLUMNS];
      if (Math.max(last, lines.at) + lines.count >= most) throw new ShapeError("room");
    }
    const changes = await this.pending();
    await this.withoutOrder(changes);
    const texts: Texts = {
      names: () => this.package.names().filter((n) => changes.get(n) !== null),
      text: async (name) => (changes.has(name) ? (changes.get(name) ?? "") : this.package.text(name)),
    };
    const hints: Hints = lines?.kind === "insert" ? hintsFor(this.book, lines) : { model: null, lists: new Set() };
    for (const [name, text] of await shaped(texts, this.workbookPart, op, hints)) changes.set(name, text);
    const file = await WorkbookFile.open(await this.package.with(changes), this.package.compression);
    const was = file.settled(this, op);
    // Its answers are in it before anything is put in the new lines, so it opens as it stands.
    if ([...file.book.formulas()].some((c) => !same(c.value, file.originals.get(c)?.value ?? null)))
      file.answered = await file.package.with(await file.pending());
    const waiting = lines ? file.follow(followOn(this.book, lines)) : [];
    // Where something is taken out, sums are another; only what lost its cell is told.
    const taken = op.kind === "remove" || op.kind === "remove-sheet";
    const moved = [...was].flatMap(([cell, old]) =>
      same(cell.value, old.value) || (taken && (!isError(cell.value) || isError(old.value))) ? [] : [cell],
    );
    return { file, moved, waiting };
  }
  /** Works everything out as it now stands; answers each formula's cell with the one it was. */
  private settled(from: WorkbookFile, op: Shape): Map<Cell, Cell> {
    const { book } = this;
    const to = placed(op);
    const was = new Map<Cell, Cell>();
    for (const s of from.parts.keys())
      for (const old of from.book.cells(s)) {
        const at = old.formula === null ? null : to(s, old.row, old.column);
        const cell = at && book.cell(at.sheet, at.row, at.column);
        if (cell) was.set(cell, old);
      }
    for (const [cell, old] of was) {
      const stood = from.book.stoodFor(old);
      if (stood) book.stand(cell, stood.omnie, stood.excel);
    }
    book.now = from.book.now;
    book.recalculate();
    for (const cell of book.formulas())
      if (cell.unreadable !== null) {
        const old = was.get(cell);
        const moved = book
          .sources(cell)
          .some((a) => [...a.cells()].some((c) => c.formula !== null && !same(c.value, this.originals.get(c)?.value ?? null)));
        cell.outdated = old === undefined || old.outdated || moved || cell.formula?.includes("#REF!") === true;
      }
    return was;
  }
  /** Gives cells the formula of another, and answers those it can't have yet: one that looks up what is not written yet would
   * break every sum over it, so it waits until its line has something in it. */
  follow(puts: readonly Follow[]): Follow[] {
    const { book } = this;
    return puts.filter((p) => {
      const first = book.cell(p.sheet, p.from.row, p.from.column);
      const was = book.cell(p.sheet, p.row, p.column);
      if (!first?.formula || (p.fresh && was !== null && (was.formula !== null || was.value !== null))) return false;
      book.set(p.sheet, p.row, p.column, { formula: copied(first.formula, p.row - p.from.row, p.column - p.from.column) });
      const now = book.cell(p.sheet, p.row, p.column);
      if (!p.fresh || !now || !isError(now.value) || isError(first.value)) return false;
      book.set(p.sheet, p.row, p.column, { value: null });
      return true;
    });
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
    const untie = edited.some((c) => this.changed(c) && this.originals.get(c)?.tied);
    const left = new Set(edited);
    let out = xml.replace(CELL, (whole, attributes: string | undefined) => {
      const name = attribute(attributes ?? "", "r");
      const at = name === null ? null : placeOf(name);
      const cell = at && this.book.cell(sheet, at.row, at.column);
      if (!cell) return whole;
      const was = this.originals.get(cell);
      const mine = left.delete(cell);
      if ((mine && this.changed(cell)) || (untie && was?.tied)) return cellXml(cell, prefix);
      // Only its look is another: what it holds stays as the file writes it.
      if (mine) {
        const kept = (attributes ?? "").replace(/\s+s="[^"]*"/, "");
        whole = `<${prefix}c${kept} s="${cell.style}"${whole.slice(whole.indexOf("<") + 1 + prefix.length + 1 + (attributes ?? "").length)}`;
        attributes = `${kept} s="${cell.style}"`;
      }
      if (cell.formula === null || same(cell.value, was?.value ?? null)) return whole;
      const formula = new RegExp(elementPattern("f").source).exec(whole)?.[0] ?? "";
      const [type, text] = stored(cell.value);
      const kept = (attributes ?? "").replace(/\s+t="[^"]*"/, "");
      return `<${prefix}c${kept}${type}>${formula}<${prefix}v>${text}</${prefix}v></${prefix}c>`;
    });
    const rows = new Map<number, Cell[]>();
    for (const cell of left)
      if (cell.value !== null || cell.formula !== null || cell.style !== 0) rows.set(cell.row, [...(rows.get(cell.row) ?? []), cell]);
    out = withCells(out, rows, prefix);
    const { used } = this.book.sheet(sheet);
    return out.replace(
      /<((?:\w+:)?)dimension\s+ref="[^"]*"\s*\/>/,
      (_, p: string) => `<${p}dimension ref="A1:${cellName(used.row, used.column)}"/>`,
    );
  }
}

// ── New lines ───────────────────────────────────────────────────────────────────────────────────────────────────────

/** A row or a column, cell by cell; the same whichever it is. */
function lineOf(book: Book, op: Lines, i: number): Map<number, Cell> {
  const { used } = book.sheet(op.sheet);
  const found = new Map<number, Cell>();
  if (i < 0) return found;
  for (let k = 0; k <= (op.axis === "row" ? used.column : used.row); k += 1) {
    const cell = op.axis === "row" ? book.cell(op.sheet, i, k) : book.cell(op.sheet, k, i);
    if (cell) found.set(k, cell);
  }
  return found;
}
/** Where the ranges begin that a cell reads along its own line and that end at `last`: B4 for =SUM(B4:B9) under B9. */
function listsUnder(cell: Cell, op: Lines, last: number, across: number): number[] {
  if (cell.formula === null) return [];
  return tokens(cell.formula, true).flatMap((t) => {
    if (t.kind !== "reference" || t.reference.sheet !== null || t.reference.single) return [];
    const { from, to } = t.reference;
    const [a, b, c, d] = op.axis === "row" ? [from.row, to.row, from.column, to.column] : [from.column, to.column, from.row, to.row];
    return Math.max(a, b) === last && Math.min(c, d) <= across && Math.max(c, d) >= across ? [Math.min(a, b)] : [];
  });
}
/** What new lines look like, and which lists they are part of. */
function hintsFor(book: Book, op: Lines): Hints {
  const [above, below] = [lineOf(book, op, op.at - 1), lineOf(book, op, op.at)];
  const holds = (line: Map<number, Cell>) => [...line.values()].some((c) => c.formula !== null || c.value !== null);
  const counts = (line: Map<number, Cell>) => [...line.values()].some((c) => c.formula !== null || typeof c.value === "number");
  const sums = (line: Map<number, Cell>, i: number) => [...line].some(([k, c]) => listsUnder(c, op, i - 1, k).length > 0);
  const lists = new Set<number>();
  // The sum may stand a line or two further down, past empty ones.
  for (let i = op.at; i < op.at + 3; i += 1) {
    const line = lineOf(book, op, i);
    for (const [k, c] of line) for (const from of listsUnder(c, op, op.at - 1, k)) lists.add(from);
    if (holds(line)) break;
  }
  const good = { above: counts(above) && !sums(above, op.at - 1), below: counts(below) && !sums(below, op.at) };
  // After the line before, as in Excel; but not after a sum or a head, where there is a line of figures to take after.
  const model = good.above
    ? op.at - 1
    : good.below
      ? op.at
      : holds(above) && !counts(above) && !holds(below)
        ? null
        : counts(above)
          ? null
          : above.size > 1
            ? op.at - 1
            : null;
  return { model, lists };
}
/** A cell to have its formula from another, both as they stand afterwards. */
export interface Follow {
  readonly sheet: number;
  readonly row: number;
  readonly column: number;
  readonly from: { readonly row: number; readonly column: number };
  /** On a new line, where there is nothing yet. */
  readonly fresh: boolean;
}
/** What a formula reads, seen from its own line: "itself" where it is only that line and cells held with $, so a new line can
 * have the same; "one-before" where it also reads the line before it, as a running balance does. Null where it reads others:
 * one that fetches line 7 of a list elsewhere is that line's own, and a second one would count it twice. */
function readsOf(cell: Cell, op: Lines): "itself" | "one-before" | null {
  let reads: "itself" | "one-before" = "itself";
  for (const t of tokens(cell.formula ?? "")) {
    if (t.kind !== "reference" || t.reference.whole === (op.axis === "row" ? "columns" : "rows")) continue;
    for (const c of [t.reference.from, t.reference.to]) {
      const [fixed, i, own] = op.axis === "row" ? [c.fixedRow, c.row, cell.row] : [c.fixedColumn, c.column, cell.column];
      if (fixed) continue;
      if (t.reference.sheet !== null || i > own || i < own - 1) return null;
      if (i === own - 1) reads = "one-before";
    }
  }
  return reads;
}
/** A column of the same formula goes on through new rows, and closes again over ones taken out; the same for columns. */
function followOn(book: Book, op: Lines): Follow[] {
  const place = (i: number, k: number) => (op.axis === "row" ? { row: i, column: k } : { row: k, column: i });
  const said = (c: Cell | undefined) => (c?.formula && !c.array ? pattern(c.formula, c.row, c.column) : null);
  const [above, before] = [lineOf(book, op, op.at - 1), lineOf(book, op, op.at - 2)];
  const below = lineOf(book, op, op.kind === "insert" ? op.at : op.at + op.count);
  const found: Follow[] = [];
  for (const [k, cell] of above) {
    try {
      const way = said(cell);
      const reads = way === null ? null : readsOf(cell, op);
      if (reads === null) continue;
      const runsOn = said(below.get(k)) === way;
      if (op.kind === "insert" && (runsOn || said(before.get(k)) === way))
        for (let i = 0; i < op.count; i += 1)
          found.push({ sheet: op.sheet, ...place(op.at + i, k), from: place(op.at - 1, k), fresh: true });
      // The next one reads the line before it, which is another now.
      if (runsOn && reads === "one-before")
        found.push({
          sheet: op.sheet,
          ...place(op.kind === "insert" ? op.at + op.count : op.at, k),
          from: place(op.at - 1, k),
          fresh: false,
        });
    } catch {
      // One Omnie can't read is left as the shift left it.
    }
  }
  return found;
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

/** A sheet's columns with these widths; what else the file says of a column (its style, a group it is in) stays with it. */
function withWidths(xml: string, widths: ReadonlyMap<number, number>): string {
  if (widths.size === 0) return xml;
  const p = /<(\w+:)?sheetData/.exec(xml)?.[1] ?? "";
  const cols: { from: number; to: number; about: string }[] = [];
  const left = new Map(widths);
  const wide = (about: string, width: number) =>
    `${about.replace(/\s+(?:width|customWidth|hidden|bestFit)="[^"]*"/g, "")} width="${width}" customWidth="1"`;
  for (const c of elements(element(xml, "cols")?.inside ?? "", "col")) {
    const about = c.attributes.replace(/\s+(?:min|max)="[^"]*"/g, "");
    const to = numberAttribute(c.attributes, "max") ?? 1;
    let from = numberAttribute(c.attributes, "min") ?? 1;
    // A run of columns said together is parted where one of them is now another.
    for (const [column, width] of [...widths].sort(([a], [b]) => a - b)) {
      const at = column + 1;
      if (at < from || at > to) continue;
      if (at > from) cols.push({ from, to: at - 1, about });
      cols.push({ from: at, to: at, about: wide(about, width) });
      left.delete(column);
      from = at + 1;
    }
    if (from <= to) cols.push({ from, to, about });
  }
  for (const [column, width] of left) cols.push({ from: column + 1, to: column + 1, about: wide("", width) });
  const all = cols
    .sort((a, b) => a.from - b.from)
    .map((c) => `<${p}col min="${c.from}" max="${c.to}"${c.about}/>`)
    .join("");
  const without = xml.replace(new RegExp(elementPattern("cols").source), "");
  return without.replace(/<(?:\w+:)?sheetData/, (start) => `<${p}cols>${all}</${p}cols>${start}`);
}

/** New cells put in their rows, and new rows in their places: once through the sheet, however many there are. */
function withCells(xml: string, rows: ReadonlyMap<number, readonly Cell[]>, p: string): string {
  if (rows.size === 0) return xml;
  const there = new Set<number>();
  for (const m of xml.matchAll(/<(?:\w+:)?row(\s[^>]*?)\/?>/g)) there.add(Number(attribute(m[1] ?? "", "r")) - 1);
  const said = (row: number, attributes: string, kept: readonly { readonly column: number; readonly xml: string }[]) => {
    const all = [...kept, ...(rows.get(row) ?? []).map((c) => ({ column: c.column, xml: cellXml(c, p) }))];
    const cells = all.sort((a, b) => a.column - b.column).map((c) => c.xml);
    return `<${p}row${attributes}>${cells.join("")}</${p}row>`;
  };
  const fresh = [...rows.keys()].filter((row) => !there.has(row)).sort((a, b) => a - b);
  let next = 0;
  /** The new rows that come before this one. */
  const before = (row: number) => {
    let out = "";
    for (let n = fresh[next]; n !== undefined && n < row; n = fresh[next]) {
      out += said(n, ` r="${n + 1}"`, []);
      next += 1;
    }
    return out;
  };
  const done = new Set<number>();
  const out = xml.replace(
    /<(?:\w+:)?row(\s[^>]*?)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?row>)/g,
    (whole, attributes: string, inside: string | undefined) => {
      const number = attribute(attributes, "r");
      if (number === null) return whole;
      const row = Number(number) - 1;
      const first = before(row);
      if (!rows.has(row) || done.has(row)) return first + whole;
      done.add(row);
      const kept = [...(inside ?? "").matchAll(CELL)].map((m) => ({
        column: placeOf(attribute(m[1] ?? "", "r") ?? "")?.column ?? 0,
        xml: m[0],
      }));
      // How far the row reaches (spans) is only a hint, and no longer true.
      return first + said(row, attributes.replace(/\s+spans="[^"]*"/, ""), kept);
    },
  );
  const last = before(Number.POSITIVE_INFINITY);
  if (last === "") return out;
  const open = out.replace(/<(?:\w+:)?sheetData\s*\/>/, `<${p}sheetData></${p}sheetData>`);
  const end = open.indexOf(`</${p}sheetData>`);
  return open.slice(0, end) + last + open.slice(end);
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

function layoutIn(xml: string): Omit<SheetLayout, "name" | "hidden" | "heights" | "notes" | "widths" | "tables" | "filters" | "charts"> & {
  readonly widths: Map<number, number>;
} {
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
    arrays: xml.includes('t="array"')
      ? [...xml.matchAll(/<(?:\w+:)?f(\s[^>]*\bt="array"[^>]*)>/g)].flatMap((m) => blockOf(attribute(m[1] ?? "", "ref") ?? "") ?? [])
      : [],
    links: [...elements(element(xml, "hyperlinks")?.inside ?? "", "hyperlink")].flatMap(
      (l) => blockOf(attribute(l.attributes, "ref") ?? "") ?? [],
    ),
  };
}

/** What the cells under a list's heads show, one column at a time. */
const shownIn =
  (book: Book, styles: Styles, sheet: number) =>
  (column: number, area: Block): readonly Shown[] => {
    const found: Shown[] = [];
    for (let row = area.fromRow + 1; row <= area.toRow; row += 1) {
      const cell = book.cell(sheet, row, column);
      if (cell === null || cell.value === null) continue;
      const { format } = styles.at(cell.style);
      found.push({ text: show(cell.value, format), day: typeof cell.value === "number" && isDateFormat(format) ? cell.value : null });
    }
    return found;
  };

function tableIn(book: Book, sheet: number, xml: string): { readonly area: Block; readonly totalRows: number } | null {
  const attributes = /<(?:\w+:)?table(\s[^>]*)>/.exec(xml)?.[1] ?? "";
  const block = blockOf(attribute(attributes, "ref") ?? "");
  if (!block) return null;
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
  return { area: block, totalRows: area.totalRows };
}

/** A sheet's cells into the book, and its rows' heights. */
function cellsIn(
  book: Book,
  sheet: number,
  xml: string,
  strings: readonly string[],
  originals: Map<Cell, Original>,
): { readonly heights: Map<number, number>; readonly tall: Map<number, number> } {
  const heights = new Map<number, number>();
  const tall = new Map<number, number>();
  const shared = new Map<string, { readonly formula: string; readonly row: number; readonly column: number }>();
  let row = -1;
  for (const line of (element(xml, "sheetData")?.inside ?? "").matchAll(ROW)) {
    const attributes = line[1] ?? "";
    row = (numberAttribute(attributes, "r") ?? row + 2) - 1;
    const high = numberAttribute(attributes, "ht");
    if (high !== null) tall.set(row, high);
    const height = isOn(attribute(attributes, "hidden")) ? 0 : high;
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
      originals.set(cell, { formula, value, style, tied: group !== null || type === "array" });
    }
  }
  return { heights, tall };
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
