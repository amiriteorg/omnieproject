import { flushSync } from "react-dom";

// The Same Marks Rule (DESIGN.md, "How Omnie thinks out loud"): where a press changes what a list shows or its order, the
// same rows move to their new places rather than the list being drawn anew. FLIP on the Web Animations API: each row's
// place is read, the new state is rendered at once (flushSync), and each row that moved slides from its old place to its
// new one (a transform, run on the compositor); a row that comes in fades in where it lands, and one that leaves is gone.
//
// The press lands in the same frame: the list a screen reader, the next press or a check reads is already the new one,
// and only the picture catches up. (A View Transition, tried first, renders the new state a frame later and shows the
// page as a picture while it runs.)
//
// A row carries its key in `data-glide`. Where the browser has no Web Animations, under reduced motion, or where the list
// is too long to glide smoothly (`enough` false), the new state is simply there.
//
// `keep`, the control pressed, stays where it is on the screen: where the press changes what is above it (a firm pressed
// in a chart below the list it narrows), the page scrolls by as much as the control moved, so the next press lands on
// the same thing. Every browser, scroll anchoring or not.

/** 320ms on the draw-in's curve, as the tabs' lens slides; a row that comes in fades in 200ms. */
const MOVE: KeyframeAnimationOptions = { id: "glide", duration: 320, easing: "cubic-bezier(0.16, 1, 0.3, 1)" };
const ENTER: KeyframeAnimationOptions = { id: "glide", duration: 200, easing: "linear" };

export function glide(update: () => void, enough = true, root: ParentNode = document, keep: Element | null = null): void {
  const kept = keep?.getBoundingClientRect().top;
  const stay = () => {
    if (!keep || kept === undefined) return;
    const moved = keep.getBoundingClientRect().top - kept;
    if (Math.abs(moved) >= 0.5) scrollerOf(keep).scrollBy(0, moved);
  };
  if (!enough || typeof Element.prototype.animate !== "function" || matchMedia("(prefers-reduced-motion: reduce)").matches) {
    if (keep) {
      flushSync(update);
      stay();
    } else update();
    return;
  }
  const rows = () => [...root.querySelectorAll<HTMLElement>("[data-glide]")];
  // Where each row is seen now, part way through a glide included, so a press during one carries on from there.
  const was = new Map(rows().map((row) => [row.dataset.glide, row.getBoundingClientRect().top]));
  for (const row of rows()) for (const a of row.getAnimations()) if (a.id === "glide") a.cancel();
  flushSync(update);
  stay();
  // Every new place read before any row moves, so the layout is worked out once.
  const now = rows().map((row) => ({ row, from: was.get(row.dataset.glide), to: row.getBoundingClientRect().top }));
  for (const { row, from, to } of now) {
    if (from === undefined) row.animate({ opacity: [0, 1] }, ENTER);
    else if (Math.abs(from - to) >= 0.5) row.animate({ transform: [`translateY(${from - to}px)`, "none"] }, MOVE);
  }
}

/** The box `el` scrolls in: its nearest ancestor that scrolls up and down, or the page. */
function scrollerOf(el: Element): Element {
  for (let at = el.parentElement; at; at = at.parentElement) {
    const { overflowY } = getComputedStyle(at);
    if ((overflowY === "auto" || overflowY === "scroll") && at.scrollHeight > at.clientHeight) return at;
  }
  return document.scrollingElement ?? document.documentElement;
}
