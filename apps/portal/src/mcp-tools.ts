import {
  type Currency,
  changeOrderTotals,
  type Dec,
  decimalString,
  type Figure,
  inAndOut,
  newestApproved,
  type PaymentPlanFigures,
  type ProjectChangeOrder,
  type ProjectPaymentPlan,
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
import type { Newest, NewestOf, OrgRecords, StoredRecord } from "./store/records.ts";

// Module 10b (ADR-0011 §4): the tools an agent reads an organization's records with, as its person and less.
//
// - **Read-only by construction.** A tool gets a ReadView: the two methods that read, made from the store here. No method
//   that saves, approves or makes a record is within its reach.
// - **As the person.** Each kind is read only where the person's role reads it (records.ts KINDS); one it doesn't is
//   "withheld", never left out unsaid.
// - **Less than the person sees.** Nothing typed as words leaves: no titles, descriptions, notes, instalment names, firm
//   names or trades, as any of them may name a customer or a person. A number goes out only where it reads as one
//   (NUMBERISH); a project whose number doesn't is counted, not named. Who approved a record by role, never by name.
// - **Exact figures.** Each is a decimal string with its source, an amount with its currency, or missing with its reason:
//   never a zero for an unknown, and never two currencies added. What only the Budgetark or e-conomic knows (the cost so
//   far, what is invoiced in the books) isn't in the records, so it is said missing, "not-in-records": nothing read from
//   e-conomic goes to an agent (ADR-0002, D-5).
// - **Bounded.** A read gives the store's READ_LIMIT at most; a kind with more is "too-many-records", never a part of it
//   taken for the whole.

/** What a tool may reach of the organization's store: reading, and nothing else. */
export interface ReadView {
  newest(kind: string, of?: NewestOf): Promise<Newest>;
  projects(kinds: readonly string[]): Promise<{ readonly numbers: string[]; readonly cut: boolean }>;
}

/** The read view of a store: a new object with the reading methods, so the store's own can't be reached through it. */
export function readView(store: OrgRecords): ReadView {
  return { newest: (kind, of) => store.newest(kind, of), projects: (kinds) => store.projects(kinds) };
}

export type Source = "calculation" | "budget" | "change-order" | "payment-plan" | "stade" | "subcontract";

/** A figure as an agent gets it, as the desktop's MCP sends them (crates/omnie-ai policy.rs `SentFigure`), and an amount
 * of money with its currency (null only for a sum of nothing). */
export type Sent =
  | { readonly state: "known"; readonly amount: string; readonly currency?: Currency | null; readonly source: Source }
  | { readonly state: "missing"; readonly reason: string }
  | { readonly state: "withheld"; readonly reason: "role" };

const WITHHELD: Sent = { state: "withheld", reason: "role" };
const missing = (reason: string): Sent => ({ state: "missing", reason });
const NOT_IN_RECORDS = missing("not-in-records");
const TOO_MANY = missing("too-many-records");

/** An amount to 12 decimals at most, half up, as Omnie keeps them ("0", never "-0"). */
const text = (d: Dec): string => decimalString(d.toDecimalPlaces(12));
const amountOf = (v: Dec | string): string => (typeof v === "string" ? v : text(v));
const money = (v: Dec | string, currency: Currency | null, source: Source): Sent => ({
  state: "known",
  amount: amountOf(v),
  currency,
  source,
});
/** A percentage (DG, completion, retention): no currency. */
const share = (v: Dec | string, source: Source): Sent => ({ state: "known", amount: amountOf(v), source });
const shareOf = (f: Figure<Dec>, source: Source): Sent => (f.known ? share(f.value, source) : missing(f.reason));
const moneyOf = (f: Figure<Dec>, currency: Currency, source: Source): Sent =>
  f.known ? money(f.value, currency, source) : missing(f.reason);

/** A number as people write one: "017", "2024-017", "AS-03", "T 12", "17B". A few capitals at most, then digits and
 * separators. Anything else may be words someone typed, a customer's name or address among them, so it stays home. */
const NUMBERISH = /^(?:\p{Lu}{1,4}[ ./-]?)?\d[\d./-]{0,18}\p{Lu}?$/u;
export const numberish = (s: string): boolean => NUMBERISH.test(s);
const numberOrNull = (s: string): string | null => (numberish(s) ? s : null);

/** The kinds the tools read, and whether the person's role reads each. */
const KINDS_READ = ["calculation", "budget", "change-order", "payment-plan", "stade", "subcontract", "subcontract-invoice"] as const;
type KindRead = (typeof KINDS_READ)[number];
const reads = (role: Role, kind: KindRead): boolean => KINDS[kind]?.read.includes(role) ?? false;

/** A kind as read for the person: its records, withheld (the role doesn't read it), or cut (more than a read gives, so none
 * of it is used). */
type Read =
  | { readonly state: "read"; readonly records: readonly StoredRecord[] }
  | { readonly state: "withheld" }
  | { readonly state: "cut" };

async function readKinds<K extends KindRead>(view: ReadView, role: Role, kinds: readonly K[], of: NewestOf = {}): Promise<Record<K, Read>> {
  const entries = await Promise.all(
    kinds.map(async (kind): Promise<[K, Read]> => {
      if (!reads(role, kind)) return [kind, { state: "withheld" }];
      const got = await view.newest(kind, of);
      return [kind, got.cut ? { state: "cut" } : { state: "read", records: got.records }];
    }),
  );
  return Object.fromEntries(entries) as Record<K, Read>;
}

/** What a kind's figures are where it wasn't read: withheld, or too many; null where it was. */
const unread = (read: Read): Sent | null => (read.state === "withheld" ? WITHHELD : read.state === "cut" ? TOO_MANY : null);
const recordsOf = (read: Read): readonly StoredRecord[] => (read.state === "read" ? read.records : []);
const ofProject = (read: Read, project: string) => recordsOf(read).filter((r) => r.head.project === project);

/** "017" before "18", "2" before "10": project numbers as people sort them. */
const byNumber = (a: string, b: string) => a.localeCompare(b, "da", { numeric: true });

// ---------------------------------------------------------------------------------------------------------------------
// What is sold: the project's newest approved budget, the contract sum with the change orders it has taken in.

function sold(read: Read, project: string) {
  const not = unread(read);
  if (not) return { revenue: not, db: not, dg: not, changeOrdersTakenIn: null };
  const approved = ofProject(read, project).flatMap((rec) => {
    const budget = rec.head.state === "approved" ? readBudget(rec.body) : null;
    return budget?.ok
      ? [
          {
            id: rec.head.id,
            approvedAt: rec.head.approvedAt,
            revises: budget.budget.basis.kind === "budget" ? budget.budget.basis.id : null,
            read: budget,
          },
        ]
      : [];
  });
  const newest = newestApproved(approved);
  if (!newest) {
    const none = missing("no-approved-budget");
    return { revenue: none, db: none, dg: none, changeOrdersTakenIn: null };
  }
  const { budget, figures } = newest.read;
  return {
    revenue: money(budget.revenue, budget.currency, "budget"),
    db: money(figures.margin, budget.currency, "budget"),
    dg: shareOf(figures.ratio, "budget"),
    // Already in the revenue: never added again from the change orders' sums.
    changeOrdersTakenIn: budget.changeOrders?.length ?? 0,
  };
}

/** The signed and pending change orders' revenue, in their currency; where they are in more than one, each currency's on
 * its own and the whole missing, as two currencies are never added. */
function changeOrderSums(read: Read, project: string) {
  const not = unread(read);
  if (not) return { signed: not, signedCount: null, pending: not, pendingCount: null };
  const orders = ofProject(read, project).flatMap((rec) => {
    const order = readChangeOrder(rec.body);
    return order.ok ? [{ record: rec.head.state, order: order.order as ProjectChangeOrder }] : [];
  });
  const currencies = [...new Set(orders.map((o) => o.order.currency))].sort();
  const sums = (of: typeof orders, currency: Currency | null) => {
    const t = changeOrderTotals(of);
    return {
      signed: money(t.signed.revenue, currency, "change-order"),
      signedCount: t.signed.count,
      pending: money(t.pending.revenue, currency, "change-order"),
      pendingCount: t.pending.count,
    };
  };
  if (currencies.length <= 1) return sums(orders, currencies[0] ?? null);
  const all = changeOrderTotals(orders);
  return {
    signed: missing("mixed-currencies"),
    signedCount: all.signed.count,
    pending: missing("mixed-currencies"),
    pendingCount: all.pending.count,
    byCurrency: currencies.map((c) => ({
      currency: c,
      ...sums(
        orders.filter((o) => o.order.currency === c),
        c,
      ),
    })),
  };
}

function plan(read: Read, project: string) {
  for (const rec of ofProject(read, project)) {
    const p = readPaymentPlan(rec.body);
    if (p.ok) return p;
  }
  return null;
}

function stade(read: Read, project: string) {
  for (const rec of ofProject(read, project)) {
    const s = readStade(rec.body);
    if (s.ok) return s;
  }
  return null;
}

/** A stade month's completion: null where the parts are worth nothing, as there is no share of nothing. */
const percentOf = (percent: Dec | null): Sent => (percent === null ? missing("parts-worth-nothing") : share(percent, "stade"));

function planSums(read: Read, project: string) {
  const not = unread(read);
  if (not) return { planned: not, invoiced: not, toInvoice: not };
  const p = plan(read, project);
  if (!p) {
    const none = missing("no-payment-plan");
    return { planned: none, invoiced: none, toInvoice: none };
  }
  const c = p.plan.currency;
  return {
    planned: money(p.figures.planned, c, "payment-plan"),
    invoiced: money(p.figures.invoiced, c, "payment-plan"),
    toInvoice: money(p.figures.toInvoice, c, "payment-plan"),
  };
}

function newestStade(read: Read, project: string) {
  const not = unread(read);
  if (not) return { month: null, earned: not, percent: not };
  const s = stade(read, project);
  const month = s?.figures.months.at(-1);
  if (!s || !month) return { month: null, earned: missing("no-stade"), percent: missing("no-stade") };
  return { month: month.month, earned: money(month.earned, s.stade.currency, "stade"), percent: percentOf(month.percent) };
}

// ---------------------------------------------------------------------------------------------------------------------
// list_projects

/** Projects on a page: few enough that each kind's records for them are read in one go. */
export const PAGE = 50;
const LISTED_KINDS = ["budget", "change-order", "payment-plan", "stade"] as const;

export async function listProjects(view: ReadView, role: Role, cursor: unknown) {
  const readable = KINDS_READ.filter((kind) => reads(role, kind));
  const named = readable.length === 0 ? { numbers: [], cut: false } : await view.projects(readable);
  const shown = named.numbers.filter(numberish).sort(byNumber);
  const from = typeof cursor === "string" && /^\d{1,6}$/.test(cursor) ? Number(cursor) : 0;
  const page = shown.slice(from, from + PAGE);
  const r = page.length === 0 ? null : await readKinds(view, role, LISTED_KINDS, { projects: page });
  const projects = r
    ? page.map((number) => ({
        number,
        sold: sold(r.budget, number),
        changeOrders: changeOrderSums(r["change-order"], number),
        paymentPlan: planSums(r["payment-plan"], number),
        stade: newestStade(r.stade, number),
        costToDate: NOT_IN_RECORDS,
        expectedDg: NOT_IN_RECORDS,
      }))
    : [];
  const notShown = named.numbers.length - shown.length;
  return {
    projects,
    ...(from + PAGE < shown.length ? { next: String(from + PAGE) } : {}),
    ...(notShown > 0 ? { notShown: { count: notShown, reason: "number-reads-as-words" } } : {}),
    ...(named.cut ? { incomplete: "too-many-projects" } : {}),
    withheld: KINDS_READ.filter((kind) => !reads(role, kind)),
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

/** A subcontract's invoices listed at most, the newest by date: a project's answer stays within what may be sent. */
export const INVOICES_LISTED = 50;

export async function getProject(view: ReadView, role: Role, number: string, today: string) {
  if (!numberish(number)) return null;
  const r = await readKinds(view, role, KINDS_READ, { projects: [number] });
  const any = KINDS_READ.some((kind) => r[kind].state === "cut" || recordsOf(r[kind]).length > 0);
  if (!any) return null;

  const calculations =
    unread(r.calculation) ??
    recordsOf(r.calculation).flatMap((rec) => {
      const read = readCalculation(rec.body);
      if (!read.ok) return [];
      const c = read.calculation.currency;
      return [
        {
          ...head(rec),
          cost: money(read.figures.cost, c, "calculation"),
          price: moneyOf(read.figures.price, c, "calculation"),
          db: moneyOf(read.figures.margin, c, "calculation"),
          dg: shareOf(read.figures.ratio, "calculation"),
        },
      ];
    });

  const budgets =
    unread(r.budget) ??
    recordsOf(r.budget).flatMap((rec) => {
      const read = readBudget(rec.body);
      if (!read.ok) return [];
      const c = read.budget.currency;
      return [
        {
          ...head(rec),
          stage: read.budget.stage,
          revenue: money(read.budget.revenue, c, "budget"),
          cost: money(read.figures.cost, c, "budget"),
          db: money(read.figures.margin, c, "budget"),
          dg: shareOf(read.figures.ratio, "budget"),
          changeOrdersTakenIn: read.budget.changeOrders?.length ?? 0,
        },
      ];
    });

  const changeOrders = unread(r["change-order"]) ?? {
    orders: recordsOf(r["change-order"]).flatMap((rec) => {
      const read = readChangeOrder(rec.body);
      if (!read.ok) return [];
      const c = read.order.currency;
      return [
        {
          number: numberOrNull(read.order.number),
          // Signed is the store's approval; until then, where it stands.
          state: rec.head.state === "approved" ? "signed" : read.order.state,
          approvedByRole: rec.head.approvedRole,
          approvedAt: rec.head.approvedAt,
          revenue: money(read.order.revenue, c, "change-order"),
          cost: money(read.figures.cost, c, "change-order"),
          db: money(read.figures.margin, c, "change-order"),
          dg: shareOf(read.figures.ratio, "change-order"),
        },
      ];
    }),
    ...changeOrderSums(r["change-order"], number),
  };

  const p = plan(r["payment-plan"], number);
  const paymentPlan = unread(r["payment-plan"]) ?? (p ? planOut(p.plan, p.figures, today) : null);

  const s = stade(r.stade, number);
  const stadeOut =
    unread(r.stade) ??
    (s
      ? {
          value: money(s.figures.value, s.stade.currency, "stade"),
          months: s.figures.months.map((m) => ({
            month: m.month,
            earned: money(m.earned, s.stade.currency, "stade"),
            percent: percentOf(m.percent),
          })),
        }
      : null);

  const invoices = recordsOf(r["subcontract-invoice"]).flatMap((rec) => {
    const read = readSubcontractInvoice(rec.body);
    return read.ok ? [{ rec, invoice: read.invoice }] : [];
  });
  const subcontracts =
    unread(r.subcontract) ??
    recordsOf(r.subcontract)
      .flatMap((rec) => {
        const read = readSubcontract(rec.body);
        return read.ok ? [{ rec, subcontract: read.subcontract }] : [];
      })
      // Oldest first, so each keeps its place as more are made.
      .sort((a, b) => a.rec.head.createdAt.localeCompare(b.rec.head.createdAt) || a.rec.head.id.localeCompare(b.rec.head.id))
      .map(({ rec, subcontract }, i) => {
        const c = subcontract.currency;
        const its = invoices
          .filter((x) => x.invoice.subcontract === rec.head.id)
          .sort((a, b) => b.invoice.date.localeCompare(a.invoice.date));
        return {
          // The firm and its trade are words someone typed; a sole trader's firm is a person's name. Its place instead.
          n: i + 1,
          value: money(subcontract.value, c, "subcontract"),
          extras: subcontract.extras.length,
          retentionPercent: share(subcontract.retention, "subcontract"),
          invoices:
            unread(r["subcontract-invoice"]) ??
            its
              .slice(0, INVOICES_LISTED)
              .reverse()
              .map(({ rec: inv, invoice }) => ({
                number: numberOrNull(invoice.number),
                date: invoice.date,
                due: invoice.due,
                amount: money(invoice.amount, c, "subcontract"),
                // As @omnie/finance says it (subcontract.ts): approved is the store's approval, held is a reason given.
                state: inv.head.state === "approved" ? "approved" : invoice.hold !== "" ? "held" : "waiting",
                approved: invoice.approved === null ? missing("not-approved") : money(invoice.approved, c, "subcontract"),
                approvedByRole: inv.head.approvedRole,
              })),
          ...(its.length > INVOICES_LISTED ? { invoicesNotListed: its.length - INVOICES_LISTED } : {}),
        };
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

function planOut(plan: ProjectPaymentPlan, figures: PaymentPlanFigures, today: string) {
  const c = plan.currency;
  return {
    contract: plan.contract.kind,
    planned: money(figures.planned, c, "payment-plan"),
    // The two with VAT: what the plan comes to with it.
    vat: money(figures.vat, c, "payment-plan"),
    totalInclVat: money(figures.total, c, "payment-plan"),
    invoiced: money(figures.invoiced, c, "payment-plan"),
    toInvoice: money(figures.toInvoice, c, "payment-plan"),
    // By place, not name: an instalment's name is words someone typed ("Rate 1 til …").
    instalments: plan.milestones.map((m, i) => ({
      n: i + 1,
      phase: m.phase,
      due: m.due,
      amount: money(m.amount, c, "payment-plan"),
      forChangeOrder: m.changeOrder !== null,
      // Paid is e-conomic's word by default (the organization's settings), which an agent doesn't get: invoiced is as far
      // as the plan goes here.
      state: m.invoice !== null ? "invoiced" : m.due !== null && m.due < today ? "overdue-to-invoice" : "planned",
    })),
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// in_and_out: money in and out by month, as Nøgletal's Ind og ud has it (@omnie/finance in-and-out.ts), and what is to
// invoice soon or is overdue: each currency on its own.

export async function inAndOutOf(view: ReadView, role: Role, today: string) {
  const r = await readKinds(view, role, ["payment-plan", "subcontract", "subcontract-invoice"] as const);
  const plansNot = unread(r["payment-plan"]);
  const plans = recordsOf(r["payment-plan"]).flatMap((rec) => {
    const read = readPaymentPlan(rec.body);
    return read.ok ? [read.plan] : [];
  });
  // A bill is in its subcontract's currency.
  const firmsNot = unread(r["subcontract-invoice"]) ?? unread(r.subcontract);
  const currencyOf = new Map(
    recordsOf(r.subcontract).flatMap((rec) => {
      const read = readSubcontract(rec.body);
      return read.ok ? [[rec.head.id, read.subcontract.currency] as const] : [];
    }),
  );
  const bills = firmsNot
    ? []
    : recordsOf(r["subcontract-invoice"]).flatMap((rec) => {
        const read = readSubcontractInvoice(rec.body);
        const currency = read.ok ? currencyOf.get(read.invoice.subcontract) : undefined;
        return read.ok && currency ? [{ currency, bill: { head: { state: rec.head.state }, body: read.invoice } }] : [];
      });
  const currencies = [...new Set([...plans.map((p) => p.currency), ...bills.map((b) => b.currency)])].sort();
  return {
    byCurrency: currencies.map((c) => {
      const its = plans.filter((p) => p.currency === c);
      const io = inAndOut(its, [{ bills: bills.filter((b) => b.currency === c).map((b) => b.bill) }], today);
      const soon = toInvoice(its, today);
      const fromPlans = (d: Dec): Sent => plansNot ?? money(d, c, "payment-plan");
      const fromFirms = (d: Dec): Sent => firmsNot ?? money(d, c, "subcontract");
      return {
        currency: c,
        months: io.months.map((m) => ({
          month: m.month,
          invoiced: fromPlans(m.invoiced),
          toInvoice: fromPlans(m.planned),
          overdueToInvoice: fromPlans(m.overdue),
          subcontractorsApproved: fromFirms(m.approved),
          // The tool's figure as it was before held invoices were apart in Nøgletal: those still to decide and held.
          subcontractorsWaiting: fromFirms(m.waiting.plus(m.held)),
        })),
        undated: fromPlans(io.undated),
        undatedCount: plansNot ? null : io.undatedCount,
        monthsBefore: io.earlier,
        monthsAfter: io.later,
        toInvoiceNext30Days: fromPlans(soon.soon),
        toInvoiceNext30DaysCount: plansNot ? null : soon.soonCount,
        overdueToInvoice: fromPlans(soon.overdue),
        overdueToInvoiceCount: plansNot ? null : soon.overdueCount,
        oldestOverdue: plansNot ? null : soon.oldest,
      };
    }),
    withheld: (["payment-plan", "subcontract-invoice"] as const).filter((kind) => r[kind].state === "withheld"),
    tooManyRecords: (["payment-plan", "subcontract", "subcontract-invoice"] as const).filter((kind) => r[kind].state === "cut"),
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

/** "YYYY-MM" for each month from one to another, both included. */
function monthsFrom(first: string, last: string): string[] {
  const months: string[] = [];
  let [y, m] = first.split("-").map(Number) as [number, number];
  for (let at = first; at <= last; at = `${y}-${String(m).padStart(2, "0")}`) {
    months.push(at);
    m = m === 12 ? 1 : m + 1;
    if (m === 1) y++;
  }
  return months;
}

/** A week's hours on a project; the project null where its number reads as words (NUMBERISH). */
export interface WeekHours {
  readonly project: string | null;
  readonly week: string;
  readonly hours: string;
}

export async function hoursOf(
  view: ReadView,
  agent: { readonly role: Role; readonly userId: string },
  args: Record<string, unknown>,
  today: string,
): Promise<{ from: string; to: string; only?: string; weeks: WeekHours[] | Sent; withheld: string[] }> {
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
  const only = own ? { only: "the person's own hours" } : {};
  // A project asked for by words is none: its totals would say what the words name.
  if (project !== null && !numberish(project)) return { from, to, ...only, weeks: [], withheld: [] };
  const sums = new Map<string, Dec>();
  // A timesheet is a person's month: read month by month, so a read is one month's people at most.
  const sunday = new Date(Date.parse(`${to}T00:00:00Z`) + 6 * DAY).toISOString().slice(0, 10);
  for (const month of monthsFrom(from.slice(0, 7), sunday.slice(0, 7))) {
    const got = await view.newest("timesheet", own ? { month, subject: agent.userId } : { month });
    if (got.cut) return { from, to, ...only, weeks: TOO_MANY, withheld: [] };
    for (const rec of got.records) {
      if (own && rec.head.subject !== agent.userId) continue;
      const read = readTimesheet(rec.body);
      if (!read.ok) continue;
      for (const day of read.timesheet.days) {
        const week = mondayOf(day.date);
        if (week < from || week > to) continue;
        for (const line of day.lines) {
          if (project !== null && line.project !== project) continue;
          const key = `${numberish(line.project) ? line.project : ""}\u0000${week}`;
          sums.set(key, (sums.get(key) ?? parseDecimal("0")).plus(parseDecimal(line.hours)));
        }
      }
    }
  }
  const weeks = [...sums.entries()]
    .map(([key, hours]): WeekHours => {
      const [p, week] = key.split("\u0000") as [string, string];
      return { project: p === "" ? null : p, week, hours: text(hours) };
    })
    .sort((a, b) => byNumber(a.project ?? "", b.project ?? "") || a.week.localeCompare(b.week));
  return { from, to, ...only, weeks, withheld: [] };
}
