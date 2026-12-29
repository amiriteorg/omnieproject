import { describe, expect, it } from "vitest";
import {
  addDays,
  DEFAULT_SETTINGS,
  dueBy,
  type HoursPeriod,
  isCalendarMonths,
  nextPeriod,
  periodOf,
  periodsFrom,
  previousPeriod,
  readSettings,
  settingsProblem,
} from "./settings.ts";

const body = (hours: unknown, paid: unknown = { from: "economic" }) => ({ format: 1, hours, paid });
const month: HoursPeriod = { unit: "month", every: 1, from: "2026-01-01" };

describe("the organization's settings", () => {
  it("reads the defaults back as they are", () => {
    const read = readSettings(DEFAULT_SETTINGS);
    expect(read.ok && read.settings).toEqual(DEFAULT_SETTINGS);
  });

  it("reads every period a firm may approve by", () => {
    for (const period of [
      { unit: "week", every: 1, from: "2026-12-14" },
      { unit: "week", every: 2, from: "2026-12-07" },
      { unit: "month", every: 1, from: "2026-01-16" },
      { unit: "day", every: 10, from: "2026-12-03" },
      { unit: "week", every: 4, from: "2026-11-30" },
    ]) {
      expect(readSettings(body({ period, dueDays: 3 })).ok).toBe(true);
    }
  });

  it("refuses a week that doesn't start on a Monday, a month's day not every month has, and too many", () => {
    const problems = (period: unknown, dueDays = 5) => {
      const read = readSettings(body({ period, dueDays }));
      return read.ok ? [] : read.problems.map((p) => `${p.path}:${p.problem}`);
    };
    expect(problems({ unit: "week", every: 1, from: "2026-12-15" })).toEqual(["hours.period.from:out-of-range"]);
    expect(problems({ unit: "month", every: 1, from: "2026-01-29" })).toEqual(["hours.period.from:out-of-range"]);
    expect(problems({ unit: "week", every: 9, from: "2026-12-14" })).toEqual(["hours.period.every:out-of-range"]);
    expect(problems({ unit: "day", every: 0, from: "2026-12-14" })).toEqual(["hours.period.every:out-of-range"]);
    expect(problems({ unit: "year", every: 1, from: "2026-12-14" })).toContain("hours.period.unit:unknown");
    expect(problems(month, 61)).toEqual(["hours.dueDays:out-of-range"]);
  });

  it("is the organization's one: a second is refused, the one kept saved again is not", () => {
    expect(settingsProblem(null, [])).toBeNull();
    expect(settingsProblem(null, ["s1"])).toBe("settings-exist");
    expect(settingsProblem("s1", ["s1"])).toBeNull();
  });

  it("keeps what the organization is on its paper, and is as it was where none of it is given", () => {
    const old = body({ period: month, dueDays: 5 });
    const read = (company: unknown) => readSettings({ ...old, company });
    const before = readSettings(old);
    expect(before.ok && "company" in before.settings).toBe(false);
    const given = { cvr: "12345678", address: "Eksempelvej 1", city: "5000 Odense C", phone: "", email: "" };
    const got = read(given);
    expect(got.ok && got.settings.company).toEqual(given);
    const none = read({ cvr: "", address: "", city: "", phone: "", email: "" });
    expect(none.ok && none.settings).toEqual(before.ok && before.settings);
  });

  it("refuses a CVR number that isn't eight digits, a field too long and one it doesn't know", () => {
    const problems = (company: unknown) => {
      const read = readSettings({ ...body({ period: month, dueDays: 5 }), company });
      return read.ok ? [] : read.problems.map((p) => `${p.path}:${p.problem}`);
    };
    const all = { cvr: "", address: "", city: "", phone: "", email: "" };
    expect(problems({ ...all, cvr: "1234567" })).toEqual(["company.cvr:out-of-range"]);
    expect(problems({ ...all, cvr: "1234567a" })).toEqual(["company.cvr:out-of-range"]);
    expect(problems({ ...all, address: "x".repeat(121) })).toHaveLength(1);
    expect(problems({ ...all, ean: "1" })).toEqual(["company.ean:unknown"]);
    expect(problems("12345678")).toEqual(["company:unknown"]);
  });

  it("refuses an unknown source of Betalt and anything else", () => {
    const read = readSettings({ ...body({ period: month, dueDays: 5 }, { from: "bank" }), extra: 1 });
    expect(read.ok ? [] : read.problems.map((p) => `${p.path}:${p.problem}`).sort()).toEqual(["extra:unknown", "paid.from:unknown"]);
  });
});

describe("periods", () => {
  it("a calendar month, as hours were approved before", () => {
    expect(periodOf(month, "2026-02-14")).toEqual({ from: "2026-02-01", to: "2026-02-28" });
    expect(periodOf(month, "2028-02-29")).toEqual({ from: "2028-02-01", to: "2028-02-29" });
    expect(isCalendarMonths(month)).toBe(true);
    expect(dueBy(periodOf(month, "2026-11-30"), 5)).toBe("2026-12-05");
  });

  it("a week, and two, across a new year", () => {
    const week: HoursPeriod = { unit: "week", every: 1, from: "2026-12-14" };
    expect(periodOf(week, "2026-12-31")).toEqual({ from: "2026-12-28", to: "2027-01-03" });
    const two: HoursPeriod = { unit: "week", every: 2, from: "2026-12-07" };
    expect(periodOf(two, "2026-12-21")).toEqual({ from: "2026-12-21", to: "2027-01-03" });
    expect(nextPeriod(two, periodOf(two, "2026-12-21"))).toEqual({ from: "2027-01-04", to: "2027-01-17" });
    // Before the first period too.
    expect(periodOf(two, "2026-12-06")).toEqual({ from: "2026-11-23", to: "2026-12-06" });
    expect(isCalendarMonths(two)).toBe(false);
  });

  it("a month from the 16th to the 15th, across February and a new year", () => {
    const pay: HoursPeriod = { unit: "month", every: 1, from: "2026-01-16" };
    expect(periodOf(pay, "2026-03-10")).toEqual({ from: "2026-02-16", to: "2026-03-15" });
    expect(periodOf(pay, "2026-03-16")).toEqual({ from: "2026-03-16", to: "2026-04-15" });
    expect(periodOf(pay, "2027-01-02")).toEqual({ from: "2026-12-16", to: "2027-01-15" });
    expect(isCalendarMonths(pay)).toBe(false);
  });

  it("every 10 days, and every 3 months", () => {
    const ten: HoursPeriod = { unit: "day", every: 10, from: "2026-12-03" };
    expect(periodOf(ten, "2026-12-21")).toEqual({ from: "2026-12-13", to: "2026-12-22" });
    expect(previousPeriod(ten, periodOf(ten, "2026-12-21"))).toEqual({ from: "2026-12-03", to: "2026-12-12" });
    const quarter: HoursPeriod = { unit: "month", every: 3, from: "2026-01-01" };
    expect(periodOf(quarter, "2026-12-21")).toEqual({ from: "2026-10-01", to: "2026-12-31" });
  });

  it("the next periods, each where the last ended", () => {
    const week: HoursPeriod = { unit: "week", every: 1, from: "2026-12-14" };
    const next = periodsFrom(week, "2026-12-21", 3);
    expect(next.map((p) => p.from)).toEqual(["2026-12-21", "2026-12-28", "2027-01-04"]);
    for (const [i, p] of next.slice(1).entries()) expect(p.from).toBe(addDays((next[i] as { to: string }).to, 1));
  });
});
