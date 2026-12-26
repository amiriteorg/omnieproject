import { type Cell, CellError } from "@omnie/workbook";
import type { Desk } from "./desk.ts";

// A sheet read as a list, for a phone, where a grid is no use (ADR-0012 decision 7): a row with words and numbers is a line,
// a lone word a heading, a long text a paragraph. Rows with nothing in them, hidden ones and the frozen heads are left out.

export type Line =
  | {
      readonly kind: "line";
      readonly row: number;
      readonly name: string;
      readonly numbers: readonly Cell[];
      readonly cells: readonly Cell[];
      readonly strong: boolean;
    }
  | { readonly kind: "heading"; readonly row: number; readonly name: string }
  | { readonly kind: "text"; readonly row: number; readonly name: string };
/** A column worth choosing on a phone: what the line shows of it. */
export interface Column {
  readonly column: number;
  readonly name: string;
}

const isNumber = (c: Cell) => typeof c.value === "number" || c.value instanceof CellError;
const isWords = (c: Cell) => typeof c.value === "string" && /[\p{L}\p{N}]/u.test(c.value);
const LONG = 46;

export function linesOf(
  desk: Desk,
  sheet: number,
): {
  readonly lines: readonly Line[];
  readonly columns: readonly Column[];
  readonly first: number | null;
  /** What a table's head calls a column, seen from a row; null where none does. */
  readonly nameOf: (column: number, row: number) => string | null;
} {
  const layout = desk.sheets[sheet];
  if (!layout) return { lines: [], columns: [], first: null, nameOf: () => null };
  const under = (c: Cell) =>
    layout.merged.some(
      (m) =>
        c.row >= m.fromRow &&
        c.row <= m.toRow &&
        c.column >= m.fromColumn &&
        c.column <= m.toColumn &&
        (c.row !== m.fromRow || c.column !== m.fromColumn),
    );
  const rows = new Map<number, Cell[]>();
  for (const c of desk.file.book.cells(sheet)) {
    if (c.value === null || c.value === "" || c.row < layout.frozen.rows || layout.heights.get(c.row) === 0 || under(c)) continue;
    if (layout.widths.get(c.column) === 0) continue;
    const row = rows.get(c.row);
    if (row) row.push(c);
    else rows.set(c.row, [c]);
  }
  const lines: Line[] = [];
  /** The rows that are a table's heads: the words in them, by column. */
  const heads: { readonly row: number; readonly names: ReadonlyMap<number, string> }[] = [];
  for (const [row, found] of [...rows].sort(([a], [b]) => a - b)) {
    const cells = found.sort((a, b) => a.column - b.column);
    const numbers = cells.filter(isNumber);
    const words = cells.filter(isWords);
    const said = (c: Cell | undefined) => (typeof c?.value === "string" ? c.value.trim() : "");
    const last = numbers.at(-1);
    if (last) {
      const before = words.filter((w) => said(w).length > 2 && w.column <= last.column);
      // Its name before its number: "036" stood for Strandvejen 12.
      const name = before.find((w) => /\p{L}{2}/u.test(said(w))) ?? before[0] ?? words[0];
      const [first] = cells;
      lines.push({
        kind: "line",
        row,
        name: name ? said(name) : (desk.heading({ sheet, row, column: (numbers[0] as Cell).column }) ?? ""),
        numbers,
        cells: cells.filter((c) => c !== name),
        strong: first !== undefined && desk.file.look(first).bold,
      });
    } else if (words.length >= 3) {
      // The heads of a table: the columns' names, said by the choice above the list.
      heads.push({ row, names: new Map(words.map((w) => [w.column, said(w)])) });
    } else if (words.map(said).join(" ").length > LONG) lines.push({ kind: "text", row, name: words.map(said).join(" ") });
    else if (words.length === 1) lines.push({ kind: "heading", row, name: said(words[0]) });
    else if (words.length === 2) lines.push({ kind: "line", row, name: said(words[0]), numbers: [], cells: words.slice(1), strong: false });
  }
  const counted = new Map<number, { n: number; row: number }>();
  for (const l of lines)
    if (l.kind === "line")
      for (const c of l.numbers) {
        const was = counted.get(c.column);
        counted.set(c.column, { n: (was?.n ?? 0) + 1, row: was?.row ?? l.row });
      }
  // A column is called what its table's head calls it; the nearest words above only where no table has one.
  const nameOf = (column: number, row: number): string =>
    heads.find((h) => h.names.has(column))?.names.get(column) ?? desk.heading({ sheet, row, column }) ?? "";
  const most = Math.max(0, ...[...counted.values()].map((c) => c.n));
  const columns = [...counted]
    .filter(([, c]) => c.n >= Math.max(3, most * 0.3))
    .map(([column, c]) => ({ column, name: nameOf(column, c.row) }))
    .filter((c) => c.name !== "")
    .sort((a, b) => a.column - b.column);
  // The one it comes to: what is summed or sold for, else the last.
  const first =
    columns.find((c) => /^(solgt|sold)$/i.test(c.name)) ??
    columns.find((c) => /i alt|samlet|total|beløb|salgspris/i.test(c.name)) ??
    columns.at(-1);
  return {
    lines,
    columns,
    first: first?.column ?? null,
    nameOf: (column, row) => heads.findLast((h) => h.row < row && h.names.has(column))?.names.get(column) ?? null,
  };
}
