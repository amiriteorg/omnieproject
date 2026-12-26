import { budgetFigures, changeOrderTotals, compareBudgets, type Dec, type ProjectBudget, withChangeOrders } from "@omnie/finance";
import { type DesktopUi, fill, formatDateTime, formatMoney, formatPercent, type Lang } from "@omnie/localization";
import { type ReactNode, useCallback, useEffect, useState } from "react";
import { SaysOf } from "../components/fold.tsx";
import { KpiStrip, Panel, PanelHead, QuietButton, Reading } from "../components/panel.tsx";
import { Segment, Segmented } from "../components/segmented.tsx";
import { Button } from "../components/ui/button.tsx";
import { errorText, KPI_NOTE, Money } from "../components.tsx";
import { Icon } from "../icons.tsx";
import {
  type BudgetsRead,
  budgetChains,
  changeOrdersBeside,
  ratioPoints,
  readBudgets,
  readyForBudget,
  signedOf,
  stageName,
} from "../lib/budget.ts";
import type { KeptChangeOrder } from "../lib/change-order.ts";
import { errorCode, type Figure } from "../lib/ipc.ts";
import { mayWrite, type Records, recordsHere } from "../lib/records.ts";
// A type only, gone from the built page: Budgetter's chunk loads when it is opened, not with the project's.
import type { BudgetsTarget } from "./budgets.tsx";
import { differsToOre } from "./economic.tsx";

// The project's budget on its page (module 3): the approved budget in force, with its figures and how far its DG has
// moved from the original; what is in progress; a second revision approved beside the chain; and where the project's
// own figures (the Budgetark's, or e-conomic's) don't agree with it; and the signed change orders it doesn't take in yet,
// with what they would do to its DB and DG (module 4). Said, never changed: Omnie writes no Budgetark. A press opens it in
// Budgetter, makes the sold calculation waiting for it into one, or makes a revision that takes the change orders in.
// Only where there is a store of records (the portal's web build, the demo); the desktop app has none and shows nothing.

/** Where the project's page sends the person: a budget in Budgetter, a sold calculation made into one there, or its list. */
export type ToBudgets = (target: BudgetsTarget | null) => void;

type Read = { readonly state: "loading" } | BudgetsRead;

const money = (lang: Lang, d: Dec): ReactNode => <Money lang={lang} amount={d.toDecimalPlaces(2).toFixed()} />;
/** An amount in a sentence, with its currency and a true minus. */
const said = (lang: Lang, d: Dec, currency: string): string =>
  formatMoney(lang, d.toDecimalPlaces(2).toFixed(), currency).replace(/^-/, "\u2212");

/** Signed change orders no budget takes in yet: how many, and what they bring in (null where one isn't in DKK). */
export interface SignedOutside {
  readonly count: number;
  readonly revenue: string | null;
}
const signedOutside = (orders: readonly KeptChangeOrder[]): SignedOutside | null =>
  orders.length === 0
    ? null
    : {
        count: orders.length,
        revenue: orders.every((k) => k.order.currency === "DKK")
          ? changeOrderTotals(orders.map((k) => ({ record: "approved" as const, order: k.order }))).signed.revenue.toFixed()
          : null,
      };

