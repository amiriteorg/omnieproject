import { desktopUi } from "@omnie/localization";
import { describe, expect, it } from "vitest";
import { reportBook, reportCsv } from "./export.ts";
import { emptySheet, type Sheet } from "./my-hours.ts";
import type { RecordHead } from "./records.ts";
import {
  approvalOf,
  type Crew,
  dayHours,
  dueDay,
  type KeptApproval,
  type KeptSheet,
  lateMonths,
  latePeriods,
  monthByProject,
  monthPeople,
  monthPeriod,
  periodFlaws,
  periodPeople,
  plannedCrews,
  shade,
  teamFlaws,
  teamReport,
  userAway,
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

  it("takes the crew plan's weeks as weeks on the project, and a day away as no day forgotten", () => {
    const plan = {
      format: 1 as const,
      people: [
        { id: "p1", name: "Ida Testesen", role: "", user: "u1" },
        { id: "p9", name: "Uden Bruger", role: "", user: null },
      ],
      assignments: [
        { id: "a1", person: "p1", project: "041", projectName: "Prøvegade 3", from: "2026-11-30", weeks: 1 },
        { id: "a2", person: "p9", project: "041", projectName: "Prøvegade 3", from: "2026-11-30", weeks: 1 },
      ],
      away: [
        { id: "w1", person: "p1", kind: "absent" as const, from: "2026-12-03", to: "2026-12-03" },
        { id: "w2", person: "p9", kind: "holiday" as const, from: "2026-12-03", to: "2026-12-03" },
      ],
    };
    const crews = [...CREWS, ...plannedCrews(plan)];
    expect(plannedCrews(plan)).toEqual([
      { project: "041", projectName: "Prøvegade 3", people: [{ user: "u1", name: "Ida Testesen", from: "2026-11-30", to: "2026-12-06" }] },
    ]);
    expect(userAway(plan)).toEqual([{ person: "u1", kind: "absent", from: "2026-12-03", to: "2026-12-03" }]);
    const people = monthPeople("2026-12", [IDA], crews);
    // Without the plan: hours on 041 off its crew, and 3 December forgotten. With it, neither.
    expect(periodFlaws(monthPeriod("2026-12"), people, crews, "2026-12-15", 5, userAway(plan)).map((f) => f.kind)).toEqual(["long-day"]);
  });

  it("asks for no month from someone away all of it", () => {
    const people = monthPeople("2026-12", [], CREWS);
    const away = [{ person: "u1", kind: "holiday" as const, from: "2026-11-20", to: "2027-01-05" }];
    expect(periodFlaws(monthPeriod("2026-12"), people, CREWS, "2027-01-02", 5, away).map((f) => f.person)).toEqual(["u3", "u2"]);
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
    const report = teamReport(desktopUi("da").teamHours, monthPeriod("2026-12"), "december 2026", people, names, false);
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
      { kind: "date", date: "2026-12-02" },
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
    const en = teamReport(desktopUi("en").teamHours, monthPeriod("2026-12"), "December 2026", people, names, false);
    expect(en.tables.map((t) => t.sheet)).toEqual(["Month", "Lines", "Projects"]);
    // A month not over yet is open, not "not approved"; an approved sheet in it stays approved.
    const open = teamReport(desktopUi("da").teamHours, monthPeriod("2026-12"), "december 2026", people, names, true).tables[0];
    expect(open?.rows.slice(0, 3).map((r) => r.cells[33])).toEqual([
      { kind: "text", text: "Ingen timeseddel" },
      { kind: "text", text: "Godkendt" },
      { kind: "text", text: "Åben" },
    ]);
    const openEn = teamReport(desktopUi("en").teamHours, monthPeriod("2026-12"), "December 2026", people, names, true).tables[0];
    expect(openEn?.rows[2]?.cells[33]).toEqual({ kind: "text", text: "Open" });
  });
});

