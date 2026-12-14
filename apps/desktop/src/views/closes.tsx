import { useEffect, useRef, useState } from "react";
import { addMonths, newFingerprintKey } from "../lib/closes.ts";
import { currentMonth } from "../lib/finances.ts";
import { api, type Close, type Closes, errorCode, type FingerprintKey, isClosesFile, type NewClose, onExternalChange } from "../lib/ipc.ts";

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

/** Earlier months first; within a month, in the order made (a stable sort keeps it). */
const byPeriod = (a: Close, b: Close) => (a.period < b.period ? -1 : a.period > b.period ? 1 : 0);

/** The closes as Rust keeps them; an answer without any (no file yet, or a backend that has none) is none. */
const closesOf = (got: Partial<Closes> | null | undefined): readonly Close[] => (Array.isArray(got?.closes) ? got.closes : []);

/** How many months' files the app reads, this one included. */
export const MONTHS_READ = 24;

/** The months whose files the app reads: this one (in Copenhagen) and the 23 before it. A close is made of last month or this one,
 * and the last close is the newest of them; earlier months' files stay kept, unread until a view of the history needs them. */
export const monthsRead = (now: Date): readonly string[] => Array.from({ length: MONTHS_READ }, (_, i) => addMonths(currentMonth(now), -i));

export function useCloses(): Closing {
  const [closes, setCloses] = useState<readonly Close[]>([]);
  const [ready, setReady] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Each month's file's revision as the page read it, which a save into that month names.
  const revision = useRef(new Map<string, number>());
  const [reads, setReads] = useState(0);
  useEffect(() => onExternalChange((file) => (isClosesFile(file) ? setReads((n) => n + 1) : undefined)), []);
  useEffect(() => {
    let live = true;
    void reads;
    const months = monthsRead(new Date());
    Promise.all(months.map((month) => api.closes(month)))
      .then((got) => {
        if (!live) return;
        revision.current = new Map(months.map((month, i) => [month, typeof got[i]?.revision === "number" ? got[i].revision : 0]));
        setCloses(got.flatMap(closesOf).sort(byPeriod));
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
      const base = revision.current.get(close.period) ?? 0;
      const saved = await api.closesSave(close, base);
      revision.current.set(close.period, typeof saved?.revision === "number" ? saved.revision : base + 1);
      // That month's closes as saved, beside the other months' as read.
      setCloses((was) => [...was.filter((c) => c.period !== close.period), ...closesOf(saved)].sort(byPeriod));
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
