import { excelAmount } from "./number.ts";
import { type CellValue, cellRef, type Sheet } from "./xlsx.ts";

// Reads one project's "Budgetark" (the Forside sheet), the budget workbook Danish balcony contractors keep
// per project (docs/discovery/pilot-sample-workbooks.md). The layout is found by its header texts, not by
// fixed positions. Values are the cached results Excel saved; formulas are never evaluated. Every figure
// keeps its cell, and anything that doesn't add up, can't be read or needs a decision is reported as an
// import exception with that cell, never silently fixed (plan §4.4, FIN-011).
//
// Free-text remarks below the totals are not read: they can hold personal data and nothing here needs them.

export type Amount = string; // an exact decimal string, rounded to 2 places

export interface Line {
  readonly label: string;
  readonly cell: string; // where the label is, e.g. "B24"
  readonly sold: Amount | null; // Budget SALG
  readonly project: Amount | null; // Budget PROJEKT
  readonly adjustment: Amount | null; // Budget reg.
  readonly revised: Amount | null; // Revideret projekt
  readonly toDate: Amount | null; // Indt./udg. til dato
  readonly beforeStart: Amount | null; // Før opstart
  readonly months: readonly (Amount | null)[]; // one per entry in BudgetarkProject.months
}

export interface Month {
  readonly label: string; // the header as the sheet writes it; a date cell as YYYY-MM-DD
  readonly index: number; // 0–11
  readonly month: string | null; // "YYYY-MM", or null while the year is unknown
  readonly cell: string;
}

export type ChangeKind = "tillaeg" | "tilvalg" | "aftaleseddel" | "other";

export interface RevenueChange extends Line {
  readonly kind: ChangeKind;
  // False when the sheet itself says the change isn't signed yet.
  readonly signed: boolean;
}

export type GroupKey = { readonly kind: "sheet"; readonly label: string } | { readonly kind: "other-external" | "labour" | "other" };

export interface Category extends Line {
  readonly number: string | null; // the cost line's number in the sheet; e-conomic's cost type numbers can differ
  readonly name: string;
  readonly group: GroupKey;
  readonly labour: boolean;
}

export type ExceptionCode =
  | "missing-year"
  | "year-inferred"
  | "no-sold-baseline"
  | "partial-sales"
  | "month-header"
  | "month-order"
  | "unsigned-change"
  | "extra-revenue-total"
  | "ambiguous-revenue-total"
  | "error-cells"
  | "total-mismatch"
  | "group-unmatched"
  | "to-date-mismatch"
  | "value-in-unlabelled-month"
  | "unknown-row"
  | "merged-lines"
  | "uncoded-line"
  | "title-from-file-name"
  | "header-variant"
  | "column-missing"
  | "sheet-chosen"
  | "sheet-hidden"
  | "several-budgetark"
  | "layout";

export interface ImportException {
  readonly code: ExceptionCode;
  readonly severity: "info" | "warning" | "error";
  readonly cell?: string;
  readonly params: Readonly<Record<string, string>>;
}

// The figure columns, found by their headers.
export type ColumnRole = "sold" | "project" | "adjustment" | "revised" | "toDate" | "beforeStart";

// Where the importer found everything, so a person can check it against the sheet before it is used.
export interface Layout {
  readonly headerRow: number; // 1-based, as Excel numbers rows
  readonly labelColumn: string; // "B"
  readonly columns: readonly { readonly role: ColumnRole; readonly cell: string; readonly header: string; readonly variant: boolean }[];
  readonly missing: readonly ColumnRole[];
  // Month columns in order; an unlabelled ("mdr") column has no month.
  readonly months: readonly { readonly cell: string; readonly header: string; readonly month: string | null }[];
  // Columns after the month run with another header: notes, not read.
  readonly ignored: readonly { readonly cell: string; readonly header: string }[];
}

// A total the sheet states, against the sum of the lines it covers.
export interface TotalCheck {
  readonly what: string; // "revenue", "costs" or a group's label
  readonly field: "project" | "revised" | "toDate";
  readonly cell: string;
  readonly parts: number;
  readonly sum: Amount;
  readonly total: Amount;
  readonly ok: boolean;
}

export interface Checks {
  readonly totals: readonly TotalCheck[];
  // Per line: before start plus the months must give the to-date amount.
  readonly months: { readonly lines: number; readonly mismatched: number };
}

export interface BudgetarkProject {
  readonly sheet: string;
  readonly number: string;
  readonly name: string;
  readonly description: string;
  readonly months: readonly Month[];
  readonly contract: Line;
  readonly changes: readonly RevenueChange[];
  readonly revenueTotal: Line;
  /** The other rows read as Indtægter i alt, in the sheet's order: one above the total (extra-revenue-total) or among
   * the costs (ambiguous-revenue-total). Left out where there is none. */
  readonly revenueTotalsAlso?: readonly Line[];
  readonly categories: readonly Category[];
  readonly groupTotals: readonly { readonly label: string; readonly line: Line }[];
  readonly hours: Line | null;
  readonly rate: Line | null;
  readonly costTotal: Line;
  readonly exceptions: readonly ImportException[];
  // Budget SALG holds a whole sales calculation: a contract value and costs.
  readonly hasSales: boolean;
  readonly layout: Layout;
  readonly checks: Checks;
}

