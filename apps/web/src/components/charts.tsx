import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import { useI18n } from "../lib/i18n.tsx";

// Charts as plain SVG. Exact figures are always on hover and in the tables next to them; geometry uses
// floating point for drawing only, never for figures (plan §3.3: no chart hides an exact figure).

function useWidth<T extends HTMLElement>(fallback = 640) {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(fallback);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => {
      if (entry) setWidth(Math.max(280, Math.floor(entry.contentRect.width)));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return { ref, width };
}

function niceTicks(min: number, max: number, count = 4): number[] {
  if (min === max) return [min];
  const span = max - min;
  const step0 = span / count;
  const mag = 10 ** Math.floor(Math.log10(step0));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => span / s <= count) ?? mag * 10;
  const out: number[] = [];
  for (let v = Math.ceil(min / step) * step; v <= max + step * 1e-9; v += step) out.push(Math.round(v / step) * step);
  return out;
}

interface Tip {
  readonly x: number;
  readonly y: number;
  readonly content: ReactNode;
}

function Tooltip({ tip }: { tip: Tip | null }) {
  if (!tip) return null;
  return (
    <div
      role="tooltip"
      className="pointer-events-none absolute z-10 min-w-40 border border-line-strong bg-surface px-3 py-2 text-[12px] shadow-lg"
      style={{ left: tip.x, top: tip.y, transform: "translate(-50%, calc(-100% - 10px))" }}
    >
      {tip.content}
    </div>
  );
}

export interface WaterfallStep {
  readonly key: string;
  readonly label: string;
  readonly amount: string; // decimal string
  readonly total?: boolean;
}

// The bridge from sold DB to forecast DB: totals stand on the baseline, steps float from the running total.
export function Waterfall({ steps, title, currency = "DKK" }: { steps: readonly WaterfallStep[]; title: string; currency?: string }) {
  const { f } = useI18n();
  const { ref, width } = useWidth<HTMLDivElement>();
  const [tip, setTip] = useState<Tip | null>(null);
  const id = useId();
  const height = 260;
  const pad = { top: 28, right: 8, bottom: 52, left: 8 };
  let running = 0;
  const bars = steps.map((s) => {
    const v = Number(s.amount);
    if (s.total) {
      running = v;
      return { ...s, from: 0, to: v, value: v };
    }
    const from = running;
    running += v;
    return { ...s, from, to: running, value: v };
  });
  const lo = Math.min(0, ...bars.flatMap((b) => [b.from, b.to]));
  const hi = Math.max(0, ...bars.flatMap((b) => [b.from, b.to]));
  const plotH = height - pad.top - pad.bottom;
  const y = (v: number) => pad.top + ((hi - v) / (hi - lo || 1)) * plotH;
  const slot = (width - pad.left - pad.right) / bars.length;
  const bw = Math.min(64, slot * 0.56);

  return (
    <div ref={ref} className="relative">
      <svg
        width={width}
        height={height}
        role="img"
        aria-labelledby={`${id}-t`}
        className="block overflow-visible"
        onMouseMove={(e) => {
          const r = (e.currentTarget as SVGSVGElement).getBoundingClientRect();
          const i = Math.floor((e.clientX - r.left - pad.left) / slot);
          const b = bars[i];
          if (!b) return setTip(null);
          const x = pad.left + slot * i + slot / 2;
          setTip({
            x,
            y: y(Math.max(b.from, b.to)),
            content: (
              <>
                <div className="font-medium">{b.label}</div>
                <div className="num">{`${b.total || b.value < 0 ? "" : "+"}${f.money(b.amount, currency)}`}</div>
              </>
            ),
          });
        }}
        onMouseLeave={() => setTip(null)}
      >
        <title id={`${id}-t`}>{title}</title>
        <line x1={pad.left} x2={width - pad.right} y1={y(0)} y2={y(0)} stroke="var(--line-strong)" />
        {bars.map((b, i) => {
          const x = pad.left + slot * i + (slot - bw) / 2;
          const top = y(Math.max(b.from, b.to));
          const h = Math.max(2, Math.abs(y(b.from) - y(b.to)));
          const fill = b.total ? "var(--chart-total)" : b.value >= 0 ? "var(--chart-pos)" : "var(--chart-neg)";
          const next = bars[i + 1];
          return (
            <g key={b.key}>
              <rect x={x} y={top} width={bw} height={h} fill={fill} />
              {next && !next.total ? (
                <line x1={x + bw} x2={x + slot} y1={y(b.to)} y2={y(b.to)} stroke="var(--line-strong)" strokeDasharray="3 3" />
              ) : null}
              <text x={x + bw / 2} y={top - 8} textAnchor="middle" className="num fill-[var(--ink)] text-[11px]">
                {b.total ? f.compact(b.amount, currency) : f.signed(b.amount, 0)}
              </text>
              <foreignObject x={pad.left + slot * i} y={height - pad.bottom + 8} width={slot} height={pad.bottom - 8}>
                <div className="hyphens-auto break-words px-1 text-center text-[11px] leading-tight text-[var(--ink-2)]">{b.label}</div>
              </foreignObject>
            </g>
          );
        })}
      </svg>
      <Tooltip tip={tip} />
    </div>
  );
}

