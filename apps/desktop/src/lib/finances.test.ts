import { parseDecimal } from "@omnie/finance";
import { describe, expect, it } from "vitest";
import {
  axisAmount,
  CROWDED,
  columnsOf,
  currentMonth,
  emptyLine,
  headlineAmount,
  headlineMoney,
  isOver,
  isUnknown,
  leftCell,
  monthsAgainstLines,
} from "./finances.ts";
import type { CostFigures, Finances, MonthFigures, SheetValue } from "./ipc.ts";

const amount = (a: string): SheetValue => ({ state: "amount", amount: a });
const blank: SheetValue = { state: "blank" };
const error: SheetValue = { state: "error" };
const cf = (budget: SheetValue, toDate: SheetValue, left: SheetValue): CostFigures => ({ budget, toDate, left });
const mf = (cost: SheetValue, revenue: SheetValue): MonthFigures => ({ cost, revenue });
const labels = { beforeStart: "Før opstart", beforeStartShort: "Før" };

function finances(months: [string, SheetValue, SheetValue][], beforeStart = mf(blank, blank), total = cf(blank, blank, blank)): Finances {
  return {
    groups: [],
    total,
    moreLines: 0,
    beforeStart,
    months: months.map(([month, cost, running]) => ({ month, label: month, figures: mf(cost, blank), running: mf(running, blank) })),
    moreMonths: 0,
    leftOut: false,
    monthProblem: false,
    unlabelledFigures: false,
  };
}

describe("a cost line", () => {
  it("is empty with nothing on it, but not with an error on it", () => {
    expect(emptyLine(cf(blank, amount("0"), amount("0")))).toBe(true);
    expect(emptyLine(cf(amount("0.00"), blank, amount("0")))).toBe(true);
    expect(emptyLine(cf(blank, error, error))).toBe(false);
    expect(emptyLine(cf(amount("1"), blank, amount("1")))).toBe(false);
  });

  // DESIGN.md: never a negative amount under "Tilbage"; past the budget, how far past, in words.
  it("says how far over in words, never a negative under Tilbage", () => {
    const over = cf(amount("100"), amount("130.5"), amount("-30.5"));
    expect(isOver(over)).toBe(true);
    expect(leftCell(over)).toEqual({ over: "30.5" });
    expect(leftCell(cf(amount("100"), amount("40"), amount("60")))).toEqual({ value: amount("60") });
  });

  it("with an error in the sheet is unknown: neither over nor on track", () => {
    const line = cf(amount("100"), error, error);
    expect(isOver(line)).toBe(false);
    expect(isUnknown(line)).toBe(true);
    expect(leftCell(line)).toEqual({ value: error });
    expect(isUnknown(cf(amount("1"), blank, { state: "too-large" }))).toBe(true);
  });
});

