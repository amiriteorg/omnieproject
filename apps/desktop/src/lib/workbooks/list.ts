import type { Cell } from "@omnie/workbook";
import { TOTAL } from "../total-words.ts";
import type { Block, Desk } from "./desk.ts";
import { tablesIn } from "./tidy.ts";

// The list a cell stands in, as a person sees one: its heads, its rows, and what is no row of it though it stands among them,
// the totals and the names of groups. What is sorted and filtered goes by it.

export interface List {
  /** The heads' row; the one above the first row where it has none (-1 at the sheet's top). */
  readonly head: number;
  /** Whether that row holds heads. */
  readonly headed: boolean;
  readonly from: number;
  readonly to: number;
  /** Its rows, hidden ones among them, in lots: a group's own, between its name and its total. */
  readonly parts: readonly (readonly number[])[];
}

type Row = ReadonlyMap<number, Cell>;
const holds = (c: Cell | undefined): c is Cell => c !== undefined && ((c.value !== null && c.value !== "") || c.formula !== null);
const textOf = (c: Cell | undefined): string | null => (typeof c?.value === "string" && c.value.trim() !== "" ? c.value.trim() : null);

/** The rows round a cell with something in them, no empty row or column between: what Excel takes to be the list. */
function around(rows: ReadonlyMap<number, Row>, row: number, column: number): Block | null {
  if (!holds(rows.get(row)?.get(column)) && !rows.has(row)) return null;
  let b: Block = { fromRow: row, toRow: row, fromColumn: column, toColumn: column };
  const filled = (r: number, c: number) => holds(rows.get(r)?.get(c));
  const any = (r1: number, r2: number, c1: number, c2: number) => {
    for (let r = Math.max(0, r1); r <= r2; r += 1) for (let c = Math.max(0, c1); c <= c2; c += 1) if (filled(r, c)) return true;
    return false;
  };
  for (let grew = true; grew; ) {
    grew = false;
    const { fromRow: r1, toRow: r2, fromColumn: c1, toColumn: c2 } = b;
    if (r1 > 0 && any(r1 - 1, r1 - 1, c1 - 1, c2 + 1)) b = { ...b, fromRow: r1 - 1 };
    else if (any(r2 + 1, r2 + 1, c1 - 1, c2 + 1)) b = { ...b, toRow: r2 + 1 };
    else if (c1 > 0 && any(r1 - 1, r2 + 1, c1 - 1, c1 - 1)) b = { ...b, fromColumn: c1 - 1 };
    else if (any(r1 - 1, r2 + 1, c2 + 1, c2 + 1)) b = { ...b, toColumn: c2 + 1 };
    else continue;
    grew = true;
  }
  return b;
}

/** Whether a formula adds up a run of its own column above it. */
function addsUp(desk: Desk, c: Cell): boolean {
  if (c.formula === null) return false;
  return desk.file.book
    .sources(c)
    .some((a) => a.sheet === c.sheet && a.column === c.column && a.columns === 1 && a.rows > 1 && a.row + a.rows <= c.row);
}

/** Whether a whole column is chosen, by its letter. */
export const isWholeColumn = (desk: Desk, sheet: number, chosen: Block): boolean =>
  chosen.fromRow === 0 && chosen.toRow >= desk.file.book.sheet(sheet).used.row && chosen.toRow > 0;

/** The list round this cell, or the first one in a whole column; null where there is none. */
export function listAt(
  desk: Desk,
  sheet: number,
  at: { readonly row: number; readonly column: number },
  wholeColumn: boolean,
): List | null {
  const rows = new Map<number, Map<number, Cell>>();
  for (const c of desk.file.book.cells(sheet)) {
    if (!holds(c)) continue;
    const row = rows.get(c.row) ?? new Map<number, Cell>();
    row.set(c.column, c);
    rows.set(c.row, row);
  }
  const tables = tablesIn(desk, sheet);
  const inside = (t: { from: number; to: number }) => at.column >= t.from && at.column <= t.to;
  const table = tables.find((t) => (wholeColumn || (at.row >= t.head && at.row <= t.last)) && inside(t));
  const first = wholeColumn ? [...rows].filter(([, r]) => r.has(at.column)).map(([r]) => r) : [at.row];
  const area = around(rows, table ? table.head + 1 : Math.min(...first), at.column);
  if (!area) return null;
  let [head, last, headed] = [area.fromRow - 1, area.toRow, true];
  if (table) [head, last] = [table.head, table.last];
  else {
    // Titles right on top of it are no part of it, and heads are words over something else than words.
    let top = area.fromRow;
    while (top < last && area.toColumn > area.fromColumn && (rows.get(top)?.size ?? 0) === 1) top += 1;
    const [one, two] = [rows.get(top), rows.get(top + 1)];
    const words = one !== undefined && [...one.values()].every((c) => typeof c.value === "string");
    const other = one !== undefined && two !== undefined && [...one].some(([c]) => textOf(two.get(c)) === null && holds(two.get(c)));
    const bold = (r: Row | undefined) => r !== undefined && [...r.values()].every((c) => desk.file.look(c).bold);
    headed = words && (other || (bold(one) && !bold(two)));
    head = headed ? top : top - 1;
  }
  let { fromColumn: from, toColumn: to } = area;
  // Its keys are in a hidden column of Omnie's own sheets, and a hidden one of anybody's goes with its row too.
  for (let r = head + 1; r <= last; r += 1) for (const c of rows.get(r)?.keys() ?? []) [from, to] = [Math.min(from, c), Math.max(to, c)];

  /** The rows that end a lot: totals, what is reckoned from them right under them, and the name of a group. */
  const totals = new Set<number>();
  const parts: number[][] = [[]];
  for (let r = head + 1; r <= last; r += 1) {
    const row = rows.get(r);
    const cells = [...(row?.values() ?? [])];
    const label = cells.map((c) => textOf(c)).find((x) => x !== null) ?? "";
    const strong = cells.some((c) => desk.file.look(c).bold);
    const total =
      cells.some((c) => addsUp(desk, c)) ||
      (TOTAL.test(label) && (strong || r === last)) ||
      cells.some(
        (c) => c.formula !== null && desk.file.book.sources(c).some((a) => a.sheet === sheet && a.rows === 1 && totals.has(a.row)),
      );
    const only = cells[0];
    const group = !total && cells.length === 1 && to > from + 1 && textOf(only) !== null && desk.file.look(only ?? null).bold;
    if (total) totals.add(r);
    if (total || group) parts.push([]);
    else if (row) parts.at(-1)?.push(r);
  }
  return { head, headed, from, to, parts: parts.filter((p) => p.length > 0) };
}
