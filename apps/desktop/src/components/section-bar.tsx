import { type RefObject, useEffect, useRef, useState } from "react";
import { useScrollEdges } from "./scroll-x.tsx";
import { Button } from "./ui/button.tsx";

// A page's sections, in a bar that stays at the top while the page scrolls: a quiet button for each section on the
// page, leading to its heading. A project's page has it (views/ending.tsx, SectionBar), and Nøgletal (the QC of
// 2026-12-20: its first chart was 24 Tabs into the page).

/** Brings an element into view and gives it the focus, so the keyboard and the eye are both there. It takes the focus
 * only while it has it: a row or heading clicked with the mouse never shows a focus ring of its own (the review of #76). */
export function bringTo(element: HTMLElement | null, block: ScrollLogicalPosition) {
  if (!element) return;
  element.scrollIntoView({ block });
  if (!element.hasAttribute("tabindex")) {
    element.setAttribute("tabindex", "-1");
    element.addEventListener("blur", () => element.removeAttribute("tabindex"), { once: true });
  }
  element.focus({ preventScroll: true });
}

/** A section: the ids of the headings it may have (the first on the page is led to), and its name in the bar. */
export interface Section {
  readonly ids: readonly string[];
  readonly name: string;
}

export function SectionsBar({
  label,
  page,
  sections,
}: {
  /** The bar's name, for a screen reader: "Afsnit". */
  label: string;
  page: RefObject<HTMLElement | null>;
  sections: readonly Section[];
}) {
  // Read by the watch below, which is set once per page: the sections as last drawn.
  const known = useRef(sections);
  known.current = sections;
  // Some sections arrive after the page does (Bemanding reads its plan), so the bar follows what is there. Not a layout
  // effect: the page's ref, on the element around the bar, is set only after the bar's own layout effects have run.
  const [present, setPresent] = useState<readonly string[]>([]);
  useEffect(() => {
    const root = page.current;
    if (!root) return;
    const look = () => {
      const now = known.current.flatMap(({ ids }) => ids.filter((id) => root.querySelector(`#${id}`) !== null).slice(0, 1));
      setPresent((was) => (was.length === now.length && was.every((id, i) => id === now[i]) ? was : now));
    };
    look();
    const watch = new MutationObserver(look);
    watch.observe(root, { childList: true, subtree: true });
    return () => watch.disconnect();
  }, [page]);
  // On a phone, while there are sections past its right edge, the edge fades into the ground (the QC of 2026-12-20:
  // "Stade" was cut there, with nothing to say more followed).
  const { watch, more } = useScrollEdges();
  if (present.length < 2) return null;
  return (
    // Stays at the top of the window while the page scrolls: quiet buttons on the ground, a hairline under them. The
    // headings they lead to stop below it.
    // On a phone it is one row that scrolls sideways, not three rows held over the page.
    <nav
      ref={watch}
      className="section-bar sticky top-0 z-[3] mb-4 flex flex-wrap gap-1 border-border border-b bg-background py-2 @max-[600px]/work:flex-nowrap @max-[600px]/work:overflow-x-auto @max-[600px]/work:[scrollbar-width:none]"
      aria-label={label}
    >
      {sections
        .flatMap(({ ids, name }) => {
          const id = ids.find((i) => present.includes(i));
          return id ? [[id, name] as const] : [];
        })
        .map(([id, name]) => (
          <Button
            key={id}
            type="button"
            variant="ghost"
            size="sm"
            className="section-link h-7 shrink-0 rounded-[7px] px-2.5 font-normal text-[13px] text-ink-2 hover:bg-hover hover:text-ink dark:hover:bg-hover"
            onClick={() => bringTo(document.getElementById(id), "start")}
          >
            {name}
          </Button>
        ))}
      {more ? (
        <span
          aria-hidden="true"
          className="section-more pointer-events-none sticky right-0 -ml-10 w-10 shrink-0 bg-[linear-gradient(to_left,var(--color-background)_25%,transparent)]"
        />
      ) : null}
    </nav>
  );
}
