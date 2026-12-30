import { type DesktopUi, fill, type Lang } from "@omnie/localization";
import { Popover } from "radix-ui";
import {
  type ClipboardEvent,
  type ComponentProps,
  type KeyboardEvent,
  type MouseEvent,
  memo,
  type PointerEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { ColumnPanel, GridChoices, GridTools } from "@/components/grid-panels.tsx";
import { groupName, isNumber, OWN, shownValue, stop } from "@/components/grid-parts.ts";
import { Button } from "@/components/ui/button.tsx";
import { Icon } from "@/icons.tsx";
import { parseTypedNumber } from "@/lib/adjust.ts";
import {
  arrange,
  chosenStats,
  columnsIn,
  copiedText,
  type Field,
  type GridView,
  type Line,
  linesOf,
  movedColumn,
  NARROWEST,
  totalOf,
  typedValue,
  WIDEST,
} from "@/lib/grid.ts";
import { useGridView } from "@/lib/grid-view.ts";
import { MAC } from "@/lib/platform.ts";
import { usePrinting } from "@/lib/print.ts";
import { cn } from "@/lib/utils.ts";
import { useAboveKeyboard } from "../lib/above-keyboard.ts";
import { gridLeft } from "../lib/grid-left.ts";

// A place's records as a computer shows them (the owner, 2026-12-23: "a more advanced interface and with a near native excel /
// and linear/notion inspired approach on the desktop/laptop web version"). One cell is chosen and the arrows move it, as in
// Excel; what is chosen is added up in the line at its foot; a cell that can be changed is typed in where it stands. A column's
// head sorts, filters and groups it, and how a person has set it is kept (lib/grid-view.ts). What the rows are and what
// changing one does is the place's own.
//
// The grid holds the focus and names the cell chosen (aria-activedescendant), as Regneark's does, so moving never waits for the
// page; only the rows in sight are drawn.

export type Tone = "bad" | "warn" | "good";
export interface GridEdit<R> {
  readonly may: (row: R) => boolean;
  /** Changes it. What went wrong, said under the grid; a place that says it itself gives nothing back. */
  readonly save: (row: R, value: string | null) => undefined | Promise<string | null | undefined>;
  /** Whether it may be left empty. */
  readonly empty?: boolean;
}
export interface GridColumn<R> extends Field<R> {
  readonly width: number;
  /** Takes the room the others leave. */
  readonly grow?: boolean;
  /** How it looks, where it is more than its value. */
  readonly cell?: (row: R) => ReactNode;
  /** Its figure in the colour of its state, on a tint of it. The same state is said in words in a column of its own. A column
   * without one says a total under 0 in plain ink, too: there it is no worse than one over. */
  readonly tone?: ((row: R) => Tone | null) | undefined;
  /** What the line at the foot says of a cell besides its exact value: where it is from, what is wrong with it. */
  readonly about?: (row: R) => string | null;
  /** Its words open the row, as a link in a sheet does. */
  readonly opens?: boolean;
  /** Said in bold: what the eye should find first. */
  readonly strong?: boolean;
  readonly edit?: GridEdit<R>;
}

const GUTTER = 44;
const HEAD = 34;
/** Rows drawn past those in sight, either way. */
const SPARE = 8;
/** A figure of 13px semibold Inter, at most. */
const DIGIT = 8.4;
const TONE: Readonly<Record<Tone, string>> = {
  bad: "bg-bad-soft font-semibold text-bad",
  warn: "bg-warn-soft font-semibold text-warn",
  good: "font-semibold text-good",
};
/** A part of the grid by its role. It draws only the rows in sight, some of its columns over the others, so it can't be a
 * <table>; and the grid holds the focus and names the cell chosen, so no part of it takes it. */
function Part({ role, ...rest }: { role: "rowgroup" | "row" | "columnheader" | "rowheader" | "gridcell" } & ComponentProps<"div">) {
  return <div role={role} {...rest} />;
}

interface At {
  readonly line: number;
  readonly column: number;
}
interface Editing extends At {
  /** What was typed to begin it, in place of what the cell held. */
  readonly typed: string | null;
}
const box = (a: At, b: At) => ({
  top: Math.min(a.line, b.line),
  bottom: Math.max(a.line, b.line),
  left: Math.min(a.column, b.column),
  right: Math.max(a.column, b.column),
});

export interface GridProps<R> {
  readonly t: DesktopUi;
  readonly lang: Lang;
  /** What it is kept under on this computer. */
  readonly place: string;
  /** What it is a grid of, to a screen reader. */
  readonly label: string;
  /** The first `kept` stay where they are, at the left. */
  readonly columns: readonly GridColumn<R>[];
  readonly kept?: number;
  readonly rows: readonly R[];
  readonly rowKey: (row: R) => string;
  readonly rowName: (row: R) => string;
  readonly open: (row: R) => void;
  /** How it is seen until the person sets it otherwise. */
  readonly plain?: Partial<GridView>;
  /** The place's own filters, at the left over the grid. */
  readonly tools?: ReactNode;
  /** How many there are in all, where `rows` are already fewer. */
  readonly all?: number;
}

export function Grid<R>({ t, lang, place, label, columns, kept = 1, rows, rowKey, rowName, open, plain, tools, all }: GridProps<R>) {
  const w = t.grid;
  const id = useId();
  const kinds = useRef(columns);
  kinds.current = columns;
  const views = useGridView(place, plain, kinds);
  const { view, set } = views;
  const coarse = useRef(typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches).current;
  const rowHeight = coarse ? 44 : 34;

  const [folded, setFolded] = useState<ReadonlySet<string>>(new Set());
  const shown = useMemo(() => columnsIn(columns, view, kept), [columns, view, kept]);
  const left = useMemo(() => arrange(rows, columns, view), [rows, columns, view]);
  // Its export is of the rows still here, and says so.
  useEffect(() => {
    const filtered = columns.filter((c) => view.filters[c.key] !== undefined);
    if (filtered.length === 0) return;
    gridLeft(place, { rows: new Set(left.map(rowKey)), of: rows.length, by: filtered.map((c) => c.name) });
    return () => gridLeft(place, null);
  }, [place, columns, view.filters, left, rows, rowKey]);
  const by = columns.find((c) => c.key === view.group);
  const lines = useMemo(() => linesOf(left, by, folded), [left, by, folded]);

  // ── The cells chosen ──────────────────────────────────────────────────────────────────────────────────────────────
  const [chosen, setChosen] = useState<{ readonly at: At; readonly to: At }>({ at: { line: 0, column: 0 }, to: { line: 0, column: 0 } });
  const last = { line: lines.length - 1, column: shown.length - 1 };
  const within = (p: At): At => ({
    line: Math.max(-1, Math.min(p.line, last.line)),
    column: Math.max(0, Math.min(p.column, last.column)),
  });
  const at = within(chosen.at);
  const to = within(chosen.to);
  const range = box(at, to);
  const several = range.top !== range.bottom || range.left !== range.right;
  const [editing, setEditing] = useState<Editing | null>(null);
  const [panel, setPanel] = useState<string | null>(null);
  const [said, setSaid] = useState<string | null>(null);

  const scroller = useRef<HTMLDivElement>(null);
  const [box_, setBox] = useState({ top: 0, height: 600, width: 0 });
  useAboveKeyboard(scroller, editing !== null);
  const [roof, setRoof] = useState<number | null>(null);
  // As tall as the window leaves room for under it, so the page stands still and the rows move in the grid, as in a sheet.
  useLayoutEffect(() => {
    const el = scroller.current;
    const shell = el?.parentElement;
    if (!el || !shell) return;
    const measure = () => {
      setRoof(Math.round(shell.getBoundingClientRect().top + window.scrollY));
      setBox((was) => {
        const now = { top: el.scrollTop, height: el.clientHeight, width: el.clientWidth };
        return was.top === now.top && was.height === now.height && was.width === now.width ? was : now;
      });
    };
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    watch.observe(document.body);
    return () => watch.disconnect();
  }, []);

  const totals = useMemo(() => shown.map((c) => totalOf(c, left)), [shown, left]);
  // A figure is never cut short: a column of amounts is as wide as the longest in it, its total too, until it is set.
  const needs = useMemo(
    () =>
      new Map(
        columns
          .filter((c) => c.kind === "amount" && !c.cell)
          .map((c) => {
            const longest = rows.reduce((most, row) => {
              const value = c.value(row);
              return value === null ? most : Math.max(most, shownValue(lang, c, value).length);
            }, 0);
            const total = totalOf(c, rows);
            const short = total !== null && total.of < rows.length ? `${total.of}/${rows.length}`.length * 7 + 8 : 0;
            return [
              c.key,
              Math.ceil(Math.max(longest * DIGIT, total === null ? 0 : shownValue(lang, c, total.sum).length * DIGIT + short)) + 24,
            ];
          }),
      ),
    [columns, rows, lang],
  );
  const widths = useMemo(() => {
    const own = shown.map((c) => view.widths[c.key] ?? Math.max(c.width, needs.get(c.key) ?? 0));
    const spare = box_.width - GUTTER - own.reduce((a, b) => a + b, 0);
    const grows = shown.findIndex((c) => c.grow && view.widths[c.key] === undefined);
    return spare > 0 && grows >= 0 ? own.map((x, i) => (i === grows ? x + Math.min(spare, 220) : x)) : own;
  }, [shown, view.widths, box_.width, needs]);
  const lefts = useMemo(() => {
    let x = GUTTER;
    return widths.map((width) => {
      const here = x;
      x += width;
      return here;
    });
  }, [widths]);
  const whole = GUTTER + widths.reduce((a, b) => a + b, 0);
  const still = Math.min(kept, shown.length);
  const stillWidth = GUTTER + widths.slice(0, still).reduce((a, b) => a + b, 0);
  const adds = totals.some((x) => x !== null) && left.length > 1;

  /** Brings a cell into what is seen, clear of the head, the total and the columns that stay. */
  const show = (p: At) => {
    const el = scroller.current;
    if (!el) return;
    if (p.line >= 0) {
      const top = p.line * rowHeight;
      const room = el.clientHeight - HEAD - (adds ? rowHeight : 0);
      if (top < el.scrollTop) el.scrollTop = top;
      else if (top + rowHeight > el.scrollTop + room) el.scrollTop = top + rowHeight - room;
    }
    if (p.column >= still) {
      const x = lefts[p.column] ?? 0;
      const width = widths[p.column] ?? 0;
      if (x - stillWidth < el.scrollLeft) el.scrollLeft = x - stillWidth;
      else if (x + width > el.scrollLeft + el.clientWidth) el.scrollLeft = x + width - el.clientWidth;
    }
  };
  const choose = (p: At, extend = false) => {
    const next = within(p);
    setSaid(null);
    setChosen({ at: extend ? at : next, to: next });
    show(next);
  };
  const focus = () => scroller.current?.focus({ preventScroll: true });

  // The row chosen is followed where a sort, a filter or a change moves it.
  const followed = useRef<{ readonly row: string; readonly column: string } | null>(null);
  const line = lines[at.line];
  const column = shown[at.column];
  // biome-ignore lint/correctness/useExhaustiveDependencies: only where the rows or the columns are other ones; a cell the person chooses is what it is told by below.
  useLayoutEffect(() => {
    const was = followed.current;
    if (!was || several) return;
    const l = lines.findIndex((x) => x.kind === "row" && rowKey(x.row) === was.row);
    const c = shown.findIndex((x) => x.key === was.column);
    if (l < 0 || (l === at.line && c === at.column)) return;
    const next = { line: l, column: Math.max(0, c) };
    setChosen({ at: next, to: next });
  }, [lines, shown]);
  useEffect(() => {
    followed.current = line?.kind === "row" && column ? { row: rowKey(line.row), column: column.key } : null;
  });

  // ── Changing them ─────────────────────────────────────────────────────────────────────────────────────────────────
  const readAmount = useCallback(
    (text: string) => {
      const got = parseTypedNumber(text, lang, { whole: 15, decimals: 4, negative: true });
      return got.ok ? got.amount : null;
    },
    [lang],
  );
  const mayEdit = (c: GridColumn<R> | undefined, row: R) => c?.edit?.may(row) ?? false;
  const latest = useRef(rows);
  latest.current = rows;
  const rowNow = (key: string) => latest.current.find((r) => rowKey(r) === key);
  /** Several cells changed at once, with what each held: one ⌘Z takes them all back, as in Excel. */
  const block = useRef<readonly { readonly row: string; readonly column: GridColumn<R>; readonly was: string | null }[]>([]);
  const save = async (c: GridColumn<R>, row: R, value: string | null): Promise<string | null> => {
    if (value === c.value(row) || (value === null && !c.edit?.empty)) return null;
    block.current = [];
    const wrong = (await c.edit?.save(row, value)) ?? null;
    if (wrong) setSaid(wrong);
    return wrong;
  };
  /** Until the row says what was put in it: the next cell of the same row is changed on top of it, never instead of it. */
  const settled = async (key: string, c: GridColumn<R>, value: string | null) => {
    for (let n = 0; n < 50; n++) {
      const row = rowNow(key);
      if (!row || c.value(row) === value) return;
      await new Promise((done) => setTimeout(done, 8));
    }
  };
  const takeBack = async () => {
    const cells = block.current;
    block.current = [];
    for (const { row: key, column: c, was } of [...cells].reverse()) {
      const row = rowNow(key);
      if (!row || !mayEdit(c, row)) continue;
      if ((await save(c, row, was)) === null) await settled(key, c, was);
    }
    setSaid(fill(w.undone, { count: cells.length }));
  };
  const begin = (typed: string | null = null): boolean => {
    if (line?.kind !== "row" || !column) return false;
    if (!mayEdit(column, line.row)) return false;
    setSaid(null);
    setEditing({ ...at, typed });
    return true;
  };
  /** One text for each cell chosen, or a block from the first of them on. */
  const put = async (texts: readonly (readonly string[])[]) => {
    const first = texts[0]?.[0] ?? "";
    const one = texts.length === 1 && texts[0]?.length === 1;
    const held: { readonly row: string; readonly column: GridColumn<R>; readonly was: string | null }[] = [];
    let wrong: string | null = null;
    let not = 0;
    let unread: string | null = null;
    const height = one ? range.bottom - range.top + 1 : texts.length;
    for (let i = 0; i < height; i++) {
      const l = lines[range.top + i];
      if (l?.kind !== "row") continue;
      const cells = one ? Array<string>(range.right - range.left + 1).fill(first) : (texts[i] ?? []);
      for (const [j, text] of cells.entries()) {
        const c = shown[range.left + j];
        if (!c) continue;
        if (!mayEdit(c, l.row)) {
          not += 1;
          continue;
        }
        const value = typedValue(c, text, readAmount);
        if (value === undefined) {
          unread ??= fill(w.unreadable, { text, column: c.name });
          continue;
        }
        const key = rowKey(l.row);
        const row = rowNow(key);
        const was = row ? c.value(row) : value;
        if (!row || value === was || (value === null && !c.edit?.empty)) continue;
        const refused = await save(c, row, value);
        if (refused !== null) {
          wrong ??= refused;
          continue;
        }
        held.push({ row: key, column: c, was });
        await settled(key, c, value);
      }
    }
    const changed = held.length;
    // One is the page's own to take back, and says so at its foot.
    if (changed > 1) block.current = held;
    setSaid(
      [
        wrong,
        changed === 0 ? null : changed === 1 ? w.pastedOne : fill(w.pasted, { count: changed }),
        not === 0 ? null : fill(w.skipped, { count: not }),
        unread,
      ]
        .filter(Boolean)
        .join(" · ") || null,
    );
  };
  const copied = (): string => {
    const out: string[] = [];
    for (let l = Math.max(0, range.top); l <= range.bottom; l++) {
      const from = lines[l];
      if (!from) continue;
      out.push(
        from.kind === "row"
          ? shown
              .slice(range.left, range.right + 1)
              .map((c) => copiedText(c, lang, from.row).replace(/[\t\n]+/g, " "))
              .join("\t")
          : groupName(by, from.value, lang, w.empty),
      );
    }
    const cells = (range.bottom - Math.max(0, range.top) + 1) * (range.right - range.left + 1);
    setSaid(cells === 1 ? w.copiedOne : fill(w.copied, { count: cells }));
    return out.join("\n");
  };
  const fold = (value: string) =>
    setFolded((was) => {
      const now = new Set(was);
      if (!now.delete(value)) now.add(value);
      return now;
    });

  const keys = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget || e.nativeEvent.isComposing) return;
    const held = MAC ? e.metaKey : e.ctrlKey;
    const from = e.shiftKey ? to : at;
    const go = (p: At) => {
      e.preventDefault();
      choose(p, e.shiftKey);
    };
    const page = Math.max(1, Math.floor((box_.height - HEAD) / rowHeight) - 2);
    switch (e.key) {
      case "ArrowDown":
        if (e.altKey || (at.line < 0 && !held)) {
          if (e.altKey && column) {
            e.preventDefault();
            return setPanel(column.key);
          }
        }
        return go({ ...from, line: held ? last.line : from.line + 1 });
      case "ArrowUp":
        // The head is the line over the first, for the keyboard: never part of a range.
        return go({ ...from, line: held ? 0 : Math.max(e.shiftKey ? 0 : -1, from.line - 1) });
      case "ArrowLeft":
        if (line?.kind === "group" && !line.folded) {
          e.preventDefault();
          return fold(line.value);
        }
        return go({ ...from, column: held ? 0 : from.column - 1 });
      case "ArrowRight":
        if (line?.kind === "group" && line.folded) {
          e.preventDefault();
          return fold(line.value);
        }
        return go({ ...from, column: held ? last.column : from.column + 1 });
      case "Home":
        return go({ line: held ? 0 : from.line, column: 0 });
      case "End":
        return go({ line: held ? last.line : from.line, column: last.column });
      case "PageDown":
        return go({ ...from, line: from.line + page });
      case "PageUp":
        return go({ ...from, line: Math.max(0, from.line - page) });
      case "Escape":
        if (several) {
          e.preventDefault();
          choose(at);
        }
        return;
      case "Enter":
      case "F2":
        e.preventDefault();
        if (at.line < 0 && column) return setPanel(column.key);
        if (line?.kind === "group") return fold(line.value);
        if (line?.kind !== "row") return;
        if (e.key === "Enter" && held) return open(line.row);
        if (begin()) return;
        if (e.key === "Enter") return open(line.row);
        if (column) setSaid(fill(w.locked, { column: column.name }));
        return;
      case " ":
        e.preventDefault();
        if (line?.kind === "group") return fold(line.value);
        // Excel's own: the row with Shift, the column with Ctrl.
        if (e.shiftKey) return setChosen({ at: { line: at.line, column: 0 }, to: { line: to.line, column: last.column } });
        if (e.ctrlKey) return setChosen({ at: { line: 0, column: at.column }, to: { line: last.line, column: to.column } });
        if (line?.kind === "row" && !begin()) open(line.row);
        return;
      case "Delete":
      case "Backspace":
        e.preventDefault();
        void put([[""]]);
        return;
    }
    if (held && !e.altKey && e.key.toLowerCase() === "a") {
      e.preventDefault();
      setChosen({ at: { line: 0, column: 0 }, to: last });
      return;
    }
    if (held && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "z" && block.current.length > 0) {
      e.preventDefault();
      void takeBack();
      return;
    }
    // Down through what is chosen, as Ctrl+D fills in Excel.
    if (held && !e.altKey && e.key.toLowerCase() === "d" && range.bottom > range.top && line?.kind === "row") {
      e.preventDefault();
      const top = lines[range.top];
      if (top?.kind !== "row") return;
      const texts = shown.slice(range.left, range.right + 1).map((c) => copiedText(c, lang, top.row));
      void put(Array<string[]>(range.bottom - range.top + 1).fill(texts));
      return;
    }
    // Typing begins the change, with what was typed.
    if (e.key.length === 1 && !e.metaKey && !e.ctrlKey && !e.altKey) {
      if (begin(e.key)) e.preventDefault();
      else if (line?.kind === "row" && column) setSaid(fill(w.locked, { column: column.name }));
    }
  };
  const copy = (e: ClipboardEvent) => {
    if (e.target !== scroller.current) return;
    e.preventDefault();
    e.clipboardData.setData("text/plain", copied());
  };
  const paste = (e: ClipboardEvent) => {
    if (e.target !== scroller.current) return;
    e.preventDefault();
    const text = e.clipboardData.getData("text/plain").replace(/\r\n?/g, "\n").replace(/\n$/, "");
    void put(text.split("\n").map((l) => l.split("\t")));
  };

  // ── The pointer ───────────────────────────────────────────────────────────────────────────────────────────────────
  const drags = useRef(false);
  /** Whether the press under way is a finger's. Safari's click after it says "mouse". */
  const finger = useRef(false);
  const cellAt = (target: EventTarget | null): At | null => {
    const cell = target instanceof Element ? target.closest<HTMLElement>("[data-line]") : null;
    if (!cell || !scroller.current?.contains(cell)) return null;
    return { line: Number(cell.dataset.line), column: Number(cell.dataset.column ?? 0) };
  };
  const down = (e: PointerEvent<HTMLDivElement>) => {
    finger.current = e.pointerType === "touch";
    if (e.button !== 0 || e.pointerType === "touch" || (e.target as Element).closest("input, [data-own]")) return;
    const p = cellAt(e.target);
    if (!p || p.line < 0) return;
    e.preventDefault();
    focus();
    if ((e.target as HTMLElement).closest("[data-gutter]")) {
      setSaid(null);
      setChosen({ at: { line: e.shiftKey ? at.line : p.line, column: 0 }, to: { line: p.line, column: last.column } });
      return;
    }
    drags.current = true;
    choose(p, e.shiftKey);
  };
  const move = (e: PointerEvent<HTMLDivElement>) => {
    if (!drags.current) return;
    if (e.buttons === 0) {
      drags.current = false;
      return;
    }
    const p = cellAt(document.elementFromPoint(e.clientX, e.clientY));
    if (p && p.line >= 0 && (p.line !== to.line || p.column !== to.column)) {
      setChosen({ at, to: p });
      show(p);
    }
  };
  const press = (e: MouseEvent<HTMLDivElement>) => {
    drags.current = false;
    if ((e.target as Element).closest("input, [data-own]")) return;
    const p = cellAt(e.target);
    if (!p || p.line < 0) return;
    const l = lines[p.line];
    if (l?.kind === "group") return fold(l.value);
    if (l?.kind !== "row" || e.shiftKey) return;
    // The name is a link, as one in a sheet is: its words open the row, the rest of the cell chooses it.
    if ((e.target as Element).closest("[data-opens]")) return open(l.row);
    const touch = finger.current;
    const again = p.line === at.line && p.column === at.column && !several;
    if (touch) {
      focus();
      choose(p);
    }
    if (e.detail === 2 || (touch && again)) {
      if (mayEdit(shown[p.column], l.row)) setEditing({ ...p, typed: null });
      else open(l.row);
    }
  };

  // On paper every row is in sight, and no cell is chosen.
  const printing = usePrinting();
  const from = printing ? 0 : Math.max(0, Math.floor(box_.top / rowHeight) - SPARE);
  const until = printing ? lines.length : Math.min(lines.length, Math.ceil((box_.top + box_.height) / rowHeight) + SPARE);
  const stats = several
    ? chosenStats(
        shown.slice(range.left, range.right + 1),
        lines.slice(Math.max(0, range.top), range.bottom + 1).flatMap((l) => (l.kind === "row" ? [l.row] : [])),
      )
    : null;
  const total = all ?? rows.length;

  return (
    <section
      aria-label={label}
      data-grid={place}
      className="panel data-grid flex min-w-0 flex-col overflow-clip"
      style={{ maxHeight: roof === null ? undefined : `max(340px, calc(100dvh - ${roof}px - 20px))` }}
    >
      <GridTools t={t} lang={lang} columns={columns} kept={kept} rows={rows} views={views} back={focus}>
        {tools}
      </GridTools>
      {/* biome-ignore lint/a11y/useSemanticElements: it draws only the rows in sight, so it can't be a <table>; it holds the focus and names the cell. */}
      <div
        ref={scroller}
        role="grid"
        tabIndex={0}
        aria-label={fill(w.grid, { place: label })}
        aria-rowcount={lines.length + 1 + (adds ? 1 : 0)}
        aria-colcount={shown.length + 1}
        aria-multiselectable="true"
        aria-activedescendant={lines.length > 0 || at.line < 0 ? cellId(id, to.line, to.column) : undefined}
        onScroll={(e) => {
          const { scrollTop, clientHeight, clientWidth } = e.currentTarget;
          setBox({ top: scrollTop, height: clientHeight, width: clientWidth });
        }}
        onKeyDown={keys}
        onCopy={copy}
        onPaste={paste}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={() => {
          drags.current = false;
        }}
        onClick={press}
        className="grid-scroll group/grid relative min-h-0 flex-1 select-none overflow-auto overscroll-x-contain border-line border-t outline-none"
      >
        <Part role="rowgroup" className="sticky top-0 z-[3]" style={{ width: whole, minWidth: "100%" }}>
          <Part role="row" aria-rowindex={1} className="flex border-line border-b bg-[var(--grid-head)]" style={{ height: HEAD }}>
            <Part role="columnheader" aria-colindex={1} className={cn(GUTTER_CELL, "z-[2] bg-[var(--grid-head)]")}>
              <button
                type="button"
                tabIndex={-1}
                aria-label={w.everyRow}
                title={w.everyRow}
                className="absolute inset-0 cursor-pointer border-0 bg-transparent"
                onClick={() => {
                  focus();
                  setChosen({ at: { line: 0, column: 0 }, to: last });
                }}
              />
            </Part>
            {shown.map((c, i) => (
              <Head
                key={c.key}
                t={t}
                lang={lang}
                id={cellId(id, -1, i)}
                column={c}
                index={i}
                width={widths[i] ?? c.width}
                left={i < still ? lefts[i] : undefined}
                edge={i === still - 1}
                view={view}
                lit={!printing && (at.line < 0 ? at.column === i : i >= range.left && i <= range.right)}
                current={at.line < 0 && at.column === i}
                open={panel === c.key}
                setOpen={(o) => {
                  setPanel(o ? c.key : null);
                  if (o) setChosen({ at: { line: -1, column: i }, to: { line: -1, column: i } });
                  else focus();
                }}
                resize={(width) => set({ ...view, widths: { ...view.widths, [c.key]: width } })}
                fit={() => fitWidth(scroller.current, i)}
                drop={i < still ? null : (before) => set({ ...view, order: movedColumn(orderOf(columns, view, kept), c.key, before) })}
              >
                <ColumnPanel
                  t={t}
                  lang={lang}
                  column={c}
                  columns={columns}
                  rows={rows}
                  view={view}
                  set={set}
                  still={i < still}
                  move={(by_) => {
                    const all_ = orderOf(columns, view, kept);
                    const seen = shown.slice(still).map((x) => x.key);
                    const j = seen.indexOf(c.key);
                    const beside = seen[j + by_];
                    if (beside === undefined) return;
                    set({ ...view, order: movedColumn(all_, c.key, by_ < 0 ? beside : (seen[j + 2] ?? null)) });
                  }}
                  close={() => {
                    setPanel(null);
                    focus();
                  }}
                />
              </Head>
            ))}
            <div aria-hidden="true" className="min-w-0 flex-1" />
          </Part>
        </Part>
        <Part role="rowgroup" style={{ width: whole, minWidth: "100%" }}>
          <div aria-hidden="true" style={{ height: from * rowHeight }} />
          {lines.slice(from, until).map((l, i) => {
            const n = from + i;
            const inside = !printing && n >= range.top && n <= range.bottom;
            return l.kind === "group" ? (
              <GroupRow
                key={`group ${l.value}`}
                id={id}
                n={n}
                line={l}
                name={groupName(by, l.value, lang, w.empty)}
                shown={shown}
                widths={widths}
                stillWidth={stillWidth}
                still={still}
                height={rowHeight}
                lang={lang}
                current={inside}
              />
            ) : (
              <Row
                key={rowKey(l.row)}
                id={id}
                n={n}
                line={l}
                name={rowName(l.row)}
                t={t}
                lang={lang}
                shown={shown}
                widths={widths}
                lefts={lefts}
                still={still}
                height={rowHeight}
                from={inside ? range.left : -1}
                to={inside ? range.right : -1}
                first={n === range.top}
                last={n === range.bottom}
                current={!printing && n === at.line ? at.column : -1}
                several={several}
                editing={editing?.line === n ? editing : null}
                open={open}
                done={async (value, then) => {
                  const c = shown[editing?.column ?? -1];
                  setEditing(null);
                  focus();
                  if (then === "down") choose({ line: Math.min(last.line, n + 1), column: at.column });
                  if (then === "right") choose({ line: n, column: at.column + 1 });
                  if (then === "left") choose({ line: n, column: at.column - 1 });
                  if (c && value !== undefined) await save(c, l.row, value);
                }}
                wrong={(text) => setSaid(fill(w.unreadable, { text, column: shown[editing?.column ?? -1]?.name ?? "" }))}
                read={readAmount}
              />
            );
          })}
          <div aria-hidden="true" style={{ height: Math.max(0, lines.length - until) * rowHeight }} />
          {lines.length === 0 ? (
            <Part
              role="row"
              className="sticky left-0 flex h-[120px] items-center justify-center gap-2 text-body text-ink-3"
              style={{ width: box_.width || undefined }}
            >
              <Part role="gridcell">
                {w.none}{" "}
                {Object.keys(view.filters).length > 0 ? (
                  <Button type="button" variant="link" size="sm" data-own="" onClick={() => set({ ...view, filters: {} })}>
                    {w.clearAll}
                  </Button>
                ) : null}
              </Part>
            </Part>
          ) : null}
        </Part>
        {adds ? (
          <Part role="rowgroup" className="sticky bottom-0 z-[3]" style={{ width: whole, minWidth: "100%" }}>
            <Part
              role="row"
              aria-rowindex={lines.length + 2}
              className="grid-total flex border-line-strong border-t bg-[var(--grid-head)] font-semibold text-body text-ink tabular-nums"
              style={{ height: rowHeight }}
            >
              <Part role="rowheader" className={cn(GUTTER_CELL, "z-[1] bg-[var(--grid-head)]")}>
                <span aria-hidden="true">Σ</span>
                <span className="sr-only">{w.total}</span>
              </Part>
              {shown.map((c, i) => {
                const sum = totals[i];
                const short = sum && sum.of < left.length ? fill(w.totalOf, { of: sum.of, all: left.length }) : null;
                return (
                  <Part
                    key={c.key}
                    role="gridcell"
                    title={short ?? undefined}
                    className={cn(CELL, "justify-end gap-2", i < still && "sticky z-[1] bg-[var(--grid-head)]", i === still - 1 && EDGE)}
                    style={{ width: widths[i], left: i < still ? lefts[i] : undefined }}
                  >
                    {sum ? (
                      <>
                        {short ? (
                          <span className="font-normal text-ink-3 text-note">
                            <span aria-hidden="true">
                              {sum.of}/{left.length}
                            </span>
                            <span className="sr-only">{short}: </span>
                          </span>
                        ) : null}
                        <span className={cn("truncate", c.tone && sum.sum.startsWith("-") && "text-bad")}>
                          {shownValue(lang, c, sum.sum)}
                        </span>
                      </>
                    ) : null}
                  </Part>
                );
              })}
              <div aria-hidden="true" className="min-w-0 flex-1" />
            </Part>
          </Part>
        ) : null}
      </div>
      <footer className="grid-foot flex min-h-8 items-center gap-x-5 border-line border-t bg-[var(--grid-head)] px-3.5 text-ink-2 text-note tabular-nums">
        <span className="shrink-0 text-ink-3">
          {left.length < total
            ? fill(w.rowsOf, { shown: left.length, all: total })
            : total === 1
              ? w.rowsOne
              : fill(w.rows, { count: total })}
        </span>
        {/* The cell chosen, exactly and where it is from, as Excel's own line over a sheet says it. */}
        <span className="grid-cell-says min-w-0 flex-1 truncate" aria-hidden={said === null ? "true" : undefined}>
          {said === null && !several && line?.kind === "row" && column ? <CellSays lang={lang} column={column} row={line.row} /> : null}
        </span>
        <span role="status" className="grid-stats flex shrink-0 items-center gap-x-4">
          {said ??
            (stats
              ? [
                  [w.average, stats.numbers > 1 ? stats.average : null],
                  [w.least, stats.numbers > 1 ? stats.least : null],
                  [w.most, stats.numbers > 1 ? stats.most : null],
                  [w.count, stats.filled] as const,
                  [w.sum, stats.numbers > 0 ? stats.sum : null],
                ].flatMap(([name, value]) =>
                  value === null || value === undefined
                    ? []
                    : [
                        <span key={name} className={cn("whitespace-nowrap", name === w.sum && "font-semibold text-ink")}>
                          <span className={name === w.sum ? undefined : "text-ink-3"}>{name}</span>{" "}
                          {typeof value === "number" ? value : shownValue(lang, { kind: stats.kind ?? "amount" }, value)}
                        </span>,
                      ],
                )
              : null)}
        </span>
      </footer>
    </section>
  );
}

