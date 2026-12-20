import { type Dec, type InvoiceFlaw, type PaymentMilestone, parseDecimal, readPaymentPlan } from "@omnie/finance";
import { type DesktopUi, fill } from "@omnie/localization";
import { contribution, originalBudget } from "./contribution.ts";
import type { ExportCell, ExportRow, Report } from "./export.ts";
import { forecast } from "./forecast.ts";
import type { Figure, ProjectRow } from "./ipc.ts";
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

export function margins(projects: readonly ProjectRow[]): Margins {
  const rows: MarginRow[] = [];
  const leftOut: Margins["leftOut"][number][] = [];
  for (const p of projects) {
    const out = (why: MarginLeftOut) => leftOut.push({ key: p.key, number: p.number, name: p.name, why });
    if (!p.plan) {
      out("no-budgetark");
      continue;
    }
    const revenue = amountOf(originalBudget(p.plan).revenue);
    const sold = amountOf(contribution(p.plan));
    const expected = amountOf(forecast(p.plan, p.costToDate, p.commitments).result);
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
    if (read.ok) plans.push({ id: got.value.head.id, project: got.value.head.project, milestones: read.plan.milestones });
    else unreadable += 1;
  }
  return { state: "ready", plans, unreadable };
}

// ── Money in and out, month by month (9b) ────────────────────────────────────────────────────────────────────────────

/** A month: what the payment plans invoice the customers, and what the subcontractors invoice, all excl. VAT. */
export interface InOutMonth {
  readonly month: string;
  /** The plans' rows dated that month that name an invoice. */
  readonly invoiced: Dec;
  /** And those that don't yet: still to invoice. */
  readonly planned: Dec;
  /** Of `planned`, what is dated before today: overdue to invoice. */
  readonly overdue: Dec;
  /** Subcontractors' invoices dated that month: what was approved of those decided, and the amount of those still to
   * decide or held. */
  readonly approved: Dec;
  readonly waiting: Dec;
}

export interface InOut {
  /** Every month from the first with anything to the last, at most `max`: those around today kept. */
  readonly months: readonly InOutMonth[];
  /** Rows of the plans without a date: not in any month, said. */
  readonly undated: Dec;
  readonly undatedCount: number;
  /** Months with anything left out of `months` before and after it. */
  readonly earlier: number;
  readonly later: number;
}

const monthOf = (date: string) => date.slice(0, 7);
const addMonths = (month: string, by: number) => {
  const [y, m] = month.split("-").map(Number) as [number, number];
  const i = y * 12 + (m - 1) + by;
  return `${String(Math.floor(i / 12)).padStart(4, "0")}-${String((i % 12) + 1).padStart(2, "0")}`;
};

/** Months "YYYY-MM" from `from` to `to`, both in it. */
export interface Span {
  readonly from: string;
  readonly to: string;
}

/** One span for Nøgletal's month charts, so a month sits in the same place in each (the audit of 2026-12-20, Charts 8):
 * from the earliest month any of them has to the latest, at most `max` months, the newest kept. Null where none has any. */
export function sharedSpan(spans: readonly (Span | null)[], max = 24): Span | null {
  const given = spans.filter((s): s is Span => s !== null);
  if (given.length === 0) return null;
  const to = given
    .map((s) => s.to)
    .sort()
    .at(-1) as string;
  const first = given.map((s) => s.from).sort()[0] as string;
  return { from: [first, addMonths(to, 1 - max)].sort()[1] as string, to };
}

/** The months a list starts and ends with, as a span; null where it has none. */
export const spanOf = (months: readonly { readonly month: string }[]): Span | null => {
  const first = months[0];
  const last = months.at(-1);
  return first && last ? { from: first.month, to: last.month } : null;
};

/** Money in and out month by month: by default from 11 months back to 12 ahead, cut to the months with anything; on
 * exactly `span`'s months where it is given (Nøgletal's shared span). */
