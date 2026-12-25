import type { LiveProblem, PaymentItem, PaymentPlan, ProjectRow, SheetValue } from "./ipc.ts";
import { decimal } from "./portfolio-months.ts";
import { scaled } from "./sort.ts";

// Betalingsplan on a project's page: what the workbook's Faktureringsskema says, worked through exactly. Each row's
// state, the next instalment to invoice, the sheet's own totals against its rows, and its invoiced total against
// e-conomic's (reconcileInvoiced). Amounts are exact decimal strings, compared in 10⁻¹² units (lib/sort.ts), never
// as floats.

/** A row's state: invoiced (the sheet gives a date, a number or an amount for it); nothing to invoice (its amount is
 * 0); otherwise not invoiced, its amount known or not. */
export type PaymentStatus = "invoiced" | "not-invoiced" | "nothing";

const isZero = (v: SheetValue) => v.state === "amount" && scaled(v.amount) === 0n;

export function paymentStatus(item: PaymentItem): PaymentStatus {
  if (item.invoice) return "invoiced";
  return isZero(item.exclVat) ? "nothing" : "not-invoiced";
}

/** Næste rate: the first milestone not invoiced whose amount is more than 0 (one that can't be read counts: it may be
 * the next, its amount unknown). A 0, a blank and a negative one (a deduction) are no instalment to invoice; change
 * orders aren't instalments. Null where there is none. */
export function nextInstalment(plan: PaymentPlan): PaymentItem | null {
  const due = (v: SheetValue) => (v.state === "amount" ? (scaled(v.amount) ?? 0n) > 0n : v.state === "error" || v.state === "too-large");
  return plan.items.find((item) => item.kind === "milestone" && paymentStatus(item) === "not-invoiced" && due(item.exclVat)) ?? null;
}

/** Units (10⁻¹² kr.) rounded to whole øre, half away from zero: what is shown is what is compared. */
const ORE = 10n ** 10n;
function toOre(units: bigint): bigint {
  const q = units / ORE;
  const r = units % ORE;
  const away = 2n * (r < 0n ? -r : r) >= ORE ? (units < 0n ? -1n : 1n) : 0n;
  return (q + away) * ORE;
}

/** `a − b` to the øre, as an exact decimal string; null where either isn't one. */
export function differenceToOre(a: string, b: string): string | null {
  const x = scaled(a);
  const y = scaled(b);
  return x === null || y === null ? null : decimal(toOre(x) - toOre(y));
}

/** Whether the sheet's plan comes to the same as Omnie's, to the øre: what is agreed and what is invoiced. A blank total is
 * nothing yet; one that can't be read, or that doesn't count an invoiced row without its amount, agrees with nothing. */
export function plansAgree(sheet: PaymentPlan, omnie: { readonly planned: string; readonly invoiced: string }): boolean {
  const same = (v: SheetValue, amount: string) =>
    v.state === "amount" ? differenceToOre(v.amount, amount) === "0" : v.state === "blank" && scaled(amount) === 0n;
  return sheet.invoicedWithoutAmount === 0 && same(sheet.total, omnie.planned) && same(sheet.invoiced, omnie.invoiced);
}

// Faktureret against e-conomic (DESK-075, a first slice of PAY-001 / FIN-003): what the sheet says is invoiced beside
// what e-conomic says, on one basis. Both are excl. VAT and in kroner, which the code makes sure of:
// - the sheet's: its invoiced rows' amounts under "Faktureret ekskl. moms" (omnie_files::template::payment_plan), the
//   Faktureret figure the panel shows;
// - e-conomic's last read of the project's invoices (Fra e-conomic): net, invoices less credit notes; the Connect
//   contract's ProjectInvoiced has `vat: "excl"`, which omnie_core::contract::Vat alone accepts, and its currency is
//   checked here;
// - else e-conomic's project card, the figure the list's Faktureret column and the page's key figure show: the
//   contract's ProjectToDate is excl. VAT, and omnie_core::overview uses it only in the list's currency, DKK.
// Each is rounded to the øre as shown before they are compared. Which is right is never said: only that they differ,
// which is higher and by how much.