/** Every column that may move, in the order they stand now, hidden ones too. */
const orderOf = <C extends { readonly key: string }>(columns: readonly C[], view: GridView, kept: number): string[] =>
  columnsIn(columns, { order: view.order, hidden: [] }, kept)
    .slice(kept)
    .map((c) => c.key);

const cellId = (id: string, line: number, column: number) => `${id}-${line}-${column}`;
const CELL = "grid-cell relative flex shrink-0 items-center overflow-hidden border-line border-r px-2.5";
const EDGE = "border-line-strong";
const GUTTER_CELL =
  "grid-gutter sticky left-0 flex w-[44px] shrink-0 items-center justify-center border-line border-r text-ink-3 text-note tabular-nums";

/** The width a column's cells and head want, as a double press on its edge gives it in Excel. */
function fitWidth(root: HTMLElement | null, column: number): number | null {
  const cells = [...(root?.querySelectorAll<HTMLElement>(`[data-column="${column}"]`) ?? [])];
  const wants = cells.map((cell) => {
    const range = document.createRange();
    range.selectNodeContents(cell);
    // A cell cut short holds words wider than it: what they would take is their own box's.
    const cut = [...cell.querySelectorAll<HTMLElement>(".truncate")].reduce((a, x) => a + Math.max(0, x.scrollWidth - x.clientWidth), 0);
    return range.getBoundingClientRect().width + cut + 24;
  });
  return wants.length === 0 ? null : Math.round(Math.min(WIDEST, Math.max(NARROWEST, ...wants)));
}

