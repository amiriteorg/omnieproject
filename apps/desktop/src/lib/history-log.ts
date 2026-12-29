import type { DesktopUi } from "@omnie/localization";
import type { ExportCell, Report } from "./export.ts";
import { copenhagenDay } from "./my-hours.ts";
import type { AuditEvent } from "./records.ts";

// Historik: what has been done to the organization's records, by day, the newest first. A person's saves of one record in
// a row, as work on a calculation is, are one line with how many.

export interface Line {
  /** The newest of them. */
  readonly event: AuditEvent;
  readonly count: number;
}
export interface Day {
  readonly day: string;
  readonly lines: readonly Line[];
}
export interface Asked {
  readonly approvals: boolean;
  /** A person's ID, or null for everyone. */
  readonly person: string | null;
  readonly text: string;
}

/** What nobody did by hand: the key of the closes' fingerprints is made with the first close. */
const UNSAID: ReadonlySet<string> = new Set(["close-key"]);

const kindOf = (u: DesktopUi["history"], kind: string): string => {
  const kinds: Readonly<Record<string, string>> = u.kinds;
  return Object.hasOwn(kinds, kind) ? (kinds[kind] ?? u.kinds.other) : u.kinds.other;
};
export const kindName = kindOf;

/** Those asked for, by day. */
export function daysOf(u: DesktopUi["history"], events: readonly AuditEvent[], asked: Asked): readonly Day[] {
  const words = asked.text.trim().toLocaleLowerCase("da").split(/\s+/).filter(Boolean);
  const days: { day: string; lines: { event: AuditEvent; count: number }[] }[] = [];
  for (const event of events) {
    if (UNSAID.has(event.kind)) continue;
    if (asked.approvals && event.action !== "approve") continue;
    if (asked.person !== null && event.actor !== asked.person) continue;
    const said = [event.title, event.project, event.note, event.actorName, kindOf(u, event.kind)].join(" ").toLocaleLowerCase("da");
    if (!words.every((w) => said.includes(w))) continue;
    const day = copenhagenDay(new Date(event.at));
    let at = days.at(-1);
    if (at?.day !== day) {
      at = { day, lines: [] };
      days.push(at);
    }
    const last = at.lines.at(-1);
    // The making of it is told with the saves right after it, as one piece of work.
    if (
      last &&
      event.action !== "approve" &&
      last.event.action === "save" &&
      last.event.kind === event.kind &&
      last.event.id === event.id &&
      last.event.actor === event.actor
    ) {
      last.count += 1;
      if (event.action === "create") last.event = { ...last.event, action: "create" };
    } else at.lines.push({ event, count: 1 });
  }
  return days;
}

/** The people who have done something, by name. */
export function peopleOf(events: readonly AuditEvent[]): readonly { readonly id: string; readonly name: string }[] {
  // Someone's name as it is now: the newest event's.
  const names = new Map<string, string>();
  for (const e of events) if (!names.has(e.actor)) names.set(e.actor, e.actorName);
  return [...names].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name, "da"));
}

/** Every event as it was, none folded: what an auditor takes along. `time` says when, to the minute. */
export function historyReport(u: DesktopUi["history"], title: string, events: readonly AuditEvent[], time: (at: string) => string): Report {
  const text = (s: string | null): ExportCell => (s ? { kind: "text", text: s } : null);
  return {
    heading: [title],
    tables: [
      {
        sheet: u.export.sheet,
        title: null,
        header: u.export.header,
        rows: events.map((e) => ({
          look: "plain",
          cells: [
            text(time(e.at)),
            text(e.actorName),
            text(u.did[e.action]),
            text(kindOf(u, e.kind)),
            text(e.title ?? u.hidden),
            text(e.project),
            { kind: "count", count: e.version },
            text(e.note),
          ],
        })),
        notes: [],
        freezeColumns: 1,
      },
    ],
  };
}
