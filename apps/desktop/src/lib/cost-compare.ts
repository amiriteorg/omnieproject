import { numberKey } from "./commitments.ts";
import type { EconomicCostLine, Finances, SheetValue } from "./ipc.ts";
import { decimal } from "./portfolio-months.ts";
import { scaled } from "./sort.ts";

// Fra e-conomic beside the Budgetark: each of the sheet's cost lines with what e-conomic has booked under the cost type
// of the same number. Matched by number only, never by name: a match the person can't predict is worse than none. What
// e-conomic books under a number no line has is kept apart, so nothing booked is left out.

export interface ComparedLine {
  readonly number: string | null;
  readonly name: string;
  readonly budget: SheetValue;
  readonly spent: SheetValue;
  /** What e-conomic booked under the line's number, summed exactly; null where none of its cost types has the number. */
  readonly booked: string | null;
  /** Booked past the line's budget, to the øre. */
  readonly over: boolean;
}

export interface CostComparison {
  readonly lines: readonly ComparedLine[];
  /** e-conomic's lines that match no line of the sheet: no cost type, or a number the sheet doesn't have. */
  readonly economicOnly: readonly EconomicCostLine[];
  /** How many of the sheet's lines e-conomic has booked something under. */
  readonly matched: number;
}

const key = (number: string | null): string | null => {
  const n = number?.trim() ?? "";
  return n === "" ? null : numberKey(n);
};

export function compareCosts(finances: Pick<Finances, "groups">, economic: readonly EconomicCostLine[]): CostComparison {
  // Exact sums per number, in e-conomic's units; a line whose amount can't be read is kept apart rather than guessed.
  const booked = new Map<string, bigint>();
  const unreadable: EconomicCostLine[] = [];
  for (const line of economic) {
    const k = key(line.number);
    const units = scaled(line.amount);
    if (k === null) continue;
    if (units === null) unreadable.push(line);
    else booked.set(k, (booked.get(k) ?? 0n) + units);
  }
  // Each number goes to the first line that has it: a second line of the same number in the sheet gets nothing, so
  // nothing is counted twice.
  const taken = new Set<string>();
  const lines = finances.groups
    .flatMap((g) => g.lines)
    .map((line): ComparedLine => {
      const k = key(line.number);
      const sum = k !== null && !taken.has(k) ? booked.get(k) : undefined;
      if (k !== null && sum !== undefined) taken.add(k);
      const budget = line.figures.budget.state === "amount" ? scaled(line.figures.budget.amount) : null;
      return {
        number: line.number,
        name: line.name,
        budget: line.figures.budget,
        spent: line.figures.toDate,
        booked: sum === undefined ? null : decimal(sum),
        over: sum !== undefined && budget !== null && sum > budget,
      };
    });
  const economicOnly = economic.filter((line) => {
    const k = key(line.number);
    return k === null || !taken.has(k) || unreadable.includes(line);
  });
  return { lines, economicOnly, matched: taken.size };
}

/** Invoiced against the contract sum: the share in percent (one decimal, rounded half up) and what is left, or how much
 * it is past the contract. Null where either can't be read, nothing is invoiced on balance, or the contract is zero or
 * less. */
export function againstContract(
  invoiced: string,
  contract: string,
): { readonly percent: string; readonly left: string | null; readonly over: string | null } | null {
  const i = scaled(invoiced);
  const c = scaled(contract);
  if (i === null || c === null || i < 0n || c <= 0n) return null;
  const tenths = (i * 2000n + c) / (2n * c);
  const percent = `${tenths / 10n}.${tenths % 10n}`;
  return i <= c ? { percent, left: decimal(c - i), over: null } : { percent, left: null, over: decimal(i - c) };
}
