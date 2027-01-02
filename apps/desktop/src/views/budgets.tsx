import { budgetFromCalculation, type Dec, type ProjectBudget } from "@omnie/finance";
import { type DesktopUi, fill, formatPercent, type Lang } from "@omnie/localization";
import { type CSSProperties, useCallback, useEffect, useMemo, useState } from "react";
import { EmptyForRole, EmptyPlace } from "../components/empty-place.tsx";
import { Answer, EMPTY, LINK, PAGE_BODY, PageHead, ROW_LINK, TD, TH } from "../components/page.tsx";
import { ChartKey, Panel, PanelHead, Reading } from "../components/panel.tsx";
import { Tile } from "../components/tile.tsx";
import { Button } from "../components/ui/button.tsx";
import { Icon } from "../icons.tsx";
import {
  type BudgetsRead,
  budgetBar,
  budgetChains,
  type Comes,
  changeOrdersBeside,
  type KeptBudget,
  pricesOf,
  readBudgets,
  readyForBudget,
  revisionWith,
  soldTwice,
  stageName,
} from "../lib/budget.ts";
import { calculate, calculationOf, linesByText, newId } from "../lib/calculation.ts";
import { headlineMoney } from "../lib/finances.ts";
import { withSoldJobs } from "../lib/job-names.ts";
import { recordAsked, sayRecord, useRecordHistory } from "../lib/record-history.ts";
import { mayWrite, type RecordHead, type Records, recordsHere } from "../lib/records.ts";
import { useRecordsNews } from "../lib/records-news.ts";
import { cn } from "../lib/utils.ts";
import { BudgetEditor, budgetDraftKey, keptBudgetDrafts, type OpenedBudget, projectLabel } from "./budget-editor.tsx";
import { amount, KIND as CALCULATION, failureText } from "./record-words.tsx";

// Budgetter (module 3): each project's budget, the original made from its sold calculation and each revision of it, with
// the one in force and what is in progress; and the sold calculations still waiting for a budget, each made into one in a
// press. Kept in the organization's store on the portal (ADR-0010), or the demo's in the page's memory; the desktop app
// has none yet and doesn't offer the place. What a role may do is the portal's to decide; the page offers only what it
// can.

/** The budget open when the person went to another place: open again when they come back, as they left it. */
let lastOpened: OpenedBudget | null = null;

/** What another place (the project's page, Tillæg) asked Budgetter to show when it opens: a budget, a sold calculation
 * made into one (or the budget already begun from it, in this page's memory), or a project's revision that takes in its
 * signed change orders, or the one named (module 4; the revision in progress, where there is one). */
export type BudgetsTarget =
  | { readonly kind: "budget"; readonly id: string }
  | { readonly kind: "make"; readonly calculation: string }
  | { readonly kind: "revise"; readonly project: string; readonly changeOrder?: string };
/** The sold calculation asked to be made into a budget, by its id; the project asked to be revised. */
let askedToMake: string | null = null;
let askedToRevise: { readonly project: string; readonly changeOrder: string | null } | null = null;

/** Its project under a calculation's own name: the number alone where the name says the project already. */
const besideTitle = (projects: readonly { readonly number: string; readonly name: string }[], number: string, title: string): string => {
  const name = projects.find((p) => p.number === number)?.name ?? "";
  return name !== "" && title.toLocaleLowerCase("da").includes(name.toLocaleLowerCase("da")) ? number : projectLabel(projects, number);
};

/** Sets what Budgetter shows when it is next opened: the target, or with none the list. */
export function showInBudgets(target: BudgetsTarget | null): void {
  sayRecord("budgets", null);
  askedToMake = target?.kind === "make" ? target.calculation : null;
  askedToRevise = target?.kind === "revise" ? { project: target.project, changeOrder: target.changeOrder ?? null } : null;
  lastOpened = target?.kind === "budget" ? { kind: "stored", id: target.id } : null;
}

type List = { readonly state: "loading" } | BudgetsRead;

/** A job drawn: what it costs, and what is left of what it is sold for, as long as it is big beside the others. Drawn only:
 * the amounts beside it say it. */
