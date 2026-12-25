import { contributionRatio, soldAs } from "./contribution.ts";
import { forecast, overruns } from "./forecast.ts";
import type { Figure, Finances, ProjectRow, SheetValue } from "./ipc.ts";
import { scaled } from "./sort.ts";

// What a project's tiles draw (components/tile.tsx), from the same rules as the sections they lead to: the forecast's DG
// against the one sold at, the line furthest past its budget, and the months as they add up. The amounts said stay the exact
// strings; the numbers here are for drawing only. What isn't known is null, never 0 (FIN-011).

export interface Margin {
  /** The DG it ends at by the forecast, and the one it was sold at, in percent to one decimal. */
  readonly now: string | null;
  readonly sold: string | null;
  /** How many points it has moved since, below 0 where it is worse; null where it hasn't, or can't be told. */
  readonly moved: string | null;
}

/** A gauge's end, in percent: 30 for every project, so the same DG is the same length wherever it is drawn; the next whole ten
 * where one is past it. */
export function gaugeTop(...ratios: readonly (number | null)[]): number {
  return Math.max(30, Math.ceil(Math.max(...ratios.map((r) => r ?? 0)) / 10) * 10);
}

/** How a share is drawn on a ring of 100, `stroke` wide in a box of 100: its round ends lie inside it, never past it, so 95 % leaves
 * 5 % open. Too short for round ends, it is cut straight. */
export function arc(percent: number, stroke: number): { readonly length: number; readonly start: number; readonly round: boolean } {
  if (percent >= 100) return { length: 100, start: 0, round: false };
  const end = (stroke / (2 * Math.PI * (50 - stroke / 2))) * 100;
  return percent > end ? { length: percent - end, start: end / 2, round: true } : { length: Math.max(0, percent), start: 0, round: false };
}

/** The gridline a chart up to `most` carries: the largest 1, 2 or 5 (times ten) under nine tenths of it; null where there is nothing. */
export function roundUnder(most: number): number | null {
  if (!(most > 0)) return null;
  const room = most * 0.9;
  const ten = 10 ** Math.floor(Math.log10(room));
  return (room >= 5 * ten ? 5 : room >= 2 * ten ? 2 : 1) * ten;
}

const tenths = (ratio: string) => Math.round(Number(ratio) * 10);

export function margin(row: ProjectRow): Margin {
  const original = soldAs(row);
  const sold = contributionRatio(original.db, original.revenue);
  const now = row.plan ? forecast(row.plan, row.costToDate, row.commitments).ratio : null;
  const moved = now === null || sold === null ? 0 : tenths(now) - tenths(sold);
  return { now, sold, moved: moved === 0 ? null : (moved / 10).toFixed(1) };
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

export interface MonthPoint {
  /** "2026-04". */
  readonly month: string;
  /** Everything spent up to and including the month, and everything invoiced: exactly. */
  readonly spent: string;
  readonly invoiced: string | null;
}

const upTo = (v: SheetValue) => (v.state === "blank" ? "0" : v.state === "amount" ? v.amount : null);

/** The months as they add up, up to `now` or the last with a figure, whichever comes first; none where a month can't be
 * placed or what is spent can't be read. What is invoiced is left out of every month where it can't be read in one. */
export function monthPoints(finances: Finances | null | undefined, now: string): readonly MonthPoint[] {
  if (!finances || finances.leftOut || finances.monthProblem) return [];
  const { months } = finances;
  let last = -1;
  months.forEach((m, i) => {
    if (m.month !== null && m.month <= now && (m.figures.cost.state !== "blank" || m.figures.revenue.state !== "blank")) last = i;
  });
  const points: MonthPoint[] = [];
  for (const m of months.slice(0, last + 1)) {
    const spent = upTo(m.running.cost);
    if (m.month === null || spent === null) return [];
    points.push({ month: m.month, spent, invoiced: upTo(m.running.revenue) });
  }
  const invoiced = points.every((p) => p.invoiced !== null) && points.some((p) => scaled(p.invoiced ?? "0") !== 0n);
  return invoiced ? points : points.map((p) => ({ ...p, invoiced: null }));
}

/** How much of `whole` `part` is, in whole percent; null where either isn't known or there is no whole. */
export function percentOf(part: Figure, whole: Figure): number | null {
  if (part.state !== "known" || whole.state !== "known") return null;
  const [p, w] = [Number(part.amount), Number(whole.amount)];
  return w > 0 && p >= 0 ? Math.round((p / w) * 100) : null;
}

/** A person's initials, for a round mark: the first letters of the first and last names. */
export function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const ends = words.length > 1 ? [words[0], words.at(-1)] : words;
  return ends.map((w) => [...(w ?? "")][0]?.toLocaleUpperCase("da") ?? "").join("");
}
