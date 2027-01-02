import {
  type Currency,
  type Dec,
  type InOutMonth,
  type InvoiceFlaw,
  type PaymentMilestone,
  parseDecimal,
  readPaymentPlan,
} from "@omnie/finance";
import { type DesktopUi, fill } from "@omnie/localization";
import type { Accuracy } from "./accuracy.ts";
import { soldAs } from "./contribution.ts";
import type { ExportCell, ExportRow, ExportTable, Report } from "./export.ts";
import { forecastOf } from "./forecast.ts";
import type { Figure, ProjectRow } from "./ipc.ts";
import type { MoneyFlow } from "./money-flow.ts";
import type { Records, RecordsFailure } from "./records.ts";
import type { MoneyMonth, StadeFlaw, StadeRow } from "./stade-record.ts";
import type { FirmRow } from "./subcontracts.ts";

// Nøgletal (module 9): the business on one page. Here, the figures worked out from the projects as read (each one's
// Budgetark and e-conomic): what is sold and its DG, where the jobs are expected to end (Hvor ender vi?, the same rule as
// a project's page) and its DG, and what is invoiced. A project whose figure can't be known is left out of that figure
// and counted, never taken for 0 (FIN-011). Exact: decimals, never floating point; the points a DG moved are rounded to
// one decimal only for saying and drawing.

const zero = () => parseDecimal("0");
/** A figure as a decimal; unknown where it isn't known, or isn't a decimal Omnie can add exactly. */
function amountOf(f: Figure): Dec | null {
  if (f.state !== "known") return null;
  try {
    return parseDecimal(f.amount);
  } catch {
    return null;
  }
}
/** A share in percent to one decimal, half away from zero; null where the whole is nothing or less. */
export function percentOf(part: Dec, whole: Dec): Dec | null {
  if (!whole.gt(0)) return null;
  return part.dividedBy(whole).times(100).toDecimalPlaces(1);
}

/** Why a project is left out of DG per project. */
export type MarginLeftOut = "no-budgetark" | "unknown" | "nothing-sold";

/** A project's DG as sold (Budget PROJEKT) and as expected now (Hvor ender vi?), on the same revenue. */
export interface MarginRow {
  readonly key: string;
  readonly number: string;
  readonly name: string;
  /** Budget PROJEKT's revenue: the contract and its signed changes. */
  readonly revenue: Dec;
  /** DB as sold, and as expected now. */
  readonly sold: Dec;
  readonly expected: Dec;
  /** DG in percent to one decimal, as sold and as expected. */
  readonly soldRatio: Dec;
  readonly expectedRatio: Dec;
  /** Expected less sold, in points. */
  readonly moved: Dec;
}

export interface Margins {
  /** The projects whose DG is known both ways, the most fallen first. */
  readonly rows: readonly MarginRow[];
  readonly leftOut: readonly { readonly key: string; readonly number: string; readonly name: string; readonly why: MarginLeftOut }[];
}

/** How many projects the DG is of, where open ones are left out of it: on a phone, which has none of the Budgetarks, it was one job's and
 * read as the firm's (a full case, 2027-01-02). Null where none is: a job closed years ago without a Budgetark isn't missed. */
export function coverage(m: Margins, projects: readonly ProjectRow[]): { readonly counted: number; readonly all: number } | null {
  const closed = new Set(projects.filter((p) => p.economic?.closed).map((p) => p.key));
  const missed = m.leftOut.filter((l) => l.why !== "nothing-sold" && !closed.has(l.key)).length;
  return missed === 0 ? null : { counted: m.rows.length, all: m.rows.length + missed };
}

