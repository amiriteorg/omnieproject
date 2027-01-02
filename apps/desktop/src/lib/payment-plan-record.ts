import {
  addAmounts,
  type Currency,
  type Dec,
  decimalString,
  PAYMENT_PLAN_FORMAT,
  PAYMENT_PLAN_LIMITS,
  type PaidFrom,
  type PaymentMilestone,
  type PaymentPlanContract,
  type PaymentPlanFigures,
  type ProjectPaymentPlan,
  parseDecimal,
  paymentPlanFigures,
  planSums,
  readPaymentPlan,
  splitSum,
} from "@omnie/finance";
import { type DesktopUi, fill, formatDate, type Lang } from "@omnie/localization";
import { budgetOf } from "./budget.ts";
import { calculationOf, newId, paragraphs, plain } from "./calculation.ts";
import { type KeptChangeOrder, readChangeOrders } from "./change-order.ts";
import type { EconomicInvoice, Figure, Status } from "./ipc.ts";
import { isPhase, PHASES, type Phase, phaseName } from "./phases.ts";
import type { RecordHead, RecordKind, Records, RecordsFailure } from "./records.ts";

// A project's payment plan on the page (module 5): what the person works on, each change a step Undo takes back; the
// organization's plans as the store has them, with the sold calculations they invoice and the signed change orders; a new
// plan's rows to start from; and what to look at, each with its way to the fix. What was invoiced and paid is e-conomic's
// (ADR-0002): a row says which invoice bills it, and, where it was marked paid by hand, the day it was paid; whose word
// counts where the two disagree is the organization's setting (docs/plans/org-settings.md). The rules a plan is kept by are
// @omnie/finance's, the portal's too.

export const PAYMENT_PLAN_KIND = "payment-plan" satisfies RecordKind;

/** What the person is working on: the plan, and the record's project. */
export interface PlanWorking {
  readonly plan: ProjectPaymentPlan;
  readonly project: string | null;
}

/** A plan as the store keeps it, read. */
export interface KeptPlan {
  readonly head: RecordHead;
  readonly plan: ProjectPaymentPlan;
  readonly figures: PaymentPlanFigures;
}

/** A record's body read as a payment plan, or null where it isn't one. */
export function planOf(body: unknown): { readonly plan: ProjectPaymentPlan; readonly figures: PaymentPlanFigures } | null {
  const read = readPaymentPlan(body);
  return read.ok ? { plan: read.plan, figures: read.figures } : null;
}

/** A sold (approved) calculation as a plan invoices it: its record, currency and price excl. VAT (null where the price
 * can't be worked out, or the body read), and what its offer says of VAT and payment, to start a plan from. */
export interface SoldCalculation {
  readonly head: RecordHead;
  readonly currency: Currency | null;
  readonly price: Dec | null;
  readonly vatPercent: string | null;
  readonly termsDays: number | null;
}

/** The sum a plan invoices excl. VAT: the sold calculation's price, or the sum stated. Null where the calculation isn't
 * one of the sold ones read, at the version named, or its price isn't known. */
export function contractSum(plan: ProjectPaymentPlan, sold: readonly SoldCalculation[]): Dec | null {
  const c = plan.contract;
  if (c.kind === "stated") return parseDecimal(c.amount);
  return sold.find((s) => s.head.id === c.id && s.head.version === c.version)?.price ?? null;
}

/** The project's sold calculations, newest sold first. */
export const soldFor = (sold: readonly SoldCalculation[], project: string | null): SoldCalculation[] =>
  project === null
    ? []
    : sold.filter((s) => s.head.project === project).sort((a, b) => (b.head.approvedAt ?? "").localeCompare(a.head.approvedAt ?? ""));

/** Days net, as an offer's payment terms say them ("Netto 8 dage.", "30 days net"), or null where they don't. */
export function termsDaysOf(text: string): number | null {
  const m = /(\d{1,3})\s*(?:dage|days)/iu.exec(text);
  const n = m?.[1] ? Number(m[1]) : Number.NaN;
  return Number.isInteger(n) && n <= PAYMENT_PLAN_LIMITS.termsDays ? n : null;
}

// ── A new plan ────────────────────────────────────────────────────────────────────────────────────────────────────────

/** The rows a new plan starts with: a share of the contract as each of these phases is reached, named as the phase is.
 * A start the person changes, not a rule; the lifecycle's phases are keys (lib/phases.ts), its names the language's. */
export const DEFAULT_SPLIT: readonly { readonly phase: Phase; readonly percent: string }[] = [
  { phase: "solgt", percent: "20" },
  { phase: "opstart", percent: "30" },
  { phase: "udfoerelse", percent: "40" },
  { phase: "aflevering", percent: "10" },
];

/** VAT and days net where the sold calculation's offer doesn't say: Denmark's VAT, and net 8 days. */
export const DEFAULT_VAT = "25";
export const DEFAULT_TERMS = 8;

export function newMilestone(changes: Partial<PaymentMilestone> = {}): PaymentMilestone {
  return { id: newId(), name: "", phase: null, due: null, amount: "0", changeOrder: null, invoice: null, ...changes };
}

/** The default rows for a contract of `sum` (none where it isn't known: each row 0), adding up to it exactly. */
export function defaultMilestones(sum: Dec | null, name: (phase: Phase) => string): PaymentMilestone[] {
  const amounts =
    sum === null
      ? DEFAULT_SPLIT.map(() => "0")
      : splitSum(
          sum.toFixed(),
          DEFAULT_SPLIT.map((s) => s.percent),
        );
  return DEFAULT_SPLIT.map((s, i) => newMilestone({ name: name(s.phase), phase: s.phase, amount: amounts[i] ?? "0" }));
}

/** What the contract's rows are short of its sum (above 0) or beyond it (below 0), where they don't add up to it; else
 * null. Not where the sum is unknown or 0, or there are no rows: those are flaws of their own. */
export function offContract(plan: ProjectPaymentPlan, sold: readonly SoldCalculation[]): Dec | null {
  const sum = contractSum(plan, sold);
  if (sum === null || sum.isZero() || plan.milestones.length === 0) return null;
  const rows = planSums(plan).contract;
  return rows.eq(sum) ? null : sum.minus(rows);
}

