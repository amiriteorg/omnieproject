import { type DesktopUi, fill, formatMoney, type Lang } from "@omnie/localization";
import type { ChangeOrder, Figure, ProjectRow, SheetValue } from "./ipc.ts";
import { decimal } from "./portfolio-months.ts";
import { scaled } from "./sort.ts";

// Tillæg: every change order the Budgetarks hold, across the projects, so the unsigned ones and the signed ones not yet
// invoiced are seen at a glance. From the Plans only (omnie_core::overview::ChangeOrders): nothing is read for it that the
// list doesn't read already, and nothing is sent anywhere.
//
// What the sheet says, and only that:
// - signed: the sheet marks a change order that isn't signed in its label ("ikke underskrevet", "skal være
//   underskrevet"); one without the mark is signed, as Solgt counts it (FIN-007). There is no other signature.
// - invoiced: its Indt. til dato, what the sheet says has been invoiced of it, set against its amount. Neither
//   e-conomic (which invoices a project, not a change order) nor the Betalingsplan (its rows share no key with the
//   Projektbudget's lines) can be matched to one soundly, so neither is used.
// - date: the sheet has none for a change order, so no age is shown.
// Amounts are exact decimal strings, compared in 10⁻¹² units (lib/sort.ts), never as floats.

/** Why it isn't known whether a change order is invoiced: Indt. til dato blank, or not a figure; its amount not a figure
 * where something is invoiced; or the two of opposite signs (or an amount of 0 with something invoiced). */
export type InvoicedUnknown = "to-date-blank" | "to-date-unreadable" | "amount-unknown" | "mismatch";

/** Invoiced in full (Indt. til dato reaches the amount), in part (`invoiced` of it), nothing (Indt. til dato is 0), or
 * not known and why. */
export type Invoiced =
  | { readonly state: "yes" }
  | { readonly state: "partly"; readonly invoiced: string }
  | { readonly state: "no" }
  | { readonly state: "unknown"; readonly why: InvoicedUnknown };

const units = (v: SheetValue): bigint | null => (v.state === "amount" ? scaled(v.amount) : null);

export function invoicedOf(order: ChangeOrder): Invoiced {
  const unknown = (why: InvoicedUnknown): Invoiced => ({ state: "unknown", why });
  if (order.toDate.state === "blank") return unknown("to-date-blank");
  const done = units(order.toDate);
  if (done === null) return unknown("to-date-unreadable");
  if (done === 0n) return { state: "no" };
  const whole = units(order.amount);
  if (whole === null) return unknown("amount-unknown");
  if (whole === 0n || whole < 0n !== done < 0n) return unknown("mismatch");
  const reached = whole < 0n ? done <= whole : done >= whole;
  return reached ? { state: "yes" } : { state: "partly", invoiced: decimal(done) };
}

/** What a change order needs, in the order the list puts them: a signature; signed but not invoiced (in full); signed,
 * whether invoiced not known; nothing (signed and invoiced). */
export type Need = "unsigned" | "not-invoiced" | "invoiced-unknown" | "settled";
const NEED_ORDER: Readonly<Record<Need, number>> = { unsigned: 0, "not-invoiced": 1, "invoiced-unknown": 2, settled: 3 };

export function needOf(order: ChangeOrder, invoiced: Invoiced): Need {
  if (!order.signed) return "unsigned";
  if (invoiced.state === "no" || invoiced.state === "partly") return "not-invoiced";
  return invoiced.state === "unknown" ? "invoiced-unknown" : "settled";
}

/** One change order on the list: its project, its place in the sheet's order, and what it needs. */
export interface Entry {
  readonly row: ProjectRow;
  readonly order: ChangeOrder;
  readonly index: number;
  readonly invoiced: Invoiced;
  readonly need: Need;
}

/** Every Budgetark's change orders, and what the page says of the sheets it can't list fully or at all. */
export interface Register {
  /** What needs attention first (`Need`), then by project number, then in the sheet's order. */
  readonly entries: readonly Entry[];
  /** Read in full, with no change order in its revenue section. */
  readonly none: readonly ProjectRow[];
  /** Read before change orders were carried (a Plan without them): not known, never none. */
  readonly notCarried: readonly ProjectRow[];
  /** More change orders in the sheet than its Plan carries: how many. */
  readonly more: readonly { readonly row: ProjectRow; readonly count: number }[];
  /** A revenue row holding an error wasn't read as a line, so one may be missing. */
  readonly rowsUnread: readonly ProjectRow[];
}

