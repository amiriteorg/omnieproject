import { type DesktopUi, fill, formatAmount, formatPercent, type Lang } from "@omnie/localization";
import { SaysOf } from "../components/fold.tsx";
import { BAR, BudgetLine, SCALE, ScaleRow } from "../components/one-scale.tsx";
import { PANEL_FOOT, Panel, PanelHead, SourceFile } from "../components/panel.tsx";
import { TAG } from "../components.tsx";
import { Icon } from "../icons.tsx";
import {
  fromEconomy,
  hoursFigure,
  offerDifference,
  progressFilled,
  sectionsAgainstBudget,
  sectionsShown,
  thisWeek,
  toTenths,
} from "../lib/hours.ts";
import { type HoursScale, hoursScale } from "../lib/hours-scale.ts";
import type { ProjectRow, SheetValue } from "../lib/ipc.ts";
import { cn } from "../lib/utils.ts";

// Timer on a project's page: the workbook's Timeregistrering, read beside its Budgetark. The budgeted hours, the hours
// produced and used and how far apart, the completion, and what the sheet has from Øko (site manager, waiting, weather)
// where it is filled in; then, behind a disclosure, the hours budget by section. A block of 0s nobody has filled in
// says "Ikke udfyldt endnu", never 0 (omnie_files::template::hours has the rule). Hours to the tenth for display.

/** Hours to the tenth in the language's way, "76,7 t", with a true minus sign. */
function hoursText(t: DesktopUi, lang: Lang, hours: string): string {
  const tenths = toTenths(hours) ?? hours;
  return fill(t.hours.unit, { hours: formatAmount(lang, tenths, 1).replace(/^-/, "−") });
}

/** One figure as the panel shows it: hours, or in Ink 3 why there are none ("Ikke udfyldt endnu", or a "?" for a cell
 * that can't be read). */
function Hours({ t, lang, value }: { t: DesktopUi; lang: Lang; value: SheetValue | null }) {
  const f = hoursFigure(value);
  if (f.state === "hours") return <>{hoursText(t, lang, f.hours)}</>;
  // Words, not a figure: at the text's own size, and free to wrap in a narrow column.
  if (f.state === "not-filled" || f.state === "absent") {
    return <span className="hours-unfilled whitespace-normal font-normal text-body text-ink-3 tracking-normal">{t.hours.notFilled}</span>;
  }
  const why = f.state === "unreadable" ? t.hours.error : t.hours.tooLarge;
  return (
    <span className="missing text-ink-3" title={why}>
      <span aria-hidden="true">?</span>
      <span className="sr-only">{why}</span>
    </span>
  );
}

const FIGURE_VALUE = "m-0 mt-[6px] whitespace-nowrap font-semibold text-lead leading-[1.2] tracking-[-0.015em] tabular-nums";

/** The hours used beside the hours the work done was worth, on one scale with the budget's end down through both: past what
 * was produced, the used ones are red. */
function HoursBars({ t, lang, s }: { t: DesktopUi; lang: Lang; s: HoursScale }) {
  const h = t.hours;
  const over = s.used > s.produced;
  // A tenth only where there is one: "1.153 t", "42,5 t".
  const text = (hours: string) => fill(h.unit, { hours: formatAmount(lang, hours, hours.includes(".") ? 1 : 0) });
  return (
    <ul className={cn(SCALE, "hours-bars px-5 pt-4 pb-5")}>
      <ScaleRow of="produced" name={h.produced} amount={text(s.text.produced)} says={fill(h.scale.budget, { hours: text(s.text.budget) })}>
        <span className={cn(BAR, "left-0 bg-series-earned forced-colors:bg-[CanvasText]")} style={{ width: `${s.produced}%` }} />
        <BudgetLine at={s.budget} />
      </ScaleRow>
      <ScaleRow
        of="used"
        name={h.consumed}
        amount={text(s.text.used)}
        says={s.text.apart === "0" ? "" : fill(over ? h.scale.more : h.scale.fewer, { hours: text(s.text.apart) })}
        bad={over}
      >
        <span
          className={cn(BAR, "left-0 bg-series-cost forced-colors:bg-[CanvasText]", over && "rounded-r-none")}
          style={{ width: `${Math.min(s.used, s.produced)}%` }}
        />
        {over ? (
          <span
            className={cn(BAR, "scale-over rounded-l-none bg-bad forced-colors:bg-[Highlight]")}
            style={{ left: `${s.produced}%`, width: `${s.used - s.produced}%` }}
          />
        ) : null}
        <BudgetLine at={s.budget} />
      </ScaleRow>
    </ul>
  );
}