export function margins(projects: readonly ProjectRow[]): Margins {
  const rows: MarginRow[] = [];
  const leftOut: Margins["leftOut"][number][] = [];
  for (const p of projects) {
    const out = (why: MarginLeftOut) => leftOut.push({ key: p.key, number: p.number, name: p.name, why });
    if (!p.plan && !p.budget) {
      out("no-budgetark");
      continue;
    }
    const original = soldAs(p);
    const revenue = amountOf(original.revenue);
    const sold = amountOf(original.db);
    const expected = amountOf(forecastOf(p).result);
    if (revenue === null || sold === null || expected === null) {
      out("unknown");
      continue;
    }
    const soldRatio = percentOf(sold, revenue);
    const expectedRatio = percentOf(expected, revenue);
    if (soldRatio === null || expectedRatio === null) {
      out("nothing-sold");
      continue;
    }
    rows.push({
      key: p.key,
      number: p.number,
      name: p.name,
      revenue,
      sold,
      expected,
      soldRatio,
      expectedRatio,
      moved: expectedRatio.minus(soldRatio),
    });
  }
  rows.sort((a, b) => a.moved.comparedTo(b.moved) || a.number.localeCompare(b.number, "da", { numeric: true }));
  return { rows, leftOut };
}

/** The portfolio now: what is sold, as Projekter sums it; sold and expected DB, summed over the projects whose DG is known
 * both ways; invoiced against the approved revenue, summed over the projects where both are known. */
export interface PortfolioNow {
  /** Solgt: the approved revenue of every project where it is known, the same sum as Projekter's. */
  readonly approved: Dec;
  readonly approvedCounted: number;
  readonly approvedLeftOut: number;
  /** The approved revenue of the projects in the DG figures only: what their DG is worked out on. */
  readonly revenue: Dec;
  readonly sold: Dec;
  readonly soldRatio: Dec | null;
  readonly expected: Dec;
  readonly expectedRatio: Dec | null;
  /** Expected DG less sold DG, in points. */
  readonly moved: Dec | null;
  /** The projects in the DG figures, and those left out. */
  readonly counted: number;
  readonly leftOut: number;
  readonly invoiced: Dec;
  /** The approved revenue of the projects whose invoicing is known, and what share of it is invoiced. */
  readonly invoicedOf: Dec;
  readonly invoicedShare: Dec | null;
  readonly invoicedCounted: number;
  readonly invoicedLeftOut: number;
}

export function portfolioNow(projects: readonly ProjectRow[], m: Margins = margins(projects)): PortfolioNow {
  let revenue = zero();
  let sold = zero();
  let expected = zero();
  for (const r of m.rows) {
    revenue = revenue.plus(r.revenue);
    sold = sold.plus(r.sold);
    expected = expected.plus(r.expected);
  }
  const soldRatio = percentOf(sold, revenue);
  const expectedRatio = percentOf(expected, revenue);
  let approved = zero();
  let approvedCounted = 0;
  for (const p of projects) {
    const r = amountOf(p.revenue);
    if (r === null) continue;
    approved = approved.plus(r);
    approvedCounted += 1;
  }
  let invoiced = zero();
  let invoicedOf = zero();
  let invoicedCounted = 0;
  for (const p of projects) {
    const i = amountOf(p.invoiced);
    const r = amountOf(p.revenue);
    if (i === null || r === null) continue;
    invoiced = invoiced.plus(i);
    invoicedOf = invoicedOf.plus(r);
    invoicedCounted += 1;
  }
  return {
    approved,
    approvedCounted,
    approvedLeftOut: projects.length - approvedCounted,
    revenue,
    sold,
    soldRatio,
    expected,
    expectedRatio,
    moved: soldRatio !== null && expectedRatio !== null ? expectedRatio.minus(soldRatio) : null,
    counted: m.rows.length,
    leftOut: m.leftOut.length,
    invoiced,
    invoicedOf,
    invoicedShare: percentOf(invoiced, invoicedOf),
    invoicedCounted,
    invoicedLeftOut: projects.length - invoicedCounted,
  };
}

/** A DG that fell more than this many points since it was sold is said in the bad colour. */
export const FELL_POINTS = 2;

/** The DG axis: from below the lowest DG to above the highest, at least 5 points wide, in steps of 2, 5, 10, 20, 50…
 * points, the shortest that gives at most 8 lines, a line and a label at each. It starts near the lowest DG, so a point
 * or two between projects shows, and goes to 0 only where a DG is under 5 % or below 0: a loss is read against it.
 * Drawing only: the figures said are the decimals'. */
