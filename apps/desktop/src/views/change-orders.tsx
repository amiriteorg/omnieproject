import { type Dec, parseDecimal } from "@omnie/finance";
import { type DesktopUi, fill, formatAmount, type Lang } from "@omnie/localization";
import { type ReactNode, Suspense, useMemo, useState } from "react";
import type { Loaded } from "../app.tsx";
import { DoneBar } from "../components/done-bar.tsx";
import { AddFiles, EmptyPlace } from "../components/empty-place.tsx";
import { FilterTabs } from "../components/filter-tabs.tsx";
import { FindBar } from "../components/find-bar.tsx";
import { GridComing } from "../components/grid-coming.tsx";
import { LookPicker } from "../components/look-button.tsx";
import { Answer, EMPTY, PAGE_BODY, PageHead, TD, TH } from "../components/page.tsx";
import { PANEL_FOOT, Panel, Reading } from "../components/panel.tsx";
import { PICK_AT, PICK_CELL, PickBar, PickBox, pickCell, pickedRow } from "../components/pick.tsx";
import { Short } from "../components/short.tsx";
import { OUTLINE, type StageOf, Stages } from "../components/stages.tsx";
import { useDone } from "../components/use-done.ts";
import { ExportButton } from "../components.tsx";
import { Icon } from "../icons.tsx";
import {
  changeOrdersSay,
  type Entry,
  type Filter,
  gather,
  inFilter,
  invoicedText,
  labelOf,
  type Need,
  type Register,
  readInFull,
  sheetNumbers,
  signedText,
  totals,
} from "../lib/change-orders.ts";
import { headlineAmount, headlineMoney } from "../lib/finances.ts";
import type { FindIn } from "../lib/find.ts";
import type { SheetValue } from "../lib/ipc.ts";
import { useLook } from "../lib/look.ts";
import { type Begun, pressRow, usePicked } from "../lib/picked.ts";
import { projectColours } from "../lib/project-colours.ts";
import { useFind } from "../lib/use-find.ts";
import { cn } from "../lib/utils.ts";
// A type only: the project's page's way to Budgetter.
import type { ToBudgets } from "./project-budget.tsx";
import { retryable } from "./retryable.ts";
import { OPEN_PART } from "./subcontracts-chart.tsx";
import { Note } from "./to-fix.tsx";

// Where the organization's records can be had (the web build and the demo), the change orders kept in Omnie lead the page
// (module 4, change-order-records.tsx), loaded only there: the desktop's chunk doesn't carry them.
const ChangeOrderRecordsPage = retryable(() => import("./change-order-records.tsx").then((m) => ({ default: m.ChangeOrderRecordsPage })));

/** The grid, loaded when it is shown: a phone never asks for it. */
const ChangeSheetsGrid = retryable(() => import("./change-orders-grid.tsx").then((m) => ({ default: m.ChangeSheetsGrid })));

// Tillæg: every change order the Budgetarks hold, across the projects, what needs attention first: the ones marked
// unsigned, then the others not invoiced in full (lib/change-orders.ts). A project's name opens its page. Read from the
// sheets only; nothing is written or sent anywhere. Where the organization keeps change orders in Omnie, they come first,
// and this list follows under its own heading.

/** A table head: Ink 3, 12.5px, a hairline under them, as the list's are. */
// No column for a date: the sheet gives a change order none, which the page's ⓘ says once rather than every row saying
// "Ingen dato i arket" (the audit of 2026-12-21, sales 10). The export keeps its Dato column: its columns are a file
// format.

/** A count of change orders, in words. */
const counted = (t: DesktopUi, count: number) => (count === 1 ? t.changeOrders.countOne : fill(t.changeOrders.count, { count }));

/** An amount that isn't one, said why. */
function amountWhy(t: DesktopUi, v: SheetValue): string | null {
  return v.state === "amount" ? null : t.changeOrders.amountWhy[v.state];
}

/** What the page says under the list: the sheets it can't list fully or at all, the files that couldn't be read, and
 * where all this is from. */
