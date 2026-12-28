import { type DesktopUi, fill, formatAmount, formatMoney, formatPercent, type Lang } from "@omnie/localization";
import {
  Fragment,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { Folding, FoldSays, FoldTitle, useFold } from "../components/fold.tsx";
import { FromExcel, twoSources } from "../components/from-excel.tsx";
import { LINK } from "../components/page.tsx";
import { AboutButton, AboutText, ChartKey, PANEL_FOOT, Panel, QuietButton, Readout, useAbout } from "../components/panel.tsx";
import { ScrollX } from "../components/scroll-x.tsx";
import { Segment, Segmented } from "../components/segmented.tsx";
import { Button } from "../components/ui/button.tsx";
import { Amount, ExportButton, Meter } from "../components.tsx";
import { Icon } from "../icons.tsx";
import { editable } from "../lib/adjust.ts";
import { besideLines } from "../lib/booked.ts";
import { bySheet } from "../lib/by-sheet.ts";
import { bar, position, scaleFor } from "../lib/chart.ts";
import { financesReport } from "../lib/export.ts";
import {
  amountOf,
  axisAmount,
  type Column,
  columnsOf,
  currentMonth,
  emptyLine,
  isOver,
  isUnknown,
  leftCell,
  monthsAgainstLines,
  recorded,
} from "../lib/finances.ts";
import { COST_LINES } from "../lib/folds.ts";
import { costRowId } from "../lib/forecast.ts";
import { type Span, spanBounds } from "../lib/in-out-span.ts";
import {
  type CostFigures,
  type CostGroup,
  type CostLine,
  capabilities,
  type Figure,
  type Finances,
  type LineRef,
  type ProjectId,
  type ProjectRow,
  type SheetValue,
} from "../lib/ipc.ts";
import { type MonthsSum, monthsPeriod, monthsSays, reachedBounds, type SeriesSum, sumMonths } from "../lib/months-span.ts";
import type { EconomicInvoiced } from "../lib/payment-plan.ts";
import { type Finger, sideways } from "../lib/sideways.ts";
import { targetLabels } from "../lib/target-labels.ts";
import { LABEL_ROOM, spaced, YEAR_ROOM } from "../lib/timeline.ts";
import { cn } from "../lib/utils.ts";
import type { BudgetEditing } from "./budget-edit.tsx";
import { EditedAmount, EditedNote, EditForm, EditStatus, lineLabel, UnplacedEdits } from "./budget-edit-form.tsx";

// Økonomi on a project's page: its costs by type, grouped as the Budgetark groups them, and month by month what
// was spent and invoiced. Every figure here is the sheet's own, so each panel says so; where two totals that
// should agree don't, the page names both rather than let one be read for the other. A cell holding an error
// is a question mark with its reason, never zero.

// The tables' cells: 9px rows (a compact table), 12px sides (8px where the work area is under 820px), parted by
// hairlines; a block's first row and the total over a strong hairline. Heads are 12.5px/500 Ink 3, parted by vertical
// hairlines. Amounts are right-aligned and tabular.
export const CELL =
  "px-3 @max-[820px]/work:px-2 py-[9px] text-left align-middle whitespace-nowrap [tr+tr>&]:border-border [tr+tr>&]:border-t [tbody+tbody>tr:first-child>&]:border-line-strong [tbody+tbody>tr:first-child>&]:border-t [tfoot_&]:border-line-strong [tfoot_&]:border-t";
export const HEAD = cn(CELL, "py-2.5 border-border border-b font-medium text-note text-ink-3");
export const NUM = "num text-right";
export const TABLE = "w-full border-collapse tabular-nums [&_tbody_tr]:hover:bg-hover";
/** A panel's title: a section title, as every panel's. */
const TITLE = "m-0 font-semibold text-title text-ink tracking-[-0.005em]";
/** A panel's head: its title, and at its right what it says or offers. */
const HEADER = "finance-head flex items-baseline justify-between gap-x-4 gap-y-1 @max-[600px]/work:flex-wrap px-5 pt-[14px] pb-[10px]";

function fromSheet(amount: string): Figure {
  return { state: "known", amount, source: "budgetark" };
}

// No figure, and why: a dash for nothing there, a question mark for one that can't be read, as the chart marks it.
function Dash({ why, mark = "–" }: { why: string; mark?: "–" | "?" }) {
  return (
    <span className="missing text-ink-3" title={why}>
      <span aria-hidden="true">{mark}</span>
      <span className="sr-only">{why}</span>
    </span>
  );
}

// A figure from the sheet in a table cell: whole kroner, a dash for a blank, or a question mark saying why it can't
// be read. `blankIs` says what a blank means where it isn't a blank cell (a running total before anything is
// recorded).
export function SheetAmount({
  t,
  lang,
  value,
  blankIs,
  derived = false,
  errorIs,
}: {
  t: DesktopUi;
  lang: Lang;
  value: SheetValue;
  blankIs?: string | undefined;
  /** A sum or a difference, not a cell: an error is one it rests on. */
  derived?: boolean;
  /** Why an unknown figure is unknown, where it isn't a cell that can't be read: two Indtægter i alt rows disagree. */
  errorIs?: string | undefined;
}) {
  switch (value.state) {
    case "amount":
      return <Amount t={t} lang={lang} figure={fromSheet(value.amount)} />;
    case "blank":
      return <Dash why={blankIs ?? t.finances.blank} />;
    case "error":
      return <Dash why={errorIs ?? (derived ? t.finances.errorDerived : t.finances.error)} mark="?" />;
    case "too-large":
      return <Dash why={t.missing.overflow} mark="?" />;
  }
}

type RowKind = "line" | "group" | "child" | "total";

function CostRow({
  t,
  lang,
  kind,
  number,
  name,
  figures,
  id,
  hidden = false,
  drawId,
  note,
  action,
}: {
  t: DesktopUi;
  lang: Lang;
  kind: RowKind;
  number?: string | null;
  name: string;
  figures: CostFigures;
  /** A line's row: where Hvorfor (views/ending.tsx) leads, and the focus with it while it is there. */
  id?: string;
  /** Not over its budget, while only the lines that are are shown: there for what leads to it, which shows them all. */
  hidden?: boolean;
  /** What its meter is remembered by once drawn, where the row has no id: a group's block or the total, never its
   * name, which is in the language shown. */
  drawId?: string;
  /** Under the name: when an edited line was edited, and whether the sheet has changed since. */
  note?: ReactNode;
  /** The last column, where the table has one: the line's Justér button, or nothing. */
  action?: ReactNode | undefined;
}) {
  const over = isOver(figures);
  const trimmed = name.trimEnd();
  // Where the part of the name the over mark keeps to its line starts: the last word (or slash-part, ignoring trailing
  // slashes so a name ending in "/" still keeps text beside the mark), or past a long one its last character
  // (code-point safe), so the name still wraps wherever it must without orphaning the mark.
  const withoutTrailingSlash = trimmed.replace(/[\s/]+$/, "");
  const sep = Math.max(withoutTrailingSlash.lastIndexOf(" "), withoutTrailingSlash.lastIndexOf("/")) + 1;
  const lastChar = trimmed.length - (Array.from(trimmed).at(-1)?.length ?? 0);
  const lastWord = over ? (sep < trimmed.length && trimmed.length - sep <= 16 ? sep : Math.max(0, lastChar)) : trimmed.length;
  const left = leftCell(figures);
  // A block's or the whole sheet's sum is worked out, as "Tilbage" always is.
  const summed = kind === "group" || kind === "total";
  const budget = amountOf(figures.budget);
  const spentKnown = figures.toDate.state === "amount" || figures.toDate.state === "blank";
  return (
    // Where Hvorfor leads, the row stops below the section bar and takes the 2px focus-ink outline inside it while it
    // has the focus (a row clicked with the mouse never has it).
    <tr
      className={cn(
        `cost-${kind}`,
        summed && "[&>*]:font-semibold",
        id && "scroll-mt-[64px] focus:outline-2 focus:outline-[var(--accent)] focus:outline-solid focus:-outline-offset-2",
      )}
      id={id}
      hidden={hidden}
    >
      <td className={cn(CELL, "line-number w-[1%] text-right text-ink-3")}>{number ?? ""}</td>
      {/* The name whole, wrapping where the column is narrow rather than cut while the figures have room to spare (the
          QA run of 2026-12-09); the over mark held to its last word, so it never floats off a wrapped name. A block's
          lines indented under its heading. */}
      <th
        scope="row"
        className={cn(CELL, "cost-name min-w-[200px] font-normal whitespace-normal", kind === "child" && "@min-[600px]/work:pl-[30px]!")}
      >
        <span className="line-name [overflow-wrap:anywhere]" title={name}>
          {trimmed.slice(0, lastWord)}
          <span className="whitespace-nowrap">
            {trimmed.slice(lastWord)}
            {over ? (
              <span className="ml-[7px] inline-flex align-[-2px] text-bad" title={t.finances.overBudget} aria-hidden="true">
                <Icon name="over" size={14} />
              </span>
            ) : null}
          </span>
        </span>
        {over ? (
          <span className="over-mark">
            <span className="sr-only">{`, ${t.finances.overBudget}`}</span>
          </span>
        ) : null}
        {note}
      </th>
      <td className={cn(CELL, NUM, "cost-budget")} data-label={t.bar.of}>
        {/* Edited in Omnie: said so, with the Budgetark's own figure under it. */}
        {figures.sheetBudget === undefined ? (
          <SheetAmount t={t} lang={lang} value={figures.budget} derived={summed} />
        ) : (
          <EditedAmount t={t} lang={lang} value={figures.budget} sheet={figures.sheetBudget} />
        )}
      </td>
      <td className={cn(CELL, NUM, "cost-spent")}>
        <SheetAmount t={t} lang={lang} value={figures.toDate} derived={summed} />
      </td>
      <td className={cn(CELL, NUM, "cost-left")} data-label={"over" in left ? undefined : t.finances.left}>
        {/* Past the budget, how far past, in words: never a negative amount under "Tilbage". */}
        {"over" in left ? (
          <span className="neg text-bad">
            <Amount t={t} lang={lang} figure={fromSheet(left.over)} /> {t.bar.over}
          </span>
        ) : (
          <SheetAmount t={t} lang={lang} value={left.value} derived />
        )}
      </td>
      <td className={cn(CELL, METER_COL)}>
        {budget === null || !spentKnown ? null : (
          <Meter
            lang={lang}
            part={fromSheet(amountOf(figures.toDate) ?? "0")}
            whole={fromSheet(budget)}
            drawRole={`cost ${kind} ${drawId ?? id ?? `${number ?? ""} ${name}`}`}
            // What is spent, in costs' colour as in every chart (the audit of 2026-12-21, charts 8).
            tone="cost"
          />
        )}
      </td>
      {action === undefined ? null : (
        <td className={cn(CELL, "edit-col w-[1%] py-[5px] pl-1 text-right @max-[820px]/work:px-1")}>{action}</td>
      )}
    </tr>
  );
}

/** Forbrug: a thin bar and the whole percent, the bar giving way where the work area is under 820px. */
const METER_COL = "meter-col w-[22%] min-w-[150px] @max-[820px]/work:w-[1%] @max-[820px]/work:min-w-0";

/** A cost type's name, as the cost table heads its group: the sheet's own label, or what Omnie calls the kind. */
export function groupName(t: DesktopUi, group: Pick<CostGroup, "kind" | "label">): string {
  return group.kind === "sheet" ? (group.label ?? t.finances.groups.other) : t.finances.groups[group.kind];
}

/** A project as its Budgetark names it now: what each edit is kept with. */
function whoOf(row: ProjectRow): ProjectId {
  return { project: row.plan?.number ?? row.number, projectName: row.plan?.name ?? row.name, file: row.plan?.file ?? "" };
}

function CostsPanel({
  t,
  lang,
  finances,
  row,
  editing,
}: {
  t: DesktopUi;
  lang: Lang;
  finances: Finances;
  row: ProjectRow;
  /** Budget edits, where lines can be edited here (a project's page). */
  editing?: BudgetEditing | undefined;
}) {
  const [showEmpty, setShowEmpty] = useState(false);
  const about = useAbout();
  // On a project's page the lines over budget are shown, and every line once asked for (lib/folds.ts). A line edited here
  // stays while the page is open, over or not: it is what the person is working on.
  const folds = useContext(Folding);
  const onlyOver = folds !== null && !folds.open.has(COST_LINES);
  const [edited, setEdited] = useState<ReadonlySet<string>>(new Set());
  // The line being edited, by its row's id, and the line whose Justér button takes the focus once the editor is gone.
  const [open, setOpen] = useState<string | null>(null);
  const [refocus, setRefocus] = useState<string | null>(null);
  useEffect(() => {
    if (refocus === null || open !== null) return;
    document.getElementById(`${refocus}-edit`)?.focus();
    setRefocus(null);
  }, [refocus, open]);
  const project = row.plan?.number ?? row.number;
  // The project as its Budgetark names it now, kept with each edit so another project taking the number is told apart.
  const who = whoOf(row);
  // A read of the edits that failed is tried again when the cost table is opened (a file moved aside since, say).
  const problem = editing?.problem ?? null;
  const retry = editing?.retry;
  useEffect(() => {
    if (problem !== null) retry?.();
  }, [problem, retry]);
  // Lines can be edited where the edits were read, and only those the sheet gives a figure and a name of their own.
  const canEdit = capabilities.editing && editing?.ready === true && editing.problem === null && editing.may;
  // No column of Justér for a role that may not.
  const withActions = capabilities.editing && editing !== undefined && (editing.may || !editing.ready);
  const close = (id: string) => {
    setOpen(null);
    setRefocus(id);
  };
  // After Fortryd, the line's own Justér button: found by its number and name, wherever it is in the table.
  const undone = (ref: LineRef) => {
    finances.groups.forEach((g, gi) => {
      g.lines.forEach((l, li) => {
        if (l.number === ref.number && l.name === ref.name) setRefocus(costRowId(gi, li));
      });
    });
  };
  const lines = finances.groups.flatMap((g) => g.lines);
  // Where the lines have e-conomic's booked costs (lib/booked.ts): what of them is on no line, and the total with it.
  const beside = besideLines(finances);
  const empty = lines.filter((l) => emptyLine(l.figures)).length;
  const counted = lines.length - empty;
  const over = lines.filter((l) => isOver(l.figures)).length;
  const unknown = lines.filter((l) => isUnknown(l.figures)).length;
  const anyShown = !onlyOver || over > 0 || edited.size > 0;
  // The sheet's own cost to date beside e-conomic's, when the list shows e-conomic's and the two differ.
  const economic = row.costToDate.state === "known" && row.costToDate.source === "economic" ? row.costToDate.amount : null;
  const sheet = row.plan?.costToDate ?? null;
  const differs = economic !== null && sheet !== null && economic !== sheet;

  return (
    <Panel className="finance pt-1" aria-labelledby={COST_LINES} data-fold={folds ? COST_LINES : undefined}>
      <header className={HEADER}>
        <div className="flex items-center gap-1.5">
          <h3 id="costs-title" className={TITLE}>
            {t.finances.costsTitle}
          </h3>
          <AboutButton about={about} of="costs-title" />
        </div>
        {/* How many lines are over budget (red, with the over icon), how many can't be read (amber, with the attention
            icon), or that none is over, in Ink 3. */}
        <p className="finance-summary m-0 flex flex-wrap justify-end gap-x-4 gap-y-1 text-body text-ink-3 [&>span]:inline-flex [&>span]:items-center [&>span]:gap-[6px]">
          {over > 0 ? (
            <span className="neg text-bad">
              <Icon name="over" size={15} />
              {fill(counted === 1 ? t.finances.overLinesOne : t.finances.overLines, { count: over, total: counted })}
            </span>
          ) : null}
          {unknown > 0 ? (
            <span className="text-warn">
              <Icon name="attention" size={15} />
              {unknown === 1 ? t.finances.unreadableLine : fill(t.finances.unreadableLines, { count: unknown })}
            </span>
          ) : null}
          {over === 0 && unknown === 0 ? t.finances.noneOver : null}
        </p>
      </header>
      <AboutText about={about} className="px-5 pb-[10px]">
        <p>{row.sheetPlan ? t.finances.costsNoteBooked : t.finances.costsNote}</p>
      </AboutText>
      {/* Edits the sheet no longer has a place for, and what the last edit did, with Fortryd. */}
      <UnplacedEdits t={t} lang={lang} who={who} unplaced={row.adjusted?.unplaced ?? []} editing={editing} />
      {editing ? <EditStatus t={t} lang={lang} project={project} editing={editing} undone={undone} /> : null}
      {/* The table scrolls inside its panel rather than widen the page; positioned, so the screen-reader text in its
          cells (absolute) is clipped with them. */}
      <ScrollX className={cn("table-edge relative", !anyShown && "hidden")}>
        <table className={cn(TABLE, "costs")}>
          <caption className="sr-only">{t.finances.costsTitle}</caption>
          <thead>
            <tr>
              <th scope="col" className={cn(HEAD, "line-number w-[1%] text-right")}>
                {t.columns.number}
              </th>
              <th scope="col" className={HEAD}>
                {t.finances.costType}
              </th>
              <th scope="col" className={cn(HEAD, NUM)}>
                {t.finances.budget}
              </th>
              <th scope="col" className={cn(HEAD, NUM)}>
                {t.finances.spent}
                {/* Where it is from, as the list's columns say theirs: the sheet's own, which can lag e-conomic's (the QC
                    of 2026-12-20: "I alt … over" here was read against Over budget med, from e-conomic). */}
                <span className="th-source mt-px block font-normal text-note text-ink-3">
                  {row.sheetPlan ? t.source.economic : t.source.budgetark}
                </span>
              </th>
              <th scope="col" className={cn(HEAD, NUM)}>
                {t.finances.left}
              </th>
              <th scope="col" className={cn(HEAD, METER_COL)}>
                {t.finances.used}
              </th>
              {withActions ? (
                <th scope="col" className={cn(HEAD, "edit-col w-[1%] pl-1 @max-[820px]/work:px-1")}>
                  <span className="sr-only">{t.adjust.column}</span>
                </th>
              ) : null}
            </tr>
          </thead>
          {finances.groups.map((group, i) => {
            const shown = showEmpty ? group.lines : group.lines.filter((l) => !emptyLine(l.figures));
            if (shown.length === 0) return null;
            // A block of one line is just the line; a block of several is headed by its name and sum.
            const headed = group.lines.length > 1;
            const away = (line: CostLine) => onlyOver && !isOver(line.figures) && !edited.has(costRowId(i, group.lines.indexOf(line)));
            return (
              // biome-ignore lint/suspicious/noArrayIndexKey: blocks never reorder, and two can share a name
              <tbody key={`${i}:${group.kind}:${group.label ?? ""}`}>
                {headed ? (
                  <CostRow
                    t={t}
                    lang={lang}
                    kind="group"
                    name={groupName(t, group)}
                    drawId={`${i}:${group.kind}:${group.label ?? ""}`}
                    figures={group.total}
                    hidden={shown.every(away)}
                    action={withActions ? null : undefined}
                  />
                ) : null}
                {shown.map((line) => {
                  const id = costRowId(i, group.lines.indexOf(line));
                  const label = lineLabel(line);
                  return (
                    <Fragment key={id}>
                      <CostRow
                        t={t}
                        lang={lang}
                        kind={headed ? "child" : "line"}
                        number={line.number}
                        name={line.name}
                        figures={line.figures}
                        id={id}
                        hidden={away(line)}
                        note={<EditedNote t={t} lang={lang} line={line} />}
                        action={
                          !withActions ? undefined : canEdit && editable(finances.groups, line) ? (
                            <Button
                              id={`${id}-edit`}
                              type="button"
                              variant="ghost"
                              size="sm"
                              className="edit-line h-7 rounded-[8px] px-2.5 font-normal text-body text-ink-2 hover:bg-hover hover:text-ink dark:hover:bg-hover @max-[820px]/work:px-1"
                              aria-expanded={open === id}
                              aria-label={fill(t.adjust.editLabel, { line: label })}
                              onClick={() => {
                                if (open === id) return close(id);
                                setEdited((was) => new Set([...was, id]));
                                setOpen(id);
                              }}
                            >
                              {t.adjust.edit}
                            </Button>
                          ) : null
                        }
                      />
                      {open === id && editing ? (
                        <EditForm t={t} lang={lang} who={who} line={line} editing={editing} colSpan={7} close={() => close(id)} />
                      ) : null}
                    </Fragment>
                  );
                })}
              </tbody>
            );
          })}
          {/* On no line, so not one of those over budget. */}
          {beside && !onlyOver ? (
            <tbody className="cost-elsewhere">
              <CostRow
                t={t}
                lang={lang}
                kind="line"
                name={t.kalkyle.elsewhere}
                drawId="elsewhere"
                figures={beside.row}
                action={withActions ? null : undefined}
              />
            </tbody>
          ) : null}
          <tfoot>
            <CostRow
              t={t}
              lang={lang}
              kind="total"
              name={t.finances.total}
              drawId="total"
              figures={beside?.total ?? finances.total}
              // The sum of every line, so shown under every line.
              hidden={onlyOver}
              action={withActions ? null : undefined}
            />
          </tfoot>
        </table>
      </ScrollX>
      <footer className={cn(PANEL_FOOT, "[&_p]:m-0 [&_p]:text-ink-3", onlyOver && "border-t-0")}>
        {/* Side by side, and apart enough to be pressed each on its own where they wrap. */}
        <div className="flex flex-wrap gap-x-5 gap-y-1 empty:hidden pointer-coarse:gap-y-[26px]">
          {folds ? (
            <button
              type="button"
              className={cn(LINK, "costs-all min-h-[24px]")}
              aria-expanded={!onlyOver}
              onClick={() => folds.toggle(COST_LINES)}
            >
              {onlyOver ? (counted === 1 ? t.finances.allLinesOne : fill(t.finances.allLines, { count: counted })) : t.finances.onlyOver}
            </button>
          ) : null}
          {onlyOver ? null : empty > 0 ? (
            <button type="button" className={cn(LINK, "min-h-[24px]")} aria-expanded={showEmpty} onClick={() => setShowEmpty((v) => !v)}>
              {showEmpty ? t.finances.hideEmpty : empty === 1 ? t.finances.showEmptyOne : fill(t.finances.showEmpty, { count: empty })}
            </button>
          ) : null}
        </div>
        {!onlyOver && finances.moreLines > 0 ? (
          <p>{finances.moreLines === 1 ? t.finances.moreLinesOne : fill(t.finances.moreLines, { count: finances.moreLines })}</p>
        ) : null}
        {!onlyOver && differs ? (
          <p>
            {fill(t.finances.sheetVsEconomic, { sheet: formatMoney(lang, sheet, "DKK"), economic: formatMoney(lang, economic, "DKK") })}
          </p>
        ) : null}
        {/* The table's amounts are whole kroner; the key figures above them are to the øre (the owner's decision of
            2026-12-13): said, so the two are never taken to disagree. */}
        {anyShown ? <p className="rounded-note">{t.finances.rounded}</p> : null}
      </footer>
    </Panel>
  );
}

// A figure in the readout: in kroner to the øre, or why there is none.
/** An amount as a chart's readout draws it, as Nøgletal's other charts draw theirs (the audit of 2026-12-20, Charts 8):
 * no currency, the øre only where there are any. */
const plain = (lang: Lang, amount: string): string => {
  const cents = formatAmount(lang, amount, 2);
  return (/[.,]00$/.test(cents) ? formatAmount(lang, amount, 0) : cents).replace(/^-/, "\u2212");
};

function readoutAmount(t: DesktopUi, lang: Lang, value: SheetValue, derived = false, errorIs?: string, drawn = false): string {
  switch (value.state) {
    case "amount":
      return drawn ? plain(lang, value.amount) : formatMoney(lang, value.amount, "DKK");
    case "blank":
      return "–";
    case "error":
      return errorIs ?? (derived ? t.finances.errorDerived : t.finances.error);
    case "too-large":
      return t.missing.overflow;
  }
}

/** A month's two bars sit either side of its middle, 2px apart: costs left, invoicing right. */
const SIDE = { cost: "right-[calc(50%+1px)]", invoiced: "left-[calc(50%+1px)]" } as const;
const LABEL = "min-w-0 overflow-x-clip overflow-y-visible text-ellipsis";

/** What a project's running totals are drawn against (the audit of 2026-12-20, Charts 19): its cost budget and what it
 * was sold for, each where it is known. */
export interface Targets {
  readonly budget: string | null;
  readonly sold: string | null;
}

/** A months chart's two views: each month's own figures, or everything up to and including it. */
type MonthsView = "month" | "total";

/** The plot's height above the months' names (220px less their 34px). */
const PLOT = 186;

function MonthChart({
  t,
  lang,
  columns,
  summed,
  inset = "ml-[52px]",
  revenueWhy,
  labelledBy,
  view = "month",
  targets,
  span = null,
  setSpan,
  sum = null,
}: {
  t: DesktopUi;
  lang: Lang;
  columns: readonly Column[];
  summed: boolean;
  /** The months taken across the chart while any are, and what the sentence adds up (the span, or every month that has
   * come). Without `setSpan`, nothing can be taken. */
  span?: Span | null | undefined;
  setSpan?: ((span: Span | null) => void) | undefined;
  sum?: MonthsSum | null | undefined;
  /** Each month's own figures, or the running totals as two lines against `targets`. */
  view?: MonthsView;
  targets?: Targets | undefined;
  /** The id of the title the chart is named by: its legend is its caption, not its name (the audit of 2026-12-20). */
  labelledBy: string;
  /** Why the revenue is unknown where it isn't a cell that can't be read (`Finances.revenueTotalsDisagree`). */
  revenueWhy?: string | undefined;
  /** The plot's left margin, which holds the amounts' labels: wider where it lines up with a timeline above it. */
  inset?: string | undefined;
}) {
  // How wide a month is, so the labels under the bars are thinned to the room there is (lib/timeline.ts `spaced`): none
  // collides with its neighbour and none is cut short (the QA run of 2026-12-09 found "Se…" at 900px).
  const plot = useRef<HTMLUListElement>(null);
  const [columnPx, setColumnPx] = useState(LABEL_ROOM);
  // biome-ignore lint/correctness/useExhaustiveDependencies: inset changes the plot's width before ResizeObserver fires, so re-measure synchronously
  useLayoutEffect(() => {
    const ul = plot.current;
    if (!ul) return;
    const measure = () => setColumnPx(ul.clientWidth / Math.max(1, columns.length));
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(ul);
    return () => watch.disconnect();
  }, [columns.length, inset]);
  const labels = spaced(columns, columnPx);
  // Thinned, a kept label has empty columns either side, so a month's short name may run past its own column.
  const roomy = columnPx < LABEL_ROOM;
  const latest = columns.reduce((last, c, i) => (recorded(c.figures) ? i : last), -1);
  // What the readout shows: the month pointed at or focused, else the last month that records anything.
  const [active, setActive] = useState<number | null>(null);
  // The one column the Tab key reaches; the arrow keys, Home and End move between columns (a roving tab stop),
  // so the chart is one stop on the way through the page, not one per month.
  const [stop, setStop] = useState(Math.max(latest, 0));
  const refs = useRef<(HTMLLIElement | null)[]>([]);
  const toDate = view === "total";
  // Months are taken by dragging across them, or with Shift and the arrow keys (DESIGN.md's Take Hold Rule): the months
  // outside dim, and the readout and the sentence over the chart add the span up; Escape, or Læg tilbage, puts every
  // month back (the Same Marks Rule: the same bars, nothing drawn anew). Month by month only: a running total is
  // already everything up to its month.
  const spans = !toDate && setSpan !== undefined;
  const taken = spans && span ? spanBounds(span) : null;
  const outside = (i: number) => taken !== null && (i < taken.lo || i > taken.hi);
  // Where a drag began and the month it is over, while the button or finger is down.
  const drag = useRef<{ readonly from: number; readonly to: number } | null>(null);
  const finger = useRef<Finger | null>(null);
  // A running total is drawn up to the last month that records anything, as the readout and the table give it.
  const runningOf = (c: Column, series: "cost" | "revenue"): string | null => (c.reached ? amountOf(c.running[series]) : null);
  const targetsDrawn = [targets?.budget ?? null, targets?.sold ?? null].filter((v): v is string => v !== null);
  // Months recorded only as errors, or zeros, still get an axis: their marks sit on its zero line. To date, the axis
  // reaches the budget and what was sold too, so the lines are seen against them.
  const scale = scaleFor(
    toDate
      ? [
          ...columns.flatMap((c) => [runningOf(c, "cost"), runningOf(c, "revenue")]).filter((v): v is string => v !== null),
          ...targetsDrawn,
        ].map(Number)
      : columns.flatMap((c) => [Number(amountOf(c.figures.cost) ?? 0), Number(amountOf(c.figures.revenue) ?? 0)]),
  ) ?? {
    top: 1,
    bottom: 0,
    ticks: [0],
  };
  // The axis's lines in one unit, its largest line's.
  const largest = Math.max(...scale.ticks.map(Math.abs));
  const shownIndex = active ?? (latest >= 0 ? latest : null);
  // Said in kroner and øre to a screen reader; drawn in the readout as the other charts draw theirs.
  const money = (value: SheetValue, drawn = false) => readoutAmount(t, lang, value, summed, undefined, drawn);
  const running = (value: SheetValue, drawn = false) => readoutAmount(t, lang, value, true, undefined, drawn);
  const revenueMoney = (value: SheetValue, drawn = false) => readoutAmount(t, lang, value, summed, revenueWhy, drawn);
  const revenueRunning = (value: SheetValue, drawn = false) => readoutAmount(t, lang, value, true, revenueWhy, drawn);
  // How far a running total has come towards its target, in whole percent; none where either isn't known.
  const share = (value: SheetValue, of: string | null | undefined): string | null => {
    const v = amountOf(value);
    return v === null || !of || Number(of) <= 0 ? null : formatPercent(lang, String(Math.round((Number(v) / Number(of)) * 100)), 0);
  };
  // Read again with fewer months, the tab stop stays on a column that is there.
  const tabStop = Math.min(stop, columns.length - 1);
  const move = (e: KeyboardEvent, i: number) => {
    if (e.key === "Escape" && taken) {
      e.preventDefault();
      setSpan?.(null);
      return;
    }
    if (spans && e.shiftKey && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
      // Shift and an arrow take one month more, or one less, from where the span began; from a month that isn't the
      // span's end, a new span begins there.
      e.preventDefault();
      const going = span !== null && span.end === i ? span : { anchor: i, end: i };
      const anchor = going.anchor;
      const end = Math.min(Math.max(going.end + (e.key === "ArrowLeft" ? -1 : 1), 0), columns.length - 1);
      setSpan?.(end === anchor ? null : { anchor, end });
      setStop(end);
      refs.current[end]?.focus();
      return;
    }
    const keys: Readonly<Record<string, number>> = { ArrowLeft: i - 1, ArrowRight: i + 1, Home: 0, End: columns.length - 1 };
    const to = keys[e.key];
    if (to === undefined) return;
    e.preventDefault();
    // A plain arrow, Home or End lets go of the span and moves on, as Ind og ud's does.
    if (taken) setSpan?.(null);
    const next = Math.min(Math.max(to, 0), columns.length - 1);
    setStop(next);
    refs.current[next]?.focus();
  };
  // The month a pointer is over.
  const columnAt = (e: PointerEvent<HTMLElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    return Math.min(columns.length - 1, Math.max(0, Math.floor(((e.clientX - box.left) / box.width) * columns.length)));
  };
  const press = spans
    ? sideways<HTMLElement>(finger, {
        onPointerDown: (e) => {
          if (e.button !== 0) return;
          // A press lets go of a span; a drag from it takes a new one.
          const at = columnAt(e);
          drag.current = { from: at, to: at };
          setSpan?.(null);
          // Held to the chart while the drag lasts, even past its edges; a pointer already lifted has nothing to hold.
          try {
            e.currentTarget.setPointerCapture(e.pointerId);
          } catch {}
        },
        onPointerMove: (e) => {
          const d = drag.current;
          if (!d) return;
          const to = columnAt(e);
          if (to === d.to) return;
          drag.current = { from: d.from, to };
          setSpan?.(to === d.from ? null : { anchor: d.from, end: to });
        },
        onPointerUp: () => {
          drag.current = null;
        },
        onPointerCancel: () => {
          drag.current = null;
        },
      })
    : {};

  return (
    <figure className="m-0 px-5 pb-[6px]" aria-labelledby={labelledBy}>
      {/* The two series in their own colours, the one exception to colour meaning status. */}
      <ChartKey
        as="figcaption"
        keys={
          toDate
            ? [
                ["h-[2px] w-[14px] bg-series-cost forced-colors:forced-color-adjust-none forced-colors:bg-[CanvasText]", t.finances.cost],
                [
                  "h-[2px] w-[14px] bg-series-invoiced forced-colors:forced-color-adjust-none forced-colors:bg-[Highlight]",
                  t.finances.invoiced,
                ],
              ]
            : [
                ["size-[10px] bg-series-cost forced-colors:forced-color-adjust-none forced-colors:bg-[CanvasText]", t.finances.cost],
                [
                  "size-[10px] bg-series-invoiced forced-colors:forced-color-adjust-none forced-colors:border forced-colors:border-[CanvasText] forced-colors:bg-[Highlight]",
                  t.finances.invoiced,
                ],
              ]
        }
      />
      {/* Each column's spoken label already says its month and figures, so the readout isn't announced too. */}
      <Readout
        className="mb-[14px]"
        shown={taken && sum ? columns.length : shownIndex}
        months={[
          ...columns.map((c) => {
            const month = <span className="readout-month font-semibold">{c.current ? `${c.name} · ${t.finances.thisMonth}` : c.name}</span>;
            if (toDate) {
              const ofBudget = share(c.running.cost, targets?.budget);
              const ofSold = share(c.running.revenue, targets?.sold);
              return c.reached ? (
                <>
                  {month}
                  <span>
                    {t.finances.costSoFar} {running(c.running.cost, true)}
                    {ofBudget ? (
                      <span className="whitespace-nowrap text-ink-3"> · {fill(t.finances.ofBudget, { percent: ofBudget })}</span>
                    ) : null}
                  </span>
                  <span>
                    {t.finances.invoicedSoFar} {revenueRunning(c.running.revenue, true)}
                    {ofSold ? (
                      <span className="whitespace-nowrap text-ink-3"> · {fill(t.finances.ofSold, { percent: ofSold })}</span>
                    ) : null}
                  </span>
                </>
              ) : (
                <>
                  {month}
                  <span className="text-ink-3">{t.finances.nothingYet}</span>
                </>
              );
            }
            return (
              <>
                {month}
                <span>
                  {t.finances.cost} {money(c.figures.cost, true)}
                </span>
                <span>
                  {t.finances.invoiced} {revenueMoney(c.figures.revenue, true)}
                </span>
                {c.reached ? (
                  <>
                    {/* On a phone the month alone: the totals are in the sentence over the chart, and in the table. */}
                    <span className="text-ink-3 @max-[560px]/work:hidden">
                      {t.finances.costSoFar} {running(c.running.cost, true)}
                    </span>
                    <span className="text-ink-3 @max-[560px]/work:hidden">
                      {t.finances.invoicedSoFar} {revenueRunning(c.running.revenue, true)}
                    </span>
                  </>
                ) : null}
              </>
            );
          }),
          // Always laid (unseen while no months are taken), so the readout is as tall at once as it will be.
          spans && sum ? <SpanReadout key="span" t={t} lang={lang} sum={sum} /> : null,
        ]}
      />
      {/* The plot: hairlines at round amounts, labelled compactly in Ink 3 to their left, over a stronger zero line, as
          the other charts draw theirs; 34px under it for the months' names. */}
      <div className={cn("relative h-[220px]", inset)}>
        {/* The months taken, washed as one: under the gridlines and the bars. */}
        {taken ? (
          <div
            aria-hidden="true"
            className="months-span pointer-events-none absolute inset-y-0 rounded-[8px] bg-hover forced-colors:border-2 forced-colors:border-[Highlight] forced-colors:border-solid"
            style={{
              left: `${(taken.lo / columns.length) * 100}%`,
              width: `${((taken.hi - taken.lo + 1) / columns.length) * 100}%`,
            }}
          />
        ) : null}
        <div className="gridlines absolute inset-x-0 top-0 bottom-[34px]" aria-hidden="true">
          {scale.ticks.map((tick) => (
            <div
              key={tick}
              className={cn("absolute inset-x-0 border-t", tick === 0 ? "border-line-strong" : "border-border")}
              style={{ bottom: `${position(scale, tick) * 100}%` }}
            >
              <span className="absolute top-[-8px] right-[calc(100%+10px)] whitespace-nowrap text-note text-ink-3 tabular-nums">
                {axisAmount(lang, tick, largest)}
              </span>
            </div>
          ))}
        </div>
        <ul
          ref={plot}
          // A finger drags across the months; up and down, it scrolls the page as ever. The drag selects no text.
          className={cn("absolute inset-0 m-0 flex list-none p-0", spans && "touch-pan-y select-none")}
          aria-label={toDate ? t.finances.chartToDate : spans ? `${t.finances.chart}. ${t.finances.spanHint}` : t.finances.chart}
          {...press}
        >
          {columns.map((c, i) => {
            const cost = bar(scale, Number(amountOf(c.figures.cost) ?? 0));
            const invoiced = bar(scale, Number(amountOf(c.figures.revenue) ?? 0));
            const below = (v: SheetValue) => amountOf(v)?.startsWith("-") ?? false;
            const unknown = (v: SheetValue) => v.state === "error" || v.state === "too-large";
            const label = fill(t.finances.columnLabel, {
              month: c.current ? `${c.name}, ${t.finances.thisMonth}` : c.name,
              cost: money(c.figures.cost),
              invoiced: revenueMoney(c.figures.revenue),
            });
            return (
              <li
                key={c.key}
                ref={(el) => {
                  refs.current[i] = el;
                }}
                // A column is focusable so the keyboard reaches its readout, as the pointer does: one at a time.
                tabIndex={i === tabStop ? 0 : -1}
                // A month: washed while pointed at or focused; the keyboard's ring drawn inside it (an outline with
                // forced colours, where shadows vanish).
                className={cn(
                  "column relative flex min-w-0 flex-1 basis-0 flex-col rounded-[8px] focus-visible:outline-hidden focus-visible:shadow-[inset_0_0_0_2px_var(--accent)]",
                  "forced-colors:focus-visible:outline-2 forced-colors:focus-visible:outline-[CanvasText] forced-colors:focus-visible:outline-solid forced-colors:focus-visible:-outline-offset-2",
                  // While months are taken, the span is the one wash.
                  !taken && "hover:bg-hover",
                  active === i && "active",
                  active === i && !taken && "bg-hover",
                  c.current && "current",
                )}
                aria-label={
                  c.reached
                    ? fill(t.finances.columnRunning, { label, cost: running(c.running.cost), invoiced: revenueRunning(c.running.revenue) })
                    : label
                }
                aria-current={c.current ? "date" : undefined}
                onPointerEnter={() => setActive(i)}
                onPointerLeave={() => setActive((a) => (a === i ? null : a))}
                onFocus={() => {
                  setActive(i);
                  setStop(i);
                }}
                onBlur={() => setActive((a) => (a === i ? null : a))}
                onKeyDown={(e) => move(e, i)}
              >
                <span className="bars relative block flex-1" aria-hidden="true">
                  {/* A figure that can't be read is marked in its own place, so the month doesn't look empty. To date,
                      the lines over the columns are drawn instead. */}
                  {(toDate ? [] : (["cost", "invoiced"] as const)).map((series) => {
                    const value = series === "cost" ? c.figures.cost : c.figures.revenue;
                    const drawn = series === "cost" ? cost : invoiced;
                    return unknown(value) ? (
                      <span
                        key={series}
                        className={cn(
                          "bar-unknown absolute h-[18px] w-[min(34%,12px)] min-w-[10px] rounded-[4px] border border-warn border-dashed text-center text-note text-warn leading-[16px]",
                          series,
                          SIDE[series],
                        )}
                        style={{ bottom: `${position(scale, 0) * 100}%` }}
                      >
                        ?
                      </span>
                    ) : (
                      <span
                        key={series}
                        className={cn(
                          "bar absolute w-[min(34%,12px)] transition-opacity duration-200 motion-reduce:transition-none",
                          series,
                          SIDE[series],
                          // Outside the span, the same bar, dimmed. A month that can't be read stays marked in full.
                          outside(i) && "opacity-30",
                          series === "cost"
                            ? "bg-series-cost forced-colors:forced-color-adjust-none forced-colors:bg-[CanvasText]"
                            : cn(
                                "bg-series-invoiced forced-colors:forced-color-adjust-none forced-colors:bg-[Highlight]",
                                drawn.size > 0 && "forced-colors:border forced-colors:border-[CanvasText]",
                              ),
                          below(value) ? "below rounded-b-[4px]" : "rounded-t-[4px]",
                        )}
                        style={{ bottom: `${drawn.from * 100}%`, height: `${drawn.size * 100}%` }}
                      />
                    );
                  })}
                </span>
                {/* Its short name, and the year under the first month and each January; this month in ink and bold. A
                    label never runs into its neighbour's: past its column's width it is cut short across, with an
                    ellipsis, but never cut down (with WCAG text spacing its letters run below its 34px rather than lose
                    their feet). */}
                <span
                  className="column-label grid h-[34px] whitespace-nowrap pt-[6px] text-center text-note text-ink-3 leading-[1.25]"
                  aria-hidden="true"
                >
                  <span
                    className={cn(
                      LABEL,
                      "month-short",
                      c.current && "font-semibold text-ink",
                      roomy && (labels[i]?.short.length ?? 0) <= 5 && "overflow-x-visible",
                    )}
                  >
                    {labels[i]?.short || " "}
                  </span>
                  {/* A year with no year beside it may run on past a narrow column rather than be cut to "2…", kept
                      centred under its month name. */}
                  <span className={cn(LABEL, "month-year", labels[i]?.year && columnPx < YEAR_ROOM && "overflow-x-visible")}>
                    {labels[i]?.year ?? " "}
                  </span>
                </span>
              </li>
            );
          })}
        </ul>
        {toDate ? (
          <ToDateLines
            t={t}
            lang={lang}
            columns={columns}
            columnPx={columnPx}
            y={(v) => (1 - position(scale, v)) * PLOT}
            runningOf={runningOf}
            targets={targets}
            shown={shownIndex}
          />
        ) : null}
      </div>
    </figure>
  );
}

/** The readout while months are taken: the months and how many, and each series added up, as a month's readout says
 * them; a series that can't be added up says which month stops it. */
function SpanReadout({ t, lang, sum }: { t: DesktopUi; lang: Lang; sum: MonthsSum }) {
  const f = t.finances;
  const said = (s: SeriesSum) =>
    s.state === "amount"
      ? plain(lang, s.amount.toFixed())
      : s.why === "too-large"
        ? t.missing.overflow
        : fill(f.spanUnknown, { month: s.month });
  return (
    <>
      <span className="readout-month font-semibold">
        {monthsPeriod(lang, sum)} · {fill(f.spanMonths, { count: sum.count })}
      </span>
      <span>
        {f.cost} {said(sum.cost)}
      </span>
      <span>
        {f.invoiced} {said(sum.invoiced)}
      </span>
    </>
  );
}

/** The running totals as two 2px lines over the months' columns, each month's point at its column's middle, broken where
 * a total can't be read; the budget and what was sold as dashed reference lines across the plot, in Ink 2, under the
 * data, with their name and amount at the left, where running totals are still low (at the right they end near their
 * targets, over the names); and the shown month's two points. Drawn for the eye: the columns under it
 * are what the pointer, the keys and a screen reader use. */
function ToDateLines({
  t,
  lang,
  columns,
  columnPx,
  y,
  runningOf,
  targets,
  shown,
}: {
  t: DesktopUi;
  lang: Lang;
  columns: readonly Column[];
  columnPx: number;
  y: (v: number) => number;
  runningOf: (c: Column, series: "cost" | "revenue") => string | null;
  targets: Targets | undefined;
  shown: number | null;
}) {
  const width = columnPx * columns.length;
  const x = (i: number) => (i + 0.5) * columnPx;
  const runs = (series: "cost" | "revenue"): string[] => {
    const out: string[] = [];
    let run = "";
    let points = 0;
    const end = () => {
      // A lone point is drawn as a dot (a line to itself, with round caps).
      if (points === 1) run += run.replace("M", "L");
      if (run) out.push(run);
      run = "";
      points = 0;
    };
    columns.forEach((c, i) => {
      const v = runningOf(c, series);
      if (v === null) {
        end();
        return;
      }
      run += `${run ? "L" : "M"}${x(i)},${y(Number(v))}`;
      points += 1;
    });
    end();
    return out;
  };
  // Each target's name on its line, all on the same side of their lines (targetLabels).
  const drawn = (
    [
      ["budget", targets?.budget ?? null, t.finances.budgetLine],
      ["sold", targets?.sold ?? null, t.finances.soldLine],
    ] as const
  ).flatMap(([key, value, words]) =>
    value === null ? [] : [{ key, at: y(Number(value)), text: fill(words, { amount: plain(lang, value) }) }],
  );
  const labels = targetLabels(
    drawn.map((line) => line.at),
    PLOT,
  );
  const lines = drawn.map((line, i) => ({ ...line, label: labels[i] ?? line.at - 5 }));
  const point = shown === null ? undefined : columns[shown];
  return (
    <svg className="to-date pointer-events-none absolute top-0 left-0 overflow-visible" width={width} height={PLOT} aria-hidden="true">
      {lines.map((line) => (
        <g key={line.key} className={cn("target", line.key)}>
          <line
            x1={0}
            x2={width}
            y1={line.at}
            y2={line.at}
            strokeWidth={1.5}
            strokeDasharray="6 4"
            className="stroke-ink-2 forced-colors:stroke-[GrayText]"
          />
          <text
            x={4}
            y={line.label}
            paintOrder="stroke"
            strokeWidth={3}
            strokeLinejoin="round"
            className="fill-ink-2 stroke-surface text-note tabular-nums forced-colors:fill-[CanvasText] forced-colors:stroke-[Canvas]"
          >
            {line.text}
          </text>
        </g>
      ))}
      {(["cost", "revenue"] as const).map((series) =>
        runs(series).map((d) => (
          <path
            key={`${series}-${d}`}
            d={d}
            fill="none"
            strokeWidth={2}
            strokeLinecap="round"
            strokeLinejoin="round"
            className={cn(
              "line",
              series,
              series === "cost"
                ? "stroke-series-cost forced-colors:stroke-[CanvasText]"
                : "stroke-series-invoiced forced-colors:stroke-[Highlight]",
            )}
          />
        )),
      )}
      {point && shown !== null
        ? (["cost", "revenue"] as const).map((series) => {
            const v = runningOf(point, series);
            return v === null ? null : (
              <circle
                key={series}
                cx={x(shown)}
                cy={y(Number(v))}
                r={4.5}
                strokeWidth={2}
                className={cn(
                  "point stroke-surface forced-colors:stroke-[Canvas]",
                  series,
                  series === "cost"
                    ? "fill-series-cost forced-colors:fill-[CanvasText]"
                    : "fill-series-invoiced forced-colors:fill-[Highlight]",
                )}
              />
            );
          })
        : null}
    </svg>
  );
}

/** What a panel of summed months says in place of a project's words: each figure is a sum of sheets, not a cell. */
export interface Summed {
  /** Its heading, a section of the page (h2) rather than of a project's Økonomi (h3). */
  readonly title: string;
  /** The heading's id, where a page's sections bar leads to it. */
  readonly id?: string;
  /** What the months are, in place of "Fra Budgetarket …": behind the ⓘ. */
  readonly notes: readonly string[];
  /** What is left out of the sum, or can't be added up: in sight under the chart. */
  readonly warnings?: readonly string[] | undefined;
  /** What a month with nothing in it means. */
  readonly blank: string;
  /** What is said when no month records anything. */
  readonly empty: string;
  /** The chart's months, where they are laid on a wider span than the figures' own (Tidslinje's, so the two line up). */
  readonly chart?: Finances | undefined;
  /** The chart's left margin, where it lines up with a timeline above it. */
  readonly inset?: string | undefined;
}

/** Month by month: a project's, or the portfolio's added up. */
export function MonthsPanel({
  t,
  lang,
  finances,
  summed,
  targets,
  from = null,
}: {
  t: DesktopUi;
  lang: Lang;
  finances: Finances;
  summed?: Summed;
  /** A project's budget and sold price: given, the chart can also be seen to date, its running totals against them. */
  targets?: Targets;
  /** Where the figures are from, where that needs saying. */
  from?: ReactNode;
}) {
  const [asTable, setAsTable] = useState(false);
  const [view, setView] = useState<MonthsView>("month");
  // The months taken on the chart; none while every month is said (and as a table, or to date).
  const [span, setSpan] = useState<Span | null>(null);
  // A project's has one id, for its page's sections bar (ending.tsx); Nøgletal's months are given theirs.
  const titleId = summed?.id ?? "months-title";
  const about = useAbout();
  const fold = useFold(titleId);
  const title = summed?.title ?? t.finances.monthsTitle;
  const Heading = summed ? "h2" : "h3";
  const columns = columnsOf(finances, lang, currentMonth(new Date()), t.finances);
  const anything = columns.some((c) => recorded(c.figures));
  const disagree = monthsAgainstLines(finances, columns);
  const warnings = summed?.warnings ?? [];
  // A foot only where it has something to say: what is in it otherwise waits behind the ⓘ.
  const foot = disagree !== null || finances.moreMonths > 0 || warnings.length > 0 || asTable;
  // Two Indtægter i alt rows that don't agree leave the revenue unknown for that, said as such (the fourth review of #57).
  const revenueWhy = finances.revenueTotalsDisagree ? (summed ? t.finances.totalsDisagreeDerived : t.finances.totalsDisagree) : undefined;
  const chartColumns = summed?.chart ? columnsOf(summed.chart, lang, currentMonth(new Date()), t.finances) : columns;
  // What the sentence says: the months taken, or every month that has come of those shown (the table shows every month
  // the sheet has; the chart, where it is given months of its own, those).
  const spans = !asTable && !(targets && view === "total");
  const shownColumns = asTable ? columns : chartColumns;
  const taken = spans && span ? spanBounds(span) : null;
  const bounds = taken ?? reachedBounds(shownColumns);
  const sum = bounds ? sumMonths(shownColumns, bounds.lo, bounds.hi) : null;
  // Læg tilbage goes as the months come back: the keyboard is handed to the chart, on the month it was on.
  const putBack = () => {
    setSpan(null);
    document.querySelector<HTMLElement>(`figure[aria-labelledby="${CSS.escape(titleId)}"] .column[tabindex="0"]`)?.focus();
  };

  return (
    <Panel className="finance pt-1" aria-labelledby={titleId}>
      {/* Where the title and the controls don't fit side by side (a phone), the controls go under the title. */}
      <header data-fold-head="" className={cn(HEADER, "flex-wrap gap-y-2")}>
        <div className="flex shrink-0 items-center gap-1.5">
          <Heading id={titleId} className={cn(TITLE, "scroll-mt-[64px]")}>
            <FoldTitle fold={fold}>{title}</FoldTitle>
          </Heading>
          {fold?.open === false ? null : <AboutButton about={about} of={titleId} />}
          {from}
        </div>
        <FoldSays fold={fold}>
          {anything && sum ? (
            // A sentence, so only where there is room for one.
            <span className="max-[600px]:sr-only">{monthsSays(t, lang, sum, taken !== null, finances.revenueTotalsDisagree === true)}</span>
          ) : null}
        </FoldSays>
        {anything ? (
          <div className="fold-rest flex shrink-0 items-center gap-3">
            {taken ? <QuietButton onClick={putBack}>{t.finances.putBack}</QuietButton> : null}
            {targets && !asTable ? (
              <Segmented label={t.finances.view}>
                {(
                  [
                    ["month", t.finances.perMonth],
                    ["total", t.finances.toDate],
                  ] as const
                ).map(([key, word]) => (
                  <Segment
                    key={key}
                    pressed={view === key}
                    onClick={() => {
                      setSpan(null);
                      setView(key);
                    }}
                  >
                    {word}
                  </Segment>
                ))}
              </Segmented>
            ) : null}
            <button
              type="button"
              className={LINK}
              onClick={() => {
                setSpan(null);
                setAsTable((v) => !v);
              }}
            >
              {asTable ? t.finances.showChart : t.finances.showTable}
            </button>
          </div>
        ) : null}
      </header>
      <AboutText about={about} className="px-5 pb-[10px] [&>*+*]:mt-1">
        {(summed?.notes ?? [t.finances.monthsNote]).map((note) => (
          <p key={note}>{note}</p>
        ))}
      </AboutText>
      {/* The answer first: what the months come to, said to a screen reader as a span is taken. */}
      {anything && sum ? (
        <p
          aria-live="polite"
          className="months-says m-0 px-5 pt-[2px] pb-2 font-semibold text-lead text-ink leading-[1.3] tracking-[-0.018em] tabular-nums"
        >
          {monthsSays(t, lang, sum, taken !== null, finances.revenueTotalsDisagree === true)}
        </p>
      ) : null}
      {!anything ? (
        <p className="m-0 px-5 pt-[2px] pb-4 text-ink-3">{summed?.empty ?? t.finances.noMonths}</p>
      ) : asTable ? (
        <ScrollX className="table-edge relative">
          <table className={cn(TABLE, "months")}>
            <caption className="sr-only">{title}</caption>
            <thead>
              <tr>
                <th scope="col" className={HEAD}>
                  {t.finances.month}
                </th>
                <th scope="col" className={cn(HEAD, NUM)}>
                  {t.finances.cost}
                </th>
                <th scope="col" className={cn(HEAD, NUM)}>
                  {t.finances.invoiced}
                </th>
                <th scope="col" className={cn(HEAD, NUM)}>
                  {t.finances.costSoFar}
                </th>
                <th scope="col" className={cn(HEAD, NUM)}>
                  {t.finances.invoicedSoFar}
                </th>
              </tr>
            </thead>
            <tbody>
              {columns.map((c) => (
                // This month's name in bold.
                <tr key={c.key} aria-current={c.current ? "date" : undefined}>
                  <th scope="row" className={cn(CELL, "min-w-[200px]", c.current ? "font-semibold" : "font-normal")}>
                    {c.name}
                  </th>
                  <td className={cn(CELL, NUM)}>
                    <SheetAmount t={t} lang={lang} value={c.figures.cost} blankIs={summed?.blank} derived={summed !== undefined} />
                  </td>
                  <td className={cn(CELL, NUM)}>
                    <SheetAmount
                      t={t}
                      lang={lang}
                      value={c.figures.revenue}
                      blankIs={summed?.blank}
                      derived={summed !== undefined}
                      errorIs={revenueWhy}
                    />
                  </td>
                  <td className={cn(CELL, NUM)}>
                    <SheetAmount t={t} lang={lang} value={c.running.cost} blankIs={t.finances.nothingYet} derived />
                  </td>
                  <td className={cn(CELL, NUM)}>
                    <SheetAmount t={t} lang={lang} value={c.running.revenue} blankIs={t.finances.nothingYet} derived errorIs={revenueWhy} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </ScrollX>
      ) : (
        <MonthChart
          t={t}
          lang={lang}
          revenueWhy={revenueWhy}
          columns={chartColumns}
          summed={summed !== undefined}
          inset={summed?.inset}
          labelledBy={titleId}
          view={targets ? view : "month"}
          targets={targets}
          span={span}
          setSpan={setSpan}
          sum={sum}
        />
      )}
      {foot ? (
        <footer className={cn(PANEL_FOOT, "[&_p]:m-0 [&_p]:text-ink-3")}>
          {disagree ? (
            <p>
              {fill(t.finances.monthsVsLines, {
                months: formatMoney(lang, disagree.months, "DKK"),
                lines: formatMoney(lang, disagree.lines, "DKK"),
              })}
            </p>
          ) : null}
          {finances.moreMonths > 0 ? (
            <p>{finances.moreMonths === 1 ? t.finances.moreMonthsOne : fill(t.finances.moreMonths, { count: finances.moreMonths })}</p>
          ) : null}
          {warnings.map((warning) => (
            <p key={warning}>{warning}</p>
          ))}
          {/* Only where the table is shown: the chart's own figures (its readout) are to the øre. */}
          {asTable ? <p className="rounded-note">{t.finances.rounded}</p> : null}
        </footer>
      ) : null}
    </Panel>
  );
}

/** Økonomi: a Budgetark's costs by type and its months. Nothing without a Budgetark. */
export function FinancesSection({
  t,
  lang,
  row,
  editing,
  economicInvoiced,
}: {
  t: DesktopUi;
  lang: Lang;
  row: ProjectRow;
  /** Budget edits: a cost line's revised budget can be set here. */
  editing?: BudgetEditing | undefined;
  /** What e-conomic says is invoiced, which the export sets beside the payment plan's (DESK-075). */
  economicInvoiced?: EconomicInvoiced | undefined;
}) {
  const finances = row.plan?.finances;
  if (!finances) return null;
  return (
    // A panel never grows past the page to fit its table: the table scrolls inside it.
    <section className="finances grid grid-cols-[minmax(0,1fr)] gap-4" aria-labelledby="finances-title">
      {/* The section's title over its panels, the export at its right, the quiet button a size under a page's. */}
      <header className="finances-head mt-8 mb-[-4px] flex flex-wrap items-end justify-between gap-4">
        <h2 id="finances-title" className="section-title m-0 scroll-mt-[64px] font-semibold text-title text-ink tracking-[-0.005em]">
          {t.finances.title}
        </h2>
        {/* Something to export: its lines and months, or, where the sheet holds too much text for them, the changes
            still to be signed it does carry. */}
        {finances.leftOut && (row.plan?.unsigned?.changes?.length ?? 0) === 0 ? null : (
          <ExportButton
            t={t}
            lang={lang}
            words={() => [t.export.finances, row.number, row.name]}
            report={() => financesReport(t, lang, row, finances, currentMonth(new Date()), economicInvoiced)}
          />
        )}
      </header>
      {finances.leftOut ? (
        <Panel as="div" className="py-4">
          <p className="m-0 mb-3 px-5 text-ink-3">{t.finances.leftOut}</p>
          {/* Edits on a sheet whose lines aren't shown: said, never dropped unseen. */}
          <UnplacedEdits t={t} lang={lang} who={whoOf(row)} unplaced={row.adjusted?.unplaced ?? []} editing={editing} />
        </Panel>
      ) : (
        <>
          {finances.groups.length > 0 ? (
            <CostsPanel t={t} lang={lang} finances={finances} row={row} editing={editing} />
          ) : (row.adjusted?.unplaced.length ?? 0) > 0 ? (
            <Panel as="div" className="pt-4">
              <UnplacedEdits t={t} lang={lang} who={whoOf(row)} unplaced={row.adjusted?.unplaced ?? []} editing={editing} />
            </Panel>
          ) : null}
        </>
      )}
    </section>
  );
}

/** A project's costs and invoicing month by month, from the Budgetark: with the sections that fold, below the money. */
export function ProjectMonths({ t, lang, row }: { t: DesktopUi; lang: Lang; row: ProjectRow }) {
  // The months are the sheet's, and are held against its own lines.
  const finances = bySheet(row).plan?.finances;
  if (!finances || finances.leftOut) return null;
  return (
    <MonthsPanel
      t={t}
      lang={lang}
      finances={finances}
      targets={{
        budget: row.costBudget.state === "known" ? row.costBudget.amount : null,
        sold: row.revenue.state === "known" ? row.revenue.amount : null,
      }}
      from={twoSources(row) ? <FromExcel word={t.kalkyle.excel} /> : null}
    />
  );
}
