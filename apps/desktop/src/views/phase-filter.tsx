import type { DesktopUi, Lang } from "@omnie/localization";
import { useId } from "react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../components/ui/select.tsx";
import { isPhase, PHASES, type PhaseFilter, phaseName } from "../lib/phases.ts";

// The list's filter by phase. It is lazy loaded (views/projects.tsx) with the select it draws, which the first screen
// does not otherwise need.

/** The list's filter by phase: every phase, none set, or one, each with how many projects it holds. */
export function PhaseFilterSelect({
  t,
  lang,
  value,
  counts,
  onChange,
}: {
  t: DesktopUi;
  lang: Lang;
  value: PhaseFilter;
  counts: Readonly<Record<PhaseFilter, number>>;
  onChange: (f: PhaseFilter) => void;
}) {
  const id = useId();
  const label = (f: PhaseFilter) => (f === "all" ? t.phases.filterAll : f === "none" ? t.phases.none : phaseName(lang, f));
  return (
    // A line of its own under the tabs, so the tabs keep the whole row (all six fit a 1280px window, five a 900px one).
    <div className="phase-filter flex items-center gap-2 px-2 pt-0.5 pb-1">
      <label htmlFor={id} className="text-note text-ink-3 @min-[1080px]/work:sr-only">
        {t.phases.filter}
      </label>
      <Select value={value} onValueChange={(v) => onChange(v === "all" || v === "none" || isPhase(v) ? v : "all")}>
        <SelectTrigger
          id={id}
          size="sm"
          className="phase-filter-trigger h-8 rounded-full border-line bg-surface pl-3 text-body text-ink-2 dark:bg-surface pointer-coarse:h-11"
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {(["all", "none", ...PHASES] as const).map((f) => (
            <SelectItem key={f} value={f}>
              {label(f)}
              <span className="ml-auto pl-3 text-ink-3 tabular-nums">{counts[f]}</span>
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}
