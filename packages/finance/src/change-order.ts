import { BUDGET_NUMBER, boundedDecimal, type CalculationProblem, isObject, Reader } from "./calculation.ts";
import { Dec } from "./decimal.ts";
import { type Figure, known, unknown } from "./figure.ts";
import { CURRENCIES, type Currency } from "./money.ts";

// An aftaleseddel, a change order (module 4): a change to what a project is sold, agreed with the customer. What the
// customer pays for it (below 0 for a deduction) and what it costs, by budget line, as a record of the organization's
// store (ADR-0010). Until it is signed it says where it stands (plan §3.1's states): being worked out, submitted to the
// customer, disputed, rejected or withdrawn. Signed, it is approved in the store, with who recorded that, in which role
// and how it was agreed (FIN-002), and frozen from then on. Only a signed one counts as sold (FIN-007); one submitted or
// disputed is shown beside that, never in it (plan §2.2). Its number is how the parties name it, one per project.
//
// Amounts are DKK excluding VAT, to the øre, as decimal strings. The figures (cost, DB, DG) are worked out here, as the
// portal does on saving, never taken from the client.

export const CHANGE_ORDER_FORMAT = 1;
/** Bumped if the figures are worked out differently, so a stored change order says which rules its figures came from. */
export const CHANGE_ORDER_ENGINE = "omnie-change-order-1";

export const CHANGE_ORDER_LIMITS = {
  /** Its number as the parties write it: "3", "AS-03", "T 12". */
  number: 20,
  /** What is agreed, in a few paragraphs. */
  description: 4000,
  lines: 200,
  name: 200,
} as const;

/** Where an unsigned change order stands. Signed is the store's approval, not a state of the body. */
export type ChangeOrderState = "draft" | "submitted" | "disputed" | "rejected" | "withdrawn";
const STATES: readonly ChangeOrderState[] = ["draft", "submitted", "disputed", "rejected", "withdrawn"];
/** Decided against: never signed, never counted. */
const CLOSED_STATES: readonly ChangeOrderState[] = ["rejected", "withdrawn"];
/** With the customer, not decided yet: shown beside what is sold, never in it. */
const PENDING_STATES: readonly ChangeOrderState[] = ["submitted", "disputed"];

export interface ChangeOrderLine {
  /** The budget line it costs on, as the budget has it ("1", "12", "2.1"). */
  readonly number: string;
  readonly name: string;
  /** What it costs there, DKK excl. VAT, to the øre. Below 0 where the change saves cost. */
  readonly cost: string;
}

export interface ProjectChangeOrder {
  readonly format: typeof CHANGE_ORDER_FORMAT;
  readonly currency: Currency;
  /** How the parties name it, one per project. */
  readonly number: string;
  /** Where it stands until it is signed. */
  readonly state: ChangeOrderState;
  /** What is agreed: the work added, changed or left out. */
  readonly description: string;
  /** What the customer pays for it, excl. VAT. Below 0 for a deduction. */
  readonly revenue: string;
  /** What it costs, by budget line. None for a change to the price alone. */
  readonly lines: readonly ChangeOrderLine[];
}

export interface ChangeOrderFigures {
  readonly engine: typeof CHANGE_ORDER_ENGINE;
  /** The lines' costs together. */
  readonly cost: Dec;
  /** DB: revenue − cost. */
  readonly margin: Dec;
  /** DG in percent: margin / revenue × 100. Unknown for a revenue of 0. */
  readonly ratio: Figure<Dec>;
}

export type ReadChangeOrder =
  | { readonly ok: true; readonly order: ProjectChangeOrder; readonly figures: ChangeOrderFigures }
  | { readonly ok: false; readonly problems: readonly CalculationProblem[] };

const AMOUNT = boundedDecimal(15, 2, true);
const HUNDRED = new Dec(100);

/** Reads a change order from a record's body (parsed JSON). Any `figures` it carries are ignored: they are worked out
 * again. */
export function readChangeOrder(body: unknown): ReadChangeOrder {
  const r = new Reader();
  if (!isObject(body)) return { ok: false, problems: [{ path: "", problem: "unknown" }] };
  r.only(body, ["format", "currency", "number", "state", "description", "revenue", "lines", "figures"], "");
  if (body.format !== CHANGE_ORDER_FORMAT) r.fail("format", body.format === undefined ? "missing" : "unknown");
  const currency = body.currency;
  if (typeof currency !== "string" || !Object.hasOwn(CURRENCIES, currency)) r.fail("currency", "unknown");
  const number = r.text(body, "number", "", CHANGE_ORDER_LIMITS.number);
  if (number === "" && !r.problems.some((p) => p.path === "number")) r.fail("number", "missing");
  const state = body.state;
  if (typeof state !== "string" || !(STATES as readonly string[]).includes(state))
    r.fail("state", state === undefined ? "missing" : "unknown");
  const description = r.text(body, "description", "", CHANGE_ORDER_LIMITS.description, true, true);
  const revenue = r.decimal(body, "revenue", "", AMOUNT);

  const lines: ChangeOrderLine[] = [];
  const numbers = new Set<string>();
  for (const [i, raw] of r.list(body, "lines", "", CHANGE_ORDER_LIMITS.lines).entries()) {
    const path = `lines.${i}.`;
    if (!isObject(raw)) {
      r.fail(path.slice(0, -1), "unknown");
      continue;
    }
    r.only(raw, ["number", "name", "cost"], path);
    const line = typeof raw.number === "string" && BUDGET_NUMBER.test(raw.number) ? raw.number : null;
    if (line === null) {
      r.fail(`${path}number`, raw.number === undefined ? "missing" : "not-text");
      continue;
    }
    if (numbers.has(line)) r.fail(`${path}number`, "duplicate");
    numbers.add(line);
    lines.push({ number: line, name: r.text(raw, "name", path, CHANGE_ORDER_LIMITS.name), cost: r.decimal(raw, "cost", path, AMOUNT) });
  }

  if (r.problems.length > 0) return { ok: false, problems: r.problems };
  const order: ProjectChangeOrder = {
    format: CHANGE_ORDER_FORMAT,
    currency: currency as Currency,
    number,
    state: state as ChangeOrderState,
    description,
    revenue,
    lines,
  };
  return { ok: true, order, figures: changeOrderFigures(order) };
}

