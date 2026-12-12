import {
  BudgetarkLayoutError,
  type BudgetarkProject,
  findBudgetark,
  type ImportException,
  type LayoutProblem,
  parseBudgetark,
  type Sheet,
  type SheetAttempt,
  type Workbook,
} from "@omnie/budgetark";

// The demo's data: Budgetark sheets, synthetic by default or the organization's own workbooks when the
// demo is pointed at them. Workbooks are read into memory and never written anywhere.

export interface SourceSheet {
  readonly file: string; // a display name, never a path
  readonly sheet: Sheet;
  // What finding the sheet in its workbook had to say (findBudgetark), kept when the sheet is read again.
  readonly notes?: readonly ImportException[];
  readonly sheets?: readonly SheetAttempt[];
}

export interface LoadedProject {
  readonly file: string;
  readonly project: BudgetarkProject;
}

export interface ReportedFile {
  readonly file: string;
  readonly projectNumber: string | null;
  // Why the file wasn't used, if it wasn't: not a Budgetark, unreadable, a project number seen before, or
  // an error-level import exception.
  readonly skipped: "not-budgetark" | "unreadable" | "duplicate" | "import-errors" | "empty" | null;
  readonly exceptions: readonly ImportException[];
  // The sheet used, and for a file that isn't a Budgetark, why the sheet that came closest isn't one.
  readonly sheet: string | null;
  readonly problem: LayoutProblem | null;
  readonly sheets: readonly SheetAttempt[];
}

export interface Loaded {
  readonly projects: readonly LoadedProject[];
  readonly report: readonly ReportedFile[];
}

const toMonths = (ym: string) => {
  const [y = 0, m = 1] = ym.split("-").map(Number);
  return y * 12 + m - 1;
};

// A sheet whose month headers carry no year gets the year that puts its first month closest to its
// neighbours' (by project number) first months. The parser reports that the year was inferred.
export function inferStartYear(target: BudgetarkProject, known: readonly BudgetarkProject[]): number | undefined {
  const first = target.months[0];
  if (!first) return undefined;
  const index = first.index;
  const n = Number(target.number);
  const near = known
    .filter((p) => p.months[0]?.month)
    .sort((a, b) => Math.abs(Number(a.number) - n) - Math.abs(Number(b.number) - n))
    .slice(0, 2);
  if (near.length === 0) return undefined;
  const mean = near.reduce((s, p) => s + toMonths(p.months[0]?.month ?? "0-01"), 0) / near.length;
  const around = Math.floor(mean / 12);
  let best: number | undefined;
  for (const y of [around - 1, around, around + 1]) {
    if (best === undefined || Math.abs(y * 12 + index - mean) < Math.abs(best * 12 + index - mean)) best = y;
  }
  return best;
}

export const titleOf = (file: string) => file.replace(/\.xls[xm]?$/i, "");

// A sheet without a contract, budget or actuals, such as the blank template for new projects.
export const isEmpty = (p: BudgetarkProject) =>
  [p.contract, p.revenueTotal, p.costTotal].every((l) => [l.sold, l.project, l.revised, l.toDate].every((a) => a === null || a === "0"));

// Parses a sheet, with the notes from finding it in its workbook first.
export function parseSource(s: SourceSheet, startYear?: number): BudgetarkProject {
  const p = parseBudgetark(s.sheet, { fallbackTitle: titleOf(s.file), ...(startYear === undefined ? {} : { startYear }) });
  return s.notes?.length ? { ...p, exceptions: [...s.notes, ...p.exceptions] } : p;
}

export function loadSheets(sheets: readonly SourceSheet[]): Loaded {
  const report: ReportedFile[] = [];
  const parsed: LoadedProject[] = [];
  for (const s of sheets) {
    try {
      parsed.push({ file: s.file, project: parseSource(s) });
    } catch (err) {
      if (!(err instanceof BudgetarkLayoutError)) throw err;
      report.push({
        file: s.file,
        projectNumber: null,
        skipped: "not-budgetark",
        exceptions: [],
        sheet: null,
        problem: err.problem,
        sheets: s.sheets ?? [],
      });
    }
  }
  const known = parsed.map((p) => p.project).filter((p) => p.months.every((m) => m.month !== null));
  const resolved = parsed.map((p) => {
    if (!p.project.exceptions.some((e) => e.code === "missing-year")) return p;
    const year = inferStartYear(p.project, known);
    const source = sheets.find((s) => s.file === p.file);
    return year === undefined || !source ? p : { file: p.file, project: parseSource(source, year) };
  });

  const seen = new Set<string>();
  const projects: LoadedProject[] = [];
  for (const p of resolved.sort((a, b) => Number(a.project.number) - Number(b.project.number))) {
    // A sheet with an error-level exception (a broken figure cell, months that can't be dated) would give
    // wrong figures, so the project stays out until the sheet is fixed; the report says why.
    const broken = p.project.exceptions.some((e) => e.severity === "error");
    const empty = !broken && isEmpty(p.project);
    const duplicate = !broken && !empty && seen.has(p.project.number);
    if (!broken && !empty) seen.add(p.project.number);
    const skipped = broken ? ("import-errors" as const) : empty ? ("empty" as const) : duplicate ? ("duplicate" as const) : null;
    report.push({
      file: p.file,
      projectNumber: p.project.number,
      skipped,
      exceptions: p.project.exceptions,
      sheet: p.project.sheet,
      problem: null,
      sheets: sheets.find((s) => s.file === p.file)?.sheets ?? [],
    });
    if (!skipped) projects.push(p);
  }
  return { projects, report: report.sort((a, b) => a.file.localeCompare(b.file)) };
}

export type OpenWorkbook = (bytes: Uint8Array) => Promise<Workbook>;

// Opens a workbook and finds its Budgetark sheet. Null with the attempts when no sheet is one, and an
// unreadable file (broken, or beyond the reader's limits) is "unreadable", not an error.
export async function sourceOf(
  file: string,
  bytes: Uint8Array,
  open: OpenWorkbook,
): Promise<{ source: SourceSheet } | { skipped: "unreadable" | "not-budgetark"; report: ReportedFile }> {
  let workbook: Workbook;
  try {
    workbook = await open(bytes);
  } catch {
    // Whatever went wrong inside the archive, the file is reported and the others still load.
    return {
      skipped: "unreadable",
      report: { file, projectNumber: null, skipped: "unreadable", exceptions: [], sheet: null, problem: null, sheets: [] },
    };
  }
  const found = await findBudgetark(workbook, { fallbackTitle: titleOf(file) });
  if (!found.found) {
    const skipped = found.limited || found.sheets.every((s) => s.unreadable) ? "unreadable" : "not-budgetark";
    return {
      skipped,
      report: { file, projectNumber: null, skipped, exceptions: [], sheet: null, problem: found.problem, sheets: found.sheets },
    };
  }
  return { source: { file, sheet: found.sheet, notes: found.notes, sheets: found.sheets } };
}

// Reads .xlsx files given as bytes; a file that can't be read is reported, not fatal.
export async function loadWorkbooks(
  files: readonly { readonly file: string; readonly bytes: Uint8Array }[],
  open: OpenWorkbook,
): Promise<Loaded> {
  const sheets: SourceSheet[] = [];
  const unusable: ReportedFile[] = [];
  for (const f of files) {
    const r = await sourceOf(f.file, f.bytes, open);
    if ("source" in r) sheets.push(r.source);
    else unusable.push(r.report);
  }
  const loaded = loadSheets(sheets);
  return { projects: loaded.projects, report: [...loaded.report, ...unusable].sort((a, b) => a.file.localeCompare(b.file)) };
}