/** A new plan invoicing a sold calculation (its currency, VAT and days net where its offer says them), or a sum stated
 * (`stated`, where one is known, else 0), with the default rows. */
export function newPlan(from: SoldCalculation | null, name: (phase: Phase) => string, stated: Dec | null = null): ProjectPaymentPlan {
  const sum = from ? null : stated?.gt(0) ? stated.toDecimalPlaces(2) : null;
  const contract: PaymentPlanContract = from
    ? { kind: "calculation", id: from.head.id, version: from.head.version }
    : { kind: "stated", amount: sum?.toFixed() ?? "0" };
  return {
    format: PAYMENT_PLAN_FORMAT,
    currency: from?.currency ?? "DKK",
    contract,
    vatPercent: from?.vatPercent ?? DEFAULT_VAT,
    termsDays: from?.termsDays ?? DEFAULT_TERMS,
    milestones: defaultMilestones(from?.price ?? sum, name),
    note: "",
  };
}

/** Nothing written in it yet: a sum stated of 0, every row 0 and without an invoice. */
export const blankPlan = (p: ProjectPaymentPlan): boolean =>
  p.contract.kind === "stated" && p.contract.amount === "0" && p.milestones.every((m) => m.amount === "0" && m.invoice === null);

// ── Kept as the store keeps it ────────────────────────────────────────────────────────────────────────────────────────

/** Every text trimmed, an invoice number written as nothing none, in the order the store keeps its fields. */
export function tidyPlan(p: ProjectPaymentPlan): ProjectPaymentPlan {
  return {
    format: p.format,
    currency: p.currency,
    contract: p.contract.kind === "stated" ? { kind: "stated", amount: p.contract.amount } : { ...p.contract },
    vatPercent: p.vatPercent,
    termsDays: p.termsDays,
    milestones: p.milestones.map((m) => ({
      id: m.id,
      name: m.name.trim(),
      phase: m.phase,
      due: m.due,
      amount: m.amount,
      changeOrder: m.changeOrder,
      invoice: m.invoice === null || m.invoice.trim() === "" ? null : m.invoice.trim(),
      // A mark made by hand only where made, so a plan without one is kept as it was.
      ...(m.paid ? { paid: m.paid } : {}),
    })),
    note: p.note.trim(),
  };
}

/** Whether two plans are the same, as they would be saved: amounts by value ("1.50" is "1.5"), exactly. */
export function samePlan(a: ProjectPaymentPlan, b: ProjectPaymentPlan): boolean {
  const n = (x: string) => decimalString(parseDecimal(x));
  const key = (x: ProjectPaymentPlan) => {
    const t = tidyPlan(x);
    return JSON.stringify({
      ...t,
      contract: t.contract.kind === "stated" ? { ...t.contract, amount: n(t.contract.amount) } : t.contract,
      vatPercent: n(t.vatPercent),
      milestones: t.milestones.map((m) => ({ ...m, amount: n(m.amount) })),
    });
  };
  return key(a) === key(b);
}

// ── Changing it ───────────────────────────────────────────────────────────────────────────────────────────────────────

export const setContract = (p: ProjectPaymentPlan, contract: PaymentPlanContract, currency?: Currency): ProjectPaymentPlan =>
  JSON.stringify(contract) === JSON.stringify(p.contract) && (currency === undefined || currency === p.currency)
    ? p
    : { ...p, contract, currency: currency ?? p.currency };
export const setVat = (p: ProjectPaymentPlan, vatPercent: string): ProjectPaymentPlan =>
  p.vatPercent === vatPercent ? p : { ...p, vatPercent };
export const setTerms = (p: ProjectPaymentPlan, termsDays: number): ProjectPaymentPlan =>
  p.termsDays === termsDays ? p : { ...p, termsDays };
export const setNote = (p: ProjectPaymentPlan, text: string): ProjectPaymentPlan => {
  const note = paragraphs(text, PAYMENT_PLAN_LIMITS.note);
  return note === p.note ? p : { ...p, note };
};

export function setMilestone(p: ProjectPaymentPlan, id: string, patch: Partial<Omit<PaymentMilestone, "id">>): ProjectPaymentPlan {
  const at = p.milestones.findIndex((m) => m.id === id);
  const row = p.milestones[at];
  if (!row) return p;
  const next: PaymentMilestone = {
    ...row,
    ...patch,
    ...(patch.name !== undefined ? { name: plain(patch.name, PAYMENT_PLAN_LIMITS.name) } : {}),
    ...(patch.invoice !== undefined && patch.invoice !== null ? { invoice: plain(patch.invoice, PAYMENT_PLAN_LIMITS.invoice) } : {}),
  };
  if (JSON.stringify(next) === JSON.stringify(row)) return p;
  return { ...p, milestones: p.milestones.map((m, i) => (i === at ? next : m)) };
}

/** A row marked paid by hand on `day`, or its mark taken out (null): then the row is as it was before it was marked. */
export function markPaid(p: ProjectPaymentPlan, id: string, day: string | null): ProjectPaymentPlan {
  const at = p.milestones.findIndex((m) => m.id === id);
  const row = p.milestones[at];
  if (!row || (row.paid ?? null) === day) return p;
  const { paid: _, ...rest } = row;
  const next: PaymentMilestone = day === null ? rest : { ...rest, paid: day };
  return { ...p, milestones: p.milestones.map((m, i) => (i === at ? next : m)) };
}

/** Rows added at the end; refused (the plan as it is) where there is no room for them all. */
export function addMilestones(p: ProjectPaymentPlan, rows: readonly PaymentMilestone[]): ProjectPaymentPlan {
  if (rows.length === 0 || p.milestones.length + rows.length > PAYMENT_PLAN_LIMITS.milestones) return p;
  return { ...p, milestones: [...p.milestones, ...rows] };
}

export const removeMilestones = (p: ProjectPaymentPlan, ids: readonly string[]): ProjectPaymentPlan =>
  p.milestones.some((m) => ids.includes(m.id)) ? { ...p, milestones: p.milestones.filter((m) => !ids.includes(m.id)) } : p;

