import { type Cell, cellName, columnName, type Edge, isError, type Look, SIDES } from "@omnie/workbook";
import { type ComponentProps, type CSSProperties, Fragment, memo, type ReactNode } from "react";
import { Icon } from "../icons.tsx";
import "../icons-sheet.ts";
import { cn } from "../lib/utils.ts";
import type { Block, Desk } from "../lib/workbooks/desk.ts";
import { type Geometry, mergeAt } from "../lib/workbooks/geometry.ts";
import { nightFill, nightInk, nightLine } from "../lib/workbooks/night.ts";
import { dressedAs, type Reading, saidAs, spot } from "../lib/workbooks/reading.ts";
import { Sign } from "./workbook-marks.tsx";

// A sheet as Excel draws it: only the cells in sight, in four layers, so the frozen rows and columns and the heads stay where
// they are while the rest moves under them.

/** The rows and columns in sight, frozen ones apart. */
export interface Sight {
  readonly fromRow: number;
  readonly toRow: number;
  readonly fromColumn: number;
  readonly toColumn: number;
}
/** A frame round a block of cells: the one chosen, those chosen with it, or what a formula reads. */
export interface Frame extends Block {
  readonly kind: "chosen" | "range" | "source" | "cut";
}
export const cellId = (row: number, column: number) => `wb-${row}-${column}`;

// The grid's roles, each said once. It draws only what is in sight, in layers, so it can't be a <table>; and the grid holds
// the focus, naming the cell chosen (aria-activedescendant), so neither a row nor a cell takes it.
function Group(props: ComponentProps<"div">) {
  // biome-ignore lint/a11y/useSemanticElements: see above.
  return <div role="rowgroup" {...props} />;
}
function Row({ row, children }: { row: number; children: ReactNode }) {
  return (
    // biome-ignore lint/a11y/useSemanticElements lint/a11y/useFocusableInteractive: see above.
    <div role="row" aria-rowindex={row + 1}>
      {children}
    </div>
  );
}
function GridCell({ row, column, ghost, ...props }: { row: number; column: number; ghost: boolean } & ComponentProps<"div">) {
  if (ghost) return <div aria-hidden="true" data-runs-on="" {...props} />;
  // biome-ignore lint/a11y/useSemanticElements lint/a11y/useFocusableInteractive: see above.
  return <div role="gridcell" id={cellId(row, column)} aria-colindex={column + 1} {...props} />;
}

const LINE = "absolute bg-line";
/** Fonts so usual that a sheet in them is drawn in Omnie's own, which every device has. */
const USUAL = /^(?:calibri|arial|aptos|helvetica)/i;
/** A size in points as it is drawn: the usual 10 and 11 as the page's own 13px, the rest beside it. */
export const pixels = (size: number): number => (size >= 10 && size <= 11 ? 13 : Math.max(9, Math.min(48, Math.round(size * 1.25))));
const WEIGHT = { thin: 1, dotted: 1, dashed: 1, medium: 2, double: 3, thick: 3 } as const;
/** The file's own colours, and what each is on a dark page (lib/workbooks/night.ts). */
const COLORED = "bg-[var(--fill-behind)] dark:bg-[var(--fill-night)]";
const INKED = "text-[var(--ink-own)] dark:text-[var(--ink-night)]";
const colored = (look: Look) => ({
  ...(look.fill ? { "--fill-behind": look.fill, "--fill-night": nightFill(look.fill) } : {}),
  ...(look.color ? { "--ink-own": look.color, "--ink-night": nightInk(look.color, look.fill) } : {}),
});
const HEAD =
  "absolute grid place-items-center overflow-hidden border-line border-r border-b bg-surface-2 text-note text-ink-3 tabular-nums";

