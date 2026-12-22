import { describe, expect, it } from "vitest";
import { plannedColours, projectColours } from "./project-colours.ts";

describe("projectColours", () => {
  it("gives each project a colour by its number, a ninth the first's", () => {
    const colours = projectColours(["046", "039", "041", "039", "101", "102", "103", "104", "105", "106"]);
    expect([...colours.entries()]).toEqual([
      ["039", 1],
      ["041", 2],
      ["046", 3],
      ["101", 4],
      ["102", 5],
      ["103", 6],
      ["104", 7],
      ["105", 8],
      ["106", 1],
    ]);
    // A new project takes the next colour, and no other project's changes.
    for (const [number, colour] of projectColours(["039", "041", "046"])) expect(colours.get(number)).toBe(colour);
  });
  it("numbers ordered as numbers, so 9 comes before 10", () => {
    expect([...projectColours(["10", "9"]).keys()]).toEqual(["9", "10"]);
  });
});

describe("plannedColours", () => {
  const known = Array.from({ length: 12 }, (_, i) => String(101 + i));
  it("gives a planned project the colour it has elsewhere", () => {
    expect([...plannedColours(known, ["104", "102", "104"]).entries()]).toEqual([
      ["102", 2],
      ["104", 4],
    ]);
  });
  it("gives no two planned projects one colour while there are colours left", () => {
    // 109 has 101's colour elsewhere; 012 isn't among the projects read.
    const colours = plannedColours(known, ["109", "101", "012", "102"]);
    expect(colours.get("101")).toBe(1);
    expect(colours.get("102")).toBe(2);
    expect(new Set(colours.values()).size).toBe(4);
    expect(new Set(plannedColours([], known.slice(0, 8)).values()).size).toBe(8);
    expect(new Set(plannedColours(known, known.slice(3, 11)).values()).size).toBe(8);
  });
  it("shares them past eight, each still one of the eight", () => {
    const colours = [...plannedColours(known, [...known, "012"]).values()];
    expect(colours).toHaveLength(13);
    expect(colours.every((c) => c >= 1 && c <= 8)).toBe(true);
  });
});
