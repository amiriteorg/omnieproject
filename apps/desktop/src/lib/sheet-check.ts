import type { Lang } from "@omnie/localization";
import { isError } from "@omnie/workbook";
import type { Book, BookCell } from "./export.ts";
import { cellAt, textOf } from "./sheet-back.ts";

// What a reader of a record's sheet can't see from its yellow fields alone (the audit of 2026-12-22): that the record has been
// changed since the sheet was made, so giving it back would undo somebody's work; and that a figure Omnie works out was
// written over, which is not taken and must not be passed over in silence.

/** A sheet as it came back: what its cells hold, and which of them are formulas. */
export interface ReadSheet {
  readonly rows: readonly (readonly unknown[])[];
  readonly isFormula: (row: number, column: number) => boolean;
}
const MADE = "made";
/** What the record holds that a person may change, as a short word: another one once any of it is another. */
export function stampOf(book: Book, lang: Lang): string {
  const said = (c: BookCell) => {
    if (c === null || c.kind === "formula" || c.kind === "percent" || !c.input) return "";
    return c.kind === "text"
      ? c.text
      : c.kind === "amount"
        ? c.amount
        : c.kind === "count"
          ? c.count
          : c.kind === "date"
            ? c.date
            : c.number;
  };
  const all = JSON.stringify(
    book.sheets.flatMap((s) => s.rows.map((r) => [r.cells[0]?.kind === "text" ? r.cells[0].text : "", ...r.cells.slice(1).map(said)])),
  );
  let [a, b] = [0xdeadbeef, 0x41c6ce57];
  for (let i = 0; i < all.length; i += 1) {
    const c = all.charCodeAt(i);
    a = Math.imul(a ^ c, 2654435761);
    b = Math.imul(b ^ c, 1597334677);
  }
  return `${lang}-${(a >>> 0).toString(36)}${(b >>> 0).toString(36)}`;
}
/** The workbook with that word in it, on its first empty row, in the column out of sight. */
export function stamped(book: Book, lang: Lang): Book {
  const stamp = stampOf(book, lang);
  const [sheet, ...rest] = book.sheets;
  const at = sheet?.rows.findIndex((r) => r.cells.every((c) => c === null)) ?? -1;
  if (!sheet || at < 0) return book;
  const rows = sheet.rows.map((r, i) => (i === at ? { ...r, cells: [{ kind: "text" as const, text: `${MADE}:${stamp}` }] } : r));
  return { ...book, sheets: [{ ...sheet, rows }, ...rest] };
}

const keyOf = (row: readonly unknown[] | undefined) => (typeof row?.[0] === "string" ? row[0].trim() : "");
/** Whether the record holds something else than when the sheet was made. False where the sheet doesn't say: it is older than
 * this, or made in the other language, whose words for a phase or a piece are others. */
export function changedSince(sheet: ReadSheet, book: Book, lang: Lang): boolean {
  const said = sheet.rows.map(keyOf).find((k) => k.startsWith(`${MADE}:`));
  return said?.startsWith(`${MADE}:${lang}-`) === true && said !== `${MADE}:${stampOf(book, lang)}`;
}

/** The figures written over that Omnie works out itself, by their cells: `book` is the record as it is, to know them by. */
export function writtenOver(sheet: ReadSheet, book: Book): string[] {
  const rows = book.sheets[0]?.rows ?? [];
  const mine = rows.map((r) => (r.cells[0]?.kind === "text" ? r.cells[0].text : ""));
  const theirs = sheet.rows.map(keyOf);
  const once = (all: readonly string[], key: string) => all.indexOf(key) === all.lastIndexOf(key);
  const [head, headNow] = [rows[mine.lastIndexOf("head")]?.cells ?? [], sheet.rows[theirs.indexOf("head")] ?? []];
  const first = rows[mine.indexOf("head")]?.cells ?? head;
  const titles = headNow.map((v) => textOf(v as never));
  const now = (column: number): number => {
    const cell = first[column];
    if (cell?.kind !== "text" || titles[column] === cell.text.trim()) return column;
    const at = titles.indexOf(cell.text.trim());
    return at < 0 ? column : at;
  };
  const found: string[] = [];
  for (const [i, row] of rows.entries()) {
    const key = mine[i] ?? "";
    const at = key === "" || !once(mine, key) || !once(theirs, key) ? -1 : theirs.indexOf(key);
    if (at < 0) continue;
    for (const [column, cell] of row.cells.entries()) {
      if (cell?.kind !== "formula") continue;
      const c = now(column);
      const value = sheet.rows[at]?.[c] ?? null;
      if (value === null || value === "" || isError(value as never) || sheet.isFormula(at, c)) continue;
      // The answer itself put in its formula's place is no change.
      if (typeof value === "number" && cell.amount !== undefined && Math.abs(value - Number(cell.amount)) < 1e-6) continue;
      found.push(cellAt(c, at + 1));
    }
  }
  return found;
}
