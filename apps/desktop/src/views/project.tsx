import { type DesktopUi, fill, formatMoney, formatPercent, type Lang } from "@omnie/localization";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Folding, SaysOf, useFolds } from "../components/fold.tsx";
import { LINK, PAGE_BODY, PageHead } from "../components/page.tsx";
import { KpiStrip, Panel, PanelHead, QuietButton } from "../components/panel.tsx";
import { bringTo } from "../components/section-bar.tsx";
import { BudgetBar, DrawScope, Kpi, Money, StatusBadge, sourceNote } from "../components.tsx";
import { Icon } from "../icons.tsx";
import { contributionRatio, soldAs } from "../lib/contribution.ts";
import { allOpen, OPENABLE } from "../lib/folds.ts";
import { capabilities, type EconomicProject, type Figure, type Portfolio, type ProjectRow } from "../lib/ipc.ts";
import { economicInvoiced } from "../lib/payment-plan.ts";
import { fixesOf, moreText } from "../lib/to-fix.ts";
import { unsignedNote } from "../lib/unsigned.ts";
import { cn } from "../lib/utils.ts";
import { AskPanel } from "./ask.tsx";
import { type BudgetEditing, otherProjectNotes } from "./budget-edit.tsx";
import { SinceClose } from "./close-compare.tsx";
import type { Closing } from "./closes.tsx";
import type { Committing } from "./commitments.tsx";
import { CommitmentsPanel } from "./commitments-panel.tsx";
import { ProjectCrew } from "./crew.tsx";
import { differsToOre, EconomicCosts } from "./economic.tsx";
import { SectionBar, WhereWeEnd } from "./ending.tsx";
import { FinancesSection, ProjectMonths } from "./finances.tsx";
import { HoursPanel } from "./hours.tsx";
import { OfferPanel } from "./offer.tsx";
import { Pairing } from "./pairing.tsx";
import { PaymentPlanPanel } from "./payment-plan.tsx";
import type { Phasing } from "./phase.tsx";
import { PhaseChip, PhasePanel } from "./phase-panel.tsx";
import { ProjectBudgetPanel, type ToBudgets } from "./project-budget.tsx";
import { ProjectFittersPanel } from "./project-fitters.tsx";
import { ProjectPaymentPlanPanel, type ToPaymentPlans } from "./project-payment-plan.tsx";
import { ProjectStadePanel, type StadeWord, type ToStade } from "./project-stade.tsx";
import { ProjectSubcontractsPanel, type ToSubcontracts } from "./project-subcontracts.tsx";
import { OpenSheets } from "./sheet-viewer.tsx";
import { FIX_HEADING, FixPanel } from "./to-fix.tsx";
import { ToSign } from "./to-sign.tsx";

// Projekt: where one project stands. Its four figures with their sources; then what is left of the budget and
// what is left to invoice, each large over its bar; then its finances from the Budgetark, by cost type and by
// month; then where the figures come from.

/** Two short sections side by side where the page is wide (the owner's decision 15 of 2026-12-21), one under the other as
 * before where it isn't; one alone takes the width, and none leaves no gap. Each half is the `work` container its section
 * lays itself out by, so a section in a half lays out as it does on a narrower page. */
const PAIR =
  "pair empty:hidden @min-[1100px]/work:my-4 @min-[1100px]/work:grid @min-[1100px]/work:grid-cols-2 @min-[1100px]/work:gap-x-14 @min-[1100px]/work:gap-y-4 @min-[1100px]/work:*:my-0! @min-[1100px]/work:*:@container/work @min-[1100px]/work:[&>:only-child]:col-span-2";

