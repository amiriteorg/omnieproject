import { type Dec, parseDecimal } from "@omnie/finance";
import { costEnds } from "./forecast.ts";
import type { CostGroup, Plan, ProjectRow, SheetValue } from "./ipc.ts";
import { percentOf } from "./key-figures.ts";
import { type FlowKind, keyOf } from "./money-flow.ts";

// Hvor godt ramte vi? (Nøgletal): each kind of cost as the project calculated it (Projektkalkyle, Budget PROJEKT) and as it
// ended, over every project, so the next one is calculated on what the last ones cost.
//
// A project closed in e-conomic ended at what it has spent. One still going can't be known to end below its budget, so it is
// taken as "Hvor ender vi?" does (lib/forecast.ts), and only counts while no project is closed: `basis` says which it is.
// A project whose sheet has no Projektkalkyle, or a cell that can't be read, is left out and named, never taken as 0.
// Exact (Dec); only the drawing is rounded. Worked out here, sent nowhere.

export interface Hit {
  readonly planned: Dec;
  readonly ended: Dec;
  /** How far past what was calculated it ended, in percent: below 0 where it cost less. */
  readonly ratio: Dec;
}

export interface JobHit extends Hit {
  readonly key: string;
  readonly number: string;
  readonly name: string;
  /** Closed in e-conomic: the figure is what it cost. Else it is as expected now. */
  readonly closed: boolean;
}

export interface KindHit extends Hit {
  readonly key: string;
  readonly of: FlowKind["of"];
  readonly label: string | null;
  /** The closed projects, and those still going that are already off what was calculated; the furthest over first. */
  readonly jobs: readonly JobHit[];
}

export interface Accuracy {
  /** What the figures are worked out on: the closed projects, or, with none closed, all of them as expected now. */
  readonly basis: "closed" | "going";
  /** How many projects that is. */
  readonly counted: number;
  /** The most kroner over first. */
  readonly kinds: readonly KindHit[];
  /** Every kind together, with what was never calculated. */
  readonly total: Hit | null;
  /** What was spent on no line, or on a kind the project hadn't calculated: it has no percentage. */
  readonly outside: Dec;
  /** Projects with a Budgetark that can't be measured, by number. */
  readonly leftOut: readonly string[];
}

const zero = () => parseDecimal("0");
const read = (v: SheetValue | undefined): Dec | null =>
  v === undefined || v.state === "blank" ? zero() : v.state === "amount" ? parseDecimal(v.amount) : null;

const hit = (planned: Dec, ended: Dec): Hit | null => {
  const ratio = percentOf(ended.minus(planned), planned);
  return ratio === null ? null : { planned, ended, ratio };
};

/** What each group of a project's sheet was calculated at; null where the sheet doesn't say. */
function calculated(plan: Plan): readonly Dec[] | null {
  const lines = plan.finances.groups.flatMap((g) => g.lines);
  if (!lines.some((l) => l.steps?.project !== undefined && l.steps.project.state !== "blank")) return null;
  return groupSums(plan, (l) => l.steps?.project);
}

function groupSums(plan: Plan, of: (l: CostGroup["lines"][number]) => SheetValue | undefined): readonly Dec[] | null {
  const sums: Dec[] = [];
  for (const g of plan.finances.groups) {
    let sum = zero();
    for (const l of g.lines) {
      const v = read(of(l));
      if (v === null) return null;
      sum = sum.plus(v);
    }
    sums.push(sum);
  }
  return sums;
}

/** What each group ended at, and what is on no line. */
function ended(p: ProjectRow, plan: Plan): { readonly groups: readonly Dec[]; readonly unplaced: Dec } | null {
  if (!p.economic?.closed) {
    const ends = costEnds(plan, p.costToDate, p.commitments);
    return ends && { groups: ends.groups.map((g) => parseDecimal(g)), unplaced: parseDecimal(ends.unplaced) };
  }
  const groups = groupSums(plan, (l) => l.figures.toDate);
  // Closed before anything was spent on it: it says nothing of what such work costs (lib/forecast.ts has it as budgeted).
  if (groups === null || p.costToDate.state !== "known" || !parseDecimal(p.costToDate.amount).gt(0)) return null;
  const above = parseDecimal(p.costToDate.amount).minus(groups.reduce((a, b) => a.plus(b), zero()));
  // A sheet ahead of e-conomic is said where the project is (SheetApartNote); here its lines are taken as they stand.
  return { groups, unplaced: above.gt(0) ? above : zero() };
}