describe("Timer by a period other than the month (2026-12-21)", () => {
  // The week of Monday 30 November to Sunday 6 December, across the months: Ida's 30 November is in her November sheet.
  const WEEK = { from: "2026-11-30", to: "2026-12-06" };
  const WEEKLY = { unit: "week" as const, every: 1, from: "2026-11-02" };
  const IDA_NOV = kept("u1", "Ida Testesen", [day("2026-11-27", ["036", "7"]), day("2026-11-30", ["036", "6"])], "draft", "2026-11");
  const given = (person: string, from: string, to: string): KeptApproval => ({
    head: { ...head(person), kind: "hours-approval", id: `ha-${person}-${from}` },
    approval: { format: 1, person, name: person, from, to, days: [], note: "" },
  });

  it("has a person's days from each month the period meets, and only those", () => {
    const people = periodPeople(WEEK, [IDA, IDA_NOV, BO], CREWS, []);
    const ida = people.find((p) => p.person === "u1");
    // 30 November, 1, 2 and 4 December: 24 + 30 + 30 + 49 quarters; the 27th and the 7th are other weeks.
    expect(ida && [ida.total, ida.sheets.map((k) => k.sheet.month), dayHours(ida, "2026-11-30")]).toEqual([
      24 + 30 + 30 + 49,
      ["2026-11", "2026-12"],
      24,
    ]);
    // Bo's sheet has nothing in the week, and isn't approved for it: his December is, his November isn't kept.
    expect(people.map((p) => [p.name, p.approved])).toEqual([
      ["Alma Eksempel", false],
      ["Bo Prøve", false],
      ["Ida Testesen", false],
    ]);
  });

  it("is approved where every day is: in a timesheet approved, or an approval of the person's", () => {
    const whole = periodPeople(WEEK, [IDA, IDA_NOV], CREWS, [given("u1", "2026-11-30", "2026-12-06")]);
    expect(whole.find((p) => p.person === "u1")?.approved).toBe(true);
    const half = periodPeople(WEEK, [IDA, IDA_NOV], CREWS, [
      given("u1", "2026-11-30", "2026-12-02"),
      given("u3", "2026-11-30", "2026-12-06"),
    ]);
    // Bo, on 036's crew to the 11th, is in the week without a timesheet for it.
    expect(half.map((p) => [p.person, p.approved])).toEqual([
      ["u3", true],
      ["u2", false],
      ["u1", false],
    ]);
    // A week inside an approved December is approved.
    const inDecember = periodPeople({ from: "2026-12-07", to: "2026-12-13" }, [BO], CREWS, []);
    expect(inDecember.find((p) => p.person === "u2")?.approved).toBe(true);
  });

  it("counts the days approved, so a week approved shows in its month (the audit of 2026-12-21)", () => {
    // Ida's 30 November to 2 December approved: 3 of the week's 7 days; in December's month, 2 of its 31.
    const approvals = [given("u1", "2026-11-30", "2026-12-02")];
    const week = periodPeople(WEEK, [IDA, IDA_NOV], CREWS, approvals).find((p) => p.person === "u1");
    expect(week && [week.approved, week.approvedDays]).toEqual([false, 3]);
    const month = periodPeople(monthPeriod("2026-12"), [IDA], CREWS, approvals).find((p) => p.person === "u1");
    expect(month && [month.approved, month.approvedDays]).toEqual([false, 2]);
    // None approved: 0; all of them: the period's days.
    expect(periodPeople(WEEK, [IDA, IDA_NOV], CREWS, []).find((p) => p.person === "u1")?.approvedDays).toBe(0);
    const whole = periodPeople(WEEK, [IDA, IDA_NOV], CREWS, [given("u1", "2026-11-30", "2026-12-06")]).find((p) => p.person === "u1");
    expect(whole && [whole.approved, whole.approvedDays]).toEqual([true, 7]);
  });

  it("finds what is in the period only, and a week late its deadline after its last day", () => {
    const people = periodPeople(WEEK, [IDA, IDA_NOV], CREWS, []);
    const found = periodFlaws(WEEK, people, CREWS, "2026-12-12", 5);
    expect(found.filter((f) => f.person === "u1").map((f) => f.kind)).toEqual(["not-on", "long-day", "gap", "unapproved"]);
    // Due five days after Sunday the 6th: on the 11th it isn't late yet.
    expect(periodFlaws(WEEK, people, CREWS, "2026-12-11", 5).some((f) => f.kind === "unapproved")).toBe(false);
    // Approved, nothing is asked again.
    const approved = periodPeople(WEEK, [IDA, IDA_NOV], CREWS, [given("u1", "2026-11-30", "2026-12-06")]);
    expect(periodFlaws(WEEK, approved, CREWS, "2026-12-12", 5).filter((f) => f.person === "u1")).toEqual([]);
  });

  it("says the periods before the one shown with hours past their deadline and in no approval, oldest first", () => {
    const read = { kept: [IDA], drafts: [IDA_NOV], approvals: [] as KeptApproval[] };
    const shown = { from: "2026-12-14", to: "2026-12-20" };
    // On 15 December: the weeks of 23 November (the 27th) and 30 November are late; the week of 7 December, due the
    // 18th, isn't yet.
    expect(latePeriods(read, WEEKLY, 5, shown, "2026-12-15")).toEqual([
      { period: { from: "2026-11-23", to: "2026-11-29" }, names: ["Ida Testesen"] },
      { period: { from: "2026-11-30", to: "2026-12-06" }, names: ["Ida Testesen"] },
    ]);
    const approved = { ...read, approvals: [given("u1", "2026-11-30", "2026-12-06")] };
    expect(latePeriods(approved, WEEKLY, 5, shown, "2026-12-15").map((l) => l.period.from)).toEqual(["2026-11-23"]);
    expect(latePeriods(read, WEEKLY, 5, shown, "2026-12-19").map((l) => l.period.from)).toEqual(["2026-11-23", "2026-11-30", "2026-12-07"]);
  });

  it("approves the days not approved yet, up to the next approved, with the hours as kept", () => {
    const [ida] = periodPeople(WEEK, [IDA, IDA_NOV], CREWS, []).filter((p) => p.person === "u1");
    if (!ida) throw new Error("no Ida");
    const all = approvalOf(ida, WEEK, [], "Godkendt");
    expect(all && [all.from, all.to, all.days.map((d) => d.date), all.note]).toEqual([
      "2026-11-30",
      "2026-12-06",
      ["2026-11-30", "2026-12-01", "2026-12-02", "2026-12-04"],
      "Godkendt",
    ]);
    expect(all?.days[2]?.lines).toEqual([
      { project: "036", hours: "4", note: "" },
      { project: "041", hours: "3.5", note: "Hjalp Alma" },
    ]);
    // Monday and Tuesday approved under an earlier setting: the rest of the week; the 3rd and the 5th approved: the 4th.
    expect(approvalOf(ida, WEEK, [given("u1", "2026-11-30", "2026-12-01")], "")?.from).toBe("2026-12-02");
    const middle = approvalOf(ida, WEEK, [given("u1", "2026-11-30", "2026-12-03"), given("u1", "2026-12-05", "2026-12-06")], "");
    expect(middle && [middle.from, middle.to]).toEqual(["2026-12-04", "2026-12-04"]);
    expect(approvalOf(ida, WEEK, [given("u1", "2026-11-28", "2026-12-06")], "")).toBeNull();
  });

  it("exports a period across months with each day's month said", () => {
    const people = periodPeople(WEEK, [IDA, IDA_NOV], CREWS, []);
    const report = teamReport(desktopUi("da").teamHours, WEEK, "30. nov.–6. dec. 2026", people, new Map(), false);
    const [grid, lines] = report.tables;
    expect(grid?.sheet).toBe("Perioden");
    expect(grid?.header.slice(1, 4)).toEqual(["30/11", "1/12", "2/12"]);
    expect(
      lines?.rows.filter((r) => (r.cells[0] as { text: string }).text === "Ida Testesen").map((r) => (r.cells[1] as { date: string }).date),
    ).toEqual(["2026-11-30", "2026-12-01", "2026-12-02", "2026-12-02", "2026-12-04"]);
  });
});
