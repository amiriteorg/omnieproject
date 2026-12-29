import type { Cell } from "@omnie/workbook";
import type { Block, Desk } from "./desk.ts";

// Where every row and column of a sheet sits, in pixels: the file's own widths and heights, widened only where a number
// wouldn't fit (Excel shows ##### there), and never past a hidden one.

export interface Geometry {
  /** Each column's left edge, and past the last one the right edge of all; the row numbers' own column isn't in it. */
  readonly x: readonly number[];
  readonly y: readonly number[];
  readonly columns: number;
  readonly rows: number;
  /** Rows and columns that stay in sight, no more than leave room for the rest. */
  readonly frozenRows: number;
  readonly frozenColumns: number;
  readonly merged: readonly Block[];
  /** How large it is drawn: 1 as the file says. */
  readonly scale: number;
  /** The width the row numbers take, and the height of the column letters; a margin where it is only read. */
  readonly head: { readonly width: number; readonly height: number };
}
/** How a sheet is drawn, besides what is on it. */
export interface Drawn {
  readonly scale?: number;
  readonly heads?: boolean;
  /** Columns drawn wider than the file has them, in characters. */
  readonly wider?: ReadonlyMap<number, number>;
  /** What a cell is drawn as saying, where that isn't what the file says. */
  readonly says?: (cell: Cell) => string;
}
const HEAD = { width: 46, height: 26 } as const;
/** Only read, it has neither, but room round it as a page has. */
const MARGIN = { width: 14, height: 10 } as const;
/** Room past the last cell, to go on writing in. */
const MORE_ROWS = 30;
const MORE_COLUMNS = 4;
/** As far as a sheet goes here: Excel's own go further, and nobody has been there. */
export const LAST = { row: 99_999, column: 1_023 } as const;

/** `room` is what there is to be room for besides what is written: the cell one has gone to, and the width in sight. */
export function geometryOf(
  desk: Desk,
  sheet: number,
  rowHeight: number,
  measure: (text: string, bold: boolean) => number,
  room: { readonly row: number; readonly column: number; readonly width: number } = { row: 0, column: 0, width: 0 },
  { scale = 1, heads = true, wider, says = (c) => desk.shows(c) }: Drawn = {},
): Geometry {
  const head = heads ? HEAD : MARGIN;
  const layout = desk.sheets[sheet];
  const used = desk.file.book.sheet(sheet).used;
  // A chart may reach past the last cell: there is room for it all.
  const reach = (layout?.charts ?? []).map((c) => ({
    column: c.to?.column ?? c.from.column + Math.ceil((c.from.across + (c.size?.width ?? 0)) / 60),
    row: c.to?.row ?? c.from.row + Math.ceil((c.from.down + (c.size?.height ?? 0)) / rowHeight),
  }));
  const least = Math.max(Math.max(used.column, room.column) + 1 + MORE_COLUMNS, 12, ...reach.map((r) => r.column + 2));
  const rows = Math.max(Math.max(used.row, room.row) + 1 + MORE_ROWS, ...reach.map((r) => r.row + 2));
  const merged = layout?.merged ?? [];
  const inMerge = (row: number, column: number) =>
    merged.some((m) => row >= m.fromRow && row <= m.toRow && column >= m.fromColumn && column <= m.toColumn);
  const signed = desk.file.signed(sheet);
  const sign = (row: number, column: number) =>
    signed.some((b) => row >= b.fromRow && row <= b.toRow && column >= b.fromColumn && column <= b.toColumn) ? 16 : 0;
  const needs = new Map<number, number>();
  /** The largest writing on a row the file gives no height: the row grows to it, as Excel's do. */
  const tallest = new Map<number, number>();
  for (const cell of desk.file.book.cells(sheet)) {
    const { size } = desk.file.look(cell);
    if (size > 12 && cell.value !== null) tallest.set(cell.row, Math.max(tallest.get(cell.row) ?? 0, size));
    if (typeof cell.value !== "number" || inMerge(cell.row, cell.column)) continue;
    needs.set(
      cell.column,
      Math.max(
        needs.get(cell.column) ?? 0,
        (measure(says(cell), desk.file.look(cell).bold) * Math.max(10.4, desk.file.look(cell).size)) / 10.4 +
          16 +
          sign(cell.row, cell.column),
      ),
    );
  }
  const x = [0];
  // On to the edge of the window: a sheet that ended half way across a wide screen looked broken.
  let columns = least;
  for (let c = 0; c < columns || (c < least + 60 && head.width + (x[c] ?? 0) < room.width); c += 1) {
    columns = Math.max(columns, c + 1);
    const own = layout?.widths.get(c) ?? layout?.columnWidth ?? 9;
    const width = own === 0 ? 0 : Math.max(own, wider?.get(c) ?? 0);
    const wide = width === 0 ? 0 : Math.max(30, Math.round(width * 7 + 5), Math.min(180, Math.ceil(needs.get(c) ?? 0)));
    x.push((x[c] ?? 0) + Math.round(wide * scale));
  }
  const y = [0];
  for (let r = 0; r < rows; r += 1) {
    const height = layout?.heights.get(r);
    const high =
      height === 0 ? 0 : Math.max(rowHeight, Math.round((height === undefined ? (tallest.get(r) ?? 0) * 1.35 : height) * (4 / 3)));
    y.push((y[r] ?? 0) + Math.round(high * scale));
  }
  return {
    x,
    y,
    columns,
    rows,
    frozenRows: Math.min(layout?.frozen.rows ?? 0, 12),
    frozenColumns: Math.min(layout?.frozen.columns ?? 0, 6),
    merged,
    scale,
    head,
  };
}

