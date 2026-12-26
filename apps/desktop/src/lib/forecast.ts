import { type Dec, parseDecimal } from "@omnie/finance";
import { contributionRatio } from "./contribution.ts";
import { isOver, isUnknown } from "./finances.ts";
import type { Commitment, CommitmentsUnknown, CostLine, Figure, Plan, ProjectRow, SheetValue } from "./ipc.ts";
import { decimal } from "./portfolio-months.ts";
import { scaled } from "./sort.ts";

// Hvor ender vi? on a project's page: where the job is expected to end, by one plain rule on the Budgetark's own cost
// lines, and why. The rule: a line ends at its revised budget (the cost table's Budget, plans.rs), or where it already
// stands plus its open commitments if that is more; and the job never ends below what e-conomic has booked to date plus
// every open commitment. The commitments (Disponeret, docs/MASTER_PLAN.md §3.1) are the person's, recorded in Omnie and
// kept on this computer (commitments.rs): one on a line counts on that line, one without a line raises the job's floor, and
// one whose line the sheet no longer has exactly once (renamed, gone, or there twice) is added in full on top. One already
// invoiced and booked in e-conomic, but not yet removed, is counted twice, in the booked cost and as ordered: the forecast is
// then too high, never too low, until it is removed. While the commitments can't be read, or aren't read yet, the forecast
// is missing, never one without them (FIN-011). Nothing is guessed for costs not yet booked or a line still to come in over (§2.2 names those; the sheet holds none of
// them). The revenue is the approved one: the contract and its signed changes (FIN-007), every one counted
// whether invoiced or booked in e-conomic yet or not, and an unsigned one left out until it is signed (FIN-004; the
// Betalingsplan's change orders carry no signature and aren't added, which would count a signed one twice). The revised
// budget may differ from the original one the approved revenue was sold against; that regulation is said as a reason of
// its own. A job closed in e-conomic has ended: it ends at what it cost, with nothing left of its budgets to spend and nothing on
// order (the owner's decision of 2026-12-27; `isClosed`). Exact (BigInt over 10⁻¹² units). A line that can't be read, a total row that can't, lines that don't add up
// to it, or a sum beyond 18 whole digits make the forecast missing, never 0 (FIN-011). Worked out here, sent nowhere.

/** The largest sum the reading process holds: 18 whole digits, in 10⁻¹² units (as plans.rs refuses beyond). */
const LIMIT = 10n ** 30n;

/** A cell as units: blank is nothing booked (0); an error or a figure too large is unknown. */
function units(value: SheetValue): bigint | null {
  if (value.state === "blank") return 0n;
  if (value.state !== "amount") return null;
  return scaled(value.amount);
}

const incomplete: Figure = { state: "missing", reason: "incomplete" };
const known = (units: bigint): Figure => ({ state: "known", amount: decimal(units), source: "calculated" });

export interface Forecast {
  /** Expected cost at the end, by the rule. */
  readonly cost: Figure;
  /** Approved revenue less the expected cost. */
  readonly result: Figure;
  /** The expected result as a share of the revenue, in percent to one decimal ("12.4"); null where it has none. */
  readonly ratio: string | null;
  /** The lines' revised budgets less the original cost budget (Budget PROJEKT): what the sheet has regulated, where
   * known and not nothing. The sheet's own budgets, not edits made in Omnie (`adjusted`). */
  readonly regulated: string | null;
  /** The budget edits made in Omnie less the sheet's own figures on their lines (lib/adjust.ts), which the expected
   * cost uses; null where no line is edited. */
  readonly adjusted: string | null;
  /** e-conomic's cost to date, where it is more than the lines come to (without commitments) and so sets the expected
   * cost. */
  readonly raisedTo: string | null;
  /** How much the open commitments raise the expected cost, above what it would be without them, where they do. */
  readonly committed: string | null;
  /** What is ordered on lines the sheet doesn't have exactly once (renamed, gone, or there twice), added in full on top of the
   * expected cost; null where there is none. */
  readonly unplaced: string | null;
  /** What set the expected cost, for the note under it: the lines (each at its budget, or what it has spent and has on order if
   * more), e-conomic's booked cost, or the floor of what is booked plus every open commitment; "closed" where the job has ended,
   * at what it cost. Null where it is missing. */
  readonly setBy: "lines" | "economic" | "floor" | "closed" | null;
}

/** Whether e-conomic has closed the project: it ends at what it cost, wherever that is said. */
export const isClosed = (row: ProjectRow): boolean => row.economic?.closed === true;