export function HoursPanel({
  t,
  lang,
  row,
  quiet = false,
}: {
  t: DesktopUi;
  lang: Lang;
  row: ProjectRow;
  /** On the project's Hold tab: the bars, with the other figures behind them. */
  quiet?: boolean;
}) {
  const hours = row.plan?.hours;
  if (!row.plan || !hours) return null;
  const head = (
    <PanelHead
      id="hours-title"
      title={
        <>
          {t.hours.title}
          <span className={TAG}>{t.hours.source}</span>
        </>
      }
      info={t.hours.intro}
      says={
        hours.problem ? undefined : (
          <>
            <SaysOf>{t.hours.consumed}</SaysOf>
            <Hours t={t} lang={lang} value={hours.consumed} />
          </>
        )
      }
    />
  );
  if (hours.problem) {
    const why = (t.hours.why as Readonly<Record<string, string>>)[hours.problem.code] ?? t.hours.why.unreadable;
    return (
      <Panel className="hours-panel mt-4 pb-4" aria-labelledby="hours-title">
        {head}
        <p className="banner warning m-0 mx-5 mt-3" role="status">
          {fill(t.hours.problem, {
            sheet: hours.sheet || t.hours.heldBack,
            why: fill(why, { columns: hours.problem.params.columns ?? "" }),
          })}
        </p>
      </Panel>
    );
  }
  const filled = progressFilled(hours);
  // Until produced or used is filled in, the deviation between them is not a figure either.
  const figures: [string, SheetValue | null][] = [
    [t.hours.budget, hours.budget],
    [t.hours.produced, hours.produced],
    [t.hours.consumed, hours.consumed],
    [t.hours.deviation, filled ? hours.deviation : { state: "blank" }],
  ];
  const shown = figures.filter(([, v]) => v !== null);
  const economy = fromEconomy(hours);
  const week = thisWeek(hours);
  const differs = offerDifference(hours);
  const againstBudget = sectionsAgainstBudget(hours);
  const withheld = hours.withheld ?? 0;
  const sections = sectionsShown(hours);
  const completion =
    hours.completionBudget !== null || hours.completionActual !== null
      ? { budget: hours.completionBudget, actual: filled ? hours.completionActual : ({ state: "blank" } as const) }
      : null;
  const percent = (v: SheetValue | null) =>
    v?.state === "amount" ? formatPercent(lang, v.amount, 0).replace(/^-/, "−") : v?.state === "error" ? "?" : t.hours.notFilledInline;
  const scale = quiet ? hoursScale(hours) : null;
  const lines = (
    <>
      {completion ? (
        <p className="m-0">
          <span className="font-medium text-ink-2">{t.hours.completion}:</span>{" "}
          {fill(t.hours.completionIs, { budget: percent(completion.budget), actual: percent(completion.actual) })}
        </p>
      ) : null}
      {economy.length > 0 ? (
        <p className="hours-economy m-0">
          {economy.map(({ which, value }, i) => (
            <span key={which}>
              {i > 0 ? " · " : null}
              <span className="text-ink-2">{t.hours[which]}</span> <Hours t={t} lang={lang} value={value} />
            </span>
          ))}
        </p>
      ) : null}
      {week ? (
        <p className="m-0">
          {fill(t.hours.week, {
            produced: week.produced.state === "amount" ? hoursText(t, lang, week.produced.amount) : t.hours.notFilledInline,
            consumed: week.consumed.state === "amount" ? hoursText(t, lang, week.consumed.amount) : t.hours.notFilledInline,
          })}
          {hours.fitters?.state === "amount" ? ` ${fill(t.hours.fitters, { count: formatAmount(lang, hours.fitters.amount, 0) })}` : null}
        </p>
      ) : null}
    </>
  );
  return (
    <Panel className="hours-panel mt-4" aria-labelledby="hours-title">
      {head}
      {scale ? <HoursBars t={t} lang={lang} s={scale} /> : null}
      <dl
        hidden={scale !== null}
        className="hours-figures m-0 mt-[14px] grid grid-cols-4 gap-x-6 gap-y-4 px-5 [&[hidden]]:hidden @max-[700px]/work:grid-cols-2"
      >
        {shown.map(([label, value]) => (
          <div key={label} className="min-w-0">
            <dt className="text-body text-ink-3">{label}</dt>
            <dd className={FIGURE_VALUE}>
              <Hours t={t} lang={lang} value={value} />
            </dd>
          </div>
        ))}
      </dl>
      <div className="hours-lines mt-[14px] grid gap-[4px] px-5 pb-[14px] text-body tabular-nums">
        {scale ? null : lines}
        {differs !== null ? (
          <p className="hours-offer m-0 flex items-center gap-2 text-warn">
            <Icon name="attention" size={15} />
            {fill(t.hours.offerDiffers, { hours: hoursText(t, lang, differs) })}
          </p>
        ) : null}
        {againstBudget !== null ? (
          <p className="hours-against m-0 flex items-center gap-2 text-warn">
            <Icon name="attention" size={15} />
            {fill(t.hours.sectionsDiffer, {
              sections: hoursText(t, lang, againstBudget.sections),
              budget: hoursText(t, lang, againstBudget.budget),
            })}
          </p>
        ) : null}
      </div>
      <div className={cn(PANEL_FOOT, "hours-foot")}>
        {hours.leftOut ? <p className="m-0 text-ink-3">{t.hours.leftOut}</p> : null}
        {scale && (completion || economy.length > 0 || week) ? (
          <details className="hours-behind w-full text-ink-3">
            <summary>{t.project.endBehind}</summary>
            <div className="mt-2 grid gap-[4px] text-body text-ink tabular-nums">{lines}</div>
          </details>
        ) : null}
        {sections.length > 0 ? (
          <details className="hours-sections w-full text-ink-3">
            <summary>{t.hours.bySection}</summary>
            <table className="mt-[8px] w-full max-w-[720px] border-collapse text-body text-ink tabular-nums">
              <tbody>
                {sections.map((section, s) => (
                  // A section without a heading has no name to key on; its place is its identity.
                  // biome-ignore lint/suspicious/noArrayIndexKey: see above
                  <SectionRows key={s} t={t} lang={lang} label={section.label} hours={section.hours} tasks={section.tasks} />
                ))}
                <tr className="border-line-strong border-t font-semibold">
                  <th scope="row" className="py-[6px] pr-4 text-left">
                    {t.hours.total}
                  </th>
                  <td className="py-[6px] text-right">
                    <Hours t={t} lang={lang} value={hours.tasksTotal} />
                  </td>
                </tr>
              </tbody>
            </table>
            {hours.moreTasks > 0 ? <p className="m-0 mt-[4px]">{fill(t.hours.moreTasks, { count: hours.moreTasks })}</p> : null}
          </details>
        ) : null}
        {hours.unreadable && hours.unreadable.length > 0 ? (
          <p className="hours-unreadable m-0 text-ink-2">{fill(t.hours.unreadable, { cells: hours.unreadable.join(", ") })}</p>
        ) : null}
        {withheld > 0 ? (
          <p className="hours-withheld m-0 text-ink-3">
            {withheld === 1 ? t.hours.withheldOne : fill(t.hours.withheld, { count: withheld })}
          </p>
        ) : null}
        <SourceFile
          file={row.plan.file}
          sheet={hours.sheet || t.hours.heldBack}
          said={fill(t.hours.from, { sheet: hours.sheet || t.hours.heldBack, file: row.plan.file })}
        />
        {hours.also && hours.also.length > 0 ? (
          <p className="hours-also m-0 text-ink-3">{fill(t.hours.also, { sheets: hours.also.join(", ") })}</p>
        ) : null}
      </div>
    </Panel>
  );
}

