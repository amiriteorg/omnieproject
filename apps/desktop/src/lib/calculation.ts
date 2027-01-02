import {
  type BudgetLine,
  CALCULATION_LIMITS,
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
  /** An offer's days valid (1 to 365) and its VAT in percent (0 to 100), module 2. */
  days: { whole: 3, decimals: 0, negative: false },
  vat: { whole: 3, decimals: 2, negative: false },
  /** A project budget's line, module 3: below 0 for a deduction. */
  budgetCost: { whole: 15, decimals: 2, negative: true },
  /** A part's completion in a stade, module 6: 0 to 100 %. */
  completion: { whole: 3, decimals: 2, negative: false },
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
  // With several to choose between none is guessed: a cost on the wrong line is said by nothing, one on none is.
  const only = budgetLines.length === 1 ? budgetLines[0] : undefined;
  return { id: newId(), kind: "item", text: "", quantity: "1", unit: "stk", unitCost: "0", budgetLine: only?.number ?? null };
}

export function newPercent(budgetLines: readonly BudgetLine[]): PercentLine {
  return { id: newId(), kind: "percent", text: "", percent: "0", budgetLine: budgetLines.at(-1)?.number ?? null };
}

// ── Changing it ──────────────────────────────────────────────────────────────────────────────────────────────────────

type GroupPatch = Partial<{ name: string; count: string; unit: string; description: string }>;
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
/** Whether a patch would change nothing: then the step returns the calculation it was given, so it is no step for Undo. */
const changes = (on: object, patch: object): boolean =>
  Object.entries(patch).some(([k, v]) => v !== undefined && (on as Record<string, unknown>)[k] !== v);

