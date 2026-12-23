import type { DesktopUi } from "@omnie/localization";
import { Icon } from "@/icons.tsx";
import { cn } from "@/lib/utils.ts";

export interface DoneSays {
  /** What was done last; `before`: it can be taken back. */
  readonly done: { readonly text: string; readonly alert?: boolean; readonly before?: unknown } | null;
  readonly undo: () => void;
  readonly dismiss: () => void;
}

/** What was done last, and its way back: over the foot of the page, so nothing moves, until the next thing is done. */
export function DoneBar({ t, hand, className }: { t: DesktopUi; hand: DoneSays; className?: string }) {
  const { done } = hand;
  return (
    <div className={cn("pointer-events-none sticky bottom-4 z-20 h-0", className)}>
      <div role={done?.alert ? "alert" : "status"} className="absolute bottom-0 left-1/2 w-max max-w-full -translate-x-1/2">
        {done ? (
          <p className="quote-done pointer-events-auto m-0 flex items-center gap-3 rounded-lg bg-ink py-2 pr-2 pl-4 text-body text-surface shadow-[var(--shadow)] forced-colors:border">
            <span className="min-w-0">{done.text}</span>
            {done.before ? (
              <button
                type="button"
                className="cursor-pointer rounded-md border-0 bg-transparent px-2 py-1 font-semibold text-surface underline underline-offset-[3px] pointer-coarse:py-2.5"
                onClick={hand.undo}
              >
                {t.quotes.undo}
              </button>
            ) : null}
            <button
              type="button"
              aria-label={t.quotes.act.dismiss}
              className="grid size-7 cursor-pointer place-items-center rounded-md border-0 bg-transparent text-surface pointer-coarse:size-10"
              onClick={hand.dismiss}
            >
              <Icon name="close" size={14} />
            </button>
          </p>
        ) : null}
      </div>
    </div>
  );
}
