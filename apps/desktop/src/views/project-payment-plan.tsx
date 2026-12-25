import { parseDecimal } from "@omnie/finance";
import { type DesktopUi, fill, formatAgo, type Lang } from "@omnie/localization";
import { type ReactNode, useEffect, useState } from "react";
import { SaysOf } from "../components/fold.tsx";
import { KpiStrip, Panel, PanelHead, Reading } from "../components/panel.tsx";
import { Button } from "../components/ui/button.tsx";
import { Icon } from "../icons.tsx";
import { paidFromOf, useOrgSettings } from "../lib/org-settings.ts";
import type { EconomicInvoiced } from "../lib/payment-plan.ts";
import {
  contractSum,
  economicDifference,
  nextMilestone,
  nextText,
  PAYMENT_PLAN_KIND,
  type PlanInvoices,
  type PlansRead,
  paidSummary,
  payments,
  planPaid,
  readPaymentPlans,
  soldFor,
} from "../lib/payment-plan-record.ts";
import { localToday } from "../lib/phases.ts";
import { mayWrite, type Records, recordsHere } from "../lib/records.ts";
import { cn } from "../lib/utils.ts";
import { amount, Key, money } from "./calculation-editor.tsx";
// A type only, gone from the built page: Betalingsplaner's chunk loads when it is opened, not with the project's.
import type { PlansTarget } from "./payment-plans.tsx";

// The project's payment plan kept in Omnie, on its page (module 5): its contract sum, what is planned, invoiced and left
// to invoice, and the next instalment, with the way to it in Betalingsplaner; or, without one, the way to make it. Beside
// the Budgetark's own Faktureringsskema right after it, which it doesn't change. Only where there is a store of records
// (the portal's web build, the demo); the desktop app has none and shows nothing of its own.
//
// The Budgetark's is drawn here too (`sheet`), so that where Omnie has no plan the page has one payment plan, not a second
// card saying there is none (the QC of 2026-12-20): the way to make one is then in the Budgetark's head.

/** Where the project's page sends the person: its plan in Betalingsplaner, or a new one made for it there. */
export type ToPaymentPlans = (target: PlansTarget) => void;

/** The next instalment to invoice, for the project's tiles: the plan it is in, its place in it, and what and when. */
export interface NextRate {
  readonly id: string;
  readonly number: number;
  readonly amount: string;
  readonly due: string | null;
}

type Read = { readonly state: "loading" } | PlansRead;

