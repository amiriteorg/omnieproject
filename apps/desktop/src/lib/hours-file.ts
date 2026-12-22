import { type DesktopUi, fill, type Lang, LOCALES } from "@omnie/localization";
import { cells, formula, input, number, text } from "./book-cells.ts";
import type { Book, BookCell, BookRow } from "./export.ts";
import {
  DAY_QUARTERS,
  dayOf,
  dayQuarters,
  hoursOf,
  type Line,
  monthDays,
  quarters,
  type Sheet,
  sheetQuarters,
  withDay,
} from "./my-hours.ts";
import { cellAt, type Rows, type SheetRead, SheetReader } from "./sheet-back.ts";

// A person's month of hours as an Excel workbook (module 7), and back, for the office: a row for each day and a column for each
// project, as a timesheet is kept in Excel. Hours are yellow where they may be changed; a day approved or still to come isn't,
// and a change there is refused. A project the person is on has a column already. The notes stay in Omnie.

/** What A1 holds: an Omnie month of hours, in this layout. */
export const HOURS_FILE_MARK = "omnie-hours:1";

const KEY = 0;
const DAY = 1;
const DATE = 2;
const TOTAL = 3;
const FIRST = 4;
const OF_ROW = 3;
const HEAD_ROW = 5;

export interface HoursFile {
  readonly title: string;
  /** The month as Omnie has it, saved or not. */
  readonly sheet: Sheet;
  /** The projects with a column: those the person is on that month, and those with hours. */
  readonly projects: readonly { readonly project: string; readonly name: string }[];
  /** Why a day can't be changed, or null where it can. */
  readonly closed: (date: string) => "locked" | "ahead" | null;
  readonly when: string;
}

/** What a project's column is headed: its number, then its name. */
const headOf = (p: { readonly project: string; readonly name: string }) => `${p.project} ${p.name}`.trim();
const HOURS = { whole: 2, decimals: 4, negative: false } as const;
const ofKey = (s: Sheet) => `of:${s.person}:${s.month}`;

/** A project's hours on a day, in quarters: a day may have it on more than one line. */
const projectQuarters = (lines: readonly Line[], project: string): number =>
  lines.reduce((a, l) => (l.project === project ? a + quarters(l.hours) : a), 0);

export function hoursBook(t: DesktopUi, lang: Lang, file: HoursFile): Book {
  const h = t.teamHours.file;
  const { sheet, projects } = file;
  const days = monthDays(sheet.month);
  const first = HEAD_ROW + 1;
  const last = first + days.length - 1;
  // One empty column more than there are projects: a sum that reaches it still stands where the last of them is taken out.
  const spare = FIRST + projects.length;
  const weekday = new Intl.DateTimeFormat(LOCALES[lang], { weekday: "short", timeZone: "UTC" });

  const rows: BookRow[] = [];
  const add = (look: BookRow["look"], row: BookCell[]) => rows.push({ cells: row, look });
  add("title", cells(HOURS_FILE_MARK, { [DAY]: text(file.title) }));
  add("note", cells("note", { [DAY]: text(fill(t.sheetBack.note, { when: file.when })) }));
  add("note", cells(ofKey(sheet), { [DAY]: text(h.how) }));
  add("plain", []);
  add(
    "header",
    cells("head", {
      [DAY]: text(h.day),
      [DATE]: text(h.date),
      [TOTAL]: text(t.export.total),
      ...Object.fromEntries(projects.map((p, i) => [FIRST + i, text(headOf(p))])),
    }),
  );
  days.forEach((date, i) => {
    const row = first + i;
    const day = dayOf(sheet, date);
    const open = file.closed(date) === null;
    add(
      "plain",
      cells(`day:${date}`, {
        [DAY]: text(weekday.format(new Date(`${date}T00:00:00Z`)).replace(/\.$/, "")),
        [DATE]: { kind: "date", date },
        [TOTAL]: formula(`SUM(${cellAt(FIRST, row)}:${cellAt(spare, row)})`, hoursOf(dayQuarters(day))),
        ...Object.fromEntries(
          projects.map((p, n) => {
            const q = projectQuarters(day?.lines ?? [], p.project);
            return [FIRST + n, q > 0 ? number(hoursOf(q), open) : open ? input("") : null];
          }),
        ),
      }),
    );
  });
  const ofProject = (project: string) => sheet.days.reduce((a, d) => a + projectQuarters(d.lines, project), 0);
  const sum = (column: number, q: number) => formula(`SUM(${cellAt(column, first)}:${cellAt(column, last)})`, hoursOf(q));
  add(
    "strong",
    cells("total", {
      [DAY]: text(t.export.total),
      [TOTAL]: sum(TOTAL, sheetQuarters(sheet)),
      ...Object.fromEntries(projects.map((p, i) => [FIRST + i, sum(FIRST + i, ofProject(p.project))])),
    }),
  );
  return {
    sheets: [
      {
        name: h.sheet,
        rows,
        freezeRows: HEAD_ROW,
        freezeColumns: 4,
        hiddenColumns: [KEY],
        reads: { lead: [TOTAL], quiet: [DAY], exact: true },
      },
    ],
  };
}

