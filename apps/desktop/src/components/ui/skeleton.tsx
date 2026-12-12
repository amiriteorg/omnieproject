import type * as React from "react";
import { cn } from "@/lib/utils.ts";

// shadcn/ui's Skeleton, kept still: the app has no entrance motion and no shimmer (DESIGN.md, Motion). What is being
// read says so in words beside it, with the hook turning; the skeleton only holds the place, so nothing jumps when the
// figures arrive.
function Skeleton({ className, ...props }: React.ComponentProps<"div">) {
  return <div data-slot="skeleton" aria-hidden="true" className={cn("rounded-md bg-surface-2", className)} {...props} />;
}

export { Skeleton };
