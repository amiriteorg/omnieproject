import {
  type Bar,
  type Cell,
  CellError,
  type Content,
  cellName,
  clean,
  colorOf,
  columnName,
  copied,
  type Edge,
  type Filter,
  type Follow,
  fromDanish,
  type Icon,
  isDateFormat,
  isError,
  type Look,
  numberIn,
  type Put,
  parse,
  placed,
  platformCompression,
  type Restyle,
  type Shape,
  type Shaped,
  type SheetLayout,
  SIDES,
  type Side,
  sheetInFormula,
  sheetNow,
  show,
  toDanish,
  tokens,
  type Value,
  WorkbookFile,
} from "@omnie/workbook";
import { decimals } from "./formats.ts";

// A workbook a person works in (ADR-0012): what a cell shows and holds, what typing in it means, and every change as a step
// that can be taken back. No page here; the grid and the phone's list are drawn from it.

export interface Place {
  readonly sheet: number;
  readonly row: number;
  readonly column: number;
}
/** A block of cells on the sheet shown; the corners are part of it. */
export interface Block {
  readonly fromRow: number;
  readonly fromColumn: number;
  readonly toRow: number;
  readonly toColumn: number;
}
export interface Edit extends Place {
  /** What it is to hold; left out, only its look is changed. */
  readonly content?: Content;
  readonly style?: number;
}
/** A changed cell as it is kept beside the file: a formula, or a value (an error as its code); none of them where only its
 * look is another. */
export interface KeptCell {
  readonly s: number;
  readonly r: number;
  readonly c: number;
  readonly f?: string;
  readonly v?: number | string | boolean | null;
  readonly e?: string;
  readonly look: number;
}
/** What is kept beside a file: the cells changed, and the looks made since, each from one before it. */
export interface Kept {
  readonly cells: readonly KeptCell[];
  readonly looks: readonly { readonly from: number; readonly change: Restyle }[];
  /** Columns given another width: the sheet, the column, the width. */
  readonly widths?: readonly (readonly [sheet: number, column: number, width: number])[];
  /** Sheets filtered otherwise than in the file: which of a list's rows are in sight is one's own in a shared workbook. */
  readonly filters?: readonly (readonly [sheet: number, filters: readonly Filter[]])[];
  /** The file as its rows, columns or sheets are now, where they aren't as it came: the cells above are changed since this. */
  readonly shaped?: {
    readonly bytes: Uint8Array;
    /** How the file that came was proven: this one's answers are Omnie's own. */
    readonly proof: Proven;
    /** Cells whose answer is Excel's, from before something under them changed. */
    readonly outdated: readonly (readonly [sheet: number, row: number, column: number])[];
  };
}
/** How many of a file's formulas came out as Excel's own answers, and how many didn't or can't be worked out here. */
export interface Proven {
  readonly formulas: number;
  readonly same: number;
  readonly doubts: number;
}
export const NOTHING: Kept = { cells: [], looks: [] };
/** Lines round and between the cells of a block, as Excel's own menu has them. */
export type Lines = "none" | "all" | "around" | "under" | "total";
/** A column's width, in characters as Excel counts it. */
export interface Width {
  readonly column: number;
  readonly width: number;
}
interface Step {
  readonly back: readonly Edit[];
  readonly widths: readonly Width[];
  readonly at: Place;
  /** Formulas that waited for their line then. */
  readonly waiting: readonly Follow[];
  /** The filters a sheet had, where the step changed them. */
  readonly filters?: readonly Filter[];
  /** The whole workbook as it was, where the step gave it another shape. */
  readonly was?: Standing;
}
/** A workbook, and what has been made of it since it was read. */
interface Standing {
  readonly file: WorkbookFile;
  readonly looksMade: readonly { from: number; change: Restyle }[];
  readonly ids: readonly number[];
  /** Where to look once it is this again. */
  readonly at: Place;
}
/** How many cells may be held to be taken back to, in all the workbooks of the steps: past it the oldest step is let go. */
const MOST_HELD = 600_000;
/** What a person copied: the cells themselves, and the text other programs get. */
export interface Clip {
  readonly text: string;
  readonly sheet: number;
  /** The rows copied: those a filter hid aren't among them. */
  readonly rows: readonly number[];
  readonly column: number;
  readonly cells: readonly (readonly { readonly content: Content; readonly style: number }[])[];
  /** Cut, not copied: the block to move once it is put in, while the workbook still stands as it did then. */
  readonly cut?: Block & { readonly version: number };
}

