import {
  BUDGET_LIMITS,
  type BudgetFigures,
  budgetFigures,
  type Dec,
  newestApproved,
  type ProjectBudget,
  type ProjectBudgetLine,
  parseDecimal,
  readBudget,
  revisionOf,
  type SignedChangeOrder,
  withChangeOrders,
} from "@omnie/finance";
import { type DesktopUi, fill, formatAmount, type Lang } from "@omnie/localization";
import { calculate, calculationOf, paragraphs, plain } from "./calculation.ts";
import { type KeptChangeOrder, readChangeOrders } from "./change-order.ts";
import type { RecordHead, RecordKind, Records, RecordsFailure } from "./records.ts";

// A project's budget on the page (module 3): what the person works on, each change a step Undo takes back; the project's
// chain of budgets as the store has it (the original, each revision of the one before, drafts); the sold calculations
// still waiting for a budget; the signed change orders the budget in force takes in and those it doesn't yet (module 4);
// and what to look at before one is approved, each with its way to the fix. The rules a budget is kept by are
// @omnie/finance's, the portal's too.

export const BUDGET_KIND = "budget";

/** What the person is working on: the budget, and the record's project. Its title is the chain's to give. */
export interface BudgetWorking {
  readonly budget: ProjectBudget;
  readonly project: string | null;
}

/** A step of a project's budget as people name it: "Oprindeligt budget", "Revision 2". */
export const stageName = (t: DesktopUi, step: number): string =>
  step === 0 ? t.budgets.stage.original : fill(t.budgets.stage.revision, { n: step });

/** A change in DG, in points to one decimal, with its sign: "+1,5", "−3,2", "0,0". */
export const ratioPoints = (lang: Lang, d: Dec): string => {
  const r = d.toDecimalPlaces(1);
  const text = formatAmount(lang, r.abs().toFixed(1), 1);
  return r.isZero() ? text : `${r.isNegative() ? "−" : "+"}${text}`;
};

/** A budget as the store keeps it, read. */
export interface KeptBudget {
  readonly head: RecordHead;
  readonly budget: ProjectBudget;
  readonly figures: BudgetFigures;
}

/** A record's body read as a budget, or null where it isn't one. */
export function budgetOf(body: unknown): { readonly budget: ProjectBudget; readonly figures: BudgetFigures } | null {
  const read = readBudget(body);
  return read.ok ? { budget: read.budget, figures: read.figures } : null;
}

/** Every text trimmed, as it is saved, in the order the store keeps its fields. */
export function tidyBudget(b: ProjectBudget): ProjectBudget {
  return {
    format: b.format,
    currency: b.currency,
    stage: b.stage,
    basis: { kind: b.basis.kind, id: b.basis.id, version: b.basis.version },
    revenue: b.revenue,
    lines: b.lines.map((l) => ({ number: l.number, name: l.name.trim(), cost: l.cost })),
    reason: b.reason.trim(),
    // Named only where it takes some in, as the store keeps it.
    ...(b.changeOrders && b.changeOrders.length > 0 ? { changeOrders: b.changeOrders.map((x) => ({ id: x.id, version: x.version })) } : {}),
  };
}

/** Whether two budgets are the same, as they would be saved: amounts by value ("1.50" is "1.5"). */
export function sameBudget(a: ProjectBudget, b: ProjectBudget): boolean {
  const key = (x: ProjectBudget) => {
    const t = tidyBudget(x);
    return JSON.stringify({ ...t, revenue: Number(t.revenue), lines: t.lines.map((l) => ({ ...l, cost: Number(l.cost) })) });
  };
  return key(a) === key(b);
}

/** Whether a revision's revenue and lines are its basis's: nothing to approve but its reason. */
export function sameFigures(a: ProjectBudget, b: ProjectBudget): boolean {
  return sameBudget({ ...a, stage: b.stage, basis: b.basis, reason: b.reason }, b);
}

// ── Changing it ───────────────────────────────────────────────────────────────────────────────────────────────────────

export const setRevenue = (b: ProjectBudget, revenue: string): ProjectBudget => (b.revenue === revenue ? b : { ...b, revenue });

export const setReason = (b: ProjectBudget, text: string): ProjectBudget => ({ ...b, reason: paragraphs(text, BUDGET_LIMITS.reason) });

