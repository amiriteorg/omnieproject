import { type Lang, shortDates } from "@omnie/localization";
import { recorded as recordsSomething } from "./finances.ts";
import type { ProjectRow } from "./ipc.ts";

// Tidslinje: every project laid out over the months its Budgetark has columns for, with the months that record
// anything marked. One budgeted in Omnie alone is laid out over the months of its payment plan's instalments, with the
// invoiced ones marked.

const MONTH = /^(\d{4})-(0[1-9]|1[0-2])$/;

/** "2026-03" → months since year 0, so months can be counted and compared. */
export function monthIndex(month: string): number | null {
  const m = MONTH.exec(month);
  return m ? Number(m[1]) * 12 + Number(m[2]) - 1 : null;
}

/** The inverse of [`monthIndex`]. */
export function monthAt(index: number): string {
  const year = Math.floor(index / 12);
  const month = index - year * 12 + 1;
  // Four characters for the year, a minus sign one of them: "0999", "-001".
  const digits = String(Math.abs(year)).padStart(year < 0 ? 3 : 4, "0");
  return `${year < 0 ? "-" : ""}${digits}-${String(month).padStart(2, "0")}`;
}

export interface TimelineRow {
  readonly row: ProjectRow;
  /** The sheet's first and last dated month columns, as month indexes. */
  readonly from: number;
  readonly to: number;
  /** The month indexes whose columns record a cost or an invoice (or a cell that can't be read). */
  readonly recorded: ReadonlySet<number>;
  /** The last month that records anything, or null when none does yet. */
  readonly lastRecorded: number | null;
  /** How many month columns the sheet has: they can skip a month. */
  readonly columns: number;
  /** Month columns past the 120 a Plan carries, not shown. */
  readonly moreMonths: number;
  /** From its payment plan in Omnie, not a sheet: `recorded` are the months with an invoiced instalment. */
  readonly fromPlan?: true;
}

export interface Timeline {
  readonly rows: readonly TimelineRow[];
  /** Projects with a Budgetark whose months carry no year, and so no place here. */
  readonly undated: readonly ProjectRow[];
  /** Projects whose month columns are out of order, repeat a month or have a heading that isn't one. */
  readonly misordered: readonly ProjectRow[];
  /** Projects with a Budgetark without month columns. */
  readonly withoutMonths: readonly ProjectRow[];
  /** Projects whose Budgetark holds so much text that its lines and months were left out. */
  readonly leftOut: readonly ProjectRow[];
  /** Projects with neither a Budgetark nor a dated payment plan: nothing to lay out yet. */
  readonly withoutSheet: number;
  /** The months shown: the earliest first month to the latest last month, this month included. */
  readonly from: number;
  readonly to: number;
}

const indexesOf = (months: readonly string[]): number[] => months.flatMap((m) => monthIndex(m.slice(0, 7)) ?? []);

/** A project by its payment plan's instalments; null where none has a date. */
function planRow(row: ProjectRow): TimelineRow | null {
  const months = indexesOf(row.instalmentMonths ?? []);
  if (months.length === 0) return null;
  const recorded = new Set(indexesOf((row.marks ?? []).flatMap((m) => m.due ?? [])));
  return {
    row,
    from: Math.min(...months),
    to: Math.max(...months),
    recorded,
    lastRecorded: recorded.size > 0 ? Math.max(...recorded) : null,
    columns: months.length,
    moreMonths: 0,
    fromPlan: true,
  };
}

/** Lays the projects out by their sheets' months, earliest start first, then by number. */
export function timelineOf(projects: readonly ProjectRow[], now: string): Timeline {
  const rows: TimelineRow[] = [];
  const undated: ProjectRow[] = [];
  const misordered: ProjectRow[] = [];
  const withoutMonths: ProjectRow[] = [];
  const leftOut: ProjectRow[] = [];
  let withoutSheet = 0;
  for (const row of projects) {
    const finances = row.plan?.finances;
    if (!finances) {
      const planned = planRow(row);
      if (planned) rows.push(planned);
      else withoutSheet += 1;
      continue;
    }
    const months = finances.months;
    if (finances.leftOut) {
      leftOut.push(row);
      continue;
    }
    if (finances.monthProblem) {
      misordered.push(row);
      continue;
    }
    if (months.length === 0) {
      withoutMonths.push(row);
      continue;
    }
    const dated = months.flatMap((m) => {
      const index = m.month === null ? null : monthIndex(m.month);
      return index === null ? [] : [{ index, m }];
    });
    // A sheet whose months don't all carry a year can't be placed honestly.
    if (dated.length < months.length) {
      undated.push(row);
      continue;
    }
    const indexes = dated.map((d) => d.index);
    const recorded = new Set(dated.filter(({ m }) => recordsSomething(m.figures)).map((d) => d.index));
    rows.push({
      row,
      from: Math.min(...indexes),
      to: Math.max(...indexes),
      recorded,
      lastRecorded: recorded.size > 0 ? Math.max(...recorded) : null,
      columns: new Set(indexes).size,
      moreMonths: finances.moreMonths,
    });
  }
  rows.sort((a, b) => a.from - b.from || a.row.number.localeCompare(b.row.number, "da", { numeric: true }));
  const current = monthIndex(now);
  const ends = [...rows.flatMap((r) => [r.from, r.to]), ...(current === null ? [] : [current])];
  return {
    rows,
    undated,
    misordered,
    withoutMonths,
    leftOut,
    withoutSheet,
    from: ends.length > 0 ? Math.min(...ends) : (current ?? 0),
    to: ends.length > 0 ? Math.max(...ends) : (current ?? 0),
  };
}

