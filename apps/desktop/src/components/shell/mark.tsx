import { useId } from "react";
import { MARK, MARK_EYE, MARK_FOLDS, MARK_JOINS } from "@/lib/mark.ts";
import { cn } from "@/lib/utils.ts";

// The Omnie mark: the owner's octopus in one flat colour, the text's own, so it is black on light and white on dark (the
// owner, 2026-12-22: "a sleek monochrome version of the logo instead of glass"), its arms, folds and eyes cut out of it in
// lines (lib/mark.ts). On no tile here; the app's icon has one. Plus the end of one of its arms, the squared hook, as the
// shell's one motif: what is being read, and what is empty. Both are decoration beside words, so hidden from screen readers.

/** `fine`: drawn at 40px or more, with every fold; smaller, only where the arms leave the body, in a heavier line. */
export function Mark({ className, fine = false }: { className?: string; fine?: boolean }) {
  const cut = useId();
  const { cx, cy, rx, ry, turn } = MARK_EYE;
  return (
    <svg viewBox="0 0 64 64" aria-hidden="true" focusable="false" data-omnie-mark="" className={cn("shrink-0 text-ink", className)}>
      <mask id={cut}>
        <rect width="64" height="64" fill="#fff" />
        <path
          d={fine ? MARK_FOLDS + MARK_JOINS : MARK_JOINS}
          fill="none"
          stroke="#000"
          strokeWidth={fine ? 0.75 : 1.5}
          strokeLinecap="round"
        />
        <ellipse cx={cx} cy={cy} rx={rx} ry={ry} transform={`rotate(${turn} ${cx} ${cy})`} />
        <ellipse cx={66 - cx} cy={cy} rx={rx} ry={ry} transform={`rotate(${-turn} ${66 - cx} ${cy})`} />
      </mask>
      <path fill="currentColor" d={MARK} mask={`url(#${cut})`} />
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