// Why a sheet isn't read as a Budgetark, in the order a reader gets through one: the further it got, the
// more likely the sheet is a Budgetark with something wrong rather than another kind of sheet.
export type LayoutProblem =
  | { readonly code: "no-header"; readonly params: Record<string, never> }
  | { readonly code: "missing-columns"; readonly params: { readonly missing: string; readonly row: string } }
  | { readonly code: "no-title"; readonly params: { readonly cell: string } }
  | { readonly code: "missing-rows"; readonly params: { readonly missing: string } };

export const LAYOUT_PROGRESS: Record<LayoutProblem["code"], number> = {
  "no-header": 0,
  "missing-columns": 1,
  "no-title": 2,
  "missing-rows": 3,
};

export class BudgetarkLayoutError extends Error {
  readonly problem: LayoutProblem;
  constructor(problem: LayoutProblem) {
    super(`not a Budgetark: ${problem.code}`);
    this.name = "BudgetarkLayoutError";
    this.problem = problem;
  }
}

// Each column's header as the template writes it, and the names other versions of the sheet use. Headers
// compare by their letters and digits only, so case, spacing and punctuation don't matter ("Budget reg" is
// "Budget reg."). A name other than the template's is reported, so a person can check the column.
export const COLUMNS: Record<ColumnRole, { readonly header: string; readonly variants: readonly string[]; readonly required: boolean }> = {
  sold: { header: "Budget SALG", variants: ["Salgsbudget"], required: false },
  project: { header: "Budget PROJEKT", variants: ["Projektbudget"], required: true },
  adjustment: { header: "Budget reg.", variants: ["Budget regulering", "Regulering"], required: false },
  revised: { header: "Revideret projekt", variants: ["Revideret budget", "Revideret"], required: false },
  toDate: { header: "Indt./udg. til dato", variants: ["Indtægter/udgifter til dato", "Til dato"], required: true },
  beforeStart: { header: "Før opstart", variants: [], required: false },
};
const ROLES = Object.keys(COLUMNS) as ColumnRole[];

export const headerKey = (s: string): string =>
  s
    .toLowerCase()
    .replace(/æ/g, "ae")
    .replace(/ø/g, "oe")
    .replace(/å/g, "aa")
    .normalize("NFKD")
    .replace(/[^a-z0-9]/g, "");

// Danish and English month names and their abbreviations.
const MONTH_NAMES: Readonly<Record<string, number>> = Object.fromEntries(
  [
    ["januar", "january", "jan"],
    ["februar", "february", "feb"],
    ["marts", "march", "mar"],
    ["april", "apr"],
    ["maj", "may"],
    ["juni", "june", "jun"],
    ["juli", "july", "jul"],
    ["august", "aug"],
    ["september", "sep", "sept"],
    ["oktober", "october", "okt", "oct"],
    ["november", "nov"],
    ["december", "dec"],
  ].flatMap((names, i) => names.map((n) => [n, i])),
);

type HeaderCell =
  | { readonly kind: "month"; readonly index: number; readonly year: number | null; readonly label: string }
  | { readonly kind: "unlabelled"; readonly label: string }
  | { readonly kind: "blank" }
  | { readonly kind: "other"; readonly label: string };

// "November 2026 (foreløbig)" is "November 2026": a last note in round brackets with a letter in it and no other
// bracket, after the space before it. The label is already collapsed, so that space is one " " at most.
const withoutNote = (label: string): string => /^(.*?) ?\([^()]*\p{Alphabetic}[^()]*\)$/u.exec(label)?.[1] ?? label;

const fullYear = (y: string) => (y.length === 2 ? 2000 + Number(y) : Number(y));
const inYears = (y: number) => y >= 1990 && y <= 2100;

