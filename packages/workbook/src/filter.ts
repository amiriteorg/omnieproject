import { cellName } from "./formula.ts";
import { type Block, blockOf } from "./parts.ts";
import { dateOf } from "./value.ts";
import { attribute, element, elementPattern, elements, escaped, isOn, numberAttribute } from "./xml.ts";

// A list's filter as the file has it (autoFilter): which rows are hidden is said row by row, and by what beside it. A sheet
// has one of its own, and each of its tables one more, in the table's part.

/** What a column is let through by: what its cells show; or a rule of Excel's own (over 100, the ten largest), kept as it is. */
export type FilterColumn =
  | { readonly column: number; readonly values: readonly string[]; readonly blank: boolean }
  | { readonly column: number; readonly raw: string };
export interface Filter {
  /** The list, from its heads to its last row. */
  readonly area: Block;
  /** The part of the file it is said in: the sheet's own, or a table's. */
  readonly part: string;
  readonly columns: readonly FilterColumn[];
  /** The rows it keeps out of sight. */
  readonly hides: readonly number[];
}
/** What a cell in a list shows, and the day it is where it is one. */
export interface Shown {
  readonly text: string;
  readonly day: number | null;
}

const two = (n: number) => String(n).padStart(2, "0");
/** A day, its month or its year, as the file groups them. */
const groupsOf = (day: number) => {
  const d = dateOf(Math.floor(day));
  const [y, m] = [`${d.getUTCFullYear()}`, two(d.getUTCMonth() + 1)];
  return [y, `${y}-${m}`, `${y}-${m}-${two(d.getUTCDate())}`];
};

/** The filter a part has; null where it has none. `hidden` are the sheet's rows out of sight. */
export function filterIn(
  xml: string,
  part: string,
  hidden: readonly number[],
  shown: (column: number, area: Block) => readonly Shown[],
): Filter | null {
  const found = element(xml, "autoFilter");
  const area = found && blockOf(attribute(found.attributes, "ref") ?? "");
  if (!found || !area) return null;
  const columns: FilterColumn[] = [];
  const pattern = new RegExp(elementPattern("filterColumn").source, "g");
  for (const m of found.inside.matchAll(pattern)) {
    const inside = m[2] ?? "";
    // A head without its button is no filter.
    if (inside.trim() === "") continue;
    const column = area.fromColumn + (numberAttribute(m[1] ?? "", "colId") ?? 0);
    const list = element(inside, "filters");
    if (!list) {
      columns.push({ column, raw: m[0] });
      continue;
    }
    const values = new Set<string>();
    for (const f of elements(list.inside, "filter")) values.add(attribute(f.attributes, "val") ?? "");
    const groups = new Set<string>();
    for (const g of elements(list.inside, "dateGroupItem"))
      groups.add(
        [numberAttribute(g.attributes, "year"), numberAttribute(g.attributes, "month"), numberAttribute(g.attributes, "day")]
          .flatMap((n) => (n === null ? [] : [two(n)]))
          .join("-"),
      );
    if (groups.size > 0)
      for (const s of shown(column, area)) if (s.day !== null && groupsOf(s.day).some((g) => groups.has(g))) values.add(s.text);
    columns.push({ column, values: [...values], blank: isOn(attribute(list.attributes, "blank")) });
  }
  const hides = columns.length === 0 ? [] : hidden.filter((r) => r > area.fromRow && r <= area.toRow);
  return { area, part, columns, hides };
}

const said = (f: Filter, p: string, shown: (column: number, area: Block) => readonly Shown[]): string => {
  const { area } = f;
  const columns = [...f.columns]
    .sort((a, b) => a.column - b.column)
    .map((c) => {
      const at = c.column - area.fromColumn;
      if ("raw" in c) return c.raw.replace(/(\scolId=)(?:"[^"]*"|'[^']*')/, `$1"${at}"`);
      const days = new Map(shown(c.column, area).flatMap((s) => (s.day === null ? [] : [[s.text, s.day] as const])));
      const words = c.values.filter((v) => !days.has(v)).map((v) => `<${p}filter val="${escaped(v)}"/>`);
      const dates = [...new Set(c.values.flatMap((v) => (days.has(v) ? [Math.floor(days.get(v) ?? 0)] : [])))].map((day) => {
        const d = dateOf(day);
        return `<${p}dateGroupItem year="${d.getUTCFullYear()}" month="${d.getUTCMonth() + 1}" day="${d.getUTCDate()}" dateTimeGrouping="day"/>`;
      });
      return `<${p}filterColumn colId="${at}"><${p}filters${c.blank ? ' blank="1"' : ""}>${words.join("")}${dates.join("")}</${p}filters></${p}filterColumn>`;
    });
  const ref = `${cellName(area.fromRow, area.fromColumn)}:${cellName(area.toRow, area.toColumn)}`;
  return `<${p}autoFilter ref="${ref}"${columns.length === 0 ? "/>" : `>${columns.join("")}</${p}autoFilter>`}`;
};

/** A part with this filter instead of the one it had, or with none. */
export function withFilter(xml: string, f: Filter | null, shown: (column: number, area: Block) => readonly Shown[]): string {
  const table = /<(\w+:)?table[\s>]/.exec(xml);
  const p = (table ?? /<(\w+:)?sheetData/.exec(xml))?.[1] ?? "";
  const had = new RegExp(elementPattern("autoFilter").source).exec(xml);
  const now = f === null ? "" : said(f, p, shown);
  let out = xml;
  if (had) out = xml.slice(0, had.index) + now + xml.slice(had.index + had[0].length);
  else if (now !== "") {
    // Its place: first in a table, and in a sheet after the cells and what protects them.
    const before = table
      ? /<(?:\w+:)?table(?:\s[^>]*)?>/
      : /(?:<\/(?:\w+:)?sheetData>|<(?:\w+:)?sheetData\s*\/>)(?:\s*<(?:\w+:)?(?:sheetCalcPr|sheetProtection|protectedRanges|scenarios)\b(?:[^>]*\/>|[\s\S]*?<\/(?:\w+:)?(?:sheetCalcPr|sheetProtection|protectedRanges|scenarios)>))*/;
    out = xml.replace(before, (whole) => whole + now);
  }
  return f === null || f.columns.length === 0 ? out.replace(/(<(?:\w+:)?sheetPr\b[^>]*?)\s+filterMode="[^"]*"/, "$1") : out;
}

/** A sheet with these rows out of sight, and those in sight again. */
export function withHidden(xml: string, hide: ReadonlySet<number>, show: ReadonlySet<number>): string {
  if (hide.size === 0 && show.size === 0) return xml;
  return xml.replace(/<(?:\w+:)?row(?=\s)[^>]*?(?=\/?>)/g, (start) => {
    const row = (numberAttribute(start, "r") ?? 0) - 1;
    if (!hide.has(row) && !show.has(row)) return start;
    const plain = start.replace(/\s+hidden="[^"]*"/, "");
    return hide.has(row) ? `${plain} hidden="1"` : plain;
  });
}
