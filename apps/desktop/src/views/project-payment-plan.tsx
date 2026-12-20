import { parseDecimal } from "@omnie/finance";
import { type DesktopUi, fill, formatAgo, type Lang } from "@omnie/localization";
import { useEffect, useState } from "react";
import { KpiStrip, Panel, PanelHead, Reading } from "../components/panel.tsx";
import { Button } from "../components/ui/button.tsx";
import { Icon } from "../icons.tsx";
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
// the Budgetark's own Faktureringsskema further down, which it doesn't change. Only where there is a store of records
// (the portal's web build, the demo); the desktop app has none and shows nothing.

/** Where the project's page sends the person: its plan in Betalingsplaner, or a new one made for it there. */
export type ToPaymentPlans = (target: PlansTarget) => void;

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
}) {
  const p = t.paymentPlans;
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

  // No store of records here (the desktop app): nothing to show.
  if (records === null) return null;
  const head = <PanelHead id="project-payment-plan" title={p.project.title} />;
  if (records === undefined || read.state === "loading") {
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
      <Panel aria-labelledby="project-payment-plan" className="project-payment-plan">
        {head}
        <p className="m-0 px-5 pb-4 text-ink-3">{p.project.unavailable}</p>
      </Panel>
    );
  }
  const plan = read.kept.find((k) => k.head.project === project) ?? null;
  if (!plan) {
    const sold = soldFor(read.sold, project).length > 0;
    return (
      <Panel aria-labelledby="project-payment-plan" className="project-payment-plan">
        {head}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 pb-4">
          <p className="m-0 min-w-0 flex-1 text-ink-2">{p.project.none}</p>
          {mayWrite(role, PAYMENT_PLAN_KIND) && sold ? (
            <Button type="button" size="sm" onClick={() => toPaymentPlans({ kind: "make", project })}>
              <Icon name="plus" />
              {p.project.make}
            </Button>
          ) : null}
        </div>
      </Panel>
    );
  }
  const sum = contractSum(plan.plan, read.sold);
  const next = nextMilestone(plan.plan);
  // The plan's rows with an invoice beside what e-conomic has invoiced, where that is known and in the plan's kroner.
  const known = economic.state === "known" && plan.plan.currency === "DKK" ? economic.amount : null;
  const difference = economicDifference(plan.plan, plan.figures.invoiced, known);
  // Whether its instalments' invoices are paid, from the same read.
  const paid = invoices === null ? null : planPaid(plan.plan, project, invoices, localToday());
  const said =
    paid === null
      ? null
      : paidSummary(
          t,
          paid,
          plan.plan.milestones.some((m) => m.invoice !== null),
          (d) => amount(lang, d),
        );
  return (
    <Panel aria-labelledby="project-payment-plan" className="project-payment-plan">
      <PanelHead
        id="project-payment-plan"
        title={p.project.title}
        description={fill(p.project.next, { next: nextText(t, lang, next) })}
        actions={
          <Button type="button" size="sm" variant="outline" onClick={() => toPaymentPlans({ kind: "plan", id: plan.head.id })}>
            {p.project.open}
          </Button>
        }
      />
      <KpiStrip label={p.project.title} className="mx-5 mb-5">
        <Key label={p.editor.contractSum} value={sum ? money(lang, sum) : null} note={sum ? p.exclVat : p.unknown} />
        <Key label={p.planned} value={money(lang, plan.figures.planned)} note={p.exclVat} />
        <Key label={p.invoiced} value={money(lang, plan.figures.invoiced)} note={p.exclVat} />
        <Key label={p.toInvoice} value={money(lang, plan.figures.toInvoice)} note={p.exclVat} />
      </KpiStrip>
      {known === null ? null : (
        <p
          className={`project-payment-plan-economic m-0 px-5 pb-4 text-[13px] ${difference === null ? "text-ink-2" : "text-warn"}`}
          role="status"
        >
          {difference === null
            ? fill(p.project.same, { amount: amount(lang, parseDecimal(known)) })
            : fill(p.project.differs, { economic: amount(lang, parseDecimal(known)), plan: amount(lang, plan.figures.invoiced) })}
        </p>
      )}
      {said === null || invoices === null ? null : (
        <p
          className={cn(
            "project-payment-plan-paid m-0 px-5 pb-4 text-[13px]",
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
  );
}
