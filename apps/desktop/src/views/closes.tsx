import { useEffect, useRef, useState } from "react";
import { newFingerprintKey } from "../lib/closes.ts";
import { api, type Close, type Closes, errorCode, type FingerprintKey, type NewClose, onExternalChange, RECORD_FILES } from "../lib/ipc.ts";

// Månedsafslutning (closes.rs): every monthly close as the app holds them, read once on start, after each save, and when
// another window saved (the web build's other tabs). Kept on this computer only and never sent anywhere. The list's marker and
// a project's page set the projects against the last close (lib/closes.ts); the list's button makes one (views/close-month.tsx).

export interface Closing {
  readonly closes: readonly Close[];
  /** Read once on start; until then, none can be made. */
  readonly ready: boolean;
  /** Why the closes can't be read: none is compared against, and none can be made. */
  readonly problem: string | null;
  /** A close is being saved: until it answers, no other can be made. */
  readonly busy: boolean;
  /** Keeps a close: answers with the error code it failed with, or null. One asked while another runs does nothing and answers
   * `closes-busy`. A save the file had moved on from (`closes-changed`, `close-not-newest`) reads them again. */
  readonly save: (close: NewClose) => Promise<string | null>;
  /** The fingerprints' key kept on this computer, or why there is none (its code: `closes-key-missing`, `closes-key-unavailable`,
   * …). With `create`, one is made from this browser's random bytes and kept where none is kept yet. Kept apart from the closes,
   * never sent anywhere. */
  readonly key: (create: boolean) => Promise<FingerprintKey | string>;
}

/** The closes as Rust keeps them; an answer without any (no file yet, or a backend that has none) is none. */
const closesOf = (got: Partial<Closes> | null | undefined): readonly Close[] => (Array.isArray(got?.closes) ? got.closes : []);

export function useCloses(): Closing {
  const [closes, setCloses] = useState<readonly Close[]>([]);
  const [ready, setReady] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // The revision the page read, which a save names.
  const revision = useRef(0);
  const [reads, setReads] = useState(0);
  useEffect(() => onExternalChange((file) => (file === RECORD_FILES.closes ? setReads((n) => n + 1) : undefined)), []);
  useEffect(() => {
    let live = true;
    void reads;
    api
      .closes()
      .then((got) => {
        if (!live) return;
        revision.current = typeof got?.revision === "number" ? got.revision : 0;
        setCloses(closesOf(got));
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
  const running = useRef(false);
  const [save] = useState<Closing["save"]>(() => async (close: NewClose) => {
    if (running.current) return "closes-busy";
    running.current = true;
    setBusy(true);
    try {
      const saved = await api.closesSave(close, revision.current);
      revision.current = typeof saved?.revision === "number" ? saved.revision : revision.current + 1;
      setCloses(closesOf(saved));
      return null;
    } catch (e) {
      const code = errorCode(e);
      // Another window saved since this one read: read again, so the person sees theirs and can try again.
      if (code === "closes-changed" || code === "close-not-newest") setReads((n) => n + 1);
      return code;
    } finally {
      running.current = false;
      setBusy(false);
    }
  });
  const [key] = useState<Closing["key"]>(() => async (create: boolean) => {
    try {
      return create ? await api.closesKeyCreate(newFingerprintKey()) : await api.closesKey();
    } catch (e) {
      return errorCode(e);
    }
  });
  return { closes, ready, problem, busy, save, key };
}
