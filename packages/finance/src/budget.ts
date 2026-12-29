import {
  BUDGET_NUMBER,
  boundedDecimal,
  type Calculation,
  type CalculationFigures,
  type CalculationProblem,
  isObject,
  Reader,
} from "./calculation.ts";
import { type ProjectChangeOrder, readChangeOrder } from "./change-order.ts";
import { Dec } from "./decimal.ts";
import { type Figure, known, unknown } from "./figure.ts";
import { CURRENCIES, type Currency } from "./money.ts";

// A project's budget (module 3): what the project is sold for and what it may cost, line by line, as a record of the
// organization's store (ADR-0010). The first is made from the calculation the project was sold on, once that is
// approved: its cost per budget line and its price. Approved, it is the original project budget (plan §2.1,
// "Oprindeligt projektbudget"), frozen. Every change after that is a revision: a new budget record that names the
// approved budget it revises and says why. Approved, it is the project's budget ("Godkendt budget"). So the chain from
// what was sold to what is budgeted now is kept whole, each link frozen, each with who approved it and why (FIN-001,
// FIN-002).
//
// A budget names the signed change orders it takes in (module 4), each at the version that was signed: a revision that
// takes one in adds its price to the revenue and its cost to the lines, and the revisions after it name it too. So the
// budget in force says which change orders it holds, and a signed one it doesn't hold is found.
//
// Amounts are DKK excluding VAT, to the øre, as decimal strings. The figures (cost, DB, DG) are worked out here, as the
// portal does on saving, never taken from the client.

export const BUDGET_FORMAT = 1;
/** Bumped if the figures are worked out differently, so a stored budget says which rules its figures came from. */
export const BUDGET_ENGINE = "omnie-budget-1";

export const BUDGET_LIMITS = {
  lines: 200,
  name: 200,
  /** Why a revision is made: a sentence or a few, with line breaks. */
  reason: 2000,
  /** The signed change orders a budget takes in, over the project's life. */
  changeOrders: 1000,
} as const;

/** The first budget, from the sold calculation, or a revision of the budget approved before it. */
export type BudgetStage = "original" | "revision";

/** The approved record a budget is made from: the sold calculation (an original), or the budget it revises. */
export interface BudgetBasis {
  readonly kind: "calculation" | "budget";
  readonly id: string;
  readonly version: number;
}

export interface ProjectBudgetLine {
  /** The budget line's number, as the calculation and the Budgetark have it ("1", "12", "2.1"). */
  readonly number: string;
  readonly name: string;
  /** What it may cost, DKK excl. VAT, to the øre. Below 0 only for a deduction. */
  readonly cost: string;
}

/** A signed change order a budget takes in: its record, at the version that was signed. */
export interface ChangeOrderRef {
  readonly id: string;
  readonly version: number;
}

export interface ProjectBudget {
  readonly format: typeof BUDGET_FORMAT;
  readonly currency: Currency;
  readonly stage: BudgetStage;
  readonly basis: BudgetBasis;
  /** What the project is sold for, excl. VAT: the contract sum, with the additions approved so far. */
  readonly revenue: string;
  readonly lines: readonly ProjectBudgetLine[];
  /** Why: required for a revision ("Tillæg 1, ekstra altan"); empty or a note for an original. */
  readonly reason: string;
  /** The signed change orders it takes in, each once, those its basis took in too (module 4). Absent where there are
   * none, as in every budget kept before change orders were, so those read and are written as they were. */
  readonly changeOrders?: readonly ChangeOrderRef[];
}

export interface BudgetFigures {
  readonly engine: typeof BUDGET_ENGINE;
  /** The lines' costs together. */
  readonly cost: Dec;
  /** DB: revenue − cost. */
  readonly margin: Dec;
  /** DG in percent: margin / revenue × 100. Unknown for a revenue of 0. */
  readonly ratio: Figure<Dec>;
}

export type ReadBudget =
  | { readonly ok: true; readonly budget: ProjectBudget; readonly figures: BudgetFigures }
  | { readonly ok: false; readonly problems: readonly CalculationProblem[] };

const REVENUE = boundedDecimal(15, 2, false);
const COST = boundedDecimal(15, 2, true);
const RECORD_ID = /^[0-9a-f-]{36}$/;
const HUNDRED = new Dec(100);

