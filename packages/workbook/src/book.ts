import { type Corner, MAX_COLUMNS, type Node, parse, type Reference, tokens, UnreadableError } from "./formula.ts";
import { FUNCTIONS, NO_AREA, ONE_BY_ONE, oneByOne, TAKES_ERRORS, TOTALS } from "./functions.ts";
import { type Argument, ArrayGrid, Fault, type Grid, isGrid, mapped, numberOf, paired, single, textOf } from "./grid.ts";
import { CellError, compare, isError, same, serialOf, toBoolean, toNumber, toText, type Value } from "./value.ts";

// A workbook's cells and what rests on what. A formula is worked out when it is asked for and only if something under it has
// changed, so one change in a sheet of thousands touches the cells it reaches and no others. A formula Omnie can't read keeps
// the answer Excel saved, and is marked once something under it changes (`outdated`): never a guess, never a 0.

export interface Cell {
  readonly sheet: number;
  readonly row: number;
  readonly column: number;
  /** As the file writes it, without "="; null for a typed value. */
  formula: string | null;
  value: Value;
  /** Its format's place in the file's list. */
  style: number;
  /** An array formula's (worked out over whole areas at once). */
  array: boolean;
  /** Why Omnie can't work the formula out; null where it can. */
  unreadable: string | null;
  /** Its answer is still Excel's, from before something under it changed. */
  outdated: boolean;
}
/** What a cell is to hold, and the look it takes; its own where none is given. */
export interface Put {
  readonly sheet: number;
  readonly row: number;
  readonly column: number;
  readonly content: Content;
  readonly style?: number;
}
interface Worked extends Cell {
  tree: Node | null;
  reads: Area[];
  volatile: boolean;
  state: "known" | "changed" | "working";
}

export interface Sheet {
  readonly index: number;
  readonly name: string;
  /** The last row and column with anything in them. */
  readonly used: { row: number; column: number };
}
interface Held extends Sheet {
  readonly cells: Map<number, Worked>;
  /** Rows out of sight, and whether a filter put them there: SUBTOTAL passes over those a filter hid. */
  readonly hidden: Set<number>;
  filtered: boolean;
}

export interface TableArea {
  readonly sheet: number;
  readonly fromRow: number;
  readonly toRow: number;
  readonly fromColumn: number;
  readonly toColumn: number;
  readonly headRows: number;
  readonly totalRows: number;
  readonly columns: readonly string[];
}

const key = (row: number, column: number) => row * MAX_COLUMNS + column;

/** Part of a sheet: what a reference reads. */
export class Area implements Grid {
  readonly book: Book;
  readonly sheet: number;
  readonly row: number;
  readonly column: number;
  readonly rows: number;
  readonly columns: number;
  constructor(book: Book, sheet: number, row: number, column: number, rows: number, columns: number) {
    this.book = book;
    this.sheet = sheet;
    this.row = row;
    this.column = column;
    this.rows = rows;
    this.columns = columns;
  }
  get single(): boolean {
    return this.rows === 1 && this.columns === 1;
  }
  at(row: number, column: number): Value {
    return this.book.value(this.sheet, this.row + row, this.column + column);
  }
  used(): Area {
    const { used } = this.book.sheet(this.sheet);
    const rows = Math.min(this.rows, Math.max(1, used.row - this.row + 1));
    const columns = Math.min(this.columns, Math.max(1, used.column - this.column + 1));
    return rows === this.rows && columns === this.columns ? this : new Area(this.book, this.sheet, this.row, this.column, rows, columns);
  }
  holds(sheet: number, row: number, column: number): boolean {
    return (
      sheet === this.sheet && row >= this.row && row < this.row + this.rows && column >= this.column && column < this.column + this.columns
    );
  }
  *cells(): Iterable<Cell> {
    yield* this.book.cellsIn(this.used());
  }
  *values(): Iterable<Value> {
    for (const cell of this.cells()) yield this.book.answer(cell);
  }
}

/** The same area on several sheets ('Type A:Type G'!L2), or several areas in one bracket. */
class Areas implements Grid {
  readonly parts: readonly Grid[];
  constructor(parts: readonly Grid[]) {
    this.parts = parts;
  }
  get rows(): number {
    return this.parts[0]?.rows ?? 0;
  }
  get columns(): number {
    return this.parts[0]?.columns ?? 0;
  }
  at(row: number, column: number): Value {
    return this.parts[0]?.at(row, column) ?? null;
  }
  *values(): Iterable<Value> {
    for (const p of this.parts) yield* p.values();
  }
  used(): Grid {
    return this;
  }
}

