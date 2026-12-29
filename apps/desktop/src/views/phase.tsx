import type { FirstUi, Lang } from "@omnie/localization";
import { useCallback, useEffect, useRef, useState } from "react";
import type { PhaseOf } from "../lib/export.ts";
import { errorCode, onExternalChange, RECORD_FILES } from "../lib/ipc.ts";
import type { By, Kept, WithBy } from "../lib/kept.ts";
import {
  currentPhase,
  exportPhases,
  isPhase,
  type Phase,
  type PhaseChange,
  type PhaseFilter,
  type Phases,
  phaseName,
} from "../lib/phases.ts";

// A project's phase (DESK-076): set on its page from the lifecycle's ten, with the date it took effect (today, or
// earlier; never later), kept by the organization where someone is signed in, or else on this computer (lib/kept.ts). Here: the phases as the app
// holds them, with the last change undoable while the app is open; the project page's panel; and the list's column
// and filter.

/** The last change, which can be undone once while the app is open. `current`: whether it is the project's phase now
 * (one dated before the phase there already is goes into the history only). */
export interface LastPhase {
  readonly project: string;
  readonly change: PhaseChange;
  readonly current: boolean;
  readonly undone: boolean;
}

export interface Phasing {
  readonly changes: readonly PhaseChange[];
  /** Read once on start; until then, no phase is said (never "Ingen fase" before it is known) and none can be set. */
  readonly ready: boolean;
  /** Why the phases can't be read: none is shown, and none can be set. */
  readonly problem: string | null;
  readonly last: LastPhase | null;
  /** A change or its undoing is being saved: until it answers, neither Sæt fase nor Fortryd can be pressed. */
  readonly busy: boolean;
  /** Each answers with the error code it failed with, or null; one asked while another runs does nothing. */
  readonly set: (project: string, projectName: string, phase: Phase, from: string) => Promise<string | null>;
  readonly undo: () => Promise<string | null>;
  /** Sets one phase on several projects, one after the other; one that fails leaves those before it set. `back` takes away
   * exactly those made. */
  readonly setSeveral: (
    projects: readonly { readonly number: string; readonly name: string }[],
    phase: Phase,
    from: string,
  ) => Promise<{ readonly wrong: string | null; readonly count: number; readonly back: () => Promise<string | null> }>;
  /** The whole office's, with who changed a project's last; else this computer's own. */
  readonly shared: boolean;
  readonly by: Readonly<Record<string, By>>;
  /** The person's role may set them. */
  readonly may: boolean;
}

/** The phases as Rust keeps them; an answer without any (no file yet, or a backend that has none) is none. */
const changesOf = (got: { readonly changes?: readonly PhaseChange[] } | null | undefined): readonly PhaseChange[] =>
  (got?.changes ?? []).filter((c) => isPhase(c.phase));

/** The phases, read once on start and after each change, as they were kept: `kept` is where (null: not known yet), and
 * `round` moves on when the office's are to be read again. */
