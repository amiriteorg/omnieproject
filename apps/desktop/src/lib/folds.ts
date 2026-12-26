// A project's page opens on its answer: where it ends, and the cost lines over budget. Everything else is a heading with
// its key figure on it, one press from open (the owner's decision of 2026-12-22, which replaces "everything in sight" of
// 2026-12-21). What a person opens stays open, on every project, on this computer.

/** The whole cost table, where only the lines over budget are shown until it is opened (views/finances.tsx). */
export const COST_LINES = "costs-title";

/** The sections that fold, each by its heading's id, in the page's order. */
export const FOLDS: readonly string[] = [
  "kalkyle-title",
  "months-title",
  "since-close-title",
  "figures-title",
  "project-budget-title",
  "to-sign",
  "economic-costs",
  "project-payment-plan",
  "payments-title",
  "project-stade",
  "project-subcontracts",
  "documents-title",
  "offer-title",
  "hours-title",
  "commitments-title",
  "phase-title",
  "crew-on",
  "fitters-title",
  "sources-title",
];

/** Everything a person can open, the cost table with it. */
export const OPENABLE: readonly string[] = [COST_LINES, ...FOLDS];

/** What is open, as remembered: only names that are still sections; anything else is dropped. */
export function readOpen(kept: string | null): ReadonlySet<string> {
  const named = new Set((kept ?? "").split(","));
  return new Set(OPENABLE.filter((id) => named.has(id)));
}

/** How it is remembered: the open sections' names, in the page's order. */
export function writeOpen(open: ReadonlySet<string>): string {
  return OPENABLE.filter((id) => open.has(id)).join(",");
}

/** The open sections with one opened, or folded if it was open. */
export function toggled(open: ReadonlySet<string>, id: string): ReadonlySet<string> {
  const next = new Set(open);
  if (!next.delete(id)) next.add(id);
  return next;
}

/** Whether everything is open: "Fold sammen" is then what is left to do. */
export function allOpen(open: ReadonlySet<string>): boolean {
  return OPENABLE.every((id) => open.has(id));
}
