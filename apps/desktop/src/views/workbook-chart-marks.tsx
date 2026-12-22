import { type Lang, LOCALES } from "@omnie/localization";
import type { CSSProperties, ReactNode } from "react";
import { position, type Scale, scaleFor } from "../lib/chart.ts";
import { cn } from "../lib/utils.ts";
import type { Plot, PlotSeries, Slice } from "../lib/workbooks/chart.ts";

// A sheet's chart, drawn: thin marks on quiet lines, zero always on the axis. Series read against an axis of their own (the
// file's right one) stand in a plot of their own under the others, as two axes on one plot make two lines meet that don't.

/** What is under the pointer: which of the labels; null where nothing is. */
export type Active = number | null;
/** A colour by day and by night. */
export const inked = ([day, night]: readonly [string, string]) => ({ "--day": day, "--night": night }) as CSSProperties;
export const FILL = "fill-[var(--day)] dark:fill-[var(--night)] forced-colors:fill-[CanvasText]";
const STROKE = "stroke-[var(--day)] dark:stroke-[var(--night)] forced-colors:stroke-[CanvasText]";
const WORD = "fill-ink-3 text-[11px] tabular-nums";

interface Drawing {
  readonly plot: Plot;
  readonly lang: Lang;
  readonly width: number;
  readonly height: number;
  readonly active: Active;
  /** How wide a text is, in the page's 13px. */
  readonly measure: (text: string) => number;
  /** The least room left of the plot, where two stand under each other and must begin at the same place. */
  readonly inset?: number;
}
const wide = (measure: (text: string) => number, text: string) => (measure(text) * 11) / 13;
/** A text cut to the room there is. */
function cut(measure: (text: string) => number, text: string, room: number): string {
  if (wide(measure, text) <= room) return text;
  let end = text.length;
  while (end > 1 && wide(measure, `${text.slice(0, end)}…`) > room) end -= 1;
  return `${text.slice(0, end).trimEnd()}…`;
}
/** An axis line's number, short: "250.000", "1,5 mio.", "40 %". */
export function axisNumber(lang: Lang, value: number, largest: number, percent: boolean): string {
  const big = Math.abs(largest) >= 1e6;
  const said = new Intl.NumberFormat(LOCALES[lang], {
    ...(percent ? { style: "percent" } : {}),
    ...(big && !percent ? { notation: "compact" } : {}),
    // Never rounded to another number than the line is at: half of 0,25 is 0,125.
    ...(big || percent || Math.abs(largest) >= 10 ? { maximumFractionDigits: 1 } : { maximumSignificantDigits: 3 }),
  }).format(value);
  return said.replace(/^-/, "−");
}
const NOTHING: Scale = { top: 1, bottom: 0, ticks: [0] };
/** An axis that needn't begin at zero: for where a point is across. */
function near(values: readonly number[]): Scale {
  const [low, high] = [Math.min(...values), Math.max(...values)];
  if (low <= 0 || high - low > high / 2 || low === high) return scaleFor(values) ?? NOTHING;
  const rough = (high - low) / 4;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 5, 10].map((s) => s * power).find((s) => s >= rough) ?? rough;
  const [bottom, top] = [Math.floor(low / step) * step, Math.ceil(high / step) * step];
  return { bottom, top, ticks: Array.from({ length: Math.round((top - bottom) / step) + 1 }, (_, i) => bottom + i * step) };
}
/** Each series' part of each label, from where to where: on top of one another where they are stacked. */
function heights(series: readonly PlotSeries[], count: number): readonly (readonly (readonly [number, number] | null)[])[] {
  const stack = series[0]?.stack ?? "none";
  if (stack === "none") return series.map((s) => Array.from({ length: count }, (_, i) => (s.values[i] == null ? null : [0, s.values[i]])));
  const up = new Array<number>(count).fill(0);
  const down = new Array<number>(count).fill(0);
  const whole = Array.from({ length: count }, (_, i) => series.reduce((sum, s) => sum + Math.abs(s.values[i] ?? 0), 0));
  return series.map((s) =>
    Array.from({ length: count }, (_, i) => {
      const value = s.values[i];
      if (value == null) return null;
      const v = stack === "full" ? (whole[i] ? value / whole[i] : 0) : value;
      const base = v < 0 ? down : up;
      const from = base[i] ?? 0;
      base[i] = from + v;
      return [from, from + v];
    }),
  );
}
/** A bar rounded at the end its number is at. */
function barShape(x: number, y: number, w: number, h: number, end: "up" | "down" | "right" | "left" | null): string {
  const r = end === null ? 0 : Math.min(3, w / 2, h / 2, end === "up" || end === "down" ? h : w);
  const [tl, tr, br, bl] = [
    end === "up" || end === "left" ? r : 0,
    end === "up" || end === "right" ? r : 0,
    end === "down" || end === "right" ? r : 0,
    end === "down" || end === "left" ? r : 0,
  ];
  return `M${x + tl} ${y}h${w - tl - tr}q${tr} 0 ${tr} ${tr}v${h - tr - br}q0 ${br} ${-br} ${br}h${-(w - br - bl)}q${-bl} 0 ${-bl} ${-bl}v${-(h - bl - tl)}q0 ${-tl} ${tl} ${-tl}Z`;
}

