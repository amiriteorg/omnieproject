import { type BudgetLine, type Dec, type OfferText, parseDecimal, type QuoteStage } from "@omnie/finance";
import { type DesktopUi, fill, formatAmount, formatDateTime, type Lang } from "@omnie/localization";
import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { Asked } from "../components/asked.tsx";
import { DoneBar } from "../components/done-bar.tsx";
import { EmptyForRole, EmptyPlace } from "../components/empty-place.tsx";
import { DropHint, useFileDrop } from "../components/file-pick.tsx";
import { FindBar } from "../components/find-bar.tsx";
import { GridComing } from "../components/grid-coming.tsx";
import { LookPicker } from "../components/look-button.tsx";
import { ANSWER_ROW, Answer, EMPTY, LINK, PAGE_BODY, PageHead, ROW_LINK, TD, TH } from "../components/page.tsx";
import { Panel, Reading } from "../components/panel.tsx";
import { PICK_AT, PICK_CELL, PickBar, PickBox, pickCell, pickedRow } from "../components/pick.tsx";
import { Short } from "../components/short.tsx";
import { OUTLINE, type StageOf, Stages } from "../components/stages.tsx";
import { Button } from "../components/ui/button.tsx";
import { useDone } from "../components/use-done.ts";
import { Icon } from "../icons.tsx";
import { calculationOf, firmLines, newCalculation, newId } from "../lib/calculation.ts";
import { headlineAmount, headlineMoney } from "../lib/finances.ts";
import type { FindIn } from "../lib/find.ts";
import type { Plan } from "../lib/ipc.ts";
import { useLook } from "../lib/look.ts";
import { carriedOffer } from "../lib/offer-document.ts";
import { localToday } from "../lib/phases.ts";
import { type Begun, pressRow, usePicked } from "../lib/picked.ts";
import { projectColours } from "../lib/project-colours.ts";
import { quotesReport, readSales, type Sale, totalOf, underWay } from "../lib/quotes.ts";
import { recordAsked, sayRecord, useRecordHistory } from "../lib/record-history.ts";
import { mayApprove, mayWrite, type Names, type RecordHead, type Records, type RecordsFailure, recordsHere } from "../lib/records.ts";
import { useRecordsNews } from "../lib/records-news.ts";
import { saveReport } from "../lib/save-report.ts";
import { shortDay } from "../lib/short-day.ts";
import { useFind } from "../lib/use-find.ts";
import { cn } from "../lib/utils.ts";
import { CalculationEditor, draftKey, keptDrafts, type Opened, type Unsaved, type Working, worthReopening } from "./calculation-editor.tsx";
import { ImportButton, readCalculationFile } from "./calculation-file-actions.tsx";
import { StageMark } from "./quote-card.tsx";
import { amount, failureText, KIND } from "./record-words.tsx";
import { retryable } from "./retryable.ts";

/** The grid, loaded when it is shown: a phone never asks for it. */
const CalculationsGrid = retryable(() => import("./calculations-grid.tsx").then((m) => ({ default: m.CalculationsGrid })));

// Kalkulationer (module 1): the organization's sales calculations, newest first, and one opened to work on. Kept in the
// organization's store on the portal (ADR-0010), or the demo's invented ones in the page's memory; the desktop app has
// none yet and doesn't offer the place. What a role may do is the portal's to decide; the page offers only what it can.

/** The calculation open when the person went to another place: open again when they come back, as they left it. */
let lastOpened: Opened | null = null;

/** Asked for from Tilbud: a new calculation, once the list it starts from is read; and the way back there. */
let newWanted = false;
let wayBack: (() => void) | null = null;
/** Where that is, where it isn't Tilbud. */
let wayBackTo: string | undefined;
/** Opens a calculation, or a new one, the next time the place is shown; closed, it goes `back`, or to the list. */
export function showInCalculations(which: string | "new", back: (() => void) | null, to?: string): void {
  sayRecord("calculations", null);
  newWanted = which === "new";
  // One begun and not saved yet is opened as it was left (the audit of 2026-12-22); else the record.
  lastOpened = which === "new" ? null : (keptDrafts().get(which)?.opened ?? { kind: "stored", id: which });
  wayBack = back;
  wayBackTo = to;
}

