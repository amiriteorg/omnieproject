import { describe, expect, it } from "vitest";
import { share } from "./rate-track.ts";

const part = (key: string, amount: string | null, state: "invoiced" | "coming" | "overdue") => ({ key, amount, state });

describe("a payment plan as one bar", () => {
  it("draws each instalment by its amount, and says how much is invoiced", () => {
    const s = share([part("a", "460000", "invoiced"), part("b", "184000.50", "overdue"), part("c", "355999.50", "coming")]);
    expect(s.drawn.map((p) => [p.key, p.size])).toEqual([
      ["a", 460000],
      ["b", 184000.5],
      ["c", 355999.5],
    ]);
    expect(s.percent).toBe("46.0000");
  });
  it("counts a deduction, and has no width for it", () => {
    const s = share([part("a", "110", "invoiced"), part("b", "-10", "coming")]);
    expect(s.drawn.map((p) => p.key)).toEqual(["a"]);
    expect(s.percent).toBe("110.0000");
  });
  it("says no share where an amount isn't known, or nothing is planned", () => {
    expect(share([part("a", "100", "invoiced"), part("b", null, "coming")])).toEqual({
      drawn: [{ key: "a", state: "invoiced", size: 100 }],
      percent: null,
    });
    expect(share([])).toEqual({ drawn: [], percent: null });
    expect(share([part("a", "0", "coming")]).percent).toBeNull();
  });
});
