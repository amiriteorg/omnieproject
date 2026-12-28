import { type CSSProperties, type ReactNode, useEffect, useRef, useState } from "react";
import { ChartKey } from "@/components/panel.tsx";
import { bringTo } from "@/components/section-bar.tsx";
import { Ring, Tile, tint } from "@/components/tile.tsx";
import { type Tone, WASH } from "@/components/tone.tsx";
import { Icon, type IconName } from "@/icons.tsx";
import { useRecordHistory } from "@/lib/record-history.ts";
import { cn } from "@/lib/utils.ts";

// The tiles the places of records open on (the owner's "Go" of 2026-12-23, for the pages after Projekter and I dag): one or
// two large figures, a ring for each project in its own colour, and the way to every figure, one press away. They draw with
// components/tile.tsx, as the first screen's do.

/** The large figures at the top: two across on a phone, four on a wide window. */
export const LEAD = "grid grid-cols-2 gap-2.5 @min-[860px]/work:grid-cols-4 @min-[860px]/work:gap-4";
/** A ring for each project or record. Four of them are always one row or two whole ones, so none stands alone under three (the
 * audit of 2026-12-24). */
export const ringsOf = (count: number) =>
  cn(
    "m-0 grid list-none grid-cols-2 gap-2.5 p-0 @min-[860px]/work:gap-4",
    count === 4
      ? "@min-[700px]/work:grid-cols-4"
      : "@min-[560px]/work:grid-cols-3 @min-[860px]/work:grid-cols-4 @min-[1240px]/work:grid-cols-5",
  );

export interface PartOf {
  readonly colour: number | undefined;
  /** A colour of its own, for what belongs to no project: a quote, in the colour of its stage. */
  readonly look?: string | undefined;
  readonly size: number;
  /** Whose it is: said where it is the only one, since a full bar would read as something finished. */
  readonly name?: string | undefined;
}

/** More than the bar has room for are its largest, where they stand, and the rest in one, in grey. */
const MOST_PARTS = 16;
function fewer(parts: readonly PartOf[]): readonly PartOf[] {
  if (parts.length <= MOST_PARTS) return parts;
  const largest = new Set([...parts].sort((a, b) => b.size - a.size).slice(0, MOST_PARTS - 1));
  const rest = parts.reduce((sum, p) => (largest.has(p) ? sum : sum + p.size), 0);
  return [...parts.filter((p) => largest.has(p)), { colour: undefined, size: rest }];
}

/** Whose an amount is: a bar with a part for each project, or the one it is by its mark and name. Its height is the same with many, one
 * or none left, so nothing under it moves. */
function Parts({ parts: all }: { parts: readonly PartOf[] }) {
  const parts = fewer(all);
  const [only, more] = parts;
  // With no project it is grey, on paper and on ink.
  const look = (p: PartOf) =>
    ({
      "--tint": "color-mix(in srgb, currentColor 40%, transparent)",
      ...tint(p.colour),
      ...(p.look ? { "--tint": p.look } : {}),
    }) as CSSProperties;
  return (
    <span className="mt-2 flex h-[18px] items-end">
      {only?.name && !more ? (
        <span className="tile-whose flex min-w-0 items-center gap-1.5 text-note leading-[18px]" style={look(only)}>
          <span aria-hidden="true" className="size-[10px] shrink-0 rounded-full bg-[var(--tint)] forced-colors:border" />
          <span className="truncate opacity-80">{only.name}</span>
        </span>
      ) : (
        <span
          aria-hidden="true"
          className="tile-parts flex h-[12px] w-full gap-[3px] rounded-[4px] empty:bg-[color-mix(in_srgb,currentColor_10%,transparent)]"
        >
          {parts.map((p, i) => (
            <span
              // biome-ignore lint/suspicious/noArrayIndexKey: a row of parts, each only its colour and its size.
              key={i}
              style={{ ...look(p), flex: `${p.size} 1 0` }}
              className="min-w-[5px] rounded-[4px] bg-[var(--tint)] forced-colors:border forced-colors:border-[CanvasText]"
            />
          ))}
        </span>
      )}
    </span>
  );
}

