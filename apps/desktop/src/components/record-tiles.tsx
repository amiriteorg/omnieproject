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
  readonly size: number;
  /** Whose it is: said where it is the only one, since a full bar would read as something finished. */
  readonly name?: string | undefined;
}

/** Whose an amount is: a bar with a part for each project, or the one it is by its mark and name. Its height is the same with many, one
 * or none left, so nothing under it moves. */
function Parts({ parts }: { parts: readonly PartOf[] }) {
  const [only, more] = parts;
  // With no project it is grey, on paper and on ink.
  const look = (p: PartOf) => ({ "--tint": "color-mix(in srgb, currentColor 40%, transparent)", ...tint(p.colour) }) as CSSProperties;
  return (
    <span className="mt-2 flex h-[18px] items-end">
      {only?.name && !more ? (
        <span className="tile-whose flex min-w-0 items-center gap-1.5 text-note leading-[18px]" style={look(only)}>
          <span aria-hidden="true" className="size-[10px] shrink-0 rounded-full bg-[var(--tint)] forced-colors:border" />
          <span className="truncate opacity-80 @max-[560px]/work:sr-only">{only.name}</span>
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
  className,
  children,
}: {
  name: string;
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
        <span className="font-bold text-[clamp(26px,9cqw,40px)] leading-none tracking-[-0.04em] tabular-nums">{children}</span>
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
          "tile tile-press flex min-w-0 cursor-pointer flex-col items-center gap-3 rounded-[24px] border-0 bg-card px-3 pt-4 pb-3.5 text-center font-normal text-ink",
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
    <div aria-hidden="true" className="split tile rounded-[24px] bg-card p-4 min-[900px]:p-5">
      <div className="split-bar flex h-[28px] gap-[3px]">
        {drawn.map((p) => (
          <span
            key={p.key}
            data-part={p.key}
            title={p.name}
            className={cn("block h-full min-w-[4px] rounded-[7px] forced-colors:border forced-colors:border-[CanvasText]", p.look)}
            style={{ flex: `${p.size} 1 0` }}
          />
        ))}
      </div>
      {keys ? <ChartKey className="mt-3" keys={drawn.map((p) => [cn("size-[10px] rounded-[3px]", p.look), p.name] as const)} /> : null}
    </div>
  );
}

/** The cards of records that are no share of anything: a change order, a calculation. */
export const CARDS =
  "m-0 grid list-none grid-cols-2 gap-2.5 p-0 @min-[560px]/work:grid-cols-3 @min-[860px]/work:grid-cols-4 @min-[860px]/work:gap-4 @min-[1240px]/work:grid-cols-5";

const SIZE: Readonly<Record<Tone, string>> = {
  bad: "bg-bad",
  warn: "bg-[var(--amber)]",
  good: "bg-gain",
  out: "bg-[var(--accent)]",
  plain: "bg-ink-3",
};

/** A record as a card: whose it is, with the project's mark, its amount large, what it is in one or two lines, and where it
 * stands. All of it is one press. */
export function CardTile({
  name,
  colour,
  marked = true,
  amount,
  what,
  size,
  state,
  go,
  data,
}: {
  name: string;
  colour?: number | undefined;
  /** Its project's mark before the name. */
  marked?: boolean;
  amount: ReactNode;
  what?: ReactNode;
  /** How large it is beside the others, in percent of the largest, in the tone of where it stands; `out` of the running (lost), only
   * its outline. Drawn only: the amount says it. */
  size?: { readonly percent: number; readonly tone: Tone; readonly out?: boolean } | undefined;
  /** Where it stands: a chip with an icon and a word (components/state-chip.tsx). */
  state: ReactNode;
  go: () => void;
  /** What a check finds it by. */
  data?: string;
}) {
  return (
    <li className="grid min-w-0" style={tint(colour)} data-card={data}>
      <button
        type="button"
        onClick={go}
        className="tile tile-press flex min-h-[132px] min-w-0 cursor-pointer flex-col rounded-[24px] border-0 bg-card p-4 text-left font-normal text-ink max-[360px]:px-3 min-[900px]:p-5"
      >
        <span className="flex w-full min-w-0 items-center gap-2 font-medium text-body text-ink-2">
          {marked ? <span aria-hidden="true" className="size-[10px] shrink-0 self-start rounded-full bg-[var(--tint)] mt-[4px]" /> : null}
          <span className="line-clamp-2 min-w-0 whole-name hyphens-none break-words max-[340px]:text-note max-[420px]:line-clamp-3 leading-[1.3]">
            {name}
          </span>
        </span>
        <span className="mt-2 font-bold text-[24px] leading-tight tracking-[-0.03em] tabular-nums">{amount}</span>
        {what ? <span className="mt-0.5 line-clamp-2 text-note text-ink-2 leading-[1.35] [overflow-wrap:anywhere]">{what}</span> : null}
        {size ? (
          // On nothing: a track behind it would read as how far the work has come.
          <span aria-hidden="true" className="mt-2.5 block h-[8px] w-full">
            <span
              className={cn(
                "card-size block h-full rounded-full",
                size.out ? "border-[1.5px] border-line-strong border-solid" : cn("forced-colors:bg-[CanvasText]", SIZE[size.tone]),
              )}
              style={{ width: `${Math.max(4, size.percent)}%` }}
            />
          </span>
        ) : null}
        <span className="mt-auto flex flex-wrap items-center gap-x-1.5 pt-2.5 text-note text-ink-2">{state}</span>
      </button>
    </li>
  );
}

/** What has none yet: one low button for each, which makes it. */
export function AddChips({
  chips,
}: {
  chips: readonly { readonly key: string; readonly name: string; readonly said: string; readonly make: () => void }[];
}) {
  if (chips.length === 0) return null;
  return (
    <ul className="add-chips m-0 flex list-none flex-wrap gap-2 p-0">
      {chips.map((c) => (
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
  const back = useRecordHistory(at !== null, () => {
    setAt(null);
    // The tiles where they were left.
    requestAnimationFrame(() => window.scrollTo(0, scroll.current));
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
