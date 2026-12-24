import type { CSSProperties } from "react";
import { cn } from "@/lib/utils.ts";
import { useSankey } from "./sankey-chart.tsx";
import { type LinkShape, ribbon } from "./sankey-layout.ts";

/** How a band stands: as it is, brought forward, or stepped back for another. */
export type LinkState = "plain" | "lit" | "faded";

/** The bands. Drawing only: what a band says, its two nodes' names say too. */
export function SankeyLink({
  state,
  look,
  className,
  onHover,
  onPress,
}: {
  state: (link: LinkShape) => LinkState;
  /** Its colour, as custom properties the class draws with. */
  look?: (link: LinkShape) => CSSProperties | undefined;
  className?: (link: LinkShape, state: LinkState) => string;
  onHover?: (link: LinkShape | null) => void;
  onPress?: (link: LinkShape) => void;
}) {
  const { drawn } = useSankey();
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: a mouse's shortcut to what the nodes' own buttons do
    <g className="sankey-links" onPointerLeave={() => onHover?.(null)}>
      {drawn.links.map((l) => {
        const s = state(l);
        return (
          // biome-ignore lint/a11y/noStaticElementInteractions: as above; the drawing is hidden from a screen reader
          // biome-ignore lint/a11y/useKeyWithClickEvents: the nodes' buttons are the keyboard's way
          <path
            key={l.id}
            data-link={s}
            d={ribbon(l)}
            style={look?.(l)}
            className={cn("cursor-pointer transition-opacity duration-150 motion-reduce:transition-none", className?.(l, s))}
            onPointerEnter={(e) => {
              if (e.pointerType === "mouse") onHover?.(l);
            }}
            onClick={() => onPress?.(l)}
          />
        );
      })}
    </g>
  );
}
