import { type DesktopUi, fill, formatDate, formatDateTime, type Lang } from "@omnie/localization";
import { type FormEvent, useId, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { reveal } from "../components/fold.tsx";
import { FIELD, FIELD_LABEL, LINK } from "../components/page.tsx";
import { Panel, PanelHead, QuietButton } from "../components/panel.tsx";
import { Button } from "../components/ui/button.tsx";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../components/ui/select.tsx";
import { errorText } from "../components.tsx";
import { Icon } from "../icons.tsx";
import { changedBy } from "../lib/changed-by.ts";
import type { ProjectRow } from "../lib/ipc.ts";
import { checkDate, currentPhase, EARLIEST, historyOf, isPhase, localToday, PHASES, type Phase, phaseName } from "../lib/phases.ts";
import { cn } from "../lib/utils.ts";
import type { LastPhase, Phasing } from "./phase.tsx";

// A project's phase on its page (DESK-076): the panel to set the next one. It loads with the project page; the list's
// column is in phase.tsx, which the first screen has.

/** Why a change can't be made, before anything is sent. */
type Refusal = "no-phase" | "same" | "empty" | "not-a-date" | "future" | "too-early";

/** The Fase panel's heading: the page's section bar and the phase beside the title lead to it. */
export const PHASE_TITLE = "phase-title";

/** The project's phase beside its title and status, since the panel to change it is further down, below the money (the
 * audit of 2026-12-20, Sales 10). Pressed, the page goes to the panel with the choice of the next phase focused. */
export function PhaseChip({ t, lang, row, phasing }: { t: DesktopUi; lang: Lang; row: ProjectRow; phasing: Phasing }) {
  if (phasing.problem !== null) return null;
  // Its room while it is read: on a touch screen it is taller than the head, and the page moved 5px down as it came.
  if (!phasing.ready) return <span aria-hidden="true" className="inline-block h-6 w-24 flex-none pointer-coarse:h-11" />;
  const current = currentPhase(phasing.changes, row.number);
  const words = current ? phaseName(lang, current.phase) : t.phases.none;
  return (
    <button
      type="button"
      className="phase-chip inline-flex h-6 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-full border border-border bg-surface px-2.5 font-medium text-note text-ink-2 hover:bg-hover hover:text-ink"
      title={current ? `${words} ${fill(t.phases.since, { date: formatDate(lang, current.from) })}` : undefined}
      aria-label={fill(t.phases.chip, { phase: words })}
      onClick={() => {
        const panel = document.getElementById(PHASE_TITLE);
        if (panel) reveal(panel);
        panel?.scrollIntoView({ block: "start" });
        document.querySelector<HTMLElement>(".phase-panel .phase-choice")?.focus({ preventScroll: true });
      }}
    >
      <Icon name="timeline" size={13} />
      {words}
    </button>
  );
}

/** On a project's page: its phase and since when, a form to set the next one from a date, the last change with
 * Fortryd, and the history behind a disclosure. */
export function PhasePanel({
  t,
  lang,
  row,
  phasing,
  quiet = false,
}: {
  t: DesktopUi;
  lang: Lang;
  row: ProjectRow;
  phasing: Phasing;
  /** On the project's Hold tab: the phase, and the form behind its button. */
  quiet?: boolean;
}) {
  const id = useId();
  const project = row.number;
  const history = historyOf(phasing.changes, project);
  const current = history[0] ?? null;
  // Today on this computer: the date field's default and its limit. Worked out again when the field is used and when a
  // change is set, so a page left open past midnight neither saves yesterday nor refuses the real today.
  const [today, setToday] = useState(localToday);
  const [phase, setPhase] = useState<Phase | "">("");
  const [from, setFrom] = useState(today);
  /** Today now; a date field still on the old today's default moves with it. Answers today and the date to use. */
  const refreshToday = (): { now: string; date: string } => {
    const now = localToday();
    const date = from === today ? now : from;
    if (now !== today) {
      setToday(now);
      if (from === today) setFrom(now);
    }
    return { now, date };
  };
  const [refusal, setRefusal] = useState<Refusal | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [changing, setChanging] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const dateField = useRef<HTMLInputElement>(null);
  const last = phasing.last?.project === project ? phasing.last : null;

  const save = async (e: FormEvent) => {
    e.preventDefault();
    setFailed(null);
    if (phase === "") {
      setRefusal("no-phase");
      trigger.current?.focus();
      return;
    }
    if (current && current.phase === phase) {
      setRefusal("same");
      trigger.current?.focus();
      return;
    }
    const { now, date: typed } = refreshToday();
    const date = checkDate(typed, now);
    if (!date.ok) {
      setRefusal(date.problem);
      dateField.current?.focus();
      return;
    }
    setRefusal(null);
    setBusy(true);
    const code = await phasing.set(project, row.name, phase, date.date);
    setBusy(false);
    if (code) {
      setFailed(errorText(t, code));
      return;
    }
    setPhase("");
    const after = localToday();
    setToday(after);
    setFrom(after);
  };
  const said =
    refusal === null
      ? null
      : refusal === "same" && current
        ? fill(t.phases.problems.same, { phase: phaseName(lang, current.phase) })
        : t.phases.problems[refusal];
  const onPhase = refusal === "no-phase" || refusal === "same";
  const onDate = refusal !== null && !onPhase;
  const problemId = `${id}-problem`;
  const unreadable = phasing.problem !== null;

  return (
    <Panel className="phase-panel my-4 pb-4" aria-labelledby={PHASE_TITLE}>
      <PanelHead
        id={PHASE_TITLE}
        title={t.phases.title}
        info={t.phases.intro}
        kept={phasing.shared ? t.app.keptShared : t.app.keptHere}
        shared={phasing.shared}
        says={current ? phaseName(lang, current.phase) : undefined}
        actions={
          quiet && phasing.may && !unreadable && phasing.ready ? (
            <QuietButton
              className="phase-changing"
              aria-expanded={changing}
              onClick={() => {
                flushSync(() => setChanging((v) => !v));
                trigger.current?.focus();
              }}
            >
              {t.project.changePhase}
            </QuietButton>
          ) : undefined
        }
      />
      <div className="grid gap-3 px-5 pt-3">
        {unreadable ? (
          <p className="banner warning m-0" role="status">
            {errorText(t, phasing.problem ?? "phases-unreadable")}
          </p>
        ) : !phasing.ready ? null : (
          <>
            <p className="phase-current m-0 flex flex-wrap items-baseline gap-x-2">
              {current ? (
                <>
                  <span className="font-semibold text-title text-ink">{phaseName(lang, current.phase)}</span>
                  <span className="text-body text-ink-3">{fill(t.phases.since, { date: formatDate(lang, current.from) })}</span>
                  {phasing.by[project]?.name ? (
                    <span className="text-body text-ink-3" title={changedBy(t, lang, phasing.by[project])}>
                      · {phasing.by[project].name}
                    </span>
                  ) : null}
                </>
              ) : (
                <span className="font-medium text-title text-ink-2">{t.phases.none}</span>
              )}
            </p>
            <form
              hidden={!phasing.may || (quiet && !changing)}
              className="phase-form flex [&[hidden]]:hidden flex-wrap items-start gap-x-4 gap-y-3"
              noValidate
              onSubmit={(e) => void save(e)}
            >
              <div className="grid gap-1.5">
                <label htmlFor={`${id}-phase`} className={FIELD_LABEL}>
                  {t.phases.next}
                </label>
                <Select
                  value={phase}
                  onValueChange={(v) => {
                    if (isPhase(v)) setPhase(v);
                    setRefusal(null);
                  }}
                >
                  <SelectTrigger
                    ref={trigger}
                    id={`${id}-phase`}
                    className="phase-choice w-60 bg-field dark:bg-field"
                    aria-invalid={onPhase}
                    aria-describedby={onPhase ? problemId : undefined}
                  >
                    <SelectValue placeholder={t.phases.choose} />
                  </SelectTrigger>
                  <SelectContent>
                    {PHASES.map((p) => (
                      <SelectItem key={p} value={p}>
                        {phaseName(lang, p)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="grid gap-1.5">
                <label htmlFor={`${id}-from`} className={FIELD_LABEL}>
                  {t.phases.from}
                </label>
                <input
                  ref={dateField}
                  id={`${id}-from`}
                  type="date"
                  className={cn(FIELD, "phase-from w-44 tabular-nums")}
                  min={EARLIEST}
                  max={today}
                  value={from}
                  onFocus={() => refreshToday()}
                  onChange={(e) => {
                    setFrom(e.target.value);
                    setRefusal(null);
                  }}
                  aria-invalid={onDate}
                  aria-describedby={onDate ? `${id}-hint ${problemId}` : `${id}-hint`}
                />
                <span id={`${id}-hint`} className="text-note text-ink-3">
                  {t.phases.fromHint}
                </span>
              </div>
              <Button type="submit" className="phase-save mt-[23px]" disabled={busy || phasing.busy}>
                {t.phases.save}
              </Button>
            </form>
            {said || failed ? (
              <p id={problemId} className="phase-problem banner critical m-0" role="alert">
                {said ?? failed}
              </p>
            ) : null}
          </>
        )}
        <PhaseStatus t={t} lang={lang} last={last} phasing={phasing} undone={() => trigger.current?.focus()} />
        {history.length > 0 ? (
          <details className="phase-history text-body">
            <summary>{fill(t.phases.history, { count: history.length })}</summary>
            <ol className="m-0 mt-2 grid list-none gap-1.5 p-0">
              {history.map((c, i) => (
                <li key={c.id} className="flex flex-wrap items-baseline gap-x-2">
                  <span className={i === 0 ? "font-medium text-ink" : "text-ink-2"}>
                    {fill(t.phases.historyItem, { phase: phaseName(lang, c.phase), date: formatDate(lang, c.from) })}
                  </span>
                  <span className="text-note text-ink-3">{fill(t.phases.recorded, { when: formatDateTime(lang, c.at) })}</span>
                </li>
              ))}
            </ol>
          </details>
        ) : null}
      </div>
    </Panel>
  );
}

/** What the last change did, with Fortryd until it is undone. A live region, there from the start, so each change is
 * announced. */
function PhaseStatus({
  t,
  lang,
  last,
  phasing,
  undone,
}: {
  t: DesktopUi;
  lang: Lang;
  last: LastPhase | null;
  phasing: Phasing;
  /** After Fortryd, the focus goes back to the phase field, as the button it was on is gone. */
  undone: () => void;
}) {
  // A failed undo, for the change it was for: a later change says its own, without it.
  const [problem, setProblem] = useState<{ readonly id: number; readonly code: string } | null>(null);
  const failed = problem && last && problem.id === last.change.id ? problem.code : null;
  const current = last ? currentPhase(phasing.changes, last.project) : null;
  const said = !last
    ? null
    : last.undone
      ? t.phases.undone
      : last.current
        ? fill(t.phases.saved, { phase: phaseName(lang, last.change.phase), date: formatDate(lang, last.change.from) })
        : fill(t.phases.savedEarlier, {
            phase: phaseName(lang, last.change.phase),
            date: formatDate(lang, last.change.from),
            current: current ? phaseName(lang, current.phase) : t.phases.none,
          });
  return (
    <div role="status" className="phase-status empty:hidden">
      {said ? (
        <p className="m-0 flex flex-wrap items-baseline gap-x-2 rounded-md border border-border bg-surface-2 px-3 py-2 text-body text-ink-2">
          <span>{said}</span>
          {last?.undone ? null : (
            <button
              type="button"
              className={cn(LINK, "disabled:cursor-default disabled:opacity-50")}
              disabled={phasing.busy}
              onClick={() => {
                if (!last) return;
                const id = last.change.id;
                void phasing.undo().then((code) => {
                  setProblem(code ? { id, code } : null);
                  if (!code) undone();
                });
              }}
            >
              {t.phases.undo}
            </button>
          )}
        </p>
      ) : null}
      {failed ? <p className="banner critical m-0 mt-2">{errorText(t, failed)}</p> : null}
    </div>
  );
}
