import { numberKey } from "./commitments.ts";
import { contributionRatio } from "./contribution.ts";
import type { BudgetSteps, CostLine, EconomicCostLine, Figure, Finances, ProjectRow, SheetValue } from "./ipc.ts";
import { decimal } from "./portfolio-months.ts";
import { scaled } from "./sort.ts";

// Kalkyle: a project the way its Budgetark sets it out, one line under the other and column by column (the owner's request of
// 2026-12-25): what it was sold on, what the project budgeted, the correction since, the revised budget and what is realised.
//
//   Salgskalkyle   Budget SALG; where the sheet leaves it empty, the calculation it was sold on (lib/sold.ts)
//   Projektkalkyle Budget PROJEKT, or the budget first approved in Omnie
//   Korrektion     the revised budget less the project's, so the three always add up, an edit made in Omnie with it
//   Revideret      Revideret projekt, with Omnie's edits (lib/adjust.ts)
//   Realiseret     what e-conomic has booked, or the sheet's own Til dato
//
// The totals are the page's own key figures, so no two places say different things. Exact (BigInt over 10⁻¹² units); a cell
// that can't be read makes the sum it is in unknown, never 0 (FIN-011). Worked out here, sent nowhere.

const BLANK: SheetValue = { state: "blank" };
const ERROR: SheetValue = { state: "error" };
/** The largest sum the reading process holds, as in lib/adjust.ts. */
const LIMIT = 10n ** 30n;

const amount = (u: bigint): SheetValue => (u >= LIMIT || u <= -LIMIT ? { state: "too-large" } : { state: "amount", amount: decimal(u) });
const units = (v: SheetValue): bigint | null => (v.state === "amount" ? scaled(v.amount) : v.state === "blank" ? 0n : null);

/** `a` with `b` times `sign`: blank only where both are, unknown where either is. */
function join(a: SheetValue, b: SheetValue, sign: 1n | -1n): SheetValue {
  if (a.state === "blank" && b.state === "blank") return BLANK;
  const [x, y] = [units(a), units(b)];
  if (x === null || y === null) return a.state === "too-large" || b.state === "too-large" ? { state: "too-large" } : ERROR;
  return amount(x + sign * y);
}
const less = (a: SheetValue, b: SheetValue) => join(a, b, -1n);
const sum = (values: readonly SheetValue[]) => values.reduce((a, b) => join(a, b, 1n), BLANK);
const ofFigure = (f: Figure): SheetValue =>
  f.state === "known" ? { state: "amount", amount: f.amount } : f.reason === "overflow" ? { state: "too-large" } : BLANK;

/** The columns, in the sheet's order. */
export const STEPS = ["sold", "project", "correction", "revised", "actual"] as const;
export type Step = (typeof STEPS)[number];
export type Cells = Readonly<Record<Step, SheetValue>>;

export interface KalkyleLine {
  /** Where it is in the project's finances: the group, and the line in it. */
  readonly group: number;
  readonly line: number;
  readonly source: CostLine;
  readonly cells: Cells;
  /** The revised budget less what is realised; below 0 past it. */
  readonly rest: SheetValue;
  /** The cost types of e-conomic counted on the line though they don't have its number: said, so it can be moved. */
  readonly placed: readonly EconomicCostLine[];
}

export interface KalkyleGroup {
  readonly kind: Finances["groups"][number]["kind"];
  readonly label: string | null;
  readonly lines: readonly KalkyleLine[];
  readonly cells: Cells;
  readonly rest: SheetValue;
}

export interface KalkyleIncome {
  readonly label: string;
  readonly signed: boolean;
  readonly cells: Cells;
}

/** Where a column's figures are from. */
export type SoldFrom = "sheet" | "calculation" | "offer" | null;
export type ActualFrom = "economic" | "sheet";

export interface Kalkyle {
  readonly income: readonly KalkyleIncome[];
  readonly revenue: Cells;
  readonly groups: readonly KalkyleGroup[];
  /** What e-conomic's total has beyond the lines, so that they add up to it: the cost types no line has, each with its amount.
   * Null where everything is on a line. */
  readonly unplaced: { readonly amount: string; readonly types: readonly EconomicCostLine[] } | null;
  readonly cost: Cells;
  readonly rest: SheetValue;
  readonly db: Cells;
  /** DG in percent to one decimal, by column; none for the correction. */
  readonly dg: Readonly<Record<Exclude<Step, "correction">, string | null>>;
  readonly soldFrom: SoldFrom;
  readonly actualFrom: ActualFrom;
  /** Nothing is realised but what the project's payment plan in Omnie has marked invoiced. */
  readonly ofPlan: boolean;
  /** Whether the lines' realised figures are e-conomic's: its cost types were read. Else e-conomic gives the total only, and
   * the lines are the sheet's. */
  readonly byType: boolean;
}