function CellSays<R>({ lang, column, row }: { lang: Lang; column: GridColumn<R>; row: R }) {
  const value = column.value(row);
  const about = column.about?.(row) ?? null;
  return (
    <>
      <span className="text-ink-3">{column.name}</span>
      {value === null ? null : <span className="ml-2 text-ink">{shownValue(lang, column, value, true)}</span>}
      {about === null ? null : <span className="ml-2 text-ink-2">{about}</span>}
    </>
  );
}

// ── The head ────────────────────────────────────────────────────────────────────────────────────────────────────────

function Head<R>({
  t,
  id,
  column,
  index,
  width,
  left,
  edge,
  view,
  lit,
  current,
  open,
  setOpen,
  resize,
  fit,
  drop,
  children,
}: {
  t: DesktopUi;
  lang: Lang;
  id: string;
  column: GridColumn<R>;
  index: number;
  width: number;
  left: number | undefined;
  edge: boolean;
  view: GridView;
  lit: boolean;
  current: boolean;
  open: boolean;
  setOpen: (open: boolean) => void;
  resize: (width: number) => void;
  fit: () => number | null;
  /** Moves it before another column, or last; null for one that stays. */
  drop: ((before: string | null) => void) | null;
  children: ReactNode;
}) {
  const sorted = view.sort?.key === column.key ? view.sort : null;
  const filtered = view.filters[column.key] !== undefined;
  /** Its edge dragged: the width under way, kept once it is let go. */
  const [pulled, setPulled] = useState<number | null>(null);
  const [carried, setCarried] = useState(0);
  const moved = useRef(false);
  const begin = (e: PointerEvent<HTMLElement>, on: (dx: number, x: number) => void, end: (dx: number, x: number) => void) => {
    const start = e.clientX;
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    const go = (m: globalThis.PointerEvent) => on(m.clientX - start, m.clientX);
    const stop = (m: globalThis.PointerEvent) => {
      el.removeEventListener("pointermove", go);
      el.removeEventListener("pointerup", stop);
      el.removeEventListener("pointercancel", stop);
      end(m.type === "pointercancel" ? 0 : m.clientX - start, m.clientX);
    };
    el.addEventListener("pointermove", go);
    el.addEventListener("pointerup", stop);
    el.addEventListener("pointercancel", stop);
  };
  const sized = (dx: number) => Math.min(WIDEST, Math.max(NARROWEST, width + dx));
  return (
    <Part
      role="columnheader"
      id={id}
      aria-colindex={index + 2}
      aria-sort={sorted ? (sorted.descending ? "descending" : "ascending") : undefined}
      data-line={-1}
      data-column={index}
      data-key={column.key}
      data-current={current || undefined}
      className={cn(
        "grid-head group/head relative flex shrink-0 items-stretch border-line border-r bg-[var(--grid-head)] text-ink-2 text-note",
        left !== undefined && "sticky z-[2]",
        edge && EDGE,
        lit && "bg-[var(--grid-lit)] text-ink",
        carried !== 0 && "z-[4] opacity-80 shadow-[var(--shadow)]",
      )}
      style={{ width: pulled ?? width, left, transform: carried === 0 ? undefined : `translateX(${carried}px)` }}
    >
      <Popover.Root open={open} onOpenChange={setOpen}>
        <Popover.Trigger asChild>
          <button
            type="button"
            tabIndex={-1}
            data-own=""
            aria-label={fill(t.grid.menu, { column: column.name })}
            title={column.name}
            className={cn(
              "flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 border-0 bg-transparent px-2.5 text-inherit hover:bg-hover hover:text-ink aria-expanded:bg-hover aria-expanded:text-ink",
              isNumber(column) && "flex-row-reverse",
            )}
            onPointerDown={(e) => {
              moved.current = false;
              if (!drop || e.button !== 0 || e.pointerType === "touch") return;
              const cells = [...(e.currentTarget.closest("[role=row]")?.querySelectorAll<HTMLElement>("[data-key]") ?? [])];
              begin(
                e,
                (dx) => {
                  if (Math.abs(dx) < 6 && !moved.current) return;
                  moved.current = true;
                  setCarried(dx);
                },
                (_, x) => {
                  setCarried(0);
                  if (!moved.current) return;
                  // Before the first column whose middle is to the right of where it was let go.
                  const others = cells.filter((c) => c.dataset.key !== column.key && getComputedStyle(c).position !== "sticky");
                  const before = others.find((c) => {
                    const r = c.getBoundingClientRect();
                    return x < r.left + r.width / 2;
                  });
                  drop(before?.dataset.key ?? null);
                },
              );
            }}
            onClickCapture={(e) => {
              if (!moved.current) return;
              // Let go of after being carried: no press.
              e.preventDefault();
              e.stopPropagation();
              moved.current = false;
            }}
          >
            <span className={cn("min-w-0 truncate", (sorted || filtered) && "font-semibold text-ink")}>{column.name}</span>
            {sorted ? <Icon name={sorted.descending ? "sortDown" : "sortUp"} size={14} className="text-[var(--accent)]" /> : null}
            {filtered ? <Icon name="filter" size={13} className="text-[var(--accent)]" /> : null}
            <Icon
              name="down"
              size={13}
              className={cn("opacity-0 group-hover/head:opacity-60", !isNumber(column) && "ml-auto", isNumber(column) && "mr-auto")}
            />
          </button>
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Content
            align="start"
            sideOffset={4}
            collisionPadding={12}
            aria-label={fill(t.grid.menu, { column: column.name })}
            className="z-50 w-[256px] rounded-lg border liquid p-1 text-popover-foreground outline-none pointer-coarse:w-[300px]"
            onCloseAutoFocus={(e) => e.preventDefault()}
            {...OWN}
          >
            {children}
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>
      {/* Its edge: pulled for another width, pressed twice for the one its cells want. The width is a look, never needed to
          read or do anything. */}
      <span
        aria-hidden="true"
        data-own=""
        title={fill(t.grid.resize, { column: column.name })}
        className="absolute inset-y-0 -right-px z-[1] w-[7px] cursor-col-resize touch-none hover:bg-[var(--accent)]"
        onPointerDown={(e) => {
          e.stopPropagation();
          begin(
            e,
            (dx) => setPulled(sized(dx)),
            (dx) => {
              setPulled(null);
              if (dx !== 0) resize(sized(dx));
            },
          );
        }}
        onDoubleClick={() => {
          const wants = fit();
          if (wants !== null) resize(wants);
        }}
      />
    </Part>
  );
}

