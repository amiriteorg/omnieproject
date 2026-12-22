import type { BasisHead, BasisProblem } from "./budget.ts";
import { boundedDecimal, type CalculationProblem, isObject, offerTotals, Reader, readCalculation } from "./calculation.ts";
import { readChangeOrder } from "./change-order.ts";
import { Dec } from "./decimal.ts";
import { CURRENCIES, type Currency } from "./money.ts";

// A project's payment plan, its betalingsplan (module 5, PAY-001): what the customer is invoiced and when, as a record of
// the organization's store (ADR-0010). Each row is a milestone: a name, the lifecycle phase it falls due at (plan §3.2;
// the organization's own phases, so a key, not a fixed list) or a date, and what it invoices excluding VAT. A row may
// invoice a signed change order (module 4), and say the invoice that billed it by its number in the accounting system.
// The plan invoices a contract: the project's sold calculation, or a sum agreed outside Omnie (a project sold before it).
//
// What was invoiced and paid is the accounting system's, read live (ADR-0002): the plan keeps only which invoice bills a
// row, never the invoice. It is kept as it changes, each save a version with who saved it and why; it is never approved
// and frozen, as the invoicing it plans goes on for the project's life.
//
// Amounts are excluding VAT, to the øre, as decimal strings; payments include VAT (plan §2.2), so each row's VAT is worked
// out as it would be invoiced, rounded half up to the øre. The figures are worked out here, as the portal does on saving,
// never taken from the client.

export const PAYMENT_PLAN_FORMAT = 1;
/** Bumped if the figures are worked out differently, so a stored plan says which rules its figures came from. */
export const PAYMENT_PLAN_ENGINE = "omnie-payment-plan-1";

export const PAYMENT_PLAN_LIMITS = {
  milestones: 100,
  name: 200,
  /** An invoice's number as the accounting system writes it. */
  invoice: 30,
  /** Notes for the customer and whoever invoices: a guarantee before site start, no indexation. */
  note: 4000,
  /** Days net from an invoice to its payment. */
  termsDays: 365,
} as const;

/** What the plan invoices: the project's sold calculation (its price is the contract sum), or a sum agreed outside Omnie. */
export type PaymentPlanContract =
  | { readonly kind: "calculation"; readonly id: string; readonly version: number }
  | { readonly kind: "stated"; readonly amount: string };

export interface PaymentMilestone {
  /** Its key in the plan, kept as it is renamed or moved. */
  readonly id: string;
  readonly name: string;
  /** The lifecycle phase it falls due at ("byggetilladelse"), or null. */
  readonly phase: string | null;
  /** When it is planned to be invoiced, "YYYY-MM-DD", or null. */
  readonly due: string | null;
  /** What it invoices, excl. VAT. Below 0 for a deduction. */
  readonly amount: string;
  /** The signed change order it invoices, by its record's ID, or null for one of the contract's. */
  readonly changeOrder: string | null;
  /** The invoice that bills it, by its number in the accounting system; null while it isn't invoiced. */
  readonly invoice: string | null;
  /** The day it was paid, where it was marked paid by hand ("YYYY-MM-DD"); absent where it wasn't, so a plan saved before
   * reads as it did. Whose word counts where e-conomic's invoices say otherwise is the organization's setting
   * (`paid.from`, settings.ts): e-conomic's by default. */
  readonly paid?: string;
}

export interface ProjectPaymentPlan {
  readonly format: typeof PAYMENT_PLAN_FORMAT;
  readonly currency: Currency;
  readonly contract: PaymentPlanContract;
  /** VAT in percent, on each row: "25" in Denmark. */
  readonly vatPercent: string;
  /** Days net from an invoice to its payment. */
  readonly termsDays: number;
  readonly milestones: readonly PaymentMilestone[];
  readonly note: string;
}

export interface PaymentPlanFigures {
  readonly engine: typeof PAYMENT_PLAN_ENGINE;
  /** Every row's amount, excl. VAT. */
  readonly planned: Dec;
  /** Every row's VAT as it is invoiced, each rounded half up to the øre. */
  readonly vat: Dec;
  /** What the customer pays: planned + VAT. */
  readonly total: Dec;
  /** The rows that name an invoice, excl. VAT. */
  readonly invoiced: Dec;
  /** The rows that don't yet, excl. VAT. */
  readonly toInvoice: Dec;
}