/** Which label a point of the chart is at. */
export function labelAt(d: Omit<Drawing, "active">, x: number, y: number): Active {
  const f = frameOf(d);
  const count = d.plot.labels.length;
  if (d.plot.series[0]?.kind === "scatter") {
    let best: { i: number; far: number } | null = null;
    for (const s of d.plot.series)
      for (const [i, v] of s.values.entries()) {
        const a = s.across?.[i];
        if (v == null || a == null) continue;
        const far = Math.hypot(f.x(position(f.across, a)) - x, f.y(position(f.scale, v)) - y);
        if (best === null || far < best.far) best = { i, far };
      }
    return best && best.far < 60 ? best.i : null;
  }
  const at = f.flat ? (y - f.top) / (f.bottom - f.top) : (x - f.left) / (f.right - f.left);
  return at < 0 || at >= 1 ? null : Math.min(count - 1, Math.floor(at * count));
}
/** Where the plot lies in the chart. */
function frameOf({ plot, lang, width, height, measure, inset = 0 }: Omit<Drawing, "active">) {
  const count = plot.labels.length;
  const main = plot.series.filter((s) => !s.second);
  const first = main.length > 0 ? main : plot.series;
  const flat = first[0]?.kind === "bar";
  const spans = heights(first, count);
  const scale = scaleFor(spans.flatMap((s) => s.flatMap((v) => (v ? [...v] : [])))) ?? NOTHING;
  const across = near(first.flatMap((s) => (s.across ?? []).filter((v) => v !== null)));
  const tick = (v: number, of: Scale) =>
    axisNumber(
      lang,
      v,
      Math.max(of.top, -of.bottom),
      first.every((s) => s.percent),
    );
  /** Each number stands at its own bar where there is room: then the axis has none to say. */
  const [only] = first;
  const band = (flat ? height - 6 : width) / Math.max(1, count);
  const longest = Math.max(0, ...(only?.says ?? []).map((x) => wide(measure, x)));
  const direct =
    plot.series.length === 1 &&
    only !== undefined &&
    (flat ? band >= 16 && longest < width * 0.3 : only.kind === "column" && count <= 12 && longest + 6 <= (width - 8) / count);
  const words = Math.max(...scale.ticks.map((v) => wide(measure, tick(v, scale))));
  const names = flat ? Math.min(width * 0.38, Math.max(0, ...plot.labels.map((l) => wide(measure, l)))) + 8 : 0;
  const left = Math.max(inset, flat ? names : direct ? 4 : words + 8);
  const right = width - (flat && direct ? longest + 8 : flat ? Math.max(12, wide(measure, tick(scale.top, scale)) / 2 + 2) : 4);
  const top = flat ? 2 : direct ? 18 : 7;
  const bottom = height - (flat ? (direct ? 4 : 18) : 20);
  return {
    count,
    flat,
    first,
    spans,
    scale,
    across,
    tick,
    direct,
    left,
    right,
    top,
    bottom,
    x: (share: number) => left + share * (right - left),
    y: (share: number) => bottom - share * (bottom - top),
  };
}

/** Whether each of its numbers stands at its own bar. */
export const saysItself = (d: Omit<Drawing, "active">): boolean => frameOf(d).direct;

