import type { Figure, ProjectRow, Status } from "./ipc.ts";

// The order of the project list. Amounts are compared exactly, as the decimal strings they are, and how much of a
// budget is used as an exact ratio: never as floating-point numbers, which can't tell two large amounts apart.
// A missing figure sorts last whichever way the list runs; equal rows keep the order of their project numbers.

export type SortKey = "number" | "name" | "revenue" | "used" | "invoiced" | "status";

export interface Sort {
  readonly key: SortKey;
  readonly descending: boolean;
}

/** The list opens with the projects that need attention first: over budget, then what needs fixing, then what can't be read, and on
 * track last; by number within each (the owner's decision of 2026-12-13, from the usability critique). A sort chosen is remembered. */
export const DEFAULT_SORT: Sort = { key: "status", descending: false };
/** By project number, as numbers. */
export const BY_NUMBER: Sort = { key: "number", descending: false };

/** Which way a column runs when first chosen: the most interesting end first. */
export const FIRST_DIRECTION: Readonly<Record<SortKey, boolean>> = {
  number: false,
  name: false,
  revenue: true,
  used: true,
  invoiced: true,
  status: false,
};

/** Clicking a column: the same one turns round; another starts the way it reads best. */
export function nextSort(current: Sort, key: SortKey): Sort {
  return current.key === key ? { key, descending: !current.descending } : { key, descending: FIRST_DIRECTION[key] };
}

/** A stored sort, or the default when it isn't one. */
export function parseSort(text: string | null): Sort {
  try {
    const value: unknown = text ? JSON.parse(text) : null;
    if (value && typeof value === "object" && "key" in value && "descending" in value) {
      const { key, descending } = value as { key: unknown; descending: unknown };
      // Own keys only: "toString" and the like are in every object.
      if (typeof key === "string" && Object.hasOwn(FIRST_DIRECTION, key) && typeof descending === "boolean") {
        return { key: key as SortKey, descending };
      }
    }
  } catch {}
  return DEFAULT_SORT;
}

const DECIMAL = /^(-?)(\d+)(?:\.(\d+))?$/;
const SCALE = 12;

/** An exact decimal string as a whole number of 10⁻¹² units; null when it isn't one. */
export function scaled(amount: string): bigint | null {
  const m = DECIMAL.exec(amount);
  if (!m) return null;
  const [, sign, whole = "0", fraction = ""] = m;
  const units = BigInt(whole) * 10n ** BigInt(SCALE) + BigInt(fraction.slice(0, SCALE).padEnd(SCALE, "0"));
  return sign === "-" ? -units : units;
}

/** -1, 0 or 1, exactly. */
export function compareAmounts(a: string, b: string): number {
  const x = scaled(a);
  const y = scaled(b);
  if (x === null || y === null) return 0;
  return x < y ? -1 : x > y ? 1 : 0;
}

const amountOf = (f: Figure) => (f.state === "known" && scaled(f.amount) !== null ? f.amount : null);

/** How much of the budget is spent, as an exact fraction (spent, budget). Spending against a budget of nothing (or
 * less) is all over it: `"past"`, above every fraction. Null without both figures, or with neither spent nor
 * budget. */
export function used(row: ProjectRow): readonly [bigint, bigint] | "past" | null {
  const spent = amountOf(row.costToDate);
  const budget = amountOf(row.costBudget);
  if (spent === null || budget === null) return null;
  const num = scaled(spent) ?? 0n;
  const den = scaled(budget) ?? 0n;
  if (den > 0n) return [num, den];
  return num > 0n ? "past" : null;
}

/** Worst first: what needs a person before what is fine. */
export const STATUS_ORDER: Readonly<Record<Status, number>> = {
  "over-budget": 0,
  "needs-attention": 1,
  "economic-not-read": 2,
  "no-budgetark": 3,
  "not-in-economic": 4,
  "budget-only": 5,
  "on-track": 6,
  closed: 7,
};

const collator = new Intl.Collator("da", { numeric: true, sensitivity: "base" });

/** The value a row sorts by, or null for a missing one (always last). */
function compareBy(key: SortKey, a: ProjectRow, b: ProjectRow): number | null {
  switch (key) {
    case "number":
      return collator.compare(a.number, b.number);
    case "name":
      return collator.compare(a.name || a.number, b.name || b.number);
    case "status":
      return STATUS_ORDER[a.status] - STATUS_ORDER[b.status];
    case "used": {
      const x = used(a);
      const y = used(b);
      if (!x || !y) return x ? -1 : y ? 1 : null;
      // Spending against no budget is above any fraction.
      if (x === "past" || y === "past") return x === y ? 0 : x === "past" ? 1 : -1;
      // x₀/x₁ against y₀/y₁, both denominators positive: compare x₀·y₁ with y₀·x₁.
      const left = x[0] * y[1];
      const right = y[0] * x[1];
      return left < right ? -1 : left > right ? 1 : 0;
    }
    case "revenue":
    case "invoiced": {
      const x = amountOf(a[key]);
      const y = amountOf(b[key]);
      if (x === null || y === null) return x !== null ? -1 : y !== null ? 1 : null;
      return compareAmounts(x, y);
    }
  }
}

/** Whether a row has the figure a key sorts by. */
function has(key: SortKey, row: ProjectRow): boolean {
  if (key === "used") return used(row) !== null;
  if (key === "revenue" || key === "invoiced") return amountOf(row[key]) !== null;
  return true;
}

/** The rows in the chosen order: missing figures last either way, ties by project number. */
export function sortRows(rows: readonly ProjectRow[], sort: Sort): ProjectRow[] {
  const direction = sort.descending ? -1 : 1;
  return [...rows].sort((a, b) => {
    const hasA = has(sort.key, a);
    const hasB = has(sort.key, b);
    if (hasA !== hasB) return hasA ? -1 : 1;
    const by = hasA ? (compareBy(sort.key, a, b) ?? 0) * direction : 0;
    if (by !== 0) return by;
    // Ties by number, as numbers, then by the plain text, so "036" and "36" always come in the same order, and then
    // by the row's key, so two projects 47 from two e-conomic agreements do too.
    const byNumber = collator.compare(a.number, b.number);
    if (byNumber !== 0) return byNumber;
    if (a.number !== b.number) return a.number < b.number ? -1 : 1;
    return a.key < b.key ? -1 : a.key > b.key ? 1 : 0;
  });
}
