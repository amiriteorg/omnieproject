import {
  daysOf,
  dueBy,
  type HoursApproval,
  type HoursPeriod,
  type Period,
  periodOf,
  readCrew,
  readHoursApproval,
  type SharedCrewPlan,
} from "@omnie/finance";
import type { DesktopUi } from "@omnie/localization";
import type { ExportCell, ExportRow, Report } from "./export.ts";
import {
  addDays,
  addMonths,
  dayOf,
  dayQuarters,
  flaws,
  hoursOf,
  LONG_DAY,
  monthDays,
  onDay,
  quarters,
  type Sheet,
  sheetFrom,
  weekday,
} from "./my-hours.ts";
import type { AwayDays, Names, RecordHead, Records, RecordsFailure, StoredRecord, Work } from "./records.ts";

// Timer (module 7): the office's view of everyone's hours in a period, the one the organization approves them by (its
// settings: a calendar month unless it set another). Who is in it (each person with a timesheet for a month the period
// meets, and each on a project's crew then without one), what Omnie finds across them, and the period by project. Hours in
// quarters of an hour, as Mine timer counts them (my-hours.ts). Never a score or a ranking of people: the period is shown
// by name and the flaws are about the hours, each a question with its fix (compliance plan §3).
//
// A timesheet stays a person's month. Where the period is a calendar month, approving it approves their timesheet, as
// before; any other period is approved by an approval (`hours-approval`): the period and a copy of the person's days in it.

/** A project's crew as the office reads it (the `crew` record's body, with its project). */
export interface Crew {
  readonly project: string;
  readonly projectName: string;
  readonly people: readonly { readonly user: string; readonly name: string; readonly from: string; readonly to: string | null }[];
}

/** A timesheet as kept: its head, and the month as Mine timer reads it. */
export interface KeptSheet {
  readonly head: RecordHead;
  readonly sheet: Sheet;
}

/** A person's hours approved by a period, as kept. */
export interface KeptApproval {
  readonly head: RecordHead;
  readonly approval: HoursApproval;
}

/** One person's period: their timesheet where there is one (null where the crew names them but they have none yet). */
export interface PersonMonth {
  readonly person: string;
  readonly name: string;
  /** Their timesheet for the period's first month with one: in a calendar month, the month's. */
  readonly kept: KeptSheet | null;
  /** Their timesheets for each month the period meets, oldest first. */
  readonly sheets: readonly KeptSheet[];
  /** The period's hours, in quarters. */
  readonly total: number;
  /** Whether every day of the period is approved: in a timesheet approved, or in an approval of theirs. */
  readonly approved: boolean;
  /** How many of the period's days are: a week approved shows in a month (the audit of 2026-12-21 found it gone, its days
   * still locked). */
  readonly approvedDays: number;
}

/** A calendar month as a period. */
export const monthPeriod = (month: string): Period => ({ from: `${month}-01`, to: monthDays(month).at(-1) ?? `${month}-28` });

/** Whether a period is a calendar month: a person's is then approved as their timesheet (OMN01). */
export const isMonthPeriod = (p: Period): boolean => p.from.endsWith("-01") && p.to === monthPeriod(p.from.slice(0, 7)).to;

/** The months a period meets, oldest first. */
export function monthsOf(p: Period): string[] {
  const out: string[] = [];
  for (let m = p.from.slice(0, 7); m <= p.to.slice(0, 7); m = addMonths(m, 1)) out.push(m);
  return out;
}

const inPeriod = (p: Period, date: string) => p.from <= date && date <= p.to;

/** The projects a person is on, from the crews: Mine timer's `Work`, for the same rules. */
export function workOf(crews: readonly Crew[], person: string): Work[] {
  return crews.flatMap((c) =>
    c.people.filter((p) => p.user === person).map((p) => ({ project: c.project, projectName: c.projectName, from: p.from, to: p.to })),
  );
}

/** Days a person with a user is away. */
export interface UserAway extends AwayDays {
  readonly person: string;
}

