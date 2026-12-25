import type { ReactNode } from "react";
import { Icon } from "@/icons.tsx";
import type { ProjectRow } from "@/lib/ipc.ts";
import { columnName, placeOf } from "@/lib/sheet-view.ts";
import { cn } from "@/lib/utils.ts";

// The Budgetarks as pictures (the audit of 2026-12-24: Datakilder, Fejl i Budgetark and Regneark were plain text): each sheet a
// small page with how it stands, a cell shown where it is in its sheet, and what a new, an opened and an example workbook look
// like. All drawn, and hidden from a screen reader, which is told the same in the words beside them.

/** A sheet of paper with its corner folded, its number on it and how it stands at its foot. */
function Paper({ number, faults, small = false }: { number: string; faults: number; small?: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "sheet-paper relative flex flex-col justify-between rounded-[10px] rounded-tr-none text-left [clip-path:polygon(0_0,calc(100%-14px)_0,100%_14px,100%_100%,0_100%)] forced-colors:border forced-colors:border-[CanvasText]",
        small ? "h-[58px] w-[46px] p-1.5" : "h-[86px] w-full p-2.5",
        faults > 0 ? "bg-[var(--amber)]/22" : "bg-[var(--gain-soft)]",
      )}
    >
      <span className={cn("absolute top-0 right-0 size-[14px] rounded-bl-[5px]", faults > 0 ? "bg-[var(--amber)]" : "bg-gain")} />
      <span className={cn("block font-semibold text-ink tabular-nums", small ? "text-note" : "text-title")}>{number}</span>
      <span className="flex items-end justify-between gap-1">
        <span className="grid gap-[3px]">
          <span className={cn("h-[3px] rounded-full bg-ink/15", small ? "w-[14px]" : "w-[34px]")} />
          <span className={cn("h-[3px] rounded-full bg-ink/15", small ? "w-[10px]" : "w-[24px]")} />
        </span>
        <span className={cn("flex items-center gap-0.5 font-semibold text-note tabular-nums", faults > 0 ? "text-warn" : "text-gain")}>
          {faults > 1 && !small ? faults : null}
          <Icon name={faults > 0 ? "attention" : "check"} size={small ? 13 : 16} />
        </span>
      </span>
    </span>
  );
}

/** One sheet on Fejl i Budgetark's row of them. */
export interface PaperOf {
  readonly row: ProjectRow;
  readonly faults: number;
  /** The whole of it in words: number, name and how it stands. */
  readonly said: string;
}

/** Most sheets drawn at once: past these the row says how many more there are. */
const MOST = 48;

/** Every Budgetark beside each other, those to fix first; pressed, one opens its project. */
export function SheetPapers({ papers, open }: { papers: readonly PaperOf[]; open: (key: string) => void }) {
  const order = [...papers.filter((p) => p.faults > 0), ...papers.filter((p) => p.faults === 0)];
  const more = order.length - MOST;
  return (
    <ul className="sheet-papers m-0 mb-4 grid list-none grid-cols-[repeat(auto-fill,minmax(84px,1fr))] gap-2.5 p-0 @min-[620px]/work:grid-cols-[repeat(auto-fill,96px)]">
      {order.slice(0, MOST).map((p) => (
        <li key={p.row.key} className="flex">
          <button
            type="button"
            title={p.row.name}
            onClick={() => open(p.row.key)}
            className="tile-press w-full cursor-pointer rounded-[14px] border-0 bg-card p-1.5"
          >
            <Paper number={p.row.number} faults={p.faults} />
            <span className="sr-only">{p.said}</span>
          </button>
        </li>
      ))}
      {more > 0 ? <li className="self-center px-2 text-ink-2 tabular-nums">+{more}</li> : null}
    </ul>
  );
}

/** The sheets read from the folder, small, where the words beside them say how many. */
export function SmallPapers({ rows, faults }: { rows: readonly ProjectRow[]; faults: (row: ProjectRow) => number }) {
  const more = rows.length - 24;
  return (
    <span className="small-papers flex flex-wrap items-center gap-1.5" aria-hidden="true">
      {rows.slice(0, 24).map((row) => (
        <Paper key={row.key} number={row.number} faults={faults(row)} small />
      ))}
      {more > 0 ? <span className="px-1 text-ink-2 tabular-nums">+{more}</span> : null}
    </span>
  );
}

/** Where a cell is: the corner of the sheet around it, with its column and its row, and the cell itself in amber. Nothing for
 * what isn't one cell. */