const Cells = memo(function Cells({
  desk,
  sheet,
  g,
  sight,
  chosen,
  measure,
  reading,
  plain,
}: {
  desk: Desk;
  sheet: number;
  g: Geometry;
  sight: Sight;
  chosen: { readonly row: number; readonly column: number };
  measure: (text: string, bold: boolean) => number;
  /** What is drawn over the file's own looks, where the sheet is only read. */
  reading: Reading | null;
  /** No lines between the cells but the file's own. */
  plain: boolean;
  /** Changes with every change to the workbook, so what is drawn does too. */
  version: number;
}) {
  const { x, y } = g;
  const leftOf = (c: number) => g.head.width + (x[c] ?? 0);
  const topOf = (r: number) => g.head.height + (y[r] ?? 0);
  if (sight.toRow < sight.fromRow || sight.toColumn < sight.fromColumn) return null;
  const left = leftOf(sight.fromColumn);
  const right = leftOf(sight.toColumn + 1);
  const top = topOf(sight.fromRow);
  const bottom = topOf(sight.toRow + 1);
  const lines: ReactNode[] = [];
  if (!plain && desk.sheets[sheet]?.gridlines !== false) {
    for (let c = sight.fromColumn; c <= sight.toColumn; c += 1)
      lines.push(<i key={`c${c}`} className={LINE} style={{ left: leftOf(c + 1) - 1, top, width: 1, height: bottom - top }} />);
    for (let r = sight.fromRow; r <= sight.toRow; r += 1)
      lines.push(<i key={`r${r}`} className={LINE} style={{ left, top: topOf(r + 1) - 1, width: right - left, height: 1 }} />);
  }
  const text = (cell: Cell | null) => saidAs(desk, reading, cell);
  const filters = desk.sheets[sheet]?.filters ?? [];
  /** The button on a filtered list's heads, as Excel has it: filled where its column hides rows. */
  const button = (row: number, column: number): "idle" | "on" | null => {
    const f = filters.find((x) => x.area.fromRow === row && column >= x.area.fromColumn && column <= x.area.toColumn);
    return f ? (f.columns.some((c) => c.column === column) ? "on" : "idle") : null;
  };
  const at = (row: number, column: number) => desk.file.book.cell(sheet, row, column);
  const notes = desk.sheets[sheet]?.notes;
  /** `ghost`: words from a frozen column, drawn again where they run on past it; no cell of their own. */
  const draw = (row: number, column: number, merge: Block | null, ghost = false) => {
    const cell = at(row, column);
    const here = !ghost && chosen.row === row && chosen.column === column;
    const note = ghost ? undefined : notes?.get(cellName(row, column));
    if (!cell && !here && note === undefined) return null;
    const { look: own, bar, icon } = desk.appears(cell);
    const look = dressedAs(own, reading?.dressed.get(spot(row, column)));
    const said = text(cell);
    const lined = SIDES.some((s) => look.edges[s]);
    if (said === "" && !look.filled && !lined && !merge && !here && note === undefined) return null;
    const number = typeof cell?.value === "number";
    const wraps = look.wraps || (merge !== null && !number && merge.toRow > merge.fromRow);
    const across = look.across ?? (number || typeof cell?.value === "boolean" ? "right" : "left");
    let last = merge?.toColumn ?? column;
    // Words run on over the empty cells beside them, as in Excel.
    if (!number && !wraps && across === "left" && !merge && said !== "") {
      const needs = ((measure(said, look.bold) * pixels(look.size)) / 13) * g.scale + 14;
      while (
        last + 1 < g.columns &&
        leftOf(last + 1) - leftOf(column) < needs &&
        text(at(row, last + 1)) === "" &&
        !mergeAt(g, row, last + 1)
      )
        last += 1;
    }
    // A hidden column's words stay in it.
    if (!merge && x[column] === x[column + 1]) return null;
    if (ghost && last < g.frozenColumns) return null;
    const width = leftOf(last + 1) - leftOf(column);
    const height = topOf((merge?.toRow ?? row) + 1) - topOf(row);
    if (width === 0 || height === 0) return null;
    const doubt = desk.doubt(cell);
    const filter = ghost ? null : button(row, column);
    // A cell's lines lie on the sheet's, so two cells' meet.
    const edge = (side: (typeof SIDES)[number], e: Edge) => {
      const thick = WEIGHT[e.weight];
      const upright = side === "left" || side === "right";
      const x = side === "right" ? leftOf(last + 1) : leftOf(column);
      const y = side === "bottom" ? topOf((merge?.toRow ?? row) + 1) : topOf(row);
      const kind = e.weight === "dotted" || e.weight === "dashed" || e.weight === "double" ? e.weight : "solid";
      const from = Math.floor(thick / 2) + 1;
      return (
        <i
          key={side}
          aria-hidden="true"
          data-edge={side}
          className={cn("absolute z-[1]", e.color ? "border-[var(--edge)] dark:border-[var(--edge-night)]" : "border-ink")}
          style={{
            left: upright ? x - from : x - 1,
            top: upright ? y - 1 : y - from,
            ...(upright
              ? { height: height + 1, borderLeftWidth: thick, borderLeftStyle: kind }
              : { width: width + 1, borderTopWidth: thick, borderTopStyle: kind }),
            ...(e.color ? { "--edge": e.color, "--edge-night": nightLine(e.color) } : {}),
          }}
        />
      );
    };
    const edges = lined ? SIDES.flatMap((s) => (look.edges[s] ? [edge(s, look.edges[s])] : [])) : [];
    const drawn = (
      <GridCell
        key={column}
        row={row}
        column={column}
        ghost={ghost}
        aria-selected={here || undefined}
        title={note}
        className={cn(
          "absolute flex overflow-hidden whitespace-pre px-1.5 text-ink",
          look.down === "center" ? "items-center" : look.down === "top" ? "items-start pt-[2px]" : "items-end pb-[3px]",
          across === "right" && "justify-end text-right",
          across === "center" && "justify-center text-center",
          wraps && "whitespace-pre-wrap leading-[1.3]",
          look.bold && "font-bold",
          look.italic && "italic",
          look.underline && "underline underline-offset-2",
          look.struck && "line-through",
          look.fill
            ? COLORED
            : (last > column || merge) &&
                said !== "" &&
                (row === chosen.row ? "bg-[color-mix(in_srgb,var(--selected)_6%,var(--surface))]" : "bg-surface"),
          cell?.formula && cell.value === 0 && !look.color && "text-ink-3",
          look.color && INKED,
          isError(cell?.value) && "text-bad",
          filter && "pr-[22px] pointer-coarse:pr-[34px]",
          doubt && "underline decoration-ink-3 decoration-wavy underline-offset-[3px]",
        )}
        style={{
          left: leftOf(column),
          top: topOf(row),
          // A colour fills its cell, so a band of them has no seams; else the sheet's own lines show.
          width: look.fill ? width : width - 1,
          height: look.fill ? height : height - 1,
          // A filled cell is a pixel taller, down over its line: its words stand on the same line as the ones beside it.
          ...(look.fill && look.down !== "center" && look.down !== "top" ? { paddingBottom: 4 } : {}),
          ...(look.indent > 0 ? { paddingLeft: 6 + look.indent * 9 * g.scale } : {}),
          ...colored(look),
          ...(pixels(look.size) === 13 ? {} : { fontSize: pixels(look.size) * g.scale, ...(wraps ? {} : { lineHeight: 1.2 }) }),
          ...(USUAL.test(look.font) ? {} : { fontFamily: `"${look.font.replaceAll('"', "")}", system-ui, sans-serif` }),
        }}
      >
        {bar && bar.share > 0 ? (
          <i
            aria-hidden="true"
            data-bar={Math.round(bar.share * 100)}
            className="absolute inset-y-[3px] left-[3px] rounded-[2px] [--bar:var(--bar-day)] dark:[--bar:var(--bar-night)]"
            style={
              {
                width: `calc((100% - 6px) * ${bar.share})`,
                "--bar-day": bar.color,
                "--bar-night": nightFill(bar.color),
                background: bar.fades
                  ? "linear-gradient(to right, var(--bar), color-mix(in srgb, var(--bar) 25%, transparent))"
                  : "var(--bar)",
              } as CSSProperties
            }
          />
        ) : null}
        {icon ? (
          <Sign
            sign={icon}
            size={Math.round(12 * g.scale)}
            className={cn("absolute top-1/2 -translate-y-1/2", icon.alone ? "left-1/2 -translate-x-1/2" : "left-1.5")}
          />
        ) : null}
        <span className={cn("relative min-w-0 overflow-hidden", icon?.alone && "sr-only")}>{said}</span>
        {note === undefined ? null : (
          <i
            aria-hidden="true"
            data-note=""
            className="absolute top-0 right-0 border-t-[7px] border-t-selected border-l-[7px] border-l-transparent"
          />
        )}
        {filter ? (
          <span
            aria-hidden="true"
            data-filter={column}
            data-on={filter === "on" ? "" : undefined}
            className={cn(
              "absolute inset-y-0 right-0 grid w-5 cursor-pointer place-items-center text-ink-3 hover:text-ink pointer-coarse:w-8",
              filter === "on" && "text-selected hover:text-selected",
            )}
          >
            <Icon name={filter === "on" ? "filter" : "down"} size={13} className="pointer-events-none" />
          </span>
        ) : null}
      </GridCell>
    );
    if (edges.length === 0) return drawn;
    return (
      <Fragment key={column}>
        {drawn}
        {edges}
      </Fragment>
    );
  };
  const rows: ReactNode[] = [];
  // Words from further left may run into sight, and a merged cell's own corner may be out of it.
  const before = Math.max(sight.fromColumn === g.frozenColumns ? g.frozenColumns : 0, sight.fromColumn - 12);
  const corners = g.merged.filter(
    (m) =>
      m.fromRow <= sight.toRow &&
      m.toRow >= sight.fromRow &&
      m.fromColumn <= sight.toColumn &&
      m.toColumn >= sight.fromColumn &&
      (m.fromRow < sight.fromRow || m.fromColumn < before),
  );
  for (let r = sight.fromRow; r <= sight.toRow; r += 1) {
    if (topOf(r + 1) === topOf(r)) continue;
    const cells: ReactNode[] = [];
    if (sight.fromColumn === g.frozenColumns)
      for (let c = 0; c < g.frozenColumns; c += 1)
        if (!mergeAt(g, r, c) && typeof at(r, c)?.value === "string") {
          const over = draw(r, c, null, true);
          if (over) cells.push(over);
        }
    for (let c = before; c <= sight.toColumn; c += 1) {
      const merge = mergeAt(g, r, c);
      if (merge && (merge.fromRow !== r || merge.fromColumn !== c)) continue;
      if (c < sight.fromColumn && !merge && typeof at(r, c)?.value !== "string") continue;
      const drawn = draw(r, c, merge);
      if (drawn) cells.push(drawn);
    }
    if (cells.length > 0)
      rows.push(
        <Row key={r} row={r}>
          {cells}
        </Row>,
      );
  }
  return (
    <>
      <div aria-hidden="true">{lines}</div>
      {rows}
      {corners.map((m) => (
        <Row key={`m${m.fromRow} ${m.fromColumn}`} row={m.fromRow}>
          {draw(m.fromRow, m.fromColumn, m)}
        </Row>
      ))}
    </>
  );
});

