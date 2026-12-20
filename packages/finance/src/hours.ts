import { boundedDecimal, type CalculationProblem, isObject, type Json, Reader } from "./calculation.ts";
import { Dec } from "./decimal.ts";
import { CURRENCIES, type Currency } from "./money.ts";
import { isMonth } from "./stade.ts";

// Hours (module 7, docs/plans/m7-hours.md), as three kinds of record in the organization's store (ADR-0010):
//
// - a project's crew: who is on it, from which day to which;
// - a person's timesheet for a month: their hours each day, line by line on the projects they were on;
// - the organization's rates: what an hour of each person's costs, from a date.
//
// A fitter registers their own hours and reaches nothing else; who runs the project sees the hours on it, and their cost
// at each person's rate. Hours are decimals to the quarter hour; a day's lines add to at most 24. No location is asked
// for or kept, and nothing here scores or ranks anyone (compliance plan §3).

export const HOURS_FORMAT = 1;

export const HOURS_LIMITS = {
  /** People on one project's crew. */
  crew: 300,
  /** Lines on one day: a day split over a few projects, never a log of the minutes. */
  lines: 12,
  /** People's rates, each change from a date its own entry. */
  rates: 2000,
  name: 200,
  project: 40,
  note: 500,
} as const;

/** A portal user ID: what the portal makes them as, and what the web build's storage accepts (web/layout.ts). */
const PERSON = /^[A-Za-z0-9_-]{1,64}$/;
const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
/** Hours on a line: above 0, at most 24, to the quarter hour. */
const HOURS = boundedDecimal(2, 2, false);
/** An hour's cost, to the øre. */
const RATE = boundedDecimal(7, 2, false);

/** A day in the calendar, "YYYY-MM-DD", from 2000 to 2099. */
export function isDate(v: string): boolean {
  const m = DATE.exec(v);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (y < 2000 || y > 2099 || mo < 1 || mo > 12 || d < 1) return false;
  return d <= new Date(Date.UTC(y, mo, 0)).getUTCDate();
}

const quarter = (d: Dec): boolean => d.times(4).isInteger();

function person(r: Reader, o: Json, key: string, path: string): string {
  const v = o[key];
  if (typeof v !== "string" || !PERSON.test(v)) {
    r.fail(`${path}${key}`, v === undefined ? "missing" : "not-text");
    return "";
  }
  return v;
}

function date(r: Reader, o: Json, key: string, path: string): string {
  const v = o[key];
  if (typeof v !== "string" || !isDate(v)) {
    r.fail(`${path}${key}`, v === undefined ? "missing" : "out-of-range");
    return "";
  }
  return v;
}

/** Text that must say something: a name, a project's number. */
function said(r: Reader, o: Json, key: string, path: string, max: number): string {
  const v = r.text(o, key, path, max);
  if (v === "" && typeof o[key] === "string") r.fail(`${path}${key}`, "missing");
  return v;
}

type Refused = { readonly ok: false; readonly problems: readonly CalculationProblem[] };
export type ReadCrew = { readonly ok: true; readonly crew: ProjectCrew } | Refused;
export type ReadTimesheet = { readonly ok: true; readonly timesheet: Timesheet; readonly figures: TimesheetFigures } | Refused;
export type ReadRates = { readonly ok: true; readonly rates: HourRates } | Refused;

// ── A project's crew ──────────────────────────────────────────────────────────────────────────────────────────────────

export interface CrewMember {
  /** The person's portal user ID: who signs in to register hours. */
  readonly user: string;
  /** Their name as it was when they were put on the project, for the people who read the crew. */
  readonly name: string;
  /** The first day they are on the project, and the last; an open end while they are on it. */
  readonly from: string;
  readonly to: string | null;
}

export interface ProjectCrew {
  readonly format: typeof HOURS_FORMAT;
  /** The project's name as the people on it know it: all of the project a fitter is shown. */
  readonly projectName: string;
  readonly people: readonly CrewMember[];
  readonly note: string;
}

