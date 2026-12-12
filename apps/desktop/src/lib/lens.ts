// The glass lens under a row of choices (index.css's .lens): one pane that sits under the chosen button and slides to
// the next one. This measures where the chosen button is (its offset in the row and its size) and says so in four
// custom properties on the row, set through the CSSOM (the content-security policy allows no inline style attribute):
// on the row's first layout, whenever a choice is pressed or the choices change, and whenever the row or a choice
// changes size (a language with longer words, a count that grows). The row says `data-lens` once there is somewhere
// to draw it; with no choice pressed, or none laid out, there is no lens and the row draws none.
//
// How it moves (the motion review of 2026-12-10): one spring for every distance overshot a long hop by tens of pixels,
// out of its row (clipped by the tab row's scrolling) and over the sidebar's group labels. So each move chooses its
// own curve: the most spring that keeps the overshoot within 4px and within the room on the side it is heading to (up
// to the row's padding edge, or the end of the place's group), so a short hop (DA to EN) keeps its bounce, a long one
// barely overshoots, and the lens never leaves its row, or grows the row's scrolling. Between two groups of places it
// doesn't slide over the label between them: it is simply there.

const PRESSED = ':scope > [aria-pressed="true"]';
const CURRENT = ':scope > [aria-current="page"]';

/** Overshoot past the target, as a share of the travel, of cubic-bezier(.3, y1, .5, 1), measured numerically. */
const CURVES: readonly (readonly [y1: number, share: number])[] = [
  [1.5, 0.08],
  [1.4, 0.0529],
  [1.3, 0.0299],
  [1.25, 0.0204],
  [1.2, 0.0125],
  [1.15, 0.0064],
  [1.1, 0.0024],
  [1, 0],
];
/** The most a move may overshoot, in pixels. */
const MOST = 4;

/** The springiest curve whose overshoot over `travel` pixels stays within `room` pixels. */
export function easeWithin(travel: number, room: number): string {
  const allowed = Math.max(0, Math.min(MOST, room));
  const [y1] = CURVES.find(([, share]) => share * travel <= allowed) ?? [1];
  return `cubic-bezier(0.3, ${y1}, 0.5, 1)`;
}

/** Overshoot in pixels of the curve `easeWithin` picks. */
function overshoot(travel: number, room: number): number {
  const allowed = Math.max(0, Math.min(MOST, room));
  const [, share] = CURVES.find(([, s]) => s * travel <= allowed) ?? [1, 0];
  return share * travel;
}

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Follows the pressed button (`aria-pressed="true"`, a direct child, or what `chosen` names) of `row` with the lens.
 * Returns what stops it. A React callback ref: `<fieldset ref={followLens}>` (React 19 calls what it returns when the
 * row goes). */
export function followLens(row: HTMLElement | null, chosen: string = PRESSED): () => void {
  if (!row) return () => {};
  let was: { box: Box; on: HTMLElement } | null = null;
  const place = () => {
    const on = row.querySelector<HTMLElement>(chosen);
    if (!on || on.offsetWidth === 0) {
      row.removeAttribute("data-lens");
      was = null;
      return;
    }
    const box = { x: on.offsetLeft, y: on.offsetTop, w: on.offsetWidth, h: on.offsetHeight };
    const set = () => {
      row.style.setProperty("--lens-x", `${box.x}px`);
      row.style.setProperty("--lens-y", `${box.y}px`);
      row.style.setProperty("--lens-w", `${box.w}px`);
      row.style.setProperty("--lens-h", `${box.h}px`);
    };
    if (
      was &&
      row.hasAttribute("data-lens") &&
      (was.box.x !== box.x || was.box.y !== box.y || was.box.w !== box.w || was.box.h !== box.h)
    ) {
      if (was.on !== on && across(row, was.on, on)) {
        // To another group of places: there at once (styles taken with no transition, then transitions back).
        row.setAttribute("data-lens-jump", "");
        set();
        void getComputedStyle(row, "::before").transform;
        row.removeAttribute("data-lens-jump");
      } else {
        ease(row, was.box, box, on);
        set();
      }
    } else {
      set();
    }
    if (!row.hasAttribute("data-lens")) row.setAttribute("data-lens", "");
    was = { box, on };
  };
  const sizes = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(place);
  const watch = () => {
    if (!sizes) return;
    sizes.disconnect();
    sizes.observe(row);
    for (const child of row.children) sizes.observe(child);
  };
  const changes = new MutationObserver(() => {
    watch();
    place();
  });
  changes.observe(row, { childList: true, subtree: true, attributes: true, attributeFilter: ["aria-pressed", "aria-current"] });
  watch();
  place();
  return () => {
    sizes?.disconnect();
    changes.disconnect();
  };
}