export interface LineSeries {
  readonly key: string;
  readonly label: string;
  readonly color: string; // a CSS variable
  readonly values: readonly number[];
}

// Cumulative lines over months on one axis in kroner; hover shows every series at that month.
export function MonthlyLines({
  months,
  series,
  title,
  detail,
}: {
  months: readonly string[];
  series: readonly LineSeries[];
  title: string;
  detail?: (index: number) => ReactNode;
}) {
  const { f } = useI18n();
  const { ref, width } = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const id = useId();
  const height = 240;
  const pad = { top: 12, right: 132, bottom: 28, left: 84 };
  const all = series.flatMap((s) => s.values);
  const hi = Math.max(1, ...all);
  const ticks = niceTicks(0, hi, 4);
  const top = Math.max(hi, ticks.at(-1) ?? hi);
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;
  const x = (i: number) => pad.left + (months.length === 1 ? plotW / 2 : (i / (months.length - 1)) * plotW);
  const y = (v: number) => pad.top + (1 - v / top) * plotH;
  const every = Math.max(1, Math.ceil(months.length / Math.max(2, Math.floor(plotW / 70))));

  return (
    <div ref={ref} className="relative">
      <svg
        width={width}
        height={height}
        role="img"
        aria-labelledby={`${id}-t`}
        className="block"
        onMouseMove={(e) => {
          const r = (e.currentTarget as SVGSVGElement).getBoundingClientRect();
          const px = e.clientX - r.left;
          const i = Math.round(((px - pad.left) / plotW) * (months.length - 1));
          setHover(i >= 0 && i < months.length ? i : null);
        }}
        onMouseLeave={() => setHover(null)}
      >
        <title id={`${id}-t`}>{title}</title>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={pad.left} x2={pad.left + plotW} y1={y(t)} y2={y(t)} stroke="var(--grid)" />
            <text x={pad.left - 8} y={y(t)} dy="0.32em" textAnchor="end" className="num fill-[var(--muted)] text-[10px]">
              {f.compact(String(t), "DKK")}
            </text>
          </g>
        ))}
        {months.map((m, i) =>
          // Every n-th month, and the last one unless it would sit on top of the one before.
          i % every === 0 || (i === months.length - 1 && i % every >= every / 2) ? (
            <text key={m} x={x(i)} y={height - 8} textAnchor="middle" className="fill-[var(--muted)] text-[10px]">
              {f.month(m, "short")}
            </text>
          ) : null,
        )}
        {series.map((s) => (
          <g key={s.key}>
            <polyline
              fill="none"
              stroke={s.color}
              strokeWidth={2}
              strokeLinejoin="round"
              points={s.values.map((v, i) => `${x(i)},${y(v)}`).join(" ")}
            />
            <text x={x(s.values.length - 1) + 8} y={y(s.values.at(-1) ?? 0)} dy="0.32em" className="fill-[var(--ink-2)] text-[11px]">
              {s.label}
            </text>
          </g>
        ))}
        {hover !== null ? (
          <g>
            <line x1={x(hover)} x2={x(hover)} y1={pad.top} y2={pad.top + plotH} stroke="var(--line-strong)" />
            {series.map((s) => (
              <circle key={s.key} cx={x(hover)} cy={y(s.values[hover] ?? 0)} r={4} fill={s.color} stroke="var(--surface)" strokeWidth={2} />
            ))}
          </g>
        ) : null}
      </svg>
      {hover !== null ? (
        <Tooltip
          tip={{
            x: x(hover),
            y: pad.top + 8,
            content: (
              <>
                <div className="font-medium">{f.month(months[hover] ?? "")}</div>
                {series.map((s) => (
                  <div key={s.key} className="flex items-center justify-between gap-4">
                    <span className="flex items-center gap-1.5">
                      <span aria-hidden className="h-0.5 w-3" style={{ background: s.color }} />
                      {s.label}
                    </span>
                    <span className="num">{f.amount(String(s.values[hover] ?? 0))}</span>
                  </div>
                ))}
                {detail?.(hover)}
              </>
            ),
          }}
        />
      ) : null}
    </div>
  );
}

