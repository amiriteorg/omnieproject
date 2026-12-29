import { type Dec, type ProjectStade, parseDecimal, STADE_LIMITS } from "@omnie/finance";
import { type DesktopUi, fill, formatAgo, formatMonth, formatPercent, type Lang } from "@omnie/localization";
import { type FormEvent, type KeyboardEvent, Suspense, useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { EmptyForRole, EmptyPlace } from "../components/empty-place.tsx";
import { GridComing } from "../components/grid-coming.tsx";
import { LookPicker } from "../components/look-button.tsx";
import { MoreMenu } from "../components/more-menu.tsx";
import { ANSWER_ROW, Answer, EMPTY, FIELD, FIELD_LABEL, LINK, PAGE_BODY, PageHead, SELECT_PILL, TD, TH } from "../components/page.tsx";
import { Panel, PanelHead, QuietButton, Reading } from "../components/panel.tsx";
import { ProjectField } from "../components/project-field.tsx";
import { PINNED, ScrollX } from "../components/scroll-x.tsx";
import { Button } from "../components/ui/button.tsx";
import { ExportButton, errorText } from "../components.tsx";
import { Icon } from "../icons.tsx";
import { newId, plain } from "../lib/calculation.ts";
import { api, type EconomicInvoice, errorCode } from "../lib/ipc.ts";
import { useLook } from "../lib/look.ts";
import { notBooked, readMarked } from "../lib/marked.ts";
import { localToday } from "../lib/phases.ts";
import { MAC } from "../lib/platform.ts";
import { projectColours } from "../lib/project-colours.ts";
import { recordAsked, sayRecord, useRecordHistory } from "../lib/record-history.ts";
import { mayWrite, type Names, type RecordHead, type Records, type RecordsFailure, recordsHere } from "../lib/records.ts";
import { useRecordsNews } from "../lib/records-news.ts";
import { shortDay } from "../lib/short-day.ts";
import type { StadeFile } from "../lib/stade-file.ts";
import {
  addMonth,
  addPart,
  economicInvoiced,
  type Invoiced,
  type KeptStade,
  knownInvoiced,
  monthToAdd,
  newStade,
  readStades,
  removeMonth,
  removePart,
  STADE_KIND,
  type StadeFlaw,
  type StadeProject,
  type StadeRow,
  type StadesRead,
  sameStade,
  setMonthNote,
  setPart,
  setPercent,
  stadeFlaws,
  stadeOf,
  stadeRows,
  tidyStade,
  whereTheMoneyIs,
} from "../lib/stade-record.ts";
import { stadeSays, stadeTotals } from "../lib/stade-says.ts";
import { useUndoKey } from "../lib/undo-key.ts";
import { holdsUnsaved } from "../lib/unsaved.ts";
import { cn } from "../lib/utils.ts";
import { SAME, SheetMessage, type SheetSaid, useKeepNext, useRecordSheet } from "./as-sheet.tsx";
import { Look, projectLabel, type Said } from "./budget-editor.tsx";
import { fieldInError, NARROW, NumberField, TextField } from "./calculation-fields.tsx";
import type { PlansTarget } from "./payment-plans.tsx";
import { amount, FailureBanner, failureText } from "./record-words.tsx";
import { retryable } from "./retryable.ts";
import { MoneyPanel, ProgressChart } from "./stade-chart.tsx";
import { StadeTiles } from "./stade-tiles.tsx";

/** The grid, loaded when it is shown: a phone never asks for it. */
const StadeGrid = retryable(() => import("./stade-grid.tsx").then((m) => ({ default: m.StadeGrid })));

// Stade (module 6): how far each project's work has got, month by month, its work done beside what it has invoiced, and
// across the projects where the money is: work done and not yet invoiced, and invoicing ahead of the work. Kept in the
// organization's store on the portal (ADR-0010), or the demo's in the page's memory; the desktop app has none yet and
// doesn't offer the place. What was invoiced is the Budgetark's months, or e-conomic's invoices read when a person asks
// (ADR-0002), never kept. Each change is a step Undo takes back; what to look at is said with its fix.

const WIDE_COLUMN = "hidden @min-[900px]/work:table-cell";

/** What is open: a kept stade, or a new one not saved yet. */
type Opened = { readonly kind: "stored"; readonly id: string } | { readonly kind: "new"; readonly key: string; readonly working: Working };

interface Working {
  readonly stade: ProjectStade;
  readonly project: string | null;
}

/** The stade open when the person went to another place, and the changes not saved, by stade: there again on coming back. */
let lastOpened: Opened | null = null;
const drafts = new Map<string, { readonly opened: Opened; readonly working: Working; readonly from: number | null }>();
const draftKey = (o: Opened) => (o.kind === "stored" ? o.id : `new:${o.key}`);
let editing = false;
const ask = (e: BeforeUnloadEvent) => e.preventDefault();
function guard(): void {
  window.removeEventListener("beforeunload", ask);
  if (editing || drafts.size > 0) window.addEventListener("beforeunload", ask);
}
holdsUnsaved(() => editing || drafts.size > 0);

/** What the project's page asked Stade to show when it opens: a project's stade, made where it has none. */
let askedFor: string | null = null;
export function showInStade(project: string | null): void {
  sayRecord("stade", null);
  askedFor = project;
  lastOpened = null;
}

/** What was invoiced by a month's end, and where the Budgetark ends before that month, the month its figure is from. */
function InvoicedAmount({ t, lang, invoiced }: { t: DesktopUi; lang: Lang; invoiced: Invoiced | null }) {
  if (!invoiced) return <span className="text-ink-3">–</span>;
  // From the Budgetark, which knows it up to a month: short under it, in full for who asks.
  const asOf = invoiced.asOf ? fill(t.stade.asOf, { month: formatMonth(lang, invoiced.asOf) }) : null;
  return (
    <span title={asOf ?? undefined}>
      {amount(lang, invoiced.amount)}
      {asOf && invoiced.asOf ? (
        <span className="block text-note text-ink-3">
          <span className="sr-only">{asOf}</span>
          <span aria-hidden="true">{formatMonth(lang, invoiced.asOf, "short")}</span>
        </span>
      ) : null}
    </span>
  );
}

/** What was invoiced by a month's end for a project: e-conomic's invoices where they were read, else the Budgetark's, else its payment plan's. */
const invoicedFor =
  (project: StadeProject | undefined, invoices: readonly EconomicInvoice[] | null) =>
  (month: string): Invoiced | null =>
    invoices ? economicInvoiced(invoices, month) : knownInvoiced(project, month);

type List = { readonly state: "loading" } | StadesRead;

export function StadeView({
  t,
  lang,
  orgId,
  role,
  projects,
  connections = [],
  waiting = false,
  toPaymentPlans,
}: {
  t: DesktopUi;
  lang: Lang;
  orgId: string | null;
  role: string | null;
  projects: readonly StadeProject[];
  connections?: readonly { readonly id: string; readonly canReadInvoices?: boolean }[];
  waiting?: boolean;
  /** Opens the project's payment plan (made where it has none), to plan an instalment for what is under-invoiced. */
  toPaymentPlans?: (target: PlansTarget) => void;
}) {
  const s = t.stade;
  const [look, setLook] = useLook("stade", true);
  const [records, setRecords] = useState<Records | null | undefined>(undefined);
  const [list, setList] = useState<List>({ state: "loading" });
  const [marked, setMarked] = useState<ReadonlyMap<string, Dec>>(new Map());
  // One project's stade taken from the portfolio's (place 5), by its stade's id; every project's while none is.
  const [chosen, setChosen] = useState<string | null>(null);
  const showId = useId();
  const [opened, setOpenedNow] = useState<{ readonly at: Opened; readonly n: number } | null>(() => {
    const id = recordAsked("stade");
    const at = id === null ? lastOpened : { kind: "stored" as const, id };
    return at ? { at, n: 0 } : null;
  });
  const setOpened = (next: { readonly at: Opened; readonly n: number } | null) => {
    lastOpened = next?.at ?? null;
    setOpenedNow(next);
  };
  useEffect(() => {
    if (waiting) return;
    let alive = true;
    void recordsHere(orgId).then((got) => {
      if (alive) setRecords(got);
    });
    return () => {
      alive = false;
    };
  }, [orgId, waiting]);
  const read = useCallback(
    async (quiet = false) => {
      if (!records) return;
      if (!quiet) setList({ state: "loading" });
      const [got, sent] = await Promise.all([readStades(records), readMarked(records)]);
      setMarked(sent);
      if (got.state !== "failed" || !quiet) setList(got);
    },
    [records],
  );
  useEffect(() => {
    void read();
  }, [read]);
  useRecordsNews(() => read(true));

  const open = (at: Opened) => setOpened({ at, n: (opened?.n ?? 0) + 1 });
  // Back in the browser closes an open one too, to the list (lib/record-history.ts).
  const close = useRecordHistory({
    place: "stade",
    open: opened !== null,
    id: opened?.at.kind === "stored" ? opened.at.id : null,
    show: (id) => open({ kind: "stored", id }),
    close: () => {
      setOpened(null);
      void read(true);
    },
  });
  const writes = mayWrite(role, STADE_KIND);
  const ready = list.state === "ready" ? list : null;
  const make = (project: string | null) => {
    const begun = [...drafts.values()].find((d) => d.opened.kind === "new" && d.working.project === project && project !== null);
    const row = projects.find((x) => x.number === project);
    open(begun ? begun.opened : { kind: "new", key: newId(), working: { stade: newStade(row, s.wholeProject), project } });
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: asked once, when the list is first read.
  useEffect(() => {
    if (list.state !== "ready" || askedFor === null) return;
    const project = askedFor;
    askedFor = null;
    const have = list.kept.find((k) => k.head.project === project);
    if (have) open({ kind: "stored", id: have.head.id });
    else make(project);
  }, [list]);

  const today = localToday();
  const rows = useMemo(
    () =>
      (ready?.kept ?? [])
        .map((k) => {
          const project = projects.find((x) => x.number === k.head.project);
          const months = stadeRows(k.stade, invoicedFor(project, null));
          return { kept: k, project, months, flaws: stadeFlaws(k.stade, months, project, today) };
        })
        .sort((a, b) => (a.kept.head.project ?? "").localeCompare(b.kept.head.project ?? "", "da", { numeric: true })),
    [ready, projects, today],
  );

  if (records === undefined) {
    return (
      <div className={PAGE_BODY}>
        <PageHead title={t.app.stade} />
        <Reading>{s.reading}</Reading>
      </div>
    );
  }
  if (records !== null && opened) {
    return (
      <div className={PAGE_BODY}>
        <StadeEditor
          key={opened.n}
          t={t}
          lang={lang}
          records={records}
          role={role}
          projects={projects}
          connections={connections}
          opened={opened.at}
          kept={ready?.kept ?? []}
          marked={marked}
          openOther={(id) => open({ kind: "stored", id })}
          toPaymentPlans={toPaymentPlans}
          close={close}
          changed={(id) => {
            // Saved, a new one is itself from now on: coming back opens it, not a copy not saved yet (the QC of 2026-12-21).
            lastOpened = { kind: "stored", id };
            sayRecord("stade", id);
            void read(true);
          }}
        />
      </div>
    );
  }

  const without = projects.filter((x) => x.plan && !(ready?.kept ?? []).some((k) => k.head.project === x.number));
  const latest = rows.map((r) => ({ ...r, last: r.months.at(-1) ?? null }));
  // Tiles first, once there is a stade to draw; one project taken from the portfolio is the list's.
  const tiles = look === "tiles" && rows.length > 0;
  const grid = look === "grid" && rows.length > 0;
  const picked = chosen === null || tiles || grid ? null : (latest.find((r) => r.kept.head.id === chosen) ?? null);
  const counted = picked ? [picked] : latest;
  // Work done beside what was invoiced, over the same projects: those whose invoicing is known (lib/stade-says.ts). The
  // key figures and the sentence over them are these sums.
  const totals = stadeTotals(counted.map((r) => r.last));
  // Hvor er pengene: the portfolio's months, and a chosen project's on the same months, its bars grown out of the
  // portfolio's (the Same Marks Rule).
  const portfolioMoney = whereTheMoneyIs(rows.map((r) => ({ rows: r.months })));
  const firstMonth = portfolioMoney[0]?.month;
  const lastMonth = portfolioMoney.at(-1)?.month;
  const pickedMoney =
    picked && firstMonth && lastMonth ? whereTheMoneyIs([{ rows: picked.months }], 24, { from: firstMonth, to: lastMonth }) : null;
  const putBack = () => {
    setChosen(null);
    document.getElementById(showId)?.focus();
  };
  const knownCount = totals?.counted ?? 0;
  const knownNote = knownCount === 1 ? s.projectsNoteOne : fill(s.projectsNote, { count: knownCount });
  const label = (project: string | null) =>
    project === null ? (
      "–"
    ) : (
      <>
        <span className="mr-1 text-ink-3 tabular-nums">{project}</span> {projects.find((x) => x.number === project)?.name ?? ""}
      </>
    );

  const colours = projectColours(projects.map((x) => x.number));
  const lines = latest.map((r) => ({
    key: r.kept.head.id,
    project: r.kept.head.project,
    name: projects.find((x) => x.number === r.kept.head.project)?.name || r.kept.head.project || s.wholeProject,
    last: r.last,
    look: r.flaws.length,
    unsaved: drafts.has(r.kept.head.id),
    unbooked: notBooked(marked.get(r.kept.head.project ?? ""), r.last),
    open: () => open({ kind: "stored", id: r.kept.head.id }),
  }));

  const money$ = (
    <MoneyPanel
      t={t}
      lang={lang}
      months={pickedMoney ?? portfolioMoney}
      ghost={pickedMoney ? portfolioMoney : undefined}
      id="stade-money"
      className="stade-money"
    />
  );

  return (
    <div className={PAGE_BODY}>
      <PageHead
        title={t.app.stade}
        actions={
          records === null || rows.length === 0 ? null : (
            <>
              <ExportButton
                below
                t={t}
                lang={lang}
                words={() => [t.export.stade]}
                report={async () => {
                  const { stadesReport } = await import("../lib/export.ts");
                  const { leftIn, saidLeft } = await import("../lib/grid-left.ts");
                  return saidLeft(
                    t,
                    "stade",
                    stadesReport(
                      t,
                      lang,
                      leftIn("stade", latest, (r) => r.kept.head.id).map((r) => ({
                        number: r.kept.head.project,
                        name: r.project?.name ?? "",
                        month: r.last?.month ?? null,
                        percent: r.last?.percent?.toFixed() ?? null,
                        earned: r.last?.earned.toFixed() ?? null,
                        invoiced: r.last?.invoiced?.amount.toFixed() ?? null,
                        difference: r.last?.billing?.difference.toFixed() ?? null,
                      })),
                    ),
                  );
                }}
              />
              <LookPicker t={t} look={look} set={setLook} />
            </>
          )
        }
      />
      {records === null ? null : list.state === "loading" ? (
        <Reading>{s.reading}</Reading>
      ) : list.state === "failed" ? (
        <p className="banner critical" role="alert">
          {failureText(t, list.failure, STADE_KIND)}{" "}
          <button type="button" className={LINK} onClick={() => void read()}>
            {t.app.tryAgain}
          </button>
        </p>
      ) : (
        <div className="stade-records grid grid-cols-1 gap-4">
          {list.unreadable > 0 ? (
            <p className="banner warning m-0" role="status">
              {list.unreadable === 1 ? s.unreadableOne : fill(s.unreadable, { count: list.unreadable })}
            </p>
          ) : null}
          {rows.length === 0 ? (
            <Panel>
              {writes ? <EmptyPlace icon="stade" says={s.noneWrite} /> : <EmptyForRole t={t} icon="stade" says={s.none} who="run" />}
            </Panel>
          ) : (
            <>
              {/* The answer first (DESIGN.md, place 5): what was done and invoiced, and so what is left to invoice; a project
                  chosen, its own, from the portfolio's. */}
              <div className={cn("stade-says", ANSWER_ROW, tiles && "sr-only")}>
                <Answer live flush className="stade-says-text">
                  {stadeSays(t, lang, totals, counted.length)}
                </Answer>
                {latest.length > 1 && !tiles && !grid ? (
                  <div className="flex flex-wrap items-center gap-2">
                    <label htmlFor={showId} className="sr-only">
                      {s.show}
                    </label>
                    <select
                      id={showId}
                      className={cn(SELECT_PILL, "stade-show")}
                      value={picked?.kept.head.id ?? ""}
                      onChange={(e) => setChosen(e.target.value === "" ? null : e.target.value)}
                      onKeyDown={(e) => {
                        // Escape puts every project back (the Same Marks Rule).
                        if (e.key === "Escape" && picked) {
                          e.preventDefault();
                          setChosen(null);
                        }
                      }}
                    >
                      <option value="">{s.allProjects}</option>
                      {latest.map((r) => (
                        <option key={r.kept.head.id} value={r.kept.head.id}>
                          {r.kept.head.project === null ? s.wholeProject : projectLabel(projects, r.kept.head.project)}
                        </option>
                      ))}
                    </select>
                    {picked ? <QuietButton onClick={putBack}>{s.putBack}</QuietButton> : null}
                  </div>
                ) : null}
              </div>
              {tiles ? (
                <StadeTiles
                  t={t}
                  lang={lang}
                  totals={totals}
                  stades={lines}
                  without={writes ? without.map((x) => ({ number: x.number, name: x.name || x.number, make: () => make(x.number) })) : []}
                  numbers={projects.map((x) => x.number)}
                >
                  {money$}
                </StadeTiles>
              ) : grid ? (
                <Suspense fallback={<GridComing />}>
                  <StadeGrid t={t} lang={lang} stades={lines} numbers={projects.map((x) => x.number)} />
                  {money$}
                </Suspense>
              ) : (
                money$
              )}
              {tiles || grid ? null : (
                <>
                  <Panel as="div" className="overflow-clip">
                    <table className="stade-table w-full table-fixed border-collapse text-body">
                      <caption className="sr-only">{s.caption}</caption>
                      <thead>
                        <tr>
                          {/* On a phone the project and the stade take more of the row, so no word is split (the audit of
                          2026-12-20, M10: "Østerbroga / de 88", "95, / 0 / %"). */}
                          <th scope="col" className={cn(TH, "w-[28%] pl-4 @max-[520px]/work:w-[36%]")}>
                            {s.columns.project}
                          </th>
                          <th scope="col" className={cn(TH, "w-[22%] @max-[520px]/work:w-[24%]")}>
                            {s.columns.stade}
                          </th>
                          <th scope="col" className={cn(TH, "w-[124px] text-right", WIDE_COLUMN)}>
                            {s.columns.earned}
                          </th>
                          <th scope="col" className={cn(TH, "w-[124px] text-right", WIDE_COLUMN)}>
                            {s.columns.invoiced}
                          </th>
                          <th scope="col" className={TH}>
                            {s.columns.difference}
                          </th>
                        </tr>
                      </thead>
                      <tbody className="[&>tr+tr>*]:border-border [&>tr+tr>*]:border-t">
                        {latest.map((r) => {
                          const at: Opened = { kind: "stored", id: r.kept.head.id };
                          const shownFlaws = r.flaws.length;
                          // The project chosen above: its row marked, as its money is.
                          const isPicked = picked === r;
                          return (
                            <tr
                              key={r.kept.head.id}
                              onClick={() => open(at)}
                              aria-current={isPicked ? "true" : undefined}
                              className={cn("cursor-pointer hover:bg-hover", isPicked && "picked bg-hover")}
                            >
                              <th
                                scope="row"
                                className={cn(TD, "pl-4 text-left font-normal", isPicked && "shadow-[inset_3px_0_0_var(--accent)]")}
                              >
                                <button
                                  type="button"
                                  className="row-link cursor-pointer border-0 bg-transparent p-0 text-left font-medium text-ink decoration-[var(--line-strong)] underline-offset-[3px] hover:underline"
                                  onClick={(ev) => {
                                    ev.stopPropagation();
                                    open(at);
                                  }}
                                >
                                  {label(r.kept.head.project)}
                                </button>
                                {drafts.has(r.kept.head.id) ? <span className="block text-note text-ink-3">{s.notSaved}</span> : null}
                                {shownFlaws > 0 ? (
                                  <span className="stade-look mt-0.5 flex items-center gap-1 text-note text-warn">
                                    <Icon name="attention" size={13} />
                                    {shownFlaws === 1 ? s.lookOne : fill(s.look, { count: shownFlaws })}
                                  </span>
                                ) : null}
                              </th>
                              <td className={TD}>
                                {r.last ? (
                                  <Meter
                                    lang={lang}
                                    percent={r.last.percent}
                                    month={r.last.month}
                                    colour={colours.get(r.kept.head.project ?? "")}
                                  />
                                ) : (
                                  <span className="text-ink-3">{s.noMonths}</span>
                                )}
                              </td>
                              <td className={cn(TD, "text-right tabular-nums", WIDE_COLUMN)}>
                                {r.last ? amount(lang, r.last.earned) : "–"}
                              </td>
                              <td className={cn(TD, "text-right tabular-nums", WIDE_COLUMN)}>
                                <InvoicedAmount t={t} lang={lang} invoiced={r.last?.invoiced ?? null} />
                              </td>
                              <td className={cn(TD, "tabular-nums")}>{r.last ? <Difference t={t} lang={lang} row={r.last} /> : "–"}</td>
                            </tr>
                          );
                        })}
                      </tbody>
                      {totals && latest.length > 1 ? (
                        <tfoot>
                          <tr className="stade-total border-border border-t font-semibold">
                            <th scope="row" colSpan={2} className={cn(TD, "pl-4 text-left font-normal text-ink-3")}>
                              {totals.counted < rows.length ? knownNote : s.figures}
                            </th>
                            <td className={cn(TD, "text-right tabular-nums", WIDE_COLUMN)}>{amount(lang, totals.earned)}</td>
                            <td className={cn(TD, "text-right tabular-nums", WIDE_COLUMN)}>{amount(lang, totals.invoiced)}</td>
                            {/* Narrow, the two columns give way, not what they come to. */}
                            <td className={cn(TD, "font-normal text-ink-2 text-note tabular-nums")}>
                              <span className="@min-[900px]/work:hidden">
                                {s.columns.earned} {amount(lang, totals.earned)}
                                <br />
                                {s.columns.invoiced} {amount(lang, totals.invoiced)}
                              </span>
                            </td>
                          </tr>
                        </tfoot>
                      ) : null}
                    </table>
                  </Panel>
                </>
              )}
            </>
          )}
          {writes && without.length > 0 && !tiles ? (
            <Panel aria-labelledby="stade-waiting" className="stade-waiting">
              <PanelHead id="stade-waiting" title={s.waiting.title} info={s.waiting.note} />
              <ul className="m-0 mt-3 grid list-none gap-0 p-0">
                {without.map((x) => (
                  <li key={x.number} className="flex flex-wrap items-center gap-x-4 gap-y-2 border-border border-t px-5 py-3">
                    <span className="min-w-0 flex-1 font-medium">{label(x.number)}</span>
                    <Button
                      type="button"
                      size="sm"
                      variant="row"
                      aria-label={fill(s.waiting.makeLabel, { project: projectLabel(projects, x.number) })}
                      onClick={() => make(x.number)}
                    >
                      <Icon name="plus" />
                      {s.waiting.make}
                    </Button>
                  </li>
                ))}
              </ul>
            </Panel>
          ) : null}
        </div>
      )}
    </div>
  );
}

/** A project's completion as a thin meter, its percent and month beside it. */
function Meter({ lang, percent, month, colour }: { lang: Lang; percent: Dec | null; month: string; colour?: number | undefined }) {
  const share = percent === null ? 0 : Math.min(100, Math.max(0, Number(percent.toFixed(2))));
  return (
    <span className="grid gap-1">
      {/* Each kept whole; where both don't fit on a line, the month goes under the percent. */}
      <span className="flex flex-wrap items-baseline justify-between gap-x-2">
        <span className="whitespace-nowrap font-semibold tabular-nums">
          {percent === null ? "–" : formatPercent(lang, percent.toFixed())}
        </span>
        <span className="whitespace-nowrap text-note text-ink-3">{formatMonth(lang, month, "short")}</span>
      </span>
      <span className="block h-[6px] overflow-hidden rounded-full bg-[var(--track)]" aria-hidden="true">
        <span
          className="block h-full rounded-full bg-series-earned"
          style={{ width: `${share}%`, ...(colour === undefined ? {} : { background: `var(--project-${colour})` }) }}
        />
      </span>
    </span>
  );
}

/** Under, over or even, by how much: the words carry it, the swatch beside them only draws. */
function Difference({ t, lang, row }: { t: DesktopUi; lang: Lang; row: StadeRow }) {
  const s = t.stade;
  if (!row.billing) return <span className="text-ink-3">{s.unknownInvoiced}</span>;
  if (row.billing.state === "even") return <span className="text-ink-2">{s.even}</span>;
  const under = row.billing.state === "under";
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className={cn("size-[8px] shrink-0 rounded-[2px]", under ? "bg-series-earned" : "bg-series-invoiced")} aria-hidden="true" />
      {fill(under ? s.differenceUnder : s.differenceOver, { amount: amount(lang, row.billing.difference.abs()) })}
    </span>
  );
}

// ── The editor ────────────────────────────────────────────────────────────────────────────────────────────────────────

type Loaded = { readonly state: "loading" } | { readonly state: "failed"; readonly failure: RecordsFailure } | { readonly state: "ready" };
type InvoicesRead =
  | { readonly state: "idle" }
  | { readonly state: "reading" }
  | { readonly state: "read"; readonly project: string; readonly invoices: readonly EconomicInvoice[]; readonly at: string }
  | { readonly state: "failed"; readonly code: string };

function StadeEditor({
  t,
  lang,
  records,
  role,
  projects,
  connections,
  opened,
  kept,
  marked,
  openOther,
  toPaymentPlans,
  close,
  changed,
}: {
  t: DesktopUi;
  lang: Lang;
  records: Records;
  role: string | null;
  projects: readonly StadeProject[];
  connections: readonly { readonly id: string; readonly canReadInvoices?: boolean }[];
  opened: Opened;
  kept: readonly KeptStade[];
  /** What each project's payment plan has marked invoiced. */
  marked: ReadonlyMap<string, Dec>;
  openOther: (id: string) => void;
  toPaymentPlans?: ((target: PlansTarget) => void) | undefined;
  close: () => void;
  changed: (id: string) => void;
}) {
  const s = t.stade;
  const e = s.editor;
  const c = t.calculation;
  const [resumed] = useState(() => drafts.get(draftKey(opened)) ?? null);
  const [loaded, setLoaded] = useState<Loaded>(opened.kind === "new" ? { state: "ready" } : { state: "loading" });
  const [head, setHead] = useState<RecordHead | null>(null);
  const [names, setNames] = useState<Names>({});
  const [saved, setSaved] = useState<Working | null>(null);
  const [working, setWorking] = useState<Working | null>(resumed?.working ?? (opened.kind === "new" ? opened.working : null));
  const [undo, setUndo] = useState<{ readonly steps: readonly Working[]; readonly key: string | null }>({ steps: [], key: null });
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<RecordsFailure | null>(null);
  const [message, setMessage] = useState<SheetSaid | null>(
    resumed ? { text: c.resumed } : opened.kind === "new" ? { text: e.startedWith } : null,
  );
  const [note, setNote] = useState("");
  const [invoices, setInvoices] = useState<InvoicesRead>({ state: "idle" });
  const root = useRef<HTMLDivElement>(null);
  const projectId = useId();

  const id = head?.id ?? (opened.kind === "stored" ? opened.id : null);
  const load = useCallback(
    async (recordId: string, keep?: Working) => {
      setLoaded({ state: "loading" });
      const got = await records.get(STADE_KIND, recordId);
      if (!got.ok) {
        setLoaded({ state: "failed", failure: got.failure });
        return;
      }
      const read = stadeOf(got.value.body);
      if (!read) {
        setLoaded({ state: "failed", failure: { code: "unexpected" } });
        return;
      }
      const at: Working = { stade: read.stade, project: got.value.head.project };
      setHead(got.value.head);
      setNames((n) => ({ ...n, ...got.value.names }));
      setSaved(at);
      setWorking(keep ?? at);
      setUndo({ steps: [], key: null });
      setLoaded({ state: "ready" });
      return got.value;
    },
    [records],
  );
  // biome-ignore lint/correctness/useExhaustiveDependencies: read once, when opened.
  useEffect(() => {
    if (opened.kind !== "stored") return;
    void load(opened.id, resumed?.working).then((got) => {
      if (got && resumed?.from !== null && resumed?.from !== undefined && got.head.version !== resumed.from) {
        setFailure({ code: "conflict", head: got.head, names: got.names });
      }
    });
  }, []);

  const dirty = working !== null && (saved === null || !sameStade(working.stade, saved.stade) || working.project !== saved.project);
  const writes = mayWrite(role, STADE_KIND);
  const editable = writes && loaded.state === "ready";
  const stored: Opened = head ? { kind: "stored", id: head.id } : opened;
  const keep = useRef<{ readonly key: string; readonly draft: typeof resumed }>({ key: draftKey(opened), draft: null });
  keep.current = { key: draftKey(stored), draft: dirty && working ? { opened: stored, working, from: head?.version ?? null } : null };
  // biome-ignore lint/correctness/useExhaustiveDependencies: kept as it is when the editor goes.
  useEffect(() => {
    drafts.delete(draftKey(opened));
    return () => {
      if (keep.current.draft) drafts.set(keep.current.key, keep.current.draft);
      else drafts.delete(keep.current.key);
      guard();
    };
  }, []);
  useEffect(() => {
    editing = dirty;
    guard();
    return () => {
      editing = false;
      guard();
    };
  }, [dirty]);

  const project = working?.project ?? null;
  const projectRow = projects.find((x) => x.number === project);
  const projectNow = useRef(project);
  projectNow.current = project;
  // biome-ignore lint/correctness/useExhaustiveDependencies: a read is let go when the project changes, which is the point.
  useEffect(() => {
    setInvoices({ state: "idle" });
  }, [project]);

  const step = (next: (w: Working) => Working, key: string | null = null) => {
    if (!working || !editable) return;
    const after = next(working);
    if (after === working) return;
    setUndo((u) => (key !== null && u.key === key ? u : { steps: [...u.steps.slice(-99), working], key }));
    setWorking(after);
    setMessage(null);
  };
  const change = (fn: (x: ProjectStade) => ProjectStade, key: string | null = null) =>
    step((w) => {
      const next = fn(w.stade);
      return next === w.stade ? w : { ...w, stade: next };
    }, key);
  const back = () => {
    const last = undo.steps.at(-1);
    if (!last) return;
    setWorking(last);
    setUndo((u) => ({ steps: u.steps.slice(0, -1), key: null }));
    setMessage(null);
  };
  useUndoKey(back, editable);
  const discard = () => {
    if (!saved) {
      keep.current = { key: keep.current.key, draft: null };
      close();
      return;
    }
    step(() => saved);
    setMessage({ text: c.discarded, undo: true });
  };
  const goTo = (fix: string) => {
    const at = root.current?.querySelector<HTMLElement>(`[data-fix="${fix}"]`);
    const field = at?.matches("input, select, textarea") ? at : at?.querySelector<HTMLElement>("input, select, textarea");
    (field ?? at)?.scrollIntoView({ block: "center" });
    if (field && !(field as HTMLInputElement).disabled) {
      field.focus();
      // Its figure selected, so what is typed replaces it rather than joining it ("98" over 95 made "9598").
      if (field instanceof HTMLInputElement) field.select();
    }
  };
  const today = localToday();
  const add = (month: string) => {
    if (!working) return;
    const first = working.stade.months.length === 0;
    change((x) => addMonth(x, month));
    setMessage({ text: fill(first ? e.addedFirst : e.added, { month: formatMonth(lang, month) }), undo: true });
    // The first part of the month added, ready to be typed over.
    requestAnimationFrame(() => goTo(`cell-${month}-${working.stade.parts[0]?.id ?? ""}`));
  };
  const addPartOf = (value: string, name?: string) => {
    if (!working) return;
    const n = working.stade.parts.length + 1;
    const partName = name ?? fill(e.parts.newName, { n });
    const part = { id: newId().slice(0, 12), name: partName, value };
    change((x) => addPart(x, part));
    setMessage({ text: fill(e.partAdded, { name: partName }), undo: true });
    requestAnimationFrame(() => goTo(`part-${part.id}`));
  };

  const readable =
    projectRow?.key !== undefined &&
    !!projectRow.economic &&
    connections.some((x) => x.id === projectRow.economic?.connectionId && x.canReadInvoices === true);
  const readInvoices = async () => {
    const key = projectRow?.key;
    const asked = project;
    if (key === undefined || asked === null) return;
    setInvoices({ state: "reading" });
    try {
      const got = await api.economicProject(key, today, true);
      if (projectNow.current !== asked) return;
      if (got.invoices) setInvoices({ state: "read", project: asked, invoices: got.invoices, at: got.retrievedAt });
      else setInvoices({ state: "failed", code: got.invoicesError ?? "economic-capability-missing" });
    } catch (error) {
      if (projectNow.current === asked) setInvoices({ state: "failed", code: errorCode(error) });
    }
  };

  /** Whether it was saved: what kept it from it is said on the page. */
  const save = async (on?: number): Promise<boolean> => {
    if (!working || busy) return false;
    const wrong = fieldInError();
    if (wrong !== null) {
      setMessage({ text: fill(c.fixFirst, { field: wrong }), alert: true });
      return false;
    }
    if (working.project === null) {
      setMessage({ text: e.noProject, alert: true });
      goTo("project");
      return false;
    }
    const body = tidyStade(working.stade);
    const title = plain(fill(e.recordTitle, { project: projectLabel(projects, working.project) }), 200);
    const draft = { title, project: working.project, body, note: note.trim() || null };
    setBusy(true);
    setFailure(null);
    const done = head ? await records.save(STADE_KIND, head.id, on ?? head.version, draft) : await records.create(STADE_KIND, draft);
    setBusy(false);
    if (!done.ok) {
      setFailure(done.failure);
      return false;
    }
    const now: Working = { stade: body, project: working.project };
    setHead(done.value.record);
    setNames((n) => ({ ...n, ...done.value.names }));
    setSaved(now);
    setWorking(now);
    setNote("");
    setMessage({ text: done.value.record.version === 1 ? c.created : fill(c.saved, { version: done.value.record.version }) });
    changed(done.value.record.id);
    return true;
  };
  const saveRef = useRef(save);
  saveRef.current = save;
  useEffect(() => {
    const key = (ev: globalThis.KeyboardEvent) => {
      const modifier = MAC ? ev.metaKey && !ev.ctrlKey : ev.ctrlKey && !ev.metaKey;
      if (!modifier || ev.altKey || ev.shiftKey || ev.key.toLowerCase() !== "s") return;
      ev.preventDefault();
      if (editable && dirty) void saveRef.current();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [editable, dirty]);

  const read = invoices.state === "read" && invoices.project === project ? invoices : null;
  const heading = project === null ? e.headingNew : fill(e.heading, { project: projectLabel(projects, project) });
  /** The stade as the page shows it, saved or not, worked in as a spreadsheet. */
  const sheetFile = (w: Working, when: string): StadeFile => ({
    title: heading,
    project: w.project,
    stade: w.stade,
    invoiced: (month) => invoicedFor(projectRow, read?.invoices ?? null)(month)?.amount.toFixed() ?? null,
    today,
    when,
  });
  const keepNext = useKeepNext(editable && dirty, save, () => setMessage({ text: t.sheetBack.kept, undo: true }));
  const sheet = useRecordSheet({
    keep: keepNext,
    t,
    lang,
    returns: draftKey(stored),
    ready: loaded.state === "ready" && working !== null,
    editable,
    load: async () => {
      const { STADE_FILE_MARK, stadeBook, stadeFromSheet } = await import("../lib/stade-file.ts");
      if (!working) throw new Error("no stade");
      return {
        mark: STADE_FILE_MARK,
        words: [t.export.stade, ...(project === null ? [] : [project])],
        book: (when) => stadeBook(t, lang, sheetFile(working, when)),
        read: (rows) => {
          const got = stadeFromSheet(t, lang, rows, sheetFile(working, ""));
          return got.ok ? { ok: true, value: got.value === working.stade ? SAME : () => change(() => got.value) } : got;
        },
      };
    },
    list: working
      ? async () => {
          const { stadeReport } = await import("../lib/export.ts");
          const rows = stadeRows(working.stade, invoicedFor(projectRow, read?.invoices ?? null));
          return stadeReport(t, lang, tidyStade(working.stade), rows, heading);
        }
      : undefined,
    say: setMessage,
  });

  const nameOf = (person: string | null) => (person ? (names[person] ?? c.someone) : c.someone);
  const leave = (
    <button type="button" className={LINK} onClick={close}>
      {e.back}
    </button>
  );
  if (loaded.state === "loading" && !working) {
    return (
      <div>
        <p className="m-0 mb-3">{leave}</p>
        <Reading>{s.reading}</Reading>
      </div>
    );
  }
  if (loaded.state === "failed" || !working) {
    return (
      <div>
        <p className="m-0 mb-3">{leave}</p>
        <p className="banner critical" role="alert">
          {failureText(t, loaded.state === "failed" ? loaded.failure : { code: "unexpected" }, STADE_KIND)}
        </p>
      </div>
    );
  }

  const stade = working.stade;
  const rows = stadeRows(stade, invoicedFor(projectRow, read?.invoices ?? null));
  const flaws = stadeFlaws(stade, rows, projectRow, today);
  const other = project === null ? undefined : kept.find((k) => k.head.project === project && k.head.id !== id);
  const value = stade.parts.reduce((a, p) => a.plus(p.value), parseDecimal("0"));
  const next = monthToAdd(stade, today);
  const partName = (partId: string) => stade.parts.find((p) => p.id === partId)?.name || "–";
  const sheetMonths = projectRow?.plan?.finances.months.some((m) => m.month !== null) ?? false;

  const said = (f: StadeFlaw): Said => {
    switch (f.kind) {
      case "part-name":
        return {
          stop: true,
          text: e.flaw["part-name"],
          fix: editable ? { label: e.fix["part-name"], run: () => goTo(`part-${f.id}`) } : null,
        };
      case "no-value":
        return {
          stop: false,
          text: e.flaw["no-value"],
          fix: editable ? { label: e.fix["value-differs-less"], run: () => goTo("values") } : null,
        };
      case "value-differs": {
        const more = f.difference.isPositive();
        const words = { difference: amount(lang, f.difference.abs()), revenue: amount(lang, f.revenue) };
        return {
          stop: false,
          text: fill(more ? e.flaw["value-differs-more"] : e.flaw["value-differs-less"], words),
          fix: !editable
            ? null
            : more
              ? {
                  label: fill(e.fix["value-differs-more"], words),
                  run: () => addPartOf(f.difference.toDecimalPlaces(2).toFixed(), s.restPart),
                }
              : { label: e.fix["value-differs-less"], run: () => goTo("values") },
        };
      }
      case "month-missing":
      case "gap":
        return {
          stop: false,
          text: fill(e.flaw[f.kind], { month: formatMonth(lang, f.month) }),
          fix: editable ? { label: fill(e.fix[f.kind], { month: formatMonth(lang, f.month) }), run: () => add(f.month) } : null,
        };
      case "fell":
        return {
          stop: false,
          text: fill(e.flaw.fell, {
            part: partName(f.part),
            from: formatPercent(lang, f.from),
            to: formatPercent(lang, f.to),
            month: formatMonth(lang, f.month),
          }),
          fix: editable ? { label: e.fix.fell, run: () => goTo(`cell-${f.month}-${f.part}`) } : null,
        };
      case "cost-ahead":
        return {
          stop: false,
          text: fill(e.flaw["cost-ahead"], {
            cost: formatPercent(lang, f.cost.toFixed()),
            completion: formatPercent(lang, f.completion.toFixed()),
            month: formatMonth(lang, f.month),
          }),
          fix: null,
        };
      case "under-invoiced": {
        const sent = notBooked(marked.get(project ?? ""), rows.at(-1));
        return {
          stop: false,
          text: [
            fill(e.flaw["under-invoiced"], { amount: amount(lang, f.amount), month: formatMonth(lang, f.month) }),
            ...(sent ? [fill(e.flaw.sent, { amount: amount(lang, sent) })] : []),
          ].join(" "),
          fix:
            // All of it sent already: nothing more to plan.
            toPaymentPlans && project !== null && !sent?.gte(f.amount)
              ? { label: e.fix["under-invoiced"], run: () => toPaymentPlans({ kind: "make", project }) }
              : null,
        };
      }
      case "over-invoiced": {
        const month = formatMonth(lang, f.month);
        const first = stade.parts[0];
        return {
          stop: false,
          text: fill(e.flaw["over-invoiced"], { amount: amount(lang, f.amount), month }),
          fix:
            editable && first ? { label: fill(e.fix["over-invoiced"], { month }), run: () => goTo(`cell-${f.month}-${first.id}`) } : null,
        };
      }
    }
  };

  /** Enter or the arrow keys move between months in a part's column, as in a sheet. */
  const moveIn = (ev: KeyboardEvent, month: string, part: string) => {
    const i = stade.months.findIndex((m) => m.month === month);
    const to = ev.key === "Enter" || ev.key === "ArrowDown" ? i + 1 : ev.key === "ArrowUp" ? i - 1 : null;
    if (to === null) return;
    const target = stade.months[to];
    if (!target) return;
    ev.preventDefault();
    goTo(`cell-${target.month}-${part}`);
  };

  return (
    <div ref={root} className="stade-editor grid grid-cols-[minmax(0,1fr)] gap-4 pb-24">
      {sheet.parts}
      <PageHead
        parent={{ label: e.back, go: close }}
        className="mb-0"
        title={heading}
        beside={dirty && head ? <span className="stade-state font-medium text-body text-ink-2">{c.unsaved}</span> : null}
        summary={
          head
            ? fill(c.version, { version: head.version, when: shortDay(lang, head.updatedAt.slice(0, 10)), name: nameOf(head.updatedBy) })
            : c.notSavedYet
        }
        actions={
          <>
            {editable ? (
              <QuietButton onClick={back} disabled={undo.steps.length === 0}>
                <Icon name="undo" />
                {c.undo}
              </QuietButton>
            ) : null}
            <MoreMenu label={t.app.more} actions={sheet.actions} />
          </>
        }
      />
      {failure ? (
        <FailureBanner
          t={t}
          lang={lang}
          kind={STADE_KIND}
          failure={failure}
          nameOf={nameOf}
          takeTheirs={() => {
            if (!id) return;
            setFailure(null);
            setMessage(null);
            void load(id);
          }}
          saveOnTop={(v) => void save(v)}
          busy={busy}
        />
      ) : null}
      {failure?.code === "bad-basis" && other ? (
        <p className="banner note m-0">
          <button type="button" className={LINK} onClick={() => openOther(other.head.id)}>
            {t.paymentPlans.editor.fix["plan-exists"]}
          </button>
        </p>
      ) : null}
      {message ? <SheetMessage t={t} said={message} undo={undo.steps.length > 0 ? back : null} className="stade-message" /> : null}
      {!writes ? (
        <p className="banner note m-0" role="note">
          {e.readOnly}
        </p>
      ) : null}

      {head === null && editable ? (
        <Panel className="grid gap-1.5 p-5 @min-[760px]/work:max-w-[420px]">
          <label className={FIELD_LABEL} htmlFor={projectId}>
            {e.project}
          </label>
          <ProjectField
            t={t}
            id={projectId}
            projects={projects}
            value={project}
            none={e.chooseProject}
            onChange={(next) => {
              step((w) => {
                if (next === w.project) return w;
                const untouched = w.stade.months.length === 0 && w.stade.parts.length === 1;
                return untouched
                  ? {
                      project: next,
                      stade: newStade(
                        projects.find((x) => x.number === next),
                        s.wholeProject,
                      ),
                    }
                  : { ...w, project: next };
              });
            }}
          />
        </Panel>
      ) : null}

      <Look
        t={t}
        flaws={flaws}
        ready={false}
        said={said}
        words={{ look: e.look, ready: e.ready, readyToApprove: e.ready }}
        className="stade-look-panel"
      />

      {rows.length > 0 ? (
        <Panel aria-labelledby="stade-chart" className="stade-chart px-5 pb-4">
          <PanelHead
            id="stade-chart"
            className="px-0"
            title={e.chart}
            description={
              read
                ? fill(e.source.economic, { ago: formatAgo(lang, read.at, new Date()) })
                : rows.some((r) => r.invoiced?.source === "plan")
                  ? e.source.plan
                  : sheetMonths
                    ? e.source.sheet
                    : e.source.noSheet
            }
            actions={
              readable ? (
                <QuietButton size="sm" onClick={() => void readInvoices()} disabled={invoices.state === "reading"}>
                  <Icon name="refresh" />
                  {invoices.state === "reading" ? e.source.reading : read ? e.source.readAgain : e.source.read}
                </QuietButton>
              ) : null
            }
          />
          {invoices.state === "failed" ? (
            <p className="banner warning mt-2 mb-0" role="status">
              {fill(e.source.failed, { why: errorText(t, invoices.code) })}
            </p>
          ) : null}
          <div className="mt-3">
            <ProgressChart t={t} lang={lang} rows={rows} labelledBy="stade-chart" />
          </div>
        </Panel>
      ) : null}

      <Panel aria-labelledby="stade-months" className="stade-months overflow-clip">
        <PanelHead id="stade-months" title={e.months.title} info={e.months.note} />
        {stade.months.length === 0 ? <p className={EMPTY}>{e.months.empty}</p> : null}
        {stade.months.length > 0 ? (
          // On a phone the months scroll sideways under their names, and the edge says there is more (the QC of
          // 2026-12-20).
          <ScrollX className="mt-2">
            <table className="stade-months-table w-full min-w-[640px] border-collapse text-body">
              <thead>
                <tr>
                  <th scope="col" className={cn(TH, PINNED, "pl-5")}>
                    {e.months.month}
                  </th>
                  {stade.parts.map((p) => (
                    <th
                      key={p.id}
                      scope="col"
                      className={cn(TH, "w-[96px] min-w-[92px] text-right @max-[900px]/work:w-[76px] @max-[900px]/work:min-w-[76px]")}
                    >
                      {p.name || "–"}
                    </th>
                  ))}
                  <th scope="col" className={cn(TH, "w-[80px] text-right")}>
                    {e.months.whole}
                  </th>
                  <th scope="col" className={cn(TH, "w-[120px] text-right @max-[900px]/work:w-[92px]")}>
                    {e.months.earned}
                  </th>
                  <th scope="col" className={cn(TH, "w-[120px] text-right @max-[900px]/work:w-[92px]")}>
                    {e.months.invoiced}
                  </th>
                  <th scope="col" className={TH}>
                    {e.months.difference}
                  </th>
                  <th scope="col" className={cn(TH, "w-[22%]")}>
                    {e.months.noteColumn}
                  </th>
                  {editable ? <th scope="col" className={cn(TH, "w-[40px]")} aria-label={e.months.remove} /> : null}
                </tr>
              </thead>
              <tbody className="[&>tr+tr>*]:border-border [&>tr+tr>*]:border-t">
                {stade.months.map((m, i) => {
                  const row = rows[i];
                  const monthName = formatMonth(lang, m.month);
                  return (
                    <tr key={m.month} data-month={m.month}>
                      <th scope="row" className={cn(PINNED, "whitespace-nowrap px-3 py-1.5 pl-5 text-left align-middle font-medium")}>
                        <span className="@max-[900px]/work:hidden">{monthName}</span>
                        <span className="hidden @max-[900px]/work:inline">{formatMonth(lang, m.month, "short")}</span>
                      </th>
                      {stade.parts.map((p) => (
                        <td
                          key={p.id}
                          className="px-2 py-1.5"
                          data-fix={`cell-${m.month}-${p.id}`}
                          onKeyDown={(ev) => moveIn(ev, m.month, p.id)}
                        >
                          <NumberField
                            t={t}
                            lang={lang}
                            field="completion"
                            value={m.percents[p.id] ?? "0"}
                            label={fill(e.months.percentLabel, { part: p.name || "–", month: monthName })}
                            disabled={!editable}
                            range={{ min: "0", max: "100" }}
                            onValue={(v) => change((x) => setPercent(x, m.month, p.id, v), `percent:${m.month}:${p.id}`)}
                          />
                        </td>
                      ))}
                      <td className="px-3 py-1.5 text-right align-middle font-semibold tabular-nums">
                        {row?.percent === null || row?.percent === undefined ? "–" : formatPercent(lang, row.percent.toFixed())}
                      </td>
                      <td className="px-3 py-1.5 text-right align-middle tabular-nums">{row ? amount(lang, row.earned) : "–"}</td>
                      <td className="px-3 py-1.5 text-right align-middle tabular-nums">
                        <InvoicedAmount t={t} lang={lang} invoiced={row?.invoiced ?? null} />
                      </td>
                      <td className="whitespace-nowrap px-3 py-1.5 align-middle text-body">
                        {row ? <Difference t={t} lang={lang} row={row} /> : null}
                      </td>
                      <td className="px-2 py-1.5">
                        <TextField
                          value={m.note}
                          label={fill(e.months.noteLabel, { month: monthName })}
                          max={STADE_LIMITS.note}
                          disabled={!editable}
                          onValue={(v) => change((x) => setMonthNote(x, m.month, v), `note:${m.month}`)}
                          className={NARROW}
                        />
                      </td>
                      {editable ? (
                        <td className="px-1 py-1.5 align-middle">
                          <QuietButton
                            size="sm"
                            aria-label={fill(e.months.remove, { month: monthName })}
                            onClick={() => {
                              change((x) => removeMonth(x, m.month));
                              setMessage({ text: fill(e.removedMonth, { month: monthName }), undo: true });
                            }}
                          >
                            <Icon name="remove" />
                          </QuietButton>
                        </td>
                      ) : null}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </ScrollX>
        ) : null}
        {editable ? (
          <div className="flex flex-wrap items-center gap-3 border-border border-t px-5 py-3">
            {next ? (
              <Button type="button" size="sm" onClick={() => add(next)}>
                <Icon name="plus" />
                {fill(e.months.add, { month: formatMonth(lang, next) })}
              </Button>
            ) : (
              <span className="text-body text-ink-3">{e.months.addNone}</span>
            )}
          </div>
        ) : null}
      </Panel>

      <Panel aria-labelledby="stade-parts" className="stade-parts overflow-clip" data-fix="values">
        <PanelHead id="stade-parts" title={e.parts.title} info={e.parts.note} />
        <table className="stade-parts-table mt-2 w-full border-collapse text-body">
          <thead>
            <tr>
              <th scope="col" className={cn(TH, "pl-5")}>
                {e.parts.name}
              </th>
              <th scope="col" className={cn(TH, "w-[180px] text-right")}>
                {e.parts.value}
              </th>
              {editable ? <th scope="col" className={cn(TH, "w-[48px]")} aria-label={e.parts.remove} /> : null}
            </tr>
          </thead>
          <tbody className="[&>tr+tr>*]:border-border [&>tr+tr>*]:border-t">
            {stade.parts.map((p, i) => (
              <tr key={p.id}>
                <td className="px-2 py-1.5 pl-4" data-fix={`part-${p.id}`}>
                  <TextField
                    value={p.name}
                    label={fill(e.parts.nameLabel, { n: i + 1 })}
                    max={STADE_LIMITS.name}
                    disabled={!editable}
                    onValue={(v) => change((x) => setPart(x, p.id, { name: v }), `part-name:${p.id}`)}
                    className={NARROW}
                  />
                </td>
                <td className="px-2 py-1.5">
                  <NumberField
                    t={t}
                    lang={lang}
                    field="amount"
                    value={p.value}
                    label={fill(e.parts.valueLabel, { name: p.name || "–" })}
                    disabled={!editable}
                    onValue={(v) => change((x) => setPart(x, p.id, { value: v }), `part-value:${p.id}`)}
                  />
                </td>
                {editable ? (
                  <td className="px-1 py-1.5 align-middle">
                    {stade.parts.length > 1 ? (
                      <QuietButton
                        size="sm"
                        aria-label={fill(e.parts.remove, { name: p.name || "–" })}
                        onClick={() => {
                          change((x) => removePart(x, p.id));
                          setMessage({ text: fill(e.removedPart, { name: p.name || "–" }), undo: true });
                        }}
                      >
                        <Icon name="remove" />
                      </QuietButton>
                    ) : null}
                  </td>
                ) : null}
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="border-border border-t">
              <th scope="row" className="px-3 py-2.5 pl-5 text-left font-semibold">
                {e.parts.total}
              </th>
              <td className="py-2.5 pr-[21px] pl-3 text-right font-semibold tabular-nums">{amount(lang, value)}</td>
              {editable ? <td /> : null}
            </tr>
          </tfoot>
        </table>
        <div className="flex flex-wrap items-center justify-between gap-3 border-border border-t px-5 py-3 text-body text-ink-3">
          {editable && stade.parts.length < STADE_LIMITS.parts ? (
            <QuietButton size="sm" onClick={() => addPartOf("0")}>
              <Icon name="plus" />
              {e.parts.add}
            </QuietButton>
          ) : (
            <span />
          )}
          {projectRow?.revenue?.state === "known" ? (
            <span className="tabular-nums">{fill(e.parts.revenue, { amount: amount(lang, parseDecimal(projectRow.revenue.amount)) })}</span>
          ) : null}
        </div>
      </Panel>

      <Panel className="grid gap-1.5 p-5">
        <span className={FIELD_LABEL} aria-hidden="true">
          {e.note}
        </span>
        <TextField
          value={stade.note}
          label={e.note}
          max={STADE_LIMITS.note}
          disabled={!editable}
          onValue={(v) => change((x) => ({ ...x, note: v }), "stade-note")}
        />
      </Panel>

      {editable && dirty ? (
        <form
          className="save-bar liquid sticky bottom-[max(12px,env(safe-area-inset-bottom))] z-10 flex flex-wrap items-center gap-3 rounded-xl border px-4 py-3"
          onSubmit={(ev: FormEvent) => {
            ev.preventDefault();
            void save();
          }}
        >
          <span className="font-medium text-body text-ink-2">{c.unsaved}</span>
          <button type="button" className={cn(LINK, "text-body")} onClick={discard}>
            {c.discard}
          </button>
          <input
            type="text"
            className={cn(FIELD, NARROW, "min-w-[200px] flex-1")}
            aria-label={c.saveNote}
            placeholder={c.saveNote}
            maxLength={500}
            value={note}
            onChange={(ev) => setNote(plain(ev.target.value, 500))}
          />
          <Button type="submit" size="sm" disabled={busy} aria-keyshortcuts={MAC ? "Meta+S" : "Control+S"}>
            {busy ? c.saving : c.save}
          </Button>
        </form>
      ) : null}
    </div>
  );
}
