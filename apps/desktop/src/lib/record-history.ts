import { useCallback, useEffect, useRef } from "react";
import { atAddress, type RecordPlace, recordAddress } from "./address.ts";
import { viewIn } from "./view-history.ts";

// A record opened from its place's list is a step in the window's history, so Back closes it and shows the list, as the
// link over it does (the audit of 2026-12-22: Back went past the list, to the place before). The entry is the place's own
// with a mark on it (lib/view-history.ts), so the app takes it as the same place. A record that is kept has an address of its own
// (lib/address.ts), so an offer can be sent to a colleague as a link.
//
// A record that is open as its place is shown (from Tilbud, from a project's page, or where it was left) has no entry of its
// own: Back goes where the person came from.

const MARK = "omnieRecord";
const marked = (state: unknown): boolean => typeof state === "object" && state !== null && MARK in state;

/** The record the address names at `place`, or null: what the place opens on, where nothing else was asked of it. */
export function recordAsked(place: RecordPlace): string | null {
  const at = atAddress(location.hash);
  return at?.place === place ? (at.record ?? null) : null;
}

/** The address says `id`, or the place's list for null, in the entry shown: a new record just kept, one closed, or another asked
 * for. Only while the address is the place's: elsewhere it is not this record's to change. */
export function sayRecord(place: RecordPlace, id: string | null): void {
  if (atAddress(location.hash)?.place === place && recordAsked(place) !== id)
    history.replaceState(history.state, "", recordAddress(place, id));
}

/** Follows a place's open record in the history. Answers how to close it: `close`, and its entry gone with it. */
export function useRecordHistory({
  place,
  open,
  id = null,
  steps = true,
  close,
  show,
}: {
  /** Whose records have addresses; null for a part of a place, a step with no address of its own. */
  place: RecordPlace | null;
  open: boolean;
  /** The one open, where it is kept; a new one has no address until it is. */
  id?: string | null;
  /** Closing one shows the list: not for one come to from another place, whose step is there already. */
  steps?: boolean;
  close: () => void;
  /** Opens the one an address names, typed or come back to. */
  show?: (id: string) => void;
}): () => void {
  const now = useRef({ open, id, steps, close, show });
  now.current = { open, id, steps, close, show };
  const before = useRef(open);
  useEffect(() => {
    if (open && steps && !before.current && !marked(history.state))
      history.pushState({ ...history.state, [MARK]: true }, "", place ? recordAddress(place, id) : undefined);
    else if (place && (open || before.current)) sayRecord(place, open ? id : null);
    before.current = open;
  }, [place, open, id, steps]);
  useEffect(() => {
    const here = place ?? viewIn(history.state)?.kind;
    const onPop = (e: PopStateEvent) => {
      // Gone to another place, the record is left open, to come back to.
      if (viewIn(e.state ?? history.state)?.kind !== here) return;
      const { open, id, steps, close, show } = now.current;
      const asked = place && recordAsked(place);
      if (asked) {
        if (asked !== id) show?.(asked);
      } else if (open && steps && !marked(e.state)) close();
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [place]);
  return useCallback(() => {
    now.current.close();
    // Asked after: closing may have gone to another place, whose entry is then the one shown.
    if (marked(history.state)) history.back();
  }, []);
}
