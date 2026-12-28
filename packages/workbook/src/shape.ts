import { ANCHOR, anchorAt, type ChartSpot, chartIn, chartXml, type MadeChart, NO_DRAWING, withAnchor } from "./chart.ts";
import { cellName, copied, MAX_COLUMNS, MAX_ROWS, type Reference, rewritten, tokens } from "./formula.ts";
import { type Marking, marked, withLook } from "./marks.ts";
import { type Block, blockOf, placeOf, type Relation, relations, relationsPart, type Texts } from "./parts.ts";
import { attribute, element, elementPattern, elements, escaped, numberAttribute, unescaped } from "./xml.ts";

// A workbook given another shape: rows and columns put in or taken out, sheets added, named anew, copied, moved or removed.
// It is done in the file's own XML, and the book is then read again from it, so what is shown is what is saved. Everything
// that names a cell moves with it: formulas in every sheet, names, merged cells, rules, lists to choose from, comments,
// pictures, charts, tables, what is printed. Where Omnie can't do that whole, it refuses, and nothing is changed.

export type Axis = "row" | "column";
export type Shape =
  | { readonly kind: "insert" | "remove"; readonly sheet: number; readonly axis: Axis; readonly at: number; readonly count: number }
  | { readonly kind: "add-sheet"; readonly name: string; readonly at: number }
  | { readonly kind: "copy-sheet"; readonly sheet: number; readonly name: string }
  | { readonly kind: "rename-sheet"; readonly sheet: number; readonly name: string }
  | { readonly kind: "remove-sheet"; readonly sheet: number }
  | { readonly kind: "move-sheet"; readonly sheet: number; readonly to: number }
  | Charts
  | Marking;
/** A chart put on a sheet, or one of its charts (by its number there) moved, written anew or taken off. */
export type Charts =
  | ({ readonly kind: "add-chart"; readonly sheet: number; readonly chart: MadeChart } & ChartSpot)
  | ({ readonly kind: "place-chart"; readonly sheet: number; readonly nth: number } & ChartSpot)
  | { readonly kind: "set-chart"; readonly sheet: number; readonly nth: number; readonly chart: MadeChart }
  | { readonly kind: "remove-chart"; readonly sheet: number; readonly nth: number };
export type Lines = Extract<Shape, { axis: Axis }>;

/** Why a workbook isn't given another shape. "array": a formula that fills several cells would be cut; "table": a table's
 * columns or its head would; "pivot": a pivot table would; "macros": its programs are tied to the sheet; "room": what is there would be pushed off the sheet; "name": no
 * sheet can be called that, or another is; "last": the only sheet to see. */
export type ShapeProblem = "array" | "table" | "pivot" | "macros" | "room" | "name" | "last";
export class ShapeError extends Error {
  readonly problem: ShapeProblem;
  /** What is in the way: a table's name, a range. */
  readonly what: string;
  constructor(problem: ShapeProblem, what = "") {
    super(problem);
    this.name = "ShapeError";
    this.problem = problem;
    this.what = what;
  }
}

/** What the new lines take after, read from the book beforehand. */
export interface Hints {
  /** The row or column they look like, as it is numbered before. */
  readonly model: number | null;
  /** Where the lists begin that end right before the new lines and are summed right after them: they take the new ones in. */
  readonly lists: ReadonlySet<number>;
}

interface Place {
  readonly row: number;
  readonly column: number;
}

/** Whether a run that ends right before new lines takes them in: "as-list" where it is a list summed right after them,
 * "with-looks" also where they take after its last line. */
type Grows = "never" | "as-list" | "with-looks";

/** Where each row, or each column, of the sheet goes. */
class Shift {
  readonly axis: Axis;
  readonly at: number;
  readonly count: number;
  readonly insert: boolean;
  readonly model: number | null;
  private readonly lists: ReadonlySet<number>;
  constructor(op: Lines, hints: Hints) {
    this.axis = op.axis;
    this.at = op.at;
    this.count = op.count;
    this.insert = op.kind === "insert";
    this.model = hints.model;
    this.lists = hints.lists;
  }
  private get most(): number {
    return (this.axis === "row" ? MAX_ROWS : MAX_COLUMNS) - 1;
  }
  /** Where a line goes; null where it is taken out. */
  line(i: number): number | null {
    if (i < this.at) return i;
    if (this.insert) return i + this.count;
    return i < this.at + this.count ? null : i - this.count;
  }
  /** Where it goes, or the line that comes in its place. */
  near(i: number): number {
    return this.line(i) ?? this.at;
  }
  /** What becomes of a run of lines, both ends in it; null where none is left. */
  span(from: number, to: number, grows: Grows = "never"): readonly [number, number] | null {
    if (this.insert) {
      const more = to === this.at - 1 && grows !== "never" && (this.lists.has(from) || (grows === "with-looks" && this.model === to));
      return [this.near(from), Math.min(this.most, more ? to + this.count : (this.line(to) ?? to))];
    }
    const a = this.near(from);
    const b = to < this.at ? to : to < this.at + this.count ? this.at - 1 : to - this.count;
    // A run to the sheet's very foot goes on to it.
    return a > b ? null : [a, to === this.most ? to : b];
  }
  place(p: Place): Place | null {
    const i = this.line(this.axis === "row" ? p.row : p.column);
    return i === null ? null : this.axis === "row" ? { ...p, row: i } : { ...p, column: i };
  }
  block(b: Block, grows: Grows = "never"): Block | null {
    if (this.axis === "row") {
      const s = this.span(b.fromRow, b.toRow, grows);
      return s && { ...b, fromRow: s[0], toRow: s[1] };
    }
    const s = this.span(b.fromColumn, b.toColumn, grows);
    return s && { ...b, fromColumn: s[0], toColumn: s[1] };
  }
  /** A range as the file writes it: "A1:B2". */
  range(ref: string, grows: Grows = "never"): string | null {
    const b = blockOf(ref);
    if (!b) return ref;
    const now = this.block(b, grows);
    return now && rangeOf(now, !ref.includes(":"));
  }
  /** Several of them, with spaces between. */
  ranges(all: string, grows: Grows = "never"): string | null {
    const now = all.split(/\s+/).flatMap((r) => this.range(r, grows) ?? []);
    return now.length === 0 ? null : now.join(" ");
  }
  reference(r: Reference): Reference | null {
    if (r.whole === (this.axis === "row" ? "columns" : "rows")) return r;
    const [a, b] = this.axis === "row" ? [r.from.row, r.to.row] : [r.from.column, r.to.column];
    const now = r.single ? this.line(a) : this.span(Math.min(a, b), Math.max(a, b), "as-list");
    if (now === null) return null;
    const [low, high] = typeof now === "number" ? [now, now] : now;
    const [from, to] = a <= b ? [low, high] : [high, low];
    if (from === a && to === b) return r;
    return this.axis === "row"
      ? { ...r, from: { ...r.from, row: from }, to: { ...r.to, row: to } }
      : { ...r, from: { ...r.from, column: from }, to: { ...r.to, column: to } };
  }
  /** Whether it goes through the middle of this block, not past it. */
  cuts(b: Block): boolean {
    const [from, to] = this.axis === "row" ? [b.fromRow, b.toRow] : [b.fromColumn, b.toColumn];
    if (this.insert) return this.at > from && this.at <= to;
    const end = this.at + this.count - 1;
    return this.at <= to && end >= from && !(this.at <= from && end >= to);
  }
  touches(b: Block): boolean {
    const [from, to] = this.axis === "row" ? [b.fromRow, b.toRow] : [b.fromColumn, b.toColumn];
    return this.insert ? this.cuts(b) : this.at <= to && this.at + this.count - 1 >= from;
  }
}
const rangeOf = (b: Block, one = false) =>
  cellName(b.fromRow, b.fromColumn) +
  (one && b.fromRow === b.toRow && b.fromColumn === b.toColumn ? "" : `:${cellName(b.toRow, b.toColumn)}`);