/** The row of the cell chosen, quietly lit, so the eye finds its name across a wide sheet. Under the cells: a colour somebody chose
 * stands. */
function Lit({ g, chosen, last }: { g: Geometry; chosen: Block | null; last: { readonly row: number; readonly column: number } }) {
  if (!chosen || chosen.fromRow > last.row || chosen.fromColumn > last.column) return null;
  const [top, foot] = [g.y[chosen.fromRow] ?? 0, g.y[chosen.toRow + 1] ?? 0];
  return (
    <i
      aria-hidden="true"
      data-lit=""
      className="pointer-events-none absolute bg-selected/[0.06] dark:bg-selected/[0.14]"
      style={{ left: g.head.width, top: g.head.height + top, width: g.x[last.column + 1] ?? 0, height: foot - top - 1 }}
    />
  );
}

function Frames({ g, sight, frames, handle }: { g: Geometry; sight: Sight; frames: readonly Frame[]; handle: boolean }) {
  const leftOf = (c: number) => g.head.width + (g.x[Math.min(c, g.columns)] ?? 0);
  const topOf = (r: number) => g.head.height + (g.y[Math.min(r, g.rows)] ?? 0);
  return (
    <div aria-hidden="true">
      {frames.map((f, i) => {
        if (f.toRow < sight.fromRow || f.fromRow > sight.toRow || f.toColumn < sight.fromColumn || f.fromColumn > sight.toColumn)
          return null;
        const box = {
          left: leftOf(f.fromColumn) - 1,
          top: topOf(f.fromRow) - 1,
          width: leftOf(f.toColumn + 1) - leftOf(f.fromColumn) + 1,
          height: topOf(f.toRow + 1) - topOf(f.fromRow) + 1,
        };
        return (
          <div
            // biome-ignore lint/suspicious/noArrayIndexKey: frames have no identity of their own.
            key={i}
            data-frame={f.kind}
            className={cn(
              "pointer-events-none absolute z-[1]",
              f.kind === "chosen" && "z-[2] border-2 border-selected",
              f.kind === "range" && "border border-selected bg-selected/10",
              f.kind === "source" && "border-[1.5px] border-selected border-dashed",
              f.kind === "cut" && "border-2 border-ink border-dashed",
            )}
            style={box}
          />
        );
      })}
      {handle
        ? frames
            .filter((f) => f.kind === "range" || f.kind === "chosen")
            .slice(0, 1)
            .filter(
              (f) => f.toRow >= sight.fromRow && f.toRow <= sight.toRow && f.toColumn >= sight.fromColumn && f.toColumn <= sight.toColumn,
            )
            .map((f) => (
              <div
                key="handle"
                data-fill-handle=""
                className="absolute z-[3] size-[9px] cursor-crosshair border border-surface bg-selected pointer-coarse:size-[18px] pointer-coarse:rounded-full"
                style={{ left: leftOf(f.toColumn + 1) - 6, top: topOf(f.toRow + 1) - 6 }}
              />
            ))
        : null}
    </div>
  );
}

