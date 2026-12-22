import {
  type Cell,
  type Content,
  isDateFormat,
  isError,
  pattern,
  type Reference,
  type Restyle,
  rewritten,
  SIDES,
  same,
  tokens,
  type Value,
} from "@omnie/workbook";
import { type Block, blockName, contentOf, type Desk, type Edit } from "./desk.ts";
import { isWholeColumn, listAt } from "./list.ts";

// Rows put in order by one of their columns, as Excel's A→Z does it, but for what goes wrong there: the heads and the totals
// stay where they are, a table with groups is sorted group by group, no column is left behind, and a row's formulas go on
// giving the answers they gave. What gives another answer all the same, elsewhere in the workbook, is told.

/** What can be sorted from a cell. */
export interface Sortable {
  readonly sheet: number;
  /** The column the rows go by. */
  readonly by: number;
  readonly from: number;
  readonly to: number;
  /** The rows that change places among themselves; more than one lot where the table is in groups. */
  readonly parts: readonly (readonly number[])[];
  /** What the column holds, for the words: smallest first, oldest first, A first. */
  readonly kind: "number" | "date" | "text";
}
export type SortProblem = "merged" | "array" | "fixed" | "unreadable";
export type SortResult =
  /** `other`: cells elsewhere that give something else for it. */
  { readonly ok: true; readonly other: readonly Cell[] } | { readonly ok: false; readonly problem: SortProblem; readonly what: string };

/** What is sorted from this cell, or from the rows chosen; null where there is no list there. */
export function sortable(desk: Desk, sheet: number, at: { readonly row: number; readonly column: number }, chosen: Block): Sortable | null {
  const wholeColumn = isWholeColumn(desk, sheet, chosen);
  const list = listAt(desk, sheet, at, wholeColumn);
  if (!list) return null;
  const { from, to } = list;
  const heights = desk.sheets[sheet]?.heights;
  const many = !wholeColumn && chosen.toRow > chosen.fromRow;
  const lots = list.parts
    // What is out of sight stays where it is.
    .map((p) => p.filter((r) => heights?.get(r) !== 0 && (!many || (r >= chosen.fromRow && r <= chosen.toRow))))
    .filter((p) => p.length > 1);
  if (lots.length === 0) return null;
  const held = lots.flatMap((p) => p.flatMap((r) => desk.file.book.cell(sheet, r, at.column) ?? []));
  const numbers = held.filter((c) => typeof c.value === "number");
  const kind =
    numbers.length * 2 <= held.length ? "text" : isDateFormat(desk.file.look(numbers[0] ?? null).format) ? "date" : ("number" as const);
  return { sheet, by: at.column, from, to, parts: lots, kind };
}

const words = new Intl.Collator("da", { numeric: true, sensitivity: "accent" });
/** Numbers, words, SAND and FALSK, errors: Excel's order, and "Etage 2" before "Etage 10". */
const kindOf = (v: Value) => (typeof v === "number" ? 0 : typeof v === "string" ? 1 : typeof v === "boolean" ? 2 : 3);
export function order(a: Value, b: Value): number {
  if (kindOf(a) !== kindOf(b)) return kindOf(a) - kindOf(b);
  if (typeof a === "string" && typeof b === "string") return words.compare(a, b);
  return isError(a) || isError(b) ? 0 : Number(a) - Number(b);
}

