import {
  type BudgetLine,
  type Calculation,
  type CalculationFigures,
  type CalculationGroup,
  type CalculationLine,
  calculate,
  type PriceRule,
  type RoundingStep,
  readCalculation,
} from "@omnie/finance";
import type { Lang } from "@omnie/localization";
import { type ParsedAmount, parseTypedNumber, type TypedLimits } from "./adjust.ts";

// The sales calculation on the page (module 1): changing one, a step at a time, each step a new calculation (never a
// change in place), so the page can show it, undo it and save it whole. The figures are @omnie/finance's, the same engine
// the portal works them out with on saving (ADR-0010), so what the page shows is what is kept.

/** What each field may hold, as @omnie/finance reads it: a quantity has four decimals, a unit cost may be below 0 (a
 * deduction), a count is whole. */
export const FIELD_LIMITS = {
  quantity: { whole: 7, decimals: 4, negative: false },
  unitCost: { whole: 10, decimals: 4, negative: true },
  percent: { whole: 4, decimals: 2, negative: true },
  count: { whole: 6, decimals: 0, negative: false },
  factor: { whole: 3, decimals: 6, negative: false },
  margin: { whole: 3, decimals: 2, negative: true },
  amount: { whole: 15, decimals: 2, negative: false },
} as const satisfies Record<string, TypedLimits>;
export type Field = keyof typeof FIELD_LIMITS;

/** What a person typed in a field, in the language's way, as the exact decimal the calculation keeps. */
export function parseField(field: Field, text: string, lang: Lang): ParsedAmount {
  return parseTypedNumber(text, lang, FIELD_LIMITS[field]);
}

/** A new ID for a group or a line: what @omnie/finance takes (letters, digits and dashes). */
export const newId = (): string => crypto.randomUUID();

/** A new calculation: one empty group, a DG of 25 % to start from, unit prices to the krone. */
export function newCalculation(budgetLines: readonly BudgetLine[] = [], name = "Type A"): Calculation {
  return {
    format: 1,
    currency: "DKK",
    pricing: { rule: "margin", percent: "25", roundTo: "1" },
    budgetLines,
    groups: [newGroup(name, budgetLines)],
  };
}

export function newGroup(name: string, budgetLines: readonly BudgetLine[]): CalculationGroup {
  return { id: newId(), name, count: "1", lines: [newItem(budgetLines)] };
}

export type ItemLine = Extract<CalculationLine, { kind: "item" }>;
export type PercentLine = Extract<CalculationLine, { kind: "percent" }>;

export function newItem(budgetLines: readonly BudgetLine[]): ItemLine {
  return { id: newId(), kind: "item", text: "", quantity: "1", unit: "stk", unitCost: "0", budgetLine: budgetLines[0]?.number ?? null };
}

export function newPercent(budgetLines: readonly BudgetLine[]): PercentLine {
  return { id: newId(), kind: "percent", text: "", percent: "0", budgetLine: budgetLines.at(-1)?.number ?? null };
}

// ── Changing it ──────────────────────────────────────────────────────────────────────────────────────────────────────

type GroupPatch = Partial<Pick<CalculationGroup, "name" | "count">>;
type LinePatch = Partial<{ text: string; quantity: string; unit: string; unitCost: string; percent: string; budgetLine: string | null }>;

const mapGroup = (c: Calculation, groupId: string, fn: (g: CalculationGroup) => CalculationGroup): Calculation => ({
  ...c,
  groups: c.groups.map((g) => (g.id === groupId ? fn(g) : g)),
});

/** One place up (-1) or down (1) in a list; at either end, unchanged. */
function moved<T extends { readonly id: string }>(list: readonly T[], id: string, by: -1 | 1): readonly T[] {
  const at = list.findIndex((x) => x.id === id);
  const to = at + by;
  if (at === -1 || to < 0 || to >= list.length) return list;
  const next = [...list];
  [next[at], next[to]] = [next[to] as T, next[at] as T];
  return next;
}

export const addGroup = (c: Calculation, name: string): Calculation => ({ ...c, groups: [...c.groups, newGroup(name, c.budgetLines)] });
export const updateGroup = (c: Calculation, groupId: string, patch: GroupPatch): Calculation =>
  mapGroup(c, groupId, (g) => ({ ...g, ...patch }));
