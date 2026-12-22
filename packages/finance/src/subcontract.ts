import { boundedDecimal, type CalculationProblem, isObject, Reader } from "./calculation.ts";
import { Dec } from "./decimal.ts";
import { isDate } from "./hours.ts";
import { CURRENCIES, type Currency } from "./money.ts";
import type { ProjectStade } from "./stade.ts";

// Subcontractors (module 8, docs/plans/m8-subcontractors.md), as two kinds of record in the organization's store
// (ADR-0010):
//
// - a subcontract: a firm's contract on a project, its sum excl. VAT, what has been agreed in addition since, and the
//   share held back until handover (retention). Never approved: it changes as the work goes on.
// - a subcontractor's invoice: its number, dates and amount, judged by how far the firm's work has got, then approved
//   for what the work justifies (which freezes it, kept as bookkeeping material) or held, with why.
//
// The progress an invoice is judged by is the project's stade (module 6), where a part of it measures the firm's work,
// as the office judged it on site; else what the office says, never only the firm's own word. Omnie pays and books
// nothing: an approval is the basis for paying in e-conomic (ADR-0002). Amounts are excl. VAT, to the øre, as decimal
// strings. A firm, not a person: no contact details are kept.

export const SUBCONTRACT_FORMAT = 1;

export const SUBCONTRACT_LIMITS = {
  /** Additions agreed on one subcontract. */
  extras: 200,
  name: 200,
  /** What the firm does, in words: "Altanmontage", "Stillads", "El". */
  trade: 120,
  note: 2000,
  /** The firm's invoice number, as they write it. */
  number: 40,
  /** Why an invoice is held. */
  hold: 500,
  /** The most held back until handover, in percent. */
  retention: 50,
} as const;

const VALUE = boundedDecimal(15, 2, false);
const SIGNED = boundedDecimal(15, 2, true);
const PERCENT = boundedDecimal(3, 2, false);
/** A store record's ID, as the portal makes them. */
const RECORD_ID = /^[0-9a-f-]{36}$/;
/** A claimed progress is "ahead" of the judged one from this many points. */
export const CLAIMED_AHEAD = 5;
/** An invoice waiting is due soon with this many days or fewer to its due date. */
export const DUE_SOON_DAYS = 5;

export interface SubcontractExtra {
  /** Its key in the subcontract, kept as it is renamed. */
  readonly id: string;
  readonly name: string;
  /** What it adds to the contract excl. VAT; below 0, a deduction. */
  readonly value: string;
}

export interface Subcontract {
  readonly format: typeof SUBCONTRACT_FORMAT;
  readonly currency: Currency;
  /** The firm. */
  readonly name: string;
  readonly trade: string;
  /** The contract sum, excl. VAT. */
  readonly value: string;
  readonly extras: readonly SubcontractExtra[];
  /** Held back of what the work justifies until handover, in percent. */
  readonly retention: string;
  /** The ID of the project's stade part the work is measured by, or null. */
  readonly part: string | null;
  readonly note: string;
}

export interface SubcontractInvoice {
  readonly format: typeof SUBCONTRACT_FORMAT;
  /** The subcontract record's ID. */
  readonly subcontract: string;
  readonly number: string;
  /** "YYYY-MM-DD". */
  readonly date: string;
  readonly due: string | null;
  /** This invoice, excl. VAT; below 0, a credit note. */
  readonly amount: string;
  /** The progress the firm claims, in percent of the contract, or null where they don't say. */
  readonly claimed: string | null;
  /** The progress the office judges, where no stade part measures the work (or to say otherwise), or null. */
  readonly assessed: string | null;
  /** What the office approves of it: at most its amount. Set to approve it. */
  readonly approved: string | null;
  /** Why it is held; empty where it isn't. */
  readonly hold: string;
  readonly note: string;
}

type Refused = { readonly ok: false; readonly problems: readonly CalculationProblem[] };
export type ReadSubcontract = { readonly ok: true; readonly subcontract: Subcontract } | Refused;
export type ReadSubcontractInvoice = { readonly ok: true; readonly invoice: SubcontractInvoice } | Refused;

function optionalPercent(r: Reader, o: Record<string, unknown>, key: string): string | null {
  if (o[key] === null || o[key] === undefined) return null;
  return r.decimal(o, key, "", PERCENT, (d) => d.lte(100));
}

function day(r: Reader, o: Record<string, unknown>, key: string, optional: boolean): string | null {
  const v = o[key];
  if ((v === null || v === undefined) && optional) return null;
  if (typeof v !== "string" || !isDate(v)) {
    r.fail(key, v === undefined ? "missing" : "out-of-range");
    return "";
  }
  return v;
}

