import { describe, expect, it } from "vitest";
import { targetLabels } from "./target-labels.ts";

describe("the names of a chart's target lines", () => {
  it("go above their lines where each has the room", () => {
    expect(targetLabels([40, 90], 186)).toEqual([35, 85]);
  });

  // The audit of 2026-12-21 (charts 14): Solgt near the top had its name under its line, Budget's above its own, so
  // both sat between the two lines.
  it("go under their lines, all of them, where the top line has no room above", () => {
    expect(targetLabels([11, 47], 186)).toEqual([24, 60]);
    // In any order given.
    expect(targetLabels([47, 11], 186)).toEqual([60, 24]);
  });

  it("are never on both sides of the gap between two lines", () => {
    for (const [a, b] of [
      [11, 47],
      [20, 60],
      [5, 120],
    ] as const) {
      const [la, lb] = targetLabels([a, b], 186);
      expect(Math.sign((la ?? 0) - a)).toBe(Math.sign((lb ?? 0) - b));
    }
  });

  it("keep out of each other's way where two lines are close", () => {
    expect(targetLabels([60, 66], 186)).toEqual([55, 79]);
  });
});
