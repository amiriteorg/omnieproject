import type { Dec } from "@omnie/finance";
import { type DesktopUi, fill, formatMonth, formatPercent, type Lang, shortDates } from "@omnie/localization";
import { type CSSProperties, type KeyboardEvent, type PointerEvent, useLayoutEffect, useRef, useState } from "react";
import { LINK } from "../components/page.tsx";
import { ChartKey, Panel, PanelHead, Readout } from "../components/panel.tsx";
import { position, type Scale, scaleFor } from "../lib/chart.ts";
import { axisAmount, CROWDED, currentMonth } from "../lib/finances.ts";
import { type Finger, type Held, sideways } from "../lib/sideways.ts";
import type { MoneyMonth, StadeRow } from "../lib/stade-record.ts";
import { spaced } from "../lib/timeline.ts";
import { cn } from "../lib/utils.ts";
import { amount } from "./calculation-editor.tsx";
import { CELL, HEAD, NUM, TABLE } from "./finances.tsx";

// The stade's two charts (module 6), drawn to the dataviz method: a project's work done beside what it has invoiced, month
// by month, the gap between them washed in the colour of whichever is ahead; and across the projects, where the money is:
// invoiced ahead of the work above the line, work done and not yet invoiced below it. Work done is burnt orange, invoicing
// the violet it is everywhere (--series-earned, --series-invoiced: apart for every colour vision, never a status colour).
// Marks are thin (2px lines, bars at most 24px with a 4px rounded end, square at the baseline), the grid hairline and
// recessive, and text in the text inks. Each chart is one stop for the keyboard; the arrow keys, Home and End move
// between months, and the readout above says the month's figures, as the pointer does. The exact figures are the tables'.

// Shared with Nøgletal's month chart (views/key-figures-chart.tsx), so the two read alike.
export const HEIGHT = 246;
export const TOP = 12;
// Two lines under the plot: a month's short name, and its year under it where the year is said.
export const BOTTOM = 40;
export const LEFT = 64;

/** The width a chart has, measured, so its text is drawn at its own size and never scaled; never under `least`. */
export function useWidth(least = 280): [React.RefObject<HTMLDivElement | null>, number] {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(640);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => setWidth(Math.max(least, el.clientWidth));
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    return () => watch.disconnect();
  }, [least]);
  return [box, width];
}

/** A month's short name under the axis: "nov.", and "nov. 2026" where `year` (see `yearAt`). */
export function monthLabel(lang: Lang, month: string, year: boolean): string {
  const name = shortDates(lang, { month: "short", timeZone: "UTC" })
    .format(new Date(`${month}-01T00:00:00Z`))
    .replace(/\.$/, "");
  return year ? `${name} ${month.slice(0, 4)}` : name;
}

/** A month's name under the plot, as Tidslinje and Måned for måned write theirs (the audit of 2026-12-20, Charts 8): its
 * short name, and its year on a line under it where the year is said. */
export function MonthTick({ lang, month, x, year, className }: { lang: Lang; month: string; x: number; year: boolean; className: string }) {
  return (
    <text x={x} y={HEIGHT - BOTTOM + 17} textAnchor="middle" className={className} data-month={month}>
      <tspan x={x}>{monthLabel(lang, month, false)}</tspan>
      {year ? (
        <tspan x={x} dy={14}>
          {month.slice(0, 4)}
        </tspan>
      ) : null}
    </text>
  );
}

/** Which months are labelled, and which say their year under them, as Tidslinje and Måned for måned label theirs
 * (lib/finances.ts `columnsOf`, lib/timeline.ts `spaced`), so charts laid on one span label the same months (the audit of
 * 2026-12-20, Charts 8): every one where there is room (`band` px each), else this month first, then where a year starts,
 * then from the left; past 18 months every third, as Måned for måned. */
