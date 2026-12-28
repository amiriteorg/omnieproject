import { type ComponentProps, createContext, type ReactNode, useContext, useEffect, useId, useState } from "react";
import { FoldSays, FoldTitle, foldProps, useFold } from "@/components/fold.tsx";
import { Ring } from "@/components/shell/mark.tsx";
import { Button } from "@/components/ui/button.tsx";
import { Skeleton } from "@/components/ui/skeleton.tsx";
import { Icon } from "@/icons.tsx";
import { cn } from "@/lib/utils.ts";

// The pieces the list and a project's page are drawn with (milestone 2 of the redesign): a panel on shadcn/ui's Card
// look, its head (a section title, a line saying what it is, its actions at the right), the quiet button every panel
// and page action is, and the line that says something is being read.

/** A section of a page: its heading and its work on a white tile (index.css's .panel; the owner's choice of 2026-12-23). Its
 * insides are inset 20px, and a row's hover reaches the tile's edges. A `<section>` named by its heading, or another element. On a page
 * whose sections fold (components/fold.tsx), one named by a heading that folds is a row until it is opened. */
export function Panel({
  as: Tag = "section",
  className,
  ...props
}: Omit<ComponentProps<"section">, "ref"> & { as?: "section" | "div" | "article" }) {
  const id = props["aria-labelledby"];
  const fold = useFold(id);
  return <Tag data-slot="card" {...foldProps(id, fold)} className={cn("panel min-w-0 text-card-foreground", className)} {...props} />;
}

/** Key figures: a row of four (two by two where the work area is narrow), each a word and its amount, with room between them and no box. It is positioned so that
 * words kept for a screen reader (`sr-only`, absolute) stay inside it: on a phone it is a row to swipe, and a figure
 * far along it would otherwise widen the page. */
