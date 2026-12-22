import {
  budgetFigures,
  compareBudgets,
  type Dec,
  decimalString,
  type ProjectBudget,
  parseDecimal,
  storedBudgetFigures,
} from "@omnie/finance";
import { type DesktopUi, fill } from "@omnie/localization";
import type { Book, BookCell, BookRow } from "./export.ts";

// A project budget as an Excel workbook (module 3): one sheet that works as the page does. The revenue and each line's
// cost are filled yellow, as inputs; the cost, DB and DG are formulas Excel works out from them, with the figure Omnie
// worked out cached beside each, so a reader that doesn't calculate shows the right one. A revision is set beside the
// budget it revises, as on the page: that budget's figures, the revision's, and the change, lines added and removed
// included. Only formulas the Rust writer takes are written (omnie_files::xlsx_write::formula): references to this sheet,
// arithmetic, SUM and IF. The file is a copy to read and work in: nothing in it changes the budget kept in Omnie.

/** What A1 holds: an Omnie budget, in this layout. */
export const BUDGET_FILE_MARK = "omnie-budget:1";

// The columns, from 0 (A, hidden: what each row is).
const KEY = 0;
const NUMBER = 1;
const NAME = 2;
const LETTERS = "ABCDEF";
const at = (column: number, row: number): string => `${LETTERS[column]}${row}`;

// The rows at the top, numbered from 1 as Excel numbers them.
const REVENUE_ROW = 6;
const COST_ROW = 7;
const MARGIN_ROW = 8;
const RATIO_ROW = 9;
const HEAD_ROW = 11;

const text = (t: string): BookCell => ({ kind: "text", text: t });
const input = (t: string): BookCell => ({ kind: "text", text: t, input: true });
const formula = (f: string, amount: string | null | undefined): BookCell =>
  amount === null || amount === undefined ? { kind: "formula", formula: f } : { kind: "formula", formula: f, amount };
const cells = (key: string | null, values: Readonly<Record<number, BookCell>>): BookCell[] => {
  const last = Math.max(KEY, ...Object.keys(values).map(Number));
  return Array.from({ length: last + 1 }, (_, i) => (i === KEY ? (key === null ? null : text(key)) : (values[i] ?? null)));
};

export interface BudgetFile {
  /** The heading: the project and the budget's step ("048 Lyngby Hovedgade 22: Revision 1"). */
  readonly title: string;
  /** What it is made from, as the page says it. */
  readonly madeFrom: string;
  /** The budget's step, and the step of the one it revises, as column headings. */
  readonly stage: string;
  readonly beforeStage: string | null;
  readonly budget: ProjectBudget;
  /** The budget a revision revises, to be set beside it; null for an original. */
  readonly before: ProjectBudget | null;
  /** When it was made, said in the note at the top, as the page says it. */
  readonly when: string;
}

