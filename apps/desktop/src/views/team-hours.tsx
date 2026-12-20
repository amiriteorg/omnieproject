import { type DesktopUi, fill, type Lang, LOCALES, shortDates } from "@omnie/localization";
import { type FormEvent, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { EMPTY, FIELD, FIELD_LABEL, LINK, PAGE_BODY, PageHead } from "../components/page.tsx";
import { KpiStrip, Panel, PanelHead, PanelLoading, QuietButton, useLate } from "../components/panel.tsx";
import { ScrollX } from "../components/scroll-x.tsx";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "../components/ui/alert-dialog.tsx";
import { Button } from "../components/ui/button.tsx";
import { ExportButton } from "../components.tsx";
import { Icon } from "../icons.tsx";
import { addMonths, copenhagenDay, hoursOf, monthDays, weekday } from "../lib/my-hours.ts";
import { mayApprove, mayWrite, type Records, type RecordsFailure, recordsHere } from "../lib/records.ts";
import {
  APPROVE_BY,
  dayHours,
  dueDay,
  lateMonths,
  monthByProject,
  monthPeople,
  type PersonMonth,
  readTeam,
  shade,
  type TeamFlaw,
  type TeamRead,
  teamFlaws,
  workOf,
} from "../lib/team-hours.ts";
import { cn } from "../lib/utils.ts";
import { failureText, Key } from "./calculation-editor.tsx";
import { HourRatesPanel } from "./hour-rates.tsx";
import { MyHoursView, officeUnsaved } from "./my-hours.tsx";

// Timer (module 7): everyone's hours in a month, for who runs the projects. A grid of people by day, each day shaded by
// its hours and said in numbers; the month's totals; what Omnie finds (hours off a crew, a long day, a weekday forgotten,
// a month not approved by the 5th of the next, a month not begun), each with what fixes it; approving a month, one
// person's or every one with nothing to look at, in one step; the hours by project; and the month as a spreadsheet. A
// person's month opens as Mine timer does, for the office to correct, each correction a version that says who and why.
// Under it, for management and finance, Timesatser: what an hour of each person's costs (hour-rates.tsx).
// Nothing here scores, ranks or compares people (compliance plan §3): they are listed by name, never by hours.

/** A weekday with no hours that Omnie asks about: a dashed outline in Warning, inside the cell. */
const GAP = "outline-1 outline-[var(--warn)] outline-dashed -outline-offset-[3px]";

/** A day's shade: the accent mixed into the card, so every step keeps the ink's contrast in both themes. */
const HEAT = [
  "",
  "bg-[color-mix(in_srgb,var(--accent)_10%,var(--surface))]",
  "bg-[color-mix(in_srgb,var(--accent)_20%,var(--surface))]",
  "bg-[color-mix(in_srgb,var(--accent)_32%,var(--surface))]",
  "bg-[color-mix(in_srgb,var(--accent)_45%,var(--surface))]",
] as const;

const at = (date: string) => new Date(`${date}T00:00:00Z`);
const monthName = (lang: Lang, month: string) =>
  new Intl.DateTimeFormat(LOCALES[lang], { month: "long", year: "numeric", timeZone: "UTC" }).format(at(`${month}-01`));
const shortDay = (lang: Lang, date: string) =>
  shortDates(lang, { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).format(at(date));
const dayMonth = (lang: Lang, date: string) =>
  new Intl.DateTimeFormat(LOCALES[lang], { day: "numeric", month: "long", timeZone: "UTC" }).format(at(date));
const weekdayLetter = (lang: Lang, date: string) =>
  new Intl.DateTimeFormat(LOCALES[lang], { weekday: "narrow", timeZone: "UTC" }).format(at(date));
const capital = (text: string) => text.charAt(0).toLocaleUpperCase() + text.slice(1);
const number = (lang: Lang, q: number) => (lang === "da" ? hoursOf(q).replace(".", ",") : hoursOf(q));
const hoursText = (t: DesktopUi, lang: Lang, q: number) => fill(t.hours.unit, { hours: number(lang, q) });

/** The month shown when the place opens: the one before until its months are due, so the first days of a month open on
 * what is to be approved; then this one. */
const startMonth = (today: string) => (Number(today.slice(8)) <= APPROVE_BY ? addMonths(today.slice(0, 7), -1) : today.slice(0, 7));

/** Where Timer was, kept while the app is open: coming back opens the same month. */
let lastMonth: string | null = null;

type Opened = { readonly person: string; readonly name: string; readonly date: string };

export function TeamHoursView({
  t,
  lang,
  orgId,
  waiting = false,
  role,
  projects,
}: {
  t: DesktopUi;
  lang: Lang;
  orgId: string | null;
  waiting?: boolean;
  role: string | null;
  projects: readonly { readonly number: string; readonly name: string }[];
}) {
  const w = t.teamHours;
  const [records, setRecords] = useState<Records | null | undefined>(undefined);
  useEffect(() => {
    if (waiting) return;
    let alive = true;
    void recordsHere(orgId).then((got) => {
      if (alive) setRecords(got);
    });
    return () => {
      alive = false;
    };
  }, [orgId, waiting]);

  const today = copenhagenDay(new Date());
  const [month, setMonthNow] = useState(() => lastMonth ?? startMonth(today));
  const setMonth = (next: string) => {
    lastMonth = next;
    setMonthNow(next);
  };
  const [read, setRead] = useState<TeamRead | { readonly state: "loading" }>({ state: "loading" });
  const reread = useCallback(
    async (quiet = false) => {
      if (!records) return;
      if (!quiet) setRead({ state: "loading" });
      const got = await readTeam(records, month);
      if (got.state !== "failed" || !quiet) setRead(got);
    },
    [records, month],
  );
  useEffect(() => {
    void reread();
  }, [reread]);

  const [opened, setOpened] = useState<Opened | null>(null);
  const [approving, setApproving] = useState<readonly PersonMonth[] | null>(null);
  const [said, setSaid] = useState<string | null>(null);

  const ready = read.state === "ready" && read.month === month ? read : null;
  const people = useMemo(() => (ready ? monthPeople(month, ready.kept, ready.crews) : []), [ready, month]);
  const found = useMemo(() => (ready ? teamFlaws(month, people, ready.crews, today) : []), [ready, month, people, today]);
  // The weekdays Omnie says have no hours ("Glemt, eller fridag?"), marked in the grid too: "person:date".
  const gaps = useMemo(() => new Set(found.flatMap((f) => (f.kind === "gap" ? [`${f.person}:${f.date}`] : []))), [found]);
  const late = useLate(400);

  const name = monthName(lang, month);
  const over = today > (monthDays(month).at(-1) ?? "");
  const approves = mayApprove(role, "timesheet");
  const writes = mayWrite(role, "timesheet");
  const total = people.reduce((a, p) => a + p.total, 0);
  const sheets = people.filter((p) => p.kept !== null);
  const approved = sheets.filter((p) => p.kept?.head.state === "approved");
  // What may be approved in one step: a month that is over, not approved, with nothing Omnie found in it (a month only
  // late to be approved has nothing else to look at).
  const looked = (p: PersonMonth) => found.some((f) => f.person === p.person && f.kind !== "unapproved");
  const toApprove = over && approves ? sheets.filter((p) => p.kept?.head.state === "draft" && !looked(p)) : [];
  const projectNames = useMemo(
    () =>
      new Map([
        ...(ready?.crews ?? []).map((c) => [c.project, c.projectName] as const),
        ...projects.map((p) => [p.number, p.name] as const),
      ]),
    [ready, projects],
  );

  if (records !== null && records !== undefined && opened && ready) {
    return (
      <MyHoursView
        t={t}
        lang={lang}
        orgId={orgId}
        waiting={false}
        person={{ id: opened.person, name: opened.name }}
        office={{
          work: workOf(ready.crews, opened.person),
          date: opened.date,
          locked: !writes,
          back: () => {
            setOpened(null);
            void reread(true);
          },
        }}
      />
    );
  }

  const open = (p: { readonly person: string; readonly name: string }, date?: string) =>
    setOpened({ person: p.person, name: p.name, date: date ?? (over ? (monthDays(month).at(-1) ?? today) : today) });

  return (
    <div className={cn(PAGE_BODY, "team-hours")}>
      <PageHead
        title={w.title}
        summary={
          ready && people.length > 0
            ? fill(people.length === 1 ? w.summaryOne : w.summary, { people: people.length, hours: hoursText(t, lang, total), month: name })
            : capital(name)
        }
        actions={
          <div className="flex items-center gap-2">
            <fieldset className="m-0 flex min-w-0 items-center gap-1 border-0 p-0">
              <legend className="sr-only">{w.monthPicker}</legend>
              <QuietButton size="icon" aria-label={w.previousMonth} onClick={() => setMonth(addMonths(month, -1))}>
                <Icon name="back" />
              </QuietButton>
              <span className="min-w-[9.5em] text-center font-medium text-[13.5px] tabular-nums" aria-live="polite">
                {capital(name)}
              </span>
              <QuietButton
                size="icon"
                aria-label={w.nextMonth}
                disabled={addMonths(month, 1) > today.slice(0, 7)}
                onClick={() => setMonth(addMonths(month, 1))}
              >
                <Icon name="forward" />
              </QuietButton>
            </fieldset>
            {ready && sheets.length > 0 ? (
              <ExportButton
                below
                t={t}
                lang={lang}
                words={() => [w.fileWord, name]}
                report={async () => {
                  const { teamReport } = await import("../lib/team-hours.ts");
                  return teamReport(w, month, name, people, projectNames, !over);
                }}
              />
            ) : null}
          </div>
        }
      />
      {records === undefined || read.state === "loading" || !ready ? (
        read.state === "failed" ? null : late ? (
          <PanelLoading reading={w.reading} lines={4} />
        ) : null
      ) : null}
      {records === null ? (
        <p className="banner note m-0" role="note">
          {w.notHere}
        </p>
      ) : null}
      {read.state === "failed" ? (
        <p className="banner critical m-0" role="alert">
          {failureText(t, read.failure, "timesheet")}{" "}
          <button type="button" className={LINK} onClick={() => void reread()}>
            {t.app.tryAgain}
          </button>
        </p>
      ) : null}
      {said ? (
        <p className="banner note mt-0 mb-4" role="status">
          {said}
        </p>
      ) : null}
      {officeUnsaved(orgId).map((u) => (
        <p key={u.person} className="banner warning mt-0 mb-4" role="note">
          {fill(u.days === 1 ? w.keptOne : w.kept, { days: u.days, name: u.name })}{" "}
          <button type="button" className={LINK} onClick={() => open({ person: u.person, name: u.name }, u.first || undefined)}>
            {w.keptOpen}
          </button>
        </p>
      ))}
      {ready
        ? lateMonths(ready.drafts, month, today).map((late) => (
            <p key={late.month} className="banner warning mt-0 mb-4" role="note">
              {fill(w.late, { month: capital(monthName(lang, late.month)), names: late.names.join(", ") })}{" "}
              <button type="button" className={LINK} onClick={() => setMonth(late.month)}>
                {fill(w.lateGo, { month: monthName(lang, late.month) })}
              </button>
            </p>
          ))
        : null}
      {ready ? (
        <div className="grid gap-4">
          {ready.unreadable > 0 ? (
            <p className="banner warning m-0" role="status">
              {ready.unreadable === 1 ? w.unreadableOne : fill(w.unreadable, { count: ready.unreadable })}
            </p>
          ) : null}
          {people.length === 0 ? (
            <Panel>
              <p className={EMPTY}>
                {fill(w.none, { month: name })}
                <br />
                <span className="text-[13px]">{w.noneHint}</span>
              </p>
            </Panel>
          ) : (
            <>
              <KpiStrip label={w.figures} className="mb-0">
                <Key
                  label={w.total}
                  value={hoursText(t, lang, total)}
                  note={people.length === 1 ? w.peopleOne : fill(w.people, { count: people.length })}
                />
                {over ? (
                  <Key
                    label={w.approved}
                    value={fill(w.approvedOf, { done: approved.length, count: sheets.length })}
                    note={fill(w.dueWas, { date: dayMonth(lang, dueDay(month)) })}
                  />
                ) : (
                  // A month not over can't be approved yet: it is open, not "0 of 5 approved".
                  <Key
                    label={w.status}
                    value={w.open}
                    note={fill(w.openFrom, {
                      from: dayMonth(lang, `${addMonths(month, 1)}-01`),
                      date: dayMonth(lang, dueDay(month)),
                    })}
                  />
                )}
                <Key
                  label={w.projects}
                  value={String(monthByProject(people).length)}
                  note={monthByProject(people)[0] ? fill(w.most, { project: monthByProject(people)[0]?.project ?? "" }) : null}
                />
                <Key label={w.lookKey} value={String(found.length)} note={found.length === 0 ? w.nothing : w.lookNote} />
              </KpiStrip>
              {found.length > 0 ? (
                <Flaws
                  t={t}
                  lang={lang}
                  month={month}
                  found={found}
                  approves={approves}
                  people={people}
                  open={open}
                  approve={(p) => setApproving([p])}
                />
              ) : null}
              <Grid
                t={t}
                lang={lang}
                month={month}
                today={today}
                people={people}
                gaps={gaps}
                over={over}
                approves={approves}
                toApprove={toApprove}
                open={open}
                approve={setApproving}
              />
              <ByProject t={t} lang={lang} people={people} names={projectNames} />
            </>
          )}
          {records && mayWrite(role, "rates") ? <HourRatesPanel t={t} lang={lang} records={records} today={today} /> : null}
        </div>
      ) : null}
      {records ? (
        <ApproveDialog
          t={t}
          lang={lang}
          records={records}
          month={month}
          months={approving}
          close={() => setApproving(null)}
          done={(count, failures) => {
            setApproving(null);
            setSaid(
              [count > 0 ? (count === 1 ? w.approvedDoneOne : fill(w.approvedDone, { count })) : null, ...failures]
                .filter(Boolean)
                .join(" "),
            );
            void reread(true);
          }}
        />
      ) : null}
    </div>
  );
}

/** What Omnie found in the month, each said with its person and day, and the press that fixes it or shows where. */
function Flaws({
  t,
  lang,
  month,
  found,
  approves,
  people,
  open,
  approve,
}: {
  t: DesktopUi;
  lang: Lang;
  month: string;
  found: readonly TeamFlaw[];
  approves: boolean;
  people: readonly PersonMonth[];
  open: (p: { readonly person: string; readonly name: string }, date?: string) => void;
  approve: (p: PersonMonth) => void;
}) {
  const w = t.teamHours;
  const id = useId();
  const name = monthName(lang, month);
  const text = (f: TeamFlaw) => {
    switch (f.kind) {
      case "not-on":
        return fill(w.flaw["not-on"], { name: f.name, project: f.project, day: shortDay(lang, f.date) });
      case "long-day":
        return fill(w.flaw["long-day"], { name: f.name, hours: hoursText(t, lang, f.quarters), day: shortDay(lang, f.date) });
      case "gap":
        return fill(w.flaw.gap, { name: f.name, day: shortDay(lang, f.date) });
      case "unapproved":
        return fill(w.flaw.unapproved, { name: f.name, month: name, date: dayMonth(lang, dueDay(month)) });
      case "missing":
        return fill(w.flaw.missing, { name: f.name, month: name });
    }
  };
  return (
    <Panel aria-labelledby={id} className="team-flaws border-[color-mix(in_srgb,var(--warn)_35%,var(--line))]">
      <PanelHead
        id={id}
        title={
          <>
            <Icon name="attention" className="text-warn" />
            {found.length === 1 ? w.lookOne : fill(w.look, { count: found.length })}
          </>
        }
      />
      <ul className="m-0 grid list-none gap-0 p-0 pt-1 pb-2">
        {found.map((f) => {
          const person = people.find((p) => p.person === f.person);
          return (
            <li
              key={`${f.kind}${f.person}${"date" in f ? f.date : ""}${f.kind === "not-on" ? f.project : ""}`}
              className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-5 py-2"
            >
              <span className="min-w-0 flex-1 text-[13.5px] text-ink-2">{text(f)}</span>
              {f.kind === "unapproved" && approves && person ? (
                <QuietButton onClick={() => approve(person)}>
                  <Icon name="check" />
                  {w.approve}
                </QuietButton>
              ) : (
                <QuietButton onClick={() => open(f, "date" in f ? f.date : undefined)}>{"date" in f ? w.showDay : w.openMonth}</QuietButton>
              )}
            </li>
          );
        })}
      </ul>
    </Panel>
  );
}

/** The month as a grid: a row per person, a column per day, each day's hours in numbers on a shade of its hours; the
 * person's total and whether the month is approved. A weekend no one worked is a narrow gap. */
function Grid({
  t,
  lang,
  month,
  today,
  people,
  gaps,
  over,
  approves,
  toApprove,
  open,
  approve,
}: {
  t: DesktopUi;
  lang: Lang;
  month: string;
  today: string;
  people: readonly PersonMonth[];
  /** The weekdays with no hours that Omnie lists to look at, as "person:date". */
  gaps: ReadonlySet<string>;
  over: boolean;
  approves: boolean;
  toApprove: readonly PersonMonth[];
  open: (p: PersonMonth) => void;
  approve: (months: readonly PersonMonth[]) => void;
}) {
  const w = t.teamHours;
  const id = useId();
  const days = monthDays(month);
  const worked = new Set(days.filter((d) => people.some((p) => dayHours(p, d) > 0)));
  const narrow = (d: string) => weekday(d) > 4 && !worked.has(d);
  const dayTotal = (d: string) => people.reduce((a, p) => a + dayHours(p, d), 0);
  const total = people.reduce((a, p) => a + p.total, 0);
  // Where the grid is wider than its panel (a phone), it opens where the work is: today's column in this month, the
  // totals and states in a month that is over (the QC of 2026-12-20: it opened at the 1st, this week off-screen).
  const scroller = useRef<HTMLDivElement>(null);
  // Today in this month; a month that is over opens on its last day, at the end, where its totals are.
  const opensOn = days.includes(today) ? today : (days.at(-1) ?? today);
  useLayoutEffect(() => {
    const box = scroller.current;
    if (!box || box.scrollWidth <= box.clientWidth) return;
    if (opensOn !== today) {
      box.scrollLeft = box.scrollWidth;
      return;
    }
    const cell = box.querySelector<HTMLElement>(`th[data-day="${opensOn}"]`);
    const sticky = box.querySelector<HTMLElement>("thead th")?.offsetWidth ?? 0;
    if (cell) box.scrollLeft = Math.max(0, cell.offsetLeft + cell.offsetWidth / 2 - sticky - (box.clientWidth - sticky) / 2);
  }, [opensOn, today]);
  return (
    <Panel aria-labelledby={id} className="team-grid overflow-clip">
      <PanelHead
        id={id}
        title={w.grid.title}
        info={over ? w.grid.note : w.grid.noteOpen}
        actions={
          toApprove.length > 0 ? (
            <Button type="button" size="sm" onClick={() => approve(toApprove)}>
              <Icon name="check" />
              {toApprove.length === 1 ? w.approveAllOne : fill(w.approveAll, { count: toApprove.length })}
            </Button>
          ) : null
        }
      />
      {/* Positioned, so the days' names for screen readers (absolute) are within it and scroll with it. */}
      <ScrollX outer={scroller} className="relative px-2 pt-2 pb-1">
        {/* Where the grid scrolls anyway (a phone), a day's column is wide enough for its total: at 960 px they ran together,
            "37,537,5", 2 px apart (the QC of 2026-12-20). */}
        <table className="team-table w-full min-w-[960px] table-fixed border-separate border-spacing-[2px] text-[11.5px] @max-[700px]/work:min-w-[1100px]">
          <caption className="sr-only">{fill(w.grid.caption, { month: monthName(lang, month) })}</caption>
          <colgroup>
            {/* Narrow enough that each weekday has room for a total such as 37,5 at 1280 (the audit of 2026-12-20); names
                that don't fit are cut short with an ellipsis, as before. */}
            <col className="w-[116px]" />
            {days.map((d) => (
              <col key={d} className={narrow(d) ? "w-[8px]" : undefined} />
            ))}
            <col className="w-[52px]" />
            <col className="w-[96px]" />
          </colgroup>
          <thead>
            <tr>
              <th scope="col" className="sticky left-0 z-[1] bg-card px-2 pb-1 text-left align-bottom font-medium text-[12.5px] text-ink-3">
                {w.grid.person}
              </th>
              {days.map((d) => (
                <th
                  key={d}
                  scope="col"
                  data-day={d}
                  className={cn("pb-1 text-center align-bottom font-normal text-ink-3 tabular-nums", d === today && "text-ring")}
                >
                  {narrow(d) ? (
                    <span className="sr-only">{dayMonth(lang, d)}</span>
                  ) : (
                    <>
                      <span className="block text-[10px]" aria-hidden="true">
                        {weekdayLetter(lang, d)}
                      </span>
                      <span aria-hidden="true">{Number(d.slice(8))}</span>
                      <span className="sr-only">{dayMonth(lang, d)}</span>
                    </>
                  )}
                </th>
              ))}
              <th scope="col" className="pb-1 text-right align-bottom font-medium text-[12.5px] text-ink-3">
                {w.grid.total}
              </th>
              <th scope="col" className="pb-1 pl-3 text-left align-bottom font-medium text-[12.5px] text-ink-3">
                {w.grid.state}
              </th>
            </tr>
          </thead>
          <tbody>
            {people.map((p) => {
              const state = p.kept === null ? "none" : p.kept.head.state;
              return (
                <tr key={p.person} className="group">
                  <th scope="row" className="sticky left-0 z-[1] bg-card px-2 py-0 text-left font-normal">
                    <button
                      type="button"
                      className="row-link w-full cursor-pointer truncate border-0 bg-transparent p-0 py-1.5 text-left font-medium text-[13px] text-ink decoration-[var(--line-strong)] underline-offset-[3px] hover:underline"
                      onClick={() => open(p)}
                    >
                      {p.name}
                    </button>
                  </th>
                  {days.map((d) => {
                    const q = dayHours(p, d);
                    const gap = q === 0 && gaps.has(`${p.person}:${d}`);
                    return (
                      <td
                        key={d}
                        className={cn(
                          "h-8 rounded-[4px] text-center tabular-nums",
                          q > 0 ? HEAT[shade(q)] : narrow(d) || d > today ? "" : "bg-[color-mix(in_srgb,var(--fill)_7%,transparent)]",
                          // A weekday Omnie asks about, outlined in Warning: at 1.1:1 on the dark card it was all but
                          // gone (the QC of 2026-12-20). Said in words in "at se på" above.
                          gap && GAP,
                          q > 48 && "font-semibold",
                        )}
                        data-gap={gap || undefined}
                        title={gap ? w.legend.gap : undefined}
                      >
                        {q > 0 ? number(lang, q) : ""}
                      </td>
                    );
                  })}
                  <td className="pr-1 text-right font-semibold text-[13px] tabular-nums">{p.total > 0 ? number(lang, p.total) : "–"}</td>
                  <td className="pl-3">
                    {state === "approved" ? (
                      <span className="inline-flex items-center gap-1 text-[12.5px] text-good">
                        <Icon name="check" size={14} />
                        {w.state.approved}
                      </span>
                    ) : state === "draft" && over && approves && p.kept ? (
                      <QuietButton
                        aria-label={fill(w.approveOne, { name: p.name, month: monthName(lang, month) })}
                        onClick={() => approve([p])}
                      >
                        {w.approve}
                      </QuietButton>
                    ) : (
                      <span className="text-[12.5px] text-ink-3">
                        {state === "none" ? w.state.none : over ? w.state.draft : w.state.open}
                      </span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
          <tfoot>
            <tr>
              <th scope="row" className="sticky left-0 z-[1] bg-card px-2 pt-1.5 text-left font-medium text-[12.5px] text-ink-2">
                {w.grid.dayTotal}
              </th>
              {days.map((d) => (
                <td key={d} className="pt-1.5 text-center text-[10.5px] text-ink-3 tracking-[-0.03em] tabular-nums">
                  {dayTotal(d) > 0 ? number(lang, dayTotal(d)) : ""}
                </td>
              ))}
              <td className="pt-1.5 pr-1 text-right font-semibold text-[13px] tabular-nums">{number(lang, total)}</td>
              <td />
            </tr>
          </tfoot>
        </table>
      </ScrollX>
      <Legend t={t} />
    </Panel>
  );
}

/** What the shades mean, in words beside each. */
function Legend({ t }: { t: DesktopUi }) {
  const w = t.teamHours;
  return (
    <p className="m-0 flex flex-wrap items-center gap-x-3 gap-y-1 px-5 pt-2 pb-4 text-[12px] text-ink-3">
      <span>{w.legend.title}</span>
      {w.legend.steps.map((step, i) => (
        <span key={step} className="inline-flex items-center gap-1.5">
          <span className={cn("inline-block size-3 rounded-[3px] border border-border", HEAT[i + 1])} aria-hidden="true" />
          {step}
        </span>
      ))}
      <span className="inline-flex items-center gap-1.5">
        <span className={cn("inline-block size-3 rounded-[3px]", GAP, "-outline-offset-1")} aria-hidden="true" />
        {w.legend.gap}
      </span>
    </p>
  );
}

/** The month's hours by project, most first: a bar each, its hours and how many people worked on it said beside it. */
function ByProject({
  t,
  lang,
  people,
  names,
}: {
  t: DesktopUi;
  lang: Lang;
  people: readonly PersonMonth[];
  names: ReadonlyMap<string, string>;
}) {
  const w = t.teamHours;
  const id = useId();
  const rows = monthByProject(people);
  const top = Math.max(1, ...rows.map((r) => r.quarters));
  if (rows.length === 0) return null;
  return (
    <Panel aria-labelledby={id} className="team-projects">
      <PanelHead id={id} title={w.byProject.title} info={w.byProject.note} />
      <ul className="m-0 grid list-none gap-2.5 px-5 pt-2 pb-5">
        {rows.map((r) => (
          <li
            key={r.project}
            // On a phone the bar has a row of its own under the name and the hours (the audit of 2026-12-20 found no room
            // left for it at 390 px).
            className="grid grid-cols-[minmax(0,14rem)_minmax(0,1fr)_auto] items-center gap-3 text-[13.5px] @max-[520px]/work:grid-cols-[minmax(0,1fr)_auto] @max-[520px]/work:gap-y-1.5"
          >
            <span className="min-w-0 truncate @max-[520px]/work:col-start-1 @max-[520px]/work:row-start-1">
              <span className="mr-1.5 text-ink-3 tabular-nums">{r.project}</span>
              {names.get(r.project) ?? ""}
            </span>
            <span
              data-bar
              className="h-2.5 min-w-0 rounded-r-[4px] bg-ring @max-[520px]/work:col-span-2 @max-[520px]/work:row-start-2"
              style={{ width: `${(r.quarters / top) * 100}%` }}
              aria-hidden="true"
            />
            <span className="whitespace-nowrap text-ink-2 tabular-nums @max-[520px]/work:col-start-2 @max-[520px]/work:row-start-1">
              <span className="font-medium text-ink">{hoursText(t, lang, r.quarters)}</span> ·{" "}
              {r.people === 1 ? w.peopleOne : fill(w.people, { count: r.people })}
            </span>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

/** Approving months: whose, and the note the approval keeps (said for them, changed where something else is meant). */
function ApproveDialog({
  t,
  lang,
  records,
  month,
  months,
  close,
  done,
}: {
  t: DesktopUi;
  lang: Lang;
  records: Records;
  month: string;
  months: readonly PersonMonth[] | null;
  close: () => void;
  done: (count: number, failures: readonly string[]) => void;
}) {
  const w = t.teamHours;
  const [note, setNote] = useState(w.approveNoteDefault);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const noteId = useId();
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new set of months starts with the note said again.
  useEffect(() => {
    if (months) {
      setNote(w.approveNoteDefault);
      setProblem(null);
    }
  }, [months]);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!months || busy) return;
    if (note.trim() === "") {
      setProblem(w.approveNeedsNote);
      return;
    }
    setBusy(true);
    let count = 0;
    const failures: string[] = [];
    // One at a time: each approval is its own request, and one refused leaves the others approved.
    for (const p of months) {
      if (!p.kept) continue;
      const got = await records.approve("timesheet", p.kept.head.id, p.kept.head.version, note.trim());
      if (got.ok) count += 1;
      else failures.push(fill(w.approveFailed, { name: p.name, problem: failureText(t, got.failure as RecordsFailure, "timesheet") }));
    }
    setBusy(false);
    done(count, failures);
  };
  const total = (months ?? []).reduce((a, p) => a + p.total, 0);
  return (
    <AlertDialog open={months !== null} onOpenChange={(open) => (open ? null : close())}>
      <AlertDialogContent className="approve-dialog sm:max-w-md">
        <form onSubmit={(e) => void submit(e)} className="grid gap-4">
          <AlertDialogHeader>
            <AlertDialogTitle className="text-[17px] text-ink">
              {months?.length === 1
                ? fill(w.approveTitleOne, { name: months[0]?.name ?? "", month: monthName(lang, month) })
                : fill(w.approveTitle, { count: months?.length ?? 0, month: monthName(lang, month) })}
            </AlertDialogTitle>
            <AlertDialogDescription className="text-[13.5px] text-ink-2">{w.approveBody}</AlertDialogDescription>
          </AlertDialogHeader>
          {months && months.length > 1 ? (
            <ul className="m-0 grid max-h-[180px] list-none gap-1 overflow-y-auto p-0 text-[13.5px]">
              {months.map((p) => (
                <li key={p.person} className="flex justify-between gap-3">
                  <span className="truncate">{p.name}</span>
                  <span className="text-ink-2 tabular-nums">{hoursText(t, lang, p.total)}</span>
                </li>
              ))}
              <li className="flex justify-between gap-3 border-border border-t pt-1 font-medium">
                <span>{w.grid.total}</span>
                <span className="tabular-nums">{hoursText(t, lang, total)}</span>
              </li>
            </ul>
          ) : null}
          <label className="grid gap-1.5" htmlFor={noteId}>
            <span className={FIELD_LABEL}>{w.approveNote}</span>
            <input
              id={noteId}
              className={FIELD}
              maxLength={500}
              value={note}
              aria-invalid={problem ? true : undefined}
              onChange={(e) => setNote(e.target.value)}
            />
          </label>
          {problem ? (
            <p className="m-0 text-[13px] text-bad" role="alert">
              {problem}
            </p>
          ) : null}
          <AlertDialogFooter>
            <Button type="button" variant="outline" className="border-input bg-surface-2 text-ink hover:bg-hover" onClick={close}>
              {w.cancel}
            </Button>
            <Button type="submit" disabled={busy}>
              {busy ? w.approving : w.approve}
            </Button>
          </AlertDialogFooter>
        </form>
      </AlertDialogContent>
    </AlertDialog>
  );
}
