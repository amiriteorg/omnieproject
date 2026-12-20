import { Dec, MAX_INTEGER_DIGITS } from "./decimal.ts";
import { type Figure, known, unknown } from "./figure.ts";
import { CURRENCIES, type Currency } from "./money.ts";

// The sales calculation (module 1): what a job costs, built up from groups of lines, and what to charge for it. A
// group is a type of unit (a balcony type, say) counted some number of times, or shared costs counted once. A line is a
// quantity at a unit cost, or a percentage of the group's other lines (a surcharge). The price follows the cost by a
// rule: a markup factor, a target contribution ratio (DG), or a fixed amount. Each line can be put on a line of the
// project budget, and what isn't put on one is the difference the calculation shows until it is 0.
//
// Exact throughout. The inputs are bounded (below), and a line's cost times a count, summed, can still need some 42
// digits: more than the 34 the package's money works in. So the calculation works in 64 (`Exact`), where nothing within
// the bounds is ever rounded except a price, on purpose, and only figures that fit an Omnie amount (18 integer digits)
// are accepted (`readCalculation`). Amounts are excluding VAT, as profitability is (plan §2.2).

/** The format of a calculation's body, as the organization store keeps it (ADR-0010). Bumped only with a reader for
 * the old format. */
export const CALCULATION_FORMAT = 1;

/** The calculation's own working precision: 64 digits, half up, the package's rounding. Exported for the tests. */
export const Exact = Dec.clone({ precision: 64 });
/** The rules that turned a calculation's inputs into its figures; kept with the figures, so a frozen calculation says
 * which rules produced it (FIN-012). Bumped whenever a rule here changes. */
export const CALCULATION_ENGINE = "calc-1";

export const ROUNDING_STEPS = ["0.01", "1", "10", "100", "1000"] as const;
export type RoundingStep = (typeof ROUNDING_STEPS)[number];

export type PriceRule =
  /** Price = cost × factor (gearing). */
  | { readonly rule: "markup"; readonly factor: string; readonly roundTo: RoundingStep }
  /** Price = cost / (1 − percent / 100): the price at which DG is `percent`. */
  | { readonly rule: "margin"; readonly percent: string; readonly roundTo: RoundingStep }
  /** A price agreed: each group's unit price is its share of it. */
  | { readonly rule: "fixed"; readonly amount: string; readonly roundTo: RoundingStep };

export interface BudgetLine {
  /** The project budget's line number, as the Budgetark has it ("1", "1030"). */
  readonly number: string;
  readonly name: string;
}

export type CalculationLine =
  | {
      readonly id: string;
      readonly kind: "item";
      readonly text: string;
      readonly quantity: string;
      /** "m", "stk", "time": said, never calculated with. */
      readonly unit: string;
      readonly unitCost: string;
      /** The budget line it goes on, or null: not on one yet. */
      readonly budgetLine: string | null;
    }
  | {
      readonly id: string;
      readonly kind: "percent";
      readonly text: string;
      /** Percent of the group's item lines (one unit's worth). */
      readonly percent: string;
      readonly budgetLine: string | null;
    };

export interface CalculationGroup {
  readonly id: string;
  readonly name: string;
  /** How many units of it: a whole number. Shared costs are a group counted once. */
  readonly count: string;
  /** What one unit is ("m²", "lbm", "sæt"), as the offer says it after the count. Absent: a piece ("stk."). */
  readonly unit?: string;
  readonly lines: readonly CalculationLine[];
  /** What the offer says under its name (module 2): what the customer gets. Absent where there is nothing to say. */
  readonly description?: string;
}

/** What the customer is told (module 2): the offer's words, beside the figures. Nothing here is a cost, and no price is
 * typed: the offer's prices are the calculation's figures. Absent from a calculation until someone writes one. */
export interface OfferText {
  /** The offer's title; empty, the calculation's own. */
  readonly title: string;
  /** The letter's opening. A line break starts a new paragraph. */
  readonly intro: string;
  /** How many days the offer holds from its date: 1 to 365. */
  readonly validDays: number;
  /** VAT in percent of the price: 25 in Denmark. */
  readonly vatPercent: string;
  /** How the customer pays (until the payment plan, module 5). */
  readonly payment: string;
  /** What the price assumes and the standard terms it is given on (forbehold, AB 18). */
  readonly terms: string;
}