export function setLine(b: ProjectBudget, number: string, patch: Partial<Omit<ProjectBudgetLine, "number">>): ProjectBudget {
  const at = b.lines.findIndex((l) => l.number === number);
  const line = b.lines[at];
  if (!line) return b;
  const next = { ...line, ...patch, ...(patch.name !== undefined ? { name: plain(patch.name, BUDGET_LIMITS.name) } : {}) };
  if (next.name === line.name && next.cost === line.cost) return b;
  return { ...b, lines: b.lines.map((l, i) => (i === at ? next : l)) };
}

/** A line added at the end, costing nothing yet; refused (the budget as it is) where its number is taken or there is no
 * room. */
export function addLine(b: ProjectBudget, number: string, name: string): ProjectBudget {
  if (b.lines.length >= BUDGET_LIMITS.lines || b.lines.some((l) => l.number === number)) return b;
  return { ...b, lines: [...b.lines, { number, name: plain(name, BUDGET_LIMITS.name).trim(), cost: "0" }] };
}

export const removeLine = (b: ProjectBudget, number: string): ProjectBudget =>
  b.lines.some((l) => l.number === number) ? { ...b, lines: b.lines.filter((l) => l.number !== number) } : b;

/** The budgets read whole (a chain is by what each is made from), and the calculations by head: the organization's, or
 * one project's. */
export type BudgetsRead =
  | { readonly state: "failed"; readonly failure: RecordsFailure }
  | {
      readonly state: "ready";
      readonly kept: readonly KeptBudget[];
      readonly calculations: readonly RecordHead[];
      /** The change orders (module 4): the signed ones a budget takes in, those with the customer beside. */
      readonly changeOrders: readonly KeptChangeOrder[];
      /** Budgets whose body can't be read: left out, and said. */
      readonly unreadable: number;
    };

export async function readBudgets(records: Records, project?: string): Promise<BudgetsRead> {
  const [read, changeOrders] = await Promise.all([readBudgetsAlone(records, project), readChangeOrders(records, project)]);
  if (read.state === "failed") return read;
  if (changeOrders.state === "failed") return { state: "failed", failure: changeOrders.failure };
  return { ...read, changeOrders: changeOrders.kept };
}

/** The same without the change orders, for who has read those already. */
export async function readBudgetsAlone(
  records: Records,
  project?: string,
): Promise<Extract<BudgetsRead, { state: "failed" }> | Omit<Extract<BudgetsRead, { state: "ready" }>, "changeOrders">> {
  const heads = await records.list(BUDGET_KIND, project);
  if (!heads.ok) return { state: "failed", failure: heads.failure };
  const got = await keptBudgets(records, heads.value.records);
  if (!got.ok) return { state: "failed", failure: got.failure };
  const { kept, unreadable } = got;
  const calculations = await records.list("calculation" satisfies RecordKind, project);
  if (!calculations.ok) return { state: "failed", failure: calculations.failure };
  return { state: "ready", kept, calculations: calculations.value.records, unreadable };
}

/** These budgets read whole; one whose body can't be read counted, not kept. */
async function keptBudgets(
  records: Records,
  heads: readonly RecordHead[],
): Promise<
  { readonly ok: true; readonly kept: KeptBudget[]; readonly unreadable: number } | { readonly ok: false; readonly failure: RecordsFailure }
> {
  const bodies = await Promise.all(heads.map((h) => records.get(BUDGET_KIND, h.id)));
  const kept: KeptBudget[] = [];
  let unreadable = 0;
  for (const got of bodies) {
    if (!got.ok) {
      // One deleted since the list was read is no longer there.
      if (got.failure.code !== "not-found") return { ok: false, failure: got.failure };
      continue;
    }
    const read = budgetOf(got.value.body);
    if (read) kept.push({ head: got.value.head, ...read });
    else unreadable += 1;
  }
  return { ok: true, kept, unreadable };
}

/** The chains of the approved budgets, of the projects `wanted`: only those are read. Null where they can't be. */
export async function approvedChains(
  records: Records,
  wanted: (project: string) => boolean = () => true,
): Promise<ReadonlyMap<string, Chain> | null> {
  const heads = await records.list(BUDGET_KIND);
  if (!heads.ok) return null;
  const got = await keptBudgets(
    records,
    heads.value.records.filter((h) => h.state === "approved" && h.project !== null && wanted(h.project)),
  );
  return got.ok ? budgetChains(got.kept) : null;
}

