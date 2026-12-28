import { useEffect, useRef } from "react";

// A colleague's change, told to the pages that are open: each then reads its own again, quietly, so two people on one job
// see the same without either pressing anything (lib/web/watch-records.ts hears of it).

const listeners = new Set<() => void>();

export function onRecordsNews(told: () => void): () => void {
  listeners.add(told);
  return () => listeners.delete(told);
}

export function tellRecordsNews(): void {
  for (const told of [...listeners]) told();
}

/** Reads again when someone else has written: `read` as it is then, and nothing that shows the page as loading. */
export function useRecordsNews(read: () => unknown): void {
  const latest = useRef(read);
  latest.current = read;
  useEffect(() => onRecordsNews(() => void latest.current()), []);
}