function BudgetBar({ comes, largest, className }: { comes: Pick<Comes, "revenue" | "cost">; largest: Dec; className?: string }) {
  const bar = budgetBar(comes, largest);
  const part = "h-full first:rounded-l-[4px] last:rounded-r-[4px]";
  return (
    <span aria-hidden="true" className={cn("budget-bar flex h-[14px] min-w-0 gap-[2px]", className)}>
      <span className={cn(part, "bar-cost bg-series-cost forced-colors:bg-[GrayText]")} style={{ width: `${bar.cost}%` }} />
      {bar.left > 0 ? (
        <span className={cn(part, "bar-left bg-gain forced-colors:bg-[CanvasText]")} style={{ width: `${bar.left}%` }} />
      ) : null}
      {bar.over > 0 ? (
        <span className={cn(part, "bar-over bg-bad forced-colors:bg-[Highlight]")} style={{ width: `${bar.over}%` }} />
      ) : null}
    </span>
  );
}

/** What a budget comes to. */
const comesOf = (k: KeptBudget): Comes => ({
  revenue: k.figures.cost.plus(k.figures.margin),
  cost: k.figures.cost,
  ratio: k.figures.ratio.known ? k.figures.ratio.value : null,
});

/** What they come to together, and its DG; null for none. */
function allOf(all: readonly Comes[]): Comes | null {
  const [first, ...rest] = all;
  if (!first) return null;
  const revenue = rest.reduce<Dec>((sum, c) => sum.plus(c.revenue), first.revenue);
  const cost = rest.reduce<Dec>((sum, c) => sum.plus(c.cost), first.cost);
  return { revenue, cost, ratio: revenue.gt(0) ? revenue.minus(cost).div(revenue).times(100) : null };
}

/** The longest bar's amount: the most any of them is sold for, or costs. */
const largestOf = (all: readonly Comes[]): Dec | null =>
  all
    .map((c) => (c.revenue.gt(c.cost) ? c.revenue : c.cost))
    .reduce<Dec | null>((most, s) => (most === null || s.gt(most) ? s : most), null);

