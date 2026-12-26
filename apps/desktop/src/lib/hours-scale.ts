import { type Dec, parseDecimal } from "@omnie/finance";
import { progressFilled, toTenths } from "./hours.ts";
import type { HoursPlan, SheetValue } from "./ipc.ts";

// The budgeted, produced and used hours of a project's Timeregistrering on one scale (views/hours.tsx). Null where one of
// them isn't filled in or can't be read: the figures then say so one by one, and nothing is drawn of a guess.

export interface HoursScale {
  /** Where each ends, in percent of the longest. */
  readonly budget: number;
  readonly produced: number;
  readonly used: number;
  /** As they are said, to the tenth; `apart` is how far the used are from the produced, without a sign. */
  readonly text: { readonly budget: string; readonly produced: string; readonly used: string; readonly apart: string };
}

const read = (v: SheetValue | null): Dec | null => {
  const tenths = v?.state === "amount" ? toTenths(v.amount) : null;
  const d = tenths === null ? null : parseDecimal(tenths);
  return d === null || d.isNegative() ? null : d;
};

export function hoursScale(hours: HoursPlan): HoursScale | null {
  if (!progressFilled(hours)) return null;
  const [budget, produced, used] = [read(hours.budget), read(hours.produced), read(hours.consumed)];
  if (!budget || !produced || !used || !budget.gt(0)) return null;
  const longest = [produced, used].reduce((a, b) => (b.gt(a) ? b : a), budget);
  const at = (d: Dec) => Number(d.dividedBy(longest).times(100).toFixed(3));
  return {
    budget: at(budget),
    produced: at(produced),
    used: at(used),
    text: { budget: budget.toFixed(), produced: produced.toFixed(), used: used.toFixed(), apart: used.minus(produced).abs().toFixed() },
  };
}