/** Worked out by the book itself: they see the formula, not only its values. */
const OWN = new Set([
  "IF",
  "IFS",
  "IFERROR",
  "IFNA",
  "SWITCH",
  "CHOOSE",
  "ROW",
  "COLUMN",
  "OFFSET",
  "INDIRECT",
  "TODAY",
  "NOW",
  "ISREF",
  "ISFORMULA",
  "SUBTOTAL",
]);
/** Never the same twice, or reading cells no one can name beforehand: worked out again at every change. */
const VOLATILE = new Set(["TODAY", "NOW", "OFFSET", "INDIRECT"]);
/** They take an area whole; elsewhere an area where one value is asked for is the cell on the formula's own row or column. */
const WHOLE = new Set(["SUMPRODUCT", "LOOKUP", "INDEX", "XLOOKUP", "MATCH", "XMATCH"]);

export interface Changed {
  readonly cell: Cell;
  readonly before: Value;
}
/** What to put in a cell. */
export type Content =
  /** `stands`: the answer it had, put back with one Omnie can't work out; without it such a formula is #NAME?. */
  { readonly formula: string; readonly stands?: Value } | { readonly value: Value };

export class Book {
  private readonly held: Held[] = [];
  private readonly byName = new Map<string, number>();
  private readonly names = new Map<string, string>();
  private readonly tables = new Map<string, TableArea>();
  /** Who reads one cell, and who reads an area. */
  private readonly readers = new Map<string, Set<Worked>>();
  private wide: { readonly area: Area; readonly reader: Worked }[] = [];
  private readonly volatile = new Set<Worked>();
  /** Where Excel had another answer than Omnie: Excel's stands, for as long as Omnie's is the same as it was then. */
  private readonly standing = new Map<Cell, { readonly formula: string | null; readonly omnie: Value; readonly excel: Value }>();
  private inWhole = 0;
  /** Today and the time, as a date's number; the clock's own where null. */
  now: number | null = null;

