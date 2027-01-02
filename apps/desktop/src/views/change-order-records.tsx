import { type ChangeOrderTotal, changeOrderFigures, changeOrderTotals, type Dec, parseDecimal } from "@omnie/finance";
import { type DesktopUi, fill, formatPercent, type Lang } from "@omnie/localization";
import { type ReactNode, Suspense, useCallback, useEffect, useId, useMemo, useState } from "react";
import { AddFiles, EmptyForRole, EmptyPlace } from "../components/empty-place.tsx";
import { FilterTabs } from "../components/filter-tabs.tsx";
import { FindBar } from "../components/find-bar.tsx";
import { GridComing } from "../components/grid-coming.tsx";
import { Answer, LINK, PAGE_BODY, PageHead, TD, TH } from "../components/page.tsx";
import { AboutButton, AboutText, KpiStrip, Panel, Reading, useAbout } from "../components/panel.tsx";
import { OUTLINE, type StageOf, Stages } from "../components/stages.tsx";
import { Button } from "../components/ui/button.tsx";
import { ExportButton } from "../components.tsx";
import { Icon } from "../icons.tsx";
import { budgetsInForce, type Step } from "../lib/budget.ts";
import { newId } from "../lib/calculation.ts";
import {
  type ChangeOrderFilter,
  type ChangeOrderStatus,
  type ChangeOrdersRead,
  changeOrderListSays,
  compareChangeOrders,
  inChangeOrderFilter,
  newChangeOrder,
  readChangeOrders,
  statusOf,
} from "../lib/change-order.ts";
import { headlineAmount } from "../lib/finances.ts";
import type { FindIn } from "../lib/find.ts";
import type { Look } from "../lib/look.ts";
import { recordAsked, sayRecord, useRecordHistory } from "../lib/record-history.ts";
import { mayWrite, type Records, recordsHere } from "../lib/records.ts";
import { useRecordsNews } from "../lib/records-news.ts";
import { useFind } from "../lib/use-find.ts";
import { cn } from "../lib/utils.ts";
import { ChangeOrderEditor, changeOrderDraftKey, keptChangeOrderDrafts, type OpenedChangeOrder } from "./change-order-editor.tsx";
// A type only, gone from the built page: Budgetter's chunk loads when it is opened.
import type { ToBudgets } from "./project-budget.tsx";
import { amount, failureText, Key, money } from "./record-words.tsx";
import { retryable } from "./retryable.ts";

/** The grid, loaded when it is shown: a phone never asks for it. */
const ChangeRecordsGrid = retryable(() => import("./change-orders-grid.tsx").then((m) => ({ default: m.ChangeRecordsGrid })));

// Aftalesedler (module 4), on Tillæg above what the Budgetarks say: each project's change orders as the organization keeps
// them, what each brings in and costs and where it stands, what is signed (sold, FIN-007) and what waits for the customer
// in total, those waiting first; a change order written, signed or opened in a press; and whether a signed one is in the
// project's budget in force yet, with the way to a revision that takes it in. Kept in the organization's store on the
// portal (ADR-0010), or the demo's in the page's memory; the desktop app has none yet and shows the Budgetarks' alone.
// What a role may do is the portal's to decide; the page offers only what it can.

/** How each stage looks: on its tile, on the bar of them all, and on each of its change orders. */
const STAGE: Readonly<Record<Exclude<ChangeOrderFilter, "all">, Pick<StageOf<string>, "icon" | "tone" | "bar">>> = {
  draft: { icon: "calculation", tone: "plain", bar: "bg-ink-3" },
  pending: { icon: "signature", tone: "warn", bar: "bg-[var(--amber)]" },
  signed: { icon: "check", tone: "good", bar: "bg-gain" },
  closed: { icon: "close", tone: "plain", bar: OUTLINE },
};

