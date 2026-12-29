import { addDays, LOST_REASONS, QUOTE_SOURCES, QUOTE_STAGES, type QuoteStage } from "@omnie/finance";
import { type DesktopUi, fill, formatAmount, formatMonth, formatPercent, type Lang } from "@omnie/localization";
import { type CSSProperties, type DragEvent, type KeyboardEvent, type ReactNode, Suspense, useEffect, useMemo, useState } from "react";
import { DoneBar } from "../components/done-bar.tsx";
import { EmptyForRole, EmptyPlace } from "../components/empty-place.tsx";
import { FindBar } from "../components/find-bar.tsx";
import { GridComing } from "../components/grid-coming.tsx";
import { ANSWER_ROW, Answer, LINK, PAGE_BODY, PageHead } from "../components/page.tsx";
import { ChartKey, KpiStrip, Panel, PanelHead, QuietButton, Reading, Readout } from "../components/panel.tsx";
import { type PickAction, PickBar, PickBox } from "../components/pick.tsx";
import { PieceRing } from "../components/piece-ring.tsx";
import { CountTile } from "../components/record-tiles.tsx";
import { Segment, Segmented } from "../components/segmented.tsx";
import { Tile } from "../components/tile.tsx";
import { Button } from "../components/ui/button.tsx";
import { ExportButton, KPI_NOTE } from "../components.tsx";
import { Icon, type IconName } from "../icons.tsx";
import { position, type Scale, scaleFor } from "../lib/chart.ts";
import { useCompact } from "../lib/compact.ts";
import { headlineAmount, headlineMoney } from "../lib/finances.ts";
import type { FindIn } from "../lib/find.ts";
import { leftIn, saidLeft } from "../lib/grid-left.ts";
import { gridFirst, shownLook, useListed } from "../lib/look.ts";
import { localToday } from "../lib/phases.ts";
import { type Begun, type Picked, pressRow, usePicked } from "../lib/picked.ts";
import {
  figuresOf,
  inStage,
  monthsOf,
  movedTo,
  quotesReport,
  reasonsOf,
  type Sale,
  type SalesMonth,
  sourcesOf,
  totalOf,
} from "../lib/quotes.ts";
import { mayApprove, mayWrite, type Records, recordsHere } from "../lib/records.ts";
import { choices, personName, type Responsibles, useResponsible } from "../lib/responsible.ts";
import { saveReport } from "../lib/save-report.ts";
import { useFind } from "../lib/use-find.ts";
import { cn } from "../lib/utils.ts";
import { draftKey, keptDrafts } from "./calculation-editor.tsx";
import { QuoteActs, QuoteFields, QuoteLine, QuoteTo, type SalesHand, StageMark, useSales, WhyLost } from "./quote-card.tsx";
import { amount, failureText } from "./record-words.tsx";
import { retryable } from "./retryable.ts";
import {
  BOTTOM,
  barPath,
  Grid,
  Halves,
  HEIGHT,
  LEFT,
  MonthTick,
  monthTicks,
  num,
  roomForHalves,
  TOP,
  useMonth,
  useWidth,
} from "./stade-chart.tsx";

/** The grid, loaded when it is shown: a phone never asks for it. */
const QuotesGrid = retryable(() => import("./quotes-grid.tsx").then((m) => ({ default: m.QuotesGrid })));

// Tilbud: the sales pipeline (the owner, 2026-12-22: "way nicer sales experience", and "my eyes dont know where to go").
// One sentence, then every quote in one line where it stands, moved by a press or by dragging it over. The same quotes as a
// board, or as figures: what was won and lost, why, and where the jobs come from. A quote is a calculation and opens it;
// nothing is typed twice. On a phone the board's four stages are one at a time.

/** The ways to see the quotes: a grid worked in as a sheet is, where there is room for one; where each
 * stands as a tile, with one stage's quotes under them; every one in a list; a board; or the year's figures; the last one chosen
 * is remembered on this device. */
const VIEWS = ["grid", "tiles", "list", "board", "figures"] as const;
type View = (typeof VIEWS)[number];
const VIEW_ICON = { grid: "grid", tiles: "tiles", list: "projects", board: "chartColumn", figures: "keyFigures" } as const satisfies Record<
  View,
  IconName
>;
const VIEW_KEY = "omnie.quotes.view";
function viewAsLeft(): View {
  const first = gridFirst() ? "grid" : "tiles";
  try {
    const kept = localStorage.getItem(VIEW_KEY);
    return VIEWS.find((v) => v === kept) ?? first;
  } catch {
    return first;
  }
}

/** Shown of a stage before it is asked for all of them. */
const FEW = 5;