export function readCrew(body: unknown): ReadCrew {
  const r = new Reader();
  if (!isObject(body)) return { ok: false, problems: [{ path: "", problem: "unknown" }] };
  r.only(body, ["format", "projectName", "people", "note"], "");
  if (body.format !== HOURS_FORMAT) r.fail("format", body.format === undefined ? "missing" : "unknown");
  const projectName = r.text(body, "projectName", "", HOURS_LIMITS.name);
  const note = r.text(body, "note", "", HOURS_LIMITS.note, true, true);
  const people: CrewMember[] = [];
  const seen = new Set<string>();
  for (const [i, raw] of r.list(body, "people", "", HOURS_LIMITS.crew).entries()) {
    const path = `people.${i}.`;
    if (!isObject(raw)) {
      r.fail(path.slice(0, -1), "unknown");
      continue;
    }
    r.only(raw, ["user", "name", "from", "to"], path);
    const user = person(r, raw, "user", path);
    // Once: a person's days on a project are one span, so their hours are checked against one answer.
    if (user !== "" && seen.has(user)) r.fail(`${path}user`, "duplicate");
    seen.add(user);
    const name = said(r, raw, "name", path, HOURS_LIMITS.name);
    const from = date(r, raw, "from", path);
    let to: string | null = null;
    if (raw.to !== null && raw.to !== undefined) {
      to = date(r, raw, "to", path);
      if (to !== "" && from !== "" && to < from) r.fail(`${path}to`, "out-of-range");
    }
    people.push({ user, name, from, to });
  }
  if (r.problems.length > 0) return { ok: false, problems: r.problems };
  return { ok: true, crew: { format: HOURS_FORMAT, projectName, people, note } };
}

/** Whether `user` is on the crew on `day`. */
export function onCrew(crew: ProjectCrew, user: string, day: string): boolean {
  return crew.people.some((p) => p.user === user && p.from <= day && (p.to === null || day <= p.to));
}

// ── A person's timesheet for a month ──────────────────────────────────────────────────────────────────────────────────

export interface TimesheetLine {
  /** The project's number, as its records have it. */
  readonly project: string;
  /** Hours, to the quarter hour. */
  readonly hours: string;
  readonly note: string;
}

export interface TimesheetDay {
  /** "YYYY-MM-DD", in the timesheet's month. */
  readonly date: string;
  readonly lines: readonly TimesheetLine[];
}

export interface Timesheet {
  readonly format: typeof HOURS_FORMAT;
  /** Whose hours: their portal user ID, the record's subject. */
  readonly person: string;
  /** Their name, for the people who read it. */
  readonly name: string;
  /** "YYYY-MM". */
  readonly month: string;
  /** Oldest first, a day once. */
  readonly days: readonly TimesheetDay[];
  readonly note: string;
}

export interface TimesheetFigures {
  readonly total: Dec;
  /** By project, in the order they first appear. */
  readonly projects: readonly { readonly project: string; readonly hours: Dec }[];
  /** By day, as `days`. */
  readonly days: readonly { readonly date: string; readonly hours: Dec }[];
}

