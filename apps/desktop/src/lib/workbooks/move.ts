import { type Cell, type Chart, MAX_COLUMNS, MAX_ROWS, type Reference, rewritten, same, type Value } from "@omnie/workbook";
import { type Block, blockName, contentOf, type Desk, type Edit } from "./desk.ts";

// Cells cut and put in elsewhere, as Excel moves them: every formula that read them reads them where they are now, and they go
// on reading what they read. One step, so one Undo takes all of it back. Where something reads them that Omnie can't point
// anew (a chart, a named cell), nothing is moved and it is told. A note, a link and a rule's colours stay with their place.

export type MoveProblem = "merged" | "array" | "unreadable" | "chart" | "name" | "hidden" | "room";
export type MoveResult =
  /** `other`: cells that give something else for it, as a sum does that a figure was taken out of. */
  | { readonly ok: true; readonly block: Block; readonly other: readonly Cell[] }
  | { readonly ok: false; readonly problem: MoveProblem; readonly what: string };

const inside = (b: Block, r: { readonly row: number; readonly column: number }) =>
  r.row >= b.fromRow && r.row <= b.toRow && r.column >= b.fromColumn && r.column <= b.toColumn;
const meet = (a: Block, b: Block) =>
  a.fromRow <= b.toRow && a.toRow >= b.fromRow && a.fromColumn <= b.toColumn && a.toColumn >= b.fromColumn;
const around = (a: Block, b: Block) =>
  inside(a, { row: b.fromRow, column: b.fromColumn }) && inside(a, { row: b.toRow, column: b.toColumn });

