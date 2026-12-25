import { parseDecimal } from "@omnie/finance";
import { type DesktopUi, fill, formatAmount, formatMoney, type Lang } from "@omnie/localization";
import { Suspense, useMemo, useState } from "react";
import type { Loaded } from "../app.tsx";
import { AddFiles, EmptyPlace } from "../components/empty-place.tsx";
import { FilterTabs } from "../components/filter-tabs.tsx";
import { GridComing } from "../components/grid-coming.tsx";
import { LookPicker } from "../components/look-button.tsx";
import { Answer, EMPTY, PAGE_BODY, PageHead, TD, TH } from "../components/page.tsx";
import { KpiStrip, PANEL_FOOT, Panel, Reading } from "../components/panel.tsx";
import { CARDS, CardTile, CountTile, LEAD, SplitBar } from "../components/record-tiles.tsx";
import { StateChip } from "../components/state-chip.tsx";
import { ExportButton, Kpi, Money } from "../components.tsx";
import { Icon } from "../icons.tsx";
import {
  changeOrdersSay,
  type Filter,
  gather,
  inFilter,
  invoicedText,
  type Register,
  readInFull,
  sheetNumbers,
  signedText,
  type Total,
  totals,
} from "../lib/change-orders.ts";
import { headlineMoney } from "../lib/finances.ts";
import type { SheetValue } from "../lib/ipc.ts";
import { useLook } from "../lib/look.ts";
import { projectColours } from "../lib/project-colours.ts";
import { perProject } from "../lib/tile-sums.ts";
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

function Figures({ t, lang, total }: { t: DesktopUi; lang: Lang; total: ReturnType<typeof totals> }) {
  // A total not known says why in the register's own words, with how many it would count.
  const kpi = (label: string, figure: Total, notes: readonly string[]) =>
    figure.amount.state === "known" ? (
      <Kpi
        t={t}
        lang={lang}
        label={label}
        figure={{ state: "known", amount: figure.amount.amount, source: "budgetark" }}
        notes={[counted(t, figure.count), ...notes]}
      />
    ) : (
      <Kpi
        t={t}
        lang={lang}
        label={label}
        figure={{ state: "missing", reason: "incomplete" }}
        notes={[]}
        missingWhy={`${counted(t, figure.count)} · ${t.changeOrders.totalWhy[figure.amount.why]}`}
      />
    );
  return (
    <KpiStrip label={t.changeOrders.figures} className="mt-6 grid-cols-3 @max-[900px]/work:grid-cols-3 @max-[560px]/work:grid-cols-1">
      {kpi(t.changeOrders.unsignedTotal, total.unsigned, [])}
      {kpi(t.changeOrders.notInvoicedTotal, total.notInvoiced, [t.changeOrders.notInvoicedIs])}
      {/* Only where there is one: nought of them is nothing to look at. */}
      {total.invoicedUnknown.count === 0 && total.invoicedUnknown.amount.state === "known"
        ? null
        : kpi(t.changeOrders.invoicedUnknownTotal, total.invoicedUnknown, [])}
    </KpiStrip>
  );
}

