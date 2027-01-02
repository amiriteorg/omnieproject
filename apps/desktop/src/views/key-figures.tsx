import { type Dec, isCalendarMonths, type Period, periodOf } from "@omnie/finance";
import {
  type DesktopUi,
  fill,
  formatDate,
  formatMoney,
  formatMonth,
  formatPercent,
  formatPoints,
  type Lang,
  LOCALES,
} from "@omnie/localization";
import { type ReactNode, useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import type { Loaded } from "../app.tsx";
import { AddFiles, EmptyPlace } from "../components/empty-place.tsx";
import { FreshButton } from "../components/fresh.tsx";
import { LookButton } from "../components/look-button.tsx";
import { Answer, LINK, PAGE_BODY, PageHead } from "../components/page.tsx";
import { ChartKey, KpiStrip, PANEL_FOOT, Panel, PanelHead, PanelLoading, QuietButton } from "../components/panel.tsx";
import { useSectionFromTile } from "../components/record-tiles.tsx";
import { SectionsBar } from "../components/section-bar.tsx";
import { ExportButton } from "../components.tsx";
import { Icon } from "../icons.tsx";
import { accuracy } from "../lib/accuracy.ts";
import { portfolioMonthsTable } from "../lib/export.ts";
import { currentMonth } from "../lib/finances.ts";
import {
  along,
  coverage,
  type DgAxis,
  dgAxis,
  FELL_POINTS,
  inAndOut,
  inKroner,
  keyFiguresReport,
  type LookAt,
  type LookAtProject,
  lookAt,
  type MarginRow,
  type Margins,
  margins,
  type PlanRows,
  portfolioNow,
  readPlanRows,
  sharedSpan,
  spanOf,
  stadeNow,
  toInvoice,
} from "../lib/key-figures.ts";
import { useLook } from "../lib/look.ts";
import { markedIn, notBooked } from "../lib/marked.ts";
import { moneyFlow } from "../lib/money-flow.ts";
import { hoursOf, periodSpan, readOrgSettings } from "../lib/org-settings.ts";
import { cardInvoiced, withEconomic } from "../lib/payment-plan-record.ts";
import { localToday } from "../lib/phases.ts";
import { portfolioMonths, untilNow, within, withoutMonths } from "../lib/portfolio-months.ts";
import { projectColours } from "../lib/project-colours.ts";
import { type RecordsFailure, recordsHere } from "../lib/records.ts";
import { type KeptStade, knownInvoiced, readStades, stadeFlaws, stadeRows, whereTheMoneyIs } from "../lib/stade-record.ts";
import { type FirmRow, readSubcontracts, totals } from "../lib/subcontracts.ts";
import { lateMonths, latePeriods, monthPeriod, readTeam } from "../lib/team-hours.ts";
import { perProject } from "../lib/tile-sums.ts";
import { cn } from "../lib/utils.ts";
import { AccuracyPanel } from "./accuracy.tsx";
import { MonthsPanel } from "./finances.tsx";
import { InOutPanel } from "./key-figures-chart.tsx";
import { KeyFiguresTiles } from "./key-figures-tiles.tsx";
import { kindName, MoneyFlowPanel } from "./money-flow.tsx";
import { OrderBook } from "./order-book.tsx";
import type { PlansTarget } from "./payment-plans.tsx";
import { failureText, Key, money } from "./record-words.tsx";
import { MoneyPanel } from "./stade-chart.tsx";
import { portfolioAbout, portfolioWarnings } from "./timeline.tsx";

// Nøgletal (module 9): the business on one page, for people who read a picture faster than a table. The figures now;
// what there is to look at across the modules, project by project, with the way to each fix; each project's DG as sold
// and as expected, as a dot and a line between them (the most fallen first, one press opens the project); money in and
// out month by month (the payment plans' invoicing and the subcontractors' invoices); where the money is (Stade's chart,
// over every project with a stade); and the Budgetarks' months added up (Tidslinje's). Read-only: each figure's fix is in
// its own place. A project whose figure can't be known is left out of that figure and said, never taken for 0. Where the
// organization has no records (the desktop app), the figures that come from them aren't shown.

/** DG per project shows the most fallen this many, then all on asking; At se på as many projects. */
const SHOWN = 12;
const LOOK_SHOWN = 8;

/** Hours not approved by their deadline: a calendar month's, counted in timesheets, or another period's, in people. */
type LateHours = { readonly period: Period; readonly month: boolean; readonly count: number };

type RecordsRead =
  | { readonly state: "loading" }
  | { readonly state: "failed"; readonly failure: RecordsFailure }
  | {
      readonly state: "ready";
      readonly stades: readonly KeptStade[];
      readonly firms: readonly FirmRow[];
      readonly plans: readonly PlanRows[];
      /** Months of hours past their day to be approved, and how many timesheets; null where hours aren't read here. */
      /** Hours past their deadline and not approved, by period: a calendar month's sheets, or another period's people. */
      readonly late: readonly LateHours[] | null;
    };

const kr = (lang: Lang, d: Dec) => formatMoney(lang, d.toDecimalPlaces(2).toFixed(), "DKK");
/** An amount in whole kroner, rounded half away from zero: At se på's lines on screen (the owner, 2026-12-21: fewer
 * figures to read), where the exact amount is a press away and in the export. */
const wholeKr = (lang: Lang, d: Dec) =>
  new Intl.NumberFormat(LOCALES[lang], {
    style: "currency",
    currency: "DKK",
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
    roundingMode: "halfExpand",
    signDisplay: "negative",
  }).format(Number(d.toDecimalPlaces(2).toFixed(2)));
const pct = (lang: Lang, d: Dec) => formatPercent(lang, d.toFixed(1));
const label = (number: string, name: string) => (name ? `${number} ${name}` : number);

/** The ways from Nøgletal to where a thing is fixed; each absent where that place isn't offered. */
export interface Ways {
  /** A project's page. */
  readonly open: (key: string) => void;
  /** Betalingsplaner: a plan, or with null the list. */
  readonly toPaymentPlans?: ((target: PlansTarget | null) => void) | undefined;
  readonly toStade?: ((project: string) => void) | undefined;
  readonly toSubcontracts?: ((project: string | null) => void) | undefined;
  readonly toHours?: (() => void) | null | undefined;
}

export function KeyFiguresView({
  t,
  lang,
  loaded,
  records: offered,
  orgId,
  sender,
  waiting = false,
  ways,
}: {
  t: DesktopUi;
  lang: Lang;
  loaded: Loaded;
  /** Whether the organization's records are offered here (the places from module 1 on): its stades, subcontractors and
   * payment plans are read for the figures that come from them. */
  records: boolean;
  /** The organization whose records are read; null in the demo and the desktop app. */
  orgId: string | null;
  /** The organization's name: who the report is from. */
  sender: string;
  /** Whether who is signed in is still being asked: the records wait for it. */
  waiting?: boolean;
  ways: Ways;
}) {
  const k = t.keyFigures;
  const [look, setLook] = useLook("key-figures");
  // A tile's section, opened from it; Back leads to the tiles again.
  const section = useSectionFromTile();
  const tiles = look === "tiles" && section.at === null;
  const projects = loaded.data?.projects;
  const body = useRef<HTMLDivElement>(null);
  const m = useMemo(() => margins(projects ?? []), [projects]);
  const now = useMemo(() => portfolioNow(projects ?? [], m), [projects, m]);
  const flow = useMemo(() => moneyFlow(projects ?? [], m), [projects, m]);
  const hits = useMemo(() => accuracy(projects ?? []), [projects]);
  const colours = useMemo(() => projectColours((projects ?? []).map((p) => p.number)), [projects]);
  const portfolio = useMemo(() => portfolioMonths(projects ?? []), [projects]);
  const today = localToday();
  const withHours = Boolean(ways.toHours);

  // The organization's records, where it has them: undefined while that is asked, false where none.
  const [hasRecords, setHasRecords] = useState<boolean | undefined>(undefined);
  const [read, setRead] = useState<RecordsRead>({ state: "loading" });
  /** `quiet`: what is shown stays until the new is here. */
  const reread = useCallback(
    async (quiet = false) => {
      if (waiting) return;
      const records = offered ? await recordsHere(orgId) : null;
      setHasRecords(records !== null);
      if (!records) return;
      if (!quiet) setRead({ state: "loading" });
      const day = localToday();
      const month = currentMonth(new Date());
      // Hours by the period the organization approves them by: its settings first, a calendar month where it has none.
      const hours = withHours ? hoursOf(await readOrgSettings(records)) : null;
      const months = hours === null || isCalendarMonths(hours.period);
      const [stades, firms, plans, team] = await Promise.all([
        readStades(records),
        readSubcontracts(records, day),
        readPlanRows(records),
        hours ? readTeam(records, months ? monthPeriod(month) : periodOf(hours.period, day)) : null,
      ]);
      const failed =
        stades.state === "failed"
          ? stades.failure
          : firms.state === "failed"
            ? firms.failure
            : plans.state === "failed"
              ? plans.failure
              : team?.state === "failed"
                ? team.failure
                : null;
      if (failed || stades.state === "failed" || firms.state === "failed" || plans.state === "failed" || team?.state === "failed") {
        if (failed) setRead({ state: "failed", failure: failed });
        return;
      }
      setRead({
        state: "ready",
        stades: stades.kept,
        firms: firms.firms,
        plans: plans.plans,
        late:
          team && hours
            ? months
              ? lateMonths(team.drafts, month, day).map((l) => ({ period: monthPeriod(l.month), month: true, count: l.names.length }))
              : latePeriods(team, hours.period, hours.dueDays, team.period, day).map((l) => ({
                  period: l.period,
                  month: false,
                  count: l.names.length,
                }))
            : null,
      });
    },
    [offered, orgId, waiting, withHours],
  );
  useEffect(() => {
    void reread();
  }, [reread]);

  // Kroner only: a record in another currency is set apart, never added, and At se på says so.
  const ready = useMemo(() => (read.state === "ready" ? { ...read, ...inKroner(read) } : null), [read]);
  // Each stade's months, what was invoiced by each month's end from the project's Budgetark, as Stade says it.
  const stadeMonths = useMemo(
    () =>
      (ready?.stades ?? []).map((kept) => {
        const project = projects?.find((p) => p.number === kept.head.project);
        const rows = stadeRows(kept.stade, (month) => knownInvoiced(project, month));
        return { kept, project, rows };
      }),
    [ready, projects],
  );
  const stade = useMemo(() => stadeNow(stadeMonths.map((s) => s.rows)), [stadeMonths]);
  const money$ = useMemo(() => whereTheMoneyIs(stadeMonths.map((s) => ({ rows: s.rows }))), [stadeMonths]);
  const decide = useMemo(() => (ready ? totals(ready.firms, today) : null), [ready, today]);
  const inOut = useMemo(() => (ready ? inAndOut(ready.plans, ready.firms, today) : null), [ready, today]);
  // What is left to send: an instalment e-conomic has invoiced isn't, though its number isn't on the plan yet.
  const unsent = useMemo(
    () => (ready?.plans ?? []).map((p) => withEconomic(p, cardInvoiced(projects?.find((x) => x.number === p.project)))),
    [ready, projects],
  );
  const invoicing = useMemo(() => (ready ? toInvoice(unsent, today) : null), [ready, unsent, today]);
  // What the plans have marked invoiced and no month of a stade has yet, by project (lib/marked.ts).
  const sent = useMemo(() => {
    const marked = markedIn(ready?.plans ?? []);
    return new Map(
      stadeMonths.flatMap((s) => {
        const number = s.kept.head.project;
        const missing = number === null || s.rows.at(-1)?.billing?.state !== "under" ? null : notBooked(marked.get(number), s.rows.at(-1));
        return number === null || missing === null ? [] : [[number, missing] as const];
      }),
    );
  }, [ready, stadeMonths]);
  const allSent = [...sent.values()].reduce<Dec | null>((sum, d) => (sum === null ? d : sum.plus(d)), null);
  // Whose each amount on the tiles is: the same sums, a project at a time.
  const partsOf = useMemo(() => {
    return {
      soon: perProject(unsent.map((p) => [p.project ?? "", Number(toInvoice([p], today).soon)] as const)),
      under: perProject(stadeMonths.map((s) => [s.kept.head.project ?? "", Number(stadeNow([s.rows]).under)] as const)),
    };
  }, [unsent, stadeMonths, today]);
  // With no payment plan, or instalments without a date that may fall in the 30 days or be overdue where none that is
  // dated does, the figure isn't known: said as "–" with why, never as 0,00 (the audit of 2026-12-21, charts 4).
  const noPlan = ready !== null && ready.plans.length === 0;
  const undated = invoicing?.undatedCount ?? 0;
  const soonUnknown = noPlan || (undated > 0 && invoicing?.soonCount === 0);
  const lateUnknown = noPlan || (undated > 0 && invoicing?.overdueCount === 0);
  const undatedNote = noPlan ? k.noPlan : undated === 1 ? k.undatedOne : fill(k.undated, { count: undated });
  const toLook = useMemo(
    () =>
      ready
        ? lookAt({
            projects: projects ?? [],
            margins: m,
            plans: unsent,
            stades: stadeMonths.map((s) => ({
              project: s.kept.head.project,
              flaws: stadeFlaws(s.kept.stade, s.rows, s.project, today),
            })),
            firms: ready.firms,
            apart: ready.apart,
            today,
          })
        : null,
    [ready, unsent, projects, m, stadeMonths, today],
  );

  if (!loaded.data || !projects) {
    // Before the first read: the error banner, or the read itself, says what is going on.
    return (
      <section className="view">
        <div className={PAGE_BODY}>
          <PageHead title={t.app.keyFigures} />
        </div>
      </section>
    );
  }

  const fell = now.moved?.lt(-FELL_POINTS) ?? false;
  // Until it is known, as where records can be had: their figures' places are held, so nothing moves when they come.
  const fromRecords = hasRecords ?? offered;
  // One span for the three month charts (the audit of 2026-12-20, Charts 8): each is laid on it, so a month sits in the
  // same place in each. Only the charts shown count. Up to this month for the sheets: their months to come with nothing in
  // them yet would only push the bars together.
  const sums = untilNow(portfolio.finances, today.slice(0, 7));
  const span = sharedSpan([
    fromRecords && inOut ? spanOf(inOut.months) : null,
    fromRecords && ready ? spanOf(money$) : null,
    portfolio.projects > 0 ? spanOf(sums.months.flatMap((m) => (m.month === null ? [] : [{ month: m.month }]))) : null,
  ]);
  const inOutShown = span && ready && inOut && inOut.months.length > 0 ? inAndOut(ready.plans, ready.firms, today, 11, 12, span) : inOut;
  const moneyShown =
    span && money$.length > 0
      ? whereTheMoneyIs(
          stadeMonths.map((s) => ({ rows: s.rows })),
          24,
          span,
        )
      : money$;
  const recordsNote = read.state === "loading" ? k.reading : null;
  const lateInvoicing = invoicing !== null && invoicing.overdueCount > 0;
  // The figures, as shown and as exported: the same words.
  const figures: {
    readonly label: string;
    readonly value: Dec | null;
    readonly unit: "kr" | "percent";
    readonly note: string;
    /** Shorter on the page: the budgeted DG and DB of what is sold are in the export, and its tooltip. */
    readonly brief?: string;
    readonly shown: ReactNode;
  }[] = [
    {
      label: k.sold,
      // Projekter's Solgt, every project in it; its DG and DB only on the projects whose DG is known (the QC of 2026-12-20).
      value: now.approvedCounted > 0 ? now.approved : null,
      unit: "kr",
      note: also(
        now.counted > 0 && now.soldRatio
          ? also(fill(k.soldNote, { ratio: pct(lang, now.soldRatio), amount: kr(lang, now.sold) }), noMargin(k, now.leftOut))
          : k.soldNone,
        leftOut(k, now.approvedLeftOut),
      ),
      brief: now.counted > 0 && now.soldRatio ? (leftOut(k, now.approvedLeftOut) ?? "") : k.soldNone,
      shown: now.approvedCounted > 0 ? money(lang, now.approved) : null,
    },
    {
      label: k.expected,
      value: now.expectedRatio,
      unit: "percent",
      note:
        now.moved === null
          ? k.soldNone
          : now.moved.isZero()
            ? k.expectedSame
            : fill(k.expectedNote, { points: formatPoints(lang, now.moved.toFixed(1)) }),
      shown: now.expectedRatio ? (
        <Flagged on={fell} said={k.fell}>
          {pct(lang, now.expectedRatio)}
        </Flagged>
      ) : null,
    },
    {
      label: k.invoiced,
      value: now.invoicedCounted > 0 ? now.invoiced : null,
      unit: "kr",
      note: now.invoicedShare
        ? also(fill(k.invoicedNote, { share: pct(lang, now.invoicedShare) }), leftOut(k, now.invoicedLeftOut))
        : k.invoicedNone,
      shown:
        now.invoicedCounted > 0 ? (
          <>
            {money(lang, now.invoiced)}
            {now.invoicedShare ? <Share share={now.invoicedShare} /> : null}
          </>
        ) : null,
    },
    ...(fromRecords
      ? [
          {
            label: k.soon,
            value: invoicing && !soonUnknown ? invoicing.soon : null,
            unit: "kr" as const,
            note:
              recordsNote ??
              (soonUnknown
                ? undatedNote
                : !invoicing || invoicing.soonCount === 0
                  ? k.soonNone
                  : invoicing.soonCount === 1
                    ? k.soonNoteOne
                    : fill(k.soonNote, { count: invoicing.soonCount })),
            shown: invoicing && !soonUnknown ? money(lang, invoicing.soon) : null,
          },
          {
            label: k.under,
            value: ready && stade.counted > 0 ? stade.under : null,
            unit: "kr" as const,
            note:
              recordsNote ??
              also(
                stadeNote(k, stade.counted, stade.unknown),
                allSent === null ? null : fill(t.stade.unbooked, { amount: wholeKr(lang, allSent) }),
              ),
            shown: ready && stade.counted > 0 ? money(lang, stade.under) : null,
          },
          {
            label: k.over,
            value: ready && stade.counted > 0 ? stade.over : null,
            unit: "kr" as const,
            note: recordsNote ?? stadeNote(k, stade.counted, stade.unknown),
            shown: ready && stade.counted > 0 ? money(lang, stade.over) : null,
          },
          {
            label: k.late,
            value: invoicing && !lateUnknown ? invoicing.overdue : null,
            unit: "kr" as const,
            note:
              recordsNote ??
              (lateUnknown
                ? undatedNote
                : !invoicing || invoicing.overdueCount === 0 || invoicing.oldest === null
                  ? k.lateNone
                  : invoicing.overdueCount === 1
                    ? fill(k.lateNoteOne, { date: formatDate(lang, invoicing.oldest) })
                    : fill(k.lateNote, { count: invoicing.overdueCount, date: formatDate(lang, invoicing.oldest) })),
            shown:
              invoicing && !lateUnknown ? (
                <Flagged on={lateInvoicing} said={k.overdue}>
                  {money(lang, invoicing.overdue)}
                </Flagged>
              ) : null,
          },
          {
            label: k.waiting,
            value: decide ? decide.waiting : null,
            unit: "kr" as const,
            note:
              recordsNote ??
              (!decide || decide.waitingCount === 0
                ? k.waitingNone
                : decide.waitingCount === 1
                  ? k.waitingNoteOne
                  : fill(k.waitingNote, { count: decide.waitingCount })),
            shown: decide ? money(lang, decide.waiting) : null,
          },
        ]
      : []),
  ];

  const monthsLead = portfolio.projects === 1 ? k.months.noteOne : fill(k.months.note, { count: portfolio.projects });
  const things = toLook ? lookLines(t, lang, toLook, ready?.late ?? null, wholeKr, sent) : null;
  /** How many projects have a payment plan. */
  const plansFor = new Set((ready?.plans ?? []).map((p) => p.project ?? p.id)).size;
  const says =
    now.expectedRatio && now.moved
      ? fill(now.moved.toDecimalPlaces(1).isZero() ? k.says.same : now.moved.isNegative() ? k.says.under : k.says.over, {
          dg: pct(lang, now.expectedRatio),
          points: formatPoints(lang, now.moved.abs().toFixed(1)).replace(/^\+/, ""),
        })
      : null;

  // The answer's own picture: which projects moved it. It stands right under the sentence, before the figures (the audit of
  // 2026-12-22: eight figures came before the first chart); with nothing to draw, after them.
  const marginPanel = (
    <Panel aria-labelledby="kf-margins" className={cn("kf-margins", m.rows.length > 0 && "mb-7")}>
      <PanelHead id="kf-margins" title={k.margins.title} info={k.margins.note} />
      <div className="px-5 pt-3 pb-4">
        {m.rows.length === 0 ? (
          <p className="m-0 text-body text-ink-3">{k.margins.none}</p>
        ) : (
          <MarginChart t={t} lang={lang} m={m} open={ways.open} />
        )}
      </div>
      {m.leftOut.length > 0 ? (
        <footer className={PANEL_FOOT}>
          <p className="m-0 text-ink-3">{leftOutText(k, lang, m)}</p>
        </footer>
      ) : null}
    </Panel>
  );

  // Nothing to count yet: said once, with the way on, rather than five tiles of dashes.
  if (projects?.length === 0 && (things?.length ?? 0) === 0 && read.state !== "failed")
    return (
      <section className="view">
        <div ref={body} className={PAGE_BODY}>
          <PageHead title={t.app.keyFigures} actions={<FreshButton t={t} lang={lang} also={() => reread(true)} />} />
          <Panel>
            <EmptyPlace icon="keyFigures" says={k.empty}>
              <AddFiles t={t} />
            </EmptyPlace>
          </Panel>
        </div>
      </section>
    );

  return (
    <section className="view">
      <div ref={body} className={PAGE_BODY}>
        <PageHead
          title={t.app.keyFigures}
          actions={
            <>
              <ExportButton
                below
                t={t}
                lang={lang}
                words={() => [t.export.keyFigures]}
                paper={
                  // While the modules are still read, or couldn't be, half a report would look like a whole one.
                  hasRecords === undefined || (fromRecords && !ready)
                    ? undefined
                    : async () => {
                        const { keyFiguresDocument } = await import("../lib/key-figures-document.ts");
                        const bad = new Set([...(fell ? [k.expected] : []), ...(lateInvoicing ? [k.late] : [])]);
                        return keyFiguresDocument(t, lang, {
                          sender,
                          today,
                          says,
                          figures: figures.map((f) => ({
                            label: f.label,
                            text: f.value === null ? null : f.unit === "kr" ? wholeKr(lang, f.value) : pct(lang, f.value),
                            note: f.note,
                            bad: bad.has(f.label),
                          })),
                          lookAt: things?.flatMap((g) => g.lines.map((l) => ({ number: g.number, name: g.name, what: l.text }))) ?? null,
                          margins: m,
                          leftOut: m.leftOut.length > 0 ? leftOutText(k, lang, m) : null,
                          inOut: inOutShown?.months ?? null,
                          inOutOf:
                            projects && plansFor > 0 && plansFor < projects.length
                              ? fill(k.inOut.some, { plans: plansFor, projects: projects.length })
                              : null,
                          money: fromRecords && moneyShown.length > 0 ? moneyShown : null,
                        });
                      }
                }
                report={() => {
                  const whole = fromRecords && ready ? inAndOut(ready.plans, ready.firms, today, 1200, 1200) : null;
                  return keyFiguresReport(k, {
                    figures: figures.map(({ label: l, value, unit, note }) => ({ label: l, value, unit, note })),
                    margins: m,
                    flow: { of: flow, kinds: flow.kinds.map((x) => kindName(t, x)) },
                    accuracy: { of: hits, kinds: hits.kinds.map((x) => kindName(t, x)) },
                    // Every month in the file, not only those the chart shows.
                    inOut: whole?.months ?? null,
                    undated:
                      whole && whole.undatedCount > 0
                        ? { invoiced: whole.undatedInvoiced, planned: whole.undated.minus(whole.undatedInvoiced) }
                        : null,
                    planned: {
                      plans: plansFor,
                      projects: projects?.length ?? 0,
                    },
                    all:
                      portfolio.projects > 0
                        ? portfolioMonthsTable(
                            t,
                            lang,
                            {
                              finances: sums,
                              notes: [...portfolioAbout(t, portfolio, true, monthsLead), ...portfolioWarnings(t, lang, portfolio, true)],
                            },
                            today.slice(0, 7),
                          )
                        : null,
                    money: fromRecords && ready ? money$ : null,
                    lookAt:
                      // The file keeps the amounts exact: its lines are said again, with kroner and øre.
                      fromRecords && toLook
                        ? lookLines(t, lang, toLook, ready?.late ?? null, kr, sent).flatMap((g) =>
                            g.lines.map((l) => ({ number: g.number, name: g.name, what: l.text })),
                          )
                        : null,
                  });
                }}
              />
              <LookButton
                to={tiles ? "list" : "tiles"}
                label={tiles ? t.tiles.asList : t.tiles.asTiles}
                press={() => {
                  if (section.at !== null) return section.back();
                  setLook(tiles ? "list" : "tiles");
                }}
              />
              <FreshButton t={t} lang={lang} also={() => reread(true)} />
            </>
          }
        />
        {/* The page's sections, each a Tab or two away (the QC of 2026-12-20: the first chart was 24 Tabs in). */}
        {says ? <Answer className={cn("kf-says", tiles && "sr-only")}>{says}</Answer> : null}
        {tiles ? null : (
          <SectionsBar
            label={k.sections.label}
            page={body}
            sections={[
              { ids: ["kf-margins"], name: k.margins.title },
              // How each cost was hit stands right under where the sale goes: one step in the bar, which stays at seven.
              flow.projects.length > 0 ? { ids: ["kf-flow"], name: k.flow.title } : { ids: ["kf-accuracy"], name: k.accuracy.title },
              { ids: ["kf-order-book"], name: k.orderBook.title },
              { ids: ["kf-look"], name: k.lookAt.title },
              { ids: ["kf-in-out"], name: k.sections.inOut },
              { ids: ["kf-money"], name: t.stade.money.title },
              { ids: ["kf-months"], name: k.sections.months },
            ]}
          />
        )}
        {m.rows.length > 0 && !tiles ? marginPanel : null}
        {tiles ? null : (
          <KpiStrip label={k.figures} className={cn("key-figures", !fromRecords && "grid-cols-3")}>
            {figures.map((f) => (
              <Key key={f.label} label={f.label} value={f.shown} note={f.brief ?? f.note} />
            ))}
          </KpiStrip>
        )}
        {read.state === "failed" ? (
          <p className="banner critical mb-4" role="alert">
            {failureText(t, read.failure, "stade")}{" "}
            <button type="button" className={LINK} onClick={() => void reread()}>
              {t.app.tryAgain}
            </button>
          </p>
        ) : null}
        {tiles ? (
          <KeyFiguresTiles
            t={t}
            lang={lang}
            sold={now.soldRatio}
            expected={now.expectedRatio}
            moved={now.moved}
            invoicedShare={now.invoicedShare}
            margins={m.rows}
            coverage={coverage(m, projects)}
            flow={flow}
            hits={hits}
            finances={sums}
            without={withoutMonths(portfolio)}
            today={today}
            numbers={projects.map((p) => p.number)}
            names={new Map(projects.map((p) => [p.number, p.name || p.number]))}
            records={
              fromRecords && read.state !== "failed"
                ? {
                    under: ready && stade.counted > 0 ? stade.under : null,
                    sent: allSent,
                    soon: invoicing && !soonUnknown ? invoicing.soon : null,
                    look: things
                      ? {
                          count: things.reduce((n, g) => n + g.lines.length, 0),
                          projects: things.flatMap((g) => (g.number === "" ? [] : [g.number])),
                        }
                      : null,
                    of: partsOf,
                  }
                : null
            }
            open={ways.open}
            to={section.to}
          />
        ) : (
          <div className="grid gap-4">
            {flow.projects.length > 0 ? <MoneyFlowPanel t={t} lang={lang} flow={flow} colours={colours} open={ways.open} /> : null}
            {hits.kinds.length > 0 ? <AccuracyPanel t={t} lang={lang} of={hits} colours={colours} open={ways.open} /> : null}
            {m.rows.length > 0 ? (
              <OrderBook
                t={t}
                lang={lang}
                rows={m.rows}
                projects={projects ?? []}
                open={ways.open}
                leftOut={
                  m.leftOut.length > 0 ? (
                    <footer className={PANEL_FOOT}>
                      <p className="m-0 text-ink-3">{leftOutText(k, lang, m)}</p>
                    </footer>
                  ) : null
                }
              />
            ) : null}
            {fromRecords && things ? (
              <LookAtPanel t={t} groups={things} ways={ways} />
            ) : fromRecords && read.state === "loading" ? (
              <PanelLoading reading={k.reading} lines={6} />
            ) : null}
            {m.rows.length === 0 ? marginPanel : null}
            {fromRecords && inOutShown && inOutShown.months.length > 0 ? (
              <InOutPanel t={t} lang={lang} months={inOutShown.months} now={today.slice(0, 7)}>
                {inOutShown.months.every((m) => m.invoiced.isZero() && m.planned.isZero()) ? (
                  // Only the subcontractors drawn: said, with the way to where the customers' half comes from.
                  <div className="mt-3 flex flex-wrap items-center justify-between gap-x-3 gap-y-2 text-note text-ink-2">
                    <p className="m-0" id="kf-in-out-none">
                      {k.inOut.noPlans}
                    </p>
                    {ways.toPaymentPlans ? (
                      <QuietButton size="sm" aria-describedby="kf-in-out-none" onClick={() => ways.toPaymentPlans?.(null)}>
                        {k.inOut.toPlans}
                      </QuietButton>
                    ) : null}
                  </div>
                ) : null}
                {/* The months below have every project's: two charts said Faktureret and weren't alike (the audit of 2026-12-22). */}
                {plansFor > 0 && plansFor < projects.length ? (
                  <p className="m-0 mt-3 text-note text-ink-2">
                    {fill(portfolio.projects > 0 ? k.inOut.someBelow : k.inOut.some, {
                      plans: plansFor,
                      projects: projects.length,
                      title: t.timeline.portfolioMonths,
                    })}
                  </p>
                ) : null}
                {inOutShown.undatedCount > 0 || inOutShown.earlier > 0 || inOutShown.later > 0 ? (
                  <div className="mt-3 grid gap-1 text-note text-ink-3">
                    {inOutShown.undatedCount > 0 ? (
                      <p className="m-0">
                        {sentence(
                          fill(inOutShown.undatedCount === 1 ? k.inOut.undatedOne : k.inOut.undated, {
                            count: inOutShown.undatedCount,
                            amount: kr(lang, inOutShown.undated),
                          }),
                        )}
                      </p>
                    ) : null}
                    {inOutShown.earlier > 0 || inOutShown.later > 0 ? (
                      <p className="m-0">
                        {fill(k.inOut.outside, {
                          from: formatMonth(lang, inOutShown.months[0]?.month ?? ""),
                          to: formatMonth(lang, inOutShown.months.at(-1)?.month ?? ""),
                        })}
                      </p>
                    ) : null}
                  </div>
                ) : null}
              </InOutPanel>
            ) : null}
            {fromRecords && ready && moneyShown.length > 0 ? (
              <MoneyPanel t={t} lang={lang} months={moneyShown} id="kf-money" className="kf-money" />
            ) : null}
            {portfolio.projects > 0 ? (
              <div className="kf-months">
                <MonthsPanel
                  t={t}
                  lang={lang}
                  finances={sums}
                  summed={{
                    id: "kf-months",
                    title: t.timeline.portfolioMonths,
                    notes: portfolioAbout(t, portfolio, false, monthsLead),
                    warnings: portfolioWarnings(t, lang, portfolio),
                    blank: t.timeline.portfolioBlank,
                    empty: t.timeline.portfolioEmpty,
                    chart: span ? within(sums, span.from, span.to) : undefined,
                    // The plot's edges where Ind og ud's and Hvor er pengene's are (stade-chart.tsx: LEFT, and 8px at the
                    // right), so each month sits under its own in the charts above.
                    inset: span ? "ml-[64px] mr-[8px]" : undefined,
                  }}
                />
              </div>
            ) : null}
          </div>
        )}
      </div>
    </section>
  );
}

/** A figure in the bad colour with its icon, and the word for a screen reader, where it is to be looked at. */
function Flagged({ on, said, children }: { on: boolean; said: string; children: ReactNode }) {
  if (!on) return <>{children}</>;
  return (
    <span className="inline-flex items-center gap-1.5 text-bad">
      <Icon name="attention" size={17} />
      {children}
      <span className="sr-only">{said}</span>
    </span>
  );
}

// ── At se på ─────────────────────────────────────────────────────────────────────────────────────────────────────────

type Way = "project" | "plan" | "stade" | "subcontracts" | "hours";

interface LookLine {
  readonly text: string;
  readonly tone: "bad" | "warn";
  /** Where it is fixed; null where the project's own button, above the lines, is the way. */
  readonly way: { readonly to: Way; readonly plan?: string } | null;
}

interface LookGroup {
  readonly number: string;
  readonly name: string;
  readonly key: string | null;
  readonly lines: readonly LookLine[];
}

/** What there is to look at, in words: a group per project, then the hours, which are everyone's. */
function lookLines(
  t: DesktopUi,
  lang: Lang,
  look: readonly LookAtProject[],
  late: readonly LateHours[] | null,
  /** How an amount is written: whole kroner on screen, exact in the export. */
  money: (lang: Lang, d: Dec) => string,
  /** What each project has marked invoiced and not booked yet. */
  sent: ReadonlyMap<string, Dec>,
): LookGroup[] {
  const c = t.keyFigures.lookAt;
  const said = (l: LookAt, number: string): LookLine => {
    switch (l.kind) {
      case "fell":
        return { text: fill(c.fell, { points: formatPoints(lang, l.moved.abs().toFixed(1)).replace(/^\+/, "") }), tone: "bad", way: null };
      case "over-budget":
        return { text: l.by ? fill(c.overBudgetBy, { amount: money(lang, l.by) }) : c.overBudget, tone: "bad", way: null };
      case "instalments-overdue":
        return {
          text: fill(l.count === 1 ? c.instalmentsOne : c.instalments, {
            count: l.count,
            amount: money(lang, l.amount),
            date: formatDate(lang, l.oldest),
          }),
          tone: "bad",
          way: { to: "plan", plan: l.plan },
        };
      case "stade":
        return {
          text:
            l.flaw.kind === "month-missing"
              ? fill(c.stadeMissing, { month: formatMonth(lang, l.flaw.month) })
              : l.flaw.kind === "under-invoiced"
                ? also(
                    fill(c.underInvoiced, { amount: money(lang, l.flaw.amount.abs()), month: formatMonth(lang, l.flaw.month) }),
                    sent.has(number) ? fill(t.stade.unbooked, { amount: money(lang, sent.get(number) as Dec) }) : null,
                  )
                : fill(c.costAhead, { month: formatMonth(lang, l.flaw.month) }),
          tone: "warn",
          way: { to: "stade" },
        };
      case "other-currency": {
        const { apart } = l;
        const currency = apart.currency;
        return apart.what === "payment-plan"
          ? { text: fill(c.otherPlan, { currency }), tone: "warn", way: { to: "plan", plan: apart.id } }
          : apart.what === "stade"
            ? { text: fill(c.otherStade, { currency }), tone: "warn", way: { to: "stade" } }
            : { text: fill(c.otherFirm, { firm: apart.firm, currency }), tone: "warn", way: { to: "subcontracts" } };
      }
      case "subcontract":
        return {
          text:
            l.flaw.kind === "beyond-work"
              ? fill(c.beyondWork, { firm: l.firm, invoice: l.invoice, amount: money(lang, l.flaw.beyond) })
              : l.flaw.kind === "beyond-contract"
                ? fill(c.beyondContract, { firm: l.firm, invoice: l.invoice, amount: money(lang, l.flaw.over) })
                : fill(l.flaw.days === -1 ? c.dueOverOne : c.dueOver, { firm: l.firm, invoice: l.invoice, days: -l.flaw.days }),
          tone: "bad",
          way: { to: "subcontracts" },
        };
    }
  };
  const groups: LookGroup[] = look.map((p) => ({
    number: p.number,
    name: p.name,
    key: p.key,
    lines: p.items.map((l) => said(l, p.number)),
  }));
  if (late && late.length > 0)
    groups.push({
      number: "",
      name: c.everyone,
      key: null,
      lines: late.map((l) => ({
        text: l.month
          ? fill(l.count === 1 ? c.hoursOne : c.hours, { month: formatMonth(lang, l.period.from.slice(0, 7)), count: l.count })
          : fill(l.count === 1 ? c.hoursPeriodOne : c.hoursPeriod, { period: periodSpan(lang, l.period, true), count: l.count }),
        tone: "warn",
        way: { to: "hours" },
      })),
    });
  return groups;
}

function LookAtPanel({ t, groups, ways }: { t: DesktopUi; groups: readonly LookGroup[]; ways: Ways }) {
  const c = t.keyFigures.lookAt;
  const [all, setAll] = useState(false);
  const id = useId();
  const count = groups.reduce((n, g) => n + g.lines.length, 0);
  const projects = groups.filter((g) => g.number !== "").length;
  const summary =
    count === 0
      ? c.none
      : count === 1 && projects <= 1
        ? c.summaryOne
        : projects <= 1
          ? fill(c.summaryOneProject, { count })
          : fill(c.summary, { count, projects });
  const shown = all ? groups : groups.slice(0, LOOK_SHOWN);
  const go = (way: NonNullable<LookLine["way"]>, g: LookGroup): (() => void) | null => {
    if (way.to === "plan" && way.plan && ways.toPaymentPlans) {
      const plan = way.plan;
      const to = ways.toPaymentPlans;
      return () => to({ kind: "plan", id: plan });
    }
    if (way.to === "stade" && ways.toStade && g.number) {
      const to = ways.toStade;
      return () => to(g.number);
    }
    if (way.to === "subcontracts" && ways.toSubcontracts && g.number) {
      const to = ways.toSubcontracts;
      return () => to(g.number);
    }
    if (way.to === "hours" && ways.toHours) return ways.toHours;
    return null;
  };
  const words: Readonly<Record<Way, string>> = {
    project: c.open.project,
    plan: c.open.plan,
    stade: c.open.stade,
    subcontracts: c.open.subcontracts,
    hours: c.open.hours,
  };
  return (
    <Panel aria-labelledby="kf-look" className="kf-look">
      <PanelHead id="kf-look" title={c.title} description={count === 0 ? c.none : summary} info={count === 0 ? undefined : c.note} />
      {count > 0 ? (
        <ul className="m-0 grid list-none gap-0 p-0 px-5 pt-2 pb-4">
          {shown.map((g, gi) => {
            const given = new Set<string>();
            return (
              <li key={g.number || "everyone"} className={cn("grid gap-1.5 py-3", gi > 0 && "border-border border-t")}>
                <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                  {/* The project's name is the way to its page, as a row's is in the lists, rather than an "Åbn
                      projektet" beside every project (4 of the panel's 11 buttons in the review of 2026-12-21). */}
                  <h3 className="m-0 font-semibold text-body text-ink">
                    {g.key ? (
                      <button
                        type="button"
                        className="row-link cursor-pointer border-0 bg-transparent p-0 text-left font-semibold text-ink decoration-[var(--line-strong)] underline-offset-[3px] hover:underline"
                        aria-describedby={`${id}-${gi}-0`}
                        onClick={() => {
                          if (g.key) ways.open(g.key);
                        }}
                      >
                        <span className="font-normal text-ink-3 tabular-nums">{g.number}</span> {g.name}
                      </button>
                    ) : (
                      <>
                        {g.number ? (
                          <>
                            <span className="font-normal text-ink-3 tabular-nums">{g.number}</span>{" "}
                          </>
                        ) : null}
                        {g.name}
                      </>
                    )}
                  </h3>
                </div>
                <ul className="m-0 grid list-none gap-1 p-0">
                  {g.lines.map((l, li) => {
                    const way = l.way;
                    const run = way ? go(way, g) : null;
                    const key = way ? `${way.to}:${way.plan ?? ""}` : "";
                    const button = way && run && !given.has(key);
                    if (button) given.add(key);
                    const lineId = `${id}-${gi}-${li}`;
                    return (
                      <li
                        key={`${l.way?.to ?? ""}:${l.text}`}
                        className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-body"
                      >
                        <span id={lineId} className="inline-flex min-w-0 items-start gap-2 text-ink-2">
                          <Icon name="attention" size={14} className={cn("mt-[2px]", l.tone === "bad" ? "text-bad" : "text-warn")} />
                          <span>{l.text}</span>
                        </span>
                        {button && way ? (
                          <QuietButton size="sm" aria-describedby={lineId} onClick={run}>
                            {words[way.to]}
                          </QuietButton>
                        ) : null}
                      </li>
                    );
                  })}
                </ul>
              </li>
            );
          })}
        </ul>
      ) : null}
      {groups.length > LOOK_SHOWN ? (
        <div className="px-5 pb-4">
          <QuietButton size="sm" onClick={() => setAll((v) => !v)} aria-expanded={all}>
            {all ? t.keyFigures.margins.fewer : fill(t.keyFigures.margins.more, { count: groups.length })}
          </QuietButton>
        </div>
      ) : null}
    </Panel>
  );
}

/** A share as a thin meter under its figure, in the invoiced violet: drawing only, the note beside it says it. */
function Share({ share }: { share: Dec }) {
  const width = Math.max(0, Math.min(100, Number(share.toFixed(1))));
  return (
    <span
      className="mt-2.5 block h-[6px] overflow-hidden rounded-full bg-track forced-colors:border forced-colors:border-[CanvasText]"
      aria-hidden="true"
    >
      <span className="block h-full rounded-full bg-series-invoiced forced-colors:bg-[Highlight]" style={{ width: `${width}%` }} />
    </span>
  );
}

function stadeNote(k: DesktopUi["keyFigures"], counted: number, unknown: number): string {
  const said = counted === 0 ? k.stadeNone : counted === 1 ? k.stadeNoteOne : fill(k.stadeNote, { count: counted });
  return also(said, unknown > 0 ? fill(k.stadeUnknown, { count: unknown }) : null);
}

/** How many projects a figure leaves out, said beside it (FIN-011); nothing where none is. */
function leftOut(k: DesktopUi["keyFigures"], count: number): string | null {
  return count === 0 ? null : count === 1 ? k.leftOutOne : fill(k.leftOut, { count });
}

function noMargin(k: DesktopUi["keyFigures"], count: number): string | null {
  return count === 0 ? null : count === 1 ? k.noMarginOne : fill(k.noMargin, { count });
}

const also = (said: string, more: string | null) => (more ? `${said} · ${more}` : said);
/** A sentence ending on an amount ("… 254.720,00 kr.") ends with one full stop, not two. */
const sentence = (text: string) => text.replace(/\.\.$/, ".");

/** Which projects DG per project leaves out, and why: "Ikke med: 2 uden Budgetark og 1 uden omsætning endnu." */
function leftOutText(k: DesktopUi["keyFigures"], lang: Lang, m: Margins): string {
  const c = k.margins;
  const n = (why: Margins["leftOut"][number]["why"]) => m.leftOut.filter((l) => l.why === why).length;
  const parts = [
    [n("no-budgetark"), c.noBudgetarkOne, c.noBudgetark],
    [n("unknown"), c.unknownOne, c.unknown],
    [n("nothing-sold"), c.nothingSoldOne, c.nothingSold],
  ] as const;
  const list = parts.flatMap(([count, one, many]) => (count === 0 ? [] : [count === 1 ? one : fill(many, { count })]));
  return fill(c.leftOut, { list: new Intl.ListFormat(LOCALES[lang], { type: "conjunction" }).format(list) });
}

// ── DG per project ───────────────────────────────────────────────────────────────────────────────────────────────────

const ROW =
  "grid w-full grid-cols-[minmax(0,15rem)_minmax(0,1fr)_8.5rem_8.5rem] items-center gap-x-4 @max-[700px]/work:grid-cols-[minmax(0,1fr)_auto]";

function MarginChart({ t, lang, m, open }: { t: DesktopUi; lang: Lang; m: Margins; open: (key: string) => void }) {
  const c = t.keyFigures.margins;
  const [all, setAll] = useState(false);
  // The axis is all the projects', so it stays put when more are shown.
  const axis = dgAxis(m.rows);
  const rows = all ? m.rows : m.rows.slice(0, SHOWN);
  return (
    <div className="margin-chart">
      <ChartKey
        keys={[
          ["size-[10px] rounded-full border-2 border-ink-3 bg-card forced-colors:border-[CanvasText]", c.sold],
          ["size-[10px] rounded-full bg-ink forced-colors:bg-[CanvasText]", c.expected],
          ["size-[10px] rounded-full bg-bad forced-colors:bg-[Highlight]", fill(c.fell, { points: FELL_POINTS })],
        ]}
      />
      <div className="relative mt-2">
        {/* The gridlines, drawn once behind every row so they run unbroken. On a narrow page, where a row's name is above
            its line, each row draws its own. */}
        <div className={cn(ROW, "pointer-events-none absolute inset-0 px-2 @max-[700px]/work:hidden")} aria-hidden="true">
          <span />
          <span className="relative self-stretch">
            <Gridlines axis={axis} />
          </span>
        </div>
        <ul className="m-0 grid list-none gap-0 p-0">
          {rows.map((r) => (
            <li key={r.key}>
              <MarginLine t={t} lang={lang} r={r} axis={axis} open={open} />
            </li>
          ))}
        </ul>
      </div>
      <div className={cn(ROW, "mt-1 px-2")} aria-hidden="true">
        <span className="pr-2 text-right text-note text-ink-3 @max-[700px]/work:hidden">{c.axis}</span>
        <span className="relative h-[16px] @max-[700px]/work:col-span-2">
          {axis.ticks.map((v) => (
            <span
              key={v}
              className="absolute top-0 -translate-x-1/2 text-note text-ink-3 tabular-nums"
              style={{ left: `${((v - axis.from) / (axis.to - axis.from)) * 100}%` }}
            >
              {formatPercent(lang, String(v), 0)}
            </span>
          ))}
        </span>
      </div>
      {m.rows.length > SHOWN ? (
        <QuietButton size="sm" className="mt-3" onClick={() => setAll((v) => !v)} aria-expanded={all}>
          {all ? c.fewer : fill(c.more, { count: m.rows.length })}
        </QuietButton>
      ) : null}
    </div>
  );
}

/** The DG axis's lines, from top to bottom of what holds them; 0 stronger than the rest. */
function Gridlines({ axis, className }: { axis: DgAxis; className?: string }) {
  return axis.ticks.map((v) => (
    <span
      key={v}
      className={cn("absolute inset-y-0 w-px", v === 0 ? "bg-line-strong" : "bg-border", className)}
      style={{ left: `${((v - axis.from) / (axis.to - axis.from)) * 100}%` }}
    />
  ));
}

function MarginLine({ t, lang, r, axis, open }: { t: DesktopUi; lang: Lang; r: MarginRow; axis: DgAxis; open: (key: string) => void }) {
  const c = t.keyFigures.margins;
  const fell = r.moved.lt(-FELL_POINTS);
  const sold = along(axis, r.soldRatio);
  const expected = along(axis, r.expectedRatio);
  const points = r.moved.isZero() ? c.same : formatPoints(lang, r.moved.toFixed(1));
  const said = fill(c.row, {
    project: label(r.number, r.name),
    sold: pct(lang, r.soldRatio),
    expected: pct(lang, r.expectedRatio),
    points,
  });
  return (
    <button
      type="button"
      className={cn(
        ROW,
        "pointer-coarse:min-h-11 rounded-lg px-2 py-[6px] text-left text-body hover:bg-hover focus-visible:shadow-[inset_0_0_0_2px_var(--accent)] focus-visible:outline-hidden @max-[700px]/work:gap-y-1",
        "forced-colors:focus-visible:outline-2 forced-colors:focus-visible:outline-[CanvasText] forced-colors:focus-visible:outline-solid",
      )}
      title={said}
      onClick={() => open(r.key)}
    >
      <span className="sr-only">{said}</span>
      <span className="min-w-0 truncate" aria-hidden="true">
        <span className="mr-1 text-ink-3 tabular-nums">{r.number}</span> <span className="font-medium text-ink">{r.name}</span>
      </span>
      <span className="relative h-[18px] @max-[700px]/work:col-span-2 @max-[700px]/work:row-start-2" aria-hidden="true">
        <Gridlines axis={axis} className="hidden @max-[700px]/work:block" />
        <span
          className={cn(
            "absolute top-1/2 h-[2px] -translate-y-1/2 rounded-full",
            fell ? "bg-bad forced-colors:bg-[Highlight]" : "bg-ink-3 forced-colors:bg-[CanvasText]",
          )}
          style={{ left: `${Math.min(sold, expected)}%`, width: `${Math.abs(expected - sold)}%` }}
        />
        <span
          className="absolute top-1/2 size-[10px] -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-ink-3 bg-card forced-colors:border-[CanvasText]"
          style={{ left: `${sold}%` }}
        />
        <span
          className={cn(
            "absolute top-1/2 size-[10px] -translate-x-1/2 -translate-y-1/2 rounded-full shadow-[0_0_0_2px_var(--surface)]",
            fell ? "bg-bad forced-colors:bg-[Highlight]" : "bg-ink forced-colors:bg-[CanvasText]",
          )}
          style={{ left: `${expected}%` }}
        />
      </span>
      <span className="whitespace-nowrap text-right text-note text-ink-2 tabular-nums" aria-hidden="true">
        {/* Where the points beside it aren't shown, the fall is said by the icon here. */}
        {fell ? <Icon name="attention" size={13} className="mr-1 hidden align-[-2px] text-bad @max-[700px]/work:inline" /> : null}
        {pct(lang, r.soldRatio)} → <span className={cn("font-medium", fell ? "text-bad" : "text-ink")}>{pct(lang, r.expectedRatio)}</span>
      </span>
      <span
        className={cn(
          "inline-flex items-center justify-end gap-1 whitespace-nowrap text-right text-note tabular-nums @max-[700px]/work:hidden",
          fell ? "text-bad" : "text-ink-3",
        )}
        aria-hidden="true"
      >
        {fell ? <Icon name="attention" size={13} /> : null}
        {points}
      </span>
    </button>
  );
}
