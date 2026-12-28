import {
  type Dec,
  decimalString,
  milestoneTotals,
  type ProjectPaymentPlan,
  type ProjectStade,
  parseDecimal,
  paymentPlanFigures,
  percentOf,
} from "@omnie/finance";
import {
  type DesktopUi,
  type FirstUi,
  fill,
  formatDate,
  formatMoney,
  formatMonth,
  formatPercent,
  type Lang,
  TIME_ZONE,
} from "@omnie/localization";
import { besideLines } from "./booked.ts";
import { type Entry, invoicedText, signedText } from "./change-orders.ts";
import { columnsOf } from "./finances.ts";
import type { CostFigures, CostLine, Figure, Finances, MonthFigures, ProjectRow, SheetValue, UnplacedEdit } from "./ipc.ts";
import { type Kalkyle, type KalkyleGroup, STEPS, type Step } from "./kalkyle.ts";
import { type EconomicInvoiced, paymentStatus, type Reconciliation, reconcileInvoiced, sheetInvoiced, toOreText } from "./payment-plan.ts";
import { isPhase, phaseName } from "./phases.ts";
import { monthAt, type TimelineRow, underWay } from "./timeline.ts";
import { moreText, type SheetFixes } from "./to-fix.ts";
import { awaitsSignature } from "./unsigned.ts";

// Exports what a page shows, the list of projects or one project's finances, as a report: tables of cells, each
// text, an exact amount or nothing. Built here, where the labels are (ADR-0008 decision 9), then written as CSV a
// spreadsheet opens (here, below) or as an Excel workbook (its cells sent to Rust, omnie_files::xlsx_write), with
// the same content either way. Every amount is the exact decimal string, never a rounded number. A missing figure
// is an empty cell with its reason beside it, never 0 (FIN-011). Figures read from e-conomic carry when they were
// read (ADR-0002 decision 5).

/** How a spreadsheet in the person's language reads a CSV file: Danish Excel splits on ";" and reads "1234,50". */
export interface CsvStyle {
  readonly separator: ";" | ",";
  readonly decimal: "," | ".";
}

export function styleFor(lang: Lang): CsvStyle {
  return lang === "da" ? { separator: ";", decimal: "," } : { separator: ",", decimal: "." };
}

// Text in a cell is made safe by construction, not by guessing how a reader splits it:
// - it is normalised (NFKC) first, so a look-alike (，；＂＝＋ and the like) is the plain character before anything
//   else is decided, and an importer that normalises can't turn one back into a separator or a formula sign;
// - every control character (C0 and C1, NUL, tab, CR, LF, and the line and paragraph separators) is a space, so
//   text never starts a row or a column, and invisible characters are dropped;
// - a straight double quote is ” and a straight apostrophe ’, so the only quotes in the file are the ones around
//   each text cell, and the only apostrophes are the guards below: no reader finds a quote inside a cell, and a
//   sniffing reader can't take the apostrophe for the quote;
// - text never ends in ";", ",", a backslash or a space, so the quote closing a cell never starts a field for a
//   reader that splits on the other language's separator, and a backslash-escaping reader never escapes it;
// - a formula sign gets an apostrophe wherever a cell could begin: at the start, and after any ";" or ",", past
//   any spaces and typographic quotes (which a transliterating importer turns into straight ones).
// Covered: spreadsheets and parsers reading with ";", "," or tab and the double quote, with or without the byte-
// order mark, sniffed, normalised (NFC, NFKC) or transliterated to ASCII first. Not covered: a reader told to quote
// with the apostrophe, or to split on a space, "|" or ":", and a file transliterated to ASCII and then sniffed for
// its quote character (which turns ’ back into ' and lets a flood of apostrophes win the vote); no spreadsheet does
// any of these by default. (The reviews of #29 found ways past
// the first three attempts.)
// biome-ignore lint/suspicious/noControlCharactersInRegex: finding control characters is what this does
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g;
// Characters that show as nothing (soft hyphen, joiners, direction marks, variation selectors, tags…), by code
// point ranges, the same the Rust side refuses in a file name (export.rs).
const INVISIBLE_RANGES: readonly (readonly [number, number])[] = [
  [0x00ad, 0x00ad],
  [0x034f, 0x034f],
  [0x061c, 0x061c],
  [0x115f, 0x1160],
  [0x180e, 0x180e],
  [0x200b, 0x200f],
  [0x202a, 0x202e],
  [0x2060, 0x206f],
  [0x3164, 0x3164],
  [0xfe00, 0xfe0f],
  [0xfeff, 0xfeff],
  [0xffa0, 0xffa0],
  [0xe0000, 0xe0fff],
];
export const invisible = (c: string) => {
  const point = c.codePointAt(0) ?? 0;
  return INVISIBLE_RANGES.some(([from, to]) => point >= from && point <= to);
};
const FORMULA_SIGNS = "=+\\-@\\u2260";
const SKIPPED = "\\s\\u201C\\u201D\\u2018\\u2019\\u00AB\\u00BB\\u201E\\u201A";
const AT_CELL_START = new RegExp(`(^|[;,])([${SKIPPED}]*)(?=[${FORMULA_SIGNS}])`, "gu");
const TRAILING = /[;,\\\s]+$/u;

/** Text in a cell, always in quotes, as above: it stays one cell and never becomes a formula in a spreadsheet, whichever
 * of the two languages' separators (or tab) it opens the file with. */
export function textCell(text: string): string {
  const flat = text
    .normalize("NFKC")
    .replace(CONTROL, " ")
    .replace(/[\s\S]/gu, (c) => (invisible(c) ? "" : c))
    .replaceAll('"', "\u201D")
    .replaceAll("'", "\u2019")
    .replace(TRAILING, "");
  return `"${flat.replace(AT_CELL_START, "$1$2'")}"`;
}

const DECIMAL = /^-?\d+(\.\d+)?$/;

/** An exact amount as a number the spreadsheet reads: no thousands separator, the language's decimal mark. Anything
 * that isn't a plain decimal is written as text. */
export function amountCell(amount: string, style: CsvStyle): string {
  if (!DECIMAL.test(amount)) return textCell(amount);
  return style.decimal === "," ? amount.replace(".", ",") : amount;
}

/** Rows into CSV text: cells joined by the separator, lines ended with CRLF as spreadsheets expect. */
export function toCsv(rows: readonly (readonly string[])[], style: CsvStyle): string {
  return `${rows.map((row) => row.join(style.separator)).join("\r\n")}\r\n`;
}

