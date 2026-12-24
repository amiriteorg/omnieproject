import type { CSSProperties } from "react";
import { cn } from "@/lib/utils.ts";
import { useSankey } from "./sankey-chart.tsx";
import type { NodeShape } from "./sankey-layout.ts";

/** The nodes' bars. `part`, 0 to 1, is how much of a bar, from its foot, is drawn in `partClass`: what is over. */
export function SankeyNode({
  look,
  className,
  part,
  partClass,
}: {
  look?: (node: NodeShape) => CSSProperties | undefined;
  className?: (node: NodeShape) => string;
  part?: (node: NodeShape) => number;
  partClass?: string;
}) {
  const { drawn } = useSankey();
  return (
    <g className="sankey-nodes pointer-events-none">
      {drawn.nodes.map((n) => {
        const tall = Math.max(2, n.y1 - n.y0);
        const over = Math.min(1, Math.max(0, part?.(n) ?? 0)) * tall;
        return (
          <g key={n.id}>
            <rect x={n.x0} y={n.y0} width={n.x1 - n.x0} height={tall} rx={3} style={look?.(n)} className={className?.(n)} />
            {over > 0 ? (
              <rect x={n.x0} y={n.y0 + tall - over} width={n.x1 - n.x0} height={over} rx={3} className={cn("sankey-part", partClass)} />
            ) : null}
          </g>
        );
      })}
    </g>
  );
}