export interface Calculation {
  readonly format: typeof CALCULATION_FORMAT;
  readonly currency: Currency;
  readonly pricing: PriceRule;
  readonly budgetLines: readonly BudgetLine[];
  readonly groups: readonly CalculationGroup[];
  readonly offer?: OfferText;
}

// ---------------------------------------------------------------------------------------------------------------------
// Reading a body: every field checked, nothing assumed. What can't be read is said by its path, never guessed at.

export const CALCULATION_LIMITS = {
  groups: 50,
  linesPerGroup: 200,
  lines: 2000,
  budgetLines: 200,
  text: 200,
  unit: 20,
  id: 40,
  /** A group's description in the offer. */
  description: 1000,
} as const;

/** What an offer's words may hold: each fits the PDF it is written into (omnie_files::pdf_write). */
export const OFFER_LIMITS = {
  title: 200,
  intro: 4000,
  payment: 4000,
  terms: 8000,
  validDays: 365,
} as const;

/** A field that isn't what it must be: where (a JSON path such as `groups.0.lines.2.quantity`) and what. */
export interface CalculationProblem {
  readonly path: string;
  readonly problem: "missing" | "not-text" | "too-long" | "not-a-number" | "out-of-range" | "too-many" | "duplicate" | "unknown";
}

export type ReadCalculation =
  /** With its figures, already worked out to check their size: no need to calculate again. */
  | { readonly ok: true; readonly calculation: Calculation; readonly figures: CalculationFigures }
  | { readonly ok: false; readonly problems: readonly CalculationProblem[] };

// A bounded decimal: up to `whole` integer digits and `fraction` fraction digits, a minus sign only where allowed.
// Shared with the other bodies the engine reads (budget.ts); not part of the package's exports.
export function boundedDecimal(whole: number, fraction: number, negative: boolean): RegExp {
  const sign = negative ? "-?" : "";
  const frac = fraction > 0 ? `(\\.\\d{1,${fraction}})?` : "";
  return new RegExp(`^${sign}(0|[1-9]\\d{0,${whole - 1}})${frac}$`);
}

// The bounds that keep every figure exact: a line's cost is at most 17 integer and 8 fraction digits, times a count of
// at most 6 digits, summed over at most 2,000 lines: well inside 34 digits.
const QUANTITY = boundedDecimal(7, 4, false);
const UNIT_COST = boundedDecimal(10, 4, true);
const PERCENT = boundedDecimal(4, 2, true);
const COUNT = /^(0|[1-9]\d{0,5})$/;
const FACTOR = boundedDecimal(3, 6, false);
const AMOUNT = boundedDecimal(15, 2, false);
const VAT = boundedDecimal(3, 2, false);
const ID = /^[A-Za-z0-9_-]{1,40}$/;
export const BUDGET_NUMBER = /^[A-Za-z0-9.-]{1,12}$/;
// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what is refused
const CONTROL = /[\u0000-\u001f\u007f]/;
// The same, but for the line feed that starts a paragraph.
// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what is refused
const CONTROL_BUT_LINE_FEED = /[\u0000-\u0009\u000b-\u001f\u007f]/;

export type Json = Record<string, unknown>;
export const isObject = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);