/** The crew plan's weeks of those with a user, as crews: a week planned on a project is one they may register hours on. */
export function plannedCrews(plan: SharedCrewPlan): Crew[] {
  return plan.assignments.flatMap((a) => {
    const person = plan.people.find((p) => p.id === a.person);
    if (!person?.user) return [];
    const people = [{ user: person.user, name: person.name, from: a.from, to: addDays(a.from, a.weeks * 7 - 1) }];
    return [{ project: a.project, projectName: a.projectName, people }];
  });
}

export function userAway(plan: SharedCrewPlan): UserAway[] {
  return plan.away.flatMap((a) => {
    const user = plan.people.find((p) => p.id === a.person)?.user;
    return user ? [{ person: user, kind: a.kind, from: a.from, to: a.to }] : [];
  });
}

/** Whether `from`–`to` (to open where null) meets the period. */
const meets = (period: Period, from: string, to: string | null) => from <= period.to && (to === null || to >= period.from);

export type TeamRead =
  | { readonly state: "failed"; readonly failure: RecordsFailure }
  | {
      readonly state: "ready";
      readonly period: Period;
      readonly crews: readonly Crew[];
      /** The timesheets of the months the period meets. */
      readonly kept: readonly KeptSheet[];
      /** Other months' timesheets not yet approved, of any month: what may be late. */
      readonly drafts: readonly KeptSheet[];
      /** Everyone's hours approved by a period. */
      readonly approvals: readonly KeptApproval[];
      /** Days away of people with a user, from the crew plan: a weekday of theirs without hours isn't forgotten. */
      readonly away: readonly UserAway[];
      readonly names: Names;
      /** Records of the kinds that the page couldn't read: said, never guessed at. */
      readonly unreadable: number;
    };

/** Bodies already read, by record and version: a version's body never changes, so moving between months reads only what's
 * new. The head is always the list's, as approving changes it and not the body. */
const bodies = new Map<string, StoredRecord>();
async function body(records: Records, head: RecordHead) {
  const key = `${head.kind}:${head.id}@${head.version}`;
  const known = bodies.get(key);
  if (known) return { ok: true as const, value: known };
  const got = await records.get(head.kind, head.id);
  if (got.ok && got.value.head.version === head.version) bodies.set(key, got.value);
  return got;
}

/** Everyone's period: the crews, the timesheets of the months it meets, every other month's not yet approved, and the
 * approvals. A timesheet last changed before the period began can't have hours in it (no day is registered ahead), so
 * only those changed since, and those not approved, are read: a year's approved sheets aren't read for one period. A
 * record gone meanwhile is left out; anything else that fails fails the read. A portal without approvals has none. */
