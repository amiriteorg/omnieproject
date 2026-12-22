import { type ComponentProps, createContext, type ReactNode, useContext, useEffect, useId, useState } from "react";
import { Hook } from "@/components/shell/mark.tsx";
import { Button } from "@/components/ui/button.tsx";
import { Skeleton } from "@/components/ui/skeleton.tsx";
import { Icon } from "@/icons.tsx";
import { cn } from "@/lib/utils.ts";

// The pieces the list and a project's page are drawn with (milestone 2 of the redesign): a panel on shadcn/ui's Card
// look, its head (a section title, a line saying what it is, its actions at the right), the quiet button every panel
// and page action is, and the line that says something is being read.

/** A panel: Surface, 14px, a hairline, the icon's top-edge light. A `<section>` named by its heading, or another
 * element where the page needs one. */
export function Panel({
  as: Tag = "section",
  className,
  ...props
}: Omit<ComponentProps<"section">, "ref"> & { as?: "section" | "div" | "article" }) {
  return (
    <Tag
      data-slot="card"
      className={cn(
        "min-w-0 rounded-xl border border-border bg-card bg-[image:var(--sheen)] text-card-foreground shadow-[var(--shadow)]",
        className,
      )}
      {...props}
    />
  );
}

/** Key figures: a row of four (two by two where the work area is narrow), each its own panel. It is positioned so that
 * words kept for a screen reader (`sr-only`, absolute) stay inside it: on a phone it is a row to swipe, and a figure
 * far along it would otherwise widen the page. */
export function KpiStrip({ label, className, children }: { label: string; className?: string; children: ReactNode }) {
  return (
    <dl
      aria-label={label}
      className={cn(
        "kpis relative m-0 mb-4 grid grid-cols-4 gap-3 p-0 @max-[900px]/work:grid-cols-2",
        "[&>.kpi]:min-w-0 [&>.kpi]:rounded-xl [&>.kpi]:border [&>.kpi]:border-border [&>.kpi]:bg-card [&>.kpi]:bg-[image:var(--sheen)] [&>.kpi]:px-[18px] [&>.kpi]:pt-4 [&>.kpi]:pb-[17px] [&>.kpi]:shadow-[var(--shadow)]",
        className,
      )}
    >
      {children}
    </dl>
  );
}

/** The word the ⓘ buttons say to a screen reader, in the app's language (app.tsx provides it). */
export const AboutWord = createContext("");

/** What something is, one press away: the ⓘ that shows it, and whether it is shown. */
export function useAbout() {
  const [open, setOpen] = useState(false);
  const id = useId();
  return { open, toggle: () => setOpen((was) => !was), button: `${id}-about`, text: `${id}-text` };
}

/** The ⓘ beside a title: a disclosure for its explanation, named by its word and the title (`of`, the heading's id). The
 * word is its aria-label, not text in it, so the heading's own text, and a header's, stays as it was. */
export function AboutButton({ about, of }: { about: ReturnType<typeof useAbout>; of?: string | undefined }) {
  const word = useContext(AboutWord);
  return (
    <button
      type="button"
      id={about.button}
      aria-expanded={about.open}
      aria-controls={about.text}
      aria-label={word}
      aria-labelledby={of ? `${about.button} ${of}` : undefined}
      onClick={about.toggle}
      className="about inline-grid size-[24px] pointer-coarse:-m-[10px] pointer-coarse:size-[44px] shrink-0 cursor-pointer place-items-center rounded-full border-0 bg-transparent p-0 text-ink-3 hover:bg-hover hover:text-ink aria-expanded:text-ink"
    >
      <Icon name="info" size={15} />
    </button>
  );
}

/** The explanation the ⓘ shows: Ink 3, 13px, as a panel's line under its title was, while open. */
export function AboutText({ about, children, className }: { about: ReturnType<typeof useAbout>; children: ReactNode; className?: string }) {
  return (
    <div id={about.text} hidden={!about.open} className={cn("max-w-[68ch] text-[13px] text-ink-3 [&_p]:m-0", className)}>
      {children}
    </div>
  );
}

