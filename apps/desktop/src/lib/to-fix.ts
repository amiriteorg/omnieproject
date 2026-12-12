import { type DesktopUi, fill, type Lang } from "@omnie/localization";
import type { ProjectRow } from "./ipc.ts";
import { problemText } from "./problems.ts";

// Til rettelse: what each Budgetark holds that Omnie couldn't read or add up, in the sheet's own words, for the
// person who fixes the sheet. From the Plans only; like a project page's problems, never sent to an AI model.

/** One thing to fix: what it is, and the cell when the sheet has one ("F42"). */
export interface Fix {
  /** In words, the cell named after it: as the page shows it. */
  readonly shown: string;
  /** In words, without the cell: for a file, which has the cell in a column of its own. */
  readonly text: string;
  readonly cell: string | null;
}

export interface SheetFixes {
  readonly row: ProjectRow;
  readonly fixes: readonly Fix[];
  /** More problems than the Plan carries. */
  readonly more: number;
}

/** What a project's Budgetark has to fix: its problems, then figures in a month column without a month, which the
 * import only warns about, but which no month counts, so the months add up short. Nothing without a Budgetark. */
export function fixesOf(t: DesktopUi, lang: Lang, row: ProjectRow): Fix[] {
  const plan = row.plan;
  if (!plan) return [];
  const fixes: Fix[] = plan.problems.map((p) => ({ shown: problemText(lang, p), text: problemText(lang, p, false), cell: p.cell }));
  if (plan.finances.unlabelledFigures) fixes.push({ shown: t.toFix.unlabelled, text: t.toFix.unlabelled, cell: null });
  return fixes;
}

/** Every Budgetark with something to fix, in the order given (the list's). */
export function sheetsToFix(t: DesktopUi, lang: Lang, rows: readonly ProjectRow[]): SheetFixes[] {
  return rows.flatMap((row) => {
    const fixes = fixesOf(t, lang, row);
    const more = row.plan?.moreProblems ?? 0;
    return fixes.length + more > 0 ? [{ row, fixes, more }] : [];
  });
}

/** What a Plan leaves out, said after what it lists, or on its own when it lists nothing (its problems were too long
 * to carry); null when it leaves nothing out. */
export function moreText(t: DesktopUi, listed: number, more: number): string | null {
  if (more === 0) return null;
  if (listed === 0) return more === 1 ? t.toFix.onlyOne : fill(t.toFix.only, { count: more });
  return more === 1 ? t.project.moreProblemsOne : fill(t.project.moreProblems, { count: more });
}

/** How many things there are to fix, those past what a Plan carries too. */
export function countFixes(sheets: readonly SheetFixes[]): number {
  return sheets.reduce((n, s) => n + s.fixes.length + s.more, 0);
}