export async function readTeam(records: Records, period: Period): Promise<TeamRead> {
  const [crewList, sheetList, approvalList, planned] = await Promise.all([
    records.list("crew"),
    records.list("timesheet"),
    records.list("hours-approval"),
    records.crewPlan(),
  ]);
  if (!crewList.ok) return { state: "failed", failure: crewList.failure };
  if (!sheetList.ok) return { state: "failed", failure: sheetList.failure };
  if (!approvalList.ok && approvalList.failure.code !== "not-found") return { state: "failed", failure: approvalList.failure };
  // A role that doesn't read the crew plan (an auditor), and a portal from before it, has the projects' crews alone.
  if (!planned.ok && planned.failure.code !== "not-found" && planned.failure.code !== "forbidden") {
    return { state: "failed", failure: planned.failure };
  }
  const approvalHeads = approvalList.ok ? approvalList.value.records : [];
  // A day's margin for the time zone: the portal stamps in UTC, the period begins in Copenhagen.
  const since = addDays(period.from, -1);
  const heads = sheetList.value.records.filter((h) => h.updatedAt.slice(0, 10) >= since || h.state === "draft");
  const [crewBodies, sheetBodies, approvalBodies] = await Promise.all([
    Promise.all(crewList.value.records.map((h) => body(records, h))),
    Promise.all(heads.map((h) => body(records, h))),
    Promise.all(approvalHeads.map((h) => body(records, h))),
  ]);
  let unreadable = 0;
  const crews: Crew[] = [];
  for (const [i, got] of crewBodies.entries()) {
    const head = crewList.value.records[i];
    if (!got.ok) {
      if (got.failure.code === "not-found") continue;
      return { state: "failed", failure: got.failure };
    }
    const read = readCrew(got.value.body);
    if (!read.ok || !head?.project) {
      unreadable += 1;
      continue;
    }
    crews.push({ project: head.project, projectName: read.crew.projectName, people: read.crew.people });
  }
  if (planned.ok) crews.push(...plannedCrews(planned.value.plan));
  const months = new Set(monthsOf(period));
  const kept: KeptSheet[] = [];
  const drafts: KeptSheet[] = [];
  for (const [i, got] of sheetBodies.entries()) {
    const head = heads[i];
    if (!got.ok) {
      if (got.failure.code === "not-found") continue;
      return { state: "failed", failure: got.failure };
    }
    const sheet = sheetFrom(got.value.body);
    if (!sheet || !head) unreadable += 1;
    else if (months.has(sheet.month)) kept.push({ head, sheet });
    else if (head.state === "draft") drafts.push({ head, sheet });
  }
  const approvals: KeptApproval[] = [];
  for (const [i, got] of approvalBodies.entries()) {
    const head = approvalHeads[i];
    if (!got.ok) {
      if (got.failure.code === "not-found") continue;
      return { state: "failed", failure: got.failure };
    }
    const read = readHoursApproval(got.value.body);
    if (!read.ok || !head) unreadable += 1;
    else approvals.push({ head, approval: read.approval });
  }
  const names = { ...crewList.value.names, ...sheetList.value.names, ...(approvalList.ok ? approvalList.value.names : {}) };
  const away = planned.ok ? userAway(planned.value.plan) : [];
  return { state: "ready", period, crews, kept, drafts, approvals, away, names, unreadable };
}

/** The month's people, by name: each with a timesheet for it, then each on a crew that month who has none. */
export const monthPeople = (month: string, kept: readonly KeptSheet[], crews: readonly Crew[]): PersonMonth[] =>
  periodPeople(monthPeriod(month), kept, crews, []);

/** Whether `person`'s `date` is approved: their month's timesheet approved, or the day in an approval of theirs. */
function dayApproved(sheets: readonly KeptSheet[], approvals: readonly KeptApproval[], person: string, date: string): boolean {
  return (
    sheets.some((s) => s.sheet.month === date.slice(0, 7) && s.head.state === "approved") ||
    approvals.some((a) => a.approval.person === person && a.approval.from <= date && date <= a.approval.to)
  );
}

/** The period's people, by name: each with a timesheet for a month it meets, then each on a crew then who has none. */
export function periodPeople(
  period: Period,
  kept: readonly KeptSheet[],
  crews: readonly Crew[],
  approvals: readonly KeptApproval[],
): PersonMonth[] {
  const months = new Set(monthsOf(period));
  const found = new Map<string, { name: string; sheets: KeptSheet[] }>();
  for (const k of kept) {
    if (!months.has(k.sheet.month)) continue;
    const at = found.get(k.sheet.person) ?? { name: k.sheet.name, sheets: [] };
    if (!at.sheets.some((s) => s.sheet.month === k.sheet.month)) at.sheets.push(k);
    found.set(k.sheet.person, at);
  }
  for (const crew of crews) {
    for (const p of crew.people) {
      if (!found.has(p.user) && meets(period, p.from, p.to)) found.set(p.user, { name: p.name, sheets: [] });
    }
  }
  const days = daysOf(period);
  return [...found]
    .map(([person, { name, sheets }]): PersonMonth => {
      const ordered = [...sheets].sort((a, b) => a.sheet.month.localeCompare(b.sheet.month));
      const total = ordered.reduce((a, k) => a + k.sheet.days.reduce((b, d) => b + (inPeriod(period, d.date) ? dayQuarters(d) : 0), 0), 0);
      const approvedDays = days.filter((d) => dayApproved(ordered, approvals, person, d)).length;
      return { person, name, kept: ordered[0] ?? null, sheets: ordered, total, approved: approvedDays === days.length, approvedDays };
    })
    .sort((a, b) => a.name.localeCompare(b.name, "da") || a.person.localeCompare(b.person));
}

