import { describe, expect, it } from "vitest";
import { againstContract, compareCosts } from "./cost-compare.ts";
import type { CostGroup, CostLine, SheetValue } from "./ipc.ts";

// Invented cost lines and amounts only.
const amount = (a: string): SheetValue => ({ state: "amount", amount: a });
const blank: SheetValue = { state: "blank" };
function line(number: string | null, name: string, budget: SheetValue, toDate: SheetValue = blank): CostLine {
  return { number, name, labour: false, figures: { budget, toDate, left: blank } };
}
const groups = (...lines: CostLine[]): readonly CostGroup[] => [
  { kind: "sheet", label: null, lines, total: { budget: blank, toDate: blank, left: blank } },
];

describe("costs by type, the Budgetark beside e-conomic", () => {
  it("puts what e-conomic booked under a number beside the sheet's line of that number, summed exactly", () => {
    const c = compareCosts({ groups: groups(line("2", "Stål", amount("100000"), amount("40000")), line("14", "Glas", amount("50000"))) }, [
      { number: "02", name: "Stål og beslag", amount: "30000.10" },
      { number: "2", name: "Stål, rest", amount: "12000.25" },
    ]);
    expect(c.lines.map((l) => [l.number, l.booked, l.over])).toEqual([
      ["2", "42000.35", false],
      ["14", null, false],
    ]);
    expect(c.matched).toBe(1);
    expect(c.economicOnly).toEqual([]);
  });

  it("keeps apart what matches no line: another number, or no cost type", () => {
    const c = compareCosts({ groups: groups(line("2", "Stål", amount("1"))) }, [
      { number: "1090", name: "Øvrige", amount: "500" },
      { number: null, name: null, amount: "25" },
    ]);
    expect(c.matched).toBe(0);
    expect(c.economicOnly.map((l) => l.number)).toEqual(["1090", null]);
  });

  it("never by name, and a line with no number matches nothing", () => {
    const c = compareCosts({ groups: groups(line(null, "Glas", amount("10"))) }, [{ number: "14", name: "Glas", amount: "10" }]);
    expect(c.lines[0]?.booked).toBeNull();
    expect(c.economicOnly).toHaveLength(1);
  });

  it("gives a number to the first line that has it, so nothing is counted twice", () => {
    const c = compareCosts({ groups: groups(line("5", "VVS", amount("10")), line("5", "VVS, ekstra", amount("10"))) }, [
      { number: "5", name: "VVS", amount: "7" },
    ]);
    expect(c.lines.map((l) => l.booked)).toEqual(["7", null]);
  });

  it("says where booked is past the line's budget, to the øre", () => {
    const c = compareCosts({ groups: groups(line("1", "A", amount("100")), line("2", "B", amount("100")), line("3", "C", blank)) }, [
      { number: "1", name: null, amount: "100.01" },
      { number: "2", name: null, amount: "100" },
      { number: "3", name: null, amount: "5" },
    ]);
    expect(c.lines.map((l) => l.over)).toEqual([true, false, false]);
  });

  it("keeps apart an amount it can't read, rather than guess", () => {
    const c = compareCosts({ groups: groups(line("1", "A", amount("100"))) }, [
      { number: "1", name: null, amount: "50" },
      { number: "1", name: null, amount: "n/a" },
    ]);
    expect(c.lines[0]?.booked).toBe("50");
    expect(c.economicOnly.map((l) => l.amount)).toEqual(["n/a"]);
  });
});

describe("invoiced against the contract", () => {
  it("the share, to one decimal, and what is left", () => {
    expect(againstContract("250000", "1000000")).toEqual({ percent: "25.0", left: "750000", over: null });
    expect(againstContract("1", "3")).toEqual({ percent: "33.3", left: "2", over: null });
    expect(againstContract("2", "3")).toEqual({ percent: "66.7", left: "1", over: null });
  });
  it("past the contract: how much more", () => {
    expect(againstContract("1100", "1000")).toEqual({ percent: "110.0", left: null, over: "100" });
  });
  it("nothing where it can't be said", () => {
    expect(againstContract("10", "0")).toBeNull();
    expect(againstContract("-10", "100")).toBeNull();
    expect(againstContract("x", "100")).toBeNull();
  });
});
