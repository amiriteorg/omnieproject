import type { ComponentProps, ReactNode } from "react";
import { Button } from "@/components/ui/button.tsx";
import { followLens } from "@/lib/lens.ts";
import { cn } from "@/lib/utils.ts";

/** Two or three choices side by side, the chosen one pressed under the glass lens that slides between them: the
 * language and the theme in the sidebar, a chart's month or to-date view. */
export function Segmented({ label, children }: { label: string; children: ReactNode }) {
  return (
    <fieldset
      ref={followLens}
      aria-label={label}
      className="lens inline-flex rounded-[9px] border border-border bg-surface p-0.5 [--lens-r:7px]"
    >
      {children}
    </fieldset>
  );
}

export function Segment({ pressed, children, ...rest }: { pressed: boolean; children: ReactNode } & ComponentProps<typeof Button>) {
  return (
    <Button
      {...rest}
      type="button"
      variant="ghost"
      size="sm"
      aria-pressed={pressed}
      className={cn(
        // Pressed, it is in ink under the row's lens (index.css's .lens), which draws its glass.
        "h-6 min-w-7 rounded-[7px] px-2 has-[>svg]:px-2 font-medium text-ink-3 text-xs hover:bg-transparent hover:text-ink aria-pressed:text-ink dark:hover:bg-transparent",
        "forced-colors:aria-pressed:not-focus-visible:-outline-offset-1 forced-colors:aria-pressed:not-focus-visible:outline-1 forced-colors:aria-pressed:not-focus-visible:outline-[CanvasText] forced-colors:aria-pressed:not-focus-visible:outline-solid",
      )}
    >
      {children}
    </Button>
  );
}
