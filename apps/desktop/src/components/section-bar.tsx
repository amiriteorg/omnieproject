import { type RefObject, useEffect, useRef, useState } from "react";
import { currentSection } from "@/lib/current-section.ts";
import { reveal } from "./fold.tsx";
import { useScrollEdges } from "./scroll-x.tsx";
import { Button } from "./ui/button.tsx";

// A page's sections, in a bar that stays at the top while the page scrolls: a quiet button for each section on the
// page, leading to its heading. A project's page has it (views/ending.tsx, SectionBar), and Nøgletal (the QC of
// 2026-12-20: its first chart was 24 Tabs into the page).

/** Further down the window than this, in px, a section led to didn't come to the top. */
const LOW = 160;

/** A heading this close under the bar, in px, is the section being read: one led to stops 25.5px under it on a computer (the
 * audit of 2026-12-23: at 24 the section before it stayed marked). */
const UNDER_BAR = 32;

/** Brings an element into view and gives it the focus, so the keyboard and the eye are both there. It takes the focus
 * only while it has it: a row or heading clicked with the mouse never shows a focus ring of its own (the review of #76). */
export function bringTo(element: HTMLElement | null, block: ScrollLogicalPosition) {
  if (!element) return;
  // Folded away, it is opened first (components/fold.tsx).
  reveal(element);
  element.scrollIntoView({ block });
  // Near the page's end it can't come to the top: what was led to is lit for a moment, so the eye finds it.
  if (block === "start" && element.getBoundingClientRect().top > LOW) {
    element
      .closest('[data-slot="card"]')
      ?.animate?.([{ backgroundColor: "var(--hover)" }, { backgroundColor: "var(--surface)" }], { duration: 1600, easing: "ease-out" });
  }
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
  const nav = useRef<HTMLElement | null>(null);
  const { watch, more } = useScrollEdges(nav);
  // The section being read is marked, and kept in sight in the bar (the owner's recording of 2026-12-22: nothing said
  // where on the page you were). One pressed stays marked until the page is scrolled from where it led, since the last
  // ones can't come to the top.
  const [at, setAt] = useState<string | null>(null);
  const led = useRef<{ readonly id: string; readonly y: number } | null>(null);
  useEffect(() => {
    if (present.length < 2) return;
    let frame = 0;
    const read = () => {
      frame = 0;
      if (led.current && Math.abs(window.scrollY - led.current.y) < 4) return setAt(led.current.id);
      led.current = null;
      const bar = nav.current?.getBoundingClientRect();
      if (!bar) return;
      const headings = present.flatMap((id) => {
        const h = document.getElementById(id);
        return h ? [{ id, top: h.getBoundingClientRect().top }] : [];
      });
      const whole = document.documentElement.scrollHeight - window.innerHeight;
      setAt(currentSection(headings, { bar: bar.bottom + UNDER_BAR, foot: window.innerHeight, left: whole - window.scrollY, whole }));
    };
    const soon = () => {
      frame ||= requestAnimationFrame(read);
    };
    read();
    window.addEventListener("scroll", soon, { passive: true });
    window.addEventListener("resize", soon);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", soon);
      window.removeEventListener("resize", soon);
    };
  }, [present]);
  useEffect(() => {
    const bar = nav.current;
    const here = at === null ? null : bar?.querySelector<HTMLElement>(`[data-section="${at}"]`);
    if (!bar || !here) return;
    const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
    bar.scrollTo({ left: here.offsetLeft - (bar.clientWidth - here.offsetWidth) / 2, behavior: calm ? "auto" : "smooth" });
  }, [at]);
  if (present.length < 2) return null;
  return (
    // Stays at the top of the window while the page scrolls: quiet buttons on the ground, a hairline under them. The
    // headings they lead to stop below it.
    // One row at every width, which scrolls sideways where it is too long: never two or three rows held over the page.
    <nav
      ref={watch}
      className="section-bar sticky top-[var(--bar)] z-[3] -mx-2 -mt-4 mb-4 flex pointer-coarse:-mx-2.5 gap-0.5 overflow-x-auto bg-background py-2 [scrollbar-width:none]"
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
            className="section-link h-7 shrink-0 rounded-full px-2 font-normal text-body text-ink-3 pointer-coarse:px-2.5 hover:bg-hover hover:text-ink aria-[current]:bg-hover aria-[current]:text-ink pointer-coarse:border-transparent pointer-coarse:border-x-0 pointer-coarse:border-y-[7px] pointer-coarse:bg-clip-padding dark:hover:bg-hover"
            data-section={id}
            aria-current={at === id ? "location" : undefined}
            onClick={() => {
              bringTo(document.getElementById(id), "start");
              led.current = { id, y: window.scrollY };
              setAt(id);
            }}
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
