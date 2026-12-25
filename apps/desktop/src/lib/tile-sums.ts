import { overruns } from "./forecast.ts";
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
