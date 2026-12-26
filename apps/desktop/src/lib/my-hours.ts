import { type Lang, LOCALES } from "@omnie/localization";
import type { Work } from "./records.ts";

// Mine timer (module 7): a fitter's month of hours as the page works on it. Hours are counted in quarters of an hour, whole
// numbers, so adding them up is exact; they are kept as the decimal the portal reads ("7.5", "7.25"), to the quarter
// hour, above 0, at most 24 a day (@omnie/finance's readTimesheet). A day is a date, YYYY-MM-DD, in Copenhagen, as the
// portal says what today is.

export interface Line {
  readonly project: string;
  readonly hours: string;
  readonly note: string;
}

export interface Day {
  readonly date: string;
  readonly lines: readonly Line[];
}

/** A person's month, as the portal keeps it (the `figures` it adds are left off: it works them out again). */
export interface Sheet {
  readonly format: 1;
  readonly person: string;
  readonly name: string;
  readonly month: string;
  readonly days: readonly Day[];
  readonly note: string;
}

/** A day's hours at most, in quarters: 24 hours. */
export const DAY_QUARTERS = 96;
/** A day longer than this many hours is asked about (never refused): a long day is often a typing slip. */
export const LONG_DAY = 12;
/** Lines on one day, as the portal takes them. */
export const DAY_LINES = 12;

const DAY_MS = 86_400_000;
const ms = (date: string) => Date.parse(`${date}T00:00:00Z`);
const iso = (at: number) => new Date(at).toISOString().slice(0, 10);

/** Today in Copenhagen, YYYY-MM-DD: the day the portal says it is. */
export function copenhagenDay(at: Date): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Copenhagen", year: "numeric", month: "2-digit", day: "2-digit" }).format(at);
}

/** Hours as quarters: "7.5" is 30. The text is the portal's, so a whole number of quarters. */
export const quarters = (hours: string): number => Math.round(Number(hours) * 4);

/** Quarters as the decimal the portal reads: 30 is "7.5", 29 "7.25", 32 "8". */
export function hoursOf(q: number): string {
  const whole = Math.floor(q / 4);
  const rest = q % 4;
  return rest === 0 ? String(whole) : `${whole}.${["", "25", "5", "75"][rest]}`;
}

/** Quarters as they are read: 30 is "7,5", 4960 "1.240"; "7.5" and "1,240" in English. */
export const saidHours = (lang: Lang, q: number): string =>
  new Intl.NumberFormat(LOCALES[lang], { maximumFractionDigits: 2, useGrouping: "always" }).format(q / 4);

/** What the person typed, as quarters: "7,5", "7.5", "7½" and "7:30" all mean half past seven hours; anything else is
 * rounded to the nearest quarter, which the field then shows. Empty is none (0). Null where it isn't hours of a day. */
export function parseHours(text: string): number | null {
  const said = text
    .trim()
    .replace(/\s+/g, "")
    .replace(/t(imer)?$|h(ours?)?$/i, "");
  if (said === "") return 0;
  let hours: number;
  const clock = /^(\d{1,2}):(\d{1,2})$/.exec(said);
  if (clock) {
    const minutes = Number(clock[2]);
    if (minutes > 59) return null;
    hours = Number(clock[1]) + minutes / 60;
  } else {
    const half = /^(\d{0,2})½$/.exec(said);
    const plain = /^\d{1,2}([.,]\d+)?$|^[.,]\d+$/.test(said) ? Number(said.replace(",", ".")) : Number.NaN;
    hours = half ? Number(half[1] || "0") + 0.5 : plain;
  }
  if (!Number.isFinite(hours) || hours < 0) return null;
  const q = Math.round(hours * 4);
  return q > DAY_QUARTERS ? null : q;
}

/** Every day of a month, YYYY-MM. */
export function monthDays(month: string): string[] {
  const [y, m] = [Number(month.slice(0, 4)), Number(month.slice(5, 7))];
  const count = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return Array.from({ length: count }, (_, i) => `${month}-${String(i + 1).padStart(2, "0")}`);
}

/** The month `by` months from `month`. */
export function addMonths(month: string, by: number): string {
  const [y, m] = [Number(month.slice(0, 4)), Number(month.slice(5, 7))];
  return new Date(Date.UTC(y, m - 1 + by, 1)).toISOString().slice(0, 7);
}

