import { type ReactNode, type RefObject, useCallback, useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils.ts";

// A table or a row wider than its place (a phone's): it scrolls sideways, and says so. While there is more of it to the
// right, its right edge fades, as Projekter's filter tabs do; scrolled from its start, `data-scrolled` is set, for a
// pinned first column to draw its edge over what passes under it. One that fits shows neither (the QC of 2026-12-20:
// Stade's months were 888 px in 367 px, Samlet and Forskel out of sight with no hint).

/** The fade at a scroller's right edge, while there is more to the right. */
export const FADE_RIGHT =
  "[-webkit-mask-image:linear-gradient(to_right,#000_calc(100%-32px),transparent)] [mask-image:linear-gradient(to_right,#000_calc(100%-32px),transparent)]";

/** Whether a scroller has more to its right, and whether it has scrolled from its start, watched as it scrolls, as it or what
 * is in it changes size (its words, once their font has come) and after every render; `watch` is its ref. `outer` is given
 * the element too, for one that also moves it. */
export function useScrollEdges(outer?: RefObject<HTMLElement | null>) {
  const [more, setMore] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const box = useRef<HTMLElement | null>(null);
  const sizes = useRef<ResizeObserver | null>(null);
  const measure = useCallback(() => {
    const el = box.current;
    if (!el) return;
    setMore(el.scrollWidth - el.scrollLeft - el.clientWidth > 1);
    setScrolled(el.scrollLeft > 1);
  }, []);
  const watch = useCallback(
    (el: HTMLElement | null) => {
      box.current = el;
      if (outer) outer.current = el;
      if (!el) return;
      el.addEventListener("scroll", measure, { passive: true });
      const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
      observer?.observe(el);
      sizes.current = observer;
      return () => {
        el.removeEventListener("scroll", measure);
        observer?.disconnect();
        sizes.current = null;
      };
    },
    [measure, outer],
  );
  useEffect(() => {
    measure();
    for (const inside of box.current?.children ?? []) sizes.current?.observe(inside, { box: "border-box" });
  });
  return { watch, more, scrolled };
}

export function ScrollX({
  className,
  outer,
  children,
}: {
  className?: string;
  /** Given the scroller, for a view that moves it itself (Timer, to today). */
  outer?: RefObject<HTMLDivElement | null>;
  children: ReactNode;
}) {
  const { watch, more, scrolled } = useScrollEdges(outer as RefObject<HTMLElement | null> | undefined);
  return (
    // Relative, so a screen reader's hidden words are placed inside what scrolls: placed against the page, one past the edge
    // widened a phone's page to 583px, the save button out of sight (the audit of 2026-12-22).
    <div
      ref={watch}
      className={cn("scroll-x relative overflow-x-auto", more && cn("more", FADE_RIGHT), className)}
      data-scrolled={scrolled || undefined}
    >
      {children}
    </div>
  );
}

/** A pinned first column's cell: on the card's colour, with an edge once the table has scrolled under it. */
export const PINNED =
  "sticky left-0 z-[1] bg-card [[data-scrolled]_&]:shadow-[inset_-1px_0_0_var(--border),6px_0_8px_-6px_rgba(0,0,0,0.18)]";
