import { type DesktopUi, fill } from "@omnie/localization";
import type { ReactNode } from "react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu.tsx";
import { Icon, type IconName } from "@/icons.tsx";
import type { Picked } from "@/lib/picked.ts";
import { cn } from "@/lib/utils.ts";

export { PICK_AT, PICK_CELL, PickBox, pickCell, pickedRow } from "./pick-box.tsx";

// Several rows at once: a tick on each row (seen under the pointer, and on every row once one is), and over the foot of the page
// what can be done to them all. The bar says how many and what they come to, so it is known before it is pressed.

export interface PickAction {
  readonly key: string;
  readonly icon: IconName;
  readonly label: string;
  /** How many of those picked it is for, where it isn't all: said beside it. */
  readonly count?: number | undefined;
  readonly run?: () => void;
  /** Chosen from, where it is more than one thing. */
  readonly choices?: readonly { readonly key: string; readonly name: ReactNode; readonly run: () => void; readonly apart?: boolean }[];
  readonly disabled?: boolean | undefined;
}

export function PickBar({
  t,
  picked,
  of,
  sum,
  actions,
}: {
  t: DesktopUi;
  picked: Picked;
  /** How many are shown, to pick them all. */
  of: number;
  /** What those picked come to. */
  sum?: string | null;
  actions: readonly (PickAction | null | false)[];
}) {
  const w = t.find;
  const count = picked.ids.length;
  if (!picked.picking) return null;
  const press =
    "flex h-8 flex-none cursor-pointer items-center gap-1.5 rounded-full border-0 bg-transparent px-3 font-medium text-body text-surface hover:bg-surface/15 focus-visible:outline-2 focus-visible:outline-surface focus-visible:-outline-offset-2 aria-expanded:bg-surface/15 disabled:cursor-default disabled:opacity-40 pointer-coarse:h-11";
  return (
    // It hangs from the list's foot, so it never lies over a row where the list ends on the screen.
    <div className="pick-bar pointer-events-none sticky bottom-[60px] z-30 h-0 max-[900px]:bottom-[calc(56px+env(safe-area-inset-bottom))] @max-[620px]/work:bottom-[calc(110px+env(safe-area-inset-bottom))]">
      <section
        aria-label={w.bar}
        className="pointer-events-auto absolute top-2 left-1/2 flex w-max max-w-full -translate-x-1/2 items-center gap-0.5 rounded-full bg-ink py-1 pr-1 pl-4 text-surface shadow-[var(--shadow)] forced-colors:border @max-[620px]/work:w-full @max-[620px]/work:flex-wrap @max-[620px]/work:rounded-[20px] @max-[620px]/work:pl-1"
      >
        <span className="flex flex-none items-center gap-2 pr-2 text-body tabular-nums @max-[620px]/work:flex-1 @max-[620px]/work:pl-3">
          <span role="status" className="font-semibold">
            {fill(w.picked, { count })}
          </span>
          {sum && count > 0 ? <span className="opacity-75">{sum}</span> : null}
          {count < of ? (
            <button
              type="button"
              className="cursor-pointer rounded-full border-0 bg-transparent px-2 py-1 text-note text-surface underline underline-offset-[3px] opacity-75 hover:opacity-100 pointer-coarse:py-3"
              onClick={picked.all}
            >
              {fill(w.all, { count: of })}
            </button>
          ) : null}
        </span>
        <span className="flex min-w-0 items-center overflow-x-auto [scrollbar-width:none] @max-[620px]/work:order-last @max-[620px]/work:basis-full">
          {actions.map((a) => {
            if (!a) return null;
            const off = a.disabled || count === 0 || a.count === 0;
            const says = (
              <>
                <Icon name={a.icon} size={16} />
                {a.label}
                {a.count !== undefined && a.count > 0 && a.count < count ? (
                  <span className="opacity-75 tabular-nums">{a.count}</span>
                ) : null}
              </>
            );
            return a.choices ? (
              <DropdownMenu key={a.key}>
                <DropdownMenuTrigger asChild>
                  <button type="button" data-act={a.key} disabled={off} className={press}>
                    {says}
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent side="top" align="center" sideOffset={8} className="min-w-[180px]">
                  {a.choices.map((c, i) => (
                    <span key={c.key} className="contents">
                      {c.apart && i > 0 ? <DropdownMenuSeparator /> : null}
                      <DropdownMenuItem className="pointer-coarse:min-h-11" onSelect={c.run}>
                        {c.name}
                      </DropdownMenuItem>
                    </span>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            ) : (
              <button key={a.key} type="button" data-act={a.key} disabled={off} className={press} onClick={a.run}>
                {says}
              </button>
            );
          })}
        </span>
        <button
          type="button"
          aria-label={w.unpick}
          title={w.unpick}
          className={cn(press, "w-8 justify-center px-0 pointer-coarse:w-11")}
          onClick={picked.clear}
        >
          <Icon name="close" size={15} />
        </button>
      </section>
    </div>
  );
}
