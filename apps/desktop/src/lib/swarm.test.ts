import { describe, expect, it } from "vitest";
import { binOf, binStart, dotsOf, fit, places, shareOf, stackColumns, stackRows, unitFor, weightedMedian } from "./swarm.ts";

describe("unitFor", () => {
  it("picks the smallest of 1, 2½ and 5 times a power of ten that keeps the dots under the limit", () => {
    expect(unitFor(14_156_800)).toBe(10_000); // 1.416 dots
    expect(unitFor(58_300_000)).toBe(25_000); // 2.332 dots
    expect(unitFor(60_000_000)).toBe(25_000); // 2.400 dots: the limit is allowed
    expect(unitFor(60_000_001)).toBe(50_000);
    expect(unitFor(1_000_000)).toBe(1000);
    expect(unitFor(9_000_000_000)).toBe(5_000_000);
  });
  it("is 1.000 kr. for nothing sold", () => {
    expect(unitFor(0)).toBe(1000);
    expect(unitFor(-5)).toBe(1000);
    expect(unitFor(Number.NaN)).toBe(1000);
  });
});

describe("binOf", () => {
  it("puts DG in half-point bins by its tenths, with no floating-point slip at an edge", () => {
    expect(binOf(16.0)).toBe(32);
    expect(binOf(16.4)).toBe(32);
    expect(binOf(16.5)).toBe(33);
    expect(binOf(14.5)).toBe(29);
    expect(binOf(0.1 + 0.2 + 14.2)).toBe(29); // 14.499999… is 14,5
    expect(binOf(-0.3)).toBe(-1);
    expect(binOf(-0.5)).toBe(-1);
    expect(binOf(-0.6)).toBe(-2);
    expect(binStart(33)).toBe(16.5);
    expect(binStart(-1)).toBe(-0.5);
  });
});

describe("dotsOf", () => {
  it("gives each project its revenue in dots, the invoiced ones first, and its bin", () => {
    const d = dotsOf(
      [
        { revenue: 1_884_000, invoiced: 1_012_000, ratio: 15.3 },
        { revenue: 960_000, invoiced: null, ratio: 18.8 },
        { revenue: 4_000, invoiced: 4_000, ratio: 30 }, // less than half a dot still shows as one
        { revenue: 0, invoiced: 0, ratio: 10 },
      ],
      10_000,
    );
    expect(d.count).toBe(188 + 96 + 1);
    expect(d.project.filter((p) => p === 0).length).toBe(188);
    expect([...d.invoiced.slice(0, 188)].filter(Boolean).length).toBe(101);
    expect(d.invoiced[0]).toBe(1);
    expect(d.invoiced[187]).toBe(0);
    expect([...d.invoiced.slice(188, 284)].every((v) => v === 0)).toBe(true);
    expect(d.bin[0]).toBe(30);
    expect(d.bin[188]).toBe(37);
    expect(d.invoiced[284]).toBe(1);
  });
  it("never marks more dots invoiced than the project has, nor fewer than none", () => {
    const d = dotsOf(
      [
        { revenue: 100_000, invoiced: 250_000, ratio: 10 },
        { revenue: 100_000, invoiced: -50_000, ratio: 10 },
      ],
      10_000,
    );
    expect([...d.invoiced.slice(0, 10)].every((v) => v === 1)).toBe(true);
    expect([...d.invoiced.slice(10, 20)].every((v) => v === 0)).toBe(true);
  });
});

describe("fit", () => {
  it("takes the largest grid at which the tallest column fits, on whole device pixels", () => {
    // 100 dots in a 30px wide, 200px tall column at 2x: a 6px pitch is 4 across and 25 high, 150px.
    const g = fit(100, 30, 200, 2);
    expect(g.across).toBe(Math.floor(28 / g.pitch));
    expect(Math.ceil(100 / g.across) * g.pitch).toBeLessThanOrEqual(200);
    expect(g.pitch * 2).toBe(Math.round(g.pitch * 2));
    expect(g.size).toBeLessThan(g.pitch);
    expect(g.pitch).toBe(7);
  });
  it("shrinks the grid where the dots don't fit, and never below a 2-device-pixel pitch", () => {
    const g = fit(10_000, 20, 100, 1);
    expect(g.pitch).toBe(2);
    expect(g.size).toBe(1);
  });
});

describe("stackColumns", () => {
  it("stacks each column's dots up from the base, left to right, in the order given", () => {
    const out = places(6);
    const columnOf = [0, 0, 0, 1, 1, 0];
    const g = stackColumns([5, 0, 1, 2, 3, 4], (i) => columnOf[i] as number, 2, 0, 40, 100, 100, 1, out);
    expect(g.counts).toEqual([4, 2]);
    // Dot 5 is first in column 0: bottom left. Each dot is a pitch above or beside the last.
    expect(out.y[5]).toBe(100 - g.pitch);
    expect(out.x[0]).toBe((out.x[5] ?? 0) + g.pitch);
    expect(out.x[3]).toBeGreaterThanOrEqual(20);
    expect(out.s[0]).toBe(g.size);
  });
});

describe("stackRows", () => {
  it("lays each band's dots out from the left, top to bottom, then along", () => {
    const out = places(5);
    const g = stackRows([0, 1, 2, 3, 4], (i) => (i < 3 ? 0 : 1), 2, 100, 300, 10, 20, 1, out);
    expect(g.counts).toEqual([3, 2]);
    expect(out.x[0]).toBe(100);
    expect(out.y[3]).toBeGreaterThanOrEqual(30);
    expect(out.y[0]).toBeLessThan(30);
  });
});

describe("weightedMedian", () => {
  it("is the value at which half the money is reached", () => {
    expect(
      weightedMedian([
        { value: 20, weight: 1 },
        { value: 10, weight: 3 },
        { value: 15, weight: 1 },
      ]),
    ).toBe(10);
    expect(
      weightedMedian([
        { value: 10, weight: 1 },
        { value: 15, weight: 1 },
        { value: 20, weight: 2 },
      ]),
    ).toBe(15);
    expect(weightedMedian([])).toBeNull();
    expect(weightedMedian([{ value: 5, weight: 0 }])).toBeNull();
  });
});

describe("shareOf", () => {
  it("says a small part as one in so many, a large one as a percentage", () => {
    expect(shareOf(12.6, 58.3)).toEqual({ kind: "one-in", n: 5 });
    expect(shareOf(1, 3)).toEqual({ kind: "one-in", n: 3 });
    expect(shareOf(40, 100)).toEqual({ kind: "percent", percent: 40 });
    expect(shareOf(100, 100)).toEqual({ kind: "all" });
    expect(shareOf(0, 100)).toEqual({ kind: "none" });
    expect(shareOf(5, 0)).toEqual({ kind: "none" });
  });
});