/** Where a cell goes: what stood there before, to where it stands after. */
export function placed(op: Shape): (sheet: number, row: number, column: number) => (Place & { readonly sheet: number }) | null {
  if (op.kind === "insert" || op.kind === "remove") {
    const shift = new Shift(op, { model: null, lists: new Set() });
    return (sheet, row, column) => {
      const now = sheet === op.sheet ? shift.place({ row, column }) : { row, column };
      return now && { sheet, ...now };
    };
  }
  return (sheet, row, column) => {
    const now = sheetNow(op, sheet);
    return now === null ? null : { sheet: now, row, column };
  };
}
/** Where a sheet goes. */
export function sheetNow(op: Shape, sheet: number): number | null {
  switch (op.kind) {
    case "add-sheet":
      return sheet >= op.at ? sheet + 1 : sheet;
    case "copy-sheet":
      return sheet > op.sheet ? sheet + 1 : sheet;
    case "remove-sheet":
      return sheet === op.sheet ? null : sheet > op.sheet ? sheet - 1 : sheet;
    case "move-sheet": {
      if (sheet === op.sheet) return op.to;
      const without = sheet > op.sheet ? sheet - 1 : sheet;
      return without >= op.to ? without + 1 : without;
    }
    default:
      return sheet;
  }
}

// ── XML ─────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** An element's attributes with one of them another; null takes it away. */
function having(attributes: string, name: string, value: string | number | null): string {
  const without = attributes.replace(new RegExp(`\\s+${name}\\s*=\\s*(?:"[^"]*"|'[^']*')`), "");
  return value === null ? without : ` ${name}="${escaped(String(value))}"${without}`;
}
/** Every element of this name with other attributes; null takes the whole element away. */
function each(xml: string, name: string, change: (attributes: string, inside: string) => string | null): string {
  if (!xml.includes(name)) return xml;
  return xml.replace(new RegExp(elementPattern(name).source, "g"), (whole, given: string | undefined, inside: string | undefined) => {
    const attributes = given ?? "";
    const now = change(attributes, inside ?? "");
    if (now === null) return "";
    if (now === attributes) return whole;
    const start = (/^<(?:\w+:)?\w+/.exec(whole)?.[0] ?? "").length;
    return whole.slice(0, start) + now + whole.slice(start + attributes.length);
  });
}
/** An element that only holds others: its count right again, and gone where it holds none. */
function recounted(xml: string, holder: string, held: string): string {
  if (!xml.includes(holder)) return xml;
  return xml.replace(new RegExp(elementPattern(holder).source, "g"), (whole, given: string | undefined, inside: string | undefined) => {
    const count = [...elements(inside ?? "", held)].length;
    if (count === 0) return "";
    const attributes = given ?? "";
    if (attribute(attributes, "count") === null) return whole;
    const start = (/^<(?:\w+:)?\w+/.exec(whole)?.[0] ?? "").length;
    return whole.slice(0, start) + having(attributes, "count", count) + whole.slice(start + attributes.length);
  });
}
/** The formulas standing in elements of these names. */
const formulasIn = (xml: string, change: (formula: string) => string): string =>
  xml.replace(
    /(<((?:\w+:)?(?:f|formula|formula1|formula2))(?:\s[^>]*[^/>])?>)([^<]+)(<\/\2>)/g,
    (whole, open: string, _, inside: string, end) => {
      const was = unescaped(inside);
      const now = change(was);
      return now === was ? whole : `${open}${escaped(now)}${end}`;
    },
  );

/** A formula as it reads after the change, written on the sheet `home` (its name, in small letters). */
type Change = (formula: string, home: string | null) => string;

// ── The sheets ──────────────────────────────────────────────────────────────────────────────────────────────────────

interface Listed {
  /** Its place in the workbook's own list, where a sheet that is only a chart has one too. */
  readonly nth: number;
  readonly name: string;
  readonly attributes: string;
  readonly part: string;
  readonly hidden: boolean;
}

class Shaping {
  readonly changes = new Map<string, string | null>();
  private readonly from: Texts;
  readonly top: string;
  workbook = "";
  related: Map<string, Relation> = new Map();
  sheets: readonly Listed[] = [];

  constructor(from: Texts, top: string) {
    this.from = from;
    this.top = top;
  }
  async read(): Promise<this> {
    this.workbook = await this.text(this.top);
    this.related = await relations(this.texts, this.top);
    this.sheets = [...elements(element(this.workbook, "sheets")?.inside ?? "", "sheet")].flatMap(({ attributes }, nth) => {
      const to = this.related.get(attribute(attributes, "\\w+:id") ?? "");
      return to?.type === "worksheet"
        ? [
            {
              nth,
              name: attribute(attributes, "name") ?? "",
              attributes,
              part: to.part,
              hidden: (attribute(attributes, "state") ?? "visible") !== "visible",
            },
          ]
        : [];
    });
    return this;
  }
  readonly texts: Texts = {
    names: () => [...new Set([...this.from.names(), ...this.changes.keys()])].filter((n) => this.changes.get(n) !== null),
    text: (name) => this.text(name),
  };
  async text(name: string): Promise<string> {
    return this.changes.has(name) ? (this.changes.get(name) ?? "") : this.from.text(name);
  }
  async change(name: string, how: (xml: string) => string): Promise<void> {
    const was = await this.text(name);
    const now = how(was);
    if (now !== was) this.changes.set(name, now);
  }
  sheet(index: number): Listed {
    const s = this.sheets[index];
    if (!s) throw new RangeError(`no sheet ${index}`);
    return s;
  }

  /** Every formula there is, everywhere but in the cells and rules of `but`, which its own shift has seen to. */
  async formulas(change: Change, but: string | null, concerns: (xml: string) => boolean): Promise<void> {
    for (const s of this.sheets) {
      const home = s.name.toLowerCase();
      if (s.part !== but)
        await this.change(s.part, (xml) =>
          concerns(xml)
            ? linked(
                ruled(
                  cellsWith(xml, (f) => change(f, home)),
                  (f) => change(f, home),
                ),
                (f) => change(f, home),
              )
            : xml,
        );
      else await this.change(s.part, (xml) => linked(xml, (f) => change(f, home)));
      for (const r of (await relations(this.texts, s.part)).values())
        if (r.type === "table")
          await this.change(r.part, (xml) =>
            formulasIn(xml, (f) => change(f, home)).replace(
              CALCULATED,
              (_, open: string, _name, inside: string, end: string) => open + escaped(change(unescaped(inside), home)) + end,
            ),
          );
    }
    // Charts, text boxes and buttons say the sheet in each of their formulas.
    for (const name of this.texts.names()) {
      if (/\/chart(?:Ex)?\d*\.xml$/i.test(name)) await this.change(name, (xml) => formulasIn(xml, (f) => change(f, null)));
      if (/\/ctrlProps\/|\/drawing\d*\.xml$/i.test(name)) await this.change(name, (xml) => formulasSaid(xml, (f) => change(f, null)));
    }
  }
  /** The names the workbook gives to cells. One of Excel's own (what is printed) goes where nothing is left of it. */
  names(change: (formula: string, home: string | null) => string): void {
    this.workbook = this.workbook.replace(
      new RegExp(elementPattern("definedName").source, "g"),
      (whole, given: string | undefined, inside: string | undefined) => {
        const was = unescaped(inside ?? "");
        const now = change(was, null);
        if (now === was) return whole;
        if (now.includes("#REF!") && (attribute(given ?? "", "name") ?? "").startsWith("_xlnm")) return "";
        const start = whole.indexOf(">") + 1;
        return whole.slice(0, start) + escaped(now) + whole.slice(whole.lastIndexOf("</"));
      },
    );
    this.workbook = recounted(this.workbook, "definedNames", "definedName");
  }
  done(): Map<string, string | null> {
    this.changes.set(this.top, this.workbook);
    return this.changes;
  }
}
const CALCULATED = /(<((?:\w+:)?(?:calculatedColumnFormula|totalsRowFormula))(?:\s[^>]*)?>)([^<]*)(<\/\2>)/g;