/** What a project was sold on: its price and cost, and the cost on each budget line, by number. */
export interface Sold {
  readonly from: "calculation" | "offer";
  readonly revenue: SheetValue;
  readonly cost: SheetValue;
  readonly lines: ReadonlyMap<string, string>;
}

/** A budget kept in Omnie, for a project with no Budgetark: as first approved, and as it is now. */
export interface OwnBudget {
  readonly original: OwnStep;
  readonly current: OwnStep;
}
export interface OwnStep {
  readonly revenue: string;
  readonly lines: readonly { readonly number: string; readonly name: string; readonly cost: string }[];
}

/** What was read of the project in e-conomic. */
export interface Booked {
  readonly lines: readonly EconomicCostLine[] | null;
  readonly total: string | null;
  readonly netInvoiced: string | null;
}

/** The line a cost type is counted on, by the cost type's number (lib/cost-types.ts): a line's number, or its labour. */
export type Placing = ReadonlyMap<string, string>;
export const LABOUR = "labour";

const key = (number: string | null): string | null => {
  const n = number?.trim() ?? "";
  return n === "" ? null : numberKey(n);
};

/** Wages, in the words an e-conomic agreement names them by: counted on the sheet's one line for its own labour, which has
 * no number to match. */
const WAGES = /løn(?!\p{L})|lønn|\btimer\b|\bwages?\b|\blabou?r\b|\bsalar(y|ies)\b/iu;

/** The finances of a project budgeted in Omnie only, as a sheet's: every line either budget has, by number. */
export function ownFinances(budget: OwnBudget): Pick<Finances, "groups" | "total" | "totalSteps" | "income"> {
  const first = new Map(budget.original.lines.map((l) => [l.number, l]));
  const now = new Map(budget.current.lines.map((l) => [l.number, l]));
  const value = (cost: string | undefined): SheetValue => (cost === undefined ? BLANK : { state: "amount", amount: cost });
  const lines = [...new Map([...first, ...now]).values()].map((l): CostLine => {
    const revised = value(now.get(l.number)?.cost ?? (first.has(l.number) ? "0" : undefined));
    return {
      number: l.number,
      name: l.name,
      // The firm's own wages, as a calculation has them from its Budgetarks (lib/calculation.ts firmLines).
      labour: /^L\d+$/.test(l.number),
      figures: { budget: revised, toDate: BLANK, left: revised },
      steps: { project: value(first.get(l.number)?.cost) },
    };
  });
  const budgeted = sum(lines.map((l) => l.figures.budget));
  const total = { budget: budgeted, toDate: BLANK, left: budgeted };
  return {
    groups: [{ kind: "other", label: null, lines, total }],
    total,
    totalSteps: { project: sum(lines.map((l) => l.steps?.project ?? BLANK)) },
    income: [
      {
        label: "",
        cell: "",
        signed: true,
        steps: { project: value(budget.original.revenue) },
        revised: value(budget.current.revenue),
        toDate: BLANK,
      },
    ],
  };
}

/** Which line each of e-conomic's cost types is counted on: where the person put it, else the first line of its number,
 * else its wages on the sheet's one line for labour. A type on none isn't in it. */
export function placeTypes(
  lines: readonly CostLine[],
  types: readonly EconomicCostLine[],
  placing: Placing = new Map(),
): ReadonlyMap<EconomicCostLine, number> {
  const byNumber = new Map<string, number>();
  lines.forEach((l, i) => {
    const k = key(l.number);
    if (k !== null && !byNumber.has(k)) byNumber.set(k, i);
  });
  const labour = lines.flatMap((l, i) => (l.labour ? [i] : []));
  const own = labour.length === 1 ? labour[0] : undefined;
  const at = new Map<EconomicCostLine, number>();
  for (const type of types) {
    if (scaled(type.amount) === null) continue;
    const k = key(type.number);
    const chosen = k === null ? undefined : placing.get(k);
    const put = chosen === undefined ? undefined : chosen === LABOUR ? own : byNumber.get(chosen);
    const line = put ?? (k === null ? undefined : byNumber.get(k)) ?? (WAGES.test(type.name ?? "") ? own : undefined);
    if (line !== undefined) at.set(type, line);
  }
  return at;
}

function dgOf(revenue: SheetValue, db: SheetValue): string | null {
  const known = (v: SheetValue): Figure =>
    v.state === "amount" ? { state: "known", amount: v.amount, source: "calculated" } : { state: "missing", reason: "incomplete" };
  return contributionRatio(known(db), known(revenue));
}

const filled = (v: SheetValue | undefined) => v !== undefined && v.state !== "blank";

