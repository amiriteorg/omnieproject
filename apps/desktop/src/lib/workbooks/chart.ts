import {
  type Cell,
  type Chart,
  type ChartKind,
  columnName,
  isDateFormat,
  type MadeChart,
  type Said,
  type Stack,
  sheetInFormula,
  tokens,
} from "@omnie/workbook";
import type { Block, Desk } from "./desk.ts";
import { isWholeColumn, listAt } from "./list.ts";

// A sheet's charts, from the cells they read as those are now; and the chart a list makes by itself: what stands along it,
// what is measured, and as columns, bars or a line, so one press is enough. Everything of it can be another afterwards.

/** The colours of a chart's series, by day and by night, in this order and never round again: Omnie's blue first. Checked for
 * colour blindness and against the page, side by side (DESIGN.md). */
export const COLORS: readonly (readonly [day: string, night: string])[] = [
  ["#3b68d4", "#6489e6"],
  ["#f47230", "#e76624"],
  ["#00b894", "#00a888"],
  ["#f2a600", "#d28e05"],
  ["#ee7fac", "#e24d8b"],
  ["#008a17", "#0aac23"],
];
const REST = ["#8f9097", "#686b73"] as const;
/** How many parts a circle is cut in before the smallest are one. */
const SLICES = 6;

export interface PlotSeries {
  readonly name: string;
  readonly kind: ChartKind;
  readonly stack: Stack;
  readonly second: boolean;
  readonly color: readonly [day: string, night: string];
  /** null where the cell is empty, or holds no number. */
  readonly values: readonly (number | null)[];
  /** Each as its cell shows it. */
  readonly says: readonly string[];
  /** Where a scatter's points are across; null for every other kind. */
  readonly across: readonly (number | null)[] | null;
  /** Its numbers are shares: its axis counts in per cent. */
  readonly percent: boolean;
}
export interface Plot {
  readonly title: string;
  readonly labels: readonly string[];
  readonly series: readonly PlotSeries[];
}

interface Spot {
  readonly sheet: number;
  readonly row: number;
  readonly column: number;
}
/** The cells a chart's reference names, line by line along it: a line is one cell, or several where it is wider. */
function linesOf(desk: Desk, sheet: number, formula: string, seenOnly: boolean, upright?: boolean): readonly (readonly Spot[])[] {
  const { book } = desk.file;
  const found: Spot[][] = [];
  for (const t of tokens(formula, true)) {
    if (t.kind !== "reference") continue;
    const { reference: r } = t;
    const s = r.sheet === null ? sheet : book.sheetNamed(r.sheet);
    if (s === null) continue;
    const { used } = book.sheet(s);
    const layout = desk.sheets[s];
    const [r1, r2] = [Math.min(r.from.row, r.to.row), Math.min(Math.max(r.from.row, r.to.row), r.whole ? used.row : 1e9)];
    const [c1, c2] = [Math.min(r.from.column, r.to.column), Math.min(Math.max(r.from.column, r.to.column), r.whole ? used.column : 1e9)];
    const seen = (row: number, column: number) => !seenOnly || (layout?.heights.get(row) !== 0 && layout?.widths.get(column) !== 0);
    const down = upright ?? r2 - r1 >= c2 - c1;
    const [a1, a2, b1, b2] = down ? [r1, r2, c1, c2] : [c1, c2, r1, r2];
    // No chart is read of more points than this, and no screen has them.
    for (let a = a1; a <= Math.min(a2, a1 + 20_000); a += 1) {
      const line: Spot[] = [];
      for (let b = b1; b <= Math.min(b2, b1 + 8); b += 1) {
        const [row, column] = down ? [a, b] : [b, a];
        if (seen(row, column)) line.push({ sheet: s, row, column });
      }
      if (line.length > 0) found.push(line);
    }
  }
  return found;
}
const isUpright = (desk: Desk, sheet: number, formula: string): boolean => {
  const lines = linesOf(desk, sheet, formula, false);
  const [a, b] = [lines[0]?.[0], lines[1]?.[0]];
  return !a || !b || a.column === b.column;
};
const said = (desk: Desk, sheet: number, s: Said | null): string => {
  if (!s) return "";
  if (s.formula === null) return s.text?.trim() ?? "";
  return linesOf(desk, sheet, s.formula, false)
    .flat()
    .map((at) => desk.shows(desk.cell(at)).trim())
    .filter((x) => x !== "")
    .join(" ");
};
const colorOf = (color: string | number | null, i: number): readonly [string, string] => {
  if (typeof color === "string")
    // The file's own: lighter by night, so it is seen on the dark page.
    return COLORS.find(([day]) => day === color) ?? [color, `color-mix(in srgb, ${color} 72%, white)`];
  return COLORS[color ?? i] ?? REST;
};

