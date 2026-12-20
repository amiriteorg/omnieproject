import { desktopUi } from "@omnie/localization";
import { describe, expect, it } from "vitest";
import { reportBook, reportCsv } from "./export.ts";
import { emptySheet, type Sheet } from "./my-hours.ts";
import type { RecordHead } from "./records.ts";
import {
  type Crew,
  dayHours,
  dueDay,
  type KeptSheet,
  lateMonths,
  monthByProject,
  monthPeople,
  shade,
  teamFlaws,
  teamReport,
  workOf,
} from "./team-hours.ts";

// Timer: everyone's month, as the office sees it. Invented people and projects only.

const CREWS: Crew[] = [
  {
    project: "036",
    projectName: "Testvej 1",
    people: [
      { user: "u1", name: "Ida Testesen", from: "2026-11-02", to: null },
      { user: "u2", name: "Bo Prøve", from: "2026-11-02", to: "2026-12-11" },
    ],
  },
  { project: "041", projectName: "Prøvegade 3", people: [{ user: "u3", name: "Alma Eksempel", from: "2026-12-01", to: null }] },
  { project: "050", projectName: "Gammelvej 9", people: [{ user: "u4", name: "Carl Før", from: "2026-01-05", to: "2026-10-30" }] },
];

function head(person: string, state: RecordHead["state"] = "draft"): RecordHead {
  return {
    kind: "timesheet",
    id: `ts-${person}`,
    project: null,
    subject: person,
    title: `${person}, timer december 2026`,
    version: 1,
    state,
    createdAt: "2026-12-01T08:00:00Z",
    createdBy: person,
    updatedAt: "2026-12-01T08:00:00Z",
    updatedBy: person,
    approvedAt: state === "approved" ? "2026-12-02T08:00:00Z" : null,
    approvedBy: state === "approved" ? "boss" : null,
    approvedRole: state === "approved" ? "project-manager" : null,
    approvedNote: null,
  };
}

const kept = (person: string, name: string, days: Sheet["days"], state: RecordHead["state"] = "draft", month = "2026-12"): KeptSheet => ({
  head: head(person, state),
  sheet: { ...emptySheet(person, name, month), days },
});
const day = (date: string, ...lines: [string, string, string?][]) => ({
  date,
  lines: lines.map(([project, hours, note]) => ({ project, hours, note: note ?? "" })),
});

const IDA = kept("u1", "Ida Testesen", [
  day("2026-12-01", ["036", "7.5"]),
  day("2026-12-02", ["036", "4"], ["041", "3.5", "Hjalp Alma"]),
  // 3 December: nothing, between two weekdays with hours.
  day("2026-12-04", ["036", "12.25"]),
  day("2026-12-07", ["036", "7.5"]),
]);
const BO = kept("u2", "Bo Prøve", [day("2026-12-14", ["036", "7"])], "approved");

