import type { Dec } from "@omnie/finance";
import { type DesktopUi, fill, formatPercent, formatPoints, type Lang } from "@omnie/localization";
import { useMemo } from "react";
import { CountTile } from "../components/record-tiles.tsx";
import { Gauge, Months, Ring, Tile, tint } from "../components/tile.tsx";
import { dgTone } from "../components/tone.tsx";
import { currentMonth, headlineMoney } from "../lib/finances.ts";
import type { Finances } from "../lib/ipc.ts";
import type { MarginRow } from "../lib/key-figures.ts";
import type { MoneyFlow } from "../lib/money-flow.ts";
import { monthPoints } from "../lib/pictures.ts";
import { projectColours } from "../lib/project-colours.ts";
import { cn } from "../lib/utils.ts";
import { MoneyFlowChart } from "./money-flow.tsx";

// Nøgletal as tiles (the owner's "Go" of 2026-12-23): where the margin ends, on a gauge; what should have been invoiced and
// what waits to be approved; each project's DG as a column in its colour, what is gone from it since it was sold in red on
// top; and every project's months, with the line to drag. Each tile leads to its section, where the exact figures are.

/** An amount on a tile: "–" while it isn't known. */
const large = (lang: Lang, d: Dec | null) => (d === null ? "–" : headlineMoney(lang, d));

export interface KeyFiguresTilesProps {
  readonly t: DesktopUi;
  readonly lang: Lang;
  readonly sold: Dec | null;
  readonly expected: Dec | null;
  readonly moved: Dec | null;
  readonly invoicedShare: Dec | null;
  readonly margins: readonly MarginRow[];
  readonly flow: MoneyFlow;
  readonly finances: Finances;
  readonly today: string;
  /** Every project's number, for its colour. */
  readonly numbers: readonly string[];
  /** From the organization's records; null where it has none here. */
  readonly records: {
    readonly late: Dec | null;
    readonly waiting: Dec | null;
    readonly under: Dec | null;
    readonly soon: Dec | null;
    /** How many things there are to look at, and the projects they are on. */
    readonly look: { readonly count: number; readonly projects: readonly string[] } | null;
    readonly toPlans: () => void;
    readonly toDecide: () => void;
  } | null;
  readonly open: (key: string) => void;
  /** To a section of the list, by its heading's id. */
  readonly to: (section: string) => void;
}

export function KeyFiguresTiles({
  t,
  lang,
  sold,
  expected,
  moved,
  invoicedShare,
  margins,
  flow,
  finances,
  today,
  numbers,
  records,
  open,
  to,
}: KeyFiguresTilesProps) {
  const k = t.keyFigures;
  const colours = useMemo(() => projectColours(numbers), [numbers]);
  const months = useMemo(() => monthPoints(finances, currentMonth(new Date(`${today}T12:00:00Z`))), [finances, today]);
  const top = Math.max(10, ...[sold, expected].map((d) => (d === null ? 0 : Number(d) * 1.4)));
  const share = invoicedShare === null ? null : Number(invoicedShare.toFixed(1));
  const flat = moved === null || moved.toDecimalPlaces(1).isZero();
  return (
    <div className="tiles kf-tiles @container/tiles grid auto-rows-[minmax(116px,auto)] grid-flow-dense grid-cols-2 gap-2.5 @min-[860px]/work:grid-cols-4 @min-[860px]/work:gap-4">
      <Tile
        name="DG"
        icon="keyFigures"
        tone={dgTone(expected === null, moved === null ? null : Number(moved))}
        go={() => to("kf-margins")}
        className="kf-dg col-span-2 min-h-[172px]"
      >
        <span className="flex flex-1 items-center gap-3">
          <span className="@container min-w-0 flex-1">
            <span
              className={cn(
                "font-bold text-[clamp(38px,15cqw,60px)] leading-none tracking-[-0.045em] tabular-nums",
                expected?.isNegative() && "text-bad",
              )}
            >
              {expected === null ? (
                "–"
              ) : (
                <>
                  {formatPercent(lang, expected.toFixed(1), 1).replace(/^-/, "−").replace(/\s*%$/, "")}
                  <span className="text-[0.45em] tracking-normal">%</span>
                </>
              )}
            </span>
            {flat ? null : (
              <span
                className={cn(
                  "mt-2 flex items-center gap-1.5 font-semibold text-[17px] tabular-nums",
                  moved?.isNegative() ? "text-bad" : "text-gain",
                )}
              >
                <span aria-hidden="true" className={cn("text-[12px]", !moved?.isNegative() && "rotate-180")}>
                  ▼
                </span>
                <span aria-hidden="true">
                  {
                    formatPoints(lang, moved?.abs().toFixed(1) ?? "0")
                      .replace(/^\+/, "")
                      .split(/\s/)[0]
                  }
                </span>
                <span className="sr-only">{fill(t.tiles.moved, { points: formatPoints(lang, moved?.toFixed(1) ?? "0") })}</span>
              </span>
            )}
          </span>
          <Gauge
            now={expected === null ? null : Number(expected)}
            sold={sold === null ? null : Number(sold)}
            top={top}
            className="w-[46%] max-w-[230px] shrink-0"
          />
        </span>
      </Tile>
      {records ? (
        <>
          <CountTile
            name={k.overdue}
            icon="attention"
            tone={records.late?.gt(0) ? "bad" : "plain"}
            dark={records.late?.gt(0) ?? false}
            go={records.toPlans}
            className="kf-late"
          >
            {large(lang, records.late)}
          </CountTile>
          <CountTile
            name={k.waiting}
            icon="check"
            tone={records.waiting?.gt(0) ? "out" : "plain"}
            go={records.toDecide}
            className="kf-waiting"
          >
            {large(lang, records.waiting)}
          </CountTile>
        </>
      ) : null}
      {margins.length > 0 ? (
        <Tile
          name={k.margins.title}
          icon="chartColumn"
          live
          go={() => to("kf-margins")}
          said={fill(t.tiles.more, { name: k.margins.title })}
          className="kf-columns col-span-2 min-h-[260px] @min-[860px]/work:row-span-2"
        >
          <Columns t={t} lang={lang} rows={margins} colours={colours} open={open} />
        </Tile>
      ) : null}
      <Tile name={k.invoiced} icon="quote" go={() => to("kf-months")} className={cn("kf-invoiced every", !records && "col-span-2")}>
        <span className="grid flex-1 place-items-center pt-1">
          <Ring percent={share} className="w-[104px] @min-[860px]/work:w-[118px]">
            <span className="font-bold text-[21px] tracking-[-0.03em] tabular-nums">
              {share === null ? "–" : formatPercent(lang, String(share), 0)}
            </span>
          </Ring>
        </span>
      </Tile>
      {records ? (
        <>
          <CountTile
            name={k.lookAt.title}
            icon="attention"
            tone={records.look?.count ? "warn" : "plain"}
            go={() => to("kf-look")}
            marks={(records.look?.projects ?? []).map((n) => colours.get(n))}
            className="kf-look-tile"
          >
            {records.look === null ? "–" : String(records.look.count)}
          </CountTile>
          <CountTile
            name={t.stade.tiles.under}
            icon="stade"
            tone={records.under?.gt(0) ? "warn" : "plain"}
            go={() => to("kf-money")}
            className="kf-under"
          >
            {large(lang, records.under)}
          </CountTile>
          <CountTile
            name={k.tiles.soon}
            icon="paymentPlan"
            tone={records.soon?.gt(0) ? "out" : "plain"}
            go={() => to("kf-in-out")}
            className="kf-soon"
          >
            {large(lang, records.soon)}
          </CountTile>
        </>
      ) : null}
      {flow.projects.length > 0 ? (
        <Tile
          name={k.flow.title}
          live
          go={() => to("kf-flow")}
          said={fill(t.tiles.more, { name: k.flow.title })}
          className="kf-flow-tile col-span-2 @min-[860px]/work:col-span-4"
        >
          <MoneyFlowChart t={t} lang={lang} flow={flow} colours={colours} open={open} />
        </Tile>
      ) : null}
      {months.length > 1 ? (
        <Tile
          name={t.tiles.everyProject}
          live
          go={() => to("kf-months")}
          said={fill(t.tiles.more, { name: k.sections.months })}
          className="tile-months every col-span-2 min-h-[260px] @min-[860px]/work:col-span-4 @min-[860px]/work:min-h-[340px]"
        >
          <Months t={t} lang={lang} points={months} tall />
        </Tile>
      ) : null}
    </div>
  );
}