/** Links to a place in the workbook. */
const linked = (xml: string, change: (formula: string) => string): string =>
  each(/linkedCell|listFillRange/.test(xml) ? formulasSaid(xml, change) : xml, "hyperlink", (attributes) => {
    const to = attribute(attributes, "location");
    if (to === null) return attributes;
    const now = change(to);
    return now === to || now.includes("#REF!") ? attributes : having(attributes, "location", now);
  });
/** The formulas standing in attributes: the cell a text box shows, the one a button writes in. */
const formulasSaid = (xml: string, change: (formula: string) => string): string =>
  xml.replace(
    /(\s(?:textlink|linkedCell|listFillRange|fmla\w+)=")([^"]+)(")/g,
    (_, a: string, f: string, b: string) => a + escaped(change(unescaped(f))) + b,
  );
/** What a sheet's rules, its lists to choose from and its small charts read. */
const ruled = (xml: string, change: (formula: string) => string): string => {
  const cut = xml.search(/<\/(?:\w+:)?sheetData>|<(?:\w+:)?sheetData\s*\/>/);
  return cut < 0 ? xml : xml.slice(0, cut) + formulasIn(xml.slice(cut), change);
};

const CELL = elementPattern("c");
const ROW = elementPattern("row");
const FORMULA = elementPattern("f");
type Shared = Map<string, { readonly formula: string; readonly row: number; readonly column: number }>;

/** A cell's formula written out with this change; one that was shared among cells becomes each one's own. */
function ownFormula(inside: string, at: Place, shared: Shared, change: (formula: string) => string, shift: Shift | null): string {
  if (!inside.includes("<")) return inside;
  FORMULA.lastIndex = 0;
  const found = FORMULA.exec(inside);
  if (!found) return inside;
  const [whole, given = "", said = ""] = found;
  const p = /^<(\w+:)?/.exec(whole)?.[1] ?? "";
  const type = attribute(given, "t");
  let formula = unescaped(said);
  let attributes = given;
  if (type === "shared") {
    const group = attribute(given, "si") ?? "";
    const first = shared.get(group);
    if (formula !== "") shared.set(group, { formula, ...at });
    else if (first) formula = copied(first.formula, at.row - first.row, at.column - first.column);
    attributes = "";
  } else if (shift && (type === "array" || type === "dataTable")) {
    const ref = attribute(given, "ref") ?? "";
    const block = blockOf(ref);
    if (block && (type === "array" ? shift.cuts(block) : shift.touches(block))) throw new ShapeError("array", ref);
    attributes = having(attributes, "ref", shift.range(ref));
    for (const input of ["r1", "r2"]) {
      const reads = attribute(attributes, input);
      const now = reads === null ? null : shift.range(reads);
      if (reads !== null && now === null) throw new ShapeError("array", reads);
      if (now !== null) attributes = having(attributes, input, now);
    }
  }
  const now = formula === "" ? "" : escaped(change(formula));
  const written = now === "" ? `<${p}f${attributes}/>` : `<${p}f${attributes}>${now}</${p}f>`;
  return inside.slice(0, found.index) + written + inside.slice(found.index + whole.length);
}

/** A sheet's cells with this change to their formulas, each where it was. */
function cellsWith(xml: string, change: (formula: string) => string): string {
  const shared: Shared = new Map();
  return xml.replace(CELL, (whole, given: string | undefined, inside: string | undefined) => {
    if (!inside?.includes("<")) return whole;
    const at = placeOf(attribute(given ?? "", "r") ?? "");
    if (!at) return whole;
    const now = ownFormula(inside, at, shared, change, null);
    return now === inside
      ? whole
      : whole.slice(0, whole.length - inside.length - endOf(whole)) + now + whole.slice(whole.length - endOf(whole));
  });
}
const endOf = (whole: string) => whole.length - whole.lastIndexOf("</");

// ── Rows and columns ────────────────────────────────────────────────────────────────────────────────────────────────

/** A sheet's rows with some put in or taken out, or the same for its columns. */
function rowsShifted(xml: string, shift: Shift, change: (formula: string) => string): string {
  const shared: Shared = new Map();
  const p = /<(\w+:)?sheetData/.exec(xml)?.[1] ?? "";
  const lines: { readonly row: number; readonly attributes: string; readonly cells: string }[] = [];
  /** What the model row gives the new ones: its height, and its cells' looks. */
  let after = { attributes: "", cells: [] as { readonly column: number; readonly style: string }[] };
  let row = -1;
  for (const line of (element(xml, "sheetData")?.inside ?? "").matchAll(ROW)) {
    const about = line[1] ?? "";
    row = (numberAttribute(about, "r") ?? row + 2) - 1;
    const kept = having(having(about, "r", null), "spans", null);
    const looks: { column: number; style: string }[] = [];
    const cells: { readonly column: number; readonly xml: string }[] = [];
    let column = -1;
    for (const c of (line[2] ?? "").matchAll(CELL)) {
      const given = c[1] ?? "";
      column = placeOf(attribute(given, "r") ?? "")?.column ?? column + 1;
      // Read even where it is taken out: others may have their formula from it.
      const inside = ownFormula(c[2] ?? "", { row, column }, shared, change, shift);
      const style = attribute(given, "s");
      if (style !== null) looks.push({ column, style });
      const to = shift.place({ row, column });
      if (to) {
        const attributes = having(given, "r", cellName(to.row, to.column));
        cells.push({ column: to.column, xml: c[2] === undefined ? `<${p}c${attributes}/>` : `<${p}c${attributes}>${inside}</${p}c>` });
      }
    }
    if (shift.insert && shift.axis === "row" && row === shift.model)
      after = {
        attributes: ["hidden", "collapsed", "thickTop", "thickBot"].reduce((a, name) => having(a, name, null), kept),
        cells: looks,
      };
    if (shift.insert && shift.axis === "column") {
      const look = looks.find((l) => l.column === shift.model);
      if (look)
        for (let i = 0; i < shift.count; i += 1)
          cells.push({ column: shift.at + i, xml: `<${p}c r="${cellName(row, shift.at + i)}" s="${look.style}"/>` });
      cells.sort((a, b) => a.column - b.column);
    }
    const to = shift.axis === "row" ? shift.line(row) : row;
    if (to !== null) lines.push({ row: to, attributes: kept, cells: cells.map((c) => c.xml).join("") });
  }
  if (shift.insert && shift.axis === "row" && (after.attributes !== "" || after.cells.length > 0))
    for (let i = 0; i < shift.count; i += 1)
      lines.push({
        row: shift.at + i,
        attributes: after.attributes,
        cells: after.cells.map((c) => `<${p}c r="${cellName(shift.at + i, c.column)}" s="${c.style}"/>`).join(""),
      });
  const all = lines
    .sort((a, b) => a.row - b.row)
    .map((l) => `<${p}row r="${l.row + 1}"${l.attributes}${l.cells === "" ? "/>" : `>${l.cells}</${p}row>`}`)
    .join("");
  const [start, end] = [xml.search(/<(?:\w+:)?sheetData[\s>/]/), /<\/(?:\w+:)?sheetData>|<(?:\w+:)?sheetData\s*\/>/.exec(xml)];
  if (start < 0 || !end) return xml;
  return `${xml.slice(0, start)}<${p}sheetData>${all}</${p}sheetData>${xml.slice(end.index + end[0].length)}`;
}