/** Reads a budget from a record's body (parsed JSON). Any `figures` it carries are ignored: they are worked out again. */
export function readBudget(body: unknown): ReadBudget {
  const r = new Reader();
  if (!isObject(body)) return { ok: false, problems: [{ path: "", problem: "unknown" }] };
  r.only(body, ["format", "currency", "stage", "basis", "revenue", "lines", "reason", "changeOrders", "figures"], "");
  if (body.format !== BUDGET_FORMAT) r.fail("format", body.format === undefined ? "missing" : "unknown");
  const currency = body.currency;
  if (typeof currency !== "string" || !Object.hasOwn(CURRENCIES, currency)) r.fail("currency", "unknown");
  const stage = body.stage;
  if (stage !== "original" && stage !== "revision") r.fail("stage", stage === undefined ? "missing" : "unknown");
  const basis = readBasis(r, body.basis);
  if (basis && stage === "original" && basis.kind !== "calculation") r.fail("basis.kind", "unknown");
  if (basis && stage === "revision" && basis.kind !== "budget") r.fail("basis.kind", "unknown");
  const revenue = r.decimal(body, "revenue", "", REVENUE);

  const lines: ProjectBudgetLine[] = [];
  const numbers = new Set<string>();
  for (const [i, raw] of r.list(body, "lines", "", BUDGET_LIMITS.lines).entries()) {
    const path = `lines.${i}.`;
    if (!isObject(raw)) {
      r.fail(path.slice(0, -1), "unknown");
      continue;
    }
    r.only(raw, ["number", "name", "cost"], path);
    const number = typeof raw.number === "string" && BUDGET_NUMBER.test(raw.number) ? raw.number : null;
    if (number === null) {
      r.fail(`${path}number`, raw.number === undefined ? "missing" : "not-text");
      continue;
    }
    if (numbers.has(number)) r.fail(`${path}number`, "duplicate");
    numbers.add(number);
    lines.push({ number, name: r.text(raw, "name", path, BUDGET_LIMITS.name), cost: r.decimal(raw, "cost", path, COST) });
  }
  const reason = r.text(body, "reason", "", BUDGET_LIMITS.reason, true, true);
  if (stage === "revision" && reason === "" && !r.problems.some((p) => p.path === "reason")) r.fail("reason", "missing");
  const changeOrders = body.changeOrders === undefined ? [] : readRefs(r, body);

  if (r.problems.length > 0 || !basis || (stage !== "original" && stage !== "revision")) return { ok: false, problems: r.problems };
  const budget: ProjectBudget = withRefs(
    { format: BUDGET_FORMAT, currency: currency as Currency, stage, basis, revenue, lines, reason },
    changeOrders,
  );
  return { ok: true, budget, figures: budgetFigures(budget) };
}

/** The change orders a budget names: each a record's ID and a version, once. */
function readRefs(r: Reader, body: Record<string, unknown>): ChangeOrderRef[] {
  const refs: ChangeOrderRef[] = [];
  const ids = new Set<string>();
  for (const [i, raw] of r.list(body, "changeOrders", "", BUDGET_LIMITS.changeOrders).entries()) {
    const path = `changeOrders.${i}.`;
    if (!isObject(raw)) {
      r.fail(path.slice(0, -1), "unknown");
      continue;
    }
    r.only(raw, ["id", "version"], path);
    const { id, version } = raw;
    if (typeof id !== "string" || !RECORD_ID.test(id)) {
      r.fail(`${path}id`, id === undefined ? "missing" : "not-text");
      continue;
    }
    if (!Number.isInteger(version) || (version as number) < 1 || (version as number) > 1_000_000) {
      r.fail(`${path}version`, version === undefined ? "missing" : "out-of-range");
      continue;
    }
    if (ids.has(id)) r.fail(`${path}id`, "duplicate");
    ids.add(id);
    refs.push({ id, version: version as number });
  }
  return refs;
}

/** A budget naming these change orders: none, and the field is left out, as a budget without any always had it. */
function withRefs(b: ProjectBudget, refs: readonly ChangeOrderRef[]): ProjectBudget {
  const { changeOrders: _, ...rest } = b;
  return refs.length === 0 ? rest : { ...rest, changeOrders: refs.map((x) => ({ id: x.id, version: x.version })) };
}