export function Marks(d: Drawing) {
  const { plot, height, active, measure } = d;
  const second = plot.series.filter((s) => s.second);
  // An axis of its own, a plot of its own: the same labels, under the first.
  if (second.length > 0 && second.length < plot.series.length) {
    const upper = Math.round((height - 8) * 0.6);
    const [over, under] = [
      { ...d, plot: { ...plot, series: plot.series.filter((s) => !s.second) }, height: upper },
      { ...d, plot: { ...plot, series: second.map((s) => ({ ...s, second: false })) }, height: height - upper - 8 },
    ];
    const inset = Math.max(frameOf(over).left, frameOf(under).left);
    return (
      <>
        <Marks {...over} inset={inset} />
        <g transform={`translate(0 ${upper + 8})`}>
          <Marks {...under} inset={inset} />
        </g>
      </>
    );
  }
  const f = frameOf(d);
  const { count, flat, first, spans, scale, tick, direct, left, right, top, bottom, x, y } = f;
  const scatter = first[0]?.kind === "scatter";
  const band = (flat ? bottom - top : right - left) / Math.max(1, count);
  const middle = (i: number) => (flat ? top : left) + band * (i + 0.5);
  /** Names along it, thinned where they'd touch. */
  const longest = Math.max(0, ...plot.labels.map((l) => wide(measure, l)));
  const step = flat ? Math.max(1, Math.ceil(13 / band)) : Math.max(1, Math.ceil(Math.min(longest + 10, 74) / band));
  const bars = first.filter((s) => s.kind === "column" || s.kind === "bar");
  const beside = bars[0]?.stack === "none" ? bars.length : 1;
  const gap = band / beside > 7 ? 2 : 0;
  const group = Math.min(band * 0.72, beside * 30);
  const thick = Math.max(1, (group - gap * (beside - 1)) / Math.max(1, beside));
  const marks: ReactNode[] = first.map((s, n) => {
    const span = spans[n] ?? [];
    const dim = (i: number) => (active !== null && active !== i ? "opacity-35" : undefined);
    if (s.kind === "column" || s.kind === "bar") {
      const lane = beside === 1 ? 0 : bars.indexOf(s);
      return (
        <g
          // biome-ignore lint/suspicious/noArrayIndexKey: a series is its place in the chart.
          key={n}
          style={inked(s.color)}
          className={FILL}
        >
          {span.map((v, i) => {
            if (!v) return null;
            const [a, b] = v[0] <= v[1] ? v : [v[1], v[0]];
            const along = middle(i) - group / 2 + lane * (thick + gap);
            // The last of a stack is rounded, and there is a line of the page between two of them.
            const end =
              beside > 1 || bars.length === 1 || s === bars.at(-1)
                ? flat
                  ? v[1] < 0
                    ? "left"
                    : "right"
                  : v[1] < 0
                    ? "down"
                    : "up"
                : null;
            const apart = beside === 1 && s !== bars[0] ? 1.5 : 0;
            const [from, to] = flat ? [x(position(scale, a)), x(position(scale, b))] : [y(position(scale, b)), y(position(scale, a))];
            const long = Math.max(0.75, to - from - apart);
            return (
              <path
                // biome-ignore lint/suspicious/noArrayIndexKey: a point is its place in the list.
                key={i}
                data-mark={i}
                className={dim(i)}
                d={flat ? barShape(from + apart, along, long, thick, end) : barShape(along, from, thick, long, end)}
              />
            );
          })}
        </g>
      );
    }
    if (s.kind === "scatter")
      return (
        <g
          // biome-ignore lint/suspicious/noArrayIndexKey: a series is its place in the chart.
          key={n}
          style={inked(s.color)}
          className={cn(FILL, "stroke-surface")}
        >
          {s.values.map((v, i) => {
            const a = s.across?.[i];
            return v == null || a == null ? null : (
              <circle
                // biome-ignore lint/suspicious/noArrayIndexKey: a point is its place in the list.
                key={i}
                data-mark={i}
                className={dim(i)}
                cx={x(position(f.across, a))}
                cy={y(position(scale, v))}
                r={active === i ? 6 : 4.5}
                strokeWidth={1.5}
              />
            );
          })}
        </g>
      );
    // A line, broken where there is no number; an area is filled down to what it stands on.
    const runs: { i: number; from: number; to: number }[][] = [[]];
    for (const [i, v] of span.entries())
      if (v) runs.at(-1)?.push({ i, from: y(position(scale, v[0])), to: y(position(scale, v[1])) });
      else runs.push([]);
    const path = (run: readonly { i: number; to: number }[]) => run.map((p, k) => `${k ? "L" : "M"}${middle(p.i)} ${p.to}`).join("");
    return (
      <g
        // biome-ignore lint/suspicious/noArrayIndexKey: a series is its place in the chart.
        key={n}
        style={inked(s.color)}
      >
        {runs.map((run, k) => {
          const [one] = run;
          if (!one) return null;
          return (
            // biome-ignore lint/suspicious/noArrayIndexKey: a run is its place on the line.
            <g key={k}>
              {s.kind === "area" ? (
                <path
                  className={FILL}
                  fillOpacity={s.stack === "none" ? 0.16 : 0.75}
                  d={`${path(run)}${[...run]
                    .reverse()
                    .map((p) => `L${middle(p.i)} ${p.from}`)
                    .join("")}Z`}
                />
              ) : null}
              <path
                data-line=""
                className={cn(STROKE, "fill-none")}
                strokeWidth={2}
                strokeLinejoin="round"
                strokeLinecap="round"
                d={path(run)}
              />
              {run.length === 1 ? <circle className={FILL} cx={middle(one.i)} cy={one.to} r={3} /> : null}
              {run.map((p) =>
                p.i === active ? (
                  <circle key={p.i} className={cn(FILL, "stroke-surface")} strokeWidth={2} cx={middle(p.i)} cy={p.to} r={5} />
                ) : null,
              )}
            </g>
          );
        })}
      </g>
    );
  });
  const lines = first.some((s) => s.kind === "line" || s.kind === "area");
  return (
    <>
      {scale.ticks.map((v) => {
        const at = flat ? x(position(scale, v)) : y(position(scale, v));
        const zero = v === 0;
        if (direct && !zero) return null;
        return (
          <g key={v}>
            <line
              className={cn("[shape-rendering:crispEdges]", zero ? "stroke-line-strong" : "stroke-line")}
              {...(flat ? { x1: at, x2: at, y1: top, y2: bottom } : { x1: left, x2: right, y1: at, y2: at })}
            />
            {direct ? null : (
              <text
                className={WORD}
                {...(flat ? { x: at, y: height - 4, textAnchor: "middle" } : { x: left - 7, y: at + 4, textAnchor: "end" })}
              >
                {tick(v, scale)}
              </text>
            )}
          </g>
        );
      })}
      {active !== null && lines ? <line className="stroke-ink-3" x1={middle(active)} x2={middle(active)} y1={top} y2={bottom} /> : null}
      {marks}
      {scatter
        ? f.across.ticks.map((v, i) => (
            <text
              key={v}
              className={WORD}
              x={x(position(f.across, v))}
              y={height - 5}
              textAnchor={i === 0 ? "start" : i === f.across.ticks.length - 1 ? "end" : "middle"}
            >
              {new Intl.NumberFormat(LOCALES[d.lang], { useGrouping: Math.abs(v) >= 10_000 }).format(v)}
            </text>
          ))
        : plot.labels.map((l, i) =>
            i % step !== 0 ? null : (
              <text
                // biome-ignore lint/suspicious/noArrayIndexKey: a label is its place in the list.
                key={i}
                className={cn(WORD, flat && "fill-ink-2", active === i && "fill-ink font-semibold")}
                {...(flat ? { x: left - 8, y: middle(i) + 4, textAnchor: "end" } : { x: middle(i), y: height - 5, textAnchor: "middle" })}
              >
                {cut(measure, l, flat ? left - 8 : Math.max(band * step - 6, 18))}
              </text>
            ),
          )}
      {direct
        ? spans[0]?.map((v, i) => {
            const below = (v?.[1] ?? 0) < 0;
            const at = v ? (flat ? x(position(scale, Math.max(v[1], 0))) + 6 : y(position(scale, v[1])) + (below ? 13 : -5)) : 0;
            return v ? (
              <text
                // biome-ignore lint/suspicious/noArrayIndexKey: a number is its place in the list.
                key={i}
                className={cn(WORD, "fill-ink-2", active === i && "fill-ink font-semibold")}
                {...(flat ? { x: at, y: middle(i) + 4 } : { x: middle(i), y: at, textAnchor: "middle" })}
              >
                {first[0]?.says[i]}
              </text>
            ) : null;
          })
        : null}
    </>
  );
}

