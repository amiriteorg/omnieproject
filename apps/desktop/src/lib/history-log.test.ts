import { desktopEn } from "@omnie/localization";
import { describe, expect, it } from "vitest";
import { type Asked, daysOf, historyReport, peopleOf } from "./history-log.ts";
import type { AuditEvent } from "./records.ts";

const u = desktopEn.history;
let seq = 100;
const event = (at: string, more: Partial<AuditEvent> = {}): AuditEvent => ({
  seq: --seq,
  at,
  actor: "mette",
  actorName: "Mette Krogh",
  action: "save",
  kind: "calculation",
  id: "c1",
  title: "Prøvevej 7",
  project: null,
  version: 1,
  role: null,
  note: null,
  ...more,
});
const all: Asked = { approvals: false, person: null, text: "" };
// Newest first, as the portal gives them.
const EVENTS = [
  event("2026-12-28T10:00:00Z", {
    action: "approve",
    actor: "dorthe",
    actorName: "Dorthe Dam",
    role: "management",
    note: "Solgt",
    version: 3,
  }),
  event("2026-12-28T09:30:00Z", { version: 3 }),
  event("2026-12-28T09:20:00Z", { version: 2 }),
  event("2026-12-28T09:00:00Z", { action: "create" }),
  // 23:30 UTC on the 26th is the 27th in Copenhagen.
  event("2026-12-26T23:30:00Z", { kind: "stade", id: "s1", title: "036 Stade", project: "036", actor: "line", actorName: "Line Brandt" }),
  event("2026-12-26T12:00:00Z", { kind: "close-key", id: "k", title: "Key" }),
];

describe("the history", () => {
  it("is by day in Denmark, one person's work on one record in one line, an approval in its own", () => {
    expect(daysOf(u, EVENTS, all).map((d) => [d.day, d.lines.map((l) => [l.event.action, l.event.version, l.count])])).toEqual([
      [
        "2026-12-28",
        [
          ["approve", 3, 1],
          ["create", 3, 3],
        ],
      ],
      ["2026-12-27", [["save", 1, 1]]],
    ]);
  });

  it("shows the approvals, one person's, or what the words are in", () => {
    const shown = (asked: Partial<Asked>) => daysOf(u, EVENTS, { ...all, ...asked }).flatMap((d) => d.lines.map((l) => l.event.actorName));
    expect(shown({ approvals: true })).toEqual(["Dorthe Dam"]);
    expect(shown({ person: "line" })).toEqual(["Line Brandt"]);
    expect(shown({ text: "stade 036" })).toEqual(["Line Brandt"]);
    expect(shown({ text: "solgt" })).toEqual(["Dorthe Dam"]);
    expect(shown({ text: "nothing" })).toEqual([]);
  });

  it("names each person once, and exports every event, a hidden one said to be", () => {
    expect(peopleOf(EVENTS).map((p) => p.name)).toEqual(["Dorthe Dam", "Line Brandt", "Mette Krogh"]);
    const report = historyReport(u, "History", [...EVENTS, event("2026-12-01T08:00:00Z", { title: null })], (at) => at.slice(0, 16));
    const [table] = report.tables;
    expect(table?.rows).toHaveLength(7);
    expect(table?.rows[0]?.cells[2]).toEqual({ kind: "text", text: "Approved" });
    expect(table?.rows[6]?.cells[4]).toEqual({ kind: "text", text: "Hidden from your role" });
    expect(table?.header).toHaveLength(table?.rows[0]?.cells.length ?? 0);
  });
});
