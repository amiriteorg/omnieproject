import { desktopDaFirst } from "./desktop-da-first.ts";
import type { DesktopUi } from "./desktop-en.ts";
import type { FirstUi } from "./desktop-first.ts";
import { DEFAULT_LANG, type Lang } from "./lang.ts";

// The desktop app's catalogue, one language at a time. The first screen carries what it says itself in Danish,
// the default (desktop-da-first.ts); all of Danish is a chunk that comes with the first place opened (the desktop's
// views/lazy.ts), and English one that comes when it is chosen (at start, from the stored choice, before the first render; or
// on a switch).
// Anything else a language would add goes the same way: a loader per language.

type Loaders = Readonly<Record<Lang, () => Promise<DesktopUi>>>;

const LOADERS: Loaders = {
  da: () => import("./desktop-da.ts").then((m) => m.desktopDa),
  en: () => import("./desktop-en.ts").then((m) => m.desktopEn),
};

/** A loader over `loaders`, remembering what has arrived. A failed load is forgotten, so the next call asks again. */
export function createDesktopLoader(loaders: Loaders, first: Partial<Record<Lang, DesktopUi>> = {}) {
  const loaded: Partial<Record<Lang, DesktopUi>> = { ...first };
  const loading: Partial<Record<Lang, Promise<DesktopUi>>> = {};
  return {
    loaded: (lang: Lang): DesktopUi | undefined => loaded[lang],
    ready(lang: Lang): DesktopUi {
      const have = loaded[lang];
      if (!have) throw new Error(`the ${lang} catalogue has not been loaded`);
      return have;
    },
    load(lang: Lang): Promise<DesktopUi> {
      const have = loaded[lang];
      if (have) return Promise.resolve(have);
      const pending =
        loading[lang] ??
        loaders[lang]().then(
          (ui) => {
            loaded[lang] = ui;
            delete loading[lang];
            return ui;
          },
          (error: unknown) => {
            delete loading[lang];
            throw error;
          },
        );
      loading[lang] = pending;
      return pending;
    },
  };
}

const desktop = createDesktopLoader(LOADERS);

/** The catalogue of a language that has arrived, or undefined while it hasn't. */
export const loadedDesktopUi = desktop.loaded;

/** The catalogue of a language that has arrived; a language that hasn't is a bug in the caller, which loads it first. */
export const readyDesktopUi = desktop.ready;

/** The catalogue of a language, loading it if it hasn't arrived. A failed load is tried again by the next call. */
export const loadDesktopUi = desktop.load;

/** What the first screen says in a language: all of it once it has arrived, else the Danish the app carries. The same object
 * for Danish before and after the rest arrives, so nothing drawn from it is worked out again. */
export function firstDesktopUi(lang: Lang): FirstUi {
  return lang === DEFAULT_LANG ? desktopDaFirst : (desktop.loaded(lang) ?? desktopDaFirst);
}

/** Whether the first screen can be said in a language now. */
export const hasFirstDesktopUi = (lang: Lang): boolean => lang === DEFAULT_LANG || desktop.loaded(lang) !== undefined;

/** The language's words for the first screen, fetched if the app doesn't carry them. */
export const loadFirstDesktopUi = (lang: Lang): Promise<FirstUi> =>
  lang === DEFAULT_LANG ? Promise.resolve(desktopDaFirst) : desktop.load(lang);
