import { type DesktopUi, fill, formatMonth, formatPercent, type Lang, LOCALES } from "@omnie/localization";
import { type CSSProperties, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { Loaded } from "../app.tsx";
import { AddFiles, EmptyPlace } from "../components/empty-place.tsx";
import { FreshButton } from "../components/fresh.tsx";
import { Answer, CHIP, EMPTY, PAGE_BODY, PageHead } from "../components/page.tsx";
import { ChartKey, PANEL_FOOT, Panel, PRESSED, QuietButton } from "../components/panel.tsx";
import { ExportButton, Meter, STATUS_ICON, STATUS_TONE, usedPercent } from "../components.tsx";
import { Icon } from "../icons.tsx";
import { usePhone } from "../lib/compact.ts";
import { timelineReport } from "../lib/export.ts";
import { currentMonth, recorded } from "../lib/finances.ts";
import type { ProjectRow } from "../lib/ipc.ts";
import { currentPhase, localToday, type Phase, phaseName } from "../lib/phases.ts";
import { onSpan, type PortfolioMonths, portfolioMonths, untilNow } from "../lib/portfolio-months.ts";
import { projectColours } from "../lib/project-colours.ts";
import { recall, remember } from "../lib/remember.ts";
import {
  LABEL_ROOM,
  monthAt,
  monthIndex,
  monthLabels,
  spaced,
  type Timeline,
  type TimelineRow,
  timelineOf,
  underWay,
} from "../lib/timeline.ts";
import { cn } from "../lib/utils.ts";
import type { WorkDone } from "../lib/work-done.ts";
import { MonthsPanel } from "./finances.tsx";
import { exportPhaseOf, type Phasing } from "./phase.tsx";

// Tidslinje: every project over the months its Budgetark has columns for, earliest start first, the months
// that record figures filled in, and a line at this month. A row opens its project. Read from the sheets only.

/** The work done, on the bar of the budget spent, and in the key. */
const DONE_MARK = "h-[12px] w-[2px] rounded-full bg-ink forced-colors:bg-[CanvasText]";

const UNDER_WAY_KEY = "omnie.underWayOnly";

function rowLabel(t: DesktopUi, lang: Lang, row: TimelineRow, phase: Phase | null, done: WorkDone | undefined): string {
  const p = row.row;
  const named = p.name ? `${p.number} ${p.name}` : p.number;
  // The phase straight after the project, as it is seen (under the name), so the words seen begin the row's name
  // (WCAG 2.5.3, label in name).
  const used = usedPercent(p.costToDate, p.costBudget);
  const project = [
    named,
    phase ? phaseName(lang, phase) : null,
    used === null ? null : fill(t.kpi.used, { percent: formatPercent(lang, String(used), 0) }),
    used === null || !done ? null : `${formatPercent(lang, done.percent, 0)} ${t.tiles.ofDone}`,
  ]
    .filter((part) => part !== null)
    .join(" ");
  const months =
    row.from === row.to
      ? fill(t.timeline.rowLabelMonth, { project, from: formatMonth(lang, monthAt(row.from)), recorded: row.recorded.size })
      : fill(t.timeline.rowLabel, {
          project,
          from: formatMonth(lang, monthAt(row.from)),
          to: formatMonth(lang, monthAt(row.to)),
          recorded: row.recorded.size,
          months: row.columns,
        });
  const more = row.moreMonths === 1 ? t.timeline.moreMonthsOne : fill(t.timeline.moreMonths, { count: row.moreMonths });
  return [
    months,
    row.lastRecorded === null
      ? t.timeline.nothingYet
      : fill(t.timeline.lastRecorded, { month: formatMonth(lang, monthAt(row.lastRecorded)) }),
    row.moreMonths > 0 ? more : null,
    t.status[p.status],
  ]
    .filter((part) => part !== null)
    .join(", ");
}

function Row({
  t,
  lang,
  row,
  from,
  count,
  phase,
  colour,
  done,
  open,
}: {
  t: DesktopUi;
  lang: Lang;
  row: TimelineRow;
  from: number;
  count: number;
  /** The project's phase now (DESK-076), or null: none set, or the phases not read. */
  phase: Phase | null;
  /** Its colour (1 to 8), the same as on Bemanding. */
  colour: number | undefined;
  /** How far the work is, as its Stade says, where there is one. */
  done: WorkDone | undefined;
  open: (key: string) => void;
}) {
  const p = row.row;
  const label = rowLabel(t, lang, row, phase, done);
  // How far along it is, beside when it runs: the share of the cost budget spent, over it in red.
  const used = usedPercent(p.costToDate, p.costBudget);
  return (
    <li>
      {/* A full-width row, 42px, a hairline under it; its focus ring is drawn inside it, and inside the pinned name
          cell, which would otherwise cover it (an outline with forced colours, where shadows vanish). */}
      <button
        type="button"
        className={cn(
          "tl-row group/row min-h-[42px] w-full @max-[480px]/work:pb-3 cursor-pointer items-center gap-0 rounded-none border-0 border-border border-b bg-transparent p-0 text-left font-normal text-inherit",
          "hover:bg-[color-mix(in_srgb,var(--ink)_3.5%,var(--surface))] focus-visible:shadow-[inset_0_0_0_2px_var(--accent)] focus-visible:outline-none",
          "forced-colors:focus-visible:outline-2 forced-colors:focus-visible:outline-[CanvasText] forced-colors:focus-visible:outline-solid forced-colors:focus-visible:-outline-offset-2",
        )}
        onClick={() => open(p.key)}
        aria-label={label}
        title={label}
      >
        <span
          className={cn(
            "tl-name sticky left-0 z-[1] flex min-w-0 items-center gap-2 self-stretch bg-card py-1 pr-[14px] @max-[820px]/work:gap-1.5 @max-[820px]/work:py-1.5 @max-[820px]/work:pr-2",
            // Over its months on a phone: as wide as the screen, however far they scroll.
            "@max-[480px]/work:max-w-[calc(100cqw-40px)] @max-[480px]/work:pr-0",
            "group-hover/row:bg-[color-mix(in_srgb,var(--ink)_3.5%,var(--surface))]",
            "group-focus-visible/row:shadow-[inset_2px_0_0_var(--accent),inset_0_2px_0_var(--accent),inset_0_-2px_0_var(--accent)]",
          )}
        >
          <span className={cn("tl-status inline-flex", STATUS_TONE[p.status])} aria-hidden="true">
            <Icon name={STATUS_ICON[p.status]} size={15} />
          </span>
          {/* A space between, so the visible words are the start of the row's name (WCAG 2.5.3, label in name);
              the layout spaces them already, so it isn't seen. */}
          {/* The number and name on a line; the phase, where one is set and read, quiet on a line under them, so it
              never takes the name's room (none set says nothing here; the list says "Ingen fase"). */}
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="flex min-w-0 items-baseline gap-2 @max-[820px]/work:gap-1.5">
              <span className="tl-number min-w-[2.4em] flex-none text-ink-3 tabular-nums @max-[820px]/work:min-w-0">{p.number}</span>
              {p.name ? (
                <>
                  {" "}
                  {/* On two lines rather than cut (the look of 2026-12-22); only a name longer than that is. */}
                  <span className="tl-title line-clamp-2 min-w-0 leading-[1.25]">{p.name}</span>
                </>
              ) : null}
            </span>
            {phase || used !== null ? (
              <>
                {" "}
                <span className="flex min-w-0 items-center gap-2 leading-[1.25]">
                  {phase ? <span className="tl-phase min-w-0 flex-1 truncate text-note text-ink-3">{phaseName(lang, phase)}</span> : null}{" "}
                  {used === null ? null : (
                    <span className="tl-used relative ml-auto w-[104px] flex-none text-note @max-[820px]/work:w-auto">
                      <Meter lang={lang} part={p.costToDate} whole={p.costBudget} tone="cost" />
                      {/* The work done, as on Projekter's rings: the bar past it is spending ahead of the work. */}
                      {done ? (
                        <span className="pointer-events-none absolute inset-y-0 right-[calc(3.6em+10px)] left-0 @max-[820px]/work:hidden">
                          <span
                            className={cn(DONE_MARK, "tl-done -translate-x-1/2 absolute top-1/2 -mt-[6px]")}
                            // A bar past its budget goes to what is spent, so the mark is put on the same scale.
                            style={{ left: `${(Math.min(100, Math.max(0, Number(done.percent))) / Math.max(100, used)) * 100}%` }}
                          />
                        </span>
                      ) : null}
                    </span>
                  )}
                </span>
              </>
            ) : null}
          </span>
        </span>
        {/* The sheet's months, in the project's colour (the same as on Bemanding): a span in a tint of it, outlined; each
            month with figures a solid block, 2px apart, so the two differ in shape as well as shade. */}
        <span
          className="tl-track h-[14px]"
          aria-hidden="true"
          data-colour={colour ?? "none"}
          style={{ "--months": count, "--hue": colour === undefined ? "var(--ink-2)" : `var(--project-${colour})` } as CSSProperties}
        >
          <span
            className="row-start-1 h-[14px] rounded-[4px] bg-[color-mix(in_srgb,var(--hue)_14%,var(--surface))] shadow-[inset_0_0_0_1px_var(--hue)] forced-colors:border forced-colors:border-[CanvasText] forced-colors:bg-[Canvas]"
            style={{ gridColumn: `${row.from - from + 1} / ${row.to - from + 2}` }}
          />
          {[...row.recorded].map((m) => (
            <span
              key={m}
              className="row-start-1 mx-px h-[14px] rounded-[3px] bg-[var(--hue)] forced-colors:forced-color-adjust-none forced-colors:bg-[CanvasText]"
              style={{ gridColumn: `${m - from + 1} / ${m - from + 2}` }}
            />
          ))}
        </span>
      </button>
    </li>
  );
}

// Why there is nothing, or less than every project, on the timeline: each said once, one in the singular.
function noteTexts(t: DesktopUi, timeline: Timeline): string[] {
  const say = (count: number, one: string, many: string) => (count === 0 ? null : count === 1 ? one : fill(many, { count }));
  return [
    say(timeline.undated.length, t.timeline.undatedOne, t.timeline.undated),
    say(timeline.withoutMonths.length, t.timeline.withoutMonthsOne, t.timeline.withoutMonths),
    say(timeline.leftOut.length, t.timeline.leftOutOne, t.timeline.leftOut),
    say(timeline.misordered.length, t.timeline.misorderedOne, t.timeline.misordered),
    say(timeline.withoutSheet, t.timeline.withoutSheetOne, t.timeline.withoutSheet),
  ].filter((note) => note !== null);
}

function Notes({ t, timeline }: { t: DesktopUi; timeline: Timeline }) {
  const notes = noteTexts(t, timeline);
  return (
    <>
      {notes.map((note) => (
        <p key={note} className="m-0 text-ink-3">
          {note}
        </p>
      ))}
    </>
  );
}

// What the portfolio's months are, and what isn't in them. Projects whose months can't be read are named, up to five
// and then "2 more" (six are all named, rather than "1 more").
const NAMED = 5;
/** `inFile`: for an export, where the projects aren't above and a month that can't be added up isn't "?". `lead`: what
 * the months are, said first in place of the timeline's own words (Nøgletal's, where no projects are listed above). */
export function portfolioNotes(t: DesktopUi, lang: Lang, portfolio: PortfolioMonths, inFile = false, lead?: string): string[] {
  return [...portfolioAbout(t, portfolio, inFile, lead), ...portfolioWarnings(t, lang, portfolio, inFile)];
}

/** What the summed months are: which sheets they add up, and where Før opstart is counted. Behind the panel's ⓘ. */
export function portfolioAbout(t: DesktopUi, portfolio: PortfolioMonths, inFile = false, lead?: string): string[] {
  return [
    lead ??
      (portfolio.projects === 1
        ? inFile
          ? t.timeline.portfolioNoteFileOne
          : t.timeline.portfolioNoteOne
        : fill(inFile ? t.timeline.portfolioNoteFile : t.timeline.portfolioNote, { count: portfolio.projects })),
    ...(portfolio.beforeStart > 0 ? [t.timeline.portfolioBeforeStart] : []),
  ];
}

/** What is left out of the sum, or can't be added up: in sight, never behind the ⓘ. */
export function portfolioWarnings(t: DesktopUi, lang: Lang, portfolio: PortfolioMonths, inFile = false): string[] {
  const label = (p: ProjectRow) => (p.name ? `${p.number} ${p.name}` : p.number);
  const listed = (all: readonly ProjectRow[]) => {
    const named = (all.length > NAMED + 1 ? all.slice(0, NAMED) : all).map(label);
    const rest = all.length - named.length;
    return new Intl.ListFormat(LOCALES[lang], { type: "conjunction" }).format(
      rest > 0 ? [...named, fill(t.timeline.portfolioMore, { count: rest })] : named,
    );
  };
  const projects = listed(portfolio.unreadable);
  return [
    // Left out, named, so a sum short of what was invoiced says why (the audit of 2026-12-21, charts 1).
    ...(portfolio.withoutSheet.length === 0 ? [] : [fill(t.timeline.portfolioWithoutSheet, { projects: listed(portfolio.withoutSheet) })]),
    ...(portfolio.undated.length === 0 ? [] : [fill(t.timeline.portfolioUndated, { projects: listed(portfolio.undated) })]),
    ...(portfolio.tooLong === 0
      ? []
      : [portfolio.tooLong === 1 ? t.timeline.portfolioTooLongOne : fill(t.timeline.portfolioTooLong, { count: portfolio.tooLong })]),
    ...(portfolio.unlabelled === 0
      ? []
      : [
          portfolio.unlabelled === 1
            ? t.timeline.portfolioUnlabelledOne
            : fill(t.timeline.portfolioUnlabelled, { count: portfolio.unlabelled }),
        ]),
    ...(portfolio.unreadable.length === 0
      ? []
      : [
          portfolio.unreadable.length === 1
            ? fill(inFile ? t.timeline.portfolioUnreadableFileOne : t.timeline.portfolioUnreadableOne, { project: projects })
            : fill(inFile ? t.timeline.portfolioUnreadableFile : t.timeline.portfolioUnreadable, { projects }),
        ]),
    // Revenue unknown because two Indtægter i alt rows can't be told apart, said as that (the fifth review of #57).
    ...(portfolio.disagreeing.length === 0
      ? []
      : [
          portfolio.disagreeing.length === 1
            ? fill(t.timeline.portfolioDisagreeOne, { project: listed(portfolio.disagreeing) })
            : fill(t.timeline.portfolioDisagree, { projects: listed(portfolio.disagreeing) }),
        ]),
  ];
}

export function TimelineView({
  t,
  lang,
  loaded,
  open,
  orgId,
  phasing,
}: {
  t: DesktopUi;
  lang: Lang;
  loaded: Loaded;
  open: (key: string) => void;
  /** Whose records the work done is read from. */
  orgId: string | null;
  /** The projects' phases (views/phase.tsx), shown on each row when read. */
  phasing: Phasing;
}) {
  // "Kun i gang", remembered on this computer.
  const [onlyUnderWay, setOnlyUnderWay] = useState(() => recall(UNDER_WAY_KEY, ["on", "off"], "off") === "on");
  const toggleUnderWay = () => {
    const next = !onlyUnderWay;
    setOnlyUnderWay(next);
    remember(UNDER_WAY_KEY, next ? "on" : "off");
  };
  const now = currentMonth(new Date());
  // Laid out again only when the projects or the month change, so the sum below is built once per read.
  const projects = loaded.data?.projects;
  const timeline = useMemo(() => timelineOf(projects ?? [], now), [projects, now]);
  const colours = useMemo(() => projectColours((projects ?? []).map((p) => p.number)), [projects]);
  const [done, setDone] = useState<ReadonlyMap<string, WorkDone>>();
  useEffect(() => {
    if (!projects) return;
    let live = true;
    import("../lib/work-done.ts")
      .then((m) => m.workDone(orgId, projects, localToday()))
      .then((read) => live && setDone(read))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [orgId, projects]);
  const busy = useMemo(() => timeline.rows.filter((r) => underWay(r, now)), [timeline, now]);
  const rows = onlyUnderWay ? busy : timeline.rows;
  // The shown projects' months added up, exactly (lib/portfolio-months.ts).
  const portfolio = useMemo(() => portfolioMonths(rows.map((r) => r.row)), [rows]);
  // The months shown: the shown rows', this month always among them, and the summed months' under them (a Før opstart
  // counts in the month before a sheet's first), so both axes run over the same months (the QA run of 2026-12-09).
  const summedAt = portfolio.finances.months.flatMap((m) => {
    const i = m.month === null ? null : monthIndex(m.month);
    return i === null ? [] : [i];
  });
  const current = monthIndex(now) ?? timeline.from;
  const start = Math.min(current, ...rows.map((r) => r.from), ...summedAt);
  const end = Math.max(current, ...rows.map((r) => r.to), ...summedAt);
  // How wide a month is, and whether the months fit without scrolling: measured below.
  const phone = usePhone();
  const [axis, setAxis] = useState({ px: LABEL_ROOM, fits: false });
  const labels = spaced(monthLabels(start, end, now, lang), axis.px);
  const count = labels.length;
  const nowAt = labels.findIndex((l) => l.current);
  const grid = { "--months": count } as CSSProperties;

  // Wider than the window, the months scroll. They open with this month in view, two thirds across the months in sight
  // (right of the pinned names, which cover the scroll area's left part: two thirds of the whole area put it a fifth
  // across on a phone, the review of 2026-12-21), and follow it when the window narrows past it, until the person
  // scrolls it out of view themselves. The scroll area comes and goes with the rows, so it is held by a callback ref,
  // and the effect follows the element itself.
  const [scroller, setScroller] = useState<HTMLDivElement | null>(null);
  const follow = useRef(true);
  useLayoutEffect(() => {
    const el = scroller;
    if (!el || rows.length === 0 || nowAt < 0) return;
    const line = () => el.querySelector<HTMLElement>(".tl-now");
    // In view: right of the pinned names and left of the scroll area's edge.
    const inView = () => {
      const now = line();
      const names = el.querySelector<HTMLElement>(".tl-name-head")?.offsetWidth ?? 0;
      if (!now) return true;
      const x = now.offsetLeft - el.scrollLeft;
      return x >= names && x <= el.clientWidth;
    };
    const bringIntoView = () => {
      const now = line();
      if (!now || el.scrollWidth <= el.clientWidth) return;
      const names = el.querySelector<HTMLElement>(".tl-name-head")?.offsetWidth ?? 0;
      el.scrollLeft = Math.max(0, now.offsetLeft - names - (el.clientWidth - names) * (2 / 3));
    };
    follow.current = true;
    bringIntoView();
    // Only a scroll the person makes: one the resizing itself makes arrives a frame later, when the window may have
    // another width again, and would else be taken for theirs and end the following.
    let width = el.clientWidth;
    const onScroll = () => {
      if (el.clientWidth === width) follow.current = inView();
    };
    const watch = new ResizeObserver(() => {
      width = el.clientWidth;
      if (follow.current && !inView()) bringIntoView();
    });
    el.addEventListener("scroll", onScroll, { passive: true });
    watch.observe(el);
    return () => {
      el.removeEventListener("scroll", onScroll);
      watch.disconnect();
    };
  }, [scroller, rows.length, nowAt]);

  // The months' width, for the labels' room, and whether they fit: then the summed chart below lines up under them.
  useLayoutEffect(() => {
    const el = scroller;
    if (!el || count === 0) return;
    const measure = () => {
      const months = el.querySelector<HTMLElement>(".tl-months");
      const px = months ? months.getBoundingClientRect().width / count : LABEL_ROOM;
      const fits = el.scrollWidth <= el.clientWidth + 1;
      setAxis((a) => (a.px === px && a.fits === fits ? a : { px, fits }));
    };
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    return () => watch.disconnect();
  }, [scroller, count]);

  // The answer first (the audit of 2026-12-22): of the projects under way, which sheet's months end first, and when.
  const first = busy.length > 0 ? Math.min(...busy.map((r) => r.to)) : null;
  const ending = busy.filter((r) => r.to === first);
  const says =
    first === null
      ? null
      : fill(ending.length > 2 ? t.timeline.endsMany : ending.length === 2 ? t.timeline.endsTwo : t.timeline.ends, {
          projects: ending.map((r) => r.row.name || r.row.number).join(lang === "da" ? " og " : " and "),
          count: ending.length,
          month: formatMonth(lang, monthAt(first)),
        });

  if (!loaded.data) {
    // Before the first read: the error banner, or the read itself, says what is going on. After one, a failed read
    // keeps the timeline as it was, under the banner, as the list does.
    return (
      <section className="view">
        <div className={PAGE_BODY}>
          <PageHead title={t.app.timeline} />
        </div>
      </section>
    );
  }

  return (
    <section className="view">
      <div className={PAGE_BODY}>
        <PageHead
          title={t.app.timeline}
          info={timeline.rows.length > 0 ? t.timeline.note : undefined}
          summary={
            timeline.rows.length > 0 ? (
              <>
                {timeline.rows.length === 1 ? t.timeline.summaryOne : fill(t.timeline.summary, { count: timeline.rows.length })}
                {/* On a tablet the line has no room for it, and "Kun i gang" beside it has the same number. */}
                <span className="max-[1000px]:hidden"> · {fill(t.timeline.underWay, { count: busy.length })}</span>
              </>
            ) : null
          }
          actions={
            timeline.rows.length > 0 ? (
              <>
                {/* A toggle: pressed, it is raised a step and ringed in Ink 3, as the list's filter tabs are. */}
                <QuietButton className={PRESSED} aria-pressed={onlyUnderWay} onClick={toggleUnderWay}>
                  {t.timeline.underWayOnly}
                  <span className={CHIP}>{busy.length}</span>
                </QuietButton>
                {/* The timeline as shown ("Kun i gang" applies), and the months added up under it. */}
                <ExportButton
                  below
                  t={t}
                  lang={lang}
                  words={() => [t.export.timeline]}
                  report={() =>
                    timelineReport(
                      t,
                      rows,
                      // What the page says about what is shown: nothing under way, the filter, what isn't on it.
                      [
                        ...(rows.length === 0 ? [t.timeline.noneUnderWay] : []),
                        ...(onlyUnderWay ? [fill(t.export.onlyUnderWay, { month: formatMonth(lang, now) })] : []),
                        ...noteTexts(t, timeline),
                        t.timeline.note,
                      ],
                      portfolio.projects > 0
                        ? {
                            finances: portfolio.finances,
                            notes: [
                              ...(portfolio.finances.months.some((m) => recorded(m.figures)) ? [] : [t.timeline.portfolioEmpty]),
                              ...portfolioNotes(t, lang, portfolio, true),
                            ],
                          }
                        : null,
                      lang,
                      now,
                      exportPhaseOf(t, lang, phasing),
                    )
                  }
                />
                <FreshButton t={t} lang={lang} />
              </>
            ) : null
          }
        />

        {timeline.rows.length === 0 ? (
          // Nothing to lay out: say why. Only when there are no Budgetarks at all is the folder the answer.
          timeline.undated.length + timeline.withoutMonths.length + timeline.leftOut.length + timeline.misordered.length > 0 ? (
            <div className={cn(EMPTY, "grid gap-[8px] [&_p]:m-0")}>
              <p>{t.timeline.nothingToPlace}</p>
              <Notes t={t} timeline={timeline} />
            </div>
          ) : (
            <Panel>
              <EmptyPlace icon="timeline" says={t.timeline.empty}>
                <AddFiles t={t} />
              </EmptyPlace>
            </Panel>
          )
        ) : (
          <>
            {says === null ? null : <Answer className="timeline-says">{says}</Answer>}
            <Panel as="div" className="timeline">
              <ChartKey
                className="tl-key px-5 pt-4 pb-2"
                keys={[
                  [
                    "h-[8px] w-[14px] shadow-[inset_0_0_0_1px_var(--ink-3)] forced-colors:border forced-colors:border-[CanvasText] forced-colors:bg-[Canvas]",
                    t.timeline.sheetMonths,
                  ],
                  [
                    "h-[8px] w-[14px] bg-ink-2 forced-colors:forced-color-adjust-none forced-colors:bg-[CanvasText]",
                    t.timeline.withFigures,
                  ],
                  // Where it is narrow the percent stands without its bar, so there is nothing to mark.
                  ...(rows.some((r) => done?.has(r.row.number))
                    ? [[DONE_MARK, t.timeline.workDone, "@max-[820px]/work:hidden"] as const]
                    : []),
                ]}
              />
              {rows.length === 0 ? (
                <p className="tl-none m-0 px-5 py-[14px] text-ink-3">{t.timeline.noneUnderWay}</p>
              ) : (
                <div className="tl-scroll mx-5 overflow-x-auto pb-2" ref={setScroller}>
                  <div className="tl-body" style={{ "--months": count, "--now": nowAt } as CSSProperties}>
                    <div className="tl-head h-[42px] items-center border-border border-b text-note text-ink-3" aria-hidden="true">
                      <span className="tl-name-head sticky left-0 z-[1] flex @max-[480px]/work:hidden items-center self-stretch bg-card font-medium text-note">
                        {t.timeline.project}
                        <span className="ml-auto pr-[14px] text-ink-3">{t.columns.budgetUsed}</span>
                      </span>
                      <span className="tl-months" style={grid}>
                        {labels.map((l) => (
                          <span
                            key={l.index}
                            className={cn(
                              "grid justify-items-center whitespace-nowrap leading-[1.25]",
                              l.current && "current font-semibold text-ink",
                            )}
                          >
                            <span>{l.short || " "}</span>
                            <span>{l.year ?? " "}</span>
                          </span>
                        ))}
                      </span>
                    </div>
                    <ul className="tl-rows m-0 list-none p-0" aria-label={t.app.timeline}>
                      {rows.map((row) => (
                        <Row
                          key={row.row.key}
                          t={t}
                          lang={lang}
                          row={row}
                          from={start}
                          count={count}
                          phase={phasing.ready && !phasing.problem ? (currentPhase(phasing.changes, row.row.number)?.phase ?? null) : null}
                          colour={colours.get(row.row.number)}
                          done={done?.get(row.row.number)}
                          open={open}
                        />
                      ))}
                    </ul>
                    {nowAt >= 0 ? (
                      <span className="tl-now pointer-events-none absolute top-[42px] bottom-0 border-ink-2 border-l" aria-hidden="true" />
                    ) : null}
                  </div>
                </div>
              )}
              {noteTexts(t, timeline).length > 0 ? (
                <footer className={PANEL_FOOT}>
                  <Notes t={t} timeline={timeline} />
                </footer>
              ) : null}
            </Panel>
          </>
        )}
        {portfolio.projects > 0 ? (
          // The same projects month by month, added up: what they cost and invoiced, together.
          <div className="portfolio-months mt-4">
            <MonthsPanel
              t={t}
              lang={lang}
              finances={portfolio.finances}
              summed={{
                title: t.timeline.portfolioMonths,
                notes: portfolioAbout(t, portfolio),
                warnings: portfolioWarnings(t, lang, portfolio),
                blank: t.timeline.portfolioBlank,
                empty: t.timeline.portfolioEmpty,
                // On the timeline's months, but on a phone its own: those still to come pressed it together there. Where they fit without scrolling, its plot starts where they do, under the
                // names' column (styles.css: 260px, 190px under an 820px work area), so each month sits under its own.
                chart: phone ? untilNow(portfolio.finances, now) : rows.length > 0 ? onSpan(portfolio.finances, start, end) : undefined,
                // On a phone the names stand over the months, so there is no column to start after.
                inset: rows.length > 0 && axis.fits && !phone ? "ml-[260px] @max-[820px]/work:ml-[190px]" : undefined,
              }}
            />
          </div>
        ) : null}
      </div>
    </section>
  );
}
