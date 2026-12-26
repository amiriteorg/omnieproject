import { type Dec, parseDecimal } from "@omnie/finance";
import { type DesktopUi, fill, formatPercent, type Lang } from "@omnie/localization";
import { type ReactNode, useMemo, useState } from "react";
import { ChartKey } from "../components/panel.tsx";
import { AddChips, CountTile, LEAD, RingTile, ringsOf } from "../components/record-tiles.tsx";
import { StateChip } from "../components/state-chip.tsx";
import { headlineAmount, headlineMoney } from "../lib/finances.ts";
import { projectColours } from "../lib/project-colours.ts";
import { invoicedShare, type StadeRow } from "../lib/stade-record.ts";
import type { StadeTotals } from "../lib/stade-says.ts";
import { perProject } from "../lib/tile-sums.ts";
import { cn } from "../lib/utils.ts";

// Stade as tiles (the owner's "Go" of 2026-12-23): work done and not invoiced, in ink, and what is invoiced ahead, each a
// press that shows its projects; every project's completion as a ring in its colour, with how far the invoicing is behind
// or ahead. Where the money was, month by month, stands under them, and the list with every figure is one press away.

export interface StadeTile {
  readonly key: string;
  readonly project: string | null;
  readonly name: string;
  readonly last: StadeRow | null;
  /** How many things there are to look at in it. */
  readonly look: number;
  readonly unsaved: boolean;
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
  const invoicedWord = t.columns.invoiced.toLocaleLowerCase(lang);
  return (
    <>
      {totals ? (
        <div className={cn("tiles stade-lead", LEAD)}>
          {lead("under", under, !under.isZero())}
          {lead("over", over, false)}
        </div>
      ) : null}
      {shown.some((r) => invoicedShare(r.last) !== null) ? (
        <ChartKey
          className="stade-key px-1"
          keys={[
            ["size-[12px] rounded-full! border-[3px] border-ink-2 border-solid", s.earned],
            ["size-[12px] rounded-full! border-[3px] border-series-invoiced border-solid", t.columns.invoiced],
          ]}
        />
      ) : null}
      <ul className={cn("tiles stade-rings", ringsOf(shown.length))}>
        {shown.map((r) => {
          const percent = r.last?.percent == null ? null : Number(r.last.percent.toFixed(2));
          const said = percent === null ? null : formatPercent(lang, String(percent), 0);
          const billing = r.last?.billing;
          const inside = invoicedShare(r.last);
          // What there is to look at, in words: a chip that is amber already draws its icon.
          const asked = r.unsaved ? s.notSaved : r.look === 0 ? null : r.look === 1 ? s.lookOne : fill(s.look, { count: r.look });
          return (
            <RingTile
              key={r.key}
              name={r.name}
              colour={colours.get(r.project ?? "")}
              percent={percent}
              centre={said ?? "–"}
              of={s.tiles.of}
              inside={inside}
              said={
                said === null
                  ? s.noMonths
                  : [
                      fill(s.tiles.done, { percent: said }),
                      ...(inside === null ? [] : [`${formatPercent(lang, String(inside), 0)} ${invoicedWord}`]),
                    ].join(", ")
              }
              go={r.open}
              line={
                <>
                  {asked ? (
                    billing?.state === "under" ? (
                      <span className="sr-only">{asked}, </span>
                    ) : (
                      <StateChip wrap tone="warn" icon="attention">
                        {/* A phone has the mark and how many. */}
                        <span aria-hidden="true" title={asked} className="hidden @max-[560px]/work:inline">
                          {r.unsaved ? "" : r.look}
                        </span>
                        <span className="@max-[560px]/work:sr-only">{asked}</span>
                      </StateChip>
                    )
                  ) : null}
                  {/* The inner ring's own figure; a screen reader has it with the ring's. */}
                  {inside === null ? null : (
                    <span aria-hidden="true" className="ring-inside-says inline-flex items-center gap-1">
                      <span className="size-[8px] rounded-full bg-series-invoiced forced-colors:border" />
                      {formatPercent(lang, String(inside), 0)}
                    </span>
                  )}
                  {billing == null ? null : billing.state === "even" ? (
                    <StateChip wrap tone="good" icon="check">
                      {s.tiles.even}
                    </StateChip>
                  ) : (
                    <StateChip
                      wrap
                      tone={billing.state === "under" ? "warn" : "out"}
                      icon={billing.state === "under" ? "attention" : "forward"}
                    >
                      {fill(billing.state === "under" ? s.tiles.behind : s.tiles.ahead, {
                        amount: headlineAmount(lang, billing.difference.abs(), billing.difference),
                      })}
                    </StateChip>
                  )}
                </>
              }
            />
          );
        })}
      </ul>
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