export function QuotesView({
  t,
  lang,
  orgId,
  role,
  waiting = false,
  open,
  add,
}: {
  t: DesktopUi;
  lang: Lang;
  /** The organization whose quotes are shown; null in the demo. */
  orgId: string | null;
  role: string | null;
  /** Who is signed in isn't known yet: the records are asked for once it is. */
  waiting?: boolean;
  /** Opens a calculation. */
  open: (calculation: string) => void;
  /** Starts a new one. */
  add: () => void;
}) {
  const q = t.quotes;
  const [records, setRecords] = useState<Records | null | undefined>(undefined);
  const hand = useSales(t, lang, records ?? null);
  const { read, load } = hand;
  useEffect(() => {
    if (waiting) return;
    let live = true;
    void recordsHere(orgId).then((r) => {
      if (live) setRecords(r);
    });
    return () => {
      live = false;
    };
  }, [orgId, waiting]);
  useEffect(() => {
    void load();
  }, [load]);

  const writes = mayWrite(role, "quote");
  const today = localToday();
  const all = read.state === "ready" ? read.sales : NONE_YET;
  const who = useResponsible({ orgId, role, off: waiting }, t.responsible.title);
  const inside = useMemo(() => quotesInside(t, who ?? null), [t, who]);
  const { find, set: setFind, shown: sales } = useFind("quotes", all, inside, (s) => s.head.id);
  const begun = useState(false);
  const ready = read.state === "ready";
  /** The stage shown where there is room for one. */
  const [picked, setPicked] = useState<QuoteStage>("sent");
  /** The quote dragged, and the stage it is over. */
  const [dragged, setDragged] = useState<string | null>(null);
  const [over, setOver] = useState<Group | null>(null);
  const [chosenView, setView] = useState<View>(viewAsLeft);
  const compact = useCompact();
  const view: View = chosenView === "grid" && compact ? "tiles" : chosenView;
  const listed = useListed(view);
  const show = (next: View) => {
    setView(next);
    try {
      localStorage.setItem(VIEW_KEY, next);
    } catch {
      // Not remembered, then.
    }
  };
  const dragOver = (at: Group): Dragging => ({
    dragged,
    over: over === at,
    start: setDragged,
    enter: () => setOver(at),
    end: () => {
      setDragged(null);
      setOver(null);
    },
    drop: () => {
      const stage = at === "due" ? "sent" : at;
      const sale = sales.find((s) => s.head.id === dragged);
      if (sale && sale.stage !== stage) hand.move(sale, stage);
    },
  });
  // Begun and not saved yet: no record, so no stage, but said, or it looks lost (the audit of 2026-12-22).
  const fresh = [...keptDrafts().values()].filter((d) => d.opened.kind === "new");
  // The group under the tiles: the one pressed while it has something, else the first that has.
  const [group, setGroup] = useState<Group | null>(null);
  const has = (g: Group) => inGroup(sales, g).length > 0;
  const at = group !== null && has(group) ? group : (GROUPS.find(has) ?? null);
  const totals = QUOTE_STAGES.map((stage) => totalOf(inStage(sales, stage)));
  const largest = totals.reduce((a, b) => (b.gt(a) ? b : a), totals[0] as (typeof totals)[number]);

  return (
    <div className={cn(PAGE_BODY, "quotes pb-20")}>
      <PageHead
        title={q.title}
        actions={
          <>
            {all.length > 0 ? (
              <>
                <Segmented label={q.views.label}>
                  {VIEWS.filter((v) => shownLook(v, listed, compact)).map((v) => (
                    <Segment key={v} pressed={view === v} aria-label={q.views[v]} title={q.views[v]} onClick={() => show(v)}>
                      <Icon name={VIEW_ICON[v]} size={16} />
                    </Segment>
                  ))}
                </Segmented>
                <ExportButton
                  below
                  t={t}
                  lang={lang}
                  words={() => [q.export.fileWord]}
                  report={() =>
                    saidLeft(
                      t,
                      "quotes",
                      quotesReport(
                        q,
                        leftIn("quotes", sales, (s) => s.head.id),
                      ),
                    )
                  }
                />
              </>
            ) : null}
            {writes && records ? (
              <Button type="button" size="sm" onClick={add}>
                <Icon name="plus" />
                {q.add}
              </Button>
            ) : null}
          </>
        }
      />
      {records === null ? (
        <p className="banner note m-0" role="note">
          {q.notHere}
        </p>
      ) : read.state === "failed" ? (
        <p className="banner critical" role="alert">
          {failureText(t, read.failure, "quote")}{" "}
          <button type="button" className={LINK} onClick={() => void load()}>
            {t.app.tryAgain}
          </button>
        </p>
      ) : !ready ? (
        <Reading>{q.reading}</Reading>
      ) : all.length === 0 && fresh.length === 0 ? (
        <Panel>
          {writes ? <EmptyPlace icon="quote" says={q.noneWrite} /> : <EmptyForRole t={t} icon="quote" says={q.none} who="sell" />}
        </Panel>
      ) : (
        <>
          {read.cut ? <p className="banner note">{q.cut}</p> : null}
          <div className={ANSWER_ROW}>
            {view === "figures" ? null : <Says t={t} lang={lang} sales={sales} today={today} quiet={view === "tiles"} />}
            {all.length > 0 ? (
              <FindBar
                t={t}
                rows={all}
                shown={sales.length}
                inside={inside}
                find={find}
                set={setFind}
                pick={view === "list" || view === "tiles" ? begun : undefined}
              />
            ) : null}
          </div>
          {fresh.length > 0 ? (
            <ul className="quotes-unsaved m-0 mb-4 grid list-none gap-1 p-0 text-body">
              {fresh.map((d) => (
                <li key={draftKey(d.opened)} className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <button type="button" className={LINK} onClick={() => open(draftKey(d.opened))}>
                    {d.working.title.trim() || t.calculation.newTitle}
                  </button>
                  <span className="text-ink-3">{t.calculation.newDraft}</span>
                </li>
              ))}
            </ul>
          ) : null}
          {all.length > 0 && sales.length === 0 ? (
            <Panel>
              <p className="m-0 px-6 py-14 text-center text-ink-3">{t.find.none}</p>
            </Panel>
          ) : null}
          {view === "grid" ? (
            <Suspense fallback={<GridComing />}>
              <QuotesGrid t={t} lang={lang} sales={sales} hand={hand} writes={writes} open={open} orgId={orgId} role={role} />
            </Suspense>
          ) : null}
          {view === "tiles" && at !== null ? (
            <StageTiles t={t} lang={lang} sales={sales} at={at} choose={setGroup} drag={dragOver} />
          ) : null}
          {view === "list" || view === "tiles" ? (
            <List
              t={t}
              lang={lang}
              sales={sales}
              hand={hand}
              writes={writes}
              approves={mayApprove(role)}
              open={open}
              drag={dragOver}
              only={view === "tiles" ? at : null}
              whole={sales.length < all.length}
              who={who ?? null}
              begun={begun}
            />
          ) : view === "grid" ? null : view === "board" ? (
            <>
              {/* Where there is room for one stage at a time: the four as tabs. */}
              <div role="tablist" aria-label={q.title} className="mb-3 hidden grid-cols-4 gap-1.5 @max-[620px]/work:grid">
                {QUOTE_STAGES.map((stage) => (
                  <button
                    key={stage}
                    type="button"
                    role="tab"
                    id={`stage-${stage}`}
                    aria-selected={picked === stage}
                    aria-controls={`quotes-${stage}`}
                    onClick={() => setPicked(stage)}
                    className="grid min-h-11 cursor-pointer place-items-center rounded-lg border border-border bg-surface px-1 py-1.5 text-body text-ink-2 leading-tight aria-selected:border-ink aria-selected:font-semibold aria-selected:text-ink"
                  >
                    {q.stages[stage]}
                    <span className="text-note text-ink-3 tabular-nums">{inStage(sales, stage).length}</span>
                  </button>
                ))}
              </div>
              <div className="mb-4 grid grid-cols-4 items-start gap-3 @max-[620px]/work:grid-cols-1 @max-[980px]/work:grid-cols-2">
                {QUOTE_STAGES.map((stage, i) => (
                  <Stage
                    key={stage}
                    t={t}
                    lang={lang}
                    stage={stage}
                    sales={inStage(sales, stage)}
                    total={totals[i] as (typeof totals)[number]}
                    largest={largest}
                    hidden={picked !== stage}
                    hand={hand}
                    writes={writes}
                    approves={mayApprove(role)}
                    open={open}
                    drag={dragOver(stage)}
                  />
                ))}
              </div>
            </>
          ) : (
            <>
              <NumbersSay t={t} lang={lang} sales={sales} today={today} />
              <Figures t={t} lang={lang} sales={sales} today={today} />
              <div className="grid grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)] gap-x-9 gap-y-7 @max-[980px]/work:grid-cols-2 @max-[620px]/work:grid-cols-1">
                <WonLost t={t} lang={lang} months={monthsOf(sales, today)} />
                <WhyBars t={t} lang={lang} sales={sales} today={today} />
                <Bars
                  id="quotes-where"
                  title={q.where.title}
                  none={q.where.none}
                  rows={sourcesOf(sales, today).map((s) => ({
                    key: s.source ?? "unsaid",
                    name: s.source ? q.sources[s.source] : q.where.unsaid,
                    figure: fill(q.where.of, { won: s.won, all: s.won + s.lost }),
                    parts: [
                      { share: s.won, solid: true },
                      { share: s.lost, solid: false },
                    ],
                  }))}
                />
              </div>
            </>
          )}
          {view === "tiles" ? <YearPictures t={t} lang={lang} sales={sales} today={today} more={() => show("figures")} /> : null}
        </>
      )}
      <DoneBar t={t} hand={hand} />
    </div>
  );
}