/** The month with what was changed in its sheet, or why not; `file.sheet` itself where nothing was. */
export function hoursFromSheet(t: DesktopUi, lang: Lang, rows: Rows, file: HoursFile): SheetRead<Sheet> {
  const h = t.teamHours.file;
  const { sheet: now } = file;
  const read = new SheetReader(rows, lang);
  if (read.text(1, KEY) !== HOURS_FILE_MARK) return { ok: false, reason: "not-ours" };
  if (read.text(OF_ROW, KEY) !== ofKey(now)) return { ok: false, reason: "other" };
  const head = read.find("head");
  if (head === 0) read.fail(0, 0, "missing");
  const at = read.columns(head, { day: [h.day, DAY], date: [h.date, DATE], total: [t.export.total, TOTAL] });
  const days = rows.flatMap((_, i) => {
    const key = read.key(i + 1);
    return key.kind === "day" ? [{ r: i + 1, date: key.rest }] : [];
  });

  const wide = Math.max(0, ...rows.map((r) => r.length));
  const columns: { readonly c: number; readonly project: string }[] = [];
  for (let c = 1; c < wide; c += 1) {
    if (c === at.day || c === at.date || c === at.total) continue;
    const said = read.text(head, c);
    // By its head as written, or by the number alone, as a person writes one.
    const project = file.projects.find((p) => said === headOf(p) || said === p.project)?.project ?? said;
    if (said === "") {
      if (days.some(({ r }) => !read.blank(r, c))) read.fail(head, c, "missing");
      continue;
    }
    if (columns.some((x) => x.project === project)) read.fail(head, c, "duplicate");
    // The portal keeps hours only on a project the person is on.
    else if (!file.projects.some((p) => p.project === project)) read.fail(head, c, "not-on");
    columns.push({ c, project });
  }
  // A row put in among the days is on no day.
  const end = read.find("total") || rows.length + 1;
  for (let r = head + 1; r < end; r += 1) {
    const written = read.key(r).kind === "day" ? undefined : columns.find(({ c }) => !read.blank(r, c));
    if (written) read.fail(r, written.c, "outside");
  }

  let next = now;
  for (const { r, date } of days) {
    const before = dayOf(now, date)?.lines ?? [];
    const lines: Line[] = [];
    let total = 0;
    for (const { c, project } of columns) {
      const q = parseHours(read, r, c);
      if (q === 0) continue;
      total += q;
      const had = before.filter((l) => l.project === project);
      if (projectQuarters(had, project) === q) lines.push(...had);
      else
        lines.push({
          project,
          hours: hoursOf(q),
          note: had
            .map((l) => l.note)
            .filter(Boolean)
            .join(" / "),
        });
    }
    if (total > DAY_QUARTERS) read.fail(r, at.total, "out-of-range");
    // In the order the day had them, then those put in.
    const place = (l: Line) => {
      const i = before.findIndex((b) => b.project === l.project);
      return i < 0 ? before.length : i;
    };
    lines.sort((a, b) => place(a) - place(b));
    if (JSON.stringify(lines) === JSON.stringify(before)) continue;
    const closed = file.closed(date);
    if (closed !== null) read.fail(r, at.date, closed);
    else next = withDay(next, date, lines);
  }
  if (read.problems.length > 0) return { ok: false, reason: "problems", problems: read.problems };
  return { ok: true, value: next };
}

/** A cell's hours in quarters; 0 where there are none. Not to the quarter hour is refused: half past seven typed as a time of
 * day, 7:30, is a third of a day to Excel. */
function parseHours(read: SheetReader, r: number, c: number): number {
  const hours = Number(read.number(r, c, HOURS));
  if (hours > 24) read.fail(r, c, "out-of-range");
  if (!Number.isInteger(hours * 4)) read.fail(r, c, "quarters");
  return Math.round(hours * 4);
}
