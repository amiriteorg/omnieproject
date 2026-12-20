import { boundedDecimal, type CalculationProblem, isObject, Reader } from "./calculation.ts";
import { Dec } from "./decimal.ts";
import { CURRENCIES, type Currency } from "./money.ts";

// A project's stade (module 6): how far its work has got, month by month, as a record of the organization's store
// (ADR-0010). The work is measured in parts, each with the value it is worth excluding VAT: the whole project as one, or
// the contract by building, stairwell or phase, and each signed change order on its own, as the organization measures it
// (any trade: a part is only a name and a value). Each month says each part's completion at the month's end in percent.
//
// This is physical completion, as people on site judge it (plan §3.2): never cost progress, which is actual cost / EAC.
// What the work done is worth, the earned value, is each part's value times its completion. Set beside what is invoiced
// by the month's end, it says whether the project is invoiced behind its work (underfaktureret: money earned and not yet
// invoiced) or ahead of it (overfaktureret). What is invoiced stays the accounting system's, read live (ADR-0002), never
// kept here.
//
// It is kept as it changes, each save a version with who saved it and why; it isn't approved and frozen, as each month
// adds to it. The monthly close keeps what a month's figures were. Amounts are excluding VAT, to the øre, as decimal
// strings; the figures are worked out here, as the portal does on saving, never taken from the client.

export const STADE_FORMAT = 1;
/** Bumped if the figures are worked out differently, so a stored stade says which rules its figures came from. */
export const STADE_ENGINE = "omnie-stade-1";

export const STADE_LIMITS = {
  parts: 60,
  /** Twenty years of months. */
  months: 240,
  name: 200,
  /** What was measured and how: "Opgang 3 mangler fuger". */
  note: 2000,
} as const;

export interface StadePart {
  /** Its key in the stade, kept as it is renamed or moved. */
  readonly id: string;
  readonly name: string;
  /** What the part's work is worth, excl. VAT: its share of the contract, or a signed change order's revenue. */
  readonly value: string;
}

export interface StadeMonth {
  /** "YYYY-MM": the completion is at this month's end. */
  readonly month: string;
  /** Each part's completion in percent, 0–100, by the part's ID. A part the month doesn't name counts as 0: it hadn't
   * started, or wasn't a part yet. */
  readonly percents: Readonly<Record<string, string>>;
  readonly note: string;
}

export interface ProjectStade {
  readonly format: typeof STADE_FORMAT;
  readonly currency: Currency;
  readonly parts: readonly StadePart[];
  /** Oldest first, one per month at most. */
  readonly months: readonly StadeMonth[];
  readonly note: string;
}

export interface StadeMonthFigures {
  readonly month: string;
  /** What the work done is worth at the month's end: each part's value times its completion, to the øre. */
  readonly earned: Dec;
  /** The whole project's completion: earned / value × 100. Null where the parts are worth nothing (no share of
   * nothing). */
  readonly percent: Dec | null;
}

export interface StadeFigures {
  readonly engine: typeof STADE_ENGINE;
  /** Every part's value: what the work measured is worth when done. */
  readonly value: Dec;
  /** By month, oldest first, as `months`. */
  readonly months: readonly StadeMonthFigures[];
}

export type ReadStade =
  | { readonly ok: true; readonly stade: ProjectStade; readonly figures: StadeFigures }
  | { readonly ok: false; readonly problems: readonly CalculationProblem[] };

const VALUE = boundedDecimal(15, 2, false);
const PERCENT = boundedDecimal(3, 2, false);
const MONTH = /^(\d{4})-(\d{2})$/;

/** A month in the calendar, "YYYY-MM", from 2000 to 2099. */
export function isMonth(v: string): boolean {
  const m = MONTH.exec(v);
  if (!m) return false;
  const [y, mo] = [Number(m[1]), Number(m[2])];
  return y >= 2000 && y <= 2099 && mo >= 1 && mo <= 12;
}

