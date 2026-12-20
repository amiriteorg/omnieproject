import { type CrewMember, type Dec, type ProjectCrew, parseDecimal } from "@omnie/finance";
import { amountOf } from "./finances.ts";
import type { Finances, HoursPlan } from "./ipc.ts";
import type { Fitter } from "./records.ts";

// Montører (module 7): a project's crew as its page keeps it, the `crew` record's body (@omnie/finance's readCrew): who is
// on the project, from which day to which. Each change is a whole new crew, so Fortryd is the one before. The portal's
// rules are kept here too, so a change the portal would refuse is never offered: a person once, their first day on or
// before their last. Who is on it now, who is to come and who has left, said apart. Not the Bemanding crew plan (crew.ts),
// which plans weeks on the computer; this is who registers hours on the project.

export const newCrew = (projectName: string): ProjectCrew => ({ format: 1, projectName, people: [], note: "" });

/** Where a person stands on `today`: on the project, to come, or left. */
export type Standing = "on" | "ahead" | "left";
export const standing = (m: CrewMember, today: string): Standing =>
  m.from > today ? "ahead" : m.to !== null && m.to < today ? "left" : "on";

/** The crew with `person` on it from `from`: new, or back from where they left (their first day kept, their last opened). */
export function withPerson(crew: ProjectCrew, person: Fitter, from: string): ProjectCrew {
  const there = crew.people.find((p) => p.user === person.user);
  if (there) {
    return {
      ...crew,
      people: crew.people.map((p) => (p.user === person.user ? { ...p, to: null, from: p.from <= from ? p.from : from } : p)),
    };
  }
  return { ...crew, people: [...crew.people, { user: person.user, name: person.name, from, to: null }] };
}

/** The crew with `user`'s last day `to` (never before their first: then it is their first). */
export const ending = (crew: ProjectCrew, user: string, to: string): ProjectCrew => ({
  ...crew,
  people: crew.people.map((p) => (p.user === user ? { ...p, to: to < p.from ? p.from : to } : p)),
});

/** The crew without `user`: for one put on by mistake, who has no hours on the project. */
export const without = (crew: ProjectCrew, user: string): ProjectCrew => ({ ...crew, people: crew.people.filter((p) => p.user !== user) });

/** The crew's people in the order the panel lists them: on the project, to come, then left (the latest to leave first);
 * each group by name. */
export function listed(crew: ProjectCrew, today: string): CrewMember[] {
  const order: Record<Standing, number> = { on: 0, ahead: 1, left: 2 };
  return [...crew.people].sort(
    (a, b) =>
      order[standing(a, today)] - order[standing(b, today)] ||
      (standing(a, today) === "left" ? (b.to ?? "").localeCompare(a.to ?? "") : 0) ||
      a.name.localeCompare(b.name, "da"),
  );
}

/** The fitters who could be put on: not on the project now or to come (one who left can come back). */
export const addable = (fitters: readonly Fitter[], crew: ProjectCrew | null, today: string): Fitter[] =>
  fitters.filter((f) => {
    const there = crew?.people.find((p) => p.user === f.user);
    return !there || standing(there, today) === "left";
  });

/** A share of a figure, as a percentage to the whole: null where there is no whole to share. */
export function shareOf(part: string, whole: string | null): Dec | null {
  if (whole === null) return null;
  const w = parseDecimal(whole);
  return w.isZero() || w.isNegative() ? null : parseDecimal(part).div(w).times(100);
}

/** The Budgetark's budget for in-house labour: its labour block's total, where it has one such block. */
export function labourBudget(finances: Finances | undefined): string | null {
  const labour = finances?.groups.filter((g) => g.kind === "labour") ?? [];
  const only = labour.length === 1 ? labour[0] : undefined;
  return only ? amountOf(only.total.budget) : null;
}

/** The Budgetark's budgeted hours (its Timeregistrering), where it says them. */
export const budgetHours = (hours: HoursPlan | null | undefined): string | null => (hours?.budget ? amountOf(hours.budget) : null);