/** A section's heading row with its hours, then its tasks, indented, each with the sheet's own warning where it has one. */
function SectionRows({
  t,
  lang,
  label,
  hours,
  tasks,
}: {
  t: DesktopUi;
  lang: Lang;
  label: string | null;
  hours: SheetValue;
  tasks: readonly { label: string; cell: string; hours: SheetValue; warning: string | null }[];
}) {
  return (
    <>
      <tr className="hours-section border-border border-t font-medium">
        <th scope="row" className="py-[6px] pr-4 text-left">
          {label === null ? t.hours.noSection : label || <span className="hours-held font-normal text-ink-3">{t.hours.heldBack}</span>}
        </th>
        <td className="py-[6px] text-right">
          <Hours t={t} lang={lang} value={hours} />
        </td>
      </tr>
      {tasks.map((task) => (
        <tr key={task.cell} className="hours-task">
          <th scope="row" className="py-[4px] pr-4 pl-[18px] text-left font-normal text-ink-2 [overflow-wrap:anywhere]">
            {task.label || <span className="hours-held text-ink-3">{t.hours.heldBack}</span>}
            {task.warning ? (
              <span className="hours-warning mt-[2px] flex items-center gap-[6px] text-note text-warn">
                <Icon name="attention" size={14} />
                {task.warning}
              </span>
            ) : null}
          </th>
          <td className="py-[4px] text-right align-top text-ink-2">
            <Hours t={t} lang={lang} value={task.hours} />
          </td>
        </tr>
      ))}
    </>
  );
}