export type ReadPaymentPlan =
  | { readonly ok: true; readonly plan: ProjectPaymentPlan; readonly figures: PaymentPlanFigures }
  | { readonly ok: false; readonly problems: readonly CalculationProblem[] };

const AMOUNT = boundedDecimal(15, 2, true);
const CONTRACT = boundedDecimal(15, 2, false);
const VAT = boundedDecimal(3, 2, false);
const RECORD_ID = /^[0-9a-f-]{36}$/;
const PHASE = /^[a-z][a-z0-9-]{0,39}$/;
const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** A day in the calendar, "YYYY-MM-DD", from 2000 to 2099. */
function isDay(v: string): boolean {
  const m = DATE.exec(v);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const at = new Date(Date.UTC(y, mo - 1, d));
  return y >= 2000 && y <= 2099 && at.getUTCFullYear() === y && at.getUTCMonth() === mo - 1 && at.getUTCDate() === d;
}

/** Reads a payment plan from a record's body (parsed JSON). Any `figures` it carries are ignored: they are worked out
 * again. */
export function readPaymentPlan(body: unknown): ReadPaymentPlan {
  const r = new Reader();
  if (!isObject(body)) return { ok: false, problems: [{ path: "", problem: "unknown" }] };
  r.only(body, ["format", "currency", "contract", "vatPercent", "termsDays", "milestones", "note", "figures"], "");
  if (body.format !== PAYMENT_PLAN_FORMAT) r.fail("format", body.format === undefined ? "missing" : "unknown");
  const currency = body.currency;
  if (typeof currency !== "string" || !Object.hasOwn(CURRENCIES, currency)) r.fail("currency", "unknown");
  const contract = readContract(r, body.contract);
  const vatPercent = r.decimal(body, "vatPercent", "", VAT, (d) => d.lte(100));
  const termsDays = body.termsDays;
  if (!Number.isInteger(termsDays) || (termsDays as number) < 0 || (termsDays as number) > PAYMENT_PLAN_LIMITS.termsDays) {
    r.fail("termsDays", termsDays === undefined ? "missing" : "out-of-range");
  }
  const note = r.text(body, "note", "", PAYMENT_PLAN_LIMITS.note, true, true);

  const milestones: PaymentMilestone[] = [];
  const ids = new Set<string>();
  for (const [i, raw] of r.list(body, "milestones", "", PAYMENT_PLAN_LIMITS.milestones).entries()) {
    const path = `milestones.${i}.`;
    if (!isObject(raw)) {
      r.fail(path.slice(0, -1), "unknown");
      continue;
    }
    r.only(raw, ["id", "name", "phase", "due", "amount", "changeOrder", "invoice", "paid"], path);
    const id = r.id(raw, "id", path, ids);
    const name = r.text(raw, "name", path, PAYMENT_PLAN_LIMITS.name);
    const phase = raw.phase ?? null;
    if (phase !== null && (typeof phase !== "string" || !PHASE.test(phase))) r.fail(`${path}phase`, "unknown");
    const due = raw.due ?? null;
    if (due !== null && (typeof due !== "string" || !isDay(due))) r.fail(`${path}due`, "out-of-range");
    const amount = r.decimal(raw, "amount", path, AMOUNT);
    const changeOrder = raw.changeOrder ?? null;
    if (changeOrder !== null && (typeof changeOrder !== "string" || !RECORD_ID.test(changeOrder))) r.fail(`${path}changeOrder`, "not-text");
    const invoice = raw.invoice === null || raw.invoice === undefined ? null : r.text(raw, "invoice", path, PAYMENT_PLAN_LIMITS.invoice);
    const paid = raw.paid ?? null;
    if (paid !== null && (typeof paid !== "string" || !isDay(paid))) r.fail(`${path}paid`, "out-of-range");
    milestones.push({
      id,
      name,
      phase: typeof phase === "string" ? phase : null,
      due: typeof due === "string" ? due : null,
      amount,
      changeOrder: typeof changeOrder === "string" ? changeOrder : null,
      // An invoice number written as nothing is none.
      invoice: invoice === "" ? null : invoice,
      // Kept only where marked, so a row not marked is the row it was.
      ...(typeof paid === "string" ? { paid } : {}),
    });
  }

  if (r.problems.length > 0 || contract === null) return { ok: false, problems: r.problems };
  const plan: ProjectPaymentPlan = {
    format: PAYMENT_PLAN_FORMAT,
    currency: currency as Currency,
    contract,
    vatPercent,
    termsDays: termsDays as number,
    milestones,
    note,
  };
  return { ok: true, plan, figures: paymentPlanFigures(plan) };
}

