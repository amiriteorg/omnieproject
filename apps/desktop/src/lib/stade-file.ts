import { earnedOf, isMonth, type ProjectStade, parseDecimal, readStade, type StadeMonth, type StadePart } from "@omnie/finance";
import { type DesktopUi, fill, formatMonth, type Lang } from "@omnie/localization";
import { amount, cells, formula, input, number, text } from "./book-cells.ts";
import { FIELD_LIMITS, newId } from "./calculation.ts";
import type { Book, BookCell, BookRow } from "./export.ts";
import {
  cellAt,
  columnLetters,
  idsOnce,
  isBlank,
  keptAmount,
  keptText,
  longText,
  type Rows,
  readMonth,
  type SheetRead,
  SheetReader,
} from "./sheet-back.ts";

// A project's stade as an Excel workbook (module 6), and back: a row for each part and a column for each month, as stader are
// kept in Excel. The parts' names and values, how far each had got in percent, and a note for each month are yellow; the work
// done, the whole project's percent and the difference from what was invoiced are formulas. A part is added as a row, a month
// as a column with its name on top. What was invoiced is shown and never read back: it is e-conomic's, or the Budgetark's.

/** What A1 holds: an Omnie stade, in this layout. */
export const STADE_FILE_MARK = "omnie-stade:1";

const KEY = 0;
const PART = 1;
const VALUE = 2;
const FIRST = 3;
const OF_ROW = 3;
const HEAD_ROW = 5;
/** The months a sheet has room for, the newest: those before are kept as they are. */
export const STADE_FILE_MONTHS = 60;

export interface StadeFile {
  readonly title: string;
  readonly project: string | null;
  readonly stade: ProjectStade;
  /** What was invoiced by a month's end, where it is known. */
  readonly invoiced: (month: string) => string | null;
  /** "YYYY-MM-DD": no month after this one's is taken. */
  readonly today: string;
  readonly when: string;
}

const ofKey = (project: string | null) => `of:${project ?? ""}`;
const shown = (s: ProjectStade) => s.months.slice(-STADE_FILE_MONTHS);

export function stadeBook(t: DesktopUi, lang: Lang, file: StadeFile): Book {
  const e = t.stade.editor;
  const { stade } = file;
  const months = shown(stade);
  const first = HEAD_ROW + 1;
  // An empty last row the sums reach, so a part put in above it is counted.
  const end = first + stade.parts.length;
  const totalRow = end + 1;
  const [earnedRow, invoicedRow] = [totalRow + 1, totalRow + 2];
  const values = `$${columnLetters(VALUE)}${first}:$${columnLetters(VALUE)}${end}`;
  const wholeValue = `$${columnLetters(VALUE)}$${totalRow}`;
  const value = stade.parts.reduce((a, p) => a.plus(p.value), parseDecimal("0"));
  const each = (cell: (month: StadeMonth, column: number) => BookCell): Record<number, BookCell> =>
    Object.fromEntries(months.map((m, i) => [FIRST + i, cell(m, FIRST + i)]));
  const earned = (m: StadeMonth) => stade.parts.reduce((a, p) => a.plus(earnedOf(p.value, m.percents[p.id] ?? "0")), parseDecimal("0"));

  const rows: BookRow[] = [];
  const add = (look: BookRow["look"], row: BookCell[]) => rows.push({ cells: row, look });
  add("title", cells(STADE_FILE_MARK, { [PART]: text(file.title) }));
  add("note", cells(`currency:${stade.currency}`, { [PART]: text(fill(t.sheetBack.note, { when: file.when })) }));
  add("note", cells(ofKey(file.project), { [PART]: text(e.file.how) }));
  add("plain", []);
  add(
    "header",
    cells("head", { [PART]: text(e.parts.name), [VALUE]: text(e.parts.value), ...each((m) => text(formatMonth(lang, m.month))) }),
  );
  for (const p of stade.parts) {
    add(
      "plain",
      cells(`part:${p.id}`, {
        [PART]: input(p.name),
        [VALUE]: amount(p.value),
        ...each((m) => (m.percents[p.id] === undefined ? input("") : number(m.percents[p.id] as string))),
      }),
    );
  }
  add("plain", cells("end", {}));
  add(
    "strong",
    cells("whole", {
      [PART]: text(e.file.whole),
      [VALUE]: formula(`SUM(${cellAt(VALUE, first)}:${cellAt(VALUE, end)})`, value.toFixed()),
      ...each((m, c) =>
        formula(
          `IF(${wholeValue}>0,${cellAt(c, earnedRow)}/${wholeValue}*100,"")`,
          value.isZero() ? null : earned(m).times(100).dividedBy(value).toDecimalPlaces(12).toFixed(),
        ),
      ),
    }),
  );
  add(
    "plain",
    cells("earned", {
      [PART]: text(e.months.earned),
      ...each((m, c) => formula(`SUMPRODUCT(ROUND(${values}*${cellAt(c, first)}:${cellAt(c, end)}/100,2))`, earned(m).toFixed())),
    }),
  );
  add(
    "plain",
    cells("invoiced", {
      [PART]: text(e.months.invoiced),
      ...each((m) => {
        const sum = file.invoiced(m.month);
        return sum === null ? null : amount(sum, false);
      }),
    }),
  );
  add(
    "plain",
    cells("difference", {
      [PART]: text(e.months.difference),
      ...each((m, c) => {
        const sum = file.invoiced(m.month);
        return sum === null
          ? null
          : formula(`${cellAt(c, invoicedRow)}-${cellAt(c, earnedRow)}`, parseDecimal(sum).minus(earned(m)).toFixed());
      }),
    }),
  );
  add("plain", cells("month-note", { [PART]: text(e.months.noteColumn), ...each((m) => input(m.note)) }));
  add("plain", []);
  add("section", cells("note", { [PART]: text(e.note) }));
  add("plain", cells("note-text", { [PART]: input(stade.note) }));
  return {
    sheets: [
      {
        name: t.app.stade,
        rows,
        freezeRows: HEAD_ROW,
        freezeColumns: 2,
        hiddenColumns: [KEY],
        reads: { lead: [PART] },
      },
    ],
  };
}