interface Seen {
  readonly project: ProjectRow;
  readonly closed: boolean;
  readonly kinds: ReadonlyMap<string, { readonly kind: ReturnType<typeof keyOf>; planned: Dec; ended: Dec }>;
  readonly unplaced: Dec;
}

export function accuracy(projects: readonly ProjectRow[]): Accuracy {
  const seen: Seen[] = [];
  const leftOut: string[] = [];
  for (const p of projects) {
    if (!p.plan) continue;
    const planned = calculated(p.plan);
    const ends = planned && ended(p, p.plan);
    if (!planned || !ends) {
      leftOut.push(p.number);
      continue;
    }
    const kinds = new Map<string, { readonly kind: ReturnType<typeof keyOf>; planned: Dec; ended: Dec }>();
    for (const [i, g] of p.plan.finances.groups.entries()) {
      const kind = keyOf(g);
      const at = kinds.get(kind.key) ?? { kind, planned: zero(), ended: zero() };
      at.planned = at.planned.plus(planned[i] ?? zero());
      at.ended = at.ended.plus(ends.groups[i] ?? zero());
      kinds.set(kind.key, at);
    }
    seen.push({ project: p, closed: p.economic?.closed === true, kinds, unplaced: ends.unplaced });
  }
  const closed = seen.filter((s) => s.closed);
  const basis = closed.length > 0 ? "closed" : "going";
  const counted = basis === "closed" ? closed : seen;

  const names = new Map(seen.flatMap((s) => [...s.kinds.values()].map((k) => [k.kind.key, k.kind] as const)).reverse());
  const kinds: KindHit[] = [];
  let outside = counted.reduce((n, s) => n.plus(s.unplaced), zero());
  let planned = zero();
  let spent = outside;
  for (const [key, kind] of names) {
    let sold = zero();
    let cost = zero();
    for (const s of counted) {
      const k = s.kinds.get(key);
      if (!k) continue;
      planned = planned.plus(k.planned);
      spent = spent.plus(k.ended);
      if (k.planned.gt(0)) {
        sold = sold.plus(k.planned);
        cost = cost.plus(k.ended);
      } else outside = outside.plus(k.ended);
    }
    const all = hit(sold, cost);
    if (!all) continue;
    const jobs = seen.flatMap((s): JobHit[] => {
      const k = s.kinds.get(key);
      const h = k && hit(k.planned, k.ended);
      // One still going, as calculated so far, says nothing yet.
      if (!h || (!s.closed && h.ended.equals(h.planned))) return [];
      return [{ ...h, key: s.project.key, number: s.project.number, name: s.project.name, closed: s.closed }];
    });
    jobs.sort((a, b) => b.ratio.comparedTo(a.ratio) || a.number.localeCompare(b.number, "da", { numeric: true }));
    kinds.push({ ...all, ...kind, jobs });
  }
  const over = (h: Hit) => h.ended.minus(h.planned);
  kinds.sort((a, b) => over(b).comparedTo(over(a)) || a.key.localeCompare(b.key, "da"));
  return { basis, counted: counted.length, kinds, total: hit(planned, spent), outside, leftOut };
}

/** A kind of cost under this share of all that was calculated doesn't set the scale: a bonus never paid is −100 %, and would
 * press the kinds the money is in together. */
const LARGE = 0.05;

/** What a line ended at beyond what was calculated, in kroner; below it, negative. */
export const missed = (h: Hit): Dec => h.ended.minus(h.planned);

/** How far the drawing goes to each side of what was calculated, in kroner: to the furthest bar or mark. In kroner, so a
 * small kind far off in percent isn't drawn as long as a large one (the audit of 2026-12-26). */
export function reach(kinds: readonly KindHit[]): number {
  return Math.max(1, ...kinds.flatMap((k) => [k, ...k.jobs]).map((h) => Math.abs(Number(missed(h)))));
}

/** The lane each mark is in, so that two at the same place are both seen: 0 on the line, then −1 over it and 1 under it. Those
 * past the third at one place share the last. */
export function lanes(places: readonly number[], near: number): readonly number[] {
  const order = places.map((at, i) => ({ at, i })).sort((a, b) => a.at - b.at || a.i - b.i);
  const last = new Map<number, number>();
  const out = places.map(() => 0);
  for (const { at, i } of order) {
    const lane = [0, -1, 1].find((l) => at - (last.get(l) ?? Number.NEGATIVE_INFINITY) >= near) ?? 1;
    last.set(lane, at);
    out[i] = lane;
  }
  return out;
}
