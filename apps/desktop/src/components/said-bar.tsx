import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils.ts";

/** How long what was done is said, with its way back; longer while the pointer or the keyboard is on it. */
const SAID_FOR = 12_000;

/** What was just done, with its Fortryd, over the foot of the page: nothing on the page moves when it comes or goes. The line
 * itself is always there, so a screen reader hears it change. It stands at the end of the page's body. */
export function SaidBar({
  of,
  says,
  undo,
  className,
}: {
  /** What it is said of: the same words said of something new are said again. */
  of: object | null;
  says: string | null;
  undo?: { readonly label: string; readonly title?: string; readonly run: () => void; readonly disabled?: boolean } | null;
  className?: string;
}) {
  const at = useRef<HTMLDivElement>(null);
  const [past, setPast] = useState<object | null>(null);
  const seen = says !== null && of !== null && of !== past;
  useEffect(() => {
    if (!seen) return;
    let timer = 0;
    const wait = () => {
      timer = window.setTimeout(() => {
        const e = at.current;
        if (e?.matches(":hover") || e?.contains(document.activeElement)) wait();
        else setPast(of);
      }, SAID_FOR);
    };
    wait();
    return () => window.clearTimeout(timer);
  }, [seen, of]);
  return (
    <div className="pointer-events-none sticky bottom-[60px] z-30 h-0 max-[900px]:bottom-[calc(64px+env(safe-area-inset-bottom))]">
      <div
        ref={at}
        role="status"
        className={cn(
          "absolute top-2 left-1/2 flex w-max max-w-full -translate-x-1/2 items-center gap-1 rounded-full text-body",
          seen &&
            "pointer-events-auto bg-ink py-1 pr-1 pl-4 text-surface shadow-[var(--shadow)] motion-safe:animate-[enter_160ms_ease-out] forced-colors:border",
          className,
        )}
      >
        {seen ? (
          <>
            <span className="line-clamp-2 min-w-0 py-1.5">{says}</span>
            {undo ? (
              <button
                type="button"
                className="h-8 flex-none cursor-pointer rounded-full border-0 bg-transparent px-3 font-medium text-body text-surface hover:bg-surface/15 focus-visible:outline-2 focus-visible:outline-surface focus-visible:-outline-offset-2 disabled:opacity-40 pointer-coarse:h-11"
                title={undo.title}
                disabled={undo.disabled}
                onClick={undo.run}
              >
                {undo.label}
              </button>
            ) : (
              <span className="w-3 flex-none" />
            )}
          </>
        ) : null}
      </div>
    </div>
  );
}
