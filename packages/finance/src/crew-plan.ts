import { type CalculationProblem, isObject, type Json, Reader } from "./calculation.ts";
import { isDate, type ProjectCrew } from "./hours.ts";
import { addDays } from "./settings.ts";

// The organization's one crew plan (Bemanding, ADR-0010 amendment 4): who works on which project in which weeks, and who is
// away. One plan and one list of people for the whole office, where each computer had its own; a person with a user in
// Omnie is there as that user, so a week planned on a project is also a week they may register hours on it (Timer).
//
// Away is "holiday" or "absent", and the days: never why. There is no field for a reason and no note, so illness can't be
// kept here (the owner's decision of 2026-12-22). What is over by more than a year is dropped at the next save.
//
// It is kept as it stands now, never as versions: a plan changes many times a day, and an old one says nothing but where
// people were.

export const CREW_PLAN_FORMAT = 1;

export const CREW_PLAN_LIMITS = {
  people: 500,
  assignments: 5000,
  away: 3000,
  /** The longest an assignment runs in one go: two years of weeks (crew.rs). */
  weeks: 104,
  name: 80,
  role: 60,
  project: 40,
  projectName: 200,
  /** Days away are forgotten this long after they end. */
  awayDays: 365,
  /** The longest one stretch away: a year and a day. */
  awayLength: 366,
} as const;

export type AwayKind = "holiday" | "absent";
export const AWAY_KINDS: readonly AwayKind[] = ["holiday", "absent"];

export interface PlanPerson {
  readonly id: string;
  readonly name: string;
  readonly role: string;
  /** Their user in Omnie, where they have one: then their name is that user's. */
  readonly user: string | null;
}
/** A person on a project for `weeks` weeks from the Monday `from`. */
export interface PlanAssignment {
  readonly id: string;
  readonly person: string;
  readonly project: string;
  readonly projectName: string;
  readonly from: string;
  readonly weeks: number;
}
/** A person away, from a day to a day, both included. */
export interface PlanAway {
  readonly id: string;
  readonly person: string;
  readonly kind: AwayKind;
  readonly from: string;
  readonly to: string;
}
export interface SharedCrewPlan {
  readonly format: typeof CREW_PLAN_FORMAT;
  readonly people: readonly PlanPerson[];
  readonly assignments: readonly PlanAssignment[];
  readonly away: readonly PlanAway[];
}

export const EMPTY_CREW_PLAN: SharedCrewPlan = { format: CREW_PLAN_FORMAT, people: [], assignments: [], away: [] };

type Refused = { readonly ok: false; readonly problems: readonly CalculationProblem[] };
export type ReadCrewPlan = { readonly ok: true; readonly plan: SharedCrewPlan } | Refused;

const PERSON = /^[A-Za-z0-9_-]{1,64}$/;
/** The marks that reorder text unseen, which a name here never holds (crew.rs). */
const REORDERING = /[؜‎‏‪-‮⁦-⁩]/;

export const isMonday = (day: string): boolean => isDate(day) && new Date(`${day}T00:00:00Z`).getUTCDay() === 1;

/** Reads a crew plan (parsed JSON). Every key is known, every ID once, everyone planned or away is one of its people, and
 * a user is one person. */
