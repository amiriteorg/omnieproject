import {
  type Billing,
  billing,
  type Dec,
  isMonth,
  monthFigures,
  nextMonth,
  type ProjectStade,
  parseDecimal,
  readStade,
  type StadeFigures,
  type StadeMonth,
  type StadePart,
} from "@omnie/finance";
import type { EconomicInvoice, Figure, Plan, PlanMark } from "./ipc.ts";
import type { RecordHead, RecordKind, Records, RecordsFailure } from "./records.ts";

// A project's stade on the page (module 6): the organization's stades as the store has them, each month's work done set
// beside what was invoiced by the month's end, what to look at, and where the money is across the projects. The record and
// its figures are @omnie/finance's, as the portal works them out (ADR-0010). What was invoiced is never kept: it is the
// Budgetark's months, or e-conomic's invoices read when a person asks (ADR-0002).

export const STADE_KIND = "stade" satisfies RecordKind;

export interface KeptStade {
  readonly head: RecordHead;
  readonly stade: ProjectStade;
  readonly figures: StadeFigures;
}

export type StadesRead =
  | { readonly state: "ready"; readonly kept: readonly KeptStade[]; readonly unreadable: number }
  | { readonly state: "failed"; readonly failure: RecordsFailure };

/** A stade from a record's body, or null where it isn't one this page reads. */
export function stadeOf(body: unknown): { readonly stade: ProjectStade; readonly figures: StadeFigures } | null {
  const read = readStade(body);
  return read.ok ? { stade: read.stade, figures: read.figures } : null;
}

/** The organization's stades (a project's, where `project` is given), each read whole. */
export async function readStades(records: Records, project?: string): Promise<StadesRead> {
  const heads = await records.list(STADE_KIND, project);
  if (!heads.ok) return { state: "failed", failure: heads.failure };
  const bodies = await Promise.all(heads.value.records.map((h) => records.get(STADE_KIND, h.id)));
  const kept: KeptStade[] = [];
  let unreadable = 0;
  for (const got of bodies) {
    if (!got.ok) {
      if (got.failure.code !== "not-found") return { state: "failed", failure: got.failure };
      continue;
    }
    const read = stadeOf(got.value.body);
    if (read) kept.push({ head: got.value.head, ...read });
    else unreadable += 1;
  }
  return { state: "ready", kept, unreadable };
}

// ── A new stade, and a month added ────────────────────────────────────────────────────────────────────────────────────

/** A project as a stade needs it: its number and name, its approved revenue, and its cost so far against its budget. */
export interface StadeProject {
  readonly key?: string;
  readonly number: string;
  readonly name: string;
  readonly revenue?: Figure;
  readonly costBudget?: Figure;
  readonly costToDate?: Figure;
  readonly plan?: Plan | null;
  readonly marks?: readonly PlanMark[];
  readonly economic?: { readonly connectionId: string; readonly closed?: boolean } | null;
}

const zero = (): Dec => parseDecimal("0");
const known = (f: Figure | undefined): Dec | null => (f?.state === "known" ? parseDecimal(f.amount) : null);

/** A stade begun for a project: the whole project as one part, worth its approved revenue (0 where that isn't known, to
 * be written), and no months yet. `whole` is the part's name in the person's language. */
export function newStade(project: StadeProject | undefined, whole: string): ProjectStade {
  const revenue = known(project?.revenue);
  return {
    format: 1,
    currency: "DKK",
    parts: [{ id: "whole", name: whole, value: revenue && !revenue.isNegative() ? revenue.toDecimalPlaces(2).toFixed() : "0" }],
    months: [],
    note: "",
  };
}

/** The month a stade is made for when there is none yet: this one from the 20th, as its end nears; before that, the month
 * just ended, unless the project hasn't `begun`: one won on 2 January has no stade for December. `today` is "YYYY-MM-DD". */