export function monthTicks(lang: Lang, months: readonly string[], band: number, now = currentMonth(new Date())) {
  const crowded = months.length > CROWDED;
  const labels = spaced(
    months.map((month, i) => {
      const year = i === 0 || month.endsWith("-01") ? month.slice(0, 4) : null;
      const current = month === now;
      return { short: !crowded || year !== null || current || i % 3 === 0 ? monthLabel(lang, month, false) : "", year, current };
    }),
    band,
  );
  return {
    show: (i: number) => (labels[i]?.short ?? "") !== "",
    year: (i: number) => (labels[i]?.year ?? null) !== null,
  };
}

/** The roving month: the one pointed at or focused, else `rest` (the newest). */
export function useMonth(count: number, rest = count - 1) {
  const [active, setActive] = useState<number | null>(null);
  const shown = active ?? rest;
  /** The pointer's handlers, for a chart whose months are `band` wide from LEFT. A mouse points; a finger taps or drags,
   * and lifting it keeps the month (a finger leaves on every lift); one that scrolls the page isn't the chart's
   * (lib/sideways.ts). `also` is what a chart does besides, heard at the same moments. A move that didn't move is the browser re-aiming a
   * resting mouse after the chart grew or shrank: it would take the month back from the keys, so it is ignored. */
  const finger = useRef<Finger | null>(null);
  const pointer = (band: number, also: Partial<Held<HTMLElement>> = {}) => {
    const at = (e: PointerEvent<HTMLElement>) =>
      Math.min(count - 1, Math.max(0, Math.floor((e.clientX - e.currentTarget.getBoundingClientRect().left - LEFT) / band)));
    return {
      ...sideways<HTMLElement>(finger, {
        ...also,
        onPointerDown: (e) => {
          setActive(at(e));
          also.onPointerDown?.(e);
        },
        onPointerMove: (e) => {
          if (e.pointerType !== "mouse" || e.movementX !== 0 || e.movementY !== 0) setActive(at(e));
          also.onPointerMove?.(e);
        },
      }),
      onPointerLeave: (e: PointerEvent<HTMLElement>) => {
        if (e.pointerType === "mouse") setActive(null);
      },
    };
  };
  const keys = (e: KeyboardEvent) => {
    const at = active ?? rest;
    const to: Readonly<Record<string, number>> = { ArrowLeft: at - 1, ArrowRight: at + 1, Home: 0, End: count - 1 };
    const next = to[e.key];
    if (next === undefined) return;
    e.preventDefault();
    setActive(Math.min(Math.max(next, 0), count - 1));
  };
  return { active, setActive, shown, keys, pointer };
}

export function Grid({ scale, width, plot, lang }: { scale: Scale; width: number; plot: number; lang: Lang }) {
  const largest = Math.max(...scale.ticks.map(Math.abs));
  return (
    <g>
      {scale.ticks.map((tick) => {
        const y = TOP + (1 - position(scale, tick)) * plot;
        return (
          <g key={tick}>
            <line
              x1={LEFT}
              x2={width}
              y1={y}
              y2={y}
              className={
                tick === 0 ? "stroke-line-strong forced-colors:stroke-[CanvasText]" : "stroke-border forced-colors:stroke-[GrayText]"
              }
              strokeWidth={1}
            />
            <text x={LEFT - 10} y={y + 4} textAnchor="end" className="fill-ink-3 text-note tabular-nums forced-colors:fill-[CanvasText]">
              {axisAmount(lang, tick, largest)}
            </text>
          </g>
        );
      })}
    </g>
  );
}

/** The band Halves' words are written in, beyond the outer lines of the axis. */
const HALF_ROOM = 18;

/** A scale with room for Halves' words: at each end with a half, it reaches HALF_ROOM px past its outer line, a band no
 * bar reaches, where the words are written (the QC of 2026-12-20: on a phone "↓ Udført, ikke faktureret" lay on May's
 * bar). The lines and their amounts are the scale's own; only the height they share shrinks by the bands. */
export function roomForHalves(scale: Scale, plot: number): Scale {
  const ends = (scale.top > 0 ? 1 : 0) + (scale.bottom < 0 ? 1 : 0);
  const perPx = (scale.top - scale.bottom) / (plot - ends * HALF_ROOM);
  return {
    ...scale,
    top: scale.top > 0 ? scale.top + perPx * HALF_ROOM : scale.top,
    bottom: scale.bottom < 0 ? scale.bottom - perPx * HALF_ROOM : scale.bottom,
  };
}

