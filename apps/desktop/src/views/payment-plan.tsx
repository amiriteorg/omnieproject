import { type DesktopUi, fill, formatAgo, formatDateShort, formatMoney, type Lang } from "@omnie/localization";
import type { ReactNode } from "react";
import { SaysOf } from "../components/fold.tsx";
import { H3 } from "../components/page.tsx";
import { PANEL_FOOT, Panel, PanelHead, SourceFile } from "../components/panel.tsx";
import { StateChip } from "../components/state-chip.tsx";
import { Money, TAG, unbroken } from "../components.tsx";
import { Icon } from "../icons.tsx";
import type { PaymentItem, ProjectRow, SheetValue } from "../lib/ipc.ts";
import {
  byKind,
  type EconomicInvoiced,
  nextInstalment,
  paymentStatus,
  plansAgree,
  type Reconciliation,
  reconcileInvoiced,
  sheetInvoiced,
  statedMismatches,
} from "../lib/payment-plan.ts";
import { cn } from "../lib/utils.ts";
import { RateTrack } from "./rate-track.tsx";

// Betalingsplan on a project's page: the workbook's Faktureringsskema, read beside its Budgetark. The contract sum,
// what is invoiced and what is left, the next instalment, then each instalment and change order with its amount ex.
// VAT and whether it is invoiced (when, and by which number), each figure from the sheet and tagged so. Under the
// figures, the sheet's invoiced total against e-conomic's (DESK-075), or why they aren't compared; under the rows, the
// sheet's notes behind a disclosure.
// The customer's contact details at the sheet's top are never read (omnie_files::template).

/** A money amount with the minus sign amounts have (U+2212), not a hyphen. */
const moneyText = (lang: Lang, amount: string) => formatMoney(lang, amount, "DKK").replace(/^-/, "−");

/** A figure from the sheet: its amount, or a mark with why there is none, never 0. */
function SheetAmount({ t, lang, value }: { t: DesktopUi; lang: Lang; value: SheetValue }) {
  if (value.state === "amount") return <Money lang={lang} amount={value.amount} />;
  const [mark, why] =
    value.state === "blank" ? ["–", t.payments.blank] : value.state === "error" ? ["?", t.payments.error] : ["?", t.payments.tooLarge];
  return (
    <span className="missing text-ink-3" title={why}>
      <span aria-hidden="true">{mark}</span>
      <span className="sr-only">{why}</span>
    </span>
  );
}

/** A figure at the panel's top: its label, then the amount, 20px/600. */
function PlanFigure({ label, note, children }: { label: string; note?: string; children: ReactNode }) {
  return (
    <div className="pp-figure min-w-0">
      <dt className="text-body text-ink-3">{label}</dt>
      <dd className="m-0 mt-[6px] whitespace-nowrap font-semibold text-lead leading-[1.2] tracking-[-0.015em] tabular-nums">{children}</dd>
      {/* How it is worked out, so "left to invoice" isn't read against the contract alone. */}
      {note ? <dd className="pp-figure-note m-0 mt-[4px] text-note text-ink-3">{note}</dd> : null}
    </div>
  );
}

/** A row's label, or where it was held back for looking like contact details, that it was. */
function Label({ t, label }: { t: DesktopUi; label: string }) {
  return label ? <>{label}</> : <span className="pp-held text-ink-3">{t.payments.heldBack}</span>;
}

/** "Faktureret 02.03.2026 · nr. 1043", with the amount invoiced where it isn't the row's own. */
function invoicedText(t: DesktopUi, lang: Lang, item: PaymentItem): string {
  const invoice = item.invoice;
  if (!invoice) return "";
  const parts = [invoice.date ? fill(t.payments.invoicedOn, { date: formatDateShort(lang, invoice.date) }) : t.payments.status.invoiced];
  if (invoice.number) parts.push(fill(t.payments.invoiceNumber, { number: invoice.number }));
  const own = item.exclVat.state === "amount" ? item.exclVat.amount : null;
  if (invoice.amount.state === "amount" && invoice.amount.amount !== own) {
    parts.push(fill(t.payments.invoicedAmount, { amount: moneyText(lang, invoice.amount.amount) }));
  }
  return parts.join(" · ");
}

/** A row's state as the tiles have it (components/state-chip.tsx): invoiced with its tick on green, not yet with the clock,
 * a row with nothing to invoice in words alone. */
