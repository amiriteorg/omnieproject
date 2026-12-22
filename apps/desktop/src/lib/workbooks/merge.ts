import type { Cell } from "@omnie/workbook";
import { contentOf, type Desk, type Edit, type Place, type Width } from "./desk.ts";

// Two people changed the same workbook at once (ADR-0012 decision 4). What one changed is laid on what the other saved:
// different cells, and both keep theirs. The same cell, and the person is shown both and chooses; nothing is overwritten
// unsaid. All three are openings of one file, so a cell's place means the same in each; where the rows, columns or sheets
// were moved in one of them it doesn't, and there is nothing to lay on.
//
// How a cell looks isn't asked about: where both changed that, the later save's stands.

/** A cell both wrote something in, and not the same. */
export interface Clash extends Place {
  readonly key: string;
}
export interface Changes {
  /** By place: whether the cell holds something else, and whether it looks otherwise. */
  readonly cells: ReadonlyMap<string, Place & { readonly content: boolean; readonly look: boolean }>;
  readonly widths: ReadonlyMap<number, readonly Width[]>;
}

const keyOf = (at: Place) => `${at.sheet}:${at.row}:${at.column}`;
const same = (a: Cell | null, b: Cell | null): boolean => {
  const [x, y] = [contentOf(a), contentOf(b)];
  if ("formula" in x || "formula" in y) return "formula" in x && "formula" in y && x.formula === y.formula;
  return x.value === y.value || ((x.value ?? "") === "" && (y.value ?? "") === "");
};

/** What was changed from one opening of the file to another. */
export function changesFrom(base: Desk, now: Desk): Changes {
  const cells = new Map<string, Place & { content: boolean; look: boolean }>();
  const widths = new Map<number, Width[]>();
  // By what a look is, not its number: a number made since means another look in each.
  const said = [new Map<number, string>(), new Map<number, string>()];
  const look = (desk: Desk, which: number, style: number) => {
    const known = said[which]?.get(style);
    if (known !== undefined) return known;
    const text = JSON.stringify(desk.file.looks[style]);
    said[which]?.set(style, text);
    return text;
  };
  for (const sheet of now.sheets.keys()) {
    const compare = (at: Place) => {
      const key = keyOf(at);
      if (cells.has(key)) return;
      const [was, is] = [base.cell(at), now.cell(at)];
      const content = !same(was, is);
      const other = look(base, 0, was?.style ?? 0) !== look(now, 1, is?.style ?? 0);
      if (content || other) cells.set(key, { ...at, content, look: other });
    };
    for (const desk of [now, base]) for (const c of desk.file.book.cells(sheet)) compare({ sheet, row: c.row, column: c.column });
    const were = base.file.widened(sheet);
    const other = [...now.file.widened(sheet)].flatMap(([column, width]) => (were.get(column) === width ? [] : [{ column, width }]));
    if (other.length > 0) widths.set(sheet, other);
  }
  return { cells, widths };
}

/** The cells both wrote something else in: `mine` and `theirs` are what each changed since the same version. */
export function clashes(mine: Changes, theirs: Changes, mineNow: Desk, theirsNow: Desk): Clash[] {
  const found: Clash[] = [];
  for (const [key, { content, look: _, ...at }] of mine.cells)
    if (content && theirs.cells.get(key)?.content && !same(mineNow.cell(at), theirsNow.cell(at))) found.push({ ...at, key });
  return found.sort((a, b) => a.sheet - b.sheet || a.row - b.row || a.column - b.column);
}

/** Lays what was changed in `from` on `onto`, but for the cells in `leave`, which stay as `onto` has them. */
export function layOn(onto: Desk, from: Desk, changes: Changes, leave: ReadonlySet<string> = new Set()): void {
  const called = onto.looksFrom(from);
  const edits: Edit[] = [];
  for (const [key, { content, look, ...at }] of changes.cells) {
    const cell = from.cell(at);
    const writes = content && !leave.has(key);
    if (!writes && !look) continue;
    edits.push({
      ...at,
      ...(writes ? { content: contentOf(cell) } : {}),
      style: look ? called(cell?.style ?? 0) : (onto.cell(at)?.style ?? called(cell?.style ?? 0)),
    });
  }
  onto.change(edits);
  for (const [sheet, widths] of changes.widths) onto.widen(sheet, widths);
  // What one has in sight stays so when another's changes come in.
  for (const sheet of from.sheets.keys())
    if (from.file.refiltered(sheet)) onto.filter(sheet, from.sheets[sheet]?.filters ?? [], { sheet, row: 0, column: 0 });
}
