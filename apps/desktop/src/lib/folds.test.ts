import { describe, expect, it } from "vitest";
import { allOpen, COST_LINES, FOLDS, OPENABLE, readOpen, toggled, writeOpen } from "./folds.ts";

describe("a project's folded sections", () => {
  it("opens on the answer alone: nothing is open until a person opens it", () => {
    expect([...readOpen(null)]).toEqual([]);
    expect([...readOpen("")]).toEqual([]);
  });
  it("remembers what was opened, and drops a name that is no section", () => {
    const open = toggled(toggled(readOpen(null), "offer-title"), COST_LINES);
    expect(writeOpen(open)).toBe("costs-title,offer-title");
    expect([...readOpen(writeOpen(open))]).toEqual(["costs-title", "offer-title"]);
    expect([...readOpen("offer-title,036,<b>")]).toEqual(["offer-title"]);
  });
  it("folds what was open, and leaves the set it was given", () => {
    const open = readOpen("to-sign");
    expect([...toggled(open, "to-sign")]).toEqual([]);
    expect([...open]).toEqual(["to-sign"]);
  });
  it("knows when everything is open, the whole cost table with it", () => {
    expect(allOpen(new Set(OPENABLE))).toBe(true);
    expect(allOpen(new Set(FOLDS))).toBe(false);
  });
});