// A worked-out figure, large, with how it is worked out under it; its bar below, to the øre. Past zero it says
// so in words ("Over budget med") and shows how far past, rather than a negative amount under "left".
function Stand({
  t,
  lang,
  title,
  overTitle,
  figure,
  formula,
  part,
  whole,
  bar,
  extra,
  wide = false,
  third = false,
}: {
  t: DesktopUi;
  lang: Lang;
  title: string;
  overTitle: string;
  figure: Figure;
  formula: string;
  part: Figure;
  whole: Figure;
  /** What its bar is (spent, invoiced, the contribution), for drawing it in only once a session. */
  bar: string;
  /** A line more under the formula (DB's dækningsgrad). */
  extra?: string | null;
  /** Across the row (the dækningsbidrag beneath the two remainders). */
  wide?: boolean;
  /** The third of the row, beneath the two where the page is narrow. */
  third?: boolean;
}) {
  const over = figure.state === "known" && figure.amount.startsWith("-");
  return (
    <Panel
      className={cn(
        "stand flex flex-col px-5 pt-4 pb-5",
        wide && "wide col-span-full",
        third && "@min-[1100px]/work:col-span-1 @max-[1100px]/work:col-span-full",
      )}
    >
      <h2 className={cn("stand-title m-0 flex items-center gap-[7px] font-semibold text-title", over ? "neg text-bad" : "text-ink")}>
        {over ? <Icon name="over" size={16} /> : null}
        {over ? overTitle : title}
      </h2>
      <p
        className={cn(
          "stand-value mt-3 mb-1 whitespace-nowrap font-semibold text-figure tabular-nums leading-[1.15] tracking-[-0.03em]",
          over ? "neg text-bad" : "text-ink",
        )}
      >
        {figure.state === "known" ? (
          <Money lang={lang} amount={over ? figure.amount.slice(1) : figure.amount} />
        ) : (
          <span className="missing text-ink-3">–</span>
        )}
      </p>
      {/* Room for two lines in every panel, so the bars beneath line up whether a panel has a line more or not. */}
      <div className="stand-notes mb-[18px] grid flex-1 content-start text-body text-ink-3">
        <p className="stand-note m-0">{sourceNote(t, figure, formula)}</p>
        {extra ? <p className="stand-note m-0">{extra}</p> : null}
      </div>
      <BudgetBar
        t={t}
        lang={lang}
        part={part}
        whole={whole}
        rest={figure}
        restLabel=""
        large
        showRest={false}
        exact
        drawRole={bar}
        tone={bar === "spent" ? "cost" : bar === "invoiced" ? "invoiced" : undefined}
      />
    </Panel>
  );
}