export function readTimesheet(body: unknown): ReadTimesheet {
  const r = new Reader();
  if (!isObject(body)) return { ok: false, problems: [{ path: "", problem: "unknown" }] };
  r.only(body, ["format", "person", "name", "month", "days", "note", "figures"], "");
  if (body.format !== HOURS_FORMAT) r.fail("format", body.format === undefined ? "missing" : "unknown");
  const who = person(r, body, "person", "");
  const name = said(r, body, "name", "", HOURS_LIMITS.name);
  const month = body.month;
  if (typeof month !== "string" || !isMonth(month)) r.fail("month", month === undefined ? "missing" : "out-of-range");
  const note = r.text(body, "note", "", HOURS_LIMITS.note, true, true);

  const days: TimesheetDay[] = [];
  let before = "";
  for (const [i, raw] of r.list(body, "days", "", 31).entries()) {
    const path = `days.${i}.`;
    if (!isObject(raw)) {
      r.fail(path.slice(0, -1), "unknown");
      continue;
    }
    r.only(raw, ["date", "lines"], path);
    const day = date(r, raw, "date", path);
    if (day !== "") {
      // In the month, a day once, oldest first.
      if (typeof month === "string" && !day.startsWith(`${month}-`)) r.fail(`${path}date`, "out-of-range");
      else if (day === before) r.fail(`${path}date`, "duplicate");
      else if (day < before) r.fail(`${path}date`, "out-of-range");
      before = day;
    }
    const lines: TimesheetLine[] = [];
    let total = new Dec(0);
    for (const [j, rawLine] of r.list(raw, "lines", path, HOURS_LIMITS.lines).entries()) {
      const at = `${path}lines.${j}.`;
      if (!isObject(rawLine)) {
        r.fail(at.slice(0, -1), "unknown");
        continue;
      }
      r.only(rawLine, ["project", "hours", "note"], at);
      const project = said(r, rawLine, "project", at, HOURS_LIMITS.project);
      const hours = r.decimal(rawLine, "hours", at, HOURS, (d) => d.gt(0) && d.lte(24) && quarter(d));
      total = total.plus(hours);
      lines.push({ project, hours, note: r.text(rawLine, "note", at, HOURS_LIMITS.note, true) });
    }
    // A day has 24 hours.
    if (total.gt(24)) r.fail(`${path}lines`, "out-of-range");
    days.push({ date: day, lines });
  }

  if (r.problems.length > 0) return { ok: false, problems: r.problems };
  const timesheet: Timesheet = { format: HOURS_FORMAT, person: who, name, month: month as string, days, note };
  return { ok: true, timesheet, figures: timesheetFigures(timesheet) };
}

export function timesheetFigures(t: Timesheet): TimesheetFigures {
  const byProject = new Map<string, Dec>();
  const days = t.days.map((d) => {
    let hours = new Dec(0);
    for (const line of d.lines) {
      hours = hours.plus(line.hours);
      byProject.set(line.project, (byProject.get(line.project) ?? new Dec(0)).plus(line.hours));
    }
    return { date: d.date, hours };
  });
  const total = days.reduce((a, d) => a.plus(d.hours), new Dec(0));
  return { total, projects: [...byProject].map(([project, hours]) => ({ project, hours })), days };
}

export interface StoredTimesheetFigures {
  readonly total: string;
  readonly projects: readonly { readonly project: string; readonly hours: string }[];
}

export function storedTimesheetFigures(f: TimesheetFigures): StoredTimesheetFigures {
  return { total: f.total.toFixed(), projects: f.projects.map((p) => ({ project: p.project, hours: p.hours.toFixed() })) };
}

// ── What an hour costs ────────────────────────────────────────────────────────────────────────────────────────────────

export interface PersonRate {
  readonly user: string;
  readonly name: string;
  /** What an hour of theirs costs the organization, excl. VAT, from `from` until their next rate. */
  readonly rate: string;
  readonly from: string;
}

export interface HourRates {
  readonly format: typeof HOURS_FORMAT;
  readonly currency: Currency;
  readonly people: readonly PersonRate[];
}

export function readRates(body: unknown): ReadRates {
  const r = new Reader();
  if (!isObject(body)) return { ok: false, problems: [{ path: "", problem: "unknown" }] };
  r.only(body, ["format", "currency", "people"], "");
  if (body.format !== HOURS_FORMAT) r.fail("format", body.format === undefined ? "missing" : "unknown");
  const currency = body.currency;
  if (typeof currency !== "string" || !Object.hasOwn(CURRENCIES, currency)) r.fail("currency", "unknown");
  const people: PersonRate[] = [];
  const seen = new Set<string>();
  for (const [i, raw] of r.list(body, "people", "", HOURS_LIMITS.rates).entries()) {
    const path = `people.${i}.`;
    if (!isObject(raw)) {
      r.fail(path.slice(0, -1), "unknown");
      continue;
    }
    r.only(raw, ["user", "name", "rate", "from"], path);
    const user = person(r, raw, "user", path);
    const name = said(r, raw, "name", path, HOURS_LIMITS.name);
    const rate = r.decimal(raw, "rate", path, RATE);
    const from = date(r, raw, "from", path);
    // A person's rate from a day is one answer.
    const key = `${user} ${from}`;
    if (user !== "" && from !== "" && seen.has(key)) r.fail(`${path}from`, "duplicate");
    seen.add(key);
    people.push({ user, name, rate, from });
  }
  if (r.problems.length > 0) return { ok: false, problems: r.problems };
  return { ok: true, rates: { format: HOURS_FORMAT, currency: currency as Currency, people } };
}

