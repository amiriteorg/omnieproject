import {
  addDays,
  DUE_DAYS_MAX,
  dueBy,
  type HoursPeriod,
  isCalendarMonths,
  type OrganizationSettings,
  type PaidFrom,
  PERIOD_EVERY,
  type PeriodUnit,
  periodsFrom,
} from "@omnie/finance";
import { type DesktopUi, fill, type Lang } from "@omnie/localization";
import { type KeyboardEvent as ReactKey, useCallback, useEffect, useId, useRef, useState } from "react";
import { FIELD, FIELD_LABEL, LINK, SELECT } from "../components/page.tsx";
import { Reading } from "../components/panel.tsx";
import { Segment, Segmented } from "../components/segmented.tsx";
import { Row } from "../components/setting-row.tsx";
import { periodSpan, readOrgSettings, type SettingsRead, saveOrgSettings } from "../lib/org-settings.ts";
import { localToday } from "../lib/phases.ts";
import { MAC } from "../lib/platform.ts";
import { mayWrite, type Records } from "../lib/records.ts";
import { cn } from "../lib/utils.ts";
import { failureText } from "./calculation-editor.tsx";

// Indstillinger › Arbejdsgang (docs/plans/org-settings.md): how the organization works, for everyone in it, kept by its
// administrator and management; the office sees it as it is.
//
// - How often hours are approved (the owner, 2026-12-21: "weekly, bi weekly or monthly but every[thing] should be
//   modular/take custom values"): a week, two or a month in a press, or any count of days, weeks or months from any
//   day; the next periods shown as they will fall; and how many days after a period it is due.
// - "Betalt": whose word counts where e-conomic and a mark made in Omnie disagree ("both but default e-conomic").
//
// A choice is kept as it is pressed (a field's as it is left), with Fortryd (⌘Z), never a form to save.

type Said = { readonly text: string; readonly bad?: boolean; readonly undo?: OrganizationSettings };

type Preset = "week" | "twoWeeks" | "month";
const PRESETS: readonly Preset[] = ["week", "twoWeeks", "month"];

/** While it is read: about as tall as what comes, so the sections under it stay where they are. */
export const WORKFLOW_PLACE = "min-h-[251px] items-start";

/** Which of the common choices a period is, or null where it is the organization's own. */
function presetOf(p: HoursPeriod): Preset | null {
  if (p.unit === "week" && p.every <= 2) return p.every === 1 ? "week" : "twoWeeks";
  return isCalendarMonths(p) ? "month" : null;
}