function readBasis(r: Reader, raw: unknown): BudgetBasis | null {
  if (!isObject(raw)) {
    r.fail("basis", raw === undefined ? "missing" : "unknown");
    return null;
  }
  r.only(raw, ["kind", "id", "version"], "basis.");
  const kind = raw.kind;
  if (kind !== "calculation" && kind !== "budget") r.fail("basis.kind", kind === undefined ? "missing" : "unknown");
  const id = raw.id;
  if (typeof id !== "string" || !RECORD_ID.test(id)) r.fail("basis.id", id === undefined ? "missing" : "not-text");
  const version = raw.version;
  if (!Number.isInteger(version) || (version as number) < 1 || (version as number) > 1_000_000) {
    r.fail("basis.version", version === undefined ? "missing" : "out-of-range");
  }
  if (kind !== "calculation" && kind !== "budget") return null;
  if (typeof id !== "string" || !RECORD_ID.test(id) || !Number.isInteger(version) || (version as number) < 1) return null;
  return { kind, id, version: version as number };
}

/** The figures of a budget that `readBudget` accepted. */
export function budgetFigures(b: ProjectBudget): BudgetFigures {
  const cost = b.lines.reduce((sum, l) => sum.plus(l.cost), new Dec(0));
  const revenue = new Dec(b.revenue);
  const margin = revenue.minus(cost);
  return {
    engine: BUDGET_ENGINE,
    cost,
    margin,
    ratio: revenue.isZero() ? unknown("zero-revenue") : known(margin.div(revenue).times(HUNDRED)),
  };
}

export interface StoredBudgetFigures {
  readonly engine: typeof BUDGET_ENGINE;
  readonly cost: string;
  readonly margin: string;
  /** Null where it isn't known (a revenue of 0). */
  readonly ratio: string | null;
}

const text = (d: Dec): string => {
  const r = d.toDecimalPlaces(12, Dec.ROUND_HALF_UP);
  return r.isZero() ? "0" : r.toFixed();
};

export function storedBudgetFigures(f: BudgetFigures): StoredBudgetFigures {
  return { engine: f.engine, cost: text(f.cost), margin: text(f.margin), ratio: f.ratio.known ? text(f.ratio.value) : null };
}

// ── From the sold calculation ─────────────────────────────────────────────────────────────────────────────────────────

const ore = (d: Dec): string => text(d.toDecimalPlaces(2, Dec.ROUND_HALF_UP));

export type BudgetFromCalculation =
  | { readonly ok: true; readonly budget: ProjectBudget }
  /** The calculation has no price to sell at (a fixed price over a cost of 0, or a type without a price). */
  | { readonly ok: false; readonly reason: "no-price" };

/** The original budget a sold calculation makes: its price as the revenue, and its cost on each of its budget lines, to
 * the øre. Every budget line of the calculation is kept, a line with no cost too, so the budget has the firm's lines. Cost on
 * no budget line, or on one the calculation doesn't have, comes last on a line of its own, named by `rest`: a small job is
 * priced without budget lines, and an approved calculation can't be given them. */
export function budgetFromCalculation(
  calculation: Calculation,
  figures: CalculationFigures,
  basis: { readonly id: string; readonly version: number },
  rest: string,
): BudgetFromCalculation {
  if (!figures.price.known) return { ok: false, reason: "no-price" };
  const taken = new Set(calculation.budgetLines.map((l) => l.number));
  let free = 1;
  while (taken.has(String(free))) free++;
  const left = figures.undistributed.isZero() ? [] : [{ number: String(free), name: rest, cost: ore(figures.undistributed) }];
  const costs = new Map(figures.budget.map((b) => [b.number, b.cost]));
  return {
    ok: true,
    budget: {
      format: BUDGET_FORMAT,
      currency: calculation.currency,
      stage: "original",
      basis: { kind: "calculation", id: basis.id, version: basis.version },
      revenue: ore(figures.price.value),
      lines: [
        ...calculation.budgetLines.map((l) => ({ number: l.number, name: l.name, cost: ore(costs.get(l.number) ?? new Dec(0)) })),
        ...left,
      ],
      reason: "",
    },
  };
}

/** A revision of an approved budget, to be changed: its revenue and lines as they are, and a reason still to write. */
export function revisionOf(approved: ProjectBudget, basis: { readonly id: string; readonly version: number }): ProjectBudget {
  return { ...approved, stage: "revision", basis: { kind: "budget", id: basis.id, version: basis.version }, reason: "" };
}

/** A revision made from a budget that has been revised since (`basis-not-newest`), moved onto the project's newest
 * approved budget, so no one's changes are lost: what it changed from its own basis (`base`) is changed in `newest` the
 * same way. A cost and the revenue by the same amount; a name it renamed; a line it added (to one `newest` added too, its
 * cost on top) or removed. A line `newest` removed comes back only if this revision changed it, as it has it. Its reason
 * is kept. The lines are in `newest`'s order, then those it added. */
