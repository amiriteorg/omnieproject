import { type FirstUi, fill, formatAmount, formatMoney, formatMonth, formatPercent, type Lang, loadDesktopUi } from "@omnie/localization";
import { Suspense, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import type { Loaded } from "../app.tsx";
import { FilterTabs } from "../components/filter-tabs.tsx";
import { FreshButton } from "../components/fresh.tsx";
import { GridComing } from "../components/grid-coming.tsx";
import { LoadBoundary } from "../components/load-boundary.tsx";
import { LookPicker } from "../components/look-button.tsx";
import { Answer, EMPTY, LINK, PAGE_BODY, PageHead } from "../components/page.tsx";
import { KpiStrip, Panel, QuietButton, Reading, useLate } from "../components/panel.tsx";
import { PickBox, pickedRow } from "../components/pick-box.tsx";
import { Ring } from "../components/shell/mark.tsx";
import { type Step, StepTiles } from "../components/step-tiles.tsx";
import { Button } from "../components/ui/button.tsx";
import { Input } from "../components/ui/input.tsx";
import { Skeleton } from "../components/ui/skeleton.tsx";
import {
  Amount,
  BudgetBar,
  Counted,
  ExportButton,
  fromSources,
  Kpi,
  type ShortNote,
  StatusBadge,
  TAG,
  usedPercent,
} from "../components.tsx";
import { Icon, type IconName } from "../icons.tsx";
import { adjustedCount } from "../lib/adjust.ts";
import { canClose, closedByKey, lastClose, laterUnreadable, worsened } from "../lib/closes.ts";
import { expectedLoss, isClosed } from "../lib/forecast.ts";
import { glide } from "../lib/glide.ts";
import { capabilities, type Figure, type FileCode, type Portfolio, type ProjectRow, type Totals } from "../lib/ipc.ts";
import { useLook } from "../lib/look.ts";
import { openAtTop } from "../lib/open-at-top.ts";
import { findProjects } from "../lib/palette.ts";
import { currentPhase, inPhaseFilter, PHASE_FILTERS, type PhaseFilter, phaseCounts } from "../lib/phases.ts";
import { pressRow, usePicked } from "../lib/picked.ts";
import { decimal } from "../lib/portfolio-months.ts";
import { problemText } from "../lib/problems.ts";
import { projectColours } from "../lib/project-colours.ts";
import { FILTERS, type Filter, inFilter, projectsSays, projectsSaysText } from "../lib/projects-says.ts";
import { recall, remember } from "../lib/remember.ts";
import { nextSort, parseSort, type Sort, type SortKey, scaled, sortRows } from "../lib/sort.ts";
import { portfolioUnsignedShort } from "../lib/unsigned.ts";
import { cn } from "../lib/utils.ts";
import type { PortalSession } from "../lib/web/portal.ts";
import type { BudgetEditing } from "./budget-edit.tsx";
import { OtherProjectNote } from "./budget-edit.tsx";
import type { Closing } from "./closes.tsx";
import type { Committing } from "./commitments.tsx";
import { exportPhaseOf, PhaseText, type Phasing, phaseFilterLabel } from "./phase.tsx";
import { ProjectsTiles } from "./projects-tiles.tsx";
import type { Section } from "./settings.tsx";
import { worded } from "./worded.ts";

// The phase filter (with the select it draws) and the question panel load when they are shown, not with the list: neither
// is on the first screen, whose JavaScript is budgeted (ADR-0009 decision 6).
const AskPanel = worded(() => import("./ask.tsx").then((m) => m.AskPanel));
/** The grid and its words load when it is shown: a phone never asks for them. */
const ProjectsGrid = worded(() => import("./projects-grid.tsx").then((m) => m.ProjectsGrid));
/** What can be done to several, loaded once one is ticked. */
const ProjectsBar = worded(() => import("./projects-bar.tsx").then((m) => m.ProjectsBar));
const PhaseFilterSelect = worded(() => import("./phase-filter.tsx").then((m) => m.PhaseFilterSelect));
// Afslut måned's dialog loads when it is first asked for: it is no part of the first screen either.
const CloseMonthDialog = worded(() => import("./close-month.tsx").then((m) => m.CloseMonthDialog));
/** Kom i gang, on the portal alone. */
const FirstSteps = worded(() => import("./first-steps.tsx").then((m) => m.FirstSteps));

// Projekter: the portfolio's key figures, then one list of every project, by status (the worst first) unless another
// order is chosen, that can be narrowed to the projects with a problem. Each row reads its budget in one bar: spent
// against budget, red past it.

const FILTER_KEY = "omnie.filter";
// The most projects whose rows glide to their places when a tab, a sort or the phase is pressed (lib/glide.ts): each row's
// place is read before and after, so a longer list changes at once instead.
const GLIDE_MAX = 60;

const SORT_KEY = "omnie.listSort";
/** The phase filter chosen last (DESK-076), remembered as the filter tab is. */
const PHASE_FILTER_KEY = "omnie.phaseFilter";

// A Budgetark read short this time: the folder, or the reader that reads it. A file that took too long is kept so
// until it changes, and too many files until the folder is cleaned up, so neither is counted: a filter waiting on
// them would never be let go, and would come back by itself.
const SHORT_READ: ReadonlySet<FileCode> = new Set<FileCode>(["folder-unreadable", "reader-not-started"]);

const NONE: readonly string[] = [];

// What the list keeps while the app is open, so coming back from a project finds it as it was left: the search, and
// where the page was scrolled to (the filter and the order are kept on this computer already). Never stored.
const kept = { query: "", scroll: 0 };

// Each status tab's icon in its status colour; the two that aren't a status in ink.
const TAB_TONE: Readonly<Record<Exclude<Filter, "all">, string>> = {
  "over-budget": "text-bad",
  "needs-attention": "text-warn",
  "on-track": "text-good",
  "missing-data": "text-ink-3",
  unsigned: "text-ink-2",
};

// Where the work area gives a money column up, so the name keeps 200px or more: Faktureret first (under 970px: a 1280px
// window shows both), then Solgt (under 700px: a 1024px window still shows it). The sort note follows the same widths.
// Written out whole, as Tailwind reads them from the source.
const HIDES = {
  invoiced: { cell: "@max-[970px]/work:hidden", note: "@max-[970px]/work:block" },
  revenue: { cell: "@max-[700px]/work:hidden", note: "@max-[700px]/work:block" },
} as const;
// The phase column, from where the work area has room for it beside the name's 200px (Nr., Solgt, Faktureret, Status and
// the phase's 120px, and Budget brugt's 27%): a 1440px window shows it. Narrower, the phase stands under the status
// instead, so it is never gone. Written out whole, as Tailwind reads them from the source.
const PHASE_COLUMN = "hidden @min-[1120px]/work:table-cell";
const PHASE_UNDER = "hidden @max-[1120px]/work:block";
// An amount column: a source tag goes above its figure when both don't fit; neither ever breaks inside itself.
const CELL_MONEY =
  "num optional whitespace-normal px-3 py-3 text-right align-middle tabular-nums [&_.tag]:inline-block [&_.tag]:whitespace-nowrap";
// The budget bar: "spent af budget" and "left" each keep to a line while they fit, and break between the amounts when
// they don't; narrow, the budget (in the column's name) gives way and what is spent and left stay.
const CELL_BAR =
  "bar-cell min-w-0 whitespace-normal px-3 py-3 align-middle [&_.bar-figures]:flex-wrap [&_.bar-figures]:gap-y-0.5 [&_.bar-figures>span]:whitespace-normal [&_.tag]:inline-block [&_.tag]:whitespace-nowrap @max-[820px]/work:[&_.of]:hidden";

/** The list while its first read runs: the key figures' and the rows' places, still, and what is being read. */
function ListLoading({ t }: { t: FirstUi }) {
  return (
    <div className="list-loading grid gap-4" aria-busy="true">
      <Reading>{t.list.loading}</Reading>
      <div className="grid grid-cols-4 gap-3 @max-[900px]/work:grid-cols-2" aria-hidden="true">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="grid gap-3 rounded-xl border border-border bg-card px-[18px] pt-4 pb-[17px] shadow-[var(--shadow)]">
            <Skeleton className="h-3.5 w-24" />
            <Skeleton className="h-7 w-40 max-w-full" />
            <Skeleton className="h-3 w-32 max-w-full" />
          </div>
        ))}
      </div>
      <Panel as="div" aria-hidden="true" className="overflow-clip">
        <div className="flex gap-2 border-border border-b px-3 py-3">
          {[72, 96, 112, 84].map((w) => (
            <Skeleton key={w} className="h-6" style={{ width: w }} />
          ))}
        </div>
        {[0, 1, 2, 3, 4, 5].map((i) => (
          <div key={i} className="grid grid-cols-[48px_minmax(0,1fr)_25%_140px] items-center gap-6 border-border px-4 py-4 [&+&]:border-t">
            <Skeleton className="h-3.5 w-8" />
            <Skeleton className="h-3.5 w-[min(220px,80%)]" />
            <div className="grid gap-2">
              <Skeleton className="h-1.5 w-full" />
              <Skeleton className="h-3 w-3/5" />
            </div>
            <Skeleton className="h-3.5 w-24" />
          </div>
        ))}
      </Panel>
    </div>
  );
}