export interface DgAxis {
  readonly from: number;
  readonly to: number;
  readonly ticks: readonly number[];
}

const STEPS = [2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10000];
/** Under this DG (in %), the axis goes to 0. */
const NEAR_ZERO = 5;

export function dgAxis(rows: readonly MarginRow[]): DgAxis {
  const all = rows.flatMap((r) => [Number(r.soldRatio.toFixed(1)), Number(r.expectedRatio.toFixed(1))]);
  if (all.length === 0) return { from: 0, to: 10, ticks: [0, 10] };
  const lowest = Math.min(...all);
  const low = lowest < NEAR_ZERO ? Math.min(0, lowest) : lowest;
  const high = Math.max(...all, low + 5);
  const step = STEPS.find((s) => Math.ceil(high / s) - Math.floor(low / s) <= 8) ?? (STEPS.at(-1) as number);
  const from = Math.floor(low / step) * step;
  const to = Math.ceil(high / step) * step;
  const ticks: number[] = [];
  for (let v = from; v <= to; v += step) ticks.push(v);
  return { from, to, ticks };
}

/** Where a DG sits on the axis, in percent of its width. */
export const along = (axis: DgAxis, ratio: Dec): number => ((Number(ratio.toFixed(1)) - axis.from) / (axis.to - axis.from)) * 100;

/** The stade now, summed over the projects with one: each at its newest month, work done beside what was invoiced by
 * its end, as Stade's own figures. A project whose invoicing that month isn't known is left out and counted. */
export interface StadeNow {
  readonly earned: Dec;
  readonly invoiced: Dec;
  readonly under: Dec;
  readonly over: Dec;
  readonly counted: number;
  readonly unknown: number;
  /** The newest month any of them is at, or null where none has a month. */
  readonly month: string | null;
}

export function stadeNow(projects: readonly (readonly StadeRow[])[]): StadeNow {
  let earned = zero();
  let invoiced = zero();
  let under = zero();
  let over = zero();
  let counted = 0;
  let unknown = 0;
  let month: string | null = null;
  for (const rows of projects) {
    const last = rows.at(-1);
    if (!last) continue;
    if (month === null || last.month > month) month = last.month;
    if (!last.invoiced || !last.billing) {
      unknown += 1;
      continue;
    }
    counted += 1;
    earned = earned.plus(last.earned);
    invoiced = invoiced.plus(last.invoiced.amount);
    if (last.billing.state === "under") under = under.plus(last.billing.difference.abs());
    if (last.billing.state === "over") over = over.plus(last.billing.difference);
  }
  return { earned, invoiced, under, over, counted, unknown, month };
}

// ── The payment plans, read for their rows ───────────────────────────────────────────────────────────────────────────

/** A plan's rows, with its record and project: what Nøgletal needs of it. */
export interface PlanRows {
  readonly id: string;
  readonly project: string | null;
  readonly currency: Currency;
  readonly milestones: readonly PaymentMilestone[];
}

export type PlansRows =
  | { readonly state: "failed"; readonly failure: RecordsFailure }
  | { readonly state: "ready"; readonly plans: readonly PlanRows[]; readonly unreadable: number };

/** The organization's payment plans, each read whole; one gone since the list was read left out, one that can't be read
 * counted. Not Betalingsplaner's reader: that reads the sold calculations and change orders too, which aren't needed here. */
export async function readPlanRows(records: Records): Promise<PlansRows> {
  const heads = await records.list("payment-plan");
  if (!heads.ok) return { state: "failed", failure: heads.failure };
  const bodies = await Promise.all(heads.value.records.map((h) => records.get("payment-plan", h.id)));
  const plans: PlanRows[] = [];
  let unreadable = 0;
  for (const got of bodies) {
    if (!got.ok) {
      if (got.failure.code !== "not-found") return { state: "failed", failure: got.failure };
      continue;
    }
    const read = readPaymentPlan(got.value.body);
    if (read.ok)
      plans.push({
        id: got.value.head.id,
        project: got.value.head.project,
        currency: read.plan.currency,
        milestones: read.plan.milestones,
      });
    else unreadable += 1;
  }
  return { state: "ready", plans, unreadable };
}