/** Functions that give back the kind of number they are given. */
const SAME_KIND = new Set(["SUM", "AVERAGE", "MIN", "MAX", "ROUND", "ROUNDUP", "ROUNDDOWN", "ABS", "SUBTOTAL", "IFERROR"]);
const isFormula = (text: string) => /^=./.test(text) || (/^[+-]/.test(text) && /[a-z(]/i.test(text) && numberIn(text) === null);
const isDateText = (text: string) => /^\d{1,2}[./-]\d{1,2}[./-](\d{4}|\d{2})$|^\d{4}-\d\d-\d\d$/.test(text);
/** A cell's text on the clipboard: one with a line break or a tab in quotes, as Excel writes it. */
/** How many brackets a formula leaves open at its end, where something stands in the last; those in its texts and sheet names not counted. */
const openBrackets = (formula: string): number => {
  if (/[(,]\s*$/.test(formula)) return 0;
  const bare = formula.replace(/"[^"]*"|'[^']*'/g, "");
  return Math.max(0, bare.split("(").length - bare.split(")").length);
};
const quoted = (text: string): string => (/[\n\t]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text);

/** What another program copied, by row and column: a cell in quotes holds its line breaks and tabs (the audit of
 * 2026-12-22: an address on two lines became two rows). A quote that isn't closed is a quote. */
export function pastedCells(text: string): string[][] {
  const rows: string[][] = [[]];
  let i = 0;
  while (true) {
    const held = /"((?:[^"]|"")*)"(?=[\t\n]|$)/y;
    held.lastIndex = i;
    const whole = text[i] === '"' ? held.exec(text) : null;
    let cell: string;
    if (whole && /[\n\t]|""/.test(whole[1] ?? "")) {
      cell = (whole[1] ?? "").replaceAll('""', '"');
      i += whole[0].length;
    } else {
      const end = text.slice(i).search(/[\t\n]/);
      cell = end < 0 ? text.slice(i) : text.slice(i, i + end);
      i += cell.length;
    }
    rows.at(-1)?.push(cell);
    if (i >= text.length) return rows;
    if (text[i] === "\n") rows.push([]);
    i += 1;
  }
}

export const contentOf = (cell: Cell | null): Content =>
  cell?.formula !== null && cell !== null ? { formula: cell.formula } : { value: cell?.value ?? null };

export class Desk {
  /** The workbook as it stands: another object once it has been given another shape. */
  file: WorkbookFile;
  readonly proof: Proven;
  private readonly english: boolean;
  /** The file as it came; null where it was kept with another shape. */
  private readonly came: WorkbookFile | null;
  private waiting: readonly Follow[] = [];
  /** A number for each sheet that stays its own, whatever it is called and wherever it stands. */
  ids: readonly number[];
  private readonly undoing: Step[] = [];
  private readonly redoing: Step[] = [];
  private looksMade: { from: number; change: Restyle }[] = [];
  /** One more for every change, so the page knows to draw again. */
  version = 0;
  /** The same, but for what only hides rows: that is how it is looked at, and nothing to save where others have it too. */
  written = 0;

  private constructor(file: WorkbookFile, proof: Proven, english: boolean, asItCame: boolean) {
    this.file = file;
    this.proof = proof;
    this.english = english;
    this.came = asItCame ? file : null;
    this.ids = file.sheets.map((_, i) => i);
  }

  /** The file read, every formula held against the answer saved in it, and what was changed since put back. */
  static async open(bytes: Uint8Array, kept: Kept = NOTHING, english = false): Promise<Desk> {
    const { shaped } = kept;
    const file = await WorkbookFile.open(shaped?.bytes ?? bytes, platformCompression);
    const { formulas, same, differ, unread } = file.prove();
    const desk = new Desk(file, shaped?.proof ?? { formulas, same, doubts: differ.length + unread.length }, english, shaped === undefined);
    for (const [s, row, column] of shaped?.outdated ?? []) {
      const cell = file.sheets[s] ? file.book.cell(s, row, column) : null;
      if (cell) cell.outdated = true;
    }
    for (const l of kept.looks) desk.looking(l.from, l.change);
    for (const [s, column, width] of kept.widths ?? []) file.widen(s, column, width);
    for (const [s, filters] of kept.filters ?? []) file.refilter(s, filters);
    for (const k of kept.cells) {
      if (!file.sheets[k.s]) continue;
      if (k.f === undefined && k.e === undefined && k.v === undefined) {
        file.book.dress(k.s, k.r, k.c, k.look);
        continue;
      }
      const content: Content = k.f !== undefined ? { formula: k.f } : { value: k.e !== undefined ? CellError.of(k.e) : (k.v ?? null) };
      file.book.set(k.s, k.r, k.c, content, k.look);
    }
    return desk;
  }

  // ── What is there ───────────────────────────────────────────────────────────────────────────────────────────────────