/** The list read, and empty: what Omnie needs to find projects (a Budgetark folder, Omnie Connect, or both), each with
 * the way to its section in Indstillinger. The hook beside it, as beside every empty place. */
function FirstRun({ t, data, toSettings }: { t: FirstUi; data: Portfolio; toSettings: (section: Section) => void }) {
  const titleId = useId();
  const folder = data.budgetFolder;
  const connect = data.liveProblem !== "not-configured";
  // Only say e-conomic has no projects when Connect was actually read cleanly with at least one healthy connection:
  // an unread or disconnected state must never claim zero projects.
  const connectHint =
    data.liveProblem === "not-configured"
      ? t.list.emptyConnectHint
      : data.liveProblem === "not-connected"
        ? t.sources.economicNotConnected
        : data.liveProblem !== null || data.readProblem !== null
          ? t.sources.economicNotRead
          : data.connections.length === 0
            ? t.sources.economicNotConnected
            : data.connections.some((c) => c.problem !== null)
              ? t.sources.economicNeedsCare
              : t.list.emptyConnectNone;
  const needs: readonly Step[] = [
    {
      key: "folder",
      icon: "folder",
      name: t.list.emptyFolder,
      hint: folder ? fill(t.list.emptyFolderNone, { folder }) : t.list.emptyFolderHint,
      action: folder ? t.list.emptyFolderChange : t.list.emptyFolderChoose,
      go: () => toSettings("budgetark"),
    },
    {
      key: "connect",
      icon: "sources",
      name: t.list.emptyConnect,
      hint: connectHint,
      action: connect ? t.list.emptyConnectOpen : t.list.emptyConnectSetUp,
      go: () => toSettings("connect"),
    },
  ];
  return (
    <section className="first-run grid gap-4" aria-labelledby={titleId}>
      <header className="grid gap-0.5">
        <h2 id={titleId} className="m-0 font-semibold text-ink text-title tracking-[-0.005em]">
          {t.list.empty}
        </h2>
        <p className="m-0 max-w-[68ch] text-body text-ink-3">{t.list.emptyIntro}</p>
      </header>
      <StepTiles steps={needs} />
    </section>
  );
}

const FILTER_ICON: Readonly<Record<Exclude<Filter, "all">, IconName>> = {
  "over-budget": "over",
  "needs-attention": "attention",
  "on-track": "onTrack",
  "missing-data": "notRead",
  unsigned: "signature",
};

// The portfolio added up. Each figure says how many projects it covers and where their figures come from, so
// a total is never read as all of them, nor as one source's, when it isn't.
/** How many of the projects a total covers have budget edits made in Omnie in it, where any have. */
function editedNote(t: FirstUi, rows: readonly ProjectRow[]): string[] {
  const count = adjustedCount(rows);
  return count === 0 ? [] : [count === 1 ? t.adjust.projectsOne : fill(t.adjust.projects, { count })];
}

