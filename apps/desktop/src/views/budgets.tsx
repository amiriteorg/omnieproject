import { budgetFromCalculation, type Dec, type ProjectBudget } from "@omnie/finance";
import { type DesktopUi, fill, formatPercent, type Lang } from "@omnie/localization";
import { useCallback, useEffect, useMemo, useState } from "react";
import { EmptyForRole, EmptyPlace } from "../components/empty-place.tsx";
import { Answer, EMPTY, LINK, PAGE_BODY, PageHead, ROW_LINK, TD, TH } from "../components/page.tsx";
import { ChartKey, Panel, PanelHead, Reading } from "../components/panel.tsx";
import { CountTile, LEAD } from "../components/record-tiles.tsx";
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
import { calculate, calculationOf, newId } from "../lib/calculation.ts";
import { headlineMoney } from "../lib/finances.ts";
import { projectColours } from "../lib/project-colours.ts";
import { useRecordHistory } from "../lib/record-history.ts";
import { mayWrite, type RecordHead, type Records, recordsHere } from "../lib/records.ts";
import { cn } from "../lib/utils.ts";
import { BudgetEditor, budgetDraftKey, keptBudgetDrafts, type OpenedBudget, projectLabel } from "./budget-editor.tsx";
import { amount, KIND as CALCULATION, failureText } from "./calculation-editor.tsx";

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

