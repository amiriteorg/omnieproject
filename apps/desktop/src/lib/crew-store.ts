import { EMPTY_CREW_PLAN, mergePlans, type SharedCrewPlan } from "@omnie/finance";
import { api, type CrewPlan } from "./ipc.ts";
import { CREW_PLAN_ROLES, type KeptCrew, type Records, type RecordsFailure } from "./records.ts";

// Where Bemanding keeps its plan. On the portal, and in the demo, it is the organization's one plan (ADR-0010 amendment 4):
// everyone in the office sees the same, and two who change different things at once both keep theirs. The desktop app, and
// a browser with no one signed in, keep one of their own (crew.rs, crew.json). A failure is thrown as its code, as every
// other command's is.

export interface CrewStore {
  /** The organization's, seen by the whole office; else this computer's own. */
  readonly shared: boolean;
  /** Whether the person's role may change it. */
  readonly writes: boolean;
  read(): Promise<CrewPlan>;
  /** Keeps `next`, which was made from `base`. What a colleague kept in between stays, with this change put into it; where
   * both changed the same thing, nothing is kept (`crew-changed`, `crew-changed-shared`). Answers the plan as it is kept now. */
  save(next: CrewPlan, base: CrewPlan): Promise<CrewPlan>;
}

/** This computer's own plan: one window, or one browser, writes it. */
export const localCrew: CrewStore = {
  shared: false,
  writes: true,
  read: () => api.crew(),
  save: (next, base) => api.crewSave(withRevision(next, base.revision)),
};

function withRevision({ revision: _, ...plan }: CrewPlan, revision: string | undefined): CrewPlan {
  return revision === undefined ? plan : { ...plan, revision };
}

/** The plan as the organization's store takes it. */
export const sharedPlan = (plan: CrewPlan): SharedCrewPlan => ({
  ...EMPTY_CREW_PLAN,
  people: plan.people.map(({ id, name, role, user }) => ({ id, name, role, user: user ?? null })),
  assignments: plan.assignments,
  away: plan.away ?? [],
});

const shown = ({ plan, revision }: KeptCrew): CrewPlan => ({
  people: plan.people,
  assignments: plan.assignments,
  away: plan.away,
  revision: String(revision),
});

/** What was changed from `base` to `mine`, put into `theirs`; null where they changed the same thing, or removed what it
 * needs. In a computer's own plan, still as that keeps one: no users, no days away. */
export function mergedCrew(base: CrewPlan, mine: CrewPlan, theirs: CrewPlan): CrewPlan | null {
  const merged = mergePlans(sharedPlan(base), sharedPlan(mine), sharedPlan(theirs));
  if (!merged) return null;
  const { people, assignments, away } = merged;
  return withRevision(
    theirs.away === undefined
      ? { people: people.map(({ id, name, role }) => ({ id, name, role })), assignments }
      : { people, assignments, away },
    theirs.revision,
  );
}

/** The code a failure is said by (`app.errors`). */
function code(failure: RecordsFailure, saving: boolean): string {
  switch (failure.code) {
    case "signed-out":
    case "organization-changed":
      return failure.code;
    case "unreadable":
      return "crew-unreadable-shared";
    case "forbidden":
      return "crew-forbidden";
    default:
      return saving ? "crew-not-saved-shared" : "crew-not-read";
  }
}

/** As many saves by others in between as one change is put into before it is given up. */
const TRIES = 4;

/** The organization's plan, for the role the person has in it. */
export function sharedCrew(records: Pick<Records, "crewPlan" | "keepCrewPlan">, role: string | null): CrewStore {
  return {
    shared: true,
    writes: role !== null && (CREW_PLAN_ROLES.write as readonly string[]).includes(role),
    async read() {
      const got = await records.crewPlan();
      if (!got.ok) throw code(got.failure, false);
      return shown(got.value);
    },
    async save(next, base) {
      let [from, mine] = [base, next];
      for (let i = 0; i < TRIES; i += 1) {
        const got = await records.keepCrewPlan(Number(from.revision ?? 0), sharedPlan(mine));
        if (!got.ok) throw code(got.failure, true);
        const theirs = shown(got.value.crew);
        if (got.value.kept) return theirs;
        const merged = mergedCrew(from, mine, theirs);
        if (!merged) throw "crew-changed-shared";
        [from, mine] = [theirs, merged];
      }
      throw "crew-changed-shared";
    },
  };
}

/** What Gå til finds a person by: who they are, never what they are on or when they are away. */
export async function crewNames(
  records: Pick<Records, "crewPlan" | "keepCrewPlan">,
  role: string | null,
): Promise<{ readonly id: string; readonly name: string }[]> {
  try {
    return (await sharedCrew(records, role).read()).people.map(({ id, name }) => ({ id, name }));
  } catch {
    return [];
  }
}
