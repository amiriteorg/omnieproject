import { parseDecimal } from "@omnie/finance";
import { type DesktopUi, fill, type Lang } from "@omnie/localization";
import type { Value } from "@omnie/workbook";
import { type AmountProblem, parseTypedNumber, type TypedLimits } from "./adjust.ts";

// A record worked in as a spreadsheet, read back: what a budget's, a payment plan's, a stade's and a month's hours' readers
// share. Only what a person may change is read, never a figure the sheet works out: Omnie works those out again. A row says
// what it is by a key in column A, which is hidden; a row put in has none. What can't be read is said by its cell, never
// guessed at or dropped, and then nothing is changed.

export type Rows = readonly (readonly Value[])[];

export type SheetProblemCode =
  | AmountProblem
  | "missing"
  | "duplicate"
  | "out-of-range"
  | "not-text"
  | "not-a-date"
  | "not-a-month"
  | "not-a-phase"
  | "not-a-change-order"
  | "not-on"
  | "quarters"
  /** A percent typed with its sign: Excel keeps 55 % as 0.55, which would be read as half a percent. */
  | "share"
  | "locked"
  | "ahead"
  | "outside"
  | "no-column";
export interface SheetProblem {
  /** The cell, as Excel names it ("C14"); "" where it is no one cell. */
  readonly cell: string;
  readonly problem: SheetProblemCode;
}
/** `other`: made from another record than the one it is given back to. */
export type SheetRead<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly reason: "not-ours" | "other" }
  | { readonly ok: false; readonly reason: "problems"; readonly problems: readonly SheetProblem[] };

const PROBLEMS_SAID = 20;

/** A column's letters: 0 is A. */
export const columnLetters = (column: number): string =>
  (column >= 26 ? columnLetters(Math.floor(column / 26) - 1) : "") + String.fromCharCode(65 + (column % 26));
export const cellAt = (column: number, row: number): string => `${columnLetters(column)}${row}`;

const isMistake = (v: Value): v is Exclude<Value, number | string | boolean | null> => typeof v === "object" && v !== null;

const DAY = 86_400_000;
const EPOCH = Date.UTC(1899, 11, 30);
/** Excel's count of days as "YYYY-MM-DD". */
const dayOf = (serial: number): string => new Date(EPOCH + Math.floor(serial) * DAY).toISOString().slice(0, 10);

/** A day as Excel counts it, or as a person writes one, the day first: "22-12-2026", "22.12.26", "2026-12-22". */
export function readDay(v: Value): string | null {
  if (typeof v === "number") return v >= 36_526 && v < 73_051 ? dayOf(v) : null;
  if (typeof v !== "string") return null;
  const t = v.trim();
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(t);
  const dmy = /^(\d{1,2})[./-](\d{1,2})[./-](\d{4}|\d{2})$/.exec(t);
  if (!iso && !dmy) return null;
  const [y = "", m = "", d = ""] = iso ? iso.slice(1) : [dmy?.[3], dmy?.[2], dmy?.[1]];
  const day = `${y.length === 2 ? "20" : ""}${y}-${m.padStart(2, "0")}-${d.padStart(2, "0")}`;
  const at = new Date(`${day}T00:00:00Z`);
  return !Number.isNaN(at.getTime()) && at.toISOString().startsWith(day) ? day : null;
}

const MONTHS: readonly (readonly string[])[] = (["da-DK", "en-GB"] as const).map((l) => {
  const name = new Intl.DateTimeFormat(l, { month: "long", timeZone: "UTC" });
  return Array.from({ length: 12 }, (_, m) => name.format(new Date(Date.UTC(2026, m, 1))).toLowerCase());
});

/** A month as a person writes one in either language ("december 2026", "dec. 2026", "12-2026", "2026-12"), or the day Excel
 * makes of it. */
export function readMonth(v: Value): string | null {
  if (typeof v === "number") return readDay(v)?.slice(0, 7) ?? null;
  if (typeof v !== "string") return null;
  const t = v.trim().toLowerCase();
  const made = (y: string, m: number) => (m >= 1 && m <= 12 ? `${y.length === 2 ? "20" : ""}${y}-${String(m).padStart(2, "0")}` : null);
  const iso = /^(\d{4})[-/.](\d{1,2})$/.exec(t);
  if (iso) return made(iso[1] as string, Number(iso[2]));
  const my = /^(\d{1,2})[-/. ](\d{4})$/.exec(t);
  if (my) return made(my[2] as string, Number(my[1]));
  const said = /^(\p{L}{3,})\.?[ -]?(\d{4}|\d{2})$/u.exec(t);
  if (!said) return readDay(v)?.slice(0, 7) ?? null;
  for (const names of MONTHS) {
    const at = names.findIndex((n) => n.startsWith(said[1] as string));
    if (at >= 0) return made(said[2] as string, at + 1);
  }
  return null;
}

