import type { Lang } from "@omnie/localization";
import { decimal } from "./portfolio-months.ts";
import { scaled } from "./sort.ts";

// The grid a computer opens a place's records in (the owner, 2026-12-23: "a more advanced interface and with a near native
// excel / and linear/notion inspired approach on the desktop/laptop web version"): what a column holds, which rows are shown
// and in what order, what the chosen cells come to, and how a view of it is kept. No page here (components/grid.tsx draws it).
// Amounts are the exact decimal strings they are everywhere else, compared and added as whole numbers, never as floats.

/** `points`: how far one percentage is from another. */
export type Kind = "text" | "amount" | "percent" | "points" | "date" | "month" | "choice";

export interface Option {
  readonly key: string;
  readonly name: string;
}

/** What a column holds, whatever it looks like. */
export interface Field<R> {
  readonly key: string;
  readonly name: string;
  readonly kind: Kind;
  /** The cell: text as it is, an amount or a percentage as an exact decimal, a day as "YYYY-MM-DD", a month as "YYYY-MM", a choice as its key; null
   * where there is none, which is never counted as 0. */
  readonly value: (row: R) => string | null;
  /** A choice's possible values, in their own order: what it sorts and groups by. */
  readonly options?: readonly Option[];
  /** Whether its amounts mean something added up. An amount does unless said otherwise; nothing else ever does. */
  readonly adds?: boolean;
}

export type ColumnFilter =
  /** Only the rows that say one of these; "" is a cell with nothing in it. */
  | { readonly is: readonly string[] }
  /** Only the rows from and to these, both part of it; null: open that way. */
  | { readonly from: string | null; readonly to: string | null };

/** How a person looks at a place's records. Only the columns' keys and what was chosen: kept on the computer it was made on. */
export interface GridView {
  readonly sort: { readonly key: string; readonly descending: boolean } | null;
  readonly filters: Readonly<Record<string, ColumnFilter>>;
  readonly group: string | null;
  readonly hidden: readonly string[];
  /** The columns moved, all of them in their order; empty while none has been. */
  readonly order: readonly string[];
  readonly widths: Readonly<Record<string, number>>;
}
export const PLAIN: GridView = { sort: null, filters: {}, group: null, hidden: [], order: [], widths: {} };

export const NARROWEST = 56;
export const WIDEST = 640;

const collator = new Intl.Collator("da", { numeric: true, sensitivity: "base" });
export const isNumber = (kind: Kind): boolean => kind === "amount" || kind === "percent" || kind === "points";
export const addsUp = (field: Pick<Field<never>, "kind" | "adds">) => field.kind === "amount" && field.adds !== false;

/** Two values of one column, both there. */
function compare<R>(field: Field<R>, a: string, b: string): number {
  if (isNumber(field.kind)) {
    const x = scaled(a) ?? 0n;
    const y = scaled(b) ?? 0n;
    return x < y ? -1 : x > y ? 1 : 0;
  }
  if (field.kind === "choice" && field.options) {
    const at = (key: string) => {
      const i = field.options?.findIndex((o) => o.key === key) ?? -1;
      return i < 0 ? Number.MAX_SAFE_INTEGER : i;
    };
    return at(a) - at(b) || collator.compare(a, b);
  }
  // A day as "YYYY-MM-DD" and a month as "YYYY-MM" stand in their order as text.
  return field.kind === "date" || field.kind === "month" ? (a < b ? -1 : a > b ? 1 : 0) : collator.compare(a, b);
}

export function passes<R>(field: Field<R>, filter: ColumnFilter, row: R): boolean {
  const value = field.value(row);
  if ("is" in filter) return filter.is.includes(value ?? "");
  if (value === null) return false;
  if (filter.from !== null && compare(field, value, filter.from) < 0) return false;
  return filter.to === null || compare(field, value, filter.to) <= 0;
}

/** The rows a view leaves, in its order: what is missing last whichever way it runs, equals as they came. A filter or a sort on
 * a column that is no longer there does nothing. */