/** What a closed job cost, in units: its cost to date, as its key figure has it. Null where that isn't known, or where nothing was
 * ever spent on it: a job closed before it was begun didn't end at 0 with all of its sale left, so it is as the plain rule says. */
function costOfClosed(closed: boolean, spent: Figure | undefined): bigint | null {
  if (!closed || spent?.state !== "known") return null;
  const cost = scaled(spent.amount);
  return cost !== null && cost > 0n ? cost : null;
}

const none = (cost: Figure, result: Figure): Forecast => ({
  cost,
  result,
  ratio: null,
  regulated: null,
  adjusted: null,
  raisedTo: null,
  committed: null,
  unplaced: null,
  setBy: null,
});

/** A cost line as its number and name say it, the one way a commitment's line and a sheet's are matched, here and on the
 * panel (lib/commitments.ts): a number "" is no number, as commitments.rs keeps none (the second review of #47). */
export const lineKey = (line: { readonly number: string | null; readonly name: string }): string =>
  `${line.number ?? ""}\u0000${line.name}`;

/** Whether a commitment's line is this cost line: the same number in the sheet (or none) and the same name, by `lineKey`. */
const sameLine = (
  a: { readonly number: string | null; readonly name: string },
  b: { readonly number: string | null; readonly name: string },
) => lineKey(a) === lineKey(b);

/** The expected cost and result; `spent` is the project's cost to date as its key figure shows it, and `commitments` the
 * project's open commitments (`ProjectRow.commitments`), or why they aren't known; `closed` whether the job has ended (`isClosed`). */
