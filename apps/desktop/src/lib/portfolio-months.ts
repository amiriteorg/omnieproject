import { recorded } from "./finances.ts";
import type { Finances, MonthFigures, PlanMonth, ProjectRow, SheetValue } from "./ipc.ts";
import { scaled } from "./sort.ts";

// The portfolio month by month: every project's Budgetark months added up, as exactly as Rust adds one sheet's
// (BigInt over 10⁻¹² units, never floating point). A month in which any project's cell can't be read is unknown for
// the portfolio, never a sum quietly short of it (FIN-011), and the projects that hold such a cell are named. A
// project's Før opstart is dated in the month before its own first month column, as the web app dates it, so what
// was spent before one job started isn't read as spent before every job.

const SCALE = 12n;
const UNIT = 10n ** SCALE;

/** A whole number of 10⁻¹² units as the exact decimal string Rust writes: no trailing zeros, no "-0". */
export function decimal(units: bigint): string {
  const negative = units < 0n;
  const abs = negative ? -units : units;
  const whole = abs / UNIT;
  const fraction = (abs % UNIT).toString().padStart(Number(SCALE), "0").replace(/0+$/, "");
  const text = fraction ? `${whole}.${fraction}` : `${whole}`;
  return negative && abs !== 0n ? `-${text}` : text;
}

/** A sum being built: nothing yet, an amount in units, or unknown (an error before a size). */
type Sum =
  | { readonly state: "blank" }
  | { readonly state: "units"; readonly units: bigint }
  | { readonly state: "error" }
  | { readonly state: "too-large" };

const NOTHING: Sum = { state: "blank" };

function add(sum: Sum, value: SheetValue): Sum {
  if (sum.state === "error" || value.state === "error") return { state: "error" };
  if (sum.state === "too-large" || value.state === "too-large") return { state: "too-large" };
  if (value.state === "blank") return sum;
  const units = scaled(value.amount);
  if (units === null) return { state: "error" };
  return { state: "units", units: (sum.state === "units" ? sum.units : 0n) + units };
}

function figureOf(sum: Sum): SheetValue {
  switch (sum.state) {
    case "units":
      return { state: "amount", amount: decimal(sum.units) };
    case "blank":
      return { state: "blank" };
    case "error":
      return { state: "error" };
    case "too-large":
      return { state: "too-large" };
  }
}

/** Two figures added: a blank adds nothing, an unknown makes the sum unknown (an error before a size). */
export function plus(a: SheetValue, b: SheetValue): SheetValue {
  return figureOf(add(add(NOTHING, a), b));
}

const DATED = /^(\d{4})-(0[1-9]|1[0-2])$/;
const index = (month: string) => {
  const m = DATED.exec(month);
  return m ? Number(m[1]) * 12 + Number(m[2]) - 1 : null;
};
const monthAt = (i: number) => `${String(Math.floor(i / 12)).padStart(4, "0")}-${String((i % 12) + 1).padStart(2, "0")}`;
const unknown = (v: SheetValue) => v.state === "error" || v.state === "too-large";

export interface PortfolioMonths {
  /** As a Budgetark's finances, so a project page's month panel can show it. Before-start sums are in their months:
   * `beforeStart` is blank. */
  readonly finances: Finances;
  /** How many projects' months are in it. */
  readonly projects: number;
  /** Projects left out because their sheet has more months than a Plan carries (120), which would make later months
   * short. */
  readonly tooLong: number;
  /** Projects left out because a month column without a month ("mdr") holds figures, which no month carries. */
  readonly unlabelled: number;
  /** Projects with a cell in their months that can't be read: why a month is unknown. */
  readonly unreadable: readonly ProjectRow[];
  /** Projects whose months' revenue is unknown because two rows of their sheet are labelled Indtægter i alt and which is
   * the total can't be told (`Finances.revenueTotalsDisagree`), their costs known: said apart, as that. */
  readonly disagreeing: readonly ProjectRow[];
  /** Projects whose Før opstart is in it, dated the month before their first month. */
  readonly beforeStart: number;
  /** Projects left out because they have no Budgetark yet: named, so a sum short of an invoiced total says why. */
  readonly withoutSheet: readonly ProjectRow[];
  /** Projects left out because their Budgetark has no months that can be dated (none, out of order, without a year, or
   * left out for its size). */
  readonly undated: readonly ProjectRow[];
  /** All of those left out, for whatever reason, in the list's order. */
  readonly leftOut: readonly ProjectRow[];
}