export function rebaseRevision(
  base: ProjectBudget,
  asMade: ProjectBudget,
  newest: ProjectBudget,
  basis: { readonly id: string; readonly version: number },
  orders: ReadonlyMap<string, ProjectChangeOrder> = new Map(),
): ProjectBudget {
  // A change order mine took in that the newest took in too is in the newest already: taken out of mine first, so it is
  // counted once. Where its content isn't given (`orders`), it can't be, and is counted as mine has it.
  const inNewest = new Set((newest.changeOrders ?? []).map((x) => x.id));
  const twice = (asMade.changeOrders ?? []).filter(
    (x) => inNewest.has(x.id) && !(base.changeOrders ?? []).some((y) => y.id === x.id) && orders.has(x.id),
  );
  const mine = withoutChangeOrders(
    asMade,
    twice.map((ref) => ({ ref, order: orders.get(ref.id) as ProjectChangeOrder })),
    base,
  );
  const was = new Map(base.lines.map((l) => [l.number, l]));
  const is = new Map(mine.lines.map((l) => [l.number, l]));
  const delta = (number: string): Dec => {
    const now = is.get(number);
    const before = was.get(number);
    return new Dec(now ? now.cost : "0").minus(before ? before.cost : "0");
  };
  const renamed = (number: string): string | null => {
    const now = is.get(number);
    const before = was.get(number);
    return now && (!before || now.name !== before.name) ? now.name : null;
  };
  const lines: ProjectBudgetLine[] = [];
  for (const l of newest.lines) {
    // Removed in mine: gone. Otherwise the newest's line, moved by what mine changed.
    if (was.has(l.number) && !is.has(l.number)) continue;
    lines.push({ number: l.number, name: renamed(l.number) ?? l.name, cost: text(new Dec(l.cost).plus(delta(l.number))) });
  }
  const kept = new Set(newest.lines.map((l) => l.number));
  for (const l of mine.lines) {
    if (kept.has(l.number)) continue;
    const before = was.get(l.number);
    // In the base, gone from the newest, and left alone in mine: it stays gone.
    if (before && before.cost === l.cost && before.name === l.name) continue;
    lines.push({ number: l.number, name: l.name, cost: text(new Dec(l.cost)) });
  }
  const revenue = new Dec(newest.revenue).plus(new Dec(mine.revenue).minus(base.revenue));
  // The newest's change orders, and those mine took in that it hadn't.
  const had = new Set((base.changeOrders ?? []).map((x) => x.id));
  const added = (mine.changeOrders ?? []).filter((x) => !had.has(x.id) && !inNewest.has(x.id));
  return withRefs(
    {
      ...newest,
      stage: "revision",
      basis: { kind: "budget", id: basis.id, version: basis.version },
      revenue: text(revenue),
      lines,
      reason: mine.reason,
    },
    [...(newest.changeOrders ?? []), ...added],
  );
}

// ── Signed change orders taken in ─────────────────────────────────────────────────────────────────────────────────────

/** A signed change order and its content, as a budget takes it in. */
export interface SignedChangeOrder {
  readonly ref: ChangeOrderRef;
  readonly order: ProjectChangeOrder;
}

/** The budget with these signed change orders taken in: each one's price added to the revenue and its cost to its budget
 * lines, a line the budget doesn't have added at the end with the change order's name for it; and each named. One it
 * names already is left alone, so none is counted twice; one in another currency than the budget's too, as amounts in
 * two currencies are never added. */
export function withChangeOrders(budget: ProjectBudget, taking: readonly SignedChangeOrder[]): ProjectBudget {
  const named = new Set((budget.changeOrders ?? []).map((x) => x.id));
  const fresh = taking.filter((o) => {
    if (named.has(o.ref.id) || o.order.currency !== budget.currency) return false;
    named.add(o.ref.id);
    return true;
  });
  if (fresh.length === 0) return budget;
  let revenue = new Dec(budget.revenue);
  const costs = new Map(budget.lines.map((l) => [l.number, new Dec(l.cost)]));
  const added: ProjectBudgetLine[] = [];
  for (const { order } of fresh) {
    revenue = revenue.plus(order.revenue);
    for (const l of order.lines) {
      const at = costs.get(l.number);
      if (at === undefined && !added.some((a) => a.number === l.number)) added.push({ number: l.number, name: l.name, cost: "0" });
      costs.set(l.number, (at ?? new Dec(0)).plus(l.cost));
    }
  }
  const lines = [...budget.lines, ...added].map((l) => ({ ...l, cost: text(costs.get(l.number) ?? new Dec(l.cost)) }));
  return withRefs({ ...budget, revenue: text(revenue), lines }, [...(budget.changeOrders ?? []), ...fresh.map((o) => o.ref)]);
}

