import { useEffect, useState } from "react";
import { monthsRead, type ReadCloses, readMonths } from "./closes.ts";
import {
  api,
  type BudgetEdits,
  type Closes,
  type Commitment,
  type Commitments,
  capabilities,
  type FingerprintKey,
  type LineRef,
  type NewClose,
  type ProjectId,
} from "./ipc.ts";
import type { Placing } from "./kalkyle.ts";
import type { Phase, Phases } from "./phases.ts";
import { type RecordKind, recordsHere } from "./records.ts";
import { onRecordsNews } from "./records-news.ts";

// Where Disponeret, the phases, the monthly closes and the budgets revised in Omnie are kept. For someone signed in, and in the demo, they are the
// organization's (ADR-0010 amendments 7 and 8, lib/shared-kept.ts): the whole office sees the same, and who changed it. The desktop
// app, and a browser with no one signed in, keep their own on this computer.

/** Who changed something last, and when; no name where they are no longer known. */
export interface By {
  readonly name: string | null;
  readonly at: string;
}
/** By a project's key (its commitments) or its number (its phases and revised budgets): only what is shared says who. */
export type WithBy<T> = T & { readonly by?: Readonly<Record<string, By>> };

export interface Kept {
  readonly shared: boolean;
  /** Whether the person's role may change it; on their own computer, all of it. */
  readonly may: (kind: RecordKind) => boolean;
  readonly commitments: () => Promise<WithBy<Commitments>>;
  readonly commitmentsSave: (project: string, list: readonly Commitment[], base: number) => Promise<WithBy<Commitments>>;
  readonly phases: () => Promise<WithBy<Phases>>;
  readonly phaseSet: (project: string, projectName: string, phase: Phase, from: string) => Promise<WithBy<Phases>>;
  readonly phaseRemove: (project: string, id: number) => Promise<WithBy<Phases>>;
  /** The lines given another budget in Omnie. `at` is when one was first made, where it is kept or put back; else null. */
  readonly edits: () => Promise<WithBy<BudgetEdits>>;
  readonly editSet: (
    who: ProjectId,
    line: LineRef,
    amount: string,
    note: string,
    sheet: string | null,
    at: string | null,
  ) => Promise<WithBy<BudgetEdits>>;
  readonly editRemove: (project: string, line: LineRef) => Promise<WithBy<BudgetEdits>>;
  readonly closes: () => Promise<ReadCloses>;
  readonly closesSave: (close: NewClose, base: number) => Promise<Closes>;
  readonly closesKey: () => Promise<FingerprintKey>;
  readonly closesKeyCreate: (offered: FingerprintKey) => Promise<FingerprintKey>;
  /** The lines the cost types are on, where the office shares them (lib/cost-types.ts); null where this computer keeps them. */
  readonly placing: {
    readonly read: () => Promise<Placing>;
    readonly place: (type: string, line: string | null) => Promise<Placing>;
  } | null;
  /** The projects (by number) the office is done with the Budgetark of, whose budget in Omnie counts instead
   * (lib/own-projects.ts); null where there are no budgets in Omnie to count by. */
  readonly doneWith: {
    readonly read: () => Promise<readonly string[]>;
    readonly set: (project: string, done: boolean) => Promise<readonly string[]>;
  } | null;
}

/** This computer's own. */
export const HERE: Kept = {
  shared: false,
  may: () => true,
  commitments: () => api.commitments(),
  commitmentsSave: (project, list, base) => api.commitmentsSave(project, list, base),
  phases: () => api.phases(),
  phaseSet: (project, projectName, phase, from) => api.phaseSet(project, projectName, phase, from),
  phaseRemove: (project, id) => api.phaseRemove(project, id),
  edits: () => api.budgetEdits(),
  editSet: (who, line, amount, note, sheet, at) => api.budgetEditSet(who, line, amount, note, sheet, at),
  editRemove: (project, line) => api.budgetEditRemove(project, line),
  closes: async () => {
    const months = monthsRead(new Date());
    // Each month's file on its own: one that can't be read hides no other.
    return readMonths(months, await Promise.allSettled(months.map((month) => api.closes(month))));
  },
  closesSave: (close, base) => api.closesSave(close, base),
  closesKey: () => api.closesKey(),
  closesKeyCreate: (offered) => api.closesKeyCreate(offered),
  placing: null,
  doneWith: null,
};

/** Shared, and not to be reached now: every read and save says why, and nothing is taken for the office's. */
function outOfReach(code: string): Kept {
  const no = () => Promise.reject(code);
  return {
    shared: true,
    may: () => false,
    commitments: no,
    commitmentsSave: no,
    phases: no,
    phaseSet: no,
    phaseRemove: no,
    edits: no,
    editSet: no,
    editRemove: no,
    closes: no,
    closesSave: no,
    closesKey: no,
    closesKeyCreate: no,
    placing: { read: no, place: no },
    doneWith: { read: no, set: no },
  };
}

/** The office's are read again when the window is come back to, at most this often (milliseconds). */
const AGAIN = 60_000;

/** Where they are kept for who the page is shown to, null until that is known, and then the same one until it changes; and
 * `round`, which moves on when the office's are to be read again: asked for (`asked`), or the window come back to. */
export function useKept(who: {
  /** Whether it is known who is signed in. */
  readonly known: boolean;
  /** Why it couldn't be asked who is signed in, or null. */
  readonly problem: string | null;
  /** A role that reads the office's records: one signed in on the portal, or the demo's office. */
  readonly office: boolean;
  readonly orgId: string | null;
  readonly role: string | null;
  readonly asked: number;
}): { readonly kept: Kept | null; readonly round: number } {
  const { known, problem, office, orgId, role, asked } = who;
  const [kept, setKept] = useState<Kept | null>(capabilities.browserStorage || capabilities.demo ? null : HERE);
  useEffect(() => {
    if (!known) return;
    if (problem !== null) return setKept(outOfReach(problem));
    if (!office) return setKept(HERE);
    let live = true;
    void Promise.all([recordsHere(orgId), import("./shared-kept.ts")]).then(
      ([records, m]) => live && setKept(records ? m.sharedKept(records, role) : HERE),
      () => live && setKept(outOfReach("shared-not-read")),
    );
    return () => {
      live = false;
    };
  }, [known, problem, office, orgId, role]);
  const shared = kept?.shared === true;
  const [back, setBack] = useState(0);
  useEffect(() => {
    if (!shared || capabilities.demo) return;
    let last = Date.now();
    const seen = () => {
      if (document.visibilityState !== "visible" || Date.now() - last < AGAIN) return;
      last = Date.now();
      setBack((n) => n + 1);
    };
    document.addEventListener("visibilitychange", seen);
    // A colleague's order, phase or closing, while the page is looked at.
    const unhear = onRecordsNews(() => setBack((n) => n + 1));
    return () => {
      unhear();
      document.removeEventListener("visibilitychange", seen);
    };
  }, [shared]);
  return { kept, round: shared ? asked + back : 0 };
}