describe("the month columns", () => {
  const months = finances(
    [
      ["2026-03", amount("130"), amount("140")],
      ["2026-04", amount("80"), amount("220")],
      ["2026-05", blank, amount("220")],
      ["2026-06", blank, amount("220")],
    ],
    mf(amount("10"), blank),
  );

  it("start with Før opstart when the sheet has it, with its short label", () => {
    const columns = columnsOf(months, "da", "2026-05", labels);
    expect(columns.map((c) => c.short)).toEqual(["Før", "mar", "apr", "maj", "jun"]);
    expect(columns[0]?.name).toBe("Før opstart");
    expect(columns[1]?.name).toBe("marts 2026");
    expect(columns.map((c) => c.year)).toEqual([null, "2026", null, null, null]);
    expect(columns.filter((c) => c.current).map((c) => c.key)).toEqual(["m2"]);
  });

  // A formula in every month column writes 0 where nothing is booked yet: those months aren't reached.
  it("count a month of zeros as nothing recorded", () => {
    const zeros = finances([
      ["2026-03", amount("130"), amount("130")],
      ["2026-04", amount("0"), amount("130")],
    ]);
    const columns = columnsOf(zeros, "da", "2026-12", labels);
    expect(columns.map((c) => c.reached)).toEqual([true, false]);
  });

  // A month of zeros that has come is a month with nothing booked: its running total shows (the re-check of #28).
  it("reach every month up to this one, zeros too, and none after it", () => {
    const f = finances([
      ["2026-09", amount("100000"), amount("100000")],
      ["2026-10", amount("50000"), amount("150000")],
      ["2026-11", amount("0"), amount("150000")],
      ["2026-12", amount("0"), amount("150000")],
      ["2027-01", amount("0"), amount("150000")],
    ]);
    const columns = columnsOf(f, "da", "2026-12", labels);
    expect(columns.map((c) => c.reached)).toEqual([true, true, true, true, false]);
    expect(columns[3]?.running.cost).toEqual(amount("150000"));
  });

  it("leave out Før opstart when the sheet records nothing before the start", () => {
    expect(columnsOf(finances([["2026-03", amount("1"), amount("1")]]), "da", "2026-03", labels).map((c) => c.key)).toEqual(["m0"]);
  });

  // A running total for a month nothing was recorded in yet would read as if it had been.
  it("show no running total after the last month that records anything, or after this month", () => {
    // This month (May) records nothing but has come: its total shows. June hasn't come.
    const columns = columnsOf(months, "da", "2026-05", labels);
    expect(columns.map((c) => c.reached)).toEqual([true, true, true, true, false]);
    expect(columns[3]?.running.cost).toEqual(amount("220"));
    expect(columns[4]?.running).toEqual(mf(blank, blank));
    // Seen from April, May hasn't come either.
    expect(columnsOf(months, "da", "2026-04", labels).map((c) => c.reached)).toEqual([true, true, true, false, false]);
  });

  it("when crowded, label every third month, the years and this month, so labels never collide", () => {
    const many = finances(
      Array.from({ length: CROWDED + 10 }, (_, i): [string, SheetValue, SheetValue] => {
        const month = `${2026 + Math.floor((i + 2) / 12)}-${String(((i + 2) % 12) + 1).padStart(2, "0")}`;
        return [month, amount("1"), amount(String(i + 1))];
      }),
    );
    const columns = columnsOf(many, "en", "2026-08", labels);
    const labelled = columns.filter((c) => c.short !== "").map((c) => c.key);
    expect(labelled).toContain("m5"); // August 2026: this month
    expect(labelled).toContain("m10"); // January 2027
    expect(labelled).not.toContain("m1");
    expect(columns[10]?.year).toBe("2027");
  });

  it("marks the new year even when a sheet skips January", () => {
    const skipped = finances([
      ["2026-12", amount("10"), amount("10")],
      ["2027-02", amount("20"), amount("30")],
    ]);
    expect(columnsOf(skipped, "en", "2027-02", labels).map((c) => c.year)).toEqual(["2026", "2027"]);
  });

  it("are the sheet's own headers while the year is unknown", () => {
    const unknown: Finances = {
      ...finances([]),
      months: [{ month: null, label: "Kolonne Q", figures: mf(amount("1"), blank), running: mf(amount("1"), blank) }],
    };
    expect(columnsOf(unknown, "da", "2026-12", labels).map((c) => [c.name, c.short])).toEqual([["Kolonne Q", "Kolonne Q"]]);
  });
});

describe("months against lines", () => {
  const columns = (f: Finances) => columnsOf(f, "da", "2026-12", labels);

  it("names both totals when the months don't add up to the lines", () => {
    const f = finances([["2026-03", amount("130"), amount("1580450.5")]], undefined, cf(amount("1"), amount("1610450.5"), amount("0")));
    expect(monthsAgainstLines(f, columns(f))).toEqual({ months: "1580450.5", lines: "1610450.5" });
  });

  it("says nothing when they agree, when either is unknown, or when months were left out", () => {
    const agree = finances([["2026-03", amount("130"), amount("220")]], undefined, cf(blank, amount("220"), blank));
    expect(monthsAgainstLines(agree, columns(agree))).toBeNull();
    // A few øre apart is the rounding the import accepts, not a difference worth a sentence.
    const rounding = finances([["2026-03", amount("130"), amount("220.03")]], undefined, cf(blank, amount("220"), blank));
    expect(monthsAgainstLines(rounding, columns(rounding))).toBeNull();
    const unknown = finances([["2026-03", error, error]], undefined, cf(blank, amount("220"), blank));
    expect(monthsAgainstLines(unknown, columns(unknown))).toBeNull();
    // Months of nothing but zeros against lines with spending: still a difference worth saying.
    const zeros = finances([["2026-03", amount("0"), amount("0")]], undefined, cf(blank, amount("5000"), blank));
    expect(monthsAgainstLines(zeros, columns(zeros))).toEqual({ months: "0", lines: "5000" });
    const cut = { ...finances([["2026-03", amount("1"), amount("1")]], undefined, cf(blank, amount("220"), blank)), moreMonths: 3 };
    expect(monthsAgainstLines(cut, columns(cut))).toBeNull();
  });
});

