import { type DesktopUi, fill, formatAmount, formatDate, type Lang } from "@omnie/localization";
import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import { Channel } from "#transport";
import { Button } from "@/components/ui/button.tsx";
import { Icon } from "@/icons.tsx";
import { api, capabilities, type UpdateOffer, type UpdateProgress } from "@/lib/ipc.ts";
import { recall, remember } from "@/lib/remember.ts";
import { busy, due, fraction, megabytes, type Offer, plainNotes, reduce, type UpdateState } from "@/lib/update.ts";
import { Hook } from "./shell/mark.tsx";

// Updates (DESK-066): one check at launch, quietly and at most once a day, unless switched off in Indstillinger →
// Generelt; another whenever the person asks in Om Omnie. A newer version is offered in the sidebar and in Om Omnie,
// with its notes and "Installér og genstart"; nothing downloads or installs before that click. The check, the
// download and the signature check run in Rust, through the app's own update_check and update_install (update.rs).

/** Whether to check at launch: "on" or "off", remembered as the language and the theme are. */
export const AUTO_KEY = "omnie.updates.auto";
/** When a check last said Omnie is the newest: a time, so the automatic check waits a day. Nothing about the person.
 * Not when it found a version: the next launch checks again, and offers it again if it wasn't installed. */
export const CHECKED_KEY = "omnie.updates.checked";

export interface Updater {
  readonly state: UpdateState;
  readonly auto: boolean;
  readonly setAuto: (on: boolean) => void;
  /** A check the person asked for. */
  readonly check: () => void;
  /** Downloads, verifies and installs the version on offer, then restarts: only ever from the person's click. */
  readonly install: () => void;
}

function lastChecked(): string | null {
  try {
    return localStorage.getItem(CHECKED_KEY);
  } catch {
    return null;
  }
}

const offerOf = (u: UpdateOffer): Offer => ({ version: u.version, notes: plainNotes(u.notes), date: u.date ?? null });

export function useUpdater(): Updater {
  const [state, dispatch] = useReducer(reduce, { kind: "idle" });
  const [auto, setAutoState] = useState(() => recall(AUTO_KEY, ["on", "off"], "on") === "on");
  // Whether the last check found a version: Rust keeps the update itself, the only one update_install installs.
  const found = useRef(false);
  // One check or install at a time, whatever asks (StrictMode's second effect, a click during the launch check).
  const working = useRef(false);

  const run = useCallback(async (manual: boolean) => {
    if (working.current) return;
    working.current = true;
    dispatch({ type: "check", manual });
    try {
      const offer = await api.updateCheck();
      found.current = offer !== null;
      if (offer) {
        dispatch({ type: "found", offer: offerOf(offer) });
      } else {
        remember(CHECKED_KEY, new Date().toISOString());
        dispatch({ type: "none" });
      }
    } catch (error) {
      found.current = false;
      dispatch({ type: "failed", error });
    } finally {
      working.current = false;
    }
  }, []);

  // At launch, and when switched back on: only if a day has passed since the last answer.
  useEffect(() => {
    // Not in the web version: the page is whatever the server serves, so there is nothing to install.
    if (capabilities.update && due(auto, lastChecked(), new Date())) void run(false);
  }, [auto, run]);

  const install = useCallback(async () => {
    if (!found.current || working.current) return;
    working.current = true;
    dispatch({ type: "install" });
    try {
      const progress = new Channel<UpdateProgress>();
      progress.onmessage = (event) => {
        if (event.event === "Started") dispatch({ type: "started", total: event.data.contentLength ?? null });
        else if (event.event === "Progress") dispatch({ type: "progress", chunk: event.data.chunkLength });
        else dispatch({ type: "downloaded" });
      };
      await api.updateInstall(progress);
      // On Windows the installer has closed the app by now; on macOS the new app is in place, and starts.
      dispatch({ type: "installed" });
      await api.restart();
    } catch (error) {
      dispatch({ type: "failed", error });
      working.current = false;
    }
  }, []);

  const setAuto = useCallback((on: boolean) => {
    remember(AUTO_KEY, on ? "on" : "off");
    setAutoState(on);
  }, []);

  return { state, auto, setAuto, check: () => void run(true), install: () => void install() };
}

/** The version on offer, being installed, or whose install failed: what the sidebar's notice is about. */
function offered(state: UpdateState): Offer | null {
  switch (state.kind) {
    case "available":
    case "downloading":
    case "installing":
    case "restarting":
      return state.offer;
    case "failed":
      return state.during === "install" ? state.offer : null;
    default:
      return null;
  }
}

/** At the sidebar's foot, over the e-conomic card, while a newer version is on offer: its number and the way to it. */
export function UpdateNotice({ t, updater, open }: { t: DesktopUi; updater: Updater; open: () => void }) {
  const offer = offered(updater.state);
  if (!offer) return null;
  return (
    <section
      aria-label={t.update.newVersion}
      className="update-notice grid gap-1 rounded-xl border border-border bg-surface p-3 text-[12.5px] shadow-[var(--shadow)]"
    >
      <span className="flex items-center gap-1.5 font-semibold text-[13px] text-ink">
        <Hook className="size-3.5" />
        {t.update.newVersion}
      </span>
      <span className="text-ink-3">{fill(t.update.versionName, { version: offer.version })}</span>
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="mt-1.5 h-7 border-input bg-surface-2 text-ink hover:bg-hover dark:bg-surface-2 dark:hover:bg-hover"
        onClick={open}
      >
        {t.update.see}
        <Icon name="forward" size={14} />
      </Button>
    </section>
  );
}

/** What the state says, in a sentence: the live line of Om Omnie's panel. Progress figures stay out of it, so a screen
 * reader hears each step once rather than every chunk. */
function sentence(t: DesktopUi, updater: Updater): string {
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
export function UpdatePanel({ t, lang, updater }: { t: DesktopUi; lang: Lang; updater: Updater }) {
  const s = updater.state;
  const offer = offered(s);
  const failed = s.kind === "failed" ? s : null;
  const canCheck = s.kind !== "checking" && !busy(s);
  const canInstall = s.kind === "available" || (failed?.during === "install" && failed.offer !== null);
  return (
    <div className="update-panel grid gap-3">
      <p role="status" className={failed ? "banner warning m-0" : "m-0 flex items-center gap-2 text-ink"}>
        {s.kind === "checking" || busy(s) ? <Hook className="size-4 motion-safe:animate-spin" /> : null}
        {sentence(t, updater)}
      </p>
      {failed?.detail ? (
        <p className="update-detail m-0 break-all font-mono text-[12px] text-ink-3">{fill(t.update.detail, { detail: failed.detail })}</p>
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
              className="mt-2 whitespace-pre-line rounded-lg border border-border bg-surface-2/50 px-3.5 py-2.5 text-[12.5px] text-ink-2"
            >
              {offer.notes}
            </div>
          </details>
        ) : offer.date ? (
          <p className="m-0 text-[12.5px] text-ink-3">{fill(t.update.released, { date: formatDate(lang, offer.date.slice(0, 10)) })}</p>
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
      <p className="m-0 text-[12.5px] text-ink-3">{t.update.privacy}</p>
    </div>
  );
}

function Progress({ t, lang, received, total }: { t: DesktopUi; lang: Lang; received: number; total: number | null }) {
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
      <span className="text-[12.5px] text-ink-3 tabular-nums">{words}</span>
    </div>
  );
}
