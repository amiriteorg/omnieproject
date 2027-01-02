import type { Lang } from "@omnie/localization";
import type {
  Adjusted,
  BudgetEdit,
  CostFigures,
  CostGroup,
  CostLine,
  Figure,
  FileCode,
  LineRef,
  Portfolio,
  ProjectRow,
  SheetValue,
  Status,
  Totals,
  UnplacedEdit,
} from "./ipc.ts";
import { decimal } from "./portfolio-months.ts";
import { scaled } from "./sort.ts";

// Budget edits made in Omnie (budget_edits.rs), applied to what the page shows. A line's revised budget is the edit in
// place of the Budgetark's own figure; its block's and the sheet's totals, the project's cost budget, what is left of
// it and its status follow by the same difference, so every figure built on them (Hvor ender vi?, Bemanding's Penge pr.
// uge, the list's totals, an export) uses the edit, and none disagrees. The Budgetark's own figures are kept beside
// them, so every edited figure can say so and show the sheet's. Exact: BigInt over 10⁻¹² units, as everywhere else;
// sums past 18 whole digits are "too large", as plans.rs makes them. Worked out here, sent nowhere: the AI and MCP see
// the Budgetark's own figures, which Rust holds (the owner's choice: edits stay out of what goes to an AI).

/** The largest sum a figure holds: 18 whole digits, in 10⁻¹² units (as plans.rs refuses beyond). */
const LIMIT = 10n ** 30n;
/** An edit's amount: at most 12 whole digits and two decimals (budget_edits.rs). */
const MAX_WHOLE = 12;
const MAX_DECIMALS = 2;

// ── Reading what a person types ────────────────────────────────────────────────────────────────────────────────────

export type AmountProblem = "empty" | "not-a-number" | "negative" | "decimals" | "too-large";
export type ParsedAmount = { readonly ok: true; readonly amount: string } | { readonly ok: false; readonly problem: AmountProblem };

/** The language's thousands separator and decimal mark, as its amounts are written: "1.234,50" and "1,234.50". */
const MARKS: Readonly<Record<Lang, { readonly group: string; readonly decimal: string }>> = {
  da: { group: ".", decimal: "," },
  en: { group: ",", decimal: "." },
};

/**
 * An amount as a person types it in the language's own way ("1.234,50" in Danish, "1,234.50" in English; spaces as
 * thousands separators too, and "kr." after it) as the exact decimal Rust takes ("1234.5"), or what is wrong with it,
 * in a word the page says in full. Thousands separators must group by three; anything else is not an amount, never
 * a guess: "1.5" in Danish is neither one and a half nor fifteen.
 */
export function parseAmountInput(text: string, lang: Lang): ParsedAmount {
  return parseTypedNumber(text, lang, { whole: MAX_WHOLE, decimals: MAX_DECIMALS, negative: false });
}

/** What a typed number may be: at most `whole` whole digits and `decimals` decimals, and below 0 only if `negative`. */
export interface TypedLimits {
  readonly whole: number;
  readonly decimals: number;
  readonly negative: boolean;
}

/** `parseAmountInput`'s reading, within other limits: a calculation's quantities and unit costs take four decimals,
 * a unit cost may be below 0 (a deduction). */
export function parseTypedNumber(text: string, lang: Lang, limits: TypedLimits): ParsedAmount {
  const { group, decimal: mark } = MARKS[lang];
  let s = text
    .replace(/[\s  ]+/gu, " ")
    .trim()
    .replace(/\s*(kr\.?|dkk)$/iu, "")
    .trim();
  if (s === "") return { ok: false, problem: "empty" };
  let negative = false;
  if (/^[-−]/u.test(s)) {
    negative = true;
    s = s.slice(1).trim();
  }
  const at = s.lastIndexOf(mark);
  const whole = at === -1 ? s : s.slice(0, at);
  const fraction = at === -1 ? "" : s.slice(at + 1);
  if (at !== -1 && !/^\d+$/.test(fraction)) return { ok: false, problem: "not-a-number" };
  let digits: string;
  if (/^\d+$/.test(whole)) {
    digits = whole;
  } else {
    // Grouped by threes with one kind of separator: the language's own, or spaces.
    const sep = whole.includes(group) ? group : " ";
    const parts = whole.split(sep);
    const grouped = parts.length > 1 && /^\d{1,3}$/.test(parts[0] ?? "") && parts.slice(1).every((p) => /^\d{3}$/.test(p));
    if (!grouped) return { ok: false, problem: "not-a-number" };
    digits = parts.join("");
  }
  if (negative && !limits.negative) return { ok: false, problem: "negative" };
  if (fraction.length > limits.decimals) return { ok: false, problem: "decimals" };
  const significant = digits.replace(/^0+(?=\d)/, "");
  if (significant.length > limits.whole) return { ok: false, problem: "too-large" };
  const units = scaled(fraction ? `${significant}.${fraction}` : significant);
  if (units === null) return { ok: false, problem: "not-a-number" };
  return { ok: true, amount: decimal(negative ? -units : units) };
}