export function arrange<R>(rows: readonly R[], fields: readonly Field<R>[], view: Pick<GridView, "sort" | "filters">): R[] {
  const by = new Map(fields.map((f) => [f.key, f]));
  const filters = Object.entries(view.filters).flatMap(([key, filter]) => {
    const field = by.get(key);
    return field ? [{ field, filter }] : [];
  });
  const left = rows.filter((row) => filters.every(({ field, filter }) => passes(field, filter, row)));
  const field = view.sort ? by.get(view.sort.key) : undefined;
  if (!field) return left;
  const way = view.sort?.descending ? -1 : 1;
  return left
    .map((row, i) => ({ row, i, value: field.value(row) }))
    .sort((a, b) => {
      if (a.value === null || b.value === null) return a.value === b.value ? a.i - b.i : a.value === null ? 1 : -1;
      return compare(field, a.value, b.value) * way || a.i - b.i;
    })
    .map(({ row }) => row);
}

export type Line<R> =
  | { readonly kind: "row"; readonly row: R; readonly number: number }
  | { readonly kind: "group"; readonly value: string; readonly rows: readonly R[]; readonly folded: boolean };

/** The lines drawn: every row, or each group's own line with its rows under it, those folded without them. The groups stand in
 * the column's own order, the one with nothing said last. */
export function linesOf<R>(rows: readonly R[], by: Field<R> | undefined, folded: ReadonlySet<string> = new Set()): Line<R>[] {
  let number = 0;
  if (!by) return rows.map((row) => ({ kind: "row", row, number: ++number }));
  const groups = new Map<string, R[]>();
  for (const row of rows) {
    const value = by.value(row) ?? "";
    const of = groups.get(value);
    if (of) of.push(row);
    else groups.set(value, [row]);
  }
  return [...groups]
    .sort(([a], [b]) => (a === "" || b === "" ? (a === b ? 0 : a === "" ? 1 : -1) : compare(by, a, b)))
    .flatMap(([value, of]): Line<R>[] => [
      { kind: "group", value, rows: of, folded: folded.has(value) },
      ...(folded.has(value) ? [] : of.map((row): Line<R> => ({ kind: "row", row, number: ++number }))),
    ]);
}

export interface Stats {
  /** The cells with something in them. */
  readonly filled: number;
  readonly numbers: number;
  /** Null without a number. */
  readonly sum: string | null;
  readonly average: string | null;
  readonly least: string | null;
  readonly most: string | null;
}

/** What cells come to, exactly, as Excel's own status bar says it: the empty ones are counted in nothing. */
export function statsOf(cells: readonly { readonly value: string | null; readonly number: boolean }[]): Stats {
  let filled = 0;
  const units: bigint[] = [];
  for (const { value, number } of cells) {
    if (value === null || value === "") continue;
    filled += 1;
    const n = number ? scaled(value) : null;
    if (n !== null) units.push(n);
  }
  if (units.length === 0) return { filled, numbers: 0, sum: null, average: null, least: null, most: null };
  const sum = units.reduce((a, b) => a + b, 0n);
  const inOrder = [...units].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return {
    filled,
    numbers: units.length,
    sum: decimal(sum),
    average: decimal(sum / BigInt(units.length)),
    least: decimal(inOrder[0] ?? 0n),
    most: decimal(inOrder.at(-1) ?? 0n),
  };
}

/** What the cells chosen across some columns come to, and as what: only what means something. Kroner and percentages are never
 * put together, so with both there is the count alone; a percentage has no sum, nor an average, which would let a small project
 * weigh as much as a large one (FIN-010); and amounts that don't add up in their own column don't here. */
export function chosenStats<R>(fields: readonly Field<R>[], rows: readonly R[]): Stats & { readonly kind: Kind | null } {
  const numbers = fields.filter((f) => isNumber(f.kind));
  const kind = numbers[0]?.kind ?? null;
  const one = numbers.every((f) => f.kind === kind);
  const stats = statsOf(rows.flatMap((row) => fields.map((f) => ({ value: f.value(row), number: one && isNumber(f.kind) }))));
  if (kind === "amount" && numbers.every(addsUp)) return { ...stats, kind };
  return { ...stats, kind, sum: null, average: kind === "amount" ? stats.average : null };
}

