import { MARK } from "@/lib/mark.ts";
import { cn } from "@/lib/utils.ts";

// The Omnie mark: the owner's drawing in one flat colour, the text's own, so it is black on light and white on dark, on no tile
// here; the app's icon has one. It stands alone: the word Omnie is never set beside it (the owner, 2026-12-22). Decoration,
// so hidden from screen readers; what it stands beside says what it is.
export function Mark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 60 60" aria-hidden="true" focusable="false" data-omnie-mark="" className={cn("shrink-0 text-ink", className)}>
      <path fill="currentColor" fillRule="evenodd" d={MARK} />
    </svg>
  );
}

/** An open ring, on the icons' 24-unit grid: it turns while something is read or awaited; still, it is what isn't there yet. */
export function Ring({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" focusable="false" className={cn("icon size-4 shrink-0", className)}>
      <path d="M12 4a8 8 0 1 1-8 8" stroke="currentColor" strokeWidth={2} strokeLinecap="round" />
    </svg>
  );
}