/** A circle, whole or as a ring. Its parts are named beside it (the card), so none is only a colour. */
export function Round({
  slices,
  size,
  ring,
  active,
  over,
  middle,
}: {
  slices: readonly Slice[];
  size: number;
  ring: boolean;
  active: Active;
  over: (i: Active) => void;
  /** What stands in the ring. */
  middle: string;
}) {
  const r = size / 2;
  const hole = ring ? r * 0.64 : 0;
  const point = (share: number, far: number) => {
    const turn = (share - 0.25) * 2 * Math.PI;
    return `${r + far * Math.cos(turn)} ${r + far * Math.sin(turn)}`;
  };
  let from = 0;
  return (
    <svg width={size} height={size} className="flex-none" aria-hidden="true" onPointerLeave={() => over(null)}>
      {slices.map((s, i) => {
        // A whole circle has no two ends to draw between.
        const to = from + Math.min(s.share, 0.9999);
        const wide = to - from > 0.5 ? 1 : 0;
        const d = `M${point(from, r - 1)}A${r - 1} ${r - 1} 0 ${wide} 1 ${point(to, r - 1)}${
          hole ? `L${point(to, hole)}A${hole} ${hole} 0 ${wide} 0 ${point(from, hole)}Z` : `L${r} ${r}Z`
        }`;
        from += s.share;
        return (
          <path
            key={s.label}
            data-mark={i}
            d={d}
            style={inked(s.color)}
            strokeWidth={slices.length > 1 ? 2 : 0}
            className={cn(FILL, "stroke-surface", active !== null && active !== i && "opacity-35")}
            onPointerMove={() => over(i)}
          />
        );
      })}
      {ring ? (
        <text x={r} y={r + 5} textAnchor="middle" className="fill-ink font-semibold text-title tabular-nums">
          {middle}
        </text>
      ) : null}
    </svg>
  );
}