export function forecast(
  plan: Plan | null,
  spent?: Figure,
  given: readonly Commitment[] | CommitmentsUnknown = [],
  closed = false,
): Forecast {
  if (!plan) {
    const missing: Figure = { state: "missing", reason: "no-budgetark" };
    return none(missing, missing);
  }
  // Nothing is ordered on a job that has ended, so what is on order needn't be known either.
  const final = costOfClosed(closed, spent);
  if (final === null && "unknown" in given) {
    const missing: Figure = { state: "missing", reason: given.unknown };
    return none(missing, missing);
  }
  const commitments: readonly Commitment[] = final !== null || "unknown" in given ? [] : given;
  const f = plan.finances;
  const lines = f.groups.flatMap((g) => g.lines);
  // A sheet whose lines weren't all read, or whose total row can't be, can't be added up line by line.
  if (f.leftOut || f.moreLines > 0 || lines.length === 0) return none(incomplete, incomplete);
  const totalBudget = units(f.total.budget);
  const totalSpent = units(f.total.toDate);
  if (totalBudget === null || totalSpent === null) return none(incomplete, incomplete);
  // The open commitments, on their lines and in all. An amount that isn't one makes the forecast missing, never one
  // without it (FIN-011: never silently assume missing is zero); commitments.rs never keeps one, so this is a file that
  // was changed by hand.
  const onLine = new Map<number, bigint>();
  let committedAll = 0n;
  let unplaced = 0n;
  for (const c of commitments) {
    const u = scaled(c.amount);
    if (u === null || u <= 0n) return none(incomplete, incomplete);
    committedAll += u;
    if (c.line === null) continue;
    // A commitment whose line isn't in the sheet as it is now (renamed, renumbered, gone), or is there twice, has no one
    // line to count on. Counted as one without a line, other lines' spare budget could take it up (the review of #47): it is
    // added in full on top of the expected cost instead, and said. The conservative reading of a case the rule doesn't settle.
    const line = c.line;
    const at = lines.flatMap((l, i) => (sameLine(l, line) ? [i] : []));
    const only = at.length === 1 ? at[0] : undefined;
    if (only !== undefined) onLine.set(only, (onLine.get(only) ?? 0n) + u);
    else unplaced += u;
  }
  let budget = 0n;
  let own = 0n;
  let edited = false;
  let used = 0n;
  // Without the commitments (`cost`) and with them (`withCommitments`), so what they add can be said.
  let cost = 0n;
  let withCommitments = 0n;
  for (const [i, line] of lines.entries()) {
    const b = units(line.figures.budget);
    const s = units(line.figures.toDate);
    // An edited line's own figure, which the sheet's regulation is worked out of.
    const o = line.figures.sheetBudget === undefined ? b : units(line.figures.sheetBudget);
    if (b === null || s === null || o === null) return none(incomplete, incomplete);
    if (line.figures.sheetBudget !== undefined) edited = true;
    budget += b;
    own += o;
    used += s;
    // Math.max takes no BigInt.
    if (s > b) cost += s;
    else cost += b;
    // Where it stands plus what is ordered on it and not yet invoiced, if that is more than its budget.
    const ordered = s + (onLine.get(i) ?? 0n);
    withCommitments += ordered > b ? ordered : b;
  }
  // Lines that don't come to the sheet's own total leave something out (a row that isn't a line, or a total that
  // doesn't add up): the forecast would be short.
  if ((f.total.budget.state === "amount" && budget !== totalBudget) || (f.total.toDate.state === "amount" && used !== totalSpent)) {
    return none(incomplete, incomplete);
  }
  // What e-conomic has booked on none of the lines, where theirs are its own (lib/booked.ts): it has no budget to end within, so
  // it is added in full, as what is ordered on a line the sheet no longer has is. A credit there takes nothing off the lines.
  const loose = f.unplaced ? scaled(f.unplaced) : 0n;
  if (loose === null) return none(incomplete, incomplete);
  used += loose;
  if (loose > 0n) {
    cost += loose;
    withCommitments += loose;
  }
  // Never below what e-conomic has booked to date, where the key figure is e-conomic's.
  let raisedTo: string | null = null;
  let booked: bigint | null = null;
  if (spent?.state === "known" && spent.source === "economic") {
    booked = scaled(spent.amount);
    if (booked !== null && booked > cost) {
      cost = booked;
      raisedTo = spent.amount;
    }
  }
  // With commitments, never below what is booked plus every open commitment, on a line or not. Where e-conomic's cost to
  // date isn't known (not paired, or not read), what the sheet's lines have spent stands in for it, and where the sheet
  // has spent more than e-conomic has booked, the sheet's: the floor is never the lower of the two, so a commitment
  // without a line is never lost against a figure that is behind (the conservative reading of a case the rule doesn't
  // settle). Without commitments this is never above the lines, so the forecast is as it was.
  let setBy: Forecast["setBy"] = raisedTo === null ? "lines" : "economic";
  if (commitments.length > 0) {
    // The floor holds what is ordered on unplaced lines too; they are added on top below, so they are left out of it here
    // and counted once.
    const base = booked !== null && booked > used ? booked : used;
    const floor = base + committedAll - unplaced;
    setBy = "lines";
    if (booked !== null && booked > withCommitments) {
      withCommitments = booked;
      setBy = "economic";
    }
    if (floor > withCommitments) {
      withCommitments = floor;
      setBy = "floor";
    }
    withCommitments += unplaced;
  } else {
    withCommitments = cost;
  }
  if (final !== null) {
    withCommitments = final;
    cost = final;
    raisedTo = null;
    setBy = "closed";
  }
  const committed = withCommitments > cost ? decimal(withCommitments - cost) : null;
  cost = withCommitments;
  if (cost >= LIMIT || cost <= -LIMIT) {
    const overflow: Figure = { state: "missing", reason: "overflow" };
    return none(overflow, overflow);
  }
  const original = plan.costBudgetProject === null ? null : scaled(plan.costBudgetProject);
  const regulated = original === null || own === original ? null : decimal(own - original);
  const adjusted = edited ? decimal(budget - own) : null;
  const costFigure = known(cost);
  const revenue = plan.revenue === null ? null : scaled(plan.revenue);
  const said = { regulated, adjusted, raisedTo, committed, unplaced: unplaced > 0n ? decimal(unplaced) : null, setBy };
  if (revenue === null) return { cost: costFigure, result: incomplete, ratio: null, ...said };
  const result = known(revenue - cost);
  return { cost: costFigure, result, ratio: contributionRatio(result, known(revenue)), ...said };
}

/** A project's forecast: its Budgetark's, or, for one budgeted in Omnie alone, by the same rule on that budget as one line: it
 * ends at the budget, or at what is spent and on order if that is more (the audit of 2026-12-26: such a job was in what is sold,
 * and never in the DG). */