/** The budget as a workbook. */
export function budgetBook(t: DesktopUi, file: BudgetFile): Book {
  const e = t.budgets.editor;
  const f = t.budgets.file;
  const { budget, before } = file;
  // A revision has the budget it revises in D, itself in E and the change in F; an original itself in D.
  const BEFORE = before ? 3 : -1;
  const NOW = before ? 4 : 3;
  const CHANGE = before ? 5 : -1;
  const now = storedBudgetFigures(budgetFigures(budget));
  const was = before ? storedBudgetFigures(budgetFigures(before)) : null;
  const compared = before ? compareBudgets(before, budget) : null;
  const change = (d: Dec | null | undefined): string | undefined => (d === null || d === undefined ? undefined : decimalString(d));

  const removed = compared ? compared.lines.filter((l) => l.after === null) : [];
  const firstLine = HEAD_ROW + 1;
  // The lines, those removed, and an empty last row the sums reach, so a row added above it in Excel is counted.
  const endRow = firstLine + budget.lines.length + removed.length;
  const totalRow = endRow + 1;
  const sumOf = (column: number) => `SUM(${at(column, firstLine)}:${at(column, endRow)})`;
  /** A row's figure in each column: before, now, and the change (now − before). */
  const three = (row: number, mine: (column: number) => BookCell, changeAmount: string | undefined): Record<number, BookCell> => ({
    ...(before ? { [BEFORE]: mine(BEFORE) } : {}),
    [NOW]: mine(NOW),
    ...(before ? { [CHANGE]: formula(`${at(NOW, row)}-${at(BEFORE, row)}`, changeAmount) } : {}),
  });

  const rows: BookRow[] = [];
  const add = (look: BookRow["look"], row: BookCell[]) => rows.push({ cells: row, look });
  add("title", cells(BUDGET_FILE_MARK, { [NUMBER]: text(file.title) }));
  add("note", cells(`currency:${budget.currency}`, { [NUMBER]: text(fill(f.note, { when: file.when })) }));
  add("note", cells(`basis:${budget.basis.kind}:${budget.basis.id}:${budget.basis.version}`, { [NUMBER]: text(file.madeFrom) }));
  add("plain", []);
  add(
    "header",
    cells(`stage:${budget.stage}`, {
      ...(before ? { [BEFORE]: text(file.beforeStage ?? "") } : {}),
      [NOW]: text(file.stage),
      ...(before ? { [CHANGE]: text(e.change) } : {}),
    }),
  );
  add(
    "plain",
    cells("revenue", {
      [NAME]: text(e.revenue),
      ...three(
        REVENUE_ROW,
        (column) =>
          column === NOW ? { kind: "amount", amount: budget.revenue, input: true } : { kind: "amount", amount: before?.revenue ?? "0" },
        change(compared?.revenue.change),
      ),
    }),
  );
  add(
    "plain",
    cells("cost", {
      [NAME]: text(e.cost),
      ...three(COST_ROW, (column) => formula(at(column, totalRow), column === NOW ? now.cost : was?.cost), change(compared?.cost.change)),
    }),
  );
  add(
    "plain",
    cells("margin", {
      [NAME]: text(e.margin),
      ...three(
        MARGIN_ROW,
        (column) => formula(`${at(column, REVENUE_ROW)}-${at(column, COST_ROW)}`, column === NOW ? now.margin : was?.margin),
        change(compared?.margin.change),
      ),
    }),
  );
  add(
    "strong",
    cells("ratio", {
      [NAME]: text(f.ratio),
      ...(before
        ? {
            [BEFORE]: formula(dg(BEFORE), was?.ratio),
            [CHANGE]: formula(
              `IF(${at(BEFORE, RATIO_ROW)}="","",IF(${at(NOW, RATIO_ROW)}="","",${at(NOW, RATIO_ROW)}-${at(BEFORE, RATIO_ROW)}))`,
              // The change between the two DGs cached, so it agrees with them to the last digit.
              now.ratio === null || was?.ratio === null || was?.ratio === undefined
                ? undefined
                : decimalString(parseDecimal(now.ratio).minus(parseDecimal(was.ratio))),
            ),
          }
        : {}),
      [NOW]: formula(dg(NOW), now.ratio),
    }),
  );
  add("plain", []);
  add(
    "header",
    cells("head", {
      [NUMBER]: text(e.number),
      [NAME]: text(e.name),
      ...(before ? { [BEFORE]: text(file.beforeStage ?? e.before) } : {}),
      // A revision's lines are headed by the two steps, as the figures above them are.
      [NOW]: text(before ? file.stage : e.lineCost),
      ...(before ? { [CHANGE]: text(e.change) } : {}),
    }),
  );
  const changes = new Map((compared?.lines ?? []).map((l) => [l.number, l]));
  budget.lines.forEach((l, i) => {
    const row = firstLine + i;
    const was = changes.get(l.number);
    add(
      "plain",
      cells("line", {
        [NUMBER]: input(l.number),
        [NAME]: input(l.name),
        ...three(
          row,
          (column) =>
            column === NOW
              ? { kind: "amount", amount: l.cost, input: true }
              : was?.before
                ? { kind: "amount", amount: decimalString(was.before) }
                : null,
          change(was?.change),
        ),
      }),
    );
  });
  removed.forEach((l, i) => {
    const row = firstLine + budget.lines.length + i;
    add(
      "plain",
      cells("removed", {
        [NUMBER]: text(l.number),
        [NAME]: text(fill(f.removed, { name: l.name })),
        [BEFORE]: l.before ? { kind: "amount", amount: decimalString(l.before) } : null,
        [CHANGE]: formula(`0-${at(BEFORE, row)}`, change(l.change)),
      }),
    );
  });
  add("plain", cells("end", {}));
  add(
    "strong",
    cells("total", {
      [NAME]: text(e.total),
      ...three(totalRow, (column) => formula(sumOf(column), column === NOW ? now.cost : was?.cost), change(compared?.cost.change)),
    }),
  );
  add("plain", []);
  add("section", cells("reason", { [NUMBER]: text(budget.stage === "revision" ? e.reason : e.note) }));
  add("plain", cells("reason-text", { [NUMBER]: text(budget.reason) }));

  return {
    sheets: [
      { name: f.sheet, rows, freezeRows: HEAD_ROW, freezeColumns: 0, hiddenColumns: [KEY], reads: { lead: [NAME], quiet: [NUMBER] } },
    ],
  };

  function dg(column: number): string {
    const revenue = at(column, REVENUE_ROW);
    return `IF(${revenue}>0,${at(column, MARGIN_ROW)}/${revenue}*100,"")`;
  }
}
