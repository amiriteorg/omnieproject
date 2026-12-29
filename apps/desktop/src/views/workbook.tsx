import { type DesktopUi, fill, formatAmount, type Lang } from "@omnie/localization";
import {
  type Cell,
  cellName,
  type Filter,
  isDateFormat,
  isError,
  type Look,
  type Restyle,
  readReference,
  ShapeError,
  tokens,
} from "@omnie/workbook";
import {
  type ClipboardEvent,
  type CSSProperties,
  Fragment,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
} from "react";
import { flushSync } from "react-dom";
import { type MoreAction, MoreMenu } from "../components/more-menu.tsx";
import { FIELD, LINK } from "../components/page.tsx";
import { ON, QuietButton } from "../components/panel.tsx";
import { Button } from "../components/ui/button.tsx";
import { Icon } from "../icons.tsx";
import "../icons-sheet.ts";
import { useAboveKeyboard } from "../lib/above-keyboard.ts";
import { MAC } from "../lib/platform.ts";
import { recall, remember } from "../lib/remember.ts";
import { cn } from "../lib/utils.ts";
import { chartFrom } from "../lib/workbooks/chart.ts";
import { type Block, blockName, type Clip, type Desk, type Edit, type Place, sheetInFormula } from "../lib/workbooks/desk.ts";
import { byColumn, filterable, filterBy, filterOn, headsOf, inSight, likeliest, showAll, textAt } from "../lib/workbooks/filter.ts";
import { charactersOf, edgeFrom, fitted, fitting, type Geometry, geometryOf, indexAt, LAST, mergeAt } from "../lib/workbooks/geometry.ts";
import { type Line, linesOf } from "../lib/workbooks/lines.ts";
import { isWholeColumn } from "../lib/workbooks/list.ts";
import { markable, markWith } from "../lib/workbooks/marks.ts";
import { move as moveCells } from "../lib/workbooks/move.ts";
import { nightFill, nightInk, nightLine } from "../lib/workbooks/night.ts";
import { type Reading, readingOf, saidAs } from "../lib/workbooks/reading.ts";
import { type Sortable, sort, sortable } from "../lib/workbooks/sort.ts";
import { tidied } from "../lib/workbooks/tidy.ts";
import { useWidth } from "./stade-chart.tsx";
import { addedTo, boxOf, ChartCard, SheetCharts } from "./workbook-chart.tsx";
import { type FilterOpen, FilterPanel } from "./workbook-filter.tsx";
import { cellId, type Frame, SheetGrid, type Sight } from "./workbook-grid.tsx";
import { Sign } from "./workbook-marks.tsx";
import {
  ChartButton,
  type Chosen,
  type LineAct,
  LineButton,
  PressMenu,
  type Reshape,
  SheetTabs,
  SortButton,
  type Sorting,
} from "./workbook-shape.tsx";
import { LookTools } from "./workbook-tools.tsx";

// One workbook, open (ADR-0012): on a computer or a tablet the sheet as Excel draws it, on a phone the same sheet as a list.
// The keys are Excel's. Every change is a step ⌘Z takes back, and is kept in the browser as it is made.

/** Something being typed: over the cell, or in the field above the sheet. */
interface Typing {
  readonly at: Place;
  readonly text: string;
  readonly inBar: boolean;
  /** Where an address pressed on the sheet was put in the formula, so a drag on makes it a block. */
  readonly pointed: { readonly from: number; readonly to: number } | null;
  readonly problem: string | null;
}
interface Spot {
  readonly row: number;
  readonly column: number;
}
/** Puts rows in order, and says what came of it. */
type Order = (what: Sortable, falling: boolean) => void;
type Drag =
  | { readonly kind: "choose" }
  | { readonly kind: "fill"; readonly from: Block }
  | { readonly kind: "point"; readonly from: Spot }
  /** A column's edge: where it was taken, and its width then, in pixels. */
  | { readonly kind: "width"; readonly column: number; readonly from: number; readonly was: number };

const BESIDE_KEY = "omnie.sheet.beside";
const VIEW_KEY = "omnie.sheet.view";
const ZOOM_KEY = "omnie.sheet.zoom";
/** How large a sheet is drawn, in hundredths; "fit" is as large as its columns have room for. */
const ZOOMS = ["50", "75", "90", "100", "110", "125", "150", "175", "200"] as const;
const one = (s: Spot): Block => ({ fromRow: s.row, toRow: s.row, fromColumn: s.column, toColumn: s.column });
const between = (a: Spot, b: Spot): Block => ({
  fromRow: Math.min(a.row, b.row),
  toRow: Math.max(a.row, b.row),
  fromColumn: Math.min(a.column, b.column),
  toColumn: Math.max(a.column, b.column),
});
/** The nearest row or column to see from `i`, on the way the person is going, else the other way: a hidden one is passed over. */
function shownAt(edges: readonly number[], i: number, back: boolean): number {
  const seen = (n: number) => (edges[n + 1] ?? 0) > (edges[n] ?? 0);
  for (const by of back ? [-1, 1] : [1, -1]) for (let n = i; n >= 0 && n < edges.length - 1; n += by) if (seen(n)) return n;
  return i;
}
const isOne = (b: Block) => b.fromRow === b.toRow && b.fromColumn === b.toColumn;
/** Whether an address may be put in where the caret is: after a sign, or over the one just put in. */
const takesAddress = (text: string, caret: number, pointed: Typing["pointed"]) =>
  text.startsWith("=") && (pointed?.to === caret || /[=+\-*/^&(;,<>:×−]\s*$/.test(text.slice(0, caret)));

let ruler: CanvasRenderingContext2D | null = null;
const widths = new Map<string, number>();
/** How wide a text is drawn in a cell. */
function measure(text: string, bold: boolean): number {
  const key = (bold ? "b" : "n") + text;
  const known = widths.get(key);
  if (known !== undefined) return known;
  ruler ??= document.createElement("canvas").getContext("2d");
  if (!ruler) return text.length * 7.2;
  ruler.font = `${bold ? "700 " : ""}13px Inter, -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", system-ui, sans-serif`;
  // The cells' figures all have the width of a 0 (tabular-nums), and the canvas' own don't: a date lost its last digit.
  const { width } = ruler.measureText(text.replace(/\d/g, "0"));
  if (widths.size > 20_000) widths.clear();
  widths.set(key, width);
  return width;
}

const plain = (text: string) => measure(text, false);

/** Whether a media query holds, followed as it changes. */
function useMedia(query: string): boolean {
  const [holds, setHolds] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const media = window.matchMedia(query);
    const follow = () => setHolds(media.matches);
    follow();
    media.addEventListener("change", follow);
    return () => media.removeEventListener("change", follow);
  }, [query]);
  return holds;
}

