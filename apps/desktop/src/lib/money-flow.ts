import { type Dec, parseDecimal } from "@omnie/finance";
import { costEnds, isClosed } from "./forecast.ts";
import type { CostGroup, ProjectRow } from "./ipc.ts";
import type { Margins } from "./key-figures.ts";

// Fra salg til DB (Nøgletal): what each project is sold for, and where it goes: to the kinds of cost its Budgetark has, each
// as the job is expected to end (Hvor ender vi?, lib/forecast.ts), and what is left of it, the DB. The projects are the ones
// in DG pr. projekt, so the DB here is the page's expected DB to the øre. A project costing more than it is sold for leaves
// nothing: what it lacks is its own, and is never taken off another's. Exact (Dec); only the drawing is rounded.

/** A kind of cost: a Budgetark's own word for it, or one of the three every sheet has; `unplaced` is what is booked or
 * ordered on no line, and `rest` the smallest kinds together. */
export interface FlowKind {
  readonly key: string;
  readonly of: CostGroup["kind"] | "unplaced" | "rest";
  /** The sheet's own word, where it has one. */
  readonly label: string | null;
  readonly amount: Dec;
}

export interface FlowProject {
  /** The project's key, or `rest` for the smallest together. */
  readonly key: string;
  readonly number: string;
  readonly name: string;
  readonly sold: Dec;
  /** What it is expected to cost, all kinds together. */
  readonly cost: Dec;
  /** What is left of it: below 0 where it costs more than it is sold for. */
  readonly db: Dec;
  /** By the kinds' keys; a kind it has none of is absent. */
  readonly costs: ReadonlyMap<string, Dec>;
  /** How many projects it is: 1, or how many the smallest together are. */
  readonly count: number;
}

export interface MoneyFlow {
  /** The most sold first; the smallest together last. */
  readonly projects: readonly FlowProject[];
  /** The most costly first; what is on no line, and the smallest together, last. */
  readonly kinds: readonly FlowKind[];
  readonly sold: Dec;
  readonly cost: Dec;
  readonly db: Dec;
  /** Projects in DG pr. projekt whose costs can't be drawn as a share of the sale: a kind of them is below 0. */
  readonly leftOut: readonly string[];
}

const zero = () => parseDecimal("0");
const REST = "rest";
/** The kinds that aren't a kind of work, always after the others. */
const LAST: readonly FlowKind["of"][] = ["other", "unplaced", "rest"];

/** The kind a group of a project's sheet is: the same in every project that has it. */
export const keyOf = (g: CostGroup): { readonly key: string; readonly of: FlowKind["of"]; readonly label: string | null } => {
  const label = g.label?.trim() ?? "";
  if (g.kind !== "sheet" || label === "")
    return { key: g.kind === "sheet" ? "other" : g.kind, of: g.kind === "sheet" ? "other" : g.kind, label: null };
  // The same word in two projects' sheets is the same kind, however it is capitalized.
  return { key: `sheet:${label.toLocaleLowerCase("da")}`, of: "sheet", label };
};

