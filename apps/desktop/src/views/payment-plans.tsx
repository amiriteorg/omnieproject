import { type Dec, type PaymentMilestone, paymentPlanFigures } from "@omnie/finance";
import { type DesktopUi, fill, type Lang } from "@omnie/localization";
import { useCallback, useEffect, useMemo, useState } from "react";
import { EMPTY, LINK, PAGE_BODY, PageHead } from "../components/page.tsx";
import { KpiStrip, Panel, PanelHead, Reading } from "../components/panel.tsx";
import { Button } from "../components/ui/button.tsx";
import { Icon } from "../icons.tsx";
import { newId } from "../lib/calculation.ts";
import {
  contractSum,
  newPlan,
  nextMilestone,
  nextText,
  PAYMENT_PLAN_KIND,
  type PlansRead,
  readPaymentPlans,
  type SoldCalculation,
  waitingForPlan,
} from "../lib/payment-plan-record.ts";
import { phaseName } from "../lib/phases.ts";
import { mayWrite, type Records, recordsHere } from "../lib/records.ts";
import { cn } from "../lib/utils.ts";
import { amount, failureText, Key, money } from "./calculation-editor.tsx";
import { keptPlanDrafts, type OpenedPlan, PaymentPlanEditor, planDraftKey } from "./payment-plan-editor.tsx";

// Betalingsplaner (module 5): each project's payment plan, what its contract is, what is planned, invoiced and left to
// invoice, and the next instalment; the projects sold without a plan, each made into one in a press; and a plan for a
// project sold outside Omnie, on a sum stated. Kept in the organization's store on the portal (ADR-0010), or the demo's in
// the page's memory; the desktop app has none yet and doesn't offer the place. The invoices themselves are e-conomic's
// (ADR-0002). What a role may do is the portal's to decide; the page offers only what it can.

const HEAD =
  "whitespace-normal bg-card px-3 py-2.5 text-left align-bottom font-medium text-[12.5px] text-ink-3 shadow-[inset_0_-1px_0_var(--line)]";
const CELL = "px-3 py-3 align-top [overflow-wrap:anywhere]";
// What is planned and invoiced, from where the work area has room for them; narrower, what is left says enough.
const WIDE_COLUMN = "hidden @min-[900px]/work:table-cell";

/** The plan open when the person went to another place: open again when they come back, as they left it. */
let lastOpened: OpenedPlan | null = null;
/** What the project's page asked to be made: a plan for this project. */
let askedToMake: string | null = null;

/** What another place (the project's page) asked Betalingsplaner to show when it opens: a plan, or a new one for a
 * project (the one already begun for it, in this page's memory, where there is one). */
export type PlansTarget = { readonly kind: "plan"; readonly id: string } | { readonly kind: "make"; readonly project: string };

/** Sets what Betalingsplaner shows when it is next opened: the target, or with none the list. */
export function showInPaymentPlans(target: PlansTarget | null): void {
  askedToMake = target?.kind === "make" ? target.project : null;
  lastOpened = target?.kind === "plan" ? { kind: "stored", id: target.id } : null;
}

type List = { readonly state: "loading" } | PlansRead;

/** A row of the list: a kept plan, or a new one not saved yet. */
interface Row {
  readonly key: string;
  readonly opened: OpenedPlan;
  readonly project: string | null;
  readonly currency: string;
  readonly contract: Dec | null;
  readonly planned: Dec;
  readonly invoiced: Dec;
  readonly toInvoice: Dec;
  readonly next: PaymentMilestone | null;
  readonly unsaved: boolean;
}

