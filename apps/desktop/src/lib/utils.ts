import { type ClassValue, clsx } from "clsx";
import { extendTailwindMerge } from "tailwind-merge";

/** The app's six text sizes (index.css), so a class naming one is known for a size and not taken for a colour. */
const twMerge = extendTailwindMerge({
  extend: { theme: { text: ["note", "body", "title", "lead", "figure", "answer"] } },
});

/** Class names joined, later Tailwind utilities overriding earlier ones (shadcn/ui's `cn`). */
export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}