/** Each project's budget in force, as its approved budgets say, for the change orders' page to tell which signed one is
 * in it. Null where they can't be read; a project without an approved budget isn't in it. */
export async function budgetsInForce(records: Records): Promise<ReadonlyMap<string, Step> | null> {
  const chains = await approvedChains(records);
  return chains && new Map([...chains].flatMap(([project, chain]) => (chain.current ? [[project, chain.current] as const] : [])));
}

// ── The signed change orders and the budget (module 4) ────────────────────────────────────────────────────────────────

/** A signed change order as a budget takes it in: its record at the version signed, and what it says. */
export const signedOf = (k: KeptChangeOrder): SignedChangeOrder => ({ ref: { id: k.head.id, version: k.head.version }, order: k.order });

/** A project's change orders beside a budget: the signed ones it takes in, the signed ones it doesn't yet, and those with
 * the customer, each by number. Without a budget, every signed one waits. One signed in another currency than the
 * budget's can't be taken in (amounts in two currencies are never added): it is said, not offered. */
export interface ChangeOrdersBeside {
  readonly taken: readonly KeptChangeOrder[];
  readonly waiting: readonly KeptChangeOrder[];
  readonly pending: readonly KeptChangeOrder[];
  readonly foreign: readonly KeptChangeOrder[];
}

const byNumber = (a: KeptChangeOrder, b: KeptChangeOrder) =>
  a.order.number.localeCompare(b.order.number, "da", { numeric: true, sensitivity: "base" });

export function changeOrdersBeside(project: string, orders: readonly KeptChangeOrder[], budget: ProjectBudget | null): ChangeOrdersBeside {
  const ids = new Set((budget?.changeOrders ?? []).map((x) => x.id));
  const mine = orders.filter((k) => k.head.project === project).sort(byNumber);
  const signed = mine.filter((k) => k.head.state === "approved");
  const fits = (k: KeptChangeOrder) => budget === null || k.order.currency === budget.currency;
  return {
    taken: signed.filter((k) => ids.has(k.head.id)),
    waiting: signed.filter((k) => !ids.has(k.head.id) && fits(k)),
    foreign: signed.filter((k) => !ids.has(k.head.id) && !fits(k)),
    pending: mine.filter((k) => k.head.state !== "approved" && (k.order.state === "submitted" || k.order.state === "disputed")),
  };
}

/** A revision of the budget in force that takes in these signed change orders, its reason saying which. */
export function revisionWith(t: DesktopUi, current: KeptBudget, orders: readonly KeptChangeOrder[]): ProjectBudget {
  const made = withChangeOrders(revisionOf(current.budget, { id: current.head.id, version: current.head.version }), orders.map(signedOf));
  return orders.length > 0 ? setReason(made, reasonFor(t, orders)) : made;
}

/** A revision's reason as the change orders it takes in say it, one line each: "Aftaleseddel AS-1: Ekstra rækværk". */
export function reasonFor(t: DesktopUi, orders: readonly KeptChangeOrder[]): string {
  return orders
    .map((k) =>
      fill(t.budgets.changeOrders.reasonLine, {
        number: k.order.number,
        description: k.order.description.split("\n")[0]?.trim() ?? "",
      }).replace(/:\s*$/u, ""),
    )
    .join("\n");
}

// ── The project's chain ───────────────────────────────────────────────────────────────────────────────────────────────

/** A budget in its project's chain: 0 for the original, n for the nth revision. */
export interface Step extends KeptBudget {
  readonly step: number;
}

export interface Chain {
  readonly project: string;
  /** The approved budgets from the original on, each revising the one before. */
  readonly approved: readonly Step[];
  /** The newest approved: the project's budget now. */
  readonly current: Step | null;
  /** Drafts, numbered as the step they would be; `stale` where what it is made from isn't the project's budget now. */
  readonly drafts: readonly (Step & { readonly stale: boolean })[];
  /** Approved budgets beside the chain: a second original, or a second revision of one budget. The portal refuses
   * them; a store is read as it is, and the page says so. */
  readonly forked: readonly KeptBudget[];
}

