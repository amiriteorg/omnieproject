import { type Dec, type PaymentMilestone, parseDecimal, paymentPlanFigures } from "@omnie/finance";
import { type DesktopUi, fill, type Lang } from "@omnie/localization";
import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { EmptyForRole, EmptyPlace } from "../components/empty-place.tsx";
import { GridComing } from "../components/grid-coming.tsx";
import { LookPicker } from "../components/look-button.tsx";
import { Answer, LINK, PAGE_BODY, PageHead, TD, TH } from "../components/page.tsx";
import { KpiStrip, Panel, PanelHead, Reading } from "../components/panel.tsx";
import { Button } from "../components/ui/button.tsx";
import { ExportButton, Meter } from "../components.tsx";
import { Icon } from "../icons.tsx";
import { newId } from "../lib/calculation.ts";
import { withSoldJobs } from "../lib/job-names.ts";
import { useLook } from "../lib/look.ts";
import {
  cardInvoiced,
  contractSum,
  economicDifference,
  newPlan,
  nextMilestone,
  nextParts,
  nextText,
  offContract,
  onSheetAlone,
  overdueOn,
  PAYMENT_PLAN_KIND,
  type PlanProject,
  type PlansRead,
  readPaymentPlans,
  type SoldCalculation,
  setMilestone,
  sheetRevenue,
  tidyPlan,
  waitingForPlan,
} from "../lib/payment-plan-record.ts";
import { localToday, phaseName } from "../lib/phases.ts";
import { overdueSum, plansSay } from "../lib/plans-say.ts";
import { useRecordHistory } from "../lib/record-history.ts";
import { mayWrite, type Records, recordsHere } from "../lib/records.ts";
import { useRecordsNews } from "../lib/records-news.ts";
import { cn } from "../lib/utils.ts";
import { Owed } from "./owed.tsx";
import { keptPlanDrafts, type OpenedPlan, PaymentPlanEditor, planDraftKey } from "./payment-plan-editor.tsx";
import { PaymentPlansTiles } from "./payment-plans-tiles.tsx";
import { PlanRates } from "./plan-rates.tsx";
import { amount, failureText, Key, money } from "./record-words.tsx";
import { retryable } from "./retryable.ts";

/** The grid, loaded when it is shown: a phone never asks for it. */
const PaymentPlansGrid = retryable(() => import("./payment-plans-grid.tsx").then((m) => ({ default: m.PaymentPlansGrid })));

// Betalingsplaner (module 5): each project's payment plan, what its contract is, what is planned, invoiced and left to
// invoice, and the next instalment; the projects sold without a plan, each made into one in a press; and a plan for a
// project sold outside Omnie, on a sum stated. Kept in the organization's store on the portal (ADR-0010), or the demo's in
// the page's memory; the desktop app has none yet and doesn't offer the place. The invoices themselves are e-conomic's
// (ADR-0002). What a role may do is the portal's to decide; the page offers only what it can.

// What is planned and invoiced, from where the work area has room for them; narrower, what is left says enough.
const WIDE_COLUMN = "hidden @min-[900px]/work:table-cell";

/** An amount the list worked out, as a figure for a bar. */
const known = (d: Dec) => ({ state: "known", amount: d.toFixed(2), source: "calculated" }) as const;
/** The contract, on a phone left to the opened plan: what is to invoice and when says more there (the audit of
 * 2026-12-20, M10: the money columns left Næste rate one letter wide). */
const NOT_ON_A_PHONE = "@max-[520px]/work:hidden";
/** On a phone only: Næste rate under the project's name, where its own column was 87px wide. */
const ON_A_PHONE = "hidden @max-[520px]/work:block";

