import { type Dec, type OfferText, parseDecimal, type QuoteStage } from "@omnie/finance";
import { type DesktopUi, fill, formatDateTime, type Lang } from "@omnie/localization";
import { type ReactNode, Suspense, useCallback, useEffect, useState } from "react";
import { EmptyForRole, EmptyPlace } from "../components/empty-place.tsx";
import { DropHint, useFileDrop } from "../components/file-pick.tsx";
import { GridComing } from "../components/grid-coming.tsx";
import { LookPicker } from "../components/look-button.tsx";
import { Answer, EMPTY, LINK, PAGE_BODY, PageHead, ROW_LINK, TD, TH } from "../components/page.tsx";
import { Panel, Reading } from "../components/panel.tsx";
import { CARDS, CardTile, CountTile, LEAD, SplitBar } from "../components/record-tiles.tsx";
import { StateChip } from "../components/state-chip.tsx";
import { Button } from "../components/ui/button.tsx";
import { Icon } from "../icons.tsx";
import { calculationOf, newCalculation, newId } from "../lib/calculation.ts";
import { headlineAmount, headlineMoney } from "../lib/finances.ts";
import { useLook } from "../lib/look.ts";
import { carriedOffer } from "../lib/offer-document.ts";
import { localToday } from "../lib/phases.ts";
import { projectColours } from "../lib/project-colours.ts";
import { readSales, type Sale, underWay } from "../lib/quotes.ts";
import { useRecordHistory } from "../lib/record-history.ts";
import { mayWrite, type Names, type RecordHead, type Records, type RecordsFailure, recordsHere } from "../lib/records.ts";
import { cn } from "../lib/utils.ts";
import { amount, CalculationEditor, failureText, KIND, keptDrafts, type Opened, type Working } from "./calculation-editor.tsx";
import { ImportButton, readCalculationFile } from "./calculation-file-actions.tsx";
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
/** Opens a calculation, or a new one, the next time the place is shown; closed, it goes `back`, or to the list. */
export function showInCalculations(which: string | "new", back: (() => void) | null): void {
  newWanted = which === "new";
  // One begun and not saved yet is opened as it was left (the audit of 2026-12-22); else the record.
  lastOpened = which === "new" ? null : (keptDrafts().get(which)?.opened ?? { kind: "stored", id: which });
  wayBack = back;
}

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