export function readCrewPlan(body: unknown): ReadCrewPlan {
  const r = new Reader();
  if (!isObject(body)) return { ok: false, problems: [{ path: "", problem: "unknown" }] };
  r.only(body, ["format", "people", "assignments", "away"], "");
  if (body.format !== CREW_PLAN_FORMAT) r.fail("format", body.format === undefined ? "missing" : "unknown");
  const seen = new Set<string>();
  const id = (o: Json, path: string): string => {
    const v = o.id;
    if (typeof v !== "string" || !PERSON.test(v)) {
      r.fail(`${path}id`, v === undefined ? "missing" : "not-text");
      return "";
    }
    if (seen.has(v)) r.fail(`${path}id`, "duplicate");
    seen.add(v);
    return v;
  };
  const words = (o: Json, key: string, path: string, max: number, required: boolean): string => {
    const v = r.text(o, key, path, max);
    if (REORDERING.test(v)) r.fail(`${path}${key}`, "not-text");
    if (required && v === "" && typeof o[key] === "string") r.fail(`${path}${key}`, "missing");
    return v;
  };
  const day = (o: Json, key: string, path: string, monday = false): string => {
    const v = o[key];
    if (typeof v === "string" && isDate(v) && (!monday || isMonday(v))) return v;
    r.fail(`${path}${key}`, v === undefined ? "missing" : "out-of-range");
    return "";
  };
  const rows = (key: "people" | "assignments" | "away"): [Json, string][] =>
    r.list(body, key, "", CREW_PLAN_LIMITS[key]).flatMap((raw, i): [Json, string][] => {
      if (isObject(raw)) return [[raw, `${key}.${i}.`]];
      r.fail(`${key}.${i}`, "unknown");
      return [];
    });

  const users = new Set<string>();
  const people = rows("people").map(([o, path]): PlanPerson => {
    r.only(o, ["id", "name", "role", "user"], path);
    const { user } = o;
    if (user !== null && (typeof user !== "string" || !PERSON.test(user))) {
      r.fail(`${path}user`, user === undefined ? "missing" : "not-text");
    } else if (user !== null) {
      if (users.has(user)) r.fail(`${path}user`, "duplicate");
      users.add(user);
    }
    return {
      id: id(o, path),
      name: words(o, "name", path, CREW_PLAN_LIMITS.name, true),
      role: words(o, "role", path, CREW_PLAN_LIMITS.role, false),
      user: typeof user === "string" ? user : null,
    };
  });
  const known = new Set(people.map((p) => p.id));
  const who = (o: Json, path: string): string => {
    if (typeof o.person === "string" && known.has(o.person)) return o.person;
    r.fail(`${path}person`, o.person === undefined ? "missing" : "unknown");
    return "";
  };
  const assignments = rows("assignments").map(([o, path]): PlanAssignment => {
    r.only(o, ["id", "person", "project", "projectName", "from", "weeks"], path);
    const { weeks } = o;
    if (!Number.isInteger(weeks) || (weeks as number) < 1 || (weeks as number) > CREW_PLAN_LIMITS.weeks) {
      r.fail(`${path}weeks`, weeks === undefined ? "missing" : "out-of-range");
    }
    return {
      id: id(o, path),
      person: who(o, path),
      project: words(o, "project", path, CREW_PLAN_LIMITS.project, true),
      projectName: words(o, "projectName", path, CREW_PLAN_LIMITS.projectName, false),
      from: day(o, "from", path, true),
      weeks: weeks as number,
    };
  });
  const away = rows("away").map(([o, path]): PlanAway => {
    r.only(o, ["id", "person", "kind", "from", "to"], path);
    if (!AWAY_KINDS.includes(o.kind as AwayKind)) r.fail(`${path}kind`, o.kind === undefined ? "missing" : "unknown");
    const from = day(o, "from", path);
    const to = day(o, "to", path);
    if (from !== "" && to !== "" && (to < from || addDays(from, CREW_PLAN_LIMITS.awayLength - 1) < to)) r.fail(`${path}to`, "out-of-range");
    return { id: id(o, path), person: who(o, path), kind: o.kind as AwayKind, from, to };
  });
  if (r.problems.length > 0) return { ok: false, problems: r.problems };
  return { ok: true, plan: { format: CREW_PLAN_FORMAT, people, assignments, away } };
}

/** The plan without the days away that ended more than a year before `today`: they are kept no longer than they serve. */
export function forgetAway(plan: SharedCrewPlan, today: string): SharedCrewPlan {
  const since = addDays(today, -CREW_PLAN_LIMITS.awayDays);
  const away = plan.away.filter((a) => a.to >= since);
  return away.length === plan.away.length ? plan : { ...plan, away };
}

const sameName = (a: string, b: string) => a.trim().toLocaleLowerCase("da") === b.trim().toLocaleLowerCase("da");

/** The plan with every one of the organization's fitters (`users`) among its people, under the name their user has. One
 * already there by that name, the only one, becomes that user, with what they are planned on; the others are added. Someone
 * whose user is gone stays, as a name. The same plan where nothing differed. */
export function withUsers(plan: SharedCrewPlan, users: readonly { readonly user: string; readonly name: string }[]): SharedCrewPlan {
  const current = new Set(users.map((u) => u.user));
  let changed = plan.people.some((p) => p.user !== null && !current.has(p.user));
  const people = plan.people.map((p) => (p.user !== null && !current.has(p.user) ? { ...p, user: null } : p));
  for (const u of users) {
    const name = [...u.name.trim()].slice(0, CREW_PLAN_LIMITS.name).join("").trim();
    if (name === "") continue;
    const at = people.findIndex((p) => p.user === u.user);
    const there = people[at];
    if (there) {
      if (there.name !== name) {
        people[at] = { ...there, name };
        changed = true;
      }
      continue;
    }
    const namesakes = people.filter((p) => p.user === null && sameName(p.name, name));
    const only = namesakes.length === 1 && users.filter((o) => sameName(o.name, name)).length === 1 ? namesakes[0] : undefined;
    if (only) people[people.indexOf(only)] = { ...only, name, user: u.user };
    // Their own ID as a user, so two pages that add them at once add the same person.
    else if (people.length < CREW_PLAN_LIMITS.people && !people.some((p) => p.id === u.user)) {
      people.push({ id: u.user, name, role: "", user: u.user });
    } else continue;
    changed = true;
  }
  return changed ? { ...plan, people } : plan;
}

