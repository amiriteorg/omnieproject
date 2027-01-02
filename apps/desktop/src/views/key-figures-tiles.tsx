import type { Dec } from "@omnie/finance";
import { type DesktopUi, fill, formatPercent, formatPoints, type Lang } from "@omnie/localization";
import { useMemo } from "react";
import { CountTile } from "../components/record-tiles.tsx";
import { Ring, Tile, tint } from "../components/tile.tsx";
import { Gauge } from "../components/tile-charts.tsx";
import { Months } from "../components/tile-months.tsx";
import { dgTone } from "../components/tone.tsx";
import type { Accuracy } from "../lib/accuracy.ts";
import { currentMonth, headlineMoney } from "../lib/finances.ts";
import type { Finances } from "../lib/ipc.ts";
import type { MarginRow } from "../lib/key-figures.ts";
import type { MoneyFlow } from "../lib/money-flow.ts";
import { monthPoints } from "../lib/pictures.ts";
import { projectColours } from "../lib/project-colours.ts";
import { cn } from "../lib/utils.ts";
import { AccuracyChart } from "./accuracy.tsx";
import { MoneyFlowChart } from "./money-flow.tsx";

// Nøgletal as tiles (the owner's "Go" of 2026-12-23): where the margin ends, on a gauge; each project's DG as a bar in its colour, what is gone from it since it was sold in red after
// it; and every project's months, with the line to drag. Each tile leads to its section, where the exact figures are.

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
  /** How many projects the DG is of, where some are left out (lib/key-figures.ts coverage). */
  readonly coverage: { readonly counted: number; readonly all: number } | null;
  readonly flow: MoneyFlow;
  readonly hits: Accuracy;
  readonly finances: Finances;
  /** The projects with costs its months leave out, by number. */
  readonly without: readonly string[];
  readonly today: string;
  /** Every project's number, for its colour. */
  readonly numbers: readonly string[];
  /** And its name, by its number. */
  readonly names: ReadonlyMap<string, string>;
  /** From the organization's records; null where it has none here. */
  readonly records: {
    readonly under: Dec | null;
    /** Of it, marked invoiced in a plan and not booked yet; null where none is. */
    readonly sent: Dec | null;
    readonly soon: Dec | null;
    /** How many things there are to look at, and the projects they are on. */
    readonly look: { readonly count: number; readonly projects: readonly string[] } | null;
    /** What each project has of these amounts, by its number, largest first. */
    readonly of: Readonly<Record<"under" | "soon", readonly (readonly [string, number])[]>>;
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
  coverage,
  flow,
  hits,
  finances,
  without,
  today,
  numbers,
  names,
  records,
  open,
  to,
}: KeyFiguresTilesProps) {
  const k = t.keyFigures;
  const colours = useMemo(() => projectColours(numbers), [numbers]);
  const months = useMemo(() => monthPoints(finances, currentMonth(new Date(`${today}T12:00:00Z`))), [finances, today]);
  const share = invoicedShare === null ? null : Number(invoicedShare.toFixed(1));
  const parts = (of: "under" | "soon") => records?.of[of].map(([n, size]) => ({ colour: colours.get(n), size, name: names.get(n) }));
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
            {coverage ? (
              <span className="kf-of mt-2 block text-body text-ink-2 tabular-nums">
                {fill(k.tiles.coverage, { counted: coverage.counted, all: coverage.all })}
              </span>
            ) : null}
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
            t={t}
            lang={lang}
            now={expected === null ? null : Number(expected)}
            sold={sold === null ? null : Number(sold)}
            className="w-[46%] max-w-[230px] shrink-0"
          />
        </span>
      </Tile>
      {margins.length > 0 ? (
        <Tile
          name={k.margins.title}
          icon="chartColumn"
          live
          go={() => to("kf-margins")}
          said={fill(t.tiles.more, { name: k.margins.title })}
          className={cn("kf-columns col-span-2 min-h-[260px]", !records && "@min-[860px]/work:row-span-2")}
        >
          <Columns t={t} lang={lang} rows={margins} colours={colours} open={open} />
        </Tile>
      ) : null}
      <Tile
        name={k.invoiced}
        icon="quote"
        go={() => to("kf-months")}
        className={cn("kf-invoiced every [--tint:var(--series-invoiced)]", !records && "col-span-2")}
      >
        <span className="grid flex-1 place-items-center pt-1">
          <Ring
            percent={share}
            of={share === null ? undefined : k.tiles.ofSold}
            className="w-[104px] @min-[860px]/work:w-[118px] @max-[560px]/work:[&_.ring-of]:sr-only"
          >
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
            name={
              <>
                {/* A phone has Stade's own two words for it. */}
                <span className="@max-[560px]/work:sr-only">{k.tiles.under}</span>
                <span aria-hidden="true" className="@min-[560px]/work:hidden">
                  {t.stade.tiles.under}
                </span>
              </>
            }
            icon="stade"
            tone={records.under?.gt(0) ? "warn" : "plain"}
            go={() => to("kf-money")}
            parts={parts("under")}
            className="kf-under"
          >
            {large(lang, records.under)}
            {records.sent === null ? null : (
              <span className="stade-unbooked mt-1 block font-normal text-body text-ink-2 tracking-normal">
                {fill(t.stade.unbooked, { amount: headlineMoney(lang, records.sent) })}
              </span>
            )}
          </CountTile>
          <CountTile
            name={k.tiles.soon}
            icon="paymentPlan"
            tone={records.soon?.gt(0) ? "out" : "plain"}
            go={() => to("kf-in-out")}
            parts={parts("soon")}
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
      {hits.kinds.length > 0 ? (
        <Tile
          name={k.accuracy.title}
          live
          go={() => to("kf-accuracy")}
          said={fill(t.tiles.more, { name: k.accuracy.title })}
          className="kf-accuracy-tile col-span-2 @min-[860px]/work:col-span-4"
        >
          <AccuracyChart t={t} lang={lang} of={hits} colours={colours} open={open} />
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
          <Months t={t} lang={lang} points={months} tall without={without} />
        </Tile>
      ) : null}
    </div>
  );
}

