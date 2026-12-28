import { type CalculationProblem, isObject, Reader } from "./calculation.ts";
import { isDate } from "./hours.ts";

// The organization's settings (docs/plans/org-settings.md), one record of the organization's store (ADR-0010): how hours
// are approved, by a period the organization sets, and whose word counts where an instalment's payment is said by
// e-conomic and by a mark made by hand. The owner's decisions of 2026-12-21: approving "weekly, bi weekly or monthly but
// every[thing] should be modular/take custom values", and "Betalt" from "both but default e-conomic". Nothing here is a
// constant of the code: an organization without the record has the defaults, as before.

export const SETTINGS_FORMAT = 1;

export type PeriodUnit = "day" | "week" | "month";

/** How hours are approved: `every` of `unit` at a time, the first from `from`, each next one where the last ended. */
export interface HoursPeriod {
  readonly unit: PeriodUnit;
  readonly every: number;
  /** The day the first period starts, "YYYY-MM-DD": a Monday for weeks, the 1st to the 28th of a month for months. */
  readonly from: string;
}

/** Whose word counts where e-conomic and a mark made by hand disagree about an instalment's payment. */
export type PaidFrom = "economic" | "manual";

/** What the organization is on its own paper, its offers and change orders: each empty where it isn't given. */
export interface Company {
  /** The CVR number, its eight digits. */
  readonly cvr: string;
  readonly address: string;
  /** Postcode and town. */
  readonly city: string;
  readonly phone: string;
  readonly email: string;
}
export const COMPANY_FIELDS = ["cvr", "address", "city", "phone", "email"] as const satisfies readonly (keyof Company)[];
/** How long each may be. */
export const COMPANY_MAX: Readonly<Record<keyof Company, number>> = { cvr: 8, address: 120, city: 80, phone: 40, email: 120 };
export const NO_COMPANY: Company = { cvr: "", address: "", city: "", phone: "", email: "" };

export interface OrganizationSettings {
  readonly format: typeof SETTINGS_FORMAT;
  readonly hours: {
    readonly period: HoursPeriod;
    /** Days after a period ends by which it is to be approved; past them, it is said to be late. */
    readonly dueDays: number;
  };
  readonly paid: { readonly from: PaidFrom };
  /** Left out where nothing of it is given, as it was before there was any. */
  readonly company?: Company;
}

/** How many of a unit a period may be. */
export const PERIOD_EVERY: Readonly<Record<PeriodUnit, number>> = { day: 62, week: 8, month: 12 };
export const DUE_DAYS_MAX = 60;

/** An organization's settings where it has none: monthly from the 1st, due by the 5th of the next month, as hours were
 * approved before, and "Betalt" e-conomic's first. */
export const DEFAULT_SETTINGS: OrganizationSettings = {
  format: SETTINGS_FORMAT,
  hours: { period: { unit: "month", every: 1, from: "2026-01-01" }, dueDays: 5 },
  paid: { from: "economic" },
};

/** A rule the settings keep against the organization's other records: they are its one. */
export type SettingsProblem = "settings-exist";
export const SETTINGS_PROBLEMS: readonly SettingsProblem[] = ["settings-exist"];

/** Why settings can't be kept: the organization has its settings already (`others`, the kind's IDs; `id`, the one saved,
 * null for a new one). */
export const settingsProblem = (id: string | null, others: readonly string[]): SettingsProblem | null =>
  others.some((other) => other !== id) ? "settings-exist" : null;

type Refused = { readonly ok: false; readonly problems: readonly CalculationProblem[] };
export type ReadSettings = { readonly ok: true; readonly settings: OrganizationSettings } | Refused;

const UNITS: readonly PeriodUnit[] = ["day", "week", "month"];
const PAID: readonly PaidFrom[] = ["economic", "manual"];

/** Reads the settings from a record's body (parsed JSON). */
export function readSettings(body: unknown): ReadSettings {
  const r = new Reader();
  if (!isObject(body)) return { ok: false, problems: [{ path: "", problem: "unknown" }] };
  r.only(body, ["format", "hours", "paid", "company"], "");
  if (body.format !== SETTINGS_FORMAT) r.fail("format", body.format === undefined ? "missing" : "unknown");

  const hours = body.hours;
  let period: HoursPeriod | null = null;
  let dueDays = 0;
  if (!isObject(hours)) r.fail("hours", hours === undefined ? "missing" : "unknown");
  else {
    r.only(hours, ["period", "dueDays"], "hours.");
    const raw = hours.period;
    if (!isObject(raw)) r.fail("hours.period", raw === undefined ? "missing" : "unknown");
    else {
      r.only(raw, ["unit", "every", "from"], "hours.period.");
      const unit = raw.unit;
      if (typeof unit !== "string" || !UNITS.includes(unit as PeriodUnit))
        r.fail("hours.period.unit", unit === undefined ? "missing" : "unknown");
      const every = raw.every;
      const most = typeof unit === "string" && UNITS.includes(unit as PeriodUnit) ? PERIOD_EVERY[unit as PeriodUnit] : 1;
      if (!Number.isInteger(every) || (every as number) < 1 || (every as number) > most) {
        r.fail("hours.period.every", every === undefined ? "missing" : "out-of-range");
      }
      const from = raw.from;
      if (typeof from !== "string" || !isDate(from)) r.fail("hours.period.from", from === undefined ? "missing" : "out-of-range");
      // A week starts on a Monday, and a month's day is one every month has.
      else if (unit === "week" && weekday(from) !== 1) r.fail("hours.period.from", "out-of-range");
      else if (unit === "month" && Number(from.slice(8)) > 28) r.fail("hours.period.from", "out-of-range");
      if (r.problems.length === 0) period = { unit: unit as PeriodUnit, every: every as number, from: from as string };
    }
    const due = hours.dueDays;
    if (!Number.isInteger(due) || (due as number) < 0 || (due as number) > DUE_DAYS_MAX) {
      r.fail("hours.dueDays", due === undefined ? "missing" : "out-of-range");
    } else dueDays = due as number;
  }

  const paid = body.paid;
  let paidFrom: PaidFrom = "economic";
  if (!isObject(paid)) r.fail("paid", paid === undefined ? "missing" : "unknown");
  else {
    r.only(paid, ["from"], "paid.");
    if (typeof paid.from !== "string" || !PAID.includes(paid.from as PaidFrom))
      r.fail("paid.from", paid.from === undefined ? "missing" : "unknown");
    else paidFrom = paid.from as PaidFrom;
  }

  const company = readCompany(r, body.company);

  if (r.problems.length > 0 || period === null) return { ok: false, problems: r.problems };
  return {
    ok: true,
    settings: { format: SETTINGS_FORMAT, hours: { period, dueDays }, paid: { from: paidFrom }, ...(company ? { company } : {}) },
  };
}

