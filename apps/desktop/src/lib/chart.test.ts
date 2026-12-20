import { describe, expect, it } from "vitest";
import { bar, position, roundUp, scaleFor } from "./chart.ts";

// A month chart's axis ends at a round number above the largest month, so its lines read as plain amounts.
describe("scaleFor", () => {
  it.each([
    [130, 150],
    [151, 200],
    [200, 200],
    [201, 250],
    [251, 300],
    [301, 400],
    [401, 500],
    [501, 600],
    [601, 800],
    [999, 1000],
    [1001, 1200],
    [1_018_880, 1_200_000],
    [0.3, 0.3],
    [1_890_900, 2_000_000],
  ])("rounds %d up to %d", (x, expected) => {
    expect(roundUp(x)).toBeCloseTo(expected, 9);
  });

  it("leaves at most a quarter of the axis empty above the largest month", () => {
    for (let x = 1; x < 100_000; x = Math.ceil(x * 1.07) + 1) expect(x / roundUp(x)).toBeGreaterThan(0.74);
  });

  it("starts at zero and draws a line halfway", () => {
    expect(scaleFor([130, 80, 0])).toEqual({ top: 150, bottom: 0, ticks: [0, 75, 150] });
  });

  it("goes below zero for a month with a credit note", () => {
    expect(scaleFor([-100, 400])).toEqual({ top: 400, bottom: -100, ticks: [-100, 0, 200, 400] });
  });

  it("makes room for a small credit note without a line whose label would sit on zero's", () => {
    expect(scaleFor([-25_000, 368_000])).toEqual({ top: 400_000, bottom: -25_000, ticks: [0, 200_000, 400_000] });
  });

  it("draws only below zero when every month is a credit", () => {
    expect(scaleFor([-35, -10])).toEqual({ top: 0, bottom: -40, ticks: [-40, 0] });
  });

  it("has nothing to draw for no months, or months of nothing", () => {
    expect(scaleFor([])).toBeNull();
    expect(scaleFor([0, 0])).toBeNull();
    expect(scaleFor([Number.NaN])).toBeNull();
  });
});

describe("bar", () => {
  const scale = { top: 500, bottom: -100, ticks: [] };

  it("rises from zero", () => {
    expect(position(scale, 0)).toBeCloseTo(1 / 6, 9);
    const b = bar(scale, 250);
    expect(b.from).toBeCloseTo(1 / 6, 9);
    expect(b.size).toBeCloseTo(250 / 600, 9);
  });

  it("hangs below zero for a negative month", () => {
    const b = bar(scale, -100);
    expect(b.from).toBeCloseTo(0, 9);
    expect(b.size).toBeCloseTo(1 / 6, 9);
  });
});
