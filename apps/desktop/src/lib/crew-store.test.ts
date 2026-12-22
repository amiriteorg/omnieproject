import { mergePlans, type SharedCrewPlan } from "@omnie/finance";
import { describe, expect, it } from "vitest";
import { mergedCrew, sharedCrew, sharedPlan } from "./crew-store.ts";
import type { CrewPlan } from "./ipc.ts";
import type { KeptCrew, Records, Result } from "./records.ts";

const ida = { id: "p1", name: "Ida Holm", role: "Tømrer", user: null };
const bo = { id: "p2", name: "Bo Lind", role: "", user: "u-bo" };
const on = (id: string, person: string, project: string, from = "2027-03-08", weeks = 2) => ({
  id,
  person,
  project,
  projectName: "",
  from,
  weeks,
});
const empty: SharedCrewPlan = { format: 1, people: [ida, bo], assignments: [], away: [] };

/** A store of one plan, as the portal keeps it: refused, with theirs, from any revision but the newest. `before` runs ahead
 * of each save, as a colleague's would. */
function portal(start: SharedCrewPlan, before: (now: KeptCrew, save: number) => SharedCrewPlan | null = () => null) {
  let now: KeptCrew = { plan: start, revision: 1, at: null, byName: null };
  let saves = 0;
  const records: Pick<Records, "crewPlan" | "keepCrewPlan"> = {
    crewPlan: () => Promise.resolve({ ok: true, value: now }),
    keepCrewPlan(revision, plan) {
      saves += 1;
      const other = before(now, saves);
      if (other) now = { ...now, plan: other, revision: now.revision + 1 };
      if (revision !== now.revision) return Promise.resolve({ ok: true, value: { kept: false, crew: now } });
      now = { ...now, plan, revision: revision + 1 };
      return Promise.resolve({ ok: true, value: { kept: true, crew: now } });
    },
  };
  return { records, now: () => now, saves: () => saves };
}
const put = (plan: CrewPlan, a: ReturnType<typeof on>): CrewPlan => ({ ...plan, assignments: [...plan.assignments, a] });

describe("the shared crew plan, from the page", () => {
  it("is kept from the revision it was read at", async () => {
    const p = portal(empty);
    const store = sharedCrew(p.records, "management");
    const base = await store.read();
    expect(base.revision).toBe("1");
    const saved = await store.save(put(base, on("a1", "p1", "036")), base);
    expect(saved.revision).toBe("2");
    expect(p.now().plan.assignments).toEqual([on("a1", "p1", "036")]);
  });

  it("puts a change into what a colleague saved in between: both stay", async () => {
    const p = portal(empty, (now, save) => (save === 1 ? { ...now.plan, assignments: [on("theirs", "p2", "038")] } : null));
    const store = sharedCrew(p.records, "finance");
    const base = await store.read();
    const saved = await store.save(put(base, on("mine", "p1", "036")), base);
    expect(saved.assignments.map((a) => a.id).sort()).toEqual(["mine", "theirs"]);
    expect(p.saves()).toBe(2);
  });

  it("keeps nothing where both changed the same assignment, or a colleague removed the person", async () => {
    const start = { ...empty, assignments: [on("a1", "p1", "036")] };
    const longer = portal(start, (now, save) => (save === 1 ? { ...now.plan, assignments: [on("a1", "p1", "036", undefined, 9)] } : null));
    const a = sharedCrew(longer.records, "management");
    const base = await a.read();
    await expect(a.save({ ...base, assignments: [on("a1", "p1", "036", undefined, 3)] }, base)).rejects.toBe("crew-changed-shared");
    expect(longer.now().plan.assignments[0]?.weeks).toBe(9);

    const gone = portal(empty, (now, save) => (save === 1 ? { ...now.plan, people: [bo] } : null));
    const b = sharedCrew(gone.records, "management");
    const from = await b.read();
    await expect(b.save(put(from, on("a2", "p1", "036")), from)).rejects.toBe("crew-changed-shared");
  });

  it("gives up after four saves by others in a row", async () => {
    const p = portal(empty, (now, save) => ({ ...now.plan, assignments: [...now.plan.assignments, on(`t${save}`, "p2", String(save))] }));
    const store = sharedCrew(p.records, "management");
    const base = await store.read();
    await expect(store.save(put(base, on("mine", "p1", "036")), base)).rejects.toBe("crew-changed-shared");
    expect(p.saves()).toBe(4);
  });

  it("is changed by who runs the projects and finance; sales only read it", () => {
    const { records } = portal(empty);
    expect(["management", "finance", "project-manager", "sales", "auditor", null].map((r) => sharedCrew(records, r).writes)).toEqual([
      true,
      true,
      true,
      false,
      false,
      false,
    ]);
  });

  it("says why it couldn't", async () => {
    const failing = (code: "network" | "unreadable" | "signed-out" | "forbidden") => {
      const no = <T>(): Promise<Result<T>> => Promise.resolve({ ok: false, failure: { code } });
      return sharedCrew({ crewPlan: () => no(), keepCrewPlan: () => no() }, "management");
    };
    await expect(failing("network").read()).rejects.toBe("crew-not-read");
    await expect(failing("network").save({ people: [], assignments: [] }, { people: [], assignments: [] })).rejects.toBe(
      "crew-not-saved-shared",
    );
    await expect(failing("unreadable").read()).rejects.toBe("crew-unreadable-shared");
    await expect(failing("signed-out").read()).rejects.toBe("signed-out");
    await expect(failing("forbidden").read()).rejects.toBe("crew-forbidden");
  });
});

describe("a change taken back", () => {
  const was: CrewPlan = { people: [ida, bo], assignments: [on("a1", "p1", "036")], away: [], revision: "4" };
  const done: CrewPlan = { ...was, assignments: [on("a1", "p1", "036", "2027-03-15")], revision: "5" };

  it("undoes that change alone, in the plan as it is now", () => {
    const now: CrewPlan = { ...done, assignments: [...done.assignments, on("theirs", "p2", "038")], revision: "6" };
    expect(mergedCrew(done, was, now)).toEqual({ ...now, assignments: [on("a1", "p1", "036"), on("theirs", "p2", "038")] });
  });

  it("isn't, where someone has changed the same since", () => {
    expect(mergedCrew(done, was, { ...done, assignments: [on("a1", "p1", "036", "2027-04-05")] })).toBeNull();
  });

  it("keeps a computer's own plan as crew.rs reads it: no users, no days away", () => {
    const own = (plan: CrewPlan): CrewPlan => ({
      people: plan.people.map(({ id, name, role }) => ({ id, name, role })),
      assignments: plan.assignments,
    });
    const back = mergedCrew(own(done), own(was), own(done));
    expect(back).toEqual(own(was));
    expect(back && "away" in back).toBe(false);
    expect(Object.keys(back?.people[0] ?? {})).toEqual(["id", "name", "role"]);
  });

  it("merges as the portal's own plan does", () => {
    expect(mergePlans(sharedPlan(done), sharedPlan(was), sharedPlan(done))).toEqual(sharedPlan(was));
  });
});
