import type { ProjectRow } from "./ipc.ts";
import { recordsHere } from "./records.ts";
import { readStades, stadeFlaws, stadeRows } from "./stade-record.ts";

// How far the work is on each project, for the marks on Projekter's rings. Loaded after the first screen, whose JavaScript is
// budgeted: it holds no words and draws nothing, since a view here would split what the first screen shares with it.

export interface WorkDone {
  /** The newest month's completion, in percent to two decimals. */
  readonly percent: string;
  /** The cost is well ahead of the work, as Stade itself says it. */
  readonly behind: boolean;
}

/** By project number; empty where there are no stades here, or the role may not read them. */
export async function workDone(
  orgId: string | null,
  projects: readonly ProjectRow[],
  today: string,
): Promise<ReadonlyMap<string, WorkDone>> {
  const done = new Map<string, WorkDone>();
  const records = await recordsHere(orgId);
  const read = records && (await readStades(records));
  if (read?.state !== "ready") return done;
  for (const { head, stade } of read.kept) {
    const rows = stadeRows(stade, () => null);
    const percent = rows.at(-1)?.percent;
    if (head.project === null || percent == null) continue;
    const project = projects.find((p) => p.number === head.project);
    done.set(head.project, {
      percent: percent.toFixed(2),
      behind: stadeFlaws(stade, rows, project, today).some((f) => f.kind === "cost-ahead"),
    });
  }
  return done;
}
