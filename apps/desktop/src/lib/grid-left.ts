import { type DesktopUi, fill } from "@omnie/localization";
import type { Report } from "./export.ts";

// What a place's grid leaves on the screen by its columns' filters, for the place's export: the file had every row, and said
// nothing of it (the audit of 2026-12-26). In the page's memory alone, and gone with the grid.

interface Left {
  readonly rows: ReadonlySet<string>;
  readonly of: number;
  /** The names of the columns it is filtered by. */
  readonly by: readonly string[];
}
const kept = new Map<string, Left>();

/** Told by the grid as it is filtered; null where it isn't, or is gone. */
export function gridLeft(place: string, left: Left | null): void {
  if (left === null) kept.delete(place);
  else kept.set(place, left);
}

/** The rows still on the screen, in the order they are given. */
export function leftIn<R>(place: string, rows: readonly R[], keyOf: (row: R) => string): readonly R[] {
  const left = kept.get(place);
  return left ? rows.filter((row) => left.rows.has(keyOf(row))) : rows;
}

/** The report, saying under its first table that it is only the rows shown, how many of how many, and by which columns. */
export function saidLeft(t: DesktopUi, place: string, report: Report): Report {
  const left = kept.get(place);
  const [first, ...rest] = report.tables;
  if (!left || !first) return report;
  const note = fill(t.grid.exported, { shown: left.rows.size, all: left.of, by: left.by.join(", ") });
  return { ...report, tables: [{ ...first, notes: [note, ...first.notes] }, ...rest] };
}