/** Characters as pixels, and back: Excel's own measure of a column. */
const PER = 7;
const PAD = 5;
export const charactersOf = (pixels: number): number => Math.max(1, Math.round(((pixels - PAD) / PER) * 100) / 100);
/** The widest a column is made to fit what is in it, in pixels: a long note runs on, or wraps. */
const FITTED = 380;

/** The width a column needs for what these rows of it hold (every row, where none are named), in pixels; null where that is
 * nothing. A title, which runs on over the cells beside it, doesn't count, nor what is wrapped but for its longest word. */
export function fitted(
  desk: Desk,
  sheet: number,
  column: number,
  measure: (text: string, bold: boolean) => number,
  rows: ((row: number) => boolean) | null = null,
): number | null {
  let most = 0;
  for (const cell of desk.file.book.cells(sheet)) {
    if (cell.column !== column || cell.value === null || (rows && !rows(cell.row))) continue;
    const look = desk.file.look(cell);
    if (look.size > 12 && !rows) continue;
    const said = desk.shows(cell);
    const parts = look.wraps ? said.split(/\s+/) : [said];
    for (const p of parts) most = Math.max(most, (measure(p, look.bold) * Math.max(10.4, look.size)) / 10.4);
  }
  return most === 0 ? null : Math.min(FITTED, Math.max(38, Math.ceil(most) + 18));
}

/** How large a sheet can be drawn with all its columns in sight: no smaller than it can be read, no larger than half as much again. */
export function fitting(g: Geometry, last: number, room: number): number {
  const wide = (g.x[Math.min(last + 1, g.columns)] ?? 0) / g.scale;
  return wide === 0 ? 1 : Math.max(0.5, Math.min(1.5, Math.floor(((room - g.head.width - 6) / wide) * 100) / 100));
}

/** The row or column that `at` pixels falls in. */
export function indexAt(edges: readonly number[], at: number): number {
  let low = 0;
  let high = Math.max(0, edges.length - 2);
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if ((edges[middle] ?? 0) <= at) low = middle;
    else high = middle - 1;
  }
  return low;
}

export const mergeAt = (g: Geometry, row: number, column: number): Block | null =>
  g.merged.find((m) => row >= m.fromRow && row <= m.toRow && column >= m.fromColumn && column <= m.toColumn) ?? null;

/** Where ⌘ and an arrow goes, as in Excel: to the end of what is filled, or on to the next that is. */
export function edgeFrom(
  filled: (row: number, column: number) => boolean,
  from: { readonly row: number; readonly column: number },
  by: readonly [number, number],
  last: { readonly row: number; readonly column: number },
): { readonly row: number; readonly column: number } {
  const inside = (r: number, c: number) => r >= 0 && c >= 0 && r <= last.row && c <= last.column;
  let { row, column } = from;
  const [down, right] = by;
  if (!inside(row + down, column + right)) return from;
  const running = filled(row, column) && filled(row + down, column + right);
  do {
    row += down;
    column += right;
  } while (inside(row + down, column + right) && (running ? filled(row + down, column + right) : !filled(row, column)));
  return { row, column };
}
