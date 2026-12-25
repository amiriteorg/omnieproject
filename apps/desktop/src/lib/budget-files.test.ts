import { describe, expect, it } from "vitest";
import { budgetFiles, type Given, type IntakeApi, takeIn, wantsCare } from "./budget-files.ts";
import { company, budgetFiles as demoFiles, portfolio } from "./demo/portfolio.ts";
import type { Portfolio } from "./ipc.ts";

const NOW = new Date("2026-12-18T10:00:00+01:00");
const made = company(NOW);
const data = portfolio(made, new Map([["038", null]]), NOW);

/** The browser's copies, by name, as text. */
function copies(names: readonly string[], refuse: string | null = null) {
  const kept = new Map(names.map((n) => [n, `old ${n}`]));
  const api: IntakeApi = {
    addBudgetFiles: async (files) => {
      const refused = files.filter((f) => f.name === refuse).map((f) => ({ file: f.name, code: "storage-full" as const }));
      const good = files.filter((f) => f.name !== refuse);
      for (const f of good) kept.set(f.name, await f.text());
      return { added: good.length, refused };
    },
    budgetFileBytes: async (file) => new TextEncoder().encode(kept.get(file) ?? ""),
    removeBudgetFile: async (file) => {
      if (!kept.delete(file)) throw "not-in-folder";
      return null;
    },
  };
  return { kept, api };
}
const all = data.projects.flatMap((p) => (p.plan ? [p.plan.file] : []));
const given = (file: string, number: string, name = "Strandvejen 12"): Given => ({ file: new File([`new ${file}`], file), number, name });
const FILE = data.projects.find((p) => p.number === "036")?.plan?.file ?? "";

describe("the Budgetarks as Regneark lists them", () => {
  it("has every file, with its project, its date and what it asks for", () => {
    const files = budgetFiles(data, demoFiles(made, NOW));
    expect(files.map((f) => f.file)).toEqual([...all].sort());
    expect(files.every((f) => f.modified !== null)).toBe(true);
    const unpaired = files.find((f) => f.row?.number === "038");
    expect([unpaired?.unpaired, unpaired && wantsCare(unpaired)]).toEqual([true, true]);
  });

  it("says a file that isn't used, and nothing of e-conomic while it isn't read", () => {
    const files: Portfolio["files"] = { read: 7, problems: [{ file: "Gammel.xlsx", code: "not-a-budgetark" }] };
    const read = budgetFiles({ ...data, files, readProblem: "unavailable" }, []);
    expect(read.at(-1)).toEqual({
      file: "Gammel.xlsx",
      row: null,
      code: "not-a-budgetark",
      faults: 0,
      unpaired: false,
      modified: null,
    });
    expect(read.some((f) => f.unpaired)).toBe(false);
  });
});

describe("a Budgetark added", () => {
  it("is a new project's", async () => {
    const { kept, api } = copies(all);
    const taken = await takeIn(api, [given("061 Ny.xlsx", "061", "Ny")], data);
    expect([taken.added, taken.updated]).toEqual([["061 Ny"], []]);
    await taken.undo();
    expect([...kept.keys()]).toEqual(all);
  });

  it("takes the older one's place, whatever it is called, and gives it back", async () => {
    const { kept, api } = copies(all);
    // Numbered 36 in the new file, 036 in the old: one project.
    const taken = await takeIn(api, [given("036 Strandvejen v2.xlsx", "36")], data);
    expect(taken.updated).toEqual(["36 Strandvejen 12"]);
    expect([kept.has(FILE), kept.get("036 Strandvejen v2.xlsx")]).toEqual([false, "new 036 Strandvejen v2.xlsx"]);
    await taken.undo();
    expect([kept.get(FILE), kept.has("036 Strandvejen v2.xlsx")]).toEqual([`old ${FILE}`, false]);
  });

  it("of the same name lies over it, and gives it back", async () => {
    const { kept, api } = copies(all);
    const taken = await takeIn(api, [given(FILE, "036")], data);
    expect([taken.updated, kept.get(FILE), kept.size]).toEqual([["036 Strandvejen 12"], `new ${FILE}`, all.length]);
    await taken.undo();
    expect(kept.get(FILE)).toBe(`old ${FILE}`);
  });

  it("that the browser has no room for leaves the older one where it is", async () => {
    const { kept, api } = copies(all, "036 v2.xlsx");
    const taken = await takeIn(api, [given("036 v2.xlsx", "036")], data);
    expect([taken.added, taken.updated, taken.refused.length, kept.get(FILE)]).toEqual([[], [], 1, `old ${FILE}`]);
  });

  it("is the first there is", async () => {
    const { kept, api } = copies([]);
    const taken = await takeIn(api, [given("036.xlsx", "036")], null);
    expect([taken.added, [...kept.keys()]]).toEqual([["036 Strandvejen 12"], ["036.xlsx"]]);
  });
});