/** "2026-12-07 07:21" in Copenhagen: a time a spreadsheet sorts, the same in both languages. */
export function stamp(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat("sv-SE", {
    timeZone: TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

/** The kinds of file an export is saved as. */
export type ExportKind = "xlsx" | "csv" | "pdf";

/** A file name for an export: the words given, then the date, as letters, digits and hyphens, then the kind. */
export function exportName(words: readonly string[], now: Date, kind: ExportKind = "csv"): string {
  const date = stamp(now.toISOString()).slice(0, 10);
  // Characters that show as nothing go first: some (the Hangul fillers) are letters, and the Rust side refuses a name
  // holding one.
  const slug = words
    .join(" ")
    .normalize("NFC")
    .replace(/[\s\S]/gu, (c) => (invisible(c) ? "" : c))
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
  return `${slug || "omnie"}-${date}.${kind}`;
}

/** A cell of a report: text, an exact amount, a whole number of things, a share in percent ("62.5"), a day ("2026-12-22"),
 * or nothing. `said`: how CSV has it, where that is in words. */
export type ExportCell =
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "amount"; readonly amount: string }
  | { readonly kind: "count"; readonly count: number }
  | { readonly kind: "percent"; readonly percent: string; readonly said?: string }
  | { readonly kind: "date"; readonly date: string; readonly said?: string }
  | null;

/** How a row looks in a workbook (CSV has no looks): bold for a total. */
export type Look = "plain" | "strong";

export interface ExportRow {
  readonly cells: readonly ExportCell[];
  readonly look: Look;
}

/** One table: in a workbook its own sheet, in CSV under its title after the tables before it. */
export interface ExportTable {
  /** Its sheet's name in a workbook: letters, digits, spaces and -.,()&, at most 31 characters. */
  readonly sheet: string;
  /** Said above it; the list has none. */
  readonly title: string | null;
  readonly header: readonly string[];
  readonly rows: readonly ExportRow[];
  /** Said under it: lines or months left out of a long sheet. */
  readonly notes: readonly string[];
  /** How many columns stay in view when a wide sheet scrolls. */
  readonly freezeColumns: number;
  /** How it is read in a workbook. */
  readonly reads?: TableReads;
}

/** How a table is read in a workbook, by its columns from 0: what leads the eye, what steps back, and what it adds up to.
 * CSV has none of it. */
export interface TableReads {
  /** What a row is: its name, in bold. */
  readonly lead?: readonly number[];
  /** What goes with it: a number, a currency, where a figure is from, a note. In grey. */
  readonly quiet?: readonly number[];
  /** Shares of a whole, with a bar behind each. */
  readonly bars?: readonly number[];
  /** Every amount with its decimals, also in a column of whole ones: hours. */
  readonly exact?: boolean;
  /** A total under the rows, of these columns, where the table has none of its own. A column a figure is missing from has no
   * total: it would be too low, and not say so. `beside` is said in the total's row, in the column after the sum it is about,
   * where there is one. */
  readonly total?: {
    readonly label: string;
    readonly columns: readonly number[];
    readonly beside?: { readonly column: number; readonly text: string } | null;
  };
}

/** What an export holds: lines said first (a project's name and file), then its tables. */
export interface Report {
  /** What it is, as a workbook's title, where the first line of the heading isn't that. */
  readonly name?: string;
  readonly heading: readonly string[];
  readonly tables: readonly ExportTable[];
}

const text = (s: string): ExportCell => ({ kind: "text", text: s });
const amount = (s: string): ExportCell => ({ kind: "amount", amount: s });
const percent = (s: string, said?: string): ExportCell => ({ kind: "percent", percent: s, ...(said === undefined ? {} : { said }) });
/** A day, "" and what isn't one as text. */
const day = (date: string, said?: string): ExportCell => ({ kind: "date", date, ...(said === undefined ? {} : { said }) });
const count = (n: number): ExportCell => ({ kind: "count", count: n });
const plain = (cells: readonly ExportCell[]): ExportRow => ({ cells, look: "plain" });

/** A report as CSV text, in the language's style: the heading, then each table under its title. */
export function reportCsv(report: Report, lang: Lang): string {
  const style = styleFor(lang);
  const cell = (c: ExportCell) => {
    if (c === null) return "";
    if (c.kind === "count") return String(c.count);
    if (c.kind === "date") return textCell(c.said ?? c.date);
    if (c.kind === "percent") return c.said === undefined ? amountCell(c.percent, style) : textCell(c.said);
    return c.kind === "text" ? textCell(c.text) : amountCell(c.amount, style);
  };
  const lines: string[][] = report.heading.map((line) => [textCell(line)]);
  for (const table of report.tables) {
    if (table.title !== null) lines.push([], [textCell(table.title)]);
    lines.push(table.header.map(textCell));
    for (const row of table.rows) lines.push(row.cells.map(cell));
    for (const note of table.notes) lines.push([textCell(note)]);
  }
  return toCsv(lines, style);
}

/** A workbook's cell, sent to Rust as JSON (omnie_files::xlsx_write::Value): a report's, or a sales calculation's, which
 * also has inputs (filled, for the person to change), numbers shown as they are, and formulas Excel works out, each with
 * the figure Omnie worked out beside it. */
export type BookCell =
  | { readonly kind: "text"; readonly text: string; readonly input?: boolean }
  | { readonly kind: "amount"; readonly amount: string; readonly input?: boolean }
  | { readonly kind: "count"; readonly count: number; readonly input?: boolean }
  | { readonly kind: "number"; readonly number: string; readonly input?: boolean }
  | { readonly kind: "percent"; readonly percent: string }
  | { readonly kind: "date"; readonly date: string; readonly input?: boolean }
  | { readonly kind: "formula"; readonly formula: string; readonly amount?: string }
  | null;
export interface BookRow {
  readonly cells: readonly BookCell[];
  readonly look: "plain" | "title" | "section" | "header" | "strong" | "note";
}
export interface BookSheet {
  readonly name: string;
  readonly rows: readonly BookRow[];
  readonly freezeRows: number;
  readonly freezeColumns: number;
  /** Columns kept out of sight (0 is A). */
  readonly hiddenColumns?: readonly number[];
  readonly reads?: Omit<TableReads, "total">;
}
/** What `save_workbook` takes (omnie_files::xlsx_write::Book). */
export interface Book {
  readonly sheets: readonly BookSheet[];
}

/** A part of a PDF document (omnie_files::pdf_write::Block), from the top down. */
export type DocumentBlock =
  | { readonly kind: "title"; readonly text: string }
  | { readonly kind: "heading"; readonly text: string }
  /** A line break starts a new paragraph. */
  | { readonly kind: "text"; readonly text: string }
  /** Who it is to at the left, facts about it at the right. */
  | {
      readonly kind: "addressed";
      readonly to: readonly string[];
      readonly facts: readonly { readonly label: string; readonly value: string }[];
    }
  | {
      readonly kind: "table";
      /** `width`: a share of the table, 1 to 12, at least a twelfth of all the shares. */
      readonly columns: readonly { readonly label: string; readonly width: number; readonly right?: boolean }[];
      readonly rows: readonly { readonly cells: readonly string[]; readonly note?: string }[];
    }
  | { readonly kind: "totals"; readonly rows: readonly { readonly label: string; readonly amount: string; readonly strong?: boolean }[] }
  | { readonly kind: "sign"; readonly lines: readonly string[] }
  /** The figures to see first, up to four side by side. */
  | {
      readonly kind: "figures";
      readonly items: readonly { readonly label: string; readonly value: string; readonly note?: string; readonly bad?: boolean }[];
    }
  /** A chart of columns. Places run from -1000 to 1000, the first line across it and the last its ends. */
  | {
      readonly kind: "chart";
      readonly ticks: readonly ChartTick[];
      readonly columns: readonly {
        readonly label: string;
        readonly bars: readonly { readonly from: number; readonly to: number; readonly tone: ChartTone }[];
      }[];
      readonly key: readonly ChartKeyItem[];
    }
  /** A chart of rows: a ring where each was, a dot where it is, and what it says in words. */
  | {
      readonly kind: "spans";
      readonly ticks: readonly ChartTick[];
      readonly rows: readonly {
        readonly label: string;
        readonly from: number;
        readonly to: number;
        readonly value: string;
        readonly bad?: boolean;
      }[];
      readonly key: readonly ChartKeyItem[];
    };
type ChartTone = "ink" | "blue" | "blueSoft" | "gray" | "graySoft" | "red";
type ChartTick = { readonly at: number; readonly label: string };
type ChartKeyItem = { readonly label: string; readonly tone: ChartTone; readonly ring?: boolean };

/** What `save_document` takes (omnie_files::pdf_write::Document): a PDF, laid out by Rust on A4 pages. */
export interface PdfDocument {
  readonly title: string;
  readonly lang: "da" | "en";
  readonly sender: { readonly name: string; readonly lines?: readonly string[] };
  /** Large and pale across every page: "UDKAST" on a draft. */
  readonly mark?: string;
  readonly blocks: readonly DocumentBlock[];
  /** `page`: "{page}" and "{pages}" are the page's number and how many there are. */
  readonly footer: { readonly text: string; readonly page: string };
}

// An amount Rust writes as a number: what Omnie's exact decimals are. Anything else is written as text.
const EXACT = /^-?\d{1,30}(\.\d{1,12})?$/;

/** A report as a workbook: a sheet per table, each with what it is as its title, the rest of the heading under it, its own
 * title, its column heads kept in view, its rows and its notes. Totals are formulas, so they follow what a person changes. */
export function reportBook(report: Report): Book {
  // Anything Rust wouldn't take as a number goes as text: an amount that isn't an exact decimal, a count that isn't a
  // whole number from 0 to 4 294 967 295.
  const cell = (c: ExportCell): BookCell => {
    if (c?.kind === "amount" && !EXACT.test(c.amount)) return text(c.amount);
    if (c?.kind === "count" && !(Number.isInteger(c.count) && c.count >= 0 && c.count <= 0xffffffff)) return text(String(c.count));
    if (c?.kind === "percent") {
      if (!DECIMAL.test(c.percent)) return text(c.said ?? c.percent);
      return { kind: "percent", percent: decimalString(parseDecimal(c.percent).toDecimalPlaces(6)) };
    }
    if (c?.kind === "date") return isDay(c.date) ? { kind: "date", date: c.date } : text(c.said ?? c.date);
    return c;
  };
  return {
    sheets: report.tables.map((table, nth) => {
      const said = report.name === undefined ? report.heading : [report.name, ...report.heading];
      // A list has no heading of its own: its sheet says what it is, as the page it came from does. So does a sheet after
      // the first with no title, over what the whole is called.
      const own = table.title === null && (said.length === 0 || (nth > 0 && said[0] !== table.sheet));
      const heading = own ? [table.sheet, ...said] : said;
      const rows: BookRow[] = heading.map((line, i) => ({ cells: [text(line)], look: i === 0 ? "title" : "note" }));
      if (rows.length > 0) rows.push({ cells: [], look: "plain" });
      if (table.title !== null) rows.push({ cells: [text(table.title)], look: "section" });
      rows.push({ cells: table.header.map(text), look: "header" });
      const freezeRows = rows.length;
      const body = table.rows.findIndex((r) => r.look === "strong");
      const lines = table.rows.slice(0, body < 0 ? undefined : body);
      for (const [i, row] of table.rows.entries())
        rows.push({
          cells: row.cells.map((c, column) => (i === body ? (addedUp(c, lines, column, freezeRows) ?? cell(c)) : cell(c))),
          look: row.look,
        });
      const total = body < 0 && table.rows.length > 1 ? table.reads?.total : undefined;
      const sums = table.header.map((_, column) =>
        total?.columns.includes(column) ? addedUp(sumOf(lines, column), lines, column, freezeRows) : null,
      );
      if (total && sums.some((c) => c !== null)) {
        const label = table.reads?.lead?.[0] ?? 0;
        const { beside } = total;
        const said = (column: number) =>
          column === label ? text(total.label) : beside && column === beside.column + 1 && sums[beside.column] ? text(beside.text) : null;
        rows.push({ cells: sums.map((c, column) => said(column) ?? c), look: "strong" });
      }
      if (table.notes.length > 0) rows.push({ cells: [], look: "plain" });
      for (const note of table.notes) rows.push({ cells: [text(note)], look: "note" });
      const { total: _, ...reads } = table.reads ?? {};
      return {
        name: table.sheet,
        rows,
        freezeRows,
        freezeColumns: table.freezeColumns,
        ...(Object.keys(reads).length > 0 ? { reads } : {}),
      };
    }),
  };
}

/** What a column of rows adds up to, exactly; null where one of them has no amount there. */
function sumOf(rows: readonly ExportRow[], column: number): ExportCell {
  const amounts = rows.map((r) => r.cells[column]);
  if (!amounts.every((c) => c?.kind === "amount" && EXACT.test(c.amount))) return null;
  const sum = amounts.reduce((all, c) => all.plus(c?.kind === "amount" ? c.amount : 0), parseDecimal("0"));
  return amount(decimalString(sum));
}
/** A total as the formula that gives it, where it is what the rows above it add up to. SUBTOTAL adds as SUM does, and in a
 * filtered list only what is shown. */
function addedUp(total: ExportCell, rows: readonly ExportRow[], column: number, above: number): BookCell {
  if (total?.kind !== "amount" || rows.length < 2 || !EXACT.test(total.amount)) return null;
  // Someone with no hours that day has an empty cell, which adds nothing; words there may stand for a figure not known.
  const known = rows.filter((r) => r.cells[column]?.kind === "amount");
  if (rows.some((r) => r.cells[column]?.kind === "text") || known.length === 0) return null;
  const sum = sumOf(known, column);
  if (sum?.kind !== "amount" || !parseDecimal(sum.amount).equals(parseDecimal(total.amount))) return null;
  const letter = columnLetters(column);
  return { kind: "formula", formula: `SUBTOTAL(9,${letter}${above + 1}:${letter}${above + rows.length})`, amount: total.amount };
}
const columnLetters = (column: number): string =>
  (column >= 26 ? String.fromCharCode(64 + Math.floor(column / 26)) : "") + String.fromCharCode(65 + (column % 26));
/** Whether text is a day Excel can count: one there is, from March 1900 on. */
const isDay = (day: string): boolean => {
  if (!/^\d{4}-\d\d-\d\d$/.test(day) || day < "1900-03-01") return false;
  const date = new Date(`${day}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(day);
};

// What waits on a signature: the amount (empty where not known, never 0; the count beside it says some are waiting)
// and how many, for the projects the list's Til underskrift shows.
function unsignedCells(row: ProjectRow): [ExportCell, ExportCell] {
  const unsigned = row.plan?.unsigned;
  if (!unsigned || !awaitsSignature(row)) return [null, null];
  return [unsigned.revenue === null ? null : amount(unsigned.revenue), count(unsigned.count)];
}

// A figure from the list: its amount and, beside it, where it is from or why it is missing.
function figureCells(t: DesktopUi, figure: Figure): [ExportCell, ExportCell] {
  if (figure.state === "missing") return [null, text(t.missing[figure.reason])];
  return [amount(figure.amount), text(t.source[figure.source])];
}

// The Budgetark's own cost budget: as Rust sent it, before any edit made in Omnie; empty where not known.
function sheetCostBudget(row: ProjectRow): ExportCell {
  const own = row.adjusted?.sheetCostBudget ?? row.costBudget;
  return own.state === "known" ? amount(own.amount) : null;
}

const FROM_ECONOMIC = (row: ProjectRow) =>
  [row.revenue, row.costBudget, row.costToDate, row.invoiced].some((f) => f.state === "known" && f.source === "economic");

/** A project's phase as an export says it (DESK-076): its name, or "Ingen fase" where none is set; null where the phases
 * aren't read, and then no column. Phases go into the person's own export only, never to an AI or anywhere else. */
export type PhaseOf = ((number: string) => string) | null;

/** The projects as the list shows them: one row each, every figure with its source, and when e-conomic was read
 * for the rows that use it. */
export function portfolioReport(
  t: DesktopUi,
  rows: readonly ProjectRow[],
  retrievedAt: string | null,
  notes: readonly string[] = [],
  /** The language its notes write amounts in. */
  lang: Lang = "da",
  /** Each project's phase, last so the columns before stay where they were. */
  phaseOf: PhaseOf = null,
): Report {
  const head = (label: string) => [label, `${label} – ${t.export.source}`];
  // Where a cost budget was edited in Omnie (its source says so), the Budgetark's own at the end, for every row, so the
  // columns before stay where they were.
  const edited = rows.some((r) => (r.adjusted?.applied ?? 0) > 0);
  const header = [
    t.columns.number,
    t.columns.name,
    t.columns.status,
    ...head(t.columns.revenue),
    ...head(t.columns.costBudget),
    ...head(t.columns.costToDate),
    ...head(t.columns.invoiced),
    ...head(t.columns.budgetLeft),
    ...head(t.columns.leftToInvoice),
    t.export.economicRead,
    t.export.unsignedAmount,
    t.export.unsignedCount,
    ...(edited ? [t.adjust.exportCostBudget] : []),
    ...(phaseOf ? [t.phases.column] : []),
  ];
  const lines = rows.map((row) =>
    plain([
      text(row.number),
      text(row.name),
      text(t.status[row.status]),
      ...figureCells(t, row.revenue),
      ...figureCells(t, row.costBudget),
      ...figureCells(t, row.costToDate),
      ...figureCells(t, row.invoiced),
      ...figureCells(t, row.budgetLeft),
      ...figureCells(t, row.leftToInvoice),
      // A row using e-conomic says when it was read; were that ever unknown, it says so rather than leave it blank.
      FROM_ECONOMIC(row) ? text(retrievedAt ? stamp(retrievedAt) : t.export.readUnknown) : null,
      // What Solgt leaves out for a signature, last so the columns before stay where they were: the same projects the
      // list's Til underskrift shows; an amount not known is empty, never 0, beside how many.
      ...unsignedCells(row),
      ...(edited ? [sheetCostBudget(row)] : []),
      ...(phaseOf ? [text(phaseOf(row.number))] : []),
    ]),
  );
  // Edits made for another project of a number aren't in its figures until kept: said under the rows, as a project's
  // own export says it.
  const others = rows.flatMap((row) =>
    (row.adjusted?.unplaced ?? [])
      .filter((u) => u.why === "other-project")
      .map((u) => unplacedLine(t, lang, u, `${row.number} ${row.name}`.trim())),
  );
  // In the column's sum, with no budget in the one beside it: said, as the two sums aren't of the same projects.
  const noBudget = rows.filter((r) => r.costToDate.state === "known" && r.costBudget.state !== "known").map((r) => r.number);
  const beside = noBudget.length === 0 ? null : { column: 7, text: fill(t.export.costBesides, { projects: noBudget.join(", ") }) };
  return {
    heading: [],
    tables: [
      {
        sheet: t.app.projects,
        title: null,
        header,
        rows: lines,
        notes: [...notes, ...others],
        freezeColumns: 2,
        // Each figure's source, right after it, and when e-conomic was read.
        reads: { lead: [1], quiet: [0, 4, 6, 8, 10, 12, 14, 15], total: { label: t.export.total, columns: [3, 5, 7, 9, 11, 13], beside } },
      },
    ],
  };
}

/** What an export of the list as shown says under its rows when that is only some of the projects: which filter,
 * which search, how many of how many. Nothing when it is every project, whatever the filter or search. */
export function onlySome(
  t: FirstUi,
  shown: { readonly filter: string | null; readonly query: string; readonly shown: number; readonly all: number },
): string[] {
  const query = shown.query.trim();
  const why = [...(shown.filter === null ? [] : [shown.filter]), ...(query ? [fill(t.export.searched, { query })] : [])];
  if (why.length === 0 || shown.shown >= shown.all) return [];
  return [fill(t.export.shownOnly, { shown: shown.shown, all: shown.all, why: why.join(", ") })];
}

/** The list as CSV (see `portfolioReport`). */
export function portfolioCsv(t: DesktopUi, lang: Lang, rows: readonly ProjectRow[], retrievedAt: string | null): string {
  return reportCsv(portfolioReport(t, rows, retrievedAt, [], lang), lang);
}

// A figure from a sheet: its amount, or an empty cell and why.
function sheetCells(t: DesktopUi, value: SheetValue, derived = false, errorIs?: string): [ExportCell, ExportCell] {
  switch (value.state) {
    case "amount":
      return [amount(value.amount), null];
    case "blank":
      return [null, null];
    case "error":
      return [null, text(errorIs ?? (derived ? t.finances.errorDerived : t.finances.error))];
    case "too-large":
      return [null, text(t.missing.overflow)];
  }
}

// Figures, then one note for whichever of them can't be read. `derived`: they are sums, so a bad one rests on a cell.
function withNote(
  t: DesktopUi,
  values: readonly SheetValue[],
  derived = false,
  errorIs: readonly (string | undefined)[] = [],
): ExportCell[] {
  const cells = values.map((v, i) => sheetCells(t, v, derived, errorIs[i]));
  return [...cells.map(([figure]) => figure), cells.map(([, why]) => why).find((why) => why !== null) ?? null];
}

const monthReads: TableReads = { lead: [0], quiet: [5] };
const monthHeader = (t: DesktopUi) => [
  t.finances.month,
  t.finances.cost,
  t.finances.invoiced,
  t.finances.costSoFar,
  t.finances.invoicedSoFar,
  t.export.note,
];

// Months as the month panel shows them: Før opstart first, a month by its "YYYY-MM", which a spreadsheet sorts, and
// no running totals for months to come. `summed`: every figure is a sum of sheets (the portfolio's months).
function monthRows(t: DesktopUi, lang: Lang, finances: Finances, now: string, summed = false): ExportRow[] {
  const dated = finances.months.map((m) => m.month ?? m.label);
  return columnsOf(finances, lang, now, t.finances).map((column) => {
    const name = column.key === "before" ? t.finances.beforeStart : (dated[Number(column.key.slice(1))] ?? column.name);
    const f: MonthFigures = column.figures;
    const running: MonthFigures = column.running;
    // Two Indtægter i alt rows that don't agree leave the revenue unknown for that, said as such.
    const revenueWhy = finances.revenueTotalsDisagree ? (summed ? t.finances.totalsDisagreeDerived : t.finances.totalsDisagree) : undefined;
    return plain([
      text(name),
      ...withNote(t, [f.cost, f.revenue, running.cost, running.revenue], summed, [undefined, revenueWhy, undefined, revenueWhy]),
    ]);
  });
}

/** Where a column of a Kalkyle is from, in words; `own`: its budget is Omnie's, not a Budgetark's. */
export function kalkyleSource(t: DesktopUi, k: Kalkyle, step: Step, own: boolean): string {
  const w = t.kalkyle;
  if (step === "sold") return k.soldFrom ? w.from[k.soldFrom] : w.noSold;
  if (step === "actual") return k.ofPlan ? t.source.plan : k.actualFrom === "economic" ? t.project.economic : w.from.sheet;
  return own ? w.from.own : w.from.sheet;
}

/** What a block of cost lines is called. */
const groupName = (t: DesktopUi, g: Pick<KalkyleGroup, "kind" | "label">): string =>
  g.kind === "sheet" ? (g.label ?? t.finances.groups.other) : t.finances.groups[g.kind];

/** A project's Kalkyle as the page sets it out: the income, each block with its lines, then costs, DB and DG, in the five
 * columns and what is left. Under it, where each column is from. */
export function kalkyleTable(t: DesktopUi, k: Kalkyle, own: boolean): ExportTable {
  const w = t.kalkyle;
  const cellsOf = (cells: Kalkyle["cost"], rest: SheetValue | null) =>
    withNote(t, [...STEPS.map((s) => cells[s]), ...(rest ? [rest] : [{ state: "blank" } as const])]);
  const rows: ExportRow[] = k.income.map((l) => {
    const cells = [null, text(l.label || w.contract), ...cellsOf(l.cells, null)];
    if (!l.signed) cells[cells.length - 1] = text(w.unsigned);
    return plain(cells);
  });
  rows.push({ cells: [null, text(w.revenue), ...cellsOf(k.revenue, null)], look: "strong" });
  for (const g of k.groups) {
    for (const l of g.lines) rows.push(plain([text(l.source.number ?? ""), text(l.source.name), ...cellsOf(l.cells, l.rest)]));
    if (g.lines.length > 1) rows.push({ cells: [null, text(groupName(t, g)), ...cellsOf(g.cells, g.rest)], look: "strong" });
  }
  if (k.unplaced) {
    const types = k.unplaced.types.map((c) => `${c.number ?? ""} ${c.name ?? ""}`.trim()).join(", ");
    rows.push(plain([null, text(w.elsewhere), null, null, null, null, amount(k.unplaced.amount), null, types ? text(types) : null]));
  }
  rows.push({ cells: [null, text(w.cost), ...cellsOf(k.cost, k.rest)], look: "strong" });
  rows.push({ cells: [null, text(w.db), ...cellsOf(k.db, null)], look: "strong" });
  const dg = STEPS.map((s) => (s === "correction" ? null : k.dg[s])).map((r) => (r === null ? null : percent(r)));
  rows.push({ cells: [null, text(w.dg), ...dg, null, null], look: "strong" });
  return {
    sheet: w.title,
    title: w.title,
    header: [t.columns.number, w.line, ...STEPS.map((s) => w.columns[s]), w.rest, t.export.note],
    rows,
    notes: STEPS.filter((s) => s !== "correction").map((s) => `${w.columns[s]}: ${kalkyleSource(t, k, s, own)}`),
    freezeColumns: 0,
    reads: { lead: [1], quiet: [0, 8] },
  };
}

/** One project's finances from its Budgetark: its cost lines, block by block, then its months, and, where the sheet
 * names unsigned changes, Til underskrift. Each table under its own title, as the page shows them; months not yet
 * reached carry no running totals, as on the page.
 * `now` is "YYYY-MM". `economic`: what e-conomic says is invoiced, set beside the payment plan's as the page sets it;
 * without it, the payment plan isn't compared. */
export function financesReport(
  t: DesktopUi,
  lang: Lang,
  row: ProjectRow,
  finances: Finances,
  now: string,
  economic?: EconomicInvoiced,
): Report {
  const heading = [`${row.number} ${row.name}`.trim(), ...(row.plan ? [`${t.project.file}: ${row.plan.file}`] : [])];
  // A sheet holding too much text to carry its lines and months: what it does carry, and says what it doesn't, as the
  // page does (the review of #50).
  if (finances.leftOut)
    return { heading: [...heading, t.finances.leftOut], tables: [...toSignTables(t, row), ...paymentPlanTables(t, lang, row, economic)] };
  // Budget edits made in Omnie (lib/adjust.ts): where any line has one, the Budgetark's own budget beside every line and
  // the total, and on an edited line when it was edited and its note, after the columns there always are.
  const edited = finances.groups.some((g) => g.lines.some((l) => l.figures.sheetBudget !== undefined));
  const costs: ExportRow[] = [];
  const notes: string[] = [];
  for (const group of finances.groups) {
    const name = groupName(t, group);
    for (const line of group.lines) {
      const f = line.figures;
      costs.push(
        plain([
          text(line.number ?? ""),
          text(line.name),
          text(name),
          ...withNote(t, [f.budget, f.toDate, f.left]),
          ...(edited ? editCells(t, f, line) : []),
        ]),
      );
      if (line.edit?.changed) notes.push(`${lineName(line)}: ${t.adjust.changed}.`);
    }
  }
  const beside = besideLines(finances);
  if (beside)
    costs.push(plain([null, text(t.kalkyle.elsewhere), null, ...withNote(t, [beside.row.budget, beside.row.toDate, beside.row.left])]));
  const total = beside?.total ?? finances.total;
  costs.push({
    cells: [
      null,
      text(t.finances.total),
      null,
      ...withNote(t, [total.budget, total.toDate, total.left]),
      ...(edited ? editCells(t, total, null) : []),
    ],
    look: "strong",
  });
  for (const u of row.adjusted?.unplaced ?? []) {
    notes.push(unplacedLine(t, lang, u, `${row.number} ${row.name}`.trim()));
  }
  return {
    heading,
    tables: [
      {
        sheet: t.finances.costsTitle,
        title: t.finances.costsTitle,
        header: [
          t.columns.number,
          t.finances.costType,
          t.export.group,
          t.finances.budget,
          row.sheetPlan ? `${t.finances.spent} (${t.source.economic})` : t.finances.spent,
          t.finances.left,
          t.export.note,
          ...(edited ? [t.adjust.exportSheet, t.adjust.exportEdit] : []),
        ],
        rows: costs,
        // Lines past the 100 a Plan carries are in the total but not listed: said, as the page says it. Then what the
        // page says of budget edits the sheet has changed under.
        notes: [
          ...(finances.moreLines > 0
            ? [finances.moreLines === 1 ? t.finances.moreLinesOne : fill(t.finances.moreLines, { count: finances.moreLines })]
            : []),
          ...notes,
        ],
        freezeColumns: 0,
        reads: { lead: [1], quiet: [0, 2, 6, 8] },
      },
      {
        sheet: t.finances.monthsTitle,
        title: t.finances.monthsTitle,
        header: monthHeader(t),
        rows: monthRows(t, lang, finances, now),
        notes:
          finances.moreMonths > 0
            ? [finances.moreMonths === 1 ? t.finances.moreMonthsOne : fill(t.finances.moreMonths, { count: finances.moreMonths })]
            : [],
        freezeColumns: 0,
        reads: monthReads,
      },
      ...toSignTables(t, row),
      ...paymentPlanTables(t, lang, row, economic),
    ],
  };
}

// Betalingsplan, as the page lists it: each instalment and change order with its amounts, its invoice (date as
// "YYYY-MM-DD", which a spreadsheet sorts, and number) and its state; then the contract sum and the totals, worked out
// exactly from the rows; then, given e-conomic's, what e-conomic says is invoiced (where and when it was read) and the
// difference, as the page compares them, or empty cells and why not (DESK-075); the sheet's notes under it. A figure
// that isn't one is an empty cell with why, never 0. Only where the workbook has a Faktureringsskema; one that can't
// be read says why. Never the customer's details: the reading process never reads them.
function paymentPlanTables(t: DesktopUi, lang: Lang, row: ProjectRow, economic: EconomicInvoiced | undefined): ExportTable[] {
  const plan = row.plan?.paymentPlan;
  if (!plan) return [];
  const header = [
    t.payments.exportRow,
    t.payments.exportKind,
    t.payments.exportExcl,
    t.payments.exportIncl,
    t.payments.exportDate,
    t.payments.exportNumber,
    t.payments.exportInvoiced,
    t.payments.exportStatus,
    t.export.note,
  ];
  const sheetName = plan.sheet || t.payments.heldBack;
  const from = fill(t.payments.from, { sheet: sheetName, file: row.plan?.file ?? "" });
  const base = {
    sheet: t.payments.title,
    title: `${t.payments.title} (${t.payments.source})`,
    header,
    freezeColumns: 1,
    reads: { lead: [0], quiet: [1, 5, 8] },
  };
  if (plan.problem) {
    const why = (t.payments.why as Readonly<Record<string, string>>)[plan.problem.code] ?? t.payments.why.unreadable;
    const problem = fill(t.payments.problem, { sheet: sheetName, why: fill(why, { columns: plan.problem.params.columns ?? "" }) });
    return [{ ...base, rows: [], notes: [problem] }];
  }
  // A sheet figure: the amount, or empty with why (blank is "not filled in on the sheet").
  const figure = (v: SheetValue): [ExportCell, string | null] =>
    v.state === "amount"
      ? [amount(v.amount), null]
      : [null, v.state === "blank" ? t.payments.blank : v.state === "error" ? t.payments.error : t.payments.tooLarge];
  const rows: ExportRow[] = plan.items.map((item) => {
    const [excl, exclWhy] = figure(item.exclVat);
    const [incl, inclWhy] = figure(item.inclVat);
    const [invoiced, invoicedWhy] = item.invoice ? figure(item.invoice.amount) : [null, null];
    const why = [exclWhy, inclWhy, item.invoice ? invoicedWhy : null].find((w) => w !== null) ?? null;
    return plain([
      text(item.label || t.payments.heldBack),
      text(item.kind === "milestone" ? t.payments.kindMilestone : t.payments.kindChange),
      excl,
      incl,
      item.invoice?.date ? day(item.invoice.date) : null,
      item.invoice?.number ? text(item.invoice.number) : null,
      invoiced,
      text(t.payments.status[paymentStatus(item)]),
      why === null ? null : text(why),
    ]);
  });
  const total = (label: string, v: SheetValue | null | undefined): ExportRow | null => {
    if (!v) return null;
    const [cell, why] = figure(v);
    return { cells: [text(label), null, cell, null, null, null, null, null, why === null ? null : text(why)], look: "strong" };
  };
  const totals = [
    total(t.payments.agreed, plan.total),
    total(t.payments.invoiced, plan.invoiced.state === "blank" ? { state: "amount", amount: "0" } : plan.invoiced),
    total(t.payments.left, plan.notInvoiced),
    total(t.payments.contract, plan.contract?.amount),
  ].filter((r) => r !== null);
  const against = economic ? economicRows(t, lang, reconcileInvoiced(sheetInvoiced(plan), economic)) : [];
  const notes = [
    ...(plan.moreItems > 0 ? [fill(t.payments.moreItems, { count: plan.moreItems })] : []),
    ...(plan.leftOut ? [t.payments.leftOut] : []),
    ...plan.notes,
    ...(plan.moreNotes > 0 ? [fill(t.payments.moreNotes, { count: plan.moreNotes })] : []),
    ...(plan.unreadable && plan.unreadable.length > 0 ? [fill(t.payments.unreadable, { cells: plan.unreadable.join(", ") })] : []),
    ...(plan.withheld > 0 ? [plan.withheld === 1 ? t.payments.withheldOne : fill(t.payments.withheld, { count: plan.withheld })] : []),
    from,
    ...(plan.also && plan.also.length > 0 ? [fill(t.payments.also, { sheets: plan.also.join(", ") })] : []),
  ];
  return [{ ...base, rows: [...rows, ...totals, ...against], notes }];
}

/** The payment plan's invoiced against e-conomic's, as two rows under its totals: e-conomic's figure with where and
 * when it was read, and the sheet less it with what the page says of it; an empty cell and why where either isn't
 * known, never 0. */
function economicRows(t: DesktopUi, lang: Lang, check: Reconciliation): ExportRow[] {
  const r = t.payments.reconcile;
  const row = (label: string, cell: ExportCell, note: string): ExportRow =>
    plain([text(label), null, cell, null, null, null, null, null, text(note)]);
  const economic = check.economic;
  const said =
    economic.state === "known"
      ? [
          fill(economic.from === "invoices" ? r.exportFromInvoices : r.exportFromCard, { at: stamp(economic.readAt) }),
          ...(economic.from === "card" && economic.newerThanRead ? [fill(r.exportNewer, { at: stamp(economic.newerThanRead) })] : []),
        ].join(" ")
      : r.why[economic.why];
  // e-conomic's figure to the øre, as it is shown and compared.
  const figure = economic.state === "known" ? toOreText(economic.amount) : null;
  const economicCell = figure === null ? null : amount(figure);
  if (check.outcome === "not-compared") {
    const why = check.why.map((w) => r.why[w]);
    return [row(r.exportEconomic, economicCell, said), row(r.exportDifference, null, [r.none, ...why].join(" "))];
  }
  const money = formatMoney(lang, check.difference.replace(/^-/, ""), "DKK");
  const verdict =
    check.outcome === "same"
      ? `${r.same}.`
      : `${fill(check.outcome === "sheet-higher" ? r.sheetHigher : r.economicHigher, { amount: money })} ${
          check.outcome === "sheet-higher" ? r.sheetHigherHint : r.economicHigherHint
        }`;
  return [row(r.exportEconomic, economicCell, said), row(r.exportDifference, amount(check.difference), verdict)];
}

/** What an export says of an edit the figures don't use, and why, as the page says it. */
export function unplacedLine(t: DesktopUi, lang: Lang, u: UnplacedEdit, now: string): string {
  const { edit, why, cannot } = u;
  const said = {
    line: lineName(edit.line),
    amount: formatMoney(lang, edit.amount, "DKK"),
    was: edit.projectName ? `${edit.project} ${edit.projectName}` : t.adjust.unnamed,
    now,
  };
  // Another project's edit with nothing to keep it on says why, and never offers to keep it.
  if (why === "other-project" && cannot) return fill(t.adjust.otherProjectCannot, { ...said, reason: t.adjust.cannot[cannot] });
  return fill(t.adjust[why], said);
}

/** A line as the page names it: its number, then its name. */
const lineName = (line: { readonly number: string | null; readonly name: string }) =>
  line.number ? `${line.number} ${line.name.trim()}` : line.name.trim();

// The Budgetark's own budget (empty where it is blank or not a figure) and, on an edited line, when and why it was
// edited.
function editCells(t: DesktopUi, f: CostFigures, line: CostLine | null): [ExportCell, ExportCell] {
  const own = f.sheetBudget ?? f.budget;
  const edit = line?.edit?.edit;
  const said = edit ? fill(edit.note ? t.adjust.exportEditNote : t.adjust.exportEditCell, { when: stamp(edit.at), note: edit.note }) : null;
  return [own.state === "amount" ? amount(own.amount) : null, said === null ? null : text(said)];
}

// Til underskrift, as the page lists it: each unsigned change by the sheet's own words, its figure in Budget PROJEKT
// (empty with why where the cell isn't an amount, never 0) and its cell, for whoever chases the signatures. Only where
// the sheet names some.
function toSignTables(t: DesktopUi, row: ProjectRow): ExportTable[] {
  const unsigned = row.plan?.unsigned;
  const changes = unsigned?.changes ?? [];
  if (!unsigned || changes.length === 0) return [];
  return [
    {
      sheet: t.project.toSign,
      title: t.project.toSign,
      header: [t.export.change, t.export.budgetProject, t.export.note, t.toFix.cell],
      rows: changes.map((c) =>
        plain([
          text(c.label),
          c.revenue === null ? null : amount(c.revenue),
          c.revenue === null ? text(t.finances.error) : null,
          text(c.cell),
        ]),
      ),
      // Never fewer than none more, as on the page (the reading process counts what it names).
      notes: [moreText(t, changes.length, Math.max(0, unsigned.count - changes.length))].filter((n) => n !== null),
      freezeColumns: 0,
      reads: { lead: [0], quiet: [2, 3], total: { label: t.export.total, columns: [1] } },
    },
  ];
}

/** One project's finances as CSV (see `financesReport`). */
export function financesCsv(t: DesktopUi, lang: Lang, row: ProjectRow, finances: Finances, now: string): string {
  return reportCsv(financesReport(t, lang, row, finances, now), lang);
}

/** Every project's months added up, as a table: Tidslinje's second sheet, and Nøgletal's last. `notes`: what its panel says
 * under it. */
export function portfolioMonthsTable(
  t: DesktopUi,
  lang: Lang,
  months: { readonly finances: Finances; readonly notes: readonly string[] },
  now: string,
): ExportTable {
  return {
    sheet: t.timeline.portfolioMonths,
    title: t.timeline.portfolioMonths,
    header: monthHeader(t),
    rows: monthRows(t, lang, months.finances, now, true),
    notes: months.notes,
    freezeColumns: 0,
    reads: monthReads,
  };
}

/** The timeline as shown: a row per project with its months, then, when there is one, all projects' months added
 * up. `notes` says what isn't on it, as the page does; `months` is the sum and what its panel says under it. */
export function timelineReport(
  t: DesktopUi,
  rows: readonly TimelineRow[],
  notes: readonly string[],
  months: { readonly finances: Finances; readonly notes: readonly string[] } | null,
  lang: Lang,
  now: string,
  /** Each project's phase, last so the columns before stay where they were. */
  phaseOf: PhaseOf = null,
): Report {
  const lines = rows.map((r) =>
    plain([
      text(r.row.number),
      text(r.row.name),
      text(t.status[r.row.status]),
      text(monthAt(r.from)),
      text(monthAt(r.to)),
      count(r.columns),
      count(r.recorded.size),
      text(r.lastRecorded === null ? t.timeline.nothingYet : monthAt(r.lastRecorded)),
      text(underWay(r, now) ? t.export.yes : t.export.no),
      r.moreMonths > 0 ? text(fill(r.moreMonths === 1 ? t.timeline.moreMonthsOne : t.timeline.moreMonths, { count: r.moreMonths })) : null,
      ...(phaseOf ? [text(phaseOf(r.row.number))] : []),
    ]),
  );
  const timeline: ExportTable = {
    sheet: t.app.timeline,
    title: null,
    header: [
      t.columns.number,
      t.columns.name,
      t.columns.status,
      t.export.firstMonth,
      t.export.lastMonth,
      t.export.monthColumns,
      t.export.monthsWithFigures,
      t.export.lastWithFigures,
      fill(t.export.underWayIn, { month: formatMonth(lang, now) }),
      t.export.note,
      ...(phaseOf ? [t.phases.column] : []),
    ],
    rows: lines,
    notes,
    freezeColumns: 2,
    reads: { lead: [1], quiet: [0, 9] },
  };
  return {
    heading: [],
    tables: months === null ? [timeline] : [timeline, portfolioMonthsTable(t, lang, months, now)],
  };
}

/** What there is to fix in the Budgetarks: a row per thing, with its project, file and cell, as Til rettelse shows
 * them; then what the page says under them. */
export function toFixReport(t: DesktopUi, sheets: readonly SheetFixes[], notes: readonly string[]): Report {
  const rows = sheets.flatMap(({ row, fixes, more }) => {
    const project = [text(row.number), text(row.name), text(row.plan?.file ?? "")];
    const left = moreText(t, fixes.length, more);
    return [
      ...fixes.map((fix) => plain([...project, text(fix.text), fix.cell === null ? null : text(fix.cell)])),
      ...(left === null ? [] : [plain([...project, text(left), null])]),
    ];
  });
  return {
    heading: [],
    tables: [
      {
        sheet: t.app.toFix,
        title: null,
        header: [t.columns.number, t.columns.name, t.project.file, t.toFix.what, t.toFix.cell],
        rows,
        notes,
        freezeColumns: 2,
        reads: { lead: [1], quiet: [0, 2] },
      },
    ],
  };
}

/** Tillæg as shown: a row per change order, in the page's order, with its project, its words and cell, its amount (empty
 * with why where the sheet has none, never 0), marked unsigned or not marked, invoiced in words and its Indt. til dato, and its date
 * (the sheet has none); then what the page says under them. */
export function changeOrdersReport(t: DesktopUi, lang: Lang, entries: readonly Entry[], notes: readonly string[]): Report {
  const rows = entries.map((e) =>
    plain([
      text(e.row.number),
      text(e.row.name),
      text(e.order.label),
      text(e.order.cell),
      e.order.amount.state === "amount" ? amount(e.order.amount.amount) : null,
      e.order.amount.state === "amount" ? null : text(t.changeOrders.amountWhy[e.order.amount.state]),
      text(signedText(t, e)),
      text(invoicedText(t, lang, e)),
      e.order.toDate.state === "amount" ? amount(e.order.toDate.amount) : null,
      text(t.changeOrders.noDate),
    ]),
  );
  return {
    heading: [],
    tables: [
      {
        sheet: t.app.changeOrders,
        title: null,
        header: [
          t.columns.number,
          t.columns.name,
          t.changeOrders.change,
          t.toFix.cell,
          t.changeOrders.amount,
          t.export.note,
          t.changeOrders.signed,
          t.changeOrders.invoiced,
          t.changeOrders.invoicedToDate,
          t.changeOrders.date,
        ],
        rows,
        notes,
        freezeColumns: 2,
        reads: { lead: [2], quiet: [0, 3, 5, 9], total: { label: t.export.total, columns: [4, 8] } },
      },
    ],
  };
}

/** The office's own change orders as shown (Aftalesedler, module 4): what each brings in, costs and leaves, where it stands,
 * and whether a signed one is in the budget yet. `only` is the tab they are narrowed to. */
export function changeOrderRecordsReport(
  t: DesktopUi,
  orders: readonly {
    readonly project: string | null;
    readonly name: string;
    readonly number: string;
    readonly description: string;
    readonly revenue: string;
    readonly cost: string;
    readonly margin: string;
    readonly status: string;
    readonly inBudget: string;
  }[],
  only: string | null,
): Report {
  const c = t.changeOrderRecords.columns;
  return {
    name: t.app.changeOrders,
    heading: only === null ? [] : [only],
    tables: [
      {
        sheet: t.app.changeOrders,
        title: null,
        header: [t.columns.number, t.columns.name, c.order, t.changeOrders.change, c.revenue, c.cost, c.margin, c.status, t.export.note],
        rows: orders.map((o) =>
          plain([
            o.project === null ? null : text(o.project),
            text(o.name),
            text(o.number),
            text(o.description),
            amount(o.revenue),
            amount(o.cost),
            amount(o.margin),
            text(o.status),
            text(o.inBudget),
          ]),
        ),
        notes: [],
        freezeColumns: 2,
        reads: { lead: [2], quiet: [0, 8], total: { label: t.export.total, columns: [4, 5, 6] } },
      },
    ],
  };
}

// ── Betalingsplaner (module 5c) ───────────────────────────────────────────────────────────────────────────────────────

/** A project's payment plan as it is on the page: what it invoices, its VAT and days net, and each instalment with its
 * phase, date, share of the contract, amount excl. and incl. VAT as invoiced, change order and invoice; then the totals.
 * `contract` is the contract sum excl. VAT ("" where it isn't known); `orders`, the change orders' numbers by ID. */
export function paymentPlanReport(
  t: DesktopUi,
  lang: Lang,
  plan: ProjectPaymentPlan,
  project: string,
  contract: string | null,
  orders: ReadonlyMap<string, string>,
): Report {
  const p = t.paymentPlans;
  const x = p.export;
  const c = p.editor.columns;
  const figures = paymentPlanFigures(plan);
  const rows = plan.milestones.map((m) => {
    const { vat, total } = milestoneTotals(m.amount, plan.vatPercent);
    const share = m.changeOrder === null && contract !== null ? percentOf(m.amount, contract) : null;
    return plain([
      text(m.name.trim()),
      m.phase === null ? null : text(isPhase(m.phase) ? phaseName(lang, m.phase) : m.phase),
      m.due === null ? null : day(m.due, formatDate(lang, m.due)),
      share === null ? null : percent(share, formatPercent(lang, share, 2)),
      amount(m.amount),
      amount(decimalString(vat)),
      amount(decimalString(total)),
      m.changeOrder === null ? null : text(orders.get(m.changeOrder) ?? p.unknown),
      m.invoice === null ? null : text(m.invoice),
    ]);
  });
  const totals: ExportRow = {
    cells: [
      text(p.editor.total),
      null,
      null,
      null,
      amount(decimalString(figures.planned)),
      amount(decimalString(figures.vat)),
      amount(decimalString(figures.total)),
      null,
      null,
    ],
    look: "strong",
  };
  return {
    heading: [
      project,
      contract === null
        ? `${p.editor.contractSum}: ${p.unknown}`
        : fill(x.contract, { amount: formatMoney(lang, contract, plan.currency) }),
      fill(x.vat, { percent: formatPercent(lang, plan.vatPercent, 2) }),
      fill(x.terms, { days: plan.termsDays }),
      ...(plan.note.trim() === "" ? [] : [fill(x.note, { note: plan.note.trim().replace(/\s*\n\s*/gu, " / ") })]),
    ],
    tables: [
      {
        sheet: x.sheet,
        title: null,
        header: [c.name, c.phase, c.due, c.share, x.exclVat, x.vatAmount, x.inclVat, x.changeOrder, c.invoice],
        rows: [...rows, totals],
        notes: [p.editor.invoiceNote],
        freezeColumns: 1,
        reads: { lead: [0], quiet: [1, 7, 8], bars: [3] },
      },
    ],
  };
}

/** The list of payment plans as the page shows it: each project's contract, planned, invoiced, left to invoice and next
 * instalment, excl. VAT. Amounts "" where they aren't known. */
export function paymentPlansReport(
  t: DesktopUi,
  rows: readonly {
    readonly number: string | null;
    readonly name: string;
    readonly currency: string;
    readonly contract: string | null;
    readonly planned: string;
    readonly invoiced: string;
    readonly toInvoice: string;
    readonly next: string;
  }[],
): Report {
  const p = t.paymentPlans;
  const [first] = rows;
  // Amounts in one currency add up; in two they don't.
  const alike = rows.every((r) => r.currency === first?.currency);
  return {
    name: t.app.paymentPlans,
    heading: [p.exclVat],
    tables: [
      {
        sheet: t.app.paymentPlans,
        title: null,
        header: [
          t.columns.number,
          t.columns.name,
          p.export.currency,
          p.columns.contract,
          p.columns.planned,
          p.columns.invoiced,
          p.toInvoice,
          p.columns.next,
        ],
        rows: rows.map((r) =>
          plain([
            r.number === null ? null : text(r.number),
            text(r.name),
            text(r.currency),
            r.contract === null ? text(p.unknown) : amount(r.contract),
            amount(r.planned),
            amount(r.invoiced),
            amount(r.toInvoice),
            text(r.next),
          ]),
        ),
        notes: [],
        freezeColumns: 2,
        reads: {
          lead: [1],
          quiet: [0, 2, 7],
          ...(alike ? { total: { label: t.export.total, columns: [3, 4, 5, 6] } } : {}),
        },
      },
    ],
  };
}

/** The stade list as the page shows it (module 6): each project's newest month, its completion, work done, invoiced and
 * the difference (invoiced less work done: below 0 under-invoiced), excl. VAT. "" where a figure isn't known. */
export function stadesReport(
  t: DesktopUi,
  lang: Lang,
  rows: readonly {
    readonly number: string | null;
    readonly name: string;
    readonly month: string | null;
    readonly percent: string | null;
    readonly earned: string | null;
    readonly invoiced: string | null;
    readonly difference: string | null;
  }[],
): Report {
  const s = t.stade;
  const or = (v: string | null, cell: (x: string) => ExportCell) => (v === null ? text("") : cell(v));
  return {
    name: t.app.stade,
    heading: [s.note, s.kpiNote],
    tables: [
      {
        sheet: t.app.stade,
        title: null,
        header: [
          t.columns.number,
          t.columns.name,
          s.editor.months.month,
          `${s.columns.stade} %`,
          s.earned,
          s.invoiced,
          s.columns.difference,
        ],
        rows: rows.map((r) =>
          plain([
            r.number === null ? null : text(r.number),
            text(r.name),
            r.month === null ? text(s.noMonths) : text(formatMonth(lang, r.month)),
            or(r.percent, percent),
            or(r.earned, amount),
            or(r.invoiced, amount),
            or(r.difference, amount),
          ]),
        ),
        notes: [],
        freezeColumns: 2,
        reads: { lead: [1], quiet: [0, 2], bars: [3], total: { label: t.export.total, columns: [4, 5, 6] } },
      },
    ],
  };
}

/** A project's stade (module 6): its months, each part's completion, the whole's, work done, invoiced and the difference,
 * then its parts and what each is worth, excl. VAT; ready to be read and edited as a sheet. */
export function stadeReport(
  t: DesktopUi,
  lang: Lang,
  stade: ProjectStade,
  rows: readonly {
    readonly month: string;
    readonly percent: Dec | null;
    readonly earned: Dec;
    readonly invoiced: { readonly amount: Dec } | null;
    readonly billing: { readonly difference: Dec } | null;
  }[],
  heading: string,
): Report {
  const s = t.stade;
  const e = s.editor;
  const fixed = (d: Dec) => d.toDecimalPlaces(2).toFixed();
  return {
    heading: [heading, s.kpiNote],
    tables: [
      {
        sheet: e.months.title,
        title: null,
        header: [
          e.months.month,
          ...stade.parts.map((p) => `${p.name} %`),
          `${e.months.whole} %`,
          e.months.earned,
          e.months.invoiced,
          e.months.difference,
          e.months.noteColumn,
        ],
        rows: stade.months.map((m, i) => {
          const r = rows[i];
          return plain([
            text(formatMonth(lang, m.month)),
            ...stade.parts.map((p) => percent(m.percents[p.id] ?? "0")),
            r?.percent ? percent(fixed(r.percent)) : text(""),
            r ? amount(fixed(r.earned)) : text(""),
            r?.invoiced ? amount(fixed(r.invoiced.amount)) : text(""),
            r?.billing ? amount(fixed(r.billing.difference)) : text(""),
            text(m.note),
          ]);
        }),
        notes: [e.months.note],
        freezeColumns: 1,
        reads: {
          lead: [0],
          quiet: [stade.parts.length + 5],
          bars: Array.from({ length: stade.parts.length + 1 }, (_, i) => i + 1),
        },
      },
      {
        sheet: e.parts.title,
        title: null,
        header: [e.parts.name, e.parts.value],
        rows: stade.parts.map((p) => plain([text(p.name), amount(p.value)])),
        notes: [e.parts.note],
        freezeColumns: 1,
        reads: { lead: [0], total: { label: t.export.total, columns: [1] } },
      },
    ],
  };
}