/** The text of a cell, on one line. */
export function textOf(v: Value | undefined): string {
  if (v === null || v === undefined) return "";
  if (isMistake(v)) return v.code;
  if (typeof v === "boolean") return v ? "TRUE" : "FALSE";
  return String(v)
    .replace(/\p{Cc}+/gu, " ")
    .trim();
}
export const isBlank = (v: Value | undefined): boolean => textOf(v) === "";

/** Walks a sheet and gathers what couldn't be read. */
export class SheetReader {
  readonly problems: SheetProblem[] = [];
  private readonly where = new Map<string, string>();
  readonly rows: Rows;
  private readonly lang: Lang;
  constructor(rows: Rows, lang: Lang) {
    this.rows = rows;
    this.lang = lang;
  }

  at(row: number, column: number): Value {
    return this.rows[row - 1]?.[column] ?? null;
  }
  text(row: number, column: number): string {
    return textOf(this.at(row, column));
  }
  blank(row: number, column: number): boolean {
    return isBlank(this.at(row, column));
  }
  /** What a row is, and what follows the first colon in its key. */
  key(row: number): { readonly kind: string; readonly rest: string } {
    const key = this.text(row, 0);
    const colon = key.indexOf(":");
    return colon < 0 ? { kind: key, rest: "" } : { kind: key.slice(0, colon), rest: key.slice(colon + 1) };
  }
  /** The row with this key, from 1; 0 where there is none. */
  find(kind: string): number {
    return this.rows.findIndex((_, i) => this.key(i + 1).kind === kind) + 1;
  }
  fail(row: number, column: number, problem: SheetProblemCode): void {
    this.failAt(row === 0 ? "" : cellAt(column, row), problem);
  }
  private failAt(cell: string, problem: SheetProblemCode): void {
    if (this.problems.length < PROBLEMS_SAID && !this.problems.some((p) => p.cell === cell)) this.problems.push({ cell, problem });
  }
  /** A number, rounded to the decimals kept: a formula written in the cell may give more. Empty is `blank`. */
  number(row: number, column: number, limits: TypedLimits, blank: string | null = "0"): string {
    const v = this.at(row, column);
    if (isBlank(v)) {
      if (blank === null) this.fail(row, column, "empty");
      return blank ?? "0";
    }
    const read =
      typeof v === "number"
        ? parseTypedNumber(plainNumber(v, limits.decimals), "en", limits)
        : typeof v === "string"
          ? parseTypedNumber(v, this.lang, limits)
          : ({ ok: false, problem: "not-a-number" } as const);
    if (read.ok) return read.amount;
    this.fail(row, column, read.problem);
    return "0";
  }
  /** A day, or null where the cell is empty. */
  day(row: number, column: number): string | null {
    if (this.blank(row, column)) return null;
    const day = readDay(this.at(row, column));
    if (day === null) this.fail(row, column, "not-a-date");
    return day;
  }
  /** Where each column is now: a column may have been put in before it. By its head; by its place where no head is known, as in
   * a file made in the other language. */
  columns<K extends string>(head: number, heads: Readonly<Record<K, readonly [title: string, column: number]>>): Record<K, number> {
    const titles = (this.rows[head - 1] ?? []).map(textOf);
    const all = Object.entries(heads) as [K, readonly [string, number]][];
    const known = all.some(([, [title]]) => titles.includes(title.trim()));
    return Object.fromEntries(
      all.map(([key, [title, column]]) => {
        if (!known || titles[column] === title.trim()) return [key, column];
        const now = titles.indexOf(title.trim());
        if (now < 0) this.fail(head, column, "no-column");
        return [key, now < 0 ? column : now];
      }),
    ) as Record<K, number>;
  }
  /** What the record's own reader refuses is said by the cell the field came from. */
  from(path: string, row: number, column: number): void {
    this.where.set(path, cellAt(column, row));
  }
  refused(problems: readonly { readonly path: string; readonly problem: string }[]): void {
    for (const p of problems) {
      let path = p.path;
      while (path !== "" && !this.where.has(path)) path = path.slice(0, Math.max(0, path.lastIndexOf(".")));
      this.failAt(this.where.get(path) ?? "", (p.problem === "unknown" ? "not-text" : p.problem) as SheetProblemCode);
    }
  }
}