export function ProjectPaymentPlanPanel({
  t,
  lang,
  project,
  orgId,
  waiting,
  role,
  toPaymentPlans,
  economic,
  invoices = null,
  sheet,
  onNext,
}: {
  t: DesktopUi;
  lang: Lang;
  /** The project's number. */
  project: string;
  /** The organization whose records these are (the portal session's); null in the demo. */
  orgId: string | null;
  /** Who is signed in isn't known yet: the records are asked for once it is. */
  waiting: boolean;
  role: string | null;
  toPaymentPlans: ToPaymentPlans;
  /** What e-conomic says the project has invoiced (the read of its invoices, else its card), set beside the plan's. */
  economic: EconomicInvoiced;
  /** The project's invoices one by one, from the page's last read of e-conomic where it gave them (module 5d). */
  invoices?: PlanInvoices | null;
  /** The Budgetark's payment plan, with what to do here in its head; null where the Budgetark has none. */
  sheet: ((actions: ReactNode) => ReactNode) | null;
  /** Told the next instalment, as the plan is read; null where there is none. */
  onNext?: (next: NextRate | null) => void;
}) {
  const p = t.paymentPlans;
  const [records, setRecords] = useState<Records | null | undefined>(undefined);
  const [read, setRead] = useState<Read>({ state: "loading" });
  // Whose word counts for "Betalt" (Indstillinger › Arbejdsgang).
  const from = paidFromOf(useOrgSettings(records ?? null));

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
  useEffect(() => {
    if (!records) return;
    let alive = true;
    setRead({ state: "loading" });
    void readPaymentPlans(records, project).then((got) => {
      if (alive) setRead(got);
    });
    return () => {
      alive = false;
    };
  }, [records, project]);

  const planned = read.state === "ready" ? (read.kept.find((k) => k.head.project === project) ?? null) : null;
  useEffect(() => {
    const m = planned ? nextMilestone(planned.plan, localToday()) : null;
    onNext?.(planned && m ? { id: planned.head.id, number: planned.plan.milestones.indexOf(m) + 1, amount: m.amount, due: m.due } : null);
  }, [planned, onNext]);

  // No store of records here (the desktop app): only the Budgetark's.
  if (records === null) return sheet?.(null) ?? null;
  const head = <PanelHead id="project-payment-plan" title={p.project.title} />;
  if (records === undefined || read.state === "loading") {
    // Beside the Budgetark's, nothing until it is known whether there is a plan: no card that may go again.
    if (sheet) return sheet(null);
    return (
      <Panel aria-labelledby="project-payment-plan" className="project-payment-plan">
        {head}
        <div className="px-5 pb-4">
          <Reading>{p.project.reading}</Reading>
        </div>
      </Panel>
    );
  }
  if (read.state === "failed") {
    return (
      <>
        <Panel aria-labelledby="project-payment-plan" className="project-payment-plan">
          {head}
          <p className="m-0 px-5 pb-4 text-ink-3">{p.project.unavailable}</p>
        </Panel>
        {sheet?.(null)}
      </>
    );
  }
  const plan = planned;
  if (!plan) {
    const make =
      mayWrite(role, PAYMENT_PLAN_KIND) && soldFor(read.sold, project).length > 0
        ? (label: string) => (
            <Button type="button" size="sm" onClick={() => toPaymentPlans({ kind: "make", project })}>
              <Icon name="plus" />
              {label}
            </Button>
          )
        : null;
    if (sheet) return sheet(make ? <span className="project-payment-plan-make">{make(p.project.makeInOmnie)}</span> : null);
    return (
      <Panel aria-labelledby="project-payment-plan" className="project-payment-plan">
        {head}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 pb-4">
          <p className="m-0 min-w-0 flex-1 text-ink-2">{p.project.none}</p>
          {make ? make(p.project.make) : null}
        </div>
      </Panel>
    );
  }
  const sum = contractSum(plan.plan, read.sold);
  const next = nextMilestone(plan.plan);
  // The plan's rows with an invoice beside what e-conomic has invoiced, where that is known and in the plan's kroner.
  const known = economic.state === "known" && plan.plan.currency === "DKK" ? economic.amount : null;
  const difference = economicDifference(plan.plan, plan.figures.invoiced, known);
  // Whether its instalments are paid: their invoices, from the same read, and the marks made by hand.
  const paid = invoices === null ? null : planPaid(plan.plan, project, invoices, localToday());
  const pay = payments(plan.plan, paid, from);
  const marked = plan.plan.milestones.filter((m) => m.paid !== undefined).length;
  const said =
    paid === null
      ? null
      : paidSummary(
          t,
          pay,
          plan.plan.milestones.some((m) => m.invoice !== null),
          (d) => amount(lang, d),
        );
  return (
    <>
      <Panel aria-labelledby="project-payment-plan" className="project-payment-plan">
        <PanelHead
          id="project-payment-plan"
          title={p.project.title}
          description={fill(p.project.next, { next: nextText(t, lang, next) })}
          says={
            <>
              <SaysOf>{p.toInvoice}</SaysOf>
              {money(lang, plan.figures.toInvoice)}
            </>
          }
          actions={
            <Button type="button" size="sm" variant="outline" onClick={() => toPaymentPlans({ kind: "plan", id: plan.head.id })}>
              {p.project.open}
            </Button>
          }
        />
        <KpiStrip label={p.project.title} className="mx-5 mt-3 mb-5">
          {/* A sum stated is Aftalt i alt, the contract with its tillæg, as the Faktureringsskema's panel calls it: two
              panels on the page never call different figures Kontraktsum (the owner's decision 16 of 2026-12-21). */}
          <Key
            label={plan.plan.contract.kind === "stated" ? p.editor.agreed.sum : p.editor.contractSum}
            value={sum ? money(lang, sum) : null}
            note={sum ? (plan.plan.contract.kind === "stated" ? p.editor.agreed.note : p.exclVat) : p.unknown}
          />
          <Key label={p.planned} value={money(lang, plan.figures.planned)} note={p.exclVat} />
          <Key label={p.invoiced} value={money(lang, plan.figures.invoiced)} note={p.exclVat} />
          <Key label={p.toInvoice} value={money(lang, plan.figures.toInvoice)} note={p.exclVat} />
        </KpiStrip>
        {known === null ? null : (
          <p
            className={`project-payment-plan-economic m-0 px-5 pb-4 text-body ${difference === null ? "text-ink-2" : "text-warn"}`}
            role="status"
          >
            {difference === null
              ? fill(p.project.same, { amount: amount(lang, parseDecimal(known)) })
              : fill(p.project.differs, { economic: amount(lang, parseDecimal(known)), plan: amount(lang, plan.figures.invoiced) })}
          </p>
        )}
        {said === null && marked > 0 ? (
          // e-conomic not read: what is marked by hand is what is known.
          <p className="project-payment-plan-paid m-0 flex items-center gap-1.5 px-5 pb-4 text-body text-ink-2" role="status">
            <Icon name="check" size={14} className="text-good" />
            {marked === 1 ? p.paid.markedCountOne : fill(p.paid.markedCount, { count: marked })}
          </p>
        ) : null}
        {said === null || invoices === null ? null : (
          <p
            className={cn(
              "project-payment-plan-paid m-0 px-5 pb-4 text-body",
              said.tone === "bad" ? "text-bad" : said.tone === "good" ? "text-good" : "text-ink-2",
            )}
            role="status"
          >
            {fill(p.project.paid, {
              ago: formatAgo(lang, invoices.retrievedAt, new Date()),
              summary: [said.counts, said.rest].filter((x) => x !== "").join(". "),
            })}
          </p>
        )}
      </Panel>
      {sheet?.(null)}
    </>
  );
}
