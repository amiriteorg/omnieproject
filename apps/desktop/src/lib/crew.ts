import { type DesktopUi, fill, type Lang, LOCALES } from "@omnie/localization";
import type { ExportCell, ExportRow, Report } from "./export.ts";
import type { CrewAssignment, CrewPerson, CrewPlan } from "./ipc.ts";

// Bemanding, the crew plan, week by week (crew.rs keeps it on this computer only). A week is its Monday written
// YYYY-MM-DD; the arithmetic is on whole days in UTC, so a change to or from summer time never moves a week.

const DAY = 86_400_000;

/** The longest a plan may run in one go: two years of weeks (crew.rs). */
export const MAX_WEEKS = 104;

/** The Monday of the week `date` falls in, where the person is. */
export function mondayOf(date: Date): string {
  const day = Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
  const weekday = (new Date(day).getUTCDay() + 6) % 7; // Monday 0 … Sunday 6
  return iso(day - weekday * DAY);
}

function iso(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

function ms(monday: string): number {
  return Date.parse(`${monday}T00:00:00Z`);
}

/** The Monday `n` weeks on (or back, for a negative `n`). */
export function addWeeks(monday: string, n: number): string {
  return iso(ms(monday) + n * 7 * DAY);
}

/** Whole weeks from one Monday to another: negative when `to` is earlier. */
export function weeksBetween(from: string, to: string): number {
  return Math.round((ms(to) - ms(from)) / (7 * DAY));
}

/** `count` Mondays from `start`. */
export function weeksFrom(start: string, count: number): string[] {
  return Array.from({ length: count }, (_, i) => addWeeks(start, i));
}

/** The ISO week a Monday starts, as Danes number them ("uge 1" holds the year's first Thursday), and its year. */
export function isoWeek(monday: string): { readonly year: number; readonly week: number } {
  const thursday = new Date(ms(monday) + 3 * DAY);
  const year = thursday.getUTCFullYear();
  const week = Math.floor((thursday.getTime() - Date.UTC(year, 0, 1)) / DAY / 7) + 1;
  return { year, week };
}

/** The Monday of an assignment's last week. */
export function lastWeek(a: CrewAssignment): string {
  return addWeeks(a.from, a.weeks - 1);
}

/** The Sunday an assignment's last week ends on. */
export function lastDay(a: CrewAssignment): string {
  return iso(ms(lastWeek(a)) + 6 * DAY);
}

/** Whether an assignment holds the week starting `monday`. */
export function holds(a: CrewAssignment, monday: string): boolean {
  const at = weeksBetween(a.from, monday);
  return at >= 0 && at < a.weeks;
}

/** An assignment within a run of weeks: its first and last column (0-based) there, and whether it goes on before or
 * after. Null when it lies outside. */
export interface Placed {
  readonly assignment: CrewAssignment;
  readonly first: number;
  readonly last: number;
  readonly before: boolean;
  readonly after: boolean;
  /** Its line in the person's row: overlapping assignments go on separate lines. */
  readonly lane: number;
}

/** A person's assignments over `count` weeks from `start`, each on the first line where it overlaps nothing, in
 * the order they start. */
export function placeRow(assignments: readonly CrewAssignment[], start: string, count: number): Placed[] {
  const inView = assignments
    .map((a) => ({ a, first: weeksBetween(start, a.from) }))
    .map(({ a, first }) => ({ a, first, last: first + a.weeks - 1 }))
    .filter(({ first, last }) => last >= 0 && first < count)
    .sort((x, y) => x.first - y.first || x.last - y.last || x.a.project.localeCompare(y.a.project));
  const ends: number[] = [];
  return inView.map(({ a, first, last }) => {
    let lane = ends.findIndex((end) => end < first);
    if (lane === -1) {
      lane = ends.length;
      ends.push(last);
    } else {
      ends[lane] = last;
    }
    return {
      assignment: a,
      first: Math.max(first, 0),
      last: Math.min(last, count - 1),
      before: first < 0,
      after: last > count - 1,
      lane,
    };
  });
}

/** A person on more than one project in a week. */
export interface DoubleBooking {
  readonly person: CrewPerson;
  readonly week: string;
  readonly projects: readonly string[];
}

/** Another project the same person is already on during one or more of the weeks being planned. */
export interface Overlap {
  readonly project: string;
  readonly projectName: string;
  /** First overlapping Monday (YYYY-MM-DD). */
  readonly from: string;
  /** Last overlapping Monday (YYYY-MM-DD), equal to `from` when one week. */
  readonly to: string;
}

/** Where `candidate` puts its person on a second project: each contiguous run of overlapping weeks per other project,
 * earliest first, then project number. The assignment being changed (`id`) and other assignments on the same project
 * don't count (matching `doubleBookings`). Empty when the candidate isn't valid yet. */
export function overlapsFor(
  assignments: readonly CrewAssignment[],
  candidate: {
    readonly id?: string | null | undefined;
    readonly person: string;
    readonly project: string;
    readonly from: string;
    readonly weeks: number;
  },
): Overlap[] {
  if (
    !candidate.person ||
    !candidate.project ||
    !candidate.from ||
    !Number.isInteger(candidate.weeks) ||
    candidate.weeks < 1 ||
    candidate.weeks > MAX_WEEKS ||
    Number.isNaN(ms(candidate.from))
  ) {
    return [];
  }
  const cEnd = candidate.weeks - 1;
  const byProject = new Map<string, { name: string; spans: [number, number][] }>();
  for (const a of assignments) {
    if (a.id === candidate.id || a.person !== candidate.person || a.project === candidate.project) continue;
    if (!Number.isInteger(a.weeks) || a.weeks < 1 || Number.isNaN(ms(a.from))) continue;
    const aStart = weeksBetween(candidate.from, a.from);
    const lo = Math.max(0, aStart);
    const hi = Math.min(cEnd, aStart + a.weeks - 1);
    if (lo > hi) continue;
    const entry = byProject.get(a.project);
    if (entry) {
      if (!entry.name && a.projectName) entry.name = a.projectName;
      entry.spans.push([lo, hi]);
    } else {
      byProject.set(a.project, { name: a.projectName, spans: [[lo, hi]] });
    }
  }
  const found: Overlap[] = [];
  for (const [project, { name, spans }] of byProject) {
    spans.sort((x, y) => x[0] - y[0] || x[1] - y[1]);
    const merged: [number, number][] = [];
    for (const [lo, hi] of spans) {
      const prev = merged.at(-1);
      if (prev && lo <= prev[1] + 1) prev[1] = Math.max(prev[1], hi);
      else merged.push([lo, hi]);
    }
    for (const [lo, hi] of merged) {
      found.push({ project, projectName: name, from: addWeeks(candidate.from, lo), to: addWeeks(candidate.from, hi) });
    }
  }
  return found.sort(
    (x, y) => x.from.localeCompare(y.from) || x.project.localeCompare(y.project, "da", { numeric: true }) || x.to.localeCompare(y.to),
  );
}

/** An overlap's weeks in words; includes the year whenever `withYear` is set (a plan spanning a year or more, where
 * week numbers can repeat) or the overlap itself runs 52 weeks or more. */
export function overlapWeeksText(t: DesktopUi, o: Overlap, withYear = false): string {
  if (o.from === o.to) {
    const { week, year } = isoWeek(o.from);
    return withYear ? fill(t.crew.overlapWeekOneYear, { week, year }) : fill(t.crew.overlapWeekOne, { week });
  }
  const first = isoWeek(o.from);
  const last = isoWeek(o.to);
  if (withYear || weeksBetween(o.from, o.to) >= 51) {
    return fill(t.crew.overlapWeekYears, {
      fromWeek: first.week,
      fromYear: first.year,
      toWeek: last.week,
      toYear: last.year,
    });
  }
  return fill(t.crew.overlapWeeks, { from: first.week, to: last.week });
}

/** How many on the crew are on no project, each week from `start` for `count` weeks: who is free to be planned. */
export function freePerWeek(plan: CrewPlan, start: string, count: number): number[] {
  const crew = new Set(plan.people.map((p) => p.id));
  return weeksFrom(start, count).map((week) => {
    const busy = new Set(plan.assignments.filter((a) => crew.has(a.person) && holds(a, week)).map((a) => a.person));
    return crew.size - busy.size;
  });
}

// ── Who is free in the weeks asked (place 8 of docs/plans/thinking-out-loud.md) ─────────────────────────────────────

/** The people as the weeks from `from` to `to` (Mondays, inclusive) find them: on no project in any of them, in some, or
 * in every one. Each in the order given. */
export function freeAcross(
  plan: CrewPlan,
  people: readonly CrewPerson[],
  from: string,
  to: string,
): { readonly all: CrewPerson[]; readonly some: CrewPerson[]; readonly none: CrewPerson[] } {
  const weeks = weeksFrom(from, weeksBetween(from, to) + 1);
  const out = { all: [] as CrewPerson[], some: [] as CrewPerson[], none: [] as CrewPerson[] };
  for (const person of people) {
    const busy = weeks.filter((w) => plan.assignments.some((a) => a.person === person.id && holds(a, w))).length;
    (busy === 0 ? out.all : busy === weeks.length ? out.none : out.some).push(person);
  }
  return out;
}

/** The first of the `count` weeks from `start` that someone is on no project, and who (the first of them as given). */
export function firstFree(
  plan: CrewPlan,
  people: readonly CrewPerson[],
  start: string,
  count: number,
): { readonly week: string; readonly person: CrewPerson } | null {
  for (const week of weeksFrom(start, count)) {
    const person = people.find((p) => !plan.assignments.some((a) => a.person === p.id && holds(a, week)));
    if (person) return { week, person };
  }
  return null;
}

/** The sentence: who is free in the weeks from `from` to `to`, by name; none, whether some are part of the way, or who is
 * free first in the `count` weeks shown from `start`. */
export function crewSays(
  t: DesktopUi,
  lang: Lang,
  plan: CrewPlan,
  people: readonly CrewPerson[],
  span: { readonly from: string; readonly to: string },
  shown: { readonly start: string; readonly count: number },
): string {
  const s = t.crew.says;
  const one = span.from === span.to;
  const weeks = one
    ? fill(s.week, { week: isoWeek(span.from).week })
    : fill(s.weeks, { from: isoWeek(span.from).week, to: isoWeek(span.to).week });
  const got = freeAcross(plan, people, span.from, span.to);
  if (got.all.length > 0) {
    const names = got.all.map((p) => p.name);
    const listed = names.length > 3 ? [...names.slice(0, 2), fill(s.more, { count: names.length - 2 })] : names;
    const text = new Intl.ListFormat(LOCALES[lang], { type: "conjunction" }).format(listed);
    const template = one ? (names.length === 1 ? s.freeOne : s.free) : names.length === 1 ? s.freeAllOne : s.freeAll;
    return fill(template, { weeks, names: text });
  }
  if (!one && got.some.length > 0) return fill(got.some.length === 1 ? s.partOne : s.part, { weeks, count: got.some.length });
  const next = firstFree(plan, people, addWeeks(span.to, 1), weeksBetween(addWeeks(span.to, 1), addWeeks(shown.start, shown.count)));
  const alone = people.length === 1 ? people[0] : undefined;
  const figures = { weeks, count: people.length, name: next?.person.name ?? alone?.name ?? "", week: next ? isoWeek(next.week).week : "" };
  return fill(alone ? (next ? s.busyNextOne : s.busyOne) : next ? s.busyNext : s.busy, figures);
}

/** Every week from `start`, for `count` weeks, where someone is on two projects or more: by person, then week. The
 * same project twice is one project. */
export function doubleBookings(plan: CrewPlan, start: string, count: number): DoubleBooking[] {
  const found: DoubleBooking[] = [];
  for (const person of plan.people) {
    const theirs = plan.assignments.filter((a) => a.person === person.id);
    for (const week of weeksFrom(start, count)) {
      const projects = [...new Set(theirs.filter((a) => holds(a, week)).map((a) => a.project))].sort((x, y) =>
        x.localeCompare(y, "da", { numeric: true }),
      );
      if (projects.length > 1) found.push({ person, week, projects });
    }
  }
  return found;
}

/** The project colours (`--project-N`) Bemanding gives, in this order: blue, orange, aqua, violet, magenta. Validated
 * (dataviz: every adjacent pair apart for every colour vision, light and dark); never the set's yellow, green or red,
 * which are status (the audit of 2026-12-21). */
const SLOTS = [1, 2, 3, 7, 5] as const;
/** The colours a plan's projects take on Bemanding: one each of the five, in project-number order, so a project is the
 * same colour on every row, whatever trade is shown; past five, none (the bar's slate). A sixth is never a made-up
 * colour (the QC of 2026-12-20: every bar was slate). */
export const PROJECT_COLOURS = SLOTS.length;
export function projectColours(plan: CrewPlan): ReadonlyMap<string, number> {
  const numbers = [...new Set(plan.assignments.map((a) => a.project))].sort((x, y) => x.localeCompare(y, "da", { numeric: true }));
  return new Map(numbers.slice(0, PROJECT_COLOURS).map((n, i) => [n, SLOTS[i] as number]));
}

/** The crew in the order shown: by name, as Danish sorts it. */
export function byName(people: readonly CrewPerson[]): CrewPerson[] {
  return [...people].sort((x, y) => x.name.localeCompare(y.name, "da") || x.id.localeCompare(y.id));
}

/** A trade as the filter compares it: "Tømrer" and "tømrer" are one trade. */
export function sameTrade(a: string, b: string): boolean {
  return a.toLocaleLowerCase("da") === b.toLocaleLowerCase("da");
}

/** Someone else on the crew with this person's name and trade (case aside): likely the same person added twice. Said,
 * not refused, as two people can share a name (the QA run of 2026-12-18). */
export function namesake(people: readonly CrewPerson[], person: CrewPerson): CrewPerson | undefined {
  return people.find((p) => p.id !== person.id && sameTrade(p.name, person.name) && sameTrade(p.role, person.role));
}

/** The crew's trades, each once (whatever its case, as first written in the crew's order), as Danish sorts them;
 * people without one have none here. */
export function tradesOf(people: readonly CrewPerson[]): string[] {
  const found: string[] = [];
  for (const p of people) {
    if (p.role !== "" && !found.some((r) => sameTrade(r, p.role))) found.push(p.role);
  }
  return found.sort((x, y) => x.localeCompare(y, "da"));
}

/** A fresh id for a person or an assignment. */
export function newId(): string {
  return crypto.randomUUID();
}

/** Text as typed: trimmed, with runs of white space as one space. */
export function tidy(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

/** Text as the plan keeps it, by crew.rs's rules: tidied, without control characters or the marks that reorder text
 * unseen, and at most `max` characters. A project's name from a sheet is kept this way too. */
export function planText(text: string, max: number): string {
  const clean = tidy(text.replace(/[\p{Cc}\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/gu, " "));
  return [...clean].slice(0, max).join("").trim();
}

// The plan changed, never in place: what the Rust side saves is the whole new plan.

export function withPerson(plan: CrewPlan, person: CrewPerson): CrewPlan {
  const others = plan.people.filter((p) => p.id !== person.id);
  return { ...plan, people: [...others, person] };
}

/** Without the person, and without what they were on. */
export function withoutPerson(plan: CrewPlan, id: string): CrewPlan {
  return { ...plan, people: plan.people.filter((p) => p.id !== id), assignments: plan.assignments.filter((a) => a.person !== id) };
}

export function withAssignment(plan: CrewPlan, assignment: CrewAssignment): CrewPlan {
  const others = plan.assignments.filter((a) => a.id !== assignment.id);
  return { ...plan, assignments: [...others, assignment] };
}

/** An assignment carried `by` weeks and to `person`, or, `stretch`, made that much longer: never under a week, nor over
 * `MAX_WEEKS`. */
export function carried(
  a: CrewAssignment,
  { by, person = a.person, stretch = false }: { readonly by: number; readonly person?: string; readonly stretch?: boolean },
): CrewAssignment {
  return stretch ? { ...a, weeks: Math.min(MAX_WEEKS, Math.max(1, a.weeks + by)) } : { ...a, from: addWeeks(a.from, by), person };
}

export const sameAssignment = (a: CrewAssignment, b: CrewAssignment): boolean =>
  a.from === b.from && a.weeks === b.weeks && a.person === b.person;

export function withoutAssignment(plan: CrewPlan, id: string): CrewPlan {
  return { ...plan, assignments: plan.assignments.filter((a) => a.id !== id) };
}

/** A person's assignments on one project, in the order they start: for the project's own page. */
export function onProject(plan: CrewPlan, project: string): { readonly person: CrewPerson; readonly assignment: CrewAssignment }[] {
  const people = new Map(plan.people.map((p) => [p.id, p]));
  return plan.assignments
    .filter((a) => a.project === project)
    .flatMap((a) => {
      const person = people.get(a.person);
      return person ? [{ person, assignment: a }] : [];
    })
    .sort((x, y) => x.assignment.from.localeCompare(y.assignment.from) || x.person.name.localeCompare(y.person.name, "da"));
}

const textCell = (s: string): ExportCell => ({ kind: "text", text: s });
const row = (cells: readonly ExportCell[]): ExportRow => ({ cells, look: "plain" });

/** A week as a file says it, with its year, which a page leaves out: "Uge 51, 2026". */
function weekText(t: DesktopUi, monday: string): string {
  const { week, year } = isoWeek(monday);
  return fill(t.crew.weekYear, { week, year });
}

/** The most plans a sheet holds: a workbook's sheet takes 10 000 rows (omnie_files::xlsx_write::MAX_ROWS), with room
 * for its header and notes; a plan may hold 10 000 (crew.rs). Far beyond a builder's crew, and said where it cuts. */
export const PLANS_IN_A_SHEET = 9_000;

/** The crew plan as an export: every plan, by person and then week, and the weeks shown on the page, a row per person
 * with the projects they are on each week (two where they are on two). Leaves the computer only as the person saves
 * it. A plan whose person isn't on the crew (crew.rs refuses one) is left out, as on a project's page. */
export function crewReport(t: DesktopUi, plan: CrewPlan, start: string, count: number): Report {
  const people = byName(plan.people);
  const order = new Map(people.map((p, i) => [p.id, i]));
  const byId = new Map(people.map((p) => [p.id, p]));
  const all = plan.assignments
    .flatMap((a) => {
      const person = byId.get(a.person);
      return person ? [{ a, person }] : [];
    })
    .sort(
      (x, y) =>
        (order.get(x.a.person) ?? 0) - (order.get(y.a.person) ?? 0) ||
        x.a.from.localeCompare(y.a.from) ||
        x.a.project.localeCompare(y.a.project, "da", { numeric: true }),
    );
  const plans = all
    .slice(0, PLANS_IN_A_SHEET)
    .map(({ a, person }) =>
      row([
        textCell(person.name),
        person.role ? textCell(person.role) : null,
        textCell(a.project),
        a.projectName ? textCell(a.projectName) : null,
        textCell(weekText(t, a.from)),
        textCell(weekText(t, lastWeek(a))),
        { kind: "count", count: a.weeks },
      ]),
    );
  const weeks = weeksFrom(start, count);
  const grid = people.map((person) => {
    const theirs = plan.assignments.filter((a) => a.person === person.id);
    return row([
      textCell(person.name),
      person.role ? textCell(person.role) : null,
      ...weeks.map((w) => {
        const projects = [...new Set(theirs.filter((a) => holds(a, w)).map((a) => a.project))].sort((x, y) =>
          x.localeCompare(y, "da", { numeric: true }),
        );
        return projects.length > 0 ? textCell(projects.join(", ")) : null;
      }),
    ]);
  });
  const free = row([textCell(t.crew.free), null, ...freePerWeek(plan, start, count).map((n): ExportCell => ({ kind: "count", count: n }))]);
  const doubles = doubleBookings(plan, start, count).map((d) =>
    fill(t.crew.double, { name: d.person.name, week: isoWeek(d.week).week, projects: d.projects.join(", ") }),
  );
  const first = isoWeek(weeks[0] ?? start);
  const last = isoWeek(weeks.at(-1) ?? start);
  return {
    heading: [],
    tables: [
      {
        sheet: t.crew.sheetPlans,
        title: null,
        header: [t.crew.person, t.crew.trade, t.crew.project, t.crew.projectName, t.crew.firstWeek, t.crew.lastWeek, t.crew.weekCount],
        rows: plans,
        notes: all.length > plans.length ? [fill(t.crew.cutPlans, { shown: plans.length, count: all.length })] : [],
        freezeColumns: 1,
        reads: { lead: [0], quiet: [1, 2] },
      },
      {
        sheet: t.crew.sheetWeeks,
        title: fill(t.crew.weeksShown, { fromWeek: first.week, fromYear: first.year, toWeek: last.week, toYear: last.year }),
        header: [t.crew.person, t.crew.trade, ...weeks.map((w) => fill(t.crew.week, { week: isoWeek(w).week }))],
        rows: [...grid, { ...free, look: "strong" }],
        notes: [t.crew.freeNote, ...(doubles.length > 0 ? [t.crew.doubleTitle, ...doubles] : [])],
        freezeColumns: 2,
        reads: { lead: [0], quiet: [1] },
      },
    ],
  };
}
