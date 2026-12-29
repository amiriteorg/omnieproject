import { describe, expect, it } from "vitest";
import { between, pressed } from "./picked.ts";

const IDS = ["a", "b", "c", "d", "e"];
describe("several rows picked", () => {
  it("all between two, whichever is first", () => {
    expect(between(IDS, "b", "d")).toEqual(["b", "c", "d"]);
    expect(between(IDS, "d", "b")).toEqual(["b", "c", "d"]);
    expect(between(IDS, "gone", "b")).toEqual(["b"]);
    expect(between(IDS, "b", "gone")).toEqual([]);
  });
  it("a press turns one over; with Shift, all from the last are set as it is", () => {
    expect([...pressed(IDS, new Set(), "b", null, false)]).toEqual(["b"]);
    expect([...pressed(IDS, new Set(["b"]), "b", "b", false)]).toEqual([]);
    expect([...pressed(IDS, new Set(["b"]), "d", "b", true)]).toEqual(["b", "c", "d"]);
    // The last one let go of: Shift lets go of them all.
    expect([...pressed(IDS, new Set(["c", "d", "e"]), "e", "b", true)]).toEqual([]);
    // One no longer shown is no start.
    expect([...pressed(["a", "c"], new Set(["a"]), "c", "b", true)]).toEqual(["a", "c"]);
  });
});