export function WorkbookPage({
  t,
  lang,
  name,
  desk,
  lasts,
  from,
  close,
  changed,
  save,
  share,
  shared,
  notice,
}: {
  t: DesktopUi;
  lang: Lang;
  name: string;
  desk: Desk;
  /** Whether what is changed is still there tomorrow. */
  lasts: boolean;
  /** The view it is of: its name, the way back, and the way to give what was changed back, where the view takes it. */
  from: {
    readonly title: string;
    readonly back: () => void;
    readonly give: (() => void) | null;
    /** It came back from the list with changes in it: there is something to give, with nothing to undo here. */
    readonly changed: boolean;
  } | null;
  close: () => void;
  /** After every change, for it to be kept; `looked` where only which rows are in sight is another. */
  changed: (looked?: boolean) => void;
  /** The workbook saved as an Excel file; answers what to say. */
  save: () => Promise<string | null>;
  /** Shares it with the office, where the person may. */
  share: (() => void) | null;
  /** Where it is shared: how it stands, and its save, where the person may. Its Excel file is then in the menu. */
  shared: {
    readonly stands: string;
    readonly save: { readonly run: () => void; readonly unsaved: boolean; readonly busy: boolean } | null;
    readonly more: readonly (MoreAction | false)[];
  } | null;
  /** What the page says of it, above the sheet. */
  notice: ReactNode;
}) {
  const w = t.workbooks;
  const phone = useMedia("(max-width: 719.98px)");
  const [, again] = useReducer((n: number) => n + 1, 0);
  const [sheet, setSheet] = useState(desk.file.active);
  const [said, setSaid] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const written = useRef(desk.written);
  const after = useCallback(() => {
    again();
    changed(desk.written === written.current);
    written.current = desk.written;
  }, [changed, desk]);
  const { doubts } = desk.proof;
  /** Another shape on its way. */
  const shaping = useRef<Promise<unknown> | null>(null);
  /** Only read: the sheet alone, drawn to be read, with no tools round it. Who may not save begins there. */
  const [reads, setReads] = useState(() => recall(VIEW_KEY, ["read", "edit"], shared && !shared.save ? "read" : "edit") === "read");
  /** The first cells of these, and how many more there are. */
  const named = (cells: readonly Cell[]) =>
    cells
      .slice(0, 3)
      .map((c) => `${sheetInFormula(desk.sheets[c.sheet]?.name ?? "")}${cellName(c.row, c.column)}`)
      .join(", ") + (cells.length > 3 ? ` ${fill(w.more, { count: cells.length - 3 })}` : "");
  const order = (what: Sortable, falling: boolean) => {
    const done = sort(desk, what, falling);
    if (!done.ok) setSaid(fill(w.sort.refused[done.problem], { what: done.what }));
    else setSaid(done.other.length === 0 ? null : fill(w.lines.moved, { cells: named(done.other) }));
    if (done.ok) after();
  };
  const lookAll = () => {
    const f = filterOn(desk, sheet);
    if (f) showAll(desk, sheet, f);
    after();
  };
  /** Rows, columns or sheets put in, taken out or moved. What gives something else for it is told; so is why it can't be done. */
  const reshape: Reshape = async (op) => {
    // A mark asked for while another is put on comes after it; what is counted by its place would hit another by then.
    while (shaping.current) {
      if (op.kind !== "mark") return false;
      await shaping.current;
    }
    if (op.kind === "remove" && op.axis === "row") {
      const out = desk.filteredOut(op.sheet);
      if (Array.from({ length: op.count }, (_, i) => op.at + i).some((r) => out.has(r))) {
        setSaid(w.filter.hidden);
        return false;
      }
    }
    const work = desk.shape(op);
    shaping.current = work.catch(() => undefined);
    try {
      const moved = await work;
      const lost = op.kind === "remove" || op.kind === "remove-sheet";
      setSaid(moved.length === 0 ? null : fill(lost ? w.lines.lost : w.lines.moved, { cells: named(moved) }));
      after();
      return true;
    } catch (e) {
      if (!(e instanceof ShapeError)) throw e;
      setSaid(fill(w.refused[e.problem], { what: e.what }));
      return false;
    } finally {
      shaping.current = null;
    }
  };
  const saveNow = async () => {
    if (saving) return;
    setSaving(true);
    const answer = await save();
    setSaving(false);
    setSaid(answer);
  };
  const keep = shared?.save ?? null;
  const gives = from?.give && (desk.canUndo || from.changed) ? from.give : null;
  /** ⌘S: into the record it is of, or into Omnie where it is shared, else as an Excel file. */
  const saveAsUsual = () => {
    if (from?.give) gives?.();
    else if (!keep) void saveNow();
    else if (keep.unsaved && !keep.busy) keep.run();
  };
  const back = (step: () => Place | null) => {
    const at = step();
    if (!at) return;
    setSheet(at.sheet);
    after();
  };
  const head = (
    <header className="view-head mb-3 flex flex-wrap items-center gap-x-3 gap-y-2 pt-3 max-[719.98px]:[&>h1]:order-first max-[719.98px]:[&>h1]:basis-full">
      <span className="flex flex-none items-center gap-2">
        <button type="button" className="crumb" onClick={from?.back ?? close}>
          <Icon name="back" size={22} className="min-[900px]:hidden" />
          <span className="max-[900px]:sr-only">{from ? fill(w.backTo, { place: from.title }) : w.back}</span>
        </button>
        <span aria-hidden="true" className="text-ink-3 max-[900px]:hidden">
          ›
        </span>
      </span>
      <h1 className="m-0 min-w-0 flex-1 truncate font-semibold text-title tracking-[-0.01em]" title={name}>
        {name}
      </h1>
      <div className="ml-auto flex items-center gap-1.5">
        {phone ? null : (
          <QuietButton
            aria-pressed={reads}
            title={w.view.readHint}
            className="aria-pressed:bg-hover aria-pressed:text-ink"
            onClick={() => {
              setReads(!reads);
              remember(VIEW_KEY, reads ? "edit" : "read");
            }}
          >
            <Icon name="read" />
            {w.view.read}
          </QuietButton>
        )}
        <QuietButton
          aria-label={w.undo}
          title={`${w.undo} (${MAC ? "⌘Z" : "Ctrl Z"})`}
          disabled={!desk.canUndo}
          onClick={() => back(() => desk.undo())}
        >
          <Icon name="undo" />
        </QuietButton>
        <QuietButton aria-label={w.redo} title={w.redo} disabled={!desk.canRedo} onClick={() => back(() => desk.redo())}>
          <Icon name="undo" className="-scale-x-100" />
        </QuietButton>
        {share ? (
          <Button size="sm" variant="outline" onClick={share}>
            <Icon name="crew" />
            {w.shared.share}
          </Button>
        ) : null}
        {keep ? (
          <Button
            size="sm"
            disabled={!keep.unsaved || keep.busy}
            aria-keyshortcuts={MAC ? "Meta+S" : "Control+S"}
            title={`${w.shared.save} (${MAC ? "⌘S" : "Ctrl S"})`}
            onClick={keep.run}
          >
            <Icon name="check" />
            {keep.busy ? w.shared.saving : w.shared.save}
          </Button>
        ) : (
          <Button size="sm" variant={from?.give ? "outline" : "default"} disabled={saving} onClick={() => void saveNow()}>
            <Icon name="export" />
            {w.save}
          </Button>
        )}
        {shared ? (
          <MoreMenu
            label={t.app.more}
            actions={[keep !== null && { icon: "export", label: w.save, run: () => void saveNow(), disabled: saving }, ...shared.more]}
          />
        ) : null}
        {from?.give ? (
          <Button
            size="sm"
            disabled={gives === null}
            aria-keyshortcuts={MAC ? "Meta+S" : "Control+S"}
            title={`${w.give} (${MAC ? "⌘S" : "Ctrl S"})`}
            onClick={from.give}
          >
            <Icon name="check" />
            {w.give}
          </Button>
        ) : null}
      </div>
      <p className="m-0 w-full text-note text-ink-3">
        {from
          ? from.give
            ? w.asSheet
            : fill(w.copyOf, { place: from.title })
          : desk.proof.formulas === 0
            ? ""
            : fill(doubts === 0 ? w.proofAll : w.proofSome, {
                same: formatAmount(lang, String(desk.proof.same), 0),
                all: formatAmount(lang, String(desk.proof.formulas), 0),
                left: formatAmount(lang, String(doubts), 0),
              })}
        {desk.file.linksOut ? ` ${w.linksOut}` : ""}
        {desk.file.macros ? ` ${w.macros}` : ""} {from ? "" : shared ? shared.stands : lasts ? w.keptHere : w.notKept}
      </p>
      {notice}
      {said ? (
        <p className="banner note m-0 w-full" role="status">
          {said}
        </p>
      ) : null}
    </header>
  );
  const tabs = <SheetTabs t={t} desk={desk} sheet={sheet} setSheet={setSheet} reshape={reshape} />;
  return (
    <div className="workbook">
      {head}
      {phone ? (
        <>
          <div className="mb-3 flex">{tabs}</div>
          <SheetList
            key={desk.ids[sheet]}
            t={t}
            lang={lang}
            desk={desk}
            sheet={sheet}
            after={after}
            say={setSaid}
            reshape={reshape}
            order={order}
            lookAll={lookAll}
          />
        </>
      ) : (
        <SheetDesk
          t={t}
          lang={lang}
          desk={desk}
          sheet={sheet}
          setSheet={setSheet}
          after={after}
          tabs={tabs}
          save={saveAsUsual}
          say={setSaid}
          named={named}
          reshape={reshape}
          order={order}
          lookAll={lookAll}
          reads={reads}
        />
      )}
    </div>
  );
}

// ── On a computer or a tablet ─────────────────────────────────────────────────────────────────────────────────────────

/** Fills the window down to its foot, or to the places' bar where that floats over it, whatever stands above. */
function useFill(box: RefObject<HTMLElement | null>): number {
  const [height, setHeight] = useState(480);
  useLayoutEffect(() => {
    const fit = () => {
      const top = box.current?.getBoundingClientRect().top ?? 0;
      // Under that bar the page keeps room of its own, and ending where it begins the page stands still.
      const page = document.querySelector(".tabbar") ? box.current?.closest(".main") : null;
      const foot = page ? Number.parseFloat(getComputedStyle(page).paddingBottom) : 24;
      setHeight(Math.max(320, Math.floor(window.innerHeight - (top + window.scrollY) - foot)));
    };
    fit();
    const watch = new ResizeObserver(fit);
    if (box.current?.parentElement) watch.observe(box.current.parentElement);
    window.addEventListener("resize", fit);
    return () => {
      watch.disconnect();
      window.removeEventListener("resize", fit);
    };
  }, [box]);
  return height;
}