/** Sets what Budgetter shows when it is next opened: the target, or with none the list. */
export function showInBudgets(target: BudgetsTarget | null): void {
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
  projects,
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
  const [opened, setOpenedNow] = useState<{ readonly at: OpenedBudget; readonly n: number } | null>(() =>
    lastOpened ? { at: lastOpened, n: 0 } : null,
  );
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
      if (got.state !== "failed" || !quiet) setList(got);
    },
    [records],
  );
  useEffect(() => {
    void read();
  }, [read]);

  // What each sold calculation comes to, for its bar: read after the list, its room kept until then.
  const waitingFor = useMemo(() => (list.state === "ready" ? readyForBudget(list.calculations, list.kept) : []), [list]);
  const [prices, setPrices] = useState<ReadonlyMap<string, Comes>>(new Map());
  useEffect(() => {
    if (!records || waitingFor.length === 0) return;
    let alive = true;
    void pricesOf(records, waitingFor).then((p) => {
      if (alive) setPrices(p);
    });
    return () => {
      alive = false;
    };
  }, [records, waitingFor]);

  const open = (at: OpenedBudget) => setOpened({ at, n: (opened?.n ?? 0) + 1 });
  // Back in the browser closes an open one too, to the list (lib/record-history.ts).
  const close = useRecordHistory(opened !== null, () => {
    setOpened(null);
    void read(true);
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
    const made = read
      ? budgetFromCalculation(read.calculation, calculate(read.calculation), { id: calculation.id, version: got.value.head.version })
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
  const drafts = chains.reduce((n, c) => n + c.drafts.length, 0);
  // Each list's bars on a scale of its own, its largest job the whole width: a job is as long as it is big beside those it
  // stands with. The two lists' bars are not as wide, so they don't share one.
  const sold = waitingFor.flatMap((c) => prices.get(c.id) ?? []);
  const inForce = chains.flatMap((c) => (c.current?.budget.currency === "DKK" ? [comesOf(c.current)] : []));
  const colours = projectColours(projects.map((p) => p.number));
  const largestSold = largestOf(sold);
  const largestInForce = largestOf(inForce);
  // What they are sold for in all, once each one's price is read; how many, where one's isn't known.
  const soldSum =
    sold.length < waitingFor.length ? null : sold.reduce<Dec | null>((sum, c) => (sum === null ? c.revenue : sum.plus(c.revenue)), null);
  const loss = [...sold, ...inForce].some((c) => c.cost.gt(c.revenue));
  const waitingOf = (project: string, budget: ProjectBudget | null) =>
    ready ? changeOrdersBeside(project, ready.changeOrders, budget).waiting.length : 0;
  return (
    <div className={PAGE_BODY}>
      <PageHead
        title={b.title}
        summary={
          chains.length > 0
            ? [
                chains.length === 1 ? b.countOne : fill(b.count, { count: chains.length }),
                ...(drafts > 0 ? [fill(b.drafts, { count: drafts })] : []),
              ].join(" · ")
            : null
        }
      />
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
            <>
              <Answer className="budgets-says sr-only">
                {waitingFor.length === 1 ? b.ready.waitsOne : fill(b.ready.waits, { count: waitingFor.length })}
              </Answer>
              <div className={cn("tiles budgets-lead", LEAD)}>
                <CountTile
                  name={b.ready.tile}
                  icon="budget"
                  dark
                  className="col-span-2 @min-[860px]/work:col-span-4"
                  beside={
                    soldSum === null ? null : (
                      <span className="text-title tabular-nums opacity-70">
                        {waitingFor.length === 1 ? b.ready.jobsOne : fill(b.ready.jobs, { count: waitingFor.length })}
                      </span>
                    )
                  }
                  parts={waitingFor
                    .flatMap((c) => {
                      const comes = prices.get(c.id);
                      return comes ? [{ colour: colours.get(c.project ?? ""), size: Number(comes.revenue) }] : [];
                    })
                    .sort((x, y) => y.size - x.size)}
                >
                  {soldSum === null ? waitingFor.length : headlineMoney(lang, soldSum)}
                </CountTile>
              </div>
            </>
          ) : null}
          {waitingFor.length > 0 || inForce.length > 0 ? (
            <ChartKey
              className="budgets-key"
              keys={[
                ["size-[10px] bg-series-cost forced-colors:bg-[GrayText]", b.columns.cost],
                ["size-[10px] bg-gain forced-colors:bg-[CanvasText]", b.bar.left],
                ...(loss ? [["size-[10px] bg-bad forced-colors:bg-[Highlight]", b.bar.over] as const] : []),
              ]}
            />
          ) : null}
          {list.unreadable > 0 ? (
            <p className="banner warning m-0" role="status">
              {list.unreadable === 1 ? b.unreadableOne : fill(b.unreadable, { count: list.unreadable })}
            </p>
          ) : null}
          {waitingFor.length > 0 ? (
            <Panel aria-labelledby="budgets-ready" className="budgets-ready">
              <PanelHead id="budgets-ready" title={b.ready.title} info={b.ready.note} />
              <ul className="m-0 mt-3 grid list-none p-0">
                {waitingFor.map((calc) => {
                  const begun = fresh.find((d) => d.working.budget.basis.id === calc.id);
                  const comes = prices.get(calc.id);
                  return (
                    <li key={calc.id} className="grid gap-1 border-border border-t px-5 py-3">
                      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-6 gap-y-2 @min-[760px]/work:grid-cols-[minmax(0,15rem)_minmax(0,1fr)_8rem]">
                        <span className="min-w-0">
                          <span className="block font-medium text-ink">{calc.title}</span>
                          <span className="block text-note text-ink-3">
                            {calc.project === null ? b.ready.noProject : projectLabel(projects, calc.project)}
                          </span>
                        </span>
                        {/* What it is sold for, drawn and said: under its name on a phone. */}
                        <span className="budget-comes flex min-h-[21px] min-w-0 items-center gap-x-4 @max-[760px]/work:order-last @max-[760px]/work:col-span-2">
                          {comes && largestSold ? (
                            <>
                              <BudgetBar comes={comes} largest={largestSold} className="flex-1" />
                              <span className="w-[6.5rem] flex-none whitespace-nowrap text-right font-medium text-ink tabular-nums">
                                {headlineMoney(lang, comes.revenue)}
                              </span>
                              <span className="w-[5rem] flex-none whitespace-nowrap text-right text-ink-2 tabular-nums">
                                {comes.ratio === null
                                  ? null
                                  : `${b.columns.ratio} ${formatPercent(lang, comes.ratio.toDecimalPlaces(4).toFixed(), 1).replace(/^-/, "\u2212")}`}
                              </span>
                            </>
                          ) : null}
                        </span>
                        {begun ? (
                          <Button type="button" size="sm" variant="outline" className="justify-self-end" onClick={() => open(begun.opened)}>
                            {b.ready.resume}
                          </Button>
                        ) : writes ? (
                          <Button
                            type="button"
                            size="sm"
                            variant="row"
                            className="justify-self-end @max-[760px]/work:w-8 @max-[760px]/work:gap-0 @max-[760px]/work:px-0 @max-[760px]/work:pointer-coarse:w-[44px]"
                            onClick={() => void make(calc)}
                            disabled={making !== null}
                          >
                            <Icon name="plus" />
                            <span className="@max-[760px]/work:sr-only">{making === calc.id ? b.ready.making : b.ready.make}</span>
                          </Button>
                        ) : null}
                      </div>
                      {calc.project !== null && twice.has(calc.project) ? (
                        <p className="m-0 flex items-center gap-1.5 text-body text-warn" data-flaw="sold-twice">
                          <Icon name="attention" size={15} className="shrink-0" />
                          {fill(b.ready.soldTwice, { count: twice.get(calc.project) ?? 0 })}
                        </p>
                      ) : null}
                      {refused?.id === calc.id ? (
                        <p className="m-0 text-body text-bad" role="alert">
                          {refused.text}
                        </p>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            </Panel>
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
                        <td className={cn(TD, "whitespace-nowrap text-right tabular-nums")}>
                          {current ? amount(lang, current.figures.cost.plus(current.figures.margin)) : "–"}
                        </td>
                        <td className={cn(TD, "hidden text-right tabular-nums @min-[700px]/work:table-cell")}>
                          {current ? amount(lang, current.figures.cost) : "–"}
                        </td>
                        <td className={cn(TD, "whitespace-nowrap text-right tabular-nums")}>
                          {current?.figures.ratio.known
                            ? formatPercent(lang, current.figures.ratio.value.toDecimalPlaces(4).toFixed(), 1)
                            : "–"}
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
