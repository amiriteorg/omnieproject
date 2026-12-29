import { useLayoutEffect, useRef } from "react";

// A press must land where it was aimed. Leaving a field (which the press itself does) can take a warning away and make what
// stood over the button shorter: the button moves up between down and up, and the press falls on the page behind it (Gem in
// Budgetter, 2026-12-28). So what shrinks while a button of the mouse, or a finger, is down keeps its height until it is up.

let down = false;
const freed = new Set<() => void>();
if (typeof window !== "undefined") {
  const up = () => {
    down = false;
    // After the click the press ends in.
    requestAnimationFrame(() => {
      for (const free of freed) free();
      freed.clear();
    });
  };
  window.addEventListener("pointerdown", () => (down = true), true);
  window.addEventListener("pointerup", up, true);
  window.addEventListener("pointercancel", up, true);
}

/** For the element whose height may shrink: put its `ref` on it. */
export function useHeldHeight<E extends HTMLElement>() {
  const ref = useRef<E>(null);
  const was = useRef(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const now = el.offsetHeight;
    if (down && now < was.current) {
      el.style.minHeight = `${was.current}px`;
      freed.add(() => {
        el.style.minHeight = "";
        was.current = el.offsetHeight;
      });
    } else was.current = now;
  });
  return ref;
}