export function KpiStrip({ label, className, children }: { label: string; className?: string; children: ReactNode }) {
  return (
    <dl
      aria-label={label}
      className={cn(
        "kpis relative m-0 mb-7 grid grid-cols-4 gap-x-8 gap-y-6 p-0 @max-[900px]/work:grid-cols-2",
        "[&>.kpi]:min-w-0 [&>.kpi]:p-0",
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
    <div id={about.text} hidden={!about.open} className={cn("max-w-[68ch] text-body text-ink-3 [&_p]:m-0", className)}>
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

/** Where a panel's records are kept, or that they aren't: a padlock and a few words beside its title; where the office has
 * them together (`shared`), people rather than a lock. A promise, so it stays in sight while the explanation around it is
 * behind the ⓘ. */
export function Kept({ children, shared = false }: { children: ReactNode; shared?: boolean }) {
  return (
    <span className="kept inline-flex shrink-0 items-center gap-1 rounded-full border border-border px-2 py-px font-normal text-note text-ink-3 leading-[18px]">
      <Icon name={shared ? "crew" : "closed"} size={12} />
      {/* On a phone the icon says it, and a screen reader is told in full: a page's buttons need the line. */}
      <span className="max-[600px]:sr-only">{children}</span>
    </span>
  );
}

/** A panel's head: its title (an h2 with the id the panel is named by, stopping below the section bar when led to), a
 * line of live fact under it (`description`), what the panel is behind the ⓘ (`info`), where its records are kept
 * (`kept`), and its actions at the right. Folded, it is the title and `says` (else the live fact). */
export function PanelHead({
  id,
  title,
  description,
  info,
  kept,
  shared = false,
  actions,
  says,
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
  /** Kept by the office together, not on this computer. */
  shared?: boolean;
  actions?: ReactNode;
  /** The one figure the panel is about, said on its row while it is folded. */
  says?: ReactNode;
  className?: string;
  children?: ReactNode;
}) {
  const about = useAbout();
  const fold = useFold(id);
  return (
    // On a touch screen its buttons are 44 px: its name's line is as tall, so they stand on one line, and where they don't fit
    // beside it they have a line of their own. Never a negative margin: wrapped, it laid them over the figures under them.
    <header
      data-fold-head=""
      className={cn(
        "group/head flex flex-wrap items-start justify-between gap-x-4 gap-y-2 px-5 pt-4 pointer-coarse:has-[.fold-rest_[data-slot=button]]:pt-1.5",
        className,
      )}
    >
      <div className="grid min-w-0 gap-1 pointer-coarse:group-has-[.fold-rest_[data-slot=button]]/head:gap-0">
        <div className="flex min-w-0 flex-wrap items-center gap-1.5 pointer-coarse:group-has-[.fold-rest_[data-slot=button]]/head:min-h-11">
          <h2
            id={id}
            className="m-0 flex scroll-mt-[64px] flex-wrap items-center gap-2 font-semibold text-title text-ink tracking-[-0.01em]"
          >
            <FoldTitle fold={fold}>{title}</FoldTitle>
          </h2>
          {info && fold?.open !== false ? <AboutButton about={about} of={id} /> : null}
          {kept && fold?.open !== false ? <Kept shared={shared}>{kept}</Kept> : null}
        </div>
        {description && fold?.open !== false ? <p className="m-0 max-w-[68ch] text-body text-ink-3">{description}</p> : null}
        {info && fold?.open !== false ? (
          <AboutText about={about} className="[&>*+*]:mt-1">
            {info}
          </AboutText>
        ) : null}
      </div>
      <FoldSays fold={fold}>{says ?? description}</FoldSays>
      {children}
      {actions ? <div className="fold-rest flex flex-wrap items-center gap-2">{actions}</div> : null}
    </header>
  );
}

/** Under a panel's work, set off by a hairline: what its figures are and where they come from, 12.5px. */
export const PANEL_FOOT = "finance-foot grid justify-items-start gap-[4px] border-border border-t px-5 pt-[10px] pb-4 text-note";

/** A chart's key: each series' swatch and its name, 12.5px Ink 2. A swatch is drawing only; the words say it. */
export function ChartKey({
  keys,
  as: Tag = "div",
  className,
}: {
  /** `on`: classes for the pair, where it isn't always drawn. */
  keys: readonly (readonly [swatch: string, label: string, on?: string])[];
  /** A figure's caption where the key names the chart. */
  as?: "div" | "figcaption";
  className?: string;
}) {
  return (
    <Tag className={cn("flex flex-wrap gap-x-[18px] gap-y-1 text-note text-ink-2", className)}>
      {keys.map(([swatch, label, on]) => (
        <span key={label} className={cn("key inline-flex items-center gap-[7px]", on)}>
          <span className={cn("shrink-0 rounded-[3px]", swatch)} aria-hidden="true" />
          {label}
        </span>
      ))}
    </Tag>
  );
}

const READOUT_LINE = "[grid-area:1/1] m-0 flex min-h-[21px] flex-wrap content-start gap-x-4 gap-y-1 text-body tabular-nums";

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

/** The quiet button: its words alone, in Ink 2, a tint under them when pointed at. A page has one button that isn't quiet. */
export const QUIET =
  "border-transparent bg-transparent bg-none text-ink-2 shadow-none hover:bg-hover hover:text-ink dark:border-transparent dark:bg-transparent dark:hover:bg-hover aria-disabled:opacity-45 aria-disabled:hover:bg-transparent dark:aria-disabled:hover:bg-transparent [&_svg]:text-ink-3";

/** A quiet button that is a toggle: pressed, it takes the selection's glass blue, a tint of it ringed in it, which stands
 * 3:1 or more from its fill in both themes; under forced colours, where fills and rings vanish, outlined inside its
 * border instead. */
export const PRESSED =
  "aria-pressed:bg-[color-mix(in_srgb,var(--surface)_84%,var(--accent))] aria-pressed:text-ink aria-pressed:shadow-[inset_0_0_0_1px_var(--accent)] dark:aria-pressed:bg-[color-mix(in_srgb,var(--surface)_84%,var(--accent))] forced-colors:aria-pressed:not-focus-visible:-outline-offset-3 forced-colors:aria-pressed:not-focus-visible:outline-2 forced-colors:aria-pressed:not-focus-visible:outline-[CanvasText] forced-colors:aria-pressed:not-focus-visible:outline-solid";

/** On, under forced colours, where a wash of colour is gone: an outline says it. */
export const ON =
  "forced-colors:not-focus-visible:-outline-offset-2 forced-colors:not-focus-visible:outline-1 forced-colors:not-focus-visible:outline-[CanvasText] forced-colors:not-focus-visible:outline-solid";

export function QuietButton({ className, size = "sm", ...props }: ComponentProps<typeof Button>) {
  return <Button type="button" variant="outline" size={size} className={cn(QUIET, className)} {...props} />;
}

/** What is being read, said in words with the hook turning beside it (still under reduced motion). */
export function Reading({ children, className }: { children: ReactNode; className?: string }) {
  return (
    // Not seen for the first moment: most reads are over by then, and a word that flashes past is only noise.
    <p role="status" className={cn("animate-late m-0 flex items-center gap-2 text-body text-ink-3", className)}>
      <Ring className="size-4 motion-safe:animate-spin" />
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
