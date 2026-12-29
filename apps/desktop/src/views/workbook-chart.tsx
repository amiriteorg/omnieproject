import { type DesktopUi, fill, type Lang } from "@omnie/localization";
import { type Chart, type ChartKind, type ChartPlace, type MadeChart, remade, type Shape } from "@omnie/workbook";
import { type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode, useMemo, useRef, useState } from "react";
import { FIELD } from "../components/page.tsx";
import { PRESSED, QuietButton } from "../components/panel.tsx";
import { Icon, type IconName } from "../icons.tsx";
import "../icons-sheet.ts";
import { cn } from "../lib/utils.ts";
import { asKind, type Plot, plotOf, type Suggested, slicesOf } from "../lib/workbooks/chart.ts";
import type { Desk } from "../lib/workbooks/desk.ts";
import { type Geometry, indexAt } from "../lib/workbooks/geometry.ts";
import { type Active, axisNumber, inked, labelAt, Marks, Round, saysItself } from "./workbook-chart-marks.tsx";
import type { Reshape } from "./workbook-shape.tsx";

// A chart on a sheet: its title, what is under the pointer (or whose colour is whose), and the drawing. Pressed, it is chosen
// as in Excel: it is dragged to another place, made larger by its corner, and taken off with Delete; one Omnie has made is
// also turned into another kind from its own head. On a phone the same card stands over the list.

const KINDS: readonly (readonly [ChartKind, IconName])[] = [
  ["column", "chartColumn"],
  ["bar", "chartBar"],
  ["line", "chartLine"],
  ["doughnut", "chartRing"],
];
export interface Box {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}
const LEAST = { width: 200, height: 140 };

/** Where a chart lies on the sheet, in pixels from its corner. */
export function boxOf(c: Chart, g: Geometry): Box {
  const x = (p: ChartPlace) => (g.x[Math.min(p.column, g.columns)] ?? 0) + p.across * g.scale;
  const y = (p: ChartPlace) => (g.y[Math.min(p.row, g.rows)] ?? 0) + p.down * g.scale;
  const [left, top] = [x(c.from), y(c.from)];
  const own = c.size ?? { width: 480, height: 288 };
  const size = c.to ? { width: x(c.to) - left, height: y(c.to) - top } : { width: own.width * g.scale, height: own.height * g.scale };
  return { left, top, width: Math.max(LEAST.width, size.width), height: Math.max(LEAST.height, size.height) };
}
/** The cell a place in pixels is in, and how far into it. */
export function spotAt(g: Geometry, left: number, top: number): ChartPlace {
  const [column, row] = [indexAt(g.x, Math.max(0, left)), indexAt(g.y, Math.max(0, top))];
  const from = (edge: number | undefined, at: number) => Math.max(0, at - (edge ?? 0)) / g.scale;
  return { row, column, across: from(g.x[column], left), down: from(g.y[row], top) };
}
/** A suggested chart beside its list, or under it where the sheet in sight is too narrow for both; past any that stand there. */
export function addedTo(desk: Desk, sheet: number, g: Geometry, s: Suggested, room: number): Shape {
  const others = (desk.sheets[sheet]?.charts ?? []).map((c) => boxOf(c, g));
  const place = s.under && g.head.width + (g.x[Math.min(s.column, g.columns)] ?? 0) + s.width > room ? s.under : s;
  // Under the list it stands a little in, clear of the line that parts what stays in sight.
  const left = (g.x[Math.min(place.column, g.columns)] ?? 0) + (place === s ? 0 : 8);
  let top = g.y[Math.min(place.row, g.rows)] ?? 0;
  for (;;) {
    const way = others.find((o) => left < o.left + o.width && left + s.width > o.left && top < o.top + o.height && top + s.height > o.top);
    if (!way) break;
    top = way.top + way.height + 16;
  }
  return { kind: "add-chart", sheet, chart: s.chart, at: spotAt(g, left, top), width: s.width, height: s.height };
}

