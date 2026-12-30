import { useSyncExternalStore } from "react";

// A narrow window, a tablet held upright or a phone: under 900px, the desktop app's minimum, the sidebar steps aside into a
// drawer behind the top bar's menu button (components/shell/topbar.tsx), and the work area takes the whole width. The
// desktop app's window is never this narrow, so it never sees it.

export const COMPACT_QUERY = "(max-width: 899.98px)";

/** A phone: too narrow for more than one list at a time. A tablet held upright has room under its tiles for them all. */
const PHONE_QUERY = "(max-width: 639.98px)";

// While the page is printed (lib/print.ts) it stays as it was: a sheet of paper is as narrow as a tablet, and the grid on the
// screen would come out as tiles.
const seen = new Map<string, boolean>();
const matches = (query: string) => {
  if (typeof matchMedia !== "function") return false;
  const kept = document.documentElement.dataset.paper === undefined ? undefined : seen.get(query);
  const holds = kept ?? matchMedia(query).matches;
  seen.set(query, holds);
  return holds;
};
const follow = (of: string) => (changed: () => void) => {
  if (typeof matchMedia !== "function") return () => {};
  const query = matchMedia(of);
  query.addEventListener("change", changed);
  return () => query.removeEventListener("change", changed);
};
const [followCompact, followPhone] = [follow(COMPACT_QUERY), follow(PHONE_QUERY)];

/** Whether the window is narrow now: read from the media query, and again whenever it changes. */
export function isCompact(): boolean {
  return matches(COMPACT_QUERY);
}

export function useCompact(): boolean {
  return useSyncExternalStore(followCompact, isCompact, () => false);
}

export function usePhone(): boolean {
  return useSyncExternalStore(
    followPhone,
    () => matches(PHONE_QUERY),
    () => false,
  );
}
