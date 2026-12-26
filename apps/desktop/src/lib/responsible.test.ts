import { describe, expect, it } from "vitest";
import { demoRecords } from "./demo/records.ts";
import type { RecordHead, Result } from "./records.ts";
import { choices, keepChange, personName, readAll, soldBy } from "./responsible.ts";

// Against the demo's store, which keeps the portal's rules: a save from a version that is no longer the newest is refused.

const records = () =>
  demoRecords(
    () => new Date("2026-12-22T09:00:00Z"),
    () => "office",
  );
const value = <T>(r: Result<T>): T => {
  if (!r.ok) throw new Error(JSON.stringify(r.failure));
  return r.value;
};

describe("who is responsible", () => {
  it("two people choosing at once both keep theirs", async () => {
    const store = records();
    const was = value(await readAll(store));
    const mine = value(await keepChange(store, was, { of: "project", project: "046", role: "manager", person: "demo-line" }, "Ansvarlige"));
    // From the same read as the first, so refused as a conflict and put into the newest.
    const theirs = value(
      await keepChange(store, was, { of: "project", project: "036", role: "seller", person: "demo-jakob" }, "Ansvarlige"),
    );
    expect(theirs.head?.version).toBe((mine.head?.version ?? 0) + 1);
    const now = value(await readAll(store));
    expect(now.said.projects.find((p) => p.project === "046")).toMatchObject({ manager: "demo-line", seller: "demo-mette" });
    expect(now.said.projects.find((p) => p.project === "036")).toMatchObject({ manager: "demo-line", seller: "demo-jakob" });
    expect(now.said.quotes).toEqual(was.said.quotes);
  });

  it("a first one made where a colleague has just made theirs goes into theirs", async () => {
    const store = records();
    const none = { head: null, said: { format: 1, projects: [], quotes: [] } } as const;
    value(await keepChange(store, none, { of: "project", project: "046", role: "manager", person: "demo-line" }, "Ansvarlige"));
    const now = value(await readAll(store));
    expect(now.said.projects.length).toBe(7);
    expect(value(await store.list("responsible")).records).toHaveLength(1);
  });

  it("a project's salesperson is its last approved calculation's, where none is said", () => {
    const head = (id: string, project: string | null, state: "draft" | "approved", approvedAt: string | null) =>
      ({ id, project, state, approvedAt }) as RecordHead;
    expect([
      ...soldBy([
        head("b", "036", "approved", "2026-05-01"),
        head("a", "036", "approved", "2026-03-01"),
        head("c", "038", "draft", null),
        head("d", null, "approved", "2026-06-01"),
      ]),
    ]).toEqual([["036", "b"]]);
  });

  it("offers who is there, and who a row already has though they aren't", () => {
    const people = [
      { user: "u1", name: "Anna", active: true },
      { user: "u2", name: "Bo", active: false },
      { user: "u3", name: "Carl", active: false },
    ];
    expect(choices(people, ["u2", null, "u9", "u9"], "Væk").map((c) => c.name)).toEqual(["Anna", "Bo", "Væk"]);
    expect(personName(people, "u3", "Væk")).toBe("Carl");
    expect(personName(people, "u9", "Væk")).toBe("Væk");
  });
});
