import { useSyncExternalStore } from "react";

// What the strip at a narrow window's top says once the page's own title has scrolled away, and the way back from a record
// (the owner's recording of 2026-12-22: far down a project's page nothing said which project it was). The page's head says
// it (components/page.tsx); the strip reads it (components/shell/topbar.tsx).

export interface InBar {
  readonly title: string;
  /** The way back to what a record was opened from, and what it is called. */
  readonly back?: { readonly label: string; readonly go: () => void } | undefined;
}

let said: InBar | null = null;
const readers = new Set<() => void>();

/** What the strip says, or null for no strip: the title is in sight. */
export function sayInBar(next: InBar | null): void {
  if (next?.title === said?.title && next?.back?.go === said?.back?.go) return;
  said = next;
  for (const read of readers) read();
}

const subscribe = (read: () => void) => {
  readers.add(read);
  return () => readers.delete(read);
};

export const useInBar = (): InBar | null =>
  useSyncExternalStore(
    subscribe,
    () => said,
    () => null,
  );