export function ChartCard({
  t,
  lang,
  desk,
  sheet,
  nth,
  chart,
  width,
  height,
  picked,
  pick,
  reshape,
  leave,
  measure,
  coarse = false,
  className,
  style,
  ...hold
}: {
  t: DesktopUi;
  lang: Lang;
  desk: Desk;
  sheet: number;
  /** Which of the sheet's charts it is. */
  nth: number;
  chart: Chart;
  width: number;
  height: number;
  picked: boolean;
  pick: () => void;
  reshape: Reshape;
  /** Back to the sheet's cells. */
  leave: () => void;
  measure: (text: string) => number;
  coarse?: boolean;
  className?: string;
  style?: CSSProperties;
  /** What drags it, where it can be dragged. */
  onPointerDown?: (e: PointerEvent<HTMLElement>) => void;
  onPointerMove?: (e: PointerEvent<HTMLElement>) => void;
  onPointerUp?: (e: PointerEvent<HTMLElement>) => void;
  onPointerCancel?: () => void;
  onKeyDown?: (e: KeyboardEvent<HTMLElement>) => void;
  children?: ReactNode;
}) {
  const { children, onKeyDown, ...drag } = hold;
  const w = t.workbooks.chart;
  const [active, setActive] = useState<Active>(null);
  const [naming, setNaming] = useState<string | null>(null);
  const version = desk.version;
  // biome-ignore lint/correctness/useExhaustiveDependencies: a change to a cell may be a change to what is drawn.
  const plot = useMemo(() => plotOf(desk, sheet, chart), [desk, sheet, chart, version]);
  const made = chart.own ? remade(chart) : null;
  const title = plot?.title || chart.called || w.title;
  const kind = plot?.series[0]?.kind ?? null;
  const circle = kind === "pie" || kind === "doughnut";
  // Where each number stands at its bar, there is no line needed to say it.
  const head = coarse ? 40 : 24;
  const inside = width - 26;
  const free = height - head - 24;
  const direct = plot !== null && !circle && saysItself({ plot, lang, width: inside, height: free, measure });
  const room = circle ? free - 4 : direct ? free : free - 22;
  const slices =
    plot && circle
      ? slicesOf(
          plot,
          (count) => fill(w.rest, { count }),
          (n) => axisNumber(lang, n, n, false),
        )
      : [];
  const parts = circle ? slices.length : (plot?.labels.length ?? 0);
  const now = active !== null && active < parts ? active : null;
  const become = (chart: MadeChart) => void reshape({ kind: "set-chart", sheet, nth, chart });
  const named = (keep: boolean) => {
    const text = naming?.trim();
    setNaming(null);
    if (keep && made && text !== undefined && text !== title) become({ ...made, title: text === "" ? null : { text, formula: null } });
  };
  const keys = (e: KeyboardEvent<HTMLElement>) => {
    if (e.target !== e.currentTarget) return;
    const by = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    let done = true;
    if (e.key === "Escape") {
      setActive(null);
      leave();
    } else if (e.key === "Delete" || e.key === "Backspace") void reshape({ kind: "remove-chart", sheet, nth }).then(leave);
    else if (e.key === "F2" && made) setNaming(title);
    else if (e.key === "Home") setActive(0);
    else if (e.key === "End") setActive(parts - 1);
    else if (by && !e.altKey && !e.metaKey && !e.ctrlKey)
      setActive(now === null ? (by > 0 ? 0 : parts - 1) : Math.max(0, Math.min(parts - 1, now + by)));
    else done = false;
    if (done) {
      e.preventDefault();
      e.stopPropagation();
    } else onKeyDown?.(e);
  };
  const button = cn(PRESSED, coarse ? "size-10" : "size-7");
  return (
    <section
      aria-label={fill(w.called, { title })}
      data-chart={nth}
      data-picked={picked || undefined}
      // biome-ignore lint/a11y/noNoninteractiveTabindex: see above.
      tabIndex={0}
      className={cn(
        "cursor-default select-none overflow-hidden rounded-lg border border-border bg-surface px-3 py-2.5 text-left outline-none",
        picked && "border-selected shadow-[0_0_0_1px_var(--selected)]",
        className,
      )}
      style={{ ...style, height }}
      onFocus={(e) => e.target === e.currentTarget && pick()}
      onClick={pick}
      onDoubleClick={(e) => e.stopPropagation()}
      onKeyDown={keys}
      {...drag}
    >
      <div className={cn("flex items-center gap-1", coarse ? "h-10" : "h-6")}>
        {naming === null ? (
          // biome-ignore lint/a11y/noStaticElementInteractions: F2 does the same.
          <div
            className="chart-title min-w-0 flex-1 truncate font-semibold text-body text-ink"
            title={title}
            onDoubleClick={() => made && setNaming(title)}
          >
            {title}
          </div>
        ) : (
          <input
            // biome-ignore lint/a11y/noAutofocus: opened to be written in.
            autoFocus
            aria-label={w.name}
            className={cn(FIELD, "h-7 min-w-0 flex-1 px-2 text-body")}
            autoComplete="off"
            value={naming}
            onFocus={(e) => e.currentTarget.select()}
            onPointerDown={(e) => e.stopPropagation()}
            onChange={(e) => setNaming(e.target.value)}
            onBlur={() => named(true)}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key !== "Enter" && e.key !== "Escape") return;
              e.preventDefault();
              e.currentTarget.closest("section")?.focus({ preventScroll: true });
              named(e.key === "Enter");
            }}
          />
        )}
        {picked && naming === null ? (
          <div className="chart-tools flex flex-none gap-0.5" onPointerDown={(e) => e.stopPropagation()}>
            {made
              ? KINDS.filter(([k]) => k !== "doughnut" || made.series.length === 1).map(([k, icon]) => (
                  <QuietButton
                    key={k}
                    size="icon-sm"
                    className={button}
                    aria-label={w.kinds[k]}
                    title={w.kinds[k]}
                    aria-pressed={made.kind === k}
                    onClick={() => made.kind !== k && become(asKind(made, k, made.stack))}
                  >
                    <Icon name={icon} />
                  </QuietButton>
                ))
              : null}
            {made && made.series.length > 1 && (made.kind === "column" || made.kind === "bar") ? (
              <QuietButton
                size="icon-sm"
                className={button}
                aria-label={w.stacked}
                title={w.stacked}
                aria-pressed={made.stack !== "none"}
                onClick={() => become(asKind(made, made.kind, made.stack === "none" ? "stacked" : "none"))}
              >
                <Icon name="chartStacked" />
              </QuietButton>
            ) : null}
            <QuietButton
              size="icon-sm"
              className={button}
              aria-label={w.remove}
              title={w.remove}
              onClick={() => void reshape({ kind: "remove-chart", sheet, nth }).then(leave)}
            >
              <Icon name="remove" />
            </QuietButton>
          </div>
        ) : null}
      </div>
      {plot === null ? (
        <p className="m-0 mt-2 text-body text-ink-3">{chart.drawn ? w.gone : w.other}</p>
      ) : circle ? (
        <Ring
          plot={plot}
          lang={lang}
          slices={slices}
          size={Math.min(room, Math.round(inside * 0.46))}
          active={now}
          over={setActive}
          ring={kind === "doughnut"}
        />
      ) : (
        <>
          {direct ? null : <Key plot={plot} active={now} />}
          <svg
            width={inside}
            height={room}
            className="block touch-pan-y"
            aria-hidden="true"
            onPointerMove={(e) => {
              const box = e.currentTarget.getBoundingClientRect();
              setActive(labelAt({ plot, lang, width: inside, height: room, measure }, e.clientX - box.left, e.clientY - box.top));
            }}
            onPointerLeave={() => setActive(null)}
          >
            <Marks plot={plot} lang={lang} width={inside} height={room} active={now} measure={measure} />
          </svg>
        </>
      )}
      {children}
    </section>
  );
}

