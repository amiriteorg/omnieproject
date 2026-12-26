import { type Dec, parseDecimal } from "@omnie/finance";
import { type DesktopUi, fill, formatPercent, type Lang } from "@omnie/localization";
import { type ReactNode, useMemo, useState } from "react";
import { ChartKey, Panel, PanelHead } from "../components/panel.tsx";
import { AddChips, CountTile, LEAD } from "../components/record-tiles.tsx";
import { tint } from "../components/tile.tsx";
import { Icon } from "../icons.tsx";
import { headlineAmount, headlineMoney } from "../lib/finances.ts";
import { projectColours } from "../lib/project-colours.ts";
import { stadeGap } from "../lib/stade-gap.ts";
import { invoicedShare, type StadeRow } from "../lib/stade-record.ts";
import type { StadeTotals } from "../lib/stade-says.ts";
import { perProject } from "../lib/tile-sums.ts";
import { cn } from "../lib/utils.ts";

// Stade as tiles (the owner's "Go" of 2026-12-23): work done and not invoiced, in ink, and what is invoiced ahead, each a
// press that shows its projects; every project as a bar on its contract, with how far the invoicing is behind or ahead drawn as
// a part of it (two rings, one in the other, left the eye to compare arcs of two sizes: the review of 2026-12-26). Where the money was, month by month, stands under them, and the list with every figure is one press away.

export interface StadeTile {
  readonly key: string;
  readonly project: string | null;
  readonly name: string;
  readonly last: StadeRow | null;
  /** How many things there are to look at in it. */
  readonly look: number;
  readonly unsaved: boolean;
  /** Marked invoiced in Omnie and not booked yet. */
  readonly unbooked: Dec | null;
  readonly open: () => void;
}

type Side = "under" | "over";

export function StadeTiles({
  t,
  lang,
  stades,
  totals,
  without,
  numbers,
  children,
}: {
  t: DesktopUi;
  lang: Lang;
  stades: readonly StadeTile[];
  totals: StadeTotals | null;
  /** Projects with no stade yet, each given one in a press. */
  without: readonly { readonly number: string; readonly name: string; readonly make: () => void }[];
  numbers: readonly string[];
  /** Where the money is, month by month. */
  children: ReactNode;
}) {
  const s = t.stade;
  const colours = useMemo(() => projectColours(numbers), [numbers]);
  const [side, setSide] = useState<Side | null>(null);
  const on = (r: StadeTile, of: Side) => r.last?.billing?.state === of;
  const lead = (of: Side, amount: Dec, dark: boolean) => (
    <CountTile
      name={s.tiles[of]}
      icon={of === "under" ? "attention" : "forward"}
      tone={amount.isZero() ? "plain" : of === "under" ? "warn" : "out"}
      dark={dark}
      pressed={side === of}
      go={() => setSide(side === of ? null : of)}
      parts={perProject(
        stades.filter((r) => on(r, of)).map((r) => [r.project ?? "", Number(r.last?.billing?.difference.abs() ?? 0)] as const),
      ).map(([n, size]) => ({ colour: colours.get(n), size, name: stades.find((r) => r.project === n)?.name }))}
      className={cn(`stade-${of} col-span-2`, dark && side === of && "outline-2 outline-ink outline-offset-2 outline-solid")}
    >
      {headlineMoney(lang, amount)}
    </CountTile>
  );
  const zero = parseDecimal("0");
  const under = totals?.under ?? zero;
  const over = totals?.over ?? zero;
  // A side that has come to nothing (its last project invoiced) lets go.
  const chosen = side !== null && stades.some((r) => on(r, side)) ? side : null;
  const shown = chosen === null ? stades : stades.filter((r) => on(r, chosen));
  // What is owed first, the largest over the rest; then what is ahead.
  const rank = (r: StadeTile) => ["under", "over", "even"].indexOf(r.last?.billing?.state ?? "even");
  const size = (r: StadeTile) => Number(r.last?.billing?.difference.abs() ?? 0);
  const inOrder = [...shown].sort((a, b) => rank(a) - rank(b) || size(b) - size(a));
  return (
    <>
      {totals ? (
        <div className={cn("tiles stade-lead", LEAD)}>
          {lead("under", under, !under.isZero())}
          {lead("over", over, false)}
        </div>
      ) : null}
      <Panel aria-labelledby="stade-gaps" className="stade-gaps-panel px-5 pb-3">
        <PanelHead id="stade-gaps" className="px-0" title={s.tiles.title} info={s.tiles.note} />
        <ChartKey
          className="stade-key mt-2"
          keys={[
            ["h-[8px] w-[14px] bg-series-earned forced-colors:bg-[CanvasText]", s.tiles.under],
            ["h-[8px] w-[14px] bg-series-invoiced forced-colors:bg-[Highlight]", s.tiles.over],
          ]}
        />
        <ul className="tiles stade-gaps m-0 mt-2 grid list-none grid-cols-[auto_minmax(0,1fr)_auto] gap-x-5 p-0 @max-[560px]/work:grid-cols-[minmax(0,1fr)_auto] @max-[560px]/work:gap-x-3">
          {inOrder.map((r) => (
            <GapRow key={r.key} t={t} lang={lang} r={r} colour={colours.get(r.project ?? "")} />
          ))}
        </ul>
      </Panel>
      <AddChips
        chips={without.map((x) => ({
          key: x.number,
          name: x.name,
          said: fill(s.waiting.makeLabel, { project: `${x.number} ${x.name}` }),
          make: x.make,
        }))}
      />
      {children}
    </>
  );
}