/** Whether the plan has this user on the project on `day`: the week it falls in. */
export function plannedOn(plan: SharedCrewPlan, user: string, project: string, day: string): boolean {
  return plannedOf(plan, user).some((a) => a.project === project && a.from <= day && day <= a.to);
}

/** What the plan has this user on, each with its last day, in the order they start. */
export function plannedOf(plan: SharedCrewPlan, user: string): (PlanAssignment & { readonly to: string })[] {
  const me = plan.people.find((p) => p.user === user);
  return me === undefined
    ? []
    : plan.assignments
        .filter((a) => a.person === me.id)
        .map((a) => ({ ...a, to: addDays(a.from, a.weeks * 7 - 1) }))
        .sort((a, b) => a.from.localeCompare(b.from) || a.project.localeCompare(b.project, "da", { numeric: true }));
}

/** A project a person may register hours on, from a day to a day (`to` null: no last day yet). */
export interface WorkDays {
  readonly project: string;
  readonly projectName: string;
  readonly from: string;
  readonly to: string | null;
}

const later = (a: string, b: string): string => [a, b].sort()[1] as string;

/** The projects a user is on, by the projects' own crews and by the crew plan, each run of days once: days that touch or
 * overlap are one run. By project, then day. */
export function workOf(
  user: string,
  crews: readonly { readonly project: string; readonly crew: ProjectCrew }[],
  plan: SharedCrewPlan,
): WorkDays[] {
  const all: WorkDays[] = [
    ...crews.flatMap(({ project, crew }) =>
      crew.people.filter((p) => p.user === user).map((p) => ({ project, projectName: crew.projectName, from: p.from, to: p.to })),
    ),
    ...plannedOf(plan, user).map(({ project, projectName, from, to }) => ({ project, projectName, from, to })),
  ].sort((a, b) => a.project.localeCompare(b.project, "da", { numeric: true }) || a.from.localeCompare(b.from));
  const out: WorkDays[] = [];
  for (const w of all) {
    const last = out.at(-1);
    if (last?.project === w.project && (last.to === null || w.from <= addDays(last.to, 1))) {
      const to = last.to === null || w.to === null ? null : later(last.to, w.to);
      out[out.length - 1] = { ...last, projectName: last.projectName || w.projectName, to };
    } else out.push(w);
  }
  return out;
}

/** What was changed here, put into the plan a colleague saved in between: `base` is what both began from. Each person,
 * assignment and absence stands alone, so two changing different ones both keep theirs. Null where both changed the same
 * one differently, or one was removed that the other still needs: then a person decides. */
export function mergePlans(base: SharedCrewPlan, mine: SharedCrewPlan, theirs: SharedCrewPlan): SharedCrewPlan | null {
  const merge = <T extends { readonly id: string }>(b: readonly T[], m: readonly T[], t: readonly T[]): readonly T[] | null => {
    const was = new Map(b.map((x) => [x.id, x]));
    const now = new Map(m.map((x) => [x.id, x]));
    const out = new Map(t.map((x) => [x.id, x]));
    for (const id of new Set([...was.keys(), ...now.keys()])) {
      const [before, after, other] = [was.get(id), now.get(id), out.get(id)];
      if (same(before, after) || same(after, other)) continue;
      if (!same(before, other)) return null;
      if (after) out.set(id, after);
      else out.delete(id);
    }
    // In the order of the plan changed, so an undo gives back the very plan it was; what a colleague added comes after.
    return [...new Set([...m, ...t].map((x) => x.id))].flatMap((id) => out.get(id) ?? []);
  };
  const people = merge(base.people, mine.people, theirs.people);
  const assignments = merge(base.assignments, mine.assignments, theirs.assignments);
  const away = merge(base.away, mine.away, theirs.away);
  if (!people || !assignments || !away) return null;
  const known = new Set(people.map((p) => p.id));
  if ([...assignments, ...away].some((a) => !known.has(a.person))) return null;
  return { format: CREW_PLAN_FORMAT, people, assignments, away };
}

/** The same entry: both missing, or every field alike, in whatever order it was written. */
function same(a: object | undefined, b: object | undefined): boolean {
  if (a === undefined || b === undefined) return a === b;
  const [x, y] = [Object.entries(a), new Map(Object.entries(b))];
  return x.length === y.size && x.every(([k, v]) => y.get(k) === v);
}