/** Næste rate: when, or the plan's state, first, in its colour and with its icon; then the instalment's name, quieter. */
function NextRate({ t, lang, next, today }: { t: DesktopUi; lang: Lang; next: PaymentMilestone | null; today: string }) {
  const { when, name } = nextParts(t, lang, next, today);
  const late = overdueOn(next, today);
  return (
    <>
      {when === null ? null : (
        <span className={cn("flex items-center gap-1.5", next === null ? "text-good" : late ? "text-bad" : "text-ink-2")}>
          {next === null ? <Icon name="check" size={15} /> : null}
          {late ? <Icon name="attention" size={15} /> : null}
          {when}
        </span>
      )}
      {name === null ? null : <span className={cn("block", when === null ? "text-ink-2" : "mt-0.5 text-note text-ink-3")}>{name}</span>}
    </>
  );
}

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
  /** Its instalments, for Rater. */
  readonly milestones: readonly PaymentMilestone[];
  readonly unsaved: boolean;
  /** What e-conomic says the project has invoiced, where it isn't what the rows with an invoice say; else null. */
  readonly economic: string | null;
  /** The contract's rows don't add up to its sum (the editor's flaw): what they are short of it, or beyond; else null. */
  readonly offContract: Dec | null;
  /** Its sum is stated: Aftalt i alt, the contract with its tillæg (the owner's decision 16 of 2026-12-21). */
  readonly stated: boolean;
}

