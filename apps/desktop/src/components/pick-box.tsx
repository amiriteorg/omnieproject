import { fill } from "@omnie/localization";
import type { Picked } from "@/lib/picked.ts";
import { cn } from "@/lib/utils.ts";

// The tick on a row alone (components/pick.tsx has the bar): Projekter, the first screen, has it without the bar's menus.

/** A row's tick, in the room at its left. */
export function PickBox({
  t,
  picked,
  id,
  name,
  className,
}: {
  t: { readonly find: { readonly pickRow: string } };
  picked: Picked;
  id: string;
  name: string;
  className?: string;
}) {
  const on = picked.has(id);
  return (
    <input
      type="checkbox"
      data-out={picked.picking || undefined}
      // Shift is read off the press itself, which a change doesn't have.
      checked={on}
      onChange={() => undefined}
      onClick={(e) => {
        e.stopPropagation();
        picked.press(id, e.shiftKey);
      }}
      onKeyDown={(e) => {
        if (e.key !== " ") return;
        e.preventDefault();
        picked.press(id, e.shiftKey);
      }}
      aria-label={fill(t.find.pickRow, { name })}
      className={cn(
        "pick-box relative z-[2] m-0 size-3.5 cursor-pointer accent-selected transition-opacity",
        picked.picking
          ? "opacity-100"
          : "opacity-0 focus-visible:opacity-100 group-hover/pick:opacity-100 pointer-coarse:pointer-events-none pointer-coarse:hidden",
        picked.picking && "pointer-coarse:size-[22px]",
        className,
      )}
    />
  );
}

/** A table's first cell and its column's head, with room for a tick before the words (index.css's .pick-cell). */
export const pickCell = (picked: Picked) => ({ "data-out": picked.picking || undefined });
export const PICK_CELL = "pick-cell relative";
/** Where the tick stands in it. */
export const PICK_AT =
  "absolute top-[15px] left-[3px] data-[out]:@max-[699px]/work:top-3.5 data-[out]:@max-[699px]/work:left-4 pointer-coarse:top-2.5 pointer-coarse:left-4";
/** A row that is picked, in the colour of a chosen one. */
export const pickedRow = (picked: Picked, id: string): string =>
  cn("group/pick", picked.has(id) ? "bg-[var(--accent-soft)]" : "hover:bg-hover");
