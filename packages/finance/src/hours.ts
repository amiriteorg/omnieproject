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
export type ReadHoursApproval = { readonly ok: true; readonly approval: HoursApproval } | Refused;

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

  // In the month: a day of another is out of range.
  const days = readDays(r, body, 31, (day) => typeof month !== "string" || day.startsWith(`${month}-`));

  if (r.problems.length > 0) return { ok: false, problems: r.problems };
  const timesheet: Timesheet = { format: HOURS_FORMAT, person: who, name, month: month as string, days, note };
  return { ok: true, timesheet, figures: timesheetFigures(timesheet) };
}

/** The days of a timesheet or an approval, each with its lines: inside what `inside` allows, a day once, oldest first, and
 * no day over 24 hours. */
function readDays(r: Reader, body: Json, max: number, inside: (day: string) => boolean): TimesheetDay[] {
  const days: TimesheetDay[] = [];
  let before = "";
  for (const [i, raw] of r.list(body, "days", "", max).entries()) {
    const path = `days.${i}.`;
    if (!isObject(raw)) {
      r.fail(path.slice(0, -1), "unknown");
      continue;
    }
    r.only(raw, ["date", "lines"], path);
    const day = date(r, raw, "date", path);
    if (day !== "") {
      // Inside what is read, a day once, oldest first.
      if (!inside(day)) r.fail(`${path}date`, "out-of-range");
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
  return days;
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
  | "future-day"
  /** An approval is kept as it was made: it is never changed. */
  | "approval-kept"
  /** The period meets one already approved for the person. */
  | "approval-overlaps"
  /** An approval's copy isn't what the person's timesheets hold for its days. */
  | "approval-differs"
  /** The period isn't over: hours are approved once its last day has passed. */
  | "period-open"
  /** A timesheet would change a day inside a period approved. */
  | "period-approved";

/** The HoursProblems no other kind's rules have, to tell one from what isn't (an answer read over the network). */
export const HOURS_PROBLEMS: readonly HoursProblem[] = [
  "crew-exists",
  "timesheet-exists",
  "rates-exist",
  "not-on-crew",
  "future-day",
  "approval-kept",
  "approval-overlaps",
  "approval-differs",
  "period-open",
  "period-approved",
];

/** One of a kind where one is the answer (a project's crew, the organization's rates): `others` are the kind's IDs for
 * it, this one among them where it is saved (`id`). */
export function oneOf(id: string | null, others: readonly string[], problem: "crew-exists" | "rates-exist"): HoursProblem | null {
  return others.some((other) => other !== id) ? problem : null;
}

/** Why a timesheet can't be kept, or null where it can. `others`: the person's timesheets for the month (this one among
 * them where it is saved); `onProject`: whether the person is on a project on a day, by its crew or the crew plan; `today`:
 * the organization's date; `kept`: the timesheet as it was before this save. A line already in it stands, so a plan or a
 * crew changed since never stops a person from keeping the rest of their month. */
export function timesheetProblem(
  id: string | null,
  sheet: Timesheet,
  others: readonly string[],
  onProject: (project: string, day: string) => boolean,
  today: string,
  kept: Timesheet | null = null,
): HoursProblem | null {
  if (others.some((other) => other !== id)) return "timesheet-exists";
  for (const day of sheet.days) {
    if (day.lines.length > 0 && day.date > today) return "future-day";
    for (const line of day.lines) {
      const stood = kept?.days.some((d) => d.date === day.date && d.lines.some((l) => l.project === line.project));
      if (!stood && !onProject(line.project, day.date)) return "not-on-crew";
    }
  }
  return null;
}

// ── Hours approved by a period ────────────────────────────────────────────────────────────────────────────────────────
//
// Where the organization approves hours by a period other than the month (a week, two, a month from the 16th: its
// settings, docs/plans/org-settings.md), approving a person's period makes an approval: the period and a copy of every
// day of theirs in it with hours. It is kept as it is made and never changed, so what was approved, and by whom, stays.
// The timesheets stay by month; a day inside a period approved can't change in them after.

/** The longest period an approval covers: a year and a day, the most twelve months can be. */
export const APPROVAL_DAYS = 366;

export interface HoursApproval {
  readonly format: typeof HOURS_FORMAT;
  /** Whose hours: their portal user ID, the record's subject. */
  readonly person: string;
  readonly name: string;
  /** The period's first day and its last. */
  readonly from: string;
  readonly to: string;
  /** The days in it with hours, as the timesheets held them: oldest first, a day once. */
  readonly days: readonly TimesheetDay[];
  readonly note: string;
}

const dayNumber = (d: string) => Date.UTC(Number(d.slice(0, 4)), Number(d.slice(5, 7)) - 1, Number(d.slice(8, 10))) / 86_400_000;

export function readHoursApproval(body: unknown): ReadHoursApproval {
  const r = new Reader();
  if (!isObject(body)) return { ok: false, problems: [{ path: "", problem: "unknown" }] };
  r.only(body, ["format", "person", "name", "from", "to", "days", "note"], "");
  if (body.format !== HOURS_FORMAT) r.fail("format", body.format === undefined ? "missing" : "unknown");
  const who = person(r, body, "person", "");
  const name = said(r, body, "name", "", HOURS_LIMITS.name);
  const from = date(r, body, "from", "");
  const to = date(r, body, "to", "");
  if (from !== "" && to !== "" && (to < from || dayNumber(to) - dayNumber(from) >= APPROVAL_DAYS)) r.fail("to", "out-of-range");
  const note = r.text(body, "note", "", HOURS_LIMITS.note, true, true);
  // In the period, and only days with hours: a day without any is no part of what was looked over.
  const days = readDays(r, body, APPROVAL_DAYS, (day) => from === "" || to === "" || (from <= day && day <= to));
  for (const [i, day] of days.entries()) if (day.lines.length === 0) r.fail(`days.${i}.lines`, "missing");
  if (r.problems.length > 0) return { ok: false, problems: r.problems };
  return { ok: true, approval: { format: HOURS_FORMAT, person: who, name, from, to, days, note } };
}

/** Two days' lines are the same: each line's project, hours (7.5 is 7.50) and note, in the order kept. */
function sameLines(a: readonly TimesheetLine[], b: readonly TimesheetLine[]): boolean {
  return (
    a.length === b.length &&
    a.every((line, i) => {
      const other = b[i];
      return other !== undefined && line.project === other.project && new Dec(line.hours).eq(other.hours) && line.note === other.note;
    })
  );
}

/** Whether `days` hold what `held` holds on every day from `from` to `to` (a day without lines is as no day). */
function holds(days: readonly TimesheetDay[], held: readonly TimesheetDay[], from: string, to: string): boolean {
  const lines = (list: readonly TimesheetDay[], date: string) => list.find((d) => d.date === date)?.lines ?? [];
  const dates = new Set([...days, ...held].map((d) => d.date).filter((d) => from <= d && d <= to));
  return [...dates].every((date) => sameLines(lines(days, date), lines(held, date)));
}

/** Why an approval can't be kept, or null where it can. `id`: the approval where it is saved again, which is never
 * allowed; `others`: the periods of the person's other approvals; `sheets`: the person's timesheets for the months the
 * period meets; `today`: the organization's date. */
export function approvalProblem(
  id: string | null,
  approval: HoursApproval,
  others: readonly { readonly from: string; readonly to: string }[],
  sheets: readonly Timesheet[],
  today: string,
): HoursProblem | null {
  if (id !== null) return "approval-kept";
  if (approval.to >= today) return "period-open";
  if (others.some((o) => o.from <= approval.to && approval.from <= o.to)) return "approval-overlaps";
  const held = sheets.filter((s) => s.person === approval.person).flatMap((s) => s.days);
  return holds(approval.days, held, approval.from, approval.to) ? null : "approval-differs";
}

/** Why a timesheet can't be kept as it would change a day inside a period approved for its person, or null. `approvals`:
 * the person's. */
export function approvedDayProblem(sheet: Timesheet, approvals: readonly HoursApproval[]): HoursProblem | null {
  const first = `${sheet.month}-01`;
  const last = `${sheet.month}-31`;
  for (const a of approvals) {
    if (a.person !== sheet.person || a.to < first || a.from > last) continue;
    // Only the month's part of the period: the rest is in the person's other timesheets.
    const from = a.from > first ? a.from : first;
    const to = a.to < last ? a.to : last;
    if (!holds(sheet.days, a.days, from, to)) return "period-approved";
  }
  return null;
}
