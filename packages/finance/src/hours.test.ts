import { describe, expect, it } from "vitest";
import {
  type HourRates,
  hoursByProject,
  isDate,
  onCrew,
  oneOf,
  type ProjectCrew,
  rateOn,
  readCrew,
  readRates,
  readTimesheet,
  type Timesheet,
  timesheetProblem,
} from "./hours.ts";

// Invented people and projects only.
const ADA = "ada-1";
const BO = "bo-2";

const crewBody = {
  format: 1,
  projectName: "036 Strandvejen 12",
  people: [
    { user: ADA, name: "Ada Invented", from: "2026-11-02", to: "2026-12-18" },
    { user: BO, name: "Bo Invented", from: "2026-12-01", to: null },
  ],
  note: "",
};

const sheetBody = {
  format: 1,
  person: ADA,
  name: "Ada Invented",
  month: "2026-12",
  days: [
    { date: "2026-12-01", lines: [{ project: "036", hours: "7.5", note: "" }] },
    {
      date: "2026-12-02",
      lines: [
        { project: "036", hours: "4", note: "Gelændere" },
        { project: "038", hours: "3.25", note: "" },
      ],
    },
  ],
  note: "",
};

const problemsOf = (read: { ok: boolean; problems?: readonly { path: string; problem: string }[] }) =>
  read.ok ? [] : (read.problems ?? []).map((p) => `${p.path}:${p.problem}`);

describe("a day in the calendar", () => {
  it("is a real date from 2000 to 2099", () => {
    expect(isDate("2026-12-31")).toBe(true);
    expect(isDate("2028-02-29")).toBe(true);
    expect(isDate("2026-02-29")).toBe(false);
    expect(isDate("2026-13-01")).toBe(false);
    expect(isDate("2026-12-1")).toBe(false);
    expect(isDate("1999-12-31")).toBe(false);
  });
});

describe("a project's crew", () => {
  it("reads who is on it, from which day to which", () => {
    const read = readCrew(crewBody);
    expect(read.ok).toBe(true);
    if (!read.ok) return;
    expect(read.crew.people.map((p) => [p.user, p.from, p.to])).toEqual([
      [ADA, "2026-11-02", "2026-12-18"],
      [BO, "2026-12-01", null],
    ]);
  });

  it("refuses a person twice, an end before the start, an ID that isn't one, a nameless person and an unknown key", () => {
    const read = readCrew({
      ...crewBody,
      people: [
        crewBody.people[0],
        { ...crewBody.people[0], from: "2026-12-10", to: null },
        { user: "not an id", name: "X", from: "2026-12-01", to: null },
        { user: "c-3", name: " ", from: "2026-12-05", to: "2026-12-04" },
        { user: "d-4", name: "D", from: "2026-12-05", to: null, rate: "500" },
      ],
    });
    expect(problemsOf(read)).toEqual([
      "people.1.user:duplicate",
      "people.2.user:not-text",
      "people.3.name:missing",
      "people.3.to:out-of-range",
      "people.4.rate:unknown",
    ]);
  });

  it("has a person on it from their first day to their last, inclusive", () => {
    const read = readCrew(crewBody);
    if (!read.ok) throw new Error("not read");
    expect(onCrew(read.crew, ADA, "2026-11-01")).toBe(false);
    expect(onCrew(read.crew, ADA, "2026-11-02")).toBe(true);
    expect(onCrew(read.crew, ADA, "2026-12-18")).toBe(true);
    expect(onCrew(read.crew, ADA, "2026-12-19")).toBe(false);
    expect(onCrew(read.crew, BO, "2027-06-01")).toBe(true);
    expect(onCrew(read.crew, "e-5", "2026-12-10")).toBe(false);
  });
});

describe("a person's timesheet for a month", () => {
  it("reads their days and works out the hours by day and by project", () => {
    const read = readTimesheet(sheetBody);
    expect(read.ok).toBe(true);
    if (!read.ok) return;
    expect(read.figures.total.toFixed()).toBe("14.75");
    expect(read.figures.projects.map((p) => [p.project, p.hours.toFixed()])).toEqual([
      ["036", "11.5"],
      ["038", "3.25"],
    ]);
    expect(read.figures.days.map((d) => d.hours.toFixed())).toEqual(["7.5", "7.25"]);
  });

  it("refuses hours that aren't to the quarter hour, none, or more than a day has", () => {
    const line = (hours: string) => ({ project: "036", hours, note: "" });
    const read = readTimesheet({
      ...sheetBody,
      days: [
        { date: "2026-12-01", lines: [line("7.3")] },
        { date: "2026-12-02", lines: [line("0")] },
        { date: "2026-12-03", lines: [line("24.25")] },
        { date: "2026-12-04", lines: [line("12"), line("12.25")] },
        { date: "2026-12-05", lines: [line("12"), line("12")] },
      ],
    });
    expect(problemsOf(read)).toEqual([
      "days.0.lines.0.hours:out-of-range",
      "days.1.lines.0.hours:out-of-range",
      "days.2.lines.0.hours:out-of-range",
      "days.3.lines:out-of-range",
    ]);
  });

  it("refuses a day outside the month, a day twice, days out of order, and a line without a project", () => {
    const day = (date: string) => ({ date, lines: [{ project: "036", hours: "1", note: "" }] });
    const read = readTimesheet({
      ...sheetBody,
      days: [
        day("2026-12-03"),
        day("2026-12-03"),
        day("2026-12-02"),
        day("2026-11-30"),
        { date: "2026-12-09", lines: [{ project: "", hours: "1", note: "" }] },
      ],
    });
    expect(problemsOf(read)).toEqual([
      "days.1.date:duplicate",
      "days.2.date:out-of-range",
      "days.3.date:out-of-range",
      "days.4.lines.0.project:missing",
    ]);
  });

  it("refuses more lines on a day than a day is split into", () => {
    const lines = Array.from({ length: 13 }, () => ({ project: "036", hours: "0.25", note: "" }));
    expect(problemsOf(readTimesheet({ ...sheetBody, days: [{ date: "2026-12-01", lines }] }))).toEqual(["days.0.lines:too-many"]);
  });
});

