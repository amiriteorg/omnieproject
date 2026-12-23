import { parseDecimal } from "@omnie/finance";
import { type DesktopUi, fill, formatDate, formatPercent, formatPoints, type Lang } from "@omnie/localization";
import { type ReactNode, useMemo } from "react";
import { Gauge, Months, Ring, Tile, TwoBars, tint } from "../components/tile.tsx";
import { dgTone } from "../components/tone.tsx";
import { Button } from "../components/ui/button.tsx";
import { Icon } from "../icons.tsx";
import { currentMonth, headlineAmount } from "../lib/finances.ts";
import type { ProjectRow } from "../lib/ipc.ts";
import { type Fall, fall, initials, margin, monthPoints, percentOf, worstLine } from "../lib/pictures.ts";
import { projectColours } from "../lib/project-colours.ts";
import { PARTS, type Part } from "../lib/project-parts.ts";
import { SOON } from "../lib/today.ts";
import { cn } from "../lib/utils.ts";
import { groupName } from "./finances.tsx";
import type { NextRate } from "./project-payment-plan.tsx";
import type { StadeWord } from "./project-stade.tsx";
import { OpenSheets } from "./sheet-viewer.tsx";

// A project as pictures (the owner's choice of 2026-12-23): where it ends, what went over, what is invoiced, its months with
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
  fixes,
  today,
  go,
  toPlan,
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
  /** How many things there are to put right in its Budgetark. */
  fixes: number;
  /** "2026-12-15". */
  today: string;
  go: (part: Part) => void;
  /** To the plan the next instalment is in. */
  toPlan: ((id: string) => void) | null;
}) {
  const w = t.tiles;
  const m = useMemo(() => margin(row), [row]);
  const worst = useMemo(() => worstLine(row), [row]);
  const falls = useMemo(() => fall(row), [row]);
  const months = useMemo(() => monthPoints(row.plan?.finances, currentMonth(new Date(`${today}T12:00:00Z`))), [row, today]);
  const used = percentOf(row.costToDate, row.costBudget);
  const invoiced = percentOf(row.invoiced, row.revenue);
  const short = (amount: string) => headlineAmount(lang, parseDecimal(amount), parseDecimal(amount));
  const days = rate?.due ? Math.round((Date.parse(rate.due) - Date.parse(today)) / DAY) : null;
  const now = days !== null && days <= SOON;
  const behind = stade !== null && typeof stade === "object" && stade.state !== "even" ? stade : null;
  // The last tile takes the room left in its row, two across on a phone and four on a wide window, so no hole is left.
  const small = [rate && toPlan, true, true, fixes > 0, crew && crew.length > 0, behind, row.plan].filter(Boolean).length;
  const wide = 2 + small + (months.length > 1 ? 4 : 0) + (falls ? 4 : 0);
  const last = cn(
    small % 2 === 1 && "col-span-2",
    ["@min-[860px]/work:col-span-1", "@min-[860px]/work:col-span-4", "@min-[860px]/work:col-span-3", "@min-[860px]/work:col-span-2"][
      wide % 4
    ],
  );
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
            now={m.now === null ? null : Number(m.now)}
            sold={m.sold === null ? null : Number(m.sold)}
            top={m.top}
            className="w-[46%] max-w-[230px] shrink-0"
          />
        </span>
      </Tile>

      {rate && toPlan ? (
        <Tile
          name={w.parts.money}
          icon="paymentPlan"
          tone={days !== null && days < 0 ? "bad" : now ? "warn" : "out"}
          go={() => toPlan(rate.id)}
          dark={now}
          className="tile-rate"
        >
          <span className="mt-auto grid gap-0.5">
            <span className="font-semibold text-[19px] leading-tight tracking-[-0.02em]">
              {fill(now ? w.send : w.rate, { number: rate.number })}
            </span>
            <span className={cn("text-body tabular-nums", now ? "opacity-80" : "text-ink-3")}>
              {short(rate.amount)}
              {rate.due ? ` · ${formatDate(lang, rate.due).replace(/\s?\d{4}$/, "")}` : null}
            </span>
          </span>
        </Tile>
      ) : null}

      <Tile name={t.columns.invoiced} icon="quote" go={() => go("money")} className="tile-invoiced">
        <span className="grid flex-1 place-items-center pt-1">
          <Ring percent={invoiced} className="w-[104px] @min-[860px]/work:w-[118px]">
            <span className="font-bold text-[21px] tracking-[-0.03em] tabular-nums">
              {invoiced === null ? "–" : formatPercent(lang, String(invoiced), 0)}
            </span>
          </Ring>
        </span>
      </Tile>

      {worst ? (
        <Tile name={worst.name} icon="attention" tone="bad" go={() => go("costs")} className="tile-worst">
          <span className="my-2.5 block min-h-[56px] flex-1">
            <TwoBars budget={worst.budget} spent={worst.spent} />
          </span>
          <span className="font-bold text-[19px] text-bad tracking-[-0.02em] tabular-nums">
            +{short(worst.over)}
            <span className="sr-only"> {t.status["over-budget"]}</span>
          </span>
        </Tile>
      ) : (
        <Tile name={w.budget} icon="budget" tone={(used ?? 0) > 100 ? "bad" : "good"} go={() => go("costs")} className="tile-worst">
          <span className="grid flex-1 place-items-center pt-1">
            <Ring percent={used} over className="w-[104px] @min-[860px]/work:w-[118px]">
              <span className={cn("font-bold text-[21px] tracking-[-0.03em] tabular-nums", (used ?? 0) > 100 && "text-bad")}>
                {used === null ? "–" : formatPercent(lang, String(used), 0)}
              </span>
            </Ring>
          </span>
        </Tile>
      )}

      {fixes > 0 ? (
        <Tile name={t.app.toFix} icon="attention" tone="warn" go={() => go("sources")} className="tile-fix">
          <span className="mt-auto font-semibold text-[19px] leading-tight tracking-[-0.02em]">{fill(w.fix, { count: fixes })}</span>
        </Tile>
      ) : null}

      {crew && crew.length > 0 ? (
        <Tile name={w.parts.crew} icon="crew" go={() => go("crew")} className="tile-crew">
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
        </Tile>
      ) : null}

      {months.length > 1 ? (
        <Tile
          name={w.parts.months}
          icon="chartLine"
          live
          go={() => go("months")}
          said={fill(w.more, { name: w.parts.months })}
          className="tile-months col-span-2 @min-[860px]/work:row-span-2"
        >
          <Months t={t} lang={lang} points={months} />
        </Tile>
      ) : null}

      {falls ? (
        <Tile name="DB" go={() => go("ending")} className="tile-fall col-span-2 @max-[860px]/work:hidden @min-[860px]/work:row-span-2">
          <Waterfall t={t} lang={lang} row={row} fall={falls} />
        </Tile>
      ) : null}

      {behind ? (
        <Tile
          name={t.app.stade}
          icon="stade"
          tone={behind.state === "under" ? "warn" : "out"}
          go={() => go("stade")}
          className="tile-stade"
        >
          <span className="mt-auto grid gap-0.5">
            <span className="font-bold text-[24px] leading-tight tracking-[-0.03em] tabular-nums">{short(behind.amount)}</span>
            <span className={cn("text-body", behind.state === "under" ? "text-warn" : "text-ink-3")}>
              {behind.state === "under" ? w.behind : w.ahead}
            </span>
          </span>
        </Tile>
      ) : null}

      {row.plan ? (
        <Tile name={t.project.budgetark} icon="sheet" className={cn("tile-sheet", last)}>
          <span className="mt-auto">
            <OpenSheets t={t} lang={lang} file={row.plan.file} label="Excel" className="h-[44px] rounded-full border-0 px-4" />
          </span>
        </Tile>
      ) : null}
    </div>
  );
}