/** Puts the rows in order, as one step. Nothing is changed where it can't be done whole. */
export function sort(desk: Desk, s: Sortable, falling: boolean): SortResult {
  const { sheet, from, to } = s;
  const { book } = desk.file;
  /** Where each row that moves goes: from its row now. */
  const goes = new Map<number, number>();
  const all = new Set<number>();
  for (const part of s.parts) {
    const value = (r: number) => book.cell(sheet, r, s.by)?.value ?? null;
    const empty = (v: Value) => v === null || v === "";
    const now = [...part].sort((a, b) => {
      const [x, y] = [value(a), value(b)];
      // The empty ones last, either way.
      if (empty(x) || empty(y)) return Number(empty(x)) - Number(empty(y));
      return falling ? order(y, x) : order(x, y);
    });
    for (const [i, r] of now.entries()) {
      const row = part[i] as number;
      all.add(row);
      if (row !== r) goes.set(r, row);
    }
  }
  if (goes.size === 0) return { ok: true, other: [] };
  const layout = desk.sheets[sheet];
  const meets = (b: Block) => {
    if (b.toColumn < from || b.fromColumn > to) return false;
    for (const r of goes.keys()) if (r >= b.fromRow && r <= b.toRow) return true;
    return false;
  };
  const refused = (problem: SortProblem, what: string): SortResult => ({ ok: false, problem, what });
  const merged = layout?.merged.find(meets);
  if (merged) return refused("merged", blockName(merged));
  const array = layout?.arrays.find(meets);
  if (array) return refused("array", blockName(array));
  const link = layout?.links.find(meets);
  if (link) return refused("fixed", blockName(link));

  const moving: Cell[] = [];
  const formulas = new Map<number, { row: number; reads: readonly Reference[]; pattern: string; at: number }[]>();
  for (const r of [...all].sort((a, b) => a - b))
    for (let c = from; c <= to; c += 1) {
      const cell = book.cell(sheet, r, c);
      const name = blockName({ fromRow: r, toRow: r, fromColumn: c, toColumn: c });
      if (goes.has(r) && layout?.notes.has(name)) return refused("fixed", name);
      if (!cell) continue;
      if (goes.has(r)) {
        if (cell.array) return refused("array", name);
        if (cell.unreadable !== null) return refused("unreadable", name);
        moving.push(cell);
      }
      if (cell.formula === null) continue;
      const reads = tokens(cell.formula, true).flatMap((t) => (t.kind === "reference" ? [t.reference] : []));
      const list = formulas.get(c) ?? [];
      list.push({ row: r, reads, pattern: pattern(cell.formula, r, c), at: list.length });
      formulas.set(c, list);
    }

  const own = (r: Reference) => r.sheet === null || (!r.sheet.includes(":") && book.sheetNamed(r.sheet) === sheet);
  /** Whether a place it reads moves along: on this sheet, in the columns sorted. */
  const along = (r: Reference) => own(r) && r.whole === null && r.to.column >= from && r.from.column <= to;
  const within = (r: Reference) => {
    for (let row = r.from.row; row <= r.to.row; row += 1) if (all.has(row)) return true;
    return false;
  };
  /** A column with one formula all the way down, which reads the rows over it (a running total): it goes on doing so. */
  const running = new Set<number>();
  for (const [c, list] of formulas) {
    if (list.length < 2 || list.some((f) => f.pattern !== list[0]?.pattern)) continue;
    const reaches = (f: (typeof list)[number]) =>
      f.reads.some((r) => along(r) && (r.from.row !== f.row || r.to.row !== f.row) && !(r.from.fixedRow && r.to.fixedRow) && within(r));
    if (list.some(reaches)) running.add(c);
  }
  const moved = (r: Reference, row: number, now: number, runs: boolean): Reference => {
    const to = (corner: Reference["from"], at: number) => ({ ...corner, row: at });
    if (!along(r)) return r;
    if (runs)
      return {
        ...r,
        from: r.from.fixedRow ? r.from : to(r.from, Math.max(0, r.from.row + now - row)),
        to: r.to.fixedRow ? r.to : to(r.to, Math.max(0, r.to.row + now - row)),
      };
    // A run of rows is a place; one row is what stands there, and is followed, $ or not.
    if (r.from.row !== r.to.row) return r;
    const at = r.from.row === row ? now : (goes.get(r.from.row) ?? r.from.row);
    return at === r.from.row ? r : { ...r, from: to(r.from, at), to: to(r.to, at) };
  };
  const content = (c: Cell, now: number): Content => {
    if (c.formula === null) return contentOf(c);
    const runs = running.has(c.column);
    return { formula: rewritten(c.formula, (r) => moved(r, c.row, now, runs)) };
  };

  // What every formula gives now, to see which give something else after.
  const before = new Map<Cell, Value>();
  for (const c of book.formulas()) before.set(c, c.value);
  const was = new Map(moving.map((c) => [`${goes.get(c.row)} ${c.column}`, c.value]));

  const edits: Edit[] = [];
  const back = new Map([...goes].map(([r, now]) => [now, r]));
  for (const [now, r] of back)
    for (let c = from; c <= to; c += 1) {
      const [cell, there] = [book.cell(sheet, r, c), book.cell(sheet, now, c)];
      if (!cell && !there) continue;
      const style = cell?.style ?? 0;
      edits.push({ sheet, row: now, column: c, content: cell ? content(cell, now) : { value: null }, style: lined(desk, style, there) });
    }
  // A row that stays may read one that doesn't.
  for (const row of all)
    if (!goes.has(row))
      for (let c = from; c <= to; c += 1) {
        const cell = book.cell(sheet, row, c);
        if (!cell || cell.formula === null || cell.array || cell.unreadable !== null || running.has(c)) continue;
        const said = content(cell, row);
        if ("formula" in said && said.formula !== cell.formula) edits.push({ sheet, row, column: c, content: said, style: cell.style });
      }
  desk.change(edits);
  const other: Cell[] = [];
  for (const c of book.formulas()) {
    const here = c.sheet === sheet && c.column >= from && c.column <= to;
    if (here && all.has(c.row) && running.has(c.column)) continue;
    const said = here && back.has(c.row) ? was.get(`${c.row} ${c.column}`) : before.get(c);
    if (said !== undefined && !same(said, c.value)) other.push(c);
  }
  return { ok: true, other };
}

/** A cell's look with the lines of the place it comes to: a table's last line stays its last. */
function lined(desk: Desk, style: number, there: Cell | null): number {
  const [look, place] = [desk.file.looks[style], desk.file.look(there)];
  if (!look) return style;
  const edges: Record<string, unknown> = {};
  for (const side of SIDES) {
    const [a, b] = [look.edges[side] ?? null, place.edges[side] ?? null];
    if (a?.weight !== b?.weight || a?.color !== b?.color) edges[side] = b;
  }
  return Object.keys(edges).length === 0 ? style : desk.looking(style, { edges } as Restyle);
}
