import { CellError } from "./value.ts";

// A formula as an Excel file writes it (English names, "," between arguments, "." in numbers), read into words and then a
// tree. What can't be read is an UnreadableError with the reason, never a guess: the cell then keeps Excel's own answer.

export const MAX_COLUMNS = 16_384;
export const MAX_ROWS = 1_048_576;

/** Why a formula isn't worked out: a function Omnie doesn't have, a sheet that isn't there, a sign it can't read. */
export class UnreadableError extends Error {
  constructor(why: string) {
    super(why);
    this.name = "UnreadableError";
  }
}

/** 0 is A, 26 is AA. */
export function columnName(index: number): string {
  let name = "";
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) name = String.fromCharCode(65 + ((n - 1) % 26)) + name;
  return name;
}
export function columnIndex(name: string): number {
  let n = 0;
  for (const letter of name.toUpperCase()) n = n * 26 + letter.charCodeAt(0) - 64;
  return n - 1;
}
/** Row 0, column 0 is "A1". */
export const cellName = (row: number, column: number): string => columnName(column) + String(row + 1);

/** One end of a reference; `fixedRow` and `fixedColumn` are its $ signs. */
export interface Corner {
  readonly row: number;
  readonly column: number;
  readonly fixedRow: boolean;
  readonly fixedColumn: boolean;
}

export interface Reference {
  readonly kind: "reference";
  readonly from: Corner;
  readonly to: Corner;
  /** Written as one cell (A1), not a range (A1:A1). */
  readonly single: boolean;
  /** Whole columns (A:C) or whole rows (1:3). */
  readonly whole: "columns" | "rows" | null;
  /** The sheet as written, or a run of them ("Type A:Type F"); null for the formula's own. */
  readonly sheet: string | null;
}

export type Node =
  | { readonly kind: "value"; readonly value: number | string | boolean | CellError }
  | { readonly kind: "nothing" }
  | Reference
  | { readonly kind: "name"; readonly name: string }
  | { readonly kind: "table"; readonly table: string; readonly part: string }
  | { readonly kind: "array"; readonly rows: readonly (readonly (number | string | boolean | CellError)[])[] }
  | { readonly kind: "group"; readonly inner: Node }
  | { readonly kind: "union"; readonly parts: readonly Node[] }
  | { readonly kind: "minus"; readonly inner: Node }
  | { readonly kind: "percent"; readonly inner: Node }
  | { readonly kind: "span"; readonly left: Node; readonly right: Node }
  | { readonly kind: "operation"; readonly sign: string; readonly left: Node; readonly right: Node }
  | { readonly kind: "call"; readonly name: string; readonly args: readonly Node[] };

type Token = { readonly text: string } & (
  | { readonly kind: "space" }
  | { readonly kind: "value"; readonly value: number | string | boolean | CellError }
  | { readonly kind: "reference"; readonly reference: Reference }
  | { readonly kind: "name"; readonly name: string }
  | { readonly kind: "table"; readonly table: string; readonly part: string }
  | { readonly kind: "function"; readonly name: string }
  | { readonly kind: "sign" }
);
export type FormulaToken = Token;

