// Per-viewer conveniences only: the language and theme a viewer chose. Storage can be missing or throw
// (private windows, blocked site data), so every access is guarded and the app works without it.

export type Theme = "system" | "light" | "dark";

export function readPref(key: string): string | null {
  try {
    return globalThis.localStorage?.getItem(`omnie.${key}`) ?? null;
  } catch {
    return null;
  }
}

export function writePref(key: string, value: string): void {
  try {
    globalThis.localStorage?.setItem(`omnie.${key}`, value);
  } catch {
    // Not remembered; the choice still applies for this visit.
  }
}

export function applyTheme(theme: Theme): void {
  const root = document.documentElement;
  if (theme === "system") root.removeAttribute("data-theme");
  else root.setAttribute("data-theme", theme);
}