/** What the plot's two halves mean, written in them at the left (the audit of 2026-12-20, C9): below the line is money
 * going out in Ind og ud but money owed in Hvor er pengene. A half too small to hold its words goes without. On a halo
 * of the surface, so a bar under it doesn't hide it. */
export function Halves({ zero, plot, above, below }: { zero: number; plot: number; above: string; below: string }) {
  const room = 22;
  const text =
    "fill-ink-3 stroke-[var(--surface)] text-note [paint-order:stroke] [stroke-linejoin:round] [stroke-width:3px] forced-colors:fill-[CanvasText] forced-colors:stroke-[Canvas]";
  return (
    <g className="plot-halves">
      {zero - TOP >= room ? (
        <text x={LEFT + 6} y={TOP + 12} className={text}>
          ↑ {above}
        </text>
      ) : null}
      {TOP + plot - zero >= room ? (
        <text x={LEFT + 6} y={TOP + plot - 6} className={text}>
          ↓ {below}
        </text>
      ) : null}
    </g>
  );
}

export const num = (d: Dec) => Number(d.toFixed(2));

// ── A project's work done beside what it has invoiced ─────────────────────────────────────────────────────────────────

/** A month only some projects have reached: its bars, and its key's swatch, faded (the audit of 2026-12-20, Money 8). */
const FADED = "opacity-40 dark:opacity-45";
/** The portfolio behind one project's bars: fainter than a faded month, so the two never read alike. */
const GHOST = "opacity-[0.16] dark:opacity-[0.22]";

/** The wash between the lines: stronger in dark mode, where 12 % could hardly be seen (the audit of 2026-12-20). */
const WASH = "opacity-[0.12] dark:opacity-20";
const WASH_EARNED = `fill-series-earned forced-colors:fill-[CanvasText] ${WASH}`;
const WASH_INVOICED = `fill-series-invoiced forced-colors:fill-[Highlight] ${WASH}`;