const revises = (k: KeptBudget): string | null => (k.budget.stage === "revision" ? k.budget.basis.id : null);

/** The chains of the budgets given, by project; budgets without a project (which the portal refuses) are left out. */
export function budgetChains(kept: readonly KeptBudget[]): Map<string, Chain> {
  const byProject = new Map<string, KeptBudget[]>();
  for (const k of kept) {
    if (k.head.project === null) continue;
    byProject.set(k.head.project, [...(byProject.get(k.head.project) ?? []), k]);
  }
  const chains = new Map<string, Chain>();
  for (const [project, all] of byProject) {
    const approved = all.filter((k) => k.head.state === "approved");
    const byId = new Map(approved.map((k) => [k.head.id, k]));
    const end = newestApproved(approved.map((k) => ({ id: k.head.id, approvedAt: k.head.approvedAt, revises: revises(k) })));
    // From the end back to the original, by what each revises.
    const back: KeptBudget[] = [];
    const seen = new Set<string>();
    for (let at = end ? byId.get(end.id) : undefined; at && !seen.has(at.head.id); ) {
      seen.add(at.head.id);
      back.push(at);
      const before = revises(at);
      at = before ? byId.get(before) : undefined;
    }
    const chain = back.reverse().map((k, step) => ({ ...k, step }));
    const current = chain.at(-1) ?? null;
    const stepOf = new Map(chain.map((s) => [s.head.id, s.step]));
    const drafts = all
      .filter((k) => k.head.state !== "approved")
      .map((k) => {
        const before = revises(k);
        const step = before === null ? 0 : (stepOf.get(before) ?? chain.length - 1) + 1;
        const stale = before === null ? current !== null : before !== current?.head.id;
        return { ...k, step, stale };
      });
    chains.set(project, { project, approved: chain, current, drafts, forked: approved.filter((k) => !seen.has(k.head.id)) });
  }
  return chains;
}

/** The sold calculations still waiting for a budget: approved, made into none yet, and for a project with no approved
 * budget (or none named, the project chosen as the budget is made). Newest first, as given. */
export function readyForBudget(calculations: readonly RecordHead[], kept: readonly KeptBudget[]): RecordHead[] {
  const used = new Set(kept.filter((k) => k.budget.basis.kind === "calculation").map((k) => k.budget.basis.id));
  const budgeted = new Set(kept.filter((k) => k.head.state === "approved").map((k) => k.head.project));
  return calculations.filter((c) => c.state === "approved" && !used.has(c.id) && (c.project === null || !budgeted.has(c.project)));
}

/** What a sold job or a budget comes to: its price (or revenue), its cost, and its DG in percent where it has one. */
export interface Comes {
  readonly revenue: Dec;
  readonly cost: Dec;
  readonly ratio: Dec | null;
}

/** What each of these calculations comes to, by its id, for the page to draw beside it: read whole, as making a budget of
 * one does. One that can't be read, or has no price, is left out: nothing is drawn for it, and making it says why. */
export async function pricesOf(records: Records, calculations: readonly RecordHead[]): Promise<ReadonlyMap<string, Comes>> {
  const got = await Promise.all(calculations.map((c) => records.get("calculation" satisfies RecordKind, c.id)));
  const prices = new Map<string, Comes>();
  for (const [i, c] of calculations.entries()) {
    const one = got[i];
    const read = one?.ok ? calculationOf(one.value.body) : null;
    // In kroner only: lengths in two currencies can't be compared.
    if (read?.calculation.currency !== "DKK") continue;
    const f = calculate(read.calculation);
    if (f.price.known) prices.set(c.id, { revenue: f.price.value, cost: f.cost, ratio: f.ratio.known ? f.ratio.value : null });
  }
  return prices;
}

/** How a job's bar is drawn, in percent of the `largest` one: its cost up to what it is sold for, then what is left of it
 * (DB), or in its place how far the cost goes past it. */
export function budgetBar(
  c: Pick<Comes, "revenue" | "cost">,
  largest: Dec,
): { readonly cost: number; readonly left: number; readonly over: number } {
  if (!largest.gt(0)) return { cost: 0, left: 0, over: 0 };
  const share = (d: Dec) => Math.max(0, d.div(largest).times(100).toNumber());
  const over = c.cost.minus(c.revenue);
  return over.gt(0) ? { cost: share(c.revenue), left: 0, over: share(over) } : { cost: share(c.cost), left: share(over.neg()), over: 0 };
}

