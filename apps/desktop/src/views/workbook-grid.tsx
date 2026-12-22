import { type Cell, columnName, isError } from "@omnie/workbook";
import { type ComponentProps, memo, type ReactNode } from "react";
import { cn } from "../lib/utils.ts";
import type { Block, Desk } from "../lib/workbooks/desk.ts";
import { type Geometry, HEAD_HEIGHT, HEAD_WIDTH, mergeAt } from "../lib/workbooks/geometry.ts";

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
  readonly kind: "chosen" | "range" | "source";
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
function GridCell({ row, column, ...props }: { row: number; column: number } & ComponentProps<"div">) {
  // biome-ignore lint/a11y/useSemanticElements lint/a11y/useFocusableInteractive: see above.
  return <div role="gridcell" id={cellId(row, column)} aria-colindex={column + 1} {...props} />;
}

const LINE = "absolute bg-line";
const HEAD =
  "absolute grid place-items-center overflow-hidden border-line border-r border-b bg-surface-2 text-[11.5px] text-ink-3 tabular-nums";

const Cells = memo(function Cells({
  desk,
  sheet,
  g,
  sight,
  chosen,
  measure,
}: {
  desk: Desk;
  sheet: number;
  g: Geometry;
  sight: Sight;
  chosen: { readonly row: number; readonly column: number };
  measure: (text: string, bold: boolean) => number;
  /** Changes with every change to the workbook, so what is drawn does too. */
  version: number;
}) {
  const { x, y } = g;
  const leftOf = (c: number) => HEAD_WIDTH + (x[c] ?? 0);
  const topOf = (r: number) => HEAD_HEIGHT + (y[r] ?? 0);
  if (sight.toRow < sight.fromRow || sight.toColumn < sight.fromColumn) return null;
  const left = leftOf(sight.fromColumn);
  const right = leftOf(sight.toColumn + 1);
  const top = topOf(sight.fromRow);
  const bottom = topOf(sight.toRow + 1);
  const lines: ReactNode[] = [];
  if (desk.sheets[sheet]?.gridlines !== false) {
    for (let c = sight.fromColumn; c <= sight.toColumn; c += 1)
      lines.push(<i key={`c${c}`} className={LINE} style={{ left: leftOf(c + 1) - 1, top, width: 1, height: bottom - top }} />);
    for (let r = sight.fromRow; r <= sight.toRow; r += 1)
      lines.push(<i key={`r${r}`} className={LINE} style={{ left, top: topOf(r + 1) - 1, width: right - left, height: 1 }} />);
  }
  const text = (cell: Cell | null) => desk.shows(cell);
  const at = (row: number, column: number) => desk.file.book.cell(sheet, row, column);
  const draw = (row: number, column: number, merge: Block | null) => {
    const cell = at(row, column);
    const here = chosen.row === row && chosen.column === column;
    if (!cell && !here) return null;
    const look = desk.file.look(cell);
    const said = text(cell);
    if (said === "" && !look.filled && !merge && !here) return null;
    const number = typeof cell?.value === "number";
    const wraps = look.wraps || (merge !== null && !number && merge.toRow > merge.fromRow);
    const across = look.across ?? (number || typeof cell?.value === "boolean" ? "right" : "left");
    let last = merge?.toColumn ?? column;
    // Words run on over the empty cells beside them, as in Excel.
    if (!number && !wraps && across === "left" && !merge && said !== "") {
      const needs = measure(said, look.bold) + 14;
      while (
        last + 1 < g.columns &&
        leftOf(last + 1) - leftOf(column) < needs &&
        text(at(row, last + 1)) === "" &&
        !mergeAt(g, row, last + 1)
      )
        last += 1;
    }
    const width = leftOf(last + 1) - leftOf(column);
    const height = topOf((merge?.toRow ?? row) + 1) - topOf(row);
    if (width === 0 || height === 0) return null;
    const doubt = desk.doubt(cell);
    return (
      <GridCell
        key={column}
        row={row}
        column={column}
        aria-selected={here || undefined}
        className={cn(
          "absolute flex items-center overflow-hidden whitespace-pre px-1.5 text-ink",
          across === "right" && "justify-end text-right",
          across === "center" && "justify-center text-center",
          wraps && "items-start whitespace-pre-wrap py-[3px] leading-[1.3]",
          look.bold && "font-[650]",
          look.italic && "italic",
          look.filled ? "bg-surface-2" : (last > column || merge) && said !== "" && "bg-surface",
          cell?.formula && cell.value === 0 && "text-ink-3",
          isError(cell?.value) && "text-bad",
          cell && desk.file.changed(cell) && "text-selected",
          doubt && "underline decoration-ink-3 decoration-wavy underline-offset-[3px]",
        )}
        style={{
          left: leftOf(column),
          top: topOf(row),
          width: width - 1,
          height: height - 1,
          ...(look.indent > 0 ? { paddingLeft: 6 + look.indent * 9 } : {}),
          ...(look.size > 13 ? { fontSize: Math.min(22, look.size) } : {}),
        }}
      >
        <span className="min-w-0 overflow-hidden">{said}</span>
      </GridCell>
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

function Frames({ g, sight, frames, handle }: { g: Geometry; sight: Sight; frames: readonly Frame[]; handle: boolean }) {
  const leftOf = (c: number) => HEAD_WIDTH + (g.x[Math.min(c, g.columns)] ?? 0);
  const topOf = (r: number) => HEAD_HEIGHT + (g.y[Math.min(r, g.rows)] ?? 0);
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
  /** What is typed in, over the cell. */
  children?: ReactNode;
}) {
  const width = HEAD_WIDTH + (g.x[g.columns] ?? 0);
  const height = HEAD_HEIGHT + (g.y[g.rows] ?? 0);
  const still = { width: HEAD_WIDTH + (g.x[g.frozenColumns] ?? 0), height: HEAD_HEIGHT + (g.y[g.frozenRows] ?? 0) };
  const top: Sight = { ...sight, fromRow: 0, toRow: g.frozenRows - 1 };
  const side: Sight = { ...sight, fromColumn: 0, toColumn: g.frozenColumns - 1 };
  const corner: Sight = { fromRow: 0, toRow: g.frozenRows - 1, fromColumn: 0, toColumn: g.frozenColumns - 1 };
  const shared = { desk, sheet, g, chosen, measure, version: desk.version };
  const letters = (from: number, to: number) => {
    const heads: ReactNode[] = [];
    for (let c = from; c <= to; c += 1) {
      const w = (g.x[c + 1] ?? 0) - (g.x[c] ?? 0);
      if (w > 0)
        heads.push(
          <div
            key={c}
            data-column={c}
            className={cn(HEAD, c >= block.fromColumn && c <= block.toColumn && "bg-line font-semibold text-ink")}
            style={{ left: HEAD_WIDTH + (g.x[c] ?? 0), top: 0, width: w, height: HEAD_HEIGHT }}
          >
            {columnName(c)}
          </div>,
        );
    }
    return <div aria-hidden="true">{heads}</div>;
  };
  const numbers = (from: number, to: number) => {
    const heads: ReactNode[] = [];
    for (let r = from; r <= to; r += 1) {
      const h = (g.y[r + 1] ?? 0) - (g.y[r] ?? 0);
      if (h > 0)
        heads.push(
          <div
            key={r}
            data-row={r}
            className={cn(HEAD, r >= block.fromRow && r <= block.toRow && "bg-line font-semibold text-ink")}
            style={{ left: 0, top: HEAD_HEIGHT + (g.y[r] ?? 0), width: HEAD_WIDTH, height: h }}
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
        <Cells {...shared} sight={corner} />
        <Frames g={g} sight={corner} frames={frames} handle={handle} />
        {letters(0, g.frozenColumns - 1)}
        {numbers(0, g.frozenRows - 1)}
        <div aria-hidden="true" data-corner="" className={HEAD} style={{ left: 0, top: 0, width: HEAD_WIDTH, height: HEAD_HEIGHT }} />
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
        <Cells {...shared} sight={top} />
        <Frames g={g} sight={top} frames={frames} handle={handle} />
        {letters(sight.fromColumn, sight.toColumn)}
      </Group>
      <Group
        className="sticky left-0 z-[3] overflow-hidden bg-surface"
        style={{ width: still.width, height, marginBottom: -height, boxShadow: g.frozenColumns ? "1px 0 0 var(--line-strong)" : undefined }}
      >
        <Cells {...shared} sight={side} />
        <Frames g={g} sight={side} frames={frames} handle={handle} />
        {numbers(sight.fromRow, sight.toRow)}
      </Group>
      <Group className="absolute inset-0">
        <Cells {...shared} sight={sight} />
        <Frames g={g} sight={sight} frames={frames} handle={handle} />
      </Group>
      {children}
    </div>
  );
}