/** Whether it is invoiced, in a word or two: the list's own column says it in full. */
function invoicedShort(t: DesktopUi, lang: Lang, e: Register["entries"][number]): string {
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
  const files = loaded.data?.files.problems.length ?? 0;
  const notes = registerNotes(t, register, files);
  const [chosen, setChosen] = useState<Filter>("all");
  const [look, setLook] = useLook("change-orders", true);
  const colours = useMemo(() => projectColours((projects ?? []).map((p) => p.number)), [projects]);
  const counts = useMemo(() => {
    const count = (f: Filter) => register.entries.filter((e) => inFilter(f, e)).length;
    return { all: count("all"), unsigned: count("unsigned"), "not-invoiced": count("not-invoiced") } satisfies Record<Filter, number>;
  }, [register]);
  // A filter nothing is in any longer (after reading again) falls back to all.
  const filter: Filter = counts[chosen] > 0 ? chosen : "all";
  const shown = register.entries.filter((e) => inFilter(filter, e));
  const tabs = [
    { key: "all", label: t.changeOrders.all },
    { key: "unsigned", label: t.changeOrders.unsigned, title: t.changeOrders.unsignedTitle, icon: "signature", tone: "text-ink-2" },
    { key: "not-invoiced", label: t.changeOrders.notInvoiced, title: t.changeOrders.notInvoicedTitle, icon: "pending", tone: "text-ink-2" },
  ] as const;
  // All of them as one bar, in the colours a payment plan has (views/rate-track.tsx): only where every amount is known.
  const kroner = (figure: Total) => (figure.amount.state === "known" ? Number(figure.amount.amount) : null);
  const amounts = register.entries.map((e) => (e.order.amount.state === "amount" ? Number(e.order.amount.amount) : null));
  const [unsignedSum, openSum, unknownSum] = [kroner(total.unsigned), kroner(total.notInvoiced), kroner(total.invoicedUnknown)];
  const invoicedSum = amounts.reduce<number>((n, a) => n + (a ?? 0), 0) - (unsignedSum ?? 0) - (openSum ?? 0);
  const split =
    unsignedSum === null || openSum === null || unknownSum !== 0 || amounts.some((a) => a === null || a < 0)
      ? []
      : [
          { key: "unsigned", size: unsignedSum, look: "bg-[var(--amber)]", name: t.changeOrders.tiles.unsigned },
          {
            key: "not-invoiced",
            size: openSum,
            look: cn("[--part:var(--series-invoiced)]", OPEN_PART),
            name: t.changeOrders.tiles.notInvoiced,
          },
          {
            key: "invoiced",
            size: invoicedSum,
            look: "bg-series-invoiced",
            // The one of the three no tile says the amount of.
            name: `${t.changeOrders.tiles.invoiced} ${headlineMoney(lang, parseDecimal(invoicedSum.toFixed(2)))}`,
          },
        ];
  const inProjects = new Set(register.entries.map((e) => e.row.key)).size;
  const all = register.entries.length;
  const summary =
    all === 0
      ? null
      : [
          all === 1
            ? t.changeOrders.summaryOne
            : fill(inProjects === 1 ? t.changeOrders.summaryOneProject : t.changeOrders.summary, { count: all, projects: inProjects }),
          counts.unsigned > 0 ? fill(t.changeOrders.summaryUnsigned, { count: counts.unsigned }) : null,
          counts["not-invoiced"] > 0 ? fill(t.changeOrders.summaryNotInvoiced, { count: counts["not-invoiced"] }) : null,
        ]
          .filter((part) => part !== null)
          .join(" · ");
  const numbers = useMemo(
    () => new Map((projects ?? []).map((p) => [p.number, sheetNumbers((p.plan?.changeOrders?.items ?? []).map((o) => o.label))])),
    [projects],
  );
  const anySheet = (projects ?? []).some((p) => p.plan !== null);

  const tiles = look === "tiles";
  const grid = look === "grid";
  const lookButton = <LookPicker t={t} look={look} set={setLook} />;
  /** A lead tile: what is in a filter, as an amount, pressed to show only that; its count where the amount isn't known. */
  const lead = (of: Exclude<Filter, "all">, figure: Total, dark: boolean) =>
    counts[of] === 0 ? null : (
      <CountTile
        name={of === "unsigned" ? t.changeOrders.tiles.unsigned : t.changeOrders.tiles.notInvoiced}
        icon={of === "unsigned" ? "signature" : "pending"}
        tone={of === "unsigned" ? "warn" : "out"}
        dark={dark}
        pressed={filter === of}
        go={() => setChosen(filter === of ? "all" : of)}
        parts={perProject(
          register.entries
            .filter((e) => inFilter(of, e))
            .map((e) => [e.row.number, e.order.amount.state === "amount" ? Number(e.order.amount.amount) : 0] as const),
        ).map(([n, size]) => ({ colour: colours.get(n), size, name: projects?.find((p) => p.number === n)?.name }))}
        className={cn("col-span-2", dark && filter === of && "outline-2 outline-ink outline-offset-2 outline-solid")}
      >
        {figure.amount.state === "known" ? headlineMoney(lang, parseDecimal(figure.amount.amount)) : counts[of]}
      </CountTile>
    );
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
          return changeOrdersReport(t, lang, shown, [...only, ...notes, t.changeOrders.note]);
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
            <div className="grid gap-2.5 @min-[860px]/work:gap-4">
              {counts.unsigned + counts["not-invoiced"] > 0 ? (
                <div className={cn("tiles change-lead", LEAD)}>
                  {lead("unsigned", total.unsigned, true)}
                  {lead("not-invoiced", total.notInvoiced, counts.unsigned === 0)}
                </div>
              ) : null}
              <SplitBar keys parts={split} />
              <ul className={cn("tiles change-cards", CARDS)}>
                {shown.map((e) => {
                  const why = amountWhy(t, e.order.amount);
                  const unsigned = !e.order.signed;
                  return (
                    <CardTile
                      key={`${e.row.key} ${e.order.cell}`}
                      name={e.row.name || e.row.number}
                      colour={colours.get(e.row.number)}
                      amount={
                        why === null && e.order.amount.state === "amount" ? (
                          <span className={cn(e.order.amount.amount.startsWith("-") && "text-bad")}>
                            {formatAmount(lang, e.order.amount.amount)
                              .replace(/^-/, "\u2212")
                              .replace(/[,.]00$/, "")}
                          </span>
                        ) : (
                          "–"
                        )
                      }
                      // The state under it says it is unsigned: not twice.
                      what={unsigned ? e.order.label.replace(/\s*\([^()]*underskr[^()]*\)\s*$/iu, "") : e.order.label}
                      state={
                        why !== null ? (
                          why
                        ) : (
                          <StateChip
                            wrap
                            tone={unsigned ? "warn" : e.invoiced.state === "yes" ? "good" : "out"}
                            icon={unsigned ? "signature" : e.invoiced.state === "yes" ? "check" : "pending"}
                          >
                            {unsigned ? t.changeOrders.tiles.unsigned : invoicedShort(t, lang, e)}
                          </StateChip>
                        )
                      }
                      go={() => open(e.row.key)}
                    />
                  );
                })}
              </ul>
            </div>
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
              <Panel as="div" className="change-order-list overflow-clip">
                <div className="toolbar flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-border border-b py-2 pr-2 pl-[16px]">
                  <FilterTabs label={t.filter.label} tabs={tabs} counts={counts} chosen={filter} choose={setChosen} />
                </div>
                {/* A fixed layout, always its panel's width: the project and the amounts have widths of their own, the
                  change order's text the rest; long words break rather than push it wider. */}
                <table className="change-order-table w-full table-fixed border-collapse text-body">
                  <caption className="sr-only">{t.changeOrders.caption}</caption>
                  <thead>
                    <tr>
                      <th scope="col" className={cn(TH, "change-project w-[20%] pl-4")}>
                        {t.changeOrders.project}
                      </th>
                      <th scope="col" className={cn(TH, "change-head")}>
                        {t.changeOrders.change}
                      </th>
                      <th scope="col" className={cn(TH, "w-[136px] text-right")}>
                        {t.changeOrders.amount}
                      </th>
                      <th scope="col" className={cn(TH, "w-[100px] @min-[900px]/work:w-[136px]")}>
                        {t.changeOrders.signed}
                      </th>
                      <th scope="col" className={cn(TH, "w-[19%] @min-[900px]/work:w-[13%]")}>
                        {t.changeOrders.invoiced}
                      </th>
                    </tr>
                  </thead>
                  <tbody className="[&>tr+tr>*]:border-border [&>tr+tr>*]:border-t">
                    {shown.map((e) => {
                      const why = amountWhy(t, e.order.amount);
                      return (
                        // The whole row opens the project, as a row of Projekter does; its name stays the button the
                        // keyboard and a screen reader use (the QA run of 2026-12-18 found the row doing nothing).
                        <tr
                          key={`${e.row.key} ${e.order.cell}`}
                          onClick={() => open(e.row.key)}
                          className={`need-${e.need} cursor-pointer hover:bg-hover`}
                        >
                          <td className={cn(TD, "pl-4")}>
                            <button
                              type="button"
                              className="row-link cursor-pointer border-0 bg-transparent p-0 text-left font-medium text-ink decoration-[var(--line-strong)] underline-offset-[3px] hover:underline"
                              onClick={() => open(e.row.key)}
                            >
                              <span className="number mr-1 text-ink-3 tabular-nums">{e.row.number}</span> {e.row.name}
                            </button>
                          </td>
                          <th scope="row" className={cn(TD, "text-left font-normal")}>
                            <span className="change-label block">{e.order.label}</span>
                            <span className="change-cell block text-note text-ink-3">{fill(t.project.cell, { cell: e.order.cell })}</span>
                          </th>
                          <td className={cn(TD, "change-amount text-right tabular-nums")}>
                            {why === null && e.order.amount.state === "amount" ? (
                              e.order.amount.amount.startsWith("-") ? (
                                // A deduction in red, written whole with a true minus: in its own span the sign alone is a
                                // text a contrast check can't judge.
                                <span className="neg text-bad">
                                  {formatMoney(lang, e.order.amount.amount, "DKK").replace(/^-/, "\u2212")}
                                </span>
                              ) : (
                                <Money lang={lang} amount={e.order.amount.amount} />
                              )
                            ) : (
                              <span className="missing text-ink-3">{why}</span>
                            )}
                          </td>
                          <td
                            className={cn(TD, "change-signed", e.order.signed ? "text-ink-3" : "font-medium text-warn")}
                            data-label={t.changeOrders.signed}
                          >
                            {/* The one thing to act on in the list, marked as such: the pen, in amber. */}
                            {e.order.signed ? null : <Icon name="signature" size={15} className="mr-1.5 inline align-[-3px]" />}
                            {signedText(t, e)}
                          </td>
                          <td
                            className={cn(TD, "change-invoiced", e.invoiced.state === "unknown" ? "text-ink-3" : undefined)}
                            data-label={t.changeOrders.invoiced}
                          >
                            {invoicedText(t, lang, e)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </Panel>
              {/* After the list: the answer has said what matters of them. */}
              <Figures t={t} lang={lang} total={total} />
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
              summary: tiles || grid ? null : summary,
              about: t.changeOrders.note,
              actions: exportButton,
              body: listing,
              numbers,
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
          summary={tiles || grid ? null : summary}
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