function Figures({ t, lang, sales, today }: { t: DesktopUi; lang: Lang; sales: readonly Sale[]; today: string }) {
  const k = t.quotes.kpi;
  const f = figuresOf(sales, today);
  const all = f.won.count + f.lost.count;
  const figure = (label: string, value: ReactNode, note: string, attention = false, info?: string) => (
    <div className="kpi" title={info}>
      <dt className="text-body text-ink-3">{label}</dt>
      <dd
        className={cn(
          "m-0 mt-[8px] flex items-center gap-2 font-medium text-lead leading-[1.2] tracking-[-0.015em] tabular-nums",
          attention && "text-warn",
        )}
      >
        {attention ? <Icon name="attention" size={20} /> : null}
        {value}
      </dd>
      {note === "" ? null : <dd className={KPI_NOTE}>{note}</dd>}
    </div>
  );
  return (
    <KpiStrip label={k.label}>
      {figure(k.out, headlineAmount(lang, f.out.value, f.out.value), fill(k.outNote, { count: f.out.count }))}
      {figure(k.due, String(f.due), "", f.due > 0)}
      {figure(k.won, headlineAmount(lang, f.won.value, f.won.value), fill(k.wonNote, { count: f.won.count }))}
      {figure(
        k.rate,
        f.rate === null ? "–" : formatPercent(lang, f.rate.toFixed(4), 0),
        f.rate === null
          ? k.rateNone
          : f.rateByValue === null
            ? fill(k.rateNoteCount, { won: f.won.count, all })
            : fill(k.rateNote, { won: f.won.count, all, value: formatPercent(lang, f.rateByValue.toFixed(4), 0) }),
        false,
        k.info,
      )}
    </KpiStrip>
  );
}

const NONE_YET: readonly Sale[] = [];

/** What Tilbud's line finds in: its words, its price, and whose it is, where it stands and where it came from. */
function quotesInside(t: DesktopUi, who: Responsibles | null): FindIn<Sale> {
  const q = t.quotes;
  return {
    text: (s) => [s.head.title, s.number, s.customer, s.head.project],
    amount: (s) => (s.value === null ? null : Number(s.value)),
    facets: [
      { key: "stage", label: t.grid.quotes.stage, of: groupOf, name: (v) => q.groups[v as Group], order: GROUPS },
      ...(who
        ? [
            {
              key: "seller",
              label: t.responsible.seller,
              of: (s: Sale) => who.quoteSeller(s.head.id),
              name: (v: string) => personName(who.people, v, t.responsible.gone),
              none: t.responsible.none,
            },
          ]
        : []),
      { key: "customer", label: q.export.customer, of: (s) => s.customer, name: (v) => v },
      {
        key: "source",
        label: q.export.source,
        of: (s) => s.quote.source,
        name: (v) => q.sources[v as keyof typeof q.sources],
        order: QUOTE_SOURCES,
      },
    ],
  };
}
const groupOf = (s: Sale): Group => (s.stage === "sent" && s.due ? "due" : s.stage);

/** The list's groups: the stages, those whose day to follow up has come first and apart. */
const GROUPS = ["due", "sent", "draft", "won", "lost"] as const;
type Group = (typeof GROUPS)[number];

/** The page's one sentence: what is out with customers, and what waits on the person. */
function Says({
  t,
  lang,
  sales,
  today,
  quiet,
}: {
  t: DesktopUi;
  lang: Lang;
  sales: readonly Sale[];
  today: string;
  /** The tiles say it to the eye: only for a screen reader. */
  quiet: boolean;
}) {
  const w = t.quotes.says;
  const f = figuresOf(sales, today);
  return (
    <Answer flush className={cn("quotes-says", quiet && "sr-only")}>
      {f.out.count === 0 ? w.none : fill(w.out, { amount: headlineMoney(lang, f.out.value) })}
    </Answer>
  );
}

/** The figures' one sentence: how many of the year's quotes were won, and what most was lost on. */
function NumbersSay({ t, lang, sales, today }: { t: DesktopUi; lang: Lang; sales: readonly Sale[]; today: string }) {
  const w = t.quotes.says;
  const f = figuresOf(sales, today);
  const all = f.won.count + f.lost.count;
  // The dearest of them all: where that is those with no reason said, no reason is named.
  const worst = reasonsOf(sales, today).reduce<ReturnType<typeof reasonsOf>[number] | null>(
    (most, r) => (most === null || r.value.gt(most.value) ? r : most),
    null,
  );
  return (
    <Answer className="quotes-numbers-say">
      {all === 0 ? w.undecided : fill(w.wonOf, { won: f.won.count, all })}
      {worst?.reason && !worst.value.isZero() ? (
        <span className="text-ink-2">
          {" · "}
          {fill(w.lostOn, { reason: t.quotes.reasons[worst.reason], amount: headlineMoney(lang, worst.value) })}
        </span>
      ) : null}
    </Answer>
  );
}

/** The quotes of a group: those whose day to follow up has come are their own, not among the rest sent. */
const inGroup = (sales: readonly Sale[], group: Group): Sale[] =>
  group === "due" ? inStage(sales, "sent").filter((s) => s.due) : inStage(sales, group).filter((s) => !s.due);

/** Each stage's quotes in the colour of its icon. */
const LOOK: Record<Group, string | undefined> = {
  due: "var(--lead-warn)",
  sent: "var(--series-invoiced)",
  draft: undefined,
  won: "var(--gain-fill)",
  lost: undefined,
};