function SheetDesk({
  t,
  lang,
  desk,
  sheet,
  setSheet,
  after,
  tabs,
  save,
  say,
  named,
  reshape,
  order,
  lookAll,
  reads,
}: {
  t: DesktopUi;
  lang: Lang;
  desk: Desk;
  sheet: number;
  setSheet: (sheet: number) => void;
  after: () => void;
  tabs: ReactNode;
  save: () => void;
  say: (words: string | null) => void;
  /** The first of these cells by name, and how many more there are. */
  named: (cells: readonly Cell[]) => string;
  reshape: Reshape;
  order: Order;
  lookAll: () => void;
  /** The sheet is there to be read: nothing round it, and what makes it easy to read drawn over it. */
  reads: boolean;
}) {
  const w = t.workbooks;
  const coarse = useMedia("(pointer: coarse)");
  const frame = useRef<HTMLDivElement>(null);
  const grid = useRef<HTMLDivElement>(null);
  const height = useFill(frame);
  const version = desk.version;
  const id = desk.ids[sheet] ?? sheet;
  const [scroll, setScroll] = useState({ top: 0, side: 0, width: 900, height: 480 });
  /** As far out as one has gone on each sheet: there is always room past it, as in Excel. */
  const [gone, setGone] = useState<ReadonlyMap<number, Spot>>(new Map());
  const far = gone.get(id);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a change may be a row of the table.
  const reading = useMemo(() => (reads ? readingOf(desk, sheet, measure) : null), [reads, desk, sheet, version]);
  const [zoom, setZoom] = useState<number | "fit">(() => {
    const kept = recall(ZOOM_KEY, ["fit", ...ZOOMS], "100");
    return kept === "fit" ? kept : Number(kept);
  });
  const [last, across] = [desk.file.book.sheet(sheet).used.column, scroll.width];
  // biome-ignore lint/correctness/useExhaustiveDependencies: a change may widen a column.
  const g = useMemo(() => {
    const drawn = (scale: number) =>
      geometryOf(
        desk,
        sheet,
        coarse ? 38 : 24,
        measure,
        { row: far?.row ?? 0, column: far?.column ?? 0, width: across },
        { scale, heads: !reads, ...(reading ? { wider: reading.wider, says: (c: Cell) => saidAs(desk, reading, c) } : {}) },
      );
    return drawn(zoom === "fit" ? fitting(drawn(1), last, across) : zoom / 100);
  }, [desk, sheet, coarse, version, far, across, zoom, last, reads, reading]);
  /** As chosen by a button, and so for the next workbook too; two fingers' own size is only this one's. */
  const enlarge = (next: number | "fit") => {
    setZoom(next);
    remember(ZOOM_KEY, String(next));
    if (next === "fit") grid.current?.scrollTo({ left: 0 });
  };
  const shownAs = useRef(g.scale);
  shownAs.current = g.scale;
  /** The next step up or down from how large it is now. */
  const step = (up: boolean) => {
    const now = Math.round(g.scale * 100);
    const steps = ZOOMS.map(Number);
    enlarge((up ? steps.find((s) => s > now) : steps.findLast((s) => s < now)) ?? now);
  };
  /** Where each sheet was left. */
  const left = useRef(new Map<number, { at: Spot; to: Spot; top: number; side: number }>());
  const start = useCallback(
    (s: number): Spot => {
      let first: Cell | null = null;
      const seen = desk.sheets[s]?.widths;
      // Never on a hidden column: Omnie's own sheets have their keys in one.
      for (const c of desk.file.book.cells(s))
        if (
          c.value !== null &&
          c.value !== "" &&
          seen?.get(c.column) !== 0 &&
          (first === null || c.row < first.row || (c.row === first.row && c.column < first.column))
        )
          first = c;
      return { row: first?.row ?? 0, column: first?.column ?? 0 };
    },
    [desk],
  );
  const [at, setAt] = useState<Spot>(() => start(sheet));
  const [to, setTo] = useState<Spot>(at);
  const [typing, drawTyping] = useState<Typing | null>(null);
  // What is being typed now, not as last drawn: a field's blur comes after the key that ended it, and kept what Escape had
  // just let go of.
  const now = useRef<Typing | null>(null);
  const setTyping = useCallback((next: Typing | null) => {
    now.current = next;
    drawTyping(next);
  }, []);
  const [trail, setTrail] = useState<readonly Place[]>([]);
  /** Om cellen, beside the sheet. Not there until a cell has something to tell: an empty column stood over the sheet's own
   * chart (the audit of 2026-12-22). From then on it stays, so the sheet doesn't jump, until it is closed. */
  const [aboutCell, setAboutCell] = useState<boolean | null>(() =>
    recall(BESIDE_KEY, ["open", "closed"], "open") === "closed" ? false : null,
  );
  const [filling, setFilling] = useState<Block | null>(null);
  const edgePressed = useRef({ column: -1, at: 0 });
  const drag = useRef<Drag | null>(null);
  /** A column being given another width. */
  const [widening, setWidening] = useState<{ readonly column: number; readonly pixels: number } | null>(null);
  const tapped = useRef<Spot | null>(null);
  const clip = useRef<Clip | null>(null);
  /** Cells are cut and not put in yet. */
  const [lifted, setLifted] = useState(false);
  const over = useRef<HTMLInputElement>(null);
  const bar = useRef<HTMLInputElement>(null);
  const caret = useRef<number | null>(null);
  const shown = useRef(id);
  /** Where to be once the sheet has its new shape. */
  const [going, setGoing] = useState<{ readonly at: Spot; readonly to: Spot } | null>(null);
  const [pressed, setPressed] = useState<{ readonly x: number; readonly y: number } | null>(null);
  const pending = useRef<Spot | null>(null);

  const merge = mergeAt(g, at.row, at.column);
  const block = between(at, to);
  const wholeBlock = isOne(block) && merge ? merge : block;
  const chosen = desk.cell({ sheet, ...at });

  /** What is in sight, a little over so a scroll shows no gap before it is drawn. */
  const sight: Sight = useMemo(() => {
    const [stillX, stillY] = [g.x[g.frozenColumns] ?? 0, g.y[g.frozenRows] ?? 0];
    return {
      fromColumn: Math.max(g.frozenColumns, indexAt(g.x, scroll.side + stillX)),
      toColumn: Math.min(g.columns - 1, indexAt(g.x, scroll.side + scroll.width - g.head.width) + 1),
      fromRow: Math.max(g.frozenRows, indexAt(g.y, scroll.top + stillY)),
      toRow: Math.min(g.rows - 1, indexAt(g.y, scroll.top + scroll.height - g.head.height) + 1),
    };
  }, [g, scroll]);
  const look = useCallback(() => {
    const e = grid.current;
    if (e) setScroll({ top: e.scrollTop, side: e.scrollLeft, width: e.clientWidth, height: e.clientHeight });
  }, []);
  // biome-ignore lint/correctness/useExhaustiveDependencies: measured again as the frame is another height.
  useLayoutEffect(look, [look, height]);
  useEffect(() => {
    const watch = new ResizeObserver(look);
    if (grid.current) watch.observe(grid.current);
    return () => watch.disconnect();
  }, [look]);

  /** Scrolls a cell into sight, clear of the frozen ones. */
  const reveal = useCallback((geometry: Geometry, s: Spot, middle = false) => {
    const e = grid.current;
    if (!e) return;
    const [stillX, stillY] = [geometry.x[geometry.frozenColumns] ?? 0, geometry.y[geometry.frozenRows] ?? 0];
    const [x0, x1] = [geometry.x[s.column] ?? 0, geometry.x[s.column + 1] ?? 0];
    const [y0, y1] = [geometry.y[s.row] ?? 0, geometry.y[s.row + 1] ?? 0];
    if (s.column >= geometry.frozenColumns) {
      if (x0 - stillX < e.scrollLeft) e.scrollLeft = x0 - stillX;
      else if (geometry.head.width + x1 > e.scrollLeft + e.clientWidth - 4) e.scrollLeft = geometry.head.width + x1 - e.clientWidth + 14;
    }
    if (s.row >= geometry.frozenRows) {
      const out = y0 - stillY < e.scrollTop || geometry.head.height + y1 > e.scrollTop + e.clientHeight - 4;
      if (out && middle) e.scrollTop = Math.max(0, y0 - stillY - e.clientHeight * 0.35);
      else if (y0 - stillY < e.scrollTop) e.scrollTop = y0 - stillY;
      else if (out) e.scrollTop = geometry.head.height + y1 - e.clientHeight + 14;
    }
  }, []);

  // Opened where there is something: a sheet's first words may be far down it.
  // biome-ignore lint/correctness/useExhaustiveDependencies: once, as it is opened.
  useLayoutEffect(() => {
    reveal(g, at);
    look();
  }, []);

  // Another sheet: back where it was left, or at its first cell with anything in it.
  useLayoutEffect(() => {
    if (shown.current === id) return;
    left.current.set(shown.current, { at, to, top: scroll.top, side: scroll.side });
    shown.current = id;
    const was = left.current.get(id);
    const wanted = pending.current;
    pending.current = null;
    const place = wanted ?? was?.at ?? start(sheet);
    const e = grid.current;
    if (e) {
      e.scrollTop = was?.top ?? 0;
      e.scrollLeft = was?.side ?? 0;
    }
    if (!typing) {
      setAt(place);
      setTo(wanted ?? was?.to ?? place);
    } else if (!typing.inBar) {
      // A formula being typed goes on in the field above while another sheet is looked at, as in Excel.
      caret.current = typing.text.length;
      setTyping({ ...typing, inBar: true });
    } else bar.current?.focus();
    if (wanted) reveal(g, wanted, true);
    else if (!was) reveal(g, place);
    look();
  }, [sheet, id, at, to, scroll, typing, setTyping, g, start, reveal, look]);

  // Two fingers, or ⌘ and the wheel, make the sheet larger or smaller, not the page round it.
  useEffect(() => {
    const e = grid.current;
    if (!e) return;
    const to = (scale: number) => setZoom(Math.round(Math.max(0.5, Math.min(2, scale)) * 100));
    let from: { apart: number; scale: number } | null = null;
    const apart = (t: TouchList) => Math.hypot((t[0]?.clientX ?? 0) - (t[1]?.clientX ?? 0), (t[0]?.clientY ?? 0) - (t[1]?.clientY ?? 0));
    const wheel = (w: WheelEvent) => {
      if (!w.ctrlKey && !w.metaKey) return;
      w.preventDefault();
      to(shownAs.current * Math.exp(-Math.max(-40, Math.min(40, w.deltaY)) / 120));
    };
    const begin = (t: globalThis.TouchEvent) => {
      from = t.touches.length === 2 ? { apart: Math.max(1, apart(t.touches)), scale: shownAs.current } : null;
    };
    const move = (t: globalThis.TouchEvent) => {
      if (!from || t.touches.length !== 2) return;
      t.preventDefault();
      to((from.scale * apart(t.touches)) / from.apart);
    };
    e.addEventListener("wheel", wheel, { passive: false });
    e.addEventListener("touchstart", begin, { passive: true });
    e.addEventListener("touchmove", move, { passive: false });
    return () => {
      e.removeEventListener("wheel", wheel);
      e.removeEventListener("touchstart", begin);
      e.removeEventListener("touchmove", move);
    };
  }, []);

  // Opened, the sheet has the keyboard, as in Excel: what is typed goes in the cell chosen (the audit of 2026-12-22: it went
  // nowhere until the sheet was pressed). Never taken from where the person has put it.
  useEffect(() => {
    if (document.activeElement === document.body) grid.current?.focus({ preventScroll: true });
  }, []);

  // Rows or columns put in or taken out: on the new ones, and never past the sheet's foot.
  useLayoutEffect(() => {
    const wanted = going ?? (at.row >= g.rows || at.column >= g.columns ? { at, to } : null);
    if (!wanted) return;
    setGoing(null);
    const within = (s: Spot): Spot => ({ row: Math.min(s.row, g.rows - 1), column: Math.min(s.column, g.columns - 1) });
    setAt(within(wanted.at));
    setTo(within(wanted.to));
    reveal(g, within(wanted.at));
  }, [g, at, to, going, reveal]);

  const here = useRef({ at, to });
  here.current = { at, to };
  /** Out past the sheet's last row or column: it goes on. Answers whether it had to. */
  const goOut = useCallback(
    (to: Spot, at: Spot = to): boolean => {
      const out = { row: Math.min(LAST.row, to.row), column: Math.min(LAST.column, to.column) };
      if (out.row < g.rows && out.column < g.columns) return false;
      setGone((was) => {
        const had = was.get(id);
        return new Map(was).set(id, { row: Math.max(had?.row ?? 0, out.row), column: Math.max(had?.column ?? 0, out.column) });
      });
      setGoing({ at: at === to ? out : at, to: out });
      return true;
    },
    [g, id],
  );
  const choose = useCallback(
    (s: Spot, extend = false) => {
      if (goOut(s, extend ? here.current.at : s)) return;
      const from = extend ? here.current.to : here.current.at;
      const row = shownAt(g.y, Math.max(0, Math.min(g.rows - 1, s.row)), s.row < from.row);
      const column = shownAt(g.x, Math.max(0, Math.min(g.columns - 1, s.column)), s.column < from.column);
      const m = mergeAt(g, row, column);
      const place = m && !extend ? { row: m.fromRow, column: m.fromColumn } : { row, column };
      if (!extend) setAt(place);
      setTo(place);
      reveal(g, place);
    },
    [g, reveal, goOut],
  );
  const jump = (p: Place) => {
    setTrail((was) => [...was.slice(-40), { sheet, ...at }]);
    if (p.sheet === sheet && goOut({ row: p.row, column: p.column })) {
      // There once the sheet has grown.
    } else if (p.sheet === sheet) {
      setAt(p);
      setTo(p);
      reveal(g, p, true);
    } else {
      pending.current = { row: p.row, column: p.column };
      setSheet(p.sheet);
    }
    grid.current?.focus({ preventScroll: true });
  };
  const goBack = () => {
    const last = trail.at(-1);
    if (!last) return;
    setTrail(trail.slice(0, -1));
    if (last.sheet === sheet) choose(last);
    else {
      pending.current = last;
      setSheet(last.sheet);
    }
  };

  // ── Typing ──────────────────────────────────────────────────────────────────────────────────────────────────────────

  const begin = (text: string | null, inBar = false) => {
    const place = { sheet, ...at };
    const start = text ?? desk.typed(place);
    caret.current = inBar ? null : start.length;
    setTyping({ at: place, text: start, inBar, pointed: null, problem: null });
  };
  const field = () => (typing?.inBar ? bar.current : over.current);
  useAboveKeyboard(grid, typing !== null && !typing.inBar);
  useLayoutEffect(() => {
    const e = typing?.inBar ? bar.current : over.current;
    if (!typing || !e || caret.current === null) return;
    e.focus({ preventScroll: true });
    e.setSelectionRange(caret.current, caret.current);
    caret.current = null;
  }, [typing]);
  /** Ends the typing: kept, or left as it was. Answers whether it ended. */
  const end = (keep: boolean, move: Spot = { row: 0, column: 0 }): boolean => {
    const it = now.current;
    if (!it) return true;
    const place = it.at;
    if (keep && it.text !== desk.typed(place)) {
      const read = desk.understand(it.text, place);
      if ("problem" in read) {
        setTyping({ ...it, problem: w.formulaProblem });
        return false;
      }
      desk.change([{ ...place, ...read }]);
      after();
      if (desk.circular(place)) say(fill(w.circular, { cell: cellName(place.row, place.column) }));
    }
    setTyping(null);
    const next = { row: Math.max(0, place.row + move.row), column: Math.max(0, place.column + move.column) };
    if (place.sheet !== sheet) {
      pending.current = next;
      setSheet(place.sheet);
    } else choose(next);
    grid.current?.focus({ preventScroll: true });
    return true;
  };
  /** Puts a cell's address, or a block's, in the formula being typed. */
  const point = (from: Spot, until: Spot) => {
    const e = field();
    if (!typing || !e) return;
    const start = typing.pointed ?? { from: e.selectionStart ?? typing.text.length, to: e.selectionEnd ?? typing.text.length };
    const address = (typing.at.sheet === sheet ? "" : sheetInFormula(desk.sheets[sheet]?.name ?? "")) + blockName(between(from, until));
    const text = typing.text.slice(0, start.from) + address + typing.text.slice(start.to);
    const pointed = { from: start.from, to: start.from + address.length };
    caret.current = pointed.to;
    setTyping({ ...typing, text, pointed, problem: null });
  };
  const mayPoint = () => typing !== null && takesAddress(typing.text, field()?.selectionStart ?? typing.text.length, typing.pointed);
  const typingKeys = (e: KeyboardEvent<HTMLInputElement>) => {
    e.stopPropagation();
    if (!typing || e.nativeEvent.isComposing) return;
    const by: Readonly<Record<string, Spot>> = {
      Enter: { row: e.shiftKey ? -1 : 1, column: 0 },
      Tab: { row: 0, column: e.shiftKey ? -1 : 1 },
      ...(typing.text.startsWith("=") ? {} : { ArrowUp: { row: -1, column: 0 }, ArrowDown: { row: 1, column: 0 } }),
    };
    const move = by[e.key];
    if (move) {
      e.preventDefault();
      end(true, move);
    } else if (e.key === "Escape") {
      e.preventDefault();
      end(false);
    }
  };
  const leaveField = () => {
    // A press on the sheet or a tab goes on with the formula; anywhere else keeps what was typed.
    setTimeout(() => {
      const focused = document.activeElement;
      if (!now.current || drag.current || focused === over.current || focused === bar.current || mayPoint()) return;
      if (!end(true)) end(false);
    }, 0);
  };

  // ── Keys and pointer ────────────────────────────────────────────────────────────────────────────────────────────────

  const filled = (row: number, column: number) => {
    const value = desk.cell({ sheet, row, column })?.value;
    return value !== null && value !== undefined && value !== "";
  };
  const act = (work: () => void) => {
    work();
    after();
  };
  /** Gives a column this width, or the one its cells need; with whole columns chosen, all of them, as in Excel. */
  const widen = (column: number, pixels: number | null) => {
    const b = wholeBlock;
    const all = b.fromRow === 0 && b.toRow >= desk.file.book.sheet(sheet).used.row && column >= b.fromColumn && column <= b.toColumn;
    const columns = all ? Array.from({ length: b.toColumn - b.fromColumn + 1 }, (_, i) => b.fromColumn + i) : [column];
    const widths = columns.flatMap((c) => {
      const wide = pixels === null ? fitted(desk, sheet, c, measure) : pixels / g.scale;
      return wide === null ? [] : [{ column: c, width: charactersOf(wide) }];
    });
    act(() => desk.widen(sheet, widths));
  };
  const dress = (change: Restyle | ((look: Look) => Restyle)) =>
    act(() => desk.dress(sheet, wholeBlock, typeof change === "function" ? (_row, _column, look) => change(look) : change));
  const used = desk.file.book.sheet(sheet).used;
  /** Whole rows or whole columns, as chosen by their number or letter. */
  const whole =
    block.fromColumn === 0 && block.toColumn >= used.column && block.toColumn > 0
      ? ("row" as const)
      : block.fromRow === 0 && block.toRow >= used.row && block.toRow > 0
        ? ("column" as const)
        : null;
  const lines: LineAct = (kind, axis, afterwards = false) => {
    if (!end(true)) return;
    const b = wholeBlock;
    const [from, until] = axis === "row" ? [b.fromRow, b.toRow] : [b.fromColumn, b.toColumn];
    const [first, count] = [kind === "insert" && afterwards ? until + 1 : from, until - from + 1];
    const spot = (line: number, s: Spot): Spot => (axis === "row" ? { ...s, row: line } : { ...s, column: line });
    const goes =
      whole === axis
        ? { at: spot(first, { row: 0, column: 0 }), to: spot(first + count - 1, to) }
        : { at: spot(first, at), to: spot(first, at) };
    void reshape({ kind, sheet, axis, at: first, count }).then((did) => {
      if (did) setGoing(goes);
    });
  };
  const chosenNow: Chosen = {
    rows: wholeBlock.toRow - wholeBlock.fromRow + 1,
    columns: wholeBlock.toColumn - wholeBlock.fromColumn + 1,
    whole,
  };
  const [filtering, setFiltering] = useState<FilterOpen | null>(null);
  const filtered = filterOn(desk, sheet, at);
  const openFilter = (column: number, row: number, x: number, y: number) => {
    const what = filterable(desk, sheet, { row, column }, isWholeColumn(desk, sheet, wholeBlock));
    // A menu closing takes the focus with it: opened once it is gone.
    if (what) setTimeout(() => setFiltering({ x, y, what }), 0);
    return what !== null;
  };
  /** Under the sheet's own cell, where it is in sight: that is where one looks. */
  const filterHere = () => {
    const box = grid.current?.getBoundingClientRect();
    if (!box) return false;
    const x = box.left + g.head.width + (g.x[at.column] ?? 0) - (at.column < g.frozenColumns ? 0 : scroll.side);
    return openFilter(at.column, at.row, Math.max(box.left, x), box.top + g.head.height);
  };
  const sorting: Sorting = {
    find: () => (end(true) ? sortable(desk, sheet, at, wholeBlock) : null),
    sort: order,
    get filter() {
      const what = filterable(desk, sheet, at, isWholeColumn(desk, sheet, wholeBlock));
      const text = textAt(desk, { sheet, ...at });
      const row = what !== null && at.row > what.filter.area.fromRow && at.row <= what.filter.area.toRow;
      return {
        open: what ? () => void filterHere() : null,
        only:
          what && row
            ? {
                text,
                run: () => act(() => filterBy(desk, what, new Set([text]))),
              }
            : null,
        all: filtered ? lookAll : null,
      };
    },
  };
  const [picked, setPicked] = useState<number | null>(null);
  const [charted, setCharted] = useState<number | null>(null);
  /** The list one stands in as a chart, right of it. */
  const chart = () => {
    if (!end(true)) return;
    const made = chartFrom(desk, sheet, at, wholeBlock);
    if (!made) return say(w.chart.none);
    const nth = desk.sheets[sheet]?.charts.length ?? 0;
    void reshape(addedTo(desk, sheet, g, made, scroll.width)).then((did) => {
      if (did) setCharted(nth);
    });
  };
  // A new chart is chosen, and in sight with what it shows where there is room for both.
  useLayoutEffect(() => {
    const made = charted === null ? null : desk.sheets[sheet]?.charts[charted];
    const e = grid.current;
    if (charted === null || !made || !e) return;
    setCharted(null);
    const b = boxOf(made, g);
    // Only as far as it takes: the list beside or over it is what it is read with.
    const [stillX, stillY] = [g.x[g.frozenColumns] ?? 0, g.y[g.frozenRows] ?? 0];
    const [right, foot] = [g.head.width + b.left + b.width + 16 - e.clientWidth, g.head.height + b.top + b.height + 16 - e.clientHeight];
    e.scrollLeft = Math.min(Math.max(e.scrollLeft, right), Math.max(0, b.left - stillX - 12));
    e.scrollTop = Math.min(Math.max(e.scrollTop, foot), Math.max(0, b.top - stillY - 12));
    e.querySelector<HTMLElement>(`[data-chart="${charted}"]`)?.focus({ preventScroll: true });
  }, [charted, desk, sheet, g]);
  const marking = {
    find: () => (end(true) ? markable(desk, sheet, at, wholeBlock) : null),
    mark: (what: Parameters<typeof markWith>[0], mark: Parameters<typeof markWith>[1]) => void reshape(markWith(what, mark)),
  };
  const toGrid = (e: Event) => {
    e.preventDefault();
    grid.current?.focus({ preventScroll: true });
  };
  const fillFrom = (down: boolean) => {
    // ⌘D and ⌘R: the block's first row or column over the rest; one cell alone takes the one above or beside it.
    const single = down ? block.fromRow === block.toRow : block.fromColumn === block.toColumn;
    if (single && (down ? block.fromRow : block.fromColumn) === 0) return;
    let above = block.fromRow - 1;
    while (above > 0 && g.y[above] === g.y[above + 1]) above -= 1;
    const first = down ? (single ? above : block.fromRow) : block.fromColumn - (single ? 1 : 0);
    const from: Block = down ? { ...block, fromRow: first, toRow: first } : { ...block, fromColumn: first, toColumn: first };
    act(() => desk.fill(sheet, from, block, down));
  };
  const keys = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.target !== grid.current || typing) return;
    const held = MAC ? e.metaKey : e.ctrlKey;
    const letter = e.key.toLowerCase();
    const arrows: Readonly<Record<string, readonly [number, number]>> = {
      ArrowUp: [-1, 0],
      ArrowDown: [1, 0],
      ArrowLeft: [0, -1],
      ArrowRight: [0, 1],
    };
    const by = arrows[e.key];
    const page = Math.max(1, Math.floor(scroll.height / ((coarse ? 38 : 24) * g.scale)) - 3);
    let done = true;
    if (by && !(e.altKey && e.key === "ArrowDown")) {
      const from = e.shiftKey ? to : at;
      if (held)
        choose(edgeFrom(filled, from, by, { row: Math.max(used.row, from.row), column: Math.max(used.column, from.column) }), e.shiftKey);
      else {
        const m = e.shiftKey ? null : mergeAt(g, from.row, from.column);
        let row = from.row + (by[0] > 0 && m ? m.toRow - m.fromRow + 1 : by[0]);
        let column = from.column + (by[1] > 0 && m ? m.toColumn - m.fromColumn + 1 : by[1]);
        // Hidden rows and columns are stepped over.
        while (row > 0 && row < g.rows - 1 && g.y[row] === g.y[row + 1]) row += by[0] || 1;
        while (column > 0 && column < g.columns - 1 && g.x[column] === g.x[column + 1]) column += by[1] || 1;
        choose({ row, column }, e.shiftKey);
      }
    } else if (e.key === "Tab") choose({ row: at.row, column: at.column + (e.shiftKey ? -1 : 1) });
    else if (e.key === "Enter") choose({ row: at.row + (e.shiftKey ? -1 : 1), column: at.column });
    // Tab goes from cell to cell, so there is another way out of the grid, Excel's own: on to the sheets' names, or back to the
    // cell's address.
    else if (e.key === "F6")
      (e.shiftKey
        ? frame.current?.querySelector<HTMLElement>("[data-address]")
        : document.querySelector<HTMLElement>('[role="tab"][aria-selected="true"][data-sheet]')
      )?.focus();
    else if (e.key === "F2") begin(null);
    else if (e.key === "PageDown") choose({ row: at.row + page, column: at.column }, e.shiftKey);
    else if (e.key === "PageUp") choose({ row: at.row - page, column: at.column }, e.shiftKey);
    else if (e.key === "Home") choose({ row: held ? 0 : at.row, column: 0 }, e.shiftKey);
    else if (e.key === "End") choose({ row: held ? used.row : at.row, column: used.column }, e.shiftKey);
    else if (e.key === "Delete" || e.key === "Backspace") act(() => desk.clear(sheet, wholeBlock));
    else if (held && letter === "z") {
      const place = e.shiftKey ? desk.redo() : desk.undo();
      if (place) {
        if (place.sheet === sheet) choose(place);
        else {
          pending.current = place;
          setSheet(place.sheet);
        }
        after();
      }
    } else if (held && letter === "a") {
      setAt({ row: 0, column: 0 });
      setTo(used);
    } else if (held && !e.shiftKey && (letter === "b" || letter === "i" || letter === "u")) {
      const look = desk.look({ sheet, ...at });
      dress(letter === "b" ? { bold: !look.bold } : letter === "i" ? { italic: !look.italic } : { underline: !look.underline });
    } else if (held && letter === "d") fillFrom(true);
    else if (held && letter === "r") fillFrom(false);
    else if (held && letter === "s") save();
    // Excel's keys for a whole row or column: chosen, put in, taken out. With cells chosen, ⌘+ is the browser's own.
    else if (e.key === " " && e.shiftKey && !held) {
      setAt({ row: at.row, column: 0 });
      setTo({ row: to.row, column: Math.max(1, used.column) });
    } else if (e.key === " " && e.ctrlKey) {
      setAt({ row: 0, column: at.column });
      setTo({ row: Math.max(1, used.row), column: to.column });
    } else if (held && whole && (e.key === "+" || e.key === "-")) lines(e.key === "+" ? "insert" : "remove", whole);
    else if (held && e.shiftKey && letter === "l") {
      // Excel's own key: the choice opens, or what is filtered is all seen again.
      if (filtered) lookAll();
      else filterHere();
    } else if (e.altKey && e.key === "ArrowDown" && filterHere()) done = true;
    else if (e.altKey && e.key === "F1") chart();
    else if (e.altKey && e.code === "Equal") begin(desk.sum({ sheet, ...at }));
    else if (e.key === "Escape" && lifted) {
      clip.current = null;
      setLifted(false);
    } else if (e.key === "Escape") goBack();
    else if (e.key.length === 1 && !e.metaKey && !e.ctrlKey && !e.altKey) begin(e.key);
    else done = false;
    if (done) {
      e.preventDefault();
      e.stopPropagation();
    }
  };
  /** The cell under the pointer; null over the heads, unless it is dragged there. */
  const under = (e: { clientX: number; clientY: number }, dragged = false): Spot | null => {
    const box = grid.current?.getBoundingClientRect();
    if (!box || !grid.current) return null;
    const x = e.clientX - box.left - g.head.width;
    const y = e.clientY - box.top - g.head.height;
    if (!dragged && (x < 0 || y < 0)) return null;
    return {
      column: indexAt(g.x, Math.max(0, x < (g.x[g.frozenColumns] ?? 0) ? x : x + grid.current.scrollLeft)),
      row: indexAt(g.y, Math.max(0, y < (g.y[g.frozenRows] ?? 0) ? y : y + grid.current.scrollTop)),
    };
  };
  const down = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || e.target === over.current || !grid.current) return;
    const box = grid.current.getBoundingClientRect();
    // On the scrollbars: theirs.
    if (e.clientX > box.left + grid.current.clientWidth || e.clientY > box.top + grid.current.clientHeight) return;
    const target = e.target as HTMLElement;
    setPicked(null);
    const handle = target.hasAttribute("data-fill-handle");
    // A finger scrolls; where it only taps, the cell is chosen, and a second tap types in it.
    if (e.pointerType === "touch" && !handle && target.dataset.width === undefined) {
      tapped.current = under(e);
      return;
    }
    const spot = under(e);
    if (typing) {
      if (spot && mayPoint()) {
        e.preventDefault();
        point(spot, spot);
        drag.current = { kind: "point", from: spot };
        return;
      }
      if (!end(true)) {
        e.preventDefault();
        return;
      }
    }
    const { column, row, width, filter: head } = target.dataset;
    e.preventDefault();
    if (head !== undefined && spot) {
      const box = target.getBoundingClientRect();
      setAt(spot);
      setTo(spot);
      openFilter(spot.column, spot.row, box.left - 6, box.bottom);
      return;
    }
    if (width !== undefined) {
      const c = Number(width);
      // Pressed twice, the column fits what is in it, as in Excel. A pointer's press doesn't count its presses itself.
      const twice = edgePressed.current.column === c && e.timeStamp - edgePressed.current.at < 450;
      edgePressed.current = { column: twice ? -1 : c, at: e.timeStamp };
      if (twice) widen(c, null);
      else {
        const was = (g.x[c + 1] ?? 0) - (g.x[c] ?? 0);
        drag.current = { kind: "width", column: c, from: e.clientX, was };
        setWidening({ column: c, pixels: was });
      }
    } else if (handle) drag.current = { kind: "fill", from: wholeBlock };
    else if (column !== undefined) {
      setAt({ row: 0, column: Number(column) });
      setTo({ row: Math.max(1, used.row), column: Number(column) });
    } else if (row !== undefined) {
      setAt({ row: Number(row), column: 0 });
      setTo({ row: Number(row), column: Math.max(1, used.column) });
    } else if (spot) {
      choose(spot, e.shiftKey);
      drag.current = { kind: "choose" };
    }
    grid.current.focus({ preventScroll: true });
    if (drag.current) grid.current.setPointerCapture(e.pointerId);
  };
  const move = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (d?.kind === "width") {
      setWidening({ column: d.column, pixels: Math.max(20, d.was + e.clientX - d.from) });
      return;
    }
    const spot = d ? under(e, true) : null;
    if (!d || !spot) return;
    if (d.kind === "point") point(d.from, spot);
    else if (d.kind === "choose") {
      if (spot.row !== to.row || spot.column !== to.column) choose(spot, true);
    } else {
      const f = d.from;
      const below = spot.row > f.toRow;
      setFilling(below ? { ...f, toRow: spot.row } : spot.column > f.toColumn ? { ...f, toColumn: spot.column } : null);
    }
  };
  const up = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    drag.current = null;
    const tap = tapped.current;
    tapped.current = null;
    if (d?.kind === "width" && widening) {
      if (Math.abs(widening.pixels - d.was) > 1) widen(d.column, widening.pixels);
      setWidening(null);
      return;
    }
    if (d?.kind === "fill" && filling) {
      act(() => desk.fill(sheet, d.from, filling, filling.toRow > d.from.toRow));
      setAt({ row: filling.fromRow, column: filling.fromColumn });
      setTo({ row: filling.toRow, column: filling.toColumn });
      setFilling(null);
    }
    const spot = e.pointerType === "touch" ? under(e) : null;
    if (!tap || !spot || tap.row !== spot.row || tap.column !== spot.column) return;
    if (typing) {
      if (mayPoint()) return point(spot, spot);
      if (!end(true)) return;
    }
    const head = document.elementFromPoint(e.clientX, e.clientY);
    if (head instanceof HTMLElement && head.dataset.filter !== undefined) {
      const box = head.getBoundingClientRect();
      choose(spot);
      openFilter(spot.column, spot.row, box.left - 6, box.bottom);
    } else if (spot.row === at.row && spot.column === at.column) begin(null);
    else {
      choose(spot);
      grid.current?.focus({ preventScroll: true });
    }
  };
  /** Remembers the block. Cut cells stay, with a frame round them, until they are put in: only then is it known where what
   * reads them is to read. */
  const taken = (cut: boolean) => {
    const copied = desk.copy(sheet, wholeBlock);
    clip.current = cut ? { ...copied, cut: { ...wholeBlock, version: desk.version } } : copied;
    setLifted(cut);
    return copied.text;
  };
  const copy = (e: ClipboardEvent<HTMLDivElement>, cut: boolean) => {
    if (e.target !== grid.current) return;
    e.preventDefault();
    e.clipboardData.setData("text/plain", taken(cut));
  };
  const paste = (e: ClipboardEvent<HTMLDivElement>) => {
    if (e.target !== grid.current) return;
    e.preventDefault();
    pasted(e.clipboardData.getData("text/plain"));
  };
  const pasted = (text: string) => {
    if (text === "") return;
    const had = clip.current;
    let put: Block;
    if (had?.cut?.version === desk.version && had.text === text.replaceAll("\r", "").replace(/\n$/, "")) {
      const moved = moveCells(desk, had.sheet, had.cut, { sheet, row: block.fromRow, column: block.fromColumn });
      if (!moved.ok) return say(moved.problem === "hidden" ? w.filter.hidden : fill(w.move[moved.problem], { what: moved.what }));
      say(moved.other.length === 0 ? null : fill(w.lines.moved, { cells: named(moved.other) }));
      put = moved.block;
      // Put in once more it is a copy of where it is now.
      clip.current = { ...desk.copy(sheet, put), text: had.text };
      setLifted(false);
    } else put = desk.paste(sheet, block, text, had);
    after();
    setAt({ row: put.fromRow, column: put.fromColumn });
    setTo({ row: put.toRow, column: put.toColumn });
  };
  /** The same from the menu, where there is no key's own clipboard to use. */
  const copied = (cut: boolean) => {
    void navigator.clipboard?.writeText(taken(cut)).catch(() => undefined);
  };
  const press = (e: MouseEvent<HTMLDivElement>) => {
    if (e.target === over.current) return;
    e.preventDefault();
    if (typing && !end(true)) return;
    const { column, row } = (e.target as HTMLElement).dataset;
    const b = wholeBlock;
    if (row !== undefined) {
      if (whole !== "row" || Number(row) < b.fromRow || Number(row) > b.toRow) {
        setAt({ row: Number(row), column: 0 });
        setTo({ row: Number(row), column: Math.max(1, used.column) });
      }
    } else if (column !== undefined) {
      if (whole !== "column" || Number(column) < b.fromColumn || Number(column) > b.toColumn) {
        setAt({ row: 0, column: Number(column) });
        setTo({ row: Math.max(1, used.row), column: Number(column) });
      }
    } else {
      const spot = under(e);
      if (!spot) return;
      if (spot.row < b.fromRow || spot.row > b.toRow || spot.column < b.fromColumn || spot.column > b.toColumn) choose(spot);
    }
    setPressed({ x: e.clientX, y: e.clientY });
  };

  // ── What the formula reads, drawn round its cells ───────────────────────────────────────────────────────────────────

  // biome-ignore lint/correctness/useExhaustiveDependencies: a change may give the cell another formula.
  const sources = useMemo((): readonly (Block & { readonly sheet: number })[] => {
    if (!typing?.text.startsWith("=")) {
      if (!chosen || chosen.formula === null) return [];
      return desk.file.book.sources(chosen).map((a) => ({
        sheet: a.sheet,
        fromRow: a.row,
        fromColumn: a.column,
        toRow: a.row + a.rows - 1,
        toColumn: a.column + a.columns - 1,
      }));
    }
    const read = desk.understand(typing.text, typing.at);
    const formula = "content" in read && "formula" in read.content ? read.content.formula : null;
    if (formula === null) return [];
    return tokens(formula).flatMap((k) => {
      if (k.kind !== "reference" || k.reference.whole) return [];
      const s = k.reference.sheet === null ? typing.at.sheet : desk.file.book.sheetNamed(k.reference.sheet);
      const { from, to: until } = k.reference;
      return s === null ? [] : [{ sheet: s, ...between(from, until) }];
    });
  }, [desk, chosen, typing, version]);
  const { cut } = clip.current ?? {};
  const frames: Frame[] = [
    ...(filling ? [{ kind: "range" as const, ...filling }] : isOne(block) ? [] : [{ kind: "range" as const, ...block }]),
    { kind: "chosen", ...(merge ?? one(at)) },
    ...(reads && !typing ? [] : sources).filter((s) => s.sheet === sheet).map((s) => ({ kind: "source" as const, ...s })),
    ...(lifted && cut && clip.current?.sheet === sheet && cut.version === desk.version ? [{ kind: "cut" as const, ...cut }] : []),
  ];

  // ── Drawing ─────────────────────────────────────────────────────────────────────────────────────────────────────────

  // biome-ignore lint/correctness/useExhaustiveDependencies: a change moves the sum.
  const numbers = useMemo(() => {
    if (isOne(block)) return null;
    const found: number[] = [];
    const out = desk.filteredOut(sheet);
    for (const c of desk.file.book.cells(sheet))
      if (
        !out.has(c.row) &&
        typeof c.value === "number" &&
        c.row >= block.fromRow &&
        c.row <= block.toRow &&
        c.column >= block.fromColumn &&
        c.column <= block.toColumn
      )
        found.push(c.value);
    return found.length > 1 ? { sum: found.reduce((a, b) => a + b, 0), count: found.length } : null;
  }, [desk, sheet, block.fromRow, block.toRow, block.fromColumn, block.toColumn, version]);
  const amount = (n: number) => formatAmount(lang, n.toFixed(2), 2).replace(/[,.]00$/, "");
  const typingHere = typing && !typing.inBar && typing.at.sheet === sheet ? typing : null;
  const typedMerge = typingHere ? mergeAt(g, typingHere.at.row, typingHere.at.column) : null;
  const box = typingHere
    ? {
        left: g.head.width + (g.x[typingHere.at.column] ?? 0) - 1,
        top: g.head.height + (g.y[typingHere.at.row] ?? 0) - 1,
        width: Math.max(
          (g.x[(typedMerge?.toColumn ?? typingHere.at.column) + 1] ?? 0) - (g.x[typingHere.at.column] ?? 0) + 1,
          Math.min(560, measure(typingHere.text, false) * g.scale + 28),
        ),
        height: (g.y[(typedMerge?.toRow ?? typingHere.at.row) + 1] ?? 0) - (g.y[typingHere.at.row] ?? 0) + 1,
      }
    : null;
  const about = aboutCell === true && !reads;
  const noteHere = desk.sheets[sheet]?.notes.get(cellName(at.row, at.column));
  const tells = (chosen !== null && (chosen.formula !== null || typeof chosen.value === "number")) || noteHere !== undefined;
  useEffect(() => {
    if (tells) setAboutCell((was) => was ?? true);
  }, [tells]);
  const find = (text: string) => {
    const wanted = text.trim();
    const address = /^(?:'?([^!']+)'?!)?(\$?[a-z]{1,3}\$?\d+)$/i.exec(wanted);
    if (address?.[2]) {
      const s = address[1] ? desk.file.book.sheetNamed(address[1]) : sheet;
      if (s !== null) return jump({ sheet: s, row: readReference(address[2]).from.row, column: readReference(address[2]).from.column });
    }
    const word = wanted.toLocaleLowerCase(lang);
    if (word === "") return;
    for (const s of [sheet, ...[...desk.sheets.keys()].filter((i) => i !== sheet && !desk.sheets[i]?.hidden)])
      for (const c of desk.file.book.cells(s))
        if (
          typeof c.value === "string" &&
          c.value.toLocaleLowerCase(lang).includes(word) &&
          !(s === sheet && c.row === at.row && c.column === at.column)
        )
          return jump({ sheet: s, row: c.row, column: c.column });
  };
  return (
    <div
      ref={frame}
      className={cn(
        "grid overflow-hidden rounded-xl border border-border bg-surface",
        about && "@min-[1080px]/work:grid-cols-[minmax(0,1fr)_280px]",
      )}
      style={{ height }}
    >
      <div className="flex min-h-0 min-w-0 flex-col">
        <div className={cn("flex flex-none items-center gap-1.5 border-line border-b p-1.5", reads && "hidden")}>
          <AddressField key={`${sheet} ${blockName(block)}`} label={w.address} address={blockName(wholeBlock)} find={find} />
          <QuietButton
            aria-label={w.sum}
            title={`${w.sum} (${MAC ? "⌥=" : "Alt ="})`}
            className="px-2 font-semibold"
            onClick={() => begin(desk.sum({ sheet, ...at }))}
          >
            Σ
          </QuietButton>
          <LineButton t={t} chosen={chosenNow} act={lines} done={toGrid} />
          <SortButton t={t} sorting={sorting} done={toGrid} />
          <ChartButton t={t} make={chart} />
          <input
            ref={bar}
            aria-label={w.content}
            aria-invalid={typing?.problem ? true : undefined}
            aria-describedby={typing?.problem ? "workbook-problem" : undefined}
            className={cn(FIELD, "h-8 flex-1 font-mono text-note pointer-coarse:h-10 pointer-coarse:text-title")}
            autoComplete="off"
            spellCheck={false}
            value={typing ? typing.text : desk.typed({ sheet, ...at })}
            onFocus={() => (typing ? setTyping({ ...typing, inBar: true }) : begin(null, true))}
            onChange={(e) => typing && setTyping({ ...typing, text: e.target.value, pointed: null, problem: null })}
            onKeyDown={typingKeys}
            onBlur={leaveField}
          />
          <QuietButton
            aria-label={w.beside}
            title={w.beside}
            aria-pressed={aboutCell === true}
            className="hidden px-2 aria-pressed:bg-hover aria-pressed:text-ink @min-[1080px]/work:inline-flex"
            onClick={() => {
              const next = aboutCell !== true;
              setAboutCell(next);
              remember(BESIDE_KEY, next ? "open" : "closed");
              grid.current?.focus({ preventScroll: true });
            }}
          >
            <Icon name="info" />
          </QuietButton>
        </div>
        {reads ? null : (
          <LookTools
            t={t}
            marking={marking}
            look={desk.look({ sheet, ...at })}
            dress={dress}
            line={(l) => act(() => desk.line(sheet, wholeBlock, l))}
            tidy={() => {
              const done = tidied(desk, sheet, measure);
              say(done === null ? w.look.tidyNone : null);
              if (done) act(() => desk.dressEach(sheet, done.cells, done.widths));
            }}
          />
        )}
        {typing?.problem ? (
          <p id="workbook-problem" role="alert" className="m-0 flex-none border-line border-b px-3 py-1.5 text-body text-bad">
            {typing.problem}
          </p>
        ) : null}
        {/* biome-ignore lint/a11y/useSemanticElements: it draws only what is in sight, so it can't be a table (workbook-grid.tsx). */}
        <div
          ref={grid}
          id="workbook-sheet"
          role="grid"
          aria-label={desk.sheets[sheet]?.name}
          aria-keyshortcuts="F6 Shift+F6"
          aria-rowcount={g.rows}
          aria-colcount={g.columns}
          aria-multiselectable="true"
          aria-activedescendant={cellId(at.row, at.column)}
          tabIndex={0}
          style={g.scale === 1 ? undefined : { fontSize: `calc(var(--type-${coarse ? "title" : "body"}) * ${g.scale})` }}
          className="relative min-h-0 flex-1 cursor-cell select-none overflow-auto overscroll-contain text-body tabular-nums outline-none focus-visible:ring-0 pointer-coarse:text-title"
          onScroll={look}
          onKeyDown={keys}
          onPointerDown={down}
          onPointerMove={move}
          onPointerUp={up}
          onPointerCancel={() => {
            drag.current = null;
            tapped.current = null;
            setFilling(null);
            setWidening(null);
          }}
          onDoubleClick={(e) =>
            e.target !== over.current && (e.target as HTMLElement).dataset.filter === undefined && under(e) && !typing
              ? begin(null)
              : undefined
          }
          onCopy={(e) => copy(e, false)}
          onCut={(e) => copy(e, true)}
          onPaste={paste}
          onContextMenu={press}
        >
          <SheetGrid
            desk={desk}
            sheet={sheet}
            g={g}
            sight={sight}
            chosen={at}
            block={wholeBlock}
            frames={frames}
            handle={!typing && !reads}
            measure={measure}
            reading={reading}
            plain={reads}
          >
            <SheetCharts
              t={t}
              lang={lang}
              desk={desk}
              sheet={sheet}
              g={g}
              scroll={scroll}
              picked={picked}
              pick={setPicked}
              reshape={reshape}
              leave={() => {
                setPicked(null);
                grid.current?.focus({ preventScroll: true });
              }}
              measure={plain}
              coarse={coarse}
            />
            {noteHere !== undefined && !typing ? (
              <p
                className={cn(
                  "pointer-events-none absolute z-[6] m-0 max-w-[280px] whitespace-pre-wrap rounded-md border border-line-strong bg-surface px-2.5 py-1.5 text-note text-ink-2 shadow-[0_4px_16px_rgb(0_0_0/0.10)]",
                  // Beside the sheet it is said already.
                  about && "@min-[1080px]/work:hidden",
                )}
                data-note-text=""
                style={{ left: g.head.width + (g.x[(merge?.toColumn ?? at.column) + 1] ?? 0) + 8, top: g.head.height + (g.y[at.row] ?? 0) }}
              >
                {noteHere}
              </p>
            ) : null}
            {typingHere && box ? (
              <input
                ref={over}
                aria-label={fill(w.contentOf, { cell: cellName(typingHere.at.row, typingHere.at.column) })}
                aria-invalid={typingHere.problem ? true : undefined}
                className={cn(
                  "absolute z-[6] border-2 border-selected bg-surface px-1.5 text-ink outline-none",
                  typingHere.problem && "border-bad",
                )}
                autoComplete="off"
                spellCheck={false}
                style={box}
                value={typingHere.text}
                onChange={(e) => setTyping({ ...typingHere, text: e.target.value, pointed: null, problem: null })}
                onKeyDown={typingKeys}
                onBlur={leaveField}
              />
            ) : null}
            {widening ? (
              <div
                aria-hidden="true"
                className="pointer-events-none absolute top-0 bottom-0 z-[6] w-0 border-selected border-l"
                style={{ left: g.head.width + (g.x[widening.column] ?? 0) + widening.pixels }}
              />
            ) : null}
          </SheetGrid>
        </div>
        <div className="flex flex-none items-center gap-3 border-line border-t bg-surface-2 px-1.5 py-1">
          {tabs}
          {filtered ? <Seen t={t} desk={desk} sheet={sheet} filter={filtered} column={at.column} all={lookAll} /> : null}
          <p className="workbook-sum m-0 flex flex-none gap-3 pr-1.5 text-note text-ink-3 tabular-nums" role="status">
            {numbers ? (
              <>
                <span>
                  {w.total} <b className="font-semibold text-ink">{amount(numbers.sum)}</b>
                </span>
                <span>
                  {w.average} <b className="font-semibold text-ink">{amount(numbers.sum / numbers.count)}</b>
                </span>
                <span>
                  {w.count} <b className="font-semibold text-ink">{numbers.count}</b>
                </span>
              </>
            ) : null}
          </p>
          <fieldset className="workbook-zoom m-0 flex flex-none items-center border-0 p-0" aria-label={w.view.size}>
            <QuietButton
              size="icon-sm"
              aria-label={w.view.smaller}
              title={w.view.smaller}
              disabled={g.scale <= 0.5}
              onClick={() => step(false)}
            >
              <Icon name="minus" size={14} />
            </QuietButton>
            <QuietButton
              title={zoom === "fit" ? w.view.usual : w.view.fit}
              aria-label={`${Math.round(g.scale * 100)} %, ${zoom === "fit" ? w.view.usual : w.view.fit}`}
              className={cn("h-7 min-w-[46px] px-1 text-note tabular-nums", zoom === "fit" && "text-selected hover:text-selected")}
              onClick={() => enlarge(zoom === "fit" ? 100 : "fit")}
            >
              {Math.round(g.scale * 100)} %
            </QuietButton>
            <QuietButton size="icon-sm" aria-label={w.view.larger} title={w.view.larger} disabled={g.scale >= 2} onClick={() => step(true)}>
              <Icon name="plus" size={14} />
            </QuietButton>
          </fieldset>
        </div>
      </div>
      {filtering ? (
        <FilterPanel
          t={t}
          desk={desk}
          open={filtering}
          close={() => setFiltering(null)}
          done={() => {
            after();
            grid.current?.scrollTo({ top: 0 });
          }}
        />
      ) : null}
      {pressed ? (
        <PressMenu
          t={t}
          at={pressed}
          chosen={chosenNow}
          act={lines}
          cells={{
            cut: () => copied(true),
            copy: () => copied(false),
            paste: () =>
              void navigator.clipboard
                ?.readText()
                .catch(() => clip.current?.text ?? "")
                .then(pasted),
            clear: () => act(() => desk.clear(sheet, wholeBlock)),
          }}
          sorting={sorting}
          chart={chart}
          close={() => setPressed(null)}
          done={toGrid}
        />
      ) : null}
      {about ? <Beside t={t} desk={desk} sheet={sheet} at={at} cell={chosen} jump={jump} back={trail.length > 0 ? goBack : null} /> : null}
    </div>
  );
}

