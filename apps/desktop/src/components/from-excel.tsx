import { Icon } from "../icons.tsx";
import type { ProjectRow } from "../lib/ipc.ts";
import { cn } from "../lib/utils.ts";

/** Whether a project's costs are booked in e-conomic and in its Budgetark both: the two need not agree on the day, so a figure
 * out of the sheet says so. */
export const twoSources = (row: ProjectRow): boolean =>
  row.plan !== null && row.costToDate.state === "known" && row.costToDate.source === "economic";

/** The mark of a figure that is the Budgetark's own, where e-conomic has one too. On a phone the icon alone. */
export function FromExcel({ word, className }: { word: string; className?: string }) {
  return (
    <span title={word} className={cn("from-excel inline-flex shrink-0 items-center gap-1 font-normal text-note text-ink-3", className)}>
      <Icon name="sheet" size={13} />
      <span className="@max-[560px]/work:sr-only">{word}</span>
    </span>
  );
}
