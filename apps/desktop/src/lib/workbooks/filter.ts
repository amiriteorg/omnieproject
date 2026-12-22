import { clean, type Filter, type FilterColumn, isDateFormat, show, type Value } from "@omnie/workbook";
import type { Desk, Place } from "./desk.ts";
import { listAt } from "./list.ts";
import { order } from "./sort.ts";

// Only some of a list's rows in sight, by what a column shows, as Excel's filter: the rows are hidden and not touched, a
// subtotal counts those left, and the file saved is filtered the same. The heads, the totals and a group's name stay.

/** A column to choose in: the list's filter as it stands (a new one has no columns yet), and which column. */
export interface Filtering {
  readonly sheet: number;
  readonly filter: Filter;
  readonly column: number;
  readonly name: string;
}
/** One thing the column shows, and on how many rows; "" is the empty ones. */
export interface Choice {
  readonly text: string;
  readonly count: number;
  readonly on: boolean;
}

const rowsOf = (f: Filter) => Array.from({ length: f.area.toRow - f.area.fromRow }, (_, i) => f.area.fromRow + 1 + i);
const holding = (f: Filter, at: { readonly row: number; readonly column: number }, wholeColumn: boolean) =>
  at.column >= f.area.fromColumn && at.column <= f.area.toColumn && (wholeColumn || (at.row >= f.area.fromRow && at.row <= f.area.toRow));

/** The filter a sheet has rows hidden by where this cell stands, or the only one it has. */
export function filterOn(desk: Desk, sheet: number, at?: { readonly row: number; readonly column: number }): Filter | null {
  const on = desk.sheets[sheet]?.filters.filter((f) => f.columns.length > 0) ?? [];
  return (at && on.find((f) => holding(f, at, false))) ?? on[0] ?? null;
}

/** What can be filtered from this cell; null where there is no list with heads there. */
export function filterable(
  desk: Desk,
  sheet: number,
  at: { readonly row: number; readonly column: number },
  wholeColumn = false,
): Filtering | null {
  const layout = desk.sheets[sheet];
  if (!layout) return null;
  let filter = layout.filters.find((f) => holding(f, at, wholeColumn)) ?? null;
  if (!filter) {
    const list = listAt(desk, sheet, at, wholeColumn);
    const last = list?.parts.at(-1)?.at(-1);
    if (!list?.headed || last === undefined) return null;
    const table = layout.tables.find(
      (t) => list.head >= t.area.fromRow && list.head <= t.area.toRow && at.column >= t.area.fromColumn && at.column <= t.area.toColumn,
    );
    filter = {
      area: table
        ? { ...table.area, toRow: table.area.toRow - table.totalRows }
        : { fromRow: list.head, toRow: last, fromColumn: list.from, toColumn: list.to },
      part: table?.part ?? desk.file.partOf(sheet),
      columns: [],
      hides: [],
    };
  }
  const name = desk.shows(desk.cell({ sheet, row: filter.area.fromRow, column: at.column })).trim();
  return { sheet, filter, column: at.column, name };
}
const alike = (text: string) => text.trim().toLocaleLowerCase("da");
/** Whether a row is let through by a column; null where only Excel can say. */
function passes(desk: Desk, sheet: number, row: number, c: FilterColumn, sets: Map<FilterColumn, Set<string>>): boolean | null {
  if ("raw" in c) return null;
  const said = alike(desk.shows(desk.cell({ sheet, row, column: c.column })));
  if (said === "") return c.blank;
  let set = sets.get(c);
  if (!set) {
    set = new Set(c.values.map(alike));
    sets.set(c, set);
  }
  return set.has(said);
}

/** The rows of it that are filtered at all: not a group's name, nor a total among them. */
function bodyOf(desk: Desk, f: Filtering): readonly number[] {
  const list = listAt(desk, f.sheet, { row: f.filter.area.fromRow, column: f.column }, false);
  const own = new Set(list?.head === f.filter.area.fromRow ? list.parts.flat() : []);
  // An empty row ends a list to the eye; the file's own filter may go on past it.
  const last = Math.max(-1, ...own);
  const { fromColumn, toColumn } = f.filter.area;
  const holds = (row: number) => {
    for (let column = fromColumn; column <= toColumn; column += 1)
      if ((desk.cell({ sheet: f.sheet, row, column })?.value ?? null) !== null) return true;
    return false;
  };
  return rowsOf(f.filter).filter((r) => own.has(r) || (r > last && holds(r)));
}

/** What the column shows, in its own order, the empty ones last: of the rows the other columns let through. */
export function choicesOf(desk: Desk, f: Filtering): readonly Choice[] {
  const others = f.filter.columns.filter((c) => c.column !== f.column);
  const mine = f.filter.columns.find((c) => c.column === f.column);
  const sets = new Map<FilterColumn, Set<string>>();
  const hidden = new Set(f.filter.hides);
  const byHand = handHidden(desk, f);
  const found = new Map<string, { text: string; value: Value; count: number; on: boolean }>();
  for (const row of bodyOf(desk, f)) {
    if (byHand.has(row) || others.some((c) => passes(desk, f.sheet, row, c, sets) === false)) continue;
    const cell = desk.cell({ sheet: f.sheet, row, column: f.column });
    const text = desk.shows(cell).trim();
    const known = found.get(alike(text));
    if (known) known.count += 1;
    else {
      const on = mine === undefined || (passes(desk, f.sheet, row, mine, sets) ?? !hidden.has(row));
      found.set(alike(text), { text, value: text === "" ? null : (cell?.value ?? null), count: 1, on });
    }
  }
  return [...found.values()]
    .sort((a, b) => (a.text === "" || b.text === "" ? Number(a.text === "") - Number(b.text === "") : order(a.value, b.value)))
    .map(({ text, count, on }) => ({ text, count, on }));
}
/** Rows someone has hidden themselves: they stay so. */
function handHidden(desk: Desk, f: Filtering): ReadonlySet<number> {
  const hides = new Set(f.filter.hides);
  const heights = desk.sheets[f.sheet]?.heights;
  return new Set(rowsOf(f.filter).filter((r) => heights?.get(r) === 0 && !hides.has(r)));
}