/** At most this many bars; the rest are in the list the tile leads to. */
const BARS = 8;
/** And on a phone: the most fallen are the first. */
const FEW = 5;

/** Each project's DG as a bar in its colour, by its name: as expected, what is gone since it was sold in red after it, and a
 * mark at what it was sold at. The most fallen first. */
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
  const rest = (n: number) => (n === 1 ? t.keyFigures.tiles.moreOne : fill(t.keyFigures.tiles.more, { count: n }));
  const most = Math.max(1, ...rows.flatMap((r) => [Number(r.soldRatio), Number(r.expectedRatio)]));
  const w = (v: number) => `${(Math.max(0, v) / most) * 100}%`;
  const pct = (d: Dec) => formatPercent(lang, d.toFixed(1), 1);
  return (
    <ul className="m-0 mt-2 flex min-h-0 flex-1 list-none flex-col justify-between p-0">
      {rows.slice(0, BARS).map((r, i) => {
        const [sold, now] = [Number(r.soldRatio), Number(r.expectedRatio)];
        const name = r.name || r.number;
        const bad = now < 0 || r.moved.lt(-2);
        return (
          <li key={r.key} style={tint(colours.get(r.number))} className={cn(i >= FEW && "@max-[560px]/tiles:hidden")}>
            <button
              type="button"
              onClick={() => open(r.key)}
              title={`${name}: ${pct(r.soldRatio)} → ${pct(r.expectedRatio)}`}
              aria-label={`${name}: ${c.sold} ${pct(r.soldRatio)}, ${c.expected} ${pct(r.expectedRatio)}`}
              className="-mx-2 grid w-[calc(100%+16px)] min-h-[32px] cursor-pointer grid-cols-[38%_1fr_44px] items-center gap-2.5 rounded-[12px] border-0 bg-transparent px-2 py-0.5 text-left hover:bg-hover pointer-coarse:min-h-[44px]"
            >
              <span
                aria-hidden="true"
                className="line-clamp-2 max-[420px]:line-clamp-3 whole-name hyphens-none break-words text-body text-ink leading-[1.2] max-[340px]:text-note"
              >
                {name}
              </span>
              <span aria-hidden="true" className="relative h-[16px]">
                {r.moved.lt(0) ? (
                  <span
                    className="absolute inset-y-0 left-0 rounded-[4px] bg-[var(--gone)] forced-colors:border forced-colors:border-[CanvasText]"
                    style={{ width: w(sold) }}
                  />
                ) : null}
                <span
                  className="kf-bar absolute inset-y-0 left-0 min-w-[4px] rounded-[4px] bg-[var(--tint)] forced-colors:bg-[CanvasText]"
                  style={{ width: w(now) }}
                />
                <span
                  className="kf-sold absolute -inset-y-[3px] w-[2px] -translate-x-1/2 rounded-full bg-ink outline-1 outline-[var(--surface)] outline-solid forced-colors:bg-[CanvasText]"
                  style={{ left: w(sold) }}
                />
              </span>
              <span aria-hidden="true" className={cn("text-right font-semibold text-body tabular-nums", bad ? "text-bad" : "text-ink")}>
                {pct(r.expectedRatio).replace(/^-/, "−").replace(/\s*%$/, "")}
              </span>
            </button>
          </li>
        );
      })}
      <li aria-hidden="true" className="flex items-center justify-between gap-3 pt-1.5 text-note text-ink-3">
        {/* On a phone the gauge right over it has the same mark, and its word. */}
        <span className="flex items-center gap-1.5 @max-[560px]/tiles:hidden">
          <span className="h-[12px] w-[2px] rounded-full bg-ink forced-colors:bg-[CanvasText]" />
          {c.sold}
        </span>
        {/* Those left out are counted, never dropped without a word: the tile leads to them all. */}
        {rows.length > FEW ? (
          <span title={rest(rows.length - FEW)} className="kf-rest-few ml-auto font-semibold text-ink-2 @min-[561px]/tiles:hidden">
            +{rows.length - FEW}
          </span>
        ) : null}
        {rows.length > BARS ? <span className="kf-rest @max-[560px]/tiles:hidden">{rest(rows.length - BARS)}</span> : null}
      </li>
    </ul>
  );
}
