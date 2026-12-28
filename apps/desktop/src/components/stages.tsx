import { type ReactNode, useState } from "react";
import { CountTile, SplitBar } from "@/components/record-tiles.tsx";
import { tint } from "@/components/tile.tsx";
import type { Tone } from "@/components/tone.tsx";
import { Icon, type IconName } from "@/icons.tsx";
import { cn } from "@/lib/utils.ts";

// Records that go from one stage to the next (Kalkulationer, Tillæg): one bar of all of them, then each stage with its sum over its
// records, the largest first. On a wide window the stages stand side by side, as the bar has them; on a phone two by two, their
// lists one under the other.

export interface StageItem {
  readonly key: string;
  readonly name: string;
  readonly colour?: number | undefined;
  /** It has a project: that one's mark before the name. */
  readonly marked?: boolean;
  readonly amount: ReactNode;
  /** In kroner, for its bar; null where that isn't known. */
  readonly size: number | null;
  /** What it is, where its name is its project's. */
  readonly what?: string | undefined;
  /** What its stage doesn't say of it: only what is out of step. */
  readonly note?: string | null | undefined;
  readonly warn?: boolean | undefined;
  readonly go: () => void;
}

export interface StageOf<K extends string> {
  readonly key: K;
  readonly name: string;
  readonly icon: IconName;
  readonly tone: Tone;
  /** How it looks on the bar of them all, and on each of its records. */
  readonly bar: string;
  /** What its records come to, or how many they are where that isn't known. */
  readonly value: ReactNode;
  /** The one thing to do now, on ink. */
  readonly dark?: boolean;
  readonly items: readonly StageItem[];
}

/** Out of the running: only its outline. */
export const OUTLINE = "border border-[var(--rim)] border-solid bg-[var(--track)]";

/** How many of a stage are shown at first: a firm's lost ones of many years are one press away. */
const FEW = 8;

const COLUMNS = ["", "", "@min-[860px]/work:grid-cols-2", "@min-[860px]/work:grid-cols-3", "@min-[860px]/work:grid-cols-4"];
/** Where a stage's list stands on a wide window: under its tile. */
const AT = [
  "@min-[860px]/work:col-start-1",
  "@min-[860px]/work:col-start-2",
  "@min-[860px]/work:col-start-3",
  "@min-[860px]/work:col-start-4",
];

/** A record in its stage: its name and amount, and a bar as long as it is large beside the largest of them all. Drawn on nothing: a
 * track behind it would read as how far the work has come. */
function Row({ item, bar, most }: { item: StageItem; bar: string; most: number }) {
  return (
    <li className="-mt-px grid min-w-0 border-border border-t" style={tint(item.colour)}>
      <button
        type="button"
        onClick={item.go}
        className="grid min-h-[52px] min-w-0 cursor-pointer grid-cols-[minmax(0,1fr)_auto] content-start gap-x-3 gap-y-1.5 border-0 bg-transparent px-4 py-2.5 text-left font-normal text-body text-ink hover:bg-hover"
      >
        <span className="flex min-w-0 gap-2">
          {item.marked ? <span aria-hidden="true" className="mt-[5px] size-[10px] shrink-0 rounded-full bg-[var(--tint)]" /> : null}
          <span className="whole-name line-clamp-2 min-w-0 hyphens-none break-words font-medium leading-[1.35]">{item.name}</span>
        </span>
        <span className="whitespace-nowrap font-semibold tabular-nums">{item.amount}</span>
        {item.what ? (
          <span className="stage-what col-span-2 -mt-1 line-clamp-2 text-note text-ink-2 leading-[1.35] [overflow-wrap:anywhere]">
            {item.what}
          </span>
        ) : null}
        {item.size !== null && item.size > 0 ? (
          <span aria-hidden="true" className="col-span-2 block h-[8px]">
            <span
              className={cn("card-size block h-full rounded-full forced-colors:bg-[CanvasText]", bar)}
              style={{ width: `${Math.max(4, (item.size / most) * 100)}%` }}
            />
          </span>
        ) : null}
        {item.note ? (
          <span className={cn("col-span-2 flex items-center gap-1.5 text-note", item.warn ? "text-warn" : "text-ink-3")}>
            {item.warn ? <Icon name="attention" size={14} className="shrink-0" /> : null}
            {item.note}
          </span>
        ) : null}
      </button>
    </li>
  );
}