const NONE_YET: readonly RecordHead[] = [];

/** Where it stands: a calculation sent, won or lost isn't a draft any more, though it isn't approved. */
const stateOf = (t: DesktopUi, r: RecordHead, sale: Sale | undefined): string => {
  const stage = sale?.stage ?? "draft";
  return r.state === "approved" || stage === "draft" ? t.calculation.state[r.state] : t.quotes.stages[stage];
};

type List =
  | { readonly state: "loading" }
  | { readonly state: "failed"; readonly failure: RecordsFailure }
  | {
      readonly state: "ready";
      readonly records: readonly RecordHead[];
      readonly names: Names;
      /** Each one's price, by its record; empty where they couldn't be read: the list is whole without them. */
      readonly sales: ReadonlyMap<string, Sale>;
      /** There are more than were priced: they aren't added up. */
      readonly cut: boolean;
    };

/** How a stage looks: on its tile, on the bar of them all, and on each of its calculations. */
const STAGE: Readonly<Record<QuoteStage, Pick<StageOf<QuoteStage>, "icon" | "tone" | "bar">>> = {
  draft: { icon: "calculation", tone: "plain", bar: "bg-ink-3" },
  sent: { icon: "quote", tone: "out", bar: "bg-[var(--accent)]" },
  won: { icon: "check", tone: "good", bar: "bg-gain" },
  lost: { icon: "close", tone: "plain", bar: OUTLINE },
};