/** e-conomic's invoiced to date as the page has it, where it was read and when; or why there is none. From the card:
 * `invoicesReadable`, whether the connection gives the invoices (Fra e-conomic), and `newerThanRead`, the time of a
 * read of the invoices the card was read after, which is then not used. */
export type EconomicInvoiced =
  | { readonly state: "known"; readonly amount: string; readonly from: "invoices"; readonly readAt: string }
  | {
      readonly state: "known";
      readonly amount: string;
      readonly from: "card";
      readonly readAt: string;
      readonly invoicesReadable: boolean;
      readonly newerThanRead: string | null;
    }
  | { readonly state: "missing"; readonly why: EconomicMissing };
export type EconomicMissing = "not-connected" | "unreadable" | "not-paired" | "not-read" | "not-provided" | "currency";

/** What the sheet says is invoiced, excl. VAT; or why it isn't known: a total that isn't a figure, or invoiced rows
 * without an amount, which it doesn't count. Nothing invoiced on the sheet is 0. */
export type SheetInvoiced =
  | { readonly state: "known"; readonly amount: string }
  | { readonly state: "missing"; readonly why: SheetMissing };
export type SheetMissing = "sheet-unreadable" | "sheet-incomplete";

/** The currency the sheet and the list are in. */
const KRONER = "DKK";

/** Milliseconds since the epoch, or null for a time that isn't one. */
const when = (iso: string | null): number | null => {
  if (iso === null) return null;
  const ms = Date.parse(iso);
  return Number.isNaN(ms) ? null : ms;
};

/** e-conomic's invoiced to date: the last read of the project's invoices (`read`, Fra e-conomic) where it gave them,
 * else the project card's from the list's read (`card.readAt`), never one whose read time isn't known. A read of the
 * invoices older than the card's is never set beside the sheet as if current: where the card has a figure, the card's
 * is used, labelled as the card's and saying it is newer than the read. `card.live`: the list's problem reading
 * e-conomic, if any. */
export function economicInvoiced(
  row: ProjectRow,
  read: { readonly netInvoiced: string | null; readonly currency: string; readonly retrievedAt: string } | null,
  card: { readonly live: LiveProblem | null; readonly readAt: string | null; readonly invoicesReadable: boolean },
): EconomicInvoiced {
  const missing = (why: EconomicMissing): EconomicInvoiced => ({ state: "missing", why });
  // Not set up is said so; any other problem (settings that can't be used, a token others can read, pairings that
  // can't be read) is set up but refused, and the Sources view says which.
  if (card.live === "not-configured") return missing("not-connected");
  if (card.live !== null) return missing("unreadable");
  const figure = row.invoiced;
  // A paired project whose e-conomic wasn't read comes without its pairing (omnie_core::overview), its figures
  // "not-read".
  if (!row.economic) return missing(figure.state === "missing" && figure.reason === "not-read" ? "not-read" : "not-paired");
  const cardKnown = figure.state === "known" && figure.source === "economic" && card.readAt !== null && scaled(figure.amount) !== null;
  const usable = read !== null && read.netInvoiced !== null ? read : null;
  const readMs = usable ? when(usable.retrievedAt) : null;
  const cardMs = when(card.readAt);
  const stale = usable !== null && cardKnown && readMs !== null && cardMs !== null && cardMs > readMs;
  if (usable && usable.netInvoiced !== null && !stale) {
    if (usable.currency !== KRONER) return missing("currency");
    if (scaled(usable.netInvoiced) !== null)
      return { state: "known", amount: usable.netInvoiced, from: "invoices", readAt: usable.retrievedAt };
  }
  if (figure.state === "known") {
    return cardKnown && card.readAt !== null
      ? {
          state: "known",
          amount: figure.amount,
          from: "card",
          readAt: card.readAt,
          invoicesReadable: card.invoicesReadable,
          newerThanRead: stale && usable ? usable.retrievedAt : null,
        }
      : missing("not-read");
  }
  return missing(figure.reason === "currency-mismatch" ? "currency" : figure.reason === "not-read" ? "not-read" : "not-provided");
}