/** The Monday on or before `day`. */
const mondayOf = (day: string): string => addDays(day, -((new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7));

/** A common choice as a period, from `today`: a week's from this week's Monday, a month's from the 1st. */
function presetPeriod(preset: Preset, today: string): HoursPeriod {
  if (preset === "month") return { unit: "month", every: 1, from: `${today.slice(0, 7)}-01` };
  return { unit: "week", every: preset === "week" ? 1 : 2, from: mondayOf(today) };
}

/** A period as the settings keep it: `every` within its unit's range, a week from a Monday, a month from the 1st to the
 * 28th. */
function kept(unit: PeriodUnit, every: number, from: string): HoursPeriod {
  const n = Math.min(Math.max(1, every), PERIOD_EVERY[unit]);
  if (unit === "week") return { unit, every: n, from: mondayOf(from) };
  if (unit === "month" && Number(from.slice(8)) > 28) return { unit, every: n, from: `${from.slice(0, 8)}28` };
  return { unit, every: n, from };
}

/** How often, in words: "hver uge", "hver 10. dag", "every 2 weeks", "every month from day 16". */
export function howOften(t: DesktopUi, p: HoursPeriod): string {
  const h = t.workflow.how;
  const base = p.every === 1 ? h[p.unit] : fill(h[`${p.unit}s`], { n: p.every });
  const day = Number(p.from.slice(8));
  return p.unit === "month" && day !== 1 ? fill(h.fromDay, { how: base, day }) : base;
}

/** A whole number from a field, or null. */
const whole = (text: string): number | null => (/^\d{1,3}$/.test(text.trim()) ? Number(text.trim()) : null);

export function Workflow({ t, lang, records, role }: { t: DesktopUi; lang: Lang; records: Records; role: string | null }) {
  const w = t.workflow;
  const [read, setRead] = useState<SettingsRead>({ state: "loading" });
  const [said, setSaid] = useState<Said | null>(null);
  const [busy, setBusy] = useState(false);
  const may = mayWrite(role, "settings");

  const reread = useCallback(async () => setRead(await readOrgSettings(records)), [records]);
  useEffect(() => {
    let alive = true;
    void readOrgSettings(records).then((got) => {
      if (alive) setRead(got);
    });
    return () => {
      alive = false;
    };
  }, [records]);

  /** Keeps `next`, saying `text`; `undo`, what it was, offered back with Fortryd. */
  const save = async (next: OrganizationSettings, text: string, undo?: OrganizationSettings) => {
    if (read.state !== "ready" || busy) return;
    setBusy(true);
    const got = await saveOrgSettings(records, read.head, next, w.recordTitle);
    setBusy(false);
    if (!got.ok) {
      const conflict = got.failure.code === "conflict";
      setSaid({ text: conflict ? w.conflict : failureText(t, got.failure, "settings"), bad: true });
      if (conflict) void reread();
      return;
    }
    setRead({ state: "ready", head: got.value.record, settings: next });
    setSaid(undo ? { text, undo } : { text });
  };
  const undo = () => {
    if (said?.undo) void save(said.undo, w.undone);
  };

  // ⌘Z (Ctrl+Z elsewhere) takes the last choice back, outside a field, while Fortryd is offered.
  const keys = useRef(undo);
  keys.current = undo;
  useEffect(() => {
    const press = (e: KeyboardEvent) => {
      const command = MAC ? e.metaKey : e.ctrlKey;
      const field = e.target instanceof HTMLElement && e.target.closest("input, textarea, select, [contenteditable], [role=menu]");
      if (command && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "z" && !field) {
        e.preventDefault();
        keys.current();
      }
    };
    window.addEventListener("keydown", press);
    return () => window.removeEventListener("keydown", press);
  }, []);

  if (read.state === "loading") return <Reading className={WORKFLOW_PLACE}>{w.reading}</Reading>;
  if (read.state === "failed") {
    return (
      <p className="banner critical m-0" role="alert">
        {failureText(t, read.failure, "settings")}{" "}
        <button type="button" className={LINK} onClick={() => void reread()}>
          {t.app.tryAgain}
        </button>
      </p>
    );
  }
  const s = read.settings;
  const choosePaid = (from: PaidFrom) => {
    if (from !== s.paid.from) void save({ ...s, paid: { from } }, w.saved[from], s);
  };
  const keepPeriod = (period: HoursPeriod) => {
    const was = s.hours.period;
    if (period.unit === was.unit && period.every === was.every && period.from === was.from) return;
    void save({ ...s, hours: { ...s.hours, period } }, fill(w.periodSaved, { how: howOften(t, period) }), s);
  };
  const keepDue = (dueDays: number) => {
    if (dueDays !== s.hours.dueDays) void save({ ...s, hours: { ...s.hours, dueDays } }, fill(w.dueSaved, { days: dueDays }), s);
  };

  return (
    <div className="workflow grid gap-4">
      <div className="divide-y divide-border">
        <HoursPeriodSetting t={t} lang={lang} period={s.hours.period} dueDays={s.hours.dueDays} disabled={!may || busy} keep={keepPeriod} />
        <DueSetting t={t} dueDays={s.hours.dueDays} disabled={!may || busy} keep={keepDue} />
        <Row label={w.paid} hint={w.paidHint}>
          <Segmented label={w.paid}>
            {(["economic", "manual"] as const).map((from) => (
              <Segment key={from} pressed={s.paid.from === from} disabled={!may || busy} onClick={() => choosePaid(from)}>
                {w.paidFrom[from]}
              </Segment>
            ))}
          </Segmented>
        </Row>
      </div>
      {may ? null : <p className="m-0 text-note text-ink-3">{w.readOnly}</p>}
      {said ? (
        <p
          className={cn("workflow-said m-0 flex flex-wrap items-center gap-x-3 gap-y-1 text-body", said.bad ? "text-bad" : "text-ink-2")}
          role={said.bad ? "alert" : "status"}
        >
          {said.text}
          {said.undo ? (
            <button type="button" className={LINK} onClick={undo} disabled={busy}>
              {w.undo}
            </button>
          ) : null}
        </p>
      ) : null}
    </div>
  );
}

/** How often hours are approved: the common choices in a press, Tilpas for any other, and the next periods. */
function HoursPeriodSetting({
  t,
  lang,
  period,
  dueDays,
  disabled,
  keep,
}: {
  t: DesktopUi;
  lang: Lang;
  period: HoursPeriod;
  dueDays: number;
  disabled: boolean;
  keep: (period: HoursPeriod) => void;
}) {
  const w = t.workflow;
  const today = localToday();
  const preset = presetOf(period);
  // Tilpas shows the fields: always for the organization's own period, and for a common one once it is pressed.
  const [custom, setCustom] = useState(preset === null);
  useEffect(() => {
    if (preset === null) setCustom(true);
  }, [preset]);
  const [every, setEvery] = useState(String(period.every));
  useEffect(() => setEvery(String(period.every)), [period.every]);
  const everyId = useId();
  const unitId = useId();
  const fromId = useId();
  const max = PERIOD_EVERY[period.unit];
  const n = whole(every);
  const everyBad = n === null || n < 1 || n > max;
  const leaveEvery = () => {
    if (!everyBad && n !== null) keep(kept(period.unit, n, period.from));
  };
  const enter = (e: ReactKey<HTMLInputElement>) => {
    if (e.key === "Enter") leaveEvery();
  };
  const next = periodsFrom(period, today, 3);

  return (
    <div className="workflow-hours grid gap-4 py-4 first:pt-0 last:pb-0">
      <div className="grid gap-3 @2xl:grid-cols-[minmax(0,1fr)_minmax(0,auto)] @2xl:items-center @2xl:gap-8">
        <div className="grid gap-1">
          <span className="font-medium text-ink text-body leading-none">{w.hours}</span>
          <p className="m-0 text-note text-ink-3">{w.hoursHint}</p>
        </div>
        <div className="min-w-0 @2xl:justify-self-end">
          <Segmented label={w.hours}>
            {PRESETS.map((p) => (
              <Segment
                key={p}
                pressed={!custom && preset === p}
                disabled={disabled}
                onClick={() => {
                  setCustom(false);
                  if (preset !== p) keep(presetPeriod(p, today));
                }}
              >
                {w.presets[p]}
              </Segment>
            ))}
            <Segment pressed={custom} disabled={disabled} onClick={() => setCustom(true)}>
              {w.presets.custom}
            </Segment>
          </Segmented>
        </div>
      </div>
      {custom ? (
        <div className="workflow-custom flex flex-wrap items-start gap-3">
          <div className="grid gap-1.5">
            <label htmlFor={everyId} className={FIELD_LABEL}>
              {w.every}
            </label>
            <input
              id={everyId}
              type="text"
              inputMode="numeric"
              className={cn(FIELD, "w-20 text-right tabular-nums")}
              value={every}
              disabled={disabled}
              aria-invalid={everyBad || undefined}
              aria-describedby={everyBad ? `${everyId}-range` : undefined}
              onChange={(e) => setEvery(e.target.value)}
              onBlur={leaveEvery}
              onKeyDown={enter}
            />
            {everyBad ? (
              <span id={`${everyId}-range`} className="text-note text-bad">
                {fill(w.range, { max })}
              </span>
            ) : null}
          </div>
          <div className="grid gap-1.5">
            <label htmlFor={unitId} className={FIELD_LABEL}>
              {w.unit}
            </label>
            <select
              id={unitId}
              className={cn(SELECT, "w-32")}
              value={period.unit}
              disabled={disabled}
              onChange={(e) => {
                const unit = e.target.value as PeriodUnit;
                keep(kept(unit, n ?? period.every, unit === "month" ? `${period.from.slice(0, 8)}01` : period.from));
              }}
            >
              {(["day", "week", "month"] as const).map((u) => (
                <option key={u} value={u}>
                  {w.units[u]}
                </option>
              ))}
            </select>
          </div>
          <div className="grid gap-1.5">
            <label htmlFor={fromId} className={FIELD_LABEL}>
              {w.from}
            </label>
            <input
              id={fromId}
              type="date"
              className={cn(FIELD, "w-40")}
              value={period.from}
              disabled={disabled}
              required
              onChange={(e) => {
                if (e.target.value) keep(kept(period.unit, period.every, e.target.value));
              }}
            />
          </div>
        </div>
      ) : null}
      <div className="grid gap-1.5">
        <span className={FIELD_LABEL}>{w.periods}</span>
        <ol className="workflow-periods m-0 flex list-none flex-wrap gap-2 p-0">
          {next.map((p, i) => (
            <li
              key={p.from}
              className={cn(
                "grid gap-0.5 rounded-md border px-3 py-1.5 text-body",
                i === 0 ? "border-[var(--accent)] bg-surface-2" : "border-border bg-surface",
              )}
            >
              <span className="font-medium text-ink tabular-nums">
                {i === 0 ? <span className="sr-only">{w.now}: </span> : null}
                {periodSpan(lang, p)}
              </span>
              <span className="text-note text-ink-3 tabular-nums">
                {fill(w.dueOn, { date: periodSpan(lang, { from: dueBy(p, dueDays), to: dueBy(p, dueDays) }) })}
              </span>
            </li>
          ))}
        </ol>
      </div>
    </div>
  );
}

/** How many days after a period it is due: a field, kept as it is left. */
function DueSetting({ t, dueDays, disabled, keep }: { t: DesktopUi; dueDays: number; disabled: boolean; keep: (dueDays: number) => void }) {
  const w = t.workflow;
  const id = useId();
  const [text, setText] = useState(String(dueDays));
  useEffect(() => setText(String(dueDays)), [dueDays]);
  const n = whole(text);
  const bad = n === null || n > DUE_DAYS_MAX;
  const leave = () => {
    if (!bad && n !== null) keep(n);
  };
  return (
    <Row label={w.due} hint={w.dueHint} htmlFor={id}>
      <div className="grid justify-items-end gap-1">
        <div className="flex items-center gap-2">
          <input
            id={id}
            type="text"
            inputMode="numeric"
            className={cn(FIELD, "w-20 text-right tabular-nums")}
            value={text}
            disabled={disabled}
            aria-invalid={bad || undefined}
            aria-describedby={`${id}-unit${bad ? ` ${id}-range` : ""}`}
            onChange={(e) => setText(e.target.value)}
            onBlur={leave}
            onKeyDown={(e) => {
              if (e.key === "Enter") leave();
            }}
          />
          <span id={`${id}-unit`} className="text-body text-ink-2">
            {w.dueUnit}
          </span>
        </div>
        {bad ? (
          <span id={`${id}-range`} className="text-note text-bad">
            {fill(w.dueRange, { max: DUE_DAYS_MAX })}
          </span>
        ) : null}
      </div>
    </Row>
  );
}