/** The months of the given projects added up, earliest first, every month between the first and the last. The rows
 * are the timeline's: sheets whose months can't be placed are already left out there, and are skipped here too. */
export function portfolioMonths(rows: readonly ProjectRow[]): PortfolioMonths {
  const cost = new Map<number, Sum>();
  const revenue = new Map<number, Sum>();
  const unreadable: ProjectRow[] = [];
  const disagreeing: ProjectRow[] = [];
  const withoutSheet: ProjectRow[] = [];
  const undated: ProjectRow[] = [];
  const leftOut: ProjectRow[] = [];
  // Whether a month's revenue is unknown for another reason than two disagreeing total rows: then the summed months
  // can't say that reason alone.
  let otherRevenueUnknown = false;
  let projects = 0;
  let tooLong = 0;
  let unlabelled = 0;
  let beforeStart = 0;
  let first = Number.POSITIVE_INFINITY;
  let last = Number.NEGATIVE_INFINITY;
  const put = (map: Map<number, Sum>, at: number, value: SheetValue) => map.set(at, add(map.get(at) ?? NOTHING, value));
  for (const row of rows) {
    const finances = row.plan?.finances;
    if (!finances) {
      withoutSheet.push(row);
      leftOut.push(row);
      continue;
    }
    const placed = finances.months.map((m) => (m.month === null ? null : index(m.month)));
    if (finances.leftOut || finances.monthProblem || placed.length === 0 || placed.some((i) => i === null)) {
      undated.push(row);
      leftOut.push(row);
      continue;
    }
    if (finances.moreMonths > 0) {
      tooLong += 1;
      leftOut.push(row);
      continue;
    }
    if (finances.unlabelledFigures) {
      unlabelled += 1;
      leftOut.push(row);
      continue;
    }
    projects += 1;
    const at = placed as number[];
    const start = Math.min(...at);
    if (recorded(finances.beforeStart)) {
      put(cost, start - 1, finances.beforeStart.cost);
      put(revenue, start - 1, finances.beforeStart.revenue);
      first = Math.min(first, start - 1);
      beforeStart += 1;
    }
    let badCost = unknown(finances.beforeStart.cost);
    let badRevenue = unknown(finances.beforeStart.revenue);
    finances.months.forEach((m, i) => {
      const month = at[i] ?? start;
      put(cost, month, m.figures.cost);
      put(revenue, month, m.figures.revenue);
      first = Math.min(first, month);
      last = Math.max(last, month);
      badCost ||= unknown(m.figures.cost);
      badRevenue ||= unknown(m.figures.revenue);
    });
    const why = finances.revenueTotalsDisagree === true;
    if (badCost || (badRevenue && !why)) unreadable.push(row);
    else if (badRevenue) disagreeing.push(row);
    if (badRevenue && !why) otherRevenueUnknown = true;
  }
  const months: PlanMonth[] = [];
  let runningCost: Sum = NOTHING;
  let runningRevenue: Sum = NOTHING;
  // Every month from the first to the last (at most the parser's 1954–2119), so a month no sheet covers has its place.
  for (let i = first; Number.isFinite(first) && i <= last; i++) {
    const c = cost.get(i) ?? NOTHING;
    const r = revenue.get(i) ?? NOTHING;
    runningCost = add(runningCost, figureOf(c));
    runningRevenue = add(runningRevenue, figureOf(r));
    const key = monthAt(i);
    months.push({
      month: key,
      label: key,
      figures: { cost: figureOf(c), revenue: figureOf(r) },
      running: { cost: figureOf(runningCost), revenue: figureOf(runningRevenue) },
    });
  }
  const blank: MonthFigures = { cost: { state: "blank" }, revenue: { state: "blank" } };
  return {
    projects,
    tooLong,
    unlabelled,
    unreadable,
    disagreeing,
    beforeStart,
    withoutSheet,
    undated,
    leftOut,
    finances: {
      groups: [],
      total: { budget: { state: "blank" }, toDate: { state: "blank" }, left: { state: "blank" } },
      moreLines: 0,
      beforeStart: blank,
      months,
      moreMonths: 0,
      leftOut: false,
      monthProblem: false,
      unlabelledFigures: false,
      ...(disagreeing.length > 0 && !otherRevenueUnknown ? { revenueTotalsDisagree: true } : {}),
    },
  };
}

