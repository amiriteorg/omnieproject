import { type Cell, type Look, type Restyle, show } from "@omnie/workbook";
import type { Desk } from "./desk.ts";
import { tidied } from "./tidy.ts";

// "Læs": a sheet drawn to be read, whoever made it. What "Gør pæn" would do to it is drawn and not done: the file stays as it
// is, and what somebody chose for a cell (a colour, a line, bold) stands. A sheet left bare gets its title, heads and totals.

export interface Reading {
  /** What to draw over a cell's own look, by `spot`. */
  readonly dressed: ReadonlyMap<string, Restyle>;
  /** Columns drawn wider, in characters. */
  readonly wider: ReadonlyMap<number, number>;
}
/** What a cell says as it is read: its thousands marked, and no more decimals than one reads, where the file says nothing of it. */
export function saidAs(desk: Desk, reading: Reading | null, cell: Cell | null): string {
  if (cell === null) return "";
  const format = reading?.dressed.get(spot(cell.row, cell.column))?.format;
  return format === undefined ? desk.shows(cell) : show(cell.value, format);
}
export const spot = (row: number, column: number): string => `${row} ${column}`;

const bare = (l: Look) => !l.bold && !l.italic && !l.underline && l.color === null && !l.filled && Object.keys(l.edges).length === 0;

export function readingOf(desk: Desk, sheet: number, measure: (text: string, bold: boolean) => number): Reading {
  // A sheet without a table has only its long decimals cut short.
  const done = tidied(desk, sheet, measure) ?? { cells: [], widths: () => [] };
  const styled = new Set<number>();
  for (const c of desk.file.book.cells(sheet)) if (!bare(desk.file.look(c))) styled.add(c.row);
  // Row by row: a head half in the file's look and half in Omnie's would be neither.
  const dressed = new Map(done.cells.filter((c) => !styled.has(c.row)).map((c) => [spot(c.row, c.column), c.change]));
  // Long decimals are cut to two, and then in the whole column: 0,93 under 1 would be two ways to say the same.
  const plain = [...desk.file.book.cells(sheet)].filter((c) => typeof c.value === "number" && desk.file.look(c).format === "General");
  const long = new Set(
    plain.flatMap((c) => (Math.abs(Number(c.value) * 100 - Math.round(Number(c.value) * 100)) > 1e-6 ? [c.column] : [])),
  );
  for (const c of plain) {
    const at = spot(c.row, c.column);
    if (long.has(c.column) && dressed.get(at)?.format === undefined) dressed.set(at, { ...dressed.get(at), format: "#,##0.00" });
  }
  return { dressed, wider: new Map(done.widths().map((w) => [w.column, w.width])) };
}

/** A look with a change drawn over it. */
export function dressedAs(look: Look, change: Restyle | undefined): Look {
  if (change === undefined) return look;
  const { edges, fill = look.fill, ...rest } = change;
  const now = { ...look.edges };
  for (const [side, e] of Object.entries(edges ?? {}) as [keyof typeof now, (typeof now)[keyof typeof now] | null][])
    if (e) now[side] = e;
    else delete now[side];
  return { ...look, ...rest, fill, filled: fill !== null, edges: now };
}
