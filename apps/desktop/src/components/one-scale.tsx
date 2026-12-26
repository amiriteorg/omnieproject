import type { Dec } from "@omnie/finance";
import { type DesktopUi, fill, type Lang } from "@omnie/localization";
import type { ReactNode } from "react";
import { FromExcel } from "@/components/from-excel.tsx";
import { Icon } from "@/icons.tsx";
import type { OneScale as Scale } from "@/lib/one-scale.ts";
import { cn } from "@/lib/utils.ts";
import { whole } from "@/views/stade-chart.tsx";

// Hvor projektet står, on Resultat: sold, spent and invoiced as three bars on one scale, with the budget's end drawn down
// through them. Spent past that line is red, and only what is over or left is said beside it. The boxes with every figure to
// the øre and how it is worked out are on Alt.

export const BAR = "absolute inset-y-0 min-w-[2px] rounded-[5px]";
const TRACK = "relative h-[22px] @max-[520px]/work:order-last @max-[520px]/work:col-span-2";

/** One of the bars: what it is, the bar, and its amount with what is over or left under it. */
export function ScaleRow({
  of,
  name,
  mark,
  amount,
  says,
  bad = false,
  children,
}: {
  of: string;
  name: string;
  mark?: ReactNode;
  amount: string;
  says: string;
  bad?: boolean;
  children: ReactNode;
}) {
  return (
    <li
      data-of={of}
      className="scale-row col-span-3 grid grid-cols-subgrid items-center gap-y-1.5 @max-[520px]/work:col-span-2 @max-[520px]/work:items-end"
    >
      <span className="grid min-w-0 gap-0.5">
        <span className="flex items-center gap-1.5 font-medium text-body text-ink">
          {name}
          {mark}
        </span>
      </span>
      <span aria-hidden="true" className={TRACK}>
        {children}
      </span>
      <span className="grid justify-items-end gap-0.5 text-right">
        <span className="font-semibold text-body text-ink tabular-nums">{amount}</span>
        <span className={cn("scale-says flex items-center gap-1 text-note tabular-nums", bad ? "font-medium text-bad" : "text-ink-3")}>
          {bad ? <Icon name="attention" size={12} /> : null}
          {says}
        </span>
      </span>
    </li>
  );
}

/** The budget's end, drawn down through a bar, at `at` percent: the gap between the rows is its too. */
export function BudgetLine({ at }: { at: number }) {
  return (
    <span
      className="scale-budget absolute -inset-y-[9px] w-0 border-ink border-l-[1.5px] border-dashed @max-[520px]/work:inset-y-[-3px]"
      style={{ left: `${at}%` }}
    />
  );
}

export const SCALE =
  "m-0 grid list-none grid-cols-[auto_minmax(0,1fr)_auto] gap-x-4 gap-y-4 p-0 @max-[520px]/work:grid-cols-[minmax(0,1fr)_auto]";

export function OneScale({ t, lang, s, sheet }: { t: DesktopUi; lang: Lang; s: Scale; sheet: boolean }) {
  const w = t.project.scale;
  const says = (template: string, d: Dec) => fill(template, { amount: whole(lang, d.abs()) });
  const over = s.left.isNegative() && !s.left.isZero();
  const beyond = s.toInvoice.isNegative() && !s.toInvoice.isZero();
  const at = (n: number) => `${n}%`;
  const budget = <BudgetLine at={s.at.budget} />;
  return (
    <ul className={cn(SCALE, "one-scale pb-5")}>
      <ScaleRow
        of="sold"
        name={t.columns.revenue}
        amount={whole(lang, s.sold)}
        says={`${says(w.budget, s.budget)} · ${says(w.db, s.db)}`}
        mark={sheet ? <FromExcel word={t.kalkyle.excel} /> : null}
      >
        <span
          className={cn(BAR, "scale-costs left-0 bg-series-cost opacity-35 forced-colors:border forced-colors:bg-transparent")}
          style={{ width: `calc(${at(s.at.budget)} - 1px)` }}
        />
        <span
          className={cn(BAR, "scale-db bg-gain forced-colors:bg-[CanvasText]")}
          style={{ left: `calc(${at(s.at.budget)} + 1px)`, width: at(Math.max(0, s.at.sold - s.at.budget)) }}
        />
        {budget}
      </ScaleRow>
      <ScaleRow of="spent" name={w.spent} amount={whole(lang, s.spent)} says={says(over ? w.over : w.left, s.left)} bad={over}>
        <span
          className={cn(BAR, "scale-spent left-0 bg-series-cost forced-colors:bg-[CanvasText]", over && "rounded-r-none")}
          style={{ width: at(Math.min(s.at.spent, s.at.budget)) }}
        />
        {over ? (
          <span
            className={cn(BAR, "scale-over rounded-l-none bg-bad forced-colors:bg-[Highlight]")}
            style={{ left: at(s.at.budget), width: at(s.at.spent - s.at.budget) }}
          />
        ) : null}
        {budget}
      </ScaleRow>
      <ScaleRow
        of="invoiced"
        name={t.columns.invoiced}
        amount={whole(lang, s.invoiced)}
        says={s.toInvoice.isZero() ? w.all : says(beyond ? w.beyond : w.toInvoice, s.toInvoice)}
      >
        <span className={cn(BAR, "inset-x-0 border border-[var(--rim)] bg-[var(--track)]")} style={{ right: at(100 - s.at.sold) }} />
        <span
          className={cn(BAR, "scale-invoiced left-0 bg-series-invoiced forced-colors:bg-[CanvasText]")}
          style={{ width: at(s.at.invoiced) }}
        />
      </ScaleRow>
    </ul>
  );
}