export function CalculationsView({
  t,
  lang,
  orgId,
  role,
  projects,
  sender,
  waiting = false,
  toBudgets,
}: {
  t: DesktopUi;
  lang: Lang;
  /** The organization the page shows (the portal session's), whose records these are; null in the demo. */
  orgId: string | null;
  role: string | null;
  projects: readonly { readonly number: string; readonly name: string }[];
  /** The organization's name: who its offers are from. */
  sender: string;
  /** Budgetter, told to make an approved calculation into a budget (the QC of 2026-12-20: it was a way round by the
   * sidebar). */
  toBudgets?: (target: { readonly kind: "make"; readonly calculation: string }) => void;
  /** Who is signed in isn't known yet: the records are asked for once it is. */
  waiting?: boolean;
}) {
  const c = t.calculation;
  const [look, setLook] = useLook("calculations", true);
  /** The stage shown among the tiles; every one while none is chosen. */
  const [stage, setStage] = useState<QuoteStage | null>(null);
  const [records, setRecords] = useState<Records | null | undefined>(undefined);
  const [list, setList] = useState<List>({ state: "loading" });
  const [opened, setOpenedNow] = useState<{ readonly at: Opened; readonly n: number } | null>(() =>
    lastOpened ? { at: lastOpened, n: 0 } : null,
  );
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

  const read = useCallback(async () => {
    if (!records) return;
    setList({ state: "loading" });
    const [got, priced] = await Promise.all([records.list(KIND), readSales(records, localToday())]);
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
  }, [records]);
  useEffect(() => {
    if (!opened) void read();
  }, [read, opened]);

  const open = (at: Opened) => setOpened({ at, n: (opened?.n ?? 0) + 1 });
  // Back in the browser closes an open one too, to the list (lib/record-history.ts). One come to from elsewhere has no step
  // of its own: Back is there already.
  const close = useRecordHistory(opened !== null && wayBack === null, () => {
    const back = wayBack;
    wayBack = null;
    setOpened(null);
    back?.();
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
  const dropping = useFileDrop(Boolean(records) && mayWrite(role) && !opened, (file) => void fromFile(file));
  const startNew = () => {
    // A new one starts from the budget lines and the offer's words of the newest calculation, so a firm's lines, terms
    // and payment are written once; never its offer's title, which is that job's.
    const newest = list.state === "ready" ? list.records[0] : undefined;
    const fresh = (budgetLines: Parameters<typeof newCalculation>[0], from?: OfferText): Working => {
      const offer = carriedOffer(from);
      return { calculation: { ...newCalculation(budgetLines), ...(offer ? { offer } : {}) }, title: c.newTitle, project: null };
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
          opened={opened.at}
          close={close}
          backLabel={wayBack ? t.quotes.here.back : undefined}
          // Saved, a new one is itself from now on: coming back opens it, not a copy not saved yet (the QC of 2026-12-21).
          changed={(id) => {
            lastOpened = { kind: "stored", id };
          }}
          openNew={(working, copied) => open({ kind: "new", key: newId(), working, copied })}
          sender={sender}
          toBudgets={toBudgets}
        />
      </div>
    );
  }

  const ready = list.state === "ready" ? list : null;
  // Changes not saved yet, kept in this page: new calculations first, and the records they were made to marked.
  const kept = keptDrafts();
  const fresh = [...kept.values()].filter((d) => d.opened.kind === "new");
  // A calculation sent, won or lost isn't a draft any more, though it isn't approved: it says where its quote stands.
  const stateOf = (r: RecordHead): string => {
    const stage = ready?.sales.get(r.id)?.stage ?? "draft";
    return r.state === "approved" || stage === "draft" ? c.state[r.state] : t.quotes.stages[stage];
  };
  const drafts = ready ? ready.records.filter((r) => stateOf(r) === c.state.draft).length : 0;
  const progress = ready && !ready.cut ? underWay([...ready.sales.values()]) : null;
  const price = (id: string): ReactNode => {
    const at = ready?.sales.get(id)?.price;
    if (!at) return <span className="text-ink-3">–</span>;
    return (
      <>
        {amount(lang, parseDecimal(at.amount))}
        {at.currency === "DKK" ? null : <span className="text-ink-3 text-note"> {at.currency}</span>}
      </>
    );
  };
  const tiles = look === "tiles" && ready !== null && ready.records.length > 0;
  const grid = look === "grid" && ready !== null && ready.records.length > 0;
  const stageOf = (r: RecordHead): QuoteStage => ready?.sales.get(r.id)?.stage ?? "draft";
  /** The largest price in kroner of them all, whichever are shown: a card's bar is measured against it. */
  const dearest = Math.max(1, ...[...(ready?.sales.values() ?? [])].map((s) => Number(s.value ?? 0)));
  const inStage = (at: QuoteStage) => (ready?.records ?? []).filter((r) => stageOf(r) === at);
  const stages = ["draft", "sent", "won", "lost"] as const;
  const colours = projectColours(projects.map((p) => p.number));
  const projectName = (number: string | null) => {
    if (number === null) return c.noProject;
    const p = projects.find((x) => x.number === number);
    return p ? `${p.number} ${p.name}` : number;
  };
  return (
    <div className={PAGE_BODY}>
      {dropping ? <DropHint text={c.file.drop} /> : null}
      <PageHead
        title={c.title}
        summary={
          ready && ready.records.length > 0 && !tiles && !grid
            ? [
                ready.records.length === 1 ? c.countOne : fill(c.count, { count: ready.records.length }),
                ...(drafts > 0 ? [fill(c.drafts, { count: drafts })] : []),
              ].join(" · ")
            : null
        }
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
          {progress?.value.gt(0) ? (
            <Answer className={cn("calculations-says", tiles && "sr-only")}>
              {fill(c.says, { amount: headlineMoney(lang, progress.value) })}
            </Answer>
          ) : null}
          {tiles ? (
            <div className="grid gap-2.5 @min-[860px]/work:gap-4">
              {list.cut ? null : (
                <div className={cn("tiles calculations-lead", LEAD)}>
                  {stages.map((at) => {
                    const of = inStage(at);
                    const value = [...of].reduce<Dec>((sum, r) => {
                      const p = list.sales.get(r.id)?.price;
                      return p?.currency === "DKK" ? sum.plus(parseDecimal(p.amount)) : sum;
                    }, parseDecimal("0"));
                    return (
                      <CountTile
                        key={at}
                        name={t.quotes.stages[at]}
                        icon={({ draft: "calculation", sent: "quote", won: "check", lost: "close" } as const)[at]}
                        tone={of.length === 0 ? "plain" : ({ draft: "plain", sent: "out", won: "good", lost: "plain" } as const)[at]}
                        dark={stage === at}
                        pressed={stage === at}
                        go={of.length === 0 ? undefined : () => setStage(stage === at ? null : at)}
                      >
                        {value.isZero() ? String(of.length) : headlineAmount(lang, value, value)}
                      </CountTile>
                    );
                  })}
                </div>
              )}
              {list.cut ? null : (
                <SplitBar
                  parts={stages.map((at) => ({
                    key: at,
                    size: [...inStage(at)].reduce((n, r) => {
                      const p = list.sales.get(r.id)?.price;
                      return p?.currency === "DKK" ? n + Number(p.amount) : n;
                    }, 0),
                    // The tones of the tiles over it, in their order.
                    look: {
                      draft: "bg-ink-3",
                      sent: "bg-[var(--accent)]",
                      won: "bg-gain",
                      lost: "border-2 border-line-strong border-solid",
                    }[at],
                    name: t.quotes.stages[at],
                  }))}
                />
              )}
              <ul className={cn("tiles calculation-cards", CARDS)}>
                {fresh.map((d) => (
                  <CardTile
                    key={d.opened.kind === "new" ? d.opened.key : ""}
                    name={d.working.title.trim() || c.newTitle}
                    marked={false}
                    amount="–"
                    state={c.newDraft}
                    go={() => open(d.opened)}
                  />
                ))}
                {(stage === null ? stages.flatMap(inStage) : inStage(stage)).map((r) => {
                  const at = list.sales.get(r.id)?.price;
                  const now = stageOf(r);
                  const kroner = at?.currency === "DKK" ? Number(at.amount) : 0;
                  return (
                    <CardTile
                      key={r.id}
                      name={r.title}
                      marked={r.project !== null}
                      colour={colours.get(r.project ?? "")}
                      amount={
                        at ? (
                          <>
                            {amount(lang, parseDecimal(at.amount)).replace(/[,.]00$/, "")}
                            {at.currency === "DKK" ? null : <span className="text-note"> {at.currency}</span>}
                          </>
                        ) : (
                          "–"
                        )
                      }
                      size={
                        kroner > 0
                          ? {
                              percent: (kroner / dearest) * 100,
                              tone: ({ draft: "plain", sent: "out", won: "good", lost: "plain" } as const)[now],
                              out: now === "lost",
                            }
                          : undefined
                      }
                      state={
                        <>
                          <StateChip
                            wrap
                            tone={({ draft: "plain", sent: "out", won: "good", lost: "plain" } as const)[now]}
                            icon={({ draft: "calculation", sent: "quote", won: "check", lost: "close" } as const)[now]}
                            className={now === "sent" || now === "won" ? undefined : "bg-[var(--good-soft)]"}
                          >
                            {stateOf(r)}
                          </StateChip>
                          {kept.has(r.id) ? <span className="font-medium text-ink">· {c.unsaved}</span> : null}
                        </>
                      }
                      go={() => open({ kind: "stored", id: r.id })}
                    />
                  );
                })}
              </ul>
            </div>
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
                  ...list.records.map((r) => {
                    const at = list.sales.get(r.id)?.price ?? null;
                    return {
                      key: r.id,
                      title: r.title,
                      project:
                        r.project === null ? null : (projects.find((x) => x.number === r.project) ?? { number: r.project, name: "" }),
                      price: at?.currency === "DKK" ? at.amount : null,
                      about: at !== null && at.currency !== "DKK" ? `${at.amount} ${at.currency}` : null,
                      stage: stageOf(r),
                      state: stateOf(r),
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
            <Panel className="overflow-x-auto">
              <table className="calculations w-full border-collapse text-body">
                <thead>
                  <tr>
                    <th className={TH}>{c.columns.title}</th>
                    <th className={cn(TH, "@max-[480px]/work:hidden")}>{c.columns.project}</th>
                    <th className={cn(TH, "text-right")}>{c.columns.price}</th>
                    <th className={TH}>{c.columns.state}</th>
                    <th className={cn(TH, "hidden @min-[700px]/work:table-cell")}>{c.columns.saved}</th>
                  </tr>
                </thead>
                <tbody>
                  {fresh.map((d) => (
                    <tr key={d.opened.kind === "new" ? d.opened.key : ""} className="border-border border-t first:border-t-0">
                      <td className={TD}>
                        <button type="button" className={ROW_LINK} onClick={() => open(d.opened)}>
                          {d.working.title.trim() || c.newTitle}
                        </button>
                      </td>
                      <td className={cn(TD, "text-ink-2 @max-[480px]/work:hidden")}>{projectName(d.working.project)}</td>
                      <td className={cn(TD, "text-right text-ink-3")}>–</td>
                      <td className={cn(TD, "whitespace-nowrap font-medium text-ink")}>{c.newDraft}</td>
                      <td className={cn(TD, "hidden @min-[700px]/work:table-cell")} />
                    </tr>
                  ))}
                  {list.records.map((r) => (
                    <tr key={r.id} className="border-border border-t first:border-t-0">
                      <td className={TD}>
                        <button type="button" className={ROW_LINK} onClick={() => open({ kind: "stored", id: r.id })}>
                          {r.title}
                        </button>
                        {/* On a phone the project has no column: under the name, where there is one. */}
                        {r.project ? (
                          <span className="block text-ink-3 text-note @min-[480px]/work:hidden">{projectName(r.project)}</span>
                        ) : null}
                      </td>
                      <td className={cn(TD, "text-ink-2 @max-[480px]/work:hidden")}>{projectName(r.project)}</td>
                      <td className={cn(TD, "whitespace-nowrap text-right font-medium text-ink tabular-nums")}>{price(r.id)}</td>
                      <td className={cn(TD, "whitespace-nowrap", r.state === "approved" ? "text-good" : "text-ink-2")}>
                        <span className="inline-flex items-center gap-1.5">
                          {r.state === "approved" ? <Icon name="check" size={15} /> : null}
                          {stateOf(r)}
                        </span>
                        {kept.has(r.id) ? <span className="ml-2 font-medium text-ink">· {c.unsaved}</span> : null}
                      </td>
                      <td className={cn(TD, "hidden text-ink-3 tabular-nums @min-[700px]/work:table-cell")}>
                        {fill(c.savedBy, { when: formatDateTime(lang, r.updatedAt), name: list.names[r.updatedBy] ?? c.someone })}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Panel>
          )}
        </>
      )}
    </div>
  );
}
