import { tint } from "@/components/tile.tsx";
import { cn } from "@/lib/utils.ts";

/** A share in a grid's cell: a bar as long as it is, in the project's colour, the part past the whole in red, and the figure. */
export function ShareCell({ percent, said, colour }: { percent: number | null; said: string; colour?: number | undefined }) {
  if (percent === null) return null;
  const over = percent > 100;
  return (
    <span className="flex w-full min-w-0 items-center gap-2" style={tint(colour)}>
      <span aria-hidden="true" className="relative h-[7px] min-w-0 flex-1 overflow-hidden rounded-full bg-[var(--track)]">
        <span
          className="absolute inset-y-0 left-0 rounded-full bg-[var(--tint)] forced-colors:bg-[CanvasText]"
          style={{ width: `${Math.max(0, Math.min(100, over ? 10000 / percent : percent))}%` }}
        />
        {over ? <span className="absolute inset-y-0 right-0 bg-bad" style={{ width: `${100 - 10000 / percent}%` }} /> : null}
      </span>
      <span className={cn("w-[46px] shrink-0 text-right", over && "font-semibold text-bad")}>{said}</span>
    </span>
  );
}
