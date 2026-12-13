import { contributionRatio } from "./contribution.ts";
import { isOver, isUnknown } from "./finances.ts";
import type { Commitment, Figure, Plan, SheetValue } from "./ipc.ts";
import { decimal } from "./portfolio-months.ts";
import { scaled } from "./sort.ts";

// Hvor ender vi? on a project's page: where the job is expected to end, by one plain rule on the Budgetark's own cost
// lines, and why. The rule: a line ends at its revised budget (the cost table's Budget, plans.rs), or where it already
// stands plus its open commitments if that is more; and the job never ends below what e-conomic has booked to date plus
// every open commitment. The commitments (Disponeret, docs/MASTER_PLAN.md §3.1) are the person's, recorded in Omnie and
// kept on this computer (commitments.rs): one on a line counts on that line, one without a line raises the job's floor.
// Nothing is guessed for costs not yet booked or a line still to come in over (§2.2 names those; the sheet holds none of
// them). The revenue is the approved one: the contract and its signed changes (FIN-007), every one counted
// whether invoiced or booked in e-conomic yet or not, and an unsigned one left out until it is signed (FIN-004; the
// Betalingsplan's change orders carry no signature and aren't added, which would count a signed one twice). The revised
// budget may differ from the original one the approved revenue was sold against; that regulation is said as a reason of
// its own. Exact (BigInt over 10⁻¹² units). A line that can't be read, a total row that can't, lines that don't add up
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
}

const none = (cost: Figure, result: Figure): Forecast => ({
  cost,
  result,
  ratio: null,
  regulated: null,
  adjusted: null,
  raisedTo: null,
  committed: null,
});

/** Whether a commitment's line is this cost line: the same number in the sheet (or none) and the same name, as a budget
 * edit names its line (lib/adjust.ts). */
const sameLine = (
  a: { readonly number: string | null; readonly name: string },
  b: { readonly number: string | null; readonly name: string },
) => a.number === b.number && a.name === b.name;

/** The expected cost and result; `spent` is the project's cost to date as its key figure shows it, and `commitments` the
 * project's open commitments (`ProjectRow.commitments`). */
export function forecast(plan: Plan | null, spent?: Figure, commitments: readonly Commitment[] = []): Forecast {
  if (!plan) {
    const missing: Figure = { state: "missing", reason: "no-budgetark" };
    return none(missing, missing);
  }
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
  for (const c of commitments) {
    const u = scaled(c.amount);
    if (u === null || u <= 0n) return none(incomplete, incomplete);
    committedAll += u;
    // A commitment whose line isn't in the sheet as it is now (renamed, renumbered, gone), or is there twice, has no one
    // line to count on: it is counted as one without a line, so it still raises the floor. The conservative reading (the
    // expected cost is never understated by losing it): a case the rule doesn't settle.
    const at = c.line === null ? [] : lines.flatMap((l, i) => (c.line !== null && sameLine(l, c.line) ? [i] : []));
    const only = at.length === 1 ? at[0] : undefined;
    if (only !== undefined) onLine.set(only, (onLine.get(only) ?? 0n) + u);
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
  if (commitments.length > 0) {
    const base = booked !== null && booked > used ? booked : used;
    const floor = base + committedAll;
    if (booked !== null && booked > withCommitments) withCommitments = booked;
    if (floor > withCommitments) withCommitments = floor;
  } else {
    withCommitments = cost;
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
  if (revenue === null) return { cost: costFigure, result: incomplete, ratio: null, regulated, adjusted, raisedTo, committed };
  const result = known(revenue - cost);
  return { cost: costFigure, result, ratio: contributionRatio(result, known(revenue)), regulated, adjusted, raisedTo, committed };
}

/** Half an øre in 10⁻¹² units: an amount shown to the øre reads 0,00 below it. */
const HALF_ORE = 5_000_000_000n;

/** The loss the forecast ends at, as a positive amount, where it is one shown to the øre ("Forventet tab" on the list): null
 * for a result of nothing or more, one that can't be worked out, or a loss under half an øre, which would read 0,00. The same
 * rule and figures as the project's Hvor ender vi? (`forecast`). */
export function expectedLoss(plan: Plan | null, spent?: Figure, commitments: readonly Commitment[] = []): string | null {
  const result = forecast(plan, spent, commitments).result;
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