/** The stade with what was changed in its sheet, or why not; `file.stade` itself where nothing was. */
export function stadeFromSheet(t: DesktopUi, lang: Lang, rows: Rows, file: StadeFile): SheetRead<ProjectStade> {
  const e = t.stade.editor;
  const { stade: now } = file;
  const read = new SheetReader(rows, lang);
  if (read.text(1, KEY) !== STADE_FILE_MARK) return { ok: false, reason: "not-ours" };
  if (read.text(OF_ROW, KEY) !== ofKey(file.project)) return { ok: false, reason: "other" };
  const head = read.find("head");
  const whole = read.find("whole");
  if (head === 0 || whole === 0) read.fail(0, 0, "missing");
  const at = read.columns(head, { name: [e.parts.name, PART], value: [e.parts.value, VALUE] });
  const noteRow = read.find("month-note");

  const was = new Map(now.parts.map((p) => [p.id, p]));
  const own = idsOnce(() => newId().slice(0, 12));
  const partRows: { readonly r: number; readonly part: StadePart }[] = [];
  const wide = Math.max(0, ...rows.map((r) => r.length));
  for (let r = head + 1; r < whole; r += 1) {
    if ((rows[r - 1] ?? []).slice(1).every(isBlank)) continue;
    const key = read.key(r);
    const id = own(key.kind === "part" ? key.rest : "");
    const before = was.get(id);
    const path = `parts.${partRows.length}`;
    read.from(path, r, at.name);
    read.from(`${path}.name`, r, at.name);
    read.from(`${path}.value`, r, at.value);
    const value = keptAmount(before?.value, read.number(r, at.value, FIELD_LIMITS.amount));
    partRows.push({ r, part: { id, name: keptText(before?.name, read.text(r, at.name)), value } });
  }

  const known = new Map(now.months.map((m) => [m.month, m]));
  const months: StadeMonth[] = now.months.slice(0, Math.max(0, now.months.length - STADE_FILE_MONTHS));
  const taken = new Set(months.map((m) => m.month));
  for (let c = 1; c < wide; c += 1) {
    if (c === at.name || c === at.value) continue;
    const filled = partRows.some(({ r }) => !read.blank(r, c)) || (noteRow > 0 && !read.blank(noteRow, c));
    if (read.blank(head, c)) {
      if (filled) read.fail(head, c, "missing");
      continue;
    }
    const month = readMonth(read.at(head, c));
    if (month === null || !isMonth(month)) {
      read.fail(head, c, "not-a-month");
      continue;
    }
    if (taken.has(month)) read.fail(head, c, "duplicate");
    taken.add(month);
    const before = known.get(month);
    if (!before && month > file.today.slice(0, 7)) read.fail(head, c, "ahead");
    const percents: Record<string, string> = {};
    const given = new Map<string, string>();
    for (const { r, part } of partRows) {
      if (read.blank(r, c)) continue;
      const percent = keptAmount(before?.percents[part.id], read.number(r, c, FIELD_LIMITS.completion));
      // 55 % typed with its sign is 0.55 to Excel: said, never kept as half a percent (the audit of 2026-12-22).
      if (percent !== before?.percents[part.id] && parseDecimal(percent).gt(0) && parseDecimal(percent).lt(1)) read.fail(r, c, "share");
      if (parseDecimal(percent).gt(100)) read.fail(r, c, "out-of-range");
      given.set(part.id, percent);
    }
    // In the order the month had them, so one nothing was changed in is the same.
    for (const id of [...Object.keys(before?.percents ?? {}), ...given.keys()]) {
      const percent = given.get(id);
      if (percent !== undefined) percents[id] = percent;
    }
    const note = noteRow === 0 ? (before?.note ?? "") : longText(read.at(noteRow, c), before?.note ?? "");
    months.push({ month, percents, note });
  }
  months.sort((a, b) => a.month.localeCompare(b.month));
  // A part taken out goes from the months the sheet had no room for too.
  const parts = partRows.map((p) => p.part);
  const ids = new Set(parts.map((p) => p.id));
  const cleaned = months.map((m) =>
    Object.keys(m.percents).every((id) => ids.has(id))
      ? m
      : { ...m, percents: Object.fromEntries(Object.entries(m.percents).filter(([id]) => ids.has(id))) },
  );
  const textRow = read.find("note-text");
  read.from("note", textRow, PART);
  const note = textRow === 0 ? now.note : longText(read.at(textRow, PART), now.note);
  if (read.problems.length > 0) return { ok: false, reason: "problems", problems: read.problems };

  const next: ProjectStade = { ...now, parts, months: cleaned, note };
  const checked = readStade(next);
  if (!checked.ok) {
    read.refused(checked.problems);
    return { ok: false, reason: "problems", problems: read.problems };
  }
  return { ok: true, value: JSON.stringify(next) === JSON.stringify(now) ? now : next };
}
