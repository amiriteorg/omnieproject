import { type DesktopUi, fill, formatMonth, formatMonthSpan, type Lang } from "@omnie/localization";
import { type KeyboardEvent, type PointerEvent, type ReactNode, useMemo, useRef, useState } from "react";
import { ChartKey, Panel, PanelHead, QuietButton, Readout } from "../components/panel.tsx";
import { Icon } from "../icons.tsx";
import { position, type Scale, scaleFor } from "../lib/chart.ts";
import { type InOutSum, inOutSays, type Span, spanBounds, sumInOut } from "../lib/in-out-span.ts";
import type { InOutMonth } from "../lib/key-figures.ts";
import { cn } from "../lib/utils.ts";
import { amount } from "./calculation-editor.tsx";
import { CELL, HEAD, NUM, TABLE } from "./finances.tsx";
import {
  BOTTOM,
  barPath,
  ChartOrTable,
  Grid,
  Halves,
  HEIGHT,
  LEFT,
  MonthTick,
  monthTicks,
  num,
  Rounded,
  roomForHalves,
  TOP,
  useMonth,
  useWidth,
  whole,
} from "./stade-chart.tsx";

// Nøgletal's money in and out (module 9b), drawn as Stade's Hvor er pengene is (the same marks, axis and keys): above the
// line what the payment plans invoice the customers, below it what the subcontractors invoice, month by month on one axis
// in kroner. Invoicing is the violet it is everywhere, solid where it is invoiced and a tint where it is only planned;
// the subcontractors are the cost slate, solid where approved and a tint where still to decide. A month with instalments
// overdue to invoice has the attention mark above it, said in the key and the readout. One stop for the keyboard; the
// arrow keys, Home and End move between months, and the readout says the month's figures, as the pointer or a tap does.
// It opens on this month. A month without instalments says so, rather than "invoiced 0": the plans may not reach it.
//
// Months are taken by dragging across them, or with Shift and the arrow keys (DESIGN.md's Take Hold Rule): the months
// outside the span dim, the readout and the sentence over the chart sum the span, and Escape, or Læg tilbage, puts every
// month back (the Same Marks Rule: the same bars, nothing drawn anew).

