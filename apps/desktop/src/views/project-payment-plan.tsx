import { type ProjectPaymentPlan, parseDecimal } from "@omnie/finance";
import { type DesktopUi, fill, formatAgo, formatDateShort, type Lang } from "@omnie/localization";
import { type ReactNode, useEffect, useState } from "react";
import { SaysOf } from "../components/fold.tsx";
import { H3 } from "../components/page.tsx";
import { KpiStrip, Panel, PanelHead, Reading } from "../components/panel.tsx";
import { StateChip } from "../components/state-chip.tsx";
import { Button } from "../components/ui/button.tsx";
import { Money } from "../components.tsx";
import { Icon } from "../icons.tsx";
import { paidFromOf, useOrgSettings } from "../lib/org-settings.ts";
import type { EconomicInvoiced } from "../lib/payment-plan.ts";
import {
  contractSum,
  economicDifference,
  nextMilestone,
  nextText,
  PAYMENT_PLAN_KIND,
  type Payments,
  type PlanInvoices,
  type PlansRead,
  paidSummary,
  payments,
  planPaid,
  readPaymentPlans,
  soldFor,
  withEconomic,
} from "../lib/payment-plan-record.ts";
import { localToday } from "../lib/phases.ts";
import { rateState } from "../lib/plan-rates.ts";
import type { RateSize } from "../lib/rate-track.ts";
import { mayWrite, type Records, recordsHere } from "../lib/records.ts";
import { cn } from "../lib/utils.ts";
// A type only, gone from the built page: Betalingsplaner's chunk loads when it is opened, not with the project's.
import type { PlansTarget } from "./payment-plans.tsx";
import { RateTrack } from "./rate-track.tsx";
import { amount, Key, money } from "./record-words.tsx";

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

/** The plan's instalments, each with its amount and how it stands today, for its bar. */
const sizes = (plan: { readonly milestones: readonly Parameters<typeof rateState>[0][] }): readonly RateSize[] =>
  plan.milestones.map((m) => ({ key: m.id, amount: m.amount, state: rateState(m, localToday()) }));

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
  quiet = false,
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
  sheet: ((actions: ReactNode, beside?: { readonly planned: string; readonly invoiced: string }) => ReactNode) | null;
  /** Told the next instalment and the whole plan's, as it is read; null where there is none, and whether one can be made. */
  onNext?: (next: NextRate | null, parts: readonly RateSize[] | null, make: boolean) => void;
  /** On the project's Betaling tab: the plan as a picture and its instalments, and the Budgetark's as one line. */
  quiet?: boolean;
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
  const makes = read.state === "ready" && !planned && mayWrite(role, PAYMENT_PLAN_KIND) && soldFor(read.sold, project).length > 0;
  const card = economic.state === "known" ? economic.amount : null;
  useEffect(() => {
    // What e-conomic has invoiced is not next, though its number isn't on the plan yet.
    const plan = planned ? withEconomic(planned.plan, card) : null;
    const m = plan ? nextMilestone(plan, localToday()) : null;
    onNext?.(
      planned && plan && m ? { id: planned.head.id, number: plan.milestones.indexOf(m) + 1, amount: m.amount, due: m.due } : null,
      plan ? sizes(plan) : null,
      makes,
    );
  }, [planned, makes, onNext, card]);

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
    const make = makes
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
          // One plan is shown, so it is called what it is; the Budgetark's under it says it is Excel's.
          title={quiet ? t.payments.title : p.project.title}
          // On the tab the list says it: what comes next is the first that isn't invoiced.
          description={quiet ? undefined : fill(p.project.next, { next: nextText(t, lang, next) })}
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
        {quiet ? (
          <>
            <Late t={t} lang={lang} plan={plan.plan} pay={pay} />
            <RateTrack
              t={t}
              lang={lang}
              left={<Money lang={lang} amount={plan.figures.toInvoice.toFixed()} currency={plan.plan.currency} />}
              parts={sizes(plan.plan).map((p) => (unpaid(pay, p.key) ? { ...p, state: "unpaid" } : p))}
            />
            <Rates t={t} lang={lang} plan={plan.plan} pay={pay} />
          </>
        ) : (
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
        )}
        {known === null ? null : (
          <p
            className={cn("project-payment-plan-economic m-0 px-5 pb-4 text-body", difference === null ? "text-ink-2" : "text-warn")}
            role="status"
          >
            {difference !== null ? (
              fill(p.project.differs, { economic: amount(lang, parseDecimal(known)), plan: amount(lang, plan.figures.invoiced) })
            ) : quiet ? (
              <StateChip tone="good" icon="check">
                {t.payments.reconcile.same}
              </StateChip>
            ) : (
              fill(p.project.same, { amount: amount(lang, parseDecimal(known)) })
            )}
          </p>
        )}
        {said === null && marked > 0 ? (
          // e-conomic not read: what is marked by hand is what is known.
          <p className="project-payment-plan-paid m-0 flex items-center gap-1.5 px-5 pb-4 text-body text-ink-2" role="status">
            <Icon name="check" size={14} className="text-good" />
            {marked === 1 ? p.paid.markedCountOne : fill(p.paid.markedCount, { count: marked })}
          </p>
        ) : null}
        {/* On the tab each instalment says its own, and what is late stands first. */}
        {quiet || said === null || invoices === null ? null : (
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
      {sheet?.(null, quiet ? { planned: plan.figures.planned.toFixed(), invoiced: plan.figures.invoiced.toFixed() } : undefined)}
    </>
  );
}