/** The period's hours by project, most first, with how many people worked on each (a calendar month's where no period
 * is given). */
export function monthByProject(
  people: readonly PersonMonth[],
  period: Period | null = null,
): { readonly project: string; readonly quarters: number; readonly people: number }[] {
  const totals = new Map<string, { quarters: number; people: Set<string> }>();
  for (const p of people) {
    for (const day of p.sheets.flatMap((s) => s.sheet.days)) {
      if (period && !inPeriod(period, day.date)) continue;
      for (const line of day.lines) {
        const at = totals.get(line.project) ?? { quarters: 0, people: new Set<string>() };
        at.quarters += quarters(line.hours);
        at.people.add(p.person);
        totals.set(line.project, at);
      }
    }
  }
  return [...totals]
    .map(([project, t]) => ({ project, quarters: t.quarters, people: t.people.size }))
    .sort((a, b) => b.quarters - a.quarters || a.project.localeCompare(b.project, "da", { numeric: true }));
}

/** The day after which a month not approved is said: the 5th of the next month, as payroll needs it. */
export const APPROVE_BY = 5;

/** The day by which `month` is to be approved: the 5th of the next. */
export const dueDay = (month: string): string => dueBy(monthPeriod(month), APPROVE_BY);

/** Months before `shown` with timesheets past their day to be approved and still not, the oldest first, with whose. */
export function lateMonths(
  drafts: readonly KeptSheet[],
  shown: string,
  today: string,
): { readonly month: string; readonly names: string[] }[] {
  const late = new Map<string, string[]>();
  for (const d of drafts) {
    if (d.sheet.month === shown || today <= dueDay(d.sheet.month)) continue;
    late.set(d.sheet.month, [...(late.get(d.sheet.month) ?? []), d.sheet.name]);
  }
  return [...late]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([month, names]) => ({ month, names: names.sort((a, b) => a.localeCompare(b, "da")) }));
}

/** What Omnie finds in the month, each about the hours and with who: hours on a project the person isn't on that day; a day
 * over 12 hours; a weekday without hours, on a crew, between weekdays with hours (forgotten, or a day off: the office
 * knows); a month over and not approved by the 5th of the next; a month over in which the crew had the person and there
 * is no timesheet. Never about an approved month: it was looked over, and is frozen. */
export type TeamFlaw =
  | { readonly kind: "not-on"; readonly person: string; readonly name: string; readonly date: string; readonly project: string }
  | { readonly kind: "long-day"; readonly person: string; readonly name: string; readonly date: string; readonly quarters: number }
  | { readonly kind: "gap"; readonly person: string; readonly name: string; readonly date: string }
  | { readonly kind: "unapproved"; readonly person: string; readonly name: string }
  | { readonly kind: "missing"; readonly person: string; readonly name: string };

export const teamFlaws = (month: string, people: readonly PersonMonth[], crews: readonly Crew[], today: string): TeamFlaw[] =>
  periodFlaws(monthPeriod(month), people, crews, today, APPROVE_BY);

/** What Omnie finds in the period, as `teamFlaws` says it of a month; a period not approved `dueDays` after it ends. */
export function periodFlaws(
  period: Period,
  people: readonly PersonMonth[],
  crews: readonly Crew[],
  today: string,
  dueDays: number,
  away: readonly UserAway[] = [],
): TeamFlaw[] {
  const isAway = (person: string, date: string) => away.some((a) => a.person === person && a.from <= date && date <= a.to);
  const weekdays = daysOf(period).filter((d) => weekday(d) < 5);
  const over = today > period.to;
  const due = dueBy(period, dueDays);
  const found: TeamFlaw[] = [];
  for (const p of people) {
    const who = { person: p.person, name: p.name };
    if (p.sheets.length === 0) {
      // Away every working day of it: there is nothing to hand in.
      if (over && !weekdays.every((d) => isAway(p.person, d))) found.push({ kind: "missing", ...who });
      continue;
    }
    // An approved period was looked over and is frozen: nothing in it is asked about again.
    if (p.approved) continue;
    const work = workOf(crews, p.person);
    for (const k of p.sheets) {
      for (const f of flaws(k.sheet, work, today)) {
        if (!inPeriod(period, f.date)) continue;
        if (f.kind === "not-on") found.push({ kind: "not-on", ...who, date: f.date, project: f.project });
        if (f.kind === "long-day") found.push({ kind: "long-day", ...who, date: f.date, quarters: f.quarters });
      }
    }
    for (const k of p.sheets)
      for (const date of gaps(k.sheet, work, today))
        if (inPeriod(period, date) && !isAway(p.person, date)) found.push({ kind: "gap", ...who, date });
    if (today > due) found.push({ kind: "unapproved", ...who });
  }
  return found;
}