  get sheets(): readonly SheetLayout[] {
    return this.file.sheets;
  }
  cell(at: Place): Cell | null {
    return this.file.book.cell(at.sheet, at.row, at.column);
  }
  look(at: Place): Look {
    return this.file.look(this.cell(at));
  }
  /** How a cell appears: its look, with what its number's format and the sheet's own rules make of what it holds. */
  appears(cell: Cell | null): { readonly look: Look; readonly bar: Bar | null; readonly icon: Icon | null } {
    const look = this.file.look(cell);
    if (cell === null) return { look, bar: null, icon: null };
    const { change, bar, icon } = this.file.given(cell);
    const color = change.color ?? colorOf(cell.value, look.format) ?? look.color;
    if (color === look.color && Object.keys(change).length === 0) return { look, bar, icon };
    const { edges: _, ...rest } = change;
    const fill = change.fill === undefined ? look.fill : change.fill;
    return { look: { ...look, ...rest, color, fill, filled: fill !== null }, bar, icon };
  }
  /** As the cell shows it. */
  shows(cell: Cell | null): string {
    return cell === null ? "" : show(cell.value, this.file.look(cell).format);
  }
  /** As a person types it: a formula in the language's way, a number with all its decimals. */
  typed(at: Place): string {
    const cell = this.cell(at);
    if (cell === null) return "";
    if (cell.formula !== null) return `=${this.english ? cell.formula.replaceAll("_xlfn.", "") : toDanish(cell.formula)}`;
    const { value } = cell;
    if (value === null) return "";
    if (typeof value === "string") return value;
    if (typeof value === "boolean") return this.english ? String(value).toUpperCase() : value ? "SAND" : "FALSK";
    if (typeof value !== "number") return String(value);
    const { format } = this.file.look(cell);
    if (isDateFormat(format)) return show(value, "dd-mm-yyyy");
    const said = String(clean(format.includes("%") ? value * 100 : value));
    return (this.english ? said : said.replace(".", ",")) + (format.includes("%") ? " %" : "");
  }
  /** Why a cell isn't simply Omnie's answer: it can't be worked out here, or comes out otherwise than in the file. */
  doubt(
    cell: Cell | null,
  ):
    | { readonly kind: "unreadable"; readonly why: string; readonly outdated: boolean }
    | { readonly kind: "differs"; readonly omnie: Value }
    | null {
    if (cell === null || cell.formula === null) return null;
    if (cell.unreadable !== null) return { kind: "unreadable", why: cell.unreadable, outdated: cell.outdated };
    const stood = this.file.book.stoodFor(cell);
    return stood === undefined ? null : { kind: "differs", omnie: stood.omnie };
  }
  /** Whether a formula reads its own cell, straight or by way of others: Excel says so as it is written. */
  circular(at: Place): boolean {
    const cell = this.cell(at);
    return cell !== null && cell.formula !== null && isError(cell.value) && this.file.book.reached([cell]).has(cell);
  }
  /** What the numbers on a row are called: the nearest words to their left, else those above. */
  name(at: Place): string {
    const words = (row: number, column: number) => {
      const value = this.cell({ sheet: at.sheet, row, column })?.value;
      return typeof value === "string" && /\p{L}/u.test(value) ? value.trim() : null;
    };
    for (let c = at.column - 1; c >= 0; c -= 1) {
      const said = words(at.row, c);
      if (said) return said;
    }
    return this.heading(at) ?? "";
  }
  /** The words above a cell, past the numbers of its column. */
  heading(at: Place): string | null {
    for (let r = at.row - 1; r >= Math.max(0, at.row - 200); r -= 1) {
      const value = this.cell({ sheet: at.sheet, row: r, column: at.column })?.value;
      if (typeof value === "string" && /\p{L}/u.test(value)) return value.trim();
    }
    return null;
  }

  // ── Changing it ─────────────────────────────────────────────────────────────────────────────────────────────────────

