// The demo's sheet view: an invented Budgetark's sheets, made from its plan (./portfolio.ts), as the Rust side's
// `view_workbook` would answer for a workbook that holds them. Nothing is read: the figures are the plan's own.

import type { BudgetSteps, Plan, SheetValue, ViewCell, WorkbookView } from "../ipc.ts";

const SHEETS = [
  { name: "Budget PROJEKT", hidden: false },
  { name: "Måneder", hidden: false },
  { name: "Opslag", hidden: true },
] as const;

const value = (v: SheetValue): ViewCell => (v.state === "amount" ? { n: v.amount } : v.state === "error" ? { e: "#VALUE!" } : null);

type Shown = { rows: ViewCell[][]; formulas: [number, number, string][] };

/** The sheet's columns, as a firm's Budgetark has them: SALG and PROJEKT, what was regulated, and what it comes to. */
const COLUMNS = ["Nr.", "Post", "Budget SALG", "Budget PROJEKT", "Budget reg.", "Revideret projekt", "Til dato", "Rest"] as const;
const LETTERS = ["C", "D", "E", "F", "G", "H"] as const;

/** A line's six figures, and in the revised budget and the rest how the sheet works them out. */
function line(shown: Shown, number: string | null, label: string, steps: BudgetSteps | undefined, revised: SheetValue, toDate: SheetValue) {
  const at = shown.rows.length + 1;
  const units = (v: SheetValue) => (v.state === "amount" ? Number(v.amount) : 0);
  const rest: ViewCell = { n: String(Math.round((units(revised) - units(toDate)) * 100) / 100) };
  shown.formulas.push([at - 1, 5, `D${at}+E${at}`], [at - 1, 7, `F${at}-G${at}`]);
  const step = (v: SheetValue | undefined) => value(v ?? { state: "blank" });
  shown.rows.push([number, label, step(steps?.sold), step(steps?.project), step(steps?.adjustment), value(revised), value(toDate), rest]);
}

/** A row adding up others, column by column. */
function total(shown: Shown, label: string, of: (letter: string) => string, over: readonly number[]) {
  const at = shown.rows.length;
  const add = (c: number) =>
    over.reduce((sum, r) => {
      const cell = shown.rows[r]?.[c];
      return sum + (cell !== null && typeof cell === "object" && "n" in cell ? Number(cell.n) : 0);
    }, 0);
  LETTERS.forEach((letter, i) => {
    shown.formulas.push([at, i + 2, of(letter)]);
  });
  shown.rows.push([null, label, ...LETTERS.map((_, i): ViewCell => ({ n: String(Math.round(add(i + 2) * 100) / 100) }))]);
}

const EMPTY: ViewCell[] = COLUMNS.map(() => null);

function budget(plan: Plan): Shown {
  const f = plan.finances;
  const shown: Shown = { rows: [[`${plan.number} ${plan.name}`, ...EMPTY.slice(1)], [...EMPTY], [...COLUMNS]], formulas: [] };
  const counted: number[] = [];
  for (const l of f.income ?? []) {
    if (l.signed) counted.push(shown.rows.length);
    line(shown, null, l.label, l.steps, l.revised, l.toDate);
  }
  total(shown, "Indtægter i alt", (c) => counted.map((r) => `${c}${r + 1}`).join("+"), counted);
  const revenue = shown.rows.length;
  shown.rows.push([...EMPTY]);
  const first = shown.rows.length;
  const lines: number[] = [];
  for (const group of f.groups) {
    if (group.label !== null) shown.rows.push([null, group.label, ...EMPTY.slice(2)]);
    for (const l of group.lines) {
      lines.push(shown.rows.length);
      line(shown, l.number, l.name, l.steps, l.figures.budget, l.figures.toDate);
    }
  }
  const last = shown.rows.length;
  total(shown, "Omkostninger i alt", (c) => `SUM(${c}${first + 1}:${c}${last})`, lines);
  return withResult(shown, revenue, last + 1);
}

/** Dækningsbidrag under the two totals, by their rows' numbers. */
function withResult(shown: Shown, revenue: number, cost: number): Shown {
  const at = shown.rows.length;
  const n = (row: number, c: number) => {
    const cell = shown.rows[row - 1]?.[c];
    return cell !== null && typeof cell === "object" && "n" in cell ? Number(cell.n) : 0;
  };
  shown.rows.push([
    null,
    "Dækningsbidrag",
    ...LETTERS.map((_, i): ViewCell => ({ n: String(Math.round((n(revenue, i + 2) - n(cost, i + 2)) * 100) / 100) })),
  ]);
  LETTERS.forEach((letter, i) => {
    shown.formulas.push([at, i + 2, `${letter}${revenue}-${letter}${cost}`]);
  });
  return shown;
}

/** The cell of a cost line's "Til dato" as `budget` lays the sheet out, so a demo problem names a cell the viewer shows. Null
 * where no line has the name. */
export function toDateCell(plan: Plan, name: string): string | null {
  const at = budget(plan).rows.findIndex((r) => r[1] === name);
  return at === -1 ? null : `G${at + 1}`;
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
