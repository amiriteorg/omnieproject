import type { Dec } from "@omnie/finance";
import { type DesktopUi, fill, formatMoney, formatPercent, formatPoints, type Lang, LOCALES } from "@omnie/localization";
import { type ReactNode, useCallback, useEffect, useMemo, useState } from "react";
import type { Loaded } from "../app.tsx";
import { LINK, PAGE_BODY, PageHead } from "../components/page.tsx";
import { ChartKey, KpiStrip, PANEL_FOOT, Panel, PanelHead, QuietButton } from "../components/panel.tsx";
import { ExportButton } from "../components.tsx";
import { Icon } from "../icons.tsx";
import {
  along,
  type DgAxis,
  dgAxis,
  FELL_POINTS,
  keyFiguresReport,
  type MarginRow,
  type Margins,
  margins,
  portfolioNow,
  stadeNow,
} from "../lib/key-figures.ts";
import { localToday } from "../lib/phases.ts";
import { portfolioMonths } from "../lib/portfolio-months.ts";
import { type RecordsFailure, recordsHere } from "../lib/records.ts";
import { type KeptStade, readStades, sheetInvoiced, stadeRows, whereTheMoneyIs } from "../lib/stade-record.ts";
import { type FirmRow, readSubcontracts, totals } from "../lib/subcontracts.ts";
import { cn } from "../lib/utils.ts";
import { failureText, Key, money } from "./calculation-editor.tsx";
import { MonthsPanel } from "./finances.tsx";
import { MoneyChart } from "./stade-chart.tsx";
import { portfolioNotes } from "./timeline.tsx";

// Nøgletal (module 9): the business on one page, for people who read a picture faster than a table. Six figures now; each
// project's DG as sold and as expected, as a dot and a line between them (the most fallen first, one press opens the
// project); where the money is month by month (Stade's chart, over every project with a stade); and the Budgetarks' months
// added up (Tidslinje's). Read-only: each figure's fix is in its own place. A project whose figure can't be known is left
// out of that figure and said, never taken for 0. Where the organization has no records (the desktop app), the figures
// that come from them aren't shown.

/** DG per project shows the most fallen this many, then all on asking. */
const SHOWN = 12;

type RecordsRead =
  | { readonly state: "loading" }
  | { readonly state: "failed"; readonly failure: RecordsFailure }
  | { readonly state: "ready"; readonly stades: readonly KeptStade[]; readonly firms: readonly FirmRow[] };

const kr = (lang: Lang, d: Dec) => formatMoney(lang, d.toDecimalPlaces(2).toFixed(), "DKK");
const pct = (lang: Lang, d: Dec) => formatPercent(lang, d.toFixed(1));
const label = (number: string, name: string) => (name ? `${number} ${name}` : number);