export const removeGroup = (c: Calculation, groupId: string): Calculation => ({ ...c, groups: c.groups.filter((g) => g.id !== groupId) });
export const moveGroup = (c: Calculation, groupId: string, by: -1 | 1): Calculation => ({ ...c, groups: moved(c.groups, groupId, by) });
/** A copy of a group, right after it: a type that differs from another by a line or two. */
export function copyGroup(c: Calculation, groupId: string, name: string): Calculation {
  const at = c.groups.findIndex((g) => g.id === groupId);
  const group = c.groups[at];
  if (!group) return c;
  const copy: CalculationGroup = { ...group, id: newId(), name, lines: group.lines.map((l) => ({ ...l, id: newId() })) };
  return { ...c, groups: [...c.groups.slice(0, at + 1), copy, ...c.groups.slice(at + 1)] };
}

export const addLine = (c: Calculation, groupId: string, line: CalculationLine): Calculation =>
  mapGroup(c, groupId, (g) => ({ ...g, lines: [...g.lines, line] }));
export const updateLine = (c: Calculation, groupId: string, lineId: string, patch: LinePatch): Calculation =>
  mapGroup(c, groupId, (g) => ({
    ...g,
    lines: g.lines.map((l) => {
      if (l.id !== lineId) return l;
      // Each kind keeps only its own fields: a percent line has no quantity, an item no percent.
      if (l.kind === "item") {
        const { percent: _, ...own } = patch;
        return { ...l, ...own };
      }
      const { quantity: _q, unit: _u, unitCost: _c, ...own } = patch;
      return { ...l, ...own };
    }),
  }));
export const removeLine = (c: Calculation, groupId: string, lineId: string): Calculation =>
  mapGroup(c, groupId, (g) => ({ ...g, lines: g.lines.filter((l) => l.id !== lineId) }));
export const moveLine = (c: Calculation, groupId: string, lineId: string, by: -1 | 1): Calculation =>
  mapGroup(c, groupId, (g) => ({ ...g, lines: moved(g.lines, lineId, by) }));

// ── The budget lines ─────────────────────────────────────────────────────────────────────────────────────────────────

/** The budget lines to put costs on, taken over: the lines that pointed at a number the new list doesn't have are put
 * on no line, so the difference shows them, never silently somewhere else. */
export function setBudgetLines(c: Calculation, budgetLines: readonly BudgetLine[]): Calculation {
  const numbers = new Set(budgetLines.map((b) => b.number));
  return {
    ...c,
    budgetLines,
    groups: c.groups.map((g) => ({
      ...g,
      lines: g.lines.map((l) => (l.budgetLine !== null && !numbers.has(l.budgetLine) ? { ...l, budgetLine: null } : l)),
    })),
  };
}

/** A project's own budget lines (its Budgetark's numbered lines), as a calculation's: a number and a name, each once. */
export function budgetLinesOf(lines: readonly { readonly number: string | null; readonly name: string }[]): BudgetLine[] {
  const seen = new Set<string>();
  const out: BudgetLine[] = [];
  for (const line of lines) {
    const number = line.number?.trim() ?? "";
    if (!/^[A-Za-z0-9.-]{1,12}$/.test(number) || seen.has(number)) continue;
    seen.add(number);
    out.push({ number, name: line.name.trim().slice(0, 200) });
  }
  return out;
}

// ── The price ────────────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * Another way to set the price, starting where the price is now: a markup of 1.6 becomes a DG of 37.5 %, and either
 * becomes a fixed amount of the price it came to. Where the price isn't known (no cost yet), the new rule starts from
 * its own default.
 */
export function switchRule(c: Calculation, rule: PriceRule["rule"], figures: CalculationFigures): Calculation {
  const roundTo: RoundingStep = c.pricing.roundTo;
  if (rule === c.pricing.rule) return c;
  const price = figures.price.known ? figures.price.value : null;
  const cost = figures.cost;
  let pricing: PriceRule;
  if (rule === "fixed") {
    pricing = { rule, amount: price?.gte(0) ? price.toDecimalPlaces(2).toFixed() : "0", roundTo };
  } else if (rule === "markup") {
    const factor = price && cost.gt(0) ? price.div(cost).toDecimalPlaces(6) : null;
    pricing = { rule, factor: factor?.gt(0) && factor.lt(1000) ? factor.toFixed() : "1.5", roundTo };
  } else {
    const margin = price?.gt(0) ? price.minus(cost).div(price).times(100).toDecimalPlaces(2) : null;
    pricing = { rule, percent: margin?.lt(100) && margin.gte(-900) ? margin.toFixed() : "25", roundTo };
  }
  return { ...c, pricing };
}

// ── Reading a stored one ─────────────────────────────────────────────────────────────────────────────────────────────

/** A record's body as a calculation, with its figures worked out on the page; null where it isn't one this page can read
 * (a newer format, say). */
export function calculationOf(body: unknown): { readonly calculation: Calculation; readonly figures: CalculationFigures } | null {
  const read = readCalculation(body);
  return read.ok ? { calculation: read.calculation, figures: read.figures } : null;
}

export { calculate };
