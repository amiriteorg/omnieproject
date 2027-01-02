import { type DesktopUi, fill, formatDate, formatDateTime, formatMonth, type Lang, TIME_ZONE } from "@omnie/localization";
import { type ReactNode, type RefObject, useId, useState } from "react";
import { FIELD_LABEL, SELECT } from "../components/page.tsx";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "../components/ui/alert-dialog.tsx";
import { errorText } from "../components.tsx";
import { Icon, type IconName } from "../icons.tsx";
import { canFingerprint, closablePeriods, defaultPeriod, ECONOMIC_AWAY, makeClose, readCode } from "../lib/close-make.ts";
import { newestOf } from "../lib/closes.ts";
import { api, capabilities, errorCode, type Portfolio } from "../lib/ipc.ts";
import { cn } from "../lib/utils.ts";
import type { Closing } from "./closes.tsx";

// Afslut måned, from Projekter (lib/closes.ts, closes.rs): a month is chosen (the one just ended unless another is; this month
// at the latest), the dialog says what is kept and that a close can't be changed afterwards, and closing it again is asked in
// its own words, as a restatement. Then e-conomic is read for the paired projects, one after another, up to the month's last
// day, and the close is kept on this computer. It loads when it is first asked for, not with the list.

/** One of what a close keeps, and how, in a line with its icon. */
function Line({ icon, className, children }: { icon: IconName; className?: string; children: ReactNode }) {
  return (
    <li className={cn("flex items-start gap-2", className)}>
      <Icon name={icon} size={15} className="mt-[2px] text-ink-3" />
      <span>{children}</span>
    </li>
  );
}

type Run =
  | { readonly state: "reading"; readonly period: string; readonly done: number; readonly count: number }
  | { readonly state: "saving"; readonly period: string }
  | { readonly state: "done"; readonly period: string; readonly restated: boolean; readonly notRead: number }
  | { readonly state: "away"; readonly period: string }
  | { readonly state: "failed"; readonly code: string };

