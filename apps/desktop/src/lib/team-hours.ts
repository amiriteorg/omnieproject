import { readCrew } from "@omnie/finance";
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
import type { Names, RecordHead, Records, RecordsFailure, StoredRecord, Work } from "./records.ts";

// Timer (module 7): the office's view of everyone's hours in a month. Who is in it (each person with a timesheet for the
// month, and each on a project's crew that month without one), what Omnie finds across them, and the month by project.
// Hours in quarters of an hour, as Mine timer counts them (my-hours.ts). Never a score or a ranking of people: the month is
// shown by name and the flaws are about the hours, each a question with its fix (compliance plan §3).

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

/** One person's month: their timesheet where there is one (null where the crew names them but they have none yet). */
export interface PersonMonth {
  readonly person: string;
  readonly name: string;
  readonly kept: KeptSheet | null;
  /** The month's hours, in quarters. */
  readonly total: number;
}

/** The projects a person is on, from the crews: Mine timer's `Work`, for the same rules. */
export function workOf(crews: readonly Crew[], person: string): Work[] {
  return crews.flatMap((c) =>
    c.people.filter((p) => p.user === person).map((p) => ({ project: c.project, projectName: c.projectName, from: p.from, to: p.to })),
  );
}

/** Whether `from`–`to` (to open where null) meets the month. */
const meets = (month: string, from: string, to: string | null) => {
  const days = monthDays(month);
  return from <= (days.at(-1) ?? "") && (to === null || to >= (days[0] ?? ""));
};

