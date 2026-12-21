import {
  changeOrderTotals,
  type Dec,
  decimalString,
  type Figure,
  inAndOut,
  newestApproved,
  type ProjectChangeOrder,
  parseDecimal,
  readBudget,
  readCalculation,
  readChangeOrder,
  readPaymentPlan,
  readStade,
  readSubcontract,
  readSubcontractInvoice,
  readTimesheet,
  toInvoice,
} from "@omnie/finance";
import type { Role } from "./constants.ts";
import { KINDS } from "./records.ts";
import type { OrgRecords, StoredRecord } from "./store/records.ts";

// Module 10b (ADR-0011 §4): the tools an agent reads an organization's records with, as its person and less.
//
// - **Read-only by construction.** A tool gets a ReadView: one method that reads, made from the store here. No method that
//   saves, approves or makes a record is within its reach.
// - **As the person.** Each kind is read only where the person's role reads it (records.ts KINDS); one it doesn't is
//   "withheld", never left out unsaid.
// - **Less than the person sees.** No project names or titles (free text, which may name the customer); no change order's
//   description; who approved a record by role, never by name; no person named at all.
// - **Exact figures.** Each is a decimal string with its source, or missing with its reason: never a zero for an unknown.
//   What only the Budgetark or e-conomic knows (the cost so far, what is invoiced in the books) isn't in the records, so it is
//   said missing, "not-in-records": nothing read from e-conomic goes to an agent (ADR-0002, D-5).

/** What a tool may reach of the organization's store: reading a kind's records, and nothing else. */
export interface ReadView {
  newest(kind: string): Promise<StoredRecord[]>;
}

/** The read view of a store: a new object with the one reading method, so the store's own can't be reached through it. */
export function readView(store: OrgRecords): ReadView {
  return { newest: (kind) => store.newest(kind) };
}

export type Source = "calculation" | "budget" | "change-order" | "payment-plan" | "stade" | "subcontract";

/** A figure as an agent gets it, as the desktop's MCP sends them (crates/omnie-ai policy.rs `SentFigure`). */
export type Sent =
  | { readonly state: "known"; readonly amount: string; readonly source: Source }
  | { readonly state: "missing"; readonly reason: string }
  | { readonly state: "withheld"; readonly reason: "role" };

const WITHHELD: Sent = { state: "withheld", reason: "role" };
const NOT_IN_RECORDS: Sent = { state: "missing", reason: "not-in-records" };

/** An amount to 12 decimals at most, half up, as Omnie keeps them ("0", never "-0"). */
const text = (d: Dec): string => decimalString(d.toDecimalPlaces(12));
const known = (amount: string, source: Source): Sent => ({ state: "known", amount, source });
const ofDec = (d: Dec, source: Source): Sent => known(text(d), source);
const ofFigure = (f: Figure<Dec>, source: Source): Sent => (f.known ? ofDec(f.value, source) : { state: "missing", reason: f.reason });
const missing = (reason: string): Sent => ({ state: "missing", reason });

/** The kinds the tools read, and whether the person's role reads each. */
const KINDS_READ = ["calculation", "budget", "change-order", "payment-plan", "stade", "subcontract", "subcontract-invoice"] as const;
type KindRead = (typeof KINDS_READ)[number];
const reads = (role: Role, kind: KindRead): boolean => KINDS[kind]?.read.includes(role) ?? false;

/** The records the person may read, by kind; a kind their role doesn't read is null. */
type Readable = Readonly<Record<KindRead, readonly StoredRecord[] | null>>;

async function readable(view: ReadView, role: Role): Promise<Readable> {
  const entries = await Promise.all(KINDS_READ.map(async (kind) => [kind, reads(role, kind) ? await view.newest(kind) : null] as const));
  return Object.fromEntries(entries) as Readable;
}

const ofProject = (records: readonly StoredRecord[] | null, project: string) => (records ?? []).filter((r) => r.head.project === project);

/** "017" before "18", "2" before "10": project numbers as people sort them. */
const byNumber = (a: string, b: string) => a.localeCompare(b, "da", { numeric: true });

// ---------------------------------------------------------------------------------------------------------------------
// What is sold: the project's newest approved budget, the contract sum with the additions approved so far.

function sold(r: Readable, project: string) {
  if (r.budget === null) return { revenue: WITHHELD, db: WITHHELD, dg: WITHHELD };
  const approved = ofProject(r.budget, project).flatMap((rec) => {
    const read = rec.head.state === "approved" ? readBudget(rec.body) : null;
    return read?.ok
      ? [
          {
            id: rec.head.id,
            approvedAt: rec.head.approvedAt,
            revises: read.budget.basis.kind === "budget" ? read.budget.basis.id : null,
            read,
          },
        ]
      : [];
  });
  const newest = newestApproved(approved);
  if (!newest) {
    const none = missing("no-approved-budget");
    return { revenue: none, db: none, dg: none };
  }
  return {
    revenue: known(newest.read.budget.revenue, "budget"),
    db: ofDec(newest.read.figures.margin, "budget"),
    dg: ofFigure(newest.read.figures.ratio, "budget"),
  };
}