/** What a column comes to over some rows, and how many of them have a figure in it: a sum of fewer than all is never shown as
 * one of all. Null for a column that doesn't add up, or without a figure. */
export function totalOf<R>(field: Field<R>, rows: readonly R[]): { readonly sum: string; readonly of: number } | null {
  if (!addsUp(field)) return null;
  const { sum, numbers } = statsOf(rows.map((row) => ({ value: field.value(row), number: true })));
  return sum === null ? null : { sum, of: numbers };
}

export interface FilterChoice {
  readonly value: string;
  readonly count: number;
}

/** What a column says, each thing once in its order and how many rows say it, among the rows every other filter leaves: as
 * Excel's own filter lists them. */
export function choicesIn<R>(
  rows: readonly R[],
  fields: readonly Field<R>[],
  field: Field<R>,
  filters: GridView["filters"],
): FilterChoice[] {
  const { [field.key]: _own, ...others } = filters;
  const counts = new Map<string, number>();
  for (const row of arrange(rows, fields, { sort: null, filters: others })) {
    const value = field.value(row) ?? "";
    counts.set(value, (counts.get(value) ?? 0) + 1);
  }
  // One chosen that no row says any longer is still there to be let go of.
  const own = filters[field.key];
  if (own && "is" in own) for (const value of own.is) if (!counts.has(value)) counts.set(value, 0);
  return [...counts]
    .map(([value, count]) => ({ value, count }))
    .sort((a, b) => (a.value === "" || b.value === "" ? (a.value === "" ? 1 : -1) : compare(field, a.value, b.value)));
}

/** The columns in the view's order, with those it hides left out. `kept` are never hidden, and stay first. */
export function columnsIn<C extends { readonly key: string }>(
  columns: readonly C[],
  view: Pick<GridView, "order" | "hidden">,
  kept = 0,
): C[] {
  const first = columns.slice(0, kept);
  const rest = columns.slice(kept);
  const at = new Map(view.order.map((key, i) => [key, i]));
  // A column Omnie got since the order was made stands where it does by itself: after the one before it.
  const place = (c: C): number => {
    for (let i = rest.indexOf(c); i >= 0; i--) {
      const key = rest[i]?.key;
      const found = key === undefined ? undefined : at.get(key);
      if (found !== undefined) return found + (rest[i] === c ? 0 : 0.5);
    }
    return -1;
  };
  const ordered = at.size === 0 ? rest : [...rest].sort((a, b) => place(a) - place(b) || rest.indexOf(a) - rest.indexOf(b));
  return [...first, ...ordered.filter((c) => !view.hidden.includes(c.key))];
}

/** The order with one column moved to stand before another, or last. */
export function movedColumn(keys: readonly string[], key: string, before: string | null): string[] {
  if (key === before) return [...keys];
  const without = keys.filter((k) => k !== key);
  const at = before === null ? without.length : without.indexOf(before);
  return [...without.slice(0, at < 0 ? without.length : at), key, ...without.slice(at < 0 ? without.length : at)];
}

/** An amount as a spreadsheet of the language reads it: no thousands' points, a decimal comma in Danish. */
export const plainNumber = (lang: Lang, value: string): string => {
  const trimmed = value.includes(".") ? value.replace(/\.?0+$/, "") : value;
  return lang === "da" ? trimmed.replace(".", ",") : trimmed;
};

/** A cell as it is copied: a choice by its name, a number a spreadsheet can count with. */
export function copiedText<R>(field: Field<R>, lang: Lang, row: R): string {
  const value = field.value(row);
  if (value === null) return "";
  if (isNumber(field.kind)) return plainNumber(lang, value);
  return field.kind === "choice" ? (field.options?.find((o) => o.key === value)?.name ?? value) : value;
}

/** What was typed or pasted, as a column's own value. Undefined where it can't be read as one; null where it is empty. An amount
 * is read by `amount`, the language's own reading of a typed one. */
