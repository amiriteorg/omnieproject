import { type DesktopUi, fill, formatDate, formatDateTime, formatMonth, type Lang, LOCALES } from "@omnie/localization";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { EmptyPlace } from "../components/empty-place.tsx";
import { FIELD, PAGE_BODY, PageHead, SELECT_PILL } from "../components/page.tsx";
import { Panel, QuietButton } from "../components/panel.tsx";
import { Segment, Segmented } from "../components/segmented.tsx";
import { ExportButton } from "../components.tsx";
import { Icon, type IconName } from "../icons.tsx";
import { daysOf, historyReport, kindName, type Line, peopleOf } from "../lib/history-log.ts";
import { copenhagenDay } from "../lib/my-hours.ts";
import { AUDIT_AT_ONCE, type AuditEvent, type Records, type RecordsFailure, recordsHere } from "../lib/records.ts";
import { useRecordsNews } from "../lib/records-news.ts";
import { cn } from "../lib/utils.ts";
import { failureText } from "./record-words.tsx";

// Historik: who did what to the organization's records and when, the newest first, for its administrator, management, finance and
// auditors. The portal's own trail, which nobody can change (ADR-0010); a line leads to the record.

const ICONS: Readonly<Record<string, IconName>> = {
  calculation: "calculation",
  quote: "quote",
  budget: "budget",
  "budget-edits": "budget",
  "budget-source": "budget",
  "cost-types": "budget",
  "change-order": "signature",
  "payment-plan": "paymentPlan",
  stade: "stade",
  crew: "crew",
  responsible: "crew",
  timesheet: "hours",
  "hours-approval": "hours",
  rates: "hours",
  subcontract: "subcontract",
  "subcontract-invoice": "subcontract",
  orders: "subcontract",
  phases: "timeline",
  "month-close": "closed",
  settings: "workflow",
};

type Read =
  | { readonly state: "reading" }
  | { readonly state: "failed"; readonly failure: RecordsFailure }
  /** `more`: there are older ones. */
  | { readonly state: "ready"; readonly events: readonly AuditEvent[]; readonly more: boolean };