export function BudgetsView({
  t,
  lang,
  orgId,
  role,
  projects: listed,
  waiting = false,
}: {
  t: DesktopUi;
  lang: Lang;
  /** The organization the page shows (the portal session's), whose records these are; null in the demo. */
  orgId: string | null;
  role: string | null;
  projects: readonly { readonly number: string; readonly name: string }[];
  /** Who is signed in isn't known yet: the records are asked for once it is. */
  waiting?: boolean;
}) {
  const b = t.budgets;
  const [records, setRecords] = useState<Records | null | undefined>(undefined);
  const [list, setList] = useState<List>({ state: "loading" });
  /** What each sold calculation comes to, by its id. */
  const [prices, setPrices] = useState<ReadonlyMap<string, Comes>>(new Map());
  const [opened, setOpenedNow] = useState<{ readonly at: OpenedBudget; readonly n: number } | null>(() => {
    const id = recordAsked("budgets");
    const at = id === null ? lastOpened : { kind: "stored" as const, id };
    return at ? { at, n: 0 } : null;
  });
  const setOpened = (next: { readonly at: OpenedBudget; readonly n: number } | null) => {
    lastOpened = next?.at ?? null;
    setOpenedNow(next);
  };
  /** A sold calculation being made into a budget, and why one couldn't be, by calculation. */
  const [making, setMaking] = useState<string | null>(null);
  const [refused, setRefused] = useState<{ readonly id: string; readonly text: string } | null>(null);

  useEffect(() => {
    if (waiting) return;
    let alive = true;
    void recordsHere(orgId).then((r) => {
      if (alive) setRecords(r);
    });
    return () => {
      alive = false;
    };
  }, [orgId, waiting]);

  /** Reads the list; while a budget is open, quietly, so the editor stays as it is. */
  const read = useCallback(
    async (quiet = false) => {
      if (!records) return;
      if (!quiet) setList({ state: "loading" });
      const got = await readBudgets(records);
      // What each sold calculation comes to, with the list it orders and draws: after it, the rows changed places under the hand.
      const sold = got.state === "ready" ? await pricesOf(records, readyForBudget(got.calculations, got.kept)) : null;
      if (sold) setPrices(sold);
      if (got.state !== "failed" || !quiet) setList(got);
    },
    [records],
  );
  useEffect(() => {
    void read();
  }, [read]);
  useRecordsNews(() => read(true));
  // An approved calculation is a sold job.
  const projects = useMemo(
    () =>
      list.state === "ready"
        ? withSoldJobs(
            listed,
            list.calculations.filter((c) => c.state === "approved"),
            list.kept,
          )
        : listed,
    [listed, list],
  );
  const waitingFor = useMemo(() => (list.state === "ready" ? readyForBudget(list.calculations, list.kept) : []), [list]);

  const open = (at: OpenedBudget) => setOpened({ at, n: (opened?.n ?? 0) + 1 });
  // Back in the browser closes an open one too, to the list (lib/record-history.ts).
  const close = useRecordHistory({
    place: "budgets",
    open: opened !== null,
    id: opened?.at.kind === "stored" ? opened.at.id : null,
    show: (id) => open({ kind: "stored", id }),
    close: () => {
      setOpened(null);
      void read(true);
    },
  });
  /** A sold calculation made into its project's original budget: its price, and its cost on each budget line. */
  const make = async (calculation: RecordHead) => {
    if (!records || making) return;
    setRefused(null);
    setMaking(calculation.id);
    const got = await records.get(CALCULATION, calculation.id);
    setMaking(null);
    if (!got.ok) {
      setRefused({ id: calculation.id, text: failureText(t, got.failure) });
      return;
    }
    const read = calculationOf(got.value.body);
    const sold = read && linesByText(read.calculation);
    const made = sold
      ? budgetFromCalculation(
          sold,
          calculate(sold),
          { id: calculation.id, version: got.value.head.version },
          sold.budgetLines.length === 0 ? b.allCost : b.restCost,
        )
      : null;
    if (!made?.ok) {
      setRefused({ id: calculation.id, text: b.fromCalculation[made ? made.reason : "unreadable"] });
      return;
    }
    open({ kind: "new", key: newId(), working: { budget: made.budget, project: got.value.head.project } });
  };
  // A project the page asked to revise with its signed change orders, once the list is read: the revision in progress,
  // in this page's memory or saved, where there is one (it says what it doesn't take in yet); else a new one of the budget
  // in force, taking them in (or the one named).
  // biome-ignore lint/correctness/useExhaustiveDependencies: asked once, when the list is first read.
  useEffect(() => {
    if (list.state !== "ready" || askedToRevise === null) return;
    const { project, changeOrder } = askedToRevise;
    askedToRevise = null;
    const chain = budgetChains(list.kept).get(project);
    const current = chain?.current ?? null;
    if (!current) return;
    const begun = [...keptBudgetDrafts().values()].find(
      (d) => d.opened.kind === "new" && d.working.project === project && d.working.budget.stage === "revision",
    );
    const draft = chain?.drafts.find((d) => !d.stale);
    if (begun) open(begun.opened);
    else if (draft) open({ kind: "stored", id: draft.head.id });
    else if (mayWrite(role, "budget")) {
      const waiting = changeOrdersBeside(project, list.changeOrders, current.budget).waiting;
      const taking = changeOrder === null ? waiting : waiting.filter((k) => k.head.id === changeOrder);
      open({ kind: "new", key: newId(), working: { budget: revisionWith(t, current, taking), project } });
    } else open({ kind: "stored", id: current.head.id });
  }, [list]);
  // A sold calculation the project's page asked to make a budget of, once the list is read: the budget begun from it in
  // this page's memory, else one made from it, where it still waits for one and the person may make it.
  // biome-ignore lint/correctness/useExhaustiveDependencies: asked once, when the list is first read.
  useEffect(() => {
    if (list.state !== "ready" || askedToMake === null) return;
    const want = askedToMake;
    askedToMake = null;
    const begun = [...keptBudgetDrafts().values()].find((d) => d.opened.kind === "new" && d.working.budget.basis.id === want);
    if (begun) {
      open(begun.opened);
      return;
    }
    const calculation = readyForBudget(list.calculations, list.kept).find((c) => c.id === want);
    if (calculation && mayWrite(role, "budget")) void make(calculation);
  }, [list]);

  if (records === undefined) {
    return (
      <div className={PAGE_BODY}>
        <PageHead title={b.title} />
        <Reading>{b.reading}</Reading>
      </div>
    );
  }
  if (records === null) {
    return (
      <div className={PAGE_BODY}>
        <PageHead title={b.title} />
        <p className={EMPTY}>{b.unavailableHere}</p>
      </div>
    );
  }
  if (opened) {
    return (
      <div className={PAGE_BODY}>
        <BudgetEditor
          key={opened.n}
          t={t}
          lang={lang}
          records={records}
          role={role}
          projects={projects}
          opened={opened.at}
          kept={list.state === "ready" ? list.kept : []}
          calculations={list.state === "ready" ? list.calculations : []}
          changeOrders={list.state === "ready" ? list.changeOrders : []}
          close={close}
          open={open}
          changed={(id) => {
            // Saved, a new one is itself from now on: coming back opens it, not a copy not saved yet (the QC of 2026-12-21).
            lastOpened = { kind: "stored", id };
            sayRecord("budgets", id);
            void read(true);
          }}
        />
      </div>
    );
  }

  const ready = list.state === "ready" ? list : null;
  const writes = mayWrite(role, "budget");
  // Changes not saved yet, kept in this page: new budgets by what they are made from, and the records they were made to.
  const unsaved = [...keptBudgetDrafts().values()];
  const fresh = unsaved.filter((d) => d.opened.kind === "new");
  const twice = soldTwice(waitingFor);
  const chains = ready ? [...budgetChains(ready.kept).values()].sort((x, y) => x.project.localeCompare(y.project, "da")) : [];
  // Each list's bars on a scale of its own, its largest job the whole width: a job is as long as it is big beside those it
  // stands with. The two lists' bars are not as wide, so they don't share one.
  const sold = waitingFor.flatMap((c) => prices.get(c.id) ?? []);
  const inForce = chains.flatMap((c) => (c.current?.budget.currency === "DKK" ? [comesOf(c.current)] : []));
  const largestSold = largestOf(sold);
  const largestInForce = largestOf(inForce);
  // What they come to in all, once each one's price is read; how many, where one's isn't known.
  const soldAll = sold.length < waitingFor.length ? null : allOf(sold);
  // The dearest first; one without a price last.
  const worth = (c: RecordHead) => Number(prices.get(c.id)?.revenue ?? 0);
  const inOrder = [...waitingFor].sort((x, y) => worth(y) - worth(x));
  const dgOf = (ratio: Dec | null) =>
    ratio === null ? null : `${b.columns.ratio} ${formatPercent(lang, ratio.toDecimalPlaces(4).toFixed(), 1).replace(/^-/, "\u2212")}`;
  const loss = [...sold, ...inForce].some((c) => c.cost.gt(c.revenue));
  const key = (
    <ChartKey
      className="budgets-key"
      keys={[
        ["size-[10px] bg-series-cost forced-colors:bg-[GrayText]", b.columns.cost],
        ["size-[10px] bg-gain forced-colors:bg-[CanvasText]", b.bar.left],
        ...(loss ? [["size-[10px] bg-bad forced-colors:bg-[Highlight]", b.bar.over] as const] : []),
      ]}
    />
  );
  const waitingOf = (project: string, budget: ProjectBudget | null) =>
    ready ? changeOrdersBeside(project, ready.changeOrders, budget).waiting.length : 0;
  return (
    <div className={PAGE_BODY}>
      <PageHead title={b.title} />
      {list.state === "loading" ? (
        <Reading>{b.reading}</Reading>
      ) : list.state === "failed" ? (
        <p className="banner critical" role="alert">
          {failureText(t, list.failure, "budget")}{" "}
          <button type="button" className={LINK} onClick={() => void read()}>
            {t.app.tryAgain}
          </button>
        </p>
      ) : (
        <div className="grid gap-4">
          {/* The answer first (the audit of 2026-12-22): what waits here. */}
          {waitingFor.length > 0 ? (
            <Answer className="budgets-says sr-only">
              {waitingFor.length === 1 ? b.ready.waitsOne : fill(b.ready.waits, { count: waitingFor.length })}
            </Answer>
          ) : null}
          {waitingFor.length === 0 && inForce.length > 0 ? key : null}
          {list.unreadable > 0 ? (
            <p className="banner warning m-0" role="status">
              {list.unreadable === 1 ? b.unreadableOne : fill(b.unreadable, { count: list.unreadable })}
            </p>
          ) : null}
          {waitingFor.length > 0 ? (
            // What they come to, over each of them as a column: as tall as it is sold for, with what is left on top. On a phone
            // the columns lie down, each a row.
            <div className="tiles budgets-lead grid gap-2.5 @min-[860px]/work:gap-4">
              <Tile name={b.ready.tile} icon="budget" dark className="min-h-[116px]">
                <span className="mt-auto grid gap-1 pt-2.5">
                  <span className="font-bold text-[clamp(26px,9cqw,40px)] leading-none tracking-[-0.04em] tabular-nums">
                    {soldAll === null ? waitingFor.length : headlineMoney(lang, soldAll.revenue)}
                  </span>
                  {soldAll === null ? null : (
                    <>
                      <span className="flex justify-between gap-3 text-body tabular-nums opacity-80">
                        <span>{waitingFor.length === 1 ? b.ready.jobsOne : fill(b.ready.jobs, { count: waitingFor.length })}</span>
                        <span className="budgets-dg">{dgOf(soldAll.ratio)}</span>
                      </span>
                      <BudgetBar
                        comes={soldAll}
                        largest={soldAll.revenue.gt(soldAll.cost) ? soldAll.revenue : soldAll.cost}
                        className="mt-1.5"
                      />
                    </>
                  )}
                </span>
              </Tile>
              <Panel aria-labelledby="budgets-ready" className="budgets-ready">
                <PanelHead id="budgets-ready" title={b.ready.each} info={b.ready.note} actions={key} />
                <ul className="m-0 mt-3 grid list-none p-0 @min-[860px]/work:grid-cols-[repeat(auto-fit,minmax(112px,1fr))] @min-[860px]/work:gap-x-3 @min-[860px]/work:gap-y-6 @min-[860px]/work:px-5 @min-[860px]/work:pb-5 [--tall:clamp(190px,34vh,320px)]">
                  {inOrder.map((calc) => {
                    const begun = fresh.find((d) => d.working.budget.basis.id === calc.id);
                    const comes = prices.get(calc.id);
                    const bar = comes && largestSold ? budgetBar(comes, largestSold) : null;
                    return (
                      <li
                        key={calc.id}
                        className="grid grid-cols-[minmax(0,1fr)_auto] content-start items-center gap-x-4 gap-y-2 border-border border-t px-5 py-3 @min-[860px]/work:row-span-4 @min-[860px]/work:max-w-[176px] @min-[860px]/work:grid-cols-[minmax(0,1fr)] @min-[860px]/work:grid-rows-subgrid @min-[860px]/work:gap-y-2.5 @min-[860px]/work:border-0 @min-[860px]/work:p-0"
                      >
                        <span className="budget-name min-w-0 @min-[860px]/work:row-start-2 @min-[860px]/work:self-start @min-[860px]/work:text-center">
                          <span className="block font-medium text-ink leading-[1.3] [text-wrap:balance]">{calc.title}</span>
                          <span className={calc.project === null ? "sr-only" : "block text-note text-ink-3 [text-wrap:balance]"}>
                            {calc.project === null ? b.ready.noProject : besideTitle(projects, calc.project, calc.title)}
                          </span>
                        </span>
                        {/* What it is sold for, drawn and said: under its name on a phone, a column over it elsewhere. */}
                        <span
                          className="budget-comes order-last col-span-2 grid min-h-[21px] min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 @min-[860px]/work:order-none @min-[860px]/work:col-span-1 @min-[860px]/work:row-start-1 @min-[860px]/work:h-[calc(var(--tall)+44px)] @min-[860px]/work:grid-cols-1"
                          style={bar ? ({ "--all": (bar.cost + bar.left + bar.over) / 100 } as CSSProperties) : undefined}
                        >
                          {comes && bar ? (
                            <>
                              <span
                                aria-hidden="true"
                                className="budget-bar flex h-[14px] min-w-0 gap-[2px] @min-[860px]/work:h-[var(--tall)] @min-[860px]/work:flex-col-reverse @min-[860px]/work:self-end @min-[860px]/work:[grid-area:1/1]"
                              >
                                {(
                                  [
                                    ["bar-cost bg-series-cost forced-colors:bg-[GrayText]", bar.cost],
                                    ["bar-left bg-gain forced-colors:bg-[CanvasText]", bar.left],
                                    ["bar-over bg-bad forced-colors:bg-[Highlight]", bar.over],
                                  ] as const
                                ).map(([look, share]) =>
                                  share > 0 ? (
                                    <span
                                      key={look}
                                      className={cn(
                                        look,
                                        "h-full w-[calc(var(--share)*1%)] first:rounded-l-[4px] last:rounded-r-[4px] @min-[860px]/work:h-[calc(var(--share)*1%)] @min-[860px]/work:w-full @min-[860px]/work:rounded-none! @min-[860px]/work:first:rounded-b-[8px]! @min-[860px]/work:last:rounded-t-[8px]!",
                                      )}
                                      style={{ "--share": share } as CSSProperties}
                                    />
                                  ) : null,
                                )}
                              </span>
                              <span className="flex items-baseline gap-x-3 whitespace-nowrap tabular-nums @min-[860px]/work:mb-[calc(var(--all)*var(--tall)+6px)] @min-[860px]/work:grid @min-[860px]/work:justify-items-center @min-[860px]/work:self-end @min-[860px]/work:[grid-area:1/1]">
                                <span className="font-semibold text-ink">{headlineMoney(lang, comes.revenue)}</span>
                                <span className="text-ink-2 text-note @max-[860px]/work:w-[5rem] @max-[860px]/work:text-right">
                                  {dgOf(comes.ratio)}
                                </span>
                              </span>
                            </>
                          ) : null}
                        </span>
                        {begun ? (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className="justify-self-end @min-[860px]/work:justify-self-center"
                            onClick={() => open(begun.opened)}
                          >
                            {b.ready.resume}
                          </Button>
                        ) : writes ? (
                          <Button
                            type="button"
                            size="sm"
                            variant="row"
                            className="justify-self-end @min-[860px]/work:justify-self-center @max-[760px]/work:w-8 @max-[760px]/work:gap-0 @max-[760px]/work:px-0 @max-[760px]/work:pointer-coarse:w-[44px]"
                            onClick={() => void make(calc)}
                            disabled={making !== null}
                          >
                            <Icon name="plus" />
                            <span className="@max-[760px]/work:sr-only">{making === calc.id ? b.ready.making : b.ready.make}</span>
                          </Button>
                        ) : null}
                        {calc.project !== null && twice.has(calc.project) ? (
                          <p className="col-span-full m-0 flex items-start gap-1.5 text-note text-warn" data-flaw="sold-twice">
                            <Icon name="attention" size={15} className="shrink-0" />
                            {fill(b.ready.soldTwice, { count: twice.get(calc.project) ?? 0 })}
                          </p>
                        ) : null}
                        {refused?.id === calc.id ? (
                          <p className="col-span-full m-0 text-body text-bad" role="alert">
                            {refused.text}
                          </p>
                        ) : null}
                      </li>
                    );
                  })}
                </ul>
              </Panel>
            </div>
          ) : null}
          {chains.length === 0 && waitingFor.length > 0 ? null : chains.length === 0 ? (
            <Panel>
              {writes ? <EmptyPlace icon="budget" says={b.noneWrite} /> : <EmptyForRole t={t} icon="budget" says={b.none} who="run" />}
            </Panel>
          ) : (
            <Panel className="overflow-x-auto">
              <table className="budgets w-full border-collapse text-body">
                <thead>
                  <tr>
                    <th className={cn(TH, "w-full @min-[700px]/work:w-[36%]")}>{b.columns.project}</th>
                    <th className={cn(TH, "hidden @min-[700px]/work:table-cell")}>{b.columns.now}</th>
                    <th className={cn(TH, "text-right")}>{b.columns.revenue}</th>
                    <th className={cn(TH, "hidden text-right @min-[700px]/work:table-cell")}>{b.columns.cost}</th>
                    <th className={cn(TH, "text-right")}>{b.columns.ratio}</th>
                    <th className={cn(TH, "hidden @min-[700px]/work:table-cell")}>{b.columns.next}</th>
                  </tr>
                </thead>
                <tbody>
                  {chains.map((chain) => {
                    const current = chain.current;
                    // Nothing approved yet: what the draft says, quieter, so the row says more than its number.
                    const says = current ?? chain.drafts.find((d) => !d.stale) ?? null;
                    const quiet = current ? null : "text-ink-3";
                    const waiting = waitingOf(chain.project, current?.budget ?? null);
                    const newRevision = fresh.find((d) => d.working.project === chain.project && d.working.budget.stage === "revision");
                    const draft = chain.drafts.find((d) => !d.stale) ?? chain.drafts[0];
                    // The row opens what is in progress, else the budget in force.
                    const target: OpenedBudget | null = newRevision
                      ? newRevision.opened
                      : draft
                        ? { kind: "stored", id: draft.head.id }
                        : current
                          ? { kind: "stored", id: current.head.id }
                          : null;
                    const draftUnsaved = draft ? unsaved.some((d) => budgetDraftKey(d.opened) === draft.head.id) : false;
                    const next = newRevision
                      ? fill(b.notSaved, {
                          stage: stageName(
                            t,
                            (chain.approved.find((s) => s.head.id === newRevision.working.budget.basis.id)?.step ??
                              chain.approved.length - 1) + 1,
                          ),
                        })
                      : draft
                        ? fill(draftUnsaved ? b.notSaved : b.inProgress, { stage: stageName(t, draft.step) })
                        : "";
                    return (
                      <tr key={chain.project} className="border-border border-t first:border-t-0">
                        <td className={TD}>
                          {target ? (
                            <button type="button" className={ROW_LINK} onClick={() => open(target)}>
                              {projectLabel(projects, chain.project)}
                            </button>
                          ) : (
                            projectLabel(projects, chain.project)
                          )}
                          {/* On a phone the budget and what is in progress go under the name, so no amount is broken in two. */}
                          <span className="budgets-under mt-0.5 block text-note text-ink-3 @min-[700px]/work:hidden">
                            {[current ? stageName(t, current.step) : b.noneApproved, ...(next ? [next] : [])].join(" · ")}
                          </span>
                          {/* What wants a look is never only in a column the phone leaves out. */}
                          {chain.forked.length > 0 || waiting > 0 ? (
                            <span className="budgets-look mt-1 flex items-center gap-1.5 text-note text-ink @min-[700px]/work:hidden">
                              <Icon name="attention" size={14} className={chain.forked.length > 0 ? "text-bad" : "text-warn"} />
                              {[
                                ...(chain.forked.length > 0 ? [b.forkedRow] : []),
                                ...(waiting > 0 ? [waiting === 1 ? b.waitingRowOne : fill(b.waitingRow, { count: waiting })] : []),
                              ].join(" · ")}
                            </span>
                          ) : null}
                          {current && largestInForce && current.budget.currency === "DKK" ? (
                            <BudgetBar comes={comesOf(current)} largest={largestInForce} className="mt-2" />
                          ) : null}
                        </td>
                        <td className={cn(TD, "hidden @min-[700px]/work:table-cell", current ? "text-ink" : "text-ink-3")}>
                          {current ? (
                            <span className="inline-flex items-center gap-1.5">
                              <Icon name="check" size={15} className="text-good" />
                              {stageName(t, current.step)}
                            </span>
                          ) : (
                            b.noneApproved
                          )}
                          {chain.forked.length > 0 ? (
                            <span className="mt-1 flex items-center gap-1.5 text-body text-bad">
                              <Icon name="attention" size={14} />
                              {b.forkedRow}
                            </span>
                          ) : null}
                        </td>
                        <td className={cn(TD, "whitespace-nowrap text-right tabular-nums", quiet)}>
                          {says ? amount(lang, says.figures.cost.plus(says.figures.margin)) : "–"}
                        </td>
                        <td className={cn(TD, "hidden text-right tabular-nums @min-[700px]/work:table-cell", quiet)}>
                          {says ? amount(lang, says.figures.cost) : "–"}
                        </td>
                        <td className={cn(TD, "whitespace-nowrap text-right tabular-nums", quiet)}>
                          {says?.figures.ratio.known ? formatPercent(lang, says.figures.ratio.value.toDecimalPlaces(4).toFixed(), 1) : "–"}
                        </td>
                        <td className={cn(TD, "hidden text-ink-2 @min-[700px]/work:table-cell")}>
                          {next}
                          {/* Signed change orders the budget in force doesn't take in yet (module 4). */}
                          {waiting > 0 ? (
                            <span className="budgets-waiting mt-1 flex items-center gap-1.5 text-body text-ink">
                              <Icon name="attention" size={14} className="text-warn" />
                              {waiting === 1 ? b.waitingRowOne : fill(b.waitingRow, { count: waiting })}
                            </span>
                          ) : null}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </Panel>
          )}
        </div>
      )}
    </div>
  );
}