const SPACE = /\s+/y;
const TEXT = /"(?:[^"]|"")*"/y;
const ERROR = /#(?:DIV\/0!|VALUE!|REF!|NAME\?|N\/A|NUM!|NULL!|SPILL!|CALC!)/y;
const NUMBER = /(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/y;
const SHEET = /(?:'((?:[^']|'')+)'|([\p{L}_\\][\p{L}\p{N}_.\\]*(?::[\p{L}_][\p{L}\p{N}_.]*)?|\[\d+\][\p{L}\p{N}_. ]*))!/uy;
const AREA = /\$?[A-Za-z]{1,3}\$?\d+(?::\$?[A-Za-z]{1,3}\$?\d+)?(?![\p{L}\p{N}_(.])/uy;
const COLUMNS = /\$?[A-Za-z]{1,3}:\$?[A-Za-z]{1,3}(?![\p{L}\p{N}_(.])/uy;
const ROWS = /\$?\d+:\$?\d+(?![\p{L}\p{N}_(.])/uy;
const FUNCTION = /[\p{L}_][\p{L}\p{N}_.]*(?=\()/uy;
const NAME = /[\p{L}_\\][\p{L}\p{N}_.\\]*/uy;
const SIGN = /<>|<=|>=|[-+*/^&=<>%(),;{}:]/y;
/** What a file writes before a function newer than its format. */
const NEWER = /^(_xlfn\.|_xlws\.|_xludf\.)+/i;

const corner = (column: string, row: string): Corner => ({
  column: columnIndex(column.replace("$", "")),
  row: Number(row.replace("$", "")) - 1,
  fixedColumn: column.startsWith("$"),
  fixedRow: row.startsWith("$"),
});

/** "$A$1:B2", "A:C" or "1:3" as a reference on `sheet`. */
export function readReference(text: string, sheet: string | null = null): Reference {
  const cells = /^(\$?[A-Za-z]{1,3})(\$?\d+)(?::(\$?[A-Za-z]{1,3})(\$?\d+))?$/.exec(text);
  if (cells?.[1] && cells[2]) {
    const from = corner(cells[1], cells[2]);
    const to = cells[3] && cells[4] ? corner(cells[3], cells[4]) : from;
    if (from.row < 0 || to.row < 0 || from.row >= MAX_ROWS || to.row >= MAX_ROWS) throw new UnreadableError(`cell ${text}`);
    return { kind: "reference", from, to, single: !cells[3], whole: null, sheet };
  }
  const [a = "", b = ""] = text.split(":");
  const columns = /[A-Za-z]/.test(a);
  const from = columns ? corner(a, "$1") : corner("$A", a);
  const to = columns ? corner(b, `$${MAX_ROWS}`) : corner(`$${columnName(MAX_COLUMNS - 1)}`, b);
  return { kind: "reference", from, to, single: false, whole: columns ? "columns" : "rows", sheet };
}

/** The words of a formula in order, spaces too, so they join back into the text they came from. `lenient`: a sign that can't be
 * read is a word of its own, for one who moves the references and leaves the rest as it stands. */
export function tokens(formula: string, lenient = false): Token[] {
  const found: Token[] = [];
  let at = 0;
  const take = (pattern: RegExp): RegExpExecArray | null => {
    pattern.lastIndex = at;
    const match = pattern.exec(formula);
    if (match) at = pattern.lastIndex;
    return match;
  };
  while (at < formula.length) {
    const start = at;
    const text = () => formula.slice(start, at);
    let m = take(SPACE);
    if (m) {
      found.push({ kind: "space", text: text() });
      continue;
    }
    m = take(TEXT);
    if (m) {
      found.push({ kind: "value", value: m[0].slice(1, -1).replaceAll('""', '"'), text: text() });
      continue;
    }
    m = take(ERROR);
    if (m) {
      found.push({ kind: "value", value: CellError.of(m[0]), text: text() });
      continue;
    }
    m = take(SHEET);
    if (m) {
      const sheet = (m[1] ?? m[2] ?? "").replaceAll("''", "'");
      const place = take(AREA) ?? take(COLUMNS) ?? take(ROWS);
      if (place) found.push({ kind: "reference", reference: readReference(place[0], sheet), text: text() });
      else if (take(ERROR)) found.push({ kind: "value", value: CellError.of("#REF!"), text: text() });
      else if (lenient) found.push({ kind: "sign", text: text() });
      else throw new UnreadableError(`sheet ${sheet}`);
      continue;
    }
    m = take(FUNCTION);
    if (m) {
      found.push({ kind: "function", name: m[0].toUpperCase().replace(NEWER, ""), text: text() });
      continue;
    }
    m = take(AREA) ?? take(COLUMNS) ?? take(ROWS);
    if (m) {
      found.push({ kind: "reference", reference: readReference(m[0]), text: text() });
      continue;
    }
    m = formula[at] === "[" ? null : take(NAME);
    if (formula[at] === "[") {
      const table = m?.[0] ?? "";
      let part: string;
      try {
        part = bracketed(formula, at);
      } catch (e) {
        if (!lenient) throw e;
        at += 1;
        found.push({ kind: "sign", text: text() });
        continue;
      }
      at += part.length + 2;
      found.push({ kind: "table", table, part, text: text() });
      continue;
    }
    if (m) {
      const word = m[0].toUpperCase();
      if (word === "TRUE" || word === "FALSE") found.push({ kind: "value", value: word === "TRUE", text: text() });
      else found.push({ kind: "name", name: m[0], text: text() });
      continue;
    }
    m = take(NUMBER);
    if (m) {
      found.push({ kind: "value", value: Number(m[0]), text: text() });
      continue;
    }
    if (!take(SIGN)) {
      if (!lenient) throw new UnreadableError(`sign ${formula[at] ?? ""}`);
      at += 1;
    }
    found.push({ kind: "sign", text: text() });
  }
  return found;
}

/** What is between the bracket at `start` and the one that closes it; `'` before a bracket means the bracket itself. */
function bracketed(formula: string, start: number): string {
  let depth = 0;
  for (let i = start; i < formula.length; i++) {
    const c = formula[i];
    if (c === "'") i += 1;
    else if (c === "[") depth += 1;
    else if (c === "]") {
      depth -= 1;
      if (depth === 0) return formula.slice(start + 1, i);
    }
  }
  throw new UnreadableError("sign [");
}

/** Loosest first. A minus before a value binds tighter than ^, as in Excel: =-2^2 is 4. */
const LEVELS: readonly (readonly string[])[] = [["=", "<>", "<", ">", "<=", ">="], ["&"], ["+", "-"], ["*", "/"], ["^"]];

/** A formula, without its "=", as a tree. */
export function parse(formula: string): Node {
  const words = tokens(formula).filter((t) => t.kind !== "space");
  let at = 0;
  const is = (sign: string) => words[at]?.kind === "sign" && words[at]?.text === sign;
  const expect = (sign: string) => {
    if (!is(sign)) throw new UnreadableError(`${sign} missing`);
    at += 1;
  };
  const level = (depth: number): Node => {
    const signs = LEVELS[depth];
    if (!signs) return signed();
    let left = level(depth + 1);
    for (;;) {
      const word = words[at];
      if (word?.kind !== "sign" || !signs.includes(word.text)) return left;
      at += 1;
      left = { kind: "operation", sign: word.text, left, right: level(depth + 1) };
    }
  };
  const signed = (): Node => {
    if (is("-")) {
      at += 1;
      return { kind: "minus", inner: signed() };
    }
    if (is("+")) {
      at += 1;
      return signed();
    }
    let value = primary();
    while (is(":")) {
      at += 1;
      value = { kind: "span", left: value, right: primary() };
    }
    while (is("%")) {
      at += 1;
      value = { kind: "percent", inner: value };
    }
    return value;
  };
  const args = (): Node[] => {
    const list: Node[] = [];
    if (is(")")) return list;
    for (;;) {
      list.push(is(",") || is(";") || is(")") ? { kind: "nothing" } : level(0));
      if (!is(",") && !is(";")) return list;
      at += 1;
    }
  };
  const array = (): Node => {
    const rows: (number | string | boolean | CellError)[][] = [[]];
    for (;;) {
      const minus = is("-");
      if (minus) at += 1;
      const word = words[at++];
      if (word?.kind !== "value") throw new UnreadableError("list");
      rows.at(-1)?.push(minus ? -Number(word.value) : word.value);
      if (is(";")) rows.push([]);
      else if (!is(",")) break;
      at += 1;
    }
    expect("}");
    return { kind: "array", rows };
  };
  const primary = (): Node => {
    const word = words[at++];
    switch (word?.kind) {
      case "value":
        return { kind: "value", value: word.value };
      case "reference":
        return word.reference;
      case "name":
        return { kind: "name", name: word.name };
      case "table":
        return { kind: "table", table: word.table, part: word.part };
      case "function": {
        expect("(");
        const list = args();
        expect(")");
        return { kind: "call", name: word.name, args: list };
      }
      case "sign": {
        if (word.text === "{") return array();
        if (word.text !== "(") break;
        const parts = [level(0)];
        while (is(",")) {
          at += 1;
          parts.push(level(0));
        }
        expect(")");
        const [only] = parts;
        return parts.length === 1 && only ? { kind: "group", inner: only } : { kind: "union", parts };
      }
    }
    throw new UnreadableError(word ? `sign ${word.text}` : "ends too soon");
  };
  const tree = level(0);
  if (at < words.length) throw new UnreadableError(`sign ${words[at]?.text ?? ""}`);
  return tree;
}

const moved = (r: Reference, rows: number, columns: number): string | null => {
  const end = (c: Corner) => {
    const row = c.fixedRow ? c.row : c.row + rows;
    const column = c.fixedColumn ? c.column : c.column + columns;
    if (row < 0 || column < 0 || row >= MAX_ROWS || column >= MAX_COLUMNS) return null;
    return (
      (r.whole === "rows" ? "" : (c.fixedColumn ? "$" : "") + columnName(column)) +
      (r.whole === "columns" ? "" : (c.fixedRow ? "$" : "") + String(row + 1))
    );
  };
  const [from, to] = [end(r.from), end(r.to)];
  if (from === null || to === null) return null;
  return r.single ? from : `${from}:${to}`;
};

/** The formula as it reads copied `rows` down and `columns` to the right: what isn't held with $ moves along. */
export function copied(formula: string, rows: number, columns: number): string {
  return tokens(formula)
    .map((t) => {
      if (t.kind !== "reference") return t.text;
      const place = moved(t.reference, rows, columns);
      const sheet = t.text.slice(0, t.text.lastIndexOf("!") + 1);
      return place === null ? "#REF!" : sheet + place;
    })
    .join("");
}

const written = (c: Corner, whole: Reference["whole"]) =>
  (whole === "rows" ? "" : (c.fixedColumn ? "$" : "") + columnName(c.column)) +
  (whole === "columns" ? "" : (c.fixedRow ? "$" : "") + String(c.row + 1));
/** A sheet's name before a cell in a formula, or a run of them: in quotes where it isn't one plain word. */
export const sheetInFormula = (name: string): string =>
  `${/^[\p{L}_][\p{L}\p{N}_]*$/u.test(name) && !/^(?:[a-z]{1,3}\d+|r\d*|c\d*|r\d*c\d*)$/i.test(name) ? name : `'${name.replaceAll("'", "''")}'`}!`;

/** The formula with each of its references changed: the same one where it stays, null where there is nothing left of it. All
 * else stands as it was written, also what Omnie can't read. */
export function rewritten(formula: string, change: (r: Reference) => Reference | null): string {
  return tokens(formula, true)
    .map((t) => {
      if (t.kind !== "reference") return t.text;
      const now = change(t.reference);
      if (now === t.reference) return t.text;
      const sheet =
        now !== null && now.sheet !== t.reference.sheet
          ? now.sheet === null
            ? ""
            : sheetInFormula(now.sheet)
          : t.text.slice(0, t.text.lastIndexOf("!") + 1);
      if (now === null) return `${sheet}#REF!`;
      return sheet + written(now.from, now.whole) + (now.single ? "" : `:${written(now.to, now.whole)}`);
    })
    .join("");
}

/** The formula as seen from its own cell: two cells copied from one another give the same text. */
export function pattern(formula: string, row: number, column: number): string {
  const end = (c: Corner) => `${c.fixedRow ? `R${c.row}` : `r${c.row - row}`}${c.fixedColumn ? `C${c.column}` : `c${c.column - column}`}`;
  return tokens(formula)
    .filter((t) => t.kind !== "space")
    .map((t) => {
      if (t.kind !== "reference") return t.kind === "value" ? t.text : t.text.toUpperCase();
      const r = t.reference;
      return `${r.sheet === null ? "" : `${r.sheet}!`}${end(r.from)}${r.single ? "" : `:${end(r.to)}`}`;
    })
    .join("");
}
