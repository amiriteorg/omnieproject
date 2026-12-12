// What the app remembers on this computer between sessions: only choices of how to look (a place, a filter, a
// toggle), never a figure, a name or a project's number. Whatever is read back is checked against what it may be,
// so a value from an older version, or one edited by hand, is the default rather than an error.

/** The remembered choice under `key`, if it is one of `allowed`; otherwise `fallback`. */
export function recall<T extends string>(key: string, allowed: readonly T[], fallback: T): T {
  try {
    const value = localStorage.getItem(key);
    return allowed.find((a) => a === value) ?? fallback;
  } catch {
    return fallback;
  }
}

/** Remembers a choice; a storage that refuses (full, or switched off) only means it isn't remembered. */
export function remember(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {}
}