// ── Money in and out, month by month (9b) ────────────────────────────────────────────────────────────────────────────

// Ind og ud and Til fakturering are worked out in @omnie/finance, where the portal's agents read them too (module 10b).
export {
  type InOut,
  type InOutMonth,
  inAndOut,
  type Span,
  sharedSpan,
  spanOf,
  type ToInvoice,
  toInvoice,
} from "@omnie/finance";

// ── In kroner ────────────────────────────────────────────────────────────────────────────────────────────────────────

/** A record Nøgletal leaves out of its figures, as it isn't in kroner. */
export type Apart =
  | { readonly what: "payment-plan"; readonly id: string; readonly project: string | null; readonly currency: Currency }
  | { readonly what: "stade"; readonly id: string; readonly project: string | null; readonly currency: Currency }
  | {
      readonly what: "subcontract";
      readonly id: string;
      readonly project: string | null;
      readonly currency: Currency;
      readonly firm: string;
    };

/** What Nøgletal counts: kroner, as its figures and the Budgetarks are. A plan, stade or subcontract in another currency
 * (a record may be in EUR, SEK or NOK) is never added to them: it is set apart, and At se på says so. */
export function inKroner<
  P extends { readonly id: string; readonly project: string | null; readonly currency: Currency },
  S extends { readonly head: { readonly id: string; readonly project: string | null }; readonly stade: { readonly currency: Currency } },
  F extends {
    readonly firm: {
      readonly head: { readonly id: string; readonly project: string | null };
      readonly body: { readonly currency: Currency; readonly name: string };
    };
  },
>(read: { readonly plans: readonly P[]; readonly stades: readonly S[]; readonly firms: readonly F[] }) {
  const apart: Apart[] = [];
  const plans = read.plans.filter((p) => {
    if (p.currency === "DKK") return true;
    apart.push({ what: "payment-plan", id: p.id, project: p.project, currency: p.currency });
    return false;
  });
  const stades = read.stades.filter((s) => {
    if (s.stade.currency === "DKK") return true;
    apart.push({ what: "stade", id: s.head.id, project: s.head.project, currency: s.stade.currency });
    return false;
  });
  const firms = read.firms.filter((f) => {
    if (f.firm.body.currency === "DKK") return true;
    const { head, body } = f.firm;
    apart.push({ what: "subcontract", id: head.id, project: head.project, currency: body.currency, firm: body.name });
    return false;
  });
  return { plans, stades, firms, apart };
}

// ── At se på (9b) ────────────────────────────────────────────────────────────────────────────────────────────────────

/** Something a module finds on a project, with what it is about; the view says it and gives the way to its fix. */
export type LookAt =
  /** DG expected fell more than FELL_POINTS since it was sold. Way: the project. */
  | { readonly kind: "fell"; readonly moved: Dec }
  /** The project is over its budget (overview's rule), by how much where its budget left is known. Way: the project. */
  | { readonly kind: "over-budget"; readonly by: Dec | null }
  /** Payment plan rows dated before today with no invoice. Way: the plan. */
  | { readonly kind: "instalments-overdue"; readonly plan: string; readonly count: number; readonly amount: Dec; readonly oldest: string }
  /** The stade: a month missing, invoiced behind the work, or cost ahead of it. Way: Stade for the project. */
  | { readonly kind: "stade"; readonly flaw: Extract<StadeFlaw, { kind: "month-missing" | "under-invoiced" | "cost-ahead" }> }
  /** A subcontractor's invoice beyond the work or the contract, or past its due date. Way: Underentreprenører. */
  | {
      readonly kind: "subcontract";
      readonly firm: string;
      readonly invoice: string;
      readonly flaw: Extract<InvoiceFlaw, { kind: "beyond-work" | "beyond-contract" | "due" }>;
    }
  /** A record in another currency than kroner, so not in Nøgletal's figures (inKroner). Way: its page. */
  | { readonly kind: "other-currency"; readonly apart: Apart };