export function InOutChart({
  t,
  lang,
  months,
  now,
  labelledBy,
  span,
  setSpan,
  sum,
}: {
  t: DesktopUi;
  lang: Lang;
  months: readonly InOutMonth[];
  now: string;
  /** The id of the title the chart is named by: its legend is its caption, not its name (the audit of 2026-12-20). */
  labelledBy: string;
  /** The months taken, and what they come to; null while every month is shown. */
  span: Span | null;
  setSpan: (span: Span | null) => void;
  sum: InOutSum | null;
}) {
  const c = t.keyFigures.inOut;
  const [box, width] = useWidth();
  // This month, or the nearest after it; the newest where every month is before it.
  const ahead = months.findIndex((m) => m.month >= now);
  const current = ahead < 0 ? months.length - 1 : ahead;
  const { active, setActive, shown, keys, pointer } = useMonth(months.length, current);
  // Where a drag began, while the button or finger is down.
  const dragFrom = useRef<number | null>(null);
  if (months.length === 0) return null;
  const taken = span ? spanBounds(span) : null;
  const plot = HEIGHT - TOP - BOTTOM;
  // Drawn at 0 or more each way: a deduction in a month only lowers what is drawn above the line; the words say it exact.
  const up = (m: InOutMonth) => [Math.max(0, num(m.invoiced)), Math.max(0, num(m.planned))] as const;
  const down = (m: InOutMonth) => [Math.max(0, num(m.approved)), Math.max(0, num(m.waiting)), Math.max(0, num(m.held))] as const;
  const scale = scaleFor(
    months.flatMap((m) => {
      const [a, b] = up(m);
      const [d, e, h] = down(m);
      return [a + b, -(d + e + h)];
    }),
  ) ?? { top: 1, bottom: -1, ticks: [0] };
  const ticks = [...new Set([...scale.ticks, ...(scale.bottom < 0 ? [scale.bottom] : [])])];
  const full: Scale = roomForHalves({ ...scale, ticks }, plot);
  const inner = width - LEFT - 8;
  const band = inner / months.length;
  const barW = Math.min(24, Math.max(6, band * 0.5));
  const x = (i: number) => LEFT + band * i + (band - barW) / 2;
  const y = (v: number) => TOP + (1 - position(full, v)) * plot;
  const zero = y(0);
  // Labelled as the other month axes are: this month first where there isn't room for each.
  const { show, year } = monthTicks(
    lang,
    months.map((mm) => mm.month),
    band,
    now,
  );
  const m = months[shown];
  // The month a pointer is over, as useMonth reads it.
  const monthAt = (e: PointerEvent<HTMLElement>) =>
    Math.min(months.length - 1, Math.max(0, Math.floor((e.clientX - e.currentTarget.getBoundingClientRect().left - LEFT) / band)));
  const point = pointer(band);
  const press = {
    ...point,
    onPointerDown: (e: PointerEvent<HTMLElement>) => {
      point.onPointerDown(e);
      if (e.button !== 0) return;
      // A press lets go of a span; a drag from it takes a new one.
      dragFrom.current = monthAt(e);
      setSpan(null);
      // Held to the chart while the drag lasts, even past its edges; a pointer already lifted has nothing to hold.
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {}
    },
    onPointerMove: (e: PointerEvent<HTMLElement>) => {
      point.onPointerMove(e);
      const from = dragFrom.current;
      if (from === null) return;
      const to = monthAt(e);
      setSpan(to === from ? null : { anchor: from, end: to });
    },
    onPointerUp: () => {
      dragFrom.current = null;
    },
    onPointerCancel: () => {
      dragFrom.current = null;
    },
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Escape" && span) {
      e.preventDefault();
      setSpan(null);
      return;
    }
    if (e.shiftKey && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
      // Shift and an arrow take one month more, or one less, from where the span began (the month shown, at first).
      e.preventDefault();
      const anchor = span?.anchor ?? shown;
      const end = Math.min(months.length - 1, Math.max(0, (span?.end ?? shown) + (e.key === "ArrowLeft" ? -1 : 1)));
      setSpan(end === anchor ? null : { anchor, end });
      setActive(end);
      return;
    }
    if (span && ["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) setSpan(null);
    keys(e);
  };
  const none = (mm: InOutMonth) => mm.invoiced.isZero() && mm.planned.isZero();
  const planned = months.some((mm) => !none(mm));
  const overdue = months.some((mm) => !mm.overdue.isZero());
  const held = months.some((mm) => !mm.held.isZero());
  const said = (mm: InOutMonth) =>
    [
      ...(none(mm)
        ? [c.noneAt]
        : [fill(c.invoicedAt, { amount: amount(lang, mm.invoiced) }), fill(c.plannedAt, { amount: amount(lang, mm.planned) })]),
      ...(mm.overdue.isZero() ? [] : [fill(c.overdueAt, { amount: amount(lang, mm.overdue) })]),
      fill(c.approvedAt, { amount: amount(lang, mm.approved) }),
      fill(c.waitingAt, { amount: amount(lang, mm.waiting) }),
      ...(mm.held.isZero() ? [] : [fill(c.heldAt, { amount: amount(lang, mm.held) })]),
    ].join(" · ");

  return (
    <figure className="in-out-chart m-0" aria-labelledby={labelledBy}>
      <ChartKey
        as="figcaption"
        // Only what is drawn: before any plan has a dated instalment, the customers' keys would name nothing.
        keys={[
          ...(planned
            ? ([
                ["size-[10px] bg-series-invoiced forced-colors:bg-[Highlight]", c.invoiced],
                ["size-[10px] border border-series-invoiced bg-series-invoiced/30 forced-colors:border-[Highlight]", c.planned],
              ] as const)
            : []),
          ["size-[10px] bg-series-cost forced-colors:bg-[CanvasText]", c.approved],
          ["size-[10px] border border-series-cost bg-series-cost/30 forced-colors:border-[CanvasText]", c.waiting],
          // Held: the cost's outline alone, dashed, where any month has one.
          ...(held ? ([["size-[10px] border border-series-cost border-dashed forced-colors:border-[CanvasText]", c.held]] as const) : []),
          ...(overdue ? ([["size-[10px] rounded-full bg-bad forced-colors:bg-[Mark]", c.overdue]] as const) : []),
        ]}
      />
      <Readout
        shown={span && sum ? months.length : shown}
        months={[
          ...months.map((m) => (
            <>
              <span className="font-semibold">{formatMonth(lang, m.month)}</span>
              {none(m) ? (
                <span className="text-ink-2">{c.noneAt}</span>
              ) : (
                <>
                  <span>{fill(c.invoicedAt, { amount: amount(lang, m.invoiced) })}</span>
                  <span>{fill(c.plannedAt, { amount: amount(lang, m.planned) })}</span>
                </>
              )}
              {/* Held in place, invisible, in a month without: the readout keeps its lines, so the chart under it doesn't jump. */}
              <span className={cn("inline-flex items-center gap-1 text-bad", m.overdue.isZero() && "invisible")}>
                <Icon name="attention" size={13} />
                {fill(c.overdueAt, { amount: amount(lang, m.overdue) })}
              </span>
              <span className="text-ink-2">{fill(c.approvedAt, { amount: amount(lang, m.approved) })}</span>
              <span className="text-ink-2">{fill(c.waitingAt, { amount: amount(lang, m.waiting) })}</span>
              {/* Held in place as the overdue line is, where any month has a held invoice. */}
              {held ? (
                <span className={cn("text-ink-2", m.held.isZero() && "invisible")}>{fill(c.heldAt, { amount: amount(lang, m.held) })}</span>
              ) : null}
            </>
          )),
          sum ? <SpanReadout key="span" t={t} lang={lang} sum={sum} held={held} /> : null,
        ]}
      />
      <div
        ref={box}
        role="slider"
        tabIndex={0}
        aria-label={c.title}
        aria-valuemin={0}
        aria-valuemax={months.length - 1}
        aria-valuenow={shown}
        aria-valuetext={
          span && sum
            ? fill(c.label, { count: months.length, month: formatMonthSpan(lang, sum.from, sum.to), summary: saidSum(t, lang, sum) })
            : m
              ? fill(c.label, { count: months.length, month: formatMonth(lang, m.month), summary: said(m) })
              : ""
        }
        // A finger drags across the months; up and down, it scrolls the page as ever.
        className="relative touch-pan-y select-none rounded-md focus-visible:outline-2 focus-visible:outline-[var(--accent)] focus-visible:outline-solid focus-visible:outline-offset-2"
        onKeyDown={onKey}
        onBlur={() => setActive(null)}
        {...press}
      >
        <svg width={width} height={HEIGHT} aria-hidden="true" className="block overflow-visible">
          <Grid scale={full} width={width - 8} plot={plot} lang={lang} />
          {taken ? (
            <rect
              x={LEFT + band * taken.lo + 1}
              y={TOP}
              width={band * (taken.hi - taken.lo + 1) - 2}
              height={plot}
              rx={6}
              className="in-out-span fill-[var(--hover)]"
            />
          ) : active !== null ? (
            <rect x={LEFT + band * shown + 1} y={TOP} width={band - 2} height={plot} rx={6} className="fill-[var(--hover)]" />
          ) : null}
          {months.map((mm, i) => {
            const [invoiced, planned] = up(mm);
            const [approved, waiting, heldBack] = down(mm);
            // The solid part next to the line, square where the tint goes on from it (a 2px gap between), the outer end rounded.
            const top = y(invoiced);
            // Below the line, from it outward: approved solid, to decide tinted, held a dashed outline (the audit of
            // 2026-12-21, charts 2), each square where the next goes on from it, 2px apart, the outermost rounded.
            const outward = (...values: readonly number[]) => {
              const kinds = ["approved", "waiting", "held"] as const;
              const looks = {
                approved: "fill-series-cost forced-colors:fill-[CanvasText]",
                waiting: "fill-series-cost/30 stroke-series-cost forced-colors:fill-[Canvas] forced-colors:stroke-[CanvasText]",
                held: "fill-none stroke-series-cost [stroke-dasharray:3_2] forced-colors:stroke-[CanvasText]",
              };
              const drawn = values.flatMap((value, k) => (value > 0 ? [{ kind: kinds[k] ?? "held", value }] : []));
              let reached = 0;
              let from = zero + 1;
              return drawn.map((part, n) => {
                reached += part.value;
                const to = y(-reached);
                const last = n === drawn.length - 1;
                const d = last ? barPath(x(i), barW, from, to) : `M${x(i)},${from}H${x(i) + barW}V${to}H${x(i)}Z`;
                from = to + 2;
                return { kind: part.kind, d, className: looks[part.kind] };
              });
            };
            return (
              <g
                key={mm.month}
                // Outside the span, the same bars, dimmed: the span stands out without anything drawn anew.
                className={cn(
                  "transition-opacity duration-200 motion-reduce:transition-none",
                  taken && (i < taken.lo || i > taken.hi) && "opacity-30",
                )}
              >
                {planned > 0 ? (
                  <>
                    {invoiced > 0 ? (
                      <rect
                        x={x(i)}
                        y={top}
                        width={barW}
                        height={Math.max(0, zero - 1 - top)}
                        className="fill-series-invoiced forced-colors:fill-[Highlight]"
                      />
                    ) : null}
                    <path
                      d={barPath(x(i), barW, invoiced > 0 ? top - 2 : zero - 1, y(invoiced + planned))}
                      className="fill-series-invoiced/30 stroke-series-invoiced forced-colors:fill-[Canvas] forced-colors:stroke-[Highlight]"
                      strokeWidth={1}
                    />
                  </>
                ) : invoiced > 0 ? (
                  <path d={barPath(x(i), barW, zero - 1, top)} className="fill-series-invoiced forced-colors:fill-[Highlight]" />
                ) : null}
                {outward(approved, waiting, heldBack).map((part) => (
                  <path key={part.kind} d={part.d} className={part.className} strokeWidth={part.kind === "approved" ? undefined : 1} />
                ))}
                {mm.overdue.isZero() ? null : (
                  <circle cx={x(i) + barW / 2} cy={y(invoiced + planned) - 8} r={3.5} className="fill-bad forced-colors:fill-[Mark]" />
                )}
              </g>
            );
          })}
          <Halves zero={zero} plot={plot} above={c.inHalf} below={c.outHalf} />
          {months.map((mm, i) =>
            show(i) ? (
              <MonthTick
                key={mm.month}
                lang={lang}
                month={mm.month}
                x={x(i) + barW / 2}
                year={year(i)}
                className={cn(
                  "text-[11.5px]",
                  i === shown ? "fill-ink font-medium" : "fill-ink-3",
                  i === current && "font-semibold",
                  "forced-colors:fill-[CanvasText]",
                )}
              />
            ) : null,
          )}
        </svg>
      </div>
    </figure>
  );
}

/** Ind og ud as a table (the audit of 2026-12-20, C10): every month at once, this month marked, what is overdue said with
 * its icon. A month without instalments has a dash, said as the chart says it, not "0": the plans may not reach it. */
function InOutTable({ t, lang, months, now }: { t: DesktopUi; lang: Lang; months: readonly InOutMonth[]; now: string }) {
  const c = t.keyFigures.inOut;
  const held = months.some((m) => !m.held.isZero());
  const none = (
    <span className="text-ink-3" title={c.noneAt}>
      <span aria-hidden="true">–</span>
      <span className="sr-only">{c.noneAt}</span>
    </span>
  );
  return (
    <div className="relative overflow-x-auto">
      <table className={cn(TABLE, "in-out-table")}>
        <caption className="sr-only">{c.title}</caption>
        <thead>
          <tr>
            <th scope="col" className={HEAD}>
              {t.finances.month}
            </th>
            {[c.invoiced, c.planned, c.approved, c.waiting, ...(held ? [c.held] : [])].map((h) => (
              <th key={h} scope="col" className={cn(HEAD, NUM)}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {months.map((m) => {
            const empty = m.invoiced.isZero() && m.planned.isZero();
            return (
              <tr key={m.month} aria-current={m.month === now ? "date" : undefined}>
                <th scope="row" className={cn(CELL, m.month === now ? "font-semibold" : "font-normal")}>
                  {formatMonth(lang, m.month)}
                </th>
                <td className={cn(CELL, NUM)}>{empty ? none : whole(lang, m.invoiced)}</td>
                <td className={cn(CELL, NUM)}>
                  {empty ? none : whole(lang, m.planned)}
                  {m.overdue.isZero() ? null : (
                    <span className="flex items-center justify-end gap-1 text-[12px] text-bad">
                      <Icon name="attention" size={13} />
                      {fill(c.overdueAt, { amount: whole(lang, m.overdue) })}
                    </span>
                  )}
                </td>
                <td className={cn(CELL, NUM)}>{whole(lang, m.approved)}</td>
                <td className={cn(CELL, NUM)}>{whole(lang, m.waiting)}</td>
                {held ? <td className={cn(CELL, NUM)}>{whole(lang, m.held)}</td> : null}
              </tr>
            );
          })}
        </tbody>
      </table>
      <Rounded t={t} />
    </div>
  );
}

/** Ind og ud in its panel on Nøgletal: the chart, or the same months as a table; under it, what it leaves out. */
export function InOutPanel({
  t,
  lang,
  months,
  now,
  children,
}: {
  t: DesktopUi;
  lang: Lang;
  months: readonly InOutMonth[];
  now: string;
  children?: ReactNode;
}) {
  const c = t.keyFigures.inOut;
  const [asTable, setAsTable] = useState(false);
  // The months taken on the chart; every month while none are (and as a table, which shows every month).
  const [span, setSpan] = useState<Span | null>(null);
  const taken = span ? spanBounds(span) : { lo: 0, hi: months.length - 1 };
  const sum = useMemo(() => sumInOut(months, taken.lo, taken.hi), [months, taken.lo, taken.hi]);
  return (
    <Panel aria-labelledby="kf-in-out" className="kf-in-out px-5 pb-4">
      <PanelHead
        id="kf-in-out"
        className="px-0"
        title={c.title}
        info={c.note}
        actions={
          <>
            {span ? (
              <QuietButton
                onClick={() => {
                  // The button goes as the months come back: the keyboard is handed to the chart.
                  setSpan(null);
                  document.querySelector<HTMLElement>(".kf-in-out [role='slider']")?.focus();
                }}
              >
                {c.putBack}
              </QuietButton>
            ) : null}
            <ChartOrTable
              t={t}
              asTable={asTable}
              toggle={() => {
                setSpan(null);
                setAsTable((v) => !v);
              }}
            />
          </>
        }
      />
      {/* The answer first: what the months come to, said to a screen reader as a span is taken. */}
      {sum ? (
        <p
          aria-live="polite"
          className="in-out-says m-0 mt-2 font-semibold text-[20px] text-ink leading-[1.3] tracking-[-0.018em] tabular-nums"
        >
          {inOutSays(t, lang, sum)}
        </p>
      ) : null}
      <div className="mt-3">
        {asTable ? (
          <InOutTable t={t} lang={lang} months={months} now={now} />
        ) : (
          <InOutChart
            t={t}
            lang={lang}
            months={months}
            now={now}
            labelledBy="kf-in-out"
            span={span}
            setSpan={setSpan}
            sum={span ? sum : null}
          />
        )}
      </div>
      {children}
    </Panel>
  );
}

/** The readout while months are taken: the span and how many months, and each series summed, as a month's readout says them. */
function SpanReadout({ t, lang, sum, held }: { t: DesktopUi; lang: Lang; sum: InOutSum; held: boolean }) {
  const c = t.keyFigures.inOut;
  return (
    <>
      <span className="font-semibold">
        {formatMonthSpan(lang, sum.from, sum.to)} · {fill(c.months, { count: sum.count })}
      </span>
      {sum.instalments ? (
        <>
          <span>{fill(c.invoicedAt, { amount: amount(lang, sum.invoiced) })}</span>
          <span>{fill(c.plannedAt, { amount: amount(lang, sum.planned) })}</span>
        </>
      ) : (
        <span className="text-ink-2">{c.noneAt}</span>
      )}
      <span className={cn("inline-flex items-center gap-1 text-bad", sum.overdue.isZero() && "invisible")}>
        <Icon name="attention" size={13} />
        {fill(c.overdueAt, { amount: amount(lang, sum.overdue) })}
      </span>
      <span className="text-ink-2">{fill(c.approvedAt, { amount: amount(lang, sum.approved) })}</span>
      <span className="text-ink-2">{fill(c.waitingAt, { amount: amount(lang, sum.waiting) })}</span>
      {held ? (
        <span className={cn("text-ink-2", sum.held.isZero() && "invisible")}>{fill(c.heldAt, { amount: amount(lang, sum.held) })}</span>
      ) : null}
    </>
  );
}

/** The span's figures said in a line, for the chart's spoken value. */
function saidSum(t: DesktopUi, lang: Lang, sum: InOutSum): string {
  const c = t.keyFigures.inOut;
  return [
    ...(sum.instalments
      ? [fill(c.invoicedAt, { amount: amount(lang, sum.invoiced) }), fill(c.plannedAt, { amount: amount(lang, sum.planned) })]
      : [c.noneAt]),
    ...(sum.overdue.isZero() ? [] : [fill(c.overdueAt, { amount: amount(lang, sum.overdue) })]),
    fill(c.approvedAt, { amount: amount(lang, sum.approved) }),
    fill(c.waitingAt, { amount: amount(lang, sum.waiting) }),
    ...(sum.held.isZero() ? [] : [fill(c.heldAt, { amount: amount(lang, sum.held) })]),
  ].join(" · ");
}