export function CloseMonthDialog({
  t,
  lang,
  data,
  closing,
  editsProblem,
  open,
  setOpen,
  returnTo,
}: {
  t: DesktopUi;
  lang: Lang;
  data: Portfolio;
  closing: Closing;
  /** Why the budget edits couldn't be read, or null: the figures they go into are then kept as missing. */
  editsProblem: string | null;
  open: boolean;
  setOpen: (open: boolean) => void;
  /** The button that opened it, which the focus goes back to. */
  returnTo: RefObject<HTMLButtonElement | null>;
}) {
  const id = useId();
  const [period, setPeriod] = useState(() => defaultPeriod(new Date()));
  const [run, setRun] = useState<Run | null>(null);
  const periods = closablePeriods(new Date());
  const current = periods[0];
  const kept = newestOf(closing.closes, period);
  const month = formatMonth(lang, period);
  // The chosen month's file can't be read: no close of it can be kept, so none is started (the fourth review of #50).
  const unreadableFile = closing.unreadable.includes(`closes-${period}.json`) ? `closes-${period}.json` : null;
  const count = data.projects.length;

  const start = async () => {
    // Refused before anything is read from e-conomic: the month's file can't be read, and a close of it can't be kept.
    if (closing.unreadable.includes(`closes-${period}.json`)) return;
    const chosen = period;
    const restating = newestOf(closing.closes, chosen) !== null;
    setRun({ state: "reading", period: chosen, done: 0, count: data.projects.filter((p) => p.economic !== null).length });
    try {
      // The fingerprints' key, made the first time a close needs one; without it no fingerprint is made, and the close says why.
      const needsKey = data.projects.some((p) => canFingerprint(p, data.connections));
      const key = needsKey ? await closing.key(true) : "closes-key-missing";
      const close = await makeClose({
        rows: data.projects,
        period: chosen,
        closes: closing.closes,
        connections: data.connections,
        read: api.economicProject,
        code: errorCode,
        edits: editsProblem === null ? null : readCode(editsProblem),
        key,
        progress: (done, of) => setRun({ state: "reading", period: chosen, done, count: of }),
      });
      setRun({ state: "saving", period: chosen });
      const code = await closing.save(close);
      const notRead = close.projects.filter((p) => p.economic !== null && "notRead" in p.economic).length;
      setRun(code === null ? { state: "done", period: chosen, restated: restating, notRead } : { state: "failed", code });
    } catch (e) {
      setRun(e === ECONOMIC_AWAY ? { state: "away", period: chosen } : { state: "failed", code: errorCode(e) });
    }
  };

  // Nothing of e-conomic is said where no project has an account there.
  const paired = data.projects.some((p) => p.economic !== null);
  const said =
    run === null
      ? null
      : run.state === "reading"
        ? fill(t.closes.reading, { month: formatMonth(lang, run.period), done: run.done, count: run.count })
        : run.state === "saving"
          ? fill(t.closes.saving, { month: formatMonth(lang, run.period) })
          : run.state === "done"
            ? [
                fill(run.restated ? t.closes.restated : t.closes.done, { month: formatMonth(lang, run.period) }),
                run.notRead === 0 ? null : run.notRead === 1 ? t.closes.notReadSomeOne : fill(t.closes.notReadSome, { count: run.notRead }),
              ]
                .filter((s) => s !== null)
                .join(" ")
            : run.state === "away"
              ? fill(t.closes.away, { month: formatMonth(lang, run.period) })
              : errorText(t, run.code);

  return (
    <>
      <AlertDialog open={open} onOpenChange={setOpen}>
        <AlertDialogContent
          className="close-dialog sm:max-w-lg"
          onCloseAutoFocus={(e) => {
            e.preventDefault();
            returnTo.current?.focus();
          }}
        >
          {/* Left on a phone too: lines with icons read down their left edge, not centred. */}
          <AlertDialogHeader className="place-items-start text-left">
            <AlertDialogTitle className="text-lead text-ink">
              {kept ? fill(t.closes.restateTitle, { month }) : t.closes.title}
            </AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="close-what grid gap-2.5 text-body text-ink-2">
                {kept ? (
                  <p className="close-restate m-0 font-medium text-ink">
                    {fill(t.closes.restateBody, { month, date: formatDateTime(lang, kept.madeAt) })}
                  </p>
                ) : null}
                {/* As they stand now: a close keeps today's figures under the month chosen (the review of #50). */}
                <p className="close-as-of m-0 font-medium text-ink">
                  {fill(t.closes.asOfToday, {
                    today: formatDate(lang, new Intl.DateTimeFormat("en-CA", { timeZone: TIME_ZONE }).format(new Date())),
                    month,
                  })}
                </p>
                {/* What it keeps, in a line each; the whole of it is one press away, under Hvad gemmes?. */}
                <ul className="close-lines m-0 grid list-none gap-1.5 p-0">
                  <Line icon="projects">{count === 1 ? t.closes.keepsShortOne : fill(t.closes.keepsShort, { count })}</Line>
                  {paired ? <Line icon="sources">{t.closes.economicShort}</Line> : null}
                  <Line icon={closing.shared ? "crew" : "closed"}>{closing.shared ? t.closes.shared : t.closes.local}</Line>
                  <Line icon="attention" className="close-final font-medium text-ink">
                    {t.closes.final}
                    {/* In the web build the person may clear their files on signing out, which removes the closes too. */}
                    {capabilities.browserStorage && !closing.shared ? (
                      <span className="block font-normal text-ink-2">{t.closes.finalWeb}</span>
                    ) : null}
                  </Line>
                </ul>
                <details className="close-detail text-note text-ink-3">
                  <summary>{t.closes.whatKept}</summary>
                  <p className="m-0 mt-1.5">{count === 1 ? t.closes.keepsOne : fill(t.closes.keeps, { count })}</p>
                  {paired ? (
                    <p className="m-0 mt-1.5">{fill(closing.shared ? t.closes.economicShared : t.closes.economic, { month })}</p>
                  ) : null}
                </details>
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="grid gap-1">
            <label htmlFor={`${id}-month`} className={FIELD_LABEL}>
              {t.closes.month}
            </label>
            <select
              id={`${id}-month`}
              className={cn(SELECT, "close-month-select")}
              value={period}
              onChange={(e) => setPeriod(e.target.value)}
            >
              {periods.map((p) => (
                <option key={p} value={p}>
                  {p === current ? fill(t.closes.thisMonth, { month: formatMonth(lang, p) }) : formatMonth(lang, p)}
                </option>
              ))}
            </select>
            {unreadableFile !== null ? (
              <p className="close-unreadable m-0 mt-1 text-body text-bad" role="alert">
                {fill(t.closes.monthUnreadable, { file: unreadableFile, month })}
              </p>
            ) : null}
          </div>
          <AlertDialogFooter>
            <AlertDialogCancel className="border-input bg-surface-2 text-ink hover:bg-hover dark:bg-surface-2">
              {t.closes.cancel}
            </AlertDialogCancel>
            {/* Ink, as every action is: colour is kept for status. */}
            {/* Not while a close is still being made: one at a time. */}
            <AlertDialogAction
              className="close-confirm"
              disabled={run?.state === "reading" || run?.state === "saving" || closing.busy || unreadableFile !== null}
              onClick={() => void start()}
            >
              {fill(kept ? t.closes.restateConfirm : t.closes.confirm, { month })}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      {/* There from the start, so a screen reader hears each change in it. */}
      <p
        className={cn(
          "close-status m-0 text-body",
          said === null ? "sr-only" : "mb-3",
          run?.state === "failed"
            ? "text-bad"
            : run?.state === "away" || (run?.state === "done" && run.notRead > 0)
              ? "text-warn"
              : "text-ink-2",
        )}
        role="status"
      >
        {said}
      </p>
    </>
  );
}
