import { parseDecimal } from "@omnie/finance";
import { type FirstUi, fill, formatPercent, type Lang } from "@omnie/localization";
import { useEffect, useMemo, useState } from "react";
import { Ring, Tile, tint } from "../components/tile.tsx";
import { Months } from "../components/tile-months.tsx";
import { type Tone, ToneDisc, WASH } from "../components/tone.tsx";
import { Button } from "../components/ui/button.tsx";
import { STATUS_ICON, STATUS_TONE } from "../components.tsx";
import { Icon, type IconName } from "../icons.tsx";
import { currentMonth, headlineAmount } from "../lib/finances.ts";
import type { ProjectRow } from "../lib/ipc.ts";
import { localToday } from "../lib/phases.ts";
import { monthPoints, percentOf } from "../lib/pictures.ts";
import { portfolioMonths, withoutMonths } from "../lib/portfolio-months.ts";
import { projectColours } from "../lib/project-colours.ts";
import type { Filter } from "../lib/projects-says.ts";
import { cn } from "../lib/utils.ts";
import type { WorkDone } from "../lib/work-done.ts";

// Projekter as tiles (the owner's choice of 2026-12-23): a ring for each project in its own colour, how much of its budget is
// used, red past it; what needs a look over them, each a press that narrows to it; and every project's months together, with
// a line to drag. The list, with every figure, is one press away (lib/look.ts).

/** What of a project's status is said on its tile: one on track says nothing. */
const ASKS: Partial<Record<ProjectRow["status"], Tone>> = { "over-budget": "bad", "needs-attention": "warn" };
const CHIP: Partial<Record<Filter, Tone>> = { "over-budget": "bad", "needs-attention": "warn", "on-track": "good" };

export interface Chip {
  readonly key: Filter;
  readonly label: string;
  readonly icon?: IconName | undefined;
  readonly tone?: string | undefined;
}

const amountShort = (lang: Lang, amount: string): string => headlineAmount(lang, parseDecimal(amount), parseDecimal(amount));