const Swatch = ({ color }: { color: readonly [string, string] }) => (
  <i
    aria-hidden="true"
    style={inked(color)}
    className="mr-1.5 inline-block size-2 flex-none rounded-[2px] bg-[var(--day)] dark:bg-[var(--night)] forced-colors:bg-[CanvasText]"
  />
);

/** Whose colour is whose; with something under the pointer, what it is. One line either way, so the drawing stays still. */
function Key({ plot, active }: { plot: Plot; active: Active }) {
  const { series } = plot;
  return (
    <p className="chart-key m-0 mb-1 flex h-[18px] gap-3 overflow-hidden whitespace-nowrap text-ink-2 text-note tabular-nums" role="status">
      {active === null ? null : <b className="truncate font-semibold text-ink">{plot.labels[active]}</b>}
      {active === null && series.length === 1
        ? null
        : series.map((s, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: a series is its place in the chart.
            <span key={i} className={cn("flex items-center", active === null ? "min-w-0 truncate" : "flex-none")}>
              {series.length > 1 ? <Swatch color={s.color} /> : null}
              {active === null ? s.name : s.says[active] || "–"}
            </span>
          ))}
    </p>
  );
}

/** A circle and its parts beside it, each with its share: the list is what is read, the circle how it is seen at once. */
function Ring({
  plot,
  lang,
  slices,
  size,
  ring,
  active,
  over,
}: {
  plot: Plot;
  lang: Lang;
  slices: ReturnType<typeof slicesOf>;
  size: number;
  ring: boolean;
  active: Active;
  over: (i: Active) => void;
}) {
  const total = (plot.series[0]?.values ?? []).reduce<number>((sum, v) => sum + Math.max(0, v ?? 0), 0);
  const share = (n: number) => axisNumber(lang, Math.round(n * 100) / 100, 1, true);
  return (
    <div className="mt-2 flex items-center gap-4">
      <Round slices={slices} size={size} ring={ring} active={active} over={over} middle={axisNumber(lang, total, total, false)} />
      <ul className="m-0 grid min-w-0 flex-1 list-none gap-1 p-0 text-note tabular-nums">
        {slices.map((s, i) => (
          <li
            key={s.label}
            className={cn("flex min-w-0 items-center text-ink-2", active === i && "font-semibold text-ink")}
            onPointerEnter={() => over(i)}
            onPointerLeave={() => over(null)}
          >
            <Swatch color={s.color} />
            <span className="min-w-0 flex-1 truncate">{s.label}</span>
            <span className="ml-2 flex-none text-ink">{active === i ? s.says : share(s.share)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** The charts of a sheet, each where it stands on it. */
export function SheetCharts({
  g,
  scroll,
  picked,
  pick,
  ...given
}: {
  t: DesktopUi;
  lang: Lang;
  desk: Desk;
  sheet: number;
  g: Geometry;
  /** How far the sheet is scrolled: a chart in the rows and columns that stay in view stays with them. */
  scroll: { readonly top: number; readonly side: number };
  picked: number | null;
  pick: (nth: number) => void;
  reshape: Reshape;
  leave: () => void;
  measure: (text: string) => number;
  coarse: boolean;
}) {
  const { desk, sheet, reshape, t } = given;
  const [held, setHeld] = useState<{ readonly nth: number; readonly box: Box } | null>(null);
  const from = useRef<{ x: number; y: number; box: Box; size: boolean } | null>(null);
  const put = (nth: number, box: Box) =>
    reshape({
      kind: "place-chart",
      sheet,
      nth,
      at: spotAt(g, box.left, box.top),
      width: box.width / g.scale,
      height: box.height / g.scale,
    });
  return (
    <>
      {(desk.sheets[sheet]?.charts ?? []).map((c, nth) => {
        const stands = boxOf(c, g);
        const box = held?.nth === nth ? held.box : stands;
        const [stillX, stillY] = [c.from.column < g.frozenColumns, c.from.row < g.frozenRows];
        const grab = (e: PointerEvent<HTMLElement>, size: boolean) => {
          e.stopPropagation();
          // A finger scrolls the sheet until the chart is chosen; then it moves the chart.
          if (e.button !== 0 || (e.pointerType === "touch" && picked !== nth)) return;
          from.current = { x: e.clientX, y: e.clientY, box, size };
          // The corner is smaller than the first move from it.
          if (size) e.currentTarget.setPointerCapture(e.pointerId);
        };
        const move = (e: PointerEvent<HTMLElement>) => {
          const f = from.current;
          if (!f) return;
          const [by, down] = [e.clientX - f.x, e.clientY - f.y];
          if (held === null) {
            if (Math.hypot(by, down) < 4) return;
            // Not before it moves: a press held to the chart would never reach its title.
            if (!f.size) e.currentTarget.setPointerCapture(e.pointerId);
          }
          setHeld({
            nth,
            box: f.size
              ? { ...f.box, width: Math.max(LEAST.width, f.box.width + by), height: Math.max(LEAST.height, f.box.height + down) }
              : { ...f.box, left: Math.max(0, f.box.left + by), top: Math.max(0, f.box.top + down) },
          });
        };
        const drop = () => {
          if (!from.current) return;
          from.current = null;
          // It stays where it was let go of while the workbook is written anew.
          if (held) void put(nth, held.box).then(() => setHeld(null));
        };
        const chosen = picked === nth;
        return (
          // biome-ignore lint/a11y/useSemanticElements lint/a11y/useFocusableInteractive lint/suspicious/noArrayIndexKey: a grid holds rows and cells only, so a chart on it is a cell of its own; it is its place in the file.
          <div key={nth} role="row">
            {/* biome-ignore lint/a11y/useSemanticElements lint/a11y/useFocusableInteractive: see above. */}
            <div
              role="gridcell"
              className={cn("absolute", stillX || stillY ? "z-[6]" : "z-[2]", held?.nth === nth && "opacity-90")}
              style={{
                left: g.head.width + box.left + (stillX ? scroll.side : 0),
                top: g.head.height + box.top + (stillY ? scroll.top : 0),
                width: box.width,
              }}
            >
              <ChartCard
                {...given}
                nth={nth}
                chart={c}
                width={box.width}
                height={box.height}
                picked={chosen}
                pick={() => pick(nth)}
                className={cn(chosen && "cursor-move pointer-coarse:touch-none")}
                onPointerDown={(e) => grab(e, false)}
                onPointerMove={move}
                onPointerUp={drop}
                onPointerCancel={() => {
                  from.current = null;
                  setHeld(null);
                }}
                onKeyDown={(e) => {
                  // Alt and an arrow moves it, with Shift its corner: what a pointer does by dragging.
                  const by = { ArrowRight: [1, 0], ArrowLeft: [-1, 0], ArrowDown: [0, 1], ArrowUp: [0, -1] }[e.key];
                  if (!by || !e.altKey) return;
                  e.preventDefault();
                  e.stopPropagation();
                  const [x, y] = [(by[0] ?? 0) * 24, (by[1] ?? 0) * 24];
                  void put(
                    nth,
                    e.shiftKey
                      ? { ...stands, width: Math.max(LEAST.width, stands.width + x), height: Math.max(LEAST.height, stands.height + y) }
                      : { ...stands, left: Math.max(0, stands.left + x), top: Math.max(0, stands.top + y) },
                  );
                }}
              >
                {chosen ? (
                  <div
                    aria-hidden="true"
                    data-chart-size=""
                    title={t.workbooks.chart.size}
                    className="absolute right-0 bottom-0 size-4 cursor-nwse-resize touch-none after:absolute after:right-1 after:bottom-1 after:size-2 after:border-selected after:border-r-2 after:border-b-2 pointer-coarse:size-10"
                    onPointerDown={(e) => grab(e, true)}
                    onPointerMove={move}
                    onPointerUp={drop}
                  />
                ) : null}
              </ChartCard>
            </div>
          </div>
        );
      })}
    </>
  );
}