export interface LookAtProject {
  readonly number: string;
  readonly name: string;
  /** The project's key in the list, to open its page; null where the list doesn't have it. */
  readonly key: string | null;
  readonly items: readonly LookAt[];
}

/** How much a thing matters: a fall in DG, over budget, money not invoiced or paid beyond the work first. */
const weight = (l: LookAt): number =>
  l.kind === "fell" || l.kind === "over-budget"
    ? 0
    : l.kind === "instalments-overdue" || l.kind === "subcontract" || l.kind === "other-currency"
      ? 1
      : 2;

export function lookAt(input: {
  readonly projects: readonly ProjectRow[];
  readonly margins: Margins;
  readonly plans: readonly { readonly id: string; readonly project: string | null; readonly milestones: readonly PaymentMilestone[] }[];
  readonly stades: readonly { readonly project: string | null; readonly flaws: readonly StadeFlaw[] }[];
  readonly firms: readonly FirmRow[];
  /** The records inKroner set apart: each is said, so none is left out unsaid. */
  readonly apart?: readonly Apart[];
  readonly today: string;
}): LookAtProject[] {
  const by = new Map<string, LookAt[]>();
  const add = (project: string | null, item: LookAt) => {
    if (project === null) return;
    by.set(project, [...(by.get(project) ?? []), item]);
  };
  for (const r of input.margins.rows) if (r.moved.lt(-FELL_POINTS)) add(r.number, { kind: "fell", moved: r.moved });
  for (const p of input.projects)
    if (p.status === "over-budget") {
      const left = amountOf(p.budgetLeft);
      add(p.number, { kind: "over-budget", by: left?.lt(0) ? left.abs() : null });
    }
  for (const plan of input.plans) {
    const late = plan.milestones.filter((m) => m.invoice === null && m.due !== null && m.due < input.today);
    if (late.length === 0) continue;
    add(plan.project, {
      kind: "instalments-overdue",
      plan: plan.id,
      count: late.length,
      amount: late.reduce((a, m) => a.plus(parseDecimal(m.amount)), zero()),
      oldest: late.map((m) => m.due as string).sort()[0] as string,
    });
  }
  for (const s of input.stades)
    for (const flaw of s.flaws)
      if (flaw.kind === "month-missing" || flaw.kind === "under-invoiced" || flaw.kind === "cost-ahead")
        add(s.project, { kind: "stade", flaw });
  for (const row of input.firms)
    for (const [id, flaws] of row.flaws) {
      const bill = row.bills.find((b) => b.head.id === id);
      if (!bill) continue;
      for (const flaw of flaws)
        if (flaw.kind === "beyond-work" || flaw.kind === "beyond-contract" || (flaw.kind === "due" && flaw.days < 0))
          add(row.firm.head.project, { kind: "subcontract", firm: row.firm.body.name, invoice: bill.body.number, flaw });
    }
  for (const apart of input.apart ?? []) add(apart.project, { kind: "other-currency", apart });
  const out: LookAtProject[] = [...by.entries()].map(([number, items]) => {
    const p = input.projects.find((x) => x.number === number);
    return { number, name: p?.name ?? "", key: p?.key ?? null, items: [...items].sort((a, b) => weight(a) - weight(b)) };
  });
  const worst = (p: LookAtProject) => Math.min(...p.items.map(weight));
  return out.sort(
    (a, b) => worst(a) - worst(b) || b.items.length - a.items.length || a.number.localeCompare(b.number, "da", { numeric: true }),
  );
}

// ── The export ───────────────────────────────────────────────────────────────────────────────────────────────────────

const text = (s: string): ExportCell => ({ kind: "text", text: s });
const amountCell = (d: Dec | null): ExportCell => (d === null ? null : { kind: "amount", amount: d.toDecimalPlaces(2).toFixed() });
const percentCell = (d: Dec | null): ExportCell => (d === null ? null : { kind: "percent", percent: d.toDecimalPlaces(2).toFixed() });
const count = (n: number): ExportCell => ({ kind: "count", count: n });
const row = (cells: readonly ExportCell[], look: ExportRow["look"] = "plain"): ExportRow => ({ cells, look });