// ── The rows ────────────────────────────────────────────────────────────────────────────────────────────────────────

function GroupRow<R>({
  id,
  n,
  line,
  name,
  shown,
  widths,
  stillWidth,
  still,
  height,
  lang,
  current,
}: {
  id: string;
  n: number;
  line: Extract<Line<R>, { kind: "group" }>;
  name: string;
  shown: readonly GridColumn<R>[];
  widths: readonly number[];
  stillWidth: number;
  still: number;
  height: number;
  lang: Lang;
  current: boolean;
}) {
  const totals = useMemo(() => shown.map((c) => totalOf(c, line.rows)), [shown, line.rows]);
  return (
    <Part
      role="row"
      aria-rowindex={n + 2}
      data-group={line.value}
      className="grid-group flex cursor-pointer border-line border-b bg-[var(--grid-head)] text-body"
      style={{ height }}
    >
      <Part
        role="gridcell"
        id={cellId(id, n, 0)}
        aria-colindex={1}
        aria-colspan={still + 1}
        aria-expanded={!line.folded}
        data-line={n}
        data-column={0}
        className={cn(
          "sticky left-0 z-[1] flex shrink-0 items-center gap-2 overflow-hidden bg-[var(--grid-head)] pl-3.5 font-semibold text-ink",
          current && "outline-2 outline-[var(--rim)] -outline-offset-2 group-focus/grid:outline-[var(--accent)]",
        )}
        style={{ width: stillWidth }}
      >
        <Icon name={line.folded ? "forward" : "down"} size={14} className="text-ink-3" />
        <span className="truncate">{name}</span>
        <span className="font-normal text-ink-3 tabular-nums">{line.rows.length}</span>
      </Part>
      {shown.slice(still).map((c, i) => {
        const sum = totals[i + still];
        return (
          <Part
            key={c.key}
            role="gridcell"
            id={cellId(id, n, i + still)}
            aria-colindex={i + still + 2}
            data-line={n}
            data-column={i + still}
            className={cn(CELL, "justify-end border-r-transparent font-medium text-ink-2 tabular-nums")}
            style={{ width: widths[i + still] }}
          >
            {sum ? (
              <span className={cn("truncate", c.tone && sum.sum.startsWith("-") && "text-bad")}>{shownValue(lang, c, sum.sum)}</span>
            ) : null}
          </Part>
        );
      })}
    </Part>
  );
}