export function moveMilestone(p: ProjectPaymentPlan, id: string, by: -1 | 1): ProjectPaymentPlan {
  const at = p.milestones.findIndex((m) => m.id === id);
  const to = at + by;
  if (at < 0 || to < 0 || to >= p.milestones.length) return p;
  const rows = [...p.milestones];
  const [row] = rows.splice(at, 1);
  if (row) rows.splice(to, 0, row);
  return { ...p, milestones: rows };
}

/** What a change order brings in excl. VAT, as a plan invoices it. */
export const revenueOf = (k: KeptChangeOrder): string => decimalString(k.figures.cost.plus(k.figures.margin));

/** Signed change orders taken in, a row each invoicing what it brings in, named by `name`. */
export const takeChangeOrders = (p: ProjectPaymentPlan, orders: readonly KeptChangeOrder[], name: (k: KeptChangeOrder) => string) =>
  addMilestones(
    p,
    orders.map((k) => newMilestone({ name: name(k), amount: revenueOf(k), changeOrder: k.head.id })),
  );

/** `difference` put on the last row of `of` (the contract's rows, `null`, or a change order's) not invoiced yet; where
 * every one is, a new row named `rest` takes it. */
export function balance(p: ProjectPaymentPlan, of: string | null, difference: Dec, rest: string): ProjectPaymentPlan {
  if (difference.isZero()) return p;
  const row = p.milestones.findLast((m) => m.changeOrder === of && m.invoice === null);
  if (row) return setMilestone(p, row.id, { amount: addAmounts(row.amount, difference.toFixed()) });
  return addMilestones(p, [newMilestone({ name: rest, amount: addAmounts("0", difference.toFixed()), changeOrder: of })]);
}

// ── Beside e-conomic (module 5c) ──────────────────────────────────────────────────────────────────────────────────────

/** A project as the plans' pages name it, with what e-conomic's card says it has invoiced where the list read it, and
 * where it is paired, its row's key and connection, which its invoices are read through (module 5d). */
export interface PlanProject {
  readonly number: string;
  readonly name: string;
  readonly invoiced?: Figure;
  /** The approved revenue its Budgetark says (contract and signed changes), where the list read it. */
  readonly revenue?: Figure;
  readonly status?: Status;
  readonly key?: string;
  readonly economic?: { readonly connectionId: string; readonly closed?: boolean } | null;
}

/** The approved revenue the project's Budgetark says, where it is known and above 0: what a plan for a project without a
 * sold calculation starts from. */
export const sheetRevenue = (row: { readonly revenue?: Figure } | undefined): Dec | null => {
  if (row?.revenue?.state !== "known") return null;
  const sum = parseDecimal(row.revenue.amount);
  return sum.gt(0) ? sum : null;
};

/** The projects running on their Budgetark alone: no plan and no sold calculation of theirs (`planned` holds the numbers of
 * those that have), not closed, and something left to invoice of the approved revenue. A plan of theirs begins with it. */
export const onSheetAlone = <P extends PlanProject>(projects: readonly P[], planned: ReadonlySet<string | null>): P[] =>
  projects.filter((x) => {
    const sum = x.revenue?.state === "known" && x.revenue.source === "budgetark" ? sheetRevenue(x) : null;
    if (sum === null || planned.has(x.number) || x.status === "closed") return false;
    return x.invoiced?.state !== "known" || sum.gt(parseDecimal(x.invoiced.amount));
  });

/** What e-conomic says the project has invoiced excl. VAT, from its project card as the list read it (a project row's
 * `invoiced`); null where it isn't e-conomic's or isn't known. In kroner, as the card is. */
export const cardInvoiced = (row: { readonly invoiced?: Figure } | undefined): string | null =>
  row?.invoiced?.state === "known" && row.invoiced.source === "economic" ? row.invoiced.amount : null;

/** What e-conomic has invoiced beyond the plan's rows with an invoice, to the øre (below 0 where it is less); null where
 * they agree, or e-conomic's figure isn't known or the plan isn't in kroner, as e-conomic's figures are. */
export function economicDifference(plan: Pick<ProjectPaymentPlan, "currency">, invoiced: Dec, economic: string | null): Dec | null {
  if (economic === null || plan.currency !== "DKK") return null;
  const difference = parseDecimal(economic).minus(invoiced).toDecimalPlaces(2);
  return difference.isZero() ? null : difference;
}

/** The rows without an invoice that e-conomic has invoiced all the same, by their ids: what it has invoiced beyond the rows with one
 * covers them, one after another by their date (those without one last, in the plan's order), each in full or to the krone. An
 * invoice is often made in e-conomic before its number is written here, and Omnie went on asking for the instalment to be sent
 * (a full case, 2027-01-02). None where e-conomic's figure isn't known, or the plan isn't in kroner. */
export function inEconomic(plan: Pick<ProjectPaymentPlan, "currency" | "milestones">, economic: string | null): ReadonlySet<string> {
  const covered = new Set<string>();
  const marked = plan.milestones.reduce((a, m) => (m.invoice === null ? a : a.plus(parseDecimal(m.amount))), parseDecimal("0"));
  let left = economicDifference(plan, marked, economic);
  if (left === null) return covered;
  const open = plan.milestones.filter((m) => m.invoice === null && parseDecimal(m.amount).gt(0));
  for (const m of [...open].sort((a, b) => (a.due ?? "9999").localeCompare(b.due ?? "9999"))) {
    if (left.plus(1).lt(m.amount)) break;
    covered.add(m.id);
    left = left.minus(m.amount);
  }
  return covered;
}

/** The plan with those rows as invoiced, for what says what is left to send: never kept, and their invoice's number isn't known. */
export function withEconomic<P extends Pick<ProjectPaymentPlan, "currency" | "milestones">>(plan: P, economic: string | null): P {
  const covered = inEconomic(plan, economic);
  return covered.size === 0 ? plan : { ...plan, milestones: plan.milestones.map((m) => (covered.has(m.id) ? { ...m, invoice: "" } : m)) };
}

/** Whether a row is overdue to invoice on `today`: dated before it, with no invoice. */
export const overdueOn = (m: PaymentMilestone | null, today: string): boolean =>
  m !== null && m.invoice === null && m.due !== null && m.due < today;