export const addDays = (date: string, by: number): string => iso(ms(date) + by * DAY_MS);

/** Monday 0 … Sunday 6. */
export const weekday = (date: string): number => (new Date(ms(date)).getUTCDay() + 6) % 7;

/** The week's number (ISO 8601: the week with the year's first Thursday is 1), for the week `date` is in. */
export function weekNumber(date: string): number {
  const thursday = ms(date) + (3 - weekday(date)) * DAY_MS;
  const year = new Date(thursday).getUTCFullYear();
  return Math.floor((thursday - Date.UTC(year, 0, 1)) / DAY_MS / 7) + 1;
}

/** The week `date` is in, Monday to Sunday. */
export function weekOf(date: string): string[] {
  const monday = addDays(date, -weekday(date));
  return Array.from({ length: 7 }, (_, i) => addDays(monday, i));
}

/** The projects the person is on that day, each once: on its list of fitters and in the crew plan too is one project. */
export const onDay = (work: readonly Work[], date: string): Work[] => {
  const on = work.filter((w) => w.from <= date && (w.to === null || date <= w.to));
  return on.filter((w, i) => on.findIndex((x) => x.project === w.project) === i);
};

export const dayOf = (sheet: Sheet | null, date: string): Day | undefined => sheet?.days.find((d) => d.date === date);

export const dayQuarters = (day: Day | undefined): number => (day ? day.lines.reduce((a, l) => a + quarters(l.hours), 0) : 0);

/** The hours of the days given (or the whole month), in quarters. */
export function sheetQuarters(sheet: Sheet | null, dates?: readonly string[]): number {
  if (!sheet) return 0;
  const only = dates ? new Set(dates) : null;
  return sheet.days.reduce((a, d) => (only === null || only.has(d.date) ? a + dayQuarters(d) : a), 0);
}

/** The month's hours by project, in quarters, most first. */
export function byProject(sheet: Sheet | null): { readonly project: string; readonly quarters: number }[] {
  const totals = new Map<string, number>();
  for (const day of sheet?.days ?? []) for (const l of day.lines) totals.set(l.project, (totals.get(l.project) ?? 0) + quarters(l.hours));
  return [...totals].map(([project, q]) => ({ project, quarters: q })).sort((a, b) => b.quarters - a.quarters);
}

export function emptySheet(person: string, name: string, month: string): Sheet {
  return { format: 1, person, name, month, days: [], note: "" };
}

/** The sheet with the day's lines as given: a day with none is left out, the days kept in order. */
export function withDay(sheet: Sheet, date: string, lines: readonly Line[]): Sheet {
  const others = sheet.days.filter((d) => d.date !== date);
  const days = lines.length > 0 ? [...others, { date, lines }] : others;
  return { ...sheet, days: days.sort((a, b) => a.date.localeCompare(b.date)) };
}

/** The sheet with one project's hours on a day set (in quarters; 0 takes the line away), its note kept. */
export function withHours(sheet: Sheet, date: string, project: string, q: number): Sheet {
  const lines = dayOf(sheet, date)?.lines ?? [];
  const had = lines.find((l) => l.project === project);
  const next =
    q <= 0
      ? lines.filter((l) => l.project !== project)
      : had
        ? lines.map((l) => (l.project === project ? { ...l, hours: hoursOf(q) } : l))
        : [...lines, { project, hours: hoursOf(q), note: "" }];
  return withDay(sheet, date, next);
}

/** The sheet with a line's note set; a note on a project with no hours that day waits for its hours (it isn't kept). */
export function withNote(sheet: Sheet, date: string, project: string, note: string): Sheet {
  const lines = dayOf(sheet, date)?.lines ?? [];
  if (!lines.some((l) => l.project === project)) return sheet;
  return withDay(
    sheet,
    date,
    lines.map((l) => (l.project === project ? { ...l, note } : l)),
  );
}

/** The latest day before `date` with hours, in this month's sheet or the one before: what "the same as last time" copies. */
export function lastFilled(date: string, sheets: readonly (Sheet | null)[]): Day | null {
  let best: Day | null = null;
  for (const sheet of sheets) {
    for (const day of sheet?.days ?? []) {
      if (day.date < date && day.lines.length > 0 && (best === null || day.date > best.date)) best = day;
    }
  }
  return best;
}

