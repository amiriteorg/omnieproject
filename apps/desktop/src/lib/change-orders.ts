import { parseDecimal } from "@omnie/finance";
import { type DesktopUi, fill, formatMoney, type Lang } from "@omnie/localization";
import { headlineMoney } from "./finances.ts";
import type { ChangeOrder, FileCode, ProjectRow, Reconciliation, SheetValue } from "./ipc.ts";
import { decimal } from "./portfolio-months.ts";
import { scaled } from "./sort.ts";

// Tillæg: every change order the Budgetarks hold, across the projects, so the unsigned ones and the signed ones not yet
// invoiced are seen at a glance. From the Plans only (omnie_core::overview::ChangeOrders): nothing is read for it that the
// list doesn't read already, and nothing is sent anywhere.
//
// What the sheet says, and only that:
// - signed: the sheet marks a change order that isn't signed in its label (the parsers' UNSIGNED_MARKS: "ikke
//   underskrevet", "skal være underskrevet", "afventer underskrift" and the like). One without a mark is shown as not
//   marked, never as signed: Solgt counts it (FIN-007), and the sheet has no signature to say otherwise.
// - invoiced: its Indt. til dato, what the sheet says has been invoiced of it, set against its amount. Neither
//   e-conomic (which invoices a project, not a change order) nor the Betalingsplan (its rows share no key with the
//   Projektbudget's lines) can be matched to one soundly, so neither is used.
// - date: the sheet has none for a change order, so no age is shown.
// Amounts are exact decimal strings, compared in 10⁻¹² units (lib/sort.ts), never as floats.

/** Why it isn't known whether a change order is invoiced: Indt. til dato blank, or not a figure; its amount blank, or not
 * a figure, where something is invoiced; or the two of opposite signs (or an amount of 0 with something invoiced). */
export type InvoicedUnknown = "to-date-blank" | "to-date-unreadable" | "amount-blank" | "amount-unreadable" | "mismatch";

/** Invoiced in full (Indt. til dato reaches the amount), in part (`invoiced` of it), not at all (Indt. til dato is 0),
 * nothing to invoice (its amount is 0), or not known and why. */
export type Invoiced =
  | { readonly state: "yes" }
  | { readonly state: "partly"; readonly invoiced: string }
  | { readonly state: "no" }
  | { readonly state: "nothing" }
  | { readonly state: "unknown"; readonly why: InvoicedUnknown };

const units = (v: SheetValue): bigint | null => (v.state === "amount" ? scaled(v.amount) : null);

export function invoicedOf(order: ChangeOrder): Invoiced {
  const unknown = (why: InvoicedUnknown): Invoiced => ({ state: "unknown", why });
  const whole = units(order.amount);
  const done = units(order.toDate);
  // An amount of 0 is nothing to invoice, while nothing is invoiced of it either.
  if (whole === 0n && (order.toDate.state === "blank" || done === 0n)) return { state: "nothing" };
  if (order.toDate.state === "blank") return unknown("to-date-blank");
  if (done === null) return unknown("to-date-unreadable");
  if (done === 0n) return { state: "no" };
  if (whole === null) return unknown(order.amount.state === "blank" ? "amount-blank" : "amount-unreadable");
  if (whole === 0n || whole < 0n !== done < 0n) return unknown("mismatch");
  const reached = whole < 0n ? done <= whole : done >= whole;
  return reached ? { state: "yes" } : { state: "partly", invoiced: decimal(done) };
}

/** What a change order needs, in the order the list puts them: a signature (the sheet marks it unsigned); not invoiced
 * in full; whether invoiced not known; nothing (invoiced, or nothing to invoice). The last three are the ones without the
 * unsigned mark. */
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

/** Why a sheet isn't known to add up to Indtægter i alt. */
export type Unreconciled = Exclude<Reconciliation, "reconciled"> | "not-checked";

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
  /** Not known to add up to Indtægter i alt, and why: its lines don't, it can't be checked, or its Plan doesn't say
   * (`not-checked`). What its change orders add up to is unknown. */
  readonly unreconciled: readonly { readonly row: ProjectRow; readonly why: Unreconciled }[];
  /** Files that couldn't be read as a Budgetark for another reason than not being one: their change orders aren't known. */
  readonly filesUnread: number;
}