export function CalculationsView({
  t,
  lang,
  orgId,
  role,
  projects,
  sender,
  waiting = false,
  toBudgets,
  toCompany,
}: {
  t: DesktopUi;
  lang: Lang;
  /** The organization the page shows (the portal session's), whose records these are; null in the demo. */
  orgId: string | null;
  role: string | null;
  projects: readonly { readonly number: string; readonly name: string; readonly plan?: Pick<Plan, "finances"> | null }[];
  /** The organization's name: who its offers are from. */
  sender: string;
  /** Budgetter, told to make an approved calculation into a budget (the QC of 2026-12-20: it was a way round by the
   * sidebar). */
  toBudgets?: (target: { readonly kind: "make"; readonly calculation: string }) => void;
  /** Indstillinger, where the organization writes what it is on its offers. */
  toCompany?: () => void;
  /** Who is signed in isn't known yet: the records are asked for once it is. */
  waiting?: boolean;
}) {
  const c = t.calculation;
  const [look, setLook] = useLook("calculations", true);
  /** The stage shown among the tiles; every one while none is chosen. */
  const [stage, setStage] = useState<QuoteStage | null>(null);
  const [records, setRecords] = useState<Records | null | undefined>(undefined);
  const [list, setList] = useState<List>({ state: "loading" });
  const [opened, setOpenedNow] = useState<{ readonly at: Opened; readonly n: number } | null>(() => {
    const id = recordAsked("calculations");
    const at = id === null ? worthReopening(lastOpened) : { kind: "stored" as const, id };
    return at ? { at, n: 0 } : null;
  });
  const setOpened = (next: { readonly at: Opened; readonly n: number } | null) => {
    lastOpened = next?.at ?? null;
    setOpenedNow(next);
  };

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

  const read = useCallback(
    async (quiet = false) => {
      if (!records) return;
      if (!quiet) setList({ state: "loading" });
      const [got, priced] = await Promise.all([records.list(KIND), readSales(records, localToday())]);
      if (!got.ok && quiet) return;
      setList(
        got.ok
          ? {
              state: "ready",
              records: got.value.records,
              names: got.value.names,
              sales: new Map(priced.state === "ready" ? priced.sales.map((s) => [s.head.id, s]) : []),
              cut: priced.state === "ready" && priced.cut,
            }
          : { state: "failed", failure: got.failure },
      );
    },
    [records],
  );
  useEffect(() => {
    if (!opened) void read();
  }, [read, opened]);
  useRecordsNews(() => read(true));

  const open = (at: Opened) => setOpened({ at, n: (opened?.n ?? 0) + 1 });
  // Back in the browser closes an open one too, to the list (lib/record-history.ts). One come to from elsewhere has no step
  // of its own: Back is there already.
  const close = useRecordHistory({
    place: "calculations",
    open: opened !== null,
    id: opened?.at.kind === "stored" ? opened.at.id : null,
    steps: wayBack === null,
    show: (id) => open({ kind: "stored", id }),
    close: () => {
      const back = wayBack;
      wayBack = null;
      setOpened(null);
      back?.();
    },
  });
  /** Why a file picked or dropped wasn't opened. */
  const [refused, setRefused] = useState<string | null>(null);
  /** A workbook read back as a new calculation, not saved yet, named as the file says. */
  const fromFile = async (file: File) => {
    setRefused(null);
    const read = await readCalculationFile(t, lang, file);
    if (!read.ok) {
      setRefused(read.text);
      return;
    }
    const title = read.title || read.name.replace(/\.[^.]*$/, "") || c.newTitle;
    open({
      kind: "new",
      key: newId(),
      working: { calculation: read.calculation, title, project: null },
      copied: false,
      file: read.name,
      over: read.over,
    });
  };
  const ready = list.state === "ready" ? list : null;
  const all = ready?.records ?? NONE_YET;
  const inside = useMemo((): FindIn<RecordHead> => {
    const nameOf = (number: string) => `${number} ${projects.find((p) => p.number === number)?.name ?? ""}`.trim();
    return {
      text: (r) => [r.title, ready?.sales.get(r.id)?.number, ready?.sales.get(r.id)?.customer],
      amount: (r) => {
        const value = ready?.sales.get(r.id)?.value;
        return value ? Number(value) : null;
      },
      facets: [
        { key: "state", label: c.columns.state, of: (r) => stateOf(t, r, ready?.sales.get(r.id)), name: (v) => v },
        { key: "customer", label: t.quotes.export.customer, of: (r) => ready?.sales.get(r.id)?.customer ?? null, name: (v) => v },
        { key: "project", label: c.columns.project, of: (r) => r.project, name: nameOf, none: c.noProject },
        { key: "by", label: t.grid.calculations.by, of: (r) => ready?.names[r.updatedBy] ?? null, name: (v) => v },
      ],
    };
  }, [t, c, ready, projects]);
  const { find, set: setFind, shown } = useFind("calculations", all, inside, (r) => r.id);
  const begun = useState(false);
  const dropping = useFileDrop(Boolean(records) && mayWrite(role) && !opened, (file) => void fromFile(file));
  // The lines the firm's Budgetarks keep its costs on, for a calculation with none of its own.
  const firm = useMemo(() => firmLines(projects.flatMap((p) => (p.plan ? [p.plan.finances] : []))), [projects]);
  const startNew = () => {
    // A new one starts from the budget lines and the offer's words of the newest calculation, so a firm's lines, terms
    // and payment are written once; never its offer's title, which is that job's. Where it has no lines, from the Budgetarks'.
    const newest = list.state === "ready" ? list.records[0] : undefined;
    const fresh = (budgetLines: readonly BudgetLine[], from?: OfferText): Working => {
      const offer = carriedOffer(from);
      return {
        calculation: { ...newCalculation(budgetLines.length > 0 ? budgetLines : firm), ...(offer ? { offer } : {}) },
        title: c.newTitle,
        project: null,
      };
    };
    if (!records || !newest) {
      open({ kind: "new", key: newId(), working: fresh([]), copied: false });
      return;
    }
    void records.get(KIND, newest.id).then((got) => {
      const from = got.ok ? calculationOf(got.value.body) : null;
      open({ kind: "new", key: newId(), working: fresh(from ? from.calculation.budgetLines : [], from?.calculation.offer), copied: false });
    });
  };

  // biome-ignore lint/correctness/useExhaustiveDependencies: once the list is read, not each time the page is drawn.
  useEffect(() => {
    if (!newWanted || list.state === "loading" || !records || !mayWrite(role)) return;
    newWanted = false;
    startNew();
  }, [list, records]);

  if (records === undefined) {
    return (
      <div className={PAGE_BODY}>
        <PageHead title={c.title} />
        <Reading>{c.reading}</Reading>
      </div>
    );
  }
  if (records === null) {
    return (
      <div className={PAGE_BODY}>
        <PageHead title={c.title} />
        <p className={EMPTY}>{c.unavailableHere}</p>
      </div>
    );
  }
  if (opened) {
    return (
      <div className={PAGE_BODY}>
        <CalculationEditor
          // A new opening starts the editor afresh: another record, or a copy, never one shown under the other's name.
          key={opened.n}
          t={t}
          lang={lang}
          records={records}
          role={role}
          projects={projects}
          firm={firm}
          opened={opened.at}
          close={close}
          backLabel={wayBack ? (wayBackTo ?? t.quotes.here.back) : undefined}
          // Saved, a new one is itself from now on: coming back opens it, not a copy not saved yet (the QC of 2026-12-21).
          changed={(id) => {
            lastOpened = { kind: "stored", id };
            sayRecord("calculations", id);
          }}
          openNew={(working, copied) => open({ kind: "new", key: newId(), working, copied })}
          sender={sender}
          toBudgets={toBudgets}
          toCompany={toCompany}
        />
      </div>
    );
  }

  // Changes not saved yet, kept in this page: new calculations first, and the records they were made to marked.
  const kept = keptDrafts();
  const fresh = [...kept.values()].filter((d) => d.opened.kind === "new");
  const progress = ready && !ready.cut ? underWay([...ready.sales.values()]) : null;
  const tiles = look === "tiles" && ready !== null && ready.records.length > 0;
  const grid = look === "grid" && ready !== null && ready.records.length > 0;
  const stageOf = (r: RecordHead): QuoteStage => ready?.sales.get(r.id)?.stage ?? "draft";
  const inStage = (at: QuoteStage) => shown.filter((r) => stageOf(r) === at);
  const stages = ["draft", "sent", "won", "lost"] as const;
  /** What a stage's calculations come to in kroner. */
  const worth = (at: QuoteStage) =>
    inStage(at).reduce<Dec>((sum, r) => {
      const p = ready?.sales.get(r.id)?.price;
      return p?.currency === "DKK" ? sum.plus(parseDecimal(p.amount)) : sum;
    }, parseDecimal("0"));
  const colours = projectColours(projects.map((p) => p.number));
  return (
    <div className={PAGE_BODY}>
      {dropping ? <DropHint text={c.file.drop} /> : null}
      <PageHead
        title={c.title}
        actions={
          mayWrite(role) || (ready && ready.records.length > 0) ? (
            <>
              {ready && ready.records.length > 0 ? <LookPicker t={t} look={look} set={setLook} /> : null}
              {mayWrite(role) ? (
                <>
                  <ImportButton label={c.file.newFromFile} onFile={(file) => void fromFile(file)} />
                  <Button type="button" size="sm" onClick={startNew} disabled={list.state === "loading"}>
                    <Icon name="plus" />
                    {c.newEstimate}
                  </Button>
                </>
              ) : null}
            </>
          ) : null
        }
      />
      {refused ? (
        <p className="banner critical calc-refused" role="alert">
          {refused}
        </p>
      ) : null}
      {list.state === "loading" ? (
        <Reading>{c.reading}</Reading>
      ) : list.state === "failed" ? (
        <p className="banner critical" role="alert">
          {failureText(t, list.failure)}{" "}
          <button type="button" className={LINK} onClick={() => void read()}>
            {t.app.tryAgain}
          </button>
        </p>
      ) : list.records.length === 0 && fresh.length === 0 ? (
        <Panel>
          {mayWrite(role) ? (
            <EmptyPlace icon="calculation" says={c.noneWrite} />
          ) : (
            <EmptyForRole t={t} icon="calculation" says={c.none} who="sell" />
          )}
        </Panel>
      ) : (
        <>
          <div className={ANSWER_ROW}>
            {progress?.value.gt(0) ? (
              <Answer flush className={cn("calculations-says", tiles && "sr-only")}>
                {fill(c.says, { amount: headlineMoney(lang, progress.value) })}
              </Answer>
            ) : null}
            {all.length > 0 ? (
              <FindBar
                t={t}
                rows={all}
                shown={shown.length}
                inside={inside}
                find={find}
                set={setFind}
                pick={tiles || grid ? undefined : begun}
              />
            ) : null}
          </div>
          {tiles ? (
            <Stages
              chosen={stage}
              choose={setStage}
              whole={!list.cut}
              showAll={(count) => fill(c.showAll, { count })}
              stages={stages.map((at) => {
                const value = worth(at);
                return {
                  key: at,
                  name: t.quotes.stages[at],
                  ...STAGE[at],
                  value: value.isZero() ? "–" : headlineAmount(lang, value, value),
                  items: [
                    ...(at === "draft"
                      ? fresh.map((d) => ({
                          key: d.opened.kind === "new" ? d.opened.key : "",
                          name: d.working.title.trim() || c.newTitle,
                          amount: "–",
                          size: null,
                          note: c.newDraft,
                          go: () => open(d.opened),
                        }))
                      : []),
                    ...inStage(at).map((r) => {
                      const price = list.sales.get(r.id)?.price;
                      // The stage says the rest: only what is out of step with it is said on the row.
                      const early = at === "won" && r.state !== "approved";
                      return {
                        key: r.id,
                        name: r.title,
                        colour: r.project === null ? undefined : colours.get(r.project),
                        marked: r.project !== null,
                        amount: price ? (
                          <>
                            {amount(lang, parseDecimal(price.amount)).replace(/[,.]00$/, "")}
                            {price.currency === "DKK" ? null : <span className="text-note"> {price.currency}</span>}
                          </>
                        ) : (
                          "–"
                        ),
                        size: price?.currency === "DKK" ? Number(price.amount) : null,
                        warn: early,
                        note:
                          [
                            early ? c.notApproved : at !== "won" && r.state === "approved" ? c.state.approved : null,
                            kept.has(r.id) ? c.unsaved : null,
                          ]
                            .filter(Boolean)
                            .join(" · ") || null,
                        go: () => open({ kind: "stored", id: r.id }),
                      };
                    }),
                  ],
                };
              })}
            />
          ) : grid ? (
            <Suspense fallback={<GridComing />}>
              <CalculationsGrid
                t={t}
                lang={lang}
                numbers={projects.map((p) => p.number)}
                lines={[
                  ...fresh.map((d) => ({
                    key: d.opened.kind === "new" ? d.opened.key : "",
                    title: d.working.title.trim() || c.newTitle,
                    project: projects.find((x) => x.number === d.working.project) ?? null,
                    price: null,
                    about: null,
                    stage: "draft" as const,
                    state: c.newDraft,
                    saved: null,
                    by: null,
                    unsaved: true,
                    open: () => open(d.opened),
                  })),
                  ...shown.map((r) => {
                    const at = list.sales.get(r.id)?.price ?? null;
                    return {
                      key: r.id,
                      title: r.title,
                      project:
                        r.project === null ? null : (projects.find((x) => x.number === r.project) ?? { number: r.project, name: "" }),
                      price: at?.currency === "DKK" ? at.amount : null,
                      about: at !== null && at.currency !== "DKK" ? `${at.amount} ${at.currency}` : null,
                      stage: stageOf(r),
                      state: stateOf(t, r, list.sales.get(r.id)),
                      saved: r.updatedAt.slice(0, 10),
                      by: list.names[r.updatedBy] ?? null,
                      unsaved: kept.has(r.id),
                      open: () => open({ kind: "stored", id: r.id }),
                    };
                  }),
                ]}
              />
            </Suspense>
          ) : (
            <Rows
              t={t}
              lang={lang}
              records={records}
              role={role}
              fresh={fresh}
              heads={shown}
              list={list}
              unsaved={(id) => kept.has(id)}
              projects={projects}
              open={open}
              reread={() => read(true)}
              begun={begun}
            />
          )}
        </>
      )}
    </div>
  );
}

