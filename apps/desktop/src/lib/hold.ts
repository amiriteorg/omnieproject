// Holding something and carrying it with the pointer (DESIGN.md, the Try It Rule): the press that begins it, its moves,
// Escape while the button is down, and the click it ends in, which is the drag's and opens nothing.

/** Pixels the pointer goes before a press is a drag. */
const BEGINS = 5;

export interface Holding {
  /** The pointer has gone this far from where it was pressed, on the page (scrolled or not). */
  readonly move: (dx: number, dy: number, at: { readonly x: number; readonly y: number }) => void;
  /** Let go after a drag. */
  readonly end: () => void;
  /** Escape, or the browser took the pointer: put back. */
  readonly cancel: () => void;
}

/** Follows a press until it is let go. `dragged.current` is true from the drag's first move until its click has been.
 * Returns what stops it, for a page that goes away meanwhile. */
export function hold(
  e: { readonly pageX: number; readonly pageY: number; readonly pointerId: number },
  dragged: { current: boolean },
  h: Holding,
): () => void {
  dragged.current = false;
  const [x, y] = [e.pageX, e.pageY];
  const over = () => {
    setTimeout(() => {
      dragged.current = false;
    });
  };
  const follow = (ev: PointerEvent) => {
    if (ev.pointerId !== e.pointerId) return;
    const [dx, dy] = [ev.pageX - x, ev.pageY - y];
    if (!dragged.current && Math.hypot(dx, dy) < BEGINS) return;
    dragged.current = true;
    h.move(dx, dy, { x: ev.pageX, y: ev.pageY });
  };
  const end = () => {
    stop();
    if (dragged.current) h.end();
    over();
  };
  const cancel = () => {
    stop();
    h.cancel();
    over();
  };
  const key = (ev: KeyboardEvent) => {
    if (ev.key !== "Escape" || !dragged.current) return;
    ev.preventDefault();
    ev.stopPropagation();
    stop();
    h.cancel();
    // The button is still down: the click it ends in is this drag's too.
    window.addEventListener("pointerup", over, { once: true });
  };
  const stop = () => {
    window.removeEventListener("pointermove", follow);
    window.removeEventListener("pointerup", end);
    window.removeEventListener("pointercancel", cancel);
    window.removeEventListener("keydown", key, true);
  };
  window.addEventListener("pointermove", follow);
  window.addEventListener("pointerup", end);
  window.addEventListener("pointercancel", cancel);
  window.addEventListener("keydown", key, true);
  return stop;
}
