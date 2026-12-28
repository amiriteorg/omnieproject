import { type Lang, shortDates } from "@omnie/localization";
import { localToday } from "./phases.ts";

/** A day as it is said on a card: "8. dec.", its year too where that isn't this one. */
export const shortDay = (lang: Lang, day: string) =>
  shortDates(lang, {
    day: "numeric",
    month: "short",
    ...(day.slice(0, 4) === localToday().slice(0, 4) ? {} : { year: "numeric" }),
    timeZone: "UTC",
  }).format(new Date(`${day}T00:00:00Z`));