export const updateGroup = (c: Calculation, groupId: string, patch: GroupPatch): Calculation => {
  const group = c.groups.find((g) => g.id === groupId);
  return group && changes(group, patch) ? mapGroup(c, groupId, (g) => ({ ...g, ...patch })) : c;
};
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
export const updateLine = (c: Calculation, groupId: string, lineId: string, patch: LinePatch): Calculation => {
  const line = c.groups.find((g) => g.id === groupId)?.lines.find((l) => l.id === lineId);
  if (!line || !changes(line, patch)) return c;
  return mapGroup(c, groupId, (g) => ({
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
};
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

/** What a line for the firm's own wages is numbered by, as it has no number in a Budgetark (lib/kalkyle.ts counts e-conomic's wages on it). */
export const WAGES_LINE = "L";

/** The lines a firm's own Budgetarks keep its costs on: those in at least half of them, in their order, each under the name
 * most of them give it. Its own wages, which a sheet has without a number, are L1. So a firm that starts in Omnie with its sheets writes them once more nowhere. */
export function firmLines(
  sheets: readonly {
    readonly groups: readonly {
      readonly lines: readonly { readonly number: string | null; readonly name: string; readonly labour?: boolean }[];
    }[];
  }[],
): BudgetLine[] {
  const counted = new Map<string, Map<string, number>>();
  let read = 0;
  for (const sheet of sheets) {
    const all = sheet.groups.flatMap((g) => g.lines);
    const wages = all.filter((l) => l.labour && !l.number?.trim());
    const lines = budgetLinesOf(all.map((l) => (wages.includes(l) ? { ...l, number: `${WAGES_LINE}${wages.indexOf(l) + 1}` } : l)));
    if (lines.length === 0) continue;
    read += 1;
    for (const l of lines) {
      const names = counted.get(l.number) ?? new Map<string, number>();
      names.set(l.name, (names.get(l.name) ?? 0) + 1);
      counted.set(l.number, names);
    }
  }
  return [...counted]
    .flatMap(([number, names]) => {
      const all = [...names].sort((a, b) => b[1] - a[1]);
      const sheetsWith = all.reduce((n, [, count]) => n + count, 0);
      return sheetsWith * 2 >= read && all[0] ? [{ number, name: all[0][0] }] : [];
    })
    .sort((a, b) => a.number.localeCompare(b.number, "da", { numeric: true }))
    .slice(0, CALCULATION_LIMITS.budgetLines);
}

/** A calculation with the firm's lines put in, each of its costs on the one its description names; the rest on none, which is said. */
export function withFirmLines(c: Calculation, budgetLines: readonly BudgetLine[]): Calculation {
  const next = setBudgetLines(c, budgetLines);
  return {
    ...next,
    groups: next.groups.map((g) => ({
      ...g,
      lines: g.lines.map((l) => (l.budgetLine === null ? { ...l, budgetLine: budgetLineFor(budgetLines, l.text) } : l)),
    })),
  };
}

/** A calculation priced without budget lines, for its budget: each of its descriptions is a line, so the budget can be followed
 * and e-conomic's costs put on it, rather than one line of everything. Numbered P1, P2 …: a plain number is a cost type's in
 * e-conomic. One with budget lines, or whose costs all say the same, is left as it is. */
export function linesByText(c: Calculation): Calculation {
  if (c.budgetLines.length > 0) return c;
  const numbers = new Map<string, BudgetLine>();
  for (const l of c.groups.flatMap((g) => g.lines)) {
    const key = itemKey(l.text);
    if (key !== "" && !numbers.has(key)) numbers.set(key, { number: `P${numbers.size + 1}`, name: l.text.trim() });
  }
  if (numbers.size < 2 || numbers.size > CALCULATION_LIMITS.budgetLines) return c;
  return {
    ...c,
    budgetLines: [...numbers.values()],
    groups: c.groups.map((g) => ({
      ...g,
      lines: g.lines.map((l) => ({ ...l, budgetLine: numbers.get(itemKey(l.text))?.number ?? null })),
    })),
  };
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

// ── On the page ──────────────────────────────────────────────────────────────────────────────────────────────────────

/** The longest text of a calculation (a title, a type's name, a line's description), and of a line's unit. */
export const CALCULATION_TEXT = CALCULATION_LIMITS.text;
export const CALCULATION_UNIT = CALCULATION_LIMITS.unit;

const DECIMAL_MARK: Readonly<Record<Lang, string>> = { da: ",", en: "." };

/** A kept decimal ("-1234.5") as a person types it in the language ("-1234,5"): no thousands separators, which a field
 * being changed would trip over. */
export const forInput = (value: string, lang: Lang): string => value.replace(".", DECIMAL_MARK[lang]);

export const GROUP_MARK: Readonly<Record<Lang, string>> = { da: ".", en: "," };
/** A decimal as a field shows it while it isn't being typed in: its whole part grouped by thousands, in the language's
 * way ("2.547.200", "97.533,8"; "2,547,200" in English), its decimals as they are. Typed in, the field holds forInput's
 * form ("2547200"), which is what is read back (the QC of 2026-12-20). */
export function forReading(value: string, lang: Lang): string {
  const m = /^(-?)(\d+)(?:\.(\d+))?$/.exec(value);
  if (!m) return forInput(value, lang);
  const [, sign = "", whole = "", fraction] = m;
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, GROUP_MARK[lang]);
  return `${sign}${grouped}${fraction === undefined ? "" : `${DECIMAL_MARK[lang]}${fraction}`}`;
}

/** Text a person typed, as @omnie/finance takes it: no control characters (a pasted tab or line break becomes a space),
 * and at most `max` characters. Not trimmed while typing; `tidy` trims what is saved. */
export const plain = (text: string, max: number): string => text.replace(/\p{Cc}/gu, " ").slice(0, max);

/** Running text a person typed (an offer's opening, its terms, a type's description), as @omnie/finance takes it: line
 * breaks kept, as one each, and every other control character a space; at most `max` characters. */
export const paragraphs = (text: string, max: number): string =>
  text
    .replace(/\r\n?/g, "\n")
    .replace(/[^\P{Cc}\n]/gu, " ")
    .slice(0, max);

/** Every text of a calculation trimmed, as it is saved, in the order the store keeps its fields (so two calculations
 * that say the same are the same, whatever order their fields were set in). A description or a unit of nothing is
 * none. */
export function tidy(c: Calculation): Calculation {
  return {
    format: c.format,
    currency: c.currency,
    pricing: c.pricing,
    budgetLines: c.budgetLines.map((b) => ({ number: b.number, name: b.name.trim() })),
    groups: c.groups.map((g) => ({
      id: g.id,
      name: g.name.trim(),
      count: g.count,
      ...(g.unit?.trim() ? { unit: g.unit.trim() } : {}),
      lines: g.lines.map((l) => (l.kind === "item" ? { ...l, text: l.text.trim(), unit: l.unit.trim() } : { ...l, text: l.text.trim() })),
      ...(g.description?.trim() ? { description: g.description.trim() } : {}),
    })),
    ...(c.offer
      ? {
          offer: {
            title: c.offer.title.trim(),
            intro: c.offer.intro.trim(),
            validDays: c.offer.validDays,
            vatPercent: c.offer.vatPercent,
            payment: c.offer.payment.trim(),
            terms: c.offer.terms.trim(),
          },
        }
      : {}),
  };
}

/** The name a new type gets: "Type B" after one, "Type AA" after Z, never one the calculation has. */
export function nextGroupName(c: Calculation, pattern: string): string {
  const taken = new Set(c.groups.map((g) => g.name.trim()));
  for (let i = c.groups.length; ; i++) {
    let letter = "";
    for (let n = i; n >= 0; n = Math.floor(n / 26) - 1) letter = String.fromCharCode(65 + (n % 26)) + letter;
    const name = pattern.replace("{letter}", letter);
    if (!taken.has(name)) return name;
  }
}

/** Whether two calculations are the same, as they would be saved. */
export const sameCalculation = (a: Calculation, b: Calculation): boolean => JSON.stringify(tidy(a)) === JSON.stringify(tidy(b));

/** A budget line's number as typed, if it is one @omnie/finance takes. */
export const budgetNumber = (text: string): string | null => {
  const number = text.trim();
  return /^[A-Za-z0-9.-]{1,12}$/.test(number) ? number : null;
};

// ── Typing it fast ───────────────────────────────────────────────────────────────────────────────────────────────────

type Ratio = { readonly n: bigint; readonly d: bigint };
const gcd = (a: bigint, b: bigint): bigint => (b === 0n ? (a < 0n ? -a : a) : gcd(b, a % b));
const ratio = (n: bigint, d: bigint): Ratio => {
  const sign = d < 0n ? -1n : 1n;
  const g = gcd(n, d) || 1n;
  return { n: (sign * n) / g, d: (sign * d) / g };
};
const EXPRESSION = /[+*×xX/÷:()]|.[-−]/u;

/** A field's reading, and whether it was worked out from a sum the person typed ("2,4*3,1", "=1200/3"). */
export type ParsedField = ParsedAmount & { readonly computed?: boolean };

/**
 * What a person typed in a number field: a number in the language's way, or a sum of them with + − × ÷ and brackets (×
 * as * or x, ÷ as / or :, an Excel-style "=" in front allowed), worked out exactly. A result with more decimals than
 * the field keeps is rounded half up to them, which the field then shows. Anything else is not a number, never a guess.
 */
export function parseFieldExpression(field: Field, text: string, lang: Lang): ParsedField {
  const limits = FIELD_LIMITS[field];
  const typed = text.trim().replace(/^=\s*/u, "");
  if (!EXPRESSION.test(typed)) return parseTypedNumber(typed, lang, limits);
  const tokens = typed.match(/\d[\d.,]*|[+\-−*×xX/÷:()]|\S/gu) ?? [];
  let at = 0;
  const operand = (token: string): Ratio | null => {
    const read = parseTypedNumber(token, lang, { whole: 18, decimals: 12, negative: false });
    if (!read.ok) return null;
    const [whole = "0", fraction = ""] = read.amount.split(".");
    return ratio(BigInt(whole + fraction), 10n ** BigInt(fraction.length));
  };
  // expr = term (± term)*; term = factor (×÷ factor)*; factor = −factor | number | (expr)
  const factor = (): Ratio | null => {
    const token = tokens[at++];
    if (token === undefined) return null;
    if (token === "-" || token === "−") {
      const f = factor();
      return f && { n: -f.n, d: f.d };
    }
    if (token === "(") {
      const inner = expr();
      return tokens[at++] === ")" ? inner : null;
    }
    return /^\d/.test(token) ? operand(token) : null;
  };
  const term = (): Ratio | null => {
    let left = factor();
    while (left && /^[*×xX/÷:]$/u.test(tokens[at] ?? "")) {
      const op = tokens[at++] as string;
      const right = factor();
      if (!right) return null;
      if (/^[*×xX]$/u.test(op)) left = ratio(left.n * right.n, left.d * right.d);
      else if (right.n === 0n) return null;
      else left = ratio(left.n * right.d, left.d * right.n);
    }
    return left;
  };
  const expr = (): Ratio | null => {
    let left = term();
    while (left && /^[+\-−]$/u.test(tokens[at] ?? "")) {
      const minus = tokens[at++] !== "+";
      const right = term();
      if (!right) return null;
      left = ratio(left.n * right.d + (minus ? -1n : 1n) * right.n * left.d, left.d * right.d);
    }
    return left;
  };
  const value = expr();
  if (!value || at !== tokens.length) return { ok: false, problem: "not-a-number" };
  // Half up to the field's decimals, away from zero on a tie.
  const scale = 10n ** BigInt(limits.decimals);
  const negative = value.n < 0n;
  const abs = negative ? -value.n : value.n;
  let units = (abs * scale) / value.d;
  if (2n * ((abs * scale) % value.d) >= value.d) units += 1n;
  if (negative && units !== 0n && !limits.negative) return { ok: false, problem: "negative" };
  const digits = units.toString().padStart(limits.decimals + 1, "0");
  const whole = digits.slice(0, digits.length - limits.decimals);
  if (whole.length > limits.whole) return { ok: false, problem: "too-large" };
  const fraction = digits.slice(whole.length).replace(/0+$/, "");
  const amount = `${negative && units !== 0n ? "-" : ""}${whole}${fraction ? `.${fraction}` : ""}`;
  return { ok: true, amount, computed: true };
}

/** A line typed before: what its description brings with it when it is typed again. */
export interface KnownItem {
  readonly text: string;
  readonly unit: string;
  readonly unitCost: string;
  readonly budgetLine: string | null;
}

/** A description as it is matched: case and spaces aside. */
export const itemKey = (text: string): string => text.trim().replace(/\s+/gu, " ").toLocaleLowerCase("da");

/** The item lines of calculations by their description, the later calculation's where two say the same, so a line
 * typed once comes back with its unit, cost and budget line. Lines with no description or no cost aren't kept. */
export function knownItems(calculations: readonly Calculation[]): Map<string, KnownItem> {
  const known = new Map<string, KnownItem>();
  for (const c of calculations) {
    for (const g of c.groups) {
      for (const l of g.lines) {
        if (l.kind !== "item" || itemKey(l.text) === "" || l.unitCost === "0") continue;
        known.set(itemKey(l.text), { text: l.text.trim(), unit: l.unit, unitCost: l.unitCost, budgetLine: l.budgetLine });
      }
    }
  }
  return known;
}

const wordsOf = (text: string): string[] => itemKey(text).match(/\p{L}{4,}/gu) ?? [];
/** The budget line whose own name a description says ("Stål HEB 200" is on 2 Stål), the longest word they share deciding;
 * null where none does, or two do as well as each other. */
export function budgetLineFor(lines: readonly BudgetLine[], text: string): string | null {
  const said = wordsOf(text);
  const shared = lines.map((b) => ({
    number: b.number,
    letters: Math.max(0, ...wordsOf(b.name).map((w) => (said.some((s) => s.startsWith(w) || w.startsWith(s)) ? w.length : 0))),
  }));
  const most = Math.max(0, ...shared.map((s) => s.letters));
  const best = shared.filter((s) => s.letters === most);
  return most > 0 && best.length === 1 ? (best[0]?.number ?? null) : null;
}

/** A line's description changed: the change, and where it is a description typed before and the line has no cost yet,
 * its unit, unit cost and budget line too (one the calculation has). One not typed before goes on the budget line it names,
 * rather than on the one above it (the audit of 2026-12-26: steel stood as wages). A line already priced keeps its own. */
export function describeLine(
  c: Calculation,
  line: CalculationLine,
  text: string,
  known: ReadonlyMap<string, KnownItem>,
): Partial<{ text: string; unit: string; unitCost: string; budgetLine: string | null }> {
  if (line.kind !== "item" || line.unitCost !== "0") return { text };
  const found = known.get(itemKey(text));
  // One typed before in an estimate without these budget lines is on none of them, and goes on the one it names too.
  const onLine = c.budgetLines.some((b) => b.number === found?.budgetLine) ? found?.budgetLine : budgetLineFor(c.budgetLines, text);
  return { text, ...(found ? { unit: found.unit, unitCost: found.unitCost } : {}), ...(onLine ? { budgetLine: onLine } : {}) };
}

/** A new line for a type, as the one above it: its unit and budget line, so a run of similar lines is typed, not set. */
export function nextItem(c: Calculation, groupId: string): ItemLine {
  const line = newItem(c.budgetLines);
  const above = c.groups.find((g) => g.id === groupId)?.lines.at(-1);
  if (!above) return line;
  return { ...line, unit: above.kind === "item" ? above.unit : line.unit, budgetLine: above.budgetLine };
}

/** The fields of an item line, in the order the page and a sheet have them. */
export const ITEM_COLUMNS = ["text", "quantity", "unit", "unitCost"] as const;
export type ItemColumn = (typeof ITEM_COLUMNS)[number];

/** Cells copied from a spreadsheet, as rows of their text; null for plain text, which belongs in the one field. */
export function copiedCells(text: string): string[][] | null {
  const clean = text.replace(/\r\n?/g, "\n").replace(/\n+$/, "");
  if (!/[\t\n]/.test(clean)) return null;
  return clean.split("\n").map((row) => row.split("\t").map((cell) => cell.trim()));
}

/**
 * Rows copied from a spreadsheet put in a type's lines, from the line and field they were pasted in and down: over the lines
 * that are there, and as new ones past the last. The cells fall in the page's own order (description, quantity, unit, unit
 * cost); with three from the description on and a number as the third, the unit is the one left out. Empty rows, and a first
 * row of heads over the numbers, aren't lines. Answers how many rows it took, and how many of their numbers it couldn't read
 * (those fields keep what they had).
 */
export function pasteLines(
  c: Calculation,
  groupId: string,
  lineId: string,
  from: ItemColumn,
  cells: readonly (readonly string[])[],
  lang: Lang,
  known: ReadonlyMap<string, KnownItem>,
): { readonly calculation: Calculation; readonly rows: number; readonly unread: number } {
  const group = c.groups.find((g) => g.id === groupId);
  const start = group?.lines.findIndex((l) => l.id === lineId) ?? -1;
  if (!group || start < 0) return { calculation: c, rows: 0, unread: 0 };
  const read = (field: "quantity" | "unitCost", text: string) =>
    parseFieldExpression(field, text.replace(/\s*(kr\.?|dkk)\s*/giu, "").replace(/(?<=\d)[ \u00a0](?=\d)/gu, ""), lang);
  const first = ITEM_COLUMNS.indexOf(from);
  const filled = cells.filter((row) => row.some((cell) => cell !== ""));
  const lacksUnit =
    from === "text" &&
    filled.every((row) => (row[3] ?? "") === "") &&
    filled.some((row) => /\d/.test(row[2] ?? "") && read("unitCost", row[2] ?? "").ok);
  const columns: readonly ItemColumn[] = lacksUnit ? ["text", "quantity", "unitCost"] : ITEM_COLUMNS.slice(first);
  const at = columns.indexOf("quantity");
  const isHead = (row: readonly string[] | undefined) =>
    row !== undefined &&
    filled.length > 1 &&
    at >= 0 &&
    (row[at] ?? "") !== "" &&
    !/\d/.test(row[at] ?? "") &&
    /\d/.test(filled[1]?.[at] ?? "");
  const rows = isHead(filled[0]) ? filled.slice(1) : filled;
  let next = c;
  let unread = 0;
  let row = start;
  for (const cells of rows) {
    const lines = () => next.groups.find((g) => g.id === groupId)?.lines ?? [];
    // A percent line keeps its place: a row of quantity and price is nothing to it.
    while (lines()[row]?.kind === "percent") row += 1;
    // A row of its own, not typed on from the one above: on the budget line it names, or on none.
    if (!lines()[row]) next = addLine(next, groupId, { ...nextItem(next, groupId), budgetLine: newItem(next.budgetLines).budgetLine });
    const line = lines()[row];
    if (!line) break;
    const patch: { -readonly [K in keyof ItemLine]?: ItemLine[K] } = {};
    for (const [i, column] of columns.entries()) {
      const cell = cells[i] ?? "";
      if (cell === "") continue;
      if (column === "text") Object.assign(patch, describeLine(next, line, plain(cell, CALCULATION_TEXT), known));
      else if (column === "unit") patch.unit = plain(cell, CALCULATION_UNIT);
      else {
        const got = read(column, cell);
        if (got.ok) patch[column] = got.amount;
        else unread += 1;
      }
    }
    const { id: _id, kind: _kind, ...own } = patch;
    next = updateLine(next, groupId, line.id, own);
    row += 1;
  }
  return { calculation: next, rows: rows.length, unread };
}