function readContract(r: Reader, raw: unknown): PaymentPlanContract | null {
  if (!isObject(raw)) {
    r.fail("contract", raw === undefined ? "missing" : "unknown");
    return null;
  }
  if (raw.kind === "stated") {
    r.only(raw, ["kind", "amount"], "contract.");
    return { kind: "stated", amount: r.decimal(raw, "amount", "contract.", CONTRACT) };
  }
  if (raw.kind !== "calculation") {
    r.fail("contract.kind", raw.kind === undefined ? "missing" : "unknown");
    return null;
  }
  r.only(raw, ["kind", "id", "version"], "contract.");
  const { id, version } = raw;
  if (typeof id !== "string" || !RECORD_ID.test(id)) {
    r.fail("contract.id", id === undefined ? "missing" : "not-text");
    return null;
  }
  if (!Number.isInteger(version) || (version as number) < 1 || (version as number) > 1_000_000) {
    r.fail("contract.version", version === undefined ? "missing" : "out-of-range");
    return null;
  }
  return { kind: "calculation", id, version: version as number };
}

/** A row's VAT and what the customer pays for it, as it is invoiced: the VAT rounded half up to the øre. */
export function milestoneTotals(amount: string, vatPercent: string): { readonly vat: Dec; readonly total: Dec } {
  const { vat, total } = offerTotals(new Dec(amount), vatPercent);
  return { vat, total };
}

/** The figures of a plan that `readPaymentPlan` accepted. */
export function paymentPlanFigures(p: ProjectPaymentPlan): PaymentPlanFigures {
  let planned = new Dec(0);
  let vat = new Dec(0);
  let invoiced = new Dec(0);
  for (const m of p.milestones) {
    planned = planned.plus(m.amount);
    vat = vat.plus(milestoneTotals(m.amount, p.vatPercent).vat);
    if (m.invoice !== null) invoiced = invoiced.plus(m.amount);
  }
  return { engine: PAYMENT_PLAN_ENGINE, planned, vat, total: planned.plus(vat), invoiced, toInvoice: planned.minus(invoiced) };
}

export interface StoredPaymentPlanFigures {
  readonly engine: typeof PAYMENT_PLAN_ENGINE;
  readonly planned: string;
  readonly vat: string;
  readonly total: string;
  readonly invoiced: string;
  readonly toInvoice: string;
}

const text = (d: Dec): string => {
  const r = d.toDecimalPlaces(12, Dec.ROUND_HALF_UP);
  return r.isZero() ? "0" : r.toFixed();
};

export function storedPaymentPlanFigures(f: PaymentPlanFigures): StoredPaymentPlanFigures {
  return {
    engine: f.engine,
    planned: text(f.planned),
    vat: text(f.vat),
    total: text(f.total),
    invoiced: text(f.invoiced),
    toInvoice: text(f.toInvoice),
  };
}

// ── Checked against the organization's other records ──────────────────────────────────────────────────────────────────

export type PaymentPlanProblem =
  /** What it invoices isn't a calculation of the store's, or a change order a row invoices isn't the project's. */
  | Extract<BasisProblem, "basis-missing" | "basis-other-project" | "basis-not-approved" | "change-order-missing" | "change-order-unsigned">
  /** A change order a row invoices is in another currency than the plan: amounts in two are never added. */
  | Extract<BasisProblem, "change-order-currency">
  /** The project has a payment plan already: one is the project's, so there is one answer to what is invoiced. */
  | "plan-exists"
  /** The sold calculation it invoices is in another currency than the plan. */
  | "contract-currency";

/** The PaymentPlanProblems a budget's rules don't have, to tell one from what isn't (an answer read over the network). */
export const PAYMENT_PLAN_PROBLEMS: readonly PaymentPlanProblem[] = ["plan-exists", "contract-currency"];

/** A record a plan names (its contract, or a change order a row invoices), as the store has it: its head, and its body
 * at the head's version. */
export interface PlanNamed {
  readonly head: BasisHead;
  readonly body: unknown;
}

