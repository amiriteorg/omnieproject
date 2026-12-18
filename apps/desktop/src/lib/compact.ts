import { useSyncExternalStore } from "react";

// A narrow window, a tablet held upright or a phone: under 900px, the desktop app's minimum, the sidebar steps aside into a
// drawer behind the top bar's menu button (components/shell/topbar.tsx), and the work area takes the whole width. The
// desktop app's window is never this narrow, so it never sees it.

export const COMPACT_QUERY = "(max-width: 899.98px)";

function subscribe(changed: () => void): () => void {
  if (typeof matchMedia !== "function") return () => {};
  const query = matchMedia(COMPACT_QUERY);
  query.addEventListener("change", changed);
  return () => query.removeEventListener("change", changed);
}

/** Whether the window is narrow now: read from the media query, and again whenever it changes. */
export function isCompact(): boolean {
  return typeof matchMedia === "function" && matchMedia(COMPACT_QUERY).matches;
}

export function useCompact(): boolean {
  return useSyncExternalStore(subscribe, isCompact, () => false);
}
