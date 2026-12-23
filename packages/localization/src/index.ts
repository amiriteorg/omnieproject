export { CATALOGUES, type Catalogue, catalogue, da, en } from "./catalogue.ts";
export { DESKTOP_UI, type DesktopUi, desktopDa, desktopEn, desktopUi } from "./desktop.ts";
export type { FirstArea, FirstUi } from "./desktop-first.ts";
export {
  createDesktopLoader,
  firstDesktopUi,
  hasFirstDesktopUi,
  loadDesktopUi,
  loadedDesktopUi,
  loadFirstDesktopUi,
  readyDesktopUi,
} from "./desktop-lang.ts";
export { fill } from "./fill.ts";
export {
  formatAgo,
  formatAmount,
  formatDate,
  formatDateShort,
  formatDateTime,
  formatMoney,
  formatMoneyCompact,
  formatMoneyParts,
  formatMonth,
  formatMonthSpan,
  formatPercent,
  formatPoints,
  formatSignedAmount,
  shortDates,
} from "./format.ts";
export { GLOSSARY, type GlossaryEntry, type GlossaryKey } from "./glossary.ts";
export { DEFAULT_LANG, fromAcceptLanguage, isLang, LANGS, type Lang, LOCALES, pickLang, TIME_ZONE } from "./lang.ts";
export { type Shared, shared, sharedDa, sharedEn } from "./shared.ts";
export { UI, type Ui, ui, uiDa, uiEn } from "./ui.ts";