describe("axis labels", () => {
  it.each([
    // Thousands say kroner, as Bemanding's "t kr." do: a bare "t" is hours in Timer and Bemanding (the QA run of 2026-12-18).
    ["da", 250_000, "250 t kr."],
    ["da", 1_250, "1,25 t kr."],
    ["da", 1_250_000, "1,25 mio."],
    ["en", 1_250, "1.25k"],
    ["en", 0.25, "0.25"],
    ["en", -25_000, "−25k"],
  ] as const)("%s %d reads %s", (lang, value, expected) => {
    expect(axisAmount(lang, value).replaceAll(" ", " ")).toBe(expected);
  });

  // The audit of 2026-12-21 (charts 10): "500 t kr." beside "1 mio." mixed units on one axis.
  it.each([
    ["da", 500_000, 1_000_000, "0,5 mio."],
    ["da", -500_000, 1_000_000, "−0,5 mio."],
    ["da", 0, 1_000_000, "0"],
    ["da", 750, 1_500, "0,75 t kr."],
    ["da", 400_000, 800_000, "400 t kr."],
    ["en", 750_000, 1_500_000, "0.75m"],
  ] as const)("%s %d on an axis up to %d reads %s", (lang, value, largest, expected) => {
    expect(axisAmount(lang, value, largest).replaceAll(" ", " ")).toBe(expected);
  });
});

// The owner's decision 17 of 2026-12-21: a chart's headline in compact units, the exact amounts in its readout and table.
describe("headline amounts", () => {
  const d = parseDecimal;
  it.each([
    // In the unit of the sentence's largest: Ind og ud's "7,5 mio. ind · 0,6 mio. forfalden · 0,8 mio. ud".
    ["da", "7512345.67", "7512345.67", "7,5 mio."],
    ["da", "612000", "7512345.67", "0,6 mio."],
    ["da", "1884000", "1884000", "1,9 mio."],
    ["da", "2000000", "2000000", "2,0 mio."],
    // Half away from zero, worked out exactly: 1.250.000 is 1,3 mio., not a float's 1,2.
    ["da", "1250000", "1250000", "1,3 mio."],
    // Thousands whole, and kroner said, as the axes and Bemanding say them: a bare "t" is hours.
    ["da", "416100", "416100", "416 t kr."],
    ["da", "41610", "416100", "42 t kr."],
    // Under 10.000 kroner, whole kroner.
    ["da", "4500.40", "4500.40", "4.500 kr."],
    ["da", "0", "4500", "0 kr."],
    // Never zero for an amount that isn't.
    ["da", "12000", "7500000", "<0,1 mio."],
    ["da", "400", "416100", "<1 t kr."],
    ["da", "0", "7500000", "0,0 mio."],
    ["da", "-2500000", "2500000", "−2,5 mio."],
    ["da", "1500000000", "1500000000", "1,5 mia."],
    ["en", "7512345.67", "7512345.67", "7.5m"],
    ["en", "612000", "612000", "612k"],
    ["en", "4500", "4500", "DKK 4,500"],
  ] as const)("%s %s beside %s reads %s", (lang, value, largest, expected) => {
    expect(headlineAmount(lang, d(value), d(largest)).replaceAll("\u00a0", " ")).toBe(expected);
  });
});

describe("an amount in a sentence of its own", () => {
  it.each([
    ["da", "1884000", "1,9 mio. kr."],
    ["da", "416100", "416 t kr."],
    ["da", "4500", "4.500 kr."],
    ["en", "1884000", "DKK 1.9m"],
    ["en", "416100", "DKK 416k"],
    ["en", "4500", "DKK 4,500"],
  ] as const)("%s %s says its currency once: %s", (lang, value, expected) => {
    expect(headlineMoney(lang, parseDecimal(value)).replaceAll("\u00a0", " ")).toBe(expected);
  });
});

describe("currentMonth", () => {
  it("is Copenhagen's month, not UTC's", () => {
    expect(currentMonth(new Date("2026-11-30T23:30:00Z"))).toBe("2026-12");
    expect(currentMonth(new Date("2026-12-31T23:30:00Z"))).toBe("2027-01");
    expect(currentMonth(new Date("2026-07-31T21:59:00Z"))).toBe("2026-07");
  });
});