/** What a chart shows now; null where nothing is left of what it read, or it is of a kind Omnie doesn't draw. */
export function plotOf(desk: Desk, sheet: number, c: Chart): Plot | null {
  if (!c.drawn) return null;
  const number = (at: Spot | undefined) => {
    const value = at && desk.cell(at)?.value;
    return typeof value === "number" ? value : null;
  };
  const series = c.series.map((s, i): PlotSeries => {
    const lines = linesOf(desk, sheet, s.values, c.seenOnly);
    const across = s.kind === "scatter" && s.labels !== null ? linesOf(desk, sheet, s.labels, c.seenOnly).map((l) => number(l[0])) : null;
    return {
      name: said(desk, sheet, s.name),
      kind: s.kind,
      stack: s.stack,
      second: s.second,
      color: colorOf(s.color, i),
      values: lines.map((l) => number(l[0])),
      says: lines.map((l) => desk.shows(l[0] ? desk.cell(l[0]) : null).trim()),
      // Words along it, or nothing: the points are counted from 1, as in Excel.
      across: s.kind !== "scatter" ? null : across?.some((x) => x !== null) ? across : lines.map((_, n) => n + 1),
      percent: s.stack === "full" || lines.some((l) => l[0] !== undefined && desk.look(l[0]).format.includes("%")),
    };
  });
  const count = Math.max(0, ...series.map((s) => s.values.length));
  if (series.every((s) => s.values.every((v) => v === null))) return null;
  const from = c.series.find((s) => s.labels !== null);
  const labels = from?.labels
    ? linesOf(desk, sheet, from.labels, c.seenOnly, isUpright(desk, sheet, from.values)).map((l) =>
        l
          .map((at) => desk.shows(desk.cell(at)).trim())
          .filter((x) => x !== "")
          .join(" · "),
      )
    : [];
  return {
    title: c.title === "series" ? (series[0]?.name ?? "") : said(desk, sheet, c.title),
    labels: Array.from({ length: count }, (_, i) => labels[i] ?? String(i + 1)),
    series,
  };
}

/** A circle's parts, largest first where there are too many: the smallest are then one. Below zero there is no part. */
export interface Slice {
  readonly label: string;
  readonly value: number;
  readonly says: string;
  readonly color: readonly [string, string];
  /** Of the whole, 0 to 1. */
  readonly share: number;
  /** How many of the list's lines it is. */
  readonly lines: number;
}
export function slicesOf(plot: Plot, rest: (count: number) => string, amount: (n: number) => string): readonly Slice[] {
  const [s] = plot.series;
  const all = (s?.values ?? []).flatMap((value, i) =>
    value !== null && value > 0 ? [{ label: plot.labels[i] ?? "", value, says: s?.says[i] ?? "", lines: 1 }] : [],
  );
  const total = all.reduce((sum, x) => sum + x.value, 0);
  let shown = all;
  if (all.length > SLICES) {
    const sorted = [...all].sort((a, b) => b.value - a.value);
    const small = sorted.slice(SLICES - 1);
    const value = small.reduce((sum, x) => sum + x.value, 0);
    shown = [...sorted.slice(0, SLICES - 1), { label: rest(small.length), value, says: amount(value), lines: small.length }];
  }
  return shown.map((x, i) => ({ ...x, share: x.value / total, color: x.lines > 1 ? REST : (COLORS[i] ?? REST) }));
}

// ── The chart a list makes ──────────────────────────────────────────────────────────────────────────────────────────