/** Reads a stade from a record's body (parsed JSON). Any `figures` it carries are ignored: they are worked out again. */
export function readStade(body: unknown): ReadStade {
  const r = new Reader();
  if (!isObject(body)) return { ok: false, problems: [{ path: "", problem: "unknown" }] };
  r.only(body, ["format", "currency", "parts", "months", "note", "figures"], "");
  if (body.format !== STADE_FORMAT) r.fail("format", body.format === undefined ? "missing" : "unknown");
  const currency = body.currency;
  if (typeof currency !== "string" || !Object.hasOwn(CURRENCIES, currency)) r.fail("currency", "unknown");
  const note = r.text(body, "note", "", STADE_LIMITS.note, true, true);

  const parts: StadePart[] = [];
  const ids = new Set<string>();
  const rawParts = r.list(body, "parts", "", STADE_LIMITS.parts);
  // A stade measures something: at least the whole project as one part.
  if (Array.isArray(body.parts) && body.parts.length === 0) r.fail("parts", "missing");
  for (const [i, raw] of rawParts.entries()) {
    const path = `parts.${i}.`;
    if (!isObject(raw)) {
      r.fail(path.slice(0, -1), "unknown");
      continue;
    }
    r.only(raw, ["id", "name", "value"], path);
    const id = r.id(raw, "id", path, ids);
    const name = r.text(raw, "name", path, STADE_LIMITS.name);
    const value = r.decimal(raw, "value", path, VALUE);
    parts.push({ id, name, value });
  }

  const months: StadeMonth[] = [];
  let before = "";
  for (const [i, raw] of r.list(body, "months", "", STADE_LIMITS.months).entries()) {
    const path = `months.${i}.`;
    if (!isObject(raw)) {
      r.fail(path.slice(0, -1), "unknown");
      continue;
    }
    r.only(raw, ["month", "percents", "note"], path);
    const month = raw.month;
    if (typeof month !== "string" || !isMonth(month)) {
      r.fail(`${path}month`, month === undefined ? "missing" : "out-of-range");
    } else {
      // One per month, oldest first: so a month's figures are one answer, and the months read as they came.
      if (month === before) r.fail(`${path}month`, "duplicate");
      else if (month < before) r.fail(`${path}month`, "out-of-range");
      before = month;
    }
    const percents: Record<string, string> = {};
    const given = raw.percents;
    if (!isObject(given)) r.fail(`${path}percents`, given === undefined ? "missing" : "unknown");
    else {
      for (const key of Object.keys(given)) {
        if (!ids.has(key)) {
          r.fail(`${path}percents.${key}`, "unknown");
          continue;
        }
        percents[key] = r.decimal(given, key, `${path}percents.`, PERCENT, (d) => d.lte(100));
      }
    }
    months.push({
      month: typeof month === "string" ? month : "",
      percents,
      note: r.text(raw, "note", path, STADE_LIMITS.note, true, true),
    });
  }

  if (r.problems.length > 0) return { ok: false, problems: r.problems };
  const stade: ProjectStade = { format: STADE_FORMAT, currency: currency as Currency, parts, months, note };
  return { ok: true, stade, figures: stadeFigures(stade) };
}

/** An amount to the øre, rounded half up. */
const toOre = (d: Dec): Dec => d.toDecimalPlaces(2, Dec.ROUND_HALF_UP);

/** What `percent` % of a part worth `value` is worth, to the øre. */
export function earnedOf(value: string, percent: string): Dec {
  return toOre(new Dec(value).times(percent).dividedBy(100));
}

/** One month's figures, for the parts as they are. */
export function monthFigures(parts: readonly StadePart[], month: StadeMonth): StadeMonthFigures {
  let earned = new Dec(0);
  let value = new Dec(0);
  for (const p of parts) {
    value = value.plus(p.value);
    const percent = month.percents[p.id];
    if (percent !== undefined) earned = earned.plus(earnedOf(p.value, percent));
  }
  return {
    month: month.month,
    earned,
    percent: value.isZero() ? null : earned.times(100).dividedBy(value).toDecimalPlaces(2, Dec.ROUND_HALF_UP),
  };
}

/** The figures of a stade that `readStade` accepted. */
export function stadeFigures(s: ProjectStade): StadeFigures {
  const value = s.parts.reduce((a, p) => a.plus(p.value), new Dec(0));
  return { engine: STADE_ENGINE, value, months: s.months.map((m) => monthFigures(s.parts, m)) };
}

export interface StoredStadeFigures {
  readonly engine: typeof STADE_ENGINE;
  readonly value: string;
  readonly months: readonly { readonly month: string; readonly earned: string; readonly percent: string | null }[];
}

const text = (d: Dec): string => {
  const r = d.toDecimalPlaces(12, Dec.ROUND_HALF_UP);
  return r.isZero() ? "0" : r.toFixed();
};

export function storedStadeFigures(f: StadeFigures): StoredStadeFigures {
  return {
    engine: f.engine,
    value: text(f.value),
    months: f.months.map((m) => ({ month: m.month, earned: text(m.earned), percent: m.percent === null ? null : text(m.percent) })),
  };
}

// ── Checked against the organization's other records ──────────────────────────────────────────────────────────────────

export type StadeProblem =
  /** The project has a stade already: one is the project's, so there is one answer to how far it has got. */
  "stade-exists";

/** The StadeProblems no other kind's rules have, to tell one from what isn't (an answer read over the network). */
export const STADE_PROBLEMS: readonly StadeProblem[] = ["stade-exists"];

/** Why a stade can't be kept for its project, or null where it can: the project must have no other (`others`: its stades'
 * IDs, this one among them where it is saved, `id`). The portal checks this on every create and save, the demo too. */
export function stadeProblem(id: string | null, others: readonly string[]): StadeProblem | null {
  return others.some((other) => other !== id) ? "stade-exists" : null;
}

// ── Where the money is: earned beside invoiced ────────────────────────────────────────────────────────────────────────

export interface Billing {
  /** Invoiced less earned: above 0 the project is invoiced ahead of its work (overfaktureret), below 0 behind it
   * (underfaktureret: work done and not yet invoiced). */
  readonly difference: Dec;
  readonly state: "over" | "under" | "even";
}

/** Earned beside what is invoiced by the same month's end, both excl. VAT. */
export function billing(earned: Dec, invoiced: Dec): Billing {
  const difference = invoiced.minus(earned);
  return { difference, state: difference.isZero() ? "even" : difference.isNegative() ? "under" : "over" };
}

/** The month after `month` ("2026-12" → "2027-01"). */
export function nextMonth(month: string): string {
  const [y, m] = month.split("-").map(Number) as [number, number];
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`;
}