export type TeamRead =
  | { readonly state: "failed"; readonly failure: RecordsFailure }
  | {
      readonly state: "ready";
      readonly month: string;
      readonly crews: readonly Crew[];
      readonly kept: readonly KeptSheet[];
      /** Other months' timesheets not yet approved, of any month: what may be late. */
      readonly drafts: readonly KeptSheet[];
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

/** Everyone's month: the crews, the timesheets of `month`, and every other month's not yet approved. A timesheet last
 * changed before the month began can't have hours in it (no day is registered ahead), so only those changed since, and
 * those not approved, are read: a year's approved sheets aren't read for one month. A record gone meanwhile is left
 * out; anything else that fails fails the read. */
export async function readTeam(records: Records, month: string): Promise<TeamRead> {
  const [crewList, sheetList] = await Promise.all([records.list("crew"), records.list("timesheet")]);
  if (!crewList.ok) return { state: "failed", failure: crewList.failure };
  if (!sheetList.ok) return { state: "failed", failure: sheetList.failure };
  // A day's margin for the time zone: the portal stamps in UTC, the month begins in Copenhagen.
  const since = addDays(`${month}-01`, -1);
  const heads = sheetList.value.records.filter((h) => h.updatedAt.slice(0, 10) >= since || h.state === "draft");
  const [crewBodies, sheetBodies] = await Promise.all([
    Promise.all(crewList.value.records.map((h) => body(records, h))),
    Promise.all(heads.map((h) => body(records, h))),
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
    else if (sheet.month === month) kept.push({ head, sheet });
    else if (head.state === "draft") drafts.push({ head, sheet });
  }
  const names = { ...crewList.value.names, ...sheetList.value.names };
  return { state: "ready", month, crews, kept, drafts, names, unreadable };
}

/** The month's people, by name: each with a timesheet for it, then each on a crew that month who has none. */
export function monthPeople(month: string, kept: readonly KeptSheet[], crews: readonly Crew[]): PersonMonth[] {
  const people = new Map<string, PersonMonth>();
  for (const k of kept) {
    if (k.sheet.month !== month || people.has(k.sheet.person)) continue;
    const total = k.sheet.days.reduce((a, d) => a + dayQuarters(d), 0);
    people.set(k.sheet.person, { person: k.sheet.person, name: k.sheet.name, kept: k, total });
  }
  for (const crew of crews) {
    for (const p of crew.people) {
      if (!people.has(p.user) && meets(month, p.from, p.to)) people.set(p.user, { person: p.user, name: p.name, kept: null, total: 0 });
    }
  }
  return [...people.values()].sort((a, b) => a.name.localeCompare(b.name, "da") || a.person.localeCompare(b.person));
}

/** The month's hours by project, most first, with how many people worked on each. */
export function monthByProject(
  people: readonly PersonMonth[],
): { readonly project: string; readonly quarters: number; readonly people: number }[] {
  const totals = new Map<string, { quarters: number; people: Set<string> }>();
  for (const p of people) {
    for (const day of p.kept?.sheet.days ?? []) {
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
export const dueDay = (month: string): string => `${addMonths(month, 1)}-${String(APPROVE_BY).padStart(2, "0")}`;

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

export function teamFlaws(month: string, people: readonly PersonMonth[], crews: readonly Crew[], today: string): TeamFlaw[] {
  const over = today > (monthDays(month).at(-1) ?? "");
  const due = dueDay(month);
  const found: TeamFlaw[] = [];
  for (const p of people) {
    const who = { person: p.person, name: p.name };
    if (!p.kept) {
      if (over) found.push({ kind: "missing", ...who });
      continue;
    }
    // An approved month was looked over and is frozen: nothing in it is asked about again.
    if (p.kept.head.state === "approved") continue;
    const work = workOf(crews, p.person);
    for (const f of flaws(p.kept.sheet, work, today)) {
      if (f.kind === "not-on") found.push({ kind: "not-on", ...who, date: f.date, project: f.project });
      if (f.kind === "long-day") found.push({ kind: "long-day", ...who, date: f.date, quarters: f.quarters });
    }
    for (const date of gaps(p.kept.sheet, work, today)) found.push({ kind: "gap", ...who, date });
    if (today > due) found.push({ kind: "unapproved", ...who });
  }
  return found;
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

/** A person's hours on one day of the month, in quarters. */
export const dayHours = (p: PersonMonth, date: string): number => dayQuarters(dayOf(p.kept?.sheet ?? null, date));

const text = (s: string): ExportCell => ({ kind: "text", text: s });
const hours = (q: number): ExportCell => ({ kind: "amount", amount: hoursOf(q) });
const row = (cells: readonly ExportCell[], look: ExportRow["look"] = "plain"): ExportRow => ({ cells, look });

/** The month as an export: the grid (a row per person, a column per day, the total and whether it is approved), every
 * line as registered (the person, the day, the project, the hours and the note: the working-time record per person and
 * day), and the hours by project. A month not over yet is open rather than not approved. Leaves the computer only as
 * the person saves it. */
export function teamReport(
  w: DesktopUi["teamHours"],
  month: string,
  monthName: string,
  people: readonly PersonMonth[],
  names: ReadonlyMap<string, string>,
  open: boolean,
): Report {
  const x = w.export;
  const days = monthDays(month);
  const state = (p: PersonMonth) =>
    p.kept === null ? x.noSheet : p.kept.head.state === "approved" ? x.approved : open ? x.open : x.notApproved;
  const grid = people.map((p) =>
    row([text(p.name), ...days.map((d) => (dayHours(p, d) > 0 ? hours(dayHours(p, d)) : null)), hours(p.total), text(state(p))]),
  );
  const sum = people.reduce((a, p) => a + p.total, 0);
  const dayTotal = (date: string) => {
    const q = people.reduce((a, p) => a + dayHours(p, date), 0);
    return q > 0 ? hours(q) : null;
  };
  const lines = people.flatMap((p) =>
    (p.kept?.sheet.days ?? []).flatMap((d) =>
      d.lines.map((l) =>
        row([
          text(p.name),
          text(d.date),
          text(l.project),
          names.get(l.project) ? text(names.get(l.project) ?? "") : null,
          hours(quarters(l.hours)),
          l.note ? text(l.note) : null,
        ]),
      ),
    ),
  );
  const projects = monthByProject(people).map((p) =>
    row([
      text(p.project),
      names.get(p.project) ? text(names.get(p.project) ?? "") : null,
      hours(p.quarters),
      { kind: "count", count: p.people },
    ]),
  );
  return {
    heading: [`${w.title}, ${monthName}`],
    tables: [
      {
        sheet: x.sheetMonth,
        title: null,
        header: [x.person, ...days.map((d) => String(Number(d.slice(8)))), x.total, x.state],
        rows: [...grid, row([text(x.total), ...days.map((d) => dayTotal(d)), hours(sum), null], "strong")],
        notes: [],
        freezeColumns: 1,
      },
      {
        sheet: x.sheetLines,
        title: null,
        header: [x.person, x.date, x.project, x.projectName, x.hours, x.note],
        rows: lines,
        notes: [],
        freezeColumns: 1,
      },
      {
        sheet: x.sheetProjects,
        title: null,
        header: [x.project, x.projectName, x.hours, x.people],
        rows: projects,
        notes: [],
        freezeColumns: 1,
      },
    ],
  };
}