/** The next row to invoice: given `today`, the oldest overdue; else the first, in the plan's order, without an invoice;
 * null where every one has. (A row dated later in the plan but due first is the one to invoice now.) */
export const nextMilestone = (p: ProjectPaymentPlan, today?: string): PaymentMilestone | null => {
  const open = p.milestones.filter((m) => m.invoice === null);
  const late = today === undefined ? [] : open.filter((m) => overdueOn(m, today));
  const oldest = late.reduce<PaymentMilestone | null>((a, m) => (a === null || (m.due ?? "") < (a.due ?? "") ? m : a), null);
  return oldest ?? open[0] ?? null;
};

/** The next instalment as the page says it: its name and date, or the phase it falls due at; all invoiced, said so. */
/** Næste rate in the list, in two parts: when, or the plan's state, first (the list colours it and gives it its icon), then
 * the instalment's name. Said as one sentence ("Betaling efter montage af altaner og døre, forfalden siden 3. december
 * 2026") it ran to nine lines at 390 px (the second design review of 2026-12-21). `when` is null where the instalment has
 * neither a date nor a phase its name doesn't already say; `name` is null where every instalment is invoiced. */
export function nextParts(
  t: DesktopUi,
  lang: Lang,
  next: PaymentMilestone | null,
  today?: string,
): { readonly when: string | null; readonly name: string | null } {
  const p = t.paymentPlans;
  if (next === null) return { when: p.nextNone, name: null };
  const name = next.name.trim() || p.editor.columns.name;
  if (next.due !== null && today !== undefined && overdueOn(next, today))
    return { when: fill(p.nextOverdueSince, { date: formatDate(lang, next.due) }), name };
  if (next.due !== null) return { when: formatDate(lang, next.due), name };
  if (next.phase === null) return { when: null, name };
  const phase = isPhase(next.phase) ? phaseName(lang, next.phase).toLocaleLowerCase(lang) : next.phase;
  return name.toLocaleLowerCase(lang).includes(phase) ? { when: null, name } : { when: fill(p.nextAtPhase, { phase }), name };
}

export function nextText(t: DesktopUi, lang: Lang, next: PaymentMilestone | null, today?: string): string {
  const p = t.paymentPlans;
  if (next === null) return p.nextNone;
  const name = next.name.trim() || p.editor.columns.name;
  if (next.due !== null && today !== undefined && overdueOn(next, today))
    return fill(p.nextOverdue, { name, date: formatDate(lang, next.due) });
  if (next.due !== null) return fill(p.nextDue, { name, date: formatDate(lang, next.due) });
  if (next.phase === null) return name;
  const phase = isPhase(next.phase) ? phaseName(lang, next.phase).toLocaleLowerCase(lang) : next.phase;
  // A row named for its phase ("Opstart", "Ved opstart") says it already.
  return name.toLocaleLowerCase(lang).includes(phase) ? name : fill(p.nextAt, { name, phase });
}

// ── Paid, open or overdue, from e-conomic's invoices (module 5d) ─────────────────────────────────────────────────────

/** A project's invoices one by one, read from e-conomic when the person asked (project-invoices): never kept. */
export interface PlanInvoices {
  /** The project they are of, by its number, so a read is never shown on another project's plan. */
  readonly project: string;
  readonly currency: string;
  readonly invoices: readonly EconomicInvoice[];
  readonly retrievedAt: string;
}

/** The invoice number a row's text holds, as e-conomic numbers them: "1043", "Faktura 1043" and "nr. 01043" are 1043.
 * Null where it holds no number, or more than one, which can't be told apart. */
export function invoiceKey(text: string): string | null {
  const runs = text.match(/\d+/g);
  if (runs?.length !== 1) return null;
  return (runs[0] as string).replace(/^0+(?=\d)/, "");
}

/** What e-conomic says of a row's invoice. Remainders are incl. VAT, as e-conomic keeps them; `partly` where some of it
 * is paid. A row without an invoice isn't in the map. */
export type RowPaid =
  /** e-conomic has no invoice of that number on the project: a typo, or one sent on another project. */
  | { readonly state: "not-found"; readonly invoice: string }
  /** The number is a credit note's, not an invoice's. */
  | { readonly state: "credit-note"; readonly found: EconomicInvoice }
  | { readonly state: "paid"; readonly found: EconomicInvoice }
  /** Not paid, and not yet due (or e-conomic has no due date for it). */
  | { readonly state: "open"; readonly found: EconomicInvoice; readonly remainder: Dec; readonly partly: boolean }
  /** Not paid by its due date. */
  | { readonly state: "overdue"; readonly found: EconomicInvoice; readonly remainder: Dec; readonly partly: boolean };

/** An invoice whose amount excl. VAT isn't what the rows naming it add up to: `difference` is the invoice's less theirs. */
export interface InvoiceAmount {
  readonly invoice: EconomicInvoice;
  readonly ids: readonly string[];
  readonly difference: Dec;
}

/** The plan beside the project's invoices. */
export interface PlanPaid {
  readonly rows: ReadonlyMap<string, RowPaid>;
  /** e-conomic's invoices and credit notes on the project that no row names, by number. */
  readonly unplanned: readonly EconomicInvoice[];
  readonly amounts: readonly InvoiceAmount[];
  readonly paid: number;
  readonly open: number;
  readonly overdue: number;
  /** Still to be paid on the plan's invoices, and of that what is overdue: incl. VAT. */
  readonly outstanding: Dec;
  readonly overdueAmount: Dec;
}

/**
 * The plan's rows beside the project's invoices as e-conomic has them, on `today` ("YYYY-MM-DD"). Null where they
 * can't be set side by side: the read is of another project, or in another currency than the plan. A row's invoice is
 * found by its number (`invoiceKey`); several rows may name one invoice, which is then compared with them together. An
 * invoice is paid when nothing of it remains, overdue when something does after its due date.
 */