export function PaymentPlansView({
  t,
  lang,
  orgId,
  role,
  projects: listed,
  connections = [],
  readAt = null,
  toPayment,
  waiting = false,
}: {
  t: DesktopUi;
  lang: Lang;
  /** The organization the page shows (the portal session's), whose records these are; null in the demo. */
  orgId: string | null;
  role: string | null;
  /** The projects, with what e-conomic says each has invoiced where the list read it. */
  projects: readonly PlanProject[];
  /** The e-conomic connections, and whether each gives a project's invoices one by one. */
  connections?: readonly { readonly id: string; readonly canReadInvoices?: boolean }[];
  /** When the list of projects was read. */
  readAt?: string | null;
  /** Opens a project, by its number, on its payments. */
  toPayment: (project: string) => void;
  /** Who is signed in isn't known yet: the records are asked for once it is. */
  waiting?: boolean;
}) {
  const p = t.paymentPlans;
  const [look, setLook] = useLook("payment-plans", true);
  const [records, setRecords] = useState<Records | null | undefined>(undefined);
  const [list, setList] = useState<List>({ state: "loading" });
  const [opened, setOpenedNow] = useState<{ readonly at: OpenedPlan; readonly n: number } | null>(() =>
    lastOpened ? { at: lastOpened, n: 0 } : null,
  );
  const setOpened = (next: { readonly at: OpenedPlan; readonly n: number } | null) => {
    lastOpened = next?.at ?? null;
    setOpenedNow(next);
  };

  const projects: readonly PlanProject[] = useMemo(
    () =>
      list.state === "ready"
        ? withSoldJobs(
            listed,
            list.sold.map((s) => s.head),
          )
        : listed,
    [listed, list],
  );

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
  useRecordsNews(() => read(true));

  const open = (at: OpenedPlan) => setOpened({ at, n: (opened?.n ?? 0) + 1 });
  // Back in the browser closes an open one too, to the list (lib/record-history.ts).
  const close = useRecordHistory(opened !== null, () => {
    setOpened(null);
    void read(true);
  });
  const writes = mayWrite(role, PAYMENT_PLAN_KIND);
  const ready = list.state === "ready" ? list : null;
  const phaseNamed = (phase: Parameters<typeof phaseName>[1]) => phaseName(lang, phase);
  /** A plan made from a sold calculation, or without one from the project's Budgetark's approved revenue where it is
   * known: the one already begun for its project, in this page's memory, where there is one. */
  const make = (from: SoldCalculation | null, project: string | null) => {
    const begun = [...keptPlanDrafts().values()].find((d) => d.opened.kind === "new" && d.working.project === project && project !== null);
    if (begun) return open(begun.opened);
    const sheet = from ? null : sheetRevenue(projects.find((x) => x.number === project));
    open({
      kind: "new",
      key: newId(),
      working: { plan: newPlan(from, phaseNamed, sheet), project },
      ...(sheet ? { started: "budgetark" as const } : {}),
    });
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

  /** Keeps an instalment's new date, carried in Rater: the plan's next version. What went wrong, or null. */
  const moveDue = async (key: string, id: string, due: string): Promise<string | null> => {
    const k = ready?.kept.find((x) => x.head.id === key);
    if (!records || !k) return null;
    const got = await records.save(PAYMENT_PLAN_KIND, k.head.id, k.head.version, {
      title: k.head.title,
      project: k.head.project,
      body: tidyPlan(setMilestone(k.plan, id, { due })),
      note: null,
    });
    await read(true);
    return got.ok ? null : failureText(t, got.failure, PAYMENT_PLAN_KIND);
  };

  // The day an instalment is overdue against: read on each render, so a page left open over midnight moves on.
  const today = localToday();
  const rows = useMemo<Row[]>(() => {
    const unsaved = keptPlanDrafts();
    /** e-conomic's invoiced for the project, where it isn't the plan's. */
    const economicOf = (project: string | null, plan: Parameters<typeof economicDifference>[0], invoiced: Dec) => {
      const card = cardInvoiced(projects.find((x) => x.number === project));
      return economicDifference(plan, invoiced, card) === null ? null : card;
    };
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
        next: nextMilestone(k.plan, today),
        milestones: k.plan.milestones,
        unsaved: draft !== undefined,
        economic: economicOf(k.head.project, k.plan, k.figures.invoiced),
        offContract: offContract(k.plan, ready?.sold ?? []),
        stated: k.plan.contract.kind === "stated",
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
          next: nextMilestone(d.working.plan, today),
          milestones: d.working.plan.milestones,
          unsaved: true,
          economic: economicOf(d.working.project, d.working.plan, f.invoiced),
          offContract: offContract(d.working.plan, ready?.sold ?? []),
          stated: d.working.plan.contract.kind === "stated",
        };
      });
    const byProject = (a: Row, b: Row) => (a.project ?? "").localeCompare(b.project ?? "", "da", { numeric: true });
    return [...fresh, ...kept.sort(byProject)];
    // The drafts are read again each time the list is: after the editor closes, it is read quietly.
  }, [ready, projects, today]);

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
          connections={connections}
          opened={opened.at}
          kept={ready?.kept ?? []}
          sold={ready?.sold ?? []}
          changeOrders={ready?.changeOrders ?? []}
          openOther={(id) => open({ kind: "stored", id })}
          close={close}
          changed={(id) => {
            // Saved, a new one is itself from now on: coming back opens it, not a copy not saved yet (the QC of 2026-12-21).
            lastOpened = { kind: "stored", id };
            void read(true);
          }}
        />
      </div>
    );
  }

  // Tiles first, once there is a plan to draw.
  const tiles = look === "tiles" && rows.length > 0;
  const grid = look === "grid" && rows.length > 0;
  const numbers = projects.map((x) => x.number);
  const nameOf = (project: string | null) => projects.find((x) => x.number === project)?.name || project || p.editor.headingNew;
  const waitingRows = ready ? waitingForPlan(ready.sold, ready.kept) : [];
  // And the projects running on their Budgetark alone, with something left to invoice: a plan of theirs begins with the sheet's
  // approved revenue. Unsaid, they looked as if they had none to make.
  const planned = new Set([...rows.map((r) => r.project), ...waitingRows.map((s) => s.head.project)]);
  const sheetRows = ready ? onSheetAlone(projects, planned) : [];
  // The totals in the organization's currency (the most plans'); plans in another are said, not added.
  const currencies = new Map<string, number>();
  for (const r of rows) currencies.set(r.currency, (currencies.get(r.currency) ?? 0) + 1);
  const main = [...currencies].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "DKK";
  const counted = rows.filter((r) => r.currency === main);
  const others = rows.length - counted.length;
  const total = (pick: (r: Row) => Dec) => counted.reduce<Dec | null>((a, r) => (a === null ? pick(r) : a.plus(pick(r))), null);
  const differ = rows.filter((r) => r.economic !== null).length;
  const late = rows.filter((r) => overdueOn(r.next, today)).length;
  const off = rows.filter((r) => r.offContract !== null).length;
  const left = total((r) => r.toInvoice);
  const says =
    left === null
      ? null
      : plansSay(
          t,
          lang,
          left,
          total((r) => overdueSum(r.milestones, today)) ?? left,
          main,
          waitingRows.length + sheetRows.length > 0 ? counted.length : null,
        );
  const summary =
    records !== null && (rows.length > 0 || waitingRows.length > 0)
      ? [
          ...(rows.length > 0 ? [rows.length === 1 ? p.countOne : fill(p.count, { count: rows.length })] : []),
          ...(late > 0 ? [late === 1 ? p.lateCountOne : fill(p.lateCount, { count: late })] : []),
          ...(off > 0 ? [off === 1 ? p.offContractCountOne : fill(p.offContractCount, { count: off })] : []),
          ...(differ > 0 ? [differ === 1 ? p.economic.countOne : fill(p.economic.count, { count: differ })] : []),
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

  const owed = <Owed t={t} lang={lang} projects={projects} connections={connections} readAt={readAt} today={today} toPayment={toPayment} />;

  // When each instalment falls, invoiced, to come or overdue, and each month's added up (the second design review of
  // 2026-12-21: the page had no picture of them).
  const rates = (
    <PlanRates
      t={t}
      lang={lang}
      plans={rows.map((r) => ({
        key: r.key,
        number: r.project,
        name: r.project === null ? p.editor.headingNew : (projects.find((x) => x.number === r.project)?.name ?? ""),
        currency: r.currency,
        milestones: r.milestones,
        // One being edited is moved where it is edited; one not saved yet has nothing to move.
        movable: writes && !r.unsaved,
      }))}
      move={moveDue}
      today={today}
      currency={main}
      open={(key) => {
        const row = rows.find((r) => r.key === key);
        if (row) open(row.opened);
      }}
    />
  );

  return (
    <div className={PAGE_BODY}>
      <PageHead
        title={t.app.paymentPlans}
        summary={tiles || grid ? null : (summary ?? (records === null || rows.length === 0 ? null : p.note))}
        actions={
          records === null ? null : (
            <>
              {rows.length > 0 ? (
                <ExportButton
                  below
                  t={t}
                  lang={lang}
                  words={() => [t.export.paymentPlans]}
                  report={async () => {
                    // The export's code loads when it is asked for, not with the page.
                    const { paymentPlansReport } = await import("../lib/export.ts");
                    const { leftIn, saidLeft } = await import("../lib/grid-left.ts");
                    return saidLeft(
                      t,
                      "payment-plans",
                      paymentPlansReport(
                        t,
                        leftIn("payment-plans", rows, (r) => r.key).map((r) => ({
                          number: r.project,
                          name: projects.find((x) => x.number === r.project)?.name ?? "",
                          currency: r.currency,
                          contract: r.contract === null ? null : r.contract.toDecimalPlaces(2).toFixed(),
                          planned: r.planned.toFixed(),
                          invoiced: r.invoiced.toFixed(),
                          toInvoice: r.toInvoice.toFixed(),
                          next: nextText(t, lang, r.next, today),
                        })),
                      ),
                    );
                  }}
                />
              ) : null}
              {rows.length > 0 ? <LookPicker t={t} look={look} set={setLook} /> : null}
              {writes ? (
                <Button type="button" size="sm" onClick={() => make(null, null)}>
                  <Icon name="plus" />
                  {p.add}
                </Button>
              ) : null}
            </>
          )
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
            <>
              <Panel>
                {writes ? (
                  <EmptyPlace icon="paymentPlan" says={p.noneWrite} />
                ) : (
                  <EmptyForRole t={t} icon="paymentPlan" says={p.none} who="run" />
                )}
              </Panel>
              {owed}
            </>
          ) : (
            <>
              {/* The answer first (DESIGN.md): what is left to invoice, and how much of it is overdue. */}
              {says === null ? null : <Answer className={cn("plans-say", tiles && "sr-only")}>{says}</Answer>}
              {tiles ? (
                <PaymentPlansTiles
                  t={t}
                  lang={lang}
                  plans={rows.map((r) => ({
                    ...r,
                    name: nameOf(r.project),
                    look: r.unsaved ? p.notSaved : r.offContract !== null || r.economic !== null ? t.stade.lookOne : null,
                    open: () => open(r.opened),
                  }))}
                  without={
                    writes
                      ? [
                          ...waitingRows.map((s) => ({
                            key: s.head.id,
                            name: nameOf(s.head.project),
                            title: s.head.title,
                            make: () => make(s, s.head.project),
                          })),
                          ...sheetRows.map((x) => ({
                            key: x.number,
                            name: nameOf(x.number),
                            title: nameOf(x.number),
                            make: () => make(null, x.number),
                          })),
                        ]
                      : []
                  }
                  numbers={numbers}
                  currency={main}
                  today={today}
                >
                  {owed}
                  {rates}
                </PaymentPlansTiles>
              ) : grid ? (
                <Suspense fallback={<GridComing />}>
                  <PaymentPlansGrid
                    t={t}
                    lang={lang}
                    plans={rows.map((r) => ({
                      ...r,
                      name: nameOf(r.project),
                      look: r.unsaved
                        ? p.notSaved
                        : r.offContract !== null
                          ? fill(
                              r.offContract.gt(0)
                                ? r.stated
                                  ? p.offAgreedShort
                                  : p.offContractShort
                                : r.stated
                                  ? p.offAgreedBeyond
                                  : p.offContractBeyond,
                              { amount: amount(lang, r.offContract.abs()) },
                            )
                          : r.economic !== null
                            ? fill(p.economic.differs, { amount: amount(lang, parseDecimal(r.economic)) })
                            : null,
                      movable: writes && !r.unsaved,
                      open: () => open(r.opened),
                    }))}
                    numbers={numbers}
                    today={today}
                    move={moveDue}
                  />
                  {owed}
                  {rates}
                </Suspense>
              ) : (
                <>
                  {owed}
                  {rates}
                </>
              )}
              {tiles || grid ? null : (
                <>
                  <KpiStrip label={p.figures} className="mb-0 grid-cols-3 @max-[900px]/work:grid-cols-3 @max-[560px]/work:grid-cols-1">
                    {(
                      [
                        [p.planned, total((r) => r.planned)],
                        [p.invoiced, total((r) => r.invoiced)],
                        [p.toInvoice, left],
                      ] as const
                    ).map(([name, value]) => (
                      <Key
                        key={name}
                        label={name}
                        value={value ? money(lang, value) : null}
                        // Said once, on the first: it is true of all three.
                        note={
                          name !== p.planned
                            ? null
                            : others === 0
                              ? p.exclVat
                              : `${p.exclVat} · ${others === 1 ? p.otherCurrencyOne : fill(p.otherCurrency, { count: others })}`
                        }
                      />
                    ))}
                  </KpiStrip>
                  <Panel as="div" className="overflow-clip">
                    <table className="payment-plans-table w-full table-fixed border-collapse text-body">
                      <caption className="sr-only">{p.caption}</caption>
                      <thead>
                        <tr>
                          <th scope="col" className={cn(TH, "w-[24%] pl-4 @max-[520px]/work:w-auto")}>
                            {p.columns.project}
                          </th>
                          <th scope="col" className={cn(TH, "w-[124px] text-right", NOT_ON_A_PHONE)}>
                            {p.columns.contract}
                          </th>
                          <th scope="col" className={cn(TH, "w-[124px] text-right", WIDE_COLUMN)}>
                            {p.columns.planned}
                          </th>
                          <th scope="col" className={cn(TH, "w-[124px] text-right", WIDE_COLUMN)}>
                            {p.columns.invoiced}
                          </th>
                          {/* On a phone 100px: "1.051.900" needs 76, and the room is Næste rate's, under the project's name. */}
                          <th scope="col" className={cn(TH, "w-[124px] text-right @max-[520px]/work:w-[100px]")}>
                            {p.columns.toInvoice}
                          </th>
                          <th scope="col" className={cn(TH, NOT_ON_A_PHONE)}>
                            {p.columns.next}
                          </th>
                        </tr>
                      </thead>
                      <tbody className="[&>tr+tr>*]:border-border [&>tr+tr>*]:border-t">
                        {rows.map((row) => (
                          // The whole row opens the plan; the project stays the button the keyboard and a screen reader use.
                          <tr key={row.key} onClick={() => open(row.opened)} className="cursor-pointer hover:bg-hover">
                            <th scope="row" className={cn(TD, "pl-4 text-left font-normal")}>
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
                              {row.unsaved ? <span className="block text-note text-ink-3">{p.notSaved}</span> : null}
                              <span className={cn("plan-next-phone mt-1.5 text-note", ON_A_PHONE)}>
                                <NextRate t={t} lang={lang} next={row.next} today={today} />
                              </span>
                            </th>
                            <td
                              className={cn(
                                TD,
                                "text-right tabular-nums",
                                NOT_ON_A_PHONE,
                                row.contract === null ? "text-ink-3" : undefined,
                              )}
                            >
                              {row.contract === null ? p.unknown : amount(lang, row.contract)}
                            </td>
                            <td className={cn(TD, "text-right tabular-nums", WIDE_COLUMN)}>
                              {amount(lang, row.planned)}
                              {row.offContract === null ? null : (
                                <span className="plan-off-contract flex items-center justify-end gap-1 text-note text-warn">
                                  <Icon name="attention" size={13} />
                                  {fill(
                                    row.offContract.gt(0)
                                      ? row.stated
                                        ? p.offAgreedShort
                                        : p.offContractShort
                                      : row.stated
                                        ? p.offAgreedBeyond
                                        : p.offContractBeyond,
                                    {
                                      amount: amount(lang, row.offContract.abs()),
                                    },
                                  )}
                                </span>
                              )}
                            </td>
                            <td className={cn(TD, "plan-invoiced text-right tabular-nums", WIDE_COLUMN)}>
                              {amount(lang, row.invoiced)}
                              {/* How far the plan is invoiced, drawn: invoiced of planned, in invoicing's colour as in Ind og
                              ud, and its percent (the review of 2026-12-21: the one money place with no picture). */}
                              <span className="mt-1.5 block">
                                <Meter lang={lang} part={known(row.invoiced)} whole={known(row.planned)} tone="invoiced" />
                              </span>
                              {row.economic === null ? null : (
                                // Marked by its icon too, as Planlagt's is: amber alone said nothing to some (the audit of 2026-12-21).
                                <span className="payment-plan-economic flex items-center justify-end gap-1 text-note text-warn">
                                  <Icon name="attention" size={13} />
                                  {fill(p.economic.differs, { amount: amount(lang, parseDecimal(row.economic)) })}
                                </span>
                              )}
                            </td>
                            <td className={cn(TD, "text-right tabular-nums")}>{amount(lang, row.toInvoice)}</td>
                            <td className={cn(TD, "plan-next", NOT_ON_A_PHONE)}>
                              <NextRate t={t} lang={lang} next={row.next} today={today} />
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </Panel>
                </>
              )}
            </>
          )}
          {waitingRows.length + (writes ? sheetRows.length : 0) > 0 && !tiles ? (
            <Panel aria-labelledby="payment-plans-waiting" className="payment-plans-waiting">
              <PanelHead id="payment-plans-waiting" title={p.waiting.title} info={p.waiting.note} />
              <ul className="m-0 mt-3 grid list-none gap-0 p-0">
                {waitingRows.map((s) => (
                  <li key={s.head.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 border-border border-t px-5 py-3">
                    <span className="min-w-0 flex-1">
                      <span className="block font-medium">{label(s.head.project)}</span>
                      <span className="block text-note text-ink-3">
                        {s.head.title} · {s.price === null ? p.waiting.noPrice : fill(p.waiting.price, { amount: amount(lang, s.price) })}
                      </span>
                    </span>
                    {writes ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="row"
                        aria-label={fill(p.waiting.makeLabel, { title: s.head.title })}
                        onClick={() => make(s, s.head.project)}
                      >
                        <Icon name="plus" />
                        {p.waiting.make}
                      </Button>
                    ) : null}
                  </li>
                ))}
                {/* And those on their Budgetark alone, as the tiles have them. */}
                {(writes ? sheetRows : []).map((x) => {
                  const sum = sheetRevenue(x);
                  return (
                    <li key={x.number} className="flex flex-wrap items-center gap-x-4 gap-y-2 border-border border-t px-5 py-3">
                      <span className="min-w-0 flex-1">
                        <span className="block font-medium">{label(x.number)}</span>
                        {sum === null ? null : (
                          <span className="block text-note text-ink-3">
                            {t.source.budgetark} · {fill(p.waiting.price, { amount: amount(lang, sum) })}
                          </span>
                        )}
                      </span>
                      <Button
                        type="button"
                        size="sm"
                        variant="row"
                        aria-label={fill(p.waiting.makeLabel, { title: nameOf(x.number) })}
                        onClick={() => make(null, x.number)}
                      >
                        <Icon name="plus" />
                        {p.waiting.make}
                      </Button>
                    </li>
                  );
                })}
              </ul>
            </Panel>
          ) : null}
        </div>
      )}
    </div>
  );
}