export function ProjectBudgetPanel({
  t,
  lang,
  project,
  revenue,
  costBudget,
  sheet,
  done,
  doneWith,
  quiet = false,
  orgId,
  waiting,
  role,
  toBudgets,
  onSigned,
}: {
  t: DesktopUi;
  lang: Lang;
  /** Told the signed change orders the budget doesn't take in, for the project's tiles; null where there are none. */
  onSigned?: (signed: SignedOutside | null) => void;
  /** The project's number. */
  project: string;
  /** The project's own Solgt and Omkostningsbudget, which the budget in force is set beside. */
  revenue: Figure;
  costBudget: Figure;
  /** The project's Budgetark, by its file's name; null where it has none. */
  sheet: string | null;
  /** Whether the office is done with it: the budget in force here counts, and nothing on the page is the sheet's. */
  done: boolean;
  /** Changes that; null where the person may not. */
  doneWith: ((project: string, done: boolean) => Promise<void>) | null;
  /** Nothing said where there is nothing in Omnie: the project's budget is its Budgetark, shown right above. */
  quiet?: boolean;
  /** The organization whose records these are (the portal session's); null in the demo. */
  orgId: string | null;
  /** Who is signed in isn't known yet: the records are asked for once it is. */
  waiting: boolean;
  role: string | null;
  toBudgets: ToBudgets;
}) {
  const b = t.budgets;
  const p = b.project;
  const [records, setRecords] = useState<Records | null | undefined>(undefined);
  const [read, setRead] = useState<Read>({ state: "loading" });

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
  const load = useCallback(async () => {
    if (!records) return;
    setRead({ state: "loading" });
    setRead(await readBudgets(records, project));
  }, [records, project]);
  useEffect(() => {
    void load();
  }, [load]);

  const ready = read.state === "ready" ? read : null;
  const chain = ready ? (budgetChains(ready.kept).get(project) ?? null) : null;
  const current = chain?.current ?? null;
  const original = chain?.approved[0] ?? null;
  const waitingFor = ready ? readyForBudget(ready.calculations, ready.kept) : [];
  const unreadable = ready?.unreadable ?? 0;
  const ratio = current?.figures.ratio.known ? current.figures.ratio.value : null;
  const ratioMoved =
    current && original && current.head.id !== original.head.id ? compareBudgets(original.budget, current.budget).ratio.change : null;
  // The project's own figures beside the budget in force, to the øre: only where both are known.
  const differs = current
    ? [
        { label: t.columns.revenue, figure: revenue, budget: current.figures.cost.plus(current.figures.margin) },
        { label: t.columns.costBudget, figure: costBudget, budget: current.figures.cost },
      ].flatMap(({ label, figure, budget }) =>
        figure.state === "known" && differsToOre(figure.amount, budget.toDecimalPlaces(2).toFixed()) === true
          ? [
              fill(p.differsLine, {
                label,
                figure: formatMoney(lang, figure.amount, current.budget.currency).replace(/^-/, "−"),
                source: t.source[figure.source],
                budget: formatMoney(lang, budget.toDecimalPlaces(2).toFixed(), current.budget.currency).replace(/^-/, "−"),
              }),
            ]
          : [],
      )
    : [];
  // The project's change orders beside the budget in force: the signed ones it doesn't take in, and those with the customer.
  const beside = ready ? changeOrdersBeside(project, ready.changeOrders, current?.budget ?? null) : null;
  const signed = beside ? signedOutside(beside.waiting) : null;
  // biome-ignore lint/correctness/useExhaustiveDependencies: told when what it says changes.
  useEffect(() => onSigned?.(signed), [signed?.count, signed?.revenue]);

  // Nothing until it is known there is a store: the desktop app keeps no records, and shows no budget.
  if (!records) return null;

  if (quiet && read.state !== "failed" && !chain && waitingFor.length === 0 && unreadable === 0 && !beside?.waiting.length) return null;

  return (
    <Panel aria-labelledby="project-budget-title" className="project-budget mb-4 grid gap-3 pb-4">
      <PanelHead
        id="project-budget-title"
        title={p.title}
        info={p.note}
        says={
          current ? (
            <>
              <SaysOf>{b.editor.cost}</SaysOf>
              {money(lang, current.figures.cost)}
            </>
          ) : ready ? (
            p.noneSays
          ) : undefined
        }
        actions={
          current ? (
            <QuietButton onClick={() => toBudgets({ kind: "budget", id: current.head.id })}>
              <Icon name="budget" />
              {p.open}
            </QuietButton>
          ) : null
        }
      />
      <div className="grid gap-3 px-5">
        {read.state === "loading" ? (
          <Reading>{p.reading}</Reading>
        ) : read.state === "failed" ? (
          <p className="m-0 text-body text-ink-2" role="status">
            {p.failed}{" "}
            <button type="button" className="underline underline-offset-2" onClick={() => void load()}>
              {t.app.tryAgain}
            </button>
          </p>
        ) : (
          <>
            {unreadable > 0 ? (
              <p className="banner warning m-0" role="status">
                {unreadable === 1 ? b.unreadableOne : fill(b.unreadable, { count: unreadable })}
              </p>
            ) : null}
            {current ? (
              <>
                <p className="project-budget-current m-0 text-body text-ink-2">
                  {fill(p.current, {
                    stage: stageName(t, current.step),
                    when: formatDateTime(lang, current.head.approvedAt ?? current.head.updatedAt),
                  })}
                </p>
                <KpiStrip label={p.title} className="mb-0">
                  <BudgetKey label={b.editor.revenue} value={money(lang, current.figures.cost.plus(current.figures.margin))} />
                  <BudgetKey label={b.editor.cost} value={money(lang, current.figures.cost)} />
                  <BudgetKey label={b.editor.margin} value={money(lang, current.figures.margin)} />
                  <BudgetKey
                    label={b.editor.ratio}
                    value={ratio !== null ? formatPercent(lang, ratio.toDecimalPlaces(4).toFixed(), 1).replace(/^-/, "−") : null}
                    note={
                      ratio === null
                        ? b.editor.noRatio
                        : ratioMoved
                          ? fill(b.editor.ratioChange, { change: ratioPoints(lang, ratioMoved), stage: stageName(t, 0) })
                          : null
                    }
                  />
                </KpiStrip>
              </>
            ) : (
              <div className="project-budget-none grid gap-1 text-body">
                <p className="m-0 text-ink">{chain && chain.drafts.length > 0 ? p.noneApproved : p.none}</p>
                {/* Over budget above is the Budgetark's: said, so "no budget" here doesn't read as its contradiction (the
                    second design review of 2026-12-21, 036's page). */}
                {costBudget.state === "known" && costBudget.source === "budgetark" ? (
                  <p className="project-budget-sheet m-0 text-ink-2">{p.fromSheet}</p>
                ) : null}
                {waitingFor.length === 0 && !(chain && chain.drafts.length > 0) ? <p className="m-0 text-ink-2">{p.noneHow}</p> : null}
              </div>
            )}
            {waitingFor.map((calc) => (
              <div key={calc.id} className="project-budget-waiting flex flex-wrap items-center gap-x-4 gap-y-2 text-body">
                <span className="min-w-0 flex-1 text-ink-2">{fill(p.waiting, { title: calc.title })}</span>
                {mayWrite(role, "budget") ? (
                  <Button type="button" size="sm" onClick={() => toBudgets({ kind: "make", calculation: calc.id })}>
                    <Icon name="plus" />
                    {b.ready.make}
                  </Button>
                ) : null}
              </div>
            ))}
            {chain && chain.drafts.length > 0 ? (
              <div className="project-budget-drafts grid gap-1 text-body">
                <span className="font-medium text-note text-ink-3">{p.inProgress}</span>
                <ul className="m-0 grid list-none gap-1 p-0">
                  {chain.drafts.map((d) => (
                    <li key={d.head.id} className="flex flex-wrap items-center gap-x-3">
                      <span className={d.stale ? "text-warn" : "text-ink"}>
                        {d.stale ? fill(p.stale, { stage: stageName(t, d.step) }) : fill(b.inProgress, { stage: stageName(t, d.step) })}
                      </span>
                      <button
                        type="button"
                        className="text-body text-ink-2 underline underline-offset-2"
                        aria-label={`${b.editor.open} ${stageName(t, d.step)}`}
                        onClick={() => toBudgets({ kind: "budget", id: d.head.id })}
                      >
                        {b.editor.open}
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
            {chain && chain.forked.length > 0 ? (
              <p className="project-budget-forked banner warning m-0" role="status">
                {p.forked}
              </p>
            ) : null}
            {beside && (beside.waiting.length > 0 || beside.pending.length > 0 || beside.foreign.length > 0) ? (
              <ChangeOrdersNotice
                t={t}
                lang={lang}
                beside={beside}
                current={current}
                revise={
                  current && mayWrite(role, "budget") && beside.waiting.length > 0 ? () => toBudgets({ kind: "revise", project }) : null
                }
              />
            ) : null}
            {/* Of two budgets the Budgetark's counts, until the office is done with it (the owner's decision of 2026-12-26). One in
                another currency can't: the page's figures are in kroner. */}
            {current && sheet !== null && (done || current.budget.currency === "DKK") ? (
              <Counts t={t} sheet={sheet} done={done} set={doneWith ? (next) => doneWith(project, next) : null} />
            ) : null}
            {current && differs.length > 0 ? (
              <div className="project-budget-differs banner warning m-0" role="status">
                {/* The banner's icon beside the words, which stack. */}
                <div className="grid min-w-0 gap-1">
                  <span>{fill(p.differs, { stage: stageName(t, current.step) })}</span>
                  <ul className="m-0 grid list-disc gap-0.5 pl-5">
                    {differs.map((line) => (
                      <li key={line}>{line}</li>
                    ))}
                  </ul>
                  <span>{p.differsFix}</span>
                </div>
              </div>
            ) : null}
          </>
        )}
      </div>
    </Panel>
  );
}

/** Which of the project's two budgets counts, and the way to the other. */
function Counts({ t, sheet, done, set }: { t: DesktopUi; sheet: string; done: boolean; set: ((done: boolean) => Promise<void>) | null }) {
  const c = t.budgets.project.counts;
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const choose = (next: boolean) => async () => {
    if (!set || busy || next === done) return;
    setBusy(true);
    setProblem(null);
    try {
      await set(next);
    } catch (e) {
      setProblem(errorText(t, errorCode(e)));
    }
    setBusy(false);
  };
  return (
    <div className="project-budget-counts grid gap-1.5 text-body" aria-busy={busy}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <span className="font-medium text-ink">{c.label}</span>
        {set ? (
          <Segmented label={c.label}>
            <Segment pressed={!done} onClick={() => void choose(false)()}>
              {c.sheet}
            </Segment>
            <Segment pressed={done} onClick={() => void choose(true)()}>
              {c.omnie}
            </Segment>
          </Segmented>
        ) : (
          <span className="text-ink-2">{done ? c.omnie : c.sheet}</span>
        )}
      </div>
      {done ? <p className="m-0 text-ink-2">{fill(c.done, { file: sheet })}</p> : null}
      {problem ? (
        <p className="m-0 text-bad" role="alert">
          {problem}
        </p>
      ) : null}
    </div>
  );
}

/** The signed change orders the budget in force doesn't take in yet, what taking them in would do to its DB and DG, and
 * the way to a revision that does; and those still with the customer, which no budget takes in until they are signed. */
function ChangeOrdersNotice({
  t,
  lang,
  beside,
  current,
  revise,
}: {
  t: DesktopUi;
  lang: Lang;
  beside: ReturnType<typeof changeOrdersBeside>;
  /** The budget in force, or null where the project has none approved yet. */
  current: { readonly budget: ProjectBudget } | null;
  /** Makes (or opens) the revision that takes them in; null where the person may not, or there is no budget to revise. */
  revise: (() => void) | null;
}) {
  const p = t.budgets.project;
  const ce = t.budgets.changeOrders;
  const { waiting, pending, foreign } = beside;
  // Their prices added, each currency by itself: amounts in two are never added. (Before a budget is approved, nothing
  // says which currency is the project's.)
  const revenue = (orders: readonly KeptChangeOrder[]): string => {
    const by = new Map<string, KeptChangeOrder[]>();
    for (const k of orders) by.set(k.order.currency, [...(by.get(k.order.currency) ?? []), k]);
    return [...by]
      .map(([currency, some]) =>
        said(lang, changeOrderTotals(some.map((k) => ({ record: "approved" as const, order: k.order }))).signed.revenue, currency),
      )
      .join(" + ");
  };
  // What the budget in force would be with them: its DB and DG as a revision taking them in has them.
  const withThem = current && waiting.length > 0 ? budgetFigures(withChangeOrders(current.budget, waiting.map(signedOf))) : null;
  const currency = current?.budget.currency ?? "DKK";
  return (
    <div className="project-budget-change-orders grid gap-2 text-body">
      {waiting.length > 0 ? (
        <div className="banner warning m-0 flex flex-wrap items-center gap-x-4 gap-y-2" role="status">
          <div className="grid min-w-0 flex-1 gap-0.5">
            <span>
              {fill(waiting.length === 1 ? p.changeOrdersWaitingOne : p.changeOrdersWaiting, {
                count: waiting.length,
                revenue: revenue(waiting),
              })}
            </span>
            <span className="text-ink-2">
              {withThem
                ? withThem.ratio.known
                  ? fill(ce.effect, {
                      margin: said(lang, withThem.margin, currency),
                      ratio: formatPercent(lang, withThem.ratio.value.toDecimalPlaces(4).toFixed(), 1).replace(/^-/, "\u2212"),
                    })
                  : fill(ce.effectNoRatio, { margin: said(lang, withThem.margin, currency) })
                : ce.noteOriginal}
            </span>
          </div>
          {revise ? (
            <Button type="button" size="sm" onClick={revise}>
              <Icon name="budget" />
              {waiting.length === 1 ? p.changeOrdersReviseOne : p.changeOrdersRevise}
            </Button>
          ) : null}
        </div>
      ) : null}
      {foreign.length > 0 && current ? (
        <p className="banner warning m-0" role="status">
          {fill(ce.foreign, { numbers: foreign.map((k) => k.order.number).join(", "), currency: current.budget.currency })}
        </p>
      ) : null}
      {pending.length > 0 ? (
        <p className="m-0 text-ink-2">
          {fill(pending.length === 1 ? p.changeOrdersPendingOne : p.changeOrdersPending, {
            count: pending.length,
            revenue: revenue(pending),
          })}
        </p>
      ) : null}
    </div>
  );
}

function BudgetKey({ label, value, note = null }: { label: string; value: ReactNode | null; note?: string | null }) {
  return (
    <div className="kpi min-w-0">
      <dt className="text-body text-ink-3">{label}</dt>
      <dd className="m-0 mt-[6px] whitespace-nowrap font-medium text-lead leading-[1.2] tracking-[-0.015em] tabular-nums">
        {value ?? <span className="text-ink-3">–</span>}
      </dd>
      {note ? <dd className={KPI_NOTE}>{note}</dd> : null}
    </div>
  );
}