export function planPaid(plan: ProjectPaymentPlan, project: string | null, read: PlanInvoices, today: string): PlanPaid | null {
  if (project === null || read.project !== project || read.currency !== plan.currency) return null;
  const byNumber = new Map(read.invoices.map((i) => [invoiceKey(i.number) ?? i.number, i]));
  const rows = new Map<string, RowPaid>();
  const named = new Map<string, string[]>();
  let paid = 0;
  let open = 0;
  let overdue = 0;
  let outstanding = parseDecimal("0");
  let overdueAmount = parseDecimal("0");
  const counted = new Set<string>();
  for (const m of plan.milestones) {
    if (m.invoice === null || m.invoice.trim() === "") continue;
    const key = invoiceKey(m.invoice);
    const found = key === null ? undefined : byNumber.get(key);
    if (!found || key === null) {
      rows.set(m.id, { state: "not-found", invoice: m.invoice.trim() });
      continue;
    }
    named.set(key, [...(named.get(key) ?? []), m.id]);
    if (parseDecimal(found.netAmount).isNegative()) {
      rows.set(m.id, { state: "credit-note", found });
      continue;
    }
    const remainder = parseDecimal(found.remainder);
    const late = found.dueDate !== null && found.dueDate < today;
    // Nothing left (or less than nothing, overpaid) is paid; decimal's isPositive is true for 0, so it isn't asked.
    const state: RowPaid =
      remainder.isZero() || remainder.isNegative()
        ? { state: "paid", found }
        : { state: late ? "overdue" : "open", found, remainder, partly: remainder.lt(parseDecimal(found.grossAmount)) };
    rows.set(m.id, state);
    // An invoice billing several rows is counted once.
    if (counted.has(key)) continue;
    counted.add(key);
    if (state.state === "paid") paid += 1;
    else {
      outstanding = outstanding.plus(remainder);
      if (state.state === "overdue") {
        overdue += 1;
        overdueAmount = overdueAmount.plus(remainder);
      } else open += 1;
    }
  }
  const amounts: InvoiceAmount[] = [];
  for (const [key, ids] of named) {
    const invoice = byNumber.get(key);
    if (!invoice || parseDecimal(invoice.netAmount).isNegative()) continue;
    const rowsSum = ids.reduce((a, id) => a.plus(parseDecimal(plan.milestones.find((m) => m.id === id)?.amount ?? "0")), parseDecimal("0"));
    const difference = parseDecimal(invoice.netAmount).minus(rowsSum).toDecimalPlaces(2);
    if (!difference.isZero()) amounts.push({ invoice, ids, difference });
  }
  const unplanned = read.invoices.filter((i) => !named.has(invoiceKey(i.number) ?? i.number));
  return { rows, unplanned, amounts, paid, open, overdue, outstanding, overdueAmount };
}

// ── "Betalt" from both: e-conomic's invoices and a mark made by hand (2026-12-21) ──────────────────────────────────────

/** A row's payment as the organization reads it (docs/plans/org-settings.md). */
export type RowPayment =
  /** e-conomic's word counts: its state; `disputed`, the day of a mark made by hand that e-conomic says isn't so (its
   * word first, the invoice not paid), or null. */
  | { readonly from: "economic"; readonly row: RowPaid; readonly disputed: string | null }
  /** Paid, as marked by hand on `day`: e-conomic has nothing of it, or the organization puts the mark first;
   * `economic`, what e-conomic says of it otherwise, said beside it. */
  | { readonly from: "hand"; readonly day: string; readonly economic: RowPaid | null };

/** The plan's payments, from both: each row's, and the invoices paid, open and overdue as planPaid counts them (one an
 * invoice), with a row marked paid where e-conomic has nothing of it counted paid too. */
export interface Payments {
  readonly rows: ReadonlyMap<string, RowPayment>;
  readonly paid: number;
  readonly open: number;
  readonly overdue: number;
  readonly outstanding: Dec;
  readonly overdueAmount: Dec;
  /** Rows marked paid by hand that e-conomic, whose word is first, says aren't. */
  readonly disputed: readonly string[];
}

/** The plan's payments from e-conomic's invoices where they were read (`paid`, planPaid's; null where not) and the marks
 * made by hand, `from` saying whose word counts where they disagree. Paid in e-conomic is paid, whatever is marked. */
export function payments(plan: ProjectPaymentPlan, paid: PlanPaid | null, from: PaidFrom): Payments {
  const rows = new Map<string, RowPayment>();
  let count = { paid: paid?.paid ?? 0, open: paid?.open ?? 0, overdue: paid?.overdue ?? 0 };
  let outstanding = paid?.outstanding ?? parseDecimal("0");
  let overdueAmount = paid?.overdueAmount ?? parseDecimal("0");
  // Each open or overdue invoice's rows, and those the mark puts first: an invoice is paid by hand once all of them are.
  const invoices = new Map<string, { state: Extract<RowPaid, { remainder: Dec }>; rows: number; marked: number }>();
  for (const m of plan.milestones) {
    const e = paid?.rows.get(m.id) ?? null;
    const hand = m.paid ?? null;
    if (e !== null && (e.state === "open" || e.state === "overdue")) {
      const first = hand !== null && from === "manual";
      const key = invoiceKey(m.invoice ?? "") ?? e.found.number;
      const it = invoices.get(key) ?? { state: e, rows: 0, marked: 0 };
      invoices.set(key, { ...it, rows: it.rows + 1, marked: it.marked + (first ? 1 : 0) });
      rows.set(m.id, first ? { from: "hand", day: hand, economic: e } : { from: "economic", row: e, disputed: hand });
    } else if (e?.state === "paid") rows.set(m.id, { from: "economic", row: e, disputed: null });
    else if (hand !== null) {
      rows.set(m.id, { from: "hand", day: hand, economic: e });
      count = { ...count, paid: count.paid + 1 };
    } else if (e !== null) rows.set(m.id, { from: "economic", row: e, disputed: null });
  }
  for (const { state, rows: n, marked } of invoices.values()) {
    if (marked === 0 || marked < n) continue;
    outstanding = outstanding.minus(state.remainder);
    if (state.state === "overdue") {
      overdueAmount = overdueAmount.minus(state.remainder);
      count = { ...count, paid: count.paid + 1, overdue: count.overdue - 1 };
    } else count = { ...count, paid: count.paid + 1, open: count.open - 1 };
  }
  const disputed = [...rows].flatMap(([id, r]) => (r.from === "economic" && r.disputed !== null ? [id] : []));
  return { rows, ...count, outstanding, overdueAmount, disputed };
}

