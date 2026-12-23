import { DEFAULT_LANG, isLang, type Lang, loadFirstDesktopUi } from "@omnie/localization";

// The language the person chose, kept on this computer under one key. It is known before the first render, so main.tsx
// loads that language's catalogue first (the app carries Danish; English is a chunk) and the app opens in it.
const LANG_KEY = "omnie.lang";

/** The stored choice, or Danish where there is none (or storage can't be read). */
export function storedLang(): Lang {
  try {
    const saved = localStorage.getItem(LANG_KEY);
    return isLang(saved) ? saved : DEFAULT_LANG;
  } catch {
    return DEFAULT_LANG;
  }
}

/** Whether a choice is stored at all, so the default isn't mistaken for one. */
export function hasStoredLang(): boolean {
  try {
    return isLang(localStorage.getItem(LANG_KEY));
  } catch {
    return false;
  }
}

export function rememberLang(lang: Lang): void {
  try {
    localStorage.setItem(LANG_KEY, lang);
  } catch {}
}

/** How long the start waits for the stored language's catalogue before it opens in Danish. */
export const LOAD_WAIT_MS = 3000;

let startFailed = false;

/** Whether the stored language couldn't be had at start (see `loadStoredLang`), so the app says so once it is up. */
export function startedWithoutStoredLang(): boolean {
  return startFailed;
}

/**
 * Loads the stored language's catalogue before the first render, for at most `ms`: a failure or a request that never
 * answers leaves the app to open in Danish, which is always there, and says so (`startedWithoutStoredLang`). The stored
 * choice is kept either way.
 */
export async function loadStoredLang(
  load: (lang: Lang) => Promise<unknown> = loadFirstDesktopUi,
  lang: Lang = storedLang(),
  ms: number = LOAD_WAIT_MS,
): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<false>((resolve) => {
    timer = setTimeout(() => resolve(false), ms);
  });
  const ok = await Promise.race([
    load(lang).then(
      () => true as const,
      () => false as const,
    ),
    timeout,
  ]);
  clearTimeout(timer);
  startFailed = !ok;
  return ok;
}

/**
 * The language chooser: `choose(next)` loads its catalogue, then calls `apply(next)`; with two choices in a row only the
 * later one is applied, and a load that fails calls `fail(error)` for the choice that is still the latest, applying nothing.
 */
export function createLangChooser(load: (lang: Lang) => Promise<unknown>, apply: (lang: Lang) => void, fail: (error: unknown) => void) {
  let wanted: Lang | undefined;
  return (next: Lang): void => {
    wanted = next;
    load(next).then(
      () => {
        if (wanted === next) apply(next);
      },
      (error: unknown) => {
        if (wanted === next) fail(error);
      },
    );
  };
}