export class Reader {
  readonly problems: CalculationProblem[] = [];
  fail(path: string, problem: CalculationProblem["problem"]): void {
    if (this.problems.length < 50) this.problems.push({ path, problem });
  }
  /** Refuses keys the format doesn't have: what a client sends is either kept or refused, never dropped unsaid. */
  only(o: Json, allowed: readonly string[], path: string): void {
    for (const key of Object.keys(o)) if (!allowed.includes(key)) this.fail(`${path}${key}`, "unknown");
  }
  text(o: Json, key: string, path: string, max: number, optional = false, paragraphs = false): string {
    const v = o[key];
    if (v === undefined && optional) return "";
    if (v === undefined) {
      this.fail(`${path}${key}`, "missing");
      return "";
    }
    if (typeof v !== "string" || (paragraphs ? CONTROL_BUT_LINE_FEED : CONTROL).test(v)) {
      this.fail(`${path}${key}`, "not-text");
      return "";
    }
    if (v.length > max) {
      this.fail(`${path}${key}`, "too-long");
      return "";
    }
    return v.trim();
  }
  decimal(o: Json, key: string, path: string, shape: RegExp, check?: (d: Dec) => boolean): string {
    const v = o[key];
    if (typeof v !== "string" || !shape.test(v)) {
      this.fail(`${path}${key}`, v === undefined ? "missing" : "not-a-number");
      return "0";
    }
    if (check && !check(new Dec(v))) {
      this.fail(`${path}${key}`, "out-of-range");
      return "0";
    }
    return v === "-0" ? "0" : v;
  }
  id(o: Json, key: string, path: string, seen: Set<string>): string {
    const v = o[key];
    if (typeof v !== "string" || !ID.test(v)) {
      this.fail(`${path}${key}`, v === undefined ? "missing" : "not-text");
      return "";
    }
    if (seen.has(v)) this.fail(`${path}${key}`, "duplicate");
    seen.add(v);
    return v;
  }
  budgetLine(o: Json, path: string): string | null {
    const v = o.budgetLine;
    if (v === null || v === undefined) return null;
    if (typeof v !== "string" || !BUDGET_NUMBER.test(v)) {
      this.fail(`${path}budgetLine`, "not-text");
      return null;
    }
    return v;
  }
  list(o: Json, key: string, path: string, max: number): readonly unknown[] {
    const v = o[key];
    if (!Array.isArray(v)) {
      this.fail(`${path}${key}`, v === undefined ? "missing" : "unknown");
      return [];
    }
    if (v.length > max) {
      this.fail(`${path}${key}`, "too-many");
      return [];
    }
    return v;
  }
}

/** Reads a calculation from a record's body (parsed JSON). Any `figures` it carries are ignored: they are worked out
 * again (`calculate`), never taken from the client. */