export function ProgressChart({
  t,
  lang,
  rows,
  labelledBy,
}: {
  t: DesktopUi;
  lang: Lang;
  rows: readonly StadeRow[];
  /** The id of the title the chart is named by: its legend is its caption, not its name (the audit of 2026-12-20). */
  labelledBy: string;
}) {
  const s = t.stade.chart;
  const [box, width] = useWidth();
  const { active, setActive, shown, keys, pointer } = useMonth(rows.length);
  if (rows.length === 0) return null;
  const right = 92;
  const plot = HEIGHT - TOP - BOTTOM;
  const scale = scaleFor(rows.flatMap((r) => [num(r.earned), ...(r.invoiced ? [num(r.invoiced.amount)] : [])])) ?? {
    top: 1,
    bottom: 0,
    ticks: [0],
  };
  const inner = width - LEFT - right;
  const band = inner / rows.length;
  const x = (i: number) => LEFT + band * (i + 0.5);
  const y = (v: number) => TOP + (1 - position(scale, v)) * plot;
  const earned = rows.map((r) => num(r.earned));
  const invoiced = rows.map((r) => (r.invoiced ? num(r.invoiced.amount) : null));

  // The gap between the lines, month to month, washed in the colour of whichever is ahead; split where they cross.
  const washes: { readonly d: string; readonly ahead: "earned" | "invoiced" }[] = [];
  for (let i = 0; i + 1 < rows.length; i++) {
    const [e0, e1, v0, v1] = [earned[i] as number, earned[i + 1] as number, invoiced[i], invoiced[i + 1]];
    if (v0 === null || v1 === null || v0 === undefined || v1 === undefined) continue;
    const d0 = e0 - v0;
    const d1 = e1 - v1;
    const quad = (xa: number, ea: number, va: number, xb: number, eb: number, vb: number) =>
      `M${xa},${y(ea)}L${xb},${y(eb)}L${xb},${y(vb)}L${xa},${y(va)}Z`;
    if (d0 * d1 < 0) {
      const f = d0 / (d0 - d1);
      const xm = x(i) + f * band;
      const em = e0 + f * (e1 - e0);
      washes.push({ d: quad(x(i), e0, v0, xm, em, em), ahead: d0 > 0 ? "earned" : "invoiced" });
      washes.push({ d: quad(xm, em, em, x(i + 1), e1, v1), ahead: d1 > 0 ? "earned" : "invoiced" });
    } else if (d0 !== 0 || d1 !== 0) {
      washes.push({ d: quad(x(i), e0, v0, x(i + 1), e1, v1), ahead: d0 + d1 > 0 ? "earned" : "invoiced" });
    }
  }
  // The invoiced line in runs, broken where a month's invoicing isn't known.
  const runs: string[] = [];
  let run = "";
  invoiced.forEach((v, i) => {
    if (v === null) {
      if (run) runs.push(run);
      run = "";
      return;
    }
    run += `${run ? "L" : "M"}${x(i)},${y(v)}`;
  });
  if (run) runs.push(run);
  const earnedPath = earned.map((v, i) => `${i === 0 ? "M" : "L"}${x(i)},${y(v)}`).join("");
  const { show, year } = monthTicks(
    lang,
    rows.map((row) => row.month),
    band,
  );
  const r = rows[shown];
  const lastEarned = earned.at(-1) as number;
  const lastInvoiced = invoiced.at(-1);
  // End labels: named at the line's end, nudged apart where the ends meet.
  let ye = y(lastEarned);
  let yi = lastInvoiced === null || lastInvoiced === undefined ? null : y(lastInvoiced);
  if (yi !== null && Math.abs(ye - yi) < 16) {
    const mid = (ye + yi) / 2;
    [ye, yi] = ye <= yi ? [mid - 8, mid + 8] : [mid + 8, mid - 8];
  }
  const billingText = (row: StadeRow) =>
    row.billing === null
      ? s.unknownInvoiced
      : row.billing.state === "even"
        ? s.even
        : fill(row.billing.state === "under" ? s.under : s.over, { amount: amount(lang, row.billing.difference.abs()) });

  return (
    <figure className="stade-progress-chart m-0" aria-labelledby={labelledBy}>
      <ChartKey
        as="figcaption"
        keys={[
          ["h-[2px] w-[14px] bg-series-earned forced-colors:bg-[CanvasText]", s.earned],
          ["h-[2px] w-[14px] bg-series-invoiced forced-colors:bg-[Highlight]", s.invoiced],
        ]}
      />
      <Readout
        shown={shown}
        months={rows.map((r) => (
          <>
            <span className="font-semibold">{formatMonth(lang, r.month)}</span>
            <span>
              {fill(s.earnedAt, {
                amount: amount(lang, r.earned),
                percent: r.percent === null ? "–" : formatPercent(lang, r.percent.toFixed()),
              })}
            </span>
            <span>{r.invoiced ? fill(s.invoicedAt, { amount: amount(lang, r.invoiced.amount) }) : s.unknownInvoiced}</span>
            {r.invoiced ? <span className="text-ink-2">{billingText(r)}</span> : null}
          </>
        ))}
      />
      <div
        ref={box}
        // A slider over the months: one stop, the arrow keys move it, and the month's figures are its value's words.
        role="slider"
        tabIndex={0}
        aria-label={t.stade.editor.chart}
        aria-valuemin={0}
        aria-valuemax={rows.length - 1}
        aria-valuenow={shown}
        aria-valuetext={fill(s.progressLabel, {
          count: rows.length,
          month: r ? formatMonth(lang, r.month) : "",
          summary: r
            ? `${fill(s.earnedAt, { amount: amount(lang, r.earned), percent: r.percent ? formatPercent(lang, r.percent.toFixed()) : "–" })}, ${billingText(r)}`
            : "",
        })}
        className="relative rounded-md focus-visible:outline-2 focus-visible:outline-[var(--accent)] focus-visible:outline-solid focus-visible:outline-offset-2"
        onKeyDown={keys}
        onBlur={() => setActive(null)}
        {...pointer(band)}
      >
        <svg width={width} height={HEIGHT} aria-hidden="true" className="block overflow-visible">
          <Grid scale={scale} width={width - right + 8} plot={plot} lang={lang} />
          {washes.map((w, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: drawn again whole each time.
            <path key={i} d={w.d} className={w.ahead === "earned" ? WASH_EARNED : WASH_INVOICED} />
          ))}
          {active !== null ? <line x1={x(shown)} x2={x(shown)} y1={TOP} y2={TOP + plot} className="stroke-ink-3" strokeWidth={1} /> : null}
          <path
            d={earnedPath}
            fill="none"
            className="stroke-series-earned forced-colors:stroke-[CanvasText]"
            strokeWidth={2}
            strokeLinejoin="round"
            strokeLinecap="round"
          />
          {runs.map((d) => (
            <path
              key={d}
              d={d}
              fill="none"
              className="stroke-series-invoiced forced-colors:stroke-[Highlight]"
              strokeWidth={2}
              strokeLinejoin="round"
              strokeLinecap="round"
            />
          ))}
          {/* The month's dots, ringed in the surface so they stay clear where the lines cross. */}
          {[shown].map((i) => (
            <g key={i}>
              <circle
                cx={x(i)}
                cy={y(earned[i] as number)}
                r={4.5}
                className="fill-series-earned stroke-card forced-colors:fill-[CanvasText] forced-colors:stroke-[Canvas]"
                strokeWidth={2}
              />
              {invoiced[i] !== null && invoiced[i] !== undefined ? (
                <circle
                  cx={x(i)}
                  cy={y(invoiced[i] as number)}
                  r={4.5}
                  className="fill-series-invoiced stroke-card forced-colors:fill-[Highlight] forced-colors:stroke-[Canvas]"
                  strokeWidth={2}
                />
              ) : null}
            </g>
          ))}
          <text x={width - right + 14} y={ye + 4} className="fill-ink-2 text-note forced-colors:fill-[CanvasText]">
            {s.earned}
          </text>
          {yi !== null ? (
            <text x={width - right + 14} y={yi + 4} className="fill-ink-2 text-note forced-colors:fill-[CanvasText]">
              {s.invoiced}
            </text>
          ) : null}
          {rows.map((row, i) =>
            show(i) ? (
              <MonthTick
                key={row.month}
                lang={lang}
                month={row.month}
                x={x(i)}
                year={year(i)}
                className={cn("text-note", i === shown ? "fill-ink font-medium" : "fill-ink-3", "forced-colors:fill-[CanvasText]")}
              />
            ) : null,
          )}
        </svg>
      </div>
    </figure>
  );
}