/** The widths and looks of whole columns. */
function columnsShifted(xml: string, shift: Shift): string {
  const cols = element(xml, "cols");
  if (!cols) return xml;
  const p = /<(\w+:)?cols/.exec(xml)?.[1] ?? "";
  const now: { readonly from: number; readonly to: number; readonly about: string }[] = [];
  let model: string | null = null;
  for (const c of elements(cols.inside, "col")) {
    const [from, to] = [(numberAttribute(c.attributes, "min") ?? 1) - 1, (numberAttribute(c.attributes, "max") ?? 1) - 1];
    const about = having(having(c.attributes, "min", null), "max", null);
    if (shift.model !== null && shift.model >= from && shift.model <= to) model = having(having(about, "hidden", null), "collapsed", null);
    // Parted where the new ones go in: they are said on their own.
    const parts: [number, number][] =
      shift.insert && from < shift.at && to >= shift.at
        ? [
            [from, shift.at - 1],
            [shift.at, to],
          ]
        : [[from, to]];
    for (const [a, b] of parts) {
      const [x, y] = [shift.near(a), shift.insert ? shift.near(b) : (shift.span(a, b)?.[1] ?? -1)];
      if (y >= x) now.push({ from: x, to: Math.min(y, MAX_COLUMNS - 1), about });
    }
  }
  if (shift.insert && model !== null) now.push({ from: shift.at, to: shift.at + shift.count - 1, about: model });
  const said = now
    .filter((c) => c.from <= c.to)
    .sort((a, b) => a.from - b.from)
    .map((c) => `<${p}col min="${c.from + 1}" max="${c.to + 1}"${c.about}/>`)
    .join("");
  return xml.replace(new RegExp(elementPattern("cols").source), said === "" ? "" : `<${p}cols>${said}</${p}cols>`);
}

/** Rules and lists to choose from: where they hold, and what they ask. A question is written for the first cell it holds for, so
 * where that is taken out it is asked as the next one has it. */