export function readCalculation(body: unknown): ReadCalculation {
  const r = new Reader();
  if (!isObject(body)) return { ok: false, problems: [{ path: "", problem: "unknown" }] };
  r.only(body, ["format", "currency", "pricing", "budgetLines", "groups", "offer", "figures"], "");
  if (body.format !== CALCULATION_FORMAT) r.fail("format", body.format === undefined ? "missing" : "unknown");
  const currency = body.currency;
  if (typeof currency !== "string" || !Object.hasOwn(CURRENCIES, currency)) r.fail("currency", "unknown");

  const pricing = readPricing(r, body.pricing);

  const budgetLines: BudgetLine[] = [];
  const numbers = new Set<string>();
  for (const [i, raw] of r.list(body, "budgetLines", "", CALCULATION_LIMITS.budgetLines).entries()) {
    const path = `budgetLines.${i}.`;
    if (!isObject(raw)) {
      r.fail(path.slice(0, -1), "unknown");
      continue;
    }
    r.only(raw, ["number", "name"], path);
    const number = typeof raw.number === "string" && BUDGET_NUMBER.test(raw.number) ? raw.number : null;
    if (number === null) {
      r.fail(`${path}number`, raw.number === undefined ? "missing" : "not-text");
      continue;
    }
    if (numbers.has(number)) r.fail(`${path}number`, "duplicate");
    numbers.add(number);
    budgetLines.push({ number, name: r.text(raw, "name", path, CALCULATION_LIMITS.text) });
  }

  const groups: CalculationGroup[] = [];
  const ids = new Set<string>();
  let lineCount = 0;
  for (const [g, raw] of r.list(body, "groups", "", CALCULATION_LIMITS.groups).entries()) {
    const path = `groups.${g}.`;
    if (!isObject(raw)) {
      r.fail(path.slice(0, -1), "unknown");
      continue;
    }
    r.only(raw, ["id", "name", "count", "unit", "lines", "description"], path);
    const lines: CalculationLine[] = [];
    for (const [l, rawLine] of r.list(raw, "lines", path, CALCULATION_LIMITS.linesPerGroup).entries()) {
      const at = `${path}lines.${l}.`;
      if (!isObject(rawLine)) {
        r.fail(at.slice(0, -1), "unknown");
        continue;
      }
      lineCount += 1;
      const id = r.id(rawLine, "id", at, ids);
      const text = r.text(rawLine, "text", at, CALCULATION_LIMITS.text);
      const budgetLine = r.budgetLine(rawLine, at);
      if (rawLine.kind === "item") {
        r.only(rawLine, ["id", "kind", "text", "quantity", "unit", "unitCost", "budgetLine"], at);
        lines.push({
          id,
          kind: "item",
          text,
          quantity: r.decimal(rawLine, "quantity", at, QUANTITY),
          unit: r.text(rawLine, "unit", at, CALCULATION_LIMITS.unit, true),
          unitCost: r.decimal(rawLine, "unitCost", at, UNIT_COST),
          budgetLine,
        });
      } else if (rawLine.kind === "percent") {
        r.only(rawLine, ["id", "kind", "text", "percent", "budgetLine"], at);
        lines.push({ id, kind: "percent", text, percent: r.decimal(rawLine, "percent", at, PERCENT), budgetLine });
      } else {
        r.fail(`${at}kind`, rawLine.kind === undefined ? "missing" : "unknown");
      }
    }
    const description = r.text(raw, "description", path, CALCULATION_LIMITS.description, true, true);
    const unit = r.text(raw, "unit", path, CALCULATION_LIMITS.unit, true);
    groups.push({
      id: r.id(raw, "id", path, ids),
      name: r.text(raw, "name", path, CALCULATION_LIMITS.text),
      count: r.decimal(raw, "count", path, COUNT),
      ...(unit === "" ? {} : { unit }),
      lines,
      ...(description === "" ? {} : { description }),
    });
  }
  if (lineCount > CALCULATION_LIMITS.lines) r.fail("groups", "too-many");
  const offer = body.offer === undefined ? undefined : readOffer(r, body.offer);

  if (r.problems.length > 0 || pricing === null) return { ok: false, problems: r.problems };
  const calculation: Calculation = {
    format: CALCULATION_FORMAT,
    currency: currency as Currency,
    pricing,
    budgetLines,
    groups,
    ...(offer === undefined ? {} : { offer }),
  };
  // Each input is within its bounds; the figures they come to must be Omnie amounts too, or the calculation is refused
  // as too large, never rounded to fit.
  const figures = calculate(calculation);
  if (!fitsAmounts(figures)) return { ok: false, problems: [{ path: "groups", problem: "out-of-range" }] };
  return { ok: true, calculation, figures };
}

const LARGEST = new Dec(10).pow(MAX_INTEGER_DIGITS);

function fitsAmounts(f: CalculationFigures): boolean {
  const all = [
    f.cost,
    f.undistributed,
    ...[f.target, f.price, f.margin].flatMap((x) => (x.known ? [x.value] : [])),
    ...f.groups.flatMap((g) => [g.unitCost, g.cost, ...(g.price.known ? [g.price.value] : [])]),
    ...f.budget.map((b) => b.cost),
  ];
  return all.every((d) => d.abs().lt(LARGEST));
}

function readOffer(r: Reader, raw: unknown): OfferText | undefined {
  if (!isObject(raw)) {
    r.fail("offer", "unknown");
    return undefined;
  }
  r.only(raw, ["title", "intro", "validDays", "vatPercent", "payment", "terms"], "offer.");
  const days = raw.validDays;
  const validDays = typeof days === "number" && Number.isInteger(days) && days >= 1 && days <= OFFER_LIMITS.validDays ? days : 0;
  if (validDays === 0)
    r.fail("offer.validDays", days === undefined ? "missing" : typeof days === "number" ? "out-of-range" : "not-a-number");
  return {
    title: r.text(raw, "title", "offer.", OFFER_LIMITS.title),
    intro: r.text(raw, "intro", "offer.", OFFER_LIMITS.intro, false, true),
    validDays,
    vatPercent: r.decimal(raw, "vatPercent", "offer.", VAT, (d) => d.lte(100)),
    payment: r.text(raw, "payment", "offer.", OFFER_LIMITS.payment, false, true),
    terms: r.text(raw, "terms", "offer.", OFFER_LIMITS.terms, false, true),
  };
}

