import { type DesktopUi, fill, formatMoney, formatPercent, type Lang } from "@omnie/localization";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Folding, SaysOf, useFolds } from "../components/fold.tsx";
import { FreshButton } from "../components/fresh.tsx";
import { SheetApartNote, twoSources } from "../components/from-excel.tsx";
import { OneScale } from "../components/one-scale.tsx";
import { LINK, PAGE_BODY, PageHead } from "../components/page.tsx";
import { KpiStrip, Panel, PanelHead, QuietButton } from "../components/panel.tsx";
import { bringTo } from "../components/section-bar.tsx";
import { tint } from "../components/tile.tsx";
import { BudgetBar, DrawScope, ExportButton, Kpi, Money, StatusBadge, sourceNote } from "../components.tsx";
import { Icon } from "../icons.tsx";
import { contributionRatio, soldAs } from "../lib/contribution.ts";
import type { CostTypes } from "../lib/cost-types.ts";
import { financesReport, kalkyleTable } from "../lib/export.ts";
import { currentMonth } from "../lib/finances.ts";
import { allOpen, COST_LINES, OPENABLE } from "../lib/folds.ts";
import { capabilities, type Figure, type Portfolio, type ProjectRow } from "../lib/ipc.ts";
import { useLook } from "../lib/look.ts";
import { oneScale } from "../lib/one-scale.ts";
import { openAtTop } from "../lib/open-at-top.ts";
import { economicInvoiced } from "../lib/payment-plan.ts";
import { localToday } from "../lib/phases.ts";
import { projectColours } from "../lib/project-colours.ts";
import { partOf, SECTIONS_OF, type Shown, WHOLE } from "../lib/project-parts.ts";
import type { RateSize } from "../lib/rate-track.ts";
import { mayWrite } from "../lib/records.ts";
import { useResponsible } from "../lib/responsible.ts";
import { STADE_KIND } from "../lib/stade-record.ts";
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
import { ProjectDocumentsPanel } from "./documents.tsx";
import { differsToOre, EconomicCosts } from "./economic.tsx";
import { useEconomicRead } from "./economic-read.ts";
import { farOf, SectionBar, WhereWeEnd } from "./ending.tsx";
import { FinancesSection, ProjectMonths } from "./finances.tsx";
import { HoursPanel } from "./hours.tsx";
import { type Budgets, KalkylePanel } from "./kalkyle.tsx";
import { OfferPanel } from "./offer.tsx";
import { Pairing } from "./pairing.tsx";
import { PaymentPlanPanel } from "./payment-plan.tsx";
import type { Phasing } from "./phase.tsx";
import { PhaseChip, PhasePanel } from "./phase-panel.tsx";
import { ProjectBudgetPanel, type SignedOutside } from "./project-budget.tsx";
import { ProjectFittersPanel } from "./project-fitters.tsx";
import { type NextRate, ProjectPaymentPlanPanel, type ToPaymentPlans } from "./project-payment-plan.tsx";
import { ProjectStadePanel, type StadeWord, type ToStade } from "./project-stade.tsx";
import { ProjectSubcontractsPanel, type ToSubcontracts } from "./project-subcontracts.tsx";
import { PartsBar, ProjectsBeside, ProjectTiles } from "./project-tiles.tsx";
import { ResponsibleChips } from "./responsible-chips.tsx";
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
  quiet = false,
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
  /** On the project's Resultat tab: the figure and its bar; how it is worked out is on Alt. Why there is none is said. */
  quiet?: boolean;
}) {
  const over = figure.state === "known" && figure.amount.startsWith("-");
  return (
    <Panel
      className={cn(
        "stand flex flex-col px-5 pt-4 pb-5",
        wide && "wide col-span-full",
        third && !quiet && "@min-[1100px]/work:col-span-1 @max-[1100px]/work:col-span-full",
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
        {quiet && figure.state === "known" ? null : <p className="stand-note m-0">{sourceNote(t, figure, formula)}</p>}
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
        tone={bar === "spent" ? "cost" : bar === "invoiced" ? "invoiced" : bar === "contribution" ? "left" : undefined}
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
  part: asked = null,
  toPart,
  toProject,
  toCrew,
  editing,
  phasing,
  committing,
  closing,
  costTypes,
  budgets = null,
  toPaymentPlans = null,
  toStade = null,
  toSubcontracts = null,
  toHours = null,
  toNewChangeOrder = null,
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
  /** The part of the project its address names (lib/project-parts.ts), or null for its tiles, or all of it. */
  part?: Shown | null;
  toPart: (part: Shown | null) => void;
  /** Goes to another project, from the list beside this one. */
  toProject: (key: string) => void;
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
  /** The lines e-conomic's cost types are counted on (lib/cost-types.ts). */
  costTypes: CostTypes;
  /** The organization's records, for the project's budget (views/project-budget.tsx), and the way to Budgetter. */
  budgets?: Budgets | null;
  /** The way to Betalingsplaner, for the project's payment plan kept in Omnie (module 5); where `budgets` is. */
  toPaymentPlans?: ToPaymentPlans | null;
  /** The way to Stade, for the project's stade kept in Omnie (module 6); where `budgets` is. */
  toStade?: ToStade | null;
  /** The way to Underentreprenører (module 8), for the project's subcontractors; where `budgets` is. */
  toSubcontracts?: ToSubcontracts | null;
  /** The way to Timer (module 7), from the project's fitters; where `budgets` is and the person reads everyone's hours. */
  toHours?: (() => void) | null;
  /** A change order begun for the project; where the person may write one. */
  toNewChangeOrder?: ((project: string) => void) | null;
}) {
  const fixes = fixesOf(t, lang, row);
  const original = soldAs(row);
  const { db } = original;
  const dg = contributionRatio(db, original.revenue);
  // Who runs it and who sold it: null where the organization has no records to say it.
  const who = useResponsible(
    { orgId: budgets?.orgId ?? null, role: budgets?.role ?? null, off: !budgets || budgets.waiting },
    t.responsible.title,
  );
  const [asking, setAsking] = useState(false);
  // The project read in e-conomic, for Kalkyle, Fra e-conomic and the payment plan alike.
  const economic = useEconomicRead(row, data);
  const { read } = economic;
  // What the project's stade says of its invoicing, told by its panel further down: Hvor ender vi? leads with it.
  const [stadeSays, setStadeSays] = useState<StadeWord>(budgets && toStade ? "reading" : null);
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
  // Keyed by the pairing, so figures read for one e-conomic project (or a read still under way) never show under another
  // the project has been paired with since.
  const economicCosts = (toCosts?: () => void) => (
    <EconomicCosts
      toCosts={toCosts}
      planned={toCosts !== undefined && (plan !== null || Boolean(row.plan?.paymentPlan))}
      key={`${row.economic?.connectionId ?? ""}/${row.economic?.sourceProjectId ?? ""}`}
      t={t}
      lang={lang}
      row={row}
      data={data}
      economic={economic}
    />
  );
  // Opened, the page's heading takes the focus, so the keyboard starts on the page rather than nowhere (the
  // element that opened it is gone).
  const heading = useRef<HTMLHeadingElement>(null);
  const body = useRef<HTMLDivElement>(null);
  /** To the page's Datakilder, where a project without a Budgetark, or not paired with e-conomic, is put right. */
  const toSources = () => bringTo(body.current?.querySelector<HTMLElement>("#sources-title") ?? null, "start");
  // Without a Budgetark there is no cost budget, budget left or contribution to draw: said once, with the way to it, in
  // place of two panels of dashes (the audit of 2026-12-21, shell 5).
  const finances = row.plan?.finances ?? null;
  // A key figure that needs a word: e-conomic's card and its bookings disagree, or the budget was edited in Omnie.
  const odd =
    cardDiffers(row.costToDate, read?.total ?? null, t.project.bookedSays) !== null ||
    cardDiffers(row.invoiced, read?.netInvoiced ?? null, t.project.invoicesSay) !== null ||
    row.adjusted?.sheetCostBudget !== undefined ||
    otherProjectNotes(t, row).length > 0;
  const noSheet = row.costBudget.state === "missing" && row.costBudget.reason === "no-budgetark";
  // Budgeted in Omnie, and e-conomic doesn't have it yet: nothing spent or invoiced to hold against it.
  const unspent = row.budget !== undefined && row.economic === null;
  // Its tiles, one part of it, or all of it on one page, as the person left it (lib/look.ts).
  // Alt has its own address and is asked for of one project at a time; who chose it for every project before that was so has it
  // until they press Overblik.
  const [look, setLook] = useLook("project");
  const whole = asked === WHOLE || (asked === null && look === "list");
  const part = asked === WHOLE ? null : asked;
  // Resultat has them as three bars on one scale; Alt, and a project they can't be drawn for, as the boxes.
  const scale = whole ? null : oneScale(row.revenue, row.costBudget, row.costToDate, row.invoiced);
  // Where nothing moves the DB, Hvor ender vi? has drawn the same bars already.
  const told = scale !== null && !odd && farOf(row) !== null;
  // Who is responsible stands beside its name where there is room, and under it where there isn't: on a phone, whose first
  // screen is pictures, with who else is on it (Hold).
  // Alt says its status and phase beside the name too: there they take a laptop's width, and the name was cut for them.
  const whoAt = cn(whole ? "min-[1440px]:hidden" : "min-[1280px]:hidden", !whole && part !== "crew" && "max-[620px]:hidden");
  const tiles = asked === null && look === "tiles";
  // Kalkyle is as wide as its sheet: the other projects step aside for it.
  const beside = !whole && part !== "costs";
  const only = useMemo(() => (whole ? null : new Set<string>(part === null ? [] : SECTIONS_OF[part])), [whole, part]);
  const folds = useFolds(body, t.project.foldLook, only, (section) => {
    const to = section === null ? null : partOf(section);
    if (to) toPart(to);
    else toPart(WHOLE);
  });
  const shows = (section: string) => only === null || only.has(section);
  const [crew, setCrew] = useState<readonly string[] | null>(null);
  const [rate, setRate] = useState<NextRate | null>(null);
  const [plan, setPlan] = useState<readonly RateSize[] | null>(null);
  const [signed, setSigned] = useState<SignedOutside | null>(null);
  /** It has no payment plan, and one can be made. */
  const [planToMake, setPlanToMake] = useState(false);
  const tellPlan = useCallback((next: NextRate | null, parts: readonly RateSize[] | null, make: boolean) => {
    setRate(next);
    setPlan(parts);
    setPlanToMake(make);
  }, []);
  const colour = useMemo(() => projectColours(data.projects.map((p) => p.number)).get(row.number), [data.projects, row.number]);
  /** Two sections side by side, where both are open: a row beside an open section leaves a hole. */
  const pair = (...ids: readonly string[]) =>
    only === null && ids.every((id) => folds.open.has(id))
      ? PAIR
      : "grid grid-cols-[minmax(0,1fr)] gap-4 empty:hidden [&:not(:has(>:not([hidden])))]:hidden [&>*]:my-0!";
  // Opened from a scrolled list or another project, a project's page always starts at its top.
  // biome-ignore lint/correctness/useExhaustiveDependencies: again as another part of it is shown.
  useLayoutEffect(() => openAtTop(), [asked]);
  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
  }, []);
  return (
    // Asking, the question opens in a drawer over the page (views/ask.tsx), as from the list. Its bars draw in the first
    // time this project's page is opened in the session, not every time.
    <DrawScope value={`project ${row.key}`}>
      <Folding.Provider value={folds}>
        <section className={asking ? "view asking" : "view"}>
          <div className={cn(PAGE_BODY, !whole && "in-tiles")} ref={body}>
            <PageHead
              // To where the project was opened, from any part of it: its tiles are the first of its tabs.
              parent={{ label: parent, go: back }}
              title={row.name || row.number}
              headingRef={heading}
              beside={
                <>
                  {whole ? (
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
                  ) : (
                    <SheetApartNote t={t} lang={lang} row={row} go={() => toPart("costs")} />
                  )}
                  {who ? (
                    <ResponsibleChips
                      t={t}
                      who={who}
                      project={row.number}
                      className={whole ? "max-[1440px]:hidden" : "max-[1280px]:hidden"}
                    />
                  ) : null}
                </>
              }
              summary={
                !whole ? undefined : (
                  <span className="gives-way block truncate">
                    {t.columns.number} {row.number}
                    {row.economic ? null : ` · ${t.project.notPaired}`}
                  </span>
                )
              }
              actions={
                <>
                  {/* Agreed where the work is: begun here, not from a menu and a list of every project. */}
                  {toNewChangeOrder && !row.economic?.closed ? (
                    <QuietButton onClick={() => toNewChangeOrder(row.number)}>
                      <Icon name="plus" size={15} />
                      {t.project.newChangeOrder}
                    </QuietButton>
                  ) : null}
                  <FreshButton t={t} lang={lang} tight also={read ? economic.fetchNow : undefined} />
                  {capabilities.ai ? (
                    <QuietButton ref={askButton} onClick={() => setAsking((a) => !a)} aria-expanded={asking}>
                      <Icon name="ask" size={15} />
                      {t.ai.ask}
                    </QuietButton>
                  ) : null}
                  {whole ? (
                    <QuietButton className="folds-all" onClick={() => folds.set(allOpen(folds.open) ? new Set() : new Set(OPENABLE))}>
                      {allOpen(folds.open) ? t.project.foldAll : t.project.openAll}
                    </QuietButton>
                  ) : null}
                </>
              }
            />

            {/* Its room while it is read, so the page doesn't move as it comes. */}
            {who === undefined ? (
              <div aria-hidden="true" className={cn("mb-3 h-7 pointer-coarse:h-[44px]", whoAt)} />
            ) : who === null ? null : (
              <ResponsibleChips t={t} who={who} project={row.number} className={cn("mb-3", whoAt)} />
            )}
            <PartsBar
              t={t}
              part={whole ? WHOLE : part}
              go={(to) => {
                if (to === null) setLook("tiles");
                toPart(to);
              }}
            />
            <div className={whole ? undefined : cn("grid gap-6", beside && "min-[1280px]:grid-cols-[250px_minmax(0,1fr)]")}>
              {!beside ? null : (
                <div className="beside-at sticky top-[calc(var(--bar)+8px)] max-h-[calc(100dvh-var(--bar)-24px)] self-start overflow-y-auto [scrollbar-width:none] max-[1280px]:hidden">
                  <ProjectsBeside
                    t={t}
                    lang={lang}
                    projects={data.projects}
                    current={row.key}
                    open={toProject}
                    orgId={budgets?.orgId ?? null}
                  />
                </div>
              )}
              <div className="@container/work min-w-0">
                {whole ? <SectionBar t={t} page={body} /> : null}
                {tiles ? (
                  <ProjectTiles
                    t={t}
                    lang={lang}
                    row={row}
                    colour={colour}
                    crew={crew}
                    stade={stadeSays}
                    rate={rate}
                    plan={plan}
                    signed={signed}
                    fixes={row.plan ? fixes.length + row.plan.moreProblems : 0}
                    today={localToday()}
                    go={toPart}
                    makePlan={planToMake && toPaymentPlans ? () => toPaymentPlans({ kind: "make", project: row.number }) : null}
                    makeStade={toStade && budgets && mayWrite(budgets.role, STADE_KIND) ? () => toStade(row.number) : null}
                    toPlan={toPaymentPlans ? (id) => toPaymentPlans({ kind: "plan", id }) : null}
                    budgets={budgets}
                  />
                ) : null}
                {/* Every section stays on the page, unseen where it isn't asked for: it reads what it reads, and tells the tiles. */}
                <div hidden={tiles} className={cn("sections", part !== null && "of-part", whole && "of-all")}>
                  {shows("to-fix") && row.plan && fixes.length + row.plan.moreProblems > 0 ? (
                    <FixPanel
                      heading={
                        <h2 id="to-fix" className={FIX_HEADING}>
                          {t.project.toFix}
                        </h2>
                      }
                      labelledBy="to-fix"
                      fixes={fixes}
                      more={row.plan.moreProblems > 0 ? moreText(t, fixes.length, row.plan.moreProblems) : null}
                      file={`${t.project.file}: `}
                      fileName={row.plan.file}
                      reread={{ label: t.app.refresh, reading: t.app.reading, busy: loading, run: () => void reload() }}
                    />
                  ) : null}

                  {/* The answer first: where it ends, and why; then the figures it stands on. */}
                  <div hidden={!shows("ending-title")}>
                    <WhereWeEnd t={t} lang={lang} row={row} stade={stadeSays} quiet={!whole} />
                  </div>

                  {/* Its Kalkyle, as the Budgetark sets it out, is a part of its own; on Alt, the lines over budget, and every line
                      once asked for, with Kalkyle folded under them. */}
                  {whole ? (
                    <FinancesSection t={t} lang={lang} row={row} editing={editing.from("finances")} economicInvoiced={invoicedInEconomic} />
                  ) : null}
                  <div hidden={!whole && !shows(COST_LINES)} style={whole ? undefined : tint(colour)}>
                    <KalkylePanel
                      key={row.key}
                      t={t}
                      lang={lang}
                      row={row}
                      editing={whole ? editing.from("kalkyle") : editing}
                      economic={economic}
                      budgets={budgets}
                      costTypes={costTypes}
                      looked={part === "costs"}
                      main={!whole}
                      toSources={toSources}
                      // On Alt the sheet and the export are the page's own, over the cost table.
                      actions={(k) =>
                        whole ? null : (
                          <>
                            {row.plan ? <OpenSheets t={t} lang={lang} file={row.plan.file} label={t.kalkyle.openSheet} /> : null}
                            {finances || k ? (
                              <ExportButton
                                t={t}
                                lang={lang}
                                words={() => [t.export.finances, row.number, row.name]}
                                report={() => {
                                  const more = finances
                                    ? financesReport(t, lang, row, finances, currentMonth(new Date()), invoicedInEconomic)
                                    : { heading: [`${row.number} ${row.name}`.trim()], tables: [] };
                                  return k ? { ...more, tables: [kalkyleTable(t, k, !row.plan), ...more.tables] } : more;
                                }}
                              />
                            ) : null}
                          </>
                        )
                      }
                    />
                  </div>

                  {/* The rest, each under its heading with its one figure, in the order the section bar names them: the money, then who
            is on the job, then where it all comes from. */}
                  <ProjectMonths t={t} lang={lang} row={row} />

                  {/* Since the last monthly close: its forecast then and now, and what the change came from. */}
                  <SinceClose t={t} lang={lang} row={row} data={data} closing={closing} />

                  {told ? null : (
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
                        {/* On the Resultat tab the bars under it have the same four, so it is there only where one needs a word. */}
                        {!whole && !odd ? null : (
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
                              notes={[
                                sourceNote(t, row.costToDate),
                                cardDiffers(row.costToDate, read?.total ?? null, t.project.bookedSays),
                              ].filter((n) => n !== null)}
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
                        )}

                        {scale ? (
                          <OneScale t={t} lang={lang} s={scale} sheet={twoSources(row)} />
                        ) : (
                          <div
                            className={cn(
                              "stands mb-4 grid gap-y-4",
                              whole
                                ? "grid-cols-2 gap-x-14 @min-[1100px]/work:grid-cols-3 @max-[820px]/work:grid-cols-1"
                                : "grid-cols-3 gap-x-4 @max-[640px]/work:grid-cols-1",
                            )}
                          >
                            {noSheet || unspent ? null : (
                              <Stand
                                // e-conomic's cost beside the sheet's months over it: said, or the two totals contradict each other.
                                quiet={!whole && !(row.costToDate.state === "known" && row.costToDate.source === "economic")}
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
                                quiet={!whole}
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
                                quiet={!whole}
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
                        )}
                      </div>
                    </Panel>
                  )}

                  {/* The short sections go two by two where the page is wide (PAIR):
            the budget kept in Omnie (module 3), where there is a store of records, beside what waits for a signature. */}
                  <div className={pair("project-budget-title", "to-sign")}>
                    {budgets ? (
                      <ProjectBudgetPanel
                        t={t}
                        lang={lang}
                        project={row.number}
                        revenue={row.revenue}
                        costBudget={row.costBudget}
                        sheet={(row.plan ?? row.doneWith)?.file ?? null}
                        done={row.doneWith !== undefined}
                        quiet={!whole}
                        onSigned={setSigned}
                        {...budgets}
                      />
                    ) : null}
                    <ToSign t={t} lang={lang} plan={row.plan} />
                  </div>

                  {whole ? economicCosts() : null}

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
                          ? (actions, beside) => (
                              <PaymentPlanPanel
                                t={t}
                                lang={lang}
                                row={row}
                                economic={invoicedInEconomic}
                                actions={actions}
                                quiet={!whole}
                                beside={beside ?? null}
                              />
                            )
                          : null
                      }
                      onNext={tellPlan}
                      quiet={!whole}
                    />
                  ) : (
                    <PaymentPlanPanel t={t} lang={lang} row={row} economic={invoicedInEconomic} quiet={!whole} />
                  )}
                  {/* On the Betaling tab, after the plan it is read beside: until it is asked for, it is only the asking. */}
                  {whole ? null : economicCosts(() => toPart("costs"))}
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
                      quiet={!whole}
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
                      quiet={!whole}
                    />
                  ) : null}
                  {/* Its contract, drawings and photos, where the organization's records are and documents are switched on. */}
                  {budgets ? (
                    <ProjectDocumentsPanel
                      t={t}
                      lang={lang}
                      project={row.number}
                      colour={colour}
                      orgId={budgets.orgId}
                      waiting={budgets.waiting}
                      role={budgets.role}
                      looked={part === "sources" || (whole && folds.open.has("documents-title"))}
                    />
                  ) : null}
                  {/* The offer the project was sold on, and its calculation (views/offer.tsx): too long to pair, so above the hours,
            which pair with what is ordered. */}
                  {whole ? <OfferPanel t={t} lang={lang} row={row} /> : null}

                  <div className={pair("hours-title", "commitments-title")}>
                    <HoursPanel t={t} lang={lang} row={row} quiet={!whole} />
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
                    {capabilities.editing ? <PhasePanel t={t} lang={lang} row={row} phasing={phasing} quiet={!whole} /> : null}
                    <ProjectCrew
                      t={t}
                      lang={lang}
                      project={row.number}
                      projectKey={row.key}
                      projects={data.projects}
                      open={toCrew}
                      of={budgets ?? { orgId: null, waiting: false, role: null }}
                      onNames={setCrew}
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
                        quiet={!whole}
                      />
                    ) : null}
                    <Panel className="sources" aria-labelledby="sources-title">
                      <PanelHead id="sources-title" title={t.project.sources} says={row.plan?.file} />
                      <div className="cards mt-3 px-5 pb-5 grid grid-cols-[repeat(auto-fill,minmax(min(320px,100%),1fr))] gap-4">
                        <Panel as="article" className="grid content-start gap-1.5 px-5 py-4">
                          <h3 className="m-0 font-semibold text-body text-ink">{t.project.budgetark}</h3>
                          {row.plan ? (
                            <>
                              <p className="m-0 text-ink-2">
                                {t.project.file}: <span className="text-ink">{row.plan.file}</span>
                              </p>
                              <div className="mt-1.5">
                                <OpenSheets t={t} lang={lang} file={row.plan.file} label={t.sheet.openWorkbook} />
                              </div>
                            </>
                          ) : (
                            <p className="m-0 text-ink-3">
                              {row.doneWith
                                ? fill(t.budgets.project.counts.done, { file: row.doneWith.file })
                                : row.budget
                                  ? t.project.ownBudget
                                  : t.project.noBudgetark}
                            </p>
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
                                {!row.plan && !row.doneWith
                                  ? t.project.economicOnly
                                  : row.economic.byNumber
                                    ? t.project.pairedByNumber
                                    : t.project.pairedByHand}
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
                  {/* On Filer the files are first, and the offer read from them after. */}
                  {whole ? null : <OfferPanel t={t} lang={lang} row={row} />}
                </div>
              </div>
            </div>
          </div>
          {asking ? (
            <AskPanel
              t={t}
              lang={lang}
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
