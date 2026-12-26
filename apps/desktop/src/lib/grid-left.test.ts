import { desktopUi } from "@omnie/localization";
import { afterEach, describe, expect, it } from "vitest";
import type { Report } from "./export.ts";
import { gridLeft, leftIn, saidLeft } from "./grid-left.ts";

const t = desktopUi("da");
const rows = [{ key: "a" }, { key: "b" }, { key: "c" }];
const report = { tables: [{ title: "Projekter", notes: ["Læst i dag"], header: [], rows: [] }] } as unknown as Report;

describe("what a filtered grid leaves in an export", () => {
  afterEach(() => gridLeft("projects", null));

  it("is every row, and nothing said, while the grid isn't filtered", () => {
    expect(leftIn("projects", rows, (r) => r.key)).toEqual(rows);
    expect(saidLeft(t, "projects", report)).toBe(report);
  });

  it("is the rows shown, said first, with how many of how many and by which columns", () => {
    gridLeft("projects", { rows: new Set(["c", "a"]), of: 3, by: ["Status", "DG"] });
    expect(leftIn("projects", rows, (r) => r.key)).toEqual([{ key: "a" }, { key: "c" }]);
    expect(saidLeft(t, "projects", report).tables[0]?.notes).toEqual([
      "Kun de viste rækker: 2 af 3 (filtreret på Status, DG).",
      "Læst i dag",
    ]);
    // Another place's export is its own.
    expect(leftIn("quotes", rows, (r) => r.key)).toEqual(rows);
  });
});