/** Fra salg til DB as a sheet: a row per project, a column per kind of cost. */
function flowTable(x: DesktopUi["keyFigures"]["export"], flow: MoneyFlow, kinds: readonly string[]): ExportTable {
  return {
    sheet: x.sheetFlow,
    title: null,
    header: [x.project, x.projectName, x.revenue, ...kinds, x.expectedDb],
    rows: flow.projects.map((p) =>
      row([
        text(p.number),
        text(p.name),
        amountCell(p.sold),
        ...flow.kinds.map((k) => amountCell(p.costs.get(k.key) ?? zero())),
        amountCell(p.db),
      ]),
    ),
    notes: [x.exclVat, x.flowNote],
    freezeColumns: 2,
    reads: { lead: [1], quiet: [0], total: { label: x.total, columns: Array.from({ length: kinds.length + 2 }, (_, i) => i + 2) } },
  };
}

/** Hvor godt ramte vi? as a sheet: a row per project under each kind of cost. */
function accuracyTable(x: DesktopUi["keyFigures"]["export"], a: Accuracy, kinds: readonly string[]): ExportTable {
  return {
    sheet: x.sheetAccuracy,
    title: null,
    header: [x.kind, x.project, x.projectName, x.closed, x.calculated, x.ended, x.difference, x.differencePercent],
    rows: a.kinds.flatMap((k, i) =>
      k.jobs.map((j) =>
        row([
          text(kinds[i] ?? ""),
          text(j.number),
          text(j.name),
          text(j.closed ? x.yes : x.no),
          amountCell(j.planned),
          amountCell(j.ended),
          amountCell(j.ended.minus(j.planned)),
          percentCell(j.ratio),
        ]),
      ),
    ),
    notes: [x.exclVat, x.accuracyNote],
    freezeColumns: 3,
    reads: { lead: [0, 2], quiet: [1, 3] },
  };
}

/** Nøgletal as a workbook's sheets, or CSV: the figures, DG per project, and, where the organization's records were
 * read, money in and out month by month, where the money is, and what there is to look at. */
