import { parseDecimal } from "@omnie/finance";
import { type DesktopUi, fill, formatDate, formatPercent, formatPoints, type Lang } from "@omnie/localization";
import { type CSSProperties, type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { FromExcel, sheetLines, twoSources } from "../components/from-excel.tsx";
import { SmallPapers } from "../components/sheet-pictures.tsx";
import { Ring, Tile, tint } from "../components/tile.tsx";
import { Gauge, TwoBars } from "../components/tile-charts.tsx";
import { Months } from "../components/tile-months.tsx";
import { dgTone } from "../components/tone.tsx";
import { Icon, type IconName } from "../icons.tsx";
import { currentMonth, headlineAmount } from "../lib/finances.ts";
import { bridge, forecast, isClosed } from "../lib/forecast.ts";
import type { ProjectRow } from "../lib/ipc.ts";
import { type Kalkyle, kalkyle } from "../lib/kalkyle.ts";
import { localToday } from "../lib/phases.ts";
import { margin, monthPoints, percentOf } from "../lib/pictures.ts";
import { projectColours } from "../lib/project-colours.ts";
import { openAndClosed } from "../lib/project-order.ts";
import { PARTS, type Part, type Shown, WHOLE } from "../lib/project-parts.ts";
import { type RateSize, share } from "../lib/rate-track.ts";
import { soldOffer } from "../lib/sold.ts";
import { initials, lastSpan, type Moves, moves, worstLine } from "../lib/tile-sums.ts";
import { SOON } from "../lib/today.ts";
import { cn } from "../lib/utils.ts";
import type { WorkDone } from "../lib/work-done.ts";
import { fellFar } from "./ending.tsx";
import { groupName } from "./finances.tsx";
import { type Budgets, ColumnBar, Dg, DRAWN, Key, tallest, useFromRecords } from "./kalkyle.tsx";
import type { SignedOutside } from "./project-budget.tsx";
import type { NextRate } from "./project-payment-plan.tsx";
import type { StadeWord } from "./project-stade.tsx";
import { RateBar } from "./rate-track.tsx";
import { OpenSheets } from "./sheet-viewer.tsx";

// A project as pictures (the owner's choice of 2026-12-23): where it ends, its Kalkyle's columns, what went over, what is invoiced, its months with
// a line to drag, who is on it and what to do now. Each tile leads to its part of the project (lib/project-parts.ts), where
// the exact figures are.

const BIG = "font-bold text-[clamp(38px,11cqw,60px)] leading-none tracking-[-0.045em] tabular-nums";

/** The first digits large, the sign after them small. */
function Percent({ lang, ratio }: { lang: Lang; ratio: string }) {
  const text = formatPercent(lang, ratio, 1).replace(/^-/, "−");
  const [digits = text] = /^[−\d.,]+/.exec(text) ?? [];
  return (
    <span className={cn(BIG, ratio.startsWith("-") && "text-bad")}>
      {digits}
      <span className="text-[0.45em] tracking-normal">{text.slice(digits.length).trim()}</span>
    </span>
  );
}

const DAY = 86_400_000;

export function ProjectTiles({
  t,
  lang,
  row,
  colour,
  crew,
  stade,
  rate,
  plan,
  signed,
  fixes,
  today,
  go,
  toPlan,
  makePlan,
  makeStade,
  budgets,
}: {
  t: DesktopUi;
  lang: Lang;
  row: ProjectRow;
  colour: number | undefined;
  /** Who is planned on it, by name; null until it is read, or where it can't be. */
  crew: readonly string[] | null;
  stade: StadeWord;
  /** The next instalment of its payment plan; null where there is none, or every one is invoiced. */
  rate: NextRate | null;
  /** Every instalment of the plan, for its bar; null where there is no plan here. */
  plan: readonly RateSize[] | null;
  /** Signed change orders no budget takes in yet: the sale above leaves them out, and says so here. */
  signed: SignedOutside | null;
  /** How many things there are to put right in its Budgetark. */
  fixes: number;
  /** "2026-12-15". */
  today: string;
  go: (part: Part) => void;
  /** To the plan the next instalment is in. */
  toPlan: ((id: string) => void) | null;
  /** To make its payment plan, or its stade, where there is none yet and the person may. */
  makePlan: (() => void) | null;
  makeStade: (() => void) | null;
  /** Where the organization's records are; null where there are none. */
  budgets: Budgets | null;
}) {
  const w = t.tiles;
  const m = useMemo(() => margin(row), [row]);
  const worst = useMemo(() => worstLine(row), [row]);
  // The sheet's own sale where it has one; else what the project was sold on in Omnie, as Kalkyle has it (048 said "Salg –" here
  // and 2,5 mio. there: the audit of 2026-12-26).
  const sheet = useMemo(() => kalkyle({ row, sold: soldOffer(row) }), [row]);
  const from = useFromRecords(row.number, row.plan !== null && sheet?.revenue.sold.state !== "amount", budgets);
  const k = useMemo(() => (from?.sold ? kalkyle({ row, sold: from.sold }) : sheet), [row, from, sheet]);
  const months = useMemo(() => monthPoints(row.plan?.finances, currentMonth(new Date(`${today}T12:00:00Z`))), [row, today]);
  // The same bridge as Resultat draws, by the same rule.
  const moved = useMemo(() => {
    const b = bridge(row.plan, row.costToDate, row.commitments, undefined, isClosed(row));
    return b && moves(b);
  }, [row]);
  const used = percentOf(row.costToDate, row.costBudget);
  // Of the plan where there is one, so the figure is the bar's; else of the sale.
  const planned = plan ? share(plan).percent : null;
  const invoiced = planned === null ? percentOf(row.invoiced, row.revenue) : Math.round(Number(planned));
  const short = (amount: string) => headlineAmount(lang, parseDecimal(amount), parseDecimal(amount));
  const days = rate?.due ? Math.round((Date.parse(rate.due) - Date.parse(today)) / DAY) : null;
  const now = days !== null && days <= SOON;
  const behind = stade !== null && typeof stade === "object" ? stade : null;
  // A project that lives in Omnie alone says what it lacks, each as the way to make it: its page is never only a DG.
  const ownOnly = row.plan === null && budgets !== null;
  const makes = ownOnly && makePlan !== null;
  const noStade = ownOnly && stade === "none" ? makeStade : null;
  const noCrew = ownOnly && crew !== null && crew.length === 0 && !isClosed(row);
  // The last tile takes the room left in its row, two across on a phone and four on a wide window, so no hole is left.
  // Without a sheet there is no budget to have spent of: no ring for it.
  const budgeted = worst !== null || used !== null || row.plan !== null;
  // The sheet's own figures say so where e-conomic has the project's too: Kalkyle's are e-conomic's, and the two need not agree.
  const excel = twoSources(row) ? <FromExcel word={t.kalkyle.excel} /> : null;
  const linesExcel = sheetLines(row) ? excel : null;
  const small = [budgeted, signed !== null, fixes > 0, (crew && crew.length > 0) || noCrew, behind || noStade, row.plan].filter(
    Boolean,
  ).length;
  // Two pictures stand side by side, over the small tiles; one alone has them beside it.
  const pictures = (moved ? 1 : 0) + (months.length > 1 ? 1 : 0);
  const beside = pictures === 1;
  // Right under the Kalkyle, whatever comes before it.
  const below = k ? "@min-[860px]/work:row-start-3" : "@min-[860px]/work:row-start-2";
  const last = cn(
    small % 2 === 1 && "col-span-2",
    ["@min-[860px]/work:col-span-1", "@min-[860px]/work:col-span-2", "@min-[860px]/work:col-span-3", "@min-[860px]/work:col-span-4"][
      lastSpan(small, beside) - 1
    ],
  );
  // Of two beside the months, each is a row of its own.
  const first = cn("tile-worst", small === 2 && beside && "@min-[860px]/work:col-span-2");
  return (
    <div
      className="tiles project-tiles @container/tiles grid auto-rows-[minmax(148px,auto)] grid-flow-dense grid-cols-2 gap-2.5 @min-[860px]/work:auto-rows-[minmax(172px,auto)] @min-[860px]/work:grid-cols-4 @min-[860px]/work:gap-4"
      style={tint(colour)}
    >
      <Tile
        name="DG"
        icon="keyFigures"
        tone={dgTone(m.now === null, m.moved === null ? null : Number(m.moved))}
        go={() => go("ending")}
        className="tile-dg col-span-2 min-h-[172px]"
      >
        <span className="flex flex-1 items-center gap-3">
          <span className="@container min-w-0 flex-1">
            {m.now === null && m.sold === null ? (
              <span className="flex items-center gap-1.5 text-body text-ink-2">
                <Icon name="noBudgetark" size={16} className="text-warn" />
                {t.status["no-budgetark"]}
              </span>
            ) : (
              <Percent lang={lang} ratio={m.now ?? m.sold ?? "0"} />
            )}
            {m.moved === null ? null : (
              <span
                className={cn(
                  "mt-2 flex items-center gap-1.5 font-semibold text-[17px] tabular-nums",
                  m.moved.startsWith("-") ? "text-bad" : "text-gain",
                )}
              >
                <span aria-hidden="true" className={cn("text-[12px]", !m.moved.startsWith("-") && "rotate-180")}>
                  ▼
                </span>
                <span aria-hidden="true">{formatPoints(lang, m.moved.replace("-", "")).replace(/^\+/, "").split(/\s/)[0]}</span>
                <span className="sr-only">{fill(w.moved, { points: formatPoints(lang, m.moved) })}</span>
              </span>
            )}
          </span>
          <Gauge
            t={t}
            lang={lang}
            now={m.now === null ? null : Number(m.now)}
            sold={m.sold === null ? null : Number(m.sold)}
            className="w-[46%] max-w-[230px] shrink-0"
          />
        </span>
      </Tile>

      {k ? (
        <Tile
          name={t.kalkyle.title}
          icon="calculation"
          go={() => go("costs")}
          className="tile-kalkyle col-span-2 @min-[860px]/work:row-span-2"
        >
          <Columns t={t} lang={lang} k={k} />
        </Tile>
      ) : null}

      {/* What is invoiced and what is next, over the plan itself: a ring and a line of text stood here, each in a tile half empty. */}
      <Tile
        name={w.parts.money}
        icon="paymentPlan"
        tone={days !== null && days < 0 ? "bad" : now ? "warn" : "out"}
        go={() => (ownOnly && makePlan ? makePlan() : now && rate && toPlan ? toPlan(rate.id) : go("money"))}
        dark={now}
        className="tile-money col-span-2"
      >
        {makes ? (
          <span className="mt-auto flex items-center gap-2 pt-2 font-semibold text-lead text-ink">
            <Icon name="plus" size={18} />
            {t.paymentPlans.project.make}
          </span>
        ) : (
          <span className="mt-auto flex items-end justify-between gap-3 pt-2">
            <span className="tile-invoiced flex items-baseline gap-1.5">
              <span className="font-bold text-[28px] leading-none tracking-[-0.04em] tabular-nums">
                {invoiced === null ? "–" : formatPercent(lang, String(invoiced), 0)}
              </span>
              <span className={cn("text-body", now ? "opacity-80" : "text-ink-2")}>{t.columns.invoiced.toLocaleLowerCase(lang)}</span>
            </span>
            {rate ? (
              <span className="tile-rate grid min-w-0 justify-items-end gap-0.5 text-right">
                <span className={cn("font-semibold text-body leading-tight", !now && "@max-[560px]/work:sr-only")}>
                  {fill(now ? w.send : w.rate, { number: rate.number })}
                </span>
                <span className={cn("text-note tabular-nums", now ? "opacity-80" : "text-ink-3")}>
                  {short(rate.amount)}
                  {rate.due ? ` · ${formatDate(lang, rate.due).replace(/\s?\d{4}$/, "")}` : null}
                </span>
              </span>
            ) : null}
          </span>
        )}
        {plan && plan.length > 0 ? (
          <RateBar parts={plan} className="mt-3" />
        ) : invoiced === null || (makes && invoiced === 0) ? null : (
          <span aria-hidden="true" className="mt-3 block h-[32px] overflow-clip rounded-[8px] bg-[var(--track)]">
            <span
              className="block h-full rounded-[8px] bg-series-invoiced forced-colors:bg-[Highlight]"
              style={{ width: `${Math.min(100, invoiced)}%` }}
            />
          </span>
        )}
      </Tile>

      {moved ? (
        <Tile
          name={isClosed(row) ? t.project.bridge.titleClosed : t.project.bridge.title}
          icon="chartBar"
          go={() => go("ending")}
          className={cn(
            "tile-why col-span-2 @min-[860px]/work:row-span-2",
            below,
            beside ? "@min-[860px]/work:col-start-3" : "@min-[860px]/work:col-start-1",
          )}
        >
          <Why t={t} lang={lang} row={row} m={moved} from={linesExcel} />
        </Tile>
      ) : null}

      {worst ? (
        <Tile name={worst.name} icon="attention" tone="bad" go={() => go("costs")} className={first}>
          <span className="my-2.5 block">
            <TwoBars
              bars={[
                { name: w.budget, size: worst.budget, amount: short(String(worst.budget)) },
                { name: w.spent, size: worst.spent, amount: short(String(worst.spent)) },
              ]}
            />
          </span>
          <span className="flex items-baseline justify-between gap-2">
            <span className="font-bold text-[19px] text-bad tracking-[-0.02em] tabular-nums">
              +{short(worst.over)}
              <span className="sr-only"> {t.status["over-budget"]}</span>
            </span>
            {linesExcel}
          </span>
        </Tile>
      ) : !budgeted ? null : (
        <Tile name={w.budget} icon="budget" tone={(used ?? 0) > 100 ? "bad" : "good"} go={() => go("costs")} className={first}>
          <span className="grid flex-1 place-items-center pt-1">
            <Ring percent={used} over of={used === null ? undefined : w.ofSpent} className="w-[104px] @min-[860px]/work:w-[118px]">
              <span className={cn("font-bold text-[21px] tracking-[-0.03em] tabular-nums", (used ?? 0) > 100 && "text-bad")}>
                {used === null ? "–" : formatPercent(lang, String(used), 0)}
              </span>
            </Ring>
          </span>
        </Tile>
      )}

      {signed ? (
        <Tile name={t.budgets.project.changeOrdersTile} icon="signature" tone="warn" go={() => go("costs")} className="tile-signed">
          <span className="mt-auto font-semibold text-[19px] leading-tight tracking-[-0.02em] tabular-nums">
            {signed.revenue === null
              ? signed.count
              : `${parseDecimal(signed.revenue).isNegative() ? "−" : "+"}${short(parseDecimal(signed.revenue).abs().toFixed())}`}
          </span>
        </Tile>
      ) : null}

      {fixes > 0 ? (
        <Tile name={t.app.toFix} icon="attention" tone="warn" go={() => go("sources")} className="tile-fix">
          <span className="mt-auto font-semibold text-[19px] leading-tight tracking-[-0.02em]">{fill(w.fix, { count: fixes })}</span>
        </Tile>
      ) : null}

      {crew && crew.length > 0 ? (
        <Tile name={w.parts.crew} icon="crew" go={() => go("crew")} className="tile-crew">
          {crew.length <= 3 ? (
            // Few enough to be named: a tile of two letters each asks who they are.
            <span className="mt-auto grid gap-2">
              {crew.map((name) => (
                <span key={name} className="flex min-w-0 items-center gap-2">
                  <span
                    aria-hidden="true"
                    className="grid size-[30px] shrink-0 place-items-center rounded-full bg-[var(--tint-soft)] font-semibold text-note text-ink"
                  >
                    {initials(name)}
                  </span>
                  <span className="min-w-0 truncate text-body text-ink">{name}</span>
                </span>
              ))}
            </span>
          ) : (
            <span className="mt-auto flex pl-1.5">
              {crew.slice(0, crew.length > 4 ? 3 : 4).map((name, i) => (
                <span
                  key={name}
                  title={name}
                  className="-ml-1.5 grid size-[40px] place-items-center rounded-full border-[2.5px] border-[var(--surface)] bg-[var(--tint-soft)] font-semibold text-body text-ink"
                  style={{ zIndex: 9 - i }}
                >
                  <span aria-hidden="true">{initials(name)}</span>
                  <span className="sr-only">{name}, </span>
                </span>
              ))}
              {crew.length > 4 ? (
                <span className="-ml-1.5 grid size-[40px] place-items-center rounded-full border-[2.5px] border-[var(--surface)] bg-surface-2 font-semibold text-body text-ink-2">
                  +{crew.length - 3}
                </span>
              ) : null}
            </span>
          )}
        </Tile>
      ) : noCrew ? (
        <ToMake
          name={w.parts.crew}
          icon="crew"
          make={t.crew.planOnProject}
          go={() => go("crew")}
          className={behind || noStade || row.plan ? undefined : last}
        />
      ) : null}

      {months.length > 1 ? (
        <Tile
          name={
            <span className="flex items-center gap-2">
              {w.parts.months}
              {excel}
            </span>
          }
          icon="chartLine"
          live
          go={() => go("ending")}
          said={fill(w.more, { name: w.parts.months })}
          className={cn("tile-months col-span-2 @min-[860px]/work:col-start-3 @min-[860px]/work:row-span-2", below)}
        >
          <Months t={t} lang={lang} points={months} />
        </Tile>
      ) : null}

      {behind ? (
        <Tile
          name={t.app.stade}
          icon="stade"
          tone={behind.state === "under" ? "warn" : "out"}
          go={() => go("stade")}
          className={cn("tile-stade", !row.plan && last)}
        >
          {behind.shares ? (
            // The work done over what is invoiced of it: how far apart they are is what the amount under them says.
            <span className="my-2.5 grid gap-1">
              {(
                [
                  [t.stade.earned, behind.shares.done, "bg-series-earned forced-colors:bg-[CanvasText]"],
                  [t.columns.invoiced, behind.shares.invoiced, "bg-series-invoiced forced-colors:bg-[Highlight]"],
                ] as const
              ).map(([word, percent, look]) => (
                <span key={word} className="grid gap-0.5">
                  <span className="flex justify-between text-note text-ink-2 tabular-nums">
                    {word}
                    <span>{formatPercent(lang, String(percent), 0)}</span>
                  </span>
                  <span
                    aria-hidden="true"
                    className="block h-[8px] overflow-clip rounded-full bg-[color-mix(in_srgb,var(--ink)_10%,transparent)]"
                  >
                    <span className={cn("block h-full rounded-full", look)} style={{ width: `${Math.min(100, percent)}%` }} />
                  </span>
                </span>
              ))}
            </span>
          ) : null}
          <span className="mt-auto grid gap-0.5">
            {behind.state === "even" ? (
              <span className="flex items-center gap-1.5 text-body text-good">
                <Icon name="check" size={15} />
                {t.stade.tiles.even}
              </span>
            ) : (
              <>
                <span className="font-bold text-[24px] leading-tight tracking-[-0.03em] tabular-nums">{short(behind.amount)}</span>
                <span className={cn("text-body", behind.state === "under" ? "text-warn" : "text-ink-3")}>
                  {behind.state === "under" ? w.behind : w.ahead}
                </span>
              </>
            )}
            {behind.unbooked ? (
              <span className="stade-unbooked text-body text-ink-2">{fill(t.stade.unbooked, { amount: short(behind.unbooked) })}</span>
            ) : null}
          </span>
        </Tile>
      ) : noStade ? (
        <ToMake name={t.app.stade} icon="stade" make={t.stade.waiting.make} go={noStade} className={last} />
      ) : null}

      {row.plan ? (
        <Tile name={t.project.budgetark} icon="sheet" className={cn("tile-sheet", last)}>
          {/* The sheet itself, with its number and how it stands: a button alone left the tile bare. */}
          <span className="mt-auto flex flex-wrap items-end justify-between gap-2 pt-2">
            <SmallPapers rows={[row]} faults={() => fixes} />
            <OpenSheets t={t} lang={lang} file={row.plan.file} label="Excel" className="h-[44px] rounded-full border-0 px-4" />
          </span>
        </Tile>
      ) : null}
    </div>
  );
}

/** Something the project hasn't got yet, as the way to it: an outline where its tile will be. */
function ToMake({
  name,
  icon,
  make,
  go,
  className,
}: {
  name: string;
  icon: IconName;
  make: string;
  go: () => void;
  className?: string | undefined;
}) {
  return (
    <Tile
      name={name}
      icon={icon}
      go={go}
      className={cn("tile-make bg-transparent shadow-[inset_0_0_0_1.5px_var(--line-strong)]", className)}
    >
      <span className="mt-auto flex items-center gap-1.5 pt-2 font-semibold text-body text-ink">
        <Icon name="plus" size={16} />
        {make}
      </span>
    </Tile>
  );
}

/** Its Kalkyle's columns as bars, what is realised last: how the job was sold, budgeted and is going, in one look. */
function Columns({ t, lang, k }: { t: DesktopUi; lang: Lang; k: Kalkyle }) {
  const top = tallest(k);
  const w = t.kalkyle;
  const said = (amount: string) => headlineAmount(lang, parseDecimal(amount), parseDecimal(String(Math.max(1, Math.round(top)))));
  // "mio.", or "t kr."; an English one is part of its number ("1.8m").
  const unit = said(String(Math.round(top)))
    .split(/\s/)
    .slice(1)
    .join(" ");
  return (
    <span className="flex flex-1 flex-col">
      {/* A phone has the green share over the green part, and the unit once. */}
      <Key t={t} className="kalkyle-key mt-2 flex gap-4 @max-[560px]/tiles:hidden" />
      <span aria-hidden="true" className="-mt-5 hidden self-end text-note text-ink-3 @max-[560px]/tiles:block">
        {unit}
      </span>
      <span className="mt-2 flex flex-1 items-end gap-3 @min-[860px]/work:gap-4">
        {DRAWN.map((step) => {
          // All of the bar: what it is sold for, or what it costs where that is all there is.
          const v = k.revenue[step].state === "amount" ? k.revenue[step] : k.cost[step];
          return (
            <span
              key={step}
              className={cn(
                "kalkyle-column grid min-w-0 flex-1 justify-items-center gap-1.5",
                step === "actual" && "border-border border-l pl-3 @min-[860px]/work:pl-4",
              )}
            >
              {step === "actual" && k.dg.actual !== null ? (
                <span className="grid justify-items-center text-ink-3 text-note leading-[1.3] tabular-nums">
                  <span>{w.soFar}</span>
                  <span className="text-body">{formatPercent(lang, k.dg.actual, 1).replace(/^-/, "\u2212")}</span>
                </span>
              ) : (
                <Dg lang={lang} ratio={k.dg[step]} className="@max-[560px]/tiles:text-gain" />
              )}
              {/* What is realised so far is no plan for all of it: drawn lighter, so its DG isn't read as where the job ends. */}
              <ColumnBar
                k={k}
                step={step}
                top={top}
                className={cn(
                  "kalkyle-bar h-[168px] @min-[860px]/work:h-[244px]",
                  step === "actual" && "opacity-50 forced-colors:opacity-100",
                )}
              />
              <span className="mt-0.5 max-w-full truncate font-medium text-note text-ink">{w.short[step]}</span>
              <span className="-mt-1.5 max-w-full truncate text-note text-ink-3 tabular-nums">
                {v.state === "amount" ? said(v.amount).split(/\s/)[0] : "–"}
                {v.state === "amount" && unit ? <span className="@max-[560px]/tiles:sr-only"> {unit}</span> : null}
              </span>
            </span>
          );
        })}
      </span>
    </span>
  );
}

/** What moves the DB from the budget to where it is expected to end: a column for each thing, hanging from where the one before it
 * ended. On a phone the same, laid down: each with its whole name beside it. Drawn as in Resultat (views/ending.tsx `DbBridge`), where
 * every line is. */
function Why({ t, lang, row, m, from }: { t: DesktopUi; lang: Lang; row: ProjectRow; m: Moves; from: ReactNode }) {
  const w = t.project.bridge.short;
  const levels = [0, m.start, m.end, ...m.steps.map((s) => s.to)];
  const low = Math.min(...levels);
  const span = Math.max(...levels) - low || 1;
  const at = (v: number) => (v - low) / span;
  // One unit for all of it, said once, with what it comes to.
  const said = (v: number) => headlineAmount(lang, parseDecimal(String(v)), parseDecimal(m.unit === 1 ? "1" : "10000"));
  const digits = (v: number) => said(v).replace(/DKK\s/, "").split(/\s/)[0];
  const bad = fellFar(row, forecast(row.plan, row.costToDate, row.commitments, isClosed(row)).result);
  const by = m.end - m.start;
  const nameOf = (step: Moves["steps"][number]["step"]) => {
    if (step === null) return w.rest;
    if (step.kind !== "type") return w[step.kind];
    const group = row.plan?.finances.groups[step.group];
    return group ? groupName(t, group) : w.rest;
  };
  const columns = [
    { key: "start", name: w.start, from: 0, to: m.start, amount: m.start },
    ...m.steps.map((s) => ({
      key: s.step === null ? "rest" : s.step.kind === "type" ? `type-${s.step.group}` : s.step.kind,
      name: nameOf(s.step),
      from: s.from,
      to: s.to,
      amount: s.by,
    })),
    { key: "end", name: isClosed(row) ? w.endClosed : w.end, from: 0, to: m.end, amount: m.end },
  ];
  return (
    <span className="flex flex-1 flex-col">
      <span className="mt-2 flex items-baseline gap-1.5">
        <span
          className={cn(
            "why-by font-bold text-[28px] leading-none tracking-[-0.04em] tabular-nums",
            by > 0 ? "text-gain" : bad && "text-bad",
          )}
        >
          {by > 0 ? "+" : ""}
          {said(by)}
        </span>
        <span className="text-body text-ink-2">DB</span>
        {from ? <span className="ml-auto">{from}</span> : null}
      </span>
      <span className="why-columns mt-auto grid gap-1.5 pt-4 text-note tabular-nums [--tall:150px] @min-[560px]/tiles:auto-cols-fr @min-[560px]/tiles:grid-flow-col @min-[560px]/tiles:gap-2 @min-[860px]/work:[--tall:200px]">
        {columns.map((c, i) => {
          const total = c.key === "start" || c.key === "end";
          const up = !total && c.to > c.from;
          return (
            <span
              key={c.key}
              data-kind={total ? "total" : c.key}
              className="why-column relative grid min-w-0 grid-cols-[minmax(0,6.5rem)_minmax(0,1fr)_3.25rem] items-center gap-x-2 @min-[560px]/tiles:grid-cols-1 @min-[560px]/tiles:grid-rows-[calc(var(--tall)+20px)_1fr] @min-[560px]/tiles:items-start @min-[560px]/tiles:gap-y-1.5"
              style={
                {
                  "--from": at(Math.min(c.from, c.to)),
                  "--to": at(Math.max(c.from, c.to)),
                  "--next": at(c.to),
                } as CSSProperties
              }
            >
              <span
                className={cn(
                  "why-name min-w-0 hyphens-auto break-words leading-[1.25] @min-[560px]/tiles:row-start-2 @min-[560px]/tiles:text-center",
                  total ? "font-medium text-ink" : "text-ink-2",
                )}
              >
                {c.name}
              </span>
              <span
                aria-hidden="true"
                className="relative h-[18px] @min-[560px]/tiles:col-start-1 @min-[560px]/tiles:row-start-1 @min-[560px]/tiles:h-full"
              >
                {c.key === "end" && m.start > m.end ? (
                  <span
                    className={cn(WHY_BAR, "why-gone border border-line-strong border-dashed")}
                    style={{ "--from": at(Math.max(0, m.end)), "--to": at(m.start) } as CSSProperties}
                  />
                ) : null}
                <span
                  className={cn(
                    WHY_BAR,
                    "why-bar",
                    total
                      ? cn(
                          c.to < 0
                            ? "bg-bad"
                            : c.key === "start"
                              ? "bg-[color-mix(in_srgb,var(--gain-fill)_45%,var(--surface))]"
                              : "bg-gain",
                          "forced-colors:bg-[CanvasText]",
                        )
                      : up
                        ? "border border-series-cost bg-transparent forced-colors:border-[CanvasText]"
                        : cn(bad ? "bg-bad" : "bg-series-cost", "forced-colors:bg-[GrayText]"),
                  )}
                />
                {/* Where the next one starts. */}
                {i < columns.length - 1 ? (
                  <span className="absolute bottom-[calc(var(--next)*var(--tall))] left-full hidden h-px w-2 bg-line-strong @min-[560px]/tiles:block" />
                ) : null}
              </span>
              <span
                className={cn(
                  "why-amount text-right @min-[560px]/tiles:col-start-1 @min-[560px]/tiles:row-start-1 @min-[560px]/tiles:mb-[calc(var(--to)*var(--tall)+3px)] @min-[560px]/tiles:self-end @min-[560px]/tiles:text-center",
                  total ? "font-semibold text-ink" : "text-ink-2",
                )}
              >
                {up ? "+" : ""}
                {digits(c.amount)}
              </span>
            </span>
          );
        })}
      </span>
    </span>
  );
}

/** A bar from --from to --to of what there is room for: along the row on a phone, up the column elsewhere. */
const WHY_BAR =
  "absolute inset-y-0 left-[calc(var(--from)*100%)] w-[calc((var(--to)-var(--from))*100%)] min-w-[2px] rounded-[4px] @min-[560px]/tiles:inset-x-0 @min-[560px]/tiles:top-auto @min-[560px]/tiles:bottom-[calc(var(--from)*var(--tall))] @min-[560px]/tiles:h-[calc((var(--to)-var(--from))*var(--tall))] @min-[560px]/tiles:min-h-[2px] @min-[560px]/tiles:w-auto";

/** The project's tabs, in one quiet row under its name: its tiles, its parts, and all of them on one page ("Alt"). */
export function PartsBar({ t, part, go }: { t: DesktopUi; part: Shown | null; go: (part: Shown | null) => void }) {
  const tab = (key: string, name: string, here: boolean, press: () => void): ReactNode => (
    <button
      key={key}
      type="button"
      aria-current={here ? "page" : undefined}
      onClick={press}
      className="relative h-[44px] min-w-[28px] shrink-0 cursor-pointer border-0 bg-transparent px-0 font-medium text-[15px] text-ink-3 hover:text-ink aria-[current=page]:text-ink aria-[current=page]:after:absolute aria-[current=page]:after:inset-x-0 aria-[current=page]:after:bottom-0 aria-[current=page]:after:h-[2px] aria-[current=page]:after:rounded-full aria-[current=page]:after:bg-[var(--fill)] forced-colors:aria-[current=page]:after:bg-[CanvasText]"
    >
      {name}
    </button>
  );
  return (
    <nav
      aria-label={t.project.pages}
      // The part shown is in sight, however narrow the window.
      ref={(nav) => {
        const here = nav?.querySelector<HTMLElement>("[aria-current]");
        if (nav && here) nav.scrollLeft = here.offsetLeft - (nav.clientWidth - here.offsetWidth) / 2;
      }}
      className="parts relative -mx-[14px] mb-4 flex gap-6 overflow-x-auto border-border border-b px-[14px] [scrollbar-width:none] min-[900px]:mx-0 min-[900px]:mb-6 min-[900px]:gap-7 min-[900px]:px-0"
    >
      {tab("overview", t.tiles.overview, part === null, () => go(null))}
      {PARTS.map((p) => tab(p, t.tiles.parts[p], p === part, () => go(p)))}
      {tab(WHOLE, t.tiles.everything, part === WHOLE, () => go(WHOLE))}
    </nav>
  );
}

/** Beside a project where the window is wide: every project with its ring, one press from this one. */
export function ProjectsBeside({
  t,
  lang,
  projects,
  current,
  open,
  orgId,
}: {
  t: DesktopUi;
  lang: Lang;
  projects: readonly ProjectRow[];
  current: string;
  open: (key: string) => void;
  /** Whose records the work done is read from. */
  orgId: string | null;
}) {
  const colours = projectColours(projects.map((p) => p.number));
  // As on Projekter: where nobody knows what is spent, a ring is how far the work is.
  const unspent = projects.some((p) => percentOf(p.costToDate, p.costBudget) === null);
  const [done, setDone] = useState<ReadonlyMap<string, WorkDone>>();
  const { open: going, closed } = openAndClosed(projects);
  // Where it is, is seen: its list is long, and its own scroll.
  const at = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const list = current ? at.current?.closest<HTMLElement>(".beside-at") : null;
    if (!list || !at.current) return;
    const [top, height] = [at.current.offsetTop, at.current.offsetHeight];
    if (top < list.scrollTop || top + height > list.scrollTop + list.clientHeight) list.scrollTop = top - list.clientHeight / 2;
  }, [current]);
  useEffect(() => {
    if (!unspent) return;
    let live = true;
    import("../lib/work-done.ts")
      .then((m) => m.workDone(orgId, projects, localToday()))
      .then((read) => live && setDone(read))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [orgId, projects, unspent]);
  return (
    <nav aria-label={t.app.projects} className="tiles beside grid content-start gap-1">
      {[...going, ...closed].map((p) => {
        const used = percentOf(p.costToDate, p.costBudget);
        const worked = used === null ? done?.get(p.number) : undefined;
        const percent = worked ? Number(worked.percent) : used;
        const here = p.key === current;
        return (
          <button
            key={p.key}
            ref={here ? at : undefined}
            type="button"
            aria-current={here ? "page" : undefined}
            onClick={() => (here ? undefined : open(p.key))}
            style={tint(colours.get(p.number))}
            className={cn(
              "flex min-w-0 cursor-pointer items-center gap-3 rounded-[20px] border-0 bg-transparent px-3 py-2.5 text-left font-medium text-body text-ink hover:bg-hover",
              here && "bg-card hover:bg-card",
            )}
          >
            <Ring
              percent={percent}
              over
              stroke={14}
              // On the page's own ground, not on a tile: what is left of the ring a shade deeper, so a small share is still in a ring.
              className="w-[34px] shrink-0 [&_.picture-rest]:stroke-[color-mix(in_srgb,var(--tint)_24%,transparent)]"
            />
            <span className="line-clamp-2 min-w-0 flex-1">{p.name || p.number}</span>
            <span className={cn("tabular-nums", used !== null && used > 100 ? "text-bad" : "text-ink-3")}>
              {percent === null ? "–" : formatPercent(lang, String(percent), 0)}
              {worked ? <span className="sr-only"> {t.tiles.ofDone}</span> : null}
            </span>
          </button>
        );
      })}
    </nav>
  );
}
