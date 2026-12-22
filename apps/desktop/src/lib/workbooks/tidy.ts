import { type Cell, isDateFormat, isError, type Look, type Restyle } from "@omnie/workbook";
import type { Desk, Width } from "./desk.ts";
import { charactersOf, fitted } from "./geometry.ts";

// "Gør pæn": a sheet as a person left it, dressed as Omnie's own files are. It finds the title, each table's heads, names,
// figures and totals by what the cells hold, and changes only how they look: no cell's content, no colour someone has put
// behind a row, no number format someone has chosen. One step, taken back as one.

export interface Dressing {
  readonly row: number;
  readonly column: number;
  readonly change: Restyle;
}
/** A table found on a sheet: from its heads to its last row. */
export interface Found {
  readonly head: number;
  readonly last: number;
  readonly from: number;
  readonly to: number;
}

const INK = "#0f0f0e";
const QUIET = "#6b6b66";
const HEAD = "#55554f";
const HAIR = { weight: "thin", color: "#e4e4df" } as const;
const STRONG = { weight: "medium", color: "#1c1c1a" } as const;
const OVER = { weight: "thin", color: "#1c1c1a" } as const;
const BAND = "#f4f4f1";

/** What a total's row is called, in either language. */
export const TOTAL = /^(i alt|sum|total|totalt|samlet|subtotal|ialt|resultat)\b|\b(i alt|total)$/i;
/** Heads over what goes with a row rather than being it. */
const BESIDE = /^(nr|no|nummer|number|id|#|valuta|currency|note|noter|notes|bemærkning(er)?|kommentar(er)?|comments?|kilde|source)\.?$/i;
/** Heads over numbers that name something and are never added up: "2026" isn't 2.026. */
const NAMES =
  /(^|[^\p{L}])(nr|no|nummer|number|id|kode|code|konto|account|cvr|tlf|telefon|phone|mobil|post\p{L}*|zip|år|year|uge|week|måned|month|dag|day)\.?($|[^\p{L}])/iu;

const isNumber = (c: Cell | undefined): boolean => typeof c?.value === "number";
const isText = (c: Cell | undefined): c is Cell & { value: string } => typeof c?.value === "string" && c.value.trim() !== "";

type Rows = ReadonlyMap<number, ReadonlyMap<number, Cell>>;
/** What a sheet holds, row by row; empty cells, however they look, aren't in it. */
function rowsOf(desk: Desk, sheet: number): Rows {
  const rows = new Map<number, Map<number, Cell>>();
  const hidden = desk.sheets[sheet]?.widths;
  for (const c of desk.file.book.cells(sheet)) {
    if (c.value === null || c.value === "" || hidden?.get(c.column) === 0) continue;
    const row = rows.get(c.row) ?? new Map<number, Cell>();
    row.set(c.column, c);
    rows.set(c.row, row);
  }
  return rows;
}

/** The tables of a sheet: words side by side, with at least two rows under them that have a figure among them. */
export function tablesIn(desk: Desk, sheet: number): readonly Found[] {
  const rows = rowsOf(desk, sheet);
  const order = [...rows.keys()].sort((a, b) => a - b);
  const found: Found[] = [];
  for (const head of order) {
    if (head <= (found.at(-1)?.last ?? -1)) continue;
    const heads = rows.get(head) ?? new Map<number, Cell>();
    const words = [...heads.values()].filter(isText).length;
    // Years and weeks are heads too ("2025", "2026"), beside at least one word.
    if (heads.size < 2 || words === 0 || [...heads.values()].some((c) => c.formula !== null || isError(c.value))) continue;
    if (words < heads.size && ![...heads.values()].every((c) => isText(c) || (isNumber(c) && Number.isInteger(c.value)))) continue;
    if (words < 2 && heads.size < 3) continue;
    let last = head;
    let to = Math.max(...heads.keys());
    const from = Math.min(...heads.keys());
    let figures = 0;
    for (let r = head + 1; rows.has(r); r += 1) {
      const row = rows.get(r) as ReadonlyMap<number, Cell>;
      last = r;
      to = Math.max(to, ...row.keys());
      figures += [...row.values()].filter(isNumber).length;
    }
    const wordsBelow = [...(rows.get(head + 1)?.values() ?? [])].filter(isText).length;
    // The first row under the heads is another row of words with none of the figures: these weren't the heads yet.
    if (last < head + 2 || figures === 0) continue;
    const next = rows.get(head + 1);
    if (next && next.size > heads.size && wordsBelow === next.size) continue;
    found.push({ head, last, from, to });
  }
  return found;
}

const whole = (n: number) => Math.abs(n - Math.round(n)) < 1e-9;

/** What a sheet is changed by to be read faster. */
export interface Tidied {
  readonly cells: readonly Dressing[];
  /** Columns whose words don't fit are made wide enough; none is made narrower. To be asked once the cells are dressed. */
  readonly widths: () => readonly Width[];
}

/** What to change for a sheet to be read faster; null where it has no table to go by. */
export function tidied(desk: Desk, sheet: number, measure: (text: string, bold: boolean) => number): Tidied | null {
  const tables = tablesIn(desk, sheet);
  if (tables.length === 0) return null;
  const rows = rowsOf(desk, sheet);
  const out: Dressing[] = [];
  const lookOf = (c: Cell | undefined): Look => desk.file.look(c ?? null);
  for (const t of tables) {
    const heads = rows.get(t.head);
    const isTotal = (r: number) => {
      const row = [...(rows.get(r)?.values() ?? [])];
      const label = row.find(isText);
      return (
        (label !== undefined && TOTAL.test(label.value.trim())) ||
        (r === t.last && row.some((c) => /^(SUM|SUBTOTAL)\(/i.test(c.formula ?? "")))
      );
    };
    const body: number[] = [];
    const totals = new Set<number>();
    /** A row of words alone in the first column: what the rows under it are. */
    const groups = new Set<number>();
    for (let r = t.head + 1; r <= t.last; r += 1) {
      const row = rows.get(r);
      if (isTotal(r)) totals.add(r);
      else if (row?.size === 1 && isText([...row.values()][0]) && t.to > t.from + 1) groups.add(r);
      else body.push(r);
    }
    const columns = Array.from({ length: t.to - t.from + 1 }, (_, i) => {
      const column = t.from + i;
      const cells = body.flatMap((r) => rows.get(r)?.get(column) ?? []);
      const head = heads?.get(column);
      const called = head === undefined ? "" : String(head.value).trim();
      const numbers = cells.filter(isNumber);
      const figures = cells.length > 0 ? numbers.length * 2 > cells.length : typeof head?.value === "number";
      const words = cells.filter(isText);
      return { column, called, figures, numbers, words, beside: BESIDE.test(called), names: NAMES.test(called) };
    });
    // The first column of words that isn't a number or a note is what each row is.
    const lead = columns.find((c) => c.words.length * 2 >= body.length && !c.beside && c.words.length > 0)?.column;
    for (const c of columns) {
      out.push({
        row: t.head,
        column: c.column,
        change: {
          bold: true,
          color: HEAD,
          fill: null,
          down: "bottom",
          wraps: true,
          across: c.figures ? "right" : "left",
          edges: { top: null, left: null, right: null, bottom: STRONG },
        },
      });
      const values = c.numbers.map((n) => n.value as number);
      const large = values.some((n) => Math.abs(n) >= 1000);
      const format = values.every(whole) ? "#,##0;[Red]-#,##0" : "#,##0.00;[Red]-#,##0.00";
      for (let r = t.head + 1; r <= t.last; r += 1) {
        const cell = rows.get(r)?.get(c.column);
        const look = lookOf(cell);
        const total = totals.has(r);
        const group = groups.has(r);
        // Large figures get their thousands marked; a format someone chose, a share or a date, stays.
        const plain = isNumber(cell) && look.format === "General" && !isDateFormat(look.format);
        out.push({
          row: r,
          column: c.column,
          change: {
            ...(total || group ? { bold: true, color: INK } : c.column === lead ? { bold: true } : {}),
            ...(!total && !group && c.beside && look.color === null ? { color: QUIET } : {}),
            ...(total && look.fill === null ? { fill: BAND } : {}),
            ...(plain && large && c.figures && !c.names ? { format } : {}),
            edges: { left: null, right: null, top: total ? OVER : null, bottom: HAIR },
          },
        });
      }
    }
  }
  // What stands above the first table: its title, and what is said of it. Not where figures are filled in up there.
  const first = tables[0]?.head ?? 0;
  const above = [...rows.keys()].filter((r) => r < first).sort((a, b) => a - b);
  above.forEach((r, i) => {
    const row = rows.get(r);
    const [cell] = row?.values() ?? [];
    if (row?.size !== 1 || !isText(cell)) return;
    const look = lookOf(cell);
    if (i === 0) out.push({ row: r, column: cell.column, change: { bold: true, size: Math.max(16, look.size), color: INK } });
    else if (!look.bold) out.push({ row: r, column: cell.column, change: { color: look.color ?? QUIET } });
  });
  const widths = () => {
    const layout = desk.sheets[sheet];
    const last = Math.max(...tables.map((t) => t.to));
    return Array.from({ length: last + 1 }, (_, column) => column).flatMap((column) => {
      const pixels = fitted(desk, sheet, column, measure, (r) =>
        tables.some((t) => r >= t.head && r <= t.last && column >= t.from && column <= t.to),
      );
      const now = layout?.widths.get(column) ?? layout?.columnWidth ?? 9;
      return pixels !== null && now > 0 && charactersOf(pixels) > now ? [{ column, width: charactersOf(pixels) }] : [];
    });
  };
  return { cells: out, widths };
}