const collator = new Intl.Collator("da", { numeric: true, sensitivity: "base" });

/** The register from the list's rows: a project without a Budgetark isn't in it. */
export function gather(rows: readonly ProjectRow[]): Register {
  const entries: Entry[] = [];
  const none: ProjectRow[] = [];
  const notCarried: ProjectRow[] = [];
  const more: { row: ProjectRow; count: number }[] = [];
  const rowsUnread: ProjectRow[] = [];
  for (const row of rows) {
    if (!row.plan) continue;
    const orders = row.plan.changeOrders;
    if (!orders) {
      notCarried.push(row);
      continue;
    }
    if (orders.items.length === 0 && orders.more === 0 && !orders.rowsUnread) none.push(row);
    if (orders.more > 0) more.push({ row, count: orders.more });
    if (orders.rowsUnread) rowsUnread.push(row);
    orders.items.forEach((order, index) => {
      const invoiced = invoicedOf(order);
      entries.push({ row, order, index, invoiced, need: needOf(order, invoiced) });
    });
  }
  entries.sort((a, b) => NEED_ORDER[a.need] - NEED_ORDER[b.need] || collator.compare(a.row.number, b.row.number) || a.index - b.index);
  return { entries, none, notCarried, more, rowsUnread };
}

/** The list's filters: all, the unsigned ones, and the signed ones not invoiced in full. */
export const FILTERS = ["all", "unsigned", "not-invoiced"] as const;
export type Filter = (typeof FILTERS)[number];

export function inFilter(filter: Filter, entry: Entry): boolean {
  return filter === "all" || entry.need === filter;
}

/** How many, and what they add up to: unknown where one's amount can't be read ("sheet-error"), or where a sheet may
 * hold more than the list has ("incomplete"), never short. */
export interface Total {
  readonly count: number;
  readonly amount: Figure;
}

/** What is left to invoice of a change order: its amount less its Indt. til dato (all of it where that is 0). */
function left(entry: Entry): bigint | null {
  const whole = units(entry.order.amount);
  if (whole === null) return null;
  return entry.invoiced.state === "partly" ? whole - (scaled(entry.invoiced.invoiced) ?? 0n) : whole;
}

function total(entries: readonly Entry[], amountOf: (e: Entry) => bigint | null, complete: boolean): Total {
  let sum: bigint | null = 0n;
  for (const e of entries) {
    const a = amountOf(e);
    sum = sum === null || a === null ? null : sum + a;
  }
  const amount: Figure = !complete
    ? { state: "missing", reason: "incomplete" }
    : sum === null
      ? { state: "missing", reason: "sheet-error" }
      : { state: "known", amount: decimal(sum), source: "budgetark" };
  return { count: entries.length, amount };
}

/** The totals at the top: the unsigned ones and their amounts; the signed ones not invoiced in full and what is left to
 * invoice of them; and the signed ones whose invoicing isn't known, with their amounts. */
export function totals(register: Register): { readonly unsigned: Total; readonly notInvoiced: Total; readonly invoicedUnknown: Total } {
  const complete = register.more.length === 0 && register.rowsUnread.length === 0 && register.notCarried.length === 0;
  const of = (need: Need) => register.entries.filter((e) => e.need === need);
  const whole = (e: Entry) => units(e.order.amount);
  return {
    unsigned: total(of("unsigned"), whole, complete),
    notInvoiced: total(of("not-invoiced"), left, complete),
    invoicedUnknown: total(of("invoiced-unknown"), whole, complete),
  };
}

/** Whether it is invoiced, in words: yes, partly (how much of how much), no, or unknown and why. */
export function invoicedText(t: DesktopUi, lang: Lang, entry: Entry): string {
  const i = entry.invoiced;
  if (i.state === "yes") return t.changeOrders.yes;
  if (i.state === "no") return t.changeOrders.no;
  if (i.state === "partly") {
    const amount = entry.order.amount.state === "amount" ? entry.order.amount.amount : "0";
    return fill(t.changeOrders.partly, { invoiced: formatMoney(lang, i.invoiced, "DKK"), amount: formatMoney(lang, amount, "DKK") });
  }
  return `${t.changeOrders.unknown}: ${t.changeOrders.why[i.why]}`;
}