  addSheet(name: string): number {
    const index = this.held.length;
    this.held.push({ index, name, used: { row: 0, column: 0 }, cells: new Map(), hidden: new Set(), filtered: false });
    this.byName.set(name.toLowerCase(), index);
    return index;
  }
  defineName(name: string, formula: string): void {
    this.names.set(name.toLowerCase(), formula);
  }
  /** The names it gives to cells, in small letters, and what each stands for. */
  named(): Iterable<readonly [string, string]> {
    return this.names;
  }
  hideRows(sheet: number, rows: Iterable<number>, byFilter: boolean): void {
    const held = this.at(sheet);
    for (const row of rows) held.hidden.add(row);
    held.filtered ||= byFilter;
  }
  /** The rows out of sight are these now; gives back what a subtotal comes to for it. */
  setHidden(sheet: number, rows: Iterable<number>, byFilter: boolean): Changed[] {
    const held = this.at(sheet);
    held.hidden.clear();
    held.filtered = false;
    this.hideRows(sheet, rows, byFilter);
    const totals = ([...this.formulas()] as Worked[]).filter(
      (c) => /SUBTOTAL\(/i.test(c.formula ?? "") && c.reads.some((a) => a.sheet === sheet),
    );
    if (totals.length === 0) return [];
    const before = totals.map((cell) => ({ cell, before: cell.value }));
    for (const c of totals) c.state = "changed";
    const follows = this.follow(totals).filter((c) => !totals.includes(c.cell as Worked));
    for (const c of totals) this.answer(c);
    const changed = [...before.filter((c) => !same(c.before, c.cell.value)), ...follows];
    this.mark(changed);
    return changed;
  }
  defineTable(name: string, area: TableArea): void {
    this.tables.set(name.toLowerCase(), area);
  }

  get sheets(): readonly Sheet[] {
    return this.held;
  }
  sheet(index: number): Sheet {
    return this.at(index);
  }
  sheetNamed(name: string): number | null {
    return this.byName.get(name.toLowerCase()) ?? null;
  }
  private at(index: number): Held {
    const sheet = this.held[index];
    if (!sheet) throw new RangeError(`no sheet ${index}`);
    return sheet;
  }

  cell(sheet: number, row: number, column: number): Cell | null {
    return this.at(sheet).cells.get(key(row, column)) ?? null;
  }
  cells(sheet: number): Iterable<Cell> {
    return this.at(sheet).cells.values();
  }
  count(sheet: number): number {
    return this.at(sheet).cells.size;
  }
  *formulas(): Iterable<Cell> {
    for (const s of this.held) for (const c of s.cells.values()) if (c.formula !== null) yield c;
  }
  *cellsIn(area: Area): Iterable<Cell> {
    const { cells } = this.at(area.sheet);
    if (area.rows * area.columns > cells.size * 2) {
      for (const c of cells.values()) if (area.holds(c.sheet, c.row, c.column)) yield c;
      return;
    }
    for (let r = 0; r < area.rows; r++)
      for (let c = 0; c < area.columns; c++) {
        const cell = cells.get(key(area.row + r, area.column + c));
        if (cell) yield cell;
      }
  }

  value(sheet: number, row: number, column: number): Value {
    const cell = this.held[sheet]?.cells.get(key(row, column));
    return cell ? this.answer(cell) : null;
  }

  /** Lets Excel's answer stand in a cell. */
  stand(cell: Cell, omnie: Value, excel: Value): void {
    this.standing.set(cell, { formula: cell.formula, omnie, excel });
    cell.value = excel;
  }
  /** Omnie's own answer where Excel's stands; undefined elsewhere. */
  stoodFor(cell: Cell): { readonly omnie: Value; readonly excel: Value } | undefined {
    const stands = this.standing.get(cell);
    return stands && stands.formula === cell.formula && same(cell.value, stands.excel) ? stands : undefined;
  }
  /** Put a cell in as the file has it, before `link`. */
  load(sheet: number, row: number, column: number, content: { formula?: string; value: Value; style?: number; array?: boolean }): Cell {
    const held = this.at(sheet);
    const cell: Worked = {
      sheet,
      row,
      column,
      formula: content.formula ?? null,
      value: content.value,
      style: content.style ?? 0,
      array: content.array ?? false,
      unreadable: null,
      outdated: false,
      tree: null,
      reads: [],
      volatile: false,
      state: "known",
    };
    held.cells.set(key(row, column), cell);
    if (cell.formula !== null || cell.value !== null) this.uses(held, row, column);
    return cell;
  }
  private uses(held: Held, row: number, column: number): void {
    held.used.row = Math.max(held.used.row, row);
    held.used.column = Math.max(held.used.column, column);
  }
  /** Read every formula and note what it rests on. The answers stay as they were loaded. */
  link(): void {
    this.readers.clear();
    this.wide = [];
    this.volatile.clear();
    for (const s of this.held) for (const c of s.cells.values()) if (c.formula !== null) this.join(c);
  }

  // ── What rests on what ──────────────────────────────────────────────────────────────────────────────────────────────

  private join(cell: Worked): void {
    this.readInto(cell);
    for (const area of cell.reads) {
      if (!area.single) this.wide.push({ area, reader: cell });
      else {
        const id = `${area.sheet}|${key(area.row, area.column)}`;
        const known = this.readers.get(id);
        if (known) known.add(cell);
        else this.readers.set(id, new Set([cell]));
      }
    }
    if (cell.volatile) this.volatile.add(cell);
  }
  private leave(cell: Worked): void {
    for (const area of cell.reads) if (area.single) this.readers.get(`${area.sheet}|${key(area.row, area.column)}`)?.delete(cell);
    if (cell.reads.some((a) => !a.single)) this.wide = this.wide.filter((w) => w.reader !== cell);
    this.volatile.delete(cell);
    cell.reads = [];
    cell.tree = null;
    cell.unreadable = null;
    cell.volatile = false;
  }
  private readInto(cell: Worked): void {
    cell.tree = null;
    cell.reads = [];
    cell.volatile = false;
    cell.unreadable = null;
    try {
      const tree = this.known(parse(cell.formula ?? ""), cell, 0);
      cell.tree = tree;
    } catch (e) {
      if (!(e instanceof UnreadableError)) throw e;
      // What it reads is known still, so it is marked when that changes.
      cell.reads = this.readBy(cell.formula ?? "", cell);
      cell.unreadable = e.message;
    }
  }
  /** The cells a formula names, whether or not it can be worked out. */
  private readBy(formula: string, cell: Worked, depth = 0): Area[] {
    return tokens(formula, true).flatMap((t) => {
      if (t.kind === "reference") return this.areasOf(t.reference, cell.sheet) ?? [];
      if (t.kind === "name" && depth < 20) return this.readBy(this.names.get(t.name.toLowerCase()) ?? "", cell, depth + 1);
      if (t.kind !== "table") return [];
      try {
        return [this.tableArea(t.table, t.part, cell)];
      } catch {
        return [];
      }
    });
  }
  /** The tree with its names put in, every function one Omnie has and every sheet one the book has. */
  private known(node: Node, cell: Worked, depth: number): Node {
    if (depth > 200) throw new UnreadableError("too deep");
    const deeper = (n: Node) => this.known(n, cell, depth + 1);
    switch (node.kind) {
      case "reference": {
        const areas = this.areasOf(node, cell.sheet);
        if (!areas) throw new UnreadableError(`sheet ${node.sheet ?? ""}`);
        cell.reads.push(...areas);
        return node;
      }
      case "table":
        cell.reads.push(this.tableArea(node.table, node.part, cell));
        return node;
      case "name": {
        const formula = this.names.get(node.name.toLowerCase());
        if (formula === undefined) throw new UnreadableError(`name ${node.name}`);
        return { kind: "group", inner: deeper(parse(formula)) };
      }
      case "call":
        if (!OWN.has(node.name) && !FUNCTIONS.has(node.name)) throw new UnreadableError(node.name);
        if (VOLATILE.has(node.name)) cell.volatile = true;
        return { ...node, args: node.args.map(deeper) };
      case "operation":
      case "span":
        return { ...node, left: deeper(node.left), right: deeper(node.right) };
      case "union":
        return { ...node, parts: node.parts.map(deeper) };
      case "group":
      case "minus":
      case "percent":
        return { ...node, inner: deeper(node.inner) };
      default:
        return node;
    }
  }

  private areasOf(r: Reference, home: number): Area[] | null {
    const sheets = this.sheetsOf(r.sheet, home);
    if (!sheets) return null;
    const [row, column] = [Math.min(r.from.row, r.to.row), Math.min(r.from.column, r.to.column)];
    const extent = (a: Corner, b: Corner): [number, number] => [Math.abs(a.row - b.row) + 1, Math.abs(a.column - b.column) + 1];
    const [rows, columns] = extent(r.from, r.to);
    return sheets.map((s) => new Area(this, s, row, column, rows, columns));
  }
  /** "Tilbud", or every sheet from "Type A" to "Type G" as they stand in the book. */
  private sheetsOf(name: string | null, home: number): number[] | null {
    if (name === null) return [home];
    const one = this.byName.get(name.toLowerCase());
    if (one !== undefined) return [one];
    const [first, last, ...more] = name.toLowerCase().split(":");
    const [a, b] = [this.byName.get(first ?? ""), this.byName.get(last ?? "")];
    if (a === undefined || b === undefined || more.length > 0) return null;
    return Array.from({ length: Math.abs(b - a) + 1 }, (_, i) => Math.min(a, b) + i);
  }
  /** Table[Column], Table[@Column], Table[[#Totals],[Column]] and their kin. */
  private tableArea(name: string, part: string, cell: Cell): Area {
    const inside = (t: TableArea) =>
      t.sheet === cell.sheet && cell.row >= t.fromRow && cell.row <= t.toRow && cell.column >= t.fromColumn && cell.column <= t.toColumn;
    const t = name === "" ? [...this.tables.values()].find(inside) : this.tables.get(name.toLowerCase());
    if (!t) throw new UnreadableError(`table ${name}`);
    const column = (written: string): number => {
      const wanted = written.replace(/'(.)/g, "$1").trim().toLowerCase();
      const at = t.columns.findIndex((c) => c.toLowerCase() === wanted);
      if (at < 0) throw new UnreadableError(`column ${written}`);
      return t.fromColumn + at;
    };
    const body = { from: t.fromRow + t.headRows, to: t.toRow - t.totalRows };
    let rows = body;
    let asked = part.trim();
    if (asked.startsWith("@")) {
      rows = { from: cell.row, to: cell.row };
      asked = asked.slice(1).trim();
      if (asked !== "" && !asked.startsWith("[")) asked = `[${asked}]`;
    }
    const parts = asked === "" ? [] : asked.startsWith("[") ? [...asked.matchAll(/\[((?:'.|[^\]'])*)\]/g)].map((m) => m[1] ?? "") : [asked];
    const columns: number[] = [];
    const spans: { from: number; to: number }[] = [];
    for (const p of parts) {
      const word = p.trim().toLowerCase();
      if (word === "#all") spans.push({ from: t.fromRow, to: t.toRow });
      else if (word === "#data") spans.push(body);
      else if (word === "#headers") spans.push({ from: t.fromRow, to: t.fromRow });
      else if (word === "#totals") spans.push({ from: t.toRow, to: t.toRow });
      else if (word === "#this row") spans.push({ from: cell.row, to: cell.row });
      else columns.push(column(p));
    }
    if (spans.length > 0) rows = { from: Math.min(...spans.map((s) => s.from)), to: Math.max(...spans.map((s) => s.to)) };
    const left = columns.length > 0 ? Math.min(...columns) : t.fromColumn;
    const right = columns.length > 0 ? Math.max(...columns) : t.toColumn;
    return new Area(this, t.sheet, rows.from, left, Math.max(1, rows.to - rows.from + 1), right - left + 1);
  }

  /** What a formula reads, each area once, in the order it is written. */
  sources(cell: Cell): Area[] {
    const seen = new Set<string>();
    return ((cell as Worked).reads ?? []).filter((a) => {
      const id = [a.sheet, a.row, a.column, a.rows, a.columns].join();
      if (seen.has(id)) return false;
      seen.add(id);
      return true;
    });
  }
  /** The cells whose formulas read this one. */
  users(cell: Cell): Cell[] {
    const found = new Set<Cell>(this.readers.get(`${cell.sheet}|${key(cell.row, cell.column)}`) ?? []);
    for (const { area, reader } of this.wide) if (area.holds(cell.sheet, cell.row, cell.column)) found.add(reader);
    return [...found];
  }
  /** Every cell a change in these would reach. */
  reached(from: Iterable<Cell>): Set<Cell> {
    const found = new Set<Cell>();
    const next = [...from];
    for (let cell = next.pop(); cell; cell = next.pop())
      for (const user of this.users(cell))
        if (!found.has(user)) {
          found.add(user);
          next.push(user);
        }
    return found;
  }

  // ── Changing ────────────────────────────────────────────────────────────────────────────────────────────────────────

  /** Put something in a cell and work out what follows. Gives back every cell whose answer is another now, with the old one. */
  set(sheet: number, row: number, column: number, content: Content, style?: number): Changed[] {
    return this.setAll([{ sheet, row, column, content, ...(style === undefined ? {} : { style }) }]);
  }
  /** The same for many cells, and what follows is worked out once, not after each: a thousand rows sorted under a sum. */
  setAll(puts: Iterable<Put>): Changed[] {
    const before = new Map<Worked, Value>();
    for (const { sheet, row, column, content, style } of puts) {
      const held = this.at(sheet);
      const cell = held.cells.get(key(row, column)) ?? (this.load(sheet, row, column, { value: null, style: style ?? 0 }) as Worked);
      if (!before.has(cell)) before.set(cell, cell.value);
      this.leave(cell);
      cell.array = false;
      cell.outdated = false;
      cell.state = "known";
      if (style !== undefined) cell.style = style;
      if ("formula" in content) {
        cell.formula = content.formula;
        this.join(cell);
        cell.state = "changed";
        // Never the answer of what stood here before, and never nothing, which a sum would read as 0.
        if (cell.unreadable !== null) cell.value = content.stands ?? CellError.of("#NAME?");
      } else {
        cell.formula = null;
        cell.value = content.value;
      }
      this.uses(held, row, column);
    }
    const follows = this.follow([...before.keys()]).filter((c) => !before.has(c.cell as Worked));
    for (const cell of before.keys()) if (cell.formula !== null) this.answer(cell);
    const changed = [...before].flatMap(([cell, was]) => (same(was, cell.value) ? [] : [{ cell, before: was }]));
    changed.push(...(follows as typeof changed));
    this.mark(changed);
    return changed;
  }
  /** What Omnie can't work out and reads one of these is out of date. */
  private mark(changed: readonly Changed[]): void {
    for (const c of changed) for (const user of this.users(c.cell) as Worked[]) if (user.unreadable !== null) user.outdated = true;
  }
  /** Give a cell another look, by its number in the file's list; what it holds stays. */
  dress(sheet: number, row: number, column: number, style: number): void {
    const held = this.at(sheet);
    const cell = held.cells.get(key(row, column)) ?? (this.load(sheet, row, column, { value: null, style }) as Worked);
    cell.style = style;
    this.uses(held, row, column);
  }
  private follow(from: readonly Worked[]): Changed[] {
    const touched = this.reached([...from, ...this.volatile]) as Set<Worked>;
    for (const v of this.volatile) touched.add(v);
    const before = [...touched].map((cell) => ({ cell, before: cell.value }));
    for (const cell of touched) cell.state = "changed";
    for (const cell of touched) this.answer(cell);
    return before.filter((c) => !same(c.before, c.cell.value));
  }
  /** What today's date and its kin say now, and all that rests on them. */
  refresh(): Changed[] {
    const changed = this.follow([]);
    this.mark(changed);
    return changed;
  }
  /** Work everything out afresh. */
  recalculate(): void {
    const all = [...this.formulas()] as Worked[];
    for (const cell of all) cell.state = "changed";
    for (const cell of all) this.answer(cell);
  }

  /** What a formula would give in a cell, with nothing put there; null where Omnie can't read it. */
  ask(sheet: number, row: number, column: number, formula: string): Value {
    const cell: Worked = {
      sheet,
      row,
      column,
      formula,
      value: null,
      style: 0,
      array: false,
      unreadable: null,
      outdated: false,
      tree: null,
      reads: [],
      volatile: false,
      state: "changed",
    };
    this.readInto(cell);
    return cell.unreadable === null ? this.answer(cell) : null;
  }

  // ── Working out ─────────────────────────────────────────────────────────────────────────────────────────────────────

  /** A cell's answer, worked out now if something under it has changed. */
  answer(given: Cell): Value {
    const cell = given as Worked;
    if (cell.formula === null || cell.state === "known") return cell.value;
    if (cell.state === "working") return CellError.of("#REF!");
    if (!cell.tree) {
      // Not known here: it keeps the answer it has, and `mark` says when that is out of date.
      cell.state = "known";
      return cell.value;
    }
    cell.state = "working";
    const whole = this.inWhole;
    this.inWhole = 0;
    let answer: Value;
    try {
      answer = single(this.one(this.evaluate(cell.tree, cell), cell)) ?? 0;
      if (typeof answer === "number" && !Number.isFinite(answer)) answer = CellError.of("#NUM!");
    } catch (e) {
      if (e instanceof Fault) answer = e.error;
      else if (e instanceof RangeError) answer = CellError.of("#NUM!");
      else throw e;
    } finally {
      this.inWhole = whole;
    }
    cell.state = "known";
    cell.outdated = false;
    const stands = this.standing.get(cell);
    cell.value = stands && stands.formula === cell.formula && same(answer, stands.omnie) ? stands.excel : answer;
    return cell.value;
  }

  /** An area where one value is asked for: the cell on the formula's own row or column. An array formula keeps it whole. */
  private one(v: Value | Grid, cell: Cell): Value | Grid {
    if (!(v instanceof Area) || cell.array || this.inWhole > 0) return v;
    if (v.single) return v.at(0, 0);
    if (v.columns === 1 && cell.row >= v.row && cell.row < v.row + v.rows) return v.at(cell.row - v.row, 0);
    if (v.rows === 1 && cell.column >= v.column && cell.column < v.column + v.columns) return v.at(0, cell.column - v.column);
    return CellError.of("#VALUE!");
  }

  /** The area a part of a formula names, not its values: what a range's ends and OFFSET need. */
  private place(node: Node, cell: Worked): Value | Grid {
    switch (node.kind) {
      case "reference": {
        const areas = this.areasOf(node, cell.sheet) ?? [];
        return areas.length === 1 ? (areas[0] as Area) : new Areas(areas);
      }
      case "table":
        return this.tableArea(node.table, node.part, cell);
      case "group":
        return this.place(node.inner, cell);
      default:
        return this.evaluate(node, cell);
    }
  }

  private evaluate(node: Node, cell: Worked): Value | Grid {
    switch (node.kind) {
      case "value":
        return node.value;
      case "nothing":
        return null;
      case "array":
        return new ArrayGrid(node.rows);
      case "group":
        return this.evaluate(node.inner, cell);
      case "reference":
      case "table": {
        const at = this.place(node, cell);
        return at instanceof Area && at.single ? at.at(0, 0) : at;
      }
      case "union":
        return new Areas(node.parts.map((p) => this.place(p, cell)).filter(isGrid));
      case "span": {
        const [a, b] = [this.place(node.left, cell), this.place(node.right, cell)];
        if (!(a instanceof Area && b instanceof Area)) return CellError.of("#REF!");
        const [row, column] = [Math.min(a.row, b.row), Math.min(a.column, b.column)];
        const [toRow, toColumn] = [Math.max(a.row + a.rows, b.row + b.rows), Math.max(a.column + a.columns, b.column + b.columns)];
        return new Area(this, a.sheet, row, column, toRow - row, toColumn - column);
      }
      case "minus":
      case "percent":
        return mapped(this.one(this.evaluate(node.inner, cell), cell), (v) => {
          const n = toNumber(v);
          return isError(n) ? n : node.kind === "minus" ? -n : n / 100;
        });
      case "operation":
        return paired(this.one(this.evaluate(node.left, cell), cell), this.one(this.evaluate(node.right, cell), cell), (a, b) =>
          operate(node.sign, a, b),
        );
      case "call":
        return this.call(node.name, node.args, cell);
      case "name":
        // `known` put every name's formula in its place.
        return CellError.of("#NAME?");
    }
  }

  private call(name: string, args: readonly Node[], cell: Worked): Value | Grid {
    if (OWN.has(name)) return this.own(name, args, cell);
    const f = FUNCTIONS.get(name);
    if (!f) return CellError.of("#NAME?");
    const whole = WHOLE.has(name) ? 1 : 0;
    this.inWhole += whole;
    let given: Argument[];
    try {
      given = args.map((a) => (a.kind === "nothing" ? undefined : this.place(a, cell)));
    } finally {
      this.inWhole -= whole;
    }
    const alone = NO_AREA.get(name) ?? 0;
    given = given.map((g, i) => (i < alone && g instanceof Area ? (g.single ? g.at(0, 0) : CellError.of("#VALUE!")) : g));
    if (ONE_BY_ONE.has(name)) given = given.map((g) => (g === undefined ? g : this.one(g, cell)));
    if (!TAKES_ERRORS.has(name)) for (const g of given) if (isError(g)) return g;
    return ONE_BY_ONE.has(name) ? oneByOne(f, given) : f(...given);
  }

  private own(name: string, args: readonly Node[], cell: Worked): Value | Grid {
    const given = (i: number): Value | Grid => {
      const a = args[i];
      return a ? this.evaluate(a, cell) : null;
    };
    const has = (i: number) => i < args.length;
    const at = (i: number): Value | Grid => {
      const a = args[i];
      return a ? this.place(a, cell) : null;
    };
    /** An argument's value, an error in it given back rather than ending the formula. */
    const tried = (i: number): Value | Grid => {
      try {
        return this.one(given(i), cell);
      } catch (e) {
        if (e instanceof Fault) return e.error;
        throw e;
      }
    };
    switch (name) {
      case "IF": {
        const test = this.one(given(0), cell);
        if (isGrid(test) && test.rows * test.columns > 1) {
          const [yes, no] = [has(1) ? given(1) : true, has(2) ? given(2) : false];
          const pickedFrom = (from: Value | Grid) => paired(test, from, (_, v) => v);
          const [a, b] = [pickedFrom(yes), pickedFrom(no)];
          return paired(
            paired(test, a, (t, v) => (toBoolean(t) === true ? v : null)),
            paired(test, b, (t, v) => (toBoolean(t) === true ? null : v)),
            (x, y) => (x === null ? y : x),
          );
        }
        const truth = toBoolean(single(test));
        if (isError(truth)) return truth;
        if (truth) return has(1) ? given(1) : true;
        return has(2) ? given(2) : false;
      }
      case "IFS":
        for (let i = 0; i < args.length; i += 2) {
          const truth = toBoolean(single(this.one(given(i), cell)));
          if (isError(truth)) return truth;
          if (truth) return given(i + 1);
        }
        return CellError.of("#N/A");
      case "IFERROR": {
        const v = tried(0);
        if (isGrid(v) && v.rows * v.columns > 1) return mapped(v, (x) => (isError(x) ? single(given(1)) : x));
        return isError(single(v)) ? given(1) : v;
      }
      case "IFNA": {
        const v = tried(0);
        return single(v) === CellError.of("#N/A") ? given(1) : v;
      }
      case "SWITCH": {
        const v = single(this.one(given(0), cell));
        if (isError(v)) return v;
        let i = 1;
        for (; i + 1 < args.length; i += 2) if (compare(v, single(given(i))) === 0) return given(i + 1);
        return has(i) ? given(i) : CellError.of("#N/A");
      }
      case "CHOOSE": {
        const i = Math.trunc(numberOf(this.one(given(0), cell)));
        return i >= 1 && has(i) ? at(i) : CellError.of("#VALUE!");
      }
      case "ROW":
      case "COLUMN": {
        const down = name === "ROW";
        if (!has(0)) return (down ? cell.row : cell.column) + 1;
        const a = at(0);
        if (!(a instanceof Area)) return CellError.of("#VALUE!");
        const g = a.used();
        const numbers = Array.from({ length: down ? g.rows : g.columns }, (_, i) => (down ? g.row : g.column) + 1 + i);
        return numbers.length === 1 ? (numbers[0] ?? 1) : new ArrayGrid(down ? numbers.map((n) => [n]) : [numbers]);
      }
      case "OFFSET": {
        const a = at(0);
        if (!(a instanceof Area)) return CellError.of("#VALUE!");
        const size = (i: number, otherwise: number) => (has(i) && args[i]?.kind !== "nothing" ? Math.trunc(numberOf(given(i))) : otherwise);
        const [row, column] = [a.row + size(1, 0), a.column + size(2, 0)];
        const [rows, columns] = [size(3, a.rows), size(4, a.columns)];
        if (row < 0 || column < 0 || rows < 1 || columns < 1) return CellError.of("#REF!");
        return new Area(this, a.sheet, row, column, rows, columns);
      }
      case "INDIRECT": {
        try {
          const node = parse(textOf(given(0)));
          const areas = node.kind === "reference" ? this.areasOf(node, cell.sheet) : null;
          return areas?.[0] ?? CellError.of("#REF!");
        } catch (e) {
          if (e instanceof UnreadableError) return CellError.of("#REF!");
          throw e;
        }
      }
      case "SUBTOTAL": {
        const kind = Math.trunc(numberOf(this.one(given(0), cell)));
        const total = FUNCTIONS.get(TOTALS[kind % 100] ?? "");
        if (!total) return CellError.of("#VALUE!");
        const seen = args.slice(1).map((_, i) => {
          const a = at(i + 1);
          if (!(a instanceof Area)) return a;
          const { hidden, filtered } = this.at(a.sheet);
          const values: Value[] = [];
          for (const c of a.cells()) {
            // Another subtotal is of numbers already counted.
            if (c.formula !== null && /^SUBTOTAL\(/i.test(c.formula)) continue;
            if (hidden.has(c.row) && (kind > 100 || filtered)) continue;
            values.push(this.answer(c));
          }
          return new ArrayGrid([values]);
        });
        return total(...seen);
      }
      case "TODAY":
        return Math.floor(this.clock());
      case "NOW":
        return this.clock();
      case "ISREF":
        return args[0]?.kind === "reference";
      default: {
        // ISFORMULA
        const a = at(0);
        return a instanceof Area && this.cell(a.sheet, a.row, a.column)?.formula != null;
      }
    }
  }
  private clock(): number {
    if (this.now !== null) return this.now;
    const d = new Date();
    return serialOf(d.getFullYear(), d.getMonth(), d.getDate()) + (d.getHours() * 3600 + d.getMinutes() * 60 + d.getSeconds()) / 86_400;
  }
}

function operate(sign: string, a: Value, b: Value): Value {
  if (isError(a)) return a;
  if (isError(b)) return b;
  if (sign === "&") return String(toText(a)) + String(toText(b));
  if ("+-*/^".includes(sign)) {
    const [x, y] = [toNumber(a), toNumber(b)];
    if (isError(x)) return x;
    if (isError(y)) return y;
    switch (sign) {
      case "+":
      case "-": {
        const v = sign === "+" ? x + y : x - y;
        // What is left of two numbers that only differ in their last bits is nothing, as in Excel: 0.3-0.1-0.2 is 0.
        return Math.abs(v) < 1e-15 * Math.max(Math.abs(x), Math.abs(y)) ? 0 : v;
      }
      case "*":
        return x * y;
      case "/":
        return y === 0 ? CellError.of("#DIV/0!") : x / y;
      default: {
        const v = x ** y;
        return Number.isFinite(v) ? v : CellError.of("#NUM!");
      }
    }
  }
  const order = compare(a, b);
  switch (sign) {
    case "=":
      return order === 0;
    case "<>":
      return order !== 0;
    case "<":
      return order < 0;
    case ">":
      return order > 0;
    case "<=":
      return order <= 0;
    default:
      return order >= 0;
  }
}