/** Every calculation in one line, and what can be done to several of them. */
function Rows({
  t,
  lang,
  records,
  role,
  fresh,
  heads,
  list,
  unsaved,
  projects,
  open,
  reread,
  begun,
}: {
  t: DesktopUi;
  lang: Lang;
  records: Records;
  role: string | null;
  /** Begun and not saved yet: first. */
  fresh: readonly Unsaved[];
  heads: readonly RecordHead[];
  list: Extract<List, { state: "ready" }>;
  unsaved: (id: string) => boolean;
  projects: readonly { readonly number: string; readonly name: string }[];
  open: (at: Opened) => void;
  reread: () => Promise<void>;
  begun: Begun;
}) {
  const c = t.calculation;
  const picked = usePicked(
    heads.map((r) => r.id),
    begun,
  );
  const { hand, say } = useDone();
  const [approving, setApproving] = useState(false);
  const of = picked.ids.flatMap((id) => list.sales.get(id) ?? []);
  const total = totalOf(of);
  // Only what the customer said yes to: a draft approved is a job sold.
  const toApprove = of.filter((s) => s.toApprove && !unsaved(s.head.id));
  const projectName = (number: string | null) =>
    number === null ? "" : `${number} ${projects.find((p) => p.number === number)?.name ?? ""}`.trim();
  const approve = async (why: string): Promise<string | null> => {
    let count = 0;
    // One at a time: one refused leaves the others approved.
    for (const s of toApprove) {
      const got = await records.approve(KIND, s.head.id, s.head.version, why);
      if (!got.ok) {
        await reread();
        return `${s.head.title}: ${failureText(t, got.failure, KIND)}`;
      }
      count += 1;
    }
    await reread();
    picked.clear();
    say(`${fill(t.find.picked, { count })}: ${c.state.approved}`);
    return null;
  };
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: the keys are for the rows' own buttons in it.
    <div onKeyDown={picked.keys}>
      <Panel className="overflow-x-auto">
        <table className="calculations w-full border-collapse text-body">
          <thead>
            <tr>
              <th className={cn(TH, PICK_CELL)} {...pickCell(picked)}>
                {c.columns.title}
              </th>
              <th className={cn(TH, "@max-[480px]/work:hidden")}>{c.columns.project}</th>
              <th className={cn(TH, "text-right")}>{c.columns.price}</th>
              <th className={TH}>{c.columns.state}</th>
              <th className={cn(TH, "hidden @min-[700px]/work:table-cell")}>{c.columns.saved}</th>
            </tr>
          </thead>
          <tbody>
            {fresh.map((d) => (
              <tr key={draftKey(d.opened)} className="border-border border-t first:border-t-0">
                <td className={cn(TD, PICK_CELL)} {...pickCell(picked)}>
                  <button type="button" className={ROW_LINK} onClick={() => open(d.opened)}>
                    {d.working.title.trim() || c.newTitle}
                  </button>
                </td>
                <td className={cn(TD, "text-ink-2 @max-[480px]/work:hidden")}>{projectName(d.working.project)}</td>
                <td className={TD} />
                <td className={cn(TD, "whitespace-nowrap font-medium text-ink")}>{c.newDraft}</td>
                <td className={cn(TD, "hidden @min-[700px]/work:table-cell")} />
              </tr>
            ))}
            {heads.map((r) => {
              const sale = list.sales.get(r.id);
              const by = list.names[r.updatedBy] ?? c.someone;
              return (
                <tr key={r.id} data-pick={r.id} className={cn("border-border border-t first:border-t-0", pickedRow(picked, r.id))}>
                  <td className={cn(TD, PICK_CELL)} {...pickCell(picked)}>
                    <PickBox t={t} picked={picked} id={r.id} name={r.title} className={PICK_AT} />
                    <button type="button" className={ROW_LINK} onClick={pressRow(picked, r.id, () => open({ kind: "stored", id: r.id }))}>
                      {r.title}
                    </button>
                    {/* On a phone the project has no column: under the name, where there is one. */}
                    {r.project ? (
                      <span className="block text-ink-3 text-note @min-[480px]/work:hidden">{projectName(r.project)}</span>
                    ) : null}
                  </td>
                  <td className={cn(TD, "text-ink-2 @max-[480px]/work:hidden")}>{projectName(r.project)}</td>
                  <td className={cn(TD, "whitespace-nowrap text-right font-medium text-ink tabular-nums")}>
                    {sale?.price ? formatAmount(lang, sale.price.amount) : <span className="text-ink-3">–</span>}
                    {sale?.price && sale.price.currency !== "DKK" ? (
                      <span className="text-ink-3 text-note"> {sale.price.currency}</span>
                    ) : null}
                  </td>
                  <td className={cn(TD, "whitespace-nowrap text-ink-2")}>
                    <span className="inline-flex items-center gap-1.5">
                      <StageMark stage={sale?.stage ?? "draft"} due={sale?.due} className="size-[14px]" />
                      {stateOf(t, r, sale)}
                    </span>
                    {unsaved(r.id) ? <span className="ml-2 font-medium text-ink">· {c.unsaved}</span> : null}
                  </td>
                  <td className={cn(TD, "hidden whitespace-nowrap text-ink-3 tabular-nums @min-[700px]/work:table-cell")}>
                    <Short said={fill(c.savedBy, { when: formatDateTime(lang, r.updatedAt), name: by })}>
                      {shortDay(lang, r.updatedAt.slice(0, 10))} · {by}
                    </Short>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </Panel>
      <PickBar
        t={t}
        picked={picked}
        of={heads.length}
        sum={total.isZero() ? null : headlineMoney(lang, total)}
        actions={[
          mayApprove(role) && {
            key: "approve",
            icon: "check",
            label: c.approve,
            count: toApprove.length,
            run: () => setApproving(true),
          },
          {
            key: "export",
            icon: "export",
            label: t.find.export,
            run: () =>
              void saveReport(t, [c.title.toLowerCase()], quotesReport(t.quotes, of)).then((said) => (said ? say(said) : undefined)),
          },
        ]}
      />
      {approving ? (
        <Asked
          title={fill(t.find.approve, { count: toApprove.length, amount: headlineMoney(lang, totalOf(toApprove)) })}
          cancel={c.cancel}
          action={c.approve}
          doing={c.approving}
          close={() => setApproving(false)}
          run={approve}
          why={{ label: c.approveNote, needed: c.approveNeedsNote, first: c.approveNoteDefault }}
        >
          <ul className="m-0 grid max-h-[180px] list-none gap-1 overflow-y-auto p-0 text-body">
            {toApprove.map((s) => (
              <li key={s.head.id} className="flex justify-between gap-3">
                <span className="truncate">{s.head.title}</span>
                <span className="text-ink-2 tabular-nums">{s.price ? formatAmount(lang, s.price.amount) : "–"}</span>
              </li>
            ))}
          </ul>
        </Asked>
      ) : null}
      <DoneBar t={t} hand={hand} />
    </div>
  );
}
