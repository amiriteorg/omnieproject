import { addWeeks } from "./crew.ts";
import { forecast } from "./forecast.ts";
import type { CrewPlan, ProjectRow } from "./ipc.ts";
import { decimal } from "./portfolio-months.ts";
import { scaled } from "./sort.ts";

// Penge pr. uge, on Bemanding's page: what each project still has to invoice, and what it is still expected to
// spend by the same forecast as its own page's Hvor ender vi? (lib/forecast.ts: the expected cost less the cost to
// date), spread evenly over the weeks from this one on that its crew is planned on (docs/MASTER_PLAN.md §3.1, crew
// capacity). A forecast by a plain rule, not a payment schedule: money is placed in the week the work is planned,
// not when an invoice is paid. Worked out here from the list and the crew plan, which stay on this computer (crew.rs);
// sent nowhere. Exact in whole øre: each project's amount is split so its weeks add up to it, never floating point.
// A project whose figure is missing is named, not counted as 0 (FIN-011).

/** 10⁻¹² units in one øre. */
const ORE = 10n ** 10n;

/** Whole øre, rounded half away from zero. */
function ore(units: bigint): bigint {
  const q = units / ORE;
  const r = units % ORE;
  const twice = 2n * (r < 0n ? -r : r);
  return twice >= ORE ? q + (units < 0n ? -1n : 1n) : q;
}

export interface CashWeek {
  /** The week's Monday, YYYY-MM-DD. */
  readonly monday: string;
  /** Still to invoice, placed in this week. Decimal strings, exact. */
  readonly incoming: string;
  /** Still to spend, placed in this week. */
  readonly outgoing: string;
  /** In less out. */
  readonly net: string;
}

export interface PlacedProject {
  readonly number: string;
  readonly name: string;
  readonly incoming: string;
  readonly outgoing: string;
  /** The planned weeks from this one on that its money is spread over. */
  readonly weeks: number;
}

/** Why a project isn't in the weeks: no crew planned from this week on; a figure missing (never counted as 0);
 * another project in the list with the same number, so the plan can't tell them apart; or planned, but not in the list
 * (as the plan names it). */
/** "commitments-unknown": its forecast is missing because the commitments it counts aren't known (lib/forecast.ts). */
export type LeftOutReason = "no-weeks" | "figures-missing" | "commitments-unknown" | "same-number" | "not-in-list";

export interface LeftOutProject {
  readonly number: string;
  readonly name: string;
  readonly why: LeftOutReason;
}

export interface Sums {
  readonly incoming: string;
  readonly outgoing: string;
}

export interface CashFlow {
  /** The weeks shown, in order; weeks before this one hold nothing. */
  readonly weeks: readonly CashWeek[];
  /** Placed from this week on but before the weeks shown (when they have been moved on). */
  readonly earlier: Sums;
  /** Placed after the weeks shown. */
  readonly later: Sums;
  readonly placed: readonly PlacedProject[];
  readonly leftOut: readonly LeftOutProject[];
  /** Placed projects invoiced beyond what was sold: no more invoicing is counted for them. */
  readonly overInvoiced: readonly string[];
  /** Placed projects whose cost to date has passed their forecast: their invoicing to come is counted, but what they
   * will still spend isn't known, so nothing going out is counted for them, and the page says so. */
  readonly spendUnknown: readonly string[];
}

/** What is still to invoice, in øre: none below zero (invoicing beyond what was sold counts no more; the page says
 * which). */
function remaining(figure: ProjectRow["leftToInvoice"]): { readonly ore: bigint; readonly over: boolean } | null {
  if (figure.state !== "known") return null;
  const units = scaled(figure.amount);
  if (units === null) return null;
  const whole = ore(units);
  return whole < 0n ? { ore: 0n, over: true } : { ore: whole, over: false };
}

/** A project whose cost to date has passed its forecast: what it will still spend isn't known. */
const PAST_FORECAST = -1n;

/** What a project is still expected to spend, in øre: its forecast's expected cost (Hvor ender vi?) less its cost to
 * date as its key figure says it. One forecast, so Bemanding and the project's page never disagree (the re-critique of
 * 2026-12-08). Never below zero; null where either is missing. */
function toSpend(row: ProjectRow): bigint | null {
  const f = forecast(row.plan, row.costToDate, row.commitments);
  const expected = f.cost;
  if (expected.state !== "known" || row.costToDate.state !== "known") return null;
  const cost = scaled(expected.amount);
  const spent = scaled(row.costToDate.amount);
  if (cost === null || spent === null) return null;
  // Once the cost to date has reached the forecast (every line at or past its budget, or e-conomic booked as much or
  // more, which raises the forecast to it), the forecast has nothing left to say about what is still to be spent:
  // that isn't "nothing more", it is unknown. The same rule as invoicing against progress (lib/pace.ts), so the two
  // pages never disagree (QA and its review, 2026-12-08).
  // (Nothing expected and nothing spent is an empty project, not one past its forecast.)
  if (spent > 0n && ore(cost - spent) <= 0n) return PAST_FORECAST;
  const left = ore(cost - spent);
  return left < 0n ? 0n : left;
}