/** What the payments come to, in words: how many are paid, not due yet and overdue, and what is still to be paid (in
 * `money`'s words) or that all is paid; `tone` is "bad" with any overdue, "good" with all paid. */
export function paidSummary(
  t: DesktopUi,
  paid: Pick<Payments, "paid" | "open" | "overdue" | "outstanding">,
  invoiced: boolean,
  money: (d: Dec) => string,
): { readonly counts: string; readonly rest: string; readonly tone: "bad" | "plain" | "good" } {
  const w = t.paymentPlans.paid;
  const counts = [
    paid.paid > 0 ? fill(w.paid, { count: paid.paid }) : null,
    paid.open > 0 ? (paid.open === 1 ? w.openOne : fill(w.open, { count: paid.open })) : null,
    paid.overdue > 0 ? (paid.overdue === 1 ? w.overdueOne : fill(w.overdue, { count: paid.overdue })) : null,
  ]
    .filter((x): x is string => x !== null)
    .join(" · ");
  const outstanding = !paid.outstanding.isZero();
  const rest = outstanding ? fill(w.outstanding, { amount: money(paid.outstanding) }) : invoiced ? w.allPaid : w.noInvoices;
  return { counts, rest, tone: paid.overdue > 0 ? "bad" : outstanding || !invoiced ? "plain" : "good" };
}

/** A row for an invoice or credit note the plan doesn't have, as e-conomic has it: its number, date and amount. */
export const rowForInvoice = (invoice: EconomicInvoice, name: string): PaymentMilestone =>
  newMilestone({ name, due: invoice.date, amount: decimalString(parseDecimal(invoice.netAmount)), invoice: invoice.number });

// ── Read from the store ───────────────────────────────────────────────────────────────────────────────────────────────

/** The plans read whole, with the sold calculations they invoice and the change orders: the organization's, or one
 * project's. */
export type PlansRead =
  | { readonly state: "failed"; readonly failure: RecordsFailure }
  | {
      readonly state: "ready";
      readonly kept: readonly KeptPlan[];
      readonly sold: readonly SoldCalculation[];
      readonly changeOrders: readonly KeptChangeOrder[];
      /** Plans whose body can't be read: left out, and said. */
      readonly unreadable: number;
    };

export async function readPaymentPlans(records: Records, project?: string): Promise<PlansRead> {
  const [heads, calculations, changeOrders] = await Promise.all([
    records.list(PAYMENT_PLAN_KIND, project),
    records.list("calculation" satisfies RecordKind),
    readChangeOrders(records, project),
  ]);
  if (!heads.ok) return { state: "failed", failure: heads.failure };
  if (!calculations.ok) return { state: "failed", failure: calculations.failure };
  if (changeOrders.state === "failed") return changeOrders;
  const approved = calculations.value.records.filter((h) => h.state === "approved");
  // Sold before its project had a number, a calculation is frozen on none: the budget made from it says which it became.
  let became: ReadonlyMap<string, string> = new Map();
  if (approved.some((h) => h.project === null)) {
    const budgets = await records.list("budget" satisfies RecordKind, project);
    if (!budgets.ok) return { state: "failed", failure: budgets.failure };
    const read = await Promise.all(budgets.value.records.map((h) => records.get("budget", h.id)));
    became = new Map(
      read.flatMap((got) => {
        const basis = got.ok ? budgetOf(got.value.body)?.budget.basis : undefined;
        return got.ok && basis?.kind === "calculation" && got.value.head.project !== null ? [[basis.id, got.value.head.project]] : [];
      }),
    );
  }
  const projectOf = (h: RecordHead) => h.project ?? became.get(h.id) ?? null;
  const [bodies, sold] = await Promise.all([
    Promise.all(heads.value.records.map((h) => records.get(PAYMENT_PLAN_KIND, h.id))),
    Promise.all(
      approved
        .filter((h) => projectOf(h) !== null && (project === undefined || projectOf(h) === project))
        .map(async (h): Promise<SoldCalculation | RecordsFailure | null> => {
          const got = await records.get("calculation", h.id);
          if (!got.ok) return got.failure.code === "not-found" ? null : got.failure;
          const read = calculationOf(got.value.body);
          const offer = read?.calculation.offer;
          return {
            head: { ...got.value.head, project: projectOf(got.value.head) },
            currency: read?.calculation.currency ?? null,
            price: read?.figures.price.known ? read.figures.price.value : null,
            vatPercent: offer?.vatPercent ?? null,
            termsDays: offer ? termsDaysOf(offer.payment) : null,
          };
        }),
    ),
  ]);
  const kept: KeptPlan[] = [];
  let unreadable = 0;
  for (const got of bodies) {
    if (!got.ok) {
      // One deleted since the list was read is no longer there.
      if (got.failure.code !== "not-found") return { state: "failed", failure: got.failure };
      continue;
    }
    const read = planOf(got.value.body);
    if (read) kept.push({ head: got.value.head, ...read });
    else unreadable += 1;
  }
  const failed = sold.find((s): s is RecordsFailure => s !== null && "code" in s);
  if (failed) return { state: "failed", failure: failed };
  return {
    state: "ready",
    kept,
    sold: sold.filter((s): s is SoldCalculation => s !== null && "head" in s),
    changeOrders: changeOrders.kept,
    unreadable,
  };
}

/** The projects sold without a plan: each one's newest sold calculation, the newest sold first. */
export function waitingForPlan(sold: readonly SoldCalculation[], kept: readonly KeptPlan[]): SoldCalculation[] {
  const planned = new Set(kept.map((k) => k.head.project));
  const seen = new Set<string>();
  return [...sold]
    .sort((a, b) => (b.head.approvedAt ?? "").localeCompare(a.head.approvedAt ?? ""))
    .filter((s) => {
      const project = s.head.project;
      if (project === null || planned.has(project) || seen.has(project)) return false;
      seen.add(project);
      return true;
    });
}

// ── What to look at ───────────────────────────────────────────────────────────────────────────────────────────────────

