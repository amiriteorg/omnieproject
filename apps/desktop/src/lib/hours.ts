import type { HoursPlan, HoursSection, SheetValue } from "./ipc.ts";
import { decimal } from "./portfolio-months.ts";
import { scaled } from "./sort.ts";

// Timer on a project's page: what the workbook's Timeregistrering says. Hours are exact decimals from the reading
// process (six places), rounded here to tenths for display only, half away from zero, never through a float.

/** One hours figure as the page shows it: the sheet has no such line; it isn't filled in yet (blank, or a block of 0s
 * nobody filled in, which the reading process sends as blank); it can't be read; or a number of hours. */
export type HoursFigure =
  | { readonly state: "absent" }
  | { readonly state: "not-filled" }
  | { readonly state: "unreadable" }
  | { readonly state: "too-large" }
  | { readonly state: "hours"; readonly hours: string };

export function hoursFigure(value: SheetValue | null): HoursFigure {
  if (value === null) return { state: "absent" };
  switch (value.state) {
    case "blank":
      return { state: "not-filled" };
    case "error":
      return { state: "unreadable" };
    case "too-large":
      return { state: "too-large" };
    case "amount":
      return { state: "hours", hours: value.amount };
  }
}

const TENTH = 10n ** 11n;

/** Hours rounded to a tenth, half away from zero, as an exact decimal string: "13.333333" is "13.3", "0.05" is "0.1". */
export function toTenths(hours: string): string | null {
  const units = scaled(hours);
  if (units === null) return null;
  const q = units / TENTH;
  const r = units % TENTH;
  const away = 2n * (r < 0n ? -r : r) >= TENTH ? (units < 0n ? -1n : 1n) : 0n;
  return decimal((q + away) * TENTH);
}

/** Whether produced or used hours are filled in: else the progress lines say "not filled in yet". */
export function progressFilled(hours: HoursPlan): boolean {
  return [hours.produced, hours.consumed].some((v) => v !== null && v.state !== "blank");
}

/** The site manager's, waiting and weather hours the sheet has filled in (non-blank), in that order. */
export function fromEconomy(hours: HoursPlan): { readonly which: "siteManager" | "waiting" | "weather"; readonly value: SheetValue }[] {
  const all = [
    ["siteManager", hours.siteManager],
    ["waiting", hours.waiting],
    ["weather", hours.weather],
  ] as const;
  return all.filter(([, v]) => v !== null && v.state !== "blank").map(([which, value]) => ({ which, value: value as SheetValue }));
}

/** The sheet's own check against the offer calculation ("Difference (skal være 0)"), where it isn't 0 to the tenth:
 * the difference in hours; null where it is 0, blank, missing or can't be read. */
export function offerDifference(hours: HoursPlan): string | null {
  const d = hours.difference;
  if (d?.state !== "amount") return null;
  const tenths = toTenths(d.amount);
  return tenths === null || tenths === "0" ? null : tenths;
}

/** The sections that have hours to show, in the sheet's order. */
export function sectionsShown(hours: HoursPlan): readonly HoursSection[] {
  return hours.sections.filter((s) => s.tasks.length > 0);
}

/** This week's produced and used hours, where the weekly table is filled in. */
export function thisWeek(hours: HoursPlan): { readonly produced: SheetValue; readonly consumed: SheetValue } | null {
  const w = hours.week;
  if (!w) return null;
  const filled = [w.produced.this, w.consumed.this].some((v) => v.state !== "blank");
  return filled ? { produced: w.produced.this, consumed: w.consumed.this } : null;
}

/** The sections' "I alt" against the sheet's own "Samlet timetal budget", where both are figures and differ to the
 * tenth: the two, so the page can say they disagree. Null where they agree or either is unknown. */
export function sectionsAgainstBudget(hours: HoursPlan): { readonly sections: string; readonly budget: string } | null {
  const budget = hours.budget;
  const sections = hours.tasksTotal;
  if (budget?.state !== "amount" || sections.state !== "amount") return null;
  const a = toTenths(sections.amount);
  const b = toTenths(budget.amount);
  return a === null || b === null || a === b ? null : { sections: sections.amount, budget: budget.amount };
}
