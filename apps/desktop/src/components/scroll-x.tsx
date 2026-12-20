import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils.ts";

// A table wider than its place (a phone's): it scrolls sideways, and says so. While there is more of it to the right,
// its right edge fades, as Projekter's filter tabs do; scrolled from its start, `data-scrolled` is set, for a pinned
// first column to draw its edge over what passes under it. A table that fits shows neither (the QC of 2026-12-20:
// Stade's months were 888 px in 367 px, Samlet and Forskel out of sight with no hint).

const FADE =
  "[-webkit-mask-image:linear-gradient(to_right,#000_calc(100%-32px),transparent)] [mask-image:linear-gradient(to_right,#000_calc(100%-32px),transparent)]";

export function ScrollX({ className, children }: { className?: string; children: ReactNode }) {
  const [more, setMore] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const box = useRef<HTMLDivElement | null>(null);
  const measure = useCallback(() => {
    const el = box.current;
    if (!el) return;
    setMore(el.scrollWidth - el.scrollLeft - el.clientWidth > 1);
    setScrolled(el.scrollLeft > 1);
  }, []);
  // Watched while it is on screen, for its size and its scrolling.
  const watch = useCallback(
    (el: HTMLDivElement | null) => {
      box.current = el;
      if (!el) return;
      el.addEventListener("scroll", measure, { passive: true });
      const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
      observer?.observe(el);
      return () => {
        el.removeEventListener("scroll", measure);
        observer?.disconnect();
      };
    },
    [measure],
  );
  // And after every render, as rows and columns come and go.
  useEffect(measure);
  return (
    <div ref={watch} className={cn("scroll-x overflow-x-auto", more && cn("more", FADE), className)} data-scrolled={scrolled || undefined}>
      {children}
    </div>
  );
}

/** A pinned first column's cell: on the card's colour, with an edge once the table has scrolled under it. */
export const PINNED =
  "sticky left-0 z-[1] bg-card [[data-scrolled]_&]:shadow-[inset_-1px_0_0_var(--border),6px_0_8px_-6px_rgba(0,0,0,0.18)]";
