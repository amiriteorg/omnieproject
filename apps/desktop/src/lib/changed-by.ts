import { type DesktopUi, fill, formatDate, type Lang } from "@omnie/localization";
import type { By } from "./kept.ts";

/** Who changed what the office shares last, and the day: "Ændret 20. dec. 2026 af Line Brandt". Nothing on a computer's own. */
export const changedBy = (t: DesktopUi, lang: Lang, by: By | undefined): string | undefined =>
  by &&
  (by.name === null
    ? fill(t.shared.changedOn, { date: formatDate(lang, by.at.slice(0, 10)) })
    : fill(t.shared.changedBy, { date: formatDate(lang, by.at.slice(0, 10)), name: by.name }));