export function PaymentPlansView({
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
  const p = t.paymentPlans;
  const [records, setRecords] = useState<Records | null | undefined>(undefined);
  const [list, setList] = useState<List>({ state: "loading" });
  const [opened, setOpenedNow] = useState<{ readonly at: OpenedPlan; readonly n: number } | null>(() =>
    lastOpened ? { at: lastOpened, n: 0 } : null,
  );
  const setOpened = (next: { readonly at: OpenedPlan; readonly n: number } | null) => {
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

  /** Reads the list; while a plan is open, quietly, so the editor stays as it is. */
  const read = useCallback(
    async (quiet = false) => {
      if (!records) return;
      if (!quiet) setList({ state: "loading" });
      const got = await readPaymentPlans(records);
      if (got.state !== "failed" || !quiet) setList(got);
    },
    [records],
  );
  useEffect(() => {
    void read();
  }, [read]);

  const open = (at: OpenedPlan) => setOpened({ at, n: (opened?.n ?? 0) + 1 });
  const writes = mayWrite(role, PAYMENT_PLAN_KIND);
  const ready = list.state === "ready" ? list : null;
  const phaseNamed = (phase: Parameters<typeof phaseName>[1]) => phaseName(lang, phase);
  /** A plan made from a sold calculation: the one already begun for its project, in this page's memory, where there is
   * one. */
  const make = (from: SoldCalculation | null, project: string | null) => {
    const begun = [...keptPlanDrafts().values()].find((d) => d.opened.kind === "new" && d.working.project === project && project !== null);
    open(begun ? begun.opened : { kind: "new", key: newId(), working: { plan: newPlan(from, phaseNamed), project } });
  };
  // A project the page asked to make a plan for, once the list is read: its plan, where it has one; else a new one from
  // its newest sold calculation, or on a sum stated.
  // biome-ignore lint/correctness/useExhaustiveDependencies: asked once, when the list is first read.
  useEffect(() => {
    if (list.state !== "ready" || askedToMake === null) return;
    const project = askedToMake;
    askedToMake = null;
    const have = list.kept.find((k) => k.head.project === project);
    if (have) open({ kind: "stored", id: have.head.id });
    else make(waitingForPlan(list.sold, list.kept).find((s) => s.head.project === project) ?? null, project);
  }, [list]);

  const rows = useMemo<Row[]>(() => {
    const unsaved = keptPlanDrafts();
    const kept: Row[] = (ready?.kept ?? []).map((k) => {
      const draft = unsaved.get(k.head.id);
      return {
        key: k.head.id,
        opened: { kind: "stored", id: k.head.id },
        project: k.head.project,
        currency: k.plan.currency,
        contract: contractSum(k.plan, ready?.sold ?? []),
        planned: k.figures.planned,
        invoiced: k.figures.invoiced,
        toInvoice: k.figures.toInvoice,
        next: nextMilestone(k.plan),
        unsaved: draft !== undefined,
      };
    });
    const fresh: Row[] = [...unsaved.values()]
      .filter((d) => d.opened.kind === "new")
      .map((d) => {
        const f = paymentPlanFigures(d.working.plan);
        return {
          key: planDraftKey(d.opened),
          opened: d.opened,
          project: d.working.project,
          currency: d.working.plan.currency,
          contract: contractSum(d.working.plan, ready?.sold ?? []),
          planned: f.planned,
          invoiced: f.invoiced,
          toInvoice: f.toInvoice,
          next: nextMilestone(d.working.plan),
          unsaved: true,
        };
      });
    const byProject = (a: Row, b: Row) => (a.project ?? "").localeCompare(b.project ?? "", "da", { numeric: true });
    return [...fresh, ...kept.sort(byProject)];
    // The drafts are read again each time the list is: after the editor closes, it is read quietly.
  }, [ready]);

  if (records === undefined) {
    return (
      <div className={PAGE_BODY}>
        <PageHead title={t.app.paymentPlans} />
        <Reading>{p.reading}</Reading>
      </div>
    );
  }
  if (records !== null && opened) {
    return (
      <div className={PAGE_BODY}>
        <PaymentPlanEditor
          key={opened.n}
          t={t}
          lang={lang}
          records={records}
          role={role}
          projects={projects}
          opened={opened.at}
          kept={ready?.kept ?? []}
          sold={ready?.sold ?? []}
          changeOrders={ready?.changeOrders ?? []}
          openOther={(id) => open({ kind: "stored", id })}
          close={() => {
            setOpened(null);
            void read(true);
          }}
          changed={() => void read(true)}
        />
      </div>
    );
  }

  const waitingRows = ready ? waitingForPlan(ready.sold, ready.kept) : [];
  // The totals in the organization's currency (the most plans'); plans in another are said, not added.
  const currencies = new Map<string, number>();
  for (const r of rows) currencies.set(r.currency, (currencies.get(r.currency) ?? 0) + 1);
  const main = [...currencies].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "DKK";
  const counted = rows.filter((r) => r.currency === main);
  const others = rows.length - counted.length;
  const total = (pick: (r: Row) => Dec) => counted.reduce<Dec | null>((a, r) => (a === null ? pick(r) : a.plus(pick(r))), null);
  const summary =
    records !== null && (rows.length > 0 || waitingRows.length > 0)
      ? [
          ...(rows.length > 0 ? [rows.length === 1 ? p.countOne : fill(p.count, { count: rows.length })] : []),
          ...(waitingRows.length > 0
            ? [waitingRows.length === 1 ? p.waitingCountOne : fill(p.waitingCount, { count: waitingRows.length })]
            : []),
        ].join(" · ")
      : null;
  const label = (project: string | null) =>
    project === null ? (
      "–"
    ) : (
      <>
        <span className="mr-1 text-ink-3 tabular-nums">{project}</span> {projects.find((x) => x.number === project)?.name ?? ""}
      </>
    );

  return (
    <div className={PAGE_BODY}>
      <PageHead
        title={t.app.paymentPlans}
        summary={summary ?? (records === null ? null : p.note)}
        actions={
          records !== null && writes ? (
            <Button type="button" size="sm" onClick={() => make(null, null)}>
              <Icon name="plus" />
              {p.add}
            </Button>
          ) : null
        }
      />
      {records === null ? null : list.state === "loading" ? (
        <Reading>{p.reading}</Reading>
      ) : list.state === "failed" ? (
        <p className="banner critical" role="alert">
          {failureText(t, list.failure, PAYMENT_PLAN_KIND)}{" "}
          <button type="button" className={LINK} onClick={() => void read()}>
            {t.app.tryAgain}
          </button>
        </p>
      ) : (
        <div className="payment-plan-records grid gap-4">
          {list.unreadable > 0 ? (
            <p className="banner warning m-0" role="status">
              {list.unreadable === 1 ? p.unreadableOne : fill(p.unreadable, { count: list.unreadable })}
            </p>
          ) : null}
          {rows.length === 0 ? (
            <Panel>
              <p className={EMPTY}>{writes ? p.noneWrite : p.none}</p>
            </Panel>
          ) : (
            <>
              <KpiStrip label={p.figures} className="mb-0 grid-cols-3 @max-[900px]/work:grid-cols-1">
                {(
                  [
                    [p.planned, total((r) => r.planned)],
                    [p.invoiced, total((r) => r.invoiced)],
                    [p.toInvoice, total((r) => r.toInvoice)],
                  ] as const
                ).map(([name, value]) => (
                  <Key
                    key={name}
                    label={name}
                    value={value ? money(lang, value) : null}
                    note={
                      others === 0
                        ? p.exclVat
                        : `${p.exclVat} · ${others === 1 ? p.otherCurrencyOne : fill(p.otherCurrency, { count: others })}`
                    }
                  />
                ))}
              </KpiStrip>
              <Panel as="div" className="overflow-clip">
                <table className="payment-plans-table w-full table-fixed border-collapse text-[13.5px]">
                  <caption className="sr-only">{p.caption}</caption>
                  <thead>
                    <tr>
                      <th scope="col" className={cn(HEAD, "w-[24%] pl-4")}>
                        {p.columns.project}
                      </th>
                      <th scope="col" className={cn(HEAD, "w-[124px] text-right")}>
                        {p.columns.contract}
                      </th>
                      <th scope="col" className={cn(HEAD, "w-[124px] text-right", WIDE_COLUMN)}>
                        {p.columns.planned}
                      </th>
                      <th scope="col" className={cn(HEAD, "w-[124px] text-right", WIDE_COLUMN)}>
                        {p.columns.invoiced}
                      </th>
                      <th scope="col" className={cn(HEAD, "w-[124px] text-right")}>
                        {p.columns.toInvoice}
                      </th>
                      <th scope="col" className={HEAD}>
                        {p.columns.next}
                      </th>
                    </tr>
                  </thead>
                  <tbody className="[&>tr+tr>*]:border-border [&>tr+tr>*]:border-t">
                    {rows.map((row) => (
                      // The whole row opens the plan; the project stays the button the keyboard and a screen reader use.
                      <tr key={row.key} onClick={() => open(row.opened)} className="cursor-pointer hover:bg-hover">
                        <th scope="row" className={cn(CELL, "pl-4 text-left font-normal")}>
                          <button
                            type="button"
                            className="row-link cursor-pointer border-0 bg-transparent p-0 text-left font-medium text-ink decoration-[var(--line-strong)] underline-offset-[3px] hover:underline"
                            onClick={(ev) => {
                              ev.stopPropagation();
                              open(row.opened);
                            }}
                          >
                            {row.project === null ? p.editor.headingNew : label(row.project)}
                          </button>
                          {row.unsaved ? <span className="block text-[12.5px] text-ink-3">{p.notSaved}</span> : null}
                        </th>
                        <td className={cn(CELL, "text-right tabular-nums", row.contract === null ? "text-ink-3" : undefined)}>
                          {row.contract === null ? p.unknown : amount(lang, row.contract)}
                        </td>
                        <td className={cn(CELL, "text-right tabular-nums", WIDE_COLUMN)}>{amount(lang, row.planned)}</td>
                        <td className={cn(CELL, "text-right tabular-nums", WIDE_COLUMN)}>{amount(lang, row.invoiced)}</td>
                        <td className={cn(CELL, "text-right tabular-nums")}>{amount(lang, row.toInvoice)}</td>
                        <td className={cn(CELL, row.next === null ? "text-good" : "text-ink-2")}>
                          <span className="inline-flex items-center gap-1.5">
                            {row.next === null ? <Icon name="check" size={15} /> : null}
                            {nextText(t, lang, row.next)}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </Panel>
            </>
          )}
          {waitingRows.length > 0 ? (
            <Panel aria-labelledby="payment-plans-waiting" className="payment-plans-waiting">
              <PanelHead id="payment-plans-waiting" title={p.waiting.title} description={p.waiting.note} />
              <ul className="m-0 grid list-none gap-0 p-0">
                {waitingRows.map((s) => (
                  <li key={s.head.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 border-border border-t px-5 py-3">
                    <span className="min-w-0 flex-1">
                      <span className="block font-medium">{label(s.head.project)}</span>
                      <span className="block text-[12.5px] text-ink-3">
                        {s.head.title} · {s.price === null ? p.waiting.noPrice : fill(p.waiting.price, { amount: amount(lang, s.price) })}
                      </span>
                    </span>
                    {writes ? (
                      <Button
                        type="button"
                        size="sm"
                        aria-label={fill(p.waiting.makeLabel, { title: s.head.title })}
                        onClick={() => make(s, s.head.project)}
                      >
                        <Icon name="plus" />
                        {p.waiting.make}
                      </Button>
                    ) : null}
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