/** An exact decimal as the field shows it to be changed: the language's decimal mark, no thousands separators, the
 * øre only where there are some ("1234,5" → "1234,50"). */
export function amountForInput(amount: string, lang: Lang): string {
  const [whole = "0", fraction = ""] = amount.split(".");
  const cents = fraction === "" ? "" : fraction.padEnd(2, "0");
  return cents ? `${whole}${MARKS[lang].decimal}${cents}` : whole;
}

/** A note as budget_edits.rs keeps it: one line, without control characters or the marks that reorder text unseen,
 * trimmed, and at most `max` characters. */
export function noteText(text: string, max: number): string {
  const clean = text
    .replace(/[\p{Cc}\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  return [...clean].slice(0, max).join("").trim();
}

// ── Applying edits ─────────────────────────────────────────────────────────────────────────────────────────────────

/** A cell as units: blank is nothing (0); null where it can't be read. */
function units(value: SheetValue): bigint | null {
  if (value.state === "blank") return 0n;
  if (value.state !== "amount") return null;
  return scaled(value.amount);
}

function value(u: bigint): SheetValue {
  return u >= LIMIT || u <= -LIMIT ? { state: "too-large" } : { state: "amount", amount: decimal(u) };
}

/** `a − b` as plans.rs works it out (CostFigures::new): a blank is nothing, two blanks are blank, an unknown makes it
 * unknown (an error before a size). */
export function minus(a: SheetValue, b: SheetValue): SheetValue {
  if (a.state === "error" || b.state === "error") return { state: "error" };
  if (a.state === "too-large" || b.state === "too-large") return { state: "too-large" };
  if (a.state === "blank" && b.state === "blank") return { state: "blank" };
  const x = units(a);
  const y = units(b);
  if (x === null || y === null) return { state: "error" };
  return value(x - y);
}

/** A sum moved by `delta` for edited lines, which are amounts: a blank sum becomes one, an unknown one stays unknown. */
function shift(sum: SheetValue, delta: bigint): SheetValue {
  if (sum.state === "error" || sum.state === "too-large") return sum;
  const u = units(sum);
  if (u === null) return { state: "error" };
  return value(u + delta);
}

const sameLine = (line: CostLine, ref: LineRef) => line.number === ref.number && line.name === ref.name;

/** Whether the sheet's figure is the one the edit was made against: a blank is none, amounts are compared exactly. */
function sameFigure(sheet: SheetValue, then: string | null): boolean {
  if (sheet.state === "blank") return then === null;
  if (sheet.state !== "amount" || then === null) return false;
  const a = scaled(sheet.amount);
  return a !== null && a === scaled(then);
}

/** The line's identity as an edit names it. */
export function lineRef(line: CostLine): LineRef {
  return { number: line.number, name: line.name };
}

/** The sheet's own budget on a line, as an edit records it: the amount, or null for a blank; undefined where it
 * isn't a figure (a cell holding an error, or too large), which can't be edited. */
export function sheetFigure(line: CostLine): string | null | undefined {
  const own = line.figures.sheetBudget ?? line.figures.budget;
  return own.state === "amount" ? own.amount : own.state === "blank" ? null : undefined;
}

/** Whether the line can be edited: its own figure is one, and no other line of the sheet has its number and name. */
export function editable(groups: readonly CostGroup[], line: CostLine): boolean {
  if (sheetFigure(line) === undefined) return false;
  return groups.flatMap((g) => g.lines).filter((l) => sameLine(l, line)).length === 1;
}

function figure(u: bigint, source: "omnie" | "calculated"): Figure {
  return u >= LIMIT || u <= -LIMIT ? { state: "missing", reason: "overflow" } : { state: "known", amount: decimal(u), source };
}

/** The status as overview.rs works it out, where only what is left of the budget has changed: past it is over budget, unless the job is closed;
 * no longer past it, the next status in its order. */
function statusWith(row: ProjectRow, budgetLeft: Figure): Status {
  const over = !row.economic?.closed && budgetLeft.state === "known" && budgetLeft.amount.startsWith("-");
  if (over) return "over-budget";
  if (row.status !== "over-budget") return row.status;
  // Over budget needs a known cost to date, so e-conomic was read: the rest of overview.rs's order.
  if (row.plan?.needsAttention) return "needs-attention";
  if (!row.economic) return "not-in-economic";
  if (row.economic.closed) return "closed";
  return "on-track";
}

/** One project with its edits applied, its own figures kept beside them; as it was where it has none. */
export function adjustRow(row: ProjectRow, edits: readonly BudgetEdit[]): ProjectRow {
  const plan = row.plan;
  if (!plan) return row;
  const mine = edits.filter((e) => e.project === plan.number);
  if (mine.length === 0) return row;
  const finances = plan.finances;
  const unplaced: UnplacedEdit[] = [];
  // Each line's edit, by group and place.
  const placed = new Map<string, { readonly edit: BudgetEdit; readonly changed: boolean; readonly delta: bigint }>();
  const lines = finances.leftOut ? [] : finances.groups.flatMap((g, gi) => g.lines.map((line, li) => ({ line, at: `${gi}:${li}` })));
  // Lines the Plan doesn't carry (past the 100 it holds, or all of them where the sheet holds too much text) may be
  // there: such an edit can't be shown or used, and that is what is said, never that the line is gone. The totals stay
  // the sheet's own, so none of them claims an edit it doesn't hold.
  const hidden = finances.leftOut || finances.moreLines > 0;
  for (const edit of mine) {
    const found = lines.filter(({ line }) => sameLine(line, edit.line));
    const only = found[0];
    // Made for another project than the one with the number now (another took it, or it was renamed): said as that
    // first, whatever else is true of its line, and not used until the person keeps it for this one. It can be kept
    // only on a line the sheet has once, holding a figure.
    if (edit.projectName !== plan.name) {
      const sheet = found.length === 1 ? only?.line.figures.budget : undefined;
      const keep = sheet?.state === "amount" ? sheet.amount : sheet?.state === "blank" ? null : undefined;
      if (keep !== undefined) {
        unplaced.push({ edit, why: "other-project", keep });
        continue;
      }
      // Nothing to keep it on: why, said with it, so the page never offers what it can't do.
      const cannot = !only ? (hidden ? "not-shown" : "gone") : found.length > 1 ? "twice" : "unreadable";
      unplaced.push({ edit, why: "other-project", cannot });
      continue;
    }
    if (!only) {
      unplaced.push({ edit, why: hidden ? "not-shown" : "gone" });
      continue;
    }
    if (found.length > 1) {
      unplaced.push({ edit, why: "twice" });
      continue;
    }
    const own = units(only.line.figures.budget);
    const set = scaled(edit.amount);
    if (own === null || set === null) {
      unplaced.push({ edit, why: "unreadable" });
      continue;
    }
    placed.set(only.at, { edit, changed: !sameFigure(only.line.figures.budget, edit.sheet), delta: set - own });
  }
  let change = 0n;
  let changed = 0;
  const groups = finances.groups.map((g, gi): CostGroup => {
    let delta = 0n;
    let any = false;
    const linesNow = g.lines.map((line, li): CostLine => {
      const p = placed.get(`${gi}:${li}`);
      if (!p) return line;
      any = true;
      delta += p.delta;
      if (p.changed) changed++;
      const budget: SheetValue = { state: "amount", amount: p.edit.amount };
      return {
        ...line,
        figures: { budget, toDate: line.figures.toDate, left: minus(budget, line.figures.toDate), sheetBudget: line.figures.budget },
        edit: { edit: p.edit, changed: p.changed },
      };
    });
    change += delta;
    return any ? { ...g, lines: linesNow, total: moved(g.total, delta) } : g;
  });
  const applied = placed.size;
  const adjusted: Adjusted = {
    sheetCostBudget: row.costBudget,
    sheetBudgetLeft: row.budgetLeft,
    sheetStatus: row.status,
    applied,
    changed,
    change: applied > 0 ? decimal(change) : null,
    unplaced,
  };
  if (applied === 0) return { ...row, adjusted };
  let costBudget = row.costBudget;
  let budgetLeft = row.budgetLeft;
  if (row.costBudget.state === "known") {
    const own = scaled(row.costBudget.amount);
    costBudget = own === null ? row.costBudget : figure(own + change, "omnie");
    if (costBudget.state === "missing") budgetLeft = costBudget;
    else if (row.costToDate.state === "known") {
      const spent = scaled(row.costToDate.amount);
      const budget = scaled(costBudget.amount);
      if (spent !== null && budget !== null) budgetLeft = figure(budget - spent, "calculated");
    }
  }
  return {
    ...row,
    plan: { ...plan, finances: { ...finances, groups, total: moved(finances.total, change) } },
    costBudget,
    budgetLeft,
    status: statusWith(row, budgetLeft),
    adjusted,
  };
}

/** A sum's figures moved by `delta`: its budget, what is left, and the sheet's own budget kept beside them. */
function moved(f: CostFigures, delta: bigint): CostFigures {
  const budget = shift(f.budget, delta);
  return { budget, toDate: f.toDate, left: minus(budget, f.toDate), sheetBudget: f.budget };
}

/** The list's cost budget and what is left of it, added up again as overview.rs does (the projects with both a cost
 * to date and a cost budget), where edits changed a project's. */
function totalsWith(totals: Totals, rows: readonly ProjectRow[]): Totals {
  let budget = 0n;
  let spent = 0n;
  let counted = 0;
  for (const r of rows) {
    if (r.costToDate.state !== "known" || r.costBudget.state !== "known") continue;
    const b = scaled(r.costBudget.amount);
    const s = scaled(r.costToDate.amount);
    if (b === null || s === null) continue;
    budget += b;
    spent += s;
    counted++;
  }
  if (counted === 0) return totals;
  const costBudget = figure(budget, "calculated");
  const costToDate = figure(spent, "calculated");
  const budgetLeft = costBudget.state === "known" && costToDate.state === "known" ? figure(budget - spent, "calculated") : costBudget;
  return { ...totals, costBudget, costToDate, budgetLeft, budgetCounted: counted };
}

/** The portfolio with every project's edits applied, and its totals with them; the same object where none applies. */
export function adjustPortfolio(portfolio: Portfolio, edits: readonly BudgetEdit[]): Portfolio {
  if (edits.length === 0) return portfolio;
  let any = false;
  const projects = portfolio.projects.map((row) => {
    const next = adjustRow(row, edits);
    if (next !== row) any = true;
    return next;
  });
  if (!any) return portfolio;
  const budgetChanged = projects.some((r) => (r.adjusted?.applied ?? 0) > 0);
  return { ...portfolio, projects, totals: budgetChanged ? totalsWith(portfolio.totals, projects) : portfolio.totals };
}

/** Problems with a file after which its project's number is known (plans.rs's `number_known`): it isn't a Budgetark,
 * or another file claims its number. After any other (too large, unreadable, encrypted, …), its number is unknown. */
const NUMBER_KNOWN: readonly FileCode[] = ["not-a-budgetark", "duplicate-number"];

/** A file name as an edit keeps it (budget_edits.rs's `clean`, without its "…" cut), to compare with a problem's: the
 * marks that reorder text dropped, a tab, line break or line separator a space, any other control character dropped. */
const fileKey = (file: string) =>
  file
    .replace(/[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/gu, "")
    .replace(/[\t\n\v\f\r\u0085\u2028\u2029]/gu, " ")
    .replace(/\p{Cc}/gu, "");

export interface OrphanGroup {
  readonly project: string;
  readonly projectName: string;
  readonly edits: readonly BudgetEdit[];
  /** Whether the project is known not to be in the folder: every file was read, or its problem says what it is. Only
   * then may its edits be offered for removal (as plans.rs's `loaded` lets a pairing be said not to be loaded). */
  readonly certain: boolean;
  /** The project's own file, where it is one that can't be read now. */
  readonly unreadable: string | null;
}

/** Edits for a project no Budgetark in the list has now (gone from the folder, or set aside as a duplicate number):
 * by project, in the order the edits were made, so they can be seen and, where that is certain, removed. Null while
 * the list isn't read. */
export function orphanEdits(
  edits: readonly BudgetEdit[],
  portfolio: Pick<Portfolio, "projects" | "files" | "budgetFolder"> | null,
): OrphanGroup[] | null {
  if (portfolio === null) return null;
  const numbers = new Set(
    portfolio.projects.flatMap((r) => {
      const sheet = r.plan ?? r.doneWith;
      return sheet ? [sheet.number] : [];
    }),
  );
  const unknown = portfolio.files.problems.filter((p) => !NUMBER_KNOWN.includes(p.code)).map((p) => fileKey(p.file));
  // No folder to read, or a file whose number couldn't be read: any project may be in it.
  const certain = portfolio.budgetFolder !== null && unknown.length === 0;
  const found = new Map<string, BudgetEdit[]>();
  for (const e of edits) {
    if (numbers.has(e.project)) continue;
    found.set(e.project, [...(found.get(e.project) ?? []), e]);
  }
  return [...found].map(([project, list]) => {
    const file = list.find((e) => e.file !== "")?.file ?? null;
    return {
      project,
      projectName: list[0]?.projectName ?? "",
      edits: list,
      certain,
      unreadable: file !== null && unknown.includes(fileKey(file)) ? file : null,
    };
  });
}

/** The edits made for another project than the one with the number now, which aren't used until kept: the projects
 * they were made for, by name, for the list and a project's key figure to say so. */
export function otherProjectEdits(row: ProjectRow): readonly BudgetEdit[] {
  return (row.adjusted?.unplaced ?? []).filter((u) => u.why === "other-project").map((u) => u.edit);
}

/** The projects with an edit on a line, which the figures use. */
export function adjustedCount(rows: readonly ProjectRow[]): number {
  return rows.filter((r) => (r.adjusted?.applied ?? 0) > 0).length;
}
