import { describe, expect, it } from "vitest";
import { fileLines } from "./file-list.ts";
import type { EconomicRef, Portfolio, ProjectRow } from "./ipc.ts";

// Invented projects and files only.
const economic: EconomicRef = {
  connectionId: "c1",
  connectionName: "Testfirma ApS",
  sourceProjectId: "77",
  number: "1002",
  name: "Skolevej 4",
  closed: false,
  byNumber: true,
};

function row(file: string | null, number: string, name: string, paired: EconomicRef | null = null): ProjectRow {
  return {
    key: `p:${number}`,
    number,
    name,
    plan: file ? ({ number, name, file } as ProjectRow["plan"]) : null,
    economic: paired,
  } as ProjectRow;
}

function data(projects: ProjectRow[], problems: Portfolio["files"]["problems"] = []): Pick<Portfolio, "projects" | "files"> {
  return { projects, files: { read: projects.filter((p) => p.plan).length, problems } };
}

describe("the file list", () => {
  it("lists each Budgetark with its project and pairing, by file name with numbers in order", () => {
    const lines = fileLines(
      data([row("10 - Havnegade.xlsx", "1010", "Havnegade"), row("2 - Skolevej.xlsx", "1002", "Skolevej 4", economic)]),
    );
    expect(lines).toEqual([
      { kind: "read", file: "2 - Skolevej.xlsx", key: "p:1002", number: "1002", name: "Skolevej 4", economic },
      { kind: "read", file: "10 - Havnegade.xlsx", key: "p:1010", number: "1010", name: "Havnegade", economic: null },
    ]);
  });

  it("leaves out projects with no Budgetark: only e-conomic knows them", () => {
    expect(fileLines(data([row(null, "1003", "Kun i e-conomic", economic)]))).toEqual([]);
  });

  it("puts the files that aren't used among the others, with why", () => {
    const lines = fileLines(
      data(
        [row("b.xlsx", "1", "B")],
        [
          { file: "c.xlsx", code: "not-a-budgetark" },
          { file: "a.xlsx", code: "duplicate-number" },
        ],
      ),
    );
    expect(lines.map((l) => [l.kind, l.file])).toEqual([
      ["not-used", "a.xlsx"],
      ["read", "b.xlsx"],
      ["not-used", "c.xlsx"],
    ]);
  });

  it("leaves out the folder's own problems, whose file is the folder", () => {
    const lines = fileLines(
      data(
        [],
        [
          { file: "Budgetark", code: "folder-unreadable" },
          { file: "Budgetark", code: "too-many-files" },
        ],
      ),
    );
    expect(lines).toEqual([]);
  });
});