export function forecastOf(row: ProjectRow): Forecast {
  if (row.plan || !row.budget) return forecast(row.plan, row.costToDate, row.commitments, isClosed(row));
  const final = costOfClosed(isClosed(row), row.costToDate);
  const given = final === null ? (row.commitments ?? []) : [];
  if ("unknown" in given) {
    const missing: Figure = { state: "missing", reason: given.unknown };
    return none(missing, missing);
  }
  const budget = row.budget.cost.state === "known" ? scaled(row.budget.cost.amount) : null;
  const revenue = row.budget.revenue.state === "known" ? scaled(row.budget.revenue.amount) : null;
  if (budget === null) return none(incomplete, incomplete);
  const spent = row.costToDate.state === "known" ? (scaled(row.costToDate.amount) ?? 0n) : 0n;
  let ordered = 0n;
  for (const c of given) {
    const u = scaled(c.amount);
    if (u === null || u <= 0n) return none(incomplete, incomplete);
    ordered += u;
  }
  const booked = final ?? (spent > budget ? spent : budget);
  const cost = spent + ordered > booked ? spent + ordered : booked;
  const said = {
    regulated: null,
    adjusted: null,
    raisedTo: final === null && spent > budget ? decimal(spent) : null,
    committed: cost > booked ? decimal(cost - booked) : null,
    unplaced: null,
    setBy: final !== null ? "closed" : cost > booked ? "floor" : spent > budget ? "economic" : "lines",
  } as const;
  if (revenue === null) return { cost: known(cost), result: incomplete, ratio: null, ...said };
  const result = known(revenue - cost);
  return { cost: known(cost), result, ratio: contributionRatio(result, known(revenue)), ...said };
}

/** The expected cost by cost type, by the forecast's own rule: what each group's lines end at (each at its budget, or what
 * it has spent and has on order if more), and what of the expected cost is on no line: booked in e-conomic above the lines,
 * or ordered without one. A job that has ended: what each group cost. They add up to `forecast`'s cost exactly; null where that
 * isn't known, or where the lines come to more than the job is booked at. */
export interface CostEnds {
  /** One per group of the plan, in its order. */
  readonly groups: readonly string[];
  readonly unplaced: string;
}

export function costEnds(
  plan: Plan | null,
  spent?: Figure,
  given: readonly Commitment[] | CommitmentsUnknown = [],
  closed = false,
): CostEnds | null {
  const f = forecast(plan, spent, given, closed);
  if (!plan || f.cost.state !== "known") return null;
  const ended = f.setBy === "closed";
  const total = scaled(f.cost.amount);
  if (total === null) return null;
  const lines = plan.finances.groups.flatMap((g) => g.lines);
  const onLine = new Map<CostLine, bigint>();
  for (const c of ended || "unknown" in given ? [] : given) {
    const line = c.line;
    if (line === null) continue;
    const at = lines.filter((l) => sameLine(l, line));
    const only = at.length === 1 ? at[0] : undefined;
    if (only) onLine.set(only, (onLine.get(only) ?? 0n) + (scaled(c.amount) ?? 0n));
  }
  let rest = total;
  const groups: string[] = [];
  for (const g of plan.finances.groups) {
    let ends = 0n;
    for (const line of g.lines) {
      const b = units(line.figures.budget);
      const s = units(line.figures.toDate);
      if (b === null || s === null) return null;
      const stands = s + (onLine.get(line) ?? 0n);
      ends += ended || stands > b ? stands : b;
    }
    groups.push(decimal(ends));
    rest -= ends;
  }
  return rest < 0n ? null : { groups, unplaced: decimal(rest) };
}

/** A line past its budget, by how much it lowers the DB (below 0), where its row is in the cost table (`costRowId`). */
export interface BridgeLine {
  readonly amount: string;
  readonly group: number;
  readonly line: number;
  readonly number: string | null;
  readonly name: string;
}

/** A step from the original budget's DB to the expected one: what moves it, by how much (signed: below 0 lowers it). */
export type BridgeStep =
  /** The sheet's own budget regulated from the original; Omnie's budget edits; what a job that has ended never spent of the lines
   * within their budget; e-conomic's booked cost above the lines; the open commitments (Disponeret), the floor they set included. */
  | { readonly kind: "regulated" | "adjusted" | "unspent" | "economic" | "committed"; readonly amount: string }
  /** A cost type (the cost table's group, by its index) with lines past their budget: what they move the DB by together,
   * and its lines, the furthest first (the `max` furthest, the rest as `more`). Pressed, the bridge draws them from its bar. */
  | {
      readonly kind: "type";
      readonly amount: string;
      readonly group: number;
      readonly lines: readonly BridgeLine[];
      readonly more: { readonly count: number; readonly amount: string } | null;
    };

export interface Bridge {
  /** The DB of the original budget (Budget PROJEKT), as `contribution`. */
  readonly start: string;
  readonly steps: readonly BridgeStep[];
  /** The expected DB, as `forecast`'s result. */
  readonly end: string;
}

