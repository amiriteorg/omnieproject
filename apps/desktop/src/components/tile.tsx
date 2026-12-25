import { parseDecimal } from "@omnie/finance";
import { type FirstUi, fill, formatMonth, type Lang } from "@omnie/localization";
import { type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode, useRef, useState } from "react";
import { type Tone, ToneDisc, WASH } from "@/components/tone.tsx";
import { Icon, type IconName } from "@/icons.tsx";
import { headlineAmount, headlineMoney } from "@/lib/finances.ts";
import { arc, gaugeTop, type MonthPoint, roundUnder } from "@/lib/pictures.ts";
import { type Finger, sideways } from "@/lib/sideways.ts";
import { cn } from "@/lib/utils.ts";

// The tiles a place opens on (the owner's choice of 2026-12-23: pictures first, few words, details a tap away) and what is
// drawn on them: a ring for a share, a gauge for the DG, bars for a budget, and months with a line to drag. Each drawing is
// hidden from a screen reader; the tile says the same in words.

/** A project's colour for what is drawn on its tiles (index.css's --tint). */
export const tint = (colour: number | undefined): CSSProperties | undefined =>
  colour === undefined ? undefined : ({ "--tint": `var(--project-${colour})` } as CSSProperties);

const TILE = "tile relative flex min-w-0 flex-col rounded-[24px] bg-card p-4 text-left text-ink min-[900px]:p-5";

/** A tile: its name, small and quiet, with its icon on a disc in the tone of what it says, over what it shows. With `go`, all of it is pressed and leads to the details; one with
 * something of its own to take hold of (`live`) has a button in its corner instead. */
export function Tile({
  name,
  icon,
  tone = "plain",
  go,
  live = false,
  dark = false,
  pressed,
  said,
  className,
  children,
}: {
  name: ReactNode;
  icon?: IconName;
  tone?: Tone;
  go?: (() => void) | undefined;
  live?: boolean;
  /** The one thing to do now, on ink. */
  dark?: boolean;
  /** For a tile that chooses what is shown below it: whether it is the one chosen. */
  pressed?: boolean | undefined;
  /** What the corner's button leads to, for a screen reader. */
  said?: string;
  className?: string;
  children: ReactNode;
}) {
  const head = (
    <span
      className={cn(
        "tile-name block min-w-0 text-body",
        !icon && "truncate",
        dark ? "text-primary-foreground" : icon ? "font-medium text-ink-2" : "text-ink-3",
      )}
    >
      {icon ? (
        <span className="flex items-center gap-2 max-[360px]:gap-1.5">
          <ToneDisc tone={tone} icon={icon} dark={dark} />
          {/* A long name takes two lines beside its icon, never cut on the narrowest phone. */}
          <span className="line-clamp-2 min-w-0 max-[420px]:line-clamp-3 whitespace-normal leading-[1.2] whole-name hyphens-none break-words">
            {name}
          </span>
        </span>
      ) : (
        name
      )}
    </span>
  );
  if (go && !live)
    return (
      <button
        type="button"
        aria-pressed={pressed}
        onClick={go}
        className={cn(
          TILE,
          "tile-press cursor-pointer border-0 font-normal",
          !dark && WASH[tone],
          dark && "bg-primary text-primary-foreground",
          className,
        )}
      >
        {head}
        {children}
      </button>
    );
  return (
    <section className={cn(TILE, !dark && WASH[tone], dark && "bg-primary text-primary-foreground", className)}>
      {go ? (
        <div className="flex items-start justify-between gap-2">
          {head}
          <button
            type="button"
            aria-label={said}
            title={said}
            onClick={go}
            className="tile-more -mt-3 -mr-3 grid size-[44px] shrink-0 cursor-pointer place-items-center rounded-full border-0 bg-transparent text-ink-3 hover:bg-hover hover:text-ink"
          >
            <Icon name="forward" size={16} />
          </button>
        </div>
      ) : (
        head
      )}
      {children}
    </section>
  );
}

/** A share as a ring: the used part in the tile's colour; past the whole, the whole ring, and what is past it in red. */
export function Ring({
  percent,
  over = false,
  stroke = 11,
  of,
  className,
  children,
}: {
  percent: number | null;
  /** More than the whole is a fault (a budget overspent), drawn in red. */
  over?: boolean;
  stroke?: number;
  /** What it is a share of, in one small word under the figure: the same ring says spent, done and invoiced on three places. */
  of?: string | undefined;
  className?: string;
  children?: ReactNode;
}) {
  const used = Math.min(100, percent ?? 0);
  const past = over && percent !== null && percent > 100 ? Math.min(100, percent - 100) : 0;
  const circle = { cx: 50, cy: 50, r: 50 - stroke / 2, fill: "none", strokeWidth: stroke, pathLength: 100 };
  const drawn = (share: number) => {
    const a = arc(share, stroke);
    return {
      strokeLinecap: a.round ? ("round" as const) : ("butt" as const),
      strokeDasharray: `${a.length} 100`,
      strokeDashoffset: -a.start,
    };
  };
  return (
    <span className={cn("share relative grid aspect-square place-items-center", className)}>
      <svg viewBox="0 0 100 100" aria-hidden="true" className="absolute inset-0 size-full -rotate-90">
        <circle {...circle} className="picture-rest stroke-[var(--tint-soft)]" />
        {used > 0 ? (
          <circle {...circle} {...drawn(used)} className="tile-draw stroke-[var(--tint)] forced-colors:stroke-[CanvasText]" />
        ) : null}
        {past > 0 ? <circle {...circle} {...drawn(past)} className="stroke-[var(--bad)] forced-colors:stroke-[Highlight]" /> : null}
      </svg>
      {of ? (
        <span className="grid justify-items-center gap-0.5 leading-none">
          {children}
          <span aria-hidden="true" className="ring-of text-[11px] text-ink-2 leading-none">
            {of}
          </span>
        </span>
      ) : (
        children
      )}
    </span>
  );
}