/** Periods before `shown` with hours past their day to be approved and still not, the oldest first, with whose: a day with
 * hours in a timesheet not approved, in no approval. Where the periods are calendar months, as `lateMonths` says them. */
export function latePeriods(
  read: { readonly kept: readonly KeptSheet[]; readonly drafts: readonly KeptSheet[]; readonly approvals: readonly KeptApproval[] },
  setting: HoursPeriod,
  dueDays: number,
  shown: Period,
  today: string,
): { readonly period: Period; readonly names: string[] }[] {
  const late = new Map<string, { period: Period; names: Set<string> }>();
  for (const k of [...read.kept, ...read.drafts]) {
    if (k.head.state === "approved") continue;
    for (const d of k.sheet.days) {
      if (d.lines.length === 0 || d.date >= shown.from) continue;
      if (dayApproved([k], read.approvals, k.sheet.person, d.date)) continue;
      const period = periodOf(setting, d.date);
      if (today <= dueBy(period, dueDays)) continue;
      const at = late.get(period.from) ?? { period, names: new Set<string>() };
      at.names.add(k.sheet.name);
      late.set(period.from, at);
    }
  }
  return [...late.values()]
    .sort((a, b) => a.period.from.localeCompare(b.period.from))
    .map((l) => ({ period: l.period, names: [...l.names].sort((a, b) => a.localeCompare(b, "da")) }));
}

/** What approving a person's period by an approval makes: its days not approved yet, from the first up to the next one
 * approved (an approval never overlaps another), with their hours copied as the timesheets hold them; null where every
 * day is approved. */
export function approvalOf(p: PersonMonth, period: Period, approvals: readonly KeptApproval[], note: string): HoursApproval | null {
  const days = daysOf(period);
  const covered = (date: string) =>
    approvals.some((a) => a.approval.person === p.person && a.approval.from <= date && date <= a.approval.to);
  const first = days.findIndex((d) => !covered(d));
  if (first < 0) return null;
  let last = first;
  while (last + 1 < days.length && !covered(days[last + 1] as string)) last += 1;
  const from = days[first] as string;
  const to = days[last] as string;
  const copy = p.sheets
    .flatMap((k) => k.sheet.days)
    .filter((d) => from <= d.date && d.date <= to && d.lines.length > 0)
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((d) => ({ date: d.date, lines: d.lines.map((l) => ({ project: l.project, hours: l.hours, note: l.note })) }));
  return { format: 1, person: p.person, name: p.name, from, to, days: copy, note };
}

/** The weekday before or after `date` (`by` −1 or 1), over the weekend. */
const nextWeekday = (date: string, by: -1 | 1): string => {
  let at = addDays(date, by);
  while (weekday(at) > 4) at = addDays(at, by);
  return at;
};

/** The weekdays of a person's month, before today, with no hours though a crew had them, between weekdays with hours. */
function gaps(sheet: Sheet, work: readonly Work[], today: string): string[] {
  const has = (date: string) => dayQuarters(dayOf(sheet, date)) > 0;
  return monthDays(sheet.month)
    .filter((date) => weekday(date) < 5 && date < today && !has(date) && onDay(work, date).length > 0)
    .filter((date) => has(nextWeekday(date, -1)) && has(nextWeekday(date, 1)));
}