/** The projects with a cost to date that the summed months leave out, by number: what a chart of them says it is without. */
export const withoutMonths = (p: PortfolioMonths): string[] =>
  p.leftOut.filter((row) => row.costToDate.state === "known" && Number(row.costToDate.amount) !== 0).map((row) => row.number);

const BLANK: MonthFigures = { cost: { state: "blank" }, revenue: { state: "blank" } };

/** Summed months laid on the months `from` to `to` (month indexes, as the timeline counts them), so a chart of them
 * lines up with the timeline above it: a month before the first is blank with nothing run up yet, one after the last is
 * blank and keeps the last running totals. Months already outside the span are kept; months that can't be placed leave
 * it as it is. */
export function onSpan(finances: Finances, from: number, to: number): Finances {
  const placed = finances.months.map((m) => (m.month === null ? null : index(m.month)));
  const first = placed[0];
  const last = placed.at(-1);
  const end = finances.months.at(-1);
  if (first === undefined || first === null || last === undefined || last === null || !end || placed.includes(null)) return finances;
  const month = (i: number, running: MonthFigures): PlanMonth => ({ month: monthAt(i), label: monthAt(i), figures: BLANK, running });
  const before = Array.from({ length: Math.max(0, first - from) }, (_, k) => month(from + k, BLANK));
  const after = Array.from({ length: Math.max(0, to - last) }, (_, k) => month(last + 1 + k, end.running));
  return { ...finances, months: [...before, ...finances.months, ...after] };
}

/** Summed months on exactly the months `from` to `to` (YYYY-MM): those outside are left off (each month carries its own
 * running totals, so those kept are as they were) and those missing are laid on as `onSpan` lays them. As it is where a
 * month can't be placed. Nøgletal's shared span (the audit of 2026-12-20, Charts 8). */
export function within(finances: Finances, from: string, to: string): Finances {
  const start = index(from);
  const end = index(to);
  const placed = finances.months.map((m) => (m.month === null ? null : index(m.month)));
  if (start === null || end === null || placed.includes(null)) return finances;
  const kept = finances.months.filter((_, k) => (placed[k] as number) >= start && (placed[k] as number) <= end);
  if (kept.length === 0) {
    // Nothing in the span: blank months, each with the running totals the last month before it reached.
    const before = finances.months.filter((_, k) => (placed[k] as number) < start).at(-1)?.running ?? BLANK;
    const months = Array.from({ length: end - start + 1 }, (_, k): PlanMonth => {
      const month = monthAt(start + k);
      return { month, label: month, figures: BLANK, running: before };
    });
    return { ...finances, months };
  }
  return onSpan({ ...finances, months: kept }, start, end);
}

/** The months up to `now` (YYYY-MM), and past it only as far as the last month with a figure: months still to come with
 * nothing in them yet are left off the end. An unknown figure counts as one. */
export function untilNow(finances: Finances, now: string): Finances {
  const months = [...finances.months];
  while (months.length > 0) {
    const last = months.at(-1) as PlanMonth;
    const empty = last.figures.cost.state === "blank" && last.figures.revenue.state === "blank";
    if (!empty || last.month === null || last.month <= now) break;
    months.pop();
  }
  return months.length === finances.months.length ? finances : { ...finances, months };
}