/** How many of a filtered list's rows are in sight, and the way to all of them. */
function Seen({
  t,
  desk,
  sheet,
  filter,
  column,
  all,
}: {
  t: DesktopUi;
  desk: Desk;
  sheet: number;
  filter: Filter;
  column: number | null;
  all: () => void;
}) {
  const w = t.workbooks.filter;
  const { version } = desk;
  // biome-ignore lint/correctness/useExhaustiveDependencies: a change may put a row in the list.
  const { shown, all: count, sum } = useMemo(() => inSight(desk, sheet, filter, column), [desk, sheet, filter, column, version]);
  return (
    <p className="workbook-seen m-0 flex flex-none items-center gap-1 text-ink-2 text-note tabular-nums" role="status">
      <Icon name="filter" size={13} className="text-selected" />
      {fill(w.stands, { shown, all: count })}
      {sum === null ? null : <b className="ml-1.5 font-semibold text-ink">Σ {sum}</b>}
      <QuietButton size="icon-sm" aria-label={w.all} title={w.all} className="pointer-coarse:size-11" onClick={all}>
        <Icon name="close" />
      </QuietButton>
    </p>
  );
}

/** Where the sheet is, and the way to another place: an address, or a word to find. */
function AddressField({ label, address, find }: { label: string; address: string; find: (text: string) => void }) {
  const [text, setText] = useState(address);
  return (
    <input
      data-address=""
      aria-label={label}
      title={label}
      className={cn(FIELD, "h-8 w-[104px] flex-none px-2 text-center text-body tabular-nums pointer-coarse:h-10")}
      autoComplete="off"
      value={text}
      onFocus={(e) => e.currentTarget.select()}
      onChange={(e) => setText(e.target.value)}
      onBlur={() => setText(address)}
      onKeyDown={(e) => {
        if (e.key !== "Enter") return;
        e.preventDefault();
        find(text);
      }}
    />
  );
}

