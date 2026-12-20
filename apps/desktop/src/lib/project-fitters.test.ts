import { type ProjectCrew, readCrew } from "@omnie/finance";
import { describe, expect, it } from "vitest";
import type { Finances } from "./ipc.ts";
import { addable, budgetHours, ending, labourBudget, listed, newCrew, shareOf, standing, without, withPerson } from "./project-fitters.ts";

const TODAY = "2026-12-15";
const IDA = { user: "u-ida", name: "Ida Testesen" };
const BO = { user: "u-bo", name: "Bo Prøvesen" };
const ANE = { user: "u-ane", name: "Ane Afprøver" };
const CREW: ProjectCrew = {
  format: 1,
  projectName: "Testvej 1",
  note: "",
  people: [
    { ...IDA, from: "2026-04-01", to: null },
    { ...BO, from: "2026-04-01", to: "2026-09-30" },
    { ...ANE, from: "2027-01-04", to: null },
  ],
};

describe("Montører", () => {
  it("says where each person stands on the day", () => {
    expect(CREW.people.map((p) => standing(p, TODAY))).toEqual(["on", "left", "ahead"]);
    // Their last day is still a day on the project.
    expect(standing({ ...BO, from: "2026-04-01", to: TODAY }, TODAY)).toBe("on");
  });

  it("lists those on it, then those to come, then those who left, latest to leave first", () => {
    const crew = withPerson(CREW, { user: "u-cid", name: "Cid Prøve" }, "2026-01-01");
    const left = ending(crew, "u-cid", "2026-11-30");
    expect(listed(left, TODAY).map((p) => p.name)).toEqual(["Ida Testesen", "Ane Afprøver", "Cid Prøve", "Bo Prøvesen"]);
  });

  it("puts a person on, back from where they left with their first day kept, and offers only those not on it", () => {
    const back = withPerson(CREW, BO, "2026-12-15");
    expect(back.people.find((p) => p.user === BO.user)).toEqual({ ...BO, from: "2026-04-01", to: null });
    const earlier = withPerson(CREW, ANE, "2026-12-15");
    expect(earlier.people.find((p) => p.user === ANE.user)?.from).toBe("2026-12-15");
    expect(addable([IDA, BO, ANE, { user: "u-new", name: "Ny" }], CREW, TODAY).map((f) => f.user)).toEqual([BO.user, "u-new"]);
    expect(addable([IDA], null, TODAY)).toEqual([IDA]);
    const fresh = withPerson(newCrew("Testvej 1"), IDA, TODAY);
    expect(readCrew(fresh).ok).toBe(true);
  });

  it("ends a person on a day, never before their first, and takes one off", () => {
    expect(ending(CREW, IDA.user, TODAY).people[0]?.to).toBe(TODAY);
    expect(ending(CREW, ANE.user, TODAY).people[2]?.to).toBe("2027-01-04");
    expect(without(CREW, ANE.user).people.map((p) => p.user)).toEqual([IDA.user, BO.user]);
    expect(readCrew(ending(CREW, ANE.user, TODAY)).ok).toBe(true);
  });

  it("works out a share of a budget, and none where there is no whole", () => {
    expect(shareOf("92437.5", "588240")?.toFixed(1)).toBe("15.7");
    expect(shareOf("10", null)).toBeNull();
    expect(shareOf("10", "0")).toBeNull();
  });

  it("takes the labour budget only from a sheet with one labour block, and the budgeted hours where said", () => {
    const group = (kind: string, budget: string) => ({ kind, total: { budget: { state: "amount", amount: budget } } });
    const one = { groups: [group("cost", "100"), group("labour", "588240")] } as unknown as Finances;
    const two = { groups: [group("labour", "1"), group("labour", "2")] } as unknown as Finances;
    expect(labourBudget(one)).toBe("588240");
    expect(labourBudget(two)).toBeNull();
    expect(labourBudget(undefined)).toBeNull();
    expect(budgetHours(null)).toBeNull();
  });
});
