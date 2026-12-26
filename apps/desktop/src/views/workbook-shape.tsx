import { type DesktopUi, fill } from "@omnie/localization";
import type { Axis, Shape } from "@omnie/workbook";
import { type KeyboardEvent, type ReactNode, useLayoutEffect, useRef, useState } from "react";
import { MoreMenu } from "../components/more-menu.tsx";
import { FIELD } from "../components/page.tsx";
import { ON, QuietButton } from "../components/panel.tsx";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from "../components/ui/dropdown-menu.tsx";
import { Icon, type IconName } from "../icons.tsx";
import "../icons-sheet.ts";
import { MAC } from "../lib/platform.ts";
import { cn } from "../lib/utils.ts";
import { type Desk, nameOfCopy } from "../lib/workbooks/desk.ts";
import type { Sortable } from "../lib/workbooks/sort.ts";

// What gives a workbook another shape (ADR-0012): rows and columns put in and taken out, from the button above the sheet, a
// press with the other button, or Excel's keys; and the sheets themselves, at the foot.

/** Gives the workbook another shape; answers whether it could. */
export type Reshape = (op: Shape) => Promise<boolean>;

/** What is chosen, for the words: how many rows and columns, and whether it is whole ones. */
export interface Chosen {
  readonly rows: number;
  readonly columns: number;
  readonly whole: Axis | null;
}
export type LineAct = (kind: "insert" | "remove", axis: Axis, after?: boolean) => void;

/** The rows and columns part of a menu. */
function LineItems({ t, chosen, act }: { t: DesktopUi; chosen: Chosen; act: LineAct }) {
  const w = t.workbooks.lines;
  const held = MAC ? "⌘" : "Ctrl ";
  const item = (icon: IconName, label: string, run: () => void, keys?: string) => (
    <DropdownMenuItem key={label} onSelect={run}>
      <Icon name={icon} />
      {label}
      {keys ? <DropdownMenuShortcut>{keys}</DropdownMenuShortcut> : null}
    </DropdownMenuItem>
  );
  const { rows, columns, whole } = chosen;
  const said = (one: string, many: string, count: number) => (count === 1 ? one : fill(many, { count }));
  const lines = whole !== "column";
  const files = whole !== "row";
  return (
    <>
      {lines ? (
        <>
          {item("rowAbove", said(w.above, w.manyAbove, rows), () => act("insert", "row"), whole ? `${held}+` : undefined)}
          {item("rowBelow", said(w.below, w.manyBelow, rows), () => act("insert", "row", true))}
        </>
      ) : null}
      {lines && files ? <DropdownMenuSeparator /> : null}
      {files ? (
        <>
          {item("columnLeft", said(w.left, w.manyLeft, columns), () => act("insert", "column"), whole ? `${held}+` : undefined)}
          {item("columnRight", said(w.right, w.manyRight, columns), () => act("insert", "column", true))}
        </>
      ) : null}
      <DropdownMenuSeparator />
      {lines ? item("remove", said(w.removeRow, w.removeRows, rows), () => act("remove", "row"), whole ? `${held}−` : undefined) : null}
      {files
        ? item("remove", said(w.removeColumn, w.removeColumns, columns), () => act("remove", "column"), whole ? `${held}−` : undefined)
        : null}
    </>
  );
}