/** Beside the sheet: what the number is, what it comes from and what uses it, each a press away. */
function Beside({
  t,
  desk,
  sheet,
  at,
  cell,
  jump,
  back,
}: {
  t: DesktopUi;
  desk: Desk;
  sheet: number;
  at: Spot;
  cell: Cell | null;
  jump: (to: Place) => void;
  back: (() => void) | null;
}) {
  const w = t.workbooks;
  const place = { sheet, ...at };
  const note = desk.sheets[sheet]?.notes.get(cellName(at.row, at.column));
  const said = desk.shows(cell);
  const isWords = typeof cell?.value === "string" && cell.formula === null;
  const doubt = desk.doubt(cell);
  const where = (s: number, name: string) => (s === sheet ? name : `${desk.sheets[s]?.name ?? ""} ${name}`);
  const sources = cell?.formula ? desk.file.book.sources(cell) : [];
  const users = cell ? desk.file.book.users(cell) : [];
  const row = (key: string, to: Place, name: string, value: string, address: string) => (
    <li key={key}>
      <button
        type="button"
        className="-mx-2 grid w-[calc(100%+1rem)] cursor-pointer grid-cols-[minmax(0,1fr)_auto] gap-x-2.5 rounded-md border-0 bg-transparent px-2 py-1 text-left text-body hover:bg-hover pointer-coarse:py-2.5"
        onClick={() => jump(to)}
      >
        <span className="truncate text-ink">{name || address}</span>
        <span className="tabular-nums">{value}</span>
        <span className="col-span-2 truncate text-note text-ink-3">{address}</span>
      </button>
    </li>
  );
  const list = (title: string, rows: ReactNode[], more: number) =>
    rows.length === 0 ? null : (
      <section>
        <h3 className="mt-4 mb-1 font-medium text-note text-ink-3">{title}</h3>
        <ul className="m-0 list-none p-0">{rows}</ul>
        {more > 0 ? <p className="m-0 mt-1 text-note text-ink-3">{fill(w.more, { count: more })}</p> : null}
      </section>
    );
  return (
    <aside
      aria-label={w.beside}
      className="workbook-beside hidden min-h-0 overflow-auto border-line border-l px-4 py-3.5 @min-[1080px]/work:block"
    >
      <div className="flex items-baseline justify-between gap-2">
        <h2 className="m-0 truncate font-medium text-note text-ink-3">{cellName(at.row, at.column)}</h2>
        {back ? (
          <button type="button" className={cn(LINK, "text-note")} onClick={back}>
            {w.goBack}
          </button>
        ) : null}
      </div>
      {cell && said !== "" && !isWords ? (
        <>
          <p className="m-0 mt-1.5 text-body text-ink-2">
            {[desk.name(place), desk.heading(place)].filter((x, i, all) => x && all.indexOf(x) === i).join(" · ")}
          </p>
          <p
            className={cn(
              "m-0 mt-0.5 truncate font-semibold text-figure tabular-nums tracking-[-0.02em]",
              isError(cell.value) && "text-bad",
            )}
          >
            {said}
          </p>
        </>
      ) : null}
      {desk.circular(place) ? (
        <p className="m-0 mt-3 border-warn border-l-2 pl-2.5 text-note text-ink-2">
          {fill(w.circular, { cell: cellName(at.row, at.column) })}
        </p>
      ) : null}
      {doubt ? (
        <p className="m-0 mt-3 border-warn border-l-2 pl-2.5 text-note text-ink-2">
          {doubt.kind === "differs"
            ? fill(w.differs, { omnie: typeof doubt.omnie === "number" ? String(doubt.omnie) : String(doubt.omnie ?? "") })
            : fill(isError(cell?.value) ? w.unknown : doubt.outdated ? w.outdated : w.unreadable, { why: doubt.why })}
        </p>
      ) : null}
      {note ? <p className="m-0 mt-3 whitespace-pre-wrap border-line-strong border-l-2 pl-2.5 text-note text-ink-2">{note}</p> : null}
      {list(
        w.from,
        sources.slice(0, 9).map((a) => {
          const first = { sheet: a.sheet, row: a.row, column: a.column };
          const single = a.rows === 1 && a.columns === 1;
          const address = blockName({
            fromRow: a.row,
            fromColumn: a.column,
            toRow: a.row + a.rows - 1,
            toColumn: a.column + a.columns - 1,
          });
          return row(
            `${a.sheet} ${address}`,
            first,
            single ? desk.name(first) : (desk.heading(first) ?? ""),
            single ? desk.shows(desk.cell(first)) : "",
            where(a.sheet, address),
          );
        }),
        sources.length - 9,
      )}
      {list(
        w.usedIn,
        users
          .slice(0, 8)
          .map((c) => row(`${c.sheet} ${c.row} ${c.column}`, c, desk.name(c), desk.shows(c), where(c.sheet, cellName(c.row, c.column)))),
        users.length - 8,
      )}
    </aside>
  );
}