function readPricing(r: Reader, raw: unknown): PriceRule | null {
  if (!isObject(raw)) {
    r.fail("pricing", raw === undefined ? "missing" : "unknown");
    return null;
  }
  const key = raw.rule === "markup" ? "factor" : raw.rule === "margin" ? "percent" : "amount";
  r.only(raw, ["rule", key, "roundTo"], "pricing.");
  const roundTo = raw.roundTo;
  if (typeof roundTo !== "string" || !(ROUNDING_STEPS as readonly string[]).includes(roundTo)) {
    r.fail("pricing.roundTo", roundTo === undefined ? "missing" : "unknown");
    return null;
  }
  const step = roundTo as RoundingStep;
  if (raw.rule === "markup") {
    const factor = r.decimal(raw, "factor", "pricing.", FACTOR, (d) => d.gt(0));
    return { rule: "markup", factor, roundTo: step };
  }
  if (raw.rule === "margin") {
    // A DG of 100 % or more has no price; below -900 % isn't a calculation anyone means.
    const percent = r.decimal(raw, "percent", "pricing.", PERCENT, (d) => d.lt(100) && d.gte(-900));
    return { rule: "margin", percent, roundTo: step };
  }
  if (raw.rule === "fixed") return { rule: "fixed", amount: r.decimal(raw, "amount", "pricing.", AMOUNT), roundTo: step };
  r.fail("pricing.rule", raw.rule === undefined ? "missing" : "unknown");
  return null;
}

// ---------------------------------------------------------------------------------------------------------------------
// The figures.

export interface GroupFigures {
  readonly id: string;
  /** One unit's cost: its item lines and its percentages of them. */
  readonly unitCost: Dec;
  /** Each line's cost for one unit, in the group's order (not kept: the page shows it beside the line). */
  readonly lines: readonly Dec[];
  /** The unit cost × the count. */
  readonly cost: Dec;
  /** One unit's price, rounded to the rule's step. Unknown for a fixed price over a cost of 0 or less. */
  readonly unitPrice: Figure<Dec>;
  /** The unit price × the count. */
  readonly price: Figure<Dec>;
}

export interface BudgetLineFigures {
  readonly number: string;
  readonly cost: Dec;
  /** The price's share, in proportion to the cost, in whole minor units, so the lines add up to the price exactly. */
  readonly price: Figure<Dec>;
}

export interface CalculationFigures {
  readonly engine: typeof CALCULATION_ENGINE;
  readonly cost: Dec;
  /** The price the rule asks for, before rounding the unit prices. */
  readonly target: Figure<Dec>;
  /** What is charged: the groups' unit prices × their counts. */
  readonly price: Figure<Dec>;
  /** Price − target: what rounding the unit prices added (or took off). */
  readonly rounding: Figure<Dec>;
  /** DB: price − cost. */
  readonly margin: Figure<Dec>;
  /** DG in percent: margin / price × 100. Unknown for a price of 0 or less. */
  readonly ratio: Figure<Dec>;
  /** Price / cost: the markup factor the price comes to. Unknown for a cost of 0 or less. */
  readonly markup: Figure<Dec>;
  readonly groups: readonly GroupFigures[];
  /** The cost per budget line, in the calculation's order of budget lines. */
  readonly budget: readonly BudgetLineFigures[];
  /** Cost on no budget line, or on a number the calculation's budget lines don't have: must be 0 to be done. */
  readonly undistributed: Dec;
}

const HUNDRED = new Exact(100);

