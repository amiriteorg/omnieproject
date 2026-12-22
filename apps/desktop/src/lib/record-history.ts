import { useCallback, useEffect, useRef } from "react";
import { viewIn } from "./view-history.ts";

// A record opened from its place's list is a step in the window's history, so Back closes it and shows the list, as the
// link over it does (the audit of 2026-12-22: Back went past the list, to the place before). The entry is the place's own
// with a mark on it (lib/view-history.ts), so the app takes it as the same place.
//
// A record that is open as its place is shown (from Tilbud, from a project's page, or where it was left) has no entry of its
// own: Back goes where the person came from.

const MARK = "omnieRecord";
const marked = (state: unknown): boolean => typeof state === "object" && state !== null && MARK in state;

/** Follows a place's open record in the history. Answers how to close it: `close`, and its entry gone with it. */
export function useRecordHistory(open: boolean, close: () => void): () => void {
  const shut = useRef(close);
  shut.current = close;
  const before = useRef(open);
  useEffect(() => {
    if (open && !before.current && !marked(history.state)) history.pushState({ ...history.state, [MARK]: true }, "");
    before.current = open;
    if (!open) return;
    const place = viewIn(history.state)?.kind;
    const onPop = (e: PopStateEvent) => {
      // Gone to another place, the record is left open, to come back to.
      if (!marked(e.state) && viewIn(e.state)?.kind === place) shut.current();
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [open]);
  return useCallback(() => {
    shut.current();
    // Asked after: closing may have gone to another place, whose entry is then the one shown.
    if (marked(history.state)) history.back();
  }, []);
}