// ── On a phone ────────────────────────────────────────────────────────────────────────────────────────────────────────

function SheetList({
  t,
  lang,
  desk,
  sheet,
  after,
  say,
  reshape,
  order,
  lookAll,
}: {
  t: DesktopUi;
  lang: Lang;
  desk: Desk;
  sheet: number;
  after: () => void;
  say: (words: string | null) => void;
  reshape: Reshape;
  order: Order;
  lookAll: () => void;
}) {
  const w = t.workbooks;
  const { lines, columns, first, nameOf } = linesOf(desk, sheet);
  const { version } = desk;
  // biome-ignore lint/correctness/useExhaustiveDependencies: a change may be a row of the table.
  const reading = useMemo(() => readingOf(desk, sheet, measure), [desk, sheet, version]);
  /** A line just put in: it has nothing in it yet, so the list alone wouldn't show it. */
  const [fresh, setFresh] = useState<{ readonly row: number; readonly fields: readonly { column: number; name: string }[] } | null>(null);
  const under = async (row: number) => {
    const fields = [...desk.file.book.cells(sheet)]
      .filter((c) => c.row === row && c.value !== null && c.value !== "" && desk.sheets[sheet]?.widths.get(c.column) !== 0)
      .sort((a, b) => a.column - b.column)
      .map((c) => ({ column: c.column, name: nameOf(c.column, row) ?? (typeof c.value === "string" ? w.lines.name : "") }));
    if (!(await reshape({ kind: "insert", sheet, axis: "row", at: row + 1, count: 1 }))) return;
    setOpen(null);
    setFresh({ row: row + 1, fields });
  };
  // At the foot of a list that has no sum there, and in an empty sheet: a phone had nowhere to begin (the audit of 2026-12-26).
  const last = lines.at(-1);
  const goesOn = last?.kind !== "line" || (!last.strong && last.cells.every((c) => !c.formula));
  const atFoot = () => {
    const row = Math.max(
      fresh?.row ?? -1,
      ...[...desk.file.book.cells(sheet)].filter((c) => c.value !== null && c.value !== "").map((c) => c.row),
      -1,
    );
    const like = last ? [...desk.file.book.cells(sheet)].filter((c) => c.row === last.row && c.value !== null && c.value !== "") : [];
    const fields = like
      .filter((c) => desk.sheets[sheet]?.widths.get(c.column) !== 0)
      .sort((a, b) => a.column - b.column)
      .map((c) => ({
        column: c.column,
        name: nameOf(c.column, last?.row ?? 0) ?? (typeof c.value === "string" ? w.lines.name : w.lines.amount),
      }));
    const first = [
      { column: 0, name: w.lines.name },
      { column: 1, name: w.lines.amount },
    ];
    // Drawn at once, so the field is there to be typed in from this same press: a phone's keyboard comes up for no other.
    flushSync(() => {
      setOpen(null);
      setFresh({ row: row + 1, fields: fields.length > 1 ? fields : first });
    });
    box.current?.querySelector<HTMLInputElement>("[data-new] input")?.focus();
  };
  const remove = async (row: number) => {
    if (!(await reshape({ kind: "remove", sheet, axis: "row", at: row, count: 1 }))) return;
    setOpen(null);
    setFresh(null);
  };
  const [column, setColumn] = useState(first);
  // The one shown is marked, and in sight: it could start off the edge, and the figures belonged to nothing.
  const marked = useCallback((e: HTMLButtonElement | null) => e?.scrollIntoView({ block: "nearest", inline: "center" }), []);
  const [open, setOpen] = useState<number | null>(null);
  const bar = useRef<HTMLDivElement>(null);
  const [filtering, setFiltering] = useState<FilterOpen | null>(null);
  const filtered = filterOn(desk, sheet);
  /** By the column the lines show. */
  const sorting: Sorting = {
    find: () => {
      if (column === null) return null;
      const all = { fromRow: 0, toRow: desk.file.book.sheet(sheet).used.row, fromColumn: column, toColumn: column };
      return sortable(desk, sheet, { row: 0, column }, all);
    },
    get filter() {
      const what = column === null ? null : filterable(desk, sheet, { row: 0, column }, true);
      const y = () => bar.current?.getBoundingClientRect().bottom ?? 0;
      return {
        open: what ? () => setTimeout(() => setFiltering({ x: 12, y: y(), what: likeliest(desk, what) }), 0) : null,
        only: null,
        all: filtered ? lookAll : null,
      };
    },
    sort: (what, falling) => {
      setOpen(null);
      setFresh(null);
      order(what, falling);
    },
  };
  const charts = desk.sheets[sheet]?.charts ?? [];
  const [picked, setPicked] = useState<number | null>(null);
  const [box, width] = useWidth();
  /** The line the new one stands under; none, and it is the first. */
  const above = fresh ? lines.findLast((l) => l.row < fresh.row) : undefined;
  const freshLine = fresh ? (
    <section key={fresh.row} data-new="" aria-label={w.lines.new} className="grid gap-2.5 border-line border-b bg-surface-2 px-4 pt-3 pb-4">
      <h2 className="m-0 font-semibold text-title">{w.lines.new}</h2>
      {fresh.fields.map((f) => (
        <LineField key={f.column} t={t} desk={desk} at={{ sheet, row: fresh.row, column: f.column }} name={f.name} after={after} />
      ))}
    </section>
  ) : null;
  /** The shown column as a chart, on top of the list. */
  const chart = async () => {
    const all = { fromRow: 0, toRow: desk.file.book.sheet(sheet).used.row, fromColumn: column ?? 0, toColumn: column ?? 0 };
    const made = column === null ? null : chartFrom(desk, sheet, { row: 0, column }, all);
    if (!made) return say(w.chart.none);
    if (await reshape(addedTo(desk, sheet, geometryOf(desk, sheet, 38, measure), made, Number.POSITIVE_INFINITY))) setPicked(charts.length);
  };
  return (
    <div ref={box} id="workbook-sheet" role="tabpanel" aria-label={desk.sheets[sheet]?.name}>
      {charts.length > 0 ? (
        <div className="mb-3 grid gap-3">
          {charts.map((c, nth) => (
            <ChartCard
              // biome-ignore lint/suspicious/noArrayIndexKey: a chart is its place in the file.
              key={nth}
              t={t}
              lang={lang}
              desk={desk}
              sheet={sheet}
              nth={nth}
              chart={c}
              width={width}
              // Bars need a line each; the rest is as wide as the phone, and no taller than it needs to be.
              height={c.series[0]?.kind === "bar" ? Math.min(560, Math.max(220, c.size?.height ?? 300)) : 250}
              picked={picked === nth}
              pick={() => setPicked(nth)}
              reshape={reshape}
              leave={() => setPicked(null)}
              measure={plain}
              coarse
            />
          ))}
        </div>
      ) : null}
      {columns.length > 1 ? (
        <div ref={bar} className="mb-2 flex gap-1">
          <fieldset className="m-0 flex min-w-0 flex-1 gap-1 overflow-x-auto border-0 p-0 [scrollbar-width:none]" aria-label={w.column}>
            {columns.map((c) => (
              <button
                key={c.column}
                ref={c.column === first ? marked : undefined}
                type="button"
                aria-pressed={c.column === column}
                className={cn(
                  "h-10 flex-none cursor-pointer whitespace-nowrap rounded-md border border-border bg-surface px-3 text-body text-ink-2",
                  c.column === column && ["border-primary bg-primary font-semibold text-primary-foreground", ON],
                )}
                onClick={() => setColumn(c.column)}
              >
                {c.name}
              </button>
            ))}
          </fieldset>
          <SortButton t={t} sorting={sorting} className="size-11 flex-none" />
          <ChartButton t={t} make={() => void chart()} className="size-11 flex-none" />
        </div>
      ) : null}
      {filtered ? (
        <div className="mb-2 flex justify-end">
          <Seen t={t} desk={desk} sheet={sheet} filter={filtered} column={column} all={lookAll} />
        </div>
      ) : null}
      {filtering ? (
        <FilterPanel
          t={t}
          desk={desk}
          open={filtering}
          columns={headsOf(desk, filtering.what)}
          turn={(c) => setFiltering({ ...filtering, what: byColumn(desk, filtering.what, c) })}
          close={() => setFiltering(null)}
          done={after}
        />
      ) : null}
      {lines.length === 0 && !fresh ? <p className="m-0 px-1 py-8 text-center text-ink-3">{w.emptySheet}</p> : null}
      <div className={cn("overflow-hidden rounded-xl border border-border bg-surface", lines.length === 0 && !fresh && "hidden")}>
        {lines.map((l) => (
          <Fragment key={l.row}>
            {l.row === fresh?.row ? null : l.kind === "heading" ? (
              <h2 className="m-0 border-line border-b bg-surface-2 px-4 pt-4 pb-2 font-semibold text-body text-ink-2">{l.name}</h2>
            ) : l.kind === "text" ? (
              <p className="m-0 border-line border-b px-4 py-3 text-title text-ink-2">{l.name}</p>
            ) : (
              <SheetLine
                t={t}
                desk={desk}
                sheet={sheet}
                line={l}
                column={column}
                reading={reading}
                open={open === l.row}
                toggle={() => {
                  setOpen(open === l.row ? null : l.row);
                  setFresh(null);
                }}
                after={after}
                under={() => void under(l.row)}
                remove={() => void remove(l.row)}
              />
            )}
            {fresh && l.row === above?.row ? freshLine : null}
          </Fragment>
        ))}
        {fresh && !above ? freshLine : null}
      </div>
      {goesOn ? (
        <Button type="button" variant="outline" className="mt-3 h-11 w-full text-title" onClick={atFoot}>
          <Icon name="plus" />
          {w.lines.new}
        </Button>
      ) : null}
    </div>
  );
}