/** The project as its Kalkyle sets it out; null where it has no budget line by line: no Budgetark, nor a budget in Omnie, or
 * a sheet with too much text to carry its lines. */
export function kalkyle({
  row,
  own = null,
  sold = null,
  booked = null,
  actual = "economic",
  placing,
}: {
  row: ProjectRow;
  own?: OwnBudget | null;
  sold?: Sold | null;
  /** The last read of the project in e-conomic, for its cost types; null until there is one. */
  booked?: Booked | null;
  /** Whose figures Realiseret shows; the sheet's where e-conomic has none of the project. */
  actual?: ActualFrom;
  placing?: Placing;
}): Kalkyle | null {
  const plan = row.plan;
  const f = plan ? (plan.finances.leftOut ? null : plan.finances) : own ? ownFinances(own) : null;
  if (!f || f.groups.every((g) => g.lines.length === 0)) return null;

  // Salgskalkyle: the sheet's own column where anything is in it, else what the project was sold on.
  const inSheet = f.income?.some((l) => filled(l.steps.sold)) || f.groups.some((g) => g.lines.some((l) => filled(l.steps?.sold)));
  const soldFrom: SoldFrom = inSheet ? "sheet" : (sold?.from ?? null);
  const soldOnce = new Set<string>();
  const soldAt = (line: CostLine): SheetValue => {
    if (inSheet) return line.steps?.sold ?? BLANK;
    const k = key(line.number);
    const cost = k === null || soldOnce.has(k) ? undefined : sold?.lines.get(k);
    if (k === null || cost === undefined) return BLANK;
    soldOnce.add(k);
    return { state: "amount", amount: cost };
  };

  // Realiseret: e-conomic's cost types on their lines, where they were read; else the sheet's own.
  const inEconomic = row.costToDate.state === "known" && row.costToDate.source === "economic";
  const bookedTotal = booked?.total ?? (inEconomic && row.costToDate.state === "known" ? row.costToDate.amount : null);
  const actualFrom: ActualFrom = !plan || (actual === "economic" && bookedTotal !== null) ? "economic" : "sheet";
  const all = f.groups.flatMap((g) => g.lines);
  const types = actualFrom === "economic" ? (booked?.lines ?? null) : null;
  const at = types ? placeTypes(all, types, placing) : null;
  const byType = types !== null;
  const actualAt = (index: number, line: CostLine): SheetValue => {
    if (!byType) return line.figures.toDate;
    const on = (types ?? []).filter((t) => at?.get(t) === index);
    return sum(on.map((t): SheetValue => ({ state: "amount", amount: t.amount })));
  };

  // A Plan from before the columns were sent has no Budget PROJEKT by line: no correction is made up out of it.
  const stepped = f.totalSteps !== undefined;
  const cellsOf = (soldAmount: SheetValue, steps: BudgetSteps | undefined, revised: SheetValue, done: SheetValue): Cells => {
    const project = steps?.project ?? BLANK;
    return { sold: soldAmount, project, correction: stepped ? less(revised, project) : BLANK, revised, actual: done };
  };

  let index = -1;
  const groups = f.groups.map((g, gi): KalkyleGroup => {
    const lines = g.lines.map((source, li): KalkyleLine => {
      index += 1;
      const here = index;
      const cells = cellsOf(soldAt(source), source.steps, source.figures.budget, actualAt(here, source));
      return {
        group: gi,
        line: li,
        source,
        cells,
        rest: less(cells.revised, cells.actual),
        placed: (types ?? []).filter((t) => at?.get(t) === here && key(t.number) !== key(source.number)),
      };
    });
    const cells = Object.fromEntries(STEPS.map((s) => [s, sum(lines.map((l) => l.cells[s]))])) as unknown as Cells;
    return { kind: g.kind, label: g.label, lines, cells, rest: less(cells.revised, cells.actual) };
  });

  const income = (f.income ?? []).map(
    (l): KalkyleIncome => ({
      label: l.label,
      signed: l.signed,
      cells: cellsOf(l.steps.sold ?? BLANK, l.steps, l.revised, l.toDate),
    }),
  );
  const signed = income.filter((l) => l.signed);
  const ofIncome = (s: Step) => sum(signed.map((l) => l.cells[s]));
  const invoiced = booked?.netInvoiced ?? null;
  // Absent in a Plan from before they were sent, as null is.
  const signedFor = plan?.revenue ?? null;
  const approved: SheetValue = plan ? (signedFor === null ? BLANK : { state: "amount", amount: signedFor }) : ofIncome("project");
  const revised = income.length > 0 ? ofIncome("revised") : approved;
  const revenue: Cells = {
    sold: inSheet ? ofIncome("sold") : (sold?.revenue ?? BLANK),
    project: approved,
    correction: income.length > 0 ? less(revised, approved) : BLANK,
    revised,
    actual:
      actualFrom === "sheet" && income.length > 0
        ? ofIncome("actual")
        : invoiced !== null
          ? { state: "amount", amount: invoiced }
          : ofFigure(row.invoiced),
  };

  const planned = plan?.costBudgetProject ?? null;
  const projectCost: SheetValue = planned !== null ? { state: "amount", amount: planned } : (f.totalSteps?.project ?? BLANK);
  const revisedCost = row.costBudget.state === "known" ? ofFigure(row.costBudget) : f.total.budget;
  const actualCost: SheetValue =
    actualFrom === "economic" ? (bookedTotal === null ? BLANK : { state: "amount", amount: bookedTotal }) : f.total.toDate;
  const cost: Cells = {
    sold: inSheet ? (f.totalSteps?.sold ?? sum(groups.map((g) => g.cells.sold))) : (sold?.cost ?? BLANK),
    project: projectCost,
    correction: projectCost.state === "blank" ? BLANK : less(revisedCost, projectCost),
    revised: revisedCost,
    actual: actualCost,
  };

  // What e-conomic has booked that is on no line: with it, the lines add up to the total.
  const onLines = actualFrom === "economic" && (byType || plan) ? units(sum(groups.map((g) => g.cells.actual))) : null;
  const totalUnits = actualCost.state === "amount" ? scaled(actualCost.amount) : null;
  const left = onLines === null || totalUnits === null ? 0n : totalUnits - onLines;
  const loose = (types ?? []).filter((t) => at?.get(t) === undefined);
  const db = Object.fromEntries(
    STEPS.map((s) => [
      s,
      revenue[s].state === "blank" || cost[s].state === "blank"
        ? s === "correction"
          ? less(revenue[s], cost[s])
          : BLANK
        : less(revenue[s], cost[s]),
    ]),
  ) as unknown as Cells;
  return {
    income,
    revenue,
    groups,
    unplaced: left === 0n && loose.length === 0 ? null : { amount: decimal(left), types: loose },
    cost,
    rest: less(cost.revised, cost.actual),
    db,
    dg: {
      sold: dgOf(revenue.sold, db.sold),
      project: dgOf(revenue.project, db.project),
      revised: dgOf(revenue.revised, db.revised),
      actual: dgOf(revenue.actual, db.actual),
    },
    soldFrom,
    actualFrom,
    ofPlan: actualCost.state === "blank" && invoiced === null && row.invoiced.state === "known" && row.invoiced.source === "plan",
    byType,
  };
}