// The cost's column, from where the work area has room for it; narrower, the price and DB say enough.
const COST_COLUMN = "hidden @min-[760px]/work:table-cell";
// The project's column, from the same width; narrower, the project is a line under the change order (the QC of 2026-12-20
// found the fixed money columns leaving it 0px on a phone, "048 Lyngby Hovedgade 22" one letter to a line).
const PROJECT_COLUMN = "hidden @min-[760px]/work:table-cell";
const PROJECT_LINE = "block text-note text-ink-2 [overflow-wrap:normal] @min-[760px]/work:hidden";
// DB, on a phone left to the opened change order, as the payment plans' contract is.
const NOT_ON_A_PHONE = "@max-[520px]/work:hidden";

/** The change order open when the person went to another place: open again when they come back, as they left it. */
let lastOpened: OpenedChangeOrder | null = null;

/** The key of one asked for elsewhere, until the page has opened it. */
let begun: string | null = null;

/** Gå til or a project's page asked for a new one: opened as the page is, or at once where it is the page already. */
export function beginChangeOrder(project: string | null = null): void {
  begun = newId();
  lastOpened = { kind: "new", key: begun, working: { order: newChangeOrder(""), project } };
}

/** What to open again on coming back: not a blank one nothing was written in. */
function toOpen(): OpenedChangeOrder | null {
  const at = lastOpened;
  const asked = at?.kind === "new" && at.key === begun;
  begun = null;
  return at?.kind === "new" && !asked && !keptChangeOrderDrafts().has(changeOrderDraftKey(at)) ? null : at;
}

type List = { readonly state: "loading" } | ChangeOrdersRead;

/** A row of the list: a kept change order, or a new one not saved yet. */
interface Row {
  readonly key: string;
  readonly opened: OpenedChangeOrder;
  readonly project: string | null;
  readonly number: string;
  readonly description: string;
  readonly revenue: Dec;
  readonly cost: Dec;
  readonly margin: Dec;
  readonly status: ChangeOrderStatus;
  /** A signed one: whether the project's budget in force takes it in; null where it isn't signed, or that isn't known. */
  readonly inBudget: boolean | null;
  readonly unsaved: boolean;
}

/** A budget line, as a change order is put on it. */
export interface NamedLine {
  readonly number: string;
  readonly name: string;
}

/** What Budgetarkene say on the same page, below the change orders: how they are read
 * (behind the ⓘ), its export, and the list. */
export interface SheetPart {
  readonly about: ReactNode;
  readonly actions: ReactNode;
  readonly body: ReactNode;
  /** Every sheet read, and there is no Budgetark at all: with none of the firm's own either, the page says one thing. */
  readonly none: boolean;
  /** The numbers each project's Budgetark has given its own change orders, by project. */
  readonly numbers: ReadonlyMap<string, readonly string[]>;
  /** The lines each project's Budgetark has, by project. */
  readonly lines: ReadonlyMap<string, readonly NamedLine[]>;
}

