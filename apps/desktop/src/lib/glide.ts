import { flushSync } from "react-dom";

// The Same Marks Rule (DESIGN.md, "How Omnie thinks out loud"): where a press changes what a list shows or its order, the
// same rows move to their new places rather than the list being drawn anew. A same-document View Transition: the browser
// keeps a picture of the old places, the new state is rendered at once (flushSync), and each row named for the glide
// moves from its old place to its new one; rows that leave fade where they were, rows that come fade in where they land,
// and the rest of the page cross-fades.
//
// A row carries its name in `data-glide`; only during a glide is it its `view-transition-name`, set here on the elements
// themselves, so a list at rest names nothing and a press costs React one render, as it does without the glide. Where the
// browser has no View Transitions, under reduced motion, or where the list is too long to glide smoothly (`enough`
// false), the new state is simply there.

// A press during a glide starts another (the browser ends the first where it is): only the latest lets go of the names.
let latest = 0;

export function glide(update: () => void, enough = true, root: ParentNode = document): void {
  if (!enough || typeof document.startViewTransition !== "function" || matchMedia("(prefers-reduced-motion: reduce)").matches) {
    update();
    return;
  }
  const rows = () => root.querySelectorAll<HTMLElement>("[data-glide]");
  const name = () => {
    for (const row of rows()) row.style.viewTransitionName = row.dataset.glide ?? "";
  };
  const run = ++latest;
  const done = () => {
    if (latest !== run) return;
    for (const row of rows()) row.style.viewTransitionName = "";
  };
  // The old places, named; then the new state, its rows named too (those that came in with it).
  name();
  document
    .startViewTransition(() => {
      flushSync(update);
      name();
    })
    .finished.then(done, done);
}