function Status({ t, lang, item }: { t: DesktopUi; lang: Lang; item: PaymentItem }) {
  const status = paymentStatus(item);
  if (status === "nothing") return <span className="pp-status text-ink-3">{t.payments.status.nothing}</span>;
  const done = status === "invoiced";
  return (
    <StateChip wrap className="pp-status" tone={done ? "good" : "plain"} icon={done ? "check" : "pending"}>
      {done ? invoicedText(t, lang, item) : t.payments.status["not-invoiced"]}
    </StateChip>
  );
}

/** The rows of one kind under a quiet heading: label, amount ex. VAT, status; every kind and the total are subgrids of one
 * grid (`.pp-rows`), so amounts and states line up down the list. Under a 620px work area the status goes under the label. */
function Rows({ t, lang, title, items }: { t: DesktopUi; lang: Lang; title: string; items: readonly PaymentItem[] }) {
  if (items.length === 0) return null;
  return (
    <section className="pp-group col-span-full mt-[14px] grid grid-cols-subgrid" aria-label={title}>
      <h3 className={cn(H3, "col-span-full mb-[6px]")}>{title}</h3>
      <ul className="col-span-full m-0 grid list-none grid-cols-subgrid p-0">
        {items.map((item) => (
          <li
            key={item.cell}
            className="pp-row col-span-full grid grid-cols-subgrid items-baseline border-border border-t py-[8px] text-body first:border-t-0"
          >
            <span className="pp-label [overflow-wrap:anywhere]">
              <Label t={t} label={item.label} />
            </span>
            <span className="pp-amount whitespace-nowrap text-right tabular-nums">
              <SheetAmount t={t} lang={lang} value={item.exclVat} />
            </span>
            <span className="pp-state text-body tabular-nums @max-[620px]/work:col-span-full @max-[620px]/work:mt-1">
              <Status t={t} lang={lang} item={item} />
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** A figure of the comparison: its label, the amount (or a dash with why there is none, never 0), and what it is. */
function ReconcileFigure({ label, note, when, children }: { label: string; note: string; when?: string | undefined; children: ReactNode }) {
  return (
    <div className="pp-reconcile-figure min-w-0">
      <dt className="text-note text-ink-2">{label}</dt>
      <dd className="m-0 mt-[4px] whitespace-nowrap font-semibold text-title leading-[1.25] tabular-nums">{children}</dd>
      <dd className="m-0 mt-[2px] text-note text-ink-3">{note}</dd>
      {/* When it was read, on a line of its own, so it never breaks inside. */}
      {when ? <dd className="pp-reconcile-when m-0 text-note text-ink-3">{when}</dd> : null}
    </div>
  );
}

/** A dash where a figure isn't known, "not known" to a screen reader; the note under it says why. */
function Dash({ t }: { t: DesktopUi }) {
  return (
    <span className="missing text-ink-3">
      <span aria-hidden="true">–</span>
      <span className="sr-only">{t.payments.reconcile.notKnown}</span>
    </span>
  );
}

/** Faktureret against e-conomic (lib/payment-plan.ts reconcileInvoiced): what the sheet says is invoiced, what
 * e-conomic says with where and when it was read, and the difference; then the same, to the øre (green, with its
 * icon), or which is higher and by how much (amber, with its icon) and what to look at, never which is right; or, not
 * compared, a dash for each figure not known with why under it. */
function Reconcile({ t, lang, check, quiet }: { t: DesktopUi; lang: Lang; check: Reconciliation; quiet: boolean }) {
  const r = t.payments.reconcile;
  const { sheet, economic } = check;
  const economicNote = economic.state === "known" ? (economic.from === "invoices" ? r.fromInvoices : r.fromCard) : r.why[economic.why];
  const when = economic.state === "known" ? fill(r.readAgo, { ago: formatAgo(lang, economic.readAt, new Date()) }) : undefined;
  // On the project's Betaling tab: where the two agree, that is all there is to say.
  if (quiet && check.outcome === "same" && !(economic.state === "known" && economic.from === "card" && economic.newerThanRead)) {
    return (
      <p
        className="pp-reconcile pp-reconcile-status m-0 [p+&]:mt-3 flex flex-wrap items-center gap-x-2 px-5 pb-1 text-note text-ink-3"
        role="status"
      >
        <StateChip tone="good" icon="check">
          {unbroken(r.same)}
        </StateChip>
        {when}
      </p>
    );
  }
  return (
    <section className="pp-reconcile mt-[16px] px-5" aria-labelledby="pp-reconcile-title">
      <h3 id="pp-reconcile-title" className={cn(H3, "mb-[8px]")}>
        {unbroken(r.title)}
      </h3>
      <dl className="m-0 grid max-w-[980px] grid-cols-3 gap-x-6 gap-y-3 @max-[620px]/work:grid-cols-1">
        <ReconcileFigure label={r.sheet} note={sheet.state === "known" ? r.sheetIs : r.why[sheet.why]}>
          {sheet.state === "known" ? <Money lang={lang} amount={sheet.amount} /> : <Dash t={t} />}
        </ReconcileFigure>
        <ReconcileFigure label={unbroken(r.economic)} note={unbroken(economicNote)} when={when}>
          {economic.state === "known" ? <Money lang={lang} amount={economic.amount} /> : <Dash t={t} />}
        </ReconcileFigure>
        {/* Without a sign, as a remainder past zero is shown (DESIGN.md): its note says which says more. */}
        <ReconcileFigure
          label={r.difference}
          note={unbroken(
            check.outcome === "sheet-higher"
              ? r.differenceSheet
              : check.outcome === "economic-higher"
                ? r.differenceEconomic
                : r.differenceIs,
          )}
        >
          {check.outcome === "not-compared" ? <Dash t={t} /> : <Money lang={lang} amount={check.difference.replace(/^-/, "")} />}
        </ReconcileFigure>
      </dl>
      <div className="pp-reconcile-says mt-[10px] grid max-w-[980px] gap-[2px] text-body" role="status">
        {/* A read of the invoices older than the list's: said, and not used. */}
        {economic.state === "known" && economic.from === "card" && economic.newerThanRead ? (
          <p className="pp-reconcile-newer m-0 mb-[4px] text-body text-ink-2">
            {unbroken(fill(r.newerThanRead, { ago: formatAgo(lang, economic.newerThanRead, new Date()) }))}
          </p>
        ) : null}
        {check.outcome === "same" ? (
          <p className="pp-reconcile-status m-0 flex items-start gap-[6px] font-medium text-good">
            <Icon name="onTrack" size={15} className="mt-[2px] shrink-0" />
            <span>{unbroken(r.same)}</span>
          </p>
        ) : check.outcome === "not-compared" ? (
          <p className="pp-reconcile-none m-0 text-ink-2">{unbroken(r.none)}</p>
        ) : (
          <>
            <p className="pp-reconcile-status m-0 flex items-start gap-[6px] font-medium text-warn">
              <Icon name="attention" size={15} className="mt-[2px] shrink-0" />
              <span>
                {unbroken(
                  fill(check.outcome === "sheet-higher" ? r.sheetHigher : r.economicHigher, {
                    amount: moneyText(lang, check.difference.replace(/^-/, "")),
                  }),
                )}
              </span>
            </p>
            <p className="pp-reconcile-hint m-0 text-body text-ink-2">
              {unbroken(check.outcome === "sheet-higher" ? r.sheetHigherHint : r.economicHigherHint)}
            </p>
            {/* The card's figure, where the invoices themselves can be read and haven't been since. */}
            {economic.state === "known" && economic.from === "card" && economic.invoicesReadable && !economic.newerThanRead ? (
              <p className="pp-reconcile-card m-0 text-body text-ink-2">{unbroken(r.cardHint)}</p>
            ) : null}
          </>
        )}
      </div>
    </section>
  );
}

export function PaymentPlanPanel({
  t,
  lang,
  row,
  economic,
  actions = null,
  quiet = false,
  beside = null,
}: {
  t: DesktopUi;
  lang: Lang;
  row: ProjectRow;
  /** What e-conomic says the project has invoiced: the last read of its invoices, or its project card; or why not. */
  economic: EconomicInvoiced;
  /** What to do from its head: making the project's payment plan in Omnie, where it has none (project-payment-plan.tsx). */
  actions?: ReactNode;
  /** On the project's Betaling tab: the picture in place of the figures, and what agrees said in a line. */
  quiet?: boolean;
  /** Omnie's own plan, over it on that tab: this one is then a line that says whether the two agree, and opens. */
  beside?: { readonly planned: string; readonly invoiced: string } | null;
}) {
  const plan = row.plan?.paymentPlan;
  if (!row.plan || !plan) return null;
  // A sheet name held back for looking like contact details is said so, never shown.
  const sheetName = plan.sheet || t.payments.heldBack;
  const from = fill(t.payments.from, { sheet: sheetName, file: row.plan.file });
  const head = (
    <PanelHead
      id="payments-title"
      title={
        <>
          {t.payments.title}
          <span className={TAG}>{t.payments.source}</span>
        </>
      }
      info={t.payments.intro}
      says={
        plan.problem ? undefined : (
          <>
            <SaysOf>{t.payments.left}</SaysOf>
            <SheetAmount t={t} lang={lang} value={plan.notInvoiced} />
          </>
        )
      }
      actions={actions}
    />
  );
  if (plan.problem) {
    const why = (t.payments.why as Readonly<Record<string, string>>)[plan.problem.code] ?? t.payments.why.unreadable;
    return (
      <Panel className="payment-plan mt-4 pb-4" aria-labelledby="payments-title">
        {head}
        <p className="banner warning m-0 mx-5 mt-3" role="status">
          {fill(t.payments.problem, { sheet: sheetName, why: fill(why, { columns: plan.problem.params.columns ?? "" }) })}
        </p>
      </Panel>
    );
  }
  const { milestones, changeOrders } = byKind(plan);
  const next = nextInstalment(plan);
  const mismatches = statedMismatches(plan);
  const check = reconcileInvoiced(sheetInvoiced(plan), economic);
  const amountOf = (v: SheetValue) => (v.state === "amount" ? v.amount : v.state === "blank" ? "0" : null);
  // Beside Omnie's plan: whether the two come to the same, agreed and invoiced, and e-conomic says nothing else.
  const fine =
    beside !== null &&
    plansAgree(plan, beside) &&
    mismatches.length === 0 &&
    check.outcome !== "sheet-higher" &&
    check.outcome !== "economic-higher";
  const drawn = quiet && beside === null && !plan.leftOut;
  const body = (
    <>
      {drawn ? (
        <RateTrack
          t={t}
          lang={lang}
          left={<SheetAmount t={t} lang={lang} value={plan.notInvoiced} />}
          parts={[
            ...plan.items.map((i) => ({
              key: i.cell,
              // An invoiced row without its amount isn't known; one not invoiced and left blank is nothing yet.
              amount: i.exclVat.state === "blank" && i.invoice ? null : amountOf(i.exclVat),
              state: i.invoice ? ("invoiced" as const) : ("coming" as const),
            })),
            // Rows past what is read: the bar isn't all of it, so no share is said.
            ...(plan.moreItems > 0 ? [{ key: "more", amount: null, state: "coming" as const }] : []),
          ]}
        />
      ) : null}
      {drawn || fine ? null : (
        <>
          <dl className="pp-figures m-0 mt-[14px] grid grid-cols-4 gap-x-6 gap-y-4 px-5 @max-[760px]/work:grid-cols-2">
            {plan.contract ? (
              <PlanFigure label={t.payments.contract}>
                <SheetAmount t={t} lang={lang} value={plan.contract.amount} />
              </PlanFigure>
            ) : null}
            <PlanFigure label={t.payments.agreed}>
              <SheetAmount t={t} lang={lang} value={plan.total} />
            </PlanFigure>
            <PlanFigure label={t.payments.invoiced}>
              <SheetAmount t={t} lang={lang} value={plan.invoiced.state === "blank" ? { state: "amount", amount: "0" } : plan.invoiced} />
            </PlanFigure>
            <PlanFigure label={t.payments.left} note={t.payments.leftIs}>
              <SheetAmount t={t} lang={lang} value={plan.notInvoiced} />
            </PlanFigure>
          </dl>
          {milestones.length > 0 ? (
            <p className="pp-next m-0 mt-[14px] flex flex-wrap items-baseline gap-x-2 px-5 text-body">
              <span className="font-medium text-ink-2">{t.payments.next}:</span>
              {next ? (
                <span className="tabular-nums">
                  <Label t={t} label={next.label} /> · <SheetAmount t={t} lang={lang} value={next.exclVat} />
                </span>
              ) : (
                <span className="text-ink-3">{t.payments.nextNone}</span>
              )}
            </p>
          ) : null}
        </>
      )}
      <Reconcile t={t} lang={lang} check={check} quiet={quiet} />
      {plan.leftOut ? (
        <p className="m-0 mt-[14px] px-5 text-body text-ink-3">{t.payments.leftOut}</p>
      ) : (
        <>
          <div className="pp-rows mx-5 mb-[14px] grid max-w-[980px] grid-cols-[minmax(0,1fr)_auto_minmax(0,auto)] gap-x-5 @max-[620px]/work:grid-cols-[minmax(0,1fr)_auto]">
            <Rows t={t} lang={lang} title={t.payments.milestones} items={milestones} />
            <Rows t={t} lang={lang} title={t.payments.changeOrders} items={changeOrders} />
            <p className="pp-total col-span-full m-0 mt-[6px] grid grid-cols-subgrid border-line-strong border-t pt-[8px] font-semibold text-body tabular-nums">
              <span>{t.payments.total}</span>
              <span className="whitespace-nowrap text-right">
                <SheetAmount t={t} lang={lang} value={plan.total} />
              </span>
            </p>
          </div>
          {plan.moreItems > 0 ? (
            <p className="m-0 px-5 pb-3 text-body text-ink-3">{fill(t.payments.moreItems, { count: plan.moreItems })}</p>
          ) : null}
        </>
      )}
      <div className={cn(PANEL_FOOT, "pp-foot")}>
        {mismatches.map((m) => (
          <p key={m.which} className="pp-stated m-0 text-ink-2">
            {fill(m.which === "invoiced" ? t.payments.statedInvoiced : t.payments.statedTotal, {
              stated: moneyText(lang, m.stated),
              sum: moneyText(lang, m.sum),
            })}
          </p>
        ))}
        {plan.invoicedWithoutAmount > 0 ? (
          <p className="m-0 text-ink-2">
            {plan.invoicedWithoutAmount === 1 ? t.payments.noAmountOne : fill(t.payments.noAmount, { count: plan.invoicedWithoutAmount })}
          </p>
        ) : null}
        {plan.notes.length > 0 ? (
          <details className="pp-notes text-ink-3">
            <summary>{fill(t.payments.notes, { count: plan.notes.length + plan.moreNotes })}</summary>
            <ul className="m-0 mt-[6px] grid max-w-[68ch] list-disc gap-[2px] pl-[22px] text-ink-2">
              {plan.notes.map((note, i) => (
                // The sheet's notes in its order; two can read the same.
                // biome-ignore lint/suspicious/noArrayIndexKey: see above
                <li key={i}>{note}</li>
              ))}
            </ul>
            {plan.moreNotes > 0 ? <p className="m-0 mt-[4px]">{fill(t.payments.moreNotes, { count: plan.moreNotes })}</p> : null}
          </details>
        ) : null}
        {plan.withheld > 0 ? (
          <p className="pp-withheld m-0 text-ink-3">
            {plan.withheld === 1 ? t.payments.withheldOne : fill(t.payments.withheld, { count: plan.withheld })}
          </p>
        ) : null}
        {plan.unreadable && plan.unreadable.length > 0 ? (
          <p className="pp-unreadable m-0 text-ink-2">{fill(t.payments.unreadable, { cells: plan.unreadable.join(", ") })}</p>
        ) : null}
        <SourceFile file={row.plan.file} sheet={sheetName} said={from} />
        {plan.also && plan.also.length > 0 ? (
          <p className="pp-also m-0 text-ink-3">{fill(t.payments.also, { sheets: plan.also.join(", ") })}</p>
        ) : null}
      </div>
    </>
  );
  if (quiet && beside) {
    return (
      // Where the two don't agree, it is open from the first: which is right is the person's to see.
      <Panel className="payment-plan" aria-labelledby="payments-title">
        <details className="pp-sheet" open={!fine}>
          <summary className="flex w-full min-h-[52px] cursor-pointer flex-wrap items-center gap-x-2.5 gap-y-1 px-5 py-2 text-ink">
            <Icon name="sheet" size={16} className="flex-none text-ink-3" />
            <h2 id="payments-title" className="m-0 scroll-mt-[64px] font-semibold text-title tracking-[-0.01em]">
              {t.payments.inExcel}
            </h2>
            <StateChip className="pp-agrees ml-auto" tone={fine ? "good" : "warn"} icon={fine ? "check" : "attention"}>
              {fine ? t.payments.agrees : t.payments.differs}
            </StateChip>
          </summary>
          {actions}
          {body}
        </details>
      </Panel>
    );
  }
  return (
    <Panel className="payment-plan mt-4" aria-labelledby="payments-title">
      {head}
      {body}
    </Panel>
  );
}
