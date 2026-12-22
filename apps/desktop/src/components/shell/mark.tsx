import { MARK } from "@/lib/mark.ts";
import { cn } from "@/lib/utils.ts";

// The Omnie mark: the octopus in one flat colour, the text's own, so it is black on light and white on dark (the owner,
// 2026-12-22: "a sleek monochrome version of the logo instead of glass"). Its outline is that of the owner's glass render,
// traced, with the eyes cut out (src-tauri/icons/source/README.md); public/omnie.svg is the same, for the browser's tab. On
// no tile here; the app's icon has one. Plus the end of one of its arms, the squared hook, as the shell's one motif: what is
// being read, and what is empty. Both are decoration beside words, so hidden from screen readers.

export function Mark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 64 64" aria-hidden="true" focusable="false" data-omnie-mark="" className={cn("shrink-0 text-ink", className)}>
      <path fill="currentColor" fillRule="evenodd" d={MARK} />
    </svg>
  );
}

/** The end of an arm, as the icon draws it: down, a rounded corner, along, and a short squared turn up. One stroke on
 * the icons' 24-unit grid. `weight` is the stroke on that grid: heavier where it is drawn small, so it still reads. */
export function Hook({ className, weight = 1.9 }: { className?: string; weight?: number }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" focusable="false" className={cn("icon size-4 shrink-0", className)}>
      <path
        d="M5 4.5v9a5 5 0 0 0 5 5h7.5a1.5 1.5 0 0 0 1.5-1.5v-3.5"
        stroke="currentColor"
        strokeWidth={weight}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