/** Reads a subcontract from a record's body (parsed JSON). */
export function readSubcontract(body: unknown): ReadSubcontract {
  const r = new Reader();
  if (!isObject(body)) return { ok: false, problems: [{ path: "", problem: "unknown" }] };
  r.only(body, ["format", "currency", "name", "trade", "value", "extras", "retention", "part", "note"], "");
  if (body.format !== SUBCONTRACT_FORMAT) r.fail("format", body.format === undefined ? "missing" : "unknown");
  const currency = body.currency;
  if (typeof currency !== "string" || !Object.hasOwn(CURRENCIES, currency)) r.fail("currency", "unknown");
  const name = r.text(body, "name", "", SUBCONTRACT_LIMITS.name);
  if (name === "" && typeof body.name === "string") r.fail("name", "missing");
  const trade = r.text(body, "trade", "", SUBCONTRACT_LIMITS.trade, true);
  const value = r.decimal(body, "value", "", VALUE);
  const retention = r.decimal(body, "retention", "", PERCENT, (d) => d.lte(SUBCONTRACT_LIMITS.retention));
  const note = r.text(body, "note", "", SUBCONTRACT_LIMITS.note, true, true);
  let part: string | null = null;
  if (body.part !== null && body.part !== undefined) part = r.id(body, "part", "", new Set());
  const extras: SubcontractExtra[] = [];
  const ids = new Set<string>();
  for (const [i, raw] of r.list(body, "extras", "", SUBCONTRACT_LIMITS.extras).entries()) {
    const path = `extras.${i}.`;
    if (!isObject(raw)) {
      r.fail(path.slice(0, -1), "unknown");
      continue;
    }
    r.only(raw, ["id", "name", "value"], path);
    const id = r.id(raw, "id", path, ids);
    const extraName = r.text(raw, "name", path, SUBCONTRACT_LIMITS.name);
    const extraValue = r.decimal(raw, "value", path, SIGNED);
    extras.push({ id, name: extraName, value: extraValue });
  }
  if (r.problems.length > 0) return { ok: false, problems: r.problems };
  const subcontract: Subcontract = {
    format: SUBCONTRACT_FORMAT,
    currency: currency as Currency,
    name,
    trade,
    value,
    extras,
    retention,
    part,
    note,
  };
  // Deductions never take the contract below nothing.
  if (contractOf(subcontract).isNegative()) return { ok: false, problems: [{ path: "extras", problem: "out-of-range" }] };
  return { ok: true, subcontract };
}

/** Reads a subcontractor's invoice from a record's body (parsed JSON). */
export function readSubcontractInvoice(body: unknown): ReadSubcontractInvoice {
  const r = new Reader();
  if (!isObject(body)) return { ok: false, problems: [{ path: "", problem: "unknown" }] };
  r.only(body, ["format", "subcontract", "number", "date", "due", "amount", "claimed", "assessed", "approved", "hold", "note"], "");
  if (body.format !== SUBCONTRACT_FORMAT) r.fail("format", body.format === undefined ? "missing" : "unknown");
  const subcontract = body.subcontract;
  if (typeof subcontract !== "string" || !RECORD_ID.test(subcontract)) {
    r.fail("subcontract", subcontract === undefined ? "missing" : "not-text");
  }
  const number = r.text(body, "number", "", SUBCONTRACT_LIMITS.number);
  if (number === "" && typeof body.number === "string") r.fail("number", "missing");
  const date = day(r, body, "date", false) ?? "";
  const due = day(r, body, "due", true);
  if (due && date && due < date) r.fail("due", "out-of-range");
  const amount = r.decimal(body, "amount", "", SIGNED, (d) => !d.isZero());
  const claimed = optionalPercent(r, body, "claimed");
  const assessed = optionalPercent(r, body, "assessed");
  let approved: string | null = null;
  if (body.approved !== null && body.approved !== undefined) {
    // What is approved is of this invoice: its own sign, at most all of it.
    approved = r.decimal(body, "approved", "", SIGNED, (d) => {
      const a = new Dec(amount);
      return a.isNegative() ? d.eq(a) : !d.isNegative() && d.lte(a);
    });
  }
  const hold = r.text(body, "hold", "", SUBCONTRACT_LIMITS.hold, true);
  const note = r.text(body, "note", "", SUBCONTRACT_LIMITS.note, true, true);
  if (r.problems.length > 0) return { ok: false, problems: r.problems };
  return {
    ok: true,
    invoice: {
      format: SUBCONTRACT_FORMAT,
      subcontract: subcontract as string,
      number,
      date,
      due,
      amount,
      claimed,
      assessed,
      approved,
      hold,
      note,
    },
  };
}

