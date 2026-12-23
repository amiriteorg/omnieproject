import { createContext, type ReactNode, type RefObject, useContext, useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { Icon } from "@/icons.tsx";
import { FOLDS, OPENABLE, readOpen, toggled, writeOpen } from "@/lib/folds.ts";
import { remember } from "@/lib/remember.ts";

// The sections of a page that fold under their headings (lib/folds.ts). A panel folds by itself where the page is in
// `Folding` and its heading is one of FOLDS (components/panel.tsx): folded, it is a row with its heading, the one figure it
// is about and a mark where something in it needs a look. What is folded stays on the page, unseen (index.css): it reads
// what it reads, and says what it says to the rest of the page.

export interface Folds {
  readonly open: ReadonlySet<string>;
  readonly toggle: (id: string) => void;
  readonly set: (open: ReadonlySet<string>) => void;
  /** Only these sections are on the page, open and with no fold: one part of a project (lib/project-parts.ts), or none. Null
   * for all of them. */
  readonly only: ReadonlySet<string> | null;
  /** The mark's words: something in a folded section needs a look. */
  readonly look: string;
}

export const Folding = createContext<Folds | null>(null);

const KEY = "omnie.project.open";

/** What is open on the page, remembered on this computer. Anything led to on it (`bringTo`) is opened first; where it is in
 * a part that isn't shown, `show` shows it. */
export function useFolds(
  page: RefObject<HTMLElement | null>,
  look: string,
  only: ReadonlySet<string> | null,
  show: (section: string | null) => void,
): Folds {
  const shown = useRef({ only, show });
  shown.current = { only, show };
  const [open, setOpen] = useState(() => {
    try {
      return readOpen(localStorage.getItem(KEY));
    } catch {
      return readOpen(null);
    }
  });
  const set = (next: ReadonlySet<string>) => {
    setOpen(next);
    remember(KEY, writeOpen(next));
  };
  useEffect(() => {
    const root = page.current;
    if (!root) return;
    const reveal = (e: Event) => {
      const at = e.target instanceof Element ? e.target : null;
      if (!at?.closest("[data-folded], [hidden]")) return;
      const id = at.closest<HTMLElement>("[data-fold]")?.dataset.fold;
      if (shown.current.only !== null) {
        flushSync(() => shown.current.show(id ?? at.id));
        return;
      }
      // Led to, not opened by hand: it isn't remembered.
      if (id && OPENABLE.includes(id)) flushSync(() => setOpen((was) => new Set([...was, id])));
    };
    root.addEventListener(REVEAL, reveal);
    return () => root.removeEventListener(REVEAL, reveal);
  }, [page]);
  return { open, set, toggle: (id) => set(toggled(open, id)), only, look };
}

const REVEAL = "omnie-reveal";

/** Opens the section `element` is folded away in, if it is, so that it can be scrolled to and take the focus. */
export function reveal(element: Element): void {
  element.dispatchEvent(new Event(REVEAL, { bubbles: true }));
}

/** A section's fold: open or not, or `away`, in a part of the project that isn't shown. */
export interface Fold {
  readonly open: boolean;
  readonly away: boolean;
  readonly toggle: () => void;
  readonly look: string;
}

/** A section's fold, by its heading's id; null where it doesn't fold, or is shown in its part. */
export function useFold(id: string | undefined): Fold | null {
  const folds = useContext(Folding);
  if (!folds || !id || !FOLDS.includes(id)) return null;
  const away = folds.only !== null && !folds.only.has(id);
  if (folds.only !== null && !away) return null;
  return { open: folds.open.has(id), away, toggle: () => folds.toggle(id), look: folds.look };
}

/** What a panel is told by its fold: whose it is, and whether it is folded (index.css hides all but its head). */
export function foldProps(id: string | undefined, fold: ReturnType<typeof useFold>) {
  if (!fold) return {};
  return fold.away ? { "data-fold": id, hidden: true } : { "data-fold": id, "data-folded": fold.open ? undefined : "" };
}

/** A folding section's heading, inside its h2: pressed anywhere on its row, it opens. The chevron hangs in the panel's
 * inset, so the headings stay on one line down the page; a narrow window has no room beside them (it lay against the
 * screen's edge), so there it follows the heading. */
export function FoldTitle({ fold, children }: { fold: ReturnType<typeof useFold>; children: ReactNode }) {
  if (!fold) return children;
  return (
    <button
      type="button"
      className="fold m-0 inline-flex cursor-pointer items-center gap-2 border-0 bg-transparent p-0 text-left font-[inherit] text-[length:inherit] text-inherit tracking-[inherit] pointer-coarse:-my-[10px] pointer-coarse:min-h-[44px]"
      aria-expanded={fold.open}
      onClick={fold.toggle}
    >
      <span
        aria-hidden="true"
        className="relative -mr-2 h-[14px] w-0 max-[900px]:order-last max-[900px]:mr-0 max-[900px]:-ml-1 max-[900px]:w-[14px]"
      >
        <Icon
          name="forward"
          size={14}
          className={`absolute -left-[17px] max-[900px]:left-0 text-ink-3 transition-transform motion-reduce:transition-none ${fold.open ? "rotate-90" : ""}`}
        />
      </span>
      {children}
    </button>
  );
}

/** What a folded section's figure is, before it: said on a phone too, where two sections with the same amount were not to be
 * told apart; where the row is short of room it is this that is cut, never the amount. */
export function SaysOf({ children }: { children: ReactNode }) {
  return <span className="says-of min-w-0 truncate">{children} </span>;
}

/** A folded section's one figure, at the right of its row, after a mark where a banner in it needs a look (index.css). */
export function FoldSays({ fold, children }: { fold: ReturnType<typeof useFold>; children?: ReactNode }) {
  if (!fold || fold.open) return null;
  return (
    <p className="fold-says pointer-events-none m-0 ml-auto flex min-w-0 items-center gap-2 text-body text-ink-2 tabular-nums">
      <span className="fold-look shrink-0 items-center gap-1.5 text-warn">
        <Icon name="attention" size={15} />
        {fold.look}
      </span>
      {children ? (
        <span className="min-w-0 truncate has-[>.says-of]:flex has-[>.says-of]:gap-1 [&:has(>.says-of)>*:not(.says-of)]:shrink-0">
          {children}
        </span>
      ) : null}
    </p>
  );
}