/** Each project's DG as a column in its colour: as expected, and on top of it what is gone since it was sold. The most
 * fallen first; past what the tile has room for they are scrolled to, sideways. */
function Columns({
  t,
  lang,
  rows,
  colours,
  open,
}: {
  t: DesktopUi;
  lang: Lang;
  rows: readonly MarginRow[];
  colours: ReadonlyMap<string, number>;
  open: (key: string) => void;
}) {
  const c = t.keyFigures.margins;
  const most = Math.max(1, ...rows.flatMap((r) => [Number(r.soldRatio), Number(r.expectedRatio)]));
  const h = (v: number) => `${(Math.max(0, v) / most) * 100}%`;
  const pct = (d: Dec) => formatPercent(lang, d.toFixed(1), 1);
  return (
    <ul className="m-0 mt-3 flex min-h-0 flex-1 list-none gap-1 overflow-x-auto p-0 [scrollbar-width:none] @min-[560px]/tiles:gap-3">
      {rows.map((r) => {
        const [sold, now] = [Number(r.soldRatio), Number(r.expectedRatio)];
        const fell = r.moved.lt(0);
        const name = r.name || r.number;
        return (
          <li key={r.key} className="flex min-w-[34px] flex-1" style={tint(colours.get(r.number))}>
            <button
              type="button"
              onClick={() => open(r.key)}
              title={`${name}: ${pct(r.soldRatio)} → ${pct(r.expectedRatio)}`}
              aria-label={`${name}: ${c.sold} ${pct(r.soldRatio)}, ${c.expected} ${pct(r.expectedRatio)}`}
              className="flex min-w-0 flex-1 cursor-pointer flex-col rounded-[12px] border-0 bg-transparent p-0 text-center hover:bg-hover"
            >
              <span
                aria-hidden="true"
                className={cn("font-semibold text-note tabular-nums", now < 0 || r.moved.lt(-2) ? "text-bad" : "text-ink")}
              >
                {pct(r.expectedRatio).replace(/^-/, "−").replace(/\s*%$/, "")}
              </span>
              <span aria-hidden="true" className="relative mt-1 min-h-[120px] w-full flex-1">
                {fell ? (
                  <span
                    className="absolute inset-x-0 bottom-0 rounded-[8px] bg-[var(--gone)] forced-colors:border forced-colors:border-[CanvasText]"
                    style={{ height: h(sold) }}
                  />
                ) : null}
                <span
                  className="absolute inset-x-0 bottom-0 min-h-[4px] rounded-[8px] bg-[var(--tint)] forced-colors:bg-[CanvasText]"
                  style={{ height: h(now) }}
                />
              </span>
              <span aria-hidden="true" className="mt-1.5 truncate text-note text-ink-3 tabular-nums">
                {r.number}
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