export function registerNotes(t: DesktopUi, register: Register, files: number): string[] {
  const name = (r: { number: string; name: string }) => `${r.number} ${r.name}`.trim();
  const none = register.none.map(name).join(", ");
  return [
    ...(register.none.length === 0
      ? []
      : [fill(register.none.length === 1 ? t.changeOrders.noneOne : t.changeOrders.none, { count: register.none.length, projects: none })]),
    ...(register.notCarried.length === 0
      ? []
      : [
          register.notCarried.length === 1
            ? t.changeOrders.notCarriedOne
            : fill(t.changeOrders.notCarried, { count: register.notCarried.length }),
        ]),
    ...register.more.map(({ row, count }) =>
      fill(count === 1 ? t.changeOrders.moreOne : t.changeOrders.more, { project: name(row), count }),
    ),
    ...register.rowsUnread.map((row) => fill(t.changeOrders.rowsUnread, { project: name(row) })),
    ...register.unreconciled.map(({ row, why }) =>
      fill(why === "mismatch" ? t.changeOrders.unreconciled : t.changeOrders.unchecked[why], { project: name(row) }),
    ),
    ...(files === 0 ? [] : [files === 1 ? t.toFix.filesOne : fill(t.toFix.files, { count: files })]),
  ];
}

const STAGES = ["unsigned", "not-invoiced", "invoiced-unknown", "settled"] as const satisfies readonly Need[];
/** How each stage looks, in the colours a payment plan has (views/rate-track.tsx). */
const STAGE: Readonly<Record<Need, Pick<StageOf<Need>, "icon" | "tone" | "bar">>> = {
  unsigned: { icon: "signature", tone: "warn", bar: "bg-[var(--amber)]" },
  "not-invoiced": { icon: "pending", tone: "plain", bar: cn("[--part:var(--series-invoiced)]", OPEN_PART) },
  "invoiced-unknown": { icon: "attention", tone: "warn", bar: OUTLINE },
  settled: { icon: "check", tone: "out", bar: "bg-series-invoiced" },
};

/** A change order's own: the sheet it is in, and its cell. */
const keyOf = (e: Entry) => `${e.row.key} ${e.order.cell}`;

/** Whether it is invoiced, in a word or two: the list's own column says it in full. */
function invoicedShort(t: DesktopUi, lang: Lang, e: Entry): string {
  const w = t.changeOrders.tiles;
  const { state } = e.invoiced;
  return state === "yes" ? w.invoiced : state === "no" ? w.notInvoiced : state === "unknown" ? w.unknown : invoicedText(t, lang, e);
}