/** Where a panel's figures were read: a sheet's icon and "file › sheet", said in full to a screen reader (`said`). */
export function SourceFile({ file, sheet, said }: { file: string; sheet: string; said: string }) {
  return (
    <p className="source-file m-0 flex min-w-0 max-w-full items-center gap-1.5 text-ink-3" title={said}>
      <Icon name="sheet" size={14} />
      <span aria-hidden="true" className="min-w-0 truncate">
        {file} › {sheet}
      </span>
      <span className="sr-only">{said}</span>
    </p>
  );
}

/** Where a panel's records are kept, or that they aren't: a padlock and a few words beside its title. A promise, so it
 * stays in sight while the explanation around it is behind the ⓘ. */
export function Kept({ children }: { children: ReactNode }) {
  return (
    <span className="kept inline-flex shrink-0 items-center gap-1 rounded-full border border-border px-2 py-px font-normal text-[11.5px] text-ink-3 leading-[18px]">
      <Icon name="closed" size={12} />
      {children}
    </span>
  );
}

/** A panel's head: its title (an h2 with the id the panel is named by, stopping below the section bar when led to), a
 * line of live fact under it (`description`), what the panel is behind the ⓘ (`info`), where its records are kept
 * (`kept`), and its actions at the right. */
export function PanelHead({
  id,
  title,
  description,
  info,
  kept,
  actions,
  className,
  children,
}: {
  id?: string;
  title: ReactNode;
  /** A fact that changes with the figures (a date, a count, the next instalment): always shown. */
  description?: ReactNode;
  /** What the panel is and where its figures come from: shown by its ⓘ. */
  info?: ReactNode;
  /** Where its records are kept (a padlock chip beside the title). */
  kept?: ReactNode;
  actions?: ReactNode;
  className?: string;
  children?: ReactNode;
}) {
  const about = useAbout();
  return (
    <header className={cn("flex flex-wrap items-start justify-between gap-x-4 gap-y-2 px-5 pt-4", className)}>
      <div className="grid min-w-0 gap-1">
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
          <h2
            id={id}
            className="m-0 flex scroll-mt-[64px] flex-wrap items-center gap-2 font-semibold text-[15px] text-ink tracking-[-0.005em]"
          >
            {title}
          </h2>
          {info ? <AboutButton about={about} of={id} /> : null}
          {kept ? <Kept>{kept}</Kept> : null}
        </div>
        {description ? <p className="m-0 max-w-[68ch] text-[13px] text-ink-3">{description}</p> : null}
        {info ? (
          <AboutText about={about} className="[&>*+*]:mt-1">
            {info}
          </AboutText>
        ) : null}
      </div>
      {children}
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </header>
  );
}

/** Under a panel's work, set off by a hairline: what its figures are and where they come from, 12.5px. */
export const PANEL_FOOT = "finance-foot grid justify-items-start gap-[4px] border-border border-t px-5 pt-[10px] pb-4 text-[12.5px]";

/** A chart's key: each series' swatch and its name, 12.5px Ink 2. A swatch is drawing only; the words say it. */
export function ChartKey({
  keys,
  as: Tag = "div",
  className,
}: {
  keys: readonly (readonly [swatch: string, label: string])[];
  /** A figure's caption where the key names the chart. */
  as?: "div" | "figcaption";
  className?: string;
}) {
  return (
    <Tag className={cn("flex flex-wrap gap-x-[18px] gap-y-1 text-[12.5px] text-ink-2", className)}>
      {keys.map(([swatch, label]) => (
        <span key={label} className="key inline-flex items-center gap-[7px]">
          <span className={cn("shrink-0 rounded-[3px]", swatch)} aria-hidden="true" />
          {label}
        </span>
      ))}
    </Tag>
  );
}

const READOUT_LINE = "[grid-area:1/1] m-0 flex min-h-[21px] flex-wrap content-start gap-x-4 gap-y-1 text-[13px] tabular-nums";