export type PlanFlaw =
  /** No project: the store keeps a plan only for one. */
  | { readonly kind: "no-project" }
  /** The project has a plan already (the portal refuses a second). Fix: open that one. */
  | { readonly kind: "plan-exists"; readonly other: KeptPlan }
  /** What it invoices isn't one of the project's sold calculations as sold. Fix: invoice the project's newest. */
  | { readonly kind: "contract-not-sold"; readonly sold: SoldCalculation | null }
  /** The sold calculation is in another currency than the plan. */
  | { readonly kind: "contract-currency" }
  /** A sum stated of 0: nothing to invoice. Fix: go to it. */
  | { readonly kind: "no-sum" }
  /** Rows invoicing a change order that isn't the project's signed one (the portal refuses it). Fix: take them out. */
  | { readonly kind: "change-order-gone"; readonly ids: readonly string[] }
  /** No rows. Fix: the default ones. */
  | { readonly kind: "no-milestones" }
  /** A row without a name. Fix: go to it. */
  | { readonly kind: "unnamed"; readonly id: string; readonly n: number }
  /** A row of the contract below 0 (a change order's may be: a deduction). Fix: go to its amount. */
  | { readonly kind: "negative-row"; readonly id: string; readonly name: string; readonly amount: Dec }
  /** A row dated before a row of an earlier phase (Aflevering before Udførelse): one of the two dates is likely wrong
   * (audit 2026-12-21, money 6). `earlier` is the row of the earlier phase with the latest date. Fix: go to its date. */
  | {
      readonly kind: "date-before-phase";
      readonly id: string;
      readonly name: string;
      readonly due: string;
      readonly earlier: { readonly id: string; readonly name: string; readonly due: string };
    }
  /** The contract's rows don't add up to the contract (`difference` is what they are short; below 0 over). Fix: put it on
   * the last row not invoiced. */
  | { readonly kind: "off-contract"; readonly difference: Dec }
  /** A change order's rows don't add up to what it brings in. Fix: put the difference on its last row not invoiced. */
  | { readonly kind: "change-order-amount"; readonly order: KeptChangeOrder; readonly difference: Dec }
  /** Signed change orders of the project no row invoices yet. Fix: take them in. */
  | { readonly kind: "change-orders-waiting"; readonly orders: readonly KeptChangeOrder[] }
  /** Signed change orders in another currency than the plan: said, not offered. */
  | { readonly kind: "change-orders-foreign"; readonly orders: readonly KeptChangeOrder[] }
  /** A row whose date has passed without an invoice. Fix: go to its invoice. */
  | { readonly kind: "overdue"; readonly id: string; readonly name: string; readonly due: string }
  /** e-conomic has invoiced more than the rows with an invoice say (`difference` above 0), or less. Fix, for more: go to
   * the next row's invoice, where the number of the one sent is likely to go. Not where the invoices were read one by
   * one: the flaws below say then which invoice it is. */
  | { readonly kind: "economic-invoiced"; readonly economic: Dec; readonly difference: Dec; readonly next: PaymentMilestone | null }
  /** Invoices not paid by their due date (module 5d): how many, what is still to be paid incl. VAT, the oldest due date. */
  | {
      readonly kind: "invoice-overdue";
      readonly ids: readonly string[];
      readonly count: number;
      readonly amount: Dec;
      readonly since: string;
    }
  /** A row's invoice number e-conomic doesn't have on the project. Fix: go to it. */
  | { readonly kind: "invoice-not-found"; readonly id: string; readonly invoice: string }
  /** A row's invoice number is a credit note's. Fix: go to it. */
  | { readonly kind: "invoice-credit-note"; readonly id: string; readonly invoice: string }
  /** An invoice isn't for what the rows naming it add up to. Fix, for one row: take the invoice's amount. */
  | { readonly kind: "invoice-amount"; readonly amount: InvoiceAmount }
  /** An invoice or credit note on the project in e-conomic that no row names. Fix: write it on the next row not
   * invoiced, or, for a credit note or where every row is, add a row for it. */
  | { readonly kind: "invoice-unplanned"; readonly invoice: EconomicInvoice; readonly next: PaymentMilestone | null }
  /** A row's invoice number is on another project's plan already: one of the two is a slip. Fix: go to it. */
  | { readonly kind: "invoice-elsewhere"; readonly id: string; readonly invoice: string; readonly project: string }
  /** A row marked paid by hand on `day` that e-conomic, whose word is first, says isn't paid. Fix: take the mark out. */
  | { readonly kind: "paid-disputed"; readonly id: string; readonly name: string; readonly day: string };

/** Rows dated before a row of an earlier phase of the lifecycle, each said once, beside the earlier row dated last. Rows
 * without a date, or with a phase the lifecycle doesn't have, are left out: there is nothing to put them in order by. */
export function datesAgainstPhases(
  plan: Pick<ProjectPaymentPlan, "milestones">,
): Extract<PlanFlaw, { readonly kind: "date-before-phase" }>[] {
  const dated = plan.milestones.flatMap((m) => {
    const at = m.phase === null ? -1 : (PHASES as readonly string[]).indexOf(m.phase);
    return at >= 0 && m.due !== null ? [{ m, at, due: m.due }] : [];
  });
  return dated.flatMap(({ m, at, due }) => {
    const earlier = dated.filter((x) => x.at < at && x.due > due).sort((a, b) => (a.due < b.due ? 1 : a.due > b.due ? -1 : 0))[0];
    return earlier
      ? [
          {
            kind: "date-before-phase" as const,
            id: m.id,
            name: m.name.trim(),
            due,
            earlier: { id: earlier.m.id, name: earlier.m.name.trim(), due: earlier.due },
          },
        ]
      : [];
  });
}

/** The flaws the portal refuses a save for: the plan can't be kept as it is. */
export const STOPS: ReadonlySet<PlanFlaw["kind"]> = new Set([
  "no-project",
  "plan-exists",
  "contract-not-sold",
  "contract-currency",
  "change-order-gone",
]);

const byNumber = (a: KeptChangeOrder, b: KeptChangeOrder) =>
  a.order.number.localeCompare(b.order.number, "da", { numeric: true, sensitivity: "base" });

