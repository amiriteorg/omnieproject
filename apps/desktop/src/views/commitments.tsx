import { useEffect, useRef, useState } from "react";
import { oneAtATime } from "../lib/commitments.ts";
import { api, type Commitment, type Commitments, type CommitmentsUnknown, errorCode, onExternalChange, RECORD_FILES } from "../lib/ipc.ts";

// Disponeret (commitments.rs): every project's open commitments as the app holds them, read once on start, after each
// save, and when another window saved (the web build's other tabs). Kept on this computer only and never sent anywhere.
// The project page's panel is views/commitments-panel.tsx, which loads with that page; this is what the app needs on the
// first screen, so the list's forecasts count them too (lib/commitments.ts).

export interface Committing {
  readonly projects: Readonly<Record<string, readonly Commitment[]>>;
  /** Read once on start; until then, none can be saved. */
  readonly ready: boolean;
  /** Why the commitments can't be read: none is counted, and none can be saved. */
  readonly problem: string | null;
  /** Why they aren't known, while they can't be read or aren't read yet: the forecasts are missing then (lib/forecast.ts). */
  readonly unknown: CommitmentsUnknown["unknown"] | null;
  /** A save is under way: until it answers, no other can be made. */
  readonly busy: boolean;
  /** Saves a project's commitments, whole (none takes it out): answers with the error code it failed with, or null. One
   * asked while another runs does nothing and answers `commitments-busy`, never a success (the review of #47). A save the
   * file had moved on from (`commitments-changed`) reads them again. */
  readonly save: (project: string, list: readonly Commitment[]) => Promise<string | null>;
}

/** The commitments as Rust keeps them; an answer without any (no file yet, or a backend that has none) is none. */
const projectsOf = (got: Partial<Commitments> | null | undefined): Readonly<Record<string, readonly Commitment[]>> =>
  got?.projects && typeof got.projects === "object" ? got.projects : {};

export function useCommitments(): Committing {
  const [projects, setProjects] = useState<Readonly<Record<string, readonly Commitment[]>>>({});
  const [ready, setReady] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // The revision the page read, which a save names.
  const revision = useRef(0);
  const [reads, setReads] = useState(0);
  useEffect(() => onExternalChange((file) => (file === RECORD_FILES.commitments ? setReads((n) => n + 1) : undefined)), []);
  useEffect(() => {
    let live = true;
    void reads;
    api
      .commitments()
      .then((got) => {
        if (!live) return;
        revision.current = typeof got?.revision === "number" ? got.revision : 0;
        setProjects(projectsOf(got));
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
  // One save at a time, so two never cross; made once, so every render's `save` shares it.
  const [save] = useState<Committing["save"]>(() =>
    oneAtATime(async (project: string, list: readonly Commitment[]) => {
      setBusy(true);
      try {
        const saved = await api.commitmentsSave(project, list, revision.current);
        revision.current = typeof saved?.revision === "number" ? saved.revision : revision.current + 1;
        setProjects(projectsOf(saved));
        return null;
      } catch (e) {
        const code = errorCode(e);
        // Another window saved since this one read: read again, so the person sees theirs and can try again.
        if (code === "commitments-changed") setReads((n) => n + 1);
        return code;
      } finally {
        setBusy(false);
      }
    }),
  );
  const unknown = problem !== null ? "commitments-unreadable" : ready ? null : "commitments-not-read";
  return { projects, ready, problem, unknown, busy, save };
}