/** Where the quotes stand, a tile for each: how much, and how many. Pressed, its quotes are shown under them; a quote dragged
 * onto one is moved there. */
function StageTiles({
  t,
  lang,
  sales,
  at,
  choose,
  drag,
}: {
  t: DesktopUi;
  lang: Lang;
  sales: readonly Sale[];
  at: Group;
  choose: (group: Group) => void;
  drag: (at: Group) => Dragging;
}) {
  const q = t.quotes;
  return (
    <div className="tiles quote-tiles mb-2.5 grid grid-cols-2 gap-2.5 @min-[860px]/work:mb-4 @min-[860px]/work:grid-cols-5 @min-[860px]/work:gap-4">
      {GROUPS.map((group) => {
        const of = inGroup(sales, group);
        const d = drag(group);
        // With none due, nothing is asked of the person: the four stages alone.
        if (group === "due" && of.length === 0) return null;
        const total = totalOf(of);
        return (
          // biome-ignore lint/a11y/noStaticElementInteractions: only a place to drop on; the same move is in each quote's own menu.
          <div
            key={group}
            data-stage={group}
            onDragOver={(e) => {
              if (d.dragged === null) return;
              e.preventDefault();
              if (!d.over) d.enter();
            }}
            onDrop={(e) => {
              e.preventDefault();
              d.drop();
              d.end();
            }}
            className={cn(
              "grid",
              group === "due" && "col-span-2 @min-[860px]/work:col-span-1",
              d.over && "rounded-[20px] outline-2 outline-accent outline-offset-2 outline-solid",
            )}
          >
            <CountTile
              name={q.groups[group]}
              icon={({ due: "attention", sent: "quote", draft: "calculation", won: "check", lost: "close" } as const)[group]}
              tone={of.length === 0 ? "plain" : ({ due: "warn", sent: "out", draft: "plain", won: "good", lost: "plain" } as const)[group]}
              dark={at === group}
              pressed={at === group}
              go={() => choose(group)}
              // One part for each quote, the dearest first: one large offer and eight small ones are not the same thing.
              parts={of
                .map((s) => ({
                  colour: undefined,
                  look: at === group ? undefined : LOOK[group],
                  size: Number(s.value ?? 0),
                  name: s.head.title,
                }))
                .filter((p) => p.size > 0)
                .sort((a, b) => b.size - a.size)}
              counted
              beside={
                <span className={cn("font-semibold text-title tabular-nums", at === group ? "opacity-80" : "text-ink-2")}>{of.length}</span>
              }
            >
              {total.isZero() ? "–" : headlineAmount(lang, total, total)}
            </CountTile>
          </div>
        );
      })}
    </div>
  );
}

/** Every quote in one line, under where it stands. */
function List({
  t,
  lang,
  sales,
  drag,
  only,
  whole,
  who,
  begun,
  ...row
}: {
  t: DesktopUi;
  lang: Lang;
  sales: readonly Sale[];
  hand: SalesHand;
  writes: boolean;
  approves: boolean;
  open: (calculation: string) => void;
  drag: (at: Group) => Dragging;
  /** The one group shown, under its tile, which names it; null for every group. */
  only: Group | null;
  /** Found by a word or a choice: every one of them is shown. */
  whole: boolean;
  /** Who can have a quote. */
  who: Responsibles | null;
  begun: Begun;
}) {
  const q = t.quotes;
  const [all, setAll] = useState<ReadonlySet<Group>>(new Set());
  /** The arrows go from name to name, over the groups' edges. */
  const keys = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    const names = [...(e.currentTarget.closest(".quote-list")?.querySelectorAll<HTMLElement>(".quote-name") ?? [])];
    const to = names[names.indexOf(e.currentTarget) + (e.key === "ArrowDown" ? 1 : -1)];
    if (!to) return;
    e.preventDefault();
    to.focus();
  };
  const groups = only === null ? GROUPS : [only];
  const seen = (group: Group) => {
    const of = inGroup(sales, group);
    return whole || all.has(group) ? of : of.slice(0, FEW);
  };
  const left = groups.flatMap((g) => inGroup(sales, g));
  const picked = usePicked(
    groups.flatMap((g) => seen(g).map((s) => s.head.id)),
    begun,
    // Every one, those not asked to be shown yet too: they are shown then.
    () => {
      setAll(new Set(groups));
      return left.map((s) => s.head.id);
    },
  );
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: the keys are for the rows' own buttons in it.
    <div className="quote-list grid gap-3" onKeyDown={picked.keys}>
      {groups.map((group) => {
        const of = inGroup(sales, group);
        const at = drag(group);
        // An empty group is a place to drop on while something is dragged, and otherwise nothing.
        if (of.length === 0 && at.dragged === null) return null;
        const total = totalOf(of);
        const open = all.has(group);
        const title = `quotes-${group}-title`;
        return (
          <section
            key={group}
            data-stage={group}
            aria-labelledby={title}
            onDragOver={(e) => {
              if (at.dragged === null) return;
              e.preventDefault();
              if (!at.over) at.enter();
            }}
            onDrop={(e) => {
              e.preventDefault();
              at.drop();
              at.end();
            }}
            className={cn("panel min-w-0 overflow-clip pb-1.5", only !== null && "pt-1.5", at.over && "bg-[var(--accent-soft)]")}
          >
            <header
              className={
                only !== null
                  ? "sr-only"
                  : "sticky top-[var(--bar)] z-[2] flex h-12 items-center gap-2.5 rounded-t-[20px] bg-[inherit] px-5"
              }
            >
              <StageMark stage={group === "due" ? "sent" : group} due={group === "due"} />
              <h2 id={title} className="m-0 font-medium text-body">
                {q.groups[group]} <span className="font-normal text-ink-3 tabular-nums">{of.length}</span>
              </h2>
              <span className="ml-auto text-ink-3 tabular-nums">{total.isZero() ? "" : headlineAmount(lang, total, total)}</span>
            </header>
            <ul className="m-0 list-none p-0">
              {seen(group).map((s) => (
                <Row key={s.head.id} t={t} lang={lang} sale={s} drag={at} keys={keys} picked={picked} {...row} />
              ))}
            </ul>
            {of.length > FEW && !whole ? (
              <button
                type="button"
                className="h-9 cursor-pointer border-0 bg-transparent px-5 text-ink-3 hover:text-ink pointer-coarse:h-[44px]"
                aria-expanded={open}
                onClick={() =>
                  setAll((was) => {
                    const next = new Set(was);
                    if (!next.delete(group)) next.add(group);
                    return next;
                  })
                }
              >
                {open ? q.showFewer : fill(q.showAll, { count: of.length })}
              </button>
            ) : null}
          </section>
        );
      })}
      <QuotesPicked t={t} lang={lang} sales={left} picked={picked} hand={row.hand} writes={row.writes} who={who} />
    </div>
  );
}

