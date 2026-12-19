import { type Lang, LOCALES } from "@omnie/localization";
import type { ViewCell, WorkbookView } from "./ipc.ts";

// What the sheet view decides, apart from how it draws it: the column letters, how a cell reads, and what was left out.
// Only values are shown, as the workbook last saved them: a number is formatted, never rounded away.

const DECIMAL = /^-?(0|[1-9]\d*)(\.\d+)?$/;

/** "A" for 0, "Z" for 25, "AA" for 26: the sheet's own column names. */
export function columnName(index: number): string {
  let name = "";
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) name = String.fromCharCode(65 + ((n - 1) % 26)) + name;
  return name;
}

export type CellText =
  | { readonly kind: "empty" }
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "number"; readonly text: string }
  | { readonly kind: "bool"; readonly value: boolean }
  | { readonly kind: "error"; readonly text: string };

/** How a cell reads: a number in the language's way, every digit kept ("1234.5" is "1.234,5" / "1,234.5"). */
export function cellText(lang: Lang, cell: ViewCell): CellText {
  if (cell === null || cell === undefined) return { kind: "empty" };
  if (typeof cell === "string") return { kind: "text", text: cell };
  if (typeof cell === "boolean") return { kind: "bool", value: cell };
  if ("n" in cell) {
    if (!DECIMAL.test(cell.n)) return { kind: "number", text: cell.n };
    const places = cell.n.split(".")[1]?.length ?? 0;
    const text = new Intl.NumberFormat(LOCALES[lang], { maximumFractionDigits: Math.min(places, 20), signDisplay: "negative" })
      .format(cell.n as Intl.StringNumericLiteral)
      .replace(/^-/, "−");
    return { kind: "number", text };
  }
  return { kind: "error", text: cell.e };
}

/** What the sheet holds past what is shown: rows and columns, each null where none were left out. */
export function leftOut(sheet: NonNullable<WorkbookView["sheet"]>): { readonly rows: number | null; readonly columns: number | null } {
  const shownColumns = sheet.rows[0]?.length ?? 0;
  return {
    rows: sheet.totalRows > sheet.rows.length ? sheet.totalRows : null,
    columns: sheet.totalColumns > shownColumns ? sheet.totalColumns : null,
  };
}

/** A cell's place: zero-based row and column. */
export interface Place {
  readonly r: number;
  readonly c: number;
}

/** A reference in a formula: the sheet it names (null for the formula's own) and the cells, `from` to `to`. */
export interface Reference {
  readonly sheet: string | null;
  readonly from: Place;
  readonly to: Place;
}

/** A formula in pieces, so its references can be shown and followed: plain text, or a reference and its text. */
export type FormulaPiece = { readonly text: string; readonly ref?: Reference };

const CELL = /^\$?([A-Z]{1,3})\$?([1-9]\d{0,6})$/;
const REF = /((?:'(?:[^']|'')+'|[A-Za-z_À-￿][\w.À-￿]*)!)?(\$?[A-Z]{1,3}\$?[1-9]\d{0,6})(?::(\$?[A-Z]{1,3}\$?[1-9]\d{0,6}))?/y;

/** "B12" to { r: 11, c: 1 }; null for anything else. */
export function placeOf(ref: string): Place | null {
  const m = CELL.exec(ref);
  if (!m?.[1] || !m[2]) return null;
  let c = 0;
  for (const ch of m[1]) c = c * 26 + (ch.charCodeAt(0) - 64);
  return { r: Number(m[2]) - 1, c: c - 1 };
}

/** { r: 11, c: 1 } to "B12". */
export function refName(place: Place): string {
  return `${columnName(place.c)}${place.r + 1}`;
}

const WORDISH = /[\w.$'À-￿]/;

/**
 * A formula's pieces: its cell references found (A1, $B$2, C3:D9, Ark2!A1, 'Budget PROJEKT'!B4:B9) and the text between
 * them. Text in quotes is never a reference, nor is a name such as LOG10( or a defined name.
 */
export function formulaPieces(formula: string): FormulaPiece[] {
  const pieces: FormulaPiece[] = [];
  let plain = "";
  let i = 0;
  while (i < formula.length) {
    const ch = formula[i] ?? "";
    if (ch === '"') {
      // A string literal, "" inside it a quote.
      let j = i + 1;
      while (j < formula.length) {
        if (formula[j] === '"' && formula[j + 1] === '"') j += 2;
        else if (formula[j] === '"') break;
        else j += 1;
      }
      plain += formula.slice(i, j + 1);
      i = j + 1;
      continue;
    }
    REF.lastIndex = i;
    const m = i > 0 && WORDISH.test(formula[i - 1] ?? "") ? null : REF.exec(formula);
    const after = m ? (formula[i + m[0].length] ?? "") : "";
    const from = m?.[2] ? placeOf(m[2]) : null;
    const to = m?.[3] ? placeOf(m[3]) : from;
    if (m && from && to && !/[\w(!À-￿]/.test(after)) {
      if (plain) pieces.push({ text: plain });
      plain = "";
      const named = m[1] ? m[1].slice(0, -1) : null;
      const sheet = named?.startsWith("'") ? named.slice(1, -1).replaceAll("''", "'") : named;
      pieces.push({
        text: m[0],
        ref: {
          sheet,
          from: { r: Math.min(from.r, to.r), c: Math.min(from.c, to.c) },
          to: { r: Math.max(from.r, to.r), c: Math.max(from.c, to.c) },
        },
      });
      i += m[0].length;
      continue;
    }
    plain += ch;
    i += 1;
  }
  if (plain) pieces.push({ text: plain });
  return pieces;
}

/** Whether a place is inside a reference's cells. */
export function inside(ref: Reference, place: Place): boolean {
  return place.r >= ref.from.r && place.r <= ref.to.r && place.c >= ref.from.c && place.c <= ref.to.c;
}