const collator = new Intl.Collator("da", { numeric: true, sensitivity: "base" });

/** The numbers a project's own workbook has given its change orders ("Tillægsaftale nr. 1 …", "Aftaleseddel nr. 02 …"),
 * so a new one goes on from them, not over again (the audit of 2026-12-22: "1" beside the sheet's "nr. 1"). */
export const sheetNumbers = (labels: readonly string[]): string[] =>
  labels.flatMap((label) => {
    const m = /\bnr\.?\s*(\d{1,6})\b/iu.exec(label);
    return m?.[1] ? [m[1]] : [];
  });

/** The register from the list's rows, and the files that couldn't be used (`Portfolio.files.problems`): a project without
 * a Budgetark isn't in it. A file that isn't a Budgetark holds none; any other that couldn't be read may (as
 * lib/commitments.ts reads them). */
export function gather(rows: readonly ProjectRow[], files: readonly { readonly code: FileCode }[] = []): Register {
  const entries: Entry[] = [];
  const none: ProjectRow[] = [];
  const notCarried: ProjectRow[] = [];
  const more: { row: ProjectRow; count: number }[] = [];
  const rowsUnread: ProjectRow[] = [];
  const unreconciled: { row: ProjectRow; why: Unreconciled }[] = [];
  for (const row of rows) {
    if (!row.plan) continue;
    const orders = row.plan.changeOrders;
    if (!orders) {
      notCarried.push(row);
      continue;
    }
    // Only "reconciled" is: a Plan that doesn't say is not checked, never taken as adding up.
    const reconciliation = orders.reconciliation ?? "not-checked";
    if (orders.items.length === 0 && orders.more === 0 && !orders.rowsUnread && reconciliation === "reconciled") none.push(row);
    if (orders.more > 0) more.push({ row, count: orders.more });
    if (orders.rowsUnread) rowsUnread.push(row);
    if (reconciliation !== "reconciled") unreconciled.push({ row, why: reconciliation });
    orders.items.forEach((order, index) => {
      const invoiced = invoicedOf(order);
      entries.push({ row, order, index, invoiced, need: needOf(order, invoiced) });
    });
  }
  entries.sort((a, b) => NEED_ORDER[a.need] - NEED_ORDER[b.need] || collator.compare(a.row.number, b.row.number) || a.index - b.index);
  const filesUnread = files.filter((f) => f.code !== "not-a-budgetark").length;
  return { entries, none, notCarried, more, rowsUnread, unreconciled, filesUnread };
}

/** Every Budgetark read, and each in full: only then may the page say there are none, or a total be known. */
export function readInFull(register: Register): boolean {
  return (
    register.filesUnread === 0 &&
    register.notCarried.length === 0 &&
    register.more.length === 0 &&
    register.rowsUnread.length === 0 &&
    register.unreconciled.length === 0
  );
}

/** The list's filters: all, the ones marked unsigned, and the ones without the mark not invoiced in full. */
export const FILTERS = ["all", "unsigned", "not-invoiced"] as const;
export type Filter = (typeof FILTERS)[number];

/** What a change order is, without the sheet's own "(ikke underskrevet)": where the page says that beside it. */
export const labelOf = ({ order }: Pick<Entry, "order">): string => (order.signed ? order.label : withoutUnsigned(order.label));

export const withoutUnsigned = (label: string): string => label.replace(/\s*\([^()]*(underskr|godkend)[^()]*\)\s*$/iu, "");

export function inFilter(filter: Filter, entry: Entry): boolean {
  return filter === "all" || entry.need === filter;
}

/** Why a total isn't known: a file that couldn't be read; a sheet that can't be listed in full, whose lines don't add up
 * to Indtægter i alt, or that can't be checked against it; or a change order's amount blank or not a figure. Never a
 * total short of what the sheets hold, or more. */
export type TotalUnknown =
  | "files-unread"
  | "sheets-short"
  | "sheets-unreconciled"
  | "sheets-unchecked"
  | "amount-unreadable"
  | "amount-blank";

/** How many, and what they add up to, exactly, or why that isn't known. */
export interface Total {
  readonly count: number;
  readonly amount: { readonly state: "known"; readonly amount: string } | { readonly state: "unknown"; readonly why: TotalUnknown };
}