/** The figures of a change order that `readChangeOrder` accepted. */
export function changeOrderFigures(o: ProjectChangeOrder): ChangeOrderFigures {
  const cost = o.lines.reduce((sum, l) => sum.plus(l.cost), new Dec(0));
  const revenue = new Dec(o.revenue);
  const margin = revenue.minus(cost);
  return {
    engine: CHANGE_ORDER_ENGINE,
    cost,
    margin,
    ratio: revenue.isZero() ? unknown("zero-revenue") : known(margin.div(revenue).times(HUNDRED)),
  };
}

export interface StoredChangeOrderFigures {
  readonly engine: typeof CHANGE_ORDER_ENGINE;
  readonly cost: string;
  readonly margin: string;
  /** Null where it isn't known (a revenue of 0). */
  readonly ratio: string | null;
}

const text = (d: Dec): string => {
  const r = d.toDecimalPlaces(12, Dec.ROUND_HALF_UP);
  return r.isZero() ? "0" : r.toFixed();
};

export function storedChangeOrderFigures(f: ChangeOrderFigures): StoredChangeOrderFigures {
  return { engine: f.engine, cost: text(f.cost), margin: text(f.margin), ratio: f.ratio.known ? text(f.ratio.value) : null };
}

// ── Checked against the project's other change orders ─────────────────────────────────────────────────────────────────

export type ChangeOrderProblem =
  /** Another of the project's change orders has its number: the parties would not know which is meant. */
  | "number-taken"
  /** Signing one that is rejected or withdrawn: it was decided against. Reopened (its state set back), it can be. */
  | "closed";

/** Every ChangeOrderProblem, to tell one from what isn't (an answer read over the network). */
export const CHANGE_ORDER_PROBLEMS: readonly ChangeOrderProblem[] = ["number-taken", "closed"];

/** A number as the parties would read it: "AS-3", "as-3" and " AS-3 " are one. */
export const sameNumber = (a: string, b: string): boolean =>
  a.normalize("NFC").trim().toLocaleLowerCase("da") === b.normalize("NFC").trim().toLocaleLowerCase("da");

/** Why a change order can't be kept, or signed (`signing`), as the project's other change orders are (`others`: each
 * one's ID and number; the change order itself among them is left out by `id`, null for a new one), or null where it
 * can. The portal checks this on every create, save and approval; the store keeps what it is given, so the check is
 * here, once, for both. */
export function changeOrderProblem(
  order: ProjectChangeOrder,
  id: string | null,
  others: readonly { readonly id: string; readonly number: string }[],
  signing = false,
): ChangeOrderProblem | null {
  if (others.some((o) => o.id !== id && sameNumber(o.number, order.number))) return "number-taken";
  return signing && CLOSED_STATES.includes(order.state) ? "closed" : null;
}

export interface ChangeOrderTotal {
  readonly count: number;
  readonly revenue: Dec;
  readonly cost: Dec;
  /** DB: revenue − cost. */
  readonly margin: Dec;
}

/** A project's change orders together: those signed, which are sold (FIN-007), and those submitted or disputed, which
 * are with the customer and shown beside what is sold, never in it (plan §2.2). One being worked out, rejected or
 * withdrawn is in neither. `record` is the store's state: approved is signed, whatever the body's state says. */
export function changeOrderTotals(orders: readonly { readonly record: "draft" | "approved"; readonly order: ProjectChangeOrder }[]): {
  readonly signed: ChangeOrderTotal;
  readonly pending: ChangeOrderTotal;
} {
  const total = (some: readonly ProjectChangeOrder[]): ChangeOrderTotal => {
    const revenue = some.reduce((sum, o) => sum.plus(o.revenue), new Dec(0));
    const cost = some.reduce((sum, o) => sum.plus(changeOrderFigures(o).cost), new Dec(0));
    return { count: some.length, revenue, cost, margin: revenue.minus(cost) };
  };
  return {
    signed: total(orders.filter((o) => o.record === "approved").map((o) => o.order)),
    pending: total(orders.filter((o) => o.record !== "approved" && PENDING_STATES.includes(o.order.state)).map((o) => o.order)),
  };
}