function PortfolioFigures({ t, lang, totals, rows }: { t: FirstUi; lang: Lang; totals: Totals; rows: readonly ProjectRow[] }) {
  // What a total covers, and how many of those projects rest on a Budgetark that needs attention: drawn as the attention
  // icon and the count (the Kræver handling filter's), said in full to a screen reader and in the tooltip.
  const covers = (count: number, counted: readonly ProjectRow[] = [], after?: string): ShortNote => {
    const flagged = counted.filter((r) => r.plan?.needsAttention).length;
    const line = fill(totals.projects === 1 ? t.kpi.countedOne : t.kpi.counted, { count, total: totals.projects });
    const short = fill(t.list.found, { count, total: totals.projects });
    const tail = after ? ` · ${after}` : "";
    // Every project counted is what a total is taken to be: only one that leaves some out says so on the page.
    const all = count === totals.projects;
    const attention = fill(flagged === 1 ? t.kpi.attentionOne : t.kpi.attention, { count: flagged });
    // How many of them need attention stands on their own tab: here it is only said.
    return { shown: all ? (after ?? "") : `${short}${tail}`, said: flagged === 0 ? `${line}${tail}` : `${line} · ${attention}${tail}` };
  };
  const known = (pick: (r: ProjectRow) => Figure) => rows.filter((r) => pick(r).state === "known");
  // The same projects the totals count: cost to date only where the budget is known too.
  const budgeted = rows.filter((r) => r.costToDate.state === "known" && r.costBudget.state === "known");
  const used = usedPercent(totals.costToDate, totals.costBudget);
  // The remaining budget adds up projects under budget and over it, so a total left can hide projects that are over: said under
  // it, how many and by how much in all, exactly (the critique of 2026-12-13).
  const overruns = budgeted.flatMap((r) => {
    const left = r.budgetLeft.state === "known" ? scaled(r.budgetLeft.amount) : null;
    return left !== null && left < 0n ? [-left] : [];
  });
  const overBy = overruns.reduce((sum, u) => sum + u, 0n);
  const overAmount = formatMoney(lang, decimal(overBy), "DKK");
  const overNote: ShortNote[] =
    overruns.length === 0
      ? []
      : [
          {
            // The headline has it short: how many, and the exact amount under the pointer.
            shown: (
              <Counted icon="over" tone="bad">
                {overruns.length}
              </Counted>
            ),
            said: fill(overruns.length === 1 ? t.kpi.overrunOne : t.kpi.overruns, { count: overruns.length, amount: overAmount }),
          },
        ];
  // The unsigned changes Solgt leaves out: the pen and their count (the Til underskrift filter's), then the amount.
  const unsigned = portfolioUnsignedShort(t, lang, rows);
  const unsignedNote: ShortNote | null =
    unsigned === null
      ? null
      : {
          shown: (
            <Counted icon="signature" tone="ink">
              {unsigned.count}
            </Counted>
          ),
          said: unsigned.said,
        };
  return (
    <KpiStrip label={t.kpi.figures}>
      <Kpi
        t={t}
        lang={lang}
        label={t.columns.revenue}
        figure={totals.revenue}
        notes={[
          covers(
            totals.revenueCounted,
            known((r) => r.revenue),
          ),
          unsignedNote,
        ].filter((n) => n !== null)}
        from={fromSources(
          t,
          rows.map((r) => r.revenue),
        )}
      />
      <Kpi
        t={t}
        lang={lang}
        label={t.columns.costToDate}
        figure={totals.costToDate}
        notes={[
          covers(
            totals.budgetCounted,
            budgeted,
            used === null ? undefined : fill(t.kpi.used, { percent: formatPercent(lang, String(used), 0) }),
          ),
        ]}
        from={fromSources(
          t,
          budgeted.map((r) => r.costToDate),
        )}
      />
      <Kpi
        t={t}
        lang={lang}
        label={t.columns.budgetLeft}
        overLabel={t.project.overBudgetBy}
        figure={totals.budgetLeft}
        notes={[covers(totals.budgetCounted, budgeted), ...overNote, ...editedNote(t, budgeted)]}
        from={t.project.budgetLeftIs}
      />
      <Kpi
        t={t}
        lang={lang}
        label={t.columns.invoiced}
        figure={totals.invoiced}
        notes={[
          covers(
            totals.invoicedCounted,
            known((r) => r.invoiced),
          ),
        ]}
        from={fromSources(
          t,
          rows.map((r) => r.invoiced),
        )}
      />
    </KpiStrip>
  );
}

