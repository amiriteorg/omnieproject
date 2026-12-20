import type { Dec } from "@omnie/finance";
import { type DesktopUi, fill, formatMoney, type Lang } from "@omnie/localization";
import { ChartKey } from "../components/panel.tsx";
import type { FirmRow } from "../lib/subcontracts.ts";
import { cn } from "../lib/utils.ts";
import { amount } from "./calculation-editor.tsx";

// Each firm's invoicing against its work done (module 8), on Underentreprenører and on a project's page: both as shares of
// the firm's contract, so firms of any size sit side by side. Work done is in the stade's earned orange, invoicing in its
// invoiced violet (validated apart for every colour vision, dataviz); the amounts are said beside each bar, and in words
// for a screen reader. The firms' table is its table view.

const kr = (lang: Lang, d: Dec) => formatMoney(lang, d.toDecimalPlaces(2).toFixed(), "DKK");
const share = (part: Dec | null, whole: Dec) =>
  part === null || whole.isZero() ? 0 : Math.max(0, Math.min(100, Number(part.dividedBy(whole).times(100).toFixed(2))));

export function FirmBars({ t, lang, rows, className }: { t: DesktopUi; lang: Lang; rows: readonly FirmRow[]; className?: string }) {
  const u = t.subcontracts;
  return (
    <div className={cn("firm-bars", className)}>
      <ChartKey
        keys={[
          ["h-[8px] w-[14px] bg-series-earned forced-colors:bg-[CanvasText]", u.chart.earned],
          ["h-[8px] w-[14px] bg-series-invoiced forced-colors:bg-[Highlight]", u.chart.invoiced],
        ]}
      />
      <ul className="m-0 mt-3 grid list-none gap-3.5 p-0">
        {rows.map((r) => {
          const earned = r.figures.earned;
          const label = fill(u.chart.label, {
            firm: r.firm.body.name,
            earned: earned ? kr(lang, earned) : u.chart.notMeasured,
            invoiced: kr(lang, r.figures.invoiced),
          });
          return (
            <li
              key={r.firm.head.id}
              className="grid grid-cols-[minmax(0,13rem)_minmax(0,1fr)_minmax(0,11rem)] items-center gap-x-4 text-[13px] @max-[700px]/work:grid-cols-[minmax(0,1fr)_minmax(0,9rem)]"
              title={label}
            >
              <span className="min-w-0 truncate font-medium text-ink @max-[700px]/work:col-start-1 @max-[700px]/work:row-start-1">
                {r.firm.body.name}
              </span>
              <span className="grid gap-[2px] @max-[700px]/work:col-span-2 @max-[700px]/work:row-start-2" aria-hidden="true">
                <span className="block h-[8px] rounded-[2px] bg-[var(--track)]">
                  <span
                    className="block h-full rounded-r-[4px] bg-series-earned forced-colors:bg-[CanvasText]"
                    style={{ width: `${share(earned, r.figures.contract)}%` }}
                  />
                </span>
                <span className="block h-[8px] rounded-[2px] bg-[var(--track)]">
                  <span
                    className="block h-full rounded-r-[4px] bg-series-invoiced forced-colors:bg-[Highlight]"
                    style={{ width: `${share(r.figures.invoiced, r.figures.contract)}%` }}
                  />
                </span>
              </span>
              <span className="grid text-right text-[12.5px] text-ink-2 tabular-nums @max-[700px]/work:col-start-2 @max-[700px]/work:row-start-1">
                <span className="sr-only">{label}</span>
                <span aria-hidden="true">{earned ? amount(lang, earned) : u.chart.notMeasured}</span>
                <span aria-hidden="true">{amount(lang, r.figures.invoiced)}</span>
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
