import { fold } from "./palette.ts";

// Finding in a list, the same way on every page (the owner, 2026-12-28: "better management/filtering and smarter"): words, an
// amount, and choices of what the rows have in common. The words find in what a row says and in what it is ("Line overskredet"
// finds the late ones Line has), so most of it is typed and nothing need be opened. Pure: components/find-bar.tsx draws it.

/** Something the rows have in common, to choose among: where they stand, whose they are. */
export interface Facet<R> {
  readonly key: string;
  readonly label: string;
  /** What a row has of it; null where it has none. */
  readonly of: (row: R) => string | readonly string[] | null;
  /** What a value is called. */
  readonly name: (value: string) => string;
  /** The order they are offered in; the rest after, by name. */
  readonly order?: readonly string[];
  /** What a row without it is called, where that can be chosen. */
  readonly none?: string;
}

export interface Finding {
  readonly text: string;
  /** What is chosen of each facet. A row has one of them in every facet that has any chosen. */
  readonly chosen: Readonly<Record<string, readonly string[]>>;
}
export const NOTHING: Finding = { text: "", chosen: {} };
/** A row that has nothing of a facet. */
export const NONE = "";

const valuesOf = <R>(facet: Facet<R>, row: R): readonly string[] => {
  const of = facet.of(row);
  if (of === null) return [NONE];
  return typeof of === "string" ? [of] : of.length === 0 ? [NONE] : of;
};

export interface AmountTest {
  readonly than: "more" | "less";
  readonly amount: number;
}
const UNITS: Readonly<Record<string, number>> = { "": 1, t: 1_000, k: 1_000, mio: 1_000_000, m: 1_000_000 };
/** ">500.000", "<1,5 mio", "> 200 t": an amount to be over or under. Null where the word isn't one. */
export function amountTest(text: string): AmountTest | null {
  const m = /^([<>])\s*(\d[\d.,]*)\s*(t|k|mio|m)?\.?$/i.exec(text.trim());
  if (!m?.[1] || !m[2]) return null;
  // A mark before one or two last digits is the decimal one; any other groups by threes.
  const digits = m[2].replace(/[.,](?=\d{3}(\D|$))/g, "").replace(",", ".");
  const amount = Number(digits) * (UNITS[(m[3] ?? "").toLowerCase()] ?? 1);
  return Number.isFinite(amount) ? { than: m[1] === ">" ? "more" : "less", amount } : null;
}

/** What is typed, taken apart: its amounts, and the rest as words. */
export function typed(text: string): { readonly words: readonly string[]; readonly amounts: readonly AmountTest[] } {
  const amounts: AmountTest[] = [];
  const rest = text.replace(/[<>]\s*\d[\d.,]*(\s*(t|k|mio|m)\b\.?)?/gi, (part) => {
    const test = amountTest(part);
    if (!test) return part;
    amounts.push(test);
    return " ";
  });
  return { words: fold(rest).split(/\s+/).filter(Boolean), amounts };
}

export interface FindIn<R> {
  readonly facets: readonly Facet<R>[];
  /** What else a row says: its name, its number, the customer. */
  readonly text: (row: R) => readonly (string | null | undefined)[];
  readonly amount?: ((row: R) => number | null) | undefined;
}

/** The rows found; `but` leaves one facet out of it, to count what choosing in it would give. */
export function found<R>(rows: readonly R[], find: Finding, { facets, text, amount }: FindIn<R>, but?: string): readonly R[] {
  const { words, amounts } = typed(find.text);
  const on = facets.filter((f) => f.key !== but && (find.chosen[f.key]?.length ?? 0) > 0);
  if (words.length === 0 && amounts.length === 0 && on.length === 0) return rows;
  return rows.filter((row) => {
    if (!on.every((f) => valuesOf(f, row).some((v) => find.chosen[f.key]?.includes(v)))) return false;
    if (amounts.length > 0) {
      const is = amount?.(row) ?? null;
      if (is === null || !amounts.every((a) => (a.than === "more" ? is > a.amount : is < a.amount))) return false;
    }
    if (words.length === 0) return true;
    const says = fold(
      [...text(row), ...facets.flatMap((f) => valuesOf(f, row).map((v) => (v === NONE ? (f.none ?? "") : f.name(v))))]
        .filter(Boolean)
        .join(" "),
    );
    return words.every((w) => says.includes(w));
  });
}

export interface Choice {
  readonly value: string;
  readonly name: string;
  readonly count: number;
}
/** What can be chosen of a facet, each with how many rows it would leave of those the rest finds. One chosen stays in the list
 * though it finds nothing now, so it can be let go of. */
export function choicesOf<R>(rows: readonly R[], find: Finding, inside: FindIn<R>, facet: Facet<R>): readonly Choice[] {
  const counts = new Map<string, number>();
  for (const row of rows) for (const v of valuesOf(facet, row)) if (v !== NONE || facet.none) counts.set(v, 0);
  for (const row of found(rows, find, inside, facet.key)) {
    for (const v of valuesOf(facet, row)) {
      const was = counts.get(v);
      if (was !== undefined) counts.set(v, was + 1);
    }
  }
  const chosen = find.chosen[facet.key] ?? [];
  const at = (v: string) => (v === NONE ? Number.POSITIVE_INFINITY : (facet.order?.indexOf(v) ?? -1));
  const name = (v: string) => (v === NONE ? (facet.none ?? "") : facet.name(v));
  return [...counts]
    .filter(([value, count]) => count > 0 || chosen.includes(value))
    .map(([value, count]) => ({ value, name: name(value), count }))
    .sort((a, b) => {
      const [x, y] = [at(a.value), at(b.value)];
      if (x !== y) return (x < 0 ? Number.MAX_SAFE_INTEGER : x) - (y < 0 ? Number.MAX_SAFE_INTEGER : y);
      return a.name.localeCompare(b.name, "da", { numeric: true });
    });
}

/** With one value of a facet chosen or let go of. */
export function toggled(find: Finding, facet: string, value: string): Finding {
  const was = find.chosen[facet] ?? [];
  const now = was.includes(value) ? was.filter((v) => v !== value) : [...was, value];
  const { [facet]: _was, ...others } = find.chosen;
  return { ...find, chosen: now.length === 0 ? others : { ...others, [facet]: now } };
}
export const finds = (find: Finding): boolean => find.text.trim() !== "" || Object.values(find.chosen).some((v) => v.length > 0);
