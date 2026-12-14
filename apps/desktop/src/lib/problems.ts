import { fill, formatAmount, formatMonth, type Lang, shared } from "@omnie/localization";
import type { PlanProblem } from "./ipc.ts";

// A Budgetark's problems in words, for the person who fixes the sheet. Never sent to an AI model: the AI
// context is built field by field and leaves them out.
const MONEY_PARAMS = new Set(["amount", "sum", "total"]);
const MONTH_PARAMS = new Set(["month", "previousMonth"]);
// The column a total was checked in, by its standard name (a sheet may head it otherwise, "Projektbudget"), the same in
// either language: said beside what the total is, so the person checks the right one (the reviews of #46 and #53).
// Only a total's sentence takes it; another reads wrong with it ("… for Altaner, Revideret projekt giver den").
const COLUMNS: Readonly<Record<string, string>> = {
  project: "Budget PROJEKT",
  revised: "Revideret projekt",
  toDate: "Indt./udg. til dato",
};
const TOTALS = new Set(["total-mismatch", "import-total-mismatch", "total-blank"]);

/// A Budgetark problem in words, with the same sentences the web app uses: amounts in kroner, months by name.
/// An unknown code is named rather than hidden. `withCell`: the cell named after it, "(celle F42)", unless the sentence
/// names it already; an export puts the cell in a column of its own.
export function problemText(lang: Lang, problem: PlanProblem, withCell = true): string {
  const u = shared(lang);
  const template = (u.issues as Readonly<Record<string, string>>)[problem.code] ?? fill(u.issues.unknownCode, { code: problem.code });
  const params: Record<string, string> = {};
  for (const [key, value] of Object.entries(problem.params)) {
    params[key] =
      MONEY_PARAMS.has(key) && /^-?\d+(\.\d+)?$/.test(value)
        ? `${formatAmount(lang, value)} ${u.kr}`
        : MONTH_PARAMS.has(key) && /^\d{4}-\d{2}$/.test(value)
          ? formatMonth(lang, value)
          : key === "what" && (value === "revenue" || value === "costs")
            ? u.issueValues[value]
            : value;
  }
  const column = !TOTALS.has(problem.code) || problem.params.field === undefined ? undefined : COLUMNS[problem.params.field];
  if (column && params.what) params.what = `${params.what}, ${column}`;
  const text = fill(template, params);
  // A sentence that names its cell already ("Celler uden et tal …: F42") isn't followed by "(celle F42)" as well;
  // check the rendered sentence so an unrendered param or unknown code still appends the cell.
  const cell = problem.cell;
  const named = cell !== null && text.split(/[\s,;:.()]+/).includes(cell);
  return withCell && cell && !named ? `${text} (${fill(u.issues.cell, { cell })})` : text;
}