export function ProjectsTiles({
  t,
  lang,
  projects,
  shown,
  chips,
  counts,
  filter,
  choose,
  open,
  orgId,
}: {
  t: FirstUi;
  lang: Lang;
  /** Every project, for its colour and the months; `shown`, those the filter and the search leave. */
  projects: readonly ProjectRow[];
  shown: readonly ProjectRow[];
  chips: readonly Chip[];
  counts: Readonly<Record<Filter, number>>;
  filter: Filter;
  choose: (filter: Filter) => void;
  open: (key: string) => void;
  /** Whose records the work done is read from. */
  orgId: string | null;
}) {
  // Asked for once the rings stand; without it they say what they did.
  const [done, setDone] = useState<ReadonlyMap<string, WorkDone>>();
  useEffect(() => {
    let live = true;
    import("../lib/work-done.ts")
      .then((m) => m.workDone(orgId, projects, localToday()))
      .then((read) => live && setDone(read))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [orgId, projects]);
  const colours = useMemo(() => projectColours(projects.map((p) => p.number)), [projects]);
  const [months, without] = useMemo(() => {
    const all = portfolioMonths(projects);
    return [monthPoints(all.finances, currentMonth(new Date())), withoutMonths(all)];
  }, [projects]);
  return (
    <div className="tiles projects-tiles">
      <fieldset
        aria-label={t.filter.label}
        className="chips relative -mx-[14px] my-0 min-w-0 mb-3 flex gap-1.5 overflow-x-auto border-0 px-[14px] py-1 [scrollbar-width:none] min-[900px]:mx-0 min-[900px]:px-0"
      >
        {chips
          .filter((c) => c.key !== "all" && counts[c.key] > 0)
          .map((c) => {
            const on = filter === c.key;
            const over = c.key === "over-budget";
            const label = fill(t.tiles.chip, { count: counts[c.key], label: c.label.toLocaleLowerCase(lang) });
            return (
              <Button
                key={c.key}
                type="button"
                variant="ghost"
                aria-pressed={on}
                aria-label={label}
                title={c.label}
                // Pressed again, every project is back.
                onClick={() => choose(on ? "all" : c.key)}
                className={cn(
                  "h-[44px] gap-2 rounded-full bg-card pr-4 pl-2 font-semibold text-ink hover:bg-card dark:hover:bg-card",
                  over && "bg-[var(--bad-wash)] hover:bg-[var(--bad-wash)] dark:hover:bg-[var(--bad-wash)]",
                  on && "outline-2 outline-ink -outline-offset-2 outline-solid",
                )}
              >
                {c.icon ? <ToneDisc tone={CHIP[c.key] ?? "plain"} icon={c.icon} /> : null}
                {/* The one that costs money in words; the rest as their icon and how many. On a wide window all in words. */}
                <span className="tabular-nums">{over ? label : counts[c.key]}</span>
                {over ? null : <span className="font-medium text-ink-2 max-[900px]:sr-only">{c.label}</span>}
              </Button>
            );
          })}
      </fieldset>
      <ul className="m-0 grid list-none grid-cols-2 gap-2.5 p-0 @min-[560px]/work:grid-cols-3 @min-[860px]/work:grid-cols-4 @min-[860px]/work:gap-4 @min-[1240px]/work:grid-cols-5">
        {shown.map((p) => {
          const used = percentOf(p.costToDate, p.costBudget);
          const over = used !== null && used > 100;
          // Where nobody knows what is spent, the ring is how far the work is; not known either, what it is sold for.
          const worked = used === null ? done?.get(p.number) : undefined;
          const sold = used === null && !worked && p.revenue.state === "known" ? amountShort(lang, p.revenue.amount) : null;
          const of = used !== null ? t.tiles.ofSpent : worked ? t.tiles.ofDone : sold !== null ? t.tiles.ofSold : undefined;
          const asks = ASKS[p.status];
          return (
            <li key={p.key} className="grid min-w-0" style={tint(colours.get(p.number))}>
              <button
                type="button"
                onClick={() => open(p.key)}
                className={cn(
                  "tile tile-press relative flex min-w-0 cursor-pointer flex-col items-center gap-3 rounded-[20px] border-0 bg-card px-3 pt-4 pb-3.5 text-center font-normal text-ink",
                  over && WASH.bad,
                )}
              >
                {asks ? (
                  <ToneDisc
                    tone={asks}
                    icon={STATUS_ICON[p.status]}
                    className="absolute top-2.5 right-2.5 max-[360px]:top-1.5 max-[360px]:right-1.5 max-[360px]:size-[24px]"
                  />
                ) : null}
                <Ring
                  percent={worked ? Number(worked.percent) : used}
                  over
                  of={of}
                  className="w-[108px] shrink-0 max-[360px]:w-[92px] @min-[860px]/work:w-[128px]"
                >
                  <span
                    className={cn(
                      "font-bold tracking-[-0.035em] tabular-nums",
                      sold === null ? "text-[22px]" : "text-[17px]",
                      over && "text-bad",
                    )}
                  >
                    {worked || sold !== null ? (
                      <>
                        {worked ? formatPercent(lang, worked.percent, 0) : sold}
                        <span className="sr-only"> {of}, </span>
                      </>
                    ) : used === null ? (
                      <Icon name={STATUS_ICON[p.status]} size={24} className={STATUS_TONE[p.status]} />
                    ) : (
                      <>
                        {formatPercent(lang, String(used), 0)}
                        <span className="sr-only"> {t.tiles.ofSpent}, </span>
                      </>
                    )}
                  </span>
                  <DoneMark done={used === null ? undefined : done?.get(p.number)} />
                </Ring>
                <span className="line-clamp-2 shrink-0 font-semibold text-body whole-name hyphens-none break-words max-[420px]:line-clamp-3 leading-[1.3] [text-wrap:balance]">
                  {p.name || p.number}
                </span>
                <DoneSays t={t} lang={lang} done={used === null ? undefined : done?.get(p.number)} />
                {/* What is spent the ring has said. */}
                <span className="sr-only">, {t.status[p.status]}</span>
              </button>
            </li>
          );
        })}
      </ul>
      {months.length > 1 ? (
        <Tile
          name={t.tiles.everyProject}
          className="tile-months every mt-2.5 min-h-[260px] @min-[860px]/work:mt-4 @min-[860px]/work:min-h-[340px]"
        >
          <Months t={t} lang={lang} points={months} tall without={without} />
        </Tile>
      ) : null}
    </div>
  );
}

/** The work done, as a mark across the ring: past it, the project spends faster than it builds. */
function DoneMark({ done }: { done: WorkDone | undefined }) {
  return done ? (
    <svg viewBox="0 0 100 100" aria-hidden="true" className="ring-done absolute inset-0 size-full">
      <rect x="48.8" y="-1" width="2.4" height="14" transform={`rotate(${Number(done.percent) * 3.6} 50 50)`} />
    </svg>
  ) : null;
}

/** What the mark says, under the name with the same mark beside it: in the ring it read as the ring's own figure ("103 % brugt
 * udført"). */
function DoneSays({ t, lang, done }: { t: FirstUi; lang: Lang; done: WorkDone | undefined }) {
  return done ? (
    <span
      className={cn(
        "ring-done-says -mt-2 inline-flex items-center gap-1.5 text-note tabular-nums",
        done.behind ? "font-semibold text-warn" : "text-ink-2",
      )}
    >
      <span aria-hidden="true" className="h-[11px] w-[2.5px] flex-none bg-ink" />
      <span>
        <span className="sr-only">, </span>
        {formatPercent(lang, done.percent, 0)} {t.tiles.ofDone}
      </span>
    </span>
  ) : null;
}