interface RowProps<R> {
  readonly id: string;
  readonly n: number;
  readonly line: Extract<Line<R>, { kind: "row" }>;
  readonly name: string;
  readonly t: DesktopUi;
  readonly lang: Lang;
  readonly shown: readonly GridColumn<R>[];
  readonly widths: readonly number[];
  readonly lefts: readonly number[];
  readonly still: number;
  readonly height: number;
  /** The columns of it chosen; −1: none. */
  readonly from: number;
  readonly to: number;
  readonly first: boolean;
  readonly last: boolean;
  /** The column of the one cell the arrows move, where it is on this row. */
  readonly current: number;
  readonly several: boolean;
  readonly editing: Editing | null;
  readonly open: (row: R) => void;
  readonly done: (value: string | null | undefined, then?: "down" | "right" | "left") => void;
  readonly wrong: (text: string) => void;
  readonly read: (text: string) => string | null;
}

function RowOf<R>({
  id,
  n,
  line,
  name,
  t,
  lang,
  shown,
  widths,
  lefts,
  still,
  height,
  from,
  to,
  first,
  last,
  current,
  several,
  editing,
  open,
  done,
  wrong,
  read,
}: RowProps<R>) {
  const { row } = line;
  const chosen = from >= 0;
  return (
    <Part
      role="row"
      aria-rowindex={n + 2}
      data-row={name}
      className="grid-row group/row flex border-line border-b text-body"
      style={{ height }}
    >
      <Part
        role="rowheader"
        aria-colindex={1}
        aria-label={fill(t.grid.row, { n: line.number })}
        data-line={n}
        data-gutter=""
        className={cn(GUTTER_CELL, "z-[1] bg-[var(--grid-head)]", chosen && "bg-[var(--grid-lit)] text-ink")}
      >
        <span className="group-hover/row:invisible pointer-coarse:group-hover/row:visible">{line.number}</span>
        {/* The way to it from any column, for the pointer; Enter and the name's own words are the others. */}
        <button
          type="button"
          tabIndex={-1}
          data-own=""
          aria-label={fill(t.grid.openRow, { name })}
          title={fill(t.grid.openRow, { name })}
          onClick={() => open(row)}
          className="invisible absolute inset-1 grid cursor-pointer place-items-center rounded-md border-0 bg-transparent text-ink-2 hover:bg-hover hover:text-ink group-hover/row:visible pointer-coarse:hidden"
        >
          <Icon name="forward" size={15} />
        </button>
      </Part>
      {shown.map((c, i) => {
        const value = c.value(row);
        const tone = c.tone?.(row) ?? null;
        const inside = i >= from && i <= to;
        const here = i === current;
        const edits = editing?.column === i ? editing : null;
        const text = value === null ? "" : shownValue(lang, c, value);
        const body = c.cell ? c.cell(row) : text === "" ? null : <span className="truncate">{text}</span>;
        return (
          <Part
            key={c.key}
            role="gridcell"
            id={cellId(id, n, i)}
            aria-colindex={i + 2}
            aria-selected={inside}
            aria-readonly={!c.edit?.may(row)}
            data-line={n}
            data-column={i}
            data-field={c.key}
            data-current={here || undefined}
            className={cn(
              CELL,
              "gap-1.5 bg-[var(--surface)] text-ink-2 group-hover/row:bg-[var(--grid-hover)]",
              isNumber(c) && "justify-end text-right text-ink tabular-nums",
              c.strong && "font-semibold text-ink",
              i < still && "sticky z-[1]",
              i === still - 1 && EDGE,
            )}
            style={{ width: widths[i], left: i < still ? lefts[i] : undefined }}
          >
            {tone === null ? null : <span aria-hidden="true" className={cn("absolute inset-0", TONE[tone], "font-normal")} />}
            {/* Over the cell, so its own colour is still seen under it. */}
            {inside && several ? (
              <span
                aria-hidden="true"
                className={cn(
                  "pointer-events-none absolute inset-0 z-[1] border-[var(--accent)] bg-[var(--accent-soft)]",
                  first && "border-t-[1.5px]",
                  last && "border-b-[1.5px]",
                  i === from && "border-l-[1.5px]",
                  i === to && "border-r-[1.5px]",
                )}
              />
            ) : null}
            {here ? (
              <span
                aria-hidden="true"
                className="grid-chosen pointer-events-none absolute inset-0 z-[2] border-2 border-[var(--rim)] group-focus/grid:border-[var(--accent)] forced-colors:border-[Highlight]"
              />
            ) : null}
            {edits && c.kind !== "choice" ? (
              <CellInput column={c} lang={lang} value={value} typed={edits.typed} done={done} wrong={wrong} read={read} />
            ) : c.opens ? (
              <span className="relative flex min-w-0 items-center gap-2">
                {/* The press is the grid's (data-opens), and Enter opens the row. */}
                <span
                  data-opens=""
                  title={text}
                  className="flex min-w-0 cursor-pointer items-center gap-2 underline-offset-[3px] hover:underline"
                >
                  {body}
                </span>
              </span>
            ) : (
              <span
                className={cn(
                  "relative flex min-w-0 items-center gap-1.5",
                  !isNumber(c) && c.cell && "w-full",
                  isNumber(c) && c.cell && "w-full justify-end",
                  tone && [TONE[tone], "bg-transparent"],
                )}
              >
                {body}
              </span>
            )}
            {edits && c.kind === "choice" ? (
              <GridChoices t={t} column={c} value={value} typed={edits.typed} empty={c.edit?.empty ?? false} done={done} />
            ) : null}
            {/* That it can be changed, where the pointer is. */}
            {c.edit?.may(row) && c.kind === "choice" && !edits ? (
              <Icon
                name="down"
                size={13}
                className="pointer-events-none relative ml-auto text-ink-3 opacity-0 group-hover/row:opacity-100"
              />
            ) : null}
          </Part>
        );
      })}
      <div aria-hidden="true" className="min-w-0 flex-1 bg-[var(--surface)] group-hover/row:bg-[var(--grid-hover)]" />
    </Part>
  );
}
// Drawn again only where something of it is another: its functions are the grid's own each time, and do the same.
const SAME: readonly (keyof RowProps<never>)[] = [
  "id",
  "n",
  "line",
  "name",
  "t",
  "lang",
  "shown",
  "widths",
  "lefts",
  "still",
  "height",
  "from",
  "to",
  "first",
  "last",
  "current",
  "several",
  "editing",
];
const Row = memo(RowOf, (a, b) => a.editing === null && b.editing === null && SAME.every((k) => a[k] === b[k])) as typeof RowOf;

