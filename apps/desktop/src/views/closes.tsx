import { useEffect, useRef, useState } from "react";
import type { FingerprintSigner } from "../lib/closes.ts";
import { api, type Close, type Closes, capabilities, errorCode, isClosesFile, type NewClose, onExternalChange } from "../lib/ipc.ts";
import type { Kept } from "../lib/kept.ts";

// Månedsafslutning (closes.rs): every monthly close as the app holds them, read once on start, after each save, and when
// another window saved (the web build's other tabs). The organization's where someone is signed in, or else this computer's own
// (lib/kept.ts), and sent nowhere else. The list's marker and
// a project's page set the projects against the last close (lib/closes.ts); the list's button makes one (views/close-month.tsx).

export interface Closing {
  readonly closes: readonly Close[];
  /** Read once on start; until then, none can be made. */
  readonly ready: boolean;
  /** The months' files that can't be read, by name (`closes-2026-11.json`): left as they are, and said; the other months are
   * used (the third review of #50). */
  readonly unreadable: readonly string[];
  /** Why the office's can't be read: none is known, and none can be made. */
  readonly problem: string | null;
  /** The whole office's; else this computer's own. */
  readonly shared: boolean;
  /** The person's role may close a month. */
  readonly may: boolean;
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

/** Where they are kept (null: not known yet) and `round`, which moves on when the office's are to be read again. */
export function useCloses(kept: Kept | null, round: number): Closing {
  const [closes, setCloses] = useState<readonly Close[]>([]);
  const [ready, setReady] = useState(false);
  const [unreadable, setUnreadable] = useState<readonly string[]>([]);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const at = useRef(kept);
  at.current = kept;
  /** The place they were last read from. */
  const from = useRef<Kept | null>(null);
  // Each month's file's revision as the page read it, which a save into that month names.
  const revision = useRef(new Map<string, number>());
  const [reads, setReads] = useState(0);
  useEffect(() => onExternalChange((file) => (isClosesFile(file) ? setReads((n) => n + 1) : undefined)), []);
  useEffect(() => {
    if (!kept) return;
    let live = true;
    void reads;
    void round;
    kept.closes().then(
      (read) => {
        if (!live) return;
        from.current = kept;
        revision.current = new Map(read.revisions);
        setCloses(read.closes);
        setUnreadable(read.unreadable);
        setProblem(null);
        setReady(true);
      },
      // Read once and not to be reached again now: what was read stands.
      (e: unknown) => {
        if (live && from.current !== kept) setProblem(errorCode(e));
      },
    );
    return () => {
      live = false;
    };
  }, [kept, reads, round]);
  // One save at a time, so two never cross; made once, so every render's `save` shares it.
  const running = useRef(false);
  const [save] = useState<Closing["save"]>(() => async (close: NewClose) => {
    if (running.current) return "closes-busy";
    running.current = true;
    setBusy(true);
    try {
      const base = revision.current.get(close.period) ?? 0;
      if (!at.current) return "closes-not-saved";
      const saved = await at.current.closesSave(close, base);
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
      const where = at.current;
      if (where && (where.shared || !capabilities.backendFingerprints)) {
        const { newFingerprintKey, webSigner } = await import("../lib/close-sign.ts");
        return webSigner(create ? await where.closesKeyCreate(newFingerprintKey()) : await where.closesKey());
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
  return {
    closes,
    ready: ready && problem === null,
    unreadable,
    problem,
    shared: kept?.shared ?? false,
    may: kept?.may("month-close") ?? false,
    busy,
    save,
    key,
  };
}
