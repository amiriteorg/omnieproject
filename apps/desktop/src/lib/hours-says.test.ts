import type { Period } from "@omnie/finance";
import { desktopUi } from "@omnie/localization";
import { describe, expect, it } from "vitest";
import { hoursSays, spanHours } from "./hours-says.ts";
import { emptySheet, type Sheet } from "./my-hours.ts";
import type { RecordHead } from "./records.ts";
import { type KeptSheet, monthPeople } from "./team-hours.ts";

// Timer's sentence (place 7), on invented people: December 2026's period, open, over, late and approved, and days taken.

const da = desktopUi("da");
const en = desktopUi("en");
const spaced = (text: string) => text.replace(/[   ]/g, " ");
const DECEMBER: Period = { from: "2026-12-01", to: "2026-12-31" };
const DUE = "2027-01-05";

function kept(person: string, name: string, days: Sheet["days"], state: RecordHead["state"] = "draft"): KeptSheet {
  const head: RecordHead = {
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
    approvedAt: state === "approved" ? "2027-01-02T08:00:00Z" : null,
    approvedBy: state === "approved" ? "boss" : null,
    approvedRole: state === "approved" ? "project-manager" : null,
    approvedNote: null,
  };
  return { head, sheet: { ...emptySheet(person, name, "2026-12"), days } };
}
const day = (date: string, hours: string) => ({ date, lines: [{ project: "036", hours, note: "" }] });

const IDA = kept("u1", "Ida Testesen", [day("2026-12-01", "7.5"), day("2026-12-02", "7.25"), day("2026-12-07", "8")]);
const BO = kept("u2", "Bo Prøve", [day("2026-12-02", "7"), day("2026-12-14", "7.5")], "approved");
const people = monthPeople("2026-12", [IDA, BO], []);
const at = (today: string) => ({ name: "december 2026", period: DECEMBER, due: DUE, today });

describe("what Timer says", () => {
  it("an open period: its hours so far, and when it can be approved", () => {
    expect(spaced(hoursSays(da, "da", at("2026-12-15"), people))).toBe(
      "December 2026: 37,25 t indtil nu, kan godkendes fra 1. januar, senest 5. januar",
    );
    expect(spaced(hoursSays(en, "en", at("2026-12-15"), people))).toMatch(/^December 2026: 37\.25 h so far, can be approved from /u);
  });

  it("a period over: approved and waiting to the quarter, the deadline, and when it is passed", () => {
    expect(spaced(hoursSays(da, "da", at("2027-01-02"), people))).toBe(
      "December 2026: 14,5 t godkendt og 22,75 t venter, senest 5. januar",
    );
    expect(spaced(hoursSays(da, "da", at("2027-01-06"), people))).toBe(
      "December 2026: 14,5 t godkendt og 22,75 t venter, fristen var 5. januar",
    );
    const none = monthPeople("2026-12", [IDA], []);
    expect(spaced(hoursSays(da, "da", at("2027-01-02"), none))).toBe("December 2026: 22,75 t venter på godkendelse, senest 5. januar");
    expect(spaced(hoursSays(da, "da", at("2027-01-06"), none))).toBe("December 2026: 22,75 t venter på godkendelse, fristen var 5. januar");
    const all = monthPeople("2026-12", [BO], []);
    expect(spaced(hoursSays(da, "da", at("2027-01-06"), all))).toBe("December 2026: alle 14,5 t er godkendt");
    expect(spaced(hoursSays(da, "da", at("2027-01-06"), []))).toBe("December 2026: ingen timer");
  });

  it("days taken: their hours, each person's and in all, and from how many people", () => {
    const span = { from: "2026-12-02", to: "2026-12-07" };
    const got = spanHours(people, span);
    // Ida 7.25 + 8, Bo 7: in quarters.
    expect([got.total, got.byPerson.get("u1"), got.byPerson.get("u2"), got.people]).toEqual([29 + 32 + 28, 61, 28, 2]);
    expect(spaced(hoursSays(da, "da", at("2026-12-15"), people, span))).toBe("2.–7. december: 22,25 t fra 2 personer");
    expect(spaced(hoursSays(da, "da", at("2026-12-15"), people, { from: "2026-12-07", to: "2026-12-07" }))).toBe(
      "7. december: 8 t fra 1 person",
    );
    expect(spaced(hoursSays(da, "da", at("2026-12-15"), people, { from: "2026-12-03", to: "2026-12-06" }))).toBe(
      "3.–6. december: ingen timer",
    );
    expect(spaced(hoursSays(en, "en", at("2026-12-15"), people, span))).toMatch(/^2 ?– ?7 December: 22\.25 h from 2 people$/u);
  });
});
