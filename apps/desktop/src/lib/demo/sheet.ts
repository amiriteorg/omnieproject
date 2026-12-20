// The demo's sheet view: an invented Budgetark's sheets, made from its plan (./portfolio.ts), as the Rust side's
// `view_workbook` would answer for a workbook that holds them. Nothing is read: the figures are the plan's own.

import type { CostFigures, CostGroup, Plan, SheetValue, ViewCell, WorkbookView } from "../ipc.ts";

const SHEETS = [
  { name: "Budget PROJEKT", hidden: false },
  { name: "Måneder", hidden: false },
  { name: "Opslag", hidden: true },
] as const;

const value = (v: SheetValue): ViewCell => (v.state === "amount" ? { n: v.amount } : v.state === "error" ? { e: "#VALUE!" } : null);
const figures = (f: CostFigures): ViewCell[] => [value(f.budget), value(f.toDate), value(f.left)];

type Shown = { rows: ViewCell[][]; formulas: [number, number, string][] };

/** Where a cost line's "Til dato" stands in Budget PROJEKT as `budget` lays it out (three rows of heading, a row per group with
 * a name, a row per line; "Til dato" in column D), so a demo problem names a cell the viewer shows. Null where no line has
 * the name. */
export function toDateCell(groups: readonly CostGroup[], name: string): string | null {
  let row = 3;
  for (const group of groups) {
    if (group.label !== null) row += 1;
    for (const line of group.lines) {
      row += 1;
      if (line.name === name) return `D${row}`;
    }
  }
  return null;
}

function budget(plan: Plan): Shown {
  const formulas: [number, number, string][] = [];
  const rows: ViewCell[][] = [
    [`${plan.number} ${plan.name}`, null, null, null, null],
    [null, null, null, null, null],
    ["Nr.", "Post", "Budget", "Til dato", "Rest"],
  ];
  for (const group of plan.finances.groups) {
    if (group.label !== null) rows.push([null, group.label, null, null, null]);
    for (const line of group.lines) {
      // Rest is the budget less what is spent, as a Budgetark works it out.
      formulas.push([rows.length, 4, `C${rows.length + 1}-D${rows.length + 1}`]);
      rows.push([line.number, line.name, ...figures(line.figures)]);
    }
  }
  const last = rows.length;
  for (const [c, col] of [
    [2, "C"],
    [3, "D"],
    [4, "E"],
  ] as const)
    formulas.push([last, c, `SUM(${col}4:${col}${last})`]);
  rows.push([null, "Omkostninger i alt", ...figures(plan.finances.total)]);
  return { rows, formulas };
}

function months(plan: Plan): Shown {
  const formulas: [number, number, string][] = [];
  const rows: ViewCell[][] = [["Måned", "Omkostninger", "Indtægter", "Omkostninger i alt", "Indtægter i alt"]];
  for (const m of plan.finances.months) {
    const at = rows.length + 1;
    if (at > 2) formulas.push([at - 1, 3, `D${at - 1}+B${at}`], [at - 1, 4, `E${at - 1}+C${at}`]);
    rows.push([m.label, value(m.figures.cost), value(m.figures.revenue), value(m.running.cost), value(m.running.revenue)]);
  }
  return { rows, formulas };
}

/** The view of the plan's invented workbook: `sheet` is its place in the list, or null for the first shown. */
export function demoView(plan: Plan, sheet: number | null): WorkbookView {
  const index = sheet ?? 0;
  const shown: Shown | null =
    index === 0 ? budget(plan) : index === 1 ? months(plan) : index === 2 ? { rows: [["Opslag"]], formulas: [] } : null;
  return {
    format: "xlsx",
    sheets: SHEETS.map((s) => ({ ...s })),
    sheet:
      shown === null
        ? null
        : {
            index,
            date1904: false,
            rows: shown.rows,
            formulas: shown.formulas,
            formulasLeftOut: false,
            totalRows: shown.rows.length,
            totalColumns: shown.rows[0]?.length ?? 0,
          },
    problem: shown === null ? "unreadable" : null,
  };
}
