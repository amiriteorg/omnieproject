import { type FirstUi, fill, formatAmount, formatDate, type Lang } from "@omnie/localization";
import { Button } from "@/components/ui/button.tsx";
import { Icon } from "@/icons.tsx";
import { busy, fraction, megabytes } from "@/lib/update.ts";
import { Ring } from "./shell/mark.tsx";
import { offered, type Updater } from "./update.tsx";

/** What the state says, in a sentence: the live line of Om Omnie's panel. Progress figures stay out of it, so a screen
 * reader hears each step once rather than every chunk. */
function sentence(t: FirstUi, updater: Updater): string {
  const s = updater.state;
  switch (s.kind) {
    case "idle":
      return updater.auto ? t.update.notChecked : t.update.autoOff;
    case "checking":
      return t.update.checking;
    case "current":
      return t.update.current;
    case "available":
      return fill(t.update.available, { version: s.offer.version });
    case "downloading":
      return fill(t.update.downloading, { version: s.offer.version });
    case "installing":
      return t.update.installing;
    case "restarting":
      return t.update.restarting;
    case "failed":
      return t.update.problems[s.problem];
  }
}

/** Indstillinger → Om Omnie: the state, a newer version's notes and its install, the download's progress, what went
 * wrong in words, and what a check sends. */
export function UpdatePanel({ t, lang, updater }: { t: FirstUi; lang: Lang; updater: Updater }) {
  const s = updater.state;
  const offer = offered(s);
  const failed = s.kind === "failed" ? s : null;
  const canCheck = s.kind !== "checking" && !busy(s);
  const canInstall = s.kind === "available" || (failed?.during === "install" && failed.offer !== null);
  return (
    <div className="update-panel grid gap-3">
      <p role="status" className={failed ? "banner warning m-0" : "m-0 flex items-center gap-2 text-ink"}>
        {s.kind === "checking" || busy(s) ? <Ring className="size-4 motion-safe:animate-spin" /> : null}
        {sentence(t, updater)}
      </p>
      {failed?.detail ? (
        <p className="update-detail m-0 break-all font-mono text-note text-ink-3">{fill(t.update.detail, { detail: failed.detail })}</p>
      ) : null}
      {s.kind === "downloading" ? <Progress t={t} lang={lang} received={s.received} total={s.total} /> : null}
      {offer && (s.kind === "available" || failed) ? (
        offer.notes ? (
          // The notes behind a disclosure, as long as they are: no box that scrolls on its own.
          <details className="more update-notes m-0">
            <summary>
              {t.update.notes}
              {offer.date ? ` · ${fill(t.update.released, { date: formatDate(lang, offer.date.slice(0, 10)) })}` : ""}
            </summary>
            {/* The CHANGELOG's own words, which are English (scripts/installers.sh). */}
            <div
              lang="en"
              className="mt-2 whitespace-pre-line rounded-lg border border-border bg-surface-2/50 px-3.5 py-2.5 text-note text-ink-2"
            >
              {offer.notes}
            </div>
          </details>
        ) : offer.date ? (
          <p className="m-0 text-note text-ink-3">{fill(t.update.released, { date: formatDate(lang, offer.date.slice(0, 10)) })}</p>
        ) : null
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        {canInstall ? (
          <Button type="button" size="sm" onClick={updater.install}>
            {failed ? t.update.tryAgain : t.update.install}
          </Button>
        ) : null}
        {canCheck && !canInstall ? (
          <Button type="button" variant="outline" size="sm" onClick={updater.check}>
            <Icon name="refresh" size={14} />
            {s.kind === "idle" ? t.update.check : t.update.checkAgain}
          </Button>
        ) : null}
      </div>
      <p className="m-0 text-note text-ink-3">{t.update.privacy}</p>
    </div>
  );
}

function Progress({ t, lang, received, total }: { t: FirstUi; lang: Lang; received: number; total: number | null }) {
  const part = fraction(received, total);
  const got = formatAmount(lang, megabytes(received), 1);
  const words =
    total === null
      ? fill(t.update.progressUnknown, { received: got })
      : fill(t.update.progress, { received: got, total: formatAmount(lang, megabytes(total), 1) });
  return (
    <div className="grid gap-1">
      {/* A native progress bar: no inline style (the CSP allows none), its value said by the browser. Without a size,
          it is indeterminate. */}
      <progress
        className="update-progress h-1.5 w-full max-w-sm appearance-none overflow-hidden rounded-full bg-[var(--track)] forced-colors:appearance-auto [&::-moz-progress-bar]:bg-ink [&::-webkit-progress-bar]:bg-[var(--track)] [&::-webkit-progress-value]:bg-ink"
        max={1}
        value={part ?? undefined}
        aria-label={words}
      />
      <span className="text-note text-ink-3 tabular-nums">{words}</span>
    </div>
  );
}
