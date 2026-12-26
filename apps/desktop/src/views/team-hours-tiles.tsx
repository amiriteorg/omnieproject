import type { Period } from "@omnie/finance";
import { type DesktopUi, fill } from "@omnie/localization";
import { useMemo } from "react";
import { CARDS, CountTile, LEAD } from "../components/record-tiles.tsx";
import { StateChip } from "../components/state-chip.tsx";
import { Ring, Tile, tint } from "../components/tile.tsx";
import { weekday } from "../lib/my-hours.ts";
import { projectColours } from "../lib/project-colours.ts";
import { dayHours, monthByProject, type PersonMonth } from "../lib/team-hours.ts";
import { cn } from "../lib/utils.ts";

// Timer as tiles (the owner's "Go" of 2026-12-23): what waits, in ink; the period's hours; what Omnie found; then everyone
// by name with their days drawn, each day as tall as its hours; and where the hours went, in the projects' colours. The grid
// with every day's figure is one press away. People stand by name, never by hours (compliance plan §3).

/** The most hours a day is drawn as, in quarters: a day longer than this is as tall as one of twelve hours. */
const TALLEST = 48;

export function TeamHoursTiles({
  t,
  period,
  days,
  today,
  over,
  people,
  approved,
  waiting,
  gaps,
  found,
  late,
  projects,
  names,
  hoursText,
  approve,
  toLook,
  toGrid,
  open,
}: {
  t: DesktopUi;
  period: Period;
  days: readonly string[];
  today: string;
  /** Whether the period is over, so it can be approved. */
  over: boolean;
  people: readonly PersonMonth[];
  approved: number;
  /** Those with hours in a period that is over, not approved. */
  waiting: number;
  /** The weekdays Omnie asks about: "person:date". */
  gaps: ReadonlySet<string>;
  found: number;
  /** The oldest period past its deadline, and the way to it. */
  late: { readonly name: string; readonly people: readonly string[]; readonly count: number; readonly go: () => void } | null;
  /** Every project's number, for its colour. */
  projects: readonly string[];
  names: ReadonlyMap<string, string>;
  hoursText: (quarters: number) => string;
  /** Approves those with nothing to look at, or null where there is none or it isn't this person's to do. */
  approve: { readonly count: number; readonly go: () => void } | null;
  toLook: () => void;
  toGrid: () => void;
  open: (p: PersonMonth) => void;
}) {
  const w = t.teamHours;
  const total = people.reduce((a, p) => a + p.total, 0);
  const sheets = people.filter((p) => p.sheets.length > 0).length;
  // A weekend nobody worked isn't drawn.
  const drawn = useMemo(() => days.filter((d) => weekday(d) < 5 || people.some((p) => dayHours(p, d) > 0)), [days, people]);
  const byProject = useMemo(() => monthByProject(people, period), [people, period]);
  const colours = useMemo(() => projectColours([...projects, ...byProject.map((r) => r.project)]), [projects, byProject]);
  const most = Math.max(1, ...byProject.map((r) => r.quarters));
  const share = sheets === 0 ? null : Math.round((approved / sheets) * 100);
  const waits = over && waiting > 0;
  // However many there are, they fill their row: two across on a phone, four on a wide window.
  const tiles = 1 + (late ? 1 : 0) + (waits ? 1 : 0) + (found > 0 ? 1 : 0);
  const first = tiles === 3 ? "col-span-2" : tiles === 1 ? "col-span-full" : "";
  const each = tiles === 2 ? "@min-[860px]/work:col-span-2" : "";
  return (
    <>
      <div className={cn("tiles hours-lead", LEAD)}>
        {late ? (
          <CountTile
            name={fill(w.tiles.late, { month: late.name })}
            icon="attention"
            tone="bad"
            dark
            go={late.go}
            beside={
              late.people.length <= 2 ? (
                <span aria-hidden="true" className="min-w-0 truncate pb-0.5 text-right text-body">
                  {late.people.join(", ")}
                </span>
              ) : undefined
            }
            className={cn("hours-late", first, each)}
          >
            {late.count}
            <span className="sr-only"> {fill(w.late, { month: late.name, names: late.people.join(", ") })}</span>
          </CountTile>
        ) : null}
        {waits ? (
          <CountTile
            name={approve ? w.approve : w.tiles.waiting}
            icon="check"
            tone="out"
            dark={late === null}
            go={approve ? approve.go : toGrid}
            className={cn("hours-waiting", late ? "" : first, each)}
            beside={<ApprovedRing share={share} />}
          >
            {approve ? approve.count : waiting}
            {approve ? (
              <span className="sr-only"> {approve.count === 1 ? w.approveAllOne : fill(w.approveAll, { count: approve.count })}</span>
            ) : null}
          </CountTile>
        ) : null}
        <CountTile
          name={w.total}
          icon="hours"
          go={toGrid}
          className={cn("hours-total", late || waits ? "" : first, each)}
          beside={over && waiting === 0 && sheets > 0 ? <ApprovedRing share={share} /> : undefined}
        >
          {hoursText(total)}
          {over && sheets > 0 ? (
            <span className="sr-only">
              {" "}
              {w.approved} {fill(w.approvedOf, { done: approved, count: sheets })}
            </span>
          ) : null}
        </CountTile>
        {found > 0 ? (
          <CountTile name={w.lookKey} icon="attention" tone="warn" go={toLook} className={cn("hours-look-tile", each)}>
            {found}
          </CountTile>
        ) : null}
      </div>
      <ul className={cn("tiles hours-people", CARDS)}>
        {people.map((p) => {
          const asked = drawn.filter((d) => gaps.has(`${p.person}:${d}`)).length;
          const word =
            p.sheets.length === 0
              ? w.state.none
              : p.approved
                ? w.state.approved
                : p.approvedDays > 0
                  ? p.approvedDays === 1
                    ? w.state.partlyOne
                    : fill(w.state.partly, { count: p.approvedDays })
                  : over
                    ? w.state.draft
                    : null;
          return (
            <li key={p.person} className="grid min-w-0" data-person={p.name}>
              <button
                type="button"
                onClick={() => open(p)}
                className="tile tile-press flex min-h-[132px] min-w-0 cursor-pointer flex-col rounded-[24px] border-0 bg-card p-4 text-left font-normal text-ink min-[900px]:p-5"
              >
                <span className="block w-full truncate font-medium text-body text-ink-2">{p.name}</span>
                <span className="mt-1 font-bold text-[24px] leading-tight tracking-[-0.03em] tabular-nums">
                  {p.sheets.length === 0 ? "–" : hoursText(p.total)}
                </span>
                <span aria-hidden="true" className="mt-3 flex h-[44px] w-full items-end gap-[2px]">
                  {drawn.map((d) => {
                    const q = dayHours(p, d);
                    const gap = q === 0 && gaps.has(`${p.person}:${d}`);
                    return (
                      <span
                        key={d}
                        // A week's first day stands a little apart.
                        className={cn("hours-day flex h-full min-w-0 flex-1 items-end", weekday(d) === 0 && d !== drawn[0] && "ml-[3px]")}
                      >
                        <span
                          className={cn(
                            "block w-full rounded-[3px]",
                            q > 0
                              ? "bg-ink forced-colors:bg-[CanvasText]"
                              : gap
                                ? "border border-[var(--warn)] border-dashed bg-warn-soft"
                                : d <= today
                                  ? "bg-[var(--line-strong)]"
                                  : "bg-[var(--line)]",
                          )}
                          style={{ height: q > 0 ? `${Math.max(8, Math.min(1, q / TALLEST) * 100)}%` : gap ? "62%" : "3px" }}
                        />
                      </span>
                    );
                  })}
                </span>
                {word || asked > 0 ? (
                  <span className="mt-auto flex flex-wrap items-center gap-x-1.5 pt-2.5 text-note text-ink-2">
                    {asked > 0 ? (
                      <StateChip wrap tone="warn" icon="attention">
                        <span aria-hidden="true">{asked}</span>
                        <span className="sr-only">{asked === 1 ? w.lookOne : fill(w.look, { count: asked })} </span>
                      </StateChip>
                    ) : null}
                    {word === null ? null : p.approved && p.sheets.length > 0 ? (
                      <StateChip wrap tone="good" icon="check">
                        {word}
                      </StateChip>
                    ) : (
                      word
                    )}
                  </span>
                ) : null}
              </button>
            </li>
          );
        })}
      </ul>
      {byProject.length > 0 ? (
        <Tile name={w.byProject.title} className="hours-projects tiles">
          <ul className="m-0 mt-3 grid list-none gap-3 p-0">
            {byProject.map((r) => (
              <li
                key={r.project}
                style={tint(colours.get(r.project))}
                className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-1.5 text-body"
              >
                <span className="truncate">{names.get(r.project) || r.project}</span>
                <span className="font-semibold tabular-nums">{hoursText(r.quarters)}</span>
                {/* As long as its hours beside the others', with no track: the longest isn't "full" of anything. */}
                <span
                  aria-hidden="true"
                  className="col-span-2 h-[10px] rounded-full bg-[var(--tint)] forced-colors:bg-[CanvasText]"
                  style={{ width: `${(r.quarters / most) * 100}%` }}
                />
              </li>
            ))}
          </ul>
        </Tile>
      ) : null}
    </>
  );
}

/** How many of the timesheets are approved, as a small ring in the tile's own ink. */
function ApprovedRing({ share }: { share: number | null }) {
  return (
    <span className="[--tint-soft:color-mix(in_srgb,currentColor_22%,transparent)] [--tint:currentColor]">
      <Ring percent={share} stroke={16} className="w-[40px]" />
    </span>
  );
}