// A month header: "januar", "januar 2026", "jan. 26", "Jan-26", "2026-01", "01/2026", a date written as text,
// or a date cell (Excel stores a date as a day number). Anything else is not a month. A note in brackets after the
// month, with a letter in it ("November 2026 (foreløbig)"), is the sheet's own remark: the month is read without it
// and the label keeps it. A year in brackets is no note.
export function readMonthHeader(v: CellValue | undefined, date1904 = false): HeaderCell {
  if (!v) return { kind: "blank" };
  if (v.kind === "number") {
    const serial = Number(v.text);
    // Day numbers from 1954 to 2119: a number that size in a month header is a date, not a figure.
    if (Number.isFinite(serial) && serial >= 20000 && serial <= 80000) {
      const days = Math.floor(serial) - (date1904 ? 24107 : 25569);
      const d = new Date(days * 86_400_000);
      return { kind: "month", index: d.getUTCMonth(), year: d.getUTCFullYear(), label: d.toISOString().slice(0, 10) };
    }
    return { kind: "other", label: v.text };
  }
  if (v.kind !== "string") return { kind: "other", label: v.kind === "boolean" ? String(v.value) : v.text };
  const label = v.text.replace(/\s+/g, " ").trim();
  if (label === "") return { kind: "blank" };
  if (label.toLowerCase() === "mdr") return { kind: "unlabelled", label };
  const head = withoutNote(label);
  const named = /^([a-zæøå]+)\.?(?:[\s\-/.']+'?(\d{2}|\d{4}))?$/i.exec(head);
  if (named) {
    const index = MONTH_NAMES[(named[1] ?? "").toLowerCase()];
    const year = named[2] ? fullYear(named[2]) : null;
    if (index !== undefined && (year === null || inYears(year))) return { kind: "month", index, year, label };
    return { kind: "other", label };
  }
  // 2026-01, 2026/01, 2026-01-31; 01-2026, 1/2026, 01.2026; 31-01-2026, 31.01.2026.
  const ym = /^(\d{4})[-/.](\d{1,2})(?:[-/.]\d{1,2})?$/.exec(head);
  const my = /^(?:\d{1,2}[-/.])?(\d{1,2})[-/.](\d{4})$/.exec(head);
  const [year, month] = ym ? [Number(ym[1]), Number(ym[2])] : my ? [Number(my[2]), Number(my[1])] : [0, 0];
  if (month >= 1 && month <= 12 && inYears(year)) return { kind: "month", index: month - 1, year, label };
  return { kind: "other", label };
}

function text(v: CellValue | undefined): string {
  if (!v) return "";
  if (v.kind === "boolean") return v.value ? "TRUE" : "FALSE";
  return v.text;
}

export interface ParseOptions {
  // The first month's year when no month header says it; the importer infers it from neighbouring
  // projects and reports that it did.
  readonly startYear?: number;
  // "751 - Name", usually the file name: used, and reported, when the title cell has no project number.
  readonly fallbackTitle?: string;
}

interface MonthHeader {
  readonly label: string;
  readonly index: number | null; // 0–11, or null for an unlabelled ("mdr") column
  readonly year: number | null;
  readonly col: number;
  readonly cell: string;
}

const colLetters = (c: number) => cellRef(0, c).replace(/\d+$/, "");

// Years follow the calendar: a month that isn't later than the previous one starts the next year.
function assignYears(headers: readonly MonthHeader[], startYear: number | undefined): (number | null)[] {
  const labelled = headers.filter((h) => h.index !== null);
  const years: (number | null)[] = labelled.map((h) => h.year);
  let anchor = years.findIndex((y) => y !== null);
  if (anchor < 0) {
    if (startYear === undefined || labelled.length === 0) return labelled.map(() => null);
    years[0] = startYear;
    anchor = 0;
  }
  for (let i = anchor + 1; i < labelled.length; i++) {
    const wrapped = (labelled[i]?.index ?? 0) <= (labelled[i - 1]?.index ?? 0);
    years[i] ??= (years[i - 1] ?? 0) + (wrapped ? 1 : 0);
  }
  for (let i = anchor - 1; i >= 0; i--) {
    const wrapped = (labelled[i + 1]?.index ?? 0) <= (labelled[i]?.index ?? 0);
    years[i] ??= (years[i + 1] ?? 0) - (wrapped ? 1 : 0);
  }
  return years;
}

/** A row only the cost section has, which no change order is named: the Eksterne omkostninger heading, and the hours and
 * their rate. Where one comes after Indtægter i alt, the costs have started. A cost line, in-house labour or a group's
 * total isn't one: a change order may be numbered, be akkord work, or be a "Tillæg total" (the second review of #57). */
function isCostMarker(key: string): boolean {
  return key === "eksterne omkostninger" || key === "antal timer" || key === "timesats";
}

/** The words that mark a change order unsigned (FIN-007), in any case, each where a word starts ("Strandvej underskrevet" and
 * "Rikke godkendt" are not): the sheet's own ("ikke underskrevet", "SKAL VÆRE UNDERSKREVET") and the other ways a sheet says
 * it isn't signed yet. Without one, a change isn't read as unsigned. The Rust port's `UNSIGNED_MARKS` is the same list. */
export const UNSIGNED_MARKS = [
  "ikke underskre",
  "ikke-underskre",
  "ej underskre",
  "skal være underskrevet",
  "skal underskrives",
  "afventer underskrift",
  "mangler underskrift",
] as const;
/** Marks that say so only as the change's status: at the end of its label or of its brackets ("Tillæg 4 (ikke godkendt)"),
 * never where they name the work ("Udskiftning af ikke godkendt vindue", "tidl. ikke godkendt, nu underskrevet"). */
export const UNSIGNED_STATUS_MARKS = ["ikke godkendt"] as const;
// A letter before a mark makes it part of another word; the same letters as the Rust port's `is_word_letter`.
const LETTERS = "a-zæøåäöüé";
const UNSIGNED_MARK = new RegExp(
  `(?<![${LETTERS}])(?:${UNSIGNED_MARKS.join("|")}|(?:${UNSIGNED_STATUS_MARKS.join("|")})(?=[\\s.!]*(?:[)\\]]|$)))`,
  "i",
);

/** Whether a change order's label marks it unsigned: `UNSIGNED_MARKS` where a word starts, `UNSIGNED_STATUS_MARKS` as its
 * status. Hyphens other than "-" are read as "-" and a soft hyphen as nothing, so "ikke‑underskrevet" is one. */
export const isUnsignedLabel = (label: string): boolean => UNSIGNED_MARK.test(label.replace(/[\u2010\u2011]/g, "-").replace(/\u00ad/g, ""));

export function parseBudgetark(sheet: Sheet, options: ParseOptions = {}): BudgetarkProject {
  const rows = sheet.rows;
  const exceptions: ImportException[] = [];
  const at = (r: number, c: number) => rows[r]?.[c];

  // The header row is the first with Budget PROJEKT's header; the label column is just left of the figures.
  const projectKeys = [COLUMNS.project.header, ...COLUMNS.project.variants].map(headerKey);
  let headerRow = -1;
  let projectCol = -1;
  for (let r = 0; r < Math.min(rows.length, 30) && headerRow < 0; r++) {
    const c = Array.from(rows[r] ?? [], (v) => headerKey(text(v))).findIndex((k) => projectKeys.includes(k));
    if (c >= 0) {
      headerRow = r;
      projectCol = c;
    }
  }
  if (headerRow < 0) throw new BudgetarkLayoutError({ code: "no-header", params: {} });
  const header = rows[headerRow] ?? [];
  // Array.from, not map: a row read from a file has holes where cells are empty.
  const keys = Array.from(header, (v) => headerKey(text(v)));
  const date1904 = sheet.date1904 === true;
  const heads = Array.from(header, (v) => readMonthHeader(v, date1904));
  // Figure columns come before the months. A notes column further right may carry a name like "Regulering",
  // and taking it for a figure column would move the month run past every month.
  const firstMonth = heads.findIndex((h, c) => c > projectCol && (h.kind === "month" || h.kind === "unlabelled"));
  const figureLimit = firstMonth < 0 ? header.length : firstMonth;
  const columnOf = (name: string) => keys.findIndex((k, c) => c < figureLimit && k === headerKey(name));
  const found: { role: ColumnRole; col: number; cell: string; header: string; variant: boolean }[] = [];
  for (const role of ROLES) {
    const { header: name, variants } = COLUMNS[role];
    let col = columnOf(name);
    let variant = false;
    for (const v of variants) {
      if (col >= 0) break;
      col = columnOf(v);
      variant = col >= 0;
    }
    if (col >= 0) found.push({ role, col, cell: cellRef(headerRow, col), header: text(header[col]).trim(), variant });
  }
  const missing = ROLES.filter((role) => !found.some((f) => f.role === role));
  const missingRequired = missing.filter((role) => COLUMNS[role].required);
  if (missingRequired.length > 0) {
    throw new BudgetarkLayoutError({
      code: "missing-columns",
      params: { missing: missingRequired.map((role) => COLUMNS[role].header).join(", "), row: String(headerRow + 1) },
    });
  }
  const cols = Object.fromEntries(ROLES.map((role) => [role, found.find((f) => f.role === role)?.col ?? -1])) as Record<ColumnRole, number>;
  const figureColumns = found.map((f) => f.col);
  const labelCol = Math.min(...figureColumns) - 1;
  if (labelCol < 0 || headerRow < 1)
    throw new BudgetarkLayoutError({ code: "no-title", params: { cell: cellRef(Math.max(headerRow - 1, 0), Math.max(labelCol, 0)) } });
  for (const f of found) {
    if (f.variant)
      exceptions.push({
        code: "header-variant",
        severity: "info",
        cell: f.cell,
        params: { header: COLUMNS[f.role].header, found: f.header },
      });
  }
  const noRegulation = missing.includes("adjustment") && missing.includes("revised");
  for (const role of missing) {
    exceptions.push({
      code: "column-missing",
      severity: noRegulation && (role === "adjustment" || role === "revised") ? "warning" : "info",
      cell: cellRef(headerRow, labelCol),
      params: { header: COLUMNS[role].header },
    });
  }

  // The month run starts right of the figure columns and ends at the last month or "mdr" column; a column
  // after it with another header is a note.
  const runStart = Math.max(...figureColumns) + 1;
  let lastMonthColumn = runStart - 1;
  for (let c = runStart; c < header.length; c++) {
    const k = heads[c]?.kind;
    if (k === "month" || k === "unlabelled") lastMonthColumn = c;
  }
  const monthHeaders: MonthHeader[] = [];
  const ignored: { cell: string; header: string }[] = [];
  for (let c = runStart; c < header.length; c++) {
    const h = heads[c] ?? { kind: "blank" as const };
    if (h.kind === "blank") continue;
    if (h.kind === "other") {
      // Inside the month run, a header that isn't a month would drop that month's figures.
      if (c < lastMonthColumn)
        exceptions.push({ code: "month-header", severity: "error", cell: cellRef(headerRow, c), params: { label: h.label } });
      else ignored.push({ cell: cellRef(headerRow, c), header: h.label });
      continue;
    }
    monthHeaders.push({
      label: h.label,
      index: h.kind === "month" ? h.index : null,
      year: h.kind === "month" ? h.year : null,
      col: c,
      cell: cellRef(headerRow, c),
    });
  }
  const labelled = monthHeaders.filter((h) => h.index !== null);
  const yearless = labelled.length > 0 && labelled.every((h) => h.year === null);
  const years = assignYears(monthHeaders, options.startYear);
  const months: Month[] = labelled.map((h, i) => {
    const y = years[i];
    return {
      label: h.label,
      index: h.index ?? 0,
      cell: h.cell,
      month: y === null || y === undefined || h.index === null ? null : `${y}-${String(h.index + 1).padStart(2, "0")}`,
    };
  });

  // Months run forward, each once. One out of place (a copied header, a wrong year) would put figures in
  // another month, so the sheet can't be used until it is fixed. A header without a year that isn't later
  // than the one before it is read as next year's, which is right only from December to January: anywhere
  // else ("Maj, April", "April, April") it is a header out of place, not a new year.
  // The risky guess is a wrap into a header that doesn't state its year. A header that states it
  // ("November", "Februar 2026") makes the pair a gap, before or after the first year given, and the plain
  // order check covers it.
  for (let i = 1; i < months.length; i++) {
    const before = months[i - 1];
    const here = months[i];
    const a = labelled[i - 1];
    const b = labelled[i];
    const guessed = b?.year === null;
    const wraps = (b?.index ?? 0) <= (a?.index ?? 0);
    const newYear = a?.index === 11 && b?.index === 0;
    if (before?.month && here?.month && (here.month <= before.month || (guessed && wraps && !newYear))) {
      exceptions.push({
        code: "month-order",
        severity: "error",
        cell: here.cell,
        params: { label: here.label, month: here.month, previous: before.label, previousMonth: before.month, previousCell: before.cell },
      });
    }
  }

  // Cells in a figure column that hold no number: Excel errors such as #REF!, or text such as a number
  // typed as text. An empty cell is 0, as in the sheet's own sums; these are not, and are reported.
  const badCells = new Map<number, string[]>(); // row → cells
  const amount = (r: number, c: number, strict = true): Amount | null => {
    const v = at(r, c);
    if (!v) return null;
    // A dash is how a sheet writes nothing; in a column not yet used for a month, text is a note.
    const blank = v.kind === "string" && /^[\s\-–—]*$/.test(v.text);
    const bad = v.kind === "error" || v.kind === "boolean" || (strict && v.kind === "string" && !blank);
    if (bad || (v.kind === "number" && excelAmount(v.text) === null)) {
      badCells.set(r, [...(badCells.get(r) ?? []), cellRef(r, c)]);
      return null;
    }
    if (v.kind !== "number") return null;
    return excelAmount(v.text);
  };

  const line = (r: number): Line => {
    for (const h of monthHeaders.filter((h) => h.index === null)) {
      const a = amount(r, h.col, false);
      if (a !== null && a !== "0") {
        exceptions.push({ code: "value-in-unlabelled-month", severity: "warning", cell: cellRef(r, h.col), params: { label: h.label } });
      }
    }
    return {
      label: text(at(r, labelCol)).trim(),
      cell: cellRef(r, labelCol),
      sold: amount(r, cols.sold),
      project: amount(r, cols.project),
      adjustment: amount(r, cols.adjustment),
      revised: amount(r, cols.revised),
      toDate: amount(r, cols.toDate),
      beforeStart: amount(r, cols.beforeStart),
      months: labelled.map((h) => amount(r, h.col)),
    };
  };
  const hasValues = (l: Line) =>
    [l.sold, l.project, l.adjustment, l.revised, l.toDate, l.beforeStart, ...l.months].some((a) => a !== null && a !== "0");

  // Title "701 - Name", "Sags nr. 735 Name" or "Sagsnr. 717 - Name", in the label column above the header.
  const title = text(at(headerRow - 1, labelCol)).trim();
  // "812+812.1 - Name": the first number is the project's; the rest stays out of the name.
  const TITLE = /^(?:sags\s*nr\.?\s*)?(\d{1,6})(?:[+.]\d+)*\s*-?\s*(.*)$/i;
  let titleMatch = TITLE.exec(title);
  if (!titleMatch && options.fallbackTitle) {
    titleMatch = TITLE.exec(options.fallbackTitle.trim());
    if (titleMatch)
      exceptions.push({ code: "title-from-file-name", severity: "warning", cell: cellRef(headerRow - 1, labelCol), params: {} });
  }
  if (!titleMatch) throw new BudgetarkLayoutError({ code: "no-title", params: { cell: cellRef(headerRow - 1, labelCol) } });
  const number = titleMatch[1] ?? "";
  const name = (titleMatch[2] ?? "").trim();
  const description = text(at(headerRow, labelCol)).trim();

  let contract: Line | null = null;
  let revenueTotal: Line | null = null;
  const revenueTotalsAlso: Line[] = [];
  let costTotal: Line | null = null;
  let hours: Line | null = null;
  let rate: Line | null = null;
  const changes: RevenueChange[] = [];
  const categories: Category[] = [];
  const groupTotals: { label: string; line: Line }[] = [];
  let pendingGroup: Category[] = [];
  let section: "before" | "revenue" | "costs" | "after" = "before";
  let afterExternalTotal = false;
  // Indtægter i alt is the last row of the revenue section whose label starts so: an earlier one ("Indtægter i alt
  // ekskl. tillæg") is no total, nor a change order, and is said as a problem. Taking the first lost the change orders
  // under it, and the lines added up without them. Once one is found, the look stops at a marker only the costs have
  // (isCostMarker): a memo row "Indtægter i alt inkl. moms" past it is never the total. As it can't be told from one
  // either, each such row before Omkostninger i alt is said as a problem, and what the lines add up to is unknown (the
  // reviews of #57).
  let revenueTotalRow: number | null = null;
  const ambiguousTotals = new Set<number>();
  let stopped = false;
  for (let r = headerRow + 1, inRevenue = false; r < rows.length; r++) {
    const label = text(at(r, labelCol)).replace(/\s+/g, " ").trim();
    const key = label.toLowerCase();
    if (!key) continue;
    if (key.startsWith("bemærkninger") || key.startsWith("omkostninger i alt")) break;
    if (!inRevenue) inRevenue = key === "indtægter";
    else if (key.startsWith("indtægter i alt")) {
      if (stopped) ambiguousTotals.add(r);
      else revenueTotalRow = r;
    } else if (revenueTotalRow !== null && isCostMarker(key)) stopped = true;
  }

  for (let r = headerRow + 1; r < rows.length && section !== "after"; r++) {
    const label = text(at(r, labelCol)).replace(/\s+/g, " ").trim();
    const key = label.toLowerCase();
    if (!label) continue;
    if (key.startsWith("bemærkninger")) break;

    if (section === "before") {
      if (key === "indtægter") section = "revenue";
      continue;
    }
    if (section === "revenue") {
      const l = line(r);
      if (key.startsWith("indtægter i alt") && r !== revenueTotalRow) {
        exceptions.push({ code: "extra-revenue-total", severity: "error", cell: l.cell, params: { label } });
        revenueTotalsAlso.push(l);
      } else if (key.startsWith("indtægter i alt")) {
        revenueTotal = l;
        section = "costs";
      } else if (key.startsWith("entreprisesum")) contract = l;
      else if (hasValues(l)) {
        const kind: ChangeKind = /^aftal+e\s*seddel/i.test(label)
          ? "aftaleseddel"
          : /^(tillæg|allonge)/i.test(label)
            ? /tilvalg/i.test(label)
              ? "tilvalg"
              : "tillaeg"
            : "other";
        const signed = !isUnsignedLabel(label);
        if (!signed) exceptions.push({ code: "unsigned-change", severity: "warning", cell: l.cell, params: { label } });
        changes.push({ ...l, kind, signed });
      }
      continue;
    }
    // Costs.
    const l = line(r);
    if (ambiguousTotals.has(r)) {
      exceptions.push({ code: "ambiguous-revenue-total", severity: "error", cell: l.cell, params: { label } });
      revenueTotalsAlso.push(l);
    }
    if (key.startsWith("omkostninger i alt")) {
      costTotal = l;
      section = "after";
    } else if (/total:?$/i.test(label)) {
      const groupLabel = label.replace(/\s*total:?$/i, "").trim();
      groupTotals.push({ label: groupLabel, line: l });
      // The sheet doesn't say which lines a TOTAL covers (that is in its formula), and some lines sit
      // between groups. The group is the longest run of lines right above it that adds up to the total in
      // every column; lines above that run stand alone. No run that adds up means no group, and the
      // total check below reports it.
      const fields = ["project", "adjustment", "revised", "toDate"] as const;
      let size = 0;
      for (let k = pendingGroup.length; k > 0 && size === 0; k--) {
        const run = pendingGroup.slice(-k);
        if (fields.every((f) => closeEnough(sumAmounts(run.map((c) => c[f])), l[f] ?? "0", k))) size = k;
      }
      const alone = pendingGroup.slice(0, pendingGroup.length - size);
      categories.push(
        ...alone,
        ...pendingGroup.slice(alone.length).map((c): Category => ({ ...c, group: { kind: "sheet", label: groupLabel } })),
      );
      pendingGroup = [];
    } else if (key === "eksterne omkostninger") {
      if (hasValues(l)) {
        groupTotals.push({ label, line: l });
        categories.push(...pendingGroup);
        pendingGroup = [];
        afterExternalTotal = true;
      }
    } else if (key === "antal timer") hours = l;
    else if (key === "timesats") rate = l;
    // In-house installation, paid by the hour (Timeløn) or by piece (Akkord). It has no cost number.
    else if (/timeløn|akkord|^montage\b/i.test(label))
      categories.push({ ...l, number: null, name: label, group: { kind: "labour" }, labour: true });
    else {
      const m = /^(\d{1,4})\s*-\s*(.+?):?$/.exec(label);
      if (m) {
        const c: Category = {
          ...l,
          number: m[1] ?? null,
          name: (m[2] ?? "").trim(),
          group: afterExternalTotal ? { kind: "other" } : { kind: "other-external" },
          labour: false,
        };
        if (afterExternalTotal) categories.push(c);
        else pendingGroup.push(c);
      } else if (hasValues(l)) {
        // A cost line without a number, such as a buffer: a budget line that no source cost type feeds.
        const c: Category = {
          ...l,
          number: null,
          name: label.replace(/:$/, ""),
          group: afterExternalTotal ? { kind: "other" } : { kind: "other-external" },
          labour: false,
        };
        if (afterExternalTotal) categories.push(c);
        else pendingGroup.push(c);
        exceptions.push({ code: "uncoded-line", severity: "warning", cell: l.cell, params: { label } });
      }
    }
  }
  categories.push(...pendingGroup);
  const merged = mergeDuplicates(categories, exceptions);
  categories.length = 0;
  categories.push(...merged);
  const missingRows = [
    ...(contract ? [] : ["Entreprisesum"]),
    ...(revenueTotal ? [] : ["Indtægter i alt"]),
    ...(costTotal ? [] : ["Omkostninger i alt"]),
  ];
  if (!contract || !revenueTotal || !costTotal) {
    throw new BudgetarkLayoutError({ code: "missing-rows", params: { missing: missingRows.join(", ") } });
  }

  // Month headers without a year matter only if a month column holds an amount. A new case's sheet still
  // has the template's placeholder month ("januar") and nothing in it: no months yet, nothing to date.
  const monthData = [contract, ...changes, ...categories].some((l) => l.months.some((v) => v !== null && v !== "0"));
  if (yearless && monthData) {
    const first = labelled[0];
    exceptions.push(
      options.startYear === undefined
        ? { code: "missing-year", severity: "error", ...(first ? { cell: first.cell } : {}), params: {} }
        : {
            code: "year-inferred",
            severity: "warning",
            ...(first ? { cell: first.cell } : {}),
            params: { year: String(options.startYear) },
          },
    );
  }
  const noMonths = yearless && !monthData;
  const strip = <L extends Line>(l: L): L => (noMonths ? { ...l, months: [] } : l);

  // The hourly rate row is derived (cost ÷ hours) and not used, so its #DIV/0! cells are only noted. Anywhere
  // else a bad cell would make a figure wrong, so the sheet can't be used until it is fixed.
  for (const [r, cells] of badCells) {
    const rateRow = text(at(r, labelCol)).trim().toLowerCase() === "timesats";
    exceptions.push({
      code: "error-cells",
      severity: rateRow ? "info" : "error",
      cell: cellRef(r, labelCol),
      params: { cells: cells.join(", "), count: String(cells.length), label: text(at(r, labelCol)).trim() },
    });
  }
  // A sales calculation is a contract value and costs in Budget SALG. Half of one isn't: the approved budget
  // stands in, and the import says which half is there.
  const filled = (a: Amount | null) => a !== null && a !== "0";
  const salesRevenue = filled(contract.sold);
  const salesCost = categories.some((c) => filled(c.sold));
  const hasSales = salesRevenue && salesCost;
  if (!hasSales) {
    exceptions.push(
      salesRevenue || salesCost || changes.some((c) => filled(c.sold))
        ? {
            code: "partial-sales",
            severity: "warning",
            ...(cols.sold >= 0 ? { cell: cellRef(headerRow, cols.sold) } : {}),
            params: { missing: salesRevenue ? "costs" : "contract" },
          }
        : { code: "no-sold-baseline", severity: "warning", ...(cols.sold >= 0 ? { cell: cellRef(headerRow, cols.sold) } : {}), params: {} },
    );
  }

  // Totals must add up: a mismatch means a formula or a typed-over cell the sheet doesn't show. Without a
  // Revideret projekt column the budget's own totals are checked instead.
  const totals: TotalCheck[] = [];
  const budgetField = cols.revised >= 0 ? ("revised" as const) : ("project" as const);
  const check = (parts: readonly Line[], total: Line, field: TotalCheck["field"], what: string) => {
    const sum = sumAmounts(parts.map((p) => p[field]));
    const expected = total[field] ?? "0";
    const ok = closeEnough(sum, expected, parts.length);
    totals.push({ what, field, cell: total.cell, parts: parts.length, sum, total: expected, ok });
    if (!ok) {
      // A group TOTAL with no run of lines above it that adds up: its lines count on their own (see above).
      exceptions.push(
        parts.length === 0
          ? { code: "group-unmatched", severity: "warning", cell: total.cell, params: { what, field, total: expected } }
          : { code: "total-mismatch", severity: "warning", cell: total.cell, params: { what, field, sum, total: expected } },
      );
    }
  };
  check([contract, ...changes], revenueTotal, budgetField, "revenue");
  check([contract, ...changes], revenueTotal, "toDate", "revenue");
  check(categories, costTotal, budgetField, "costs");
  check(categories, costTotal, "toDate", "costs");
  for (const g of groupTotals) {
    const members = categories.filter((c) =>
      g.label.toLowerCase() === "eksterne omkostninger"
        ? !c.labour && c.group.kind !== "other"
        : c.group.kind === "sheet" && c.group.label === g.label,
    );
    check(members, g.line, budgetField, g.label);
  }
  const monthLines = [contract, ...changes, ...categories];
  let mismatched = 0;
  for (const l of monthLines) {
    const sum = sumAmounts([l.beforeStart, ...l.months]);
    if (!closeEnough(sum, l.toDate ?? "0", l.months.length + 1)) {
      mismatched++;
      exceptions.push({
        code: "to-date-mismatch",
        severity: "warning",
        cell: l.cell,
        params: { label: l.label, sum, total: l.toDate ?? "0" },
      });
    }
  }

  return {
    sheet: sheet.name,
    number,
    name,
    description,
    months: noMonths ? [] : months,
    contract: strip(contract),
    changes: changes.map(strip),
    revenueTotal: strip(revenueTotal),
    ...(revenueTotalsAlso.length > 0 ? { revenueTotalsAlso: revenueTotalsAlso.map(strip) } : {}),
    categories: categories.map(strip),
    groupTotals: groupTotals.map((g) => ({ label: g.label, line: strip(g.line) })),
    hours: hours ? strip(hours) : null,
    rate: rate ? strip(rate) : null,
    costTotal: strip(costTotal),
    exceptions,
    hasSales,
    layout: {
      headerRow: headerRow + 1,
      labelColumn: colLetters(labelCol),
      columns: found.map(({ role, cell, header, variant }) => ({ role, cell, header, variant })),
      missing,
      months: noMonths
        ? []
        : monthHeaders.map((h) => {
            const i = labelled.indexOf(h);
            return { cell: h.cell, header: h.label, month: i >= 0 ? (months[i]?.month ?? null) : null };
          }),
      ignored,
    },
    checks: { totals, months: { lines: monthLines.length, mismatched } },
  };
}

// What identifies a category: its number, in-house labour, or the label of a line without a number.
export function categoryKey(c: Pick<Category, "number" | "labour" | "name">): string {
  return c.number ?? (c.labour ? "labour" : `x:${c.name.toLowerCase()}`);
}

// Two lines feeding the same cost type (the same number, or two in-house labour lines) can't be told apart
// in the source's actuals, so they become one category, and the import says which cells it joined.
function mergeDuplicates(categories: readonly Category[], exceptions: ImportException[]): Category[] {
  const out: Category[] = [];
  const byKey = new Map<string, Category[]>();
  for (const c of categories) {
    const key = categoryKey(c);
    const group = byKey.get(key);
    if (group) group.push(c);
    else {
      const fresh = [c];
      byKey.set(key, fresh);
      out.push(c);
    }
  }
  return out.map((c) => {
    const group = byKey.get(categoryKey(c)) ?? [c];
    if (group.length === 1) return c;
    const sumOf = (pick: (l: Category) => Amount | null) => (group.every((l) => pick(l) === null) ? null : sumAmounts(group.map(pick)));
    exceptions.push({
      code: "merged-lines",
      severity: "warning",
      cell: c.cell,
      params: { label: group.map((l) => l.label).join(" + "), cells: group.map((l) => l.cell).join(", ") },
    });
    return {
      ...c,
      label: group.map((l) => l.label).join(" + "),
      name: group.map((l) => l.name).join(" + "),
      sold: sumOf((l) => l.sold),
      project: sumOf((l) => l.project),
      adjustment: sumOf((l) => l.adjustment),
      revised: sumOf((l) => l.revised),
      toDate: sumOf((l) => l.toDate),
      beforeStart: sumOf((l) => l.beforeStart),
      months: c.months.map((_, i) => sumOf((l) => l.months[i] ?? null)),
    };
  });
}

// Exact sums of 2-place decimal strings, in integer øre.
function toCents(a: string): bigint {
  const negative = a.startsWith("-");
  const [int = "0", frac = ""] = (negative ? a.slice(1) : a).split(".");
  const cents = BigInt(int) * 100n + BigInt(`${frac}00`.slice(0, 2));
  return negative ? -cents : cents;
}

function fromCents(c: bigint): string {
  const negative = c < 0n;
  const abs = negative ? -c : c;
  const int = abs / 100n;
  const frac = (abs % 100n).toString().padStart(2, "0").replace(/0+$/, "");
  const body = frac ? `${int}.${frac}` : `${int}`;
  return negative ? `-${body}` : body;
}

export function sumAmounts(values: readonly (Amount | null)[]): Amount {
  return fromCents(values.reduce<bigint>((s, v) => s + (v === null ? 0n : toCents(v)), 0n));
}

// Each cell was rounded to øre on its own, so a sum may differ from the sheet's own total by half an øre per
// part. Anything beyond that is a real difference.
function closeEnough(a: Amount, b: Amount, parts: number): boolean {
  const diff = toCents(a) - toCents(b);
  const limit = BigInt(Math.ceil(parts / 2) + 1);
  return diff <= limit && diff >= -limit;
}