function SheetLine({
  t,
  desk,
  sheet,
  line,
  column,
  reading,
  open,
  toggle,
  after,
  under,
  remove,
}: {
  t: DesktopUi;
  desk: Desk;
  sheet: number;
  line: Extract<Line, { kind: "line" }>;
  column: number | null;
  reading: Reading;
  open: boolean;
  toggle: () => void;
  after: () => void;
  /** Puts a line in under this one, or takes this one out. */
  under: () => void;
  remove: () => void;
}) {
  const w = t.workbooks.lines;
  const shown = line.numbers.find((c) => c.column === column) ?? line.numbers.at(-1) ?? line.cells[0] ?? null;
  const { look, bar, icon } = desk.appears(shown);
  // What the sheet's own rules, or a mark, make of the figure: a phone shows one column, so it says it all the more.
  const ruled = shown !== null && look.fill !== desk.look(shown).fill ? look.fill : null;
  const ink = shown !== null && look.color !== desk.look(shown).color ? look.color : null;
  const note = line.cells.map((c) => desk.sheets[sheet]?.notes.get(cellName(c.row, c.column))).find((n) => n !== undefined);
  return (
    <div className="border-line border-b last:border-b-0">
      <button
        type="button"
        aria-expanded={open}
        className="relative grid min-h-[52px] w-full cursor-pointer grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 border-0 bg-transparent px-4 py-2.5 text-left text-title"
        onClick={toggle}
      >
        {bar && bar.share > 0 ? (
          <i
            aria-hidden="true"
            data-bar={Math.round(bar.share * 100)}
            className="absolute bottom-0 left-0 h-[3px] rounded-r-full bg-[var(--bar-day)] dark:bg-[var(--bar-night)]"
            style={{ width: `${bar.share * 100}%`, "--bar-day": bar.color, "--bar-night": nightLine(bar.color) } as CSSProperties}
          />
        ) : null}
        <span className={cn("[overflow-wrap:anywhere]", line.strong && "font-semibold")}>
          {line.name}
          {note === undefined ? null : (
            <i aria-hidden="true" className="ml-1.5 inline-block size-1.5 rounded-full bg-selected align-middle" />
          )}
        </span>
        <span
          style={
            {
              ...(ruled ? { "--fill-behind": ruled, "--fill-night": nightFill(ruled) } : {}),
              ...(ink ? { "--ink-own": ink, "--ink-night": nightInk(ink, ruled) } : {}),
            } as CSSProperties
          }
          className={cn(
            ruled && "-mr-1.5 rounded-[4px] bg-[var(--fill-behind)] px-1.5 dark:bg-[var(--fill-night)]",
            ink && "text-[var(--ink-own)] dark:text-[var(--ink-night)]",
            "max-w-[45vw] text-right tabular-nums",
            // Words may take a second line; a number is never broken over two.
            typeof shown?.value === "string" ? "[overflow-wrap:anywhere]" : "truncate",
            line.strong && "font-semibold",
            (isError(shown?.value) || (typeof shown?.value === "number" && shown.value < 0)) && "text-bad",
          )}
        >
          {icon ? <Sign sign={icon} className="mr-1.5 inline-block align-[-1px]" /> : null}
          {saidAs(desk, reading, shown)}
        </span>
      </button>
      {open ? (
        <div className="grid gap-2.5 bg-surface-2 px-4 pt-1 pb-4">
          {note === undefined ? null : (
            <p className="m-0 whitespace-pre-wrap border-selected border-l-2 pl-2.5 text-body text-ink-2">{note}</p>
          )}
          {line.cells.map((c) => (
            <LineField key={c.column} t={t} desk={desk} at={{ sheet, row: c.row, column: c.column }} after={after} />
          ))}
          <div className="-mx-2.5 mt-1 flex justify-between gap-2">
            <QuietButton className="h-11 text-title" onClick={under}>
              <Icon name="rowBelow" />
              {w.under}
            </QuietButton>
            <QuietButton size="icon" className="size-11" aria-label={w.remove} title={w.remove} onClick={remove}>
              <Icon name="remove" />
            </QuietButton>
          </div>
        </div>
      ) : null}
    </div>
  );
}