// ── The figures ───────────────────────────────────────────────────────────────────────────────────────────────────────

const toOre = (d: Dec): Dec => d.toDecimalPlaces(2, Dec.ROUND_HALF_UP);

/** The contract with every addition agreed since. */
export function contractOf(s: Subcontract): Dec {
  return s.extras.reduce((a, e) => a.plus(e.value), new Dec(s.value));
}

/** The progress an invoice is judged by: the stade part's, or the office's, and from which. */
export interface Progress {
  readonly percent: Dec;
  readonly from: "stade" | "assessed";
  /** For a stade part: the month its completion is at the end of. */
  readonly month: string | null;
}

/** A stade part's completion at the end of the newest month on or before `month` ("YYYY-MM"), or null where the stade
 * has no such month or no such part. A month that doesn't name the part counts it 0, as the stade does. */
export function stadeProgress(stade: ProjectStade, part: string, month: string): Progress | null {
  if (!stade.parts.some((p) => p.id === part)) return null;
  const at = [...stade.months].reverse().find((m) => m.month <= month);
  if (!at) return null;
  return { percent: new Dec(at.percents[part] ?? "0"), from: "stade", month: at.month };
}

/** What an invoice is judged by: what the office says on it first (it may say otherwise than the stade), then the stade
 * part's progress at the end of its month, or nothing to judge by. */
export function progressOf(s: Subcontract, invoice: SubcontractInvoice, stade: ProjectStade | null): Progress | null {
  if (invoice.assessed !== null) return { percent: new Dec(invoice.assessed), from: "assessed", month: null };
  if (s.part !== null && stade) return stadeProgress(stade, s.part, invoice.date.slice(0, 7));
  return null;
}

/** An invoice as kept: its record's ID and whether it is approved (frozen). */
export interface KeptInvoice {
  readonly id: string;
  readonly invoice: SubcontractInvoice;
  readonly approved: boolean;
}

export type InvoiceState = "approved" | "held" | "waiting";

export interface InvoiceFigures {
  readonly id: string;
  readonly state: InvoiceState;
  readonly progress: Progress | null;
  /** What the work justifies by then, held-back share taken off: contract × progress × (1 − retention). */
  readonly justified: Dec | null;
  /** What was approved on the subcontract before this invoice: for one approved, the invoices approved before it by
   * date; for one still to decide, every invoice approved, whatever its date, since its approval comes after them all. */
  readonly approvedBefore: Dec;
  /** For one still to decide: what the invoices still to decide before it by date (waiting or held) may be approved for,
   * as they come first; so two from one firm don't each take the same room (the audit of 2026-12-21: 60,000 and 100,000
   * waiting, each "may be approved for 153,140"). 0 for one approved. */
  readonly waitingBefore: Dec;
  /** What it may be approved for: justified less approved and waiting before, at least 0, at most its amount. A credit
   * note: all of it. Null with nothing to judge by. */
  readonly may: Dec | null;
  /** How far it goes beyond the work: its amount less what it may be approved for, where above 0. */
  readonly beyond: Dec | null;
  /** Everything invoiced on the subcontract up to and with this one. */
  readonly invoicedTo: Dec;
  /** Whether that passes the contract with its additions. */
  readonly beyondContract: boolean;
}

export interface SubcontractFigures {
  readonly contract: Dec;
  readonly invoiced: Dec;
  readonly approved: Dec;
  /** Of the invoices approved for less than they asked: what they weren't given and the firm hasn't credited. */
  readonly turnedDown: Dec;
  readonly held: Dec;
  readonly waiting: Dec;
  /** The newest progress any invoice was judged by, or the stade part's today. */
  readonly progress: Progress | null;
  /** What the work done is worth at that progress, before anything is held back. */
  readonly earned: Dec | null;
  /** Held back until handover, of the work behind what is approved: approved × retention / (1 − retention). */
  readonly retained: Dec;
  /** What is left of the contract to invoice. */
  readonly left: Dec;
  /** Each invoice, oldest first. */
  readonly invoices: readonly InvoiceFigures[];
}

const order = (a: KeptInvoice, b: KeptInvoice) =>
  a.invoice.date.localeCompare(b.invoice.date) || a.invoice.number.localeCompare(b.invoice.number) || a.id.localeCompare(b.id);