function changeOrderSums(r: Readable, project: string) {
  if (r["change-order"] === null) return { signed: WITHHELD, pending: WITHHELD, signedCount: null, pendingCount: null };
  const orders = ofProject(r["change-order"], project).flatMap((rec) => {
    const read = readChangeOrder(rec.body);
    return read.ok ? [{ record: rec.head.state, order: read.order as ProjectChangeOrder }] : [];
  });
  const totals = changeOrderTotals(orders);
  return {
    signed: ofDec(totals.signed.revenue, "change-order"),
    signedCount: totals.signed.count,
    pending: ofDec(totals.pending.revenue, "change-order"),
    pendingCount: totals.pending.count,
  };
}

function plan(r: Readable, project: string) {
  if (r["payment-plan"] === null) return null;
  for (const rec of ofProject(r["payment-plan"], project)) {
    const read = readPaymentPlan(rec.body);
    if (read.ok) return read;
  }
  return null;
}

function stade(r: Readable, project: string) {
  if (r.stade === null) return null;
  for (const rec of ofProject(r.stade, project)) {
    const read = readStade(rec.body);
    if (read.ok) return read;
  }
  return null;
}

// ---------------------------------------------------------------------------------------------------------------------
// list_projects

const PAGE = 100;

export async function listProjects(view: ReadView, role: Role, cursor: unknown) {
  const r = await readable(view, role);
  const numbers = [
    ...new Set(KINDS_READ.flatMap((kind) => (r[kind] ?? []).flatMap((rec) => (rec.head.project === null ? [] : [rec.head.project])))),
  ].sort(byNumber);
  const from = typeof cursor === "string" && /^\d{1,6}$/.test(cursor) ? Number(cursor) : 0;
  const page = numbers.slice(from, from + PAGE);
  const projects = page.map((number) => {
    const p = plan(r, number);
    const s = stade(r, number);
    const newestMonth = s?.figures.months.at(-1) ?? null;
    return {
      number,
      sold: sold(r, number),
      changeOrders: changeOrderSums(r, number),
      paymentPlan:
        r["payment-plan"] === null
          ? { planned: WITHHELD, invoiced: WITHHELD, toInvoice: WITHHELD }
          : p
            ? {
                planned: ofDec(p.figures.planned, "payment-plan"),
                invoiced: ofDec(p.figures.invoiced, "payment-plan"),
                toInvoice: ofDec(p.figures.toInvoice, "payment-plan"),
              }
            : { planned: missing("no-payment-plan"), invoiced: missing("no-payment-plan"), toInvoice: missing("no-payment-plan") },
      stade:
        r.stade === null
          ? { month: null, earned: WITHHELD, percent: WITHHELD }
          : newestMonth
            ? {
                month: newestMonth.month,
                earned: ofDec(newestMonth.earned, "stade"),
                percent: newestMonth.percent === null ? missing("nothing-measured") : ofDec(newestMonth.percent, "stade"),
              }
            : { month: null, earned: missing("no-stade"), percent: missing("no-stade") },
      costToDate: NOT_IN_RECORDS,
      expectedDg: NOT_IN_RECORDS,
    };
  });
  return {
    projects,
    ...(from + PAGE < numbers.length ? { next: String(from + PAGE) } : {}),
    withheld: KINDS_READ.filter((kind) => r[kind] === null),
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// get_project

const head = (rec: StoredRecord) => ({
  state: rec.head.state,
  approvedByRole: rec.head.approvedRole,
  approvedAt: rec.head.approvedAt,
  updatedAt: rec.head.updatedAt,
});

export async function getProject(view: ReadView, role: Role, number: string, today: string) {
  const r = await readable(view, role);
  const any = KINDS_READ.some((kind) => ofProject(r[kind], number).length > 0);
  if (!any) return null;

  const calculations =
    r.calculation === null
      ? WITHHELD
      : ofProject(r.calculation, number).flatMap((rec) => {
          const read = readCalculation(rec.body);
          if (!read.ok) return [];
          return [
            {
              ...head(rec),
              cost: ofDec(read.figures.cost, "calculation"),
              price: ofFigure(read.figures.price, "calculation"),
              db: ofFigure(read.figures.margin, "calculation"),
              dg: ofFigure(read.figures.ratio, "calculation"),
            },
          ];
        });

  const budgets =
    r.budget === null
      ? WITHHELD
      : ofProject(r.budget, number).flatMap((rec) => {
          const read = readBudget(rec.body);
          if (!read.ok) return [];
          return [
            {
              ...head(rec),
              stage: read.budget.stage,
              revenue: known(read.budget.revenue, "budget"),
              cost: ofDec(read.figures.cost, "budget"),
              db: ofDec(read.figures.margin, "budget"),
              dg: ofFigure(read.figures.ratio, "budget"),
              changeOrdersTakenIn: read.budget.changeOrders?.length ?? 0,
            },
          ];
        });

  const changeOrders =
    r["change-order"] === null
      ? WITHHELD
      : {
          orders: ofProject(r["change-order"], number).flatMap((rec) => {
            const read = readChangeOrder(rec.body);
            if (!read.ok) return [];
            return [
              {
                number: read.order.number,
                // Signed is the store's approval; until then, where it stands.
                state: rec.head.state === "approved" ? "signed" : read.order.state,
                approvedByRole: rec.head.approvedRole,
                approvedAt: rec.head.approvedAt,
                revenue: known(read.order.revenue, "change-order"),
                cost: ofDec(read.figures.cost, "change-order"),
                db: ofDec(read.figures.margin, "change-order"),
                dg: ofFigure(read.figures.ratio, "change-order"),
              },
            ];
          }),
          ...changeOrderSums(r, number),
        };

  const p = plan(r, number);
  const paymentPlan =
    r["payment-plan"] === null
      ? WITHHELD
      : p
        ? {
            contract: p.plan.contract.kind,
            planned: ofDec(p.figures.planned, "payment-plan"),
            vat: ofDec(p.figures.vat, "payment-plan"),
            total: ofDec(p.figures.total, "payment-plan"),
            invoiced: ofDec(p.figures.invoiced, "payment-plan"),
            toInvoice: ofDec(p.figures.toInvoice, "payment-plan"),
            instalments: p.plan.milestones.map((m) => ({
              name: m.name,
              phase: m.phase,
              due: m.due,
              amount: known(m.amount, "payment-plan"),
              forChangeOrder: m.changeOrder !== null,
              // Paid is e-conomic's word by default (the organization's settings), which an agent doesn't get: invoiced is
              // as far as the plan goes here.
              state: m.invoice !== null ? "invoiced" : m.due !== null && m.due < today ? "overdue-to-invoice" : "planned",
            })),
          }
        : null;

  const s = stade(r, number);
  const stadeOut =
    r.stade === null
      ? WITHHELD
      : s
        ? {
            value: ofDec(s.figures.value, "stade"),
            months: s.figures.months.map((m) => ({
              month: m.month,
              earned: ofDec(m.earned, "stade"),
              percent: m.percent === null ? missing("nothing-measured") : ofDec(m.percent, "stade"),
            })),
          }
        : null;

  const invoices = (r["subcontract-invoice"] ?? []).flatMap((rec) => {
    const read = readSubcontractInvoice(rec.body);
    return read.ok ? [{ rec, invoice: read.invoice }] : [];
  });
  const subcontracts =
    r.subcontract === null
      ? WITHHELD
      : ofProject(r.subcontract, number).flatMap((rec) => {
          const read = readSubcontract(rec.body);
          if (!read.ok) return [];
          return [
            {
              firm: read.subcontract.name,
              trade: read.subcontract.trade,
              value: known(read.subcontract.value, "subcontract"),
              extras: read.subcontract.extras.length,
              retentionPercent: known(read.subcontract.retention, "subcontract"),
              invoices:
                r["subcontract-invoice"] === null
                  ? WITHHELD
                  : invoices
                      .filter((i) => i.invoice.subcontract === rec.head.id)
                      .sort((a, b) => a.invoice.date.localeCompare(b.invoice.date))
                      .map(({ rec: inv, invoice }) => ({
                        number: invoice.number,
                        date: invoice.date,
                        due: invoice.due,
                        amount: known(invoice.amount, "subcontract"),
                        // As @omnie/finance says it (subcontract.ts): approved is the store's approval, held is a reason given.
                        state: inv.head.state === "approved" ? "approved" : invoice.hold !== "" ? "held" : "waiting",
                        approved: invoice.approved === null ? missing("not-approved") : known(invoice.approved, "subcontract"),
                        approvedByRole: inv.head.approvedRole,
                      })),
            },
          ];
        });

  return {
    number,
    calculations,
    budgets,
    changeOrders,
    paymentPlan,
    stade: stadeOut,
    subcontracts,
    costToDate: NOT_IN_RECORDS,
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// in_and_out: money in and out by month, as Nøgletal's Ind og ud has it (@omnie/finance in-and-out.ts), and what is to
// invoice soon or is overdue.

export async function inAndOutOf(view: ReadView, role: Role, today: string) {
  const r = await readable(view, role);
  const plans =
    r["payment-plan"] === null
      ? null
      : r["payment-plan"].flatMap((rec) => {
          const read = readPaymentPlan(rec.body);
          return read.ok ? [read.plan] : [];
        });
  const bills =
    r["subcontract-invoice"] === null
      ? null
      : r["subcontract-invoice"].flatMap((rec) => {
          const read = readSubcontractInvoice(rec.body);
          return read.ok ? [{ head: { state: rec.head.state }, body: read.invoice }] : [];
        });
  const io = inAndOut(plans ?? [], bills === null ? [] : [{ bills }], today);
  const soon = toInvoice(plans ?? [], today);
  const fromPlans = (d: Dec): Sent => (plans === null ? WITHHELD : ofDec(d, "payment-plan"));
  const fromFirms = (d: Dec): Sent => (bills === null ? WITHHELD : ofDec(d, "subcontract"));
  return {
    months: io.months.map((m) => ({
      month: m.month,
      invoiced: fromPlans(m.invoiced),
      toInvoice: fromPlans(m.planned),
      overdueToInvoice: fromPlans(m.overdue),
      subcontractorsApproved: fromFirms(m.approved),
      subcontractorsWaiting: fromFirms(m.waiting),
    })),
    undated: fromPlans(io.undated),
    undatedCount: plans === null ? null : io.undatedCount,
    monthsBefore: io.earlier,
    monthsAfter: io.later,
    toInvoiceNext30Days: fromPlans(soon.soon),
    toInvoiceNext30DaysCount: plans === null ? null : soon.soonCount,
    overdueToInvoice: fromPlans(soon.overdue),
    overdueToInvoiceCount: plans === null ? null : soon.overdueCount,
    oldestOverdue: plans === null ? null : soon.oldest,
    withheld: (["payment-plan", "subcontract-invoice"] as const).filter((kind) => r[kind] === null),
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// hours: per project and week, as totals: never by person (ADR-0011 §4). A fitter's agent reads the fitter's own.

const DAY = 86_400_000;
/** The Monday of a day's week, "YYYY-MM-DD". */
const mondayOf = (date: string): string => {
  const at = Date.parse(`${date}T00:00:00Z`);
  const fromMonday = (new Date(at).getUTCDay() + 6) % 7;
  return new Date(at - fromMonday * DAY).toISOString().slice(0, 10);
};
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const isDate = (v: unknown): v is string => typeof v === "string" && DATE.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`));

export async function hoursOf(
  view: ReadView,
  agent: { readonly role: Role; readonly userId: string },
  args: Record<string, unknown>,
  today: string,
) {
  // Twelve weeks back from this week's Monday, unless asked for other weeks; never more than two years at once.
  const to = isDate(args.to) ? mondayOf(args.to) : mondayOf(today);
  const asked = isDate(args.from) ? mondayOf(args.from) : new Date(Date.parse(`${to}T00:00:00Z`) - 11 * 7 * DAY).toISOString().slice(0, 10);
  const earliest = new Date(Date.parse(`${to}T00:00:00Z`) - 104 * 7 * DAY).toISOString().slice(0, 10);
  // The later of the two ("YYYY-MM-DD" sorts as dates).
  const from = [asked, earliest].sort()[1] as string;
  const project = typeof args.project === "string" && args.project.trim() !== "" ? args.project.trim() : null;
  const kind = KINDS.timesheet;
  if (!kind?.read.includes(agent.role)) return { from, to, weeks: [], withheld: ["timesheet"] };
  const own = kind.own?.includes(agent.role) ?? false;
  const sums = new Map<string, Dec>();
  for (const rec of await view.newest("timesheet")) {
    if (own && rec.head.subject !== agent.userId) continue;
    const read = readTimesheet(rec.body);
    if (!read.ok) continue;
    for (const day of read.timesheet.days) {
      const week = mondayOf(day.date);
      if (week < from || week > to) continue;
      for (const line of day.lines) {
        if (project !== null && line.project !== project) continue;
        const key = `${line.project}\u0000${week}`;
        sums.set(key, (sums.get(key) ?? parseDecimal("0")).plus(parseDecimal(line.hours)));
      }
    }
  }
  const weeks = [...sums.entries()]
    .map(([key, hours]) => {
      const [p, week] = key.split("\u0000") as [string, string];
      return { project: p, week, hours: text(hours) };
    })
    .sort((a, b) => byNumber(a.project, b.project) || a.week.localeCompare(b.week));
  return { from, to, ...(own ? { only: "the person's own hours" } : {}), weeks, withheld: [] as string[] };
}