/** One large figure under its name and icon, in the tone of what it asks for, with a mark in the colour of each project it is about. */
export function CountTile({
  name,
  icon,
  tone = "plain",
  dark = false,
  pressed,
  go,
  marks = [],
  parts,
  beside,
  counted = false,
  className,
  children,
}: {
  name: ReactNode;
  icon: IconName;
  tone?: Tone;
  /** The one thing to do now, on ink. */
  dark?: boolean;
  /** For one that chooses what is shown below it. */
  pressed?: boolean | undefined;
  go?: (() => void) | undefined;
  /** The colours of the projects it is about (lib/project-colours.ts): one mark for each project. */
  marks?: readonly (number | undefined)[];
  /** How much of the amount is each project's, empty where there is none left (lib/pictures.ts's perProject), as one bar in their colours in the marks' place. */
  parts?: readonly PartOf[] | undefined;
  /** A small drawing at the right, in the marks' place. */
  beside?: ReactNode;
  /** `beside` is a count: the amount leaves room for it with two tiles on a phone's row. */
  counted?: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <Tile
      name={name}
      icon={icon}
      tone={tone}
      dark={dark}
      pressed={pressed}
      go={go}
      className={cn("min-h-[116px]", pressed && !dark && "outline-2 outline-ink -outline-offset-2 outline-solid", className)}
    >
      <span className="mt-auto flex items-end justify-between gap-3 pt-2.5">
        <span
          className={cn(
            "font-bold leading-none tracking-[-0.04em] tabular-nums",
            counted ? "whitespace-nowrap text-[clamp(22px,6.8cqw,40px)]" : "text-[clamp(26px,9cqw,40px)]",
          )}
        >
          {children}
        </span>
        {beside ?? (
          <span aria-hidden="true" className="flex flex-wrap justify-end gap-1 pb-0.5">
            {[...new Set(marks)].slice(0, 8).map((colour, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: a row of marks, each only its colour.
              <span key={i} style={tint(colour)} className="size-[10px] rounded-full border border-[var(--surface)] bg-[var(--tint)]" />
            ))}
          </span>
        )}
      </span>
      {parts ? <Parts parts={parts} /> : null}
    </Tile>
  );
}

/** A project, or a record of one, as a ring: a share of a whole in its colour, its name, and one quiet line under it. All of
 * it is one press. */
export function RingTile({
  name,
  colour,
  percent,
  over = false,
  tone = "plain",
  centre,
  of,
  said,
  line,
  go,
}: {
  name: string;
  colour: number | undefined;
  percent: number | null;
  over?: boolean;
  /** Past its day or its budget, all of the tile is highlighted. */
  tone?: Tone;
  /** In the ring: the share, or an icon where there is none. */
  centre: ReactNode;
  /** What it is a share of, in one small word under the figure. */
  of?: string | undefined;
  /** The ring in words, for a screen reader. */
  said?: string | undefined;
  /** The one figure or word under its name. */
  line?: ReactNode;
  go: () => void;
}) {
  return (
    <li className="grid min-w-0" style={tint(colour)}>
      <button
        type="button"
        onClick={go}
        className={cn(
          "tile tile-press flex min-w-0 cursor-pointer flex-col items-center gap-3 rounded-[20px] border-0 bg-card px-3 pt-4 pb-3.5 text-center font-normal text-ink",
          tone === "bad" && WASH.bad,
        )}
      >
        <Ring
          percent={percent}
          over={over}
          of={percent === null ? undefined : of}
          className="w-[108px] shrink-0 @min-[860px]/work:w-[128px]"
        >
          <span className={cn("font-bold text-[22px] tracking-[-0.035em] tabular-nums", over && (percent ?? 0) > 100 && "text-bad")}>
            {centre}
          </span>
        </Ring>
        <span className="grid min-w-0 max-w-full gap-1">
          <span className="line-clamp-2 min-w-0 whole-name hyphens-none break-words max-[420px]:line-clamp-3 font-semibold text-body leading-[1.3] [text-wrap:balance]">
            {name}
          </span>
          {said ? <span className="sr-only">, {said}, </span> : null}
          {line ? <span className="flex flex-wrap items-center justify-center gap-1 text-note text-ink-2 tabular-nums">{line}</span> : null}
        </span>
      </button>
    </li>
  );
}

/** Everything on the page as one bar, a part for each state it can be in: how large each is beside the others, before a figure
 * is read. Drawn only: the tiles over it say the amounts, and `keys` what the parts are where the tiles don't. */