  /** What a person typed, as what the cell is to hold; or why it can't be read. */
  understand(text: string, at: Place): { readonly content: Content; readonly style?: number } | { readonly problem: string } {
    const said = text.replaceAll(" ", " ").trim();
    if (said === "") return { content: { value: null } };
    if (isFormula(said)) {
      const written = fromDanish(said.replace(/^=/, ""), this.english);
      let problem = "";
      // A bracket left open at the end is closed, as in Excel.
      for (const formula of [written, written + ")".repeat(openBrackets(written))])
        try {
          parse(formula);
          return { content: { formula } };
        } catch (e) {
          problem = e instanceof Error ? e.message : "";
        }
      return { problem };
    }
    if (/^(sand|true)$/i.test(said)) return { content: { value: true } };
    if (/^(falsk|false)$/i.test(said)) return { content: { value: false } };
    const read = this.english && /^-?[\d,]*\.\d+$|^-?\d{1,3}(,\d{3})+$/.test(said) ? Number(said.replaceAll(",", "")) : numberIn(said);
    // "0512" is a number of something, a phone or a project, not five hundred and twelve.
    if (read === null || /^0\d+$/.test(said)) return { content: { value: text } };
    const { format } = this.look(at);
    if (format.includes("%") && !said.endsWith("%")) return { content: { value: clean(read / 100) } };
    // Typed as a share, a date or with its thousands marked, it is shown so, where the cell doesn't say otherwise.
    const wants: ((f: string) => boolean) | null =
      said.endsWith("%") && !format.includes("%")
        ? (f) => f.includes("%")
        : isDateText(said) && !isDateFormat(format)
          ? (f) => isDateFormat(f) && /y/i.test(f)
          : format === "General" && /^-?\d{1,3}([.,]\d{3})+/.test(said)
            ? (f) => (/\d[.,]\d{1,2}$/.test(said) ? /^#,##0\.00(;|$)/ : /^#,##0(;|$)/).test(f)
            : null;
    const style = wants ? this.lookWith(wants) : null;
    return { content: { value: read }, ...(style === null ? {} : { style }) };
  }

  /** A look the file has whose number format is right, a plain one before one with a colour or in bold. */
  private lookWith(right: (format: string) => boolean): number | null {
    const plain = this.file.looks.findIndex((l) => right(l.format) && !l.filled && !l.bold && l.across === null);
    const found = plain >= 0 ? plain : this.file.looks.findIndex((l) => right(l.format));
    return found >= 0 ? found : null;
  }
  /** A new formula is shown as the first cell it reads is: kroner of kroner, a share of a share. Not one that asks or looks
   * something up, whose answer is another kind of thing. */
  private asRead(content: Content, at: Place): number | null {
    if (!("formula" in content)) return null;
    const words = tokens(content.formula);
    if (words.some((t) => (t.kind === "function" && !SAME_KIND.has(t.name.toUpperCase())) || (t.kind === "sign" && /[<>=&]/.test(t.text))))
      return null;
    const first = words.find((t) => t.kind === "reference");
    if (first?.kind !== "reference") return null;
    const { from, sheet } = first.reference;
    const on = sheet === null ? at.sheet : this.file.book.sheetNamed(sheet);
    const read = on === null ? null : this.cell({ sheet: on, row: from.row, column: from.column });
    return read && typeof read.value === "number" ? this.lookWith((f) => f === this.file.look(read).format) : null;
  }

  /** The look a new cell takes: its neighbour's above, else to the left. */
  private near(at: Place): number {
    for (const [row, column] of [
      [at.row - 1, at.column],
      [at.row - 2, at.column],
      [at.row, at.column - 1],
    ] as const) {
      const cell = row < 0 || column < 0 ? null : this.cell({ sheet: at.sheet, row, column });
      if (cell) return cell.style;
    }
    return 0;
  }
  /** That look for a number typed under it: with the decimals it was typed with, and not as a date or a share it isn't. The
   * page showed 99,95 under 1.250 as 100, and 34 under a date as a day in 1900 (the audit of 2026-12-22). */
  private fitting(style: number, value: number): number {
    let format = this.file.looks[style]?.format ?? "General";
    if (format === "General" || format === "@") return style;
    // Thousands said as ones ("#,##0,") is no way to show what was typed either.
    if (isDateFormat(format) || format.includes("%") || /[0#],+(?![0#?,])/.test(format)) return this.looking(style, { format: "General" });
    const shown = () => /\.([0#?]+)/.exec((format.split(";")[0] ?? "").replace(/"[^"]*"|\[[^\]]*\]/g, ""))?.[1]?.length ?? 0;
    const enough = (places: number) => Number(value.toFixed(places)) === clean(value);
    while (!enough(shown())) {
      const more = decimals(format, true);
      if (more === format) return this.looking(style, { format: "General" });
      format = more;
    }
    return this.looking(style, { format });
  }
  private put(edits: readonly Edit[]): Edit[] {
    const back: Edit[] = [];
    // All at once where each says how it is to look: what a new one takes after its neighbours hangs on those before it.
    const whole = edits.length > 1 && edits.every((e) => e.style !== undefined);
    const puts: Put[] = [];
    for (const e of edits) {
      const was = this.cell(e);
      const at = { sheet: e.sheet, row: e.row, column: e.column };
      if (e.content === undefined) {
        back.unshift({ ...at, style: was?.style ?? 0 });
        this.file.book.dress(e.sheet, e.row, e.column, e.style ?? 0);
        continue;
      }
      // One Omnie can't work out goes back with the file's answer.
      const held =
        was !== null && was.formula !== null && was.unreadable !== null ? { formula: was.formula, stands: was.value } : contentOf(was);
      back.unshift({ ...at, content: held, style: was?.style ?? 0 });
      if (whole) puts.push({ ...at, content: e.content, style: e.style ?? 0 });
      else {
        const near = () => {
          const style = this.near(e);
          const value = e.content !== undefined && "value" in e.content ? e.content.value : null;
          return typeof value === "number" ? this.fitting(style, value) : style;
        };
        this.file.book.set(e.sheet, e.row, e.column, e.content, e.style ?? was?.style ?? this.asRead(e.content, e) ?? near());
      }
    }
    if (puts.length > 0) this.file.book.setAll(puts);
    if (edits.length > 0) this.written += 1;
    this.version += 1;
    this.file.moved();
    return back;
  }
  private stretch(sheet: number, widths: readonly Width[]): Width[] {
    if (widths.length > 0) {
      this.version += 1;
      this.written += 1;
    }
    return widths.map((w) => ({ column: w.column, width: this.file.widen(sheet, w.column, w.width) }));
  }
  /** Changes cells, and the widths of the first one's sheet's columns, as one step. */
  change(edits: readonly Edit[], widthsNow: () => readonly Width[] = () => [], sheet = edits[0]?.sheet ?? 0): boolean {
    const [first] = edits;
    const { waiting } = this;
    const back = edits.length > 0 ? this.put(edits) : [];
    back.unshift(...this.followed(edits));
    // Asked for once the cells are as they will be: a bold name is wider.
    const widths = widthsNow();
    if (!first && widths.length === 0) return false;
    const at = { sheet, row: first?.row ?? 0, column: first?.column ?? widths[0]?.column ?? 0 };
    this.did({ back, widths: this.stretch(sheet, widths), at, waiting });
    return true;
  }
  private did(step: Step): void {
    this.undoing.push(step);
    this.redoing.length = 0;
    let held = 0;
    for (let i = this.undoing.length - 1; i >= 0; i -= 1) {
      const { was } = this.undoing[i] as Step;
      if (was) for (const s of was.file.sheets.keys()) held += was.file.book.count(s);
      // The last can always be taken back.
      if (held > MOST_HELD && i < this.undoing.length - 1) {
        this.undoing.splice(0, i + 1);
        return;
      }
    }
  }
  /** Something is written on a new line: the formulas that waited for it are put in, where they have an answer now. Gives the
   * way back. */
  private followed(edits: readonly Edit[]): Edit[] {
    const due = this.waiting.filter((w) =>
      edits.some((e) => e.content !== undefined && e.sheet === w.sheet && (e.row === w.row || e.column === w.column)),
    );
    if (due.length === 0) return [];
    const empty = due.filter((w) => (this.cell(w)?.formula ?? this.cell(w)?.value ?? null) === null);
    const still = new Set(this.file.follow(empty));
    this.waiting = this.waiting.filter((w) => !due.includes(w) || still.has(w));
    this.file.moved();
    return empty.flatMap((w) =>
      still.has(w) ? [] : [{ sheet: w.sheet, row: w.row, column: w.column, content: { value: null }, style: this.cell(w)?.style ?? 0 }],
    );
  }

  /** Puts rows, columns or sheets in, takes them out or moves them, as one step; answers the formulas that give something else
   * for it without being asked to. Throws a ShapeError where it can't be done whole, and nothing is changed. */
  async shape(op: Shape): Promise<readonly Cell[]> {
    let made: Shaped;
    let version: number;
    do {
      ({ version } = this);
      made = await this.file.shaped(op);
      // Something was written meanwhile: from there, then.
    } while (version !== this.version);
    const to = placed(op);
    const sheet = "sheet" in op ? op.sheet : Math.max(0, op.at - 1);
    const [marked] = op.kind === "mark" ? op.on : [];
    const spot =
      "axis" in op
        ? { row: op.axis === "row" ? op.at : 0, column: op.axis === "column" ? op.at : 0 }
        : { row: marked?.fromRow ?? 0, column: marked?.fromColumn ?? 0 };
    const { waiting } = this;
    const was: Standing = { file: this.file, looksMade: this.looksMade, ids: this.ids, at: { sheet, ...spot } };
    this.file = made.file;
    this.looksMade = [];
    const fresh = Math.max(-1, ...this.ids) + 1;
    this.ids = made.file.sheets.map((_, i) => {
      const before = was.ids.findIndex((_, old) => sheetNow(op, old) === i);
      return was.ids[before] ?? fresh;
    });
    this.waiting = [
      ...made.waiting,
      ...waiting.flatMap((w) => {
        const [at, from] = [to(w.sheet, w.row, w.column), to(w.sheet, w.from.row, w.from.column)];
        return at && from ? [{ ...w, ...at, from: { row: from.row, column: from.column } }] : [];
      }),
    ];
    this.version += 1;
    this.written += 1;
    const last = this.sheets.length - 1;
    const now =
      op.kind === "add-sheet" ? op.at : op.kind === "copy-sheet" ? op.sheet + 1 : op.kind === "move-sheet" ? op.to : Math.min(sheet, last);
    this.did({ back: [], widths: [], at: { sheet: now, ...spot }, waiting, was });
    return made.moved;
  }
  /** Gives columns another width, as one step. */
  widen(sheet: number, widths: readonly Width[]): void {
    this.change([], () => widths, sheet);
  }
  /** Puts rows of a sheet out of sight by these filters, as one step. */
  filter(sheet: number, filters: readonly Filter[], at: Place): void {
    const was = this.file.refilter(sheet, filters);
    this.version += 1;
    this.file.moved();
    this.did({ back: [], widths: [], at, waiting: this.waiting, filters: was });
  }
  /** Rows a filter keeps out of sight: what is done to a block isn't done to them, as they aren't seen. */
  filteredOut(sheet: number): ReadonlySet<number> {
    return new Set(this.sheets[sheet]?.filters.flatMap((f) => f.hides) ?? []);
  }
  private turn(from: Step[], to: Step[]): Place | null {
    const step = from.pop();
    if (!step) return null;
    const { waiting } = this;
    this.waiting = step.waiting;
    if (step.was) {
      to.push({
        back: [],
        widths: [],
        at: step.was.at,
        waiting,
        was: { file: this.file, looksMade: this.looksMade, ids: this.ids, at: step.at },
      });
      this.file = step.was.file;
      this.looksMade = [...step.was.looksMade];
      this.ids = step.was.ids;
      this.version += 1;
      this.written += 1;
      return step.was.at;
    }
    const filters = step.filters && this.file.refilter(step.at.sheet, step.filters);
    to.push({
      back: this.put(step.back),
      widths: this.stretch(step.at.sheet, step.widths),
      at: step.at,
      waiting,
      ...(filters ? { filters } : {}),
    });
    return step.at;
  }
  /** Takes the last step back; answers where it was. */
  undo(): Place | null {
    return this.turn(this.undoing, this.redoing);
  }
  redo(): Place | null {
    return this.turn(this.redoing, this.undoing);
  }
  get canUndo(): boolean {
    return this.undoing.length > 0;
  }
  get canRedo(): boolean {
    return this.redoing.length > 0;
  }

  /** The number of the look that is `style` with this changed; a new one is remembered, to be kept. */
  looking(style: number, change: Restyle): number {
    const had = this.file.looks.length;
    const number = this.file.restyled(style, change);
    if (this.file.looks.length > had) this.looksMade.push({ from: style, change });
    return number;
  }
  /** The looks made in another opening of the same file, made here too: what each number there is called here. */
  looksFrom(other: Desk): (style: number) => number {
    const first = other.file.looks.length - other.looksMade.length;
    const called = new Map<number, number>();
    const here = (style: number) => (style < first ? style : (called.get(style) ?? 0));
    for (const [i, { from, change }] of other.looksMade.entries()) called.set(first + i, this.looking(here(from), change));
    return here;
  }
  /** Changes how a block looks, as one step: the same for every cell, or by the cell's place in it. */
  dress(sheet: number, b: Block, change: Restyle | ((row: number, column: number, look: Look) => Restyle)): void {
    const edits: Edit[] = [];
    const out = this.filteredOut(sheet);
    for (let row = b.fromRow; row <= b.toRow; row += 1)
      for (let column = b.fromColumn; column <= b.toColumn && !out.has(row); column += 1) {
        const at = { sheet, row, column };
        const was = this.cell(at)?.style ?? 0;
        const style = this.looking(was, typeof change === "function" ? change(row, column, this.file.looks[was] ?? this.look(at)) : change);
        if (style !== was) edits.push({ ...at, style });
      }
    this.change(edits);
  }
  /** Changes how cells here and there look, and columns' widths, as one step; answers whether anything is otherwise now. */
  dressEach(
    sheet: number,
    changes: Iterable<{ readonly row: number; readonly column: number; readonly change: Restyle }>,
    widths: () => readonly Width[] = () => [],
  ): boolean {
    const edits: Edit[] = [];
    for (const { row, column, change } of changes) {
      const was = this.cell({ sheet, row, column })?.style ?? 0;
      const style = this.looking(was, change);
      if (style !== was) edits.push({ sheet, row, column, style });
    }
    return this.change(edits, widths, sheet);
  }
  /** Draws lines on a block. */
  line(sheet: number, b: Block, lines: Lines): void {
    const thin: Edge = { weight: "thin", color: null };
    this.dress(sheet, b, (row, column) => {
      const edge = { top: row === b.fromRow, bottom: row === b.toRow, left: column === b.fromColumn, right: column === b.toColumn };
      if (lines === "none") return { edges: { top: null, bottom: null, left: null, right: null } };
      if (lines === "all") return { edges: { top: thin, bottom: thin, left: thin, right: thin } };
      if (lines === "under") return edge.bottom ? { edges: { bottom: thin } } : {};
      if (lines === "total")
        return {
          edges: { ...(edge.top ? { top: thin } : {}), ...(edge.bottom ? { bottom: { weight: "double" as const, color: null } } : {}) },
        };
      const round: Partial<Record<Side, Edge>> = {};
      for (const side of SIDES) if (edge[side]) round[side] = thin;
      return { edges: round };
    });
  }

  clear(sheet: number, b: Block): void {
    const edits: Edit[] = [];
    const out = this.filteredOut(sheet);
    for (const cell of this.file.book.cells(sheet))
      if (!out.has(cell.row) && cell.row >= b.fromRow && cell.row <= b.toRow && cell.column >= b.fromColumn && cell.column <= b.toColumn)
        if (cell.value !== null || cell.formula !== null)
          edits.push({ sheet, row: cell.row, column: cell.column, content: { value: null } });
    this.change(edits);
  }

  /** Copies `from` over the rest of `over`, down or to the right: formulas follow along, and numbers that rise by the same
   * go on rising (1, 2 becomes 3, 4). */
  fill(sheet: number, from: Block, over: Block, down: boolean): void {
    const edits: Edit[] = [];
    // Rows a filter hides are passed over, and don't count: 1, 2 goes on as 3 on the next one seen.
    const out = this.filteredOut(sheet);
    const seen = (first: number, last: number) => Array.from({ length: last - first + 1 }, (_, i) => first + i).filter((r) => !out.has(r));
    const rows = seen(from.fromRow, from.toRow);
    const place = new Map(seen(from.fromRow, over.toRow).map((r, i) => [r, i]));
    const length = down ? rows.length : from.toColumn - from.fromColumn + 1;
    if (length === 0) return;
    const at = (row: number, column: number): Place => ({ sheet, row, column });
    for (const row of seen(over.fromRow, over.toRow))
      for (let column = over.fromColumn; column <= over.toColumn; column += 1) {
        if (row >= from.fromRow && row <= from.toRow && column >= from.fromColumn && column <= from.toColumn) continue;
        const nth = down ? (place.get(row) ?? row - from.fromRow) : column - from.fromColumn;
        const k = ((nth % length) + length) % length;
        const source = down ? at(rows[k] ?? from.fromRow, column) : at(row, from.fromColumn + k);
        const cell = this.cell(source);
        let content = contentOf(cell);
        if ("formula" in content) content = { formula: copied(content.formula, row - source.row, column - source.column) };
        else if (length > 1) {
          const run = Array.from({ length }, (_, i) =>
            this.cell(down ? at(rows[i] ?? from.fromRow, column) : at(row, from.fromColumn + i)),
          );
          const values = run.map((c) => (c && c.formula === null ? c.value : null));
          if (values.every((v): v is number => typeof v === "number")) {
            const [first = 0, second = 0] = values;
            const by = second - first;
            if (values.every((v, i) => i === 0 || Math.abs(v - (values[i - 1] as number) - by) < 1e-9))
              content = { value: clean(first + by * nth) };
          }
        }
        edits.push({ ...at(row, column), content, style: cell?.style ?? 0 });
      }
    this.change(edits);
  }

  copy(sheet: number, b: Block): Clip {
    const cells: { content: Content; style: number }[][] = [];
    const lines: string[] = [];
    const out = this.filteredOut(sheet);
    const rows: number[] = [];
    for (let row = b.fromRow; row <= b.toRow; row += 1) {
      if (out.has(row)) continue;
      rows.push(row);
      const line: { content: Content; style: number }[] = [];
      const said: string[] = [];
      for (let column = b.fromColumn; column <= b.toColumn; column += 1) {
        const at = { sheet, row, column };
        const cell = this.cell(at);
        line.push({ content: contentOf(cell), style: cell?.style ?? 0 });
        // Another program gets the whole number, not the rounded one the cell shows.
        const number = typeof cell?.value === "number" && !isDateFormat(this.look(at).format);
        said.push(
          number
            ? this.english
              ? String(clean(cell.value as number))
              : String(clean(cell.value as number)).replace(".", ",")
            : quoted(this.shows(cell)),
        );
      }
      cells.push(line);
      lines.push(said.join("\t"));
    }
    return { text: lines.join("\n"), sheet, rows, column: b.fromColumn, cells };
  }

  /** Puts in what was copied, here or in another program; answers the block it filled. A copy smaller than the block chosen
   * is repeated over it. */
  paste(sheet: number, over: Block, text: string, clip: Clip | null): Block {
    const edits: Edit[] = [];
    const said = text.replaceAll("\r", "").replace(/\n$/, "");
    const cells = clip && clip.text === said ? clip.cells : null;
    const lines = pastedCells(said);
    const height = cells?.length ?? lines.length;
    const width = cells?.[0]?.length ?? Math.max(...lines.map((l) => l.length));
    const out = this.filteredOut(sheet);
    let chosen = 0;
    for (let row = over.fromRow; row <= over.toRow; row += 1) if (!out.has(row)) chosen += 1;
    const rows = cells ? Math.max(height, chosen) : height;
    const columns = cells ? Math.max(width, over.toColumn - over.fromColumn + 1) : width;
    // Into the rows seen, so nothing is written over unseen.
    let row = over.fromRow - 1;
    for (let i = 0; i < rows; i += 1) {
      do row += 1;
      while (out.has(row));
      for (let j = 0; j < columns; j += 1) {
        const at = { sheet, row, column: over.fromColumn + j };
        const from = cells?.[i % height]?.[j % width];
        if (from && clip) {
          const content =
            "formula" in from.content
              ? { formula: copied(from.content.formula, at.row - (clip.rows[i % height] ?? 0), at.column - clip.column - (j % width)) }
              : from.content;
          edits.push({ ...at, content, style: from.style });
        } else {
          const word = lines[i]?.[j];
          if (word === undefined) continue;
          const read = this.understand(word, at);
          edits.push("problem" in read ? { ...at, content: { value: word } } : { ...at, ...read });
        }
      }
    }
    this.change(edits);
    return { ...over, toRow: row, toColumn: over.fromColumn + columns - 1 };
  }

  /** Σ, as in Excel: the run of numbers above the cell, else to its left, as a formula to look at before it is kept. */
  sum(at: Place): string {
    const number = (row: number, column: number) => typeof this.cell({ sheet: at.sheet, row, column })?.value === "number";
    let top = at.row;
    while (top > 0 && number(top - 1, at.column)) top -= 1;
    if (top < at.row) return `=SUM(${cellName(top, at.column)}:${cellName(at.row - 1, at.column)})`;
    let left = at.column;
    while (left > 0 && number(at.row, left - 1)) left -= 1;
    return left < at.column ? `=SUM(${cellName(at.row, left)}:${cellName(at.row, at.column - 1)})` : "=SUM()";
  }

  // ── Kept and saved ──────────────────────────────────────────────────────────────────────────────────────────────────

  /** Every cell that holds something else than the file, or looks otherwise, to be kept beside it. */
  kept(): Kept {
    const found: KeptCell[] = [];
    for (const s of this.sheets.keys())
      for (const cell of this.file.book.cells(s)) {
        const at = { s, r: cell.row, c: cell.column, look: cell.style };
        if (!this.file.changed(cell)) {
          if (this.file.relooked(cell)) found.push(at);
        } else if (cell.formula !== null) found.push({ ...at, f: cell.formula });
        else if (cell.value instanceof CellError) found.push({ ...at, e: cell.value.code });
        else found.push({ ...at, v: cell.value });
      }
    const widths = [...this.sheets.keys()].flatMap((s) => [...this.file.widened(s)].map(([c, w]) => [s, c, w] as const));
    const filters = [...this.sheets.keys()].flatMap((s) => (this.file.refiltered(s) ? [[s, this.sheets[s]?.filters ?? []] as const] : []));
    const kept = {
      cells: found,
      looks: [...this.looksMade],
      ...(widths.length > 0 ? { widths } : {}),
      ...(filters.length > 0 ? { filters } : {}),
    };
    if (this.file === this.came) return kept;
    const outdated = [...this.file.book.formulas()].flatMap((c) => (c.outdated ? [[c.sheet, c.row, c.column] as const] : []));
    return { ...kept, shaped: { bytes: this.file.bytes, proof: this.proof, outdated } };
  }
  /** The file with what was changed, everything else in it as it came. */
  save(): Promise<Uint8Array> {
    return this.file.save();
  }
}

/** "B12", or "B2:C9". */
export const blockName = (b: Block): string =>
  cellName(b.fromRow, b.fromColumn) + (b.fromRow === b.toRow && b.fromColumn === b.toColumn ? "" : `:${cellName(b.toRow, b.toColumn)}`);
export { columnName, sheetInFormula };

/** What a copy of a sheet is called: the next letter or number where its name ends in one (Type A, Type B), else "(2)". */
export function nameOfCopy(name: string, taken: readonly string[]): string {
  const used = new Set(taken.map((n) => n.toLowerCase()));
  const free = (n: string) => n.length <= 31 && !used.has(n.toLowerCase());
  const letter = /^(.*\s)([A-Y])$/.exec(name);
  if (letter?.[2])
    for (let c = letter[2].charCodeAt(0) + 1; c <= 90; c += 1) {
      const next = `${letter[1]}${String.fromCharCode(c)}`;
      if (free(next)) return next;
    }
  const number = /^(.*?)(\d{1,3})$/.exec(name);
  const stem = number ? (number[1] ?? "") : `${name.slice(0, 26).replace(/\s*\(\d+\)$/, "")} (`;
  for (let n = number ? Number(number[2]) + 1 : 2; ; n += 1) {
    const next = `${stem}${n}${number ? "" : ")"}`;
    if (free(next)) return next;
  }
}
