import { type RefObject, useEffect } from "react";

// A tablet's keyboard comes up over the page and covers half of it. A cell is typed in where it stands, in a grid that
// scrolls by itself, and Safari moves neither before the first letter: the cell was under the keyboard as it was opened.

/** Clear of the keyboard's edge, and of the ring round the field. */
const AIR = 16;
/** Safari gives the page room to scroll clear of the keyboard, but stops at the page's own end first and goes the rest of
 * the way a tenth of a second later. Read before that, the cell looked as if it were still under. */
const SETTLES = 300;

/** Keeps the field typed in, inside `box`, over the on-screen keyboard for as long as something is being typed. */
export function useAboveKeyboard(box: RefObject<HTMLElement | null>, typing: boolean): void {
  useEffect(() => {
    const seen = window.visualViewport;
    if (!typing || !seen) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    /** How far the field is under the keyboard. The part in sight is placed by `pageTop`: Safari's `offsetTop` counts the
     * page's own scroll as well while a keyboard is up. */
    const under = () => {
      const field = document.activeElement;
      if (!(field instanceof HTMLElement) || !box.current?.contains(field)) return 0;
      const top = Math.max(0, seen.pageTop - window.scrollY);
      return field.getBoundingClientRect().bottom - (top + seen.height - AIR);
    };
    const lift = () => {
      clearTimeout(timer);
      const by = under();
      if (by <= 0) return;
      // The page first, which keeps the rows round the cell in sight; what it has no room for, the grid gives.
      window.scrollBy({ top: by, behavior: "instant" });
      timer = setTimeout(() => {
        const left = under();
        if (left > 0) box.current?.scrollBy({ top: left, behavior: "instant" });
      }, SETTLES);
    };
    lift();
    seen.addEventListener("resize", lift);
    return () => {
      clearTimeout(timer);
      seen.removeEventListener("resize", lift);
    };
  }, [box, typing]);
}