/** What to look at in a plan being worked on, what the portal would refuse first. `kept` are the organization's plans
 * (its own left out by `id`); `sold` the sold calculations; `changeOrders` the change orders; `today` "YYYY-MM-DD";
 * `economic`, what e-conomic says the project has invoiced excl. VAT, or null where that isn't known; `paid`, the plan
 * beside the project's invoices where they were read (planPaid); `from`, whose word counts for "Betalt". */
export function planFlaws(
  working: PlanWorking,
  id: string | null,
  kept: readonly KeptPlan[],
  sold: readonly SoldCalculation[],
  changeOrders: readonly KeptChangeOrder[],
  today: string,
  economic: string | null = null,
  paid: PlanPaid | null = null,
  from: PaidFrom = "economic",
): PlanFlaw[] {
  const { plan, project } = working;
  const flaws: PlanFlaw[] = [];
  if (project === null) flaws.push({ kind: "no-project" });
  const other = project === null ? undefined : kept.find((k) => k.head.project === project && k.head.id !== id);
  if (other) flaws.push({ kind: "plan-exists", other });
  const c = plan.contract;
  if (c.kind === "calculation" && project !== null) {
    const mine = soldFor(sold, project);
    const it = mine.find((s) => s.head.id === c.id && s.head.version === c.version);
    if (!it) flaws.push({ kind: "contract-not-sold", sold: mine[0] ?? null });
    else if (it.currency !== null && it.currency !== plan.currency) flaws.push({ kind: "contract-currency" });
  }
  if (c.kind === "stated" && parseDecimal(c.amount).isZero()) flaws.push({ kind: "no-sum" });

  const signed = changeOrders.filter((k) => k.head.project === project && k.head.state === "approved");
  const named = [...new Set(plan.milestones.flatMap((m) => (m.changeOrder === null ? [] : [m.changeOrder])))];
  const gone = named.filter((x) => !signed.some((k) => k.head.id === x && k.order.currency === plan.currency));
  if (project !== null && gone.length > 0) flaws.push({ kind: "change-order-gone", ids: gone });

  if (plan.milestones.length === 0) flaws.push({ kind: "no-milestones" });
  plan.milestones.forEach((m, i) => {
    if (m.name.trim() === "") flaws.push({ kind: "unnamed", id: m.id, n: i + 1 });
  });
  for (const m of plan.milestones) {
    const amount = parseDecimal(m.amount);
    if (m.changeOrder === null && amount.isNegative()) flaws.push({ kind: "negative-row", id: m.id, name: m.name.trim(), amount });
  }
  flaws.push(...datesAgainstPhases(plan));
  const sums = planSums(plan);
  const off = offContract(plan, sold);
  if (off !== null) flaws.push({ kind: "off-contract", difference: off });
  for (const k of signed.filter((x) => named.includes(x.head.id)).sort(byNumber)) {
    const rows = sums.changeOrders.get(k.head.id);
    const difference = parseDecimal(revenueOf(k)).minus(rows ?? "0");
    if (!difference.isZero()) flaws.push({ kind: "change-order-amount", order: k, difference });
  }
  const notIn = signed.filter((k) => !named.includes(k.head.id)).sort(byNumber);
  const waiting = notIn.filter((k) => k.order.currency === plan.currency);
  if (waiting.length > 0) flaws.push({ kind: "change-orders-waiting", orders: waiting });
  const foreign = notIn.filter((k) => k.order.currency !== plan.currency);
  if (foreign.length > 0) flaws.push({ kind: "change-orders-foreign", orders: foreign });
  const elsewhere = new Map<string, string>();
  for (const k of kept) {
    if (k.head.id === id || k.head.project === null || k.head.project === project) continue;
    for (const m of k.plan.milestones) {
      const key = m.invoice === null ? null : invoiceKey(m.invoice);
      if (key !== null) elsewhere.set(key, k.head.project);
    }
  }
  for (const m of plan.milestones) {
    const other = m.invoice === null ? undefined : elsewhere.get(invoiceKey(m.invoice) ?? "");
    if (m.invoice !== null && other !== undefined)
      flaws.push({ kind: "invoice-elsewhere", id: m.id, invoice: m.invoice.trim(), project: other });
  }
  for (const m of plan.milestones) {
    // Marked paid by hand, it isn't late to be invoiced.
    if (m.invoice === null && m.paid === undefined && m.due !== null && m.due < today) {
      flaws.push({ kind: "overdue", id: m.id, name: m.name.trim(), due: m.due });
    }
  }
  if (paid === null) {
    const difference = economicDifference(plan, paymentPlanFigures(plan).invoiced, economic);
    if (difference !== null && economic !== null) {
      flaws.push({ kind: "economic-invoiced", economic: parseDecimal(economic), difference, next: nextMilestone(plan) });
    }
    return flaws;
  }
  // Overdue as the organization reads it: an invoice the mark puts first, paid by hand, isn't.
  const pay = payments(plan, paid, from);
  const late = plan.milestones.flatMap((m) => {
    const r = pay.rows.get(m.id);
    return r?.from === "economic" && r.row.state === "overdue" ? [{ id: m.id, due: r.row.found.dueDate ?? today }] : [];
  });
  if (late.length > 0) {
    flaws.push({
      kind: "invoice-overdue",
      ids: late.map((x) => x.id),
      count: pay.overdue,
      amount: pay.overdueAmount,
      since: late.map((x) => x.due).sort()[0] as string,
    });
  }
  for (const id of pay.disputed) {
    const m = plan.milestones.find((x) => x.id === id);
    if (m?.paid) flaws.push({ kind: "paid-disputed", id, name: m.name.trim(), day: m.paid });
  }
  for (const m of plan.milestones) {
    const r = paid.rows.get(m.id);
    if (r?.state === "not-found") flaws.push({ kind: "invoice-not-found", id: m.id, invoice: r.invoice });
    if (r?.state === "credit-note") flaws.push({ kind: "invoice-credit-note", id: m.id, invoice: r.found.number });
  }
  for (const a of paid.amounts) flaws.push({ kind: "invoice-amount", amount: a });
  for (const invoice of paid.unplanned) flaws.push({ kind: "invoice-unplanned", invoice, next: nextMilestone(plan) });
  return flaws;
}
