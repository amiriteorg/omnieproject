import { useEffect, useMemo, useRef, useState } from "react";
import { type FindIn, type Finding, finds, found, NOTHING } from "./find.ts";
import { findLeft } from "./grid-left.ts";

// What is found on a page is still found when the person comes back to it, while the app is open: in its memory alone, as names
// may be in it.
const kept = new Map<string, Finding>();

export function useFind<R>(
  place: string,
  rows: readonly R[],
  inside: FindIn<R>,
  /** For the place's export, which is of what is found and says so. */
  keyOf: (row: R) => string,
): { readonly find: Finding; readonly set: (next: Finding) => void; readonly shown: readonly R[] } {
  const [find, setFind] = useState<Finding>(() => kept.get(place) ?? NOTHING);
  useEffect(() => {
    kept.set(place, find);
  }, [place, find]);
  const shown = useMemo(() => found(rows, find, inside), [rows, find, inside]);
  const key = useRef(keyOf);
  key.current = keyOf;
  useEffect(() => {
    if (!finds(find)) return;
    const by = [
      ...(find.text.trim() === "" ? [] : [`“${find.text.trim()}”`]),
      ...inside.facets.filter((f) => (find.chosen[f.key]?.length ?? 0) > 0).map((f) => f.label),
    ];
    findLeft(place, { rows: new Set(shown.map((r) => key.current(r))), of: rows.length, by });
    return () => findLeft(place, null);
  }, [place, find, shown, rows, inside]);
  return { find, set: setFind, shown };
}

/** Another person's lists begin as nobody's (the demo seen as someone else; another organization is another page load). */
export const forgetFinds = (): void => kept.clear();
