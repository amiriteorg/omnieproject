import { type Dec, parseDecimal } from "@omnie/finance";
import { type DesktopUi, fill, type Lang } from "@omnie/localization";
import { headlineAmount } from "./finances.ts";
import type { StadeRow } from "./stade-record.ts";

// Stade thinks out loud (DESIGN.md; place 5 of docs/plans/thinking-out-loud.md): each project's newest month, its work
// done beside what it has invoiced, added up exactly over the projects whose invoicing is known; the key figures and the
// sentence over them are the same sums.

export interface StadeTotals {
  /** The stades looked at; and of them, those counted: their newest month's invoicing is known. */
  readonly stades: number;
  readonly counted: number;
  readonly earned: Dec;
  readonly invoiced: Dec;
  /** Work done and not invoiced, over the projects invoiced behind it. */
  readonly under: Dec;
  /** Invoiced ahead of the work, over the projects invoiced ahead of it. */
  readonly over: Dec;
}

/** Each stade's newest month (null for a stade with none yet), added up over those whose invoicing is known; null where
 * none is. Earned less invoiced is always under less over. */
export function stadeTotals(newest: readonly (StadeRow | null)[]): StadeTotals | null {
  const known = newest.filter((r): r is StadeRow => r?.invoiced != null && r.billing != null);
  if (known.length === 0) return null;
  const add = (pick: (r: StadeRow) => Dec) => known.reduce((sum, r) => sum.plus(pick(r)), parseDecimal("0"));
  return {
    stades: newest.length,
    counted: known.length,
    earned: add((r) => r.earned),
    invoiced: add((r) => r.invoiced?.amount ?? parseDecimal("0")),
    under: add((r) => (r.billing?.state === "under" ? r.billing.difference.abs() : parseDecimal("0"))),
    over: add((r) => (r.billing?.state === "over" ? r.billing.difference : parseDecimal("0"))),
  };
}

/** The sentence: who is counted (a project's name, or how many projects), what is still to invoice and what is invoiced
 * ahead, short, in the unit of the larger (headlineAmount). What was done and invoiced are the key figures under it,
 * exact, and each project's are in the table. */
export function stadeSays(t: DesktopUi, lang: Lang, totals: StadeTotals | null, stades: number, project?: string): string {
  const s = t.stade.says;
  const who =
    project ??
    (totals && totals.counted < stades
      ? fill(s.whoOf, { count: totals.counted, total: stades })
      : stades === 1
        ? s.whoOne
        : fill(s.who, { count: stades }));
  if (!totals) return fill(s.unknown, { who });
  const largest = totals.under.abs().gt(totals.over.abs()) ? totals.under : totals.over;
  const kr = (d: Dec) => headlineAmount(lang, d, largest);
  const figures = { who, under: kr(totals.under), over: kr(totals.over) };
  const under = !totals.under.isZero();
  const over = !totals.over.isZero();
  return fill(under && over ? s.underOver : under ? s.under : over ? s.over : s.even, figures);
}
