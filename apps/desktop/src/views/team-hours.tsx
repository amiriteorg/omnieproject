import { addDays, dueBy, type HoursPeriod, isCalendarMonths, nextPeriod, type Period, periodOf, previousPeriod } from "@omnie/finance";
import { type DesktopUi, fill, formatMonth, type Lang, LOCALES, shortDates } from "@omnie/localization";
import {
  type FormEvent,
  type KeyboardEvent,
  type PointerEvent,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { EmptyPlace } from "../components/empty-place.tsx";
import { LookPicker } from "../components/look-button.tsx";
import { Answer, FIELD, FIELD_LABEL, LINK, PAGE_BODY, PageHead } from "../components/page.tsx";
import { KpiStrip, Panel, PanelHead, PanelLoading, QuietButton, useLate } from "../components/panel.tsx";
import { useSectionFromTile } from "../components/record-tiles.tsx";
import { ScrollX } from "../components/scroll-x.tsx";
import { bringTo } from "../components/section-bar.tsx";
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
import { useCompact } from "../lib/compact.ts";
import { type DaySpan, hoursSays, saidHours, spanHours } from "../lib/hours-says.ts";
import { useLook } from "../lib/look.ts";
import { copenhagenDay, weekday } from "../lib/my-hours.ts";
import { periodSpan, hoursOf as settingsHours, useOrgSettings } from "../lib/org-settings.ts";
import { mayApprove, mayWrite, type Records, type RecordsFailure, recordsHere } from "../lib/records.ts";
import { useRecordsNews } from "../lib/records-news.ts";
import { type Finger, sideways } from "../lib/sideways.ts";
import {
  approvalOf,
  dayHours,
  isMonthPeriod,
  type KeptApproval,
  lateMonths,
  latePeriods,
  monthByProject,
  monthPeriod,
  type PersonMonth,
  periodFlaws,
  periodPeople,
  readTeam,
  shade,
  type TeamFlaw,
  type TeamRead,
  workOf,
} from "../lib/team-hours.ts";
import { cn } from "../lib/utils.ts";
import { HourRatesPanel } from "./hour-rates.tsx";
import { MyHoursView, officeUnsaved } from "./my-hours.tsx";
import { failureText, Key } from "./record-words.tsx";
import { TeamHoursTiles } from "./team-hours-tiles.tsx";

// Timer (module 7): everyone's hours in a period, for who runs the projects: the period the organization approves hours
// by (Indstillinger › Arbejdsgang), a calendar month unless it set another. A grid of people by day, each day shaded by
// its hours and said in numbers; the period's totals; what Omnie finds (hours off a crew, a long day, a weekday forgotten,
// a period not approved by its deadline, a month not begun), each with what fixes it; approving a period, one person's or
// every one with nothing to look at, in one step (a calendar month as the person's timesheet, any other period as an
// approval of their days); the hours by project; and the period as a spreadsheet. A person's month opens as Mine timer
// does, for the office to correct, each correction a version that says who and why.
// Under it, for management and finance, Timesatser: what an hour of each person's costs (hour-rates.tsx).
// Nothing here scores, ranks or compares people (compliance plan §3): they are listed by name, never by hours.

/** A weekday with no hours that Omnie asks about: a dashed outline in Warning, inside the cell. */
const GAP = "outline-1 outline-[var(--warn)] outline-dashed -outline-offset-[3px]";

/** A day's shade: the data's slate fill mixed into the card, so every step keeps the ink's contrast in both themes. Not
 * the accent: that is the days taken's, the selection's (the audit of 2026-12-21, charts 6). How much of the fill each
 * step takes is the theme's (--heat-1 to --heat-4 in index.css): far enough apart to tell, in light as in dark. */
const HEAT = [
  "",
  "bg-[color-mix(in_srgb,var(--fill)_var(--heat-1),var(--surface))]",
  "bg-[color-mix(in_srgb,var(--fill)_var(--heat-2),var(--surface))]",
  "bg-[color-mix(in_srgb,var(--fill)_var(--heat-3),var(--surface))]",
  "bg-[color-mix(in_srgb,var(--fill)_var(--heat-4),var(--surface))]",
] as const;

const at = (date: string) => new Date(`${date}T00:00:00Z`);
/** The days of a period, in order. */
const daysOfPeriod = (p: Period): string[] => {
  const out: string[] = [];
  for (let d = p.from; d <= p.to; d = addDays(d, 1)) out.push(d);
  return out;
};
const monthName = (lang: Lang, month: string) =>
  new Intl.DateTimeFormat(LOCALES[lang], { month: "long", year: "numeric", timeZone: "UTC" }).format(at(`${month}-01`));
const shortDay = (lang: Lang, date: string) =>
  shortDates(lang, { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).format(at(date));
const dayMonth = (lang: Lang, date: string) =>
  new Intl.DateTimeFormat(LOCALES[lang], { day: "numeric", month: "long", timeZone: "UTC" }).format(at(date));
const weekdayLetter = (lang: Lang, date: string) =>
  new Intl.DateTimeFormat(LOCALES[lang], { weekday: "narrow", timeZone: "UTC" }).format(at(date));
const capital = (text: string) => text.charAt(0).toLocaleUpperCase() + text.slice(1);
const hoursText = (t: DesktopUi, lang: Lang, q: number) => fill(t.hours.unit, { hours: saidHours(lang, q) });

/** The period shown when the place opens: the one before until its deadline, so the first days of a period open on what
 * is to be approved; then this one. */
function startPeriod(setting: HoursPeriod, dueDays: number, today: string): Period {
  const now = periodOf(setting, today);
  const before = previousPeriod(setting, now);
  return today <= dueBy(before, dueDays) ? before : now;
}

/** Where Timer was, kept while the app is open: coming back opens the same period. */
let lastPeriod: Period | null = null;
/** Opens Timer at the period the day is in, from another place. */
export function showInHours(day: string): void {
  lastPeriod = { from: day, to: day };
}
/** The person whose month went to Regneark: open again on the way back, once. */
let inSheet: Opened | null = null;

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
  // Its days, one column each, are the sheet a computer opens on; on a phone the same is the list.
  const [look, setLook] = useLook("hours", true);
  const compact = useCompact();
  // A tile's section, opened from it; Back leads to the tiles again.
  const section = useSectionFromTile();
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
  // The organization's period, once read (its defaults, a calendar month, where it can't be).
  const settings = useOrgSettings(records ?? null);
  const settled = settings.state !== "loading";
  const hours = settingsHours(settings);
  const [chosen, setChosen] = useState<Period | null>(() => lastPeriod);
  // The period chosen, as the setting has it now (the period the day it began falls in); else where Timer opens.
  const period = chosen ? periodOf(hours.period, chosen.from) : startPeriod(hours.period, hours.dueDays, today);
  const setPeriod = (next: Period) => {
    lastPeriod = next;
    setChosen(next);
  };
  const month = isMonthPeriod(period);
  const [read, setRead] = useState<TeamRead | { readonly state: "loading" }>({ state: "loading" });
  const reread = useCallback(
    async (quiet = false) => {
      if (!records || !settled) return;
      if (!quiet) setRead({ state: "loading" });
      const got = await readTeam(records, { from: period.from, to: period.to });
      if (got.state !== "failed" || !quiet) setRead(got);
    },
    [records, settled, period.from, period.to],
  );
  useEffect(() => {
    void reread();
  }, [reread]);
  useRecordsNews(() => reread(true));

  const [opened, setOpened] = useState<Opened | null>(() => inSheet);
  useEffect(() => {
    inSheet = null;
  }, []);
  const [approving, setApproving] = useState<readonly PersonMonth[] | null>(null);
  // What was said, for the period it was said in: another period doesn't say "1 måned er godkendt." (the audit of
  // 2026-12-21, people 5).
  const [saidIn, setSaidIn] = useState<{ readonly text: string; readonly key: string } | null>(null);
  // Days taken across the grid (place 7), for the period they were taken in; another period shows none.
  const [span, setSpanState] = useState<(DaySpan & { readonly anchor: string; readonly key: string }) | null>(null);

  const ready = read.state === "ready" && read.period.from === period.from && read.period.to === period.to ? read : null;
  const people = useMemo(() => (ready ? periodPeople(ready.period, ready.kept, ready.crews, ready.approvals) : []), [ready]);
  const found = useMemo(
    () => (ready ? periodFlaws(ready.period, people, ready.crews, today, hours.dueDays, ready.away) : []),
    [ready, people, today, hours.dueDays],
  );
  // The weekdays Omnie says have no hours ("Glemt, eller fridag?"), marked in the grid too: "person:date".
  const gaps = useMemo(() => new Set(found.flatMap((f) => (f.kind === "gap" ? [`${f.person}:${f.date}`] : []))), [found]);
  const late = useLate(400);

  const name = month ? monthName(lang, period.from.slice(0, 7)) : periodSpan(lang, period, true);
  const over = today > period.to;
  const due = dueBy(period, hours.dueDays);
  const periodKey = `${period.from}/${period.to}`;
  const taken = span && span.key === periodKey ? span : null;
  const setSpan = (next: (DaySpan & { readonly anchor: string }) | null) => setSpanState(next ? { ...next, key: periodKey } : null);
  const said = saidIn && saidIn.key === periodKey ? saidIn.text : null;
  const setSaid = (text: string) => setSaidIn(text ? { text, key: periodKey } : null);
  const putBack = () => {
    setSpanState(null);
    document.querySelector<HTMLElement>(".team-grid thead button[tabindex='0']")?.focus();
  };
  // A calendar month is approved as each person's timesheet; any other period by an approval of their days.
  const approves = month ? mayApprove(role, "timesheet") : mayWrite(role, "hours-approval");
  const writes = mayWrite(role, "timesheet");
  const total = people.reduce((a, p) => a + p.total, 0);
  const sheets = people.filter((p) => p.sheets.length > 0);
  const approved = sheets.filter((p) => p.approved);
  // What may be approved in one step: a period that is over, not approved, with nothing Omnie found in it (a period only
  // late to be approved has nothing else to look at).
  const looked = (p: PersonMonth) => found.some((f) => f.person === p.person && f.kind !== "unapproved");
  const toApprove = over && approves ? sheets.filter((p) => !p.approved && !looked(p)) : [];
  // Hours past their deadline before this period: a calendar month's timesheets, or another period's days.
  const overdue = ready
    ? isCalendarMonths(hours.period)
      ? lateMonths(ready.drafts, period.from.slice(0, 7), today).map((l) => ({ period: monthPeriod(l.month), names: l.names }))
      : latePeriods(ready, hours.period, hours.dueDays, period, today)
    : [];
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
          away: ready.away.filter((a) => a.person === opened.person),
          date: opened.date,
          locked: !writes,
          projects: projects.map((p) => p.number),
          back: () => {
            setOpened(null);
            void reread(true);
          },
          leaving: (date) => {
            inSheet = { ...opened, date };
          },
        }}
      />
    );
  }

  const open = (p: { readonly person: string; readonly name: string }, date?: string) =>
    setOpened({ person: p.person, name: p.name, date: date ?? (over ? period.to : today) });
  const spanOf = (p: Period) => (isMonthPeriod(p) ? monthName(lang, p.from.slice(0, 7)) : periodSpan(lang, p, true));

  const tiles = look === "tiles" && section.at === null && people.length > 0;

  return (
    <div className={cn(PAGE_BODY, "team-hours")}>
      <PageHead
        title={w.title}
        summary={
          tiles
            ? null
            : ready && people.length > 0
              ? fill(people.length === 1 ? w.summaryOne : w.summary, {
                  people: people.length,
                  hours: hoursText(t, lang, total),
                  month: name,
                })
              : capital(name)
        }
        actions={
          // It wraps (Eksportér under the period) where both don't fit: at 320px they took 330px, and the row, set right,
          // ran out past the window's left edge with Forrige måned (the audit of 2026-12-21).
          <div className="flex flex-wrap items-center justify-end gap-2">
            <fieldset className="m-0 flex min-w-0 items-center gap-1 border-0 p-0">
              <legend className="sr-only">{month ? w.monthPicker : w.periodPicker}</legend>
              <QuietButton
                size="icon-sm"
                aria-label={month ? w.previousMonth : w.previousPeriod}
                onClick={() => setPeriod(previousPeriod(hours.period, period))}
              >
                <Icon name="back" />
              </QuietButton>
              <span
                className="min-w-[9.5em] text-center font-medium text-body tabular-nums @max-[600px]/work:min-w-[5.5em]"
                aria-live="polite"
              >
                {month ? (
                  <>
                    <span className="@max-[600px]/work:hidden">{capital(name)}</span>
                    {/* On a phone, short: the picker, the export and the look stand on the title's line. */}
                    <span className="hidden @max-[600px]/work:inline">{capital(formatMonth(lang, period.from.slice(0, 7), "short"))}</span>
                  </>
                ) : (
                  capital(name)
                )}
              </span>
              <QuietButton
                size="icon-sm"
                aria-label={month ? w.nextMonth : w.nextPeriod}
                disabled={nextPeriod(hours.period, period).from > today}
                onClick={() => setPeriod(nextPeriod(hours.period, period))}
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
                  return teamReport(w, period, name, people, projectNames, !over);
                }}
              />
            ) : null}
            {people.length > 0 ? (
              <LookPicker
                t={t}
                look={tiles ? "tiles" : compact ? "list" : "grid"}
                set={(next) => {
                  if (section.at !== null) return section.back();
                  setLook(next);
                }}
              />
            ) : null}
          </div>
        }
      />
      {records === undefined || !settled || read.state === "loading" || !ready ? (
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
      {/* More than two periods late (weeks, say) are one line, with the way to the oldest: not a wall of them. */}
      {tiles ? null : overdue.length > 2 && overdue[0] ? (
        <p className="banner warning mt-0 mb-4" role="note">
          {fill(w.lateMany, { count: overdue.length, month: spanOf(overdue[0].period), names: overdue[0].names.join(", ") })}{" "}
          <button type="button" className={LINK} onClick={() => setPeriod(overdue[0]?.period ?? period)}>
            {fill(w.lateGo, { month: spanOf(overdue[0].period) })}
          </button>
        </p>
      ) : (
        overdue.map((l) => (
          <p key={l.period.from} className="banner warning mt-0 mb-4" role="note">
            {/* One text, so the way there follows the words rather than standing in a narrow column on a phone. */}
            <span>
              {fill(w.late, { month: capital(spanOf(l.period)), names: l.names.join(", ") })}{" "}
              <button type="button" className={LINK} onClick={() => setPeriod(l.period)}>
                {fill(w.lateGo, { month: spanOf(l.period) })}
              </button>
            </span>
          </p>
        ))
      )}
      {ready ? (
        <div className="grid gap-4">
          {ready.unreadable > 0 ? (
            <p className="banner warning m-0" role="status">
              {ready.unreadable === 1 ? w.unreadableOne : fill(w.unreadable, { count: ready.unreadable })}
            </p>
          ) : null}
          {people.length === 0 ? (
            <Panel>
              <EmptyPlace icon="hours" says={`${fill(w.none, { month: name })} ${w.noneHint}`} />
            </Panel>
          ) : tiles ? (
            <TeamHoursTiles
              t={t}
              period={period}
              days={daysOfPeriod(period)}
              today={today}
              over={over}
              people={people}
              approved={approved.length}
              waiting={sheets.length - approved.length}
              gaps={gaps}
              found={found.length}
              late={
                overdue[0]
                  ? {
                      name: capital(spanOf(overdue[0].period)),
                      people: overdue[0].names,
                      count: overdue[0].names.length,
                      go: () => setPeriod(overdue[0]?.period ?? period),
                    }
                  : null
              }
              projects={projects.map((p) => p.number)}
              names={projectNames}
              hoursText={(q) => hoursText(t, lang, q)}
              approve={toApprove.length > 0 ? { count: toApprove.length, go: () => setApproving(toApprove) } : null}
              toLook={() => section.to(LOOK_ID)}
              toGrid={() => section.to(GRID_ID)}
              open={open}
            />
          ) : (
            <>
              {/* The answer first (DESIGN.md, place 7): the period's hours, approved and waiting, and the deadline; days
                  taken across the grid, their hours. */}
              <div className="hours-says mb-2 flex flex-wrap items-center gap-x-3 gap-y-2">
                <Answer live flush className="hours-says-text">
                  {hoursSays(t, lang, { name, period, due, today }, people, taken)}
                </Answer>
                {taken ? <QuietButton onClick={putBack}>{w.putBack}</QuietButton> : null}
                {/* The hours come next, above what was found in them: from here it is a press away. */}
                {!taken && found.length > 0 ? (
                  <QuietButton className="-ml-3" onClick={() => bringTo(document.getElementById(LOOK_ID), "start")}>
                    <Icon name="attention" className="text-warn" />
                    {found.length === 1 ? w.lookOne : fill(w.look, { count: found.length })}
                  </QuietButton>
                ) : null}
              </div>
              <Grid
                t={t}
                lang={lang}
                period={period}
                name={name}
                today={today}
                people={people}
                gaps={gaps}
                over={over}
                approves={approves}
                toApprove={toApprove}
                open={open}
                approve={setApproving}
                span={taken}
                setSpan={setSpan}
              />
              {found.length > 0 ? (
                <Flaws
                  t={t}
                  lang={lang}
                  name={name}
                  due={due}
                  found={found}
                  approves={approves}
                  people={people}
                  open={open}
                  approve={(p) => setApproving([p])}
                />
              ) : null}
              <KpiStrip label={month ? w.figures : w.figuresPeriod} className="mb-0">
                <Key
                  label={w.total}
                  value={hoursText(t, lang, total)}
                  note={people.length === 1 ? w.peopleOne : fill(w.people, { count: people.length })}
                />
                {over ? (
                  <Key
                    label={w.approved}
                    // No timesheets: nothing to approve, said, not "0 af 0" (the audit of 2026-12-21, people 5).
                    value={sheets.length > 0 ? fill(w.approvedOf, { done: approved.length, count: sheets.length }) : null}
                    note={sheets.length > 0 ? fill(due < today ? w.dueWas : w.dueIs, { date: dayMonth(lang, due) }) : w.noSheets}
                  />
                ) : (
                  // A period not over can't be approved yet: it is open, not "0 of 5 approved".
                  <Key
                    label={w.status}
                    value={w.open}
                    note={fill(w.openFrom, { from: dayMonth(lang, addDays(period.to, 1)), date: dayMonth(lang, due) })}
                  />
                )}
                <Key
                  label={w.projects}
                  value={String(monthByProject(people, period).length)}
                  note={
                    monthByProject(people, period)[0] ? fill(w.most, { project: monthByProject(people, period)[0]?.project ?? "" }) : null
                  }
                />
                <Key label={w.lookKey} value={String(found.length)} note={found.length === 0 ? w.nothing : w.lookNote} />
              </KpiStrip>
              <ByProject t={t} lang={lang} people={people} period={period} names={projectNames} />
            </>
          )}
          {records && mayWrite(role, "rates") ? <HourRatesPanel t={t} lang={lang} records={records} today={today} quiet={tiles} /> : null}
        </div>
      ) : null}
      {records ? (
        <ApproveDialog
          t={t}
          lang={lang}
          records={records}
          period={period}
          name={name}
          approvals={ready?.approvals ?? []}
          months={approving}
          close={() => setApproving(null)}
          done={(count, failures) => {
            setApproving(null);
            setSaid(
              [
                count > 0
                  ? isMonthPeriod(period)
                    ? count === 1
                      ? w.approvedDoneOne
                      : fill(w.approvedDone, { count })
                    : count === 1
                      ? w.approvedPeopleOne
                      : fill(w.approvedPeople, { count })
                  : null,
                ...failures,
              ]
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

/** The grid's heading, led to from a tile. */
const GRID_ID = "hours-grid";
/** The heading of what Omnie found, led to from the answer. */
const LOOK_ID = "hours-look";

/** What Omnie found in the month, each said with its person and day, and the press that fixes it or shows where. */
function Flaws({
  t,
  lang,
  name,
  due,
  found,
  approves,
  people,
  open,
  approve,
}: {
  t: DesktopUi;
  lang: Lang;
  /** The period, in words. */
  name: string;
  /** Its deadline. */
  due: string;
  found: readonly TeamFlaw[];
  approves: boolean;
  people: readonly PersonMonth[];
  open: (p: { readonly person: string; readonly name: string }, date?: string) => void;
  approve: (p: PersonMonth) => void;
}) {
  const w = t.teamHours;
  const text = (f: TeamFlaw) => {
    switch (f.kind) {
      case "not-on":
        return fill(w.flaw["not-on"], { name: f.name, project: f.project, day: shortDay(lang, f.date) });
      case "long-day":
        return fill(w.flaw["long-day"], { name: f.name, hours: hoursText(t, lang, f.quarters), day: shortDay(lang, f.date) });
      case "gap":
        return fill(w.flaw.gap, { name: f.name, day: shortDay(lang, f.date) });
      case "unapproved":
        return fill(w.flaw.unapproved, { name: f.name, month: name, date: dayMonth(lang, due) });
      case "missing":
        return fill(w.flaw.missing, { name: f.name, month: name });
    }
  };
  return (
    <Panel aria-labelledby={LOOK_ID} className="team-flaws border-[color-mix(in_srgb,var(--warn)_35%,var(--line))]">
      <PanelHead
        id={LOOK_ID}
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
              <span className="min-w-0 flex-1 text-body text-ink-2">{text(f)}</span>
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
  period,
  name,
  today,
  people,
  gaps,
  over,
  approves,
  toApprove,
  open,
  approve,
  span,
  setSpan,
}: {
  t: DesktopUi;
  lang: Lang;
  period: Period;
  /** The period, in words. */
  name: string;
  today: string;
  people: readonly PersonMonth[];
  /** The weekdays with no hours that Omnie lists to look at, as "person:date". */
  gaps: ReadonlySet<string>;
  over: boolean;
  approves: boolean;
  toApprove: readonly PersonMonth[];
  open: (p: PersonMonth) => void;
  approve: (months: readonly PersonMonth[]) => void;
  /** The days taken (place 7): their hours are the totals, the other days quiet. */
  span: (DaySpan & { readonly anchor: string }) | null;
  setSpan: (next: (DaySpan & { readonly anchor: string }) | null) => void;
}) {
  const w = t.teamHours;
  const id = GRID_ID;
  const hintId = useId();
  const days = daysOfPeriod(period);
  const worked = new Set(days.filter((d) => people.some((p) => dayHours(p, d) > 0)));
  const narrow = (d: string) => weekday(d) > 4 && !worked.has(d);
  const dayTotal = (d: string) => people.reduce((a, p) => a + dayHours(p, d), 0);
  const total = people.reduce((a, p) => a + p.total, 0);

  // ── Days taken (place 7): a drag across them, a click, or Shift and the arrows on their names ──
  // The days a keyboard can reach: a weekend nobody worked is a sliver, passed over (a span across it still counts it).
  const pickable = days.filter((d) => !narrow(d));
  const [focusDay, setFocusDay] = useState<string | null>(null);
  const focused = focusDay && pickable.includes(focusDay) ? focusDay : pickable.includes(today) ? today : (pickable[0] ?? null);
  const inSpan = (d: string) => span !== null && span.from <= d && d <= span.to;
  const sums = span ? spanHours(people, span) : null;
  const take = (anchor: string, to: string) => setSpan({ from: anchor < to ? anchor : to, to: anchor < to ? to : anchor, anchor });
  const focusOn = (d: string) => {
    setFocusDay(d);
    scroller.current?.querySelector<HTMLElement>(`thead button[data-day="${d}"]`)?.focus();
  };
  const onDayKey = (e: KeyboardEvent<HTMLButtonElement>, d: string) => {
    if (e.key === "Escape") {
      if (span) {
        e.preventDefault();
        setSpan(null);
      }
      return;
    }
    const i = pickable.indexOf(d);
    const to =
      e.key === "ArrowRight"
        ? pickable[i + 1]
        : e.key === "ArrowLeft"
          ? pickable[i - 1]
          : e.key === "Home"
            ? pickable[0]
            : e.key === "End"
              ? pickable.at(-1)
              : undefined;
    if (to === undefined) return;
    e.preventDefault();
    // Shift from the span's end grows or shrinks it; from any other day a new span starts there. A plain arrow puts every
    // day back, as Måned for måned's does.
    if (e.shiftKey) take(span && (span.from === d || span.to === d) ? span.anchor : d, to);
    else if (span) setSpan(null);
    focusOn(to);
  };
  // A drag: the day under the pointer, held to the grid's first and last days.
  const drag = useRef<{ readonly anchor: string; readonly last: string; readonly clear: boolean } | null>(null);
  const finger = useRef<Finger | null>(null);
  const dayAt = (x: number): string | null => {
    const heads = [...(scroller.current?.querySelectorAll<HTMLElement>("thead th[data-day]") ?? [])];
    let best: { day: string; far: number } | null = null;
    for (const th of heads) {
      const r = th.getBoundingClientRect();
      const far = x < r.left ? r.left - x : x > r.right ? x - r.right : 0;
      if (th.dataset.day && (!best || far < best.far)) best = { day: th.dataset.day, far };
    }
    return best?.day ?? null;
  };
  const onPointerDown = (e: PointerEvent<HTMLTableElement>) => {
    if (e.button !== 0 || !(e.target instanceof Element)) return;
    const cell = e.target.closest<HTMLElement>("thead th[data-day], tbody td[data-day]");
    const d = cell?.dataset.day;
    if (!cell || !d) return;
    // A finger across the days scrolls the grid; across their names it takes them.
    if (e.pointerType === "touch" && cell.tagName !== "TH") return;
    const alone = span !== null && span.from === d && span.to === d;
    const anchor = e.shiftKey && span ? span.anchor : d;
    drag.current = { anchor, last: d, clear: alone && !e.shiftKey };
    if (!drag.current.clear) take(anchor, d);
    if (pickable.includes(d)) setFocusDay(d);
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e: PointerEvent<HTMLTableElement>) => {
    const at = drag.current;
    if (!at) return;
    const d = dayAt(e.clientX);
    if (!d || d === at.last) return;
    drag.current = { ...at, last: d, clear: false };
    take(at.anchor, d);
  };
  const onPointerUp = () => {
    const at = drag.current;
    drag.current = null;
    // A press on the one day taken puts it back.
    if (at?.clear) setSpan(null);
    // The keyboard goes on from the day let go on, so Escape puts the days back and Shift and the arrows go on from there,
    // where a drag across the hours had left it on the page (the audit of 2026-12-21, charts 3).
    const onto = at ? [at.last, at.anchor].find((d) => pickable.includes(d)) : undefined;
    if (onto) focusOn(onto);
  };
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
        title={isMonthPeriod(period) ? w.grid.title : w.grid.titlePeriod}
        info={`${over ? w.grid.note : isMonthPeriod(period) ? w.grid.noteOpen : w.grid.noteOpenPeriod} ${w.spanHint}.`}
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
      <ScrollX outer={scroller} className="relative px-1 pt-2 pb-1">
        {/* Where the grid scrolls anyway (a phone), a day's column is wide enough for its total: at 960 px they ran together,
            "37,537,5", 2 px apart (the QC of 2026-12-20). */}
        <p id={hintId} className="sr-only">
          {w.spanHint}
        </p>
        <table
          className="team-table w-full min-w-[960px] table-fixed select-none border-separate border-spacing-[2px] text-note @max-[700px]/work:min-w-[1100px]"
          {...sideways<HTMLTableElement>(finger, {
            onPointerDown,
            onPointerMove,
            onPointerUp,
            onPointerCancel: () => {
              drag.current = null;
            },
          })}
          // A period longer than a month keeps each day's column as wide as a month's.
          style={days.length > 31 ? { minWidth: `${264 + days.length * 30}px` } : undefined}
        >
          <caption className="sr-only">{fill(w.grid.caption, { month: name })}</caption>
          <colgroup>
            {/* Narrow enough that each weekday has room for a total such as 37,5 at 1280 (the audit of 2026-12-20); names
                that don't fit are cut short with an ellipsis, as before. */}
            <col className="w-[98px] @min-[1080px]/work:w-[132px]" />
            {days.map((d) => (
              <col key={d} className={narrow(d) ? "w-[8px]" : undefined} />
            ))}
            <col className="w-[52px]" />
            <col className="w-[86px]" />
          </colgroup>
          <thead>
            <tr>
              <th
                scope="col"
                className="sticky left-0 z-[1] bg-card shadow-[-8px_0_0_var(--color-card)] px-2 pb-1 text-left align-bottom font-medium text-note text-ink-3"
              >
                {w.grid.person}
              </th>
              {days.map((d) => (
                <th
                  key={d}
                  scope="col"
                  data-day={d}
                  className={cn(
                    "touch-pan-y pb-1 text-center align-bottom font-normal text-ink-3 tabular-nums",
                    d === today && "text-ring",
                    inSpan(d) && !narrow(d) && "font-semibold text-ink shadow-[inset_0_-2px_0_var(--accent)]",
                  )}
                >
                  {narrow(d) ? (
                    <span className="sr-only">{dayMonth(lang, d)}</span>
                  ) : (
                    <button
                      type="button"
                      data-day={d}
                      tabIndex={d === focused ? 0 : -1}
                      aria-describedby={hintId}
                      className="w-full cursor-pointer rounded-[4px] border-0 bg-transparent p-0 font-[inherit] text-inherit"
                      onFocus={() => setFocusDay(d)}
                      onKeyDown={(e) => onDayKey(e, d)}
                      onClick={(e) => {
                        // A press is taken on the pointer above; Enter and Space take the day, or put the one day back.
                        if (e.detail !== 0) return;
                        if (span && span.from === d && span.to === d) setSpan(null);
                        else take(d, d);
                      }}
                    >
                      <span className="block text-note" aria-hidden="true">
                        {weekdayLetter(lang, d)}
                      </span>
                      <span aria-hidden="true">{Number(d.slice(8))}</span>
                      <span className="sr-only">{dayMonth(lang, d)}</span>
                    </button>
                  )}
                </th>
              ))}
              <th scope="col" className="pb-1 text-right align-bottom font-medium text-note text-ink-3">
                {/* The days taken, their hours below: the readout of the span. */}
                {span ? <span className="text-note text-ink">{periodSpan(lang, span)}</span> : w.grid.total}
              </th>
              <th scope="col" className="pb-1 pl-3 text-left align-bottom font-medium text-note text-ink-3">
                {w.grid.state}
              </th>
            </tr>
          </thead>
          <tbody>
            {people.map((p) => {
              const state = p.sheets.length === 0 ? "none" : p.approved ? "approved" : "draft";
              return (
                <tr key={p.person} className="group">
                  <th
                    scope="row"
                    className="sticky left-0 z-[1] bg-card shadow-[-8px_0_0_var(--color-card)] px-2 py-0 text-left font-normal"
                  >
                    <button
                      type="button"
                      className="row-link w-full cursor-pointer truncate border-0 bg-transparent p-0 py-1.5 text-left font-medium text-body text-ink decoration-[var(--line-strong)] underline-offset-[3px] hover:underline"
                      onClick={() => open(p)}
                    >
                      {p.name}
                    </button>
                  </th>
                  {days.map((d) => {
                    const q = dayHours(p, d);
                    const gap = q === 0 && gaps.has(`${p.person}:${d}`);
                    // Days taken keep their shade; the others go quiet, their hours still there to read.
                    const quiet = span !== null && !inSpan(d);
                    return (
                      <td
                        key={d}
                        data-day={d}
                        className={cn(
                          "h-8 rounded-[4px] text-center tabular-nums",
                          quiet
                            ? "text-ink-3"
                            : q > 0
                              ? HEAT[shade(q)]
                              : narrow(d) || d > today
                                ? ""
                                : "bg-[color-mix(in_srgb,var(--fill)_7%,transparent)]",
                          // A weekday Omnie asks about, outlined in Warning: at 1.1:1 on the dark card it was all but
                          // gone (the QC of 2026-12-20). Said in words in "at se på" above.
                          gap && GAP,
                          q > 48 && "font-semibold",
                        )}
                        data-gap={gap || undefined}
                        title={gap ? w.legend.gap : undefined}
                      >
                        {q > 0 ? saidHours(lang, q) : ""}
                      </td>
                    );
                  })}
                  <td className="pr-1 text-right font-semibold text-body tabular-nums">
                    {(sums ? (sums.byPerson.get(p.person) ?? 0) : p.total) > 0
                      ? saidHours(lang, sums ? (sums.byPerson.get(p.person) ?? 0) : p.total)
                      : "–"}
                  </td>
                  <td className="pl-3">
                    {state === "approved" ? (
                      <span className="inline-flex items-center gap-1 text-note text-good">
                        <Icon name="check" size={14} />
                        {w.state.approved}
                      </span>
                    ) : state === "draft" && over && approves ? (
                      <QuietButton aria-label={fill(w.approveOne, { name: p.name, month: name })} onClick={() => approve([p])}>
                        {w.approve}
                      </QuietButton>
                    ) : p.approvedDays > 0 ? (
                      // Some days approved (a week, in a month): said, as those days are locked.
                      <span className="inline-flex items-center gap-1 text-note text-ink-2">
                        <Icon name="check" size={14} className="text-good" />
                        {p.approvedDays === 1 ? w.state.partlyOne : fill(w.state.partly, { count: p.approvedDays })}
                      </span>
                    ) : (
                      <span className="text-note text-ink-3">{state === "none" ? w.state.none : over ? w.state.draft : w.state.open}</span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
          <tfoot>
            <tr>
              <th
                scope="row"
                className="sticky left-0 z-[1] bg-card shadow-[-8px_0_0_var(--color-card)] px-2 pt-1.5 text-left font-medium text-note text-ink-2"
              >
                {w.grid.dayTotal}
              </th>
              {days.map((d) => (
                <td
                  key={d}
                  className={cn(
                    "pt-1.5 text-center text-note text-ink-3 tracking-[-0.03em] tabular-nums",
                    inSpan(d) && "font-medium text-ink",
                  )}
                >
                  {dayTotal(d) > 0 ? saidHours(lang, dayTotal(d)) : ""}
                </td>
              ))}
              <td className="pt-1.5 pr-1 text-right font-semibold text-body tabular-nums">{saidHours(lang, sums ? sums.total : total)}</td>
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
    <p className="m-0 flex flex-wrap items-center gap-x-3 gap-y-1 px-5 pt-2 pb-4 text-note text-ink-3">
      <span>{w.legend.title}</span>
      {w.legend.steps.map((step, i) => (
        <span key={step} className="inline-flex items-center gap-1.5">
          <span
            className={cn("inline-block size-3 rounded-[3px] border border-border", HEAT[i + 1])}
            data-heat={i + 1}
            aria-hidden="true"
          />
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
  period,
  names,
}: {
  t: DesktopUi;
  lang: Lang;
  people: readonly PersonMonth[];
  period: Period;
  names: ReadonlyMap<string, string>;
}) {
  const w = t.teamHours;
  const id = useId();
  const rows = monthByProject(people, period);
  const top = Math.max(1, ...rows.map((r) => r.quarters));
  if (rows.length === 0) return null;
  return (
    <Panel aria-labelledby={id} className="team-projects">
      <PanelHead id={id} title={w.byProject.title} info={w.byProject.note} />
      {/* One set of columns for every row: each had its own, by how wide its words were, so a longer bar could be fewer hours
          (the audit of 2026-12-22). */}
      <ul className="m-0 grid list-none grid-cols-[minmax(0,14rem)_minmax(0,1fr)_auto] gap-x-3 gap-y-2.5 px-5 pt-2 pb-5 @max-[520px]/work:grid-cols-[minmax(0,1fr)_auto]">
        {rows.map((r) => (
          <li
            key={r.project}
            // On a phone the bar has a row of its own under the name and the hours (the audit of 2026-12-20 found no room
            // left for it at 390 px).
            className="col-span-full grid grid-cols-subgrid items-center text-body @max-[520px]/work:gap-y-1.5"
          >
            <span className="min-w-0 truncate @max-[520px]/work:col-start-1 @max-[520px]/work:row-start-1">
              <span className="mr-1.5 text-ink-3 tabular-nums">{r.project}</span>
              {names.get(r.project) ?? ""}
            </span>
            <span
              data-bar
              className="h-2.5 min-w-0 rounded-r-[4px] bg-bar-fill @max-[520px]/work:col-span-2 @max-[520px]/work:row-start-2"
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

/** Approving a period: whose, and the note the approval keeps (said for them, changed where something else is meant). A
 * calendar month approves each person's timesheet; any other period makes an approval of their days in it. */
function ApproveDialog({
  t,
  lang,
  records,
  period,
  name,
  approvals,
  months,
  close,
  done,
}: {
  t: DesktopUi;
  lang: Lang;
  records: Records;
  period: Period;
  /** The period, in words. */
  name: string;
  /** Everyone's approvals so far: a new one starts after any of the person's in the period. */
  approvals: readonly KeptApproval[];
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
      let got: Awaited<ReturnType<Records["approve"]>> | null = null;
      if (isMonthPeriod(period)) {
        if (p.kept) got = await records.approve("timesheet", p.kept.head.id, p.kept.head.version, note.trim());
      } else {
        const body = approvalOf(p, period, approvals, note.trim());
        if (body)
          got = await records.create("hours-approval", {
            title: fill(w.approvalTitle, { name: p.name, period: name }),
            project: null,
            body,
            note: note.trim(),
          });
      }
      if (got === null) continue;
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
            <AlertDialogTitle className="text-lead text-ink">
              {months?.length === 1
                ? fill(w.approveTitleOne, { name: months[0]?.name ?? "", month: name })
                : fill(w.approveTitle, { count: months?.length ?? 0, month: name })}
            </AlertDialogTitle>
            <AlertDialogDescription className="text-body text-ink-2">{w.approveBody}</AlertDialogDescription>
          </AlertDialogHeader>
          {months && months.length > 1 ? (
            <ul className="m-0 grid max-h-[180px] list-none gap-1 overflow-y-auto p-0 text-body">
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
            <p className="m-0 text-body text-bad" role="alert">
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
