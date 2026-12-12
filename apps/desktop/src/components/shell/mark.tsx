import { cn } from "@/lib/utils.ts";

// The Omnie mark is the standalone glass octopus: the owner's frosted-glass render cut from its white ground with an
// alpha matte (public/omnie.webp, 384px, transparent outside the octopus; see icons/source/README.md), on no tile, no
// background and no ring (the owner, 2026-12-10). The app icon keeps its white tile, in the Dock. In light glass the
// pale glass would melt into the frosted sidebar, so it takes a 1px cool-dark contour (its silhouette, arms apart) and a
// soft lift under it; night glass needs neither. Plus the end of one of its
// arms, the squared hook, as the shell's one motif: where you are in the sidebar, what is being read, and what is
// empty. Both are decoration beside words, so hidden from screen readers.

export function Mark({ className }: { className?: string }) {
  return (
    <img
      src="/omnie.webp"
      alt=""
      aria-hidden="true"
      width={384}
      height={384}
      draggable={false}
      decoding="async"
      data-omnie-mark=""
      className={cn(
        "shrink-0 select-none object-contain [filter:drop-shadow(0_0_1px_rgba(40,58,80,0.9))_drop-shadow(0_1px_1.5px_rgba(23,32,43,0.3))] dark:[filter:none]",
        className,
      )}
    />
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
