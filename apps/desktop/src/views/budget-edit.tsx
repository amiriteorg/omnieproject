import { type DesktopUi, fill } from "@omnie/localization";
import { useCallback, useEffect, useRef, useState } from "react";
import { Icon } from "../icons.tsx";
import { otherProjectEdits } from "../lib/adjust.ts";
import {
  api,
  type BudgetEdit,
  errorCode,
  type LineRef,
  onExternalChange,
  type ProjectId,
  type ProjectRow,
  RECORD_FILES,
} from "../lib/ipc.ts";

// Editing a Budgetark line's revised budget in Omnie (the owner's choice, "Edit budgets in Omnie"): kept on this
// computer only (budget_edits.rs), never written to the Budgetark, never sent to e-conomic, Connect or an AI. Here: the
// edits as the app holds them, with the last change undoable for as long as the app is open. The cost table's editor and
// what is said beside an edited figure are in budget-edit-form.tsx, which loads with the pages that show them.

/** The last change, which can be undone once while the app is open: what the line's edit was before it (none, or one). */
export interface LastChange {
  readonly project: string;
  readonly line: LineRef;
  readonly label: string;
  readonly said: "saved" | "removed" | "kept" | "undone";
  readonly before: BudgetEdit | null;
}

export interface BudgetEditing {
  readonly edits: readonly BudgetEdit[];
  /** Read once on start; until then, nothing can be edited. */
  readonly ready: boolean;
  /** Why the edits can't be read: the sheets' own figures are shown, and nothing can be edited. */
  readonly problem: string | null;
  readonly last: LastChange | null;
  /** Reads the edits again, after a read that failed. */
  readonly retry: () => void;
  /** Each answers with the error code it failed with, or null. `who` is the project as its Budgetark names it now. */
  readonly set: (
    who: ProjectId,
    line: LineRef,
    amount: string,
    note: string,
    sheet: string | null,
    label: string,
    said?: "saved" | "kept",
  ) => Promise<string | null>;
  readonly remove: (project: string, line: LineRef, label: string) => Promise<string | null>;
  readonly undo: () => Promise<string | null>;
}

const sameRef = (a: LineRef, b: LineRef) => a.number === b.number && a.name === b.name;

/** A line's edit among them, or null. */
const find = (edits: readonly BudgetEdit[], project: string, line: LineRef) =>
  edits.find((e) => e.project === project && sameRef(e.line, line)) ?? null;

/** The edits, read once on start and after each change, as Rust saved them. */
export function useBudgetEdits(): BudgetEditing {
  const [edits, setEdits] = useState<readonly BudgetEdit[]>([]);
  const [ready, setReady] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [last, setLast] = useState<LastChange | null>(null);
  const current = useRef<readonly BudgetEdit[]>([]);
  // Read on start, and again when asked after a read that failed (a file moved aside, say).
  const [reads, setReads] = useState(0);
  const retry = useCallback(() => setReads((n) => n + 1), []);
  // The web build: another tab changed the file, so it is read again.
  useEffect(() => onExternalChange((file) => (file === RECORD_FILES.edits ? retry() : undefined)), [retry]);
  useEffect(() => {
    let live = true;
    void reads;
    api
      .budgetEdits()
      .then((got) => {
        if (!live) return;
        // An answer without edits (no file yet) is none.
        const list = got?.edits ?? [];
        current.current = list;
        setEdits(list);
        setProblem(null);
        setReady(true);
      })
      .catch((e: unknown) => {
        if (live) setProblem(errorCode(e));
      });
    return () => {
      live = false;
    };
  }, [reads]);
  // Each change answers with every edit as saved: kept, and remembered for the change after it.
  const set = useCallback<BudgetEditing["set"]>(async (who, line, amount, note, sheet, label, said = "saved") => {
    const project = who.project;
    const was = find(current.current, project, line);
    try {
      // Kept as it is, it keeps the time it was first made.
      const list = (await api.budgetEditSet(who, line, amount, note, sheet, said === "kept" ? (was?.at ?? null) : null)).edits;
      current.current = list;
      setEdits(list);
      setLast({ project, line, label, said, before: was });
      return null;
    } catch (e) {
      return errorCode(e);
    }
  }, []);
  const remove = useCallback<BudgetEditing["remove"]>(async (project, line, label) => {
    const was = find(current.current, project, line);
    try {
      const list = (await api.budgetEditRemove(project, line)).edits;
      current.current = list;
      setEdits(list);
      setLast({ project, line, label, said: "removed", before: was });
      return null;
    } catch (e) {
      return errorCode(e);
    }
  }, []);
  const undo = useCallback<BudgetEditing["undo"]>(async () => {
    if (!last || last.said === "undone") return null;
    const { project, line, label, before: was } = last;
    try {
      const after = was
        ? // Put back as it was, with the time it was first made: after Gem, Behold justering or Fjern justering alike.
          await api.budgetEditSet({ project, projectName: was.projectName, file: was.file }, line, was.amount, was.note, was.sheet, was.at)
        : await api.budgetEditRemove(project, line);
      current.current = after.edits;
      setEdits(after.edits);
      setLast({ project, line, label, said: "undone", before: null });
      return null;
    } catch (e) {
      return errorCode(e);
    }
  }, [last]);
  return { edits, ready, problem, last, retry, set, remove, undo };
}

/** What the list and a project's key figure say where edits made for another project of the number wait to be kept:
 * none of them is in the figures. */
export function otherProjectNotes(t: DesktopUi, row: ProjectRow): string[] {
  const first = otherProjectEdits(row)[0];
  return first ? [fill(t.adjust.otherProjectNote, { was: madeFor(t, first) })] : [];
}

/** Under the list's budget bar: edits made for another project of the number, in amber with its icon and words. */
export function OtherProjectNote({ t, row }: { t: DesktopUi; row: ProjectRow }) {
  const [said] = otherProjectNotes(t, row);
  if (!said) return null;
  return (
    <p className="bar-other m-0 mt-[5px] flex items-start gap-[6px] text-[12px] text-warn">
      <Icon name="attention" size={13} className="mt-[1px] shrink-0" />
      {said}
    </p>
  );
}

/** The project an edit was made for, as it was named then. */
export function madeFor(t: DesktopUi, edit: BudgetEdit): string {
  return edit.projectName ? `${edit.project} ${edit.projectName}` : t.adjust.unnamed;
}