// ── Where the money is, across the projects ───────────────────────────────────────────────────────────────────────────

/** A bar from the zero line, its far end rounded 4px and its end at the line square. `flat`: a bar of no height is kept as
 * one, drawn as nothing, so a bar can glide to it and back. */
export function barPath(x: number, w: number, from: number, to: number, flat = false): string {
  const h = Math.abs(to - from);
  if (h < 0.5 && !flat) return "";
  const r = Math.min(4, h, w / 2);
  if (to < from) {
    // Upward: rounded at the top.
    return `M${x},${from}V${to + r}Q${x},${to} ${x + r},${to}H${x + w - r}Q${x + w},${to} ${x + w},${to + r}V${from}Z`;
  }
  return `M${x},${from}V${to - r}Q${x},${to} ${x + r},${to}H${x + w - r}Q${x + w},${to} ${x + w},${to - r}V${from}Z`;
}

/** A bar's shape as a style too, so where the browser animates `d` the same bar glides to a new height (the Same Marks
 * Rule, index.css .money-bar); the attribute draws it where it doesn't. */
const glidingD = (path: string): CSSProperties => ({ d: `path("${path}")` }) as CSSProperties;

export function MoneyChart({
  t,
  lang,
  months,
  ghost,
  labelledBy,
}: {
  t: DesktopUi;
  lang: Lang;
  months: readonly MoneyMonth[];
  /** The portfolio's months, where `months` are one project's on the same months: drawn faint behind them, on their
   * scale, so the project's money is seen as part of the portfolio's (place 5). */
  ghost?: readonly MoneyMonth[] | undefined;
  /** The id of the title the chart is named by: its legend is its caption, not its name (the audit of 2026-12-20). */
  labelledBy: string;
}) {
  const s = t.stade.chart;
  const [box, width] = useWidth();
  // It opens on the newest month with a stade that no project is still to reach (the audit of 2026-12-20, Money 8: a
  // December one project had reached read as if the under-invoicing had shrunk); laid on Nøgletal's shared span, the
  // months after it are empty.
  const had = (mm: MoneyMonth) => mm.counted + mm.unknown > 0;
  const whole$ = months.reduce((last, mm, i) => (had(mm) && mm.behind === 0 ? i : last), -1);
  const newest = whole$ >= 0 ? whole$ : months.reduce((last, mm, i) => (had(mm) ? i : last), -1);
  const { active, setActive, shown, keys, pointer } = useMonth(months.length, newest >= 0 ? newest : months.length - 1);
  if (months.length === 0) return null;
  const plot = HEIGHT - TOP - BOTTOM;
  // On the portfolio's scale where one project's months are shown against it: the gridlines stay where they were.
  // Below zero gets its own labelled line, as above it: the under-invoicing is the story.
  const scale = scaleFor(
    [...months, ...(ghost ?? [])].flatMap((m) => [num(m.over), -num(m.under)]),
    { below: true },
  ) ?? {
    top: 1,
    bottom: -1,
    ticks: [0],
  };
  const full: Scale = roomForHalves(scale, plot);
  const inner = width - LEFT - 8;
  const band = inner / months.length;
  const barW = Math.min(24, Math.max(6, band * 0.5));
  const x = (i: number) => LEFT + band * i + (band - barW) / 2;
  const y = (v: number) => TOP + (1 - position(full, v)) * plot;
  const zero = y(0);
  const { show, year } = monthTicks(
    lang,
    months.map((mm) => mm.month),
    band,
  );
  const m = months[shown];
  const net = (mm: MoneyMonth) => mm.over.minus(mm.under);
  // How many projects a month counts; "1 af 4 projekter" where some are still to reach it.
  const counted = (mm: MoneyMonth) =>
    mm.behind > 0
      ? fill(s.countedOf, { count: mm.counted, total: mm.counted + mm.unknown + mm.behind })
      : mm.counted === 1
        ? s.countedOne
        : fill(s.counted, { count: mm.counted });
  // A month no project with a known invoicing has reached says that, not 0 (the audit of 2026-12-21, charts 9).
  const said = (mm: MoneyMonth) =>
    mm.counted === 0
      ? [s.noneCounted, ...(mm.unknown > 0 ? [fill(s.leftOut, { count: mm.unknown })] : [])].join(" · ")
      : [
          fill(s.underAt, { amount: amount(lang, mm.under) }),
          fill(s.overAt, { amount: amount(lang, mm.over) }),
          fill(net(mm).isNegative() ? s.netUnder : s.netOver, { amount: amount(lang, net(mm).abs()) }),
          counted(mm),
          ...(mm.unknown > 0 ? [fill(s.leftOut, { count: mm.unknown })] : []),
        ].join(" · ");
  const partial = (mm: MoneyMonth) => had(mm) && mm.behind > 0;
  const anyPartial = months.some(partial);

  return (
    <figure className="stade-money-chart m-0" aria-labelledby={labelledBy}>
      <ChartKey
        as="figcaption"
        keys={[
          ["size-[10px] bg-series-earned forced-colors:bg-[CanvasText]", s.underKey],
          ["size-[10px] bg-series-invoiced forced-colors:bg-[Highlight]", s.overKey],
          // A month only some projects have reached is drawn faded, and the key says so where there is one.
          ...(anyPartial ? ([[`size-[10px] bg-series-earned ${FADED} forced-colors:bg-[GrayText]`, s.partialKey]] as const) : []),
          ...(ghost ? ([[`size-[10px] bg-series-earned ${GHOST}`, s.ghostKey]] as const) : []),
        ]}
      />
      <Readout
        shown={shown}
        months={months.map((m) => (
          <>
            <span className="font-semibold">{formatMonth(lang, m.month)}</span>
            {m.counted === 0 ? null : (
              <>
                <span>{fill(s.underAt, { amount: amount(lang, m.under) })}</span>
                <span>{fill(s.overAt, { amount: amount(lang, m.over) })}</span>
              </>
            )}
            <span className="text-ink-2">
              {m.counted === 0 ? s.noneCounted : counted(m)}
              {m.unknown > 0 ? ` · ${fill(s.leftOut, { count: m.unknown })}` : ""}
            </span>
          </>
        ))}
      />
      <div
        ref={box}
        role="slider"
        tabIndex={0}
        aria-label={t.stade.money.title}
        aria-valuemin={0}
        aria-valuemax={months.length - 1}
        aria-valuenow={shown}
        aria-valuetext={m ? fill(s.moneyLabel, { count: months.length, month: formatMonth(lang, m.month), summary: said(m) }) : ""}
        className="relative rounded-md focus-visible:outline-2 focus-visible:outline-[var(--accent)] focus-visible:outline-solid focus-visible:outline-offset-2"
        onKeyDown={keys}
        onBlur={() => setActive(null)}
        {...pointer(band)}
      >
        <svg width={width} height={HEIGHT} aria-hidden="true" className="block overflow-visible">
          <Grid scale={full} width={width - 8} plot={plot} lang={lang} />
          {active !== null ? (
            <rect x={LEFT + band * shown + 1} y={TOP} width={band - 2} height={plot} rx={6} className="fill-[var(--hover)]" />
          ) : null}
          {/* The portfolio's bars, faint, behind one project's (place 5); not drawn with forced colours, where faint is lost. */}
          {ghost ? (
            <g className={cn("money-ghost forced-colors:hidden", GHOST)}>
              {ghost.map((mm, i) => (
                <g key={mm.month}>
                  {num(mm.over) > 0 ? <path d={barPath(x(i), barW, zero - 1, y(num(mm.over)))} className="fill-series-invoiced" /> : null}
                  {num(mm.under) > 0 ? <path d={barPath(x(i), barW, zero + 1, y(-num(mm.under)))} className="fill-series-earned" /> : null}
                </g>
              ))}
            </g>
          ) : null}
          {months.map((mm, i) => {
            // A bar is kept where the portfolio has one, at no height where this project has none, so it glides between
            // the two; an empty month draws nothing, not a 1px stub at the line.
            const room = ghost?.[i] ?? mm;
            // Nothing this month: a bar of no height at its own start, so no 1px stub is left at the line.
            const over = barPath(x(i), barW, zero - 1, num(mm.over) > 0 ? y(num(mm.over)) : zero - 1, true);
            const under = barPath(x(i), barW, zero + 1, num(mm.under) > 0 ? y(-num(mm.under)) : zero + 1, true);
            return (
              // Drawn anew at another width (measured once it is there): a bar glides to another height, never sideways, where
              // for a third of a second it stood under another month.
              <g key={`${mm.month} ${width}`} data-month={mm.month}>
                {num(room.over) > 0 ? (
                  <path
                    key="over"
                    d={over}
                    style={glidingD(over)}
                    className={cn(
                      "money-bar over fill-series-invoiced forced-colors:fill-[Highlight]",
                      partial(mm) && `partial ${FADED} forced-colors:fill-[GrayText]`,
                    )}
                  />
                ) : null}
                {num(room.under) > 0 ? (
                  <path
                    key="under"
                    d={under}
                    style={glidingD(under)}
                    className={cn(
                      "money-bar under fill-series-earned forced-colors:fill-[CanvasText]",
                      partial(mm) && `partial ${FADED} forced-colors:fill-[GrayText]`,
                    )}
                  />
                ) : null}
              </g>
            );
          })}
          <Halves zero={zero} plot={plot} above={s.overHalf} below={s.underHalf} />
          {months.map((mm, i) =>
            show(i) ? (
              <MonthTick
                key={mm.month}
                lang={lang}
                month={mm.month}
                x={x(i) + barW / 2}
                year={year(i)}
                className={cn("text-note", i === shown ? "fill-ink font-medium" : "fill-ink-3", "forced-colors:fill-[CanvasText]")}
              />
            ) : null,
          )}
        </svg>
      </div>
    </figure>
  );
}