/** Why a payment plan can't be kept for `project`, or null where it can. What it invoices must be the project's sold
 * calculation, at the version sold, in the plan's currency (a sum stated is the person's to say); each change order a
 * row invoices the project's, signed, in the plan's currency; and the project must have no other plan (`others`: its
 * plans' IDs, this one among them where it is saved, `id`). The portal checks this on every create and save, the demo
 * too. */
export function paymentPlanProblem(
  plan: ProjectPaymentPlan,
  project: string,
  id: string | null,
  others: readonly string[],
  contract: PlanNamed | null,
  changeOrders: ReadonlyMap<string, PlanNamed | null>,
): PaymentPlanProblem | null {
  if (others.some((other) => other !== id)) return "plan-exists";
  if (plan.contract.kind === "calculation") {
    if (contract?.head.kind !== "calculation") return "basis-missing";
    // It may have been sold before the project had a number, as a budget's basis may (basisProblem).
    if (contract.head.project !== null && contract.head.project !== project) return "basis-other-project";
    if (contract.head.state !== "approved" || contract.head.version !== plan.contract.version) return "basis-not-approved";
    const sold = readCalculation(contract.body);
    if (!sold.ok) return "basis-missing";
    if (sold.calculation.currency !== plan.currency) return "contract-currency";
  }
  for (const m of plan.milestones) {
    if (m.changeOrder === null) continue;
    const it = changeOrders.get(m.changeOrder) ?? null;
    if (it?.head.kind !== "change-order" || it.head.project !== project) return "change-order-missing";
    if (it.head.state !== "approved") return "change-order-unsigned";
    const read = readChangeOrder(it.body);
    if (!read.ok) return "change-order-missing";
    if (read.order.currency !== plan.currency) return "change-order-currency";
  }
  return null;
}

// ── Worked out as a plan is written (module 5b) ───────────────────────────────────────────────────────────────────────

/** An amount to the øre, rounded half up, as a plan keeps it: "0" for none. */
const toOre = (d: Dec): string => {
  const r = d.toDecimalPlaces(2, Dec.ROUND_HALF_UP);
  return r.isZero() ? "0" : r.toFixed();
};

/** `percent` % of `sum`, rounded half up to the øre: what a row of that share of the contract invoices. */
export function shareOf(sum: string, percent: string): string {
  return toOre(new Dec(sum).times(percent).dividedBy(100));
}

/** What `amount` is of `sum` in percent, to two decimals, or null where the sum is 0 (it is no share of nothing). */
export function percentOf(amount: string, sum: string): string | null {
  const whole = new Dec(sum);
  if (whole.isZero()) return null;
  const r = new Dec(amount).times(100).dividedBy(whole).toDecimalPlaces(2, Dec.ROUND_HALF_UP);
  return r.isZero() ? "0" : r.toFixed();
}

/** `sum` split by `percents`, each share rounded to the øre and the last taking what rounding left, so the rows add up to
 * the sum exactly where the percents add up to 100. */
export function splitSum(sum: string, percents: readonly string[]): string[] {
  const shares = percents.map((p) => shareOf(sum, p));
  const whole = percents.reduce((a, p) => a.plus(p), new Dec(0));
  if (shares.length === 0 || !whole.eq(100)) return shares;
  const before = shares.slice(0, -1).reduce((a, s) => a.plus(s), new Dec(0));
  return [...shares.slice(0, -1), toOre(new Dec(sum).minus(before))];
}

/** What a plan's rows add up to: the contract's (those invoicing no change order), and each change order's by its ID. */
export interface PlanSums {
  readonly contract: Dec;
  readonly changeOrders: ReadonlyMap<string, Dec>;
}

export function planSums(p: { readonly milestones: readonly PaymentMilestone[] }): PlanSums {
  let contract = new Dec(0);
  const changeOrders = new Map<string, Dec>();
  for (const m of p.milestones) {
    if (m.changeOrder === null) contract = contract.plus(m.amount);
    else changeOrders.set(m.changeOrder, (changeOrders.get(m.changeOrder) ?? new Dec(0)).plus(m.amount));
  }
  return { contract, changeOrders };
}

/** `amount` + `by`, as a plan keeps an amount: to the øre. */
export const addAmounts = (amount: string, by: string): string => toOre(new Dec(amount).plus(by));
