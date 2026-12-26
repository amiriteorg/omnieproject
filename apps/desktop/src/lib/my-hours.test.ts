import { readTimesheet } from "@omnie/finance";
import { describe, expect, it } from "vitest";
import { saidHours } from "./hours-says.ts";
import {
  addMonths,
  byProject,
  changedDays,
  copenhagenDay,
  copied,
  dayOf,
  emptySheet,
  flaws,
  hoursOf,
  lastFilled,
  merged,
  monthDays,
  onDay,
  parseHours,
  quarters,
  type Sheet,
  sheetFrom,
  sheetQuarters,
  usualDay,
  weekNumber,
  weekOf,
  withDay,
  withHours,
  withNote,
} from "./my-hours.ts";
import type { Work } from "./records.ts";

// Mine timer's arithmetic: quarters of an hour, the days a person is on a project, what is copied and what is flagged.
// Invented people and projects only.

const WORK: Work[] = [
  { project: "036", projectName: "Testvej 1", from: "2026-11-02", to: null },
  { project: "041", projectName: "Prøvegade 3", from: "2026-10-01", to: "2026-12-04" },
];
const sheet = (days: Sheet["days"]): Sheet => ({ ...emptySheet("u1", "Ida Testesen", "2026-12"), days });

describe("Mine timer", () => {
  it("counts in quarters of an hour, kept as the portal's decimal", () => {
    expect([quarters("7.5"), quarters("7.25"), quarters("0.25"), quarters("24")]).toEqual([30, 29, 1, 96]);
    expect([saidHours("da", 30), saidHours("da", 4961), saidHours("en", 4960), saidHours("da", 0)]).toEqual([
      "7,5",
      "1.240,25",
      "1,240",
      "0",
    ]);
    expect([hoursOf(30), hoursOf(29), hoursOf(31), hoursOf(32), hoursOf(1)]).toEqual(["7.5", "7.25", "7.75", "8", "0.25"]);
  });

  it("reads hours as a person types them, to the nearest quarter", () => {
    const cases: [string, number | null][] = [
      ["7,5", 30],
      ["7.5", 30],
      [" 7½ ", 30],
      ["½", 2],
      ["7:30", 30],
      ["7:20", 29],
      ["7:50", 31],
      ["8", 32],
      ["7,4", 30],
      ["7,1", 28],
      [",5", 2],
      ["7,5 t", 30],
      ["8h", 32],
      ["", 0],
      ["24", 96],
      ["24,25", null],
      ["25", null],
      ["-1", null],
      ["7:75", null],
      ["sju", null],
      ["1e1", null],
    ];
    for (const [text, q] of cases) expect([text, parseHours(text)]).toEqual([text, q]);
  });

  it("knows a month's days, its weeks and the projects a person is on each day", () => {
    expect(monthDays("2026-02")).toHaveLength(28);
    expect(monthDays("2028-02").at(-1)).toBe("2028-02-29");
    expect(addMonths("2026-12", 1)).toBe("2027-01");
    expect(addMonths("2026-01", -1)).toBe("2025-12");
    // 15 December 2026 is a Tuesday.
    expect(weekOf("2026-12-15")).toEqual([
      "2026-12-14",
      "2026-12-15",
      "2026-12-16",
      "2026-12-17",
      "2026-12-18",
      "2026-12-19",
      "2026-12-20",
    ]);
    expect([weekNumber("2026-12-15"), weekNumber("2026-01-01"), weekNumber("2027-01-03"), weekNumber("2026-12-28")]).toEqual([
      51, 1, 53, 53,
    ]);
    expect(onDay(WORK, "2026-12-04").map((w) => w.project)).toEqual(["036", "041"]);
    expect(onDay(WORK, "2026-12-05").map((w) => w.project)).toEqual(["036"]);
    expect(onDay(WORK, "2026-10-30").map((w) => w.project)).toEqual(["041"]);
    // On the project's list of fitters and in the crew plan that week too: one project, not two rows.
    const planned = WORK.map((w) => ({ ...w, from: "2026-11-30", to: "2026-12-06" }));
    expect(onDay([...WORK, ...planned], "2026-12-04").map((w) => w.project)).toEqual(["036", "041"]);
  });

  it("the day in Copenhagen, which the portal goes by", () => {
    // 23:30 UTC on the 14th is half past midnight on the 15th in Copenhagen (winter time).
    expect(copenhagenDay(new Date("2026-12-14T23:30:00Z"))).toBe("2026-12-15");
    expect(copenhagenDay(new Date("2026-06-30T22:30:00Z"))).toBe("2026-07-01");
  });

  it("sets a project's hours on a day, keeps the days in order, and takes a line away at 0", () => {
    let s = withHours(sheet([]), "2026-12-03", "036", 30);
    s = withHours(s, "2026-12-01", "036", 32);
    s = withHours(s, "2026-12-03", "041", 6);
    expect(s.days.map((d) => [d.date, d.lines.map((l) => `${l.project} ${l.hours}`)])).toEqual([
      ["2026-12-01", ["036 8"]],
      ["2026-12-03", ["036 7.5", "041 1.5"]],
    ]);
    s = withNote(s, "2026-12-03", "036", "Ventede på kran");
    s = withHours(s, "2026-12-03", "036", 29);
    expect(dayOf(s, "2026-12-03")?.lines[0]).toEqual({ project: "036", hours: "7.25", note: "Ventede på kran" });
    // A note on a project with no hours that day isn't kept.
    expect(withNote(s, "2026-12-02", "036", "x")).toBe(s);
    s = withHours(withHours(s, "2026-12-01", "036", 0), "2026-12-03", "041", 0);
    expect(s.days.map((d) => d.date)).toEqual(["2026-12-03"]);
    expect(sheetQuarters(s)).toBe(29);
    // Every sheet made here is one the portal reads.
    expect(readTimesheet(s).ok).toBe(true);
  });

  it("adds up a week, the month and each project", () => {
    const s = sheet([
      { date: "2026-12-01", lines: [{ project: "036", hours: "7.5", note: "" }] },
      {
        date: "2026-12-03",
        lines: [
          { project: "036", hours: "4", note: "" },
          { project: "041", hours: "3.5", note: "" },
        ],
      },
      { date: "2026-12-14", lines: [{ project: "036", hours: "8", note: "" }] },
    ]);
    expect(sheetQuarters(s)).toBe(92);
    expect(sheetQuarters(s, weekOf("2026-12-02"))).toBe(60);
    expect(byProject(s)).toEqual([
      { project: "036", quarters: 78 },
      { project: "041", quarters: 14 },
    ]);
  });

  it("copies the last day with hours, last month's too, onto the projects the person is on then", () => {
    const november: Sheet = {
      ...emptySheet("u1", "Ida", "2026-11"),
      days: [
        {
          date: "2026-11-30",
          lines: [
            { project: "036", hours: "4", note: "Kran" },
            { project: "041", hours: "3.5", note: "" },
          ],
        },
      ],
    };
    const december = sheet([{ date: "2026-12-04", lines: [{ project: "041", hours: "7.5", note: "" }] }]);
    expect(lastFilled("2026-12-01", [december, november])?.date).toBe("2026-11-30");
    expect(lastFilled("2026-12-07", [december, november])?.date).toBe("2026-12-04");
    expect(lastFilled("2026-11-30", [december, november])).toBeNull();
    const from = lastFilled("2026-12-01", [december, november]);
    if (!from) throw new Error("none");
    // On the 1st both projects are on, the note stays with its day; after the 4th, 041 is over.
    expect(copied(from, "2026-12-01", WORK)).toEqual([
      { project: "036", hours: "4", note: "" },
      { project: "041", hours: "3.5", note: "" },
    ]);
    expect(copied(from, "2026-12-07", WORK)).toEqual([{ project: "036", hours: "4", note: "" }]);
  });

  it("offers the person's usual day on the first press", () => {
    expect(usualDay([])).toBe(30);
    const s = sheet([
      { date: "2026-12-01", lines: [{ project: "036", hours: "8", note: "" }] },
      { date: "2026-12-02", lines: [{ project: "036", hours: "8", note: "" }] },
      { date: "2026-12-03", lines: [{ project: "036", hours: "7", note: "" }] },
    ]);
    expect(usualDay([s])).toBe(32);
  });

  it("finds what to look at: hours on a project the person isn't on, a long day, a day still to come", () => {
    const s = sheet([
      { date: "2026-12-07", lines: [{ project: "041", hours: "7.5", note: "" }] },
      {
        date: "2026-12-08",
        lines: [
          { project: "036", hours: "8", note: "" },
          { project: "036x", hours: "5", note: "" },
        ],
      },
      { date: "2026-12-16", lines: [{ project: "036", hours: "7.5", note: "" }] },
    ]);
    expect(flaws(s, WORK, "2026-12-15")).toEqual([
      { kind: "not-on", date: "2026-12-07", project: "041" },
      { kind: "not-on", date: "2026-12-08", project: "036x" },
      { kind: "long-day", date: "2026-12-08", quarters: 52 },
      { kind: "ahead", date: "2026-12-16" },
    ]);
    expect(flaws(null, WORK, "2026-12-15")).toEqual([]);
  });

  it("puts the person's changed days on top of what the portal has now", () => {
    const newest = sheet([
      { date: "2026-12-01", lines: [{ project: "036", hours: "7", note: "Rettet af kontoret" }] },
      { date: "2026-12-02", lines: [{ project: "036", hours: "7.5", note: "" }] },
    ]);
    const mine = withDay(sheet([{ date: "2026-12-01", lines: [{ project: "036", hours: "7.5", note: "" }] }]), "2026-12-15", [
      { project: "036", hours: "6", note: "" },
    ]);
    const both = merged(newest, mine, new Set(["2026-12-15"]));
    expect(changedDays(newest, both)).toEqual(["2026-12-15"]);
    expect(changedDays(null, both)).toEqual(["2026-12-01", "2026-12-02", "2026-12-15"]);
    expect(changedDays(both, both)).toEqual([]);
    expect(both.days.map((d) => [d.date, d.lines[0]?.hours])).toEqual([
      ["2026-12-01", "7"],
      ["2026-12-02", "7.5"],
      ["2026-12-15", "6"],
    ]);
  });

  it("reads a timesheet as the portal gives it, its figures left off", () => {
    const body = { ...sheet([{ date: "2026-12-01", lines: [{ project: "036", hours: "7.5", note: "" }] }]), figures: { total: "7.5" } };
    expect(sheetFrom(body)).toEqual(sheet([{ date: "2026-12-01", lines: [{ project: "036", hours: "7.5", note: "" }] }]));
    expect(sheetFrom(null)).toBeNull();
    expect(sheetFrom({ person: "u1" })).toBeNull();
  });
});
