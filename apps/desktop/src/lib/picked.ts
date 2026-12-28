import { type KeyboardEvent, type MouseEvent, useCallback, useMemo, useRef, useState } from "react";
import { MAC } from "./platform.ts";

// Several rows of a list picked, to do one thing to them all (the owner, 2026-12-28: "smarter so you can perform multi
// operations"): a tick, Shift for all between, X on the row the keyboard is on, ⌘A for every row shown. What isn't shown is
// never picked: a filter lets go of what it hides, so nothing is done to a row out of sight.

/** The rows from one to another, both with. */
export function between(ids: readonly string[], from: string, to: string): readonly string[] {
  const [a, b] = [ids.indexOf(from), ids.indexOf(to)];
  if (a < 0 || b < 0) return b < 0 ? [] : [to];
  return ids.slice(Math.min(a, b), Math.max(a, b) + 1);
}

/** What is picked once `id` is pressed: turned over, or with Shift all from the last pressed, set as it was set. */
export function pressed(
  ids: readonly string[],
  was: ReadonlySet<string>,
  id: string,
  last: string | null,
  shift: boolean,
): ReadonlySet<string> {
  const next = new Set(was);
  if (shift && last !== null && last !== id && ids.includes(last)) {
    const on = was.has(last);
    for (const x of between(ids, last, id)) {
      if (on) next.add(x);
      else next.delete(x);
    }
    return next;
  }
  if (!next.delete(id)) next.add(id);
  return next;
}

export interface Picked {
  /** In the order they are shown. */
  readonly ids: readonly string[];
  readonly has: (id: string) => boolean;
  /** Whether any is. */
  readonly any: boolean;
  /** Whether the ticks are out on every row: one is picked, or Vælg is pressed. */
  readonly picking: boolean;
  /** Vælg is pressed: a press anywhere on a row picks it, as on a phone. */
  readonly tapping: boolean;
  readonly begin: () => void;
  readonly press: (id: string, shift?: boolean) => void;
  readonly all: () => void;
  readonly clear: () => void;
  /** For the list itself: X, ⌘A and Escape, the row the keyboard is on found by its `data-pick`. */
  readonly keys: (e: KeyboardEvent<HTMLElement>) => void;
}

/** Whether Vælg is pressed, and to set it: a page's own useState. */
export type Begun = readonly [boolean, (on: boolean) => void];

export function usePicked(
  /** Those shown that may be, in the order they are. */
  ids: readonly string[],
  /** Vælg, kept by the page where its line stands apart from the list. */
  kept?: Begun,
  /** Every one there is, where not all are shown yet: shows them, and says which. */
  every?: () => readonly string[],
): Picked {
  const [on, setOn] = useState<ReadonlySet<string>>(new Set());
  const own = useState(false);
  const [begun, setBegun] = kept ?? own;
  const last = useRef<string | null>(null);
  const shown = useMemo(() => ids.filter((id) => on.has(id)), [ids, on]);
  const now = useRef({ ids, shown });
  now.current = { ids, shown };
  const clear = useCallback(() => {
    setOn(new Set());
    setBegun(false);
    last.current = null;
  }, [setBegun]);
  const press = useCallback((id: string, shift = false) => {
    const { ids: all, shown: was } = now.current;
    if (!all.includes(id)) return;
    setOn(pressed(all, new Set(was), id, last.current, shift));
    last.current = id;
  }, []);
  const all = () => setOn(new Set(every?.() ?? ids));
  const has = useCallback((id: string) => on.has(id), [on]);
  const keys = (e: KeyboardEvent<HTMLElement>) => {
    const at = e.target as HTMLElement;
    if (e.defaultPrevented || at.closest("input:not([type=checkbox]), textarea, select, [role=dialog], [role=menu]")) return;
    const row = at.closest<HTMLElement>("[data-pick]")?.dataset.pick;
    const held = MAC ? e.metaKey : e.ctrlKey;
    if (e.key === "Escape" && (shown.length > 0 || begun)) {
      e.preventDefault();
      clear();
    } else if (held && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "a" && ids.length > 0) {
      e.preventDefault();
      all();
    } else if (!held && !e.altKey && e.key.toLowerCase() === "x" && row !== undefined) {
      e.preventDefault();
      press(row, e.shiftKey);
    }
  };
  return {
    ids: shown,
    has,
    any: shown.length > 0,
    picking: begun || shown.length > 0,
    tapping: begun,
    begin: () => setBegun(true),
    press,
    all,
    clear,
    keys,
  };
}

/** A press on a row's own button: picks the row with Shift or ⌘ held, as in a list of files, or once Vælg is pressed; else
 * opens it. */
export const pressRow =
  (picked: Picked, id: string, open: () => void) =>
  (e: MouseEvent): void => {
    if (picked.tapping || e.shiftKey || (MAC ? e.metaKey : e.ctrlKey)) picked.press(id, e.shiftKey);
    else open();
  };