/** How many of the calculations waiting for a budget each project has, for the projects with more than one: a budget is
 * made from one, so two sold for one project is something to look at (the audit of 2026-12-21, sales 5). */
export function soldTwice(ready: readonly RecordHead[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const c of ready) if (c.project !== null) counts.set(c.project, (counts.get(c.project) ?? 0) + 1);
  return new Map([...counts].filter(([, n]) => n > 1));
}

// ── What to look at before it is approved ─────────────────────────────────────────────────────────────────────────────

export type BudgetFlaw =
  /** No project chosen: a budget is a project's. Fix: choose one. */
  | { readonly kind: "no-project" }
  /** A revision that doesn't say why. Fix: write it. */
  | { readonly kind: "no-reason" }
  /** A line with no name. Fix: go to it. */
  | { readonly kind: "unnamed"; readonly number: string }
  /** A revenue below 0 (a revision moved onto another can make one). Fix: go to it. */
  | { readonly kind: "negative-revenue" }
  /** It costs more than it is sold for. Said, not fixed: it may be so. */
  | { readonly kind: "loss" }
  /** An original whose revenue isn't the price of the sold calculation it is made from (the audit of 2026-12-21: made
   * from 2.547.200, approved at 3.000.000, nothing said). Fix: the calculation's price. `by`: revenue less price. */
  | { readonly kind: "off-calculation"; readonly price: string; readonly by: string }
  /** A revision whose revenue and lines are its basis's. Said: there is nothing to approve. */
  | { readonly kind: "unchanged" }
  /** An original for a project that has an approved budget now. Fix: open that one, and revise it. */
  | { readonly kind: "exists"; readonly current: Step }
  /** A revision of a budget that has been revised since. Fix: move its changes onto the newest. */
  | { readonly kind: "stale"; readonly current: Step }
  /** Signed change orders the revision doesn't take in (module 4). Fix: take them in. */
  | { readonly kind: "change-orders-waiting"; readonly count: number };

/** What a budget being worked on should have looked at, in the order it is on the page: chain first, then fields, then
 * the signed change orders a revision doesn't take in yet (`waiting`, how many). `sold`: for an original, the price of
 * the calculation it is made from, where read. */
export function budgetFlaws(
  working: BudgetWorking,
  basis: ProjectBudget | null,
  chain: Chain | null,
  waiting = 0,
  sold: Dec | null = null,
): BudgetFlaw[] {
  const { budget } = working;
  const flaws: BudgetFlaw[] = [];
  const current = chain?.current ?? null;
  if (current && budget.stage === "original") flaws.push({ kind: "exists", current });
  if (current && budget.stage === "revision" && budget.basis.id !== current.head.id) flaws.push({ kind: "stale", current });
  if (working.project === null) flaws.push({ kind: "no-project" });
  if (budget.stage === "revision" && budget.reason.trim() === "") flaws.push({ kind: "no-reason" });
  if (Number(budget.revenue) < 0) flaws.push({ kind: "negative-revenue" });
  // An original takes in no change orders' prices as a rule; one that has, adds to it, so it is left to them.
  if (budget.stage === "original" && budget.basis.kind === "calculation" && sold !== null && (budget.changeOrders ?? []).length === 0) {
    const price = sold.toDecimalPlaces(2);
    const by = parseDecimal(budget.revenue).minus(price);
    if (!by.isZero()) flaws.push({ kind: "off-calculation", price: price.toFixed(), by: by.toFixed() });
  }
  for (const l of budget.lines) if (l.name.trim() === "") flaws.push({ kind: "unnamed", number: l.number });
  if (budget.stage === "revision" && basis && sameFigures(budget, basis)) flaws.push({ kind: "unchanged" });
  if (Number(budget.revenue) >= 0 && budgetFigures(budget).margin.isNegative()) flaws.push({ kind: "loss" });
  if (budget.stage === "revision" && waiting > 0) flaws.push({ kind: "change-orders-waiting", count: waiting });
  return flaws;
}