/** What an hour of `user`'s costs on `day`: their rate from the latest date on or before it, or null where none is. */
export function rateOn(rates: HourRates, user: string, day: string): Dec | null {
  let found: PersonRate | null = null;
  for (const p of rates.people) {
    if (p.user === user && p.from <= day && (found === null || p.from > found.from)) found = p;
  }
  return found ? new Dec(found.rate) : null;
}

export interface ProjectHours {
  readonly project: string;
  readonly hours: Dec;
  /** The hours at each person's rate on each day, to the øre. */
  readonly cost: Dec;
  /** Hours with no rate for their person and day: not in `cost`, and said. */
  readonly unpriced: Dec;
}

/** Timesheets' hours and their cost, by project, in the order the projects first appear. */
export function hoursByProject(sheets: readonly Timesheet[], rates: HourRates | null): ProjectHours[] {
  const out = new Map<string, { hours: Dec; cost: Dec; unpriced: Dec }>();
  for (const sheet of sheets) {
    for (const day of sheet.days) {
      for (const line of day.lines) {
        const at = out.get(line.project) ?? { hours: new Dec(0), cost: new Dec(0), unpriced: new Dec(0) };
        const rate = rates ? rateOn(rates, sheet.person, day.date) : null;
        at.hours = at.hours.plus(line.hours);
        if (rate === null) at.unpriced = at.unpriced.plus(line.hours);
        else at.cost = at.cost.plus(rate.times(line.hours).toDecimalPlaces(2, Dec.ROUND_HALF_UP));
        out.set(line.project, at);
      }
    }
  }
  return [...out].map(([project, f]) => ({ project, ...f }));
}

// ── Checked against the organization's other records ──────────────────────────────────────────────────────────────────

export type HoursProblem =
  /** The project has a crew already: one list of who is on it. */
  | "crew-exists"
  /** The person has a timesheet for the month already. */
  | "timesheet-exists"
  /** The organization has its rates already: one list. */
  | "rates-exist"
  /** A line is on a project whose crew doesn't name the person on that day. */
  | "not-on-crew"
  /** A day after today: hours are registered as they are worked. */
  | "future-day";

/** The HoursProblems no other kind's rules have, to tell one from what isn't (an answer read over the network). */
export const HOURS_PROBLEMS: readonly HoursProblem[] = ["crew-exists", "timesheet-exists", "rates-exist", "not-on-crew", "future-day"];

/** One of a kind where one is the answer (a project's crew, the organization's rates): `others` are the kind's IDs for
 * it, this one among them where it is saved (`id`). */
export function oneOf(id: string | null, others: readonly string[], problem: "crew-exists" | "rates-exist"): HoursProblem | null {
  return others.some((other) => other !== id) ? problem : null;
}

/** Why a timesheet can't be kept, or null where it can. `others`: the person's timesheets for the month (this one among
 * them where it is saved); `crewOf`: a project's crew, or null where it has none; `today`: the organization's date. */
export function timesheetProblem(
  id: string | null,
  sheet: Timesheet,
  others: readonly string[],
  crewOf: (project: string) => ProjectCrew | null,
  today: string,
): HoursProblem | null {
  if (others.some((other) => other !== id)) return "timesheet-exists";
  for (const day of sheet.days) {
    if (day.lines.length > 0 && day.date > today) return "future-day";
    for (const line of day.lines) {
      const crew = crewOf(line.project);
      if (!crew || !onCrew(crew, sheet.person, day.date)) return "not-on-crew";
    }
  }
  return null;
}
