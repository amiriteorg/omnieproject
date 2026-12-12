import { desktopDa } from "./desktop-da.ts";
import { type DesktopUi, desktopEn } from "./desktop-en.ts";
import type { Lang } from "./lang.ts";

// Both of the desktop app's languages at once, for what needs either synchronously (tests, other consumers). The app
// itself reads desktop-lang.ts, which keeps the other language out of the first screen.
export { type DesktopUi, desktopDa, desktopEn };

export const DESKTOP_UI: Readonly<Record<Lang, DesktopUi>> = { da: desktopDa, en: desktopEn };

export function desktopUi(lang: Lang): DesktopUi {
  return DESKTOP_UI[lang];
}