/** What can be done to the quotes picked. Each says how many of them it is for, where some can't be. */
function QuotesPicked({
  t,
  lang,
  sales,
  picked,
  hand,
  writes,
  who,
}: {
  t: DesktopUi;
  lang: Lang;
  sales: readonly Sale[];
  picked: Picked;
  hand: SalesHand;
  writes: boolean;
  who: Responsibles | null;
}) {
  const q = t.quotes;
  if (!picked.picking) return null;
  const of = picked.ids.flatMap((id) => sales.find((s) => s.head.id === id) ?? []);
  const today = localToday();
  const open = of.filter((s) => !s.unread && s.head.state !== "approved");
  /** Done to those it is for, and all let go of: what was done stands at the foot, with its way back. */
  const move = (to: readonly Sale[], change: (s: Sale) => Sale["quote"], says: string) => {
    hand.changeAll(
      to.map((s) => ({ id: s.head.id, quote: change(s) })),
      `${fill(t.find.picked, { count: to.length })}: ${says}`,
    );
    picked.clear();
  };
  const stage = (key: QuoteStage, icon: IconName, label: string): PickAction => {
    const to = open.filter((s) => s.stage !== key);
    return { key, icon, label, count: to.length, run: () => move(to, (s) => movedTo(s, key, today), q.stages[key]) };
  };
  const sent = open.filter((s) => s.stage === "sent");
  const undecided = open.filter((s) => s.stage !== "lost");
  const later = (days: number, name: string) => ({
    key: String(days),
    name,
    run: () => move(sent, (s) => ({ ...s.quote, followUp: addDays(today, days) }), `${q.act.follow} ${name}`),
  });
  const total = totalOf(of);
  return (
    <PickBar
      t={t}
      picked={picked}
      of={sales.length}
      sum={total.isZero() ? null : headlineMoney(lang, total)}
      actions={[
        writes && stage("sent", "sent", q.act.send),
        writes && stage("won", "check", q.act.win),
        writes && {
          key: "lost",
          icon: "close",
          label: q.act.lose,
          count: undecided.length,
          choices: LOST_REASONS.map((reason) => ({
            key: reason,
            name: q.reasons[reason],
            run: () =>
              move(
                undecided,
                (s) => ({ ...movedTo(s, "lost", today), decided: { outcome: "lost", on: today, reason } }),
                `${q.stages.lost}, ${q.reasons[reason]}`,
              ),
          })),
        },
        writes && {
          key: "follow",
          icon: "pending",
          label: q.act.follow,
          count: sent.length,
          choices: [later(1, q.act.tomorrow), later(7, q.act.week), later(14, q.act.weeks), later(30, q.act.month)],
        },
        writes && who?.may
          ? {
              key: "seller",
              icon: "people",
              label: t.responsible.seller,
              choices: choices(who.people, [], t.responsible.gone).map((p) => ({
                key: p.key,
                name: p.name,
                run: () => {
                  hand.say(`${fill(t.find.picked, { count: of.length })}: ${p.name}`);
                  for (const s of of) void who.set({ of: "quote", calculation: s.head.id, person: p.key });
                  picked.clear();
                },
              })),
            }
          : null,
        {
          key: "export",
          icon: "export",
          label: t.find.export,
          run: () => void saveReport(t, [q.export.fileWord], quotesReport(q, of)).then((said) => (said ? hand.say(said) : undefined)),
        },
      ]}
    />
  );
}