/** What each approved invoice of one subcontract adds to what is approved, in the order given. An invoice adds what was
 * approved of it. A credit note is kept approved for all of itself, but what an invoice was turned down for was never
 * approved: credit takes that first, and only the rest comes off. So what is approved is never more than what is still
 * invoiced, and the credit note for a part turned down takes nothing off twice. */
export function approvedParts(
  invoices: readonly { readonly date: string; readonly amount: string; readonly approved: string | null }[],
): Dec[] {
  const parts = invoices.map((i) => new Dec(i.approved ?? i.amount));
  let turnedDown = invoices.reduce((sum, i, at) => sum.plus(new Dec(i.amount).minus(parts[at] ?? 0)), new Dec(0));
  const credits = invoices.flatMap((i, at) => (new Dec(i.amount).isNegative() ? [{ at, date: i.date }] : []));
  for (const { at } of credits.sort((a, b) => a.date.localeCompare(b.date))) {
    const credit = (parts[at] as Dec).negated();
    const settles = Dec.min(credit, turnedDown);
    parts[at] = settles.minus(credit);
    turnedDown = turnedDown.minus(settles);
  }
  return parts;
}

/** The figures of a subcontract and its invoices, each judged by `progress` (`progressOf` with the project's stade). */
export function subcontractFigures(
  s: Subcontract,
  kept: readonly KeptInvoice[],
  progress: (invoice: SubcontractInvoice) => Progress | null,
  now: Progress | null = null,
): SubcontractFigures {
  const contract = contractOf(s);
  const keep = new Dec(100).minus(s.retention).dividedBy(100);
  const decided = kept.filter((k) => k.approved);
  const parts = approvedParts(decided.map((k) => k.invoice));
  const partOf = new Map(decided.map((k, i) => [k.id, parts[i] as Dec]));
  const approvedAll = parts.reduce((sum, part) => sum.plus(part), new Dec(0));
  let approvedSum = new Dec(0);
  let invoicedSum = new Dec(0);
  let held = new Dec(0);
  let waiting = new Dec(0);
  // What the invoices still to decide so far may be approved for.
  let undecided = new Dec(0);
  let newest: Progress | null = null;
  const invoices: InvoiceFigures[] = [];
  for (const k of [...kept].sort(order)) {
    const inv = k.invoice;
    const amount = new Dec(inv.amount);
    const state: InvoiceState = k.approved ? "approved" : inv.hold !== "" ? "held" : "waiting";
    const p = progress(inv);
    if (p) newest = p;
    const justified = p ? toOre(contract.times(p.percent).dividedBy(100).times(keep)) : null;
    const approvedBefore = state === "approved" ? approvedSum : approvedAll;
    const waitingBefore = state === "approved" ? new Dec(0) : undecided;
    let may: Dec | null = null;
    if (amount.isNegative()) may = amount;
    else if (justified) may = Dec.max(0, Dec.min(amount, justified.minus(approvedBefore).minus(waitingBefore)));
    // A credit note still to decide frees nothing until it is approved.
    if (state !== "approved" && may?.gt(0)) undecided = undecided.plus(may);
    const beyond = may && amount.minus(may).gt(0) ? amount.minus(may) : null;
    invoicedSum = invoicedSum.plus(amount);
    invoices.push({
      id: k.id,
      state,
      progress: p,
      justified,
      approvedBefore,
      waitingBefore,
      may,
      beyond,
      invoicedTo: invoicedSum,
      beyondContract: invoicedSum.gt(contract),
    });
    if (state === "approved") approvedSum = approvedSum.plus(partOf.get(k.id) ?? 0);
    else if (state === "held") held = held.plus(amount);
    else waiting = waiting.plus(amount);
  }
  const at = now ?? newest;
  const earned = at ? toOre(contract.times(at.percent).dividedBy(100)) : null;
  // What is approved is the work's worth with the share held back taken off, so the share held back of it is
  // approved × r / (1 − r) (r at most 50 %).
  const share = new Dec(s.retention).dividedBy(100);
  const retained = approvedSum.gt(0) ? toOre(approvedSum.times(share).dividedBy(new Dec(1).minus(share))) : new Dec(0);
  return {
    contract,
    invoiced: invoicedSum,
    approved: approvedSum,
    turnedDown: Dec.max(0, decided.reduce((sum, k) => sum.plus(k.invoice.amount), new Dec(0)).minus(approvedSum)),
    held,
    waiting,
    progress: at,
    earned,
    retained,
    left: contract.minus(invoicedSum),
    invoices,
  };
}

