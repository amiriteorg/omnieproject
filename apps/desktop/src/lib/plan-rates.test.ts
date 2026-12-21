import { describe, expect, it } from "vitest";
import { newMilestone } from "./payment-plan-record.ts";
import { REACH, rateState, ratesOf } from "./plan-rates.ts";
import { monthIndex } from "./timeline.ts";

// Invented plans only.

const TODAY = "2026-12-21";
const at = (month: string) => monthIndex(month) ?? Number.NaN;

describe("Betalingsplaner's Rater", () => {
  it("says each instalment invoiced, overdue or coming, as Næste rate does", () => {
    expect(rateState(newMilestone({ due: "2026-11-01", invoice: "1041" }), TODAY)).toBe("invoiced");
    expect(rateState(newMilestone({ due: "2026-12-20" }), TODAY)).toBe("overdue");
    // Due today is not overdue yet.
    expect(rateState(newMilestone({ due: "2026-12-21" }), TODAY)).toBe("coming");
    expect(rateState(newMilestone({ due: null }), TODAY)).toBe("coming");
  });

  it("lays each plan's dated instalments in their months, from the first to the last and this month among them", () => {
    const rates = ratesOf(
      [
        {
          key: "a",
          currency: "DKK",
          milestones: [
            newMilestone({ id: "a2", name: "Rate 2", due: "2027-02-10", amount: "200000" }),
            newMilestone({ id: "a1", name: "Rate 1", due: "2026-09-15", amount: "100000", invoice: "1001" }),
          ],
        },
        { key: "b", currency: "DKK", milestones: [newMilestone({ id: "b1", due: "2026-12-01", amount: "50000" })] },
      ],
      TODAY,
      "DKK",
    );
    expect(rates).not.toBeNull();
    if (!rates) return;
    expect([rates.from, rates.to, rates.now]).toEqual([at("2026-09"), at("2027-02"), at("2026-12")]);
    // By date, not in the plan's order.
    expect(rates.plans[0]?.marks.map((m) => [m.id, m.state])).toEqual([
      ["a1", "invoiced"],
      ["a2", "coming"],
    ]);
    expect(rates.plans[1]?.marks.map((m) => [m.id, m.state])).toEqual([["b1", "overdue"]]);
    expect(rates.count).toEqual({ invoiced: 1, coming: 1, overdue: 1 });
    expect(rates.months).toHaveLength(6);
    const month = (m: string) => rates.months.find((x) => x.month === at(m));
    expect(month("2026-09")?.invoiced.toFixed()).toBe("100000");
    expect(month("2026-12")?.overdue.toFixed()).toBe("50000");
    expect(month("2027-02")?.coming.toFixed()).toBe("200000");
    expect(month("2026-10")?.coming.toFixed()).toBe("0");
  });

  it("keeps this month in the picture where every instalment is behind or ahead of it", () => {
    const rates = ratesOf([{ key: "a", currency: "DKK", milestones: [newMilestone({ due: "2027-04-01", amount: "1" })] }], TODAY, "DKK");
    expect([rates?.from, rates?.to]).toEqual([at("2026-12"), at("2027-04")]);
  });

  it("counts, and leaves out of the picture, the instalments with no date or one out of reach", () => {
    const far = `${2026 + Math.ceil((REACH + 12) / 12)}-12-01`;
    const rates = ratesOf(
      [
        {
          key: "a",
          currency: "DKK",
          milestones: [
            newMilestone({ due: "2027-01-05", amount: "10" }),
            newMilestone({ due: null, amount: "20" }),
            newMilestone({ due: "2027-13-01", amount: "30" }),
            newMilestone({ due: far, amount: "40" }),
          ],
        },
      ],
      TODAY,
      "DKK",
    );
    expect(rates?.undated).toBe(2);
    expect(rates?.outside).toBe(1);
    expect(rates?.plans[0]?.marks).toHaveLength(1);
    expect(rates?.to).toBe(at("2027-01"));
  });

  it("adds up only the given currency's instalments, and draws every plan's", () => {
    const rates = ratesOf(
      [
        { key: "a", currency: "DKK", milestones: [newMilestone({ due: "2027-01-05", amount: "100" })] },
        { key: "b", currency: "EUR", milestones: [newMilestone({ due: "2027-01-07", amount: "7" })] },
      ],
      TODAY,
      "DKK",
    );
    expect(rates?.plans.map((p) => p.marks.length)).toEqual([1, 1]);
    expect(rates?.months.find((m) => m.month === at("2027-01"))?.coming.toFixed()).toBe("100");
  });

  it("has nothing to draw where no instalment is dated", () => {
    expect(ratesOf([{ key: "a", currency: "DKK", milestones: [newMilestone({ amount: "1" })] }], TODAY, "DKK")).toBeNull();
    expect(ratesOf([], TODAY, "DKK")).toBeNull();
  });
});
