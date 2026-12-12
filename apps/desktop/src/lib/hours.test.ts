import { describe, expect, it } from "vitest";
import {
  fromEconomy,
  hoursFigure,
  offerDifference,
  progressFilled,
  sectionsAgainstBudget,
  sectionsShown,
  thisWeek,
  toTenths,
} from "./hours.ts";
import type { HoursPlan, SheetValue } from "./ipc.ts";

// Invented hours only.
const v = (amount: string): SheetValue => ({ state: "amount", amount });
const blank: SheetValue = { state: "blank" };
const week = (produced: SheetValue, consumed: SheetValue) => ({
  produced: { previous: blank, this: produced, change: blank },
  consumed: { previous: blank, this: consumed, change: blank },
  deviation: { previous: blank, this: blank, change: blank },
});
const hours = (extra: Partial<HoursPlan> = {}): HoursPlan => ({
  sheet: "Timeregistrering",
  problem: null,
  budget: v("76.733333"),
  offerCheck: v("76.733333"),
  difference: v("0"),
  produced: blank,
  consumed: blank,
  deviation: blank,
  siteManager: blank,
  waiting: blank,
  weather: blank,
  completionBudget: null,
  completionActual: blank,
  week: null,
  fitters: blank,
  sections: [],
  moreTasks: 0,
  tasksTotal: v("76.733333"),
  leftOut: false,
  ...extra,
});

describe("hoursFigure", () => {
  it("tells a missing line, one not filled in, one that can't be read and a number of hours apart", () => {
    expect(hoursFigure(null)).toEqual({ state: "absent" });
    expect(hoursFigure(blank)).toEqual({ state: "not-filled" });
    expect(hoursFigure({ state: "error" })).toEqual({ state: "unreadable" });
    expect(hoursFigure({ state: "too-large" })).toEqual({ state: "too-large" });
    expect(hoursFigure(v("0"))).toEqual({ state: "hours", hours: "0" });
  });
});

describe("toTenths", () => {
  it("rounds exactly to a tenth, half away from zero", () => {
    expect(toTenths("13.333333")).toBe("13.3");
    expect(toTenths("76.733333")).toBe("76.7");
    expect(toTenths("0.05")).toBe("0.1");
    expect(toTenths("-0.05")).toBe("-0.1");
    expect(toTenths("-0.04")).toBe("0");
    expect(toTenths("39.999999")).toBe("40");
    expect(toTenths("x")).toBeNull();
  });
});

describe("progressFilled", () => {
  it("is false while produced and used are both not filled in, true once either is, 0 included", () => {
    expect(progressFilled(hours())).toBe(false);
    expect(progressFilled(hours({ produced: null, consumed: null }))).toBe(false);
    expect(progressFilled(hours({ produced: v("40"), consumed: v("0") }))).toBe(true);
    expect(progressFilled(hours({ consumed: { state: "error" } }))).toBe(true);
  });
});

describe("fromEconomy", () => {
  it("lists only the figures filled in, in order", () => {
    expect(fromEconomy(hours())).toEqual([]);
    expect(fromEconomy(hours({ siteManager: v("6"), weather: v("0"), waiting: blank }))).toEqual([
      { which: "siteManager", value: v("6") },
      { which: "weather", value: v("0") },
    ]);
  });
});

describe("offerDifference", () => {
  it("is the difference where it isn't 0 to the tenth", () => {
    expect(offerDifference(hours())).toBeNull();
    expect(offerDifference(hours({ difference: v("0.04") }))).toBeNull();
    expect(offerDifference(hours({ difference: v("-2.25") }))).toBe("-2.3");
    expect(offerDifference(hours({ difference: null }))).toBeNull();
    expect(offerDifference(hours({ difference: { state: "error" } }))).toBeNull();
  });
});

describe("sectionsShown and thisWeek", () => {
  it("shows the sections with tasks", () => {
    const task = { label: "Montage", cell: "A5", hours: v("4"), warning: null };
    const h = hours({
      sections: [
        { label: "Altaner", hours: v("4"), tasks: [task] },
        { label: "Platform", hours: v("0"), tasks: [] },
      ],
    });
    expect(sectionsShown(h).map((s) => s.label)).toEqual(["Altaner"]);
  });

  it("gives this week where the weekly table is filled in", () => {
    expect(thisWeek(hours())).toBeNull();
    expect(thisWeek(hours({ week: week(blank, blank) }))).toBeNull();
    expect(thisWeek(hours({ week: week(v("12.5"), v("0")) }))).toEqual({ produced: v("12.5"), consumed: v("0") });
  });
});

describe("sectionsAgainstBudget", () => {
  it("names the two where the sections' total and the sheet's budget differ to the tenth", () => {
    expect(sectionsAgainstBudget(hours())).toBeNull();
    expect(sectionsAgainstBudget(hours({ tasksTotal: v("76.74") }))).toBeNull();
    expect(sectionsAgainstBudget(hours({ budget: v("80") }))).toEqual({ sections: "76.733333", budget: "80" });
    expect(sectionsAgainstBudget(hours({ budget: blank }))).toBeNull();
    expect(sectionsAgainstBudget(hours({ tasksTotal: { state: "error" } }))).toBeNull();
  });
});