export function SheetGrid({
  desk,
  sheet,
  g,
  sight,
  chosen,
  block,
  frames,
  handle,
  measure,
  reading,
  plain,
  children,
}: {
  desk: Desk;
  sheet: number;
  g: Geometry;
  sight: Sight;
  chosen: { readonly row: number; readonly column: number };
  block: Block;
  frames: readonly Frame[];
  handle: boolean;
  measure: (text: string, bold: boolean) => number;
  reading: Reading | null;
  plain: boolean;
  /** What is typed in, over the cell. */
  children?: ReactNode;
}) {
  const width = g.head.width + (g.x[g.columns] ?? 0);
  const height = g.head.height + (g.y[g.rows] ?? 0);
  const still = { width: g.head.width + (g.x[g.frozenColumns] ?? 0), height: g.head.height + (g.y[g.frozenRows] ?? 0) };
  const top: Sight = { ...sight, fromRow: 0, toRow: g.frozenRows - 1 };
  const side: Sight = { ...sight, fromColumn: 0, toColumn: g.frozenColumns - 1 };
  const corner: Sight = { fromRow: 0, toRow: g.frozenRows - 1, fromColumn: 0, toColumn: g.frozenColumns - 1 };
  const shared = { desk, sheet, g, chosen, measure, reading, plain, version: desk.version };
  // One cell, or a merged one, not a block somebody is choosing: that has a frame and a colour of its own.
  const merge = mergeAt(g, chosen.row, chosen.column);
  const [one] = frames;
  const lit = one?.kind === "chosen" ? (merge ?? one) : null;
  const light = <Lit g={g} chosen={lit} last={desk.file.book.sheet(sheet).used} />;
  const letters = (from: number, to: number) => {
    if (plain) return null;
    const heads: ReactNode[] = [];
    for (let c = from; c <= to; c += 1) {
      const w = (g.x[c + 1] ?? 0) - (g.x[c] ?? 0);
      if (w > 0)
        heads.push(
          <div
            key={c}
            data-column={c}
            className={cn(HEAD, c >= block.fromColumn && c <= block.toColumn && "bg-line font-semibold text-ink")}
            style={{ left: g.head.width + (g.x[c] ?? 0), top: 0, width: w, height: g.head.height }}
          >
            {columnName(c)}
            <i
              data-width={c}
              className="absolute inset-y-0 right-0 w-[7px] cursor-col-resize touch-none hover:bg-selected/40 pointer-coarse:w-4"
            />
          </div>,
        );
    }
    return <div aria-hidden="true">{heads}</div>;
  };
  const numbers = (from: number, to: number) => {
    if (plain) return null;
    const heads: ReactNode[] = [];
    for (let r = from; r <= to; r += 1) {
      const h = (g.y[r + 1] ?? 0) - (g.y[r] ?? 0);
      if (h > 0)
        heads.push(
          <div
            key={r}
            data-row={r}
            className={cn(HEAD, r >= block.fromRow && r <= block.toRow && "bg-line font-semibold text-ink")}
            style={{ left: 0, top: g.head.height + (g.y[r] ?? 0), width: g.head.width, height: h }}
          >
            {r + 1}
          </div>,
        );
    }
    return <div aria-hidden="true">{heads}</div>;
  };
  // Each layer starts at the sheet's own corner, so a cell sits at the same place in whichever draws it.
  return (
    <div className="relative" style={{ width, height }}>
      <Group
        className="sticky top-0 left-0 z-[5] overflow-hidden bg-surface"
        style={{
          width: still.width,
          height: still.height,
          marginBottom: -still.height,
          boxShadow: `${g.frozenColumns ? "1px 0 0 var(--line-strong)" : "0 0"}, ${g.frozenRows ? "0 1px 0 var(--line-strong)" : "0 0"}`,
        }}
      >
        {light}
        <Cells {...shared} sight={corner} />
        <Frames g={g} sight={corner} frames={frames} handle={handle} />
        {letters(0, g.frozenColumns - 1)}
        {numbers(0, g.frozenRows - 1)}
        {plain ? null : (
          <div aria-hidden="true" data-corner="" className={HEAD} style={{ left: 0, top: 0, width: g.head.width, height: g.head.height }} />
        )}
      </Group>
      <Group
        className="sticky top-0 z-[4] overflow-hidden bg-surface"
        style={{
          width,
          height: still.height,
          marginBottom: -still.height,
          boxShadow: g.frozenRows ? "0 1px 0 var(--line-strong)" : undefined,
        }}
      >
        {light}
        <Cells {...shared} sight={top} />
        <Frames g={g} sight={top} frames={frames} handle={handle} />
        {letters(sight.fromColumn, sight.toColumn)}
      </Group>
      <Group
        className="sticky left-0 z-[3] overflow-hidden bg-surface"
        style={{ width: still.width, height, marginBottom: -height, boxShadow: g.frozenColumns ? "1px 0 0 var(--line-strong)" : undefined }}
      >
        {light}
        <Cells {...shared} sight={side} />
        <Frames g={g} sight={side} frames={frames} handle={handle} />
        {numbers(sight.fromRow, sight.toRow)}
      </Group>
      <Group className="absolute inset-0">
        {light}
        <Cells {...shared} sight={sight} />
        <Frames g={g} sight={sight} frames={frames} handle={handle} />
      </Group>
      {children}
    </div>
  );
}