/** Whether this month falls within the row's months, and the project isn't closed: it is under way, as its sheet
 * lays it out. */
export function underWay(row: TimelineRow, now: string): boolean {
  const current = monthIndex(now);
  return row.row.status !== "closed" && current !== null && current >= row.from && current <= row.to;
}

export interface MonthLabel {
  readonly index: number;
  /** "mar", or "" where it is left out so labels never collide. */
  readonly short: string;
  /** Under the first month and each January. */
  readonly year: string | null;
  readonly current: boolean;
}

/** More months than this, and only every third, each January and this month are labelled. */
export const CROWDED_MONTHS = 18;

/** The axis labels from `from` to `to`; `every`: each month is named, however many, as its column has the room. */
export function monthLabels(from: number, to: number, now: string, lang: Lang, every = false): MonthLabel[] {
  const current = monthIndex(now);
  const count = Math.max(0, to - from + 1);
  const crowded = !every && count > CROWDED_MONTHS;
  const format = shortDates(lang, { month: "short", timeZone: "UTC" });
  return Array.from({ length: count }, (_, i) => {
    const index = from + i;
    const month = monthAt(index);
    const january = month.endsWith("-01");
    const isCurrent = index === current;
    const shown = !crowded || january || isCurrent || i === 0 || i % 3 === 0;
    return {
      index,
      short: shown ? format.format(new Date(`${month}-01T00:00:00Z`)).replace(/\.$/, "") : "",
      year: i === 0 || january ? month.slice(0, 4) : null,
      current: isCurrent,
    };
  });
}

/** A label on a month axis as `spaced` thins it: its short name and its year, either left out as "" or null. */
interface AxisLabel {
  readonly short: string;
  readonly year: string | null;
  readonly current: boolean;
}

/** About how wide a month's short name needs its column to be, with room to its neighbours, in px at 11.5px. */
export const LABEL_ROOM = 34;
/** About how wide a four-digit year needs its column to be so two adjacent years never crowd each other. */
export const YEAR_ROOM = 44;

/** An axis's labels thinned to the room its columns have (`columnPx` each), so no two collide and none is cut: a short
 * name is kept only `gap` columns or more from the next one kept, where `gap` is how many columns a label needs. This
 * month is kept first, then each January (any year mark after the first), then the opening month's year stub, then the
 * rest from the left. A year, on its own line, prefers each January over an opening-month stub (even when "Before
 * start" sits at column 0), requires `YEAR_ROOM` clearance between years, and anchors on the first kept month of its
 * year whenever its own month's short name was suppressed (so a year never floats orphaned beside bold December). */
export function spaced<T extends AxisLabel>(labels: readonly T[], columnPx: number): T[] {
  const gap = columnPx >= LABEL_ROOM || !(columnPx > 0) ? 1 : Math.ceil(LABEL_ROOM / columnPx);
  const yearGap = columnPx >= YEAR_ROOM || !(columnPx > 0) ? 1 : Math.ceil(YEAR_ROOM / columnPx);
  if (gap <= 1 && yearGap <= 1) return [...labels];

  const firstYear = labels.findIndex((l) => l.year !== null);
  const kept = new Set<number>();
  if (gap <= 1) {
    labels.forEach((l, i) => {
      if (l.short !== "") kept.add(i);
    });
  } else {
    const rank = (l: T, i: number) => (l.current ? 0 : l.year !== null && i > firstYear ? 1 : l.year !== null ? 2 : 3);
    const order = labels
      .flatMap((l, i) => (l.short === "" ? [] : [{ i, rank: rank(l, i) }]))
      .sort((a, b) => a.rank - b.rank || a.i - b.i)
      .map(({ i }) => i);
    for (const i of order) if ([...kept].every((k) => Math.abs(k - i) >= gap)) kept.add(i);
  }

  const yearCols = labels.flatMap((l, i) => (l.year === null ? [] : [i]));
  const yearOrder = yearCols
    .map((i, idx) => ({ i, nextYear: yearCols[idx + 1] ?? labels.length, rank: i === firstYear ? 1 : 0 }))
    .sort((a, b) => a.rank - b.rank || a.i - b.i);
  const years = new Map<number, string>();
  for (const { i, nextYear } of yearOrder) {
    const year = labels[i]?.year;
    if (!year) continue;
    let target = i;
    if (!kept.has(target)) {
      const anchor = [...kept].filter((k) => k > i && k < nextYear).sort((a, b) => a - b)[0];
      if (anchor !== undefined) target = anchor;
      else continue;
    }
    if ([...years.keys()].every((k) => Math.abs(k - target) >= yearGap)) years.set(target, year);
  }

  return labels.map((l, i) => ({ ...l, short: kept.has(i) ? l.short : "", year: years.get(i) ?? null }));
}