export function ProjectsView({
  t,
  lang,
  loaded,
  open,
  toSettings,
  toSources,
  returning = false,
  phasing,
  closing,
  editing,
  committing,
  closeWanted = false,
  closeShown,
  session = null,
}: {
  t: FirstUi;
  lang: Lang;
  loaded: Loaded;
  open: (key: string) => void;
  /** Come back from a project's page: the list opens where it was scrolled to. */
  returning?: boolean;
  /** Goes to a section of Indstillinger, from what an empty list needs. */
  toSettings: (section: Section) => void;
  /** On the portal, who is signed in: Kom i gang (views/first-steps.tsx) is shown from it. Null elsewhere. */
  session?: PortalSession | null;
  /** Goes to Kilder, from a list that couldn't be read. */
  toSources: () => void;
  /** The projects' phases (views/phase.tsx): a column, and a filter. */
  phasing: Phasing;
  /** The monthly closes (views/closes.tsx): one is made here, and a project whose expected contribution is worse than at the
   * last one says so. */
  closing: Closing;
  /** The budget edits and the commitments, which a close reads: it isn't offered while either is still being read. */
  editing: Pick<BudgetEditing, "ready" | "problem">;
  committing: Pick<Committing, "unknown">;
  /** Afslut måned was chosen in Gå til: its dialog opens here, once it is offered, and `closeShown` says it did. */
  closeWanted?: boolean;
  closeShown?: () => void;
}) {
  const [query, setShownQuery] = useState(() => kept.query);
  // While the search has the keyboard and a query, the row Enter opens is marked (the QC of 2026-12-20).
  const [searching, setSearching] = useState(false);
  const late = useLate(1000);
  const setQuery = (q: string) => {
    kept.query = q;
    setShownQuery(q);
  };
  // Where the page is scrolled to, followed while the list is here (a layout effect, so it lets go before the next page
  // moves the scroll); back from a project opened here, the list opens there again — otherwise at the top.
  const [restore] = useState(returning);
  useLayoutEffect(() => {
    let settled = () => {};
    if (restore) window.scrollTo(0, kept.scroll);
    else settled = openAtTop();
    const follow = () => {
      kept.scroll = window.scrollY;
    };
    follow();
    window.addEventListener("scroll", follow, { passive: true });
    return () => {
      settled();
      window.removeEventListener("scroll", follow);
    };
  }, [restore]);
  // The filter tab chosen last, remembered on this computer.
  const [chosen, setChosen] = useState<Filter>(() => recall(FILTER_KEY, FILTERS, "all"));
  const choose = (f: Filter) => {
    setChosen(f);
    remember(FILTER_KEY, f);
  };
  // The phase chosen last, remembered on this computer; every phase until the phases are read (and while they can't be).
  const [chosenPhase, setChosenPhase] = useState<PhaseFilter>(() => recall(PHASE_FILTER_KEY, PHASE_FILTERS, "all"));
  const choosePhase = (f: PhaseFilter) => {
    setChosenPhase(f);
    remember(PHASE_FILTER_KEY, f);
  };
  const phasesShown = phasing.ready && phasing.problem === null;
  // As tiles or as the list (lib/look.ts). The phase is filtered by on the list, where it is seen.
  const [look, setLook] = useLook("projects", true);
  const tiles = look === "tiles";
  const list = look === "list";
  const [finding, setFinding] = useState(false);
  const phaseFilter: PhaseFilter = phasesShown && list ? chosenPhase : "all";
  const [asking, setAsking] = useState(false);
  // Whether Kom i gang is shown: the empty list's own guide then stays away, so the page doesn't say it twice.
  const [stepsShown, setStepsShown] = useState(false);
  const askButton = useRef<HTMLButtonElement>(null);
  const searchField = useRef<HTMLInputElement>(null);
  // Afslut måned: its dialog, once asked for, stays loaded, so what it says of a close under way stays on the page.
  const [closeOpen, setCloseOpen] = useState(false);
  const [closeAsked, setCloseAsked] = useState(false);
  const closeButton = useRef<HTMLButtonElement>(null);
  const closeOffered = loaded.data !== null && closing.may && closing.ready && canClose(editing, committing.unknown);
  const projects = loaded.data?.projects ?? [];
  useEffect(() => {
    if (!closeWanted || !closeOffered) return;
    setCloseAsked(true);
    setCloseOpen(true);
    closeShown?.();
  }, [closeWanted, closeOffered, closeShown]);

  const counts = useMemo(() => {
    const count = (f: Filter) => projects.filter((p) => inFilter(f, p)).length;
    return {
      all: projects.length,
      "over-budget": count("over-budget"),
      "needs-attention": count("needs-attention"),
      "on-track": count("on-track"),
      "missing-data": count("missing-data"),
      unsigned: count("unsigned"),
    } satisfies Record<Filter, number>;
  }, [projects]);
  const byPhase = useMemo(
    () =>
      phaseCounts(
        projects.map((p) => p.number),
        phasing.changes,
      ),
    [projects, phasing.changes],
  );
  // A filter that no project matches any longer (after reading again) falls back to all.
  const filter: Filter = counts[chosen] > 0 ? chosen : "all";
  // A filter that matches nothing after a read is let go of, also as remembered, so it can't come back by itself
  // when a project later matches it. Only after a whole read: one short of e-conomic or Connect (statuses then
  // "not read"), or of the Budgetarks (the folder, or a file that couldn't be read this time, so its project is
  // missing), says nothing about what the person chose.
  const read =
    loaded.data !== null &&
    !loaded.data.liveProblem &&
    !loaded.data.readProblem &&
    !loaded.data.files.problems.some((f) => SHORT_READ.has(f.code));
  useEffect(() => {
    if (read && chosen !== "all" && filter === "all") {
      setChosen("all");
      remember(FILTER_KEY, "all");
    }
  }, [read, chosen, filter]);
  const tabs: readonly { key: Filter; label: string; title?: string }[] = [
    { key: "all", label: t.filter.all },
    { key: "over-budget", label: t.status["over-budget"] },
    { key: "needs-attention", label: t.status["needs-attention"] },
    { key: "on-track", label: t.status["on-track"] },
    { key: "missing-data", label: t.filter.missingData },
    { key: "unsigned", label: t.filter.unsigned, title: t.filter.unsignedTitle },
  ];

  // An export of the list as shown says when that is only some of the projects, and why.
  const shownOnly = (onlySome: typeof import("../lib/export.ts").onlySome): string[] =>
    onlySome(t, {
      filter:
        [
          ...(filter === "all" ? [] : [tabs.find((tab) => tab.key === filter)?.label ?? filter]),
          ...(phaseFilter === "all"
            ? []
            : [phaseFilter === "none" ? t.phases.shownNone : fill(t.phases.shown, { phase: phaseFilterLabel(t, lang, phaseFilter) })]),
        ].join(", ") || null,
      query,
      shown: shown.length,
      all: projects.length,
    });

  // The list's order, kept between visits on this computer.
  const [sort, setSort] = useState<Sort>(() => {
    try {
      return parseSort(localStorage.getItem(SORT_KEY));
    } catch {
      return parseSort(null);
    }
  });
  const sortBy = (key: SortKey) => {
    const next = nextSort(sort, key);
    setSort(next);
    try {
      localStorage.setItem(SORT_KEY, JSON.stringify(next));
    } catch {}
  };
  // Where each project is expected to end, as its page's Hvor ender vi? says (lib/forecast.ts, the same rule and figures): a
  // loss is said under its status, so a project heading for one isn't taken for a sound one on the list, whatever its cost to
  // date says (the owner's decision of 2026-12-13). Worked out once per read, not per keystroke.
  const losses = useMemo(() => {
    const out = new Map<string, string>();
    for (const p of projects) {
      const loss = expectedLoss(p.plan, p.costToDate, p.commitments, isClosed(p));
      if (loss !== null) out.set(p.key, loss);
    }
    return out;
  }, [projects]);
  // Where a project's expected contribution is worse than at the last monthly close (lib/closes.ts): by how much, said under its
  // status as the expected loss is, so a project slipping since the close is seen on the list. Worked out once per read.
  const last = lastClose(closing.closes);
  const unreadableLater = laterUnreadable(last, closing.unreadable);
  const slipped = useMemo(() => {
    const out = new Map<string, string>();
    const kept = closedByKey(last);
    for (const p of projects) {
      const closed = kept.get(p.key);
      const worse = closed ? worsened(closed, p) : null;
      if (worse !== null) out.set(p.key, worse);
    }
    return out;
  }, [projects, last]);
  // The projects the phase filter leaves, whatever their status.
  const phased = useMemo(
    () =>
      phaseFilter === "all"
        ? projects
        : projects.filter((p) => inPhaseFilter(phaseFilter, currentPhase(phasing.changes, p.number)?.phase ?? null)),
    [projects, phaseFilter, phasing.changes],
  );
  // The answer above the tabs (lib/projects-says.ts, DESIGN.md's Answer First Rule): what the chosen tab's projects come
  // to, exactly. It follows the tab and the phase; the search is a lookup with its own count, so a keystroke leaves it be.
  const says = useMemo(() => {
    const answer = projectsSays(filter, phased);
    return answer === null ? "" : projectsSaysText(t, lang, answer);
  }, [filter, phased, t, lang]);
  const shown = useMemo(() => {
    // As Gå til finds them: "alle 3" is Frederiksberg Allé 3 (the audit of 2026-12-26).
    const matching = findProjects(phased, query).filter((p) => inFilter(filter, p));
    return sortRows(matching, sort);
  }, [phased, query, filter, sort]);
  const colours = useMemo(() => projectColours(projects.map((p) => p.number)), [projects]);
  const ids = useMemo(() => shown.map((p) => p.key), [shown]);
  const picked = usePicked(list ? ids : NONE);
  // Once asked for it stays: what was done is said there, with its way back, after the ticks are gone.
  const [barAsked, setBarAsked] = useState(false);
  if (picked.picking && !barAsked) setBarAsked(true);
  const pickWord = useMemo(() => ({ find: { pickRow: t.list.pickRow } }), [t]);
  // A press on a tab, a column's sort or the phase moves the rows to their places (lib/glide.ts, the Same Marks Rule), in
  // a list short enough to glide smoothly; each row is known by its place in the read, which no press changes.
  const glides = projects.length <= GLIDE_MAX;
  const glideNames = useMemo(() => new Map(projects.map((p, i) => [p.key, `project-row-${i}`])), [projects]);
  // A column head that sorts the list by it: a button, and the column says which way it runs.
  const head = (key: SortKey, label: string, source?: string, className?: string, sourceClass?: string) => {
    const sorted = sort.key === key;
    return (
      <th
        scope="col"
        className={cn(
          // Sticks to the top of the window while the projects scroll under it; the lines between the heads are drawn as
          // shadows, so they stick with it (collapsed borders stay behind).
          "sticky-head sticky top-[var(--bar)] z-[1] whitespace-normal bg-card px-3 py-2.5 text-left align-middle font-medium text-note text-ink-3",
          "shadow-[inset_0_-1px_0_var(--line)]",
          className,
        )}
        aria-sort={sorted ? (sort.descending ? "descending" : "ascending") : undefined}
      >
        <button
          type="button"
          className="sort inline-flex cursor-pointer items-center gap-1 rounded-[4px] border-0 bg-transparent p-0 font-medium text-inherit hover:bg-transparent hover:text-ink [.num_&]:flex-row-reverse"
          onClick={() => glide(() => sortBy(key), glides)}
          // Where its figures are from, for who asks.
          title={[fill(t.list.sortBy, { column: label }), source].filter(Boolean).join(" · ")}
        >
          {label}
          <Icon
            name={sorted ? (sort.descending ? "sortDown" : "sortUp") : "sortBoth"}
            size={13}
            className={cn("sort-icon", sorted ? "text-ink" : "text-ink-3 opacity-55")}
          />
        </button>
        {source ? (
          <span className={cn(sourceClass ? "th-source mt-px block font-normal text-note text-ink-3" : "sr-only", sourceClass)}>
            {source}
          </span>
        ) : null}
      </th>
    );
  };
  // Where the work area hides a money column, the list says it is sorted by it (the same widths as below).
  const hiddenSort = sort.key === "revenue" ? HIDES.revenue : sort.key === "invoiced" ? HIDES.invoiced : null;

  const closeAMonth = (
    <QuietButton
      ref={closeButton}
      className="close-month mr-1 ml-auto shrink-0"
      // Not disabled while a close is made: the focus comes back here when the dialog closes, and a
      // disabled button would drop it to the page (the audit of 2026-12-21, money 4).
      aria-disabled={closing.busy || undefined}
      onClick={() => {
        if (closing.busy) return;
        setCloseAsked(true);
        setCloseOpen(true);
      }}
    >
      <Icon name="check" size={14} />
      {t.closes.close}
    </QuietButton>
  );

  return (
    <section className={asking ? "view asking" : "view"}>
      <div className={PAGE_BODY}>
        {/* The title alone: what the projects come to is said above the tabs, and how many each tab holds on the tab. */}
        <PageHead
          title={t.app.projects}
          // On a phone the search grows beside Eksportér, where it stood alone on the right with Eksportér under it (the
          // audit of 2026-12-21, shell 11).
          actionsClassName={!tiles || finding || query !== "" ? "@max-[520px]/work:w-full" : undefined}
          actions={
            <>
              {projects.length > 0 && tiles && !finding && query === "" ? (
                // On a phone the search is its icon until it is asked for.
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label={t.list.search}
                  className="find size-[44px] bg-card text-ink-2 hover:bg-card min-[900px]:hidden dark:hover:bg-card"
                  onClick={() => {
                    flushSync(() => setFinding(true));
                    searchField.current?.focus();
                  }}
                >
                  <Icon name="search" size={18} />
                </Button>
              ) : null}
              {projects.length > 0 ? (
                <div
                  className={cn(
                    tiles && !finding && query === "" && "max-[900px]:hidden",
                    "search relative flex items-center @max-[520px]/work:min-w-0 @max-[520px]/work:flex-[1_1_10rem]",
                  )}
                >
                  <Icon name="search" size={15} className="pointer-events-none absolute left-2.5 text-ink-3" />
                  <Input
                    ref={searchField}
                    type="search"
                    value={query}
                    placeholder={t.list.search}
                    aria-label={t.list.search}
                    onChange={(e) => setQuery(e.target.value)}
                    onFocus={() => setSearching(true)}
                    onBlur={() => {
                      setSearching(false);
                      setFinding(false);
                    }}
                    // From the search, the keyboard goes straight to what it found (the audit of 2026-12-20, S11): Enter
                    // opens the first project found, ArrowDown goes to it in the list.
                    onKeyDown={(e) => {
                      const first = shown[0];
                      if (!first || e.nativeEvent.isComposing) return;
                      if (e.key === "Enter" && query.trim() !== "") {
                        e.preventDefault();
                        open(first.key);
                      } else if (e.key === "ArrowDown") {
                        e.preventDefault();
                        e.currentTarget.closest("main")?.querySelector<HTMLElement>(".row-link, li > .tile")?.focus();
                      }
                    }}
                    className={cn(
                      "h-8 w-[250px] bg-[var(--field-bg)] pl-8 text-body shadow-none placeholder:text-ink-3 dark:bg-[var(--field-bg)] @max-[720px]/work:w-[200px] @max-[520px]/work:w-full",
                      query.trim() !== "" && "pr-[76px]",
                    )}
                  />
                  {/* How many the search found, of how many (the QC of 2026-12-20: the page said every project while
                      the list showed four). A status, so a screen reader hears it change. */}
                  <span role="status" className="pointer-events-none absolute right-8 text-note text-ink-3 tabular-nums">
                    {query.trim() !== "" ? fill(t.list.found, { count: shown.length, total: projects.length }) : ""}
                  </span>
                </div>
              ) : null}
              {projects.length > 0 && loaded.data ? (
                // The projects as shown: the filter and the search apply.
                <span className={list ? "contents" : "flex items-center gap-1 max-[900px]:hidden"}>
                  {!list && closeOffered ? closeAMonth : null}
                  <ExportButton
                    below
                    t={t}
                    lang={lang}
                    words={() => [t.export.projects]}
                    report={async () => {
                      // The export's code and words load when it is asked for, not with the list.
                      const [{ onlySome, portfolioReport }, words] = await Promise.all([import("../lib/export.ts"), loadDesktopUi(lang)]);
                      const { leftIn, saidLeft } = await import("../lib/grid-left.ts");
                      return saidLeft(
                        words,
                        "projects",
                        portfolioReport(
                          words,
                          leftIn("projects", shown, (p) => p.key),
                          loaded.data?.retrievedAt ?? null,
                          shownOnly(onlySome),
                          lang,
                          exportPhaseOf(t, lang, phasing),
                        ),
                      );
                    }}
                  />
                </span>
              ) : null}
              {/* Only with projects to ask about. */}
              {projects.length > 0 && capabilities.ai ? (
                <QuietButton ref={askButton} onClick={() => setAsking((a) => !a)} aria-expanded={asking}>
                  <Icon name="ask" size={15} />
                  {t.ai.ask}
                </QuietButton>
              ) : null}
              {projects.length > 0 ? <LookPicker t={t} look={look} set={setLook} /> : null}
              <FreshButton t={t} lang={lang} />
            </>
          }
        />
        {closeAsked && loaded.data ? (
          <LoadBoundary t={t} resetKey="close-month" compact>
            <Suspense fallback={null}>
              <CloseMonthDialog
                t={t}
                lang={lang}
                data={loaded.data}
                closing={closing}
                editsProblem={editing.problem}
                open={closeOpen}
                setOpen={setCloseOpen}
                returnTo={closeButton}
              />
            </Suspense>
          </LoadBoundary>
        ) : null}
        {session && loaded.data ? (
          <LoadBoundary t={t} resetKey="first-steps" compact>
            <Suspense fallback={null}>
              <FirstSteps t={t} lang={lang} session={session} data={loaded.data} toSettings={toSettings} onShown={setStepsShown} />
            </Suspense>
          </LoadBoundary>
        ) : null}
        {/* The answer first, in solid ink, said to a screen reader as it changes; empty (and of no height) where the tab and
            the phase leave no project, whose own line then speaks. */}
        {projects.length > 0 ? (
          <Answer live className={cn("projects-says empty:mb-0", tiles && "sr-only")}>
            {says}
          </Answer>
        ) : null}
        {loaded.data && projects.length > 0 && list ? (
          <PortfolioFigures t={t} lang={lang} totals={loaded.data.totals} rows={projects} />
        ) : null}
        {/* "No projects yet" only when the list was read: a read that failed has its own banner, not an empty list. While
            the first read runs, the page holds its shape, quietly, and says what it is reading; on a reload it stays calm. */}
        {projects.length === 0 && loaded.loading && loaded.data === null && loaded.error === null ? (
          <ListLoading t={t} />
        ) : projects.length === 0 && loaded.error === null && loaded.data ? (
          // Kom i gang, where shown, already says what is needed.
          stepsShown ? null : (
            <FirstRun t={t} data={loaded.data} toSettings={toSettings} />
          )
        ) : projects.length === 0 && loaded.error !== null ? (
          // A read that failed: the banner says why and offers to try again; the page stays calm.
          <div className={cn(EMPTY, "not-read flex flex-wrap items-center justify-center gap-x-2 gap-y-1")}>
            <Ring className="size-4 text-ink-3" />
            <span>{t.list.notRead}</span>
            <button type="button" className={LINK} onClick={toSources}>
              {t.toFix.seeSources}
            </button>
          </div>
        ) : projects.length === 0 ? null : tiles ? (
          <>
            {shown.length === 0 ? (
              <p className={cn(EMPTY, "search-no-match")}>
                {fill(t.list.noMatch, { query })}{" "}
                <button
                  type="button"
                  className={LINK}
                  onClick={() => {
                    setQuery("");
                    choose("all");
                  }}
                >
                  {t.tiles.clear}
                </button>
              </p>
            ) : null}
            <ProjectsTiles
              t={t}
              lang={lang}
              projects={projects}
              shown={shown}
              chips={tabs.map((tab) => (tab.key === "all" ? tab : { ...tab, icon: FILTER_ICON[tab.key], tone: TAB_TONE[tab.key] }))}
              counts={counts}
              filter={filter}
              choose={choose}
              open={open}
              orgId={session?.orgId ?? null}
            />
          </>
        ) : look === "grid" ? (
          <LoadBoundary t={t} resetKey="projects-grid">
            <Suspense fallback={<GridComing />}>
              <ProjectsGrid
                t={t}
                lang={lang}
                projects={projects}
                shown={shown}
                phasing={phasing}
                open={open}
                session={session}
                tools={
                  <FilterTabs
                    label={t.filter.label}
                    tabs={tabs.map((tab) => (tab.key === "all" ? tab : { ...tab, icon: FILTER_ICON[tab.key], tone: TAB_TONE[tab.key] }))}
                    counts={counts}
                    chosen={filter}
                    choose={choose}
                    back
                  />
                }
              />
            </Suspense>
          </LoadBoundary>
        ) : (
          // biome-ignore lint/a11y/noStaticElementInteractions: the keys are for the rows' own buttons in it, and the bar's.
          <div onKeyDown={picked.keys}>
            <Panel as="div" className="list panel overflow-clip">
              <div className="toolbar flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-border border-b py-2 pr-2 pl-[16px]">
                <FilterTabs
                  label={t.filter.label}
                  tabs={tabs.map((tab) => (tab.key === "all" ? tab : { ...tab, icon: FILTER_ICON[tab.key], tone: TAB_TONE[tab.key] }))}
                  counts={counts}
                  chosen={filter}
                  choose={(f) => glide(() => choose(f), glides)}
                  // Escape on a tab puts the list back: every project (the Same Marks Rule's way back).
                  back
                />
                {/* The line under the tabs, so the tabs keep the whole row (five fit a 900px window): the phase filter, once the
                  phases are read, and Afslut måned at its right, once the closes are read. A month is closed here, beside the
                  projects it closes; in the page's head its actions would no longer fit beside the title at 1280px. */}
                {phasing.problem === null || closeOffered ? (
                  // It wraps where the filter and Afslut måned don't both fit (at 320px the button was cut at the panel's edge).
                  <div className="toolbar-under flex basis-full flex-wrap items-center gap-2 @min-[1140px]/work:basis-auto">
                    {phasesShown ? (
                      <LoadBoundary t={t} resetKey="phase-filter" compact>
                        {/* As large as the filter, so nothing moves when it comes: a row of its own, it put Afslut måned on a
                          second line and the list jumped 40px under the pointer. */}
                        <Suspense
                          fallback={<div className="phase-filter h-8 w-[169px] pointer-coarse:h-11 @min-[1080px]/work:w-[135px]" />}
                        >
                          <PhaseFilterSelect
                            t={t}
                            lang={lang}
                            value={phaseFilter}
                            counts={byPhase}
                            onChange={(f) => glide(() => choosePhase(f), glides)}
                          />
                        </Suspense>
                      </LoadBoundary>
                    ) : phasing.problem === null ? (
                      // The phases are still being read: their filter's place, so the list doesn't move when they come.
                      <div aria-hidden="true" className="h-8 w-[169px] pointer-coarse:h-11 @min-[1080px]/work:w-[135px]" />
                    ) : null}
                    {closeOffered ? closeAMonth : null}
                  </div>
                ) : null}
                {hiddenSort ? (
                  // Sorted by a column a narrow work area hides: then this says so, and how to go back (shown only where
                  // that column is hidden, by the same container query).
                  <p className={cn("sort-note m-0 hidden basis-full px-2 pt-0.5 pb-1 text-note text-ink-3", hiddenSort.note)}>
                    {fill(sort.descending ? t.list.sortedByLargest : t.list.sortedBySmallest, {
                      column: sort.key === "revenue" ? t.columns.revenue : t.columns.invoiced,
                    })}{" "}
                    <button type="button" className={LINK} onClick={() => sortBy("number")}>
                      {t.list.sortByNumber}
                    </button>
                  </p>
                ) : null}
              </div>
              {shown.length === 0 && phaseFilter !== "all" && byPhase[phaseFilter] === 0 ? (
                // Narrowed to a phase no project at all is in: said, with the way back to every phase.
                <p className={cn(EMPTY, "phase-no-match")}>
                  {phaseFilter === "none" ? t.phases.noneMatch : fill(t.phases.noMatch, { phase: phaseFilterLabel(t, lang, phaseFilter) })}{" "}
                  <button type="button" className={LINK} onClick={() => choosePhase("all")}>
                    {t.phases.showAll}
                  </button>
                </p>
              ) : shown.length === 0 && query.trim() !== "" && phaseFilter !== "all" ? (
                // The search and the phase together leave none: said, with the way back to every phase, since the phase may be
                // what hides the match (the QA run of 2026-12-18).
                <p className={cn(EMPTY, "phase-no-match")}>
                  {fill(t.phases.noMatchSearch, { query })}{" "}
                  <button type="button" className={LINK} onClick={() => choosePhase("all")}>
                    {t.phases.showAll}
                  </button>
                </p>
              ) : shown.length === 0 && query.trim() !== "" ? (
                // The search emptied it: the search's own line, with the way back (the audit of 2026-12-21, shell 11).
                <p className={cn(EMPTY, "search-no-match")}>
                  {fill(t.list.noMatch, { query })}{" "}
                  <button
                    type="button"
                    className={LINK}
                    onClick={() => {
                      setQuery("");
                      searchField.current?.focus();
                    }}
                  >
                    {t.list.clearSearch}
                  </button>
                </p>
              ) : shown.length === 0 && phaseFilter !== "all" ? (
                // The tab and the phase together leave none: said, with the way back to every phase.
                <p className={cn(EMPTY, "phase-no-match")}>
                  {fill(t.phases.noMatchTab, { tab: tabs.find((tab) => tab.key === filter)?.label ?? filter })}{" "}
                  <button type="button" className={LINK} onClick={() => choosePhase("all")}>
                    {t.phases.showAll}
                  </button>
                </p>
              ) : shown.length === 0 ? (
                <p className={EMPTY}>{fill(t.list.noMatch, { query })}</p>
              ) : (
                // Positioned, so the screen-reader text in its cells (absolute) is clipped with them rather than widening the
                // page. It never scrolls sideways (the work area's columns give way first), so its header sticks.
                <div className="relative overflow-x-visible">
                  {/* A fixed layout: the table is always exactly its panel's width, whatever the names, amounts, language or
                    the window's width. Number, the amounts and status have widths of their own, budget used a share, and
                    the name the rest, cut with an ellipsis; figures and status words wrap rather than push it wider. */}
                  <table className="list-table w-full table-fixed border-collapse text-body">
                    <caption className="sr-only">{`${t.list.caption} ${t.list.rounded}`}</caption>
                    <thead>
                      <tr>
                        {head("number", t.columns.number, undefined, "col-number w-[64px] pr-2 pl-5")}
                        {head("name", t.columns.name)}
                        {/* Not a sort: the phase is filtered by, beside the tabs. */}
                        <th
                          scope="col"
                          className={cn(
                            "sticky-head sticky top-[var(--bar)] z-[1] whitespace-normal bg-card px-3 py-2.5 text-left align-middle font-medium text-note text-ink-3",
                            "shadow-[inset_0_-1px_0_var(--line)]",
                            "col-phase w-[120px]",
                            PHASE_COLUMN,
                          )}
                        >
                          {t.phases.column}
                        </th>
                        {head(
                          "revenue",
                          t.columns.revenue,
                          t.source.budgetark,
                          cn("num optional col-money w-[136px] text-right", HIDES.revenue.cell),
                        )}
                        {head("used", t.columns.budgetUsed, `${t.source.economic} · ${t.source.budgetark}`, "col-used w-[27%]")}
                        {head(
                          "invoiced",
                          t.columns.invoiced,
                          t.source.economic,
                          cn("num optional col-money w-[136px] text-right", HIDES.invoiced.cell),
                        )}
                        {head("status", t.columns.status, t.phases.column, "col-status w-[160px]", PHASE_UNDER)}
                      </tr>
                    </thead>
                    <tbody className="[&>tr+tr>*]:border-border [&>tr+tr>*]:border-t">
                      {shown.map((p, i) => (
                        <tr
                          key={p.key}
                          data-glide={glideNames.get(p.key)}
                          data-pick={p.key}
                          onClick={pressRow(picked, p.key, () => open(p.key))}
                          data-enter={searching && i === 0 && query.trim() !== "" ? "" : undefined}
                          className={cn(
                            "relative cursor-pointer data-[enter]:bg-hover data-[enter]:shadow-[inset_3px_0_0_var(--accent)]",
                            pickedRow(picked, p.key),
                          )}
                        >
                          <td className="number w-auto whitespace-nowrap py-3 pr-3 pl-5 align-middle text-ink-3 tabular-nums">
                            <PickBox
                              t={pickWord}
                              picked={picked}
                              id={p.key}
                              name={p.name || p.number}
                              className="absolute top-1/2 left-[3px] -translate-y-1/2 pointer-coarse:hidden @max-[699px]/work:hidden"
                            />
                            {p.number}
                          </td>
                          <th scope="row" className="name min-w-0 px-3 py-3 text-left align-middle font-normal">
                            <button
                              type="button"
                              className={cn(
                                "row-link block max-w-full cursor-pointer border-0 bg-transparent p-0 text-left font-medium text-ink",
                                // A row reached from the keyboard stops below the stuck header, its ring clear of the
                                // window's bottom edge. A long name takes two lines rather than lose its end, at every
                                // width: with Solgt and Faktureret shown, the column is narrow at 1280px too (review of #101).
                                "scroll-mt-[72px] scroll-mb-2 line-clamp-2 whitespace-normal",
                              )}
                              title={p.name || p.number}
                            >
                              {/* Its own colour, as wherever else it is drawn. */}
                              <span
                                aria-hidden="true"
                                className="mr-2 inline-block size-[9px] rounded-full"
                                style={{ background: `var(--project-${colours.get(p.number) ?? 0})` }}
                              />
                              {p.name || p.number}
                            </button>
                          </th>
                          <td
                            className={cn(
                              "phase-cell whitespace-normal px-3 py-3 align-middle text-body hyphens-auto [overflow-wrap:anywhere]",
                              PHASE_COLUMN,
                            )}
                          >
                            <PhaseText t={t} lang={lang} phasing={phasing} number={p.number} />
                          </td>
                          <td className={cn(CELL_MONEY, HIDES.revenue.cell)}>
                            <Amount t={t} lang={lang} figure={p.revenue} expected="budgetark" />
                          </td>
                          <td className={CELL_BAR}>
                            <BudgetBar
                              t={t}
                              lang={lang}
                              part={p.costToDate}
                              whole={p.costBudget}
                              rest={p.budgetLeft}
                              restLabel={t.bar.left}
                              expected="economic"
                              drawKey={`list ${p.key}`}
                              // What is spent, in costs' colour as in every chart (the audit of 2026-12-21, charts 8).
                              tone="cost"
                            />
                            {/* Edits made for another project of the number aren't used until kept: said, in amber with its
                              icon, so the figures beside them aren't taken to hold them. */}
                            <OtherProjectNote t={t} row={p} />
                            {/* A budget edited in Omnie says so, with the Budgetark's own beside it. */}
                            {p.costBudget.state === "known" &&
                            p.costBudget.source === "omnie" &&
                            p.adjusted?.sheetCostBudget.state === "known" ? (
                              <p className="bar-edited m-0 mt-[5px] text-note text-ink-3 tabular-nums">
                                <span className={TAG}>{t.adjust.tag}</span>
                                {/* A no-break space: WebKit (the Mac app's webview) drops a plain one alone in a hidden span, and its text ran
                                  the tag into the figure ("Justeret i Omnie250.000"). */}
                                <span className="sr-only">{"\u00a0"}</span>
                                {fill(t.adjust.both, {
                                  amount: formatAmount(lang, p.costBudget.amount),
                                  sheet: formatAmount(lang, p.adjusted.sheetCostBudget.amount),
                                })}
                              </p>
                            ) : null}
                          </td>
                          <td className={cn(CELL_MONEY, HIDES.invoiced.cell)}>
                            <Amount t={t} lang={lang} figure={p.invoiced} expected="economic" />
                          </td>
                          <td className="status-cell whitespace-normal px-3 py-3 align-middle [&_.status]:whitespace-normal">
                            <StatusBadge t={t} status={p.status} />
                            {/* What needs fixing, in words under the status, so it is seen at a glance and read by a screen reader
                              with the row, not only in a hover title a keyboard never reaches (the critique of 2026-12-13). */}
                            {p.status === "needs-attention" && p.plan?.problems[0] ? (
                              <span className="status-reason mt-[5px] block text-note text-ink-3 leading-[1.3] hyphens-auto [overflow-wrap:anywhere]">
                                {/* A separator for a screen reader, which otherwise runs the status into the reason. */}
                                <span className="sr-only">{":\u00a0"}</span>
                                {problemText(lang, p.plan.problems[0])}
                              </span>
                            ) : null}
                            {/* A project whose forecast can't be worked out because the commitments aren't known says so, rather
                              than look like one heading for no loss (the second review of #47). Still being read, only once
                              that has taken a second: said for a moment on every row, it made the list jump. */}
                            {p.plan &&
                            p.commitments &&
                            "unknown" in p.commitments &&
                            // One that has ended counts nothing on order.
                            !(isClosed(p) && p.costToDate.state === "known") &&
                            (late || p.commitments.unknown !== "commitments-not-read") ? (
                              <span className="status-forecast-unknown mt-[5px] block text-note text-warn leading-[1.3] hyphens-auto [overflow-wrap:anywhere]">
                                <span className="sr-only">{":\u00a0"}</span>
                                {t.commitments.listUnknown[p.commitments.unknown]}
                              </span>
                            ) : null}
                            {losses.has(p.key) ? (
                              <span className="status-forecast neg mt-[5px] flex items-start gap-[5px] text-note text-bad leading-[1.3] tabular-nums">
                                <Icon name="over" size={13} className="mt-[1px] shrink-0" />
                                {/* A long amount breaks where it must rather than leave the cell (the layout sweep's 12 digits). */}
                                <span className="min-w-0 [overflow-wrap:anywhere]">
                                  <span className="sr-only">{":\u00a0"}</span>
                                  {fill(isClosed(p) ? t.list.loss : t.list.expectedLoss, {
                                    amount: formatMoney(lang, losses.get(p.key) ?? "0", "DKK"),
                                  })}
                                </span>
                              </span>
                            ) : null}
                            {/* Worse than at the last monthly close: by how much, and since which close. */}
                            {slipped.has(p.key) && last ? (
                              <span className="status-close-worse mt-[5px] flex items-start gap-[5px] text-note text-warn leading-[1.3] tabular-nums">
                                <Icon name="attention" size={13} className="mt-[1px] shrink-0" />
                                <span className="min-w-0 [overflow-wrap:anywhere]">
                                  <span className="sr-only">{":\u00a0"}</span>
                                  {fill(t.closes.listWorse, {
                                    amount: formatMoney(lang, slipped.get(p.key) ?? "0", "DKK"),
                                    month: formatMonth(lang, last.period),
                                  })}
                                  {/* A later month whose file can't be read may hold the real last close: said with the note. */}
                                  {unreadableLater !== null ? (
                                    <span className="status-close-later-unreadable block">
                                      {fill(t.closes.laterUnreadable, {
                                        unreadable: formatMonth(lang, unreadableLater),
                                        month: formatMonth(lang, last.period),
                                      })}
                                    </span>
                                  ) : null}
                                </span>
                              </span>
                            ) : null}
                            {/* Where the work area has no room for the phase's column, the phase under the status. */}
                            {phasing.ready || phasing.problem ? (
                              <span className={cn("phase-under mt-[5px] text-note hyphens-auto [overflow-wrap:anywhere]", PHASE_UNDER)}>
                                {/* A no-break space: WebKit (the Mac app's webview) drops a plain one at the end of a hidden span,
                                  and a screen reader then read "Fase:Udførelse". */}
                                <span className="sr-only">{`${t.phases.column}:\u00a0`}</span>
                                <PhaseText t={t} lang={lang} phasing={phasing} number={p.number} />
                              </span>
                            ) : (
                              // Still being read: the line's place.
                              <span aria-hidden="true" className={cn("mt-[5px] text-note", PHASE_UNDER)}>
                                {"\u00a0"}
                              </span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Panel>
            {/* Beside the card, not in it: it hangs from the list's foot, where the card's edge cut it off. */}
            {barAsked && loaded.data ? (
              <LoadBoundary t={t} resetKey="projects-bar" compact>
                <Suspense fallback={null}>
                  <ProjectsBar
                    t={t}
                    lang={lang}
                    picked={picked}
                    shown={shown}
                    phasing={phasing}
                    session={session}
                    retrievedAt={loaded.data.retrievedAt}
                  />
                </Suspense>
              </LoadBoundary>
            ) : null}
          </div>
        )}
      </div>
      {asking && projects.length > 0 ? (
        <LoadBoundary t={t} resetKey="ask" compact>
          <Suspense fallback={null}>
            <AskPanel
              t={t}
              lang={lang}
              close={() => {
                setAsking(false);
                askButton.current?.focus();
              }}
              edited={adjustedCount(projects) > 0}
            />
          </Suspense>
        </LoadBoundary>
      ) : null}
    </section>
  );
}
