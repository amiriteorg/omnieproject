import { type Dec, parseDecimal } from "@omnie/finance";
import { type FirstUi, fill, formatMonth, type Lang } from "@omnie/localization";
import { type KeyboardEvent, type PointerEvent, useRef, useState } from "react";
import { headlineAmount, headlineMoney } from "@/lib/finances.ts";
import { type MonthPoint, roundUnder } from "@/lib/pictures.ts";
import { type Finger, sideways } from "@/lib/sideways.ts";
import { cn } from "@/lib/utils.ts";

/** What is spent and what is invoiced, month by month as they add up, with a line to drag through them: the amounts follow
 * it (the owner's choice of 2026-12-23). By keyboard it is a slider: the arrows a month at a time, Home and End. */
export function Months({
  t,
  lang,
  points,
  tall = false,
  without = [],
}: {
  t: FirstUi;
  lang: Lang;
  points: readonly MonthPoint[];
  tall?: boolean;
  /** The projects with costs that have no months to be drawn in, by number: said, as the page's other sums count them. */
  without?: readonly string[];
}) {
  const last = points.length - 1;
  const [held, setHeld] = useState<string | null>(null);
  const found = points.findIndex((p) => p.month === held);
  const at = found < 0 ? last : found;
  const plot = useRef<HTMLDivElement>(null);
  const finger = useRef<Finger | null>(null);
  const point = points[at];
  if (!point || points.length < 2) return null;
  const both = point.invoiced !== null;
  const said = (amount: string, of: Dec) => headlineAmount(lang, parseDecimal(amount), of);
  const most = Math.max(1, ...points.flatMap((p) => [Number(p.spent), Number(p.invoiced ?? 0)]));
  const largest = parseDecimal(String(Math.round(most)));
  // Two lines apart never read as one amount: where "1,0 mio." would be both, they are said in thousands.
  const alike =
    both && Number(point.spent) !== Number(point.invoiced) && said(point.spent, largest) === said(point.invoiced ?? "0", largest);
  const scale = alike && most >= 1e6 ? parseDecimal("999999") : largest;
  const x = (i: number) => (i / last) * 100;
  const y = (v: string) => 100 - (Math.max(0, Number(v)) / most) * 94;
  const met = both && Math.abs(y(point.spent) - y(point.invoiced ?? "0")) < 6;
  const line = (of: (p: MonthPoint) => string) => points.map((p, i) => `${i === 0 ? "M" : "L"}${x(i)} ${y(of(p))}`).join("");
  const to = (i: number) => setHeld(points[Math.min(last, Math.max(0, i))]?.month ?? null);
  const drag = (e: PointerEvent<HTMLDivElement>) => {
    const box = plot.current?.getBoundingClientRect();
    if (box && box.width > 0) to(Math.round(((e.clientX - box.left) / box.width) * last));
  };
  const keys = (e: KeyboardEvent) => {
    const next = { ArrowLeft: at - 1, ArrowDown: at - 1, ArrowRight: at + 1, ArrowUp: at + 1, Home: 0, End: last }[e.key];
    if (next === undefined) return;
    e.preventDefault();
    to(next);
  };
  // With its year, always: "dec." on its own is this December to whoever reads it in December.
  const short = (month: string) => formatMonth(lang, month, "short");
  // One round amount to measure by.
  const line1 = roundUnder(most);
  const full = (amount: string) => headlineMoney(lang, parseDecimal(amount));
  return (
    <div className="months flex min-h-0 flex-1 flex-col">
      <div className="mt-1 flex flex-wrap items-baseline gap-x-5 gap-y-1">
        {(
          [
            [t.tiles.spentAll, point.spent, "bg-[var(--series-cost)] forced-colors:bg-[CanvasText]"],
            ...(both
              ? [
                  [
                    t.tiles.invoicedAll,
                    point.invoiced ?? "0",
                    "bg-[var(--series-invoiced)] forced-colors:border-2 forced-colors:border-[Highlight] forced-colors:bg-[Canvas]",
                  ] as const,
                ]
              : []),
          ] as const
        ).map(([word, amount, swatch]) => (
          <span key={word} className="flex items-baseline gap-1.5 text-body text-ink-3">
            <span aria-hidden="true" className={cn("size-[9px] rounded-[4px]", swatch)} />
            {word}
            <span className="font-semibold text-lead text-ink tabular-nums">{said(amount, scale)}</span>
          </span>
        ))}
        {without.length === 0 ? null : (
          <span className="months-without text-body text-ink-3">
            {without.length > 3
              ? fill(t.tiles.withoutMany, { count: without.length })
              : fill(t.tiles.without, { projects: without.join(", ") })}
          </span>
        )}
      </div>
      {/* Pressed or dragged anywhere on it, sideways; up and down still scrolls the page. */}
      <div
        className="months-hold relative mt-3 flex min-h-0 flex-1 cursor-ew-resize touch-pan-y select-none flex-col"
        {...sideways<HTMLDivElement>(finger, {
          onPointerDown: (e) => {
            if (e.button !== 0) return;
            e.currentTarget.setPointerCapture(e.pointerId);
            drag(e);
          },
          onPointerMove: (e) => {
            if (e.currentTarget.hasPointerCapture(e.pointerId)) drag(e);
          },
        })}
      >
        <div ref={plot} className={cn("relative mx-4 min-h-[110px] flex-1", tall && "min-h-[200px]")}>
          {line1 === null ? null : (
            <span
              aria-hidden="true"
              className="months-scale absolute -inset-x-4 border-border border-t text-note text-ink-3 tabular-nums"
              style={{ top: `${y(String(line1))}%` }}
            >
              <span className="absolute bottom-0.5 left-0">{headlineAmount(lang, parseDecimal(String(line1)), largest)}</span>
            </span>
          )}
          <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true" className="absolute inset-0 size-full overflow-visible">
            <path
              d={`${line((p) => p.spent)}L100 100L0 100Z`}
              className="fill-[color-mix(in_srgb,var(--series-cost)_20%,var(--surface))] forced-colors:fill-none"
            />
            <path d={line((p) => p.spent)} className="months-line stroke-[var(--series-cost)] forced-colors:stroke-[CanvasText]" />
            {both ? (
              <path
                d={line((p) => p.invoiced ?? "0")}
                className="months-line stroke-[var(--series-invoiced)] forced-colors:stroke-[Highlight] forced-colors:[stroke-dasharray:9_7]"
              />
            ) : null}
          </svg>
          {/* What comes after the line steps back. */}
          <span
            aria-hidden="true"
            className="absolute -inset-y-1 -right-1 bg-[color-mix(in_srgb,var(--surface)_70%,transparent)]"
            style={{ left: `${x(at)}%` }}
          />
          <span
            aria-hidden="true"
            className="absolute -top-1 bottom-0 w-[2px] -translate-x-1/2 bg-ink forced-colors:bg-[CanvasText]"
            style={{ left: `${x(at)}%` }}
          />
          {/* The first is larger where the two meet, so both are seen. */}
          {(both ? [point.spent, point.invoiced ?? "0"] : [point.spent]).map((v, i) => (
            <span
              key={i === 0 ? "spent" : "invoiced"}
              aria-hidden="true"
              className={cn(
                "absolute -translate-x-1/2 -translate-y-1/2 rounded-full border-[3px] border-[var(--surface)]",
                i === 0 && met ? "size-[18px]" : "size-[12px]",
                i === 0
                  ? "bg-[var(--series-cost)] forced-colors:bg-[CanvasText]"
                  : "bg-[var(--series-invoiced)] forced-colors:border-2 forced-colors:border-[Highlight] forced-colors:bg-[Canvas]",
              )}
              style={{ left: `${x(at)}%`, top: `${y(v)}%` }}
            />
          ))}
        </div>
        <div className="relative mx-4 h-[38px] text-note text-ink-3">
          {at / last > 0.35 ? <span className="absolute top-3 -left-4">{short(points[0]?.month ?? "")}</span> : null}
          {at / last < 0.65 ? <span className="absolute top-3 -right-4">{short(points[last]?.month ?? "")}</span> : null}
          <span
            role="slider"
            tabIndex={0}
            aria-label={t.tiles.month}
            aria-valuemin={0}
            aria-valuemax={last}
            aria-valuenow={at}
            aria-valuetext={fill(both ? t.tiles.monthSaid : t.tiles.monthSpent, {
              month: formatMonth(lang, point.month),
              spent: full(point.spent),
              invoiced: full(point.invoiced ?? "0"),
            })}
            onKeyDown={keys}
            className="months-knob absolute top-0 grid h-[34px] w-[84px] -translate-x-1/2 cursor-grab place-items-center rounded-full bg-primary px-2.5 font-semibold text-note text-primary-foreground active:cursor-grabbing"
            // At either end it stays on the tile.
            style={{ left: `clamp(26px, ${x(at)}%, calc(100% - 26px))` }}
          >
            {short(point.month)}
          </span>
        </div>
      </div>
    </div>
  );
}
