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

  it("goes below zero for a month with a credit note, a whole step", () => {
    expect(scaleFor([-100, 400])).toEqual({ top: 400, bottom: -200, ticks: [-200, 0, 200, 400] });
  });

  // The audit of 2026-12-21 (charts 10): "−400 t kr. · 0 · 500 t kr. · 1 mio." had uneven steps.
  it("draws every line one step apart both ways", () => {
    expect(scaleFor([-350_000, 950_000])).toEqual({
      top: 1_000_000,
      bottom: -500_000,
      ticks: [-500_000, 0, 500_000, 1_000_000],
    });
    expect(scaleFor([-1_400_000, 200_000])).toEqual({
      top: 750_000,
      bottom: -1_500_000,
      ticks: [-1_500_000, -750_000, 0, 750_000],
    });
    for (let low = 1; low < 50_000; low = Math.ceil(low * 1.3) + 1) {
      for (const high of [3, 170, 999, 12_345, 60_000]) {
        const scale = scaleFor([-low, high]);
        if (!scale) throw new Error("no scale");
        const gaps = scale.ticks.slice(1).map((tick, i) => tick - (scale.ticks[i] ?? 0));
        expect(Math.max(...gaps) - Math.min(...gaps)).toBeLessThan(1e-9 * scale.top);
        expect(scale.bottom).toBeLessThanOrEqual(-low);
        expect(scale.top).toBeGreaterThanOrEqual(high);
      }
    }
  });

  it("gives what is below zero its own line where it is the story", () => {
    expect(scaleFor([-25_000, 368_000], { below: true })).toEqual({
      top: 400_000,
      bottom: -200_000,
      ticks: [-200_000, 0, 200_000, 400_000],
    });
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
