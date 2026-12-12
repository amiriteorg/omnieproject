import {
  BudgetarkLayoutError,
  type BudgetarkProject,
  type ImportException,
  LAYOUT_PROGRESS,
  type LayoutProblem,
  type ParseOptions,
  parseBudgetark,
} from "./parse.ts";
import { type Sheet, type Workbook, XlsxError, XlsxLimitError } from "./xlsx.ts";

// Finds the Budgetark in a workbook. A workbook often has other sheets as well (an invoicing schedule, a
// copy, notes), and the Budgetark isn't always the first one. Every worksheet is tried, visible ones first;
// the first that reads as a Budgetark is used, and the import says which one when there was a choice.

export interface SheetAttempt {
  readonly name: string;
  readonly hidden: boolean;
  readonly used: boolean;
  // Why the sheet isn't read as a Budgetark; null for one that is.
  readonly problem: LayoutProblem | null;
  // The sheet couldn't be read at all (beyond the reader's limits, or broken).
  readonly unreadable: boolean;
}

export type FoundBudgetark =
  | {
      readonly found: true;
      readonly sheet: Sheet;
      readonly project: BudgetarkProject;
      // What choosing the sheet needs to say: which sheet was used, and whether others looked like one too.
      readonly notes: readonly ImportException[];
      readonly sheets: readonly SheetAttempt[];
    }
  | {
      readonly found: false;
      readonly problem: LayoutProblem | null;
      readonly sheets: readonly SheetAttempt[];
      // The workbook went past the reader's limits before a Budgetark was found: too large to read, which may
      // be why none was found.
      readonly limited: boolean;
    };

const MAX_TRIED = 20;

export async function findBudgetark(workbook: Workbook, options: ParseOptions = {}): Promise<FoundBudgetark> {
  const order = workbook.sheets
    .map((s, index) => ({ ...s, index }))
    .sort((a, b) => Number(a.hidden) - Number(b.hidden) || a.index - b.index)
    .slice(0, MAX_TRIED);
  const attempts = new Map<number, SheetAttempt>();
  let chosen: { index: number; sheet: Sheet; project: BudgetarkProject } | null = null;
  const alsoBudgetark: string[] = [];
  let limited = false;
  for (const s of order) {
    let sheet: Sheet;
    try {
      sheet = await workbook.read(s.index);
    } catch (err) {
      if (!(err instanceof XlsxError)) throw err;
      attempts.set(s.index, { name: s.name, hidden: s.hidden, used: false, problem: null, unreadable: true });
      // Past the workbook's limits nothing more can be read: stop, rather than inflate the rest to refuse it.
      if (err instanceof XlsxLimitError) {
        limited = true;
        break;
      }
      continue;
    }
    try {
      const project = parseBudgetark(sheet, options);
      if (chosen) alsoBudgetark.push(s.name);
      else chosen = { index: s.index, sheet, project };
      attempts.set(s.index, { name: s.name, hidden: s.hidden, used: chosen.index === s.index, problem: null, unreadable: false });
    } catch (err) {
      if (!(err instanceof BudgetarkLayoutError)) throw err;
      attempts.set(s.index, { name: s.name, hidden: s.hidden, used: false, problem: err.problem, unreadable: false });
    }
  }
  const sheets = workbook.sheets.map(
    (s, index) => attempts.get(index) ?? { name: s.name, hidden: s.hidden, used: false, problem: null, unreadable: false },
  );
  if (!chosen) {
    const problems = [...attempts.values()].flatMap((a) => (a.problem ? [a.problem] : []));
    const problem = problems.reduce<LayoutProblem | null>(
      (best, p) => (best === null || LAYOUT_PROGRESS[p.code] > LAYOUT_PROGRESS[best.code] ? p : best),
      null,
    );
    return { found: false, problem, sheets, limited };
  }
  const notes: ImportException[] = [];
  if (workbook.sheets.length > 1) {
    notes.push({
      code: "sheet-chosen",
      severity: "info",
      params: { sheet: chosen.sheet.name, count: String(workbook.sheets.length) },
    });
  }
  if (alsoBudgetark.length > 0) {
    notes.push({ code: "several-budgetark", severity: "warning", params: { sheet: chosen.sheet.name, others: alsoBudgetark.join(", ") } });
  }
  if (chosen.sheet.hidden) notes.push({ code: "sheet-hidden", severity: "warning", params: { sheet: chosen.sheet.name } });
  return {
    found: true,
    sheet: chosen.sheet,
    project: { ...chosen.project, exceptions: [...notes, ...chosen.project.exceptions] },
    notes,
    sheets,
  };
}