function lineCosts(group: CalculationGroup): { readonly itemsCost: Dec; readonly costs: readonly Dec[] } {
  const items = group.lines.map((l) => (l.kind === "item" ? new Exact(l.quantity).times(l.unitCost) : new Exact(0)));
  const itemsCost = items.reduce((a, b) => a.plus(b), new Exact(0));
  const costs = group.lines.map((l, i) => (l.kind === "item" ? (items[i] as Dec) : itemsCost.times(l.percent).div(HUNDRED)));
  return { itemsCost, costs };
}

function roundTo(value: Dec, step: RoundingStep): Dec {
  return value.div(step).toDecimalPlaces(0, Dec.ROUND_HALF_UP).times(step);
}

/** The figures of a calculation that `readCalculation` accepted. */
export function calculate(c: Calculation): CalculationFigures {
  const perGroup = c.groups.map((g) => ({ group: g, ...lineCosts(g) }));
  const cost = perGroup.reduce(
    (sum, { group, costs }) => sum.plus(costs.reduce((a, b) => a.plus(b), new Exact(0)).times(group.count)),
    new Exact(0),
  );

  const p = c.pricing;
  // The price of a cost by the rule, worked out with at most one division (so a price exactly on a rounding boundary
  // is exactly there): unknown for a fixed price over a cost of 0 or less, which has no proportion to share it by.
  const priceOf = (of: Dec): Figure<Dec> => {
    if (p.rule === "markup") return known(of.times(p.factor));
    if (p.rule === "margin") return known(of.times(HUNDRED).div(HUNDRED.minus(p.percent)));
    return cost.gt(0) ? known(of.times(p.amount).div(cost)) : unknown("zero-estimate");
  };
  const target: Figure<Dec> = p.rule === "fixed" ? known(new Exact(p.amount)) : priceOf(cost);

  const groups: GroupFigures[] = perGroup.map(({ group, costs }) => {
    const unitCost = costs.reduce((a, b) => a.plus(b), new Exact(0));
    const priced = priceOf(unitCost);
    const unitPrice: Figure<Dec> = priced.known ? known(roundTo(priced.value, p.roundTo)) : priced;
    return {
      id: group.id,
      unitCost,
      lines: costs,
      cost: unitCost.times(group.count),
      unitPrice,
      price: unitPrice.known ? known(unitPrice.value.times(group.count)) : unitPrice,
    };
  });
  // A fixed price over a cost of 0 or less has nothing to be shared by, even with no groups to share it over.
  const price: Figure<Dec> =
    p.rule === "fixed" && !cost.gt(0)
      ? unknown("zero-estimate")
      : groups.every((g) => g.price.known)
        ? known(groups.reduce((sum, g) => sum.plus(g.price.known ? g.price.value : 0), new Exact(0)))
        : unknown("incomplete");

  const margin: Figure<Dec> = price.known ? known(price.value.minus(cost)) : price;
  return {
    engine: CALCULATION_ENGINE,
    cost,
    target,
    price,
    rounding: price.known && target.known ? known(price.value.minus(target.value)) : unknown("incomplete"),
    margin,
    ratio: !price.known
      ? price
      : price.value.isZero()
        ? unknown("zero-revenue")
        : price.value.isNegative()
          ? unknown("negative-revenue")
          : known(price.value.minus(cost).div(price.value).times(HUNDRED)),
    markup: !price.known ? price : cost.gt(0) ? known(price.value.div(cost)) : unknown("zero-estimate"),
    groups,
    ...distribute(c, perGroup, cost, price),
  };
}

function distribute(
  c: Calculation,
  perGroup: readonly { readonly group: CalculationGroup; readonly costs: readonly Dec[] }[],
  cost: Dec,
  price: Figure<Dec>,
): { readonly budget: readonly BudgetLineFigures[]; readonly undistributed: Dec } {
  const byLine = new Map<string, Dec>(c.budgetLines.map((b) => [b.number, new Exact(0)]));
  let undistributed = new Exact(0);
  for (const { group, costs } of perGroup) {
    group.lines.forEach((line, i) => {
      const lineCost = (costs[i] as Dec).times(group.count);
      const on = line.budgetLine === null ? undefined : byLine.get(line.budgetLine);
      if (on === undefined || line.budgetLine === null) undistributed = undistributed.plus(lineCost);
      else byLine.set(line.budgetLine, on.plus(lineCost));
    });
  }
  const costs = c.budgetLines.map((b) => byLine.get(b.number) as Dec);
  const prices = price.known && undistributed.isZero() && cost.gt(0) ? share(price.value, costs, cost, c.currency) : null;
  return {
    budget: c.budgetLines.map((b, i) => ({
      number: b.number,
      cost: costs[i] as Dec,
      price: prices ? known(prices[i] as Dec) : unknown(undistributed.isZero() ? "zero-estimate" : "incomplete"),
    })),
    undistributed,
  };
}