export function ChangeOrderRecordsPage({
  t,
  lang,
  orgId,
  role,
  projects,
  waiting = false,
  sheets,
  toBudgets = null,
  sender,
  look,
  lookButton,
  colours,
}: {
  t: DesktopUi;
  lang: Lang;
  /** The organization the page shows (the portal session's), whose records these are; null in the demo. */
  orgId: string | null;
  role: string | null;
  projects: readonly { readonly number: string; readonly name: string }[];
  /** Who is signed in isn't known yet: the records are asked for once it is. */
  waiting?: boolean;
  sheets: SheetPart;
  /** The way to Budgetter, for a revision that takes a signed change order in; null where there is none. */
  toBudgets?: ToBudgets | null;
  /** The organization's name: who a change order is from. */
  sender: string;
  /** Shown as tiles, pictures first, and the button to the other look (views/change-orders.tsx chooses for both lists). */
  look: Look;
  lookButton: ReactNode;
  /** Each project's colour, by its number. */
  colours: ReadonlyMap<string, number>;
}) {
  const r = t.changeOrderRecords;
  const [records, setRecords] = useState<Records | null | undefined>(undefined);
  const [list, setList] = useState<List>({ state: "loading" });
  const [opened, setOpenedNow] = useState<{ readonly at: OpenedChangeOrder; readonly n: number } | null>(() => {
    const id = recordAsked("changeOrders");
    const at = id === null ? toOpen() : { kind: "stored" as const, id };
    return at ? { at, n: 0 } : null;
  });
  const setOpened = (next: { readonly at: OpenedChangeOrder; readonly n: number } | null) => {
    lastOpened = next?.at ?? null;
    setOpenedNow(next);
  };
  // Each project's budget in force, to tell which signed change order it takes in; null where the budgets can't be read
  // (the page says nothing about them then).
  const [inForce, setInForce] = useState<ReadonlyMap<string, Step> | null>(null);
  const [chosen, setChosen] = useState<ChangeOrderFilter>("all");
  const sheetsId = useId();
  const sheetsAbout = useAbout();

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

  /** Reads the list; while a change order is open, quietly, so the editor stays as it is. */
  const read = useCallback(
    async (quiet = false) => {
      if (!records) return;
      if (!quiet) setList({ state: "loading" });
      const [got, budgets] = await Promise.all([readChangeOrders(records), budgetsInForce(records)]);
      if (got.state !== "failed" || !quiet) setList(got);
      if (budgets || !quiet) setInForce(budgets);
    },
    [records],
  );
  useEffect(() => {
    void read();
  }, [read]);
  useRecordsNews(() => read(true));

  const open = (at: OpenedChangeOrder) => setOpened({ at, n: (opened?.n ?? 0) + 1 });
  // Back in the browser closes an open one too, to the list (lib/record-history.ts).
  const close = useRecordHistory({
    place: "changeOrders",
    open: opened !== null,
    id: opened?.at.kind === "stored" ? opened.at.id : null,
    show: (id) => open({ kind: "stored", id }),
    close: () => {
      setOpened(null);
      void read(true);
    },
  });
  const writes = mayWrite(role, "change-order");
  const ready = list.state === "ready" ? list : null;

  const rows = useMemo<Row[]>(() => {
    const unsaved = keptChangeOrderDrafts();
    const kept: Row[] = (ready?.kept ?? []).map((k) => {
      const draft = unsaved.get(k.head.id);
      return {
        key: k.head.id,
        opened: { kind: "stored", id: k.head.id },
        project: k.head.project,
        number: k.order.number,
        description: k.order.description,
        revenue: k.figures.cost.plus(k.figures.margin),
        cost: k.figures.cost,
        margin: k.figures.margin,
        status: statusOf(k),
        inBudget:
          k.head.state !== "approved" || inForce === null || k.head.project === null
            ? null
            : (inForce.get(k.head.project)?.budget.changeOrders ?? []).some((x) => x.id === k.head.id),
        unsaved: draft !== undefined,
      };
    });
    const fresh: Row[] = [...unsaved.values()]
      .filter((d) => d.opened.kind === "new")
      .map((d) => {
        const f = changeOrderFigures(d.working.order);
        return {
          key: changeOrderDraftKey(d.opened),
          opened: d.opened,
          project: d.working.project,
          number: d.working.order.number,
          description: d.working.order.description,
          revenue: f.cost.plus(f.margin),
          cost: f.cost,
          margin: f.margin,
          status: d.working.order.state,
          inBudget: null,
          unsaved: true,
        };
      });
    return [...fresh, ...kept].sort(compareChangeOrders);
    // The drafts are read again each time the list is: after the editor closes, it is read quietly.
  }, [ready, inForce]);
  // A filter nothing is in any longer (after reading again) falls back to all.
  const filter: ChangeOrderFilter = rows.some((x) => inChangeOrderFilter(chosen, x.status)) ? chosen : "all";
  const inTab = useMemo(() => rows.filter((x) => inChangeOrderFilter(filter, x.status)), [rows, filter]);
  const inside = useMemo((): FindIn<Row> => {
    const nameOf = (n: string) => `${n} ${projects.find((p) => p.number === n)?.name ?? ""}`.trim();
    return {
      text: (x) => [x.number, x.description, r.status[x.status]],
      amount: (x) => x.revenue.toNumber(),
      facets: [{ key: "project", label: r.columns.project, of: (x) => x.project, name: nameOf }],
    };
  }, [r, projects]);
  const { find, set: setFind, shown } = useFind("change-order-records", inTab, inside, (x) => x.key);
  const nothing = sheets.none && records != null && list.state === "ready" && rows.length === 0;

  if (records === undefined) {
    return (
      <div className={PAGE_BODY}>
        <PageHead title={t.app.changeOrders} />
        <Reading>{r.reading}</Reading>
      </div>
    );
  }
  if (records !== null && opened) {
    return (
      <div className={PAGE_BODY}>
        <ChangeOrderEditor
          key={opened.n}
          t={t}
          lang={lang}
          records={records}
          role={role}
          projects={projects}
          opened={opened.at}
          kept={ready?.kept ?? []}
          listed={ready !== null}
          sheet={sheets.numbers}
          sheetLines={sheets.lines}
          sender={sender}
          inForce={inForce}
          toBudgets={toBudgets}
          close={close}
          changed={(id) => {
            // Saved, a new one is itself from now on: coming back opens it, not a copy not saved yet (the QC of 2026-12-21).
            lastOpened = { kind: "stored", id };
            sayRecord("changeOrders", id);
            void read(true);
          }}
        />
      </div>
    );
  }

  const tiles = look === "tiles";
  const grid = look === "grid";
  const counts = {
    all: rows.length,
    pending: rows.filter((x) => inChangeOrderFilter("pending", x.status)).length,
    signed: rows.filter((x) => inChangeOrderFilter("signed", x.status)).length,
    draft: rows.filter((x) => inChangeOrderFilter("draft", x.status)).length,
    closed: rows.filter((x) => inChangeOrderFilter("closed", x.status)).length,
  } satisfies Record<ChangeOrderFilter, number>;
  const tabs = [
    { key: "all", label: r.filter.all },
    { key: "pending", label: r.filter.pending, title: r.filter.pendingTitle, icon: "signature", tone: "text-ink-2" },
    { key: "signed", label: r.filter.signed, icon: "check", tone: "text-good" },
    { key: "draft", label: r.filter.draft },
    { key: "closed", label: r.filter.closed },
  ] as const;
  const notInBudget = rows.filter((x) => x.inBudget === false).length;
  const totals = changeOrderTotals((ready?.kept ?? []).map((k) => ({ record: k.head.state, order: k.order })));
  // Until there are own change orders, what the Budgetarks say is the page's answer, and the bar is theirs.
  // While they are read, too, so the page doesn't move as they come to nothing.
  const sheetsOnly = records === null || list.state === "loading" || (list.state === "ready" && rows.length === 0 && list.unreadable === 0);
  const finding = <FindBar t={t} rows={inTab} shown={shown.length} inside={inside} find={find} set={setFind} />;
  const startNew = () => open({ kind: "new", key: newId(), working: { order: newChangeOrder(""), project: null } });

  return (
    <div className={PAGE_BODY}>
      <PageHead
        title={t.app.changeOrders}
        info={sheetsOnly && !tiles ? sheets.about : undefined}
        actions={
          <>
            {sheetsOnly ? sheets.actions : null}
            {rows.length > 0 ? (
              // The office's own, as shown: what they are narrowed to applies.
              <ExportButton
                below
                t={t}
                lang={lang}
                words={() => [t.export.changeOrders]}
                report={async () => {
                  const { changeOrderRecordsReport } = await import("../lib/export.ts");
                  const { leftIn, saidLeft } = await import("../lib/grid-left.ts");
                  const left = leftIn("change-order-records", tiles ? rows : inTab, (x) => x.key);
                  return saidLeft(
                    t,
                    "change-order-records",
                    changeOrderRecordsReport(
                      t,
                      left.map((x) => ({
                        project: x.project,
                        name: projects.find((p) => p.number === x.project)?.name ?? "",
                        number: x.number.trim() || r.editor.headingNew,
                        description: x.description.split("\n")[0]?.trim() ?? "",
                        revenue: x.revenue.toFixed(),
                        cost: x.cost.toFixed(),
                        margin: x.margin.toFixed(),
                        status: r.status[x.status],
                        inBudget: x.inBudget === null ? "" : x.inBudget ? r.inBudget : r.notInBudget,
                      })),
                      filter === "all" || tiles ? null : (tabs.find((tab) => tab.key === filter)?.label ?? filter),
                    ),
                  );
                }}
              />
            ) : null}
            {sheetsOnly && sheets.actions === null ? null : lookButton}
            {records !== null && writes ? (
              <Button type="button" size="sm" onClick={startNew}>
                <Icon name="plus" />
                {r.add}
              </Button>
            ) : null}
          </>
        }
      />
      {records === null ? null : list.state === "loading" ? null : list.state === "failed" ? (
        <p className="banner critical" role="alert">
          {failureText(t, list.failure, "change-order")}{" "}
          <button type="button" className={LINK} onClick={() => void read()}>
            {t.app.tryAgain}
          </button>
        </p>
      ) : rows.length === 0 && list.unreadable === 0 ? null : (
        <div className="change-order-records grid gap-4">
          {list.unreadable > 0 ? (
            <p className="banner warning m-0" role="status">
              {list.unreadable === 1 ? r.unreadableOne : fill(r.unreadable, { count: list.unreadable })}
            </p>
          ) : null}
          {rows.length === 0 ? null : (
            <>
              {/* The page's answer, over both lists: the Budgetarks' own stands over theirs, a step down. */}
              <Answer className={cn("change-order-records-say", tiles && "sr-only")}>
                {changeOrderListSays(t, lang, { pending: totals.pending, notInBudget, drafts: counts.draft })}
              </Answer>
              {tiles ? (
                // By stage, those of a kind there are any of: written, with the customer, signed, and out of the running.
                <Stages
                  className="change-record-stages"
                  chosen={filter === "all" ? null : filter}
                  choose={(at) => setChosen(at ?? "all")}
                  showAll={(count) => fill(t.changeOrders.showAll, { count })}
                  stages={(["draft", "pending", "signed", "closed"] as const)
                    .filter((at) => counts[at] > 0)
                    .map((at) => {
                      const of = rows.filter((x) => inChangeOrderFilter(at, x.status));
                      const sum = of.reduce<Dec>((n, x) => n.plus(x.revenue), parseDecimal("0"));
                      return {
                        key: at,
                        name: r.filter[at],
                        ...STAGE[at],
                        dark: at === "pending",
                        value: headlineAmount(lang, sum, sum),
                        items: of.map((row) => {
                          const waits = row.inBudget === false;
                          return {
                            key: row.key,
                            name: projects.find((p) => p.number === row.project)?.name || row.project || "–",
                            colour: colours.get(row.project ?? ""),
                            marked: true,
                            amount: amount(lang, row.revenue).replace(/[,.]00$/, ""),
                            size: Number(row.revenue),
                            what: [row.number.trim() || r.editor.headingNew, row.description.split("\n")[0]?.trim()]
                              .filter(Boolean)
                              .join(" · "),
                            // Its stage says it is a draft, or signed; what it doesn't say is said.
                            warn: waits || row.status === "disputed",
                            note:
                              [
                                at === "closed" || row.status === "disputed" ? r.status[row.status] : null,
                                waits ? r.notInBudget : null,
                                row.unsaved ? r.notSaved : null,
                              ]
                                .filter(Boolean)
                                .join(" · ") || null,
                            go: () => open(row.opened),
                          };
                        }),
                      };
                    })}
                />
              ) : grid ? (
                <Suspense fallback={<GridComing />}>
                  <ChangeRecordsGrid
                    t={t}
                    lang={lang}
                    all={rows.length}
                    colours={colours}
                    tools={
                      <>
                        <FilterTabs label={t.filter.label} tabs={tabs} counts={counts} chosen={filter} choose={setChosen} />
                        {finding}
                      </>
                    }
                    rows={shown.map((x) => ({
                      ...x,
                      name: projects.find((p) => p.number === x.project)?.name || x.project || "–",
                      order: x.number.trim() || r.editor.headingNew,
                      what: x.description.split("\n")[0]?.trim() || null,
                      open: () => open(x.opened),
                    }))}
                  />
                </Suspense>
              ) : (
                <>
                  <Totals t={t} lang={lang} signed={totals.signed} pending={totals.pending} />
                  <Panel as="div" className="overflow-clip">
                    <div className="toolbar flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-border border-b py-2 pr-2 pl-[16px]">
                      <FilterTabs label={t.filter.label} tabs={tabs} counts={counts} chosen={filter} choose={setChosen} />
                      {finding}
                    </div>
                    <table className="change-order-records-table w-full table-fixed border-collapse text-body">
                      <caption className="sr-only">{r.caption}</caption>
                      <thead>
                        <tr>
                          <th scope="col" className={cn(TH, "w-[22%] pl-4", PROJECT_COLUMN)}>
                            {r.columns.project}
                          </th>
                          <th scope="col" className={cn(TH, "@max-[759px]/work:pl-4")}>
                            {r.columns.order}
                          </th>
                          <th scope="col" className={cn(TH, "w-[124px] text-right @max-[520px]/work:w-[104px]")}>
                            {r.columns.revenue}
                          </th>
                          <th scope="col" className={cn(TH, "w-[124px] text-right", COST_COLUMN)}>
                            {r.columns.cost}
                          </th>
                          <th scope="col" className={cn(TH, "w-[124px] text-right", NOT_ON_A_PHONE)}>
                            {r.columns.margin}
                          </th>
                          <th scope="col" className={cn(TH, "w-[150px] @max-[520px]/work:w-[112px]")}>
                            {r.columns.status}
                          </th>
                        </tr>
                      </thead>
                      <tbody className="[&>tr+tr>*]:border-border [&>tr+tr>*]:border-t">
                        {shown.map((row) => (
                          // The whole row opens the change order; its number stays the button the keyboard and a screen
                          // reader use.
                          <tr
                            key={row.key}
                            data-status={row.status}
                            onClick={() => open(row.opened)}
                            className="cursor-pointer hover:bg-hover"
                          >
                            <td className={cn(TD, "pl-4", PROJECT_COLUMN)}>
                              {/* The project's number quieter than its name, as the Budgetarks' list below has it. */}
                              {row.project === null ? (
                                "–"
                              ) : (
                                <>
                                  <span className="mr-1 text-ink-3 tabular-nums">{row.project}</span>{" "}
                                  {projects.find((p) => p.number === row.project)?.name ?? ""}
                                </>
                              )}
                            </td>
                            <th scope="row" className={cn(TD, "text-left font-normal @max-[759px]/work:pl-4")}>
                              <button
                                type="button"
                                className="row-link cursor-pointer border-0 bg-transparent p-0 text-left font-medium text-ink decoration-[var(--line-strong)] underline-offset-[3px] hover:underline"
                                onClick={(ev) => {
                                  ev.stopPropagation();
                                  open(row.opened);
                                }}
                              >
                                {row.number.trim() === "" ? r.editor.headingNew : row.number}
                              </button>
                              {row.project === null ? null : (
                                <span className={PROJECT_LINE}>
                                  <span className="sr-only">{r.columns.project}: </span>
                                  <span className="tabular-nums">{row.project}</span>{" "}
                                  {projects.find((p) => p.number === row.project)?.name ?? ""}
                                </span>
                              )}
                              <span className="block truncate text-note text-ink-3">
                                {row.description.split("\n")[0]?.trim() || r.noDescription}
                              </span>
                            </th>
                            <td className={cn(TD, "text-right tabular-nums")}>{amount(lang, row.revenue)}</td>
                            <td className={cn(TD, "text-right tabular-nums", COST_COLUMN)}>{amount(lang, row.cost)}</td>
                            <td
                              className={cn(
                                TD,
                                "text-right tabular-nums",
                                NOT_ON_A_PHONE,
                                row.margin.isNegative() ? "text-bad" : undefined,
                              )}
                            >
                              {amount(lang, row.margin)}
                            </td>
                            <td className={cn(TD, row.status === "signed" ? "text-good" : "text-ink-2")}>
                              <span className="inline-flex items-center gap-1.5">
                                {row.status === "signed" ? <Icon name="check" size={15} /> : null}
                                {row.status === "disputed" ? <Icon name="attention" size={15} className="text-bad" /> : null}
                                {r.status[row.status]}
                              </span>
                              {row.inBudget === null ? null : (
                                <span className={cn("block text-note", row.inBudget ? "text-ink-3" : "text-warn")}>
                                  {row.inBudget ? r.inBudget : r.notInBudget}
                                </span>
                              )}
                              {row.unsaved ? <span className="block text-note text-ink-3">{r.notSaved}</span> : null}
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
        </div>
      )}
      {nothing ? (
        <Panel>
          {writes ? (
            <EmptyPlace icon="signature" says={r.noneWrite}>
              <AddFiles t={t} />
            </EmptyPlace>
          ) : (
            <EmptyForRole t={t} icon="signature" says={r.none} who="run" />
          )}
        </Panel>
      ) : sheets.none && !sheetsOnly ? null : ( // A firm with no Budgetark isn't shown the place of one.
        <section
          aria-labelledby={records === null ? undefined : sheetsId}
          className={sheetsOnly ? "flex flex-col [&>.change-orders-say]:-order-1" : "mt-8 [&_.change-orders-say]:text-lead"}
        >
          {records === null ? null : sheetsOnly ? (
            // None is written in Omnie yet: the page's answer leads, and whose these are heads the list under it.
            <h2 id={sheetsId} className="m-0 mb-3 font-semibold text-title text-ink tracking-[-0.01em]">
              {r.sheets}
            </h2>
          ) : (
            <header className="mb-3 flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
              <div className="grid min-w-0 gap-1">
                <div className="flex items-center gap-1.5">
                  <h2 id={sheetsId} className="m-0 font-semibold text-title text-ink tracking-[-0.01em]">
                    {r.sheets}
                  </h2>
                  <AboutButton about={sheetsAbout} of={sheetsId} />
                </div>
                <AboutText about={sheetsAbout}>{sheets.about}</AboutText>
              </div>
              {sheets.actions}
            </header>
          )}
          {sheets.body}
        </section>
      )}
      {records !== null && list.state === "loading" ? <Reading className="mt-4">{r.reading}</Reading> : null}
    </div>
  );
}

const ratioOf = (lang: Lang, total: ChangeOrderTotal): string | null =>
  total.revenue.isZero() ? null : formatPercent(lang, total.margin.dividedBy(total.revenue).times(100).toDecimalPlaces(4).toFixed(), 1);

/** What is signed (sold) and what waits for the customer, each in total. */
function Totals({ t, lang, signed, pending }: { t: DesktopUi; lang: Lang; signed: ChangeOrderTotal; pending: ChangeOrderTotal }) {
  const r = t.changeOrderRecords;
  // How many, and what they cost; for none, nothing to say.
  const noteOf = (total: ChangeOrderTotal) =>
    total.count === 0
      ? null
      : fill(r.totalNote, {
          count: total.count === 1 ? r.countOne : fill(r.count, { count: total.count }),
          cost: amount(lang, total.cost),
        });
  const ratio = ratioOf(lang, signed);
  return (
    <KpiStrip label={r.figures} className="mb-0 grid-cols-3 @max-[900px]/work:grid-cols-3 @max-[560px]/work:grid-cols-1">
      <Key label={r.signedTotal} value={money(lang, signed.revenue)} note={noteOf(signed)} />
      <Key
        label={r.marginTotal}
        value={money(lang, signed.margin)}
        note={signed.count === 0 ? null : ratio === null ? r.noRatio : fill(r.marginNote, { ratio })}
      />
      <Key label={r.pendingTotal} value={money(lang, pending.revenue)} note={noteOf(pending)} />
    </KpiStrip>
  );
}
