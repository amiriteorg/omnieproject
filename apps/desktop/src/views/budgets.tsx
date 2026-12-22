import { budgetFromCalculation, type ProjectBudget } from "@omnie/finance";
import { type DesktopUi, fill, formatPercent, type Lang } from "@omnie/localization";
import { useCallback, useEffect, useState } from "react";
import { EMPTY, LINK, PAGE_BODY, PageHead, ROW_LINK } from "../components/page.tsx";
import { Panel, PanelHead, Reading } from "../components/panel.tsx";
import { Button } from "../components/ui/button.tsx";
import { Icon } from "../icons.tsx";
import {
  type BudgetsRead,
  budgetChains,
  changeOrdersBeside,
  readBudgets,
  readyForBudget,
  revisionWith,
  soldTwice,
  stageName,
} from "../lib/budget.ts";
import { calculate, calculationOf, newId } from "../lib/calculation.ts";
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

const HEAD =
  "whitespace-normal bg-card px-3 py-2.5 text-left align-bottom font-medium text-note text-ink-3 shadow-[inset_0_-1px_0_var(--line)]";
const CELL = "px-3 py-3 align-top [overflow-wrap:anywhere]";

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
  const waitingFor = ready ? readyForBudget(ready.calculations, ready.kept) : [];
  const twice = soldTwice(waitingFor);
  const chains = ready ? [...budgetChains(ready.kept).values()].sort((x, y) => x.project.localeCompare(y.project, "da")) : [];
  const drafts = chains.reduce((n, c) => n + c.drafts.length, 0);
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
            <p className="budgets-says m-0 mb-1 font-semibold text-figure text-ink leading-[1.3] tracking-[-0.018em] tabular-nums">
              {waitingFor.length === 1 ? b.ready.waitsOne : fill(b.ready.waits, { count: waitingFor.length })}
            </p>
          ) : null}
          {list.unreadable > 0 ? (
            <p className="banner warning m-0" role="status">
              {list.unreadable === 1 ? b.unreadableOne : fill(b.unreadable, { count: list.unreadable })}
            </p>
          ) : null}
          {waitingFor.length > 0 ? (
            <Panel aria-labelledby="budgets-ready" className="budgets-ready">
              <PanelHead id="budgets-ready" title={b.ready.title} info={b.ready.note} />
              <ul className="m-0 grid list-none p-0">
                {waitingFor.map((calc) => {
                  const begun = fresh.find((d) => d.working.budget.basis.id === calc.id);
                  return (
                    <li key={calc.id} className="grid gap-1 border-border border-t px-5 py-3">
                      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                        <span className="min-w-0 flex-1">
                          <span className="font-medium text-ink">{calc.title}</span>
                          <span className="ml-3 text-body text-ink-2">
                            {calc.project === null ? b.ready.noProject : projectLabel(projects, calc.project)}
                          </span>
                        </span>
                        {begun ? (
                          <Button type="button" size="sm" variant="outline" onClick={() => open(begun.opened)}>
                            {b.ready.resume}
                          </Button>
                        ) : writes ? (
                          <Button type="button" size="sm" variant="row" onClick={() => void make(calc)} disabled={making !== null}>
                            <Icon name="plus" />
                            {making === calc.id ? b.ready.making : b.ready.make}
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
              <p className={EMPTY}>{writes ? b.noneWrite : b.none}</p>
            </Panel>
          ) : (
            <Panel className="overflow-x-auto">
              <table className="budgets w-full border-collapse text-body">
                <thead>
                  <tr>
                    <th className={HEAD}>{b.columns.project}</th>
                    <th className={HEAD}>{b.columns.now}</th>
                    <th className={cn(HEAD, "text-right")}>{b.columns.revenue}</th>
                    <th className={cn(HEAD, "hidden text-right @min-[700px]/work:table-cell")}>{b.columns.cost}</th>
                    <th className={cn(HEAD, "text-right")}>{b.columns.ratio}</th>
                    <th className={HEAD}>{b.columns.next}</th>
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
                        <td className={CELL}>
                          {target ? (
                            <button type="button" className={ROW_LINK} onClick={() => open(target)}>
                              {projectLabel(projects, chain.project)}
                            </button>
                          ) : (
                            projectLabel(projects, chain.project)
                          )}
                        </td>
                        <td className={cn(CELL, current ? "text-ink" : "text-ink-3")}>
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
                        <td className={cn(CELL, "text-right tabular-nums")}>
                          {current ? amount(lang, current.figures.cost.plus(current.figures.margin)) : "–"}
                        </td>
                        <td className={cn(CELL, "hidden text-right tabular-nums @min-[700px]/work:table-cell")}>
                          {current ? amount(lang, current.figures.cost) : "–"}
                        </td>
                        <td className={cn(CELL, "text-right tabular-nums")}>
                          {current?.figures.ratio.known
                            ? formatPercent(lang, current.figures.ratio.value.toDecimalPlaces(4).toFixed(), 1)
                            : "–"}
                        </td>
                        <td className={cn(CELL, "text-ink-2")}>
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
