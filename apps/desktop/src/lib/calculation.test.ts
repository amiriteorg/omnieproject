import { describe, expect, it } from "vitest";
import {
  addGroup,
  addLine,
  budgetLinesOf,
  calculate,
  calculationOf,
  copyGroup,
  moveLine,
  newCalculation,
  newPercent,
  parseField,
  removeGroup,
  setBudgetLines,
  switchRule,
  updateGroup,
  updateLine,
} from "./calculation.ts";

// Invented figures only.
const BUDGET = [
  { number: "1", name: "Stål" },
  { number: "2", name: "Montage" },
];

function oneType() {
  let c = newCalculation(BUDGET);
  const g = c.groups[0]!;
  const line = g.lines[0]!;
  c = updateGroup(c, g.id, { count: "4" });
  c = updateLine(c, g.id, line.id, { text: "Værn", quantity: "7.1", unitCost: "1550" });
  return { c, g, line };
}

describe("typing into a calculation", () => {
  it("reads each field in the language's way, within its limits", () => {
    expect(parseField("quantity", "7,1", "da")).toEqual({ ok: true, amount: "7.1" });
    expect(parseField("quantity", "1.234,5678", "da")).toEqual({ ok: true, amount: "1234.5678" });
    expect(parseField("unitCost", "-1,234.50", "en")).toEqual({ ok: true, amount: "-1234.5" });
    expect(parseField("quantity", "-1", "da")).toEqual({ ok: false, problem: "negative" });
    expect(parseField("count", "2,5", "da")).toEqual({ ok: false, problem: "decimals" });
    expect(parseField("quantity", "1.5", "da")).toEqual({ ok: false, problem: "not-a-number" });
    expect(parseField("factor", "1,6", "da")).toEqual({ ok: true, amount: "1.6" });
  });
});

describe("changing a calculation", () => {
  it("a new one is a valid calculation the engine reads", () => {
    const c = newCalculation(BUDGET);
    expect(calculationOf(JSON.parse(JSON.stringify(c)))).not.toBeNull();
    expect(c.groups[0]?.lines[0]).toMatchObject({ kind: "item", budgetLine: "1" });
  });

  it("each step is a new calculation, and the figures follow", () => {
    const { c, g } = oneType();
    expect(calculate(c).cost.toFixed()).toBe("44020");
    const withSurcharge = addLine(c, g.id, { ...newPercent(BUDGET), percent: "15" });
    // 11 005 a unit and 15 % of it: 12 655.75; four: 50 623.
    expect(calculate(withSurcharge).cost.toFixed()).toBe("50623");
    expect(calculate(c).cost.toFixed()).toBe("44020");
  });

  it("an item keeps no percent, and a percent line no quantity", () => {
    const { c, g, line } = oneType();
    const changed = updateLine(c, g.id, line.id, { percent: "10", quantity: "2" });
    expect(changed.groups[0]?.lines[0]).toMatchObject({ kind: "item", quantity: "2" });
    expect(changed.groups[0]?.lines[0]).not.toHaveProperty("percent");
  });

  it("copies a type with new IDs right after it, and moves and removes", () => {
    const { c, g } = oneType();
    const copied = copyGroup(c, g.id, "Type B");
    expect(copied.groups.map((x) => x.name)).toEqual(["Type A", "Type B"]);
    expect(copied.groups[1]?.id).not.toBe(g.id);
    expect(copied.groups[1]?.lines[0]?.id).not.toBe(g.lines[0]?.id);
    expect(calculationOf(JSON.parse(JSON.stringify(copied)))).not.toBeNull();
    expect(removeGroup(copied, g.id).groups.map((x) => x.name)).toEqual(["Type B"]);
    const two = addLine(c, g.id, { ...newPercent(BUDGET), text: "Tillæg" });
    const second = two.groups[0]?.lines[1]?.id ?? "";
    expect(moveLine(two, g.id, second, -1).groups[0]?.lines.map((l) => l.text)).toEqual(["Tillæg", "Værn"]);
    expect(moveLine(two, g.id, second, 1)).toEqual(two);
    expect(addGroup(c, "Fælles").groups).toHaveLength(2);
  });

  it("budget lines taken over leave lines on a number that's gone on no line, so the difference shows them", () => {
    const { c } = oneType();
    const moved = setBudgetLines(c, [{ number: "2", name: "Montage" }]);
    expect(moved.groups[0]?.lines[0]?.budgetLine).toBeNull();
    expect(calculate(moved).undistributed.toFixed()).toBe("44020");
  });

  it("takes a project's budget lines from its Budgetark, each number once", () => {
    expect(
      budgetLinesOf([
        { number: "1", name: " Stål " },
        { number: null, name: "Sum" },
        { number: "1", name: "Again" },
        { number: "12", name: "Tillæg" },
      ]),
    ).toEqual([
      { number: "1", name: "Stål" },
      { number: "12", name: "Tillæg" },
    ]);
  });
});

describe("switching how the price is set", () => {
  it("keeps the price: a factor becomes the DG it comes to, and either a fixed amount", () => {
    const { c } = oneType();
    const markup = { ...c, pricing: { rule: "markup", factor: "1.6", roundTo: "1" } } as const;
    const margin = switchRule(markup, "margin", calculate(markup));
    expect(margin.pricing).toEqual({ rule: "margin", percent: "37.5", roundTo: "1" });
    const fixed = switchRule(markup, "fixed", calculate(markup));
    // 11 005 × 1.6 = 17 608 a unit, four: 70 432.
    expect(fixed.pricing).toEqual({ rule: "fixed", amount: "70432", roundTo: "1" });
    const back = switchRule(margin, "markup", calculate(margin));
    expect(back.pricing).toEqual({ rule: "markup", factor: "1.6", roundTo: "1" });
  });

  it("with no price yet, a rule starts from its default", () => {
    const empty = { ...newCalculation(BUDGET), groups: [] };
    expect(switchRule(empty, "markup", calculate(empty)).pricing).toMatchObject({ rule: "markup", factor: "1.5" });
    expect(switchRule(empty, "fixed", calculate(empty)).pricing).toMatchObject({ rule: "fixed", amount: "0" });
  });
});
