import { describe, expect, it } from "vitest";
import { contribution, contributionRatio, originalBudget } from "./contribution.ts";
import type { Figure, Plan } from "./ipc.ts";

const known = (amount: string): Figure => ({ state: "known", amount, source: "budgetark" });
const missing: Figure = { state: "missing", reason: "not-read" };

const plan = (revenue: string | null, costBudgetProject: string | null) => ({ revenue, costBudgetProject }) as Plan;

describe("contribution", () => {
  it("is Budget PROJEKT's revenue less its cost, exactly, and says it was worked out", () => {
    expect(contribution(plan("1840000", "1520000"))).toEqual({ state: "known", amount: "320000", source: "calculated" });
    expect(contribution(plan("0.3", "0.1"))).toEqual({ state: "known", amount: "0.2", source: "calculated" });
    expect(contribution(plan("1000000.01", "1210000"))).toEqual({ state: "known", amount: "-209999.99", source: "calculated" });
  });

  it("is missing, never 0: without a Budgetark, and without a figure it is worked out from", () => {
    expect(contribution(null)).toEqual({ state: "missing", reason: "no-budgetark" });
    expect(contribution(plan(null, "1520000"))).toEqual({ state: "missing", reason: "incomplete" });
    expect(contribution(plan("1840000", null))).toEqual({ state: "missing", reason: "incomplete" });
  });

  it("takes a Plan without these figures (from before they were sent) as missing, not as a fault", () => {
    const older = {} as Plan;
    expect(contribution(older)).toEqual({ state: "missing", reason: "incomplete" });
    expect(originalBudget(older).revenue).toEqual({ state: "missing", reason: "incomplete" });
  });

  it("gives the bar the same two figures", () => {
    expect(originalBudget(plan("1840000", "1520000"))).toEqual({
      revenue: { state: "known", amount: "1840000", source: "budgetark" },
      cost: { state: "known", amount: "1520000", source: "budgetark" },
    });
  });
});

describe("contributionRatio", () => {
  it("is DB as a share of what was sold, to one decimal, rounded half away from zero", () => {
    expect(contributionRatio(known("320000"), known("1840000"))).toBe("17.4");
    expect(contributionRatio(known("1"), known("8"))).toBe("12.5");
    expect(contributionRatio(known("1"), known("16"))).toBe("6.3");
    expect(contributionRatio(known("-1"), known("16"))).toBe("-6.3");
    expect(contributionRatio(known("-250000"), known("1210000"))).toBe("-20.7");
    expect(contributionRatio(known("0"), known("100"))).toBe("0.0");
  });

  it("has no meaning without DB, or with nothing sold", () => {
    expect(contributionRatio(missing, known("100"))).toBeNull();
    expect(contributionRatio(known("10"), known("0"))).toBeNull();
    expect(contributionRatio(known("10"), known("-5"))).toBeNull();
  });

  it("stays exact past what floating point holds", () => {
    expect(contributionRatio(known("123456789012345678.9"), known("987654321098765432.1"))).toBe("12.5");
  });
});