describe("Timer", () => {
  it("has each person with a month, then each on a crew that month without one, by name", () => {
    const people = monthPeople("2026-12", [BO, IDA], CREWS);
    expect(people.map((p) => [p.name, p.kept === null, p.total])).toEqual([
      ["Alma Eksempel", true, 0],
      ["Bo Prøve", false, 28],
      ["Ida Testesen", false, 30 + 30 + 49 + 30],
    ]);
    // Carl's crew ended in October: he isn't in December.
    expect(people.some((p) => p.person === "u4")).toBe(false);
    // A month the list didn't ask for is left out.
    expect(monthPeople("2026-11", [IDA], CREWS).find((p) => p.person === "u1")?.kept).toBeNull();
  });

  it("adds the month up by project, most first, and a person's day", () => {
    const people = monthPeople("2026-12", [IDA, BO], CREWS);
    expect(monthByProject(people)).toEqual([
      { project: "036", quarters: 30 + 16 + 49 + 30 + 28, people: 2 },
      { project: "041", quarters: 14, people: 1 },
    ]);
    const ida = people.find((p) => p.person === "u1");
    expect(ida && [dayHours(ida, "2026-12-02"), dayHours(ida, "2026-12-03")]).toEqual([30, 0]);
  });

  it("finds hours off the crew, a long day, a forgotten weekday, a month not approved by the 5th and one not begun", () => {
    const people = monthPeople("2026-12", [IDA, BO], CREWS);
    // Today 15 December: the month isn't over, so nothing about approving or a missing month yet. Bo's crew ended on the
    // 11th, so his hours on the 14th are off it; but his month is approved, and an approved month isn't asked about again.
    expect(teamFlaws("2026-12", people, CREWS, "2026-12-15")).toEqual([
      { kind: "not-on", person: "u1", name: "Ida Testesen", date: "2026-12-02", project: "041" },
      { kind: "long-day", person: "u1", name: "Ida Testesen", date: "2026-12-04", quarters: 49 },
      { kind: "gap", person: "u1", name: "Ida Testesen", date: "2026-12-03" },
    ]);
    const boDraft = kept("u2", "Bo Prøve", [day("2026-12-14", ["036", "7"])]);
    expect(teamFlaws("2026-12", monthPeople("2026-12", [boDraft], CREWS), CREWS, "2026-12-15")).toEqual([
      { kind: "not-on", person: "u2", name: "Bo Prøve", date: "2026-12-14", project: "036" },
    ]);
    // On 6 January the month is over and past the 5th: Alma has none, Ida's isn't approved. Bo's is approved.
    const late = teamFlaws("2026-12", people, CREWS, "2027-01-06");
    expect(late.filter((f) => f.kind === "unapproved" || f.kind === "missing")).toEqual([
      { kind: "missing", person: "u3", name: "Alma Eksempel" },
      { kind: "unapproved", person: "u1", name: "Ida Testesen" },
    ]);
    // On the 5th itself it isn't late yet.
    expect(teamFlaws("2026-12", people, CREWS, "2027-01-05").some((f) => f.kind === "unapproved")).toBe(false);
  });

  it("says a gap only on a crew's weekday between weekdays with hours, never at a weekend or before a crew begins", () => {
    // Friday 4th and Monday 7th: the weekend between is no gap.
    const weekend = kept("u1", "Ida Testesen", [day("2026-12-04", ["036", "7"]), day("2026-12-07", ["036", "7"])]);
    expect(teamFlaws("2026-12", monthPeople("2026-12", [weekend], CREWS), CREWS, "2026-12-15").filter((f) => f.person === "u1")).toEqual(
      [],
    );
    // Alma's crew begins on Tuesday 1 December; the 1st, before her first hours, isn't between two.
    const alma = kept("u3", "Alma Eksempel", [day("2026-12-02", ["041", "7"]), day("2026-12-04", ["041", "7"])]);
    const found = teamFlaws("2026-12", monthPeople("2026-12", [alma], CREWS), CREWS, "2026-12-15").filter((f) => f.person === "u3");
    expect(found).toEqual([{ kind: "gap", person: "u3", name: "Alma Eksempel", date: "2026-12-03" }]);
    // Today isn't asked about: it may not be over.
    const today = kept("u3", "Alma Eksempel", [day("2026-12-02", ["041", "7"]), day("2026-12-04", ["041", "7"])]);
    expect(teamFlaws("2026-12", monthPeople("2026-12", [today], CREWS), CREWS, "2026-12-03").some((f) => f.kind === "gap")).toBe(false);
  });

  it("gives the projects a person is on from the crews, as Mine timer reads them", () => {
    expect(workOf(CREWS, "u2")).toEqual([{ project: "036", projectName: "Testvej 1", from: "2026-11-02", to: "2026-12-11" }]);
    expect(workOf(CREWS, "nobody")).toEqual([]);
  });

  it("says the months before the one shown that are past their day to be approved, oldest first", () => {
    const oct = kept("u2", "Bo Prøve", [], "draft", "2026-10");
    const novBo = kept("u2", "Bo Prøve", [], "draft", "2026-11");
    const novAlma = kept("u3", "Alma Eksempel", [], "draft", "2026-11");
    expect(dueDay("2026-12")).toBe("2027-01-05");
    // On 5 December November isn't late yet; on the 6th it is. The month shown isn't said again.
    expect(lateMonths([novBo, oct, novAlma], "2026-12", "2026-12-05")).toEqual([{ month: "2026-10", names: ["Bo Prøve"] }]);
    expect(lateMonths([novBo, oct, novAlma], "2026-12", "2026-12-06")).toEqual([
      { month: "2026-10", names: ["Bo Prøve"] },
      { month: "2026-11", names: ["Alma Eksempel", "Bo Prøve"] },
    ]);
    expect(lateMonths([novBo, oct], "2026-11", "2026-12-06")).toEqual([{ month: "2026-10", names: ["Bo Prøve"] }]);
  });

  it("shades a day by its hours in five steps", () => {
    expect([0, 1, 16, 17, 32, 33, 48, 49, 96].map(shade)).toEqual([0, 1, 1, 2, 2, 3, 3, 4, 4]);
  });

  it("exports the grid, every line and the projects, in Danish and English", () => {
    const people = monthPeople("2026-12", [IDA, BO], CREWS);
    const names = new Map(CREWS.map((c) => [c.project, c.projectName]));
    const report = teamReport(desktopUi("da").teamHours, "2026-12", "december 2026", people, names, false);
    const [grid, lines, projects] = report.tables;
    expect(grid?.header.length).toBe(1 + 31 + 2);
    expect(grid?.rows.map((r) => r.cells[0])).toEqual([
      { kind: "text", text: "Alma Eksempel" },
      { kind: "text", text: "Bo Prøve" },
      { kind: "text", text: "Ida Testesen" },
      { kind: "text", text: "I alt" },
    ]);
    const ida = grid?.rows[2]?.cells ?? [];
    expect([ida[1], ida[3], ida[32], ida[33]]).toEqual([
      { kind: "amount", amount: "7.5" },
      null,
      { kind: "amount", amount: "34.75" },
      { kind: "text", text: "Ikke godkendt" },
    ]);
    expect(grid?.rows[1]?.cells[33]).toEqual({ kind: "text", text: "Godkendt" });
    expect(grid?.rows[0]?.cells[33]).toEqual({ kind: "text", text: "Ingen timeseddel" });
    expect(grid?.rows[3]?.cells[32]).toEqual({ kind: "amount", amount: "41.75" });
    expect(lines?.rows.length).toBe(6);
    expect(lines?.rows.find((r) => r.cells[5] !== null)?.cells).toEqual([
      { kind: "text", text: "Ida Testesen" },
      { kind: "text", text: "2026-12-02" },
      { kind: "text", text: "041" },
      { kind: "text", text: "Prøvegade 3" },
      { kind: "amount", amount: "3.5" },
      { kind: "text", text: "Hjalp Alma" },
    ]);
    expect(projects?.rows[0]?.cells).toEqual([
      { kind: "text", text: "036" },
      { kind: "text", text: "Testvej 1" },
      { kind: "amount", amount: "38.25" },
      { kind: "count", count: 2 },
    ]);
    // Both forms read: a CSV in Danish style, a workbook with a sheet per table.
    expect(reportCsv(report, "da")).toContain('"Ida Testesen";7,5;');
    expect(reportBook(report).sheets.map((s) => s.name)).toEqual(["Måneden", "Linjer", "Projekter"]);
    const en = teamReport(desktopUi("en").teamHours, "2026-12", "December 2026", people, names, false);
    expect(en.tables.map((t) => t.sheet)).toEqual(["Month", "Lines", "Projects"]);
    // A month not over yet is open, not "not approved"; an approved sheet in it stays approved.
    const open = teamReport(desktopUi("da").teamHours, "2026-12", "december 2026", people, names, true).tables[0];
    expect(open?.rows.slice(0, 3).map((r) => r.cells[33])).toEqual([
      { kind: "text", text: "Ingen timeseddel" },
      { kind: "text", text: "Godkendt" },
      { kind: "text", text: "Åben" },
    ]);
    const openEn = teamReport(desktopUi("en").teamHours, "2026-12", "December 2026", people, names, true).tables[0];
    expect(openEn?.rows[2]?.cells[33]).toEqual({ kind: "text", text: "Open" });
  });
});
