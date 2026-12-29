import { type DesktopUi, formatPercent, type Lang } from "@omnie/localization";
import type { ReactNode } from "react";
import { ChartKey } from "../components/panel.tsx";
import { type RateSize, share, type TrackState } from "../lib/rate-track.ts";
import { cn } from "../lib/utils.ts";
import { OPEN_PART } from "./subcontracts-chart.tsx";

// A project's payment plan as a picture (its Betaling tab): what is left to invoice, how far the invoicing has got, and
// the plan as one bar, each instalment as wide as its amount. Invoiced is filled, to come is open, overdue is red, as
// Betalingsplaner's Rater has them. The words and figures carry it; the bar is drawn for the eye.

const PART: Record<TrackState, string> = {
  invoiced: "bg-series-invoiced forced-colors:forced-color-adjust-none forced-colors:bg-[Highlight]",
  overdue: "bg-bad forced-colors:forced-color-adjust-none forced-colors:bg-[CanvasText]",
  // Invoiced, and the money hasn't come: red over the blue it would be, so it isn't one that was never invoiced.
  unpaid:
    "bg-[repeating-linear-gradient(135deg,var(--bad-fill)_0_7px,color-mix(in_srgb,var(--bad-fill)_72%,var(--surface))_7px_11px)] forced-colors:forced-color-adjust-none forced-colors:bg-[CanvasText]",
  coming: cn("[--part:var(--series-invoiced)]", OPEN_PART),
};
const SWATCH = "size-[10px] rounded-[4px]";

/** A plan's instalments as one bar, each as wide as its amount. */
export function RateBar({ parts, className }: { parts: readonly RateSize[]; className?: string }) {
  const { drawn } = share(parts);
  return (
    <span aria-hidden="true" className={cn("rate-bar flex h-[32px] gap-[3px]", className)}>
      {drawn.map((p) => (
        <span
          key={p.key}
          data-state={p.state}
          className={cn("block h-full min-w-[4px] rounded-[8px]", PART[p.state])}
          style={{ flex: `${p.size} 1 0` }}
        />
      ))}
    </span>
  );
}

/** Beside a large figure of what is late: the whole plan as its bar, the late one red, with when it was due over it. */
export function PlanBeside({
  parts,
  says,
  of,
}: {
  parts: readonly RateSize[];
  says: string /** The instalment it is the date of. */;
  of: string;
}) {
  const { drawn } = share(parts);
  const at = drawn.findIndex((p) => p.key === of);
  const all = drawn.reduce((sum, p) => sum + p.size, 0);
  const before = drawn.slice(0, Math.max(0, at)).reduce((sum, p) => sum + p.size, 0);
  // Over the middle of its part, and within the bar at either end.
  const middle = at < 0 ? 100 : ((before + (drawn[at]?.size ?? 0) / 2) / all) * 100;
  return (
    // Up into the row of the tile's name: it takes no height of its own, so nothing under it moves when it goes.
    <span className="plan-beside -mt-6 grid w-[46%] shrink-0 gap-1.5">
      <span
        className="plan-beside-date relative w-max max-w-full truncate font-medium text-note opacity-80"
        style={{ left: `${middle}%`, transform: `translateX(-${middle}%)` }}
      >
        {says}
      </span>
      <RateBar parts={parts} className="h-[28px]" />
    </span>
  );
}

export function RateTrack({
  t,
  lang,
  left,
  parts,
}: {
  t: DesktopUi;
  lang: Lang;
  /** What is left to invoice, as it is written. */
  left: ReactNode;
  /** The plan's instalments and change orders, in its order; one whose amount isn't known isn't drawn, nor counted. */
  parts: readonly RateSize[];
}) {
  const { drawn, percent } = share(parts);
  const r = t.paymentPlans.rates;
  const has = (state: TrackState) => drawn.some((p) => p.state === state);
  return (
    <div className="rate-track px-5 pt-3 pb-4">
      <dl className="m-0 mb-3 flex items-end justify-between gap-4">
        <div className="min-w-0">
          <dt className="text-body text-ink-3">{t.payments.left}</dt>
          <dd className="rate-left m-0 mt-1 whitespace-nowrap font-semibold text-[30px] text-ink leading-[1.1] tracking-[-0.03em] tabular-nums">
            {left}
          </dd>
        </div>
        {percent === null ? null : (
          <div className="flex-none text-right">
            <dt className="text-body text-ink-3">{t.payments.invoiced}</dt>
            <dd className="rate-percent m-0 mt-1 font-semibold text-lead text-ink leading-[1.2] tabular-nums">
              {formatPercent(lang, percent, 0)}
            </dd>
          </div>
        )}
      </dl>
      {drawn.length === 0 ? null : (
        <>
          <RateBar parts={parts} className="mb-3" />
          <ChartKey
            keys={[
              ...(has("invoiced") ? [[cn(SWATCH, PART.invoiced), r.invoiced] as const] : []),
              ...(has("unpaid") ? [[cn(SWATCH, PART.unpaid), r.unpaid] as const] : []),
              ...(has("overdue") ? [[cn(SWATCH, PART.overdue), r.overdue] as const] : []),
              ...(has("coming") ? [[cn(SWATCH, PART.coming), r.coming] as const] : []),
            ]}
          />
        </>
      )}
    </div>
  );
}
