import { CellError, type ErrorCode, isError, toBoolean, toNumber, toText, type Value } from "./value.ts";

// Several values at once: an area of a sheet, or an array a formula worked out. And how a function reads what it is given.

export interface Grid {
  readonly rows: number;
  readonly columns: number;
  /** 0, 0 is the first; past the end is an empty cell. */
  at(row: number, column: number): Value;
  /** Every value that is there, empty cells left out where the grid knows them. */
  values(): Iterable<Value>;
  /** Cut to what the sheet uses, so a whole column isn't a million rows. */
  used(): Grid;
}

export const isGrid = (v: unknown): v is Grid => typeof v === "object" && v !== null && "columns" in v && "at" in v;

export class ArrayGrid implements Grid {
  readonly cells: readonly (readonly Value[])[];
  constructor(cells: readonly (readonly Value[])[]) {
    this.cells = cells;
  }
  get rows(): number {
    return this.cells.length;
  }
  get columns(): number {
    return this.cells[0]?.length ?? 0;
  }
  at(row: number, column: number): Value {
    return this.cells[row]?.[column] ?? null;
  }
  *values(): Iterable<Value> {
    for (const row of this.cells) yield* row;
  }
  used(): Grid {
    return this;
  }
}

export const build = (rows: number, columns: number, value: (row: number, column: number) => Value): Grid =>
  new ArrayGrid(Array.from({ length: rows }, (_, r) => Array.from({ length: columns }, (_, c) => value(r, c))));

/** What a function is given: a value, several, or nothing between two commas. */
export type Argument = Value | Grid | undefined;

/** An error that ends the function it is met in, as #DIV/0! in a SUM does. Caught where the cell is worked out. */
export class Fault extends Error {
  readonly error: CellError;
  constructor(error: CellError | ErrorCode) {
    super("fault");
    this.name = "Fault";
    this.error = typeof error === "string" ? CellError.of(error) : error;
  }
}

const orFault = <T>(v: T | CellError): T => {
  if (isError(v)) throw new Fault(v);
  return v as T;
};

/** The one value of an argument: a grid's first. */
export const single = (a: Argument): Value => (isGrid(a) ? a.at(0, 0) : (a ?? null));
export const numberOf = (a: Argument, otherwise = 0): number => (a === undefined ? otherwise : orFault(toNumber(single(a))));
export const textOf = (a: Argument, otherwise = ""): string => (a === undefined ? otherwise : orFault(toText(single(a))));
export const booleanOf = (a: Argument, otherwise = false): boolean => (a === undefined ? otherwise : orFault(toBoolean(single(a))));
export const gridOf = (a: Argument): Grid => (isGrid(a) ? a : new ArrayGrid([[a ?? null]]));

/** Every value given, each with whether it came from cells: text in a cell is passed over where typed text counts. */
export function* each(args: readonly Argument[]): Iterable<readonly [Value, boolean]> {
  for (const a of args) {
    if (isGrid(a)) for (const v of a.values()) yield [v, true];
    else yield [a ?? null, false];
  }
}

/** The numbers among what is given, as SUM and its kin take them. An error among them is the answer. */
export function numbers(args: readonly Argument[]): number[] {
  const found: number[] = [];
  for (const [v, fromCells] of each(args)) {
    if (isError(v)) throw new Fault(v);
    if (typeof v === "number") found.push(v);
    else if (!fromCells && v !== null) found.push(orFault(toNumber(v)));
  }
  return found;
}

/** `f` on a value, or on each of several. */
export const mapped = (a: Argument, f: (v: Value) => Value): Value | Grid => {
  if (!isGrid(a)) return f(a ?? null);
  const g = a.used();
  return g.rows * g.columns === 1 ? f(g.at(0, 0)) : build(g.rows, g.columns, (r, c) => f(g.at(r, c)));
};

/** `f` on two, pair by pair; one row, one column or one value is used again for each of the other's. */
export function paired(a: Value | Grid, b: Value | Grid, f: (x: Value, y: Value) => Value): Value | Grid {
  if (!isGrid(a) && !isGrid(b)) return f(a, b);
  const [p, q] = [gridOf(a).used(), gridOf(b).used()];
  const pick = (g: Grid, r: number, c: number): Value => {
    if ((g.rows > 1 && r >= g.rows) || (g.columns > 1 && c >= g.columns)) return CellError.of("#N/A");
    return g.at(g.rows === 1 ? 0 : r, g.columns === 1 ? 0 : c);
  };
  return build(Math.max(p.rows, q.rows), Math.max(p.columns, q.columns), (r, c) => f(pick(p, r, c), pick(q, r, c)));
}