/** The rows put in order by the column one stands in; `find` says what there is to sort, asked as the menu opens. */
export interface Sorting {
  readonly find: () => Sortable | null;
  readonly sort: (what: Sortable, falling: boolean) => void;
  readonly filter: {
    /** Opens the choice of what the column is to show; null where there is no list with heads. */
    readonly open: (() => void) | null;
    /** Shows only what is like the cell; said in the menu under the pointer. */
    readonly only: { readonly text: string; readonly run: () => void } | null;
    readonly all: (() => void) | null;
  };
}
function SortItems({ t, sorting, here = false }: { t: DesktopUi; sorting: Sorting; here?: boolean }) {
  const { sort: w, filter: f } = t.workbooks;
  const [what] = useState(sorting.find);
  const { open, only, all } = sorting.filter;
  const short = only && (only.text.length > 24 ? `${only.text.slice(0, 23)}…` : only.text);
  return (
    <>
      {what === null && !open && !all ? <DropdownMenuItem disabled>{w.none}</DropdownMenuItem> : null}
      {what === null
        ? null
        : ([false, true] as const).map((falling) => (
            <DropdownMenuItem key={String(falling)} onSelect={() => sorting.sort(what, falling)}>
              <Icon name={falling ? "sortFalling" : "sortRising"} />
              {w[what.kind][falling ? 1 : 0]}
            </DropdownMenuItem>
          ))}
      {what !== null && !here && (open || all) ? <DropdownMenuSeparator /> : null}
      {here && only ? (
        <DropdownMenuItem onSelect={only.run}>
          <Icon name="filter" />
          {short === "" ? f.onlyEmpty : fill(f.only, { text: short ?? "" })}
        </DropdownMenuItem>
      ) : null}
      {!here && open ? (
        <DropdownMenuItem onSelect={open}>
          <Icon name="filter" />
          {f.open}
        </DropdownMenuItem>
      ) : null}
      {all ? (
        <DropdownMenuItem onSelect={all}>
          <Icon name="rows" />
          {f.all}
        </DropdownMenuItem>
      ) : null}
    </>
  );
}
export function SortButton({
  t,
  sorting,
  done,
  className,
}: {
  t: DesktopUi;
  sorting: Sorting;
  done?: (e: Event) => void;
  className?: string;
}) {
  const { title } = t.workbooks.sort;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <QuietButton aria-label={title} title={title} className={cn("px-2", className)}>
          <Icon name="sortRising" />
        </QuietButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent align={done ? "start" : "end"} className="w-60" {...(done ? { onCloseAutoFocus: done } : {})}>
        <SortItems t={t} sorting={sorting} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** One press, and the list one stands in is a chart. */
export function ChartButton({ t, make, className }: { t: DesktopUi; make: () => void; className?: string }) {
  const { make: label } = t.workbooks.chart;
  return (
    <QuietButton aria-label={label} title={label} className={cn("px-2", className)} onClick={make}>
      <Icon name="chartColumn" />
    </QuietButton>
  );
}

/** Above the sheet, beside Σ. */
export function LineButton({ t, chosen, act, done }: { t: DesktopUi; chosen: Chosen; act: LineAct; done: (e: Event) => void }) {
  const { title } = t.workbooks.lines;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <QuietButton aria-label={title} title={title} className="px-2">
          <Icon name="rows" />
        </QuietButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-60" onCloseAutoFocus={done}>
        <LineItems t={t} chosen={chosen} act={act} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Where the sheet is pressed with the other button. */
export function PressMenu({
  t,
  at,
  chosen,
  act,
  cells,
  sorting,
  chart,
  close,
  done,
}: {
  t: DesktopUi;
  at: { readonly x: number; readonly y: number };
  chosen: Chosen;
  act: LineAct;
  cells: { readonly cut: () => void; readonly copy: () => void; readonly paste: () => void; readonly clear: () => void };
  sorting: Sorting;
  chart: () => void;
  close: () => void;
  done: (e: Event) => void;
}) {
  const w = t.workbooks.lines;
  const held = MAC ? "⌘" : "Ctrl ";
  return (
    <DropdownMenu open onOpenChange={(open) => (open ? undefined : close())}>
      <DropdownMenuTrigger asChild>
        <span aria-hidden="true" className="pointer-events-none fixed size-px" style={{ left: at.x, top: at.y }} />
      </DropdownMenuTrigger>
      <DropdownMenuContent side="right" align="start" aria-label={w.title} className="w-60" onCloseAutoFocus={done}>
        {(["cut", "copy", "paste"] as const).map((what) => (
          <DropdownMenuItem key={what} onSelect={cells[what]}>
            <Icon name={what} />
            {w[what]}
            <DropdownMenuShortcut>{`${held}${{ cut: "X", copy: "C", paste: "V" }[what]}`}</DropdownMenuShortcut>
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        {chosen.whole === "row" ? null : (
          <>
            <SortItems t={t} sorting={sorting} here />
            <DropdownMenuItem onSelect={chart}>
              <Icon name="chartColumn" />
              {t.workbooks.chart.make}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
          </>
        )}
        <LineItems t={t} chosen={chosen} act={act} />
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={cells.clear}>
          <Icon name="close" />
          {w.clear}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** The sheets, at the foot of the grid and above a phone's list: a name pressed twice is written over. */
export function SheetTabs({
  t,
  desk,
  sheet,
  setSheet,
  reshape,
}: {
  t: DesktopUi;
  desk: Desk;
  sheet: number;
  setSheet: (sheet: number) => void;
  reshape: Reshape;
}): ReactNode {
  const w = t.workbooks;
  const strip = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const [naming, setNaming] = useState<{ readonly text: string; readonly left: number; readonly width: number } | null>(null);
  const names = desk.sheets.map((s) => s.name);
  const open = naming !== null;
  useLayoutEffect(() => {
    if (open) field.current?.select();
  }, [open]);
  const toSheet = () => document.getElementById("workbook-sheet")?.focus({ preventScroll: true });
  const rename = () => {
    const tab = strip.current?.querySelector<HTMLElement>(`[data-sheet="${sheet}"]`);
    if (!strip.current || !tab) return;
    tab.scrollIntoView({ block: "nearest", inline: "nearest" });
    const left = tab.offsetLeft - strip.current.scrollLeft;
    setNaming({ text: names[sheet] ?? "", left, width: Math.max(110, tab.offsetWidth + 16) });
  };
  const named = (keep: boolean) => {
    const name = naming?.text.trim();
    setNaming(null);
    if (keep && name !== undefined && name !== names[sheet]) void reshape({ kind: "rename-sheet", sheet, name });
  };
  const goes = async (op: Shape, to: number) => {
    if (await reshape(op)) setSheet(to);
    toSheet();
  };
  /** The nearest sheet to see on this side, past hidden ones. */
  const beside = (by: 1 | -1): number | null => {
    let i = sheet + by;
    while (desk.sheets[i]?.hidden) i += by;
    return desk.sheets[i] ? i : null;
  };
  const [before, after] = [beside(-1), beside(1)];
  const add = () => {
    const stem = fill(w.newSheet, { n: "" });
    let n = names.length + 1;
    while (names.some((x) => x.toLowerCase() === `${stem}${n}`.toLowerCase())) n += 1;
    void goes({ kind: "add-sheet", name: `${stem}${n}`, at: sheet + 1 }, sheet + 1);
  };
  return (
    <div className="relative flex min-w-0 flex-1 items-center gap-0.5">
      <div
        ref={strip}
        role="tablist"
        aria-label={w.sheets}
        className="workbook-tabs relative flex min-w-0 gap-0.5 overflow-x-auto [scrollbar-width:none]"
      >
        {desk.sheets.map((s, i) =>
          s.hidden ? null : (
            <button
              key={desk.ids[i]}
              ref={i === sheet ? (e) => e?.scrollIntoView({ block: "nearest", inline: "nearest" }) : undefined}
              type="button"
              role="tab"
              aria-selected={i === sheet}
              aria-controls="workbook-sheet"
              tabIndex={i === sheet ? 0 : -1}
              data-sheet={i}
              className={cn(
                "h-8 flex-none cursor-pointer whitespace-nowrap rounded-md border-0 bg-transparent px-3 text-body text-ink-2 hover:bg-hover pointer-coarse:h-11 pointer-coarse:text-title",
                i === sheet && ["bg-surface font-semibold text-ink shadow-[inset_0_-2px_0_var(--accent)]", ON],
              )}
              // As wide as the field over it, so the next sheet's name isn't half under it.
              style={naming && i === sheet ? { minWidth: naming.width } : undefined}
              onClick={() => {
                setSheet(i);
                // The keys are the sheet's from here, as in Excel. A phone's list takes no focus.
                toSheet();
              }}
              onDoubleClick={rename}
              onKeyDown={(e) => {
                if (e.key === "F2") {
                  e.preventDefault();
                  rename();
                  return;
                }
                const by = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
                if (by === 0) return;
                e.preventDefault();
                const next = beside(by);
                if (next === null) return;
                setSheet(next);
                e.currentTarget.parentElement?.querySelector<HTMLElement>(`[data-sheet="${next}"]`)?.focus();
              }}
            >
              {s.name}
            </button>
          ),
        )}
      </div>
      {naming ? (
        <input
          ref={field}
          aria-label={w.tabs.name}
          className={cn(FIELD, "absolute inset-y-0 z-[2] h-8 px-2.5 text-body pointer-coarse:h-11 pointer-coarse:text-title")}
          style={{ left: naming.left, width: naming.width }}
          maxLength={31}
          autoComplete="off"
          spellCheck={false}
          value={naming.text}
          onChange={(e) => setNaming({ ...naming, text: e.target.value })}
          onBlur={() => named(true)}
          onKeyDown={(e: KeyboardEvent<HTMLInputElement>) => {
            e.stopPropagation();
            if (e.key !== "Enter" && e.key !== "Escape") return;
            e.preventDefault();
            named(e.key === "Enter");
            toSheet();
          }}
        />
      ) : null}
      <QuietButton size="icon-sm" aria-label={w.tabs.add} title={w.tabs.add} className="flex-none pointer-coarse:size-[36px]" onClick={add}>
        <Icon name="plus" />
      </QuietButton>
      <MoreMenu
        label={w.tabs.menu}
        className="flex-none"
        actions={[
          { icon: "rename", label: w.tabs.rename, run: () => setTimeout(rename, 0) },
          {
            icon: "copy",
            label: w.tabs.copy,
            run: () => void goes({ kind: "copy-sheet", sheet, name: nameOfCopy(names[sheet] ?? "", names) }, sheet + 1),
          },
          {
            icon: "back",
            label: w.tabs.left,
            disabled: before === null,
            run: () => void goes({ kind: "move-sheet", sheet, to: before ?? 0 }, before ?? 0),
          },
          {
            icon: "forward",
            label: w.tabs.right,
            disabled: after === null,
            run: () => void goes({ kind: "move-sheet", sheet, to: after ?? 0 }, after ?? 0),
          },
          {
            icon: "remove",
            label: w.tabs.remove,
            apart: true,
            disabled: before === null && after === null,
            run: () => void goes({ kind: "remove-sheet", sheet }, after === null ? (before ?? 0) : after - 1),
          },
        ]}
      />
    </div>
  );
}
