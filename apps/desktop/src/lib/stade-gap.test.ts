import { describe, expect, it } from "vitest";
import { stadeGap } from "./stade-gap.ts";

describe("a project's bar on Stade", () => {
  it("is what is done and invoiced, then what isn't invoiced of the work", () => {
    expect(stadeGap(74, 57)).toEqual({ both: 57, gap: { side: "under", size: 17 } });
  });
  it("or what is invoiced ahead of it", () => {
    expect(stadeGap(52, 55)).toEqual({ both: 52, gap: { side: "over", size: 3 } });
  });
  it("has no gap where the two are even, or the invoicing isn't known", () => {
    expect(stadeGap(100, 100)).toEqual({ both: 100, gap: null });
    expect(stadeGap(40, null)).toEqual({ both: 40, gap: null });
  });
  it("stays on the contract: past either end there is nothing to draw", () => {
    expect(stadeGap(100, 112)).toEqual({ both: 100, gap: null });
    expect(stadeGap(0, 25)).toEqual({ both: 0, gap: { side: "over", size: 25 } });
    expect(stadeGap(10, -5)).toEqual({ both: 0, gap: { side: "under", size: 10 } });
  });
});
