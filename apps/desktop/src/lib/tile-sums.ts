import { type Bridge, type BridgeStep, overruns } from "./forecast.ts";
import type { ProjectRow } from "./ipc.ts";

// What only the pages behind the first screen draw (views/project-tiles.tsx, the records' lead tiles), as lib/pictures.ts has it for
// Projekter: the numbers here are for drawing, the amounts said stay the exact strings.

/** How many of a wide window's four columns the last of `count` small tiles takes, so no hole is left; `beside` a picture two by
 * two at the right, the first four stand in the two columns left of it. */
export function lastSpan(count: number, beside: boolean): 1 | 2 | 3 | 4 {
  if (beside && count <= 4) return count === 4 ? 1 : 2;
  return (4 - ((count - (beside ? 4 : 0) - 1) % 4)) as 1 | 2 | 3 | 4;
}

/** What each project's part of an amount is, largest first: one for each project, however many things it is made of. */
export function perProject(items: Iterable<readonly [project: string, size: number]>): readonly (readonly [string, number])[] {
  const sums = new Map<string, number>();
  for (const [project, size] of items) if (size > 0) sums.set(project, (sums.get(project) ?? 0) + size);
  return [...sums].sort((a, b) => b[1] - a[1]);
}

/** A gauge's end, in percent: 30 for every project, so the same DG is the same length wherever it is drawn; the next whole ten
 * where one is past it. */
export function gaugeTop(...ratios: readonly (number | null)[]): number {
  return Math.max(30, Math.ceil(Math.max(...ratios.map((r) => r ?? 0)) / 10) * 10);
}

export interface Worst {
  readonly name: string;
  /** How far past its budget, exactly. */
  readonly over: string;
  readonly budget: number;
  readonly spent: number;
}

/** The cost line furthest past its budget, or null where none is known to be. */
export function worstLine(row: ProjectRow): Worst | null {
  const [top] = overruns(row.plan, 1).top;
  const line = top ? row.plan?.finances.groups[top.group]?.lines[top.line] : undefined;
  if (!top || !line) return null;
  const { budget, toDate } = line.figures;
  return {
    name: top.name,
    over: top.over,
    budget: budget.state === "amount" ? Number(budget.amount) : 0,
    spent: toDate.state === "amount" ? Number(toDate.amount) : 0,
  };
}

/** A person's initials, for a round mark: the first letters of the first and last names. */
export function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const ends = words.length > 1 ? [words[0], words.at(-1)] : words;
  return ends.map((w) => [...(w ?? "")][0]?.toLocaleUpperCase("da") ?? "").join("");
}

export interface Moved {
  /** What moves the DB; null for the smaller steps taken together. */
  readonly step: BridgeStep | null;
  /** In kroner, whole thousands where the job is that large. */
  readonly by: number;
  /** The DB before it and after it. */
  readonly from: number;
  readonly to: number;
}

export interface Moves {
  readonly start: number;
  readonly end: number;
  /** What every amount is rounded to: 1000, or 1. */
  readonly unit: 1 | 1000;
  readonly steps: readonly Moved[];
}

/** A bridge (lib/forecast.ts) as few enough columns to be read at a glance: the `max` that move the DB most, in the bridge's order,
 * the rest as one. In whole thousands (whole kroner under 10.000), each step the difference between the rounded DB before it and
 * after it, so what is shown adds up. Null where no step is a fiftieth of the DB: nothing that can be seen has moved it. */
export function moves(b: Bridge, max = 4): Moves | null {
  const [first, last] = [Number(b.start), Number(b.end)];
  const unit = Math.max(Math.abs(first), Math.abs(last)) < 10_000 ? 1 : 1000;
  const round = (v: number) => Math.round(v / unit) * unit;
  const size = (s: BridgeStep) => Math.abs(Number(s.amount));
  const kept = b.steps.length <= max ? b.steps : [...b.steps].sort((x, y) => size(y) - size(x)).slice(0, max - 1);
  let at = first;
  const steps: Moved[] = [];
  const add = (step: BridgeStep | null, by: number) => {
    const from = round(at);
    at += by;
    if (round(at) !== from) steps.push({ step, by: round(at) - from, from, to: round(at) });
  };
  for (const s of b.steps) if (kept.includes(s)) add(s, Number(s.amount));
  if (kept.length < b.steps.length) add(null, last - at);
  const seen = Math.max(Math.abs(first), Math.abs(last)) / 50;
  return steps.some((s) => Math.abs(s.by) >= seen) ? { start: round(first), end: round(last), unit, steps } : null;
}