/** An amount in a chart's table: whole kroner, so a column has one format (the audit of 2026-12-20, S16); the table says
 * so under it, and the chart's readout keeps the øre. */
export const whole = (lang: Lang, d: Dec): string => amount(lang, d.toDecimalPlaces(0));

/** What a chart's table says under it: its amounts are whole kroner. */
export function Rounded({ t }: { t: DesktopUi }) {
  return <p className="m-0 mt-2 text-note text-ink-3">{t.finances.rounded}</p>;
}

/** A chart's own way to its table and back (the audit of 2026-12-20, C10), as Måned for måned has it. */
export function ChartOrTable({ t, asTable, toggle }: { t: DesktopUi; asTable: boolean; toggle: () => void }) {
  return (
    <button type="button" className={LINK} onClick={toggle}>
      {asTable ? t.finances.showChart : t.finances.showTable}
    </button>
  );
}

/** Hvor er pengene as a table: every month at once, the newest last, what each column is said. */
function MoneyTable({ t, lang, months }: { t: DesktopUi; lang: Lang; months: readonly MoneyMonth[] }) {
  const s = t.stade;
  return (
    <>
      <div className="table-edge -mx-5 relative overflow-x-auto">
        <table className={cn(TABLE, "stade-money-table")}>
          <caption className="sr-only">{s.money.title}</caption>
          <thead>
            <tr>
              <th scope="col" className={HEAD}>
                {t.finances.month}
              </th>
              {[s.columns.earned, s.columns.invoiced, s.money.under, s.money.over, s.money.projects].map((h) => (
                <th key={h} scope="col" className={cn(HEAD, NUM)}>
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {months.map((m) => (
              <tr key={m.month}>
                <th scope="row" className={cn(CELL, "font-normal")}>
                  {formatMonth(lang, m.month)}
                </th>
                {/* A month no project counted has reached: no figures, not 0 (the audit of 2026-12-21, charts 9). */}
                {[m.earned, m.invoiced, m.under, m.over].map((v, i) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: the four columns, always in this order.
                  <td key={i} className={cn(CELL, NUM, m.counted === 0 && "text-ink-3")}>
                    {m.counted === 0 ? "–" : whole(lang, v)}
                  </td>
                ))}
                <td className={cn(CELL, NUM)}>
                  {m.behind > 0 ? fill(s.chart.countedOf, { count: m.counted, total: m.counted + m.unknown + m.behind }) : m.counted}
                  {m.unknown > 0 ? <span className="block text-note text-ink-3">{fill(s.chart.leftOut, { count: m.unknown })}</span> : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Rounded t={t} />
    </>
  );
}

/** Hvor er pengene in its panel, on Stade and Nøgletal: the chart, or the same months as a table. */
export function MoneyPanel({
  t,
  lang,
  months,
  ghost,
  id,
  className,
}: {
  t: DesktopUi;
  lang: Lang;
  months: readonly MoneyMonth[];
  /** The portfolio's months behind one project's (MoneyChart). */
  ghost?: readonly MoneyMonth[] | undefined;
  id: string;
  className: string;
}) {
  const [asTable, setAsTable] = useState(false);
  return (
    <Panel aria-labelledby={id} className={cn(className, "px-5 pb-4")}>
      <PanelHead
        id={id}
        className="px-0"
        title={t.stade.money.title}
        info={t.stade.money.note}
        actions={months.length > 0 ? <ChartOrTable t={t} asTable={asTable} toggle={() => setAsTable((v) => !v)} /> : null}
      />
      <div className="mt-3">
        {asTable ? (
          <MoneyTable t={t} lang={lang} months={months} />
        ) : (
          <MoneyChart t={t} lang={lang} months={months} ghost={ghost} labelledBy={id} />
        )}
      </div>
    </Panel>
  );
}