/** Shows only the rows whose column shows one of these, as one step; null lets every row through that column. */
export function filterBy(desk: Desk, f: Filtering, texts: ReadonlySet<string> | null): void {
  const others = f.filter.columns.filter((c) => c.column !== f.column);
  const columns: FilterColumn[] = texts
    ? [...others, { column: f.column, values: [...texts].filter((x) => x !== ""), blank: texts.has("") }]
    : others;
  const sets = new Map<FilterColumn, Set<string>>();
  const was = new Set(f.filter.hides);
  const byHand = handHidden(desk, f);
  const hides = bodyOf(desk, f).filter((row) => {
    if (byHand.has(row)) return false;
    const said = columns.map((c) => passes(desk, f.sheet, row, c, sets));
    // Hidden by a rule only Excel knows: it stays so while the rule does.
    return said.includes(false) || (said.includes(null) && was.has(row));
  });
  put(desk, f.sheet, f.filter, { ...f.filter, columns, hides });
}
/** Every row in sight again. The file keeps the heads' buttons where it came with them. */
export function showAll(desk: Desk, sheet: number, filter: Filter): void {
  put(desk, sheet, filter, { ...filter, columns: [], hides: [] });
}
function put(desk: Desk, sheet: number, was: Filter, now: Filter): void {
  const all = desk.sheets[sheet]?.filters ?? [];
  // A sheet has one of its own, and each table one: a new one takes the place of the one before.
  const rest = all.filter((f) => f !== was && f.part !== now.part);
  desk.filter(sheet, now.columns.length === 0 && !desk.file.cameFiltered(sheet, now.part) ? rest : [...rest, now], {
    sheet,
    row: now.area.fromRow,
    column: now.columns.at(-1)?.column ?? now.area.fromColumn,
  } satisfies Place);
}

/** What shows on this cell as a choice of its column, to see only its like. */
export const textAt = (desk: Desk, at: Place): string => desk.shows(desk.cell(at)).trim();
/** How many of a list's rows are in sight, and what those come to in a column of amounts, said as its cells are: the list's own total may well count
 * the hidden ones too. */
export function inSight(
  desk: Desk,
  sheet: number,
  filter: Filter,
  column: number | null = null,
): { readonly shown: number; readonly all: number; readonly sum: string | null } {
  const f = { sheet, filter, column: filter.area.fromColumn, name: "" };
  const byHand = handHidden(desk, f);
  const out = new Set(filter.hides);
  const all = bodyOf(desk, f).filter((r) => !byHand.has(r));
  const inside = column !== null && column >= filter.area.fromColumn && column <= filter.area.toColumn;
  const cells = inside ? all.flatMap((row) => (out.has(row) ? [] : (desk.cell({ sheet, row, column }) ?? []))) : [];
  let as = "General";
  const amounts = cells.flatMap((c) => {
    const { format } = desk.file.look(c);
    if (typeof c.value !== "number" || format.includes("%") || isDateFormat(format)) return [];
    if (as === "General") as = format;
    return [c.value];
  });
  const sum = amounts.length > 0 && amounts.length * 2 > cells.length ? show(clean(amounts.reduce((a, b) => a + b, 0)), as) : null;
  return { shown: all.length - filter.hides.length, all: all.length, sum };
}

/** The heads of its columns, those in sight. */
export function headsOf(desk: Desk, f: Filtering): readonly { readonly column: number; readonly name: string }[] {
  const { fromRow, fromColumn, toColumn } = f.filter.area;
  return Array.from({ length: toColumn - fromColumn + 1 }, (_, i) => fromColumn + i).flatMap((column) => {
    const name = desk.shows(desk.cell({ sheet: f.sheet, row: fromRow, column })).trim();
    return name === "" || desk.sheets[f.sheet]?.widths.get(column) === 0 ? [] : [{ column, name }];
  });
}
/** The same list, by another of its columns. */
export const byColumn = (desk: Desk, f: Filtering, column: number): Filtering =>
  filterable(desk, f.sheet, { row: f.filter.area.fromRow, column }) ?? f;
/** Where a list is looked through without a cell chosen: by the column filtered already, else by what its rows have in
 * common, the words said more than once. */
export function likeliest(desk: Desk, f: Filtering): Filtering {
  const on = f.filter.columns[0];
  if (on) return byColumn(desk, f, on.column);
  let best = f;
  let most = 0;
  for (const { column, name } of headsOf(desk, f)) {
    // "stk" and "m" are had in common by everything.
    if (/^(enh|enhed|unit|uom)\.?$/i.test(name)) continue;
    const it = byColumn(desk, f, column);
    const choices = choicesOf(desk, it).filter((c) => c.text !== "");
    const words = choices.length > 0 && choices.every((c) => /^\p{L}/u.test(c.text));
    const again = choices.reduce((n, c) => n + c.count - 1, 0);
    if (words && again > most && choices.length > 1) [best, most] = [it, again];
  }
  return best;
}
