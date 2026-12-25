import { type FirstUi, fill } from "@omnie/localization";
import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import { Channel } from "#transport";
import { Button } from "@/components/ui/button.tsx";
import { Icon } from "@/icons.tsx";
import { api, capabilities, type UpdateOffer, type UpdateProgress } from "@/lib/ipc.ts";
import { recall, remember } from "@/lib/remember.ts";
import { due, type Offer, plainNotes, reduce, type UpdateState } from "@/lib/update.ts";
import { Mark } from "./shell/mark.tsx";

// Updates (DESK-066): one check at launch, quietly and at most once a day, unless switched off in Indstillinger →
// Generelt; another whenever the person asks in Om Omnie. A newer version is offered in the sidebar and in Om Omnie,
// with its notes and "Installér og genstart"; nothing downloads or installs before that click. The check, the
// download and the signature check run in Rust, through the app's own update_check and update_install (update.rs).
// What Om Omnie shows of it is in update-panel.tsx, which loads with Indstillinger.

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
export function offered(state: UpdateState): Offer | null {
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
export function UpdateNotice({ t, updater, open }: { t: FirstUi; updater: Updater; open: () => void }) {
  const offer = offered(updater.state);
  if (!offer) return null;
  return (
    <section
      aria-label={t.update.newVersion}
      className="update-notice grid gap-1 rounded-xl border border-border bg-surface p-3 text-note shadow-[var(--shadow)]"
    >
      <span className="flex items-center gap-1.5 font-semibold text-body text-ink">
        <Mark className="size-4" />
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