export function CellSpot({ cell }: { cell: string | null }) {
  const at = cell === null ? null : placeOf(cell);
  if (!at) return null;
  const left = Math.max(0, at.c - 1);
  const top = Math.max(0, at.r - 1);
  const cols = [left, left + 1, left + 2];
  const rows = [top, top + 1, top + 2];
  const head = (on: boolean) =>
    cn("grid place-items-center text-[12px] tabular-nums", on ? "bg-[var(--amber)]/30 font-semibold text-ink" : "bg-surface-2 text-ink-3");
  return (
    <span
      aria-hidden="true"
      data-cell={cell}
      className="cell-spot grid shrink-0 grid-cols-[30px_repeat(3,44px)] grid-rows-[repeat(4,22px)] gap-px self-start overflow-clip rounded-[8px] border border-border bg-border"
    >
      <span className="bg-surface-2" />
      {cols.map((c) => (
        <span key={c} className={head(c === at.c)}>
          {columnName(c)}
        </span>
      ))}
      {rows.map((r) => [
        <span key={r} className={head(r === at.r)}>
          {r + 1}
        </span>,
        ...cols.map((c) =>
          c === at.c && r === at.r ? (
            <span
              key={`${r}:${c}`}
              className="cell-spot-at grid place-items-center bg-[var(--amber)] text-[#17181c] outline-2 outline-[#17181c]"
            >
              <Icon name="attention" size={13} />
            </span>
          ) : (
            <span key={`${r}:${c}`} className="flex items-center justify-end bg-card px-1.5">
              <span className="h-[3px] rounded-full bg-ink/12" style={{ width: 12 + ((r * 7 + c * 5) % 14) }} />
            </span>
          ),
        ),
      ])}
    </span>
  );
}

const ROWS = [0, 1, 2, 3, 4];

/** What a workbook looks like before there is one: empty, opened from Excel, or the example with its figures and bars. */
export function BookPicture({ of }: { of: "new" | "open" | "example" }) {
  const filled = of !== "new";
  return (
    <span
      aria-hidden="true"
      className="book-picture grid w-full grid-cols-4 gap-px overflow-clip rounded-[12px] border border-border bg-border forced-colors:border-[CanvasText]"
    >
      {ROWS.flatMap((r) =>
        [0, 1, 2, 3].map((c) => (
          <span
            key={`${r}:${c}`}
            className={cn(
              "flex h-[22px] items-center px-1.5 max-[620px]:in-[.start-small]:h-[13px] max-[620px]:in-[.start-small]:px-1",
              c > 0 && "justify-end",
              r === 0 && filled ? "bg-gain" : "bg-card",
              of === "new" && r === 0 && c === 0 && "outline-2 outline-[var(--accent)] -outline-offset-2",
            )}
          >
            {!filled ? null : of === "example" && c === 3 && r > 0 ? (
              <span className="h-[8px] rounded-full bg-[var(--accent)]" style={{ width: `${[0, 88, 52, 70, 34][r]}%` }} />
            ) : (
              <span
                className={cn("h-[3px] rounded-full", r === 0 ? "bg-[var(--surface)]/80" : "bg-ink/20")}
                style={{ width: `${c === 0 ? 70 : 40 + ((r * 11 + c * 17) % 32)}%` }}
              />
            )}
          </span>
        )),
      )}
    </span>
  );
}

/** One way to begin, on an empty Regneark: its picture over its name, all of it one press. */
export function StartTile({
  of,
  name,
  icon,
  disabled,
  go,
  strong = false,
  small = false,
}: {
  of: "new" | "open" | "example";
  name: ReactNode;
  icon: ReactNode;
  disabled: boolean;
  go: () => void;
  strong?: boolean;
  /** Under what is there already, three on a line on a phone too. */
  small?: boolean;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={go}
      className={cn(
        "start-tile tile-press flex cursor-pointer flex-col gap-4 rounded-[24px] border-0 p-4 text-left font-semibold text-title disabled:cursor-default disabled:opacity-60 min-[900px]:p-5",
        small &&
          "start-small max-[620px]:gap-2.5 max-[620px]:rounded-[18px] max-[620px]:p-2.5 max-[620px]:text-body [&_svg]:max-[620px]:hidden",
        strong ? "bg-primary text-primary-foreground" : "bg-card text-ink",
      )}
    >
      <BookPicture of={of} />
      <span className="flex items-center gap-2">
        {icon}
        {name}
      </span>
    </button>
  );
}