// ── What Omnie finds on an invoice waiting ───────────────────────────────────────────────────────────────────────────

export type InvoiceFlaw =
  /** It asks more than the work justifies: approve what it does, or hold it. */
  | { readonly kind: "beyond-work"; readonly beyond: Dec; readonly may: Dec }
  /** Everything invoiced passes the contract with its additions. */
  | { readonly kind: "beyond-contract"; readonly over: Dec }
  /** The firm claims a progress well ahead of the one it is judged by. */
  | { readonly kind: "claimed-ahead"; readonly claimed: Dec; readonly judged: Dec }
  /** No stade part measures the work and the office hasn't judged it. */
  | { readonly kind: "no-progress" }
  /** The stade part's newest month is before the month before the invoice's: behind. */
  | { readonly kind: "stade-old"; readonly month: string }
  /** Waiting, with its due date `days` away (0 today), or past it (below 0). */
  | { readonly kind: "due"; readonly days: number }
  /** Dated after today: likely a typing error (the audit of 2026-12-20, M17), and a stade can't say the work by then. */
  | { readonly kind: "dated-ahead"; readonly date: string };

/** The month before `month` ("2027-01" → "2026-12"). */
function monthBefore(month: string): string {
  const [y, m] = month.split("-").map(Number) as [number, number];
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`;
}

const daysBetween = (from: string, to: string) =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);

/** What Omnie finds on an invoice: only on one waiting or held (an approved one was decided and is frozen). */
export function invoiceFlaws(invoice: SubcontractInvoice, f: InvoiceFigures, contract: Dec, today: string): InvoiceFlaw[] {
  if (f.state === "approved") return [];
  const found: InvoiceFlaw[] = [];
  if (f.beyondContract) found.push({ kind: "beyond-contract", over: f.invoicedTo.minus(contract) });
  if (f.beyond && f.may) found.push({ kind: "beyond-work", beyond: f.beyond, may: f.may });
  if (!f.progress && new Dec(invoice.amount).gt(0)) found.push({ kind: "no-progress" });
  if (f.progress && invoice.claimed !== null && new Dec(invoice.claimed).minus(f.progress.percent).gte(CLAIMED_AHEAD)) {
    found.push({ kind: "claimed-ahead", claimed: new Dec(invoice.claimed), judged: f.progress.percent });
  }
  // The month just ended is the newest a stade can say: older than that, it is behind.
  if (f.progress?.from === "stade" && f.progress.month && f.progress.month < monthBefore(invoice.date.slice(0, 7))) {
    found.push({ kind: "stade-old", month: f.progress.month });
  }
  if (invoice.date > today) found.push({ kind: "dated-ahead", date: invoice.date });
  if (invoice.due && f.state === "waiting") {
    const days = daysBetween(today, invoice.due);
    if (days <= DUE_SOON_DAYS) found.push({ kind: "due", days });
  }
  return found;
}

// ── Checked against the organization's other records ──────────────────────────────────────────────────────────────────

export type SubcontractProblem =
  /** The invoice's subcontract isn't one of its project's. */
  | "subcontract-missing"
  /** The subcontract has another invoice with the number. */
  | "invoice-number-exists"
  /** Approving an invoice needs what is approved of it. */
  | "approved-missing"
  /** An invoice on hold isn't approved until the hold is lifted. */
  | "invoice-held";

/** The SubcontractProblems no other kind's rules have, to tell one from what isn't (an answer read over the network). */
export const SUBCONTRACT_PROBLEMS: readonly SubcontractProblem[] = [
  "subcontract-missing",
  "invoice-number-exists",
  "approved-missing",
  "invoice-held",
];

/** Why an invoice can't be kept or approved, or null where it can. `subcontracts`: the project's subcontracts' IDs;
 * `others`: the subcontract's invoices (this one among them where it is saved, `id`). The portal checks this on every
 * create, save and approval, the demo too. */
export function subcontractInvoiceProblem(
  id: string | null,
  invoice: SubcontractInvoice,
  approving: boolean,
  subcontracts: readonly string[],
  others: readonly { readonly id: string; readonly number: string }[],
): SubcontractProblem | null {
  if (!subcontracts.includes(invoice.subcontract)) return "subcontract-missing";
  const number = invoice.number.toLocaleLowerCase("da");
  if (others.some((o) => o.id !== id && o.number.toLocaleLowerCase("da") === number)) return "invoice-number-exists";
  if (approving && invoice.approved === null) return "approved-missing";
  if (approving && invoice.hold !== "") return "invoice-held";
  return null;
}