/** Half of a gauge's line, on its own scale of 100: how far a round end reaches past where the line stops. */
const GAUGE_END = (11 / (2 * Math.PI * 42)) * 100;

/** The DG on half a ring: where it ends in the tile's colour, what is gone since it was sold beside it, and a mark across it
 * at what it was sold at. Every gauge has the same end (`gaugeTop`). */
export function Gauge({ now, sold, className }: { now: number | null; sold: number | null; className?: string }) {
  const top = gaugeTop(now, sold);
  const at = (v: number) => Math.min(100, Math.max(0, (v / top) * 100));
  const upTo = (v: number) => `${Math.max(0.01, v - GAUGE_END)} 100`;
  const turn = (v: number) => `rotate(${(v / 100) * 180} 50 50)`;
  const [n, s] = [now === null ? 0 : at(now), sold === null ? 0 : at(sold)];
  const arc = { d: "M8 50 A42 42 0 0 1 92 50", fill: "none", strokeWidth: 11, strokeLinecap: "round" as const, pathLength: 100 };
  return (
    <svg viewBox="0 0 100 57" aria-hidden="true" className={className}>
      <path {...arc} className="picture-rest stroke-[var(--tint-soft)]" />
      {now !== null && s > n ? (
        <path {...arc} strokeDasharray={upTo(s)} className="stroke-[var(--gone)] forced-colors:stroke-[Highlight]" />
      ) : null}
      {n > 0 ? (
        <path {...arc} strokeDasharray={upTo(n)} className="tile-draw stroke-[var(--tint)] forced-colors:stroke-[CanvasText]" />
      ) : null}
      {sold !== null && s > 0 ? (
        <path
          d="M1.5 50H14.5"
          transform={turn(s)}
          className="gauge-sold fill-none stroke-[1.8] stroke-ink [stroke-linecap:round] forced-colors:stroke-[CanvasText]"
        />
      ) : null}
    </svg>
  );
}

/** What was meant and what it came to, side by side: past what was meant, the top of the second is red. */
export function TwoBars({ budget, spent }: { budget: number; spent: number }) {
  const most = Math.max(budget, spent, 1);
  const h = (v: number) => `${Math.max(3, (v / most) * 100)}%`;
  return (
    <span aria-hidden="true" className="flex h-full min-h-0 items-end gap-2.5">
      <span
        className="flex-1 rounded-[8px] bg-[var(--tint-soft)] forced-colors:border forced-colors:border-[CanvasText]"
        style={{ height: h(budget) }}
      />
      <span
        className="relative flex-1 overflow-clip rounded-[8px] bg-[var(--tint)] forced-colors:bg-[CanvasText]"
        style={{ height: h(spent) }}
      >
        {spent > budget ? (
          <span
            className="absolute inset-x-0 top-0 min-h-[5px] bg-bad forced-colors:bg-[Highlight]"
            style={{ height: `${((spent - budget) / spent) * 100}%` }}
          />
        ) : null}
      </span>
    </span>
  );
}

/** What is spent and what is invoiced, month by month as they add up, with a line to drag through them: the amounts follow
 * it (the owner's choice of 2026-12-23). By keyboard it is a slider: the arrows a month at a time, Home and End. */
export function Months({ t, lang, points, tall = false }: { t: FirstUi; lang: Lang; points: readonly MonthPoint[]; tall?: boolean }) {
  const last = points.length - 1;
  const [held, setHeld] = useState<string | null>(null);
  const found = points.findIndex((p) => p.month === held);
  const at = found < 0 ? last : found;
  const plot = useRef<HTMLDivElement>(null);
  const finger = useRef<Finger | null>(null);
  const point = points[at];
  if (!point || points.length < 2) return null;
  const both = point.invoiced !== null;
  const most = Math.max(1, ...points.flatMap((p) => [Number(p.spent), Number(p.invoiced ?? 0)]));
  const largest = parseDecimal(String(Math.round(most)));
  const x = (i: number) => (i / last) * 100;
  const y = (v: string) => 100 - (Math.max(0, Number(v)) / most) * 94;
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
            <span aria-hidden="true" className={cn("size-[9px] rounded-[3px]", swatch)} />
            {word}
            <span className="font-semibold text-lead text-ink tabular-nums">{headlineAmount(lang, parseDecimal(amount), largest)}</span>
          </span>
        ))}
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
          {(both ? [point.spent, point.invoiced ?? "0"] : [point.spent]).map((v, i) => (
            <span
              key={i === 0 ? "spent" : "invoiced"}
              aria-hidden="true"
              className={cn(
                "absolute size-[12px] -translate-x-1/2 -translate-y-1/2 rounded-full border-[3px] border-[var(--surface)]",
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