/** The budget with these change orders taken out again: each one's price taken from the revenue and its cost from its
 * lines, and no longer named. A line its basis (`basis`) doesn't have, left at 0 by it, goes too. One it doesn't name is
 * left alone. */
export function withoutChangeOrders(
  budget: ProjectBudget,
  removing: readonly SignedChangeOrder[],
  basis: ProjectBudget | null,
): ProjectBudget {
  const named = new Set((budget.changeOrders ?? []).map((x) => x.id));
  const going = removing.filter((o) => named.has(o.ref.id));
  if (going.length === 0) return budget;
  let revenue = new Dec(budget.revenue);
  const costs = new Map(budget.lines.map((l) => [l.number, new Dec(l.cost)]));
  const touched = new Set<string>();
  for (const { order } of going) {
    revenue = revenue.minus(order.revenue);
    for (const l of order.lines) {
      const at = costs.get(l.number);
      if (at === undefined) continue;
      costs.set(l.number, at.minus(l.cost));
      touched.add(l.number);
    }
  }
  const before = new Set((basis?.lines ?? []).map((l) => l.number));
  const lines = budget.lines
    .filter((l) => !(touched.has(l.number) && !before.has(l.number) && (costs.get(l.number) ?? new Dec(0)).isZero()))
    .map((l) => ({ ...l, cost: text(costs.get(l.number) ?? new Dec(l.cost)) }));
  const gone = new Set(going.map((o) => o.ref.id));
  return withRefs(
    { ...budget, revenue: text(revenue), lines },
    (budget.changeOrders ?? []).filter((x) => !gone.has(x.id)),
  );
}

// ── Comparing two ─────────────────────────────────────────────────────────────────────────────────────────────────────

export interface Change {
  /** Null where it has no such figure: a line added, removed, or a DG that isn't known. */
  readonly before: Dec | null;
  readonly after: Dec | null;
  /** After − before; a line added or removed counts its whole cost. Null where either DG isn't known. */
  readonly change: Dec | null;
}

export interface LineChange extends Change {
  readonly number: string;
  /** The line's name as it is after, or before where it was removed. */
  readonly name: string;
}

export interface BudgetComparison {
  /** Every line of either, in the order of `after` and then those only `before` has. */
  readonly lines: readonly LineChange[];
  readonly revenue: Change;
  readonly cost: Change;
  readonly margin: Change;
  /** DG, the change in percentage points. */
  readonly ratio: Change;
}

const change = (before: Dec | null, after: Dec | null): Change => ({
  before,
  after,
  change: before === null && after === null ? null : (after ?? new Dec(0)).minus(before ?? new Dec(0)),
});

/** What changed from one budget to another, line by line (by number) and in total: what a revision is approved on. */
export function compareBudgets(before: ProjectBudget, after: ProjectBudget): BudgetComparison {
  const was = new Map(before.lines.map((l) => [l.number, l]));
  const is = new Set(after.lines.map((l) => l.number));
  const lines: LineChange[] = [
    ...after.lines.map((l) => {
      const old = was.get(l.number);
      return { number: l.number, name: l.name, ...change(old ? new Dec(old.cost) : null, new Dec(l.cost)) };
    }),
    ...before.lines.filter((l) => !is.has(l.number)).map((l) => ({ number: l.number, name: l.name, ...change(new Dec(l.cost), null) })),
  ];
  const b = budgetFigures(before);
  const a = budgetFigures(after);
  const ratioBefore = b.ratio.known ? b.ratio.value : null;
  const ratioAfter = a.ratio.known ? a.ratio.value : null;
  return {
    lines,
    revenue: change(new Dec(before.revenue), new Dec(after.revenue)),
    cost: change(b.cost, a.cost),
    margin: change(b.margin, a.margin),
    ratio: {
      before: ratioBefore,
      after: ratioAfter,
      change: ratioBefore === null || ratioAfter === null ? null : ratioAfter.minus(ratioBefore),
    },
  };
}

// ── What it is made from, checked against the store ───────────────────────────────────────────────────────────────────