/** An exact amount rounded to the øre, half away from zero, as it is shown and compared; null where it isn't one. */
export function toOreText(amount: string): string | null {
  const x = scaled(amount);
  return x === null ? null : decimal(toOre(x));
}

/** What the sheet says is invoiced: its invoiced rows' amounts added up, as the panel's Faktureret shows it. */
export function sheetInvoiced(plan: PaymentPlan): SheetInvoiced {
  if (plan.problem) return { state: "missing", why: "sheet-unreadable" };
  if (plan.invoicedWithoutAmount > 0) return { state: "missing", why: "sheet-incomplete" };
  const v = plan.invoiced;
  if (v.state === "blank") return { state: "known", amount: "0" };
  if (v.state === "amount" && scaled(v.amount) !== null) return { state: "known", amount: v.amount };
  return { state: "missing", why: "sheet-unreadable" };
}

/** The two side by side: the same to the øre, which is higher, or not compared and why (e-conomic's reason first). */
export type Reconciliation = {
  readonly sheet: SheetInvoiced;
  readonly economic: EconomicInvoiced;
} & (
  | { readonly outcome: "same" | "sheet-higher" | "economic-higher"; readonly difference: string }
  | { readonly outcome: "not-compared"; readonly why: readonly (EconomicMissing | SheetMissing)[] }
);

/** `difference` is the sheet less e-conomic, each to the øre, as an exact decimal string ("0" where the same). */
export function reconcileInvoiced(sheet: SheetInvoiced, economic: EconomicInvoiced): Reconciliation {
  if (sheet.state !== "known" || economic.state !== "known") {
    const why = [...(economic.state === "missing" ? [economic.why] : []), ...(sheet.state === "missing" ? [sheet.why] : [])];
    return { sheet, economic, outcome: "not-compared", why };
  }
  const difference = differenceToOre(sheet.amount, economic.amount);
  // Both were checked to be amounts above; a null here is a bug, and is still never a comparison.
  if (difference === null) return { sheet, economic, outcome: "not-compared", why: ["sheet-unreadable"] };
  const outcome = difference === "0" ? "same" : difference.startsWith("-") ? "economic-higher" : "sheet-higher";
  return { sheet, economic, outcome, difference };
}

/** Where the sheet's own totals say something else than its rows add up to: which total, what it says, and the rows'
 * sum. A total the sheet doesn't state, or one that can't be read on either side, isn't compared. */
export function statedMismatches(
  plan: PaymentPlan,
): { readonly which: "invoiced" | "total"; readonly stated: string; readonly sum: string }[] {
  const out: { which: "invoiced" | "total"; stated: string; sum: string }[] = [];
  const check = (which: "invoiced" | "total", stated: SheetValue | null, sum: SheetValue) => {
    if (stated?.state !== "amount") return;
    const rows = sum.state === "amount" ? sum.amount : sum.state === "blank" ? "0" : null;
    if (rows === null) return;
    const diff = differenceToOre(stated.amount, rows);
    if (diff !== null && diff !== "0") out.push({ which, stated: stated.amount, sum: rows });
  };
  // Rows past those the Plan carries are in its sums too, so the comparison holds however many it names.
  check("invoiced", plan.stated.invoiced, plan.invoiced);
  if (!isSubtotal(plan)) check("total", plan.stated.total, plan.total);
  return out;
}

/** Whether the sheet's stated total is the instalments' subtotal: its row is above the first change order. The rows'
 * total counts the change orders, so set against it a subtotal would differ for no fault of the sheet's. A total under
 * the change orders that leaves them out is the sheet's own error, and is compared. */
function isSubtotal(plan: PaymentPlan): boolean {
  const row = plan.stated.totalRow;
  const firstChange = plan.firstChangeOrderRow;
  return row != null && firstChange != null && row < firstChange;
}

/** The rows by kind, in the sheet's order: the instalments, then the change orders. */
export function byKind(plan: PaymentPlan): { readonly milestones: PaymentItem[]; readonly changeOrders: PaymentItem[] } {
  return {
    milestones: plan.items.filter((i) => i.kind === "milestone"),
    changeOrders: plan.items.filter((i) => i.kind === "change-order"),
  };
}