export function KeyFiguresView({
  t,
  lang,
  loaded,
  orgId,
  waiting = false,
  open,
}: {
  t: DesktopUi;
  lang: Lang;
  loaded: Loaded;
  /** The organization whose records are read (stade, subcontractors); null in the demo and the desktop app. */
  orgId: string | null;
  /** Whether who is signed in is still being asked: the records wait for it. */
  waiting?: boolean;
  /** Opens a project's page. */
  open: (key: string) => void;
}) {
  const k = t.keyFigures;
  const projects = loaded.data?.projects;
  const m = useMemo(() => margins(projects ?? []), [projects]);
  const now = useMemo(() => portfolioNow(projects ?? [], m), [projects, m]);
  const portfolio = useMemo(() => portfolioMonths(projects ?? []), [projects]);

  // The organization's stades and subcontracts, where it has records; undefined while that is asked, null where none.
  const [hasRecords, setHasRecords] = useState<boolean | undefined>(undefined);
  const [read, setRead] = useState<RecordsRead>({ state: "loading" });
  const reread = useCallback(async () => {
    if (waiting) return;
    const records = await recordsHere(orgId);
    setHasRecords(records !== null);
    if (!records) return;
    setRead({ state: "loading" });
    const [stades, firms] = await Promise.all([readStades(records), readSubcontracts(records, localToday())]);
    if (stades.state === "failed") setRead({ state: "failed", failure: stades.failure });
    else if (firms.state === "failed") setRead({ state: "failed", failure: firms.failure });
    else setRead({ state: "ready", stades: stades.kept, firms: firms.firms });
  }, [orgId, waiting]);
  useEffect(() => {
    void reread();
  }, [reread]);

  const ready = read.state === "ready" ? read : null;
  // Each stade's months, what was invoiced by each month's end from the project's Budgetark, as Stade says it.
  const stadeMonths = useMemo(
    () =>
      (ready?.stades ?? []).map((kept) => {
        const project = projects?.find((p) => p.number === kept.head.project);
        return stadeRows(kept.stade, (month) => sheetInvoiced(project?.plan, month));
      }),
    [ready, projects],
  );
  const stade = useMemo(() => stadeNow(stadeMonths), [stadeMonths]);
  const money$ = useMemo(() => whereTheMoneyIs(stadeMonths.map((rows) => ({ rows }))), [stadeMonths]);
  const decide = useMemo(() => (ready ? totals(ready.firms, localToday()) : null), [ready]);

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
  const fromRecords = hasRecords === true;
  const recordsNote = read.state === "loading" ? k.reading : null;
  // The figures, as shown and as exported: the same words.
  const figures: {
    readonly label: string;
    readonly value: Dec | null;
    readonly unit: "kr" | "percent";
    readonly note: string;
    readonly shown: ReactNode;
  }[] = [
    {
      label: k.sold,
      value: now.counted > 0 ? now.revenue : null,
      unit: "kr",
      note:
        now.counted > 0 && now.soldRatio
          ? also(fill(k.soldNote, { ratio: pct(lang, now.soldRatio), amount: kr(lang, now.sold) }), leftOut(k, now.leftOut))
          : k.soldNone,
      shown: now.counted > 0 ? money(lang, now.revenue) : null,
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
        <span className={cn("inline-flex items-center gap-1.5", fell && "text-bad")}>
          {fell ? <Icon name="attention" size={17} /> : null}
          {pct(lang, now.expectedRatio)}
          {fell ? <span className="sr-only">{k.fell}</span> : null}
        </span>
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
            label: k.under,
            value: ready && stade.counted > 0 ? stade.under : null,
            unit: "kr" as const,
            note: recordsNote ?? stadeNote(k, stade.counted, stade.unknown),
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

  return (
    <section className="view">
      <div className={PAGE_BODY}>
        <PageHead
          title={t.app.keyFigures}
          summary={projects.length === 1 ? k.summaryOne : fill(k.summary, { count: projects.length })}
          actions={
            <ExportButton
              below
              t={t}
              lang={lang}
              words={() => [t.export.keyFigures]}
              report={() =>
                keyFiguresReport(
                  k,
                  figures.map(({ label: l, value, unit, note }) => ({ label: l, value, unit, note })),
                  m,
                  fromRecords && ready ? money$ : null,
                )
              }
            />
          }
        />
        <KpiStrip label={k.figures} className="key-figures grid-cols-3 @max-[900px]/work:grid-cols-2 @max-[520px]/work:grid-cols-1">
          {figures.map((f) => (
            <Key key={f.label} label={f.label} value={f.shown} note={f.note} />
          ))}
        </KpiStrip>
        {read.state === "failed" ? (
          <p className="banner critical mb-4" role="alert">
            {failureText(t, read.failure, "stade")}{" "}
            <button type="button" className={LINK} onClick={() => void reread()}>
              {t.app.tryAgain}
            </button>
          </p>
        ) : null}
        <div className="grid gap-4">
          <Panel aria-labelledby="kf-margins" className="kf-margins">
            <PanelHead id="kf-margins" title={k.margins.title} description={k.margins.note} />
            <div className="px-5 pt-3 pb-4">
              {m.rows.length === 0 ? (
                <p className="m-0 text-[13px] text-ink-3">{k.margins.none}</p>
              ) : (
                <MarginChart t={t} lang={lang} m={m} open={open} />
              )}
            </div>
            {m.leftOut.length > 0 ? (
              <footer className={PANEL_FOOT}>
                <p className="m-0 text-ink-3">{leftOutText(k, lang, m)}</p>
              </footer>
            ) : null}
          </Panel>
          {fromRecords && ready && money$.length > 0 ? (
            <Panel aria-labelledby="kf-money" className="kf-money px-5 pb-4">
              <PanelHead id="kf-money" className="px-0" title={t.stade.money.title} description={t.stade.money.note} />
              <div className="mt-3">
                <MoneyChart t={t} lang={lang} months={money$} />
              </div>
            </Panel>
          ) : null}
          {portfolio.projects > 0 ? (
            <div className="kf-months">
              <MonthsPanel
                t={t}
                lang={lang}
                finances={portfolio.finances}
                summed={{
                  title: t.timeline.portfolioMonths,
                  notes: portfolioNotes(t, lang, portfolio, false, monthsLead),
                  blank: t.timeline.portfolioBlank,
                  empty: t.timeline.portfolioEmpty,
                }}
              />
            </div>
          ) : null}
        </div>
      </div>
    </section>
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

const also = (said: string, more: string | null) => (more ? `${said} · ${more}` : said);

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
      <ul className="m-0 mt-2 grid list-none gap-0 p-0">
        {rows.map((r) => (
          <li key={r.key}>
            <MarginLine t={t} lang={lang} r={r} axis={axis} open={open} />
          </li>
        ))}
      </ul>
      <div className={cn(ROW, "mt-1 px-2 @max-[700px]/work:hidden")} aria-hidden="true">
        <span className="pr-2 text-right text-[11.5px] text-ink-3">{c.axis}</span>
        <span className="relative h-[16px]">
          {axis.ticks.map((v) => (
            <span
              key={v}
              className="absolute top-0 -translate-x-1/2 text-[11.5px] text-ink-3 tabular-nums"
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
        "rounded-lg px-2 py-[6px] text-left text-[13px] hover:bg-hover focus-visible:shadow-[inset_0_0_0_2px_var(--accent)] focus-visible:outline-hidden @max-[700px]/work:gap-y-1",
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
        {axis.ticks.map((v) => (
          <span
            key={v}
            className={cn("absolute inset-y-0 w-px", v === 0 ? "bg-line-strong" : "bg-border")}
            style={{ left: `${((v - axis.from) / (axis.to - axis.from)) * 100}%` }}
          />
        ))}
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
      <span className="whitespace-nowrap text-right text-[12.5px] text-ink-2 tabular-nums" aria-hidden="true">
        {/* Where the points beside it aren't shown, the fall is said by the icon here. */}
        {fell ? <Icon name="attention" size={13} className="mr-1 hidden align-[-2px] text-bad @max-[700px]/work:inline" /> : null}
        {pct(lang, r.soldRatio)} → <span className={cn("font-medium", fell ? "text-bad" : "text-ink")}>{pct(lang, r.expectedRatio)}</span>
      </span>
      <span
        className={cn(
          "inline-flex items-center justify-end gap-1 whitespace-nowrap text-right text-[12.5px] tabular-nums @max-[700px]/work:hidden",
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
