import { useSyncExternalStore } from "react";

// What the top bar of a narrow window says while a record is open and its own title has scrolled away (the owner's
// recording of 2026-12-22: far down a project's page the bar still said "Fejl i Budgetark", and nothing said which
// project it was). The page's head says it (components/page.tsx); the bar reads it (components/shell/topbar.tsx).

let said: string | null = null;
const readers = new Set<() => void>();

/** The title the bar says in place of the place's name, or null for the place's name. */
export function sayInBar(title: string | null): void {
  if (title === said) return;
  said = title;
  for (const read of readers) read();
}

const subscribe = (read: () => void) => {
  readers.add(read);
  return () => readers.delete(read);
};

export const useInBar = (): string | null =>
  useSyncExternalStore(
    subscribe,
    () => said,
    () => null,
  );
