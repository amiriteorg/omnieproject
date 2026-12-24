/** How long after a page is opened the browser may still put the last one's place back, and how near it lands. */
const SETTLES = 700;
const NEAR = 120;

/**
 * Puts a page that has just opened at its top, and keeps it there while a phone's browser settles. On the owner's phone
 * (the recording of 2026-12-24) Tidslinje opened half-way down: the press that chose it also brought the browser's own bar
 * back, and the page kept the scroll of the one before. Only that place is refused, and only until the person touches
 * anything, so what a page brings into sight itself, or a finger scrolls to, stays. Gives back what lets go of it.
 */
export function openAtTop(): () => void {
  const was = window.scrollY;
  window.scrollTo(0, 0);
  if (was < 1 || !matchMedia("(pointer: coarse)").matches) return () => {};
  const back = () => {
    const foot = document.documentElement.scrollHeight - window.innerHeight;
    if (window.scrollY > 0 && Math.abs(window.scrollY - Math.min(was, foot)) < NEAR) window.scrollTo(0, 0);
  };
  const touched = ["pointerdown", "touchstart", "wheel", "keydown"] as const;
  const stop = () => {
    window.clearTimeout(timer);
    window.removeEventListener("scroll", back);
    for (const by of touched) window.removeEventListener(by, stop, true);
  };
  const timer = window.setTimeout(stop, SETTLES);
  window.addEventListener("scroll", back, { passive: true });
  for (const by of touched) window.addEventListener(by, stop, { capture: true, passive: true });
  return stop;
}