export function HistoryView({
  t,
  lang,
  orgId,
  waiting,
  wayTo,
}: {
  t: DesktopUi;
  lang: Lang;
  orgId: string | null;
  /** The portal hasn't said who is signed in yet. */
  waiting: boolean;
  /** Where a line leads, or null. */
  wayTo: (event: AuditEvent) => (() => void) | null;
}) {
  const u = t.history;
  const [read, setRead] = useState<Read>({ state: "reading" });
  const [older, setOlder] = useState(false);
  const [approvals, setApprovals] = useState(false);
  const [person, setPerson] = useState<string | null>(null);
  const [text, setText] = useState("");
  const records = useRef<Records | null>(null);
  const round = useRef(0);
  const load = useCallback(async () => {
    const mine = ++round.current;
    records.current = await recordsHere(orgId);
    const got = await records.current?.audit();
    if (mine !== round.current) return;
    if (!got) setRead({ state: "failed", failure: { code: "unavailable" } });
    else if (got.ok) setRead({ state: "ready", events: got.value, more: got.value.length === AUDIT_AT_ONCE });
    else setRead((was) => (was.state === "ready" ? was : { state: "failed", failure: got.failure }));
  }, [orgId]);
  useEffect(() => {
    if (!waiting) void load();
    return () => {
      round.current++;
    };
  }, [load, waiting]);
  useRecordsNews(() => void load());
  const events = read.state === "ready" ? read.events : [];
  const further = async () => {
    const last = events.at(-1);
    if (!last || older) return;
    const mine = round.current;
    setOlder(true);
    const got = await records.current?.audit(last.seq);
    setOlder(false);
    if (mine !== round.current || !got) return;
    if (got.ok) setRead({ state: "ready", events: [...events, ...got.value], more: got.value.length === AUDIT_AT_ONCE });
    else setRead({ state: "failed", failure: got.failure });
  };
  const days = useMemo(() => daysOf(u, events, { approvals, person, text }), [u, events, approvals, person, text]);
  const people = useMemo(() => peopleOf(events), [events]);
  const today = copenhagenDay(new Date());
  const dayName = (day: string) => {
    const at = new Date(`${day}T12:00:00Z`);
    const said = new Intl.DateTimeFormat(LOCALES[lang], { weekday: "long", timeZone: "UTC" }).format(at);
    return day === today ? t.app.today : `${said.charAt(0).toLocaleUpperCase(lang)}${said.slice(1)} ${formatDate(lang, day)}`;
  };
  const clock = new Intl.DateTimeFormat(LOCALES[lang], { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Copenhagen" });

  return (
    <section className="view history">
      <div className={PAGE_BODY}>
        <PageHead
          title={t.app.history}
          actions={
            events.length > 0 ? (
              <ExportButton
                below
                t={t}
                lang={lang}
                words={() => [u.export.file]}
                report={() => historyReport(u, t.app.history, events, (at) => formatDateTime(lang, at))}
              />
            ) : null
          }
        />
        {read.state === "reading" ? (
          <p className="reading m-0 py-14 text-center text-ink-3" role="status">
            {u.reading}
          </p>
        ) : read.state === "failed" ? (
          <p className="banner critical" role="alert">
            {failureText(t, read.failure)}
          </p>
        ) : events.length === 0 ? (
          <Panel>
            <EmptyPlace icon="history" says={u.none} />
          </Panel>
        ) : (
          <>
            <div className="mb-4 flex flex-wrap items-center gap-2">
              <Segmented label={u.show}>
                <Segment pressed={!approvals} onClick={() => setApprovals(false)}>
                  {u.everything}
                </Segment>
                <Segment pressed={approvals} onClick={() => setApprovals(true)}>
                  {u.approvals}
                </Segment>
              </Segmented>
              <select
                className={SELECT_PILL}
                aria-label={u.person}
                value={person ?? ""}
                onChange={(e) => setPerson(e.target.value === "" ? null : e.target.value)}
              >
                <option value="">{u.everyone}</option>
                {people.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
              <input
                type="search"
                className={cn(FIELD, "h-8 w-[220px] flex-none rounded-full pl-4 max-[600px]:w-full pointer-coarse:h-11")}
                aria-label={u.search}
                placeholder={u.search}
                value={text}
                onChange={(e) => setText(e.target.value)}
              />
            </div>
            {days.length === 0 ? (
              <Panel>
                <p className="m-0 px-6 py-14 text-center text-ink-3" role="status">
                  {u.noMatch}
                </p>
              </Panel>
            ) : (
              <Panel className="p-0">
                {days.map((d) => (
                  <section key={d.day} aria-labelledby={`history-${d.day}`} className="border-line [&+&]:border-t">
                    <h2 id={`history-${d.day}`} className="m-0 px-5 pt-4 pb-1 font-semibold text-body text-ink max-[600px]:px-4">
                      {dayName(d.day)}
                    </h2>
                    <ul className="m-0 list-none p-0 pb-2">
                      {d.lines.map((line) => (
                        <HistoryLine
                          key={line.event.seq}
                          t={t}
                          lang={lang}
                          line={line}
                          time={clock.format(new Date(line.event.at))}
                          open={wayTo(line.event)}
                        />
                      ))}
                    </ul>
                  </section>
                ))}
              </Panel>
            )}
            {read.more ? (
              <div className="mt-4 grid justify-items-center">
                <QuietButton size="default" disabled={older} onClick={() => void further()}>
                  {u.older}
                </QuietButton>
              </div>
            ) : null}
          </>
        )}
      </div>
    </section>
  );
}

/** What the record is called; a timesheet's month by its name, which is kept as "2026-12". */
const titleOf = (lang: Lang, event: AuditEvent): string | null =>
  event.title !== null && (event.kind === "timesheet" || event.kind === "hours-approval")
    ? event.title.replace(/\b\d{4}-(?:0[1-9]|1[0-2])$/, (month) => formatMonth(lang, month))
    : event.title;

/** One line: what sort of record, what it is called, who did what, and when. An approval is green, by its icon and its word. */
function HistoryLine({ t, lang, line, time, open }: { t: DesktopUi; lang: Lang; line: Line; time: string; open: (() => void) | null }) {
  const u = t.history;
  const { event, count } = line;
  const approved = event.action === "approve";
  const kind = kindName(u, event.kind);
  const inside = (
    <>
      <span
        aria-hidden="true"
        className={cn(
          "grid size-8 flex-none place-items-center rounded-full bg-surface-2 text-ink-2",
          approved && "bg-gain/12 text-gain dark:bg-gain/20",
        )}
      >
        <Icon name={approved ? "check" : (ICONS[event.kind] ?? "projects")} size={16} />
      </span>
      {/* Wide, one line in columns, what, done and by whom; narrow, two. */}
      <span className="grid min-w-0 flex-1 items-center gap-x-6 gap-y-px @min-[800px]/work:grid-cols-[minmax(0,1fr)_minmax(0,17rem)_minmax(0,11rem)]">
        <span className="line-clamp-2 min-w-0 font-medium text-ink">
          {titleOf(lang, event) ?? <span className="text-ink-3">{u.hidden}</span>}
        </span>
        <span className="min-w-0 text-note text-ink-3 @min-[800px]/work:contents">
          <span className="@min-[800px]/work:truncate @min-[800px]/work:text-body">
            {kind} · <span className={cn(approved && "font-medium text-gain")}>{u.did[event.action]}</span>
            {count > 1 ? ` · ${fill(u.times, { count })}` : ""}
          </span>
          <span className="@min-[800px]/work:hidden"> · </span>
          <span className="text-ink-2 @min-[800px]/work:truncate @min-[800px]/work:text-body">{event.actorName}</span>
          {event.note ? <span className="col-span-full block [overflow-wrap:anywhere]">“{event.note}”</span> : null}
        </span>
      </span>
      <time className="flex-none text-note text-ink-3 tabular-nums" dateTime={event.at}>
        {time}
      </time>
    </>
  );
  const look = "flex w-full items-center gap-3 px-5 py-2 text-left text-body max-[600px]:px-4";
  return (
    <li className="history-line">
      {open && event.title !== null ? (
        <button type="button" className={cn(look, "cursor-pointer border-0 bg-transparent hover:bg-hover")} onClick={open}>
          {inside}
        </button>
      ) : (
        <div className={look}>{inside}</div>
      )}
    </li>
  );
}