export function ChangeOrdersView({
  t,
  lang,
  loaded,
  open,
  toSources,
  records = null,
}: {
  t: DesktopUi;
  lang: Lang;
  loaded: Loaded;
  open: (key: string) => void;
  /** Goes to Kilder, from the note on the files that couldn't be used. */
  toSources: () => void;
  /** Where the organization's change orders can be had: whose (the portal session's organization, null in the demo), who
   * is asking, and the projects they are named by. Null in the desktop app. */
  records?: {
    readonly orgId: string | null;
    readonly waiting: boolean;
    readonly role: string | null;
    readonly projects: readonly { readonly number: string; readonly name: string }[];
    /** The way to Budgetter, for a revision that takes a signed change order in. */
    readonly toBudgets: ToBudgets;
    /** The organization's name: who a change order is from. */
    readonly sender: string;
  } | null;
}) {
  const projects = loaded.data?.projects;
  const problems = loaded.data?.files.problems;
  const register = useMemo(() => gather(projects ?? [], problems ?? []), [projects, problems]);
  const total = useMemo(() => totals(register), [register]);
  const says = changeOrdersSay(t, lang, total);
  const unknown = [total.unsigned, total.notInvoiced, total.invoicedUnknown].map((x) => x.amount).find((x) => x.state === "unknown");
  const why = unknown?.state === "unknown" ? t.changeOrders.totalWhy[unknown.why] : null;
  const files = loaded.data?.files.problems.length ?? 0;
  // What couldn't be read is said under the list; that a sheet simply has none, only in the export.
  const notes = registerNotes(t, { ...register, none: [] }, files);
  const [chosen, setChosen] = useState<Filter>("all");
  const [look, setLook] = useLook("change-orders", true);
  const colours = useMemo(() => projectColours((projects ?? []).map((p) => p.number)), [projects]);
  const counts = useMemo(() => {
    const count = (f: Filter) => register.entries.filter((e) => inFilter(f, e)).length;
    return { all: count("all"), unsigned: count("unsigned"), "not-invoiced": count("not-invoiced") } satisfies Record<Filter, number>;
  }, [register]);
  // A filter nothing is in any longer (after reading again) falls back to all.
  const filter: Filter = counts[chosen] > 0 ? chosen : "all";
  const inside = useMemo(
    (): FindIn<Entry> => ({
      text: (e) => [e.order.label, invoicedShort(t, lang, e)],
      amount: (e) => (e.order.amount.state === "amount" ? Number(e.order.amount.amount) : null),
      facets: [
        {
          key: "project",
          label: t.changeOrders.project,
          of: (e) => e.row.number,
          name: (n) => `${n} ${(projects ?? []).find((p) => p.number === n)?.name ?? ""}`.trim(),
        },
      ],
    }),
    [t, lang, projects],
  );
  const inTab = useMemo(() => register.entries.filter((e) => inFilter(filter, e)), [register, filter]);
  const { find, set: setFind, shown } = useFind("change-orders", inTab, inside, keyOf);
  const begun = useState(false);
  const tabs = [
    { key: "all", label: t.changeOrders.all },
    { key: "unsigned", label: t.changeOrders.unsigned, title: t.changeOrders.unsignedTitle, icon: "signature", tone: "text-ink-2" },
    { key: "not-invoiced", label: t.changeOrders.notInvoiced, title: t.changeOrders.notInvoicedTitle, icon: "pending", tone: "text-ink-2" },
  ] as const;
  // As tiles they stand by stage: what each needs. Whether some are invoiced is a stage only where nobody can say.
  const [settled, setSettled] = useState<Need | null>(null);
  const inStage = (at: Need) => register.entries.filter((e) => e.need === at);
  const stages = STAGES.filter((at) => at !== "invoiced-unknown" || inStage(at).length > 0);
  const stage: Need | null = filter !== "all" ? filter : settled !== null && inStage(settled).length > 0 ? settled : null;
  /** What a stage's come to; null where one's amount isn't known, or a sheet can't be read in full: never a sum short of what they hold. */
  const worth = (at: Need): Dec | null => {
    const figure = at === "unsigned" ? total.unsigned : at === "not-invoiced" ? total.notInvoiced : null;
    if (figure) return figure.amount.state === "known" ? parseDecimal(figure.amount.amount) : null;
    return inStage(at).reduce<Dec | null>(
      (n, { order: { amount } }) => (n === null || amount.state !== "amount" ? null : n.plus(parseDecimal(amount.amount))),
      parseDecimal("0"),
    );
  };
  const all = register.entries.length;
  const numbers = useMemo(
    () => new Map((projects ?? []).map((p) => [p.number, sheetNumbers((p.plan?.changeOrders?.items ?? []).map((o) => o.label))])),
    [projects],
  );
  // The lines of each project's Budgetark that have a number: offered on a new change order where Omnie has no budget of it.
  const lines = useMemo(
    () =>
      new Map(
        (projects ?? []).map((p) => [
          p.number,
          (p.plan?.finances?.groups ?? []).flatMap((g) => g.lines.flatMap((l) => (l.number ? [{ number: l.number, name: l.name }] : []))),
        ]),
      ),
    [projects],
  );
  const anySheet = (projects ?? []).some((p) => p.plan !== null);

  const tiles = look === "tiles";
  const grid = look === "grid";
  const lookButton = <LookPicker t={t} look={look} set={setLook} />;
  const exportButton =
    all > 0 ? (
      // The change orders as shown: the filter applies.
      <ExportButton
        below
        t={t}
        lang={lang}
        words={() => [t.export.changeOrders]}
        report={async () => {
          // The export's code loads when it is asked for, not with the page.
          const { changeOrdersReport, onlySome } = await import("../lib/export.ts");
          const only = onlySome(t, {
            filter: filter === "all" ? null : (tabs.find((tab) => tab.key === filter)?.label ?? filter),
            query: "",
            shown: shown.length,
            all,
          });
          const { leftIn, saidLeft } = await import("../lib/grid-left.ts");
          const rows = leftIn("change-orders", shown, keyOf);
          return saidLeft(
            t,
            "change-orders",
            changeOrdersReport(t, lang, rows, [...only, ...registerNotes(t, register, files), t.changeOrders.note]),
          );
        }}
      />
    ) : null;
  const listing = (
    <>
      {!loaded.data ? null : all === 0 ? (
        // None is said only where every sheet was read, and in full; otherwise the notes say what couldn't be.
        readInFull(register) && !anySheet ? (
          <Panel>
            <EmptyPlace icon="folder" says={t.toFix.noSheets}>
              <AddFiles t={t} />
            </EmptyPlace>
          </Panel>
        ) : (
          <p className={EMPTY}>{readInFull(register) ? t.changeOrders.nothing : t.changeOrders.nothingRead}</p>
        )
      ) : (
        <>
          {says === null ? null : <Answer className={cn("change-orders-say", tiles && "sr-only")}>{says}</Answer>}
          {tiles ? (
            <Stages
              className="change-stages"
              chosen={stage}
              choose={(at) => {
                const list = at === "unsigned" || at === "not-invoiced" ? at : null;
                setChosen(list ?? "all");
                setSettled(list === null ? at : null);
              }}
              showAll={(count) => fill(t.changeOrders.showAll, { count })}
              stages={stages.map((at) => {
                const items = inStage(at);
                const sum = worth(at);
                const w = t.changeOrders.tiles;
                return {
                  key: at,
                  ...STAGE[at],
                  dark: at === "unsigned" && items.length > 0,
                  name: { unsigned: w.unsigned, "not-invoiced": w.notInvoiced, "invoiced-unknown": w.unknown, settled: w.invoiced }[at],
                  // Where one amount isn't known, how many they are: never a sum short of what the sheets hold.
                  value: sum === null ? items.length : headlineAmount(lang, sum, sum),
                  items: items.map((e) => {
                    const why = amountWhy(t, e.order.amount);
                    const of = e.order.amount.state === "amount" ? e.order.amount.amount : null;
                    // Its stage says how it stands: only what that leaves out is said.
                    const partly = at === "not-invoiced" && e.invoiced.state === "partly";
                    return {
                      key: keyOf(e),
                      name: e.row.name || e.row.number,
                      colour: colours.get(e.row.number),
                      marked: true,
                      amount:
                        of === null ? (
                          "–"
                        ) : (
                          <span className={cn(of.startsWith("-") && "text-bad")}>
                            {formatAmount(lang, of)
                              .replace(/^-/, "\u2212")
                              .replace(/[,.]00$/, "")}
                          </span>
                        ),
                      size: of === null ? null : Number(of),
                      // The stage says it is unsigned: not twice.
                      what: labelOf(e),
                      warn: why !== null,
                      note: why ?? (partly ? invoicedShort(t, lang, e) : null),
                      go: () => open(e.row.key),
                    };
                  }),
                };
              })}
            />
          ) : grid ? (
            <Suspense fallback={<GridComing />}>
              <ChangeSheetsGrid
                t={t}
                lang={lang}
                entries={shown}
                all={all}
                colours={colours}
                invoiced={(e) => invoicedShort(t, lang, e)}
                why={(e) => amountWhy(t, e.order.amount)}
                open={open}
                tools={<FilterTabs label={t.filter.label} tabs={tabs} counts={counts} chosen={filter} choose={setChosen} />}
              />
            </Suspense>
          ) : (
            <>
              <Sheets
                t={t}
                lang={lang}
                entries={shown}
                open={open}
                begun={begun}
                short={why}
                left={shown.length === inTab.length && filter !== "unsigned" ? worth("not-invoiced") : null}
                tools={
                  <>
                    <FilterTabs label={t.filter.label} tabs={tabs} counts={counts} chosen={filter} choose={setChosen} />
                    <FindBar
                      t={t}
                      rows={inTab}
                      shown={shown.length}
                      inside={inside}
                      find={find}
                      set={setFind}
                      pick={begun}
                      className="@min-[900px]/work:max-w-[60%] @max-[899px]/work:w-full"
                    />
                  </>
                }
              />
            </>
          )}
        </>
      )}
      {loaded.data && notes.length > 0 ? (
        <footer className={cn(PANEL_FOOT, "border-t-0 px-0")}>
          {notes.map((note) => (
            <Note key={note} t={t} note={note} toSources={toSources} />
          ))}
        </footer>
      ) : null}
    </>
  );

  if (records) {
    return (
      <section className="view change-orders">
        <Suspense
          fallback={
            <div className={PAGE_BODY}>
              <PageHead title={t.app.changeOrders} />
              <Reading>{t.changeOrderRecords.reading}</Reading>
            </div>
          }
        >
          <ChangeOrderRecordsPage
            t={t}
            lang={lang}
            orgId={records.orgId}
            waiting={records.waiting}
            role={records.role}
            projects={records.projects}
            toBudgets={records.toBudgets}
            sender={records.sender}
            sheets={{
              about: t.changeOrders.note,
              actions: exportButton,
              body: listing,
              numbers,
              lines,
              none: loaded.data !== null && all === 0 && !anySheet && readInFull(register),
            }}
            look={look}
            lookButton={lookButton}
            colours={colours}
          />
        </Suspense>
      </section>
    );
  }
  return (
    <section className="view change-orders">
      <div className={PAGE_BODY}>
        <PageHead
          title={t.app.changeOrders}
          info={t.changeOrders.note}
          actions={
            <>
              {exportButton}
              {all > 0 ? lookButton : null}
            </>
          }
        />
        {listing}
      </div>
    </section>
  );
}