/** How dark a day's cell is, 0 (no hours) to 4: a sequential step by its hours, the longest past 12. */
export function shade(q: number): 0 | 1 | 2 | 3 | 4 {
  if (q <= 0) return 0;
  if (q <= 16) return 1;
  if (q <= 32) return 2;
  if (q <= LONG_DAY * 4) return 3;
  return 4;
}

/** A person's hours on one day of the period, in quarters. */
export const dayHours = (p: PersonMonth, date: string): number =>
  dayQuarters(dayOf(p.sheets.find((k) => k.sheet.month === date.slice(0, 7))?.sheet ?? null, date));

const text = (s: string): ExportCell => ({ kind: "text", text: s });
const hours = (q: number): ExportCell => ({ kind: "amount", amount: hoursOf(q) });
const row = (cells: readonly ExportCell[], look: ExportRow["look"] = "plain"): ExportRow => ({ cells, look });

/** The period as an export: the grid (a row per person, a column per day, the total and whether it is approved), every
 * line as registered (the person, the day, the project, the hours and the note: the working-time record per person and
 * day), and the hours by project. A period not over yet is open rather than not approved. Leaves the computer only as
 * the person saves it. */
export function teamReport(
  w: DesktopUi["teamHours"],
  period: Period,
  periodName: string,
  people: readonly PersonMonth[],
  names: ReadonlyMap<string, string>,
  open: boolean,
): Report {
  const x = w.export;
  const days = daysOf(period);
  const month = isMonthPeriod(period);
  const state = (p: PersonMonth) => (p.sheets.length === 0 ? x.noSheet : p.approved ? x.approved : open ? x.open : x.notApproved);
  const grid = people.map((p) =>
    row([text(p.name), ...days.map((d) => (dayHours(p, d) > 0 ? hours(dayHours(p, d)) : null)), hours(p.total), text(state(p))]),
  );
  const sum = people.reduce((a, p) => a + p.total, 0);
  const dayTotal = (date: string) => {
    const q = people.reduce((a, p) => a + dayHours(p, date), 0);
    return q > 0 ? hours(q) : null;
  };
  const lines = people.flatMap((p) =>
    p.sheets
      .flatMap((k) => k.sheet.days)
      .filter((d) => inPeriod(period, d.date))
      .flatMap((d) =>
        d.lines.map((l) =>
          row([
            text(p.name),
            { kind: "date", date: d.date },
            text(l.project),
            names.get(l.project) ? text(names.get(l.project) ?? "") : null,
            hours(quarters(l.hours)),
            l.note ? text(l.note) : null,
          ]),
        ),
      ),
  );
  const projects = monthByProject(people, period).map((p) =>
    row([
      text(p.project),
      names.get(p.project) ? text(names.get(p.project) ?? "") : null,
      hours(p.quarters),
      { kind: "count", count: p.people },
    ]),
  );
  return {
    heading: [`${w.title}, ${periodName}`],
    tables: [
      {
        sheet: month ? x.sheetMonth : x.sheetPeriod,
        title: null,
        // A period across months says each day's month too.
        header: [
          x.person,
          ...days.map((d) => (month ? String(Number(d.slice(8))) : `${Number(d.slice(8))}/${Number(d.slice(5, 7))}`)),
          x.total,
          x.state,
        ],
        rows: [...grid, row([text(x.total), ...days.map((d) => dayTotal(d)), hours(sum), null], "strong")],
        notes: [],
        freezeColumns: 1,
        reads: { lead: [0], quiet: [days.length + 2], exact: true },
      },
      {
        sheet: x.sheetLines,
        title: null,
        header: [x.person, x.date, x.project, x.projectName, x.hours, x.note],
        rows: lines,
        notes: [],
        freezeColumns: 1,
        reads: { lead: [0], quiet: [2, 5], exact: true, total: { label: x.total, columns: [4] } },
      },
      {
        sheet: x.sheetProjects,
        title: null,
        header: [x.project, x.projectName, x.hours, x.people],
        rows: projects,
        notes: [],
        freezeColumns: 1,
        reads: { lead: [1], quiet: [0], exact: true, total: { label: x.total, columns: [2] } },
      },
    ],
  };
}