export function stadeMonthFor(today: string, begun = true): string {
  const [y, m, d] = today.split("-").map(Number) as [number, number, number];
  if (d >= 20 || !begun) return `${y}-${String(m).padStart(2, "0")}`;
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`;
}

/** Whether anything is spent on a project, or can't be told: one in neither a Budgetark nor e-conomic is only won in Omnie. */
export function hasBegun(project: StadeProject | undefined): boolean {
  if (!project) return true;
  const spent = known(project.costToDate);
  return spent ? !spent.isZero() : Boolean(project.plan || project.economic);
}

/** The month to add next: the one after the newest, or (with none) the one a stade is made for; null where the next would
 * be after this month, which hasn't ended. */
export function monthToAdd(stade: ProjectStade, today: string, begun = true): string | null {
  const newest = stade.months.at(-1)?.month;
  const next = newest === undefined ? stadeMonthFor(today, begun) : nextMonth(newest);
  return next > today.slice(0, 7) ? null : next;
}

/** `stade` with `month` added in its place, each part's completion taken from the month before it (where there is one):
 * the person changes what moved. */
export function addMonth(stade: ProjectStade, month: string): ProjectStade {
  if (!isMonth(month) || stade.months.some((m) => m.month === month)) return stade;
  const before = stade.months.filter((m) => m.month < month).at(-1);
  const added: StadeMonth = { month, percents: { ...(before?.percents ?? {}) }, note: "" };
  const months = [...stade.months, added].sort((a, b) => a.month.localeCompare(b.month));
  return { ...stade, months };
}

export function setPercent(stade: ProjectStade, month: string, part: string, percent: string): ProjectStade {
  return {
    ...stade,
    months: stade.months.map((m) => (m.month === month ? { ...m, percents: { ...m.percents, [part]: percent } } : m)),
  };
}

export function setMonthNote(stade: ProjectStade, month: string, note: string): ProjectStade {
  return { ...stade, months: stade.months.map((m) => (m.month === month ? { ...m, note } : m)) };
}

export function removeMonth(stade: ProjectStade, month: string): ProjectStade {
  return { ...stade, months: stade.months.filter((m) => m.month !== month) };
}

export function setPart(stade: ProjectStade, id: string, changes: Partial<Omit<StadePart, "id">>): ProjectStade {
  return { ...stade, parts: stade.parts.map((p) => (p.id === id ? { ...p, ...changes } : p)) };
}

/** A part added at the end, worth `value`, at 0 % in every month so far. */
export function addPart(stade: ProjectStade, part: StadePart): ProjectStade {
  return { ...stade, parts: [...stade.parts, part] };
}

/** A part taken out, and its completion with it from every month. A stade keeps one part at least. */
export function removePart(stade: ProjectStade, id: string): ProjectStade {
  if (stade.parts.length <= 1) return stade;
  return {
    ...stade,
    parts: stade.parts.filter((p) => p.id !== id),
    months: stade.months.map((m) => {
      const { [id]: _gone, ...percents } = m.percents;
      return { ...m, percents };
    }),
  };
}

/** The stade as it is kept: names and notes trimmed. */
export function tidyStade(stade: ProjectStade): ProjectStade {
  return {
    ...stade,
    parts: stade.parts.map((p) => ({ ...p, name: p.name.trim() })),
    months: stade.months.map((m) => ({ ...m, note: m.note.trim() })),
    note: stade.note.trim(),
  };
}

export const sameStade = (a: ProjectStade, b: ProjectStade): boolean => JSON.stringify(a) === JSON.stringify(b);

// ── What was invoiced by a month's end ────────────────────────────────────────────────────────────────────────────────

export type InvoicedSource = "economic" | "sheet" | "plan";

export interface Invoiced {
  readonly amount: Dec;
  readonly source: InvoicedSource;
  /** Where the Budgetark's months end before the month asked about: its last month, whose figure this is. */
  readonly asOf?: string;
}

/** What the Budgetark says was invoiced by the end of `month`: its running revenue there, Før opstart included. A month
 * past the sheet's last (written before that month came) takes its last month's, said to be from then (the audit of
 * 2026-12-20 found a project left out of Stade's figures for it). Null where the sheet has no such month otherwise, has
 * months it left out, or its figure isn't one. */
export function sheetInvoiced(plan: Plan | null | undefined, month: string): Invoiced | null {
  const months = plan?.finances.months ?? [];
  const at = months.find((m) => m.month === month);
  if (at) return at.running.revenue.state === "amount" ? { amount: parseDecimal(at.running.revenue.amount), source: "sheet" } : null;
  const last = months.at(-1);
  if (!last?.month || last.month >= month || (plan?.finances.moreMonths ?? 0) > 0) return null;
  if (last.running.revenue.state !== "amount") return null;
  return { amount: parseDecimal(last.running.revenue.amount), source: "sheet", asOf: last.month };
}

/** What is known without asking e-conomic: the Budgetark's, or, for a project with none, what its payment plan in Omnie has
 * marked invoiced, each instalment from the month it was planned for. */
export function knownInvoiced(
  project: { readonly plan?: Plan | null; readonly marks?: readonly PlanMark[] } | null | undefined,
  month: string,
): Invoiced | null {
  if (project?.plan || !project?.marks) return sheetInvoiced(project?.plan, month);
  const by = project.marks.filter((m) => m.due === null || m.due.slice(0, 7) <= month);
  return { amount: by.reduce((sum, m) => sum.plus(parseDecimal(m.amount)), zero()), source: "plan" };
}

/** What e-conomic's invoices add up to by the end of `month`, excl. VAT: every one dated in it or before, credit notes
 * taking away. */
export function economicInvoiced(invoices: readonly EconomicInvoice[], month: string): Invoiced {
  const amount = invoices.filter((i) => i.date.slice(0, 7) <= month).reduce((a, i) => a.plus(parseDecimal(i.netAmount)), zero());
  return { amount, source: "economic" };
}

/** Each month of a stade, its work done beside what was invoiced by its end. */
export interface StadeRow {
  readonly month: string;
  /** The whole project's completion; null where the parts are worth nothing. */
  readonly percent: Dec | null;
  readonly earned: Dec;
  readonly invoiced: Invoiced | null;
  /** Invoiced less earned, where what was invoiced is known. */
  readonly billing: Billing | null;
  readonly note: string;
}

/** What is invoiced in percent of the same value the work done is, to a tenth: as it is to the work done, so is its share to the
 * work's. Null where either isn't known. */
export function invoicedShare(row: StadeRow | null | undefined): number | null {
  if (!row?.percent || !row.billing || row.earned.isZero()) return null;
  return Math.round(Number(row.percent.times(row.billing.difference.div(row.earned).plus(1))) * 10) / 10;
}

export function stadeRows(stade: ProjectStade, invoicedBy: (month: string) => Invoiced | null): StadeRow[] {
  return stade.months.map((m) => {
    const f = monthFigures(stade.parts, m);
    const invoiced = invoicedBy(m.month);
    return {
      month: m.month,
      percent: f.percent,
      earned: f.earned,
      invoiced,
      billing: invoiced ? billing(f.earned, invoiced.amount) : null,
      note: m.note,
    };
  });
}

// ── What to look at ───────────────────────────────────────────────────────────────────────────────────────────────────

/** Cost progress this far ahead of the work done, in percentage points, is said. */
export const COST_AHEAD_POINTS = 15;
/** Under-invoicing of at least this share of the work's value, in percent, is said, with the payment plan to act on it;
 * over-invoicing too, with the month's figures, as the stade may be set too low. */
export const UNDER_SHARE = 1;

export type StadeFlaw =
  /** A part without a name, which a person reading the stade can't tell. */
  | { readonly kind: "part-name"; readonly id: string }
  /** The parts are worth nothing: no work done can be worked out. */
  | { readonly kind: "no-value" }
  /** The parts are worth more or less than the project's approved revenue. */
  | { readonly kind: "value-differs"; readonly value: Dec; readonly revenue: Dec; readonly difference: Dec }
  /** No stade for the month just ended (or, from the 20th, this one): `month` is the one to add. */
  | { readonly kind: "month-missing"; readonly month: string }
  /** A month skipped between two that have one. */
  | { readonly kind: "gap"; readonly month: string }
  /** A part's completion fell from the month before. */
  | { readonly kind: "fell"; readonly month: string; readonly part: string; readonly from: string; readonly to: string }
  /** The cost so far is a larger share of the budget than the work done is of the whole, by COST_AHEAD_POINTS or more. */
  | { readonly kind: "cost-ahead"; readonly month: string; readonly completion: Dec; readonly cost: Dec }
  /** At the newest month, invoiced behind the work done by UNDER_SHARE % of the value or more. */
  | { readonly kind: "under-invoiced"; readonly month: string; readonly amount: Dec }
  /** At the newest month, invoiced ahead of the work done by UNDER_SHARE % of the value or more. */
  | { readonly kind: "over-invoiced"; readonly month: string; readonly amount: Dec };

/** What to look at in a stade, most pressing first. `revenue`: the project's approved revenue, where known. */
export function stadeFlaws(stade: ProjectStade, rows: readonly StadeRow[], project: StadeProject | undefined, today: string): StadeFlaw[] {
  const flaws: StadeFlaw[] = [];
  for (const p of stade.parts) if (p.name.trim() === "") flaws.push({ kind: "part-name", id: p.id });
  const value = stade.parts.reduce((a, p) => a.plus(p.value), zero());
  if (value.isZero()) flaws.push({ kind: "no-value" });
  const revenue = known(project?.revenue);
  if (revenue && !value.isZero() && !value.eq(revenue)) {
    flaws.push({ kind: "value-differs", value, revenue, difference: revenue.minus(value) });
  }
  const due = stadeMonthFor(today);
  const newest = stade.months.at(-1)?.month;
  const none = newest === undefined && (hasBegun(project) || due === today.slice(0, 7));
  if (none || (newest !== undefined && newest < due))
    flaws.push({ kind: "month-missing", month: newest === undefined ? due : nextMonth(newest) });
  for (const [i, m] of stade.months.entries()) {
    const before = stade.months[i - 1];
    if (!before) continue;
    if (nextMonth(before.month) !== m.month) flaws.push({ kind: "gap", month: nextMonth(before.month) });
    for (const p of stade.parts) {
      const from = before.percents[p.id];
      const to = m.percents[p.id] ?? "0";
      if (from !== undefined && parseDecimal(to).lt(from)) flaws.push({ kind: "fell", month: m.month, part: p.id, from, to });
    }
  }
  const last = rows.at(-1);
  // Cost so far is now: set only beside the newest month, and only where that is the month due or this one.
  const budget = known(project?.costBudget);
  const spent = known(project?.costToDate);
  if (last && last.percent !== null && last.month >= due && budget && spent && budget.isPositive() && !budget.isZero()) {
    const cost = spent.times(100).dividedBy(budget).toDecimalPlaces(1) /* half up: the Dec default */;
    if (cost.minus(last.percent).gte(COST_AHEAD_POINTS))
      flaws.push({ kind: "cost-ahead", month: last.month, completion: last.percent, cost });
  }
  if (last?.billing && last.billing.state !== "even" && !value.isZero()) {
    const amount = last.billing.difference.abs();
    if (amount.times(100).dividedBy(value).gte(UNDER_SHARE)) {
      flaws.push({ kind: last.billing.state === "under" ? "under-invoiced" : "over-invoiced", month: last.month, amount });
    }
  }
  return flaws;
}

// ── Where the money is, across the projects ───────────────────────────────────────────────────────────────────────────

export interface MoneyMonth {
  readonly month: string;
  /** Work done and not yet invoiced, summed over the projects invoiced behind it (0 or more). */
  readonly under: Dec;
  /** Invoiced ahead of the work, summed over the projects invoiced ahead of it (0 or more). */
  readonly over: Dec;
  readonly earned: Dec;
  readonly invoiced: Dec;
  /** The projects counted: a stade for the month and what was invoiced known. */
  readonly counted: number;
  /** The projects with a stade that month left out, as what was invoiced by its end isn't known. */
  readonly unknown: number;
  /** The projects still to reach the month: their stade began before it and isn't at 100 %, but its newest month is
   * earlier (the audit of 2026-12-20, Money 8). A month with any is only part of the picture. */
  readonly behind: number;
}

/** Month by month, from the first month any stade has to the newest (at most `max` months, the newest kept), or on
 * exactly `span`'s months where it is given (Nøgletal's shared span), the under- and over-invoicing summed over the
 * projects with a stade that month. A project without one that month isn't counted, nor guessed. */
export function whereTheMoneyIs(
  stades: readonly { readonly rows: readonly StadeRow[] }[],
  max = 24,
  span?: { readonly from: string; readonly to: string },
): MoneyMonth[] {
  const months = new Set<string>();
  for (const s of stades) for (const r of s.rows) months.add(r.month);
  const sorted = [...months].sort();
  if (sorted.length === 0) return [];
  // Every month between the first and the newest, so a month without any stade shows as one.
  const all: string[] = [];
  const first = span?.from ?? (sorted[0] as string);
  const lastMonth = span?.to ?? (sorted.at(-1) as string);
  for (let m = first; m <= lastMonth; m = nextMonth(m)) all.push(m);
  // Each stade's first and newest month, and whether its newest says the work is done.
  const reach = stades.flatMap((s) => {
    const first = s.rows[0];
    const newest = s.rows.at(-1);
    return first && newest ? [{ first: first.month, newest: newest.month, done: newest.percent?.gte(100) ?? false }] : [];
  });
  return (span ? all : all.slice(-max)).map((month) => {
    const behind = reach.filter((r) => r.first < month && r.newest < month && !r.done).length;
    let under = zero();
    let over = zero();
    let earned = zero();
    let invoiced = zero();
    let counted = 0;
    let unknown = 0;
    for (const s of stades) {
      const r = s.rows.find((x) => x.month === month);
      if (!r) continue;
      if (!r.billing || !r.invoiced) {
        unknown += 1;
        continue;
      }
      counted += 1;
      earned = earned.plus(r.earned);
      invoiced = invoiced.plus(r.invoiced.amount);
      if (r.billing.state === "under") under = under.plus(r.billing.difference.abs());
      if (r.billing.state === "over") over = over.plus(r.billing.difference);
    }
    return { month, under, over, earned, invoiced, counted, unknown, behind };
  });
}
