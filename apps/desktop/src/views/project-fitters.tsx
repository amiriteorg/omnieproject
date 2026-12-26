import { type CrewMember, type ProjectCrew, parseDecimal, readCrew } from "@omnie/finance";
import { type DesktopUi, fill, formatPercent, type Lang, LOCALES, shortDates } from "@omnie/localization";
import { type FormEvent, type ReactNode, useCallback, useEffect, useId, useState } from "react";
import { FIELD, FIELD_LABEL, LINK, SELECT } from "../components/page.tsx";
import { Panel, PanelHead, QuietButton, Reading } from "../components/panel.tsx";
import { Button } from "../components/ui/button.tsx";
import { Track } from "../components.tsx";
import { Icon } from "../icons.tsx";
import type { ProjectRow } from "../lib/ipc.ts";
import { copenhagenDay, hoursOf, quarters } from "../lib/my-hours.ts";
import {
  addable,
  budgetHours,
  ending,
  labourBudget,
  listed,
  newCrew,
  shareOf,
  standing,
  without,
  withPerson,
} from "../lib/project-fitters.ts";
import { type Fitter, type HoursCost, mayWrite, type RecordHead, type Records, type RecordsFailure, recordsHere } from "../lib/records.ts";
import { cn } from "../lib/utils.ts";
import { failureText, money } from "./calculation-editor.tsx";

// Montører on a project's page (module 7): who is on the project and from when, their hours registered in Omnie, and
// what the hours cost at each person's rate beside the Budgetark's labour budget and budgeted hours. Who runs the project
// puts a fitter on from a day, ends them today, or takes off one put on by mistake: each a save of the crew at once, with
// Fortryd to take it back. The cost comes worked out from the portal (`/api/hours-cost`): a project manager sees it and
// never the rates. Not Bemanding's plan of weeks (crew.tsx), which the computer keeps; this is who registers hours here.

type Read =
  | { readonly state: "loading" }
  | { readonly state: "failed"; readonly failure: RecordsFailure }
  | {
      readonly state: "ready";
      readonly head: RecordHead | null;
      readonly crew: ProjectCrew | null;
      readonly cost: HoursCost | null;
      readonly fitters: readonly Fitter[];
    };

const at = (date: string) => new Date(`${date}T00:00:00Z`);
const dayMonth = (lang: Lang, date: string) => shortDates(lang, { day: "numeric", month: "short", timeZone: "UTC" }).format(at(date));
const monthName = (lang: Lang, month: string) =>
  new Intl.DateTimeFormat(LOCALES[lang], { month: "long", timeZone: "UTC" }).format(at(`${month}-01`));
/** A sentence ending on an abbreviated date ("15. dec."): its full stop is the abbreviation's, not a second one. */
const sentence = (text: string) => text.replace(/\.\.$/, ".");
const hoursText = (t: DesktopUi, lang: Lang, hours: string) =>
  fill(t.hours.unit, { hours: lang === "da" ? hoursOf(quarters(hours)).replace(".", ",") : hoursOf(quarters(hours)) });

async function readAll(records: Records, project: string, writes: boolean): Promise<Read> {
  const [list, cost, fitters] = await Promise.all([
    records.list("crew", project),
    records.hoursCost(project),
    writes ? records.fitters() : Promise.resolve({ ok: true as const, value: [] as readonly Fitter[] }),
  ]);
  if (!list.ok) return { state: "failed", failure: list.failure };
  const head = list.value.records.find((h) => h.project === project) ?? null;
  let crew: ProjectCrew | null = null;
  if (head) {
    const got = await records.get("crew", head.id);
    if (!got.ok) return { state: "failed", failure: got.failure };
    const read = readCrew(got.value.body);
    crew = read.ok ? read.crew : null;
  }
  // The cost is a help, not the crew: one that can't be had (an older portal, a role without it) leaves it out.
  return { state: "ready", head, crew, cost: cost.ok ? cost.value : null, fitters: fitters.ok ? fitters.value : [] };
}

