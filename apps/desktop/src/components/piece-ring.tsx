import type { ReactNode } from "react";
import { cn } from "@/lib/utils.ts";
import { Ring } from "./tile.tsx";

/** The most pieces a ring is cut into, and the gap between two, in percent of it. */
const PIECES = 24;
const GAP = 1.6;
const STROKE = 11;
const CIRCLE = { cx: 50, cy: 50, r: 50 - STROKE / 2, fill: "none", strokeWidth: STROKE, pathLength: 100, strokeDashoffset: -GAP / 2 };

/** The first `done` of `all` pieces drawn, and the rest of the way round not. */
const dashes = (done: number, all: number): string => {
  const piece = `${100 / all - GAP} ${GAP}`;
  return done === all ? piece : `${`${piece} `.repeat(done)}0 ${100 - (100 / all) * done}`;
};

/** A share of what is few enough to be seen one by one: a piece of the ring for each, those done first. More than that, or
 * one alone, is a plain ring (tile.tsx). */
export function PieceRing({ done, all, className, children }: { done: number; all: number; className?: string; children?: ReactNode }) {
  if (all < 2 || all > PIECES)
    return (
      <Ring percent={all === 0 ? null : (done / all) * 100} className={className ?? ""}>
        {children}
      </Ring>
    );
  return (
    <span className={cn("share relative grid aspect-square place-items-center", className)}>
      <svg viewBox="0 0 100 100" aria-hidden="true" className="absolute inset-0 size-full -rotate-90">
        <circle {...CIRCLE} strokeDasharray={dashes(all, all)} className="picture-rest stroke-[var(--tint-soft)]" />
        {done > 0 ? (
          <circle
            {...CIRCLE}
            strokeDasharray={dashes(done, all)}
            className="ring-pieces stroke-[var(--tint)] forced-colors:stroke-[CanvasText]"
          />
        ) : null}
      </svg>
      {children}
    </span>
  );
}