/** One cell of a line: typed over where it was typed in, shown where it is worked out. */
function LineField({ t, desk, at, name: called, after }: { t: DesktopUi; desk: Desk; at: Place; name?: string; after: () => void }) {
  const cell = desk.cell(at);
  const typed = desk.typed(at);
  const [text, setText] = useState(typed);
  const [problem, setProblem] = useState(false);
  const last = useRef(typed);
  // Changed elsewhere (Fortryd): shown as it now is.
  useEffect(() => {
    if (last.current !== typed) setText(typed);
    last.current = typed;
  }, [typed]);
  const name = called || (desk.heading(at) ?? cellName(at.row, at.column));
  const id = `line-${at.sheet}-${at.row}-${at.column}`;
  if (cell?.formula)
    return (
      <div className="flex min-h-10 items-center justify-between gap-3 text-title">
        <span className="text-ink-2">{name}</span>
        <span className="tabular-nums">{desk.shows(cell)}</span>
      </div>
    );
  const number = typeof cell?.value === "number" && !isDateFormat(desk.look(at).format);
  const keep = () => {
    if (text === typed) return;
    const read = desk.understand(text, at);
    if ("problem" in read) return setProblem(true);
    setProblem(false);
    desk.change([{ ...at, ...read } satisfies Edit]);
    after();
  };
  return (
    <div className="flex min-h-10 flex-wrap items-center justify-between gap-x-3 text-title">
      <label htmlFor={id} className="text-ink-2">
        {name}
      </label>
      <input
        id={id}
        className={cn(FIELD, "h-11 w-[52%] text-lead", number && "text-right tabular-nums")}
        inputMode={number ? "decimal" : undefined}
        autoComplete="off"
        aria-invalid={problem || undefined}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onBlur={keep}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
        }}
      />
      {problem ? (
        <p role="alert" className="m-0 w-full text-body text-bad">
          {t.workbooks.formulaProblem}
        </p>
      ) : null}
    </div>
  );
}