/** Where the sale goes, over the projects in DG pr. projekt. */
export function moneyFlow(projects: readonly ProjectRow[], m: Margins): MoneyFlow {
  const byKey = new Map(projects.map((p) => [p.key, p]));
  const kinds = new Map<string, FlowKind>();
  const flows: FlowProject[] = [];
  const leftOut: string[] = [];
  for (const r of m.rows) {
    const p = byKey.get(r.key);
    const ends = p ? costEnds(p.plan, p.costToDate, p.commitments, isClosed(p)) : null;
    if (!p?.plan || !ends) {
      leftOut.push(r.number);
      continue;
    }
    const own = new Map<string, Dec>();
    const said = new Map<string, Omit<FlowKind, "amount">>();
    const add = (kind: Omit<FlowKind, "amount">, amount: Dec) => {
      if (amount.isZero()) return;
      own.set(kind.key, (own.get(kind.key) ?? zero()).plus(amount));
      if (!said.has(kind.key)) said.set(kind.key, kind);
    };
    for (const [i, g] of p.plan.finances.groups.entries()) add(keyOf(g), parseDecimal(ends.groups[i] ?? "0"));
    add({ key: "unplaced", of: "unplaced", label: null }, parseDecimal(ends.unplaced));
    if ([...own.values()].some((v) => v.isNegative() && !v.isZero())) {
      leftOut.push(r.number);
      continue;
    }
    for (const [key, amount] of own) {
      const was = kinds.get(key);
      const kind = was ?? said.get(key);
      if (kind) kinds.set(key, { ...kind, amount: (was?.amount ?? zero()).plus(amount) });
    }
    flows.push({
      key: r.key,
      number: r.number,
      name: r.name,
      sold: r.revenue,
      cost: r.revenue.minus(r.expected),
      db: r.expected,
      costs: own,
      count: 1,
    });
  }
  flows.sort((a, b) => b.sold.comparedTo(a.sold) || a.number.localeCompare(b.number, "da", { numeric: true }));
  const last = (k: FlowKind) => LAST.indexOf(k.of);
  const all = [...kinds.values()].sort((a, b) => last(a) - last(b) || b.amount.comparedTo(a.amount) || a.key.localeCompare(b.key, "da"));
  const sum = (of: (f: FlowProject) => Dec) => flows.reduce((n, f) => n.plus(of(f)), zero());
  return { projects: flows, kinds: all, sold: sum((f) => f.sold), cost: sum((f) => f.cost), db: sum((f) => f.db), leftOut };
}

/** At most this many of each, so every one drawn has room for its name: the smallest are taken together. Nothing is lost:
 * the sums are the same. One alone is never taken together with nothing. */
export function gathered(flow: MoneyFlow, projects: number, kinds: number): MoneyFlow {
  const fewKinds = flow.kinds.length <= kinds ? flow : gatherKinds(flow, kinds);
  if (fewKinds.projects.length <= projects) return fewKinds;
  const kept = fewKinds.projects.slice(0, projects - 1);
  const rest = fewKinds.projects.slice(projects - 1);
  const costs = new Map<string, Dec>();
  for (const p of rest) for (const [k, v] of p.costs) costs.set(k, (costs.get(k) ?? zero()).plus(v));
  const sum = (of: (f: FlowProject) => Dec) => rest.reduce((n, f) => n.plus(of(f)), zero());
  const together: FlowProject = {
    key: REST,
    number: "",
    name: "",
    sold: sum((f) => f.sold),
    cost: sum((f) => f.cost),
    db: sum((f) => f.db),
    costs,
    count: rest.length,
  };
  return { ...fewKinds, projects: [...kept, together] };
}

function gatherKinds(flow: MoneyFlow, most: number): MoneyFlow {
  // The largest keep their place and order, whatever they are.
  const large = new Set(
    [...flow.kinds]
      .sort((a, b) => b.amount.comparedTo(a.amount))
      .slice(0, most - 1)
      .map((k) => k.key),
  );
  const small = flow.kinds.filter((k) => !large.has(k.key));
  const rest: FlowKind = { key: REST, of: "rest", label: null, amount: small.reduce((n, k) => n.plus(k.amount), zero()) };
  const projects = flow.projects.map((p) => {
    const costs = new Map([...p.costs].filter(([k]) => large.has(k)));
    const others = small.reduce((n, k) => n.plus(p.costs.get(k.key) ?? zero()), zero());
    if (!others.isZero()) costs.set(REST, others);
    return { ...p, costs };
  });
  return { ...flow, projects, kinds: [...flow.kinds.filter((k) => large.has(k.key)), rest] };
}

/** How much of every 100 kroner an amount is, as it is said: whole kroner, or under ten to one decimal, half away from
 * zero. Null where nothing is sold. */
export function perHundred(part: Dec, sold: Dec): Dec | null {
  if (!sold.gt(0)) return null;
  const share = part.dividedBy(sold).times(100);
  return share.toDecimalPlaces(share.abs().lt(10) ? 1 : 0);
}
