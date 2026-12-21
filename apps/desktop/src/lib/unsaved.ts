// What a reload would lose. Each place that holds work not yet saved (an editor's changes and kept drafts, hours not
// handed in, the demo's records) says here how to tell. The page then never reloads by itself while any is held
// (components/load-boundary.tsx): it says the place couldn't be loaded, and reloads when asked (the audit of
// 2026-12-21, shell 6).
const holders = new Set<() => boolean>();

/** A place that can hold unsaved work registers how to tell, once, as it registers its ask before the page is left. */
export function holdsUnsaved(holding: () => boolean): void {
  holders.add(holding);
}

/** Whether anything held would be lost if the page reloaded now. */
export function anythingUnsaved(): boolean {
  for (const holding of holders) if (holding()) return true;
  return false;
}