/** Every change order in one line, and what several of them come to. */
function Sheets({
  t,
  lang,
  entries,
  open,
  begun,
  tools,
  short,
  left,
}: {
  t: DesktopUi;
  lang: Lang;
  entries: readonly Entry[];
  open: (key: string) => void;
  begun: Begun;
  tools: ReactNode;
  /** Why what they come to isn't known: a sheet holds more than the list, or can't be reconciled. */
  short: string | null;
  /** What is left to invoice of all of them, where they are all shown or the tab asks for it; null where it isn't known. */
  left: Dec | null;
}) {
  const w = t.changeOrders;
  const picked = usePicked(entries.map(keyOf), begun);
  const { hand, say } = useDone();
  const of = entries.filter((e) => picked.has(keyOf(e)));
  // One whose amount isn't known leaves the sum out: never a sum short of them.
  const sumOf = (some: readonly Entry[]) =>
    some.reduce<Dec | null>(
      (n, { order: { amount } }) => (n === null || amount.state !== "amount" ? null : n.plus(parseDecimal(amount.amount))),
      parseDecimal("0"),
    );
  const sum = sumOf(of);
  const whole = short === null ? sumOf(entries) : null;
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: the keys are for the rows' own buttons in it.
    <div onKeyDown={picked.keys}>
      <Panel as="div" className="change-order-list overflow-clip">
        <div className="toolbar flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-border border-b py-2 pr-2 pl-[16px]">
          {tools}
        </div>
        {/* A fixed layout, always its panel's width: the project and the amounts have widths of their own, the
          change order's text the rest; long words break rather than push it wider. */}
        <table className="change-order-table w-full table-fixed border-collapse text-body">
          <caption className="sr-only">{w.caption}</caption>
          <thead>
            <tr>
              <th scope="col" className={cn(TH, PICK_CELL, "change-project w-[20%] @min-[1000px]/work:w-[26%]")} {...pickCell(picked)}>
                {w.project}
              </th>
              <th scope="col" className={cn(TH, "change-head")}>
                {w.change}
              </th>
              <th scope="col" className={cn(TH, "w-[136px] text-right")}>
                {w.amount}
              </th>
              <th scope="col" className={cn(TH, "w-[100px] @min-[1000px]/work:w-[116px]")}>
                {w.signed}
              </th>
              <th scope="col" className={cn(TH, "w-[19%] @min-[900px]/work:w-[13%]")}>
                {w.invoiced}
              </th>
            </tr>
          </thead>
          <tbody className="[&>tr+tr>*]:border-border [&>tr+tr>*]:border-t">
            {entries.map((e) => {
              const why = amountWhy(t, e.order.amount);
              const label = labelOf(e);
              const key = keyOf(e);
              const { state } = e.invoiced;
              return (
                // The whole row opens the project, as a row of Projekter does; its name stays the button the
                // keyboard and a screen reader use (the QA run of 2026-12-18 found the row doing nothing).
                <tr
                  key={key}
                  data-pick={key}
                  onClick={pressRow(picked, key, () => open(e.row.key))}
                  className={cn(`need-${e.need} cursor-pointer`, pickedRow(picked, key))}
                >
                  <td className={cn(TD, PICK_CELL)} {...pickCell(picked)}>
                    <PickBox t={t} picked={picked} id={key} name={label} className={PICK_AT} />
                    <button
                      type="button"
                      className="row-link cursor-pointer border-0 bg-transparent p-0 text-left font-medium text-ink decoration-[var(--line-strong)] underline-offset-[3px] hover:underline"
                    >
                      <span className="number mr-1 text-ink-3 tabular-nums">{e.row.number}</span> {e.row.name}
                    </button>
                  </td>
                  {/* Where it is in the sheet, for who looks it up there: under the pointer. */}
                  <th scope="row" className={cn(TD, "text-left font-normal")} title={fill(t.project.cell, { cell: e.order.cell })}>
                    <span className="change-label">{label}</span>
                  </th>
                  <td className={cn(TD, "change-amount text-right font-medium text-ink tabular-nums")}>
                    {why === null && e.order.amount.state === "amount" ? (
                      // A deduction in red, written whole with a true minus.
                      <span className={e.order.amount.amount.startsWith("-") ? "neg text-bad" : undefined}>
                        {formatAmount(lang, e.order.amount.amount).replace(/^-/, "\u2212")}
                      </span>
                    ) : (
                      <span className="missing font-normal text-ink-3">{why}</span>
                    )}
                  </td>
                  <td
                    className={cn(TD, "change-signed", e.order.signed ? "text-ink-3" : "font-medium text-warn")}
                    data-label={w.signed}
                    title={signedText(t, e)}
                  >
                    {/* The one thing to act on in the list, marked as such: the pen, in amber. The sheet never says one is
                        signed, so the rest have no tick. */}
                    {e.order.signed ? (
                      <Short said={signedText(t, e)}>–</Short>
                    ) : (
                      <>
                        <Icon name="signature" size={15} className="mr-1.5 inline align-[-3px]" />
                        {signedText(t, e)}
                      </>
                    )}
                  </td>
                  <td
                    className={cn(TD, "change-invoiced", state === "unknown" || state === "nothing" ? "text-ink-3" : undefined)}
                    data-label={w.invoiced}
                    title={state === "yes" || state === "no" ? undefined : invoicedText(t, lang, e)}
                  >
                    {state === "yes" ? (
                      <Short said={w.yes} icon="check" className="text-good" />
                    ) : state === "partly" ? (
                      <Short said={invoicedText(t, lang, e)}>{formatAmount(lang, e.invoiced.invoiced)}</Short>
                    ) : state === "unknown" ? (
                      <Short said={invoicedText(t, lang, e)}>{w.unknown}</Short>
                    ) : (
                      invoicedText(t, lang, e)
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
          {/* What those shown come to: a tab or a filter above says of which. One whose amount isn't known leaves it out. */}
          {entries.length > 1 ? (
            <tfoot>
              <tr className="change-total border-border border-t">
                <th scope="row" colSpan={2} className={cn(TD, "text-left font-normal text-ink-3 tabular-nums")}>
                  {counted(t, entries.length)}
                </th>
                <td className={cn(TD, "text-right font-semibold text-ink tabular-nums")}>
                  {whole === null ? (
                    <Short said={short ?? t.changeOrders.totalWhy["amount-unreadable"]}>–</Short>
                  ) : (
                    formatAmount(lang, whole.toFixed()).replace(/^-/, "\u2212")
                  )}
                </td>
                <td colSpan={2} className={cn(TD, "text-ink-3 tabular-nums")}>
                  {left === null || left.isZero() ? null : `${w.notInvoiced}: ${formatAmount(lang, left.toFixed())}`}
                </td>
              </tr>
            </tfoot>
          ) : null}
        </table>
        {entries.length === 0 ? <p className={cn(EMPTY, "m-0 p-5")}>{t.find.none}</p> : null}
      </Panel>
      <PickBar
        t={t}
        picked={picked}
        of={entries.length}
        sum={sum === null || of.length === 0 ? null : headlineMoney(lang, sum)}
        actions={[
          {
            key: "export",
            icon: "export",
            label: t.find.export,
            run: () =>
              void Promise.all([import("../lib/export.ts"), import("../lib/save-report.ts")])
                .then(([x, y]) => y.saveReport(t, [t.export.changeOrders], x.changeOrdersReport(t, lang, of, [w.note])))
                .then((said) => (said ? say(said) : undefined)),
          },
        ]}
      />
      <DoneBar t={t} hand={hand} />
    </div>
  );
}