/** `total` øre in `parts` shares that add up to it: the first ones a øre more where it doesn't divide. */
function split(total: bigint, parts: number): bigint[] {
  const n = BigInt(parts);
  const base = total / n;
  const extra = Number(total % n);
  return Array.from({ length: parts }, (_, i) => base + (i < extra ? 1n : 0n));
}

/** The Mondays from `thisWeek` on that any of the project's crew is planned, in order. */
function plannedWeeks(plan: CrewPlan, project: string, thisWeek: string): string[] {
  const weeks = new Set<string>();
  for (const a of plan.assignments) {
    if (a.project !== project) continue;
    for (let i = 0; i < a.weeks; i++) {
      const monday = addWeeks(a.from, i);
      if (monday >= thisWeek) weeks.add(monday);
    }
  }
  return [...weeks].sort();
}

const money = (o: bigint) => decimal(o * ORE);

/**
 * Each open project's money still to come, spread over its crew's weeks from `thisWeek` on, and the `count` weeks
 * from `start` it gives. `thisWeek` and `start` are Mondays.
 */
export function cashFlow(rows: readonly ProjectRow[], plan: CrewPlan, thisWeek: string, start: string, count: number): CashFlow {
  const shown = Array.from({ length: count }, (_, i) => addWeeks(start, i));
  const index = new Map(shown.map((m, i) => [m, i]));
  const last = shown.at(-1) ?? start;
  const inWeek = shown.map(() => 0n);
  const outWeek = shown.map(() => 0n);
  let earlierIn = 0n;
  let earlierOut = 0n;
  let laterIn = 0n;
  let laterOut = 0n;
  const placed: PlacedProject[] = [];
  const leftOut: LeftOutProject[] = [];
  const overInvoiced: string[] = [];
  const spendUnknown: string[] = [];
  const counted = new Map<string, number>();
  for (const row of rows) counted.set(row.number, (counted.get(row.number) ?? 0) + 1);

  for (const row of rows) {
    if (row.status === "closed") continue;
    const weeks = plannedWeeks(plan, row.number, thisWeek);
    const incoming = remaining(row.leftToInvoice);
    const spend = toSpend(row);
    const pastForecast = spend === PAST_FORECAST;
    // Past the forecast, what is still to spend is unknown: none is counted, and the project is named for it.
    const outgoing = spend === null ? null : { ore: pastForecast ? 0n : spend };
    if (weeks.length === 0) {
      // Named where it has money still to come, or might have: a missing figure isn't taken for nothing to come.
      const mightCome = incoming === null || outgoing === null || pastForecast || incoming.ore > 0n || outgoing.ore > 0n;
      if (mightCome) leftOut.push({ number: row.number, name: row.name, why: "no-weeks" });
      continue;
    }
    if ((counted.get(row.number) ?? 0) > 1) {
      leftOut.push({ number: row.number, name: row.name, why: "same-number" });
      continue;
    }
    if (incoming === null || outgoing === null) {
      // Only one with a Budgetark has a forecast the commitments could make missing (the third review of #47).
      const unknown = row.plan !== null && row.commitments !== undefined && "unknown" in row.commitments && outgoing === null;
      leftOut.push({ number: row.number, name: row.name, why: unknown ? "commitments-unknown" : "figures-missing" });
      continue;
    }
    if (incoming.over) overInvoiced.push(row.number);
    if (pastForecast) spendUnknown.push(row.number);
    const ins = split(incoming.ore, weeks.length);
    const outs = split(outgoing.ore, weeks.length);
    weeks.forEach((monday, i) => {
      const at = index.get(monday);
      const a = ins[i] ?? 0n;
      const b = outs[i] ?? 0n;
      if (at !== undefined) {
        inWeek[at] = (inWeek[at] ?? 0n) + a;
        outWeek[at] = (outWeek[at] ?? 0n) + b;
      } else if (monday > last) {
        laterIn += a;
        laterOut += b;
      } else {
        earlierIn += a;
        earlierOut += b;
      }
    });
    placed.push({ number: row.number, name: row.name, incoming: money(incoming.ore), outgoing: money(outgoing.ore), weeks: weeks.length });
  }

  // Planned from this week on, on a project the list doesn't hold: named as the plan names it, once.
  const missing = new Map<string, string>();
  for (const a of plan.assignments) {
    if (counted.has(a.project) || missing.has(a.project)) continue;
    if (addWeeks(a.from, a.weeks - 1) >= thisWeek) missing.set(a.project, a.projectName);
  }
  for (const [number, name] of [...missing].sort(([x], [y]) => x.localeCompare(y, "da", { numeric: true }))) {
    leftOut.push({ number, name, why: "not-in-list" });
  }

  return {
    weeks: shown.map((monday, i) => {
      const a = inWeek[i] ?? 0n;
      const b = outWeek[i] ?? 0n;
      return { monday, incoming: money(a), outgoing: money(b), net: money(a - b) };
    }),
    earlier: { incoming: money(earlierIn), outgoing: money(earlierOut) },
    later: { incoming: money(laterIn), outgoing: money(laterOut) },
    placed,
    leftOut,
    overInvoiced,
    spendUnknown,
  };
}