export function Stages<K extends string>({
  stages,
  chosen,
  choose,
  whole = true,
  showAll,
  className,
}: {
  stages: readonly StageOf<K>[];
  /** The stage shown alone; every one while it is null. */
  chosen: K | null;
  choose: (key: K | null) => void;
  /** They are all here, so they can be added up. */
  whole?: boolean;
  /** "Vis alle 14". */
  showAll: (count: number) => string;
  className?: string;
}) {
  const [opened, setOpened] = useState<readonly K[]>([]);
  const sum = (s: StageOf<K>) => s.items.reduce((n, i) => n + Math.max(0, i.size ?? 0), 0);
  /** The largest of them all, whichever are shown: every bar is measured against it. */
  const most = Math.max(1, ...stages.flatMap((s) => s.items.map((i) => i.size ?? 0)));
  return (
    <div className={cn("stages grid grid-cols-2 gap-2.5 @min-[860px]/work:gap-4", COLUMNS[stages.length], className)}>
      {whole ? (
        <div className="col-span-full grid empty:hidden">
          {/* In the tones of the tiles under it, in their order. */}
          <SplitBar parts={stages.map((s) => ({ key: s.key, size: sum(s), look: s.bar, name: s.name }))} />
        </div>
      ) : null}
      {whole ? (
        <div className="tiles stages-lead contents">
          {stages.map((s, i) => {
            const on = chosen === s.key;
            // One tile on ink: the one chosen, else what there is to do.
            const dark = chosen === null ? s.dark === true : on;
            return (
              <CountTile
                key={s.key}
                name={s.name}
                icon={s.icon}
                tone={s.items.length === 0 ? "plain" : s.tone}
                dark={dark}
                pressed={on}
                go={s.items.length === 0 ? undefined : () => choose(on ? null : s.key)}
                className={cn(
                  // An odd one out takes the row on a phone, the first of them: it is what there is to do.
                  stages.length % 2 === 1 && i === 0 && "col-span-2 @min-[860px]/work:col-span-1",
                  on && "outline-2 outline-ink outline-offset-2 outline-solid",
                )}
                counted
                beside={<span className={cn("text-body tabular-nums", dark ? "opacity-70" : "text-ink-3")}>{s.items.length}</span>}
              >
                {s.items.length === 0 ? "–" : s.value}
              </CountTile>
            );
          })}
        </div>
      ) : null}
      {stages.map((s, i) => {
        if (s.items.length === 0 || (chosen !== null && chosen !== s.key)) return null;
        const alone = chosen === s.key || !whole;
        const all = [...s.items].sort((x, y) => (y.size ?? 0) - (x.size ?? 0));
        const shown = alone || opened.includes(s.key) ? all : all.slice(0, FEW);
        return (
          <section
            key={s.key}
            aria-label={s.name}
            className={cn(
              "stage col-span-full min-w-0 self-start overflow-hidden rounded-[20px] bg-card py-1.5",
              !alone && cn("@min-[860px]/work:col-end-auto", AT[i]),
            )}
          >
            {/* Under its own tile it needs no name; one under the other on a phone, it does. */}
            <h2
              className={cn(
                "m-0 flex items-center gap-2 px-4 pt-2 pb-1 font-medium text-body text-ink-2",
                whole && "@min-[860px]/work:hidden",
              )}
            >
              <span aria-hidden="true" className={cn("size-[10px] rounded-[4px]", s.bar)} />
              {s.name}
            </h2>
            <ul
              className={cn(
                // The first row's line, however many columns, is just outside and cut.
                "stage-rows m-0 grid list-none overflow-hidden p-0",
                alone && "@min-[700px]/work:grid-cols-2 @min-[1100px]/work:grid-cols-3",
              )}
            >
              {shown.map((item) => (
                <Row key={item.key} item={item} bar={s.bar} most={most} />
              ))}
            </ul>
            {shown.length < all.length ? (
              <button
                type="button"
                onClick={() => setOpened([...opened, s.key])}
                className="stage-all flex min-h-[44px] w-full cursor-pointer items-center border-0 border-border border-t border-solid bg-transparent px-4 text-left font-medium text-body text-ink-2 hover:bg-hover hover:text-ink"
              >
                {showAll(all.length)}
              </button>
            ) : null}
          </section>
        );
      })}
    </div>
  );
}