export function inAndOut(
  plans: readonly { readonly milestones: readonly PaymentMilestone[] }[],
  firms: readonly FirmRow[],
  today: string,
  back = 11,
  ahead = 12,
  span?: Span,
): InOut {
  const at = new Map<string, { invoiced: Dec; planned: Dec; overdue: Dec; approved: Dec; waiting: Dec }>();
  const month = (m: string) => {
    let got = at.get(m);
    if (!got) {
      got = { invoiced: zero(), planned: zero(), overdue: zero(), approved: zero(), waiting: zero() };
      at.set(m, got);
    }
    return got;
  };
  let undated = zero();
  let undatedCount = 0;
  for (const plan of plans) {
    for (const row of plan.milestones) {
      const amount = parseDecimal(row.amount);
      if (row.due === null) {
        undated = undated.plus(amount);
        undatedCount += 1;
        continue;
      }
      const m = month(monthOf(row.due));
      if (row.invoice !== null) m.invoiced = m.invoiced.plus(amount);
      else {
        m.planned = m.planned.plus(amount);
        if (row.due < today) m.overdue = m.overdue.plus(amount);
      }
    }
  }
  for (const firm of firms) {
    for (const bill of firm.bills) {
      const m = month(monthOf(bill.body.date));
      if (bill.head.state === "approved") m.approved = m.approved.plus(parseDecimal(bill.body.approved ?? bill.body.amount));
      else m.waiting = m.waiting.plus(parseDecimal(bill.body.amount));
    }
  }
  const all = [...at.keys()].sort();
  const first = all[0];
  const last = all.at(-1);
  if (first === undefined || last === undefined) return { months: [], undated, undatedCount, earlier: 0, later: 0 };
  const now = monthOf(today);
  // The later of the first month and the window's start; the earlier of the last and its end ("YYYY-MM" sorts as dates).
  const from = span?.from ?? ([first, addMonths(now, -back)].sort()[1] as string);
  const to = span?.to ?? ([last, addMonths(now, ahead)].sort()[0] as string);
  const months: InOutMonth[] = [];
  for (let m = from; m <= to; m = addMonths(m, 1)) {
    const got = at.get(m);
    months.push({ month: m, ...(got ?? { invoiced: zero(), planned: zero(), overdue: zero(), approved: zero(), waiting: zero() }) });
  }
  return {
    months,
    undated,
    undatedCount,
    earlier: all.filter((m) => m < from).length,
    later: all.filter((m) => m > to).length,
  };
}

/** The plans' rows to invoice: due within `days` from today, and overdue (dated before today, no invoice yet). */
export interface ToInvoice {
  readonly soon: Dec;
  readonly soonCount: number;
  readonly overdue: Dec;
  readonly overdueCount: number;
  /** The oldest overdue row's date. */
  readonly oldest: string | null;
}

export function toInvoice(plans: readonly { readonly milestones: readonly PaymentMilestone[] }[], today: string, days = 30): ToInvoice {
  const until = new Date(Date.parse(`${today}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
  let soon = zero();
  let soonCount = 0;
  let overdue = zero();
  let overdueCount = 0;
  let oldest: string | null = null;
  for (const plan of plans) {
    for (const row of plan.milestones) {
      if (row.invoice !== null || row.due === null) continue;
      const amount = parseDecimal(row.amount);
      if (row.due < today) {
        overdue = overdue.plus(amount);
        overdueCount += 1;
        if (oldest === null || row.due < oldest) oldest = row.due;
      } else if (row.due <= until) {
        soon = soon.plus(amount);
        soonCount += 1;
      }
    }
  }
  return { soon, soonCount, overdue, overdueCount, oldest };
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
    };

export interface LookAtProject {
  readonly number: string;
  readonly name: string;
  /** The project's key in the list, to open its page; null where the list doesn't have it. */
  readonly key: string | null;
  readonly items: readonly LookAt[];
}

/** How much a thing matters: a fall in DG, over budget, money not invoiced or paid beyond the work first. */
const weight = (l: LookAt): number =>
  l.kind === "fell" || l.kind === "over-budget" ? 0 : l.kind === "instalments-overdue" || l.kind === "subcontract" ? 1 : 2;

export function lookAt(input: {
  readonly projects: readonly ProjectRow[];
  readonly margins: Margins;
  readonly plans: readonly { readonly id: string; readonly project: string | null; readonly milestones: readonly PaymentMilestone[] }[];
  readonly stades: readonly { readonly project: string | null; readonly flaws: readonly StadeFlaw[] }[];
  readonly firms: readonly FirmRow[];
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
const count = (n: number): ExportCell => ({ kind: "count", count: n });
const row = (cells: readonly ExportCell[], look: ExportRow["look"] = "plain"): ExportRow => ({ cells, look });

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
    readonly inOut: readonly InOutMonth[] | null;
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
            f.unit === "percent" ? amountCell(f.value) : null,
            f.note ? text(f.note) : null,
          ]),
        ),
        notes: [x.exclVat],
        freezeColumns: 1,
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
            amountCell(mr.soldRatio),
            amountCell(mr.expected),
            amountCell(mr.expectedRatio),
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
      },
      ...(r.inOut === null
        ? []
        : [
            {
              sheet: x.sheetInOut,
              title: null,
              header: [x.month, x.invoicedCol, x.plannedCol, x.overdueCol, x.approvedCol, x.waitingCol],
              rows: r.inOut.map((mm) =>
                row([
                  text(mm.month),
                  amountCell(mm.invoiced),
                  amountCell(mm.planned),
                  amountCell(mm.overdue),
                  amountCell(mm.approved),
                  amountCell(mm.waiting),
                ]),
              ),
              notes: [x.exclVat, x.inOutNote],
              freezeColumns: 1,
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
            },
          ]),
    ],
  };
}
