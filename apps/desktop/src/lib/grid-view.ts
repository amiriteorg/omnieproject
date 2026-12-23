import { type RefObject, useCallback, useMemo, useRef, useState } from "react";
import { type Field, type GridView, type NamedView, PLAIN, readKept, sameView } from "./grid.ts";

// How a person has set a place's grid, kept on this computer as its other looks are (lib/remember.ts): never a name. So a
// filter on a column of words, which would be the names of customers and projects, is let go of when the page is left.

const keyOf = (place: string) => `omnie.grid.${place}`;

/** A view without what isn't to be kept. */
export function keptView(view: GridView, fields: readonly Pick<Field<never>, "key" | "kind">[]): GridView {
  const words = new Set(fields.filter((f) => f.kind === "text").map((f) => f.key));
  return { ...view, filters: Object.fromEntries(Object.entries(view.filters).filter(([key]) => !words.has(key))) };
}

export interface GridViews {
  readonly view: GridView;
  readonly set: (next: GridView) => void;
  /** As the place is seen until it is set otherwise. */
  readonly plain: GridView;
  readonly named: readonly NamedView[];
  readonly save: (name: string) => void;
  readonly remove: (name: string) => void;
}

export function useGridView<R>(place: string, plain: Partial<GridView> | undefined, fields: RefObject<readonly Field<R>[]>): GridViews {
  const first = useRef<GridView>({ ...PLAIN, ...plain }).current;
  const [state, setState] = useState(() => {
    let text: string | null = null;
    try {
      text = localStorage.getItem(keyOf(place));
    } catch {}
    const kept = readKept(text);
    return { view: text === null ? first : kept.now, named: kept.named };
  });
  const now = useRef(state);
  const keep = useCallback(
    (next: { readonly view: GridView; readonly named: readonly NamedView[] }) => {
      now.current = next;
      setState(next);
      try {
        const view = keptView(next.view, fields.current);
        // Set back to how it was, nothing of it is kept.
        if (next.named.length === 0 && sameView(view, first) && Object.keys(view.widths).length === 0)
          localStorage.removeItem(keyOf(place));
        else localStorage.setItem(keyOf(place), JSON.stringify({ now: view, named: next.named }));
      } catch {}
    },
    [place, first, fields],
  );
  return useMemo(
    () => ({
      view: state.view,
      named: state.named,
      plain: first,
      set: (view) => keep({ ...now.current, view }),
      save: (name) => {
        const view = keptView(now.current.view, fields.current);
        keep({ ...now.current, named: [...now.current.named.filter((n) => n.name !== name), { name, view }] });
      },
      remove: (name) => keep({ ...now.current, named: now.current.named.filter((n) => n.name !== name) }),
    }),
    [state, first, keep, fields],
  );
}
