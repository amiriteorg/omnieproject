import { createContext, type ReactNode, useContext, useLayoutEffect, useMemo, useRef, useState } from "react";
import { cn } from "@/lib/utils.ts";
import { between, type SankeyData, type SankeyShapes, sankeyShapes } from "./sankey-layout.ts";

// A flow chart (Sankey), adapted from Bklit UI's (LICENSE, in this folder): its parts and their names are Bklit's. What
// differs: the bands are filled shapes, the picture moves to its next figures without Motion, and what is drawn on it is
// hidden from a screen reader, as every chart's here, with the names over it as real buttons (`over`), so it is worked with
// a finger and the keyboard as with a mouse. Nothing in it writes a word or a number: those are the page's.

export interface Margin {
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly left: number;
}

interface Sankey {
  /** As drawn now, part way to the next picture while it moves. */
  readonly drawn: SankeyShapes;
  /** Where it is going, for what is placed over it. */
  readonly placed: SankeyShapes;
  readonly margin: Margin;
}

const Context = createContext<Sankey | null>(null);

/** The chart's shapes, for a part of it. */
export function useSankey(): Sankey {
  const sankey = useContext(Context);
  if (!sankey) throw new Error("useSankey is used inside a SankeyChart");
  return sankey;
}

/** As the tabs' lens and the lists' rows move (lib/glide.ts). */
const MOVE = 420;
const ease = (t: number) => 1 - (1 - t) ** 4;
const still = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

/** The picture as it moves to `to`. It moves when the figures change, not when its room does. */
function useMoved(to: SankeyShapes, data: SankeyData): SankeyShapes {
  const [drawn, setDrawn] = useState(to);
  const now = useRef(to);
  const of = useRef(data);
  useLayoutEffect(() => {
    const show = (s: SankeyShapes) => {
      now.current = s;
      setDrawn(s);
    };
    const from = now.current;
    const moves = of.current !== data && from.links.length > 0 && !still();
    of.current = data;
    if (!moves) {
      show(to);
      return;
    }
    const began = performance.now();
    let frame = requestAnimationFrame(function step(time) {
      const at = Math.min(1, Math.max(0, (time - began) / MOVE));
      show(between(from, to, ease(at)));
      if (at < 1) frame = requestAnimationFrame(step);
    });
    return () => cancelAnimationFrame(frame);
  }, [to, data]);
  return drawn;
}

export interface SankeyChartProps {
  readonly data: SankeyData;
  readonly width: number;
  readonly height: number;
  readonly margin: Margin;
  readonly nodeWidth?: number;
  readonly nodePadding?: number;
  readonly className?: string;
  /** SankeyLink and SankeyNode. */
  readonly children: ReactNode;
  /** What stands over the drawing: the nodes' names. */
  readonly over?: ReactNode;
}

export function SankeyChart({
  data,
  width,
  height,
  margin,
  nodeWidth = 10,
  nodePadding = 24,
  className,
  children,
  over,
}: SankeyChartProps) {
  const [inner, tall] = [width - margin.left - margin.right, height - margin.top - margin.bottom];
  const placed = useMemo(
    () => sankeyShapes(data, { width: inner, height: tall, nodeWidth, nodePadding }),
    [data, inner, tall, nodeWidth, nodePadding],
  );
  const drawn = useMoved(placed, data);
  const value = useMemo(() => ({ drawn, placed, margin }), [drawn, placed, margin]);
  return (
    <Context value={value}>
      <div className={cn("relative", className)} style={{ height }}>
        <svg aria-hidden="true" width={width} height={height} className="sankey-reveal block overflow-visible">
          <g transform={`translate(${margin.left} ${margin.top})`}>{children}</g>
        </svg>
        {over}
      </div>
    </Context>
  );
}
