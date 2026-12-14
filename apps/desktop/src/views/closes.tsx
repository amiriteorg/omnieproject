import { useEffect, useRef, useState } from "react";
import { type FingerprintSigner, monthsRead, newFingerprintKey, readMonths, webSigner } from "../lib/closes.ts";
import { api, type Close, type Closes, capabilities, errorCode, isClosesFile, type NewClose, onExternalChange } from "../lib/ipc.ts";

// Månedsafslutning (closes.rs): every monthly close as the app holds them, read once on start, after each save, and when
// another window saved (the web build's other tabs). Kept on this computer only and never sent anywhere. The list's marker and
// a project's page set the projects against the last close (lib/closes.ts); the list's button makes one (views/close-month.tsx).

export interface Closing {
  readonly closes: readonly Close[];
  /** Read once on start; until then, none can be made. */
  readonly ready: boolean;
  /** The months' files that can't be read, by name (`closes-2026-11.json`): left as they are, and said; the other months are
   * used (the third review of #50). */
  readonly unreadable: readonly string[];
  /** A close is being saved: until it answers, no other can be made. */
  readonly busy: boolean;
  /** Keeps a close: answers with the error code it failed with, or null. One asked while another runs does nothing and answers
   * `closes-busy`. A save the file had moved on from (`closes-changed`, `close-not-newest`) reads them again. */
  readonly save: (close: NewClose) => Promise<string | null>;
  /** What makes fingerprints under the key kept on this computer, or why there is none (its code: `closes-key-missing`,
   * `closes-key-unavailable`, …). With `create`, one is made where none is kept yet. Kept apart from the closes, never sent
   * anywhere. On the desktop the key stays in Rust and the page has its id alone (#62); the web build reads it, and uses Web
   * Crypto. */
  readonly key: (create: boolean) => Promise<FingerprintSigner | string>;
}

/** Earlier months first; within a month, in the order made (a stable sort keeps it). */
const byPeriod = (a: Close, b: Close) => (a.period < b.period ? -1 : a.period > b.period ? 1 : 0);

/** The closes as Rust keeps them; an answer without any (no file yet, or a backend that has none) is none. */
const closesOf = (got: Partial<Closes> | null | undefined): readonly Close[] => (Array.isArray(got?.closes) ? got.closes : []);

export function useCloses(): Closing {
  const [closes, setCloses] = useState<readonly Close[]>([]);
  const [ready, setReady] = useState(false);
  const [unreadable, setUnreadable] = useState<readonly string[]>([]);
  const [busy, setBusy] = useState(false);
  // Each month's file's revision as the page read it, which a save into that month names.
  const revision = useRef(new Map<string, number>());
  const [reads, setReads] = useState(0);
  useEffect(() => onExternalChange((file) => (isClosesFile(file) ? setReads((n) => n + 1) : undefined)), []);
  useEffect(() => {
    let live = true;
    void reads;
    const months = monthsRead(new Date());
    // Each month's file on its own: one that can't be read hides no other.
    void Promise.allSettled(months.map((month) => api.closes(month))).then((got) => {
      if (!live) return;
      const read = readMonths(months, got);
      revision.current = new Map(read.revisions);
      setCloses(read.closes);
      setUnreadable(read.unreadable);
      setReady(true);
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
      if (!capabilities.backendFingerprints) {
        return webSigner(create ? await api.closesKeyCreate(newFingerprintKey()) : await api.closesKey());
      }
      const id = await api.closesKeyId(create);
      const signer: FingerprintSigner = {
        id,
        mac: async (period, currency, values, version) => {
          const made = await api.closesFingerprint(period, currency, values, version);
          // Never one under another key than the id the page was told.
          if (made.keyId !== id) throw "closes-key-unavailable";
          return made.mac;
        },
      };
      return signer;
    } catch (e) {
      return errorCode(e);
    }
  });
  return { closes, ready, unreadable, busy, save, key };
}