/** What a cell typed over makes the line's revised budget: the amount itself, or the project's with the correction typed.
 * Null where that comes to less than nothing, which no budget is. */
export function revisedBy(step: "correction" | "revised", typed: string, project: SheetValue): string | null {
  const t = scaled(typed);
  const p = units(project);
  if (t === null || p === null) return null;
  const revised = step === "revised" ? t : p + t;
  return revised < 0n || revised >= LIMIT ? null : decimal(revised);
}

/** How much of the revised budget is realised, in whole percent; null where there is no budget to measure by. */
export function share(cells: Cells): number | null {
  const [part, whole] = [units(cells.actual), units(cells.revised)];
  if (part === null || whole === null || whole <= 0n) return null;
  return Number((part * 200n + whole) / (2n * whole));
}

/** From what the project was sold on to its own budget: the DB of the sheet's Budget SALG, and what moved it before the work began,
 * the change orders and the contract in one and the budgeted cost in the other. */
export interface SoldLead {
  readonly start: string;
  /** What Budget PROJEKT has the customer paying above Budget SALG. */
  readonly changes: string;
  /** How much less Budget PROJEKT costs than Budget SALG: below 0 where it costs more. */
  readonly planned: string;
}

/** As the project's Kalkyle has it, from the Budgetark alone. Null where the sheet has no Budget SALG, or can't be read in full, and
 * where the project's budget is what it was sold on. */
export function soldLead(row: ProjectRow): SoldLead | null {
  const k = row.plan ? kalkyle({ row }) : null;
  if (k?.soldFrom !== "sheet") return null;
  const at = (v: SheetValue) => (v.state === "amount" ? scaled(v.amount) : null);
  const [price, cost] = [at(k.revenue.sold), at(k.cost.sold)];
  const [agreed, budget] = [at(k.revenue.project), at(k.cost.project)];
  // Nothing as its price is no sale to start from.
  if (price === null || price <= 0n || cost === null || agreed === null || budget === null) return null;
  if (price === agreed && cost === budget) return null;
  return { start: decimal(price - cost), changes: decimal(agreed - price), planned: decimal(cost - budget) };
}
