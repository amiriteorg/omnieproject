import type { CSSProperties, ReactNode } from "react";
import { type Tone, ToneDisc, WASH } from "@/components/tone.tsx";
import { Icon, type IconName } from "@/icons.tsx";
import { arc } from "@/lib/pictures.ts";
import { cn } from "@/lib/utils.ts";

// The tiles a place opens on (the owner's choice of 2026-12-23: pictures first, few words, details a tap away) and what is
// drawn on them: a ring for a share here, a gauge for the DG and bars for a budget in tile-charts.tsx, and months with a line to drag in tile-months.tsx. Each drawing is
// hidden from a screen reader; the tile says the same in words.

/** A project's colour for what is drawn on its tiles (index.css's --tint). */
export const tint = (colour: number | undefined): CSSProperties | undefined =>
  colour === undefined ? undefined : ({ "--tint": `var(--project-${colour})` } as CSSProperties);

const TILE = "tile relative flex min-w-0 flex-col rounded-[24px] bg-card p-4 text-left text-ink min-[900px]:p-5";

/** A tile: its name, small and quiet, with its icon on a disc in the tone of what it says, over what it shows. With `go`, all of it is pressed and leads to the details; one with
 * something of its own to take hold of (`live`) has a button in its corner instead. */
export function Tile({
  name,
  icon,
  tone = "plain",
  go,
  live = false,
  dark = false,
  pressed,
  said,
  className,
  children,
}: {
  name: ReactNode;
  icon?: IconName;
  tone?: Tone;
  go?: (() => void) | undefined;
  live?: boolean;
  /** The one thing to do now, on ink. */
  dark?: boolean;
  /** For a tile that chooses what is shown below it: whether it is the one chosen. */
  pressed?: boolean | undefined;
  /** What the corner's button leads to, for a screen reader. */
  said?: string;
  className?: string;
  children: ReactNode;
}) {
  const head = (
    <span
      className={cn(
        "tile-name block min-w-0 text-body",
        !icon && "truncate",
        dark ? "text-primary-foreground" : icon ? "font-medium text-ink-2" : "text-ink-3",
      )}
    >
      {icon ? (
        <span className="flex items-center gap-2 max-[360px]:gap-1.5">
          <ToneDisc tone={tone} icon={icon} dark={dark} />
          {/* A long name takes two lines beside its icon, never cut on the narrowest phone. */}
          <span className="line-clamp-2 min-w-0 max-[420px]:line-clamp-3 whitespace-normal leading-[1.2] whole-name hyphens-none break-words">
            {name}
          </span>
        </span>
      ) : (
        name
      )}
    </span>
  );
  if (go && !live)
    return (
      <button
        type="button"
        aria-pressed={pressed}
        onClick={go}
        className={cn(
          TILE,
          "tile-press cursor-pointer border-0 font-normal",
          !dark && WASH[tone],
          dark && "bg-primary text-primary-foreground",
          className,
        )}
      >
        {head}
        {children}
      </button>
    );
  return (
    <section className={cn(TILE, !dark && WASH[tone], dark && "bg-primary text-primary-foreground", className)}>
      {go ? (
        <div className="flex items-start justify-between gap-2">
          {head}
          <button
            type="button"
            aria-label={said}
            title={said}
            onClick={go}
            className="tile-more -mt-3 -mr-3 grid size-[44px] shrink-0 cursor-pointer place-items-center rounded-full border-0 bg-transparent text-ink-3 hover:bg-hover hover:text-ink"
          >
            <Icon name="forward" size={16} />
          </button>
        </div>
      ) : (
        head
      )}
      {children}
    </section>
  );
}

/** The most pieces a ring is cut into, and the gap between two, in percent of it. */
const PIECES = 24;
const GAP = 1.6;
/** The first `done` of `all` pieces drawn, and the rest of the way round not. */
const dashes = (done: number, all: number): string => {
  const piece = 100 / all - GAP;
  return done === all
    ? `${piece} ${GAP}`
    : `${Array.from({ length: done }, () => `${piece} ${GAP}`).join(" ")} 0 ${100 - (100 / all) * done}`;
};

/** A share as a ring: the used part in the tile's colour; past the whole, the whole ring, and what is past it in red. */
export function Ring({
  percent,
  over = false,
  stroke = 11,
  of,
  pieces,
  className,
  children,
}: {
  percent: number | null;
  /** More than the whole is a fault (a budget overspent), drawn in red. */
  over?: boolean;
  stroke?: number;
  /** What it is a share of, in one small word under the figure: the same ring says spent, done and invoiced on three places. */
  of?: string | undefined;
  /** What it counts, where that is few enough to be seen one by one: a piece for each, those done first. */
  pieces?: { readonly done: number; readonly all: number } | undefined;
  className?: string;
  children?: ReactNode;
}) {
  const cut = pieces && pieces.all > 1 && pieces.all <= PIECES ? pieces : null;
  const used = Math.min(100, percent ?? 0);
  const past = over && percent !== null && percent > 100 ? Math.min(100, percent - 100) : 0;
  const circle = { cx: 50, cy: 50, r: 50 - stroke / 2, fill: "none", strokeWidth: stroke, pathLength: 100 };
  const drawn = (share: number) => {
    const a = arc(share, stroke);
    return {
      strokeLinecap: a.round ? ("round" as const) : ("butt" as const),
      strokeDasharray: `${a.length} 100`,
      strokeDashoffset: -a.start,
    };
  };
  return (
    <span className={cn("share relative grid aspect-square place-items-center", className)}>
      <svg viewBox="0 0 100 100" aria-hidden="true" className="absolute inset-0 size-full -rotate-90">
        <circle
          {...circle}
          {...(cut ? { strokeDasharray: dashes(cut.all, cut.all), strokeDashoffset: -GAP / 2 } : {})}
          className="picture-rest stroke-[var(--tint-soft)]"
        />
        {cut && cut.done > 0 ? (
          <circle
            {...circle}
            strokeDasharray={dashes(cut.done, cut.all)}
            strokeDashoffset={-GAP / 2}
            className="ring-pieces stroke-[var(--tint)] forced-colors:stroke-[CanvasText]"
          />
        ) : null}
        {!cut && used > 0 ? (
          <circle {...circle} {...drawn(used)} className="tile-draw stroke-[var(--tint)] forced-colors:stroke-[CanvasText]" />
        ) : null}
        {/* Cut straight whatever its size: a round end drew 104 % as a dot, smaller than the wedge of 103 %. */}
        {past > 0 ? (
          <circle {...circle} strokeDasharray={`${past} 100`} className="stroke-[var(--bad)] forced-colors:stroke-[Highlight]" />
        ) : null}
      </svg>
      {of ? (
        <span className="grid justify-items-center gap-0.5 leading-none">
          {children}
          <span aria-hidden="true" className="ring-of text-[11px] text-ink-2 leading-none">
            {of}
          </span>
        </span>
      ) : (
        children
      )}
    </span>
  );
}