/** A day's lines copied to `date`: those on projects the person is on then, their notes left behind (a note is about its
 * day). */
export const copied = (from: Day, date: string, work: readonly Work[]): Line[] => {
  const on = new Set(onDay(work, date).map((w) => w.project));
  return from.lines.filter((l) => on.has(l.project)).map((l) => ({ ...l, note: "" }));
};

/** The hours the person usually works in a day, in quarters: the most common day total in the sheets (the longer of two
 * as common), 7.5 hours where there is none yet. What the first press of + on an empty day offers. */
export function usualDay(sheets: readonly (Sheet | null)[]): number {
  const counts = new Map<number, number>();
  for (const sheet of sheets) for (const day of sheet?.days ?? []) counts.set(dayQuarters(day), (counts.get(dayQuarters(day)) ?? 0) + 1);
  let best = 30;
  let seen = 0;
  for (const [q, n] of counts) {
    if (q > 0 && (n > seen || (n === seen && q > best))) {
      best = q;
      seen = n;
    }
  }
  return best;
}

/** What Omnie sees in a month that the person should look at, each with what fixes it: hours on a project the person
 * isn't on that day (the portal won't keep them: remove the line), a day over 12 hours (often a slip: check it), hours on
 * a day still to come (the portal won't keep them). */
export type Flaw =
  | { readonly kind: "not-on"; readonly date: string; readonly project: string }
  | { readonly kind: "long-day"; readonly date: string; readonly quarters: number }
  | { readonly kind: "ahead"; readonly date: string };

export function flaws(sheet: Sheet | null, work: readonly Work[], today: string): Flaw[] {
  const found: Flaw[] = [];
  for (const day of sheet?.days ?? []) {
    if (day.lines.length === 0) continue;
    if (day.date > today) found.push({ kind: "ahead", date: day.date });
    const on = new Set(onDay(work, day.date).map((w) => w.project));
    for (const line of day.lines) if (!on.has(line.project)) found.push({ kind: "not-on", date: day.date, project: line.project });
    const q = dayQuarters(day);
    if (q > LONG_DAY * 4) found.push({ kind: "long-day", date: day.date, quarters: q });
  }
  return found;
}

/** The person's changes on top of what the portal has now: the newest sheet, with the days the person changed (`touched`)
 * as they left them. What a save that met someone else's change saves instead, once the person has looked. */
export function merged(newest: Sheet, mine: Sheet, touched: ReadonlySet<string>): Sheet {
  let sheet = newest;
  for (const date of touched) sheet = withDay(sheet, date, dayOf(mine, date)?.lines ?? []);
  return sheet;
}

/** The days whose hours or notes differ between what is saved (`saved`, null where nothing is) and `sheet`. */
export function changedDays(saved: Sheet | null, sheet: Sheet): string[] {
  const dates = new Set([...(saved?.days ?? []), ...sheet.days].map((d) => d.date));
  return [...dates]
    .filter((date) => JSON.stringify(dayOf(saved, date)?.lines ?? []) !== JSON.stringify(dayOf(sheet, date)?.lines ?? []))
    .sort();
}

/** Whether two sheets say the same hours and notes. */
export function sameDays(a: Sheet | null, b: Sheet | null): boolean {
  return JSON.stringify(a?.days ?? []) === JSON.stringify(b?.days ?? []);
}

/** A timesheet as the portal gave it (with its figures), as the page works on it; null where it isn't one. */
export function sheetFrom(body: unknown): Sheet | null {
  if (typeof body !== "object" || body === null) return null;
  const b = body as Partial<Sheet>;
  if (typeof b.person !== "string" || typeof b.month !== "string" || !Array.isArray(b.days)) return null;
  return {
    format: 1,
    person: b.person,
    name: typeof b.name === "string" ? b.name : "",
    month: b.month,
    days: (b.days as readonly Day[]).map((d) => ({
      date: d.date,
      lines: d.lines.map((l) => ({ project: l.project, hours: l.hours, note: l.note ?? "" })),
    })),
    note: typeof b.note === "string" ? b.note : "",
  };
}