function Row({
  t,
  lang,
  sale,
  hand,
  writes,
  approves,
  open,
  drag,
  keys,
  picked,
}: {
  t: DesktopUi;
  lang: Lang;
  sale: Sale;
  keys: (e: KeyboardEvent<HTMLButtonElement>) => void;
  hand: SalesHand;
  writes: boolean;
  approves: boolean;
  open: (calculation: string) => void;
  drag: Dragging;
  picked: Picked;
}) {
  const q = t.quotes;
  const [more, setMore] = useState(false);
  const { head } = sale;
  const fields = `quote-${head.id}`;
  const may = writes && !sale.unread;
  const movable = may && head.state !== "approved";
  const askWhy = sale.quote.decided?.outcome === "lost" && sale.quote.decided.reason === null;
  return (
    <li
      data-quote={head.title}
      data-pick={head.id}
      draggable={movable && !more && !picked.tapping}
      onDragStart={(e: DragEvent) => {
        e.dataTransfer.effectAllowed = "move";
        e.dataTransfer.setData("text/plain", head.title);
        // Once the drag is under way: the empty groups come forward, and a list that moves under the pointer ends it.
        setTimeout(() => drag.start(head.id));
      }}
      onDragEnd={drag.end}
      className={cn(
        "quote-row group/quote group/pick relative border-border border-t pr-5 pl-[47px] first:border-t-0 hover:bg-hover",
        // Where it is narrow, the ticks' room is there once they are out.
        !picked.picking && "@max-[700px]/work:pl-5",
        picked.has(head.id) && "bg-[var(--accent-soft)] hover:bg-[var(--accent-soft)]",
        drag.dragged === head.id && "opacity-50",
      )}
    >
      <div className="grid min-h-[42px] grid-cols-[minmax(0,auto)_minmax(0,1fr)_auto_96px_28px] @min-[700px]/work:pointer-coarse:grid-cols-[minmax(0,auto)_minmax(0,1fr)_auto_96px_44px] items-center gap-x-3 @max-[700px]/work:grid-cols-[minmax(0,1fr)_auto_auto_auto] @max-[700px]/work:gap-y-0 @max-[700px]/work:py-2">
        <PickBox
          t={t}
          picked={picked}
          id={head.id}
          name={head.title}
          className="absolute top-[13px] left-5 @max-[700px]/work:top-5 @max-[700px]/work:left-[14px]"
        />
        {/* The whole line opens it: the name's button reaches to the line's edges, under what else can be pressed. */}
        <button
          type="button"
          onClick={pressRow(picked, head.id, () => open(head.id))}
          onKeyDown={keys}
          className="quote-name min-h-[24px] min-w-0 @max-[700px]/work:col-span-2 cursor-pointer truncate @max-[700px]/work:whitespace-normal [overflow-wrap:anywhere] border-0 bg-transparent p-0 text-left font-medium text-ink after:absolute after:inset-0 focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:outline-ring focus-visible:after:-outline-offset-2"
        >
          {head.title}
        </button>
        <span className="truncate text-ink-3 @max-[700px]/work:whitespace-normal @max-[700px]/work:col-start-1 @max-[700px]/work:row-start-2 @max-[700px]/work:text-note @max-[345px]/work:col-span-3">
          <QuoteTo sale={sale} row />
        </span>
        <span className="flex flex-wrap items-center justify-end gap-x-3 text-right text-ink-3 text-note tabular-nums @max-[700px]/work:col-span-2 @max-[700px]/work:col-start-2 @max-[700px]/work:row-start-2 @max-[345px]/work:row-start-3">
          {may ? (
            <span className="relative z-[1] flex items-center gap-1 opacity-0 focus-within:opacity-100 group-hover/quote:opacity-100 @max-[900px]/work:hidden pointer-coarse:hidden">
              <QuoteActs t={t} sale={sale} hand={hand} />
            </span>
          ) : null}
          {may && askWhy ? <WhyLost t={t} sale={sale} hand={hand} className="relative z-[1] w-auto" /> : null}
          {may && sale.toApprove && approves ? (
            <QuietButton size="xs" className="relative z-[1] h-7 text-note pointer-coarse:h-[44px]" onClick={() => open(head.id)}>
              {q.act.approve}
            </QuietButton>
          ) : null}
          <QuoteLine t={t} lang={lang} sale={sale} row asked={may && approves} />
        </span>
        <span
          className={cn(
            "text-right font-medium tabular-nums @max-[700px]/work:col-start-3 @max-[700px]/work:row-start-1",
            sale.stage === "lost" || !sale.price ? "text-ink-3" : "text-ink",
          )}
        >
          {sale.price ? formatAmount(lang, sale.price.amount) : <span className="font-normal text-note">{q.card.noPrice}</span>}
          {sale.price && sale.price.currency !== "DKK" ? <span className="text-ink-3 text-note"> {sale.price.currency}</span> : null}
        </span>
        {may ? (
          <button
            type="button"
            aria-expanded={more}
            aria-controls={fields}
            aria-label={fill(q.act.more, { title: head.title })}
            onClick={() => setMore(!more)}
            className="relative z-[1] grid size-7 cursor-pointer place-items-center rounded-md border-0 bg-transparent text-ink-3 hover:bg-hover hover:text-ink pointer-coarse:size-[44px] @max-[700px]/work:col-start-4 @max-[700px]/work:row-span-2 @max-[700px]/work:row-start-1 @max-[345px]/work:row-span-3"
          >
            <Icon name={more ? "up" : "down"} size={15} />
          </button>
        ) : null}
      </div>
      {may ? (
        <div id={fields} hidden={!more} className="relative z-[1] max-w-[420px] pb-4">
          {more ? (
            <>
              <div className="flex gap-1.5 pt-1 pb-2 empty:hidden @min-[900px]/work:pointer-fine:hidden">
                <QuoteActs t={t} sale={sale} hand={hand} className="flex-1 border-input" />
              </div>
              <QuoteFields t={t} sale={sale} hand={hand} side />
              {sale.quote.decided?.outcome === "lost" && !askWhy ? <WhyLost t={t} sale={sale} hand={hand} className="mt-2" /> : null}
            </>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}

interface Dragging {
  readonly dragged: string | null;
  readonly over: boolean;
  readonly start: (id: string) => void;
  readonly enter: () => void;
  readonly end: () => void;
  readonly drop: () => void;
}

function Stage({
  t,
  lang,
  stage,
  sales,
  total,
  largest,
  hidden,
  hand,
  writes,
  approves,
  open,
  drag,
}: {
  t: DesktopUi;
  lang: Lang;
  stage: QuoteStage;
  sales: readonly Sale[];
  total: ReturnType<typeof totalOf>;
  largest: ReturnType<typeof totalOf>;
  /** Another stage is shown, where there is room for one. */
  hidden: boolean;
  hand: SalesHand;
  writes: boolean;
  /** Who may approve a calculation: a quote won is a press from it. */
  approves: boolean;
  open: (calculation: string) => void;
  drag: Dragging;
}) {
  const q = t.quotes;
  const [all, setAll] = useState(false);
  const shown = all ? sales : sales.slice(0, FEW);
  const title = `quotes-${stage}-title`;
  return (
    <section
      id={`quotes-${stage}`}
      data-stage={stage}
      aria-labelledby={title}
      onDragOver={(e) => {
        if (drag.dragged === null) return;
        e.preventDefault();
        if (!drag.over) drag.enter();
      }}
      onDrop={(e) => {
        e.preventDefault();
        drag.drop();
        drag.end();
      }}
      className={cn(
        "min-w-0 rounded-xl border border-transparent bg-[var(--surface-2)] p-2.5 transition-colors",
        drag.over && "border-[var(--accent)] bg-[var(--accent-soft)]",
        hidden && "@max-[620px]/work:hidden",
      )}
    >
      <header className="grid gap-1.5 px-1 pt-0.5 pb-2.5">
        <div className="flex items-baseline justify-between gap-2">
          <h2 id={title} className="m-0 flex items-center gap-2 font-semibold text-title text-ink tracking-[-0.01em]">
            <StageMark stage={stage} />
            {q.stages[stage]} <span className="font-normal text-ink-3 tabular-nums">{sales.length}</span>
          </h2>
          <span className="text-body text-ink-2 tabular-nums">{total.isZero() ? "" : headlineAmount(lang, total, total)}</span>
        </div>
        {/* What the stage is worth beside the others: a line, as long as its share of the largest. */}
        <span aria-hidden="true" className="block h-[3px] overflow-hidden rounded-full bg-[var(--track)]">
          <span
            className={cn("block h-full rounded-full", stage === "lost" ? "bg-[var(--rim)]" : "bg-[var(--fill)]")}
            style={{ width: `${largest.isZero() ? 0 : num(total.div(largest).times(100))}%` }}
          />
        </span>
      </header>
      {sales.length === 0 ? (
        <p className="m-0 px-1 py-6 text-center text-body text-ink-3">{q.empty[stage]}</p>
      ) : (
        <ul className="m-0 grid list-none gap-2 p-0">
          {shown.map((s) => (
            <Card key={s.head.id} t={t} lang={lang} sale={s} hand={hand} writes={writes} approves={approves} open={open} drag={drag} />
          ))}
        </ul>
      )}
      {sales.length > FEW ? (
        <p className="m-0 px-1 pt-2.5 pb-1 text-center text-body">
          <button type="button" className={LINK} aria-expanded={all} onClick={() => setAll(!all)}>
            {all ? q.showFewer : fill(q.showAll, { count: sales.length })}
          </button>
        </p>
      ) : null}
    </section>
  );
}

function Card({
  t,
  lang,
  sale,
  hand,
  writes,
  approves,
  open,
  drag,
}: {
  t: DesktopUi;
  lang: Lang;
  sale: Sale;
  hand: SalesHand;
  writes: boolean;
  approves: boolean;
  open: (calculation: string) => void;
  drag: Dragging;
}) {
  const q = t.quotes;
  const [more, setMore] = useState(false);
  const { head } = sale;
  const fields = `quote-${head.id}`;
  const movable = writes && !sale.unread && head.state !== "approved";
  return (
    <li
      data-quote={head.title}
      draggable={movable && !more}
      onDragStart={(e: DragEvent) => {
        e.dataTransfer.effectAllowed = "move";
        e.dataTransfer.setData("text/plain", head.title);
        drag.start(head.id);
      }}
      onDragEnd={drag.end}
      className={cn(
        "grid min-w-0 gap-2 rounded-lg border border-border bg-card p-3",
        movable && !more && "cursor-grab active:cursor-grabbing",
        drag.dragged === head.id && "opacity-50",
        sale.stage === "lost" && "shadow-none",
      )}
    >
      <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-1">
        <button
          type="button"
          onClick={() => open(head.id)}
          className="-m-1 cursor-pointer rounded-md border-0 bg-transparent p-1 text-left font-medium text-body text-ink leading-snug hover:underline hover:underline-offset-[3px] pointer-coarse:-my-2.5 pointer-coarse:min-h-[44px] [overflow-wrap:anywhere]"
        >
          {head.title}
        </button>
        {writes && !sale.unread ? (
          <button
            type="button"
            aria-expanded={more}
            aria-controls={fields}
            aria-label={fill(q.act.more, { title: head.title })}
            onClick={() => setMore(!more)}
            className="-mt-1 -mr-1 grid size-7 cursor-pointer place-items-center rounded-md border-0 bg-transparent text-ink-3 hover:bg-hover hover:text-ink pointer-coarse:-mt-2.5 pointer-coarse:size-[44px]"
          >
            <Icon name={more ? "up" : "down"} size={15} />
          </button>
        ) : null}
        <span className={cn("col-span-2 truncate text-body", sale.customer ? "text-ink-2" : "text-ink-3")}>
          <QuoteTo sale={sale} none={q.card.noCustomer} />
        </span>
      </div>
      <p
        className={cn(
          "m-0 font-semibold text-lead tracking-[-0.01em] tabular-nums",
          sale.stage === "lost" || !sale.price ? "text-ink-3" : "text-ink",
        )}
      >
        {sale.price ? (
          <>
            {formatAmount(lang, sale.price.amount)}{" "}
            <span className="font-normal text-note text-ink-3">
              {sale.price.currency === "DKK" && lang === "da" ? "kr." : sale.price.currency}
            </span>
          </>
        ) : (
          q.card.noPrice
        )}
      </p>
      <p className="m-0 flex flex-wrap gap-x-3 gap-y-0.5 text-note text-ink-3 tabular-nums empty:hidden">
        <QuoteLine t={t} lang={lang} sale={sale} />
      </p>
      {writes && !sale.unread ? (
        <>
          {sale.quote.decided?.outcome === "lost" && sale.quote.decided.reason === null ? <WhyLost t={t} sale={sale} hand={hand} /> : null}
          <div className="flex flex-wrap items-center gap-1.5 empty:hidden">
            <QuoteActs t={t} sale={sale} hand={hand} />
            {sale.toApprove && approves ? (
              <QuietButton size="xs" className="h-7 text-note pointer-coarse:h-[44px]" onClick={() => open(head.id)}>
                {q.act.approve}
              </QuietButton>
            ) : null}
          </div>
          <div id={fields} hidden={!more}>
            {more ? (
              <>
                <QuoteFields t={t} sale={sale} hand={hand} />
                {sale.quote.decided?.outcome === "lost" && sale.quote.decided.reason !== null ? (
                  <WhyLost t={t} sale={sale} hand={hand} className="mt-2.5" />
                ) : null}
              </>
            ) : null}
          </div>
        </>
      ) : null}
    </li>
  );
}

/** What was won above the line and lost below it, month by month: one stop for the keyboard, the arrows move between
 * months, and the readout says the month's figures, as the pointer does. */
function WonLost({ t, lang, months }: { t: DesktopUi; lang: Lang; months: readonly SalesMonth[] }) {
  const c = t.quotes.chart;
  // The narrowest phone leaves it some 250 px.
  const [box, width] = useWidth(220);
  const { active, setActive, shown, keys, pointer } = useMonth(months.length);
  const plot = HEIGHT - TOP - BOTTOM;
  const scale = scaleFor(
    months.flatMap((m) => [num(m.won), -num(m.lost)]),
    { below: true },
  ) ?? { top: 1, bottom: -1, ticks: [0] };
  const full: Scale = roomForHalves(scale, plot);
  const band = (width - LEFT - 8) / months.length;
  const barW = Math.min(28, Math.max(6, band * 0.56));
  const x = (i: number) => LEFT + band * i + (band - barW) / 2;
  const y = (v: number) => TOP + (1 - position(full, v)) * plot;
  const zero = y(0);
  const { show, year } = monthTicks(
    lang,
    months.map((m) => m.month),
    band,
  );
  const said = (m: SalesMonth) => {
    const parts = [
      ...(m.wonCount > 0 ? [fill(c.wonAt, { amount: amount(lang, m.won), count: m.wonCount })] : []),
      ...(m.lostCount > 0 ? [fill(c.lostAt, { amount: amount(lang, m.lost), count: m.lostCount })] : []),
    ];
    return parts.length > 0 ? parts : [c.none];
  };
  const m = months[shown];
  return (
    <Panel aria-labelledby="quotes-chart" className="quotes-chart pb-4 @max-[980px]/work:col-span-2 @max-[620px]/work:col-span-1">
      <PanelHead id="quotes-chart" title={c.title} />
      <figure className="m-0 px-5 pt-2" aria-labelledby="quotes-chart">
        <ChartKey
          as="figcaption"
          keys={[
            ["size-[10px] bg-gain forced-colors:bg-[CanvasText]", c.won],
            ["size-[10px] border border-[var(--rim)] bg-[var(--track)] forced-colors:border-[CanvasText]", c.lost],
          ]}
        />
        <Readout
          shown={shown}
          className="mt-2 mb-1"
          months={months.map((mm) => (
            <>
              <span className="font-semibold">{formatMonth(lang, mm.month)}</span>
              {said(mm).map((s) => (
                <span key={s} className="text-ink-2">
                  {s}
                </span>
              ))}
            </>
          ))}
        />
        <div
          ref={box}
          role="slider"
          tabIndex={0}
          aria-label={c.title}
          aria-valuemin={0}
          aria-valuemax={months.length - 1}
          aria-valuenow={shown}
          aria-valuetext={m ? fill(c.label, { month: formatMonth(lang, m.month), summary: said(m).join(", ") }) : ""}
          className="relative touch-pan-y select-none rounded-md focus-visible:outline-2 focus-visible:outline-[var(--accent)] focus-visible:outline-solid focus-visible:outline-offset-2"
          onKeyDown={keys}
          onBlur={() => setActive(null)}
          {...pointer(band)}
        >
          <svg width={width} height={HEIGHT} aria-hidden="true" className="block overflow-visible">
            <Grid scale={full} width={width - 8} plot={plot} lang={lang} />
            {active !== null ? (
              <rect x={LEFT + band * shown + 1} y={TOP} width={band - 2} height={plot} rx={6} className="fill-[var(--hover)]" />
            ) : null}
            {months.map((mm, i) => (
              <g key={mm.month}>
                {mm.won.isZero() ? null : (
                  <path d={barPath(x(i), barW, zero - 1, y(num(mm.won)))} className="fill-gain forced-colors:fill-[CanvasText]" />
                )}
                {mm.lost.isZero() ? null : (
                  <path
                    d={barPath(x(i), barW, zero + 1, y(-num(mm.lost)))}
                    strokeWidth={1}
                    className="fill-[var(--track)] stroke-[var(--rim)] forced-colors:fill-[Canvas] forced-colors:stroke-[CanvasText]"
                  />
                )}
              </g>
            ))}
            <Halves zero={zero} plot={plot} above={c.won} below={c.lost} />
            {months.map((mm, i) =>
              show(i) ? (
                <MonthTick
                  key={mm.month}
                  lang={lang}
                  month={mm.month}
                  x={x(i) + barW / 2}
                  year={year(i)}
                  className={cn("text-note", i === shown ? "fill-ink font-medium" : "fill-ink-3", "forced-colors:fill-[CanvasText]")}
                />
              ) : null,
            )}
          </svg>
        </div>
      </figure>
    </Panel>
  );
}

/** Why quotes were lost in the year, the dearest reason first. */
function WhyBars({ t, lang, sales, today }: { t: DesktopUi; lang: Lang; sales: readonly Sale[]; today: string }) {
  const q = t.quotes;
  return (
    <Bars
      id="quotes-why"
      title={q.why.title}
      none={q.why.none}
      rows={reasonsOf(sales, today).map((r) => ({
        key: r.reason ?? "unsaid",
        name: r.reason ? q.reasons[r.reason] : q.why.unsaid,
        figure: r.value.isZero() ? String(r.count) : `${headlineAmount(lang, r.value, r.value)} · ${r.count}`,
        parts: [{ share: num(r.value), solid: false }],
      }))}
    />
  );
}

/** A ring in the colour of what is won. */
const GAIN = { "--tint": "var(--gain-fill)" } as CSSProperties;

/** Under the tiles, how the year has gone: the share won as a ring, what was won and lost month by month, and why it was lost
 * (the audit of 2026-12-24: the page the sale lives on opened on five numbers and nothing to look at). Pressed, the ring
 * opens every figure. Nothing decided in the year: nothing to draw. */
function YearPictures({
  t,
  lang,
  sales,
  today,
  more,
}: {
  t: DesktopUi;
  lang: Lang;
  sales: readonly Sale[];
  today: string;
  more: () => void;
}) {
  const k = t.quotes.kpi;
  const f = figuresOf(sales, today);
  if (f.rate === null) return null;
  const share = formatPercent(lang, f.rate.toFixed(4), 0);
  return (
    <div className="tiles quotes-year mt-2.5 grid grid-flow-dense gap-2.5 @min-[620px]/work:grid-cols-2 @min-[860px]/work:mt-4 @min-[860px]/work:gap-4 @min-[980px]/work:grid-cols-[minmax(0,1fr)_minmax(0,2fr)_minmax(0,1fr)]">
      <Tile name={k.rate} icon="check" tone="good" go={more} className="quotes-rate">
        <span className="m-auto grid justify-items-center gap-2.5 py-2" style={GAIN}>
          <PieceRing done={f.won.count} all={f.won.count + f.lost.count} className="w-[156px]">
            <span className="font-bold text-[28px] tracking-[-0.035em] tabular-nums">{share}</span>
          </PieceRing>
          <span className="text-body text-ink-2 tabular-nums">
            {fill(k.rateNoteCount, { won: f.won.count, all: f.won.count + f.lost.count })}
          </span>
        </span>
      </Tile>
      <WonLost t={t} lang={lang} months={monthsOf(sales, today)} />
      <WhyBars t={t} lang={lang} sales={sales} today={today} />
    </div>
  );
}

/** Names with a bar each, the solid part won and the outlined part lost; the words beside it say the figures. */
function Bars({
  id,
  title,
  none,
  rows,
}: {
  id: string;
  title: string;
  none: string;
  rows: readonly {
    readonly key: string;
    readonly name: string;
    readonly figure: string;
    readonly parts: readonly { readonly share: number; readonly solid: boolean }[];
  }[];
}) {
  const whole = (r: (typeof rows)[number]) => r.parts.reduce((a, p) => a + p.share, 0);
  const most = Math.max(1, ...rows.map(whole));
  return (
    <Panel aria-labelledby={id} className={cn(id, "pb-4")}>
      <PanelHead id={id} title={title} />
      {rows.length === 0 ? (
        <p className="m-0 px-5 py-8 text-center text-body text-ink-3">{none}</p>
      ) : (
        <ul className="m-0 grid list-none gap-3 px-5 pt-3 pb-0">
          {rows.map((r) => (
            <li key={r.key} className="grid gap-1">
              <span className="flex items-baseline justify-between gap-2 text-body">
                <span className="text-ink">{r.name}</span>
                <span className="shrink-0 text-ink-3 tabular-nums">{r.figure}</span>
              </span>
              <span aria-hidden="true" className="flex h-[10px] gap-[2px]">
                {r.parts.map((p) =>
                  p.share > 0 ? (
                    <span
                      key={String(p.solid)}
                      className={cn(
                        "h-full rounded-[4px]",
                        p.solid
                          ? "bg-gain forced-colors:bg-[CanvasText]"
                          : "border border-[var(--rim)] bg-[var(--track)] forced-colors:border-[CanvasText]",
                      )}
                      style={{ width: `${(p.share / most) * 100}%` }}
                    />
                  ) : null,
                )}
              </span>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}
