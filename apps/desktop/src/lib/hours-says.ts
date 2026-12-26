import { addDays, type Period } from "@omnie/finance";
import { type DesktopUi, fill, type Lang, LOCALES } from "@omnie/localization";
import { dayHours, type PersonMonth } from "./team-hours.ts";

// Timer thinks out loud (DESIGN.md; place 7 of docs/plans/thinking-out-loud.md): the period's hours, approved and waiting,
// and its deadline; days taken across the grid, their hours. Hours are counted in quarters, whole numbers, so every sum
// is exact.

/** Days taken across the period's grid, from and to inclusive ("YYYY-MM-DD"). */
export interface DaySpan {
  readonly from: string;
  readonly to: string;
}

/** The days of a span, in order. */
export function spanDays(span: DaySpan): string[] {
  const out: string[] = [];
  for (let d = span.from; d <= span.to; d = addDays(d, 1)) out.push(d);
  return out;
}

/** The span's hours in quarters: each person's (by their ID), in all, and how many people have any. */
export function spanHours(
  people: readonly PersonMonth[],
  span: DaySpan,
): { readonly total: number; readonly byPerson: ReadonlyMap<string, number>; readonly people: number } {
  const days = spanDays(span);
  const byPerson = new Map(people.map((p) => [p.person, days.reduce((a, d) => a + dayHours(p, d), 0)] as const));
  const all = [...byPerson.values()];
  return { total: all.reduce((a, q) => a + q, 0), byPerson, people: all.filter((q) => q > 0).length };
}

/** Quarters as they are read: 30 is "7,5", 4960 "1.240"; "7.5" and "1,240" in English. */
export const saidHours = (lang: Lang, q: number): string =>
  new Intl.NumberFormat(LOCALES[lang], { maximumFractionDigits: 2, useGrouping: "always" }).format(q / 4);

const hours = (t: DesktopUi, lang: Lang, q: number) => fill(t.hours.unit, { hours: saidHours(lang, q) });
const at = (date: string) => new Date(`${date}T00:00:00Z`);
const dayMonth = (lang: Lang, date: string) =>
  new Intl.DateTimeFormat(LOCALES[lang], { day: "numeric", month: "long", timeZone: "UTC" }).format(at(date));
/** Days in words, as the platform writes a range: "3.–9. december", "December 3 – 9", one day as itself. */
export const daySpanText = (lang: Lang, span: DaySpan): string =>
  new Intl.DateTimeFormat(LOCALES[lang], { day: "numeric", month: "long", timeZone: "UTC" }).formatRange(at(span.from), at(span.to));
const capital = (text: string) => text.charAt(0).toLocaleUpperCase() + text.slice(1);

/** The sentence. With days taken, their hours and from how many people. Otherwise the period's: open, its hours so far
 * and when it can be approved; over, its hours approved and waiting and the deadline, or that it is all approved. */
export function hoursSays(
  t: DesktopUi,
  lang: Lang,
  at: { readonly name: string; readonly period: Period; readonly due: string; readonly today: string },
  people: readonly PersonMonth[],
  span: DaySpan | null = null,
): string {
  const s = t.teamHours.says;
  if (span) {
    const got = spanHours(people, span);
    const days = capital(daySpanText(lang, span));
    if (got.total === 0) return fill(s.spanNone, { span: days });
    return fill(got.people === 1 ? s.spanOne : s.span, { span: days, hours: hours(t, lang, got.total), count: got.people });
  }
  const period = capital(at.name);
  const total = people.reduce((a, p) => a + p.total, 0);
  if (total === 0) return fill(s.none, { period });
  if (at.today <= at.period.to) {
    return fill(s.open, {
      period,
      hours: hours(t, lang, total),
      from: dayMonth(lang, addDays(at.period.to, 1)),
      date: dayMonth(lang, at.due),
    });
  }
  const approved = people.reduce((a, p) => a + (p.approved ? p.total : 0), 0);
  const waiting = total - approved;
  if (waiting === 0) return fill(s.all, { period, hours: hours(t, lang, total) });
  const late = at.today > at.due;
  const figures = { period, approved: hours(t, lang, approved), waiting: hours(t, lang, waiting), date: dayMonth(lang, at.due) };
  return fill(approved === 0 ? (late ? s.late : s.waiting) : late ? s.lateSome : s.waitingSome, figures);
}