/** `total` shared in proportion to `weights` (which sum to `whole`), in whole minor units of the currency, with the
 * units left over by rounding down going to the largest remainders (earliest first on a tie): the shares add up to
 * `total` exactly. */
function share(total: Dec, weights: readonly Dec[], whole: Dec, currency: Currency): Dec[] {
  const minor = new Exact(10).pow(CURRENCIES[currency]);
  const units = total.times(minor);
  const exact = weights.map((w) => units.times(w).div(whole));
  const floors = exact.map((e) => e.floor());
  let left = units.minus(floors.reduce((a, b) => a.plus(b), new Exact(0)));
  const order = exact.map((e, i) => ({ i, rest: e.minus(floors[i] as Dec) })).sort((a, b) => b.rest.comparedTo(a.rest) || a.i - b.i);
  const result = [...floors];
  for (const { i } of order) {
    if (left.lte(0)) break;
    result[i] = (result[i] as Dec).plus(1);
    left = left.minus(1);
  }
  return result.map((u) => u.div(minor));
}

// ---------------------------------------------------------------------------------------------------------------------
// The offer's totals (module 2): the price the figures came to, the VAT on it and the two together, to the øre.

export interface OfferTotals {
  readonly price: Dec;
  /** The price × the VAT percent, rounded half up to two decimals: what the customer pays on top. */
  readonly vat: Dec;
  readonly total: Dec;
}

export function offerTotals(price: Dec, vatPercent: string): OfferTotals {
  const vat = new Exact(price).times(vatPercent).div(HUNDRED).toDecimalPlaces(2, Dec.ROUND_HALF_UP);
  return { price, vat, total: new Exact(price).plus(vat) };
}

// ---------------------------------------------------------------------------------------------------------------------
// The figures as the store keeps them, beside the inputs: decimal strings, and null where a figure isn't known (never 0).

export interface StoredFigures {
  readonly engine: string;
  readonly cost: string;
  readonly target: string | null;
  readonly price: string | null;
  readonly rounding: string | null;
  readonly margin: string | null;
  readonly ratio: string | null;
  readonly markup: string | null;
  readonly groups: readonly {
    readonly id: string;
    readonly unitCost: string;
    readonly cost: string;
    readonly unitPrice: string | null;
    readonly price: string | null;
  }[];
  readonly budget: readonly { readonly number: string; readonly cost: string; readonly price: string | null }[];
  readonly undistributed: string;
}

// At most 12 fraction digits, as every Omnie amount: ratios such as a DG of 1/3 are rounded there, half up.
const text = (d: Dec): string => {
  const r = d.toDecimalPlaces(12, Dec.ROUND_HALF_UP);
  return r.isZero() ? "0" : r.toFixed();
};
const figure = (f: Figure<Dec>): string | null => (f.known ? text(f.value) : null);

export function storedFigures(f: CalculationFigures): StoredFigures {
  return {
    engine: f.engine,
    cost: text(f.cost),
    target: figure(f.target),
    price: figure(f.price),
    rounding: figure(f.rounding),
    margin: figure(f.margin),
    ratio: figure(f.ratio),
    markup: figure(f.markup),
    groups: f.groups.map((g) => ({
      id: g.id,
      unitCost: text(g.unitCost),
      cost: text(g.cost),
      unitPrice: figure(g.unitPrice),
      price: figure(g.price),
    })),
    budget: f.budget.map((b) => ({ number: b.number, cost: text(b.cost), price: figure(b.price) })),
    undistributed: text(f.undistributed),
  };
}