/** The head of the record a budget names as its basis, as the store has it. */
export interface BasisHead {
  readonly kind: string;
  readonly state: "draft" | "approved";
  /** The head's version: an approved record is frozen at it. */
  readonly version: number;
  readonly project: string | null;
}

export type BasisProblem =
  /** No such record. */
  | "basis-missing"
  /** It isn't approved, or not at the version named: a budget is made only from what was sold or approved. */
  | "basis-not-approved"
  /** It belongs to another project. */
  | "basis-other-project"
  /** An original for a project that already has an approved budget: that one is to be revised. */
  | "budget-exists"
  /** A revision of a budget that isn't the project's newest approved one: it would fork the chain. */
  | "basis-not-newest"
  /** A change order it names that isn't the project's (module 4). */
  | "change-order-missing"
  /** A change order it names that isn't signed, or not at the version named: only what the customer signed is sold. */
  | "change-order-unsigned"
  /** A change order it names in another currency than the budget's: amounts in two currencies are never added. */
  | "change-order-currency";

const BASIS: Readonly<Record<BasisProblem, true>> = {
  "basis-missing": true,
  "basis-not-approved": true,
  "basis-other-project": true,
  "budget-exists": true,
  "basis-not-newest": true,
  "change-order-missing": true,
  "change-order-unsigned": true,
  "change-order-currency": true,
};
/** Every BasisProblem, to tell one from what isn't (an answer read over the network). */
export const BASIS_PROBLEMS = Object.keys(BASIS) as readonly BasisProblem[];

/** The project's budget now: of its approved budgets, the one no other approved budget revises (the chain's end), found
 * by what each revises, never by a clock, which two approvals can share. `revises` is the ID of the budget each one
 * revises (null for an original). Where the chain has more than one end (it can't, by `basisProblem`, but a store is
 * read as it is), the one approved last. */
export function newestApproved<T extends { readonly id: string; readonly approvedAt: string | null; readonly revises: string | null }>(
  approved: readonly T[],
): T | null {
  const revised = new Set(approved.flatMap((b) => (b.revises === null ? [] : [b.revises])));
  const ends = approved.filter((b) => !revised.has(b.id));
  return ends.reduce<T | null>((a, b) => (a === null || (b.approvedAt ?? "") > (a.approvedAt ?? "") ? b : a), null);
}

/** Why a budget can't be kept for `project` with the basis it names, or null where it can. `basis` is the head of the
 * record it names (null if there is none); `newest` the project's newest approved budget (null if it has none). The
 * portal checks this on every save; the store keeps what it is given, so the check is here, once, for both. */
export function basisProblem(
  budget: ProjectBudget,
  project: string,
  basis: BasisHead | null,
  newest: { readonly id: string } | null,
): BasisProblem | null {
  if (!basis || basis.kind !== budget.basis.kind) return "basis-missing";
  if (basis.state !== "approved" || basis.version !== budget.basis.version) return "basis-not-approved";
  // A sold calculation may have been made before the project had a number; a budget's own basis is always the project's.
  if (budget.stage === "original" ? basis.project !== null && basis.project !== project : basis.project !== project) {
    return "basis-other-project";
  }
  if (budget.stage === "original") return newest ? "budget-exists" : null;
  return newest?.id === budget.basis.id ? null : "basis-not-newest";
}

/** A record a budget names as a change order, as the store has it: its head, and its body at the head's version. */
export interface NamedRecord {
  readonly head: BasisHead;
  readonly body: unknown;
}

/** Why a budget can't name the change orders it names for `project`, or null where it can: each must be the project's,
 * signed, at the version that was signed, in the budget's currency. `found` are the records it names, by ID, as the store
 * has them (null or absent for one it hasn't). The portal checks this with `basisProblem`, on every save and approval. */
export function changeOrdersProblem(
  budget: ProjectBudget,
  project: string,
  found: ReadonlyMap<string, NamedRecord | null>,
): BasisProblem | null {
  for (const ref of budget.changeOrders ?? []) {
    const it = found.get(ref.id) ?? null;
    if (it?.head.kind !== "change-order" || it.head.project !== project) return "change-order-missing";
    if (it.head.state !== "approved" || it.head.version !== ref.version) return "change-order-unsigned";
    // Kept as it was read on writing, so it reads; one that doesn't isn't a change order the budget can name.
    const read = readChangeOrder(it.body);
    if (!read.ok) return "change-order-missing";
    if (read.order.currency !== budget.currency) return "change-order-currency";
  }
  return null;
}