function rulesShifted(xml: string, shift: Shift, change: (formula: string) => string): string {
  let out = xml;
  for (const name of ["conditionalFormatting", "dataValidation"]) {
    if (!out.includes(name)) continue;
    out = out.replace(new RegExp(elementPattern(name).source, "g"), (whole, given: string | undefined) => {
      const inner = /<((?:\w+:)?sqref)>([^<]*)<\/\1>/.exec(whole);
      const was = attribute(given ?? "", "sqref") ?? inner?.[2] ?? "";
      const now = shift.ranges(was, "with-looks");
      if (now === null) return "";
      const blocks = was.split(/\s+/).flatMap((r) => blockOf(r) ?? []);
      const firstOf = (b: Block) => (shift.axis === "row" ? b.fromRow : b.fromColumn);
      const lastOf = (b: Block) => (shift.axis === "row" ? b.toRow : b.toColumn);
      const top = Math.min(...blocks.map(firstOf));
      const end = shift.at + shift.count;
      const stays = blocks.flatMap((b) => {
        const first = !shift.insert && firstOf(b) >= shift.at && firstOf(b) < end ? end : firstOf(b);
        return first <= lastOf(b) ? [first] : [];
      });
      const by = Math.min(...stays) - top;
      const asks = (f: string) =>
        change(by > 0 && Number.isFinite(by) ? copied(f, shift.axis === "row" ? by : 0, shift.axis === "row" ? 0 : by) : f);
      const said = formulasIn(whole, asks).replace(/(<(?:\w+:)?cfvo\b[^>]*?\sval=")([^"]*)(")/g, (all, a: string, f: string, b: string) =>
        /[A-Za-z]/.test(f) ? a + escaped(asks(unescaped(f))) + b : all,
      );
      return inner
        ? said.replace(inner[0], `<${inner[1]}>${now}</${inner[1]}>`)
        : said.replace(/(\ssqref=)(?:"[^"]*"|'[^']*')/, `$1"${now}"`);
    });
  }
  out = recounted(recounted(out, "dataValidations", "dataValidation"), "conditionalFormattings", "conditionalFormatting");
  if (!out.includes("sparkline")) return out;
  out = out.replace(new RegExp(elementPattern("sparklineGroup").source, "g"), (group) => {
    const now = formulasIn(group, change).replace(new RegExp(elementPattern("sparkline").source, "g"), (whole) => {
      const at = /<((?:\w+:)?sqref)>([^<]*)<\/\1>/.exec(whole);
      const place = at && shift.ranges(at[2] ?? "");
      return place ? whole.replace(at[0], `<${at[1]}>${place}</${at[1]}>`) : "";
    });
    return /<(?:\w+:)?sparkline>/.test(now) ? now : "";
  });
  return recounted(out, "sparklineGroups", "sparklineGroup");
}

/** A filter's place, and the columns it is told by their number in it. */
function filterShifted(xml: string, shift: Shift): string {
  const sorted = (x: string) =>
    each(
      each(x, "sortState", (a) => ranged(a, "ref", shift, "with-looks")),
      "sortCondition",
      (a) => ranged(a, "ref", shift, "with-looks"),
    );
  return sorted(
    xml.replace(new RegExp(elementPattern("autoFilter").source, "g"), (whole, given: string | undefined) => {
      const was = blockOf(attribute(given ?? "", "ref") ?? "");
      const now = was && shift.block(was, "with-looks");
      if (!was || !now) return "";
      let out = whole.replace(/(\sref=)(?:"[^"]*"|'[^']*')/, `$1"${rangeOf(now)}"`);
      if (shift.axis === "column")
        out = each(out, "filterColumn", (a) => {
          const to = shift.line(was.fromColumn + (numberAttribute(a, "colId") ?? 0));
          return to === null ? null : having(a, "colId", to - now.fromColumn);
        });
      return out;
    }),
  );
}
const ranged = (attributes: string, name: string, shift: Shift, grows: Grows = "never"): string | null => {
  const was = attribute(attributes, name);
  if (was === null) return attributes;
  const now = shift.ranges(was, grows);
  return now === null ? null : now === was ? attributes : having(attributes, name, now);
};

/** Where a picture, a chart or a button is held: from one cell to another. */
function anchorsShifted(xml: string, shift: Shift): string {
  const tag = shift.axis === "row" ? "row" : "col";
  const at = (part: string) => Number(new RegExp(`<(?:\\w+:)?${tag}>(\\d+)<`).exec(part)?.[1] ?? 0);
  const put = (part: string, i: number, fresh: boolean) => {
    const moved = part.replace(new RegExp(`(<(?:\\w+:)?${tag}>)\\d+(<)`), `$1${i}$2`);
    return fresh ? moved.replace(new RegExp(`(<(?:\\w+:)?${tag}Off>)-?\\d+(<)`), "$10$2") : moved;
  };
  return xml.replace(
    /<((?:\w+:)?(?:twoCellAnchor|oneCellAnchor|anchor|objectAnchor))(\s[^>]*)?>[\s\S]*?<\/\1>/g,
    (whole, _, given: string | undefined) => {
      const kind = attribute(given ?? "", "editAs");
      if (kind === "absolute") return whole;
      const from = /<((?:\w+:)?from)>[\s\S]*?<\/\1>/.exec(whole)?.[0];
      const to = /<((?:\w+:)?to)>[\s\S]*?<\/\1>/.exec(whole)?.[0];
      if (!from) return whole;
      const start = at(from);
      let out = whole.replace(from, put(from, shift.near(start), shift.line(start) === null));
      if (to) {
        const end = at(to);
        const now = kind === "oneCell" ? end + shift.near(start) - start : shift.near(end);
        out = out.replace(to, put(to, now, kind !== "oneCell" && shift.line(end) === null));
      }
      return out;
    },
  );
}

/** The sheet the rows or columns are on. */
function sheetShifted(xml: string, shift: Shift, change: (formula: string) => string): string {
  let out = rowsShifted(xml, shift, change);
  if (shift.axis === "column") out = columnsShifted(out, shift);
  out = each(out, "dimension", (a) => ranged(a, "ref", shift, "with-looks") ?? having(a, "ref", "A1"));
  // What stays in sight, what was in sight and what was chosen.
  out = each(out, "sheetView", (a) => nearest(a, "topLeftCell", shift));
  const split = shift.axis === "row" ? "ySplit" : "xSplit";
  let still = true;
  out = each(out, "pane", (a) => {
    if (!(attribute(a, "state") ?? "").startsWith("frozen")) return nearest(a, "topLeftCell", shift);
    const lines = numberAttribute(a, split) ?? 0;
    const left =
      lines === 0
        ? 0
        : shift.insert
          ? shift.at < lines
            ? lines + shift.count
            : lines
          : lines - Math.max(0, Math.min(lines, shift.at + shift.count) - shift.at);
    const now = nearest(having(a, split, left === 0 ? null : left), "topLeftCell", shift);
    if (left !== lines && left === 0) {
      still = numberAttribute(now, "xSplit") !== null || numberAttribute(now, "ySplit") !== null;
      if (!still) return null;
      return having(now, "activePane", split === "ySplit" ? "topRight" : "bottomLeft");
    }
    return now;
  });
  if (!still) out = each(out, "selection", (a) => (attribute(a, "pane") === null ? a : null));
  out = each(out, "selection", (a) => {
    const active = nearest(a, "activeCell", shift);
    const chosen = attribute(a, "sqref");
    return chosen === null ? active : having(active, "sqref", shift.ranges(chosen) ?? attribute(active, "activeCell") ?? "A1");
  });
  out = recounted(
    each(out, "mergeCell", (a) => {
      const now = shift.block(blockOf(attribute(a, "ref") ?? "") ?? { fromRow: 0, toRow: 0, fromColumn: 0, toColumn: 0 });
      // One cell alone isn't merged with anything.
      return now === null || (now.fromRow === now.toRow && now.fromColumn === now.toColumn) ? null : having(a, "ref", rangeOf(now));
    }),
    "mergeCells",
    "mergeCell",
  );
  out = rulesShifted(out, shift, change);
  out = recounted(
    each(out, "hyperlink", (a) => ranged(a, "ref", shift)),
    "hyperlinks",
    "hyperlink",
  );
  out = filterShifted(out, shift);
  for (const name of ["protectedRange", "ignoredError"]) out = each(out, name, (a) => ranged(a, "sqref", shift, "with-looks"));
  out = recounted(recounted(out, "protectedRanges", "protectedRange"), "ignoredErrors", "ignoredError");
  const breaks = shift.axis === "row" ? "rowBreaks" : "colBreaks";
  out = out.replace(new RegExp(elementPattern(breaks).source, "g"), (whole) =>
    each(whole, "brk", (a) => {
      // A page ends before line `id`.
      const id = numberAttribute(a, "id") ?? 0;
      const now = shift.insert ? (shift.at < id ? id + shift.count : id) : id <= shift.at ? id : Math.max(shift.at, id - shift.count);
      return now === 0 ? null : having(a, "id", now);
    }),
  );
  if (out.includes(breaks)) {
    out = recounted(out, breaks, "brk");
    out = each(out, breaks, (a, inside) =>
      attribute(a, "manualBreakCount") === null
        ? a
        : having(a, "manualBreakCount", [...elements(inside, "brk")].filter((b) => attribute(b.attributes, "man") === "1").length),
    );
  }
  return anchorsShifted(out, shift);
}
const nearest = (attributes: string, name: string, shift: Shift): string => {
  const at = placeOf(attribute(attributes, name) ?? "");
  if (!at) return attributes;
  // New lines right where the view begins are in the view.
  const to = (i: number) => (shift.insert && i === shift.at ? i : shift.near(i));
  const now = shift.axis === "row" ? { ...at, row: to(at.row) } : { ...at, column: to(at.column) };
  return having(attributes, name, cellName(now.row, now.column));
};

/** Comments as older Excel draws them, and its buttons: by row and column, and by where their frame is. */
function notesDrawn(xml: string, shift: Shift): string {
  const tag = shift.axis === "row" ? "Row" : "Column";
  return xml.replace(/<v:shape\b[\s\S]*?<\/v:shape>/g, (whole) => {
    const at = new RegExp(`<x:${tag}>(\\d+)</x:${tag}>`).exec(whole);
    const was = at ? Number(at[1]) : null;
    if (was !== null && shift.line(was) === null) return "";
    let out = at && was !== null ? whole.replace(at[0], `<x:${tag}>${shift.near(was)}</x:${tag}>`) : whole;
    out = out.replace(/(<x:Anchor>)([^<]*)(<\/x:Anchor>)/, (all, open: string, inside: string, end: string) => {
      // Left column, left, top row, top, right column, right, bottom row, bottom.
      const n = inside.split(",").map(Number);
      if (n.length !== 8 || n.some(Number.isNaN)) return all;
      const [a, b] = shift.axis === "row" ? [2, 6] : [0, 4];
      const by = was === null ? shift.near(n[a] ?? 0) - (n[a] ?? 0) : shift.near(was) - was;
      n[a] = Math.max(0, (n[a] ?? 0) + by);
      n[b] = Math.max(n[a] ?? 0, (n[b] ?? 0) + by);
      return `${open}${n.join(", ")}${end}`;
    });
    return out;
  });
}

function tableShifted(xml: string, shift: Shift): string {
  const about = /<(?:\w+:)?table(\s[^>]*)>/.exec(xml)?.[1] ?? "";
  const block = blockOf(attribute(about, "ref") ?? "");
  if (!block) return xml;
  const name = attribute(about, "displayName") ?? attribute(about, "name") ?? "";
  if (shift.axis === "column" && shift.touches(block)) throw new ShapeError("table", name);
  if (shift.axis === "row" && !shift.insert) {
    const [heads, totals] = [numberAttribute(about, "headerRowCount") ?? 1, numberAttribute(about, "totalsRowCount") ?? 0];
    const end = shift.at + shift.count - 1;
    const has = (from: number, to: number) => from <= to && shift.at <= to && end >= from;
    // Its head, its foot, or every row between them.
    if (has(block.fromRow, block.fromRow + heads - 1) || has(block.toRow - totals + 1, block.toRow)) throw new ShapeError("table", name);
    if (shift.at <= block.fromRow + heads && end >= block.toRow - totals) throw new ShapeError("table", name);
  }
  if (
    shift.axis === "row" &&
    shift.insert &&
    shift.at > block.fromRow &&
    shift.at < block.fromRow + (numberAttribute(about, "headerRowCount") ?? 1)
  )
    throw new ShapeError("table", name);
  const filtered = filterShifted(xml, shift);
  return filtered.replace(
    /(<(?:\w+:)?table\s[^>]*?\sref=)(?:"[^"]*"|'[^']*')/,
    (_, start: string) => `${start}"${rangeOf(shift.block(block, "with-looks") ?? block)}"`,
  );
}

async function linesShaped(it: Shaping, op: Lines, hints: Hints): Promise<void> {
  const shift = new Shift(op, hints);
  const sheet = it.sheet(op.sheet);
  const target = sheet.name.toLowerCase();
  const change: Change = (formula, home) =>
    rewritten(formula, (r) => ((r.sheet === null ? home : r.sheet.toLowerCase()) === target ? shift.reference(r) : r));
  const here = (formula: string) => change(formula, target);
  await it.change(sheet.part, (xml) => sheetShifted(xml, shift, here));
  for (const r of (await relations(it.texts, sheet.part)).values()) {
    if (r.type === "comments") await it.change(r.part, (xml) => each(xml, "comment", (a) => ranged(a, "ref", shift)));
    else if (r.type === "threadedComment") await it.change(r.part, (xml) => each(xml, "threadedComment", (a) => ranged(a, "ref", shift)));
    else if (r.type === "vmlDrawing") await it.change(r.part, (xml) => notesDrawn(xml, shift));
    else if (r.type === "drawing") await it.change(r.part, (xml) => anchorsShifted(xml, shift));
    else if (r.type === "table") await it.change(r.part, (xml) => tableShifted(xml, shift));
    else if (r.type === "pivotTable")
      await it.change(r.part, (xml) =>
        each(xml, "location", (a) => {
          const block = blockOf(attribute(a, "ref") ?? "");
          if (block && shift.touches(block)) throw new ShapeError("pivot", attribute(a, "ref") ?? "");
          return ranged(a, "ref", shift);
        }),
      );
  }
  // The other sheets, where they speak of this one; a name for its cells is the same name still.
  const plain = !/['"&<>]/.test(sheet.name);
  await it.formulas(change, sheet.part, (xml) => !plain || xml.toLowerCase().includes(target));
  it.names((f) => change(f, null));
  await sourcesOf(it, target, (a) => ranged(a, "ref", shift) ?? a);
}
/** What pivot tables count from: cells of a sheet, by its name. */
async function sourcesOf(it: Shaping, sheet: string, change: (attributes: string) => string): Promise<void> {
  for (const name of it.texts.names())
    if (/pivotCacheDefinition\d*\.xml$/i.test(name))
      await it.change(name, (xml) =>
        each(xml, "worksheetSource", (a) => ((attribute(a, "sheet") ?? "").toLowerCase() === sheet ? change(a) : a)),
      );
}

// ── Whole sheets ────────────────────────────────────────────────────────────────────────────────────────────────────

/** What Excel lets a sheet be called. */
export const isSheetName = (name: string): boolean =>
  name.trim() !== "" && name.length <= 31 && !/[\\/?*[\]:]/.test(name) && !/^'|'$/.test(name) && !/^(?:history|historik)$/i.test(name);

const WORKSHEET = "application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml";
const RELATIONSHIPS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const EMPTY = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData/></worksheet>`;
const TYPES = "[Content_Types].xml";

/** Every formula with a sheet called something else; null where the sheet is no more. A run of sheets ('Type A:Type F') loses or
 * renames an end of it: where an end is taken out, its neighbour within the run is the end. */
function renamed(it: Shaping, was: string, now: string | null): Change {
  const names = it.sheets.map((s) => s.name);
  const at = names.findIndex((n) => n.toLowerCase() === was.toLowerCase());
  const same = (n: string | undefined) => n?.toLowerCase() === was.toLowerCase();
  return (formula) =>
    rewritten(formula, (r) => {
      if (r.sheet === null) return r;
      if (same(r.sheet)) return now === null ? null : { ...r, sheet: now };
      const [first, last] = r.sheet.split(":");
      if (last === undefined || (!same(first) && !same(last))) return r;
      if (now !== null) return { ...r, sheet: `${same(first) ? now : first}:${same(last) ? now : last}` };
      const other = names.findIndex((n) => n.toLowerCase() === (same(first) ? last : first)?.toLowerCase());
      if (other < 0 || other === at) return null;
      const next = names[at + Math.sign(other - at)] ?? "";
      const run = [same(first) ? next : (first ?? ""), same(last) ? next : last];
      return { ...r, sheet: run[0]?.toLowerCase() === run[1]?.toLowerCase() ? (run[0] ?? null) : run.join(":") };
    });
}
const free = (name: string, taken: (name: string) => boolean): string => {
  const [, stem = "", end = ""] = /^(.*?)\d*(\.\w+)$/.exec(name) ?? [];
  for (let n = 1; ; n += 1) if (!taken(`${stem}${n}${end}`)) return `${stem}${n}${end}`;
};

/** The workbook's list of sheets with this done to it; the names that belong to one sheet, and which is open, follow. */
function relisted(
  it: Shaping,
  change: (all: { readonly was: number | null; readonly xml: string }[]) => { readonly was: number | null; readonly xml: string }[],
): void {
  const list = element(it.workbook, "sheets")?.inside ?? "";
  const was = [...list.matchAll(new RegExp(elementPattern("sheet").source, "g"))].map((m, i) => ({ was: i as number | null, xml: m[0] }));
  const now = change(was);
  const to = (i: number) => now.findIndex((s) => s.was === i);
  it.workbook = it.workbook.replace(list, () => now.map((s) => s.xml).join(""));
  it.workbook = recounted(
    each(it.workbook, "definedName", (a) => {
      const home = numberAttribute(a, "localSheetId");
      return home === null ? a : to(home) < 0 ? null : having(a, "localSheetId", to(home));
    }),
    "definedNames",
    "definedName",
  );
  it.workbook = each(it.workbook, "workbookView", (a) => {
    const open = numberAttribute(a, "activeTab") ?? 0;
    return having(having(a, "firstSheet", null), "activeTab", Math.max(0, to(open)));
  });
}
const idOf = (xml: string) => numberAttribute(/^<[^>]*>/.exec(xml)?.[0] ?? "", "sheetId") ?? 0;

/** Puts a new sheet's part in the workbook; answers its line in the list. */
async function listedAnew(it: Shaping, name: string, xml: string): Promise<{ part: string; line: string }> {
  const taken = new Set(it.texts.names());
  const folder = it.sheets[0]?.part.replace(/[^/]*$/, "") ?? "xl/worksheets/";
  const part = free(`${folder}sheet1.xml`, (n) => taken.has(n));
  it.changes.set(part, xml);
  await typed(it, part, WORKSHEET);
  const ids = new Set(it.related.keys());
  let id = 1;
  while (ids.has(`rId${id}`)) id += 1;
  await it.change(relationsPart(it.top), (links) =>
    links.replace(
      /<\/((?:\w+:)?)Relationships>/,
      (end, p: string) => `<${p}Relationship Id="rId${id}" Type="${RELATIONSHIPS}/worksheet" Target="/${part}"/>${end}`,
    ),
  );
  const list = element(it.workbook, "sheets")?.inside ?? "";
  const number = Math.max(0, ...[...list.matchAll(new RegExp(elementPattern("sheet").source, "g"))].map((m) => idOf(m[0]))) + 1;
  const p = /<(\w+:)?sheets/.exec(it.workbook)?.[1] ?? "";
  // The prefix the workbook gives relationships, which its other sheets use.
  const r = /\s(\w+):id=/.exec(list)?.[1] ?? "r";
  return { part, line: `<${p}sheet name="${escaped(name)}" sheetId="${number}" ${r}:id="rId${id}"/>` };
}
async function typed(it: Shaping, part: string, type: string): Promise<void> {
  await it.change(TYPES, (xml) =>
    xml.replace(/<\/((?:\w+:)?)Types>/, (end, p: string) => `<${p}Override PartName="/${part}" ContentType="${escaped(type)}"/>${end}`),
  );
}

/** A copy of what a sheet has beside its cells: its pictures' places, its charts, its comments, its tables. The pictures
 * themselves are the same ones. */
async function copiedWith(it: Shaping, from: string, to: string, rename: Change, tables: Map<string, string>): Promise<void> {
  const links = await it.text(relationsPart(from));
  if (links === "") return;
  const types = await it.text(TYPES);
  let out = links;
  for (const link of elements(links, "Relationship")) {
    const type = (attribute(link.attributes, "Type") ?? "").split("/").at(-1) ?? "";
    if (attribute(link.attributes, "TargetMode") === "External") continue;
    const target = attribute(link.attributes, "Target") ?? "";
    const part = (await relations(it.texts, from)).get(attribute(link.attributes, "Id") ?? "")?.part ?? "";
    // A pivot table is the workbook's one: the copy has its figures, not the table. Pictures and printer settings are shared.
    if (/^(?:pivotTable|slicer|timeline)$/.test(type)) {
      const id = attribute(link.attributes, "Id");
      out = each(out, "Relationship", (a) => (attribute(a, "Id") === id ? null : a));
      continue;
    }
    const own =
      /^(?:drawing|vmlDrawing|comments|threadedComment|chart|chartEx|chartStyle|chartColorStyle|chartUserShapes|table|ctrlProp)$/.test(
        type,
      );
    if (!own) continue;
    const taken = new Set(it.texts.names());
    const copy = free(part, (n) => taken.has(n));
    let xml = await it.text(part);
    if (type === "table") xml = await tableAnew(it, xml, (f) => rename(f, null), tables);
    else if (type.startsWith("chart")) xml = formulasIn(xml, (f) => rename(f, null));
    else if (type === "ctrlProp" || type === "drawing") xml = formulasSaid(xml, (f) => rename(f, null));
    it.changes.set(copy, xml);
    const said = [...elements(types, "Override")].find((o) => attribute(o.attributes, "PartName") === `/${part}`);
    if (said) await typed(it, copy, attribute(said.attributes, "ContentType") ?? "");
    out = out.replace(new RegExp(`(\\sTarget=)(["'])${target.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\2`), `$1"/${copy}"`);
    await copiedWith(it, part, copy, rename, tables);
  }
  it.changes.set(relationsPart(to), out);
}
/** A table has a name and a number no other has. */
async function tableAnew(it: Shaping, xml: string, rename: (formula: string) => string, tables: Map<string, string>): Promise<string> {
  const names = new Set<string>();
  let id = 0;
  for (const name of it.texts.names())
    if (/\/tables\//i.test(name)) {
      const about = /<(?:\w+:)?table(\s[^>]*)>/.exec(await it.text(name))?.[1] ?? "";
      for (const n of ["name", "displayName"]) names.add((attribute(about, n) ?? "").toLowerCase());
      id = Math.max(id, numberAttribute(about, "id") ?? 0);
    }
  const about = /<(?:\w+:)?table(\s[^>]*)>/.exec(xml)?.[1] ?? "";
  const was = attribute(about, "displayName") ?? "Tabel";
  let n = 2;
  while (names.has(`${was}_${n}`.toLowerCase())) n += 1;
  const now = `${was}_${n}`;
  tables.set(was.toLowerCase(), now);
  return formulasIn(
    xml.replace(about, () => having(having(having(about, "displayName", now), "name", now), "id", id + 1)),
    rename,
  );
}

async function sheetsShaped(it: Shaping, op: Exclude<Shape, Lines | Charts | Marking>): Promise<void> {
  if ("name" in op) {
    const own = op.kind === "rename-sheet" ? op.sheet : -1;
    if (!isSheetName(op.name) || it.sheets.some((s, i) => i !== own && s.name.toLowerCase() === op.name.toLowerCase()))
      throw new ShapeError("name", op.name);
  }
  const any = () => true;
  switch (op.kind) {
    case "add-sheet": {
      const { line } = await listedAnew(it, op.name, EMPTY);
      const before = it.sheets[op.at]?.nth;
      relisted(it, (all) => {
        const at = before ?? all.length;
        return [...all.slice(0, at), { was: null, xml: line }, ...all.slice(at)];
      });
      return;
    }
    case "copy-sheet": {
      const s = it.sheet(op.sheet);
      const rename = renamed(it, s.name, op.name);
      const xml = await it.text(s.part);
      const own = (f: string) => rename(f, null);
      // Its own cells are its own copy's; no two sheets are open at once, and a pivot table isn't copied.
      const { part, line } = await listedAnew(it, op.name, "");
      it.changes.set(
        part,
        linked(ruled(cellsWith(xml, own), own), own)
          .replace(/\stabSelected="[^"]*"/, "")
          .replace(new RegExp(elementPattern("ext").source, "g"), (e) => (/slicerList|timelineRefs/.test(e) ? "" : e))
          .replace(/(<(?:\w+:)?sheetPr\b[^>]*?)\scodeName="[^"]*"/, "$1"),
      );
      const tables = new Map<string, string>();
      await copiedWith(it, s.part, part, rename, tables);
      // Its formulas read its own copy of a table.
      const reads = (f: string) =>
        tokens(f, true)
          .map((t) =>
            t.kind === "table" && tables.has(t.table.toLowerCase())
              ? tables.get(t.table.toLowerCase()) + t.text.slice(t.table.length)
              : t.text,
          )
          .join("");
      if (tables.size > 0) await it.change(part, (copy) => ruled(cellsWith(copy, reads), reads));
      // A run of sheets that ends with this one ('Type A:Type F') ends with the copy: the seventh type is summed with the six.
      const order = it.sheets.map((x) => x.name.toLowerCase());
      const runsOn: Change = (formula) =>
        rewritten(formula, (r) => {
          const [first, last] = r.sheet?.split(":") ?? [];
          if (last === undefined || last.toLowerCase() !== s.name.toLowerCase() || order.indexOf(first?.toLowerCase() ?? "") >= op.sheet)
            return r;
          return { ...r, sheet: `${first}:${op.name}` };
        });
      await it.formulas(runsOn, null, (x) => x.includes(":"));
      it.names(runsOn);
      const names = [...elements(element(it.workbook, "definedNames")?.inside ?? "", "definedName")].filter(
        (n) => numberAttribute(n.attributes, "localSheetId") === s.nth,
      );
      relisted(it, (all) => all.flatMap((x) => (x.was === s.nth ? [x, { was: null, xml: line }] : [x])));
      const p = /<(\w+:)?definedNames/.exec(it.workbook)?.[1] ?? "";
      const more = names
        .map(
          (n) =>
            `<${p}definedName${having(n.attributes, "localSheetId", s.nth + 1)}>${escaped(own(unescaped(n.inside)))}</${p}definedName>`,
        )
        .join("");
      if (more !== "") it.workbook = it.workbook.replace(/<\/(?:\w+:)?definedNames>/, (end) => more + end);
      return;
    }
    case "rename-sheet": {
      const s = it.sheet(op.sheet);
      const change = renamed(it, s.name, op.name);
      await it.formulas(change, null, any);
      it.names(change);
      await sourcesOf(it, s.name.toLowerCase(), (a) => having(a, "sheet", op.name));
      relisted(it, (all) =>
        all.map((x) =>
          x.was === s.nth ? { ...x, xml: x.xml.replace(/(\sname=)(?:"[^"]*"|'[^']*')/, () => ` name="${escaped(op.name)}"`) } : x,
        ),
      );
      return;
    }
    case "remove-sheet": {
      const s = it.sheet(op.sheet);
      if (!it.sheets.some((x) => x !== s && !x.hidden)) throw new ShapeError("last");
      if (it.texts.names().some((n) => /vbaProject\.bin$/i.test(n))) throw new ShapeError("macros", s.name);
      const change = renamed(it, s.name, null);
      const nth = s.nth;
      relisted(it, (all) => all.filter((x) => x.was !== nth));
      it.sheets = it.sheets.filter((x) => x !== s);
      await it.formulas(change, null, any);
      it.names(change);
      const gone = `/${s.part}`;
      it.changes.set(s.part, null);
      it.changes.set(relationsPart(s.part), null);
      await it.change(TYPES, (xml) => each(xml, "Override", (a) => (attribute(a, "PartName") === gone ? null : a)));
      const id = attribute(s.attributes, "\\w+:id");
      await it.change(relationsPart(it.top), (xml) => each(xml, "Relationship", (a) => (attribute(a, "Id") === id ? null : a)));
      return;
    }
    case "move-sheet": {
      const nths = it.sheets.map((s) => s.nth);
      const order = it.sheets.filter((_, i) => i !== op.sheet).map((s) => s.nth);
      order.splice(op.to, 0, it.sheet(op.sheet).nth);
      // Sheets that are only a chart stay where they are among the others.
      relisted(it, (all) => all.map((x, i) => (nths.includes(i) ? (all[order[nths.indexOf(i)] ?? i] ?? x) : x)));
    }
  }
}

// ── Charts ──────────────────────────────────────────────────────────────────────────────────────────────────────────

const isCharts = (op: Shape): op is Charts => /-chart$/.test(op.kind);
const DRAWING = "application/vnd.openxmlformats-officedocument.drawing+xml";
const CHART = "application/vnd.openxmlformats-officedocument.drawingml.chart+xml";
const NO_LINKS = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>`;

/** Lets a part name another; answers the name it has for it. */
async function related(it: Shaping, from: string, type: string, to: string): Promise<string> {
  const links = (await it.text(relationsPart(from))) || NO_LINKS;
  const ids = new Set([...elements(links, "Relationship")].map((r) => attribute(r.attributes, "Id")));
  let id = 1;
  while (ids.has(`rId${id}`)) id += 1;
  it.changes.set(
    relationsPart(from),
    links
      .replace(/<((?:\w+:)?Relationships)(\s[^>]*?)?\/>/, "<$1$2></$1>")
      .replace(
        /<\/((?:\w+:)?)Relationships>/,
        (end, p: string) => `<${p}Relationship Id="rId${id}" Type="${RELATIONSHIPS}/${type}" Target="/${to}"/>${end}`,
      ),
  );
  return `rId${id}`;
}
/** A sheet that names its drawing, right where Excel wants it: after what is printed, before what older Excel draws. */
function withDrawing(xml: string, id: string): string {
  const [, p = ""] = /<(\w+:)?worksheet[\s>]/.exec(xml) ?? [];
  const body = xml.search(/<\/(?:\w+:)?sheetData>|<(?:\w+:)?sheetData\s*\/>/);
  const later = xml
    .slice(body)
    .search(/<(?:\w+:)?(?:legacyDrawing|legacyDrawingHF|drawingHF|picture|oleObjects|controls|webPublishItems|tableParts)[\s>/]/);
  let at = later < 0 ? xml.search(/<\/(?:\w+:)?worksheet>/) : body + later;
  if (later < 0) {
    // What newer Excel adds comes last; a rule's own of the same name lies inside the rule.
    let deep = 0;
    let start = -1;
    let end = -1;
    for (const m of xml.matchAll(/<(\/)?(?:\w+:)?extLst(?:\s[^>]*)?>/g))
      if (m[1]) {
        deep -= 1;
        if (deep === 0) end = m.index + m[0].length;
      } else {
        if (deep === 0) start = m.index;
        deep += 1;
      }
    if (start >= 0 && xml.slice(end, at).trim() === "") at = start;
  }
  return `${xml.slice(0, at)}<${p}drawing xmlns:r="${RELATIONSHIPS}" r:id="${id}"/>${xml.slice(at)}`;
}
async function chartsShaped(it: Shaping, op: Charts): Promise<void> {
  const sheet = it.sheet(op.sheet);
  let drawing = [...(await relations(it.texts, sheet.part)).values()].find((r) => r.type === "drawing")?.part;
  const taken = new Set(it.texts.names());
  if (op.kind === "add-chart") {
    if (drawing === undefined) {
      drawing = free("xl/drawings/drawing1.xml", (n) => taken.has(n));
      it.changes.set(drawing, NO_DRAWING);
      await typed(it, drawing, DRAWING);
      const id = await related(it, sheet.part, "drawing", drawing);
      await it.change(sheet.part, (xml) => withDrawing(xml, id));
    }
    const part = free("xl/charts/chart1.xml", (n) => taken.has(n));
    it.changes.set(part, chartXml(op.chart));
    await typed(it, part, CHART);
    const id = await related(it, drawing, "chart", part);
    await it.change(drawing, (xml) => withAnchor(xml, id, op));
    return;
  }
  if (drawing === undefined) throw new RangeError("no chart");
  const anchor = [...(await it.text(drawing)).matchAll(ANCHOR)].map(([a]) => a).filter((a) => chartIn(a) !== null)[op.nth];
  if (anchor === undefined) throw new RangeError(`no chart ${op.nth}`);
  if (op.kind === "place-chart") return it.change(drawing, (xml) => xml.replace(anchor, () => anchorAt(anchor, op)));
  const id = chartIn(anchor) ?? "";
  const part = (await relations(it.texts, drawing)).get(id)?.part ?? "";
  if (op.kind === "set-chart") {
    it.changes.set(part, chartXml(op.chart));
    return;
  }
  await it.change(drawing, (xml) => xml.replace(anchor, ""));
  await it.change(relationsPart(drawing), (xml) => each(xml, "Relationship", (a) => (attribute(a, "Id") === id ? null : a)));
  // Its colours and its style are its own, and go with it.
  const gone = [part, ...[...(await relations(it.texts, part)).values()].filter((r) => /^chart/.test(r.type)).map((r) => r.part)];
  if (await it.text(relationsPart(part))) it.changes.set(relationsPart(part), null);
  for (const p of gone) it.changes.set(p, null);
  await it.change(TYPES, (xml) => each(xml, "Override", (a) => (gone.some((p) => attribute(a, "PartName") === `/${p}`) ? null : a)));
}

/** A mark put on cells, or taken off, and what it changes of a cell's look put among the styles. */
async function markShaped(it: Shaping, op: Marking): Promise<void> {
  const styles = [...it.related.values()].find((r) => r.type === "styles")?.part;
  const { xml, look } = withLook(styles === undefined ? "" : await it.text(styles), op.off ? null : op.mark);
  if (styles !== undefined) await it.change(styles, () => xml);
  await it.change(it.sheet(op.sheet).part, (sheet) => marked(sheet, op, look));
}

/** The parts of the file that are otherwise once this is done to it; null for one that is gone. */
export async function shaped(from: Texts, top: string, op: Shape, hints: Hints): Promise<Map<string, string | null>> {
  const it = await new Shaping(from, top).read();
  if ("axis" in op) await linesShaped(it, op, hints);
  else if (isCharts(op)) await chartsShaped(it, op);
  else if (op.kind === "mark") await markShaped(it, op);
  else await sheetsShaped(it, op);
  return it.done();
}