export interface DivergingRow {
  readonly key: string;
  readonly label: string;
  readonly value: number; // percent
  readonly display: string;
  readonly detail: ReactNode;
}

// Variance per category in percent: over budget to the right in red, under to the left in blue.
export function DivergingBars({ rows, title }: { rows: readonly DivergingRow[]; title: string }) {
  const { ref, width } = useWidth<HTMLDivElement>();
  const [tip, setTip] = useState<Tip | null>(null);
  const id = useId();
  const rowH = 26;
  const labelW = Math.min(260, Math.max(140, width * 0.32));
  const valueW = 64;
  const height = rows.length * rowH + 8;
  const max = Math.max(5, ...rows.map((r) => Math.abs(r.value)));
  const plotW = width - labelW - valueW;
  const mid = labelW + plotW / 2;
  const scale = (v: number) => (v / max) * (plotW / 2 - 4);
  return (
    <div ref={ref} className="relative">
      <svg
        width={width}
        height={height}
        role="img"
        aria-labelledby={`${id}-t`}
        className="block"
        onMouseMove={(e) => {
          const box = (e.currentTarget as SVGSVGElement).getBoundingClientRect();
          const i = Math.floor((e.clientY - box.top - 2) / rowH);
          const r = rows[i];
          setTip(r ? { x: mid, y: i * rowH + 4, content: r.detail } : null);
        }}
        onMouseLeave={() => setTip(null)}
      >
        <title id={`${id}-t`}>{title}</title>
        <line x1={mid} x2={mid} y1={0} y2={height} stroke="var(--line-strong)" />
        {rows.map((r, i) => {
          const w = Math.abs(scale(r.value));
          const yy = i * rowH + 4;
          const x0 = r.value >= 0 ? mid : mid - w;
          return (
            <g key={r.key}>
              <foreignObject x={0} y={yy} width={labelW - 8} height={rowH - 4}>
                <div className="truncate text-[12px] leading-[22px] text-[var(--ink-2)]" title={r.label}>
                  {r.label}
                </div>
              </foreignObject>
              <rect
                x={x0}
                y={yy + 4}
                width={Math.max(1, w)}
                height={rowH - 12}
                fill={r.value >= 0 ? "var(--chart-neg)" : "var(--chart-pos)"}
              />
              <text x={width - 4} y={yy + rowH / 2 - 2} dy="0.32em" textAnchor="end" className="num fill-[var(--ink)] text-[11px]">
                {r.display}
              </text>
            </g>
          );
        })}
      </svg>
      <Tooltip tip={tip} />
    </div>
  );
}

// Two values on one percent scale, joined: where a project was budgeted and where it ended.
export function Dumbbell({ from, to, min, max, title }: { from: number; to: number; min: number; max: number; title: string }) {
  const w = 160;
  const h = 18;
  const x = (v: number) => 6 + ((v - min) / (max - min || 1)) * (w - 12);
  const better = to >= from;
  return (
    <svg width={w} height={h} role="img" aria-label={title} className="inline-block align-middle">
      <line x1={6} x2={w - 6} y1={h / 2} y2={h / 2} stroke="var(--grid)" />
      <line x1={x(from)} x2={x(to)} y1={h / 2} y2={h / 2} stroke={better ? "var(--chart-pos)" : "var(--chart-neg)"} strokeWidth={2} />
      <circle cx={x(from)} cy={h / 2} r={4} fill="var(--surface)" stroke="var(--chart-total)" strokeWidth={2} />
      <circle cx={x(to)} cy={h / 2} r={4} fill={better ? "var(--chart-pos)" : "var(--chart-neg)"} stroke="var(--surface)" strokeWidth={2} />
    </svg>
  );
}
