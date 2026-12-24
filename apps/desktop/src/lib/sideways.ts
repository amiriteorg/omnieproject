import type { PointerEvent, RefObject } from "react";

/** How far to the side a finger goes, in pixels, before a chart takes it for its own. */
const SLOP = 6;

/** A finger that is down and hasn't yet shown what it wants. */
export interface Finger {
  readonly x: number;
  readonly y: number;
}

export interface Held<E extends Element> {
  onPointerDown: (e: PointerEvent<E>) => void;
  onPointerMove?: (e: PointerEvent<E>) => void;
  onPointerUp?: (e: PointerEvent<E>) => void;
  onPointerCancel?: (e: PointerEvent<E>) => void;
}

/**
 * A chart that is pressed or dragged sideways, on a page a finger scrolls (the owner's recording of 2026-12-24: scrolling
 * past Tidslinje's months took "Juli–august 2027", and past the line on Projekter it moved the month). A finger's press says
 * nothing until it has gone to the side, or was lifted where it was put; the page takes it when it goes up or down, and then
 * the chart was never touched. A mouse or a pen is heard at once. The element says `touch-action: pan-y`, so the browser
 * does the scrolling and tells of it with a pointercancel.
 */
export function sideways<E extends Element>(finger: RefObject<Finger | null>, on: Held<E>): Required<Held<E>> {
  /** The press as it was where the finger was put down: a drag begins there, not where it was first believed. */
  const begin = (e: PointerEvent<E>, at: Finger) =>
    on.onPointerDown(Object.create(e, { clientX: { value: at.x }, clientY: { value: at.y }, button: { value: 0 } }));
  return {
    onPointerDown: (e) => {
      finger.current = e.pointerType === "touch" ? { x: e.clientX, y: e.clientY } : null;
      if (!finger.current) on.onPointerDown(e);
    },
    onPointerMove: (e) => {
      const at = finger.current;
      if (at) {
        const across = Math.abs(e.clientX - at.x);
        if (across < SLOP || across <= Math.abs(e.clientY - at.y)) return;
        finger.current = null;
        begin(e, at);
      }
      on.onPointerMove?.(e);
    },
    onPointerUp: (e) => {
      const at = finger.current;
      finger.current = null;
      if (at) begin(e, at);
      on.onPointerUp?.(e);
    },
    onPointerCancel: (e) => {
      const began = finger.current === null;
      finger.current = null;
      if (began) on.onPointerCancel?.(e);
    },
  };
}