/** Moves the cells of `from` on one sheet to where `to` begins, on the same sheet or another. */
export function move(
  desk: Desk,
  sheet: number,
  from: Block,
  to: { readonly sheet: number; readonly row: number; readonly column: number },
): MoveResult {
  const { book } = desk.file;
  const [down, right] = [to.row - from.fromRow, to.column - from.fromColumn];
  const block = { fromRow: to.row, toRow: from.toRow + down, fromColumn: to.column, toColumn: from.toColumn + right };
  if (to.sheet === sheet && down === 0 && right === 0) return { ok: true, block, other: [] };
  const refused = (problem: MoveProblem, what = ""): MoveResult => ({ ok: false, problem, what });
  if (block.toRow >= MAX_ROWS || block.toColumn >= MAX_COLUMNS) return refused("room");
  const ends = [
    { on: sheet, area: from },
    { on: to.sheet, area: block },
  ];
  for (const { on, area } of ends) {
    const layout = desk.sheets[on];
    // A cell alone is put in a merged one as anywhere else; more than one would be hidden behind it.
    const merged = layout?.merged.find(
      (m) =>
        meet(m, area) &&
        !around(area, m) &&
        !(
          m.fromRow === area.fromRow &&
          m.fromColumn === area.fromColumn &&
          area.fromRow === area.toRow &&
          area.fromColumn === area.toColumn
        ),
    );
    if (merged) return refused("merged", blockName(merged));
    const array = layout?.arrays.find((a) => meet(a, area));
    if (array) return refused("array", blockName(array));
    for (const row of desk.filteredOut(on)) if (row >= area.fromRow && row <= area.toRow) return refused("hidden");
  }

  const nameOf = (s: number) => desk.sheets[s]?.name ?? "";
  /** A reference as it reads afterwards, in a formula that stood on `home` and stands on `now`. */
  const follows =
    (home: number | null, now: number | null) =>
    (r: Reference): Reference => {
      const on = r.sheet === null ? home : r.sheet.includes(":") ? null : book.sheetNamed(r.sheet);
      if (on !== sheet) return r;
      const stays = () => (r.sheet === null && now !== sheet ? { ...r, sheet: nameOf(sheet) } : r);
      if (r.whole !== null) return stays();
      const read = {
        fromRow: Math.min(r.from.row, r.to.row),
        toRow: Math.max(r.from.row, r.to.row),
        fromColumn: Math.min(r.from.column, r.to.column),
        toColumn: Math.max(r.from.column, r.to.column),
      };
      const at = (b: Block, name: string | null): Reference => ({
        ...r,
        sheet: name,
        from: {
          ...r.from,
          row: r.from.row <= r.to.row ? b.fromRow : b.toRow,
          column: r.from.column <= r.to.column ? b.fromColumn : b.toColumn,
        },
        to: {
          ...r.to,
          row: r.from.row <= r.to.row ? b.toRow : b.fromRow,
          column: r.from.column <= r.to.column ? b.toColumn : b.fromColumn,
        },
      });
      if (around(from, read)) {
        const went = {
          fromRow: read.fromRow + down,
          toRow: read.toRow + down,
          fromColumn: read.fromColumn + right,
          toColumn: read.toColumn + right,
        };
        return at(went, to.sheet === now ? null : to.sheet === sheet ? (r.sheet ?? nameOf(sheet)) : nameOf(to.sheet));
      }
      // The list's last row moved further down is its last row still.
      if (to.sheet === sheet && right === 0 && from.fromColumn <= read.fromColumn && from.toColumn >= read.toColumn) {
        const [first, last] = [
          inside(from, { row: read.fromRow, column: read.fromColumn }),
          inside(from, { row: read.toRow, column: read.fromColumn }),
        ];
        if (last && read.toRow + down >= read.fromRow) return at({ ...read, toRow: read.toRow + down }, stays().sheet);
        if (first && read.fromRow + down <= read.toRow) return at({ ...read, fromRow: read.fromRow + down }, stays().sheet);
      }
      if (to.sheet === sheet && down === 0 && from.fromRow <= read.fromRow && from.toRow >= read.toRow) {
        const [first, last] = [
          inside(from, { row: read.fromRow, column: read.fromColumn }),
          inside(from, { row: read.fromRow, column: read.toColumn }),
        ];
        if (last && read.toColumn + right >= read.fromColumn) return at({ ...read, toColumn: read.toColumn + right }, stays().sheet);
        if (first && read.fromColumn + right <= read.toColumn) return at({ ...read, fromColumn: read.fromColumn + right }, stays().sheet);
      }
      return stays();
    };
  const anew = (formula: string, home: number | null, now = home) => rewritten(formula, follows(home, now));

  for (const s of desk.sheets)
    for (const c of s.charts) if (readBy(c).some((f) => anew(f, null) !== f)) return refused("chart", blockName(from));
  for (const [name, formula] of book.named()) if (anew(formula, null) !== formula) return refused("name", name);

  const edits = new Map<string, Edit>();
  const put = (e: Edit) => edits.set(`${e.sheet} ${e.row} ${e.column}`, e);
  const moving: Cell[] = [];
  const before = new Map<Cell, Value>();
  for (const cell of book.formulas()) {
    before.set(cell, cell.value);
    if ((cell.sheet === sheet && inside(from, cell)) || (cell.sheet === to.sheet && inside(block, cell))) continue;
    const said = anew(cell.formula ?? "", cell.sheet);
    if (said === cell.formula) continue;
    // Written anew it would lose the answer Excel gave it.
    const name = blockName({ fromRow: cell.row, toRow: cell.row, fromColumn: cell.column, toColumn: cell.column });
    if (cell.array) return refused("array", name);
    if (cell.unreadable !== null) return refused("unreadable", name);
    put({ sheet: cell.sheet, row: cell.row, column: cell.column, content: { formula: said }, style: cell.style });
  }
  for (const cell of book.cells(sheet)) if (inside(from, cell)) moving.push(cell);
  // What is there goes, also where an empty cell comes.
  for (const cell of book.cells(to.sheet))
    if (inside(block, cell)) put({ sheet: to.sheet, row: cell.row, column: cell.column, content: { value: null }, style: cell.style });
  for (const c of moving) put({ sheet, row: c.row, column: c.column, content: { value: null }, style: c.style });
  const was = new Map<string, Value>();
  for (const c of moving) {
    const [row, column] = [c.row + down, c.column + right];
    if (c.unreadable !== null)
      return refused("unreadable", blockName({ fromRow: c.row, toRow: c.row, fromColumn: c.column, toColumn: c.column }));
    was.set(`${row} ${column}`, c.value);
    const content = c.formula === null ? contentOf(c) : { formula: anew(c.formula, sheet, to.sheet) };
    put({ sheet: to.sheet, row, column, content, style: c.style });
  }
  desk.change([...edits.values()], undefined, to.sheet);
  const other = [...book.formulas()].filter((c) => {
    const said = c.sheet === to.sheet && inside(block, c) ? was.get(`${c.row} ${c.column}`) : before.get(c);
    return said !== undefined && !same(said, c.value);
  });
  return { ok: true, block, other };
}

/** The cells a chart reads, as it says them. */
const readBy = (c: Chart): string[] =>
  [
    ...(typeof c.title === "object" && c.title?.formula ? [c.title.formula] : []),
    ...c.series.flatMap((s) => [s.values, ...(s.labels ? [s.labels] : []), ...(s.name.formula ? [s.name.formula] : [])]),
  ].filter((f) => f !== "");