export function ProjectView({
  t,
  lang,
  row,
  data,
  loading,
  reload,
  parent,
  back,
  toCrew,
  editing,
  phasing,
  committing,
  closing,
  budgets = null,
  toPaymentPlans = null,
  toStade = null,
  toSubcontracts = null,
  toHours = null,
}: {
  t: DesktopUi;
  lang: Lang;
  row: ProjectRow;
  data: Portfolio;
  loading: boolean;
  reload: () => Promise<void>;
  /** The place the page was opened from, which the breadcrumb leads back to. */
  parent: string;
  back: () => void;
  /** Goes to Bemanding, from the panel saying who is on the project. */
  toCrew: () => void;
  /** Budget edits: the cost table's lines can be edited (views/budget-edit.tsx). */
  editing: BudgetEditing;
  /** The projects' phases: this one's can be set (views/phase.tsx). */
  phasing: Phasing;
  /** The projects' open commitments: this one's can be recorded (views/commitments.tsx), and its forecast counts them. */
  committing: Committing;
  /** The monthly closes: this project against the last one (views/close-compare.tsx). */
  closing: Closing;
  /** The organization's records, for the project's budget (views/project-budget.tsx), and the way to Budgetter. */
  budgets?: {
    readonly orgId: string | null;
    readonly waiting: boolean;
    readonly role: string | null;
    readonly toBudgets: ToBudgets;
  } | null;
  /** The way to Betalingsplaner, for the project's payment plan kept in Omnie (module 5); where `budgets` is. */
  toPaymentPlans?: ToPaymentPlans | null;
  /** The way to Stade, for the project's stade kept in Omnie (module 6); where `budgets` is. */
  toStade?: ToStade | null;
  /** The way to Underentreprenører (module 8), for the project's subcontractors; where `budgets` is. */
  toSubcontracts?: ToSubcontracts | null;
  /** The way to Timer (module 7), from the project's fitters; where `budgets` is and the person reads everyone's hours. */
  toHours?: (() => void) | null;
}) {
  const fixes = fixesOf(t, lang, row);
  const original = soldAs(row);
  const { db } = original;
  const dg = contributionRatio(db, original.revenue);
  const [asking, setAsking] = useState(false);
  // The last read of Fra e-conomic, for the pairing it was read for: a figure read for an earlier pairing is never
  // set beside this one's.
  const pairing = `${row.economic?.connectionId ?? ""}/${row.economic?.sourceProjectId ?? ""}`;
  const [economicRead, setEconomicRead] = useState<{ pairing: string; read: EconomicProject } | null>(null);
  // What the project's stade says of its invoicing, told by its panel further down: Hvor ender vi? leads with it.
  const [stadeSays, setStadeSays] = useState<StadeWord>(budgets && toStade ? "reading" : null);
  const read = economicRead?.pairing === pairing ? economicRead.read : null;
  // What e-conomic says is invoiced, for Betalingsplan and its export: that read's, else (or where the list was read
  // since) the project card's (DESK-075).
  const invoicedInEconomic = economicInvoiced(row, read, {
    live: data.liveProblem,
    readAt: data.retrievedAt,
    invoicesReadable: data.connections.some((c) => c.id === row.economic?.connectionId && c.canReadInvoiced),
  });
  /** A note under a key figure from e-conomic's project card, where the read below came to something else. */
  const cardDiffers = (card: Figure, readAmount: string | null, template: string): string | null => {
    if (card.state !== "known" || card.source !== "economic" || readAmount === null || read === null) return null;
    return differsToOre(card.amount, readAmount)
      ? fill(template, { amount: formatMoney(lang, readAmount, read.currency).replace(/^-/, "−") })
      : null;
  };
  const askButton = useRef<HTMLButtonElement>(null);
  const label = row.name ? `${row.number} ${row.name}` : row.number;
  // Opened, the page's heading takes the focus, so the keyboard starts on the page rather than nowhere (the
  // element that opened it is gone).
  const heading = useRef<HTMLHeadingElement>(null);
  const body = useRef<HTMLDivElement>(null);
  /** To the page's Datakilder, where a project without a Budgetark, or not paired with e-conomic, is put right. */
  const toSources = () => bringTo(body.current?.querySelector<HTMLElement>("#sources-title") ?? null, "start");
  // Without a Budgetark there is no cost budget, budget left or contribution to draw: said once, with the way to it, in
  // place of two panels of dashes (the audit of 2026-12-21, shell 5).
  const noSheet = row.costBudget.state === "missing" && row.costBudget.reason === "no-budgetark";
  // Budgeted in Omnie, and e-conomic doesn't have it yet: nothing spent or invoiced to hold against it.
  const unspent = row.budget !== undefined && row.economic === null;
  const folds = useFolds(body, t.project.foldLook);
  /** Two sections side by side, where both are open: a row beside an open section leaves a hole. */
  const pair = (...ids: readonly string[]) => (ids.every((id) => folds.open.has(id)) ? PAIR : "empty:hidden");
  // Opened from a scrolled list or another project, a project's page always starts at its top.
  useLayoutEffect(() => {
    window.scrollTo(0, 0);
  }, []);
  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
  }, []);
  return (
    // Asking, the question opens in a drawer over the page (views/ask.tsx), as from the list. Its bars draw in the first
    // time this project's page is opened in the session, not every time.
    <DrawScope value={`project ${row.key}`}>
      <Folding.Provider value={folds}>
        <section className={asking ? "view asking" : "view"}>
          <div className={PAGE_BODY} ref={body}>
            <PageHead
              parent={{ label: parent, go: back }}
              title={row.name || row.number}
              headingRef={heading}
              beside={
                <>
                  <StatusBadge
                    t={t}
                    status={row.status}
                    press={
                      row.status === "no-budgetark" || row.status === "not-in-economic"
                        ? { label: t.project.toSources, run: toSources }
                        : undefined
                    }
                  />
                  {capabilities.editing ? <PhaseChip t={t} lang={lang} row={row} phasing={phasing} /> : null}
                </>
              }
              summary={
                <>
                  {t.columns.number} {row.number}
                  {row.economic
                    ? ` · ${fill(t.project.economicProject, { number: row.economic.number, company: row.economic.connectionName })}`
                    : ` · ${t.project.notPaired}`}
                </>
              }
              actions={
                capabilities.ai ? (
                  <QuietButton ref={askButton} size="default" onClick={() => setAsking((a) => !a)} aria-expanded={asking}>
                    <Icon name="ask" size={15} />
                    {t.ai.ask}
                  </QuietButton>
                ) : undefined
              }
            />

            <SectionBar t={t} page={body} />

            {row.plan && fixes.length + row.plan.moreProblems > 0 ? (
              <FixPanel
                heading={
                  <h2 id="to-fix" className={FIX_HEADING}>
                    {t.project.toFix}
                  </h2>
                }
                labelledBy="to-fix"
                fixes={fixes.map((fix) => fix.shown)}
                more={row.plan.moreProblems > 0 ? moreText(t, fixes.length, row.plan.moreProblems) : null}
                file={`${t.project.file}: `}
                fileName={row.plan.file}
                reread={{ label: t.app.refresh, reading: t.app.reading, busy: loading, run: () => void reload() }}
              />
            ) : null}

            {/* The answer first: where it ends, and why; then the figures it stands on. */}
            <WhereWeEnd t={t} lang={lang} row={row} stade={stadeSays} />

            {/* Then the lines over budget, and every line once asked for: what there is to do something about. */}
            <FinancesSection t={t} lang={lang} row={row} editing={editing} economicInvoiced={invoicedInEconomic} />

            {/* The rest, each under its heading with its one figure, in the order the section bar names them: the money, then who
            is on the job, then where it all comes from. */}
            <div className="folds-all mb-1 flex justify-end">
              <QuietButton onClick={() => folds.set(allOpen(folds.open) ? new Set() : new Set(OPENABLE))}>
                {allOpen(folds.open) ? t.project.foldAll : t.project.openAll}
              </QuietButton>
            </div>
            <ProjectMonths t={t} lang={lang} row={row} />

            {/* Since the last monthly close: its forecast then and now, and what the change came from. */}
            <SinceClose t={t} lang={lang} row={row} data={data} closing={closing} />

            <Panel aria-labelledby="figures-title" className="project-figures">
              <PanelHead
                id="figures-title"
                title={t.project.figures}
                says={
                  row.leftToInvoice.state === "known" && !row.leftToInvoice.amount.startsWith("-") ? (
                    <>
                      <SaysOf>{t.columns.leftToInvoice}</SaysOf>
                      <Money lang={lang} amount={row.leftToInvoice.amount} />
                    </>
                  ) : undefined
                }
              />
              <div className="px-5 pt-4">
                {/* A key figure from e-conomic's project card says so where the last read of its bookings or invoices, below,
            came to something else: never two "e-conomic" figures that silently disagree. */}
                <KpiStrip label={t.project.figures}>
                  <Kpi
                    t={t}
                    lang={lang}
                    label={t.columns.revenue}
                    figure={row.revenue}
                    notes={[unsignedNote(t, lang, row.plan, row.revenue), sourceNote(t, row.revenue)].filter((n) => n !== null)}
                  />
                  {/* Edited in Omnie: said so, with the Budgetark's own cost budget under it. */}
                  <Kpi
                    t={t}
                    lang={lang}
                    label={t.columns.costBudget}
                    figure={row.costBudget}
                    notes={[
                      sourceNote(t, row.costBudget),
                      ...(row.costBudget.state === "known" &&
                      row.costBudget.source === "omnie" &&
                      row.adjusted?.sheetCostBudget.state === "known"
                        ? [fill(t.adjust.sheet, { amount: formatMoney(lang, row.adjusted.sheetCostBudget.amount, "DKK") })]
                        : []),
                      // Edits made for another project of the number: not in this figure until kept, and said.
                      ...otherProjectNotes(t, row),
                    ]}
                  />
                  <Kpi
                    t={t}
                    lang={lang}
                    label={t.columns.costToDate}
                    figure={row.costToDate}
                    notes={[sourceNote(t, row.costToDate), cardDiffers(row.costToDate, read?.total ?? null, t.project.bookedSays)].filter(
                      (n) => n !== null,
                    )}
                  />
                  <Kpi
                    t={t}
                    lang={lang}
                    label={t.columns.invoiced}
                    figure={row.invoiced}
                    notes={[
                      sourceNote(t, row.invoiced),
                      cardDiffers(row.invoiced, read?.netInvoiced ?? null, t.project.invoicesSay),
                    ].filter((n) => n !== null)}
                  />
                </KpiStrip>

                <div className="stands mb-4 grid grid-cols-2 gap-x-14 gap-y-4 @min-[1100px]/work:grid-cols-3 @max-[820px]/work:grid-cols-1">
                  {noSheet || unspent ? null : (
                    <Stand
                      t={t}
                      lang={lang}
                      title={t.columns.budgetLeft}
                      overTitle={t.project.overBudgetBy}
                      figure={row.budgetLeft}
                      // Where the cost to date is e-conomic's, it says so: the cost table below is the sheet's own, so its total
                      // over budget can differ (the QA run of 2026-12-18 found the two looking like a contradiction).
                      formula={
                        row.costToDate.state === "known" && row.costToDate.source === "economic"
                          ? t.project.budgetLeftIsEconomic
                          : t.project.budgetLeftIs
                      }
                      part={row.costToDate}
                      whole={row.costBudget}
                      bar="spent"
                    />
                  )}
                  {unspent ? null : (
                    <Stand
                      t={t}
                      lang={lang}
                      title={t.columns.leftToInvoice}
                      overTitle={t.project.invoicedBeyondSoldBy}
                      figure={row.leftToInvoice}
                      formula={t.project.leftToInvoiceIs}
                      part={row.invoiced}
                      whole={row.revenue}
                      bar="invoiced"
                      wide={noSheet}
                    />
                  )}
                  {/* Dækningsbidrag on the original budget, and dækningsgrad, across the row beneath the two: worked out here,
              exactly, of Budget PROJEKT's revenue and cost (lib/contribution.ts). */}
                  {noSheet ? (
                    <p className="no-sheet col-span-full m-0 flex flex-wrap items-center gap-x-2 gap-y-1 text-body text-ink-2">
                      <Icon name="noBudgetark" size={15} className="shrink-0 text-warn" />
                      {t.project.noSheetFigures}
                      <button type="button" className={LINK} onClick={toSources}>
                        {t.project.toSources}
                      </button>
                    </p>
                  ) : (
                    <Stand
                      t={t}
                      lang={lang}
                      third
                      title={t.project.contribution}
                      overTitle={t.project.contributionLoss}
                      figure={db}
                      formula={row.budget ? t.project.contributionIsOwn : t.project.contributionIs}
                      // The bar is the contribution's own share of the revenue, as its figure is: it was the cost's, 81 % full under a
                      // contribution of 19 % (the review of 2026-12-22). At a loss, the cost past the revenue, in red.
                      part={db.state === "known" && !db.amount.startsWith("-") ? db : original.cost}
                      whole={original.revenue}
                      bar="contribution"
                      // A negative ratio with the minus sign amounts have (U+2212), not a hyphen; where nothing is sold, why
                      // there is none.
                      extra={
                        db.state !== "known"
                          ? null
                          : dg === null
                            ? t.project.contributionNoRatio
                            : fill(t.project.contributionRatio, { ratio: formatPercent(lang, dg, 1).replace(/^-/, "−") })
                      }
                    />
                  )}
                </div>
              </div>
            </Panel>

            {/* The short sections go two by two where the page is wide (PAIR):
            the budget kept in Omnie (module 3), where there is a store of records, beside what waits for a signature. */}
            <div className={pair("project-budget-title", "to-sign")}>
              {budgets ? (
                <ProjectBudgetPanel t={t} lang={lang} project={row.number} revenue={row.revenue} costBudget={row.costBudget} {...budgets} />
              ) : null}
              <ToSign t={t} lang={lang} plan={row.plan} />
            </div>

            {/* Keyed by the pairing, so figures read for one e-conomic project (or a read still under way) never show
            under another the project has been paired with since. */}
            <EconomicCosts
              key={`${row.economic?.connectionId ?? ""}/${row.economic?.sourceProjectId ?? ""}`}
              t={t}
              lang={lang}
              row={row}
              data={data}
              onRead={(got) => setEconomicRead(got ? { pairing, read: got } : null)}
            />

            {/* The workbook's payment plan and hours (views/payment-plan.tsx, views/hours.tsx): the sheet's invoicing is set
            beside e-conomic's, the last read of its invoices or else its project card. */}
            {/* The payment plan kept in Omnie (module 5) first, where there is a store of records, the sheet's right after it:
            the two are read together (the audit of 2026-12-20, Sales 10). Omnie's draws the sheet's, so that where it has
            no plan the page has one payment plan card, with the way to make one in its head. */}
            {budgets && toPaymentPlans ? (
              <ProjectPaymentPlanPanel
                t={t}
                lang={lang}
                project={row.number}
                orgId={budgets.orgId}
                waiting={budgets.waiting}
                role={budgets.role}
                toPaymentPlans={toPaymentPlans}
                economic={invoicedInEconomic}
                invoices={
                  read?.invoices
                    ? { project: row.number, currency: read.currency, invoices: read.invoices, retrievedAt: read.retrievedAt }
                    : null
                }
                sheet={
                  row.plan?.paymentPlan
                    ? (actions) => <PaymentPlanPanel t={t} lang={lang} row={row} economic={invoicedInEconomic} actions={actions} />
                    : null
                }
              />
            ) : (
              <PaymentPlanPanel t={t} lang={lang} row={row} economic={invoicedInEconomic} />
            )}
            {/* Its stade (module 6): how far the work has got beside what is invoiced, by the same read of e-conomic. */}
            {budgets && toStade ? (
              <ProjectStadePanel
                t={t}
                lang={lang}
                project={row}
                orgId={budgets.orgId}
                waiting={budgets.waiting}
                role={budgets.role}
                toStade={toStade}
                invoices={read?.invoices ? { invoices: read.invoices, retrievedAt: read.retrievedAt } : null}
                onSays={setStadeSays}
              />
            ) : null}
            {/* Its subcontractors (module 8): their work done against what they have invoiced, and what waits. */}
            {budgets && toSubcontracts ? (
              <ProjectSubcontractsPanel
                t={t}
                lang={lang}
                number={row.number}
                orgId={budgets.orgId}
                waiting={budgets.waiting}
                role={budgets.role}
                toSubcontracts={toSubcontracts}
              />
            ) : null}
            {/* The offer the project was sold on, and its calculation (views/offer.tsx): too long to pair, so above the hours,
            which pair with what is ordered. */}
            <OfferPanel t={t} lang={lang} row={row} />

            <div className={pair("hours-title", "commitments-title")}>
              <HoursPanel t={t} lang={lang} row={row} />
              {/* What is ordered and not yet invoiced, recorded here and kept on this computer only: Hvor ender vi? counts it. */}
              {/* Only for a project with a Budgetark: one known from e-conomic alone has no forecast, and its key changes once a
              Budgetark is found, which would leave what was recorded under it behind (the review of #47). */}
              {capabilities.editing && row.plan && row.key.startsWith("plan:") ? (
                <CommitmentsPanel t={t} lang={lang} row={row} committing={committing} />
              ) : null}
            </div>

            {/* Where the project is in its lifecycle, and since when; set here, kept on this computer only. Below the money, which a
            page opens on (the audit of 2026-12-20, Sales 10); the phase itself is beside the title, and leads here. Beside it,
            who is planned on the project, and when. */}
            <div className={pair("phase-title", "crew-on")}>
              {capabilities.editing ? <PhasePanel t={t} lang={lang} row={row} phasing={phasing} /> : null}
              <ProjectCrew
                t={t}
                lang={lang}
                project={row.number}
                projectKey={row.key}
                projects={data.projects}
                open={toCrew}
                of={budgets ?? { orgId: null, waiting: false, role: null }}
              />
            </div>

            {/* Who registers hours on the project, and what they cost (module 7), where the organization's records are; beside
            it, where the page's figures come from. */}
            <div className={pair("fitters-title", "sources-title")}>
              {budgets ? (
                <ProjectFittersPanel
                  t={t}
                  lang={lang}
                  row={row}
                  orgId={budgets.orgId}
                  waiting={budgets.waiting}
                  role={budgets.role}
                  toHours={toHours ?? undefined}
                />
              ) : null}
              <Panel className="sources" aria-labelledby="sources-title">
                <PanelHead id="sources-title" title={t.project.sources} says={row.plan?.file} />
                <div className="cards mt-3 px-5 grid grid-cols-[repeat(auto-fill,minmax(min(320px,100%),1fr))] gap-4">
                  <Panel as="article" className="grid content-start gap-1.5 px-5 py-4">
                    <h3 className="m-0 font-semibold text-body text-ink">{t.project.budgetark}</h3>
                    {row.plan ? (
                      <>
                        <p className="m-0 text-ink-2">
                          {t.project.file}: <span className="font-mono text-note text-ink">{row.plan.file}</span>
                        </p>
                        <div className="mt-1.5">
                          <OpenSheets t={t} lang={lang} file={row.plan.file} label={t.sheet.openWorkbook} />
                        </div>
                      </>
                    ) : (
                      <p className="m-0 text-ink-3">{row.budget ? t.project.ownBudget : t.project.noBudgetark}</p>
                    )}
                  </Panel>
                  <Panel as="article" className="grid content-start gap-1.5 px-5 py-4">
                    <h3 className="m-0 font-semibold text-body text-ink">{t.project.economic}</h3>
                    {row.economic ? (
                      <>
                        {/* Under the card's own heading "e-conomic", so not said again. */}
                        <p className="m-0">
                          {fill(t.project.economicCard, { number: row.economic.number, company: row.economic.connectionName })}
                        </p>
                        {/* A project only in e-conomic isn't paired with anything (the QA run of 2026-12-18 found it said "by hand"). */}
                        <p className="m-0 text-ink-3">
                          {!row.plan ? t.project.economicOnly : row.economic.byNumber ? t.project.pairedByNumber : t.project.pairedByHand}
                        </p>
                        {row.economic.closed ? <p className="m-0 text-ink-3">{t.project.closedInEconomic}</p> : null}
                      </>
                    ) : (
                      <p className="m-0 text-ink-3">{t.project.notPaired}</p>
                    )}
                    <Pairing t={t} row={row} data={data} reload={reload} />
                  </Panel>
                </div>
              </Panel>
            </div>
          </div>
          {asking ? (
            <AskPanel
              t={t}
              close={() => {
                setAsking(false);
                askButton.current?.focus();
              }}
              about={{ key: row.key, label }}
              edited={(row.adjusted?.applied ?? 0) > 0}
            />
          ) : null}
        </section>
      </Folding.Provider>
    </DrawScope>
  );
}