describe("what an hour costs", () => {
  const rates = {
    format: 1,
    currency: "DKK",
    people: [
      { user: ADA, name: "Ada Invented", rate: "400", from: "2026-01-01" },
      { user: ADA, name: "Ada Invented", rate: "425.50", from: "2026-12-02" },
    ],
  };

  it("is the person's rate from the latest date on or before the day, or none before their first", () => {
    const read = readRates(rates);
    if (!read.ok) throw new Error("not read");
    expect(rateOn(read.rates, ADA, "2025-12-31")).toBeNull();
    expect(rateOn(read.rates, ADA, "2026-12-01")?.toFixed()).toBe("400");
    expect(rateOn(read.rates, ADA, "2026-12-02")?.toFixed()).toBe("425.5");
    expect(rateOn(read.rates, BO, "2026-12-02")).toBeNull();
  });

  it("refuses a person's rate from the same day twice", () => {
    expect(problemsOf(readRates({ ...rates, people: [rates.people[0], { ...rates.people[1], from: "2026-01-01" }] }))).toEqual([
      "people.1.from:duplicate",
    ]);
  });

  it("costs each project's hours at each person's rate on the day, and says the hours with no rate", () => {
    const sheet = readTimesheet(sheetBody);
    const other = readTimesheet({ ...sheetBody, person: BO, name: "Bo Invented" });
    const read = readRates(rates);
    if (!sheet.ok || !other.ok || !read.ok) throw new Error("not read");
    const by = hoursByProject([sheet.timesheet, other.timesheet], read.rates as HourRates);
    expect(by.map((p) => [p.project, p.hours.toFixed(), p.cost.toFixed(), p.unpriced.toFixed()])).toEqual([
      // Ada: 7.5 h at 400 on the 1st, 4 h at 425.50 on the 2nd; Bo has no rate.
      ["036", "23", "4702", "11.5"],
      ["038", "6.5", "1382.88", "3.25"],
    ]);
  });
});

describe("checked against the organization's other records", () => {
  const crewRead = readCrew(crewBody);
  const sheetRead = readTimesheet(sheetBody);
  if (!crewRead.ok || !sheetRead.ok) throw new Error("not read");
  const crew: ProjectCrew = crewRead.crew;
  const sheet: Timesheet = sheetRead.timesheet;
  const crews = (map: Record<string, ProjectCrew>) => (project: string) => map[project] ?? null;

  it("keeps one crew per project, and one list of rates", () => {
    expect(oneOf(null, [], "crew-exists")).toBeNull();
    expect(oneOf("a", ["a"], "crew-exists")).toBeNull();
    expect(oneOf(null, ["a"], "crew-exists")).toBe("crew-exists");
    expect(oneOf("b", ["a", "b"], "rates-exist")).toBe("rates-exist");
  });

  it("keeps a person's month once, its days up to today, and every line on a project they are on that day", () => {
    const both = crews({ "036": crew, "038": crew });
    expect(timesheetProblem(null, sheet, [], both, "2026-12-15")).toBeNull();
    expect(timesheetProblem("t1", sheet, ["t1"], both, "2026-12-15")).toBeNull();
    expect(timesheetProblem(null, sheet, ["t1"], both, "2026-12-15")).toBe("timesheet-exists");
    expect(timesheetProblem(null, sheet, [], both, "2026-12-01")).toBe("future-day");
    // 038 has no crew; Ada off the crew from the 19th.
    expect(timesheetProblem(null, sheet, [], crews({ "036": crew }), "2026-12-15")).toBe("not-on-crew");
    const late: Timesheet = { ...sheet, days: [{ date: "2026-12-19", lines: [{ project: "036", hours: "1", note: "" }] }] };
    expect(timesheetProblem(null, late, [], both, "2026-12-20")).toBe("not-on-crew");
    // A day with no lines says nothing about a project, today or not.
    const empty: Timesheet = { ...sheet, days: [{ date: "2026-12-31", lines: [] }] };
    expect(timesheetProblem(null, empty, [], both, "2026-12-15")).toBeNull();
  });
});