/** Its invoice, where e-conomic says it is past its due date and something of it isn't paid; null otherwise. */
function unpaid(pay: Payments, id: string) {
  const row = pay.rows.get(id);
  return row?.from === "economic" && row.row.state === "overdue" ? row.row : null;
}

/** The invoices past their due date, first on the tab: what isn't paid, on which invoice, since when. */
function Late({ t, lang, plan, pay }: { t: DesktopUi; lang: Lang; plan: ProjectPaymentPlan; pay: Payments }) {
  const p = t.paymentPlans.paid;
  // An invoice of several instalments is late once.
  const late = new Map(
    plan.milestones.flatMap((m) => {
      const row = unpaid(pay, m.id);
      return row ? [[row.found.number, { row, name: m.name }] as const] : [];
    }),
  );
  if (late.size === 0) return null;
  const days = (due: string) => Math.round((Date.parse(localToday()) - Date.parse(due)) / 86_400_000);
  return (
    <ul className="plan-late m-0 mx-5 mt-3 grid list-none gap-2 p-0">
      {[...late.values()].map(({ row, name }) => (
        <li
          key={row.found.number}
          className="flex flex-wrap items-baseline gap-x-4 gap-y-1 rounded-[12px] bg-bad-soft px-4 py-3 text-body text-ink forced-colors:border"
        >
          <span className="flex items-center gap-2 whitespace-nowrap font-semibold text-bad text-lead tabular-nums">
            <Icon name="attention" size={17} className="shrink-0" />
            <Money lang={lang} amount={row.remainder.toFixed()} currency={plan.currency} />
          </span>
          <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{name}</span>
          <span className="tabular-nums text-ink-2">
            {[
              fill(p.rowInvoice, { invoice: row.found.number }),
              ...(row.found.dueDate === null
                ? []
                : [
                    fill(p.state.overdue, { date: formatDateShort(lang, row.found.dueDate) }),
                    days(row.found.dueDate) === 1 ? p.lateOne : fill(p.late, { count: days(row.found.dueDate) }),
                  ]),
              p.inclVat,
            ].join(" · ")}
          </span>
        </li>
      ))}
    </ul>
  );
}

/** The plan's instalments, in its order: what each is, its amount, and where it stands, by its icon, word and colour; paid
 * or not once e-conomic is read. */
function Rates({ t, lang, plan, pay }: { t: DesktopUi; lang: Lang; plan: ProjectPaymentPlan; pay: Payments }) {
  const today = localToday();
  const r = t.paymentPlans.rates;
  return (
    <section className="plan-rates px-5 pb-4" aria-label={r.title}>
      <h3 className={cn(H3, "mb-[6px]")}>{r.title}</h3>
      <ul className="m-0 grid list-none grid-cols-[minmax(0,1fr)_auto_minmax(0,auto)] gap-x-5 p-0 @max-[620px]/work:grid-cols-[minmax(0,1fr)_auto]">
        {plan.milestones.map((m) => {
          const state = rateState(m, today);
          const due = m.due === null ? null : formatDateShort(lang, m.due);
          const row = pay.rows.get(m.id);
          const paid = row?.from === "hand" || (row?.from === "economic" && row.row.state === "paid");
          const open = row?.from === "economic" && row.row.state === "open" ? row.row : null;
          const late = unpaid(pay, m.id);
          const number = fill(t.payments.invoiceNumber, { number: m.invoice ?? "" });
          const day = (d: string | null) => (d === null ? "" : formatDateShort(lang, d));
          const said = late
            ? {
                tone: "bad" as const,
                icon: "attention" as const,
                text: [fill(t.paymentPlans.paid.state.overdue, { date: day(late.found.dueDate) }), number],
              }
            : paid
              ? {
                  tone: "good" as const,
                  icon: "check" as const,
                  text: [t.paymentPlans.paid.state.paid, ...(m.invoice === null ? [] : [number])],
                }
              : open
                ? {
                    tone: "out" as const,
                    icon: "pending" as const,
                    text: [
                      open.found.dueDate === null
                        ? t.paymentPlans.paid.state.openUndated
                        : fill(t.paymentPlans.paid.state.open, { date: day(open.found.dueDate) }),
                      number,
                    ],
                  }
                : null;
          return (
            <li
              key={m.id}
              data-state={state}
              className="col-span-full grid grid-cols-subgrid items-baseline border-border border-t py-[8px] text-body first:border-t-0"
            >
              <span className="[overflow-wrap:anywhere]">{m.name}</span>
              <span className="whitespace-nowrap text-right font-medium tabular-nums">
                <Money lang={lang} amount={m.amount} currency={plan.currency} />
              </span>
              <span className="tabular-nums @max-[620px]/work:col-span-full @max-[620px]/work:mt-1">
                <StateChip
                  wrap
                  tone={said ? said.tone : state === "invoiced" ? "good" : state === "overdue" ? "bad" : "plain"}
                  icon={said ? said.icon : state === "invoiced" ? "check" : state === "overdue" ? "attention" : "pending"}
                >
                  {said
                    ? said.text.join(" · ")
                    : state === "invoiced"
                      ? [r.invoiced, fill(t.payments.invoiceNumber, { number: m.invoice ?? "" })].join(" · ")
                      : [state === "overdue" ? r.overdue : r.coming, ...(due === null ? [] : [due])].join(" ")}
                </StateChip>
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