export function SplitBar({
  parts,
  keys,
}: {
  parts: readonly { readonly key: string; readonly size: number; readonly look: string; readonly name: string }[];
  keys?: boolean;
}) {
  const drawn = parts.filter((p) => p.size > 0);
  if (drawn.length < 2) return null;
  return (
    <div aria-hidden="true" className="split tile rounded-[20px] bg-card p-4 min-[900px]:p-5">
      <div className="split-bar flex h-[28px] gap-[3px]">
        {drawn.map((p) => (
          <span
            key={p.key}
            data-part={p.key}
            title={p.name}
            className={cn("block h-full min-w-[4px] rounded-[8px] forced-colors:border forced-colors:border-[CanvasText]", p.look)}
            style={{ flex: `${p.size} 1 0` }}
          />
        ))}
      </div>
      {keys ? <ChartKey className="mt-3" keys={drawn.map((p) => [cn("size-[10px] rounded-[4px]", p.look), p.name] as const)} /> : null}
    </div>
  );
}

/** The cards of what is no share of anything: a person. */
export const CARDS =
  "m-0 grid list-none grid-cols-2 gap-2.5 p-0 @min-[560px]/work:grid-cols-3 @min-[860px]/work:grid-cols-4 @min-[860px]/work:gap-4 @min-[1240px]/work:grid-cols-5";

/** How many of them are shown before the rest are asked for. */
const CHIPS = 6;

/** What has none yet: one low button for each, which makes it. */
export function AddChips({
  chips,
}: {
  chips: readonly { readonly key: string; readonly name: string; readonly said: string; readonly make: () => void }[];
}) {
  const [all, setAll] = useState(false);
  if (chips.length === 0) return null;
  // Many are a wall of buttons: the first of them, and how many more.
  const shown = all || chips.length <= CHIPS + 1 ? chips : chips.slice(0, CHIPS);
  return (
    <ul className="add-chips m-0 flex list-none flex-wrap gap-2 p-0">
      {shown.map((c) => (
        <li key={c.key} className="min-w-0">
          <button
            type="button"
            aria-label={c.said}
            title={c.said}
            onClick={c.make}
            className="flex h-[44px] max-w-full cursor-pointer items-center gap-2 rounded-full border border-[var(--line-strong)] border-dashed bg-transparent px-4 font-medium text-body text-ink-2 hover:bg-card hover:text-ink"
          >
            <Icon name="plus" size={16} />
            <span className="line-clamp-2 text-left leading-[1.2]">{c.name}</span>
          </button>
        </li>
      ))}
      {shown.length < chips.length ? (
        <li>
          <button
            type="button"
            onClick={() => setAll(true)}
            className="add-chips-more h-[44px] cursor-pointer rounded-full border-0 bg-transparent px-4 font-medium text-body text-ink-2 tabular-nums hover:bg-card hover:text-ink"
          >
            +{chips.length - shown.length}
          </button>
        </li>
      ) : null}
    </ul>
  );
}

/** How long a section led to is kept at the top while the charts above it come, in ms. */
const SETTLES = 2500;

/** Keeps a section where it was brought while what stands above it is still being drawn (the audit of 2026-12-23: Nøgletal's
 * At se på landed on the chart before it), until the person moves the page themselves. */
function stayAt(id: string): () => void {
  const again = () => document.getElementById(id)?.scrollIntoView({ block: "start" });
  const watch = new ResizeObserver(again);
  watch.observe(document.body);
  const moves = ["wheel", "touchstart", "pointerdown", "keydown"] as const;
  const stop = () => {
    watch.disconnect();
    clearTimeout(timer);
    for (const m of moves) window.removeEventListener(m, stop);
  };
  const timer = setTimeout(stop, SETTLES);
  for (const m of moves) window.addEventListener(m, stop, { passive: true });
  return stop;
}

/** From a tile to its section of the place's list, with Back leading to the tiles again: `at` is the section's id while
 * it is open. */
export function useSectionFromTile(): { readonly at: string | null; readonly to: (id: string) => void; readonly back: () => void } {
  const [at, setAt] = useState<string | null>(null);
  const scroll = useRef(0);
  const back = useRecordHistory({
    place: null,
    open: at !== null,
    close: () => {
      setAt(null);
      // The tiles where they were left.
      requestAnimationFrame(() => window.scrollTo(0, scroll.current));
    },
  });
  useEffect(() => {
    if (at === null) return;
    bringTo(document.getElementById(at), "start");
    return stayAt(at);
  }, [at]);
  return {
    at,
    to: (id) => {
      scroll.current = window.scrollY;
      setAt(id);
    },
    back,
  };
}