/** What is left to invoice of a change order: its amount less its Indt. til dato (all of it where that is 0). */
function left(entry: Entry): bigint | null {
  const whole = units(entry.order.amount);
  if (whole === null) return null;
  return entry.invoiced.state === "partly" ? whole - (scaled(entry.invoiced.invoiced) ?? 0n) : whole;
}

function total(entries: readonly Entry[], amountOf: (e: Entry) => bigint | null, short: TotalUnknown | null): Total {
  const unknown = (why: TotalUnknown): Total => ({ count: entries.length, amount: { state: "unknown", why } });
  if (short !== null) return unknown(short);
  let sum = 0n;
  let blank = false;
  let unreadable = false;
  for (const e of entries) {
    const a = amountOf(e);
    if (a !== null) sum += a;
    else if (e.order.amount.state === "blank") blank = true;
    else unreadable = true;
  }
  if (unreadable) return unknown("amount-unreadable");
  if (blank) return unknown("amount-blank");
  return { count: entries.length, amount: { state: "known", amount: decimal(sum) } };
}

/** The totals at the top: the ones marked unsigned and their amounts; the others not invoiced in full and what is left to
 * invoice of them; and the others whose invoicing isn't known, with their amounts. */
export function totals(register: Register): { readonly unsigned: Total; readonly notInvoiced: Total; readonly invoicedUnknown: Total } {
  const short: TotalUnknown | null =
    register.filesUnread > 0
      ? "files-unread"
      : register.more.length > 0 || register.rowsUnread.length > 0 || register.notCarried.length > 0
        ? "sheets-short"
        : register.unreconciled.some((u) => u.why === "mismatch")
          ? "sheets-unreconciled"
          : register.unreconciled.length > 0
            ? "sheets-unchecked"
            : null;
  const of = (need: Need) => register.entries.filter((e) => e.need === need);
  const whole = (e: Entry) => units(e.order.amount);
  return {
    unsigned: total(of("unsigned"), whole, short),
    notInvoiced: total(of("not-invoiced"), left, short),
    invoicedUnknown: total(of("invoiced-unknown"), whole, short),
  };
}

/** The list's one sentence: what waits for a signature, else what is left to invoice; short (headlineMoney), the exact
 * amounts in the figures under it. Null where there is neither, or where what is left isn't known. */
export function changeOrdersSay(t: DesktopUi, lang: Lang, total: ReturnType<typeof totals>): string | null {
  const w = t.changeOrders.says;
  const short = (amount: string) => headlineMoney(lang, parseDecimal(amount), parseDecimal(amount));
  const { unsigned, notInvoiced } = total;
  if (unsigned.count > 0) {
    const one = unsigned.count === 1;
    return unsigned.amount.state === "known"
      ? fill(one ? w.unsignedOne : w.unsigned, { count: unsigned.count, amount: short(unsigned.amount.amount) })
      : one
        ? w.unsignedUnknownOne
        : fill(w.unsignedUnknown, { count: unsigned.count });
  }
  return notInvoiced.amount.state === "known" && parseDecimal(notInvoiced.amount.amount).gt(0)
    ? fill(w.left, { amount: short(notInvoiced.amount.amount) })
    : null;
}

/** Whether it is signed, in words: no where the sheet marks it so; otherwise not marked, as the sheet says no more. */
export function signedText(t: DesktopUi, entry: Entry): string {
  return entry.order.signed ? t.changeOrders.notMarked : t.changeOrders.no;
}

/** Whether it is invoiced, in words: yes, partly (how much of how much), no, nothing to invoice, or unknown and why. */
export function invoicedText(t: DesktopUi, lang: Lang, entry: Entry): string {
  const i = entry.invoiced;
  if (i.state === "yes") return t.changeOrders.yes;
  if (i.state === "no") return t.changeOrders.no;
  if (i.state === "nothing") return t.changeOrders.nothingToInvoice;
  if (i.state === "partly") {
    const amount = entry.order.amount.state === "amount" ? entry.order.amount.amount : "0";
    return fill(t.changeOrders.partly, { invoiced: formatMoney(lang, i.invoiced, "DKK"), amount: formatMoney(lang, amount, "DKK") });
  }
  return `${t.changeOrders.unknown}: ${t.changeOrders.why[i.why]}`;
}
