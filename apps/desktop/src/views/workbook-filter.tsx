import { type DesktopUi, fill } from "@omnie/localization";
import { Popover } from "radix-ui";
import { useMemo, useState } from "react";
import { FIELD, SELECT } from "../components/page.tsx";
import { Button } from "../components/ui/button.tsx";
import { cn } from "../lib/utils.ts";
import type { Desk } from "../lib/workbooks/desk.ts";
import { type Choice, choicesOf, type Filtering, filterBy } from "../lib/workbooks/filter.ts";

// What a list's column is to show (DESIGN.md, Regneark: filtering): each thing it says, ticked or not, and how many rows it
// comes to on the button. The rows are only out of sight.

/** Where it opens, on the page. */
export interface FilterOpen {
  readonly x: number;
  readonly y: number;
  readonly what: Filtering;
}
/** As many as are drawn; the rest are searched for. */
const DRAWN = 200;

export function FilterPanel({
  t,
  desk,
  open,
  columns,
  turn,
  close,
  done,
}: {
  t: DesktopUi;
  desk: Desk;
  open: FilterOpen;
  /** The columns to choose between, where the sheet isn't there to choose one on (a phone's list). */
  columns?: readonly { readonly column: number; readonly name: string }[];
  turn?: (column: number) => void;
  close: () => void;
  /** After the rows have been chosen. */
  done: () => void;
}) {
  const w = t.workbooks.filter;
  const { what } = open;
  const apply = (texts: ReadonlySet<string> | null) => {
    filterBy(desk, what, texts);
    close();
    done();
  };
  return (
    <Popover.Root open onOpenChange={(o) => (o ? undefined : close())}>
      <Popover.Anchor asChild>
        <span aria-hidden="true" className="pointer-events-none fixed size-px" style={{ left: open.x, top: open.y }} />
      </Popover.Anchor>
      <Popover.Portal>
        <Popover.Content
          align="start"
          sideOffset={4}
          collisionPadding={12}
          aria-label={fill(w.panel, { column: what.name })}
          className="z-50 grid w-[272px] gap-2 rounded-lg border liquid p-2 text-popover-foreground outline-none pointer-coarse:w-[320px]"
          // A finger's keyboard would cover what there is to choose.
          onOpenAutoFocus={(e) => {
            if (window.matchMedia("(pointer: coarse)").matches) e.preventDefault();
          }}
          onCloseAutoFocus={(e) => {
            e.preventDefault();
            document.getElementById("workbook-sheet")?.focus({ preventScroll: true });
          }}
          onKeyDown={(e) => e.stopPropagation()}
        >
          {columns && turn ? (
            <select
              aria-label={w.column}
              className={cn(SELECT, "h-11 text-title")}
              value={what.column}
              onChange={(e) => turn(Number(e.target.value))}
            >
              {columns.map((c) => (
                <option key={c.column} value={c.column}>
                  {c.name}
                </option>
              ))}
            </select>
          ) : (
            <p className="m-0 truncate px-1.5 pt-1 font-semibold text-body">{what.name}</p>
          )}
          <Choices key={what.column} t={t} choices={choicesOf(desk, what)} apply={apply} />
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

function Choices({ t, choices, apply }: { t: DesktopUi; choices: readonly Choice[]; apply: (texts: ReadonlySet<string> | null) => void }) {
  const w = t.workbooks.filter;
  const [search, setSearch] = useState("");
  const [on, setOn] = useState<ReadonlySet<string>>(() => new Set(choices.flatMap((c) => (c.on ? [c.text] : []))));
  const found = useMemo(() => {
    const word = search.trim().toLocaleLowerCase("da");
    return word === "" ? choices : choices.filter((c) => c.text.toLocaleLowerCase("da").includes(word));
  }, [choices, search]);
  const ticked = found.filter((c) => on.has(c.text));
  const rows = ticked.reduce((n, c) => n + c.count, 0);
  const keep = () => {
    if (rows > 0) apply(ticked.length === choices.length ? null : new Set(ticked.map((c) => c.text)));
  };
  const searched = (text: string) => {
    setSearch(text);
    // What is found is what is shown, as in Excel: a word and Enter is all it takes.
    const word = text.trim().toLocaleLowerCase("da");
    setOn(new Set(choices.flatMap((c) => ((word === "" ? c.on : c.text.toLocaleLowerCase("da").includes(word)) ? [c.text] : []))));
  };
  const line =
    "flex min-h-8 cursor-pointer items-center gap-2 rounded-md px-1.5 text-body hover:bg-hover pointer-coarse:min-h-11 pointer-coarse:text-title";
  return (
    <form
      className="grid gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        keep();
      }}
    >
      <input
        type="search"
        aria-label={w.search}
        placeholder={w.search}
        className={cn(FIELD, "h-8 text-body pointer-coarse:h-11 pointer-coarse:text-title")}
        autoComplete="off"
        spellCheck={false}
        value={search}
        onChange={(e) => searched(e.target.value)}
      />
      <div className="max-h-[min(300px,45vh)] overflow-y-auto overscroll-contain">
        {found.length === 0 ? (
          <p className="m-0 px-1.5 py-3 text-body text-ink-3">{w.none}</p>
        ) : (
          <label className={cn(line, "font-medium")}>
            <input
              type="checkbox"
              className="accent-selected"
              ref={(e) => {
                if (e) e.indeterminate = ticked.length > 0 && ticked.length < found.length;
              }}
              checked={ticked.length === found.length}
              onChange={() => setOn(new Set(ticked.length === found.length ? [] : found.map((c) => c.text)))}
            />
            {w.every}
          </label>
        )}
        {found.slice(0, DRAWN).map((c) => (
          <label key={c.text} className={line}>
            <input
              type="checkbox"
              className="accent-selected"
              checked={on.has(c.text)}
              onChange={() => {
                const now = new Set(on);
                if (!now.delete(c.text)) now.add(c.text);
                setOn(now);
              }}
            />
            <span className="min-w-0 flex-1 truncate">{c.text === "" ? w.empty : c.text}</span>
            <span className="text-ink-3 text-note tabular-nums">{c.count}</span>
          </label>
        ))}
        {found.length > DRAWN ? (
          <p className="m-0 px-1.5 py-2 text-ink-3 text-note">{fill(w.more, { count: found.length - DRAWN })}</p>
        ) : null}
      </div>
      <Button type="submit" size="sm" disabled={rows === 0} className="pointer-coarse:h-11">
        {rows === 1 ? w.showOne : fill(w.show, { count: rows })}
      </Button>
    </form>
  );
}