export function keyFiguresReport(
  u: DesktopUi["keyFigures"],
  r: {
    readonly figures: readonly {
      readonly label: string;
      readonly value: Dec | null;
      readonly unit: "kr" | "percent";
      readonly note: string;
    }[];
    readonly margins: Margins;
    /** What is sold, to each kind of cost and the DB, project by project; the kinds with the names they are shown by. */
    readonly flow?: { readonly of: MoneyFlow; readonly kinds: readonly string[] } | null;
    /** Each kind of cost as calculated and as it ended, with the kinds' names. */
    readonly accuracy?: { readonly of: Accuracy; readonly kinds: readonly string[] } | null;
    readonly inOut: readonly InOutMonth[] | null;
    /** The instalments without a date, which are in no month: what of them is invoiced, and what is planned. */
    readonly undated?: { readonly invoiced: Dec; readonly planned: Dec } | null;
    /** How many of the projects have a payment plan: the others' invoicing isn't in Ind og ud. */
    readonly planned?: { readonly plans: number; readonly projects: number };
    /** Every project's months added up (export.ts, portfolioMonthsTable), last. */
    readonly all?: ExportTable | null;
    readonly money: readonly MoneyMonth[] | null;
    readonly lookAt: readonly { readonly number: string; readonly name: string; readonly what: string }[] | null;
  },
): Report {
  const x = u.export;
  const m = r.margins;
  return {
    heading: [u.title],
    tables: [
      {
        sheet: x.sheetFigures,
        title: null,
        header: [x.figure, x.amount, x.percent, x.note],
        rows: r.figures.map((f) =>
          row([
            text(f.label),
            f.unit === "kr" ? amountCell(f.value) : null,
            f.unit === "percent" ? percentCell(f.value) : null,
            f.note ? text(f.note) : null,
          ]),
        ),
        notes: [x.exclVat],
        freezeColumns: 1,
        reads: { lead: [0], quiet: [3] },
      },
      ...(r.lookAt === null
        ? []
        : [
            {
              sheet: x.sheetLookAt,
              title: null,
              header: [x.project, x.projectName, x.what],
              rows: r.lookAt.map((l) => row([text(l.number), text(l.name), text(l.what)])),
              notes: [],
              freezeColumns: 2,
              reads: { lead: [1], quiet: [0] },
            },
          ]),
      {
        sheet: x.sheetMargins,
        title: null,
        header: [x.project, x.projectName, x.revenue, x.soldDb, x.soldDg, x.expectedDb, x.expectedDg, x.moved],
        rows: m.rows.map((mr) =>
          row([
            text(mr.number),
            text(mr.name),
            amountCell(mr.revenue),
            amountCell(mr.sold),
            percentCell(mr.soldRatio),
            amountCell(mr.expected),
            percentCell(mr.expectedRatio),
            amountCell(mr.moved),
          ]),
        ),
        notes: [
          x.exclVat,
          ...m.leftOut.map((l) =>
            fill(x.leftOut, {
              project: l.name ? `${l.number} ${l.name}` : l.number,
              why: l.why === "no-budgetark" ? x.noBudgetark : l.why === "unknown" ? x.unknown : x.nothingSold,
            }),
          ),
        ],
        freezeColumns: 2,
        reads: { lead: [1], quiet: [0], total: { label: x.total, columns: [2, 3, 5] } },
      },
      ...(r.flow && r.flow.of.projects.length > 0 ? [flowTable(x, r.flow.of, r.flow.kinds)] : []),
      ...(r.accuracy?.of.kinds.some((k) => k.jobs.length > 0) ? [accuracyTable(x, r.accuracy.of, r.accuracy.kinds)] : []),
      ...(r.inOut === null
        ? []
        : [
            {
              sheet: x.sheetInOut,
              title: null,
              header: [x.month, x.invoicedCol, x.plannedCol, x.overdueCol, x.approvedCol, x.waitingCol],
              rows: [
                ...r.inOut.map((mm) =>
                  row([
                    text(mm.month),
                    amountCell(mm.invoiced),
                    amountCell(mm.planned),
                    amountCell(mm.overdue),
                    amountCell(mm.approved),
                    // The export's columns are kept as they were: held invoices with those still to decide.
                    amountCell(mm.waiting.plus(mm.held)),
                  ]),
                ),
                // In no month, and said here rather than left out: the sheet's own sum is then the plans'.
                ...(r.undated
                  ? [row([text(x.undatedRow), amountCell(r.undated.invoiced), amountCell(r.undated.planned), null, null, null])]
                  : []),
              ],
              notes: [
                x.exclVat,
                x.inOutNote,
                ...(r.planned && r.planned.plans < r.planned.projects
                  ? [fill(r.all ? x.plansOnlySheet : x.plansOnly, { ...r.planned, sheet: r.all?.sheet ?? "" })]
                  : []),
              ],
              freezeColumns: 1,
              reads: { lead: [0], total: { label: x.total, columns: [1, 2, 3, 4, 5] } },
            },
          ]),
      ...(r.money === null
        ? []
        : [
            {
              sheet: x.sheetMoney,
              title: null,
              header: [x.month, x.earned, x.invoiced, x.under, x.over, x.counted, x.notKnown],
              rows: r.money.map((mm) =>
                row([
                  text(mm.month),
                  amountCell(mm.earned),
                  amountCell(mm.invoiced),
                  amountCell(mm.under),
                  amountCell(mm.over),
                  count(mm.counted),
                  count(mm.unknown),
                ]),
              ),
              notes: [x.exclVat, x.moneyNote],
              freezeColumns: 1,
              reads: { lead: [0], quiet: [5, 6] },
            },
          ]),
      ...(r.all ? [r.all] : []),
    ],
  };
}