export function typedValue<R>(field: Field<R>, text: string, amount: (text: string) => string | null): string | null | undefined {
  const said = text.trim();
  if (said === "") return null;
  if (field.kind === "text") return said;
  if (field.kind === "date") return typedDay(said) ?? undefined;
  if (field.kind === "choice") {
    const same = (a: string) => a.toLocaleLowerCase("da") === said.toLocaleLowerCase("da");
    return field.options?.find((o) => same(o.name) || o.key === said)?.key;
  }
  return amount(said.replace(/\s*%$/, "")) ?? undefined;
}

/** A day as people write one: "2026-12-24", "24-12-2026", "24/12/26" or "24.12.2026"; null where there is no such day. */
export function typedDay(text: string): string | null {
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(text);
  const danish = /^(\d{1,2})[-./ ](\d{1,2})[-./ ](\d{4}|\d{2})$/.exec(text);
  const [y, m, d] = iso ? [iso[1], iso[2], iso[3]] : danish ? [danish[3], danish[2], danish[1]] : [];
  if (!y || !m || !d) return null;
  const year = y.length === 2 ? 2000 + Number(y) : Number(y);
  const day = new Date(Date.UTC(year, Number(m) - 1, Number(d)));
  if (day.getUTCFullYear() !== year || day.getUTCMonth() !== Number(m) - 1 || day.getUTCDate() !== Number(d)) return null;
  return day.toISOString().slice(0, 10);
}

const isText = (v: unknown): v is string => typeof v === "string";
const texts = (v: unknown): string[] => (Array.isArray(v) ? v.filter(isText) : []);
const record = (v: unknown): Record<string, unknown> =>
  v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};

function filterOf(v: unknown): ColumnFilter | null {
  const f = record(v);
  if (Array.isArray(f.is)) return { is: texts(f.is) };
  const from = isText(f.from) ? f.from : null;
  const to = isText(f.to) ? f.to : null;
  return from === null && to === null ? null : { from, to };
}

/** A view as it was kept; whatever in it isn't one is left out, so a view from another version is as much of it as still holds. */
export function readView(kept: unknown): GridView {
  const v = record(kept);
  const sort = record(v.sort);
  return {
    sort: isText(sort.key) ? { key: sort.key, descending: sort.descending === true } : null,
    filters: Object.fromEntries(
      Object.entries(record(v.filters)).flatMap(([key, f]) => {
        const filter = filterOf(f);
        return filter ? [[key, filter]] : [];
      }),
    ),
    group: isText(v.group) ? v.group : null,
    hidden: texts(v.hidden),
    order: texts(v.order),
    widths: Object.fromEntries(
      Object.entries(record(v.widths)).flatMap(([key, w]) =>
        typeof w === "number" && Number.isFinite(w) ? [[key, Math.min(WIDEST, Math.max(NARROWEST, Math.round(w)))]] : [],
      ),
    ),
  };
}

export interface NamedView {
  readonly name: string;
  readonly view: GridView;
}
/** What is kept of a place's grid: how it was left, and the views given a name. */
export interface KeptGrid {
  readonly now: GridView;
  readonly named: readonly NamedView[];
}
export function readKept(text: string | null): KeptGrid {
  try {
    const kept = record(text ? JSON.parse(text) : null);
    const named = (Array.isArray(kept.named) ? kept.named : []).flatMap((n) => {
      const { name, view } = record(n);
      return isText(name) && name.trim() !== "" ? [{ name, view: readView(view) }] : [];
    });
    return { now: readView(kept.now), named };
  } catch {
    return { now: PLAIN, named: [] };
  }
}

/** Whether two views show the same: the widths, which are only room, aside. */
export function sameView(a: GridView, b: GridView): boolean {
  const said = (v: GridView) =>
    JSON.stringify([v.sort, Object.entries(v.filters).sort(([x], [y]) => (x < y ? -1 : 1)), v.group, [...v.hidden].sort(), v.order]);
  return said(a) === said(b);
}