/** A project on its contract: what is done and invoiced in its colour, and after it, in ink, the work not invoiced, or in blue what
 * is invoiced ahead: the colours of the money under it. Beside it the amount; all of it is one press to the project's stade. */
function GapRow({ t, lang, r, colour }: { t: DesktopUi; lang: Lang; r: StadeTile; colour: number | undefined }) {
  const s = t.stade;
  const done = r.last?.percent == null ? null : Number(r.last.percent.toFixed(2));
  const invoiced = invoicedShare(r.last);
  const percent = (n: number) => formatPercent(lang, String(n), 0);
  const billing = r.last?.billing;
  const bar = done === null ? null : stadeGap(done, invoiced);
  const asked = r.unsaved ? s.notSaved : r.look === 0 ? null : r.look === 1 ? s.lookOne : fill(s.look, { count: r.look });
  const amount = billing ? headlineAmount(lang, billing.difference.abs(), billing.difference) : null;
  return (
    <li className="col-span-full grid min-w-0 grid-cols-subgrid border-border border-t first:border-t-0" style={tint(colour)}>
      <button
        type="button"
        onClick={r.open}
        className="col-span-full -mx-2.5 grid min-h-[56px] cursor-pointer grid-cols-subgrid items-center gap-y-2 rounded-[12px] border-0 bg-transparent px-2.5 py-2.5 text-left font-normal text-ink hover:bg-hover"
      >
        <span className="grid min-w-0 gap-0.5">
          <span className="gap-name min-w-0 hyphens-none font-semibold text-body leading-[1.3]">{r.name}</span>
          <span className="flex flex-wrap items-center gap-x-1.5 text-note text-ink-2 tabular-nums">
            {done === null ? s.noMonths : fill(s.tiles.done, { percent: percent(done) })}
            {invoiced === null ? null : (
              <span className="sr-only">
                , {percent(invoiced)} {t.columns.invoiced.toLocaleLowerCase(lang)}
              </span>
            )}
            {asked && billing?.state === "under" ? (
              // The amount beside it is what there is to look at.
              <span className="sr-only">, {asked}</span>
            ) : asked ? (
              <span className="gap-look inline-flex items-center gap-1 text-warn" title={asked}>
                <Icon name="attention" size={13} />
                <span className="@max-[560px]/work:sr-only">{asked}</span>
              </span>
            ) : null}
            {r.unbooked ? <span className="stade-unbooked">· {fill(s.unbooked, { amount: headlineMoney(lang, r.unbooked) })}</span> : null}
          </span>
        </span>
        <span
          aria-hidden="true"
          className="gap-track flex h-[22px] gap-[2px] overflow-clip rounded-[6px] bg-[var(--tint-soft)] @max-[560px]/work:order-last @max-[560px]/work:col-span-2 @max-[560px]/work:h-[18px] forced-colors:border forced-colors:border-[CanvasText]"
        >
          {bar === null || bar.both === 0 ? null : (
            <span className="gap-both h-full bg-[var(--tint)] forced-colors:bg-[GrayText]" style={{ width: `${bar.both}%` }} />
          )}
          {bar?.gap ? (
            <span
              data-side={bar.gap.side}
              className={cn(
                "gap-part h-full min-w-[5px]",
                bar.gap.side === "under"
                  ? "bg-series-earned forced-colors:bg-[CanvasText]"
                  : "bg-series-invoiced forced-colors:bg-[Highlight]",
              )}
              style={{ width: `${bar.gap.size}%` }}
            />
          ) : null}
        </span>
        <span className="gap-says flex items-center justify-end gap-1.5 whitespace-nowrap font-semibold text-body tabular-nums">
          {billing == null ? null : billing.state === "even" ? (
            <>
              <Icon name="check" size={15} className="text-good" />
              <span className="sr-only">{s.tiles.even}</span>
            </>
          ) : (
            <>
              <Icon
                name={billing.state === "under" ? "attention" : "forward"}
                size={14}
                className={billing.state === "under" ? "text-warn" : "text-ink-3"}
              />
              <span aria-hidden="true">{amount}</span>
              <span className="sr-only">{fill(billing.state === "under" ? s.tiles.behind : s.tiles.ahead, { amount: amount ?? "" })}</span>
            </>
          )}
        </span>
      </button>
    </li>
  );
}