export function ProjectFittersPanel({
  t,
  lang,
  row,
  orgId,
  waiting,
  role,
  toHours,
  quiet = false,
}: {
  t: DesktopUi;
  lang: Lang;
  row: ProjectRow;
  orgId: string | null;
  waiting: boolean;
  role: string | null;
  /** Opens Timer, where everyone's month is. */
  toHours?: (() => void) | undefined;
  /** On the project's Hold tab: the people, one line of their hours, and the form behind its button. */
  quiet?: boolean;
}) {
  const f = t.fitters;
  const writes = mayWrite(role, "crew");
  const [records, setRecords] = useState<Records | null | undefined>(undefined);
  const [read, setRead] = useState<Read>({ state: "loading" });
  // The crew before the last change, for Fortryd; and what the last change said.
  const [before, setBefore] = useState<ProjectCrew | null>(null);
  const [said, setSaid] = useState<{ readonly text: string; readonly bad?: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [adding, setAdding] = useState(false);
  const today = copenhagenDay(new Date());

  useEffect(() => {
    if (waiting) return;
    let alive = true;
    void recordsHere(orgId).then((r) => {
      if (alive) setRecords(r);
    });
    return () => {
      alive = false;
    };
  }, [orgId, waiting]);
  const reread = useCallback(async () => {
    if (!records) return;
    setRead(await readAll(records, row.number, writes));
  }, [records, row.number, writes]);
  useEffect(() => {
    void reread();
  }, [reread]);

  if (records === null || records === undefined) return null;
  const ready = read.state === "ready" ? read : null;

  /** Saves `next` as the crew, saying `text` once it is saved; Fortryd then takes it back to what it was. */
  const save = async (next: ProjectCrew, text: string, undoing = false) => {
    if (!ready || busy) return;
    setBusy(true);
    const draft = {
      title: fill(f.recordTitle, { project: row.number, name: row.name }),
      project: row.number,
      body: next,
      note: null,
    };
    const got = ready.head ? await records.save("crew", ready.head.id, ready.head.version, draft) : await records.create("crew", draft);
    setBusy(false);
    if (!got.ok) {
      setSaid({ text: got.failure.code === "conflict" ? f.conflict : failureText(t, got.failure, "crew"), bad: true });
      if (got.failure.code === "conflict") void reread();
      return;
    }
    setBefore(undoing ? null : (ready.crew ?? newCrew(row.name)));
    setRead({ ...ready, head: got.value.record, crew: next });
    setSaid({ text });
  };

  const crew = ready?.crew ?? null;
  const people = crew ? listed(crew, today) : [];
  const cost = ready?.cost ?? null;
  // A person's hours on the project; unknown (null) where the cost couldn't be read, which is never taken for none.
  const hoursOfPerson = (user: string) => (cost ? (cost.people.find((p) => p.user === user)?.hours ?? "0") : null);
  const thisMonth = cost?.months.find((m) => m.month === today.slice(0, 7));
  const labour = labourBudget(row.plan?.finances);
  const budgeted = budgetHours(row.plan?.hours);
  const costShare = cost?.currency ? shareOf(cost.cost, labour) : null;
  const hoursShare = cost ? shareOf(cost.hours, budgeted) : null;

  return (
    <Panel className="project-fitters mt-4" aria-labelledby="fitters-title">
      <PanelHead
        id="fitters-title"
        title={f.title}
        info={f.intro}
        says={people.length > 0 ? people.map((p) => p.name).join(", ") : undefined}
        actions={
          <>
            {quiet && writes && ready && ready.fitters.length > 0 ? (
              <QuietButton className="fitter-adding" aria-expanded={adding} onClick={() => setAdding((v) => !v)}>
                <Icon name="plus" />
                {f.add}
              </QuietButton>
            ) : null}
            {toHours ? (
              <QuietButton onClick={toHours}>
                <Icon name="hours" />
                {f.toHours}
              </QuietButton>
            ) : null}
          </>
        }
      />
      {read.state === "loading" ? (
        <Reading className="px-5 pt-3 pb-4">{f.reading}</Reading>
      ) : read.state === "failed" ? (
        <p className="banner critical m-0 mx-5 mt-3 mb-4" role="alert">
          {failureText(t, read.failure, "crew")}{" "}
          <button type="button" className={LINK} onClick={() => void reread()}>
            {t.app.tryAgain}
          </button>
        </p>
      ) : (
        <>
          {/* The sheet's budget isn't held against them here: only what is written in Omnie is known, and 16 % of a budget
              e-conomic says is spent reads as a job hardly begun. */}
          {quiet && cost && Number(cost.hours) > 0 ? (
            <p className="fitters-sum m-0 px-5 pt-3 text-body text-ink-2 tabular-nums">
              <span className="font-semibold text-ink">{hoursText(t, lang, cost.hours)}</span>
              {thisMonth
                ? ` · ${fill(f.hoursMonth, { hours: hoursText(t, lang, thisMonth.hours), month: monthName(lang, thisMonth.month) })}`
                : null}
              {cost.currency ? <> · {money(lang, parseDecimal(cost.cost))}</> : null}
            </p>
          ) : null}
          {!quiet && cost && Number(cost.hours) > 0 ? (
            <dl className="m-0 mt-3.5 grid grid-cols-4 gap-x-6 gap-y-4 px-5 @max-[760px]/work:grid-cols-2">
              <Figure
                label={f.hours}
                value={hoursText(t, lang, cost.hours)}
                note={
                  thisMonth
                    ? fill(f.hoursMonth, { hours: hoursText(t, lang, thisMonth.hours), month: monthName(lang, thisMonth.month) })
                    : null
                }
              />
              <Figure
                label={f.cost}
                value={cost.currency ? money(lang, parseDecimal(cost.cost)) : null}
                note={
                  !cost.currency
                    ? f.costNone
                    : Number(cost.unpriced) > 0
                      ? fill(f.costNote, { hours: hoursText(t, lang, cost.unpriced) })
                      : null
                }
              />
              {labour !== null ? (
                <Figure
                  label={f.labour}
                  value={money(lang, parseDecimal(labour))}
                  note={costShare ? fill(f.labourNote, { percent: formatPercent(lang, costShare.toFixed(1), 0) }) : f.labourSource}
                  meter={costShare ? Number(costShare.toFixed(1)) : null}
                  drawKey={`fitters|${row.number}|cost`}
                />
              ) : null}
              {budgeted !== null ? (
                <Figure
                  label={f.budgetHours}
                  value={hoursText(t, lang, budgeted)}
                  note={hoursShare ? fill(f.budgetHoursNote, { percent: formatPercent(lang, hoursShare.toFixed(1), 0) }) : f.labourSource}
                  meter={hoursShare ? Number(hoursShare.toFixed(1)) : null}
                  drawKey={`fitters|${row.number}|hours`}
                />
              ) : null}
            </dl>
          ) : null}
          {people.length === 0 ? (
            <p className="m-0 px-5 pt-3.5 pb-1 text-body text-ink-3">{writes ? f.noneWrite : f.none}</p>
          ) : (
            <ul className="m-0 mt-3 grid list-none gap-0 p-0" aria-label={f.title}>
              {people.map((p) => (
                <Person
                  key={p.user}
                  t={t}
                  lang={lang}
                  person={p}
                  today={today}
                  hours={hoursOfPerson(p.user)}
                  writes={writes}
                  busy={busy}
                  end={() =>
                    crew && void save(ending(crew, p.user, today), sentence(fill(f.ended, { name: p.name, date: dayMonth(lang, today) })))
                  }
                  remove={() => crew && void save(without(crew, p.user), fill(f.removed, { name: p.name }))}
                />
              ))}
            </ul>
          )}
          {writes && ready && (!quiet || adding || ready.fitters.length === 0) ? (
            <AddFitter
              t={t}
              today={today}
              fitters={addable(ready.fitters, crew, today)}
              none={ready.fitters.length === 0}
              busy={busy}
              add={(person, from) =>
                void save(
                  withPerson(crew ?? newCrew(row.name), person, from),
                  sentence(fill(f.added, { name: person.name, date: dayMonth(lang, from) })),
                )
              }
            />
          ) : null}
          {said ? (
            <p
              className={cn("m-0 flex flex-wrap items-center gap-x-3 px-5 pb-4 text-body", said.bad ? "text-bad" : "text-ink-2")}
              role={said.bad ? "alert" : "status"}
            >
              {said.text}
              {before && !said.bad ? (
                <button
                  type="button"
                  className={LINK}
                  disabled={busy}
                  onClick={() => {
                    const back = before;
                    setBefore(null);
                    void save(back, f.undone, true);
                  }}
                >
                  {f.undo}
                </button>
              ) : null}
            </p>
          ) : (
            <div className="pb-2" />
          )}
        </>
      )}
    </Panel>
  );
}

/** One of the panel's figures, with the app's bar where it is a share of a budget (the used share, and past the whole the
 * overrun in red). */
function Figure({
  label,
  value,
  note,
  meter = null,
  drawKey,
}: {
  label: string;
  value: ReactNode | null;
  note: string | null;
  /** The share of the budget used, in percent. */
  meter?: number | null;
  drawKey?: string;
}) {
  const drawn =
    meter === null || meter <= 0 ? null : meter > 100 ? { fill: 100 / meter, overrun: 1 - 100 / meter } : { fill: meter / 100, overrun: 0 };
  return (
    <div className="min-w-0">
      <dt className="text-body text-ink-3">{label}</dt>
      <dd className="m-0 mt-1 whitespace-nowrap font-semibold text-lead tabular-nums tracking-[-0.01em]">
        {value ?? <span className="text-ink-3">–</span>}
      </dd>
      {meter !== null ? (
        <dd className="m-0 mt-2">
          <Track drawn={drawn} drawKey={drawKey} />
        </dd>
      ) : null}
      {note ? <dd className="m-0 mt-1.5 text-note text-ink-3">{note}</dd> : null}
    </div>
  );
}

/** A person on the crew: their days on the project and their hours on it, and for who runs it, the way to end or undo it. */
function Person({
  t,
  lang,
  person,
  today,
  hours,
  writes,
  busy,
  end,
  remove,
}: {
  t: DesktopUi;
  lang: Lang;
  person: CrewMember;
  today: string;
  /** Their hours on the project; null where they couldn't be read. */
  hours: string | null;
  writes: boolean;
  busy: boolean;
  end: () => void;
  remove: () => void;
}) {
  const f = t.fitters;
  const where = standing(person, today);
  const span =
    where === "ahead"
      ? fill(f.ahead, { date: dayMonth(lang, person.from) })
      : where === "left"
        ? fill(f.span, { from: dayMonth(lang, person.from), to: dayMonth(lang, person.to ?? today) })
        : person.to === null
          ? fill(f.from, { date: dayMonth(lang, person.from) })
          : fill(f.span, { from: dayMonth(lang, person.from), to: dayMonth(lang, person.to) });
  const none = hours !== null && Number(hours) === 0;
  // Taken off only with no hours on the project (known to be none); ended today only if not already ending by today.
  const ends = person.to === null || person.to > today;
  return (
    <li
      className={cn("flex flex-wrap items-center gap-x-4 gap-y-1.5 border-border border-t px-5 py-2.5", where === "left" && "text-ink-3")}
    >
      <span className="grid min-w-0 flex-1 gap-0.5">
        <span className={cn("font-medium text-body", where === "left" ? "text-ink-2" : "text-ink")}>{person.name}</span>
        <span className="text-note text-ink-3 tabular-nums">{span}</span>
      </span>
      {hours === null ? null : (
        <span className="text-body tabular-nums">{none ? <span className="text-ink-3">{f.noHours}</span> : hoursText(t, lang, hours)}</span>
      )}
      {writes && where !== "left" ? (
        none ? (
          <QuietButton aria-label={fill(f.removeLabel, { name: person.name })} disabled={busy} onClick={remove}>
            <Icon name="remove" />
            {f.remove}
          </QuietButton>
        ) : ends ? (
          <QuietButton aria-label={fill(f.endLabel, { name: person.name })} disabled={busy} onClick={end}>
            {f.end}
          </QuietButton>
        ) : null
      ) : null}
    </li>
  );
}

/** Putting a fitter on the project: whom, from which day (today, unless said), in one press. */
function AddFitter({
  t,
  today,
  fitters,
  none,
  busy,
  add,
}: {
  t: DesktopUi;
  today: string;
  fitters: readonly Fitter[];
  none: boolean;
  busy: boolean;
  add: (person: Fitter, from: string) => void;
}) {
  const f = t.fitters;
  const [who, setWho] = useState("");
  const [from, setFrom] = useState(today);
  const whoId = useId();
  const fromId = useId();
  if (none) return <p className="m-0 border-border border-t px-5 pt-3 pb-1 text-body text-ink-3">{f.noFitters}</p>;
  if (fitters.length === 0) return null;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const person = fitters.find((x) => x.user === who) ?? (fitters.length === 1 ? fitters[0] : undefined);
    if (!person || !from) return;
    add(person, from);
    setWho("");
  };
  return (
    <form onSubmit={submit} className="add-fitter flex flex-wrap items-end gap-3 border-border border-t px-5 pt-3 pb-3">
      <label className="grid min-w-[12rem] flex-1 gap-1" htmlFor={whoId}>
        <span className={FIELD_LABEL}>{f.addLabel}</span>
        <select id={whoId} className={SELECT} value={who} onChange={(e) => setWho(e.target.value)} required={fitters.length > 1}>
          {fitters.length > 1 ? <option value="">{f.addPick}</option> : null}
          {fitters.map((x) => (
            <option key={x.user} value={x.user}>
              {x.name}
            </option>
          ))}
        </select>
      </label>
      <label className="grid w-[11rem] gap-1" htmlFor={fromId}>
        <span className={FIELD_LABEL}>{f.addFrom}</span>
        <input id={fromId} type="date" className={FIELD} value={from} required onChange={(e) => setFrom(e.target.value)} />
      </label>
      <Button type="submit" disabled={busy}>
        <Icon name="plus" />
        {f.add}
      </Button>
    </form>
  );
}
