import { type Dec, parseDecimal } from "@omnie/finance";
import type { ProjectRow } from "./ipc.ts";

/** How far what is spent by a project's Budgetark is from what is spent by e-conomic. */
export interface SheetApart {
  readonly sheet: string;
  readonly economic: string;
  /** How much, always above 0. */
  readonly by: Dec;
  /** The sheet has less than e-conomic: it hasn't been brought up to date. Else it has more. */
  readonly behind: boolean;
}

/** Null where the two agree to the krone, or where either isn't known: then there is nothing to say. */
export function sheetApart(row: Pick<ProjectRow, "plan" | "costToDate">): SheetApart | null {
  const sheet = row.plan?.costToDate ?? null;
  if (sheet === null || row.costToDate.state !== "known" || row.costToDate.source !== "economic") return null;
  const economic = row.costToDate.amount;
  const less = parseDecimal(economic).minus(parseDecimal(sheet));
  return less.abs().lt(1) ? null : { sheet, economic, by: less.abs(), behind: less.gt(0) };
}