/** A chart ready to be put on the sheet: right of what it shows, its size in pixels. */
export interface Suggested {
  readonly chart: MadeChart;
  readonly row: number;
  readonly column: number;
  /** The row to put it on under the list, where there is no room to see both side by side; null where more stands there. */
  readonly under: { readonly row: number; readonly column: number } | null;
  readonly width: number;
  readonly height: number;
}
const MONTH =
  /^(?:jan|feb|mar|apr|maj|may|jun|jul|aug|sep|okt|oct|nov|dec)\p{L}*\.?(?:\s*'?\d{2,4})?$|^(?:uge|week|kvartal|quarter|q|k)\s*\d+/iu;
const PALETTE = COLORS.map(([day]) => day);
/** As many series as are told apart by colour; more is another chart. */
const MOST = PALETTE.length;

/** What a list, or the cells chosen, make as a chart; null where there are no numbers in it. */
export function chartFrom(
  desk: Desk,
  sheet: number,
  at: { readonly row: number; readonly column: number },
  chosen: Block,
): Suggested | null {
  const layout = desk.sheets[sheet];
  if (!layout) return null;
  const whole = isWholeColumn(desk, sheet, chosen);
  const list = listAt(desk, sheet, at, whole);
  if (!list) return null;
  const single = whole || (chosen.fromRow === chosen.toRow && chosen.fromColumn === chosen.toColumn);
  const cell = (row: number, column: number): Cell | null => desk.cell({ sheet, row, column });
  const has = (c: Cell | null) => c !== null && c.value !== null && c.value !== "";
  const dated = (c: Cell | null) => typeof c?.value === "number" && isDateFormat(desk.file.look(c).format);
  const seen = (column: number) => layout.widths.get(column) !== 0;
  /** The list's own rows, its totals and its groups' names not among them; of the ones chosen, where some are. */
  const own = list.parts.flat();
  const inBlock = own.filter((r) => r >= chosen.fromRow && r <= chosen.toRow);
  const rows = single || inBlock.length === 0 ? own : inBlock;
  if (rows.length === 0) return null;
  const every = Array.from({ length: list.to - list.from + 1 }, (_, i) => list.from + i).filter(seen);
  const numbers = (column: number) => rows.filter((r) => typeof cell(r, column)?.value === "number" && !dated(cell(r, column))).length;
  const filled = (column: number) => rows.filter((r) => has(cell(r, column))).length;
  /** Counted up by one, first in the list, and years or months: what stands along it, not what is measured. */
  const counts = (column: number) => {
    const values = rows.map((r) => cell(r, column)?.value);
    return (
      column === every[0] &&
      rows.length > 2 &&
      values.every((v, i) => typeof v === "number" && Number.isInteger(v) && (i === 0 || v === Number(values[i - 1]) + 1))
    );
  };
  const measured = every.filter((c) => filled(c) > 0 && numbers(c) / filled(c) >= 0.6 && !counts(c));
  if (measured.length === 0) return null;
  const words = every.filter((c) => !measured.includes(c) && filled(c) >= rows.length * 0.6);
  /** A name on nearly every line; else the first words there are. */
  const label = words.find((c) => new Set(rows.map((r) => desk.shows(cell(r, c)))).size >= rows.length * 0.7) ?? words[0] ?? null;
  const headOf = (c: number) => (list.headed ? cell(list.head, c) : null);
  const inTime = (c: Cell | null) => dated(c) || (typeof c?.value === "string" && MONTH.test(c.value.trim()));

  const name = sheetInFormula(layout.name);
  const fixed = (row: number, column: number) => `$${columnName(column)}$${row + 1}`;
  /** Cells along a row or a column as a chart reads them: in runs, where there is something between. */
  const reads = (lines: readonly number[], place: (line: number) => string) => {
    const runs: [number, number][] = [];
    for (const l of lines) {
      const last = runs.at(-1);
      if (last?.[1] === l - 1) last[1] = l;
      else runs.push([l, l]);
    }
    const said = runs.map(([a, b]) => `${name}${place(a)}${a === b ? "" : `:${place(b)}`}`);
    return said.length === 1 ? (said[0] ?? "") : `(${said.join(",")})`;
  };
  const one = (row: number, column: number): Said => ({ text: null, formula: `${name}${fixed(row, column)}` });

  // Months across the heads: each row is a series, and the heads stand along it.
  const heads = measured.filter((c) => inTime(headOf(c)));
  if (heads.length >= 3 && heads.length >= measured.length * 0.6) {
    const wanted = single ? (own.includes(at.row) && !whole ? [at.row] : rows.slice(0, 1)) : rows.slice(0, MOST);
    const chart: MadeChart = {
      kind: heads.length > 12 || wanted.length > 2 ? "line" : "column",
      stack: "none",
      title: wanted.length === 1 && label !== null ? one(wanted[0] ?? 0, label) : { text: layout.name, formula: null },
      series: wanted.map((r, i) => ({
        name: label === null ? { text: null, formula: null } : one(r, label),
        labels: reads(heads, (c) => fixed(list.head, c)),
        counted: heads.every((c) => dated(headOf(c))),
        values: reads(heads, (c) => fixed(r, c)),
        color: PALETTE[i] ?? "",
      })),
    };
    const last = Math.max(list.head, ...own);
    return {
      chart,
      row: Math.min(last + 3, desk.file.book.sheet(sheet).used.row + 2),
      column: list.from,
      under: null,
      width: 640,
      height: 288,
    };
  }

  const greatest = (c: number) => Math.max(0, ...rows.map((r) => Math.abs(Number(cell(r, c)?.value) || 0)));
  const shares = (c: number) => rows.some((r) => desk.look({ sheet, row: r, column: c }).format.includes("%"));
  const inside = measured.filter((c) => c >= chosen.fromColumn && c <= chosen.toColumn);
  let series: readonly number[];
  if (!single && inside.length > 0) series = inside.slice(0, MOST);
  else if (measured.includes(at.column)) series = [at.column];
  else {
    // Those that can be read against one axis: as large as the largest, near enough, and none of them shares.
    const plain = measured.filter((c) => !shares(c));
    const from = plain.length > 0 ? plain : measured;
    const most = Math.max(...from.map(greatest));
    series = from.filter((c) => greatest(c) > 0 && greatest(c) >= most / 12).slice(0, MOST);
    if (series.length === 0) series = from.slice(0, 1);
  }
  const labelled = label === null ? [] : rows.map((r) => cell(r, label));
  const along = label !== null && (labelled.every(inTime) || counts(label));
  const longest = Math.max(0, ...labelled.map((c) => desk.shows(c).length));
  const kind: ChartKind = along
    ? rows.length > 12 || (series.length > 2 && rows.length > 3)
      ? "line"
      : "column"
    : rows.length <= 6 && longest <= 12
      ? "column"
      : "bar";
  const stands = reads(rows, (r) => fixed(r, label ?? 0));
  const [only] = series;
  const title: Said =
    series.length === 1 && only !== undefined && headOf(only) !== null ? one(list.head, only) : { text: layout.name, formula: null };
  const chart: MadeChart = {
    kind,
    stack: "none",
    title,
    series: series.map((c, i) => ({
      name: headOf(c) === null ? { text: null, formula: null } : one(list.head, c),
      labels: label === null ? null : stands,
      counted: labelled.length > 0 && labelled.every((c) => typeof c?.value === "number"),
      values: reads(rows, (r) => fixed(r, c)),
      color: PALETTE[i] ?? "",
    })),
  };
  const [first, last] = [Math.max(0, list.head), Math.max(...rows)];
  // Right of the list, past anything that stands there already.
  let right = list.to;
  for (const c of desk.file.book.cells(sheet)) if (c.row >= first && c.row <= last && c.column > right && has(c)) right = c.column;
  const height = kind === "bar" ? Math.min(560, Math.max(220, 84 + rows.length * (series.length * 12 + 14))) : 288;
  const foot = desk.file.book.sheet(sheet).used.row;
  // Its totals may stand under it, and are gone past; another list there would be hidden.
  const under = foot - last <= 5 ? { row: foot + 2, column: every.find((c) => c >= layout.frozen.columns) ?? list.from } : null;
  return { chart, row: first, column: right + 2, under, width: 480, height };
}

/** The same chart as another kind; what doesn't fit it is let go: a circle has one series, and only bars and areas are stacked. */
export function asKind(chart: MadeChart, kind: ChartKind, stack: Stack): MadeChart {
  const stacks = kind === "column" || kind === "bar" || kind === "area";
  return { ...chart, kind, stack: stacks && chart.series.length > 1 ? stack : "none" };
}