/** A cell being typed in, where it stands. */
function CellInput<R>({
  column,
  lang,
  value,
  typed,
  done,
  wrong,
  read,
}: {
  column: GridColumn<R>;
  lang: Lang;
  value: string | null;
  typed: string | null;
  done: RowProps<R>["done"];
  wrong: (text: string) => void;
  read: (text: string) => string | null;
}) {
  const field = useRef<HTMLInputElement>(null);
  const over = useRef(false);
  const date = column.kind === "date";
  const held = value === null ? "" : isNumber(column) ? (lang === "da" ? value.replace(".", ",") : value) : value;
  useEffect(() => {
    const el = field.current;
    el?.focus({ preventScroll: true });
    if (typed === null && !date) el?.select();
  }, [typed, date]);
  const finish = (then?: "down" | "right" | "left") => {
    const el = field.current;
    if (over.current || !el) return;
    const got = typedValue(column, el.value, read);
    // A day half written is no day, and says nothing of itself.
    if (got === undefined || (date && el.validity.badInput)) {
      wrong(el.value);
      el.select();
      return;
    }
    over.current = true;
    done(got, then);
  };
  const props: ComponentProps<"input"> = date
    ? { type: "date", defaultValue: held }
    : {
        type: "text",
        defaultValue: typed ?? held,
        inputMode: isNumber(column) ? "decimal" : "text",
        autoComplete: "off",
        spellCheck: false,
      };
  return (
    <input
      ref={field}
      {...props}
      aria-label={column.name}
      className={cn(
        "absolute inset-0 z-[3] w-full border-2 border-[var(--accent)] bg-[var(--surface)] px-2 text-body text-ink outline-none pointer-coarse:text-[16px]",
        isNumber(column) && "text-right tabular-nums",
      )}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.nativeEvent.isComposing) return;
        if (e.key === "Enter" || e.key === "Tab") {
          e.preventDefault();
          finish(e.key === "Enter" ? "down" : e.shiftKey ? "left" : "right");
        } else if (e.key === "Escape") {
          e.preventDefault();
          over.current = true;
          done(undefined);
        }
      }}
      onCopy={stop}
      onPaste={stop}
      onBlur={() => finish()}
    />
  );
}
