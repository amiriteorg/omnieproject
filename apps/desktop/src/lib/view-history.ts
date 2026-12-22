// The browser's Back and Forward, between the app's places: each place it goes to is an entry in the window's history
// (with its address, lib/address.ts), so Back returns to the place before rather than leaving the app and everything done in
// it (the QA run of 2026-12-18 found Back leaving the web demo and losing its changes). In the desktop app it is the
// same history, for a mouse's back button.

const KEY = "omnieView";

/** A view kept in a history entry, under the app's own key, so an entry the app didn't write is left alone. */
export function stateOf<V>(view: V): Record<string, V> {
  return { [KEY]: view };
}

/** The view an entry holds, or null when the entry isn't one of the app's or doesn't name a place. */
export function viewIn(state: unknown): { readonly kind: string } | null {
  if (typeof state !== "object" || state === null || !(KEY in state)) return null;
  const view = (state as Record<string, unknown>)[KEY];
  if (typeof view !== "object" || view === null) return null;
  const kind = (view as { kind?: unknown }).kind;
  return typeof kind === "string" ? (view as { kind: string }) : null;
}

/** Whether two views are the same place (and project), so going to the place already shown adds no entry. */
export function sameView(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}