/** From the DB sold at to the one it ends at: two solid totals, and what moved it between them, down in red. */
function Waterfall({ t, lang, row, fall: f }: { t: DesktopUi; lang: Lang; row: ProjectRow; fall: Fall }) {
  const [start, end] = [Number(f.start), Number(f.end)];
  const levels = [0, start, end, ...f.steps.map((s) => s.to)];
  const [low, high] = [Math.min(...levels), Math.max(...levels)];
  const span = high - low || 1;
  const largest = parseDecimal(String(Math.round(Math.max(Math.abs(low), Math.abs(high)))));
  const said = (amount: string) => headlineAmount(lang, parseDecimal(amount), largest);
  const named = (i: number): string => {
    const step = f.steps[i]?.step;
    if (!step) return t.tiles.rest;
    if (step.kind !== "type") return t.tiles.moves[step.kind];
    const group = row.plan?.finances.groups[step.group];
    return group ? groupName(t, group) : "";
  };
  const bar = (key: string, from: number, to: number, tone: string, value: string, name: string) => (
    <span key={key} className="flex min-w-0 flex-1 flex-col">
      <span aria-hidden="true" className="relative min-h-[120px] flex-1">
        <span
          className={cn("absolute inset-x-0 min-h-[4px] rounded-[8px]", tone)}
          style={{ bottom: `${((Math.min(from, to) - low) / span) * 100}%`, height: `${(Math.abs(to - from) / span) * 100}%` }}
        />
      </span>
      <span className="mt-2 font-semibold text-body tabular-nums">{value}</span>
      <span className="truncate text-note text-ink-3" title={name}>
        {name}
      </span>
    </span>
  );
  return (
    <span className="mt-3 flex flex-1 gap-2.5">
      {bar("start", 0, start, "bg-[var(--fill)] forced-colors:bg-[CanvasText]", said(f.start), t.tiles.sold)}
      {f.steps.map((s, i) =>
        bar(
          named(i) || String(i),
          s.from,
          s.to,
          s.to < s.from ? "bg-bad forced-colors:bg-[Highlight]" : "bg-gain forced-colors:bg-[GrayText]",
          `${s.to < s.from ? "" : "+"}${said(s.amount)}`,
          named(i),
        ),
      )}
      {bar("end", 0, end, "bg-[var(--fill)] forced-colors:bg-[CanvasText]", said(f.end), t.tiles.expected)}
    </span>
  );
}