/** The readout above a month chart: the figures of the month shown (`months[shown]`). Every other month's readout is
 * laid unseen in the same place, so the readout is as tall as its tallest month, and the chart under it doesn't move as
 * the month changes, also where the lines wrap on a phone. Moved, the chart would slide under a resting mouse, and the
 * browser would take the month back from the keys (the audit of 2026-12-20, Charts 7). */
export function Readout({
  months,
  shown,
  className = "mb-[10px]",
}: {
  months: readonly ReactNode[];
  shown: number | null;
  className?: string;
}) {
  return (
    <div className={cn("readout-box mt-[10px] grid", className)} aria-hidden="true">
      <p className={cn("readout", READOUT_LINE)}>{shown === null ? null : months[shown]}</p>
      {months.map((m, i) =>
        i === shown ? null : (
          // biome-ignore lint/suspicious/noArrayIndexKey: one readout per month, in the months' order
          <p key={i} className={cn("readout-size invisible", READOUT_LINE)}>
            {m}
          </p>
        ),
      )}
    </div>
  );
}

/** The quiet button: outline on Surface 2, ink, as Kilder's and Indstillinger's are, with the outline variant's glass
 * finish (index.css's .pill). */
export const QUIET =
  "border-input bg-surface-2 text-ink hover:bg-hover hover:text-ink dark:border-input dark:bg-surface-2 dark:hover:bg-hover aria-disabled:opacity-45 aria-disabled:hover:bg-surface-2 dark:aria-disabled:hover:bg-surface-2";

/** A quiet button that is a toggle: pressed, it takes the selection's glass blue, a tint of it ringed in it, which stands
 * 3:1 or more from its fill in both themes; under forced colours, where fills and rings vanish, outlined inside its
 * border instead. */
export const PRESSED =
  "aria-pressed:bg-[color-mix(in_srgb,var(--surface)_84%,var(--accent))] aria-pressed:text-ink aria-pressed:shadow-[inset_0_0_0_1px_var(--accent)] dark:aria-pressed:bg-[color-mix(in_srgb,var(--surface)_84%,var(--accent))] forced-colors:aria-pressed:not-focus-visible:-outline-offset-3 forced-colors:aria-pressed:not-focus-visible:outline-2 forced-colors:aria-pressed:not-focus-visible:outline-[CanvasText] forced-colors:aria-pressed:not-focus-visible:outline-solid";

export function QuietButton({ className, size = "sm", ...props }: ComponentProps<typeof Button>) {
  return <Button type="button" variant="outline" size={size} className={cn(QUIET, className)} {...props} />;
}

/** What is being read, said in words with the hook turning beside it (still under reduced motion). */
export function Reading({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <p role="status" className={cn("m-0 flex items-center gap-2 text-[13px] text-ink-3", className)}>
      <Hook className="size-4 motion-safe:animate-spin" />
      {children}
    </p>
  );
}

/** True once `ms` have passed: a read that is over by then shows no loading state at all, so a quick one doesn't flash. */
export function useLate(ms: number): boolean {
  const [late, setLate] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setLate(true), ms);
    return () => clearTimeout(timer);
  }, [ms]);
  return late;
}

/** A panel whose content is still being read: what is being read, then its lines' places, still. */
export function PanelLoading({ reading, lines = 2, className }: { reading: string; lines?: number; className?: string }) {
  return (
    <Panel as="div" aria-busy="true" className={cn("panel-loading grid gap-3 px-5 pt-4 pb-[18px]", className)}>
      <Skeleton className="h-4 w-36" />
      <Reading>{reading}</Reading>
      {Array.from({ length: lines }, (_, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: placeholders with nothing but their place
        <div key={i} className="flex items-center justify-between gap-6">
          <Skeleton className="h-3.5 w-[min(240px,55%)]" />
          <Skeleton className="h-3.5 w-28" />
        </div>
      ))}
    </Panel>
  );
}