/** A number as Excel shows it, 15 digits, and to `decimals`, as plain decimal text. */
function plainNumber(n: number, decimals: number): string {
  const shown = Number(n.toPrecision(15));
  if (!Number.isFinite(shown) || Math.abs(shown) >= 1e21) return "9".repeat(40);
  const text = String(shown);
  if (text.includes("e")) return "0";
  const [whole = "0", fraction = ""] = text.replace("-", "").split(".");
  if (fraction.length <= decimals) return text;
  // Half up, as Omnie rounds money, on the digits themselves.
  const up = Number(fraction[decimals]) >= 5 ? 1n : 0n;
  const digits = (BigInt(whole + fraction.slice(0, decimals)) + up).toString().padStart(decimals + 1, "0");
  const cut = digits.length - decimals;
  const rounded = decimals === 0 ? digits : `${digits.slice(0, cut)}.${digits.slice(cut)}`;
  return shown < 0 && /[1-9]/.test(rounded) ? `-${rounded}` : rounded;
}

/** Longer text, with its line breaks: `now` where the cell still says the same. */
export function longText(v: Value, now: string): string {
  const flat = (s: string) => s.replace(/\s+/gu, " ").trim();
  const text = typeof v === "string" ? v.replace(/\r\n?/g, "\n").trim() : textOf(v);
  return flat(text) === flat(now) ? now : text;
}

/** An amount as it was written, where the sheet's is the same ("1.50" and "1.5"). */
export const keptAmount = (was: string | undefined, is: string): string =>
  was !== undefined && parseDecimal(was).eq(parseDecimal(is)) ? was : is;
/** Text as it was, where only the spaces at its ends differ. */
export const keptText = (was: string | undefined, is: string): string => (was !== undefined && textOf(was) === is ? was : is);

const ID = /^[A-Za-z0-9_-]{1,40}$/;
/** The rows' own IDs, each once: a row put in, or copied with its key, has a new one from `make`. */
export function idsOnce(make: () => string): (id: string) => string {
  const seen = new Set<string>();
  return (id) => {
    const own = ID.test(id) && !seen.has(id) ? id : make();
    seen.add(own);
    return own;
  };
}

/** Far past any record: what is left behind far out in a sheet isn't read for nothing. */
const MOST_ROWS = 20_000;
const MOST_COLUMNS = 400;

/** The sheet with this mark in A1, wherever it now is in the file; null where none has it. */
export async function sheetRead(
  bytes: Uint8Array,
  mark: string,
): Promise<{ readonly rows: Rows; readonly isFormula: (row: number, column: number) => boolean } | null> {
  const { platformCompression, WorkbookFile } = await import("@omnie/workbook");
  const { book } = await WorkbookFile.open(bytes, platformCompression);
  const sheet = book.sheets.find((s) => book.value(s.index, 0, 0) === mark);
  if (!sheet) return null;
  const last = Math.min(sheet.used.row + 1, MOST_ROWS);
  const wide = Math.min(sheet.used.column + 1, MOST_COLUMNS);
  return {
    rows: Array.from({ length: last }, (_, r) => Array.from({ length: wide }, (_, c) => book.value(sheet.index, r, c))),
    isFormula: (row, column) => (book.cell(sheet.index, row, column)?.formula ?? null) !== null,
  };
}
export const sheetRows = async (bytes: Uint8Array, mark: string): Promise<Rows | null> => (await sheetRead(bytes, mark))?.rows ?? null;

/** Cells by name in a sentence: the first few, and how many more. */
export const cellsSaid = (t: DesktopUi, cells: readonly string[]): string =>
  cells.slice(0, 4).join(", ") + (cells.length > 4 ? ` ${fill(t.workbooks.more, { count: cells.length - 4 })}` : "");

/** Why a sheet wasn't taken, in words: each cell and what is wrong with it. */
export function sheetProblemText(t: DesktopUi, name: string, read: Exclude<SheetRead<unknown>, { readonly ok: true }>): string {
  const b = t.sheetBack;
  if (read.reason !== "problems") return fill(b[read.reason], { name });
  const problems = read.problems.map((p) => (p.cell === "" ? b.problem[p.problem] : `${p.cell}: ${b.problem[p.problem]}`));
  return fill(b.notRead, { problems: problems.join("; ") });
}
