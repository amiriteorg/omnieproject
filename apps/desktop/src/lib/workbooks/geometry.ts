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
}
/** The width the row numbers take, and the height of the column letters. */
export const HEAD_WIDTH = 46;
export const HEAD_HEIGHT = 26;
/** Room past the last cell, to go on writing in. */
const MORE_ROWS = 30;
const MORE_COLUMNS = 4;

export function geometryOf(desk: Desk, sheet: number, rowHeight: number, measure: (text: string, bold: boolean) => number): Geometry {
  const layout = desk.sheets[sheet];
  const used = desk.file.book.sheet(sheet).used;
  const columns = Math.max(used.column + 1 + MORE_COLUMNS, 12);
  const rows = used.row + 1 + MORE_ROWS;
  const merged = layout?.merged ?? [];
  const inMerge = (row: number, column: number) =>
    merged.some((m) => row >= m.fromRow && row <= m.toRow && column >= m.fromColumn && column <= m.toColumn);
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
        (measure(desk.shows(cell), desk.file.look(cell).bold) * Math.max(10.4, desk.file.look(cell).size)) / 10.4 + 16,
      ),
    );
  }
  const x = [0];
  for (let c = 0; c < columns; c += 1) {
    const width = layout?.widths.get(c) ?? layout?.columnWidth ?? 9;
    x.push((x[c] ?? 0) + (width === 0 ? 0 : Math.max(30, Math.round(width * 7 + 5), Math.min(180, Math.ceil(needs.get(c) ?? 0)))));
  }
  const y = [0];
  for (let r = 0; r < rows; r += 1) {
    const height = layout?.heights.get(r);
    y.push(
      (y[r] ?? 0) +
        (height === 0 ? 0 : Math.max(rowHeight, Math.round((height === undefined ? (tallest.get(r) ?? 0) * 1.35 : height) * (4 / 3)))),
    );
  }
  return {
    x,
    y,
    columns,
    rows,
    frozenRows: Math.min(layout?.frozen.rows ?? 0, 12),
    frozenColumns: Math.min(layout?.frozen.columns ?? 0, 6),
    merged,
  };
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