export function usePhases(kept: Kept | null, round: number): Phasing {
  const [changes, setChanges] = useState<readonly PhaseChange[]>([]);
  const [by, setBy] = useState<Readonly<Record<string, By>>>({});
  const [ready, setReady] = useState(false);
  /** The place they were last read from. */
  const from = useRef<Kept | null>(null);
  const take = useCallback((got: WithBy<Phases> | null | undefined) => {
    const list = changesOf(got);
    setChanges(list);
    setBy(got?.by ?? {});
    return list;
  }, []);
  const [problem, setProblem] = useState<string | null>(null);
  const [last, setLast] = useState<LastPhase | null>(null);
  // One request at a time: a set and an undo that crossed could take away the wrong change.
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  const exclusive = useCallback(async (work: () => Promise<string | null>): Promise<string | null> => {
    if (running.current) return null;
    running.current = true;
    setBusy(true);
    try {
      return await work();
    } finally {
      running.current = false;
      setBusy(false);
    }
  }, []);
  // Read on start, and again when another tab changed the file (the web build).
  const [reads, setReads] = useState(0);
  useEffect(() => onExternalChange((file) => (file === RECORD_FILES.phases ? setReads((n) => n + 1) : undefined)), []);
  useEffect(() => {
    if (!kept) return;
    let live = true;
    void reads;
    void round;
    kept
      .phases()
      .then((got) => {
        if (!live) return;
        from.current = kept;
        take(got);
        setProblem(null);
        setReady(true);
      })
      .catch((e: unknown) => {
        // The office's, read once and not to be reached again now: what was read stands.
        if (live && !(kept.shared && from.current === kept)) setProblem(errorCode(e));
      });
    return () => {
      live = false;
    };
  }, [kept, reads, round, take]);
  const set = useCallback<Phasing["set"]>(
    (project, projectName, phase, on) =>
      exclusive(async () => {
        try {
          if (!kept) return "phases-not-saved";
          const list = take(await kept.phaseSet(project, projectName, phase, on));
          // The change just made: the project's with the highest number (each new one gets the next, never one given
          // before).
          const made = list.filter((c) => c.project === project).reduce<PhaseChange | null>((a, c) => (a && a.id > c.id ? a : c), null);
          if (made) setLast({ project, change: made, current: currentPhase(list, project)?.id === made.id, undone: false });
          return null;
        } catch (e) {
          return errorCode(e);
        }
      }),
    [exclusive, kept, take],
  );
  const undo = useCallback<Phasing["undo"]>(() => {
    const target = last;
    if (!target || target.undone) return Promise.resolve(null);
    return exclusive(async () => {
      try {
        if (!kept) return "phases-not-saved";
        take(await kept.phaseRemove(target.project, target.change.id));
        // Only the change it was for is said undone: not one made since.
        setLast((now) => (now && now.change.id === target.change.id ? { ...now, undone: true } : now));
        return null;
      } catch (e) {
        return errorCode(e);
      }
    });
  }, [last, exclusive, kept, take]);
  const setSeveral = useCallback<Phasing["setSeveral"]>(
    async (projects, phase, on) => {
      const made: { readonly project: string; readonly id: number }[] = [];
      const wrong = await exclusive(async () => {
        if (!kept) return "phases-not-saved";
        try {
          for (const { number, name } of projects) {
            const list = take(await kept.phaseSet(number, name, phase, on));
            made.push({ project: number, id: Math.max(...list.filter((c) => c.project === number).map((c) => c.id)) });
          }
          return null;
        } catch (e) {
          return errorCode(e);
        }
      });
      const back = () =>
        exclusive(async () => {
          if (!kept) return "phases-not-saved";
          try {
            for (const { project, id } of made) take(await kept.phaseRemove(project, id));
            return null;
          } catch (e) {
            return errorCode(e);
          }
        });
      return { wrong, count: made.length, back };
    },
    [exclusive, kept, take],
  );
  return {
    changes,
    ready,
    problem,
    last,
    busy,
    set,
    undo,
    setSeveral,
    shared: kept?.shared ?? false,
    by,
    may: kept?.may("phases") ?? false,
  };
}

/** The phases as an export says them (lib/phases.ts exportPhases). */
export function exportPhaseOf(t: FirstUi, lang: Lang, phasing: Phasing): PhaseOf {
  return exportPhases(phasing, lang, t.phases.none);
}

/** A project's phase in the list: its name, "Ingen fase" where none is set (said only once the phases are read), or a
 * dash where they can't be read. */
export function PhaseText({ t, lang, phasing, number }: { t: FirstUi; lang: Lang; phasing: Phasing; number: string }) {
  if (phasing.problem) {
    return (
      <span className="phase-unknown text-ink-3">
        <span aria-hidden="true">–</span>
        <span className="sr-only">{t.phases.notRead}</span>
      </span>
    );
  }
  if (!phasing.ready) return null;
  const current = currentPhase(phasing.changes, number);
  return current ? (
    <span className="phase-name text-ink-2">{phaseName(lang, current.phase)}</span>
  ) : (
    <span className="phase-none text-ink-3">{t.phases.none}</span>
  );
}

/** The filter's name, for the list's empty line and an export of the list as shown. */
export function phaseFilterLabel(t: FirstUi, lang: Lang, f: PhaseFilter): string {
  return f === "all" ? t.phases.filterAll : f === "none" ? t.phases.none : phaseName(lang, f);
}