/** From the original budget's DB to the expected one (C11 of the audit of 2026-12-20: Hvor ender vi? was all words), by
 * the forecast's own rule: the regulation, Omnie's edits, each cost type with lines past their budget (the type that
 * moves it most first; in each, its `max` furthest lines by name, the rest as one), e-conomic's booked cost and the
 * commitments. Null where either end isn't known, where nothing moves it, or where the steps don't add up to the expected
 * DB exactly: a bridge that doesn't add up is never drawn. */
export function bridge(
  plan: Plan | null,
  spent?: Figure,
  commitments: readonly Commitment[] | CommitmentsUnknown = [],
  max = 5,
  closed = false,
): Bridge | null {
  if (!plan || plan.revenue == null || plan.costBudgetProject == null) return null;
  const f = forecast(plan, spent, commitments, closed);
  const ended = f.setBy === "closed";
  if (f.cost.state !== "known" || f.result.state !== "known") return null;
  const revenue = scaled(plan.revenue);
  const original = scaled(plan.costBudgetProject);
  const cost = scaled(f.cost.amount);
  const end = scaled(f.result.amount);
  const regulated = f.regulated === null ? 0n : scaled(f.regulated);
  const adjusted = f.adjusted === null ? 0n : scaled(f.adjusted);
  const committed = f.committed === null ? 0n : scaled(f.committed);
  if (
    revenue === null ||
    original === null ||
    cost === null ||
    end === null ||
    regulated === null ||
    adjusted === null ||
    committed === null
  ) {
    return null;
  }
  // Each line where the forecast ends it: past its budget, at what it has spent; every line there once the job has ended.
  const over: {
    readonly group: number;
    readonly line: number;
    readonly number: string | null;
    readonly name: string;
    readonly by: bigint;
  }[] = [];
  let lines = 0n;
  let unspent = 0n;
  for (const [gi, g] of plan.finances.groups.entries()) {
    for (const [li, l] of g.lines.entries()) {
      const b = units(l.figures.budget);
      const s = units(l.figures.toDate);
      if (b === null || s === null) return null;
      // Math.max takes no BigInt.
      if (s > b) {
        lines += s;
        over.push({ group: gi, line: li, number: l.number, name: l.name, by: s - b });
      } else {
        lines += ended ? s : b;
        if (ended) unspent += b - s;
      }
    }
  }
  // Stable sorts: two as far keep the sheet's order.
  const furthest = (a: bigint, b: bigint) => (a === b ? 0 : a > b ? -1 : 1);
  over.sort((a, b) => furthest(a.by, b.by));
  const types = [...new Set(over.map((o) => o.group))]
    .map((group) => {
      const its = over.filter((o) => o.group === group);
      return { group, its, by: its.reduce((n, o) => n + o.by, 0n) };
    })
    .sort((a, b) => furthest(a.by, b.by));
  const steps: BridgeStep[] = [];
  if (regulated !== 0n) steps.push({ kind: "regulated", amount: decimal(-regulated) });
  if (adjusted !== 0n) steps.push({ kind: "adjusted", amount: decimal(-adjusted) });
  for (const { group, its, by } of types) {
    const rest = its.slice(max);
    steps.push({
      kind: "type",
      amount: decimal(-by),
      group,
      lines: its.slice(0, max).map((o) => ({ amount: decimal(-o.by), group: o.group, line: o.line, number: o.number, name: o.name })),
      more: rest.length > 0 ? { count: rest.length, amount: decimal(-rest.reduce((n, o) => n + o.by, 0n)) } : null,
    });
  }
  if (unspent !== 0n) steps.push({ kind: "unspent", amount: decimal(unspent) });
  // What e-conomic has booked above the lines: the cost before the commitments, less the lines.
  const booked = cost - committed - lines;
  if (booked < 0n) return null;
  if (booked !== 0n) steps.push({ kind: "economic", amount: decimal(-booked) });
  if (committed !== 0n) steps.push({ kind: "committed", amount: decimal(-committed) });
  const start = revenue - original;
  const reached = steps.reduce((n, s) => n + (scaled(s.amount) ?? 0n), start);
  if (steps.length === 0 || reached !== end) return null;
  return { start: decimal(start), steps, end: decimal(end) };
}

/** A bridge in whole kroner, for the eye: each step is the difference between the whole kroner before it and after it, and
 * each type's lines the same inside it, so what is shown still adds up to the krone. A step can be a krone from its own
 * rounding; the exact amounts are the bridge given, and the figures under it. */
