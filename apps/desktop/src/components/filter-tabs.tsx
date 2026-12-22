import { useCallback, useEffect, useRef, useState } from "react";
import { CHIP } from "@/components/page.tsx";
import { Button } from "@/components/ui/button.tsx";
import { Icon, type IconName } from "@/icons.tsx";
import { followLens } from "@/lib/lens.ts";
import { cn } from "@/lib/utils.ts";

// A list's filter tabs, each with its count, the chosen one under the row's glass lens: Projekter's, and Tillæg's. The
// first tab (all of them) is always there; another only while something is in it.

/** One tab: its key, its words, a title saying more where it needs one, and its icon in its tone. */
export interface FilterTab<K extends string> {
  readonly key: K;
  readonly label: string;
  readonly title?: string | undefined;
  readonly icon?: IconName | undefined;
  readonly tone?: string | undefined;
}

// Whether a row has more to its right than it shows: then, and only then, it fades at its edge; scrolled to the
// end, its last tab shows whole.
const overflows = (row: HTMLElement) => row.scrollWidth - row.scrollLeft - row.clientWidth > 1;

export function FilterTabs<K extends string>({
  label,
  tabs,
  counts,
  chosen,
  choose,
  back = false,
}: {
  label: string;
  tabs: readonly FilterTab<K>[];
  counts: Readonly<Record<K, number>>;
  chosen: K;
  choose: (key: K) => void;
  /** Whether Escape on a tab chooses the first (all of them) and moves the focus to it. */
  back?: boolean;
}) {
  // The tab row fades at its right edge only when there is more of it to scroll to: a fade over a row that fits
  // would half-hide its last tab's count for nothing (the review of #48).
  const [tabsOverflow, setTabsOverflow] = useState(false);
  const tabsEl = useRef<HTMLFieldSetElement | null>(null);
  // Watched while the row is on screen, for its size and its scrolling.
  const tabsRow = useCallback((row: HTMLFieldSetElement | null) => {
    tabsEl.current = row;
    if (!row) return;
    const measure = () => setTabsOverflow(overflows(row));
    row.addEventListener("scroll", measure, { passive: true });
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    observer?.observe(row);
    // And the chosen tab's glass lens, sliding from tab to tab.
    const lens = followLens(row);
    return () => {
      row.removeEventListener("scroll", measure);
      observer?.disconnect();
      lens();
    };
  }, []);
  // And after every render, as tabs come and go with their counts and change with the language.
  useEffect(() => {
    if (tabsEl.current) setTabsOverflow(overflows(tabsEl.current));
  });
  const all = tabs[0]?.key;
  return (
    <fieldset
      ref={tabsRow}
      className={cn(
        // One row that never wraps: where it doesn't fit, it scrolls, and fades at its right edge while there is
        // more of it to see. Room above and below for a tab's focus ring, which the scrolling would clip. A tab
        // the keyboard reaches is brought clear of the fade (its scroll padding). Where the work area is narrow
        // the tabs draw closer, so five fit a 900px window (the QA run of 2026-12-09 found one cut mid-word), and all six
        // fit from 1000px up (the QA run of 2026-12-18 found Til underskrift cut at 1024px).
        "tabs lens [--lens-r:999px] m-0 flex min-w-0 flex-1 flex-nowrap items-center gap-1 self-stretch overflow-x-auto scroll-pr-8 scroll-pl-1 border-0 p-0.5 [scrollbar-width:none] @max-[920px]/work:gap-0.5",
        tabsOverflow &&
          "overflowing [-webkit-mask-image:linear-gradient(to_right,currentColor_calc(100%-28px),transparent)] [mask-image:linear-gradient(to_right,currentColor_calc(100%-28px),transparent)]",
      )}
      aria-label={label}
    >
      {tabs
        .filter(({ key }) => key === all || counts[key] > 0)
        .map(({ key, label, title, icon, tone }) => (
          <Button
            key={key}
            type="button"
            variant="ghost"
            size="sm"
            className={cn(
              "tab h-7 shrink-0 gap-1.5 rounded-full px-2.5 font-normal text-body text-ink-3 transition-colors has-[>svg]:px-2.5",
              "@max-[920px]/work:gap-1 @max-[920px]/work:px-1.5 @max-[920px]/work:text-note @max-[920px]/work:has-[>svg]:px-1.5",
              "hover:bg-hover hover:text-ink dark:hover:bg-hover",
              // Chosen, in ink and 500 under the row's glass lens (index.css's .lens), which draws its fill and ring.
              "aria-pressed:font-medium aria-pressed:text-ink aria-pressed:hover:bg-transparent dark:aria-pressed:hover:bg-transparent",
              // Under forced colours the fill and ring vanish: the chosen tab is outlined instead (inside it, as
              // the strip scrolls), and its focus ring still shows over that.
              "forced-colors:aria-pressed:not-focus-visible:-outline-offset-2 forced-colors:aria-pressed:not-focus-visible:outline-1 forced-colors:aria-pressed:not-focus-visible:outline-[CanvasText] forced-colors:aria-pressed:not-focus-visible:outline-solid",
              // The strip scrolls, which would cut a ring drawn outside a tab: its focus ring is drawn inside it.
              "focus-visible:-outline-offset-3 focus-visible:outline-2 focus-visible:outline-[var(--accent)] focus-visible:outline-solid focus-visible:ring-0",
            )}
            aria-pressed={chosen === key}
            title={title}
            onClick={() => choose(key)}
            onKeyDown={(e) => {
              if (!back || e.key !== "Escape" || e.nativeEvent.isComposing || all === undefined || chosen === all) return;
              // Handled: a panel listening for Escape (Spørg AI) leaves it be.
              e.preventDefault();
              choose(all);
              e.currentTarget.parentElement?.querySelector<HTMLElement>(".tab")?.focus();
            }}
            // Reached by the keyboard, a tab cut off by the strip's edge scrolls into view (a scrolling
            // fieldset doesn't do it by itself); ignored on pointer focus so clicking never shifts the target.
            onFocus={(e) => {
              if (e.currentTarget.matches(":focus-visible")) e.currentTarget.scrollIntoView({ block: "nearest", inline: "nearest" });
            }}
          >
            {icon ? <Icon name={icon} size={15} className={cn("tab-icon size-[15px]", `tab-${key}`, tone)} /> : null}
            {label}
            <span className={cn(CHIP, "@max-[920px]/work:min-w-5 @max-[920px]/work:px-1")}>{counts[key]}</span>
          </Button>
        ))}
    </fieldset>
  );
}