/** True when something that isn't a choice (a group's label) stands between `from` and `to` among `row`'s children. */
function across(row: HTMLElement, from: HTMLElement, to: HTMLElement): boolean {
  const kids = [...row.children];
  const i = kids.indexOf(from);
  const j = kids.indexOf(to);
  if (i < 0 || j < 0) return false;
  const a = Math.min(i, j);
  const b = Math.max(i, j);
  return kids.slice(a + 1, b).some((k) => k.tagName !== "BUTTON");
}

/** The run of choices around `on`: its siblings up to the first child that isn't a button, either way. */
function run(row: HTMLElement, on: HTMLElement): { first: HTMLElement; last: HTMLElement; endsRow: [boolean, boolean] } {
  const kids = [...row.children] as HTMLElement[];
  const at = kids.indexOf(on);
  let a = at;
  let b = at;
  while (a > 0 && kids[a - 1]?.tagName === "BUTTON") a--;
  while (b < kids.length - 1 && kids[b + 1]?.tagName === "BUTTON") b++;
  return { first: kids[a] ?? on, last: kids[b] ?? on, endsRow: [a === 0, b === kids.length - 1] };
}

/** Sets the row's curves for a move from `from` to `to` (the chosen button `on`): the move's within the room ahead of
 * it, the size's within what that leaves. */
function ease(row: HTMLElement, from: Box, to: Box, on: HTMLElement) {
  const { first, last, endsRow } = run(row, on);
  const style = getComputedStyle(row);
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const sideways = Math.abs(dx) >= Math.abs(dy);
  let move: number;
  let ahead: number;
  let behindEdge: number;
  if (sideways) {
    // Up to the row's padding edge at its ends (a scrolling row's content), or the run's end inside it.
    const right = last.offsetLeft + last.offsetWidth + (endsRow[1] ? Number.parseFloat(style.paddingRight) || 0 : 0);
    const left = first.offsetLeft - (endsRow[0] ? Number.parseFloat(style.paddingLeft) || 0 : 0);
    const roomRight = right - (to.x + to.w);
    const roomLeft = to.x - left;
    move = Math.abs(dx);
    ahead = dx > 0 ? roomRight : roomLeft;
    behindEdge = roomRight;
  } else {
    const bottom = last.offsetTop + last.offsetHeight;
    const top = first.offsetTop;
    move = Math.abs(dy);
    ahead = dy > 0 ? bottom - (to.y + to.h) : to.y - top;
    behindEdge = bottom - (to.y + to.h);
  }
  row.style.setProperty("--lens-move-ease", easeWithin(move, ahead));
  // The size's own spring may only spend what is left at the far (right or lower) edge.
  const spent = (sideways ? dx > 0 : dy > 0) ? overshoot(move, ahead) : 0;
  // Its size may change both ways (a height alone, when a row's choices grow taller): the larger change is the measure.
  const grow = Math.max(Math.abs(to.w - from.w), Math.abs(to.h - from.h));
  // A row's room is measured along it; across it (a height in a row of tabs, a width in a list of places) there is
  // only its padding, so a change across the row takes no overshoot at all.
  const across = sideways ? to.h !== from.h : to.w !== from.w;
  row.style.setProperty("--lens-size-ease", easeWithin(grow, across ? 0 : behindEdge - spent));
}

/** The same for a list of places: the lens under the current one (`aria-current="page"`). A React callback ref. */
export function followPlace(list: HTMLElement | null): () => void {
  return followLens(list, CURRENT);
}
