import { describe, expect, it } from "vitest";
import type { Sheet } from "./my-hours.ts";
import { type Edit, editFrom, found, KEPT_FOR } from "./unsent-hours.ts";

// Invented data only.
const day = (date: string, hours: string) => ({ date, lines: [{ project: "017", hours, note: "" }] });
const sheet = (...days: Sheet["days"]): Sheet => ({ format: 1, person: "u1", name: "Test Montør", month: "2026-12", days, note: "" });
const open = () => true;
const mine: Edit = { sheet: sheet(day("2026-12-14", "7.5"), day("2026-12-15", "4")), touched: ["2026-12-15"], from: 1 };

describe("found", () => {
  it("sends the hours as they are where the month is as it was", () => {
    expect(found(mine, { sheet: sheet(day("2026-12-14", "7.5")), version: 1 }, false, open)).toEqual({ kind: "send", edit: mine });
    const first: Edit = { ...mine, from: null };
    expect(found(first, null, false, open)).toEqual({ kind: "send", edit: first });
  });

  it("knows the hours that are there already, only the answer lost", () => {
    expect(found(mine, { sheet: mine.sheet, version: 2 }, true, open)).toEqual({ kind: "saved" });
  });

  it("never writes over what someone else changed: theirs stays, the person's day is on top, to look over", () => {
    const theirs = sheet(day("2026-12-10", "3"), day("2026-12-14", "6"));
    expect(found(mine, { sheet: theirs, version: 2 }, false, open)).toEqual({
      kind: "look",
      approved: false,
      edit: { sheet: sheet(day("2026-12-10", "3"), day("2026-12-14", "6"), day("2026-12-15", "4")), touched: ["2026-12-15"], from: 2 },
    });
  });

  it("sends what is left where only the person changed it since", () => {
    const got = found({ ...mine, from: null }, { sheet: sheet(day("2026-12-14", "7.5")), version: 1 }, true, open);
    expect(got).toMatchObject({ kind: "send", edit: { touched: ["2026-12-15"], from: 1 } });
  });

  it("leaves the days approved meanwhile as approved, also where the month's sheet is unchanged", () => {
    const two: Edit = { ...mine, touched: ["2026-12-14", "2026-12-15"] };
    const saved = { sheet: sheet(day("2026-12-14", "6")), version: 1 };
    expect(found(two, saved, false, (d) => d > "2026-12-14")).toEqual({
      kind: "look",
      approved: true,
      edit: { sheet: sheet(day("2026-12-14", "6"), day("2026-12-15", "4")), touched: ["2026-12-15"], from: 1 },
    });
    expect(found(two, saved, false, () => false)).toEqual({ kind: "look", approved: true, edit: null });
  });

  it("takes a day emptied as emptied", () => {
    const emptied: Edit = { sheet: sheet(), touched: ["2026-12-14"], from: 1 };
    expect(found(emptied, { sheet: sheet(day("2026-12-14", "6")), version: 2 }, true, open)).toEqual({
      kind: "send",
      edit: { sheet: sheet(), touched: ["2026-12-14"], from: 2 },
    });
  });
});

describe("editFrom", () => {
  const now = Date.UTC(2026, 11, 30);
  const kept = { ...mine, at: now - 1000 };
  it("reads what was kept", () => expect(editFrom(kept, "u1", "2026-12", now)).toEqual(mine));
  it("takes nothing of another person's, another month's, or too old", () => {
    expect(editFrom(kept, "u2", "2026-12", now)).toBeNull();
    expect(editFrom(kept, "u1", "2026-11", now)).toBeNull();
    expect(editFrom({ ...kept, at: now - KEPT_FOR - 1 }, "u1", "2026-12", now)).toBeNull();
  });
  it("takes nothing that isn't an edit", () => {
    for (const bad of [
      null,
      1,
      {},
      { ...kept, touched: [] },
      { ...kept, touched: ["2026-11-02"] },
      { ...kept, from: "1" },
      { ...kept, sheet: { days: [{}] } },
    ])
      expect(editFrom(bad, "u1", "2026-12", now)).toBeNull();
  });
});