export function wholeKroner(b: Bridge): Bridge {
  const round = (amount: string) => parseDecimal(amount).toDecimalPlaces(0);
  const run = (from: Dec, amounts: readonly string[]) => {
    let exact = from;
    return amounts.map((a) => {
      const before = exact.toDecimalPlaces(0);
      exact = exact.plus(parseDecimal(a));
      return exact.toDecimalPlaces(0).minus(before).toFixed();
    });
  };
  const start = parseDecimal(b.start);
  const shown = run(
    start,
    b.steps.map((s) => s.amount),
  );
  let at = start;
  const steps = b.steps.map((s, i): BridgeStep => {
    const amount = shown[i] ?? s.amount;
    const from = at;
    at = at.plus(parseDecimal(s.amount));
    if (s.kind !== "type") return { ...s, amount };
    const parts = run(from, [...s.lines.map((l) => l.amount), ...(s.more ? [s.more.amount] : [])]);
    return {
      ...s,
      amount,
      lines: s.lines.map((l, j) => ({ ...l, amount: parts[j] ?? l.amount })),
      more: s.more ? { ...s.more, amount: parts[s.lines.length] ?? s.more.amount } : null,
    };
  });
  return { start: round(b.start).toFixed(), steps, end: round(b.end).toFixed() };
}

/** Half an øre in 10⁻¹² units: an amount shown to the øre reads 0,00 below it. */
const HALF_ORE = 5_000_000_000n;

/** The loss the forecast ends at, as a positive amount, where it is one shown to the øre ("Forventet tab" on the list): null
 * for a result of nothing or more, one that can't be worked out, or a loss under half an øre, which would read 0,00. The same
 * rule and figures as the project's Hvor ender vi? (`forecast`). */
export function expectedLoss(
  plan: Plan | null,
  spent?: Figure,
  commitments: readonly Commitment[] | CommitmentsUnknown = [],
  closed = false,
): string | null {
  const result = forecast(plan, spent, commitments, closed).result;
  if (result.state !== "known") return null;
  const units = scaled(result.amount);
  return units !== null && units <= -HALF_ORE ? decimal(-units) : null;
}

export interface Overrun {
  /** Where the line is in the cost table: its block and its place there, as finances.tsx lays them out. */
  readonly group: number;
  readonly line: number;
  readonly number: string | null;
  readonly name: string;
  /** How far past its budget, a positive amount. */
  readonly over: string;
  /** Spent as a share of the budget, in percent to one decimal ("117.3"); null where the budget isn't above 0. */
  readonly used: string | null;
}

export interface Overruns {
  /** The furthest past their budget, as many as asked. */
  readonly top: readonly Overrun[];
  /** How many lines are past their budget in all. */
  readonly count: number;
  /** How many lines can't be read, which may be past it too. */
  readonly unknown: number;
  /** Whether every line was read, so that "none over" may be said. */
  readonly complete: boolean;
}

/** The lines past their budget, as the cost table marks them (its "Tilbage" below zero, lib/finances.ts), the
 * furthest first (in the sheet's order where two are as far), as many as `max`. */
export function overruns(plan: Plan | null, max = 3): Overruns {
  if (!plan) return { top: [], count: 0, unknown: 0, complete: false };
  const found: (Overrun & { readonly by: bigint })[] = [];
  let unknown = 0;
  plan.finances.groups.forEach((g, gi) => {
    g.lines.forEach((line, li) => {
      if (isUnknown(line.figures)) unknown++;
      if (!isOver(line.figures)) return;
      const left = line.figures.left.state === "amount" ? scaled(line.figures.left.amount) : null;
      if (left === null) return;
      const budget = units(line.figures.budget);
      const spent = units(line.figures.toDate);
      found.push({
        group: gi,
        line: li,
        number: line.number,
        name: line.name,
        over: decimal(-left),
        used: budget === null || spent === null ? null : contributionRatio(known(spent), known(budget)),
        by: -left,
      });
    });
  });
  // A stable sort: two as far keep the sheet's order.
  found.sort((a, b) => (a.by === b.by ? 0 : a.by > b.by ? -1 : 1));
  const f = plan.finances;
  return {
    top: found.slice(0, max).map(({ by: _, ...o }) => o),
    count: found.length,
    unknown,
    complete: !f.leftOut && f.moreLines === 0,
  };
}

/** The id of a line's row in the cost table, which Hvorfor leads to. */
export function costRowId(group: number, line: number): string {
  return `cost-line-${group}-${line}`;
}