function readCompany(r: Reader, raw: unknown): Company | null {
  if (raw === undefined) return null;
  if (!isObject(raw)) {
    r.fail("company", "unknown");
    return null;
  }
  r.only(raw, COMPANY_FIELDS, "company.");
  const company = { ...NO_COMPANY };
  for (const key of COMPANY_FIELDS) company[key] = r.text(raw, key, "company.", COMPANY_MAX[key], true);
  if (company.cvr !== "" && !/^\d{8}$/.test(company.cvr)) r.fail("company.cvr", "out-of-range");
  return COMPANY_FIELDS.some((key) => company[key] !== "") ? company : null;
}

// ── Days ──────────────────────────────────────────────────────────────────────────────────────────────────────────────

const DAY_MS = 86_400_000;
const ms = (day: string): number => Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8, 10)));
const iso = (at: number): string => new Date(at).toISOString().slice(0, 10);

/** `day` moved by `days`, either way. */
export function addDays(day: string, days: number): string {
  return iso(ms(day) + days * DAY_MS);
}

/** Days from `a` to `b`: positive where `b` is later. */
export function daysBetween(a: string, b: string): number {
  return Math.round((ms(b) - ms(a)) / DAY_MS);
}

/** 1 for Monday to 7 for Sunday. */
function weekday(day: string): number {
  const d = new Date(ms(day)).getUTCDay();
  return d === 0 ? 7 : d;
}

/** The `dom`th of the month `index` months from year 0's January (clamped to the month's last day, which never happens
 * for a `from` of the 1st to the 28th). */
function monthDay(index: number, dom: number): string {
  const y = Math.floor(index / 12);
  const m = index - y * 12;
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return iso(Date.UTC(y, m, Math.min(dom, last)));
}

// ── Periods ───────────────────────────────────────────────────────────────────────────────────────────────────────────

/** A period of approval: its first and last day, both in it. */
export interface Period {
  readonly from: string;
  readonly to: string;
}

/** The period `day` falls in. Periods run both ways from the setting's `from`, so a day before it has one too. */
export function periodOf(p: HoursPeriod, day: string): Period {
  if (p.unit === "month") {
    const dom = Number(p.from.slice(8));
    const index = (d: string) => Number(d.slice(0, 4)) * 12 + Number(d.slice(5, 7)) - 1;
    // A day before the period's day of the month belongs to the month before's.
    const at = index(day) - (Number(day.slice(8)) < dom ? 1 : 0);
    const k = Math.floor((at - index(p.from)) / p.every);
    const start = index(p.from) + k * p.every;
    return { from: monthDay(start, dom), to: addDays(monthDay(start + p.every, dom), -1) };
  }
  const length = p.unit === "week" ? p.every * 7 : p.every;
  const k = Math.floor(daysBetween(p.from, day) / length);
  const from = addDays(p.from, k * length);
  return { from, to: addDays(from, length - 1) };
}

/** The period after `period`. */
export const nextPeriod = (p: HoursPeriod, period: Period): Period => periodOf(p, addDays(period.to, 1));
/** The period before `period`. */
export const previousPeriod = (p: HoursPeriod, period: Period): Period => periodOf(p, addDays(period.from, -1));

/** `count` periods from the one `day` is in, oldest first: what a choice will look like before it is saved. */
export function periodsFrom(p: HoursPeriod, day: string, count: number): Period[] {
  const out: Period[] = [periodOf(p, day)];
  while (out.length < count) out.push(nextPeriod(p, out[out.length - 1] as Period));
  return out;
}

/** Whether every period is a calendar month: then a person's month is approved as their timesheet, as before. */
export function isCalendarMonths(p: HoursPeriod): boolean {
  return p.unit === "month" && p.every === 1 && p.from.endsWith("-01");
}

/** The day by which `period` is to be approved: its last day and `dueDays` more. */
export const dueBy = (period: Period, dueDays: number): string => addDays(period.to, dueDays);

/** The days of `period`, in order. */
export function daysOf(period: Period): string[] {
  const out: string[] = [];
  for (let d = period.from; d <= period.to; d = addDays(d, 1)) out.push(d);
  return out;
}
