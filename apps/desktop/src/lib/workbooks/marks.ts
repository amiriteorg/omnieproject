import { isDateFormat, type Marking, type MarkName } from "@omnie/workbook";
import type { Block, Desk } from "./desk.ts";
import { isWholeColumn, listAt } from "./list.ts";

// What a mark ("Fremhæv") is put on: the cells chosen, or, with one cell chosen, its whole column in the list it stands in, but
// for the heads and the totals. A total among its figures would have the longest bar and say nothing of the others.

export interface Markable {
  readonly sheet: number;
  readonly on: readonly Block[];
  /** Whether there are figures to compare; the same twice can be found among words too. */
  readonly figures: boolean;
  readonly below: boolean;
  /** Those they have now. */
  readonly has: readonly MarkName[];
}

/** The rows as blocks of a column, those next to one another together. */
function runs(rows: readonly number[], fromColumn: number, toColumn: number): readonly Block[] {
  const found: Block[] = [];
  for (const r of [...rows].sort((a, b) => a - b)) {
    const last = found.at(-1);
    if (last?.toRow === r - 1) found[found.length - 1] = { ...last, toRow: r };
    else found.push({ fromRow: r, toRow: r, fromColumn, toColumn });
  }
  return found;
}

export function markable(desk: Desk, sheet: number, at: { readonly row: number; readonly column: number }, chosen: Block): Markable | null {
  const { used } = desk.file.book.sheet(sheet);
  const one = chosen.fromRow === chosen.toRow && chosen.fromColumn === chosen.toColumn;
  let on: readonly Block[];
  const wholeColumn = isWholeColumn(desk, sheet, chosen);
  if (one || wholeColumn) {
    const list = listAt(desk, sheet, at, wholeColumn);
    if (!list || list.parts.length === 0) return null;
    const [from, to] = one ? [at.column, at.column] : [chosen.fromColumn, Math.min(chosen.toColumn, used.column)];
    on = runs(list.parts.flat(), from, to);
  } else {
    const inside = { ...chosen, toRow: Math.min(chosen.toRow, used.row), toColumn: Math.min(chosen.toColumn, used.column) };
    if (inside.toRow < inside.fromRow || inside.toColumn < inside.fromColumn) return null;
    on = [inside];
  }
  let [figures, below, any] = [0, false, 0];
  for (const c of desk.file.book.cells(sheet)) {
    if (c.value === null || c.value === "") continue;
    if (!on.some((b) => c.row >= b.fromRow && c.row <= b.toRow && c.column >= b.fromColumn && c.column <= b.toColumn)) continue;
    any += 1;
    if (typeof c.value !== "number" || isDateFormat(desk.file.look(c).format)) continue;
    figures += 1;
    below ||= c.value < 0;
  }
  if (any < 2) return null;
  return { sheet, on, figures: figures > 1, below, has: desk.file.marks(sheet, on) };
}

/** The change that puts a mark on, or takes it off where it is there already; `null` takes every one off. */
export const markWith = (m: Markable, mark: MarkName | null): Marking => ({
  kind: "mark",
  sheet: m.sheet,
  on: m.on,
  mark,
  below: m.below,
  ...(mark !== null && m.has.includes(mark) ? { off: true } : {}),
});