/** The project's parts, and all of them on one page ("Alt"): under its tiles, and over each part. */
export function PartsBar({
  t,
  part,
  go,
  all,
  className,
}: {
  t: DesktopUi;
  part: Part | null;
  go: (part: Part) => void;
  all: () => void;
  className?: string;
}) {
  const chip = (key: string, name: string, here: boolean, press: () => void): ReactNode => (
    <Button
      key={key}
      type="button"
      variant="ghost"
      aria-current={here ? "page" : undefined}
      onClick={press}
      className="h-[40px] bg-card px-4 font-medium text-ink-2 hover:bg-card hover:text-ink aria-[current=page]:bg-primary aria-[current=page]:text-primary-foreground dark:hover:bg-card"
    >
      {name}
    </Button>
  );
  return (
    <nav
      aria-label={t.project.sections}
      // The part shown is in sight, however narrow the window.
      ref={(nav) => {
        const here = nav?.querySelector<HTMLElement>("[aria-current]");
        if (nav && here) nav.scrollLeft = here.offsetLeft - (nav.clientWidth - here.offsetWidth) / 2;
      }}
      className={cn(
        "parts relative -mx-[14px] flex gap-1.5 overflow-x-auto px-[14px] py-1 [scrollbar-width:none] min-[900px]:mx-0 min-[900px]:px-0",
        className,
      )}
    >
      {PARTS.map((p) => chip(p, t.tiles.parts[p], p === part, () => go(p)))}
      {chip("all", t.tiles.everything, false, all)}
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
}: {
  t: DesktopUi;
  lang: Lang;
  projects: readonly ProjectRow[];
  current: string;
  open: (key: string) => void;
}) {
  const colours = projectColours(projects.map((p) => p.number));
  return (
    <nav aria-label={t.app.projects} className="tiles beside grid content-start gap-1">
      {projects.map((p) => {
        const used = percentOf(p.costToDate, p.costBudget);
        const here = p.key === current;
        return (
          <button
            key={p.key}
            type="button"
            aria-current={here ? "page" : undefined}
            onClick={() => (here ? undefined : open(p.key))}
            style={tint(colours.get(p.number))}
            className={cn(
              "flex min-w-0 cursor-pointer items-center gap-3 rounded-[18px] border-0 bg-transparent px-3 py-2.5 text-left font-medium text-body text-ink hover:bg-hover",
              here && "bg-card hover:bg-card",
            )}
          >
            <Ring percent={used} over stroke={14} className="w-[34px] shrink-0" />
            <span className="line-clamp-2 min-w-0 flex-1">{p.name || p.number}</span>
            <span className={cn("tabular-nums", used !== null && used > 100 ? "text-bad" : "text-ink-3")}>
              {used === null ? "–" : formatPercent(lang, String(used), 0)}
            </span>
          </button>
        );
      })}
    </nav>
  );
}
